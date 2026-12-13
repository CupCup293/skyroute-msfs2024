(function(root){
  'use strict';
  const clamp=(n,min,max)=>Math.min(max,Math.max(min,n));
  function estimate(distance,from,to,cruise,up,down){
    if(![distance,from,to,cruise,up,down].every(Number.isFinite)||
        distance<=0||up<=0||down<=0||Math.max(from,to)>cruise)return null;
    const crossing=(to+down*distance-from)/(up+down);
    if(crossing<0||crossing>distance)return null;
    const peak=Math.min(cruise,from+up*crossing);
    const top=(peak-from)/up,descent=distance-(peak-to)/down;
    return {peak,top,descent,at:x=>Math.min(peak,from+up*x,to+down*(distance-x))};
  }
  function elevation(source,code,runway){
    const data=source?.[code];
    if(!data)return null;
    if(runway&&Number.isFinite(data[runway]))return data[runway];
    const values=Object.values(data).filter(Number.isFinite);
    return values.length?Math.round(values.reduce((sum,n)=>sum+n,0)/values.length):null;
  }
  function verticalScale(model,left,right){
    if(!model)return ()=>16;
    const floor=Math.min(model.at(left),model.at(right));
    const high=model.at(clamp(model.top,left,right));
    const range=Math.max(25,high-floor);
    return x=>16+72*(high-model.at(x))/range;
  }
  function arrivalSpan(info){
    const length=info.legs.at(-1)?.legDistance||0;
    return Math.min(info.distance,Math.max(.15,length*1.35));
  }
  // The aircraft stays centred. Keep the destination and runway endpoints
  // inside the usable rectangle even on a short, north/south final leg.
  function followZoom(fix,destination,strips,w,h,settings,route,limit){
    if(!fix||!destination||!settings.arrivalZoom||w<100||h<100||
       route.distance(fix,destination)>settings.arrivalRange)return null;
    let dx=.01,dy=.01;
    function include(lat,lon){
      if(!Number.isFinite(lat)||!Number.isFinite(lon))return;
      dx=Math.max(dx,Math.abs(route.wrapLon(lon-fix.lon)));
      dy=Math.max(dy,Math.abs(lat-fix.lat));
    }
    include(destination.lat,destination.lon);
    for(const strip of strips){include(strip[0],strip[1]);include(strip[2],strip[3]);}
    return clamp(Math.min(360*.37/dx,360*.32*h/w/dy),1,limit);
  }
  function mount(el,{on,cleanups,settings,plan,atlas,showArrival}){
    const q=s=>el.querySelector(s);
    const diagram=q('.sky-airport-diagram');
    const card=q('[data-airport-card]');
    diagram.tabIndex=0;
    diagram.insertAdjacentHTML('beforebegin',
      '<div class="arr-controls" data-runway-tools hidden><select aria-label="ВПП для просмотра"></select>'+
      '<button data-diagram="out" aria-label="Отдалить схему ВПП">−</button>'+
      '<button data-diagram="reset" title="Вся схема" aria-label="Вся схема ВПП"></button>'+
      '<button data-diagram="in" aria-label="Приблизить схему ВПП">+</button></div>');
    const tools=q('[data-runway-tools]'),picker=tools.querySelector('select');
    const zoomLabel=q('[data-diagram=reset]');
    diagram.insertAdjacentHTML('afterend','<p data-runway-detail class="sky-kicker" hidden></p>');
    const detail=q('[data-runway-detail]');
    let airport=null,strips=[],theme='',signature='',drag;
    const camera={zoom:1,panX:0,panY:0};
    const reset=()=>Object.assign(camera,{zoom:1,panX:0,panY:0});
    const number=n=>n.toLocaleString('ru-RU',{maximumFractionDigits:2});
    const runwayName=r=>[r[4],r[5]].filter(Boolean).join(' / ');
    function draw(){
      if(!airport||!strips.length||card.hidden)return;
      const selected=strips[Number(picker.value)];
      const list=selected?[selected]:strips;
      const rect=diagram.getBoundingClientRect();
      camera.panX=clamp(camera.panX,-rect.width*(camera.zoom-1)/2,rect.width*(camera.zoom-1)/2);
      camera.panY=clamp(camera.panY,-rect.height*(camera.zoom-1)/2,rect.height*(camera.zoom-1)/2);
      atlas.airportDiagram(diagram,{airport,theme,runways:list,schematic:true,...camera});
      diagram.dataset.zoom=String(camera.zoom);
      zoomLabel.textContent=number(camera.zoom)+'×';
      q('[data-diagram=out]').disabled=camera.zoom<=1;
      q('[data-diagram=in]').disabled=camera.zoom>=32;
      const strip=selected||(list.length===1?list[0]:null);
      const geometry=strip&&atlas.runwayGeometry(strip);
      const surface={A:'Асфальт',C:'Бетон',G:'Трава',D:'Грунт',W:'Вода',I:'Лёд'};
      const info=geometry?[surface[geometry.surface],geometry.lit?'Освещение':'',
        Number.isFinite(geometry.headA)?'Ист. курс '+geometry.headA+'°':'',
        geometry.thresholdA>0||geometry.thresholdB<1?'Смещённый порог':''].filter(Boolean):[];
      detail.textContent=[...info,'Ширина на схеме условная'].join(' · ');
      diagram.title='Колесо меняет масштаб, перетаскивание двигает схему. Двойной щелчок для сброса.';
    }
    function updateDiagram(a,runways,skin){
      airport=a;strips=runways;theme=skin;
      tools.hidden=detail.hidden=!strips.length;
      const arrival=a.code===plan.to?.code?plan.arrivalRunway:null;
      const key=JSON.stringify([a.code,runways,arrival,settings().runwayDetail]);
      if(key!==signature){
        signature=key;reset();
        picker.replaceChildren(new Option('Все ВПП','-1'));
        strips.forEach((s,i)=>picker.add(new Option(runwayName(s)||'Полоса '+(i+1),String(i))));
        const index=arrival&&settings().runwayDetail?strips.findIndex(s=>[s[4],s[5]].some(id=>
          String(id||'').replace(/^(\d)(?=[LRC]?$)/,'0$1')===arrival)):-1;
        picker.value=String(index);
      }
      draw();
    }
    function scale(factor,ax=0,ay=0){
      const old=camera.zoom;
      camera.zoom=clamp(old*factor,1,32);
      camera.panX=ax+(camera.panX-ax)*camera.zoom/old;
      camera.panY=ay+(camera.panY-ay)*camera.zoom/old;
      draw();
    }
    on(picker,'change',()=>{reset();draw();});
    on(zoomLabel,'click',()=>{reset();draw();});
    on(q('[data-diagram=in]'),'click',()=>scale(2));
    on(q('[data-diagram=out]'),'click',()=>scale(.5));
    on(diagram,'dblclick',()=>{reset();draw();});
    on(diagram,'wheel',e=>{
      if(!e.deltaY||e.ctrlKey)return;
      e.preventDefault();
      const b=diagram.getBoundingClientRect();
      scale(e.deltaY<0?1.35:1/1.35,e.clientX-b.left-b.width/2,e.clientY-b.top-b.height/2);
    },{passive:false});
    on(diagram,'pointerdown',e=>{
      if(e.button!==0||camera.zoom===1)return;
      diagram.setPointerCapture(e.pointerId);
      drag={x:e.clientX-camera.panX,y:e.clientY-camera.panY,id:e.pointerId};
    });
    on(diagram,'pointermove',e=>{
      if(drag?.id!==e.pointerId)return;
      camera.panX=e.clientX-drag.x;camera.panY=e.clientY-drag.y;draw();
    });
    on(diagram,'lostpointercapture',()=>{drag=null;});
    on(diagram,'keydown',e=>{
      if(['+','=','-','Home','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key)){
        e.preventDefault();
        if(e.key==='Home')reset();
        else if(e.key==='+'||e.key==='=')return scale(2);
        else if(e.key==='-')return scale(.5);
        else{
          camera.panX+=(e.key==='ArrowRight'?-24:e.key==='ArrowLeft'?24:0);
          camera.panY+=(e.key==='ArrowDown'?-24:e.key==='ArrowUp'?24:0);
        }
        draw();
      }
    });
    const resize=new ResizeObserver(draw);resize.observe(diagram);cleanups.push(()=>resize.disconnect());
    q('.sky-toolbar').insertAdjacentHTML('beforeend',
      '<button class="arr-focus" hidden title="Приблизить ВПП прилёта" aria-label="Приблизить ВПП прилёта"></button>');
    const arrival=q('.arr-focus');
    on(arrival,'click',showArrival);

    const chart=q('[data-profile-chart]'),track=q('[data-profile-track]');
    const note=q('[data-profile-note]');
    chart.insertAdjacentHTML('afterbegin','<div class="arr-controls" data-profile-controls>'+
      '<span data-peak></span><button data-range="out" aria-label="Отдалить профиль">−</button>'+
      '<button data-range="in" aria-label="Приблизить профиль">+</button>'+
      '<button data-range="last">Прилёт</button><button data-range="all">Весь путь</button></div>');
    chart.insertAdjacentHTML('beforeend','<input type="range" min="0" max="1000" step="1" value="1000" aria-label="Положение профиля" data-profile-pan hidden>');
    const pan=q('[data-profile-pan]');
    let info,units,model,span=0,offset=0,routeKey='';
    function drawProfile(){
      if(chart.hidden||!info?.distance)return;
      const total=info.distance;
      span=clamp(span,Math.min(.1,total),total);
      offset=clamp(offset,0,total-span);
      const left=offset,right=offset+span;
      const fraction=d=>(d-left)/span;
      const dist=d=>number(units.distance(d))+' '+units.distanceUnit;
      const alt=h=>Math.round(units.altitude(h)).toLocaleString('ru-RU')+' '+units.altitudeUnit;
      const y=verticalScale(model,left,right);
      const line=[left,model?.top,model?.descent,right].filter(d=>Number.isFinite(d)&&d>=left&&d<=right)
        .map(d=>[fraction(d)*1000,y(d)]);
      const path='M'+line.map(p=>p.join(',')).join(' L');
      let svg=track.querySelector('svg');
      if(!svg){
        track.insertAdjacentHTML('afterbegin','<svg aria-hidden="true" viewBox="0 0 1000 100" preserveAspectRatio="none">'+
          '<path class="arr-fill"/><path class="arr-line" vector-effect="non-scaling-stroke"/></svg>');
        svg=track.querySelector('svg');
      }
      svg.querySelector('.arr-line').setAttribute('d',path);
      svg.querySelector('.arr-fill').setAttribute('d',path+' L1000,99 L0,99 Z');
      const buttons=track.querySelectorAll('button');
      const used=[];
      // Labels are optional when space is tight. Keep every marker reachable.
      const order=[info.legs.length-1,0,...info.legs.slice(1,-1).map(l=>l.index)];
      for(const index of order){
        const marker=buttons[index],leg=info.legs[index];
        const f=fraction(leg.cumulative);
        marker.hidden=f<-.00001||f>1.00001;
        if(marker.hidden)continue;
        marker.style.left=clamp(f,0,1)*100+'%';
        marker.style.top=y(leg.cumulative)+'%';
        const label=leg.id;
        const w=Math.min(120,label.length*7+6);
        const x=track.clientWidth*f;
        const a=clamp(x-w/2,0,Math.max(0,track.clientWidth-w));
        marker.dataset.label=used.some(([lo,hi])=>lo<a+w&&hi>a)?'':label;
        if(marker.dataset.label)used.push([a,a+w]);
        marker.dataset.align=f<.15?'left':f>.85?'right':'center';
        marker.title=leg.id+' · '+dist(leg.cumulative)+(model?' · ≈'+alt(model.at(leg.cumulative)):'');
      }
      const caption=x=>dist(x)+(model?' · ≈'+alt(model.at(x)):'');
      q('[data-profile-start]').textContent=caption(left);
      q('[data-profile-end]').textContent=caption(right);
      q('[data-peak]').textContent=(model?'Пик ≈ ':'План ')+alt(model?.peak??info.altitude);
      q('[data-range=out]').disabled=span>=total;
      q('[data-range=in]').disabled=span<=.10001;
      pan.hidden=span>=total;
      pan.value=span>=total?1000:Math.round(1000*offset/(total-span));
      pan.setAttribute('aria-valuetext',dist(left)+' — '+dist(right));
      chart.dataset.range=String(span);
    }
    function setRange(width,anchor=1){
      const center=offset+span*anchor;
      span=clamp(width,Math.min(.1,info.distance),info.distance);
      offset=center-span*anchor;
      drawProfile();
    }
    on(q('[data-range=out]'),'click',()=>setRange(span*2));
    on(q('[data-range=in]'),'click',()=>setRange(span*.5));
    on(q('[data-range=all]'),'click',()=>setRange(info.distance));
    on(q('[data-range=last]'),'click',()=>{
      span=Math.min(arrivalSpan(info),model?Math.max(.5,(info.distance-model.descent)*1.25):info.distance);
      offset=info.distance-span;drawProfile();
    });
    on(pan,'input',()=>{offset=(info.distance-span)*pan.valueAsNumber/1000;drawProfile();});
    on(track,'wheel',e=>{
      if(!e.deltaY||e.ctrlKey||chart.hidden)return;
      e.preventDefault();
      const bounds=track.getBoundingClientRect();
      setRange(span*(e.deltaY<0?.75:4/3),clamp((e.clientX-bounds.left)/bounds.width,0,1));
    },{passive:false});
    const profileSize=new ResizeObserver(drawProfile);
    profileSize.observe(track);cleanups.push(()=>profileSize.disconnect());
    function updateProfile(summary,measure){
      arrival.hidden=!plan.to;
      arrival.textContent=plan.to?'↘ '+plan.to.code+(plan.arrivalRunway?' · '+plan.arrivalRunway:''):'';
      if(chart.hidden){routeKey='';return;}
      info=summary;units=measure;
      const pref=settings();
      const from=elevation(root.SkyRunwayElevations,info.from);
      const to=elevation(root.SkyRunwayElevations,info.to,plan.arrivalRunway);
      model=estimate(info.distance,from,to,info.altitude,pref.climbGradient,pref.descentGradient);
      const key=[info.from,info.to,info.distance,arrivalSpan(info),pref.profileZoom].join('/');
      if(key!==routeKey){
        routeKey=key;
        span=pref.profileZoom&&info.legs.length>2&&arrivalSpan(info)<info.distance*.16?arrivalSpan(info):info.distance;
        offset=info.distance-span;
      }
      note.textContent=model?
        'Оценка по отметкам ВПП OurAirports и заданным градиентам. Без рельефа и ограничений процедур.':
        from===null||to===null?'Только плановая высота. Нет отметок ВПП для '+[from===null?info.from:'',to===null?info.to:''].filter(Boolean).join(', ')+'.':
        'Только плановая высота. Проверь высоту и градиенты для этого расстояния.';
      if(model&&model.peak<info.altitude-1)note.textContent='Крейсерская высота недостижима при этих градиентах. '+note.textContent;
      drawProfile();
    }
    return {updateDiagram,updateProfile};
  }
  const api={mount,verticalScale,estimate,elevation,arrivalSpan,followZoom};
  root.SkyArrivalView=api;
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(globalThis);
