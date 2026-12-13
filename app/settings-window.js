(function(root){
  'use strict';
  let storage;try{storage=root.localStorage;}catch(_){}
  const host=root.document.querySelector('[data-settings-controls]');
  if(!host||!root.SkyAppearance)return;
  const custom=document.getElementById('arrival');
  const controls=[...custom.querySelectorAll('[data-pref]')];
  const terrain=custom.querySelector('[data-enable-terrain]');
  const reset=custom.querySelector('[data-reset-custom]');
  const defaults=root.SkyAppearance.defaults;
  const panel=root.SkyAppearance.mount(host,{shell:root.document.body,storage,onChange:reflect});
  function reflect(){
    const settings=panel.read();
    for(const input of controls){
      const key=input.dataset.pref;
      if(input.type==='checkbox')input.checked=settings[key];
      else{
        const suffix=key==='arrivalRange'?' NM':key.startsWith('terrain')?'%':'';
        input.value=settings[key];
        input.nextElementSibling.textContent=input.value+suffix;
        input.setAttribute('aria-valuetext',input.value+suffix);
      }
    }
    custom.querySelector('[data-pref=arrivalRange]').disabled=!settings.arrivalZoom;
    reset.disabled=controls.every(el=>defaults[el.dataset.pref]===settings[el.dataset.pref]);
    terrain.disabled=settings.basemap==='terrain';
    terrain.textContent=terrain.disabled?'Рельеф включён':'Показать рельеф на карте';
  }
  for(const input of controls)input.addEventListener('input',()=>{
    panel.update({[input.dataset.pref]:input.type==='checkbox'?input.checked:input.valueAsNumber});
  });
  for(const button of document.querySelectorAll('[data-page]'))button.addEventListener('click',()=>{
    for(const peer of document.querySelectorAll('[data-page]')){
      peer.setAttribute('aria-pressed',String(peer===button));
      document.getElementById(peer.dataset.page).hidden=peer!==button;
    }
  });
  terrain.addEventListener('click',()=>panel.update({basemap:'terrain'}));
  reset.addEventListener('click',()=>panel.update(Object.fromEntries(controls.map(el=>[el.dataset.pref,defaults[el.dataset.pref]]))));
  reflect();
  // Use native radios for keyboard navigation. The shared select remains
  // the source of the available themes in both the EFB and Windows.
  const select=host.querySelector('[data-appearance-theme]');
  const gallery=document.createElement('fieldset');
  gallery.className='nav-themes';
  gallery.setAttribute('aria-label','Тема интерфейса');
  const tiles=[];
  function reflectTheme(){
    for(const input of tiles)input.checked=input.value===select.value;
  }
  for(const option of select.options){
    const tile=document.querySelector('#theme-tile').content.firstElementChild.cloneNode(true);
    tile.dataset.palette=option.value;
    const input=tile.querySelector('input');
    input.value=option.value;
    tile.querySelector('span').textContent=option.textContent;
    input.addEventListener('change',()=>{if(input.checked)panel.update({theme:input.value});});
    tiles.push(input);gallery.append(tile);
  }
  select.closest('label').replaceWith(gallery);
  reflectTheme();
  host.querySelector('[data-appearance-reset]').addEventListener('click',reflectTheme);
  const map=host.querySelector('[data-appearance-basemap]');
  const note=host.querySelector('[role=status]');
  map.closest('label').after(note);
  note.id='map-description';
  map.setAttribute('aria-describedby',note.id);
  const title=(before,text)=>{
    const heading=document.createElement('h2');
    heading.textContent=text;
    before.before(heading);
  };
  title(gallery,'Интерфейс и карта');
  title(host.querySelector('[data-appearance-units]').closest('label'),'Планирование');
  host.querySelector('[data-appearance-reset]').textContent='Вернуть исходные настройки';
  root.addEventListener('storage',event=>{if(event.key===root.SkyAppearance.KEY){panel.reload();reflectTheme();}});
  root.addEventListener('pagehide',()=>panel.dispose(),{once:true});
})(window);
