(function(root){
  'use strict';
  // This controller only owns the secondary button. The primary button,
  // touch pinch, and middle-button pan stay with the regular map controller.
  const START_DISTANCE=5;
  function mount(canvas,{hit,begin,preview,commit,cancel,menu}){
    let gesture=null,ignoreContextUntil=0,ignoreContextAt=null;
    const host=canvas.ownerDocument.defaultView;
    const cleanups=[];
    function on(target,name,handler,options){
      target.addEventListener(name,handler,options);
      cleanups.push(()=>target.removeEventListener(name,handler,options));
    }
    function position(event){
      const box=canvas.getBoundingClientRect();
      return {x:event.clientX-box.left,y:event.clientY-box.top,w:box.width,h:box.height};
    }
    const inside=p=>p.w>1&&p.h>1&&p.x>=0&&p.x<=p.w&&p.y>=0&&p.y<=p.h;
    function remember(p){
      ignoreContextUntil=Date.now()+350;
      ignoreContextAt=p;
    }
    function finish(){
      const previous=gesture;
      if(!previous)return null;
      gesture=null;
      delete canvas.dataset.waypointDrag;
      try{
        if(canvas.hasPointerCapture?.(previous.id))canvas.releasePointerCapture(previous.id);
      }catch(_){}
      return previous;
    }
    function abort(){
      const previous=finish();
      if(previous?.moving)cancel();
      if(previous)remember(previous.last);
    }
    on(canvas,'pointerdown',event=>{
      if(gesture||event.button!==2||event.pointerType==='touch')return;
      // A new physical click must not inherit suppression from a previous drag.
      ignoreContextAt=null;
      const p=position(event);
      if(!inside(p))return;
      const point=hit(p);
      if(!point)return;
      event.preventDefault();
      gesture={id:event.pointerId,start:p,last:p,point,moving:false};
      try{canvas.setPointerCapture?.(event.pointerId);}catch(_){}
    });
    on(canvas,'pointermove',event=>{
      if(!gesture||gesture.id!==event.pointerId)return;
      const p=position(event);
      gesture.last=p;
      if(!(event.buttons&2)){abort();return;}
      if(!gesture.moving&&Math.hypot(p.x-gesture.start.x,p.y-gesture.start.y)>=START_DISTANCE){
        gesture.moving=true;
        canvas.dataset.waypointDrag='true';
        begin(gesture.point);
      }
      if(gesture.moving)preview(gesture.point,inside(p)?p:null);
    });
    on(canvas,'pointerup',event=>{
      if(!gesture||gesture.id!==event.pointerId||event.button!==2)return;
      const p=position(event),previous=finish();
      remember(p);
      if(!inside(p)){if(previous.moving)cancel();return;}
      if(previous.moving)commit(previous.point,p);
      else menu(p);
    });
    on(canvas,'contextmenu',event=>{
      event.preventDefault();
      const p=position(event);
      // Browsers disagree whether contextmenu fires before or after pointerup.
      if(gesture)return;
      if(ignoreContextAt&&Date.now()<ignoreContextUntil&&
          Math.hypot(p.x-ignoreContextAt.x,p.y-ignoreContextAt.y)<8){
        ignoreContextAt=null;return;
      }
      if(inside(p))menu(p);
    });
    for(const name of ['pointercancel','lostpointercapture']){
      on(canvas,name,event=>{if(gesture?.id===event.pointerId)abort();});
    }
    on(host,'blur',abort);
    on(canvas,'keydown',event=>{
      if(event.key==='Escape'&&gesture){
        event.preventDefault();event.stopImmediatePropagation();abort();
      }
    });
    return {busy:()=>Boolean(gesture),dispose(){abort();for(const clean of cleanups)clean();}};
  }
  root.SkyWaypointInput={mount};
  if(typeof module!=='undefined'&&module.exports)module.exports=root.SkyWaypointInput;
})(globalThis);
