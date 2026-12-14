'use strict';
function service(request=globalThis.fetch,now=Date.now){
  let next=0;
  return async id=>{
    if(typeof id!=='string'||!/^\d{1,10}$/.test(id))return {error:'Введи числовой Pilot ID.'};
    if(now()<next)return {error:'Повтори запрос через 10 секунд.'};
    next=now()+10000;
    try{
      const response=await request('https://www.simbrief.com/api/xml.fetcher.php?userid='+id+'&json=1',
        {redirect:'error',signal:AbortSignal.timeout(12000),headers:{'User-Agent':'SkyRoute/0.12.0'}});
      if(!response.ok)throw Error();
      const parts=[];
      let size=0;
      for await(const chunk of response.body){
        size+=chunk.length;
        if(size>8388608)return {error:'OFP превышает 8 МиБ.'};
        parts.push(chunk);
      }
      const data=JSON.parse(Buffer.concat(parts).toString('utf8'));
      if(!data.origin||!data.destination)return {error:'Проверь Pilot ID и создай рейс в SimBrief.'};
      const {origin,destination,alternate,general,navlog,params,fuel}=data;
      return {data:{origin,destination,alternate,general,navlog,params,fuel}};
    }catch{return {error:'Не удалось получить OFP. Проверь сеть или открой JSON.'};}
  };
}
module.exports={service};
