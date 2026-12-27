import {compressVideo,beginAudio} from "./video-compression.js";

import { compressImage, formatBytes, MAX_SOURCE_IMAGE_BYTES, isAnimatedRaster } from "./image-compression.js";
import {imageFilesFromPaste,normalizeClipboardImages,readClipboardImages} from "./clipboard-images.js";
import {convertPDFs,MAX_PDF_FILES,MAX_PDF_INPUT} from "./pdf-to-image.js";
import {normalizeCrop,fullCrop,dragCrop,cropFromPoints,cropFromMargins,cropMargins,renderCrop} from "./image-crop.js";
(()=>{"use strict";
const $=id=>document.getElementById(id);let state={works:[],notes:[]},revision=null,busy=false,conflicted=false;let editingWork=null,editingNote=null,media=[],noteMedia=[],r2Ready=false;
const make=(tag,cls,val)=>{const el=document.createElement(tag);if(cls)el.className=cls;if(val!==undefined)el.textContent=val;return el;};
const uid=()=>typeof crypto.randomUUID==="function"?crypto.randomUUID():String(Date.now())+"-"+Math.random().toString(16).slice(2);
const tags=s=>[...new Set(s.split(/[、,，\n]/).map(t=>t.trim().replace(/^#+/,"")).filter(Boolean))];
const safe=s=>{try{const u=new URL(s);return u.protocol==="https:"&&!u.username&&!u.password?u.href:null}catch{return null}};
const youtubeId=s=>{try{const u=new URL(s);const h=u.hostname.toLowerCase();if(h==="youtu.be")return /^[\w-]{11}$/.test(u.pathname.slice(1))?u.pathname.slice(1):null;if(!["youtube.com","www.youtube.com","m.youtube.com"].includes(h))return null;const id=u.searchParams.get("v")||u.pathname.split("/").at(-1);return /^[\w-]{11}$/.test(id)?id:null}catch{return null}};
function placeholder(label,cls="thumb"){const n=make("span",cls+" thumb-placeholder",label);return n;}
function thumbnail(m){if((m?.kind==="image"&&m.src)||(m?.kind==="video"&&m.poster)){const i=make("img","thumb");i.src=displayURL(m.kind==="video"?m.poster:m.src);i.alt="";return i}if(m?.kind==="youtube"){const id=youtubeId(m.src);if(id){const i=make("img","thumb");i.src="https://i.ytimg.com/vi/"+id+"/hqdefault.jpg";i.alt="";return i}}return placeholder(m?.kind?.toUpperCase()||"—")}
function setMessage(id,text,error=false){$(id).textContent=text;$(id).classList.toggle("error",error)}
function formatWorkDate(value){if(typeof value!=="string"||!/^\d{4}(?:-\d{2}(?:-\d{2})?)?$/.test(value))return "";const [y,m,d]=value.split("-").map(Number);return y+"年"+(m?m+"月":"")+(d?d+"日":"")}
function compareWorks(a,b){const x=typeof a.date==="string"?a.date:"",y=typeof b.date==="string"?b.date:"";return x<y?1:x>y?-1:0}
function setWorkDate(value){const [y="",m="",d=""]=String(value||"").split("-");$("work-year").value=y;$("work-month").value=m?Number(m):"";$("work-day").value=d?Number(d):""}
function getWorkDate(){
  const inputs=["work-year","work-month","work-day"].map($);
  const [y,m,d]=inputs.map(el=>el.value);
  if(inputs.some(el=>!el.validity.valid))throw Error("作品の日付を確認してください。");
  if(!y){if(m||d)throw Error("月や日を指定するときは年も入力してください。");return ""}
  if(!m&&d)throw Error("日を指定するときは月も入力してください。");
  if(d&&Number(d)>new Date(Date.UTC(Number(y),Number(m),0)).getUTCDate())throw Error("存在する日付を入力してください。");
  return String(Number(y)).padStart(4,"0")+(m?"-"+String(Number(m)).padStart(2,"0"):"")+(d?"-"+String(Number(d)).padStart(2,"0"):"");
}
function checkWorkDate(){try{getWorkDate();return true}catch(e){setMessage("work-message",e.message,true);return false}}
function listWorks(){const query=$("work-search").value.toLowerCase().trim();const rows=state.works.filter(w=>(w.title+" "+(w.subtitle||"")+" "+(w.text||"")+" "+w.tags.join(" ")+" "+(w.date||"")+" "+formatWorkDate(w.date)).toLowerCase().includes(query)).sort(compareWorks);$("work-list").replaceChildren();$("work-count").textContent=rows.length+"件";for(const w of rows){const b=make("button","list-btn"+(w.id===editingWork?" selected":""));b.type="button";b.append(thumbnail(cover(w.media)));const c=make("div","list-copy");c.append(make("p","list-title",w.title),make("p","list-meta",[formatWorkDate(w.date),w.tags.map(t=>"#"+t).join(" ")].filter(Boolean).join("　")));b.append(c);b.onclick=()=>selectWork(w.id);$("work-list").append(b)}if(!rows.length)$("work-list").append(make("p","empty","作品がありません。"))}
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
function renderSuggestions(){const all=orderedWorkTags(state.works,state.workTagOrder);$("work-tag-suggestions").replaceChildren();for(const tag of all){const b=make("button","tag","#"+tag);b.type="button";b.onclick=()=>{$("work-tags").value=[...new Set([...tags($("work-tags").value),tag])].join("、")};$("work-tag-suggestions").append(b)}}
// Display-order settings are independent of the work being edited.
let tagOrderDraft=[],draggedTag=null;
const tagDialog=$("work-tag-order-dialog");
const currentTagOrder=()=>orderedWorkTags(state.works,state.workTagOrder);
const tagOrderChanged=()=>JSON.stringify(tagOrderDraft)!==JSON.stringify(currentTagOrder());
function renderTagOrder(focusTag,focusDirection){
  const list=$("work-tag-order-list");list.replaceChildren();
  if(!tagOrderDraft.length)list.append(make("p","empty","作品にタグが追加されると、ここに表示されます。"));
  tagOrderDraft.forEach((tag,i)=>{
    const row=make("div","tag-order-row");row.draggable=!busy&&!conflicted;
    const handle=make("span","tag-order-handle","⠿");handle.setAttribute("aria-hidden","true");
    row.append(handle,make("span","tag-order-name","#"+tag));
    const controls=make("div","tag-order-controls");
    for(const [direction,delta,label] of [["up",-1,"↑"],["down",1,"↓"]]){
      const button=make("button","light",label);button.type="button";button.setAttribute("aria-label",tag+(delta<0?"を上へ移動":"を下へ移動"));
      button.disabled=busy||conflicted||i+delta<0||i+delta>=tagOrderDraft.length;
      button.onclick=()=>moveTagOrder(i,i+delta,tag,direction);controls.append(button);
      if(tag===focusTag&&direction===focusDirection&&!button.disabled)queueMicrotask(()=>button.focus());
    }
    row.append(controls);
    row.addEventListener("dragstart",e=>{if(busy||conflicted||!e.dataTransfer){e.preventDefault();return;}draggedTag=tag;e.dataTransfer.effectAllowed="move";e.dataTransfer.setData("text/plain",tag);row.classList.add("dragging");});
    row.addEventListener("dragover",e=>{if(draggedTag!==null&&draggedTag!==tag&&!busy&&!conflicted){e.preventDefault();e.dataTransfer.dropEffect="move";row.classList.add("drag-over");}});
    row.addEventListener("dragleave",()=>row.classList.remove("drag-over"));
    row.addEventListener("drop",e=>{e.preventDefault();row.classList.remove("drag-over");const from=tagOrderDraft.indexOf(draggedTag);draggedTag=null;moveTagOrder(from,i);});
    row.addEventListener("dragend",()=>{draggedTag=null;list.querySelectorAll(".drag-over,.dragging").forEach(el=>el.classList.remove("drag-over","dragging"));});
    list.append(row);
  });
  $("work-tag-order-save").disabled=busy||conflicted||!revision||!tagOrderChanged();
  $("work-tag-order-reset").disabled=busy||!tagOrderChanged();
  $("work-tag-order-close").disabled=busy;
}
function moveTagOrder(from,to,focusTag,focusDirection){
  if(busy||conflicted||from<0||to<0||from>=tagOrderDraft.length||to>=tagOrderDraft.length||from===to)return;
  const [tag]=tagOrderDraft.splice(from,1);tagOrderDraft.splice(to,0,tag);
  setMessage("work-tag-order-message","");renderTagOrder(focusTag,focusDirection);
}
$("work-tag-order-open").onclick=()=>{if(busy||!revision)return;tagOrderDraft=currentTagOrder();setMessage("work-tag-order-message",conflicted?"再読み込みしてから編集してください。":"",conflicted);renderTagOrder();tagDialog.showModal();};
$("work-tag-order-close").onclick=()=>{if(!busy)tagDialog.close();};
tagDialog.addEventListener("cancel",e=>{if(busy)e.preventDefault();});
$("work-tag-order-reset").onclick=()=>{if(!busy){tagOrderDraft=currentTagOrder();setMessage("work-tag-order-message","");renderTagOrder();}};
$("work-tag-order-save").onclick=async()=>{
  if(busy||!revision||conflicted||!tagOrderChanged())return;
  lock(true);renderTagOrder();setMessage("work-tag-order-message","GitHubに保存中…");
  try{
    const form=new FormData();form.append("payload",JSON.stringify({revision,type:"workTagOrder",action:"upsert",id:"workTagOrder",item:{order:tagOrderDraft}}));
    const r=await fetch("/api/content",{method:"POST",headers:{"X-Tori-Admin":"1"},body:form});const d=await r.json();
    if(!r.ok){if(r.status===409)conflicted=true;throw Error(d.error||"保存に失敗しました");}
    state=d.data;revision=d.revision;tagOrderDraft=currentTagOrder();renderSuggestions();
    setMessage("work-tag-order-message","GitHubに保存しました。公開ページへの反映まで少しお待ちください。");
  }catch(e){setMessage("work-tag-order-message",e.message,true);}finally{lock(false);renderTagOrder();}
};
const mediaArray=prefix=>prefix==="note"?noteMedia:media;
const mediaId=(prefix,id)=>prefix==="note"?"note-"+id:id;
const cover=list=>(list||[]).find(m=>["image","youtube","video"].includes(m.kind))||(list||[])[0];
function release(m){if(m.file)URL.revokeObjectURL(m.src);if(m.posterFile)URL.revokeObjectURL(m.poster);}
function restoreMedia(list){return (list||[]).map(m=>({...m,...(m.file?{src:URL.createObjectURL(m.file)}:{}),...(m.posterFile?{poster:URL.createObjectURL(m.posterFile)}:{})}));}
function renderMedia(prefix="work"){const media=mediaArray(prefix),list=$(mediaId(prefix,"media-list"));list.replaceChildren();media.forEach((m,i)=>{const row=make("div","media-item");row.append(thumbnail(m));const copy=make("div","media-name");copy.append(make("b","",m.name||m.kind),make("small","",i===0?"先頭のメディア":m.kind));if(m.file){const size=formatBytes(m.file.size);copy.append(make("small","file-size",m.originalSize>m.file.size?formatBytes(m.originalSize)+" → "+size:size));}row.append(copy);if(m.kind==="image"&&m.file&&!/\.gif$/i.test(m.file.name)){const b=make("button","crop-button",m.cropRect?"再トリミング":"トリミング");b.type="button";b.setAttribute("aria-label",(m.name||"画像")+"をトリミング");b.onclick=()=>void openCrop(prefix,m);row.append(b);}for(const [label,delta] of [["↑",-1],["↓",1],["×",0]]){const b=make("button","smallbtn",label);b.type="button";b.setAttribute("aria-label",label==="×"?"削除":label==="↑"?"上に移動":"下に移動");if(delta!==0&&(i+delta<0||i+delta>=media.length))b.disabled=true;b.onclick=()=>{if(delta===0){release(media[i]);media.splice(i,1);}else [media[i],media[i+delta]]=[media[i+delta],media[i]];renderMedia(prefix)};row.append(b)}list.append(row)})}
function selectWork(id){const w=state.works.find(x=>x.id===id);editingWork=w?.id||null;$("work-heading").textContent=w?"作品を編集":"作品を追加";$("work-title").value=w?.title||"";$("work-subtitle").value=w?.subtitle||"";setWorkDate(w?.date);$("work-description").value=w?.text||"";$("work-tags").value=w?.tags.join("、")||"";media.forEach(release);media=w?(w.media||[]).map(x=>({...x})):[];$("delete-work").hidden=!w;$("media-url").value="";$("upload-status").textContent="";renderMedia();renderSuggestions();listWorks();setMessage("work-message","")}
function collectWork(){return {id:editingWork||uid(),title:$("work-title").value.trim(),subtitle:$("work-subtitle").value.trim(),date:getWorkDate(),text:$("work-description").value.trim(),tags:tags($("work-tags").value),media:media.map(m=>({...m}))}}
$("new-work").onclick=()=>selectWork(null);$("work-search").oninput=listWorks;
const uploadTypes={jpg:"image",jpeg:"image",png:"image",webp:"image",gif:"image",pdf:"pdf",ppt:"ppt",pptx:"ppt",mp3:"audio",m4a:"audio",wav:"audio",ogg:"audio",mp4:"video",webm:"video",mov:"video",m4v:"video"};
function uploadKind(file){return uploadTypes[file.name.split(".").at(-1).toLowerCase()]||(/^video\//i.test(file.type)?"video":null);}
const MAX_UPLOAD_FILE=8*1024*1024,MAX_UPLOAD_TOTAL=20*1024*1024,MAX_UPLOAD_COUNT=12;
async function processFiles(prefix,files,warnings=[]){
  const media=mediaArray(prefix),status=$(mediaId(prefix,"upload-status"));
  const quality=$(mediaId(prefix,"video-quality")).value;
  const audio=quality!=="original"&&files.some(f=>uploadKind(f)==="video")?beginAudio():null;
  setMessage(prefix+"-message","");let added=0,before=0,after=0;
  try{
    for(const [index,original] of files.entries()){
      const kind=uploadKind(original);
      if(!kind||!original.size){warnings.push(original.name+"：対応していない形式です。");continue;}
      if(["audio","video"].includes(kind)&&!r2Ready){warnings.push(original.name+"：R2接続の設定後に追加できます。");continue;}
      if(media.filter(m=>m.file).length>=MAX_UPLOAD_COUNT){warnings.push("一度に追加できるファイルは12点までです。");break;}
      let file=original,posterFile;
      try{
        if(kind==="image"){
          status.textContent=(index+1)+"/"+files.length+"件目の写真を圧縮中…";
          if(original.size>MAX_SOURCE_IMAGE_BYTES)throw Error("元画像は40 MiBまでです。");
          const compressed=await compressImage(original);file=compressed.file;if(compressed.reason==="failed")warnings.push(original.name+"：圧縮できないため元の写真を使用します。");
        }else if(kind==="video"){
          status.textContent=(index+1)+"/"+files.length+"件目の動画を圧縮中…";
          const result=await compressVideo(original,quality,audio,(p,retry)=>status.textContent=(index+1)+"/"+files.length+"件目の動画を"+(retry?"再圧縮":"圧縮")+"中… "+p+"%");
          file=result.file;posterFile=result.poster;if(result.warning)warnings.push(original.name+"："+result.warning);
        }
      }catch(err){warnings.push(original.name+"（"+formatBytes(original.size)+"）："+err.message);continue;}
      const bytes=file.size+(posterFile?.size||0);
      if(file.size>MAX_UPLOAD_FILE||media.reduce((sum,m)=>sum+(m.file?.size||0)+(m.posterFile?.size||0),0)+bytes>MAX_UPLOAD_TOTAL){warnings.push(original.name+"：容量上限（1点8 MiB・合計20 MiB）を超えています。");continue;}
      media.push({kind,name:file.name,src:URL.createObjectURL(file),local:true,file,originalSize:original.size,...(kind==="image"?{cropSource:original}:{}),...(posterFile?{posterFile,poster:URL.createObjectURL(posterFile)}:{})});
      added++;before+=original.size;after+=bytes;
    }
    renderMedia(prefix);status.textContent=added?added+"件追加："+formatBytes(before)+" → "+formatBytes(after):"";
    if(warnings.length)setMessage(prefix+"-message",warnings.join("\n"),true);
  }finally{if(audio)audio.close().catch(()=>{});}
}
async function addFiles(prefix,files,warnings=[]){
  if(busy||!files.length)return;
  lock(true);
  try{await processFiles(prefix,files,warnings);}
  catch(error){$(mediaId(prefix,"upload-status")).textContent="ファイルの追加に失敗しました。";setMessage(prefix+"-message",error?.message||"もう一度お試しください。",true);}
  finally{lock(false);}
}
function clipboardMessage(prefix,warnings){
  $(mediaId(prefix,"upload-status")).textContent="画像を追加できませんでした。";
  setMessage(prefix+"-message",warnings.length?warnings.join("\n"):"画像がコピーされていません。画像をコピーしてもう一度お試しください。",true);
}
async function pasteFromButton(prefix){
  if(busy)return;
  if(typeof navigator.clipboard?.read!=="function"){
    clipboardMessage(prefix,["このブラウザーではボタンでの貼り付けに対応していません。⌘V / Ctrl+V またはファイル選択をお試しください。"]);
    return;
  }
  lock(true);
  try{
    $(mediaId(prefix,"upload-status")).textContent="コピーした画像を確認中…";
    const {files,warnings}=await readClipboardImages(navigator.clipboard);
    if(!files.length){clipboardMessage(prefix,warnings);return;}
    await processFiles(prefix,files,warnings);
  }catch{
    clipboardMessage(prefix,["クリップボードを読み込めませんでした。貼り付けを許可するか、⌘V / Ctrl+V またはファイル選択をお試しください。"]);
  }finally{lock(false);}
}
document.addEventListener("paste",e=>{
  if($("preview-dialog").open||$("pdf-dialog").open||$("crop-dialog").open)return;
  const prefix=!$("admin-works").hidden?"work":!$("admin-notes").hidden?"note":null;
  if(!prefix)return;
  const blobs=imageFilesFromPaste(e.clipboardData);
  if(!blobs.length)return; // Keep ordinary text and URL pastes untouched.
  // In a text field, preserve a normal text paste when the clipboard also has text.
  const target=e.target;
  if(target?.closest?.("input:not([type=file]),textarea,[contenteditable=true]")&&Array.from(e.clipboardData.types||[]).includes("text/plain"))return;
  e.preventDefault();
  if(busy)return;
  const {files,warnings}=normalizeClipboardImages(blobs);
  if(!files.length){clipboardMessage(prefix,warnings);return;}
  void addFiles(prefix,files,warnings);
});
for(const prefix of ["work","note"]){
$(mediaId(prefix,"file-upload")).onchange=e=>{
  const files=Array.from(e.target.files||[]);e.target.value="";
  void addFiles(prefix,files);
};
$(mediaId(prefix,"paste-image")).onclick=()=>pasteFromButton(prefix);
$(mediaId(prefix,"add-url")).onclick=()=>{const kind=$(mediaId(prefix,"media-kind")).value,src=safe($(mediaId(prefix,"media-url")).value.trim());if(!src||(kind==="youtube"&&!youtubeId(src))){setMessage(prefix+"-message","有効なURLを入力してください。",true);return}mediaArray(prefix).push({kind,src,name:kind==="youtube"?"YouTube動画":src});$(mediaId(prefix,"media-url")).value="";renderMedia(prefix);setMessage(prefix+"-message","")};
}
// Local PDF conversion dialog. Converted images bypass normal 1200px photo compression.
let pdfPrefix="work",pdfSources=[],pdfOutputs=[],pdfURLs=[],pdfRunning=null;
function pdfInfo(text,error=false){$("pdf-status").textContent=text;$("pdf-status").classList.toggle("error",error);}
function clearPDFOutputs(){
  for(const url of pdfURLs)URL.revokeObjectURL(url);
  pdfURLs=[];pdfOutputs=[];$("pdf-output").replaceChildren();$("pdf-attach").disabled=true;
}
function pdfBudget(prefix){
  const list=mediaArray(prefix);
  return {maxCount:Math.max(0,MAX_UPLOAD_COUNT-list.filter(m=>m.file).length),maxBytes:Math.max(0,MAX_UPLOAD_TOTAL-list.reduce((sum,m)=>sum+(m.file?.size||0)+(m.posterFile?.size||0),0))};
}
function pdfMode(){return document.querySelector('#pdf-dialog input[name="pdf-mode"]:checked')?.value||"pages";}
function renderPDFSources(){
  const list=$("pdf-source-list");list.replaceChildren();
  pdfSources.forEach((file,i)=>{
    const row=make("div","pdf-source-item"),name=make("span","",file.name+"　"+formatBytes(file.size));row.append(name);
    for(const [label,offset,aria] of [["↑",-1,"上へ"],["↓",1,"下へ"],["×",0,"除外"]]){
      const b=make("button","smallbtn",label);b.type="button";b.setAttribute("aria-label",file.name+"を"+aria);
      b.disabled=!!pdfRunning||(offset!==0&&(i+offset<0||i+offset>=pdfSources.length));
      b.onclick=()=>{if(offset===0)pdfSources.splice(i,1);else [pdfSources[i],pdfSources[i+offset]]=[pdfSources[i+offset],pdfSources[i]];invalidatePDF();renderPDFSources();};
      row.append(b);
    }
    list.append(row);
  });
  $("pdf-generate").disabled=!!pdfRunning||!pdfSources.length;
}
function invalidatePDF(){clearPDFOutputs();$("pdf-column-field").hidden=pdfMode()!=="grid";pdfInfo("");}
function pdfControls(running){
  $("pdf-options").querySelectorAll("input,select,button").forEach(el=>el.disabled=running);
  $("pdf-generate").disabled=running||!pdfSources.length;
  $("pdf-attach").disabled=running||!pdfOutputs.length;
  $("pdf-close").textContent=running?"中止":"閉じる";
  if(!running)renderPDFSources();
}
function openPDF(prefix){
  if(busy||pdfRunning)return;
  pdfPrefix=prefix;pdfSources=[];clearPDFOutputs();$("pdf-files").value="";$("pdf-range").value="";$("pdf-quality").value="high";$("pdf-columns").value="2";$("pdf-original").checked=false;
  document.querySelector('#pdf-dialog input[name="pdf-mode"][value="pages"]').checked=true;
  invalidatePDF();renderPDFSources();$("pdf-dialog").showModal();
}
for(const prefix of ["work","note"])$(mediaId(prefix,"pdf-open")).onclick=()=>openPDF(prefix);
$("pdf-files").onchange=e=>{
  const files=Array.from(e.target.files||[]);e.target.value="";
  if(pdfRunning||!files.length)return;
  const combined=[...pdfSources,...files];
  if(combined.length>MAX_PDF_FILES||combined.some(f=>!f.size||!/\.pdf$/i.test(f.name))||combined.reduce((sum,f)=>sum+f.size,0)>MAX_PDF_INPUT){pdfInfo("PDFは8ファイル・合計40 MiBまでです。",true);return;}
  pdfSources=combined;invalidatePDF();renderPDFSources();
};
$("pdf-options").addEventListener("change",e=>{if(e.target.id!=="pdf-files"&&!pdfRunning)invalidatePDF();});
$("pdf-range").addEventListener("input",()=>{if(!pdfRunning)invalidatePDF();});
function showPDFOutputs(result){
  pdfOutputs=result.outputs;
  for(const item of pdfOutputs){
    const row=make("div","pdf-result"+(item.kind==="pdf"?" pdf-original":""));
    if(item.kind==="image"){
      const url=URL.createObjectURL(item.file);pdfURLs.push(url);
      const link=make("a");link.href=url;link.target="_blank";link.rel="noopener noreferrer";link.setAttribute("aria-label",item.file.name+"を原寸で確認");
      const im=make("img");im.src=url;im.alt=item.file.name;link.append(im);row.append(link);
    }
    row.append(make("b","",item.file.name),make("small","",item.kind==="image"?item.width+" × "+item.height+" px · "+formatBytes(item.file.size):"元PDF · "+formatBytes(item.file.size)));
    $("pdf-output").append(row);
  }
  const bytes=pdfOutputs.reduce((sum,x)=>sum+x.file.size,0);
  pdfInfo(result.selectedPages+"/"+result.totalPages+"ページから "+pdfOutputs.filter(x=>x.kind==="image").length+"枚作成 · 添付合計 "+formatBytes(bytes)+(result.warnings.length?"\n"+result.warnings.join("\n"):"")+"\n画像を押すと原寸で確認できます。");
}
$("pdf-generate").onclick=async()=>{
  if(pdfRunning||!pdfSources.length)return;
  clearPDFOutputs();const controller=new AbortController();pdfRunning=controller;pdfControls(true);pdfInfo("PDF変換の準備中…");
  try{
    const result=await convertPDFs(pdfSources,{mode:pdfMode(),quality:$("pdf-quality").value,columns:Number($("pdf-columns").value),range:$("pdf-range").value,keepOriginal:$("pdf-original").checked,...pdfBudget(pdfPrefix),signal:controller.signal,onProgress:message=>pdfInfo(message)});
    if(!controller.signal.aborted)showPDFOutputs(result);
  }catch(error){clearPDFOutputs();pdfInfo(controller.signal.aborted?"変換を中止しました。":error?.message||"PDFを変換できませんでした。",!controller.signal.aborted);}
  finally{pdfRunning=null;pdfControls(false);}
};
$("pdf-attach").onclick=()=>{
  if(pdfRunning||busy||!pdfOutputs.length)return;
  const {maxCount,maxBytes}=pdfBudget(pdfPrefix),bytes=pdfOutputs.reduce((sum,x)=>sum+x.file.size,0);
  if(pdfOutputs.length>maxCount||bytes>maxBytes||pdfOutputs.some(x=>!x.file.size||x.file.size>MAX_UPLOAD_FILE)){pdfInfo("添付の上限（1点8 MiB・合計20 MiB・新規12点）を超えています。",true);return;}
  const list=mediaArray(pdfPrefix);
  for(const item of pdfOutputs)list.push({kind:item.kind,name:item.file.name,src:URL.createObjectURL(item.file),local:true,file:item.file,originalSize:item.file.size,...(item.kind==="image"?{documentImage:true,cropSource:item.file}:{})});
  renderMedia(pdfPrefix);$(mediaId(pdfPrefix,"upload-status")).textContent=pdfOutputs.length+"点追加："+formatBytes(bytes)+"（PDFから変換）";
  setMessage(pdfPrefix+"-message","添付を追加しました。公開するまでは未公開です。");
  $("pdf-dialog").close();
};
function closePDF(){if(pdfRunning){pdfRunning.abort();pdfInfo("変換を中止しています…");return;}$("pdf-dialog").close();}
$("pdf-close").onclick=closePDF;
$("pdf-dialog").addEventListener("cancel",e=>{if(pdfRunning){e.preventDefault();closePDF();}});
$("pdf-dialog").addEventListener("close",()=>{clearPDFOutputs();pdfSources=[];renderPDFSources();$("pdf-files").value="";});
// Crop newly attached static images from their uncompressed local source.
let cropSession=null;
const cropSides=["left","top","right","bottom"];
function cropMessage(message,error=false){$("crop-status").textContent=message;$("crop-status").classList.toggle("error",error);}
function cropControls(ready,running=false){
  $("crop-close").disabled=running;
  for(const id of ["crop-reset","crop-zoom","crop-apply",...cropSides.map(s=>"crop-"+s)])$(id).disabled=!ready||running;
}
function layoutCrop(){
  const s=cropSession;if(!s?.ready)return;
  const viewport=$("crop-viewport"),stage=$("crop-stage"),w=Math.max(1,viewport.clientWidth-16),h=Math.max(1,Math.min(440,window.innerHeight*.45)-16);
  const scale=Math.min(1,w/s.width,s.zoom?Infinity:h/s.height);
  stage.style.width=Math.max(1,s.width*scale)+"px";stage.style.height=Math.max(1,s.height*scale)+"px";
  stage.classList.toggle("wide",s.zoom);
}
function showCrop(){
  const s=cropSession;if(!s?.ready)return;
  const r=s.rect,box=$("crop-box"),pct=(v,total)=>v/total*100+"%";
  box.style.left=pct(r.x,s.width);box.style.top=pct(r.y,s.height);box.style.width=pct(r.width,s.width);box.style.height=pct(r.height,s.height);
  const margins=cropMargins(r,s.width,s.height);
  for(const side of cropSides){const el=$("crop-"+side);el.value=margins[side];el.max=(side==="left"||side==="right"?s.width:s.height)-1;}
  $("crop-dimensions").textContent=r.width+" × "+r.height+" px";
}
async function openCrop(prefix,item){
  if(busy||cropSession||!item.file||item.kind!=="image")return;
  const source=item.cropSource||item.file;
  const s={prefix,item,source,base:item.cropBaseFile||item.file,ready:false,running:false,zoom:false,url:null};
  cropSession=s;$("crop-stage").hidden=true;$("crop-viewport").scrollTop=0;$("crop-dimensions").textContent="";
  $("crop-zoom").textContent="幅に合わせる";$("crop-zoom").setAttribute("aria-pressed","false");
  cropControls(false);cropMessage("画像を読み込み中…");$("crop-dialog").showModal();
  try{
    if(await isAnimatedRaster(source))throw Error("アニメーション画像は動きを残すため、トリミングできません。");
    if(cropSession!==s)return;
    s.url=URL.createObjectURL(source);
    const img=$("crop-image");
    await new Promise((resolve,reject)=>{img.onload=resolve;img.onerror=()=>reject(Error("画像を読み込めません。"));img.src=s.url;});
    if(cropSession!==s)return;
    s.width=img.naturalWidth;s.height=img.naturalHeight;
    s.rect=item.cropRect?normalizeCrop(item.cropRect,s.width,s.height):fullCrop(s.width,s.height);
    s.ready=true;$("crop-stage").hidden=false;layoutCrop();showCrop();cropControls(true);cropMessage("切り抜く範囲を選んでください。");
  }catch(error){if(cropSession===s){cropMessage(error.message||"画像を読み込めませんでした。",true);cropControls(false);}}
}
$("crop-close").onclick=()=>{if(!cropSession?.running)$("crop-dialog").close();};
$("crop-dialog").addEventListener("cancel",e=>{if(cropSession?.running)e.preventDefault();});
$("crop-dialog").addEventListener("close",()=>{
  const s=cropSession;cropSession=null;
  const img=$("crop-image");img.onload=null;img.onerror=null;img.removeAttribute("src");if(s?.url)URL.revokeObjectURL(s.url);
  $("crop-stage").hidden=true;
});
$("crop-reset").onclick=()=>{const s=cropSession;if(s?.ready&&!s.running){s.rect=fullCrop(s.width,s.height);showCrop();cropMessage("元の範囲に戻しました。");}};
$("crop-zoom").onclick=()=>{const s=cropSession;if(!s?.ready||s.running)return;s.zoom=!s.zoom;$("crop-zoom").textContent=s.zoom?"全体を表示":"幅に合わせる";$("crop-zoom").setAttribute("aria-pressed",String(s.zoom));layoutCrop();$("crop-viewport").scrollTop=0;};
window.addEventListener("resize",layoutCrop);
for(const side of cropSides)$("crop-"+side).addEventListener("change",()=>{
  const s=cropSession;if(!s?.ready||s.running)return;
  const m=cropMargins(s.rect,s.width,s.height),opposite={left:"right",right:"left",top:"bottom",bottom:"top"}[side],total=side==="left"||side==="right"?s.width:s.height;
  m[side]=Math.max(0,Math.min(total-m[opposite]-1,Math.round(Number($("crop-"+side).value)||0)));s.rect=cropFromMargins(m,s.width,s.height);showCrop();
});
const cropStage=$("crop-stage");
function stagePoint(e,s){const b=cropStage.getBoundingClientRect();return {x:Math.max(0,Math.min(s.width,(e.clientX-b.left)/b.width*s.width)),y:Math.max(0,Math.min(s.height,(e.clientY-b.top)/b.height*s.height))};}
cropStage.addEventListener("pointerdown",e=>{
  const s=cropSession;if(!s?.ready||s.running||s.drag||e.button!==0)return;
  const handle=e.target.closest("[data-handle]")?.dataset.handle;
  // Wide preview can be swiped to scroll; handles still resize via touch.
  if(s.zoom&&e.pointerType==="touch"&&!handle)return;
  e.preventDefault();const start=stagePoint(e,s),action=handle||(e.target.closest("#crop-box")?"move":"select");
  s.drag={id:e.pointerId,start,action,old:{...s.rect},changed:false};
  cropStage.setPointerCapture(e.pointerId);
});
cropStage.addEventListener("pointermove",e=>{
  const s=cropSession,d=s?.drag;if(!d||d.id!==e.pointerId)return;
  const point=stagePoint(e,s),dx=point.x-d.start.x,dy=point.y-d.start.y;
  if(Math.abs(dx)+Math.abs(dy)<1&&!d.changed)return;
  d.changed=true;s.rect=d.action==="select"?cropFromPoints(d.start,point,s.width,s.height):dragCrop(d.old,d.action,dx,dy,s.width,s.height);showCrop();
});
function endCropDrag(e,cancel=false){const s=cropSession,d=s?.drag;if(!d||d.id!==e.pointerId)return;if(cancel){s.rect=d.old;showCrop();}s.drag=null;if(cropStage.hasPointerCapture(e.pointerId))cropStage.releasePointerCapture(e.pointerId);}
cropStage.addEventListener("pointerup",e=>endCropDrag(e));
cropStage.addEventListener("pointercancel",e=>endCropDrag(e,true));
cropStage.addEventListener("lostpointercapture",e=>endCropDrag(e));
$("crop-apply").onclick=async()=>{
  const s=cropSession;if(!s?.ready||s.running||busy)return;
  const list=mediaArray(s.prefix);if(!list.includes(s.item))return;
  const r=normalizeCrop(s.rect,s.width,s.height),full=r.x===0&&r.y===0&&r.width===s.width&&r.height===s.height;
  const bytes=list.reduce((sum,m)=>sum+(m===s.item?0:m.file?.size||0)+(m.posterFile?.size||0),0),budget=Math.min(MAX_UPLOAD_FILE,MAX_UPLOAD_TOTAL-bytes);
  s.running=true;cropControls(true,true);cropMessage("画像を作成中…");
  try{
    const result=full?{file:s.base}:await renderCrop($("crop-image"),r,s.source,{budget,documentImage:!!s.item.documentImage});
    if(result.file.size>budget)throw Error("添付の容量上限を超えています。他の添付を減らしてください。");
    if(cropSession!==s||!list.includes(s.item))return;
    const next=URL.createObjectURL(result.file);URL.revokeObjectURL(s.item.src);
    Object.assign(s.item,{src:next,file:result.file,name:result.file.name,cropSource:s.source,cropBaseFile:s.base});
    if(full)delete s.item.cropRect;else s.item.cropRect=r;
    renderMedia(s.prefix);setMessage(s.prefix+"-message",full?"元の画像に戻しました。":"画像を切り抜きました。公開するまでは未公開です。");
    $("crop-dialog").close();
  }catch(error){cropMessage(error.message||"切り抜きに失敗しました。",true);}
  finally{s.running=false;if(cropSession===s)cropControls(true);}
};
$("work-form").onsubmit=e=>{e.preventDefault();if(!checkWorkDate())return;const w=collectWork();if(w.title&&confirm("この作品と添付ファイルを公開しますか？"))send("works","upsert",w);};
$("delete-work").onclick=()=>{if(editingWork&&confirm("作品を公開サイトから削除しますか？ 過去のGitHub履歴は残ります。"))send("works","delete",{id:editingWork});};
function listNotes(){const q=$("note-search").value.toLowerCase();const rows=state.notes.filter(n=>(n.year+" "+n.date+" "+n.title+" "+n.text+" "+n.tags.join(" ")).toLowerCase().includes(q));$("note-list").replaceChildren();$("note-count").textContent=rows.length+"件";for(const n of rows){const b=make("button","list-btn"+(editingNote===n.id?" selected":""));b.type="button";if(n.media?.length)b.append(thumbnail(cover(n.media)));const c=make("div","list-copy");c.append(make("p","list-title",n.title||n.text.slice(0,32)||"添付メディア"),make("p","list-meta",n.year+"のかべ　"+n.date));b.append(c);b.onclick=()=>selectNote(n.id);$("note-list").append(b)}if(!rows.length)$("note-list").append(make("p","empty","まだ、ふせんはありません。"))}
function selectNote(id){const n=state.notes.find(x=>x.id===id);editingNote=n?.id||null;$("note-heading").textContent=n?"ふせんを編集":"ふせんを追加";$("note-year").value=n?.year||Number(new Date().toLocaleDateString("sv-SE",{timeZone:"Asia/Tokyo"}).slice(0,4));$("note-date").value=n?.date||new Date().toLocaleDateString("sv-SE",{timeZone:"Asia/Tokyo"});$("note-title").value=n?.title||"";$("note-text").value=n?.text||"";$("note-tags").value=n?.tags.join("、")||"";noteMedia.forEach(release);noteMedia=(n?.media||[]).map(x=>({...x}));$("note-media-url").value="";$("note-upload-status").textContent="";renderMedia("note");$("delete-note").hidden=!n;listNotes();setMessage("note-message","")}
function collectNote(){return {id:editingNote||uid(),year:Number($("note-year").value),date:$("note-date").value,title:$("note-title").value.trim(),text:$("note-text").value.trim(),tags:tags($("note-tags").value),media:noteMedia.map(m=>({...m}))}}
$("new-note").onclick=()=>selectNote(null);$("note-search").oninput=listNotes;
$("note-date").onchange=()=>{if($("note-date").value)$("note-year").value=$("note-date").value.slice(0,4)};
$("note-form").onsubmit=e=>{e.preventDefault();const n=collectNote();if(!n.text&&!n.media.length){setMessage("note-message","本文または写真・動画・音声を追加してください。",true);return;}if(confirm("このふせんを公開しますか？"))send("notes","upsert",n);};
$("delete-note").onclick=()=>{if(editingNote&&confirm("ふせんを公開サイトから削除しますか？ 過去のGitHub履歴は残ります。"))send("notes","delete",{id:editingNote});};
function previewMedia(m,root){if(m.kind==="image"){const im=make("img");im.src=displayURL(m.src);im.alt=m.name||"作品画像";root.append(im)}else if(m.kind==="youtube"){let i=youtubeId(m.src);if(i){const a=make("a");a.href=displayURL(m.src)||"#";a.target="_blank";a.rel="noopener noreferrer";const im=make("img");im.src="https://i.ytimg.com/vi/"+i+"/hqdefault.jpg";im.alt="YouTube動画のサムネイル";a.append(im,make("span","","YouTubeで見る ↗"));root.append(a)}}else if(m.kind==="audio"||m.kind==="video"){const p=make(m.kind);p.src=displayURL(m.src);p.controls=true;p.preload="none";if(m.kind==="video"){p.playsInline=true;if(m.poster)p.poster=displayURL(m.poster);}p.style.width="100%";root.append(p)}else{const a=make("a","",m.name||m.kind);a.href=displayURL(m.src)||"#";if(m.local)a.download=m.name;else{a.target="_blank";a.rel="noopener noreferrer"}root.append(a)}}
function openPreview(item,isNote){const root=$("preview-body");root.replaceChildren();const card=make("div",isNote?"preview-card preview-note":"preview-card");if(isNote)card.append(make("p","hint",item.year+"のかべ　"+item.date));if(item.title)card.append(make("h1","",item.title));if(!isNote&&item.subtitle)card.append(make("p","preview-subtitle",item.subtitle));if(!isNote&&item.date)card.append(make("p","hint",formatWorkDate(item.date)));if(item.media?.length){const m=make("div","preview-media");item.media.forEach(x=>previewMedia(x,m));card.append(m)}if(item.text)card.append(make("p","",item.text));const t=make("div","tagcloud");item.tags.forEach(x=>t.append(make("span","tag","#"+x)));card.append(t);root.append(card);$("preview-dialog").showModal()}
$("work-preview").onclick=()=>{if(checkWorkDate())openPreview(collectWork(),false)};$("note-preview").onclick=()=>openPreview(collectNote(),true);$("close-preview").onclick=()=>$("preview-dialog").close();
$("preview-dialog").addEventListener("close",()=>$("preview-body").replaceChildren());
const defaultProfileHashtags=["離島・へき地教育","異年齢教育","世界の小さな学校"];
const profileDefault={name:"取口七晴",email:"nanoha@toriguchi.com",headline:"ことばと音と、教育と。",bio:"離島教育と小さな学校の可能性を探しています。\n同時に、音楽と短歌もつくっています。\nジャンルが違えど、人の光を扱いたい。",stays:[]};
let stays=[];
function readProfileHashtags(value){
  return [...new Set(value.split(/\r?\n/).map(t=>t.trim().replace(/^[#＃]+\s*/u,"").trim()).filter(Boolean))];
}
function checkProfileHashtags(){
  const input=$("profile-hashtags"),values=readProfileHashtags(input.value);
  const valid=values.length<=30&&values.every(t=>t.length<=60&&!/[\u0000-\u001f\u007f]/u.test(t));
  input.setCustomValidity(valid?"":"ハッシュタグは30件まで、1件60文字以内で入力してください。");
  return valid;
}
$("profile-hashtags").addEventListener("input",checkProfileHashtags);
function selectProfile(){
  const p=state.profile||profileDefault;
  for(const key of ["name","email","headline","bio"])$("profile-"+key).value=p[key]||"";
  $("profile-hashtags").value=(Array.isArray(p.hashtags)?p.hashtags:defaultProfileHashtags).join("\n");
  checkProfileHashtags();
  stays=(p.stays||[]).map(x=>({...x}));renderStays();setMessage("profile-message","");
}
function renderStays(){
  const root=$("stay-list");root.replaceChildren();
  if(!stays.length)root.append(make("p","empty","滞在地はまだありません。"));
  stays.forEach((stay,i)=>{
    const row=make("div","stay-row"),header=make("div","stay-header"),controls=make("div","stay-controls");
    header.append(make("strong","",i===0?"現在地（先頭）":"過去の滞在地 "+i));
    for(const [label,delta,aria] of [["↑",-1,"上に移動"],["↓",1,"下に移動"],["削除",0,"削除"]]){
      const b=make("button",delta?"light":"danger",label);b.type="button";b.setAttribute("aria-label",aria+"：滞在地 "+(i+1));b.disabled=delta!==0&&(i+delta<0||i+delta>=stays.length);
      b.onclick=()=>{if(delta===0){if(!confirm("この滞在地を一覧から外しますか？ 公開するまでは反映されません。"))return;stays.splice(i,1);}else [stays[i],stays[i+delta]]=[stays[i+delta],stays[i]];renderStays();};controls.append(b);
    }
    header.append(controls);row.append(header);
    const fields=make("div","stay-fields");
    for(const [key,label,max,required,placeholder] of [["date","開始年月",7,true,"2026-09"],["place","場所",120,true,"長野県 北相木村"],["activity","活動・所属",250,false,"山村留学施設\n風越学園"]]){
      const field=make("div","field"),input=make(key==="activity"?"textarea":"input"),l=make("label","",label);
      input.id="stay-"+i+"-"+key;l.htmlFor=input.id;input.value=stay[key]||"";input.required=required;input.maxLength=max;input.placeholder=placeholder;
      if(key==="activity")input.rows=3;
      if(key==="date"){input.pattern="[0-9]{4}-(0[1-9]|1[0-2])";input.title="YYYY-MM（例：2026-09）";input.setAttribute("aria-label","開始年月（YYYY-MM）");}
      input.addEventListener("input",()=>{stay[key]=input.value;});field.append(l,input);fields.append(field);
    }
    row.append(fields);root.append(row);
  });
}
function addStay(current){
  if(stays.length>=100){setMessage("profile-message","滞在履歴は100件までです。",true);return;}
  const stay={date:current?new Date().toLocaleDateString("sv-SE",{timeZone:"Asia/Tokyo"}).slice(0,7):"",place:"",activity:""};
  if(current)stays.unshift(stay);else stays.push(stay);renderStays();$("stay-"+(current?0:stays.length-1)+"-place").focus();
}
function collectProfile(){return {id:"profile",name:$("profile-name").value.trim(),email:$("profile-email").value.trim(),headline:$("profile-headline").value.trim(),bio:$("profile-bio").value.trim(),hashtags:readProfileHashtags($("profile-hashtags").value),stays:stays.map(s=>({date:s.date.trim(),place:s.place.trim(),activity:s.activity.trim()}))};}
$("new-current").onclick=()=>addStay(true);$("new-stay").onclick=()=>addStay(false);
$("profile-reset").onclick=()=>{if(confirm("未公開の編集内容を破棄しますか？"))selectProfile();};
$("profile-form").onsubmit=e=>{e.preventDefault();if(!checkProfileHashtags()||!$("profile-form").reportValidity()){$("profile-form").reportValidity();return;}if(confirm("プロフィールと滞在履歴を公開しますか？"))send("profile","upsert",collectProfile());};
$("profile-preview").onclick=()=>{
  if(!checkProfileHashtags()||!$("profile-form").reportValidity()){$("profile-form").reportValidity();return;}
  const p=collectProfile(),root=$("preview-body"),card=make("div","profile-preview"),heading=make("div","preview-profile-heading");
  heading.append(make("h2","",p.name));if(p.email)heading.append(make("p","preview-profile-email",p.email));card.append(heading);
  if(p.hashtags.length){const tags=make("div","preview-profile-tags");for(const tag of p.hashtags)tags.append(make("span","","#"+tag));card.append(tags);}
  card.append(make("h3","preview-profile-core",p.headline),make("p","preview-profile-bio",p.bio));
  if(p.stays.length){card.append(make("strong","","Now I’m in…"));const current=make("div","preview-stay");current.append(make("small","",p.stays[0].date.replace("-","/")+" -"),make("p","",p.stays[0].place),make("p","",p.stays[0].activity));card.append(current);if(p.stays.length>1){const d=make("details"),summary=make("summary","","これまでの滞在地");d.append(summary);for(const stay of p.stays.slice(1)){const r=make("div","preview-stay");r.append(make("small","",stay.date.replace("-","/")+" -"),make("p","",stay.place),make("p","",stay.activity));d.append(r);}card.append(d);}}
  root.replaceChildren(card);$("preview-dialog").showModal();
};
const defaultRuskLines=["必要のないものこそ必要。このボタンみたいな。","寄り道こそ、散歩の本体かも。","どうも、ラスクです。"];
let ruskDraft=[],draggedRusk=null;
function currentRuskLines(){
  const lines=state.ruskLines;
  return Array.isArray(lines)&&lines.length&&lines.every(line=>typeof line==="string")?lines:defaultRuskLines;
}
function selectRusk(){
  draggedRusk=null;
  ruskDraft=currentRuskLines().map(text=>({id:uid(),text}));
  renderRusk();
  setMessage("rusk-message","");
}
function moveRusk(from,to,focusId,focusControl){
  if(busy||from<0||to<0||from>=ruskDraft.length||to>=ruskDraft.length||from===to)return;
  const [entry]=ruskDraft.splice(from,1);
  ruskDraft.splice(to,0,entry);
  setMessage("rusk-message","");
  renderRusk(focusId||entry.id,focusControl||"input");
}
function renderRusk(focusId,focusControl){
  const root=$("rusk-list");
  root.replaceChildren();
  $("rusk-count").textContent=ruskDraft.length+"件";
  $("rusk-add").disabled=ruskDraft.length>=100;
  let target=null;
  ruskDraft.forEach((entry,i)=>{
    const row=make("div","rusk-row"),handle=make("span","rusk-drag","⠿");
    handle.draggable=true;
    handle.setAttribute("aria-hidden","true");
    const field=make("div","field rusk-field"),label=make("label","",i===0?"1. 最初のセリフ":(i+1)+". セリフ");
    const input=make("textarea");input.rows=3;input.id="rusk-line-"+entry.id;label.htmlFor=input.id;
    input.required=true;input.maxLength=100;input.value=entry.text;input.placeholder="ラスクのひとこと";
    input.addEventListener("input",()=>{entry.text=input.value;input.setCustomValidity(input.value.trim()?"":"セリフを入力してください。");setMessage("rusk-message","");});
    input.setCustomValidity(input.value.trim()?"":"セリフを入力してください。");
    field.append(label,input);
    const controls=make("div","rusk-controls");
    if(entry.id===focusId)target=input;
    for(const [key,delta,caption,aria] of [["up",-1,"↑","上へ移動"],["down",1,"↓","下へ移動"],["delete",0,"削除","削除"]]){
      const b=make("button",delta?"light":"danger",caption);b.type="button";
      b.setAttribute("aria-label",(i+1)+"番目のセリフを"+aria);
      b.disabled=delta?i+delta<0||i+delta>=ruskDraft.length:ruskDraft.length<=1;
      b.onclick=()=>{
        if(busy)return;
        if(delta){moveRusk(i,i+delta,entry.id,key);return;}
        if(ruskDraft.length<=1)return;
        ruskDraft.splice(i,1);setMessage("rusk-message","");renderRusk(ruskDraft[Math.min(i,ruskDraft.length-1)].id,"input");
      };
      controls.append(b);
      if(entry.id===focusId&&focusControl===key&&!b.disabled)target=b;
    }
    handle.addEventListener("dragstart",e=>{
      if(busy||!e.dataTransfer){e.preventDefault();return;}
      draggedRusk=entry.id;e.dataTransfer.effectAllowed="move";e.dataTransfer.setData("text/plain",entry.id);row.classList.add("dragging");
    });
    row.addEventListener("dragover",e=>{if(draggedRusk&&draggedRusk!==entry.id&&!busy){e.preventDefault();e.dataTransfer.dropEffect="move";row.classList.add("drag-over");}});
    row.addEventListener("dragleave",()=>row.classList.remove("drag-over"));
    row.addEventListener("drop",e=>{
      if(!draggedRusk)return;
      e.preventDefault();const movedId=draggedRusk,from=ruskDraft.findIndex(x=>x.id===movedId);draggedRusk=null;
      root.querySelectorAll(".drag-over,.dragging").forEach(el=>el.classList.remove("drag-over","dragging"));moveRusk(from,i,movedId,"input");
    });
    handle.addEventListener("dragend",()=>{draggedRusk=null;root.querySelectorAll(".drag-over,.dragging").forEach(el=>el.classList.remove("drag-over","dragging"));});
    row.append(handle,field,controls);root.append(row);
  });
  target?.focus();
}
$("rusk-add").onclick=()=>{if(busy||ruskDraft.length>=100)return;const entry={id:uid(),text:""};ruskDraft.push(entry);setMessage("rusk-message","");renderRusk(entry.id,"input");};
$("rusk-reset").onclick=()=>{if(!busy&&confirm("未公開のセリフ編集を破棄しますか？"))selectRusk();};
$("rusk-form").onsubmit=e=>{
  e.preventDefault();
  if(busy||!revision||conflicted||!$("rusk-form").reportValidity())return;
  if(!confirm("ラスクのセリフと表示順を公開しますか？"))return;
  send("ruskLines","upsert",{id:"ruskLines",lines:ruskDraft.map(entry=>entry.text.trim())});
};
function tab(type){for(const key of ["works","notes","profile","rusk"]){$(key+"-tab").setAttribute("aria-selected",String(key===type));$("admin-"+key).hidden=key!==type;}}
for(const key of ["works","notes","profile","rusk"])$(key+"-tab").onclick=()=>tab(key);
function displayURL(src){if(typeof src!=="string")return "";if(src.startsWith("blob:"))return src;if(/^\/(assets|media)\//.test(src))return "https://nanoha.me"+src;return safe(src)||"";}
function lock(on){busy=on;document.querySelectorAll(".workspace").forEach(el=>el.inert=on);document.querySelectorAll("#work-form button[type=submit],#note-form button[type=submit],#profile-form button[type=submit],#rusk-form button[type=submit],#delete-work,#delete-note").forEach(b=>b.disabled=on||!revision||conflicted);}
async function refreshStorage(){try{const r=await fetch("/api/storage",{cache:"no-store"});if(!r.ok)throw Error();const d=await r.json();r2Ready=d.enabled;$("storage-status").textContent=d.enabled?"R2 動画・音声："+(d.used/1e9).toFixed(3)+" / 9 GB"+(d.used>=d.limit?"｜上限到達・新規投稿停止":d.used>=d.warning?"｜7 GBを超えました。残り容量に注意":"｜無料枠内を目標に運用"):"R2未接続：写真・文章とリンクは投稿できます。動画・音声ファイルは接続後に追加できます。";}catch{r2Ready=false;$("storage-status").textContent="R2容量を確認できないため、動画・音声ファイルの追加を停止しています。";}}
async function load(){lock(true);try{const r=await fetch("/api/content",{cache:"no-store"});const d=await r.json();if(!r.ok)throw Error(d.error||"取得に失敗しました");state=d.data;revision=d.revision;conflicted=false;selectWork(null);selectNote(null);selectProfile();selectRusk();$("connection").textContent="GitHub接続済み";await refreshStorage();}catch(e){$("connection").textContent=e.message;setMessage("work-message",e.message,true);setMessage("note-message",e.message,true);setMessage("profile-message",e.message,true);setMessage("rusk-message",e.message,true);}finally{lock(false)}}
async function send(type,action,item){if(busy||!revision||conflicted)return;const prefix=type==="works"?"work":type==="profile"?"profile":type==="ruskLines"?"rusk":"note";lock(true);setMessage(prefix+"-message","GitHubに保存中…");
  const form=new FormData();const copy={...item};if(["works","notes"].includes(type)&&action!=="delete")copy.media=item.media.map((m,i)=>{if(m.file){const upload="file"+i;form.append(upload,m.file,m.file.name||m.name);const result={kind:m.kind,name:m.name,upload};if(m.posterFile){result.posterUpload="poster"+i;form.append(result.posterUpload,m.posterFile,"poster.jpg");}return result;}return {kind:m.kind,name:m.name,src:m.src,...(m.poster?{poster:m.poster}:{})};});form.append("payload",JSON.stringify({revision,type,action,id:item.id,item:copy}));
  try{const r=await fetch("/api/content",{method:"POST",headers:{"X-Tori-Admin":"1"},body:form});const d=await r.json();if(!r.ok){if(r.status===409)conflicted=true;throw Error(d.error||"保存に失敗しました");}state=d.data;revision=d.revision;listWorks();listNotes();if(type==="works")selectWork(action==="delete"?null:item.id);else if(type==="notes")selectNote(action==="delete"?null:item.id);else if(type==="profile")selectProfile();else if(type==="ruskLines")selectRusk();await refreshStorage();setMessage(prefix+"-message","GitHubに保存しました。Cloudflareの公開反映まで少しお待ちください。");}catch(e){setMessage(prefix+"-message",e.message,true);}finally{lock(false)}
}
// Private drafts use this browser's IndexedDB, never GitHub. One draft per content type.
function db(){return new Promise((resolve,reject)=>{const r=indexedDB.open("tori-no-su-drafts",1);r.onupgradeneeded=()=>r.result.createObjectStore("drafts");r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);})}
async function draft(type,save){const prefix=type==="works"?"work":"note";try{const d=await db();if(save){const item=type==="works"?collectWork():collectNote();await new Promise((resolve,reject)=>{const tx=d.transaction("drafts","readwrite");tx.objectStore("drafts").put({item,revision,editing:type==="works"?editingWork:editingNote},type);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);});setMessage(prefix+"-message","この端末に下書きを保存しました（未公開）。");}else{const saved=await new Promise((resolve,reject)=>{const r=d.transaction("drafts").objectStore("drafts").get(type);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});if(!saved){setMessage(prefix+"-message","下書きはありません。");return;}const item=saved.item;if(saved.editing&&saved.revision!==revision&&!confirm("保存した時点から公開データが変わっています。下書きを開きますか？ 上書き前に内容を確認してください。"))return;if(type==="works"){selectWork(saved.editing);$("work-title").value=item.title;$("work-subtitle").value=item.subtitle??$("work-subtitle").value;setWorkDate(item.date);$("work-description").value=item.text;$("work-tags").value=item.tags.join("、");media=restoreMedia(item.media);renderMedia();}else{selectNote(saved.editing);$("note-title").value=item.title;$("note-text").value=item.text;$("note-tags").value=item.tags.join("、");$("note-year").value=item.year;$("note-date").value=item.date;noteMedia=restoreMedia(item.media);renderMedia("note");}setMessage(prefix+"-message","下書きを開きました。");}d.close();}catch(e){setMessage(prefix+"-message","下書きを操作できませんでした。ブラウザの保存設定を確認してください。",true);}}
$("work-draft").onclick=()=>{if(checkWorkDate())draft("works",true)};$("work-restore").onclick=()=>draft("works",false);
$("note-draft").onclick=()=>draft("notes",true);$("note-restore").onclick=()=>draft("notes",false);
selectWork(null);selectNote(null);selectProfile();selectRusk();load();
})();





