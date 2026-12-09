import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyFailure,onUsage} from './affinity-guard.gateway.mjs';
test('transport errors are only suspected',()=>{
  for(const row of [{status:502},{status:503},{status:504},{status:0,errType:'EOF'},
    {status:500,errType:'connection reset by peer'},{status:0,errType:'ETIMEDOUT'}])
    assert.equal(classifyFailure(row),'transport-suspected');
});
test('separate authentication, rate limits, quota and success',()=>{
  assert.equal(classifyFailure({status:401}),'auth-suspected');
  assert.equal(classifyFailure({status:403}),'auth-suspected');
  assert.equal(classifyFailure({status:429}),'rate-limit');
  assert.equal(classifyFailure({status:429,errType:'quota exhausted'}),'quota-suspected');
  assert.equal(classifyFailure({status:500,errType:'unexpected'}),'other-error');
  assert.equal(classifyFailure({status:200,errType:'old EOF'}),'success');
  assert.equal(classifyFailure({status:502,rejected:true}),'ignore');
});
test('observational logging is configurable and does not leak errType',()=>{
  const seen=[];const original=console.log;
  console.log=(...args)=>seen.push(args.join(' '));
  try{
    const row={status:502,provider:'provider-a',model:'codex',errType:'EOF secret-token-123'};
    assert.equal(onUsage(row,{affinityDiagnostics:false}),undefined);
    assert.equal(seen.length,0);
    onUsage(row,{affinityLogEvery:100});onUsage(row,{affinityLogEvery:100});
    assert.equal(seen.length,1);
    assert.match(seen[0],/diagnostic only: transport-suspected/);
    assert.doesNotMatch(seen[0],/secret-token-123/);
    assert.match(seen[0],/NOT controlled/);
  } finally {console.log=original;}
});
