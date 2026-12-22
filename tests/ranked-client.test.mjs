import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

// Load browser ES modules without requiring a package.json or a particular Node module mode.
async function browserModule(name){
  const source=await readFile(new URL(`../dist/${name}`,import.meta.url),'utf8');
  return import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
}
const {projectConfig,callbackURL,clientOptions,rpc,seasons,boardRows,renderRows,mountRanked}=await browserModule('ranked.js');
const {default:blank}=await browserModule('ranked-config.js');
const key='sb_publishable_abcdefghijklmnop12345678';
const config={url:'https://exampleproject.supabase.co/',anonKey:key};

test('default configuration is inert, including with an injected SDK',()=>{
  assert.equal(projectConfig(blank),null);
  assert.equal(mountRanked(blank,{}, {sdk:{createClient(){assert.fail('SDK loaded');}}}),null);
});

test('only HTTPS Supabase project origins and public publishable keys are accepted',()=>{
  const project=projectConfig(config);
  assert.equal(project.url,'https://exampleproject.supabase.co');
  assert.equal(project.anonKey,key);
  assert.notEqual(project.storageKey,projectConfig({...config,url:'https://anotherproject.supabase.co'}).storageKey);
  for(const url of ['http://exampleproject.supabase.co','https://exampleproject.supabase.co.evil.test','https://exampleproject.supabase.co/path','https://name@project.supabase.co','https://project.supabase.co?x=1','https://project.supabase.co/#token','not a url']){
    assert.equal(projectConfig({...config,url}),null);
  }
  for(const anonKey of ['',null,'sb_secret_abcdefghijklmnop12345678','service_role','sb_publishable_short'])assert.equal(projectConfig({...config,anonKey}),null);
  assert.deepEqual(clientOptions(project),{auth:{flowType:'pkce',persistSession:true,detectSessionInUrl:true,storageKey:project.storageKey}});
});

test('PKCE callback preserves the trusted nested game directory without query or hash',()=>{
  for(const origin of ['https://riverdevprojects.github.io','https://riverirvine.com']){
    for(const suffix of ['?mode=daily&code=private#fragment','index.html?next=https://other.example/#access_token=private','']){
      assert.equal(callbackURL(`${origin}/typerun/${suffix}`),`${origin}/typerun/`);
    }
  }
  assert.equal(callbackURL('http://127.0.0.1:5173/index.html?mode=daily'),'http://127.0.0.1:5173/');
  assert.throws(()=>callbackURL('data:text/plain,hello'));
});

test('RPC wrapper passes named arguments and never exposes a backend error',async()=>{
  const calls=[];
  const client={async rpc(...args){calls.push(args);return {data:args.length===1?[2027,2026]:[],error:null};}};
  assert.deepEqual(await rpc(client,'ranked_years'),[2027,2026]);
  assert.deepEqual(await rpc(client,'ranked_board',{p_year:2026}),[]);
  assert.deepEqual(calls,[['ranked_years'],['ranked_board',{p_year:2026}]]);
  await assert.rejects(rpc({rpc:async()=>({data:null,error:{message:'private details'}})},'ranked_me'),{message:'Request unavailable'});
});

test('server season order, including previous seasons, is retained',()=>{
  assert.deepEqual(seasons([2027,2025,2026,2025]),[2027,2025,2026]);
  for(const data of [[],null,['2027'],[2027.5]])assert.throws(()=>seasons(data));
});

test('anonymous rows are bounded, preserve server ranks and render hostile handles as text',()=>{
  const handle='<img src=x onerror=alert(1)>';
  const record={rank:7,handle,days:4,accuracy:97.234,wpm:52.5,is_self:true};
  const rows=boardRows(Array.from({length:110},()=>record));
  assert.equal(rows.length,100);
  assert.deepEqual(rows[0],{self:true,cells:['7',handle,'4','97.23%','52.5']});
  assert.deepEqual(boardRows([]),[]);
  assert.throws(()=>boardRows({}));
  const node=tag=>({tag,children:[],appendChild(child){this.children.push(child);},set innerHTML(value){assert.fail('HTML must never be parsed');}});
  const doc={createDocumentFragment:()=>node('fragment'),createElement:tag=>node(tag)};
  const body={replaceChildren(fragment){this.children=fragment.children;}};
  renderRows(body,rows.slice(0,1),doc);
  assert.equal(body.children[0].className,'ranked-self');
  assert.deepEqual(body.children[0].children.map(cell=>cell.tag),['td','td','td','td','td']);
  assert.equal(body.children[0].children[1].textContent,`${handle} (you)`);
  assert.equal(body.children[0].children[1].children.length,0);
  renderRows(body,[],doc);
  assert.equal(body.children.length,0);
});
