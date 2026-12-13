(function(root){
  'use strict';
  const KEY='skyroute.map-layers.v1';
  const defaults=Object.freeze({
    airports:'auto',
    airportNames:true,
    grid:true,
    borders:true,
    countryNames:true,
    runways:true
  });
  const modes=['auto','large','all','off'];
  function normalize(value){
    const layers={...defaults};
    if(modes.includes(value?.airports))layers.airports=value.airports;
    for(const k of ['airportNames','grid','borders','countryNames','runways']){
      if(typeof value?.[k]==='boolean')layers[k]=value[k];
    }
    return layers;
  }
  function load(storage){
    try{return normalize(JSON.parse(storage?.getItem(KEY)||'null'));}
    catch(_){return normalize();}
  }
  function save(storage,layers){
    try{storage?.setItem(KEY,JSON.stringify(normalize(layers)));}
    catch(_){}
  }
  function airportThreshold(layers,zoom){
    if(layers.airports==='off')return 4;
    if(layers.airports==='large')return 3;
    if(layers.airports==='all')return 1;
    return zoom<9?3:2;
  }
  function visibleCopies(w,scale,longitude){
    const origin=w/2-longitude*scale;
    return [-360,0,360].filter(offset=>{
      const center=origin+offset*scale;
      const edge=180*scale+2;
      return center+edge>=0&&center-edge<=w;
    });
  }
  function fitRoute(points,options){
    if(!points.length||options.w<=1||options.h<=1)return null;
    const r=options.route;
    const sampled=[points[0]];
    for(let i=1;i<points.length;i++){
      sampled.push(...r.greatCircle(points[i-1],points[i],120,100).slice(1));
    }
    const lons=sampled.map(p=>((p.lon%360)+360)%360).sort((a,b)=>a-b);
    let extent=360,start=lons[0],greatest=-1;
    for(let i=0;i<lons.length;i++){
      const end=i===lons.length-1?lons[0]+360:lons[i+1];
      const gap=end-lons[i];
      if(gap>greatest){greatest=gap;start=end;extent=360-gap;}
    }
    const lats=sampled.map(p=>p.lat);
    const low=Math.min(...lats),high=Math.max(...lats);
    const padding=options.w<500?45:64;
    const maxZoom=Number.isFinite(options.maxZoom)?Math.min(2880,options.maxZoom):28;
    const horizontal=Math.max(options.w*.62,options.w-padding*2);
    const vertical=Math.max(options.h*.58,options.h-padding*2);
    return {
      lon:r.wrapLon(start+extent/2),
      lat:Math.max(-88,Math.min(88,(low+high)/2)),
      zoom:Math.max(1,Math.min(maxZoom,360*horizontal/options.w/Math.max(.00001,extent),
        360*vertical/options.w/Math.max(.00001,high-low)))
    };
  }
  // Lay each track out continuously in longitude, then paint only world
  // copies that meet the viewport. A date-line crossing never cuts a leg.
  function wrappedTrack(points,view,w,h,wrap){
    if(!points.length||w<=0||h<=0||view.zoom<=0)return [];
    const scale=w*view.zoom/360;
    let lon=wrap(points[0].lon-view.lon);
    const line=points.map((point,index)=>{
      if(index)lon+=wrap(point.lon-points[index-1].lon);
      return [w/2+lon*scale,h/2+(view.lat-point.lat)*scale];
    });
    let min=Infinity,max=-Infinity;
    for(const [x] of line){min=Math.min(min,x);max=Math.max(max,x);}
    const period=360*scale;
    const copies=[];
    for(let n=Math.ceil((-2-max)/period);n<=Math.floor((w+2-min)/period);n++){
      copies.push(line.map(([x,y])=>[x+n*period,y]));
    }
    return copies;
  }
  function nearestLeg(tracks,view,hit,wrap,tolerance=14){
    let best=tolerance*tolerance, chosen=null;
    for(let i=0;i<tracks.length;i++){
      for(const line of wrappedTrack(tracks[i],view,hit.w,hit.h,wrap)){
        for(let j=1;j<line.length;j++){
          const [ax,ay]=line[j-1], [bx,by]=line[j];
          const dx=bx-ax,dy=by-ay,length=dx*dx+dy*dy;
          if(!length)continue;
          const t=Math.max(0,Math.min(1,((hit.x-ax)*dx+(hit.y-ay)*dy)/length));
          const ex=hit.x-(ax+t*dx), ey=hit.y-(ay+t*dy), distance=ex*ex+ey*ey;
          if(distance<best){best=distance;chosen={index:i,x:ax+t*dx,y:ay+t*dy};}
        }
      }
    }
    return chosen;
  }
  function rulerStats(from,to,route){
    if(!from||!to)return null;
    const nm=route.distance(from,to);
    return {nm,km:nm*1.852,bearing:nm<0.005?null:Math.round(route.bearing(from,to))%360};
  }
  function buildPath(parts,closed){
    if(typeof root.Path2D!=='function')return null;
    const path=new root.Path2D();
    for(const part of parts){
      if(part.length<2)continue;
      path.moveTo(part[0][0],part[0][1]);
      for(let i=1;i<part.length;i++)path.lineTo(part[i][0],part[i][1]);
      if(closed)path.closePath();
    }
    return path;
  }
  function replay(ctx,parts,project,offset,closed){
    ctx.beginPath();
    for(const part of parts){
      if(part.length<2)continue;
      ctx.moveTo(...project(part[0][0]+offset,part[0][1]));
      for(let i=1;i<part.length;i++)ctx.lineTo(...project(part[i][0]+offset,part[i][1]));
      if(closed)ctx.closePath();
    }
  }
  function background(land,geo={}){
    const shores=Array.isArray(land)?land:[];
    const borders=Array.isArray(geo?.lines)?geo.lines:[];
    let coastPath,borderPath;
    try{
      coastPath=buildPath(shores,true);
      borderPath=buildPath(borders,false);
    }catch(_){
      coastPath=null;borderPath=null;
    }
    function draw(ctx,view,w,h,layers){
      const s=w/360*view.zoom;
      const ox=w/2-view.lon*s,oy=h/2+view.lat*s;
      const copies=visibleCopies(w,s,view.lon);
      const project=(lon,lat)=>[ox+lon*s,oy-lat*s];
      function layer(parts,path,closed,fill,stroke,width,forget){
        for(const offset of copies){
          if(path){
            let success=false;
            ctx.save();
            try{
              ctx.translate(ox+offset*s,oy);
              ctx.scale(s,-s);
              ctx.lineJoin='round';
              ctx.lineCap='round';
              ctx.lineWidth=width/s;
              ctx.strokeStyle=stroke;
              if(fill){ctx.fillStyle=fill;ctx.fill(path,'evenodd');}
              ctx.stroke(path);
              success=true;
            }catch(_){
              path=null;forget();
            }finally{ctx.restore();}
            if(success)continue;
          }
          ctx.save();
          ctx.lineJoin='round';
          ctx.lineCap='round';
          ctx.lineWidth=width;
          ctx.strokeStyle=stroke;
          replay(ctx,parts,project,offset,closed);
          if(fill){ctx.fillStyle=fill;ctx.fill('evenodd');}
          ctx.stroke();
          ctx.restore();
        }
      }
      const light=layers.theme==='light',graphite=layers.theme==='graphite',black=layers.theme==='black';
      layer(shores,coastPath,true,layers.terrain?null:light?'#e7e8df':black?'#222222':graphite?'#2a2d2b':'#252b2e',light?'#879e9c':black?'#545454':graphite?'#535c56':'#495359',1,()=>{coastPath=null;});
      if(layers.borders&&view.zoom>=2.8&&borders.length)
        layer(borders,borderPath,false,null,light?'#7b8490a6':black?'#7a7a7aa6':'#708391a6',.85,()=>{borderPath=null;});
    }
    return {draw};
  }
  function terrainLabel(ctx,text,x,y,ink){
    ctx.save();
    ctx.strokeStyle='rgba(250,253,246,.90)';
    ctx.lineJoin='round';
    ctx.lineWidth=3;
    ctx.strokeText(text,x,y);
    ctx.fillStyle=ink;
    ctx.fillText(text,x,y);
    ctx.restore();
  }

  function borderLabels(ctx,entries,projection,used,collide,zoom,w,h,labelFont='"Segoe UI", Tahoma, sans-serif',theme='dark',relief=false){
    if(!Array.isArray(entries)||zoom<5||zoom>55)return;
    const minRank=zoom>=17?10:4;
    ctx.save();
    ctx.font='600 11px '+labelFont;
    ctx.fillStyle=theme==='light'?'#415c69':theme==='black'?'#a1a1a1':'#95a7b3';
    ctx.textAlign='center';
    ctx.textBaseline='middle';
    let count=0;
    for(const [text,lon,lat,rank] of entries){
      if(rank>minRank)continue;
      const label=text.toLocaleUpperCase('ru-RU');
      const [x,y]=projection(lat,lon);
      const width=ctx.measureText(label).width+14;
      const box={x:x-width/2,y:y-9,w:width,h:18};
      if(box.x<7||box.x+box.w>w-7||box.y<26||box.y+box.h>h-35||
         used.some(existing=>collide(box,existing)))continue;
      used.push(box);
      if(relief)terrainLabel(ctx,label,x,y,'#405560');
      else ctx.fillText(label,x,y);
      if(++count>=16)break;
    }
    ctx.restore();
  }

  function panel(host,{storage,settings,onChange,onOpen}){
    const details=host.querySelector('[data-map-layers]');
    const inputs=Array.from(details.querySelectorAll('[data-layer]'));
    const clear=details.querySelector('[data-layer-reset]');
    const count=details.querySelector('[data-layer-count]');
    const listeners=[];
    const doc=host.ownerDocument;
    function listen(target,name,handler,settings){
      target.addEventListener(name,handler,settings);
      listeners.push(()=>target.removeEventListener(name,handler,settings));
    }
    function show(){
      for(const input of inputs){
        const value=settings[input.dataset.layer];
        if(input.type==='checkbox')input.checked=value;
        else input.value=value;
      }
    }
    function publish(){
      Object.assign(settings,normalize(settings));
      save(storage,settings);
      show();
      onChange();
    }
    for(const input of inputs)listen(input,'change',()=>{
      settings[input.dataset.layer]=input.type==='checkbox'?input.checked:input.value;
      publish();
    });
    listen(clear,'click',()=>{
      Object.assign(settings,defaults);
      publish();
      details.querySelector('summary').focus();
    });
    listen(details,'toggle',()=>{
      if(details.open)onOpen?.();
    });
    listen(details,'keydown',event=>{
      if(event.key!=='Escape'||!details.open)return;
      event.stopPropagation();
      details.open=false;
      details.querySelector('summary').focus();
    });
    listen(doc,'pointerdown',event=>{
      if(details.open&&!details.contains(event.target))details.open=false;
    });
    show();
    return {
      markers(n){
        const message=settings.airports==='off'?'Аэродромы скрыты · маршрут виден':String(n)+' на карте';
        if(count.textContent!==message)count.textContent=message;
      },
      dispose(){listeners.forEach(remove=>remove());}
    };
  }
  const api={load,save,normalize,airportThreshold,visibleCopies,fitRoute,wrappedTrack,nearestLeg,rulerStats,background,terrainLabel,borderLabels,panel};
  root.SkyLayers=api;
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(globalThis);
