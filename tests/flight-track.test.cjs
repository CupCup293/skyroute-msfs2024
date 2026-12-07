'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {tracker}=require('../app/flight-track.js');
const R=require('../app/route.js');
const fix=(lon,more={})=>({lat:52,lon,groundMps:60,aglM:400,mslM:550,paused:false,...more});
test('track records altitude and ground profile, averages airborne samples and excludes taxi',()=>{
  const trail=tracker(R.distance);
  trail.feed(fix(20,{aglM:0}),1000);
  trail.feed(fix(20.001,{aglM:0}),2000);
  assert.equal(trail.stats().averageKt,null);
  trail.feed(fix(20.002),3000);
  trail.feed(fix(20.003,{groundMps:80}),4000);
  assert.ok(Math.abs(trail.stats().averageKt-70*3600/1852)<.01);
  assert.equal(trail.points().at(-1).terrainM,150);
  assert.ok(trail.stats().distanceNm>0);
});
test('teleport and loss of signal break the polyline without adding false distance',()=>{
  const trail=tracker(R.distance);
  trail.feed(fix(20),1000);trail.feed(fix(20.002),2000);
  const old=trail.stats().distanceNm;
  trail.feed(fix(80),3000);
  assert.equal(trail.stats().distanceNm,old);
  assert.equal(trail.points().at(-1).section,1);
  trail.feed(null,4000);trail.feed(fix(81),5000);
  assert.equal(trail.points().at(-1).section,2);
  trail.reset();assert.equal(trail.stats().averageKt,null);assert.equal(trail.points().length,0);
});
