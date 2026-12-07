'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {arrivalEvidence,transferOutcome}=require('../app/diagnostics.js');

const expected={destination:'UUDL',legs:2};
const result=(state,code,avionics=null,tablet=expected,stage='avionics-readback')=>({
  state,diagnostic:{code,stage,expected,tablet,avionics}
});
test('broadcast is not proof of a matching or active route',()=>{
  const r=result('broadcast','AVIONICS_READBACK_UNAVAILABLE');
  assert.equal(transferOutcome(r).phase,'partial');
  assert.match(arrivalEvidence(r.diagnostic).title,/не подтверждён в авионике/);
});
test('empty avionics data is partial, not a successful import or proof the active FMC is empty',()=>{
  const r=result('broadcast','AVIONICS_EMPTY_ROUTE',{destination:null,legs:0});
  assert.equal(transferOutcome(r).detail,'emptyAvionics');
  assert.match(arrivalEvidence(r.diagnostic).next,/не доказывает/);
});
test('legacy plugin state without matching route evidence never counts as success',()=>{
  assert.equal(transferOutcome(result('avionics-returned','PLUGIN_RESULT_UNDETAILED')).phase,'partial');
  assert.equal(transferOutcome({state:'avionics-returned'}).phase,'partial');
});
test('confirmed destination is independent of mismatches in intermediate legs',()=>{
  const r=result('avionics-different','AVIONICS_ROUTE_MISMATCH',{destination:'UUDL',legs:1});
  assert.equal(transferOutcome(r).phase,'partial');
  assert.match(arrivalEvidence(r.diagnostic).title,/подтверждено EFB и авионикой/);
});
test('wrong EFB destination cannot be described as a successful handoff',()=>{
  const r=result('error','EFB_ROUTE_MISMATCH',null,{destination:'UUDD'},'tablet-readback');
  assert.equal(transferOutcome(r).phase,'blocked');
  assert.match(arrivalEvidence(r.diagnostic).title,/Планшет не подтвердил UUDL/);
});
test('matching readback confirms route evidence, but not FMC activation',()=>{
  const r=result('avionics-returned','AVIONICS_ROUTE_MATCHED',expected);
  assert.equal(transferOutcome(r).phase,'ok');
  assert.match(transferOutcome(r).label,/активация в FMC не подтверждена/);
  assert.notEqual(transferOutcome(result('avionics-returned','AVIONICS_ROUTE_MATCHED',{destination:'UUDD'})).phase,'ok');
});
