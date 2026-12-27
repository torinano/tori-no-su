// Cloudflare builds this directory into same-origin, authenticated static assets.
import {cpSync,mkdirSync,rmSync,readFileSync} from "node:fs";
import {dirname,join} from "node:path";
import {fileURLToPath} from "node:url";
import {createRequire} from "node:module";
const require=createRequire(import.meta.url);
const root=dirname(dirname(fileURLToPath(import.meta.url)));
const packageRoot=dirname(require.resolve("pdfjs-dist/package.json"));
const actual=JSON.parse(readFileSync(join(packageRoot,"package.json"),"utf8")).version;
const expected=JSON.parse(readFileSync(join(root,"package.json"),"utf8")).dependencies["pdfjs-dist"];
if(actual!==expected)throw Error("Unexpected PDF.js version: "+actual);
const target=join(root,"static","vendor","pdfjs");
rmSync(target,{recursive:true,force:true});mkdirSync(target,{recursive:true});
for(const name of ["pdf.min.mjs","pdf.worker.min.mjs"])cpSync(join(packageRoot,"legacy","build",name),join(target,name));
for(const name of ["cmaps","standard_fonts","wasm","iccs"])cpSync(join(packageRoot,name),join(target,name),{recursive:true});
cpSync(join(packageRoot,"LICENSE"),join(target,"LICENSE"));
console.log("Prepared local PDF.js "+actual+" assets.");

// Serve the pinned media conversion library locally; no video is sent to a third party.
const mediaRoot=dirname(dirname(dirname(require.resolve("mediabunny"))));
const mediaActual=JSON.parse(readFileSync(join(mediaRoot,"package.json"),"utf8")).version;
const mediaExpected=JSON.parse(readFileSync(join(root,"package.json"),"utf8")).dependencies.mediabunny;
if(mediaActual!==mediaExpected)throw Error("Unexpected Mediabunny version: "+mediaActual);
const mediaTarget=join(root,"static","vendor","mediabunny");
rmSync(mediaTarget,{recursive:true,force:true});mkdirSync(mediaTarget,{recursive:true});
for(const name of ["mediabunny.min.mjs","mediabunny.worker.js"])cpSync(join(mediaRoot,"dist","bundles",name),join(mediaTarget,name));
cpSync(join(mediaRoot,"LICENSE"),join(mediaTarget,"LICENSE"));
cpSync(join(mediaRoot,"README.md"),join(mediaTarget,"README.md"));
console.log("Prepared local Mediabunny "+mediaActual+" assets.");
