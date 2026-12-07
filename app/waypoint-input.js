(function(root){
  'use strict';
  // Only a primary mouse press on a waypoint belongs to this controller.
  // Empty-map clicks, touch, and middle-button pan go to the map controller.
  const START_DISTANCE=5;
  function mount(canvas,{hit,begin,preview,commit,cancel,tap,menu}){
    let gesture=null;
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
    }
    on(canvas,'pointerdown',event=>{
      if(gesture||event.button!==0||event.pointerType!=='mouse')return;
      const p=position(event);
      if(!inside(p))return;
      const point=hit(p);
      if(!point)return;
      // The map controller ignores this press. Take pointer capture and focus
      // here so Escape still cancels and the same press cannot pan the map.
      event.preventDefault();
      canvas.focus({preventScroll:true});
      gesture={id:event.pointerId,start:p,point,moving:false};
      try{canvas.setPointerCapture?.(event.pointerId);}catch(_){}
    });
    on(canvas,'pointermove',event=>{
      if(!gesture||gesture.id!==event.pointerId)return;
      const p=position(event);
      if(!(event.buttons&1)){abort();return;}
      if(!gesture.moving&&Math.hypot(p.x-gesture.start.x,p.y-gesture.start.y)>=START_DISTANCE){
        gesture.moving=true;
        canvas.dataset.waypointDrag='true';
        begin(gesture.point);
      }
      if(gesture.moving)preview(gesture.point,inside(p)?p:null);
    });
    on(canvas,'pointerup',event=>{
      if(!gesture||gesture.id!==event.pointerId)return;
      if(event.button!==0){abort();return;}
      const p=position(event),previous=finish();
      if(!inside(p)){if(previous.moving)cancel();return;}
      if(previous.moving)commit(previous.point,p);
      else tap?.(p);
    });
    on(canvas,'contextmenu',event=>{
      event.preventDefault();
      const p=position(event);
      if(gesture)return;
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
