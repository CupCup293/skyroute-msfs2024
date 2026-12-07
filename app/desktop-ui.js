(function(root){
  'use strict';
  const displayName={
    pln:'план PLN',
    backup:'резервную копию'
  };
  const buttonFor={
    'open-plan':'pln',
    'open-backup':'backup'
  };

  function isDesktop(bridge){
    return Boolean(bridge&&typeof bridge.open==='function'&&
      typeof bridge.save==='function'&&typeof bridge.info==='function');
  }

  function controller(bridge,callbacks){
    let disposed=false;
    let busy=false;
    let draining=false;
    let ready=false;
    let notified=false;
    let disconnect;
    const setState=callbacks?.state||(()=>{});
    const message=callbacks?.notice||(()=>{});

    function setBusy(value,kind){
      busy=value;
      if(!disposed)setState({busy,kind});
    }

    function reportError(error){
      if(disposed)return;
      const text=error instanceof Error?error.message:String(error||'');
      message(text||'Не удалось выполнить операцию с файлом.',true);
    }

    function validFile(reply){
      return reply?.status==='ok'&&Object.prototype.hasOwnProperty.call(displayName,reply.kind)&&
        typeof reply.text==='string'&&typeof reply.name==='string';
    }

    function stage(reply){
      if(!validFile(reply))throw Error('Получен неподдерживаемый тип файла.');
      if(reply.kind==='pln')callbacks.plan(reply.text);
      else callbacks.backup(reply.text);
    }

    async function open(kind){
      if(disposed||busy||!Object.prototype.hasOwnProperty.call(displayName,kind))return false;
      setBusy(true,kind);
      try{
        const reply=await bridge.open(kind);
        if(disposed||reply?.status==='cancelled')return false;
        if(!validFile(reply))throw Error(reply?.message||('Не удалось открыть '+displayName[kind]+'.'));
        stage(reply);
        return true;
      }catch(error){
        reportError(error);
        return false;
      }finally{
        setBusy(false);
        if(notified)void drain();
      }
    }

    async function save(kind,text,name){
      if(disposed||busy||!Object.prototype.hasOwnProperty.call(displayName,kind))return false;
      setBusy(true,kind);
      try{
        const reply=await bridge.save({kind,text,name});
        if(disposed||reply?.status==='cancelled')return false;
        if(reply?.status!=='ok')throw Error(reply?.message||('Не удалось сохранить '+displayName[kind]+'.'));
        return true;
      }catch(error){
        reportError(error);
        return false;
      }finally{
        setBusy(false);
        if(notified)void drain();
      }
    }

    async function drain(){
      if(disposed||!ready||busy||draining||typeof bridge.nextDocument!=='function')return;
      if(!callbacks.readyForIncoming())return;
      draining=true;
      notified=false;
      try{
        for(let i=0;i<6&&!disposed&&callbacks.readyForIncoming();i++){
          const next=await bridge.nextDocument();
          if(disposed||next?.status==='empty')break;
          if(next?.status==='blocked')break;
          if(next?.status==='error'){
            reportError(next.message);
            continue;
          }
          try{stage(next);}
          catch(error){reportError(error);}
        }
      }catch(error){
        reportError(error);
      }finally{
        draining=false;
      }
    }

    function activate(){
      if(ready||disposed)return;
      ready=true;
      disconnect=bridge.onMenu?.(name=>{
        if(disposed)return;
        if(name==='pending-document'){
          notified=true;
          void drain();
          return;
        }
        if(Object.prototype.hasOwnProperty.call(buttonFor,name)){
          // Use the ordinary interface actions, so buttons and menu agree.
          callbacks.openAction(buttonFor[name]);
        }else if(name==='save-plan'){
          callbacks.exportAction('pln');
        }else if(name==='save-backup'){
          callbacks.exportAction('backup');
        }else if(name==='fit-map'){
          callbacks.fit();
        }
      });
      Promise.resolve(bridge.info()).then(info=>{
        if(!disposed&&info?.status==='ok')callbacks.info?.(info);
      }).catch(reportError);
      void drain();
    }

    return {
      open,save,activate,drain,
      dispose(){
        disposed=true;
        if(typeof disconnect==='function')disconnect();
      }
    };
  }

  const api={isDesktop,controller};
  root.SkyDesktopUI=api;
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(globalThis);
