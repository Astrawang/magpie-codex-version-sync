import { mkdir, mkdtemp, writeFile, lstat, readlink, symlink, rename, chmod, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const exec = promisify(execFile);
const API = 'https://api.github.com/repos/openai/codex/releases/latest';
const ROOT = join(homedir(), '.local', 'share', 'magpie-codex-version-sync');
const BIN = join(homedir(), '.local', 'bin', 'codex');
const MANAGED = join(ROOT, 'codex');
const INTERVAL = 6 * 3600_000;
const LIMIT = 300 * 1024 * 1024;
const semver = /^(?:rust-v|v)?(\d+\.\d+\.\d+)$/;
function version(s) { return semver.exec(s)?.[1] ?? null; }
function cmp(a,b) { const x=a.split('.').map(Number),y=b.split('.').map(Number); for(let i=0;i<3;i++) if(x[i]!==y[i]) return x[i]-y[i]; return 0; }
async function stat(p) { try { return await lstat(p); } catch(e) { if(e.code==='ENOENT') return null; throw e; } }
async function detected(p) { try { const {stdout}=await exec(p,['--version'],{timeout:10000}); return /\b(\d+\.\d+\.\d+)\b/.exec(stdout)?.[1] ?? null; } catch { return null; } }
const REGISTRY='https://registry.npmjs.org';
const log=(...args)=>console.log('[codex-sync]',...args);
log('v0.1.2 module loaded');
async function request(url, accept) {
  const u=new URL(url);
  log('request',u.hostname+u.pathname);
  const timeout=accept==='application/octet-stream'?180000:20000;
  const r=await fetch(url,{headers:{'User-Agent':'magpie-codex-version-sync/0.1.2','Accept':accept},signal:AbortSignal.timeout(timeout)});
  log('response',u.hostname,r.status);
  if(!r.ok) {
    const remaining=r.headers.get('x-ratelimit-remaining');
    const retry=r.headers.get('retry-after');
    await r.body?.cancel().catch(()=>{});
    throw Error(`${u.hostname}${u.pathname}: HTTP ${r.status}${remaining===null?'':'; rate-limit remaining='+remaining}${retry===null?'':'; retry-after='+retry}`);
  }
  return r;
}
async function downloadBytes(url) {
  const response=await request(url,'application/octet-stream');
  const reader=response.body.getReader();
  let length=0; const chunks=[];
  try {
    for (;;) {
      const {done,value}=await reader.read();
      if(done) break;
      length+=value.length;
      if(length>LIMIT) throw Error('Archive exceeds size limit');
      chunks.push(Buffer.from(value));
    }
    log('download complete',length,'bytes');
    return Buffer.concat(chunks,length);
  } finally { await reader.cancel().catch(()=>{}); }
}
async function githubSource(current,member) {
  const release=await (await request(API,'application/vnd.github+json')).json();
  const latest=version(release.tag_name);
  if(!latest || release.prerelease || release.draft) throw Error('No stable GitHub release');
  log('GitHub latest',latest);
  if(current && cmp(current,latest)>=0) return {latest};
  const asset=release.assets?.find(x=>x.name===`${member}.tar.gz`);
  if(!asset || !/^sha256:[a-f0-9]{64}$/i.test(asset.digest??'') || !Number.isSafeInteger(asset.size) || asset.size<=0 || asset.size>LIMIT) throw Error('GitHub asset or verified SHA-256 unavailable');
  const expected=`https://github.com/openai/codex/releases/download/${release.tag_name}/${asset.name}`;
  if(asset.browser_download_url!==expected) throw Error('Unexpected GitHub release URL');
  const bytes=await downloadBytes(expected);
  if(bytes.length!==asset.size || createHash('sha256').update(bytes).digest('hex')!==asset.digest.slice(7).toLowerCase()) throw Error('GitHub archive checksum mismatch');
  return {latest,bytes,members:[member],source:'GitHub'};
}
async function npmSource(current,member) {
  const top=await (await request(REGISTRY+'/@openai%2fcodex/latest','application/json')).json();
  const latest=version(top.version);
  if(top.name!=='@openai/codex'||!latest||top.version!==latest) throw Error('Invalid npm stable release');
  log('npm latest',latest);
  if(current && cmp(current,latest)>=0) return {latest};
  const platform='linux-'+process.arch;
  const alias='@openai/codex-'+platform;
  const dep=top.optionalDependencies?.[alias];
  let pkg,ver;
  if(dep==='npm:@openai/codex@'+latest+'-'+platform) { pkg='@openai/codex'; ver=latest+'-'+platform; }
  else if(dep===latest || dep==='npm:'+alias+'@'+latest) { pkg=alias; ver=latest; }
  else if(dep==='npm:'+alias+'@'+latest+'-'+platform || dep===latest+'-'+platform) { pkg=alias; ver=latest+'-'+platform; }
  else throw Error('Unsupported official npm platform dependency');
  const meta=await (await request(REGISTRY+'/'+pkg.replace('/','%2f')+'/'+ver,'application/json')).json();
  if(meta.name!==pkg || meta.version!==ver) throw Error('npm package identity mismatch');
  const integrity=meta.dist?.integrity;
  if(typeof integrity!=='string'||!/^sha512-[A-Za-z0-9+/]{86}==$/.test(integrity)) throw Error('npm SHA-512 integrity unavailable');
  const url=new URL(meta.dist.tarball);
  const basename=pkg.split('/')[1];
  if(url.origin!==REGISTRY||url.pathname!==`/${pkg}/-/${basename}-${ver}.tgz`||url.username||url.password||url.search||url.hash) throw Error('Unexpected npm tarball URL');
  const bytes=await downloadBytes(url.href);
  if('sha512-'+createHash('sha512').update(bytes).digest('base64')!==integrity) throw Error('npm archive checksum mismatch');
  const triple=member.slice('codex-'.length);
  return {latest,bytes,members:[`package/vendor/${triple}/bin/codex`,`package/vendor/${triple}/codex/codex`,`package/vendor/${triple}/codex`],source:'npm'};
}
async function sync() {
  log('sync started',process.platform,process.arch,'HOME='+homedir());
  if(process.platform!=='linux'||!['x64','arm64'].includes(process.arch)) throw Error('Only Linux x64/arm64 supported');
  await mkdir(ROOT,{recursive:true,mode:0o700});
  await mkdir(join(homedir(),'.local','bin'),{recursive:true});
  const lock=join(ROOT,'sync.lock');
  try { await mkdir(lock); } catch(e) { if(e.code==='EEXIST') { log('sync skipped: lock exists',lock,'(another sync may be running or a previous process stopped unexpectedly)'); return; } throw e; }
  let tmp;
  try {
    const existing=await stat(BIN);
    if(existing && (!existing.isSymbolicLink() || await readlink(BIN)!==MANAGED)) { console.log('[codex-sync] existing unmanaged Codex; no changes'); return; }
    const current=await detected(MANAGED);
    log('managed Codex version:',current??'not installed');
    const member=`codex-${process.arch==='x64'?'x86_64':'aarch64'}-unknown-linux-musl`;
    let artifact;
    try { artifact=await githubSource(current,member); }
    catch(e) {
      console.warn('[codex-sync] GitHub source failed:',e.message,'; trying official npm registry');
      artifact=await npmSource(current,member);
    }
    const {latest,bytes,members,source}=artifact;
    log('source result',source??'already current',latest);
    if(!bytes) {
      if(!existing) await symlink(MANAGED,BIN);
      console.log(`[codex-sync] current ${current}`); return;
    }
    tmp=await mkdtemp(join(ROOT,'stage-'));
    const archive=join(tmp,'asset.tar.gz'), candidate=join(tmp,'codex');
    await writeFile(archive,bytes,{mode:0o600});
    // Only extract an expected binary member, never arbitrary archive paths.
    const listing=(await exec('tar',['-tzf',archive],{maxBuffer:4*1024*1024,timeout:60000})).stdout.split(/\r?\n/);
    const selected=members.find(m=>listing.filter(x=>x===m).length===1);
    if(!selected) throw Error('Expected Codex binary not found in '+source+' archive');
    const {stdout}=await exec('tar',['-xOzf',archive,selected],{encoding:'buffer',maxBuffer:LIMIT,timeout:60000});
    await writeFile(candidate,stdout,{mode:0o700}); await chmod(candidate,0o700);
    log('checking downloaded executable');
    if(await detected(candidate)!==latest) throw Error('Binary version mismatch');
    // Do not replace any pre-existing unrelated executable, including races.
    if(!existing) await symlink(MANAGED,BIN);
    else if(!(await stat(BIN))?.isSymbolicLink() || await readlink(BIN)!==MANAGED) throw Error('Codex link changed');
    try { await rename(candidate,MANAGED); } catch(e) { if(!existing && (await stat(BIN))?.isSymbolicLink() && await readlink(BIN)===MANAGED) await rm(BIN); throw e; }
    console.log(`[codex-sync] installed ${latest} via ${source}; refresh Magpie models after version cache expires`);
  } finally { if(tmp) await rm(tmp,{recursive:true,force:true}); await rm(lock,{recursive:true,force:true}); }
}
let timer;
export const CodexVersionSync = async () => {
  log('plugin hook invoked');
  if(!timer) {
    const run=()=>sync().catch(e=>console.error('[codex-sync] sync failed:',e.message));
    void run(); timer=setInterval(run,INTERVAL); timer.unref?.();
    log('periodic sync scheduled; host must remain alive');
  }
  return {};
};
export const _internal={version,cmp};
