'use strict';

const path=require('node:path');
const fs=require('node:fs/promises');

const SCHEME='skyroute';
const HOST='desktop';
const HOME=SCHEME+'://'+HOST+'/index.html';
const SETTINGS=SCHEME+'://'+HOST+'/settings.html';

const assets=new Map([
  ['/index.html','text/html; charset=utf-8'],
  ['/settings.html','text/html; charset=utf-8'],
  ['/app/desk.css','text/css; charset=utf-8'],
  ['/app/style.css','text/css; charset=utf-8'],
  ['/app/appearance.css','text/css; charset=utf-8'],
  ['/app/nav-chrome.css','text/css; charset=utf-8'],
  ['/data/terrain.js','application/javascript; charset=utf-8'],
  ['/data/world.js','application/javascript; charset=utf-8'],
  ['/data/runways.js','application/javascript; charset=utf-8'],
  ['/data/map-geography.js','application/javascript; charset=utf-8']
]);

for(const name of [
  'route','flights','taxi','autoroute','journey','pilot','pilot-panel','ops','ops-panel','desk','pln','fuel','catalog','sim','workbench','map-input','map-layers','map-atlas','waypoint-edit','waypoint-input','appearance','settings-window',
  'diagnostics','route-review','airport-search','desktop-ui','alternate','desktop-chrome.generated','nav-chrome','arrival-view','ui','preview'
]){
  assets.set('/app/'+name+'.js','application/javascript; charset=utf-8');
}

const headers=Object.freeze({
  'Content-Security-Policy':[
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "connect-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-src 'none'",
    "frame-ancestors 'none'"
  ].join('; '),
  'Cross-Origin-Resource-Policy':'same-origin',
  'Referrer-Policy':'no-referrer',
  'X-Content-Type-Options':'nosniff'
});

function resolveAsset(raw){
  if(typeof raw!=='string'||raw.length>240)return null;
  let url;
  try{url=new URL(raw);}catch(_){return null;}
  if(url.protocol!==SCHEME+':'||url.hostname!==HOST||url.port||url.username||
      url.password||url.search||url.hash)return null;
  const canonical=SCHEME+'://'+HOST+url.pathname;
  if(raw!==canonical)return null;
  const mime=assets.get(url.pathname);
  return mime?{file:url.pathname.slice(1),mime}:null;
}

function isHome(raw){
  return raw===HOME;
}

function isAllowedSender(window,event){
  if(!window||window.isDestroyed()||!event?.senderFrame)return false;
  const contents=window.webContents;
  if(event.sender!==contents||event.senderFrame!==contents.mainFrame)return false;
  return isHome(event.senderFrame.url);
}

function handler(base){
  return async request=>{
    const loc=resolveAsset(request.url);
    if(!loc)return new Response('Not found',{status:404,headers});
    if(request.method!=='GET')return new Response('Method not allowed',{status:405,headers});
    try{
      const data=await fs.readFile(path.join(base,loc.file));
      return new Response(data,{status:200,headers:{...headers,'Content-Type':loc.mime}});
    }catch(_){
      return new Response('Asset unavailable',{status:404,headers});
    }
  };
}

function protectSession(session){
  session.setPermissionCheckHandler(()=>false);
  session.setPermissionRequestHandler((_contents,_permission,callback)=>callback(false));
  session.setDevicePermissionHandler?.(()=>false);
  session.webRequest.onBeforeRequest({
    urls:['http://*/*','https://*/*','ws://*/*','wss://*/*','file://*/*']
  },(_request,callback)=>callback({cancel:true}));
  // The trusted window saves through native dialogs instead of renderer downloads.
  session.on('will-download',event=>event.preventDefault());
}

function protectWindow(contents){
  contents.setWindowOpenHandler(()=>({action:'deny'}));
  contents.on('will-attach-webview',event=>event.preventDefault());
  contents.on('will-navigate',event=>event.preventDefault());
  contents.on('will-frame-navigate',event=>event.preventDefault());
  contents.on('will-redirect',event=>event.preventDefault());
}

module.exports={SCHEME,SETTINGS,HOST,HOME,resolveAsset,isHome,isAllowedSender,handler,protectSession,protectWindow};

