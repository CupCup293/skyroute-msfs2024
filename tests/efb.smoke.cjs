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
      drop(NodeList.prototype,Symbol.iterator);
      window.restoreLegacy=()=>saved.forEach(([p,k,d])=>Object.defineProperty(p,k,d));
      window.testLatitude=52.1657;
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
      document.querySelector('#tablet').appendChild(mount);
      try { view.onAfterRender(); } finally { window.restoreLegacy(); }
      window.tabletView=view;
      return [app.internalName,app.getVersion(),typeof window.RegisterViewListener];
    });
    assert.deepEqual(result,['SkyRouteApp','0.2.7','undefined']);
    await page.waitForFunction(()=>window.__skyrouteEfbBoot?.phase==='visible');
    await page.locator('#tablet canvas').waitFor({state:'visible'});
    await page.getByRole('button',{name:'Пример',exact:true}).click();
    assert.equal(await page.getByText('План готов',{exact:true}).isVisible(),true);
    const marker=page.getByRole('button',{name:'Показать мой самолёт'});
    await marker.click();
    assert.match(await marker.getAttribute('title'),/52\.166.*20\.967/);
    await page.waitForFunction(()=>{
      const canvas=document.querySelector('#tablet canvas');
      const pixel=canvas.getContext('2d').getImageData(Math.round(canvas.width/2),Math.round(canvas.height/2),1,1).data;
      return pixel[1]>200 && pixel[2]>175 && pixel[0]<200;
    });
    await page.evaluate(()=>{window.testLatitude=Infinity;});
    await page.waitForFunction(()=>document.querySelector('[data-act=ownship]').disabled);
    assert.deepEqual(errors,[]);
    await page.evaluate(async()=>{
      window.tabletView.destroy();
      const app=await window.efbInstalled;
      const node=app.render(), view=new node.tag(node.props), element=view.render();
      const mount=document.createElement(element.tag);
      element.props.ref.instance=mount;
      document.querySelector('#tablet').append(mount);
      HTMLCanvasElement.prototype.getContext=()=>null;
      view.onAfterRender();
    });
    const diagnostic=await page.getByRole('alert').last().textContent();
    assert.match(diagnostic,/EFB-MOUNT.*Canvas 2D/);
  } finally {await browser.close();}
});
