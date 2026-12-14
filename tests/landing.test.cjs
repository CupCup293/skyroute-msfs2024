const test=require('node:test');
const assert=require('node:assert/strict');
const R=require('../app/route.js');
const {read}=require('../efb/position.cjs');
const points=[{lat:0,lon:0},{lat:0,lon:2}];
const fix=(nm,timeMs,extra={})=>({lat:0,lon:2-nm/60.04,timeMs,groundMps:100,
  mslM:1100,aglM:990,verticalMps:0,onGround:false,...extra});
test('warn once before TOD, announce crossing and compute m/s',()=>{
  const sample=R.landingAssistant();
  sample(fix(12,0),points,100);
  const a=sample(fix(11.9,1500),points,100);
  assert.match(a.alert,/минут/);
  assert.ok(Math.abs(a.slope-5.24)<.01);
  assert.equal(sample(fix(11.8,3000),points,100).alert,'');
  assert.match(sample(fix(10.2,4500),points,100).alert,/TOD/);
  const b=sample(fix(10,6000),points,100);
  assert.equal(b.alert,'');
  assert.ok(Math.abs(b.required-5.4)<.01);
});
test('remaining distance follows the dogleg and ignores distant aircraft',()=>{
  const route=[points[0],{lat:0,lon:1},{lat:1,lon:1}];
  assert.ok(Math.abs(R.remainingNm(route,{lat:0,lon:.5})-90)<.2);
  assert.equal(R.remainingNm(route,{lat:3,lon:3}),null);
  const sample=R.landingAssistant();
  assert.equal(sample(fix(10,0),points,null).slope,undefined);
  assert.equal(sample(fix(10,1000,{groundMps:0}),points,0).required,undefined);
});
test('touchdown requires fresh airborne transition, marks fallback',()=>{
  const sample=R.landingAssistant();
  const ground=fix(.1,2500,{onGround:true,touchdownMps:-.8});
  assert.equal(sample(ground,points,0).report,null);
  sample(fix(.2,1500,{aglM:4,verticalMps:-2.2}),points,0);
  assert.deepEqual(sample(ground,points,0).report,{rate:.8,grade:'Мягкое',exact:true});
  sample(fix(.2,3000,{aglM:5,verticalMps:-2.2,touchdownMps:-.8}),points,0);
  assert.deepEqual(sample({...ground,timeMs:4200},points,0).report,{rate:2.2,grade:'Жёсткое',exact:false});
  const fresh=R.landingAssistant();
  fresh(fix(.2,0,{aglM:5}),points,0);
  assert.equal(fresh({...ground,timeMs:9000},points,0).report,null);
});
test('MSFS reads signed vertical velocity and contact separately',()=>{
  const values={'PLANE LATITUDE':50,'PLANE LONGITUDE':20,'SIM ON GROUND':0,'VERTICAL SPEED':-3.5};
  const f=read({GetSimVarValue:name=>values[name]});
  assert.equal(f.onGround,false);
  assert.equal(f.verticalMps,-3.5);
  assert.equal(f.touchdownMps,null);
});
