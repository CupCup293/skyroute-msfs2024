'use strict';

const fs=require('node:fs/promises');
const path=require('node:path');
const {randomUUID}=require('node:crypto');

const minWidth=820;
const minHeight=620;
const maxMeasure=12000;

function saneRectangle(input){
  if(!input||!['x','y','width','height'].every(key=>Number.isSafeInteger(input[key])))return null;
  if(Math.abs(input.x)>100000||Math.abs(input.y)>100000)return null;
  if(input.width<minWidth||input.height<minHeight||
      input.width>maxMeasure||input.height>maxMeasure)return null;
  return {x:input.x,y:input.y,width:input.width,height:input.height};
}

function normalize(input){
  if(input?.version!==1)return null;
  const bounds=saneRectangle(input.bounds);
  if(!bounds)return null;
  return {version:1,bounds,maximized:input.maximized===true};
}

function overlap(a,b){
  const w=Math.min(a.x+a.width,b.x+b.width)-Math.max(a.x,b.x);
  const h=Math.min(a.y+a.height,b.y+b.height)-Math.max(a.y,b.y);
  return w>0&&h>0?w*h:0;
}

function orderDisplays(displays,area){
  return displays
    .map(display=>({display,overlap:overlap(display.workArea,area)}))
    .sort((a,b)=>b.overlap-a.overlap);
}

function clampToDisplay(area,display){
  const work=display.workArea;
  const width=Math.min(area.width,work.width);
  const height=Math.min(area.height,work.height);
  const x=Math.min(Math.max(area.x,work.x),work.x+work.width-width);
  const y=Math.min(Math.max(area.y,work.y),work.y+work.height-height);
  return {x,y,width,height};
}

function defaultBounds(display){
  const work=display.workArea;
  const width=Math.min(1380,work.width);
  const height=Math.min(920,work.height);
  return {
    x:work.x+Math.floor((work.width-width)/2),
    y:work.y+Math.floor((work.height-height)/2),
    width,height
  };
}

function resolveBounds(state,displays,primary){
  const normalized=normalize(state);
  if(!normalized)return {bounds:defaultBounds(primary),maximized:false};
  const best=orderDisplays(displays,normalized.bounds)[0];
  // Recover the window if its previous monitor no longer exists.
  if(!best||best.overlap<16000)return {bounds:defaultBounds(primary),maximized:normalized.maximized};
  return {bounds:clampToDisplay(normalized.bounds,best.display),maximized:normalized.maximized};
}

function makeStore(directory){
  const name=path.join(directory,'window-position.json');
  let pending=Promise.resolve();
  let timer;
  let latest=null;
  let lastEncoded='';
  async function load(){
    try{
      const meta=await fs.stat(name);
      if(!meta.isFile()||meta.size>4096)return null;
      const raw=await fs.readFile(name,'utf8');
      if(raw.length>4096)return null;
      const state=normalize(JSON.parse(raw));
      if(state)lastEncoded=JSON.stringify(state);
      return state;
    }catch(_){return null;}
  }
  async function write(state){
    if(!state)return;
    const raw=JSON.stringify(state);
    if(raw===lastEncoded)return;
    const temp=name+'.'+randomUUID()+'.tmp';
    try{
      await fs.mkdir(directory,{recursive:true});
      await fs.writeFile(temp,raw,{encoding:'utf8',flag:'wx',mode:0o600});
      await fs.rename(temp,name);
      lastEncoded=raw;
    }catch(_){
      // Geometry is helpful, but it is never a reason to interrupt planning.
    }finally{
      await fs.unlink(temp).catch(()=>{});
    }
  }
  function queue(){
    clearTimeout(timer);
    timer=undefined;
    const capture=latest;
    pending=pending.then(()=>write(capture),()=>write(capture));
    return pending;
  }
  function take(window){
    if(!window||window.isDestroyed()||window.isMinimized())return;
    const b=saneRectangle(window.getNormalBounds());
    if(!b)return;
    latest={version:1,bounds:b,maximized:window.isMaximized()};
  }
  function schedule(window){
    take(window);
    clearTimeout(timer);
    timer=setTimeout(queue,220);
    timer.unref?.();
  }
  async function finish(window){
    take(window);
    await queue();
  }
  return {load,schedule,finish};
}

module.exports={minWidth,minHeight,normalize,resolveBounds,makeStore};
