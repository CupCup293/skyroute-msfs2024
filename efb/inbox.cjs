'use strict';
const endpoint='http://127.0.0.1:48921/skyroute/v1/route';

function xhr(host,method,body){
  return new Promise((resolve,reject)=>{
    const req=new host.XMLHttpRequest();
    req.open(method,endpoint,true);
    req.timeout=2000;
    req.setRequestHeader('X-SkyRoute-EFB','1');
    if(body)req.setRequestHeader('Content-Type','application/json');
    req.onload=()=>resolve({status:req.status,text:req.responseText});
    req.onerror=req.ontimeout=()=>reject(Error('SkyRoute для Windows недоступен.'));
    req.send(body?JSON.stringify(body):null);
  });
}

function start(host,{request=(method,body)=>xhr(host,method,body),interval=1500,send,readPosition,version}={}){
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
  const stopRoutes=repeat(async()=>{
      if(typeof send!=='function'||typeof host.RegisterViewListener!=='function'||typeof host.Coherent?.call!=='function')return;
      const next=await request('GET');
      if(next.status!==200||stopped||typeof next.text!=='string'||next.text.length>32768)return;
      const job=JSON.parse(next.text);
      if(typeof job?.id!=='string'||!/^[a-f0-9-]{36}$/.test(job.id)||!job.plan)return;
      if((await request('POST',{id:job.id,state:'claim'})).status!==204||stopped)return;
      let state='error',diagnostic=null;
      try{
        const result=await send(job.plan);
        if(['broadcast','tablet-only','avionics-returned','avionics-different'].includes(result?.state))state=result.state;
        diagnostic=result?.diagnostic||null;
      }catch(error){diagnostic=error?.diagnostic||null;}
      // Never replay a claimed request, including if this final reply is lost.
      await request('POST',{id:job.id,state,diagnostic});
  });
  return ()=>{stopped=true;stopTelemetry?.();stopRoutes();};
}
module.exports={start};
