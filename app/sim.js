(function (root) {
  'use strict';
  function deadline(task, label, ms, signal) {
    return new Promise((resolve,reject)=>{
      let settled=false;
      const cancel=()=>rejectOnce(Error('Экран SkyRoute закрыт; отправка остановлена.'));
      const timer=setTimeout(()=>rejectOnce(Error(label)),ms);
      function done(fn,value){
        if(settled)return;
        settled=true;clearTimeout(timer);
        signal.removeEventListener('abort',cancel);
        fn(value);
      }
      function rejectOnce(error){done(reject,error);}
      Promise.resolve(task).then(result=>done(resolve,result),rejectOnce);
      if(signal.aborted)cancel();
      else signal.addEventListener('abort',cancel,{once:true});
    });
  }
  function sameRoute(expected, actual) {
    const near = (a,b) => Number.isFinite(b) && Math.abs(a-b) < 0.0001;
    return expected.departureAirport.ident === actual?.departureAirport?.ident &&
      expected.destinationAirport.ident === actual?.destinationAirport?.ident &&
      (!expected.destinationRunway?.number||
        root.SkyRoute.arrivalRunway(expected.destinationRunway.number+expected.destinationRunway.designator)===
        root.SkyRoute.arrivalRunway(String(actual?.destinationRunway?.number||'')+String(actual?.destinationRunway?.designator||''))) &&
      expected.isVfr === actual?.isVfr &&
      near(expected.cruiseAltitude.altitude, actual?.cruiseAltitude?.altitude) &&
      expected.cruiseAltitude.isFlightLevel === actual?.cruiseAltitude?.isFlightLevel &&
      Array.isArray(actual?.enroute) && expected.enroute.length === actual.enroute.length &&
      expected.enroute.every((leg,i) => {
        const a = actual.enroute[i];
        return a?.hasLatLon === true && near(leg.lat,a.lat) && Number.isFinite(a.lon) &&
          near(0,root.SkyRoute.wrapLon(leg.lon-a.lon));
      });
  }
  function routeLifecycle() {
    // Older simulator webviews may lack AbortController. Only this module
    // consumes the signal, so no browser globals need to be patched.
    const listeners=new Set();
    const signal={
      aborted:false,
      addEventListener(type,fn){if(type==='abort')listeners.add(fn);},
      removeEventListener(type,fn){if(type==='abort')listeners.delete(fn);}
    };
    return {signal,abort(){
      if(signal.aborted)return;
      signal.aborted=true;
      for(const listener of Array.from(listeners))listener();
      listeners.clear();
    }};
  }
  function createBridge(host, {ms = 5000} = {}) {
    let listener, ready, sending = false;
    const lifecycle = routeLifecycle();
    const signal=lifecycle.signal;
    const closed=()=>Error('Экран SkyRoute закрыт; отправка остановлена.');
    function active(){if(signal.aborted)throw closed();}
    function resetConnection(){
      const old=listener;
      listener=undefined;ready=undefined;
      try{old?.unregister?.();}catch(_){}
    }
    function dispose(){
      lifecycle.abort();
      resetConnection();
    }
    function connect() {
      active();
      if(!ready){
        const registration=new Promise((resolve,reject)=>{
          try{
            listener=host.RegisterViewListener('JS_LISTENER_PLANNEDROUTE',resolve);
          }catch(e){reject(e);}
        });
        ready=deadline(registration,'MSFS не открыл интерфейс маршрутов.',ms,signal);
        ready.catch(resetConnection);
      }
      return ready;
    }
    function call(name, ...args) {
      active();
      return deadline(host.Coherent.call(name,...args),'MSFS не ответил: '+name,ms,signal);
    }
    function subscribe(route){
      let finish;
      let timer,finished=false;
      const source=listener;
      const cb=r=>{if(sameRoute(route,r))finish(true);};
      const abort=()=>finish(false);
      const event=new Promise(resolve=>{
        finish=matched=>{
          if(finished)return;
          finished=true;clearTimeout(timer);
          signal.removeEventListener('abort',abort);
          try{source?.off?.('AvionicsRouteSync',cb);}catch(_){resetConnection();}
          resolve(matched);
        };
        timer=setTimeout(abort,ms);
        signal.addEventListener('abort',abort,{once:true});
      });
      // With no event subscription we must not dispatch an unverifiable command.
      try{
        if(typeof source?.on!=='function'||typeof source?.off!=='function')
          throw Error('MSFS не предоставил подтверждение передачи в авионику.');
        source.on('AvionicsRouteSync',cb);
      }catch(e){abort();throw e;}
      return {event,cancel:abort};
    }
    async function verifyAvionics(route){
      const source=listener;
      if(typeof source?.call!=='function'||typeof source.on!=='function'||typeof source.off!=='function')return null;
      let id,finish;
      const early=new Map();
      const reply=new Promise(resolve=>{finish=resolve;});
      const event=(answer,replyId)=>{
        if(typeof replyId!=='number')return;
        if(id===undefined){if(early.size<8)early.set(replyId,answer);return;}
        if(replyId===id)finish(answer);
      };
      try{
        source.on('AvionicsRouteRequestResponse',event);
        id=await deadline(source.call('REQUEST_AVIONICS_ROUTE'),'Avionics request timeout',1800,signal);
        if(typeof id!=='number')return null;
        const actual=early.has(id)?early.get(id):await deadline(reply,'Avionics response timeout',1800,signal);
        if(!actual)return null;
        return sameRoute(route,actual);
      }catch(_){return null;}
      finally{try{source.off('AvionicsRouteRequestResponse',event);}catch(_){}}
    }
    async function send(plan, onStage = () => {}) {
      active();
      if(sending)throw Error('Маршрут уже отправляется.');
      if(typeof host.RegisterViewListener!=='function'||typeof host.Coherent?.call!=='function')
        throw Error('Для отправки открой SkyRoute на планшете MSFS 2024.');
      const route=root.SkyRoute.toSimRoute(plan);
      sending=true;
      try{
        onStage('Подключение к планировщику MSFS…');
        await connect();active();
        onStage('Загрузка маршрута в планшет…');
        // SEND acknowledgments alone aren't proof that a plan was accepted.
        if(await call('SEND_ROUTE_TO_EFB',route)===false)throw Error('Планшет MSFS отклонил маршрут.');
        let imported=false;
        for(let attempt=0;attempt<4;attempt++){
          if(sameRoute(route,await call('GET_EFB_ROUTE'))){imported=true;break;}
          if(attempt<3)await new Promise(resolve=>setTimeout(resolve,150));
        }
        active();
        if(!imported)throw Error('MSFS не подтвердил полный маршрут: проверь точки, аэропорт и выбранную ВПП прилёта.');
        onStage('Передача маршрута в авионику…');
        let subscription;
        const tabletOnly=why=>({state:'tablet-only',message:'Маршрут в планшете. '+why});
        try{
          subscription=subscribe(route);
          if(await call('SEND_ROUTE_TO_AVIONICS',route)===false)return tabletOnly('MSFS отклонил передачу в авионику.');
          const matched=await subscription.event;active();
          if(!matched)return tabletOnly('MSFS не подтвердил рассылку в авионику.');
          const verified=await verifyAvionics(route);active();
          if(verified===true)return {state:'avionics-returned',message:'Авионика вернула переданный маршрут. Активность маршрута сверяй в FMC.'};
          if(verified===false)return {state:'avionics-different',message:'Авионика вернула другой маршрут. Проверь назначение и последний участок в FMC.'};
          return {state:'broadcast',message:'Маршрут загружен, MSFS разослал его в авионику. Сверь точки в FMS перед включением NAV.'};
        }catch(e){
          active();
          return tabletOnly('Передача в авионику не подтверждена: '+e.message);
        }finally{subscription?.cancel();}
      }finally{sending=false;}
    }
    return {send,dispose};
  }
  root.SkySim = {createBridge, sameRoute};
  if (typeof module !== 'undefined' && module.exports) module.exports = root.SkySim;
})(globalThis);
