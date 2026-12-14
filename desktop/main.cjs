'use strict';

const {app,BrowserWindow,clipboard,dialog,ipcMain,Menu,protocol,screen,session}=require('electron');
const path=require('node:path');
const fs=require('node:fs');
const origin=require('./origin.cjs');
const files=require('./files.cjs');
const geometry=require('./window-state.cjs');
const simHandoff=require('./sim-handoff.cjs');
const journal=require('./journal.cjs').create();
const embeddedPlugin=require('./plugin-install.cjs');
const xplane=require('./xplane-position.cjs').createReader();

const version=require('../package.json').version;
const base=path.join(__dirname,'..');
const appLabel='SkyRoute 2024';
const channels=Object.freeze({
  info:'skyroute:app-info',
  open:'skyroute:open-document',
  save:'skyroute:save-document',
  next:'skyroute:next-document',
  menu:'skyroute:menu',
  sendRoute:'skyroute:send-route',
  inspectRoute:'skyroute:inspect-route',
  taxi:'skyroute:taxi',
  simbrief:'skyroute:simbrief',
  metar:'skyroute:metar',
  xplanePosition:'skyroute:xplane-position',
  msfsRunways:'skyroute:msfs-runways',
  settings:'skyroute:settings',
  copyLogs:'skyroute:copy-logs',
  pluginStatus:'skyroute:plugin-status',
  pluginChanged:'skyroute:plugin-changed',
  pluginRetry:'skyroute:plugin-retry',
  pluginChoose:'skyroute:plugin-choose'
});
let mainWindow=null;
let preferencesWindow=null;
let routeChannel,pluginInstaller;
let creating=null;
let ready=false;
let dialogBusy=false;
let closing=false;
let forceClose=false;
const inbox=[];

app.setName(appLabel);
const dataDirectory=path.join(app.getPath('appData'),'SkyRoute2024');
fs.mkdirSync(dataDirectory,{recursive:true});
app.setPath('userData',dataDirectory);
app.setAppUserModelId('io.skyroute.msfstrainer');
const state=geometry.makeStore(dataDirectory);

protocol.registerSchemesAsPrivileged([
  {
    scheme:origin.SCHEME,
    privileges:{standard:true,secure:true,supportFetchAPI:true,codeCache:true}
  }
]);

function hasWindow(){
  return mainWindow&&!mainWindow.isDestroyed();
}

function emitMenu(command){
  if(hasWindow()&&origin.isHome(mainWindow.webContents.getURL())){
    mainWindow.webContents.send(channels.menu,command);
  }
}

function absolutePlanPath(args,workingDirectory){
  for(const entry of args.slice(1)){
    if(typeof entry!=='string'||entry.startsWith('-')||!files.kindFromPath(entry))continue;
    return path.resolve(workingDirectory,entry);
  }
  return null;
}

function handoff(filePath){
  if(!filePath||inbox.length>=6)return;
  // A second executable invocation may receive the same path while a dialog is open.
  if(!inbox.includes(filePath))inbox.push(filePath);
  emitMenu('pending-document');
}

function bringToFront(){
  if(!hasWindow())return;
  if(mainWindow.isMinimized())mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

async function nativeDialog(action){
  if(dialogBusy)return {status:'error',message:'Другое окно выбора файла уже открыто.'};
  if(!hasWindow())return {status:'error',message:'SkyRoute ещё не открыл окно.'};
  dialogBusy=true;
  const owner=mainWindow;
  try{return await action(owner);}
  catch(error){journal.record('file.operation.failed');return {status:'error',message:files.humanError(error)};}
  finally{dialogBusy=false;}
}

async function openSettings(){
  if(!hasWindow())return {status:'blocked'};
  if(preferencesWindow&&!preferencesWindow.isDestroyed()){
    preferencesWindow.show();preferencesWindow.focus();return {status:'ok'};
  }
  const win=new BrowserWindow({
    parent:mainWindow,width:580,height:660,minWidth:390,minHeight:350,
    icon:path.join(__dirname,'icon.ico'),
    backgroundColor:'#111619',title:'Настройки · SkyRoute',show:false,
    webPreferences:{nodeIntegration:false,contextIsolation:true,sandbox:true,webSecurity:true,devTools:false}
  });
  preferencesWindow=win;
  win.setMenu(null);origin.protectWindow(win.webContents);
  win.once('ready-to-show',()=>{if(!win.isDestroyed())win.show();});
  win.once('closed',()=>{if(preferencesWindow===win)preferencesWindow=null;});
  try{await win.loadURL(origin.SETTINGS);return {status:'ok'};}
  catch(_){if(!win.isDestroyed())win.close();return {status:'error'};}
}
function copyLogs(){
  try{
    clipboard.writeText(journal.report({version,platform:process.platform,packaged:app.isPackaged}));
    return {status:'ok'};
  }catch(_){
    return {status:'error',message:'Не удалось скопировать журнал в буфер обмена.'};
  }
}
function createPluginInstaller(){
  const choice=path.join(dataDirectory,'msfs-community.json');
  return embeddedPlugin.createController({
    install:selected=>embeddedPlugin.install({
      bundle:path.join(process.resourcesPath,'msfs-community',embeddedPlugin.PACKAGE),
      expectedVersion:version,selected
    }),
    async loadChoice(){
      try{
        const info=await fs.promises.lstat(choice);
        if(!info.isFile()||info.isSymbolicLink()||info.size>4096)return null;
        const saved=JSON.parse(await fs.promises.readFile(choice,'utf8'));
        return typeof saved?.community==='string'?saved.community:null;
      }catch(_){return null;}
    },
    async saveChoice(folder){
      const temp=await fs.promises.mkdtemp(path.join(dataDirectory,'msfs-choice-'));
      try{
        const file=path.join(temp,'choice.json');
        await fs.promises.writeFile(file,JSON.stringify({community:folder}),{flag:'wx'});
        await fs.promises.rename(file,choice);
      }finally{await fs.promises.rm(temp,{recursive:true,force:true}).catch(()=>{});}
    },
    publish(outcome){
      journal.record('plugin.install',{pluginCode:outcome.code,pluginVersion:outcome.version});
      if(hasWindow()&&origin.isHome(mainWindow.webContents.getURL()))
        mainWindow.webContents.send(channels.pluginChanged,outcome);
    }
  });
}
function setupIpc(){
  function handle(channel,fn){
    ipcMain.handle(channel,(event,value)=>{
      if(!origin.isAllowedSender(mainWindow,event))return {status:'blocked'};
      return fn(value);
    });
  }

  handle(channels.info,()=>({
    status:'ok',version,platform:process.platform,packaged:app.isPackaged
  }));

  handle(channels.settings,openSettings);
  handle(channels.copyLogs,copyLogs);
  const unsupported=()=>embeddedPlugin.result('unsupported');
  handle(channels.pluginStatus,()=>pluginInstaller?.status()||unsupported());
  handle(channels.pluginRetry,()=>pluginInstaller?.check()||unsupported());
  handle(channels.pluginChoose,()=>!pluginInstaller?unsupported():nativeDialog(async owner=>{
    const reply=await dialog.showOpenDialog(owner,{
      title:'Выбрать Community для Microsoft Flight Simulator 2024',
      buttonLabel:'Использовать папку Community',
      properties:['openDirectory','dontAddToRecent']
    });
    if(reply.canceled||!reply.filePaths[0])return pluginInstaller.status();
    return pluginInstaller.choose(reply.filePaths[0]);
  }));
  handle(channels.msfsRunways,code=>routeChannel?.runways(code)||null);
  handle(channels.taxi,require('./taxi.cjs').service());
  handle(channels.simbrief,require('./simbrief.cjs').service());
  handle(channels.metar,require('./weather.cjs').weatherService());
  handle(channels.xplanePosition,async()=>{
    const msfs=routeChannel?.position();if(msfs){journal.link('msfs-position',msfs.pluginVersion);return msfs;}
    const fix=await xplane.read();
    // An MSFS fix can arrive while the X-Plane loopback request is pending.
    const fresherMSFS=routeChannel?.position();if(fresherMSFS){journal.link('msfs-position',fresherMSFS.pluginVersion);return fresherMSFS;}
    if(fix){journal.link('xplane-position');return {...fix,source:'X‑Plane'};}
    const ready=await routeChannel?.ready;
    const linkStatus=ready?routeChannel.contact():'port-unavailable';
    const pluginVersion=ready?routeChannel.pluginVersion():'';
    journal.link(linkStatus,pluginVersion);
    return {linkStatus,pluginVersion};
  });

  handle(channels.inspectRoute,plan=>routeChannel?.inspect(plan)||null);
  handle(channels.sendRoute,async plan=>{
    try{return await routeChannel.send(plan);}
    catch(error){return {state:'error',message:error.message};}
  });

  handle(channels.open,kind=>nativeDialog(async owner=>{
    const format=files.formatFor(kind);
    const chosen=await dialog.showOpenDialog(owner,{
      title:'Открыть файл в SkyRoute',
      buttonLabel:'Открыть',
      properties:['openFile','dontAddToRecent'],
      filters:[{name:format.label,extensions:[format.extension.slice(1)]}]
    });
    if(chosen.canceled||!chosen.filePaths[0])return {status:'cancelled'};
    const data=await files.readFile(chosen.filePaths[0],kind);
    return {status:'ok',...data};
  }));

  handle(channels.save,payload=>nativeDialog(async owner=>{
    const data=files.validateWrite(payload);
    const format=files.formatFor(data.kind);
    const target=await dialog.showSaveDialog(owner,{
      title:'Сохранить из SkyRoute',
      buttonLabel:'Сохранить',
      defaultPath:data.name,
      properties:['showOverwriteConfirmation','dontAddToRecent'],
      filters:[{name:format.label,extensions:[format.extension.slice(1)]}]
    });
    if(target.canceled||!target.filePath)return {status:'cancelled'};
    const name=await files.atomicSave(target.filePath,data.kind,data.text);
    return {status:'ok',kind:data.kind,name};
  }));

  handle(channels.next,async()=>{
    if(!inbox.length)return {status:'empty'};
    const input=inbox.shift();
    try{
      const kind=files.kindFromPath(input);
      if(!kind)return {status:'error',message:'Неизвестный тип файла.'};
      return {status:'ok',...await files.readFile(input,kind)};
    }catch(error){return {status:'error',message:files.humanError(error)};}
  });
}

function installMenu(){
  const item=(label,accelerator,command)=>({label,accelerator,click:()=>emitMenu(command)});
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {label:'Файл',submenu:[
      item('Открыть PLN…','CmdOrCtrl+O','open-plan'),
      item('Сохранить PLN…','CmdOrCtrl+Shift+S','save-plan'),
      {type:'separator'},
      item('Резервная копия…',undefined,'save-backup'),
      item('Восстановить из копии…',undefined,'open-backup'),
      {type:'separator'},
      {role:'quit',label:'Выход'}
    ]},
    {label:'Правка',submenu:[
      {role:'cut'},{role:'copy'},{role:'paste'},{role:'selectAll'}
    ]},
    {label:'Вид',submenu:[
      item('Показать маршрут',undefined,'fit-map'),
      {label:'Скопировать логи приложения',click:copyLogs},
      {type:'separator'},
      {role:'resetZoom',label:'Обычный размер текста'},
      {role:'zoomIn',label:'Увеличить интерфейс'},
      {role:'zoomOut',label:'Уменьшить интерфейс'},
      {role:'togglefullscreen',label:'Полный экран'}
    ]}
  ]));
}

async function newWindow(){
  if(hasWindow())return mainWindow;
  if(creating)return creating;
  creating=(async()=>{
    const saved=await state.load();
    const placement=geometry.resolveBounds(saved,screen.getAllDisplays(),screen.getPrimaryDisplay());
    const window=new BrowserWindow({
      ...placement.bounds,
      autoHideMenuBar:true,
      minWidth:geometry.minWidth,
      minHeight:geometry.minHeight,
      backgroundColor:'#101112',
      title:appLabel+' · '+version,
      show:false,
      ...(process.platform==='win32'?{icon:path.join(__dirname,'icon.ico')}:{}),
      webPreferences:{
        preload:path.join(__dirname,'preload.cjs'),
        nodeIntegration:false,
        contextIsolation:true,
        sandbox:true,
        webSecurity:true,
        devTools:!app.isPackaged,
        spellcheck:false,
        navigateOnDragDrop:false
      }
    });
    window.setMenuBarVisibility(false);
    mainWindow=window;
    closing=false;
    forceClose=false;
    origin.protectWindow(window.webContents);
    for(const event of ['move','resize','maximize','unmaximize']){
      window.on(event,()=>state.schedule(window));
    }
    window.once('ready-to-show',()=>{
      if(window.isDestroyed())return;
      if(placement.maximized)window.maximize();
      window.show();
    });
    window.on('close',event=>{
      if(forceClose)return;
      event.preventDefault();
      if(closing)return;
      closing=true;
      state.finish(window).finally(()=>{
        if(window.isDestroyed())return;
        forceClose=true;
        window.close();
      });
    });
    window.once('closed',()=>{
      if(mainWindow===window)mainWindow=null;
    });
    window.webContents.on('did-fail-load',(_event,code,_description,target,mainFrame)=>{
      if(!mainFrame||code===-3||!origin.isHome(target))return;
      journal.record('renderer.load.failed',{numericCode:code});
      dialog.showErrorBox(appLabel,'Офлайн-интерфейс не загрузился. Перезапусти приложение или скачай свежую копию.');
      if(!window.isDestroyed())window.show();
    });
    window.webContents.on('render-process-gone',(_event,details)=>{
      if(details.reason==='clean-exit'||window.isDestroyed())return;
      journal.record('renderer.stopped',{numericCode:details.exitCode});
      dialog.showErrorBox(appLabel,'Интерфейс закрылся неожиданно. Текущий план сохранён до последней записи.');
    });
    await window.loadURL(origin.HOME);
    if(inbox.length)emitMenu('pending-document');
    return window;
  })();
  try{return await creating;}
  finally{creating=null;}
}

const locked=app.requestSingleInstanceLock();
if(!locked){
  app.quit();
}else{
  const first=absolutePlanPath(process.argv,process.cwd());
  if(first)handoff(first);
  app.on('second-instance',(_event,argv,workingDirectory)=>{
    const candidate=absolutePlanPath(argv,workingDirectory);
    if(candidate)handoff(candidate);
    bringToFront();
  });
  app.on('open-file',(event,filePath)=>{
    event.preventDefault();
    if(files.kindFromPath(filePath))handoff(filePath);
  });
  app.on('window-all-closed',()=>{
    if(process.platform!=='darwin')app.quit();
  });
  app.on('activate',()=>{
    if(ready&&!hasWindow())newWindow().catch(()=>{});
    else if(ready)bringToFront();
  });
  app.on('will-quit',()=>{routeChannel?.close();pluginInstaller?.stop();});
  app.whenReady().then(async()=>{
    journal.record('app.started');
    routeChannel=simHandoff.start({record:journal.record});
    void routeChannel.ready.then(ok=>journal.record(ok?'handoff.ready':'handoff.unavailable'));
    protocol.handle(origin.SCHEME,origin.handler(base));
    origin.protectSession(session.defaultSession);
    setupIpc();
    installMenu();
    if(app.isPackaged&&process.platform==='win32')pluginInstaller=createPluginInstaller();
    ready=true;
    await newWindow();
    void pluginInstaller?.check();
  }).catch(()=>{
    dialog.showErrorBox(appLabel,'Не удалось запустить SkyRoute. Проверь, что файлы программы не повреждены.');
    app.quit();
  });
}
