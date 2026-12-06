(function(root){
  'use strict';
  const maxBytes=256*1024;
  function readDms(raw,latitude){
    const limit=latitude?90:180;
    const pattern=/^([NSEW])\s*(\d{1,3})\s*[°*]\s*(\d{1,2})\s*['′’]\s*(\d{1,2}(?:\.\d+)?)\s*["″”]$/i;
    const match=String(raw).trim().match(pattern);
    if(!match)throw Error('Не удалось прочитать координаты точки в PLN.');
    const [,side,d,m,s]=match;
    if(!(latitude?/^[NS]$/i:/^[EW]$/i).test(side)||+m>=60||+s>=60||+d>limit||
       (+d===limit&&(+m||+s)))throw Error('Координаты точки вне диапазона.');
    return (/[SW]/i.test(side)?-1:1)*(+d+(+m)/60+(+s)/3600);
  }
  function position(raw){
    const parts=raw.split(',');
    if(parts.length<2||parts.length>3)throw Error('Позиция точки PLN повреждена.');
    if(parts.length===3&&(!/^[+-]?0+(\.0+)?$/.test(parts[2].trim())))
      throw Error('Этот план содержит заданную высоту промежуточной точки. SkyRoute пока не переносит её.');
    return {lat:readDms(parts[0],true),lon:root.SkyRoute.wrapLon(readDms(parts[1],false))};
  }
  function read(xml,airportByCode,Parser=root.DOMParser){
    if(typeof xml!=='string'||xml.length>maxBytes||!xml.trim())throw Error('Файл PLN пуст или больше 256 КиБ.');
    if(/<!DOCTYPE|<!ENTITY/i.test(xml))throw Error('Этот PLN содержит запрещённое объявление XML.');
    if(typeof Parser!=='function')throw Error('Открытие PLN недоступно в этой среде.');
    const doc=new Parser().parseFromString(xml,'application/xml');
    const rt=doc.documentElement;
    if(!rt||doc.getElementsByTagName('parsererror').length||rt.tagName!=='SimBase.Document'||rt.namespaceURI)
      throw Error('Ожидается корректный PLN для планшета MSFS 2024.');
    const list=(el,name)=>Array.from(el.children).filter(x=>x.tagName===name&&!x.namespaceURI);
    const only=(el,name,required=true)=>{
      const matches=list(el,name);
      if(matches.length>1||(required&&!matches.length))throw Error('В PLN неверное поле '+name+'.');
      return matches[0];
    };
    const text=(el,name)=>{
      const n=only(el,name);
      if(n.children.length)throw Error('В PLN неверное значение '+name+'.');
      return n.textContent.trim();
    };
    const allowed=(el,keys)=>{
      for(const field of el.children){
        if(!keys.includes(field.tagName)||field.namespaceURI){
          const name=String(field.tagName).slice(0,40);
          throw Error('В этом PLN есть неподдерживаемое поле: '+name+'. Маршрут не заменён.');
        }
      }
    };
    const flight=only(rt,'FlightPlan.FlightPlan');
    allowed(rt,['FlightPlan.FlightPlan']);
    const app=only(flight,'AppVersion');
    const version=text(app,'AppVersionMajor');
    if(!/^\d{1,3}$/.test(version)||Number(version)<12||rt.getAttribute('Type')==='AceXML')
      throw Error('Это старый формат PLN. Нужен файл из планшета MSFS 2024.');
    for(const name of ['DepartureDetails','ArrivalDetails','ApproachDetails']){
      const n=only(flight,name,false);
      if(n&&(n.children.length||n.textContent.trim()))
        throw Error('Этот PLN содержит полосу или процедуру SID, STAR или захода. SkyRoute пока не переносит их.');
    }
    allowed(flight,['DepartureID','DestinationID','Title','Descr','FPType','CruisingAlt','AppVersion',
      'DepartureDetails','ArrivalDetails','ApproachDetails','ATCWaypoint']);
    const fromCode=text(flight,'DepartureID').toUpperCase(),toCode=text(flight,'DestinationID').toUpperCase();
    const from=airportByCode.get(fromCode),to=airportByCode.get(toCode);
    if(!from||!to)throw Error('Аэропорт из PLN не найден в офлайн-базе: '+[!from&&fromCode,!to&&toCode].filter(Boolean).join(', ').slice(0,32)+'.');
    const altRaw=text(flight,'CruisingAlt'),rules=text(flight,'FPType').toUpperCase();
    if(!/^\+?\d{1,5}(?:\.0+)?$/.test(altRaw))throw Error('Не удалось прочитать крейсерскую высоту PLN.');
    const legs=list(flight,'ATCWaypoint');
    if(legs.length>root.SkyRoute.MAX_WAYPOINTS)throw Error('В PLN больше 60 промежуточных точек.');
    const via=legs.map(leg=>{
      if(text(leg,'ATCWaypointType')!=='User')
        throw Error('Этот PLN содержит радиомаяки, трассы или другие точки из навбазы. Поддерживаются только координатные точки.');
      allowed(leg,['ATCWaypointType','WorldPosition','ICAO']);
      return position(text(leg,'WorldPosition'));
    });
    const title=only(flight,'Title',false)?.textContent.trim().slice(0,60)||fromCode+' → '+toCode;
    const plan=root.SkyRoute.validate({from,to,via,rules,alt:Number(altRaw)});
    return {plan,title};
  }
  const api={read,readDms,maxBytes};
  root.SkyPln=api;
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(globalThis);
