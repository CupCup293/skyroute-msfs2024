'use strict';

// Only the selected station leaves the app. No route, cookies or redirects.
function weatherService(request=globalThis.fetch,clock=Date.now){
  let nextRequest=0;
  return async code=>{
    if(typeof code!=='string'||!/^[A-Z0-9]{4}$/.test(code))return {status:'invalid'};
    const now=clock();
    if(now<nextRequest)return {status:'wait'};
    nextRequest=now+10000;
    try{
      const response=await request('https://aviationweather.gov/api/data/metar?format=json&ids='+code,{
        redirect:'error',signal:AbortSignal.timeout(8000),headers:{'User-Agent':'SkyRoute-MSFS2024/0.10.0'}
      });
      if(response.status===204)return {status:'empty'};
      if(!response.ok)return {status:'error'};
      const reports=await response.json();
      const item=reports.find(r=>r.icaoId===code&&typeof r.rawOb==='string'&&r.rawOb.length<=1024);
      if(!item)return {status:'empty'};
      const age=clock()-Number(item.obsTime)*1000;
      if(!Number.isFinite(age)||age>7200000||age< -300000)return {status:'stale'};
      return {status:'ok',raw:item.rawOb};
    }catch{return {status:'error'};}
  };
}
module.exports={weatherService};
