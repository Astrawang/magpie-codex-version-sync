import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _internal as lib } from './index.mjs';
async function fixture(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'codex-sync-test-'));
  try { await fn(join(dir, 'models_cache.json'), dir); }
  finally { await rm(dir, { recursive: true, force: true }); }
}
test('creates absent cache and adopts exact manual version-only file; no downgrade', () => fixture(async path => {
  assert.equal((await lib.updateCache(path, '0.172.0')).status, 'updated');
  assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), { client_version: '0.172.0' });
  assert.equal((await lib.updateCache(path, '0.172.0')).status, 'current');
  assert.equal((await lib.updateCache(path, '0.171.0')).status, 'current');
  await writeFile(path, '{"client_version":"0.172.0"}\n');
  assert.equal((await lib.updateCache(path, '0.173.0')).status, 'updated');
  assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), { client_version: '0.173.0' });
}));
test('protects real, malformed and unexpected caches', () => fixture(async path => {
  for (const raw of ['{"client_version":"0.1.0","models":[]}', 'invalid', '{"client_version":"0.1.0","etag":"x"}', '{"client_version":"bad"}', 'x'.repeat(5000)]) {
    await writeFile(path, raw);
    assert.equal((await lib.updateCache(path, '0.173.0')).status, 'protected');
    assert.equal(await readFile(path, 'utf8'), raw);
  }
}));
test('does not follow symlink', () => fixture(async (path, dir) => {
  const other = join(dir, 'other'); await writeFile(other, '{}'); await symlink(other, path);
  await assert.rejects(lib.updateCache(path, '0.173.0'));
  assert.equal(await readFile(other, 'utf8'), '{}');
}));
test('validates npm response and rejects invalid versions', async () => {
  assert.equal(await lib.latestVersion(async () => ({ ok: true, json: async () => ({ name: '@openai/codex', version: '0.172.0' }) })), '0.172.0');
  await assert.rejects(lib.latestVersion(async () => ({ ok: false, status: 403 })));
  await assert.rejects(lib.latestVersion(async () => ({ ok: true, json: async () => ({ name: '@openai/codex', version: '0.173.0-beta.1' }) })));
  assert.equal(lib.compare('0.10.0', '0.9.0'), 1);
});
