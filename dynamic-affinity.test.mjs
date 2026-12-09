import test from 'node:test';
import assert from 'node:assert/strict';
import {quotaState,decision,createController} from './dynamic-affinity.mjs';
const now=Date.now(), q=used=>({asOf:new Date(now).toISOString(),windows:[{used,resetsAt:new Date(now+3600000).toISOString()}]});
const p={account:{logins:[{user:'a',on:true,active:true},{user:'b',on:true,active:false}]}};
test('only fresh explicit exhaustion permits window',()=>{
 assert.equal(decision(p,{a:q(100),b:q(20)},now),true);
 assert.equal(decision(p,{a:q(99),b:q(20)},now),false);
 assert.equal(decision(p,{a:{...q(100),readDeferred:true},b:q(20)},now),false);
 assert.equal(decision(p,{a:q(100),b:q(100)},now),false);
 assert.equal(quotaState({...q(100),asOf:new Date(now-121000).toISOString()},now),'unknown');
 assert.equal(quotaState({...q(100),error:'EOF'},now),'unknown');
 assert.equal(decision(p,{a:q(100)},now),false);
});
test('admin restricted to explicit loopback',()=>{
 assert.throws(()=>createController({base:'https://example.com',key:'test'}));
 assert.throws(()=>createController({base:'http://127.0.0.1:3425'}));
});
test('controller establishes strict then opens and closes once',async()=>{
 let affinity='', writes=[];
 const fetcher=async(url,opts)=>{
  if(opts.method==='POST'){affinity=JSON.parse(opts.body).affinity;writes.push(affinity);return new Response('{}');}
  return Response.json(url.endsWith('providers')?{providers:[{id:'codex',affinity,account:{agent:'codex',...p.account}}]}:{a:q(100),b:q(20)});
 };
 const c=createController({base:'http://127.0.0.1:3425',key:'test',fetcher,windowMs:5000});
 await c.tick();await c.tick();await c.tick();await c.tick();
 assert.deepEqual(writes,['strict','session','strict']);
});
