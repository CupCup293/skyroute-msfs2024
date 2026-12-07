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
    'he_ident','he_latitude_deg','he_longitude_deg'];
  const offsets=Object.fromEntries(keys.map(key=>[key,header?.indexOf(key)??-1]));
  if(keys.some(key=>offsets[key]<0))throw Error('OurAirports runway schema changed');
  const cleanLabel=s=>/^[0-9]{1,2}[LRC]?$/i.test(s)?s.toUpperCase():'';
  const coord=(s,max)=>s?.trim()&&Number.isFinite(+s)&&Math.abs(+s)<=max?Math.round(+s*1e6)/1e6:null;
  const result=Object.create(null);
  for(const row of rows){
    const val=key=>row[offsets[key]];
    const code=val('airport_ident');
    if(!codes.has(code)||val('closed')==='1')continue;
    const a=coord(val('le_latitude_deg'),90), b=coord(val('le_longitude_deg'),180);
    const c=coord(val('he_latitude_deg'),90), d=coord(val('he_longitude_deg'),180);
    if([a,b,c,d].some(v=>v===null)||(a===c&&b===d))continue;
    const w=Number(val('width_ft'));
    (result[code]||(result[code]=[])).push([a,b,c,d,cleanLabel(val('le_ident')),
      cleanLabel(val('he_ident')),Number.isFinite(w)&&w>0?Math.round(w*0.3048):0]);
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
  const file=path.join(__dirname,'../data/runways.js');
  await fs.writeFile(file,'// OurAirports (public domain); pinned source '+pin+'\nglobalThis.SkyRunways = '+JSON.stringify(data)+';\n');
  console.log('Bundling offline runway geometry for '+Object.keys(data).length+' airports');
}
if(require.main===module)main().catch(error=>{console.error(error);process.exitCode=1;});
module.exports={compact};
