'use strict';
const assert=require('node:assert/strict');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {test}=require('node:test');
const fs=require('node:fs/promises');
const {chromium}=require('playwright');

test('offline planner: route, aircraft, local storage, export and narrow layout',{timeout:60000},async()=>{
  const browser=await chromium.launch({
    executablePath:process.env.CHROMIUM_PATH||undefined,
    args:process.env.CHROMIUM_PATH?['--disable-dev-shm-usage']:[]
  });
  const errors=[];
  try{
    const context=await browser.newContext({viewport:{width:1280,height:840},
      deviceScaleFactor:2,offline:true,reducedMotion:'reduce'});
    const page=await context.newPage();
    page.on('pageerror',error=>errors.push(String(error)));
    page.setDefaultTimeout(7500);
    const url=pathToFileURL(path.resolve(__dirname,'../dist/SkyRoute-2024-offline.html')).href;
    await page.goto(url);
    assert.equal(await page.locator('#skyroute').getAttribute('data-nav-chrome'),'true');
    assert.equal(await page.getByRole('group',{name:'Инструменты карты'}).locator('[data-slot=button]').count(),2);
    const tabs=page.getByRole('tablist',{name:'Разделы SkyRoute'});
    const tab=name=>tabs.getByRole('tab',{name,exact:true});
    const capture=async (name,file)=>{
      const folder=process.env.SKYROUTE_SCREENSHOTS_DIR;
      if(!folder)return;
      await fs.mkdir(folder,{recursive:true});
      await tab(name).click();
      await page.evaluate(()=>{
        document.querySelector('.sky-panel').scrollTop=0;
        window.scrollTo(0,0);
      });
      await page.screenshot({path:path.join(folder,file),animations:'disabled',scale:'css',fullPage:true});
    };
    const canvas=page.locator('.sky-map > canvas');
    await page.waitForFunction(()=>document.querySelector('canvas').width>1000);
    const dpr=await canvas.evaluate(c=>c.width/c.getBoundingClientRect().width);
    assert.ok(dpr>1.98&&dpr<=2);
    assert.equal(await page.locator('[data-act="send"]').isVisible(),false);
    assert.equal(await page.getByText('Отправка доступна в SkyRoute для Windows и MSFS',{exact:true}).isVisible(),true);
    assert.equal(await page.getByRole('button',{name:'Пример',exact:true}).count(),0);
    for(const [role,code] of [['Вылет','EPWA'],['Прилёт','EPKK']]){
      const input=page.getByRole('combobox',{name:role,exact:true});
      await input.fill(code);await input.press('Enter');
    }
    await page.getByRole('button',{name:'Ввести координаты…',exact:true}).click();
    await page.locator('[data-coord=lat]').fill('51.38');
    await page.locator('[data-coord=lon]').fill('20.60');
    await page.getByRole('button',{name:'Готово',exact:true}).click();
    const wx=page.locator('[data-wx-input]');
    await wx.evaluate(input=>{
      input.value='EPKK 121200Z 27012KT';
      input.dispatchEvent(new Event('input',{bubbles:true}));
    });
    assert.match(await page.locator('[data-wx-result]').textContent(),/270° · 12.0 kt/);
    const bottom=page.locator('.sky-bottom');
    assert.equal(await bottom.locator('tbody tr').count(),3);
    const mapBox=await canvas.boundingBox();
    assert.ok((await bottom.boundingBox()).y>=mapBox.y+mapBox.height-1);
    await bottom.getByRole('button',{name:'Профиль высоты',exact:true}).click();
    assert.equal(await bottom.locator('[data-bottom-route]').isVisible(),false);
    assert.equal(await bottom.locator('[data-profile-chart]').isVisible(),true);
    assert.equal(await bottom.locator('[data-vertical]').isVisible(),true);
    assert.match(await bottom.locator('[data-profile-alt]').innerText(),/TOD/);
    assert.match(await bottom.locator('[data-profile-eta]').innerText(),/UTC/);
    await bottom.locator('[data-elevation=to]').fill('20000');
    assert.equal(await bottom.locator('[data-vertical]').isVisible(),false);
    await bottom.locator('[data-elevation=to]').fill('0');
    assert.equal(await bottom.locator('[data-vertical]').isVisible(),true);
    assert.equal(await bottom.locator('[data-profile-track] button').count(),3);
    await bottom.getByRole('button',{name:/Показать на карте EPKK/}).click();
    await bottom.getByRole('button',{name:'Точки маршрута',exact:true}).click();
    assert.match(await bottom.locator('.sky-leg-inspector-title strong').textContent(),/EPKK/);
    await bottom.locator('summary').click();
    assert.equal(await bottom.locator('[data-bottom-route]').isVisible(),false);
    await bottom.locator('summary').click();
    assert.equal(await bottom.locator('[data-bottom-route]').isVisible(),true);
    await page.getByRole('button',{name:'Уместить маршрут на карте',exact:true}).click();
    await page.getByRole('button',{name:'Найти аэропорт',exact:true}).click();
    const finder=page.getByRole('combobox',{name:'Поиск аэропорта',exact:true});
    await finder.fill('EPKT');await finder.press('Enter');
    assert.match(await page.locator('[data-airport-title]').textContent(),/EPKT/);
    assert.equal(await page.locator('tbody tr').count(),3);
    assert.match(await page.locator('[data-field=to] input').inputValue(),/EPKK/);
    await page.getByRole('button',{name:'Закрыть превью аэропорта',exact:true}).click();
    assert.equal(await page.locator('tbody tr').count(),3);
    const fuelBeforeAlternate=await page.locator('[data-brief=fuel]').textContent();
    await page.getByText('Запасной аэродром',{exact:true}).click();
    const alternate=page.getByLabel('Код или название',{exact:true});
    await alternate.fill('EPKT');
    await alternate.press('Enter');
    await page.getByText('Запасной · EPKT',{exact:true}).waitFor();
    assert.notEqual(await page.locator('[data-brief=fuel]').textContent(),fuelBeforeAlternate);
    await page.reload();
    await page.getByText('Запасной · EPKT',{exact:true}).waitFor();
    await page.getByText('Запасной · EPKT',{exact:true}).click();
    await page.getByRole('button',{name:'Убрать запасной',exact:true}).click();
    assert.equal(await page.locator('[data-brief=fuel]').textContent(),fuelBeforeAlternate);
    const selector=page.getByRole('combobox',{name:'Самолёт',exact:true});
    await page.getByRole('button',{name:/^Показать детали [NS]\d/}).click();
    assert.match(await page.locator('.sky-leg-inspector-title').textContent(),/EPWA → [NS]\d/);
    await page.getByRole('button',{name:'На карте',exact:true}).click();
    const snapshot=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('skyroute.route.v1')).view);
    const beforePan=(await snapshot()).lon;
    await canvas.press('ArrowRight');
    assert.notEqual((await snapshot()).lon,beforePan);
    await canvas.press('Home');
    await tab('Маршрут').focus();
    await tab('Маршрут').press('ArrowRight');
    assert.equal(await tab('Самолёт').getAttribute('aria-selected'),'true');
    assert.equal(await selector.count(),1);
    await tab('Самолёт').press('Home');
    assert.equal(await tab('Маршрут').getAttribute('aria-selected'),'true');
    const routeInput=page.getByLabel('Вылет',{exact:true});
    await routeInput.fill('EPW');
    await routeInput.press('ArrowDown');
    assert.match(await routeInput.getAttribute('aria-activedescendant'),/option/);
    await routeInput.press('Enter');
    assert.match(await routeInput.inputValue(),/^EPWA/);
    assert.equal(await routeInput.getAttribute('aria-expanded'),'false');
    const beforePinch=(await snapshot()).zoom;
    const pointsBefore=await page.locator('tbody tr').count();
    await canvas.evaluate(c=>{
      const r=c.getBoundingClientRect();
      const p=(name,id,x,y)=>c.dispatchEvent(new PointerEvent(name,{
        pointerId:id,pointerType:'touch',clientX:r.left+x,clientY:r.top+y,bubbles:true,button:0
      }));
      p('pointerdown',31,250,250);p('pointerdown',32,350,250);
      p('pointermove',32,395,250);p('pointerup',32,395,250);p('pointerup',31,250,250);
    });
    assert.ok((await snapshot()).zoom>beforePinch);
    assert.equal(await page.locator('tbody tr').count(),pointsBefore);
    await page.getByRole('button',{name:'Уместить маршрут на карте',exact:true}).click();
    const regular=await page.locator('[data-brief=fuel]').textContent();
    await selector.selectOption('jet');
    assert.notEqual(await page.locator('[data-brief=fuel]').textContent(),regular);
    assert.equal(await page.getByLabel('Расход, кг/ч',{exact:true}).isVisible(),false);
    await page.getByRole('button',{name:'Ввести координаты…'}).click();
    const lat=page.getByLabel('Широта',{exact:true}),lon=page.getByLabel('Долгота',{exact:true});
    await lat.fill('99');await lon.fill('20,2');await lon.press('Enter');
    assert.equal(await lat.getAttribute('aria-invalid'),'true');
    await lat.fill('50,82');await lon.press('Enter');
    assert.equal(await page.locator('tbody tr').count(),4);
    await tab('Библиотека').click();
    const library=page.locator('[data-library=routes]');
    await library.getByLabel('Название маршрута').fill('Контрольный маршрут');
    await library.getByRole('button',{name:'Сохранить новый'}).click();
    const id=await library.getByLabel('Список маршрутов').inputValue();
    assert.ok(id);
    await tab('Маршрут').click();
    await page.getByRole('button',{name:'Очистить маршрут'}).click();
    await page.reload();
    assert.equal(await selector.inputValue(),'jet');
    await tab('Библиотека').click();
    await library.getByLabel('Список маршрутов').selectOption(id);
    await library.getByRole('button',{name:'Открыть',exact:true}).click();
    assert.equal(await page.locator('tbody tr').count(),4);
    const downloaded=page.waitForEvent('download');
    await page.locator('[data-file-menu] summary').click();
    await page.getByRole('button',{name:'Сохранить .PLN'}).click();
    const pln=await downloaded;
    assert.equal(pln.suggestedFilename(),'EPWA-EPKK-MSFS2024.pln');
    const original=await require('node:fs/promises').readFile(await pln.path(),'utf8');
    const withProcedure=original.replace('    <ATCWaypoint ','    <ApproachDetails><ApproachTypeFP>ILS</ApproachTypeFP></ApproachDetails>\r\n    <ATCWaypoint ');
    const choosePln=buffer=>page.locator('[data-file=pln]').setInputFiles({name:'route.pln',mimeType:'application/xml',buffer:Buffer.from(buffer)});
    await choosePln(withProcedure);
    await page.locator('.sky-status').filter({hasText:'SID'}).waitFor();
    assert.equal(await page.locator('tbody tr').count(),4);
    await tab('Маршрут').click();
    await page.getByRole('button',{name:'Очистить маршрут'}).click();
    await choosePln(original);
    await page.locator('[data-pln-stage]').waitFor();
    assert.equal(await page.locator('tbody tr').count(),0);
    await page.getByRole('button',{name:'Открыть маршрут',exact:true}).click();
    assert.equal(await page.locator('tbody tr').count(),4);
    await tab('Библиотека').click();
    await page.getByText('Резервная копия',{exact:true}).click();
    const backupWait=page.waitForEvent('download');
    await page.getByRole('button',{name:'Скачать копию',exact:true}).click();
    const backup=await backupWait;
    assert.match(backup.suggestedFilename(),/^SkyRoute-backup-.*\.json$/);
    const backupBytes=await require('node:fs/promises').readFile(await backup.path());
    await page.locator('[data-file=backup]').setInputFiles({name:'backup.json',mimeType:'application/json',buffer:backupBytes});
    await page.getByRole('button',{name:'Добавить в библиотеку',exact:true}).click();
    await page.locator('[data-backup-status]').filter({hasText:'Уже было в библиотеке: 1'}).waitFor();
    if(process.env.SKYROUTE_SCREENSHOTS_DIR)await page.setViewportSize({width:1440,height:1040});
    await tab('Маршрут').click();
    const layerControl=page.getByText('Слои карты',{exact:true});
    await layerControl.click();
    const airportsOnMap=page.getByLabel('Аэродромы на карте',{exact:true});
    await airportsOnMap.selectOption('off');
    await page.locator('[data-layer-count]').filter({hasText:'маршрут виден'}).waitFor();
    assert.equal(await page.locator('tbody tr').count(),4);
    await page.reload();
    await layerControl.click();
    assert.equal(await airportsOnMap.inputValue(),'off');
    await page.getByLabel('Границы стран',{exact:true}).uncheck();
    await page.getByRole('button',{name:'Сбросить',exact:true}).click();
    assert.equal(await airportsOnMap.inputValue(),'auto');
    assert.ok(await page.getByLabel('Границы стран',{exact:true}).isChecked());
    if(process.env.SKYROUTE_SCREENSHOTS_DIR){
      await fs.mkdir(process.env.SKYROUTE_SCREENSHOTS_DIR,{recursive:true});
      await page.evaluate(()=>window.scrollTo(0,0));
      await page.screenshot({path:path.join(process.env.SKYROUTE_SCREENSHOTS_DIR,'05-map-layers.png'),
        animations:'disabled',scale:'css',fullPage:true});
    }
    await layerControl.press('Escape');
    await capture('Библиотека','03-library.png');
    await tab('Самолёт').click();
    await selector.selectOption('piston');
    await page.getByText('Дополнительно',{exact:true}).click();
    await capture('Самолёт','02-aircraft.png');
    if(process.env.SKYROUTE_SCREENSHOTS_DIR){
      await tab('Маршрут').click();
      await page.getByRole('button',{name:/^Показать детали [NS]\d/}).click();
      await capture('Маршрут','01-route.png');
    }
    await tab('MSFS').click();
    assert.match(await page.locator('.sky-diagnostics').textContent(),/Автономный просмотр/);
    assert.equal(await page.getByRole('button',{name:'Дозаправить по плану'}).isVisible(),false);
    await capture('MSFS','04-msfs.png');
    await page.setViewportSize({width:540,height:900});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),540);
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
});


test('desktop map keeps neutral colors and the extended zoom after restart',{timeout:30000},async()=>{
  const browser=await chromium.launch({
    executablePath:process.env.CHROMIUM_PATH||undefined,
    args:process.env.CHROMIUM_PATH?['--disable-dev-shm-usage']:[]
  });
  try {
    const page=await browser.newPage({viewport:{width:820,height:620},offline:true,reducedMotion:'reduce'});
    const url=pathToFileURL(path.resolve(__dirname,'../dist/SkyRoute-2024-offline.html')).href;
    await page.goto(url);
    const canvas=page.locator('.sky-map > canvas');
    const plus=page.getByRole('button',{name:'Приблизить',exact:true});
    const group=page.locator('.sky-map-meta .nav-map-zoom');
    assert.equal(await group.getByRole('button').count(),3);
    assert.equal(await page.locator('.sky-map-coords').count(),0);
    const layout=await group.evaluate(el=>{
      const r=el.getBoundingClientRect();
      const map=el.closest('.sky-map').getBoundingClientRect();
      return {right:map.right-r.right,bottom:map.bottom-r.bottom,
        theme:getComputedStyle(document.querySelector('.sky-shell')).backgroundColor};
    });
    assert.ok(layout.right>=0&&layout.right<20&&layout.bottom>=0&&layout.bottom<20);
    assert.equal(layout.theme,'rgb(16, 16, 16)');
    const level=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('skyroute.route.v1')).view.zoom);
    for(let i=0;i<24;i++)await plus.click();
    assert.equal(await level(),2880);
    await page.reload();
    await page.getByRole('button',{name:'Приблизить',exact:true}).waitFor();
    await page.getByRole('button',{name:'Отдалить',exact:true}).click();
    assert.ok(Math.abs((await level())-2880/1.45)<0.001);
    for(const [role,id] of [['Вылет','EPWA'],['Прилёт','EPKK']]){
      const input=page.getByRole('combobox',{name:role,exact:true});
      await input.fill(id);
      await input.press('Enter');
    }
    await canvas.press('Home');
    assert.ok((await level())<=28);
  } finally { await browser.close(); }
});

test('left-drag moves only the waypoint, middle pans, and right click opens its edit menu',{timeout:30000},async()=>{
  const browser=await chromium.launch({
    executablePath:process.env.CHROMIUM_PATH||undefined,
    args:process.env.CHROMIUM_PATH?['--disable-dev-shm-usage']:[]
  });
  try {
    const page=await browser.newPage({viewport:{width:1180,height:800},offline:true,reducedMotion:'reduce'});
    const url=pathToFileURL(path.resolve(__dirname,'../dist/SkyRoute-2024-offline.html')).href;
    await page.goto(url);
    const canvas=page.locator('.sky-map > canvas');
    await canvas.waitFor();
    assert.equal(await page.locator('[data-flight-panel],[data-act=ruler]').count(),0);
    for(const [role,id] of [['Вылет','EPWA'],['Прилёт','EPKK']]){
      await page.getByRole('combobox',{name:role,exact:true}).fill(id);
      await page.getByRole('combobox',{name:role,exact:true}).press('Enter');
    }
    const add=async(lat,lon)=>{
      await page.getByRole('button',{name:'Ввести координаты…',exact:true}).click();
      await page.locator('[data-coord=lat]').fill(lat);
      await page.locator('[data-coord=lon]').fill(lon);
      await page.getByRole('button',{name:'Готово',exact:true}).click();
    };
    const plan=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('skyroute.route.v1')));
    await add('51.20','20.40');
    const first=await plan();
    await add('51.70','20.80');
    const inserted=await plan();
    assert.equal(inserted.via[0].lat,51.7);
    assert.equal(inserted.via[1].name,first.via[0].name);
    const firstName=inserted.via[0].name;
    await page.getByRole('button',{name:'Уместить маршрут на карте',exact:true}).click();
    const locate=()=>canvas.evaluate(el=>{
      const s=JSON.parse(localStorage.getItem('skyroute.route.v1'));
      const point=s.via[0],r=el.getBoundingClientRect();
      const scale=r.width*s.view.zoom/360;
      return {x:r.x+r.width/2+window.SkyRoute.wrapLon(point.lon-s.view.lon)*scale,
        y:r.y+r.height/2+(s.view.lat-point.lat)*scale};
    });
    const mapBox=await canvas.boundingBox();
    const beforePan=(await plan()).view;
    await page.mouse.move(mapBox.x+95,mapBox.y+230);
    await page.mouse.down({button:'left'});
    await page.mouse.move(mapBox.x+145,mapBox.y+260,{steps:5});
    await page.mouse.up({button:'left'});
    assert.deepEqual((await plan()).view,beforePan,'left drag on empty map must not pan');
    await page.mouse.move(mapBox.x+95,mapBox.y+230);
    await page.mouse.down({button:'middle'});
    await page.mouse.move(mapBox.x+145,mapBox.y+260,{steps:5});
    await page.mouse.up({button:'middle'});
    assert.notEqual((await plan()).view.lon,beforePan.lon,'middle drag still pans');
    await page.getByRole('button',{name:'Уместить маршрут на карте',exact:true}).click();
    let pos=await locate();
    await page.mouse.move(pos.x,pos.y);
    await page.mouse.down({button:'left'});
    await page.mouse.move(pos.x+25,pos.y-22,{steps:5});
    assert.equal((await plan()).via[0].lat,51.7,'drag preview must not save');
    await page.mouse.up({button:'left'});
    assert.notEqual((await plan()).via[0].lat,51.7);
    assert.equal((await plan()).via[0].name,firstName);
    await page.reload();
    await canvas.waitFor();
    assert.equal((await plan()).via[0].name,firstName);
    pos=await locate();
    await page.mouse.click(pos.x,pos.y,{button:'right'});
    assert.equal((await plan()).via[0].name,firstName,'right click does not move the waypoint');
    await page.getByRole('button',{name:'Изменить координаты',exact:true}).click();
    await page.locator('[data-coord=lat]').fill('51.69');
    await page.getByRole('button',{name:'Готово',exact:true}).click();
    assert.equal((await plan()).via[0].name,firstName);
    pos=await locate();
    await page.mouse.click(pos.x,pos.y,{button:'right'});
    await page.getByRole('button',{name:'Удалить точку',exact:true}).click();
    assert.equal((await plan()).via.length,1);
    await page.getByRole('button',{name:'Отменить правку маршрута',exact:true}).click();
    assert.equal((await plan()).via[0].name,firstName);
  } finally { await browser.close(); }
});

test('offline SimBrief JSON waits for confirmation before replacing the plan',{timeout:30000},async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined});
  try{
    const page=await browser.newPage({offline:true,viewport:{width:1280,height:840}});
    page.setDefaultTimeout(5000);
    await page.goto(pathToFileURL(path.resolve(__dirname,'../dist/SkyRoute-2024-offline.html')).href);
    await page.getByRole('tab',{name:'Библиотека',exact:true}).click();
    await page.locator('[data-ofp] summary').click();
    const data={origin:{icao_code:'EPWA'},destination:{icao_code:'EPKK'},
      general:{initial_altitude:'12000',flight_rules:'I'},navlog:{fix:[{ident:'ABC',pos_lat:51.4,pos_long:20.1}]}};
    await page.locator('[data-ofp-file]').setInputFiles({name:'ofp.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
    await page.locator('[data-ofp-apply]').waitFor();
    assert.match(await page.locator('[data-ofp-status]').textContent(),/EPWA → EPKK/);
    assert.equal(await page.locator('.sky-bottom tbody tr').count(),0);
    await page.locator('[data-ofp-apply]').click();
    assert.equal(await page.locator('.sky-bottom tbody tr').count(),3);
    assert.equal(await page.locator('[data-field=alt]').inputValue(),'12000');
  }finally{await browser.close();}
});

test('offline Taxi GPS imports a connected stand and holding point without editing the flight plan',{timeout:30000},async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined});
  try{
    const page=await browser.newPage({offline:true,viewport:{width:1280,height:840}});
    page.setDefaultTimeout(6000);
    await page.goto(pathToFileURL(path.resolve(__dirname,'../dist/SkyRoute-2024-offline.html')).href);
    const input=page.getByRole('combobox',{name:'Вылет',exact:true});
    await input.fill('EPWA');await input.press('Enter');
    await page.locator('[data-taxi] summary').click();
    const elements=[
      {type:'node',id:1,lat:52.165,lon:20.967,tags:{aeroway:'parking_position',ref:'P1'}},
      {type:'node',id:2,lat:52.166,lon:20.967,tags:{aeroway:'holding_position',ref:'A1'}},
      {type:'way',id:3,nodes:[1,2],tags:{aeroway:'taxiway',ref:'A'}}
    ];
    await page.locator('[data-taxi-file]').setInputFiles({name:'epwa.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({elements}))});
    await page.locator('[data-taxi-build]').click();
    assert.match(await page.locator('[data-taxi-summary]').textContent(),/111 м · A/);
    assert.equal(await page.locator('.sky-bottom tbody tr').count(),1);
    await page.locator('[data-taxi-clear]').click();
    assert.equal(await page.locator('[data-taxi-controls]').isVisible(),false);
  }finally{await browser.close();}
});

test('AutoRoute previews local airways and changes the plan only on apply',{timeout:30000},async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined});
  try{
    const page=await browser.newPage({offline:true,viewport:{width:1280,height:840}});
    page.setDefaultTimeout(6000);
    await page.goto(pathToFileURL(path.resolve(__dirname,'../dist/SkyRoute-2024-offline.html')).href);
    for(const [role,code] of [['Вылет','EPWA'],['Прилёт','EPKK']]){
      const input=page.getByRole('combobox',{name:role,exact:true});
      await input.fill(code);await input.press('Enter');
    }
    await page.locator('[data-auto-route] summary').click();
    const file=(name,text)=>({name,mimeType:'text/plain',buffer:Buffer.from(text)});
    await page.locator('[data-auto-files]').setInputFiles([
      file('earth_fix.dat','52.0 20.9 TESTA ENRT EP 0\n50.3 20.0 TESTB ENRT EP 0'),
      file('earth_awy.dat','TESTA EP 11 TESTB EP 11 N 1 0 600 T99')
    ]);
    await page.locator('[data-auto-build]').click();
    assert.match(await page.locator('[data-auto-result]').textContent(),/TESTA.*T99.*TESTB/);
    const rows=page.locator('.sky-bottom tbody tr');
    assert.equal(await rows.count(),2);
    await page.locator('[data-auto-apply]').click();
    assert.equal(await rows.count(),4);
    await page.locator('[data-act=undo-route]').click();
    assert.equal(await rows.count(),2);
  }finally{await browser.close();}
});

test(
  'flight desk: checklist, timeline controls, archive and small screen',
  { timeout: 30000 },
  async () => {
    const browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_PATH || undefined,
    });
    try {
      const page = await browser.newPage({ offline: true, viewport: { width: 1280, height: 840 } });
      page.setDefaultTimeout(6000);
      const failures = [];
      page.on('pageerror', (err) => failures.push(err.message));
      await page.goto(
        pathToFileURL(path.resolve(__dirname, '../dist/SkyRoute-2024-offline.html')).href,
      );
      await page.evaluate(() => {
        const end = Date.now() - 10000;
        localStorage.setItem(
          'skyroute.flights.v1',
          JSON.stringify([
            { route: 'EPWA → EPKK', end, nm: 119, minutes: 60, rate: 0.7, exact: true },
          ]),
        );
        localStorage.setItem(
          'skyroute.tracks.v1',
          JSON.stringify([
            {
              end,
              samples: [
                { lat: 52, lon: 21, seconds: 0, mslM: 200, groundMps: 60, nm: 0 },
                { lat: 51, lon: 20, seconds: 1800, mslM: 3000, groundMps: 100, nm: 65 },
                { lat: 50, lon: 20, seconds: 3600, mslM: 250, groundMps: 54, nm: 119 },
              ],
            },
          ]),
        );
      });
      await page.reload();
      for (const [role, code] of [
        ['Вылет', 'EPWA'],
        ['Прилёт', 'EPKK'],
      ]) {
        const input = page.getByRole('combobox', { name: role, exact: true });
        await input.fill(code);
        await input.press('Enter');
      }
      await page.locator('[data-desk-open]').click();
      const dialog = page.getByRole('dialog', { name: 'Центр полёта' });
      await dialog.waitFor();
      const item = dialog.getByRole('checkbox').first();
      await item.check();
      await dialog.getByLabel('Вылет UTC').fill('23:55');
      await dialog.getByText('Пересчитать', { exact: true }).click();
      assert.ok(await item.isChecked());
      await dialog.getByText('Репетиция', { exact: true }).click();
      await dialog.getByText('К TOD', { exact: true }).click();
      const slider = dialog.getByRole('slider');
      assert.ok(Number(await slider.inputValue()) > 0);
      await dialog.getByText('Старт', { exact: true }).click();
      await dialog.getByText('Пауза', { exact: true }).click();
      await dialog.getByText('Статистика', { exact: true }).click();
      await dialog.getByLabel('Фильтр рейсов').fill('EHAM');
      assert.equal(await dialog.locator('tbody tr').count(), 0);
      await dialog.getByLabel('Фильтр рейсов').fill('EPWA');
      await dialog.locator('tbody button').click();
      await dialog.getByText('Последняя минута', { exact: true }).click();
      assert.equal(Number(await slider.inputValue()), 3540);
      await page.setViewportSize({ width: 375, height: 660 });
      assert.ok(
        await dialog.locator('.jd-body').evaluate((n) => n.scrollWidth <= n.clientWidth + 1),
      );
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
      await page.keyboard.press('F8');
      await dialog.waitFor();
      assert.ok(await item.isChecked());
      assert.deepEqual(failures, []);
    } finally {
      await browser.close();
    }
  },
);

test(
  'pilot tools offline: METAR, calculations, notes and timer across tabs',
  { timeout: 30000 },
  async () => {
    const browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_PATH || undefined,
    });
    try {
      const page = await browser.newPage({ offline: true, viewport: { width: 1280, height: 840 } });
      page.setDefaultTimeout(5000);
      const errors = [];
      page.on('pageerror', (err) => errors.push(err.message));
      await page.goto(
        pathToFileURL(path.resolve(__dirname, '../dist/SkyRoute-2024-offline.html')).href,
      );
      for (const [role, code] of [
        ['Вылет', 'EPWA'],
        ['Прилёт', 'EPKK'],
      ]) {
        const input = page.getByRole('combobox', { name: role, exact: true });
        await input.fill(code);
        await input.press('Enter');
      }
      await page.keyboard.press('F8');
      await page.locator('[data-view=tools]').click();
      const pane = page.locator('.pt-page');
      const choose = (id) => page.locator('[data-tool=' + id + ']').click();
      assert.equal(await page.locator('[data-tool]').count(), 10);
      assert.match(await pane.textContent(), /координаты/);
      // Exercise source checkout without the runway snapshot, then a local test fixture.
      await page.evaluate(() => { window.SkyRunways = {}; });
      await choose('alternate');
      assert.match(await pane.textContent(), /Нет данных ВПП/);
      await page.evaluate(() => {
        window.SkyRunways.EPKT = [[50.47, 19.05, 50.47, 19.09, '09', '27', 45, 'ASP', 2800]];
      });
      await pane.getByLabel('Радиус, NM').fill('300');
      await pane.getByText('Обновить список').click();
      await pane.getByRole('button', { name: 'Назначить EPKT' }).click();
      assert.match(await pane.textContent(), /расчёт топлива обновлён/);
      await choose('wind');
      assert.equal(await pane.locator('tbody tr').count(), 1);
      await choose('fuel');
      assert.equal(await pane.locator('tbody tr').count(), 3);
      await choose('descent');
      await pane.getByLabel('Высота, ft').fill('10000');
      await pane.getByLabel('Цель, ft').fill('0');
      await pane.getByLabel('GS, kt').fill('180');
      await pane.getByLabel('До цели, NM').fill('30');
      assert.match(await pane.textContent(), /5.08 м/);
      await choose('metar');
      await pane.getByLabel('Текст METAR').fill('EPKK 121200Z 26012KT 6000 BKN025 10/04 Q1012');
      assert.match(await pane.textContent(), /MVFR/);
      await choose('density');
      assert.equal(await pane.getByLabel('QNH, гПа').inputValue(), '1012');
      await choose('sun');
      assert.equal(await pane.locator('.jd-card').count(), 3);
      await choose('notes');
      await pane.getByRole('textbox', { name: 'Заметка', exact: true }).fill('Gate A12');
      await choose('timer');
      await pane.getByText('Запустить', { exact: true }).click();
      await choose('notes');
      assert.equal(await pane.getByRole('textbox', { name: 'Заметка', exact: true }).inputValue(), 'Gate A12');
      await choose('timer');
      await pane.getByText('Пауза', { exact: true }).click();
      await pane.getByText('Сбросить', { exact: true }).click();
      assert.equal(await pane.locator('output').textContent(), '00:00:00');
      await page.setViewportSize({ width: 375, height: 660 });
      await choose('descent');
      assert.ok(await page.locator('.jd-body').evaluate((n) => n.scrollWidth <= n.clientWidth + 1));
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  },
);

test(
  'operations: saved route, multi-leg planning, airport heights and export offline',
  { timeout: 60000 },
  async () => {
    const browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_PATH || undefined,
    });
    try {
      const page = await browser.newPage({ offline: true, viewport: { width: 1200, height: 820 } });
      const errors = [];
      page.on('pageerror', (err) => errors.push(err.message));
      page.setDefaultTimeout(6000);
      await page.goto(
        pathToFileURL(path.resolve(__dirname, '../dist/SkyRoute-2024-offline.html')).href,
      );
      for (const [role, code] of [
        ['Вылет', 'EPWA'],
        ['Прилёт', 'EPKK'],
      ]) {
        const input = page.getByRole('combobox', { name: role, exact: true });
        await input.fill(code);
        await input.press('Enter');
      }
      async function open() {
        await page.keyboard.press('F8');
        await page.locator('[data-view=ops]').click();
      }
      const dialog = page.locator('dialog.jd');
      const pane = dialog.locator('.op-page');
      const click = (name) => dialog.getByRole('button', { name, exact: true }).click();
      await open();
      assert.match(await pane.textContent(), /позицию/);
      await click('Проверка');
      await click('GeoJSON');
      const data = JSON.parse(await pane.locator('textarea').inputValue());
      assert.equal(data.features[0].geometry.type, 'LineString');
      assert.deepEqual(
        data.features.slice(1).map((f) => f.properties.name),
        ['EPWA', 'EPKK'],
      );
      await click('Версии');
      await pane.getByLabel('Название версии').fill('Тестовый рейс');
      await click('Запомнить');
      assert.match(await pane.textContent(), /Тестовый рейс/);
      await click('Аэродромы');
      await click('В избранное');
      await pane.getByLabel('Высота поля ft').fill('789');
      await click('Сохранить высоту');
      await click('Серия рейсов');
      await pane.getByLabel('Цепочка ICAO').fill('EPWA EPKK EPWA');
      await click('Рассчитать серию');
      assert.equal(await pane.locator('tbody tr').count(), 2);
      await click('ICS');
      assert.equal((await pane.locator('textarea').inputValue()).split('BEGIN:VEVENT').length, 3);
      await pane.getByLabel('Цепочка ICAO').fill('EPWA EPWA');
      await click('Рассчитать серию');
      assert.equal(await pane.locator('tbody tr').count(), 0);
      await click('Разбор');
      assert.match(await pane.textContent(), /трека|треком/);
      await page.reload();
      await open();
      await click('Аэродромы');
      assert.equal(await pane.getByLabel('Высота поля ft').inputValue(), '789');
      assert.match(await pane.textContent(), /Убрать из избранного/);
      await click('Серия рейсов');
      assert.equal(await pane.getByLabel('Цепочка ICAO').inputValue(), 'EPWA EPKK EPWA');
      await page.setViewportSize({ width: 390, height: 780 });
      await click('Версии');
      assert.match(await pane.textContent(), /Тестовый рейс/);
      page.once('dialog', (d) => d.accept());
      await pane.getByRole('button', { name: 'Открыть', exact: true }).first().click();
      await dialog.waitFor({ state: 'hidden' });
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  },
);
