const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const DEFAULT_ROOT = path.join(process.cwd(), 'data', 'history', 'research_trial_ledgers');

function getRoot(options = {}) {
  return options.rootDir || process.env.RESEARCH_TRIAL_LEDGER_DIR || DEFAULT_ROOT;
}

function getLedgerPath(runId, options = {}) {
  return path.join(getRoot(options), `${String(runId)}.jsonl.gz`);
}

async function gzip(payload) {
  return new Promise((resolve, reject) => zlib.gzip(payload, (error, data) => (error ? reject(error) : resolve(data))));
}

async function gunzip(payload) {
  return new Promise((resolve, reject) => zlib.gunzip(payload, (error, data) => (error ? reject(error) : resolve(data))));
}

async function writeLedger(runId, rows = [], options = {}) {
  const filePath = getLedgerPath(runId, options);
  await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
  const body = (Array.isArray(rows) ? rows : []).map((row) => JSON.stringify(row)).join('\n');
  const payload = await gzip(Buffer.from(body ? `${body}\n` : '', 'utf8'));
  const temporary = `${filePath}.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  await fs.promises.writeFile(temporary, payload);
  await fs.promises.rename(temporary, filePath);
  return {
    path: filePath,
    format: 'jsonl.gz',
    rows: Array.isArray(rows) ? rows.length : 0,
    sha256: crypto.createHash('sha256').update(payload).digest('hex'),
    bytes: payload.length,
  };
}

async function readLedger(reference, options = {}) {
  if (!reference) return [];
  const filePath = reference.path || getLedgerPath(reference.runId || reference, options);
  const raw = (await gunzip(await fs.promises.readFile(filePath))).toString('utf8').trim();
  return raw ? raw.split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line)) : [];
}

async function verifyLedger(reference) {
  if (!reference?.path) return { valid: false, status: 'missing_reference' };
  try {
    const payload = await fs.promises.readFile(reference.path);
    const sha256 = crypto.createHash('sha256').update(payload).digest('hex');
    const rows = await readLedger(reference);
    return {
      valid: !reference.sha256 || sha256 === reference.sha256,
      status: !reference.sha256 || sha256 === reference.sha256 ? 'verified' : 'hash_mismatch',
      sha256,
      rows: rows.length,
    };
  } catch (error) {
    return { valid: false, status: error.code === 'ENOENT' ? 'not_found' : 'error', error: error.message };
  }
}

module.exports = { getLedgerPath, getRoot, readLedger, verifyLedger, writeLedger };
