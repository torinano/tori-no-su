// Only the authenticated admin can write. Public access is through the Free Worker,
// never through an R2 public endpoint. Sizes use decimal GB, like R2 billing.
export const WARNING=7_000_000_000,LIMIT=9_000_000_000;
export const MEDIA_HOST="media.nanoha.me";
const LOCK="internal/upload.lock";
const TYPES={mp4:"video/mp4",webm:"video/webm",m4a:"audio/mp4",mp3:"audio/mpeg",wav:"audio/wav",ogg:"audio/ogg",jpg:"image/jpeg"};
const pathPattern=/^\/file\/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})\.(mp4|webm|m4a|mp3|wav|ogg|jpg)$/;
export const mediaError=(status,message)=>Object.assign(new Error(message),{status});
export async function storage(bucket){
  if(!bucket)return {enabled:false,used:0,warning:WARNING,limit:LIMIT};
  let used=0,cursor;
  // Fail closed if an exceptionally large bucket cannot be fully enumerated.
  for(let i=0;i<50;i++){
    const page=await bucket.list({limit:1000,...(cursor?{cursor}:{})});
    for(const o of page.objects){if(!Number.isSafeInteger(o.size)||o.size<0)throw mediaError(503,"R2容量を確認できません。");used+=o.size;}
    if(!page.truncated)return {enabled:true,used,warning:WARNING,limit:LIMIT};
    if(!page.cursor)break;cursor=page.cursor;
  }
  throw mediaError(503,"R2容量を確認できないため、動画・音声の投稿を停止しました。");
}
export async function withStorageLock(bucket,bytes,write){
  if(!bucket)throw mediaError(503,"R2の接続設定がまだ完了していません。写真・文章は引き続き投稿できます。");
  const acquired=await bucket.put(LOCK,"",{onlyIf:new Headers({"If-None-Match":"*"}),httpMetadata:{contentType:"text/plain"}});
  if(!acquired)throw mediaError(423,"別のメディア保存処理が進行中です。少し待って再試行してください。");
  try{
    const {used}=await storage(bucket);
    if(used+bytes>LIMIT)throw mediaError(413,"R2の安全上限9GBに達するため、動画・音声の投稿を停止しました。");
    return await write();
  }finally{await bucket.delete(LOCK);}
}
export async function checkFile(file,ext){
  const b=new Uint8Array(await file.slice(0,16).arrayBuffer());
  const at=(s,n=0)=>[...s].every((c,i)=>b[n+i]===c.charCodeAt(0));
  const ok=ext==="mp4"||ext==="m4a"?at("ftyp",4):ext==="webm"?b[0]===26&&b[1]===69&&b[2]===223&&b[3]===163:ext==="jpg"?b[0]===255&&b[1]===216&&b[2]===255:ext==="mp3"?at("ID3")||(b[0]===255&&(b[1]&224)===224):ext==="wav"?at("RIFF")&&at("WAVE",8):ext==="ogg"?at("OggS"):false;
  if(!ok)throw mediaError(400,"動画・音声・サムネイルのファイル形式を確認してください。");
}
export function newObject(ext){return "file/"+crypto.randomUUID()+"."+ext;}
export function objectURL(key){return "https://"+MEDIA_HOST+"/"+key;}
export async function putMedia(bucket,key,file){
  const ext=key.split(".").pop();
  await bucket.put(key,file,{httpMetadata:{contentType:TYPES[ext],cacheControl:"public, max-age=86400"},storageClass:"Standard"});
}
export async function serveMedia(request,bucket,ctx){
  const u=new URL(request.url),match=u.pathname.match(pathPattern);
  if(!match||u.search||!["GET","HEAD"].includes(request.method))return new Response(null,{status:404});
  if(!bucket)return new Response(null,{status:503});
  const key=u.pathname.slice(1),head=request.method==="HEAD",range=request.headers.get("Range");
  if(range&&!/^bytes=(?:\d+-\d*|-\d+)$/.test(range))return new Response(null,{status:416});
  const cache=globalThis.caches?.default,cacheKey=new Request(u.href);
  if(cache&&!head&&!range){
    try{const hit=await cache.match(cacheKey);if(hit)return hit;}catch{}
  }
  let o;
  try{o=head?await bucket.head(key):await bucket.get(key,range?{range:request.headers}:undefined);}
  catch(e){if(String(e.message).endsWith("(10039)"))return new Response(null,{status:416});throw e;}
  if(!o)return new Response(null,{status:404});
  const h=new Headers({"Content-Type":TYPES[match[2]],"Content-Length":String(o.size),"Accept-Ranges":"bytes","Cache-Control":"public, max-age=86400","X-Content-Type-Options":"nosniff","Content-Security-Policy":"sandbox; default-src 'none'","Cross-Origin-Resource-Policy":"cross-origin"});
  if(o.httpEtag)h.set("ETag",o.httpEtag);
  if(o.uploaded)h.set("Last-Modified",o.uploaded.toUTCString());
  let status=200;
  if(!head&&range&&o.range){const {offset=0,length}=o.range;if(length>0){status=206;h.set("Content-Range","bytes "+offset+"-"+(offset+length-1)+"/"+o.size);h.set("Content-Length",String(length));}}
  const response=new Response(head?null:o.body,{status,headers:h});
  if(cache&&ctx&&!head&&!range&&status===200)ctx.waitUntil(cache.put(cacheKey,response.clone()).catch(()=>{}));
  return response;
}
