'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const R=require('../app/route.js');
const {createBridge,sameRoute}=require('../app/sim.js');
const from={code:'EPWA',name:'Warsaw',lat:52.1657,lon:20.9671};
const to={code:'EPKK',name:'Krakow',lat:50.0777,lon:19.7848};
const plan={from,to,via:[{lat:51.38,lon:20.60}],rules:'VFR',alt:6500};

test('Warsaw→Krakow, approximate distance and direction',()=>{
  assert.ok(R.distance(from,to)>130 && R.distance(from,to)<145);
  assert.ok(R.bearing(from,to)>185 && R.bearing(from,to)<210);
});
test('date line crossed by shortest arc',()=>{
  const a={lat:0,lon:179.7},b={lat:0,lon:-179.4};
  assert.ok(R.distance(a,b)<60);
  assert.equal(R.bearing(a,b),90);
  assert.ok(R.greatCircle(a,b).every(p=>Math.abs(p.lon)>179));
});
test('invalid airport, rules, repeated adjacent point and altitude are rejected',()=>{
  for(const p of [{...plan,from:null},{...plan,to:{...to,code:'<bad>'}},{...plan,alt:0},
    {...plan,rules:'XYZ'},{...plan,via:[from]},{...plan,via:[{lat:NaN,lon:0}]}])
    assert.throws(()=>R.validate(p));
});
test('search resolves IATA and ICAO with exact identifiers first',()=>{
  const items=[{...from,iata:'WAW',priority:3},{...to,iata:'KRK',priority:3}];
  assert.equal(R.findAirports(items,' waw ')[0].code,'EPWA');
  assert.equal(R.findAirports(items,'EPKK')[0].code,'EPKK');
  assert.deepEqual(R.findAirports(items,''),[]);
});
test('wire shape contains airports, flight rules, feet and all fixes in order',()=>{
  const p={...plan,via:[...plan.via,{lat:51,lon:20}]};
  const r=R.toSimRoute(p);
  assert.equal(r.departureAirport.ident,'EPWA');
  assert.equal(r.destinationAirport.ident,'EPKK');
  assert.equal(r.isVfr,true);
  assert.equal(r.cruiseAltitude.altitude,6500);
  assert.deepEqual(r.enroute.map(x=>[x.hasLatLon,x.lat,x.lon]),[[true,51.38,20.60],[true,51,20]]);
  assert.ok(!sameRoute(r,{...r,enroute:r.enroute.slice().reverse()}));
});
function fake({lost=false, quiet=false, declines=false}={}) {
  const handlers=new Map(), calls=[];
  let stored;
  const host={
    RegisterViewListener:(_name,ready)=>{
      queueMicrotask(ready);
      return {on:(e,fn)=>handlers.set(e,fn),off:e=>handlers.delete(e)};
    },
    Coherent:{async call(name,route){
      calls.push(name);
      if(name==='SEND_ROUTE_TO_EFB') stored=route;
      if(name==='GET_EFB_ROUTE') return lost?{...stored,enroute:[]}:stored;
      if(name==='SEND_ROUTE_TO_AVIONICS') {
        if (declines) return false;
        if(!quiet) handlers.get('AvionicsRouteSync')?.(route);
      }
    }}
  };
  return {host,calls,handlers};
}
test('one click, EFB readback before forwarding, matching broadcast required',async()=>{
  const {host,calls,handlers}=fake();
  const result=await createBridge(host).send(plan);
  assert.equal(result.state,'broadcast');
  assert.deepEqual(calls,['SEND_ROUTE_TO_EFB','GET_EFB_ROUTE','SEND_ROUTE_TO_AVIONICS','REQUEST_AVIONICS_ROUTE']);
  assert.equal(handlers.size,0);
});
test('loss of any waypoint blocks forwarding',async()=>{
  const {host,calls}=fake({lost:true});
  await assert.rejects(createBridge(host).send(plan),/не подтвердил/);
  assert.ok(!calls.includes('SEND_ROUTE_TO_AVIONICS'));
});
test('no cockpit confirmation is distinct from full success',async()=>{
  for(const scenario of [{quiet:true},{declines:true}]){
    const {host}=fake(scenario);
    assert.equal((await createBridge(host,{ms:25}).send(plan)).state,'tablet-only');
  }
});
test('no synthetic success outside an MSFS runtime',async()=>{
  await assert.rejects(createBridge({}).send(plan),/открой штатный планшет MSFS/);
});

test('draft restores offline using only airport IDs and preserves ordered points',()=>{
  let saved;
  const store={getItem:()=>saved,setItem:(_,s)=>{saved=s;}};
  const book=new Map([[from.code,from],[to.code,to]]);
  const view={lat:52,lon:20,zoom:15};
  assert.equal(R.writeDraft(store,{...plan,alt:NaN},view,8900),true);
  assert.equal(JSON.parse(saved).from,'EPWA');
  assert.deepEqual(R.readDraft(store,book),{plan:{...plan,alt:8900},view});
  assert.equal(R.readDraft(store,new Map()).plan.from,null);
});
test('bad draft or blocked storage cannot crash planning',()=>{
  const book=new Map([[from.code,from]]);
  const blocked={getItem(){throw Error('blocked');},setItem(){throw Error('blocked');}};
  assert.deepEqual(R.readDraft(blocked,book).plan.via,[]);
  assert.equal(R.writeDraft(blocked,plan,{}),false);
  const old=R.readDraft({getItem:()=>JSON.stringify({version:2,from:'EPWA'})},book);
  assert.equal(old.plan.from,null);
  const state=R.readDraft({getItem:()=>JSON.stringify({
    version:1,from:'EPWA',to:'X',alt:0,rules:'??',via:[null,{lat:99,lon:0},{lat:0,lon:180}],
    view:{lat:90,lon:-180,zoom:9999}
  })},book);
  assert.equal(state.plan.from,from);
  assert.equal(state.plan.to,null);
  assert.equal(state.plan.alt,6500);
  assert.equal(state.plan.rules,'VFR');
  assert.deepEqual(state.plan.via,[{lat:0,lon:-180}]);
  assert.deepEqual(state.view,{lat:88,lon:-180,zoom:720});
});
test('relocating airports for a return leg reverses points without mutating outgoing plan',()=>{
  const p={...plan,via:[...plan.via,{lat:51,lon:21}]};
  const back=R.reverse(p);
  assert.equal(back.from,to);
  assert.equal(back.to,from);
  assert.notEqual(back.via,p.via);
  assert.deepEqual(back.via,[p.via[1],p.via[0]]);
  assert.notEqual(p.via[0].lat,51);
  assert.deepEqual(R.reverse(back),p);
});

test('coordinates accept decimal commas, reject invalid tokens and enforce bounds',()=>{
  assert.equal(R.parseCoordinate(' -52,1657 ',90),-52.1657);
  assert.equal(R.parseCoordinate('+.5',90),.5);
  assert.equal(R.parseCoordinate('180',180),180);
  for(const s of ['','24north','8,2.4','1e1','Infinity','90.1'])
    assert.ok(Number.isNaN(R.parseCoordinate(s,90)),s);
});
test('editing coordinates preserves neighbors and blocks duplicates and invalid indices',()=>{
  const edited=R.placeWaypoint(plan,0,{lat:'51,3911',lon:'20.62'});
  assert.deepEqual(edited,[{lat:51.3911,lon:20.62}]);
  assert.equal(plan.via[0].lat,51.38);
  assert.throws(()=>R.placeWaypoint(plan,0,from),/соседней/);
  assert.throws(()=>R.placeWaypoint(plan,3,{lat:'50',lon:'21'}),/нет/);
  const added=R.placeWaypoint(plan,1,{lat:'-49',lon:'180'});
  assert.deepEqual(added,[plan.via[0],{lat:-49,lon:-180}]);
});
test('EFB PLN includes endpoints, tuning, and ordered user positions with DMS carry',()=>{
  const xml=R.toEfbPln({...plan,rules:'IFR',alt:8700,via:[{lat:-12.999999,lon:179.9999999},{lat:10,lon:-75.5}]});
  assert.match(xml,/<SimBase\.Document>/);
  assert.match(xml,/<DepartureID>EPWA<\/DepartureID>/);
  assert.match(xml,/<DestinationID>EPKK<\/DestinationID>/);
  assert.match(xml,/<AppVersionMajor>12<\/AppVersionMajor>/);
  assert.match(xml,/<FPType>IFR<\/FPType>/);
  assert.match(xml,/<CruisingAlt>8700<\/CruisingAlt>/);
  assert.ok(xml.indexOf('id="WP001"') < xml.indexOf('id="WP002"'));
  assert.ok(xml.includes("S13° 00' 00.00\", E180° 00' 00.00\""));
  assert.ok(xml.includes("N10° 00' 00.00\", W75° 30' 00.00\""));
  assert.throws(()=>R.toEfbPln({...plan,alt:null}));
});

test('canvas targets native pixel density up to a bounded allocation',()=>{
  assert.deepEqual(R.canvasBuffer(640.5,480.25,2.5),{width:1601,height:1200});
  assert.deepEqual(R.canvasBuffer(500,500,NaN),{width:500,height:500});
  const large=R.canvasBuffer(7680,4320,3);
  assert.ok(large.width*large.height<=8500000 && large.width>0);
});
test('small wheel inputs have small effects and wheel units are normalized',()=>{
  assert.equal(R.wheelZoom(0,0,500),1);
  assert.equal(R.wheelZoom(-3,1,500),R.wheelZoom(-51,0,500));
  assert.ok(R.wheelZoom(-1,0,500)<R.wheelZoom(-120,0,500));
  assert.ok(R.wheelZoom(120,0,500)<1);
});
test('zoom converges monotonically in both directions and keeps its anchor',()=>{
  for(const [fromZoom,toZoom] of [[4,16],[100,1]]) {
    let current=fromZoom;
    for(let i=0;i<80;i++) {
      const next=R.approachZoom(current,toZoom,16);
      assert.ok(toZoom>fromZoom ? current<=next && next<=toZoom : toZoom<=next && next<=current);
      current=next;
    }
    assert.equal(current,toZoom);
  }
  const a={lat:52,lon:179.8},w=780,h=440,x=650,y=140,z=13,s=w*z/360;
  const centered=R.centerForZoom(a,x,y,w,h,z);
  assert.ok(Math.abs((centered.lat-(y-h/2)/s)-a.lat)<1e-10);
  assert.ok(Math.abs(R.wrapLon(centered.lon+(x-w/2)/s-a.lon))<1e-10);
});
test('curved tracks retain endpoints and sampling stays bounded',()=>{
  const a={lat:56,lon:-125},b={lat:50,lon:20};
  const coarse=R.greatCircle(a,b,35),fine=R.greatCircle(a,b,2,300);
  assert.equal(fine[0],a);assert.equal(fine.at(-1),b);
  assert.ok(fine.length>coarse.length && fine.length<=301);
});

test('closing the tablet stops an in-flight transfer before any later avionics command',async()=>{
  let efbStarted, release;
  let unregistered=0;
  const calls=[];
  const began=new Promise(resolve=>{efbStarted=resolve;});
  const host={
    RegisterViewListener:(_name,ready)=>{
      queueMicrotask(ready);
      return {unregister(){unregistered++;}};
    },
    Coherent:{call(name){
      calls.push(name);
      efbStarted();
      return new Promise(resolve=>{release=resolve;});
    }}
  };
  const b=createBridge(host,{ms:500});
  const transfer=b.send(plan);
  await began;
  b.dispose();
  await assert.rejects(transfer,/закрыт/);
  release(true);
  await assert.rejects(b.send(plan),/закрыт/);
  assert.deepEqual(calls,['SEND_ROUTE_TO_EFB']);
  assert.equal(unregistered,1);
});
test('does not send to avionics if MSFS cannot subscribe to acknowledgments',async()=>{
  const {host,calls}=fake();
  const reg=host.RegisterViewListener;
  host.RegisterViewListener=(...a)=>{const l=reg(...a);delete l.off;return l;};
  const result=await createBridge(host).send(plan);
  assert.equal(result.state,'tablet-only');
  assert.deepEqual(calls,['SEND_ROUTE_TO_EFB','GET_EFB_ROUTE']);
});
test('confirmation checks cruise altitude type and numeric longitude',()=>{
  const expected=R.toSimRoute(plan);
  assert.notEqual(expected.enroute.length,0);
  assert.equal(sameRoute(expected,{...expected,cruiseAltitude:{...expected.cruiseAltitude,isFlightLevel:true}}),false);
  assert.equal(sameRoute(expected,{...expected,enroute:[{...expected.enroute[0],lon:String(expected.enroute[0].lon)}]}),false);
});
