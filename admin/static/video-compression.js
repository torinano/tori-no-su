// Local, browser-only compression: no cloud transcoding bill, no original sent.
export const MAX_VIDEO_SOURCE=500*1024*1024;
export const MAX_VIDEO_DURATION=300;
export const VIDEO_QUALITY={light:{height:480,rate:650000},standard:{height:720,rate:1300000},high:{height:1080,rate:2600000}};
const MAX_FILE=8*1024*1024;
export function videoAudioBitrate(duration,retry=false){
  if(duration<=60)return 96000;
  if(duration<=120)return 80000;
  if(duration>180&&retry)return 48000;
  return 64000;
}
export function videoBitrate(duration,quality="standard",retry=false){
  const requested=(VIDEO_QUALITY[quality]||VIDEO_QUALITY.standard).rate;
  // Leave headroom for variable-rate encoders, audio and the container.
  const bytes=(retry?4.5:6)*1024*1024;
  return Math.max(60000,Math.min(requested,Math.floor(bytes*8/duration)-videoAudioBitrate(duration,retry)));
}
export function videoEncodingSettings(duration,quality="standard",retry=false){
  const videoBitsPerSecond=videoBitrate(duration,quality,retry);
  const audioBitsPerSecond=videoAudioBitrate(duration,retry);
  // Use fewer pixels and frames when the bitrate is spread over longer videos.
  const maxHeight=duration<=60?Infinity:videoBitsPerSecond>=650000?720:videoBitsPerSecond>=400000?480:videoBitsPerSecond>=180000?360:240;
  const frameRate=duration<=60?30:videoBitsPerSecond>=400000?24:videoBitsPerSecond>=180000?20:15;
  return {videoBitsPerSecond,audioBitsPerSecond,maxHeight,frameRate};
}
const mimeChoices=["video/mp4","video/mp4;codecs=avc1.42001f,mp4a.40.2","video/webm;codecs=vp8,opus","video/webm"];
export function videoDimensions(w,h,quality="standard",maxHeight=Infinity){
  const q=VIDEO_QUALITY[quality]||VIDEO_QUALITY.standard;
  const height=Math.min(q.height,maxHeight);
  const scale=Math.min(1,height/Math.min(w,h),height*16/9/Math.max(w,h));
  return {width:Math.max(2,Math.floor(w*scale/2)*2),height:Math.max(2,Math.floor(h*scale/2)*2)};
}
export function videoMime(Recorder=globalThis.MediaRecorder){return mimeChoices.find(m=>Recorder?.isTypeSupported?.(m))||"";}
function wait(target,event,ms=15000){
  return new Promise((resolve,reject)=>{
    const cancel=()=>{clearTimeout(timer);target.removeEventListener(event,done);target.removeEventListener("error",error);};
    const done=()=>{cancel();resolve();},error=()=>{cancel();reject(Error("動画を読み込めません。"));};
    const timer=setTimeout(()=>{cancel();reject(Error("動画の読み込みに時間がかかりすぎています。"));},ms);
    target.addEventListener(event,done,{once:true});target.addEventListener("error",error,{once:true});
  });
}
async function seek(video,t){
  if(Math.abs(video.currentTime-t)<0.015)return;
  const ready=wait(video,"seeked");video.currentTime=t;await ready;
}
async function jpeg(canvas){
  for(const quality of [0.78,0.6,0.42]){
    const blob=typeof canvas.convertToBlob==="function"?await canvas.convertToBlob({type:"image/jpeg",quality}):await new Promise(resolve=>canvas.toBlob(resolve,"image/jpeg",quality));
    if(blob?.size&&blob.size<=500000)return new File([blob],"poster.jpg",{type:"image/jpeg"});
  }
  throw Error("サムネイルの作成に失敗しました。");
}
export function beginAudio(){
  try{const AC=globalThis.AudioContext||globalThis.webkitAudioContext;if(!AC)return null;const context=new AC();context.resume().catch(()=>{});return context;}catch{return null;}
}
const libraryURL=new URL("./vendor/mediabunny/mediabunny.min.mjs",import.meta.url);
function directAvailable(){
  return typeof globalThis.VideoEncoder==="function"&&typeof globalThis.VideoDecoder==="function";
}
// Direct file decoding and encoding (WebCodecs), independent of video autoplay, canvas recording and AudioContext.
export async function compressVideoDirect(original,quality="standard",onProgress=()=>{},loadLibrary=()=>import(libraryURL.href)){
  if(original.size>MAX_VIDEO_SOURCE)throw Error("元動画は500 MiBまでです。");
  globalThis[Symbol.for("mediabunny:workerUrl")]=new URL("./vendor/mediabunny/mediabunny.worker.js",import.meta.url);
  const {Input,BlobSource,MP4,QTFF,WEBM,Output,Mp4OutputFormat,WebMOutputFormat,BufferTarget,Conversion,Quality,CanvasSink}=await loadLibrary();
  const open=file=>new Input({formats:[MP4,QTFF,WEBM],source:new BlobSource(file,{useStreamReader:false,maxCacheSize:8*1024*1024})});
  const input=open(original);
  async function readInfo(source){
    const video=await source.getPrimaryVideoTrack(),audio=await source.getPrimaryAudioTrack();
    if(!video)throw Error("動画トラックが見つかりません。");
    const tracks=audio?[video,audio]:[video];
    const start=Math.max(0,await source.getFirstTimestamp(tracks));
    const duration=await source.computeDuration(tracks)-start;
    const width=await video.getDisplayWidth(),height=await video.getDisplayHeight();
    if(!Number.isFinite(duration)||duration<=0||!width||!height)throw Error("動画の長さ・サイズを取得できません。");
    return {video,audio,duration,width,height};
  }
  async function makePoster(info){
    const thumb=videoDimensions(info.width,info.height,"standard",480);
    const sink=new CanvasSink(info.video,{...thumb,fit:"contain"});
    const first=await info.video.getFirstTimestamp();
    const frame=await sink.getCanvas(first+Math.min(0.2,info.duration/3))||await sink.getCanvas(first);
    if(!frame)throw Error("動画のサムネイルを作成できません。");
    return jpeg(frame.canvas);
  }
  try{
    const info=await readInfo(input);
    const ext=original.name.split(".").pop().toLowerCase();
    const keep=["mp4","webm"].includes(ext)&&original.size<=MAX_FILE;
    if(quality==="original"||info.duration>MAX_VIDEO_DURATION){
      if(!keep)throw Error(quality==="original"?"圧縮済みの動画は8 MiB以内のMP4またはWebMを選んでください。":"5分を超える動画は自動圧縮の対象外です。");
      return {file:original,poster:await makePoster(info)};
    }
    // Choose the primary video and audio, drop private tags such as location metadata, and bake in rotation.
    async function convert(passQuality,retry,webm){
      const settings=videoEncodingSettings(info.duration,passQuality,retry);
      const dims=videoDimensions(info.width,info.height,passQuality,settings.maxHeight);
      const output=new Output({format:webm?new WebMOutputFormat():new Mp4OutputFormat({fastStart:"in-memory"}),target:new BufferTarget()});
      const conversion=await Conversion.init({input,output,tracks:"primary",tags:{},showWarnings:false,
        video:{...dims,fit:"contain",codec:webm?"vp8":"avc",quality:new Quality({bitrate:settings.videoBitsPerSecond}),frameRate:settings.frameRate,allowTransformationMetadata:false,forceTranscode:true},
        audio:{codec:webm?"opus":"aac",quality:new Quality({bitrate:settings.audioBitsPerSecond}),numberOfChannels:info.audio?Math.min(2,await info.audio.getNumberOfChannels()):2,forceTranscode:true}
      });
      if(!conversion.isValid||!conversion.utilizedTracks.includes(info.video)||(info.audio&&!conversion.utilizedTracks.includes(info.audio))){
        await conversion.cancel().catch(()=>{});
        throw Error("音声または映像の形式をこの端末で変換できません。");
      }
      let timer,oversize=false;
      const cancel=()=>conversion.cancel().catch(()=>{});
      const stopListening=output.target.on("write",({end})=>{if(end>MAX_FILE){oversize=true;void cancel();}});
      try{
        onProgress(0,retry);
        conversion.onProgress=progress=>onProgress(Math.min(99,Math.round(progress*100)),retry);
        timer=setTimeout(()=>void cancel(),Math.max(120000,(info.duration*3+30)*1000));
        await conversion.execute();
      }catch(e){if(oversize)throw Error("圧縮後の動画が8 MiBを超えています。");throw e;}
      finally{clearTimeout(timer);stopListening();if(conversion.state!=="done")await cancel();}
      const buffer=output.target.buffer;
      if(!buffer?.byteLength||buffer.byteLength>MAX_FILE)throw Error("圧縮後の動画が8 MiBを超えています。");
      const file=new File([buffer],original.name.replace(/\.[^.]+$/,"")+(webm?".webm":".mp4"),{type:webm?"video/webm":"video/mp4"});
      const check=open(file);
      try{
        const verified=await readInfo(check);
        if(info.audio&&!verified.audio)throw Error("変換後の動画に音声がありません。");
        if(Math.abs(verified.duration-info.duration)>Math.max(0.5,info.duration*0.025))throw Error("変換した動画の長さが元と一致しません。");
        const poster=await makePoster(verified);
        return {file,poster};
      }finally{check.dispose();}
    }
    let result;
    try{result=await convert(quality,false,false);}
    catch(error){
      // A size overshoot needs a lower rate; a codec problem may work with WebM.
      result=await convert("light",true,!error?.message?.includes("8 MiB"));
    }
    if(keep&&result.file.size>=original.size){
      const videoCodec=await info.video.getCodec(),audioCodec=await info.audio?.getCodec();
      const compatible=ext==="mp4"?videoCodec==="avc"&&(!audioCodec||audioCodec==="aac"):["vp8","vp9"].includes(videoCodec)&&(!audioCodec||["opus","vorbis"].includes(audioCodec));
      if(compatible)return {file:original,poster:result.poster};
    }
    return result;
  }finally{input.dispose();}
}
export async function compressVideo(original,quality="standard",context,onProgress=()=>{}){
  if(original.size>MAX_VIDEO_SOURCE)throw Error("元動画は500 MiBまでです。短くするか、解像度を下げてから追加してください。");
  let directError;
  if(quality!=="original"&&directAvailable()){
    try{return await compressVideoDirect(original,quality,onProgress);}
    catch(error){directError=error;}
  }
  try{return await compressVideoRealtime(original,quality,context,onProgress);}
  catch(error){
    if(quality==="original"&&directAvailable()){
      try{return await compressVideoDirect(original,quality,onProgress);}catch(direct){directError=direct;}
    }
    if(directError)throw Error("直接変換と従来の圧縮の両方で失敗しました。直接変換："+(directError.message||"変換エラー")+" ／ 従来の圧縮："+(error.message||"変換エラー"));
    throw error;
  }
}
async function compressVideoRealtime(original,quality="standard",context,onProgress=()=>{}){
  if(original.size>MAX_VIDEO_SOURCE)throw Error("元動画は500 MiBまでです。短くするか、解像度を下げてから追加してください。");
  const ext=original.name.split(".").pop().toLowerCase();
  const canKeep=["mp4","webm"].includes(ext)&&original.size<=MAX_FILE;
  const video=document.createElement("video");video.preload="auto";video.playsInline=true;
  const url=URL.createObjectURL(original);let source,dest;
  const fallback=(poster,reason)=>{if(!canKeep)throw Error(reason+" 8 MiB以内のMP4/WebMに圧縮して「圧縮済み（そのまま）」を選ぶか、短い動画でお試しください。");return {file:original,poster,warning:reason+" 元の動画を使用します。"};};
  try{
    const loaded=wait(video,"loadeddata");video.src=url;await loaded;
    if(!video.videoWidth||!video.videoHeight||!Number.isFinite(video.duration)||video.duration<=0)throw Error("動画の長さを取得できません。");
    const thumb=document.createElement("canvas");Object.assign(thumb,videoDimensions(video.videoWidth,video.videoHeight,"standard"));
    await seek(video,Math.min(0.2,video.duration/3));thumb.getContext("2d").drawImage(video,0,0,thumb.width,thumb.height);
    const poster=await jpeg(thumb);
    if(quality==="original"){
      if(!canKeep)throw Error("圧縮済みの動画は8 MiB以内のMP4またはWebMを選んでください。自動圧縮でも追加できます。");
      return {file:original,poster};
    }
    const mime=videoMime();
    if(video.duration>MAX_VIDEO_DURATION)return fallback(poster,"5分を超える動画は自動圧縮の対象外です。");
    if(context&&context.state!=="running"&&typeof context.resume==="function"){
      let timer;
      try{await Promise.race([context.resume(),new Promise(resolve=>{timer=setTimeout(resolve,1500);})]);}catch{}finally{clearTimeout(timer);}
    }
    if(!mime||!context||context.state!=="running"||document.hidden)return fallback(poster,"このブラウザでは音声付き動画を自動圧縮できません。");
    async function record(passQuality,retry,passMime=mime){
      const settings=videoEncodingSettings(video.duration,passQuality,retry);
      const canvas=document.createElement("canvas");Object.assign(canvas,videoDimensions(video.videoWidth,video.videoHeight,passQuality,settings.maxHeight));
      const draw=canvas.getContext("2d");let stream,recorder,raf,timer;
      try{
        if(typeof canvas.captureStream!=="function")throw Error("動画の圧縮に対応していないブラウザです。");
        await seek(video,0);draw.drawImage(video,0,0,canvas.width,canvas.height);
        stream=canvas.captureStream(settings.frameRate);for(const track of dest.stream.getAudioTracks())stream.addTrack(track);
        recorder=new MediaRecorder(stream,{mimeType:passMime,videoBitsPerSecond:settings.videoBitsPerSecond,audioBitsPerSecond:settings.audioBitsPerSecond});
        const chunks=[];
        const result=new Promise((resolve,reject)=>{
          const finish=()=>{if(recorder.state!=="inactive")recorder.stop();};
          recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};
          recorder.onstop=()=>resolve(new Blob(chunks,{type:recorder.mimeType||passMime}));
          recorder.onerror=()=>reject(Error("録画エラー"));
          video.onended=finish;
          timer=setTimeout(()=>reject(Error("圧縮タイムアウト")),(video.duration+20)*1000);
          recorder.start(500);
        });
        result.catch(()=>{});
        await video.play();
        const frame=()=>{if(document.hidden){if(recorder.state!=="inactive")recorder.stop();return;}draw.drawImage(video,0,0,canvas.width,canvas.height);onProgress(Math.min(99,Math.round(video.currentTime/video.duration*100)),retry);if(!video.ended)raf=requestAnimationFrame(frame);};
        frame();const blob=await result;
        if(!video.ended||!blob.size)throw Error("動画の圧縮を完了できませんでした。この画面を開いたままお試しください。");
        return blob;
      }finally{
        clearTimeout(timer);if(raf)cancelAnimationFrame(raf);video.pause();video.onended=null;
        if(recorder?.state&&recorder.state!=="inactive")recorder.stop();
        stream?.getVideoTracks().forEach(t=>t.stop());
      }
    }
    try{
      source=context.createMediaElementSource(video);dest=context.createMediaStreamDestination();source.connect(dest);
      async function convert(passQuality,retry,passMime){
        const blob=await record(passQuality,retry,passMime);
        if(blob.size>MAX_FILE)throw Error("圧縮後の動画が8 MiBを超えています。");
        if(canKeep&&blob.size>=original.size)return original;
        const outExt=blob.type.startsWith("video/mp4")?"mp4":"webm";
        const file=new File([blob],original.name.replace(/\.[^.]+$/,"")+"."+outExt,{type:outExt==="mp4"?"video/mp4":"video/webm"});
        // Verify the resulting container can actually be opened before accepting it.
        const check=document.createElement("video"),checkURL=URL.createObjectURL(file);
        try{check.preload="metadata";const ready=wait(check,"loadedmetadata",10000);check.src=checkURL;await ready;if(!check.videoWidth)throw Error("圧縮結果を再生できません。");}
        finally{check.removeAttribute("src");check.load();URL.revokeObjectURL(checkURL);}
        return file;
      }
      try{return {file:await convert(quality,false,mime),poster};}
      catch(error){
        if(canKeep||document.hidden)throw error;
        // Retry at lower resolution/rate. If encoding itself failed, try a different supported format.
        const alternative=mimeChoices.find(m=>m.split(";")[0]!==mime.split(";")[0]&&globalThis.MediaRecorder?.isTypeSupported?.(m))
          ||mimeChoices.find(m=>m!==mime&&globalThis.MediaRecorder?.isTypeSupported?.(m))||mime;
        const retryMime=error?.message?.includes("8 MiB")?mime:alternative;
        return {file:await convert("light",true,retryMime),poster};
      }
    }catch(error){return fallback(poster,error?.message||"動画を自動圧縮できませんでした。");}
  }finally{
    video.pause();source?.disconnect();dest?.stream.getTracks().forEach(t=>t.stop());video.removeAttribute("src");video.load();URL.revokeObjectURL(url);
  }
}
