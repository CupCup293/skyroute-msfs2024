'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const R=require('../app/route.js');
const W=require('../app/workbench.js');
const M=require('../app/map-input.js');
const D=require('../app/diagnostics.js');
const Review=require('../app/route-review.js');
const Search=require('../app/airport-search.js');

test('tab movement wraps around and leaves unrelated keys alone',()=>{
  const keys=['route','aircraft','library','simulator'];
  assert.equal(W.nextTab(keys,'simulator','ArrowRight'),'route');
  assert.equal(W.nextTab(keys,'route','ArrowLeft'),'simulator');
  assert.equal(W.nextTab(keys,'route','End'),'simulator');
  assert.equal(W.nextTab(keys,'library','Home'),'route');
  assert.equal(W.nextTab(keys,'bad','Home'),null);
  assert.equal(W.nextTab(keys,'route','Tab'),null);
});
test('map pan follows longitude wrap and pinch zoom stays finite and bounded',()=>{
  assert.deepEqual(M.panView({lat:87,lon:-179,zoom:1},{x:40,y:100},1000,R.wrapLon),
    {lat:88,lon:166.60000000000002,zoom:1});
  assert.equal(M.pinchZoom(20,40,80),40);
  assert.equal(M.pinchZoom(75,40,80),150);
  assert.equal(M.pinchZoom(400,40,80),720);
  assert.equal(M.pinchZoom(3,0,500),3);
  assert.equal(M.pinchZoom(3,50,5),1);
});
test('operation journal ignores stale completions and stays bounded without raw error content',()=>{
  let t=1000;
  const j=D.journal(()=>t++);
  const old=j.begin('fuel'),newer=j.begin('fuel');
  assert.equal(j.finish(old,'ok','fuelAdded'),false);
  assert.equal(j.finish(newer,'partial','unknown'),true);
  assert.equal(j.recent()[0].phase,'partial');
  for(let i=0;i<20;i++)j.append('file','blocked','secret detail '+i);
  assert.equal(j.recent().length,12);
  assert.equal(j.recent()[0].detail,null);
  assert.ok(!JSON.stringify(j.recent()).includes('secret'));
});
test('status panel never describes offline mode as an avionics connection',()=>{
  const report=D.review({connected:false,routeProblem:false,fuelEstimate:true});
  assert.equal(report.health[0].value,'Автономный просмотр');
  assert.equal(report.health[2].value,'Только внутри MSFS');
  assert.match(report.next,/открой штатный планшет MSFS/);
});
test('route review uses the same distances as export, with consistent leg IDs and cumulative ETA',()=>{
  const a={code:'EPWA',lat:52,lon:21},b={code:'EPKK',lat:50,lon:20};
  const v={lat:51,lon:20.3};
  const plan={from:a,to:b,via:[v],alt:9000,rules:'IFR'};
  const x=Review.summarize(R,plan);
  assert.equal(x.code,'');assert.equal(x.legs[1].id,'WP01');assert.equal(x.legs[2].fromId,'WP01');
  assert.equal(x.distance,R.distance(a,v)+R.distance(v,b));
  assert.equal(Review.duration(Review.timeFor(130,100)),'1 ч 18 м');
  assert.ok(x.warnings.some(w=>w.includes('SID')));
  assert.equal(Review.summarize(R,{...plan,to:null}).code,'missing');
});
test('airport picker bounds free-text parsing and wraps selection',()=>{
  assert.equal(Search.cleanQuery('  Warszawa   Chopin '),'Warszawa Chopin');
  assert.equal(Search.cleanQuery('a'.repeat(160)).length,120);
  assert.equal(Search.indexStep(5,-1,-1),4);
  assert.equal(Search.indexStep(5,4,1),0);
  assert.equal(Search.indexStep(0,0,1),-1);
});
