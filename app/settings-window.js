(function(root){
  'use strict';
  let storage;try{storage=root.localStorage;}catch(_){}
  const host=root.document.querySelector('[data-settings-controls]');
  if(!host||!root.SkyAppearance)return;
  const panel=root.SkyAppearance.mount(host,{shell:root.document.body,storage});
  root.addEventListener('storage',event=>{if(event.key===root.SkyAppearance.KEY)panel.reload();});
  root.addEventListener('pagehide',()=>panel.dispose(),{once:true});
})(window);
