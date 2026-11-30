'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const historicalCandleStore = require('../src/services/historicalCandleStore');

const RESEARCH_ID =
  'EURUSD_H1_VOLATILITY_COMPRESSION_BREAKOUT_CONTINUATION_EXPLORATORY_20260727';
const SYMBOL = 'EURUSD';
const TIMEFRAME = '1h';
const HOUR_MS = 60 * 60 * 1000;
const EURUSD_POINT_SIZE = 0.00001;
const DATA_FROM = '2022-09-01T00:00:00.000Z';
const PRE_HOLDOUT_TO = '2026-01-01T00:00:00.000Z';
const SEALED_HOLDOUT_FROM = PRE_HOLDOUT_TO;
const DESIGN_WINDOW = Object.freeze({
  from: DATA_FROM,
  to: '2025-01-01T00:00:00.000Z',
});
const VALIDATION_WINDOW = Object.freeze({
  from: DESIGN_WINDOW.to,
  to: PRE_HOLDOUT_TO,
});
const FINAL_SIX_VALIDATION_MONTHS = Object.freeze([
  '2025-07',
  '2025-08',
  '2025-09',
  '2025-10',
  '2025-11',
  '2025-12',
]);
const CACHE_STORE_DIR = path.resolve(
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
  'eurusd-h1-volatility-compression-breakout-continuation-exploratory-20260727.json',
);
const TEST_PATH = path.resolve(
  __dirname,
  '..',
  'tests',
  'explore-eurusd-h1-volatility-compression-breakout-continuation.test.js',
);

const PHASE_A_GATES = Object.freeze({
  minimumRows: 25000,
  minimumDistinctMonths: 36,
  minimumCoverageRate: 0.985,
  minimumExactTransitionRate: 0.985,
  minimumSpreadUsableRate: 0.985,
  minimumAtrUsableRate: 0.985,
  atrPeriod: 14,
  exactH1Only: true,
});

const BASE_SIGNAL_PARAMETERS = Object.freeze({
  atrPeriod: 14,
  compressionBars: 6,
  historyBars: 1440,
  compressionQuantile: 0.25,
  minimumBodyRangeRatio: 0.65,
  minimumReleaseTrueRangeAtr: 1.0,
  cooldownBars: 12,
});

const SIGNAL_GATES = Object.freeze({
  minimumIndependentEvents: 180,
  minimumEventsPerDirection: 70,
  minimumEventMonths: 24,
  maximumSingleMonthShare: 0.10,
  maximumTopThreeMonthShare: 0.25,
  minimumPerturbationCountRatio: 0.70,
  maximumPerturbationCountRatio: 1.30,
  requiredSameDateDirectionAgreement: 1.0,
  minimumPerturbationJaccard: 0.55,
});

const PERTURBATIONS = Object.freeze([
  Object.freeze({
    id: 'compression_bars_5',
    changedField: 'compressionBars',
    parameters: Object.freeze({ ...BASE_SIGNAL_PARAMETERS, compressionBars: 5 }),
  }),
  Object.freeze({
    id: 'compression_bars_8',
    changedField: 'compressionBars',
    parameters: Object.freeze({ ...BASE_SIGNAL_PARAMETERS, compressionBars: 8 }),
  }),
  Object.freeze({
    id: 'compression_quantile_0_20',
    changedField: 'compressionQuantile',
    parameters: Object.freeze({ ...BASE_SIGNAL_PARAMETERS, compressionQuantile: 0.20 }),
  }),
  Object.freeze({
    id: 'compression_quantile_0_30',
    changedField: 'compressionQuantile',
    parameters: Object.freeze({ ...BASE_SIGNAL_PARAMETERS, compressionQuantile: 0.30 }),
  }),
  Object.freeze({
    id: 'body_range_0_60',
    changedField: 'minimumBodyRangeRatio',
    parameters: Object.freeze({ ...BASE_SIGNAL_PARAMETERS, minimumBodyRangeRatio: 0.60 }),
  }),
  Object.freeze({
    id: 'body_range_0_70',
    changedField: 'minimumBodyRangeRatio',
    parameters: Object.freeze({ ...BASE_SIGNAL_PARAMETERS, minimumBodyRangeRatio: 0.70 }),
  }),
  Object.freeze({
    id: 'release_tr_atr_0_90',
    changedField: 'minimumReleaseTrueRangeAtr',
    parameters: Object.freeze({
      ...BASE_SIGNAL_PARAMETERS,
      minimumReleaseTrueRangeAtr: 0.90,
    }),
  }),
  Object.freeze({
    id: 'release_tr_atr_1_10',
    changedField: 'minimumReleaseTrueRangeAtr',
    parameters: Object.freeze({
      ...BASE_SIGNAL_PARAMETERS,
      minimumReleaseTrueRangeAtr: 1.10,
    }),
  }),
]);

const TRAINING_REPLAY_CANDIDATES = Object.freeze(
  [1.0, 1.2].flatMap((stopATR) => (
    [1.0, 1.5].flatMap((targetR) => (
      [8, 16].map((maxHoldH) => Object.freeze({
        id: `stop_${stopATR.toFixed(1)}_target_${targetR.toFixed(1)}_hold_${maxHoldH}`,
        stopATR,
        targetR,
        maxHoldH,
      }))
    ))
  )),
);

const REFERENCE_REPLAY_PARAMETERS = Object.freeze({
  stopATR: 1.2,
  targetR: 1.0,
  maxHoldH: 8,
});

const COST_SCENARIOS = Object.freeze({
  baseline: Object.freeze({
    id: 'BASELINE_ACTUAL_SPREAD_SLIPPAGE_0_00002_PER_SIDE',
    spreadMultiplier: 1.0,
    slippagePerSidePrice: 0.00002,
  }),
  stress: Object.freeze({
    id: 'STRESS_1_5X_ACTUAL_SPREAD_SLIPPAGE_0_00004_PER_SIDE',
    spreadMultiplier: 1.5,
    slippagePerSidePrice: 0.00004,
  }),
});

const EXPLORATORY_ACCEPTANCE = Object.freeze({
  evidenceLabel: 'EXPLORATORY_UNTRUSTED',
  minimumValidationTrades: 40,
  minimumValidationProfitFactor: 1.15,
  minimumValidationNetRExclusive: 0,
  maximumValidationDrawdownR: 12,
  evaluatedValidationMonths: FINAL_SIX_VALIDATION_MONTHS,
  minimumNonNegativeValidationMonths: 4,
  minimumStressProfitFactor: 1.0,
  minimumStressNetR: 0,
  requireDesignValidationSameNetDirection: true,
  promotionMeaning: 'none; passing permits no Paper/Live or edge claim',
});

const BASELINES = Object.freeze([
  Object.freeze({
    id: 'FIXED_LONG_ON_BASE_EVENTS',
    eventSource: 'base_signal_events',
    directionPolicy: 'LONG',
  }),
  Object.freeze({
    id: 'FIXED_SHORT_ON_BASE_EVENTS',
    eventSource: 'base_signal_events',
    directionPolicy: 'SHORT',
  }),
  Object.freeze({
    id: 'FIXED_SEED_RANDOM_DIRECTION_ON_BASE_EVENTS',
    eventSource: 'base_signal_events',
    directionPolicy: 'SEEDED_RANDOM',
    seed: 'EURUSD_H1_COMPRESSION_20260727_DIRECTION_SEED',
  }),
  Object.freeze({
    id: 'NO_COMPRESSION_SIMPLE_SIX_BAR_BREAKOUT',
    eventSource: 'independently_rebuilt',
    directionPolicy: 'BREAKOUT',
  }),
  Object.freeze({
    id: 'SIMPLE_ONE_BAR_MOMENTUM',
    eventSource: 'independently_rebuilt',
    directionPolicy: 'CANDLE_BODY',
  }),
]);

const FROZEN_CONTRACT = Object.freeze({
  identity: RESEARCH_ID,
  symbol: SYMBOL,
  timeframe: TIMEFRAME,
  halfOpenInput: Object.freeze({ from: DATA_FROM, to: PRE_HOLDOUT_TO }),
  sealedHoldoutFrom: SEALED_HOLDOUT_FROM,
  sessionInvariant: true,
  timezoneHypotheses: Object.freeze([]),
  forwardFill: false,
  nearestNeighbor: false,
  phaseA: PHASE_A_GATES,
  phaseB: Object.freeze({
    parameters: BASE_SIGNAL_PARAMETERS,
    gates: SIGNAL_GATES,
    perturbations: PERTURBATIONS,
    candidateEntrySemantics: 'next_exact_h1_timestamp_only; no candidate prices read',
  }),
  phaseC: Object.freeze({
    evidenceLabel: 'EXPLORATORY_UNTRUSTED',
    designWindow: DESIGN_WINDOW,
    validationWindow: VALIDATION_WINDOW,
    finalHoldoutClaimed: false,
    entryFill: 'next_h1_open',
    sameBarBarrierPolicy: 'SL_FIRST_PESSIMISTIC',
    candidates: TRAINING_REPLAY_CANDIDATES,
    referenceReplayParameters: REFERENCE_REPLAY_PARAMETERS,
    costScenarios: COST_SCENARIOS,
    baselines: BASELINES,
    acceptance: EXPLORATORY_ACCEPTANCE,
  }),
});

const BANNED_OUTCOME_PARTS = Object.freeze([
  'pnl',
  'profit',
  'return',
  'winrate',
  'expectancy',
  'sharpe',
  'sortino',
  'calmar',
  'drawdown',
  'equitycurve',
  'future',
  'forward',
  'nextbarclose',
  'nextcandleclose',
  'mfe',
  'mae',
  'exitprice',
  'reward',
  'targethit',
  'stophit',
  'hitrate',
  'outcome',
  'netr',
]);
const BANNED_OUTCOME_EXACT = new Set(['pf', 'pl', 'roi']);

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function hashFileIfExists(filePath) {
  return filePath && fs.existsSync(filePath) ? sha256(fs.readFileSync(filePath)) : null;
}

function round(value, digits = 6) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? Number(numeric.toFixed(digits)) : null;
}

function toEpoch(value) {
  const epoch = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isFinite(epoch) ? epoch : null;
}

function normalizeFieldName(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function isForbiddenOutcomeField(field) {
  const normalized = normalizeFieldName(field);
  if (!normalized) return false;
  if (BANNED_OUTCOME_EXACT.has(normalized)) return true;
  return BANNED_OUTCOME_PARTS.some((part) => normalized.includes(part));
}

function assertNoOutcomeFields(value, location = 'root') {
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertNoOutcomeFields(item, `${location}[${index}]`));
    return true;
  }
  if (!value || typeof value !== 'object') return true;
  for (const [key, child] of Object.entries(value)) {
    if (isForbiddenOutcomeField(key)) {
      const error = new Error(`Forbidden outcome field at ${location}.${key}`);
      error.code = 'FORBIDDEN_OUTCOME_FIELD';
      throw error;
    }
    assertNoOutcomeFields(child, `${location}.${key}`);
  }
  return true;
}

function projectInputCandle(candle = {}) {
  return {
    time: String(candle.time || ''),
    open: Number(candle.open),
    high: Number(candle.high),
    low: Number(candle.low),
    close: Number(candle.close),
    spread: candle.spread == null ? null : Number(candle.spread),
    spreadPrice: candle.spreadPrice == null ? null : Number(candle.spreadPrice),
  };
}

function resolveActualSpreadPrice(candle = {}) {
  const spreadPrice = Number(candle.spreadPrice);
  if (Number.isFinite(spreadPrice) && spreadPrice >= 0) return spreadPrice;
  const spreadPoints = Number(candle.spread);
  if (Number.isFinite(spreadPoints) && spreadPoints >= 0) {
    return spreadPoints * EURUSD_POINT_SIZE;
  }
  return null;
}

function assertRowsInsideHalfOpenRange(rows, from = DATA_FROM, to = PRE_HOLDOUT_TO) {
  const fromEpoch = toEpoch(from);
  const toEpochExclusive = toEpoch(to);
  for (const row of rows) {
    const epoch = toEpoch(row.time);
    if (!Number.isFinite(epoch) || epoch < fromEpoch || epoch >= toEpochExclusive) {
      const error = new Error(`Candle ${row.time} is outside frozen half-open range`);
      error.code = 'SEALED_BOUNDARY_VIOLATION';
      throw error;
    }
  }
  return true;
}

function trueRange(rows, index) {
  const row = rows[index];
  if (!row) return null;
  const high = Number(row.high);
  const low = Number(row.low);
  if (![high, low].every(Number.isFinite)) return null;
  if (index === 0) return high - low;
  const previousClose = Number(rows[index - 1]?.close);
  if (!Number.isFinite(previousClose)) return null;
  return Math.max(
    high - low,
    Math.abs(high - previousClose),
    Math.abs(low - previousClose),
  );
}

function buildCausalIndicators(rows, atrPeriod = BASE_SIGNAL_PARAMETERS.atrPeriod) {
  const trueRanges = rows.map((row, index) => trueRange(rows, index));
  const atrBefore = Array(rows.length).fill(null);
  const normalizedTrueRange = Array(rows.length).fill(null);
  for (let index = atrPeriod; index < rows.length; index += 1) {
    const history = trueRanges.slice(index - atrPeriod, index);
    if (history.length !== atrPeriod || !history.every(Number.isFinite)) continue;
    const atr = history.reduce((sum, value) => sum + value, 0) / atrPeriod;
    if (!(atr > 0)) continue;
    atrBefore[index] = atr;
    if (Number.isFinite(trueRanges[index])) {
      normalizedTrueRange[index] = trueRanges[index] / atr;
    }
  }
  return { trueRanges, atrBefore, normalizedTrueRange };
}

function auditRows(rows, coverage = null) {
  let invalidTimeCount = 0;
  let duplicateCount = 0;
  let outOfOrderCount = 0;
  let offGridCount = 0;
  let invalidGeometryCount = 0;
  let missingOhlcCount = 0;
  let spreadUsableCount = 0;
  let exactTransitionCount = 0;
  let gapCount = 0;
  let previousEpoch = null;
  const seen = new Set();
  const months = new Set();

  for (const row of rows) {
    const epoch = toEpoch(row.time);
    if (!Number.isFinite(epoch)) {
      invalidTimeCount += 1;
    } else {
      months.add(row.time.slice(0, 7));
      if (epoch % HOUR_MS !== 0) offGridCount += 1;
      if (seen.has(epoch)) duplicateCount += 1;
      seen.add(epoch);
      if (previousEpoch != null) {
        if (epoch <= previousEpoch) outOfOrderCount += 1;
        if (epoch - previousEpoch === HOUR_MS) exactTransitionCount += 1;
        else if (epoch > previousEpoch) gapCount += 1;
      }
      previousEpoch = epoch;
    }

    const values = ['open', 'high', 'low', 'close'].map((key) => Number(row[key]));
    if (!values.every(Number.isFinite)) {
      missingOhlcCount += 1;
    } else if (
      Number(row.high) < Math.max(Number(row.open), Number(row.close))
      || Number(row.low) > Math.min(Number(row.open), Number(row.close))
      || Number(row.high) < Number(row.low)
      || Number(row.low) <= 0
    ) {
      invalidGeometryCount += 1;
    }
    if (Number.isFinite(resolveActualSpreadPrice(row))) spreadUsableCount += 1;
  }

  const indicators = buildCausalIndicators(rows, PHASE_A_GATES.atrPeriod);
  const atrEligibleCount = Math.max(0, rows.length - PHASE_A_GATES.atrPeriod);
  const atrUsableCount = indicators.atrBefore.filter(Number.isFinite).length;
  const transitionCount = Math.max(0, rows.length - 1);
  const exactTransitionRate = transitionCount
    ? exactTransitionCount / transitionCount
    : 0;
  const spreadUsableRate = rows.length ? spreadUsableCount / rows.length : 0;
  const atrUsableRate = atrEligibleCount ? atrUsableCount / atrEligibleCount : 0;

  const fromEpoch = toEpoch(DATA_FROM);
  const toEpochExclusive = toEpoch(PRE_HOLDOUT_TO);
  const requestedDuration = toEpochExclusive - fromEpoch;
  const missingDuration = Array.isArray(coverage?.missingRanges)
    ? coverage.missingRanges.reduce((sum, range) => {
      const start = Math.max(fromEpoch, toEpoch(range?.from) || fromEpoch);
      const end = Math.min(toEpochExclusive, toEpoch(range?.to) || toEpochExclusive);
      return sum + Math.max(0, end - start);
    }, 0)
    : requestedDuration;
  const manifestCoverageRate = requestedDuration > 0
    ? Math.max(0, Math.min(1, 1 - (missingDuration / requestedDuration)))
    : 0;

  return {
    count: rows.length,
    first: rows.length ? rows[0].time : null,
    last: rows.length ? rows[rows.length - 1].time : null,
    distinctMonths: months.size,
    invalidTimeCount,
    duplicateCount,
    outOfOrderCount,
    offGridCount,
    gapCount,
    exactTransitionCount,
    exactTransitionRate: round(exactTransitionRate),
    missingOhlcCount,
    invalidGeometryCount,
    spreadUsableCount,
    spreadUsableRate: round(spreadUsableRate),
    atrEligibleCount,
    atrUsableCount,
    atrUsableRate: round(atrUsableRate),
    manifestCoverageRate: round(manifestCoverageRate),
    manifestCoverageComplete: coverage?.complete === true,
    missingRangeCount: Array.isArray(coverage?.missingRanges)
      ? coverage.missingRanges.length
      : null,
    failedRangeCount: Array.isArray(coverage?.failedRanges)
      ? coverage.failedRanges.length
      : null,
  };
}

function evaluatePhaseA(audit, gates = PHASE_A_GATES) {
  const checks = {
    exactH1Structure: audit.invalidTimeCount === 0
      && audit.duplicateCount === 0
      && audit.outOfOrderCount === 0
      && audit.offGridCount === 0,
    ohlcAvailable: audit.missingOhlcCount === 0 && audit.invalidGeometryCount === 0,
    spreadAvailable: audit.spreadUsableRate >= gates.minimumSpreadUsableRate,
    atrAvailable: audit.atrUsableRate >= gates.minimumAtrUsableRate,
    minimumRows: audit.count >= gates.minimumRows,
    minimumMonths: audit.distinctMonths >= gates.minimumDistinctMonths,
    exactContinuityCoverage:
      audit.exactTransitionRate >= gates.minimumExactTransitionRate,
    manifestCoverage: audit.manifestCoverageRate >= gates.minimumCoverageRate,
  };
  const blockers = Object.entries(checks)
    .filter(([, passed]) => !passed)
    .map(([key]) => key);
  return {
    status: blockers.length ? 'STOP_DATA_CONTRACT' : 'PASS_DATA_CONTRACT',
    checks,
    blockers,
    metrics: {
      rows: audit.count,
      distinctMonths: audit.distinctMonths,
      exactTransitionRate: audit.exactTransitionRate,
      manifestCoverageRate: audit.manifestCoverageRate,
      spreadUsableRate: audit.spreadUsableRate,
      atrUsableRate: audit.atrUsableRate,
    },
  };
}

function exactSequence(rows, startIndex, endIndexInclusive) {
  if (startIndex < 0 || endIndexInclusive >= rows.length || startIndex > endIndexInclusive) {
    return false;
  }
  for (let index = startIndex + 1; index <= endIndexInclusive; index += 1) {
    if (toEpoch(rows[index].time) - toEpoch(rows[index - 1].time) !== HOUR_MS) {
      return false;
    }
  }
  return true;
}

function median(values = []) {
  const clean = values.filter(Number.isFinite).sort((left, right) => left - right);
  if (!clean.length) return null;
  const middle = Math.floor(clean.length / 2);
  return clean.length % 2
    ? clean[middle]
    : (clean[middle - 1] + clean[middle]) / 2;
}

function quantile(values = [], probability = 0.5) {
  const clean = values.filter(Number.isFinite).sort((left, right) => left - right);
  if (!clean.length) return null;
  const bounded = Math.max(0, Math.min(1, Number(probability)));
  const position = (clean.length - 1) * bounded;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  if (lower === upper) return clean[lower];
  const weight = position - lower;
  return clean[lower] + ((clean[upper] - clean[lower]) * weight);
}

function priorCompleteValues(values, endExclusive, requiredCount) {
  const result = [];
  for (let index = endExclusive - 1; index >= 0 && result.length < requiredCount; index -= 1) {
    if (Number.isFinite(values[index])) result.push(values[index]);
  }
  return result.length === requiredCount ? result.reverse() : [];
}

function increment(target, key) {
  target[key] = Number(target[key] || 0) + 1;
}

function buildCandidateAtIndex({
  rows,
  indicators,
  decisionIndex,
  parameters = BASE_SIGNAL_PARAMETERS,
}) {
  const compressionStart = decisionIndex - parameters.compressionBars;
  const candidateIndex = decisionIndex + 1;
  if (compressionStart < 0 || candidateIndex >= rows.length) {
    return { status: 'reject', reason: 'insufficient_rows' };
  }
  if (!exactSequence(rows, compressionStart, candidateIndex)) {
    return { status: 'reject', reason: 'non_exact_h1_window' };
  }

  const compressionValues = indicators.normalizedTrueRange.slice(
    compressionStart,
    decisionIndex,
  );
  if (
    compressionValues.length !== parameters.compressionBars
    || !compressionValues.every(Number.isFinite)
  ) {
    return { status: 'reject', reason: 'compression_atr_unavailable' };
  }
  const history = priorCompleteValues(
    indicators.normalizedTrueRange,
    compressionStart,
    parameters.historyBars,
  );
  if (history.length !== parameters.historyBars) {
    return { status: 'reject', reason: 'rolling_history_unavailable' };
  }
  const compressionMedian = median(compressionValues);
  const threshold = quantile(history, parameters.compressionQuantile);
  if (!(compressionMedian <= threshold)) {
    return { status: 'reject', reason: 'not_compressed' };
  }

  const compressionRows = rows.slice(compressionStart, decisionIndex);
  const priorHigh = Math.max(...compressionRows.map((row) => Number(row.high)));
  const priorLow = Math.min(...compressionRows.map((row) => Number(row.low)));
  const decision = rows[decisionIndex];
  const range = Number(decision.high) - Number(decision.low);
  const body = Math.abs(Number(decision.close) - Number(decision.open));
  const bodyRangeRatio = range > 0 ? body / range : 0;
  if (bodyRangeRatio < parameters.minimumBodyRangeRatio) {
    return { status: 'reject', reason: 'body_range_ratio' };
  }
  const releaseTrueRangeAtr = indicators.normalizedTrueRange[decisionIndex];
  if (
    !Number.isFinite(releaseTrueRangeAtr)
    || releaseTrueRangeAtr < parameters.minimumReleaseTrueRangeAtr
  ) {
    return { status: 'reject', reason: 'release_true_range_atr' };
  }

  let direction = null;
  if (Number(decision.close) > priorHigh) direction = 'LONG';
  else if (Number(decision.close) < priorLow) direction = 'SHORT';
  if (!direction) return { status: 'reject', reason: 'no_close_breakout' };

  const event = {
    decisionTime: decision.time,
    decisionIndex,
    candidateTime: rows[candidateIndex].time,
    candidateIndex,
    cacheLabelDate: rows[candidateIndex].time.slice(0, 10),
    cacheLabelMonth: rows[candidateIndex].time.slice(0, 7),
    direction,
    riskAtr: round(indicators.atrBefore[decisionIndex], 10),
    compressionMedianTrueRangeAtr: round(compressionMedian),
    compressionThreshold: round(threshold),
    bodyRangeRatio: round(bodyRangeRatio),
    releaseTrueRangeAtr: round(releaseTrueRangeAtr),
    candidatePriceRead: false,
  };
  assertNoOutcomeFields(event);
  return { status: 'candidate', event };
}

function cooldownAllows(lastAcceptedIndex, candidateIndex, cooldownBars) {
  return lastAcceptedIndex == null
    || candidateIndex - lastAcceptedIndex >= cooldownBars;
}

function summarizeEvents(events) {
  const directionCounts = { LONG: 0, SHORT: 0 };
  const monthCounts = {};
  for (const event of events) {
    increment(directionCounts, event.direction);
    increment(monthCounts, event.cacheLabelMonth);
  }
  const sortedMonthCounts = Object.values(monthCounts).sort((left, right) => right - left);
  const eventCount = events.length;
  return {
    eventCount,
    directionCounts,
    monthCounts,
    eventMonths: Object.keys(monthCounts).length,
    maximumSingleMonthShare: eventCount
      ? round((sortedMonthCounts[0] || 0) / eventCount)
      : 0,
    topThreeMonthShare: eventCount
      ? round(sortedMonthCounts.slice(0, 3).reduce((sum, value) => sum + value, 0) / eventCount)
      : 0,
  };
}

function buildSignalFunnel(rows, parameters = BASE_SIGNAL_PARAMETERS) {
  const indicators = buildCausalIndicators(rows, parameters.atrPeriod);
  const rejectionCounts = {};
  const events = [];
  let rawCandidatesBeforeCooldown = 0;
  let lastAcceptedIndex = null;
  for (let decisionIndex = 0; decisionIndex + 1 < rows.length; decisionIndex += 1) {
    const candidate = buildCandidateAtIndex({
      rows,
      indicators,
      decisionIndex,
      parameters,
    });
    if (candidate.status !== 'candidate') {
      increment(rejectionCounts, candidate.reason);
      continue;
    }
    rawCandidatesBeforeCooldown += 1;
    if (!cooldownAllows(
      lastAcceptedIndex,
      candidate.event.candidateIndex,
      parameters.cooldownBars,
    )) {
      increment(rejectionCounts, 'cooldown');
      continue;
    }
    events.push(candidate.event);
    lastAcceptedIndex = candidate.event.candidateIndex;
  }
  const funnel = {
    parameters,
    rowCount: rows.length,
    rawCandidatesBeforeCooldown,
    rejectionCounts,
    ...summarizeEvents(events),
    events,
  };
  assertNoOutcomeFields(funnel);
  return funnel;
}

function dateDirectionMap(events) {
  const map = new Map();
  for (const event of events) {
    if (!map.has(event.cacheLabelDate)) map.set(event.cacheLabelDate, new Set());
    map.get(event.cacheLabelDate).add(event.direction);
  }
  return map;
}

function eventIdentitySet(events) {
  return new Set(events.map((event) => `${event.cacheLabelDate}|${event.direction}`));
}

function compareEventSets(referenceEvents, candidateEvents) {
  const referenceIdentities = eventIdentitySet(referenceEvents);
  const candidateIdentities = eventIdentitySet(candidateEvents);
  const intersection = [...referenceIdentities]
    .filter((key) => candidateIdentities.has(key)).length;
  const union = new Set([...referenceIdentities, ...candidateIdentities]).size;
  const referenceDates = dateDirectionMap(referenceEvents);
  const candidateDates = dateDirectionMap(candidateEvents);
  const sharedDates = [...referenceDates.keys()].filter((date) => candidateDates.has(date));
  const sameDirectionDates = sharedDates.filter((date) => {
    const left = [...referenceDates.get(date)].sort().join(',');
    const right = [...candidateDates.get(date)].sort().join(',');
    return left === right;
  }).length;
  return {
    referenceCount: referenceEvents.length,
    candidateCount: candidateEvents.length,
    countRatio: referenceEvents.length
      ? round(candidateEvents.length / referenceEvents.length)
      : null,
    sharedDates: sharedDates.length,
    sameDateDirectionAgreement: sharedDates.length
      ? round(sameDirectionDates / sharedDates.length)
      : 0,
    identityIntersection: intersection,
    identityUnion: union,
    jaccard: union ? round(intersection / union) : 0,
  };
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
  const expectedIds = new Set(PERTURBATIONS.map((row) => row.id));
  const stabilityChecks = perturbationRows.map((row) => ({
    id: row.id,
    countRatio: Number.isFinite(row.comparison.countRatio)
      && row.comparison.countRatio >= gates.minimumPerturbationCountRatio
      && row.comparison.countRatio <= gates.maximumPerturbationCountRatio,
    sameDateDirectionAgreement:
      row.comparison.sameDateDirectionAgreement
      === gates.requiredSameDateDirectionAgreement,
    jaccard: row.comparison.jaccard >= gates.minimumPerturbationJaccard,
    passes: Number.isFinite(row.comparison.countRatio)
      && row.comparison.countRatio >= gates.minimumPerturbationCountRatio
      && row.comparison.countRatio <= gates.maximumPerturbationCountRatio
      && row.comparison.sameDateDirectionAgreement
        === gates.requiredSameDateDirectionAgreement
      && row.comparison.jaccard >= gates.minimumPerturbationJaccard,
  }));
  const perturbationSetExact = perturbationRows.length === PERTURBATIONS.length
    && perturbationRows.every((row) => expectedIds.has(row.id))
    && new Set(perturbationRows.map((row) => row.id)).size === PERTURBATIONS.length;
  const distributionPass = Object.values(distributionChecks).every(Boolean);
  const stabilityPass = perturbationSetExact
    && stabilityChecks.every((row) => row.passes);
  return {
    status: distributionPass && stabilityPass
      ? 'PERMIT_EXPLORATORY_UNTRUSTED_TRAINING_REPLAY'
      : 'STOP_SIGNAL_INSTABILITY',
    distributionChecks,
    stabilityChecks,
    perturbationSetExact,
    distributionPass,
    stabilityPass,
  };
}

function runSignalFunnel(rows) {
  const baseline = buildSignalFunnel(rows, BASE_SIGNAL_PARAMETERS);
  const perturbationRows = PERTURBATIONS.map((perturbation) => {
    const rebuilt = buildSignalFunnel(rows, perturbation.parameters);
    return {
      id: perturbation.id,
      changedField: perturbation.changedField,
      parameters: perturbation.parameters,
      summary: {
        eventCount: rebuilt.eventCount,
        directionCounts: rebuilt.directionCounts,
        monthCounts: rebuilt.monthCounts,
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

function buildNoCompressionBreakoutEvents(rows) {
  const indicators = buildCausalIndicators(rows, BASE_SIGNAL_PARAMETERS.atrPeriod);
  const events = [];
  let lastAcceptedIndex = null;
  const startIndex = BASE_SIGNAL_PARAMETERS.historyBars
    + BASE_SIGNAL_PARAMETERS.compressionBars;
  for (let decisionIndex = startIndex; decisionIndex + 1 < rows.length; decisionIndex += 1) {
    const start = decisionIndex - BASE_SIGNAL_PARAMETERS.compressionBars;
    const candidateIndex = decisionIndex + 1;
    if (!exactSequence(rows, start, candidateIndex)) continue;
    const prior = rows.slice(start, decisionIndex);
    const priorHigh = Math.max(...prior.map((row) => Number(row.high)));
    const priorLow = Math.min(...prior.map((row) => Number(row.low)));
    const decision = rows[decisionIndex];
    const range = Number(decision.high) - Number(decision.low);
    const bodyRatio = range > 0
      ? Math.abs(Number(decision.close) - Number(decision.open)) / range
      : 0;
    if (bodyRatio < BASE_SIGNAL_PARAMETERS.minimumBodyRangeRatio) continue;
    const normalized = indicators.normalizedTrueRange[decisionIndex];
    if (!(normalized >= BASE_SIGNAL_PARAMETERS.minimumReleaseTrueRangeAtr)) continue;
    let direction = null;
    if (Number(decision.close) > priorHigh) direction = 'LONG';
    else if (Number(decision.close) < priorLow) direction = 'SHORT';
    if (!direction) continue;
    if (!cooldownAllows(
      lastAcceptedIndex,
      candidateIndex,
      BASE_SIGNAL_PARAMETERS.cooldownBars,
    )) continue;
    events.push({
      decisionTime: decision.time,
      decisionIndex,
      candidateTime: rows[candidateIndex].time,
      candidateIndex,
      cacheLabelDate: rows[candidateIndex].time.slice(0, 10),
      cacheLabelMonth: rows[candidateIndex].time.slice(0, 7),
      direction,
      riskAtr: round(indicators.atrBefore[decisionIndex], 10),
      candidatePriceRead: false,
    });
    lastAcceptedIndex = candidateIndex;
  }
  return events;
}

function buildSimpleMomentumEvents(rows) {
  const indicators = buildCausalIndicators(rows, BASE_SIGNAL_PARAMETERS.atrPeriod);
  const events = [];
  let lastAcceptedIndex = null;
  const startIndex = BASE_SIGNAL_PARAMETERS.historyBars
    + BASE_SIGNAL_PARAMETERS.compressionBars;
  for (let decisionIndex = startIndex; decisionIndex + 1 < rows.length; decisionIndex += 1) {
    const candidateIndex = decisionIndex + 1;
    if (!exactSequence(rows, decisionIndex, candidateIndex)) continue;
    const decision = rows[decisionIndex];
    const range = Number(decision.high) - Number(decision.low);
    const signedBody = Number(decision.close) - Number(decision.open);
    const bodyRatio = range > 0 ? Math.abs(signedBody) / range : 0;
    if (bodyRatio < BASE_SIGNAL_PARAMETERS.minimumBodyRangeRatio) continue;
    if (
      !(indicators.normalizedTrueRange[decisionIndex]
        >= BASE_SIGNAL_PARAMETERS.minimumReleaseTrueRangeAtr)
    ) continue;
    const direction = signedBody > 0 ? 'LONG' : signedBody < 0 ? 'SHORT' : null;
    if (!direction) continue;
    if (!cooldownAllows(
      lastAcceptedIndex,
      candidateIndex,
      BASE_SIGNAL_PARAMETERS.cooldownBars,
    )) continue;
    events.push({
      decisionTime: decision.time,
      decisionIndex,
      candidateTime: rows[candidateIndex].time,
      candidateIndex,
      cacheLabelDate: rows[candidateIndex].time.slice(0, 10),
      cacheLabelMonth: rows[candidateIndex].time.slice(0, 7),
      direction,
      riskAtr: round(indicators.atrBefore[decisionIndex], 10),
      candidatePriceRead: false,
    });
    lastAcceptedIndex = candidateIndex;
  }
  return events;
}

function seededDirection(seed, candidateTime) {
  const byte = crypto.createHash('sha256')
    .update(`${seed}|${candidateTime}`)
    .digest()[0];
  return byte % 2 === 0 ? 'LONG' : 'SHORT';
}

function baselineEvents(rows, baseEvents, baseline) {
  if (baseline.id === 'NO_COMPRESSION_SIMPLE_SIX_BAR_BREAKOUT') {
    return buildNoCompressionBreakoutEvents(rows);
  }
  if (baseline.id === 'SIMPLE_ONE_BAR_MOMENTUM') {
    return buildSimpleMomentumEvents(rows);
  }
  return baseEvents.map((event) => ({
    ...event,
    direction: baseline.directionPolicy === 'SEEDED_RANDOM'
      ? seededDirection(baseline.seed, event.candidateTime)
      : baseline.directionPolicy,
  }));
}

function resolveBarExit({ direction, stopPrice, targetPrice, candle }) {
  const open = Number(candle.open);
  const high = Number(candle.high);
  const low = Number(candle.low);
  if (![open, high, low, stopPrice, targetPrice].every(Number.isFinite)) return null;
  if (direction === 'SHORT') {
    if (open >= stopPrice) return { reason: 'STOP', rawExitPrice: open, gap: true };
    if (open <= targetPrice) return { reason: 'TARGET', rawExitPrice: targetPrice, gap: true };
    const hitStop = high >= stopPrice;
    const hitTarget = low <= targetPrice;
    if (hitStop) {
      return {
        reason: 'STOP',
        rawExitPrice: stopPrice,
        gap: false,
        sameBarConflict: hitTarget,
      };
    }
    if (hitTarget) return { reason: 'TARGET', rawExitPrice: targetPrice, gap: false };
    return null;
  }
  if (open <= stopPrice) return { reason: 'STOP', rawExitPrice: open, gap: true };
  if (open >= targetPrice) return { reason: 'TARGET', rawExitPrice: targetPrice, gap: true };
  const hitStop = low <= stopPrice;
  const hitTarget = high >= targetPrice;
  if (hitStop) {
    return {
      reason: 'STOP',
      rawExitPrice: stopPrice,
      gap: false,
      sameBarConflict: hitTarget,
    };
  }
  if (hitTarget) return { reason: 'TARGET', rawExitPrice: targetPrice, gap: false };
  return null;
}

function simulateEvent({
  rows,
  event,
  replayParameters,
  costScenario,
  window,
}) {
  const entryIndex = Number(event.candidateIndex);
  const lastIndex = entryIndex + replayParameters.maxHoldH - 1;
  if (
    !Number.isInteger(entryIndex)
    || entryIndex < 0
    || lastIndex >= rows.length
    || !exactSequence(rows, entryIndex, lastIndex)
  ) {
    return { status: 'skip', reason: 'insufficient_exact_exit_path' };
  }
  const entryTime = toEpoch(rows[entryIndex].time);
  const lastTime = toEpoch(rows[lastIndex].time);
  if (
    entryTime < toEpoch(window.from)
    || entryTime >= toEpoch(window.to)
    || lastTime >= toEpoch(window.to)
  ) {
    return { status: 'skip', reason: 'outside_window_or_crosses_boundary' };
  }
  const riskAtr = Number(event.riskAtr);
  const riskDistance = riskAtr * replayParameters.stopATR;
  if (!(riskDistance > 0)) return { status: 'skip', reason: 'risk_atr_unavailable' };

  const entryCandle = rows[entryIndex];
  const rawEntryPrice = Number(entryCandle.open);
  const entrySpread = resolveActualSpreadPrice(entryCandle);
  if (!Number.isFinite(rawEntryPrice) || !Number.isFinite(entrySpread)) {
    return { status: 'skip', reason: 'entry_price_or_spread_unavailable' };
  }
  const directionMultiplier = event.direction === 'SHORT' ? -1 : 1;
  const stopPrice = rawEntryPrice - (directionMultiplier * riskDistance);
  const targetPrice = rawEntryPrice
    + (directionMultiplier * riskDistance * replayParameters.targetR);

  let exit = null;
  let exitIndex = null;
  for (let index = entryIndex; index <= lastIndex; index += 1) {
    const barrier = resolveBarExit({
      direction: event.direction,
      stopPrice,
      targetPrice,
      candle: rows[index],
    });
    if (barrier) {
      exit = barrier;
      exitIndex = index;
      break;
    }
  }
  if (!exit) {
    exitIndex = lastIndex;
    exit = {
      reason: 'MAX_HOLD',
      rawExitPrice: Number(rows[lastIndex].close),
      gap: false,
      sameBarConflict: false,
    };
  }
  const exitSpread = resolveActualSpreadPrice(rows[exitIndex]);
  if (!Number.isFinite(exit.rawExitPrice) || !Number.isFinite(exitSpread)) {
    return { status: 'skip', reason: 'exit_price_or_spread_unavailable' };
  }
  const spreadCost = (
    (entrySpread * costScenario.spreadMultiplier) / 2
    + (exitSpread * costScenario.spreadMultiplier) / 2
  );
  const slippageCost = costScenario.slippagePerSidePrice * 2;
  const grossMove = directionMultiplier * (exit.rawExitPrice - rawEntryPrice);
  const netR = (grossMove - spreadCost - slippageCost) / riskDistance;
  return {
    status: 'trade',
    candidateTime: event.candidateTime,
    cacheLabelMonth: event.cacheLabelMonth,
    direction: event.direction,
    exitReason: exit.reason,
    sameBarConflict: exit.sameBarConflict === true,
    holdBars: exitIndex - entryIndex + 1,
    netR,
  };
}

function calculatePerformance(trades, evaluatedMonths = FINAL_SIX_VALIDATION_MONTHS) {
  let grossPositiveR = 0;
  let grossNegativeR = 0;
  let cumulative = 0;
  let peak = 0;
  let maximumDrawdownR = 0;
  const monthly = {};
  for (const trade of trades) {
    const value = Number(trade.netR);
    if (value > 0) grossPositiveR += value;
    else if (value < 0) grossNegativeR += Math.abs(value);
    cumulative += value;
    peak = Math.max(peak, cumulative);
    maximumDrawdownR = Math.max(maximumDrawdownR, peak - cumulative);
    monthly[trade.cacheLabelMonth] = Number(monthly[trade.cacheLabelMonth] || 0) + value;
  }
  const evaluatedMonthRows = evaluatedMonths.map((month) => ({
    month,
    hasTrades: Object.prototype.hasOwnProperty.call(monthly, month),
    netR: Object.prototype.hasOwnProperty.call(monthly, month)
      ? round(monthly[month])
      : null,
  }));
  return {
    tradeCount: trades.length,
    positiveTrades: trades.filter((trade) => trade.netR > 0).length,
    negativeTrades: trades.filter((trade) => trade.netR < 0).length,
    grossPositiveR: round(grossPositiveR),
    grossNegativeR: round(grossNegativeR),
    profitFactor: grossNegativeR > 0
      ? round(grossPositiveR / grossNegativeR)
      : grossPositiveR > 0 ? 'INF' : null,
    netR: round(cumulative),
    maximumDrawdownR: round(maximumDrawdownR),
    monthlyNetR: Object.fromEntries(
      Object.entries(monthly).map(([month, value]) => [month, round(value)]),
    ),
    evaluatedMonthRows,
    nonNegativeEvaluatedMonths: evaluatedMonthRows.filter(
      (row) => row.hasTrades && row.netR >= 0,
    ).length,
  };
}

function runReplayForEvents({
  rows,
  events,
  replayParameters,
  costScenario,
  window,
}) {
  const trades = [];
  const skippedReasonCounts = {};
  for (const event of events) {
    const result = simulateEvent({
      rows,
      event,
      replayParameters,
      costScenario,
      window,
    });
    if (result.status === 'trade') trades.push(result);
    else increment(skippedReasonCounts, result.reason);
  }
  return {
    replayParameters,
    costScenario,
    window,
    eventCount: events.length,
    skippedReasonCounts,
    metrics: calculatePerformance(trades),
  };
}

function numericProfitFactor(metrics) {
  return metrics.profitFactor === 'INF'
    ? Number.POSITIVE_INFINITY
    : Number(metrics.profitFactor);
}

function evaluateReplayAcceptance(result) {
  const validation = result.validation.baseline.metrics;
  const stress = result.validation.stress.metrics;
  const design = result.design.baseline.metrics;
  const designValidationSameNetDirection = Math.sign(Number(design.netR))
    === Math.sign(Number(validation.netR))
    && Number(design.netR) !== 0;
  const checks = {
    minimumValidationTrades:
      validation.tradeCount >= EXPLORATORY_ACCEPTANCE.minimumValidationTrades,
    minimumValidationProfitFactor:
      numericProfitFactor(validation)
        >= EXPLORATORY_ACCEPTANCE.minimumValidationProfitFactor,
    positiveValidationNetR:
      validation.netR > EXPLORATORY_ACCEPTANCE.minimumValidationNetRExclusive,
    maximumValidationDrawdown:
      validation.maximumDrawdownR <= EXPLORATORY_ACCEPTANCE.maximumValidationDrawdownR,
    nonNegativeValidationMonths:
      validation.nonNegativeEvaluatedMonths
        >= EXPLORATORY_ACCEPTANCE.minimumNonNegativeValidationMonths,
    minimumStressProfitFactor:
      numericProfitFactor(stress) >= EXPLORATORY_ACCEPTANCE.minimumStressProfitFactor,
    nonNegativeStressNetR:
      stress.netR >= EXPLORATORY_ACCEPTANCE.minimumStressNetR,
    designValidationSameNetDirection,
  };
  return {
    status: Object.values(checks).every(Boolean)
      ? 'EXPLORATORY_UNTRUSTED_ACCEPT'
      : 'EXPLORATORY_UNTRUSTED_REJECT',
    checks,
  };
}

function replayAcrossWindows(rows, events, replayParameters) {
  const run = (window, costScenario) => runReplayForEvents({
    rows,
    events,
    replayParameters,
    costScenario,
    window,
  });
  return {
    design: {
      baseline: run(DESIGN_WINDOW, COST_SCENARIOS.baseline),
      stress: run(DESIGN_WINDOW, COST_SCENARIOS.stress),
    },
    validation: {
      baseline: run(VALIDATION_WINDOW, COST_SCENARIOS.baseline),
      stress: run(VALIDATION_WINDOW, COST_SCENARIOS.stress),
    },
  };
}

function runTrainingReplay(rows, baseEvents) {
  const candidates = TRAINING_REPLAY_CANDIDATES.map((parameters) => {
    const windows = replayAcrossWindows(rows, baseEvents, parameters);
    const result = {
      candidateId: parameters.id,
      parameters,
      evidenceLabel: 'EXPLORATORY_UNTRUSTED',
      ...windows,
    };
    return {
      ...result,
      acceptance: evaluateReplayAcceptance(result),
    };
  });
  const baselines = BASELINES.map((baseline) => {
    const events = baselineEvents(rows, baseEvents, baseline);
    return {
      baselineId: baseline.id,
      contract: baseline,
      eventSummary: summarizeEvents(events),
      evidenceLabel: 'EXPLORATORY_UNTRUSTED',
      ...replayAcrossWindows(rows, events, REFERENCE_REPLAY_PARAMETERS),
    };
  });
  return {
    status: 'EXPLORATORY_UNTRUSTED_REPLAY_COMPLETE',
    evidenceLabel: 'EXPLORATORY_UNTRUSTED',
    allCandidatesSaved: candidates.length === TRAINING_REPLAY_CANDIDATES.length,
    bestCandidateSelected: false,
    acceptedCandidateIds: candidates
      .filter((candidate) => candidate.acceptance.status === 'EXPLORATORY_UNTRUSTED_ACCEPT')
      .map((candidate) => candidate.candidateId),
    candidates,
    baselines,
  };
}

function stableSeriesHash(rows) {
  return sha256(Buffer.from(rows.map((row) => [
    row.time,
    row.open,
    row.high,
    row.low,
    row.close,
    row.spread,
    row.spreadPrice,
  ].join('|')).join('\n')));
}

async function runExploration(options = {}) {
  const from = options.from || DATA_FROM;
  const preHoldoutTo = options.preHoldoutTo || PRE_HOLDOUT_TO;
  if (from !== DATA_FROM || preHoldoutTo !== PRE_HOLDOUT_TO) {
    const error = new Error(`Frozen range must remain [${DATA_FROM}, ${PRE_HOLDOUT_TO})`);
    error.code = 'FROZEN_RANGE_MISMATCH';
    throw error;
  }
  const loadWindow = options.loadWindow || (
    (request) => historicalCandleStore.getWindow(
      request,
      { storeDir: CACHE_STORE_DIR },
    )
  );
  const window = await loadWindow({
    symbol: SYMBOL,
    timeframe: TIMEFRAME,
    from,
    to: preHoldoutTo,
  });
  const rawCandles = Array.isArray(window?.candles) ? window.candles : [];
  assertNoOutcomeFields(rawCandles, 'rawInput');
  const rows = rawCandles.map(projectInputCandle);
  assertRowsInsideHalfOpenRange(rows, from, preHoldoutTo);

  const inputAudit = auditRows(rows, window?.coverage);
  const phaseA = evaluatePhaseA(inputAudit);
  assertNoOutcomeFields(phaseA, 'phaseA');

  let phaseB = {
    status: 'NOT_RUN',
    reason: 'phase_a_failed',
  };
  let phaseC = {
    status: 'NOT_RUN',
    reason: 'phase_a_or_phase_b_failed',
    evidenceLabel: 'EXPLORATORY_UNTRUSTED',
  };
  if (phaseA.status === 'PASS_DATA_CONTRACT') {
    phaseB = (options.signalRunner || runSignalFunnel)(rows);
    assertNoOutcomeFields(phaseB, 'phaseB');
    if (phaseB.gate.status === 'PERMIT_EXPLORATORY_UNTRUSTED_TRAINING_REPLAY') {
      phaseC = (options.replayRunner || runTrainingReplay)(
        rows,
        phaseB.baseline.events,
      );
    }
  }

  const manifestPath = historicalCandleStore.getManifestPath(
    SYMBOL,
    TIMEFRAME,
    CACHE_STORE_DIR,
  );
  const scriptSha256 = hashFileIfExists(__filename);
  const focusedTestSha256 = hashFileIfExists(TEST_PATH);
  const manifestSha256 = hashFileIfExists(manifestPath);
  const seriesSha256 = stableSeriesHash(rows);
  const combinedInputHash = sha256(Buffer.from(JSON.stringify({
    researchId: RESEARCH_ID,
    frozenContract: FROZEN_CONTRACT,
    manifestSha256,
    seriesSha256,
    scriptSha256,
    focusedTestSha256,
  })));
  const finalStatus = phaseA.status === 'STOP_DATA_CONTRACT'
    ? 'STOP_DATA_CONTRACT'
    : phaseB.gate.status === 'STOP_SIGNAL_INSTABILITY'
      ? 'STOP_SIGNAL_INSTABILITY'
      : phaseC.status;
  const phaseCAllowed = phaseA.status === 'PASS_DATA_CONTRACT'
    && phaseB.gate.status === 'PERMIT_EXPLORATORY_UNTRUSTED_TRAINING_REPLAY';

  return {
    schemaVersion: 1,
    researchId: RESEARCH_ID,
    generatedAt: new Date().toISOString(),
    purpose:
      'Session-invariant EURUSD H1 compression-breakout support screen, with outcomes opened only after frozen Phase A/B gates',
    finalStatus,
    permissions: {
      exploratoryOnly: true,
      phaseBAllowed: phaseA.status === 'PASS_DATA_CONTRACT',
      phaseCAllowed,
      outcomeFieldsRead: phaseCAllowed,
      paperLiveBlocked: true,
      strategyLogicCreated: false,
      registryDefaultRuntimeChanged: false,
      sealedBoundaryRead: false,
      sealedHoldoutFrom: SEALED_HOLDOUT_FROM,
    },
    outcomeAudit: {
      phaseANoOutcomeFields: true,
      phaseBNoOutcomeFields: true,
      phaseCOutcomePath: phaseCAllowed
        ? 'EXPLORATORY_UNTRUSTED_PERMISSION_USED'
        : 'NOT_RUN',
      noFinalHoldoutClaim: true,
    },
    frozenContract: FROZEN_CONTRACT,
    dataIdentity: {
      cacheStoreDir: CACHE_STORE_DIR,
      manifestPath,
      manifestSha256,
      seriesSha256,
      combinedInputHash,
      inputAudit,
    },
    implementationIdentity: {
      scriptPath: __filename,
      scriptSha256,
      focusedTestPath: TEST_PATH,
      focusedTestSha256,
    },
    phaseA,
    phaseB,
    phaseC,
  };
}

function writeOnceReport(outputPath, report) {
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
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
  return { outputPath, sha256: sha256(bytes) };
}

function parseCli(argv = process.argv.slice(2)) {
  const options = { outputPath: DEFAULT_OUTPUT_PATH };
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--output') {
      if (!argv[index + 1]) throw new Error('--output requires a path');
      options.outputPath = path.resolve(argv[index + 1]);
      index += 1;
    } else {
      throw new Error(`Unknown argument: ${argv[index]}`);
    }
  }
  return options;
}

async function main() {
  const options = parseCli();
  const report = await runExploration();
  const written = writeOnceReport(options.outputPath, report);
  process.stdout.write(`${JSON.stringify({
    researchId: report.researchId,
    finalStatus: report.finalStatus,
    phaseA: report.phaseA.status,
    phaseB: report.phaseB.status || report.phaseB.gate?.status,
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
  BASE_SIGNAL_PARAMETERS,
  COST_SCENARIOS,
  DATA_FROM,
  DEFAULT_OUTPUT_PATH,
  DESIGN_WINDOW,
  EURUSD_POINT_SIZE,
  EXPLORATORY_ACCEPTANCE,
  FINAL_SIX_VALIDATION_MONTHS,
  FROZEN_CONTRACT,
  HOUR_MS,
  PERTURBATIONS,
  PHASE_A_GATES,
  PRE_HOLDOUT_TO,
  REFERENCE_REPLAY_PARAMETERS,
  RESEARCH_ID,
  SEALED_HOLDOUT_FROM,
  SIGNAL_GATES,
  SYMBOL,
  TIMEFRAME,
  TRAINING_REPLAY_CANDIDATES,
  VALIDATION_WINDOW,
  assertNoOutcomeFields,
  assertRowsInsideHalfOpenRange,
  auditRows,
  baselineEvents,
  buildCandidateAtIndex,
  buildCausalIndicators,
  buildNoCompressionBreakoutEvents,
  buildSignalFunnel,
  buildSimpleMomentumEvents,
  calculatePerformance,
  compareEventSets,
  cooldownAllows,
  evaluatePhaseA,
  evaluateReplayAcceptance,
  evaluateSignalGate,
  exactSequence,
  priorCompleteValues,
  projectInputCandle,
  quantile,
  resolveActualSpreadPrice,
  resolveBarExit,
  runExploration,
  runReplayForEvents,
  runSignalFunnel,
  runTrainingReplay,
  seededDirection,
  simulateEvent,
  stableSeriesHash,
  summarizeEvents,
  trueRange,
  writeOnceReport,
};
