import { DAILY_STORIES } from './daily-stories.js';

export const DAILY_ANCHOR = '2026-12-22';
const DAY_MS = 86400000;
const utcDay = value => Math.floor(new Date(value).getTime()/DAY_MS);
const dayDate = day => new Date(day*DAY_MS).toISOString().slice(0,10);

export function normalizeDailyPunctuation(text) {
  return text.replace(/[‘’]/g,"'").replace(/[“”]/g,'"').replace(/[—–]/g,'-');
}

export function normalizeDailyText(text) {
  return normalizeDailyPunctuation(text).toLowerCase();
}

export function dailyChallenge(now=Date.now()) {
  const day=utcDay(now), offset=Math.max(0,day-utcDay(DAILY_ANCHOR));
  const index=offset%DAILY_STORIES.length, story=DAILY_STORIES[index];
  return {date:dayDate(day),number:offset+1,index,id:story.id,title:story.title,text:normalizeDailyText(story.text)};
}

export function dailyLabel(challenge) {
  return `Daily Story #${challenge.number} · ${challenge.date} UTC`;
}

export function dailyAccuracy(result) {
  return `${Math.floor(result.correct*1000/result.attempted)/10}%`;
}

export function validDailyResult(result) {
  return !!result&&Number.isSafeInteger(result.correct)&&Number.isSafeInteger(result.attempted)&&result.attempted>0&&result.correct>=0&&result.correct<=result.attempted&&Number.isFinite(result.wpm)&&result.wpm>=0;
}

export function dailyRecords(raw) {
  try {
    const parsed=JSON.parse(raw);
    if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))return {};
    return Object.fromEntries(Object.entries(parsed).filter(([date,result])=>/^\d{4}-\d{2}-\d{2}$/.test(date)&&validDailyResult(result)));
  } catch { return {}; }
}

// Keep the original counts: display rounding must never decide a record.
export function recordDaily(records,date,result) {
  if(!validDailyResult(result))return records;
  const previous=records[date];
  if(validDailyResult(previous)){
    const a=result.correct*previous.attempted, b=previous.correct*result.attempted;
    if(a<b||(a===b&&result.wpm<=previous.wpm))return records;
  }
  return {...records,[date]:{correct:result.correct,attempted:result.attempted,wpm:result.wpm}};
}

export function dailyStreak(records,now=Date.now()) {
  let day=utcDay(now),count=0;
  if(!validDailyResult(records[dayDate(day)]))day--;
  while(validDailyResult(records[dayDate(day)])){count++;day--;}
  return count;
}

export function dailyShare(challenge,result,streak,href) {
  const url=new URL(href);url.search='';url.hash='';url.searchParams.set('mode','daily');
  return [`${dailyAccuracy(result)} accuracy`,`Streak: ${streak} ${streak===1?'day':'days'}`,`${result.wpm} WPM`,`${dailyLabel(challenge)} — ${challenge.title}`,url.href].join('\n');
}

export const STORIES = [
  { title: 'The door in the woods', text: 'the door at the end of the path had not been there yesterday. you knew these woods. you knew every tree, every stone, every turn. but here was a little orange door, standing alone in the morning mist. you reached for the handle. somewhere on the other side, someone was waiting.' },
  { title: 'A pocket full of stars', text: 'the first star fell into your pocket on a quiet night. it was warm, like a pebble left in the sun. by morning, three more had joined it. you carried them to the highest hill and opened your hands. the sky leaned closer. for a moment, even the moon held its breath.' },
  { title: 'The last train home', text: 'a little train waited at a station that no map could find. its windows glowed gold against the rain. the conductor tipped his hat and asked where you wanted to go. home, you said. he smiled. everyone says that. the wheels began to turn, and the city slowly became a forest.' },
  { title: 'Something beyond the sea', text: 'the ocean was cold, but the boat was kind. you followed a paper map past islands shaped like sleeping giants. at sunset, a whale surfaced beside you. it carried a garden on its back. tiny lanterns hung from the trees. you tied your boat to a root and stepped into the light.' },
  { title: 'The rooftop garden', text: 'above the noisy city, a garden grew in secret. you found it by following a yellow bird up seven flights of stairs. the tomatoes were blue. the flowers whispered your name. an old woman handed you a watering can and pointed to an empty pot. every good story, she said, begins with a little care.' },
  { title: 'A very small dragon', text: 'the dragon in your kitchen was no bigger than a cup. it sneezed sparks into the sugar and curled up beside the kettle. you gave it a name and a piece of toast. outside, the world was cold and gray. inside, something small and wonderful was learning how to fly.' },
  { title: 'The moving mountain', text: 'one morning, the mountain took a step. cups rattled. birds scattered. the whole village watched as it slowly turned toward the sunrise. you packed a lunch and ran after it. when you finally caught up, a voice rumbled from deep within the stone. would you like to see what lies beyond the clouds?' },
  { title: 'A letter to tomorrow', text: 'you wrote a letter to tomorrow and left it beneath a stone. you asked for rain, for courage, for one more chance. the next day, a letter waited in its place. the paper smelled of grass. the handwriting looked familiar. just keep going, it said. you are closer than you think.' }
];

export const WORDS_200 = Object.freeze(`the be of and a to in he have it that for they i with as not on she at by this we you do but from or which one would all will there say who make when can more if no man out other so what time up go about than into could state only new year some take come these know see use get like then first any work now may such give over think most even find day also after way many must look before great back through long where much should well people down own just because good each those feel seem how high too place little world very still nation hand old life tell write become here show house both between need mean call develop under last right move thing general school never same another begin while number part turn real leave might want point form off child few small since against ask late home interest large person end open public follow during present without again hold govern around possible head consider word program problem however lead system set order eye plan run keep face fact group play stand increase early course change help line`.split(' '));

// Sample uniformly from all indices except the last one, without a retry loop.
export function generateBatch(rng = Math.random, previous = '') {
  let skip = WORDS_200.indexOf(previous);
  return Array.from({length: 50}, () => {
    const pick = Math.floor(rng() * (WORDS_200.length - Number(skip >= 0)));
    skip = skip >= 0 && pick >= skip ? pick + 1 : pick;
    return WORDS_200[skip];
  });
}

const COMMON = {the:['teh','hte','th'],and:['adn','nad'],you:['yuo','oyu'],your:['yuor'],was:['wsa'],with:['wiht'],that:['taht'],there:['thier','ther'],their:['thier'],from:['form'],friend:['freind'],because:['becuase'],little:['littel'],quiet:['qu iet'],every:['evrey'],through:['throught'],would:['woudl'],could:['coudl'],should:['shoudl'],of:['fo'],to:['ot']};
export function classifyWord(typed, expected) {
  const a=typed.toLowerCase(), b=expected.toLowerCase();
  if(a===b) return 'correct';
  const punctuation=/[^a-z0-9]/g;
  if(a.replace(/[a-z0-9]/g,'')!==b.replace(/[a-z0-9]/g,'')) return 'fall';
  const aw=a.replace(punctuation,''), bw=b.replace(punctuation,'');
  if(COMMON[bw]?.includes(aw)) return 'stumble';
  if(aw.length===bw.length && aw.length>1){
    for(let i=0;i<aw.length-1;i++){
      if(aw.slice(0,i)+aw[i+1]+aw[i]+aw.slice(i+2)===bw) return 'stumble';
    }
  }
  return 'fall';
}
export function matchingPrefix(typed, expected) {
  let i=0;while(i<typed.length && i<expected.length && typed[i].toLowerCase()===expected[i].toLowerCase())i++;return i;
}
export function layoutWords(text, measure, gap=19) {
  let x=0;return text.split(' ').map(word=>{const item={word,x,width:measure(word)};x+=item.width+gap;return item;});
}
