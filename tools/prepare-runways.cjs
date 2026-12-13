'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const pin='19a16f152d818cf3a7762f34d49106df89d1e629';
const source='https://raw.githubusercontent.com/davidmegginson/ourairports-data/'+pin+'/runways.csv';

function csv(text){
  const rows=[];let row=[],field='',quoted=false;
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(c==='"'){
      if(quoted&&text[i+1]==='"'){field+='"';i++;}
      else if(quoted||!field)quoted=!quoted;
      else throw Error('Invalid quote in runway CSV');
    }else if(!quoted&&(c===','||c==='\n'||c==='\r')){
      row.push(field);field='';
      if(c!==','){rows.push(row);row=[];if(c==='\r'&&text[i+1]==='\n')i++;}
    }else field+=c;
  }
  if(quoted)throw Error('Truncated runway CSV');
  if(row.length||field)rows.push([...row,field]);
  return rows;
}
function compact(text,codes){
  const [header,...rows]=csv(text.replace(/^\uFEFF/,''));
  const keys=['airport_ident','closed','width_ft','le_ident','le_latitude_deg','le_longitude_deg',
    'he_ident','he_latitude_deg','he_longitude_deg','length_ft','surface','lighted',
    'le_heading_degT','he_heading_degT','le_displaced_threshold_ft','he_displaced_threshold_ft'];
  const offsets=Object.fromEntries(keys.map(key=>[key,header?.indexOf(key)??-1]));
  if(keys.some(key=>offsets[key]<0))throw Error('OurAirports runway schema changed');
  const cleanLabel=s=>/^[0-9]{1,2}[LRC]?$/i.test(s)?s.toUpperCase():'';
  const coord=(s,max)=>s?.trim()&&Number.isFinite(+s)&&Math.abs(+s)<=max?Math.round(+s*1e6)/1e6:null;
  const metres=(s,limit)=>s?.trim()&&Number.isFinite(+s)&&+s>0&&+s*.3048<=limit?Math.round(+s*.3048):0;
  const heading=s=>s?.trim()&&Number.isFinite(+s)&&+s>=0&&+s<=360?Math.round(+s)%360:null;
  function surface(s){
    const type=(s||'').trim().toUpperCase();
    if(/^(CON|CEMENT)/.test(type))return 'C';
    if(/^(ASP|BITUM|TARMAC|MACADAM)/.test(type))return 'A';
    if(/^(GRS|GRASS|TURF|SOD)/.test(type))return 'G';
    if(/^(GRE|GRV|GRAVEL|GVL|SAND|DIR|EARTH|GROUND|SOIL|CLAY|CORAL)/.test(type))return 'D';
    if(/^(WATER|SEA|LAKE)/.test(type))return 'W';
    if(/^(ICE|SNOW)/.test(type))return 'I';
    return '';
  }
  const result=Object.create(null);
  for(const row of rows){
    const val=key=>row[offsets[key]];
    const code=val('airport_ident');
    if(!codes.has(code)||val('closed')==='1')continue;
    const a=coord(val('le_latitude_deg'),90), b=coord(val('le_longitude_deg'),180);
    const c=coord(val('he_latitude_deg'),90), d=coord(val('he_longitude_deg'),180);
    if([a,b,c,d].some(v=>v===null)||(a===c&&b===d))continue;
    // Keep indexes 0–6 stable for older runway consumers. Optional metadata
    // describes the same surface; it never replaces its surveyed endpoints.
    const extra=[surface(val('surface')),metres(val('length_ft'),20000),
      metres(val('le_displaced_threshold_ft'),5000),metres(val('he_displaced_threshold_ft'),5000),
      heading(val('le_heading_degT')),heading(val('he_heading_degT')),val('lighted')==='1'?1:0];
    const empty=['',0,0,0,null,null,0];
    while(extra.length&&extra[extra.length-1]===empty[extra.length-1])extra.pop();
    (result[code]||(result[code]=[])).push([a,b,c,d,cleanLabel(val('le_ident')),
      cleanLabel(val('he_ident')),metres(val('width_ft'),450),...extra]);
  }
  return result;
}
// Runway-end elevations are optional. Keep them separate from runway
// geometry (also populated by the simulator), preserving missing values.
function elevations(text,codes){
  const [header,...rows]=csv(text.replace(/^\uFEFF/,''));
  const ix=k=>header.indexOf(k);
  const airport=ix('airport_ident'),closed=ix('closed');
  const ends=['le','he'].map(prefix=>[ix(prefix+'_ident'),ix(prefix+'_elevation_ft')]);
  const result=Object.create(null);
  for(const row of rows){
    const code=row[airport];
    if(!codes.has(code)||row[closed]==='1')continue;
    for(const [id,ft] of ends){
      const name=row[id]?.toUpperCase();
      if(!/^[0-9]{1,2}[LRC]?$/.test(name)||!row[ft]?.trim())continue;
      const value=Number(row[ft]);
      if(Number.isFinite(value)&&value>=-1500&&value<=20000){
        (result[code]??=Object.create(null))[name.replace(/^(\d)(?=[LRC]?$)/,'0$1')]=Math.round(value);
      }
    }
  }
  return result;
}
async function main(){
  require('../data/world.js');
  const codes=new Set(globalThis.SkyWorld.airports.map(row=>row[0]));
  const res=await fetch(source,{signal:AbortSignal.timeout(60000)});
  if(!res.ok)throw Error('OurAirports runway data: HTTP '+res.status);
  const bytes=Buffer.from(await res.arrayBuffer());
  if(bytes.length<10000||bytes.length>10000000)throw Error('Unexpected runway data size');
  const data=compact(bytes.toString('utf8'),codes);
  if(Object.keys(data).length<500||!(data.EPWA?.length>=2)||!data.EPKK?.length)throw Error('Incomplete runway snapshot');
  const heights=elevations(bytes.toString('utf8'),codes);
  const file=path.join(__dirname,'../data/runways.js');
  await fs.writeFile(file,'// OurAirports (public domain); pinned source '+pin+'\nglobalThis.SkyRunways = '+JSON.stringify(data)+';\nglobalThis.SkyRunwayElevations = '+JSON.stringify(heights)+';\n');
  console.log('Bundling offline runway geometry for '+Object.keys(data).length+' airports');
}
if(require.main===module)main().catch(error=>{console.error(error);process.exitCode=1;});
module.exports={compact,elevations};
