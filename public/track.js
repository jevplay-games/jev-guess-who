// Events for Google Tag Manager. Without the loader (site-tags.js) there is no dataLayer and nothing here does anything.
// Never pass names, Discord ids, match ids, characters, questions or tokens. The event plan is in docs/GOOGLE-ANALYTICS.md.
const TAG_KEYS=['game_name','opponent','difficulty','ranked','result','method','content_type','content_id','export_format'];
/** Data layer values persist between pushes, so every push sets every key. */
export function track(event,params={}){
  const values={game_name:'guess-who',...params};
  globalThis.dataLayer?.push({event,...Object.fromEntries(TAG_KEYS.map(key=>[key,values[key]]))});
}
/* Called whenever the page shows a confirmed match. A match is only a baseline when first seen, so a reload repeats nothing.
   A start is the player's first question or guess, because the page opens a match by itself. A match left before that has no finish. */
let seen={};
export function trackMatch(match,offline=false){
  const game={opponent:offline||match.config.opponent==='local'?'local':'jev',difficulty:match.config.difficulty,ranked:match.mode==='ranked'};
  const moved=match.history.some(e=>e.actor==='human'&&e.action.type!=='resign'),{winner,reason}=match.outcome??{};
  const result=match.phase==='active'?null:{resignation:'resigned',expiration:'expired'}[reason]??(winner==='human'?'win':'loss');
  if(match.matchId!==seen.id)seen={id:match.matchId,started:moved,finished:!!result};
  if(moved&&!seen.started){seen.started=true;track('game_start',game);}
  if(result&&!seen.finished){seen.finished=true;if(seen.started)track('game_finish',{...game,result});}
}
/* Sign-in leaves the page, so the click is remembered for this tab and counted once the server names a user. */
const TAG_LOGIN='gw:login-started';
export function loginStarted(){if(globalThis.dataLayer)try{sessionStorage.setItem(TAG_LOGIN,'1');}catch{/* The sign-in is not counted. */}}
export function loginSettled(signedIn){
  if(!globalThis.dataLayer)return;
  try{if(!sessionStorage.getItem(TAG_LOGIN))return;sessionStorage.removeItem(TAG_LOGIN);}catch{return;}
  if(signedIn)track('login',{method:'Discord'});
}
/** Counts a report section when it comes into view; `null` means the player went back to the game. */
let shown=null;
export function trackReport(section){
  if(section&&section!==shown)track('select_content',{content_type:'report',content_id:section});
  shown=section;
}
/** Only the file type: the names contain match ids. */
export const trackExport=name=>track('export_data',{export_format:name.split('.').pop()});
