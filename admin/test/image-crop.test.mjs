import test from "node:test";
import assert from "node:assert/strict";
import {normalizeCrop,fullCrop,dragCrop,cropFromPoints,cropFromMargins,cropMargins,cropDimensions,renderCrop} from "../static/image-crop.js";
test("crop bounds preserve exact pixels and cannot become empty",()=>{
  assert.deepEqual(fullCrop(200,300),{x:0,y:0,width:200,height:300});
  assert.deepEqual(normalizeCrop({x:300,y:-20,width:0,height:500},200,300),{x:199,y:0,width:1,height:300});
  assert.deepEqual(cropFromPoints({x:120,y:80},{x:20,y:10},200,300),{x:20,y:10,width:100,height:70});
  assert.deepEqual(cropFromPoints({x:200,y:300},{x:200,y:300},200,300),{x:199,y:299,width:1,height:1});
});
test("all eight resize handles and move stay inside original boundaries",()=>{
  const r={x:20,y:30,width:100,height:80};
  assert.deepEqual(dragCrop(r,"move",200,-300,200,300),{x:100,y:0,width:100,height:80});
  assert.deepEqual(dragCrop(r,"nw",10,20,200,300),{x:30,y:50,width:90,height:60});
  assert.deepEqual(dragCrop(r,"se",999,999,200,300),{x:20,y:30,width:180,height:270});
  for(const handle of ["nw","n","ne","w","e","sw","s","se"])for(const n of [-1000,1000]){
    const c=dragCrop(r,handle,n,n,200,300);assert(c.x>=0&&c.y>=0&&c.width>=1&&c.height>=1&&c.x+c.width<=200&&c.y+c.height<=300);
  }
});
test("numeric margins round-trip; the ordinary and PDF size caps preserve proportions",()=>{
  const r={x:15,y:20,width:150,height:230};
  assert.deepEqual(cropFromMargins(cropMargins(r,200,300),200,300),r);
  assert.deepEqual(cropDimensions({x:5,y:5,width:600,height:900},{maxEdge:1200}),{width:600,height:900});
  assert.deepEqual(cropDimensions({width:4000,height:3000},{maxEdge:1200}),{width:1200,height:900});
  const v=cropDimensions({width:3200,height:12000});assert(v.width*v.height<=12_000_000&&v.height<=16000);
});
test("encodes from source coordinates, PDF retains high resolution, PNG stays lossless",async()=>{
  let calls=[];const createCanvas=(w,h)=>({width:w,height:h,getContext:()=>({drawImage:(...args)=>calls.push(args)})});
  const encode=async(c,type)=>new Blob([new Uint8Array(type==="image/png"?100:50)],{type});
  const image={width:3200,height:2400},original=new File([new Uint8Array(100)],"document.png",{type:"image/png"});
  const r={x:300,y:100,width:2400,height:1800};
  const doc=await renderCrop(image,r,original,{budget:1000000,documentImage:true,createCanvas,encode});
  assert.equal(doc.width,2400);assert.equal(doc.height,1800);assert.equal(doc.file.type,"image/png");
  assert.deepEqual(calls[0].slice(1),[300,100,2400,1800,0,0,2400,1800]);
  const photo=await renderCrop(image,r,original,{budget:1000000,createCanvas,encode});
  assert.equal(photo.width,1200);assert.equal(photo.height,900);assert.deepEqual(calls[1].slice(1),[300,100,2400,1800,0,0,1200,900]);
});
test("when WebP is not supported, transparent images stay PNG and size limits still apply",async()=>{
  const createCanvas=(w,h)=>({width:w,height:h,getContext:()=>({drawImage(){}})});
  const encode=async(c,type)=>new Blob([new Uint8Array(Math.ceil(c.width*c.height/2))],{type:"image/png"});
  const original=new File(["image"],"transparent.png",{type:"image/png"});
  const output=await renderCrop({width:1200,height:1200},{x:0,y:0,width:1200,height:1200},original,{budget:300000,createCanvas,encode});
  assert.equal(output.file.type,"image/png");assert(output.file.size<=300000);
  await assert.rejects(()=>renderCrop({width:1200,height:1200},{x:0,y:0,width:1200,height:1200},original,{budget:100,createCanvas,encode}),/容量/);
});
