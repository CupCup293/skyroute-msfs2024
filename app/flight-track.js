(function(root){
  'use strict';
  const FT=3.280839895, KNOTS=3600/1852;
  function tracker(distance,{limit=2400}={}){
    let last=null, latest=null, elapsed=0, weighted=0, flown=0, section=0, recording=true;
    const points=[];
    const finite=Number.isFinite;
    function reset(){
      last=latest=null;elapsed=weighted=flown=section=0;points.length=0;
    }
    function feed(fix,ms){
      if(!fix||!finite(fix.lat)||!finite(fix.lon)||!finite(ms)){
        if(last)section++;
        last=latest=null;
        return;
      }
      latest=fix;
      if(!recording)return;
      if(fix.paused){if(last)section++;last=null;return;}
      if(last&&finite(last.fix.flightSec)&&finite(fix.flightSec)&&fix.flightSec+1<last.fix.flightSec){
        reset();latest=fix;
      }
      let step=0;
      if(last){
        const dt=(ms-last.ms)/1000;
        step=distance(last.fix,fix);
        if(dt<=0||dt>8||!finite(step)||step>Math.max(1,dt*0.42)){
          section++;step=0;
        }else if(step>0.0004){
          flown+=step;
          if(fix.aglM>7&&last.fix.aglM>7&&finite(fix.groundMps)&&finite(last.fix.groundMps)){
            elapsed+=dt;weighted+=dt*(fix.groundMps+last.fix.groundMps)/2;
          }
        }
      }
      last={fix,ms};
      const tail=points[points.length-1];
      if(!tail||tail.section!==section||flown-tail.nm>=.012||
         (finite(fix.mslM)&&finite(tail.mslM)&&Math.abs(fix.mslM-tail.mslM)>=8)||(!finite(tail.mslM)&&finite(fix.mslM))){
        points.push({lat:fix.lat,lon:fix.lon,nm:flown,section,mslM:fix.mslM,
          terrainM:finite(fix.mslM)&&finite(fix.aglM)?fix.mslM-Math.max(0,fix.aglM):null});
        if(points.length>limit)points.splice(0,Math.ceil(limit/8));
      }
    }
    function stats(){
      return {groundKt:finite(latest?.groundMps)?latest.groundMps*KNOTS:null,
        altitudeFt:finite(latest?.mslM)?latest.mslM*FT:null,averageKt:elapsed?weighted/elapsed*KNOTS:null,
        airborneSeconds:elapsed,distanceNm:flown};
    }
    function setRecording(active){
      if(Boolean(active)===recording)return;
      recording=Boolean(active);
      if(last)section++;
      last=null;
    }
    return {feed,stats,reset,setRecording,points:()=>points};
  }
  function profile(canvas,points,{light=false,measure}={}){
    const bounds=canvas.getBoundingClientRect(),w=bounds.width,h=bounds.height;
    if(w<50||h<50)return;
    const scale=Math.min(2,root.devicePixelRatio||1);
    const bw=Math.round(w*scale),bh=Math.round(h*scale);
    if(canvas.width!==bw)canvas.width=bw;
    if(canvas.height!==bh)canvas.height=bh;
    const ctx=canvas.getContext('2d');if(!ctx)return;
    ctx.setTransform(bw/w,0,0,bh/h,0,0);
    ctx.fillStyle=light?'#e7edf0':'#16232b';ctx.fillRect(0,0,w,h);
    const data=points.filter(p=>Number.isFinite(p.mslM)||Number.isFinite(p.terrainM));
    if(data.length<2)return;
    const x0=57,y0=15,x1=w-16,y1=h-23;
    let lo=Infinity,hi=-Infinity;
    for(const p of data){for(const z of [p.terrainM,p.mslM])if(Number.isFinite(z)){lo=Math.min(lo,z);hi=Math.max(hi,z);}}
    lo=Math.floor(lo/150)*150;hi=Math.max(lo+150,Math.ceil(hi/150)*150);
    const minNm=data[0].nm,maxNm=Math.max(minNm+.03,data[data.length-1].nm);
    const x=p=>x0+(p.nm-minNm)/(maxNm-minNm)*(x1-x0);
    const y=z=>y1-(z-lo)/(hi-lo)*(y1-y0);
    ctx.font='11px "Segoe UI", sans-serif';
    for(let i=0;i<4;i++){
      const level=lo+(hi-lo)*i/3, py=y(level);
      ctx.beginPath();ctx.moveTo(x0,py);ctx.lineTo(x1,py);
      ctx.strokeStyle=light?'#aabdc6':'#38525e';ctx.lineWidth=1;ctx.stroke();
      ctx.fillStyle=light?'#304e60':'#bacbd3';ctx.fillText(Math.round(measure?measure.altitude(level*FT):level*FT)+' '+(measure?.altitudeUnit||'ft'),4,py+4);
    }
    for(const [key,color,fill] of [['terrainM',light?'#816947':'#bda778',true],['mslM',light?'#145e78':'#95e4ef',false]]){
      let prior=null;ctx.beginPath();
      for(const p of data){
        if(!Number.isFinite(p[key])){prior=null;continue;}
        if(!prior||prior.section!==p.section)ctx.moveTo(x(p),y(p[key]));
        else ctx.lineTo(x(p),y(p[key]));
        prior=p;
      }
      ctx.strokeStyle=color;ctx.lineWidth=fill?2.5:2;ctx.stroke();
    }
    ctx.fillStyle=light?'#304e60':'#bacbd3';ctx.fillText((measure?measure.distance(minNm):minNm).toFixed(1)+' '+(measure?.distanceUnit||'NM'),x0,h-5);
    ctx.textAlign='right';ctx.fillText((measure?measure.distance(data[data.length-1].nm):data[data.length-1].nm).toFixed(1)+' '+(measure?.distanceUnit||'NM'),x1,h-5);ctx.textAlign='left';
  }
  const api={tracker,profile};
  root.SkyFlightTrack=api;
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(globalThis);
