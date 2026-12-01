import { randomBytes } from 'node:crypto';

const UI = `<!doctype html>
<html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark"><title>Codex 版本同步</title>
<style>
*{box-sizing:border-box}body{font:14px/1.55 system-ui,sans-serif;color:CanvasText;background:Canvas;margin:0;padding:24px}
main{max-width:760px;margin:auto}header{display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap}
h2{font-size:20px;margin:0}p{margin:8px 0;color:GrayText}.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px;margin:24px 0}
article{border:1px solid color-mix(in srgb,CanvasText 18%,transparent);border-radius:12px;padding:16px;min-width:0}
small{display:block;color:GrayText}strong{font-size:23px;font-weight:650;display:block;margin-top:6px;overflow-wrap:anywhere}
dl{display:grid;grid-template-columns:minmax(105px,150px) 1fr;gap:12px;margin:20px 0}dt{color:GrayText}dd{margin:0;overflow-wrap:anywhere}
button{font:inherit;font-weight:600;border:1px solid GrayText;border-radius:8px;padding:9px 16px;background:Canvas;color:CanvasText;cursor:pointer}button:disabled{opacity:.5;cursor:default}
#notice{min-height:22px;overflow-wrap:anywhere}.foot{border-top:1px solid color-mix(in srgb,CanvasText 18%,transparent);padding-top:14px}
</style><main>
<header><div><h2>Codex 版本同步</h2><p>修复客户端版本滞后导致的模型列表更新问题</p></div><button id="sync" disabled>立即同步</button></header>
<div class="cards"><article><small>缓存版本</small><strong id="cached">—</strong></article><article><small>官方最新版本</small><strong id="latest">—</strong></article><article><small>同步状态</small><strong id="status">连接中</strong></article></div>
<dl><dt>上次检查时间</dt><dd id="checked">—</dd><dt>上次成功同步</dt><dd id="success">—</dd><dt>检查间隔</dt><dd>6 小时（插件宿主运行期间）</dd><dt>插件版本</dt><dd id="plugin">—</dd></dl>
<p id="notice" role="status" aria-live="polite"></p>
<p class="foot">同步完成后，请刷新 Codex 供应商模型列表。Magpie 的版本检测缓存最长约 10 分钟。缓存版本不是 Magpie 实际请求版本；时间记录属于本次插件宿主运行。</p>
</main><script>
const token=__TOKEN__;
const $=id=>document.getElementById(id);
const labels={idle:'未检查',running:'同步中',updated:'已更新',current:'已是最新',protected:'缓存受保护',changed:'缓存已变化',error:'同步失败'};
const time=v=>v?new Date(v).toLocaleString():'—';
let busy=false, pending=false;
async function api(path,method='GET'){
 const r=await fetch(new URL(path,location.href),{method,headers:{'X-Codex-Sync-Token':token},credentials:'omit',cache:'no-store'});
 if(!r.ok)throw Error('HTTP '+r.status);
 return r.json();
}
function render(s){
 $('cached').textContent=s.cachedVersion||'—';$('latest').textContent=s.latestVersion||'—';
 $('status').textContent=labels[s.status]||'未知';$('checked').textContent=time(s.lastCheckedAt);$('success').textContent=time(s.lastSuccessAt);$('plugin').textContent=s.pluginVersion;
 $('notice').textContent=s.error||({protected:'已有真实或未知格式的缓存，未写入。',changed:'缓存已被其他进程修改，已跳过。',current:'版本已是最新或更高，无需写入。',updated:'版本信息已更新。'}[s.status]||'');
 $('sync').disabled=busy||s.status==='running';
}
async function refresh(){if(pending||busy)return;pending=true;try{render(await api('status'));}catch(e){$('notice').textContent='无法读取后台状态：'+e.message;$('sync').disabled=true;}finally{pending=false;}}
$('sync').onclick=async()=>{busy=true;$('sync').disabled=true;try{await api('sync','POST');}catch(e){$('notice').textContent='同步请求失败：'+e.message;}finally{busy=false;await refresh();}};
refresh();setInterval(refresh,2000);
</script></html>`;

export function createHandler({ port, getStatus, startSync, token = randomBytes(32).toString('hex') }) {
  const hosts = new Set(['127.0.0.1:' + port, 'localhost:' + port]);
  const directOrigins = new Set([...hosts].map(h => 'http://' + h));
  const headers = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' };
  function json(value, status = 200, cors = {}) {
    return new Response(JSON.stringify(value), { status, headers: { ...headers, ...cors, 'Content-Type': 'application/json; charset=utf-8' } });
  }
  return async req => {
    const path = new URL(req.url).pathname;
    const origin = req.headers.get('origin');
    if (!hosts.has(req.headers.get('host')) || (origin !== null && origin !== 'null' && !directOrigins.has(origin))) return json({error:'Forbidden'},403);
    if (path === '/' && req.method === 'GET') {
      // No CORS on the page containing the capability. Magpie's own proxy sandboxes it.
      return new Response(UI.replace('__TOKEN__', () => JSON.stringify(token)), {headers:{...headers,'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'"}});
    }
    if (path !== '/status' && path !== '/sync') return json({error:'Not found'},404);
    const cors = origin === 'null' ? {'Access-Control-Allow-Origin':'null','Access-Control-Allow-Methods':'GET, POST, OPTIONS','Access-Control-Allow-Headers':'X-Codex-Sync-Token','Vary':'Origin'} : {};
    if(req.method === 'OPTIONS') return new Response(null,{status:204,headers:{...headers,...cors}});
    if(req.headers.get('x-codex-sync-token') !== token) return json({error:'Forbidden'},403,cors);
    if(path === '/status' && req.method === 'GET') return json(getStatus(),200,cors);
    if(path === '/sync' && req.method === 'POST') { void startSync(); return json(getStatus(),202,cors); }
    return json({error:'Method not allowed'},405,cors);
  };
}
export function startService(port, getStatus, startSync) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid status service port');
  return Bun.serve({hostname:'127.0.0.1',port,fetch:createHandler({port,getStatus,startSync})});
}
