'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const L=require('../app/map-layers.js');
const R=require('../app/route.js');
require('../data/map-geography.js');

test('offline geography is small, well formed and does not jump across the date line',()=>{
  const geo=globalThis.SkyGeography;
  assert.ok(geo.lines.length>250);
  assert.ok(geo.labels.some(x=>x[0]==='Польша'));
  assert.ok(geo.labels.every(([name,lon,lat,rank])=>typeof name==='string'&&
    Number.isFinite(lon)&&Math.abs(lon)<=180&&Number.isFinite(lat)&&Math.abs(lat)<78&&Number.isFinite(rank)));
  for(const line of geo.lines){
    assert.ok(line.length>=2);
    for(let i=0;i<line.length;i++){
      const [x,y]=line[i];
      assert.ok(Math.abs(x)<=180&&Math.abs(y)<=90);
      if(i)assert.ok(Math.abs(x-line[i-1][0])<=180);
    }
  }
});
test('layer settings restore locally and reject unknown or malformed values',()=>{
  let raw='{"airports":"everything","grid":false,"borders":4}';
  const storage={getItem:()=>raw,setItem:(_,s)=>{raw=s;}};
  const initial=L.load(storage);
  assert.equal(initial.airports,'auto');
  assert.equal(initial.grid,false);
  assert.equal(initial.borders,true);
  L.save(storage,{...initial,airports:'off',countryNames:false});
  assert.equal(L.load(storage).airports,'off');
  assert.equal(L.load(storage).countryNames,false);
  assert.equal(L.airportThreshold(initial,2),3);
  assert.equal(L.airportThreshold(initial,5),3);
  assert.equal(L.airportThreshold(initial,12),2);
  assert.equal(L.airportThreshold(initial,420),2);
  assert.equal(L.airportThreshold({...initial,airports:'all'},12),1);
  assert.equal(L.airportThreshold({...initial,airports:'large'},12),3);
  assert.equal(L.airportThreshold({...initial,airports:'off'},12),4);
});
test('fit keeps the shortest extent across the date line and accounts for a curved segment',()=>{
  const crossing=L.fitRoute([{lat:50,lon:179},{lat:50,lon:-178}],{w:900,h:640,route:R});
  assert.ok(Math.abs(crossing.lon)>175);
  assert.ok(crossing.zoom>15);
  const polar=L.fitRoute([{lat:61,lon:-45},{lat:65,lon:70}],{w:950,h:480,route:R});
  assert.ok(polar.lat>66);
  assert.equal(L.fitRoute([],{w:900,h:650,route:R}),null);
});
test('world wrap draws only the background copies intersecting the viewport',()=>{
  assert.deepEqual(L.visibleCopies(800,800*10/360,0),[0]);
  assert.deepEqual(L.visibleCopies(800,800*10/360,179),[0,360]);
  assert.deepEqual(L.visibleCopies(800,800*10/360,-179),[-360,0]);
});
