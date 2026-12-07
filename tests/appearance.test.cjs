'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const appearance=require('../app/appearance.js');

function storage(seed){
  let bytes=seed;
  return {getItem:()=>bytes,setItem:(key,content)=>{assert.equal(key,appearance.KEY);bytes=content;}};
}
test('appearance normalizes unsupported values and survives untrusted storage',()=>{
  assert.deepEqual(appearance.load(storage('{bad')),appearance.defaults);
  assert.deepEqual(appearance.load(storage('{"theme":"light","basemap":"fake"}')),
    {theme:'light',basemap:'navigation'});
  assert.deepEqual(appearance.load({getItem(){throw Error('disabled');}}),appearance.defaults);
  assert.doesNotThrow(()=>appearance.save({setItem(){throw Error('disabled');}},appearance.defaults));
  const memory=storage();
  appearance.save(memory,{theme:'system',basemap:'terrain',extra:42});
  assert.deepEqual(appearance.load(memory),{theme:'system',basemap:'terrain'});
});
test('explicit theme overrides the system color scheme',()=>{
  assert.equal(appearance.resolveTheme('dark',true),'dark');
  assert.equal(appearance.resolveTheme('light',false),'light');
  assert.equal(appearance.resolveTheme('system',true),'light');
  assert.equal(appearance.resolveTheme('system',false),'dark');
});

test('settings apply independently, follow the OS and remove listeners on dispose',()=>{
  let listener,mediaRemovals=0;
  const media={
    matches:false,
    addEventListener(type,fn){assert.equal(type,'change');listener=fn;},
    removeEventListener(type,fn){assert.equal(type,'change');assert.equal(fn,listener);listener=null;mediaRemovals++;}
  };
  const doc={defaultView:{matchMedia(query){assert.equal(query,'(prefers-color-scheme: light)');return media;}},
    createElement(tag){
      return {
        tag,ownerDocument:doc,attributes:new Map(),children:[],handlers:new Map(),
        setAttribute(key,value){this.attributes.set(key,value);},
        appendChild(el){el.parentNode=this;this.children.push(el);},
        removeChild(el){this.children.splice(this.children.indexOf(el),1);el.parentNode=null;},
        addEventListener(name,fn){this.handlers.set(name,fn);},
        removeEventListener(name,fn){assert.equal(this.handlers.get(name),fn);this.handlers.delete(name);}
      };
    }
  };
  const mount=doc.createElement('section'), shell=doc.createElement('main');
  const persisted=storage('{"theme":"system","basemap":"terrain"}'),changes=[];
  const ui=appearance.mount(mount,{shell,storage:persisted,onChange:(...args)=>changes.push(args)});
  assert.equal(shell.attributes.get('data-sky-theme'),'dark');
  assert.equal(shell.attributes.get('data-sky-basemap'),'terrain');
  assert.equal(changes.length,0);
  media.matches=true;listener();
  assert.equal(shell.attributes.get('data-sky-theme'),'light');
  assert.deepEqual(changes[0],[{theme:'system',basemap:'terrain'},'light']);
  const mapSelect=mount.children[0].children[1].children[1];
  mapSelect.value='minimal';mapSelect.handlers.get('change')();
  assert.deepEqual(appearance.load(persisted),{theme:'system',basemap:'minimal'});
  const reset=mount.children[0].children[3];
  reset.handlers.get('click')();
  assert.deepEqual(ui.read(),appearance.defaults);
  assert.equal(shell.attributes.get('data-sky-theme'),'dark');
  assert.equal(reset.disabled,true);
  ui.dispose();ui.dispose();
  assert.equal(mediaRemovals,1);
  assert.equal(mount.children.length,0);
  assert.equal(ui.update({theme:'light'}),false);
});
