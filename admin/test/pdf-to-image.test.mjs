import test from "node:test";
import assert from "node:assert/strict";
import {parsePageRange,planPDFLayout,encodePDFImage,convertPDFs} from "../static/pdf-to-image.js";

test("page ranges preserve document order, deduplicate and limit selection",()=>{
  assert.deepEqual(parsePageRange("5,1,2-3,3",5),[0,1,2,4]);
  assert.deepEqual(parsePageRange("１",1),[0]);
  assert.deepEqual(parsePageRange("",3),[0,1,2]);
  assert.throws(()=>parsePageRange("1-61",100),/60ページ/);
  assert.throws(()=>parsePageRange("0,2",5),/1〜5/);
  assert.throws(()=>parsePageRange("4-2",5),/1〜5/);
  assert.throws(()=>parsePageRange("1,foo",5),/ページ範囲/);
});
test("A retains portrait and landscape proportions and 2400px long edge",()=>{
  const plans=planPDFLayout([{width:600,height:800},{width:800,height:600}],"pages","high");
  assert.deepEqual(plans.map(p=>[p.width,p.height]),[[1800,2400],[2400,1800]]);
});
test("B and C retain page order, safe resolution, and no overlapping placements",()=>{
  const sizes=Array.from({length:60},(_,i)=>i%2?{width:600,height:800}:{width:800,height:600});
  for(const mode of ["vertical","grid"]){
    const plan=planPDFLayout(sizes,mode,"ultra",3)[0];
    assert(plan.width<=16000&&plan.height<=16000&&plan.width*plan.height<=12_000_000);
    assert(plan.reduced);
    assert.deepEqual(plan.placements.map(p=>p.index),sizes.map((_,i)=>i));
    for(const [i,a] of plan.placements.entries()){
      assert(a.x>=0&&a.y>=0&&a.x+a.width<=plan.width&&a.y+a.height<=plan.height);
      for(const b of plan.placements.slice(i+1))assert(a.x+a.width<=b.x||b.x+b.width<=a.x||a.y+a.height<=b.y||b.y+b.height<=a.y);
      const actual=a.width/a.height,expected=sizes[i].width/sizes[i].height;
      assert(Math.abs(actual-expected)<.03);
    }
  }
});
const fakeCanvas=(width,height)=>({width,height,getContext:()=>({fillRect(){},drawImage(){}})});
const fakeBlob=(size,type)=>new Blob([new Uint8Array(size)],{type});
test("PNG remains lossless when compact; WebP keeps high-quality resolution for larger images",async()=>{
  const c=fakeCanvas(2400,1800);
  let r=await encodePDFImage(c,2000000,{createCanvas:fakeCanvas,toBlob:async(_,type)=>fakeBlob(100000,type)});
  assert.equal(r.blob.type,"image/png");assert.equal(r.width,2400);assert.equal(r.reduced,false);
  const quality=[];
  r=await encodePDFImage(c,2000000,{createCanvas:fakeCanvas,toBlob:async(_,type,q)=>{if(type==="image/png")return fakeBlob(3000000,type);quality.push(q);return fakeBlob(1900000,type);}});
  assert.deepEqual(quality,[.96]);assert.equal(r.blob.type,"image/webp");assert.equal(r.width,2400);
});
test("encoder falls back to JPEG, then reduces dimensions if the budget requires it",async()=>{
  const c=fakeCanvas(2400,1800);
  const r=await encodePDFImage(c,200000,{createCanvas:fakeCanvas,toBlob:async(canvas,type)=>type==="image/webp"?fakeBlob(500000,"image/png"):fakeBlob(type==="image/png"||canvas.width>=2400?400000:100000,type),softLimit:0});
  assert.equal(r.blob.type,"image/jpeg");assert(r.width<2400);assert(r.blob.size<=200000);assert(r.reduced);
});
test("no PDF is read when input or original attachment limits fail",async()=>{
  const huge=new File([new Uint8Array(8*1024*1024+1)],"sample.pdf",{type:"application/pdf"});
  await assert.rejects(convertPDFs([huge],{keepOriginal:true}),/8 MiB/);
  await assert.rejects(convertPDFs([new File(["x"],"a.txt")]),/PDF/);
});
