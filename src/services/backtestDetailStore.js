const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const DETAIL_FIELDS = new Set(['trades', 'equityCurve', 'chartData']);
const DEFAULT_ARCHIVE_ROOT = 'F:\\sata for codex\\QuantMatrix_MT5_Data_Lake\\backtest_exports';

function createBacktestId() {
  return `bt_${crypto.randomUUID()}`;
}

function getStoreDir(options = {}) {
  return options.storeDir
    || process.env.BACKTEST_DETAIL_STORE_DIR
    || path.join(process.cwd(), 'data', 'trading', 'backtest_details');
}

function safeId(id) {
  return String(id || '').replace(/[^a-zA-Z0-9._-]/g, '_');
}

function getFilePath(id, options = {}) {
  return path.join(getStoreDir(options), `${safeId(id)}.json.gz`);
}

function getArchiveFilePath(id, options = {}) {
  const archiveRoot = options.archiveRoot || process.env.BACKTEST_ARCHIVE_ROOT || DEFAULT_ARCHIVE_ROOT;
  return path.join(archiveRoot, 'backtest_details', `${safeId(id)}.json.gz`);
}

async function gzipJson(value) {
  const input = Buffer.from(JSON.stringify(value), 'utf8');
  return new Promise((resolve, reject) => zlib.gzip(input, (error, output) => (error ? reject(error) : resolve(output))));
}

async function gunzipJson(value) {
  const output = await new Promise((resolve, reject) => zlib.gunzip(value, (error, result) => (error ? reject(error) : resolve(result))));
  return JSON.parse(output.toString('utf8'));
}

async function writeAtomic(filePath, payload) {
  await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
  const temporary = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await fs.promises.writeFile(temporary, payload);
  await fs.promises.rename(temporary, filePath);
}

function extractDetails(record = {}, id = record._id || record.backtestId) {
  return {
    schemaVersion: 1,
    backtestId: id,
    savedAt: new Date().toISOString(),
    trades: Array.isArray(record.trades) ? record.trades : [],
    equityCurve: Array.isArray(record.equityCurve) ? record.equityCurve : [],
    chartData: record.chartData === undefined ? null : record.chartData,
  };
}

function compactRecord(record = {}) {
  return Object.fromEntries(Object.entries(record).filter(([key]) => !DETAIL_FIELDS.has(key)));
}

async function save(id, record, options = {}) {
  if (!id) throw new Error('Backtest detail id is required');
  const details = extractDetails(record, id);
  const filePath = getFilePath(id, options);
  await writeAtomic(filePath, await gzipJson(details));
  return {
    storage: 'gzip_sidecar',
    schemaVersion: details.schemaVersion,
    backtestId: id,
  };
}

async function load(id, options = {}) {
  try {
    return await gunzipJson(await fs.promises.readFile(getFilePath(id, options)));
  } catch (error) {
    if (error.code === 'ENOENT') {
      try {
        return await gunzipJson(await fs.promises.readFile(getArchiveFilePath(id, options)));
      } catch (archiveError) {
        if (archiveError.code === 'ENOENT') return null;
        throw archiveError;
      }
    }
    throw error;
  }
}

async function remove(id, options = {}) {
  await Promise.all([
    fs.promises.rm(getFilePath(id, options), { force: true }),
    fs.promises.rm(getArchiveFilePath(id, options), { force: true }),
  ]);
}

function hydrate(record, details) {
  if (!record || !details) return record;
  return {
    ...record,
    trades: Array.isArray(details.trades) ? details.trades : [],
    equityCurve: Array.isArray(details.equityCurve) ? details.equityCurve : [],
    chartData: details.chartData === undefined ? null : details.chartData,
  };
}

module.exports = {
  compactRecord,
  createBacktestId,
  extractDetails,
  getFilePath,
  getArchiveFilePath,
  getStoreDir,
  hydrate,
  load,
  remove,
  save,
};
