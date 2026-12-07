'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const route=require('../app/route.js');
const sim=require('../app/sim.js');
const plan={from:{code:'UUDD',lat:55.4088,lon:37.9063},to:{code:'UUDL',lat:57.5607,lon:40.1574},
  via:[{lat:57,lon:40}],alt:6500,rules:'IFR',arrivalRunway:'5R'};
test('MSFS route keeps destination, intermediate fix and explicitly chosen arrival runway',()=>{
  const data=route.toSimRoute(plan);
  assert.equal(data.destinationAirport.ident,'UUDL');
  assert.equal(data.enroute.length,1);
  assert.deepEqual(data.destinationRunway,{__Type:'JS_RunwayIdentifier',number:'05',designator:'R'});
  assert.match(route.toEfbPln(plan),/<ArrivalDetails>[\s\S]*?<RunwayNumberFP>5<\/RunwayNumberFP>[\s\S]*?<RunwayDesignatorFP>RIGHT/);
  assert.equal(sim.sameRoute(data,structuredClone(data)),true);
  assert.equal(sim.sameRoute(data,{...data,destinationRunway:{number:'',designator:''}}),false);
  assert.equal(sim.sameRoute(data,{...data,destinationAirport:{ident:''}}),false);
  assert.throws(()=>route.toSimRoute({...plan,arrivalRunway:'50R'}),/ВПП/);
});
test('route verification correlates a returned avionics route without treating broadcast as active',async()=>{
  let current;
  const callbacks=new Map();
  const listener={on:(name,fn)=>callbacks.set(name,fn),off:name=>callbacks.delete(name),
    call(name){
      assert.equal(name,'REQUEST_AVIONICS_ROUTE');
      const unexpected={...current,destinationAirport:{ident:''}};
      callbacks.get('AvionicsRouteRequestResponse')(unexpected,7);
      callbacks.get('AvionicsRouteRequestResponse')(current,8);
      return 8;
    }};
  const host={RegisterViewListener(name,ready){ready();return listener;},Coherent:{call(name,data){
    if(name==='SEND_ROUTE_TO_EFB'){current=data;return true;}
    if(name==='GET_EFB_ROUTE')return current;
    if(name==='SEND_ROUTE_TO_AVIONICS'){callbacks.get('AvionicsRouteSync')(data);return true;}
    throw Error(name);
  }}};
  const bridge=sim.createBridge(host);
  try{assert.equal((await bridge.send(plan)).state,'avionics-returned');}
  finally{bridge.dispose();}
});
