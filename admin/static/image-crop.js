// Crop coordinate math and bounded, local image encoding. Rectangles use source pixels.
export const MAX_CROP_PIXELS=12_000_000, MAX_CROP_EDGE=16000;
const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));
export function normalizeCrop(rect,width,height){
  if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1)throw Error("画像のサイズが不正です。");
  const x=clamp(Math.round(Number(rect.x)||0),0,width-1),y=clamp(Math.round(Number(rect.y)||0),0,height-1);
  return {x,y,width:clamp(Math.round(Number(rect.width)||1),1,width-x),height:clamp(Math.round(Number(rect.height)||1),1,height-y)};
}
export const fullCrop=(width,height)=>normalizeCrop({x:0,y:0,width,height},width,height);
export function dragCrop(rect,action,dx,dy,width,height){
  const r=normalizeCrop(rect,width,height);
  if(action==="move")return {...r,x:clamp(Math.round(r.x+dx),0,width-r.width),y:clamp(Math.round(r.y+dy),0,height-r.height)};
  let left=r.x,top=r.y,right=r.x+r.width,bottom=r.y+r.height;
  if(action.includes("w"))left=clamp(Math.round(left+dx),0,right-1);
  if(action.includes("e"))right=clamp(Math.round(right+dx),left+1,width);
  if(action.includes("n"))top=clamp(Math.round(top+dy),0,bottom-1);
  if(action.includes("s"))bottom=clamp(Math.round(bottom+dy),top+1,height);
  return {x:left,y:top,width:right-left,height:bottom-top};
}
export function cropFromPoints(a,b,width,height){
  const left=clamp(Math.round(Math.min(a.x,b.x)),0,width-1),top=clamp(Math.round(Math.min(a.y,b.y)),0,height-1);
  return normalizeCrop({x:left,y:top,width:Math.max(1,Math.round(Math.abs(a.x-b.x))),height:Math.max(1,Math.round(Math.abs(a.y-b.y)))},width,height);
}
export function cropFromMargins(m,width,height){
  const left=clamp(Math.round(Number(m.left)||0),0,width-1),top=clamp(Math.round(Number(m.top)||0),0,height-1);
  const right=clamp(Math.round(Number(m.right)||0),0,width-1-left),bottom=clamp(Math.round(Number(m.bottom)||0),0,height-1-top);
  return {x:left,y:top,width:width-left-right,height:height-top-bottom};
}
export function cropMargins(r,width,height){return {left:r.x,top:r.y,right:width-r.x-r.width,bottom:height-r.y-r.height};}
export function cropDimensions(rect,{maxEdge=MAX_CROP_EDGE,maxPixels=MAX_CROP_PIXELS}={}){
  const scale=Math.min(1,maxEdge/rect.width,maxEdge/rect.height,Math.sqrt(maxPixels/(rect.width*rect.height)));
  return {width:Math.max(1,Math.floor(rect.width*scale)),height:Math.max(1,Math.floor(rect.height*scale))};
}
const makeCanvas=(w,h)=>{const c=document.createElement("canvas");c.width=w;c.height=h;return c};
const toBlob=(c,t,q)=>new Promise(resolve=>c.toBlob(resolve,t,q));
const ext=t=>t==="image/webp"?"webp":t==="image/jpeg"?"jpg":"png";
export async function renderCrop(image,rect,original,{budget,documentImage=false,createCanvas=makeCanvas,encode=toBlob}={}){
  if(!Number.isFinite(budget)||budget<1024)throw Error("添付できる残り容量が足りません。");
  rect=normalizeCrop(rect,image.naturalWidth||image.width,image.naturalHeight||image.height);
  const initial=cropDimensions(rect,{maxEdge:documentImage?MAX_CROP_EDGE:1200}),jpeg=/\.(jpe?g)$/i.test(original.name),soft=documentImage?2_000_000:150_000;
  // Render from the original pixels on every attempt, preserving transparency.
  // PNG is lossless; WebP is selected with descending quality before downsizing.
  for(const scale of [1,.85,.7,.55,.4,.28]){
    const width=Math.max(1,Math.floor(initial.width*scale)),height=Math.max(1,Math.floor(initial.height*scale));
    const canvas=createCanvas(width,height);
    try{
      const ctx=canvas.getContext("2d");
      if(!ctx)throw Error("この端末では画像を編集できません。");
      ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality="high";
      ctx.drawImage(image,rect.x,rect.y,rect.width,rect.height,0,0,width,height);
      const png=await encode(canvas,"image/png");
      let best=png?.type==="image/png"&&png.size&&png.size<=budget?png:null;
      if(!best||best.size>soft){
        let type="image/webp";
        for(const quality of (documentImage?[.96,.92,.86,.78,.68]:[.88,.82,.73,.64,.55])){
          let blob=await encode(canvas,type,quality);
          if(type==="image/webp"&&blob?.type!==type){
            if(!jpeg)break; // No lossy JPEG fallback for transparent PNG/WebP.
            type="image/jpeg";blob=await encode(canvas,type,quality);
          }
          if(blob?.type===type&&blob.size&&blob.size<=budget){
            if(!best||blob.size<best.size)best=blob;
            if(documentImage||blob.size<=soft)break;
          }
        }
      }
      if(best&&(documentImage||best.size<=soft||scale<=.7||best.size<=soft*2)){
        const name=original.name.replace(/\.[^.]+$/,"").replace(/-crop$/,"")+"-crop."+ext(best.type);
        return {file:new File([best],name,{type:best.type,lastModified:original.lastModified}),width,height,reduced:width<rect.width||height<rect.height};
      }
      // At the final pass, preserve any valid output within the hard limits.
      if(best&&scale===.28)return {file:new File([best],original.name.replace(/\.[^.]+$/,"")+"-crop."+ext(best.type),{type:best.type}),width,height,reduced:true};
    }finally{canvas.width=1;canvas.height=1;}
  }
  throw Error("画像を容量上限内に収められませんでした。");
}
