'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const R=require('../app/route.js');
const W=require('../app/waypoint-edit.js');

const p=(lat,lon)=>({lat,lon});
const plan=(from,to,via=[])=>({from,to,via});

test('smart insertion picks the closest leg without moving the clicked point',()=>{
  const draft=plan(p(50,20),p(52,26),[p(50,24),p(52,24)]);
  const clicked=p(50.042,21.18);
  const a=W.insert(R,draft,clicked);
  assert.equal(a.index,0);
  assert.deepEqual([a.point.lat,a.point.lon],[clicked.lat,clicked.lon]);
  assert.match(a.point.name,/^N5003 E02111$/);
  assert.equal(W.nearestLeg(draft,p(51,24.01)),1);
  assert.equal(W.nearestLeg(draft,p(52.01,25.9)),2);
  assert.equal(W.insert(R,draft,clicked,{smart:false}).index,2);
  assert.equal(W.insert(R,plan(null,p(52,26),draft.via),clicked).index,2);
});

test('great-circle leg choice crosses the antimeridian and is stable on ties',()=>{
  const draft=plan(p(54,178),p(48,-165),[p(54,-179),p(48,-179)]);
  assert.equal(W.nearestLeg(draft,p(54.02,179.6)),0);
  assert.equal(W.nearestLeg(draft,p(54.02,-179.9)),0);
  assert.equal(W.nearestLeg(draft,p(51,-178.95)),1);
  assert.equal(W.nearestLeg(draft,draft.via[0]),0);
  assert.equal(W.nearestLeg(draft,p(94,179)),null);
});

test('derived names remain stable across insert, move and reordering',()=>{
  const r={...plan(p(50,20),p(52,26),[p(50,24)]),alt:6000,rules:'VFR'};
  r.via=W.normalizeNames(r.via);
  const original=r.via[0].name;
  r.via=W.insert(R,r,p(50,22)).via;
  assert.equal(r.via[1].name,original);
  const before=r.via[1];
  r.via=W.move(R,r,1,p(51,24)).via;
  assert.notDeepEqual(r.via[1],before);
  assert.equal(r.via[1].name,original);
  assert.equal(W.nameFor(W.normalizeNames(r.via.slice().reverse())[0]),original);
  assert.equal(W.remove(r,0).point.name,original);
  assert.deepEqual(W.remove({...r,via:[r.via[0]]},0),{via:[],index:-1,point:null});
});

test('coordinate label collisions get unique stable suffixes',()=>{
  const fixed={...p(1,2),name:'N0100 E00200'};
  const a=W.normalizeNames([p(1.001,2),fixed,p(1.003,2)]);
  assert.deepEqual(a.map(W.nameFor),['N0100 E00200-2',fixed.name,'N0100 E00200-3']);
  assert.deepEqual(W.normalizeNames(a.slice().reverse()).map(W.nameFor),a.map(W.nameFor).reverse());
  for(const name of a.map(W.nameFor))assert.equal(W.validName(name),true);
  assert.equal(W.nameFor(p(-90,180)),'S9000 E18000');
  assert.equal(W.validName('N9060 E18060'),false);
  assert.equal(W.validName('<script>'),false);
});

test('invalid edits preserve the source plan and honor existing route limits',()=>{
  const draft=plan(p(50,20),p(52,26),[p(50,24)]);
  assert.throws(()=>W.insert(R,draft,{lat:'140',lon:'21'}),/Координаты/);
  assert.throws(()=>W.insert(R,draft,p(50,20)),/слишком близко/);
  assert.throws(()=>W.move(R,draft,1,p(51,22)),/больше нет/);
  assert.throws(()=>W.remove(draft,2),/больше нет/);
  assert.deepEqual(draft.via,[p(50,24)]);
  const via=Array.from({length:60},(_,i)=>p(10+i*.001,10));
  assert.throws(()=>W.insert(R,{...draft,via},p(51,22)),/60/);
});
