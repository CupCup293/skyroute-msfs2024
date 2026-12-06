(function(root){
  'use strict';
  // Use core DOM operations also available in simulator webviews.
  function domAppend(parent,...nodes){for(const node of nodes)parent.appendChild(node);}
  function snapshot(plan,R){
    const from=plan.to,to=plan.alternate;
    if(!from||!to||from.code===to.code)return null;
    const nm=R.distance(from,to);
    if(!Number.isFinite(nm)||nm<0.05)return null;
    return {
      from:from.code,to:to.code,
      nm,
      course:Math.round(R.bearing(from,to))%360,
      start:from,point:to
    };
  }

  function fuelSettings(plan,settings,R){
    const a=snapshot(plan,R);
    return a?{...settings,alternate:a.nm}:settings;
  }

  function draw(ctx,alternate,projection,R,width,zoom){
    if(!alternate)return;
    const samples=R.greatCircle(alternate.start,alternate.point,zoom>18?8:30);
    ctx.save();
    ctx.beginPath();
    let last;
    for(const point of samples){
      const xy=projection(point.lat,point.lon);
      if(!last||Math.abs(last[0]-xy[0])>width*zoom/2)ctx.moveTo(...xy);
      else ctx.lineTo(...xy);
      last=xy;
    }
    ctx.lineJoin='round';
    ctx.lineCap='round';
    ctx.strokeStyle='#e7a868';
    ctx.lineWidth=1.6;
    if(ctx.setLineDash)ctx.setLineDash([6,5]);
    ctx.stroke();
    if(ctx.setLineDash)ctx.setLineDash([]);
    const [x,y]=projection(alternate.point.lat,alternate.point.lon);
    const r=6;
    ctx.beginPath();
    ctx.moveTo(x,y-r);
    ctx.lineTo(x+r,y);
    ctx.lineTo(x,y+r);
    ctx.lineTo(x-r,y);
    ctx.closePath();
    ctx.fillStyle='#19242c';
    ctx.strokeStyle='#e7a868';
    ctx.fill();
    ctx.stroke();
    ctx.font='600 11px "Segoe UI", Tahoma, sans-serif';
    ctx.lineWidth=3;
    ctx.strokeStyle='#172027';
    ctx.fillStyle='#efbe82';
    ctx.strokeText(alternate.to+' ALT',x+9,y-7);
    ctx.fillText(alternate.to+' ALT',x+9,y-7);
    ctx.restore();
  }

  function mount(host,callbacks){
    const R=callbacks.route;
    const doc=host.ownerDocument;
    const panel=doc.createElement('details');
    panel.className='sky-performance sky-alternate';
    const summary=doc.createElement('summary');
    summary.textContent='Запасной аэродром';
    const field=doc.createElement('div');
    field.className='sky-input';
    const label=doc.createElement('label');
    label.textContent='Код или название';
    const input=doc.createElement('input');
    input.type='text';
    input.autocomplete='off';
    input.placeholder='ICAO, IATA или название';
    domAppend(label,input);
    const choices=doc.createElement('div');
    choices.className='sky-options';
    domAppend(field,label,choices);
    const message=doc.createElement('p');
    message.className='sky-kicker';
    message.setAttribute('role','status');
    const actions=doc.createElement('div');
    actions.className='sky-actions';
    const clear=doc.createElement('button');
    clear.type='button';
    clear.textContent='Убрать запасной';
    const reveal=doc.createElement('button');
    reveal.type='button';
    reveal.textContent='Запасной на карте';
    domAppend(actions,clear,reveal);
    domAppend(panel,summary,field,message,actions);
    domAppend(host,panel);
    let search;

    function announce(text,error){
      message.textContent=text;
      message.dataset.error=String(Boolean(error));
    }

    function paint(plan){
      const a=snapshot(plan,R);
      clear.disabled=!plan.alternate;
      reveal.disabled=!a;
      summary.textContent=plan.alternate?'Запасной · '+plan.alternate.code:'Запасной аэродром';
      if(a){
        announce(a.from+' → '+a.to+' · '+a.nm.toFixed(1)+' NM. Расстояние учтено в топливе.');
      }else if(plan.alternate){
        announce('Выбери аэропорт прилёта, чтобы учесть запасной в расчёте.');
      }else{
        announce('Опционально. Расстояние и топливо до запасного считаются автоматически.');
      }
    }

    function pick(airport){
      const plan=callbacks.plan();
      if(plan.to?.code===airport.code){
        search.sync();
        announce('Запасной аэродром должен отличаться от аэропорта прилёта.',true);
        return;
      }
      callbacks.pick(airport);
    }

    search=root.SkyAirportSearch.mount(field,{
      label:'Запасные аэродромы',
      search:callbacks.search,
      read:()=>callbacks.plan().alternate,
      onPick:pick,
      onEditing(){}
    });
    function clearChoice(){callbacks.pick(null);}
    function showOnMap(){
      const a=snapshot(callbacks.plan(),R);
      if(a)callbacks.reveal(a.point);
    }
    clear.addEventListener('click',clearChoice);
    reveal.addEventListener('click',showOnMap);
    paint(callbacks.plan());
    return {
      render:paint,
      sync:()=>search.sync(),
      dispose(){
        search.dispose();
        clear.removeEventListener('click',clearChoice);
        reveal.removeEventListener('click',showOnMap);
      }
    };
  }

  const api={snapshot,fuelSettings,draw,mount};
  root.SkyAlternate=api;
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(globalThis);
