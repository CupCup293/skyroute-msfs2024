'use strict';
const http=require('node:http');
const {randomUUID}=require('node:crypto');
const route=require('../app/route.js');
const sim=require('../app/sim.js');
const runway=require('./runway-channel-data.cjs');

const PORT=48921;
const HEADER='x-skyroute-efb';
const ORIGIN='coui://html_ui';
const PATH='/skyroute/v1/route';
const states=Object.freeze({
  broadcast:{state:'broadcast',message:'MSFS разослал маршрут в авионику. Сверь точки в FMS.'},
  'avionics-returned':{state:'avionics-returned',message:'Авионика вернула переданный маршрут. Активность маршрута сверяй в FMC.'},
  'avionics-different':{state:'avionics-different',message:'Авионика вернула другой маршрут. Проверь назначение и последний участок в FMC.'},
  'tablet-only':{state:'tablet-only',message:'Маршрут принят планшетом, но передача в авионику не подтверждена.'},
  error:{state:'error',message:'Плагин не смог подтвердить импорт маршрута в MSFS.'}
});
function snapshot(plan){
  const point=p=>({lat:p?.lat,lon:p?.lon});
  const airport=p=>({...point(p),code:typeof p?.code==='string'?p.code:''});
  if(!Array.isArray(plan?.via)||plan.via.length>route.MAX_WAYPOINTS)throw Error('Неверные точки маршрута.');
  return route.validate({from:airport(plan.from),to:airport(plan.to),via:plan.via.map(point),alt:plan.alt,rules:plan.rules,
    ...(plan.arrivalRunway?{arrivalRunway:route.arrivalRunway(plan.arrivalRunway)}:{})});
}
function start({port=PORT,claimMs=8000,resultMs=45000,record=()=>{}}={}){
  let pending=null,closed=false,lastPosition=null,lastPositionTime=0,lastContact=0,lastHeartbeat=0,pluginVersion='',sequence=0;
  let lastRunwayPoll=0;
  const runwayJobs=new Map();
  function finishRunways(job,result){
    if(runwayJobs.get(job.id)!==job)return;
    runwayJobs.delete(job.id);
    clearTimeout(job.timer);
    job.resolve(result);
  }
  function settle(result){
    if(!pending)return;
    const job=pending;pending=null;clearTimeout(job.timer);
    const reply=sim.normalizeDiagnostic(result.diagnostic);
    const intended=reply?.expected;
    const matches=intended&&job.expected&&intended.departure===job.expected.departure&&intended?.destination===job.expected?.destination&&
      intended?.legs===job.expected?.legs;
    const expected=matches?{...job.expected,arrivalRunway:job.expected.arrivalRunway||intended.arrivalRunway,
      arrival:intended.arrival,approach:intended.approach}:job.expected;
    const diagnostic=sim.normalizeDiagnostic({...reply,expected});
    const message=(diagnostic?.code==='AVIONICS_EMPTY_ROUTE'
      ?'Планшет принял план, но авионика вернула пустой маршрут. Проверь DEST в FMC.'
      :result.message)+sim.destinationHint(diagnostic);
    record('route.result',{operation:job.operation,state:result.state,diagnostic});
    job.resolve({...result,message,diagnostic});
  }
  const server=http.createServer({requestTimeout:3000,headersTimeout:3000,maxHeaderSize:4096},(req,res)=>{
    const origin=req.headers.origin;
    const actualPort=server.address()?.port;
    function reply(status,body){
      res.statusCode=status;
      res.setHeader('Cache-Control','no-store');
      res.setHeader('X-Content-Type-Options','nosniff');
      res.setHeader('Content-Type','application/json; charset=utf-8');
      if(origin===ORIGIN)res.setHeader('Access-Control-Allow-Origin',ORIGIN);
      res.end(body===undefined?undefined:JSON.stringify(body));
    }
    const isRunways=req.url===runway.PATH;
    if((req.url!==PATH&&!isRunways)||req.headers.host!=='127.0.0.1:'+actualPort||
      (origin!==undefined&&origin!==ORIGIN))return reply(403);
    if(req.method==='OPTIONS'&&origin===ORIGIN){
      res.setHeader('Access-Control-Allow-Methods','GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers','Content-Type, X-SkyRoute-EFB');
      if(req.headers['access-control-request-private-network']==='true')
        res.setHeader('Access-Control-Allow-Private-Network','true');
      return reply(204);
    }
    // A regular web page cannot put this header on a cross-origin simple request.
    if(req.headers[HEADER]!=='1')return reply(403);
    if(req.method==='GET'){
      if(isRunways){
        lastRunwayPoll=Date.now();
        const job=Array.from(runwayJobs.values()).find(item=>!item.sent);
        if(!job)return reply(204);
        job.sent=true;
        return reply(200,{id:job.id,code:job.code});
      }
      lastContact=Date.now();
      const job=pending;
      if(!job||job.claimed)return reply(204);
      return reply(200,{id:job.id,plan:job.plan});
    }
    if(req.method!=='POST'||req.headers['content-type']!=='application/json')return reply(405);
    req.setEncoding('utf8');
    let body='',invalid=false;
    req.on('error',()=>{});
    req.on('data',part=>{
      if(invalid)return;
      body+=part;
      if(body.length>(isRunways?16384:1024)){invalid=true;reply(413);}
    });
    req.on('end',()=>{
      if(invalid)return;
      let message;
      try{message=JSON.parse(body);}catch(_){return reply(400);}
      if(isRunways){
        const job=runwayJobs.get(message?.id);
        if(!job?.sent||job.code!==message.code)return reply(409);
        const strips=message.strips===null?null:runway.sanitize(message.strips);
        if(message.strips!==null&&strips===null)return reply(400);
        finishRunways(job,strips===null?null:{source:'MSFS',strips});
        return reply(204);
      }
      if(message?.state==='position'){
        const f=message.fix;
        if(f!==null&&(!Number.isFinite(f?.lat)||!Number.isFinite(f?.lon)||Math.abs(f.lat)>90||Math.abs(f.lon)>180))return reply(400);
        pluginVersion=typeof message.version==='string'&&/^\d{1,3}\.\d{1,3}\.\d{1,3}(?:-preview\.\d{1,3})?$/.test(message.version)?message.version:'';
        if(f===null||(f.lat===0&&f.lon===0)){lastContact=lastHeartbeat=Date.now();lastPosition=null;return reply(204);}
        const limit=(v,min,max)=>Number.isFinite(v)&&v>=min&&v<=max?v:null;
        lastPosition={lat:f.lat,lon:f.lon,heading:limit(f.heading,0,360),groundMps:limit(f.groundMps,0,1800),
          mslM:limit(f.mslM,-1500,100000),aglM:limit(f.aglM,-10,100000),source:'MSFS',pluginVersion};
        lastContact=lastHeartbeat=lastPositionTime=Date.now();return reply(204);
      }
      const job=pending;
      if(!job||message?.id!==job.id)return reply(409);
      if(message.state==='claim'){
        if(job.claimed)return reply(409);
        job.claimed=true;
        record('route.claimed',{operation:job.operation,pluginVersion});
        clearTimeout(job.timer);
        job.timer=setTimeout(()=>settle({state:'error',message:'MSFS принял запрос, но результат не дошёл. Проверь FMS перед повторной отправкой.',diagnostic:{code:'PLUGIN_RESULT_TIMEOUT',stage:'handoff'}}),resultMs);
        return reply(204);
      }
      if(!job.claimed||!Object.prototype.hasOwnProperty.call(states,message.state))return reply(409);
      const diagnostic=sim.normalizeDiagnostic(message.diagnostic)||
        {code:'PLUGIN_RESULT_UNDETAILED',stage:'handoff'};
      settle({...states[message.state],diagnostic});
      return reply(204);
    });
  });
  const ready=new Promise(resolve=>{
    server.once('error',()=>resolve(false));
    server.listen({host:'127.0.0.1',port,exclusive:true},()=>resolve(true));
  });
  server.on('error',()=>{});
  return {
    ready,address:()=>server.address(),
    position:()=>!closed&&Date.now()-lastPositionTime<=6500?lastPosition:null,
    pluginVersion:()=>Date.now()-lastHeartbeat<=10000?pluginVersion:'',
    contact:()=>{
      const now=Date.now();
      if(lastHeartbeat&&now-lastHeartbeat<=10000)return 'waiting-flight';
      if(lastContact&&now-lastContact<=10000)return 'waiting-data';
      return 'not-connected';
    },
    async runways(code){
      if(!runway.airportCode(code)||!await ready||closed||!lastRunwayPoll||Date.now()-lastRunwayPoll>12000)return null;
      const duplicate=Array.from(runwayJobs.values()).find(job=>job.code===code);
      if(duplicate)return duplicate.promise;
      if(runwayJobs.size>=6)return null;
      const job={id:randomUUID(),code,sent:false};
      job.promise=new Promise(resolve=>{job.resolve=resolve;});
      job.timer=setTimeout(()=>finishRunways(job,null),7000);
      runwayJobs.set(job.id,job);
      return job.promise;
    },
    async send(plan){
      let validated;
      try{validated=snapshot(plan);}
      catch(error){record('route.rejected',{code:'ROUTE_INVALID'});throw error;}
      const expected=sim.shape(route.toSimRoute(validated));
      if(!await ready||closed){
        record('route.rejected',{code:'DESKTOP_CHANNEL_UNAVAILABLE',expected});
        throw Error('Локальный канал MSFS недоступен. Перезапусти SkyRoute.');
      }
      if(pending){
        record('route.rejected',{code:'ROUTE_BUSY',expected});
        throw Error('Маршрут уже передаётся.');
      }
      return new Promise(resolve=>{
        const timer=setTimeout(()=>settle({state:'error',message:'Плагин MSFS не ответил. Проверь, что симулятор запущен с новым плагином SkyRoute и полёт открыт.',diagnostic:{code:'PLUGIN_UNREACHABLE',stage:'handoff'}}),claimMs);
        const operation=++sequence;
        pending={id:randomUUID(),plan:validated,expected,operation,claimed:false,resolve,timer};
        record('route.queued',{operation,expected});
      });
    },
    close(){
      closed=true;settle({state:'error',message:'SkyRoute закрыт.',diagnostic:{code:'BRIDGE_CLOSED',stage:'handoff'}});
      for(const job of runwayJobs.values())finishRunways(job,null);
      server.close();server.closeAllConnections?.();
    }
  };
}
module.exports={start,PORT,ORIGIN,PATH};
