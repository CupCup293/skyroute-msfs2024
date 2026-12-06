'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const esbuild = require('esbuild');
const project = path.resolve(__dirname,'..');
const output = path.join(project,'dist','skyroute-msfs2024');
const contentRoot = 'html_ui/efb_ui/efb_apps/SkyRouteApp';
async function build() {
  const folder=path.join(output,contentRoot);
  // The retired lower-case entry must not survive incremental rebuilds.
  await fs.rm(path.join(output, 'html_ui/efb_ui/efb_apps/skyroute'), {recursive:true,force:true});
  await fs.mkdir(folder,{recursive:true});
  await esbuild.build({
    absWorkingDir:project, entryPoints:['efb/bootstrap.cjs'],
    outfile:path.join(folder,'SkyRouteApp.js'), format:'iife', bundle:true,
    target:'chrome100', jsxFactory:'FSComponent.buildComponent', jsxFragment:'FSComponent.Fragment',
    legalComments:'linked',
    plugins:[{name:'sim-sdk-global',setup(b) {
      b.onResolve({filter:/^@microsoft\/msfs-sdk$/},() => ({path:'sdk',namespace:'sim-runtime'}));
      b.onLoad({filter:/.*/,namespace:'sim-runtime'},() => ({contents:'module.exports = typeof msfssdk === "undefined" ? window.msfssdk : msfssdk;',loader:'js'}));
    }}]
  });
  await fs.copyFile(path.join(project,'app/style.css'),path.join(folder,'skyroute.css'));
  await fs.copyFile(path.join(project,'efb/icon.svg'),path.join(folder,'icon.svg'));
  const upstream = await Promise.all(['@microsoft/msfs-efb-api','typescript-memoize','resize-observer-polyfill'].map(async name => {
    const dir=path.join(project,'node_modules',name);
    const files=await fs.readdir(dir);
    const license=files.find(s=>/^licen[cs]e(\.|$)/i.test(s));
    if (license) return name + '\n' + await fs.readFile(path.join(dir,license),'utf8');
    const pkg=JSON.parse(await fs.readFile(path.join(dir,'package.json'),'utf8'));
    return name+' '+pkg.version+'\nLicense: '+pkg.license+'\nhttps://www.npmjs.com/package/'+name;
  }));
  await fs.writeFile(path.join(folder,'notices.txt'),[
    'Airport data: OurAirports (public domain). https://ourairports.com/data/',
    'Map land: Natural Earth (public domain). https://www.naturalearthdata.com/about/terms-of-use/',
    ...upstream
  ].join('\n\n'));
  const files=(await fs.readdir(folder)).sort();
  const content=[];
  for(const name of files){
    const s=await fs.stat(path.join(folder,name));
    content.push({path:contentRoot+'/'+name,size:s.size,date:Math.trunc(s.mtimeMs+11644473600000)*10000});
  }
  const version=require('../package.json').version;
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
