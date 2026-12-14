'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const O=require('../desktop/origin.cjs'), F=require('../desktop/files.cjs'), W=require('../desktop/window-state.cjs');
const R=require('../app/route.js'), A=require('../app/alternate.js');
const {controller}=require('../app/desktop-ui.js');

test('desktop serves only fixed bundled paths on the correct offline origin',async()=>{
  assert.equal(O.resolveAsset('skyroute://desktop/index.html').file,'index.html');
  assert.match(O.resolveAsset('skyroute://desktop/app/ui.js').mime,/javascript/);
  for(const s of ['file:///C:/Users/Example/data.txt','skyroute://another/index.html',
    'skyroute://desktop/../index.html','skyroute://desktop/desktop/main.cjs','skyroute://desktop/index.html?foo=bar']){
    assert.equal(O.resolveAsset(s),null);
  }
  const resp=await O.handler(path.resolve(__dirname,'..'))({url:O.HOME,method:'GET'});
  assert.equal(resp.status,200);
  assert.match(resp.headers.get('content-security-policy'),/connect-src 'none'/);
  const html=await resp.text();
  for(const [,src] of html.matchAll(/<script[^>]+src="([^"]+)"/g)){
    assert.ok(O.resolveAsset(new URL(src,O.HOME).href),src);
  }
  assert.match(html,/<title>SkyRoute 2024<\/title>/);
});
test('native imports and exports are bounded and non-regular paths or unsafe names are rejected',async()=>{
  const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'skyroute-native-files-'));
  try{
    const pln='<?xml version="1.0"?><SimBase.Document></SimBase.Document>';
    const target=path.join(tmp,'flight.pln');
    await fs.writeFile(target,Buffer.concat([Buffer.from([255,254]),Buffer.from(pln,'utf16le')]));
    assert.equal((await F.readFile(target,'pln')).text,pln);
    assert.equal(F.safeBaseName('CON.pln','pln'),'SkyRoute-MSFS2024.pln');
    assert.equal(F.safeBaseName('../flight.pln','pln'),'SkyRoute-MSFS2024.pln');
    assert.throws(()=>F.validateWrite({kind:'pln',text:'<!DOCTYPE x><SimBase.Document/>'}));
    await F.atomicSave(target,'pln',pln);
    assert.equal(await fs.readFile(target,'utf8'),pln);
    const huge=path.join(tmp,'huge.pln');
    await fs.writeFile(huge,Buffer.alloc(262145));
    await assert.rejects(F.readFile(huge,'pln'),/больше/);
    await assert.rejects(F.readFile(tmp,'pln'),/расширение/);
  }finally{await fs.rm(tmp,{recursive:true,force:true});}
});
test('window geometry returns from a missing monitor and preserves a valid left monitor',()=>{
  const primary={workArea:{x:0,y:0,width:1920,height:1040}};
  const left={workArea:{x:-1920,y:0,width:1920,height:1040}};
  const saved={version:1,maximized:false,bounds:{x:-1690,y:45,width:1200,height:720}};
  assert.equal(W.resolveBounds(saved,[primary,left],primary).bounds.x,-1690);
  assert.ok(W.resolveBounds(saved,[primary],primary).bounds.x>=0);
  assert.equal(W.normalize({version:1,bounds:{x:12,y:12,width:-1,height:100}}),null);
});
test('desktop saving does not report success when the native dialog is cancelled',async()=>{
  const writes=[];
  const notices=[];
  const engine=controller({
    info:async()=>({status:'ok'}),
    open:async()=>({status:'ok',kind:'pln',name:'test.pln',text:'<file/>'}),
    save:async payload=>{writes.push(payload);return {status:'cancelled'};}
  },{
    plan:text=>notices.push(text),backup(){},notice:text=>notices.push(text),
    readyForIncoming:()=>true
  });
  assert.equal(await engine.open('pln'),true);
  assert.equal(await engine.save('pln','<file/>','test.pln'),false);
  assert.equal(writes.length,1);
  assert.deepEqual(notices,['<file/>']);
});
test('alternate airport changes the fuel distance and survives route draft roundtrip',()=>{
  const from={code:'EPWA',lat:52,lon:21},to={code:'EPKK',lat:50,lon:20},alternate={code:'EPKT',lat:50.5,lon:19.1};
  const plan={from,to,alternate,via:[],alt:6500,rules:'VFR'};
  const a=A.snapshot(plan,R);
  assert.equal(a.from,'EPKK');
  assert.ok(a.nm>30);
  assert.equal(A.fuelSettings(plan,{alternate:3,burn:27},R).alternate,a.nm);
  let serialized;
  const store={setItem:(_,s)=>{serialized=s;},getItem:()=>serialized};
  R.writeDraft(store,plan,{lat:51,lon:20,zoom:15});
  const map=new Map([from,to,alternate].map(x=>[x.code,x]));
  assert.equal(R.readDraft(store,map).plan.alternate,alternate);
  assert.throws(()=>R.validate({...plan,alternate:to}),/запасной/);
});
