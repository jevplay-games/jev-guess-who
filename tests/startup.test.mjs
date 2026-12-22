// Opening the page must leave a guest one action away from a first move, without duplicate matches, ranked matches or
// provider calls. Loads the real public/game.js (tests/browser-stub.mjs) against the real server handler.
import test from 'node:test';
import assert from 'node:assert/strict';
import {setup,userSession,providerMock} from './helpers.mjs';
import {openPage} from './browser-stub.mjs';
import {handle} from '../server/app.js';
import {createMatch} from '../server/matches.js';
import {randomHex,sha256} from '../server/security.js';
import {discordReady} from '../public/activity.js';

async function world(t,{jev=true}={}){
  const {DB,store,env}=await setup();t.after(()=>DB.close());
  const w={store,env,cookie:'',log:[],provider:0,intercept:()=>null};
  if(jev)env.TYPESAFE_API_KEY='fixture-only-key';
  w.fetch=async(url,options={})=>{
    if(String(url).startsWith('https://api.typesafe.ai/')){w.provider++;return Response.json(providerMock(JSON.parse(options.body)));}
    const method=options.method??'GET';w.log.push(`${method} ${url}`);
    const forced=w.intercept(method,url);if(forced)return forced;
    const response=await handle(new Request(env.ORIGIN+url,{method,body:options.body,headers:{...options.headers,cookie:w.cookie,...(method==='POST'?{Origin:env.ORIGIN}:{})}}),env);
    const set=response.headers.get('set-cookie');if(set)w.cookie=set.split(';')[0];return response;
  };
  w.open=options=>openPage(t,{fetch:w.fetch,ready:$=>/^Your turn|^Match complete|^The opponent guessed/.test($('turn-status').textContent)&&!$('new-game').disabled,...options});
  w.matches=()=>store.all('SELECT * FROM matches ORDER BY created_at');
  w.login=async({user=false}={})=>{ // a browser that already holds a session
    const raw=randomHex(),session={token_hash:await sha256(raw),user_id:null,csrf:randomHex(),context:null,actorKey:'k'};w.cookie=`jev_session=${raw}`;
    await store.run('INSERT INTO sessions(token_hash,csrf,created_at,expires_at) VALUES(?,?,?,?)',session.token_hash,session.csrf,Date.now(),Date.now()+86400000);
    return user?userSession(store,session):session;
  };
  w.create=(session,mode)=>createMatch(store,session,{gameId:'noul-who',difficulty:'normal',mode,requestId:crypto.randomUUID()},env);
  return w;
}
const guessable=$=>$('board').children.filter(card=>!card.disabled).length;
const playable=$=>{assert.match($('turn-status').textContent,/^Your turn/);assert.equal($('question').disabled,false);assert.ok(guessable($)>0);};

test('a clean guest can ask or guess at once: one practice match, no provider call, either starter',async t=>{
  for(let i=0;i<8;i++)await t.test(`visit ${i+1}`,async t=>{
    const w=await world(t),$=await w.open();playable($);
    const rows=await w.matches();assert.equal(rows.length,1);assert.equal(rows[0].mode,'practice');assert.equal(rows[0].eligible,0);
    assert.equal(w.provider,0,'opening the page must not call Jev');
    assert.equal($('mode').value,'practice');assert.equal($('opponent-source').textContent,'Local heuristic');assert.equal($('eligibility').textContent,'Practice · local heuristic');
    $('question').value='glasses';for(const fn of $('question').listeners.input)fn();assert.equal($('ask').disabled,false);
    await $('ask').click();assert.equal(JSON.parse((await w.matches())[0].payload_json).events.filter(e=>e.actor==='human').length,1);
  });
});
test('a signed-in player with Jev configured is never put into a ranked match by opening the page',async t=>{
  const w=await world(t);await w.login({user:true});const $=await w.open();playable($);
  assert.deepEqual((await w.matches()).map(m=>m.mode),['practice']);assert.equal(w.provider,0);
});
test('a match in progress is resumed, not duplicated, and its mode is shown',async t=>{
  const w=await world(t,{jev:false}),session=await w.login();const match=await w.create(session,'casual'),$=await w.open();
  const rows=await w.matches();assert.equal(rows.length,1);assert.equal(rows[0].id,match.state.matchId);assert.equal($('mode').value,'casual');
  assert.ok(!w.log.includes('POST /api/games'));
});
test('a match that expired while the player was away does not leave a dead board',async t=>{
  const w=await world(t),session=await w.login(),old=await w.create(session,'practice');
  old.expiresAt=Date.now()-1;await w.store.run('UPDATE matches SET expires_at=?,payload_json=? WHERE id=?',old.expiresAt,JSON.stringify(old),old.state.matchId);
  playable(await w.open());assert.deepEqual((await w.matches()).map(m=>m.status),['finished','active']);
});
const held=($,text)=>{assert.equal($('new-game').disabled,false);assert.equal($('resume').disabled,false);assert.match($('notice').textContent,text);};
test('a match in progress that cannot be loaded is left alone, and Refresh / reconnect resumes it',async t=>{
  const w=await world(t),session=await w.login({user:true}),match=await w.create(session,'ranked');let down=true;
  w.intercept=(method,url)=>down&&url===`/api/games/${match.state.matchId}`?Response.json({error:'internal_error'},{status:503}):null;
  const $=await w.open({ready:$=>/could not be loaded/.test($('notice').textContent)});held($,/Refresh \/ reconnect/);
  const [row]=await w.matches();assert.equal(row.revision,0);assert.equal((await w.matches()).length,1);
  down=false;await $('resume').click();playable($);assert.deepEqual((await w.matches()).map(m=>m.id),[match.state.matchId]);
});
test('a start that the server never confirmed is not replaced; Refresh / reconnect finds the match',async t=>{
  const w=await world(t);w.intercept=(method,url)=>{if(method!=='POST'||url!=='/api/games')return null;w.intercept=()=>null;
    return w.fetch(url,w.last).then(()=>{throw new TypeError('Failed to fetch');});};
  const fetch=w.fetch;w.fetch=(url,options)=>{if(options?.method==='POST')w.last=options;return fetch(url,options);};
  const $=await w.open({ready:$=>/did not confirm/.test($('notice').textContent)});held($,/may have started/);assert.equal((await w.matches()).length,1);
  await $('resume').click();playable($);assert.equal((await w.matches()).length,1);
});
test('a used launch link does not stop the ranked match in progress from resuming',async t=>{
  const w=await world(t),session=await w.login({user:true}),match=await w.create(session,'ranked');
  const $=await w.open({session:{'gw:launch':'used.token'}});
  assert.ok(w.log.includes('POST /api/context/redeem'));assert.deepEqual((await w.matches()).map(m=>m.id),[match.state.matchId]);
  assert.equal($('mode').value,'ranked');assert.match($('notice').textContent,/invalid_token/);
});
test('a server that answers with errors, or not at all, still leaves a playable and honestly labelled board',async t=>{
  const failures={'session endpoint 503':(m,u)=>u==='/api/me'?Response.json({error:'internal_error'},{status:503}):null,
    'match quota reached':(m,u)=>m==='POST'&&u==='/api/games'?Response.json({error:'rate_limit'},{status:429}):null,
    'cookies blocked':(m,u)=>m==='POST'?Response.json({error:'session_required'},{status:401}):null,
    unreachable:()=>{throw new TypeError('Failed to fetch');}};
  for(const [name,intercept] of Object.entries(failures))await t.test(name,async t=>{
    const w=await world(t);w.intercept=intercept;const $=await w.open();playable($);
    assert.equal((await w.matches()).length,0);assert.equal(w.provider,0);
    assert.equal($('eligibility').textContent,'Offline practice');assert.equal($('opponent-source').textContent,'Local heuristic');assert.match($('notice').textContent,/not Jev/);
  });
});
test('signing in keeps the guest match in progress, and an active ranked match is offered first',async t=>{
  const w=await world(t),session=await w.login({user:true});const active=async()=>(await (await w.fetch('/api/me')).json()).activeMatchId;
  const guest=await w.create({...session,user_id:null},'practice');assert.equal(await active(),guest.state.matchId);
  const ranked=await w.create(session,'ranked');await w.store.run('UPDATE matches SET created_at=created_at-60000 WHERE id=?',ranked.state.matchId);
  assert.equal(await active(),ranked.state.matchId);
});
test('a silent Discord client cannot hold the game back',async()=>{
  await assert.rejects(discordReady({ready:()=>new Promise(()=>{})},10),/did not answer/);
  await discordReady({ready:async()=>{}},10);
});
