'use strict';
const base='http://127.0.0.1:8086/api/v1';
const names=['sim/flightmodel/position/latitude','sim/flightmodel/position/longitude','sim/flightmodel/position/true_psi',
  'sim/flightmodel/position/groundspeed','sim/flightmodel/position/elevation',
  'sim/flightmodel/position/y_agl','sim/time/paused','sim/time/total_flight_time_sec'];
function createReader(fetcher=globalThis.fetch){
  let ids=null, pending=null;
  async function get(path){
    const res=await fetcher(base+path,{method:'GET',headers:{Accept:'application/json','Content-Type':'application/json'},
      redirect:'error',signal:AbortSignal.timeout(1400)});
    if(!res.ok)throw Error('X-Plane HTTP '+res.status);
    const length=Number(res.headers.get('content-length'));
    if(length>65536)throw Error('X-Plane response too large');
    const text=await res.text();
    if(text.length>65536)throw Error('X-Plane response too large');
    return JSON.parse(text).data;
  }
  async function sample(){
    try{
      if(!ids){
        const filter=new URLSearchParams();
        for(const name of names)filter.append('filter[name]',name);
        const data=await get('/datarefs?'+filter);
        if(!Array.isArray(data))throw Error('X-Plane datarefs unavailable');
        ids=names.map(name=>data.find(item=>item?.name===name)?.id);
        if(!ids.slice(0,2).every(id=>Number.isSafeInteger(id)&&id>=0))throw Error('X-Plane datarefs unavailable');
      }
      const [lat,lon,azimuth,groundMps,mslM,aglM,paused,flightSec]=await Promise.all(ids.map((id,i)=>{
        if(!Number.isSafeInteger(id)||id<0)return null;
        const value=get('/datarefs/'+id+'/value');
        return i<2?value:value.catch(()=>null);
      }));
      if(!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180)
        throw Error('X-Plane position invalid');
      const heading=Number.isFinite(azimuth)?((azimuth%360)+360)%360:null;
      const bounded=(value,min,max)=>Number.isFinite(value)&&value>=min&&value<=max?value:null;
      return {lat,lon,heading,groundMps:bounded(groundMps,0,1800),mslM:bounded(mslM,-1500,100000),
        aglM:bounded(aglM,-10,100000),paused:paused===1,flightSec:bounded(flightSec,0,1e8)};
    }catch(_){ids=null;return null;}
  }
  return {read(){
    if(!pending)pending=sample().finally(()=>{pending=null;});
    return pending;
  }};
}
module.exports={createReader,names};
