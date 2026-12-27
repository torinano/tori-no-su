import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFileSync} from "node:fs";

const html=readFileSync(new URL("../../index.html",import.meta.url),"utf8");
const admin=readFileSync(new URL("../static/admin.js",import.meta.url),"utf8");
const adminHTML=readFileSync(new URL("../static/index.html",import.meta.url),"utf8");
const defaults=["離島・へき地教育","異年齢教育","世界の小さな学校"];

class Node{
  constructor(tag="",cls="",text=""){this.tag=tag;this.className=cls;this.textContent=text;this.children=[];this.events={};this.value="";this.hidden=false;}
  append(...nodes){this.children.push(...nodes)}
  replaceChildren(...nodes){this.children=nodes}
  addEventListener(type,fn){this.events[type]=fn}
  setCustomValidity(value){this.validation=value}
  setAttribute(){}
  focus(){}
  showModal(){this.open=true}
}

test("home renders fallback tags, custom order, safe text, and empty tags without moving the location bubble",()=>{
  assert.match(html,/<div class="profile-heading">[\s\S]*?<div class="profile-tags" id="profile-tags"[^>]*><span>#離島・へき地教育<\/span><span>#異年齢教育<\/span><span>#世界の小さな学校<\/span>/);
  const start=html.indexOf("  function add(parent,tag,className,value)"),end=html.indexOf("  renderProfile(data.profile);",start);
  assert(start>=0&&end>start);
  const tags=new Node();tags.append(...defaults.map(t=>new Node("span","","#"+t)));
  const ctx=vm.createContext({document:{getElementById:id=>id==="profile-tags"?tags:new Node(),createElement:tag=>new Node(tag)}});
  vm.runInContext(html.slice(start,end),ctx);
  ctx.renderProfile({});assert.deepEqual(tags.children.map(n=>n.textContent),defaults.map(t=>"#"+t));
  ctx.renderProfile({hashtags:["#短歌","世界の小さな学校","短歌","<b>安全な文字列</b>"]});
  assert.deepEqual(tags.children.map(n=>n.textContent),["#短歌","#世界の小さな学校","#<b>安全な文字列</b>"]);assert.equal(tags.hidden,false);
  ctx.renderProfile({hashtags:[]});assert.equal(tags.children.length,0);assert.equal(tags.hidden,true);
  ctx.renderProfile({hashtags:["再追加"]});assert.equal(tags.hidden,false);assert.equal(tags.children[0].textContent,"#再追加");
  assert.match(html,/\.profile-heading\{[^}]*flex-wrap:wrap/);
  assert.match(html,/\.profile-tags\{[^}]*flex-wrap:wrap/);
  assert.match(html,/\.location-toggle::before\{[^}]*border-bottom:11px solid #fff/);
});

test("phone profile keeps the design and app phrase together without changing the saved text",()=>{
  const start=html.indexOf("  function add(parent,tag,className,value)"),end=html.indexOf("  renderProfile(data.profile);",start);
  assert(start>=0&&end>start);
  const bio=new Node();
  const ctx=vm.createContext({document:{getElementById:id=>id==="profile-bio"?bio:new Node(),createElement:tag=>new Node(tag),createTextNode:text=>new Node("#text","",text)}});
  vm.runInContext(html.slice(start,end),ctx);
  for(const phrase of ["デザインやアプリも作ってます。","デザインやアプリも作っています。"]){
    const copy="離島教育と小さな学校の可能性を探しています。\n同時に、音楽と短歌と"+phrase+"\nジャンルが違えど、人の光を扱いたい。";
    ctx.renderProfile({bio:copy});
    assert.equal(bio.children.map(n=>n.textContent).join(""),copy);
    assert.equal(bio.children.filter(n=>n.className==="profile-bio-phrase").length,1);
    assert.equal(bio.children.find(n=>n.className==="profile-bio-phrase").textContent,phrase);
    assert.equal(bio.children.find(n=>n.tag==="wbr").textContent,"");
  }
  ctx.renderProfile({bio:"新しい自己紹介\n<b>文字列</b>"});
  assert.deepEqual(bio.children.map(n=>[n.tag,n.textContent]),[["#text","新しい自己紹介\n<b>文字列</b>"]]);
  assert.match(html,/\.profile-bio-phrase\{[^}]*display:inline-block[^}]*max-width:100%/);
});

test("profile editor supports default and ordered hashtags, deletion, preview, save and reset",()=>{
  const start=admin.indexOf("const defaultProfileHashtags="),end=admin.indexOf("const defaultRuskLines=",start);
  assert(start>=0&&end>start);assert.match(adminHTML,/textarea id="profile-hashtags"/);
  const ids=["profile-name","profile-email","profile-headline","profile-bio","profile-hashtags","stay-list","profile-message","new-current","new-stay","profile-reset","profile-form","profile-preview","preview-body","preview-dialog"];
  const nodes=Object.fromEntries(ids.map(id=>[id,new Node(id)]));
  nodes["profile-form"].reportValidity=()=>!nodes["profile-hashtags"].validation;
  let posted;
  const state={profile:{name:"七晴",email:"owner@example.com",headline:"ことば",bio:"自己紹介",stays:[]}};
  const ctx=vm.createContext({state,$:id=>nodes[id],make:(...args)=>new Node(...args),setMessage(){},confirm:()=>true,send:(type,action,item)=>posted=JSON.parse(JSON.stringify({type,action,item}))});
  vm.runInContext(admin.slice(start,end)+"\nselectProfile();",ctx);
  assert.equal(nodes["profile-hashtags"].value,defaults.join("\n"));
  nodes["profile-hashtags"].value="＃短歌\n世界の小さな学校\n#短歌\n珈琲";
  nodes["profile-hashtags"].events.input();
  nodes["profile-preview"].onclick();
  assert.deepEqual(nodes["preview-body"].children[0].children[1].children.map(n=>n.textContent),["#短歌","#世界の小さな学校","#珈琲"]);
  nodes["profile-form"].onsubmit({preventDefault(){}});
  assert.deepEqual(posted.item.hashtags,["短歌","世界の小さな学校","珈琲"]);
  assert.equal(posted.type,"profile");
  nodes["profile-hashtags"].value="";nodes["profile-form"].onsubmit({preventDefault(){}});
  assert.deepEqual(posted.item.hashtags,[]);
  state.profile.hashtags=[];nodes["profile-reset"].onclick();assert.equal(nodes["profile-hashtags"].value,"");
  state.profile.hashtags=["保存済み"];nodes["profile-reset"].onclick();assert.equal(nodes["profile-hashtags"].value,"保存済み");
  posted=null;nodes["profile-hashtags"].value="a".repeat(61);nodes["profile-form"].onsubmit({preventDefault(){}});
  assert.equal(posted,null);assert(nodes["profile-hashtags"].validation);
});
