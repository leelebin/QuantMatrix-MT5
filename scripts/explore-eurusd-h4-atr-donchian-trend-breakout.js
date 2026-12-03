'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const historicalCandleStore = require('../src/services/historicalCandleStore');

const RESEARCH_ID =
  'EURUSD_H4_ATR_DONCHIAN_TREND_BREAKOUT_EXPLORATORY_20260727';
const SYMBOL = 'EURUSD';
const TIMEFRAME = '4h';
const BAR_MS = 4 * 60 * 60 * 1000;
const DATA_FROM = '2022-09-01T00:00:00.000Z';
const PRE_HOLDOUT_TO = '2026-01-01T00:00:00.000Z';
const SEALED_FROM = PRE_HOLDOUT_TO;
const DESIGN_TO = '2025-01-01T00:00:00.000Z';
const CACHE_ROOT = path.resolve(
  __dirname,
  '..',
  'data',
  'trading',
  'historical_candles',
);
const DEFAULT_OUTPUT_PATH = path.resolve(
  __dirname,
  '..',
  'reports',
  'eurusd-h4-atr-donchian-trend-breakout-exploratory-20260727.json',
);
const TEST_PATH = path.resolve(
  __dirname,
  '..',
  'tests',
  'explore-eurusd-h4-atr-donchian-trend-breakout.test.js',
);

function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  Object.values(value).forEach(deepFreeze);
  return Object.freeze(value);
}

const BASE_PARAMETERS = deepFreeze({
  atrPeriod: 14,
  emaPeriod: 48,
  emaSlopeBars: 12,
  channelBars: 20,
  minimumBodyRangeRatio: 0.50,
  minimumTrueRangeAtr: 0.90,
  cooldownExactBars: 6,
});

const PERTURBATIONS = deepFreeze([
  { id: 'channel_16', channelBars: 16 },
  { id: 'channel_24', channelBars: 24 },
  { id: 'ema_slope_8', emaSlopeBars: 8 },
  { id: 'ema_slope_16', emaSlopeBars: 16 },
  { id: 'body_0_40', minimumBodyRangeRatio: 0.40 },
  { id: 'body_0_60', minimumBodyRangeRatio: 0.60 },
  { id: 'tr_atr_0_80', minimumTrueRangeAtr: 0.80 },
  { id: 'tr_atr_1_00', minimumTrueRangeAtr: 1.00 },
]);

const REPLAY_CANDIDATES = deepFreeze(
  [1.2, 1.6].flatMap((stopATR) => (
    [1.5, 2.5].flatMap((targetR) => (
      [12, 24].map((maxHoldBars) => ({
        id: `stop${stopATR}_target${targetR}_hold${maxHoldBars}`,
        stopATR,
        targetR,
        maxHoldBars,
      }))
    ))
  )),
);

const BASELINES = deepFreeze([
  { id: 'FIXED_LONG', source: 'BASE_EVENTS', direction: 'LONG' },
  { id: 'FIXED_SHORT', source: 'BASE_EVENTS', direction: 'SHORT' },
  {
    id: 'SEEDED_RANDOM_DIRECTION',
    source: 'BASE_EVENTS',
    direction: 'SEEDED_RANDOM',
    seed: 'EURUSD_H4_DONCHIAN_20260727',
  },
  {
    id: 'DONCHIAN_WITHOUT_TREND',
    source: 'INDEPENDENT_REBUILD',
    direction: 'BREAKOUT',
  },
  {
    id: 'EMA_SLOPE_ONLY',
    source: 'INDEPENDENT_REBUILD',
    direction: 'EMA_SLOPE',
  },
]);

const FROZEN_CONTRACT = deepFreeze({
  researchId: RESEARCH_ID,
  identityStatus: 'ISOLATED_EXPLORATORY_UNREGISTERED',
  mechanism:
    'session_invariant_H4_Donchian_breakout_with_causal_ATR_and_EMA_slope_confirmation',
  evidenceBoundary: {
    input: {
      symbol: SYMBOL,
      timeframe: TIMEFRAME,
      halfOpen: { from: DATA_FROM, toExclusive: PRE_HOLDOUT_TO },
      sealedFrom: SEALED_FROM,
    },
    priorAvailabilityAuditOnly: {
      rows: 5202,
      cacheLabelMonths: 40,
      coverageComplete: true,
      missingRanges: 0,
      exactTransitionRate: 0.965968,
      ohlcUsableRate: 1,
      spreadUsableRate: 1,
      statement:
        'These structural counts were inspected before freezing; no signal outcome or P/L was read.',
    },
    clock:
      'session_invariant_order_and_exact_four_hour_deltas_only; no timezone selector',
    forbiddenAlignment: ['forward_fill', 'nearest_neighbor', 'session_clock'],
  },
  phaseA: {
    outcomeAccess: 'FORBIDDEN',
    gates: {
      minimumRows: 5000,
      minimumCacheLabelMonths: 36,
      minimumManifestCoverage: 0.985,
      minimumExactTransitionRate: 0.96,
      minimumSpreadUsableRate: 0.985,
      minimumAtrUsableRate: 0.985,
      duplicateCount: 0,
      offGridCount: 0,
      invalidGeometryCount: 0,
    },
    failureStatus: 'STOP_DATA_CONTRACT',
  },
  phaseB: {
    outcomeAccess: 'FORBIDDEN',
    parameters: BASE_PARAMETERS,
    signal:
      'close beyond prior exact-20-bar high/low, EMA48 12-bar slope agrees, body/range >=0.50, TR/ATR14 >=0.90; candidate is next exact H4 timestamp only',
    gates: {
      minimumEvents: 70,
      minimumMinorityDirectionEvents: 20,
      minimumEventMonths: 24,
      maximumSingleMonthShare: 0.12,
      maximumTopThreeMonthShare: 0.28,
      perturbationCountRatio: [0.65, 1.35],
      perturbationDirectionAgreement: 1,
      minimumPerturbationJaccard: 0.45,
      allPerturbationsRequired: true,
    },
    perturbations: PERTURBATIONS,
    failureStatus: 'STOP_SIGNAL_INSTABILITY',
    rescueProhibition:
      'do_not_change_signal_gates_window_or_perturbations_after_observing_counts',
  },
  phaseC: {
    permission:
      'ONLY_IF_PHASE_A_AND_ALL_PHASE_B_GATES_PASS_THEN_EXPLORATORY_UNTRUSTED',
    windows: {
      design: { from: DATA_FROM, toExclusive: DESIGN_TO },
      validation: { from: DESIGN_TO, toExclusive: PRE_HOLDOUT_TO },
      sealedFrom: SEALED_FROM,
      finalHoldoutClaimed: false,
    },
    entry: 'next_exact_H4_open',
    sameBarCollision: 'PESSIMISTIC_STOP_FIRST',
    candidates: REPLAY_CANDIDATES,
    baselines: BASELINES,
    baselineCost: {
      spreadSource: 'actual_entry_candle_spread',
      slippagePerSidePrice: 0.00002,
    },
    stressCost: {
      spreadMultiplier: 1.5,
      slippagePerSidePrice: 0.00004,
    },
    acceptance: {
      minimumValidationTrades: 18,
      minimumValidationProfitFactor: 1.20,
      minimumValidationNetRExclusive: 0,
      maximumValidationDrawdownR: 10,
      minimumPositiveHalfYears: 1,
      fullValidationYearNetRExclusive: 0,
      minimumStressProfitFactor: 1.05,
      minimumStressNetR: 0,
      designValidationNetDirectionConsistent: true,
      finalistSelection: 'FORBIDDEN',
      evidenceMeaning: 'no edge, Paper, Live, or trading authorization',
    },
  },
  permissions: {
    strategyLogicCreated: false,
    registryChanged: false,
    defaultsChanged: false,
    persistenceChanged: false,
    runtimeChanged: false,
    paperLivePermission: false,
    tradingPermission: false,
  },
});

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

const FROZEN_CONTRACT_SHA256 = sha256(
  Buffer.from(JSON.stringify(FROZEN_CONTRACT)),
);

const OUTCOME_GOVERNANCE_KEYS = new Set([
  'outcomeAccess',
  'outcomeAudit',
  'outcomeFieldsRead',
  'noOutcomeFieldsRead',
  'evidenceMeaning',
]);
const FORBIDDEN_OUTCOME_FIELDS = new Set([
  'pl',
  'pnl',
  'profit',
  'profitfactor',
  'return',
  'roi',
  'mfe',
  'mae',
  'reward',
  'futureclose',
  'futureprice',
  'futurereturn',
  'forwardprice',
  'nextbarclose',
  'nextcandleclose',
  'exit',
  'exitprice',
  'targethit',
  'stophit',
  'hitrate',
  'winrate',
]);

function round(value, digits = 6) {
  if (!Number.isFinite(value)) return value;
  return Number(value.toFixed(digits));
}

function hashFileIfExists(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  return sha256(fs.readFileSync(filePath));
}

function toEpoch(value) {
  const epoch = Date.parse(value);
  return Number.isFinite(epoch) ? epoch : null;
}

function normalizeFieldName(value) {
  return String(value || '').replace(/[^a-z0-9]/gi, '').toLowerCase();
}

function isForbiddenOutcomeField(field) {
  if (OUTCOME_GOVERNANCE_KEYS.has(String(field))) return false;
  const normalized = normalizeFieldName(field);
  if (FORBIDDEN_OUTCOME_FIELDS.has(normalized)) return true;
  return normalized.startsWith('future')
    || normalized.startsWith('forward')
    || normalized.startsWith('nextbar')
    || normalized.startsWith('nextcandle')
    || normalized.includes('profitfactor')
    || normalized.endsWith('pnl')
    || normalized.endsWith('roi')
    || normalized.endsWith('mfe')
    || normalized.endsWith('mae')
    || normalized.endsWith('winrate')
    || normalized.endsWith('hitrate');
}

function assertNoOutcomeFields(value, trail = '$') {
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertNoOutcomeFields(item, `${trail}[${index}]`));
    return true;
  }
  if (!value || typeof value !== 'object') return true;
  Object.entries(value).forEach(([key, child]) => {
    if (isForbiddenOutcomeField(key)) {
      throw new Error(`Forbidden outcome field at ${trail}.${key}`);
    }
    assertNoOutcomeFields(child, `${trail}.${key}`);
  });
  return true;
}

function normalizeCandle(source = {}) {
  const epoch = toEpoch(
    source.time || source.timestamp || source.date || source.datetime,
  );
  if (epoch == null) {
    return {
      invalidTime: true,
      source,
    };
  }
  const candle = {
    time: new Date(epoch).toISOString(),
    epoch,
    open: Number(source.open),
    high: Number(source.high),
    low: Number(source.low),
    close: Number(source.close),
    spread: source.spread == null ? null : Number(source.spread),
    spreadPrice:
      source.spreadPrice == null ? null : Number(source.spreadPrice),
  };
  return candle;
}

function rangesOverlap(leftFrom, leftToExclusive, rightFrom, rightToExclusive) {
  return leftFrom < rightToExclusive && rightFrom < leftToExclusive;
}

function unpackChunk(buffer) {
  const parsed = JSON.parse(zlib.gunzipSync(buffer).toString('utf8'));
  if (Array.isArray(parsed)) return parsed;
  if (Array.isArray(parsed.candles)) return parsed.candles;
  if (Array.isArray(parsed.rows)) return parsed.rows;
  throw new Error('Historical candle chunk does not contain an array');
}

async function loadFrozenInput({
  cacheRoot = CACHE_ROOT,
  from = DATA_FROM,
  toExclusive = PRE_HOLDOUT_TO,
} = {}) {
  const fromEpoch = toEpoch(from);
  const toEpochExclusive = toEpoch(toExclusive);
  const sealedEpoch = toEpoch(SEALED_FROM);
  if (fromEpoch == null || toEpochExclusive == null || sealedEpoch == null) {
    throw new Error('Invalid frozen time boundary');
  }
  if (toEpochExclusive > sealedEpoch) {
    throw new Error('Requested range crosses sealed boundary');
  }

  const directory = path.join(cacheRoot, SYMBOL, TIMEFRAME);
  const manifestPath = path.join(directory, 'manifest.json');
  const manifestBuffer = fs.readFileSync(manifestPath);
  const manifest = JSON.parse(manifestBuffer.toString('utf8'));
  if (manifest.symbol !== SYMBOL || manifest.timeframe !== TIMEFRAME) {
    throw new Error(
      `Manifest identity mismatch: ${manifest.symbol}/${manifest.timeframe}`,
    );
  }

  const chunks = Object.entries(manifest.chunks || {})
    .map(([month, metadata]) => ({ month, ...metadata }))
    .filter((chunk) => {
      const chunkFrom = toEpoch(chunk.from || `${chunk.month}-01T00:00:00.000Z`);
      const chunkToInclusive = toEpoch(chunk.to);
      const chunkToExclusive = chunkToInclusive == null
        ? chunkFrom + (32 * 24 * 60 * 60 * 1000)
        : chunkToInclusive + BAR_MS;
      return chunkFrom != null
        && rangesOverlap(
          chunkFrom,
          chunkToExclusive,
          fromEpoch,
          toEpochExclusive,
        );
    })
    .sort((left, right) => left.month.localeCompare(right.month));

  const rawRows = [];
  const openedChunks = [];
  for (const chunk of chunks) {
    const chunkFrom = toEpoch(chunk.from || `${chunk.month}-01T00:00:00.000Z`);
    if (chunkFrom >= sealedEpoch) {
      throw new Error(`Attempted to open sealed chunk ${chunk.file}`);
    }
    const chunkPath = path.join(directory, chunk.file);
    const buffer = fs.readFileSync(chunkPath);
    const rows = unpackChunk(buffer);
    rows.forEach((source, rowIndex) => {
      const candle = normalizeCandle(source);
      candle.sourceChunk = chunk.file;
      candle.sourceRowIndex = rowIndex;
      if (candle.invalidTime) {
        rawRows.push(candle);
        return;
      }
      if (candle.epoch >= sealedEpoch) {
        throw new Error(`Sealed row encountered in ${chunk.file}`);
      }
      if (candle.epoch >= fromEpoch && candle.epoch < toEpochExclusive) {
        rawRows.push(candle);
      }
    });
    openedChunks.push({
      month: chunk.month,
      file: chunk.file,
      sha256: sha256(buffer),
      count: rows.length,
    });
  }

  const coverage = await historicalCandleStore.getCoverage(
    {
      symbol: SYMBOL,
      timeframe: TIMEFRAME,
      from,
      to: toExclusive,
    },
    { storeDir: cacheRoot },
  );

  return {
    directory,
    manifestPath,
    manifest,
    manifestSha256: sha256(manifestBuffer),
    openedChunks,
    rawRows,
    coverage,
  };
}

function calculateManifestCoverageRate(coverage, from, toExclusive) {
  const fromEpoch = toEpoch(from);
  const toEpochExclusive = toEpoch(toExclusive);
  const duration = toEpochExclusive - fromEpoch;
  if (!(duration > 0)) return 0;
  const missingDuration = (coverage?.missingRanges || []).reduce(
    (sum, range) => {
      const start = Math.max(fromEpoch, toEpoch(range.from) ?? fromEpoch);
      const end = Math.min(
        toEpochExclusive,
        toEpoch(range.to) ?? toEpochExclusive,
      );
      return sum + Math.max(0, end - start);
    },
    0,
  );
  return Math.max(0, Math.min(1, 1 - (missingDuration / duration)));
}

function buildStructure(rows) {
  const segmentByIndex = [];
  const sequenceByIndex = [];
  let segment = 0;
  let sequence = 0;
  for (let index = 0; index < rows.length; index += 1) {
    if (index === 0 || rows[index].epoch - rows[index - 1].epoch !== BAR_MS) {
      if (index !== 0) segment += 1;
      sequence = 0;
    } else {
      sequence += 1;
    }
    segmentByIndex[index] = segment;
    sequenceByIndex[index] = sequence;
  }
  return { segmentByIndex, sequenceByIndex };
}

function exactWindow(structure, startIndex, endIndex) {
  if (startIndex < 0 || endIndex < startIndex) return false;
  if (endIndex >= structure.segmentByIndex.length) return false;
  return structure.segmentByIndex[startIndex]
    === structure.segmentByIndex[endIndex]
    && structure.sequenceByIndex[endIndex]
      - structure.sequenceByIndex[startIndex] === endIndex - startIndex;
}

function trueRange(rows, structure, index) {
  const row = rows[index];
  if (!row) return null;
  if (index === 0 || !exactWindow(structure, index - 1, index)) {
    return row.high - row.low;
  }
  const previousClose = rows[index - 1].close;
  return Math.max(
    row.high - row.low,
    Math.abs(row.high - previousClose),
    Math.abs(row.low - previousClose),
  );
}

function buildFeatureRows(
  rows,
  {
    atrPeriod = BASE_PARAMETERS.atrPeriod,
    emaPeriod = BASE_PARAMETERS.emaPeriod,
  } = {},
) {
  const structure = buildStructure(rows);
  const features = [];
  const alpha = 2 / (emaPeriod + 1);
  let ema = null;
  let atr = null;
  let segmentCount = 0;

  for (let index = 0; index < rows.length; index += 1) {
    const reset = index === 0 || !exactWindow(structure, index - 1, index);
    if (reset) {
      ema = rows[index].close;
      atr = trueRange(rows, structure, index);
      segmentCount = 1;
    } else {
      ema = (alpha * rows[index].close) + ((1 - alpha) * ema);
      const tr = trueRange(rows, structure, index);
      segmentCount += 1;
      atr = segmentCount <= atrPeriod
        ? (((atr * (segmentCount - 1)) + tr) / segmentCount)
        : (((atr * (atrPeriod - 1)) + tr) / atrPeriod);
    }
    features.push({
      index,
      time: rows[index].time,
      epoch: rows[index].epoch,
      segment: structure.segmentByIndex[index],
      sequence: structure.sequenceByIndex[index],
      ema,
      atr,
      trueRange: trueRange(rows, structure, index),
      atrReady: segmentCount >= atrPeriod,
      emaReady: segmentCount >= emaPeriod,
    });
  }
  return { features, structure };
}

function auditRows(rawRows, coverage) {
  const fromEpoch = toEpoch(DATA_FROM);
  const toEpochExclusive = toEpoch(PRE_HOLDOUT_TO);
  const rows = [];
  const seen = new Set();
  const months = new Set();
  let invalidTimeCount = 0;
  let duplicateCount = 0;
  let outOfOrderCount = 0;
  let offGridCount = 0;
  let invalidGeometryCount = 0;
  let spreadUsableCount = 0;
  let previousEpoch = null;

  rawRows.forEach((row) => {
    if (row.invalidTime || row.epoch == null) {
      invalidTimeCount += 1;
      return;
    }
    if (row.epoch < fromEpoch || row.epoch >= toEpochExclusive) return;
    if (seen.has(row.time)) duplicateCount += 1;
    seen.add(row.time);
    if (previousEpoch != null && row.epoch < previousEpoch) outOfOrderCount += 1;
    previousEpoch = row.epoch;
    if (row.epoch % BAR_MS !== 0) offGridCount += 1;
    const values = [row.open, row.high, row.low, row.close];
    const validValues = values.every(Number.isFinite);
    if (!validValues
      || row.high < Math.max(row.open, row.close, row.low)
      || row.low > Math.min(row.open, row.close, row.high)) {
      invalidGeometryCount += 1;
    }
    const spreadPrice = Number.isFinite(row.spreadPrice)
      ? row.spreadPrice
      : (Number.isFinite(row.spread) ? row.spread * 0.00001 : null);
    if (Number.isFinite(spreadPrice) && spreadPrice >= 0) {
      spreadUsableCount += 1;
    }
    months.add(row.time.slice(0, 7));
    rows.push({
      time: row.time,
      epoch: row.epoch,
      open: row.open,
      high: row.high,
      low: row.low,
      close: row.close,
      spread: row.spread,
      spreadPrice: row.spreadPrice,
    });
  });

  rows.sort((left, right) => left.epoch - right.epoch);
  const { features, structure } = buildFeatureRows(rows);
  let exactTransitions = 0;
  for (let index = 1; index < rows.length; index += 1) {
    if (rows[index].epoch - rows[index - 1].epoch === BAR_MS) {
      exactTransitions += 1;
    }
  }
  const atrEligibleCount = features.filter(
    (feature) => feature.atrReady,
  ).length;
  const atrUsableCount = features.filter(
    (feature) => feature.atrReady
      && Number.isFinite(feature.atr)
      && feature.atr > 0,
  ).length;

  return {
    rows,
    features,
    structure,
    evidence: {
      rowCount: rows.length,
      first: rows[0]?.time || null,
      last: rows.at(-1)?.time || null,
      cacheLabelMonths: months.size,
      invalidTimeCount,
      duplicateCount,
      outOfOrderCount,
      offGridCount,
      invalidGeometryCount,
      exactTransitions,
      exactTransitionRate: round(
        exactTransitions / Math.max(1, rows.length - 1),
      ),
      spreadUsableCount,
      spreadUsableRate: round(
        spreadUsableCount / Math.max(1, rows.length),
      ),
      atrEligibleCount,
      atrUsableCount,
      atrUsableRate: round(
        atrUsableCount / Math.max(1, atrEligibleCount),
      ),
      manifestCoverageRate: round(
        calculateManifestCoverageRate(
          coverage,
          DATA_FROM,
          PRE_HOLDOUT_TO,
        ),
      ),
      coverageComplete: coverage?.complete === true,
      missingRangeCount: (coverage?.missingRanges || []).length,
      failedRangeCount: (coverage?.failedRanges || []).length,
    },
  };
}

function runPhaseA(input) {
  const audited = auditRows(input.rawRows, input.coverage);
  const metrics = audited.evidence;
  const gates = FROZEN_CONTRACT.phaseA.gates;
  const checks = {
    minimumRows: metrics.rowCount >= gates.minimumRows,
    minimumCacheLabelMonths:
      metrics.cacheLabelMonths >= gates.minimumCacheLabelMonths,
    minimumManifestCoverage:
      metrics.manifestCoverageRate >= gates.minimumManifestCoverage,
    minimumExactTransitionRate:
      metrics.exactTransitionRate >= gates.minimumExactTransitionRate,
    minimumSpreadUsableRate:
      metrics.spreadUsableRate >= gates.minimumSpreadUsableRate,
    minimumAtrUsableRate:
      metrics.atrUsableRate >= gates.minimumAtrUsableRate,
    duplicateCount: metrics.duplicateCount === gates.duplicateCount,
    offGridCount: metrics.offGridCount === gates.offGridCount,
    invalidGeometryCount:
      metrics.invalidGeometryCount === gates.invalidGeometryCount,
    validOrderingAndTime:
      metrics.invalidTimeCount === 0 && metrics.outOfOrderCount === 0,
  };
  const blockers = Object.entries(checks)
    .filter(([, passed]) => !passed)
    .map(([name]) => name);
  const evidence = {
    status: blockers.length ? 'STOP_DATA_CONTRACT' : 'PASS_DATA_CONTRACT',
    checks,
    blockers,
    metrics,
  };
  assertNoOutcomeFields(evidence);
  return { evidence, internals: audited };
}

function normalizeSignalParameters(overrides = {}) {
  return {
    ...BASE_PARAMETERS,
    ...overrides,
  };
}

function evaluateSignalAtIndex({
  rows,
  features,
  structure,
  index,
  parameters = BASE_PARAMETERS,
  ignoreTrend = false,
  ignoreChannel = false,
} = {}) {
  const config = normalizeSignalParameters(parameters);
  const startIndex = index - Math.max(
    config.channelBars,
    config.emaSlopeBars,
    config.emaPeriod,
  );
  if (startIndex < 0 || index + 1 >= rows.length) return null;
  if (!exactWindow(structure, startIndex, index + 1)) return null;
  const row = rows[index];
  const feature = features[index];
  const slopeFeature = features[index - config.emaSlopeBars];
  if (!feature?.atrReady || !feature?.emaReady || !slopeFeature) return null;
  if (!(feature.atr > 0)) return null;

  const range = row.high - row.low;
  if (!(range > 0)) return null;
  const bodyRatio = Math.abs(row.close - row.open) / range;
  const trAtr = feature.trueRange / feature.atr;
  if (bodyRatio < config.minimumBodyRangeRatio
    || trAtr < config.minimumTrueRangeAtr) {
    return null;
  }

  const prior = rows.slice(index - config.channelBars, index);
  const priorHigh = Math.max(...prior.map((item) => item.high));
  const priorLow = Math.min(...prior.map((item) => item.low));
  const emaSlope = feature.ema - slopeFeature.ema;
  let direction = null;
  if ((ignoreChannel ? row.close > row.open : row.close > priorHigh)
    && (ignoreTrend || emaSlope > 0)) {
    direction = 'LONG';
  } else if (
    (ignoreChannel ? row.close < row.open : row.close < priorLow)
    && (ignoreTrend || emaSlope < 0)
  ) {
    direction = 'SHORT';
  }
  if (!direction) return null;

  return {
    signalIndex: index,
    candidateIndex: index + 1,
    signalTime: row.time,
    candidateTime: rows[index + 1].time,
    month: row.time.slice(0, 7),
    direction,
    segment: feature.segment,
    sequence: feature.sequence,
    bodyRatio: round(bodyRatio),
    trueRangeAtr: round(trAtr),
    emaSlopeSign: Math.sign(emaSlope),
  };
}

function cooldownAllows(lastEvent, event, cooldownExactBars) {
  if (!lastEvent) return true;
  if (lastEvent.segment !== event.segment) return true;
  return event.sequence - lastEvent.sequence >= cooldownExactBars;
}

function summarizeEvents(events) {
  const byMonth = {};
  const directionCounts = { LONG: 0, SHORT: 0 };
  events.forEach((event) => {
    byMonth[event.month] = (byMonth[event.month] || 0) + 1;
    directionCounts[event.direction] += 1;
  });
  const monthlyCounts = Object.values(byMonth).sort((left, right) => right - left);
  const total = events.length;
  return {
    eventCount: total,
    directionCounts,
    eventMonths: Object.keys(byMonth).length,
    byMonth,
    maximumSingleMonthShare: round((monthlyCounts[0] || 0) / Math.max(1, total)),
    topThreeMonthShare: round(
      monthlyCounts.slice(0, 3).reduce((sum, value) => sum + value, 0)
        / Math.max(1, total),
    ),
  };
}

function buildSignalFunnel(
  rows,
  parameterOverrides = {},
  {
    ignoreTrend = false,
    ignoreChannel = false,
    cooldownBars = null,
  } = {},
) {
  const parameters = normalizeSignalParameters(parameterOverrides);
  const { features, structure } = buildFeatureRows(rows, parameters);
  const events = [];
  let lastEvent = null;
  for (let index = 0; index < rows.length - 1; index += 1) {
    const event = evaluateSignalAtIndex({
      rows,
      features,
      structure,
      index,
      parameters,
      ignoreTrend,
      ignoreChannel,
    });
    if (!event) continue;
    if (!cooldownAllows(
      lastEvent,
      event,
      cooldownBars ?? parameters.cooldownExactBars,
    )) {
      continue;
    }
    events.push(event);
    lastEvent = event;
  }
  const summary = summarizeEvents(events);
  assertNoOutcomeFields({ parameters, summary, events });
  return { parameters, events, summary, features, structure };
}

function compareEventSets(referenceEvents, candidateEvents) {
  const reference = new Map(
    referenceEvents.map((event) => [event.candidateTime, event.direction]),
  );
  const candidate = new Map(
    candidateEvents.map((event) => [event.candidateTime, event.direction]),
  );
  let intersection = 0;
  let directionMatches = 0;
  for (const [time, direction] of reference.entries()) {
    if (!candidate.has(time)) continue;
    intersection += 1;
    if (candidate.get(time) === direction) directionMatches += 1;
  }
  const union = new Set([...reference.keys(), ...candidate.keys()]).size;
  return {
    eventCount: candidateEvents.length,
    countRatio: round(
      candidateEvents.length / Math.max(1, referenceEvents.length),
    ),
    intersection,
    union,
    jaccard: round(intersection / Math.max(1, union)),
    directionAgreement: round(directionMatches / Math.max(1, intersection)),
  };
}

function evaluatePhaseBGate(baseline, perturbations) {
  const summary = baseline.summary;
  const gates = FROZEN_CONTRACT.phaseB.gates;
  const directionValues = Object.values(summary.directionCounts);
  const distributionChecks = {
    minimumEvents: summary.eventCount >= gates.minimumEvents,
    minimumMinorityDirectionEvents:
      Math.min(...directionValues) >= gates.minimumMinorityDirectionEvents,
    minimumEventMonths: summary.eventMonths >= gates.minimumEventMonths,
    maximumSingleMonthShare:
      summary.maximumSingleMonthShare <= gates.maximumSingleMonthShare,
    maximumTopThreeMonthShare:
      summary.topThreeMonthShare <= gates.maximumTopThreeMonthShare,
  };
  const perturbationChecks = perturbations.map((item) => ({
    id: item.id,
    countRatio:
      item.comparison.countRatio >= gates.perturbationCountRatio[0]
      && item.comparison.countRatio <= gates.perturbationCountRatio[1],
    directionAgreement:
      item.comparison.directionAgreement
      >= gates.perturbationDirectionAgreement,
    jaccard:
      item.comparison.jaccard >= gates.minimumPerturbationJaccard,
  }));
  const blockers = [
    ...Object.entries(distributionChecks)
      .filter(([, passed]) => !passed)
      .map(([name]) => name),
    ...perturbationChecks.flatMap((item) => (
      Object.entries(item)
        .filter(([name, passed]) => name !== 'id' && !passed)
        .map(([name]) => `${item.id}:${name}`)
    )),
  ];
  return {
    status: blockers.length
      ? 'STOP_SIGNAL_INSTABILITY'
      : 'PASS_SIGNAL_FUNNEL',
    distributionChecks,
    perturbationChecks,
    blockers,
  };
}

function runPhaseB(rows) {
  const baseline = buildSignalFunnel(rows);
  const perturbations = PERTURBATIONS.map((perturbation) => {
    const overrides = { ...perturbation };
    delete overrides.id;
    const funnel = buildSignalFunnel(rows, overrides);
    return {
      id: perturbation.id,
      changed: overrides,
      summary: funnel.summary,
      comparison: compareEventSets(baseline.events, funnel.events),
    };
  });
  const gate = evaluatePhaseBGate(baseline, perturbations);
  const evidence = {
    status: gate.status,
    baseline: {
      parameters: baseline.parameters,
      summary: baseline.summary,
      events: baseline.events,
    },
    perturbations,
    gate,
  };
  assertNoOutcomeFields(evidence);
  return { evidence, internals: baseline };
}

function resolveSpreadPrice(row) {
  if (Number.isFinite(row.spreadPrice) && row.spreadPrice >= 0) {
    return row.spreadPrice;
  }
  if (Number.isFinite(row.spread) && row.spread >= 0) {
    return row.spread * 0.00001;
  }
  return null;
}

function resolveTradePath({
  rows,
  structure,
  event,
  atr,
  candidate,
  cost,
  windowToExclusive,
}) {
  const entryIndex = event.candidateIndex;
  const entryRow = rows[entryIndex];
  if (!entryRow || entryRow.epoch >= windowToExclusive) return null;
  if (!Number.isFinite(atr) || atr <= 0) return null;
  const stopDistance = candidate.stopATR * atr;
  if (!(stopDistance > 0)) return null;
  const directionSign = event.direction === 'LONG' ? 1 : -1;
  const entryPrice = entryRow.open;
  const stopPrice = entryPrice - (directionSign * stopDistance);
  const targetPrice =
    entryPrice + (directionSign * stopDistance * candidate.targetR);
  const spreadPrice = resolveSpreadPrice(entryRow);
  if (!Number.isFinite(spreadPrice)) return null;
  const roundTripCost =
    (spreadPrice * cost.spreadMultiplier)
    + (2 * cost.slippagePerSidePrice);

  let exitRow = null;
  let exitPrice = null;
  let exitReason = null;
  for (let step = 0; step < candidate.maxHoldBars; step += 1) {
    const index = entryIndex + step;
    const row = rows[index];
    if (!row || row.epoch >= windowToExclusive) return null;
    if (index > entryIndex && !exactWindow(structure, index - 1, index)) {
      return null;
    }
    const stopHit = event.direction === 'LONG'
      ? row.low <= stopPrice
      : row.high >= stopPrice;
    const targetHit = event.direction === 'LONG'
      ? row.high >= targetPrice
      : row.low <= targetPrice;
    if (stopHit) {
      exitRow = row;
      exitPrice = stopPrice;
      exitReason = targetHit ? 'SL_FIRST_COLLISION' : 'SL';
      break;
    }
    if (targetHit) {
      exitRow = row;
      exitPrice = targetPrice;
      exitReason = 'TP';
      break;
    }
    if (step === candidate.maxHoldBars - 1) {
      exitRow = row;
      exitPrice = row.close;
      exitReason = 'TIME';
    }
  }
  if (!exitRow || !Number.isFinite(exitPrice)) return null;
  const grossR = (directionSign * (exitPrice - entryPrice)) / stopDistance;
  const netR = grossR - (roundTripCost / stopDistance);
  return {
    signalTime: event.signalTime,
    entryTime: entryRow.time,
    exitTime: exitRow.time,
    direction: event.direction,
    entryPrice: round(entryPrice, 8),
    exitPrice: round(exitPrice, 8),
    stopPrice: round(stopPrice, 8),
    targetPrice: round(targetPrice, 8),
    stopDistance: round(stopDistance, 8),
    spreadPrice: round(spreadPrice, 8),
    roundTripCost: round(roundTripCost, 8),
    grossR: round(grossR),
    netR: round(netR),
    exitReason,
  };
}

function profitFactor(values) {
  const gains = values.filter((value) => value > 0)
    .reduce((sum, value) => sum + value, 0);
  const losses = Math.abs(
    values.filter((value) => value < 0)
      .reduce((sum, value) => sum + value, 0),
  );
  if (losses === 0) return gains > 0 ? null : 0;
  return gains / losses;
}

function summarizeTrades(trades) {
  const values = trades.map((trade) => trade.netR);
  let equity = 0;
  let peak = 0;
  let maxDrawdownR = 0;
  const byMonth = {};
  const byHalfYear = {};
  trades.forEach((trade) => {
    equity += trade.netR;
    peak = Math.max(peak, equity);
    maxDrawdownR = Math.max(maxDrawdownR, peak - equity);
    const month = trade.entryTime.slice(0, 7);
    byMonth[month] = (byMonth[month] || 0) + trade.netR;
    const monthNumber = Number(month.slice(5, 7));
    const half = `${month.slice(0, 4)}-H${monthNumber <= 6 ? 1 : 2}`;
    byHalfYear[half] = (byHalfYear[half] || 0) + trade.netR;
  });
  return {
    trades: trades.length,
    netR: round(values.reduce((sum, value) => sum + value, 0)),
    averageR: round(
      values.reduce((sum, value) => sum + value, 0)
        / Math.max(1, values.length),
    ),
    profitFactor: round(profitFactor(values)),
    winRate: round(
      values.filter((value) => value > 0).length / Math.max(1, values.length),
    ),
    maximumDrawdownR: round(maxDrawdownR),
    byMonth: Object.fromEntries(
      Object.entries(byMonth).map(([key, value]) => [key, round(value)]),
    ),
    byHalfYear: Object.fromEntries(
      Object.entries(byHalfYear).map(([key, value]) => [key, round(value)]),
    ),
  };
}

function replayEvents({
  rows,
  events,
  features,
  structure,
  candidate,
  cost,
  window,
}) {
  const fromEpoch = toEpoch(window.from);
  const toEpochExclusive = toEpoch(window.toExclusive);
  const trades = events
    .filter((event) => {
      const entry = rows[event.candidateIndex];
      return entry
        && entry.epoch >= fromEpoch
        && entry.epoch < toEpochExclusive;
    })
    .map((event) => resolveTradePath({
      rows,
      structure,
      event,
      atr: features[event.signalIndex]?.atr,
      candidate,
      cost,
      windowToExclusive: toEpochExclusive,
    }))
    .filter(Boolean);
  return {
    summary: summarizeTrades(trades),
    trades,
  };
}

function deterministicDirection(event) {
  const value = sha256(
    Buffer.from(`${BASELINES[2].seed}|${event.candidateTime}`),
  );
  return Number.parseInt(value.slice(0, 8), 16) % 2 === 0 ? 'LONG' : 'SHORT';
}

function replaceDirections(events, policy) {
  return events.map((event) => ({
    ...event,
    direction: typeof policy === 'function' ? policy(event) : policy,
  }));
}

function buildEmaSlopeOnlyEvents(rows) {
  return buildSignalFunnel(
    rows,
    {},
    { ignoreChannel: true, cooldownBars: BASE_PARAMETERS.cooldownExactBars },
  );
}

function replayBundle({
  rows,
  events,
  features,
  structure,
  candidate,
  window,
}) {
  return {
    baselineCost: replayEvents({
      rows,
      events,
      features,
      structure,
      candidate,
      cost: {
        spreadMultiplier: 1,
        slippagePerSidePrice:
          FROZEN_CONTRACT.phaseC.baselineCost.slippagePerSidePrice,
      },
      window,
    }),
    stressCost: replayEvents({
      rows,
      events,
      features,
      structure,
      candidate,
      cost: {
        spreadMultiplier:
          FROZEN_CONTRACT.phaseC.stressCost.spreadMultiplier,
        slippagePerSidePrice:
          FROZEN_CONTRACT.phaseC.stressCost.slippagePerSidePrice,
      },
      window,
    }),
  };
}

function evaluateCandidateAcceptance(design, validation) {
  const gates = FROZEN_CONTRACT.phaseC.acceptance;
  const designSummary = design.baselineCost.summary;
  const validationSummary = validation.baselineCost.summary;
  const stressSummary = validation.stressCost.summary;
  const positiveHalfYears = Object.values(validationSummary.byHalfYear)
    .filter((value) => value > 0).length;
  const checks = {
    minimumValidationTrades:
      validationSummary.trades >= gates.minimumValidationTrades,
    minimumValidationProfitFactor:
      Number.isFinite(validationSummary.profitFactor)
      && validationSummary.profitFactor >= gates.minimumValidationProfitFactor,
    minimumValidationNetR:
      validationSummary.netR > gates.minimumValidationNetRExclusive,
    maximumValidationDrawdownR:
      validationSummary.maximumDrawdownR <= gates.maximumValidationDrawdownR,
    minimumPositiveHalfYears:
      positiveHalfYears >= gates.minimumPositiveHalfYears,
    fullValidationYearNetR:
      validationSummary.netR > gates.fullValidationYearNetRExclusive,
    minimumStressProfitFactor:
      Number.isFinite(stressSummary.profitFactor)
      && stressSummary.profitFactor >= gates.minimumStressProfitFactor,
    minimumStressNetR:
      stressSummary.netR >= gates.minimumStressNetR,
    designValidationNetDirectionConsistent:
      Math.sign(designSummary.netR) !== 0
      && Math.sign(designSummary.netR) === Math.sign(validationSummary.netR),
  };
  return {
    passed: Object.values(checks).every(Boolean),
    checks,
    positiveHalfYears,
  };
}

function runPhaseC(rows, phaseBInternals) {
  const windows = FROZEN_CONTRACT.phaseC.windows;
  const candidates = REPLAY_CANDIDATES.map((candidate) => {
    const design = replayBundle({
      rows,
      events: phaseBInternals.events,
      features: phaseBInternals.features,
      structure: phaseBInternals.structure,
      candidate,
      window: windows.design,
    });
    const validation = replayBundle({
      rows,
      events: phaseBInternals.events,
      features: phaseBInternals.features,
      structure: phaseBInternals.structure,
      candidate,
      window: windows.validation,
    });
    return {
      candidate,
      design,
      validation,
      acceptance: evaluateCandidateAcceptance(design, validation),
    };
  });

  const referenceCandidate = REPLAY_CANDIDATES[0];
  const noTrend = buildSignalFunnel(rows, {}, { ignoreTrend: true });
  const emaOnly = buildEmaSlopeOnlyEvents(rows);
  const baselineDefinitions = [
    {
      id: 'FIXED_LONG',
      events: replaceDirections(phaseBInternals.events, 'LONG'),
      features: phaseBInternals.features,
      structure: phaseBInternals.structure,
    },
    {
      id: 'FIXED_SHORT',
      events: replaceDirections(phaseBInternals.events, 'SHORT'),
      features: phaseBInternals.features,
      structure: phaseBInternals.structure,
    },
    {
      id: 'SEEDED_RANDOM_DIRECTION',
      events: replaceDirections(
        phaseBInternals.events,
        deterministicDirection,
      ),
      features: phaseBInternals.features,
      structure: phaseBInternals.structure,
    },
    {
      id: 'DONCHIAN_WITHOUT_TREND',
      events: noTrend.events,
      features: noTrend.features,
      structure: noTrend.structure,
    },
    {
      id: 'EMA_SLOPE_ONLY',
      events: emaOnly.events,
      features: emaOnly.features,
      structure: emaOnly.structure,
    },
  ];
  const baselines = baselineDefinitions.map((baseline) => ({
    id: baseline.id,
    eventCount: baseline.events.length,
    design: replayBundle({
      rows,
      events: baseline.events,
      features: baseline.features,
      structure: baseline.structure,
      candidate: referenceCandidate,
      window: windows.design,
    }),
    validation: replayBundle({
      rows,
      events: baseline.events,
      features: baseline.features,
      structure: baseline.structure,
      candidate: referenceCandidate,
      window: windows.validation,
    }),
  }));

  return {
    status: 'EXPLORATORY_UNTRUSTED',
    candidateCount: candidates.length,
    baselineCount: baselines.length,
    candidates,
    baselines,
    selection: 'NONE_ALL_OUTPUT',
    evidenceMeaning:
      'selection-overlapping exploratory replay; no edge or trading claim',
  };
}

function writeOnceReport(outputPath, report) {
  if (fs.existsSync(outputPath)) {
    throw new Error(`Write-once report already exists: ${outputPath}`);
  }
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const buffer = Buffer.from(`${JSON.stringify(report, null, 2)}\n`);
  fs.writeFileSync(outputPath, buffer, { flag: 'wx' });
  return {
    outputPath,
    sha256: sha256(buffer),
  };
}

async function runResearch({
  cacheRoot = CACHE_ROOT,
  loadInput = loadFrozenInput,
} = {}) {
  const input = await loadInput({ cacheRoot });
  const phaseAResult = runPhaseA(input);
  let phaseBResult = {
    evidence: {
      status: 'NOT_RUN_DATA_CONTRACT_FAILED',
      reason: phaseAResult.evidence.status,
    },
    internals: null,
  };
  if (phaseAResult.evidence.status === 'PASS_DATA_CONTRACT') {
    phaseBResult = runPhaseB(phaseAResult.internals.rows);
  }
  let phaseC = {
    status: 'NOT_RUN',
    reason: phaseBResult.evidence.status,
    evidenceMeaning: 'no outcome path opened',
  };
  if (phaseBResult.evidence.status === 'PASS_SIGNAL_FUNNEL') {
    phaseC = runPhaseC(
      phaseAResult.internals.rows,
      phaseBResult.internals,
    );
  }

  const seriesHash = sha256(
    Buffer.from(JSON.stringify(phaseAResult.internals.rows)),
  );
  const chunkHash = sha256(
    Buffer.from(JSON.stringify(input.openedChunks)),
  );
  const combinedInputHash = sha256(
    Buffer.from([
      input.manifestSha256,
      chunkHash,
      seriesHash,
      FROZEN_CONTRACT_SHA256,
    ].join('|')),
  );
  const finalStatus = phaseC.status === 'EXPLORATORY_UNTRUSTED'
    ? 'EXPLORATORY_UNTRUSTED'
    : phaseBResult.evidence.status === 'NOT_RUN_DATA_CONTRACT_FAILED'
      ? phaseAResult.evidence.status
      : phaseBResult.evidence.status;
  const report = {
    schemaVersion: 1,
    researchId: RESEARCH_ID,
    generatedAt: new Date().toISOString(),
    finalStatus,
    permissions: FROZEN_CONTRACT.permissions,
    outcomeAudit: {
      phaseAOutcomeFieldsRead: false,
      phaseBOutcomeFieldsRead: false,
      sealedBoundaryRead: false,
      phaseCOpened:
        phaseC.status === 'EXPLORATORY_UNTRUSTED',
      phaseCEvidenceLabel:
        phaseC.status === 'EXPLORATORY_UNTRUSTED'
          ? 'EXPLORATORY_UNTRUSTED'
          : 'NOT_OPENED',
    },
    frozenContract: {
      sha256: FROZEN_CONTRACT_SHA256,
      value: FROZEN_CONTRACT,
    },
    dataIdentity: {
      manifestPath: input.manifestPath,
      manifestSha256: input.manifestSha256,
      openedChunks: input.openedChunks,
      openedChunkSetSha256: chunkHash,
      seriesSha256: seriesHash,
      combinedInputHash,
    },
    implementationIdentity: {
      scriptPath: __filename,
      scriptSha256: hashFileIfExists(__filename),
      testPath: TEST_PATH,
      testSha256: hashFileIfExists(TEST_PATH),
    },
    phaseA: phaseAResult.evidence,
    phaseB: phaseBResult.evidence,
    phaseC,
  };
  assertNoOutcomeFields(report.phaseA);
  assertNoOutcomeFields(report.phaseB);
  return report;
}

function parseCli(argv = process.argv.slice(2)) {
  const options = { outputPath: DEFAULT_OUTPUT_PATH };
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--output') {
      options.outputPath = path.resolve(argv[index + 1]);
      index += 1;
    }
  }
  return options;
}

async function main() {
  const options = parseCli();
  const report = await runResearch();
  const written = writeOnceReport(options.outputPath, report);
  process.stdout.write(`${JSON.stringify({
    researchId: report.researchId,
    finalStatus: report.finalStatus,
    phaseA: report.phaseA.status,
    phaseB: report.phaseB.status,
    phaseC: report.phaseC.status,
    outputPath: written.outputPath,
    outputSha256: written.sha256,
    combinedInputHash: report.dataIdentity.combinedInputHash,
  }, null, 2)}\n`);
}

if (require.main === module) {
  main().catch((error) => {
    process.stderr.write(`${error.stack || error.message}\n`);
    process.exitCode = 1;
  });
}

module.exports = {
  BASELINES,
  BAR_MS,
  BASE_PARAMETERS,
  CACHE_ROOT,
  DATA_FROM,
  DEFAULT_OUTPUT_PATH,
  DESIGN_TO,
  FROZEN_CONTRACT,
  FROZEN_CONTRACT_SHA256,
  PERTURBATIONS,
  PRE_HOLDOUT_TO,
  REPLAY_CANDIDATES,
  RESEARCH_ID,
  SEALED_FROM,
  SYMBOL,
  TEST_PATH,
  TIMEFRAME,
  assertNoOutcomeFields,
  auditRows,
  buildFeatureRows,
  buildSignalFunnel,
  compareEventSets,
  cooldownAllows,
  deterministicDirection,
  evaluateCandidateAcceptance,
  evaluatePhaseBGate,
  evaluateSignalAtIndex,
  exactWindow,
  loadFrozenInput,
  normalizeCandle,
  replayBundle,
  replayEvents,
  resolveTradePath,
  runPhaseA,
  runPhaseB,
  runPhaseC,
  runResearch,
  summarizeEvents,
  summarizeTrades,
  writeOnceReport,
};
