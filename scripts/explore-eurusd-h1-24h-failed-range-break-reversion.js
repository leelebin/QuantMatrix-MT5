'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const historicalCandleStore = require('../src/services/historicalCandleStore');

const RESEARCH_ID =
  'EURUSD_H1_24H_FAILED_RANGE_BREAK_REVERSION_EXPLORATORY_20260727';
const SYMBOL = 'EURUSD';
const TIMEFRAME = '1h';
const HOUR_MS = 60 * 60 * 1000;
const EURUSD_POINT_SIZE = 0.00001;
const DATA_FROM = '2022-09-01T00:00:00.000Z';
const PRE_HOLDOUT_TO = '2026-01-01T00:00:00.000Z';
const SEALED_HOLDOUT_FROM = PRE_HOLDOUT_TO;
const DESIGN_WINDOW = Object.freeze({
  from: DATA_FROM,
  toExclusive: '2025-01-01T00:00:00.000Z',
});
const VALIDATION_WINDOW = Object.freeze({
  from: DESIGN_WINDOW.toExclusive,
  toExclusive: PRE_HOLDOUT_TO,
});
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
  'eurusd-h1-24h-failed-range-break-reversion-exploratory-20260727.json',
);
const TEST_PATH = path.resolve(
  __dirname,
  '..',
  'tests',
  'explore-eurusd-h1-24h-failed-range-break-reversion.test.js',
);

function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  Object.values(value).forEach(deepFreeze);
  return Object.freeze(value);
}

const PHASE_A_GATES = deepFreeze({
  minimumValidRows: 18000,
  minimumDistinctMonths: 36,
  minimumManifestCoverageRate: 0.985,
  minimumExactTransitionRate: 0.985,
  minimumSpreadUsableRate: 0.985,
  minimumAtrUsableRate: 0.985,
  maximumInvalidTimeCount: 0,
  maximumDuplicateCount: 0,
  maximumOutOfOrderCount: 0,
  maximumOffGridCount: 0,
  maximumMissingOhlcCount: 0,
  maximumInvalidGeometryCount: 0,
  atrPeriod: 14,
});

const BASE_SIGNAL_PARAMETERS = deepFreeze({
  atrPeriod: 14,
  priorRangeBars: 24,
  minimumBreachAtr: 0.05,
  minimumReclaimInsideAtr: 0.05,
  minimumWickToBodyRatio: 0.75,
  cooldownCandidateBars: 12,
});

const SIGNAL_GATES = deepFreeze({
  minimumIndependentEvents: 100,
  minimumEventsPerDirection: 35,
  minimumEventMonths: 24,
  maximumSingleMonthShare: 0.12,
  maximumTopThreeMonthShare: 0.28,
  minimumPerturbationCountRatio: 0.65,
  maximumPerturbationCountRatio: 1.35,
  requiredSharedTimestampDirectionAgreement: 1.0,
  minimumPerturbationJaccard: 0.45,
  allPerturbationsRequired: true,
});

const PERTURBATIONS = deepFreeze([
  {
    id: 'prior_range_18',
    changedField: 'priorRangeBars',
    parameters: { ...BASE_SIGNAL_PARAMETERS, priorRangeBars: 18 },
  },
  {
    id: 'prior_range_30',
    changedField: 'priorRangeBars',
    parameters: { ...BASE_SIGNAL_PARAMETERS, priorRangeBars: 30 },
  },
  {
    id: 'minimum_breach_atr_0_00',
    changedField: 'minimumBreachAtr',
    parameters: { ...BASE_SIGNAL_PARAMETERS, minimumBreachAtr: 0.00 },
  },
  {
    id: 'minimum_breach_atr_0_10',
    changedField: 'minimumBreachAtr',
    parameters: { ...BASE_SIGNAL_PARAMETERS, minimumBreachAtr: 0.10 },
  },
  {
    id: 'minimum_reclaim_inside_atr_0_00',
    changedField: 'minimumReclaimInsideAtr',
    parameters: {
      ...BASE_SIGNAL_PARAMETERS,
      minimumReclaimInsideAtr: 0.00,
    },
  },
  {
    id: 'minimum_reclaim_inside_atr_0_10',
    changedField: 'minimumReclaimInsideAtr',
    parameters: {
      ...BASE_SIGNAL_PARAMETERS,
      minimumReclaimInsideAtr: 0.10,
    },
  },
  {
    id: 'minimum_wick_body_ratio_0_50',
    changedField: 'minimumWickToBodyRatio',
    parameters: { ...BASE_SIGNAL_PARAMETERS, minimumWickToBodyRatio: 0.50 },
  },
  {
    id: 'minimum_wick_body_ratio_1_00',
    changedField: 'minimumWickToBodyRatio',
    parameters: { ...BASE_SIGNAL_PARAMETERS, minimumWickToBodyRatio: 1.00 },
  },
]);

const TRAINING_REPLAY_CANDIDATES = deepFreeze(
  [0.8, 1.0].flatMap((stopATR) => (
    [0.75, 1.0].flatMap((targetR) => (
      [6, 12].map((maxHoldH) => ({
        id: `stop_${stopATR.toFixed(2)}_target_${targetR.toFixed(2)}_hold_${maxHoldH}`,
        stopATR,
        targetR,
        maxHoldH,
      }))
    ))
  )),
);

const REFERENCE_REPLAY_PARAMETERS = deepFreeze({
  stopATR: 1.0,
  targetR: 0.75,
  maxHoldH: 6,
});

const COST_SCENARIOS = deepFreeze({
  baseline: {
    id: 'BASELINE_ACTUAL_SPREAD_SLIPPAGE_0_00002_PER_SIDE',
    spreadMultiplier: 1.0,
    slippagePerSidePrice: 0.00002,
  },
  stress: {
    id: 'STRESS_1_5X_ACTUAL_SPREAD_SLIPPAGE_0_00004_PER_SIDE',
    spreadMultiplier: 1.5,
    slippagePerSidePrice: 0.00004,
  },
});

const BASELINES = deepFreeze([
  {
    id: 'FIXED_LONG_ON_BASE_EVENTS',
    eventSource: 'base_signal_events',
    directionPolicy: 'LONG',
  },
  {
    id: 'FIXED_SHORT_ON_BASE_EVENTS',
    eventSource: 'base_signal_events',
    directionPolicy: 'SHORT',
  },
  {
    id: 'FIXED_SEED_RANDOM_DIRECTION_ON_BASE_EVENTS',
    eventSource: 'base_signal_events',
    directionPolicy: 'SEEDED_RANDOM',
    seed: 'EURUSD_H1_24H_FAILED_RANGE_BREAK_20260727_DIRECTION_SEED',
  },
  {
    id: 'SIMPLE_PRIOR_RANGE_TOUCH_REVERSION',
    eventSource: 'independently_rebuilt',
    directionPolicy: 'MIRROR_RANGE_TOUCH',
  },
  {
    id: 'SIMPLE_ONE_BAR_REVERSAL',
    eventSource: 'independently_rebuilt',
    directionPolicy: 'FADE_CANDLE_BODY',
  },
]);

const EXPLORATORY_ACCEPTANCE = deepFreeze({
  evidenceLabel: 'EXPLORATORY_UNTRUSTED',
  minimumValidationTrades: 30,
  minimumValidationProfitFactor: 1.15,
  minimumValidationNetRExclusive: 0,
  maximumValidationDrawdownR: 10,
  requiredPositiveValidationHalves: ['2025-H1', '2025-H2'],
  minimumStressProfitFactor: 1.0,
  minimumStressNetR: 0,
  requireDesignValidationSameNetDirection: true,
  promotionMeaning: 'none; passing is not an edge claim or Paper/Live permission',
});

const FROZEN_CONTRACT = deepFreeze({
  researchId: RESEARCH_ID,
  identityStatus: 'ISOLATED_EXPLORATORY_UNREGISTERED',
  parentFailureFamily:
    'EURUSD_range_breakout_and_failed_break_reversion_family_trial_debt',
  input: {
    symbol: SYMBOL,
    timeframe: TIMEFRAME,
    halfOpen: {
      from: DATA_FROM,
      toExclusive: PRE_HOLDOUT_TO,
    },
    sealedFrom: SEALED_HOLDOUT_FROM,
    access:
      'open_only_cache_window_before_sealed_boundary; no request_or_runtime_fetch',
    sessionInvariant: true,
    exactH1Only: true,
    timezoneHypotheses: [],
    forwardFill: false,
    nearestNeighbor: false,
    resampling: false,
  },
  phaseA: {
    outcomeAccess: 'FORBIDDEN',
    gates: PHASE_A_GATES,
    validRowDefinition:
      'finite_hour_grid_time_and_finite_positive_valid_OHLC_with_nonnegative_resolvable_spread',
    manifestCoverageDefinition:
      'one_minus_clipped_manifest_missing_duration_over_frozen_half_open_duration',
    exactTransitionDefinition:
      'adjacent_projected_rows_exactly_one_hour_apart_over_all_adjacent_rows',
    atrAvailabilityDefinition:
      'causal_prior_14_complete_rows_simple_true_range_average; current_row_excluded',
    failureStatus: 'STOP_DATA_CONTRACT',
  },
  phaseB: {
    outcomeAccess: 'FORBIDDEN',
    causalAvailability: 'current_complete_bar_and_earlier_only',
    parameters: BASE_SIGNAL_PARAMETERS,
    signalContract: {
      referenceRange:
        'highest_high_and_lowest_low_of_prior_24_exact_H1_bars_excluding_decision_bar',
      upperFailure:
        'decision_high_gte_prior_high_plus_0_05_ATR_and_close_lte_prior_high_minus_0_05_ATR_and_upper_wick_over_body_gte_0_75_then_SHORT',
      lowerFailure:
        'decision_low_lte_prior_low_minus_0_05_ATR_and_close_gte_prior_low_plus_0_05_ATR_and_lower_wick_over_body_gte_0_75_then_LONG',
      bodyRequirement: 'strictly_positive_body; zero_body_fails_closed',
      dualSidePolicy: 'reject_ambiguous_if_both_mirrored_conditions_pass',
      candidate:
        'next_exact_H1_timestamp_exists_but_candidate_OHLC_and_spread_are_forbidden',
      cooldown: '12_candidate_bars',
    },
    gates: SIGNAL_GATES,
    perturbations: PERTURBATIONS,
    failureStatus: 'STOP_SIGNAL_INSTABILITY',
    rescueProhibition:
      'do_not_lower_gates_change_signal_or_window_after_observing_counts',
  },
  phaseC: {
    executionPermission:
      'ONLY_IF_PHASE_A_AND_ALL_PHASE_B_GATES_PASS',
    initialStatus: 'NOT_RUN',
    evidenceLabel: 'EXPLORATORY_UNTRUSTED',
    noFinalHoldoutClaim: true,
    designWindow: DESIGN_WINDOW,
    validationWindow: VALIDATION_WINDOW,
    entry: 'next_exact_H1_open',
    sameBarCollision: 'pessimistic_stop_first',
    candidates: TRAINING_REPLAY_CANDIDATES,
    referenceReplayParameters: REFERENCE_REPLAY_PARAMETERS,
    costScenarios: COST_SCENARIOS,
    baselines: BASELINES,
    baselineSignalContracts: {
      simplePriorRangeTouchReversion:
        'touch_or_cross_exact_prior_24H_high_then_SHORT_or_low_then_LONG; dual_touch_rejected; no_reclaim_or_wick_filter; 12_bar_cooldown',
      simpleOneBarReversal:
        'bullish_complete_bar_then_SHORT_or_bearish_complete_bar_then_LONG; doji_rejected; next_exact_timestamp; 12_bar_cooldown',
    },
    acceptance: EXPLORATORY_ACCEPTANCE,
    mutationProhibition:
      'do_not_change_signal_gates_windows_costs_or_candidate_grid_from_phase_C_results',
    outputRule:
      'all_eight_candidates_and_all_five_baselines; no_best_only_and_no_finalist',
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
  'phaseCOutcomeScope',
]);

const BANNED_OUTCOME_PARTS = Object.freeze([
  'pnl',
  'profit',
  'loss',
  'return',
  'winrate',
  'hitrate',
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
  'netr',
  'grossr',
]);

const BANNED_OUTCOME_EXACT = new Set([
  'pf',
  'pl',
  'roi',
]);

function hashFileIfExists(filePath) {
  return filePath && fs.existsSync(filePath)
    ? sha256(fs.readFileSync(filePath))
    : null;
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
  if (OUTCOME_GOVERNANCE_KEYS.has(String(field))) return false;
  const normalized = normalizeFieldName(field);
  if (!normalized) return false;
  if (BANNED_OUTCOME_EXACT.has(normalized)) return true;
  return BANNED_OUTCOME_PARTS.some((part) => normalized.includes(part));
}

function assertNoOutcomeFields(value, location = 'root') {
  if (Array.isArray(value)) {
    value.forEach((item, index) => (
      assertNoOutcomeFields(item, `${location}[${index}]`)
    ));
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

function assertReportOutcomePermissions(report) {
  const phaseAPassed = report.phaseA?.status === 'PASS_DATA_CONTRACT';
  const phaseBPassed = report.phaseB?.status
    === 'PERMIT_EXPLORATORY_UNTRUSTED_TRAINING_REPLAY';
  const phaseCRan = report.phaseC?.status
    === 'EXPLORATORY_UNTRUSTED_REPLAY_COMPLETE';

  if (phaseCRan && (!phaseAPassed || !phaseBPassed)) {
    throw new Error(
      'Phase C outcomes present without Phase A and Phase B permission',
    );
  }

  const visit = (value, location) => {
    if (location === 'report.frozenContract') return;
    if (phaseCRan && location === 'report.phaseC') return;
    if (Array.isArray(value)) {
      value.forEach((item, index) => visit(item, `${location}[${index}]`));
      return;
    }
    if (!value || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
      if (isForbiddenOutcomeField(key)) {
        throw new Error(
          `Outcome field outside permitted Phase C at ${location}.${key}`,
        );
      }
      visit(child, `${location}.${key}`);
    }
  };

  visit(report, 'report');
  return {
    passed: true,
    phaseCOutcomeScope: phaseCRan
      ? 'PERMITTED_EXPLORATORY_UNTRUSTED_ONLY'
      : 'NOT_OPENED',
  };
}

function projectInputCandle(candle = {}) {
  return {
    time: String(candle.time || ''),
    open: Number(candle.open),
    high: Number(candle.high),
    low: Number(candle.low),
    close: Number(candle.close),
    spread: candle.spread == null ? null : Number(candle.spread),
    spreadPrice:
      candle.spreadPrice == null ? null : Number(candle.spreadPrice),
  };
}

function resolveActualSpreadPrice(candle = {}) {
  if (candle.spreadPrice != null) {
    const spreadPrice = Number(candle.spreadPrice);
    if (Number.isFinite(spreadPrice) && spreadPrice >= 0) return spreadPrice;
  }
  if (candle.spread != null) {
    const spreadPoints = Number(candle.spread);
    if (Number.isFinite(spreadPoints) && spreadPoints >= 0) {
      return spreadPoints * EURUSD_POINT_SIZE;
    }
  }
  return null;
}

function assertRowsInsideHalfOpenRange(
  rows,
  from = DATA_FROM,
  toExclusive = PRE_HOLDOUT_TO,
) {
  const fromEpoch = toEpoch(from);
  const toEpochExclusive = toEpoch(toExclusive);
  for (const row of rows) {
    const epoch = toEpoch(row.time);
    if (!Number.isFinite(epoch)
      || epoch < fromEpoch
      || epoch >= toEpochExclusive) {
      const error = new Error(
        `Candle ${row.time} is outside frozen half-open range`,
      );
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

function buildCausalIndicators(
  rows,
  atrPeriod = BASE_SIGNAL_PARAMETERS.atrPeriod,
  throughIndex = rows.length - 1,
) {
  const lastIndex = Math.min(rows.length - 1, throughIndex);
  const trueRanges = Array(rows.length).fill(null);
  const atrBefore = Array(rows.length).fill(null);
  for (let index = 0; index <= lastIndex; index += 1) {
    trueRanges[index] = trueRange(rows, index);
  }
  for (let index = atrPeriod; index <= lastIndex; index += 1) {
    const history = trueRanges.slice(index - atrPeriod, index);
    if (history.length !== atrPeriod || !history.every(Number.isFinite)) {
      continue;
    }
    const atr = history.reduce((sum, value) => sum + value, 0) / atrPeriod;
    if (atr > 0) atrBefore[index] = atr;
  }
  return { trueRanges, atrBefore };
}

function rowGeometryValid(row) {
  const open = Number(row.open);
  const high = Number(row.high);
  const low = Number(row.low);
  const close = Number(row.close);
  return [open, high, low, close].every(Number.isFinite)
    && open > 0
    && high > 0
    && low > 0
    && close > 0
    && high >= Math.max(open, close)
    && low <= Math.min(open, close)
    && high >= low;
}

function auditRows(rows, coverage = null) {
  let invalidTimeCount = 0;
  let duplicateCount = 0;
  let outOfOrderCount = 0;
  let offGridCount = 0;
  let missingOhlcCount = 0;
  let invalidGeometryCount = 0;
  let spreadUsableCount = 0;
  let exactTransitionCount = 0;
  let gapCount = 0;
  let validRowCount = 0;
  let previousEpoch = null;
  const seen = new Set();
  const validMonths = new Set();

  for (const row of rows) {
    const epoch = toEpoch(row.time);
    const timeValid = Number.isFinite(epoch);
    const onGrid = timeValid && epoch % HOUR_MS === 0;
    if (!timeValid) invalidTimeCount += 1;
    if (timeValid && !onGrid) offGridCount += 1;
    if (timeValid) {
      if (seen.has(epoch)) duplicateCount += 1;
      seen.add(epoch);
      if (previousEpoch != null) {
        if (epoch <= previousEpoch) outOfOrderCount += 1;
        if (epoch - previousEpoch === HOUR_MS) exactTransitionCount += 1;
        else if (epoch > previousEpoch) gapCount += 1;
      }
      previousEpoch = epoch;
    }

    const ohlcValues = ['open', 'high', 'low', 'close']
      .map((field) => Number(row[field]));
    const hasOhlc = ohlcValues.every(Number.isFinite);
    if (!hasOhlc) missingOhlcCount += 1;
    const geometryValid = hasOhlc && rowGeometryValid(row);
    if (hasOhlc && !geometryValid) invalidGeometryCount += 1;
    const spreadUsable = Number.isFinite(resolveActualSpreadPrice(row));
    if (spreadUsable) spreadUsableCount += 1;

    if (timeValid && onGrid && geometryValid && spreadUsable) {
      validRowCount += 1;
      validMonths.add(row.time.slice(0, 7));
    }
  }

  const indicators = buildCausalIndicators(rows, PHASE_A_GATES.atrPeriod);
  const atrEligibleCount = Math.max(0, rows.length - PHASE_A_GATES.atrPeriod);
  const atrUsableCount = indicators.atrBefore.filter(Number.isFinite).length;
  const transitionCount = Math.max(0, rows.length - 1);
  const exactTransitionRate = transitionCount
    ? exactTransitionCount / transitionCount
    : 0;
  const spreadUsableRate = rows.length
    ? spreadUsableCount / rows.length
    : 0;
  const atrUsableRate = atrEligibleCount
    ? atrUsableCount / atrEligibleCount
    : 0;

  const fromEpoch = toEpoch(DATA_FROM);
  const toEpochExclusive = toEpoch(PRE_HOLDOUT_TO);
  const requestedDuration = toEpochExclusive - fromEpoch;
  const missingDuration = Array.isArray(coverage?.missingRanges)
    ? coverage.missingRanges.reduce((sum, range) => {
      const rangeFrom = toEpoch(range?.from);
      const rangeTo = toEpoch(range?.to);
      const start = Math.max(
        fromEpoch,
        Number.isFinite(rangeFrom) ? rangeFrom : fromEpoch,
      );
      const end = Math.min(
        toEpochExclusive,
        Number.isFinite(rangeTo) ? rangeTo : toEpochExclusive,
      );
      return sum + Math.max(0, end - start);
    }, 0)
    : requestedDuration;
  const manifestCoverageRate = requestedDuration > 0
    ? Math.max(0, Math.min(1, 1 - missingDuration / requestedDuration))
    : 0;

  return {
    rawRowCount: rows.length,
    validRowCount,
    first: rows.length ? rows[0].time : null,
    last: rows.length ? rows.at(-1).time : null,
    distinctValidMonths: validMonths.size,
    invalidTimeCount,
    duplicateCount,
    outOfOrderCount,
    offGridCount,
    missingOhlcCount,
    invalidGeometryCount,
    spreadUsableCount,
    spreadUsableRate: round(spreadUsableRate),
    atrEligibleCount,
    atrUsableCount,
    atrUsableRate: round(atrUsableRate),
    exactTransitionCount,
    transitionCount,
    exactTransitionRate: round(exactTransitionRate),
    gapCount,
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
    minimumValidRows: audit.validRowCount >= gates.minimumValidRows,
    minimumDistinctMonths:
      audit.distinctValidMonths >= gates.minimumDistinctMonths,
    minimumManifestCoverageRate:
      audit.manifestCoverageRate >= gates.minimumManifestCoverageRate,
    minimumExactTransitionRate:
      audit.exactTransitionRate >= gates.minimumExactTransitionRate,
    minimumSpreadUsableRate:
      audit.spreadUsableRate >= gates.minimumSpreadUsableRate,
    minimumAtrUsableRate:
      audit.atrUsableRate >= gates.minimumAtrUsableRate,
    maximumInvalidTimeCount:
      audit.invalidTimeCount <= gates.maximumInvalidTimeCount,
    maximumDuplicateCount:
      audit.duplicateCount <= gates.maximumDuplicateCount,
    maximumOutOfOrderCount:
      audit.outOfOrderCount <= gates.maximumOutOfOrderCount,
    maximumOffGridCount:
      audit.offGridCount <= gates.maximumOffGridCount,
    maximumMissingOhlcCount:
      audit.missingOhlcCount <= gates.maximumMissingOhlcCount,
    maximumInvalidGeometryCount:
      audit.invalidGeometryCount <= gates.maximumInvalidGeometryCount,
  };
  const blockers = Object.entries(checks)
    .filter(([, passed]) => !passed)
    .map(([key]) => key);
  const result = {
    status: blockers.length ? 'STOP_DATA_CONTRACT' : 'PASS_DATA_CONTRACT',
    gates,
    checks,
    blockers,
    metrics: {
      validRows: audit.validRowCount,
      rawRows: audit.rawRowCount,
      distinctMonths: audit.distinctValidMonths,
      manifestCoverageRate: audit.manifestCoverageRate,
      exactTransitionRate: audit.exactTransitionRate,
      spreadUsableRate: audit.spreadUsableRate,
      atrUsableRate: audit.atrUsableRate,
    },
    noOutcomeFieldsRead: true,
  };
  assertNoOutcomeFields(result, 'phaseA');
  return result;
}

function exactSequence(rows, startIndex, endIndexInclusive) {
  if (startIndex < 0
    || endIndexInclusive >= rows.length
    || startIndex > endIndexInclusive) {
    return false;
  }
  for (let index = startIndex + 1;
    index <= endIndexInclusive;
    index += 1) {
    if (toEpoch(rows[index].time) - toEpoch(rows[index - 1].time)
      !== HOUR_MS) {
      return false;
    }
  }
  return true;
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
  const referenceStart = decisionIndex - parameters.priorRangeBars;
  const candidateIndex = decisionIndex + 1;
  if (referenceStart < 0 || candidateIndex >= rows.length) {
    return { status: 'reject', reason: 'insufficient_rows' };
  }
  if (!exactSequence(rows, referenceStart, candidateIndex)) {
    return { status: 'reject', reason: 'non_exact_h1_sequence' };
  }
  const atr = Number(indicators.atrBefore[decisionIndex]);
  if (!(atr > 0)) {
    return { status: 'reject', reason: 'atr_unavailable' };
  }

  const referenceRows = rows.slice(referenceStart, decisionIndex);
  const rangeHigh = Math.max(
    ...referenceRows.map((row) => Number(row.high)),
  );
  const rangeLow = Math.min(
    ...referenceRows.map((row) => Number(row.low)),
  );
  const decision = rows[decisionIndex];
  const open = Number(decision.open);
  const high = Number(decision.high);
  const low = Number(decision.low);
  const close = Number(decision.close);
  if (![open, high, low, close, rangeHigh, rangeLow].every(Number.isFinite)) {
    return { status: 'reject', reason: 'invalid_formation_values' };
  }
  const body = Math.abs(close - open);
  if (!(body > 0)) {
    return { status: 'reject', reason: 'zero_body' };
  }
  const upperWick = Math.max(0, high - Math.max(open, close));
  const lowerWick = Math.max(0, Math.min(open, close) - low);
  const upperBreachAtr = (high - rangeHigh) / atr;
  const upperReclaimAtr = (rangeHigh - close) / atr;
  const lowerBreachAtr = (rangeLow - low) / atr;
  const lowerReclaimAtr = (close - rangeLow) / atr;
  const upperWickBodyRatio = upperWick / body;
  const lowerWickBodyRatio = lowerWick / body;

  const upperFailure =
    upperBreachAtr >= parameters.minimumBreachAtr
    && upperReclaimAtr >= parameters.minimumReclaimInsideAtr
    && upperWickBodyRatio >= parameters.minimumWickToBodyRatio;
  const lowerFailure =
    lowerBreachAtr >= parameters.minimumBreachAtr
    && lowerReclaimAtr >= parameters.minimumReclaimInsideAtr
    && lowerWickBodyRatio >= parameters.minimumWickToBodyRatio;

  if (upperFailure && lowerFailure) {
    return { status: 'reject', reason: 'ambiguous_dual_side_failure' };
  }
  if (!upperFailure && !lowerFailure) {
    return { status: 'reject', reason: 'failed_range_break_contract' };
  }

  const direction = upperFailure ? 'SHORT' : 'LONG';
  const candidateTime = rows[candidateIndex].time;
  const event = {
    id: `${candidateTime}|${direction}`,
    decisionTime: decision.time,
    decisionIndex,
    candidateTime,
    candidateIndex,
    cacheLabelDate: candidateTime.slice(0, 10),
    cacheLabelMonth: candidateTime.slice(0, 7),
    direction,
    riskAtr: round(atr, 10),
    referenceRangeHigh: round(rangeHigh, 10),
    referenceRangeLow: round(rangeLow, 10),
    breachAtr: round(upperFailure ? upperBreachAtr : lowerBreachAtr),
    reclaimInsideAtr: round(
      upperFailure ? upperReclaimAtr : lowerReclaimAtr,
    ),
    wickToBodyRatio: round(
      upperFailure ? upperWickBodyRatio : lowerWickBodyRatio,
    ),
    candidatePriceRead: false,
    formationContract:
      'mirrored_24H_failed_range_break_reversion_next_exact_timestamp',
  };
  assertNoOutcomeFields(event, 'phaseB.event');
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
  const sortedMonthCounts = Object.values(monthCounts)
    .sort((left, right) => right - left);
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
      ? round(
        sortedMonthCounts.slice(0, 3)
          .reduce((sum, value) => sum + value, 0) / eventCount,
      )
      : 0,
  };
}

function buildSignalFunnel(rows, parameters = BASE_SIGNAL_PARAMETERS) {
  const indicators = buildCausalIndicators(rows, parameters.atrPeriod);
  const events = [];
  const rejectionCounts = {};
  let rawCandidatesBeforeCooldown = 0;
  let lastAcceptedIndex = null;
  for (let decisionIndex = 0;
    decisionIndex + 1 < rows.length;
    decisionIndex += 1) {
    const built = buildCandidateAtIndex({
      rows,
      indicators,
      decisionIndex,
      parameters,
    });
    if (built.status !== 'candidate') {
      increment(rejectionCounts, built.reason);
      continue;
    }
    rawCandidatesBeforeCooldown += 1;
    if (!cooldownAllows(
      lastAcceptedIndex,
      built.event.candidateIndex,
      parameters.cooldownCandidateBars,
    )) {
      increment(rejectionCounts, 'cooldown');
      continue;
    }
    events.push(built.event);
    lastAcceptedIndex = built.event.candidateIndex;
  }
  const result = {
    parameters,
    rowCount: rows.length,
    rawCandidatesBeforeCooldown,
    rejectionCounts,
    ...summarizeEvents(events),
    events,
  };
  assertNoOutcomeFields(result, 'phaseB.funnel');
  return result;
}

function eventDirectionMap(events) {
  return new Map(events.map((event) => [
    event.candidateTime,
    event.direction,
  ]));
}

function eventIdentitySet(events) {
  return new Set(events.map(
    (event) => `${event.candidateTime}|${event.direction}`,
  ));
}

function compareEventSets(referenceEvents, candidateEvents) {
  const referenceIdentities = eventIdentitySet(referenceEvents);
  const candidateIdentities = eventIdentitySet(candidateEvents);
  const intersection = [...referenceIdentities]
    .filter((identity) => candidateIdentities.has(identity)).length;
  const union = new Set([
    ...referenceIdentities,
    ...candidateIdentities,
  ]).size;
  const referenceTimes = eventDirectionMap(referenceEvents);
  const candidateTimes = eventDirectionMap(candidateEvents);
  const sharedTimes = [...referenceTimes.keys()]
    .filter((time) => candidateTimes.has(time));
  const sameDirectionTimes = sharedTimes.filter(
    (time) => referenceTimes.get(time) === candidateTimes.get(time),
  ).length;
  return {
    referenceCount: referenceEvents.length,
    candidateCount: candidateEvents.length,
    countRatio: referenceEvents.length
      ? round(candidateEvents.length / referenceEvents.length)
      : null,
    sharedTimestamps: sharedTimes.length,
    sharedTimestampDirectionAgreement: sharedTimes.length
      ? round(sameDirectionTimes / sharedTimes.length)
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
    minimumIndependentEvents:
      baseline.eventCount >= gates.minimumIndependentEvents,
    minimumLongEvents:
      baseline.directionCounts.LONG >= gates.minimumEventsPerDirection,
    minimumShortEvents:
      baseline.directionCounts.SHORT >= gates.minimumEventsPerDirection,
    minimumEventMonths:
      baseline.eventMonths >= gates.minimumEventMonths,
    maximumSingleMonthShare:
      baseline.maximumSingleMonthShare <= gates.maximumSingleMonthShare,
    maximumTopThreeMonthShare:
      baseline.topThreeMonthShare <= gates.maximumTopThreeMonthShare,
  };
  const expectedIds = new Set(PERTURBATIONS.map((row) => row.id));
  const stabilityChecks = perturbationRows.map((row) => {
    const checks = {
      countRatio:
        Number.isFinite(row.comparison.countRatio)
        && row.comparison.countRatio
          >= gates.minimumPerturbationCountRatio
        && row.comparison.countRatio
          <= gates.maximumPerturbationCountRatio,
      sharedTimestampDirectionAgreement:
        row.comparison.sharedTimestampDirectionAgreement
          === gates.requiredSharedTimestampDirectionAgreement,
      jaccard:
        row.comparison.jaccard >= gates.minimumPerturbationJaccard,
    };
    return {
      id: row.id,
      ...checks,
      passes: Object.values(checks).every(Boolean),
    };
  });
  const perturbationSetExact =
    perturbationRows.length === PERTURBATIONS.length
    && new Set(perturbationRows.map((row) => row.id)).size
      === PERTURBATIONS.length
    && perturbationRows.every((row) => expectedIds.has(row.id));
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
  const result = {
    status: gate.status,
    baseline,
    perturbationRows,
    gate,
    noOutcomeFieldsRead: true,
  };
  assertNoOutcomeFields(result, 'phaseB');
  return result;
}

function makeBaselineEvent({
  rows,
  indicators,
  decisionIndex,
  direction,
  formationContract,
}) {
  const candidateIndex = decisionIndex + 1;
  const candidateTime = rows[candidateIndex].time;
  return {
    id: `${candidateTime}|${direction}`,
    decisionTime: rows[decisionIndex].time,
    decisionIndex,
    candidateTime,
    candidateIndex,
    cacheLabelDate: candidateTime.slice(0, 10),
    cacheLabelMonth: candidateTime.slice(0, 7),
    direction,
    riskAtr: round(indicators.atrBefore[decisionIndex], 10),
    candidatePriceRead: false,
    formationContract,
  };
}

function buildSimpleRangeTouchReversionEvents(rows) {
  const indicators = buildCausalIndicators(
    rows,
    BASE_SIGNAL_PARAMETERS.atrPeriod,
  );
  const events = [];
  let lastAcceptedIndex = null;
  for (let decisionIndex = BASE_SIGNAL_PARAMETERS.priorRangeBars;
    decisionIndex + 1 < rows.length;
    decisionIndex += 1) {
    const referenceStart =
      decisionIndex - BASE_SIGNAL_PARAMETERS.priorRangeBars;
    const candidateIndex = decisionIndex + 1;
    if (!exactSequence(rows, referenceStart, candidateIndex)) continue;
    if (!(indicators.atrBefore[decisionIndex] > 0)) continue;
    const referenceRows = rows.slice(referenceStart, decisionIndex);
    const rangeHigh = Math.max(
      ...referenceRows.map((row) => Number(row.high)),
    );
    const rangeLow = Math.min(
      ...referenceRows.map((row) => Number(row.low)),
    );
    const touchedHigh = Number(rows[decisionIndex].high) >= rangeHigh;
    const touchedLow = Number(rows[decisionIndex].low) <= rangeLow;
    if (touchedHigh === touchedLow) continue;
    if (!cooldownAllows(
      lastAcceptedIndex,
      candidateIndex,
      BASE_SIGNAL_PARAMETERS.cooldownCandidateBars,
    )) continue;
    const direction = touchedHigh ? 'SHORT' : 'LONG';
    events.push(makeBaselineEvent({
      rows,
      indicators,
      decisionIndex,
      direction,
      formationContract: 'simple_prior_24H_range_touch_reversion',
    }));
    lastAcceptedIndex = candidateIndex;
  }
  return events;
}

function buildSimpleOneBarReversalEvents(rows) {
  const indicators = buildCausalIndicators(
    rows,
    BASE_SIGNAL_PARAMETERS.atrPeriod,
  );
  const events = [];
  let lastAcceptedIndex = null;
  for (let decisionIndex = BASE_SIGNAL_PARAMETERS.atrPeriod;
    decisionIndex + 1 < rows.length;
    decisionIndex += 1) {
    const candidateIndex = decisionIndex + 1;
    if (!exactSequence(rows, decisionIndex, candidateIndex)) continue;
    if (!(indicators.atrBefore[decisionIndex] > 0)) continue;
    const signedBody =
      Number(rows[decisionIndex].close) - Number(rows[decisionIndex].open);
    const direction = signedBody > 0
      ? 'SHORT'
      : signedBody < 0 ? 'LONG' : null;
    if (!direction) continue;
    if (!cooldownAllows(
      lastAcceptedIndex,
      candidateIndex,
      BASE_SIGNAL_PARAMETERS.cooldownCandidateBars,
    )) continue;
    events.push(makeBaselineEvent({
      rows,
      indicators,
      decisionIndex,
      direction,
      formationContract: 'simple_one_bar_body_reversal',
    }));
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
  if (baseline.id === 'SIMPLE_PRIOR_RANGE_TOUCH_REVERSION') {
    return buildSimpleRangeTouchReversionEvents(rows);
  }
  if (baseline.id === 'SIMPLE_ONE_BAR_REVERSAL') {
    return buildSimpleOneBarReversalEvents(rows);
  }
  return baseEvents.map((event) => {
    const direction = baseline.directionPolicy === 'SEEDED_RANDOM'
      ? seededDirection(baseline.seed, event.candidateTime)
      : baseline.directionPolicy;
    return {
      ...event,
      id: `${event.candidateTime}|${direction}`,
      direction,
    };
  });
}

function resolveBarExit({
  direction,
  stopPrice,
  targetPrice,
  candle,
}) {
  const open = Number(candle.open);
  const high = Number(candle.high);
  const low = Number(candle.low);
  if (![open, high, low, stopPrice, targetPrice].every(Number.isFinite)) {
    return null;
  }
  if (direction === 'SHORT') {
    if (open >= stopPrice) {
      return { reason: 'STOP', rawExitPrice: open, gap: true };
    }
    if (open <= targetPrice) {
      return { reason: 'TARGET', rawExitPrice: targetPrice, gap: true };
    }
    const hitStop = high >= stopPrice;
    const hitTarget = low <= targetPrice;
    if (hitStop) {
      return {
        reason: hitTarget ? 'SAME_BAR_STOP_FIRST' : 'STOP',
        rawExitPrice: stopPrice,
        gap: false,
        sameBarConflict: hitTarget,
      };
    }
    if (hitTarget) {
      return {
        reason: 'TARGET',
        rawExitPrice: targetPrice,
        gap: false,
        sameBarConflict: false,
      };
    }
    return null;
  }
  if (open <= stopPrice) {
    return { reason: 'STOP', rawExitPrice: open, gap: true };
  }
  if (open >= targetPrice) {
    return { reason: 'TARGET', rawExitPrice: targetPrice, gap: true };
  }
  const hitStop = low <= stopPrice;
  const hitTarget = high >= targetPrice;
  if (hitStop) {
    return {
      reason: hitTarget ? 'SAME_BAR_STOP_FIRST' : 'STOP',
      rawExitPrice: stopPrice,
      gap: false,
      sameBarConflict: hitTarget,
    };
  }
  if (hitTarget) {
    return {
      reason: 'TARGET',
      rawExitPrice: targetPrice,
      gap: false,
      sameBarConflict: false,
    };
  }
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
  if (!Number.isInteger(entryIndex)
    || entryIndex < 0
    || lastIndex >= rows.length
    || !exactSequence(rows, entryIndex, lastIndex)) {
    return { status: 'skip', reason: 'insufficient_exact_exit_path' };
  }
  const entryEpoch = toEpoch(rows[entryIndex].time);
  const lastEpoch = toEpoch(rows[lastIndex].time);
  if (entryEpoch < toEpoch(window.from)
    || entryEpoch >= toEpoch(window.toExclusive)
    || lastEpoch >= toEpoch(window.toExclusive)) {
    return { status: 'skip', reason: 'outside_window_or_crosses_boundary' };
  }
  const riskAtr = Number(event.riskAtr);
  const riskDistance = riskAtr * replayParameters.stopATR;
  if (!(riskDistance > 0)) {
    return { status: 'skip', reason: 'risk_atr_unavailable' };
  }

  const entryCandle = rows[entryIndex];
  const rawEntryPrice = Number(entryCandle.open);
  const entrySpread = resolveActualSpreadPrice(entryCandle);
  if (!Number.isFinite(rawEntryPrice) || !Number.isFinite(entrySpread)) {
    return { status: 'skip', reason: 'entry_price_or_spread_unavailable' };
  }
  const directionMultiplier = event.direction === 'SHORT' ? -1 : 1;
  const stopPrice =
    rawEntryPrice - directionMultiplier * riskDistance;
  const targetPrice =
    rawEntryPrice
    + directionMultiplier * riskDistance * replayParameters.targetR;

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
  if (!Number.isFinite(exit.rawExitPrice)
    || !Number.isFinite(exitSpread)) {
    return { status: 'skip', reason: 'exit_price_or_spread_unavailable' };
  }
  const spreadCost =
    entrySpread * costScenario.spreadMultiplier / 2
    + exitSpread * costScenario.spreadMultiplier / 2;
  const slippageCost = costScenario.slippagePerSidePrice * 2;
  const grossMove =
    directionMultiplier * (exit.rawExitPrice - rawEntryPrice);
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

function halfYearKey(candidateTime) {
  const year = candidateTime.slice(0, 4);
  const month = Number(candidateTime.slice(5, 7));
  return `${year}-H${month <= 6 ? 1 : 2}`;
}

function calculatePerformance(trades) {
  let grossPositiveR = 0;
  let grossNegativeR = 0;
  let cumulative = 0;
  let peak = 0;
  let maximumDrawdownR = 0;
  const monthlyNetR = {};
  const halfYearNetR = {};
  for (const trade of trades) {
    const value = Number(trade.netR);
    if (value > 0) grossPositiveR += value;
    else if (value < 0) grossNegativeR += Math.abs(value);
    cumulative += value;
    peak = Math.max(peak, cumulative);
    maximumDrawdownR = Math.max(maximumDrawdownR, peak - cumulative);
    monthlyNetR[trade.cacheLabelMonth] =
      Number(monthlyNetR[trade.cacheLabelMonth] || 0) + value;
    const half = halfYearKey(trade.candidateTime);
    halfYearNetR[half] = Number(halfYearNetR[half] || 0) + value;
  }
  for (const key of Object.keys(monthlyNetR)) {
    monthlyNetR[key] = round(monthlyNetR[key]);
  }
  for (const key of Object.keys(halfYearNetR)) {
    halfYearNetR[key] = round(halfYearNetR[key]);
  }
  const requiredHalfRows =
    EXPLORATORY_ACCEPTANCE.requiredPositiveValidationHalves.map((half) => ({
      half,
      hasTrades: Object.prototype.hasOwnProperty.call(halfYearNetR, half),
      netR: Object.prototype.hasOwnProperty.call(halfYearNetR, half)
        ? halfYearNetR[half]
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
    monthlyNetR,
    halfYearNetR,
    requiredHalfRows,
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
    const replayed = simulateEvent({
      rows,
      event,
      replayParameters,
      costScenario,
      window,
    });
    if (replayed.status === 'trade') trades.push(replayed);
    else increment(skippedReasonCounts, replayed.reason);
  }
  return {
    replayParameters,
    costScenario,
    window,
    eventCount: events.length,
    skippedReasonCounts,
    metrics: calculatePerformance(trades),
    tradeSetSha256: sha256(Buffer.from(JSON.stringify(trades))),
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
  const designValidationSameNetDirection =
    Math.sign(Number(design.netR)) === Math.sign(Number(validation.netR))
    && Number(design.netR) !== 0;
  const positiveValidationHalves = validation.requiredHalfRows.every(
    (row) => row.hasTrades && Number(row.netR) > 0,
  );
  const checks = {
    minimumValidationTrades:
      validation.tradeCount
        >= EXPLORATORY_ACCEPTANCE.minimumValidationTrades,
    minimumValidationProfitFactor:
      numericProfitFactor(validation)
        >= EXPLORATORY_ACCEPTANCE.minimumValidationProfitFactor,
    positiveValidationNetR:
      validation.netR
        > EXPLORATORY_ACCEPTANCE.minimumValidationNetRExclusive,
    maximumValidationDrawdown:
      validation.maximumDrawdownR
        <= EXPLORATORY_ACCEPTANCE.maximumValidationDrawdownR,
    positiveValidationHalves,
    minimumStressProfitFactor:
      numericProfitFactor(stress)
        >= EXPLORATORY_ACCEPTANCE.minimumStressProfitFactor,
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
      ...replayAcrossWindows(
        rows,
        events,
        REFERENCE_REPLAY_PARAMETERS,
      ),
    };
  });
  return {
    status: 'EXPLORATORY_UNTRUSTED_REPLAY_COMPLETE',
    evidenceLabel: 'EXPLORATORY_UNTRUSTED',
    allCandidatesSaved:
      candidates.length === TRAINING_REPLAY_CANDIDATES.length,
    allBaselinesSaved: baselines.length === BASELINES.length,
    bestCandidateSelected: false,
    finalist: null,
    edgeClaim: false,
    acceptedCandidateIds: candidates
      .filter(
        (candidate) => candidate.acceptance.status
          === 'EXPLORATORY_UNTRUSTED_ACCEPT',
      )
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

function sanitizeCoverage(coverage = {}) {
  return {
    complete: coverage.complete === true,
    missingRanges: Array.isArray(coverage.missingRanges)
      ? coverage.missingRanges.map((range) => ({
        from: range.from,
        to: range.to,
        reason: range.reason,
      }))
      : [],
    failedRanges: Array.isArray(coverage.failedRanges)
      ? coverage.failedRanges.map((range) => ({
        from: range.from,
        to: range.to,
        reason: range.reason,
        attemptCount: range.attemptCount,
      }))
      : [],
  };
}

async function runExploration(options = {}) {
  const from = options.from || DATA_FROM;
  const toExclusive = options.toExclusive || PRE_HOLDOUT_TO;
  if (from !== DATA_FROM || toExclusive !== PRE_HOLDOUT_TO) {
    const error = new Error(
      `Frozen range must remain [${DATA_FROM}, ${PRE_HOLDOUT_TO})`,
    );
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
    to: toExclusive,
  });
  const rawCandles = Array.isArray(window?.candles) ? window.candles : [];
  assertNoOutcomeFields(rawCandles, 'rawInput');
  const rows = rawCandles.map(projectInputCandle);
  assertRowsInsideHalfOpenRange(rows, from, toExclusive);

  const inputAudit = auditRows(rows, window?.coverage);
  const phaseA = evaluatePhaseA(inputAudit);
  let phaseB = {
    status: 'NOT_RUN_DATA_CONTRACT_FAILED',
    reason: 'phase_a_failed',
    noOutcomeFieldsRead: true,
  };
  let phaseC = {
    status: 'NOT_RUN',
    reason: 'phase_a_or_phase_b_failed',
    evidenceLabel: 'EXPLORATORY_UNTRUSTED',
  };
  if (phaseA.status === 'PASS_DATA_CONTRACT') {
    phaseB = (options.signalRunner || runSignalFunnel)(rows);
    assertNoOutcomeFields(phaseB, 'phaseB');
    if (phaseB.status
      === 'PERMIT_EXPLORATORY_UNTRUSTED_TRAINING_REPLAY') {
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
  const combinedInputContractImplementationSha256 = sha256(
    Buffer.from(JSON.stringify({
      researchId: RESEARCH_ID,
      frozenContractSha256: FROZEN_CONTRACT_SHA256,
      manifestSha256,
      seriesSha256,
      scriptSha256,
      focusedTestSha256,
    })),
  );
  const phaseCAllowed =
    phaseA.status === 'PASS_DATA_CONTRACT'
    && phaseB.status
      === 'PERMIT_EXPLORATORY_UNTRUSTED_TRAINING_REPLAY';
  const finalStatus = phaseA.status === 'STOP_DATA_CONTRACT'
    ? 'STOP_DATA_CONTRACT'
    : phaseB.status === 'STOP_SIGNAL_INSTABILITY'
      ? 'STOP_SIGNAL_INSTABILITY'
      : phaseC.status;
  const report = {
    schemaVersion: 1,
    researchId: RESEARCH_ID,
    generatedAt: new Date().toISOString(),
    purpose:
      'Session-invariant EURUSD H1 24-hour failed-range-break reversion support screen with outcomes conditional on frozen A/B gates',
    finalStatus,
    frozenContract: FROZEN_CONTRACT,
    frozenContractSha256: FROZEN_CONTRACT_SHA256,
    permissions: {
      isolatedExploratoryOnly: true,
      phaseBAllowed: phaseA.status === 'PASS_DATA_CONTRACT',
      phaseCAllowed,
      outcomeFieldsRead: phaseCAllowed,
      sealedBoundaryRead: false,
      paperLiveBlocked: true,
      strategyLogicCreated: false,
      registryDefaultRuntimeChanged: false,
      tradingPermission: false,
    },
    dataIdentity: {
      cacheStoreDir: CACHE_STORE_DIR,
      manifestPath,
      manifestSha256,
      seriesSha256,
      combinedInputContractImplementationSha256,
      coverage: sanitizeCoverage(window?.coverage),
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
  report.outcomeAudit = assertReportOutcomePermissions(report);
  return report;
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
      const writeOnce = new Error(
        `Write-once report already exists: ${outputPath}`,
      );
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
  if (fs.existsSync(options.outputPath)) {
    throw new Error(`Write-once report already exists: ${options.outputPath}`);
  }
  const report = await runExploration();
  const written = writeOnceReport(options.outputPath, report);
  process.stdout.write(`${JSON.stringify({
    researchId: report.researchId,
    finalStatus: report.finalStatus,
    phaseA: report.phaseA.status,
    phaseB: report.phaseB.status,
    phaseC: report.phaseC.status,
    frozenContractSha256: report.frozenContractSha256,
    manifestSha256: report.dataIdentity.manifestSha256,
    seriesSha256: report.dataIdentity.seriesSha256,
    combinedInputContractImplementationSha256:
      report.dataIdentity.combinedInputContractImplementationSha256,
    outputPath: written.outputPath,
    outputSha256: written.sha256,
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
  CACHE_STORE_DIR,
  COST_SCENARIOS,
  DATA_FROM,
  DEFAULT_OUTPUT_PATH,
  DESIGN_WINDOW,
  EURUSD_POINT_SIZE,
  EXPLORATORY_ACCEPTANCE,
  FROZEN_CONTRACT,
  FROZEN_CONTRACT_SHA256,
  HOUR_MS,
  PERTURBATIONS,
  PHASE_A_GATES,
  PRE_HOLDOUT_TO,
  REFERENCE_REPLAY_PARAMETERS,
  RESEARCH_ID,
  SEALED_HOLDOUT_FROM,
  SIGNAL_GATES,
  SYMBOL,
  TEST_PATH,
  TIMEFRAME,
  TRAINING_REPLAY_CANDIDATES,
  VALIDATION_WINDOW,
  assertNoOutcomeFields,
  assertReportOutcomePermissions,
  assertRowsInsideHalfOpenRange,
  auditRows,
  baselineEvents,
  buildCandidateAtIndex,
  buildCausalIndicators,
  buildSignalFunnel,
  buildSimpleOneBarReversalEvents,
  buildSimpleRangeTouchReversionEvents,
  calculatePerformance,
  compareEventSets,
  cooldownAllows,
  evaluatePhaseA,
  evaluateReplayAcceptance,
  evaluateSignalGate,
  exactSequence,
  projectInputCandle,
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
