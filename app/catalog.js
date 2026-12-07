(function(root){
  'use strict';
  const KEY='skyroute.catalog.v1';
  const limit=50;
  const backupBytes=1024*1024;
  const kinds=['routes','aircraft'];
  function cleanName(input) {
    return typeof input==='string' ? input.replace(/[\u0000-\u001f\u007f]/g,' ').trim().replace(/\s+/gu,' ').normalize('NFC') : '';
  }
  const normalized=name=>cleanName(name).toLocaleLowerCase('ru-RU');
  const copy=value=>JSON.parse(JSON.stringify(value));
  function catalog(storage) {
    function read() {
      if (!storage) throw Error('Локальное хранилище недоступно.');
      const raw=storage.getItem(KEY);
      if (!raw) return {version:1,next:1,routes:[],aircraft:[]};
      let data;
      try{data=JSON.parse(raw);}catch(_){throw Error('Библиотека повреждена. Существующие данные не перезаписаны.');}
      if(data?.version!==1||!Number.isSafeInteger(data.next)||data.next<1||
          !Array.isArray(data.routes)||!Array.isArray(data.aircraft))
        throw Error('Формат библиотеки не поддерживается. Данные не перезаписаны.');
      return data;
    }
    function bucket(data,kind) {
      if(!['routes','aircraft'].includes(kind))throw Error('Неизвестный раздел.');
      return data[kind];
    }
    function write(data) {
      try{storage.setItem(KEY,JSON.stringify(data));}
      catch(_){throw Error('Записать в локальное хранилище не удалось.');}
    }
    function list(kind) {
      return bucket(read(),kind).filter(x=>typeof x?.id==='string'&&cleanName(x?.name))
        .map(({id,name})=>({id,name}))
        .sort((a,b)=>a.name.localeCompare(b.name,'ru',{numeric:true,sensitivity:'base'}));
    }
    function get(kind,id) {
      const entry=bucket(read(),kind).find(x=>x?.id===id);
      if(!entry)throw Error('Запись больше не найдена.');
      return copy(entry);
    }
    function put(kind,name,value,id) {
      const label=cleanName(name);
      if(!label||label.length>60)throw Error('Введи название от 1 до 60 символов.');
      const data=read(), entries=bucket(data,kind);
      if(entries.some(x=>x?.id!==id&&normalized(x?.name)===normalized(label)))
        throw Error('Такое название уже есть. Выбери запись, чтобы обновить её.');
      if(id){
        const index=entries.findIndex(x=>x?.id===id);
        if(index<0)throw Error('Запись больше не найдена.');
        entries[index]={id,name:label,value:copy(value)};
      }else{
        if(entries.length>=limit)throw Error('В этом списке уже 50 записей.');
        do {
          if(data.next>=Number.MAX_SAFE_INTEGER)throw Error('Достигнут предел библиотеки.');
          id='s'+data.next++;
        }while(data.routes.concat(data.aircraft).some(x=>x?.id===id));
        entries.push({id,name:label,value:copy(value)});
      }
      write(data);
      return id;
    }
    function remove(kind,id) {
      const data=read(), entries=bucket(data,kind);
      const index=entries.findIndex(x=>x?.id===id);
      if(index<0)throw Error('Запись больше не найдена.');
      entries.splice(index,1);
      write(data);
    }
    function exportBackup(){
      const data=read();
      const backup={format:'skyroute-library',version:1};
      for(const kind of kinds) backup[kind]=bucket(data,kind).map(e=>({name:e.name,value:e.value}));
      return JSON.stringify(backup,null,2);
    }
    function mergeBackup(backup){
      const data=read();
      let added=0,skipped=0,renamed=0;
      const stats={routes:0,aircraft:0};
      for(const kind of kinds){
        const entries=bucket(data,kind);
        for(const entry of backup[kind]){
          const conflictName=i=>{
            if(!i)return entry.name;
            const suffix=i===1?' (копия)':' (копия '+i+')';
            return entry.name.slice(0,60-suffix.length).trimEnd()+suffix;
          };
          const options=new Set(Array.from({length:limit+1},(_,i)=>normalized(conflictName(i))));
          const identical=entries.some(e=>options.has(normalized(e?.name)) &&
            JSON.stringify(e?.value)===JSON.stringify(entry.value));
          if(identical){skipped++;continue;}
          if(entries.length>=limit)throw Error('В одном из списков больше 50 записей. Существующие данные не изменены.');
          let name=entry.name, i=1;
          while(entries.some(e=>normalized(e?.name)===normalized(name)))name=conflictName(i++);
          if(name!==entry.name)renamed++;
          let id;
          do{
            if(data.next>=Number.MAX_SAFE_INTEGER)throw Error('Достигнут предел библиотеки.');
            id='s'+data.next++;
          }while(data.routes.concat(data.aircraft).some(e=>e?.id===id));
          entries.push({id,name,value:copy(entry.value)});
          added++;stats[kind]++;
        }
      }
      if(added)write(data); // Commit both catalogs in one localStorage write, or neither.
      return {added,skipped,renamed,...stats};
    }
    return {list,get,put,remove,exportBackup,mergeBackup};
  }
  function parseBackup(raw,R,F,airportByCode){
    if(typeof raw!=='string'||raw.length>backupBytes)throw Error('Резервная копия больше 1 МиБ.');
    let json;
    try{json=JSON.parse(raw);}catch(_){throw Error('Не удалось прочитать JSON резервной копии.');}
    if(json?.format!=='skyroute-library'||json?.version!==1)
      throw Error('Это не поддерживаемая резервная копия SkyRoute.');
    const clean={};
    for(const kind of kinds){
      if(!Array.isArray(json[kind])||json[kind].length>limit)
        throw Error('В резервной копии превышен размер списка или отсутствует раздел.');
      clean[kind]=json[kind].map((e,i)=>{
        const name=cleanName(e?.name);
        try{
          if(!name||name.length>60)throw Error('недопустимое название');
          const v=e.value;
          if(kind==='routes'){
            if(v?.version!==1||!R.validAltitude(v.alt)||!['VFR','IFR'].includes(v.rules)||
                !Array.isArray(v.via)||v.via.length>R.MAX_WAYPOINTS)throw Error('повреждён маршрут');
            const r=openRoute(R,v,airportByCode);
            return {name,value:saveRoute(R,r.plan,r.view)};
          }
          if(!['piston','turboprop','jet','b38m'].includes(v?.id))throw Error('неизвестный тип профиля');
          return {name,value:saveAircraft(F,openAircraft(F,v))};
        }catch(error){
          throw Error('Запись №'+(i+1)+' ('+kind+'): '+error.message+'. Библиотека не изменена.');
        }
      });
    }
    return clean;
  }
  function saveRoute(R,plan,view) {
    R.validate(plan);
    let value;
    if(!R.writeDraft({setItem:(_,s)=>{value=JSON.parse(s);}},plan,view))
      throw Error('Не удалось подготовить маршрут.');
    return value;
  }
  function openRoute(R,stored,airportByCode) {
    const restored=R.readDraft({getItem:()=>JSON.stringify(stored)},airportByCode);
    R.validate(restored.plan);
    if(stored?.alternate&&restored.plan.alternate?.code!==stored.alternate)
      throw Error('Запасной аэродром не найден в офлайн-базе.');
    if(!Array.isArray(stored?.via)||stored.via.length!==restored.plan.via.length)
      throw Error('Не удалось восстановить все точки.');
    return restored;
  }
  function saveAircraft(F,performance) {
    F.estimate(0,performance.settings); // Validates configuration; no link to avionics or refueling.
    return {version:1,id:performance.profile,settings:{...performance.settings}};
  }
  function openAircraft(F,stored) {
    if(stored?.version!==1||!stored?.settings)throw Error('Профиль самолёта повреждён.');
    F.estimate(0,stored.settings);
    return F.load({getItem:()=>JSON.stringify(stored)});
  }
  const api={catalog,saveRoute,openRoute,saveAircraft,openAircraft,parseBackup,backupBytes};
  root.SkyCatalog=api;
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(globalThis);
