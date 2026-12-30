import { openSync, readSync, closeSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { crc32, inflateSync } from 'node:zlib';
import type { StepRec } from './record.ts';

// Android screencap -p 使用非交错的 8 位 RGB/RGBA。只对这种格式做像素判断。
// 检查纯色时，一旦发现差异即可停止。之前的像素全都相同，因此无需存储解码图。
function flatFrame(raw:Buffer, width:number, height:number, channels:number) {
  const stride=1+width*channels;
  const first=raw.subarray(1,1+channels);
  for(let y=0;y<height;y++){
    const base=y*stride, filter=raw[base];
    for(let x=0;x<width;x++){
      for(let c=0;c<channels;c++){
        const color=first[c];
        const left=x?color:0, above=y?color:0;
        // Paeth 在此前像素完全相同时，有左邻或上邻就预测该颜色。
        const predicted=filter===0?0:filter===1?left:filter===2?above:
          filter===3?(left+above)>>1:(x||y?color:0);
        if(raw[base+1+x*channels+c]!==color-predicted)return false;
      }
    }
  }
  return true;
}

export function checkCapture(png:Buffer):'valid'|'blank'|'invalid' {
  try {
    if(png.length<45 || png.toString('hex',0,8)!=='89504e470d0a1a0a')return 'invalid';
    const chunks:Buffer[]=[];
    for(let pos=8;pos+12<=png.length;){
      const size=png.readUInt32BE(pos),end=pos+8+size;
      if(end+4>png.length||crc32(png.subarray(pos+4,end))!==png.readUInt32BE(end))return 'invalid';
      const kind=png.toString('latin1',pos+4,pos+8);
      if(pos===8 && (kind!=='IHDR'||size!==13))return 'invalid';
      if(kind==='IDAT')chunks.push(png.subarray(pos+8,end));
      if(kind==='IEND'){
        const w=png.readUInt32BE(16),h=png.readUInt32BE(20);
        if(size||end+4!==png.length||!chunks.length||!w||!h||w*h>16_777_216)return 'invalid';
        if(png[24]!==8 || ![2,6].includes(png[25]) || png[28]!==0)return 'valid';
        const channels=png[25]===2?3:4, stride=1+w*channels;
        const raw=inflateSync(Buffer.concat(chunks),{maxOutputLength:h*stride});
        if(raw.length!==h*stride)return 'invalid';
        for(let i=0;i<raw.length;i+=stride)if(raw[i]>4)return 'invalid';
        return flatFrame(raw,w,h,channels)?'blank':'valid';
      }
      pos=end+4;
    }
  } catch { /* 截断、校验失败或解压超限 */ }
  return 'invalid';
}

export function isFallback(step:StepRec) {
  return !!step.shotFallback || (step.note?.includes('本步截图为「') && step.note.includes('未取到画面'))===true;
}

// 早期有 UI 层级 XML 被存成 .png。列表仅检查文件头，按文件版本缓存，避免反复打开历史图。
const headers=new Map<string,{version:string;issue:string}>();
const missing='截图文件丢失、为空或路径不可用';
export function attachmentIssue(dir:string,shot?:string):string {
  if(!shot || !/^(?:steps\/)?[^\\/:\x00-\x1f]+\.(?:png|jpe?g)$/i.test(shot))return missing;
  try {
    const path=join(dir,shot),file=statSync(path,{throwIfNoEntry:false});
    if(!file?.isFile()||!file.size)return missing;
    const version=[file.size,file.mtimeMs,file.ctimeMs,file.ino].join('/');
    const cached=headers.get(path);
    if(cached?.version===version)return cached.issue;
    const header=Buffer.alloc(64),fd=openSync(path,'r');
    try {readSync(fd,header,0,header.length,0);} finally {closeSync(fd);}
    const image=/\.png$/i.test(shot)?header.toString('hex',0,8)==='89504e470d0a1a0a':
      header.toString('hex',0,3)==='ffd8ff';
    const issue=image?'':/^\s*<(?:\?xml|hierarchy\b)/i.test(header.toString())?
      '旧附件仅含页面层级 XML，未保存截图':'附件文件头与图片格式不符';
    if(headers.size>=10000)headers.clear();
    headers.set(path,{version,issue});
    return issue;
  } catch { return missing; }
}
export function hasAttachment(dir:string,shot?:string) {
  return !attachmentIssue(dir,shot);
}

// 不推断截图里的业务内容，也不改变历史判定。
export function shotSummary(dir:string, steps:StepRec[], expected=steps.length) {
  let shots=0, fallback=0;
  for(const step of steps){
    if(!hasAttachment(dir,step.shot))continue;
    shots++;
    if(isFallback(step))fallback++;
  }
  const total=Math.max(steps.length,expected),missing=total-shots;
  const evidence=!total?'empty':!shots?'none':missing?'partial':fallback?'fallback':'complete';
  return {shots,missing,fallback,evidence,steps:total};
}
