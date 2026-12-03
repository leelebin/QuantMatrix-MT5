'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const RESEARCH_ID = 'XBRUSD_M5_SESSION_INVARIANT_COMPRESSION_RELEASE_EXPLORATORY_20260727';
const SYMBOL = 'XBRUSD';
const TIMEFRAME = '5m';
const DATA_FROM = '2025-07-17T03:00:00.000Z';
const PRE_HOLDOUT_TO = '2026-04-01T00:00:00.000Z';
const SEALED_HOLDOUT_FROM = PRE_HOLDOUT_TO;
const ROOT = path.resolve(__dirname, '..');
const CACHE_ROOT = path.join(ROOT, 'data', 'trading', 'historical_candles', SYMBOL);
const TEST_PATH = path.join(
  ROOT,
  'tests',
  'explore-xbrusd-m5-session-invariant-compression-release.test.js',
);
const DEFAULT_OUTPUT_PATH = path.join(
  ROOT,
  'reports',
  'xbrusd-m5-session-invariant-compression-release-exploratory-20260727.json',
);

const BASE_PARAMETERS = Object.freeze({
  compressionBars: 24,
  historicalBars: 60 * 288,
  atrPeriod: 14,
  compressionQuantile: 0.20,
  releaseTrueRangeMultiplier: 1.50,
  releaseVolumeMultiplier: 1.50,
  minimumCloseLocation: 0.80,
  minimumBoundaryRetention: 0.50,
  cooldownBars: 288,
  gapExclusionBars: 24,
});

const PERTURBATIONS = Object.freeze([
  {
    id: 'compression_bars_18',
    changedField: 'compressionBars',
    parameters: { compressionBars: 18 },
  },
  {
    id: 'compression_bars_30',
    changedField: 'compressionBars',
    parameters: { compressionBars: 30 },
  },
  {
    id: 'compression_quantile_0_15',
    changedField: 'compressionQuantile',
    parameters: { compressionQuantile: 0.15 },
  },
  {
    id: 'compression_quantile_0_25',
    changedField: 'compressionQuantile',
    parameters: { compressionQuantile: 0.25 },
  },
  {
    id: 'release_true_range_minus_10pct',
    changedField: 'releaseTrueRangeMultiplier',
    parameters: { releaseTrueRangeMultiplier: 1.35 },
  },
  {
    id: 'release_true_range_plus_10pct',
    changedField: 'releaseTrueRangeMultiplier',
    parameters: { releaseTrueRangeMultiplier: 1.65 },
  },
  {
    id: 'release_volume_minus_10pct',
    changedField: 'releaseVolumeMultiplier',
    parameters: { releaseVolumeMultiplier: 1.35 },
  },
  {
    id: 'release_volume_plus_10pct',
    changedField: 'releaseVolumeMultiplier',
    parameters: { releaseVolumeMultiplier: 1.65 },
  },
]);

const SIGNAL_GATES = Object.freeze({
  minimumIndependentEvents: 80,
  minimumEventsPerDirection: 25,
  minimumEventMonths: 6,
  maximumSingleMonthShare: 0.25,
  maximumTopThreeMonthShare: 0.60,
  minimumPerturbationCountRatio: 0.70,
  maximumPerturbationCountRatio: 1.30,
  minimumPerturbationDirectionAgreement: 0.80,
  minimumPerturbationJaccard: 0.60,
});

const FROZEN_TRAINING_REPLAY_BUDGET = Object.freeze({
  baseSignalMutable: false,
  designValidationHalfOpenTo: PRE_HOLDOUT_TO,
  reservedFinalHoldout: {
    from: PRE_HOLDOUT_TO,
    to: 'cache_end',
    status: 'SEALED_NOT_READ',
  },
  entryFill: 'next_bar_open',
  baselineCost: {
    spreadSource: 'actual_candle_spread',
    slippagePerSidePrice: 0.01,
  },
  stressCost: {
    spreadMultiplier: 1.5,
    slippagePerSidePrice: 0.02,
  },
  candidates: Object.freeze(
    [1.0, 1.2].flatMap((stopAtr) => (
      [1.0, 1.25].flatMap((targetR) => (
        [12, 18].map((maxHoldBars) => Object.freeze({
          id: `stop_${String(stopAtr).replace('.', '_')}_target_${String(targetR)
            .replace('.', '_')}_hold_${maxHoldBars}`,
          stopAtr,
          targetR,
          maxHoldBars,
        }))
      ))
    )),
  ),
  executionStatus: 'FROZEN_NOT_RUN',
  outputAllCandidatesRequired: true,
});

const BANNED_FIELD_PARTS = Object.freeze([
  'pnl',
  'profit',
  'profitfactor',
  'winrate',
  'expectancy',
  'sharpe',
  'sortino',
  'calmar',
  'cagr',
  'payoff',
  'rmultiple',
  'return',
  'mfe',
  'mae',
  'exitprice',
  'drawdown',
  'equitycurve',
  'future',
  'forward',
  'nextbarclose',
  'nextcandleclose',
  'reward',
  'targethit',
  'stophit',
  'hitrate',
  'outcome',
]);
const BANNED_EXACT_FIELDS = new Set(['pf', 'pl', 'roi']);

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function hashFileIfExists(filePath) {
  return filePath && fs.existsSync(filePath) ? sha256(fs.readFileSync(filePath)) : null;
}

function round(value, digits = 6) {
  const number = Number(value);
  return Number.isFinite(number) ? Number(number.toFixed(digits)) : null;
}

function median(values = []) {
  const clean = values.filter(Number.isFinite).sort((left, right) => left - right);
  if (!clean.length) return null;
  const middle = Math.floor(clean.length / 2);
  return clean.length % 2
    ? clean[middle]
    : (clean[middle - 1] + clean[middle]) / 2;
}

function mean(values = []) {
  const clean = values.filter(Number.isFinite);
  return clean.length ? clean.reduce((sum, value) => sum + value, 0) / clean.length : null;
}

function toEpoch(value) {
  const epoch = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isFinite(epoch) ? epoch : null;
}

function normalizeFieldName(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function isForbiddenField(field) {
  const normalized = normalizeFieldName(field);
  if (!normalized) return false;
  if (BANNED_EXACT_FIELDS.has(normalized)) return true;
  return BANNED_FIELD_PARTS.some((part) => normalized.includes(part));
}

function assertNoOutcomeFields(value, location = 'root') {
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertNoOutcomeFields(item, `${location}[${index}]`));
    return true;
  }
  if (!value || typeof value !== 'object') return true;
  for (const [key, child] of Object.entries(value)) {
    if (isForbiddenField(key)) {
      const error = new Error(`Forbidden field at ${location}.${key}`);
      error.code = 'FORBIDDEN_REVENUE_FIELD';
      throw error;
    }
    assertNoOutcomeFields(child, `${location}.${key}`);
  }
  return true;
}

function projectCandle(row) {
  return {
    time: String(row?.time || ''),
    open: Number(row?.open),
    high: Number(row?.high),
    low: Number(row?.low),
    close: Number(row?.close),
    tickVolume: Number(row?.tickVolume ?? row?.tick_volume ?? row?.volume),
  };
}

function auditRows(rows, from = DATA_FROM, to = PRE_HOLDOUT_TO) {
  const fromEpoch = toEpoch(from);
  const toEpochExclusive = toEpoch(to);
  const seen = new Set();
  let previous = null;
  let invalidTimeCount = 0;
  let duplicateCount = 0;
  let outOfOrderCount = 0;
  let offGridCount = 0;
  let missingRequiredFieldCount = 0;
  let invalidGeometryCount = 0;
  for (const row of rows) {
    const epoch = toEpoch(row.time);
    if (!Number.isFinite(epoch) || epoch < fromEpoch || epoch >= toEpochExclusive) {
      invalidTimeCount += 1;
    }
    if (Number.isFinite(epoch) && epoch % (5 * 60000) !== 0) offGridCount += 1;
    if (seen.has(epoch)) duplicateCount += 1;
    seen.add(epoch);
    if (previous != null && epoch <= previous) outOfOrderCount += 1;
    previous = epoch;
    const required = ['open', 'high', 'low', 'close', 'tickVolume']
      .map((key) => Number(row[key]));
    if (!required.every(Number.isFinite)) {
      missingRequiredFieldCount += 1;
      continue;
    }
    if (Number(row.tickVolume) < 0
      || Number(row.high) < Math.max(Number(row.open), Number(row.close))
      || Number(row.low) > Math.min(Number(row.open), Number(row.close))
      || Number(row.high) < Number(row.low)) {
      invalidGeometryCount += 1;
    }
  }
  return {
    count: rows.length,
    first: rows.length ? rows[0].time : null,
    last: rows.length ? rows[rows.length - 1].time : null,
    invalidTimeCount,
    duplicateCount,
    outOfOrderCount,
    offGridCount,
    missingRequiredFieldCount,
    invalidGeometryCount,
  };
}

function overlapsHalfOpen(range, from, to) {
  return toEpoch(range?.to) > toEpoch(from) && toEpoch(range?.from) < toEpoch(to);
}

function loadCache({
  cacheRoot = CACHE_ROOT,
  from = DATA_FROM,
  to = PRE_HOLDOUT_TO,
} = {}) {
  if (from !== DATA_FROM || to !== PRE_HOLDOUT_TO) {
    const error = new Error('Frozen half-open range cannot be changed');
    error.code = 'FROZEN_RANGE_MISMATCH';
    throw error;
  }
  const directory = path.join(cacheRoot, TIMEFRAME);
  const manifestPath = path.join(directory, 'manifest.json');
  const manifestBytes = fs.readFileSync(manifestPath);
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  if (String(manifest.symbol || '').toUpperCase() !== SYMBOL
    || String(manifest.timeframe || '').toLowerCase() !== TIMEFRAME) {
    const error = new Error('Cache identity does not match frozen symbol/timeframe');
    error.code = 'CACHE_IDENTITY_MISMATCH';
    throw error;
  }
  const fromEpoch = toEpoch(from);
  const toEpochExclusive = toEpoch(to);
  const chunks = Object.values(manifest.chunks || {})
    .filter((chunk) => toEpoch(chunk.to) >= fromEpoch && toEpoch(chunk.from) < toEpochExclusive)
    .sort((left, right) => String(left.from).localeCompare(String(right.from)));
  const rows = [];
  const openedChunkFiles = [];
  for (const chunk of chunks) {
    openedChunkFiles.push(chunk.file);
    const parsed = JSON.parse(zlib.gunzipSync(
      fs.readFileSync(path.join(directory, chunk.file)),
    ).toString('utf8'));
    for (const source of parsed) {
      const epoch = toEpoch(source.time);
      if (epoch >= fromEpoch && epoch < toEpochExclusive) rows.push(projectCandle(source));
    }
  }
  const audit = auditRows(rows, from, to);
  if (audit.invalidTimeCount || audit.duplicateCount || audit.outOfOrderCount
    || audit.offGridCount || audit.missingRequiredFieldCount || audit.invalidGeometryCount) {
    const error = new Error('Invalid frozen XBRUSD M5 cache input');
    error.code = 'INVALID_CACHE_INPUT';
    error.audit = audit;
    throw error;
  }
  return {
    manifest,
    manifestPath,
    manifestSha256: sha256(manifestBytes),
    seriesSha256: sha256(Buffer.from(JSON.stringify(rows))),
    openedChunkFiles,
    rows,
    audit,
    overlappingFailedRanges: Array.isArray(manifest.failedRanges)
      ? manifest.failedRanges.filter((range) => overlapsHalfOpen(range, from, to))
      : [],
  };
}

function trueRange(rows, index) {
  if (index < 0 || index >= rows.length) return null;
  const row = rows[index];
  const previousClose = index > 0 ? Number(rows[index - 1].close) : Number(row.open);
  return Math.max(
    Number(row.high) - Number(row.low),
    Math.abs(Number(row.high) - previousClose),
    Math.abs(Number(row.low) - previousClose),
  );
}

function buildSeriesStructure(rows, gapExclusionBars = BASE_PARAMETERS.gapExclusionBars) {
  const epochs = rows.map((row) => toEpoch(row.time));
  const gapBefore = rows.map((row, index) => (
    index > 0 && epochs[index] - epochs[index - 1] !== 5 * 60000 ? 1 : 0
  ));
  const gapPrefix = new Array(rows.length + 1).fill(0);
  for (let index = 0; index < rows.length; index += 1) {
    gapPrefix[index + 1] = gapPrefix[index] + gapBefore[index];
  }
  const nearGapDiff = new Array(rows.length + 1).fill(0);
  gapBefore.forEach((flag, index) => {
    if (!flag) return;
    const from = Math.max(0, index - 1 - gapExclusionBars);
    const to = Math.min(rows.length - 1, index + gapExclusionBars);
    nearGapDiff[from] += 1;
    nearGapDiff[to + 1] -= 1;
  });
  const nearGap = new Array(rows.length).fill(false);
  let active = 0;
  for (let index = 0; index < rows.length; index += 1) {
    active += nearGapDiff[index];
    nearGap[index] = active > 0;
  }
  return {
    epochs,
    gapBefore,
    gapPrefix,
    nearGap,
    gapCount: gapBefore.reduce((sum, value) => sum + value, 0),
  };
}

function exactWindow(structure, startIndex, endIndex) {
  if (startIndex < 0 || endIndex >= structure.epochs.length || endIndex < startIndex) {
    return false;
  }
  if (startIndex === endIndex) return true;
  return structure.gapPrefix[endIndex + 1] - structure.gapPrefix[startIndex + 1] === 0;
}

function calculateCompressionMetric(rows, structure, endIndex, parameters) {
  const startIndex = endIndex - parameters.compressionBars + 1;
  if (startIndex < 1 || !exactWindow(structure, startIndex, endIndex)) return null;
  const atrStart = endIndex - parameters.atrPeriod + 1;
  if (atrStart < startIndex || !exactWindow(structure, atrStart, endIndex)) return null;
  const compressionRows = rows.slice(startIndex, endIndex + 1);
  const compressionTrueRanges = [];
  for (let index = startIndex; index <= endIndex; index += 1) {
    compressionTrueRanges.push(trueRange(rows, index));
  }
  const atr14 = mean(compressionTrueRanges.slice(atrStart - startIndex));
  const medianTrueRange = median(compressionTrueRanges);
  const medianVolume = median(compressionRows.map((row) => Number(row.tickVolume)));
  const rangeHigh = Math.max(...compressionRows.map((row) => Number(row.high)));
  const rangeLow = Math.min(...compressionRows.map((row) => Number(row.low)));
  if (![atr14, medianTrueRange, medianVolume, rangeHigh, rangeLow]
    .every(Number.isFinite) || atr14 <= 0 || medianTrueRange <= 0 || medianVolume <= 0) {
    return null;
  }
  return {
    startIndex,
    endIndex,
    atr14,
    medianTrueRange,
    medianVolume,
    rangeHigh,
    rangeLow,
    medianTrueRangeAtr: medianTrueRange / atr14,
    fullRangeAtr: (rangeHigh - rangeLow) / atr14,
  };
}

function buildCompressionMetrics(
  rows,
  structure,
  parameters,
  throughIndex = rows.length - 1,
) {
  const metrics = new Array(rows.length).fill(null);
  const lastIndex = Math.min(rows.length - 1, throughIndex);
  for (let index = 0; index <= lastIndex; index += 1) {
    metrics[index] = calculateCompressionMetric(rows, structure, index, parameters);
  }
  return metrics;
}

function robustPercentileRank(historyValues, currentValue) {
  const clean = historyValues.filter(Number.isFinite);
  if (!clean.length || !Number.isFinite(currentValue)) return null;
  let below = 0;
  let equal = 0;
  for (const value of clean) {
    if (value < currentValue) below += 1;
    else if (value === currentValue) equal += 1;
  }
  return (below + equal * 0.5) / clean.length;
}

class FenwickTree {
  constructor(size) {
    this.values = new Int32Array(size + 1);
  }

  add(index, delta) {
    for (let cursor = index; cursor < this.values.length; cursor += cursor & -cursor) {
      this.values[cursor] += delta;
    }
  }

  prefixCount(index) {
    let total = 0;
    for (let cursor = index; cursor > 0; cursor -= cursor & -cursor) {
      total += this.values[cursor];
    }
    return total;
  }
}

function coordinateIndex(values) {
  const coordinates = [...new Set(values.filter(Number.isFinite))]
    .sort((left, right) => left - right);
  return {
    coordinates,
    indexByValue: new Map(coordinates.map((value, index) => [value, index + 1])),
  };
}

function percentileFromFenwick(tree, indexByValue, currentValue, count) {
  if (!Number.isFinite(currentValue) || count <= 0) return null;
  const coordinate = indexByValue.get(currentValue);
  if (!coordinate) {
    throw new Error(`Missing compressed coordinate for ${currentValue}`);
  }
  const below = tree.prefixCount(coordinate - 1);
  const equal = tree.prefixCount(coordinate) - below;
  return (below + equal * 0.5) / count;
}

function buildRollingCompressionPercentiles(
  metrics,
  parameters,
  firstReleaseIndex = parameters.compressionBars + parameters.historicalBars,
  lastReleaseIndex = metrics.length - 3,
) {
  const medianCoordinates = coordinateIndex(
    metrics.filter(Boolean).map((metric) => metric.medianTrueRangeAtr),
  );
  const rangeCoordinates = coordinateIndex(
    metrics.filter(Boolean).map((metric) => metric.fullRangeAtr),
  );
  const medianTree = new FenwickTree(medianCoordinates.coordinates.length);
  const rangeTree = new FenwickTree(rangeCoordinates.coordinates.length);
  const rolling = new Array(metrics.length).fill(null);
  let activeStart = null;
  let activeEnd = null;
  let activeCount = 0;

  const updateMetric = (metricIndex, delta) => {
    const metric = metrics[metricIndex];
    if (!metric) return;
    medianTree.add(medianCoordinates.indexByValue.get(metric.medianTrueRangeAtr), delta);
    rangeTree.add(rangeCoordinates.indexByValue.get(metric.fullRangeAtr), delta);
    activeCount += delta;
    if (activeCount < 0) throw new Error('Rolling percentile window count became negative');
  };

  for (let releaseIndex = firstReleaseIndex;
    releaseIndex <= lastReleaseIndex;
    releaseIndex += 1) {
    const desiredStart = releaseIndex - parameters.historicalBars - 1;
    const desiredEnd = releaseIndex - parameters.compressionBars - 1;
    if (desiredStart < parameters.compressionBars - 1 || desiredEnd < desiredStart) {
      continue;
    }
    if (activeStart === null) {
      activeStart = desiredStart;
      activeEnd = desiredStart - 1;
    }
    while (activeStart < desiredStart) {
      updateMetric(activeStart, -1);
      activeStart += 1;
    }
    while (activeStart > desiredStart) {
      activeStart -= 1;
      updateMetric(activeStart, 1);
    }
    while (activeEnd < desiredEnd) {
      activeEnd += 1;
      updateMetric(activeEnd, 1);
    }
    while (activeEnd > desiredEnd) {
      updateMetric(activeEnd, -1);
      activeEnd -= 1;
    }

    const current = metrics[releaseIndex - 1];
    if (!current || activeCount <= 0) continue;
    rolling[releaseIndex] = {
      current,
      historicalWindowCount: activeCount,
      medianTrueRangeAtrPercentile: percentileFromFenwick(
        medianTree,
        medianCoordinates.indexByValue,
        current.medianTrueRangeAtr,
        activeCount,
      ),
      fullRangeAtrPercentile: percentileFromFenwick(
        rangeTree,
        rangeCoordinates.indexByValue,
        current.fullRangeAtr,
        activeCount,
      ),
    };
  }
  return rolling;
}

function compressionPercentiles({
  metrics,
  releaseIndex,
  parameters,
}) {
  const currentEnd = releaseIndex - 1;
  const current = metrics[currentEnd];
  if (!current) return null;
  const historyRegionStart =
    releaseIndex - parameters.compressionBars - parameters.historicalBars;
  const historyRegionEnd = releaseIndex - parameters.compressionBars - 1;
  if (historyRegionStart < 0) return null;
  const firstMetricEnd = historyRegionStart + parameters.compressionBars - 1;
  const history = metrics
    .slice(firstMetricEnd, historyRegionEnd + 1)
    .filter(Boolean);
  if (!history.length) return null;
  return {
    current,
    historicalWindowCount: history.length,
    medianTrueRangeAtrPercentile: robustPercentileRank(
      history.map((row) => row.medianTrueRangeAtr),
      current.medianTrueRangeAtr,
    ),
    fullRangeAtrPercentile: robustPercentileRank(
      history.map((row) => row.fullRangeAtr),
      current.fullRangeAtr,
    ),
  };
}

function releaseDirection(release, metric) {
  if (Number(release.close) > metric.rangeHigh) return 'LONG';
  if (Number(release.close) < metric.rangeLow) return 'SHORT';
  return null;
}

function closeLocation(row, direction) {
  const range = Number(row.high) - Number(row.low);
  if (!(range > 0)) return null;
  return direction === 'LONG'
    ? (Number(row.close) - Number(row.low)) / range
    : (Number(row.high) - Number(row.close)) / range;
}

function confirmationPasses(confirmation, direction, boundary, breakoutDistance, parameters) {
  if (direction === 'LONG') {
    return Number(confirmation.close) - boundary
        >= parameters.minimumBoundaryRetention * breakoutDistance
      && Number(confirmation.low) >= boundary;
  }
  return boundary - Number(confirmation.close)
      >= parameters.minimumBoundaryRetention * breakoutDistance
    && Number(confirmation.high) <= boundary;
}

function buildCandidateAtIndex({
  rows,
  structure,
  metrics,
  rollingPercentiles = null,
  releaseIndex,
  parameters,
}) {
  const confirmationIndex = releaseIndex + 1;
  const candidateIndex = releaseIndex + 2;
  if (candidateIndex >= rows.length
    || !exactWindow(structure, releaseIndex - parameters.compressionBars, candidateIndex)) {
    return { status: 'reject', reason: 'missing_exact_sequence' };
  }
  if (structure.nearGap[candidateIndex]) {
    return { status: 'reject', reason: 'gap_proximity' };
  }
  const metric = metrics[releaseIndex - 1];
  if (!metric) return { status: 'reject', reason: 'insufficient_causal_history' };
  const release = rows[releaseIndex];
  const direction = releaseDirection(release, metric);
  if (!direction) return { status: 'reject', reason: 'no_boundary_break' };
  const releaseTrueRange = trueRange(rows, releaseIndex);
  if (releaseTrueRange < parameters.releaseTrueRangeMultiplier * metric.medianTrueRange) {
    return { status: 'reject', reason: 'release_true_range' };
  }
  if (Number(release.tickVolume)
    < parameters.releaseVolumeMultiplier * metric.medianVolume) {
    return { status: 'reject', reason: 'release_volume' };
  }
  const location = closeLocation(release, direction);
  if (!Number.isFinite(location) || location < parameters.minimumCloseLocation) {
    return { status: 'reject', reason: 'release_close_location' };
  }
  const boundary = direction === 'LONG' ? metric.rangeHigh : metric.rangeLow;
  const breakoutDistance = direction === 'LONG'
    ? Number(release.close) - boundary
    : boundary - Number(release.close);
  const confirmation = rows[confirmationIndex];
  if (!confirmationPasses(
    confirmation,
    direction,
    boundary,
    breakoutDistance,
    parameters,
  )) {
    return { status: 'reject', reason: 'confirmation_retention' };
  }
  const percentile = rollingPercentiles
    ? rollingPercentiles[releaseIndex]
    : compressionPercentiles({ metrics, releaseIndex, parameters });
  if (!percentile) return { status: 'reject', reason: 'insufficient_causal_history' };
  if (percentile.medianTrueRangeAtrPercentile > parameters.compressionQuantile
    || percentile.fullRangeAtrPercentile > parameters.compressionQuantile) {
    return { status: 'reject', reason: 'compression_percentile' };
  }
  const candidate = rows[candidateIndex];
  const candidateEpoch = toEpoch(candidate.time);
  return {
    status: 'candidate',
    event: {
      id: `${candidate.time}|${direction}`,
      candidateTime: candidate.time,
      candidateIndex,
      cacheLabelMonth: candidate.time.slice(0, 7),
      direction,
      compressionEndTime: rows[releaseIndex - 1].time,
      releaseTime: release.time,
      confirmationTime: confirmation.time,
      formationContract: 'candidate_exists_only_on_the_bar_after_confirmation',
      causalFormationEpoch: candidateEpoch,
      compressionEvidence: {
        historicalWindowCount: percentile.historicalWindowCount,
        medianTrueRangeAtrPercentile: round(percentile.medianTrueRangeAtrPercentile),
        fullRangeAtrPercentile: round(percentile.fullRangeAtrPercentile),
      },
    },
  };
}

function increment(counts, key) {
  counts[key] = (counts[key] || 0) + 1;
}

function cooldownAllows(lastAcceptedIndex, candidateIndex, cooldownBars) {
  return lastAcceptedIndex == null
    || candidateIndex - lastAcceptedIndex >= cooldownBars;
}

function summarizeEvents(events) {
  const directionCounts = events.reduce((counts, event) => {
    increment(counts, event.direction);
    return counts;
  }, { LONG: 0, SHORT: 0 });
  const monthCounts = events.reduce((counts, event) => {
    increment(counts, event.cacheLabelMonth);
    return counts;
  }, {});
  const sortedMonthCounts = Object.entries(monthCounts)
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]));
  const maximumSingleMonthShare = events.length && sortedMonthCounts.length
    ? sortedMonthCounts[0][1] / events.length
    : 0;
  const topThreeMonthShare = events.length
    ? sortedMonthCounts.slice(0, 3).reduce((sum, row) => sum + row[1], 0) / events.length
    : 0;
  return {
    eventCount: events.length,
    directionCounts,
    monthCounts,
    eventMonths: sortedMonthCounts.length,
    maximumSingleMonthShare: round(maximumSingleMonthShare),
    topThreeMonthShare: round(topThreeMonthShare),
  };
}

function buildSignalFunnel(rows, parameterOverrides = {}) {
  const parameters = Object.freeze({
    ...BASE_PARAMETERS,
    ...parameterOverrides,
  });
  const structure = buildSeriesStructure(rows, parameters.gapExclusionBars);
  const metrics = buildCompressionMetrics(rows, structure, parameters);
  const firstReleaseIndex =
    parameters.compressionBars + parameters.historicalBars;
  const rollingPercentiles = buildRollingCompressionPercentiles(
    metrics,
    parameters,
    firstReleaseIndex,
    rows.length - 3,
  );
  const events = [];
  const rejectionCounts = {};
  let lastAcceptedIndex = null;
  let rawCandidatesBeforeCooldown = 0;
  for (let releaseIndex = firstReleaseIndex;
    releaseIndex + 2 < rows.length;
    releaseIndex += 1) {
    const result = buildCandidateAtIndex({
      rows,
      structure,
      metrics,
      rollingPercentiles,
      releaseIndex,
      parameters,
    });
    if (result.status !== 'candidate') {
      increment(rejectionCounts, result.reason);
      continue;
    }
    rawCandidatesBeforeCooldown += 1;
    if (!cooldownAllows(
      lastAcceptedIndex,
      result.event.candidateIndex,
      parameters.cooldownBars,
    )) {
      increment(rejectionCounts, 'cooldown');
      continue;
    }
    events.push(result.event);
    lastAcceptedIndex = result.event.candidateIndex;
  }
  const summary = summarizeEvents(events);
  const funnel = {
    parameters,
    rowCount: rows.length,
    gapCount: structure.gapCount,
    firstReleaseIndex,
    rawCandidatesBeforeCooldown,
    rejectionCounts,
    ...summary,
    events,
  };
  assertNoOutcomeFields(funnel);
  return funnel;
}

function eventMap(events) {
  return new Map(events.map((event) => [event.candidateTime, event]));
}

function compareEventSets(referenceEvents, candidateEvents) {
  const reference = eventMap(referenceEvents);
  const candidate = eventMap(candidateEvents);
  const referenceTimes = new Set(reference.keys());
  const candidateTimes = new Set(candidate.keys());
  const sharedTimes = [...referenceTimes].filter((time) => candidateTimes.has(time));
  const union = new Set([...referenceTimes, ...candidateTimes]);
  const directionMatches = sharedTimes.filter(
    (time) => reference.get(time).direction === candidate.get(time).direction,
  ).length;
  return {
    referenceCount: reference.size,
    candidateCount: candidate.size,
    countRatio: reference.size ? round(candidate.size / reference.size) : null,
    sharedTimes: sharedTimes.length,
    directionAgreement: sharedTimes.length
      ? round(directionMatches / sharedTimes.length)
      : 0,
    jaccard: union.size ? round(sharedTimes.length / union.size) : 0,
  };
}

function passesDistributionGate(summary, gates = SIGNAL_GATES) {
  return summary.eventCount >= gates.minimumIndependentEvents
    && summary.directionCounts.LONG >= gates.minimumEventsPerDirection
    && summary.directionCounts.SHORT >= gates.minimumEventsPerDirection
    && summary.eventMonths >= gates.minimumEventMonths
    && summary.maximumSingleMonthShare <= gates.maximumSingleMonthShare
    && summary.topThreeMonthShare <= gates.maximumTopThreeMonthShare;
}

function evaluateSignalGate({
  baseline,
  perturbationRows,
  gates = SIGNAL_GATES,
}) {
  const distributionChecks = {
    minimumIndependentEvents: baseline.eventCount >= gates.minimumIndependentEvents,
    minimumLongEvents: baseline.directionCounts.LONG >= gates.minimumEventsPerDirection,
    minimumShortEvents: baseline.directionCounts.SHORT >= gates.minimumEventsPerDirection,
    minimumEventMonths: baseline.eventMonths >= gates.minimumEventMonths,
    maximumSingleMonthShare:
      baseline.maximumSingleMonthShare <= gates.maximumSingleMonthShare,
    maximumTopThreeMonthShare:
      baseline.topThreeMonthShare <= gates.maximumTopThreeMonthShare,
  };
  const stabilityChecks = perturbationRows.map((row) => ({
    id: row.id,
    countRatio: Number.isFinite(row.comparison.countRatio)
      && row.comparison.countRatio >= gates.minimumPerturbationCountRatio
      && row.comparison.countRatio <= gates.maximumPerturbationCountRatio,
    directionAgreement:
      row.comparison.directionAgreement >= gates.minimumPerturbationDirectionAgreement,
    jaccard: row.comparison.jaccard >= gates.minimumPerturbationJaccard,
    passes: Number.isFinite(row.comparison.countRatio)
      && row.comparison.countRatio >= gates.minimumPerturbationCountRatio
      && row.comparison.countRatio <= gates.maximumPerturbationCountRatio
      && row.comparison.directionAgreement >= gates.minimumPerturbationDirectionAgreement
      && row.comparison.jaccard >= gates.minimumPerturbationJaccard,
  }));
  const distributionPass = Object.values(distributionChecks).every(Boolean);
  const stabilityPass = stabilityChecks.length === PERTURBATIONS.length
    && stabilityChecks.every((row) => row.passes);
  return {
    status: distributionPass && stabilityPass
      ? 'PERMIT_EXPLORATORY_TRAINING_REPLAY'
      : 'STOP_SIGNAL_INSTABILITY',
    distributionChecks,
    stabilityChecks,
    distributionPass,
    stabilityPass,
  };
}

function runSignalFunnel(rows) {
  const baseline = buildSignalFunnel(rows);
  const perturbationRows = PERTURBATIONS.map((perturbation) => {
    const rebuilt = buildSignalFunnel(rows, perturbation.parameters);
    return {
      id: perturbation.id,
      changedField: perturbation.changedField,
      parameters: rebuilt.parameters,
      summary: {
        eventCount: rebuilt.eventCount,
        directionCounts: rebuilt.directionCounts,
        eventMonths: rebuilt.eventMonths,
        maximumSingleMonthShare: rebuilt.maximumSingleMonthShare,
        topThreeMonthShare: rebuilt.topThreeMonthShare,
      },
      comparison: compareEventSets(baseline.events, rebuilt.events),
      events: rebuilt.events,
    };
  });
  const gate = evaluateSignalGate({ baseline, perturbationRows });
  const result = { baseline, perturbationRows, gate };
  assertNoOutcomeFields(result);
  return result;
}

function writeOnceReport(outputPath, report) {
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  assertNoOutcomeFields(report);
  const bytes = Buffer.from(`${JSON.stringify(report, null, 2)}\n`, 'utf8');
  let descriptor;
  try {
    descriptor = fs.openSync(outputPath, 'wx');
    fs.writeFileSync(descriptor, bytes);
  } catch (error) {
    if (error.code === 'EEXIST') {
      const writeOnce = new Error(`Write-once report already exists: ${outputPath}`);
      writeOnce.code = 'WRITE_ONCE_REPORT_EXISTS';
      throw writeOnce;
    }
    throw error;
  } finally {
    if (descriptor != null) fs.closeSync(descriptor);
  }
  return {
    outputPath,
    sha256: sha256(bytes),
  };
}

function runResearch({
  outputPath = DEFAULT_OUTPUT_PATH,
  cacheRoot = CACHE_ROOT,
  from = DATA_FROM,
  preHoldoutTo = PRE_HOLDOUT_TO,
} = {}) {
  if (from !== DATA_FROM || preHoldoutTo !== PRE_HOLDOUT_TO) {
    const error = new Error('Frozen half-open range cannot be changed');
    error.code = 'FROZEN_RANGE_MISMATCH';
    throw error;
  }
  const input = loadCache({ cacheRoot, from, to: preHoldoutTo });
  const signalFunnel = runSignalFunnel(input.rows);
  const scriptSha256 = hashFileIfExists(__filename);
  const focusedTestSha256 = hashFileIfExists(TEST_PATH);
  const combinedInputHash = sha256(Buffer.from(JSON.stringify({
    researchId: RESEARCH_ID,
    halfOpenRange: { from, to: preHoldoutTo },
    symbol: SYMBOL,
    timeframe: TIMEFRAME,
    manifestSha256: input.manifestSha256,
    seriesSha256: input.seriesSha256,
    baseParameters: BASE_PARAMETERS,
    perturbations: PERTURBATIONS,
    signalGates: SIGNAL_GATES,
    frozenTrainingReplayBudget: FROZEN_TRAINING_REPLAY_BUDGET,
    scriptSha256,
    focusedTestSha256,
  })));
  const report = {
    schemaVersion: 1,
    researchId: RESEARCH_ID,
    generatedAt: new Date().toISOString(),
    finalStatus: signalFunnel.gate.status,
    trainingReplayPermission:
      signalFunnel.gate.status === 'PERMIT_EXPLORATORY_TRAINING_REPLAY',
    trainingReplayCreated: false,
    governance: {
      exploratoryOnly: true,
      noRevenuePathRead: true,
      tradingUseBlocked: true,
      paperLiveBlocked: true,
      sealedBoundaryRead: false,
      sealedHoldoutFrom: SEALED_HOLDOUT_FROM,
      sealedBoundaryStatement: 'Rows at or after the half-open boundary were not opened',
      frozenTrainingReplayBudget: FROZEN_TRAINING_REPLAY_BUDGET,
    },
    mechanismBoundary: {
      mechanism:
        'Single-series relative M5 compression percentile, immediate release, one-bar retention, then candidate formation',
      differsFromExistingFamily:
        'Existing XBRUSD oil breakout-retest identities use a higher-timeframe breakout and a later M5 retest/rejection, with one V2 identity also selecting fixed UTC hours. This identity uses no higher timeframe, no fixed session, and no delayed structure retest.',
      sharedTrialDebt:
        'The mechanism still belongs to the broader breakout family. Existing XBRUSD breakout-family attempts count as trial debt, and a funnel pass would permit only an exploratory training replay.',
      priorIdentities: [
        'XBRUSD_OIL_BREAKOUT_RETEST_V1',
        'XBRUSD_OIL_LONG_RETEST_SESSION_V2',
      ],
    },
    frozenContract: {
      symbol: SYMBOL,
      inputTimeframe: TIMEFRAME,
      inputSeriesCount: 1,
      halfOpenRange: { from, to: preHoldoutTo },
      sealedHoldoutFrom: SEALED_HOLDOUT_FROM,
      exactTimestampOnly: true,
      fillMissingBars: false,
      nearestTimestampMatch: false,
      deriveOtherTimeframes: false,
      fixedSessionFilter: false,
      timezoneMapping: false,
      externalEventInput: false,
      baseParameters: BASE_PARAMETERS,
      perturbations: PERTURBATIONS,
      signalGates: SIGNAL_GATES,
    },
    dataIdentity: {
      manifestPath: input.manifestPath,
      manifestSha256: input.manifestSha256,
      seriesSha256: input.seriesSha256,
      inputAudit: input.audit,
      openedChunkFiles: input.openedChunkFiles,
      totalFailedRangeCount: Array.isArray(input.manifest.failedRanges)
        ? input.manifest.failedRanges.length
        : 0,
      overlappingFailedRangeCount: input.overlappingFailedRanges.length,
      overlappingFailedRanges: input.overlappingFailedRanges,
      combinedInputHash,
    },
    implementationIdentity: {
      scriptPath: __filename,
      scriptSha256,
      focusedTestPath: TEST_PATH,
      focusedTestSha256,
    },
    signalFunnel,
  };
  assertNoOutcomeFields(report);
  const written = writeOnceReport(outputPath, report);
  return { report, written };
}

function parseCli(argv = process.argv.slice(2)) {
  const options = { outputPath: DEFAULT_OUTPUT_PATH };
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--output') {
      options.outputPath = path.resolve(argv[index + 1]);
      index += 1;
    } else {
      throw new Error(`Unknown argument: ${argv[index]}`);
    }
  }
  return options;
}

function main() {
  const result = runResearch(parseCli());
  process.stdout.write(`${JSON.stringify({
    researchId: result.report.researchId,
    finalStatus: result.report.finalStatus,
    trainingReplayPermission: result.report.trainingReplayPermission,
    outputPath: result.written.outputPath,
    outputSha256: result.written.sha256,
    inputHash: result.report.dataIdentity.combinedInputHash,
    baseline: {
      eventCount: result.report.signalFunnel.baseline.eventCount,
      directionCounts: result.report.signalFunnel.baseline.directionCounts,
      eventMonths: result.report.signalFunnel.baseline.eventMonths,
    },
    gate: result.report.signalFunnel.gate,
  }, null, 2)}\n`);
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    process.stderr.write(`${error.stack || error.message}\n`);
    process.exitCode = 1;
  }
}

module.exports = {
  BANNED_EXACT_FIELDS,
  BANNED_FIELD_PARTS,
  BASE_PARAMETERS,
  DATA_FROM,
  DEFAULT_OUTPUT_PATH,
  FROZEN_TRAINING_REPLAY_BUDGET,
  PERTURBATIONS,
  PRE_HOLDOUT_TO,
  RESEARCH_ID,
  SEALED_HOLDOUT_FROM,
  SIGNAL_GATES,
  SYMBOL,
  TIMEFRAME,
  assertNoOutcomeFields,
  auditRows,
  buildCandidateAtIndex,
  buildCompressionMetrics,
  buildRollingCompressionPercentiles,
  buildSeriesStructure,
  buildSignalFunnel,
  calculateCompressionMetric,
  compareEventSets,
  compressionPercentiles,
  cooldownAllows,
  evaluateSignalGate,
  exactWindow,
  loadCache,
  robustPercentileRank,
  runResearch,
  runSignalFunnel,
  summarizeEvents,
  trueRange,
  writeOnceReport,
};
