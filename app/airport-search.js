(function(root){
  'use strict';
  // Use core DOM operations also available in simulator webviews.
  function domReset(parent,...nodes){while(parent.firstChild)parent.removeChild(parent.firstChild);for(const node of nodes)parent.appendChild(node);}
  let serial=0;
  function cleanQuery(value){
    return String(value||'').trim().replace(/\s+/gu,' ').slice(0,120);
  }

  function indexStep(length,index,direction){
    if(length<=0)return -1;
    if(index<0)return direction>0?0:length-1;
    return (index+direction+length)%length;
  }

  function mount(field,{search,read,onPick,onEditing,label}){
    const doc=field.ownerDocument;
    const input=field.querySelector('input');
    const list=field.querySelector('.sky-options');
    const id='sky-airport-search-'+(++serial);
    const cleanup=[];
    const memo=new Map();
    const cacheSize=30;
    let results=[];
    let active=-1;
    let editing=false;
    let disposed=false;

    list.id=id+'-list';
    list.setAttribute('role','listbox');
    list.setAttribute('aria-label',label);
    list.hidden=true;
    input.setAttribute('role','combobox');
    input.setAttribute('aria-autocomplete','list');
    input.setAttribute('aria-expanded','false');
    input.setAttribute('aria-controls',list.id);

    function subscribe(target,name,handler,settings){
      target.addEventListener(name,handler,settings);
      cleanup.push(()=>target.removeEventListener(name,handler,settings));
    }

    function display(a){
      return a?a.code+' · '+a.name:'';
    }

    function items(query){
      const key=query.toUpperCase();
      if(!key)return [];
      if(memo.has(key))return memo.get(key);
      const data=search(query);
      if(memo.size>=cacheSize)memo.delete(memo.keys().next().value);
      memo.set(key,data);
      return data;
    }

    function expanded(flag){
      list.hidden=!flag;
      input.setAttribute('aria-expanded',String(flag));
      if(!flag)input.removeAttribute('aria-activedescendant');
    }

    function updateFocus(index){
      active=index;
      const children=Array.from(list.children);
      for(const node of children){
        const selected=Number(node.dataset.option)===active;
        node.setAttribute('aria-selected',String(selected));
      }
      const node=children.find(item=>Number(item.dataset.option)===active);
      if(node){
        input.setAttribute('aria-activedescendant',node.id);
        const up=node.offsetTop;
        const down=up+node.offsetHeight;
        if(up<list.scrollTop)list.scrollTop=up;
        if(down>list.scrollTop+list.clientHeight)list.scrollTop=down-list.clientHeight;
      }else{
        input.removeAttribute('aria-activedescendant');
      }
    }

    function hide(){
      expanded(false);
      domReset(list);
      results=[];
      active=-1;
    }

    function close(reset){
      const wasEditing=editing;
      editing=false;
      hide();
      if(reset)input.value=display(read());
      if(wasEditing)onEditing(false);
    }

    function render(){
      const query=cleanQuery(input.value);
      results=items(query);
      const buttons=results.map((airport,index)=>{
        const option=doc.createElement('button');
        option.type='button';
        option.id=id+'-option-'+index;
        option.dataset.option=String(index);
        option.tabIndex=-1;
        option.setAttribute('role','option');
        option.setAttribute('aria-selected','false');
        option.textContent=display(airport);
        return option;
      });
      if(query&&!buttons.length){
        const message=doc.createElement('div');
        message.className='sky-airport-empty';
        message.setAttribute('role','status');
        message.textContent='Не найдено. Попробуй код ICAO, IATA или часть названия.';
        buttons.push(message);
      }
      domReset(list,...buttons);
      expanded(buttons.length>0);
      if(query&&results.length===1)updateFocus(0);
      else updateFocus(-1);
    }

    function choose(index){
      const selected=results[index];
      if(!selected)return;
      close(false);
      input.value=display(selected);
      onPick(selected);
    }

    subscribe(input,'input',()=>{
      if(!editing){editing=true;onEditing(true);}
      render();
    });
    subscribe(input,'keydown',event=>{
      if(event.isComposing)return;
      if(event.key==='Escape'){
        if(!editing)return;
        event.preventDefault();
        event.stopPropagation();
        close(true);
        return;
      }
      if(!editing||!results.length)return;
      if(event.key==='ArrowDown'||event.key==='ArrowUp'){
        event.preventDefault();
        updateFocus(indexStep(results.length,active,event.key==='ArrowDown'?1:-1));
      }else if(event.key==='Enter'){
        event.preventDefault();
        choose(Math.max(active,0));
      }
    });
    subscribe(list,'pointerdown',event=>{
      if(event.target?.closest?.('[data-option]'))event.preventDefault();
    });
    subscribe(list,'pointermove',event=>{
      const option=event.target?.closest?.('[data-option]');
      if(!option)return;
      const index=Number(option.dataset.option);
      if(index!==active)updateFocus(index);
    });
    subscribe(list,'click',event=>{
      const option=event.target?.closest?.('[data-option]');
      if(option)choose(Number(option.dataset.option));
    });
    subscribe(field,'focusout',event=>{
      if(field.contains(event.relatedTarget))return;
      // Promise jobs also run after the browser finishes moving focus.
      Promise.resolve().then(()=>{
        if(!disposed&&!field.contains(doc.activeElement))close(true);
      });
    });

    input.value=display(read());
    return {
      sync(){
        editing=false;
        hide();
        input.value=display(read());
      },
      dispose(){
        disposed=true;
        cleanup.forEach(remove=>remove());
        memo.clear();
      }
    };
  }

  const api={mount,cleanQuery,indexStep};
  root.SkyAirportSearch=api;
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(globalThis);
