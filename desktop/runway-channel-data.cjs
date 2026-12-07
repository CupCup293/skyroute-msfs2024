'use strict';

// Shared limits for the read-only airport side-channel. No paths, simulator commands,
// or route/aircraft telemetry are accepted as part of this protocol.
const PATH='/skyroute/v1/runways';
const MAX_RUNWAYS=64;
const airportCode=code=>typeof code==='string'&&/^[A-Z0-9]{3,4}$/.test(code);
const UUID=/^[a-f0-9-]{36}$/;
const within=(n,min,max)=>Number.isFinite(n)&&n>=min&&n<=max;
const label=s=>typeof s==='string'&&(s===''||/^(0[1-9]|[12][0-9]|3[0-6])[LRCWAB]?$/.test(s));
function sanitize(strips){
  if(!Array.isArray(strips)||strips.length>MAX_RUNWAYS)return null;
  const rows=[];
  for(const s of strips){
    if(!Array.isArray(s)||(s.length!==17&&s.length!==21)||!within(s[0],-90,90)||!within(s[1],-180,180)||
        !within(s[2],-90,90)||!within(s[3],-180,180)||(s[0]===s[2]&&s[1]===s[3])||
        !label(s[4])||!label(s[5])||!within(s[6],1,450)||typeof s[7]!=='string'||!/^([ACGDWI])?$/.test(s[7])||
        !within(s[8],1,20000)||!within(s[9],0,s[8])||!within(s[10],0,s[8])||s[9]+s[10]>=s[8]||
        !within(s[11],0,359.99999999999994)||!within(s[12],0,359.99999999999994)||
        ![s[13],s[14],s[15]].every(n=>n===0||n===1)||s[16]!==1||
        (s.length===21&&!s.slice(17).every(m=>within(m,0,5000))))return null;
    rows.push(s.slice());
  }
  return rows;
}
module.exports={PATH,MAX_RUNWAYS,airportCode,UUID,sanitize};
