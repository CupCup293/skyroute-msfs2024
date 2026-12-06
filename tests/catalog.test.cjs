'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const C=require('../app/catalog.js'), R=require('../app/route.js'), F=require('../app/fuel.js');
function fake(initial) {
  let raw=initial;
  return {getItem:()=>raw,setItem:(_,s)=>{raw=s;}};
}
test('local library keeps routes and profiles independent and sorts names',()=>{
  const storage=fake(),lib=C.catalog(storage);
  const a=lib.put('routes','  Польша 2 ',{route:2});
  const b=lib.put('routes','Польша 1',{route:1});
  lib.put('aircraft','Польша 2',{burn:30});
  const fresh=C.catalog(storage);
  assert.deepEqual(fresh.list('routes'),[{id:b,name:'Польша 1'},{id:a,name:'Польша 2'}]);
  assert.deepEqual(fresh.get('routes',a).value,{route:2});
  assert.equal(fresh.list('aircraft').length,1);
});
test('explicit update keeps the ID; create never silently overwrites similar names',()=>{
  const lib=C.catalog(fake());
  const id=lib.put('routes','Мой  маршрут',{alt:100});
  assert.throws(()=>lib.put('routes','мой маршрут',{alt:400}),/уже есть/);
  assert.equal(lib.get('routes',id).value.alt,100);
  assert.equal(lib.put('routes','Исправленный',{alt:400},id),id);
  assert.equal(lib.get('routes',id).value.alt,400);
  lib.remove('routes',id);
  assert.deepEqual(lib.list('routes'),[]);
  assert.throws(()=>lib.get('routes',id),/не найдена/);
});
test('unreadable library or denied writes are reported without replacement',()=>{
  const s=fake('{broken');
  const lib=C.catalog(s);
  assert.throws(()=>lib.put('routes','test',{}),/повреждена/);
  assert.equal(s.getItem(),'{broken');
  const locked=C.catalog({getItem:()=>null,setItem(){throw Error('quota');}});
  assert.throws(()=>locked.put('routes','test',{}),/не удалось/);
});
test('a saved plan rehydrates its airports and keeps waypoint order',()=>{
  const from={code:'EPWA',lat:52,lon:20},to={code:'EPKK',lat:50,lon:19};
  const book=new Map([[from.code,from],[to.code,to]]);
  const plan={from,to,alt:9500,rules:'IFR',via:[{lat:51.3,lon:20.6},{lat:50.8,lon:19.8}]};
  const view={lat:52,lon:20,zoom:8};
  const v=C.saveRoute(R,plan,view);
  assert.equal(v.from,'EPWA');
  assert.deepEqual(C.openRoute(R,v,book),{plan,view});
  assert.throws(()=>C.openRoute(R,{...v,via:[{lat:101,lon:0}]},book),/все точки/);
  assert.throws(()=>C.openRoute(R,v,new Map()),/аэропорты/);
});
test('custom profile restores exact trip and passenger settings',()=>{
  const profile={profile:'jet',settings:{...F.preset('jet'),passengers:true,count:112,burn:2211}};
  const value=C.saveAircraft(F,profile);
  assert.deepEqual(C.openAircraft(F,value),profile);
  assert.throws(()=>C.openAircraft(F,{...value,settings:{...value.settings,burn:0}}));
});
