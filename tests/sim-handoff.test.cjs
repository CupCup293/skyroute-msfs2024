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

test('telemetry continues throughout a pending route import and validates version and position',{timeout:4500},async()=>{
  const channel=start({port:0,claimMs:2000,resultMs:3500});
  assert.equal(await channel.ready,true);
  const known=request(channel);
  let stop,accept,started,claimed=false,forwarded=0,fixesWhileSending=0;
  let telemetryDuringSend;
  const sending=new Promise(resolve=>{started=resolve;});
  const telemetry=new Promise(resolve=>{telemetryDuringSend=resolve;});
  const completion=new Promise(resolve=>{accept=resolve;});
  try{
    assert.equal((await known('POST',{state:'position',fix:null,version:'0.4.4'})).status,204);
    assert.equal(channel.contact(),'waiting-flight');
    assert.equal(channel.pluginVersion(),'0.4.4');
    assert.equal((await known('POST',{state:'position',fix:{lat:91,lon:20},version:'9.0.0'})).status,400);
    assert.equal(channel.pluginVersion(),'0.4.4');
    await known('POST',{state:'position',fix:{lat:0,lon:0}});
    assert.equal(channel.position(),null);
    assert.equal(channel.pluginVersion(),'');
    let n=0;
    stop=inbox.start({setTimeout,clearTimeout,RegisterViewListener(){},Coherent:{call(){}}},{
      request:async(method,body)=>{
        const reply=await known(method,body);
        if(claimed&&body?.state==='position'&&reply.status===204&&++fixesWhileSending===3)telemetryDuringSend();
        return reply;
      },
      interval:25,version:'0.4.4',readPosition:()=>({lat:52+ ++n/1000,lon:21,heading:34,verticalMps:-3,onGround:false,touchdownMps:1.2}),
      async send(received){
        claimed=true;forwarded++;
        assert.equal(received.to.code,'EPKK');
        assert.equal(received.arrivalRunway,'25');
        started();
        await completion;
        return {state:'avionics-returned'};
      }
    });
    const result=channel.send({...plan,arrivalRunway:'25'});
    await sending;
    await telemetry;
    assert.equal(forwarded,1);
    assert.equal(channel.position().pluginVersion,'0.4.4');
    assert.equal(channel.position().verticalMps,-3);
    assert.equal(channel.position().onGround,false);
    assert.equal(channel.position().touchdownMps,1.2);
    assert.ok(channel.position().lat>52.002);
    accept();
    assert.equal((await result).state,'avionics-returned');
  } finally {accept();stop?.();channel.close();}
});
