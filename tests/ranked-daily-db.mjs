// Manual integration check, deliberately not named *.test.mjs.
// PGLITE_MODULE=file:///absolute/path/to/node_modules/@electric-sql/pglite/dist/index.js node tests/ranked-daily-db.mjs
// Alternatively supply an absolute module filename or a resolvable package specifier.
// Everything runs in an ephemeral PostgreSQL database, never against Supabase.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {isAbsolute, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const spec = process.env.PGLITE_MODULE || '@electric-sql/pglite';
const moduleName = isAbsolute(spec) || spec.startsWith('.') ? pathToFileURL(resolve(spec)).href : spec;
const {PGlite} = await import(moduleName);
const db = new PGlite();
const read = path => readFile(new URL(path, import.meta.url), 'utf8');
const sql = await read('../supabase/migrations/0001_ranked_daily.sql');
// Load the actual browser modules even on Node versions that treat .js as CJS.
const asModule = source => `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
const storiesURL = asModule(await read('../dist/daily-stories.js'));
const {DAILY_STORIES} = await import(storiesURL);
const engineSource = (await read('../dist/engine.js')).replace("'./daily-stories.js'", JSON.stringify(storiesURL));
const {dailyChallenge, normalizeDailyText, DAILY_ANCHOR} = await import(asModule(engineSource));

const alice = '11111111-1111-4111-8111-111111111111';
const bob = '22222222-2222-4222-8222-222222222222';
const carol = '33333333-3333-4333-8333-333333333333';
const people = [alice, bob, carol];
const owner = async (statement, args = []) => (await db.query(statement, args)).rows;
const scalar = async (statement, args = []) => Object.values((await owner(statement, args))[0])[0];
const clock = async iso => {
  await owner('update ranked_private.fixture_clock set instant = $1::timestamptz', [iso]);
};
const advance = async seconds => {
  await owner("update ranked_private.fixture_clock set instant = instant + $1::integer * interval '1 second'", [seconds]);
};
const now = () => scalar("select to_char(ranked_private.server_time() at time zone 'UTC', 'YYYY-MM-DD')");
const wordsFor = day => dailyChallenge(`${day}T12:00:00Z`).text.split(' ');
const round = value => Math.round(value * 100) / 100;

// Each request gets a fresh transaction and SET LOCAL role and claim. An error
// rolls the transaction back, so failure tests cannot leave elevated privileges.
async function request(user, statement, args = [], signedIn = Boolean(user)) {
  return db.transaction(async tx => {
    await tx.exec(signedIn ? 'set local role authenticated' : 'set local role anon');
    await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [user || '']);
    const {rows} = await tx.query(statement, args);
    return rows[0]?.result;
  });
}
const me = user => request(user, 'select public.ranked_me() as result');
const join = (user, value) => request(user, 'select public.ranked_join($1::boolean) as result', [value]);
const years = (user = null) => request(user, 'select public.ranked_years() as result');
const board = (year, user = null) => request(user, 'select public.ranked_board($1::integer) as result', [year]);
const start = (user, day) => request(user, 'select public.ranked_start($1::text) as result', [day]);
const finish = (user, ticket, words) => request(user, 'select public.ranked_finish($1::uuid, $2::jsonb) as result',
  [ticket, words === undefined ? null : JSON.stringify(words)]);
const denied = async (work, code, message) => {
  await assert.rejects(work, error => error.code === code && (!message || message.test(error.message)));
};
const privateResult = value => {
  const data = JSON.stringify(value);
  assert.ok(!data.includes('@'));
  for (const id of people) assert.ok(!data.includes(id));
};
const checkKeys = (value, keys) => assert.deepEqual(Object.keys(value).sort(), [...keys].sort());
const checkBoard = rows => {
  privateResult(rows);
  rows.forEach((row, index) => {
    checkKeys(row, ['rank', 'handle', 'days', 'accuracy', 'wpm', 'is_self']);
    assert.equal(row.rank, index + 1);
    assert.match(row.handle, /^runner-[0-9a-f]{16}$/);
    assert.equal(typeof row.is_self, 'boolean');
  });
};
async function issue(user) {
  const day = await now();
  const ticket = await start(user, day);
  checkKeys(ticket, ['day', 'run_id']);
  assert.equal(ticket.day, day);
  assert.match(ticket.run_id, /^[0-9a-f-]{36}$/);
  privateResult(ticket);
  return ticket;
}
async function play(user, seconds, change = words => words) {
  const ticket = await issue(user);
  await advance(seconds);
  const result = await finish(user, ticket.run_id, change(wordsFor(ticket.day)));
  checkKeys(result, ['day', 'accuracy', 'wpm', 'new_best']);
  assert.equal(result.day, ticket.day);
  privateResult(result);
  return result;
}

try {
  await db.exec(`
    create role anon nologin;
    create role authenticated nologin;
    grant usage on schema public to anon, authenticated;
    -- Model Supabase's explicit default function grants, not just PUBLIC.
    alter default privileges in schema public grant execute on functions to anon, authenticated;
    create schema auth;
    create table auth.users(id uuid primary key, email text not null unique);
    create function auth.uid() returns uuid language sql stable set search_path = ''
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to anon, authenticated;
    grant execute on function auth.uid() to anon, authenticated;
    set timezone = 'Pacific/Honolulu';
  `);
  assert.equal(await scalar('select current_user'), 'postgres');
  for (const [i, id] of people.entries()) {
    await owner('insert into auth.users values ($1::uuid, $2)', [id, `fixture-${i}@example.invalid`]);
  }
  // Apply the complete, unmodified migration as the database owner.
  await db.exec(sql);
  assert.equal(await scalar('select ranked_private.server_time() = statement_timestamp()'), true);
  const realYear = Number(await scalar("select extract(year from statement_timestamp() at time zone 'UTC')::integer"));
  assert.deepEqual(await years(), [realYear]);
  assert.deepEqual(await board(realYear), []);

  const functions = await owner(`
    select p.proname, p.prosecdef, p.proconfig,
      has_function_privilege('anon',p.oid,'EXECUTE') as anonymous,
      has_function_privilege('authenticated',p.oid,'EXECUTE') as signed,
      exists (select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
              where a.grantee = 0 and a.privilege_type = 'EXECUTE') as everyone
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname like 'ranked_%' order by p.proname`);
  assert.deepEqual(functions.map(f => f.proname), ['ranked_board', 'ranked_finish', 'ranked_join', 'ranked_me', 'ranked_start', 'ranked_years']);
  for (const f of functions) {
    assert.equal(f.prosecdef, true);
    assert.ok(f.proconfig.includes('search_path=""'));
    assert.equal(f.everyone, false);
    assert.equal(f.signed, true);
    assert.equal(f.anonymous, ['ranked_board', 'ranked_years'].includes(f.proname));
  }
  for (const role of ['anon', 'authenticated']) {
    assert.equal(await scalar("select has_schema_privilege($1, 'ranked_private', 'USAGE')", [role]), false);
    const tables = await owner(`select c.relname, c.relrowsecurity,
      has_table_privilege($1, c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') as allowed
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'ranked_private' and c.relkind = 'r' order by c.relname`, [role]);
    assert.deepEqual(tables.map(t => t.relname), ['bests', 'members', 'passages', 'pending']);
    for (const t of tables) {
      assert.equal(t.relrowsecurity, true);
      assert.equal(t.allowed, false);
    }
    assert.equal(await scalar(`select count(*)::integer from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'ranked_private' and has_function_privilege($1,p.oid,'EXECUTE')`, [role]), 0);
  }
  await denied(request(null, 'select public.ranked_me() as result'), '42501');
  await denied(join(null, true), '42501');
  await denied(start(null, '2026-12-22'), '42501');
  await denied(finish(null, alice, []), '42501');
  await denied(request(null, 'select public.ranked_me() as result', [], true), '42501', /Sign in/);
  await denied(request(alice, 'select * from ranked_private.pending'), '42501');
  await denied(request(null, 'select * from ranked_private.bests'), '42501');
  await denied(request(alice, 'update ranked_private.members set joined = true'), '42501');
  await denied(request(alice, 'select ranked_private.server_time() as result'), '42501');
  await denied(request(alice, 'select public.ranked_finish($1::uuid,$2::jsonb,100,999) as result', [alice, '[]']), '42883');
  await denied(request(alice, 'select public.ranked_join(true,$1::text) as result', ['custom']), '42883');

  // Only the owner can control this local clock. No RPC takes an override.
  await db.exec(`
    create table ranked_private.fixture_clock(instant timestamptz not null);
    insert into ranked_private.fixture_clock values ('2025-12-31T23:59:00Z');
    create or replace function ranked_private.server_time() returns timestamptz
      language sql stable set search_path = ''
      as $$ select instant from ranked_private.fixture_clock $$;
  `);
  assert.deepEqual(await years(), [2025]);
  assert.deepEqual(await board(2025), []);
  await denied(board(2026), '22023');
  await denied(board(null), '22023');
  await denied(board(-1), '22023');
  assert.deepEqual(await me(alice), {joined: false, handle: null});
  assert.deepEqual(await join(alice, false), {joined: false, handle: null});
  await denied(join(alice, null), '22023');
  const a = await join(alice, true);
  const b = await join(bob, true);
  const c = await join(carol, true);
  for (const profile of [a, b, c]) {
    checkKeys(profile, ['joined', 'handle']);
    assert.equal(profile.joined, true);
    assert.match(profile.handle, /^runner-[0-9a-f]{16}$/);
    privateResult(profile);
  }
  assert.equal(new Set([a.handle, b.handle, c.handle]).size, 3);
  assert.deepEqual(await me(alice), a);
  assert.deepEqual(await join(alice, true), a);
  assert.deepEqual(await join(carol, false), {...c, joined: false});
  await denied(join(carol, true), 'P0001', /rejoining/);
  await denied(start(alice, '2025-12-31'), '22023');
  await clock('2026-12-21T23:59:59Z');
  await denied(start(alice, '2026-12-21'), '22023');
  await advance(1);
  await denied(start(carol, DAILY_ANCHOR), '42501');
  await denied(start(alice, null), '22023');
  await denied(start(alice, '2026-12-21'), '22023');
  await denied(start(alice, '2026-12-23'), '22023');
  await denied(start(alice, '2026-12-22T00:00:00Z'), '22023');
  assert.deepEqual(await join(carol, true), c);

  assert.equal(DAILY_ANCHOR, '2026-12-22');
  assert.equal(DAILY_STORIES.length, 7);
  const corpus = await owner('select version, slot, body from ranked_private.passages order by version, slot');
  assert.equal(corpus.length, 7);
  for (const [i, row] of corpus.entries()) {
    assert.equal(row.version, 1);
    assert.equal(row.slot, i);
    assert.equal(row.body, normalizeDailyText(DAILY_STORIES[i].text));
  }
  const typography = '“ABC,” ‘X’—Y–Z! It’s 42.';
  assert.equal(await scalar('select ranked_private.normalize_word($1)', [typography]), normalizeDailyText(typography));

  const first = await issue(alice);
  const throttled = await start(alice, first.day);
  assert.deepEqual(throttled, {day: first.day, run_id: null, retry_after_seconds: 3});
  await advance(3);
  const active = await issue(alice);
  assert.notEqual(active.run_id, first.run_id);
  assert.equal(await scalar('select count(*)::integer from ranked_private.pending where user_id=$1', [alice]), 1);
  const words = wordsFor(active.day);
  const bobTicket = await issue(bob);
  await denied(finish(alice, first.run_id, words), '22023', /consumed/);
  await denied(finish(bob, active.run_id, words), '22023', /consumed/);
  await denied(finish(alice, bobTicket.run_id, words), '22023', /consumed/);
  await denied(finish(alice, active.run_id, words.map(() => 'x')), '22023', /too fast/);
  await denied(finish(alice, active.run_id, words), '22023', /too fast/);
  await advance(120);
  const replaceFirst = value => [value, ...words.slice(1)];
  for (const bad of [undefined, null, false, {}, {words, accuracy: 100, wpm: 999}, words.slice(1), [...words, 'extra'],
    ...[null, 1, true, {}, ['a'], '', 'a b', 'a\tb', '\n', '\u00a0', '\ufeff', '\u2003', 'a'.repeat(26), '😀'].map(replaceFirst)]) {
    await denied(finish(alice, active.run_id, bad), '22023');
  }
  await denied(finish(alice, active.run_id, replaceFirst('x'.repeat(17000))), '22023', /too large/);
  assert.deepEqual(await board(2026), []);
  const smart = words.map(w => w.toUpperCase().replace(/^"/, '“').replace(/"$/, '”'));
  const perfect = await finish(alice, active.run_id, smart);
  assert.deepEqual(perfect, {day: active.day, new_best: true, accuracy: 100, wpm: round(words.length / 2)});
  await denied(finish(alice, active.run_id, words), '22023', /consumed/);
  const missing = [...words];
  const punctuation = missing.findIndex(w => w.endsWith(','));
  assert.ok(punctuation >= 0);
  missing[punctuation] = missing[punctuation].slice(0, -1);
  const imperfect = await finish(bob, bobTicket.run_id, missing);
  const count = words.join('').length;
  assert.deepEqual(imperfect, {day: active.day, new_best: true,
    accuracy: round((count - 1) * 100 / count), wpm: round((words.length - 1) / 2)});
  const firstBoard = await board(2026, bob);
  checkBoard(firstBoard);
  assert.deepEqual(firstBoard.map(r => [r.handle, r.days, r.is_self]), [[a.handle, 1, false], [b.handle, 1, true]]);
  assert.ok((await board(2026)).every(r => !r.is_self));

  const incomplete = await issue(alice);
  await denied(finish(alice, incomplete.run_id, words), 'P0001', /finishing/);
  await advance(60);
  await denied(finish(alice, incomplete.run_id, words.slice(1)), '22023', /Incomplete/);
  assert.deepEqual(await board(2026, bob), firstBoard);
  const worse = await play(alice, 45, ws => [ws[0] + 'x', ...ws.slice(1)]);
  assert.equal(worse.new_best, false);
  assert.equal(worse.accuracy, round(count * 100 / (count + 1)));
  assert.deepEqual(await board(2026, bob), firstBoard);
  const faster = await play(alice, 60);
  assert.equal(faster.new_best, true);
  assert.equal(faster.wpm, words.length);
  const slower = await play(alice, 90);
  assert.equal(slower.new_best, false);
  assert.equal((await board(2026))[0].wpm, words.length);
  assert.equal(await scalar('select count(*)::integer from ranked_private.bests where user_id=$1', [alice]), 1);

  const stale = await issue(alice);
  await advance(2701);
  await denied(finish(alice, stale.run_id, words), '22023', /Expired/);
  assert.equal((await board(2026))[0].days, 1);
  // Exercise actual issuance and scoring against all seven JS-selected passages,
  // including the wrap back to slot zero and exact whitespace parity.
  for (let offset = 0; offset <= 7; offset++) {
    const date = new Date(Date.parse(DAILY_ANCHOR) + offset * 86400000);
    const day = date.toISOString().slice(0, 10);
    await clock(`${day}T12:00:00Z`);
    const challenge = dailyChallenge(date.getTime());
    const ticket = await issue(carol);
    const [pinned] = await owner(`select p.slot, p.body from ranked_private.pending r
      join ranked_private.passages p using(version, slot) where r.user_id=$1`, [carol]);
    assert.equal(pinned.slot, challenge.index);
    assert.equal(pinned.body, challenge.text);
    await advance(60);
    const result = await finish(carol, ticket.run_id, challenge.text.split(' '));
    assert.equal(result.accuracy, 100);
    assert.equal(result.wpm, challenge.text.split(' ').length);
  }
  const multi = await board(2026, carol);
  checkBoard(multi);
  assert.equal(multi[0].handle, c.handle);
  assert.equal(multi[0].days, 8);
  assert.equal(multi[0].is_self, true);
  assert.equal(multi[0].wpm, round([...corpus, corpus[0]].reduce((sum, row) => sum + row.body.split(' ').length, 0) / 8));

  await clock('2026-12-30T23:59:30Z');
  const overnight = await play(alice, 90, ws => ws.map(() => '%%%'));
  assert.equal(overnight.day, '2026-12-30');
  assert.equal(overnight.accuracy, 0);
  assert.equal(overnight.wpm, 0);
  const mean = (await board(2026)).find(row => row.handle === a.handle);
  assert.equal(mean.days, 2);
  assert.equal(mean.accuracy, 50);
  assert.equal(mean.wpm, words.length / 2);
  assert.equal((await board(2026))[1].handle, a.handle, 'day count precedes accuracy');
  await clock('2026-12-31T23:59:30Z');
  const closed = await issue(bob);
  const oldBoard = await board(2026);
  await advance(90);
  await denied(finish(bob, closed.run_id, wordsFor(closed.day)), '22023', /Expired/);
  assert.deepEqual(await years(), [2027, 2026]);
  assert.deepEqual(await board(2027), []);
  assert.deepEqual(await board(2026), oldBoard);
  await denied(board(2025), '22023');
  await denied(board(2028), '22023');
  await denied(board(2147483647), '22023');

  const currentA = await play(alice, 60);
  const currentB = await play(bob, 120);
  assert.ok(currentA.wpm > currentB.wpm);
  assert.deepEqual((await board(2027)).map(r => r.handle), [a.handle, b.handle]);
  const open = await issue(alice);
  assert.deepEqual(await join(alice, false), {...a, joined: false});
  assert.deepEqual(await me(alice), {...a, joined: false});
  await denied(finish(alice, open.run_id, wordsFor(open.day)), '42501');
  await denied(start(alice, open.day), '42501');
  for (const year of [2026, 2027]) {
    assert.ok((await board(year, alice)).every(row => row.handle !== a.handle && !row.is_self));
  }
  assert.equal(await scalar('select count(*)::integer from ranked_private.pending where user_id=$1', [alice]), 0);
  assert.deepEqual(await join(alice, true), a);
  await denied(finish(alice, open.run_id, wordsFor(open.day)), '22023', /consumed/);
  assert.deepEqual(await board(2026), oldBoard);
  assert.equal((await board(2027, alice))[0].is_self, true);
  assert.deepEqual(await me(bob), b);

  for (const user of people) await join(user, false);
  assert.deepEqual(await years(), [2027]);
  assert.deepEqual(await board(2026), []);
  assert.deepEqual(await board(2027), []);
  await advance(6);
  for (const user of people) await join(user, true);
  assert.deepEqual(await years(alice), [2027, 2026]);
  assert.deepEqual(await board(2026), oldBoard);

  // Owner-only fixtures distinguish sorting by precise values from sorting by
  // rounded output and exercise deterministic ordering plus the public limit.
  await clock('2027-02-01T12:00:00Z');
  await db.exec(`
    insert into auth.users(id,email)
      select md5('fixture-' || i)::uuid, 'bulk-' || i || '@example.invalid' from generate_series(1,105) i;
    insert into ranked_private.members(user_id,handle,joined)
      select md5('fixture-' || i)::uuid, 'runner-' || lpad(to_hex(i),16,'0'), true from generate_series(1,105) i;
    insert into ranked_private.bests(user_id,day,correct,attempted,correct_words,elapsed_us)
      select md5('fixture-' || i)::uuid, date '2027-01-02',
        case when i=2 then 10000 else 9999 end,
        case when i=2 then 10001 else 10000 end,
        50, case when i=3 then 59999999 else 60000000 end
      from generate_series(1,105) i;
  `);
  const capped = await board(2027);
  checkBoard(capped);
  assert.equal(capped.length, 100);
  assert.deepEqual(capped.slice(2, 5).map(r => r.handle), [2, 3, 1].map(i => `runner-${String(i).padStart(16, '0')}`));
  assert.equal(capped[2].accuracy, capped[3].accuracy);
  assert.equal(capped[3].wpm, capped[4].wpm);
  assert.ok(capped.slice(5).every((r, i) => r.handle > capped[i + 4].handle));
  await owner("delete from auth.users where email like 'bulk-%'");
  assert.equal((await board(2027)).length, 2);

  await issue(alice);
  assert.equal(await scalar('select count(*)::integer from ranked_private.pending where user_id=$1', [alice]), 1);
  await owner('delete from auth.users where id=$1', [alice]);
  const [remaining] = await owner(`select
    (select count(*)::integer from ranked_private.members where user_id=$1) members,
    (select count(*)::integer from ranked_private.pending where user_id=$1) pending,
    (select count(*)::integer from ranked_private.bests where user_id=$1) bests`, [alice]);
  assert.deepEqual(remaining, {members: 0, pending: 0, bests: 0});
  assert.deepEqual((await board(2027)).map(r => r.handle), [b.handle]);
  assert.ok((await board(2026)).every(r => r.handle !== a.handle));
  assert.deepEqual(await me(bob), b);
  await owner('delete from auth.users');
  assert.deepEqual(await years(), [2027]);
  assert.deepEqual(await board(2027), []);
  assert.equal(await scalar('select current_user'), 'postgres');
  console.log('Ranked Daily PostgreSQL integration checks passed.');
} finally {
  await db.close();
}
