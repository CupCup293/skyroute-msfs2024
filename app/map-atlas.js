(function(root){
  'use strict';
  const C={dark:{water:'#12222c',ground:'#17242b',runway:'#a9c1cd',outline:'#08141a',text:'#d9e7ef',grid:'#2e4653',paper:'#17252d'},
    black:{water:'#101010',ground:'#1e1e1e',runway:'#c7c7c7',outline:'#0a0a0a',text:'#dddddd',grid:'#3a3a3a',paper:'#181818'},
    light:{water:'#c9dfeb',ground:'#f7f4e8',runway:'#537181',outline:'#ffffff',text:'#17313e',grid:'#d8e1e4',paper:'#f4f8fa'}};
  const wrap=value=>((value+180)%360+360)%360-180;
  const finitePoint=(lat,lon)=>Number.isFinite(lat)&&Number.isFinite(lon)&&Math.abs(lat)<=90&&Math.abs(lon)<=180;
  function tiles(view,w,h){
    const scale=w*view.zoom/360;
    if(!Number.isFinite(scale)||scale<=0||h<=0)return [];
    const size=360*scale,left=w/2-(180+view.lon)*scale,top=h/2+(view.lat-90)*scale;
    return [-1,0,1].map(n=>({x:left+n*size,y:top,w:size,h:180*scale})).filter(t=>t.x<w&&t.x+t.w>0&&t.y<h&&t.y+t.h>0);
  }
  function terrain(host,schedule){
    let image=null,ready=false,failed=false,requested=false;
    function load(){
      const src=host.SkyTerrainData&&host.SkyTerrainData.src;
      if(requested||typeof host.Image!=='function'||typeof src!=='string'||!src.startsWith('data:image/jpeg;base64,'))return;
      requested=true;
      image=new host.Image();
      image.onload=()=>{ready=image.naturalWidth>0&&image.naturalHeight>0;failed=!ready;if(ready)schedule();};
      image.onerror=()=>{failed=true;};
      image.src=src;
    }
    return {
      draw(ctx,view,w,h,{theme='dark'}={}){
        load();
        if(!ready||failed)return false;
        const positions=tiles(view,w,h);
        if(!positions.length)return false;
        ctx.save();
        try{
          const palette=C[theme]||C.dark;
          ctx.fillStyle=palette.water;ctx.fillRect(0,0,w,h);
          ctx.globalAlpha=theme==='light'?.83:.44;
          for(const tile of positions){
            // Trim to the visible image rect so extreme zoom never hands an
            // enormous destination bitmap to the simulator's canvas backend.
            const x=Math.max(0,tile.x),y=Math.max(0,tile.y);
            const dw=Math.min(w,tile.x+tile.w)-x,dh=Math.min(h,tile.y+tile.h)-y;
            if(dw<=0||dh<=0)continue;
            const sx=image.naturalWidth/tile.w,sy=image.naturalHeight/tile.h;
            ctx.drawImage(image,(x-tile.x)*sx,(y-tile.y)*sy,dw*sx,dh*sy,x,y,dw,dh);
          }
          return true;
        }catch(_){failed=true;return false;}
        finally{ctx.restore();}
      }
    };
  }
  function diagramGeometry(airport,runways,w,h){
    if(!finitePoint(airport&&airport.lat,airport&&airport.lon)||w<45||h<45)return null;
    const cos=Math.max(.08,Math.cos(airport.lat*Math.PI/180));
    const local=(lat,lon)=>[wrap(lon-airport.lon)*cos*111320,(airport.lat-lat)*111320];
    const valid=(Array.isArray(runways)?runways:[]).filter(r=>Array.isArray(r)&&
      finitePoint(r[0],r[1])&&finitePoint(r[2],r[3])&&(r[0]!==r[2]||r[1]!==r[3]));
    const lines=valid.map(r=>({a:local(r[0],r[1]),b:local(r[2],r[3]),first:r[4],last:r[5],width:r[6]}));
    if(!lines.length)return null;
    const points=lines.reduce((all,r)=>all.concat([r.a,r.b]),[]);
    const loX=Math.min(...points.map(p=>p[0])),hiX=Math.max(...points.map(p=>p[0]));
    const loY=Math.min(...points.map(p=>p[1])),hiY=Math.max(...points.map(p=>p[1]));
    const midX=(loX+hiX)/2,midY=(loY+hiY)/2;
    const scale=Math.min((w-34)/Math.max(500,hiX-loX),(h-38)/Math.max(500,hiY-loY));
    const screen=([x,y])=>[w/2+(x-midX)*scale,h/2+(y-midY)*scale];
    return {scale,lines:lines.map(({a,b,first,last,width})=>({
      a:screen(a),b:screen(b),
      first:typeof first==='string'?first.slice(0,4):'',
      last:typeof last==='string'?last.slice(0,4):'',
      width:Math.max(4,Math.min(12,(Number.isFinite(width)?width:0)*scale))
    }))};
  }
  function airportDiagram(canvas,{airport,runways,theme='dark'}={}){
    const result={count:0,drawn:false};
    if(!canvas)return result;
    const g=canvas.getBoundingClientRect&&canvas.getBoundingClientRect();
    const w=Math.round(g&&g.width||0),h=Math.round(g&&g.height||0);
    if(w<45||h<45)return result;
    const dpr=Math.max(1,Math.min(2,root.devicePixelRatio||1));
    canvas.width=w*dpr;canvas.height=h*dpr;
    const ctx=canvas.getContext&&canvas.getContext('2d');
    if(!ctx)return result;
    const palette=C[theme]||C.dark;
    ctx.setTransform(canvas.width/w,0,0,canvas.height/h,0,0);
    ctx.fillStyle=palette.paper;ctx.fillRect(0,0,w,h);
    ctx.lineWidth=1;ctx.strokeStyle=palette.grid;ctx.beginPath();
    for(let x=14;x<w;x+=16){ctx.moveTo(x,0);ctx.lineTo(x,h);}
    for(let y=14;y<h;y+=16){ctx.moveTo(0,y);ctx.lineTo(w,y);}
    ctx.stroke();
    const data=diagramGeometry(airport,runways,w,h);
    if(!data)return result;
    result.count=data.lines.length;
    ctx.lineCap='butt';
    ctx.font='600 10px sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';
    for(const line of data.lines){
      const [ax,ay]=line.a,[bx,by]=line.b;
      ctx.beginPath();ctx.moveTo(ax,ay);ctx.lineTo(bx,by);
      ctx.strokeStyle=palette.outline;ctx.lineWidth=line.width+4;ctx.stroke();
      ctx.strokeStyle=palette.runway;ctx.lineWidth=line.width;ctx.stroke();
      if(Math.hypot(ax-bx,ay-by)>30){
        ctx.strokeStyle=palette.outline;ctx.lineWidth=1;
        ctx.setLineDash([4,3]);ctx.stroke();ctx.setLineDash([]);
      }
    }
    ctx.lineJoin='round';
    const used=[];
    function label(value,x,y){
      if(!value)return;
      x=Math.max(13,Math.min(w-13,x));y=Math.max(9,Math.min(h-9,y));
      if(used.some(p=>Math.abs(p[0]-x)<18&&Math.abs(p[1]-y)<11))return;
      used.push([x,y]);
      ctx.strokeStyle=palette.paper;ctx.lineWidth=3;ctx.strokeText(value,x,y);
      ctx.fillStyle=palette.text;ctx.fillText(value,x,y);
    }
    label('N',w-13,11);
    for(const line of data.lines){
      const [ax,ay]=line.a,[bx,by]=line.b,d=Math.hypot(ax-bx,ay-by)||1;
      const dx=(bx-ax)*9/d,dy=(by-ay)*9/d;
      label(line.first,ax-dx,ay-dy);label(line.last,bx+dx,by+dy);
    }
    result.drawn=true;return result;
  }
  const api={terrain,tiles,airportDiagram,diagramGeometry};
  root.SkyAtlas=api;
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(globalThis);
