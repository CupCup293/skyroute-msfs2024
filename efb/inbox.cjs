'use strict';
const endpoint='http://127.0.0.1:48921/skyroute/v1/route';
const inspectEndpoint=endpoint+'/inspect';
const approachEndpoint=endpoint+'/approach';
const {PATH,UUID,airportCode}=require('../desktop/runway-channel-data.cjs');

function xhr(host,method,body,url=endpoint){
  return new Promise((resolve,reject)=>{
    const req=new host.XMLHttpRequest();
    req.open(method,url,true);
    req.timeout=2000;
    req.setRequestHeader('X-SkyRoute-EFB','1');
    if(body)req.setRequestHeader('Content-Type','application/json');
    req.onload=()=>resolve({status:req.status,text:req.responseText});
    req.onerror=req.ontimeout=()=>reject(Error('SkyRoute для Windows недоступен.'));
    req.send(body?JSON.stringify(body):null);
  });
}

function start(host,{request=(method,body)=>xhr(host,method,body),interval=1500,send,inspect,readPosition,version,readRunways,readApproaches,requestApproach=(method,body)=>xhr(host,method,body,approachEndpoint),requestInspect=(method,body)=>xhr(host,method,body,inspectEndpoint),requestRunways=(method,body)=>xhr(host,method,body,'http://127.0.0.1:48921'+PATH)}={}){
  let stopped=false;
  // The simulator can take tens of seconds to acknowledge a route. Keeping
  // telemetry on its own schedule prevents the desktop marker from going stale.
  function repeat(task){
    let timer;
    async function tick(){
      if(stopped)return;
      let delay=interval;
      try{await task();}
      catch(_){delay=5000;}
      if(!stopped)timer=host.setTimeout(tick,delay);
    }
    timer=host.setTimeout(tick,0);
    return ()=>host.clearTimeout(timer);
  }
  const stopTelemetry=typeof readPosition==='function'?repeat(async()=>{
    const fix=readPosition();
    const response=await request('POST',{state:'position',fix:fix||null,version});
    if(response.status!==204)throw Error('SkyRoute telemetry unavailable');
  }):null;
  const stopRunways=typeof readRunways==='function'?repeat(async()=>{
    const result=await requestRunways('GET');
    if(result.status!==200||stopped||typeof result.text!=='string'||result.text.length>256)return;
    const job=JSON.parse(result.text);
    if(!airportCode(job?.code)||typeof job.id!=='string'||!UUID.test(job.id))return;
    async function read(reader){
      if(typeof reader!=='function')return null;
      let timer;
      try{
        return await Promise.race([
          Promise.resolve().then(()=>reader(job.code)),
          new Promise(resolve=>{timer=host.setTimeout(()=>resolve(null),4000);})
        ]);
      }catch(_){return null;}finally{host.clearTimeout(timer);}
    }
    const [strips,approaches]=await Promise.all([read(readRunways),read(readApproaches)]);
    if(!stopped)await requestRunways('POST',{id:job.id,code:job.code,strips:strips??null,approaches:approaches??null});
  }):null;
  const stopInspect=typeof inspect==='function'?repeat(async()=>{
    if(typeof host.RegisterViewListener!=='function'||typeof host.Coherent?.call!=='function')return;
    const next=await requestInspect('GET');
    if(next.status!==200||stopped||typeof next.text!=='string'||next.text.length>32768)return;
    const job=JSON.parse(next.text);
    if(typeof job?.id!=='string'||!UUID.test(job.id)||!job.plan)return;
    let result=null;
    try{result=await inspect(job.plan);}catch(_){}
    if(!stopped)await requestInspect('POST',{id:job.id,state:result?.state||'error',diagnostic:result?.diagnostic||null});
  }):null;
  const stopRoutes=repeat(async()=>{
      if(typeof send!=='function'||typeof host.RegisterViewListener!=='function'||typeof host.Coherent?.call!=='function')return;
      let exchange=request,next=await exchange('GET');
      if(next.status===204&&typeof readApproaches==='function'){
        exchange=requestApproach;
        next=await exchange('GET');
      }
      if(next.status!==200||stopped||typeof next.text!=='string'||next.text.length>32768)return;
      const job=JSON.parse(next.text);
      if(typeof job?.id!=='string'||!/^[a-f0-9-]{36}$/.test(job.id)||!job.plan)return;
      if((await exchange('POST',{id:job.id,state:'claim'})).status!==204||stopped)return;
      let state='error',diagnostic=null;
      try{
        const result=await send(job.plan);
        if(['broadcast','tablet-only','avionics-returned','avionics-different'].includes(result?.state))state=result.state;
        diagnostic=result?.diagnostic||null;
      }catch(error){diagnostic=error?.diagnostic||null;}
      // Never replay a claimed request, including if this final reply is lost.
      await exchange('POST',{id:job.id,state,diagnostic});
  });
  return ()=>{stopped=true;stopTelemetry?.();stopRunways?.();stopInspect?.();stopRoutes();};
}
module.exports={start};
