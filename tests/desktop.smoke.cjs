'use strict';

const assert=require('node:assert/strict');
const path=require('node:path');
const os=require('node:os');
const fs=require('node:fs/promises');
const {test}=require('node:test');
const http=require('node:http');
const {names:xpDatarefs}=require('../desktop/xplane-position.cjs');
const {_electron:electron}=require('playwright');

const executable=path.resolve('dist/windows/win-unpacked/SkyRoute.exe');

test('packaged desktop planner uses its secure origin and native file dialogs',{timeout:90000},async()=>{
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),'skyroute-desktop-test-'));
  const savePath=path.join(temp,'EPWA-EPKK-MSFS2024.pln');
  const backupPath=path.join(temp,'profile.json');
  const restoredPath=path.join(temp,'restored.pln');
  let application,flightLive=false,flightSamples=0;
  const xp=http.createServer((req,res)=>{
    res.setHeader('content-type','application/json');
    const endpoint=new URL(req.url,'http://127.0.0.1:8086');
    if(endpoint.pathname==='/api/v1/datarefs'){
      res.end(JSON.stringify({data:xpDatarefs.map((name,i)=>({name,id:101+i}))}));return;
    }
    const match=/^\/api\/v1\/datarefs\/(10[1-8])\/value$/.exec(endpoint.pathname);
    if(!match){res.statusCode=404;res.end();return;}
    const offset=Number(match[1])-101;
    if(offset===0&&flightLive)flightSamples++;
    res.end(JSON.stringify({data:[52.25+.0015*flightSamples,20.90,90,120,1050,900,0,flightSamples][offset]}));
  });
  try{
    await new Promise((resolve,reject)=>{xp.once('error',reject);xp.listen(8086,'127.0.0.1',resolve);});
    await fs.access(executable);
    application=await electron.launch({executablePath:executable,timeout:45000});
    const page=await application.firstWindow();
    page.setDefaultTimeout(7500);
    await page.locator('[data-desktop-build]').waitFor();
    const shots=path.resolve('dist/windows/ux');
    await fs.mkdir(shots,{recursive:true});
    const capture=async(view,name)=>{
      await view.screenshot({path:path.join(shots,name+'.png'),scale:'css'});
    };
    assert.equal(await page.locator('tbody tr').count(),0);
    await page.locator('[data-route-empty]').waitFor({state:'visible'});
    await capture(page,'first-run');
    await page.getByRole('button',{name:'Выбрать вылет',exact:true}).click();
    assert.equal(await page.locator('[data-field=from] input').evaluate(node=>node===document.activeElement),true);
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#skyroute').getAttribute('data-nav-chrome'),'true');
    assert.equal(await page.getByRole('group',{name:'Правки плана'}).locator('[data-slot=button]').count(),2);
    assert.equal(await page.locator('.sky-header [data-map-layers]').count(),1);
    assert.equal(await page.locator('.sky-map-meta .nav-map-zoom [data-act=map-fit][data-slot=button]').count(),1);
    assert.equal(await page.locator('.sky-map-coords').count(),0);
    assert.equal(await page.locator('.sky-shell').evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(16, 16, 16)');
    assert.equal(await page.locator('.sky-panel .nav-dock-title').textContent(),'Аэродромы');
    const ownship=page.getByRole('button',{name:'Показать мой самолёт',exact:true});
    await page.waitForFunction(()=>document.querySelector('[data-act=ownship]')?.title.includes('52.250'));
    await page.waitForFunction(()=>document.querySelector('[data-sim-badge]')?.textContent.includes('X‑Plane'));
    await ownship.click();
    assert.equal(page.url(),'skyroute://desktop/index.html');
    const dock=page.getByRole('button',{name:'Боковая панель маршрута'});
    const splitter=page.getByRole('separator',{name:'Ширина панели маршрута'});
    await splitter.press('ArrowLeft');
    assert.equal(await splitter.getAttribute('aria-valuenow'),'346');
    await dock.click();
    assert.equal(await page.locator('.sky-panel').isVisible(),false);
    assert.equal(await dock.getAttribute('aria-expanded'),'false');
    await dock.click();
    assert.equal(await splitter.getAttribute('aria-valuenow'),'346');
    assert.equal(await page.locator('.sky-panel').isVisible(),true);
    const isolation=await page.evaluate(async()=>{
      const info=await globalThis.SkyDesktop.info();
      return {info,hasNode:typeof window.require!=='undefined',rawIpc:typeof window.ipcRenderer!=='undefined'};
    });
    assert.equal(isolation.info.status,'ok');
    assert.equal(isolation.info.platform,'win32');
    assert.equal(isolation.info.packaged,true);
    assert.equal(isolation.hasNode,false);
    assert.equal(isolation.rawIpc,false);
    assert.equal(await page.locator('[data-act="send"]').isVisible(),true);
    assert.equal(await page.locator('[data-act="send"]').isDisabled(),true);
    const prefs=page.getByRole('button',{name:'Настройки',exact:true});
    const opening=application.waitForEvent('window');
    await prefs.click();
    const settings=await opening;
    await settings.waitForURL('skyroute://desktop/settings.html');
    await settings.locator('input[name=theme][value=light]').check();
    await page.waitForFunction(()=>document.querySelector('.sky-shell').dataset.skyTheme==='light');
    await capture(page,'light');
    await settings.locator('[data-appearance-basemap]').selectOption('terrain');
    await page.waitForFunction(()=>document.querySelector('.sky-map > canvas').dataset.terrainReady==='true');
    await settings.locator('[data-page=arrival]').click();
    await settings.locator('[data-pref=terrainBrightness]').press('End');
    await settings.locator('[data-pref=arrivalRange]').press('ArrowRight');
    await settings.locator('[data-pref=arrivalZoom]').uncheck();
    await capture(settings,'arrival-settings');
    await capture(page,'relief');
    await settings.locator('[data-page=general]').click();
    await settings.locator('input[name=theme][value=dark]').check();
    await page.waitForFunction(()=>document.querySelector('.sky-shell').dataset.skyTheme==='dark');
    await capture(page,'relief-dark');
    await settings.locator('[data-appearance-basemap]').selectOption('minimal');
    await page.waitForFunction(()=>document.querySelector('.sky-shell').dataset.skyBasemap==='minimal');
    await settings.locator('[data-appearance-basemap]').selectOption('navigation');
    await settings.locator('input[name=theme][value=dark]').check();
    await page.waitForFunction(()=>document.querySelector('.sky-shell').dataset.skyTheme==='dark');
    await capture(page,'dark');
    await settings.locator('input[name=theme][value=graphite]').check();
    await page.waitForFunction(()=>document.querySelector('.sky-shell').dataset.skyTheme==='graphite');
    assert.equal(await settings.locator('body').getAttribute('data-sky-theme'),'graphite');
    await settings.locator('input[name=theme]:checked').focus();
    await capture(settings,'graphite-settings');
    assert.ok(await settings.evaluate(()=>document.documentElement.scrollHeight<=innerHeight+1));
    await settings.locator('[data-appearance-units]').selectOption('metric');
    await page.waitForFunction(()=>document.querySelector('.sky-shell').dataset.skyUnits==='metric');
    const smartSetting=settings.locator('[data-appearance-smart-waypoint]');
    assert.equal(await smartSetting.isChecked(),true);
    await smartSetting.uncheck();
    await settings.close();
    assert.equal(await page.locator('[data-flight-panel]').count(),0);
    flightLive=true;
    const reopening=application.waitForEvent('window');
    await prefs.click();
    const settingsAgain=await reopening;
    await settingsAgain.waitForURL('skyroute://desktop/settings.html');
    assert.equal(await settingsAgain.locator('input[name=theme]:checked').inputValue(),'graphite');
    assert.equal(await settingsAgain.locator('[data-appearance-units]').inputValue(),'metric');
    assert.equal(await settingsAgain.locator('[data-appearance-smart-waypoint]').isChecked(),false);
    await settingsAgain.locator('[data-page=arrival]').click();
    assert.equal(await settingsAgain.locator('[data-pref=arrivalZoom]').isChecked(),false);
    assert.equal(await settingsAgain.locator('[data-pref=terrainBrightness]').inputValue(),'100');
    assert.equal(await settingsAgain.locator('[data-pref=arrivalRange]').inputValue(),'30');
    await settingsAgain.locator('[data-reset-custom]').click();
    assert.equal(await settingsAgain.locator('[data-pref=arrivalZoom]').isChecked(),true);
    await settingsAgain.locator('[data-page=general]').click();
    await settingsAgain.locator('[data-appearance-smart-waypoint]').check();
    await settingsAgain.locator('[data-appearance-units]').selectOption('aviation');
    await settingsAgain.close();
    await page.locator('[data-view-menu] > summary').click();
    await page.getByRole('button',{name:'Скопировать логи приложения',exact:true}).click();
    assert.match(await page.locator('.sky-status').textContent(),/Логи SkyRoute скопированы/);
    assert.equal(await page.locator('.sky-bottom .sky-table').count(),1);
    assert.equal(await page.locator('select[data-fuel-profile] option[value=b38m]').textContent(),'Boeing 737 MAX 8');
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
    await page.getByRole('button',{name:'Схема аэропорта EPWA'}).click();
    assert.match(await page.locator('[data-airport-title]').textContent(),/EPWA/);
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('[data-endpoint=from]').evaluate(node=>node===document.activeElement),true);
    assert.equal(await page.locator('tbody tr').count(),3);
    assert.match(await page.locator('.sky-legs tbody tr:last-child td:last-child').textContent(),/мин|ч/);
    const mainWindow=await application.browserWindow(page);
    assert.equal(await mainWindow.evaluate(win=>win.isMenuBarVisible()),false);
    await page.locator('[data-act=bottom-profile]').click();
    const profile=page.locator('[data-profile-chart]');
    assert.equal(await profile.isVisible(),true);
    assert.match(await profile.locator('[data-peak]').textContent(),/Пик/);
    const range=async()=>Number(await profile.getAttribute('data-range'));
    const total=await range();
    assert.ok(total>100);
    await capture(page,'flight-profile');
    await profile.locator('[data-range=last]').click();
    assert.ok(await range()<total*.5);
    await profile.locator('[data-range=in]').click();
    assert.ok(await range()<total*.25);
    await capture(page,'arrival-profile');
    await profile.locator('[data-range=all]').click();
    assert.equal(await range(),total);
    await page.locator('[data-act=bottom-route]').click();
    const originalSize=await mainWindow.evaluate(win=>win.getContentSize());
    for(const [width,height] of [[820,620],[1360,840]]){
      await mainWindow.evaluate((win,size)=>win.setContentSize(...size),[width,height]);
      await page.waitForFunction(target=>Math.abs(innerWidth-target)<=2,width);
      await page.getByRole('button',{name:'Уместить маршрут на карте',exact:true}).click();
      const layout=await page.evaluate(()=>{
        const rect=selector=>{
          const {x,y,width,height}=document.querySelector(selector).getBoundingClientRect();
          return {x,y,width,height};
        };
        return {viewport:[innerWidth,innerHeight],overflow:document.documentElement.scrollWidth-innerWidth,
          header:rect('.sky-header'),map:rect('.sky-map'),panel:rect('.sky-panel'),bottom:rect('.sky-bottom'),
          toolbar:rect('.sky-toolbar'),status:rect('[data-sim-badge]')};
      });
      console.info('SkyRoute Windows layout',JSON.stringify(layout));
      assert.ok(layout.overflow<=1);
      assert.ok(layout.header.height<=54 && layout.toolbar.y>=layout.header.height);
      assert.ok(layout.status.y>=layout.bottom.y+layout.bottom.height-1);
      assert.ok(layout.map.height>=height*.48);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollHeight<=innerHeight+1));
      assert.ok(layout.map.width>0 && layout.panel.x>=layout.map.x+layout.map.width-1);
      assert.ok(layout.bottom.y>=layout.map.y+layout.map.height-1);
      assert.ok(await page.locator('.sky-legs').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      await capture(page,'graphite-route-'+width);
    }
    // The amber inbound segment is drawn on the canvas itself, not just on the selected row.
    await page.waitForFunction(()=>{
      const canvas=document.querySelector('.sky-map > canvas');
      const pixels=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
      let amber=0;
      for(let i=0;i<pixels.length;i+=4){
        if(pixels[i]===233&&pixels[i+1]===189&&pixels[i+2]===114&&++amber>30)return true;
      }
      return false;
    });
    // Validate the actual active route in every appearance, not only the empty workspace.
    const optionsWindow=application.waitForEvent('window');
    await prefs.click();
    const options=await optionsWindow;
    await options.waitForURL('skyroute://desktop/settings.html');
    for(const skin of ['dark','light','graphite']){
      await options.locator('input[name=theme][value='+skin+']').check();
      await page.waitForFunction(value=>document.querySelector('.sky-shell').dataset.skyTheme===value,skin);
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
      await capture(page,skin+'-plan');
    }
    await options.close();
    const planDivider=page.getByRole('separator',{name:'Высота плана полёта'});
    const planHeight=async()=>Math.round((await page.locator('.sky-bottom').boundingBox()).height);
    const initialHeight=await planHeight();
    await planDivider.press('ArrowUp');
    assert.equal(await planHeight(),initialHeight+16);
    await planDivider.dblclick();
    assert.equal(await planHeight(),initialHeight);
    await page.keyboard.press('F9');
    assert.equal(await page.locator('.sky-panel').isVisible(),false);
    assert.equal(await page.locator('.sky-bottom').isVisible(),false);
    assert.ok((await page.locator('.sky-map').boundingBox()).width>1300);
    await capture(page,'map-only');
    await page.getByRole('button',{name:'Следующая точка',exact:true}).click();
    assert.match(await page.locator('[data-selected-name]').textContent(),/EPKK$/);
    await page.getByRole('button',{name:'Предыдущая точка',exact:true}).click();
    assert.match(await page.locator('[data-selected-name]').textContent(),/^EPWA/);
    await page.getByRole('button',{name:'Центрировать на выбранной точке'}).click();
    assert.equal(await page.locator('.sky-map > canvas').evaluate(c=>c===document.activeElement),true);
    await page.getByRole('button',{name:'Уместить маршрут на карте',exact:true}).click();
    await page.locator('.sky-map > canvas').focus();
    await page.keyboard.press('F9');
    assert.equal(await planHeight(),initialHeight);
    assert.equal(await page.locator('.sky-panel').isVisible(),true);
    assert.match(await page.locator('.nav-statusbar [data-out=coords]').textContent(),/[NS].*°.*[WE].*°/);
    await mainWindow.evaluate((win,size)=>win.setContentSize(...size),originalSize);
    await mainWindow.dispose();
    await page.getByRole('button',{name:'Найти аэропорт',exact:true}).click();
    const finder=page.getByRole('combobox',{name:'Поиск аэропорта',exact:true});
    const beforeSearch=await page.locator('.sky-map').boundingBox();
    await finder.fill('EPKT');
    await capture(page,'airport-search');
    await finder.press('Enter');
    assert.deepEqual(await page.locator('.sky-map').boundingBox(),beforeSearch);
    assert.match(await page.locator('[data-airport-title]').textContent(),/EPKT/);
    await capture(page,'graphite-airport');
    const stripCanvas=page.locator('.sky-airport-diagram');
    await page.locator('[data-diagram=in]').click();
    assert.equal(await stripCanvas.getAttribute('data-zoom'),'2');
    await stripCanvas.press('+');
    assert.equal(await stripCanvas.getAttribute('data-zoom'),'4');
    await stripCanvas.press('ArrowRight');
    await capture(page,'runway-zoom');
    await page.locator('[data-diagram=reset]').click();
    assert.equal(await stripCanvas.getAttribute('data-zoom'),'1');
    assert.equal(await page.locator('tbody tr').count(),3);
    assert.match(await page.locator('[data-field=to] input').inputValue(),/EPKK/);
    await page.getByRole('button',{name:'Закрыть превью аэропорта',exact:true}).click();
    assert.equal(await page.locator('tbody tr').count(),3);
    assert.equal(await page.getByRole('button',{name:'Измерить расстояние'}).count(),0);
    const mapCanvas=page.locator('.sky-map > canvas');
    const beforeCount=await page.locator('tbody tr').count();
    const runwayRow=page.locator('tbody tr').nth(1);
    const oldCoords=await runwayRow.locator('td').nth(1).textContent();
    await page.getByRole('button',{name:/^Показать детали [NS]\d/}).click();
    await page.getByRole('button',{name:'На карте',exact:true}).click();
    const inspect=page.getByRole('button',{name:'Осмотреть точки маршрута'});
    await inspect.click();
    const box=await mapCanvas.boundingBox();
    await mapCanvas.click({position:{x:Math.floor(box.width/2),y:Math.floor(box.height/2)}});
    assert.match(await page.locator('[data-point-message]').textContent(),/[NS]\d/);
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
    await page.getByRole('button',{name:'Превью аэропорта',exact:true}).click();
    assert.match(await page.locator('[data-airport-title]').textContent(),/EPWA/);
    await page.locator('.sky-airport-diagram').waitFor({state:'visible'});
    const colors=await page.locator('.sky-airport-diagram').evaluate(canvas=>{
      const pixels=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
      const colors=new Set();
      for(let i=0;i<pixels.length;i+=4){colors.add(pixels[i]);if(colors.size>2)return colors.size;}
      return colors.size;
    });
    assert.ok(colors>2);
    await page.getByRole('button',{name:'Закрыть превью аэропорта'}).click();
    const recenter=await mapCanvas.boundingBox();
    await mapCanvas.click({button:'right',position:{x:recenter.width/2,y:recenter.height/2}});
    await page.getByRole('button',{name:'Показать ВПП',exact:true}).click();
    await page.waitForFunction(()=>Number(document.querySelector('canvas').dataset.visibleRunways)>=2);
    const beforePan=await page.locator('tbody tr').count();
    const readCenter=()=>mapCanvas.evaluate(()=>JSON.parse(localStorage.getItem('skyroute.route.v1')).view);
    const startCenter=await readCenter();
    const where=await mapCanvas.boundingBox();
    await page.mouse.move(where.x+where.width/2,where.y+where.height/2);
    await page.mouse.down({button:'middle'});
    await page.mouse.move(where.x+where.width/2+85,where.y+where.height/2+20,{steps:5});
    await page.mouse.up({button:'middle'});
    assert.equal(await page.locator('tbody tr').count(),beforePan);
    const panCenter=await readCenter();
    assert.equal(panCenter.zoom,startCenter.zoom);
    const pixelsPerDegree=where.width*startCenter.zoom/360;
    assert.ok(Math.abs((startCenter.lon-panCenter.lon)*pixelsPerDegree-85)<2);
    assert.ok(Math.abs((panCenter.lat-startCenter.lat)*pixelsPerDegree-20)<2);
    await page.getByRole('button',{name:'Действия на карте',exact:true}).click();
    await page.getByRole('button',{name:'Добавить точку',exact:true}).click();
    assert.equal(await page.locator('tbody tr').count(),beforePan+1);
    await undo.click();
    assert.equal(await page.locator('tbody tr').count(),beforePan);
    await page.getByRole('button',{name:'Уместить маршрут на карте',exact:true}).click();


    await application.evaluate(({dialog},p)=>{
      dialog.showSaveDialog=async()=>({canceled:false,filePath:p});
    },savePath);
    await page.locator('[data-file-menu] summary').click();
    await page.getByRole('button',{name:'Сохранить .PLN',exact:true}).click();
    await page.locator('.sky-status').filter({hasText:'Файл .PLN сохранён'}).waitFor().catch(async error=>{
      throw Error('PLN save status: '+await page.locator('.sky-status').textContent(),{cause:error});
    });
    const xml=await fs.readFile(savePath,'utf8');
    assert.match(xml,/<DepartureID>EPWA<\/DepartureID>/);
    assert.match(xml,/<DestinationID>EPKK<\/DestinationID>/);
    await fs.writeFile(restoredPath,xml,'utf8');
    await application.evaluate(({dialog},p)=>{
      dialog.showOpenDialog=async()=>({canceled:false,filePaths:[p]});
    },restoredPath);
    await page.getByRole('button',{name:'Очистить маршрут',exact:true}).click();
    await page.locator('[data-file-menu] summary').click();
    await page.getByRole('button',{name:'Открыть .PLN',exact:true}).click();
    await page.locator('[data-pln-stage]').waitFor();
    assert.equal(await page.locator('tbody tr').count(),0);
    await page.getByRole('button',{name:'Открыть маршрут',exact:true}).click();
    assert.equal(await page.locator('tbody tr').count(),3);
    await page.getByRole('tab',{name:'Библиотека',exact:true}).click();
    const library=page.locator('[data-library=routes]');
    await library.getByLabel('Название маршрута').fill('Windows smoke');
    await library.getByRole('button',{name:'Сохранить новый'}).click();
    await page.getByText('Резервная копия',{exact:true}).click();
    await application.evaluate(({dialog},p)=>{
      dialog.showSaveDialog=async()=>({canceled:false,filePath:p});
    },backupPath);
    await page.getByRole('button',{name:'Скачать копию',exact:true}).click();
    await page.locator('[data-backup-status]').filter({hasText:'сохранена'}).waitFor();
    const backup=JSON.parse(await fs.readFile(backupPath,'utf8'));
    assert.equal(backup.routes[0].name,'Windows smoke');
    assert.equal(backup.routes[0].value.from,'EPWA');
    await page.getByRole('tab',{name:'Маршрут',exact:true}).click();
    await page.getByText('Правила, высота и ВПП прилёта',{exact:true}).click();
    const runway=page.getByRole('combobox',{name:'ВПП прилёта'});
    const selectedRunway=await runway.locator('option').nth(1).getAttribute('value');
    assert.ok(selectedRunway);
    await runway.selectOption(selectedRunway);
    await page.locator('[data-act=send]').click();
    const endpoint='http://127.0.0.1:48921/skyroute/v1/route';
    const headers={'X-SkyRoute-EFB':'1',Origin:'coui://html_ui','Content-Type':'application/json'};
    let job;
    for(let i=0;i<30&&!job;i++){
      const res=await fetch(endpoint,{headers});
      if(res.status===200)job=await res.json();
      else await new Promise(resolve=>setTimeout(resolve,100));
    }
    assert.equal(job?.plan.from.code,'EPWA');
    assert.equal(job?.plan.to.code,'EPKK');
    assert.equal(job?.plan.arrivalRunway,selectedRunway);
    for(const state of ['claim','broadcast']){
      assert.equal((await fetch(endpoint,{method:'POST',headers,body:JSON.stringify({id:job.id,state})})).status,204);
    }
    await page.locator('.sky-status').filter({hasText:'MSFS разослал маршрут'}).waitFor();
    // The fixture intentionally behaves like an old relay and supplies no
    // route readback. A broadcast must not imply either FMC import or activation.
    assert.match(await page.locator('[data-send-state]').textContent(),/Плагин не передал данные для сверки/);
    await page.getByText('От плагина нет данных для сверки',{exact:true}).waitFor();
    await page.getByRole('button',{name:'Сверить маршрут в MSFS',exact:true}).click();
    const inspectEndpoint=endpoint+'/inspect';
    let inspection;
    for(let i=0;i<30&&!inspection;i++){
      const res=await fetch(inspectEndpoint,{headers});
      if(res.status===200)inspection=await res.json();
      else await new Promise(resolve=>setTimeout(resolve,100));
    }
    assert.equal(inspection?.plan.to.code,'EPKK');
    assert.equal((await fetch(endpoint,{headers})).status,204,'A read-only check must not queue a route to send');
    const expected={departure:'EPWA',destination:'EPKK',arrivalRunway:selectedRunway,legs:inspection.plan.via.length};
    const detail={code:'AVIONICS_EMPTY_ROUTE',stage:'avionics-readback',expected,tablet:expected,
      avionics:{legs:0},tabletTerminal:'matched',avionicsTerminal:'missing'};
    assert.equal((await fetch(inspectEndpoint,{method:'POST',headers,body:JSON.stringify({
      id:inspection.id,state:'broadcast',diagnostic:detail
    })})).status,204);
    await page.getByText('EPKK есть в EFB, но ответ авионики пуст',{exact:true}).waitFor();
    await page.getByText('Последняя промежуточная точка: отсутствует.',{exact:true}).waitFor();
    const showArrival=page.getByRole('button',{name:'Показать участок до EPKK на карте SkyRoute',exact:true});
    await showArrival.click();
    assert.equal(await page.locator('.sky-map > canvas').evaluate(canvas=>canvas.ownerDocument.activeElement===canvas),true);
    const stripEndpoint='http://127.0.0.1:48921/skyroute/v1/runways';
    // Start the facility relay poll before announcing the simulated plugin heartbeat.
    assert.equal((await fetch(stripEndpoint,{headers})).status,204);
    assert.equal((await fetch(endpoint,{method:'POST',headers,body:JSON.stringify({state:'position',version:'0.4.0',fix:{lat:65.123,lon:55.702,heading:270}})})).status,204);
    await page.waitForFunction(()=>document.querySelector('[data-act=ownship]')?.title.includes('65.123'));
    await page.waitForFunction(()=>document.querySelector('[data-sim-badge]')?.textContent.includes('самолёт вне экрана'));
    await capture(page,'graphite-offscreen');
    await page.locator('[data-sim-badge]').click();
    assert.match(await page.locator('[data-sim-instructions]').textContent(),/0\.4\.0/);
    await page.getByRole('button',{name:'Найти мой самолёт',exact:true}).click();
    await page.waitForFunction(()=>document.querySelector('[data-sim-badge]')?.textContent.includes('самолёт на карте'));
    await page.getByRole('tab',{name:'Маршрут',exact:true}).click();
    const approachSettings=page.locator('[data-route-settings]');
    if(await approachSettings.getAttribute('open')===null)await approachSettings.locator('summary').click();
    await approachSettings.getByRole('combobox',{name:'Правила',exact:true}).selectOption('IFR');
    const selectedApproach={type:'ILS',runway:selectedRunway,suffix:'Z'};
    let catalogSent=false;
    for(let i=0;i<56&&!catalogSent;i++){
      const res=await fetch(stripEndpoint,{headers});
      if(res.status===200){
        const {id,code}=await res.json();
        assert.equal((await fetch(stripEndpoint,{method:'POST',headers,body:JSON.stringify({
          id,code,strips:null,approaches:code==='EPKK'?[selectedApproach]:[]
        })})).status,204);
        catalogSent=code==='EPKK';
      }else await new Promise(resolve=>setTimeout(resolve,125));
    }
    assert.equal(catalogSent,true);
    const approachSelector=page.getByRole('combobox',{name:'Заход из MSFS',exact:true});
    await approachSelector.selectOption('ILS|'+selectedRunway+'|Z');
    await page.locator('[data-act=send]').click();
    const approachEndpoint=endpoint+'/approach';
    let selectedJob;
    for(let i=0;i<30&&!selectedJob;i++){
      const res=await fetch(approachEndpoint,{headers});
      if(res.status===200)selectedJob=await res.json();
      else await new Promise(resolve=>setTimeout(resolve,100));
    }
    assert.deepEqual(selectedJob?.plan.arrivalApproach,selectedApproach);
    assert.equal((await fetch(endpoint,{headers})).status,204,'The old route endpoint cannot drop an explicit approach');
    for(const state of ['claim','error']){
      assert.equal((await fetch(approachEndpoint,{method:'POST',headers,body:JSON.stringify({id:selectedJob.id,state})})).status,204);
    }
    await page.screenshot({path:'dist/windows/windows-interface.png',scale:'css'});
    await page.locator('.arr-focus').click();
    await page.waitForFunction(()=>Number(document.querySelector('.sky-map > canvas').dataset.viewZoom)>420);
    await capture(page,'arrival-map');
    await page.locator('[data-act=map-fit]').click();
    const position=async lat=>{
      const response=await fetch(endpoint,{method:'POST',headers,body:JSON.stringify({
        state:'position',version:'0.7.0',fix:{lat,lon:19.785,heading:180}
      })});
      assert.equal(response.status,204);
      await page.waitForFunction(value=>document.querySelector('[data-act=ownship]').title.includes(value),lat.toFixed(3));
    };
    await position(50.22);
    await page.locator('[data-act=follow-plane]').click();
    await page.waitForFunction(()=>Number(document.querySelector('.sky-map > canvas').dataset.viewZoom)>100);
    const zoomLevel=async()=>Number(await mapCanvas.getAttribute('data-view-zoom'));
    const auto=await zoomLevel();
    await page.locator('[data-act=minus]').click();
    await page.waitForFunction(previous=>Number(document.querySelector('.sky-map > canvas').dataset.viewZoom)<previous*.73,auto);
    await position(50.13);
    assert.ok((await zoomLevel())<auto*.75,'Manual zoom must survive the next aircraft position');
    await page.locator('[data-act=follow-plane]').click();
    await page.locator('[data-act=follow-plane]').click();
    await page.waitForFunction(before=>Number(document.querySelector('.sky-map > canvas').dataset.viewZoom)>before,auto);
    await capture(page,'follow-arrival');
  }finally{
    if(application)await application.close();
    xp.close();xp.closeAllConnections();
    await fs.rm(temp,{recursive:true,force:true});
  }
});

