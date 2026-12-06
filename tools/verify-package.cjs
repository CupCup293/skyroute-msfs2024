'use strict';
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const {Script}=require('node:vm');
const packageRoot=path.resolve(__dirname,'../dist/skyroute-msfs2024');
const contentRoot='html_ui/efb_ui/efb_apps/skyroute/';
const read=p=>fs.readFileSync(path.join(packageRoot,p),'utf8');
const manifest=JSON.parse(read('manifest.json'));
const layout=JSON.parse(read('layout.json')).content;
const version=require('../package.json').version;
assert.equal(manifest.package_version,version.split('-')[0]);
assert.equal(manifest.title.endsWith('Preview'),version.includes('-preview'));
const paths=new Set();
let total=0;
for(const item of layout){
  assert.match(item.path,/^html_ui\/efb_ui\/efb_apps\/skyroute\/[a-zA-Z0-9._-]+$/);
  assert.ok(!paths.has(item.path),item.path);
  paths.add(item.path);
  const bytes=fs.statSync(path.join(packageRoot,item.path)).size;
  assert.equal(bytes,item.size,item.path);
  total+=bytes;
}
for(const name of ['skyroute.js','skyroute.css','icon.svg','notices.txt'])
  assert.ok(paths.has(contentRoot+name),name);
assert.equal(total,Number(manifest.total_package_size));
new Script(read(contentRoot+'skyroute.js'),{filename:'skyroute.js'});
console.log('Verified Community manifest, layout inventory, byte counts and JavaScript syntax');
