'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const A=require('../app/arrival-view.js');
const R=require('../app/route.js');
const L=require('../app/map-layers.js');
const Atlas=require('../app/map-atlas.js');
const {normalize,defaults}=require('../app/appearance.js');
const {elevations}=require('../tools/prepare-runways.cjs');

test('close route, runway and antimeridian fit are not pinned to the old overview zoom',()=>{
  const points=[{lat:55,lon:179.98},{lat:55.01,lon:-179.98}];
  const view=L.fitRoute(points,{route:R,w:800,h:480,maxZoom:2880});
  assert.equal(view.zoom,2880);
  assert.ok(Math.abs(view.lon)>179);
  assert.equal(L.fitRoute(points,{route:R,w:800,h:480}).zoom,28);
  assert.equal(L.fitRoute([points[0],points[0]],{route:R,w:400,h:300,maxZoom:2880}).zoom,2880);
  const airport={lat:50,lon:20};
  const strips=[[50,19.997,50,20.003,'09','27',30]];
  const base=Atlas.diagramGeometry(airport,strips,320,200);
  const zoom=Atlas.diagramGeometry(airport,strips,320,200,{zoom:4,panY:5});
  assert.equal(zoom.scale,base.scale*4);
  assert.equal(zoom.lines[0].a[1],105);
});

test('arrival zoom is distance-sensitive and keeps both ends inside a narrow viewport',()=>{
  const end={lat:50,lon:20},runways=[[50.01,19.99,49.99,20.01]];
  const level=(offset,prefs=defaults)=>A.followZoom({lat:50+offset,lon:20},end,runways,1100,300,prefs,R,2880);
  assert.equal(level(1),null);
  assert.equal(level(.1,{...defaults,arrivalZoom:false}),null);
  assert.equal(level(.15,{...defaults,arrivalRange:5}),null);
  assert.ok(level(.05)>level(.2));
  assert.ok(level(.05)*1100/360*.06<=96.001);
  assert.ok(level(0)<=2880);
});
test('pinned source retains known runway elevations, sea level and missing values',()=>{
  const rows='airport_ident,closed,le_ident,le_elevation_ft,he_ident,he_elevation_ft\nTEST,0,9L,0,27R,30\nABCD,0,11,,29,\nEFGH,1,09,19,27,19';
  const data=elevations(rows,new Set(['TEST','ABCD','EFGH']));
  assert.equal(A.elevation(data,'TEST','09L'),0);
  assert.equal(A.elevation(data,'TEST'),15);
  assert.equal(A.elevation(data,'ABCD'),null);
  assert.equal(A.elevation(data,'EFGH'),null);
});
test('arrival profile models climb, cruise and descent and never fakes missing elevations',()=>{
  const p=A.estimate(120,500,700,6500,400,300);
  assert.equal(p.peak,6500);assert.equal(p.top,15);
  assert.equal(p.at(0),500);assert.equal(p.at(55),6500);assert.equal(p.at(120),700);
  const short=A.estimate(10,500,500,6500,400,400);
  assert.equal(short.peak,2500);assert.equal(short.descent,short.top);
  assert.equal(A.estimate(120,null,700,6500,400,300),null);
  assert.equal(A.estimate(2,500,8000,6500,400,300),null);
  assert.equal(A.arrivalSpan({distance:400,legs:[{legDistance:10}]}),13.5);
});
test('arrival and terrain options have safe bounds and preserve prior settings',()=>{
  const old=normalize({theme:'graphite',units:'metric'});
  assert.equal(old.theme,'graphite');assert.equal(old.units,'metric');
  assert.equal(old.arrivalZoom,true);
  const p=normalize({arrivalRange:0,terrainColor:999,terrainBrightness:null,profileZoom:false});
  assert.equal(p.arrivalRange,5);assert.equal(p.terrainColor,180);
  assert.equal(p.terrainBrightness,defaults.terrainBrightness);
  assert.equal(p.profileZoom,false);
});
test('zoom near arrival scales the visible descent, keeping cruise segments flat',()=>{
  const model=A.estimate(300,1200,1100,30000,450,320);
  const y=A.verticalScale(model,299.8,300);
  assert.equal(y(299.8),16);
  assert.equal(y(300),88);
  const cruise=A.verticalScale(model,110,120);
  assert.equal(cruise(110),cruise(120));
  assert.equal(A.verticalScale(null,0,1)(0),16);
});

test('terrain labels retain a bright halo and dark ink independent of the window theme',()=>{
  for(const theme of ['light','dark','graphite']){
    const calls=[];
    const ctx={save(){},restore(){},measureText(){return {width:48};},
      strokeText(){calls.push(this.strokeStyle);},fillText(){calls.push(this.fillStyle);}};
    L.borderLabels(ctx,[['Польша',20,51,1]],()=>[80,80],[],()=>false,12,240,200,'sans-serif',theme,true);
    assert.deepEqual(calls,['rgba(250,253,246,.90)','#405560']);
  }
});
