(function (root) {
  'use strict';
  const radians = n => n * Math.PI / 180;
  const degrees = n => n * 180 / Math.PI;
  const wrapLon = n => n >= -180 && n < 180 ? n : ((n + 180) % 360 + 360) % 360 - 180;
  const clamp = (n, low, high) => Math.min(high, Math.max(low, n));
  const MAX_WAYPOINTS = 60;
  const airportCode = /^[A-Z0-9]{3,8}$/;
  function location(p) {
    return p && Number.isFinite(p.lat) && Number.isFinite(p.lon) &&
      Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180;
  }
  function arrivalRunway(value){
    const match=/^(0?[1-9]|[12][0-9]|3[0-6])([LRC])?$/.exec(typeof value==='string'?value.trim().toUpperCase():'');
    return match?String(Number(match[1])).padStart(2,'0')+(match[2]||''):'';
  }
  function approachSelection(value){
    const type=typeof value?.type==='string'?value.type.trim().toUpperCase():'';
    const runway=arrivalRunway(value?.runway),suffix=typeof value?.suffix==='string'?value.suffix.trim().toUpperCase():'';
    if(!/^[A-Z0-9][A-Z0-9 /.-]{0,15}$/.test(type)||!runway||!/^[A-Z0-9]{0,5}$/.test(suffix))return null;
    return {type,runway,suffix};
  }
  function approachKey(value){
    const a=approachSelection(value);
    return a?[a.type,a.runway,a.suffix].join('|'):'';
  }
  function approachOptions(values){
    const result=[];
    if(!Array.isArray(values)||values.length>128)return result;
    const seen=new Set();
    for(const entry of values){
      const selection=approachSelection(entry),key=approachKey(selection);
      if(!key||seen.has(key))continue;
      seen.add(key);
      result.push(selection);
    }
    return result.sort((a,b)=>a.runway.localeCompare(b.runway)||a.type.localeCompare(b.type)||a.suffix.localeCompare(b.suffix));
  }
  function validate(plan) {
    if (!plan || !location(plan.from) || !airportCode.test(plan.from.code || '') ||
        !location(plan.to) || !airportCode.test(plan.to.code || ''))
      throw Error('Выбери аэропорты вылета и прилёта.');
    if (!Array.isArray(plan.via) || plan.via.length > MAX_WAYPOINTS || !plan.via.every(location))
      throw Error('Слишком много точек или неверные координаты.');
    if(plan.alternate&&(!location(plan.alternate)||!airportCode.test(plan.alternate.code||'')||
      plan.alternate.code===plan.to.code))
      throw Error('Проверь запасной аэродром: он должен отличаться от прилёта.');
    if (plan.from.code === plan.to.code && !plan.via.length)
      throw Error('Для возврата в тот же аэропорт нужна промежуточная точка.');
    if (!Number.isInteger(plan.alt) || plan.alt < 100 || plan.alt > 60000 ||
        !['VFR', 'IFR'].includes(plan.rules))
      throw Error('Проверь правила полёта и высоту: от 100 до 60 000 футов.');
    const nodes = [plan.from, ...plan.via, plan.to];
    for (let i = 1; i < nodes.length; i++) {
      if (distance(nodes[i - 1], nodes[i]) < 0.05)
        throw Error('Две соседние точки совпадают или слишком близки.');
    }
    if(plan.arrivalRunway&&!arrivalRunway(plan.arrivalRunway))throw Error('Неверное обозначение ВПП прилёта.');
    if(plan.arrivalApproach){
      const choice=approachSelection(plan.arrivalApproach);
      if(!choice||plan.rules!=='IFR'||(plan.arrivalRunway&&arrivalRunway(plan.arrivalRunway)!==choice.runway))
        throw Error('Выбери опубликованный заход, совместимый с ВПП прилёта и IFR.');
    }
    return plan;
  }
  function distance(a, b) {
    const la = radians(a.lat), lb = radians(b.lat);
    const x = Math.sin((lb - la) / 2) ** 2 +
      Math.cos(la) * Math.cos(lb) * Math.sin(radians(wrapLon(b.lon - a.lon)) / 2) ** 2;
    return 3440.065 * 2 * Math.asin(Math.sqrt(clamp(x, 0, 1)));
  }
  function bearing(a, b) {
    const la = radians(a.lat), lb = radians(b.lat), d = radians(wrapLon(b.lon - a.lon));
    return (degrees(Math.atan2(Math.sin(d) * Math.cos(lb),
      Math.cos(la) * Math.sin(lb) - Math.sin(la) * Math.cos(lb) * Math.cos(d))) + 360) % 360;
  }
  function greatCircle(a, b, stepNm = 35, maxSegments = 1024) {
    const leg = distance(a, b);
    const n = clamp(Math.ceil(leg / (stepNm > 0 ? stepNm : 35)),1,maxSegments);
    const az = radians(bearing(a, b)), lat = radians(a.lat), lon = radians(a.lon);
    const result = [a];
    for (let i = 1; i < n; i++) {
      const d = leg / 3440.065 * i / n;
      const y = Math.asin(clamp(Math.sin(lat) * Math.cos(d) +
        Math.cos(lat) * Math.sin(d) * Math.cos(az), -1, 1));
      const x = lon + Math.atan2(Math.sin(az) * Math.sin(d) * Math.cos(lat),
        Math.cos(d) - Math.sin(lat) * Math.sin(y));
      result.push({lat: degrees(y), lon: wrapLon(degrees(x))});
    }
    return [...result, b];
  }
  const parseAirport = ([code, iata, name, lat, lon, priority]) =>
    ({code, iata, name, lat, lon, priority});
  function findAirports(airports, query, max = 8) {
    const q = String(query || '').trim().toUpperCase();
    if (!q) return [];
    return airports.map(a => ({a, score: a.code === q ? 5 : a.iata === q ? 4 :
      a.code.startsWith(q) || (a.iata && a.iata.startsWith(q)) ? 3 :
      a.name.toUpperCase().startsWith(q) ? 2 : a.name.toUpperCase().includes(q) ? 1 : 0}))
      .filter(x => x.score).sort((a,b) => b.score - a.score || b.a.priority - a.a.priority ||
        a.a.code.localeCompare(b.a.code)).slice(0, max).map(x => x.a);
  }
  const icao = (type = '', ident = '') => ({__Type:'JS_ICAO', type, region:'', airport:'', ident});
  const runway = value => {
    const code=arrivalRunway(value);
    return {__Type:'JS_RunwayIdentifier',number:code.slice(0,2),designator:code.slice(2)};
  };
  const pattern = () => ({__Type:'JS_VfrPatternProcedure', type:'', altitude:0, distance:0, isLeftTraffic:false});
  function toSimRoute(plan) {
    validate(plan);
    return {
      __Type:'JS_FlightPlanRoute', isVfr:plan.rules === 'VFR',
      departureAirport:icao('A', plan.from.code), destinationAirport:icao('A', plan.to.code),
      departureRunway:runway(), destinationRunway:runway(plan.arrivalRunway),
      departure:'', departureTransition:'', arrival:'', arrivalTransition:'',
      approach:{__Type:'JS_ApproachIdentifier', type:'', runway:runway(), suffix:''},
      approachTransition:'', departureVfrPattern:pattern(), approachVfrPattern:pattern(),
      cruiseAltitude:{__Type:'JS_FlightAltitude', altitude:plan.alt, isFlightLevel:false},
      enroute: plan.via.map(p => ({
        __Type:'JS_EnrouteLeg', fixIcao:icao(), via:'', hasLatLon:true, lat:p.lat, lon:p.lon,
        hasPointBearingDistance:false, referenceIcao:icao(), bearing:0, distance:0, isPpos:false,
        altitude:null, name:''
      }))
    };
  }
  const DRAFT_KEY = 'skyroute.route.v1';
  const DEFAULT_VIEW = {lat:51, lon:16, zoom:1.75};
  const DEFAULT_ALT = 6500;
  const validAltitude = value => Number.isInteger(value) && value >= 100 && value <= 60000;
  function normalizeView(view,maxZoom) {
    return location(view) && Number.isFinite(view.zoom) ?
      {lat:clamp(view.lat,-88,88), lon:wrapLon(view.lon), zoom:clamp(view.zoom,1,maxZoom)} : {...DEFAULT_VIEW};
  }
  function waypointName(point){
    const value=point?.name;
    return root.SkyWaypointEdit?.validName(value)?{name:value}:{};
  }
  function cleanPoints(points) {
    return Array.isArray(points) ? points.slice(0,MAX_WAYPOINTS).filter(location)
      .map(point => ({lat:point.lat,lon:wrapLon(point.lon),...waypointName(point)})) : [];
  }
  function cleanCode(code) { return typeof code === 'string' && airportCode.test(code) ? code : null; }
  function readDraft(storage, airportByCode, maxZoom=720) {
    let saved;
    try { saved = JSON.parse(storage?.getItem(DRAFT_KEY) || 'null'); } catch (_) {}
    if (saved?.version !== 1) saved = {};
    const alternate=airportByCode.get(cleanCode(saved.alternate));
    return {
      plan:{
        from:airportByCode.get(cleanCode(saved.from)) || null,
        to:airportByCode.get(cleanCode(saved.to)) || null,
        ...(alternate?{alternate}:{}),
        ...(cleanCode(saved.to)&&arrivalRunway(saved.arrivalRunway)?{arrivalRunway:arrivalRunway(saved.arrivalRunway)}:{}),
        via:cleanPoints(saved.via),
        alt:validAltitude(saved.alt) ? saved.alt : DEFAULT_ALT,
        rules:saved.rules === 'IFR' ? 'IFR' : 'VFR'
      },
      view:normalizeView(saved.view,maxZoom)
    };
  }
  function writeDraft(storage, plan, view, lastAltitude = DEFAULT_ALT, maxZoom=720) {
    try {
      if (!storage) return false;
      storage.setItem(DRAFT_KEY, JSON.stringify({
        version:1, from:cleanCode(plan.from?.code), to:cleanCode(plan.to?.code),
        ...(plan.alternate?{alternate:cleanCode(plan.alternate.code)}:{}),
        ...(arrivalRunway(plan.arrivalRunway)?{arrivalRunway:arrivalRunway(plan.arrivalRunway)}:{}),
        via:cleanPoints(plan.via), alt:validAltitude(plan.alt) ? plan.alt :
          validAltitude(lastAltitude) ? lastAltitude : DEFAULT_ALT,
        rules:plan.rules === 'IFR' ? 'IFR' : 'VFR', view:normalizeView(view,maxZoom)
      }));
      return true;
    } catch (_) { return false; }
  }
  function reverse(plan) {
    const reverse={...plan,from:plan.to,to:plan.from,via:plan.via.slice().reverse()};
    delete reverse.arrivalRunway;delete reverse.arrivalApproach;return reverse;
  }
  function parseCoordinate(value, limit) {
    const raw = String(value).trim();
    if (!/^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)$/.test(raw)) return NaN;
    const number = Number(raw.replace(',','.'));
    return Math.abs(number) <= limit ? number : NaN;
  }
  function placeWaypoint(plan, index, input) {
    const lat = parseCoordinate(input.lat,90), lon = parseCoordinate(input.lon,180);
    if (!Number.isFinite(lat) || !Number.isFinite(lon))
      throw Error('Координаты: широта от −90 до 90, долгота от −180 до 180.');
    const via=plan.via.slice();
    const adding = index === via.length;
    if (!Number.isInteger(index) || index < 0 || index > via.length)
      throw Error('Этой точки больше нет.');
    if (adding && via.length >= MAX_WAYPOINTS) throw Error('Не больше 60 промежуточных точек.');
    const point={lat,lon:wrapLon(lon)};
    const before=index ? via[index-1] : plan.from;
    const after=via[index+1] || plan.to;
    if ([before,after].some(p=>p && distance(p,point)<0.05))
      throw Error('Точка слишком близко к соседней.');
    via[index]=point;
    return via;
  }
  function insertWaypoint(plan,index,input){
    if(plan.via.length>=MAX_WAYPOINTS)throw Error('Не больше 60 промежуточных точек.');
    if(!Number.isInteger(index)||index<0||index>plan.via.length)throw Error('Участок больше не существует.');
    const via=plan.via.slice();
    via.splice(index,0,null);
    return placeWaypoint({...plan,via},index,input);
  }
  function planHistory(initial,limit=40){
    function copy(plan){
      const snapshot={from:plan.from||null,to:plan.to||null,
        via:plan.via.map(point=>({lat:point.lat,lon:point.lon,...waypointName(point)})),alt:plan.alt,rules:plan.rules};
      if(plan.alternate)snapshot.alternate=plan.alternate;
      if(arrivalRunway(plan.arrivalRunway))snapshot.arrivalRunway=arrivalRunway(plan.arrivalRunway);
      if(approachSelection(plan.arrivalApproach))snapshot.arrivalApproach=approachSelection(plan.arrivalApproach);
      return snapshot;
    }
    function equal(a,b){
      return a.from?.code===b.from?.code&&a.to?.code===b.to?.code&&a.alternate?.code===b.alternate?.code&&
        a.alt===b.alt&&a.rules===b.rules&&a.arrivalRunway===b.arrivalRunway&&
        approachKey(a.arrivalApproach)===approachKey(b.arrivalApproach)&&a.via.length===b.via.length&&
        a.via.every((p,i)=>p.lat===b.via[i].lat&&p.lon===b.via[i].lon&&p.name===b.via[i].name);
    }
    const back=[],forward=[];
    let current=copy(initial);
    return {
      canUndo:()=>Boolean(back.length),canRedo:()=>Boolean(forward.length),
      push(plan){
        const next=copy(plan);
        if(equal(current,next))return false;
        back.push(current);
        if(back.length>limit)back.shift();
        current=next;forward.length=0;return true;
      },
      undo(){
        if(!back.length)return null;
        forward.push(current);current=back.pop();return copy(current);
      },
      redo(){
        if(!forward.length)return null;
        back.push(current);current=forward.pop();return copy(current);
      }
    };
  }
  function dms(value, positive, negative) {
    const units=Math.round(Math.abs(value)*360000);
    const degrees=Math.floor(units/360000);
    const minutes=Math.floor((units%360000)/6000);
    const seconds=((units%6000)/100).toFixed(2).padStart(5,'0');
    return (value<0?negative:positive)+degrees+'° '+String(minutes).padStart(2,'0')+"' "+seconds+'"';
  }
  function toEfbPln(plan) {
    validate(plan);
    const title=plan.from.code+' - '+plan.to.code;
    const waypoints=plan.via.map((p,i)=>{
      const id='WP'+String(i+1).padStart(3,'0');
      const coords=dms(p.lat,'N','S')+', '+dms(p.lon,'E','W');
      return ['    <ATCWaypoint id="'+id+'">','      <ATCWaypointType>User</ATCWaypointType>',
        '      <WorldPosition>'+coords+'</WorldPosition>',
        '      <ICAO><ICAOIdent>'+id+'</ICAOIdent></ICAO>','    </ATCWaypoint>'];
    }).reduce((all, nodes) => all.concat(nodes), []);
    const ending=runway(plan.arrivalRunway);
    const arrival=ending.number?[
      '    <ArrivalDetails>',
      '      <RunwayNumberFP>'+Number(ending.number)+'</RunwayNumberFP>',
      ...(ending.designator?['      <RunwayDesignatorFP>'+({L:'LEFT',R:'RIGHT',C:'CENTER'}[ending.designator])+'</RunwayDesignatorFP>']:[]),
      '    </ArrivalDetails>'
    ]:[];
    return ['<?xml version="1.0" encoding="UTF-8"?>','<SimBase.Document>','  <FlightPlan.FlightPlan>',
      '    <DepartureID>'+plan.from.code+'</DepartureID>','    <DestinationID>'+plan.to.code+'</DestinationID>',
      '    <Title>'+title+'</Title>','    <Descr>SkyRoute: '+title+'</Descr>','    <FPType>'+plan.rules+'</FPType>',
      '    <CruisingAlt>'+plan.alt+'</CruisingAlt>','    <AppVersion><AppVersionMajor>12</AppVersionMajor></AppVersion>',
      ...arrival,...waypoints,'  </FlightPlan.FlightPlan>','</SimBase.Document>',''].join('\r\n');
  }
  function canvasBuffer(w,h,ratio) {
    const budget = 8500000;
    const dpr = Math.min(3,Number.isFinite(ratio) && ratio > 0 ? ratio : 1,
      Math.sqrt(budget / Math.max(1,w*h)));
    return {
      width:Math.max(1,Math.floor(w*dpr)), height:Math.max(1,Math.floor(h*dpr))
    };
  }
  function wheelZoom(delta, mode, pageHeight) {
    const pixels=delta*(mode===1 ? 17 : mode===2 ? pageHeight : 1);
    return Number.isFinite(pixels) ? Math.exp(-clamp(pixels,-180,180)/465) : 1;
  }
  function approachZoom(current,target,elapsed) {
    const delta=Math.log(target/current);
    if (Math.abs(delta)<0.0015) return target;
    return current*Math.exp(delta*(-Math.expm1(-clamp(elapsed,1,80)/54)));
  }
  function centerForZoom(anchor,x,y,w,h,zoom) {
    const scale=w*zoom/360;
    return {lat:clamp(anchor.lat+(y-h/2)/scale,-88,88),lon:wrapLon(anchor.lon-(x-w/2)/scale)};
  }
  // Symmetric 3° planning envelope, heights in feet and distance in NM.
  function verticalProfile(nm, cruise, departure, arrival) {
    if (![nm,cruise,departure,arrival].every(Number.isFinite) || nm<=0) return null;
    const gradient=1852/0.3048*Math.tan(radians(3));
    const peak=Math.min(cruise,(gradient*nm+departure+arrival)/2);
    if (peak<Math.max(departure,arrival)) return null;
    const toc=(peak-departure)/gradient;
    const descent=(peak-arrival)/gradient;
    return {peak,toc,tod:Math.max(toc,nm-descent),descent,limited:peak<cruise};
  }
  function arrivalUTC(nm, knots, now=Date.now()) {
    if (![nm,knots,now].every(Number.isFinite)||knots<=0||nm<=0) return '—';
    const end=new Date(now+nm/knots*3600000);
    if (!Number.isFinite(end.getTime())) return '—';
    const days=Math.floor(end.getTime()/86400000)-Math.floor(now/86400000);
    return end.toISOString().slice(11,16)+' UTC'+(days?' (+'+days+' дн.)':'');
  }
  // Heading tangent in the map's equirectangular projection.
  function headingVector(lat,heading) {
    if (!Number.isFinite(heading)||!Number.isFinite(lat)) return null;
    const x=Math.sin(radians(heading))/Math.max(0.001,Math.cos(radians(lat)));
    const y=-Math.cos(radians(heading));
    const length=Math.hypot(x,y);
    return {x:x/length,y:y/length};
  }
  function metarWind(raw,code) {
    const report=raw.trim().toUpperCase().split(/\s+(?:TEMPO|BECMG|RMK|NOSIG|FM\d{4})\b/)[0];
    const station=/^(?:(?:METAR|SPECI)\s+)?(?:COR\s+)?([A-Z0-9]{4})\s+((?:0[1-9]|[12]\d|3[01])(?:[01]\d|2[0-3])[0-5]\d)Z\s+/.exec(report);
    if(!station||station[1]!==code)return null;
    const wind=/^(?:(?:AUTO|COR)\s+)*(VRB|\d{3})(\d{2,3})(?:G(\d{2,3}))?(KT|MPS|KMH)(?=\s|=|$)/.exec(report.slice(station[0].length));
    if(!wind)return null;
    const factor={KT:1,MPS:3600/1852,KMH:1000/1852}[wind[4]];
    const speed=Number(wind[2])*factor;
    const direction=wind[1]==='VRB'?null:Number(wind[1]);
    if(direction>360||(direction===0&&speed>0))return null;
    return {time:station[2]+'Z',direction,speed,gust:wind[3]?Number(wind[3])*factor:null,
      variable:direction===null||/\s\d{3}V\d{3}\b/.test(report)};
  }
  function runwayWinds(strips,wind) {
    if(!wind||wind.variable||!wind.speed)return [];
    const rows=[];
    for(const strip of strips){
      const a={lat:strip[0],lon:strip[1]},b={lat:strip[2],lon:strip[3]};
      if(!strip.slice(0,4).every(Number.isFinite)||distance(a,b)<0.001)continue;
      for(const [i,start,end] of [[0,a,b],[1,b,a]]){
        const id=arrivalRunway(strip[4+i]);
        if(!id||strip[14+i]===1)continue;
        const angle=radians(wind.direction-bearing(start,end));
        rows.push({id,head:wind.speed*Math.cos(angle),cross:wind.speed*Math.sin(angle)});
      }
    }
    return rows.sort((a,b)=>b.head-a.head);
  }
  // Project onto the nearest great-circle leg, then add all remaining legs.
  function remainingNm(points,fix){
    let best=Infinity,remaining=0,tail=0;
    for(let i=points.length-1;i>0;i--){
      const a=points[i-1],b=points[i],leg=distance(a,b);
      if(leg<0.001)continue;
      const arc=distance(a,fix)/3440.065;
      const delta=radians(bearing(a,fix)-bearing(a,b));
      const along=3440.065*Math.atan2(Math.sin(arc)*Math.cos(delta),Math.cos(arc));
      const offset=along<=0?distance(a,fix):along>=leg?distance(b,fix):
        3440.065*Math.abs(Math.asin(clamp(Math.sin(arc)*Math.sin(delta),-1,1)));
      if(offset<best){
        best=offset;
        remaining=tail+leg-clamp(along,0,leg)+offset;
      }
      tail+=leg;
    }
    return best<=5?remaining:null;
  }

  function landingAssistant(){
    let previous=null,phase=0,report=null;
    const gradient=Math.tan(radians(3));
    return function sample(fix,points,elevationM){
      if(!fix||typeof fix.onGround!=='boolean'){
        previous=null;
        return {report};
      }
      const last=previous;
      previous=fix;
      const target=points[points.length-1];
      const direct=distance(fix,target);
      if(fix.onGround){
        if(last&&!last.onGround&&last.aglM!==null&&last.aglM<35&&
           direct<5&&fix.timeMs-last.timeMs<=4500&&fix.timeMs>last.timeMs){
          const exact=Number.isFinite(fix.touchdownMps)&&fix.touchdownMps!==0&&
            fix.touchdownMps!==last.touchdownMps;
          const rate=exact?Math.abs(fix.touchdownMps):
            Number.isFinite(last.verticalMps)&&last.verticalMps<0?-last.verticalMps:null;
          report={rate,exact,grade:rate===null?'Нет замера':rate<1?'Мягкое':rate<2?'Умеренное':'Жёсткое'};
        }
        phase=0;
        return {report};
      }
      if(fix.aglM>60)report=null;
      const nm=remainingNm(points,fix);
      if(nm===null||!Number.isFinite(elevationM)||!Number.isFinite(fix.mslM)||
        !(fix.groundMps>10)||nm<0.15||fix.aglM===null||fix.aglM<20)return {report,nm};
      const height=fix.mslM-elevationM;
      if(height<=0)return {report,nm};
      const seconds=(nm*1852-height/gradient)/fix.groundMps;
      const slope=gradient*fix.groundMps;
      const required=height*fix.groundMps/(nm*1852);
      let alert='';
      const closing=last&&!last.onGround&&fix.timeMs>last.timeMs&&fix.timeMs-last.timeMs<5000&&
        remainingNm(points,last)>nm+0.001;
      if(seconds>180)phase=0;
      if(closing&&height>150&&fix.verticalMps!==null&&fix.verticalMps<1&&seconds<=60){
        if(seconds<=0&&phase<2){
          phase=2;
          alert=seconds< -30?'Расчётная точка TOD уже пройдена':'TOD · начало снижения';
        }else if(!phase&&seconds>0){
          phase=1;alert='До начала снижения менее минуты';
        }
      }
      return {report,nm,seconds,slope,required,alert,descending:phase===2};
    };
  }
  const api = {remainingNm,landingAssistant,metarWind,runwayWinds,verticalProfile, arrivalUTC, headingVector, validate, arrivalRunway, approachSelection, approachKey, approachOptions, distance, bearing, greatCircle, wrapLon, parseAirport, findAirports, toSimRoute,
    MAX_WAYPOINTS, DRAFT_KEY, readDraft, writeDraft, validAltitude, reverse, parseCoordinate, placeWaypoint, insertWaypoint, planHistory, toEfbPln, canvasBuffer, wheelZoom, approachZoom, centerForZoom};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.SkyRoute = api;
})(globalThis);
