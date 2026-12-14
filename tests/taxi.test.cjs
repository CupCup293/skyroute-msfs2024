'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const R=require('../app/route.js');
const T=require('../app/taxi.js');
const {service}=require('../desktop/taxi.cjs');
const airport={lat:52.165,lon:20.967};
const node=(id,x,y,tags={})=>({id,type:'node',lat:airport.lat+y*.001,lon:airport.lon+x*.001,tags});
const way=(id,nodes,ref,tags={})=>({id,type:'way',nodes,tags:{aeroway:'taxiway',ref,...tags}});
const elements=[node(1,0,0,{aeroway:'parking_position',ref:'P1'}),node(2,1,0),node(3,1,1),
  node(4,1,2),node(5,-.3,0,{aeroway:'gate',ref:'G1'}),node(6,0,3),node(7,0,4),
  way(9,[1,2],'A',{oneway:'yes'}),way(10,[2,3,4],'B'),way(11,[4,6],'09/27',{aeroway:'runway'}),
  way(12,[6,7],'Z'),way(13,[2,6],'C',{closed:'yes'})];
test('connected taxiways only, one-way paths, nearby gates and runway warning',()=>{
  const graph=T.network({elements},airport,R);
  const a=graph.stops.find(s=>s.name==='Гейт G1 ≈').node;
  const b=graph.stops.find(s=>s.node.id===4).node;
  const path=T.shortest(a,b);
  assert.deepEqual(path.legs.map(l=>l.name),['A','B','B']);
  assert.ok(path.length>280&&path.length<300);
  assert.equal(T.shortest(b,a),null);
  assert.equal(T.shortest(a,graph.nearest(elements[5])),null);
  assert.match(T.guidance(path,null,R),/налево/);
  assert.match(T.guidance(path,elements[2],R),/ВПП 09/);
  assert.match(T.guidance(path,elements[6],R),/Вне маршрута/);
});
test('shortest valid path wins, incomplete and distant data rejected',()=>{
  const graph=T.network({elements:[...elements,way(22,[1,4],'D')]},airport,R);
  const path=T.shortest(graph.nearest(elements[0]),graph.nearest(elements[3]));
  assert.equal(path.legs[0].name,'D');
  assert.throws(()=>T.network({elements,remark:'timeout'},airport,R));
  assert.throws(()=>T.network({elements},{lat:0,lon:0},R));
});
test('Overpass request is fixed, bounded and rate limited',async()=>{
  const get=service(async(url,options)=>{
    assert.equal(url,'https://overpass-api.de/api/interpreter');
    assert.match(decodeURIComponent(options.body),/5500,52.16500,20.96700/);
    return {ok:true,body:[Buffer.from(JSON.stringify({elements}))]};
  });
  assert.ok((await get({lat:Infinity,lon:0})).error);
  assert.equal((await get(airport)).data.elements.length,elements.length);
  assert.ok((await get(airport)).error);
});
