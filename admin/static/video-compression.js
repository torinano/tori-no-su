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
function jpeg(canvas){
  return new Promise((resolve,reject)=>canvas.toBlob(b=>b&&b.size<=500000?resolve(new File([b],"poster.jpg",{type:"image/jpeg"})):reject(Error("サムネイルの作成に失敗しました。")),"image/jpeg",0.78));
}
export function beginAudio(){
  try{const AC=globalThis.AudioContext||globalThis.webkitAudioContext;if(!AC)return null;const context=new AC();context.resume().catch(()=>{});return context;}catch{return null;}
}
export async function compressVideo(original,quality="standard",context,onProgress=()=>{}){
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
