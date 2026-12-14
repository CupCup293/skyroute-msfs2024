const test=require('node:test');
const assert=require('node:assert/strict');
const R=require('../app/route.js');

test('3 degree descent uses arrival elevation',()=>{
  const p=R.verticalProfile(150,11000,0,1000);
  assert.ok(Math.abs(p.descent-31.4)<0.1);
  assert.equal(p.tod,150-p.descent);
  assert.ok(p.toc<p.tod);
  assert.equal(p.limited,false);
});
test('short flight peaks before cruise, impossible climb is rejected',()=>{
  const p=R.verticalProfile(10,35000,0,0);
  assert.equal(p.limited,true);
  assert.ok(Math.abs(p.tod-5)<1e-8);
  assert.equal(R.verticalProfile(1,35000,0,5000),null);
  assert.equal(R.verticalProfile(0,2000,0,0),null);
});
test('ETA uses UTC and a day offset',()=>{
  assert.equal(R.arrivalUTC(120,240,Date.UTC(2026,1,1,23,45)),'00:15 UTC (+1 дн.)');
  assert.equal(R.arrivalUTC(30,0),'—');
});
test('projected heading accounts for longitude scale',()=>{
  assert.equal(R.headingVector(0,null),null);
  assert.deepEqual(R.headingVector(0,0),{x:0,y:-1});
  const v=R.headingVector(60,45);
  assert.ok(Math.abs(v.x/v.y+2)<1e-8);
});
