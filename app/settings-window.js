(function(root){
  'use strict';
  let storage;try{storage=root.localStorage;}catch(_){}
  const host=root.document.querySelector('[data-settings-controls]');
  if(!host||!root.SkyAppearance)return;
  const panel=root.SkyAppearance.mount(host,{shell:root.document.body,storage});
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
  title(host.querySelector('.sky-appearance-row'),'Интерфейс и карта');
  title(host.querySelector('[data-appearance-units]').closest('label'),'Планирование');
  host.querySelector('[data-appearance-reset]').textContent='Вернуть исходные настройки';
  root.addEventListener('storage',event=>{if(event.key===root.SkyAppearance.KEY)panel.reload();});
  root.addEventListener('pagehide',()=>panel.dispose(),{once:true});
})(window);
