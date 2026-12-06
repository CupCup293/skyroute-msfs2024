'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const F=require('../app/fuel.js');
const p=F.preset('piston');
const approx=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,JSON.stringify({a,b}));

test('flight time, reserve, alternate, contingency and payload have distinct terms',()=>{
  const f=F.estimate(120,{...p,speed:130,wind:10,burn:30,taxi:3,climb:6,reserve:30,
    alternate:60,margin:10,passengers:true,count:2,pax:80,bags:10,cargo:20});
  assert.equal(f.hours,1);
  approx(f.trip,36);approx(f.reserve,15);approx(f.alternate,15);approx(f.contingency,3.6);
  approx(f.block,72.6);assert.equal(f.payload,200);approx(f.takeoff,p.empty+200+69.6);
});
test('passengers are opt-in, overweight is reported, and bad speeds are rejected',()=>{
  const noPax=F.estimate(70,{...p,count:3,passengers:false});
  assert.equal(noPax.payload,0);
  assert.ok(F.estimate(70,{...p,cargo:900}).overweight>0);
  for(const s of [{...p,wind:130},{...p,burn:0},{...p,count:1.2},{...p,empty:2000}])
    assert.throws(()=>F.estimate(70,s));
});
test('settings resume offline, invalid draft fields are ignored',()=>{
  let body;
  const store={getItem:()=>body,setItem:(_,v)=>{body=v;}};
  F.save(store,'jet',{...F.preset('jet'),reserve:70,passengers:true,burn:NaN});
  assert.equal(F.load(store).profile,'jet');assert.equal(F.load(store).settings.reserve,70);
  assert.equal(F.load(store).settings.passengers,true);
  assert.equal(F.load(store).settings.burn,F.preset('jet').burn);
  body='bad json';assert.equal(F.load(store).profile,'piston');
});
const a={title:'Test plane',capacity:80,current:18,unusable:2,density:2.7,actual:880,max:1157,
  onGround:true,brake:true,speed:0,unlimited:false,combustion:[false,false]};
test('fuel request is add-only, never sends zero, and gates moving, running and overweight aircraft',()=>{
  assert.equal(F.fuelRequest(a,30).state,'enough');
  const req=F.fuelRequest(a,81);
  assert.equal(req.value,Math.floor((32-18)/80*65535));
  approx(req.target,32);
  for(const invalid of [{...a,onGround:false},{...a,speed:1},{...a,brake:false},
    {...a,combustion:[true]},{...a,combustion:[]},{...a,unlimited:true},{...a,max:890},
    {...a,capacity:22},{...a,density:NaN}]) assert.throws(()=>F.fuelRequest(invalid,81));
});
function fake(mode) {
  let gallons=a.current,events=[];
  const data={
    TITLE:a.title,'NUMBER OF ENGINES':2,'GENERAL ENG COMBUSTION:1':false,'GENERAL ENG COMBUSTION:2':false,
    'EMPTY WEIGHT':780/F.LB_TO_KG,'MAX GROSS WEIGHT':a.max/F.LB_TO_KG,'TOTAL WEIGHT':a.actual/F.LB_TO_KG,
    'FUEL TOTAL CAPACITY':a.capacity,'UNUSABLE FUEL TOTAL QUANTITY':a.unusable,
    'FUEL WEIGHT PER GALLON':a.density/F.LB_TO_KG,'SIM ON GROUND':a.onGround,
    'UNLIMITED FUEL':a.unlimited,'BRAKE PARKING POSITION':a.brake,'GROUND VELOCITY':a.speed
  };
  return {events,api:{
    GetSimVarValue(name){return name==='FUEL TOTAL QUANTITY EX1'?gallons:data[name];},
    async SetSimVarValue(...args){
      events.push(args);
      if(mode==='filled') gallons+=args[2]/65535*a.capacity;
      if(mode==='partial') gallons+=2;
      if(mode==='overshoot') gallons+=40;
    }
  }};
}
test('autofuel verifies actual quantity, does not silently succeed or retry the event',async()=>{
  for(const [simulator,result] of [['filled','filled'],['partial','partial'],['overshoot','overshoot'],['ignored','unconfirmed']]){
    const f=fake(simulator), service=F.service(f.api,{sleep:async()=>{},tries:3});
    assert.equal((await service.add(81)).state,result);
    assert.deepEqual(f.events,[['K:ADD_FUEL_QUANTITY','number',Math.floor(14/80*65535)]]);
  }
});
test('existing usable fuel is preserved and simultaneous requests are blocked',async()=>{
  const f=fake('filled'),service=F.service(f.api,{sleep:async()=>{},tries:3});
  assert.equal((await service.add(30)).state,'enough');assert.equal(f.events.length,0);
  const started=service.add(81);
  await assert.rejects(service.add(81),/уже/);
  assert.equal((await started).state,'filled');assert.equal(f.events.length,1);
});

test('active custom aircraft selection persists independently of its base profile',()=>{
  let body;
  const store={getItem:()=>body,setItem:(_,v)=>{body=v;}};
  F.save(store,'jet',F.preset('jet'),'s17');
  assert.equal(F.load(store).selectedId,'s17');
  assert.equal(F.load(store).profile,'jet');
  F.save(store,'piston',F.preset('piston'),'invalid');
  assert.equal(F.load(store).selectedId,undefined);
});

test('an uncertain refuel blocks immediate duplicates even after reopening the panel',async()=>{
  const f=fake('ignored');
  let clock=100;
  const settings={sleep:async()=>{},now:()=>clock,tries:1};
  const first=F.service(f.api,settings);
  assert.equal((await first.add(81)).state,'unconfirmed');
  first.dispose();
  const next=F.service(f.api,settings);
  await assert.rejects(next.add(81),/подожди/);
  assert.equal(f.events.length,1);
  clock+=12001;
  assert.equal((await next.add(81)).state,'unconfirmed');
  assert.equal(f.events.length,2);
});
