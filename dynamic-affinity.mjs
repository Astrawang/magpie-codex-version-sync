// Experimental provider-wide controller. No session-level guarantees.
export function quotaState(q, now=Date.now()) {
  if (!q || q.error || q.err || q.readDeferred || q.stale || !Array.isArray(q.windows) || !q.windows.length) return 'unknown';
  const age=now-Date.parse(q.asOf);
  if (!Number.isFinite(age)||age<0||age>120000) return 'unknown';
  if(q.windows.some(w=>typeof w.used!=='number'||!Number.isFinite(w.used)||w.used<0||!Number.isFinite(Date.parse(w.resetsAt))||Date.parse(w.resetsAt)<=now)) return 'unknown';
  return q.windows.some(w=>w.used>=100)?'exhausted':'available';
}
export function decision(provider, usage, now=Date.now()) {
  const accounts=provider?.account?.logins?.filter(a=>a.on===true);
  if(!accounts || accounts.length!==2 || accounts.filter(a=>a.active===true).length!==1) return false;
  const active=accounts.find(a=>a.active===true), other=accounts.find(a=>a!==active);
  return quotaState(usage?.[active.user],now)==='exhausted' && quotaState(usage?.[other.user],now)==='available';
}
export function createController({base,key,fetcher=fetch,log=()=>{},windowMs=5000}) {
  const url=new URL(base);
  if(url.protocol!=='http:'||url.hostname!=='127.0.0.1'||url.username||url.password||url.pathname!=='/'||url.search||url.hash||!url.port||!key) throw Error('Explicit loopback admin URL and key required');
  const root=url.origin+'/v1/magpie/admin/';
  let busy=false, opened=false, lastSignature='', deadline=0, timer;
  async function api(path,body){
    const r=await fetcher(root+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+key,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{}),redirect:'error',signal:AbortSignal.timeout(3000)});
    if(!r.ok)throw Error('Admin HTTP '+r.status);
    return body?null:await r.json();
  }
  async function set(affinity){await api('provider/affinity',{id:'codex',affinity});}
  async function close(){await set('strict');opened=false;deadline=0;clearTimeout(timer);}
  async function tick(){
    if(busy)return;busy=true;
    try{
      if(opened){await close();return;}
      const p=(await api('providers')).providers?.find(p=>p.id==='codex');
      if(!p||p.account?.agent!=='codex')return;
      if(p.affinity!=='strict'){await set('strict');return;}
      const usage=await api('login/usage?agent=codex');
      if(!decision(p,usage))return;
      const a=p.account.logins.find(a=>a.active===true);
      const signature=JSON.stringify([a.user,usage[a.user].windows.filter(w=>w.used>=100).map(w=>w.resetsAt).sort()]);
      if(signature===lastSignature)return;
      lastSignature=signature;
      // Mark before POST: a timeout may mean the write was applied.
      opened=true;deadline=Date.now()+windowMs;
      try{await set('session');}catch(e){await close();throw e;}
      timer=setTimeout(()=>{void tick();},Math.max(0,deadline-Date.now()));timer.unref?.();
      log('experimental provider-wide failover window opened; session migration not confirmed');
    }catch(e){log('controller error; check Strict manually if admin unavailable');if(opened){clearTimeout(timer);timer=setTimeout(()=>{void tick();},1000);timer.unref?.();}}
    finally{busy=false;}
  }
  return {tick};
}
