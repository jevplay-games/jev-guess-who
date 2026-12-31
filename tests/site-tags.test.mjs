// The Google Tag Manager loader (public/site-tags.js) and the events (public/track.js), offline: nothing here contacts Google.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {setup} from './helpers.mjs';
import {openPage} from './browser-stub.mjs';
import {handle} from '../server/app.js';
const read=name=>readFile(new URL('../public/'+name,import.meta.url),'utf8');
const loader=await read('site-tags.js'),html=await read('index.html'),LIVE='https://guess-who.jevplay.games/';
function load(href,referrer=''){
  const scripts=[],window={};
  vm.runInNewContext(loader,{window,location:{href},document:{referrer,createElement:()=>({}),head:{append:s=>scripts.push(s.src)}},URL,URLSearchParams,Date});
  // Array.from: the loader pushes the arguments object, as gtag.js requires.
  return {scripts,layer:window.dataLayer&&JSON.parse(JSON.stringify(window.dataLayer.map(e=>e.length===undefined?e:Array.from(e))))};
}
test('the loader is in the head before every module and is the only place with the container id',async()=>{
  const at=html.indexOf('<script src="/site-tags.js"></script>');assert.ok(at>0&&at<html.indexOf('type="module"')&&at<html.indexOf('</head>'));
  assert.equal(html.match(/GTM-|googletagmanager/g),null,'no inline snippet and no noscript frame');
  assert.equal(loader.match(/GTM-[A-Z0-9]+/g).length,1);
  for(const file of ['game.js','track.js'])assert.doesNotMatch(await read(file),/GTM-/);
});
test('the loader runs on the live host only, and never for a Discord Activity',()=>{
  for(const href of ['http://localhost:8787/','https://noul-who.jevplay.games/','https://jevplay.games/','https://guess-who.jevplay.games.evil.example/','https://123.discordsays.com/?frame_id=1',LIVE+'?frame_id=1&instance_id=2'])
    assert.deepEqual(load(href),{scripts:[],layer:undefined},href);
  assert.deepEqual(load(LIVE).scripts,['https://www.googletagmanager.com/gtm.js?id=GTM-PK3C7KPB']);
});
test('consent defaults come first, then the cleaned address, then gtm.js',()=>{
  const {layer}=load(LIVE+'?utm_source=x&code=SECRET&utm_medium=y#launch=SECRET','https://ref.example/a?private=SECRET');
  const denied={ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied'},page={page_location:LIVE+'?utm_source=x&utm_medium=y',page_referrer:'https://ref.example'};
  assert.deepEqual(layer[0],['consent','default',{...denied,analytics_storage:'granted'}]);
  const {region,...consent}=layer[1][2];assert.deepEqual(consent,{...denied,analytics_storage:'denied'});assert.equal(new Set(region).size,32);
  for(const code of ['DE','FR','IS','LI','NO','GB','CH'])assert.ok(region.includes(code));
  assert.deepEqual(layer[2],['set',page]);assert.deepEqual(layer[3],page);assert.equal(layer[4].event,'gtm.js');assert.equal(layer.length,5);
  assert.doesNotMatch(JSON.stringify(layer),/SECRET|launch/);
  assert.equal(load(LIVE,LIVE+'x?private=1').layer[3].page_referrer,LIVE+'x');assert.equal(load(LIVE).layer[3].page_referrer,'');
});
test('pages allow the Google hosts and nothing else new; Discord pages and API answers do not',async t=>{
  const {DB,env}=await setup();t.after(()=>DB.close());const base="default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";
  const csp=async path=>(await handle(new Request(env.ORIGIN+path),env)).headers.get('content-security-policy');
  const tag='https://www.googletagmanager.com',both=`${tag} https://*.google-analytics.com`;
  assert.equal(await csp('/'),base.replace("script-src 'self'",`script-src 'self' ${tag}`).replace('data:',`data: ${both}`).replace("connect-src 'self'",`connect-src 'self' ${both}`));
  assert.equal(await csp('/api/health'),base);assert.doesNotMatch(await csp('/?frame_id=1'),/google/);
});

const KEYS=['game_name','opponent','difficulty','ranked','result','method','content_type','content_id','export_format'];
/** The real page against the real server, with a data layer as the loader leaves it. */
async function site(t){
  const {DB,store,env}=await setup();t.after(()=>DB.close());let cookie='';const layer=[];globalThis.dataLayer=layer;t.after(()=>delete globalThis.dataLayer);
  const w={store,me:{},intercept:()=>null};
  w.fetch=async(url,options={})=>{
    const method=options.method??'GET',forced=await w.intercept(method,url);if(forced)return forced;
    const response=await handle(new Request(env.ORIGIN+url,{method,body:options.body,headers:{...options.headers,cookie,...(method==='POST'?{Origin:env.ORIGIN}:{})}}),env);
    const set=response.headers.get('set-cookie');if(set)cookie=set.split(';')[0];
    return url==='/api/me'?Response.json({...await response.json(),...w.me}):response;
  };
  w.open=options=>openPage(t,{fetch:w.fetch,ready:$=>/^Your turn|^Match complete|^The opponent guessed/.test($('turn-status').textContent)&&!$('new-game').disabled,...options});
  /** New events as [name, the set parameters]; checks that each one sets every key. */
  w.events=()=>layer.splice(0).map(({event,...params})=>{assert.deepEqual(Object.keys(params),KEYS);assert.equal(params.game_name,'guess-who');return [event,Object.fromEntries(Object.entries(params).filter(([k,v])=>k!=='game_name'&&v!==undefined))];});
  w.match=async()=>JSON.parse((await store.all('SELECT payload_json FROM matches ORDER BY created_at DESC,rowid DESC LIMIT 1'))[0].payload_json);
  return w;
}
const confirming=($,value='confirm')=>{const d=$('confirm-dialog');d.showModal=()=>{d.returnValue=value;setTimeout(()=>d.listeners.close.splice(0).forEach(fn=>fn()));};};
const ask=async $=>{$('question').value=$('question-options').children[0].value;for(const fn of $('question').listeners.input)fn();await $('ask').click();};
const guess=async($,id)=>{confirming($);await $('board').children.find(c=>c.dataset.index===Number(id.slice(1))-1).click();};
const game={opponent:'local',difficulty:'jev',ranked:false};

test('a match reports one start and one finish; opening the page and reloading report nothing',async t=>{
  const w=await site(t);let $=await w.open();assert.deepEqual(w.events(),[],'the match the page opens is not a start');
  await ask($);assert.deepEqual(w.events().slice(0,1),[['game_start',game]]);
  $=await w.open();assert.deepEqual(w.events(),[],'a resumed match does not start again');
  const m=await w.match();
  if(m.state.phase==='active'){await guess($,m.initial.jev);assert.deepEqual(w.events(),[['game_finish',{...game,result:'win'}]]);}
  await $('resume').click();assert.deepEqual(w.events(),[],'showing the finished match again reports nothing');
  await w.open();assert.deepEqual(w.events(),[],'nor does a reload');
});
test('a first-move guess is a start and a finish, with the result from the player\'s side',async t=>{
  const w=await site(t),$=await w.open(),m=await w.match();
  await guess($,m.initial.jev==='c01'?'c02':'c01');assert.deepEqual(w.events(),[['game_start',game],['game_finish',{...game,result:'loss'}]]);
});
test('a page that first sees a match already moved or over treats it as known',async t=>{
  const w=await site(t);let n=0;const fresh=async()=>(await import(`../public/track.js?fresh=${++n}`)).trackMatch; // game.js?load=N shares one track.js
  const moved={matchId:'m',mode:'casual',config:{opponent:'jev',difficulty:'easy'},phase:'active',outcome:null,history:[{actor:'human',action:{type:'ask'}}]},over={...moved,phase:'finished',outcome:{winner:'human',reason:'correct_guess'}};
  let trackMatch=await fresh();trackMatch(over);trackMatch(over);assert.deepEqual(w.events(),[]);
  trackMatch=await fresh();trackMatch(moved);assert.deepEqual(w.events(),[]);trackMatch(over);trackMatch(over);
  assert.deepEqual(w.events(),[['game_finish',{opponent:'jev',difficulty:'easy',ranked:false,result:'win'}]]);
});
test('a cancelled guess, a refused move and a resignation before the first move report nothing',async t=>{
  const w=await site(t),$=await w.open();
  confirming($,'cancel');await $('board').children[0].click();
  w.intercept=(method,url)=>url.endsWith('/actions')?Response.json({error:'internal_error'},{status:500}):null;await ask($);assert.deepEqual(w.events(),[]);
  await w.open();w.intercept=()=>null; // forget the pending action
  const again=await w.open();confirming(again);await again('resign').click();assert.deepEqual(w.events(),[]);
});
test('a match that expires on the open page is expired, and practice without a server is local',async t=>{
  const w=await site(t),$=await w.open(),m=await w.match(),id=m.state.matchId;
  const view=(await (await w.fetch(`/api/games/${id}`)).json()),moved={...view,history:[{sequence:1,actor:'human',action:{type:'ask',predicateId:'glasses'},answer:true}]};
  const {trackMatch}=await import('../public/track.js');
  trackMatch({...moved,mode:'ranked',matchId:'r',config:{opponent:'jev',difficulty:'hard'},history:[]});trackMatch({...moved,mode:'ranked',matchId:'r',config:{opponent:'jev',difficulty:'hard'}});
  trackMatch({...moved,mode:'ranked',matchId:'r',config:{opponent:'jev',difficulty:'hard'},phase:'finished',outcome:{winner:'jev',reason:'expiration'}});
  const ranked={opponent:'jev',difficulty:'hard',ranked:true};assert.deepEqual(w.events(),[['game_start',ranked],['game_finish',{...ranked,result:'expired'}]]);
  w.intercept=()=>Response.json({error:'internal_error'},{status:503});
  const off=await w.open();await guess(off,'c01');const events=w.events();assert.deepEqual(events.map(e=>e[0]),['game_start','game_finish']);assert.deepEqual(events[0][1],game);assert.match(events[1][1].result,/^(win|loss)$/);
});
test('a report section counts when it comes into view, never twice in a row',async t=>{
  const w=await site(t),$=await w.open(),opened=id=>['select_content',{content_type:'report',content_id:id}];
  await $('tab-reports').click();await $('tab-reports').click();assert.deepEqual(w.events(),[opened('overview')]);
  await $('tab-leaderboard').click();await $('tab-leaderboard').click();await $('tab-analytics').click();assert.deepEqual(w.events(),[opened('leaderboard'),opened('analytics')]);
  await $('tab-play').click();assert.deepEqual(w.events(),[]);await $('tab-reports').click();assert.deepEqual(w.events(),[opened('analytics')]);
  await new Promise(r=>setTimeout(r,50)); // let the report requests end before the database closes
});
test('a sign-in counts once, only after the server names a user',async t=>{
  const w=await site(t),pressed=[];let $=await w.open();globalThis.location.assign=url=>pressed.push(url);
  await $('login').click();assert.deepEqual(pressed,[],'this host has no Discord credentials');assert.equal(globalThis.sessionStorage.getItem('gw:login-started'),null);
  w.me={discordConfigured:true};$=await w.open();globalThis.location.assign=url=>pressed.push(url);
  await $('login').click();assert.deepEqual(pressed,['/api/auth/discord']);assert.equal(globalThis.sessionStorage.getItem('gw:login-started'),'1');assert.deepEqual(w.events(),[],'a click is not a sign-in');
  await w.open({session:{'gw:login-started':'1'}});assert.deepEqual(w.events(),[],'a sign-in the player gave up');
  w.me.user={id:'123456789012345678',name:'PRIVATE'};
  await w.open();assert.deepEqual(w.events(),[],'already signed in');
  await w.open({session:{'gw:login-started':'1'}});assert.deepEqual(w.events(),[['login',{method:'Discord'}]]);
  assert.equal(globalThis.sessionStorage.getItem('gw:login-started'),null);
});
test('an export reports its file type only, and nothing works without the loader',async t=>{
  const w=await site(t),$=await w.open(),url=globalThis.URL.createObjectURL;globalThis.URL.createObjectURL=()=>'blob:x';t.after(()=>{globalThis.URL.createObjectURL=url;});
  await ask($);w.events();await $('export-turns').click();assert.deepEqual(w.events(),[['export_data',{export_format:'csv'}]]);
  await $('tab-reports').click();await $('tab-analytics').click();w.events();await new Promise(r=>setTimeout(r,20));
  await $('export-analytics').click();assert.deepEqual(w.events(),[['export_data',{export_format:'json'}]]);
  delete globalThis.dataLayer;await $('tab-play').click();await $('tab-reports').click();await $('export-analytics').click();assert.equal(globalThis.dataLayer,undefined);
  await new Promise(r=>setTimeout(r,50)); // let the report requests end before the database closes
});
