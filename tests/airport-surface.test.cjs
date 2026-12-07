'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const Atlas=require('../app/map-atlas.js');
const {compact}=require('../tools/prepare-runways.cjs');

const near=(actual,expected,tolerance=1e-6)=>assert.ok(
  Math.abs(actual-expected)<tolerance,actual+' != '+expected);
const dme=[55.416943,37.915359,55.399368,37.936474,'13C','31C',53,'C',2370,0,0,146,326,1];

test('runway source preserves endpoints, surface dimensions, heading, light status and threshold offsets',()=>{
  const header='airport_ident,closed,width_ft,le_ident,le_latitude_deg,le_longitude_deg,he_ident,he_latitude_deg,he_longitude_deg,length_ft,surface,lighted,le_heading_degT,he_heading_degT,le_displaced_threshold_ft,he_displaced_threshold_ft';
  // This is the 13C/31C row as pinned in OurAirports (columns reordered by fixture).
  const pair='UUDD,0,174,13C,55.416943,37.915359,31C,55.399368,37.936474,7776,CON,1,146,326,,';
  const surface=compact([header,pair,'UUDD,1,174,13L,55.424515,37.911766,31R,55.396336,37.945618,12448,CON,1,146,326,,',
    'TEST,0,140,18,0,0,36,0.02,0,7776,ASPH,0,180,0,500,700'].join('\n'),new Set(['UUDD','TEST']));
  assert.deepEqual(surface.UUDD,[dme]);
  assert.deepEqual(surface.TEST[0].slice(7),['A',2370,152,213,180,0]);
});

test('derived runway polygon surrounds the exact physical ends even when published length differs',()=>{
  const shape=Atlas.runwayGeometry([...dme.slice(0,8),4000,300,450,146,326,1]);
  const midpoint=(p,q)=>p.map((a,i)=>(a+q[i])/2);
  const a=midpoint(shape.corners[0],shape.corners[3]),b=midpoint(shape.corners[1],shape.corners[2]);
  near(a[0],dme[0]);near(a[1],dme[1]);near(b[0],dme[2]);near(b[1],dme[3]);
  const lat0=(shape.tipA[0]+shape.tipB[0])/2*Math.PI/180;
  const [p,q]=[shape.corners[0],shape.corners[3]];
  near(Math.hypot((p[0]-q[0])*111320,(p[1]-q[1])*111320*Math.cos(lat0)),53,1e-4);
  near(shape.thresholdA*shape.length,300);
  near((1-shape.thresholdB)*shape.length,450);
  assert.equal(shape.publishedLength,4000);
});

test('successive runway polygons unwrap around the dateline instead of drawing across the map',()=>{
  assert.equal(Atlas.runwayGeometry([100,179.998,0,-179.998,'09','27',43]),null);
  const r=[47,179.998,47,-179.998,'09','27',43,'A',300,50,0,90,270];
  const drawings=Atlas.mapRunways(r,{lat:47,lon:179.999,zoom:450},800,400);
  assert.equal(drawings.length,1);
  near(drawings[0].b[0]-drawings[0].a[0],4);
  assert.ok(Math.abs(drawings[0].corners[1][0]-drawings[0].corners[0][0])<5);
  assert.equal(Atlas.mapRunways(r,{lat:47,lon:0,zoom:450},800,400).length,0);
});

test('invalid displacements do not produce inverted threshold positions or phantom pavement',()=>{
  const shape=Atlas.runwayGeometry([0,5,0.001,5,'09','27',0,'BAD',300,100,100]);
  assert.equal(shape.width,0);
  assert.equal(shape.surface,'');
  assert.equal(shape.thresholdA,0);assert.equal(shape.thresholdB,1);
  assert.deepEqual(shape.corners,[[0,5],[0.001,5],[0.001,5],[0,5]]);
});

test('map rendering at high zoom paints pavement, markings and legible true headings',()=>{
  const calls=[];
  const ctx=Object.create(null);
  for(const name of ['save','restore','beginPath','moveTo','lineTo','closePath','fill','stroke','setLineDash','strokeText','fillText']){
    ctx[name]=(...args)=>calls.push([name,...args]);
  }
  ctx.measureText=s=>({width:s.length*5});
  const result=Atlas.drawMapRunway(ctx,dme,{lat:55.408,lon:37.926,zoom:1400},1800,800,{theme:'black',used:[]});
  assert.equal(result.length,1);
  assert.ok(calls.some(([name])=>name==='fill'));
  assert.ok(calls.some(([name,arg])=>name==='setLineDash'&&arg[0]===6));
  assert.ok(calls.some(([name,arg])=>name==='fillText'&&arg==='31C · 326°T'));
  near(result[0].bx,900+(dme[3]-37.926)*(1800*1400/360));
  near(result[0].by,400+(55.408-dme[2])*(1800*1400/360));
});
