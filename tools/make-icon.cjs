'use strict';
// Rebuild with node tools/make-icon.cjs. Multisize RGBA ICO for Explorer,
// the portable launcher and the Electron taskbar/window icon.
const fs=require('node:fs'),path=require('node:path'),zlib=require('node:zlib');
const sizes=[16,20,24,32,40,48,64,96,128,256];
function u32(value){const out=Buffer.alloc(4);out.writeUInt32BE(value>>>0);return out;}
function chunk(name,data){
  const payload=Buffer.concat([Buffer.from(name),data]);
  let crc=-1;
  for(const byte of payload){
    crc^=byte;
    for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);
  }
  return Buffer.concat([u32(data.length),payload,u32(~crc)]);
}
function raster(size){
  const raw=Buffer.alloc(size*(4*size+1));
  const polygon=[[.18,.43],[.78,.197],[.81,.20],[.81,.235],[.57,.82],[.54,.82],[.454,.55],[.18,.46]];
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    let fill=0,white=0;
    for(let i=0;i<6;i++)for(let j=0;j<6;j++){
      const u=(x+(i+.5)/6)/size,v=(y+(j+.5)/6)/size;
      if(Math.hypot(Math.max(0,Math.abs(u-.5)-.225),Math.max(0,Math.abs(v-.5)-.225))>.275)continue;
      fill++;
      let hit=false;
      for(let k=0;k<polygon.length;k++){
        const [ax,ay]=polygon[k],[bx,by]=polygon[(k+1)%polygon.length];
        if((ay>v)!==(by>v)&&u<ax+(bx-ax)*(v-ay)/(by-ay))hit=!hit;
      }
      if(hit)white++;
    }
    const offset=y*(4*size+1)+4*x+1;
    [34,106,221].forEach((value,i)=>raw[offset+i]=Math.round(value+(255-value)*white/(fill||1)));
    raw[offset+3]=Math.round(fill*255/36);
  }
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),
    chunk('IHDR',Buffer.concat([u32(size),u32(size),Buffer.from([8,6,0,0,0])])),
    chunk('IDAT',zlib.deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
}
function icon(){
  const header=Buffer.alloc(6+16*sizes.length);
  header.writeUInt16LE(1,2);header.writeUInt16LE(sizes.length,4);
  let offset=header.length;
  const entries=sizes.map((size,i)=>{
    const data=raster(size),p=6+i*16;
    header[p]=header[p+1]=size%256;
    header.writeUInt16LE(1,p+4);header.writeUInt16LE(32,p+6);
    header.writeUInt32LE(data.length,p+8);header.writeUInt32LE(offset,p+12);
    offset+=data.length;return data;
  });
  return Buffer.concat([header,...entries]);
}
if(require.main===module)fs.writeFileSync(path.join(__dirname,'../desktop/icon.ico'),icon());
module.exports={icon,raster};
