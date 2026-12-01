import { mkdir, mkdtemp, readFile, writeFile, lstat, readlink, symlink, rename, chmod, rm } from 'node:fs/promises';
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
async function request(url, accept) { const r=await fetch(url,{headers:{'User-Agent':'magpie-codex-version-sync/0.1.0','Accept':accept},signal:AbortSignal.timeout(180000)}); if(!r.ok) throw Error(`HTTP ${r.status}`); return r; }
async function sync() {
  if(process.platform!=='linux'||!['x64','arm64'].includes(process.arch)) throw Error('Only Linux x64/arm64 supported');
  await mkdir(ROOT,{recursive:true,mode:0o700});
  await mkdir(join(homedir(),'.local','bin'),{recursive:true});
  const lock=join(ROOT,'sync.lock');
  try { await mkdir(lock); } catch(e) { if(e.code==='EEXIST') return; throw e; }
  let tmp;
  try {
    const existing=await stat(BIN);
    if(existing && (!existing.isSymbolicLink() || await readlink(BIN)!==MANAGED)) { console.log('[codex-sync] existing unmanaged Codex; no changes'); return; }
    const r=await request(API,'application/vnd.github+json');
    const release=await r.json();
    const latest=version(release.tag_name);
    if(!latest || release.prerelease || release.draft) throw Error('No stable release');
    const current=await detected(MANAGED);
    if(current && cmp(current,latest)>=0) { if(!existing) await symlink(MANAGED,BIN); console.log(`[codex-sync] current ${current}`); return; }
    const member=`codex-${process.arch==='x64'?'x86_64':'aarch64'}-unknown-linux-musl`;
    const asset=release.assets?.find(x=>x.name===`${member}.tar.gz`);
    if(!asset || !/^sha256:[a-f0-9]{64}$/i.test(asset.digest??'') || !Number.isSafeInteger(asset.size) || asset.size<=0 || asset.size>LIMIT) throw Error('Asset or verified SHA-256 unavailable');
    const expected=`https://github.com/openai/codex/releases/download/${release.tag_name}/${asset.name}`;
    if(asset.browser_download_url!==expected) throw Error('Unexpected release URL');
    const download=await request(expected,'application/octet-stream');
    const bytes=Buffer.from(await download.arrayBuffer());
    if(bytes.length!==asset.size || createHash('sha256').update(bytes).digest('hex')!==asset.digest.slice(7).toLowerCase()) throw Error('Archive checksum mismatch');
    tmp=await mkdtemp(join(ROOT,'stage-'));
    const archive=join(tmp,'asset.tar.gz'), candidate=join(tmp,'codex');
    await writeFile(archive,bytes,{mode:0o600});
    // Extract only the expected named member, to stdout; never unpack paths from archive.
    const {stdout}=await exec('tar',['-xOzf',archive,member],{encoding:'buffer',maxBuffer:LIMIT,timeout:60000});
    await writeFile(candidate,stdout,{mode:0o700}); await chmod(candidate,0o700);
    if(await detected(candidate)!==latest) throw Error('Binary version mismatch');
    // Do not replace any pre-existing unrelated executable, including races.
    if(!existing) await symlink(MANAGED,BIN);
    else if(!(await stat(BIN))?.isSymbolicLink() || await readlink(BIN)!==MANAGED) throw Error('Codex link changed');
    try { await rename(candidate,MANAGED); } catch(e) { if(!existing && (await stat(BIN))?.isSymbolicLink() && await readlink(BIN)===MANAGED) await rm(BIN); throw e; }
    console.log(`[codex-sync] installed ${latest}; refresh Magpie models after version cache expires`);
  } finally { if(tmp) await rm(tmp,{recursive:true,force:true}); await rm(lock,{recursive:true,force:true}); }
}
let timer;
export const CodexVersionSync = async () => {
  if(!timer) {
    const run=()=>sync().catch(e=>console.error('[codex-sync]',e.message));
    void run(); timer=setInterval(run,INTERVAL); timer.unref?.();
  }
  return {};
};
export const _internal={version,cmp};
