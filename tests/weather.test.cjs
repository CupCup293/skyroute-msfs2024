const test=require('node:test');
const assert=require('node:assert/strict');
const R=require('../app/route.js');
const {weatherService}=require('../desktop/weather.cjs');
const read=s=>R.metarWind('METAR EPKK 121200Z '+s,'EPKK');
const strip=[0,0,0,0.02,'09','27'];
test('METAR station, gusts, conversion and trend isolation',()=>{
  const w=read('AUTO 27010G15MPS');
  assert.ok(Math.abs(w.speed-19.44)<0.01);
  assert.ok(Math.abs(w.gust-29.16)<0.01);
  assert.equal(read('CAVOK TEMPO 09012KT'),null);
  assert.equal(read('37010KT'),null);
  assert.equal(R.metarWind('EPWA 121200Z 09010KT','EPKK'),null);
});
test('true runway bearings and closure flags',()=>{
  const w=read('30010KT');
  const rows=R.runwayWinds([strip],w);
  assert.equal(rows[0].id,'27');
  assert.ok(Math.abs(rows[0].cross-5)<1e-6);
  assert.ok(rows[1].head<0);
  const closed=strip.slice();closed[15]=1;
  assert.deepEqual(R.runwayWinds([closed],w).map(r=>r.id),['09']);
});
test('calm and variable wind have no preferred end',()=>{
  for(const s of ['00000KT','VRB03KT','25010KT 200V300']){
    assert.ok(read(s));
    assert.deepEqual(R.runwayWinds([strip],read(s)),[]);
  }
});
test('request validates station, rate limits and rejects old data',async()=>{
  let now=10000000;
  const get=weatherService(async url=>{
    assert.equal(url,'https://aviationweather.gov/api/data/metar?format=json&ids=EPKK');
    return {ok:true,json:async()=>[{icaoId:'EPKK',obsTime:10000,rawOb:'EPKK 121200Z 27010KT'}]};
  },()=>now);
  assert.equal((await get('EPKK&')).status,'invalid');
  assert.equal((await get('EPKK')).status,'ok');
  assert.equal((await get('EPKK')).status,'wait');
  now+=7300000;
  assert.equal((await get('EPKK')).status,'stale');
});
