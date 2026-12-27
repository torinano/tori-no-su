import test from "node:test";
import assert from "node:assert/strict";
import {storage,withStorageLock,serveMedia,checkFile,LIMIT,WARNING,newObject,objectURL} from "../media-r2.mjs";
import {validateItem,publish} from "../worker.mjs";
import {videoDimensions,videoMime,videoBitrate,videoAudioBitrate,videoEncodingSettings,MAX_VIDEO_DURATION,compressVideo,compressVideoDirect} from "../static/video-compression.js";
function bucket(used=0){
  const items=new Map(),calls=[];
  if(used)items.set("existing",{size:used});
  return {items,calls,async list(){calls.push("list");return {objects:[...items.values()],truncated:false};},async put(k,file,options){calls.push("put:"+k);if(options?.onlyIf&&items.has(k))return null;items.set(k,{size:file.size||file.length||0,file,options});return {}},async delete(k){for(const x of Array.isArray(k)?k:[k])items.delete(x);},async get(k,options){calls.push("get:"+k);const value=items.get(k);if(!value)return null;const bytes=await value.file.arrayBuffer();const r=options?.range?.get("range");const [,s,e]=r?.match(/bytes=(\d+)-(\d+)/)||[];const offset=Number(s),end=Number(e);return {size:value.size,body:r?bytes.slice(offset,end+1):bytes,range:r?{offset,length:end-offset+1}:undefined};},async head(k){return items.get(k)||null;}};
}
test("R2 disabled, warning, cap and upload lock fail closed",async()=>{
 assert.equal((await storage()).enabled,false);
 const b=bucket(WARNING);assert.equal((await storage(b)).used,WARNING);
 await assert.rejects(withStorageLock(b,LIMIT-WARNING+1,()=>assert.fail("must not write")),e=>e.status===413);
 assert.equal(b.items.has("internal/upload.lock"),false);
 b.items.set("internal/upload.lock",{size:0});
 await assert.rejects(withStorageLock(b,1,()=>assert.fail("must not write")),e=>e.status===423);
 b.items.delete("internal/upload.lock");
 assert.equal(await withStorageLock(b,LIMIT-WARNING,async()=>"ok"),"ok");
 assert.equal(b.items.has("internal/upload.lock"),false);
});
test("storage sums all pages and refuses incomplete listing",async()=>{
 let calls=0;const b={async list(){return ++calls===1?{objects:[{size:1}],truncated:true,cursor:"next"}:{objects:[{size:2}],truncated:false};}};
 assert.equal((await storage(b)).used,3);
 await assert.rejects(storage({async list(){return {objects:[],truncated:true}}}),e=>e.status===503);
});
test("public media only serves allowed keys and methods; byte ranges and HEAD supported",async()=>{
 const b=bucket(),key=newObject("mp4"),url=objectURL(key);
 await b.put(key,new File(["0123456789"],"a.mp4"),{});
 const response=await serveMedia(new Request(url,{headers:{Range:"bytes=2-5"}}),b);
 assert.equal(response.status,206);assert.equal(response.headers.get("Content-Range"),"bytes 2-5/10");assert.equal(await response.text(),"2345");
 assert.equal((await serveMedia(new Request(url,{method:"HEAD"}),b)).headers.get("Content-Length"),"10");
 assert.equal((await serveMedia(new Request(url+"?bust=yes"),b)).status,404);
 assert.equal((await serveMedia(new Request("https://media.nanoha.me/api/content"),b)).status,404);
 assert.equal((await serveMedia(new Request(url,{method:"PUT"}),b)).status,404);
});
const note={id:"note-1",title:"",text:"",year:2026,date:"2026-12-26",tags:[],media:[]};
test("media-only notes and posters; old text-only notes still valid",()=>{
 assert.throws(()=>validateItem("notes",note));
 const m={kind:"video",name:"movie",src:"https://media.nanoha.me/file/example.mp4",poster:"https://media.nanoha.me/file/example.jpg"};
 assert.deepEqual(validateItem("notes",{...note,media:[m]}).media,[m]);
 assert.equal(validateItem("notes",{...note,text:"日記"}).text,"日記");
 assert.throws(()=>validateItem("works",{...note,title:"作品",media:[{kind:"video",name:"movie",upload:"file0"}]}));
});
test("video dimensions preserve vertical/horizontal aspect and never upscale",()=>{
 assert.deepEqual(videoDimensions(1920,1080),{width:1280,height:720});
 assert.deepEqual(videoDimensions(1080,1920),{width:720,height:1280});
 assert.deepEqual(videoDimensions(320,240),{width:320,height:240});
 assert.equal(videoMime({isTypeSupported:m=>m.startsWith("video/mp4")}).startsWith("video/mp4"),true);
 assert.equal(videoMime({isTypeSupported:m=>m.startsWith("video/webm")}).startsWith("video/webm"),true);
});
test("file signatures and R2 upload only; media metadata preserved in Git commit",async()=>{
 const mp4=new File([new Uint8Array([0,0,0,24,102,116,121,112,0,0,0,0])],"test.mp4");
 const jpg=new File([new Uint8Array([255,216,255,0])],"poster.jpg");
 await checkFile(mp4,"mp4");await checkFile(jpg,"jpg");
 await assert.rejects(checkFile(new File(["<html>"],"bad.mp4"),"mp4"));
 const b=bucket(),orig=globalThis.fetch,rev="a".repeat(40),next="b".repeat(40);let tree;
 globalThis.fetch=async(url,init)=>{
  const p=url.split("/tori-no-su")[1];
  if(p==="/git/ref/heads/main")return Response.json({object:{sha:rev}});
  if(p.startsWith("/contents/"))return Response.json({encoding:"base64",content:Buffer.from(JSON.stringify({works:[],notes:[]})).toString("base64")});
  if(p.startsWith("/git/commits/"))return Response.json({tree:{sha:"c".repeat(40)}});
  if(p==="/git/trees"){tree=JSON.parse(init.body).tree;return Response.json({sha:"d".repeat(40)});}
  if(p==="/git/commits")return Response.json({sha:next});
  if(p==="/git/refs/heads/main")return Response.json({object:{sha:next}});
  throw Error("unexpected Git operation: "+p);
 };
 try{
  const fd=new FormData();fd.append("file0",mp4);fd.append("poster0",jpg);
  fd.append("payload",JSON.stringify({type:"notes",action:"upsert",revision:rev,id:note.id,item:{...note,media:[{kind:"video",name:"movie",upload:"file0",posterUpload:"poster0"}]}}));
  const r=await publish(new Request("https://admin.nanoha.me/api/content",{method:"POST",body:fd}),{GITHUB_TOKEN:"dummy",MEDIA:b});
  const m=(await r.json()).data.notes[0].media[0];
  assert.match(m.src,/^https:\/\/media\.nanoha\.me\/file\/.+\.mp4$/);assert.match(m.poster,/\.jpg$/);assert.equal(b.items.size,2);assert.equal(tree.length,1);assert.equal(tree[0].path,"public/content.json");
 }finally{globalThis.fetch=orig;}
});

test("adaptive bitrate keeps requested quality within the upload size budget",()=>{
  assert.equal(videoBitrate(10,"high"),2600000);
  for(const seconds of [10,39,60,61,90,120,180,240,300])for(const quality of ["light","standard","high"]){
    assert.ok((videoBitrate(seconds,quality)+videoAudioBitrate(seconds))*seconds/8<=6*1024*1024);
    assert.ok((videoBitrate(seconds,quality,true)+videoAudioBitrate(seconds,true))*seconds/8<=4.5*1024*1024);
  }
  assert.ok(videoBitrate(39,"high")<2600000);
  assert.ok(videoBitrate(39,"light",true)<=videoBitrate(39,"standard"));
});

// Simulate the browser interfaces to verify the retry and pre-compressed paths.
test("oversized encoding retries; videos up to five minutes compress, pre-compressed files bypass MediaRecorder",async()=>{
  const keys=["document","MediaRecorder","requestAnimationFrame","cancelAnimationFrame"];
  const originals=Object.fromEntries(keys.map(k=>[k,globalThis[k]]));
  const track=()=>({stop(){}});
  let duration=39;
  class Video extends EventTarget{
    duration=duration;videoWidth=1920;videoHeight=1080;ended=false;time=0;
    set src(value){queueMicrotask(()=>{this.dispatchEvent(new Event("loadeddata"));this.dispatchEvent(new Event("loadedmetadata"));});}
    get currentTime(){return this.time;}
    set currentTime(t){this.time=t;this.ended=false;queueMicrotask(()=>this.dispatchEvent(new Event("seeked")));}
    async play(){setTimeout(()=>{this.time=this.duration;this.ended=true;this.onended?.();},2);}
    pause(){} removeAttribute(){} load(){}
  }
  const attempts=[];
  class Recorder{
    static isTypeSupported(){return true;}
    state="inactive";
    constructor(stream,options){this.mimeType=options.mimeType;attempts.push(options.videoBitsPerSecond);}
    start(){this.state="recording";}
    stop(){this.state="inactive";this.ondataavailable?.({data:new Blob([new Uint8Array((attempts.length===1?9:4)*1024*1024)])});this.onstop?.();}
  }
  globalThis.document={hidden:false,createElement(tag){return tag==="video"?new Video():{
    getContext(){return {drawImage(){}};},
    toBlob(cb){cb(new Blob([new Uint8Array([255,216,255])],{type:"image/jpeg"}));},
    captureStream(){return {addTrack(){},getVideoTracks(){return [track()];}};}
  };}};
  globalThis.MediaRecorder=Recorder;
  globalThis.requestAnimationFrame=()=>0;
  globalThis.cancelAnimationFrame=()=>{};
  const audio={state:"running",createMediaElementSource(){return {connect(){},disconnect(){}};},createMediaStreamDestination(){return {stream:{getAudioTracks(){return [track()];},getTracks(){return [track()];}}};}};
  try{
    const big=new File([new Uint8Array(10*1024*1024)],"test.mp4",{type:"video/mp4"});
    const result=await compressVideo(big,"high",audio);
    assert.equal(attempts.length,2);
    assert.ok(attempts[1]<attempts[0]);
    assert.equal(result.file.size,4*1024*1024);
    assert.ok(result.poster.size>0);
    const small=new File(["already compressed"],"ready.mp4",{type:"video/mp4"});
    const kept=await compressVideo(small,"original",null);
    assert.equal(kept.file,small);
    assert.equal(attempts.length,2);
    await assert.rejects(compressVideo(big,"original",null),/8 MiB/);
    for(duration of [61,90,180,300]){
      const long=await compressVideo(big,"high",audio);
      assert.equal(long.file.size,4*1024*1024);
      assert.ok(long.poster.size>0);
    }
    assert.equal(attempts.length,6);
    duration=301;
    await assert.rejects(compressVideo(big,"standard",audio),/5分/);
    assert.equal((await compressVideo(small,"original",null)).file,small);
    assert.equal(attempts.length,6);
  }finally{for(const k of keys){if(originals[k]===undefined)delete globalThis[k];else globalThis[k]=originals[k];}}
});

test("long video encoding reduces resolution, frame rate and bitrate without raising the cap",()=>{
  assert.equal(MAX_VIDEO_DURATION,300);
  const short=videoEncodingSettings(39,"high");
  const long=videoEncodingSettings(180,"high");
  const longest=videoEncodingSettings(300,"high");
  assert.equal(short.frameRate,30);
  assert.ok(long.maxHeight<=480&&long.frameRate<short.frameRate);
  assert.ok(longest.maxHeight<=360&&longest.frameRate<=long.frameRate);
  assert.ok(longest.videoBitsPerSecond<long.videoBitsPerSecond);
  assert.deepEqual(videoDimensions(1920,1080,"high",longest.maxHeight),{width:426,height:240});
  assert.deepEqual(videoDimensions(1080,1920,"high",longest.maxHeight),{width:240,height:426});
});

test("direct file conversion preserves the primary audio, rotation, duration, poster and file-size cap",async()=>{
  const options=[],profiles=[];
  let loseAudio=false,oversize=false;
  class Input{
    constructor(){this.v={getDisplayWidth:async()=>1080,getDisplayHeight:async()=>1920,getFirstTimestamp:async()=>0,getCodec:async()=>"hevc"};this.a={getNumberOfChannels:async()=>4,getCodec:async()=>"aac"};}
    async getPrimaryVideoTrack(){return this.v;} async getPrimaryAudioTrack(){return this.a;}
    async getFirstTimestamp(){return 0;} async computeDuration(){return 39;} dispose(){}
  }
  class BlobSource{}
  class Target{on(){return ()=>{}}}
  class Output{constructor({format,target}){this.format=format;this.target=target;}}
  class MP4{} class WebM{} class Quality{constructor(options){this.options=options;}}
  class Sink{async getCanvas(){return {canvas:{convertToBlob:async()=>new Blob([new Uint8Array([255,216,255])],{type:"image/jpeg"})}};}}
  class Conversion{
    static async init(opts){
      options.push(opts);const state={isValid:true,utilizedTracks:loseAudio?[opts.input.v]:[opts.input.v,opts.input.a],state:"idle",async cancel(){this.state="canceled";},async execute(){opts.output.target.buffer=new ArrayBuffer((oversize?9:2)*1024*1024);this.state="done";this.onProgress?.(1);}};
      return state;
    }
  }
  const library=async()=>({Input,BlobSource,MP4:{},QTFF:{},WEBM:{},Output,Mp4OutputFormat:MP4,WebMOutputFormat:WebM,BufferTarget:Target,Conversion,Quality,CanvasSink:Sink});
  const file=new File([new Uint8Array(10*1024*1024)],"IMG_1234.MOV",{type:"video/quicktime"});
  const result=await compressVideoDirect(file,"standard",(p,retry)=>profiles.push([p,retry]),library);
  assert.equal(result.file.type,"video/mp4");
  assert.equal(result.file.size,2*1024*1024);
  assert.equal(result.poster.type,"image/jpeg");
  assert.equal(options[0].video.allowTransformationMetadata,false);
  assert.deepEqual(options[0].tags,{});assert.equal(options[0].tracks,"primary");
  assert.equal(options[0].video.width,720);assert.equal(options[0].video.height,1280);
  assert.equal(options[0].audio.numberOfChannels,2);
  loseAudio=true;await assert.rejects(compressVideoDirect(file,"standard",()=>{},library),/音声または映像/);
  loseAudio=false;oversize=true;await assert.rejects(compressVideoDirect(file,"standard",()=>{},library),/8 MiB/);
});
