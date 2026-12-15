const test=require('node:test');
const assert=require('node:assert/strict');
const R=require('../app/route.js');
const {parse,recorder}=require('../app/flights.js');
const {service}=require('../desktop/simbrief.cjs');
const airports=new Map(['EPWA','EPKK','EPKT'].map((code,i)=>[code,{code,lat:52-i,lon:20}]));
const data={origin:{icao_code:'EPWA',elevation:'362'},destination:{icao_code:'EPKK',elevation:'791'},
  alternate:{icao_code:'EPKT'},general:{initial_altitude:'12000',flight_rules:'I'},
  params:{units:'kgs'},fuel:{plan_ramp:'4500'},navlog:{fix:[{ident:'TOC'},{ident:'ABC',pos_lat:'51.4',pos_long:'20.1'}]}};
test('OFP loads coordinates, alternate, airport heights and fuel summary',()=>{
  const result=parse(data,airports,R);
  assert.deepEqual(result.plan.via,[{lat:51.4,lon:20.1,name:'ABC'}]);
  assert.equal(result.plan.alternate.code,'EPKT');
  assert.equal(result.elevations[1][1],'791');
  assert.match(result.summary,/4500 kgs/);
  assert.throws(()=>parse({...data,navlog:{fix:[{pos_lat:null,pos_long:20}]}},airports,R));
  assert.throws(()=>parse({...data,destination:{}},airports,R));
});
test('SimBrief request only accepts numeric IDs and limits repeated clicks',async()=>{
  const get=service(async url=>{
    assert.equal(url,'https://www.simbrief.com/api/xml.fetcher.php?userid=123&json=1');
    return {ok:true,body:[Buffer.from(JSON.stringify(data))]};
  });
  assert.ok((await get('../')).error);
  assert.deepEqual((await get('123')).data.navlog,data.navlog);
  assert.ok((await get('123')).error);
});
const fix=(sec,onGround)=>({source:'MSFS',timeMs:sec*1000,lat:52,lon:20+sec/1000,onGround});
test('one entry after bounce and stable landing, survives reload',()=>{
  let json;
  const store={getItem:()=>json,setItem:(key,value)=>{json=value;}};
  const book=recorder(store,R),plan=parse(data,airports,R).plan;
  for(let i=0;i<60;i++)book.sample(fix(i,i===0||i===40||i>=45),plan,{grade:'Мягкое',rate:.6,exact:true});
  const rows=recorder(store,R).entries();
  assert.equal(rows.length,1);
  assert.equal(rows[0].end,45000);
  assert.equal(rows[0].rate,.6);
  assert.ok(rows[0].nm>1);
});
test('no flight from missing takeoff, telemetry gaps or short hops',()=>{
  const book=recorder(null,R);
  for(let i=0;i<80;i++)book.sample(i>=23&&i<=30?null:fix(i,i===0||i>=50),{});
  assert.equal(book.entries().length,0);
});
