import test from "node:test";
import assert from "node:assert/strict";
import { fitDimensions, compressImage, isAnimatedRaster, formatBytes, TARGET_IMAGE_BYTES } from "../static/image-compression.js";
const source=(name,size)=>new File([new Uint8Array(size)],name,{type:"image/jpeg"});
const png=(kind)=>{const b=new Uint8Array(20);b.set([137,80,78,71,13,10,26,10]);b.set([...kind].map(c=>c.charCodeAt(0)),12);return new File([b],"sample.png",{type:"image/png"});};
const webp=(kind)=>{const b=new Uint8Array(20);b.set([82,73,70,70,12,0,0,0,87,69,66,80]);b.set([...kind].map(c=>c.charCodeAt(0)),12);return new File([b],"sample.webp",{type:"image/webp"});};
const response=(size,type)=>new Blob([new Uint8Array(size)],{type});
test("fits within bounds without upscaling, preserving portrait and landscape ratios",()=>{
 assert.deepEqual(fitDimensions(4000,3000),{width:1200,height:900});
 assert.deepEqual(fitDimensions(3000,4000),{width:900,height:1200});
 assert.deepEqual(fitDimensions(80,100),{width:80,height:100});
 assert.deepEqual(fitDimensions(1,4000),{width:1,height:1200});
 assert.equal(formatBytes(1250000),"1.3 MB");
});
test("preserves animation instead of flattening GIF, APNG and animated WebP",async()=>{
 for(const f of [source("a.gif",100),png("acTL"),webp("ANIM")]){
  assert.equal(await isAnimatedRaster(f),true);
  const r=await compressImage(f,{decode:()=>{throw Error("must not decode animation")}});
  assert.strictEqual(r.file,f);assert.equal(r.reason,"animation");
 }
 assert.equal(await isAnimatedRaster(png("IDAT")),false);
 assert.equal(await isAnimatedRaster(webp("VP8 ")),false);
});
test("compresses to WebP and reduces quality to achieve the target",async()=>{
 const calls=[],file=source("元画像.JPEG",2000000);let closed=false;
 const r=await compressImage(file,{decode:async()=>({width:4032,height:3024,close(){closed=true;}}),encode:async(_,w,h,type,q)=>{calls.push([w,h,type,q]);return response(q>.65?230000:120000,type)}});
 assert.equal(r.reason,"compressed");assert.equal(r.file.name,"元画像.webp");assert.equal(r.file.type,"image/webp");assert(r.file.size<=TARGET_IMAGE_BYTES);assert.deepEqual(calls[0].slice(0,3),[1200,900,"image/webp"]);assert(calls.length>1);assert(closed);
});
test("reduces dimensions when needed but never makes the original file larger",async()=>{
 const file=source("small.jpg",100000),calls=[];
 const r=await compressImage(file,{decode:async()=>({width:1600,height:1200}),encode:async(_,w,h,type)=>{calls.push(w);return response(w===850?140000:200000,type)}});
 assert.strictEqual(r.file,file);assert.equal(r.reason,"already-small");assert(calls.includes(1000));assert(calls.includes(850));
});
test("falls back to actual JPEG/PNG format when WebP encoding is unsupported",async()=>{
 for(const ext of ["jpeg","png"]){
  const f=source("original."+ext,500000);
  const r=await compressImage(f,{decode:async()=>({width:2400,height:800}),encode:async(_,w,h,type)=>response(80000,type==="image/webp"?"image/png":type)});
  assert.equal(r.file.type,ext==="jpeg"?"image/jpeg":"image/png");
  assert.equal(r.file.name,ext==="jpeg"?"original.jpg":"original.png");
 }
});
test("keeps the original if the browser cannot decode the image",async()=>{
 const f=source("original.jpg",300000);
 const r=await compressImage(f,{decode:async()=>{throw Error("bad image")}});
 assert.strictEqual(r.file,f);assert.equal(r.reason,"failed");
});

