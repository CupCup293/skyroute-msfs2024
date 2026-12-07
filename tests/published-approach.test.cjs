'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const route=require('../app/route.js');
const {create}=require('../efb/approaches.cjs');
const {createBridge}=require('../app/sim.js');
const {start,PATH,APPROACH_PATH}=require('../desktop/sim-handoff.cjs');
const entry={type:'ILS',runway:'31C',suffix:'Z'};
const plan={from:{code:'UUDD',lat:55.414,lon:37.91},to:{code:'UUDL',lat:57.56,lon:40.16},via:[],alt:6500,rules:'IFR',arrivalApproach:entry};

test('loads only simulator approach data and emits supported, deduplicated IDs',async()=>{
  const seen=[];
  const sdk={FacilityLoader:class{
    getFacility(...args){
      seen.push(args);
      const data={type:'ILS',runway:{number:'31',designator:'C'},suffix:'Z'};
      return {approaches:[data,data,{type:'RNAV',runway:{number:'',designator:''},suffix:''}]};
    }
  },FacilityRepository:{getRepository:bus=>bus},ICAO:{value:(...p)=>p},
    FacilityType:{Airport:'A'},AirportFacilityDataFlags:{Approaches:1},ApproachUtils:{getIdentifier:r=>r}};
  assert.deepEqual(await create(sdk,{})('UUDL'),[entry]);
  assert.deepEqual(seen,[['A',['A','','','UUDL'],1]]);
  assert.equal(create({...sdk,ApproachUtils:null},{}),null);
  assert.throws(()=>route.validate({...plan,arrivalRunway:'01'}),/совместимый/);
});

test('unsupported selected approach cannot change the EFB',async t=>{
  const calls=[];
  const host={RegisterViewListener(name,next){queueMicrotask(next);return {};},
    Coherent:{async call(name){calls.push(name);}}};
  const link=createBridge(host,{getApproaches:async()=>[]});
  t.after(()=>link.dispose());
  await assert.rejects(link.send(plan),err=>err.diagnostic?.code==='APPROACH_NOT_AVAILABLE');
  assert.deepEqual(calls,[]);
});

test('sends an exact published instrument approach and no synthetic route points',async t=>{
  const calls=[],events=new Map();
  let incoming;
  const host={
    RegisterViewListener(name,next){queueMicrotask(next);return {on:(key,cb)=>events.set(key,cb),off:key=>events.delete(key)};},
    Coherent:{async call(name,arg){
      calls.push(name);
      if(name==='SEND_ROUTE_TO_EFB'){incoming=arg;return true;}
      if(name==='GET_EFB_ROUTE')return incoming;
      if(name==='SEND_ROUTE_TO_AVIONICS'){events.get('AvionicsRouteSync')?.(arg);return true;}
      if(name==='REQUEST_AVIONICS_ROUTE'){events.get('AvionicsRouteRequestResponse')?.(incoming,9);return 9;}
    }}
  };
  const link=createBridge(host,{getApproaches:async code=>code==='UUDL'?[entry]:[]});
  t.after(()=>link.dispose());
  const outcome=await link.send(plan);
  assert.equal(outcome.state,'avionics-returned');
  assert.equal(incoming.destinationAirport.ident,'UUDL');
  assert.equal(incoming.approach.type,'ILS');
  assert.equal(incoming.approach.suffix,'Z');
  assert.equal(incoming.approach.runway.designator,'C');
  assert.equal(incoming.destinationRunway.number,'31');
  assert.equal(incoming.approachTransition,'');
  assert.deepEqual(incoming.enroute,[]);
});

test('a legacy desktop client never receives a send with an explicit approach',async t=>{
  const relay=start({port:0});t.after(()=>relay.close());
  assert.equal(await relay.ready,true);
  const base='http://127.0.0.1:'+relay.address().port;
  const headers={'X-SkyRoute-EFB':'1','Content-Type':'application/json'};
  const queued=relay.send(plan);
  assert.equal((await fetch(base+PATH,{headers})).status,204);
  const job=await (await fetch(base+APPROACH_PATH,{headers})).json();
  assert.deepEqual(job.plan.arrivalApproach,entry);
  const settle=(path,state)=>fetch(base+path,{method:'POST',headers,body:JSON.stringify({id:job.id,state})});
  assert.equal((await settle(PATH,'claim')).status,409);
  assert.equal((await settle(APPROACH_PATH,'claim')).status,204);
  assert.equal((await settle(APPROACH_PATH,'error')).status,204);
  assert.equal((await queued).state,'error');
});
