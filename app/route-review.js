(function(root){
  'use strict';
  // Use core DOM operations also available in simulator webviews.
  function domAppend(parent,...nodes){for(const node of nodes)parent.appendChild(node);}
  function domPrepend(parent,...nodes){const first=parent.firstChild;for(const node of nodes)parent.insertBefore(node,first);}
  function domReset(parent,...nodes){while(parent.firstChild)parent.removeChild(parent.firstChild);for(const node of nodes)parent.appendChild(node);}
  function label(plan,node,index){
    if(node.code)return node.code;
    const i=plan.via.indexOf(node);
    return root.SkyWaypointEdit?.nameFor(node)||'WP'+String((i<0?index:i)+1).padStart(2,'0');
  }
  function summarize(R,plan){
    const points=[plan.from,...plan.via,plan.to].filter(Boolean);
    let distance=0;
    const legs=points.map((point,index)=>{
      const id=label(plan,point,index);
      if(!index){
        return {
          index,id,point,
          fromId:null,
          legDistance:0,
          trueCourse:null,
          cumulative:0
        };
      }
      const previous=points[index-1];
      const legDistance=R.distance(previous,point);
      const deg=R.bearing(previous,point);
      distance+=legDistance;
      return {
        index,id,point,
        fromId:label(plan,previous,index-1),
        legDistance,
        trueCourse:legDistance>=0.05?Math.round(deg)%360:null,
        cumulative:distance
      };
    });
    let issue='',code='';
    if(!plan.from||!plan.to){
      issue='Выбери аэропорты вылета и прилёта.';
      code='missing';
    }else{
      try{R.validate(plan);}
      catch(error){
        issue=error.message;
        code='invalid';
      }
    }
    const warnings=[];
    if(!code&&legs.some(item=>item.legDistance>1300)){
      warnings.push('Есть длинный отрезок: проверь, хватит ли топлива выбранному самолёту.');
    }
    if(!code&&plan.via.some(p=>Math.abs(p.lat)>78)){
      warnings.push('Высокие широты: масштабы и углы на плоской карте искажены.');
    }
    if(!code&&plan.rules==='IFR'){
      warnings.push('Это маршрут по точкам: полосы, SID, STAR и заходы не подбираются.');
    }
    return {
      legs,distance,issue,code,warnings,
      from:plan.from?.code||'—',
      to:plan.to?.code||'—',
      rules:plan.rules,
      altitude:plan.alt
    };
  }
  function timeFor(nm,groundSpeed){
    if(!Number.isFinite(groundSpeed)||groundSpeed<=0||!Number.isFinite(nm)||nm<0)return null;
    return Math.max(0,Math.round(nm/groundSpeed*60));
  }
  function duration(minutes){
    if(!Number.isFinite(minutes))return '—';
    const h=Math.floor(minutes/60);
    const m=Math.round(minutes%60);
    return h?h+' ч '+String(m).padStart(2,'0')+' м':m+' мин';
  }
  function coordinate(value,latitude){
    const side=latitude?(value<0?'S':'N'):(value<0?'W':'E');
    return side+Math.abs(value).toFixed(4)+'°';
  }
  function el(doc,tag,klass,value){
    const node=doc.createElement(tag);
    if(klass)node.className=klass;
    if(value!==undefined)node.textContent=value;
    return node;
  }
  function field(doc,label){
    const row=el(doc,'div','sky-route-field');
    const key=el(doc,'dt','',label);
    const value=el(doc,'dd','');
    domAppend(row,key,value);
    return {row,value};
  }
  function mount(panel,detailsHost,options={}){
    const doc=panel.ownerDocument;
    const checkpoint=el(doc,'section','sky-route-check');
    const title=el(doc,'div','sky-route-check-head');
    const status=el(doc,'strong');
    const airports=el(doc,'span','sky-route-airports');
    domAppend(title,status,airports);
    const help=el(doc,'p','sky-kicker');
    const amount=el(doc,'p','sky-route-amount');
    const warning=el(doc,'ul','sky-route-warnings');
    domAppend(checkpoint,title,help,amount,warning);
    domPrepend(panel,checkpoint);

    const inspector=el(doc,'section','sky-leg-inspector');
    const banner=el(doc,'div','sky-leg-inspector-title');
    const headline=el(doc,'strong');
    const jump=el(doc,'button','', 'На карте');
    jump.type='button';
    jump.disabled=true;
    domAppend(banner,headline,jump);
    const cells=el(doc,'dl','sky-leg-fields');
    const coordinates=field(doc,'Координаты');
    const length=field(doc,'Отрезок');
    const course=field(doc,'Ист. курс');
    const elapsed=field(doc,'Время от старта');
    domAppend(cells,coordinates.row,length.row,course.row,elapsed.row);
    domAppend(inspector,banner,cells);
    inspector.hidden=true;
    domAppend(detailsHost,inspector);

    let data;
    let selected=-1;
    let gs;
    let signature='',measure=null;
    function distanceText(nm){return number(measure?measure.distance(nm):nm)+' '+(measure?.distanceUnit||'NM');}
    const number=(n,d=1)=>n.toLocaleString('ru-RU',{maximumFractionDigits:d});
    function renderSummary(summary){
      const fingerprint=JSON.stringify({
        from:summary.from,to:summary.to,code:summary.code,issue:summary.issue,
        rules:summary.rules,alt:summary.altitude,distance:summary.distance,count:summary.legs.length,
        warnings:summary.warnings,unit:measure?.distanceUnit
      });
      if(signature===fingerprint)return;
      signature=fingerprint;
      checkpoint.dataset.tone=summary.code==='invalid'?'warn':summary.code?'muted':'good';
      status.textContent=summary.code==='invalid'?'Нужна правка':summary.code?'Черновик':'План готов';
      airports.textContent=summary.from+' → '+summary.to;
      help.textContent=summary.issue||(summary.rules+' · '+number(measure?measure.altitude(summary.altitude):summary.altitude,0)+' '+(measure?.altitudeUnit||'ft'));
      amount.textContent=summary.legs.length?distanceText(summary.distance)+' · '+summary.legs.length+' тчк.':'Пока нет точек';
      domReset(warning,...summary.warnings.map(value=>el(doc,'li','sky-kicker',value)));
      warning.hidden=summary.warnings.length===0;
    }
    function renderInspector(){
      const leg=data?.legs[selected];
      inspector.hidden=!leg;
      jump.disabled=!leg;
      if(!leg)return;
      headline.textContent=leg.fromId?leg.fromId+' → '+leg.id:leg.id+' · вылет';
      coordinates.value.textContent=coordinate(leg.point.lat,true)+' '+coordinate(leg.point.lon,false);
      length.value.textContent=leg.fromId?distanceText(leg.legDistance):'—';
      course.value.textContent=leg.trueCourse===null?'—':String(leg.trueCourse).padStart(3,'0')+'°';
      elapsed.value.textContent=duration(timeFor(leg.cumulative,gs));
    }
    function render(summary,speed,units){
      data=summary;measure=units||null;
      gs=speed;
      if(!data.legs[selected])selected=-1;
      renderSummary(data);
      renderInspector();
    }
    function select(index){
      if(!data?.legs[index])return false;
      selected=index;
      renderInspector();
      return true;
    }
    function reveal(){
      const leg=data?.legs[selected];
      if(leg)options.onReveal?.(leg.point);
    }
    jump.addEventListener('click',reveal);
    return {
      render,
      select,
      current:()=>selected,
      clear(){
        selected=-1;
        renderInspector();
      },
      dispose(){
        jump.removeEventListener('click',reveal);
      }
    };
  }

  const api={summarize,timeFor,duration,mount};
  root.SkyRouteReview=api;
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(globalThis);
