'use strict';

const path=require('node:path');
const fsp=require('node:fs/promises');
const {randomUUID}=require('node:crypto');

const FORMATS=Object.freeze({
  pln:Object.freeze({extension:'.pln',limit:256*1024,label:'План MSFS 2024'}),
  backup:Object.freeze({extension:'.json',limit:1024*1024,label:'Резервная копия SkyRoute'})
});

function formatFor(kind){
  if(typeof kind!=='string'||!Object.hasOwn(FORMATS,kind)){
    throw Error('Неподдерживаемый тип файла.');
  }
  return FORMATS[kind];
}

function kindFromPath(filePath){
  const suffix=path.extname(filePath).toLowerCase();
  for(const [kind,format] of Object.entries(FORMATS)){
    if(format.extension===suffix)return kind;
  }
  return null;
}

function safeBaseName(value,kind){
  const format=formatFor(kind);
  const fallback=kind==='pln'?'SkyRoute-MSFS2024.pln':'SkyRoute-backup.json';
  if(typeof value!=='string'||value.length>120)return fallback;
  if(/[<>:"/\\|?*\u0000-\u001f]/u.test(value)||path.basename(value)!==value)return fallback;
  if(!value.toLowerCase().endsWith(format.extension))return fallback;
  const stem=value.slice(0,-format.extension.length);
  if(!stem||/[ .]$/u.test(stem)||/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/iu.test(stem)){
    return fallback;
  }
  return value;
}

function decode(bytes,kind){
  if(bytes.length===0)throw Error('Файл пуст.');
  let encoding='utf-8';
  if(kind==='pln'&&bytes[0]===0xff&&bytes[1]===0xfe)encoding='utf-16le';
  if(kind==='pln'&&bytes[0]===0xfe&&bytes[1]===0xff)encoding='utf-16be';
  try{
    // Reject malformed byte sequences; replacing them can damage named waypoints.
    const decoded=new TextDecoder(encoding,{fatal:true}).decode(bytes);
    if(decoded.includes('\u0000'))throw Error('NUL');
    return decoded;
  }catch(_){
    throw Error(kind==='pln'?'PLN должен быть в UTF-8 или UTF-16 с BOM.':'Резервная копия должна быть в UTF-8.');
  }
}

async function readFile(filePath,kind){
  const format=formatFor(kind);
  if(kindFromPath(filePath)!==kind)throw Error('Неожиданное расширение файла.');
  const info=await fsp.lstat(filePath);
  if(!info.isFile()||info.isSymbolicLink()){
    throw Error('Выбери обычный файл, а не ссылку или папку.');
  }
  if(info.size>format.limit)throw Error('Файл больше допустимого размера.');
  const handle=await fsp.open(filePath,'r');
  try{
    const current=await handle.stat();
    if(!current.isFile()||current.size>format.limit){
      throw Error('Файл изменился или больше допустимого размера.');
    }
    const bounded=Buffer.alloc(format.limit+1);
    let at=0;
    while(at<bounded.length){
      const part=await handle.read(bounded,at,bounded.length-at,at);
      if(!part.bytesRead)break;
      at+=part.bytesRead;
    }
    if(at>format.limit)throw Error('Файл больше допустимого размера.');
    return {kind,name:path.basename(filePath),text:decode(bounded.subarray(0,at),kind)};
  }finally{
    await handle.close();
  }
}

function validateWrite(payload){
  if(!payload||typeof payload!=='object')throw Error('Нет данных для сохранения.');
  const {kind,text}=payload;
  const format=formatFor(kind);
  if(typeof text!=='string'||!text.trim()||text.includes('\u0000')){
    throw Error('Файл пуст или повреждён.');
  }
  if(Buffer.byteLength(text,'utf8')>format.limit)throw Error('Файл больше допустимого размера.');
  if(kind==='backup'){
    let data;
    try{data=JSON.parse(text);}catch(_){throw Error('Резервная копия не является JSON.');}
    if(data?.format!=='skyroute-library'||data.version!==1||
       !Array.isArray(data.routes)||!Array.isArray(data.aircraft)){
      throw Error('Неподдерживаемый формат резервной копии.');
    }
  }else if(!/^\s*(?:<\?xml[^>]+>\s*)?<SimBase\.Document(?:\s|>)/u.test(text)||
           /<!DOCTYPE|<!ENTITY/iu.test(text)){
    throw Error('Ожидается PLN без объявлений XML.');
  }
  return {kind,text,name:safeBaseName(payload.name,kind)};
}

async function atomicSave(filePath,kind,text){
  if(kindFromPath(filePath)!==kind)throw Error('Имя должно заканчиваться на '+formatFor(kind).extension+'.');
  const folder=path.dirname(filePath);
  const name=path.basename(filePath);
  if(name!==safeBaseName(name,kind))throw Error('Недопустимое имя файла.');
  const target=await fsp.lstat(filePath).catch(error=>{
    if(error.code==='ENOENT')return null;
    throw error;
  });
  if(target&&(!target.isFile()||target.isSymbolicLink())){
    throw Error('Выбранный путь указывает не на обычный файл.');
  }
  const temp=path.join(folder,'.skyroute-'+randomUUID()+'.tmp');
  let file=null;
  try{
    file=await fsp.open(temp,'wx',0o600);
    await file.writeFile(text,'utf8');
    await file.sync();
    await file.close();
    file=null;
    // Keeping the temporary file in the same folder enables atomic replacement.
    await fsp.rename(temp,filePath);
  }finally{
    if(file)await file.close().catch(()=>{});
    await fsp.unlink(temp).catch(()=>{});
  }
  return name;
}

function humanError(error){
  if(error?.code==='ENOENT')return 'Файл или папка больше не существует.';
  if(['EACCES','EPERM','EBUSY'].includes(error?.code))return 'Нет доступа к файлу или он открыт в другой программе.';
  if(['ENOSPC','EDQUOT'].includes(error?.code))return 'Не хватает места для сохранения файла.';
  // OS errors can include the full absolute path. Don't pass it to the UI.
  if(error?.code)return 'Не удалось прочитать или сохранить файл.';
  return error instanceof Error?error.message:'Операция с файлом не выполнена.';
}

module.exports={FORMATS,formatFor,kindFromPath,safeBaseName,decode,readFile,validateWrite,atomicSave,humanError};
