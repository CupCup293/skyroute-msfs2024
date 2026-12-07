'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const map=require('../app/map-layers.js');
const route=require('../app/route.js');

test('track crosses the date line at both edges on a global map',()=>{
  const points=[{lat:10,lon:179},{lat:10,lon:-179}];
  const lines=map.wrappedTrack(points,{lat:10,lon:0,zoom:1},360,180,route.wrapLon);
  assert.deepEqual(lines,[[[-1,90],[1,90]],[[359,90],[361,90]]]);
  assert.deepEqual(map.wrappedTrack(points,{lat:10,lon:179,zoom:6},360,180,route.wrapLon),[[[180,90],[192,90]]]);
});
test('date-line ruler measures the short arc and omits bearing for identical points',()=>{
  const a={lat:0,lon:179}, b={lat:0,lon:-179};
  const outward=map.rulerStats(a,b,route), inward=map.rulerStats(b,a,route);
  assert.ok(Math.abs(outward.nm-120.08)<0.02);
  assert.ok(Math.abs(outward.km-222.39)<0.05);
  assert.equal(outward.bearing,90);
  assert.equal(inward.bearing,270);
  assert.deepEqual(map.rulerStats(a,a,route),{nm:0,km:0,bearing:null});
  assert.equal(map.rulerStats(null,a,route),null);
});
