'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const RESEARCH_ID =
  'NAS100_H1_ADAPTIVE_TREND_PULLBACK_CONTINUATION_EXPLORATORY_20260727';
const SYMBOL = 'NAS100';
const TIMEFRAME = '1h';
const HOUR_MS = 60 * 60 * 1000;
const DATA_FROM = '2020-08-01T00:00:00.000Z';
const PRE_HOLDOUT_TO = '2026-01-01T00:00:00.000Z';
const SEALED_FROM = PRE_HOLDOUT_TO;
const CACHE_DIRECTORY = path.resolve(
  __dirname,
  '..',
  'data',
  'trading',
  'historical_candles',
  SYMBOL,
  TIMEFRAME,
);
const DEFAULT_OUTPUT_PATH = path.resolve(
  __dirname,
  '..',
  'reports',
  'nas100-h1-adaptive-trend-pullback-continuation-exploratory-20260727.json',
);
const TEST_PATH = path.resolve(
  __dirname,
  '..',
  'tests',
  'explore-nas100-h1-adaptive-trend-pullback-continuation.test.js',
);

function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  Object.values(value).forEach(deepFreeze);
  return Object.freeze(value);
}

const FROZEN_CONTRACT = deepFreeze({
  researchId: RESEARCH_ID,
  identityStatus: 'ISOLATED_EXPLORATORY_UNREGISTERED',
  input: {
    symbol: SYMBOL,
    timeframe: TIMEFRAME,
    halfOpen: {
      from: DATA_FROM,
      toExclusive: PRE_HOLDOUT_TO,
    },
    sealedFrom: SEALED_FROM,
    access:
      'open_only_manifest_chunks_overlapping_the_half_open_research_window',
    clock:
      'session_invariant_pair_order_and_exact_one_hour_deltas_only',
    labelShiftInvariant:
      'constant_bar_start_or_end_label_shift_cannot_change_signal_indices_or_directions',
    forbiddenAlignment: [
      'fixed_session',
      'timezone_selector',
      'nearest_neighbor',
      'forward_fill',
    ],
  },
  phaseA: {
    outcomeAccess: 'FORBIDDEN',
    requiredFields: ['time', 'open', 'high', 'low', 'close', 'spread'],
    gates: {
      structurallyValidRows: true,
      duplicateCount: 0,
      minimumRows: 20000,
      minimumCacheLabelMonths: 60,
      minimumExactConsecutiveH1Transitions: 15000,
    },
    failureStatus: 'STOP_DATA_CONTRACT',
  },
  phaseB: {
    outcomeAccess: 'FORBIDDEN',
    causalAvailability: 'current_complete_bar_and_earlier_only',
    featureContract: {
      fastEMA: 48,
      slowEMA: 192,
      slowEMASlopeBars: 24,
      atrPeriod: 14,
      atrMethod: 'wilder_reset_at_every_non_exact_H1_gap',
      emaMethod: 'recursive_close_EMA_reset_at_every_non_exact_H1_gap',
    },
    signalContract: {
      pullbackBars: 3,
      minimumCounterTrendBars: 2,
      fastEmaNeighborhoodAtr: 0.5,
      confirmationMinimumBodyToRange: 0.55,
      cooldownExactBars: 12,
      longRegime: 'EMA48_gt_EMA192_and_slow_EMA_24bar_slope_gt_0',
      shortRegime: 'EMA48_lt_EMA192_and_slow_EMA_24bar_slope_lt_0',
      pullback:
        'at_least_two_countertrend_bars_and_net_displacement_countertrend',
      preConfirmationClose:
        'last_pullback_close_remains_on_correct_EMA192_side',
      fastTouch:
        'at_least_one_pullback_bar_range_within_or_through_0_5_ATR_of_its_EMA48',
      confirmation:
        'trend_direction_bar_close_breaks_previous_high_or_low_and_body_to_range_gte_0_55',
      candidate:
        'next_exact_H1_timestamp_exists_but_candidate_OHLC_spread_is_forbidden_in_phase_B',
    },
    gates: {
      minimumIndependentEvents: 180,
      minimumMinorityDirectionEvents: 40,
      minimumEventMonths: 36,
      maximumSingleMonthShare: 0.08,
      maximumTopThreeMonthShare: 0.20,
      perturbationCountRatio: [0.65, 1.35],
      perturbationDirectionAgreement: 1.0,
      perturbationJaccard: 0.45,
      allPerturbationsRequired: true,
    },
    perturbations: [
      { id: 'fast_ema_36', fastEMA: 36 },
      { id: 'fast_ema_60', fastEMA: 60 },
      { id: 'slow_ema_144', slowEMA: 144 },
      { id: 'slow_ema_240', slowEMA: 240 },
      { id: 'pullback_bars_2', pullbackBars: 2 },
      { id: 'pullback_bars_4', pullbackBars: 4 },
      {
        id: 'confirmation_body_ratio_0_45',
        confirmationMinimumBodyToRange: 0.45,
      },
      {
        id: 'confirmation_body_ratio_0_65',
        confirmationMinimumBodyToRange: 0.65,
      },
    ],
    failureStatus: 'STOP_SIGNAL_INSTABILITY',
    rescueProhibition:
      'do_not_lower_gates_change_signal_or_window_after_observing_counts',
  },
  phaseC: {
    executionPermission:
      'ONLY_IF_PHASE_A_AND_ALL_PHASE_B_GATES_PASS_THEN_RUN_EXPLORATORY_UNTRUSTED',
    initialStatus: 'NOT_RUN',
    evidenceLabel: 'EXPLORATORY_UNTRUSTED',
    noFinalHoldoutClaim: true,
    windows: {
      design: {
        from: '2020-08-01T00:00:00.000Z',
        toExclusive: '2024-01-01T00:00:00.000Z',
      },
      orderedValidation: {
        from: '2024-01-01T00:00:00.000Z',
        toExclusive: '2026-01-01T00:00:00.000Z',
      },
      sealedFrom: SEALED_FROM,
    },
    entry: 'next_exact_H1_open',
    sameBarCollision: 'pessimistic_stop_first',
    baselineCost: {
      spreadSource: 'actual_entry_candle_spread',
      slippagePerSideIndexPoints: 0.5,
    },
    stressCost: {
      spreadMultiplier: 1.5,
      slippagePerSideIndexPoints: 1.0,
    },
    candidates: [1.2, 1.5].flatMap((stopATR) => (
      [1.5, 2.0].flatMap((targetR) => (
        [24, 48].map((maxHoldHours) => ({
          id: `stop${stopATR}_target${targetR}_hold${maxHoldHours}h`,
          stopATR,
          targetR,
          maxHoldHours,
        }))
      ))
    )),
    baselines: [
      'same_event_fixed_LONG',
      'same_event_fixed_SHORT',
      'same_event_seeded_random_direction',
      'simple_EMA48_EMA192_cross',
      'no_confirmation_pullback',
    ],
    acceptance: {
      minimumValidationTrades: 60,
      minimumValidationPF: 1.20,
      minimumValidationNetRExclusive: 0,
      maximumValidationDrawdownR: 15,
      requiredPositiveCalendarYears: [2024, 2025],
      minimumStressPF: 1.05,
      minimumStressNetR: 0,
      designValidationDirectionConsistent: true,
      allCandidatesAndBaselinesMustBeOutput: true,
      finalistSelection: 'FORBIDDEN',
    },
    mutationProhibition:
      'do_not_change_signal_gates_or_windows_from_phase_C_results',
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

const BASE_SIGNAL_PARAMETERS = deepFreeze({
  fastEMA: FROZEN_CONTRACT.phaseB.featureContract.fastEMA,
  slowEMA: FROZEN_CONTRACT.phaseB.featureContract.slowEMA,
  slowEMASlopeBars: FROZEN_CONTRACT.phaseB.featureContract.slowEMASlopeBars,
  atrPeriod: FROZEN_CONTRACT.phaseB.featureContract.atrPeriod,
  pullbackBars: FROZEN_CONTRACT.phaseB.signalContract.pullbackBars,
  minimumCounterTrendBars:
    FROZEN_CONTRACT.phaseB.signalContract.minimumCounterTrendBars,
  fastEmaNeighborhoodAtr:
    FROZEN_CONTRACT.phaseB.signalContract.fastEmaNeighborhoodAtr,
  confirmationMinimumBodyToRange:
    FROZEN_CONTRACT.phaseB.signalContract.confirmationMinimumBodyToRange,
  cooldownExactBars:
    FROZEN_CONTRACT.phaseB.signalContract.cooldownExactBars,
});

const OUTCOME_GOVERNANCE_KEYS = new Set([
  'outcomeAccess',
  'outcomeAudit',
  'noOutcomeFieldsRead',
]);

const OUTCOME_EXACT_KEYS = new Set([
  'pf',
  'pl',
  'pnl',
  'roi',
  'return',
  'profit',
  'loss',
  'reward',
  'mfe',
  'mae',
  'exit',
  'targethit',
  'stophit',
  'futureclose',
  'futureprice',
  'forwardprice',
  'nextbarclose',
  'nextcandleclose',
  'profitfactor',
  'netr',
  'grossr',
  'maxdrawdownr',
  'trades',
  'wins',
  'losses',
]);

function hashFile(filePath) {
  return sha256(fs.readFileSync(filePath));
}

function round(value, digits = 6) {
  if (!Number.isFinite(value)) return null;
  return Number(value.toFixed(digits));
}

function toEpoch(value) {
  const epoch = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(epoch) ? epoch : null;
}

function normalizeFieldName(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function isOutcomeField(field) {
  if (OUTCOME_GOVERNANCE_KEYS.has(String(field))) return false;
  const normalized = normalizeFieldName(field);
  if (!normalized) return false;
  if (OUTCOME_EXACT_KEYS.has(normalized)) return true;
  return normalized.includes('pnl')
    || normalized.includes('profit')
    || normalized.includes('loss')
    || normalized.includes('hitrate')
    || normalized.includes('winrate')
    || normalized.includes('expectancy')
    || normalized.includes('sharpe')
    || normalized.includes('sortino')
    || normalized.includes('drawdown')
    || normalized.includes('equity')
    || normalized.startsWith('exit')
    || normalized.includes('targethit')
    || normalized.includes('stophit')
    || normalized.includes('future')
    || normalized.includes('forward')
    || normalized.includes('nextbarclose')
    || normalized.includes('nextcandleclose')
    || normalized.includes('reward')
    || normalized.includes('return')
    || normalized === 'pf'
    || normalized === 'pl'
    || normalized === 'roi'
    || normalized === 'mfe'
    || normalized === 'mae';
}

function assertNoOutcomeFields(value, trail = '$') {
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertNoOutcomeFields(item, `${trail}[${index}]`));
    return true;
  }
  if (!value || typeof value !== 'object') return true;
  for (const [key, child] of Object.entries(value)) {
    if (isOutcomeField(key)) {
      throw new Error(`forbidden outcome field at ${trail}.${key}`);
    }
    assertNoOutcomeFields(child, `${trail}.${key}`);
  }
  return true;
}

function assertReportOutcomePermissions(report) {
  const phaseARan = report.phaseA?.status === 'PASS_PHASE_A';
  const phaseBRan =
    report.phaseB?.status === 'PASS_PHASE_B';
  const phaseCRan =
    report.phaseC?.status === FROZEN_CONTRACT.phaseC.evidenceLabel;
  if (phaseCRan && (!phaseARan || !phaseBRan)) {
    throw new Error('Phase C outcomes present without Phase A and Phase B permission');
  }
  if (!phaseCRan && report.phaseC?.candidateRows) {
    throw new Error('Phase C candidate outcomes present while replay is not permitted');
  }

  const visit = (value, trail) => {
    if (trail === '$.frozenContract.phaseC') return;
    if (phaseCRan && trail === '$.phaseC') return;
    if (Array.isArray(value)) {
      value.forEach((item, index) => visit(item, `${trail}[${index}]`));
      return;
    }
    if (!value || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
      if (isOutcomeField(key)) {
        throw new Error(`outcome field outside permitted Phase C at ${trail}.${key}`);
      }
      visit(child, `${trail}.${key}`);
    }
  };
  visit(report, '$');
  return {
    passed: true,
    phaseCOutcomeScope:
      phaseCRan ? 'PERMITTED_EXPLORATORY_UNTRUSTED_ONLY' : 'NOT_OPENED',
  };
}

function projectCandle(row) {
  return {
    time: String(row.time),
    open: Number(row.open),
    high: Number(row.high),
    low: Number(row.low),
    close: Number(row.close),
    spread: Number(row.spread),
  };
}

function auditRows(
  rows,
  from = DATA_FROM,
  toExclusive = PRE_HOLDOUT_TO,
) {
  const fromEpoch = toEpoch(from);
  const toEpochExclusive = toEpoch(toExclusive);
  const audit = {
    count: rows.length,
    first: rows[0]?.time || null,
    last: rows.at(-1)?.time || null,
    invalidTimeCount: 0,
    outsideFrozenRangeCount: 0,
    duplicateCount: 0,
    outOfOrderCount: 0,
    missingRequiredFieldCount: 0,
    invalidGeometryCount: 0,
    invalidSpreadCount: 0,
  };
  const seen = new Set();
  let previousEpoch = null;
  for (const row of rows) {
    const epoch = toEpoch(row.time);
    if (epoch == null) audit.invalidTimeCount += 1;
    if (epoch == null || epoch < fromEpoch || epoch >= toEpochExclusive) {
      audit.outsideFrozenRangeCount += 1;
    }
    if (seen.has(epoch)) audit.duplicateCount += 1;
    seen.add(epoch);
    if (previousEpoch != null && epoch <= previousEpoch) audit.outOfOrderCount += 1;
    previousEpoch = epoch;
    if (['open', 'high', 'low', 'close', 'spread']
      .some((field) => !Number.isFinite(Number(row[field])))) {
      audit.missingRequiredFieldCount += 1;
      continue;
    }
    const open = Number(row.open);
    const high = Number(row.high);
    const low = Number(row.low);
    const close = Number(row.close);
    const spread = Number(row.spread);
    if (!(open > 0 && high > 0 && low > 0 && close > 0)
      || high < Math.max(open, close)
      || low > Math.min(open, close)
      || high < low) {
      audit.invalidGeometryCount += 1;
    }
    if (spread < 0) audit.invalidSpreadCount += 1;
  }
  audit.passed = [
    audit.count > 0,
    audit.invalidTimeCount === 0,
    audit.outsideFrozenRangeCount === 0,
    audit.duplicateCount === 0,
    audit.outOfOrderCount === 0,
    audit.missingRequiredFieldCount === 0,
    audit.invalidGeometryCount === 0,
    audit.invalidSpreadCount === 0,
  ].every(Boolean);
  return audit;
}

function overlapsChunk(chunk, fromEpoch, toEpochExclusive) {
  const chunkFrom = toEpoch(chunk?.from);
  const chunkTo = toEpoch(chunk?.to);
  return chunkFrom != null
    && chunkTo != null
    && chunkFrom < toEpochExclusive
    && chunkTo >= fromEpoch;
}

function rangeOverlapsHalfOpen(range, fromEpoch, toEpochExclusive) {
  const rangeFrom = toEpoch(range?.from);
  const rangeTo = toEpoch(range?.to);
  return rangeFrom != null
    && rangeTo != null
    && rangeFrom < toEpochExclusive
    && rangeTo > fromEpoch;
}

function loadCache({
  cacheDirectory = CACHE_DIRECTORY,
  from = DATA_FROM,
  toExclusive = PRE_HOLDOUT_TO,
} = {}) {
  const manifestPath = path.join(cacheDirectory, 'manifest.json');
  const manifestBuffer = fs.readFileSync(manifestPath);
  const manifest = JSON.parse(manifestBuffer.toString('utf8'));
  if (manifest.symbol !== SYMBOL || manifest.timeframe !== TIMEFRAME) {
    throw new Error(
      `Manifest identity mismatch: ${manifest.symbol}/${manifest.timeframe}`,
    );
  }
  const fromEpoch = toEpoch(from);
  const toEpochExclusive = toEpoch(toExclusive);
  const chunks = Object.values(manifest.chunks || {})
    .filter((chunk) => overlapsChunk(chunk, fromEpoch, toEpochExclusive))
    .sort((left, right) => toEpoch(left.from) - toEpoch(right.from));
  const openedChunkFiles = [];
  const rows = [];
  for (const chunk of chunks) {
    if (toEpoch(chunk.to) >= toEpochExclusive) {
      throw new Error(
        `Chunk crosses sealed boundary and cannot be opened: ${chunk.file}`,
      );
    }
    const filePath = path.join(cacheDirectory, chunk.file);
    const payload = JSON.parse(zlib.gunzipSync(fs.readFileSync(filePath)).toString('utf8'));
    if (!Array.isArray(payload)) throw new Error(`Invalid chunk payload: ${filePath}`);
    openedChunkFiles.push(chunk.file);
    for (const rawRow of payload) {
      const epoch = toEpoch(rawRow.time);
      if (epoch >= fromEpoch && epoch < toEpochExclusive) {
        rows.push(projectCandle(rawRow));
      }
    }
  }
  const audit = auditRows(rows, from, toExclusive);
  const manifestFailedRanges = (manifest.failedRanges || []).map((range) => ({
    from: range.from,
    to: range.to,
    reason: range.reason,
    attemptCount: range.attemptCount,
  }));
  const overlappingFailedRanges = manifestFailedRanges.filter(
    (range) => rangeOverlapsHalfOpen(range, fromEpoch, toEpochExclusive),
  );
  const seriesSha256 = sha256(Buffer.from(rows.map((row) => (
    [
      row.time,
      row.open,
      row.high,
      row.low,
      row.close,
      row.spread,
    ].join('|')
  )).join('\n')));
  return {
    manifestPath,
    manifest,
    manifestSha256: sha256(manifestBuffer),
    openedChunkFiles,
    rows,
    audit,
    seriesSha256,
    manifestFailedRanges,
    overlappingFailedRanges,
  };
}

function buildSeriesStructure(rows) {
  const epochs = rows.map((row) => toEpoch(row.time));
  const gapBefore = rows.map((row, index) => (
    index > 0 && epochs[index] - epochs[index - 1] !== HOUR_MS ? 1 : 0
  ));
  const gapPrefix = new Array(rows.length + 1).fill(0);
  const segmentId = new Array(rows.length).fill(0);
  const segmentOffset = new Array(rows.length).fill(0);
  const gaps = [];
  let currentSegment = 0;
  let currentOffset = 0;
  for (let index = 0; index < rows.length; index += 1) {
    if (gapBefore[index]) {
      currentSegment += 1;
      currentOffset = 0;
      const deltaHours = (epochs[index] - epochs[index - 1]) / HOUR_MS;
      gaps.push({
        previousTime: rows[index - 1].time,
        currentTime: rows[index].time,
        deltaHours: round(deltaHours),
        missingHourSlots: Number.isInteger(deltaHours)
          ? Math.max(0, deltaHours - 1)
          : null,
      });
    }
    segmentId[index] = currentSegment;
    segmentOffset[index] = currentOffset;
    currentOffset += 1;
    gapPrefix[index + 1] = gapPrefix[index] + gapBefore[index];
  }
  return {
    epochs,
    gapBefore,
    gapPrefix,
    segmentId,
    segmentOffset,
    gapCount: gaps.length,
    exactConsecutiveH1Transitions:
      Math.max(0, rows.length - 1 - gaps.length),
    gaps,
  };
}

function exactH1Window(structure, startIndex, endIndex) {
  if (startIndex < 0
    || endIndex >= structure.epochs.length
    || endIndex < startIndex) {
    return false;
  }
  if (startIndex === endIndex) return true;
  return structure.gapPrefix[endIndex + 1]
    - structure.gapPrefix[startIndex + 1] === 0;
}

function trueRange(rows, structure, index) {
  const row = rows[index];
  const highLow = Number(row.high) - Number(row.low);
  if (index === 0 || structure.gapBefore[index]) return highLow;
  const previousClose = Number(rows[index - 1].close);
  return Math.max(
    highLow,
    Math.abs(Number(row.high) - previousClose),
    Math.abs(Number(row.low) - previousClose),
  );
}

function normalizeSignalParameters(overrides = {}) {
  return Object.freeze({
    ...BASE_SIGNAL_PARAMETERS,
    ...overrides,
  });
}

function buildFeatureRows(
  rows,
  structure = buildSeriesStructure(rows),
  parameterOverrides = {},
  throughIndex = rows.length - 1,
) {
  const parameters = normalizeSignalParameters(parameterOverrides);
  const features = new Array(rows.length).fill(null);
  const fastAlpha = 2 / (parameters.fastEMA + 1);
  const slowAlpha = 2 / (parameters.slowEMA + 1);
  let fastRaw = null;
  let slowRaw = null;
  let atr = null;
  let seedTrueRanges = [];
  const lastIndex = Math.min(rows.length - 1, throughIndex);
  for (let index = 0; index <= lastIndex; index += 1) {
    const reset = index === 0 || structure.gapBefore[index];
    const close = Number(rows[index].close);
    const range = trueRange(rows, structure, index);
    if (reset) {
      fastRaw = close;
      slowRaw = close;
      atr = null;
      seedTrueRanges = [range];
    } else {
      fastRaw += fastAlpha * (close - fastRaw);
      slowRaw += slowAlpha * (close - slowRaw);
      if (structure.segmentOffset[index] < parameters.atrPeriod) {
        seedTrueRanges.push(range);
        if (structure.segmentOffset[index] === parameters.atrPeriod - 1) {
          atr = seedTrueRanges.reduce((sum, value) => sum + value, 0)
            / parameters.atrPeriod;
        }
      } else {
        atr = (
          atr * (parameters.atrPeriod - 1) + range
        ) / parameters.atrPeriod;
      }
    }
    const fastReady =
      structure.segmentOffset[index] >= parameters.fastEMA - 1;
    const slowReady =
      structure.segmentOffset[index] >= parameters.slowEMA - 1;
    features[index] = {
      segmentId: structure.segmentId[index],
      segmentOffset: structure.segmentOffset[index],
      fastRaw,
      slowRaw,
      fastEMA: fastReady ? fastRaw : null,
      slowEMA: slowReady ? slowRaw : null,
      slowSlope: null,
      atr,
    };
    const slopeReferenceIndex = index - parameters.slowEMASlopeBars;
    if (slowReady
      && slopeReferenceIndex >= 0
      && structure.segmentId[slopeReferenceIndex] === structure.segmentId[index]
      && features[slopeReferenceIndex]?.slowEMA != null) {
      features[index].slowSlope =
        (slowRaw - features[slopeReferenceIndex].slowEMA)
        / parameters.slowEMASlopeBars;
    }
  }
  return { parameters, features };
}

function candleDistanceToLevel(row, level) {
  const low = Number(row.low);
  const high = Number(row.high);
  if (level >= low && level <= high) return 0;
  return Math.min(Math.abs(low - level), Math.abs(high - level));
}

function detectRegime(feature) {
  if (!feature
    || !Number.isFinite(feature.fastEMA)
    || !Number.isFinite(feature.slowEMA)
    || !Number.isFinite(feature.slowSlope)
    || !Number.isFinite(feature.atr)
    || feature.atr <= 0) {
    return null;
  }
  if (feature.fastEMA > feature.slowEMA && feature.slowSlope > 0) return 'LONG';
  if (feature.fastEMA < feature.slowEMA && feature.slowSlope < 0) return 'SHORT';
  return null;
}

function evaluateSignalAtIndex({
  rows,
  structure,
  features,
  confirmationIndex,
  parameters,
}) {
  const candidateIndex = confirmationIndex + 1;
  const pullbackStart = confirmationIndex - parameters.pullbackBars;
  if (pullbackStart < 0
    || candidateIndex >= rows.length
    || !exactH1Window(structure, pullbackStart, candidateIndex)) {
    return { status: 'reject', reason: 'missing_exact_sequence' };
  }
  const feature = features[confirmationIndex];
  const direction = detectRegime(feature);
  if (!direction) return { status: 'reject', reason: 'regime' };
  const pullbackIndices = Array.from(
    { length: parameters.pullbackBars },
    (_, offset) => pullbackStart + offset,
  );
  const counterTrendBars = pullbackIndices.filter((index) => {
    const row = rows[index];
    return direction === 'LONG'
      ? Number(row.close) < Number(row.open)
      : Number(row.close) > Number(row.open);
  }).length;
  if (counterTrendBars < parameters.minimumCounterTrendBars) {
    return { status: 'reject', reason: 'countertrend_bar_count' };
  }
  const firstPullback = rows[pullbackStart];
  const lastPullbackIndex = confirmationIndex - 1;
  const lastPullback = rows[lastPullbackIndex];
  const netDisplacement =
    Number(lastPullback.close) - Number(firstPullback.open);
  if ((direction === 'LONG' && netDisplacement >= 0)
    || (direction === 'SHORT' && netDisplacement <= 0)) {
    return { status: 'reject', reason: 'pullback_net_displacement' };
  }
  const lastFeature = features[lastPullbackIndex];
  if (!lastFeature || !Number.isFinite(lastFeature.slowEMA)) {
    return { status: 'reject', reason: 'preconfirmation_feature_warmup' };
  }
  const preCloseCorrectSide = direction === 'LONG'
    ? Number(lastPullback.close) > lastFeature.slowEMA
    : Number(lastPullback.close) < lastFeature.slowEMA;
  if (!preCloseCorrectSide) {
    return { status: 'reject', reason: 'preconfirmation_slow_side' };
  }
  const touchedFastNeighborhood = pullbackIndices.some((index) => {
    const rowFeature = features[index];
    if (!rowFeature
      || !Number.isFinite(rowFeature.fastEMA)
      || !Number.isFinite(rowFeature.atr)
      || rowFeature.atr <= 0) {
      return false;
    }
    return candleDistanceToLevel(rows[index], rowFeature.fastEMA)
      <= parameters.fastEmaNeighborhoodAtr * rowFeature.atr;
  });
  if (!touchedFastNeighborhood) {
    return { status: 'reject', reason: 'fast_ema_neighborhood' };
  }
  const confirmation = rows[confirmationIndex];
  const confirmationRange =
    Number(confirmation.high) - Number(confirmation.low);
  const confirmationBody =
    Math.abs(Number(confirmation.close) - Number(confirmation.open));
  if (!(confirmationRange > 0)
    || confirmationBody / confirmationRange
      < parameters.confirmationMinimumBodyToRange) {
    return { status: 'reject', reason: 'confirmation_body_ratio' };
  }
  const confirmationDirectionPass = direction === 'LONG'
    ? Number(confirmation.close) > Number(confirmation.open)
      && Number(confirmation.close) > Number(lastPullback.high)
    : Number(confirmation.close) < Number(confirmation.open)
      && Number(confirmation.close) < Number(lastPullback.low);
  if (!confirmationDirectionPass) {
    return { status: 'reject', reason: 'confirmation_break' };
  }
  const candidate = rows[candidateIndex];
  return {
    status: 'candidate',
    event: {
      id: `${candidate.time}|${direction}`,
      candidateTime: candidate.time,
      candidateIndex,
      cacheLabelMonth: candidate.time.slice(0, 7),
      direction,
      confirmationTime: confirmation.time,
      confirmationIndex,
      atrAtConfirmation: round(feature.atr),
      formationContract:
        'candidate_exists_on_next_exact_H1_timestamp_without_phase_B_price_access',
    },
  };
}

function cooldownAllows(lastAcceptedIndex, candidateIndex, cooldownExactBars) {
  return lastAcceptedIndex == null
    || candidateIndex - lastAcceptedIndex >= cooldownExactBars;
}

function summarizeEvents(events) {
  const directionCounts = { LONG: 0, SHORT: 0 };
  const monthCounts = {};
  for (const event of events) {
    directionCounts[event.direction] += 1;
    monthCounts[event.cacheLabelMonth] =
      (monthCounts[event.cacheLabelMonth] || 0) + 1;
  }
  const counts = Object.values(monthCounts).sort((left, right) => right - left);
  const eventCount = events.length;
  return {
    eventCount,
    directionCounts,
    minorityDirectionEvents: Math.min(
      directionCounts.LONG,
      directionCounts.SHORT,
    ),
    monthCounts,
    eventMonths: Object.keys(monthCounts).length,
    maximumSingleMonthShare:
      eventCount ? counts[0] / eventCount : 0,
    topThreeMonthShare:
      eventCount
        ? counts.slice(0, 3).reduce((sum, value) => sum + value, 0) / eventCount
        : 0,
  };
}

function buildSignalFunnel(rows, parameterOverrides = {}) {
  const structure = buildSeriesStructure(rows);
  const builtFeatures = buildFeatureRows(
    rows,
    structure,
    parameterOverrides,
  );
  const { parameters, features } = builtFeatures;
  const events = [];
  const rejectionCounts = {};
  let lastAcceptedIndex = null;
  let rawCandidatesBeforeCooldown = 0;
  const increment = (reason) => {
    rejectionCounts[reason] = (rejectionCounts[reason] || 0) + 1;
  };
  for (let confirmationIndex = 0;
    confirmationIndex + 1 < rows.length;
    confirmationIndex += 1) {
    const evaluated = evaluateSignalAtIndex({
      rows,
      structure,
      features,
      confirmationIndex,
      parameters,
    });
    if (evaluated.status !== 'candidate') {
      increment(evaluated.reason);
      continue;
    }
    rawCandidatesBeforeCooldown += 1;
    if (!cooldownAllows(
      lastAcceptedIndex,
      evaluated.event.candidateIndex,
      parameters.cooldownExactBars,
    )) {
      increment('cooldown');
      continue;
    }
    events.push(evaluated.event);
    lastAcceptedIndex = evaluated.event.candidateIndex;
  }
  const summary = summarizeEvents(events);
  const funnel = {
    parameters,
    gapCount: structure.gapCount,
    rawCandidatesBeforeCooldown,
    rejectionCounts,
    ...summary,
    maximumSingleMonthShare: round(summary.maximumSingleMonthShare),
    topThreeMonthShare: round(summary.topThreeMonthShare),
    events,
  };
  assertNoOutcomeFields(funnel);
  return funnel;
}

function compareEventSets(referenceEvents, candidateEvents) {
  const reference = new Map(
    referenceEvents.map((event) => [event.candidateTime, event]),
  );
  const candidate = new Map(
    candidateEvents.map((event) => [event.candidateTime, event]),
  );
  const shared = [...reference.keys()].filter((time) => candidate.has(time));
  const union = new Set([...reference.keys(), ...candidate.keys()]);
  const directionMatches = shared.filter(
    (time) => reference.get(time).direction === candidate.get(time).direction,
  ).length;
  return {
    referenceCount: reference.size,
    candidateCount: candidate.size,
    countRatio: reference.size ? round(candidate.size / reference.size) : null,
    sharedTimes: shared.length,
    directionAgreement: shared.length
      ? round(directionMatches / shared.length)
      : 0,
    jaccard: union.size ? round(shared.length / union.size) : 0,
  };
}

function evaluatePhaseBGate(
  baseline,
  perturbationRows,
  gates = FROZEN_CONTRACT.phaseB.gates,
) {
  const distributionChecks = {
    minimumIndependentEvents:
      baseline.eventCount >= gates.minimumIndependentEvents,
    minimumMinorityDirectionEvents:
      baseline.minorityDirectionEvents >= gates.minimumMinorityDirectionEvents,
    minimumEventMonths:
      baseline.eventMonths >= gates.minimumEventMonths,
    maximumSingleMonthShare:
      baseline.maximumSingleMonthShare <= gates.maximumSingleMonthShare,
    maximumTopThreeMonthShare:
      baseline.topThreeMonthShare <= gates.maximumTopThreeMonthShare,
  };
  const stabilityChecks = perturbationRows.map((row) => {
    const checks = {
      countRatio:
        Number.isFinite(row.comparison.countRatio)
        && row.comparison.countRatio >= gates.perturbationCountRatio[0]
        && row.comparison.countRatio <= gates.perturbationCountRatio[1],
      directionAgreement:
        row.comparison.directionAgreement === gates.perturbationDirectionAgreement,
      jaccard:
        row.comparison.jaccard >= gates.perturbationJaccard,
    };
    return {
      id: row.id,
      ...checks,
      passes: Object.values(checks).every(Boolean),
    };
  });
  const distributionPass = Object.values(distributionChecks).every(Boolean);
  const stabilityPass =
    stabilityChecks.length === FROZEN_CONTRACT.phaseB.perturbations.length
    && stabilityChecks.every((row) => row.passes);
  return {
    status: distributionPass && stabilityPass
      ? 'PASS_PHASE_B'
      : FROZEN_CONTRACT.phaseB.failureStatus,
    distributionChecks,
    stabilityChecks,
    distributionPass,
    stabilityPass,
  };
}

function runPhaseA(input) {
  const structure = buildSeriesStructure(input.rows);
  const cacheLabelMonths = new Set(
    input.rows.map((row) => row.time.slice(0, 7)),
  ).size;
  const gates = FROZEN_CONTRACT.phaseA.gates;
  const checks = {
    structurallyValidRows: input.audit.passed === gates.structurallyValidRows,
    duplicateCount: input.audit.duplicateCount === gates.duplicateCount,
    minimumRows: input.rows.length >= gates.minimumRows,
    minimumCacheLabelMonths: cacheLabelMonths >= gates.minimumCacheLabelMonths,
    minimumExactConsecutiveH1Transitions:
      structure.exactConsecutiveH1Transitions
      >= gates.minimumExactConsecutiveH1Transitions,
  };
  const passed = Object.values(checks).every(Boolean);
  const evidence = {
    status: passed ? 'PASS_PHASE_A' : FROZEN_CONTRACT.phaseA.failureStatus,
    gates,
    checks,
    rowCount: input.rows.length,
    cacheLabelMonths,
    exactConsecutiveH1Transitions:
      structure.exactConsecutiveH1Transitions,
    gapCount: structure.gapCount,
    gaps: structure.gaps,
    audit: input.audit,
    manifestFailedRangeCount: input.manifestFailedRanges.length,
    overlappingFailedRangeCount: input.overlappingFailedRanges.length,
    overlappingFailedRanges: input.overlappingFailedRanges,
    noOutcomeFieldsRead: true,
  };
  assertNoOutcomeFields(evidence);
  return { evidence, structure };
}

function runPhaseB(rows) {
  const baseline = buildSignalFunnel(rows);
  const perturbationRows = FROZEN_CONTRACT.phaseB.perturbations.map(
    (perturbation) => {
      const overrides = Object.fromEntries(
        Object.entries(perturbation).filter(([key]) => key !== 'id'),
      );
      const funnel = buildSignalFunnel(rows, overrides);
      return {
        id: perturbation.id,
        changedFields: overrides,
        parameters: funnel.parameters,
        summary: {
          eventCount: funnel.eventCount,
          directionCounts: funnel.directionCounts,
          minorityDirectionEvents: funnel.minorityDirectionEvents,
          eventMonths: funnel.eventMonths,
          maximumSingleMonthShare: funnel.maximumSingleMonthShare,
          topThreeMonthShare: funnel.topThreeMonthShare,
        },
        comparison: compareEventSets(baseline.events, funnel.events),
        events: funnel.events,
      };
    },
  );
  const gate = evaluatePhaseBGate(baseline, perturbationRows);
  const evidence = {
    status: gate.status,
    contracts: {
      sessionInvariant: true,
      orderOnly: true,
      candidatePriceRead: false,
      commonConstantLabelShiftChangesSignal: false,
      perturbationRebuild:
        'full_features_signal_candidate_and_cooldown_rebuild',
    },
    gates: FROZEN_CONTRACT.phaseB.gates,
    baseline,
    perturbationRows,
    gate,
    noOutcomeFieldsRead: true,
  };
  assertNoOutcomeFields(evidence);
  return evidence;
}

function resolveTradePath({
  rows,
  structure = buildSeriesStructure(rows),
  entryIndex,
  direction,
  stopDistance,
  targetR,
  maxHoldBars,
  toExclusiveEpoch = Infinity,
}) {
  if (!(stopDistance > 0) || entryIndex < 0 || entryIndex >= rows.length) {
    throw new Error('Invalid replay entry or stop distance');
  }
  const entry = rows[entryIndex];
  const entryPrice = Number(entry.open);
  const stopPrice = direction === 'LONG'
    ? entryPrice - stopDistance
    : entryPrice + stopDistance;
  const targetPrice = direction === 'LONG'
    ? entryPrice + targetR * stopDistance
    : entryPrice - targetR * stopDistance;
  let lastIndex = entryIndex;
  for (let offset = 0; offset < maxHoldBars; offset += 1) {
    const index = entryIndex + offset;
    if (index >= rows.length || toEpoch(rows[index].time) >= toExclusiveEpoch) break;
    if (index > entryIndex && structure.gapBefore[index]) break;
    const row = rows[index];
    lastIndex = index;
    const stopHit = direction === 'LONG'
      ? Number(row.low) <= stopPrice
      : Number(row.high) >= stopPrice;
    const targetHit = direction === 'LONG'
      ? Number(row.high) >= targetPrice
      : Number(row.low) <= targetPrice;
    if (stopHit) {
      return {
        grossR: -1,
        exitIndex: index,
        exitTime: row.time,
        exitReason: targetHit ? 'same_bar_stop_first' : 'stop',
        sameBarCollision: targetHit,
      };
    }
    if (targetHit) {
      return {
        grossR: targetR,
        exitIndex: index,
        exitTime: row.time,
        exitReason: 'target',
        sameBarCollision: false,
      };
    }
  }
  const lastRow = rows[lastIndex];
  const grossR = direction === 'LONG'
    ? (Number(lastRow.close) - entryPrice) / stopDistance
    : (entryPrice - Number(lastRow.close)) / stopDistance;
  return {
    grossR,
    exitIndex: lastIndex,
    exitTime: lastRow.time,
    exitReason: 'time_or_gap',
    sameBarCollision: false,
  };
}

function costPoints(entryRow, costContract) {
  return Number(entryRow.spread) * Number(costContract.spreadMultiplier ?? 1)
    + 2 * Number(costContract.slippagePerSideIndexPoints);
}

function summarizeTrades(trades) {
  const netValues = trades.map((trade) => trade.netR);
  const grossPositive = netValues
    .filter((value) => value > 0)
    .reduce((sum, value) => sum + value, 0);
  const grossNegative = -netValues
    .filter((value) => value < 0)
    .reduce((sum, value) => sum + value, 0);
  let cumulative = 0;
  let peak = 0;
  let maxDrawdownR = 0;
  const calendarYears = {};
  const directionRows = { LONG: [], SHORT: [] };
  for (const trade of trades) {
    cumulative += trade.netR;
    peak = Math.max(peak, cumulative);
    maxDrawdownR = Math.max(maxDrawdownR, peak - cumulative);
    const year = trade.entryTime.slice(0, 4);
    if (!calendarYears[year]) calendarYears[year] = { trades: 0, netR: 0 };
    calendarYears[year].trades += 1;
    calendarYears[year].netR += trade.netR;
    directionRows[trade.direction].push(trade.netR);
  }
  for (const row of Object.values(calendarYears)) row.netR = round(row.netR);
  return {
    trades: trades.length,
    profitFactor: grossNegative > 0 ? round(grossPositive / grossNegative) : null,
    netR: round(netValues.reduce((sum, value) => sum + value, 0)),
    averageR: trades.length
      ? round(netValues.reduce((sum, value) => sum + value, 0) / trades.length)
      : null,
    maxDrawdownR: round(maxDrawdownR),
    calendarYears,
    directions: Object.fromEntries(
      Object.entries(directionRows).map(([direction, values]) => [
        direction,
        {
          trades: values.length,
          netR: round(values.reduce((sum, value) => sum + value, 0)),
        },
      ]),
    ),
  };
}

function replayEvents({
  rows,
  structure,
  events,
  candidate,
  costContract,
  fromEpoch,
  toExclusiveEpoch,
}) {
  const trades = [];
  for (const event of events) {
    const entryEpoch = toEpoch(event.candidateTime);
    if (entryEpoch < fromEpoch || entryEpoch >= toExclusiveEpoch) continue;
    const entryIndex = event.candidateIndex;
    const entryRow = rows[entryIndex];
    if (!entryRow || toEpoch(entryRow.time) !== entryEpoch) continue;
    const stopDistance = Number(event.atrAtConfirmation) * candidate.stopATR;
    if (!(stopDistance > 0)) continue;
    const pathResult = resolveTradePath({
      rows,
      structure,
      entryIndex,
      direction: event.direction,
      stopDistance,
      targetR: candidate.targetR,
      maxHoldBars: candidate.maxHoldHours,
      toExclusiveEpoch,
    });
    const transactionCostR = costPoints(entryRow, costContract) / stopDistance;
    trades.push({
      eventId: event.id,
      entryTime: entryRow.time,
      direction: event.direction,
      exitTime: pathResult.exitTime,
      exitReason: pathResult.exitReason,
      sameBarCollision: pathResult.sameBarCollision,
      grossR: round(pathResult.grossR),
      transactionCostR: round(transactionCostR),
      netR: round(pathResult.grossR - transactionCostR),
    });
  }
  return {
    summary: summarizeTrades(trades),
    tradeSetSha256: sha256(Buffer.from(JSON.stringify(trades))),
    trades,
  };
}

function replaceEventDirection(events, directionForEvent) {
  return events.map((event, index) => {
    const direction = directionForEvent(event, index);
    return {
      ...event,
      id: `${event.candidateTime}|${direction}`,
      direction,
    };
  });
}

function seededDirection(event) {
  const digest = sha256(Buffer.from(`${RESEARCH_ID}|${event.candidateTime}`));
  return Number.parseInt(digest.slice(0, 8), 16) % 2 === 0 ? 'LONG' : 'SHORT';
}

function buildSimpleEmaCrossEvents(rows) {
  const structure = buildSeriesStructure(rows);
  const { features } = buildFeatureRows(rows, structure);
  const events = [];
  let lastAcceptedIndex = null;
  for (let index = 1; index + 1 < rows.length; index += 1) {
    if (!exactH1Window(structure, index - 1, index + 1)) continue;
    const previous = features[index - 1];
    const current = features[index];
    if (!previous || !current
      || !Number.isFinite(previous.fastEMA)
      || !Number.isFinite(previous.slowEMA)
      || !Number.isFinite(current.fastEMA)
      || !Number.isFinite(current.slowEMA)
      || !Number.isFinite(current.atr)) {
      continue;
    }
    let direction = null;
    if (previous.fastEMA <= previous.slowEMA
      && current.fastEMA > current.slowEMA) direction = 'LONG';
    if (previous.fastEMA >= previous.slowEMA
      && current.fastEMA < current.slowEMA) direction = 'SHORT';
    if (!direction) continue;
    const candidateIndex = index + 1;
    if (!cooldownAllows(
      lastAcceptedIndex,
      candidateIndex,
      BASE_SIGNAL_PARAMETERS.cooldownExactBars,
    )) continue;
    const candidateTime = rows[candidateIndex].time;
    events.push({
      id: `${candidateTime}|${direction}`,
      candidateTime,
      candidateIndex,
      cacheLabelMonth: candidateTime.slice(0, 7),
      direction,
      confirmationTime: rows[index].time,
      confirmationIndex: index,
      atrAtConfirmation: round(current.atr),
      formationContract: 'simple_EMA_cross_baseline',
    });
    lastAcceptedIndex = candidateIndex;
  }
  return events;
}

function buildNoConfirmationPullbackEvents(rows) {
  const structure = buildSeriesStructure(rows);
  const { features, parameters } = buildFeatureRows(rows, structure);
  const events = [];
  let lastAcceptedIndex = null;
  for (let setupIndex = parameters.pullbackBars - 1;
    setupIndex + 1 < rows.length;
    setupIndex += 1) {
    const startIndex = setupIndex - parameters.pullbackBars + 1;
    const candidateIndex = setupIndex + 1;
    if (!exactH1Window(structure, startIndex, candidateIndex)) continue;
    const feature = features[setupIndex];
    const direction = detectRegime(feature);
    if (!direction) continue;
    const indices = Array.from(
      { length: parameters.pullbackBars },
      (_, offset) => startIndex + offset,
    );
    const counterCount = indices.filter((index) => (
      direction === 'LONG'
        ? Number(rows[index].close) < Number(rows[index].open)
        : Number(rows[index].close) > Number(rows[index].open)
    )).length;
    if (counterCount < parameters.minimumCounterTrendBars) continue;
    const net = Number(rows[setupIndex].close) - Number(rows[startIndex].open);
    if ((direction === 'LONG' && net >= 0)
      || (direction === 'SHORT' && net <= 0)) continue;
    const correctSlowSide = direction === 'LONG'
      ? Number(rows[setupIndex].close) > feature.slowEMA
      : Number(rows[setupIndex].close) < feature.slowEMA;
    if (!correctSlowSide) continue;
    const touches = indices.some((index) => {
      const rowFeature = features[index];
      return rowFeature
        && Number.isFinite(rowFeature.fastEMA)
        && Number.isFinite(rowFeature.atr)
        && candleDistanceToLevel(rows[index], rowFeature.fastEMA)
          <= parameters.fastEmaNeighborhoodAtr * rowFeature.atr;
    });
    if (!touches
      || !cooldownAllows(
        lastAcceptedIndex,
        candidateIndex,
        parameters.cooldownExactBars,
      )) continue;
    const candidateTime = rows[candidateIndex].time;
    events.push({
      id: `${candidateTime}|${direction}`,
      candidateTime,
      candidateIndex,
      cacheLabelMonth: candidateTime.slice(0, 7),
      direction,
      confirmationTime: rows[setupIndex].time,
      confirmationIndex: setupIndex,
      atrAtConfirmation: round(feature.atr),
      formationContract: 'no_confirmation_pullback_baseline',
    });
    lastAcceptedIndex = candidateIndex;
  }
  return events;
}

function replayWindowBundle({
  rows,
  structure,
  events,
  candidate,
  from,
  toExclusive,
}) {
  const fromEpoch = toEpoch(from);
  const toExclusiveEpoch = toEpoch(toExclusive);
  const baseline = replayEvents({
    rows,
    structure,
    events,
    candidate,
    costContract: {
      spreadMultiplier: 1,
      slippagePerSideIndexPoints:
        FROZEN_CONTRACT.phaseC.baselineCost.slippagePerSideIndexPoints,
    },
    fromEpoch,
    toExclusiveEpoch,
  });
  const stress = replayEvents({
    rows,
    structure,
    events,
    candidate,
    costContract: FROZEN_CONTRACT.phaseC.stressCost,
    fromEpoch,
    toExclusiveEpoch,
  });
  return {
    baseline: {
      summary: baseline.summary,
      tradeSetSha256: baseline.tradeSetSha256,
    },
    stress: {
      summary: stress.summary,
      tradeSetSha256: stress.tradeSetSha256,
    },
  };
}

function evaluateReplayAcceptance(design, validation) {
  const gates = FROZEN_CONTRACT.phaseC.acceptance;
  const validationSummary = validation.baseline.summary;
  const stressSummary = validation.stress.summary;
  const checks = {
    minimumValidationTrades:
      validationSummary.trades >= gates.minimumValidationTrades,
    minimumValidationPF:
      Number.isFinite(validationSummary.profitFactor)
      && validationSummary.profitFactor >= gates.minimumValidationPF,
    positiveValidationNetR:
      validationSummary.netR > gates.minimumValidationNetRExclusive,
    maximumValidationDrawdownR:
      validationSummary.maxDrawdownR <= gates.maximumValidationDrawdownR,
    positive2024:
      Number(validationSummary.calendarYears['2024']?.netR) > 0,
    positive2025:
      Number(validationSummary.calendarYears['2025']?.netR) > 0,
    minimumStressPF:
      Number.isFinite(stressSummary.profitFactor)
      && stressSummary.profitFactor >= gates.minimumStressPF,
    minimumStressNetR:
      stressSummary.netR >= gates.minimumStressNetR,
    designValidationDirectionConsistent:
      Math.sign(design.baseline.summary.netR)
        === Math.sign(validationSummary.netR)
      && Math.sign(validationSummary.netR) !== 0,
  };
  return {
    checks,
    passes: Object.values(checks).every(Boolean),
  };
}

function runPhaseC(rows, phaseB) {
  if (phaseB.status !== 'PASS_PHASE_B') {
    throw new Error('Phase C cannot run before every Phase B gate passes');
  }
  const structure = buildSeriesStructure(rows);
  const windows = FROZEN_CONTRACT.phaseC.windows;
  const candidateRows = FROZEN_CONTRACT.phaseC.candidates.map((candidate) => {
    const design = replayWindowBundle({
      rows,
      structure,
      events: phaseB.baseline.events,
      candidate,
      ...windows.design,
    });
    const validation = replayWindowBundle({
      rows,
      structure,
      events: phaseB.baseline.events,
      candidate,
      ...windows.orderedValidation,
    });
    return {
      candidate,
      design,
      orderedValidation: validation,
      acceptance: evaluateReplayAcceptance(design, validation),
    };
  });
  const referenceCandidate = FROZEN_CONTRACT.phaseC.candidates.find(
    (candidate) => (
      candidate.stopATR === 1.2
      && candidate.targetR === 1.5
      && candidate.maxHoldHours === 24
    ),
  );
  const baselineEventSets = {
    same_event_fixed_LONG: replaceEventDirection(
      phaseB.baseline.events,
      () => 'LONG',
    ),
    same_event_fixed_SHORT: replaceEventDirection(
      phaseB.baseline.events,
      () => 'SHORT',
    ),
    same_event_seeded_random_direction: replaceEventDirection(
      phaseB.baseline.events,
      seededDirection,
    ),
    simple_EMA48_EMA192_cross: buildSimpleEmaCrossEvents(rows),
    no_confirmation_pullback: buildNoConfirmationPullbackEvents(rows),
  };
  const baselineRows = Object.entries(baselineEventSets).map(([id, events]) => ({
    id,
    exitContract: referenceCandidate,
    signalEventCount: events.length,
    design: replayWindowBundle({
      rows,
      structure,
      events,
      candidate: referenceCandidate,
      ...windows.design,
    }),
    orderedValidation: replayWindowBundle({
      rows,
      structure,
      events,
      candidate: referenceCandidate,
      ...windows.orderedValidation,
    }),
  }));
  return {
    status: FROZEN_CONTRACT.phaseC.evidenceLabel,
    evidenceLabel: FROZEN_CONTRACT.phaseC.evidenceLabel,
    candidateRows,
    baselineRows,
    allCandidatesOutput:
      candidateRows.length === FROZEN_CONTRACT.phaseC.candidates.length,
    allBaselinesOutput:
      baselineRows.length === FROZEN_CONTRACT.phaseC.baselines.length,
    finalist: null,
    finalistSelection: 'FORBIDDEN',
    noFinalHoldoutClaim: true,
  };
}

function writeOnceReport(outputPath, report) {
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const serialized = `${JSON.stringify(report, null, 2)}\n`;
  let descriptor;
  try {
    descriptor = fs.openSync(outputPath, 'wx');
    fs.writeFileSync(descriptor, serialized, 'utf8');
  } finally {
    if (descriptor !== undefined) fs.closeSync(descriptor);
  }
  return {
    outputPath,
    sha256: sha256(Buffer.from(serialized)),
  };
}

function runResearch({
  outputPath = DEFAULT_OUTPUT_PATH,
  cacheDirectory = CACHE_DIRECTORY,
} = {}) {
  if (fs.existsSync(outputPath)) {
    throw new Error(`write-once report already exists: ${outputPath}`);
  }
  const input = loadCache({ cacheDirectory });
  const phaseAResult = runPhaseA(input);
  const phaseB = phaseAResult.evidence.status === 'PASS_PHASE_A'
    ? runPhaseB(input.rows)
    : {
      status: 'NOT_RUN_DATA_CONTRACT_FAILED',
      noOutcomeFieldsRead: true,
    };
  const phaseC = phaseB.status === 'PASS_PHASE_B'
    ? runPhaseC(input.rows, phaseB)
    : {
      status: 'NOT_RUN',
      reason: phaseAResult.evidence.status !== 'PASS_PHASE_A'
        ? 'PHASE_A_DATA_CONTRACT_FAILED'
        : 'PHASE_B_SIGNAL_GATE_FAILED',
    };
  const finalStatus = phaseAResult.evidence.status !== 'PASS_PHASE_A'
    ? FROZEN_CONTRACT.phaseA.failureStatus
    : phaseB.status !== 'PASS_PHASE_B'
      ? FROZEN_CONTRACT.phaseB.failureStatus
      : FROZEN_CONTRACT.phaseC.evidenceLabel;
  const report = {
    schemaVersion: 1,
    researchId: RESEARCH_ID,
    generatedAt: new Date().toISOString(),
    finalStatus,
    frozenContract: FROZEN_CONTRACT,
    frozenContractSha256: FROZEN_CONTRACT_SHA256,
    researchBoundary: {
      isolated: true,
      sessionInvariant: true,
      orderOnly: true,
      sealedFrom: SEALED_FROM,
      noFinalHoldoutClaim: true,
      strategyLogicCreated: false,
      registryOrDefaultsChanged: false,
      runtimeChanged: false,
      paperLivePermission: false,
      tradingPermission: false,
    },
    familyContext: {
      inheritedTrialDebt:
        'NAS100_TREND_PULLBACK_CONTINUATION_V1_and_prior_NAS100_trend_pullback_trials',
      materiallyDifferent:
        'single_H1_order_only_EMA48_EMA192_regime_and_pullback_confirmation_without_session_or_multi_timeframe_entry',
      priorEvidence:
        'older_multitimeframe_established_trend_pullback_variants_were_negative_and_remain_trial_debt',
    },
    inputIdentity: {
      manifestPath: input.manifestPath,
      manifestSha256: input.manifestSha256,
      seriesSha256: input.seriesSha256,
      combinedInputAndContractSha256: sha256(Buffer.from([
        input.manifestSha256,
        input.seriesSha256,
        FROZEN_CONTRACT_SHA256,
      ].join('|'))),
      openedChunkFiles: input.openedChunkFiles,
      openedSealedChunk: input.openedChunkFiles.some(
        (file) => file >= '2026-01.json.gz',
      ),
      audit: input.audit,
      manifestFailedRanges: input.manifestFailedRanges,
      overlappingFailedRanges: input.overlappingFailedRanges,
    },
    implementationIdentity: {
      scriptPath: __filename,
      scriptSha256: hashFile(__filename),
      focusedTestPath: TEST_PATH,
      focusedTestSha256: fs.existsSync(TEST_PATH) ? hashFile(TEST_PATH) : null,
    },
    phaseA: phaseAResult.evidence,
    phaseB,
    phaseC,
  };
  report.outcomeAudit = assertReportOutcomePermissions(report);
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
    outputPath: result.written.outputPath,
    outputSha256: result.written.sha256,
    frozenContractSha256: result.report.frozenContractSha256,
    inputHash:
      result.report.inputIdentity.combinedInputAndContractSha256,
    phaseA: {
      status: result.report.phaseA.status,
      rowCount: result.report.phaseA.rowCount,
      cacheLabelMonths: result.report.phaseA.cacheLabelMonths,
      exactConsecutiveH1Transitions:
        result.report.phaseA.exactConsecutiveH1Transitions,
      checks: result.report.phaseA.checks,
    },
    phaseB: result.report.phaseB.status,
    phaseC: result.report.phaseC.status,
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
  BASE_SIGNAL_PARAMETERS,
  CACHE_DIRECTORY,
  DATA_FROM,
  DEFAULT_OUTPUT_PATH,
  FROZEN_CONTRACT,
  FROZEN_CONTRACT_SHA256,
  HOUR_MS,
  PRE_HOLDOUT_TO,
  RESEARCH_ID,
  SEALED_FROM,
  SYMBOL,
  TEST_PATH,
  TIMEFRAME,
  assertNoOutcomeFields,
  assertReportOutcomePermissions,
  auditRows,
  buildFeatureRows,
  buildNoConfirmationPullbackEvents,
  buildSeriesStructure,
  buildSignalFunnel,
  buildSimpleEmaCrossEvents,
  compareEventSets,
  cooldownAllows,
  detectRegime,
  evaluatePhaseBGate,
  evaluateReplayAcceptance,
  evaluateSignalAtIndex,
  exactH1Window,
  loadCache,
  normalizeSignalParameters,
  replayEvents,
  resolveTradePath,
  runPhaseA,
  runPhaseB,
  runPhaseC,
  runResearch,
  summarizeEvents,
  summarizeTrades,
  trueRange,
  writeOnceReport,
};
