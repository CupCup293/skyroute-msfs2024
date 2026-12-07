(function(root){
  'use strict';
  const CLICK_TOLERANCE=5;
  const TOUCH_TOLERANCE=9;
  const MIN_PINCH_DISTANCE=12;
  const MIN_ZOOM=1;
  const MAX_ZOOM=720;
  const MAX_PAN_LAT=88;

  function clamp(n,min,max){
    return Math.max(min,Math.min(max,n));
  }

  function midpoint(a,b){
    return {x:(a.x+b.x)/2,y:(a.y+b.y)/2};
  }

  function separation(a,b){
    return Math.hypot(a.x-b.x,a.y-b.y);
  }

  function panView(start,delta,width,wrapLongitude){
    const units=width*start.zoom/360;
    if(!Number.isFinite(units)||units<=0)return start;
    return {
      lat:clamp(start.lat+delta.y/units,-MAX_PAN_LAT,MAX_PAN_LAT),
      lon:wrapLongitude(start.lon-delta.x/units),
      zoom:start.zoom
    };
  }

  function pinchZoom(startZoom,startDistance,currentDistance,maxZoom=MAX_ZOOM){
    if(!Number.isFinite(startZoom)||!Number.isFinite(startDistance)||
       !Number.isFinite(currentDistance)||startDistance<MIN_PINCH_DISTANCE)return startZoom;
    return clamp(startZoom*currentDistance/startDistance,MIN_ZOOM,maxZoom);
  }

  function mount(canvas, geometry, controller){
    const pointers=new Map();
    const handlers=[];
    let drag=null;
    let pinch=null;
    let skipTap=false;
    let changed=false;
    let disposed=false;
    let wheelActive=false;

    function subscribe(name,handler,settings){
      canvas.addEventListener(name,handler,settings);
      handlers.push(()=>canvas.removeEventListener(name,handler,settings));
    }

    function point(event){
      const rect=canvas.getBoundingClientRect();
      return {x:event.clientX-rect.left,y:event.clientY-rect.top,w:rect.width,h:rect.height};
    }

    function sensible(p){
      return [p.x,p.y,p.w,p.h].every(Number.isFinite)&&p.w>1&&p.h>1;
    }

    function setCapture(id){
      try{canvas.setPointerCapture?.(id);}catch(_){}
    }

    function releaseCapture(id){
      try{
        if(canvas.hasPointerCapture?.(id))canvas.releasePointerCapture(id);
      }catch(_){}
    }

    function setHover(p){
      if(!p||!sensible(p)||p.x<0||p.y<0||p.x>p.w||p.y>p.h){
        controller.hover?.(null);
        return;
      }
      const world=geometry.toWorld(p.x,p.y,p.w,p.h);
      controller.hover?.({point:p,world});
    }

    function updateMode(){
      canvas.dataset.gesture=pinch?'pinch':drag?.canPan&&drag.moved?'pan':'';
    }

    function startDrag(id,p,{canTap,canPan}){
      const view=controller.readView();
      drag={id,start:p,view,moved:!canTap,canPan};
      updateMode();
    }

    function startPinch(){
      const [a,b]=Array.from(pointers.values());
      const center=midpoint(a,b);
      const distance=separation(a,b);
      drag=null;
      skipTap=true;
      pinch={
        start:null,
        ids:[a.id,b.id]
      };
      if(distance>=MIN_PINCH_DISTANCE){
        pinch.start={
          distance,
          anchor:geometry.toWorld(center.x,center.y,a.w,a.h),
          zoom:controller.readView().zoom
        };
      }
      updateMode();
    }

    function change(next){
      const previous=controller.readView();
      if(previous.lat===next.lat&&previous.lon===next.lon&&previous.zoom===next.zoom)return;
      changed=true;
      controller.applyView(next);
    }

    function commit(){
      if(changed){
        changed=false;
        controller.commitView?.();
      }
    }

    subscribe('pointerdown',event=>{
      const middle=event.button===1&&event.pointerType==='mouse';
      if(disposed||event.defaultPrevented||(!middle&&event.button!==0)||pointers.has(event.pointerId))return;
      if(pointers.size>=2)return;
      if(pointers.size&&(event.pointerType!=='touch'||
        Array.from(pointers.values()).some(p=>p.type!=='touch')))return;
      const p=point(event);
      if(!sensible(p))return;
      if(middle)event.preventDefault();
      if(!pointers.size){
        wheelActive=false;
        changed=false;
        skipTap=false;
        controller.interruptZoom?.();
      }
      p.id=event.pointerId;
      p.type=event.pointerType;
      pointers.set(p.id,p);
      setCapture(p.id);
      if(pointers.size===2)startPinch();
      else startDrag(p.id,p,{canTap:!middle,canPan:middle||p.type!=='mouse'});
    });

    subscribe('pointermove',event=>{
      if(disposed)return;
      const p=point(event);
      if(!sensible(p))return;
      const prior=pointers.get(event.pointerId);
      if(prior)pointers.set(event.pointerId,{...p,id:prior.id,type:prior.type});
      if(!prior){
        if(!pointers.size)setHover(p);
        return;
      }
      if(pinch){
        const [a,b]=pinch.ids.map(id=>pointers.get(id));
        if(!a||!b)return;
        const center=midpoint(a,b);
        const distance=separation(a,b);
        if(!pinch.start){
          if(distance>=MIN_PINCH_DISTANCE)startPinch();
          return;
        }
        const level=pinchZoom(pinch.start.zoom,pinch.start.distance,distance,geometry.maxZoom);
        const next=geometry.centerOn(pinch.start.anchor,center.x,center.y,p.w,p.h,level);
        change({...next,zoom:level});
        controller.hover?.(null);
        return;
      }
      if(!drag||drag.id!==event.pointerId)return;
      const delta={x:p.x-drag.start.x,y:p.y-drag.start.y};
      const threshold=prior.type==='touch'?TOUCH_TOLERANCE:CLICK_TOLERANCE;
      if(!drag.moved&&Math.hypot(delta.x,delta.y)<threshold){
        setHover(p);
        return;
      }
      drag.moved=true;
      updateMode();
      if(drag.canPan)change(panView(drag.view,delta,p.w,geometry.wrapLongitude));
      if(prior.type==='mouse')setHover(p);
      else controller.hover?.(null);
    });

    function up(event,cancelled){
      const id=event.pointerId;
      if(!pointers.has(id))return;
      const beforeDrag=drag;
      const hadPinch=Boolean(pinch);
      const p=point(event);
      pointers.delete(id);
      releaseCapture(id);
      if(cancelled)skipTap=true;
      if(hadPinch){
        skipTap=true;
        pinch=null;
        if(pointers.size){
          const remaining=Array.from(pointers.values())[0];
          startDrag(remaining.id,remaining,{canTap:false,canPan:true});
        }else drag=null;
      }else drag=null;
      if(!pointers.size){
        commit();
        if(!cancelled&&!skipTap&&beforeDrag&&!beforeDrag.moved&&sensible(p)&&
          p.x>=0&&p.x<=p.w&&p.y>=0&&p.y<=p.h){
          controller.tap(p);
        }
        if(cancelled||event.pointerType==='touch')controller.hover?.(null);
        skipTap=false;
      }
      updateMode();
    }

    subscribe('pointerup',event=>up(event,false));
    subscribe('pointercancel',event=>up(event,true));
    subscribe('lostpointercapture',event=>up(event,true));
    subscribe('pointerleave',()=>{
      if(!pointers.size)controller.hover?.(null);
    });

    subscribe('wheel',event=>{
      if(disposed||pointers.size||!event.deltaY||event.ctrlKey||event.metaKey)return;
      const p=point(event);
      if(!sensible(p))return;
      event.preventDefault();
      wheelActive=true;
      controller.zoom(geometry.wheelZoom(event.deltaY,event.deltaMode,p.h),[p.x,p.y]);
    },{passive:false});

    subscribe('keydown',event=>{
      if(disposed||event.ctrlKey||event.metaKey||event.altKey||pointers.size)return;
      if(event.key==='+'||event.key==='='||event.key==='-'){
        event.preventDefault();
        controller.zoom(event.key==='-'?1/1.35:1.35);
        return;
      }
      if(event.key==='Home'){
        event.preventDefault();
        controller.fit?.();
        return;
      }
      const offset={
        ArrowLeft:[1,0],
        ArrowRight:[-1,0],
        ArrowUp:[0,1],
        ArrowDown:[0,-1]
      }[event.key];
      if(!offset)return;
      const rect=canvas.getBoundingClientRect();
      if(rect.width<2||rect.height<2)return;
      event.preventDefault();
      if(wheelActive){
        controller.interruptZoom?.();
        wheelActive=false;
      }
      const step=event.shiftKey?96:42;
      const delta={x:offset[0]*step,y:offset[1]*step};
      change(panView(controller.readView(),delta,rect.width,geometry.wrapLongitude));
      controller.hover?.(null);
      commit();
    });

    return {
      busy:()=>pointers.size>0,
      dispose(){
        if(disposed)return;
        disposed=true;
        for(const dismiss of handlers)dismiss();
        for(const id of pointers.keys())releaseCapture(id);
        pointers.clear();
        drag=null;
        pinch=null;
        canvas.dataset.gesture='';
      }
    };
  }
  const api={mount,panView,pinchZoom};
  root.SkyMapInput=api;
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(globalThis);
