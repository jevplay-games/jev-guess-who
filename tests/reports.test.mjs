// Reports: private turns stay with their owner, shared scopes hold summaries only, Jev is never blamed for another
// source's move, missing data is said to be missing, and a Jagged file holds nothing outside its allowlist.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {setup,userSession,providerMock} from './helpers.mjs';
import {openPage,textOf,press,walk} from './browser-stub.mjs';
import {handle} from '../server/app.js';
import {createMatch,humanAction,advance,verifyMatch,leaderboard} from '../server/matches.js';
import {report,matchLog,evidence} from '../server/reports.js';
import {cleanReason} from '../server/report-people.js';
import {balancedAction} from '../public/shared/strategy.js';
import {analyzeMatch} from '../public/shared/analytics.js';
import {buildReport,evidenceQuality} from '../public/shared/reports.js';
import {pool,interval,trend,tally} from '../public/shared/report-kit.js';
import {offlineReport} from '../public/report-setup.js';
import {randomHex,sha256} from '../server/security.js';
const params=o=>new URLSearchParams(o),act=(m,action)=>({actionId:crypto.randomUUID(),expectedRevision:m.state.revision,action});
/** Answers like the real provider: a spread of probabilities, and a pick that is not always the first or the best option. */
const spread=(index=1)=>async(_url,init)=>{const body=JSON.parse(init.body),ids=Object.keys(body.questions.action.criteria).sort(),pick=ids[index%ids.length],rest=(1-.6)/(ids.length-1);
  return Response.json({...providerMock(body,{choice:pick,confidence:.6}),answers:{action:{type:'choice',choice:pick,confidence:.6,probabilities:Object.fromEntries(ids.map(id=>[id,id===pick?.6:rest]))}},private_dump:'PROVIDER-DUMP'});};
async function play(store,session,env,{mode='ranked',difficulty='normal',fetchImpl=spread(),turns=2,resign=true}={}){
  let m=await createMatch(store,session,{gameId:'noul-who',difficulty,mode,requestId:crypto.randomUUID()},env);
  while(m.state.phase==='active'&&m.events.filter(e=>e.actor==='jev').length<turns)m=m.state.turn==='jev'?(await advance(store,session,m.state.matchId,env,{fetchImpl})).match:await humanAction(store,session,m.state.matchId,act(m,balancedAction(m.state.possible.human)),env);
  if(resign&&m.state.phase==='active'){if(m.state.turn==='jev')m=(await advance(store,session,m.state.matchId,env,{fetchImpl})).match;if(m.state.phase==='active')m=await humanAction(store,session,m.state.matchId,act(m,{type:'resign'}),env);}
  return m;
}
const world=async(t,user=true)=>{const w=await setup();t.after(()=>w.DB.close());w.env.TYPESAFE_API_KEY='SECRET-API-KEY';if(user)await userSession(w.store,w.session);w.session.user=user?{display_name:'Test User'}:null;return w;};
const other=async(w,id='999999999999999999',name='Rival Player')=>{const s={token_hash:await sha256(randomHex()),user_id:null,csrf:randomHex(),context:null,actorKey:'k'},now=Date.now();
  await w.store.run('INSERT INTO sessions(token_hash,csrf,created_at,expires_at) VALUES(?,?,?,?)',s.token_hash,s.csrf,now,now+86400000);
  if(id){await w.store.run('INSERT INTO users(discord_id,display_name,created_at,last_seen_at) VALUES(?,?,?,?)',id,name,now,now);await w.store.run('UPDATE sessions SET user_id=? WHERE token_hash=?',id,s.token_hash);s.user_id=id;}return s;};
const context={guildId:'777777777777777777',channelId:'666666666666666666',interactionId:'555555555555555555',expiresAt:Date.now()+3600000};

test('my record has real counts, sample sizes and per-turn rows for the owner only',async t=>{
  const w=await world(t),m=await play(w.store,w.session,w.env);await play(w.store,w.session,w.env,{mode:'practice'});
  const mine=await report(w.store,w.session,params({}),w.env);
  assert.equal(mine.coverage.stored,2);assert.equal(mine.matches.length,2);const row=mine.matches.find(r=>r.id===m.state.matchId);assert.equal(row.source,'jev');assert.ok(row.jev.jev>=2);
  const jev=mine.decisions.filter(d=>d.source==='jev');assert.equal(jev.length,row.jev.jev);assert.ok(jev.every(d=>d.confidence===.6&&d.latencyMs>=0&&d.attempts===1));
  assert.ok(mine.decisions.some(d=>d.source==='local'));assert.equal(mine.kpis.find(k=>k.label==='Jev decisions').value,jev.length,'local moves are not counted as Jev');
  assert.equal(mine.tables.find(t=>t.id==='quality').rows.reduce((n,r)=>n+r[2],0),jev.length);
  const theirs=await report(w.store,await other(w),params({}),w.env);assert.equal(theirs.coverage.stored,0);assert.deepEqual(theirs.matches,[]);assert.equal(theirs.kpis[1].value,null,'no matches means no win rate, not zero');
});
test('filters narrow the record and bad values are refused',async t=>{
  const w=await world(t);await play(w.store,w.session,w.env);await play(w.store,w.session,w.env,{mode:'practice',difficulty:'easy'});
  const count=async f=>(await report(w.store,w.session,params(f),w.env)).matches.length;
  assert.equal(await count({difficulty:'easy'}),1);assert.equal(await count({mode:'ranked'}),1);assert.equal(await count({source:'local'}),1);assert.equal(await count({place:'server'}),0);assert.equal(await count({from:'2020-01-01',to:'2020-01-02'}),0);assert.equal(await count({from:'2020-01-01'}),2);
  for(const bad of [{difficulty:'x'},{scope:'all'},{from:'yesterday'},{before:'nope'},{scope:'world',player:'123456789012345678'}])await assert.rejects(()=>report(w.store,w.session,params(bad),w.env),/invalid_report_filter/);
});
test('guest matches carried through sign-in stay in the record, and older pages continue without a gap',async t=>{
  const w=await world(t),now=Date.now();await createMatch(w.store,{...w.session,user_id:null},{gameId:'noul-who',difficulty:'easy',mode:'practice',requestId:'guest-match-1'},w.env);
  const seed=await w.store.one('SELECT * FROM matches'),m=JSON.parse(seed.payload_json);
  await w.store.batch(Array.from({length:505},(_,i)=>{const id=`copy-${String(i).padStart(4,'0')}`;return w.store.statement(`INSERT INTO matches(id,user_id,owner_session_hash,request_id,mode,league_id,revision,status,eligible,payload_json,created_at,expires_at) VALUES(?,?,?,?,?,?,0,'active',0,?,?,?)`,id,w.session.user_id,w.session.token_hash,id,'practice',seed.league_id,JSON.stringify({...m,state:{...m.state,matchId:id}}),now-1000-(i>>1),now+1e6);}));
  const first=await report(w.store,w.session,params({}),w.env);assert.equal(first.coverage.stored,506);assert.equal(first.matches.length,500);assert.equal(first.coverage.partial,true);
  const second=await report(w.store,w.session,params({before:first.coverage.next}),w.env);assert.equal(second.matches.length,6);assert.equal(second.coverage.next,null);
  assert.equal(new Set([...first.matches,...second.matches].map(r=>r.id)).size,506);
});
test('shared scopes name players but carry no match, turn, account or place id',async t=>{
  const w=await world(t);w.session.context=context;const m=await play(w.store,w.session,w.env);w.session.context=null;const rival=await other(w);await play(w.store,rival,w.env);
  const all=await report(w.store,rival,params({scope:'world'}),w.env);assert.equal(all.players.length,2);assert.deepEqual(all.players.map(p=>p.name).sort(),['Rival Player','Test User']);assert.equal(all.players.filter(p=>p.isYou).length,1);
  assert.equal(all.matches,null);assert.equal(all.decisions,null);const text=JSON.stringify(all);
  for(const secret of [m.state.matchId,w.session.user_id,rival.user_id,w.session.token_hash,context.guildId,context.channelId,m.seed,m.commitment])assert.ok(!text.includes(secret),'leaked '+secret);
  const one=all.players.find(p=>!p.isYou),only=await report(w.store,rival,params({scope:'world',player:one.key}),w.env);assert.equal(only.coverage.selected,1);assert.equal(only.trend,null,'one player’s playing days are not shown to others');assert.equal(only.players.length,2);
  assert.equal(all.tables.find(t=>t.id==='jev-pooled').rows[0][6]>=0,true);
  const place={...rival,context:w.session.context??context},here=await report(w.store,place,params({scope:'server'}),w.env);assert.equal(here.players.length,1);
  assert.ok(!all.players.some(p=>p.key===here.players[0].key),'a player code from one scope is not the code in another');assert.equal((await report(w.store,place,params({scope:'server',player:all.players.find(p=>!p.isYou).key}),w.env)).coverage.selected,0,'and does not work there');
  const board=JSON.stringify(await leaderboard(w.store,rival,params({scope:'world',period:'all'}),w.env));assert.match(board,/Rival Player/);for(const secret of [m.state.matchId,w.session.user_id,rival.user_id,context.guildId])assert.ok(!board.includes(secret),'the leaderboard leaked '+secret);
  await w.store.run('UPDATE users SET blocked=1 WHERE discord_id=?',w.session.user_id);assert.equal((await report(w.store,rival,params({scope:'world'}),w.env)).players.length,1);
});
test('server and channel scopes need fresh verified context and use only that context',async t=>{
  const w=await world(t);w.session.context=context;await play(w.store,w.session,w.env);const rival=await other(w);
  for(const scope of ['server','channel']){
    await assert.rejects(()=>report(w.store,rival,params({scope}),w.env),/fresh_discord_context_required/);
    await assert.rejects(()=>report(w.store,{...rival,context:{...context,expiresAt:Date.now()-1}},params({scope}),w.env),/fresh_discord_context_required/);
    assert.equal((await report(w.store,{...rival,context},params({scope,guildId:'1',channelId:'2'}),w.env)).players.length,1);
    assert.equal((await report(w.store,{...rival,context:{...context,guildId:'1',channelId:'2'}},params({scope}),w.env)).players.length,0);
  }
  assert.equal((await report(w.store,{...rival,context:{...context,channelId:'2'}},params({scope:'channel'}),w.env)).players.length,0);
});
test('the log shows the position, ordered options, probabilities, request text and timing of each Jev turn',async t=>{
  const w=await world(t);for(const difficulty of ['easy','normal','hard']){
    const m=await play(w.store,w.session,w.env,{difficulty}),log=await matchLog(w.store,w.session,m.state.matchId,w.env),events=m.events.filter(e=>e.actor==='jev');
    assert.equal(log.turns.length,events.length);assert.equal(log.moves.length,m.events.length);
    log.turns.forEach((turn,i)=>{const d=events[i].decision;assert.equal(turn.source,'jev');assert.equal(turn.requestMatches,true,difficulty+' request text is confirmed by its hash');assert.match(turn.question.instructions,/Select the best action/);
      assert.deepEqual(turn.options.map(o=>o.id),d.candidateEvidence.map(c=>c.id));assert.deepEqual(turn.options.map(o=>o.probability),d.candidateEvidence.map(c=>d.probabilities[c.id]));assert.equal(turn.options.filter(o=>o.selected).length,1);
      assert.equal(turn.proposal.exact,true);assert.equal(turn.override,false);assert.equal(turn.confidence,.6);assert.equal(turn.timing.attempts.length,1);assert.equal(turn.timing.attempts[0].inputTokens,256);assert.equal(turn.position.summary[0][1],events[i].metrics.beforeCount);assert.deepEqual(turn.missing,[]);});
    const text=JSON.stringify(log);for(const secret of [m.seed,m.commitment,'SECRET-API-KEY','PROVIDER-DUMP',w.session.user_id,w.session.token_hash])assert.ok(!text.includes(secret));
    await verifyMatch(m);
  }
});
test('other players cannot open a log or make a file, through the functions or the API',async t=>{
  const w=await world(t),m=await play(w.store,w.session,w.env),rival=await other(w),id=m.state.matchId,turn=m.events.find(e=>e.actor==='jev').sequence;
  await assert.rejects(()=>matchLog(w.store,rival,id,w.env),/match_not_found/);await assert.rejects(()=>evidence(w.store,rival,id,{turn,expectedActionId:'ask:hat',reason:'long enough reason'},w.env),/match_not_found/);
  const me=await handle(new Request(w.env.ORIGIN+'/api/me'),w.env),cookie=me.headers.get('set-cookie').split(';')[0],{csrf}=await me.json(),call=(path,o={})=>handle(new Request(w.env.ORIGIN+path,{...o,headers:{cookie,'Content-Type':'application/json',...o.headers}}),w.env);
  assert.equal((await handle(new Request(w.env.ORIGIN+'/api/reports'),w.env)).status,401);assert.equal((await call('/api/reports')).status,200);assert.equal((await call('/api/reports?scope=server')).status,403);
  assert.equal((await call(`/api/reports/matches/${id}/log`)).status,404);const body=JSON.stringify({turn,expectedActionId:'ask:hat',reason:'long enough reason'});
  assert.equal((await call(`/api/reports/matches/${id}/evidence`,{method:'POST',body,headers:{Origin:w.env.ORIGIN}})).status,403,'no CSRF token');
  assert.equal((await call(`/api/reports/matches/${id}/evidence`,{method:'POST',body,headers:{Origin:w.env.ORIGIN,'X-CSRF-Token':csrf}})).status,404);
});
test('a Jagged file has exactly the allowed fields and none of the private ones',async t=>{
  const w=await world(t);w.session.context=context;const m=await play(w.store,w.session,w.env,{difficulty:'hard'}),id=m.state.matchId,log=await matchLog(w.store,w.session,id,w.env),turn=log.turns[0];
  // Junk a future or damaged record might carry next to the known fields.
  const row=await w.store.one('SELECT payload_json FROM matches WHERE id=?',id),stored=JSON.parse(row.payload_json),d=stored.events.find(e=>e.actor==='jev').decision;Object.assign(d,{rawResponse:'PROVIDER-DUMP',apiKey:'SECRET-API-KEY',reasoning:'PRIVATE-NOTE'});d.attempts[0].headers={authorization:'SECRET-API-KEY'};d.attempts[0].detail='free text with SECRET-API-KEY';d.candidateEvidence.forEach(c=>{c.debug='PRIVATE-NOTE';});
  await w.store.run('UPDATE matches SET payload_json=? WHERE id=?',JSON.stringify(stored),id);
  const expected=turn.options.find(o=>!o.selected),before=await w.store.one('SELECT payload_json,revision FROM matches WHERE id=?',id);
  const {evidence:file,removedFromReason,filename}=await evidence(w.store,w.session,id,{turn:turn.turn,expectedActionId:expected.id,reason:'Test User thinks this splits better, mail me@example.com or https://x.test/a?t=1 or <@123456789012345678>, key sk_live_abcdefghij0123456789'},w.env);
  assert.deepEqual(Object.keys(file),['format','label','purpose','game','difficulty','versions','decision','outcome','playerReport','notRecorded','definitions']);assert.equal(file.label,'Jagged');
  assert.deepEqual(Object.keys(file.decision),['turn','position','question','requestSha256','requestTextConfirmed','options','otherLegalActions','jevChoice','appliedMove','changedByGame','tiedTopOptions','confidence','topMargin','comparedWithOffered','timing','search']);
  assert.equal(file.playerReport.expectedMove.id,expected.id);assert.equal(file.playerReport.expectedMove.offeredToJev,true);assert.equal(removedFromReason,5);assert.match(file.playerReport.reason,/splits better/);assert.ok(!filename.includes(id));
  const text=JSON.stringify(file);for(const secret of [id,w.session.user_id,w.session.token_hash,w.session.csrf,context.guildId,context.channelId,context.interactionId,m.seed,m.commitment,m.leagueId,'Test User','SECRET-API-KEY','PROVIDER-DUMP','PRIVATE-NOTE','example.com','x.test','sk_live',...m.events.map(e=>e.requestId).filter(Boolean)])assert.ok(!text.includes(secret),'leaked '+secret);
  assert.deepEqual(await w.store.one('SELECT payload_json,revision FROM matches WHERE id=?',id),before,'making a file stores nothing');
});
test('only finished Jev decisions with a different legal move can be reported',async t=>{
  const w=await world(t),live=await play(w.store,w.session,w.env,{mode:'casual',resign:false,turns:1}),jevTurn=m=>m.events.find(e=>e.actor==='jev').sequence,ask=(m,o={})=>evidence(w.store,w.session,m.state.matchId,{turn:jevTurn(m),expectedActionId:'ask:hat',reason:'long enough reason',...o},w.env);
  await assert.rejects(()=>ask(live),/evidence_unavailable_until_finished/);assert.match((await matchLog(w.store,w.session,live.state.matchId,w.env)).turns[0].blocked,/Finish this match/);
  const local=await play(w.store,w.session,w.env,{mode:'practice'});await assert.rejects(()=>ask(local),/not_a_jev_decision/);
  const failed=await play(w.store,w.session,w.env,{mode:'casual',fetchImpl:async()=>new Response('',{status:401})});await assert.rejects(()=>ask(failed),/not_a_jev_decision/);
  const log=await matchLog(w.store,w.session,failed.state.matchId,w.env);assert.equal(log.turns[0].source,'fallback');assert.equal(log.turns[0].proposal,null);assert.equal(log.turns[0].fallbackReason,'authentication_error');assert.equal(log.turns[0].timing.attempts[0].status,401);assert.match(log.turns[0].blocked,/not Jev/);
  const done=await play(w.store,w.session,w.env),played=(await matchLog(w.store,w.session,done.state.matchId,w.env)).turns[0].applied.id;
  await assert.rejects(()=>ask(done,{expectedActionId:played}),/expected_move_is_the_move_played/);await assert.rejects(()=>ask(done,{expectedActionId:'ask:nothing'}),/expected_move_not_legal/);await assert.rejects(()=>ask(done,{turn:99}),/turn_not_found/);await assert.rejects(()=>ask(done,{reason:'a@b.co'}),/reason_too_short/);await assert.rejects(()=>ask(done,{extra:1}),/invalid_evidence_request/);
});
test('records from before these fields existed still open and say what is missing',async t=>{
  const w=await world(t),m=await play(w.store,w.session,w.env),id=m.state.matchId,edit=async change=>{const old=structuredClone(m);for(const e of old.events)if(e.decision)change(e.decision);await w.store.run('UPDATE matches SET payload_json=? WHERE id=?',JSON.stringify(old),id);return (await matchLog(w.store,w.session,id,w.env)).turns[0];};
  assert.deepEqual((await edit(d=>{delete d.providerChoice;})).missing,[],'one clear top option is Jev’s pick');
  const tied=await edit(d=>{delete d.providerChoice;for(const k of Object.keys(d.probabilities))d.probabilities[k]=.1;});assert.match(tied.missing.join(),/raw pick was not stored/);assert.equal(tied.proposal.exact,false);
  const bare=await edit(d=>{for(const k of ['providerChoice','candidateEvidence','probabilities','confidence','inputHash','promptVersion','attempts','topMargin'])delete d[k];});
  assert.equal(bare.optionsFrom,'rules');assert.ok(bare.options.length);assert.equal(bare.question,null);assert.equal(bare.confidence,null);assert.equal(bare.quality.best,null);assert.equal(bare.timing.attempts,null);assert.ok(bare.missing.length>=5);
  const reworded=await edit(d=>{d.inputHash='0'.repeat(64);});assert.equal(reworded.requestMatches,false);assert.equal(reworded.question,null);assert.match(reworded.missing.join(),/fingerprint does not match/);
  const legacy=JSON.parse(await readFile(new URL('./fixtures/guess-who-replay.json',import.meta.url),'utf8')),made=buildReport([{report:analyzeMatch(legacy),place:'direct'}],{},{turns:true});assert.equal(made.rows.length,1);assert.equal(made.decisions.length,legacy.events.filter(e=>e.actor==='jev').length);
  const now=Date.now();await w.store.run('INSERT INTO results(match_id,user_id,league_id,difficulty,season_id,outcome,reason,created_at,finished_at,metrics_json) VALUES(?,?,?,?,?,?,?,?,?,?)','old',w.session.user_id,'l','easy','2026-01-05','win','correct_guess',now-9,now,'{}');
  const shared=await report(w.store,w.session,params({scope:'world',difficulty:'easy'}),w.env);assert.equal(shared.players[0].wins,1);assert.equal(shared.players[0].confidence,null);
});
test('report arithmetic: pooling, intervals, trend gaps and evidence comparison',()=>{
  assert.deepEqual(pool([{n:1,mean:1,min:1,max:1},{n:3,mean:5,min:2,max:9},null,{n:0,mean:null}]),{n:4,mean:4,min:1,max:9});assert.equal(interval(0,0),null);assert.ok(interval(5,10)[0]<.5&&interval(5,10)[1]>.5);
  const row=(id,day,result)=>({id,createdAt:Date.UTC(2026,0,day),status:result?'finished':'active',result,you:1,opp:1,durationMs:1,jev:{jev:0,forced:0,fallback:0,local:0,attempts:0,failed:0,confidence:null,latency:null}});
  assert.equal(tally([row('a',1,'win'),row('b',1,null)]).winRate,1);const days=trend([row('a',1,'win'),row('b',3,'loss')],[]);assert.equal(days.unit,'day');assert.deepEqual(days.points.map(p=>p.winRate),[1,0]);assert.equal(days.points[0].confidence,null);assert.equal(trend([row('a',1,'win'),{...row('b',1,'loss'),createdAt:Date.UTC(2026,5,1)}]).unit,'week');
  const c=(id,v)=>({id,estimatedWinProbability:v});assert.deepEqual(evidenceQuality({candidateEvidence:[c('a',.4),c('b',.5)],selectedFeatures:c('a',.4)}).best,false);assert.equal(evidenceQuality({candidateEvidence:[c('a',.5),c('b',.5)],selectedFeatures:c('a',.5)}).best,true);assert.equal(evidenceQuality({}).best,null);
  assert.deepEqual(cleanReason('A plain reason with 12 candidates left.'),{text:'A plain reason with 12 candidates left.',removed:0});assert.equal(cleanReason('Call +1 513 555 0100 now').removed,1);
});
test('the page has two top-level views, and every tab names a panel that exists',async()=>{
  const html=await readFile(new URL('../public/index.html',import.meta.url),'utf8'),views=html.slice(html.indexOf('id="view-tabs"'),html.indexOf('id="play-hero"'));assert.deepEqual([...views.matchAll(/id="tab-(\w+)"/g)].map(m=>m[1]),['play','reports']);
  for(const [,id,panel] of html.matchAll(/id="(tab-\w+)" role="tab"[^>]*aria-controls="([\w-]+)"/g))assert.match(html,new RegExp(`id="${panel}"[^>]*role="tabpanel" aria-labelledby="${id}"`));
  const ids=[...html.matchAll(/ id="([\w-]+)"/g)].map(m=>m[1]);assert.equal(new Set(ids).size,ids.length);assert.ok(html.indexOf('id="panel-overview"')>html.indexOf('id="panel-reports"')&&html.indexOf('id="board"')<html.indexOf('id="panel-reports"'));
});
test('the page keeps the match while Reports is open, and a player can inspect and download one decision',async t=>{
  const w=await world(t);const raw=randomHex(),session={token_hash:await sha256(raw),user_id:null,csrf:randomHex(),context:null,actorKey:'k'};await w.store.run('INSERT INTO sessions(token_hash,csrf,created_at,expires_at) VALUES(?,?,?,?)',session.token_hash,session.csrf,Date.now(),Date.now()+86400000);
  await play(w.store,session,w.env,{mode:'casual',difficulty:'hard'});const log=[],fetch=async(url,o={})=>{assert.ok(String(url).startsWith('/'),'no outside request');log.push(`${o.method??'GET'} ${url}`);return handle(new Request(w.env.ORIGIN+url,{method:o.method,body:o.body,headers:{...o.headers,cookie:`jev_session=${raw}`,...(o.method==='POST'?{Origin:w.env.ORIGIN}:{})}}),w.env);};
  const $=await openPage(t,{fetch,ready:$=>/^Your turn/.test($('turn-status').textContent)&&!$('new-game').disabled}),settle=async(check)=>{for(const end=Date.now()+4000;!check();await new Promise(r=>setTimeout(r,5)))if(Date.now()>end)throw Error('timed out: '+$('report-status').textContent+' / '+$('notice').textContent);};
  assert.ok(!log.some(l=>l.includes('/api/reports')),'reports load only when opened');const cards=$('board').children,rows=await w.store.one('SELECT count(*) AS n FROM matches');
  await $('tab-reports').click();await settle(()=>/Finished matches/.test(textOf($('panel-overview'))));assert.equal($('panel-play').hidden,true);assert.equal($('play-toolbar').hidden,true);assert.equal($('panel-reports').hidden,false);assert.match($('report-status').textContent,/Your own stored matches: 2 selected/);
  for(const name of ['players','matches','game','log']){await $(`tab-${name}`).click();await settle(()=>$(`panel-${name}`).children.length&&!$(`panel-${name}`).hidden);assert.equal($('tab-'+name).attributes['aria-selected'],'true');}
  await press($('panel-log'),/^Inspect turn/);await settle(()=>/Match log ready/.test($('report-status').textContent));const text=textOf($('panel-log'));for(const part of ['Position before the move','Options in order','Jev probability','Question sent to Jev','Versions, timing and requests','as Jagged'])assert.match(text,new RegExp(part));
  const nodes=walk($('panel-log')),form=nodes.find(n=>n.tagName==='FORM'),move=walk(form).find(n=>n.tagName==='SELECT'),options=walk(move).filter(n=>n.tagName==='OPTION'&&n.value);move.value=options[0].value;walk(form).find(n=>n.tagName==='TEXTAREA').value='This would have split the group more evenly.';
  await form.listeners.submit[0]({preventDefault(){}});await settle(()=>/Review before you download/.test(textOf($('panel-log'))));const shown=JSON.parse(walk($('panel-log')).find(n=>n.tagName==='PRE').children[0].textContent);assert.equal(shown.label,'Jagged');assert.equal(shown.playerReport.expectedMove.id,options[0].value);
  await $('tab-play').click();assert.equal($('panel-play').hidden,false);assert.equal($('panel-reports').hidden,true);assert.equal($('board').children,cards,'the board was not rebuilt');assert.match($('turn-status').textContent,/^Your turn/);assert.equal((await w.store.one('SELECT count(*) AS n FROM matches')).n,rows.n);
});
test('changing scope clears the old rows at once, a refusal leaves none behind, and a late answer is dropped',async t=>{
  const w=await world(t),rival=await other(w);w.session.context=rival.context=context;await play(w.store,w.session,w.env);await play(w.store,{...rival,context:{...context,channelId:'444444444444444444'}},w.env);
  const raw=randomHex();await w.store.run('INSERT INTO sessions(token_hash,user_id,csrf,context_json,created_at,expires_at) VALUES(?,?,?,?,?,?)',await sha256(raw),w.session.user_id,randomHex(),JSON.stringify(context),Date.now(),Date.now()+86400000);
  let hold=null;const fetch=async(url,o={})=>{const response=await handle(new Request(w.env.ORIGIN+url,{method:o.method,body:o.body,headers:{...o.headers,cookie:`jev_session=${raw}`,...(o.method==='POST'?{Origin:w.env.ORIGIN}:{})}}),w.env);if(hold&&url.includes('scope=server')){const wait=hold;hold=null;await wait;}return response;};
  const $=await openPage(t,{fetch,ready:$=>/^Your turn/.test($('turn-status').textContent)&&!$('new-game').disabled}),settle=async check=>{for(const end=Date.now()+4000;!check();await new Promise(r=>setTimeout(r,5)))if(Date.now()>end)throw Error('timed out: '+$('report-status').textContent);};
  const names=()=>['overview','players','matches','log','game'].map(n=>textOf($('panel-'+n))).join(' '),scope=value=>{const box=walk($('report-filters')).find(n=>n.attributes.id==='rp-scope');box.value=value;box.listeners.change[0]();};
  await $('tab-reports').click();await $('tab-players').click();await settle(()=>$('report-filters').children.length);scope('server');await settle(()=>/Rival Player/.test(names())&&/Test User/.test(names()));
  await w.store.run('UPDATE sessions SET context_json=?',JSON.stringify({...context,expiresAt:Date.now()-1}));scope('channel');assert.doesNotMatch(names(),/Rival Player/,'cleared before the answer arrives');await settle(()=>/Launch \/play-jev/.test($('report-status').textContent));assert.doesNotMatch(names(),/Rival Player/);
  await w.store.run('UPDATE sessions SET context_json=?',JSON.stringify(context));let release;hold=new Promise(r=>{release=r;});scope('server');scope('channel');await settle(()=>/Test User/.test(names()));release();await new Promise(r=>setTimeout(r,60));assert.doesNotMatch(names(),/Rival Player/,'the late server answer is not shown under channel');
  const board=$('leaderboard-content'),pick=value=>{$('leaderboard-scope').value=value;return $('leaderboard-scope').listeners.change[0]();};$('leaderboard-difficulty').value='normal';$('leaderboard-period').value='all';pick('server');await settle(()=>/Rival Player/.test(textOf(board)));
  await w.store.run('UPDATE sessions SET context_json=NULL');pick('channel');assert.equal(textOf(board),'');await settle(()=>/Launch \/play-jev/.test($('notice').textContent));assert.equal(textOf(board),'','a refused leaderboard keeps no old rows');
});
test('offline practice gets the same report from this browser, and no shared scope or Jev log',()=>{
  const empty=offlineReport([],params({scope:'me'}));assert.equal(empty.coverage.stored,0);assert.equal(empty.trend.points.length,0);assert.throws(()=>offlineReport([],params({scope:'world'})),/online server/);
});
