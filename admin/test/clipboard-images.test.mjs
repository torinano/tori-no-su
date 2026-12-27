import test from "node:test";
import assert from "node:assert/strict";
import {imageFilesFromPaste,normalizeClipboardImages,readClipboardImages} from "../static/clipboard-images.js";
const file=(name,type="image/png",size=8)=>new File([new Uint8Array(size)],name,{type});
test("clipboard file list preserves image order and ignores text and documents",()=>{
  const one=file("a.png"),two=file("b.jpg","image/jpeg");
  assert.deepEqual(imageFilesFromPaste({files:[one,file("x.pdf","application/pdf"),two],items:[{kind:"file",getAsFile:()=>one}]}),[one,two]);
});
test("clipboard items fallback does not collect strings",()=>{
  const one=file("screenshot.png");
  assert.deepEqual(imageFilesFromPaste({files:[],items:[{kind:"string",getAsFile:()=>{throw Error("not a file")}},{kind:"file",getAsFile:()=>one}]}),[one]);
  assert.deepEqual(imageFilesFromPaste(null),[]);
});
test("file types and generated names are accepted upload extensions",()=>{
  const {files,warnings}=normalizeClipboardImages([new Blob(["png"],{type:"image/png"}),file("camera.jpeg",""),file("mismatch.png","image/jpeg"),file("animation.gif","image/gif")],"test");
  assert.equal(warnings.length,0);
  assert.deepEqual(files.map(f=>f.name),["pasted-image-test-1.png","camera.jpeg","pasted-image-test-3.jpg","animation.gif"]);
  assert.deepEqual(files.map(f=>f.type),["image/png","image/jpeg","image/jpeg","image/gif"]);
});
test("unsupported and empty copied images are reported without adding files",()=>{
  const {files,warnings}=normalizeClipboardImages([file("x.svg","image/svg+xml"),file("empty.png","image/png",0)]);
  assert.equal(files.length,0);assert.equal(warnings.length,2);
});
test("clipboard read uses one representation per item, supports multiple images",async()=>{
  const requested=[];
  const items=[{types:["image/png","image/gif","text/html"],getType:async type=>{requested.push(type);return new Blob(["first"],{type});}},{types:["text/plain"],getType:()=>{throw Error("must not read text")}},{types:["image/jpeg"],getType:async type=>new Blob(["second"],{type})}];
  const {files,warnings}=await readClipboardImages({read:async()=>items});
  assert.deepEqual(requested,["image/gif"]);assert.equal(files.length,2);
  assert.deepEqual(files.map(f=>f.type),["image/gif","image/jpeg"]);assert.equal(warnings.length,0);
});
test("clipboard read falls back from inaccessible encodings and reports unsupported images",async()=>{
  const items=[{types:["image/webp","image/png"],getType:async type=>{if(type==="image/webp")throw Error("unavailable");return new Blob(["png"],{type});}},{types:["image/tiff"],getType:()=>{throw Error("unsupported")}}];
  const {files,warnings}=await readClipboardImages({read:async()=>items});
  assert.equal(files.length,1);assert.equal(files[0].type,"image/png");assert.equal(warnings.length,1);
  await assert.rejects(()=>readClipboardImages({read:async()=>{throw Error("permission denied")}}),/permission denied/);
});
