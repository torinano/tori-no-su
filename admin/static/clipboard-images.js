// Clipboard images stay in the browser until the user publishes their draft.
const EXTENSIONS=new Map([["image/png","png"],["image/jpeg","jpg"],["image/jpg","jpg"],["image/webp","webp"],["image/gif","gif"]]);
const MIME_BY_EXT=new Map([["png","image/png"],["jpg","image/jpeg"],["jpeg","image/jpeg"],["webp","image/webp"],["gif","image/gif"]]);
const MIME_PRIORITY=["image/gif","image/webp","image/png","image/jpeg","image/jpg"];
function extension(name){return String(name||"").split(".").at(-1).toLowerCase();}
function mimeOf(blob){return (blob?.type||MIME_BY_EXT.get(extension(blob?.name))||"").toLowerCase();}
function isImage(blob){return !!blob&&mimeOf(blob).startsWith("image/");}

export function imageFilesFromPaste(transfer){
  if(!transfer)return [];
  // items and files usually expose the same files: use one source, not both.
  const files=Array.from(transfer.files||[]).filter(isImage);
  if(files.length)return files;
  return Array.from(transfer.items||[]).filter(item=>item.kind==="file").map(item=>item.getAsFile()).filter(isImage);
}

export function normalizeClipboardImages(blobs,stamp=Date.now().toString(36)){
  const files=[],warnings=[];
  for(const [index,blob] of Array.from(blobs).entries()){
    const mime=mimeOf(blob),ext=EXTENSIONS.get(mime);
    if(!ext||!blob.size){
      warnings.push("画像 "+(index+1)+"：PNG・JPEG・WebP・GIFの画像をコピーしてください。");
      continue;
    }
    const type=mime==="image/jpg"?"image/jpeg":mime;
    const original=String(blob.name||"");
    const compatible=EXTENSIONS.get(MIME_BY_EXT.get(extension(original)))===ext;
    const name=original&&compatible&&original.length<=150?original:"pasted-image-"+stamp+"-"+(index+1)+"."+ext;
    files.push(new File([blob],name,{type,lastModified:blob.lastModified||Date.now()}));
  }
  return {files,warnings};
}

export async function readClipboardImages(clipboard){
  const items=await clipboard.read(),blobs=[],warnings=[];
  for(const item of items){
    // A ClipboardItem may contain several encodings of ONE image.
    const preferred=MIME_PRIORITY.filter(type=>item.types.includes(type));
    if(!preferred.length){
      if(item.types.some(type=>type.startsWith("image/")))warnings.push("対応していない画像形式があります。PNG・JPEG・WebP・GIFをコピーしてください。");
      continue;
    }
    let blob=null;
    for(const type of preferred){
      try{const candidate=await item.getType(type);if(candidate?.size){blob=candidate.type?candidate:new Blob([candidate],{type});break;}}catch{}
    }
    if(blob)blobs.push(blob);
    else warnings.push("コピーした画像を読み込めませんでした。もう一度コピーしてください。");
  }
  const result=normalizeClipboardImages(blobs);
  return {files:result.files,warnings:[...warnings,...result.warnings]};
}
