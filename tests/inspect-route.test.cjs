'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const route=require('../app/route.js');
const sim=require('../app/sim.js');
const {start,PATH,INSPECT_PATH}=require('../desktop/sim-handoff.cjs');

const plan={from:{code:'UUDD',lat:55.414,lon:37.91},to:{code:'UUDL',lat:57.56,lon:40.16},
  via:[{lat:56,lon:39},{lat:56,lon:40}],alt:6500,rules:'IFR'};

function harness(efb,avionics){
  const events=new Map(),calls=[];
  const host={
    RegisterViewListener(name,next){
      assert.equal(name,'JS_LISTENER_PLANNEDROUTE');
      queueMicrotask(next);
      return {on:(key,cb)=>events.set(key,cb),off:key=>events.delete(key)};
    },
    Coherent:{
      async call(name){
        calls.push(name);
        if(name==='GET_EFB_ROUTE')return efb;
        if(name==='REQUEST_AVIONICS_ROUTE'){
          events.get('AvionicsRouteRequestResponse')?.(avionics,18);
          return 18;
        }
        throw new Error('A read-only check must never write the route');
      }
    }
  };
  return {bridge:sim.createBridge(host),calls,events};
}
test('check reads the current tablet and instrument without dispatching a route',async t=>{
  const wanted=route.toSimRoute(plan);
  const h=harness(wanted,wanted);t.after(()=>h.bridge.dispose());
  const r=await h.bridge.inspect(plan);
  assert.equal(r.diagnostic.code,'AVIONICS_ROUTE_MATCHED');
  assert.equal(r.diagnostic.avionics.destination,'UUDL');
  assert.deepEqual(h.calls,['GET_EFB_ROUTE','REQUEST_AVIONICS_ROUTE']);
  assert.equal(h.events.size,0);
});
test('check distinguishes the wrong EFB plan while reading the aircraft independently',async t=>{
  const h=harness(route.toSimRoute({...plan,to:{code:'UUEE',lat:55.97,lon:37.41}}),route.toSimRoute(plan));
  t.after(()=>h.bridge.dispose());
  const r=await h.bridge.inspect(plan);
  assert.equal(r.diagnostic.code,'EFB_ROUTE_MISMATCH');
  assert.ok(r.diagnostic.mismatches.includes('DESTINATION'));
  assert.equal(r.diagnostic.avionics.destination,'UUDL');
  assert.equal(r.diagnostic.avionicsTerminal,'matched');
  assert.deepEqual(h.calls,['GET_EFB_ROUTE','REQUEST_AVIONICS_ROUTE']);
});
test('read-only desktop check has its own queue, inaccessible to a legacy send client',async t=>{
  const relay=start({port:0});t.after(()=>relay.close());
  assert.equal(await relay.ready,true);
  const base='http://127.0.0.1:'+relay.address().port;
  const headers={'X-SkyRoute-EFB':'1','Content-Type':'application/json'};
  const pending=relay.inspect(plan);
  assert.equal((await fetch(base+PATH,{headers})).status,204);
  const queued=await (await fetch(base+INSPECT_PATH,{headers})).json();
  assert.equal(queued.plan.to.code,'UUDL');
  assert.equal((await fetch(base+INSPECT_PATH,{headers})).status,204);
  const result=async body=>fetch(base+INSPECT_PATH,{method:'POST',headers,body:JSON.stringify(body)});
  assert.equal((await result({state:'error',id:'bad'})).status,409);
  const wanted=sim.shape(route.toSimRoute(plan));
  assert.equal((await result({id:queued.id,state:'broadcast',diagnostic:{code:'AVIONICS_EMPTY_ROUTE',
    stage:'avionics-readback',expected:wanted,tablet:wanted,avionics:{legs:0}}})).status,204);
  const read=await pending;
  assert.equal(read.diagnostic.code,'AVIONICS_EMPTY_ROUTE');
  assert.equal(read.diagnostic.tablet.destination,'UUDL');
  assert.equal(read.diagnostic.avionics.destination,null);
  assert.equal((await fetch(base+PATH,{headers})).status,204);
});

test('last point is not inferred from the destination or an unrecognized fix',()=>{
  const wanted=route.toSimRoute(plan),legs=wanted.enroute;
  const diagnose=enroute=>sim.terminalPoint(wanted,{...wanted,enroute});
  assert.equal(diagnose([legs[0]]),'missing');
  assert.equal(diagnose([...legs,{fixIcao:wanted.destinationAirport}]),'matched');
  assert.equal(diagnose([legs[1],legs[0]]),'earlier');
  assert.equal(diagnose([legs[0],{hasLatLon:false,fixIcao:{type:'W',ident:'ABC'}}]),'unavailable');
  assert.equal(diagnose([legs[0],{...legs[1],lon:legs[1].lon+1}]),'different');
  assert.equal(diagnose(undefined),'unavailable');
  assert.equal(sim.terminalPoint({...wanted,enroute:[]},wanted),'none');
});
