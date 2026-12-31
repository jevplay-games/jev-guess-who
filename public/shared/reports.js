// Noul Who reports: turns stored match analyses into report rows and tables. Pure; report-kit.js holds the shared parts.
import {PREDICATES,character} from './roster.js';
import {aggregateAnalytics} from './analytics.js';
import * as kit from './report-kit.js';
const {col,finite,average,ratio,interval}=kit;
export const DIFFICULTY_NAMES={easy:'Easy',normal:'Normal',hard:'Hard',jev:'Jev'};
export const MODE_NAMES={practice:'Practice',casual:'Casual',ranked:'Ranked'};
export const REASON_NAMES={correct_guess:'Correct final guess',wrong_guess:'Wrong final guess',resignation:'Resigned',expiration:'Expired after 24 hours'};
const PLACE_NAMES={server:'From a verified Discord launch',direct:'Opened directly'},STARTER_NAMES={human:'Player first',jev:'Opponent first'};
const SOURCE={jev:'jev',local_heuristic:'local',fallback:'fallback',forced_rule:'forced'};
export const sourceOf=key=>SOURCE[key]??'unknown';
export const describeAction=action=>action.type==='ask'?PREDICATES.find(p=>p.id===action.predicateId)?.label??action.predicateId:action.type==='guess'?`Final guess: ${character(action.characterId)?.name??'unknown'} (${action.characterId})`:action.type==='expire'?'Match expired':'Resign';
export const describeResult=event=>typeof event.answer==='boolean'?(event.answer?'Yes':'No'):typeof event.correct==='boolean'?(event.correct?'Correct':'Wrong'):'';
/** How the chosen option compares with the options Jev was actually offered. Null when that evidence was not stored. */
export function evidenceQuality(decision){
  const offered=decision?.candidateEvidence;if(!offered?.length)return {metric:null,best:null,regret:null};
  const key=offered.some(c=>finite(c.estimatedWinProbability))?'estimatedWinProbability':'informationGain',value=decision.selectedFeatures?.[key];
  if(!finite(value))return {metric:null,best:null,regret:null};
  const regret=Math.max(0,Math.max(...offered.map(c=>c[key]).filter(finite))-value);
  return {metric:key==='informationGain'?'Expected information (bits)':'Search win estimate',best:regret<=1e-9,regret};
}
const spread=d=>d?{n:d.n,mean:d.mean,min:d.min,max:d.max}:null;
export function matchRow(report,{place='direct',player=null}={}){
  // Rows stored before a measure existed keep it as null; they still count as matches.
  const p=report.provider??{},you=report.actors?.human,done=report.phase!=='active',events=report.events??null;
  const local=events?events.filter(e=>e.decision?.source==='local_heuristic').length:0;
  return {id:report.matchId,createdAt:report.createdAt,finishedAt:report.finishedAt,status:done?'finished':'active',result:!done?null:report.winner==='human'?'win':'loss',reason:report.reason,
    difficulty:report.difficulty,mode:report.mode,starter:report.starter,source:sourceOf(report.source),place,config:report.leagueId??'offline',eligible:!!report.eligible,durationMs:report.durationMs??null,
    you:you?.questions??null,opp:report.actors?.jev?.questions??null,youRegret:you?.informationGainRegret?.mean??null,youAsked:you?.informationGainRegret?.n??0,
    jev:{jev:p.decisions??0,forced:p.forcedDecisions??0,fallback:p.fallbackDecisions??0,local,attempts:p.attempts??0,failed:p.failedAttempts??0,errors:p.errorReasons??{},confidence:spread(p.confidence),latency:spread(p.latencyMs)},...(player?{player}:{})};
}
export function decisionRows(report){
  return (report.events??[]).filter(e=>e.actor==='jev'&&e.decision).map(e=>{const d=e.decision;return {matchId:report.matchId,turn:e.sequence,at:e.timestamp??null,difficulty:report.difficulty,mode:report.mode,source:sourceOf(d.source),
    model:d.model??null,prompt:d.promptVersion??null,confidence:d.confidence??null,margin:d.topMargin??null,latencyMs:d.latencyMs??null,attempts:d.attempts?.length??null,errors:(d.attempts??[]).map(a=>a.error).filter(Boolean),
    candidates:d.candidateCount??null,...evidenceQuality(d),action:describeAction(e.action),result:describeResult(e)};});
}
const BANDS=[[13,24],[7,12],[3,6],[2,2]];
function gameTables(reports){
  const all=aggregateAnalytics(reports),events=reports.flatMap(r=>r.events??[]),asks=events.filter(e=>e.action.type==='ask'&&e.metrics),guesses=events.filter(e=>e.action.type==='guess'&&e.metrics);
  const who={human:'Player',jev:'Opponent'},table=(id,title,note,columns,rows)=>({id,group:'game',title,note,columns,rows}),openings=new Map();
  for(const r of reports.filter(r=>r.phase==='finished')){const first=(r.events??[]).find(e=>e.actor==='human'&&e.action.type==='ask');if(first)openings.set(first.action.predicateId,[...(openings.get(first.action.predicateId)??[]),r.winner==='human']);}
  return [
    table('efficiency','Question efficiency by candidates left','A best question gives as much expected information as any legal question at that moment. Hidden answers are not used.',[col('Player'),col('Candidates left'),col('Questions','int'),col('Mean expected bits','num'),col('Mean bits missed','num3'),col('Best questions','int'),col('Share','pct')],
      ['human','jev'].flatMap(actor=>BANDS.map(([lo,hi])=>{const g=asks.filter(e=>e.actor===actor&&e.metrics.beforeCount>=lo&&e.metrics.beforeCount<=hi),scored=g.filter(e=>finite(e.metrics.informationGainRegret)),best=scored.filter(e=>e.metrics.informationGainRegret<=1e-9).length;
        return [who[actor],lo===hi?String(lo):`${lo} to ${hi}`,g.length,average(g.map(e=>e.metrics.expectedInformationGain)),average(scored.map(e=>e.metrics.informationGainRegret)),best,ratio(best,scored.length)];}))),
    table('openings','Player’s first question','Finished matches only. This shows what happened, not what caused it.',[col('Question'),col('Matches','int'),col('Wins','int'),col('Win rate','pct'),col('95% interval','range')],
      [...openings].sort((a,b)=>b[1].length-a[1].length||a[0].localeCompare(b[0])).map(([id,wins])=>{const n=wins.length,w=wins.filter(Boolean).length;return [describeAction({type:'ask',predicateId:id}),n,w,w/n,interval(w,n)];})),
    table('questions','Question usage','',[col('Question'),col('Uses','int'),col('Player','int'),col('Opponent','int'),col('Yes','int'),col('No','int'),col('Mean eliminated','num'),col('Expected bits','num'),col('Bits missed','num3')],
      Object.entries(all.predicates).sort((a,b)=>b[1].uses-a[1].uses).map(([id,p])=>[describeAction({type:'ask',predicateId:id}),p.uses,p.humanUses,p.jevUses,p.yes,p.no,p.meanEliminated,p.meanInformationGain,p.meanRegret])),
    table('guesses','Final guesses by candidates left','The expected rate is 1 divided by the candidates left. It is not Jev’s confidence.',[col('Player'),col('Candidates left','int'),col('Guesses','int'),col('Correct','int'),col('Expected','pct'),col('Observed','pct'),col('95% interval','range')],
      ['human','jev'].flatMap(actor=>[...new Set(guesses.filter(e=>e.actor===actor).map(e=>e.metrics.beforeCount))].sort((a,b)=>a-b).map(n=>{const g=guesses.filter(e=>e.actor===actor&&e.metrics.beforeCount===n),k=g.filter(e=>e.correct).length;return [who[actor],n,g.length,k,1/n,k/g.length,interval(k,g.length)];})))
  ];
}
function pooledGameTables(rows){
  return [{id:'efficiency-pooled',group:'game',title:'Player question efficiency by difficulty',note:'Combined from per-match summaries, weighted by questions. Bits missed compares each question with the best legal one.',
    columns:[col('Difficulty'),col('Matches','int'),col('Questions scored','int'),col('Mean bits missed','num3'),col('Mean questions','num')],
    rows:[...new Set(rows.map(r=>r.difficulty))].sort().map(k=>{const g=rows.filter(r=>r.difficulty===k),p=kit.pool(g.map(r=>({n:r.youAsked,mean:r.youRegret})));return [DIFFICULTY_NAMES[k]??k,g.length,p.n,p.mean,average(g.map(r=>r.you))];})}];
}
/** entries: [{report,place,player}]. With `turns`, reports hold events and are the owner's own; without, only per-match summaries are used. */
export function buildReport(entries,filter,{turns}){
  const meta=new Map(entries.map(e=>[e.report.matchId,e])),rows=kit.select(entries.map(e=>matchRow(e.report,e)),filter),reports=rows.map(r=>meta.get(r.id).report);
  const decisions=turns?reports.flatMap(decisionRows):null,opt=names=>({names,unit:'questions'});
  const tables=[kit.recentForm(rows),kit.endings(rows,REASON_NAMES),kit.cohorts('difficulty','overview','By difficulty',rows,r=>r.difficulty,opt(DIFFICULTY_NAMES)),
    ...(turns?[kit.cohorts('mode','overview','By match type',rows,r=>r.mode,opt(MODE_NAMES)),kit.cohorts('source','overview','By opponent',rows,r=>r.source,opt({...kit.SOURCE_NAMES,fallback:'Jev with fallback'})),kit.cohorts('place','overview','By where it was opened',rows,r=>r.place,opt(PLACE_NAMES))]:[]),
    kit.cohorts('starter','overview','By who went first',rows,r=>r.starter??'unknown',opt(STARTER_NAMES)),kit.cohorts('config','overview','By opponent configuration',rows,r=>r.config,{unit:'questions',note:'Each code is one exact mix of rules, model, prompt and difficulty. Compare results inside one configuration.'}),
    ...(turns?gameTables(reports):pooledGameTables(rows)),
    ...(turns?kit.decisionTables(rows,decisions,{names:DIFFICULTY_NAMES,bestNote:'Compares Jev’s pick with the options it was offered: the search win estimate on Hard and Jev, expected information on Easy and Normal. These are estimates, not proof of the best move.'}):kit.pooledDecisionTables(rows,DIFFICULTY_NAMES))];
  return {rows,decisions,kpis:kit.headline(rows,decisions,'questions'),trend:kit.trend(rows,decisions),tables};
}
