'use strict';

const fs=require('node:fs/promises');
const path=require('node:path');
const crypto=require('node:crypto');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');

const PACKAGE='skyroute-msfs2024';
const ASSETS='html_ui/efb_ui/efb_apps/SkyRouteApp/';
const REQUIRED=new Set([ASSETS+'SkyRouteApp.js',ASSETS+'skyroute.css',ASSETS+'icon.svg']);
const RELEASE=/^\d{1,3}\.\d{1,3}\.\d{1,3}$/;
const BUILD=/^(\d{1,3}\.\d{1,3}\.\d{1,3})(?:-preview\.\d{1,3})?$/;
const LIMIT=16*1024*1024;
const MESSAGES=Object.freeze({
  checking:'Проверяю встроенный плагин MSFS…',
  unsupported:'Автоустановка доступна в упакованном Windows EXE.',
  current:'Совместимый плагин уже установлен.',
  installed:'Встроенный плагин установлен. Открой SkyRoute в EFB после запуска полёта.',
  updated:'Плагин обновлён. Предыдущая версия сохранена вне Community.',
  newer:'Установленный плагин новее. SkyRoute его не заменил.',
  'sim-running':'MSFS запущен. SkyRoute установит плагин после закрытия симулятора.',
  'process-unknown':'Не удалось проверить, закрыт ли MSFS. Папка Community не изменена.',
  'not-found':'Папка Community для MSFS 2024 не найдена. Её можно выбрать вручную.',
  ambiguous:'Найдено несколько папок Community. Выбери активную папку MSFS 2024.',
  'bad-choice':'Выбери существующую папку Community для MSFS 2024.',
  'unrecognized-plugin':'В Community уже есть папка skyroute-msfs2024, но её содержимое не похоже на плагин SkyRoute. Она не изменена.',
  'bundle-invalid':'Встроенный пакет не прошёл проверку. Плагин не изменён.',
  'install-failed':'Не удалось записать плагин. Проверь доступ к папке Community и повтори.',
  'backup-retained':'Не удалось восстановить старую папку автоматически. Резервная копия осталась рядом с Community.'
});
function result(code,version){
  return {code,message:MESSAGES[code],...(version?{version}:{})};
}

async function entry(file,io){
  try{return await io.lstat(file);}
  catch(error){if(error.code==='ENOENT'||error.code==='ENOTDIR')return null;throw error;}
}
async function normalDirectory(input,io){
  const stat=await entry(input,io);
  return stat?.isDirectory()&&!stat.isSymbolicLink();
}
async function bytes(file,io,limit){
  const stat=await entry(file,io);
  if(!stat?.isFile()||stat.isSymbolicLink()||stat.size>limit)throw Error('Invalid local file');
  const data=await io.readFile(file);
  if(data.length!==stat.size||data.length>limit)throw Error('Changed local file');
  return data;
}
async function json(file,io){
  return JSON.parse((await bytes(file,io,128*1024)).toString('utf8').replace(/^\uFEFF/,''));
}
function safeLocalPath(value,pathApi){
  return typeof value==='string'&&value.length<=2048&&!/[\u0000-\u001f]/.test(value)&&
    !/^[/\\]{2}/.test(value)&&pathApi.isAbsolute(value);
}
function configPackages(text,pathApi=path){
  // The simulator writes a quoted absolute directory. An invalid configured
  // path is not a reason to fall back to a different installation directory.
  const settings=text.split(/\r?\n/).filter(line=>/^\s*InstalledPackagesPath\b/i.test(line));
  if(!settings.length)return {configured:false};
  const match=settings.length===1&&/^\s*InstalledPackagesPath\s+"([^"]+)"\s*$/i.exec(settings[0]);
  return {configured:true,root:match&&safeLocalPath(match[1],pathApi)?pathApi.resolve(match[1]):null};
}
async function canonicalCommunity(input,io,pathApi){
  if(!safeLocalPath(input,pathApi)||pathApi.basename(pathApi.resolve(input)).toLowerCase()!=='community')return null;
  try{
    if(!(await normalDirectory(input,io)))return null;
    const canonical=await io.realpath(input);
    return safeLocalPath(canonical,pathApi)&&pathApi.basename(canonical).toLowerCase()==='community'?canonical:null;
  }catch(_){return null;}
}
async function discoverCommunity({env=process.env,io=fs,pathApi=path,selected}={}){
  if(selected!==undefined&&selected!==null){
    const folder=await canonicalCommunity(selected,io,pathApi);
    return folder?{folder}:{code:'bad-choice'};
  }
  const roots=[];
  if(safeLocalPath(env.APPDATA,pathApi))roots.push(pathApi.join(env.APPDATA,'Microsoft Flight Simulator 2024'));
  if(safeLocalPath(env.LOCALAPPDATA,pathApi))roots.push(pathApi.join(env.LOCALAPPDATA,'Packages','Microsoft.Limitless_8wekyb3d8bbwe','LocalCache'));
  const found=new Map();
  for(const root of roots){
    try{
      const opt=pathApi.join(root,'UserCfg.opt');
      let config={configured:false};
      if(await entry(opt,io)){
        const source=await bytes(opt,io,2*1024*1024);
        const utf16=source[0]===255&&source[1]===254;
        const contents=source.toString(utf16?'utf16le':'utf8').replace(/^\uFEFF/,'');
        if(contents.includes('\u0000'))continue;
        config=configPackages(contents,pathApi);
      }
      const packageRoot=config.configured?config.root:pathApi.join(root,'Packages');
      if(!packageRoot)continue;
      const folder=await canonicalCommunity(pathApi.join(packageRoot,'Community'),io,pathApi);
      if(folder)found.set(process.platform==='win32'?folder.toLowerCase():folder,folder);
    }catch(_){/* A broken config never redirects an installation. */}
  }
  if(found.size>1)return {code:'ambiguous'};
  if(!found.size)return {code:'not-found'};
  return {folder:found.values().next().value};
}

function parseTasks(output){
  if(typeof output!=='string')return null;
  const lines=output.replace(/^\uFEFF/,'').trim().split(/\r?\n/);
  const names=lines.map(line=>/^"([^"\r\n]+)","\d+",/.exec(line)?.[1]?.toLowerCase());
  if(!names.length||names.some(name=>!name))return null;
  // Also defer during a running 2020 instance when it shares the generic
  // process name; changing add-ons under either simulator is unnecessary.
  return names.some(name=>/^flightsimulator(?:2024[\w.-]*)?\.exe$/.test(name));
}
async function simulatorRunning({env=process.env,run=promisify(execFile)}={}){
  const root=env.SystemRoot||env.WINDIR||'C:\\Windows';
  if(!safeLocalPath(root,path.win32))return null;
  try{
    const exe=path.win32.join(root,'System32','tasklist.exe');
    const {stdout}=await run(exe,['/FO','CSV','/NH'],{
      timeout:5000,windowsHide:true,maxBuffer:2*1024*1024,encoding:'utf8'
    });
    return parseTasks(stdout);
  }catch(_){return null;}
}
function order(a,b){
  const first=a.package_version.split('.').map(Number),second=b.package_version.split('.').map(Number);
  for(let i=0;i<3;i++){if(first[i]!==second[i])return first[i]-second[i];}
  return Number(!a.title.endsWith(' Preview'))-Number(!b.title.endsWith(' Preview'));
}
async function manifestAt(folder,io){
  if(!(await normalDirectory(folder,io)))throw Error('Unrecognized plugin directory');
  const data=await json(path.join(folder,'manifest.json'),io);
  if(data?.creator!=='SkyRoute'||!/^SkyRoute 2024(?: Preview)?$/.test(data.title)||
      !RELEASE.test(data.package_version))throw Error('Unrecognized plugin manifest');
  return data;
}
async function payload(folder,manifest,io){
  const layout=await json(path.join(folder,'layout.json'),io);
  if(!Array.isArray(layout?.content)||layout.content.length>30)throw Error('Invalid plugin layout');
  let common=folder,size=0;
  for(const item of ASSETS.split('/').filter(Boolean)){
    common=path.join(common,item);
    if(!(await normalDirectory(common,io)))throw Error('Invalid plugin assets');
  }
  const records=new Map();
  for(const record of layout.content){
    const name=record?.path, claimed=record?.size;
    if(typeof name!=='string'||!name.startsWith(ASSETS)||!/^[-A-Za-z0-9_][-.A-Za-z0-9_]{0,80}$/.test(name.slice(ASSETS.length))||
       !Number.isSafeInteger(claimed)||claimed<1||claimed>LIMIT||records.has(name))throw Error('Invalid plugin member');
    size+=claimed;
    if(size>LIMIT)throw Error('Plugin too large');
    const content=await bytes(path.join(common,name.slice(ASSETS.length)),io,LIMIT);
    if(content.length!==claimed)throw Error('Invalid plugin member size');
    records.set(name,{content,digest:crypto.createHash('sha256').update(content).digest('hex')});
  }
  if(!Array.from(REQUIRED).every(name=>records.has(name)))throw Error('Incomplete plugin assets');
  if(manifest.total_package_size!==undefined&&String(manifest.total_package_size)!==String(size))throw Error('Plugin size mismatch');
  return {manifest,layout,records};
}
function equalAssets(first,second){
  if(first.records.size!==second.records.size)return false;
  return Array.from(first.records).every(([name,data])=>second.records.get(name)?.digest===data.digest);
}

async function install({bundle,expectedVersion,env=process.env,selected,isRunning=simulatorRunning,io=fs}={}){
  let incoming;
  try{
    const manifest=await manifestAt(bundle,io), expected=BUILD.exec(expectedVersion||'');
    if(!expected||expected[1]!==manifest.package_version||
      expectedVersion.includes('-preview.')!==manifest.title.endsWith(' Preview'))throw Error('Wrong embedded version');
    incoming=await payload(bundle,manifest,io);
  }catch(_){return result('bundle-invalid');}
  const version=expectedVersion;
  const target=await discoverCommunity({env,io,selected});
  if(!target.folder)return result(target.code,version);
  const community=target.folder,parent=path.dirname(community),destination=path.join(community,PACKAGE);
  let transaction,staging,backup,moved=false,committed=false,retain=false;
  try{
    const existing=await entry(destination,io);
    if(existing){
      let manifest;
      try{manifest=await manifestAt(destination,io);}
      catch(_){return result('unrecognized-plugin',version);}
      const comparison=order(manifest,incoming.manifest);
      if(comparison>0)return result('newer',manifest.package_version);
      if(comparison===0){
        try{if(equalAssets(incoming,await payload(destination,manifest,io)))return result('current',version);}
        catch(_){/* An identifiable, damaged install can be repaired. */}
      }
    }
    const before=await isRunning();
    if(before!==false)return result(before===true?'sim-running':'process-unknown',version);

    // Stage and back up on the same volume, outside Community so MSFS won't
    // see incomplete or duplicated packages. Never delete an existing add-on.
    transaction=await io.mkdtemp(path.join(parent,'SkyRoute-backup-'));
    staging=path.join(transaction,'staged');
    backup=path.join(transaction,'previous');
    const assetFolder=path.join(staging,...ASSETS.split('/').filter(Boolean));
    await io.mkdir(assetFolder,{recursive:true});
    for(const [name,data] of incoming.records)
      await io.writeFile(path.join(assetFolder,name.slice(ASSETS.length)),data.content,{flag:'wx'});
    await io.writeFile(path.join(staging,'manifest.json'),JSON.stringify(incoming.manifest),{flag:'wx'});
    await io.writeFile(path.join(staging,'layout.json'),JSON.stringify(incoming.layout),{flag:'wx'});
    if(!equalAssets(incoming,await payload(staging,incoming.manifest,io)))throw Error('Copy verification failed');

    const after=await isRunning();
    if(after!==false)return result(after===true?'sim-running':'process-unknown',version);
    if(await canonicalCommunity(community,io,path)!==community)throw Error('Community changed');
    const current=await entry(destination,io);
    if(Boolean(current)!==Boolean(existing)||current&&(!current.isDirectory()||current.isSymbolicLink()||
      current.ino!==existing.ino||current.dev!==existing.dev||current.mtimeMs!==existing.mtimeMs))
      throw Error('Destination changed');
    if(existing){await io.rename(destination,backup);moved=true;}
    await io.rename(staging,destination);
    committed=true;
    return result(moved?'updated':'installed',version);
  }catch(_){
    if(moved&&!committed){
      try{
        if(await entry(destination,io))throw Error('Destination occupied');
        await io.rename(backup,destination);
        moved=false;
      }catch(_){retain=true;return result('backup-retained',version);}
    }
    return result('install-failed',version);
  }finally{
    if(transaction&&!(moved&&committed)&&!retain){
      try{await io.rm(transaction,{recursive:true,force:true});}catch(_){}
    }
  }
}

function createController({install:run,loadChoice,saveChoice,publish,interval=20000}){
  let latest=result('checking'),pending=null,selected,stopped=false,timer;
  function notify(next){
    const changed=next.code!==latest.code||next.version!==latest.version;
    latest=next;
    if(changed&&!stopped)publish?.(next);
  }
  function check(){
    if(stopped)return Promise.resolve(latest);
    if(pending)return pending;
    clearTimeout(timer);
    notify(result('checking'));
    pending=(async()=>{
      try{
        if(selected===undefined)selected=await loadChoice?.()??null;
        notify(await Promise.resolve().then(()=>run(selected)));
      }catch(_){notify(result('install-failed'));}
      finally{
        pending=null;
        if(!stopped&&latest.code==='sim-running'){
          timer=setTimeout(()=>void check(),interval);timer.unref?.();
        }
      }
      return latest;
    })();
    return pending;
  }
  async function choose(folder){
    if(pending)await pending;
    if(stopped)return latest;
    if(!await canonicalCommunity(folder,fs,path)){notify(result('bad-choice'));return latest;}
    await saveChoice?.(folder);
    selected=folder;
    return check();
  }
  return {check,choose,status:()=>latest,stop(){stopped=true;clearTimeout(timer);}};
}
module.exports={PACKAGE,MESSAGES,result,configPackages,discoverCommunity,parseTasks,simulatorRunning,install,createController};
