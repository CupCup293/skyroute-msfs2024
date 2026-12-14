(function(root){
  'use strict';
  const key=(id,region,type)=>id+'/'+region+'/'+type;
  function database(files,R){
    const fixes=new Map(),network=new Set(),procedures=[];
    let segments=0,skipped=0,unsupported=0;
    const cycles=new Set();
    function add(id,region,type,airport,lat,lon){
      if(!id||!region||!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180)return;
      const k=key(id,region,type)+(airport&&airport!=='ENRT'?'/'+airport:'');
      if(!fixes.has(k))fixes.set(k,{id,lat,lon,edges:[]});
    }
    for(const [name,text] of files){
      const cycle=/data cycle\s+(\d{4})/i.exec(text.slice(0,512));
      if(cycle)cycles.add(cycle[1]);
      if(!['EARTH_FIX.DAT','EARTH_NAV.DAT'].includes(name))continue;
      for(const line of text.split(/\r?\n/)){
        const f=line.trim().split(/\s+/);
        if(name==='EARTH_FIX.DAT'&&f.length>=5)add(f[2],f[4],'11',f[3],+f[0],+f[1]);
        if(name==='EARTH_NAV.DAT'&&['2','3'].includes(f[0]))add(f[7],f[9],f[0],f[8],+f[1],+f[2]);
      }
    }
    if(cycles.size>1)throw Error('Разные циклы AIRAC. Выбери один комплект.');
    if(!fixes.size)throw Error('Нет координат. Выбери earth_fix.dat вместе с остальными файлами.');
    for(const line of (files.get('EARTH_AWY.DAT')||'').split(/\r?\n/)){
      const f=line.trim().split(/\s+/);
      if(f.length<11||!['N','F','B'].includes(f[6]))continue;
      const a=fixes.get(key(...f.slice(0,3))),b=fixes.get(key(...f.slice(3,6)));
      const min=Number(f[8])*100,max=Number(f[9])*100;
      if(!a||!b||a===b||!(min>=0&&max>=min)){skipped++;continue;}
      const nm=R.distance(a,b);
      if(nm<0.05)continue;
      const name=f[10].slice(0,48);
      if(f[6]!=='B')a.edges.push({to:b,min,max,nm,name});
      if(f[6]!=='F')b.edges.push({to:a,min,max,nm,name});
      network.add(a);network.add(b);segments++;
    }
    // X-Plane CIFP: runway, common and enroute sections in flight order.
    for(const [name,text] of files){
      if(!/^[A-Z0-9]{4}\.DAT$/.test(name))continue;
      const airport=name.slice(0,4),groups=new Map();
      for(const line of text.split(/\r?\n/)){
        const match=/^(SID|STAR):(.+)/.exec(line.trim());
        if(!match)continue;
        const kind=match[1],f=match[2].split(',').map(s=>s.trim());
        const id=f[2],transition=f[3],group=kind+'/'+id;
        if(!id||!f[1])continue;
        if(!groups.has(group))groups.set(group,{id,kind,parts:new Map()});
        const parts=groups.get(group).parts;
        const stage=['1','4','F'].includes(f[1])?0:['2','5','M'].includes(f[1])?1:['3','6','S'].includes(f[1])?2:-1;
        const k=stage+'/'+transition;
        if(!parts.has(k))parts.set(k,{stage,transition,points:[],bad:false});
        const part=parts.get(k);
        const type=f[6]==='D'?(f[7]==='B'?'2':'3'):f[7]==='N'?'2':'11';
        const code=key(f[4],f[5],type);
        const p=fixes.get(code+'/'+airport)||fixes.get(code);
        if(!p||!['IF','TF','DF','CF'].includes(f[12])||stage<0)part.bad=true;
        else part.points.push(p);
      }
      for(const {kind,id,parts} of groups.values()){
        const all=[...parts.values()];
        if(all.some(p=>p.stage<0)){unsupported++;continue;}
        let variants=[[]];
        for(let stage=0;stage<3;stage++){
          const options=all.filter(p=>p.stage===stage);
          if(!options.length)continue;
          if(options.some(p=>p.bad))unsupported++;
          const valid=options.filter(p=>!p.bad);
          if(variants.length*valid.length>256)throw Error('Слишком много переходов CIFP.');
          variants=variants.flatMap(v=>valid.map(p=>[...v,p]));
        }
        for(const v of variants){
          const runway=v.find(p=>/^RW\d/.test(p.transition))?.transition.slice(2);
          const points=v.flatMap(p=>p.points);
          if(points.length)procedures.push({kind,airport,runway,points,
            label:[id,...v.map(p=>p.transition).filter(Boolean)].join(' · ')});
        }
      }
    }
    if(!segments&&!procedures.length)throw Error('Нет доступных трасс или процедур. Проверь комплект DAT.');
    return {network,procedures,segments,skipped,unsupported,cycle:[...cycles][0]};
  }

  // Multi-source Dijkstra. Procedure endpoints must join the airway exactly.
  function airway(db,start,end,alt,sid,star,R){
    function connectors(p,locked){
      if(locked)return db.network.has(p)?[{p,d:0}]:[];
      const list=[];
      for(const n of db.network){
        if(Math.abs(p.lat-n.lat)>2)continue;
        const d=R.distance(p,n);
        if(d<=100)list.push({p:n,d});
      }
      list.sort((a,b)=>a.d-b.d);
      return list.slice(0,8).filter(x=>x.d<=list[0].d+25);
    }
    const starts=connectors(start,sid),ends=connectors(end,star);
    const targets=new Map(ends.map(x=>[x.p,x.d]));
    const queue=[],best=new Map();
    function push(item){
      let i=queue.length;
      while(i>0){
        const parent=(i-1)>>1;
        if(queue[parent].cost<=item.cost)break;
        queue[i]=queue[parent];i=parent;
      }
      queue[i]=item;
    }
    function pop(){
      const first=queue[0],tail=queue.pop();
      if(queue.length){
        let i=0;
        while(2*i+1<queue.length){
          let child=2*i+1;
          if(child+1<queue.length&&queue[child+1].cost<queue[child].cost)child++;
          if(queue[child].cost>=tail.cost)break;
          queue[i]=queue[child];i=child;
        }
        queue[i]=tail;
      }
      return first;
    }
    for(const {p,d} of starts)push({p,cost:d});
    let winner=null,total=Infinity;
    while(queue.length){
      const item=pop();
      if(item.cost>=total)break;
      if(item.prev&&best.get(item.p)!==item)continue;
      if(item.prev&&targets.has(item.p)&&item.cost+targets.get(item.p)<total){
        winner=item;total=item.cost+targets.get(item.p);
      }
      for(const e of item.p.edges){
        if(alt<e.min||alt>e.max)continue;
        const cost=item.cost+e.nm;
        if(cost>=(best.get(e.to)?.cost??Infinity))continue;
        const next={p:e.to,cost,name:e.name,prev:item};
        best.set(e.to,next);push(next);
      }
    }
    if(!winner)throw Error('Нет связной трассы на этой высоте. Проверь переходы, эшелон и данные.');
    const path=[];
    for(let i=winner;i;i=i.prev)path.push(i);
    return path.reverse();
  }
  function build(plan,db,mode,sid,star,R){
    if(!plan.from||!plan.to)throw Error('Выбери вылет и прилёт.');
    if((sid&&sid.airport!==plan.from.code)||(star&&star.airport!==plan.to.code))
      throw Error('Процедура другого аэропорта.');
    if(star?.runway&&plan.arrivalRunway&&star.runway!==plan.arrivalRunway)
      throw Error('STAR не соответствует ВПП прилёта.');
    const first=sid?.points||[],last=star?.points||[];
    const a=first[first.length-1]||plan.from,b=last[0]||plan.to;
    const via=[],names=[plan.from.code];
    if(sid)names.push('SID '+sid.label+' ('+first.map(p=>p.id).join(' ')+')');
    function append(p){
      if(R.distance(via[via.length-1]||plan.from,p)>=0.05)via.push({lat:p.lat,lon:p.lon});
    }
    first.forEach(append);
    if(mode==='airway'){
      if(!db?.segments)throw Error('Загрузи earth_awy.dat и данные точек.');
      const path=airway(db,a,b,plan.alt,sid,star,R);
      for(const item of path){
        if(item.name)names.push(item.name);
        names.push(item.p.id);append(item.p);
      }
    }else{
      names.push('DCT');
      R.greatCircle(a,b,150,R.MAX_WAYPOINTS+1).slice(1,-1).forEach(append);
    }
    if(star)names.push('STAR '+star.label+' ('+last.map(p=>p.id).join(' ')+')');
    last.forEach(append);names.push(plan.to.code);
    if(via.length&&R.distance(via[via.length-1],plan.to)<0.05)via.pop();
    R.validate({...plan,via});
    const nodes=[plan.from,...via,plan.to];
    const distance=nodes.slice(1).reduce((sum,p,i)=>sum+R.distance(nodes[i],p),0);
    return {via,distance,text:names.join(' → ')};
  }
  const api={database,build};
  if(typeof module!=='undefined')module.exports=api;
  root.SkyAutoRoute=api;
})(globalThis);
