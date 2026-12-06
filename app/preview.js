(function(){
  'use strict';
  const panel=document.querySelector('#skyroute');
  try{
    if(!Array.isArray(globalThis.SkyWorld?.airports)||!globalThis.SkyWorld.airports.length)
      throw Error('Нет офлайн-базы карты и аэропортов.');
    SkyUI.mount(panel,{world:SkyWorld});
  }catch(error){
    panel.classList.add('sky-shell');
    panel.textContent='Не удалось открыть SkyRoute. '+(error instanceof Error?error.message:'Открой свежую копию программы.');
    console.error(error);
  }
})();
