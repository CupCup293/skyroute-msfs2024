'use strict';
function service(request=globalThis.fetch,now=Date.now){
  let next=0;
  return async point=>{
    const {lat,lon}=point||{};
    if(!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180)
      return {error:'Некорректный центр схемы.'};
    if(now()<next)return {error:'Повтори через 30 секунд.'};
    next=now()+30000;
    const around='(around:5500,'+lat.toFixed(5)+','+lon.toFixed(5)+')';
    const query='[out:json][timeout:20];(way["aeroway"~"^(taxiway|taxilane|parking_position|runway)$"]'+around+
      ';node["aeroway"~"^(gate|parking_position|holding_position)$"]'+around+';);(._;>;);out body;';
    try{
      const response=await request('https://overpass-api.de/api/interpreter',{
        method:'POST',redirect:'error',signal:AbortSignal.timeout(26000),
        headers:{'User-Agent':'SkyRoute/0.13.0 (+https://github.com/CupCup293/skyroute-msfs2024)',
          'Content-Type':'application/x-www-form-urlencoded'},body:'data='+encodeURIComponent(query)
      });
      if(!response.ok)throw Error();
      const parts=[];let size=0;
      for await(const part of response.body){
        size+=part.length;
        if(size>8388608)return {error:'Схема больше 8 МиБ.'};
        parts.push(part);
      }
      return {data:JSON.parse(Buffer.concat(parts).toString('utf8'))};
    }catch{return {error:'Overpass недоступен. Попробуй позже или выбери JSON.'};}
  };
}
module.exports={service};
