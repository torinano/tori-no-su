import test from "node:test";
import assert from "node:assert/strict";
import worker,{validateItem,validateProfile,validateRuskLines,authenticate,mediaURL,publish} from "../worker.mjs";
const env={ACCESS_TEAM_DOMAIN:"https://test.cloudflareaccess.com",ACCESS_AUD:"aud-test",ADMIN_EMAIL:"owner@example.com",GITHUB_TOKEN:"dummy"};
const origFetch=globalThis.fetch;
const rev="a".repeat(40), newRev="b".repeat(40);
function req(item,action="upsert",type="works",revision=rev){
 const fd=new FormData();fd.append("payload",JSON.stringify({revision,type,action,id:item.id,item}));
 return new Request("https://admin.nanoha.me/api/content",{method:"POST",body:fd,headers:{Origin:"https://admin.nanoha.me","X-Tori-Admin":"1"}});
}
const item={id:"work-1",title:"作品",text:"日本語",tags:["音楽","音楽"],media:[{kind:"youtube",name:"動画",src:"https://www.youtube.com/watch?v=h0jn6M6ZEJk"}]};
test("metadata validation rejects unsafe links, retains Japanese and tags",()=>{
 assert.deepEqual(validateItem("works",item).tags,["音楽"]);
 assert.throws(()=>mediaURL("javascript:alert(1)"));assert.throws(()=>mediaURL("/assets/../secret"));
 assert.throws(()=>validateItem("notes",{id:"n",title:"",text:"a",tags:[],year:2026,date:"2025-01-01"}));
 assert.equal(validateItem("notes",{id:"n",title:"",text:"a",tags:[],year:2026,date:"2026-01-01"}).year,2026);
});
test("work subtitles are optional, validated and separate from descriptions",()=>{
 assert.equal(validateItem("works",{...item,subtitle:"  小さな一言  "}).subtitle,"小さな一言");
 assert.equal(validateItem("works",{...item,subtitle:"小さな一言"}).text,item.text);
 for(const subtitle of [undefined,"","  "])assert.equal("subtitle" in validateItem("works",{...item,subtitle}),false);
 for(const subtitle of [null,42,"a".repeat(181)])assert.throws(()=>validateItem("works",{...item,subtitle}),e=>e.status===400);
});
test("work dates accept optional and partial dates without inventing month or day",()=>{
 for(const date of ["2026","2026-01","2026-12-22","2024-02-29"])assert.equal(validateItem("works",{...item,date}).date,date);
 for(const date of [undefined,""])assert.equal("date" in validateItem("works",{...item,date}),false);
 for(const date of ["2026-00","2026-13","2026-01-00","2026-02-29","2026-04-31","2026-1","2026-01-1","1899","2201",null,2026])assert.throws(()=>validateItem("works",{...item,date}),e=>e.status===400);
});
test("admin fails closed without authorization or configuration",async()=>{
 assert.equal((await worker.fetch(new Request("https://admin.nanoha.me/"),{})).status,503);
 assert.equal((await worker.fetch(new Request("https://admin.nanoha.me/api/content"),env)).status,403);
 assert.equal((await worker.fetch(new Request("https://other.example/"),env)).status,403);
});
test("valid JWT signature, issuer, audience and owner; forged and expired tokens denied",async()=>{
 const keys=await crypto.subtle.generateKey({name:"RSASSA-PKCS1-v1_5",modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:"SHA-256"},true,["sign","verify"]);
 const jwk=await crypto.subtle.exportKey("jwk",keys.publicKey);jwk.kid="test-key";
 globalThis.fetch=async()=>Response.json({keys:[jwk]});
 const encode=o=>Buffer.from(JSON.stringify(o)).toString("base64url");
 const sign=async(payload)=>{const msg=encode({alg:"RS256",kid:jwk.kid})+"."+encode(payload);return msg+"."+Buffer.from(await crypto.subtle.sign("RSASSA-PKCS1-v1_5",keys.privateKey,new TextEncoder().encode(msg))).toString("base64url")};
 const payload={iss:env.ACCESS_TEAM_DOMAIN,aud:[env.ACCESS_AUD],email:env.ADMIN_EMAIL,exp:Date.now()/1000+60};
 const valid=await sign(payload);
 const header=t=>new Request("https://admin.nanoha.me/",{headers:{"Cf-Access-Jwt-Assertion":t}});
 try{
   await authenticate(header(valid),env);
   for(const change of [{email:"other@example.com"},{aud:["wrong"]},{exp:0},{iss:"https://other.cloudflareaccess.com"}])await assert.rejects(authenticate(header(await sign({...payload,...change})),env),e=>e.status===403);
   await assert.rejects(authenticate(header(valid.slice(0,-8)+"AAAAAAAA"),env),e=>e.status===403);
   const cross=new Request("https://admin.nanoha.me/api/content",{method:"POST",headers:{"Cf-Access-Jwt-Assertion":valid,Origin:"https://other.example","X-Tori-Admin":"1"}});
   assert.equal((await worker.fetch(cross,env)).status,403);
 }finally{globalThis.fetch=origFetch;}
});
test("publish writes a single non-force commit; stale revision rejected",async()=>{
 let calls=[];
 globalThis.fetch=async(url,init)=>{const p=url.split("/tori-no-su")[1];calls.push([p,init.method,init.body&&JSON.parse(init.body)]);
 if(p==="/git/ref/heads/main")return Response.json({object:{sha:rev}});
 if(p.startsWith("/contents/"))return Response.json({encoding:"base64",content:Buffer.from(JSON.stringify({works:[],notes:[]})).toString("base64")});
 if(p.startsWith("/git/commits/"))return Response.json({tree:{sha:"c".repeat(40)}});
 if(p==="/git/trees")return Response.json({sha:"d".repeat(40)});
 if(p==="/git/commits")return Response.json({sha:newRev});
 if(p==="/git/refs/heads/main")return Response.json({object:{sha:newRev}});
 throw Error("unmocked: "+p);
 };
 try{
   const r=await publish(req({...item,date:"2026-12",subtitle:"サブタイトル"}),env),d=await r.json();assert.equal(d.revision,newRev);assert.equal(d.data.works[0].subtitle,"サブタイトル");assert.equal(d.data.works[0].text,item.text);assert.equal(d.data.works[0].date,"2026-12");assert.equal(d.data.works[0].title,"作品");assert.deepEqual(calls.at(-1)[2],{sha:newRev,force:false});
   calls=[];await assert.rejects(publish(req(item,"upsert","works",newRev),env),e=>e.status===409);assert.equal(calls.length,2);
 }finally{globalThis.fetch=origFetch;}
});
test("older admin clients preserve subtitles, while an explicit empty value clears them",async()=>{
 const previous={works:[{...item,subtitle:"残しておく一言"}],notes:[]};
 globalThis.fetch=async(url,init)=>{const p=url.split("/tori-no-su")[1];
 if(p==="/git/ref/heads/main")return Response.json({object:{sha:rev}});
 if(p.startsWith("/contents/"))return Response.json({encoding:"base64",content:Buffer.from(JSON.stringify(previous)).toString("base64")});
 if(p.startsWith("/git/commits/"))return Response.json({tree:{sha:"c".repeat(40)}});
 if(p==="/git/trees")return Response.json({sha:"d".repeat(40)});
 if(p==="/git/commits")return Response.json({sha:newRev});
 if(p==="/git/refs/heads/main")return Response.json({object:{sha:newRev}});
 throw Error("unmocked: "+p);
 };
 try{
  const legacy=await (await publish(req({...item,text:"更新した説明"}),env)).json();
  assert.equal(legacy.data.works[0].subtitle,"残しておく一言");
  assert.equal(legacy.data.works[0].text,"更新した説明");
  const cleared=await (await publish(req({...item,subtitle:""}),env)).json();
  assert.equal("subtitle" in cleared.data.works[0],false);
 }finally{globalThis.fetch=origFetch;}
});
test("multiple attachments are committed with metadata atomically",async()=>{
 let calls=[];
 globalThis.fetch=async(url,init)=>{const p=url.split("/tori-no-su")[1];calls.push([p,init.method,init.body&&JSON.parse(init.body)]);
 if(p==="/git/ref/heads/main")return Response.json({object:{sha:rev}});
 if(p.startsWith("/contents/"))return Response.json({encoding:"base64",content:Buffer.from(JSON.stringify({works:[],notes:[]})).toString("base64")});
 if(p==="/git/blobs")return Response.json({sha:"f".repeat(40)});
 if(p.startsWith("/git/commits/"))return Response.json({tree:{sha:"c".repeat(40)}});
 if(p==="/git/trees")return Response.json({sha:"d".repeat(40)});
 if(p==="/git/commits")return Response.json({sha:newRev});
 if(p==="/git/refs/heads/main")return Response.json({object:{sha:newRev}});
 throw Error("unmocked: "+p);
 };
 const fd=new FormData();fd.append("file0",new File(["test-pdf"],"a.pdf",{type:"application/pdf"}));fd.append("file1",new File(["test-ppt"],"b.pptx"));fd.append("payload",JSON.stringify({revision:rev,type:"works",action:"upsert",id:item.id,item:{...item,media:[{kind:"pdf",name:"資料",upload:"file0"},{kind:"ppt",name:"スライド",upload:"file1"}]}}));
 try{
  const r=await publish(new Request("https://admin.nanoha.me/api/content",{method:"POST",body:fd}),env);
  const d=await r.json();assert.equal(d.data.works[0].media.length,2);assert.match(d.data.works[0].media[0].src,/^\/media\/.+\.pdf$/);assert.equal(calls.filter(c=>c[0]==="/git/blobs").length,2);const tree=calls.find(c=>c[0]==="/git/trees")[2].tree;assert.equal(tree.length,3);assert.equal(tree[2].path,"public/content.json");
 }finally{globalThis.fetch=origFetch;}
});


const profile={id:"profile",name:"取口七晴",email:"owner@example.com",hashtags:["離島・へき地教育","異年齢教育","世界の小さな学校"],headline:"ことばと音と、教育と。",bio:"一行目\n二行目",stays:[{date:"2026-09",place:"長野県 北相木村",activity:"山村留学施設\n風越学園"},{date:"2025-04",place:"ミネソタ州",activity:"AuPair\n教育活動"}]};
test("profile validates fields, month, and ordered stays without accepting unsafe email",()=>{
 const value=validateProfile(profile);
 assert.equal(value.bio,profile.bio);assert.deepEqual(value.stays,profile.stays);assert.deepEqual(value.hashtags,profile.hashtags);assert.equal("id" in value,false);
 assert.deepEqual(validateProfile({...profile,hashtags:[" ＃異年齢教育 ","#短歌","異年齢教育"]}).hashtags,["異年齢教育","短歌"]);
 assert.deepEqual(validateProfile({...profile,hashtags:[]}).hashtags,[]);
 assert.equal("hashtags" in validateProfile({...profile,hashtags:undefined}),false);
 for(const hashtags of [null,42,[""],["#"],["a".repeat(61)],["a\nb"],Array(31).fill("タグ")])assert.throws(()=>validateProfile({...profile,hashtags}),e=>e.status===400);
 assert.equal(validateProfile({...profile,email:"",stays:[]}).email,"");
 for(const email of ["javascript:alert(1)","x@example.com?body=bad","x@example.com\nBcc:y@example.com"])assert.throws(()=>validateProfile({...profile,email}),e=>e.status===400);
 for(const date of ["2026-00","2026-13","2026-9","2026","2201-01"])assert.throws(()=>validateProfile({...profile,stays:[{...profile.stays[0],date}]}),e=>e.status===400);
 assert.throws(()=>validateProfile({...profile,stays:[{...profile.stays[0],place:" "}]}),e=>e.status===400);
});
test("profile publishing preserves works and notes, uses one non-force commit and blocks stale or delete requests",async()=>{
 const previous={works:[item],notes:[{id:"n",text:"ふせん"}],profile:{name:"旧",hashtags:["以前のタグ"]}};
 let calls=[];
 globalThis.fetch=async(url,init)=>{const p=url.split("/tori-no-su")[1];calls.push([p,init.method,init.body&&JSON.parse(init.body)]);
 if(p==="/git/ref/heads/main")return Response.json({object:{sha:rev}});
 if(p.startsWith("/contents/"))return Response.json({encoding:"base64",content:Buffer.from(JSON.stringify(previous)).toString("base64")});
 if(p.startsWith("/git/commits/"))return Response.json({tree:{sha:"c".repeat(40)}});
 if(p==="/git/trees")return Response.json({sha:"d".repeat(40)});
 if(p==="/git/commits")return Response.json({sha:newRev});
 if(p==="/git/refs/heads/main")return Response.json({object:{sha:newRev}});
 throw Error("unmocked: "+p);
 };
 try{
   const response=await publish(req(profile,"upsert","profile"),env),result=await response.json();
   assert.deepEqual(result.data.works,previous.works);assert.deepEqual(result.data.notes,previous.notes);
   assert.deepEqual(result.data.profile,validateProfile(profile));assert.deepEqual(calls.at(-1)[2],{sha:newRev,force:false});
   const tree=calls.find(c=>c[0]==="/git/trees")[2].tree;
   assert.equal(tree.length,1);assert.deepEqual(JSON.parse(tree[0].content),result.data);
   const legacy=await (await publish(req({...profile,hashtags:undefined},"upsert","profile"),env)).json();
   assert.deepEqual(legacy.data.profile.hashtags,previous.profile.hashtags);
   const cleared=await (await publish(req({...profile,hashtags:[]},"upsert","profile"),env)).json();
   assert.deepEqual(cleared.data.profile.hashtags,[]);
   calls=[];await assert.rejects(publish(req(profile,"upsert","profile",newRev),env),e=>e.status===409);assert.equal(calls.length,2);
   calls=[];await assert.rejects(publish(req(profile,"delete","profile"),env),e=>e.status===400);assert.equal(calls.length,0);
 }finally{globalThis.fetch=origFetch;}
});

test("WORKS tag order is saved independently, and ignores duplicate or unused tags",async()=>{
 const previous={works:[{...item,tags:["音楽","教材"]},{...item,id:"work-2",tags:["制作","教材"]}],notes:[{id:"note-kept"}],profile:{name:"七晴"},workTagOrder:["音楽","教材","制作"]};
 let calls=[];
 globalThis.fetch=async(url,init)=>{const p=url.split("/tori-no-su")[1];calls.push([p,init.method,init.body&&JSON.parse(init.body)]);
 if(p==="/git/ref/heads/main")return Response.json({object:{sha:rev}});
 if(p.startsWith("/contents/"))return Response.json({encoding:"base64",content:Buffer.from(JSON.stringify(previous)).toString("base64")});
 if(p.startsWith("/git/commits/"))return Response.json({tree:{sha:"c".repeat(40)}});
 if(p==="/git/trees")return Response.json({sha:"d".repeat(40)});
 if(p==="/git/commits")return Response.json({sha:newRev});
 if(p==="/git/refs/heads/main")return Response.json({object:{sha:newRev}});
 throw Error("unmocked: "+p);
 };
 try{
   const order={id:"workTagOrder",order:["制作","存在しない","制作","音楽"]};
   const d=await (await publish(req(order,"upsert","workTagOrder"),env)).json();
   assert.deepEqual(d.data.workTagOrder,["制作","音楽","教材"]);
   assert.deepEqual(d.data.works,previous.works);assert.deepEqual(d.data.notes,previous.notes);assert.deepEqual(d.data.profile,previous.profile);
   const tree=calls.find(c=>c[0]==="/git/trees")[2].tree;
   assert.equal(tree.length,1);assert.deepEqual(JSON.parse(tree[0].content),d.data);
   assert.deepEqual(calls.at(-1)[2],{sha:newRev,force:false});
   calls=[];await assert.rejects(publish(req(order,"upsert","workTagOrder",newRev),env),e=>e.status===409);assert.equal(calls.length,2);
   await assert.rejects(publish(req({...order,order:42},"upsert","workTagOrder"),env),e=>e.status===400);
   await assert.rejects(publish(req(order,"delete","workTagOrder"),env),e=>e.status===400);
   await assert.rejects(publish(req({...order,id:"wrong"},"upsert","workTagOrder"),env),e=>e.status===400);
   const newWork={...item,id:"work-3",tags:["新しいタグ","教材"]};
   const added=await (await publish(req(newWork),env)).json();
   assert.deepEqual(added.data.workTagOrder,["音楽","教材","制作","新しいタグ"]);
   const removed=await (await publish(req({id:"work-2"},"delete"),env)).json();
   assert.deepEqual(removed.data.workTagOrder,["音楽","教材"]);
   delete previous.workTagOrder;
   const legacy=await (await publish(req(newWork),env)).json();
   assert.deepEqual(legacy.data.workTagOrder,["音楽","教材","制作","新しいタグ"]);
 }finally{globalThis.fetch=origFetch;}
});

test("Rusk validates ordered text and permits intentional repeats",()=>{
  assert.deepEqual(validateRuskLines({lines:["  最初のセリフ。  ","次。","次。"]}),["最初のセリフ。","次。","次。"]);
  assert.deepEqual(validateRuskLines({lines:["最初。\n次。","改行\r\n\r\nあり。"]}),["最初。\n次。","改行\n\nあり。"]);
  for(const lines of [null,42,[],[" "],[1],["\n\n"],["x".repeat(101)],Array(101).fill("ひとこと")]){
    assert.throws(()=>validateRuskLines({lines}),e=>e.status===400);
  }
});
test("Rusk publish preserves other content and rejects invalid or stale requests",async()=>{
  const previous={works:[item],notes:[{id:"note-kept"}],profile:{name:"七晴"},workTagOrder:["音楽"],ruskLines:["旧セリフ。"]};
  let calls=[];
  globalThis.fetch=async(url,init)=>{
    const p=url.split("/tori-no-su")[1];calls.push([p,init.method,init.body&&JSON.parse(init.body)]);
    if(p==="/git/ref/heads/main")return Response.json({object:{sha:rev}});
    if(p.startsWith("/contents/"))return Response.json({encoding:"base64",content:Buffer.from(JSON.stringify(previous)).toString("base64")});
    if(p.startsWith("/git/commits/"))return Response.json({tree:{sha:"c".repeat(40)}});
    if(p==="/git/trees")return Response.json({sha:"d".repeat(40)});
    if(p==="/git/commits")return Response.json({sha:newRev});
    if(p==="/git/refs/heads/main")return Response.json({object:{sha:newRev}});
    throw Error("unmocked: "+p);
  };
  try{
    const greeting={id:"ruskLines",lines:["次の言葉。\nもうひとこと。","こんにちは。","次の言葉。"]};
    const result=await (await publish(req(greeting,"upsert","ruskLines"),env)).json();
    assert.deepEqual(result.data,{...previous,ruskLines:greeting.lines});
    const tree=calls.find(c=>c[0]==="/git/trees")[2].tree;
    assert.equal(tree.length,1);assert.deepEqual(JSON.parse(tree[0].content),result.data);
    assert.deepEqual(calls.at(-1)[2],{sha:newRev,force:false});
    calls=[];await assert.rejects(publish(req(greeting,"upsert","ruskLines",newRev),env),e=>e.status===409);assert.equal(calls.length,2);
    calls=[];await assert.rejects(publish(req(greeting,"delete","ruskLines"),env),e=>e.status===400);assert.equal(calls.length,0);
    await assert.rejects(publish(req({...greeting,lines:[]},"upsert","ruskLines"),env),e=>e.status===400);
    const form=new FormData();
    form.append("payload",JSON.stringify({revision:rev,type:"ruskLines",action:"upsert",id:"ruskLines",item:greeting}));form.append("unexpected",new Blob(["file"]),"file.txt");
    await assert.rejects(publish(new Request("https://admin.nanoha.me/api/content",{method:"POST",body:form}),env),e=>e.status===400);
    previous.ruskLines=greeting.lines;
    const updated=await (await publish(req({...item,title:"作品を更新"}),env)).json();
    assert.deepEqual(updated.data.ruskLines,greeting.lines);
  }finally{globalThis.fetch=origFetch;}
});
