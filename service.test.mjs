import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler } from './service.mjs';
const port=39417, token='test-capability';
function fixture() {
  let started=0;
  const handler=createHandler({port,token,getStatus:()=>({status:started?'running':'idle'}),startSync:()=>{started++;}});
  const request=(path,method='GET',headers={})=>handler(new Request('http://127.0.0.1:'+port+path,{method,headers:{host:'127.0.0.1:'+port,...headers}}));
  return {request,started:()=>started};
}
test('page has capability but does not expose it through CORS', async()=>{
  const {request}=fixture();
  const res=await request('/');
  assert.equal(res.status,200);
  assert.match(await res.text(),/const token="test-capability"/);
  assert.equal(res.headers.get('access-control-allow-origin'),null);
});
test('status and manual sync require capability and enforce HTTP methods',async()=>{
  const {request,started}=fixture();
  assert.equal((await request('/status')).status,403);
  assert.equal((await request('/sync','POST')).status,403);
  const headers={origin:'null','x-codex-sync-token':token};
  assert.equal((await request('/sync','GET',headers)).status,405);
  assert.equal(started(),0);
  assert.equal((await request('/status','GET',headers)).headers.get('access-control-allow-origin'),'null');
  assert.equal((await request('/sync','POST',headers)).status,202);
  assert.equal(started(),1);
  assert.equal((await (await request('/status','GET',headers)).json()).status,'running');
});
test('rejects foreign origins and hosts; permits opaque-origin preflight',async()=>{
  const {request,started}=fixture();
  assert.equal((await request('/sync','POST',{origin:'https://foreign.example','x-codex-sync-token':token})).status,403);
  assert.equal((await request('/sync','POST',{host:'foreign.example','x-codex-sync-token':token})).status,403);
  const preflight=await request('/sync','OPTIONS',{origin:'null'});
  assert.equal(preflight.status,204);
  assert.equal(preflight.headers.get('access-control-allow-headers'),'X-Codex-Sync-Token');
  assert.equal(started(),0);
});
