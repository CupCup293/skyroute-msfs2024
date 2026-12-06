'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
require('../app/route.js');
const {read,readDms}=require('../app/pln.js');
test('EFB degree/minute/second input handles regular and typographic symbols',()=>{
  assert.equal(readDms('N51° 30\' 00.00"',true),51.5);
  assert.equal(readDms('w20* 15′ 00.00″',false),-20.25);
  for(const s of ['E51° 00\' 00.00"','N90° 00\' 01.00"','N51° 60\' 00.00"','N51° 45\' 60.00"'])
    assert.throws(()=>readDms(s,true));
});
test('PLN reader refuses declaration expansion and oversized inputs before parsing',()=>{
  const parser=()=>{throw Error('must not parse');};
  assert.throws(()=>read('<!DOCTYPE foo><foo/>',new Map(),parser),/объявление/);
  assert.throws(()=>read(' '.repeat(262145),new Map(),parser),/256/);
});
