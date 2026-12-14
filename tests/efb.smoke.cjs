'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require('playwright');
const version=require('../package.json').version;

test('Community relay sends telemetry without registering a tablet app',async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined});
  try{
    const page=await browser.newPage();
    await page.evaluate(()=>{
      window.msfssdk={};
      window.apps=[];
      window.EFB_API={bus:{},use:app=>window.apps.push(app)};
      window.XMLHttpRequest=class {
        open(){}
        setRequestHeader(){}
        send(body){
          if(body)window.payload=JSON.parse(body);
          this.status=204;this.onload();
        }
      };
    });
    await page.addScriptTag({path:path.resolve(__dirname,'../dist/skyroute-msfs2024/html_ui/efb_ui/efb_apps/SkyRouteApp/SkyRouteApp.js')});
    await page.waitForFunction(()=>window.payload?.state==='position',null,{timeout:5000});
    assert.equal(await page.evaluate(()=>window.payload.version),version);
    assert.equal(await page.evaluate(()=>window.apps.length),0);
    assert.equal(await page.locator('.sky-efb-root').count(),0);
  }finally{await browser.close();}
});
