import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {readFileSync} from "node:fs";

const html=readFileSync(new URL("../../index.html",import.meta.url),"utf8");
const headers=readFileSync(new URL("../../public/_headers",import.meta.url),"utf8");
const robots=readFileSync(new URL("../../public/robots.txt",import.meta.url),"utf8");

test("the site and static assets request exclusion from search indexing",()=>{
  assert.match(html,/<meta name="robots" content="noindex, nofollow, noimageindex">/);
  assert.match(headers,/^\/\*\n\s+X-Robots-Tag: noindex, nofollow, noimageindex/m);
  assert.match(robots,/User-agent: \*\nAllow: \//);
  assert.doesNotMatch(robots,/^Disallow:/m);
  assert.match(headers,/\/media\/\*\n\s+X-Content-Type-Options: nosniff/);
  assert.match(headers,/\/content\.json\n\s+Cache-Control: no-cache/);
});

test("both homepage doors are initially disabled without navigable hrefs",()=>{
  for(const year of [2025,2026]){
    const door=html.match(new RegExp('<a class="door-link" data-wall-year="'+year+'"[^>]*>.*?<\\/a>'))?.[0];
    assert(door);
    assert.match(door,/aria-disabled="true"/);
    assert.doesNotMatch(door,/\bhref=/);
    assert.match(door,/工事中/);
  }
  assert.match(html,/const wallsUnderConstruction=true;/);
  assert.match(html,/\.door-link\[href\]:hover/);
});

test("direct wall routes display the construction notice instead of notes even when notes exist or fetching failed",()=>{
  const start=html.indexOf("  function configureWallDoor(");
  const end=html.indexOf("  // Hash links remain shareable",start);
  assert(start>=0&&end>start);
  const script=html.slice(start,end);
  class Element{
    constructor(tag){this.tag=tag;this.children=[];this.attributes={};}
    append(node){this.children.push(node);}
    replaceChildren(){this.children=[];}
    setAttribute(name,value){this.attributes[name]=value;}
    removeAttribute(name){delete this.attributes[name];}
  }
  for(const year of [2025,2026,2027]){
    for(const loadFailed of [true,false]){
      const wall=new Element("div");
      const document={getElementById:id=>{assert.equal(id,"notes-"+year);return wall;},createElement:tag=>new Element(tag)};
      const add=(parent,tag,className,textContent)=>{const node=new Element(tag);Object.assign(node,{className,textContent});parent.append(node);return node;};
      const context={document,add,wallsUnderConstruction:true,data:{notes:[{year,title:"Not ready"}]},loadFailed};
      vm.runInNewContext(script+"\nrenderWall("+JSON.stringify(String(year))+");",context);
      assert.equal(wall.children.length,1);
      assert.equal(wall.children[0].className,"wall-construction");
      const children=wall.children[0].children;
      assert.equal(children[0].className,"door-icon "+(year===2027?"door-fallback":"door-"+year));
      assert.deepEqual(children.slice(1).map(node=>node.textContent),["工事中","ちょっと待ってね。"]);
    }
  }
});

test("the launch switch also disables future doors and restores navigation when opened",()=>{
  const start=html.indexOf("  function configureWallDoor(");
  const end=html.indexOf("  function renderWall(",start);
  const source=html.slice(start,end);
  for(const wallsUnderConstruction of [true,false]){
    let status=null;
    const label={querySelector:()=>status};
    const attrs=new Map([["href","#wall-2027"]]);
    const link={querySelector:()=>label,removeAttribute:name=>attrs.delete(name),setAttribute:(name,value)=>attrs.set(name,value),set href(value){attrs.set("href",value);}};
    const add=(parent,tag,className,value)=>{status={textContent:value,remove(){status=null;}};return status;};
    const ctx={link,wallsUnderConstruction,add};
    vm.runInNewContext(source+"\nconfigureWallDoor(link,2027);",ctx);
    if(wallsUnderConstruction){
      assert.equal(attrs.has("href"),false);
      assert.equal(attrs.get("aria-disabled"),"true");
      assert.equal(status.textContent,"工事中");
    }else{
      assert.equal(attrs.get("href"),"#wall-2027");
      assert.equal(attrs.has("aria-disabled"),false);
      assert.equal(status,null);
    }
  }
});
