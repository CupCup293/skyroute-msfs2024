'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const R=require('../app/route.js');
const {database,build}=require('../app/autoroute.js');
const plan={from:{code:'TEST',lat:0,lon:0},to:{code:'DEST',lat:0,lon:9},via:[],alt:15000,rules:'IFR'};
const fixes=['I','1101 Version - data cycle 2601','0 0.2 FIRST TEST ZZ 0','0 1 WEST ENRT ZZ 0',
  '0 4 MID ENRT ZZ 0','0 8 EAST ENRT ZZ 0','0 8.7 FINAL DEST ZZ 0','2 4 NORTH ENRT ZZ 0'].join('\n');
const airways=['WEST ZZ 11 MID ZZ 11 F 1 100 200 A1','EAST ZZ 11 MID ZZ 11 B 1 100 200 A2',
  'WEST ZZ 11 NORTH ZZ 11 N 2 100 450 B1','NORTH ZZ 11 EAST ZZ 11 N 2 100 450 B1'].join('\n');
const files=new Map([['EARTH_FIX.DAT',fixes],['EARTH_AWY.DAT',airways],
  ['TEST.DAT','SID:010,5,WEST1,,FIRST,ZZ,P,C,E   , ,   , ,IF,\nSID:020,5,WEST1,,WEST,ZZ,E,A,E   , ,   , ,TF,'],
  ['DEST.DAT','STAR:010,5,EAST1,,EAST,ZZ,E,A,E   , ,   , ,IF,\nSTAR:020,6,EAST1,RW09,FINAL,ZZ,P,C,E   , ,   , ,TF,']]);
const db=database(files,R);
test('SID, shortest airway path and STAR join without duplicate fixes',()=>{
  const result=build(plan,db,'airway',...db.procedures,R);
  assert.deepEqual(result.via.map(p=>p.lon),[.2,1,4,8,8.7]);
  assert.match(result.text,/SID WEST1.*A1.*A2.*STAR EAST1/);
  assert.equal(plan.via.length,0);
  assert.throws(()=>build({...plan,arrivalRunway:'27'},db,'airway',...db.procedures,R),/ВПП/);
});
test('altitude bands and one-way segments are enforced',()=>{
  assert.match(build({...plan,alt:25000},db,'airway',null,null,R).text,/NORTH/);
  assert.match(build({...plan,from:plan.to,to:plan.from},db,'airway',null,null,R).text,/NORTH/);
  assert.throws(()=>build({...plan,alt:5000},db,'airway',null,null,R),/Нет связной/);
});
test('no mixed cycles or incomplete variants',()=>{
  assert.throws(()=>database(new Map([...files,['EARTH_NAV.DAT','data cycle 2602']]),R),/AIRAC/);
  const bad=database(new Map([...files,['TEST.DAT',files.get('TEST.DAT').replace(',TF,',',VA,')]]),R);
  assert.equal(bad.procedures.length,1);
  assert.equal(bad.unsupported,1);
});
test('DCT crosses antimeridian and fits plan limits',()=>{
  const result=build({...plan,from:{...plan.from,lon:175},to:{...plan.to,lon:-175}},null,'direct',null,null,R);
  assert.ok(result.via.length&&result.via.every(p=>Math.abs(p.lon)>174));
  assert.ok(result.distance>599&&result.distance<601);
});
