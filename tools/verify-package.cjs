'use strict';
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {Script}=require('node:vm');
const packageRoot=path.resolve(__dirname,'../dist/skyroute-msfs2024');
const contentRoot='html_ui/efb_ui/efb_apps/SkyRouteApp/';
const read=p=>fs.readFileSync(path.join(packageRoot,p),'utf8');
const manifest=JSON.parse(read('manifest.json'));
const layout=JSON.parse(read('layout.json')).content;
const version=require('../package.json').version;
assert.equal(manifest.package_version,version.split('-')[0]);
assert.equal(manifest.title.endsWith('Preview'),version.includes('-preview'));
const paths=new Set();
let total=0;
for(const item of layout){
  assert.match(item.path,/^html_ui\/efb_ui\/efb_apps\/SkyRouteApp\/[a-zA-Z0-9._-]+$/);
  assert.ok(!paths.has(item.path),item.path);
  paths.add(item.path);
  const bytes=fs.statSync(path.join(packageRoot,item.path)).size;
  assert.equal(bytes,item.size,item.path);
  total+=bytes;
}
for(const name of ['SkyRouteApp.js','skyroute.css','icon.svg','notices.txt','OFL-Noto-Sans.txt'])
  assert.ok(paths.has(contentRoot+name),name);
assert.equal(total,Number(manifest.total_package_size));
const fontAssets=Array.from(read(contentRoot+'skyroute.css').matchAll(/data:font\/ttf;base64,([A-Za-z0-9+/=]+)"/g));
assert.equal(fontAssets.length,2,'expected two locally embedded font faces');
for(const [i,name] of ['NotoSans-Regular.ttf','NotoSans-Bold.ttf'].entries()){
  const data=Buffer.from(fontAssets[i][1],'base64');
  assert.equal(data.readUInt32BE(0),0x00010000,'TrueType signature');
  assert.deepEqual(data,fs.readFileSync(path.join(__dirname,'../efb/fonts',name)));
}
new Script(read(contentRoot+'SkyRouteApp.js'),{filename:'SkyRouteApp.js'});
console.log('Verified Community manifest, layout inventory, byte counts and JavaScript syntax');

// Exercise the built package, rather than only testing the TypeScript source.
async function verifyEfbBoot() {
  const bundle = read(contentRoot + 'SkyRouteApp.js');
  const compiled = new Script(bundle, { filename: 'SkyRouteApp.js' });
  const queued = [];
  const errors = [];
  let registrationAttempts = 0;
  let installed;
  const css = [];
  const inventory = [];
  const sdkEvents = [];
  const vm = require('node:vm');
  const host = {

    console: { error: (...args) => errors.push(args) },
    setTimeout: fn => queued.push(fn),
    Coherent: { trigger: (...args) => sdkEvents.push(args) }
  };
  host.window = host;
  const realm = vm.createContext(host);
  compiled.runInContext(realm);
  compiled.runInContext(realm);
  assert.equal(queued.length, 1, 'reloading must not schedule duplicate bootstraps');
  class DisplayComponent { destroy() {} }
  host.msfssdk = {
    DisplayComponent,
    Subject: { create: value => ({ get: () => value }) },
    FSComponent: {
      createRef: () => ({ instance: null }),
      buildComponent: (component, props) => ({ component, props })
    }
  };
  host.EFB_API = {
    apps: () => ({ getArray: () => inventory }),
    loadCss: requested => css.push(requested),
    use(AppClass) {
      assert.ok(this.bus, 'use before bus readiness would remove the script');
      registrationAttempts++;
      installed = new AppClass();
    }
  };
  queued.shift()();
  assert.equal(queued.length, 1);
  assert.equal(registrationAttempts, 0);
  host.EFB_API.bus = {};
  queued.shift()();
  assert.equal(queued.length, 1);
  assert.equal(host.__skyrouteEfbBoot.phase, 'submitted');
  assert.equal(registrationAttempts, 1);
  assert.equal(installed.internalName, 'SkyRouteApp');
  assert.equal(installed.name, 'SkyRoute 2024');
  assert.equal(installed.compatibleAircraftModels, undefined);
  assert.equal(installed.getVersion(), version);
  assert.equal(installed.getIsSearchable(), true);
  assert.equal(host.SkyUI, undefined, 'planner assets must not run while registering');
  assert.equal(host.RegisterViewListener, undefined);
  assert.equal(host.ViewListener, undefined);
  assert.equal(installed.icon, 'coui://' + contentRoot + 'icon.svg');
  await installed._install({ bus: {} });
  assert.equal(installed.isReady, true);
  queued.shift()();
  assert.equal(host.__skyrouteEfbBoot.phase, 'submitted', 'install alone is not visibility');
  inventory.push(installed);
  queued.shift()();
  assert.equal(host.__skyrouteEfbBoot.phase, 'visible');
  assert.equal(queued.length, 0);
  assert.equal(registrationAttempts, 1);
  assert.deepEqual(css, ['coui://' + contentRoot + 'skyroute.css']);
  assert.deepEqual(sdkEvents, [['EFB_APP_INSTALLED', 'SkyRoute 2024', 'SkyRouteApp']]);
  assert.deepEqual(errors, []);
  const node = installed.render();
  assert.equal(typeof node.component, 'function');
  assert.equal(typeof new node.component(node.props).render, 'function');

  const pending = [];
  const failures = [];
  const unavailable = {
    console: { error: (...args) => failures.push(args) },
    setTimeout: fn => pending.push(fn)
  };
  unavailable.window = unavailable;
  compiled.runInNewContext(unavailable);
  let numTimers = 0;
  while (pending.length && numTimers++ < 150) pending.shift()();
  assert.equal(numTimers, 149);
  assert.equal(pending.length, 0);
  assert.equal(unavailable.__skyrouteEfbBoot.phase, 'failed');
  assert.equal(failures.length, 1);
  console.log('Verified packaged EFB registration, delayed bus, duplicate guard, assets and timeout with a simulated host');
}
verifyEfbBoot().catch(error => { console.error(error); process.exitCode = 1; });
