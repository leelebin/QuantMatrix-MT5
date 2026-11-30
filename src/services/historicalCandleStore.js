const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const SCHEMA_VERSION = 2;
const DEFAULT_STORE_DIR = path.join(process.cwd(), 'data', 'trading', 'historical_candles');
const seriesMutationTails = new Map();
const TIMEFRAME_TO_MS = Object.freeze({
  '1m': 60 * 1000,
  '5m': 5 * 60 * 1000,
  '15m': 15 * 60 * 1000,
  '30m': 30 * 60 * 1000,
  '1h': 60 * 60 * 1000,
  '2h': 2 * 60 * 60 * 1000,
  '4h': 4 * 60 * 60 * 1000,
  '6h': 6 * 60 * 60 * 1000,
  '8h': 8 * 60 * 60 * 1000,
  '12h': 12 * 60 * 60 * 1000,
  '1d': 24 * 60 * 60 * 1000,
  '1w': 7 * 24 * 60 * 60 * 1000,
});

function getDefaultStoreDir() {
  return process.env.HISTORICAL_CANDLE_STORE_DIR || DEFAULT_STORE_DIR;
}

function getSeriesMutationKey(symbol, timeframe, options = {}) {
  const storeDir = path.resolve(options.storeDir || getDefaultStoreDir());
  return [storeDir, normalizeSymbol(symbol), normalizeTimeframe(timeframe)].join('|');
}

function withSeriesMutationLock(symbol, timeframe, options, operation) {
  const key = getSeriesMutationKey(symbol, timeframe, options);
  const previous = seriesMutationTails.get(key) || Promise.resolve();
  const run = previous.catch(() => {}).then(operation);
  let tracked;
  tracked = run.finally(() => {
    if (seriesMutationTails.get(key) === tracked) seriesMutationTails.delete(key);
  });
  seriesMutationTails.set(key, tracked);
  return tracked;
}

function safePart(value) {
  return String(value || '')
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    || 'unknown';
}

function normalizeSymbol(symbol) {
  return String(symbol || '').trim().toUpperCase();
}

function normalizeTimeframe(timeframe) {
  const raw = String(timeframe || '').trim();
  if (!raw) return '';
  const lower = raw.toLowerCase().replace(/\s+/g, '');
  const aliases = {
    m1: '1m',
    m5: '5m',
    m15: '15m',
    m30: '30m',
    h1: '1h',
    h2: '2h',
    h4: '4h',
    h6: '6h',
    h8: '8h',
    h12: '12h',
    d1: '1d',
    w1: '1w',
  };
  if (aliases[lower]) return aliases[lower];
  const compact = lower.match(/^(\d+)(m|min|minute|minutes|h|hr|hour|hours|d|day|days|w|week|weeks)$/);
  if (!compact) return lower;
  const amount = compact[1];
  const unit = compact[2];
  if (unit.startsWith('m')) return `${amount}m`;
  if (unit.startsWith('h')) return `${amount}h`;
  if (unit.startsWith('d')) return `${amount}d`;
  if (unit.startsWith('w')) return `${amount}w`;
  return lower;
}

function toTimeMs(value) {
  const ms = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(ms) ? ms : null;
}

function toIso(value) {
  const ms = toTimeMs(value);
  return ms == null ? null : new Date(ms).toISOString();
}

const { sourceEpochFields } = require('../utils/candleTimeLineage');

function normalizeCandle(candle = {}) {
  const time = toIso(candle.time || candle.timestamp || candle.date || candle.datetime);
  if (!time) return null;

  const normalized = {
    ...sourceEpochFields(candle.sourceEpoch, candle.sourceEpochUnit),
    time,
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
  if (candle.tickVolume != null) normalized.tickVolume = Number(candle.tickVolume);
  if (candle.tick_volume != null && normalized.tickVolume == null) normalized.tickVolume = Number(candle.tick_volume);
  if (candle.spread != null) normalized.spread = Number(candle.spread);
  if (candle.spreadPrice != null) normalized.spreadPrice = Number(candle.spreadPrice);
  return normalized;
}

function normalizeCandles(candles = []) {
  const byTime = new Map();
  (Array.isArray(candles) ? candles : []).forEach((candle) => {
    const normalized = normalizeCandle(candle);
    if (normalized) byTime.set(normalized.time, normalized);
  });
  return Array.from(byTime.values())
    .sort((left, right) => toTimeMs(left.time) - toTimeMs(right.time));
}

function getMonthKey(value) {
  const date = new Date(value);
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

function getTimeframeMs(timeframe) {
  return TIMEFRAME_TO_MS[normalizeTimeframe(timeframe)] || TIMEFRAME_TO_MS['1h'];
}

function getMonthsBetween(from, to) {
  const fromMs = toTimeMs(from);
  const toMs = toTimeMs(to);
  if (fromMs == null || toMs == null || toMs <= fromMs) return [];

  const months = [];
  const cursor = new Date(Date.UTC(new Date(fromMs).getUTCFullYear(), new Date(fromMs).getUTCMonth(), 1));
  const end = new Date(Date.UTC(new Date(toMs - 1).getUTCFullYear(), new Date(toMs - 1).getUTCMonth(), 1));
  while (cursor <= end) {
    months.push(`${cursor.getUTCFullYear()}-${String(cursor.getUTCMonth() + 1).padStart(2, '0')}`);
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
  return months;
}

function getSeriesDir(symbol, timeframe, storeDir = getDefaultStoreDir()) {
  return path.join(storeDir, safePart(normalizeSymbol(symbol)), safePart(normalizeTimeframe(timeframe)));
}

function getManifestPath(symbol, timeframe, storeDir = getDefaultStoreDir()) {
  return path.join(getSeriesDir(symbol, timeframe, storeDir), 'manifest.json');
}

function getChunkPath(symbol, timeframe, monthKey, storeDir = getDefaultStoreDir()) {
  return path.join(getSeriesDir(symbol, timeframe, storeDir), `${monthKey}.json.gz`);
}

async function writeJsonAtomic(filePath, value) {
  await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
  const tmpFile = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await fs.promises.writeFile(tmpFile, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  await fs.promises.rename(tmpFile, filePath);
}

async function writeGzipJsonAtomic(filePath, value) {
  await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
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

function buildEmptyManifest(symbol, timeframe) {
  return {
    schemaVersion: SCHEMA_VERSION,
    symbol: normalizeSymbol(symbol),
    timeframe: normalizeTimeframe(timeframe),
    chunks: {},
    coveredRanges: [],
    failedRanges: [],
    finality: {
      contract: null,
      verifiedRanges: [],
      verifiedAt: null,
    },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

function normalizeFinality(finality = {}) {
  const contract = typeof finality?.contract === 'string' && finality.contract.trim()
    ? finality.contract.trim()
    : null;
  return {
    contract,
    verifiedRanges: contract ? mergeRanges(finality.verifiedRanges || []) : [],
    verifiedAt: contract ? (toIso(finality.verifiedAt) || null) : null,
  };
}

async function loadManifest(symbol, timeframe, options = {}) {
  const manifestPath = getManifestPath(symbol, timeframe, options.storeDir);
  try {
    return JSON.parse(await fs.promises.readFile(manifestPath, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return buildEmptyManifest(symbol, timeframe);
    throw error;
  }
}

async function saveManifest(symbol, timeframe, manifest, options = {}) {
  const next = {
    ...buildEmptyManifest(symbol, timeframe),
    ...(manifest || {}),
    schemaVersion: SCHEMA_VERSION,
    symbol: normalizeSymbol(symbol),
    timeframe: normalizeTimeframe(timeframe),
    finality: normalizeFinality(manifest?.finality),
    updatedAt: new Date().toISOString(),
  };
  await writeJsonAtomic(getManifestPath(symbol, timeframe, options.storeDir), next);
  return next;
}

function rangesOverlap(leftFrom, leftTo, rightFrom, rightTo) {
  const leftStart = toTimeMs(leftFrom);
  const leftEnd = toTimeMs(leftTo);
  const rightStart = toTimeMs(rightFrom);
  const rightEnd = toTimeMs(rightTo);
  if ([leftStart, leftEnd, rightStart, rightEnd].some((value) => value == null)) return false;
  return leftStart < rightEnd && rightStart < leftEnd;
}

function normalizeRange(range = {}) {
  if (!range || typeof range !== 'object') return null;
  const from = toIso(range.from ?? range.start ?? range.startTime);
  const to = toIso(range.to ?? range.end ?? range.endExclusive ?? range.endTime);
  if (!from || !to || toTimeMs(to) <= toTimeMs(from)) return null;
  return { from, to };
}

function normalizeFailedRange(range = {}, now = new Date().toISOString()) {
  const normalized = normalizeRange(range);
  if (!normalized) return null;
  const failedAt = toIso(range.failedAt || range.lastFailedAt || now) || now;
  const firstFailedAt = toIso(range.firstFailedAt || range.failedAt || failedAt) || failedAt;
  const attemptCount = Math.max(1, Number(range.attemptCount || range.attempts || 1));
  return {
    ...normalized,
    reason: String(range.reason || 'fetch_failed'),
    message: range.message ? String(range.message) : undefined,
    firstFailedAt,
    lastFailedAt: failedAt,
    attemptCount,
  };
}

function mergeRanges(ranges = []) {
  const normalized = ranges
    .map(normalizeRange)
    .filter(Boolean)
    .sort((left, right) => toTimeMs(left.from) - toTimeMs(right.from));
  const merged = [];
  normalized.forEach((range) => {
    const last = merged[merged.length - 1];
    if (!last || toTimeMs(range.from) > toTimeMs(last.to)) {
      merged.push({ ...range });
      return;
    }
    if (toTimeMs(range.to) > toTimeMs(last.to)) {
      last.to = range.to;
    }
  });
  return merged;
}

function mergeFailedRanges(ranges = []) {
  const normalized = ranges
    .map((range) => normalizeFailedRange(range, range.lastFailedAt || range.failedAt))
    .filter(Boolean)
    .sort((left, right) => toTimeMs(left.from) - toTimeMs(right.from));
  const merged = [];
  normalized.forEach((range) => {
    const last = merged[merged.length - 1];
    const canMerge = last
      && last.reason === range.reason
      && (last.message || '') === (range.message || '')
      && toTimeMs(range.from) <= toTimeMs(last.to);
    if (!canMerge) {
      merged.push({ ...range });
      return;
    }
    if (toTimeMs(range.to) > toTimeMs(last.to)) {
      last.to = range.to;
    }
    const firstFailedMs = Math.min(toTimeMs(last.firstFailedAt), toTimeMs(range.firstFailedAt));
    const lastFailedMs = Math.max(toTimeMs(last.lastFailedAt), toTimeMs(range.lastFailedAt));
    last.firstFailedAt = new Date(firstFailedMs).toISOString();
    last.lastFailedAt = new Date(lastFailedMs).toISOString();
    last.attemptCount = Math.max(1, Number(last.attemptCount || 1)) + Math.max(1, Number(range.attemptCount || 1));
  });
  return merged;
}

function subtractCoveredRange(targetRange, coveredRanges = []) {
  const target = normalizeRange(targetRange);
  if (!target) return [];
  let missing = [target];
  const covered = mergeRanges(coveredRanges);

  covered.forEach((range) => {
    const coverFromMs = toTimeMs(range.from);
    const coverToMs = toTimeMs(range.to);
    const nextMissing = [];
    missing.forEach((gap) => {
      const gapFromMs = toTimeMs(gap.from);
      const gapToMs = toTimeMs(gap.to);
      if (coverToMs <= gapFromMs || coverFromMs >= gapToMs) {
        nextMissing.push(gap);
        return;
      }
      if (coverFromMs > gapFromMs) {
        nextMissing.push({ from: gap.from, to: new Date(coverFromMs).toISOString() });
      }
      if (coverToMs < gapToMs) {
        nextMissing.push({ from: new Date(coverToMs).toISOString(), to: gap.to });
      }
    });
    missing = nextMissing;
  });

  return missing;
}

function subtractAnnotatedRanges(sourceRanges = [], coveredRanges = []) {
  const covered = mergeRanges(coveredRanges);
  return sourceRanges.flatMap((range) => {
    const normalized = normalizeFailedRange(range, range.lastFailedAt || range.failedAt);
    if (!normalized) return [];
    return subtractCoveredRange(normalized, covered).map((remaining) => ({
      ...remaining,
      reason: normalized.reason,
      message: normalized.message,
      firstFailedAt: normalized.firstFailedAt,
      lastFailedAt: normalized.lastFailedAt,
      attemptCount: normalized.attemptCount,
    }));
  });
}

function intersectAnnotatedRanges(sourceRanges = [], targetRange = null) {
  const target = normalizeRange(targetRange);
  if (!target) return mergeFailedRanges(sourceRanges);
  const targetFromMs = toTimeMs(target.from);
  const targetToMs = toTimeMs(target.to);
  return mergeFailedRanges(sourceRanges.map((range) => {
    const normalized = normalizeFailedRange(range, range.lastFailedAt || range.failedAt);
    if (!normalized) return null;
    const fromMs = Math.max(toTimeMs(normalized.from), targetFromMs);
    const toMs = Math.min(toTimeMs(normalized.to), targetToMs);
    if (toMs <= fromMs) return null;
    return {
      ...normalized,
      from: new Date(fromMs).toISOString(),
      to: new Date(toMs).toISOString(),
    };
  }).filter(Boolean));
}

function subtractRanges(sourceRanges = [], removedRanges = []) {
  return sourceRanges.flatMap((range) => subtractCoveredRange(range, removedRanges));
}

function getChunkDataExtent(manifest = {}, timeframe = manifest.timeframe) {
  const chunks = Object.values(manifest.chunks || {})
    .map((chunk) => ({
      fromMs: toTimeMs(chunk.from),
      toMs: toTimeMs(chunk.to),
      count: Number(chunk.count) || 0,
    }))
    .filter((chunk) => chunk.count > 0 && chunk.fromMs != null && chunk.toMs != null);

  if (!chunks.length) return null;

  const timeframeMs = getTimeframeMs(timeframe);
  return {
    from: new Date(Math.min(...chunks.map((chunk) => chunk.fromMs))).toISOString(),
    to: new Date(Math.max(...chunks.map((chunk) => chunk.toMs)) + timeframeMs).toISOString(),
  };
}

function clipRangesToExtent(ranges = [], extent = null) {
  if (!extent) return [];
  const extentFromMs = toTimeMs(extent.from);
  const extentToMs = toTimeMs(extent.to);
  if (extentFromMs == null || extentToMs == null || extentToMs <= extentFromMs) return [];

  return mergeRanges(ranges.map((range) => {
    const normalized = normalizeRange(range);
    if (!normalized) return null;
    const fromMs = Math.max(toTimeMs(normalized.from), extentFromMs);
    const toMs = Math.min(toTimeMs(normalized.to), extentToMs);
    if (toMs <= fromMs) return null;
    return {
      from: new Date(fromMs).toISOString(),
      to: new Date(toMs).toISOString(),
    };
  }).filter(Boolean));
}

function buildFinalityCoverage(manifest = {}, target = null, dataExtent = null) {
  const finality = normalizeFinality(manifest.finality);
  const verifiedRanges = clipRangesToExtent(finality.verifiedRanges, dataExtent);
  const targetRange = normalizeRange(target);
  const missingRanges = targetRange ? subtractCoveredRange(targetRange, verifiedRanges) : [];
  return {
    contract: finality.contract,
    verifiedRanges,
    rawVerifiedRanges: finality.verifiedRanges,
    missingRanges,
    complete: targetRange ? Boolean(finality.contract && missingRanges.length === 0) : null,
    verifiedAt: finality.verifiedAt,
  };
}

async function readMonthCandles(symbol, timeframe, monthKey, options = {}) {
  const filePath = getChunkPath(symbol, timeframe, monthKey, options.storeDir);
  try {
    return normalizeCandles(await readGzipJson(filePath));
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

async function upsertCandlesUnlocked({ symbol, timeframe, candles } = {}, options = {}) {
  const normalizedSymbol = normalizeSymbol(symbol);
  const normalizedTimeframe = normalizeTimeframe(timeframe);
  const normalizedCandles = normalizeCandles(candles);
  if (!normalizedSymbol || !normalizedTimeframe || normalizedCandles.length === 0) {
    return { storedCount: 0, monthKeys: [] };
  }

  const manifest = await loadManifest(normalizedSymbol, normalizedTimeframe, options);
  const byMonth = normalizedCandles.reduce((groups, candle) => {
    const key = getMonthKey(candle.time);
    if (!groups[key]) groups[key] = [];
    groups[key].push(candle);
    return groups;
  }, {});

  const monthKeys = Object.keys(byMonth).sort();
  for (const monthKey of monthKeys) {
    const existing = await readMonthCandles(normalizedSymbol, normalizedTimeframe, monthKey, options);
    const merged = normalizeCandles([...existing, ...byMonth[monthKey]]);
    await writeGzipJsonAtomic(
      getChunkPath(normalizedSymbol, normalizedTimeframe, monthKey, options.storeDir),
      merged
    );
    manifest.chunks[monthKey] = {
      file: `${monthKey}.json.gz`,
      from: merged[0].time,
      to: merged[merged.length - 1].time,
      count: merged.length,
    };
  }

  await saveManifest(normalizedSymbol, normalizedTimeframe, manifest, options);
  return { storedCount: normalizedCandles.length, monthKeys };
}

async function upsertCandles(request = {}, options = {}) {
  return withSeriesMutationLock(request.symbol, request.timeframe, options, () => (
    upsertCandlesUnlocked(request, options)
  ));
}

async function replaceWindowUnlocked({
  symbol,
  timeframe,
  from,
  to,
  candles,
  coveredTo,
  finalityContract,
} = {}, options = {}) {
  const normalizedSymbol = normalizeSymbol(symbol);
  const normalizedTimeframe = normalizeTimeframe(timeframe);
  const target = normalizeRange({ from, to });
  const contract = typeof finalityContract === 'string' ? finalityContract.trim() : '';
  const covered = normalizeRange({ from: target?.from, to: coveredTo });
  if (!normalizedSymbol || !normalizedTimeframe || !target || !contract || !covered) {
    throw new Error('symbol, timeframe, from, to, coveredTo, and finalityContract are required to replace a candle window');
  }
  const targetFromMs = toTimeMs(target.from);
  const targetToMs = toTimeMs(target.to);
  const coveredToMs = Math.min(toTimeMs(covered.to), targetToMs);
  if (coveredToMs <= targetFromMs) {
    throw new Error('coveredTo must be after the replacement window start');
  }
  const coverageRange = { from: target.from, to: new Date(coveredToMs).toISOString() };
  const replacements = normalizeCandles(candles).filter((item) => {
    const timeMs = toTimeMs(item.time);
    return timeMs != null && timeMs >= targetFromMs && timeMs < targetToMs;
  });
  const replacementByMonth = replacements.reduce((groups, item) => {
    const key = getMonthKey(item.time);
    if (!groups[key]) groups[key] = [];
    groups[key].push(item);
    return groups;
  }, {});
  const manifest = await loadManifest(normalizedSymbol, normalizedTimeframe, options);
  manifest.chunks = manifest.chunks || {};

  for (const monthKey of getMonthsBetween(target.from, target.to)) {
    const existing = await readMonthCandles(normalizedSymbol, normalizedTimeframe, monthKey, options);
    const retained = existing.filter((item) => {
      const timeMs = toTimeMs(item.time);
      return timeMs == null || timeMs < targetFromMs || timeMs >= targetToMs;
    });
    const merged = normalizeCandles([...retained, ...(replacementByMonth[monthKey] || [])]);
    await writeGzipJsonAtomic(
      getChunkPath(normalizedSymbol, normalizedTimeframe, monthKey, options.storeDir),
      merged
    );
    if (merged.length > 0) {
      manifest.chunks[monthKey] = {
        file: `${monthKey}.json.gz`,
        from: merged[0].time,
        to: merged[merged.length - 1].time,
        count: merged.length,
      };
    } else {
      delete manifest.chunks[monthKey];
    }
  }

  manifest.coveredRanges = mergeRanges([
    ...subtractRanges(manifest.coveredRanges || [], [target]),
    coverageRange,
  ]);
  const existingFinality = normalizeFinality(manifest.finality);
  const existingVerifiedRanges = existingFinality.contract === contract
    ? existingFinality.verifiedRanges
    : [];
  manifest.finality = {
    contract,
    verifiedRanges: mergeRanges([
      ...subtractRanges(existingVerifiedRanges, [target]),
      coverageRange,
    ]),
    verifiedAt: new Date().toISOString(),
  };
  manifest.failedRanges = mergeFailedRanges(
    subtractAnnotatedRanges(manifest.failedRanges || [], [coverageRange])
  );
  await saveManifest(normalizedSymbol, normalizedTimeframe, manifest, options);
  return {
    storedCount: replacements.length,
    coveredRange: coverageRange,
    finalityContract: contract,
  };
}

async function replaceWindow(request = {}, options = {}) {
  return withSeriesMutationLock(request.symbol, request.timeframe, options, () => (
    replaceWindowUnlocked(request, options)
  ));
}

async function addCoveredRangeUnlocked({
  symbol,
  timeframe,
  from,
  to,
  source = 'mt5',
  finalityContract = null,
} = {}, options = {}) {
  const range = normalizeRange({ from, to });
  if (!range) return null;
  const normalizedSymbol = normalizeSymbol(symbol);
  const normalizedTimeframe = normalizeTimeframe(timeframe);
  const manifest = await loadManifest(normalizedSymbol, normalizedTimeframe, options);
  manifest.coveredRanges = mergeRanges([
    ...(manifest.coveredRanges || []),
    {
      ...range,
      source,
      fetchedAt: new Date().toISOString(),
    },
  ]);
  manifest.failedRanges = mergeFailedRanges(subtractAnnotatedRanges(manifest.failedRanges || [], [range]));
  if (typeof finalityContract === 'string' && finalityContract.trim()) {
    const contract = finalityContract.trim();
    const existingFinality = normalizeFinality(manifest.finality);
    manifest.finality = {
      contract,
      verifiedRanges: mergeRanges([
        ...(existingFinality.contract === contract ? existingFinality.verifiedRanges : []),
        range,
      ]),
      verifiedAt: new Date().toISOString(),
    };
  }
  return saveManifest(normalizedSymbol, normalizedTimeframe, manifest, options);
}

async function addCoveredRange(request = {}, options = {}) {
  return withSeriesMutationLock(request.symbol, request.timeframe, options, () => (
    addCoveredRangeUnlocked(request, options)
  ));
}

async function addFailedRangeUnlocked({ symbol, timeframe, from, to, reason = 'fetch_failed', message = null } = {}, options = {}) {
  const range = normalizeRange({ from, to });
  if (!range) return null;
  const normalizedSymbol = normalizeSymbol(symbol);
  const normalizedTimeframe = normalizeTimeframe(timeframe);
  const manifest = await loadManifest(normalizedSymbol, normalizedTimeframe, options);
  const now = new Date().toISOString();
  manifest.failedRanges = mergeFailedRanges([
    ...(manifest.failedRanges || []),
    {
      ...range,
      reason,
      message,
      firstFailedAt: now,
      lastFailedAt: now,
      attemptCount: 1,
    },
  ]);
  return saveManifest(normalizedSymbol, normalizedTimeframe, manifest, options);
}

async function addFailedRange(request = {}, options = {}) {
  return withSeriesMutationLock(request.symbol, request.timeframe, options, () => (
    addFailedRangeUnlocked(request, options)
  ));
}

function buildSeriesHealthFromManifest(manifest = {}, target = null) {
  const normalizedManifest = {
    ...buildEmptyManifest(manifest.symbol, manifest.timeframe),
    ...(manifest || {}),
  };
  const dataExtent = getChunkDataExtent(normalizedManifest, normalizedManifest.timeframe);
  const coveredRanges = clipRangesToExtent(mergeRanges(normalizedManifest.coveredRanges || []), dataExtent);
  const rawCoveredRanges = mergeRanges(normalizedManifest.coveredRanges || []);
  const failedRanges = intersectAnnotatedRanges(normalizedManifest.failedRanges || [], target);
  const chunkValues = Object.values(normalizedManifest.chunks || {});
  const candleCount = chunkValues.reduce((total, chunk) => total + (Number(chunk.count) || 0), 0);
  const targetRange = normalizeRange(target);
  const missingRanges = targetRange ? subtractCoveredRange(targetRange, coveredRanges) : [];
  const finality = buildFinalityCoverage(normalizedManifest, targetRange, dataExtent);
  const status = candleCount <= 0
    ? 'empty'
    : (failedRanges.length > 0 ? 'has_failures' : 'ready');
  return {
    symbol: normalizeSymbol(normalizedManifest.symbol),
    timeframe: normalizeTimeframe(normalizedManifest.timeframe),
    status,
    schemaVersion: normalizedManifest.schemaVersion || SCHEMA_VERSION,
    chunkCount: chunkValues.length,
    candleCount,
    dataExtent,
    coveredRanges,
    rawCoveredRanges,
    failedRanges,
    missingRanges,
    finality,
    complete: targetRange ? missingRanges.length === 0 : null,
    createdAt: normalizedManifest.createdAt || null,
    updatedAt: normalizedManifest.updatedAt || null,
  };
}

async function getCoverage({ symbol, timeframe, from, to } = {}, options = {}) {
  const manifest = await loadManifest(symbol, timeframe, options);
  const target = normalizeRange({ from, to });
  const dataExtent = getChunkDataExtent(manifest, timeframe);
  const coveredRanges = clipRangesToExtent(mergeRanges(manifest.coveredRanges || []), dataExtent);
  const missingRanges = target ? subtractCoveredRange(target, coveredRanges) : [];
  const failedRanges = intersectAnnotatedRanges(manifest.failedRanges || [], target);
  const finality = buildFinalityCoverage(manifest, target, dataExtent);
  return {
    symbol: normalizeSymbol(symbol),
    timeframe: normalizeTimeframe(timeframe),
    target,
    coveredRanges,
    rawCoveredRanges: mergeRanges(manifest.coveredRanges || []),
    dataExtent,
    missingRanges,
    failedRanges,
    finality,
    complete: target ? missingRanges.length === 0 : false,
    manifest,
  };
}

async function getSeriesHealth({ symbol, timeframe, from = null, to = null } = {}, options = {}) {
  const manifest = await loadManifest(symbol, timeframe, options);
  return buildSeriesHealthFromManifest(manifest, from && to ? { from, to } : null);
}

async function listSeriesHealth(options = {}) {
  const storeDir = options.storeDir || getDefaultStoreDir();
  const items = [];
  let symbolEntries = [];
  try {
    symbolEntries = await fs.promises.readdir(storeDir, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }

  for (const symbolEntry of symbolEntries) {
    if (!symbolEntry.isDirectory()) continue;
    const symbolDir = path.join(storeDir, symbolEntry.name);
    const timeframeEntries = await fs.promises.readdir(symbolDir, { withFileTypes: true }).catch(() => []);
    for (const timeframeEntry of timeframeEntries) {
      if (!timeframeEntry.isDirectory()) continue;
      const manifestPath = path.join(symbolDir, timeframeEntry.name, 'manifest.json');
      try {
        const manifest = JSON.parse(await fs.promises.readFile(manifestPath, 'utf8'));
        items.push(buildSeriesHealthFromManifest(manifest));
      } catch (error) {
        if (error.code !== 'ENOENT') {
          items.push({
            symbol: normalizeSymbol(symbolEntry.name),
            timeframe: normalizeTimeframe(timeframeEntry.name),
            status: 'manifest_error',
            error: error.message,
          });
        }
      }
    }
  }

  return items.sort((left, right) => (
    String(left.symbol).localeCompare(String(right.symbol))
    || String(left.timeframe).localeCompare(String(right.timeframe))
  ));
}

async function getWindow({ symbol, timeframe, from, to } = {}, options = {}) {
  const normalizedSymbol = normalizeSymbol(symbol);
  const normalizedTimeframe = normalizeTimeframe(timeframe);
  const range = normalizeRange({ from, to });
  if (!range) {
    return {
      candles: [],
      coverage: await getCoverage({ symbol, timeframe, from, to }, options),
    };
  }

  const monthKeys = getMonthsBetween(range.from, range.to);
  const candles = [];
  for (const monthKey of monthKeys) {
    candles.push(...await readMonthCandles(normalizedSymbol, normalizedTimeframe, monthKey, options));
  }

  const fromMs = toTimeMs(range.from);
  const toMs = toTimeMs(range.to);
  const filtered = normalizeCandles(candles)
    .filter((candle) => {
      const ms = toTimeMs(candle.time);
      return ms != null && ms >= fromMs && ms < toMs;
    });

  return {
    candles: filtered,
    coverage: await getCoverage({ symbol: normalizedSymbol, timeframe: normalizedTimeframe, from: range.from, to: range.to }, options),
  };
}

module.exports = {
  SCHEMA_VERSION,
  addCoveredRange,
  addFailedRange,
  buildSeriesHealthFromManifest,
  getCoverage,
  getDefaultStoreDir,
  getManifestPath,
  getSeriesHealth,
  getWindow,
  listSeriesHealth,
  loadManifest,
  mergeFailedRanges,
  mergeRanges,
  normalizeCandles,
  normalizeSymbol,
  normalizeTimeframe,
  replaceWindow,
  subtractCoveredRange,
  toTimeMs,
  upsertCandles,
};
