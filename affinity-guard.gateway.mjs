// Read-only gateway diagnostics. Does NOT override Magpie's account rest/failover.
const NETWORK = /(?:\beof\b|connection.?reset|econnreset|econnrefused|etimedout|timeout|timed.?out|dns|enotfound|eai_again|tls|handshake|network|upstream|broken.?pipe|socket|unreachable)/i;
const AUTH = /(?:unauthori[sz]ed|invalid.?token|invalid.?credential|authentication|forbidden|permission)/i;
const QUOTA = /(?:quota|credit.?exhaust|insufficient.?credit|billing.?limit)/i;
const RATE = /(?:rate.?limit|too.?many.?requests)/i;

export function classifyFailure(row) {
  if (!row || typeof row !== 'object' || row.rejected === true) return 'ignore';
  const status = Number(row.status);
  const type = typeof row.errType === 'string' ? row.errType.slice(0, 160) : '';
  if (status >= 200 && status < 400) return 'success';
  if (QUOTA.test(type)) return 'quota-suspected';
  if (status === 429 || RATE.test(type)) return 'rate-limit';
  if (status === 401 || status === 403 || AUTH.test(type)) return 'auth-suspected';
  if ([502, 503, 504].includes(status) || NETWORK.test(type)) return 'transport-suspected';
  if (!Number.isFinite(status) || status <= 0) return 'unknown';
  if (status >= 400) return 'other-error';
  return 'unknown';
}

// onUsage has no session id, raw error message or direct failover controls.
const counts = new Map();
function boundedInt(value, fallback, min, max) {
  const n = Number(value);
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
}
export function onUsage(row, options = {}) {
  if (options?.affinityDiagnostics === false) return;
  const category = classifyFailure(row);
  if (category === 'success' || category === 'ignore') return;
  if (options?.affinityNetworkOnly === true && category !== 'transport-suspected') return;
  const windowMs = boundedInt(options?.affinityLogWindowMs, 60000, 1000, 3600000);
  const every = boundedInt(options?.affinityLogEvery, 10, 1, 1000);
  const provider = typeof row.provider === 'string' ? row.provider.slice(0, 80) : 'unknown';
  const model = typeof row.model === 'string' ? row.model.slice(0, 80) : 'unknown';
  const key = JSON.stringify([provider, model, category]);
  const now = Date.now();
  let item = counts.get(key);
  if (!item || now - item.start >= windowMs) item = {start:now,count:0};
  item.count++;
  counts.set(key,item);
  if (counts.size > 256) {
    for (const [k,v] of counts) if (now - v.start >= windowMs) counts.delete(k);
    if (counts.size > 256) counts.delete(counts.keys().next().value);
  }
  if (item.count === 1 || item.count % every === 0) {
    const status = Number.isInteger(Number(row.status)) ? Number(row.status) : '?';
    console.log('[affinity-guard] diagnostic only:', category,
      'provider=' + provider, 'model=' + model, 'status=' + status,
      'count-in-window=' + item.count,
      'core routing, account rest, and session affinity are NOT controlled by this plugin');
  }
}
