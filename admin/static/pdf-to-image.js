// PDF rendering is local to the browser. No PDF or image is sent to a conversion API.
export const MAX_PDF_INPUT=40*1024*1024, MAX_PDF_FILES=8, MAX_PDF_PAGES=60;
export const MAX_PDF_OUTPUT=8*1024*1024;
export const QUALITIES={
  light:{edge:1500,width:1100,label:"軽量"},
  high:{edge:2400,width:1800,label:"高画質"},
  ultra:{edge:3200,width:2400,label:"最高画質"}
};
const MAX_EDGE=16000,MAX_PIXELS=12_000_000;
const abort=signal=>{if(signal?.aborted)throw new DOMException("変換を中止しました。","AbortError")};
const limitScale=(w,h)=>Math.min(1,MAX_EDGE/w,MAX_EDGE/h,Math.sqrt(MAX_PIXELS/(w*h)));
const positive=n=>Math.max(1,Math.floor(n));

export function parsePageRange(value,total){
  if(!Number.isInteger(total)||total<1)throw Error("PDFにページがありません。");
  const raw=String(value||"").normalize("NFKC").trim();
  if(!raw){if(total>MAX_PDF_PAGES)throw Error("一度に変換できるのは60ページまでです。ページ範囲を指定してください。");return Array.from({length:total},(_,i)=>i);}
  const pages=new Set();
  for(const token of raw.replace(/[，、]/g,",").replace(/[–—〜～]/g,"-").split(",")){
    const match=token.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/);
    if(!match)throw Error("ページ範囲は 1,3-5 のように入力してください。");
    const first=Number(match[1]),last=Number(match[2]||match[1]);
    if(first<1||last<first||last>total)throw Error("ページ範囲は1〜"+total+"の間で指定してください。");
    if(last-first+1>MAX_PDF_PAGES)throw Error("一度に変換できるのは60ページまでです。");
    for(let p=first;p<=last;p++){pages.add(p-1);if(pages.size>MAX_PDF_PAGES)throw Error("一度に変換できるのは60ページまでです。");}
  }
  return [...pages].sort((a,b)=>a-b);
}

// Return page placements with no cropping and bounded pixel dimensions.
// Page sizes are PDF viewport dimensions, after PDF rotation.
export function planPDFLayout(sizes,mode,quality="high",columns=2){
  const q=QUALITIES[quality];
  if(!q||!["pages","vertical","grid"].includes(mode)||!sizes.length||sizes.some(p=>!Number.isFinite(p.width)||!Number.isFinite(p.height)||p.width<=0||p.height<=0))throw Error("PDF画像のサイズを確認できません。");
  if(mode==="pages")return sizes.map((p,i)=>{
    let scale=q.edge/Math.max(p.width,p.height);
    const cap=limitScale(p.width*scale,p.height*scale);scale*=cap;
    const width=positive(p.width*scale),height=positive(p.height*scale);
    return {width,height,reduced:cap<.999,placements:[{index:i,x:0,y:0,width,height}]};
  });
  const count=mode==="vertical"?1:Math.min(sizes.length,Math.max(2,Math.min(4,Math.trunc(Number(columns)||2))));
  const cell=q.width,gap=mode==="vertical"?Math.round(cell*.012):Math.round(cell*.018);
  let y=0;const placements=[];
  for(let i=0;i<sizes.length;i+=count){
    const group=sizes.slice(i,i+count);
    const heights=group.map(p=>cell*p.height/p.width);
    const rowHeight=Math.max(...heights);
    for(let j=0;j<group.length;j++)placements.push({index:i+j,x:j*(cell+gap),y,width:cell,height:heights[j]});
    y+=rowHeight+(i+count<sizes.length?gap:0);
  }
  const w=count*cell+(count-1)*gap,h=y,scale=limitScale(w,h);
  const width=positive(w*scale),height=positive(h*scale);
  return [{width,height,reduced:scale<.999,placements:placements.map(p=>{
    const x=Math.floor(p.x*scale),y=Math.floor(p.y*scale);
    return {index:p.index,x,y,width:Math.min(width-x,positive(p.width*scale)),height:Math.min(height-y,positive(p.height*scale))};
  })}];
}

const browserCanvas=(width,height)=>{const c=document.createElement("canvas");c.width=width;c.height=height;return c};
const browserBlob=(canvas,type,quality)=>new Promise(resolve=>canvas.toBlob(resolve,type,quality));
function release(canvas){if(canvas){canvas.width=1;canvas.height=1;}}
function ctx(canvas){const c=canvas.getContext("2d",{alpha:false});if(!c)throw Error("この端末では画像変換ができません。");return c;}
function fill(canvas,color="#fff"){const c=ctx(canvas);c.fillStyle=color;c.fillRect(0,0,canvas.width,canvas.height);return c;}
const extension=type=>type==="image/webp"?"webp":type==="image/jpeg"?"jpg":"png";

// Keep PNG lossless when reasonably compact. Otherwise use the highest-quality
// supported WebP/JPEG that fits, reducing resolution only as a last resort.
export async function encodePDFImage(original,budget,{createCanvas=browserCanvas,toBlob=browserBlob,signal,softLimit=2_000_000}={}){
  if(!Number.isFinite(budget)||budget<1024)throw Error("添付できる残り容量が足りません。");
  let candidate=original,temporary=null;
  try{
    for(const ratio of [1,.85,.7,.55,.4,.3]){
      abort(signal);
      if(ratio!==1){
        release(temporary);
        temporary=createCanvas(positive(original.width*ratio),positive(original.height*ratio));
        const resized=fill(temporary);resized.imageSmoothingEnabled=true;resized.imageSmoothingQuality="high";
        resized.drawImage(original,0,0,temporary.width,temporary.height);candidate=temporary;
      }
      const png=await toBlob(candidate,"image/png");abort(signal);
      if(png?.size&&png.type==="image/png"&&png.size<=Math.min(budget,softLimit))return {blob:png,width:candidate.width,height:candidate.height,reduced:ratio!==1};
      // Try WebP first with full quality, then JPEG on browsers without WebP encoding.
      let type="image/webp";
      for(const quality of [.96,.92,.86,.78,.68]){
        abort(signal);
        let blob=await toBlob(candidate,type,quality);
        if(type==="image/webp"&&blob?.type!=="image/webp"){type="image/jpeg";blob=await toBlob(candidate,type,quality);}
        abort(signal);
        if(png?.type==="image/png"&&png.size&&png.size<=budget&&(!blob?.size||png.size<=blob.size||blob.size>budget))return {blob:png,width:candidate.width,height:candidate.height,reduced:ratio!==1};
        if(blob?.type===type&&blob.size&&blob.size<=budget)return {blob,width:candidate.width,height:candidate.height,reduced:ratio!==1};
      }
      if(png?.type==="image/png"&&png.size&&png.size<=budget)return {blob:png,width:candidate.width,height:candidate.height,reduced:ratio!==1};
    }
    throw Error("画像を容量上限内に収められませんでした。ページ数を減らしてください。");
  }finally{release(temporary);}
}

let libraryPromise;
async function browserPDFLibrary(){
  if(!libraryPromise)libraryPromise=import("./vendor/pdfjs/pdf.min.mjs").catch(e=>{libraryPromise=null;throw e;});
  try{
    const lib=await libraryPromise;
    lib.GlobalWorkerOptions.workerSrc=new URL("./vendor/pdfjs/pdf.worker.min.mjs",import.meta.url).href;
    return lib;
  }catch{throw Error("PDF変換ライブラリを読み込めませんでした。ページを再読み込みしてください。");}
}
const resourceBase=()=>new URL("./vendor/pdfjs/",import.meta.url).href;
const stem=name=>String(name||"PDF").replace(/\.pdf$/i,"").slice(0,100)||"PDF";

export async function convertPDFs(files,{mode="pages",quality="high",columns=2,range="",keepOriginal=false,maxCount=12,maxBytes=20*1024*1024,signal,onProgress=()=>{}}={},deps={}){
  if(!files.length||files.length>MAX_PDF_FILES)throw Error("PDFは一度に8ファイルまでです。");
  if(files.some(f=>!f.size||!/\.pdf$/i.test(f.name)||f.size>MAX_PDF_INPUT)||files.reduce((sum,f)=>sum+f.size,0)>MAX_PDF_INPUT)throw Error("PDFは合計40 MiBまでです。");
  if(keepOriginal&&files.some(f=>f.size>MAX_PDF_OUTPUT))throw Error("元PDFの添付は1点8 MiBまでです。「元のPDFも添付」のチェックを外すか、PDFを小さくしてください。");
  const originalBytes=keepOriginal?files.reduce((sum,f)=>sum+f.size,0):0;
  const remainingCount=maxCount-(keepOriginal?files.length:0);
  let remainingBytes=maxBytes-originalBytes;
  if(remainingCount<1||remainingBytes<1024)throw Error("添付の残り容量・件数が足りません。");
  abort(signal);
  const pdfjs=deps.pdfjs||await browserPDFLibrary();
  const createCanvas=deps.createCanvas||browserCanvas,toBlob=deps.toBlob||browserBlob;
  const base=deps.resourceBase||resourceBase();
  const getOptions=deps.documentOptions||{};
  const documents=[],pages=[],tasks=[],outputs=[],warnings=[];
  const destroyed=new Map();
  const destroyTask=task=>{if(!destroyed.has(task))destroyed.set(task,Promise.resolve().then(()=>task.destroy()));return destroyed.get(task);};
  const onAbort=()=>{for(const task of tasks)void destroyTask(task).catch(()=>{});};
  signal?.addEventListener("abort",onAbort,{once:true});
  try{
    let total=0;
    for(const [i,file] of files.entries()){
      abort(signal);onProgress("PDFを読み込み中… "+(i+1)+"/"+files.length);
      const data=new Uint8Array(await file.arrayBuffer());abort(signal);
      const task=pdfjs.getDocument({data,cMapUrl:base+"cmaps/",cMapPacked:true,standardFontDataUrl:base+"standard_fonts/",wasmUrl:base+"wasm/",iccUrl:base+"iccs/",useWorkerFetch:true,useSystemFonts:true,isEvalSupported:false,useWasm:true,canvasMaxAreaInBytes:64*1024*1024,...getOptions});
      tasks.push(task);
      const doc=await task.promise;abort(signal);documents.push({doc,file,offset:total});total+=doc.numPages;
    }
    const indices=parsePageRange(range,total);
    const expected=mode==="pages"?indices.length:1;
    if(expected>remainingCount)throw Error("選択は"+indices.length+"ページです。現在追加できる画像は"+remainingCount+"点までです。ページ範囲を絞るか、B・Cをお選びください。");
    for(const n of indices){
      abort(signal);
      const item=documents.find(d=>n>=d.offset&&n<d.offset+d.doc.numPages);
      const number=n-item.offset+1,page=await item.doc.getPage(number);abort(signal);
      const {width,height}=page.getViewport({scale:1});
      pages.push({page,width,height,number,file:item.file});
    }
    const plans=planPDFLayout(pages,mode,quality,columns);
    if(plans.some(p=>p.reduced))warnings.push("長いPDFを端末で安全に処理するため、出力サイズを調整しました。小さな文字は拡大して確認してください。");
    let rendered=0;
    for(const [i,plan] of plans.entries()){
      abort(signal);
      const canvas=createCanvas(plan.width,plan.height);
      try{
        const context=fill(canvas,mode==="pages"?"#fff":"#f1f0ee");
        for(const placement of plan.placements){
          abort(signal);
          const p=pages[placement.index],single=createCanvas(placement.width,placement.height);
          try{
            const pageContext=fill(single);
            const viewport=p.page.getViewport({scale:Math.min(placement.width/p.width,placement.height/p.height)});
            onProgress("ページを画像化中… "+(++rendered)+"/"+pages.length);
            const job=p.page.render({canvas:single,canvasContext:pageContext,viewport,background:"#ffffff",annotationMode:pdfjs.AnnotationMode?.ENABLE??1});
            const cancel=()=>job.cancel();signal?.addEventListener("abort",cancel,{once:true});
            try{await job.promise;abort(signal);}finally{signal?.removeEventListener("abort",cancel);}
            context.drawImage(single,placement.x,placement.y);
          }finally{release(single);p.page.cleanup();}
        }
        onProgress("画質と容量を調整中… "+(i+1)+"/"+plans.length);
        const budget=Math.min(MAX_PDF_OUTPUT,Math.floor(remainingBytes/(plans.length-i)));
        const encoded=await encodePDFImage(canvas,budget,{createCanvas,toBlob,signal,softLimit:mode==="pages"?1_500_000:4_000_000});
        if(encoded.reduced&&!warnings.some(w=>w.startsWith("添付の容量")))warnings.push("添付の容量上限に合わせて一部の解像度を下げました。");
        const name=mode==="pages"?stem(pages[plan.placements[0].index].file.name)+"-p"+String(pages[plan.placements[0].index].number).padStart(2,"0"):stem(files[0].name)+(files.length>1?"-ほか":"")+(mode==="vertical"?"-縦長":"-一覧");
        const file=new File([encoded.blob],name+"."+extension(encoded.blob.type),{type:encoded.blob.type});
        remainingBytes-=file.size;
        outputs.push({file,width:encoded.width,height:encoded.height,kind:"image"});
      }finally{release(canvas);}
    }
    if(keepOriginal)for(const f of files)outputs.push({file:f,kind:"pdf"});
    return {outputs,warnings,totalPages:total,selectedPages:indices.length};
  }catch(error){
    abort(signal);
    if(error?.name==="PasswordException")throw Error("パスワード付きPDFは対応していません。保護を解除したPDFを選んでください。");
    if(error?.name==="InvalidPDFException")throw Error("PDFを読み込めません。破損していないPDFを選んでください。");
    throw error;
  }finally{
    signal?.removeEventListener("abort",onAbort);
    await Promise.allSettled(tasks.map(destroyTask));
  }
}
