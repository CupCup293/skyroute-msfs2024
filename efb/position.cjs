'use strict';
function read(sim){
  if(typeof sim?.GetSimVarValue!=='function')return null;
  function value(name,unit){
    try{const x=sim.GetSimVarValue(name,unit);return Number.isFinite(x)?x:null;}catch(_){return null;}
  }
  const lat=value('PLANE LATITUDE','degrees'),lon=value('PLANE LONGITUDE','degrees');
  if(lat===null||lon===null||Math.abs(lat)>90||Math.abs(lon)>180||(lat===0&&lon===0))return null;
  const azimuth=value('PLANE HEADING DEGREES TRUE','degrees');
  const speed=value('GROUND VELOCITY','knots'),msl=value('PLANE ALTITUDE','feet'),agl=value('PLANE ALT ABOVE GROUND','feet');
  const ground=value('SIM ON GROUND','Bool');
  const verticalMps=value('VERTICAL SPEED','meters per second');
  const touchdownMps=value('PLANE TOUCHDOWN NORMAL VELOCITY','meters per second');
  return {lat,lon,verticalMps,touchdownMps,onGround:ground===null?null:ground!==0,heading:azimuth===null?null:((azimuth%360)+360)%360,
    groundMps:speed===null?null:speed*1852/3600,mslM:msl===null?null:msl*.3048,aglM:agl===null?null:agl*.3048};
}
module.exports={read};
