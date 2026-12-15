(function(root){
  'use strict';
  function number(value){
    return typeof value==='number'||(typeof value==='string'&&value.trim())?Number(value):NaN;
  }
  function parse(data,airports,R){
    const lookup=item=>airports.get(String(item?.icao_code||'').trim().toUpperCase());
    const from=lookup(data?.origin),to=lookup(data?.destination);
    if(!from||!to)throw Error('Проверь ICAO вылета и прилёта в базе SkyRoute.');
    const general=data.general||{};
    const rules={I:'IFR',V:'VFR',IFR:'IFR',VFR:'VFR'}[general.flight_rules];
    if(!rules)throw Error('Нужны правила IFR или VFR в SimBrief.');
    const plan={from,to,via:[],alt:number(general.initial_altitude),rules};
    const fixes=data.navlog?.fix;
    if(!Array.isArray(fixes)||!fixes.length)throw Error('В OFP нет списка точек navlog.fix.');
    for(const fix of fixes){
      const id=String(fix?.ident||'').trim().toUpperCase();
      if(id==='TOC'||id==='TOD'||(fix?.type==='apt'&&(id===from.code||id===to.code)))continue;
      const point={lat:number(fix?.pos_lat),lon:number(fix?.pos_long)};
      if(!Number.isFinite(point.lat)||!Number.isFinite(point.lon)||Math.abs(point.lat)>90||Math.abs(point.lon)>180)
        throw Error('Некорректные координаты точки '+id.slice(0,12));
      const last=plan.via[plan.via.length-1]||from;
      if(R.distance(last,point)<0.05||R.distance(point,to)<0.05)continue;
      if(/^[A-Z0-9]{1,10}$/.test(id))point.name=id;
      plan.via.push(point);
    }
    const alt=Array.isArray(data.alternate)?data.alternate[0]:data.alternate;
    const alternate=lookup(alt);
    if(alternate&&alternate!==to)plan.alternate=alternate;
    R.validate(plan);
    const notes=[from.code+' → '+to.code+' · '+rules+' · '+plan.alt+' ft',
      'Промежуточных точек: '+plan.via.length];
    if(alt?.icao_code)notes.push(plan.alternate?'Запасной '+alternate.code:'Запасной не импортирован');
    const fuel=number(data.fuel?.plan_ramp);
    const units=String(data.params?.units||'').toLowerCase();
    if(Number.isFinite(fuel)&&fuel>0&&['kgs','lbs','kg','lb'].includes(units))
      notes.push('Топливо OFP: '+fuel+' '+units+' (справочно)');
    const elevations=[];
    for(const [airport,item] of [[from,data.origin],[to,data.destination]]){
      const ft=number(item.elevation);
      if(Number.isInteger(ft)&&ft>=-1500&&ft<=20000){
        elevations.push([airport.code,String(ft)]);
        notes.push(airport.code+' '+ft+' ft');
      }
    }
    return {plan,elevations,title:from.code+' → '+to.code,summary:notes.join(' · ')};
  }

  // One entry per observed takeoff and confirmed landing. Time is wall time.
  function recorder(storage,R){
    const key='skyroute.flights.v1';
    let rows=[],previous=null,flight=null,touch=null,volatile=false;
    try{
      const data=JSON.parse(storage.getItem(key)||'[]');
      if(Array.isArray(data))rows=data.filter(r=>r&&Number.isFinite(r.end)&&Math.abs(r.end)<8e15&&
        Number.isFinite(r.minutes)&&Number.isFinite(r.nm)&&typeof r.route==='string').slice(0,100);
    }catch{volatile=true;}
    function sample(fix,plan,report){
      if(fix==null)return; // Next timestamp determines whether the gap is recoverable.
      if(fix?.source!=='MSFS'||typeof fix.onGround!=='boolean'||!Number.isFinite(fix.timeMs)){
        previous=null;flight=null;touch=null;return;
      }
      const last=previous;
      previous=fix;
      if(!last||last.timeMs===fix.timeMs)return;
      const elapsed=fix.timeMs-last.timeMs;
      if(elapsed<0||elapsed>6500){flight=null;touch=null;return;}
      if(!flight&&last.onGround&&!fix.onGround){
        flight={start:fix.timeMs,route:(plan.from?.code||'—')+' → '+(plan.to?.code||'—'),nm:0};
      }
      if(!flight)return;
      const leg=R.distance(last,fix);
      if(!Number.isFinite(leg)||leg>elapsed/1000+0.2){flight=null;touch=null;return;}
      if(!fix.onGround){touch=null;flight.nm+=leg;return;}
      if(!last.onGround){
        flight.nm+=leg;
        touch={end:fix.timeMs,grade:report?.grade||'',rate:report?.rate??null,exact:!!report?.exact};
      }
      if(!touch||fix.timeMs-touch.end<8000)return;
      const seconds=(touch.end-flight.start)/1000;
      const row={...flight,...touch,minutes:Math.round(seconds/6)/10};
      flight=null;touch=null;
      if(seconds<30)return;
      rows=[row,...rows].slice(0,100);
      try{storage.setItem(key,JSON.stringify(rows));volatile=false;}catch{volatile=true;}
      return row;
    }
    return {sample,entries:()=>rows.slice(),temporary:()=>volatile};
  }
  const api={parse,recorder};
  if(typeof module!=='undefined')module.exports=api;
  root.SkyFlights=api;
})(globalThis);
