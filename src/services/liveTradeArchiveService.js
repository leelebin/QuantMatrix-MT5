const fs = require('fs');
const os = require('os');
const path = require('path');
const { DATA_GROUP_DIRS, tradesDb } = require('../config/db');
const { normalizeDateValue } = require('../utils/tradeTime');

const ARCHIVE_VERSION = 1;
const DEFAULT_RETENTION_DAYS = 60;
const DEFAULT_BATCH_LIMIT = 500;
const ARCHIVE_CONFIRM_TOKEN = 'ARCHIVE_CLOSED_LIVE_TRADES';
const IS_TEST_ENV = process.env.NODE_ENV === 'test'
  || typeof process.env.JEST_WORKER_ID !== 'undefined';

function round2(value) {
  return Math.round(Number(value || 0) * 100) / 100;
}

function parseBoolean(value, fallback = false) {
  if (value == null || value === '') return fallback;
  const normalized = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes', 'y', 'on'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'n', 'off'].includes(normalized)) return false;
  return fallback;
}

function getDefaultArchiveDir() {
  if (process.env.LIVE_TRADE_ARCHIVE_DIR) {
    return process.env.LIVE_TRADE_ARCHIVE_DIR;
  }

  if (IS_TEST_ENV) {
    return path.join(
      os.tmpdir(),
      'quantmatrix-mt5-test-live-trades-archive',
      String(process.env.JEST_WORKER_ID || process.pid)
    );
  }

  const historyDir = DATA_GROUP_DIRS?.history || path.resolve(process.cwd(), 'data', 'history');
  return path.join(historyDir, 'live-trades-archive');
}

function getArchiveDir(options = {}) {
  return options.archiveDir || getDefaultArchiveDir();
}

function ensureDir(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function toDate(value) {
  return normalizeDateValue(value);
}

function getReferenceDate(record = {}) {
  return toDate(record.closedAt)
    || toDate(record.openedAt)
    || toDate(record.brokerSyncedAt)
    || new Date();
}

function getArchiveMonth(record = {}) {
  const date = getReferenceDate(record);
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

function getArchiveFilePath(record = {}, options = {}) {
  return path.join(getArchiveDir(options), `live-trades-${getArchiveMonth(record)}.jsonl`);
}

function listArchiveFiles(options = {}) {
  const archiveDir = getArchiveDir(options);
  if (!fs.existsSync(archiveDir)) return [];
  const files = fs.readdirSync(archiveDir)
    .filter((name) => /^live-trades-\d{4}-\d{2}\.jsonl$/.test(name))
    .map((name) => path.join(archiveDir, name))
    .sort();

  return options.descending === false ? files : files.reverse();
}

function getFileSizeBytes(filePath) {
  try {
    return fs.statSync(filePath).size;
  } catch (_) {
    return 0;
  }
}

function readJsonl(filePath) {
  if (!fs.existsSync(filePath)) return [];
  const text = fs.readFileSync(filePath, 'utf8');
  if (!text.trim()) return [];
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

function writeJsonl(filePath, records) {
  ensureDir(path.dirname(filePath));
  const body = records.map((record) => JSON.stringify(record)).join('\n');
  fs.writeFileSync(filePath, body ? `${body}\n` : '', 'utf8');
}

function appendJsonl(filePath, records) {
  if (!records.length) return;
  ensureDir(path.dirname(filePath));
  const body = records.map((record) => JSON.stringify(record)).join('\n');
  fs.appendFileSync(filePath, `${body}\n`, 'utf8');
}

function getArchiveStatus(options = {}) {
  const archiveDir = getArchiveDir(options);
  const files = listArchiveFiles({ ...options, descending: false }).map((filePath) => {
    const rows = readJsonl(filePath);
    const dates = rows
      .map(getReferenceDate)
      .filter((date) => date && !Number.isNaN(date.getTime()))
      .sort((left, right) => left.getTime() - right.getTime());

    return {
      name: path.basename(filePath),
      path: filePath,
      sizeBytes: getFileSizeBytes(filePath),
      sizeMb: round2(getFileSizeBytes(filePath) / 1024 / 1024),
      records: rows.length,
      firstTradeAt: dates[0] ? dates[0].toISOString() : null,
      lastTradeAt: dates[dates.length - 1] ? dates[dates.length - 1].toISOString() : null,
    };
  });

  const totalSizeBytes = files.reduce((sum, file) => sum + file.sizeBytes, 0);
  const totalRecords = files.reduce((sum, file) => sum + file.records, 0);

  return {
    archiveDir,
    exists: fs.existsSync(archiveDir),
    files,
    totalFiles: files.length,
    totalRecords,
    totalSizeBytes,
    totalSizeMb: round2(totalSizeBytes / 1024 / 1024),
    retentionDays: getRetentionDays(options.retentionDays),
    batchLimit: getBatchLimit(options.limit),
    requireBrokerSync: options.requireBrokerSync != null
      ? options.requireBrokerSync !== false
      : parseBoolean(process.env.LIVE_TRADE_ARCHIVE_REQUIRE_BROKER_SYNC, true),
  };
}

function getRecordId(record = {}) {
  return String(record._id || record.archiveMetadata?.originalId || '').trim();
}

function getExistingIdSet(filePath) {
  const ids = new Set();
  for (const record of readJsonl(filePath)) {
    const id = getRecordId(record);
    if (id) ids.add(id);
  }
  return ids;
}

function isClosed(record = {}) {
  return String(record.status || '').toUpperCase() === 'CLOSED';
}

// Presence, not validity/delivery state, reserves the complete source record.
// Archival of acknowledged sources needs a separate journal-retention contract.
function hasRiskAccountingOutbox(record = {}) {
  return Object.prototype.hasOwnProperty.call(record, 'riskAccountingOutbox');
}

function assertRiskAccountingSourceMutable(record = {}, fields = {}) {
  if (hasRiskAccountingOutbox(record) || Object.keys(fields).some((key) => (
    key === 'riskAccountingOutbox' || key.startsWith('riskAccountingOutbox.')
  ))) {
    throw Object.assign(new Error('Risk accounting source is immutable outside its delivery contract'), {
      code: 'RISK_ACCOUNTING_SOURCE_REQUIRES_REVIEW', reconciliationStatus: 'needs-review',
    });
  }
}

function hasBrokerFinality(record = {}) {
  return Boolean(
    record.brokerSyncedAt
    || record.mt5CloseDealId
    || ['history_sync', 'history_import', 'position', 'order'].includes(String(record.brokerSyncSource || ''))
  );
}

function isArchiveCandidate(record = {}, options = {}) {
  if (!isClosed(record) || hasRiskAccountingOutbox(record)) return false;

  const closedAt = toDate(record.closedAt);
  if (!closedAt) return false;

  const cutoff = options.cutoff instanceof Date ? options.cutoff : toDate(options.cutoff);
  if (cutoff && closedAt >= cutoff) return false;

  const requireBrokerSync = options.requireBrokerSync !== false;
  if (requireBrokerSync && !hasBrokerFinality(record)) return false;

  return true;
}

function buildArchiveRecord(record = {}, archivedAt = new Date()) {
  return {
    ...record,
    archiveMetadata: {
      ...(record.archiveMetadata || {}),
      archiveVersion: ARCHIVE_VERSION,
      archiveSource: 'trades.db',
      originalId: record._id || record.archiveMetadata?.originalId || null,
      archivedAt: archivedAt.toISOString(),
    },
  };
}

function compareValues(actual, expected, fieldName = '') {
  const expectedDate = expected instanceof Date ? expected : null;
  const fieldLooksDateLike = /(?:At|Date|Time)$/i.test(fieldName);
  if (expectedDate || fieldLooksDateLike || (actual && typeof actual === 'object' && actual.$$date != null)) {
    const actualDate = toDate(actual);
    const compareDate = expectedDate || toDate(expected);
    if (actualDate && compareDate) return actualDate.getTime() - compareDate.getTime();
  }

  if (typeof actual === 'number' || typeof expected === 'number') {
    const left = Number(actual);
    const right = Number(expected);
    if (Number.isFinite(left) && Number.isFinite(right)) return left - right;
  }

  return String(actual ?? '').localeCompare(String(expected ?? ''));
}

function equalValues(actual, expected, fieldName = '') {
  if (expected instanceof Date || /(?:At|Date|Time)$/i.test(fieldName)) {
    const actualDate = toDate(actual);
    const expectedDate = toDate(expected);
    return Boolean(actualDate && expectedDate && actualDate.getTime() === expectedDate.getTime());
  }
  return actual === expected || String(actual ?? '') === String(expected ?? '');
}

function getField(record = {}, fieldName = '') {
  if (!fieldName.includes('.')) return record[fieldName];
  return fieldName.split('.').reduce((value, key) => (
    value && typeof value === 'object' ? value[key] : undefined
  ), record);
}

function matchesFieldCondition(record, fieldName, condition) {
  const actual = getField(record, fieldName);
  if (!condition || typeof condition !== 'object' || condition instanceof Date || Array.isArray(condition)) {
    return equalValues(actual, condition, fieldName);
  }

  for (const [operator, expected] of Object.entries(condition)) {
    if (operator === '$gte' && compareValues(actual, expected, fieldName) < 0) return false;
    if (operator === '$gt' && compareValues(actual, expected, fieldName) <= 0) return false;
    if (operator === '$lte' && compareValues(actual, expected, fieldName) > 0) return false;
    if (operator === '$lt' && compareValues(actual, expected, fieldName) >= 0) return false;
    if (operator === '$in' && (!Array.isArray(expected) || !expected.some((item) => equalValues(actual, item, fieldName)))) return false;
    if (operator === '$ne' && equalValues(actual, expected, fieldName)) return false;
    if (operator === '$exists') {
      const exists = actual !== undefined;
      if (Boolean(expected) !== exists) return false;
    }
  }

  return true;
}

function matchesQuery(record = {}, query = {}) {
  for (const [fieldName, condition] of Object.entries(query || {})) {
    if (fieldName === '$or') {
      if (!Array.isArray(condition) || !condition.some((item) => matchesQuery(record, item))) return false;
      continue;
    }
    if (fieldName === '$and') {
      if (!Array.isArray(condition) || !condition.every((item) => matchesQuery(record, item))) return false;
      continue;
    }
    if (!matchesFieldCondition(record, fieldName, condition)) return false;
  }

  return true;
}

function sortRows(rows = [], sort = null) {
  if (!sort || typeof sort !== 'object') return rows;
  const entries = Object.entries(sort);
  if (!entries.length) return rows;
  const [fieldName, direction] = entries[0];
  const multiplier = Number(direction) < 0 ? -1 : 1;
  return rows.slice().sort((left, right) => (
    compareValues(getField(left, fieldName), getField(right, fieldName), fieldName) * multiplier
  ));
}

function dedupeById(rows = []) {
  const seen = new Set();
  const result = [];
  for (const row of rows) {
    const id = getRecordId(row);
    const ref = row.mt5PositionId || row.mt5EntryDealId || row.mt5CloseDealId || row.mt5OrderId;
    const key = id || (ref ? `ref:${ref}` : null);
    if (!key) {
      result.push(row);
      continue;
    }
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(row);
  }
  return result;
}

async function findArchivedTrades(query = {}, options = {}) {
  const limit = Math.max(0, Number(options.limit) || 0);
  const rows = [];

  for (const filePath of listArchiveFiles(options)) {
    const fileRows = readJsonl(filePath)
      .filter((record) => matchesQuery(record, query))
      .map((record) => ({
        ...record,
        archiveMetadata: {
          ...(record.archiveMetadata || {}),
          archivePath: filePath,
        },
      }));
    rows.push(...fileRows);
  }

  const sorted = sortRows(rows, options.sort);
  return limit > 0 ? sorted.slice(0, limit) : sorted;
}

async function findTrades(query = {}, options = {}) {
  const includeHot = options.includeHot !== false;
  const includeArchive = options.includeArchive !== false;
  const limit = Math.max(0, Number(options.limit) || 0);
  let hotRows = [];
  if (includeHot) {
    const cursorOrRows = (options.db || tradesDb).find(query);
    if (
      cursorOrRows
      && !Array.isArray(cursorOrRows)
      && typeof cursorOrRows.sort === 'function'
      && options.sort
    ) {
      const sortedCursor = cursorOrRows.sort(options.sort);
      hotRows = limit > 0 && typeof sortedCursor.limit === 'function'
        ? await sortedCursor.limit(limit)
        : await sortedCursor;
    } else {
      hotRows = await cursorOrRows;
    }
  }
  if (!Array.isArray(hotRows)) hotRows = [];
  const archivedRows = includeArchive ? await findArchivedTrades(query, options) : [];
  const rows = sortRows(dedupeById([...hotRows, ...archivedRows]), options.sort);
  return limit > 0 ? rows.slice(0, limit) : rows;
}

async function findArchivedTradeById(id, options = {}) {
  const target = String(id || '').trim();
  if (!target) return null;
  for (const filePath of listArchiveFiles(options)) {
    const record = readJsonl(filePath).find((item) => getRecordId(item) === target);
    if (record) {
      return {
        ...record,
        archiveMetadata: {
          ...(record.archiveMetadata || {}),
          archivePath: filePath,
        },
      };
    }
  }
  return null;
}

async function findArchivedTradeByBrokerRefs(refs = {}, options = {}) {
  const accountFilter = refs.accountKey ? { accountKey: refs.accountKey } : {};
  const candidates = [
    refs.positionId ? { ...accountFilter, mt5PositionId: String(refs.positionId) } : null,
    refs.entryDealId ? { ...accountFilter, mt5EntryDealId: String(refs.entryDealId) } : null,
    refs.closeDealId ? { ...accountFilter, mt5CloseDealId: String(refs.closeDealId) } : null,
    refs.orderId ? { ...accountFilter, mt5OrderId: String(refs.orderId) } : null,
  ].filter(Boolean);

  for (const query of candidates) {
    const rows = await findArchivedTrades(query, { ...options, limit: 1 });
    if (rows[0]) return rows[0];
  }

  return null;
}

async function updateArchivedTradeById(id, fields = {}, options = {}) {
  const target = String(id || '').trim();
  if (!target) return null;
  assertRiskAccountingSourceMutable({}, fields);

  for (const filePath of listArchiveFiles(options)) {
    const rows = readJsonl(filePath);
    const index = rows.findIndex((record) => getRecordId(record) === target);
    if (index < 0) continue;

    const current = rows[index];
    assertRiskAccountingSourceMutable(current, fields);
    rows[index] = {
      ...current,
      ...fields,
      _id: current._id,
      archiveMetadata: {
        ...(current.archiveMetadata || {}),
        ...(fields.archiveMetadata || {}),
        archiveVersion: ARCHIVE_VERSION,
        archiveSource: 'trades.db',
        originalId: current.archiveMetadata?.originalId || current._id || target,
        archiveUpdatedAt: new Date().toISOString(),
      },
    };
    writeJsonl(filePath, rows);
    return rows[index];
  }

  return null;
}

function getRetentionDays(value) {
  const selected = value ?? process.env.LIVE_TRADE_ARCHIVE_RETENTION_DAYS;
  return Math.max(1, Number(selected) || DEFAULT_RETENTION_DAYS);
}

function getBatchLimit(value) {
  const selected = value ?? process.env.LIVE_TRADE_ARCHIVE_BATCH_LIMIT;
  return Math.max(1, Number(selected) || DEFAULT_BATCH_LIMIT);
}

async function resolveDatastore(db) {
  if (db && db.__isLazyDatastore && typeof db.__load === 'function') {
    return db.__load();
  }
  return db;
}

async function compactDb(db) {
  const realDb = await resolveDatastore(db);
  if (!realDb?.persistence || typeof realDb.persistence.compactDatafile !== 'function') {
    return { compacted: false, reason: 'compactDatafile not supported' };
  }

  return new Promise((resolve) => {
    let resolved = false;
    const finish = (result) => {
      if (resolved) return;
      resolved = true;
      resolve(result);
    };
    if (typeof realDb.once === 'function') {
      realDb.once('compactionDone', () => finish({ compacted: true }));
    }
    realDb.persistence.compactDatafile();
    setTimeout(() => finish({ compacted: true, reason: 'compaction event timeout' }), 30000).unref?.();
  });
}

async function verifyArchiveOutcome({ db, candidates = [], options = {} } = {}) {
  const ids = candidates.map(getRecordId).filter(Boolean);
  const archivedMissingIds = [];
  const stillInHotIds = [];

  for (const id of ids) {
    const archived = await findArchivedTradeById(id, options);
    if (!archived) archivedMissingIds.push(id);

    const hot = db && typeof db.findOne === 'function' ? await db.findOne({ _id: id }) : null;
    if (hot) stillInHotIds.push(id);
  }

  return {
    checked: ids.length,
    archivedAvailable: ids.length - archivedMissingIds.length,
    removedFromHotConfirmed: ids.length - stillInHotIds.length,
    archivedMissingIds,
    stillInHotIds,
    passed: archivedMissingIds.length === 0 && stillInHotIds.length === 0,
  };
}

async function archiveClosedTrades(options = {}) {
  const db = options.db || tradesDb;
  const now = options.now instanceof Date ? options.now : new Date();
  const retentionDays = getRetentionDays(options.retentionDays);
  const limit = getBatchLimit(options.limit);
  const cutoff = new Date(now.getTime() - retentionDays * 24 * 60 * 60 * 1000);
  const dryRun = options.dryRun !== false;
  const requireBrokerSync = options.requireBrokerSync != null
    ? options.requireBrokerSync !== false
    : parseBoolean(process.env.LIVE_TRADE_ARCHIVE_REQUIRE_BROKER_SYNC, true);

  if (!dryRun && options.confirm !== ARCHIVE_CONFIRM_TOKEN) {
    const error = new Error(`Refusing to archive live trades without --confirm=${ARCHIVE_CONFIRM_TOKEN}`);
    error.code = 'LIVE_TRADE_ARCHIVE_CONFIRMATION_REQUIRED';
    throw error;
  }

  const rawCandidates = await db
    .find({ status: 'CLOSED', closedAt: { $lt: cutoff } })
    .sort({ closedAt: 1 })
    .limit(limit);
  const candidates = rawCandidates.filter((record) => isArchiveCandidate(record, { cutoff, requireBrokerSync }));
  const skipped = rawCandidates.length - candidates.length;
  const retainedForReview = rawCandidates.filter(hasRiskAccountingOutbox).map((record) => ({
    id: getRecordId(record), reason: 'RISK_ACCOUNTING_SOURCE_REQUIRES_REVIEW',
  }));
  const files = {};
  const sample = candidates.slice(0, 10).map((record) => ({
    _id: record._id,
    symbol: record.symbol,
    strategy: record.strategy,
    openedAt: record.openedAt,
    closedAt: record.closedAt,
    profitLoss: record.profitLoss,
    archiveFile: path.basename(getArchiveFilePath(record, options)),
  }));

  if (dryRun) {
    return {
      dryRun,
      retentionDays,
      cutoff: cutoff.toISOString(),
      limit,
      requireBrokerSync,
      matched: rawCandidates.length,
      eligible: candidates.length,
      skipped,
      archived: 0,
      removedFromHot: 0,
      retainedForReview,
      reconciliationStatus: retainedForReview.length ? 'needs-review' : null,
      files,
      sample,
      completedAt: new Date().toISOString(),
    };
  }

  let archived = 0;
  let alreadyArchived = 0;
  const archivedAt = new Date();
  const byFile = new Map();
  for (const record of candidates) {
    const filePath = getArchiveFilePath(record, options);
    if (!byFile.has(filePath)) byFile.set(filePath, []);
    byFile.get(filePath).push(record);
  }

  for (const [filePath, records] of byFile.entries()) {
    const existingIds = getExistingIdSet(filePath);
    const newRecords = [];
    for (const record of records) {
      const id = getRecordId(record);
      if (id && existingIds.has(id)) {
        alreadyArchived += 1;
        continue;
      }
      newRecords.push(buildArchiveRecord(record, archivedAt));
      if (id) existingIds.add(id);
    }
    appendJsonl(filePath, newRecords);
    archived += newRecords.length;
    files[path.basename(filePath)] = {
      path: filePath,
      appended: newRecords.length,
      alreadyArchived: records.length - newRecords.length,
    };
  }

  let removedFromHot = 0;
  for (const record of candidates) {
    const id = getRecordId(record);
    if (!id) continue;
    // The outbox may have been atomically attached after candidate selection.
    // Rechecking only in JavaScript would leave the same check/remove race.
    const removed = await db.remove({ _id: id, status: 'CLOSED', closedAt: record.closedAt,
      riskAccountingOutbox: { $exists: false } }, {});
    if (removed === 1) removedFromHot += 1;
    else retainedForReview.push({ id, reason: 'ARCHIVE_SOURCE_DELETE_UNCONFIRMED' });
  }

  const verification = await verifyArchiveOutcome({ db, candidates, options });
  const compact = options.compact === true ? await compactDb(db) : { compacted: false, reason: 'not requested' };

  return {
    dryRun,
    retentionDays,
    cutoff: cutoff.toISOString(),
    limit,
    requireBrokerSync,
    matched: rawCandidates.length,
    eligible: candidates.length,
    skipped,
    archived,
    alreadyArchived,
    removedFromHot,
    retainedForReview,
    reconciliationStatus: retainedForReview.length ? 'needs-review' : null,
    files,
    sample,
    verification,
    compact,
    completedAt: new Date().toISOString(),
  };
}

module.exports = {
  ARCHIVE_CONFIRM_TOKEN,
  ARCHIVE_VERSION,
  DEFAULT_BATCH_LIMIT,
  DEFAULT_RETENTION_DAYS,
  archiveClosedTrades,
  buildArchiveRecord,
  findArchivedTradeByBrokerRefs,
  findArchivedTradeById,
  findArchivedTrades,
  findTrades,
  getArchiveStatus,
  getArchiveDir,
  getArchiveFilePath,
  listArchiveFiles,
  readJsonl,
  writeJsonl,
  isArchiveCandidate,
  hasRiskAccountingOutbox,
  assertRiskAccountingSourceMutable,
  matchesQuery,
  sortRows,
  verifyArchiveOutcome,
  updateArchivedTradeById,
};
