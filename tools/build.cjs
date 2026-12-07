'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const esbuild = require('esbuild');
const project = path.resolve(__dirname,'..');
const output = path.join(project,'dist','skyroute-msfs2024');
const contentRoot = 'html_ui/efb_ui/efb_apps/SkyRouteApp';
const version=require('../package.json').version;
async function build() {
  const folder=path.join(output,contentRoot);
  // Recreate only the generated package; no stale scripts can survive a rebuild.
  await fs.rm(output, {recursive:true,force:true});
  await fs.mkdir(folder,{recursive:true});
  await esbuild.build({
    absWorkingDir:project, entryPoints:['efb/bootstrap.cjs'],
    outfile:path.join(folder,'SkyRouteApp.js'), format:'iife', bundle:true,
    target:'es2017', keepNames:true, define:{globalThis:'window', __SKYROUTE_EFB_VERSION__:JSON.stringify(version)},
    legalComments:'linked'
  });
  const fontRoot=path.join(project,'efb','fonts');
  const regular=await fs.readFile(path.join(fontRoot,'NotoSans-Regular.ttf'));
  const bold=await fs.readFile(path.join(fontRoot,'NotoSans-Bold.ttf'));
  const baseCss=await fs.readFile(path.join(project,'app/style.css'),'utf8');
  const appearanceCss=await fs.readFile(path.join(project,'app/appearance.css'),'utf8');
  const tabletCss=await fs.readFile(path.join(project,'efb/tablet.css'),'utf8');
  // Inline the assets so hosts that inject a stylesheet do not need a URL base.
  await fs.writeFile(path.join(folder,'skyroute.css'),baseCss+'\n'+appearanceCss+'\n'+tabletCss
    .replace('__SKYROUTE_REGULAR__',regular.toString('base64'))
    .replace('__SKYROUTE_BOLD__',bold.toString('base64')));
  await fs.copyFile(path.join(fontRoot,'OFL-Noto-Sans.txt'),path.join(folder,'OFL-Noto-Sans.txt'));
  await fs.copyFile(path.join(project,'efb/icon.svg'),path.join(folder,'icon.svg'));
  await fs.writeFile(path.join(folder,'notices.txt'),[
    'Airport data: OurAirports (public domain). https://ourairports.com/data/',
    'Map land: Natural Earth (public domain). https://www.naturalearthdata.com/about/terms-of-use/'
  ].join('\n')+'\n');
  const files=(await fs.readdir(folder)).sort();
  const content=[];
  for(const name of files){
    const s=await fs.stat(path.join(folder,name));
    content.push({path:contentRoot+'/'+name,size:s.size,date:Math.trunc(s.mtimeMs+11644473600000)*10000});
  }
  const manifest={
    dependencies:[],content_type:'MISC',title:'SkyRoute 2024'+(version.includes('-preview')?' Preview':''),manufacturer:'',
    creator:'SkyRoute',package_version:version.split('-')[0],
    minimum_game_version:'1.0.0',minimum_compatibility_version:'7.25.0.0',
    export_type:'Community',builder:'SkyRoute packager',package_order_hint:'MISC',
    release_notes:{neutral:{LastUpdate:'',OlderHistory:''}},
    total_package_size:String(content.reduce((sum,c)=>sum+c.size,0))
  };
  await fs.writeFile(path.join(output,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
  await fs.writeFile(path.join(output,'layout.json'),JSON.stringify({content},null,2)+'\n');
  console.log('Community package: '+output);
}
build().catch(e=>{console.error(e);process.exitCode=1;});
