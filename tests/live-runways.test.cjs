'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {start}=require('../desktop/sim-handoff.cjs');
const {PATH,sanitize}=require('../desktop/runway-channel-data.cjs');
const {create,runwayStrip}=require('../efb/runways.cjs');
const atlas=require('../app/map-atlas.js');

const fixture={latitude:55.414,longitude:37.91,direction:131,length:2370,width:53,
  designation:'13-31',designatorCharPrimary:3,designatorCharSecondary:3,
  primaryThresholdLength:200,secondaryThresholdLength:100,lighting:2,secondaryClosed:true,surface:1};
const enumSdk={RunwaySurfaceType:{1:'Concrete'},RunwayUtils:{getDesignatorLetter:()=> 'C'}};
test('uses simulator runway bearings and dimensions, with true surface ends distinct from thresholds',()=>{
  const strip=runwayStrip(fixture,enumSdk);
  const geo=atlas.runwayGeometry(strip);
  assert.ok(strip[0]>fixture.latitude&&strip[1]<fixture.longitude);
  assert.ok(strip[2]<fixture.latitude&&strip[3]>fixture.longitude);
  assert.equal(geo.width,53);
  assert.equal(geo.publishedLength,2370);
  assert.equal(geo.thresholdA,200/2370);
  assert.equal(geo.thresholdB,1-100/2370);
  assert.equal(geo.first,'13C');
  assert.equal(geo.last,'31C');
  assert.equal(geo.closedB,true);
  assert.equal(geo.surface,'C');
  assert.equal(geo.fromMSFS,true);
  assert.deepEqual(geo.auxiliary,[]);
  assert.ok(Math.abs((strip[0]+strip[2])/2-fixture.latitude)<1e-5);
  assert.deepEqual(sanitize([strip]),[strip]);
  assert.deepEqual(sanitize([strip.slice(0,17)]),[strip.slice(0,17)]);
  assert.equal(sanitize([[...strip,{extra:'not part of protocol'}]]),null);
  const crossing=runwayStrip({...fixture,latitude:0,longitude:179.999,direction:90},enumSdk);
  assert.ok(crossing[1]>179.9&&crossing[3]<-179.9);
  assert.ok(atlas.mapRunways(crossing,{lat:0,lon:179.999,zoom:900},800,400).length);
});
test('requests only runway data with the SDK and keeps a definitive empty airport',async()=>{
  const calls=[];
  const sdk={...enumSdk,FacilityLoader:class{
    async getFacility(...args){calls.push(args);return {runways:[]};}
  },FacilityRepository:{getRepository:bus=>bus},ICAO:{value:(...args)=>args},
  FacilityType:{Airport:'APT'},AirportFacilityDataFlags:{Runways:2}};
  const read=create(sdk,{});
  assert.equal(await read('../x'),null);
  assert.deepEqual(await read('UUDD'),[]);
  assert.deepEqual(calls,[['APT',['A','','','UUDD'],2]]);
  assert.equal(create({},{}),null);
});
test('serves a correlated read-only runway reply, separately from route and telemetry',async t=>{
  const relay=start({port:0});t.after(()=>relay.close());
  assert.equal(await relay.ready,true);
  const url='http://127.0.0.1:'+relay.address().port+PATH;
  const headers={'X-SkyRoute-EFB':'1','Content-Type':'application/json'};
  assert.equal(await relay.runways('UUDD'),null);
  assert.equal((await fetch(url)).status,403);
  assert.equal((await fetch(url,{headers})).status,204);
  const a=relay.runways('UUDD'),b=relay.runways('UUDD');
  const job=await (await fetch(url,{headers})).json();
  assert.equal(job.code,'UUDD');
  assert.equal((await fetch(url,{headers})).status,204);
  const reply=body=>fetch(url,{method:'POST',headers,body:JSON.stringify(body)});
  assert.equal((await reply({...job,code:'UUDL',strips:[]})).status,409);
  assert.equal((await reply({...job,strips:[[]]})).status,400);
  const strip=runwayStrip(fixture,enumSdk);
  assert.equal((await reply({...job,strips:[strip]})).status,204);
  assert.deepEqual(await a,{source:'MSFS',strips:[strip]});
  assert.deepEqual(await b,{source:'MSFS',strips:[strip]});
  assert.equal((await reply({...job,strips:[]})).status,409);
  assert.equal(relay.position(),null);
});

test('MSFS overruns and blast pads are outside the runway and do not move its thresholds',()=>{
  const base=runwayStrip(fixture,enumSdk);
  const extended=runwayStrip({...fixture,primaryOverrunLength:125,primaryBlastpadLength:70,
    secondaryBlastpadLength:95},enumSdk);
  const r=atlas.runwayGeometry(extended), original=atlas.runwayGeometry(base);
  assert.deepEqual(r.tipA,original.tipA);
  assert.deepEqual(r.tipB,original.tipB);
  assert.equal(r.thresholdA,original.thresholdA);
  assert.equal(r.thresholdB,original.thresholdB);
  assert.equal(r.publishedLength,2370);
  assert.deepEqual(r.auxiliary.map(x=>x.kind),['overrun','blastpad','blastpad']);
  assert.ok(r.auxiliary[1].corners[1][0]>r.tipA[0]);
  assert.ok(r.auxiliary[2].corners[1][0]<r.tipB[0]);
  assert.deepEqual(sanitize([extended]),[extended]);
  assert.equal(sanitize([[...extended.slice(0,20),-1]]),null);
  const wet=runwayStrip({...fixture,surface:42,designation:'13A-31B'},{RunwaySurfaceType:{42:'Lake'}});
  assert.equal(wet[7],'W');
  assert.equal(wet[4],'13A');
  assert.equal(wet[5],'31B');
});
