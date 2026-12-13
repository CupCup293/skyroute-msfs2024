(function (root) {
  'use strict';
  const maxZoom = 2880;
  function mount(el) {
    const markup = root.SkyRouteNavChrome;
    if (!markup) return;
    const find = (selector) => el.querySelector(selector);
    const fragment = (html) => {
      const t = document.createElement('template');
      t.innerHTML = html;
      return t.content.firstElementChild;
    };

    // Preserve the planner's existing control selectors, labels and initial
    // state, and replace the elements before planner event binding.
    for (const [action, html] of Object.entries(markup.buttons)) {
      const before = find('[data-act="' + action + '"]');
      if (!before) continue;
      const after = fragment(html);
      for (const a of before.attributes) {
        if (a.name.startsWith('aria-') && a.name !== 'aria-label' ||
            a.name === 'disabled' || a.name === 'hidden') after.setAttribute(a.name, a.value);
      }
      after.classList.add(...before.classList);
      before.replaceWith(after);
    }

    const header = find('.sky-header');
    const actions = find('.sky-header-actions');
    const route = fragment(markup.groups.route);
    const map = fragment(markup.groups.map);
    const workspace = fragment(markup.groups.workspace);
    const zoom = fragment(markup.groups.zoom);
    route.append(find('[data-act=undo-route]'), find('[data-act=redo-route]'));
    find('.sky-header-history').replaceWith(route);
    map.append(find('[data-act=inspect-map]'), find('[data-act=map-menu]'),
      find('[data-map-layers]'));
    route.after(map);
    workspace.append(find('[data-act=dock-toggle]'), find('[data-act=appearance]'));
    map.after(workspace);
    for (const key of ['plus', 'minus', 'map-fit']) zoom.append(find('[data-act=' + key + ']'));
    zoom.classList.add('nav-map-zoom');
    find('.sky-map-coords').replaceWith(zoom);

    header.querySelector('h1').prepend(fragment(markup.icons.brand));
    const footer=fragment(markup.footer);
    const connection=find('[data-sim-link]');
    connection.classList.add('nav-sim');
    footer.append(...el.querySelectorAll('.sky-transfer-hint'),connection,find('[data-desktop-build]'));
    el.append(footer);
    actions.prepend(find('[data-file-menu]'),find('[data-view-menu]'));
    workspace.prepend(fragment(markup.focus));
    const layers=find('[data-map-layers] summary');
    layers.prepend(fragment(markup.icons.layers));
    const plan=find('.sky-bottom');
    plan.id='nav-plan';
    plan.before(fragment(markup.divider));
    for (const field of ['from','to']) {
      const row=find('[data-field='+field+']');
      row.querySelector('label').prepend(fragment(markup.icons[field]));
    }
    const swap=find('[data-act=reverse]');
    const pair=document.createElement('div');
    pair.className='nav-endpoints';
    const from=find('[data-field=from]');
    from.before(pair);
    pair.append(from,find('[data-field=to]'),swap);
    const hint=document.createElement('details');
    hint.className='nav-gestures';
    const caption=document.createElement('summary');
    caption.textContent='Управление картой';
    hint.append(caption,find('[data-out=hint]'));
    find('.sky-panel-actions').after(hint);
    find('.sky-map').append(fragment(markup.selection));
    find('[data-route-empty]').replaceChildren(fragment(markup.start));
    const elapsed=document.createElement('th');
    elapsed.textContent='От старта';
    elapsed.title='Расчётное время полёта от вылета до точки';
    find('.sky-legs thead tr').append(elapsed);
    for(const metric of ['time','fuel','weight']){
      const label=find('[data-brief='+metric+']').previousElementSibling;
      label.prepend(fragment(markup.icons[metric]));
    }
    find('[data-act=go-aircraft]').append(fragment(markup.icons.next));
    find('[data-route-settings] summary').prepend(fragment(markup.icons.rules));
    for(const menu of el.querySelectorAll('.sky-header-menu>summary'))menu.append(fragment(markup.icons.expand));
    const dock = find('.sky-panel');
    const heading = document.createElement('h2');
    heading.className = 'nav-dock-title';
    const dockIcon = find('[data-act=map-menu] svg');
    if (dockIcon) heading.append(dockIcon.cloneNode(true));
    heading.append('Аэродромы');
    dock.prepend(heading);
    const fit = find('[data-act=fit]');
    fit.hidden = true; // One fit control remains on the map in every size.
    el.dataset.navChrome = 'true';
  }
  function connect(el,{on,storage,cleanups,openEndpoint}) {
    const find=selector=>el.querySelector(selector);
    const panel=find('.sky-panel');
    for (const tab of panel.querySelectorAll('[data-tab]')) {
      tab.insertAdjacentHTML('afterbegin',root.SkyRouteNavChrome.icons[tab.dataset.tab]);
    }
    const markup=root.SkyRouteNavChrome;
    const checkpoint=find('.sky-route-check');
    const original=checkpoint.querySelector('.sky-route-airports');
    original.hidden=true;
    const title=document.createElement('span');
    title.className='nav-summary-title';
    title.textContent='План полёта';
    checkpoint.querySelector('.sky-route-check-head').prepend(title);
    checkpoint.querySelector('.sky-route-check-head').insertAdjacentHTML('afterend',markup.cityPair);
    const ends=['from','to'].map(key=>{
      const button=find('[data-endpoint='+key+']');
      on(button,'click',()=>openEndpoint(key,button));
      return {key,button,code:button.querySelector('strong')};
    });
    const readout=find('.nav-selection');
    const segmentName=find('[data-selected-name]');
    const segmentStats=find('[data-selected-stats]');
    const steps=Array.from(readout.querySelectorAll('[data-step]'));
    let current=-1;
    for(const step of steps)on(step,'click',()=>{
      const next=current+Number(step.dataset.step);
      const target=find('[data-point-index="'+next+'"]');
      if(!target)return;
      target.click();
      if(step.disabled)steps.find(item=>!item.disabled)?.focus({preventScroll:true});
    });
    const openFile=find('[data-open-file]');
    on(openFile,'click',()=>find('[data-act=pln-picker]').click());
    const rail=find('.sky-legs');
    const inspector=find('.sky-leg-inspector-title button');
    on(find('.nav-segment'),'click',()=>inspector.click());
    inspector.insertAdjacentHTML('afterbegin',markup.icons.locate);
    for(const details of panel.querySelectorAll('.sky-performance:not(.sky-alternate)>summary,.nav-gestures>summary')){
      details.insertAdjacentHTML('beforeend',markup.icons.expand);
    }
    function summary(plan){
      for(const {key,button,code} of ends){
        const airport=plan[key];
        const text=airport?.code||'Выбрать';
        if(code.textContent!==text)code.textContent=text;
        button.dataset.filled=String(Boolean(airport));
        button.title=airport?'Схема аэропорта '+text:key==='from'?'Выбрать вылет':'Выбрать прилёт';
        button.setAttribute('aria-label',button.title);
      }
    }
    function select(info,index,units){
      const leg=info.legs[index];
      const changed=current!==index;
      current=index;
      readout.hidden=!leg;
      if(!leg)return;
      steps[0].disabled=index===0;
      steps[1].disabled=index===info.legs.length-1;
      segmentName.textContent=leg.fromId?leg.fromId+' → '+leg.id:leg.id;
      const course=leg.trueCourse===null?'':String(leg.trueCourse).padStart(3,'0')+'° ист.  ·  ';
      segmentStats.textContent=leg.fromId?course+units.distance(leg.legDistance).toLocaleString('ru-RU',{maximumFractionDigits:1})+' '+units.distanceUnit:'Начало маршрута';
      if(changed){
        const row=rail.querySelector('tr[data-index="'+index+'"]');
        if(!row||!rail.clientHeight)return;
        const bounds=rail.getBoundingClientRect();
        const header=rail.querySelector('thead').offsetHeight;
        const box=row.getBoundingClientRect();
        if(box.top<bounds.top+header)rail.scrollTop+=box.top-bounds.top-header;
        else if(box.bottom>bounds.bottom)rail.scrollTop+=box.bottom-bounds.bottom;
      }
    }
    const tabs=new MutationObserver(()=>{panel.scrollTop=0;});
    tabs.observe(panel,{attributes:true,attributeFilter:['data-active-pane']});
    cleanups.push(()=>tabs.disconnect());

    const focus=find('.nav-focus');
    const dock=find('[data-act=dock-toggle]');
    const canvas=find('.sky-map > canvas');
    function mapOnly(active) {
      el.dataset.mapOnly=String(active);
      focus.setAttribute('aria-pressed',String(active));
      focus.title=active?'Вернуть панели (F9)':'Только карта (F9)';
      dock.setAttribute('aria-expanded',String(!active&&!panel.hidden));
      if(active)canvas.focus({preventScroll:true});
    }
    const isMapOnly=()=>el.dataset.mapOnly==='true';
    on(focus,'click',()=>mapOnly(!isMapOnly()));
    on(el.ownerDocument,'keydown',event=>{
      if(event.key==='F9'&&!event.ctrlKey&&!event.altKey&&!event.metaKey){
        event.preventDefault();
        if(!event.repeat)mapOnly(!isMapOnly());
      }else if(isMapOnly()&&(event.key==='Escape'||event.key==='F4'||
        event.ctrlKey&&event.code==='KeyK'||event.altKey&&/^[1-4]$/.test(event.key)))mapOnly(false);
    },true);
    on(el,'click',event=>{
      if(!isMapOnly())return;
      if(dock.contains(event.target)&&!panel.hidden)event.stopPropagation();
      if(event.target.closest('[data-act="dock-toggle"],[data-act="airport-search-open"],[data-act^="ctx-"],[data-act="send"],[data-act="pln-picker"]'))mapOnly(false);
    },true);

    const menus=[...el.querySelectorAll('.sky-header-menu,[data-map-layers],[data-sim-link]')];
    on(el,'pointerdown',event=>{
      for(const menu of menus)if(menu.open&&!menu.contains(event.target))menu.open=false;
    });
    const plan=find('.sky-bottom');
    const divider=find('.nav-plan-split');
    const column=find('.sky-map-column');
    const key='skyroute.plan-height.v1';
    let preferred,drag;
    try{
      const px=Number(storage?.getItem(key));
      if(Number.isFinite(px)&&px>=150)preferred=px;
    }catch(_){}
    function limits(){
      const min=column.clientWidth<756?198:150;
      const max=Math.max(min,Math.floor(column.clientHeight*.60));
      return {min,max};
    }
    function sync(){
      const {min,max}=limits();
      if(preferred)column.style.setProperty('--nav-plan-height',Math.max(min,Math.min(preferred,max))+'px');
      else column.style.removeProperty('--nav-plan-height');
      divider.setAttribute('aria-valuemin',min);
      divider.setAttribute('aria-valuemax',max);
      divider.setAttribute('aria-valuenow',Math.min(max,Math.max(min,plan.offsetHeight)));
    }
    function save(){
      try{
        if(preferred)storage?.setItem(key,String(preferred));
        else storage?.removeItem(key);
      }catch(_){}
    }
    function resize(px){
      const expand=find('[data-act=expand-waypoints]');
      if(expand.getAttribute('aria-pressed')==='true')expand.click();
      const {min,max}=limits();
      preferred=Math.max(min,Math.min(max,Math.round(px)));
      sync();
    }
    on(divider,'pointerdown',e=>{
      if(e.button!==0||drag)return;
      e.preventDefault();
      divider.focus({preventScroll:true});
      divider.setPointerCapture(e.pointerId);
      drag={id:e.pointerId,y:e.clientY,height:plan.offsetHeight};
    });
    on(divider,'pointermove',e=>{
      if(drag?.id===e.pointerId)resize(drag.height+drag.y-e.clientY);
    });
    on(divider,'lostpointercapture',()=>{drag=null;save();});
    on(divider,'dblclick',()=>{preferred=null;sync();save();});
    on(divider,'keydown',event=>{
      const height=plan.offsetHeight;
      const next={ArrowUp:height+16,ArrowDown:height-16,Home:limits().min,End:limits().max};
      if(!Object.hasOwn(next,event.key))return;
      event.preventDefault();resize(next[event.key]);save();
    });
    const observer=new ResizeObserver(sync);
    observer.observe(column);
    observer.observe(plan);
    cleanups.push(()=>observer.disconnect());
    sync();
    return {summary,select};
  }
  // Reserve labels for the current selection and endpoints before the other
  // fixes and the background airport layer compete for the same pixels.
  function placeLabels(ctx,nodes,occupied,collide,selected,w,h){
    const rank=node=>node.p===selected?0:node===nodes[0]||node===nodes.at(-1)?1:2;
    const visible=nodes.filter(({x,y})=>x>=0&&x<=w&&y>=0&&y<=h);
    visible.sort((a,b)=>rank(a)-rank(b));
    for(const {x,y} of visible)occupied.push({x:x-6,y:y-6,w:12,h:12});
    for(const node of visible){
      const {x,y,label}=node;
      const width=ctx.measureText(label).width+12;
      const choices=[[x+12,y-23],[x-width-12,y-23],[x+12,y+5],[x-width-12,y+5]]
        .map(([x,y])=>({x,y,w:width,h:20}))
        .filter(box=>box.x>=1&&box.y>=1&&box.x+box.w<w&&box.y+box.h<h);
      node.box=choices.find(box=>!occupied.some(other=>collide(box,other)));
      if(!node.box&&node.p===selected)node.box=choices[0];
      if(node.box)occupied.push(node.box);
    }
  }

  function selectionColor(theme){
    return theme==='graphite'?'#e9bd72':theme==='light'?'#005380':'#75c6ff';
  }

  // Circle, diamond and square keep the three roles distinguishable in
  // monochrome. Text and focus use the inbound segment's theme colour.
  function drawFix(ctx,node,plan,selected,theme){
    const {x,y,p,box,label}=node;
    const light=theme==='light';
    const ink=light?'#182d45':'#eef4ff';
    const paper=light?'#fff':theme==='graphite'?'#22221f':'#161b22';
    const active=p===selected;
    const accent=selectionColor(theme);
    const color=active?accent:p===plan.from?(light?'#167453':'#86d8bc'):ink;
    ctx.save();
    if(active){
      ctx.beginPath();ctx.arc(x,y,10.5,0,Math.PI*2);
      ctx.strokeStyle=accent;ctx.lineWidth=1.6;ctx.stroke();
    }
    ctx.beginPath();
    if(p===plan.from)ctx.arc(x,y,5.5,0,Math.PI*2);
    else if(p===plan.to)ctx.roundRect(x-5,y-5,10,10,2);
    else {
      ctx.moveTo(x,y-6);ctx.lineTo(x+6,y);ctx.lineTo(x,y+6);ctx.lineTo(x-6,y);ctx.closePath();
    }
    ctx.lineWidth=2;ctx.strokeStyle=paper;ctx.stroke();ctx.fillStyle=color;ctx.fill();
    ctx.fillStyle=paper;ctx.beginPath();ctx.arc(x,y,2,0,Math.PI*2);ctx.fill();
    if(box){
      ctx.beginPath();ctx.roundRect(box.x,box.y,box.w,box.h,5);
      ctx.fillStyle=paper;ctx.fill();
      ctx.strokeStyle=active?accent:light?'#afc3cf':'#495357';ctx.lineWidth=1;ctx.stroke();
      ctx.fillStyle=color;ctx.fillText(label,box.x+6,box.y+14);
    }
    ctx.restore();
  }

  // Trace the selected inbound leg using the same projected world copies
  // as the planner, including when a route crosses the date line.
  function highlightLeg(ctx,lines,theme) {
    const ink=selectionColor(theme);
    ctx.save();
    for(const line of lines){
      if(line.length<2)continue;
      ctx.beginPath();
      ctx.moveTo(...line[0]);
      let length=0;
      const distances=[0];
      for(let i=1;i<line.length;i++){
        const [x,y]=line[i];
        length+=Math.hypot(x-line[i-1][0],y-line[i-1][1]);
        distances.push(length);
        ctx.lineTo(x,y);
      }
      ctx.lineWidth=5.5;
      ctx.strokeStyle=theme==='light'?'#fff':'#111';
      ctx.stroke();
      ctx.lineWidth=3.25;ctx.strokeStyle=ink;ctx.stroke();
      if(length<54)continue;
      const mid=length*.5;
      const i=distances.findIndex(d=>d>=mid);
      const [x,y]=line[i-1];
      const dx=line[i][0]-x,dy=line[i][1]-y;
      const fraction=(mid-distances[i-1])/(distances[i]-distances[i-1]);
      ctx.save();
      ctx.translate(x+dx*fraction,y+dy*fraction);
      ctx.rotate(Math.atan2(dy,dx));
      ctx.beginPath();ctx.moveTo(-4,-5);ctx.lineTo(4,0);ctx.lineTo(-4,5);
      ctx.lineWidth=5;ctx.strokeStyle=theme==='light'?'#fff':'#111';ctx.stroke();
      ctx.lineWidth=2.5;ctx.strokeStyle=ink;ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
  }
  root.SkyNavChrome = { mount, connect, maxZoom, highlightLeg, placeLabels, drawFix };
})(globalThis);
