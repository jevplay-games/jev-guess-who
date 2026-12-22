// The smallest browser that public/game.js needs, so node:test can load the real page script against the real server
// handler. It has no layout, CSS or focus rules: tests/browser.py covers those in Chromium.
class FakeElement {
  constructor(tag='div'){Object.assign(this,{tagName:tag.toUpperCase(),children:[],dataset:{},listeners:{},attributes:{},textContent:'',value:'',className:'',disabled:false,hidden:false,checked:false});
    const names=new Set();this.classList={add:n=>names.add(n),remove:n=>names.delete(n),contains:n=>names.has(n),toggle:(n,on=!names.has(n))=>{on?names.add(n):names.delete(n);return on;}};}
  append(...nodes){this.children.push(...nodes);}
  replaceChildren(...nodes){this.children=nodes;}
  setAttribute(name,value){this.attributes[name]=value;}
  removeAttribute(name){delete this.attributes[name];}
  addEventListener(type,fn){(this.listeners[type]??=[]).push(fn);}
  querySelectorAll(selector){return this.children.filter(n=>n.tagName===selector.toUpperCase());}
  querySelector(){return null;}
  closest(){return null;}
  focus(){}
  async click(){for(const fn of this.listeners.click??[])await fn({target:this,preventDefault(){}});}
}
/** All text under an element, and the first control whose own text or label matches: what a player could read or press. */
export const textOf=node=>[node.textContent,...node.children.map(textOf)].filter(Boolean).join(' ');
export const walk=node=>[node,...node.children.flatMap(walk)];
export const press=(root,match)=>{const found=walk(root).find(n=>n.tagName==='BUTTON'&&(match.test(textOf(n))||match.test(n.attributes['aria-label']??'')));if(!found)throw Error(`no button ${match}`);return found.click();};
const memory=seed=>{const map=new Map(Object.entries(seed));return {getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,String(v)),removeItem:k=>map.delete(k)};};
let loads=0;
/** Opens the page once. `fetch` receives a path and options; resolves when `ready($)` is true or fails after 5 s. */
export async function openPage(t,{fetch,ready,search='',session={}}){
  const elements=new Map(),$=id=>{if(!elements.has(id))elements.set(id,new FakeElement());return elements.get(id);};
  $('show-eliminated').checked=true;
  const globals={HTMLElement:FakeElement,localStorage:memory({}),sessionStorage:memory(session),location:{search,hash:'',pathname:'/'},history:{replaceState(){}},fetch,
    document:{getElementById:$,createElement:tag=>new FakeElement(tag),createElementNS:(_,tag)=>new FakeElement(tag),createTextNode:text=>Object.assign(new FakeElement('#text'),{textContent:text}),querySelector:$,activeElement:null,body:new FakeElement('body')}};
  const before=Object.fromEntries(Object.keys(globals).map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)]));
  for(const [k,value] of Object.entries(globals))Object.defineProperty(globalThis,k,{value,configurable:true,writable:true});
  t.after(()=>{for(const [k,d] of Object.entries(before))d?Object.defineProperty(globalThis,k,d):delete globalThis[k];});
  await import(`../public/game.js?load=${++loads}`);
  for(const end=Date.now()+5000;!ready($);await new Promise(r=>setTimeout(r,5)))if(Date.now()>end)throw Error(`page never became ready: ${$('turn-status').textContent} / ${$('notice').textContent}`);
  await new Promise(r=>setTimeout(r,20)); // let the last awaits of initialize() finish
  return $;
}
