import { mkdir, mkdtemp, open, writeFile, link, rename, rm } from 'node:fs/promises';
import { constants } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname, resolve } from 'node:path';

const VERSION = '0.2.0';
const REGISTRY = 'https://registry.npmjs.org/@openai%2fcodex/latest';
const INTERVAL = 6 * 60 * 60 * 1000;
const log = (...args) => console.log('[codex-sync]', ...args);
const stable = v => typeof v === 'string' && /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(v) && v.split('.').every(n => Number.isSafeInteger(Number(n)));
function compare(a, b) {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i] ? 1 : -1;
  return 0;
}
function cachePath() { return join(resolve(process.env.CODEX_HOME || join(homedir(), '.codex')), 'models_cache.json'); }
async function inspect(path) {
  let f;
  try { f = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); }
  catch (e) { if (e.code === 'ENOENT') return { kind: 'missing' }; throw e; }
  try {
    const st = await f.stat();
    if (!st.isFile() || st.size > 4096) return { kind: 'protected' };
    const buf = Buffer.alloc(4097);
    const { bytesRead } = await f.read(buf, 0, buf.length, 0);
    if (bytesRead > 4096 || bytesRead !== st.size) return { kind: 'protected' };
    const raw = buf.subarray(0, bytesRead).toString('utf8');
    let data;
    try { data = JSON.parse(raw); } catch { return { kind: 'protected' }; }
    if (!data || typeof data !== 'object' || Array.isArray(data) || Object.keys(data).length !== 1 || !stable(data.client_version)) return { kind: 'protected' };
    return { kind: 'version-only', raw, value: data.client_version, dev: st.dev, ino: st.ino, mtime: st.mtimeMs, ctime: st.ctimeMs };
  } finally { await f.close(); }
}
async function updateCache(path, latest) {
  if (!stable(latest)) throw Error('Invalid stable version');
  const before = await inspect(path);
  if (before.kind === 'protected') return { status: 'protected' };
  if (before.kind === 'version-only' && compare(before.value, latest) >= 0) return { status: 'current', version: before.value };
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = await mkdtemp(join(dirname(path), '.codex-sync-lite-'));
  const candidate = join(tmp, 'cache.json');
  try {
    await writeFile(candidate, JSON.stringify({ client_version: latest }) + '\n', { flag: 'wx', mode: 0o600 });
    if (before.kind === 'missing') {
      try { await link(candidate, path); } catch (e) { if (e.code === 'EEXIST') return { status: 'changed' }; throw e; }
    } else {
      const now = await inspect(path);
      if (now.kind !== 'version-only' || now.raw !== before.raw || now.dev !== before.dev || now.ino !== before.ino || now.mtime !== before.mtime || now.ctime !== before.ctime) return { status: 'changed' };
      // Atomic publication, not a cross-process compare-and-swap. Do not run alongside a CLI writing this cache.
      await rename(candidate, path);
    }
    return { status: 'updated', previous: before.value ?? null, version: latest };
  } finally { await rm(tmp, { recursive: true, force: true }); }
}
async function latestVersion(fetcher = fetch) {
  const response = await fetcher(REGISTRY, { headers: { Accept: 'application/json', 'User-Agent': 'magpie-codex-version-sync/' + VERSION }, redirect: 'error', signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw Error('npm metadata HTTP ' + response.status);
  const data = await response.json();
  if (data.name !== '@openai/codex' || !stable(data.version)) throw Error('Invalid official npm stable metadata');
  return data.version;
}
async function sync() {
  const path = cachePath();
  log('checking npm latest; cache:', path);
  const latest = await latestVersion();
  log('npm latest', latest);
  const result = await updateCache(path, latest);
  if (result.status === 'protected') log('skipped: existing real or unrecognized cache is protected');
  else if (result.status === 'changed') log('skipped: cache changed during sync');
  else if (result.status === 'current') log('already current', result.version);
  else log('synced client_version', result.previous ?? '(new)', '->', result.version);
  log('done:', result.status, '; refresh provider models after Magpie version cache expires');
  return result;
}
let timer, active;
function run() {
  if (!active) active = sync().catch(e => log('sync failed:', e.message)).finally(() => { active = undefined; });
  return active;
}
log('v' + VERSION + ' Lite module loaded; no CLI downloads');
export const CodexVersionSync = async () => {
  if (!timer) {
    void run();
    timer = setInterval(() => { void run(); }, INTERVAL);
    timer.unref?.();
    log('periodic sync scheduled every 6h while host remains alive');
  }
  return {};
};
export const _internal = { stable, compare, cachePath, inspect, updateCache, latestVersion };
