(function(root){
  'use strict';
  const KEY='skyroute.performance.v1';
  const LB_TO_KG=0.45359237;
  const presets={
    piston:{speed:112,burn:27,wind:0,taxi:3,climb:4,reserve:45,alternate:0,margin:5,
      empty:780,max:1157,passengers:false,count:1,pax:80,bags:10,cargo:0},
    turboprop:{speed:250,burn:250,wind:0,taxi:15,climb:35,reserve:45,alternate:0,margin:5,
      empty:3350,max:4750,passengers:false,count:3,pax:80,bags:10,cargo:0},
    jet:{speed:440,burn:2550,wind:0,taxi:240,climb:550,reserve:45,alternate:0,margin:5,
      empty:42500,max:73500,passengers:false,count:120,pax:80,bags:10,cargo:0},
    // Approximate simulator profile, not operational performance data.
    b38m:{speed:450,burn:2400,wind:0,taxi:210,climb:500,reserve:45,alternate:0,margin:5,
      empty:45070,max:82191,passengers:false,count:162,pax:80,bags:10,cargo:0}
  };
  const bounds={
    speed:[20,700],burn:[0.1,100000],wind:[-200,200],taxi:[0,10000],climb:[0,25000],
    reserve:[0,240],alternate:[0,4000],margin:[0,40],empty:[1,600000],max:[1,1000000],
    count:[0,700],pax:[1,200],bags:[0,150],cargo:[0,200000]
  };
  function validField(key,value) {
    if (key==='passengers') return typeof value==='boolean';
    const b=bounds[key];
    return !!b && Number.isFinite(value) && value>=b[0] && value<=b[1] &&
      (key!=='count'||Number.isInteger(value));
  }
  function preset(id) { return {...(Object.prototype.hasOwnProperty.call(presets,id)?presets[id]:presets.piston)}; }
  function load(storage) {
    let v;
    try{v=JSON.parse(storage?.getItem(KEY)||'null');}catch(_){}
    const profile=v?.version===1 && Object.prototype.hasOwnProperty.call(presets,v.id) ? v.id : 'piston';
    const settings=preset(profile);
    for(const k of Object.keys(settings)) if(validField(k,v?.settings?.[k])) settings[k]=v.settings[k];
    const selectedId=v?.version===1&&/^s[1-9]\d{0,14}$/.test(v.selectedId||'')?v.selectedId:undefined;
    return {profile,settings,...(selectedId?{selectedId}:{})};
  }
  function save(storage,profile,settings,selectedId) {
    try{storage?.setItem(KEY,JSON.stringify({version:1,id:profile,settings,selectedId}));}catch(_){}
  }
  function estimate(nm,s) {
    if (!Number.isFinite(nm)||nm<0||nm>660000) throw Error('Нет пригодной длины маршрута.');
    for(const k of Object.keys(presets.piston)) {
      if (!validField(k,s[k])) throw Error('Проверь числовые настройки самолёта.');
    }
    const gs=s.speed-s.wind;
    if(gs<20) throw Error('Расчётная путевая скорость ниже 20 узлов.');
    if(s.max<s.empty) throw Error('Предельная масса меньше пустой массы.');
    const hours=nm/gs,trip=hours*s.burn+s.climb, contingency=trip*s.margin/100;
    const reserve=s.burn*s.reserve/60,alternate=s.alternate/gs*s.burn;
    const block=trip+contingency+reserve+alternate+s.taxi;
    const payload=s.cargo+(s.passengers?s.count*(s.pax+s.bags):0);
    const ramp=s.empty+payload+block,takeoff=ramp-s.taxi;
    return {gs,hours,trip,contingency,reserve,alternate,block,payload,ramp,takeoff,
      overweight:Math.max(0,takeoff-s.max)};
  }
  function readAircraft(sim) {
    if (typeof sim?.GetSimVarValue!=='function') throw Error('Доступно внутри планшета MSFS.');
    const get=(name,unit)=>sim.GetSimVarValue(name,unit);
    const n=(name,unit)=>{const x=get(name,unit);return typeof x==='number'?x:NaN;};
    const bool=(name)=>{
      const x=get(name,'Bool');
      if(x===true||x===1)return true;
      if(x===false||x===0)return false;
      return null;
    };
    const title=get('TITLE','string'), engines=n('NUMBER OF ENGINES','number');
    const combustion=Number.isInteger(engines)&&engines>=1&&engines<=16 ?
      Array.from({length:engines},(_,i)=>bool('GENERAL ENG COMBUSTION:'+(i+1))) : [];
    return {
      title:typeof title==='string'?title.trim():'',
      empty:n('EMPTY WEIGHT','pounds')*LB_TO_KG,max:n('MAX GROSS WEIGHT','pounds')*LB_TO_KG,
      actual:n('TOTAL WEIGHT','pounds')*LB_TO_KG,
      current:n('FUEL TOTAL QUANTITY EX1','gallons'),capacity:n('FUEL TOTAL CAPACITY','gallons'),
      unusable:n('UNUSABLE FUEL TOTAL QUANTITY','gallons'),density:n('FUEL WEIGHT PER GALLON','pounds')*LB_TO_KG,
      onGround:bool('SIM ON GROUND'), unlimited:bool('UNLIMITED FUEL'),
      brake:bool('BRAKE PARKING POSITION'), speed:n('GROUND VELOCITY','knots'),combustion
    };
  }
  function fuelRequest(a,targetKg) {
    if(!Number.isFinite(targetKg) || targetKg<=0 || !a.title)
      throw Error('Нет расчётного количества топлива или активного самолёта.');
    if(a.onGround!==true || !Number.isFinite(a.speed) || Math.abs(a.speed)>0.25 ||
       a.brake!==true ||
       !a.combustion.length || !a.combustion.every(x=>x===false))
      throw Error('Заправка доступна только на стоянке, со стояночным тормозом и выключенными двигателями.');
    if(a.unlimited!==false) throw Error('Отключи «Бесконечное топливо» или проверь настройки MSFS.');
    if(![a.current,a.capacity,a.unusable,a.density,a.actual,a.max].every(Number.isFinite) ||
       a.current<0 || a.capacity<=0 || a.current>a.capacity+0.1 || a.unusable<0 ||
       a.unusable>=a.capacity || a.density<0.3 || a.density>8 || a.actual<=0 || a.max<=0)
      throw Error('Самолёт не сообщил достоверные данные о топливе или массе.');
    const target=targetKg/a.density+a.unusable, missing=target-a.current;
    const tolerance=Math.max(0.06,2*a.capacity/65535);
    if(target>a.capacity) throw Error('По расчёту нужно больше топлива, чем вмещают баки.');
    if(missing<=tolerance) return {state:'enough',target,tolerance,value:0};
    if(a.actual+missing*a.density>a.max) throw Error('С добавленным топливом будет превышена предельная масса самолёта в MSFS.');
    const value=Math.min(65535,Math.floor(missing/a.capacity*65535));
    if(value<1) return {state:'enough',target,tolerance,value:0};
    return {state:'add',target,tolerance,value};
  }
  const refuelHosts=new WeakMap();
  function service(sim,{sleep=ms=>new Promise(r=>setTimeout(r,ms)),tries=7,now=Date.now}={}) {
    let disposed=false;
    const inspect=()=>readAircraft(sim);
    function dispose(){disposed=true;}
    async function add(targetKg) {
      if(disposed)throw Error('Экран SkyRoute закрыт.');
      if(typeof sim?.SetSimVarValue!=='function')throw Error('Доступно внутри планшета MSFS.');
      const lock=refuelHosts.get(sim)||{busy:false,after:0};
      if(lock.busy)throw Error('Заправка уже проверяется.');
      if(now()<lock.after)throw Error('Предыдущая заправка не подтверждена. Проверь баки и подожди перед повтором.');
      refuelHosts.set(sim,lock);lock.busy=true;
      try{
        const before=inspect(), req=fuelRequest(before,targetKg);
        if(req.state==='enough') return {state:'enough',kg:Math.max(0,before.current-before.unusable)*before.density};
        // One nonzero SDK key event only. Never retry automatically: some aircraft process it later.
        let timer;
        // If a write may have been queued, don't send a duplicate after a timeout or closing the app.
        lock.after=now()+12000;
        try{
          await Promise.race([
            Promise.resolve(sim.SetSimVarValue('K:ADD_FUEL_QUANTITY','number',req.value)),
            new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('MSFS не ответил на команду. Проверь баки перед повтором.')),3000);})
          ]);
        }finally{clearTimeout(timer);}
        let observed=before;
        for(let i=0;i<tries;i++){
          await sleep(220);
          if(disposed)throw Error('Экран закрыт; проверь баки, команда могла быть принята.');
          observed=inspect();
          if(observed.title!==before.title || !Number.isFinite(observed.current)||observed.density!==before.density)
            throw Error('Состояние самолёта изменилось. Проверь баки в MSFS.');
          const kg=Math.max(0,observed.current-before.unusable)*before.density;
          if(observed.current>req.target+req.tolerance) return {state:'overshoot',kg};
          if(observed.current>=req.target-req.tolerance && observed.current>before.current){
            lock.after=0;return {state:'filled',kg};
          }
        }
        const kg=Math.max(0,observed.current-before.unusable)*before.density;
        return {state:observed.current>before.current+req.tolerance?'partial':'unconfirmed',kg};
      }finally{lock.busy=false;}
    }
    return {inspect,add,dispose};
  }
  const api={bounds,preset,load,save,estimate,readAircraft,fuelRequest,service,LB_TO_KG};
  root.SkyFuel=api;
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(globalThis);
