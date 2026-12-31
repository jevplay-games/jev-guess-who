// Connects the shared Reports view to Noul Who: its filters, words, API and offline practice results.
import {mountReports} from './reports.js';
import {buildReport,DIFFICULTY_NAMES,MODE_NAMES,REASON_NAMES} from './shared/reports.js';
import {SOURCE_NAMES} from './shared/report-kit.js';
import {csv} from './shared/analytics.js';
const $=id=>document.getElementById(id),options=names=>Object.entries(names);
/** Offline practice stays in this browser, so its report is worked out here from the same code the server uses. */
export function offlineReport(matches,params){
  if((params.get('scope')||'me')!=='me')throw Error('Shared results need the online server. Offline practice never counts there.');
  const filter=Object.fromEntries([...params].filter(([k])=>!['scope','before'].includes(k)));for(const [k,add] of [['from',0],['to',86399999]])if(filter[k])filter[k]=Date.parse(filter[k])+add;
  const result=buildReport(matches.map(report=>({report,place:'direct'})),filter,{turns:true});
  return {scope:'me',private:true,asOf:Date.now(),coverage:{stored:matches.length,scanned:matches.length,selected:result.rows.length,partial:false,next:null,limit:100},kpis:result.kpis,trend:result.trend,tables:result.tables,matches:result.rows,decisions:result.decisions.sort((a,b)=>b.at-a.at),players:null};
}
export function startReports({api,saveBlob,offline,offlineReports,open}){
  return mountReports({panel:name=>$(`panel-${name}`),filters:$('report-filters'),status:$('report-status'),save:saveBlob,csv:rows=>csv(rows,Object.keys(rows[0]??{id:null})),open,
    get:async path=>{if(!offline())return api('/api'+path);if(path.startsWith('/reports?'))return offlineReport(offlineReports(),new URLSearchParams(path.slice(9)));throw Error('Offline practice uses the local solver, so there is no Jev log to open.');},
    post:(path,body)=>api('/api'+path,{method:'POST',body}),
    replay:async id=>saveBlob(`noul-who-${id}-replay.json`,JSON.stringify(await api(`/api/games/${id}/replay`),null,2)),
    words:{slug:'noul-who',moves:'questions',gameTitle:'Questions and final guesses',difficulties:DIFFICULTY_NAMES,modes:MODE_NAMES,reasons:REASON_NAMES,sources:{...SOURCE_NAMES,forced:'Forced by the rules',local:'Local solver, not Jev'},
      filters:[{key:'difficulty',label:'Difficulty',options:options(DIFFICULTY_NAMES)},{key:'mode',label:'Match type',ownOnly:true,options:options(MODE_NAMES)},{key:'source',label:'Opponent',ownOnly:true,options:[['jev','Jev'],['fallback','Jev with fallback'],['local','Local solver, not Jev']]},
        {key:'result',label:'Result',options:[['win','Player won'],['loss','Player lost'],['active','In progress']]},{key:'starter',label:'Who went first',options:[['human','Player'],['jev','Opponent']]},{key:'place',label:'Opened from',ownOnly:true,options:[['server','Verified Discord launch'],['direct','Directly']]}]}});
}
