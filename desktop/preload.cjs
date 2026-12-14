'use strict';

const {contextBridge,ipcRenderer}=require('electron');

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
const modes=new Set(['pln','backup']);
const commands=new Set(['open-plan','save-plan','save-backup','open-backup','fit-map','pending-document']);

function invoke(channel,arg){
  return ipcRenderer.invoke(channel,arg);
}

function menu(listener){
  if(typeof listener!=='function')return ()=>{};
  const handler=(_event,command)=>{
    if(commands.has(command))listener(command);
  };
  ipcRenderer.on(channels.menu,handler);
  return ()=>ipcRenderer.removeListener(channels.menu,handler);
}

if(process.isMainFrame){
  contextBridge.exposeInMainWorld('SkyDesktop',Object.freeze({
    info:()=>invoke(channels.info),
    open(kind){
      if(!modes.has(kind))return Promise.reject(Error('Неподдерживаемый тип файла.'));
      return invoke(channels.open,kind);
    },
    save(payload){
      if(!payload||!modes.has(payload.kind)||typeof payload.text!=='string'||
         payload.text.length>1024*1024)return Promise.reject(Error('Неверные данные сохранения.'));
      return invoke(channels.save,{kind:payload.kind,text:payload.text,name:payload.name});
    },
    settings:()=>invoke(channels.settings),
    copyLogs:()=>invoke(channels.copyLogs),
    pluginStatus:()=>invoke(channels.pluginStatus),
    retryPlugin:()=>invoke(channels.pluginRetry),
    chooseCommunity:()=>invoke(channels.pluginChoose),
    onPluginStatus(listener){
      if(typeof listener!=='function')return ()=>{};
      const handler=(_event,info)=>listener(info);
      ipcRenderer.on(channels.pluginChanged,handler);
      return ()=>ipcRenderer.removeListener(channels.pluginChanged,handler);
    },
    taxi:point=>invoke(channels.taxi,point),
    simbrief:id=>invoke(channels.simbrief,id),
    metar:code=>invoke(channels.metar,code),
    xplanePosition:()=>invoke(channels.xplanePosition),
    msfsRunways:code=>invoke(channels.msfsRunways,code),
    sendRoute:plan=>invoke(channels.sendRoute,plan),
    inspectRoute:plan=>invoke(channels.inspectRoute,plan),
    nextDocument:()=>invoke(channels.next),
    onMenu:menu
  }));
}
