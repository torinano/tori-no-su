// Local, browser-only compression: no cloud transcoding bill, no original sent.
export const MAX_VIDEO_SOURCE=150*1024*1024;
export const VIDEO_QUALITY={light:{height:480,rate:650000},standard:{height:720,rate:1300000},high:{height:1080,rate:2600000}};
const MAX_FILE=8*1024*1024;
const mimeChoices=["video/mp4;codecs=avc1.42001f,mp4a.40.2","video/mp4","video/webm;codecs=vp8,opus","video/webm"];
export function videoDimensions(w,h,quality="standard"){
  const q=VIDEO_QUALITY[quality]||VIDEO_QUALITY.standard;
  const scale=Math.min(1,q.height/Math.min(w,h),q.height*16/9/Math.max(w,h));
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
  if(original.size>MAX_VIDEO_SOURCE)throw Error("元動画は150 MiBまでです。短く切ってから追加してください。");
  const ext=original.name.split(".").pop().toLowerCase();
  const canKeep=["mp4","webm"].includes(ext)&&original.size<=MAX_FILE;
  const video=document.createElement("video");video.preload="auto";video.playsInline=true;
  const url=URL.createObjectURL(original);let source,stream,raf,recorder,timer;
  const fallback=(poster,reason)=>{if(!canKeep)throw Error(reason+" MP4に変換するか短くしてから追加してください。");return {file:original,poster,warning:reason+" 元の動画を使用します。"};};
  try{
    const loaded=wait(video,"loadeddata");video.src=url;await loaded;
    if(!video.videoWidth||!video.videoHeight||!Number.isFinite(video.duration)||video.duration<=0)throw Error("動画の長さを取得できません。");
    const thumb=document.createElement("canvas");Object.assign(thumb,videoDimensions(video.videoWidth,video.videoHeight,"standard"));
    await seek(video,Math.min(0.2,video.duration/3));thumb.getContext("2d").drawImage(video,0,0,thumb.width,thumb.height);
    const poster=await jpeg(thumb),mime=videoMime();
    if(video.duration>60)return fallback(poster,"60秒を超える動画は自動圧縮の対象外です。");
    if(!mime||!context||context.state!=="running"||document.hidden)return fallback(poster,"このブラウザでは音声付き動画を自動圧縮できません。");
    const canvas=document.createElement("canvas");Object.assign(canvas,videoDimensions(video.videoWidth,video.videoHeight,quality));
    const draw=canvas.getContext("2d");
    if(typeof canvas.captureStream!=="function")return fallback(poster,"動画の圧縮に対応していないブラウザです。");
    try{
      await seek(video,0);draw.drawImage(video,0,0,canvas.width,canvas.height);
      source=context.createMediaElementSource(video);const dest=context.createMediaStreamDestination();source.connect(dest);
      stream=canvas.captureStream(30);for(const track of dest.stream.getAudioTracks())stream.addTrack(track);
      recorder=new MediaRecorder(stream,{mimeType:mime,videoBitsPerSecond:(VIDEO_QUALITY[quality]||VIDEO_QUALITY.standard).rate,audioBitsPerSecond:96000});
      const chunks=[];
      const result=new Promise((resolve,reject)=>{
        const finish=()=>{if(recorder.state!=="inactive")recorder.stop();};
        recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};
        recorder.onstop=()=>resolve(new Blob(chunks,{type:recorder.mimeType||mime}));
        recorder.onerror=()=>reject(Error("録画エラー"));
        video.onended=finish;
        timer=setTimeout(()=>reject(Error("圧縮タイムアウト")),(video.duration+20)*1000);
        recorder.start(500);
      });
      // Prevent an unhandled rejection if play() fails before result is awaited.
      result.catch(()=>{});
      await video.play();
      const frame=()=>{if(document.hidden){if(recorder.state!=="inactive")recorder.stop();return;}draw.drawImage(video,0,0,canvas.width,canvas.height);onProgress(Math.min(99,Math.round(video.currentTime/video.duration*100)));if(!video.ended)raf=requestAnimationFrame(frame);};
      frame();const blob=await result;
      if(!video.ended||!blob.size||blob.size>MAX_FILE)return fallback(poster,"動画の圧縮を完了できませんでした。");
      if(canKeep&&blob.size>=original.size)return {file:original,poster};
      const outExt=blob.type.startsWith("video/mp4")?"mp4":"webm";
      const file=new File([blob],original.name.replace(/\.[^.]+$/,"")+"."+outExt,{type:outExt==="mp4"?"video/mp4":"video/webm"});
      // Verify the resulting container can actually be opened before accepting it.
      const check=document.createElement("video"),checkURL=URL.createObjectURL(file);
      try{check.preload="metadata";const ready=wait(check,"loadedmetadata",10000);check.src=checkURL;await ready;if(!check.videoWidth)throw Error("圧縮結果を再生できません。");}
      finally{check.removeAttribute("src");check.load();URL.revokeObjectURL(checkURL);}
      return {file,poster};
    }catch{return fallback(poster,"動画を自動圧縮できませんでした。");}
  }finally{
    clearTimeout(timer);if(raf)cancelAnimationFrame(raf);if(recorder?.state&&recorder.state!=="inactive")recorder.stop();
    video.pause();source?.disconnect();stream?.getTracks().forEach(t=>t.stop());video.removeAttribute("src");video.load();URL.revokeObjectURL(url);
  }
}
