'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {compact}=require('../tools/prepare-runways.cjs');
const header='airport_ident,closed,width_ft,le_ident,le_latitude_deg,le_longitude_deg,he_ident,he_latitude_deg,he_longitude_deg,notes,length_ft,surface,lighted,le_heading_degT,he_heading_degT,le_displaced_threshold_ft,he_displaced_threshold_ft';
test('runway importer uses surveyed endpoints and omits closed or incomplete strips',()=>{
  const text=[header,
    'EPWA,0,200,11,52.2,21,29,52.3,21.1,"quoted, field",12000,ASP,1,112,292,300,0',
    'EPWA,1,100,03,52.1,21,21,52,21,closed',
    'EPWA,0,100,15,,21,33,52,21,unknown',
    'EPKK,0,100,07,50,19,25,50,20,not-in-map'
  ].join('\r\n');
  const compiled=compact(text,new Set(['EPWA']));
  assert.deepEqual(compiled.EPWA,[[52.2,21,52.3,21.1,'11','29',61,'A',3658,91,0,112,292,1]]);
  assert.equal(compiled.EPKK,undefined);
});
