import {MEDIA_HOST,storage,withStorageLock,checkFile,newObject,objectURL,putMedia,serveMedia} from "./media-r2.mjs";
// Private administration Worker. The public Worker is a different deployment.
const REPO = "torinano/tori-no-su";
const CONTENT = "public/content.json";
const MAX_FILE = 8 * 1024 * 1024, MAX_TOTAL = 20 * 1024 * 1024;
const TYPES = {jpg:"image",jpeg:"image",png:"image",webp:"image",gif:"image",pdf:"pdf",ppt:"ppt",pptx:"ppt",mp3:"audio",m4a:"audio",wav:"audio",ogg:"audio",mp4:"video",webm:"video",mov:"video"};
const KINDS = new Set(["image","youtube","pdf","ppt","audio","video","external"]);
const shaOK=s=>typeof s==="string"&&/^[a-f0-9]{40}$/.test(s);
const idOK=s=>typeof s==="string"&&/^[a-zA-Z0-9_-]{1,80}$/.test(s);
class Problem extends Error { constructor(status,message){super(message);this.status=status;} }
const fail=(status,message)=>{throw new Problem(status,message)};
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});
const decode=s=>Uint8Array.from(atob(s.replace(/-/g,"+").replace(/_/g,"/")),c=>c.charCodeAt(0));
const base64=bytes=>{let s="";for(let i=0;i<bytes.length;i+=32768)s+=String.fromCharCode(...bytes.subarray(i,i+32768));return btoa(s)};
const readJSON=s=>JSON.parse(new TextDecoder().decode(decode(s)));
let jwksCache;
async function authenticate(request,env){
  if(!env.ACCESS_TEAM_DOMAIN||!env.ACCESS_AUD||!env.ADMIN_EMAIL)fail(503,"管理室の認証設定が未完了です。");
  const issuer=env.ACCESS_TEAM_DOMAIN.replace(/\/$/,"");
  if(!/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer))fail(503,"認証設定を確認してください。");
  const token=request.headers.get("Cf-Access-Jwt-Assertion");
  if(!token||token.length>16384)fail(403,"ログインしてください。");
  try{
    const parts=token.split(".");if(parts.length!==3)throw Error();
    const [a,b,c]=parts,header=readJSON(a),payload=readJSON(b);
    if(header.alg!=="RS256"||typeof header.kid!=="string")throw Error();
    const now=Date.now()/1000;
    if(payload.iss!==issuer||!Array.isArray(payload.aud)||!payload.aud.includes(env.ACCESS_AUD)||!Number.isFinite(payload.exp)||payload.exp<=now||(payload.nbf!=null&&(!Number.isFinite(payload.nbf)||payload.nbf>now))||typeof payload.email!=="string"||payload.email.toLowerCase()!==env.ADMIN_EMAIL.trim().toLowerCase())throw Error();
    if(!jwksCache||jwksCache.issuer!==issuer||jwksCache.expires<Date.now()||!jwksCache.keys.some(k=>k.kid===header.kid)){
      const r=await fetch(issuer+"/cdn-cgi/access/certs",{redirect:"error"});if(!r.ok)throw Error();
      const data=await r.json();if(!Array.isArray(data.keys))throw Error();
      jwksCache={issuer,keys:data.keys,expires:Date.now()+300000};
    }
    const jwk=jwksCache.keys.find(k=>k.kid===header.kid&&k.kty==="RSA");if(!jwk)throw Error();
    const key=await crypto.subtle.importKey("jwk",jwk,{name:"RSASSA-PKCS1-v1_5",hash:"SHA-256"},false,["verify"]);
    if(!await crypto.subtle.verify("RSASSA-PKCS1-v1_5",key,decode(c),new TextEncoder().encode(a+"."+b)))throw Error();
  }catch{fail(403,"認証を確認できませんでした。");}
}
async function gh(env,path,method="GET",body){
  if(!env.GITHUB_TOKEN)fail(503,"GitHub連携の設定が未完了です。");
  let r;
  try{r=await fetch("https://api.github.com/repos/"+REPO+path,{method,redirect:"error",headers:{Authorization:"Bearer "+env.GITHUB_TOKEN,Accept:"application/vnd.github+json","X-GitHub-Api-Version":"2022-11-28","User-Agent":"tori-no-su-admin","Content-Type":"application/json"},...(body?{body:JSON.stringify(body)}:{})});}
  catch{fail(502,"GitHubに接続できませんでした。");}
  if(!r.ok){if(method==="PATCH"&&(r.status===409||r.status===422))fail(409,"他の更新が入りました。再読み込みしてからやり直してください。");fail(502,"GitHub操作に失敗しました（"+r.status+"）。設定を確認してください。");}
  return r.json();
}
async function snapshot(env){
  const ref=await gh(env,"/git/ref/heads/main");const revision=ref.object.sha;
  if(!shaOK(revision))fail(502,"GitHubの応答を確認できません。");
  const file=await gh(env,"/contents/"+CONTENT+"?ref="+revision);
  if(file.encoding!=="base64")fail(502,"作品データが大きすぎます。");
  let data;try{data=readJSON(file.content.replace(/\s/g,""));}catch{fail(502,"作品データを読み込めません。");}
  if(!Array.isArray(data.works)||!Array.isArray(data.notes))fail(502,"作品データの形式が違います。");
  return {revision,data};
}
function str(value,max,required=false){if(typeof value!=="string"||value.length>max||(required&&!value.trim()))fail(400,"入力内容を確認してください。");return value.trim()}
function tagList(t){if(!Array.isArray(t)||t.length>1000)fail(400,"タグを確認してください。");return [...new Set(t.map(x=>str(x,100,true)))]}
function getWorkTags(work){
  const values=Array.isArray(work.tags)?work.tags:(work.category?[work.category]:[]);
  return [...new Set(values.filter(x=>typeof x==="string"&&x.trim()).map(x=>x.trim().replace(/^#+/,"")).filter(Boolean))];
}
function orderedWorkTags(works,saved){
  const active=new Set(works.flatMap(getWorkTags));
  const ordered=[];
  for(const tag of Array.isArray(saved)?saved:[])if(active.delete(tag))ordered.push(tag);
  return [...ordered,...active];
}
function isYoutube(s){try{const u=new URL(s);return u.protocol==="https:"&&((u.hostname==="youtu.be"&&/^[\w-]{11}$/.test(u.pathname.slice(1)))||(["youtube.com","www.youtube.com","m.youtube.com"].includes(u.hostname)&&/^[\w-]{11}$/.test(u.searchParams.get("v")||"")));}catch{return false}}
function mediaURL(s){
  s=str(s,4096,true);
  if(/^\/(assets|media)\/[A-Za-z0-9_.\/-]+$/.test(s)&&!s.includes("..")&&!s.includes("//"))return s;
  try{const u=new URL(s);if(u.protocol==="https:"&&!u.username&&!u.password)return u.href;}catch{}
  fail(400,"HTTPSのURLを入力してください。");
}
function validateItem(type,item){
  if(!item||!idOK(item.id))fail(400,"作品IDが不正です。");
  const out={id:item.id,title:str(item.title,180,type==="works"),text:str(item.text,30000),tags:tagList(item.tags)};
  if(type==="notes"){
    if(!Number.isInteger(item.year)||item.year<1900||item.year>2200)fail(400,"年を確認してください。");
    if(typeof item.date!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(item.date)||!Number.isFinite(Date.parse(item.date))||new Date(item.date).toISOString().slice(0,10)!==item.date||Number(item.date.slice(0,4))!==item.year)fail(400,"日付と壁の年を一致させてください。");
    out.year=item.year;out.date=item.date;
  }else{
  if(item.subtitle!==undefined){const subtitle=str(item.subtitle,180);if(subtitle)out.subtitle=subtitle;}
  if(item.date!==undefined&&item.date!==""){
    const date=item.date;
    if(typeof date!=="string"||!/^\d{4}(?:-\d{2}(?:-\d{2})?)?$/.test(date))fail(400,"作品の日付を確認してください。");
    const [year,month,day]=date.split("-").map(Number);
    if(year<1900||year>2200||(month!==undefined&&(month<1||month>12))||(day!==undefined&&(day<1||day>new Date(Date.UTC(year,month,0)).getUTCDate())))fail(400,"作品の日付を確認してください。");
    out.date=date;
  }
  }
  const attachments=item.media??(type==="notes"?[]:null);
  if(!Array.isArray(attachments)||attachments.length>100)fail(400,"添付数を確認してください。");
  out.media=attachments.map(m=>{
    if(!m||!KINDS.has(m.kind))fail(400,"添付形式が不正です。");
    const name=str(m.name||"",250);
    if(m.upload!==undefined){if(!/^file\d{1,3}$/.test(m.upload))fail(400,"添付IDが不正です。");const result={kind:m.kind,name,upload:m.upload};if(m.kind==="video"){if(!/^poster\d{1,3}$/.test(m.posterUpload||""))fail(400,"動画のサムネイルがありません。");result.posterUpload=m.posterUpload;}return result;}
    const src=mediaURL(m.src);if(m.kind==="youtube"&&!isYoutube(src))fail(400,"YouTubeのURLを確認してください。");
    return {kind:m.kind,name,src,...(m.kind==="video"&&m.poster?{poster:mediaURL(m.poster)}:{})};
  });
  if(type==="notes"&&!out.text&&!out.media.length)fail(400,"本文または添付を追加してください。");
  return out;
}
function validateProfileHashtags(value){
  if(!Array.isArray(value)||value.length>30)fail(400,"ハッシュタグは30件までです。");
  return [...new Set(value.map(raw=>{
    if(typeof raw!=="string")fail(400,"ハッシュタグを確認してください。");
    const tag=raw.trim().replace(/^[#＃]+\s*/u,"").trim();
    if(!tag||tag.length>60||/[\u0000-\u001f\u007f]/u.test(tag))fail(400,"ハッシュタグは1件60文字以内で入力してください。");
    return tag;
  }))];
}
function validateProfile(item){
  if(!item||typeof item!=="object"||Array.isArray(item))fail(400,"プロフィールを確認してください。");
  const email=str(item.email,254);
  if(email&&!/^[^\s@<>:?#/]+@[^\s@<>:?#/]+\.[^\s@<>:?#/]+$/.test(email))fail(400,"メールアドレスを確認してください。");
  if(!Array.isArray(item.stays)||item.stays.length>100)fail(400,"滞在履歴は100件までです。");
  const stays=item.stays.map(stay=>{
    if(!stay||typeof stay!=="object")fail(400,"滞在履歴を確認してください。");
    const date=str(stay.date,7,true);
    if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(date)||Number(date.slice(0,4))<1900||Number(date.slice(0,4))>2200)fail(400,"滞在開始年月を確認してください。");
    return {date,place:str(stay.place,120,true),activity:str(stay.activity,250)};
  });
  return {name:str(item.name,100,true),email,headline:str(item.headline,250),bio:str(item.bio,5000),...(item.hashtags!==undefined?{hashtags:validateProfileHashtags(item.hashtags)}:{}),stays};
}
function validateRuskLines(item){
  const lines=item?.lines;
  if(!Array.isArray(lines)||lines.length<1||lines.length>100)fail(400,"セリフは1〜100件にしてください。");
  return lines.map(line=>{
    if(typeof line!=="string")fail(400,"セリフは1件につき100文字以内で入力してください。");
    const normalized=line.replace(/\r\n?/g,"\n");
    if(normalized.length>100||!normalized.trim())fail(400,"セリフは1件につき100文字以内で入力してください。");
    return normalized.trim();
  });
}
async function publish(request,env){
  const length=Number(request.headers.get("content-length"));
  if(length>MAX_TOTAL+1024*1024)fail(413,"添付の合計が大きすぎます。");
  // Bound the actual body, including when a request has no Content-Length.
  const reader=request.body?.getReader();if(!reader)fail(400,"入力がありません。");
  const chunks=[];let size=0;
  while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>MAX_TOTAL+1024*1024){await reader.cancel();fail(413,"添付の合計が大きすぎます。");}chunks.push(value);}
  let form;try{form=await new Response(new Blob(chunks),{headers:{"Content-Type":request.headers.get("Content-Type")||""}}).formData();}catch{fail(400,"投稿データを読み込めません。");}
  let payload;try{payload=JSON.parse(form.get("payload"));}catch{fail(400,"投稿データが不正です。");}
  if(!["works","notes","profile","workTagOrder","ruskLines"].includes(payload?.type)||!["upsert","delete"].includes(payload.action)||!shaOK(payload.revision)||!idOK(payload.id)||(["profile","workTagOrder","ruskLines"].includes(payload.type)&&(payload.action!=="upsert"||payload.id!==payload.type)))fail(400,"投稿データが不正です。");
  const snap=await snapshot(env);if(snap.revision!==payload.revision)fail(409,"AIまたは別の端末から更新されています。再読み込みしてください。");
  const tree=[],r2Uploads=[];
  const priorOrder=payload.type==="works"?orderedWorkTags(snap.data.works,snap.data.workTagOrder):null;
  if(payload.type==="workTagOrder"){
    if([...form.keys()].some(key=>key!=="payload"))fail(400,"タグの並べ替えに添付は不要です。");
    snap.data.workTagOrder=orderedWorkTags(snap.data.works,tagList(payload.item?.order));
  }else if(payload.type==="ruskLines"){
    if([...form.keys()].some(key=>key!=="payload"))fail(400,"ラスクのセリフに添付は不要です。");
    snap.data.ruskLines=validateRuskLines(payload.item);
  }else if(payload.type==="profile"){
    const profile=validateProfile(payload.item);
    // A legacy admin tab may not submit the optional hashtags field.
    if(payload.item.hashtags===undefined&&Array.isArray(snap.data.profile?.hashtags))profile.hashtags=snap.data.profile.hashtags;
    snap.data.profile=profile;
  }else{
  const arr=snap.data[payload.type],index=arr.findIndex(x=>x.id===payload.id);
  if(payload.action==="delete"){
    if(index<0)fail(404,"すでに削除されています。");arr.splice(index,1);
  }else{
    const item=validateItem(payload.type,payload.item);if(item.id!==payload.id)fail(400,"投稿IDが一致しません。");
    // An older admin client may omit subtitle; keep the existing value unless explicitly cleared.
    if(payload.type==="works"&&index>=0&&payload.item.subtitle===undefined&&typeof arr[index].subtitle==="string"&&arr[index].subtitle)item.subtitle=arr[index].subtitle;
    const uploads=(item.media||[]).filter(m=>m.upload);
    if(uploads.length>12)fail(400,"一回につき12ファイルまで追加できます。");
    let total=0;const pending=[];
    for(const m of uploads){
      const f=form.get(m.upload);if(!(f instanceof File)||!f.size||f.size>MAX_FILE)fail(413,"ファイルは1点8 MiBまでです。");
      total+=f.size;if(total>MAX_TOTAL)fail(413,"合計20 MiBまでです。");
      const ext=f.name.split(".").pop().toLowerCase();if(TYPES[ext]!==m.kind)fail(400,"対応していないファイル形式です。");
      if(["audio","video"].includes(m.kind)){
        if(ext==="mov")fail(400,"MOVはMP4またはWebMに変換してください。");
        await checkFile(f,ext);
        const key=newObject(ext);r2Uploads.push({key,file:f});m.src=objectURL(key);
        if(m.kind==="video"){
          const poster=form.get(m.posterUpload);
          if(!(poster instanceof File)||!poster.size||poster.size>500000)fail(400,"動画のサムネイルが不正です。");
          await checkFile(poster,"jpg");total+=poster.size;if(total>MAX_TOTAL)fail(413,"添付の合計20 MiBまでです。");
          const pkey=newObject("jpg");r2Uploads.push({key:pkey,file:poster});m.poster=objectURL(pkey);delete m.posterUpload;
        }
        delete m.upload;
      }else{
        const path="/media/"+crypto.randomUUID()+"."+ext;pending.push({m,f,path});
      }
    }
    if(r2Uploads.length&&!env.MEDIA)fail(503,"R2の接続設定がまだ完了していません。");
    for(const {m,f,path} of pending){
      const b=await gh(env,"/git/blobs","POST",{content:base64(new Uint8Array(await f.arrayBuffer())),encoding:"base64"});
      tree.push({path:"public"+path,mode:"100644",type:"blob",sha:b.sha});m.src=path;delete m.upload;
    }
    if(index<0)arr.unshift(item);else arr[index]=item;
  }
  }
  if(priorOrder)snap.data.workTagOrder=orderedWorkTags(snap.data.works,priorOrder);
  const content=JSON.stringify(snap.data,null,2)+"\n";
  if(new TextEncoder().encode(content).length>900000)fail(413,"作品データの容量上限です。");
  async function commitContent(){
    const saved=[];let patchStarted=false;
    try{
      for(const {key,file} of r2Uploads){await putMedia(env.MEDIA,key,file);saved.push(key);}
      const parent=await gh(env,"/git/commits/"+snap.revision);
      tree.push({path:CONTENT,mode:"100644",type:"blob",content});
      const nextTree=await gh(env,"/git/trees","POST",{base_tree:parent.tree.sha,tree});
      const commit=await gh(env,"/git/commits","POST",{message:"Update public "+payload.type+" from tori-no-su admin",tree:nextTree.sha,parents:[snap.revision]});
      // If the PATCH result is ambiguous, retain media rather than risk broken posts.
      patchStarted=true;
      await gh(env,"/git/refs/heads/main","PATCH",{sha:commit.sha,force:false});
      return json({revision:commit.sha,data:snap.data});
    }catch(e){
      if(saved.length&&(!patchStarted||e.status===409)){try{await env.MEDIA.delete(saved);}catch{}}
      throw e;
    }
  }
  if(r2Uploads.length)return await withStorageLock(env.MEDIA,r2Uploads.reduce((n,x)=>n+x.file.size,0),commitContent);
  return await commitContent();
}
export default {async fetch(request,env,ctx){
  try{
    const u=new URL(request.url);if(u.hostname===MEDIA_HOST)return await serveMedia(request,env.MEDIA,ctx);if(u.hostname!=="admin.nanoha.me")fail(403,"管理室のURLを使用してください。");
    await authenticate(request,env);
    if(u.pathname==="/api/storage"&&request.method==="GET")return json(await storage(env.MEDIA));
    if(u.pathname==="/api/content"&&request.method==="GET")return json(await snapshot(env));
    if(u.pathname==="/api/content"&&request.method==="POST"){
      if(request.headers.get("Origin")!==u.origin||request.headers.get("X-Tori-Admin")!=="1")fail(403,"この画面から投稿してください。");
      return await publish(request,env);
    }
    if(u.pathname.startsWith("/api/")||!["GET","HEAD"].includes(request.method))fail(404,"ページがありません。");
    const response=await env.ASSETS.fetch(request);const headers=new Headers(response.headers);
    headers.set("Cache-Control","no-store");headers.set("X-Content-Type-Options","nosniff");headers.set("X-Frame-Options","DENY");headers.set("Referrer-Policy","no-referrer");
    // PDF.js decodes documents in a same-origin worker. Permit WebAssembly only
    // on its worker response, not JavaScript eval or third-party scripts.
    const pdfWorker=u.pathname==="/vendor/pdfjs/pdf.worker.min.mjs";
    headers.set("Content-Security-Policy","default-src 'self'; script-src 'self'"+(pdfWorker?" 'wasm-unsafe-eval'":"")+"; worker-src 'self'; font-src 'self' blob: data:; style-src 'self' 'unsafe-inline'; img-src 'self' https: blob: data:; media-src 'self' https: blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    return new Response(response.body,{status:response.status,headers});
  }catch(e){if(e instanceof Problem||Number.isInteger(e.status)&&e.status>=400&&e.status<600)return json({error:e.message},e.status);return json({error:"管理室でエラーが発生しました。"},500);}
}};
export {validateItem,validateProfile,validateRuskLines,authenticate,mediaURL,publish};



