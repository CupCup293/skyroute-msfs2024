(function(root){
  'use strict';
  function network(data,airport,R){
    const elements=data?.elements;
    if(!Array.isArray(elements)||elements.length>50000||data.remark)throw Error('Нужен полный Overpass JSON до 50 000 объектов.');
    const nodes=new Map(),edges=[],stops=[],runways=[],paths=[],gates=[];
    const metres=(a,b)=>R.distance(a,b)*1852;
    const label=t=>String(t.ref||t.name||'').trim().slice(0,32);
    let links=0;
    for(const item of elements){
      if(!Number.isSafeInteger(item?.id))continue;
      const t=item.tags||{};
      if(item.type==='node'&&Number.isFinite(item.lat)&&Number.isFinite(item.lon)&&
        Math.abs(item.lat)<=90&&Math.abs(item.lon)<=180&&metres(item,airport)<8000){
        nodes.set(item.id,{id:item.id,lat:item.lat,lon:item.lon,links:[],tags:t});
      }
      if(item.type!=='way'||!Array.isArray(item.nodes)||t.area==='yes'||t.access==='no'||t.closed==='yes')continue;
      links+=item.nodes.length;
      if(links>60000)throw Error('Слишком большая схема.');
      if(t.aeroway==='runway')runways.push(item);
      if(['taxiway','taxilane','parking_position'].includes(t.aeroway))paths.push(item);
    }
    const intersections=new Map();
    for(const way of runways){
      for(const id of way.nodes)intersections.set(id,label(way.tags)||'ВПП');
    }
    for(const way of paths){
      const ids=way.nodes,t=way.tags;
      for(let i=1;i<ids.length;i++){
        const a=nodes.get(ids[i-1]),b=nodes.get(ids[i]);
        if(!a||!b||a===b)continue;
        const length=metres(a,b);
        if(!length||length>2000)continue;
        const name=label(t)||'РД';
        edges.push({a,b,name});
        if(t.oneway!=='-1')a.links.push({to:b,length,name});
        if(!['1','yes','true'].includes(t.oneway))b.links.push({to:a,length,name});
      }
      if(t.aeroway==='parking_position'&&label(t)){
        const endpoints=[nodes.get(ids[0]),nodes.get(ids[ids.length-1])].filter(Boolean);
        gates.push({endpoints,name:'Стоянка '+label(t)});
      }
    }
    if(!edges.length)throw Error('Рядом с аэропортом нет связанных рулёжек.');
    const active=new Set(edges.flatMap(e=>[e.a,e.b]));
    const cells=new Map();
    const xy=p=>[Math.floor(R.wrapLon(p.lon-airport.lon)*Math.cos(airport.lat*Math.PI/180)*1112),Math.floor((p.lat-airport.lat)*1112)];
    for(const p of active){
      const key=xy(p).join(',');
      if(!cells.has(key))cells.set(key,[]);
      cells.get(key).push(p);
      if(intersections.has(p.id)){
        p.crossing=intersections.get(p.id);
        stops.push({node:p,name:'ВПП '+p.crossing+' · '+(p.links[0]?.name||p.id)});
      }
    }
    function nearest(p,max=80){
      const [x,y]=xy(p);
      let best=null;
      for(let i=x-1;i<=x+1;i++)for(let j=y-1;j<=y+1;j++){
        for(const n of cells.get(i+','+j)||[]){
          const d=metres(n,p);
          if(d<max){max=d;best=n;}
        }
      }
      return best;
    }
    for(const p of nodes.values()){
      const type=p.tags.aeroway;
      const prefix={gate:'Гейт',parking_position:'Стоянка',holding_position:'Ожидание'}[type];
      if(!prefix||typeof prefix!=='string'||p.tags.access==='no'||p.tags.closed==='yes')continue;
      const node=active.has(p)?p:nearest(p,type==='holding_position'?10:80);
      if(!node)continue;
      stops.push({node,name:prefix+' '+(label(p.tags)||node.links[0]?.name||p.id)+(node===p?'':' ≈')});
    }
    for(const g of gates){
      const node=g.endpoints.filter(p=>active.has(p)).sort((a,b)=>a.links.length-b.links.length)[0];
      if(node)stops.push({node,name:g.name});
    }
    stops.sort((a,b)=>a.name.localeCompare(b.name,'ru',{numeric:true}));
    const counts=new Map();
    for(const s of stops){
      const n=(counts.get(s.name)||0)+1;
      counts.set(s.name,n);if(n>1)s.name+=' №'+n;
    }
    return {edges,stops,nearest};
  }

  function shortest(start,end){
    if(!start||!end||start===end)return null;
    const costs=new Map([[start,0]]),prev=new Map(),queue=[{node:start,cost:0}];
    while(queue.length){
      const {node,cost}=queue.pop();
      if(node===end)break;
      if(cost!==costs.get(node))continue;
      for(const edge of node.links){
        const next=cost+edge.length;
        if(next>=(costs.get(edge.to)??Infinity))continue;
        costs.set(edge.to,next);prev.set(edge.to,{...edge,from:node});
        let low=0,high=queue.length;
        while(low<high){
          const mid=(low+high)>>1;
          if(queue[mid].cost>next)low=mid+1;else high=mid;
        }
        queue.splice(low,0,{node:edge.to,cost:next});
      }
    }
    if(!prev.has(end))return null;
    const legs=[];
    for(let n=end;n!==start;){
      const leg=prev.get(n);
      legs.push(leg);n=leg.from;
    }
    return {legs:legs.reverse(),length:costs.get(end)};
  }

  function guidance(route,fix,R){
    let best=Infinity,index=0,fraction=0;
    if(fix){
      route.legs.forEach(({from,to,length},i)=>{
        const d=R.distance(from,fix)*1852;
        const angle=(R.bearing(from,fix)-R.bearing(from,to))*Math.PI/180;
        const along=Math.max(0,Math.min(length,d*Math.cos(angle)));
        const offset=Math.hypot(d*Math.sin(angle),d*Math.cos(angle)-along);
        if(offset<=best){best=offset;index=i;fraction=along/length;}
      });
      if(best>55)return 'Вне маршрута руления';
    }
    let distance=-fraction*route.legs[index].length;
    for(let i=index;i<route.legs.length;i++){
      const leg=route.legs[i],next=route.legs[i+1];
      distance+=leg.length;
      const m=Math.round(distance)+' м';
      if(leg.to.crossing)return 'ВПП '+leg.to.crossing+' через '+m+' · проверь разрешение';
      if(!next)return distance<10?'У цели':'До цели '+m;
      const turn=R.wrapLon(R.bearing(next.from,next.to)-R.bearing(leg.from,leg.to));
      if(Math.abs(turn)>25||leg.name!==next.name)
        return 'Через '+m+' '+(Math.abs(turn)<=25?'прямо':turn>0?'направо':'налево')+' · '+next.name;
    }
  }
  const api={network,shortest,guidance};
  if(typeof module!=='undefined')module.exports=api;
  root.SkyTaxi=api;
})(globalThis);
