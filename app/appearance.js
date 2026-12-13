(function(root){
  'use strict';
  const KEY='skyroute.appearance.v1';
  const defaults=Object.freeze({theme:'dark',basemap:'navigation',units:'aviation',smartWaypoint:true,
    terrainBrightness:86,terrainColor:125,arrivalZoom:true,arrivalRange:25,
    profileZoom:true,climbGradient:450,descentGradient:320,runwayDetail:true});
  const themes=[
    ['dark','Тёмная'],['light','Светлая'],['graphite','Графит'],['system','Как в системе']
  ];
  const maps=[
    ['navigation','Навигационная'],['terrain','Рельеф'],['minimal','Минимальная']
  ];
  const unitChoices=[['aviation','Авиационные · NM, kt, ft'],['metric','Метрические · км, км/ч, м']];
  function normalize(value){
    const number=(key,min,max)=>Number.isFinite(value?.[key])?
      Math.min(max,Math.max(min,Math.round(value[key]))):defaults[key];
    const flag=key=>typeof value?.[key]==='boolean'?value[key]:defaults[key];
    return {
      theme:themes.some(item=>item[0]===value?.theme)?value.theme:defaults.theme,
      basemap:maps.some(item=>item[0]===value?.basemap)?value.basemap:defaults.basemap,
      units:value?.units==='metric'?'metric':defaults.units,
      smartWaypoint:flag('smartWaypoint'),
      terrainBrightness:number('terrainBrightness',35,100),terrainColor:number('terrainColor',50,180),
      arrivalZoom:flag('arrivalZoom'),arrivalRange:number('arrivalRange',5,60),
      profileZoom:flag('profileZoom'),runwayDetail:flag('runwayDetail'),
      climbGradient:number('climbGradient',100,900),descentGradient:number('descentGradient',100,650)
    };
  }
  function load(storage){
    try{return normalize(JSON.parse(storage?.getItem(KEY)||'null'));}
    catch(_){return normalize();}
  }
  function save(storage,settings){
    try{storage?.setItem(KEY,JSON.stringify(normalize(settings)));}
    catch(_){ /* Settings still take effect for the current session. */ }
  }
  function resolveTheme(theme,prefersLight){
    if(theme==='graphite')return 'graphite';
    return theme==='light'||theme==='system'&&prefersLight?'light':'dark';
  }

  function measurements(units){
    const metric=units==='metric';
    const factor=metric?1.852:1;
    return {
      distanceUnit:metric?'км':'NM',speedUnit:metric?'км/ч':'kt',altitudeUnit:metric?'м':'ft',
      distance:nm=>nm*factor,speed:kt=>kt*factor,altitude:ft=>ft*(metric ? .3048 : 1)
    };
  }
  function mount(container,{shell,storage,onChange=()=>{}}={}){
    const doc=container.ownerDocument;
    const window=doc.defaultView||root;
    let settings=load(storage);
    let scheme;
    try{scheme=window.matchMedia?.('(prefers-color-scheme: light)');}catch(_){}
    let disposed=false;
    const make=(tag,klass,text)=>{
      const element=doc.createElement(tag);
      if(klass)element.className=klass;
      if(text)element.textContent=text;
      return element;
    };

    const form=make('div','sky-appearance-controls');
    const addSelect=(key,label,options)=>{
      const row=make('label','sky-appearance-row');
      row.appendChild(make('span','',label));
      const select=make('select');
      select.setAttribute('data-appearance-'+key,'');
      for(const [id,title] of options){
        const option=make('option','',title);
        option.value=id;
        select.appendChild(option);
      }
      row.appendChild(select);form.appendChild(row);
      return select;
    };
    const themeSelect=addSelect('theme','Тема интерфейса',themes);
    const mapSelect=addSelect('basemap','Карта',maps);
    const unitsSelect=addSelect('units','Единицы на карте и в расчётах',unitChoices);
    function checkbox(key,label){
      const row=make('label','sky-appearance-row sky-appearance-toggle');
      const field=make('input');field.type='checkbox';field.setAttribute('data-appearance-'+key,'');
      row.appendChild(make('span','',label));row.appendChild(field);form.appendChild(row);return field;
    }
    const smart=checkbox('smart-waypoint','Вставлять точку в ближайший участок маршрута');
    const smartHint=make('p','sky-appearance-hint','Если выключить, новые точки добавляются перед аэропортом прилёта.');
    smart.setAttribute('aria-describedby','sky-smart-waypoint-hint');
    smartHint.id='sky-smart-waypoint-hint';
    form.appendChild(smartHint);
    const hint=make('p','sky-appearance-hint');
    hint.setAttribute('role','status');
    form.appendChild(hint);
    const reset=make('button','sky-appearance-reset','Сбросить оформление');
    reset.type='button';
    reset.setAttribute('data-appearance-reset','');
    form.appendChild(reset);
    container.appendChild(form);

    const theme=()=>resolveTheme(settings.theme,Boolean(scheme?.matches));
    const read=()=>({...settings});
    function render(){
      shell.setAttribute('data-sky-theme',theme());
      shell.setAttribute('data-sky-basemap',settings.basemap);
      themeSelect.value=settings.theme;
      mapSelect.value=settings.basemap;
      unitsSelect.value=settings.units;
      smart.checked=settings.smartWaypoint;
      shell.setAttribute('data-sky-units',settings.units);
      hint.textContent=settings.basemap==='terrain'?'Рельеф под картой, доступен без интернета.':
        settings.basemap==='minimal'?'Меньше деталей фона, лучше видно маршрут.':
        'Границы, география и навигационные отметки.';
      reset.disabled=Object.keys(defaults).every(key=>settings[key]===defaults[key]);
    }
    function update(value){
      if(disposed)return false;
      const next=normalize({...settings,...value});
      if(Object.keys(defaults).every(key=>next[key]===settings[key]))return false;
      settings=next;
      save(storage,next);render();
      onChange(read(),theme());
      return true;
    }
    const changeTheme=()=>update({theme:themeSelect.value});
    const changeMap=()=>update({basemap:mapSelect.value});
    const changeUnits=()=>update({units:unitsSelect.value});
    const changeSmart=()=>update({smartWaypoint:smart.checked});
    const resetAll=()=>update(defaults);
    const themeChanged=()=>{
      if(disposed||settings.theme!=='system')return;
      render();onChange(read(),theme());
    };
    themeSelect.addEventListener('change',changeTheme);
    mapSelect.addEventListener('change',changeMap);
    unitsSelect.addEventListener('change',changeUnits);
    smart.addEventListener('change',changeSmart);
    reset.addEventListener('click',resetAll);
    if(typeof scheme?.addEventListener==='function')scheme.addEventListener('change',themeChanged);
    else scheme?.addListener?.(themeChanged);
    render();
    return {
      read,theme,update,
      reload(){
        if(disposed)return;
        settings=load(storage);render();onChange(read(),theme());
      },
      dispose(){
        if(disposed)return;
        disposed=true;
        themeSelect.removeEventListener('change',changeTheme);
        mapSelect.removeEventListener('change',changeMap);
        unitsSelect.removeEventListener('change',changeUnits);
        smart.removeEventListener('change',changeSmart);
        reset.removeEventListener('click',resetAll);
        if(typeof scheme?.removeEventListener==='function')scheme.removeEventListener('change',themeChanged);
        else scheme?.removeListener?.(themeChanged);
        if(form.parentNode===container)container.removeChild(form);
      }
    };
  }

  const api={KEY,defaults,normalize,load,save,resolveTheme,measurements,mount};
  root.SkyAppearance=api;
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(globalThis);
