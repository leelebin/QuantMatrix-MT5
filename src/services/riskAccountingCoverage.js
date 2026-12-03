const { verify } = require('node:crypto');
const { stableStringify } = require('./backtestDataQualityService');

const VERSION = 'risk_accounting_demo_coverage_v1';
const MAX_AGE_MS = 5 * 60 * 1000;
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

function verifyDemoCoverage(envelope, key, projection, now) {
  const { receipt, signature } = envelope || {};
  if (!receipt || key?.type !== 'public' || key.asymmetricKeyType !== 'ed25519' || typeof signature !== 'string') return false;
  const at = new Date(now).getTime();
  const { issuedAtMs, expiresAtMs, historyFromMs, historyThroughMs } = receipt;
  if (receipt.version !== VERSION || receipt.scope !== 'paper' || projection.scope !== 'paper'
    || receipt.accountKey !== projection.accountKey || receipt.currency !== projection.currency
    || !Number.isSafeInteger(projection.journalRevision) || projection.journalRevision < 1
    || receipt.journalRevision !== projection.journalRevision || receipt.journalSha256 !== projection.journalSha256
    || projection.internallyConsistent !== true || projection.unresolved.length !== 0
    || ![receipt.journalSha256, receipt.clockContractSha256, receipt.brokerUniverseSha256,
      receipt.localInventorySha256, receipt.cutoverSha256].every(hash)
    || projection.clockContractSha256s.length !== 1
    || projection.clockContractSha256s[0] !== receipt.clockContractSha256
    || ![at, issuedAtMs, expiresAtMs, historyFromMs, historyThroughMs].every(Number.isSafeInteger)
    || historyFromMs < 0 || historyFromMs > Date.parse(projection.utcDay + 'T00:00:00Z') - 86400000
    || historyThroughMs <= historyFromMs || historyThroughMs > issuedAtMs
    || issuedAtMs > at || expiresAtMs <= at || expiresAtMs - historyThroughMs > MAX_AGE_MS
    || new Date(at).toISOString().slice(0, 10) !== projection.utcDay) return false;

  try {
    const decoded = Buffer.from(signature, 'base64');
    return decoded.length === 64 && verify(null, Buffer.from(stableStringify(receipt)), key, decoded);
  } catch (_) {
    return false;
  }
}

module.exports = { VERSION, verifyDemoCoverage };
