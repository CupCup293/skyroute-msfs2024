'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const route=require('../app/route.js');
const sim=require('../app/sim.js');
const handoff=require('../desktop/sim-handoff.cjs');
const journal=require('../desktop/journal.cjs');
const inbox=require('../efb/inbox.cjs');

const plan={from:{code:'UUEE',lat:55.97,lon:37.41},to:{code:'UUDL',lat:57.56,lon:40.16},
  via:[{lat:55.77,lon:40.21},{lat:55.83,lon:39.27}],rules:'IFR',alt:7000};
function fixture({tabletChanges,setupAvionics=true,omitListenerCall=false}={}){
  const events=new Map();
  let tablet,forwarded=0;
  const listener={
    on(type,action){events.set(type,action);},
    off(type){events.delete(type);}
  };
  function readAvionics(){
    if(!setupAvionics)return undefined;
    const mismatched={...tablet,destinationAirport:{ident:''},enroute:tablet.enroute.slice().reverse()};
    events.get('AvionicsRouteRequestResponse')?.(mismatched,42);
    return 42;
  }
  if(!omitListenerCall)listener.call=readAvionics;
  const host={setTimeout,clearTimeout,RegisterViewListener(name,ready){ready();return listener;},
    Coherent:{call(name,data){
      if(name==='SEND_ROUTE_TO_EFB'){tablet=tabletChanges?tabletChanges(data):data;return true;}
      if(name==='GET_EFB_ROUTE')return tablet;
      if(name==='SEND_ROUTE_TO_AVIONICS'){forwarded++;events.get('AvionicsRouteSync')?.(data);return true;}
      if(name==='REQUEST_AVIONICS_ROUTE')return readAvionics();
      throw Error(name);
    }}};
  return {host,events,forwarded:()=>forwarded};
}

test('tablet mismatch prevents transmitting a route without the destination',async()=>{
  const {host,forwarded}=fixture({tabletChanges:data=>({...data,destinationAirport:{ident:'KJFK'}})});
  const bridge=sim.createBridge(host);
  try{
    await assert.rejects(bridge.send(plan),error=>{
      assert.match(error.message,/ожидалось UUDL, получено KJFK/);
      assert.equal(error.diagnostic.code,'EFB_ROUTE_MISMATCH');
      assert.equal(error.diagnostic.stage,'tablet-readback');
      assert.deepEqual(error.diagnostic.mismatches,['DESTINATION']);
      assert.equal(error.diagnostic.tablet.destination,'KJFK');
      assert.equal(error.diagnostic.avionics,null);
      return true;
    });
    assert.equal(forwarded(),0);
  }finally{bridge.dispose();}
});

test('loopback and clipboard journal show whether UUDL was lost only in avionics',async()=>{
  const {host,events,forwarded}=fixture({omitListenerCall:true});
  const bridge=sim.createBridge(host);
  const logs=journal.create();
  const channel=handoff.start({port:0,record:logs.record,claimMs:1000,resultMs:3500});
  assert.equal(await channel.ready,true);
  async function request(method,body){
    const reply=await fetch('http://127.0.0.1:'+channel.address().port+handoff.PATH,{
      method,headers:{'X-SkyRoute-EFB':'1',Origin:handoff.ORIGIN,...(body?{'Content-Type':'application/json'}:{})},
      ...(body?{body:JSON.stringify(body)}:{})
    });
    return {status:reply.status,text:await reply.text()};
  }
  const stop=inbox.start(host,{request,interval:15,send:plan=>bridge.send(plan)});
  try{
    const reply=await channel.send(plan);
    assert.equal(reply.state,'avionics-different');
    assert.match(reply.message,/ожидалось UUDL, не получено/);
    const d=reply.diagnostic;
    assert.equal(d.code,'AVIONICS_ROUTE_MISMATCH');
    assert.equal(d.stage,'avionics-readback');
    assert.equal(d.expected.destination,'UUDL');
    assert.equal(d.tablet.destination,'UUDL');
    assert.equal(d.avionics.destination,null);
    assert.deepEqual(d.mismatches,['DESTINATION','LEG_ORDER_OR_POSITION']);
    assert.equal(d.firstDifferentLeg,1);
    assert.equal(forwarded(),1);
    assert.equal(events.size,0);
    const report=logs.report({version:'0.4.4',platform:'win32',packaged:true});
    assert.match(report,/route\.queued.*"destination":"UUDL"/);
    assert.match(report,/route\.claimed/);
    assert.match(report,/route\.result.*AVIONICS_ROUTE_MISMATCH/);
    assert.doesNotMatch(report,/(?:55\.77|40\.21|"lat"|"lon")/);
  }finally{stop();channel.close();bridge.dispose();}
});

test('diagnostic journal deduplicates transitions and bounds/redacts output',()=>{
  const log=journal.create({limit:3,clock:()=>new Date(0)});
  log.record('app.started');
  log.link('not-connected');
  log.link('not-connected');
  assert.equal(log.report().split('not-connected').length,2);
  log.record('route.queued',{operation:1,expected:{departure:'UUEE',destination:'UUDL',legs:2},path:'private-path'});
  log.record('route.result',{operation:1,state:'error',diagnostic:{code:'EFB_ROUTE_MISMATCH',stage:'tablet-readback',
    expected:{departure:'UUEE',destination:'private-path',legs:2,lat:40.55},
    mismatches:['DESTINATION','private-path'],extra:'private-path'
  }});
  const report=log.report({version:'0.4.4',platform:'win32',packaged:true});
  assert.doesNotMatch(report,/(?:app\.started|private-path|40\.55)/);
  assert.match(report,/EFB_ROUTE_MISMATCH/);
  assert.match(report,/"mismatches":\["DESTINATION"\]/);
});
