(function(root){
  'use strict';
  // Use core DOM operations also available in simulator webviews.
  function domAppend(parent,...nodes){for(const node of nodes)parent.appendChild(node);}
  function domPrepend(parent,...nodes){const first=parent.firstChild;for(const node of nodes)parent.insertBefore(node,first);}
  const TABS = [
    {id:'route', title:'Маршрут', short:'План', description:'Аэропорты, контрольные точки и проверка готовности.'},
    {id:'aircraft', title:'Самолёт', short:'Борт', description:'Модель, время в пути, топливо и масса.'},
    {id:'library', title:'Библиотека', short:'Архив', description:'Сохранённые маршруты, профили и резервная копия.'},
    {id:'simulator', title:'MSFS', short:'MSFS', description:'Передача маршрута, дозаправка и состояние операций.'}
  ];
  let workbenchCount = 0;
  function text(el,value){
    const valueString = String(value ?? '');
    if (el.textContent !== valueString) el.textContent = valueString;
  }
  function element(doc, tag, className, value){
    const item = doc.createElement(tag);
    if(className) item.className = className;
    if(value !== undefined) text(item,value);
    return item;
  }
  function nextTab(order,id,key){
    const current=order.indexOf(id);
    if(current<0 || !order.length) return null;
    switch(key){
      case 'ArrowRight':
      case 'ArrowDown':
        return order[(current+1)%order.length];
      case 'ArrowLeft':
      case 'ArrowUp':
        return order[(current+order.length-1)%order.length];
      case 'Home':
        return order[0];
      case 'End':
        return order[order.length-1];
      default:
        return null;
    }
  }
  function mount(aside, host, options={}){
    const doc=aside.ownerDocument;
    const prefix='sky-workbench-'+(++workbenchCount);
    const buttons=new Map();
    const panels=new Map();
    const indicators=new Map();
    const handlers=[];
    let active='route';
    let disposed=false;
    const tablist=element(doc,'div','sky-workbench-tabs');
    tablist.setAttribute('role','tablist');
    tablist.setAttribute('aria-label','Разделы SkyRoute');
    const sections=element(doc,'div','sky-workbench-panels');
    const header=element(doc,'header','sky-workbench-title');
    const heading=element(doc,'h2','',TABS[0].title);
    const description=element(doc,'p','sky-kicker',TABS[0].description);
    domAppend(header,heading,description);
    for(const tab of TABS){
      const panel=element(doc,'section','sky-workbench-panel');
      panel.id=prefix+'-panel-'+tab.id;
      panel.setAttribute('role','tabpanel');
      panel.setAttribute('aria-labelledby',prefix+'-tab-'+tab.id);
      panel.dataset.pane=tab.id;
      panel.tabIndex=0;
      const button=element(doc,'button','sky-workbench-tab');
      button.type='button';
      button.id=prefix+'-tab-'+tab.id;
      button.dataset.tab=tab.id;
      button.setAttribute('role','tab');
      button.setAttribute('aria-label',tab.title);
      button.setAttribute('aria-controls',panel.id);
      button.title=tab.title;
      const label=element(doc,'span','sky-workbench-tab-label',tab.title);
      label.dataset.short=tab.short;
      const indicator=element(doc,'span','sky-workbench-indicator');
      indicator.hidden=true;
      indicator.setAttribute('aria-hidden','true');
      domAppend(button,label,indicator);
      buttons.set(tab.id,button);
      panels.set(tab.id,panel);
      indicators.set(tab.id,indicator);
      domAppend(tablist,button);
      domAppend(sections,panel);
    }
    const original=Array.from(aside.children);
    domPrepend(aside,tablist,header,sections);
    const moved=new Set();
    function locate(selectors){
      const result=[];
      for(const selector of selectors||[]){
        for(const node of Array.from(host.querySelectorAll(selector))){
          if(!moved.has(node)){
            result.push(node);
            moved.add(node);
          }
        }
      }
      return result;
    }
    if(options.parts){
      for(const tab of TABS){
        if(tab.id!=='route') domAppend(panels.get(tab.id),...locate(options.parts[tab.id]));
      }
      domAppend(panels.get('route'),...original.filter(node=>!moved.has(node)));
    }else{
      domAppend(panels.get('route'),...original);
    }
    function listen(target,name,handler,settings){
      target.addEventListener(name,handler,settings);
      handlers.push(()=>target.removeEventListener(name,handler,settings));
    }
    function show(id,{focus=false,emit=true}={}){
      if(disposed||!panels.has(id))return false;
      const previous=active;
      const old=panels.get(previous);
      const shouldFocus=focus||(previous!==id&&old.contains(doc.activeElement));
      active=id;
      for(const tab of TABS){
        const selected=tab.id===id;
        const button=buttons.get(tab.id);
        panels.get(tab.id).hidden=!selected;
        button.setAttribute('aria-selected',String(selected));
        button.tabIndex=selected?0:-1;
      }
      const tab=TABS.find(x=>x.id===id);
      text(heading,tab.title);
      text(description,tab.description);
      aside.dataset.activePane=id;
      if(shouldFocus){
        try{buttons.get(id).focus({preventScroll:true});}
        catch(_){buttons.get(id).focus();}
      }
      if(emit&&id!==previous)options.onChange?.(id,previous);
      return true;
    }
    function highlight(id,tone,label){
      const indicator=indicators.get(id);
      const button=buttons.get(id);
      if(!indicator||!button)return;
      indicator.hidden=!tone;
      indicator.dataset.tone=tone||'';
      const tab=TABS.find(t=>t.id===id);
      button.title=label?tab.title+' · '+label:tab.title;
      button.setAttribute('aria-description',label||tab.description);
    }
    function focusWithin(id,selector){
      if(!show(id))return false;
      const item=selector?panels.get(id).querySelector(selector):panels.get(id);
      if(!item||item.hidden||item.disabled)return false;
      item.focus();
      return true;
    }
    for(const [id,button] of buttons){
      listen(button,'click',()=>show(id));
      listen(button,'keydown',event=>{
        if(event.altKey||event.ctrlKey||event.metaKey)return;
        const to=nextTab(TABS.map(t=>t.id),id,event.key);
        if(!to)return;
        event.preventDefault();
        show(to,{focus:true});
      });
    }
    listen(host,'keydown',event=>{
      if(!event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)return;
      if(event.target?.closest?.('input,select,textarea,[contenteditable=true]'))return;
      const match=/^[1-4]$/.exec(event.key);
      if(!match)return;
      event.preventDefault();
      show(TABS[Number(match[0])-1].id,{focus:true});
    });
    const quick=element(doc,'div','sky-workbench-shortcuts');
    domAppend(quick,element(doc,'span','sky-kicker','Alt + 1–4 · разделы'));
    domAppend(aside,quick);
    show('route',{emit:false});
    return {
      show,
      highlight,
      focusWithin,
      current:()=>active,
      panel:id=>panels.get(id),
      dispose(){
        if(disposed)return;
        disposed=true;
        for(const unsubscribe of handlers)unsubscribe();
        handlers.length=0;
      }
    };
  }
  const api={mount,nextTab};
  root.SkyWorkbench=api;
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(globalThis);
