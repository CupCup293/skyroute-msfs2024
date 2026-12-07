'use strict';

const {airportCode,MAX_RUNWAYS}=require('../desktop/runway-channel-data.cjs');

const RADIANS=Math.PI/180;
const RADIUS=6378100;
const wrap=(angle,limit)=>((angle%limit)+limit)%limit;

function offset(lat,lon,bearing,meters){
  const phi=lat*RADIANS,theta=bearing*RADIANS,d=meters/RADIUS;
  const target=Math.asin(Math.max(-1,Math.min(1,Math.sin(phi)*Math.cos(d)+Math.cos(phi)*Math.sin(d)*Math.cos(theta))));
  const lambda=lon*RADIANS+Math.atan2(Math.sin(theta)*Math.sin(d)*Math.cos(phi),Math.cos(d)-Math.sin(phi)*Math.sin(target));
  return [target/RADIANS,wrap(lambda/RADIANS+180,360)-180];
}

function runwayStrip(raw,sdk){
  const {latitude:lat,longitude:lon,direction,length,width}=raw||{};
  if(![lat,lon,direction,length,width].every(Number.isFinite)||Math.abs(lat)>=90||Math.abs(lon)>180||
      direction<0||direction>360||length<1||length>20000||width<1||width>450)return null;
  const course=wrap(direction,360),reverse=wrap(course+180,360);
  const a=offset(lat,lon,reverse,length/2),b=offset(lat,lon,course,length/2);
  const names=String(raw.designation||'').split('-');
  function label(index,designator){
    const part=names[index]?.trim();
    if(!/^\d{1,2}[LRCWAB]?$/.test(part||''))return '';
    const number=parseInt(part,10);
    if(number<1||number>36)return '';
    const suffix=part.match(/[LRCWAB]$/)?.[0]||
      sdk.RunwayUtils?.getDesignatorLetter?.(designator)||'';
    return String(number).padStart(2,'0')+(/^[LRCWAB]$/.test(suffix)?suffix:'');
  }
  const threshold=n=>Number.isFinite(n)&&n>=0&&n<length?n:0;
  const da=threshold(raw.primaryThresholdLength),db=threshold(raw.secondaryThresholdLength);
  const surface=String(sdk.RunwaySurfaceType?.[raw.surface]||'').toLowerCase();
  const kind=/water|lake|ocean|pond|river/.test(surface)?'W':/ice|snow/.test(surface)?'I':/grass|turf/.test(surface)?'G':
    /dirt|gravel|sand|clay/.test(surface)?'D':/concrete|cement/.test(surface)?'C':/asphalt|bitumin|tarmac/.test(surface)?'A':'';
  const extension=value=>Number.isFinite(value)&&value>0&&value<=5000?value:0;
  return [...a,...b,label(0,raw.designatorCharPrimary),label(1,raw.designatorCharSecondary),width,kind,length,
    da+db<length?da:0,da+db<length?db:0,course,reverse,Number(raw.lighting>0),
    Number(raw.primaryClosed===true),Number(raw.secondaryClosed===true),1,
    extension(raw.primaryOverrunLength),extension(raw.primaryBlastpadLength),
    extension(raw.secondaryOverrunLength),extension(raw.secondaryBlastpadLength)];
}

function create(sdk,bus){
  if(typeof sdk?.FacilityLoader!=='function'||typeof sdk.FacilityRepository?.getRepository!=='function'||
      typeof sdk.ICAO?.value!=='function'||!Number.isInteger(sdk.AirportFacilityDataFlags?.Runways)||!bus)return null;
  let loader;
  return async code=>{
    if(!airportCode(code))return null;
    loader ||= new sdk.FacilityLoader(sdk.FacilityRepository.getRepository(bus),()=>{});
    const facility=await loader.getFacility(sdk.FacilityType.Airport,sdk.ICAO.value('A','','',code),sdk.AirportFacilityDataFlags.Runways);
    if(!Array.isArray(facility?.runways)||facility.runways.length>MAX_RUNWAYS)return null;
    const runways=facility.runways.map(raw=>runwayStrip(raw,sdk)).filter(Boolean);
    return runways.length||facility.runways.length===0?runways:null;
  };
}

module.exports={create,offset,runwayStrip};
