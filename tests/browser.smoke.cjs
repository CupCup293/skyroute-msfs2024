'use strict';
const assert=require('node:assert/strict');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {test}=require('node:test');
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
    const canvas=page.locator('canvas');
    await page.waitForFunction(()=>document.querySelector('canvas').width>1000);
    const dpr=await canvas.evaluate(c=>c.width/c.getBoundingClientRect().width);
    assert.ok(dpr>1.98&&dpr<=2);
    assert.equal(await page.getByRole('button',{name:'Отправить в MSFS'}).isEnabled(),false);
    await page.getByRole('button',{name:'Пример',exact:true}).click();
    assert.equal(await page.locator('tbody tr').count(),3);
    const selector=page.getByRole('combobox',{name:'Самолёт',exact:true});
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
    await page.getByText('Сохранённые маршруты',{exact:true}).click();
    const library=page.locator('[data-library=routes]');
    await library.getByLabel('Название маршрута').fill('Контрольный маршрут');
    await library.getByRole('button',{name:'Сохранить новый'}).click();
    const id=await library.getByLabel('Список маршрутов').inputValue();
    assert.ok(id);
    await page.getByRole('button',{name:'Очистить маршрут'}).click();
    await page.reload();
    assert.equal(await selector.inputValue(),'jet');
    await page.getByText('Сохранённые маршруты',{exact:true}).click();
    await library.getByLabel('Список маршрутов').selectOption(id);
    await library.getByRole('button',{name:'Открыть',exact:true}).click();
    assert.equal(await page.locator('tbody tr').count(),4);
    const downloaded=page.waitForEvent('download');
    await page.getByRole('button',{name:'Сохранить .PLN'}).click();
    const pln=await downloaded;
    assert.equal(pln.suggestedFilename(),'EPWA-EPKK-MSFS2024.pln');
    const original=await require('node:fs/promises').readFile(await pln.path(),'utf8');
    const withProcedure=original.replace('    <ATCWaypoint ','    <ApproachDetails><ApproachTypeFP>ILS</ApproachTypeFP></ApproachDetails>\r\n    <ATCWaypoint ');
    const choosePln=buffer=>page.locator('[data-file=pln]').setInputFiles({name:'route.pln',mimeType:'application/xml',buffer:Buffer.from(buffer)});
    await choosePln(withProcedure);
    await page.locator('.sky-status').filter({hasText:'SID'}).waitFor();
    assert.equal(await page.locator('tbody tr').count(),4);
    await page.getByRole('button',{name:'Очистить маршрут'}).click();
    await choosePln(original);
    await page.locator('[data-pln-stage]').waitFor();
    assert.equal(await page.locator('tbody tr').count(),0);
    await page.getByRole('button',{name:'Открыть маршрут',exact:true}).click();
    assert.equal(await page.locator('tbody tr').count(),4);
    await page.getByText('Резервная копия',{exact:true}).click();
    const backupWait=page.waitForEvent('download');
    await page.getByRole('button',{name:'Скачать копию',exact:true}).click();
    const backup=await backupWait;
    assert.match(backup.suggestedFilename(),/^SkyRoute-backup-.*\.json$/);
    const backupBytes=await require('node:fs/promises').readFile(await backup.path());
    await page.locator('[data-file=backup]').setInputFiles({name:'backup.json',mimeType:'application/json',buffer:backupBytes});
    await page.getByRole('button',{name:'Добавить в библиотеку',exact:true}).click();
    await page.locator('[data-backup-status]').filter({hasText:'Уже было в библиотеке: 1'}).waitFor();
    await page.setViewportSize({width:540,height:900});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),540);
    assert.deepEqual(errors,[]);
  }finally{await browser.close();}
});
