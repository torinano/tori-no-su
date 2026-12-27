import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFileSync} from "node:fs";
const html=readFileSync(new URL("../../index.html",import.meta.url),"utf8");
const admin=readFileSync(new URL("../static/admin.js",import.meta.url),"utf8");
const defaults=["必要のないものこそ必要。このボタンみたいな。","寄り道こそ、散歩の本体かも。","どうも、ラスクです。"];

async function greetings(data,count){
  const start=html.indexOf('(() => {\n  "use strict";\n  const hill=document.querySelector(".footer-hill");');
  assert(start>=0);
  const script=html.slice(start,html.indexOf("</script>",start));
  let click,spoken=[],timers=[],lastReserve,disabled=false;
  const button={getBoundingClientRect:()=>({width:116}),addEventListener:(name,fn)=>{assert.equal(name,"click");click=fn;},setAttribute:()=>disabled=true,removeAttribute:()=>disabled=false};
  const visitor={hidden:true,style:{transform:"",removeProperty(){}},getBoundingClientRect:()=>({width:108})};
  const speech={hidden:true,set textContent(line){spoken.push(line)}};
  const status={},dog={decode:async()=>{}},cutout={getContext:()=>null};
  const hill={style:{setProperty:(name,value)=>{lastReserve=value}},clientWidth:390,querySelector:selector=>({".footer-treat":button,".footer-visitor":visitor,".footer-speech":speech,"[role=status]":status,".footer-dog-source":dog,".footer-dog-cutout":cutout}[selector])};
  vm.runInNewContext(script,{document:{querySelector:()=>hill},window:{matchMedia:()=>({matches:true})},toriContentReady:Promise.resolve(data),setTimeout:(fn,ms)=>timers.push({fn,ms}),console});
  for(let i=0;i<count;i++){
    const visit=click();await new Promise(resolve=>setImmediate(resolve));
    assert.equal(disabled,true);assert.equal(speech.hidden,false);assert.equal(visibleCount(),i+1);
    await click();assert.equal(visibleCount(),i+1);assert.equal(timers.length,1);
    timers.shift().fn();await visit;assert.equal(disabled,false);assert.equal(visitor.hidden,true);assert.equal(speech.hidden,true);
  }
  function visibleCount(){return spoken.length;}
  assert(lastReserve.endsWith("px"));return spoken;
}
test("the footer uses exactly the saved sequence and loops from its first entry",async()=>{
  const lines=["第三。\nさらに一言。","最初。","第二。","第二。"];
  assert.deepEqual(await greetings({ruskLines:lines},9),[...lines,...lines,lines[0]]);
  assert.deepEqual(await greetings({ruskLines:["一つ。"]},3),Array(3).fill("一つ。"));
  assert.deepEqual(await greetings({ruskLines:["こんにちは。\r\n\r\nまたね。"]},2),Array(2).fill("こんにちは。\n\nまたね。"));
  assert.match(html,/\.footer-speech\{[^}]*white-space:pre-wrap/);
  assert.deepEqual(await greetings(null,4),[...defaults,defaults[0]]);
  assert.deepEqual(await greetings({ruskLines:[]},4),[...defaults,defaults[0]]);
});

function navigation(initialHash=""){
  const source=html.slice(html.indexOf("  function setupNavigation(){"),html.indexOf("  const years=",html.indexOf("  function setupNavigation(){")));
  assert(source.includes("function setupNavigation"));
  const views=["home","work","wall-2025","wall-2026"].map(id=>({id,hidden:false}));
  const listeners={},documentListeners={},moves=[];
  const stack=[{url:"https://nanoha.me/"+initialHash,state:null}];
  let index=0;
  const location={get href(){return stack[index].url;},get hash(){return new URL(this.href).hash;}};
  const window={scrollY:0,scrollTo(opts){assert.equal(opts.behavior,"instant");this.scrollY=opts.top;moves.push(opts.top);},addEventListener:(type,fn)=>listeners[type]=fn};
  const document={title:"",querySelectorAll:()=>views,querySelector:()=>({textContent:"ページ",focus(){}}),addEventListener:(type,fn)=>documentListeners[type]=fn};
  function go(delta){index+=delta;listeners.popstate();listeners.hashchange();}
  const history={
    get state(){return stack[index].state;},
    replaceState(state,unused,url){stack[index]={state,url:new URL(url,location.href).href};},
    pushState(state,unused,url){const entry={state,url:new URL(url,location.href).href};stack.splice(index+1);stack.push(entry);index++;},
    back(){go(-1);},forward(){go(1);}
  };
  vm.runInNewContext(source+"\nsetupNavigation();",{window,document,history,location,allowed:new Set(views.map(v=>v.id)),Date});
  return {window,history,moves,location,visible:()=>views.find(v=>!v.hidden).id,
    scroll(y){window.scrollY=y;listeners.scroll();},
    click(id,mod=false){
      const link={target:"",getAttribute:()=>"#"+id,hasAttribute:()=>false,isConnected:true,focus(){}};
      let prevented=false;
      documentListeners.click({button:0,ctrlKey:mod,target:{closest:()=>link},preventDefault(){prevented=true;}});
      return prevented;
    }
  };
}
test("route links start at the top; site and browser back restore the exact scroll",()=>{
  const n=navigation();n.scroll(2360);
  assert.equal(n.click("work"),true);assert.equal(n.visible(),"work");assert.equal(n.window.scrollY,0);
  n.scroll(310);n.click("home");assert.equal(n.visible(),"home");assert.equal(n.window.scrollY,2360);
  n.history.forward();assert.equal(n.visible(),"work");assert.equal(n.window.scrollY,310);
  n.history.back();assert.equal(n.window.scrollY,2360);
  n.scroll(4190);n.click("wall-2026");assert.equal(n.visible(),"wall-2026");assert.equal(n.window.scrollY,0);
  n.history.back();assert.equal(n.visible(),"home");assert.equal(n.window.scrollY,4190);
  assert.equal(n.click("work",true),false);assert.equal(n.visible(),"home");
  const direct=navigation("#wall-2025");assert.equal(direct.visible(),"wall-2025");assert.equal(direct.window.scrollY,0);direct.click("home");assert.equal(direct.visible(),"home");assert.equal(direct.window.scrollY,0);
});

test("management editor can add, edit, reorder, remove, and publish the saved order",()=>{
  const start=admin.indexOf("const defaultRuskLines="),end=admin.indexOf("function tab(type)",start);
  assert(start>=0&&end>start);
  class Node{
    constructor(tag,cls="",value=""){this.tag=tag;this.className=cls;this.textContent=value;this.children=[];this.events={};this.classList={add(){},remove(){}}}
    append(...nodes){this.children.push(...nodes)}
    replaceChildren(){this.children=[]}
    querySelectorAll(){return []}
    setAttribute(){}
    addEventListener(type,fn){this.events[type]=fn}
    setCustomValidity(value){this.validation=value}
    focus(){}
    reportValidity(){return findInputs(nodes["rusk-list"]).every(input=>!input.validation)}
  }
  const nodes=Object.fromEntries(["rusk-list","rusk-count","rusk-add","rusk-reset","rusk-form","rusk-message"].map(id=>[id,new Node(id)]));
  const findInputs=node=>[...(node.tag==="textarea"?[node]:[]),...node.children.flatMap(findInputs)];
  let seq=0,posted;
  const ctx=vm.createContext({state:{ruskLines:defaults},busy:false,conflicted:false,revision:"rev",$:id=>nodes[id],uid:()=>String(++seq),make:(...args)=>new Node(...args),setMessage(){},confirm:()=>true,send:(type,action,item)=>{posted=JSON.parse(JSON.stringify({type,action,item}));}});
  vm.runInContext(admin.slice(start,end)+"\nselectRusk();",ctx);
  const rows=()=>nodes["rusk-list"].children;
  const input=i=>rows()[i].children[1].children[1];
  const controls=i=>rows()[i].children[2].children;
  const set=(i,text)=>{const el=input(i);el.value=text;el.events.input();};
  assert.equal(rows().length,3);assert.equal(input(0).tag,"textarea");assert.equal(input(0).value,defaults[0]);
  nodes["rusk-add"].onclick();set(3,"追加した言葉。\n次の行。");assert.equal(rows().length,4);
  controls(3)[0].onclick();assert.equal(input(2).value,"追加した言葉。\n次の行。");
  const handle=rows()[2].children[0];const dataTransfer={setData(){}};
  handle.events.dragstart({dataTransfer});rows()[0].events.drop({preventDefault(){}});
  assert.equal(input(0).value,"追加した言葉。\n次の行。");
  controls(3)[2].onclick();set(1,"改訂。");
  nodes["rusk-form"].onsubmit({preventDefault(){}});
  assert.deepEqual(posted,{type:"ruskLines",action:"upsert",item:{id:"ruskLines",lines:["追加した言葉。\n次の行。","改訂。",defaults[1]]}});
  nodes["rusk-reset"].onclick();assert.equal(input(0).value,defaults[0]);
});
