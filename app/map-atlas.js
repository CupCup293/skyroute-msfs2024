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
      draw(ctx,view,w,h,{theme='dark',brightness,color}={}){
        load();
        if(!ready||failed)return false;
        const positions=tiles(view,w,h);
        if(!positions.length)return false;
        ctx.save();
        try{
          const palette=C[theme]||C.dark;
          ctx.fillStyle=palette.water;ctx.fillRect(0,0,w,h);
          ctx.globalAlpha=Number.isFinite(brightness)?Math.max(.35,Math.min(1,brightness/100)):(theme==='light'?.83:.44);
          if(Number.isFinite(color)&&'filter' in ctx)ctx.filter='saturate('+color+'%) contrast(108%)';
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

  const METRES=111320;
  const surfaces={
    A:{dark:'#5b6065',light:'#7c838c'},C:{dark:'#878d93',light:'#adb4bc'},
    G:{dark:'#3a654b',light:'#83a16d'},D:{dark:'#746045',light:'#b99d71'},
    W:{dark:'#376677',light:'#83bfd1'},I:{dark:'#769aaf',light:'#c3dbe5'}
  };
  const n=(v,limit)=>Number.isFinite(v)&&v>0&&v<=limit?v:0;
  const ident=s=>typeof s==='string'&&/^[0-9]{1,2}[LRCWAB]?$/.test(s)?s:'';
  const heading=v=>Number.isFinite(v)&&v>=0&&v<360?v:null;
  function runwayGeometry(r){
    if(!Array.isArray(r)||!finitePoint(r[0],r[1])||!finitePoint(r[2],r[3]))return null;
    const [latA,lonA,latB,rawLonB]=r;
    const lonB=lonA+wrap(rawLonB-lonA);
    const cos=Math.max(.02,Math.cos((latA+latB)*Math.PI/360));
    const dx=(lonB-lonA)*cos*METRES,dy=(latB-latA)*METRES;
    const length=Math.hypot(dx,dy);
    if(length<.1)return null;
    const width=n(r[6],450);
    const dLat=dx/length*width/(2*METRES);
    const dLon=-dy/length*width/(2*METRES*cos);
    // Shape is defined by the reported surface ends, not by threshold marks
    // or a length value that could come from a different revision.
    const tipA=[latA,lonA],tipB=[latB,lonB];
    const corners=[[latA+dLat,lonA+dLon],[latB+dLat,lonB+dLon],
      [latB-dLat,lonB-dLon],[latA-dLat,lonA-dLon]];
    const publishedLength=n(r[8],20000),fromMSFS=r[16]===1;
    const measureLength=fromMSFS&&publishedLength?publishedLength:length;
    const displacementMaximum=fromMSFS?measureLength:Math.min(length,publishedLength||length);
    const takeA=n(r[9],displacementMaximum),takeB=n(r[10],displacementMaximum);
    const thresholdA=takeA+takeB<displacementMaximum?takeA/measureLength:0;
    const thresholdB=takeA+takeB<displacementMaximum?1-takeB/measureLength:1;
    const auxiliary=[];
    if(fromMSFS&&publishedLength&&r.length===21){
      const cross=t=>[
        [latA+(latB-latA)*t+dLat,lonA+(lonB-lonA)*t+dLon],
        [latA+(latB-latA)*t-dLat,lonA+(lonB-lonA)*t-dLon]
      ];
      function add(side,startMetres,endMetres,kind){
        if(endMetres<=startMetres)return;
        const origin=side<0?0:1;
        const t=origin+side*startMetres/publishedLength,u=origin+side*endMetres/publishedLength;
        const [a,b]=cross(t),[c,d]=cross(u);
        auxiliary.push({kind,corners:[a,c,d,b]});
      }
      const overrunA=n(r[17],5000),padA=n(r[18],5000),overrunB=n(r[19],5000),padB=n(r[20],5000);
      add(-1,0,overrunA,'overrun');add(-1,overrunA,overrunA+padA,'blastpad');
      add(1,0,overrunB,'overrun');add(1,overrunB,overrunB+padB,'blastpad');
    }
    return {tipA,tipB,corners,auxiliary,length,width,publishedLength,thresholdA,thresholdB,
      first:ident(r[4]),last:ident(r[5]),headA:heading(r[11]),headB:heading(r[12]),
      surface:typeof r[7]==='string'&&Object.prototype.hasOwnProperty.call(surfaces,r[7])?r[7]:'',
      lit:r[13]===1,closedA:r[14]===1,closedB:r[15]===1,fromMSFS};
  }
  function transformRunway(runway,project){
    return {...runway,a:project(runway.tipA),b:project(runway.tipB),corners:runway.corners.map(project),
      auxiliary:runway.auxiliary.map(item=>({...item,corners:item.corners.map(project)}))};
  }
  const along=(a,b,t)=>[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t];
  const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
  function polygon(ctx,points){
    ctx.beginPath();
    ctx.moveTo(points[0][0],points[0][1]);
    for(let i=1;i<points.length;i++)ctx.lineTo(points[i][0],points[i][1]);
    ctx.closePath();
  }
  function lineTo(ctx,a,b){
    ctx.beginPath();ctx.moveTo(a[0],a[1]);ctx.lineTo(b[0],b[1]);ctx.stroke();
  }
  function box(points){
    const x=points.map(p=>p[0]),y=points.map(p=>p[1]);
    return [Math.min(...x),Math.min(...y),Math.max(...x),Math.max(...y)];
  }
  function boundsPoints(runway){
    return [...runway.corners,...runway.auxiliary.flatMap(item=>item.corners)];
  }
  function drawAuxiliary(ctx,r,theme){
    if(!r.auxiliary.length)return;
    const light=theme==='light';
    ctx.save();
    try{
      ctx.lineWidth=.8;
      for(const {kind,corners} of r.auxiliary){
        const [inL,outL,outR,inR]=corners;
        const length=distance(inL,outL),width=distance(inL,inR);
        if(length<2||width<1.5)continue;
        polygon(ctx,corners);
        ctx.fillStyle=kind==='blastpad'?(light?'#a99d79':'#665c42'):(light?'#9ca1a5':'#474b50');
        ctx.fill();
        ctx.strokeStyle=light?'#5c5644':'#837758';
        ctx.stroke();
        if(kind!=='blastpad'||width<5||length<8)continue;
        ctx.strokeStyle=light?'#6a4907':'#ffc65a';
        const chevrons=Math.min(12,Math.max(1,Math.floor(length/10)));
        for(let i=0;i<chevrons;i++){
          const base=(i+.18)/chevrons,point=(i+.70)/chevrons;
          const left=along(inL,outL,base),right=along(inR,outR,base);
          const tip=along(along(inL,outL,point),along(inR,outR,point),.5);
          ctx.beginPath();ctx.moveTo(left[0],left[1]);ctx.lineTo(tip[0],tip[1]);ctx.lineTo(right[0],right[1]);ctx.stroke();
        }
      }
    }finally{ctx.restore();}
  }
  function drawSurface(ctx,r,theme,diagram=false){
    drawAuxiliary(ctx,r,theme);
    const [a,b]=[r.a,r.b],length=distance(a,b);
    if(length<2)return false;
    const palette=C[theme]||C.dark,light=theme==='light';
    const color=(surfaces[r.surface]?.[light?'light':'dark'])||(light?'#92999e':'#626c73');
    const ink=light?'#161c20':'#f1f3f5';
    const actualWidth=r.width?distance(r.corners[0],r.corners[3]):0;
    // At airport scale a properly surveyed width can still project to one
    // pixel. Give the diagram a minimum visible width without moving either
    // endpoint or changing the geographic geometry used by the map.
    const minVisible=diagram&&length>=35?Math.min(14,length*.12):!r.fromMSFS&&length>=35?5.5:0;
    const width=Math.max(actualWidth,minVisible);
    const normal=[(b[1]-a[1])/length*width/2,-(b[0]-a[0])/length*width/2];
    const side=(p,sign)=>[p[0]+normal[0]*sign,p[1]+normal[1]*sign];
    const corners=actualWidth>=width?r.corners:[side(a,1),side(b,1),side(b,-1),side(a,-1)];
    ctx.lineJoin='round';ctx.lineCap='butt';
    if(width<2.8){
      // Use a contrasting overview symbol when physically too narrow to show.
      // Its end positions are still exact and it never extends down the axis.
      if(!r.fromMSFS){ctx.strokeStyle=palette.outline;ctx.lineWidth=4.8;lineTo(ctx,a,b);}
      ctx.strokeStyle=palette.runway;ctx.lineWidth=r.fromMSFS?Math.max(.7,actualWidth):2.8;lineTo(ctx,a,b);
      return true;
    }
    polygon(ctx,corners);ctx.fillStyle=color;ctx.fill();
    ctx.strokeStyle=palette.outline;ctx.lineWidth=1.2;ctx.stroke();
    if(length<30||r.surface==='W'||r.surface==='I')return true;
    const [aL,bL,bR,aR]=corners;
    const threshold=(t,direction,closed)=>{
      const left=along(aL,bL,t),right=along(aR,bR,t);
      ctx.strokeStyle=ink;ctx.lineWidth=width>=12?1.5:1;
      if(closed){
        const ahead=Math.max(0,Math.min(1,t+direction*Math.min(.12,width/length)));
        ctx.strokeStyle=light?'#5c4300':'#ffce53';
        lineTo(ctx,left,along(aR,bR,ahead));lineTo(ctx,right,along(aL,bL,ahead));
        return;
      }
      lineTo(ctx,left,right);
      if(width<10||length<65)return;
      const dashLength=Math.min(9,length*.035),tx=(b[0]-a[0])/length*direction,ty=(b[1]-a[1])/length*direction;
      for(let i=1;i<6;i++){
        const s=along(left,right,i/6);
        lineTo(ctx,[s[0]+tx*2,s[1]+ty*2],[s[0]+tx*dashLength,s[1]+ty*dashLength]);
      }
    };
    if(r.thresholdA>0){
      polygon(ctx,[aL,along(aL,bL,r.thresholdA),along(aR,bR,r.thresholdA),aR]);
      ctx.fillStyle=light?'#22272d33':'#10121470';ctx.fill();
    }
    if(r.thresholdB<1){
      polygon(ctx,[along(aL,bL,r.thresholdB),bL,bR,along(aR,bR,r.thresholdB)]);
      ctx.fillStyle=light?'#22272d33':'#10121470';ctx.fill();
    }
    if(width>=4&&length>=40&&(r.surface==='A'||r.surface==='C')){
      const inset=Math.min(.09,10/length);
      ctx.setLineDash([6,5]);ctx.strokeStyle=ink;ctx.lineWidth=1;
      if(r.thresholdA+inset<r.thresholdB-inset)
        lineTo(ctx,along(a,b,r.thresholdA+inset),along(a,b,r.thresholdB-inset));
      ctx.setLineDash([]);
    }
    if(r.first&&r.thresholdA<.96)threshold(r.thresholdA===0?Math.min(.03,3/length):r.thresholdA,1,r.closedA);
    if(r.last&&r.thresholdB>.04)threshold(r.thresholdB===1?Math.max(.97,1-3/length):r.thresholdB,-1,r.closedB);
    return true;
  }
  function paintLabels(ctx,r,w,h,{theme,font,used,showHeading}){
    if(distance(r.a,r.b)<23)return;
    const palette=C[theme]||C.dark;
    ctx.font='600 10px '+font;ctx.textAlign='center';ctx.textBaseline='middle';
    function label(code,bearing,a,b){
      if(!code||a[0]<-4||a[0]>w+4||a[1]<-4||a[1]>h+4)return;
      const d=distance(a,b);
      const dx=(a[0]-b[0])/d,dy=(a[1]-b[1])/d;
      const text=showHeading&&bearing!==null?code+' · '+String(bearing).padStart(3,'0')+'°T':code;
      const textWidth=ctx.measureText(text).width+8;
      const shift=12+Math.abs(dx)*(textWidth/2);
      const x=Math.max(textWidth/2,Math.min(w-textWidth/2,a[0]+dx*shift));
      const y=Math.max(8,Math.min(h-8,a[1]+dy*shift));
      const bounds=[x-textWidth/2,y-7,x+textWidth/2,y+7];
      if(used.some(p=>bounds[0]<p[2]&&bounds[2]>p[0]&&bounds[1]<p[3]&&bounds[3]>p[1]))return;
      used.push(bounds);
      ctx.lineWidth=3.5;ctx.strokeStyle=palette.paper;ctx.strokeText(text,x,y);
      ctx.fillStyle=palette.text;ctx.fillText(text,x,y);
    }
    label(r.first,r.headA,r.a,r.b);label(r.last,r.headB,r.b,r.a);
  }
  function mapRunways(strip,view,w,h){
    const r=runwayGeometry(strip),scale=w*view.zoom/360;
    if(!r||!Number.isFinite(scale)||scale<=0||h<=0)return [];
    const nearest=wrap(r.tipA[1]-view.lon),offset=view.lon+nearest-r.tipA[1];
    const results=[];
    // Use the nearest world copy plus adjacent copies to handle dateline
    // wrap and both edges of an overview without stretching the surface.
    for(const copy of [-1,0,1]){
      const project=([lat,lon])=>[w/2+(lon+offset+copy*360-view.lon)*scale,h/2+(view.lat-lat)*scale];
      const draw=transformRunway(r,project);
      const [x0,y0,x1,y1]=box(boundsPoints(draw));
      if(x0<=w+28&&x1>=-28&&y0<=h+28&&y1>=-28)results.push(draw);
    }
    return results;
  }
  function drawMapRunway(ctx,strip,view,w,h,{theme='dark',font='sans-serif',used=[]}={}){
    const results=[];
    const drawings=mapRunways(strip,view,w,h);
    if(!drawings.length)return results;
    ctx.save();
    try{
      for(const draw of drawings){
        if(!drawSurface(ctx,draw,theme))continue;
        paintLabels(ctx,draw,w,h,{theme,font,used,showHeading:view.zoom>=800&&distance(draw.a,draw.b)>120});
        results.push({ax:draw.a[0],ay:draw.a[1],bx:draw.b[0],by:draw.b[1]});
      }
    }finally{ctx.restore();}
    return results;
  }
  function diagramGeometry(airport,runways,w,h,{zoom=1,panX=0,panY=0}={}){
    if(!finitePoint(airport&&airport.lat,airport&&airport.lon)||w<45||h<45)return null;
    const cos=Math.max(.02,Math.cos(airport.lat*Math.PI/180));
    const local=([lat,lon])=>[wrap(lon-airport.lon)*cos*METRES,(airport.lat-lat)*METRES];
    const lines=(Array.isArray(runways)?runways:[]).map(runwayGeometry).filter(Boolean);
    if(!lines.length)return null;
    const points=lines.reduce((all,r)=>all.concat(boundsPoints(r).map(local)),[]);
    const [loX,loY,hiX,hiY]=box(points);
    const midX=(loX+hiX)/2,midY=(loY+hiY)/2;
    const factor=Math.min(32,Math.max(1,Number.isFinite(zoom)?zoom:1));
    const scale=factor*Math.min((w-48)/Math.max(40,hiX-loX),(h-42)/Math.max(40,hiY-loY));
    if(scale<=0)return null;
    const screen=(p)=>{
      const [x,y]=local(p);
      return [w/2+panX+(x-midX)*scale,h/2+panY+(y-midY)*scale];
    };
    return {scale,lines:lines.map(r=>transformRunway(r,screen))};
  }
  function airportDiagram(canvas,{airport,runways,theme='dark',zoom=1,panX=0,panY=0,schematic=false}={}){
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
    const data=diagramGeometry(airport,runways,w,h,{zoom,panX,panY});
    if(!data)return result;
    const spacing=([10,20,50,100,200,500,1000,2000,5000].find(n=>n*data.scale>=35)||10000)*data.scale;
    if(spacing>=10){
      ctx.lineWidth=1;ctx.strokeStyle=palette.grid;ctx.beginPath();
      for(let x=((w/2+panX)%spacing+spacing)%spacing;x<w;x+=spacing){ctx.moveTo(x,0);ctx.lineTo(x,h);}
      for(let y=((h/2+panY)%spacing+spacing)%spacing;y<h;y+=spacing){ctx.moveTo(0,y);ctx.lineTo(w,y);}
      ctx.stroke();
    }
    result.count=data.lines.length;
    for(const runway of data.lines)result.drawn=drawSurface(ctx,runway,theme,schematic)||result.drawn;
    const used=[[w-24,2,w,24],[0,h-19,65,h]];
    for(const runway of data.lines){
      paintLabels(ctx,runway,w,h,{theme,font:'sans-serif',used,showHeading:w>=320});
    }
    ctx.lineWidth=1;ctx.strokeStyle=palette.text;ctx.fillStyle=palette.text;
    ctx.font='600 10px sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';
    ctx.fillText('N',w-13,8);
    lineTo(ctx,[w-13,14],[w-13,23]);
    const metres=[2000,1000,500,200,100,50,20,10,5,2,1].find(m=>m*data.scale<=54);
    const length=metres*data.scale;
    if(metres&&length>=12){
      lineTo(ctx,[7,h-8],[7+length,h-8]);
      lineTo(ctx,[7,h-11],[7,h-5]);lineTo(ctx,[7+length,h-11],[7+length,h-5]);
      ctx.fillText(metres+' м',7+length/2,h-15);
    }
    return result;
  }
  const api={terrain,tiles,airportDiagram,diagramGeometry,runwayGeometry,mapRunways,drawMapRunway};
  root.SkyAtlas=api;
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(globalThis);
