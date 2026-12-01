async function connect() {
  const status=document.getElementById('status'), retry=document.getElementById('retry');
  retry.hidden=true;
  try {
    if (!window.magpie) throw Error('请从 Magpie 插件页面打开');
    await magpie.ready;
    let service=magpie.service;
    if (!service) {
      const options=await magpie.options.get();
      const port=Number(options?.port ?? 39417);
      if (!Number.isInteger(port)||port<1||port>65535) throw Error('无效的服务端口');
      service='http://127.0.0.1:'+port+'/';
    }
    const url=new URL(service,location.href);
    if (!['http:','https:'].includes(url.protocol)) throw Error('无效的服务地址');
    if (!url.pathname.endsWith('/')) url.pathname+='/';
    location.replace(url.href);
  } catch(e) { status.textContent=e.message; retry.hidden=false; }
}
document.getElementById('retry').onclick=connect;
connect();
