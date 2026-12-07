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
  let stopped=false,timer,retryDelay=interval;
  const schedule=()=>{if(!stopped)timer=host.setTimeout(tick,retryDelay);};
  async function tick(){
    try{
      if(stopped)return;
      if(typeof readPosition==='function'){
        const fix=readPosition();
        await request('POST',{state:'position',fix:fix||null,version});
        retryDelay=interval;
      }
      if(typeof host.RegisterViewListener!=='function'||typeof host.Coherent?.call!=='function')return;
      const next=await request('GET');
      if(next.status!==200||stopped||typeof next.text!=='string'||next.text.length>32768)return;
      const job=JSON.parse(next.text);
      if(typeof job?.id!=='string'||!/^[a-f0-9-]{36}$/.test(job.id)||!job.plan)return;
      if((await request('POST',{id:job.id,state:'claim'})).status!==204||stopped)return;
      let state='error';
      try{
        const result=await send(job.plan);
        if(['broadcast','tablet-only','avionics-returned','avionics-different'].includes(result?.state))state=result.state;
      }catch(_){}
      // Never replay a claimed request, including if this final reply is lost.
      await request('POST',{id:job.id,state});
    }catch(_){retryDelay=5000;}finally{schedule();}
  }
  schedule();
  return ()=>{stopped=true;if(timer!==undefined)host.clearTimeout(timer);};
}
module.exports={start};
