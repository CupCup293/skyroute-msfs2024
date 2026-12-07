'use strict';

const route=require('../app/route.js');
const {airportCode}=require('../desktop/runway-channel-data.cjs');

function create(sdk,bus){
  const flags=sdk?.AirportFacilityDataFlags?.Approaches;
  if(!bus||!Number.isInteger(flags)||typeof sdk?.FacilityLoader!=='function'||
      typeof sdk.FacilityRepository?.getRepository!=='function'||typeof sdk.ICAO?.value!=='function'||
      typeof sdk.ApproachUtils?.getIdentifier!=='function')return null;
  let loader;
  // Do not infer a procedure from a runway name. Work with the identifiers
  // MSFS itself uses to resolve an approach in its currently loaded database.
  return async code=>{
    if(!airportCode(code))return null;
    loader ||= new sdk.FacilityLoader(sdk.FacilityRepository.getRepository(bus),()=>{});
    const facility=await loader.getFacility(sdk.FacilityType.Airport,sdk.ICAO.value('A','','',code),flags);
    if(!Array.isArray(facility?.approaches)||facility.approaches.length>128)return null;
    return route.approachOptions(facility.approaches.map(procedure=>{
      try{
        const id=sdk.ApproachUtils.getIdentifier(procedure);
        return {type:id.type,runway:id.runway.number+id.runway.designator,suffix:id.suffix};
      }catch(_){return null;}
    }));
  };
}
module.exports={create};
