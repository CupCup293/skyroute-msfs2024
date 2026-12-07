(function(root){
  'use strict';
  // Coordinate-derived labels are only display metadata. The route sent to the
  // simulator still carries its original high-precision latitude and longitude.
  const RAD=Math.PI/180,EPS=1e-10;
  const exactName=/^[NS](?:[0-8]\d[0-5]\d|9000) [EW](?:(?:0\d\d|1[0-7]\d)[0-5]\d|18000)(?:-[2-9]|-[1-5]\d|-[6-9]\d|-[1-9]\d{2})?$/;
  function validName(name){return typeof name==='string'&&exactName.test(name);}
  function location(p){
    return Boolean(p&&Number.isFinite(p.lat)&&Number.isFinite(p.lon)&&Math.abs(p.lat)<=90&&Math.abs(p.lon)<=180);
  }
  function coordLabel(point){
    if(!location(point))return 'Точка';
    const component=(degrees,positive,negative,width)=>{
      const minutes=Math.round(Math.abs(degrees)*60);
      return (degrees<0&&minutes>0?negative:positive)+String(Math.floor(minutes/60)).padStart(width,'0')+
        String(minutes%60).padStart(2,'0');
    };
    return component(point.lat,'N','S',2)+' '+component(point.lon,'E','W',3);
  }
  function nameFor(point){return validName(point?.name)?point.name:coordLabel(point);}
  function availableName(point,used){
    const base=coordLabel(point);
    let name=base;
    for(let i=2;used.has(name);i++)name=base+'-'+i;
    return name;
  }
  function normalizeNames(via){
    const reserved=new Set(via.map(p=>p?.name).filter(validName));
    const seen=new Set();
    return via.map(point=>{
      if(!location(point))return point;
      if(validName(point.name)&&!seen.has(point.name)){
        seen.add(point.name);
        return point;
      }
      const name=availableName(point,reserved);
      seen.add(name);
      reserved.add(name);
      return {...point,name};
    });
  }

  function vector({lat,lon}){
    const a=lat*RAD,b=lon*RAD,c=Math.cos(a);
    return [c*Math.cos(b),c*Math.sin(b),Math.sin(a)];
  }
  function cross(a,b){return [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];}
  function dot(a,b){return a[0]*b[0]+a[1]*b[1]+a[2]*b[2];}
  function norm(a){return Math.hypot(a[0],a[1],a[2]);}
  function angle(a,b){return Math.atan2(norm(cross(a,b)),dot(a,b));}

  // The perpendicular foot is on the minor great-circle arc only when its
  // oriented distance from the start falls between the two endpoints.
  // This is invariant to longitude wrapping and well behaved near the poles.
  function distanceToLeg(p,a,b){
    const axis=cross(a,b),len=norm(axis);
    const endpoint=Math.min(angle(p,a),angle(p,b));
    if(len<EPS)return endpoint;
    const n=axis.map(v=>v/len);
    const tangent=cross(n,a);
    const along=Math.atan2(dot(p,tangent),dot(p,a));
    const span=Math.atan2(len,dot(a,b));
    if(along<0||along>span)return endpoint;
    return Math.min(endpoint,Math.asin(Math.min(1,Math.abs(dot(p,n)))));
  }
  function nearestLeg(plan,point){
    if(!location(point)||!location(plan?.from)||!location(plan?.to)||!Array.isArray(plan.via))return null;
    const chain=[plan.from,...plan.via,plan.to];
    if(!chain.every(location))return null;
    const p=vector(point),sites=chain.map(vector);
    let bestDistance=Infinity,best=null;
    for(let i=0;i<sites.length-1;i++){
      const d=distanceToLeg(p,sites[i],sites[i+1]);
      // Keep the earlier leg on ties so results do not depend on rounding.
      if(d<bestDistance-EPS){bestDistance=d;best=i;}
    }
    return best;
  }
  function result(via,index){return {via,index,point:via[index]??null};}
  function insert(route,plan,input,{smart=true,index}={}){
    const via=normalizeNames(plan.via);
    if(index===undefined){
      const lat=route.parseCoordinate(input.lat,90),lon=route.parseCoordinate(input.lon,180);
      index=(smart?nearestLeg(plan,{lat,lon}):null)??via.length;
    }
    const next=route.insertWaypoint({...plan,via},index,input);
    next[index]={...next[index],name:availableName(next[index],new Set(via.map(p=>p.name)))};
    return result(next,index);
  }
  function requireIndex(via,index){
    if(!Number.isInteger(index)||index<0||index>=via.length)throw Error('Этой точки больше нет.');
  }
  function move(route,plan,index,input){
    const via=normalizeNames(plan.via);
    requireIndex(via,index);
    const next=route.placeWaypoint({...plan,via},index,input);
    next[index]={...next[index],name:via[index].name};
    return result(next,index);
  }
  function remove(plan,index){
    const via=normalizeNames(plan.via);
    requireIndex(via,index);
    via.splice(index,1);
    return result(via,index<via.length?index:via.length-1);
  }
  const api={validName,nameFor,normalizeNames,nearestLeg,insert,move,remove};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  root.SkyWaypointEdit=api;
})(globalThis);
