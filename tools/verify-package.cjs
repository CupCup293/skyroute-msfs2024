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
assert.ok(paths.has(contentRoot+'SkyRouteApp.js'));
assert.ok(!paths.has(contentRoot+'icon.svg'));
assert.equal(total,Number(manifest.total_package_size));

// Exercise the actual bundle with a late EFB bus and no launcher APIs.
const script=new Script(read(contentRoot+'SkyRouteApp.js'));
const timers=new Set(),events={};
const host={
  setTimeout(fn){timers.add(fn);return fn;},
  clearTimeout(fn){timers.delete(fn);},
  addEventListener(name,fn){events[name]=fn;},
  EFB_API:{get bus(){throw Error('bus not yet initialized');}},
  msfssdk:{},XMLHttpRequest:class {}
};
const context=require('node:vm').createContext({window:host});
script.runInContext(context);
assert.equal(host.__skyrouteEfbBoot.phase,'waiting');
assert.equal(timers.size,1);
host.EFB_API={bus:{}};
const retry=[...timers][0];
timers.delete(retry);retry();
assert.equal(host.__skyrouteEfbBoot.phase,'background');
assert.equal(host.__skyrouteEfbBoot.version,version);
const count=timers.size;
assert.ok(count>=2);
script.runInContext(context);
assert.equal(timers.size,count);
events.pagehide();
assert.equal(timers.size,0);
events.pageshow();events.pageshow();
assert.equal(timers.size,count);
console.log('Verified background relay, startup, suspend/resume and Community inventory');
