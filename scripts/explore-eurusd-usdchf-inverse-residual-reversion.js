'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const RESEARCH_ID =
  'EURUSD_USDCHF_INVERSE_RESIDUAL_REVERSION_EXPLORATORY_20260727';
const TRADE_SYMBOL = 'EURUSD';
const REFERENCE_SYMBOL = 'USDCHF';
const TIMEFRAME = '1h';
const HOUR_MS = 60 * 60 * 1000;
const DATA_FROM = '2024-08-01T00:00:00.000Z';
const PRE_HOLDOUT_TO = '2026-01-01T00:00:00.000Z';
const SEALED_HOLDOUT_FROM = PRE_HOLDOUT_TO;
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
  'eurusd-usdchf-inverse-residual-reversion-exploratory-20260727.json',
);
const TEST_PATH = path.resolve(
  __dirname,
  '..',
  'tests',
  'explore-eurusd-usdchf-inverse-residual-reversion.test.js',
);

const BASE_PARAMETERS = Object.freeze({
  betaWindow: 480,
  zEntry: 2.0,
  minimumShrinkFraction: 0.25,
  cooldownExactBars: 24,
  gapExclusionHours: 24,
});

const PERTURBATIONS = Object.freeze([
  Object.freeze({ id: 'beta_window_360', betaWindow: 360 }),
  Object.freeze({ id: 'beta_window_720', betaWindow: 720 }),
  Object.freeze({ id: 'z_entry_1_8', zEntry: 1.8 }),
  Object.freeze({ id: 'z_entry_2_2', zEntry: 2.2 }),
  Object.freeze({ id: 'shrink_fraction_0_15', minimumShrinkFraction: 0.15 }),
  Object.freeze({ id: 'shrink_fraction_0_35', minimumShrinkFraction: 0.35 }),
]);

const PHASE_A_GATES = Object.freeze({
  minimumJoinCoveragePerLeg: 0.98,
  minimumExactPairs: 8000,
  minimumJoinedMonths: 15,
  maximumMedianMonthlyPearson: -0.65,
  maximumMonthlyPearsonThreshold: -0.50,
  minimumMonthShareAtOrBelowThreshold: 0.80,
  minimumNegativeRollingBetaShare: 0.90,
});

const PHASE_B_GATES = Object.freeze({
  minimumIndependentEvents: 120,
  minimumEventsPerDirection: 40,
  minimumEventMonths: 12,
  maximumSingleMonthShare: 0.15,
  maximumTopThreeMonthShare: 0.35,
  perturbationCountRatio: Object.freeze([0.70, 1.30]),
  perturbationDirectionAgreement: 0.90,
  perturbationJaccard: 0.60,
});

const FROZEN_STAGE_C = Object.freeze({
  executionStatus: 'FROZEN_NOT_RUN',
  executionContract:
    'independent_script_only_after_phase_a_and_phase_b_explicitly_permit_replay',
  baseSignalMutable: false,
  intervals: Object.freeze({
    design: Object.freeze({
      from: '2024-10-01T00:00:00.000Z',
      toExclusive: '2025-07-01T00:00:00.000Z',
    }),
    orderedValidation: Object.freeze({
      from: '2025-07-01T00:00:00.000Z',
      toExclusive: '2026-01-01T00:00:00.000Z',
    }),
    sealedFinal: Object.freeze({
      from: '2026-01-01T00:00:00.000Z',
      status: 'SEALED_DO_NOT_OPEN_FOR_DESIGN_OR_SELECTION',
    }),
  }),
  entryFill: 'next_bar_open',
  stopAtr14: 1.2,
  baselineCost: Object.freeze({
    spreadSource: 'actual_candle_spread',
    slippagePerSidePrice: 0.00002,
  }),
  stressCost: Object.freeze({
    spreadMultiplier: 1.5,
    slippagePerSidePrice: 0.00004,
  }),
  candidates: Object.freeze(
    [1.8, 2.0].flatMap((zEntry) => (
      [1.0, 1.25].flatMap((targetR) => (
        [4, 8].map((maxHoldHours) => Object.freeze({
          id: `z${zEntry}_target${targetR}_hold${maxHoldHours}h`,
          zEntry,
          targetR,
          maxHoldHours,
        }))
      ))
    )),
  ),
  futureEvaluationCriteria: Object.freeze([
    'every_candidate_design_event_count_gte_40',
    'every_candidate_ordered_validation_event_count_gte_25',
    'every_candidate_both_windows_net_R_gt_0',
    'pooled_base_PF_gte_1_40',
    'pooled_stress_PF_gte_1_20',
    'pooled_net_R_after_removing_top_5pct_profitable_events_gt_0',
    'maximum_single_month_positive_contribution_lte_0_35',
    'at_least_two_adjacent_candidates_pass_all_gates',
    'candidate_avg_R_beats_strongest_benchmark_by_gte_0_10',
  ]),
  benchmarks: Object.freeze([
    'same_event_fixed_LONG',
    'same_event_fixed_SHORT',
    'same_event_fixed_seed_random_direction',
    'EURUSD_only_same_threshold_mean_reversion',
  ]),
  finalistPolicy:
    'freeze_exactly_one_finalist_only_after_every_gate_passes_then_open_the_2026_01_sealed_final_once',
  prohibition:
    'sealed_final_cannot_select_adjust_rescue_or_rank_candidates',
});

const ALLOWED_GOVERNANCE_KEYS = new Set([
  'noOutcomeFieldsRead',
  'outcomeFieldAudit',
]);

const BANNED_EXACT_FIELDS = new Set([
  'pf',
  'pl',
  'roi',
  'pnl',
  'profit',
  'loss',
  'profitfactor',
  'grossprofit',
  'netprofit',
  'winrate',
  'hitrate',
  'expectancy',
  'sharpe',
  'sortino',
  'calmar',
  'mfe',
  'mae',
  'exit',
  'exitprice',
  'futureclose',
  'futureprice',
  'forwardprice',
  'nextbarclose',
  'nextcandleclose',
  'reward',
  'targethit',
  'stophit',
  'futurereturn',
  'forwardreturn',
  'futuremove',
  'drawdown',
  'equitycurve',
  'outcome',
]);

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function hashFile(filePath) {
  return sha256(fs.readFileSync(filePath));
}

function round(value, digits = 6) {
  if (!Number.isFinite(value)) return null;
  return Number(value.toFixed(digits));
}

function normalizeFieldName(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function isForbiddenOutcomeField(
  field,
  { allowContemporaneousReturns = false } = {},
) {
  if (ALLOWED_GOVERNANCE_KEYS.has(String(field))) return false;
  const normalized = normalizeFieldName(field);
  if (!normalized) return false;
  if (allowContemporaneousReturns
    && (normalized === 'tradereturn' || normalized === 'referencereturn')) {
    return false;
  }
  if (BANNED_EXACT_FIELDS.has(normalized)) return true;
  return normalized.includes('pnl')
    || normalized.includes('profit')
    || normalized.includes('loss')
    || normalized.includes('profitfactor')
    || normalized.includes('grossprofit')
    || normalized.includes('netprofit')
    || normalized.includes('winrate')
    || normalized.includes('hitrate')
    || normalized.includes('expectancy')
    || normalized.startsWith('exit')
    || normalized.includes('futureclose')
    || normalized.includes('futureprice')
    || normalized.includes('forwardprice')
    || normalized.includes('nextbarclose')
    || normalized.includes('nextcandleclose')
    || normalized.includes('reward')
    || normalized.includes('targethit')
    || normalized.includes('stophit')
    || normalized.includes('futurereturn')
    || normalized.includes('forwardreturn')
    || normalized.includes('futuremove')
    || normalized.includes('return')
    || normalized.includes('drawdown')
    || normalized.includes('equitycurve');
}

function assertNoOutcomeFields(value, trail = '$') {
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertNoOutcomeFields(item, `${trail}[${index}]`));
    return true;
  }
  if (!value || typeof value !== 'object') return true;
  for (const [key, child] of Object.entries(value)) {
    if (isForbiddenOutcomeField(key)) {
      throw new Error(`forbidden outcome field at ${trail}.${key}`);
    }
    assertNoOutcomeFields(child, `${trail}.${key}`);
  }
  return true;
}

function assertNoOutcomeFeatureRows(rows, trail = '$.contemporaneousFeatureRows') {
  if (!Array.isArray(rows)) throw new Error(`${trail} must be an array`);
  rows.forEach((row, index) => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) {
      throw new Error(`${trail}[${index}] must be an object`);
    }
    for (const [key, value] of Object.entries(row)) {
      if (isForbiddenOutcomeField(key, { allowContemporaneousReturns: true })) {
        throw new Error(`forbidden outcome field at ${trail}[${index}].${key}`);
      }
      assertNoOutcomeFields(value, `${trail}[${index}].${key}`);
    }
  });
  return true;
}

function toEpoch(value) {
  const epoch = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(epoch) ? epoch : null;
}

function mean(values) {
  if (!values.length) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}

function scaledMad(values, center = median(values)) {
  if (!values.length || !Number.isFinite(center)) return null;
  const rawMad = median(values.map((value) => Math.abs(value - center)));
  return Number.isFinite(rawMad) ? 1.4826 * rawMad : null;
}

function pearson(left, right) {
  if (left.length !== right.length || left.length < 2) return null;
  const leftMean = mean(left);
  const rightMean = mean(right);
  let covariance = 0;
  let leftVariance = 0;
  let rightVariance = 0;
  for (let index = 0; index < left.length; index += 1) {
    const leftDelta = left[index] - leftMean;
    const rightDelta = right[index] - rightMean;
    covariance += leftDelta * rightDelta;
    leftVariance += leftDelta * leftDelta;
    rightVariance += rightDelta * rightDelta;
  }
  const denominator = Math.sqrt(leftVariance * rightVariance);
  return denominator > 0 ? covariance / denominator : null;
}

function olsBeta(observations) {
  if (!observations.length) return null;
  const referenceMean = mean(observations.map((row) => row.referenceReturn));
  const tradeMean = mean(observations.map((row) => row.tradeReturn));
  let covariance = 0;
  let referenceVariance = 0;
  for (const row of observations) {
    const referenceDelta = row.referenceReturn - referenceMean;
    covariance += referenceDelta * (row.tradeReturn - tradeMean);
    referenceVariance += referenceDelta * referenceDelta;
  }
  return referenceVariance > 0 ? covariance / referenceVariance : null;
}

function projectCandle(row) {
  return {
    time: String(row.time),
    open: Number(row.open),
    high: Number(row.high),
    low: Number(row.low),
    close: Number(row.close),
    tickVolume: Number(row.tickVolume ?? row.volume ?? 0),
    spread: Number(row.spread ?? 0),
  };
}

function auditLegRows(rows, from = DATA_FROM, toExclusive = PRE_HOLDOUT_TO) {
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
    const required = ['open', 'high', 'low', 'close', 'tickVolume'];
    if (required.some((field) => !Number.isFinite(Number(row[field])))) {
      audit.missingRequiredFieldCount += 1;
      continue;
    }
    const open = Number(row.open);
    const high = Number(row.high);
    const low = Number(row.low);
    const close = Number(row.close);
    const tickVolume = Number(row.tickVolume);
    if (!(open > 0 && high > 0 && low > 0 && close > 0)
      || high < Math.max(open, close)
      || low > Math.min(open, close)
      || high < low
      || tickVolume < 0) {
      audit.invalidGeometryCount += 1;
    }
  }
  audit.passed = [
    audit.count > 0,
    audit.invalidTimeCount === 0,
    audit.outsideFrozenRangeCount === 0,
    audit.duplicateCount === 0,
    audit.outOfOrderCount === 0,
    audit.missingRequiredFieldCount === 0,
    audit.invalidGeometryCount === 0,
  ].every(Boolean);
  return audit;
}

function overlapsHalfOpen(range, fromEpoch, toEpochExclusive) {
  const rangeFrom = toEpoch(range?.from);
  const rangeTo = toEpoch(range?.to);
  return rangeFrom != null
    && rangeTo != null
    && rangeFrom < toEpochExclusive
    && rangeTo > fromEpoch;
}

function loadLeg(
  symbol,
  {
    cacheRoot = CACHE_ROOT,
    from = DATA_FROM,
    toExclusive = PRE_HOLDOUT_TO,
  } = {},
) {
  const directory = path.join(cacheRoot, symbol, TIMEFRAME);
  const manifestPath = path.join(directory, 'manifest.json');
  const manifestBuffer = fs.readFileSync(manifestPath);
  const manifest = JSON.parse(manifestBuffer.toString('utf8'));
  if (manifest.symbol !== symbol || manifest.timeframe !== TIMEFRAME) {
    throw new Error(
      `Manifest identity mismatch for ${symbol}: ${manifest.symbol}/${manifest.timeframe}`,
    );
  }
  const fromEpoch = toEpoch(from);
  const toEpochExclusive = toEpoch(toExclusive);
  const openedChunkFiles = [];
  const rows = [];
  for (const chunk of Object.values(manifest.chunks || {})) {
    if (!overlapsHalfOpen(chunk, fromEpoch, toEpochExclusive)) continue;
    if (toEpoch(chunk.from) >= toEpochExclusive) {
      throw new Error(`Attempted to open sealed chunk ${symbol}/${chunk.file}`);
    }
    const chunkPath = path.join(directory, chunk.file);
    const payload = JSON.parse(zlib.gunzipSync(fs.readFileSync(chunkPath)).toString('utf8'));
    if (!Array.isArray(payload)) throw new Error(`Invalid chunk payload ${chunkPath}`);
    openedChunkFiles.push(chunk.file);
    for (const rawRow of payload) {
      const epoch = toEpoch(rawRow.time);
      if (epoch >= fromEpoch && epoch < toEpochExclusive) rows.push(projectCandle(rawRow));
    }
  }
  rows.sort((left, right) => toEpoch(left.time) - toEpoch(right.time));
  const audit = auditLegRows(rows, from, toExclusive);
  const overlappingFailedRanges = (manifest.failedRanges || [])
    .filter((range) => overlapsHalfOpen(range, fromEpoch, toEpochExclusive))
    .map((range) => ({
      from: range.from,
      to: range.to,
      reason: range.reason,
      attemptCount: range.attemptCount,
    }));
  const seriesHash = sha256(rows.map((row) => (
    [
      row.time,
      row.open,
      row.high,
      row.low,
      row.close,
      row.tickVolume,
      row.spread,
    ].join('|')
  )).join('\n'));
  return {
    symbol,
    manifestPath,
    manifest,
    manifestSha256: sha256(manifestBuffer),
    openedChunkFiles,
    overlappingFailedRanges,
    rows,
    audit,
    seriesSha256: seriesHash,
  };
}

function exactTimestampJoin(tradeRows, referenceRows) {
  const pairs = [];
  let tradeIndex = 0;
  let referenceIndex = 0;
  let onlyTrade = 0;
  let onlyReference = 0;
  while (tradeIndex < tradeRows.length && referenceIndex < referenceRows.length) {
    const tradeEpoch = toEpoch(tradeRows[tradeIndex].time);
    const referenceEpoch = toEpoch(referenceRows[referenceIndex].time);
    if (tradeEpoch === referenceEpoch) {
      pairs.push({
        epoch: tradeEpoch,
        time: tradeRows[tradeIndex].time,
        trade: tradeRows[tradeIndex],
        reference: referenceRows[referenceIndex],
      });
      tradeIndex += 1;
      referenceIndex += 1;
    } else if (tradeEpoch < referenceEpoch) {
      onlyTrade += 1;
      tradeIndex += 1;
    } else {
      onlyReference += 1;
      referenceIndex += 1;
    }
  }
  onlyTrade += tradeRows.length - tradeIndex;
  onlyReference += referenceRows.length - referenceIndex;
  return {
    pairs,
    summary: {
      alignment: 'exact_timestamp_only_no_fill_no_nearest_neighbor',
      exactPairCount: pairs.length,
      onlyTradeCount: onlyTrade,
      onlyReferenceCount: onlyReference,
      tradeCoverage: tradeRows.length ? pairs.length / tradeRows.length : 0,
      referenceCoverage: referenceRows.length ? pairs.length / referenceRows.length : 0,
    },
  };
}

function buildPairStructure(
  pairs,
  gapExclusionHours = BASE_PARAMETERS.gapExclusionHours,
) {
  const epochs = pairs.map((pair) => toEpoch(pair.time));
  const gapBefore = pairs.map((pair, index) => (
    index > 0 && epochs[index] - epochs[index - 1] !== HOUR_MS ? 1 : 0
  ));
  const prefix = new Array(pairs.length + 1).fill(0);
  for (let index = 0; index < pairs.length; index += 1) {
    prefix[index + 1] = prefix[index] + gapBefore[index];
  }
  const diff = new Array(pairs.length + 1).fill(0);
  gapBefore.forEach((flag, index) => {
    if (!flag) return;
    const from = Math.max(0, index - gapExclusionHours);
    const to = Math.min(pairs.length - 1, index + gapExclusionHours - 1);
    diff[from] += 1;
    diff[to + 1] -= 1;
  });
  const nearGap = new Array(pairs.length).fill(false);
  let active = 0;
  for (let index = 0; index < pairs.length; index += 1) {
    active += diff[index];
    nearGap[index] = active > 0;
  }
  return {
    epochs,
    gapBefore,
    gapPrefix: prefix,
    nearGap,
    gapCount: gapBefore.reduce((sum, value) => sum + value, 0),
  };
}

function exactHourlySequence(structure, startIndex, endIndex) {
  if (startIndex < 0 || endIndex >= structure.epochs.length || endIndex < startIndex) {
    return false;
  }
  if (startIndex === endIndex) return true;
  return structure.gapPrefix[endIndex + 1]
    - structure.gapPrefix[startIndex + 1] === 0;
}

function buildValidExactReturns(pairs, structure = buildPairStructure(pairs)) {
  const validReturns = [];
  for (let pairIndex = 1; pairIndex < pairs.length; pairIndex += 1) {
    if (!exactHourlySequence(structure, pairIndex - 1, pairIndex)) continue;
    const previous = pairs[pairIndex - 1];
    const current = pairs[pairIndex];
    const tradeReturn = Math.log(
      Number(current.trade.close) / Number(previous.trade.close),
    );
    const referenceReturn = Math.log(
      Number(current.reference.close) / Number(previous.reference.close),
    );
    if (!Number.isFinite(tradeReturn) || !Number.isFinite(referenceReturn)) continue;
    validReturns.push({
      pairIndex,
      time: current.time,
      cacheLabelMonth: current.time.slice(0, 7),
      tradeReturn,
      referenceReturn,
    });
  }
  assertNoOutcomeFeatureRows(validReturns);
  return validReturns;
}

function monthlyInverseCorrelation(validReturns) {
  const grouped = new Map();
  for (const row of validReturns) {
    if (!grouped.has(row.cacheLabelMonth)) grouped.set(row.cacheLabelMonth, []);
    grouped.get(row.cacheLabelMonth).push(row);
  }
  const rows = [...grouped.entries()].map(([month, observations]) => ({
    month,
    observationCount: observations.length,
    pearson: pearson(
      observations.map((row) => row.tradeReturn),
      observations.map((row) => row.referenceReturn),
    ),
  })).filter((row) => Number.isFinite(row.pearson));
  const correlations = rows.map((row) => row.pearson);
  const thresholdCount = correlations.filter(
    (value) => value <= PHASE_A_GATES.maximumMonthlyPearsonThreshold,
  ).length;
  return {
    monthCount: rows.length,
    medianPearson: median(correlations),
    monthCountAtOrBelowMinus0_50: thresholdCount,
    monthShareAtOrBelowMinus0_50: rows.length ? thresholdCount / rows.length : 0,
    months: rows.map((row) => ({
      ...row,
      pearson: round(row.pearson),
    })),
  };
}

function rollingBetaEvidence(validReturns, window = BASE_PARAMETERS.betaWindow) {
  let finiteCount = 0;
  let negativeCount = 0;
  for (let endExclusive = window; endExclusive <= validReturns.length; endExclusive += 1) {
    const beta = olsBeta(validReturns.slice(endExclusive - window, endExclusive));
    if (!Number.isFinite(beta)) continue;
    finiteCount += 1;
    if (beta < 0) negativeCount += 1;
  }
  return {
    window,
    finiteWindowCount: finiteCount,
    negativeWindowCount: negativeCount,
    negativeShare: finiteCount ? negativeCount / finiteCount : 0,
  };
}

function runPhaseA(input) {
  const joined = exactTimestampJoin(input.trade.rows, input.reference.rows);
  const structure = buildPairStructure(joined.pairs);
  const validReturns = buildValidExactReturns(joined.pairs, structure);
  const joinedMonths = new Set(joined.pairs.map((pair) => pair.time.slice(0, 7))).size;
  const monthlyCorrelation = monthlyInverseCorrelation(validReturns);
  const rollingBeta = rollingBetaEvidence(validReturns);
  const dataChecks = {
    tradeLegStructureValid: input.trade.audit.passed,
    referenceLegStructureValid: input.reference.audit.passed,
    tradeJoinCoverage: joined.summary.tradeCoverage
      >= PHASE_A_GATES.minimumJoinCoveragePerLeg,
    referenceJoinCoverage: joined.summary.referenceCoverage
      >= PHASE_A_GATES.minimumJoinCoveragePerLeg,
    minimumExactPairs: joined.summary.exactPairCount
      >= PHASE_A_GATES.minimumExactPairs,
    minimumJoinedMonths: joinedMonths >= PHASE_A_GATES.minimumJoinedMonths,
  };
  const mechanismChecks = {
    medianMonthlyPearson: monthlyCorrelation.medianPearson
      <= PHASE_A_GATES.maximumMedianMonthlyPearson,
    monthlyPearsonShare: monthlyCorrelation.monthShareAtOrBelowMinus0_50
      >= PHASE_A_GATES.minimumMonthShareAtOrBelowThreshold,
    negativeRollingBetaShare: rollingBeta.negativeShare
      >= PHASE_A_GATES.minimumNegativeRollingBetaShare,
  };
  const dataPass = Object.values(dataChecks).every(Boolean);
  const mechanismPass = dataPass && Object.values(mechanismChecks).every(Boolean);
  const status = !dataPass
    ? 'STOP_DATA'
    : mechanismPass
      ? 'PASS_PHASE_A'
      : 'STOP_MECHANISM';
  const evidence = {
    status,
    frozenInput: {
      from: DATA_FROM,
      toExclusive: PRE_HOLDOUT_TO,
      sealedFrom: SEALED_HOLDOUT_FROM,
    },
    contracts: {
      join: 'exact_timestamp_only_no_fill_no_nearest_neighbor',
      featureClock:
        'pair_order_and_exact_one_hour_transitions_only_no_fixed_session_or_timezone',
      labelShiftInvariance:
        'common_constant_label_shift_preserves_pair_order_gaps_and_event_indices',
      gapExclusion: 'exclude_24_exact_pair_positions_on_each_side_of_any_timestamp_gap',
    },
    gates: PHASE_A_GATES,
    joined: {
      ...joined.summary,
      tradeCoverage: round(joined.summary.tradeCoverage),
      referenceCoverage: round(joined.summary.referenceCoverage),
      joinedMonths,
      exactOneHourFeatureCount: validReturns.length,
      timestampGapCount: structure.gapCount,
    },
    monthlyCorrelation: {
      ...monthlyCorrelation,
      medianPearson: round(monthlyCorrelation.medianPearson),
      monthShareAtOrBelowMinus0_50:
        round(monthlyCorrelation.monthShareAtOrBelowMinus0_50),
    },
    rollingBeta: {
      ...rollingBeta,
      negativeShare: round(rollingBeta.negativeShare),
    },
    dataChecks,
    mechanismChecks,
    dataPass,
    mechanismPass,
  };
  assertNoOutcomeFields(evidence);
  return {
    evidence,
    internals: {
      pairs: joined.pairs,
      structure,
      validReturns,
    },
  };
}

function buildResidualObservations({
  pairs,
  structure,
  validReturns,
  betaWindow,
}) {
  const observations = [];
  const rejectionCounts = {};
  const increment = (key) => {
    rejectionCounts[key] = (rejectionCounts[key] || 0) + 1;
  };
  const returnByPairIndex = new Map(
    validReturns.map((row) => [row.pairIndex, row]),
  );
  for (let rank = betaWindow; rank < validReturns.length; rank += 1) {
    const current = validReturns[rank];
    const currentPairIndex = current.pairIndex;
    const confirmationPairIndex = currentPairIndex + 1;
    const candidatePairIndex = currentPairIndex + 2;
    if (candidatePairIndex >= pairs.length
      || !exactHourlySequence(structure, currentPairIndex - 1, candidatePairIndex)) {
      increment('missing_exact_current_confirmation_candidate_sequence');
      continue;
    }
    if (structure.nearGap[candidatePairIndex]) {
      increment('gap_proximity');
      continue;
    }
    const confirmation = returnByPairIndex.get(confirmationPairIndex);
    if (!confirmation) {
      increment('missing_exact_confirmation_return');
      continue;
    }
    const history = validReturns.slice(rank - betaWindow, rank);
    const beta = olsBeta(history);
    if (!Number.isFinite(beta) || beta >= 0) {
      increment('non_inverse_beta');
      continue;
    }
    const historicalResiduals = history.map(
      (row) => row.tradeReturn - beta * row.referenceReturn,
    );
    const residualMedian = median(historicalResiduals);
    const residualScale = scaledMad(historicalResiduals, residualMedian);
    if (!Number.isFinite(residualScale) || residualScale <= 0) {
      increment('invalid_residual_scale');
      continue;
    }
    const currentResidual =
      current.tradeReturn - beta * current.referenceReturn;
    const currentDeviation = currentResidual - residualMedian;
    const z = currentDeviation / residualScale;
    if (!Number.isFinite(z) || z === 0) {
      increment('invalid_current_z');
      continue;
    }
    const confirmationResidual =
      confirmation.tradeReturn - beta * confirmation.referenceReturn;
    if (currentResidual === 0
      || confirmationResidual === 0
      || Math.sign(confirmationResidual) !== Math.sign(currentResidual)) {
      increment('confirmation_residual_sign');
      continue;
    }
    const shrinkFraction =
      1 - Math.abs(confirmationResidual) / Math.abs(currentResidual);
    const direction = currentDeviation > 0 ? 'SHORT' : 'LONG';
    const tradeDirectionAgrees = direction === 'LONG'
      ? confirmation.tradeReturn > 0
      : confirmation.tradeReturn < 0;
    if (!tradeDirectionAgrees) {
      increment('trade_leg_direction_disagrees');
      continue;
    }
    const candidate = pairs[candidatePairIndex];
    observations.push({
      candidatePairIndex,
      candidateTime: candidate.time,
      cacheLabelMonth: candidate.time.slice(0, 7),
      currentTime: current.time,
      confirmationTime: confirmation.time,
      direction,
      beta,
      z,
      shrinkFraction,
      historicalObservationCount: history.length,
    });
  }
  return { observations, rejectionCounts };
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
  const descendingMonthCounts = Object.values(monthCounts).sort(
    (left, right) => right - left,
  );
  const eventCount = events.length;
  return {
    eventCount,
    directionCounts,
    monthCounts,
    eventMonths: Object.keys(monthCounts).length,
    maximumSingleMonthShare: eventCount
      ? descendingMonthCounts[0] / eventCount
      : 0,
    topThreeMonthShare: eventCount
      ? descendingMonthCounts.slice(0, 3).reduce((sum, value) => sum + value, 0)
        / eventCount
      : 0,
  };
}

function buildSignalFunnel(
  internals,
  parameterOverrides = {},
) {
  const parameters = Object.freeze({
    ...BASE_PARAMETERS,
    ...parameterOverrides,
  });
  const residualBuild = buildResidualObservations({
    ...internals,
    betaWindow: parameters.betaWindow,
  });
  const events = [];
  const rejectionCounts = { ...residualBuild.rejectionCounts };
  let lastAcceptedIndex = null;
  let rawCandidatesBeforeCooldown = 0;
  const increment = (key) => {
    rejectionCounts[key] = (rejectionCounts[key] || 0) + 1;
  };
  for (const row of residualBuild.observations) {
    if (Math.abs(row.z) < parameters.zEntry) {
      increment('z_entry');
      continue;
    }
    if (row.shrinkFraction < parameters.minimumShrinkFraction) {
      increment('confirmation_shrink');
      continue;
    }
    rawCandidatesBeforeCooldown += 1;
    if (!cooldownAllows(
      lastAcceptedIndex,
      row.candidatePairIndex,
      parameters.cooldownExactBars,
    )) {
      increment('cooldown');
      continue;
    }
    const event = {
      id: `${row.candidateTime}|${row.direction}`,
      candidateTime: row.candidateTime,
      candidatePairIndex: row.candidatePairIndex,
      cacheLabelMonth: row.cacheLabelMonth,
      direction: row.direction,
      currentTime: row.currentTime,
      confirmationTime: row.confirmationTime,
      formationContract: 'candidate_exists_only_on_the_bar_after_confirmation',
      featureEvidence: {
        priorObservationCount: row.historicalObservationCount,
        beta: round(row.beta),
        z: round(row.z),
        shrinkFraction: round(row.shrinkFraction),
      },
    };
    events.push(event);
    lastAcceptedIndex = row.candidatePairIndex;
  }
  const summary = summarizeEvents(events);
  const funnel = {
    parameters,
    residualObservationCount: residualBuild.observations.length,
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
  const referenceTimes = new Set(reference.keys());
  const candidateTimes = new Set(candidate.keys());
  const shared = [...referenceTimes].filter((time) => candidateTimes.has(time));
  const union = new Set([...referenceTimes, ...candidateTimes]);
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

function evaluatePhaseBGate(baseline, perturbationRows, gates = PHASE_B_GATES) {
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
  const stabilityChecks = perturbationRows.map((row) => {
    const countRatio = Number(row.comparison.countRatio);
    const checks = {
      countRatio:
        Number.isFinite(countRatio)
        && countRatio >= gates.perturbationCountRatio[0]
        && countRatio <= gates.perturbationCountRatio[1],
      directionAgreement:
        row.comparison.directionAgreement
        >= gates.perturbationDirectionAgreement,
      jaccard: row.comparison.jaccard >= gates.perturbationJaccard,
    };
    return {
      id: row.id,
      ...checks,
      passes: Object.values(checks).every(Boolean),
    };
  });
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

function runPhaseB(internals) {
  const baseline = buildSignalFunnel(internals);
  const perturbationRows = PERTURBATIONS.map((perturbation) => {
    const funnel = buildSignalFunnel(internals, perturbation);
    return {
      id: perturbation.id,
      changedFields: Object.fromEntries(
        Object.entries(perturbation).filter(([key]) => key !== 'id'),
      ),
      parameters: funnel.parameters,
      summary: {
        eventCount: funnel.eventCount,
        directionCounts: funnel.directionCounts,
        eventMonths: funnel.eventMonths,
        maximumSingleMonthShare: funnel.maximumSingleMonthShare,
        topThreeMonthShare: funnel.topThreeMonthShare,
      },
      comparison: compareEventSets(baseline.events, funnel.events),
      events: funnel.events,
    };
  });
  const gate = evaluatePhaseBGate(baseline, perturbationRows);
  const phaseB = {
    status: gate.status,
    contracts: {
      beta: 'OLS_trade_return_on_reference_return_from_prior_exact_transitions_only',
      normalization:
        'current_residual_vs_prior_residual_median_and_1_4826_MAD',
      confirmation:
        'next_exact_H1_raw_residual_same_sign_and_absolute_value_shrinks_then_EURUSD_return_agrees_with_median_reversion',
      candidateFormation: 'bar_after_confirmation_timestamp_only',
      cooldown: '24_exact_joined_pair_positions_rebuilt_per_variant',
      perturbations:
        'complete_signal_and_cooldown_rebuild_no_event_count_rescue_adjustment',
    },
    gates: PHASE_B_GATES,
    baseline,
    perturbationRows,
    gate,
  };
  assertNoOutcomeFields(phaseB);
  return phaseB;
}

function loadInput(options = {}) {
  const trade = loadLeg(TRADE_SYMBOL, options);
  const reference = loadLeg(REFERENCE_SYMBOL, options);
  const combinedInputHash = sha256([
    RESEARCH_ID,
    DATA_FROM,
    PRE_HOLDOUT_TO,
    trade.manifestSha256,
    trade.seriesSha256,
    reference.manifestSha256,
    reference.seriesSha256,
  ].join('|'));
  return { trade, reference, combinedInputHash };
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
  cacheRoot = CACHE_ROOT,
} = {}) {
  if (fs.existsSync(outputPath)) {
    throw new Error(`write-once report already exists: ${outputPath}`);
  }
  const input = loadInput({ cacheRoot });
  const phaseAResult = runPhaseA(input);
  const phaseB = phaseAResult.evidence.status === 'PASS_PHASE_A'
    ? runPhaseB(phaseAResult.internals)
    : null;
  const finalStatus = phaseB?.status || phaseAResult.evidence.status;
  const trainingReplayPermission =
    finalStatus === 'PERMIT_EXPLORATORY_TRAINING_REPLAY';
  const scriptSha256 = hashFile(__filename);
  const focusedTestSha256 = fs.existsSync(TEST_PATH) ? hashFile(TEST_PATH) : null;
  const report = {
    schemaVersion: 1,
    researchId: RESEARCH_ID,
    generatedAt: new Date().toISOString(),
    finalStatus,
    trainingReplayPermission,
    researchBoundary: {
      purpose:
        'no_outcome_data_and_inverse_mechanism_screen_before_any_replay',
      noOutcomeFieldsRead: true,
      noRevenueEvaluation: true,
      strategyImplementationCreated: false,
      registryOrDefaultsChanged: false,
      stageCExecutionStatus: FROZEN_STAGE_C.executionStatus,
    },
    frozenStageC: FROZEN_STAGE_C,
    familyContext: {
      inheritedTrialDebt:
        'NAS100_US30_relative_value_and_residual_family_trial_debt_retained',
      difference:
        'naturally_inverse_spot_FX_legs_H1_pair_order_exact_transition_contract_without_session_or_time_hypothesis',
      prohibition:
        'cannot_claim_edge_compare_returns_or_authorize_Paper_or_Live',
    },
    dataIdentity: {
      combinedInputHash: input.combinedInputHash,
      tradeLeg: {
        symbol: input.trade.symbol,
        manifestPath: input.trade.manifestPath,
        manifestSha256: input.trade.manifestSha256,
        seriesSha256: input.trade.seriesSha256,
        openedChunkFiles: input.trade.openedChunkFiles,
        overlappingFailedRanges: input.trade.overlappingFailedRanges,
        audit: input.trade.audit,
      },
      referenceLeg: {
        symbol: input.reference.symbol,
        manifestPath: input.reference.manifestPath,
        manifestSha256: input.reference.manifestSha256,
        seriesSha256: input.reference.seriesSha256,
        openedChunkFiles: input.reference.openedChunkFiles,
        overlappingFailedRanges: input.reference.overlappingFailedRanges,
        audit: input.reference.audit,
      },
    },
    implementationIdentity: {
      scriptPath: __filename,
      scriptSha256,
      focusedTestPath: TEST_PATH,
      focusedTestSha256,
    },
    phaseA: phaseAResult.evidence,
    phaseB,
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
    phaseA: {
      exactPairCount: result.report.phaseA.joined.exactPairCount,
      joinedMonths: result.report.phaseA.joined.joinedMonths,
      medianMonthlyPearson: result.report.phaseA.monthlyCorrelation.medianPearson,
      monthlyThresholdShare:
        result.report.phaseA.monthlyCorrelation.monthShareAtOrBelowMinus0_50,
      negativeRollingBetaShare: result.report.phaseA.rollingBeta.negativeShare,
    },
    phaseB: result.report.phaseB
      ? {
        eventCount: result.report.phaseB.baseline.eventCount,
        directionCounts: result.report.phaseB.baseline.directionCounts,
        eventMonths: result.report.phaseB.baseline.eventMonths,
        gate: result.report.phaseB.gate,
      }
      : null,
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
  BASE_PARAMETERS,
  CACHE_ROOT,
  DATA_FROM,
  DEFAULT_OUTPUT_PATH,
  FROZEN_STAGE_C,
  HOUR_MS,
  PERTURBATIONS,
  PHASE_A_GATES,
  PHASE_B_GATES,
  PRE_HOLDOUT_TO,
  REFERENCE_SYMBOL,
  RESEARCH_ID,
  SEALED_HOLDOUT_FROM,
  TIMEFRAME,
  TRADE_SYMBOL,
  assertNoOutcomeFields,
  assertNoOutcomeFeatureRows,
  auditLegRows,
  buildPairStructure,
  buildResidualObservations,
  buildSignalFunnel,
  buildValidExactReturns,
  compareEventSets,
  cooldownAllows,
  evaluatePhaseBGate,
  exactHourlySequence,
  exactTimestampJoin,
  loadInput,
  loadLeg,
  median,
  monthlyInverseCorrelation,
  olsBeta,
  pearson,
  rollingBetaEvidence,
  runPhaseA,
  runPhaseB,
  runResearch,
  scaledMad,
  summarizeEvents,
  writeOnceReport,
};
