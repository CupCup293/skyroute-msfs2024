'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const route=require('../app/route.js');
const layers=require('../app/map-layers.js');
const from={code:'EPWA',lat:52,lon:21},to={code:'EPKK',lat:50,lon:19};
const original={from,to,via:[{lat:51,lon:20}],alt:6500,rules:'VFR'};

test('route history deduplicates unchanged snapshots and clears redo after a new edit',()=>{
  const h=route.planHistory(original,2);
  assert.equal(h.push({...original,via:original.via.slice()}),false);
  assert.equal(h.canUndo(),false);
  h.push({...original,alt:7500});
  h.push({...original,alt:8500});
  h.push({...original,alt:9500});
  assert.equal(h.undo().alt,8500);
  assert.equal(h.undo().alt,7500);
  assert.equal(h.undo(),null);
  assert.equal(h.redo().alt,8500);
  assert.equal(h.canRedo(),true);
  h.push({...original,alt:10000});
  assert.equal(h.canRedo(),false);
});
test('route history protects waypoint arrays when editing or restoring',()=>{
  const point={lat:51,lon:20};
  const h=route.planHistory({...original,via:[point]});
  point.lat=51.2;
  h.push({...original,via:[point]});
  const old=h.undo();
  assert.equal(old.via[0].lat,51);
  old.via[0].lat=0;
  assert.equal(h.redo().via[0].lat,51.2);
  assert.equal(h.undo().via[0].lat,51);
});
test('insert keeps waypoint order and checks both neighboring points',()=>{
  const next=route.insertWaypoint(original,0,{lat:'51.5',lon:'20.5'});
  assert.deepEqual(next,[{lat:51.5,lon:20.5},original.via[0]]);
  assert.equal(original.via.length,1);
  assert.throws(()=>route.insertWaypoint(original,0,{lat:'51',lon:'20'}),/слишком близко/);
  assert.throws(()=>route.insertWaypoint(original,2,{lat:'51',lon:'20'}),/Участок/);
  assert.throws(()=>route.insertWaypoint({...original,via:Array(route.MAX_WAYPOINTS).fill(original.via[0])},0,{lat:'51.5',lon:'20.5'}),/60/);
});
test('hit test locates the correct date-line track copy and snaps to its line',()=>{
  const tracks=[[{lat:0,lon:179},{lat:0,lon:-179}],[{lat:20,lon:30},{lat:20,lon:40}]];
  const view={lat:0,lon:0,zoom:1};
  assert.deepEqual(layers.nearestLeg(tracks,view,{x:0,y:95,w:360,h:180},route.wrapLon),{index:0,x:0,y:90});
  assert.deepEqual(layers.nearestLeg(tracks,view,{x:215,y:74,w:360,h:180},route.wrapLon),{index:1,x:215,y:70});
  assert.equal(layers.nearestLeg(tracks,view,{x:90,y:95,w:360,h:180},route.wrapLon),null);
});
