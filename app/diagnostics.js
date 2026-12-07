(function(root){
  'use strict';
  // Use core DOM operations also available in simulator webviews.
  function domAppend(parent,...nodes){for(const node of nodes)parent.appendChild(node);}
  function domPrepend(parent,...nodes){const first=parent.firstChild;for(const node of nodes)parent.insertBefore(node,first);}
  function domReset(parent,...nodes){while(parent.firstChild)parent.removeChild(parent.firstChild);for(const node of nodes)parent.appendChild(node);}
  const channelTitle={
    route:'Маршрут',
    fuel:'Дозаправка',
    file:'Файлы'
  };
  const phases={
    idle:'Нет операций',
    busy:'Выполняется',
    ok:'Подтверждено',
    partial:'Частично',
    blocked:'Не выполнено',
    local:'Локально'
  };
  const baseEntries={
    tablet:'План принят планшетом',
    avionics:'Маршрут сверён по ответу авионики',
    broadcast:'Сообщение разослано, маршрут в приборе не подтверждён',
    emptyAvionics:'Авионика вернула пустой маршрут',
    differentAvionics:'Ответ авионики отличается от плана',
    pluginDetailsMissing:'От плагина нет данных для сверки',
    unknown:'Нет подтверждения MSFS',
    fuelEnough:'Топлива уже достаточно',
    fuelAdded:'Количество топлива сверено',
    fileRead:'Файл прочитан',
    invalidFile:'Файл не принят',
    backup:'Резервная копия обработана'
  };
  const maxEntries=12;
  const routeFields=Object.freeze({
    DEPARTURE:'аэропорт вылета',DESTINATION:'аэропорт прилёта',ARRIVAL_RUNWAY:'ВПП прилёта',ARRIVAL_PROCEDURE:'схема прибытия',APPROACH:'заход',
    RULES:'правила полёта',CRUISE_ALTITUDE:'высота',LEG_COUNT:'число промежуточных точек',
    LEG_ORDER_OR_POSITION:'порядок или координаты точек'
  });
  const routeStages=Object.freeze({
    'tablet-write':'загрузка в планшет','tablet-readback':'ответ планшета',
    'avionics-sync':'рассылка в авионику','avionics-readback':'ответ авионики',
    'listener':'подключение к MSFS','validation':'проверка плана','handoff':'локальный канал'
  });

  function journal(clock=Date.now){
    let sequence=0;
    const active=new Map();
    const records=[];
    function append(channel,phase,detail){
      if(!Object.prototype.hasOwnProperty.call(channelTitle,channel)||!Object.prototype.hasOwnProperty.call(phases,phase))return;
      records.unshift({
        channel,
        phase,
        detail:Object.prototype.hasOwnProperty.call(baseEntries,detail)?detail:null,
        at:clock()
      });
      if(records.length>maxEntries)records.length=maxEntries;
    }
    function begin(channel){
      if(!Object.prototype.hasOwnProperty.call(channelTitle,channel))return null;
      const key=++sequence;
      active.set(channel,key);
      append(channel,'busy');
      return {channel,key};
    }
    function finish(token,phase,detail){
      if(!token||active.get(token.channel)!==token.key||phase==='busy')return false;
      active.delete(token.channel);
      append(token.channel,phase,detail);
      return true;
    }
    function recent(){
      return records.map(entry=>({...entry}));
    }
    return {begin,finish,append,recent};
  }

  // Broadcast, flight-plan readback, and active FMC are distinct milestones.
  // Some older relays can return a state without supporting readback details.
  function transferOutcome(result){
    const state=result?.state;
    const diagnostics=result?.diagnostic;
    const code=diagnostics?.code;
    const hasPlan=Boolean(diagnostics?.tablet?.destination);
    const unsupported=code==='PLUGIN_RESULT_UNDETAILED';
    if(state==='error'||!state)return {phase:'blocked',detail:'unknown',label:'Передача не подтверждена'};
    if(code==='AVIONICS_EMPTY_ROUTE')return {phase:'partial',detail:'emptyAvionics',label:'План в EFB · пустой ответ авионики'};
    if(unsupported)return {phase:'partial',detail:'pluginDetailsMissing',label:'Плагин не передал данные для сверки'};
    if(state==='avionics-returned'&&code==='AVIONICS_ROUTE_MATCHED'&&hasPlan&&
       diagnostics.avionics?.destination===diagnostics.tablet.destination)
      return {phase:'ok',detail:'avionics',label:'Маршрут сверён · активация в FMC не подтверждена'};
    if(state==='avionics-different')return {phase:'partial',detail:'differentAvionics',label:'Ответ авионики отличается от плана'};
    if(state==='tablet-only')return {phase:'partial',detail:'tablet',label:'Маршрут подтверждён только в EFB'};
    return {phase:'partial',detail:'broadcast',label:'Маршрут разослан · ответ прибора не подтверждён'};
  }

  const lastPointLabels=Object.freeze({matched:'совпала',earlier:'есть, но не в конце',missing:'отсутствует',different:'отличается',unavailable:'координаты не подтверждены'});
  function arrivalEvidence(detail){
    if(!detail||!detail.expected?.destination)return null;
    const airport=detail.expected.destination;
    const tablet=detail.tablet?.destination;
    const avionics=detail.avionics?.destination;
    if(detail.code==='PLUGIN_RESULT_UNDETAILED')return null;
    if(detail.stage==='tablet-readback'&&tablet!==airport)
      return {title:'Планшет не подтвердил '+airport,tone:'warn',
        next:'Открой маршрут в штатном EFB. Пока планшет не подтвердил назначение, SkyRoute не передаёт этот план в авионику.'};
    if(tablet!==airport)return null;
    if(detail.code==='AVIONICS_EMPTY_ROUTE')
      return {title:airport+' есть в EFB, но ответ авионики пуст',tone:'warn',
        next:'Открой страницу RTE в Boeing и проверь DEST. Пустой ответ не доказывает, что в активном FMC нет маршрута.'};
    if(avionics&&avionics!==airport)
      return {title:'Авионика вернула другое назначение: '+avionics,tone:'warn',
        next:'Сверь DEST в FMC с '+airport+'. Ответ системы может относиться к другому плану, а не к только что отправленному.'};
    if(avionics===airport)
      return {title:'Назначение '+airport+' подтверждено EFB и авионикой',tone:'good',
        next:'Если на ND нет линии до аэропорта, проверь выбранный заход и последнюю страницу LEGS. Ответ авионики не подтверждает, что план активирован.'};
    return {title:airport+' подтверждён в EFB, не подтверждён в авионике',tone:'warn',
      next:'Проверь назначение в FMC. Повторно отправлять маршрут только для проверки не нужно.'};
  }

  function review(state){
    const connected=Boolean(state.connected);
    const desktopLink=Boolean(state.desktopLink);
    const canSend=connected||desktopLink;
    const routeProblem=Boolean(state.routeProblem);
    const fuelEstimate=Boolean(state.fuelEstimate);
    const busy=Boolean(state.busy);
    const health=[
      {
        title:'Режим работы',
        value:desktopLink?'Windows → плагин MSFS':connected?'Планшет MSFS 2024':'Автономный просмотр',
        tone:connected?'good':'muted',
        explanation:canSend
          ?'Команды отправляются через интерфейс запущенного симулятора.'
          :'Карта, маршруты и расчёт работают без игры и без сети.'
      },
      {
        title:'Текущий план',
        value:routeProblem?'Требует проверки':'Готов к отправке',
        tone:routeProblem?'warn':'good',
        explanation:routeProblem
          ?'Дополни вылет, прилёт или исправь точки во вкладке «Маршрут».'
          :'Проверены аэропорты, точки, правила полёта и высота.'
      },
      {
        title:'Импорт в авионику',
        value:canSend?(routeProblem?'Нет готового маршрута':'Доступна команда'):'Только внутри MSFS',
        tone:canSend&&!routeProblem?'good':'muted',
        explanation:'Даже после рассылки проверь список точек в FMS. Кнопка не включает автопилот.'
      },
      {
        title:'Дозаправка',
        value:!connected?'Только внутри MSFS':
          state.overweight?'Перегруз':fuelEstimate?'Есть расчёт':'Нет расчёта',
        tone:state.overweight?'warn':'muted',
        explanation:'Проверка стоянки, массы и двигателей выполняется до команды. Повтор при отсутствии ответа задерживается.'
      }
    ];
    const next=busy
      ?'Не запускай новую команду до окончания проверки.'
      :!canSend
      ?'Для проверки в самолёте открой SkyRoute на планшете MSFS.'
      :routeProblem
      ?'Открой «Маршрут» и проверь план.'
      :'Отправь маршрут, затем сверь точки в EFB и FMS.';
    return {health,next};
  }

  function elt(doc,tag,klass,value){
    const item=doc.createElement(tag);
    if(klass)item.className=klass;
    if(value!==undefined)item.textContent=value;
    return item;
  }

  function mount(panel,options={}){
    const doc=panel.ownerDocument;
    const trace=journal(options.clock);
    const card=elt(doc,'section','sky-diagnostics');
    const intro=elt(doc,'div','sky-diagnostics-head');
    domAppend(intro,
      elt(doc,'p','sky-status-eyebrow','Интеграция'),
      elt(doc,'h3','','Состояние MSFS'),
      elt(doc,'p','sky-kicker','Никакие данные не отправляются в интернет.')
    );
    const healthy=elt(doc,'dl','sky-diagnostic-checks');
    const foot=elt(doc,'p','sky-diagnostic-next');
    const layout=elt(doc,'section','sky-diagnostic-history');
    const history=elt(doc,'ol','sky-diagnostic-entries');
    const empty=elt(doc,'p','sky-kicker','В этом сеансе ещё не было операций.');
    domAppend(layout,elt(doc,'h3','','Последние действия'),empty,history);
    const tools=elt(doc,'div','sky-actions sky-inspect-actions');
    const inspectButton=elt(doc,'button','','Сверить маршрут в MSFS');
    inspectButton.type='button';
    inspectButton.hidden=typeof options.inspect!=='function';
    inspectButton.setAttribute('aria-describedby','sky-inspect-explanation');
    const inspectHelp=elt(doc,'p','sky-kicker','Только читает EFB и авионику. Маршрут повторно не отправляется.');
    inspectHelp.id='sky-inspect-explanation';
    inspectHelp.hidden=inspectButton.hidden;
    inspectButton.addEventListener('click',()=>options.inspect?.());
    domAppend(tools,inspectButton);
    const report=elt(doc,'section','sky-route-diagnostic');
    report.hidden=true;
    domAppend(card,intro,healthy,foot,tools,inspectHelp,report,layout);
    domPrepend(panel,card);
    let arrivalButton=null,arrivalIsAvailable=false;
    let statusKey='';
    let lastEntryKey='';

    function drawHealth(state){
      inspectButton.disabled=Boolean(state.busy||state.routeProblem);
      arrivalIsAvailable=Boolean(!state.busy&&state.examinedPlanIsCurrent);
      if(arrivalButton)arrivalButton.disabled=!arrivalIsAvailable;
      const summary=review(state);
      const key=JSON.stringify(summary);
      if(key===statusKey)return;
      statusKey=key;
      const rows=summary.health.map(row=>{
        const item=elt(doc,'div','sky-diagnostic-item');
        item.dataset.tone=row.tone;
        const term=elt(doc,'dt','',row.title);
        const result=elt(doc,'dd','');
        domAppend(result,
          elt(doc,'strong','sky-diagnostic-value',row.value),
          elt(doc,'span','sky-kicker',row.explanation)
        );
        domAppend(item,term,result);
        return item;
      });
      domReset(healthy,...rows);
      foot.textContent=summary.next;
    }

    function drawHistory(){
      const entries=trace.recent();
      const key=JSON.stringify(entries);
      if(key===lastEntryKey)return;
      lastEntryKey=key;
      empty.hidden=entries.length>0;
      domReset(history,...entries.map(e=>{
        const item=elt(doc,'li','sky-diagnostic-entry');
        item.dataset.phase=e.phase;
        const name=elt(doc,'span','',channelTitle[e.channel]);
        const label=elt(doc,'strong','',phases[e.phase]);
        const detail=e.detail?elt(doc,'span','sky-kicker',baseEntries[e.detail]):null;
        let when='—';
        const date=new Date(e.at);
        if(Number.isFinite(date.getTime()))when=date.toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit',second:'2-digit'});
        const time=elt(doc,'time','sky-kicker',when);
        if(when!=='—')time.dateTime=date.toISOString();
        domAppend(item,name,label,time);
        if(detail)domAppend(item,detail);
        return item;
      }));
    }

    function routeResult(detail){
      domReset(report);
      arrivalButton=null;
      report.hidden=!detail;
      if(!detail)return;
      const title=elt(doc,'h3','','Последняя проверка маршрута');
      const code=elt(doc,'p','sky-kicker',
        (routeStages[detail.stage]||'Обмен маршрутом')+(detail.code?' · '+detail.code:'')+
        (detail.avionicsReadbacks>1?' · ответов авионики: '+detail.avionicsReadbacks:''));
      const oldPlugin=detail.code==='PLUGIN_RESULT_UNDETAILED'
        ?elt(doc,'p','sky-kicker','Этот плагин сообщил итог без данных маршрута. Обнови плагин, чтобы увидеть аэропорт прилёта в ответе MSFS.')
        :null;
      const readbacks=elt(doc,'dl','sky-diagnostic-checks');
      function row(label,data,terminal){ 
        const column=elt(doc,'div','sky-diagnostic-item');
        const text=data?((data.departure||'—')+' → '+(data.destination||'—')+
          (data.arrivalRunway?' · ВПП '+data.arrivalRunway:'')+
          (data.arrival?' · схема '+data.arrival:'')+(data.approach?' · заход '+data.approach:'')+
          (Number.isInteger(data.legs)?' · промежуточных точек: '+data.legs:'')):'Ответ не получен';
        const value=elt(doc,'dd','',text);
        if(data&&Object.prototype.hasOwnProperty.call(lastPointLabels,terminal))
          domAppend(value,elt(doc,'span','sky-kicker','Последняя промежуточная точка: '+lastPointLabels[terminal]+'.'));
        domAppend(column,elt(doc,'dt','',label),value);
        domAppend(readbacks,column);
      }
      row('SkyRoute',detail.expected);
      row('Планшет MSFS',detail.tablet,detail.tabletTerminal);
      row('Авионика',detail.avionics,detail.avionicsTerminal);
      domAppend(report,title,code);
      if(oldPlugin)domAppend(report,oldPlugin);
      else domAppend(report,readbacks);
      const issues=(detail.mismatches||[]).map(key=>routeFields[key]).filter(Boolean);
      if(issues.length){
        domAppend(report,elt(doc,'p','sky-kicker','Не совпали: '+issues.join(', ')+'.'+
          (detail.firstDifferentLeg?' Первая отличающаяся точка: №'+detail.firstDifferentLeg+'.':'')));
      }
      const evidence=arrivalEvidence(detail);
      if(evidence){
        const note=elt(doc,'div','sky-diagnostic-item sky-arrival-evidence');
        note.dataset.tone=evidence.tone;
        domAppend(note,elt(doc,'strong','sky-diagnostic-value',evidence.title),elt(doc,'p','sky-kicker',evidence.next));
        domAppend(report,note);
        if(typeof options.revealArrival==='function'){
          const actions=elt(doc,'div','sky-actions sky-report-actions');
          arrivalButton=elt(doc,'button','','Показать участок до '+detail.expected.destination+' на карте SkyRoute');
          arrivalButton.type='button';
          arrivalButton.disabled=!arrivalIsAvailable;
          arrivalButton.addEventListener('click',()=>options.revealArrival(detail.expected.destination));
          domAppend(actions,arrivalButton);
          domAppend(report,actions);
        }
      }
    }

    function start(channel){
      const token=trace.begin(channel);
      drawHistory();
      return token;
    }

    function finish(token,phase,detail){
      trace.finish(token,phase,detail);
      drawHistory();
    }

    function mark(channel,phase,detail){
      trace.append(channel,phase,detail);
      drawHistory();
    }

    drawHistory();
    return {render:drawHealth,start,finish,mark,routeResult};
  }

  const api={mount,journal,review,transferOutcome,arrivalEvidence};
  root.SkyDiagnostics=api;
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(globalThis);
