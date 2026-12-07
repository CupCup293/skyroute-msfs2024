'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require('playwright');
const version=require('../package.json').version;

test('packaged EFB app opens the planner without legacy gauge globals',async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined});
  try {
    const page=await browser.newPage({viewport:{width:950,height:700}});
    const errors=[];
    page.on('pageerror',error=>errors.push(String(error)));
    page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
    // Serve the fixture from a simulated origin so localStorage is available
    // just as it is in the tablet; no real network request is made.
    await page.route('https://skyroute.test/',route=>route.fulfill({
      contentType:'text/html',body:'<!doctype html><main id="tablet"></main>'
    }));
    await page.goto('https://skyroute.test/');
    await page.evaluate(()=>{
      // Test actual app mounting with DOM conveniences unavailable.
      const saved=[];
      function drop(proto,key){
        const descriptor=Object.getOwnPropertyDescriptor(proto,key);
        if(descriptor){saved.push([proto,key,descriptor]);delete proto[key];}
      }
      for(const p of [Element.prototype,DocumentFragment.prototype,CharacterData.prototype]){
        for(const name of ['append','prepend','replaceChildren','before','after','remove'])drop(p,name);
      }
      drop(Array.prototype,'flat');
      drop(Object,'fromEntries');
      drop(Object,'hasOwn');
      drop(window,'queueMicrotask');

      drop(NodeList.prototype,Symbol.iterator);
      window.restoreLegacy=()=>saved.forEach(([p,k,d])=>Object.defineProperty(p,k,d));
      window.testLatitude=52.1657;
      window.testTelemetry=[];
      // Coherent's local HTTP bridge is replaced in the simulated shell.
      // Windows smoke tests exercise the real listener independently.
      window.XMLHttpRequest=class {
        open(method,url){this.method=method;this.url=url;}
        setRequestHeader(){}
        send(body){
          if(this.url!=='http://127.0.0.1:48921/skyroute/v1/route')throw Error('Unexpected telemetry URL');
          if(this.method==='POST')window.testTelemetry.push(JSON.parse(body));
          this.status=204;this.responseText='';
          Promise.resolve().then(()=>this.onload?.());
        }
      };
      window.SimVar={GetSimVarValue(name){
        if(name==='PLANE LATITUDE')return window.testLatitude;
        if(name==='PLANE LONGITUDE')return 20.9671;
        if(name==='PLANE HEADING DEGREES TRUE')return 263;
        return undefined;
      }};
      window.msfssdk={
        DisplayComponent:class {destroy(){}},
        Subject:{create:value=>({get:()=>value})},
        FSComponent:{createRef:()=>({instance:null}),buildComponent:(tag,props)=>({tag,props})}
      };
      const apps=[], bus={};
      window.busReady=false;
      window.EFB_API={
        get bus(){
          if(!window.busReady)throw Error('EFB bus has not been initialized');
          return bus;
        },
        apps:()=>({getArray:()=>apps}),
        use(Type){
          const app=new Type();
          window.efbInstalled=app._install({bus:{}}).then(()=>{apps.push(app);return app;});
        },
        loadCss(){return Promise.resolve();}
      };
    });
    const asset=path.resolve(__dirname,'../dist/skyroute-msfs2024/html_ui/efb_ui/efb_apps/SkyRouteApp');
    await page.addStyleTag({path:path.join(asset,'skyroute.css')});
    await page.addScriptTag({path:path.join(asset,'SkyRouteApp.js')});
    await page.evaluate(()=>{window.busReady=true;});
    await page.waitForFunction(()=>Boolean(window.efbInstalled));
    const result=await page.evaluate(async()=>{
      const app=await window.efbInstalled;
      if(!app?.isReady)throw Error('The launcher did not get a ready app.');
      const node=app.render();
      const view=new node.tag(node.props);
      const element=view.render();
      const mount=document.createElement(element.tag);
      mount.className=element.props.class;
      element.props.ref.instance=mount;
      document.querySelector('#tablet').appendChild(mount);
      try {
        if(typeof Object.hasOwn!=='undefined') throw Error('Legacy test must remove Object.hasOwn');
        if(window.SkyFuel) throw Error('Planner assets loaded before the view opened');
        view.onAfterRender();
        if(!mount.querySelector('canvas')) throw Error(mount.textContent);
        const loadProfile=(id)=>window.SkyFuel.load({getItem:()=>JSON.stringify({version:1,id})});
        if(loadProfile('jet').profile!=='jet' || loadProfile('constructor').profile!=='piston')
          throw Error('Profile lookup did not preserve own-property semantics');
        const search=mount.querySelector('input[role=combobox]');
        if(!search)throw Error('Airport search did not mount');
        search.value='KJFK';
        search.dispatchEvent(new Event('input',{bubbles:true}));
        if(search.getAttribute('aria-expanded')!=='true')throw Error('Search did not open');
        search.dispatchEvent(new FocusEvent('focusout',{bubbles:true}));
        await Promise.resolve();
        if(search.getAttribute('aria-expanded')!=='false')throw Error('Search did not close on blur');
      } finally { window.restoreLegacy(); }
      window.tabletView=view;
      return [app.internalName,app.getVersion(),typeof window.RegisterViewListener];
    });
    assert.deepEqual(result,['SkyRouteApp',version,'undefined']);
    await page.waitForFunction(()=>window.__skyrouteEfbBoot?.phase==='visible');
    await page.locator('#tablet .sky-map > canvas').waitFor({state:'visible'});
    // Wait for the background relay's first tick before moving the mock aircraft.
    await page.waitForFunction(()=>window.testTelemetry.some(entry=>entry?.state==='position'&&typeof entry.version==='string'&&Math.abs((entry.fix?.lat||0)-52.1657)<.00001),null,{timeout:6500});
    const fontState=await page.evaluate(async()=>{
      const button=document.querySelector('[data-act=ownship]');
      const faces=await Promise.all([
        document.fonts.load('400 13px "SkyRoute Noto Sans"','Маршрут'),
        document.fonts.load('600 13px "SkyRoute Noto Sans"','Самолёт')
      ]);
      return {loaded:faces.map(group=>group.map(face=>face.status)),style:getComputedStyle(button).fontFamily,icon:!!button.querySelector('svg')};
    });
    assert.deepEqual(fontState.loaded,[['loaded'],['loaded']]);
    assert.match(fontState.style,/SkyRoute Noto Sans/);
    assert.equal(fontState.icon,true);
    assert.equal(await page.getByRole('button',{name:'Пример',exact:true}).count(),0);
    for(const [role,code] of [['Вылет','EPWA'],['Прилёт','EPKK']]){
      const input=page.getByRole('combobox',{name:role,exact:true});
      await input.fill(code);await input.press('Enter');
    }
    await page.getByRole('button',{name:'Ввести координаты…',exact:true}).click();
    await page.locator('[data-coord=lat]').fill('51.38');
    await page.locator('[data-coord=lon]').fill('20.60');
    await page.getByRole('button',{name:'Готово',exact:true}).click();
    await page.getByRole('button',{name:'Уместить маршрут на карте',exact:true}).click();

    assert.equal(await page.getByText('План готов',{exact:true}).isVisible(),true);
    const ruler=page.getByRole('button',{name:'Измерить расстояние'});
    const mapCanvas=page.locator('.sky-map canvas');
    const beforeCount=await page.locator('tbody tr').count();
    await ruler.click();
    await mapCanvas.click({position:{x:110,y:137}});
    await mapCanvas.click({position:{x:230,y:208}});
    assert.match(await page.locator('[data-ruler-result]').textContent(),/NM.*км.*ист\./);
    assert.equal(await page.locator('tbody tr').count(),beforeCount);
    await page.getByRole('button',{name:'Сбросить замер'}).click();
    assert.equal(await page.locator('[data-ruler-result]').textContent(),'');
    await ruler.click();
    await ruler.click();
    await mapCanvas.press('Enter');
    await mapCanvas.press('ArrowRight');
    await mapCanvas.press('Enter');
    assert.match(await page.locator('[data-ruler-result]').textContent(),/NM/);
    await mapCanvas.press('Escape');
    assert.equal(await ruler.getAttribute('aria-pressed'),'false');
    const runwayRow=page.locator('tbody tr').nth(1);
    const oldCoords=await runwayRow.locator('td').nth(1).textContent();
    await page.getByRole('button',{name:'Показать детали WP01'}).click();
    await page.getByRole('button',{name:'На карте',exact:true}).click();
    const inspect=page.getByRole('button',{name:'Осмотреть точки маршрута'});
    await inspect.click();
    const box=await mapCanvas.boundingBox();
    await mapCanvas.click({position:{x:Math.floor(box.width/2),y:Math.floor(box.height/2)}});
    assert.match(await page.locator('[data-point-message]').textContent(),/WP01/);
    await page.getByRole('button',{name:'Переместить',exact:true}).click();
    await mapCanvas.click({position:{x:Math.floor(box.width/2)+45,y:Math.floor(box.height/2)-25}});
    assert.notEqual(await runwayRow.locator('td').nth(1).textContent(),oldCoords);
    assert.equal(await page.locator('tbody tr').count(),beforeCount);
    const undo=page.getByRole('button',{name:'Отменить правку маршрута'});
    const redo=page.getByRole('button',{name:'Повторить правку маршрута'});
    await undo.click();
    assert.equal(await runwayRow.locator('td').nth(1).textContent(),oldCoords);
    await redo.click();
    assert.notEqual(await runwayRow.locator('td').nth(1).textContent(),oldCoords);
    await page.getByRole('button',{name:'Уместить маршрут на карте',exact:true}).click();
    await page.getByRole('button',{name:'Вставить точку',exact:true}).click();
    const onLine=await mapCanvas.evaluate(canvas=>{
      const R=window.SkyRoute, saved=JSON.parse(localStorage.getItem(R.DRAFT_KEY));
      const from={lat:52.166,lon:20.967};
      const arc=R.greatCircle(from,saved.via[0],5);
      const p=arc[Math.floor(arc.length/2)];
      const {width:w,height:h}=canvas.getBoundingClientRect();
      const scale=w*saved.view.zoom/360;
      return {x:w/2+R.wrapLon(p.lon-saved.view.lon)*scale,y:h/2+(saved.view.lat-p.lat)*scale};
    });
    await mapCanvas.click({position:onLine});
    assert.equal(await page.locator('tbody tr').count(),beforeCount+1);
    await undo.click();
    assert.equal(await page.locator('tbody tr').count(),beforeCount);
    await mapCanvas.press('Escape');
    assert.equal(await inspect.getAttribute('aria-pressed'),'false');
    await page.getByRole('button',{name:'Показать детали EPWA'}).click();
    await page.getByRole('button',{name:'На карте',exact:true}).click();
    const center=await mapCanvas.boundingBox();
    await mapCanvas.click({button:'right',position:{x:center.width/2,y:center.height/2}});
    assert.match(await page.locator('[data-map-menu-title]').textContent(),/EPWA/);
    await page.getByRole('button',{name:'Показать ВПП',exact:true}).click();
    await page.waitForFunction(()=>Number(document.querySelector('canvas').dataset.visibleRunways)>=2);
    const beforePan=await page.locator('tbody tr').count();
    const where=await mapCanvas.boundingBox();
    await page.mouse.move(where.x+where.width/2,where.y+where.height/2);
    await page.mouse.down({button:'middle'});
    await page.mouse.move(where.x+where.width/2+85,where.y+where.height/2+20,{steps:5});
    await page.mouse.up({button:'middle'});
    assert.equal(await page.locator('tbody tr').count(),beforePan);
    const panCenter=await mapCanvas.evaluate(()=>JSON.parse(localStorage.getItem('skyroute.route.v1')).view);
    assert.ok(Math.abs(panCenter.lon-20.967)>0.03);
    await page.getByRole('button',{name:'Действия на карте',exact:true}).click();
    await page.getByRole('button',{name:'Добавить точку',exact:true}).click();
    assert.equal(await page.locator('tbody tr').count(),beforePan+1);
    await undo.click();
    assert.equal(await page.locator('tbody tr').count(),beforePan);
    await page.getByRole('button',{name:'Уместить маршрут на карте',exact:true}).click();

    // Saving a PLN records a file event; this catches DOM helpers being
    // accidentally invoked on the non-DOM diagnostics journal.
    const save=page.waitForEvent('download');
    await page.locator('[data-file-menu] summary').click();
    await page.getByRole('button',{name:'Сохранить .PLN',exact:true}).click();
    assert.match((await save).suggestedFilename(),/\.pln$/i);
    assert.match(await page.locator('.sky-status').textContent(),/Файл \.PLN сохранён/);
    const marker=page.getByRole('button',{name:'Показать мой самолёт'});
    await marker.click();
    assert.match(await marker.getAttribute('title'),/52\.166.*20\.967/);
    await page.waitForFunction(()=>{
      const canvas=document.querySelector('#tablet canvas');
      const pixel=canvas.getContext('2d').getImageData(Math.round(canvas.width/2),Math.round(canvas.height/2),1,1).data;
      return pixel[1]>200 && pixel[2]>175 && pixel[0]<200;
    });
    const follow=page.getByRole('button',{name:'Следить за самолётом'});
    await follow.click();
    assert.equal(await follow.getAttribute('aria-pressed'),'true');
    await page.evaluate(()=>{window.testLatitude=53.375;});
    await page.waitForFunction(()=>document.querySelector('[data-out=coords]').textContent.includes('53.375'));
    await mapCanvas.press('ArrowLeft');
    assert.equal(await follow.getAttribute('aria-pressed'),'false');
    await page.evaluate(()=>{window.testLatitude=Infinity;});
    await page.waitForFunction(()=>document.querySelector('[data-act=ownship]').disabled);
    await page.setViewportSize({width:380,height:680});
    const tabs=await page.locator('.sky-workbench-tab').evaluateAll(nodes=>nodes.map(node=>{const box=node.getBoundingClientRect();return [box.top,box.height];}));
    assert.equal(tabs.length,4);
    assert.ok(tabs.every(([top,height])=>Math.abs(top-tabs[0][0])<1&&height<=40));
    const controls=await page.locator('.sky-map-tools').boundingBox();
    const narrowCanvas=await mapCanvas.boundingBox();
    assert.ok(controls.x+controls.width<=narrowCanvas.x+narrowCanvas.width+1);

    // A cached tablet page can hide and later reappear without reinstalling.
    await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')));
    const stoppedAt=await page.evaluate(()=>window.testTelemetry.length);
    await page.waitForTimeout(1700);
    assert.equal(await page.evaluate(()=>window.testTelemetry.length),stoppedAt);
    await page.evaluate(()=>{
      window.testLatitude=53.375;
      window.dispatchEvent(new Event('pageshow'));
    });
    await page.waitForFunction(count=>window.testTelemetry.length>count&&
      window.testTelemetry[window.testTelemetry.length-1].fix?.lat===53.375,stoppedAt);
    assert.deepEqual(errors,[]);
    await page.evaluate(async()=>{
      window.tabletView.destroy();
      const app=await window.efbInstalled;
      const node=app.render(), view=new node.tag(node.props), element=view.render();
      const mount=document.createElement(element.tag);
      mount.className=element.props.class;
      element.props.ref.instance=mount;
      document.querySelector('#tablet').append(mount);
      HTMLCanvasElement.prototype.getContext=()=>null;
      view.onAfterRender();
    });
    const diagnostic=await page.getByRole('alert').last().textContent();
    assert.match(diagnostic,/EFB-MOUNT.*Canvas 2D/);
  } finally {await browser.close();}
});
