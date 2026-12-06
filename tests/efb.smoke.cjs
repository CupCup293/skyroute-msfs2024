'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const {chromium}=require('playwright');

test('packaged EFB app opens the planner without legacy gauge globals',async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined});
  try {
    const page=await browser.newPage({viewport:{width:950,height:700}});
    const errors=[];
    page.on('pageerror',error=>errors.push(String(error)));
    page.on('console',message=>{if(message.type()==='error')errors.push(message.text());});
    await page.setContent('<main id="tablet"></main>');
    await page.evaluate(()=>{
      window.msfssdk={
        DisplayComponent:class {destroy(){}},
        Subject:{create:value=>({get:()=>value})},
        FSComponent:{createRef:()=>({instance:null}),buildComponent:(tag,props)=>({tag,props})}
      };
      const apps=[];
      window.EFB_API={
        bus:{},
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
    const result=await page.evaluate(async()=>{
      const app=await window.efbInstalled;
      if(!app?.isReady)throw Error('The launcher did not get a ready app.');
      const node=app.render();
      const view=new node.tag(node.props);
      const element=view.render();
      const mount=document.createElement(element.tag);
      element.props.ref.instance=mount;
      document.querySelector('#tablet').append(mount);
      view.onAfterRender();
      window.tabletView=view;
      return [app.internalName,app.getVersion(),typeof window.RegisterViewListener];
    });
    assert.deepEqual(result,['SkyRouteApp','0.2.5-preview.1','undefined']);
    await page.waitForFunction(()=>window.__skyrouteEfbBoot?.phase==='visible');
    await page.locator('#tablet canvas').waitFor({state:'visible'});
    await page.getByRole('button',{name:'Пример',exact:true}).click();
    assert.equal(await page.getByText('План готов',{exact:true}).isVisible(),true);
    assert.deepEqual(errors,[]);
    await page.evaluate(()=>window.tabletView.destroy());
  } finally {await browser.close();}
});
