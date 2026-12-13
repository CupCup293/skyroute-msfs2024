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
  function connect(el,{on,storage,cleanups}) {
    const find=selector=>el.querySelector(selector);
    const panel=find('.sky-panel');
    for (const tab of panel.querySelectorAll('[data-tab]')) {
      tab.insertAdjacentHTML('afterbegin',root.SkyRouteNavChrome.icons[tab.dataset.tab]);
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
    on(el,'keydown',event=>{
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
      const max=Math.max(150,Math.floor(column.clientHeight*.60));
      return {min:150,max};
    }
    function sync(){
      const {min,max}=limits();
      if(preferred)column.style.setProperty('--nav-plan-height',Math.min(preferred,max)+'px');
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
  }
  root.SkyNavChrome = { mount, connect, maxZoom };
})(globalThis);
