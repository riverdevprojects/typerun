/* Optional staging adapter. No SDK, network or DOM work at module evaluation. */
export function projectConfig(config){
  if(typeof config?.url!=='string'||typeof config.anonKey!=='string')return null;
  try{
    const url=new URL(config.url);
    if(url.protocol!=='https:'||url.username||url.password||url.port||url.pathname!=='/'||url.search||url.hash)return null;
    if(!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.supabase\.co$/.test(url.hostname))return null;
    if(!/^sb_publishable_[A-Za-z0-9_-]{16,}$/.test(config.anonKey))return null;
    return {url:url.origin,anonKey:config.anonKey,storageKey:`typerun-${url.hostname}-auth`};
  }catch{return null;}
}

export function callbackURL(href){
  const url=new URL('./',href);
  if(!['https:','http:'].includes(url.protocol)||url.username||url.password)throw new Error('Unsupported page');
  url.search='';url.hash='';
  return url.href;
}

export function clientOptions(project){
  return {auth:{flowType:'pkce',persistSession:true,detectSessionInUrl:true,storageKey:project.storageKey}};
}

export async function rpc(client,name,args){
  const response=args===undefined?await client.rpc(name):await client.rpc(name,args);
  if(!response||response.error||response.data==null)throw new Error('Request unavailable');
  return response.data;
}

export function seasons(data){
  if(!Array.isArray(data)||!data.length||data.some(year=>!Number.isInteger(year)||year<1000||year>9999))throw new Error('Invalid seasons');
  return [...new Set(data)]; // The server, not the device, supplies the current year first.
}

const numeric=value=>typeof value==='number'&&Number.isFinite(value);
const metric=value=>numeric(value)?String(Math.round(value*100)/100):'—';
export function boardRows(data){
  if(!Array.isArray(data))throw new Error('Invalid board');
  return data.slice(0,100).map(row=>{
    if(!row||typeof row.handle!=='string'||!Number.isInteger(row.rank)||!Number.isInteger(row.days))throw new Error('Invalid row');
    return {self:row.is_self===true,cells:[String(row.rank),row.handle,String(row.days),numeric(row.accuracy)?`${metric(row.accuracy)}%`:'—',metric(row.wpm)]};
  });
}

export function renderRows(body,rows,doc=body.ownerDocument){
  const fragment=doc.createDocumentFragment();
  for(const row of rows){
    const tr=doc.createElement('tr');
    if(row.self)tr.className='ranked-self';
    row.cells.forEach((value,index)=>{
      const cell=doc.createElement('td');
      cell.textContent=index===1&&row.self?`${value} (you)`:value;
      tr.appendChild(cell);
    });
    fragment.appendChild(tr);
  }
  body.replaceChildren(fragment);
}

function loadSDK(){
  return new Promise((resolve,reject)=>{
    const script=document.createElement('script');
    script.src=new URL('./vendor/supabase.js',import.meta.url).href;
    script.async=true;
    script.onload=()=>typeof globalThis.supabase?.createClient==='function'?resolve(globalThis.supabase):reject(new Error('SDK unavailable'));
    script.onerror=()=>reject(new Error('SDK unavailable'));
    document.head.appendChild(script);
  });
}

function callbackState(href){
  const url=new URL(href),fragment=new URLSearchParams(url.hash.slice(1));
  const has=name=>url.searchParams.has(name)||fragment.has(name);
  return {failed:has('error')||has('error_description')||has('error_code'),code:has('code')};
}

function cleanCallback(){
  try{
    const url=new URL(location.href);
    for(const name of ['code','error','error_code','error_description','access_token','refresh_token','provider_token','provider_refresh_token'])url.searchParams.delete(name);
    if(/(?:^#|&)(?:error|error_code|error_description|access_token|refresh_token|code)=/.test(url.hash))url.hash='';
    history.replaceState(history.state,'',url);
  }catch{}
}

const today=()=>new Date(Date.now()).toISOString().slice(0,10);
const userId=session=>typeof session?.user?.id==='string'&&session.user.id?session.user.id:null;
const validProfile=value=>value&&typeof value.joined==='boolean'&&(typeof value.handle==='string'||(!value.joined&&value.handle==null));

// Tests can supply the official SDK interface directly; there is no URL or window debug switch.
export function mountRanked(config,game,{sdk}={}){
  const project=projectConfig(config);
  if(!project)return null;
  const $=id=>document.getElementById(id);
  const opener=$('leaderboard'),panel=$('ranked-board'),year=$('ranked-year');
  const redirect=callbackURL(location.href);
  if(window.self!==window.top){
    const link=$('ranked-external');link.href=redirect;link.hidden=false;
    return {isOpen:()=>false,handlesKey:e=>e.key==='Tab'&&document.activeElement===link,
      reset(){},capture(){},finish(){},shareURL:()=>redirect};
  }
  const start=$('ranked-start'),login=$('ranked-login'),logout=$('ranked-logout');
  const join=$('ranked-join'),leave=$('ranked-leave'),recheck=$('ranked-recheck');
  const callback=callbackState(location.href);
  let client=null,identity=null,profile=null,accountReady=false,accountError=false;
  let authVersion=0,profileVersion=0,boardVersion=0,intentVersion=0,viewVersion=0;
  let busy=false,starting=false,active=null,submission=null,wasPaused=false,returnFocus=null;
  let accountMessage='Checking account…',authNotice='',knownYears=[];
  const set=(id,value,bad=false)=>{
    const el=$(id);el.textContent=value;el.classList.toggle('error',bad);
  };
  const announce=(value,bad=false)=>set('ranked-action-status',value,bad);
  const runStatus=(value='',bad=false)=>{
    set('ranked-run-status',value,bad);$('ranked-run-status').hidden=!value;
  };
  const resultStatus=(value='',bad=false)=>{
    set('ranked-result',value,bad);$('ranked-result').hidden=!value;
  };
  const eligible=()=>!!identity&&profile?.joined===true&&accountReady&&!busy&&!active&&game.snapshot().safe;

  function paintAccount(){
    const state=game.snapshot();
    const signedIn=!!identity;
    const alias=profile?.handle?` · ${profile.handle}`:'';
    const message=profile?`${profile.joined?'Joined':'Not participating'}${alias}`:accountMessage;
    set('ranked-account-status',[message,authNotice].filter(Boolean).join(' '),accountError||!!authNotice);
    login.hidden=!client||!accountReady||signedIn||!state.safe;
    logout.hidden=!client||!signedIn;
    join.hidden=!signedIn||!profile||profile.joined;
    leave.hidden=!signedIn||!profile?.joined;
    recheck.hidden=!client||!accountError;
    for(const button of [login,logout,join,leave,recheck])button.disabled=busy;
    start.hidden=!signedIn||!profile?.joined||!state.safe||!!active;
    start.setAttribute('aria-disabled',String(starting||busy));
    let hint='';
    if(active)hint='Your ranked clock is still running. Close to continue.';
    else if(!state.safe)hint='Finish or restart your current game before signing in or starting a ranked run. Close to keep playing.';
    else if(profile?.joined)hint='Starting opens today’s UTC fable and starts the server clock immediately.';
    else if(!signedIn&&accountReady)hint='Google sign-in opens in this tab. You can also close this board and keep playing as a guest.';
    set('ranked-progress',hint);
  }

  function cancelIntent(message=''){
    intentVersion++;
    if(starting){starting=false;start.setAttribute('aria-disabled','false');if(message)announce(message,true);}
  }
  function disarm(reason=''){
    cancelIntent();
    const running=!!active;
    if(active)active.words.length=0;
    active=null;submission=null;
    runStatus(running&&reason?reason:'',!!reason);
    resultStatus();
  }
  function clearBoard(){
    boardVersion++;
    $('ranked-rows').replaceChildren();$('ranked-table-wrap').hidden=true;
    set('ranked-board-status','');
  }
  function reset(){
    disarm();
    if(panel.open){announce('');paintAccount();}
  }

  async function loadBoard(refreshYears=false){
    if(!panel.open)return;
    clearBoard();
    const request=boardVersion,owner=authVersion;
    const current=()=>panel.open&&request===boardVersion&&owner===authVersion;
    if(!client||!accountReady){
      set('ranked-board-status',accountError?'Leaderboard unavailable. Try again later.':'Loading leaderboard…',accountError);
      return;
    }
    set('ranked-board-status','Loading leaderboard…');
    try{
      if(refreshYears||!knownYears.length){
        const previous=Number(year.value),first=knownYears[0];
        year.disabled=true;
        const values=seasons(await rpc(client,'ranked_years'));
        if(!current())return;
        knownYears=values;
        year.replaceChildren();
        for(const value of values){
          const option=document.createElement('option');option.value=String(value);option.textContent=String(value);year.appendChild(option);
        }
        year.value=String(first&&previous!==first&&values.includes(previous)?previous:values[0]);
      }
      const selected=Number(year.value);
      if(!knownYears.includes(selected))throw new Error('Unknown season');
      year.disabled=false;
      const rows=boardRows(await rpc(client,'ranked_board',{p_year:selected}));
      if(!current()||Number(year.value)!==selected)return;
      renderRows($('ranked-rows'),rows);
      set('ranked-caption',`${selected} Daily Story · Top 100`);
      $('ranked-table-wrap').hidden=!rows.length;
      $('ranked-table-wrap').scrollTop=0;
      set('ranked-board-status',rows.length?`${selected} · ${rows.length} ${rows.length===1?'player':'players'} shown.`:`No ranked completions for ${selected} yet.`);
    }catch{
      if(current()){
        year.disabled=!knownYears.length;
        set('ranked-board-status','Could not load results. Select Refresh to try again.',true);
      }
    }
  }

  async function readProfile(){
    if(!client||!identity)return;
    const request=++profileVersion,owner=authVersion;
    accountError=false;accountMessage='Checking participation…';profile=null;paintAccount();
    try{
      const value=await rpc(client,'ranked_me');
      if(request!==profileVersion||owner!==authVersion)return;
      if(!validProfile(value))throw new Error('Invalid account');
      profile={joined:value.joined,handle:value.handle};
      if(!profile.joined&&active)disarm('Participation ended. This run is now local only.');
    }catch{
      if(request!==profileVersion||owner!==authVersion)return;
      accountError=true;accountMessage='Could not check participation. Try checking your account again.';
    }
    paintAccount();
  }

  function sessionChanged(session,force=false){
    const next=userId(session);
    if(!force&&accountReady&&identity===next)return;
    authVersion++;profileVersion++;busy=false;
    disarm('Account changed. This run is now local only.');
    clearBoard();identity=next;profile=null;accountReady=true;accountError=false;
    accountMessage=identity?'Checking participation…':'Signed out.';
    announce('');paintAccount();
    // Do not call another Supabase method inside an auth-state callback.
    const owner=authVersion;
    setTimeout(()=>{
      if(owner!==authVersion)return;
      if(identity)void readProfile();
      if(panel.open)void loadBoard(true);
    },0);
  }

  async function checkSession(){
    if(!client)return;
    const owner=authVersion;
    try{
      const {data,error}=await client.auth.getSession();
      if(owner!==authVersion)return;
      if(error||!data)throw new Error('Session unavailable');
      if(callback.code&&!data.session)authNotice='Google sign-in did not finish. Try again or check the allowed redirect address.';
      if(userId(data.session)===identity&&accountReady){
        if(identity)await readProfile();
        else{accountError=false;accountMessage='Signed out.';paintAccount();}
        if(panel.open)void loadBoard(true);
      }else sessionChanged(data.session,true);
    }catch{
      if(owner!==authVersion)return;
      authVersion++;profileVersion++;identity=null;profile=null;accountReady=false;busy=false;
      disarm('Account unavailable. This run is now local only.');clearBoard();
      accountError=true;accountMessage='Sign-in unavailable. Check your connection and try again.';paintAccount();
      if(panel.open)void loadBoard();
    }
  }

  async function initialize(){
    if(callback.failed)authNotice='Google sign-in was cancelled or failed. Try again or check the allowed redirect address.';
    try{
      const library=sdk??await loadSDK();
      client=library.createClient(project.url,project.anonKey,clientOptions(project));
      client.auth.onAuthStateChange((event,session)=>{
        if(event==='INITIAL_SESSION'&&!accountReady)return;
        if(event==='SIGNED_OUT'||userId(session)!==identity)sessionChanged(session,event==='SIGNED_OUT');
      });
      await checkSession();
    }catch{
      client=null;accountError=true;accountReady=false;
      accountMessage='Account service unavailable. Check the staging configuration or reload later.';
      paintAccount();if(panel.open)void loadBoard();
    }finally{
      if(callback.failed||callback.code)cleanCallback();
      if((callback.failed||callback.code&&(!identity||accountError))&&!panel.open&&!game.snapshot().menu){
        const state=game.snapshot();
        if(state.safe&&!state.paused)openBoard();
        else runStatus('Sign-in did not finish. Open Leaderboard to check your account.',true);
      }
    }
  }

  async function changeParticipation(value){
    if(!accountReady||!identity||!profile||busy||profile.joined===value)return;
    cancelIntent();
    const owner=authVersion,request=++profileVersion;
    busy=true;announce('Saving participation…');paintAccount();
    if(!value)disarm('Ranked submission stopped. This run is now local only.');
    try{
      const updated=await rpc(client,'ranked_join',{p_joined:value});
      if(owner!==authVersion||request!==profileVersion)return;
      if(!validProfile(updated)||updated.joined!==value)throw new Error('Participation unavailable');
      profile={joined:updated.joined,handle:updated.handle};
      announce(value?'You joined. Start a ranked run when ready.':'Your results are hidden from every season.');
      if(panel.open)void loadBoard();
    }catch{
      if(owner!==authVersion||request!==profileVersion)return;
      profile=null;accountError=true;accountMessage='Participation could not be confirmed. Check your account again.';
      announce('Your change was not confirmed.',true);
    }finally{
      if(owner===authVersion&&request===profileVersion){busy=false;paintAccount();}
    }
  }

  async function signIn(){
    if(!client||identity||busy||!accountReady||!game.snapshot().safe||!panel.open)return;
    const owner=authVersion,view=viewVersion;
    busy=true;authNotice='';announce('Opening Google sign-in…');paintAccount();
    try{
      const {data,error}=await client.auth.signInWithOAuth({provider:'google',options:{redirectTo:redirect,skipBrowserRedirect:true}});
      if(owner!==authVersion||view!==viewVersion||!panel.open||!game.snapshot().safe)return;
      if(error||!data?.url)throw new Error('Sign-in unavailable');
      const target=new URL(data.url);
      if(target.origin!==project.url||target.pathname!=='/auth/v1/authorize'||target.username||target.password)throw new Error('Unexpected sign-in address');
      window.location.assign(target.href);
    }catch{
      if(owner===authVersion&&view===viewVersion)announce('Could not open Google sign-in. Check the provider and redirect settings.',true);
    }finally{
      if(owner===authVersion){busy=false;paintAccount();}
    }
  }

  async function signOut(){
    if(!identity||busy)return;
    const owner=authVersion;
    cancelIntent();disarm('Sign-out requested. This run is now local only.');
    profileVersion++;busy=true;profile=null;accountMessage='Signing out…';clearBoard();paintAccount();
    try{
      const {error}=await client.auth.signOut({scope:'local'});
      if(owner!==authVersion)return;
      if(error)throw new Error('Sign-out unavailable');
      sessionChanged(null,true);
    }catch{
      if(owner!==authVersion)return;
      busy=false;accountError=true;accountMessage='Sign-out was not confirmed. Check your account or try signing out again.';
      paintAccount();if(panel.open)void loadBoard(true);
    }
  }

  function openBoard(){
    const state=game.snapshot();
    if(panel.open||state.menu||state.paused)return;
    wasPaused=state.paused;returnFocus=document.activeElement;viewVersion++;
    try{
      panel.showModal();game.pause();
      panel.scrollTop=0;$('ranked-close').focus();
      announce('');paintAccount();void loadBoard(true);
    }catch{
      if(panel.open)panel.close();
      if(!wasPaused&&game.snapshot().paused)game.resume();
    }
  }
  function closeBoard(beginning=false){
    if(!panel.open)return;
    cancelIntent();viewVersion++;clearBoard();panel.close();
    if(!wasPaused)game.resume();
    if(!beginning&&returnFocus?.isConnected&&!returnFocus.disabled&&returnFocus!==document.body){
      returnFocus.focus({preventScroll:true});
    }
    returnFocus=null;
  }

  async function startRanked(){
    if(!panel.open||starting||!eligible()||document.hidden||document.hasFocus?.()===false)return;
    // Keep the button focusable while pending: moving focus revokes this intent.
    start.focus({preventScroll:true});
    const snapshot=game.snapshot(),day=today(),owner=authVersion,view=viewVersion;
    const request=++intentVersion,href=location.href;
    starting=true;start.setAttribute('aria-disabled','true');announce('Starting today’s ranked story…');
    const valid=()=>{
      const state=game.snapshot();
      return request===intentVersion&&owner===authVersion&&view===viewVersion&&panel.open&&
        document.activeElement===start&&!document.hidden&&document.hasFocus?.()!==false&&
        href===location.href&&day===today()&&state.instance===snapshot.instance&&
        state.game===snapshot.game&&state.mode===snapshot.mode&&state.paused&&!state.menu&&eligible();
    };
    try{
      const issued=await rpc(client,'ranked_start',{p_day:day});
      if(!valid()){
        if(request===intentVersion)cancelIntent('Start cancelled. Your current game is unchanged.');
        return;
      }
      if(issued.day!==day||typeof issued.run_id!=='string'||!issued.run_id)throw new Error('Invalid run');
      // begin resets the old instance synchronously. Arm only the newly created Daily.
      const instance=game.begin(day);
      if(instance==null||owner!==authVersion||day!==today()){
        announce('The UTC date changed. Start again for today’s story.',true);return;
      }
      active={instance,day,id:issued.run_id,owner,words:[]};
      runStatus('Ranked Daily Story · Server clock running, including pauses.');
      closeBoard(true);
    }catch{
      if(request===intentVersion&&owner===authVersion)announce('Could not start a ranked run. Check your clock and connection, or keep playing locally.',true);
    }finally{
      if(request===intentVersion){starting=false;start.setAttribute('aria-disabled','false');}
    }
  }

  function capture(instance,word){
    if(active&&active.instance===instance&&active.owner===authVersion)active.words.push(word);
  }
  async function finish(instance,day){
    const run=active;
    if(!run||run.instance!==instance||run.day!==day||run.owner!==authVersion)return;
    active=null;runStatus();
    const ticket={instance,owner:authVersion};submission=ticket;
    resultStatus('Local result above. Checking ranked result…');
    const current=()=>submission===ticket&&ticket.owner===authVersion&&game.snapshot().instance===instance;
    try{
      const result=await rpc(client,'ranked_finish',{p_run_id:run.id,p_words:run.words});
      if(!current())return;
      if(result.day!==day||!numeric(result.accuracy)||!numeric(result.wpm)||typeof result.new_best!=='boolean')throw new Error('Invalid result');
      resultStatus(`Local result above. Ranked: ${metric(result.accuracy)}% accuracy · ${metric(result.wpm)} WPM including pauses. ${result.new_best?'New daily best.':'Your previous daily best stands.'}`);
      if(panel.open)void loadBoard();
    }catch{
      if(current())resultStatus('Local result above. Ranked result not confirmed. Check the leaderboard later; this run will not be resubmitted.',true);
    }finally{
      run.words.length=0;
      if(submission===ticket)submission=null;
    }
  }

  opener.addEventListener('click',openBoard);
  $('ranked-close').addEventListener('click',()=>closeBoard());
  panel.addEventListener('cancel',event=>{event.preventDefault();closeBoard();});
  year.addEventListener('change',()=>{cancelIntent();void loadBoard();});
  $('ranked-refresh').addEventListener('click',()=>{cancelIntent();void loadBoard(true);});
  login.addEventListener('click',signIn);logout.addEventListener('click',signOut);
  join.addEventListener('click',()=>changeParticipation(true));
  leave.addEventListener('click',()=>changeParticipation(false));
  recheck.addEventListener('click',()=>{if(!busy)void checkSession();});
  start.addEventListener('click',startRanked);
  start.addEventListener('blur',()=>{if(starting)cancelIntent('Start cancelled. Select Start again when ready.');});
  const revoke=()=>{if(starting)cancelIntent('Start cancelled. Select Start again when ready.');};
  window.addEventListener('blur',revoke);
  window.addEventListener('hashchange',revoke);
  window.addEventListener('popstate',revoke);
  window.addEventListener('pagehide',()=>{viewVersion++;disarm('Ranked run ended. Continue locally.');clearBoard();});
  window.addEventListener('pageshow',event=>{if(event.persisted){paintAccount();void checkSession();}});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)revoke();});
  opener.hidden=false;
  void initialize();
  return {
    isOpen:()=>panel.open,
    handlesKey(event){
      if(!panel.open)return event.key==='Tab'&&document.activeElement===opener;
      if(event.key==='Escape'&&!event.isComposing){event.preventDefault();if(!event.repeat)closeBoard();}
      else if(event.repeat&&(event.key==='Enter'||event.key===' '))event.preventDefault();
      return true;
    },
    reset,capture,finish,shareURL:()=>redirect
  };
}
