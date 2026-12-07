'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createReader,names}=require('../desktop/xplane-position.cjs');
test('X-Plane lookup is read-only and local, refreshes values and re-resolves IDs after failure',async()=>{
  let lookups=0,broken=false;
  const reader=createReader(async (url,options)=>{
    const u=new URL(url);
    assert.equal(u.origin,'http://127.0.0.1:8086');
    assert.equal(options.method,'GET');assert.equal(options.redirect,'error');
    if(u.pathname==='/api/v1/datarefs'){
      lookups++;assert.deepEqual(u.searchParams.getAll('filter[name]'),names);
      return Response.json({data:names.map((name,i)=>({name,id:100+i}))});
    }
    if(broken)return new Response('unavailable',{status:404});
    const id=Number(u.pathname.split('/')[4]);
    return Response.json({data:{100:52.25,101:20.9,102:-5}[id]});
  });
  const result={lat:52.25,lon:20.9,heading:355,groundMps:null,mslM:null,aglM:null,paused:false,flightSec:null};
  assert.deepEqual(await reader.read(),result);
  assert.deepEqual(await reader.read(),result);
  assert.equal(lookups,1);
  broken=true;assert.equal(await reader.read(),null);
  broken=false;assert.deepEqual(await reader.read(),result);
  assert.equal(lookups,2);
});
test('invalid coordinates are not displayed',async()=>{
  const reader=createReader(async url=>Response.json({data:url.includes('?')?
    names.map((name,i)=>({name,id:i})):1000}));
  assert.equal(await reader.read(),null);
});
