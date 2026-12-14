'use strict';

// MSFS discovers this bundle in efb_apps. Start the bridge directly without
// publishing an app, a launcher tile or a favourite in the EFB shell.
const version = __SKYROUTE_EFB_VERSION__;
(function start(host){
  if(host.__skyrouteEfbBoot)return;
  const state=host.__skyrouteEfbBoot={phase:'waiting',version};
  let timer,stopInbox,routeBridge,readRunways,readApproaches;
  function routeAvailable(){
    return typeof host.RegisterViewListener==='function'&&typeof host.Coherent?.call==='function';
  }
  function routeService(){
    require('../app/route.js');
    return routeBridge=routeBridge||require('../app/sim.js').createBridge(host,{preserveArrival:true,getApproaches:code=>readApproaches?.(code)});
  }
  function inspectRoute(plan){return routeService().inspect(plan);}
  function sendRoute(plan,onStage){
    if(!routeAvailable())throw Error('Маршруты MSFS ещё недоступны. Открой полёт и попробуй снова.');
    return routeService().send(plan,onStage);
  }
  function connect(){
    if(stopInbox)return;
    const sdk=typeof msfssdk==='undefined'?host.msfssdk:msfssdk;
    let bus;
    try{bus=host.EFB_API?.bus;}catch{/* The bus getter throws during EFB startup. */}
    if(!bus||!sdk||typeof host.XMLHttpRequest!=='function'){
      state.phase='waiting';
      timer=host.setTimeout(connect,500);
      return;
    }
    readRunways=require('./runways.cjs').create(sdk,bus);
    readApproaches=require('./approaches.cjs').create(sdk,bus);
    stopInbox=require('./inbox.cjs').start(host,{
      version,readPosition:()=>require('./position.cjs').read(host.SimVar),
      send:sendRoute,inspect:inspectRoute,readRunways,readApproaches
    });
    state.phase='background';
  }
  function suspend(){
    host.clearTimeout(timer);
    stopInbox?.();stopInbox=undefined;
    routeBridge?.dispose();routeBridge=undefined;
    state.phase='paused';
  }
  host.addEventListener?.('pagehide',suspend);
  host.addEventListener?.('pageshow',()=>{
    if(state.phase==='paused')connect();
  });
  connect();
})(window);
