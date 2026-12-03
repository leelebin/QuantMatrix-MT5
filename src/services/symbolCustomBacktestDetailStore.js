const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');

const DETAIL_FIELDS = Object.freeze(['trades', 'equityCurve', 'chartData']);
const MAIN_BACKTEST_FIELDS = Object.freeze([
  '_id',
  'symbol',
  'symbolCustomId',
  'symbolCustomName',
  'logicName',
  'mode',
  'status',
  'startDate',
  'endDate',
  'initialBalance',
  'finalBalance',
  'timeframes',
  'parameters',
  'costModel',
  'costModelUsed',
  'summary',
  'performance',
  'candleDiagnostics',
  'validity',
  'dataSnapshot',
  'simulationContract',
  'timeContract',
  'researchIdentity',
  'costScenarios',
  'message',
  'error',
  'completedAt',
  'createdAt',
  'updatedAt',
]);

function cloneValue(value) {
  if (value === undefined) return undefined;
  if (value instanceof Date) return new Date(value);
  return JSON.parse(JSON.stringify(value));
}

function createBacktestId() {
  return `scbt_${crypto.randomUUID()}`;
}

function getDefaultDetailsDir() {
  return process.env.SYMBOL_CUSTOM_BACKTEST_DETAILS_DIR
    || path.join(process.cwd(), 'data', 'trading', 'symbol_custom_backtest_details');
}

function safeDetailFileName(id) {
  return String(id || '').replace(/[^a-zA-Z0-9._-]/g, '_');
}

function getDetailFilePath(id, detailsDir = getDefaultDetailsDir()) {
  return path.join(detailsDir, `${safeDetailFileName(id)}.json`);
}

function getDetailAssetDir(id, detailsDir = getDefaultDetailsDir()) {
  return path.join(detailsDir, safeDetailFileName(id));
}

function getCandleManifestPath(id, detailsDir = getDefaultDetailsDir()) {
  return path.join(getDetailAssetDir(id, detailsDir), 'manifest.json');
}

function toTimeMs(value) {
  const ms = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(ms) ? ms : null;
}

function normalizeCandleForStorage(candle = {}) {
  const timeMs = toTimeMs(candle.time || candle.timestamp || candle.date || candle.datetime);
  if (timeMs == null) return null;

  const normalized = {
    time: new Date(timeMs).toISOString(),
    open: Number(candle.open),
    high: Number(candle.high),
    low: Number(candle.low),
    close: Number(candle.close),
    volume: Number(candle.volume ?? candle.tickVolume ?? candle.tick_volume ?? 0),
  };
  if (!Number.isFinite(normalized.open)
    || !Number.isFinite(normalized.high)
    || !Number.isFinite(normalized.low)
    || !Number.isFinite(normalized.close)) {
    return null;
  }
  if (candle.spread != null) normalized.spread = Number(candle.spread);
  if (candle.spreadPrice != null) normalized.spreadPrice = Number(candle.spreadPrice);
  return normalized;
}

function normalizeCandlesForStorage(candles = []) {
  if (!Array.isArray(candles)) return [];
  return candles
    .map(normalizeCandleForStorage)
    .filter(Boolean)
    .sort((left, right) => toTimeMs(left.time) - toTimeMs(right.time));
}

function getMonthKey(time) {
  const date = new Date(time);
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

function groupCandlesByMonth(candles = []) {
  return candles.reduce((groups, candle) => {
    const key = getMonthKey(candle.time);
    if (!groups[key]) groups[key] = [];
    groups[key].push(candle);
    return groups;
  }, {});
}

function rangesOverlap(leftFrom, leftTo, rightFrom, rightTo) {
  const leftStart = toTimeMs(leftFrom);
  const leftEnd = toTimeMs(leftTo);
  const rightStart = toTimeMs(rightFrom);
  const rightEnd = toTimeMs(rightTo);
  if ([leftStart, leftEnd, rightStart, rightEnd].some((value) => value == null)) return true;
  return leftStart <= rightEnd && rightStart <= leftEnd;
}

async function writeGzipJson(filePath, value) {
  const payload = Buffer.from(`${JSON.stringify(value)}\n`, 'utf8');
  const compressed = await new Promise((resolve, reject) => {
    zlib.gzip(payload, (error, result) => (error ? reject(error) : resolve(result)));
  });
  const tmpFile = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await fs.promises.writeFile(tmpFile, compressed);
  await fs.promises.rename(tmpFile, filePath);
}

async function readGzipJson(filePath) {
  const compressed = await fs.promises.readFile(filePath);
  const raw = await new Promise((resolve, reject) => {
    zlib.gunzip(compressed, (error, result) => (error ? reject(error) : resolve(result)));
  });
  return JSON.parse(raw.toString('utf8'));
}

function pickFields(record = {}, fields = MAIN_BACKTEST_FIELDS) {
  return fields.reduce((picked, field) => {
    if (Object.prototype.hasOwnProperty.call(record, field) && record[field] !== undefined) {
      picked[field] = cloneValue(record[field]);
    }
    return picked;
  }, {});
}

function stripBacktestDetails(record = {}) {
  return pickFields(record, MAIN_BACKTEST_FIELDS);
}

function extractBacktestDetails(record = {}) {
  return {
    _id: record._id,
    schemaVersion: 1,
    savedAt: new Date().toISOString(),
    trades: Array.isArray(record.trades) ? cloneValue(record.trades) : [],
    equityCurve: Array.isArray(record.equityCurve) ? cloneValue(record.equityCurve) : [],
    chartData: record.chartData === undefined ? null : cloneValue(record.chartData),
  };
}

function mergeBacktestDetails(record, details = null) {
  if (!record) return null;
  if (!details) return record;

  return {
    ...record,
    trades: Array.isArray(details.trades) ? details.trades : (record.trades || []),
    equityCurve: Array.isArray(details.equityCurve) ? details.equityCurve : (record.equityCurve || []),
    chartData: details.chartData !== undefined ? details.chartData : (record.chartData || null),
  };
}

async function saveBacktestDetails(record = {}, options = {}) {
  if (!record._id) {
    throw new Error('Cannot save SymbolCustom backtest details without _id');
  }

  const detailsDir = options.detailsDir || getDefaultDetailsDir();
  const detailFile = getDetailFilePath(record._id, detailsDir);
  const tmpFile = `${detailFile}.${process.pid}.${Date.now()}.tmp`;
  const details = extractBacktestDetails(record);

  await fs.promises.mkdir(detailsDir, { recursive: true });
  await fs.promises.writeFile(tmpFile, `${JSON.stringify(details)}\n`, 'utf8');
  await fs.promises.rename(tmpFile, detailFile);

  return {
    detailFile,
    details,
  };
}

async function saveCandleChunks(backtestId, candlesByRole = {}, options = {}) {
  if (!backtestId) {
    throw new Error('Cannot save SymbolCustom candle chunks without backtest id');
  }

  const detailsDir = options.detailsDir || getDefaultDetailsDir();
  const assetDir = getDetailAssetDir(backtestId, detailsDir);
  const manifestPath = getCandleManifestPath(backtestId, detailsDir);
  const timeframes = options.timeframes || {};
  const roles = {};

  await fs.promises.mkdir(assetDir, { recursive: true });

  for (const role of ['entry', 'setup', 'higher']) {
    const candles = normalizeCandlesForStorage(candlesByRole[role] || []);
    if (!candles.length) continue;

    const chunks = [];
    const groups = groupCandlesByMonth(candles);
    for (const monthKey of Object.keys(groups).sort()) {
      const rows = groups[monthKey];
      const file = `${role}_${monthKey}.json.gz`;
      await writeGzipJson(path.join(assetDir, file), rows);
      chunks.push({
        file,
        from: rows[0].time,
        to: rows[rows.length - 1].time,
        count: rows.length,
      });
    }

    roles[role] = {
      role,
      timeframe: timeframes[`${role}Timeframe`] || timeframes[role] || null,
      totalCount: candles.length,
      firstTime: candles[0].time,
      lastTime: candles[candles.length - 1].time,
      chunks,
    };
  }

  const manifest = {
    schemaVersion: 1,
    backtestId,
    savedAt: new Date().toISOString(),
    defaultRole: roles.entry ? 'entry' : Object.keys(roles)[0] || null,
    roles,
  };

  const tmpFile = `${manifestPath}.${process.pid}.${Date.now()}.tmp`;
  await fs.promises.writeFile(tmpFile, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  await fs.promises.rename(tmpFile, manifestPath);
  return manifest;
}

async function loadCandleManifest(backtestId, options = {}) {
  if (!backtestId) return null;
  const manifestPath = getCandleManifestPath(backtestId, options.detailsDir || getDefaultDetailsDir());
  try {
    return JSON.parse(await fs.promises.readFile(manifestPath, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function loadCandleWindow(backtestId, { role = 'entry', from, to } = {}, options = {}) {
  const detailsDir = options.detailsDir || getDefaultDetailsDir();
  const manifest = await loadCandleManifest(backtestId, { detailsDir });
  if (!manifest) return null;

  const requestedRole = String(role || manifest.defaultRole || 'entry').trim();
  const roleManifest = manifest.roles && manifest.roles[requestedRole];
  if (!roleManifest) {
    const error = new Error(`Candle role not found: ${requestedRole}`);
    error.statusCode = 400;
    error.availableRoles = Object.keys(manifest.roles || {});
    throw error;
  }

  const fromMs = toTimeMs(from);
  const toMs = toTimeMs(to);
  if (fromMs == null || toMs == null || fromMs > toMs) {
    const error = new Error('Valid from and to query parameters are required');
    error.statusCode = 400;
    throw error;
  }

  const assetDir = getDetailAssetDir(backtestId, detailsDir);
  const matchingChunks = (roleManifest.chunks || [])
    .filter((chunk) => rangesOverlap(chunk.from, chunk.to, from, to));
  const candles = [];
  let candidateRows = [];
  for (const chunk of matchingChunks) {
    const rows = await readGzipJson(path.join(assetDir, chunk.file));
    candidateRows = candidateRows.concat(rows);
    rows.forEach((candle) => {
      const ms = toTimeMs(candle.time);
      if (ms != null && ms >= fromMs && ms <= toMs) {
        candles.push(candle);
      }
    });
  }

  candles.sort((left, right) => toTimeMs(left.time) - toTimeMs(right.time));
  const minCandles = Math.max(0, Number(options.minCandles) || 0);
  let expanded = false;
  if (minCandles > 0 && candles.length < minCandles) {
    const sortedChunks = (roleManifest.chunks || [])
      .map((chunk) => {
        const chunkFromMs = toTimeMs(chunk.from);
        const chunkToMs = toTimeMs(chunk.to);
        const centerMs = fromMs + ((toMs - fromMs) / 2);
        const distance = chunkFromMs != null && chunkToMs != null
          ? Math.min(Math.abs(centerMs - chunkFromMs), Math.abs(centerMs - chunkToMs), centerMs >= chunkFromMs && centerMs <= chunkToMs ? 0 : Infinity)
          : Infinity;
        return { chunk, distance };
      })
      .sort((left, right) => left.distance - right.distance);

    const existingFiles = new Set(matchingChunks.map((chunk) => chunk.file));
    for (const { chunk } of sortedChunks) {
      if (candidateRows.length >= minCandles && existingFiles.has(chunk.file)) continue;
      if (existingFiles.has(chunk.file)) continue;
      const rows = await readGzipJson(path.join(assetDir, chunk.file));
      candidateRows = candidateRows.concat(rows);
      existingFiles.add(chunk.file);
      if (candidateRows.length >= minCandles && sortedChunks.length > 1) break;
    }

    const uniqueByTime = new Map();
    candidateRows.forEach((candle) => {
      const ms = toTimeMs(candle.time);
      if (ms != null && !uniqueByTime.has(ms)) uniqueByTime.set(ms, candle);
    });
    const sortedCandidates = Array.from(uniqueByTime.entries())
      .sort((left, right) => left[0] - right[0])
      .map((entry) => entry[1]);

    if (sortedCandidates.length > 0) {
      const centerMs = fromMs + ((toMs - fromMs) / 2);
      let nearestIndex = 0;
      let nearestDistance = Infinity;
      sortedCandidates.forEach((candle, index) => {
        const distance = Math.abs(toTimeMs(candle.time) - centerMs);
        if (distance < nearestDistance) {
          nearestDistance = distance;
          nearestIndex = index;
        }
      });

      const requestedSize = Math.min(minCandles, sortedCandidates.length);
      const halfWindow = Math.floor(requestedSize / 2);
      let startIndex = Math.max(0, nearestIndex - halfWindow);
      let endIndex = Math.min(sortedCandidates.length - 1, startIndex + requestedSize - 1);
      startIndex = Math.max(0, Math.min(startIndex, endIndex - requestedSize + 1));
      candles.splice(0, candles.length, ...sortedCandidates.slice(startIndex, endIndex + 1));
      expanded = candles.length > 0;
    }
  }

  return {
    manifest,
    role: requestedRole,
    roleManifest,
    candles,
    expanded,
    requestedRange: {
      from: new Date(fromMs).toISOString(),
      to: new Date(toMs).toISOString(),
    },
  };
}

async function loadBacktestDetails(id, options = {}) {
  if (!id) return null;
  const detailsDir = options.detailsDir || getDefaultDetailsDir();
  const detailFile = getDetailFilePath(id, detailsDir);

  try {
    const raw = await fs.promises.readFile(detailFile, 'utf8');
    return JSON.parse(raw);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function hydrateBacktest(record, options = {}) {
  if (!record) return null;
  const details = await loadBacktestDetails(record._id, options);
  return mergeBacktestDetails(record, details);
}

async function deleteBacktestDetails(id, options = {}) {
  if (!id) return false;
  const detailsDir = options.detailsDir || getDefaultDetailsDir();
  const detailFile = getDetailFilePath(id, detailsDir);

  try {
    await fs.promises.unlink(detailFile);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  const assetDir = getDetailAssetDir(id, detailsDir);
  try {
    await fs.promises.rm(assetDir, { recursive: true, force: true });
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

module.exports = {
  DETAIL_FIELDS,
  MAIN_BACKTEST_FIELDS,
  createBacktestId,
  getDefaultDetailsDir,
  safeDetailFileName,
  getDetailFilePath,
  getDetailAssetDir,
  getCandleManifestPath,
  stripBacktestDetails,
  extractBacktestDetails,
  mergeBacktestDetails,
  saveBacktestDetails,
  saveCandleChunks,
  loadCandleManifest,
  loadCandleWindow,
  loadBacktestDetails,
  hydrateBacktest,
  deleteBacktestDetails,
};
