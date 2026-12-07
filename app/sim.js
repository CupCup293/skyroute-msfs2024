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
  const codes = Object.freeze([
    'ROUTE_INVALID', 'ROUTE_BUSY', 'ROUTE_API_UNAVAILABLE', 'BRIDGE_CLOSED', 'LISTENER_UNAVAILABLE',
    'EFB_WRITE_FAILED', 'EFB_WRITE_REJECTED', 'EFB_READBACK_FAILED', 'EFB_ROUTE_MISMATCH',
    'AVIONICS_SYNC_UNAVAILABLE', 'AVIONICS_SEND_FAILED', 'AVIONICS_SEND_REJECTED', 'AVIONICS_SYNC_TIMEOUT',
    'AVIONICS_READBACK_UNAVAILABLE', 'AVIONICS_EMPTY_ROUTE', 'AVIONICS_ROUTE_MATCHED', 'AVIONICS_ROUTE_MISMATCH',
    'PLUGIN_UNREACHABLE', 'PLUGIN_RESULT_TIMEOUT', 'PLUGIN_RESULT_UNDETAILED', 'DESKTOP_CHANNEL_UNAVAILABLE', 'INSPECT_UNAVAILABLE', 'APPROACH_NOT_AVAILABLE'
  ]);
  const stages = Object.freeze(['validation','listener','tablet-write','tablet-readback','avionics-sync','avionics-readback','handoff']);
  const mismatches = Object.freeze(['DEPARTURE','DESTINATION','ARRIVAL_RUNWAY','ARRIVAL_PROCEDURE','APPROACH','RULES','CRUISE_ALTITUDE','LEG_COUNT','LEG_ORDER_OR_POSITION']);
  function airportCode(text) {
    return typeof text==='string' && /^[A-Z0-9]{3,8}$/.test(text) ? text : null;
  }
  function runwayCode(text) {
    return typeof text==='string' && /^(?:0[1-9]|[12][0-9]|3[0-6])[LRC]?$/.test(text) ? text : null;
  }
  function routeToken(value,limit){
    const text=typeof value==='string'?value.trim():'';
    return text.length<=limit&&/^[A-Z0-9][A-Z0-9 /.-]*$/i.test(text)?text:'';
  }
  function runwayIdentifier(value){
    const code=root.SkyRoute.arrivalRunway(String(value?.number??'')+String(value?.designator??''));
    return code?{__Type:'JS_RunwayIdentifier',number:code.slice(0,2),designator:code.slice(2)}:null;
  }
  function runwayName(value){return value?value.number+value.designator:'';}
  function approachIdentifier(value){
    const type=routeToken(value?.type,16);
    if(!type)return null;
    return {
      __Type:'JS_ApproachIdentifier', type, suffix:routeToken(value?.suffix,5),
      runway:runwayIdentifier(value?.runway)||{__Type:'JS_RunwayIdentifier',number:'',designator:''}
    };
  }
  function approachName(approach){
    return approach?[approach.type,runwayName(approach.runway),approach.suffix].filter(Boolean).join(' ').toUpperCase():'';
  }
  function sameLastLeg(current,prior){
    const a=current.enroute?.[current.enroute.length-1],b=prior?.enroute?.[prior.enroute.length-1];
    if(!b)return true;
    return a?.hasLatLon===true&&b?.hasLatLon===true&&Number.isFinite(b.lat)&&Number.isFinite(b.lon)&&
      Math.abs(a.lat-b.lat)<0.0001&&Math.abs(root.SkyRoute.wrapLon(a.lon-b.lon))<0.0001;
  }
  function preserveSelectedArrival(route,prior){
    if(!prior||prior.destinationAirport?.ident!==route.destinationAirport.ident||
       prior.departureAirport?.ident&&prior.departureAirport.ident!==route.departureAirport.ident||
       typeof prior.isVfr==='boolean'&&prior.isVfr!==route.isVfr)return route;
    const approach=approachIdentifier(prior.approach);
    const arrival=routeToken(prior.arrival,20);
    const approachTransition=routeToken(prior.approachTransition,20);
    const arrivalTransition=routeToken(prior.arrivalTransition,20);
    const connected=sameLastLeg(route,prior);
    // Keep an approach the user actually chose in the sim. A procedure
    // transition for a different incoming leg cannot be assumed compatible.
    const reuseApproach=approach&&(!approachTransition||connected);
    const reuseArrival=arrival&&connected;
    const requested=runwayIdentifier(route.destinationRunway);
    const selected=runwayIdentifier(prior.destinationRunway);
    const forApproach=reuseApproach?runwayIdentifier(approach.runway):null;
    const candidates=[requested,selected,forApproach].filter(Boolean);
    if(candidates.some(runway=>runwayName(runway)!==runwayName(candidates[0])))return route;
    const runway=candidates[0];
    if(!reuseApproach&&!reuseArrival&&!selected)return route;
    return {
      ...route,
      destinationRunway:runway||route.destinationRunway,
      ...(reuseApproach?{approach,approachTransition}:{}),
      ...(reuseArrival?{arrival,arrivalTransition}:{})
    };
  }
  function safeShape(value) {
    if(!value||typeof value!=='object')return null;
    return {
      departure:airportCode(value.departure),
      destination:airportCode(value.destination),
      arrivalRunway:runwayCode(value.arrivalRunway),
      legs:Number.isInteger(value.legs)&&value.legs>=0&&value.legs<=500 ? value.legs : null,
      ...(routeToken(value.approach,32)?{approach:routeToken(value.approach,32)}:{}),
      ...(routeToken(value.arrival,20)?{arrival:routeToken(value.arrival,20)}:{})
    };
  }
  function shape(route) {
    if(!route||typeof route!=='object')return null;
    const r=route.destinationRunway;
    return safeShape({
      departure:route.departureAirport?.ident,
      destination:route.destinationAirport?.ident,
      arrivalRunway:typeof r?.number==='string'||Number.isInteger(r?.number)
        ? root.SkyRoute.arrivalRunway(String(r.number)+String(r.designator||'')) : null,
      legs:Array.isArray(route.enroute)?route.enroute.length:null,
      approach:approachName(approachIdentifier(route.approach)),
      arrival:routeToken(route.arrival,20)
    });
  }
  const pointStatuses=['matched','earlier','missing','different','unavailable','none'];
  function sameCoordinate(wanted,seen){
    return wanted?.hasLatLon===true&&seen?.hasLatLon===true&&Number.isFinite(wanted.lat)&&
      Number.isFinite(wanted.lon)&&Number.isFinite(seen.lat)&&Number.isFinite(seen.lon)&&
      Math.abs(wanted.lat-seen.lat)<.0001&&Math.abs(root.SkyRoute.wrapLon(wanted.lon-seen.lon))<.0001;
  }
  function terminalPoint(expected,actual){
    if(!Array.isArray(expected?.enroute)||!expected.enroute.length)return 'none';
    const target=expected.enroute[expected.enroute.length-1];
    if(target?.hasLatLon!==true||!Array.isArray(actual?.enroute))return 'unavailable';
    const actualLegs=actual.enroute.filter(leg=>leg?.isPpos!==true);
    if(!actualLegs.length)return 'missing';
    // SDK carries the destination separately. Only ignore a repeated
    // airport when the typed destination is also positively identified.
    const last=actualLegs[actualLegs.length-1];
    const end=actual.destinationAirport;
    if(last?.hasLatLon!==true&&last?.hasPointBearingDistance!==true&&last?.fixIcao?.type==='A'&&
       end?.type==='A'&&last.fixIcao.ident===end.ident&&end.ident&&(!last.via)){
      actualLegs.pop();
    }
    const candidate=actualLegs[actualLegs.length-1];
    if(sameCoordinate(target,candidate))return 'matched';
    if(actualLegs.slice(0,-1).some(leg=>sameCoordinate(target,leg)))return 'earlier';
    if(!candidate||actualLegs.length<expected.enroute.length)return 'missing';
    if(candidate.hasLatLon!==true)return 'unavailable';
    return 'different';
  }
  function normalizeDiagnostic(value) {
    if(!value||!codes.includes(value.code)||!stages.includes(value.stage))return null;
    const fields=Array.isArray(value.mismatches)?mismatches.filter(key=>value.mismatches.includes(key)):[];
    return {code:value.code,stage:value.stage,expected:safeShape(value.expected),tablet:safeShape(value.tablet),
      avionics:safeShape(value.avionics),mismatches:fields,
      firstDifferentLeg:Number.isInteger(value.firstDifferentLeg)&&value.firstDifferentLeg>=1&&value.firstDifferentLeg<=60
        ? value.firstDifferentLeg : null,
      ...(pointStatuses.includes(value.tabletTerminal)?{tabletTerminal:value.tabletTerminal}:{}),
      ...(pointStatuses.includes(value.avionicsTerminal)?{avionicsTerminal:value.avionicsTerminal}:{}),
      ...(Number.isInteger(value.avionicsReadbacks)&&value.avionicsReadbacks>=1&&value.avionicsReadbacks<=3?
        {avionicsReadbacks:value.avionicsReadbacks}:{})};
  }
  function compareRoute(expected, actual) {
    const near=(a,b)=>Number.isFinite(b)&&Math.abs(a-b)<0.0001;
    const wanted=shape(expected), seen=shape(actual);
    const fields=[];
    let firstDifferentLeg=null;
    if(wanted?.departure!==seen?.departure)fields.push('DEPARTURE');
    if(wanted?.destination!==seen?.destination)fields.push('DESTINATION');
    if(wanted?.arrivalRunway&&wanted.arrivalRunway!==seen?.arrivalRunway)fields.push('ARRIVAL_RUNWAY');
    if(wanted?.arrival&&(wanted.arrival!==seen?.arrival||routeToken(expected.arrivalTransition,20)!==routeToken(actual?.arrivalTransition,20)))
      fields.push('ARRIVAL_PROCEDURE');
    if(wanted?.approach&&(wanted.approach!==seen?.approach||routeToken(expected.approachTransition,20)!==routeToken(actual?.approachTransition,20)))
      fields.push('APPROACH');
    if(expected.isVfr!==actual?.isVfr)fields.push('RULES');
    if(!near(expected.cruiseAltitude.altitude,actual?.cruiseAltitude?.altitude)||
       expected.cruiseAltitude.isFlightLevel!==actual?.cruiseAltitude?.isFlightLevel)fields.push('CRUISE_ALTITUDE');
    if(wanted?.legs!==seen?.legs)fields.push('LEG_COUNT');
    if(Array.isArray(actual?.enroute)){
      for(let i=0;i<Math.min(expected.enroute.length,actual.enroute.length);i++){
        const leg=expected.enroute[i], a=actual.enroute[i];
        if(a?.hasLatLon===true&&near(leg.lat,a.lat)&&Number.isFinite(a.lon)&&near(0,root.SkyRoute.wrapLon(leg.lon-a.lon)))continue;
        firstDifferentLeg=i+1;
        fields.push('LEG_ORDER_OR_POSITION');
        break;
      }
    }
    return {mismatches:fields,firstDifferentLeg};
  }
  function sameRoute(expected, actual) {
    return compareRoute(expected,actual).mismatches.length===0;
  }
  function destinationHint(diagnostic) {
    if(!diagnostic?.mismatches.includes('DESTINATION'))return '';
    const expected=diagnostic.expected?.destination;
    const seen=diagnostic[diagnostic.stage==='tablet-readback'?'tablet':'avionics']?.destination;
    return expected ? ' Назначение: ожидалось '+expected+', '+(seen?'получено '+seen:'не получено')+'.' : '';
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
  function createBridge(host, {ms = 5000, preserveArrival = false, getApproaches} = {}) {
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
    async function verifyAvionics(){
      const source=listener;
      if(typeof source?.on!=='function'||typeof source.off!=='function')return null;
      const invoke=typeof source.call==='function'?()=>source.call('REQUEST_AVIONICS_ROUTE'):
        ()=>host.Coherent.call('REQUEST_AVIONICS_ROUTE');
      let id,finish;
      const early=new Map();
      const reply=new Promise(resolve=>{finish=resolve;});
      const event=(first,second)=>{
        const [answer,replyId]=typeof first==='number'?[second,first]:[first,second];
        if(typeof replyId!=='number')return;
        if(id===undefined){if(early.size<8)early.set(replyId,answer);return;}
        if(replyId===id)finish(answer);
      };
      try{
        source.on('AvionicsRouteRequestResponse',event);
        id=await deadline(invoke(),'Avionics request timeout',1800,signal);
        if(typeof id!=='number')return null;
        const actual=early.has(id)?early.get(id):await deadline(reply,'Avionics response timeout',1800,signal);
        if(!actual)return null;
        return actual;
      }catch(_){return null;}
      finally{try{source.off('AvionicsRouteRequestResponse',event);}catch(_){}}
    }
    async function applySelectedApproach(route,selection){
      const key=root.SkyRoute.approachKey(selection);
      if(!key||typeof getApproaches!=='function')throw Error('Список заходов MSFS недоступен.');
      const choices=await deadline(Promise.resolve().then(()=>getApproaches(route.destinationAirport.ident)),
        'MSFS не вернул опубликованные заходы.',Math.min(ms,4200),signal);
      const selected=Array.isArray(choices)&&choices.find(item=>root.SkyRoute.approachKey(item)===key);
      if(!selected)throw Error('В текущей базе MSFS нет выбранного захода. Обнови список перед отправкой.');
      const runway=runwayIdentifier({number:selected.runway.slice(0,2),designator:selected.runway.slice(2)});
      return {...route,destinationRunway:runway,
        approach:{__Type:'JS_ApproachIdentifier',type:selected.type,suffix:selected.suffix,runway},
        approachTransition:''};
    }
    async function send(plan, onStage = () => {}) {
      let expected=null, tablet=null, avionics=null, diff=null, avionicsReadbacks=0;
      let tabletTerminal,avionicsTerminal;
      let code='ROUTE_INVALID', stage='validation';
      const diagnostic=()=>normalizeDiagnostic({code,stage,expected,tablet,avionics,avionicsReadbacks,tabletTerminal,avionicsTerminal,...diff});
      const result=(state,message)=>{
        const detail=diagnostic();
        return {state,message:message+destinationHint(detail),diagnostic:detail};
      };
      function rejected(error){
        const detail=diagnostic();
        const message=typeof error?.message==='string'?error.message:'Не удалось передать маршрут в MSFS.';
        const failure=Error(message+destinationHint(detail));
        failure.diagnostic=detail;
        return failure;
      }
      let ownsSend=false;
      try{
        if(signal.aborted){code='BRIDGE_CLOSED';active();}
        if(sending){code='ROUTE_BUSY';throw Error('Маршрут уже отправляется.');}
        if(typeof host.RegisterViewListener!=='function'||typeof host.Coherent?.call!=='function'){
          code='ROUTE_API_UNAVAILABLE';
          throw Error('Для отправки открой SkyRoute на планшете MSFS 2024.');
        }
        let route=root.SkyRoute.toSimRoute(plan);
        expected=shape(route);
        sending=ownsSend=true;
        stage='listener';code='LISTENER_UNAVAILABLE';
        onStage('Подключение к планировщику MSFS…');
        await connect();active();
        if(plan.arrivalApproach){
          code='APPROACH_NOT_AVAILABLE';
          route=await applySelectedApproach(route,plan.arrivalApproach);
          expected=shape(route);
        }else if(preserveArrival){
          let prior;
          try {
            prior=await deadline(host.Coherent.call('GET_EFB_ROUTE'),'EFB previous route unavailable',1400,signal);
          } catch(_) { active(); }
          route=preserveSelectedArrival(route,prior);
          expected=shape(route);
        }
        stage='tablet-write';code='EFB_WRITE_FAILED';
        onStage('Загрузка маршрута в планшет…');
        // SEND acknowledgments alone aren't proof that a plan was accepted.
        if(await call('SEND_ROUTE_TO_EFB',route)===false){
          code='EFB_WRITE_REJECTED';throw Error('Планшет MSFS отклонил маршрут.');
        }
        stage='tablet-readback';code='EFB_READBACK_FAILED';
        for(let attempt=0;attempt<4;attempt++){
          const actual=await call('GET_EFB_ROUTE');
          tablet=shape(actual);
          tabletTerminal=terminalPoint(route,actual);
          diff=compareRoute(route,actual);
          if(!diff.mismatches.length)break;
          if(attempt<3)await new Promise(resolve=>setTimeout(resolve,150));
        }
        active();
        if(diff.mismatches.length){
          code='EFB_ROUTE_MISMATCH';
          throw Error('MSFS не подтвердил полный маршрут в планшете.');
        }
        onStage('Передача маршрута в авионику…');
        let subscription;
        const tabletOnly=why=>result('tablet-only','Маршрут в планшете. '+why);
        try{
          stage='avionics-sync';code='AVIONICS_SYNC_UNAVAILABLE';
          subscription=subscribe(route);
          code='AVIONICS_SEND_FAILED';
          if(await call('SEND_ROUTE_TO_AVIONICS',route)===false){
            code='AVIONICS_SEND_REJECTED';
            return tabletOnly('MSFS отклонил передачу в авионику.');
          }
          code='AVIONICS_SYNC_TIMEOUT';
          const matched=await subscription.event;active();
          if(!matched)return tabletOnly('MSFS не подтвердил рассылку в авионику.');
          stage='avionics-readback';code='AVIONICS_READBACK_UNAVAILABLE';
          let verified=await verifyAvionics();active();
          if(!verified)return result('broadcast','MSFS разослал маршрут. Прибор не вернул маршрут для проверки.');
          avionicsReadbacks++;
          diff=compareRoute(route,verified);
          // AvionicsRouteSync is a broadcast, not a notification that import
          // has finished. An instrument can reply with the old/incomplete
          // route while it is still loading. Re-read only; do not resend,
          // change a runway, duplicate the destination, or trigger EXEC.
          for(const wait of [300,600]){
            if(!diff.mismatches.some(field=>field==='DESTINATION'||field==='LEG_COUNT'||field==='LEG_ORDER_OR_POSITION'))break;
            await new Promise(resolve=>setTimeout(resolve,wait));
            active();
            const next=await verifyAvionics();active();
            if(!next)break;
            avionicsReadbacks++;
            verified=next;
            diff=compareRoute(route,verified);
          }
          avionics=shape(verified);
          avionicsTerminal=terminalPoint(route,verified);
          if(!avionics?.departure&&!avionics?.destination&&avionics?.legs===0){
            code='AVIONICS_EMPTY_ROUTE';
            diff=null;
            return result('broadcast','Планшет принял план, но авионика вернула пустой маршрут. Проверь DEST в FMC.');
          }
          if(diff.mismatches.length){
            code='AVIONICS_ROUTE_MISMATCH';
            return result('avionics-different','Авионика вернула другой маршрут. Проверь назначение и последний участок в FMC.');
          }
          code='AVIONICS_ROUTE_MATCHED';
          return result('avionics-returned','Авионика вернула переданный маршрут. Активность маршрута сверяй в FMC.');
        }catch(e){
          active();
          return tabletOnly('Передача в авионику не подтверждена: '+e.message);
        }finally{subscription?.cancel();}
      }catch(error){
        if(signal.aborted)code='BRIDGE_CLOSED';
        throw rejected(error);
      }finally{if(ownsSend)sending=false;}
    }
    async function inspect(plan){
      let expected=null,tablet=null,avionics=null,diff=null,count=0;
      let tabletTerminal,avionicsTerminal;
      let code='ROUTE_INVALID',stage='validation';
      const result=(state,message)=>({state,message,diagnostic:normalizeDiagnostic({
        code,stage,expected,tablet,avionics,avionicsReadbacks:count,tabletTerminal,avionicsTerminal,...diff
      })});
      let owns=false;
      try{
        let planned=root.SkyRoute.toSimRoute(plan);
        expected=shape(planned);
        code='ROUTE_BUSY';
        if(sending)return result('error','Дождись завершения текущего обмена с MSFS.');
        sending=owns=true;
        code='LISTENER_UNAVAILABLE';stage='listener';
        await connect();active();
        code='EFB_READBACK_FAILED';stage='tablet-readback';
        const efbRoute=await call('GET_EFB_ROUTE');
        // Incorporate simulator-selected procedures only when the trip
        // and incoming leg are compatible. Inspect never edits the tablet.
        if(plan.arrivalApproach){
          code='APPROACH_NOT_AVAILABLE';
          planned=await applySelectedApproach(planned,plan.arrivalApproach);
        }else if(preserveArrival)planned=preserveSelectedArrival(planned,efbRoute);
        expected=shape(planned);
        tablet=shape(efbRoute);
        tabletTerminal=terminalPoint(planned,efbRoute);
        const tabletDiff=compareRoute(planned,efbRoute);
        code='AVIONICS_READBACK_UNAVAILABLE';stage='avionics-readback';
        const actual=await verifyAvionics();active();
        if(actual){
          count=1;
          avionics=shape(actual);
          avionicsTerminal=terminalPoint(planned,actual);
        }
        // Reading the aircraft has no effect on the flight plan, so an EFB
        // mismatch must not hide independent evidence from the aircraft.
        if(tabletDiff.mismatches.length){
          code='EFB_ROUTE_MISMATCH';stage='tablet-readback';diff=tabletDiff;
          return result('error','План в планшете отличается от SkyRoute. Ответ авионики показан отдельно.');
        }
        if(!actual)return result('tablet-only','EFB совпадает, прибор не вернул маршрут.');
        if(!avionics?.departure&&!avionics?.destination&&avionics?.legs===0){
          code='AVIONICS_EMPTY_ROUTE';
          return result('broadcast','EFB совпадает, но ответ авионики пуст. Проверь DEST в FMC.');
        }
        diff=compareRoute(planned,actual);
        if(diff.mismatches.length){
          code='AVIONICS_ROUTE_MISMATCH';
          return result('avionics-different','Ответ авионики отличается. Проверь DEST и LEGS в FMC.');
        }
        code='AVIONICS_ROUTE_MATCHED';
        return result('avionics-returned','Ответ авионики совпадает с планом. Активность маршрута сверяй в FMC.');
      }catch(_){
        if(signal.aborted)code='BRIDGE_CLOSED';
        return result('error','Не удалось прочитать текущий маршрут MSFS.');
      }finally{if(owns)sending=false;}
    }
    return {send,inspect,dispose};
  }
  root.SkySim = {createBridge,sameRoute,shape,normalizeDiagnostic,destinationHint,preserveSelectedArrival,terminalPoint};
  if (typeof module !== 'undefined' && module.exports) module.exports = root.SkySim;
})(globalThis);
