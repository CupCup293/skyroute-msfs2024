'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {start,ORIGIN,PATH}=require('../desktop/sim-handoff.cjs');
const inbox=require('../efb/inbox.cjs');
const sim=require('../app/sim.js');
const route=require('../app/route.js');

const plan={from:{code:'EPWA',lat:52.166,lon:20.967},to:{code:'EPKK',lat:50.078,lon:19.785},
  via:[{lat:51.38,lon:20.6}],rules:'IFR',alt:7000};
function request(channel,origin=ORIGIN,version='1'){
  return async(method,body)=>{
    const response=await fetch('http://127.0.0.1:'+channel.address().port+PATH,{
      method,headers:{Origin:origin,'X-SkyRoute-EFB':version,...(body?{'Content-Type':'application/json'}:{})},
      ...(body?{body:JSON.stringify(body)}:{})
    });
    return {status:response.status,text:await response.text()};
  };
}
test('local handoff rejects outside origins and dispatches at most once without the tablet view',async()=>{
  const channel=start({port:0,claimMs:2000,resultMs:2000});
  assert.equal(await channel.ready,true);
  assert.equal(channel.address().address,'127.0.0.1');
  let loaded, forwarded=0, callback;
  const host={setTimeout,clearTimeout,RegisterViewListener(name,ready){
    assert.equal(name,'JS_LISTENER_PLANNEDROUTE');ready();
    return {on(event,fn){assert.equal(event,'AvionicsRouteSync');callback=fn;},off(){callback=null;}};
  },Coherent:{call(name,data){
    if(name==='SEND_ROUTE_TO_EFB'){loaded=data;return true;}
    if(name==='GET_EFB_ROUTE')return loaded;
    if(name==='SEND_ROUTE_TO_AVIONICS'){forwarded++;callback(data);return true;}
    throw Error(name);
  }}};
  const known=request(channel);
  let stopA,stopB;
  try{
    await assert.rejects(channel.send({...plan,alt:0}),/высоту/);
    const result=channel.send(plan);
    assert.equal((await request(channel,'https://poc.example')('GET')).status,403);
    assert.equal((await request(channel,'null')('GET')).status,403);
    assert.equal((await request(channel,ORIGIN,'wrong')('GET')).status,403);
    const send=async p=>{const bridge=sim.createBridge(host);try{return await bridge.send(p);}finally{bridge.dispose();}};
    stopA=inbox.start(host,{request:known,send,interval:10});
    stopB=inbox.start(host,{request:known,send,interval:10});
    assert.equal((await result).state,'broadcast');
    assert.equal(forwarded,1);
    assert.deepEqual(loaded,route.toSimRoute(plan));
    assert.equal((await known('GET')).status,204);
  }finally{stopA?.();stopB?.();channel.close();}
});
test('unclaimed routes expire rather than being sent later',async()=>{
  const channel=start({port:0,claimMs:60});
  try{
    assert.equal((await channel.send(plan)).state,'error');
    assert.equal((await request(channel)('GET')).status,204);
  }finally{channel.close();}
});
