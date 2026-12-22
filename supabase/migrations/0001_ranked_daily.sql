-- Staging only. Supabase Auth and OAuth are configured separately by the owner.
-- Expose public, never ranked_private, through the Data API. Use parameterized
-- RPC requests; keep request bodies and bind values out of application/API logs.
-- ranked_join(false) hides every season immediately and cancels the open run.
-- Actual account deletion is an Auth admin operation; its FK cascades erase data.
-- Local records are never imported. These are casual rankings, not proof of play.
begin;

create schema ranked_private;
revoke all on schema ranked_private from public, anon, authenticated;

create table ranked_private.members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  handle text collate "C" not null unique default ('runner-' || left(replace(gen_random_uuid()::text, '-', ''), 16)),
  joined boolean not null default false,
  last_join_at timestamptz,
  last_issue_at timestamptz,
  last_finish_at timestamptz,
  constraint generated_handle check (handle ~ '^runner-[0-9a-f]{16}$')
);

-- Version 1 is an immutable snapshot of normalizeDailyText in dist/engine.js.
-- Deploy corpus changes in a paired migration: insert a NEW version and change
-- issuance, retaining older versions while their tickets can still be finished.
create table ranked_private.passages (
  version integer not null check (version > 0),
  slot integer not null check (slot between 0 and 6),
  body text not null check (body <> '' and body = btrim(body)),
  primary key (version, slot)
);

-- Aesop, translated by George Fyler Townsend, Project Gutenberg ebook 21.
insert into ranked_private.passages (version, slot, body) values
(1, 0, $story$a hare one day made fun of the short feet and slow pace of the tortoise, who replied, laughing: "even if you are as fast as the wind, i will beat you in a race." the hare, believing her claim to be simply impossible, agreed to the race; and they agreed that the fox should choose the course and fix the goal. on race day the two started together. the tortoise never for a moment stopped, but went on with a slow but steady pace straight to the end of the course. the hare, lying down by the side of the road, fell fast asleep. at last waking up, and moving as fast as he could, he saw the tortoise had reached the goal, and was comfortably napping after the race. slow but steady wins the race.$story$),
(1, 1, $story$a lion was woken up by a mouse running over his face. rising up angrily, he caught him and was about to kill him, when the mouse begged, saying: "if you would only spare my life, i would be sure to repay your kindness." the lion laughed and let him go. it happened shortly after this that the lion was caught by some hunters, who tied him by strong ropes to the ground. the mouse, recognizing his roar, came and gnawed the rope with his teeth, and set him free, exclaiming: "you laughed at the idea of my ever being able to help you, not expecting to receive from me any return for your kindness; now you know that it is possible for even a mouse to help a lion."$story$),
(1, 2, $story$a crow dying of thirst saw a pitcher, and hoping to find water, flew to it with delight. when he reached it, he was upset to find that it contained so little water that he could not possibly get at it. he tried everything he could think of to reach the water, but nothing worked. at last he collected as many stones as he could carry and dropped them one by one with his beak into the pitcher, until he brought the water within his reach and thus saved his life. necessity is the mother of invention.$story$),
(1, 3, $story$a starving fox saw some clusters of ripe black grapes hanging from a vine on a frame. she tried all her tricks to get at them, but wore herself out for nothing, for she could not reach them. at last she turned away, hiding her disappointment and saying: "the grapes are sour, and not ripe as i thought."$story$),
(1, 4, $story$an ant went to the bank of a river to get a drink, and being carried away by the rush of the stream, was about to drown. a dove sitting on a tree overhanging the water picked a leaf and let it fall into the stream close to her. the ant climbed onto it and floated in safety to the bank. shortly afterwards a bird catcher came and stood under the tree, and laid his sticky twigs for the dove, which sat in the branches. the ant, seeing his plan, stung him in the foot. in pain the birdcatcher threw down the twigs, and the noise made the dove fly away.$story$),
(1, 5, $story$the north wind and the sun argued over which was the most powerful, and agreed that the winner would be whoever first got a traveler to take off his clothes. the north wind first tried his power and blew with all his might, but the harder he blew, the closer the traveler wrapped his coat around him, until at last, giving up hope of winning, the wind called upon the sun to see what he could do. the sun suddenly shone out with all his warmth. the traveler no sooner felt the warm sunlight than he took off one piece of clothing after another, and at last, overcome by the heat, undressed and bathed in a stream that lay in his path. persuasion is better than force.$story$),
(1, 6, $story$a dog, crossing a bridge over a stream with a piece of meat in his mouth, saw his own shadow in the water and took it for that of another dog, with a piece of meat double his own in size. he immediately let go of his own, and fiercely attacked the other dog to get his larger piece from him. he thus lost both: the one he reached for in the water, because it was a shadow; and his own, because the stream swept it away.$story$);

create table ranked_private.pending (
  user_id uuid primary key references ranked_private.members(user_id) on delete cascade,
  run_id uuid not null unique default gen_random_uuid(),
  day date not null check (day >= date '2026-12-22'),
  issued_at timestamptz not null,
  version integer not null,
  slot integer not null,
  foreign key (version, slot) references ranked_private.passages(version, slot),
  constraint pinned_day check (day = (issued_at at time zone 'UTC')::date),
  constraint scheduled_slot check (slot = (day - date '2026-12-22') % 7)
);
create index pending_passage_idx on ranked_private.pending(version, slot);

-- Only the winning counts and elapsed time survive a completed submission.
-- Integer cross-products decide both ties without display rounding or division.
create table ranked_private.bests (
  user_id uuid not null references ranked_private.members(user_id) on delete cascade,
  day date not null check (day >= date '2026-12-22'),
  correct integer not null check (correct >= 0),
  attempted integer not null check (attempted > 0 and attempted >= correct),
  correct_words integer not null check (correct_words >= 0),
  elapsed_us bigint not null check (elapsed_us between 1 and 2700000000),
  primary key (user_id, day)
);
create index bests_season_idx on ranked_private.bests(day, user_id);
create index members_visible_idx on ranked_private.members(user_id) where joined;

alter table ranked_private.members enable row level security;
alter table ranked_private.passages enable row level security;
alter table ranked_private.pending enable row level security;
alter table ranked_private.bests enable row level security;
revoke all on all tables in schema ranked_private from public, anon, authenticated;

-- Single server clock. The isolated verification database replaces only this
-- private function to exercise launch, midnight and year boundaries without waits.
create function ranked_private.server_time() returns timestamptz
language sql stable set search_path = ''
as $$ select pg_catalog.statement_timestamp() $$;

create function ranked_private.caller() returns uuid
language plpgsql stable set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception using errcode = '42501', message = 'Sign in required';
  end if;
  return v_user;
end;
$$;

create function ranked_private.normalize_word(p_word text) returns text
language sql immutable strict set search_path = ''
as $$
  select pg_catalog.lower(pg_catalog.translate(p_word, '‘’“”—–', $marks$''""--$marks$) collate "C")
$$;

revoke all on all functions in schema ranked_private from public, anon, authenticated;

create function public.ranked_years() returns jsonb
language sql stable security definer set search_path = ''
as $$
  with clock as (
    select (ranked_private.server_time() at time zone 'UTC')::date as today
  ), seasons as (
    select extract(year from today)::integer as season from clock
    union
    select extract(year from b.day)::integer
    from ranked_private.bests b
    join ranked_private.members m on m.user_id = b.user_id and m.joined
    cross join clock c
    where b.day between date '2026-12-22' and c.today
      and b.day >= make_date(extract(year from c.today)::integer - 99, 1, 1)
  )
  select jsonb_agg(season order by season desc) from seasons
$$;

create function public.ranked_board(p_year integer) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_today date := (ranked_private.server_time() at time zone 'UTC')::date;
  v_current integer := extract(year from v_today)::integer;
  v_self uuid := auth.uid();
  v_result jsonb;
begin
  -- Even before launch, the current year is a valid empty board.
  if p_year is null or p_year > v_current
     or p_year < least(v_current, greatest(2026, v_current - 99)) then
    raise exception using errcode = '22023', message = 'Invalid season';
  end if;

  with totals as (
    select m.user_id, m.handle, count(*) as days,
      avg(b.correct::numeric(40,24) * 100 / b.attempted) as accuracy,
      avg(b.correct_words::numeric(40,24) * 60000000 / b.elapsed_us) as wpm
    from ranked_private.bests b
    join ranked_private.members m on m.user_id = b.user_id and m.joined
    where b.day >= make_date(p_year, 1, 1)
      and b.day < make_date(p_year + 1, 1, 1)
      and b.day <= v_today
    group by m.user_id, m.handle
  ), leaders as (
    select t.*, row_number() over (order by days desc, accuracy desc, wpm desc, handle) as position
    from totals t
    order by days desc, accuracy desc, wpm desc, handle
    limit 100
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'rank', position, 'handle', handle, 'days', days,
    'accuracy', round(accuracy, 2), 'wpm', round(wpm, 2),
    'is_self', coalesce(user_id = v_self, false)
  ) order by position), '[]'::jsonb) into v_result from leaders;
  return v_result;
end;
$$;

create function public.ranked_me() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_user uuid := ranked_private.caller();
  v_member ranked_private.members%rowtype;
begin
  select * into v_member from ranked_private.members where user_id = v_user;
  return jsonb_build_object('joined', coalesce(v_member.joined, false), 'handle', v_member.handle);
end;
$$;

create function public.ranked_join(p_joined boolean) returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_user uuid := ranked_private.caller();
  v_now timestamptz := ranked_private.server_time();
  v_member ranked_private.members%rowtype;
begin
  if p_joined is null then
    raise exception using errcode = '22023', message = 'Choose a visibility setting';
  end if;
  if p_joined then
    insert into ranked_private.members(user_id) values (v_user)
      on conflict (user_id) do nothing;
  end if;

  -- Every mutation locks the member before its ticket and then its daily best.
  select * into v_member from ranked_private.members where user_id = v_user for update;
  if not found then
    return jsonb_build_object('joined', false, 'handle', null);
  end if;
  if p_joined and not v_member.joined then
    if v_member.last_join_at > v_now - interval '5 seconds' then
      raise exception using errcode = 'P0001', message = 'Wait before rejoining';
    end if;
    update ranked_private.members set joined = true, last_join_at = v_now
      where user_id = v_user;
  elsif not p_joined then
    -- An opt-out must never be delayed by any rate limit.
    if v_member.joined then
      update ranked_private.members set joined = false where user_id = v_user;
    end if;
    delete from ranked_private.pending where user_id = v_user;
  end if;
  return jsonb_build_object('joined', p_joined, 'handle', v_member.handle);
end;
$$;

create function public.ranked_start(p_day text) returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_user uuid := ranked_private.caller();
  v_now timestamptz := ranked_private.server_time();
  v_today date := (v_now at time zone 'UTC')::date;
  v_day text := to_char(v_today, 'YYYY-MM-DD');
  v_member ranked_private.members%rowtype;
  v_run uuid;
  v_wait integer;
begin
  if v_today < date '2026-12-22' or p_day is distinct from v_day then
    raise exception using errcode = '22023', message = 'Current UTC challenge required';
  end if;
  select * into v_member from ranked_private.members where user_id = v_user for update;
  if not found or not v_member.joined then
    raise exception using errcode = '42501', message = 'Opt in first';
  end if;
  if v_member.last_issue_at > v_now - interval '3 seconds' then
    v_wait := ceil(extract(epoch from v_member.last_issue_at + interval '3 seconds' - v_now))::integer;
    -- A throttled restart neither discloses nor replaces the existing ticket.
    return jsonb_build_object('run_id', null, 'day', v_day, 'retry_after_seconds', greatest(1, v_wait));
  end if;
  update ranked_private.members set last_issue_at = v_now where user_id = v_user;
  insert into ranked_private.pending(user_id, day, issued_at, version, slot)
    values (v_user, v_today, v_now, 1, (v_today - date '2026-12-22') % 7)
    on conflict (user_id) do update set
      run_id = excluded.run_id, day = excluded.day, issued_at = excluded.issued_at,
      version = excluded.version, slot = excluded.slot
    returning run_id into v_run;
  return jsonb_build_object('run_id', v_run, 'day', v_day);
end;
$$;

create function public.ranked_finish(p_run_id uuid, p_words jsonb) returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_user uuid := ranked_private.caller();
  v_now timestamptz := ranked_private.server_time();
  v_member ranked_private.members%rowtype;
  v_ticket ranked_private.pending%rowtype;
  v_expected text[];
  v_item jsonb;
  v_word text;
  v_target text;
  v_index integer := 0;
  v_correct integer := 0;
  v_attempted integer := 0;
  v_whole integer := 0;
  v_elapsed bigint;
  v_best boolean := false;
begin
  select * into v_member from ranked_private.members where user_id = v_user for update;
  if not found or not v_member.joined then
    raise exception using errcode = '42501', message = 'Opt in first';
  end if;
  select * into v_ticket from ranked_private.pending
    where user_id = v_user and run_id = p_run_id for update;
  if not found then
    raise exception using errcode = '22023', message = 'Invalid or consumed run';
  end if;

  -- Statement receipt, not the browser's active clock: pauses count. A run can
  -- cross UTC midnight for up to 45 minutes, but never cross a UTC year boundary.
  v_elapsed := (extract(epoch from (v_now - v_ticket.issued_at)) * 1000000)::bigint;
  if v_elapsed > 2700000000 or
     extract(year from v_ticket.day) <> extract(year from v_now at time zone 'UTC') then
    raise exception using errcode = '22023', message = 'Expired run';
  end if;
  if v_member.last_finish_at > v_now - interval '15 seconds' then
    raise exception using errcode = 'P0001', message = 'Wait before finishing again';
  end if;
  select string_to_array(body, ' ') into strict v_expected
    from ranked_private.passages where version = v_ticket.version and slot = v_ticket.slot;
  -- At most 300 passage words/minute, even if every submitted word is wrong.
  if v_elapsed < cardinality(v_expected)::bigint * 200000 then
    raise exception using errcode = '22023', message = 'Run too fast';
  end if;
  if p_words is null or jsonb_typeof(p_words) <> 'array' then
    raise exception using errcode = '22023', message = 'Expected a word array';
  end if;
  if jsonb_array_length(p_words) <> cardinality(v_expected) then
    raise exception using errcode = '22023', message = 'Incomplete or extra words';
  end if;
  if pg_column_size(p_words) > 16384 or octet_length(p_words::text) > 16384 then
    raise exception using errcode = '22023', message = 'Submission too large';
  end if;

  for v_item in select value from jsonb_array_elements(p_words) loop
    v_index := v_index + 1;
    v_target := v_expected[v_index];
    if jsonb_typeof(v_item) <> 'string' then
      raise exception using errcode = '22023', message = 'Invalid word';
    end if;
    v_word := v_item #>> '{}';
    -- BMP only: PostgreSQL character positions then equal JS UTF-16 positions.
    -- The canonical corpus is ASCII. C case folding is deliberate; exotic
    -- Unicode case expansions are not treated as equivalent ASCII letters.
    if length(v_word) not between 1 and greatest(length(v_target) + 14, 25)
       or v_word collate "C" ~ U&'[\0009-\000D\0020\00A0\1680\2000-\200A\2028\2029\202F\205F\3000\FEFF]'
       or v_word collate "C" ~ U&'[\+010000-\+10FFFF]' then
      raise exception using errcode = '22023', message = 'Invalid word';
    end if;
    v_word := ranked_private.normalize_word(v_word);
    v_attempted := v_attempted + greatest(length(v_target), length(v_word));
    if v_word collate "C" = v_target collate "C" then
      v_whole := v_whole + 1;
      v_correct := v_correct + length(v_target);
    else
      for j in 1..least(length(v_word), length(v_target)) loop
        if substr(v_word, j, 1) collate "C" = substr(v_target, j, 1) collate "C" then
          v_correct := v_correct + 1;
        end if;
      end loop;
    end if;
  end loop;

  delete from ranked_private.pending where user_id = v_user;
  update ranked_private.members set last_finish_at = v_now where user_id = v_user;
  insert into ranked_private.bests as old
    (user_id, day, correct, attempted, correct_words, elapsed_us)
    values (v_user, v_ticket.day, v_correct, v_attempted, v_whole, v_elapsed)
    on conflict (user_id, day) do update set
      correct = excluded.correct, attempted = excluded.attempted,
      correct_words = excluded.correct_words, elapsed_us = excluded.elapsed_us
    where excluded.correct::bigint * old.attempted > old.correct::bigint * excluded.attempted
       or (excluded.correct::bigint * old.attempted = old.correct::bigint * excluded.attempted
           and excluded.correct_words::bigint * old.elapsed_us > old.correct_words::bigint * excluded.elapsed_us);
  v_best := found;
  return jsonb_build_object('day', to_char(v_ticket.day, 'YYYY-MM-DD'),
    'accuracy', round(v_correct::numeric * 100 / v_attempted, 2),
    'wpm', round(v_whole::numeric * 60000000 / v_elapsed, 2), 'new_best', v_best);
end;
$$;

-- Supabase may grant EXECUTE to individual API roles by default as well as PUBLIC.
revoke all on function public.ranked_years(), public.ranked_board(integer),
  public.ranked_me(), public.ranked_join(boolean), public.ranked_start(text),
  public.ranked_finish(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.ranked_years(), public.ranked_board(integer)
  to anon, authenticated;
grant execute on function public.ranked_me(), public.ranked_join(boolean),
  public.ranked_start(text), public.ranked_finish(uuid, jsonb) to authenticated;

commit;
