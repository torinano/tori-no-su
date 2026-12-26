// Browser-side image optimization. No original file is sent to a server during compression.
export const MAX_SOURCE_IMAGE_BYTES=40*1024*1024;
export const TARGET_IMAGE_BYTES=150000;
export const MAX_IMAGE_EDGE=1200;
const STATIC_EXT=new Set(["jpg","jpeg","png","webp"]);
const QUALITY_STEPS=[.82,.73,.64,.55];
const EDGE_STEPS=[MAX_IMAGE_EDGE,1000,850];
function extension(name){return String(name||"").split(".").at(-1).toLowerCase();}
function newName(name,ext){return String(name||"image").replace(/\.[^.]+$/,"")+"."+ext;}
export function formatBytes(bytes){
  return bytes>=1000000?(bytes/1000000).toFixed(bytes>=10000000?0:1)+" MB":bytes>=1000?Math.max(1,Math.round(bytes/1000))+" KB":bytes+" B";
}
export function fitDimensions(width,height,maxEdge=MAX_IMAGE_EDGE){
  if(!Number.isFinite(width)||!Number.isFinite(height)||width<1||height<1)throw Error("画像のサイズが不正です。");
  const scale=Math.min(1,maxEdge/Math.max(width,height));
  return {width:Math.max(1,Math.round(width*scale)),height:Math.max(1,Math.round(height*scale))};
}
// Inspect complete chunk headers, not incidental byte strings inside compressed data.
// GIF and animated PNG/WebP must not be flattened into a single canvas frame.
export async function isAnimatedRaster(file){
  const ext=extension(file.name);
  if(ext==="gif")return true;
  if(ext!=="png"&&ext!=="webp")return false;
  const data=new Uint8Array(await file.arrayBuffer());
  const view=new DataView(data.buffer,data.byteOffset,data.byteLength);
  const four=offset=>String.fromCharCode(...data.subarray(offset,offset+4));
  if(ext==="png"){
    if(data.length<8||data[0]!==137||four(1)!=="PNG\r")return false;
    for(let offset=8;offset+12<=data.length;){
      const size=view.getUint32(offset,false),kind=four(offset+4);
      if(kind==="acTL")return true;
      if(kind==="IDAT"||kind==="IEND")return false;
      const next=offset+12+size;
      if(next>data.length)break;
      offset=next;
    }
  }else{
    if(data.length<12||four(0)!=="RIFF"||four(8)!=="WEBP")return false;
    for(let offset=12;offset+8<=data.length;){
      const kind=four(offset),size=view.getUint32(offset+4,true);
      if(kind==="ANIM"||kind==="ANMF"||(kind==="VP8X"&&size>0&&(data[offset+8]&2)))return true;
      const next=offset+8+size+(size%2);
      if(next>data.length)break;
      offset=next;
    }
  }
  return false;
}
async function decodeImage(file){
  const url=URL.createObjectURL(file);
  const image=new Image();
  try{
    await new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=()=>reject(Error("画像を読み込めません。"));image.src=url;});
    // Browsers display the decoded image in its EXIF orientation.
    return {source:image,width:image.naturalWidth,height:image.naturalHeight,close(){URL.revokeObjectURL(url);image.src="";}};
  }catch(error){URL.revokeObjectURL(url);throw error;}
}
async function encodeCanvas(decoded,width,height,type,quality){
  const canvas=document.createElement("canvas");canvas.width=width;canvas.height=height;
  try{
    const ctx=canvas.getContext("2d");if(!ctx)throw Error("画像圧縮に対応していません。");
    ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality="high";
    ctx.drawImage(decoded.source,0,0,width,height);
    return await new Promise(resolve=>canvas.toBlob(resolve,type,quality));
  }finally{canvas.width=1;canvas.height=1;}
}
export async function compressImage(file,{decode=decodeImage,encode=encodeCanvas}={}){
  const ext=extension(file.name),unchanged=reason=>({file,reason});
  if(!STATIC_EXT.has(ext))return unchanged(ext==="gif"?"animation":"unsupported");
  if(file.size>MAX_SOURCE_IMAGE_BYTES)return unchanged("too-large");
  let decoded;
  try{
    if(await isAnimatedRaster(file))return unchanged("animation");
    decoded=await decode(file);
    let type="image/webp",best=null,previous="";
    // Reduce quality before dimensions; never upscale or increase the byte count.
    outer:for(const edge of EDGE_STEPS){
      const {width,height}=fitDimensions(decoded.width,decoded.height,edge);
      const key=width+"x"+height;if(key===previous)continue;previous=key;
      for(const quality of QUALITY_STEPS){
        let blob=await encode(decoded,width,height,type,quality);
        // Some browsers can display WebP but cannot encode it. Keep alpha by using PNG
        // for non-JPEG inputs rather than blindly falling back to JPEG.
        if(type==="image/webp"&&blob?.type!=="image/webp"){
          type=(ext==="jpg"||ext==="jpeg")?"image/jpeg":"image/png";
          blob=await encode(decoded,width,height,type,quality);
        }
        if(!blob||blob.type!==type||!blob.size)throw Error("画像を変換できません。");
        if(!best||blob.size<best.size)best=blob;
        if(blob.size<=TARGET_IMAGE_BYTES)break outer;
        if(type==="image/png")break; // PNG encoding ignores quality.
      }
    }
    if(!best||best.size>=file.size)return unchanged("already-small");
    return {file:new File([best],newName(file.name,best.type==="image/webp"?"webp":best.type==="image/jpeg"?"jpg":"png"),{type:best.type,lastModified:file.lastModified}),reason:"compressed"};
  }catch(error){
    console.warn("Image compression failed:",error?.message||error);
    return unchanged("failed");
  }finally{decoded?.close?.();}
}

