// Reports API. Reads only: nothing here writes a match, stores a flag or contacts TypeSafe.
// Own matches may show turns. World, server and channel reports use verified per-match summaries only, never another player's turns.
import {FULL_MASK,MASKS,count,ids,character} from '../public/shared/roster.js';
import {actionId,legalForMask,GAME_ID} from '../public/shared/rules.js';
import {questionCandidates} from '../public/shared/strategy.js';
import {analyzeMatch,decisionDistribution} from '../public/shared/analytics.js';
import {buildReport,matchRow,sourceOf,describeAction,describeResult,evidenceQuality} from '../public/shared/reports.js';
import {SOURCE_NAMES,finite} from '../public/shared/report-kit.js';
import {players,cleanReason} from './report-people.js';
import {requestPayload} from './jev.js';
import {ownedMatch} from './matches.js';
import {assert,canonical,sha256} from './security.js';
const WINDOW=500,COMMUNITY=2000,SCOPES=['me','world','server','channel'];
const ALLOWED={difficulty:['easy','normal','hard','jev'],mode:['practice','casual','ranked'],source:['jev','local','fallback'],result:['win','loss','active'],starter:['human','jev'],place:['server','direct']};
function readFilter(params){
  const filter={};
  for(const [key,values] of Object.entries(ALLOWED)){const v=params.get(key);if(v&&v!=='all'){assert(values.includes(v),400,'invalid_report_filter');filter[key]=v;}}
  for(const key of ['from','to']){const v=params.get(key);if(v){assert(/^\d{4}-\d{2}-\d{2}$/.test(v)&&!Number.isNaN(Date.parse(v)),400,'invalid_report_filter');filter[key]=Date.parse(v)+(key==='to'?86399999:0);}}
  return filter;
}
export async function report(store,session,params,env){
  await store.quota(`report:${session.user_id||session.token_hash}`,60,60000);
  const scope=params.get('scope')||'me';assert(SCOPES.includes(scope),400,'invalid_report_filter');
  const filter=readFilter(params);
  return scope==='me'?ownReport(store,session,params,filter):communityReport(store,session,params,filter,scope,env);
}
async function ownReport(store,session,params,filter){
  const mine='(user_id=? OR (user_id IS NULL AND owner_session_hash=?))',args=[session.user_id??null,session.token_hash],asOf=Date.now();
  let window='',older=[];const before=params.get('before');
  if(before){const m=before.match(/^(\d{1,16}):([a-zA-Z0-9-]{1,80})$/);assert(m,400,'invalid_report_filter');window=' AND (created_at<? OR (created_at=? AND id<?))';older=[Number(m[1]),Number(m[1]),m[2]];}
  const rows=await store.all(`SELECT id,guild_id,created_at,payload_json FROM matches WHERE ${mine}${window} ORDER BY created_at DESC,id DESC LIMIT ?`,...args,...older,WINDOW+1);
  const stored=Number((await store.one(`SELECT count(*) AS n FROM matches WHERE ${mine}`,...args)).n),more=rows.length>WINDOW;if(more)rows.pop();
  const result=buildReport(rows.map(r=>({report:analyzeMatch(JSON.parse(r.payload_json)),place:r.guild_id?'server':'direct'})),filter,{turns:true}),last=rows.at(-1);
  return {scope:'me',private:true,asOf,coverage:{stored,scanned:rows.length,selected:result.rows.length,partial:more||!!before,next:more?`${last.created_at}:${last.id}`:null,limit:WINDOW},
    kpis:result.kpis,trend:result.trend,tables:result.tables,matches:result.rows,decisions:result.decisions.sort((a,b)=>b.at-a.at),players:null};
}
async function communityReport(store,session,params,filter,scope,env){
  if(scope!=='world')assert(session.user_id&&session.context?.expiresAt>Date.now(),403,'fresh_discord_context_required');
  const where=['u.blocked=0'],args=[];
  if(scope!=='world'){where.push('r.guild_id=?');args.push(session.context.guildId);}
  if(scope==='channel'){where.push('r.channel_id=?');args.push(session.context.channelId);}
  const from=`FROM results r JOIN users u ON u.discord_id=r.user_id WHERE ${where.join(' AND ')}`;
  const rows=await store.all(`SELECT r.id,r.user_id,u.display_name,r.league_id,r.difficulty,r.outcome,r.reason,r.created_at,r.finished_at,r.metrics_json ${from} ORDER BY r.id DESC LIMIT ?`,...args,COMMUNITY+1);
  const stored=Number((await store.one(`SELECT count(*) AS n ${from}`,...args)).n),partial=rows.length>COMMUNITY;if(partial)rows.pop();
  // A keyed code names a player inside this one scope and place, and works nowhere else. The Discord account id never leaves the server.
  const place=JSON.stringify([scope,...args]),keys=new Map();for(const r of rows)if(!keys.has(r.user_id))keys.set(r.user_id,(await sha256(`report-player|${env.RATE_LIMIT_HASH_KEY}|${place}|${r.user_id}`)).slice(0,16));
  delete filter.mode;delete filter.source;delete filter.place;
  // The result columns are the verified record; the stored summary only adds measures, and old ones may lack some.
  const entries=rows.map(r=>({report:{...JSON.parse(r.metrics_json),matchId:`result-${r.id}`,phase:'finished',mode:'ranked',source:'jev',eligible:true,difficulty:r.difficulty,leagueId:r.league_id,winner:r.outcome==='win'?'human':'jev',reason:r.reason,createdAt:r.created_at,finishedAt:r.finished_at,durationMs:r.finished_at-r.created_at},place:'server',player:{key:keys.get(r.user_id),name:r.display_name,isYou:r.user_id===session.user_id}}));
  const wanted=params.get('player');if(wanted)assert(/^[a-f0-9]{16}$/.test(wanted),400,'invalid_report_filter');
  const everyone=buildReport(entries,filter,{turns:false}),shown=wanted?buildReport(entries.filter(e=>e.player.key===wanted),filter,{turns:false}):everyone;
  return {scope,private:false,asOf:Date.now(),coverage:{stored,scanned:rows.length,selected:shown.rows.length,partial,next:null,limit:COMMUNITY},
    kpis:shown.kpis,trend:wanted?null:shown.trend,tables:shown.tables,players:players(everyone.rows,20),player:wanted??null,establishedAt:20,matches:null,decisions:null};
}
const FEATURES=[['informationGain','Expected bits','num3'],['expectedRemaining','Expected left','num'],['worstCaseRemaining','Worst case left','int'],['yes','If yes','int'],['no','If no','int'],['guessWinProbability','Chance the guess is right','pct'],['estimatedWinProbability','Search win estimate','pct']];
const number=v=>finite(v)?v:null,code=v=>typeof v==='string'&&/^[a-zA-Z0-9_.:-]{1,80}$/.test(v)?v:null;
const optionOf=(c,order,d)=>({order,id:c.id,label:describeAction(c.action),probability:number(d.probabilities?.[c.id]),selected:c.id===d.actionId,features:Object.fromEntries(FEATURES.map(([k])=>[k,number(c[k])]))});
/** Every Jev-seat turn, rebuilt from the stored events. Uses only masks and answers known at that turn; no secret is read. */
export async function jevTurns(match){
  const masks={human:FULL_MASK,jev:FULL_MASK},asked={human:0,jev:0},history=[],turns=[],moves=[];
  for(const event of match.events){
    if(event.actor==='system'){moves.push({turn:event.sequence,actor:'system',label:describeAction(event.action),result:'',before:null,after:null,at:event.timestamp??null});continue;}
    const before={...masks},askedBefore={...asked},actor=event.actor,other=actor==='jev'?'human':'jev';
    if(event.action.type==='ask'){const yes=MASKS[event.action.predicateId];masks[actor]&=event.answer?yes:FULL_MASK^yes;asked[actor]++;}
    moves.push({turn:event.sequence,actor,label:describeAction(event.action),result:describeResult(event),before:count(before[actor]),after:event.action.type==='ask'?count(masks[actor]):null,at:event.timestamp??null});
    if(actor!=='jev')continue;
    const d=event.decision??{},source=event.decision?sourceOf(d.source):'unknown',recorded=d.candidateEvidence?.length?d.candidateEvidence:null,missing=[];
    const view={rulesVersion:match.state.rulesVersion,rosterVersion:match.state.rosterVersion,myMask:before.jev,opponentMask:before.human,questionsAsked:{me:askedBefore.jev,opponent:askedBefore[other]}};
    const legal=legalForMask(before.jev),offered=recorded??[...questionCandidates(before.jev),...legal.filter(a=>a.type==='guess').map(a=>({id:actionId(a),action:a,guessWinProbability:1/count(before.jev)}))];
    const model=code(d.model),payload=recorded&&model?requestPayload(view,recorded,match.config.difficulty,model):null;
    const sent=source==='jev'||source==='fallback'&&d.attempts?.length!==0;
    const matches=sent&&payload&&code(d.inputHash)?await sha256(canonical(payload))===d.inputHash:null;
    if(!event.decision)missing.push('No decision record was stored for this turn.');
    if(!recorded)missing.push('The list of options was not stored. The legal actions shown are worked out again from the rules.');
    if(sent&&!code(d.promptVersion))missing.push('The prompt version was not stored.');
    if(recorded&&matches===false)missing.push('The stored request fingerprint does not match the current question text, so the question is not shown.');
    if(sent&&recorded&&matches===null)missing.push('No request fingerprint was stored, so the question text cannot be confirmed.');
    const top=d.probabilities?Math.max(...Object.values(d.probabilities).filter(finite)):null,ties=top===null?0:Object.values(d.probabilities).filter(p=>p===top).length;
    if(source==='jev'){if(!d.probabilities)missing.push('Jev’s probabilities were not stored.');if(!finite(d.confidence))missing.push('Jev’s confidence was not stored.');if(!d.providerChoice&&ties>1)missing.push(`Jev’s raw pick was not stored. ${ties} options tied for the top probability, and the game takes the first one by id.`);}
    if(!Array.isArray(d.attempts)&&source!=='local')missing.push('Request attempts were not stored.');
    const quality=evidenceQuality(d),proposed=source==='jev'?code(d.providerChoice)??code(d.actionId):null,shape=decisionDistribution(d.probabilities);
    turns.push({turn:event.sequence,at:event.timestamp??null,source,sourceName:SOURCE_NAMES[source]??'Not recorded',model,promptVersion:code(d.promptVersion),policyVersion:code(d.policyVersion),requestHash:code(d.inputHash),
      position:{summary:[['Characters Jev still considered',count(before.jev)],['Characters the player still considered',count(before.human)],['Questions asked by Jev',askedBefore.jev],['Questions asked by the player',askedBefore.human]],
        remaining:ids(before.jev).map(id=>`${id} ${character(id).name}`),history:history.slice(),view},
      asked:sent,question:matches?{id:'action',type:'choice',rules:payload.state.rules,instructions:payload.questions.action.instructions,criteria:match.config.difficulty==='easy'?'Each option carried only its question text.':'Each option carried the measures shown in the option table.'}:null,requestMatches:matches,
      optionsFrom:recorded?'recorded':'rules',options:offered.map((c,i)=>optionOf(c,i+1,{...d,actionId:actionId(event.action)})),
      otherLegal:recorded?legal.filter(a=>!recorded.some(c=>c.id===actionId(a))).map(a=>({id:actionId(a),label:describeAction(a)})):[],freeEntry:null,
      proposal:proposed?{id:proposed,label:describeAction(offered.find(c=>c.id===proposed)?.action??event.action),exact:!!d.providerChoice||ties===1}:null,applied:{id:actionId(event.action),label:describeAction(event.action)},
      override:proposed?proposed!==actionId(event.action):null,ties,confidence:number(d.confidence),margin:number(shape.topMargin),entropy:number(shape.normalizedEntropy),quality,
      timing:{totalMs:number(d.latencyMs),buildMs:number(d.buildMs),requestBytes:number(d.requestBytes),attempts:Array.isArray(d.attempts)?d.attempts.map((a,i)=>({attempt:i+1,status:number(a.status),latencyMs:number(a.latencyMs),error:code(a.error),detail:code(a.detail),inputTokens:number(a.usage?.input_tokens),outputTokens:number(a.usage?.output_tokens)})):null},
      search:d.search?{completedDepth:number(d.search.completedDepth),nodes:number(d.search.nodes),nodeBudget:number(d.search.nodeBudget)}:null,
      fallbackReason:source==='fallback'?code(d.fallbackReason):null,result:describeResult(event),left:event.action.type==='ask'?count(masks.jev):null,missing});
    if(event.action.type==='ask')history.push({question:event.action.predicateId,label:describeAction(event.action),answer:event.answer});
  }
  return {turns,moves};
}
const blockedReason=(turn,finished)=>turn.source!=='jev'?`${turn.sourceName}. Only a move Jev chose can be reported.`:!finished?'Finish this match first. Evidence stays closed while a match is in progress.':null;
export async function matchLog(store,session,id,env){
  await store.quota(`report-log:${session.user_id||session.token_hash}`,60,60000);
  const {row,match}=await ownedMatch(store,id,session,env),{turns,moves}=await jevTurns(match),finished=match.state.phase!=='active';
  for(const turn of turns){turn.blocked=blockedReason(turn,finished);delete turn.position.view;}
  return {match:matchRow(analyzeMatch(match),{place:row.guild_id?'server':'direct'}),columns:FEATURES.map(([key,label,format])=>({key,label,format})),turns,moves,replay:finished?`/api/games/${id}/replay`:null};
}
/** Everything a report file may contain is named here. Match, player, session, server and channel ids, secrets and the seed are not. */
function evidenceOf(match,turn,expected,reason){
  const p=turn.position.view;
  return {format:'jevplay-jagged-1',label:'Jagged',purpose:'A player reports one Jev decision to TypeSafe for review.',game:GAME_ID,difficulty:match.config.difficulty,versions:{rules:p.rulesVersion,roster:p.rosterVersion,prompt:turn.promptVersion,policy:turn.policyVersion,model:turn.model},
    decision:{turn:turn.turn,position:{modelInput:p,jevCandidates:ids(p.myMask).map(id=>character(id)),jevHistory:turn.position.history},
      question:turn.question,requestSha256:turn.requestHash,requestTextConfirmed:turn.requestMatches,options:turn.options,otherLegalActions:turn.otherLegal,jevChoice:turn.proposal,appliedMove:turn.applied,changedByGame:turn.override,tiedTopOptions:turn.ties,
      confidence:turn.confidence,topMargin:turn.margin,comparedWithOffered:turn.quality,timing:turn.timing,search:turn.search},
    outcome:{answer:turn.result,jevCandidatesLeft:turn.left,matchWinner:match.state.outcome?.winner==='jev'?'Jev’s side':'player',matchEnded:match.state.outcome?.reason??null},
    playerReport:{note:'Written by the player. An opinion, not a verified error.',expectedMove:expected,reason},notRecorded:turn.missing,
    definitions:{confidence:'How concentrated Jev’s answer was. Not a chance of winning.',estimatedWinProbability:'A bounded search estimate made by the game, not by Jev.',characters:'Fictional game characters.'}};
}
const privateValues=(row,match)=>[row.id,row.user_id,row.owner_session_hash,row.request_id,row.guild_id,row.channel_id,row.commit_id,match.seed,match.commitment,match.leagueId,match.context?.interactionId,...match.events.map(e=>e.requestId)].filter(v=>typeof v==='string'&&v.length>5);
export async function evidence(store,session,id,input,env){
  await store.quota(`report-evidence:${session.user_id||session.token_hash}`,30,60000);
  assert(input&&typeof input==='object'&&Object.keys(input).every(k=>['turn','expectedActionId','reason'].includes(k)),400,'invalid_evidence_request');
  assert(Number.isInteger(input.turn)&&typeof input.expectedActionId==='string'&&typeof input.reason==='string'&&input.reason.length<=1000,400,'invalid_evidence_request');
  const {row,match}=await ownedMatch(store,id,session,env);assert(match.state.phase!=='active',409,'evidence_unavailable_until_finished');
  const turn=(await jevTurns(match)).turns.find(t=>t.turn===input.turn);assert(turn,404,'turn_not_found');assert(turn.source==='jev',422,'not_a_jev_decision');
  const choice=[...turn.options.map(o=>({...o,offered:true})),...turn.otherLegal.map(o=>({...o,offered:false}))].find(o=>o.id===input.expectedActionId);
  assert(choice,422,'expected_move_not_legal');assert(choice.id!==turn.applied.id,422,'expected_move_is_the_move_played');
  const reason=cleanReason(input.reason,[session.user?.display_name]);assert(reason.text.replace(/\[\w+ removed\]/g,'').trim().length>=10,422,'reason_too_short');
  const file=evidenceOf(match,turn,{id:choice.id,label:choice.label,offeredToJev:choice.offered},reason.text),text=JSON.stringify(file);
  assert(!privateValues(row,match).some(v=>text.includes(v)),500,'evidence_check_failed');
  return {evidence:file,removedFromReason:reason.removed,filename:`jagged-${GAME_ID}-turn-${turn.turn}.json`};
}
