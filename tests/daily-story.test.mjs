import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import * as engine from '../dist/engine.js';
import * as motion from '../dist/motion.js';
import {DAILY_STORIES} from '../dist/daily-stories.js';

const {DAILY_ANCHOR,dailyChallenge,normalizeDailyText,normalizeDailyPunctuation,dailyLabel,dailyShare,dailyAccuracy,dailyRecords,recordDaily,dailyStreak,classifyWord}=engine;
const day=86400000,launch=Date.parse('2026-12-22T00:00:00Z');
const score=(correct=90,attempted=100,wpm=30)=>({correct,attempted,wpm});

test('the supplied seven fables rotate in corpus order, starting at release',()=>{
  assert.equal(DAILY_ANCHOR,'2026-12-22');
  assert.equal(DAILY_STORIES.length,7);
  assert.equal(new Set(DAILY_STORIES.map(s=>s.id)).size,7);
  assert.equal(DAILY_STORIES[0].title,'The Hare and the Tortoise');
  for(let i=0;i<15;i++){
    const challenge=dailyChallenge(launch+i*day),story=DAILY_STORIES[i%7];
    assert.equal(challenge.number,i+1);
    assert.equal(challenge.index,i%7);
    assert.equal(challenge.id,story.id);
    assert.equal(challenge.title,story.title);
    assert.ok(story.text.length>0);
    assert.equal(challenge.text,normalizeDailyText(story.text));
  }
  assert.equal(dailyChallenge(launch-day*100).index,0);
  assert.equal(dailyChallenge(launch-1).number,1);
});

test('UTC midnight, timezone offsets, leap day and daylight saving do not shift selection',()=>{
  assert.equal(dailyChallenge(launch+day-1).number,1);
  assert.equal(dailyChallenge(launch+day).number,2);
  assert.equal(dailyChallenge('2026-12-23T01:15:00+02:00').date,'2026-12-22');
  assert.equal(dailyChallenge('2026-12-22T16:00:00-08:00').number,2);
  for(const date of ['2027-03-14','2027-11-07','2028-02-29']){
    const t=Date.parse(date+'T00:00:00Z');
    assert.equal(dailyChallenge(t).number,dailyChallenge(t-1).number+1);
    assert.equal(dailyChallenge(t+day-1).date,date);
  }
});

test('keyboard typography preserves punctuation and case-insensitive scoring',()=>{
  assert.equal(normalizeDailyText('“ABC,” ‘X’—Y–Z! It’s 42.'),`"abc," 'x'-y-z! it's 42.`);
  assert.equal(normalizeDailyPunctuation('“ABC” It’s'),`"ABC" It's`);
  assert.equal(normalizeDailyText('A: B; C? (D)...'),'a: b; c? (d)...');
  assert.equal(classifyWord('TEST,','test,'),'correct');
  for(const mark of [',','.',';',':','!',"'",'"','-','?']){
    assert.notEqual(classifyWord('test',`test${mark}`),'correct');
  }
});

test('share leads with accuracy, then streak and speed, stripping unrelated URL state',()=>{
  const challenge=dailyChallenge(launch);
  assert.equal(dailyLabel(challenge),'Daily Story #1 · 2026-12-22 UTC');
  const value=dailyShare(challenge,score(2,3,51),3,'https://example.org/typerun/?ref=abc&mode=words#extra');
  assert.deepEqual(value.split('\n').slice(0,3),['66.6% accuracy','Streak: 3 days','51 WPM']);
  assert.ok(value.includes(challenge.title));
  assert.ok(value.includes(dailyLabel(challenge)));
  assert.equal(value.split('\n').at(-1),'https://example.org/typerun/?mode=daily');
});

test('best persists by unrounded accuracy, exact ties use WPM, and retries are idempotent',()=>{
  const date='2026-12-22';
  const slow=score(9009,10000,12),fast=score(9001,10000,120);
  assert.equal(dailyAccuracy(slow),dailyAccuracy(fast));
  let records=recordDaily({},date,fast);
  records=recordDaily(records,date,slow);
  assert.deepEqual(records[date],slow);
  assert.equal(recordDaily(records,date,fast),records);
  assert.equal(recordDaily(records,date,slow),records);
  assert.equal(recordDaily(records,date,score(0,0,500)),records);
  const tie=score(18018,20000,13);
  records=recordDaily(records,date,tie);
  assert.deepEqual(records[date],tie);
  records=recordDaily(records,'2026-12-23',score());
  const fresh=dailyRecords(JSON.stringify(records));
  assert.deepEqual(fresh,records);
  assert.deepEqual(fresh[date],tie);
  assert.deepEqual(dailyRecords('bad JSON'),{});
  assert.deepEqual(dailyRecords('{"2026-12-23":{"correct":2,"attempted":1,"wpm":4}}'),{});
});

test('streak uses distinct completed UTC dates and resets after a missed day',()=>{
  let records={};
  assert.equal(dailyStreak(records,launch),0);
  for(let i=0;i<3;i++){
    const date=dailyChallenge(launch+i*day).date;
    records=recordDaily(records,date,score());
    records=recordDaily(records,date,score(95));
    assert.equal(dailyStreak(records,launch+i*day),i+1);
  }
  assert.equal(dailyStreak(records,launch+3*day),3);
  assert.equal(dailyStreak(records,launch+4*day),0);
  records=recordDaily(records,dailyChallenge(launch+4*day).date,score());
  assert.equal(dailyStreak(records,launch+4*day),1);
});

const source=readFileSync(new URL('../dist/game.js',import.meta.url),'utf8').replace(/^import .*;\r?\n/gm,'');
function game(storage=new Map(),search='?mode=daily',broken=false,passage=null){
  let now=launch,active=0,resize;
  const noop=()=>{},elements=new Map();
  const drawing=new Proxy({measureText:w=>({width:w.length*14})},{get:(o,k)=>o[k]??noop});
  const document={listeners:{},fonts:{ready:{then:noop}},addEventListener(k,fn){this.listeners[k]=fn;}};
  function element(id){
    if(!elements.has(id))elements.set(id,{id,value:'',listeners:{},open:false,disabled:false,attrs:{},
      getContext:()=>drawing,getBoundingClientRect:()=>({width:800,height:300}),
      setAttribute(k,v){this.attrs[k]=v;},removeAttribute(k){delete this.attrs[k];},querySelectorAll:()=>[],
      focus(){document.activeElement=this;},select(){this.selected=true;},showModal(){this.open=true;},close(){this.open=false;},
      addEventListener(k,fn){this.listeners[k]=fn;}});
    return elements.get(id);
  }
  document.getElementById=element;
  const localStorage={getItem(k){if(broken)throw Error();return storage.get(k)??null;},setItem(k,v){if(broken)throw Error();storage.set(k,v);}};
  const context=vm.createContext({...engine,...motion,document,localStorage,URL,URLSearchParams,
    dailyChallenge:t=>passage?{...dailyChallenge(t),text:passage}:dailyChallenge(t),
    location:{search,href:'https://example.org/game/'+search+'#old'},Date:class extends Date{static now(){return now;}},
    devicePixelRatio:1,performance:{now:()=>active},matchMedia:()=>({matches:false}),ResizeObserver:class{constructor(fn){resize=fn;}observe(){}},requestAnimationFrame:noop});
  const run=code=>vm.runInContext(code,context);run(source);
  const click=id=>element(id).listeners.click({preventDefault:noop});
  const edit=value=>{element('typing').value=value;element('typing').listeners.input();};
  const submit=value=>{edit(value);active+=1000;run('commit()');};
  const finish=()=>{for(let i=0;i<2000&&run('canType()');i++)submit(run('expected()'));assert.equal(run('mode'),'complete');};
  const tab=(shiftKey=false)=>{let prevented=false;document.listeners.keydown({key:'Tab',shiftKey,preventDefault(){prevented=true;}});return prevented;};
  return {run,document,element,click,edit,submit,finish,tab,resize,date:t=>{now=t;},wait:ms=>{active+=ms;}};
}

test('smart quotes match gradually and on submission; missing and wrong marks cost accuracy',()=>{
  const g=game(undefined,undefined,false,`"it's"`);
  for(const prefix of ['“','“I','“It','“It’','“It’S','“It’S”']){
    g.edit(prefix);
    assert.equal(g.run('mismatch'),false);
    assert.equal(g.run('storyAccuracy()'),100);
    assert.equal(g.element('typing').value,normalizeDailyPunctuation(prefix));
  }
  g.edit('“It’S” ');
  assert.equal(g.run('correctWords'),1);
  assert.equal(g.element('result-heading').textContent,'100% accuracy');
  for(const wrong of ['“It’S','“It’S!']){
    g.click('play-again');g.submit(wrong);
    assert.equal(g.run('correctWords'),0);
    assert.equal(g.element('result-heading').textContent,'83.3% accuracy');
  }
});

test('ready refreshes at midnight; started challenge stays pinned until replay',()=>{
  const g=game();g.date(launch+day);g.document.listeners.visibilitychange();
  assert.equal(g.run('challenge.number'),2);
  g.edit(g.run('expected()[0]'));g.date(launch+2*day);g.run('refreshReadyDaily()');g.resize();
  assert.equal(g.run('challenge.number'),2);
  g.finish();assert.equal(g.run('latest.challenge.date'),'2026-12-23');
  g.click('play-again');assert.equal(g.run('challenge.number'),3);
});

test('completion stops clocks exactly, hides runway, and offers clipboard fallback',async()=>{
  const g=game(undefined,undefined,false,'one two');
  g.wait(9000);g.edit('one');g.wait(1250);g.click('settings');g.wait(5000);g.click('resume');
  g.run('commit()');g.edit('two');g.wait(750);g.run('commit()');
  g.wait(60000);g.run('syncClock()');g.resize();
  assert.equal(g.run('elapsed'),2);assert.equal(g.run('storyElapsed'),2);
  assert.equal(g.run('latest.result.wpm'),60);
  assert.equal(g.element('canvas-wrap').hidden,true);
  assert.equal(g.tab(),false);assert.equal(g.tab(true),false);
  await g.click('copy-result');
  assert.equal(g.element('share-text').selected,true);
  assert.match(g.element('share-text').value,/^100% accuracy\nStreak: 1 day\n60 WPM/);
  g.click('play-again');assert.equal(g.element('canvas-wrap').hidden,false);
});

test('incomplete and worse retries preserve the saved best and same-day streak',()=>{
  const store=new Map(),g=game(store,undefined,false,'one two');g.finish();
  const best=store.get('typerun-daily-v1');assert.ok(best);
  g.click('play-again');g.submit('bad');assert.equal(store.get('typerun-daily-v1'),best);
  g.finish();assert.equal(store.get('typerun-daily-v1'),best);
  assert.equal(g.run('latest.streak'),1);assert.equal(g.run('falls'),0);
  assert.match(g.element('result-best').textContent,/100% accuracy/);
});

test('Daily settings link, native navigation, resume and practice exit',()=>{
  const g=game(undefined,'');g.click('settings');g.click('daily-mode');
  assert.equal(g.run('isDaily()'),true);assert.equal(g.tab(),false);
  g.click('resume');const input=g.element('typing');
  assert.equal(g.document.activeElement,input);assert.equal(input.attrs.autocorrect,'off');
  assert.equal(input.attrs.autocapitalize,'none');assert.equal(g.tab(true),false);
  g.edit('A');g.element('settings').focus();assert.equal(g.tab(),false);
  g.click('settings');g.click('resume');assert.equal(input.value,'A');
  assert.equal(g.tab(),true);assert.equal(input.value,'');
  g.finish();g.click('settings');g.click('story-mode');g.click('resume');
  assert.equal(g.run('gameMode'),'story');assert.equal(g.element('canvas-wrap').hidden,false);
  assert.equal(input.attrs.autocorrect,undefined);assert.equal(input.attrs.autocapitalize,'off');
  g.edit('It’s');assert.equal(input.value,'It’s');
  g.element('settings').focus();assert.equal(g.tab(),true);
});
