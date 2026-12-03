'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const RESEARCH_ID =
  'NAS100_M15_ADAPTIVE_TREND_PULLBACK_CONTINUATION_EXPLORATORY_20260730';
const PARENT_RESEARCH_ID =
  'NAS100_H1_ADAPTIVE_TREND_PULLBACK_CONTINUATION_EXPLORATORY_20260727';
const SYMBOL = 'NAS100';
const TIMEFRAME = '15m';
const FIFTEEN_MINUTES_MS = 15 * 60 * 1000;
const DATA_FROM = '2020-08-01T00:00:00.000Z';
const PRE_HOLDOUT_TO = '2026-01-01T00:00:00.000Z';
const SEALED_FROM = PRE_HOLDOUT_TO;
const IMPLEMENTATION_STATUS = 'CONTRACT_ONLY_NO_CANDLE_READ';
const MANIFEST_PATH = path.resolve(
  __dirname,
  '..',
  'data',
  'trading',
  'historical_candles',
  SYMBOL,
  TIMEFRAME,
  'manifest.json',
);
const DEFAULT_OUTPUT_PATH = path.resolve(
  __dirname,
  '..',
  'reports',
  'nas100-m15-adaptive-trend-pullback-continuation-exploratory-20260730.json',
);
const TEST_PATH = path.resolve(
  __dirname,
  '..',
  'tests',
  'explore-nas100-m15-adaptive-trend-pullback-continuation.test.js',
);

function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  Object.values(value).forEach(deepFreeze);
  return Object.freeze(value);
}

const PHASE_A_GATES = deepFreeze({
  structurallyValidRows: true,
  maximumInvalidTimeCount: 0,
  maximumOutsideFrozenRangeCount: 0,
  maximumDuplicateCount: 0,
  maximumOutOfOrderCount: 0,
  maximumOffGridCount: 0,
  maximumMissingRequiredFieldCount: 0,
  maximumInvalidOhlcGeometryCount: 0,
  maximumInvalidSpreadCount: 0,
  minimumRows: 50000,
  minimumObservedCacheLabelMonths: 28,
  minimumExactConsecutiveM15Transitions: 50000,
  minimumCausalFeatureReadyRows: 15000,
  openedSealedChunk: false,
});

const BASE_SIGNAL_PARAMETERS = deepFreeze({
  fastEMA: 20,
  slowEMA: 50,
  slowEMASlopeBars: 12,
  atrPeriod: 14,
  pullbackBars: 3,
  minimumCounterTrendBars: 2,
  fastEmaNeighborhoodAtr: 0.5,
  confirmationMinimumBodyToRange: 0.55,
  cooldownExactCandidateBars: 16,
});

const SIGNAL_GATES = deepFreeze({
  minimumIndependentEvents: 180,
  minimumMinorityDirectionEvents: 50,
  minimumEventMonths: 24,
  maximumSingleMonthShare: 0.10,
  maximumTopThreeMonthShare: 0.25,
  minimumPerturbationCountRatio: 0.65,
  maximumPerturbationCountRatio: 1.35,
  requiredSharedTimestampDirectionAgreement: 1.0,
  minimumPerturbationJaccard: 0.35,
  allPerturbationsRequired: true,
});

const PERTURBATIONS = deepFreeze([
  {
    id: 'fast_ema_16',
    changedField: 'fastEMA',
    parameters: { ...BASE_SIGNAL_PARAMETERS, fastEMA: 16 },
  },
  {
    id: 'fast_ema_24',
    changedField: 'fastEMA',
    parameters: { ...BASE_SIGNAL_PARAMETERS, fastEMA: 24 },
  },
  {
    id: 'slow_ema_40',
    changedField: 'slowEMA',
    parameters: { ...BASE_SIGNAL_PARAMETERS, slowEMA: 40 },
  },
  {
    id: 'slow_ema_60',
    changedField: 'slowEMA',
    parameters: { ...BASE_SIGNAL_PARAMETERS, slowEMA: 60 },
  },
  {
    id: 'pullback_bars_2',
    changedField: 'pullbackBars',
    parameters: { ...BASE_SIGNAL_PARAMETERS, pullbackBars: 2 },
  },
  {
    id: 'pullback_bars_4',
    changedField: 'pullbackBars',
    parameters: { ...BASE_SIGNAL_PARAMETERS, pullbackBars: 4 },
  },
  {
    id: 'confirmation_body_ratio_0_45',
    changedField: 'confirmationMinimumBodyToRange',
    parameters: {
      ...BASE_SIGNAL_PARAMETERS,
      confirmationMinimumBodyToRange: 0.45,
    },
  },
  {
    id: 'confirmation_body_ratio_0_65',
    changedField: 'confirmationMinimumBodyToRange',
    parameters: {
      ...BASE_SIGNAL_PARAMETERS,
      confirmationMinimumBodyToRange: 0.65,
    },
  },
]);

const DESIGN_WINDOW = deepFreeze({
  from: DATA_FROM,
  toExclusive: '2025-01-01T00:00:00.000Z',
});

const VALIDATION_WINDOW = deepFreeze({
  from: DESIGN_WINDOW.toExclusive,
  toExclusive: PRE_HOLDOUT_TO,
});

const REPLAY_CANDIDATES = deepFreeze(
  [1.2, 1.5].flatMap((stopATR) => (
    [1.5, 2.0].flatMap((targetR) => (
      [6, 12].map((maxHoldHours) => ({
        id:
          `stop_${stopATR.toFixed(2)}_target_${targetR.toFixed(2)}`
          + `_hold_${maxHoldHours}h`,
        stopATR,
        targetR,
        maxHoldHours,
        maxHoldBars: maxHoldHours * 4,
      }))
    ))
  )),
);

const COST_SCENARIOS = deepFreeze({
  baseline: {
    id: 'BASELINE_ACTUAL_SPREAD_SLIPPAGE_0_5_INDEX_POINT_PER_SIDE',
    spreadSource: 'actual_entry_candle_spread_as_round_trip_cost',
    spreadMultiplier: 1.0,
    slippagePerSideIndexPoints: 0.5,
  },
  stress: {
    id: 'STRESS_1_5X_ACTUAL_SPREAD_SLIPPAGE_1_0_INDEX_POINT_PER_SIDE',
    spreadSource: 'actual_entry_candle_spread_as_round_trip_cost',
    spreadMultiplier: 1.5,
    slippagePerSideIndexPoints: 1.0,
  },
});

const BASELINES = deepFreeze([
  {
    id: 'SAME_EVENT_FIXED_LONG',
    eventSource: 'base_signal_event_timestamps',
    directionPolicy: 'LONG',
  },
  {
    id: 'SAME_EVENT_FIXED_SHORT',
    eventSource: 'base_signal_event_timestamps',
    directionPolicy: 'SHORT',
  },
  {
    id: 'SAME_EVENT_SEEDED_RANDOM_DIRECTION',
    eventSource: 'base_signal_event_timestamps',
    directionPolicy: 'SEEDED_RANDOM',
    seed:
      'NAS100_M15_ADAPTIVE_TREND_PULLBACK_CONTINUATION_20260730_DIRECTION_SEED',
  },
  {
    id: 'SIMPLE_EMA20_EMA50_CROSS',
    eventSource: 'independently_rebuilt_causal_gap_reset',
    directionPolicy: 'FOLLOW_EMA_CROSS',
  },
  {
    id: 'NO_CONFIRMATION_PULLBACK',
    eventSource: 'independently_rebuilt_causal_gap_reset',
    directionPolicy: 'FOLLOW_TREND_AFTER_PULLBACK_WITHOUT_CONFIRMATION_BREAK',
  },
]);

const EXPLORATORY_ACCEPTANCE = deepFreeze({
  evidenceLabel: 'EXPLORATORY_UNTRUSTED',
  minimumValidationTrades: 60,
  minimumValidationProfitFactor: 1.20,
  minimumValidationNetRExclusive: 0,
  maximumValidationDrawdownR: 15,
  requiredPositiveValidationHalves: ['2025-H1', '2025-H2'],
  minimumStressProfitFactor: 1.05,
  minimumStressNetR: 0,
  requireDesignValidationSameNetDirection: true,
  finalistSelection: 'FORBIDDEN',
  promotionMeaning: 'none; no edge, Paper, Live, or trading permission',
});

const MANIFEST_FEASIBILITY_AT_FREEZE = deepFreeze({
  evidenceScope:
    'manifest_metadata_only; no_candle_chunk_signal_or_outcome_was_read',
  manifestSha256:
    '8579b1ca4ccd3eca93b65c7717d35f05bea359deb4586145d5e31d96c49836a8',
  frozenWindowObservedChunkMonths: 30,
  frozenWindowManifestRowCount: 58284,
  firstObservedChunk: {
    month: '2023-07',
    from: '2023-07-03T01:00:00.000Z',
    to: '2023-07-31T23:45:00.000Z',
    count: 1901,
  },
  lastObservedChunk: {
    month: '2025-12',
    from: '2025-12-01T01:00:00.000Z',
    to: '2025-12-31T23:45:00.000Z',
    count: 1988,
  },
  optimisticExactTransitionUpperBound: 58254,
  optimisticFeatureReadyUpperBoundWithSixtyOneRowWarmupPerMonthlyChunk: 56454,
  overlappingFailedRanges: [
    {
      from: '2020-07-02T00:00:00.000Z',
      to: '2021-07-03T00:00:00.000Z',
      reason: 'empty_mt5_response',
      attemptCount: 1,
    },
  ],
  feasibilityChecks: {
    rowGateNotContradicted: true,
    observedMonthGateNotContradicted: true,
    exactTransitionGateNotContradictedButNotProven: true,
    causalFeatureReadyGateNotContradictedButNotProven: true,
  },
  conclusion:
    'NO_MANIFEST_ONLY_IMPOSSIBILITY; exact_transition_and_feature_ready_gates_remain_for_phase_A_candle_audit',
  failedRangeMeaning:
    'unobserved_only; never_fill_synthesize_or_count_as_zero_event',
});

const FROZEN_CONTRACT = deepFreeze({
  researchId: RESEARCH_ID,
  identityStatus: 'ISOLATED_EXPLORATORY_UNREGISTERED',
  implementationStatus: IMPLEMENTATION_STATUS,
  preCodeDecision:
    'CONTRACT_FROZEN; PHASE_A_DIAGNOSTIC_REQUIRED_BEFORE_SIGNAL_OR_REPLAY',
  parentFailureFamily: {
    directParentResearchId: PARENT_RESEARCH_ID,
    broaderFamily:
      'NAS100_TREND_PULLBACK_CONTINUATION_V1_and_adaptive_H1_trial_debt',
    cumulativeTrialDebtInherited: true,
    parentFailure:
      'H1_data_contract_rejected_before_signal_or_outcome_due_to_rows_months_and_exact_transition_support',
    materiallyNewInformation:
      'new_M15_observed_bar_intraday_horizon_with_short_gap_reachable_EMA20_EMA50_state; not_a_reset_of_family_trial_debt',
    duplicateClaim: false,
  },
  hypothesis: {
    mechanism:
      'within_an_exact_M15_intraday_trend_segment_a_short_countertrend_pullback_toward_fast_EMA_followed_by_strong_trend_direction_reconfirmation_may_continue',
    causalChain:
      'observed_closed_M15_bars_to_gap_reset_trend_state_to_countertrend_pullback_to_closed_confirmation_to_next_exact_M15_entry',
    nullAlternative:
      'event_support_or_perturbation_stability_fails_or_exploratory_replay_does_not_pass_all_frozen_acceptance_gates',
    sessionClaim: 'none',
  },
  manifestFeasibilityAtFreeze: MANIFEST_FEASIBILITY_AT_FREEZE,
  input: {
    symbol: SYMBOL,
    timeframe: TIMEFRAME,
    halfOpen: {
      from: DATA_FROM,
      toExclusive: PRE_HOLDOUT_TO,
    },
    sealedFrom: SEALED_FROM,
    sealedRule:
      '2026_01_and_later_must_not_be_requested_opened_loaded_mapped_counted_or_hashed',
    preFreezeAccess: 'manifest_metadata_only',
    laterPhaseAAccess:
      'only_existing_manifest_chunks_overlapping_frozen_half_open_window',
    sessionInvariant: true,
    orderInvariantToConstantLabelShift: true,
    exactM15Only: true,
    exactDeltaMs: FIFTEEN_MINUTES_MS,
    gapReset:
      'every_non_exact_M15_transition_resets_EMA_ATR_slope_pullback_confirmation_and_cooldown_state',
    missingPeriodMeaning:
      'unobserved_not_flat_not_zero_volatility_not_zero_event',
    requiredFields: ['time', 'open', 'high', 'low', 'close', 'spread'],
    forbiddenAlignment: [
      'fixed_session',
      'timezone_selector',
      'nearest_neighbor',
      'forward_fill',
      'resampling',
      'synthetic_flat_candles',
    ],
  },
  phaseA: {
    outcomeAccess: 'FORBIDDEN',
    signalAccess: 'FORBIDDEN',
    gates: PHASE_A_GATES,
    observedMonthDefinition:
      'distinct_cache_label_months_with_at_least_one_structurally_valid_row_inside_frozen_window',
    exactTransitionDefinition:
      'adjacent_structurally_valid_projected_rows_exactly_15_minutes_apart',
    featureInitialization: {
      ema:
        'per_exact_segment_simple_average_seed_after_period_complete_then_recursive_close_EMA',
      atr:
        'per_exact_segment_Wilder_ATR14_seeded_after_14_complete_causal_true_ranges',
      slope:
        'slow_EMA_current_minus_slow_EMA_12_exact_bars_earlier_within_same_segment',
    },
    causalFeatureReadyDefinition:
      'row_has_finite_gap_local_EMA20_EMA50_slow_EMA_12bar_slope_and_Wilder_ATR14_using_current_complete_bar_and_earlier_only',
    warmupImplication:
      'slow_EMA50_plus_12bar_slope_requires_at_least_62_contiguous_M15_rows_in_a_gap_local_segment',
    overlappingFailedRangeTreatment:
      'audit_and_preserve_as_unobserved; never_fill_or_count; not_a_substitute_for_observed_row_month_transition_or_feature_ready_gates',
    failureStatus: 'STOP_DATA_CONTRACT',
  },
  phaseB: {
    executionPermission: 'ONLY_IF_ALL_PHASE_A_GATES_PASS',
    outcomeAccess: 'FORBIDDEN',
    causalAvailability: 'current_complete_bar_and_earlier_only',
    parameters: BASE_SIGNAL_PARAMETERS,
    featureContract: {
      fastEMA: 20,
      slowEMA: 50,
      slowEMASlopeBars: 12,
      atrPeriod: 14,
      gapReset: 'every_non_exact_M15_transition',
      reason:
        'intraday_observed_bar_state_avoids_unreachable_192_768_scaling_across_normal_index_maintenance_gaps',
    },
    signalContract: {
      longRegime: 'EMA20_gt_EMA50_and_slow_EMA_12bar_slope_gt_0',
      shortRegime: 'EMA20_lt_EMA50_and_slow_EMA_12bar_slope_lt_0',
      pullback:
        'prior_3_exact_M15_bars_include_at_least_2_countertrend_bars_and_net_displacement_is_countertrend',
      preConfirmationClose:
        'last_pullback_close_remains_on_correct_EMA50_side',
      fastTouch:
        'at_least_one_pullback_bar_range_is_within_or_crosses_0_5_ATR_of_its_gap_local_EMA20',
      confirmation:
        'current_closed_bar_is_trend_direction_body_to_range_gte_0_55_and_breaks_previous_bar_high_or_low',
      candidate:
        'next_exact_M15_timestamp_exists_but_candidate_OHLC_and_spread_are_forbidden',
      cooldown:
        '16_exact_candidate_bars; non_exact_gap_resets_cooldown_state',
    },
    gates: SIGNAL_GATES,
    perturbations: PERTURBATIONS,
    perturbationRule:
      'independently_rebuild_all_gap_local_features_events_and_cooldown_for_each_of_exactly_eight_perturbations',
    failureStatus: 'STOP_SIGNAL_INSTABILITY',
    rescueProhibition:
      'do_not_lower_A_or_B_gates_change_features_signal_perturbations_cooldown_or_window_after_observing_counts',
  },
  phaseC: {
    executionPermission:
      'ONLY_IF_PHASE_A_AND_ALL_PHASE_B_GATES_PASS',
    initialStatus: 'NOT_RUN',
    evidenceLabel: 'EXPLORATORY_UNTRUSTED',
    noFinalHoldoutClaim: true,
    noEdgeClaim: true,
    designWindow: DESIGN_WINDOW,
    validationWindow: VALIDATION_WINDOW,
    sealedFrom: SEALED_FROM,
    entry: 'next_exact_M15_open',
    exitPath:
      'exact_M15_only; skip_and_diagnose_any_trade_whose_required_path_crosses_a_non_exact_gap_or_window_boundary',
    sameBarCollision: 'pessimistic_stop_first',
    candidates: REPLAY_CANDIDATES,
    costScenarios: COST_SCENARIOS,
    baselines: BASELINES,
    baselineContracts: {
      sameEventDirections:
        'base_event_timestamps_with_fixed_LONG_fixed_SHORT_or_frozen_seed_random_direction',
      simpleEmaCross:
        'gap_local_EMA20_EMA50_cross_then_next_exact_M15_timestamp',
      noConfirmationPullback:
        'same_gap_local_trend_and_pullback_contract_without_confirmation_body_or_previous_bar_break',
    },
    acceptance: EXPLORATORY_ACCEPTANCE,
    outputRule:
      'all_eight_candidates_and_all_five_baselines; no_best_only_no_ranking_no_finalist',
    mutationProhibition:
      'do_not_change_A_or_B_gates_features_signal_perturbations_cooldown_windows_costs_candidate_grid_acceptance_or_baselines_from_phase_C_results',
  },
  outcomeGovernance: {
    beforePhaseC:
      'P_L_PF_win_rate_future_return_MFE_MAE_exit_price_and_all_other_outcomes_forbidden',
    phaseC:
      'permitted_only_after_A_and_B_pass_and_always_EXPLORATORY_UNTRUSTED',
  },
  permissions: {
    candleChunksReadAtFreeze: false,
    signalCalculatedAtFreeze: false,
    outcomeCalculatedAtFreeze: false,
    strategyLogicCreated: false,
    testCreated: false,
    reportCreated: false,
    registryChanged: false,
    defaultsChanged: false,
    persistenceChanged: false,
    runtimeChanged: false,
    wikiChanged: false,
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

const CACHE_DIRECTORY = path.dirname(MANIFEST_PATH);
const OUTCOME_GOVERNANCE_KEYS = new Set([
  'outcomeAccess',
  'outcomeAudit',
  'outcomeFieldsRead',
  'noOutcomeFieldsRead',
  'outcomeGovernance',
  'outcomeCalculatedAtFreeze',
  'phaseCOutcomeScope',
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
  'maximumdrawdownr',
  'maxdrawdownr',
  'trades',
  'wins',
  'losses',
]);
const PHASE_C_OUTCOME_SCOPE = 'NOT_OPENED';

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
    value.forEach((item, index) => (
      assertNoOutcomeFields(item, `${trail}[${index}]`)
    ));
    return true;
  }
  if (!value || typeof value !== 'object') return true;
  for (const [key, child] of Object.entries(value)) {
    if (isOutcomeField(key)) {
      const error = new Error(`forbidden outcome field at ${trail}.${key}`);
      error.code = 'FORBIDDEN_OUTCOME_FIELD';
      throw error;
    }
    assertNoOutcomeFields(child, `${trail}.${key}`);
  }
  return true;
}

function assertReportOutcomePermissions(report) {
  const phaseCNotOpened =
    report.phaseC?.phaseCOutcomeScope === PHASE_C_OUTCOME_SCOPE
    && report.phaseC?.runnerGates?.phaseCRan === false;
  if (!phaseCNotOpened) {
    throw new Error(
      'Phase C outcome scope must remain NOT_OPENED after frozen Phase B stop',
    );
  }
  const visit = (value, trail) => {
    if (trail === '$.frozenContract') return;
    if (Array.isArray(value)) {
      value.forEach((item, index) => visit(item, `${trail}[${index}]`));
      return;
    }
    if (!value || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
      if (isOutcomeField(key)) {
        throw new Error(
          `outcome field outside permitted Phase C at ${trail}.${key}`,
        );
      }
      visit(child, `${trail}.${key}`);
    }
  };
  visit(report, '$');
  return {
    passed: true,
    phaseCOutcomeScope: PHASE_C_OUTCOME_SCOPE,
  };
}

function projectCandle(row = {}) {
  return {
    time: String(row.time || ''),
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
  const toExclusiveEpoch = toEpoch(toExclusive);
  const audit = {
    count: rows.length,
    first: rows[0]?.time || null,
    last: rows.at(-1)?.time || null,
    invalidTimeCount: 0,
    outsideFrozenRangeCount: 0,
    duplicateCount: 0,
    outOfOrderCount: 0,
    offGridCount: 0,
    missingRequiredFieldCount: 0,
    invalidOhlcGeometryCount: 0,
    invalidSpreadCount: 0,
  };
  const seen = new Set();
  let previousEpoch = null;
  for (const row of rows) {
    const epoch = toEpoch(row.time);
    if (epoch == null) audit.invalidTimeCount += 1;
    if (epoch == null || epoch < fromEpoch || epoch >= toExclusiveEpoch) {
      audit.outsideFrozenRangeCount += 1;
    }
    if (epoch != null && epoch % FIFTEEN_MINUTES_MS !== 0) {
      audit.offGridCount += 1;
    }
    if (epoch != null && seen.has(epoch)) audit.duplicateCount += 1;
    if (epoch != null) seen.add(epoch);
    if (previousEpoch != null && epoch != null && epoch <= previousEpoch) {
      audit.outOfOrderCount += 1;
    }
    if (epoch != null) previousEpoch = epoch;
    const values = ['open', 'high', 'low', 'close', 'spread']
      .map((field) => Number(row[field]));
    if (!values.every(Number.isFinite)) {
      audit.missingRequiredFieldCount += 1;
      continue;
    }
    const [open, high, low, close, spread] = values;
    if (!(open > 0 && high > 0 && low > 0 && close > 0)
      || high < Math.max(open, close)
      || low > Math.min(open, close)
      || high < low) {
      audit.invalidOhlcGeometryCount += 1;
    }
    if (spread < 0) audit.invalidSpreadCount += 1;
  }
  audit.passed = [
    audit.count > 0,
    audit.invalidTimeCount === 0,
    audit.outsideFrozenRangeCount === 0,
    audit.duplicateCount === 0,
    audit.outOfOrderCount === 0,
    audit.offGridCount === 0,
    audit.missingRequiredFieldCount === 0,
    audit.invalidOhlcGeometryCount === 0,
    audit.invalidSpreadCount === 0,
  ].every(Boolean);
  return audit;
}

function overlapsChunk(chunk, fromEpoch, toExclusiveEpoch) {
  const chunkFrom = toEpoch(chunk?.from);
  const chunkTo = toEpoch(chunk?.to);
  return chunkFrom != null
    && chunkTo != null
    && chunkFrom < toExclusiveEpoch
    && chunkTo >= fromEpoch;
}

function rangeOverlapsHalfOpen(range, fromEpoch, toExclusiveEpoch) {
  const rangeFrom = toEpoch(range?.from);
  const rangeTo = toEpoch(range?.to);
  return rangeFrom != null
    && rangeTo != null
    && rangeFrom < toExclusiveEpoch
    && rangeTo > fromEpoch;
}

function loadCache({
  cacheDirectory = CACHE_DIRECTORY,
  from = DATA_FROM,
  toExclusive = PRE_HOLDOUT_TO,
  expectedManifestSha256 =
    MANIFEST_FEASIBILITY_AT_FREEZE.manifestSha256,
  fsModule = fs,
  gunzipSync = zlib.gunzipSync,
} = {}) {
  if (from !== DATA_FROM || toExclusive !== PRE_HOLDOUT_TO) {
    const error = new Error(
      `Frozen range must remain [${DATA_FROM}, ${PRE_HOLDOUT_TO})`,
    );
    error.code = 'FROZEN_RANGE_MISMATCH';
    throw error;
  }
  const manifestPath = path.join(cacheDirectory, 'manifest.json');
  const manifestBuffer = fsModule.readFileSync(manifestPath);
  const manifestSha256 = sha256(manifestBuffer);
  if (expectedManifestSha256
    && manifestSha256 !== expectedManifestSha256) {
    const error = new Error(
      'Manifest changed after contract freeze; use a new research identity',
    );
    error.code = 'FROZEN_MANIFEST_MISMATCH';
    throw error;
  }
  const manifest = JSON.parse(manifestBuffer.toString('utf8'));
  if (manifest.symbol !== SYMBOL || manifest.timeframe !== TIMEFRAME) {
    const error = new Error(
      `Manifest identity mismatch: ${manifest.symbol}/${manifest.timeframe}`,
    );
    error.code = 'MANIFEST_IDENTITY_MISMATCH';
    throw error;
  }
  const fromEpoch = toEpoch(from);
  const toExclusiveEpoch = toEpoch(toExclusive);
  const chunks = Object.entries(manifest.chunks || {})
    .map(([cacheLabelMonth, chunk]) => ({ cacheLabelMonth, ...chunk }))
    .filter((chunk) => overlapsChunk(chunk, fromEpoch, toExclusiveEpoch))
    .sort((left, right) => toEpoch(left.from) - toEpoch(right.from));
  const crossingSealed = chunks.filter(
    (chunk) => toEpoch(chunk.to) >= toExclusiveEpoch,
  );
  if (crossingSealed.length) {
    const error = new Error(
      `Chunk crosses sealed boundary and cannot be opened: ${
        crossingSealed.map((chunk) => chunk.file).join(', ')
      }`,
    );
    error.code = 'SEALED_CHUNK_CROSSES_BOUNDARY';
    error.chunkFiles = crossingSealed.map((chunk) => chunk.file);
    throw error;
  }

  const root = path.resolve(cacheDirectory);
  const openedChunkFiles = [];
  const openedChunkMetadata = [];
  const rows = [];
  for (const chunk of chunks) {
    const filePath = path.resolve(cacheDirectory, String(chunk.file || ''));
    if (filePath !== root
      && !filePath.startsWith(`${root}${path.sep}`)) {
      const error = new Error(`Chunk path escapes cache directory: ${chunk.file}`);
      error.code = 'CHUNK_PATH_ESCAPE';
      throw error;
    }
    const payload = JSON.parse(
      gunzipSync(fsModule.readFileSync(filePath)).toString('utf8'),
    );
    if (!Array.isArray(payload)) {
      throw new Error(`Invalid chunk payload: ${filePath}`);
    }
    assertNoOutcomeFields(payload, `rawChunk.${chunk.file}`);
    openedChunkFiles.push(chunk.file);
    openedChunkMetadata.push({
      cacheLabelMonth: chunk.cacheLabelMonth,
      file: chunk.file,
      from: chunk.from,
      to: chunk.to,
      count: chunk.count,
    });
    for (const rawRow of payload) {
      const epoch = toEpoch(rawRow.time);
      if (epoch >= fromEpoch && epoch < toExclusiveEpoch) {
        rows.push(projectCandle(rawRow));
      }
    }
  }
  const manifestFailedRanges = (manifest.failedRanges || []).map((range) => ({
    from: range.from,
    to: range.to,
    reason: range.reason,
    attemptCount: range.attemptCount,
  }));
  const overlappingFailedRanges = manifestFailedRanges.filter(
    (range) => rangeOverlapsHalfOpen(
      range,
      fromEpoch,
      toExclusiveEpoch,
    ),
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
    manifestSha256,
    openedChunkFiles,
    openedChunkMetadata,
    openedSealedChunk: false,
    rows,
    audit: auditRows(rows, from, toExclusive),
    seriesSha256,
    manifestFailedRanges,
    overlappingFailedRanges,
  };
}

function buildSeriesStructure(rows) {
  const epochs = rows.map((row) => toEpoch(row.time));
  const gapBefore = rows.map((row, index) => (
    index > 0
    && epochs[index] - epochs[index - 1] !== FIFTEEN_MINUTES_MS
      ? 1
      : 0
  ));
  const gapPrefix = new Array(rows.length + 1).fill(0);
  const segmentId = new Array(rows.length).fill(0);
  const segmentOffset = new Array(rows.length).fill(0);
  const gaps = [];
  const segmentLengths = [];
  let currentSegment = 0;
  let currentOffset = 0;
  for (let index = 0; index < rows.length; index += 1) {
    if (gapBefore[index]) {
      segmentLengths.push(currentOffset);
      currentSegment += 1;
      currentOffset = 0;
      const deltaMinutes =
        (epochs[index] - epochs[index - 1]) / (60 * 1000);
      gaps.push({
        previousTime: rows[index - 1].time,
        currentTime: rows[index].time,
        deltaMinutes: round(deltaMinutes),
        missingM15Slots: Number.isInteger(deltaMinutes / 15)
          ? Math.max(0, deltaMinutes / 15 - 1)
          : null,
      });
    }
    segmentId[index] = currentSegment;
    segmentOffset[index] = currentOffset;
    currentOffset += 1;
    gapPrefix[index + 1] = gapPrefix[index] + gapBefore[index];
  }
  if (rows.length) segmentLengths.push(currentOffset);
  const exactConsecutiveM15Transitions =
    Math.max(0, rows.length - 1 - gaps.length);
  return {
    epochs,
    gapBefore,
    gapPrefix,
    segmentId,
    segmentOffset,
    segmentLengths,
    segmentCount: segmentLengths.length,
    gapCount: gaps.length,
    exactConsecutiveM15Transitions,
    timestampOnlyBaseFeatureReadyRows: segmentLengths.reduce(
      (sum, length) => sum + Math.max(
        0,
        length
          - (
            BASE_SIGNAL_PARAMETERS.slowEMA
            + BASE_SIGNAL_PARAMETERS.slowEMASlopeBars
            - 1
          ),
      ),
      0,
    ),
    maximumSegmentLength: segmentLengths.length
      ? Math.max(...segmentLengths)
      : 0,
    gaps,
  };
}

function exactM15Window(structure, startIndex, endIndex) {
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
  if (!row) return null;
  const high = Number(row.high);
  const low = Number(row.low);
  if (![high, low].every(Number.isFinite)) return null;
  const highLow = high - low;
  if (index === 0 || structure.gapBefore[index]) return highLow;
  const previousClose = Number(rows[index - 1].close);
  if (!Number.isFinite(previousClose)) return null;
  return Math.max(
    highLow,
    Math.abs(high - previousClose),
    Math.abs(low - previousClose),
  );
}

function normalizeSignalParameters(overrides = {}) {
  return Object.freeze({
    ...BASE_SIGNAL_PARAMETERS,
    ...overrides,
  });
}

function mean(values) {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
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
  let fastEMA = null;
  let slowEMA = null;
  let atr = null;
  let fastSeed = [];
  let slowSeed = [];
  let trueRangeSeed = [];
  const lastIndex = Math.min(rows.length - 1, throughIndex);
  for (let index = 0; index <= lastIndex; index += 1) {
    const reset = index === 0 || structure.gapBefore[index];
    const close = Number(rows[index].close);
    const range = trueRange(rows, structure, index);
    if (reset) {
      fastEMA = null;
      slowEMA = null;
      atr = null;
      fastSeed = [];
      slowSeed = [];
      trueRangeSeed = [];
    }

    fastSeed.push(close);
    slowSeed.push(close);
    trueRangeSeed.push(range);
    const offset = structure.segmentOffset[index];

    if (offset === parameters.fastEMA - 1) {
      fastEMA = mean(fastSeed);
    } else if (offset >= parameters.fastEMA) {
      fastEMA += fastAlpha * (close - fastEMA);
    }
    if (offset === parameters.slowEMA - 1) {
      slowEMA = mean(slowSeed);
    } else if (offset >= parameters.slowEMA) {
      slowEMA += slowAlpha * (close - slowEMA);
    }
    if (offset === parameters.atrPeriod - 1) {
      atr = mean(trueRangeSeed);
    } else if (offset >= parameters.atrPeriod) {
      atr = (
        atr * (parameters.atrPeriod - 1) + range
      ) / parameters.atrPeriod;
    }

    const feature = {
      segmentId: structure.segmentId[index],
      segmentOffset: offset,
      fastEMA: Number.isFinite(fastEMA) ? fastEMA : null,
      slowEMA: Number.isFinite(slowEMA) ? slowEMA : null,
      slowSlope: null,
      atr: Number.isFinite(atr) ? atr : null,
      ready: false,
    };
    const slopeReferenceIndex = index - parameters.slowEMASlopeBars;
    if (Number.isFinite(feature.slowEMA)
      && slopeReferenceIndex >= 0
      && structure.segmentId[slopeReferenceIndex]
        === structure.segmentId[index]
      && Number.isFinite(features[slopeReferenceIndex]?.slowEMA)) {
      feature.slowSlope = (
        feature.slowEMA - features[slopeReferenceIndex].slowEMA
      ) / parameters.slowEMASlopeBars;
    }
    feature.ready = [
      feature.fastEMA,
      feature.slowEMA,
      feature.slowSlope,
      feature.atr,
    ].every(Number.isFinite) && feature.atr > 0;
    features[index] = feature;
  }
  return {
    parameters,
    features,
    featureReadyCount: features.filter((feature) => feature?.ready).length,
  };
}

function candleDistanceToLevel(row, level) {
  const low = Number(row.low);
  const high = Number(row.high);
  if (level >= low && level <= high) return 0;
  return Math.min(Math.abs(low - level), Math.abs(high - level));
}

function detectRegime(feature) {
  if (!feature?.ready) return null;
  if (feature.fastEMA > feature.slowEMA && feature.slowSlope > 0) {
    return 'LONG';
  }
  if (feature.fastEMA < feature.slowEMA && feature.slowSlope < 0) {
    return 'SHORT';
  }
  return null;
}

function evaluateSignalAtIndex({
  rows,
  structure,
  features,
  confirmationIndex,
  parameters = BASE_SIGNAL_PARAMETERS,
}) {
  const candidateIndex = confirmationIndex + 1;
  const pullbackStart = confirmationIndex - parameters.pullbackBars;
  const regimeIndex = pullbackStart - 1;
  if (regimeIndex < 0
    || candidateIndex >= rows.length
    || !exactM15Window(structure, regimeIndex, candidateIndex)) {
    return { status: 'reject', reason: 'missing_exact_sequence' };
  }
  const regimeFeature = features[regimeIndex];
  const direction = detectRegime(regimeFeature);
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
  const correctSlowSide = direction === 'LONG'
    ? Number(lastPullback.close) > lastFeature.slowEMA
    : Number(lastPullback.close) < lastFeature.slowEMA;
  if (!correctSlowSide) {
    return { status: 'reject', reason: 'preconfirmation_slow_side' };
  }
  const touchedFastNeighborhood = pullbackIndices.some((index) => {
    const rowFeature = features[index];
    return rowFeature
      && Number.isFinite(rowFeature.fastEMA)
      && Number.isFinite(rowFeature.atr)
      && rowFeature.atr > 0
      && candleDistanceToLevel(rows[index], rowFeature.fastEMA)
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
  const directionPass = direction === 'LONG'
    ? Number(confirmation.close) > Number(confirmation.open)
      && Number(confirmation.close) > Number(lastPullback.high)
    : Number(confirmation.close) < Number(confirmation.open)
      && Number(confirmation.close) < Number(lastPullback.low);
  if (!directionPass) {
    return { status: 'reject', reason: 'confirmation_break' };
  }
  const confirmationFeature = features[confirmationIndex];
  if (!confirmationFeature?.ready
    || !Number.isFinite(confirmationFeature.atr)
    || confirmationFeature.atr <= 0) {
    return { status: 'reject', reason: 'confirmation_feature_warmup' };
  }
  const candidateTime = String(rows[candidateIndex].time);
  const event = {
    id: `${candidateTime}|${direction}`,
    candidateTime,
    candidateIndex,
    cacheLabelMonth: candidateTime.slice(0, 7),
    direction,
    regimeTime: rows[regimeIndex].time,
    regimeIndex,
    confirmationTime: confirmation.time,
    confirmationIndex,
    atrAtConfirmation: round(confirmationFeature.atr, 10),
    candidatePriceRead: false,
    formationContract:
      'gap_local_M15_pre_pullback_trend_then_pullback_confirmation_next_exact_timestamp',
  };
  assertNoOutcomeFields(event, 'phaseB.event');
  return { status: 'candidate', event };
}

function cooldownAllows(
  lastAcceptedIndex,
  candidateIndex,
  cooldownExactBars,
  structure = null,
) {
  if (lastAcceptedIndex == null) return true;
  if (structure
    && structure.segmentId[lastAcceptedIndex]
      !== structure.segmentId[candidateIndex]) {
    return true;
  }
  return candidateIndex - lastAcceptedIndex >= cooldownExactBars;
}

function summarizeEvents(events) {
  const directionCounts = { LONG: 0, SHORT: 0 };
  const monthCounts = {};
  for (const event of events) {
    directionCounts[event.direction] += 1;
    monthCounts[event.cacheLabelMonth] =
      Number(monthCounts[event.cacheLabelMonth] || 0) + 1;
  }
  const sortedCounts = Object.values(monthCounts)
    .sort((left, right) => right - left);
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
    maximumSingleMonthShare: eventCount
      ? round((sortedCounts[0] || 0) / eventCount)
      : 0,
    topThreeMonthShare: eventCount
      ? round(
        sortedCounts.slice(0, 3)
          .reduce((sum, value) => sum + value, 0) / eventCount,
      )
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
    rejectionCounts[reason] = Number(rejectionCounts[reason] || 0) + 1;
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
      parameters.cooldownExactCandidateBars,
      structure,
    )) {
      increment('cooldown');
      continue;
    }
    events.push(evaluated.event);
    lastAcceptedIndex = evaluated.event.candidateIndex;
  }
  const result = {
    parameters,
    gapCount: structure.gapCount,
    segmentCount: structure.segmentCount,
    featureReadyCount: builtFeatures.featureReadyCount,
    rawCandidatesBeforeCooldown,
    rejectionCounts,
    ...summarizeEvents(events),
    events,
  };
  assertNoOutcomeFields(result, 'phaseB.funnel');
  return result;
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
    countRatio: reference.size
      ? round(candidate.size / reference.size)
      : null,
    sharedTimestamps: shared.length,
    sharedTimestampDirectionAgreement: shared.length
      ? round(directionMatches / shared.length)
      : 0,
    jaccard: union.size ? round(shared.length / union.size) : 0,
  };
}

function evaluatePhaseBGate(
  baseline,
  perturbationRows,
  gates = SIGNAL_GATES,
) {
  const distributionChecks = {
    minimumIndependentEvents:
      baseline.eventCount >= gates.minimumIndependentEvents,
    minimumMinorityDirectionEvents:
      baseline.minorityDirectionEvents
        >= gates.minimumMinorityDirectionEvents,
    minimumEventMonths:
      baseline.eventMonths >= gates.minimumEventMonths,
    maximumSingleMonthShare:
      baseline.maximumSingleMonthShare <= gates.maximumSingleMonthShare,
    maximumTopThreeMonthShare:
      baseline.topThreeMonthShare <= gates.maximumTopThreeMonthShare,
  };
  const expectedIds = new Set(PERTURBATIONS.map((row) => row.id));
  const perturbationSetExact =
    perturbationRows.length === PERTURBATIONS.length
    && new Set(perturbationRows.map((row) => row.id)).size
      === PERTURBATIONS.length
    && perturbationRows.every((row) => expectedIds.has(row.id));
  const stabilityChecks = perturbationRows.map((row) => {
    const checks = {
      countRatio:
        Number.isFinite(row.comparison.countRatio)
        && row.comparison.countRatio >= gates.minimumPerturbationCountRatio
        && row.comparison.countRatio <= gates.maximumPerturbationCountRatio,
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
  const distributionPass = Object.values(distributionChecks).every(Boolean);
  const stabilityPass = perturbationSetExact
    && stabilityChecks.every((row) => row.passes);
  return {
    status: distributionPass && stabilityPass
      ? 'PASS_PHASE_B'
      : FROZEN_CONTRACT.phaseB.failureStatus,
    distributionChecks,
    stabilityChecks,
    perturbationSetExact,
    distributionPass,
    stabilityPass,
  };
}

function runPhaseA(input) {
  const structure = buildSeriesStructure(input.rows);
  const featureBuild = buildFeatureRows(input.rows, structure);
  const observedCacheLabelMonths = new Set(
    input.rows.map((row) => row.time.slice(0, 7)),
  ).size;
  const gates = PHASE_A_GATES;
  const checks = {
    structurallyValidRows:
      input.audit.passed === gates.structurallyValidRows,
    maximumInvalidTimeCount:
      input.audit.invalidTimeCount <= gates.maximumInvalidTimeCount,
    maximumOutsideFrozenRangeCount:
      input.audit.outsideFrozenRangeCount
        <= gates.maximumOutsideFrozenRangeCount,
    maximumDuplicateCount:
      input.audit.duplicateCount <= gates.maximumDuplicateCount,
    maximumOutOfOrderCount:
      input.audit.outOfOrderCount <= gates.maximumOutOfOrderCount,
    maximumOffGridCount:
      input.audit.offGridCount <= gates.maximumOffGridCount,
    maximumMissingRequiredFieldCount:
      input.audit.missingRequiredFieldCount
        <= gates.maximumMissingRequiredFieldCount,
    maximumInvalidOhlcGeometryCount:
      input.audit.invalidOhlcGeometryCount
        <= gates.maximumInvalidOhlcGeometryCount,
    maximumInvalidSpreadCount:
      input.audit.invalidSpreadCount <= gates.maximumInvalidSpreadCount,
    minimumRows: input.rows.length >= gates.minimumRows,
    minimumObservedCacheLabelMonths:
      observedCacheLabelMonths >= gates.minimumObservedCacheLabelMonths,
    minimumExactConsecutiveM15Transitions:
      structure.exactConsecutiveM15Transitions
        >= gates.minimumExactConsecutiveM15Transitions,
    minimumCausalFeatureReadyRows:
      featureBuild.featureReadyCount >= gates.minimumCausalFeatureReadyRows,
    openedSealedChunk:
      input.openedSealedChunk === gates.openedSealedChunk,
  };
  const passed = Object.values(checks).every(Boolean);
  const evidence = {
    status: passed ? 'PASS_PHASE_A' : FROZEN_CONTRACT.phaseA.failureStatus,
    gates,
    checks,
    rowCount: input.rows.length,
    observedCacheLabelMonths,
    exactConsecutiveM15Transitions:
      structure.exactConsecutiveM15Transitions,
    causalFeatureReadyRows: featureBuild.featureReadyCount,
    timestampOnlyBaseFeatureReadyRows:
      structure.timestampOnlyBaseFeatureReadyRows,
    segmentCount: structure.segmentCount,
    maximumSegmentLength: structure.maximumSegmentLength,
    gapCount: structure.gapCount,
    gaps: structure.gaps,
    audit: input.audit,
    openedChunkFiles: input.openedChunkFiles,
    openedSealedChunk: input.openedSealedChunk,
    manifestFailedRangeCount: input.manifestFailedRanges.length,
    overlappingFailedRangeCount: input.overlappingFailedRanges.length,
    overlappingFailedRanges: input.overlappingFailedRanges,
    noOutcomeFieldsRead: true,
    signalFieldsRead: false,
  };
  assertNoOutcomeFields(evidence, 'phaseA');
  return { evidence, structure, features: featureBuild.features };
}

function runPhaseB(
  rows,
  { funnelBuilder = buildSignalFunnel } = {},
) {
  const baseline = funnelBuilder(rows, BASE_SIGNAL_PARAMETERS);
  const perturbationRows = PERTURBATIONS.map((perturbation) => {
    const funnel = funnelBuilder(rows, perturbation.parameters);
    return {
      id: perturbation.id,
      changedField: perturbation.changedField,
      parameters: funnel.parameters,
      independentFullRebuild: true,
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
  });
  const gate = evaluatePhaseBGate(baseline, perturbationRows);
  const evidence = {
    status: gate.status,
    contracts: {
      sessionInvariant: true,
      exactM15Only: true,
      gapReset: true,
      candidatePriceRead: false,
      perturbationRebuild:
        'full_gap_local_features_signal_candidate_and_cooldown_rebuild',
    },
    gates: SIGNAL_GATES,
    baseline,
    perturbationRows,
    gate,
    noOutcomeFieldsRead: true,
  };
  assertNoOutcomeFields(evidence, 'phaseB');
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
  fromEpoch = Number.NEGATIVE_INFINITY,
  toExclusiveEpoch = Number.POSITIVE_INFINITY,
}) {
  const lastIndex = entryIndex + maxHoldBars - 1;
  if (!(stopDistance > 0)
    || !Number.isInteger(entryIndex)
    || !Number.isInteger(maxHoldBars)
    || maxHoldBars <= 0
    || entryIndex < 0
    || lastIndex >= rows.length) {
    return { status: 'skip', reason: 'insufficient_exact_exit_path' };
  }
  const entryEpoch = toEpoch(rows[entryIndex].time);
  const lastEpoch = toEpoch(rows[lastIndex].time);
  if (entryEpoch < fromEpoch
    || entryEpoch >= toExclusiveEpoch
    || lastEpoch >= toExclusiveEpoch) {
    return { status: 'skip', reason: 'outside_window_or_crosses_boundary' };
  }
  if (!exactM15Window(structure, entryIndex, lastIndex)) {
    return { status: 'skip', reason: 'non_exact_exit_path' };
  }
  const entryPrice = Number(rows[entryIndex].open);
  const stopPrice = direction === 'LONG'
    ? entryPrice - stopDistance
    : entryPrice + stopDistance;
  const targetPrice = direction === 'LONG'
    ? entryPrice + targetR * stopDistance
    : entryPrice - targetR * stopDistance;
  for (let index = entryIndex; index <= lastIndex; index += 1) {
    const row = rows[index];
    const stopHit = direction === 'LONG'
      ? Number(row.low) <= stopPrice
      : Number(row.high) >= stopPrice;
    const targetHit = direction === 'LONG'
      ? Number(row.high) >= targetPrice
      : Number(row.low) <= targetPrice;
    if (stopHit) {
      return {
        status: 'exit',
        grossR: -1,
        exitIndex: index,
        exitTime: row.time,
        exitReason: targetHit ? 'same_bar_stop_first' : 'stop',
        sameBarCollision: targetHit,
      };
    }
    if (targetHit) {
      return {
        status: 'exit',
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
    status: 'exit',
    grossR,
    exitIndex: lastIndex,
    exitTime: lastRow.time,
    exitReason: 'max_hold',
    sameBarCollision: false,
  };
}

function costPoints(entryRow, costContract) {
  return Number(entryRow.spread)
      * Number(costContract.spreadMultiplier ?? 1)
    + 2 * Number(costContract.slippagePerSideIndexPoints);
}

function halfYearKey(time) {
  const year = String(time).slice(0, 4);
  const month = Number(String(time).slice(5, 7));
  return `${year}-H${month <= 6 ? 1 : 2}`;
}

function summarizeTrades(trades) {
  let grossPositiveR = 0;
  let grossNegativeR = 0;
  let cumulative = 0;
  let peak = 0;
  let maximumDrawdownR = 0;
  const monthlyNetR = {};
  const halfYearNetR = {};
  const directionRows = { LONG: [], SHORT: [] };
  for (const trade of trades) {
    const value = Number(trade.netR);
    if (value > 0) grossPositiveR += value;
    if (value < 0) grossNegativeR += Math.abs(value);
    cumulative += value;
    peak = Math.max(peak, cumulative);
    maximumDrawdownR = Math.max(maximumDrawdownR, peak - cumulative);
    const month = trade.entryTime.slice(0, 7);
    monthlyNetR[month] = Number(monthlyNetR[month] || 0) + value;
    const half = halfYearKey(trade.entryTime);
    halfYearNetR[half] = Number(halfYearNetR[half] || 0) + value;
    directionRows[trade.direction].push(value);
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
    positiveTradeCount:
      trades.filter((trade) => Number(trade.netR) > 0).length,
    negativeTradeCount:
      trades.filter((trade) => Number(trade.netR) < 0).length,
    grossPositiveR: round(grossPositiveR),
    grossNegativeR: round(grossNegativeR),
    profitFactor: grossNegativeR > 0
      ? round(grossPositiveR / grossNegativeR)
      : grossPositiveR > 0 ? 'INF' : null,
    netR: round(cumulative),
    averageR: trades.length ? round(cumulative / trades.length) : null,
    maximumDrawdownR: round(maximumDrawdownR),
    monthlyNetR,
    halfYearNetR,
    requiredHalfRows,
    directions: Object.fromEntries(
      Object.entries(directionRows).map(([direction, values]) => [
        direction,
        {
          tradeCount: values.length,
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
  const skippedReasonCounts = {};
  for (const event of events) {
    const entryEpoch = toEpoch(event.candidateTime);
    if (entryEpoch < fromEpoch || entryEpoch >= toExclusiveEpoch) continue;
    const entryIndex = Number(event.candidateIndex);
    const entryRow = rows[entryIndex];
    if (!entryRow || toEpoch(entryRow.time) !== entryEpoch) {
      skippedReasonCounts.entry_identity_mismatch =
        Number(skippedReasonCounts.entry_identity_mismatch || 0) + 1;
      continue;
    }
    const stopDistance =
      Number(event.atrAtConfirmation) * Number(candidate.stopATR);
    const path = resolveTradePath({
      rows,
      structure,
      entryIndex,
      direction: event.direction,
      stopDistance,
      targetR: candidate.targetR,
      maxHoldBars: candidate.maxHoldBars,
      fromEpoch,
      toExclusiveEpoch,
    });
    if (path.status !== 'exit') {
      skippedReasonCounts[path.reason] =
        Number(skippedReasonCounts[path.reason] || 0) + 1;
      continue;
    }
    const transactionCostR =
      costPoints(entryRow, costContract) / stopDistance;
    trades.push({
      eventId: event.id,
      entryTime: entryRow.time,
      direction: event.direction,
      exitTime: path.exitTime,
      exitReason: path.exitReason,
      sameBarCollision: path.sameBarCollision,
      holdBars: path.exitIndex - entryIndex + 1,
      grossR: round(path.grossR),
      transactionCostR: round(transactionCostR),
      netR: round(path.grossR - transactionCostR),
    });
  }
  return {
    eventCount: events.length,
    skippedReasonCounts,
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
  const baseline = BASELINES.find(
    (row) => row.id === 'SAME_EVENT_SEEDED_RANDOM_DIRECTION',
  );
  const digest = sha256(Buffer.from(
    `${baseline.seed}|${event.candidateTime}`,
  ));
  return Number.parseInt(digest.slice(0, 8), 16) % 2 === 0
    ? 'LONG'
    : 'SHORT';
}

function buildSimpleEmaCrossEvents(rows) {
  const structure = buildSeriesStructure(rows);
  const { features } = buildFeatureRows(rows, structure);
  const events = [];
  let lastAcceptedIndex = null;
  for (let index = 1; index + 1 < rows.length; index += 1) {
    if (!exactM15Window(structure, index - 1, index + 1)) continue;
    const previous = features[index - 1];
    const current = features[index];
    if (!previous || !current
      || !Number.isFinite(previous.fastEMA)
      || !Number.isFinite(previous.slowEMA)
      || !Number.isFinite(current.fastEMA)
      || !Number.isFinite(current.slowEMA)
      || !Number.isFinite(current.atr)
      || current.atr <= 0) {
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
      BASE_SIGNAL_PARAMETERS.cooldownExactCandidateBars,
      structure,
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
      atrAtConfirmation: round(current.atr, 10),
      candidatePriceRead: false,
      formationContract: 'simple_gap_local_EMA20_EMA50_cross',
    });
    lastAcceptedIndex = candidateIndex;
  }
  assertNoOutcomeFields(events, 'phaseC.simpleEmaCrossEvents');
  return events;
}

function buildNoConfirmationPullbackEvents(rows) {
  const structure = buildSeriesStructure(rows);
  const { features, parameters } = buildFeatureRows(rows, structure);
  const events = [];
  let lastAcceptedIndex = null;
  for (let setupIndex = parameters.pullbackBars;
    setupIndex + 1 < rows.length;
    setupIndex += 1) {
    const startIndex = setupIndex - parameters.pullbackBars + 1;
    const regimeIndex = startIndex - 1;
    const candidateIndex = setupIndex + 1;
    if (!exactM15Window(structure, regimeIndex, candidateIndex)) continue;
    const regimeFeature = features[regimeIndex];
    const direction = detectRegime(regimeFeature);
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
    const net = Number(rows[setupIndex].close)
      - Number(rows[startIndex].open);
    if ((direction === 'LONG' && net >= 0)
      || (direction === 'SHORT' && net <= 0)) continue;
    const lastPullbackFeature = features[setupIndex];
    if (!lastPullbackFeature?.ready
      || !Number.isFinite(lastPullbackFeature.atr)
      || lastPullbackFeature.atr <= 0) continue;
    const correctSlowSide = direction === 'LONG'
      ? Number(rows[setupIndex].close) > lastPullbackFeature.slowEMA
      : Number(rows[setupIndex].close) < lastPullbackFeature.slowEMA;
    if (!correctSlowSide) continue;
    const touches = indices.some((index) => {
      const rowFeature = features[index];
      return rowFeature
        && Number.isFinite(rowFeature.fastEMA)
        && Number.isFinite(rowFeature.atr)
        && rowFeature.atr > 0
        && candleDistanceToLevel(rows[index], rowFeature.fastEMA)
          <= parameters.fastEmaNeighborhoodAtr * rowFeature.atr;
    });
    if (!touches
      || !cooldownAllows(
        lastAcceptedIndex,
        candidateIndex,
        parameters.cooldownExactCandidateBars,
        structure,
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
      regimeTime: rows[regimeIndex].time,
      regimeIndex,
      atrAtConfirmation: round(lastPullbackFeature.atr, 10),
      candidatePriceRead: false,
      formationContract: 'no_confirmation_gap_local_pullback_baseline',
    });
    lastAcceptedIndex = candidateIndex;
  }
  assertNoOutcomeFields(events, 'phaseC.noConfirmationEvents');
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
  const run = (costContract) => replayEvents({
    rows,
    structure,
    events,
    candidate,
    costContract,
    fromEpoch,
    toExclusiveEpoch,
  });
  const baseline = run(COST_SCENARIOS.baseline);
  const stress = run(COST_SCENARIOS.stress);
  return {
    baseline: {
      eventCount: baseline.eventCount,
      skippedReasonCounts: baseline.skippedReasonCounts,
      summary: baseline.summary,
      tradeSetSha256: baseline.tradeSetSha256,
    },
    stress: {
      eventCount: stress.eventCount,
      skippedReasonCounts: stress.skippedReasonCounts,
      summary: stress.summary,
      tradeSetSha256: stress.tradeSetSha256,
    },
  };
}

function numericProfitFactor(summary = {}) {
  if (summary.profitFactor === 'INF') return Number.POSITIVE_INFINITY;
  const numeric = Number(summary.profitFactor);
  return Number.isFinite(numeric) ? numeric : Number.NEGATIVE_INFINITY;
}

function evaluateReplayAcceptance(design, validation) {
  const validationSummary = validation.baseline.summary;
  const stressSummary = validation.stress.summary;
  const positiveValidationHalves =
    validationSummary.requiredHalfRows.every(
      (row) => row.hasTrades && Number(row.netR) > 0,
    );
  const checks = {
    minimumValidationTrades:
      validationSummary.tradeCount
        >= EXPLORATORY_ACCEPTANCE.minimumValidationTrades,
    minimumValidationProfitFactor:
      numericProfitFactor(validationSummary)
        >= EXPLORATORY_ACCEPTANCE.minimumValidationProfitFactor,
    positiveValidationNetR:
      validationSummary.netR
        > EXPLORATORY_ACCEPTANCE.minimumValidationNetRExclusive,
    maximumValidationDrawdownR:
      validationSummary.maximumDrawdownR
        <= EXPLORATORY_ACCEPTANCE.maximumValidationDrawdownR,
    positiveValidationHalves,
    minimumStressProfitFactor:
      numericProfitFactor(stressSummary)
        >= EXPLORATORY_ACCEPTANCE.minimumStressProfitFactor,
    minimumStressNetR:
      stressSummary.netR >= EXPLORATORY_ACCEPTANCE.minimumStressNetR,
    designValidationSameNetDirection:
      Math.sign(Number(design.baseline.summary.netR))
        === Math.sign(Number(validationSummary.netR))
      && Math.sign(Number(validationSummary.netR)) !== 0,
  };
  return {
    status: Object.values(checks).every(Boolean)
      ? 'EXPLORATORY_UNTRUSTED_ACCEPT'
      : 'EXPLORATORY_UNTRUSTED_REJECT',
    checks,
  };
}

function runPhaseCTrainingReplayDraft(
  rows,
  phaseB,
  {
    phaseAPassed = false,
    replayWindowBuilder = replayWindowBundle,
    acceptanceEvaluator = evaluateReplayAcceptance,
    simpleEmaCrossBuilder = buildSimpleEmaCrossEvents,
    noConfirmationBuilder = buildNoConfirmationPullbackEvents,
  } = {},
) {
  if (!phaseAPassed || phaseB.status !== 'PASS_PHASE_B') {
    throw new Error(
      'Phase C cannot run before Phase A and every Phase B gate pass',
    );
  }
  const structure = buildSeriesStructure(rows);
  const candidateRows = REPLAY_CANDIDATES.map((candidate) => {
    const design = replayWindowBuilder({
      rows,
      structure,
      events: phaseB.baseline.events,
      candidate,
      ...DESIGN_WINDOW,
    });
    const validation = replayWindowBuilder({
      rows,
      structure,
      events: phaseB.baseline.events,
      candidate,
      ...VALIDATION_WINDOW,
    });
    return {
      candidateId: candidate.id,
      candidate,
      design,
      validation,
      acceptance: acceptanceEvaluator(design, validation),
    };
  });
  const referenceCandidate = REPLAY_CANDIDATES[0];
  const baselineEventSets = new Map([
    [
      'SAME_EVENT_FIXED_LONG',
      replaceEventDirection(phaseB.baseline.events, () => 'LONG'),
    ],
    [
      'SAME_EVENT_FIXED_SHORT',
      replaceEventDirection(phaseB.baseline.events, () => 'SHORT'),
    ],
    [
      'SAME_EVENT_SEEDED_RANDOM_DIRECTION',
      replaceEventDirection(phaseB.baseline.events, seededDirection),
    ],
    ['SIMPLE_EMA20_EMA50_CROSS', simpleEmaCrossBuilder(rows)],
    ['NO_CONFIRMATION_PULLBACK', noConfirmationBuilder(rows)],
  ]);
  const baselineRows = BASELINES.map((baseline) => {
    const events = baselineEventSets.get(baseline.id);
    return {
      baselineId: baseline.id,
      contract: baseline,
      referenceExitCandidate: referenceCandidate,
      signalEventCount: events.length,
      design: replayWindowBuilder({
        rows,
        structure,
        events,
        candidate: referenceCandidate,
        ...DESIGN_WINDOW,
      }),
      validation: replayWindowBuilder({
        rows,
        structure,
        events,
        candidate: referenceCandidate,
        ...VALIDATION_WINDOW,
      }),
    };
  });
  const acceptedCandidateIds = candidateRows
    .filter((row) => row.acceptance.status
      === 'EXPLORATORY_UNTRUSTED_ACCEPT')
    .map((row) => row.candidateId);
  return {
    status: acceptedCandidateIds.length
      ? 'EXPLORATORY_UNTRUSTED_CANDIDATES_FOUND_NO_FINALIST'
      : 'STOP_EXPLORATORY_NO_CANDIDATE',
    evidenceLabel: FROZEN_CONTRACT.phaseC.evidenceLabel,
    phaseCOutcomeScope: PHASE_C_OUTCOME_SCOPE,
    runnerGates: {
      phaseAPassed,
      phaseBPassed: true,
      phaseCRan: true,
    },
    candidateRows,
    baselineRows,
    allCandidatesOutput:
      candidateRows.length === REPLAY_CANDIDATES.length,
    allBaselinesOutput: baselineRows.length === BASELINES.length,
    maxHoldMappingVerified: REPLAY_CANDIDATES.every(
      (candidate) => candidate.maxHoldBars === candidate.maxHoldHours * 4,
    ),
    acceptedCandidateIds,
    finalist: null,
    finalistSelection: 'FORBIDDEN',
    edgeClaim: false,
    finalHoldoutOpened: false,
    noFinalHoldoutClaim: true,
  };
}

function runPhaseC() {
  const error = new Error(
    'Phase C is not authorized because the frozen Phase B signal gate stopped',
  );
  error.code = 'PHASE_C_NOT_AUTHORIZED_SIGNAL_GATE_STOPPED';
  throw error;
}

function writeOnceReport(outputPath, report) {
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const serialized = `${JSON.stringify(report, null, 2)}\n`;
  let descriptor;
  try {
    descriptor = fs.openSync(outputPath, 'wx');
    fs.writeFileSync(descriptor, serialized, 'utf8');
  } catch (error) {
    if (error.code === 'EEXIST') {
      const writeOnce = new Error(
        `write-once report already exists: ${outputPath}`,
      );
      writeOnce.code = 'WRITE_ONCE_REPORT_EXISTS';
      throw writeOnce;
    }
    throw error;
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
  inputLoader = loadCache,
  phaseARunner = runPhaseA,
  phaseBRunner = runPhaseB,
  phaseCRunner = runPhaseC,
  reportWriter = writeOnceReport,
} = {}) {
  if (fs.existsSync(outputPath)) {
    const error = new Error(`write-once report already exists: ${outputPath}`);
    error.code = 'WRITE_ONCE_REPORT_EXISTS';
    throw error;
  }
  const input = inputLoader({ cacheDirectory });
  const phaseAResult = phaseARunner(input);
  const phaseB = phaseAResult.evidence.status === 'PASS_PHASE_A'
    ? phaseBRunner(input.rows)
    : {
      status: 'NOT_RUN_DATA_CONTRACT_FAILED',
      noOutcomeFieldsRead: true,
    };
  assertNoOutcomeFields(phaseB, 'phaseB');
  const phaseC = phaseB.status === 'PASS_PHASE_B'
    ? phaseCRunner(input.rows, phaseB, { phaseAPassed: true })
    : {
      status: 'NOT_RUN',
      evidenceLabel: FROZEN_CONTRACT.phaseC.evidenceLabel,
      phaseCOutcomeScope: 'NOT_OPENED',
      runnerGates: {
        phaseAPassed: phaseAResult.evidence.status === 'PASS_PHASE_A',
        phaseBPassed: false,
        phaseCRan: false,
      },
      reason: phaseAResult.evidence.status !== 'PASS_PHASE_A'
        ? 'PHASE_A_DATA_CONTRACT_FAILED'
        : 'PHASE_B_SIGNAL_GATE_FAILED',
    };
  const finalStatus = phaseAResult.evidence.status !== 'PASS_PHASE_A'
    ? FROZEN_CONTRACT.phaseA.failureStatus
    : phaseB.status !== 'PASS_PHASE_B'
      ? FROZEN_CONTRACT.phaseB.failureStatus
      : phaseC.status;
  const scriptSha256 = hashFileIfExists(__filename);
  const focusedTestSha256 = hashFileIfExists(TEST_PATH);
  const report = {
    schemaVersion: 1,
    researchId: RESEARCH_ID,
    generatedAt: new Date().toISOString(),
    finalStatus,
    frozenContract: FROZEN_CONTRACT,
    frozenContractSha256: FROZEN_CONTRACT_SHA256,
    researchBoundary: {
      isolated: true,
      inheritedTrialDebt: true,
      sessionInvariant: true,
      exactM15Only: true,
      sealedFrom: SEALED_FROM,
      openedSealedChunk: input.openedSealedChunk,
      noFinalHoldoutClaim: true,
      edgeClaim: false,
      strategyLogicCreated: false,
      registryOrDefaultsChanged: false,
      runtimeChanged: false,
      wikiChanged: false,
      paperLivePermission: false,
      tradingPermission: false,
    },
    permissions: {
      phaseBAllowed: phaseAResult.evidence.status === 'PASS_PHASE_A',
      phaseCAllowed: phaseB.status === 'PASS_PHASE_B',
      outcomeFieldsRead:
        phaseC.phaseCOutcomeScope === PHASE_C_OUTCOME_SCOPE
        && phaseC.runnerGates?.phaseCRan === true,
      sealedBoundaryRead: false,
    },
    familyContext: {
      directParentResearchId: PARENT_RESEARCH_ID,
      cumulativeTrialDebtInherited: true,
      materiallyDifferent:
        'M15_intraday_gap_local_EMA20_EMA50_state_and_horizon',
    },
    inputIdentity: {
      manifestPath: input.manifestPath,
      manifestSha256: input.manifestSha256,
      frozenManifestSha256:
        MANIFEST_FEASIBILITY_AT_FREEZE.manifestSha256,
      seriesSha256: input.seriesSha256,
      combinedInputContractImplementationSha256: sha256(Buffer.from([
        input.manifestSha256,
        input.seriesSha256,
        FROZEN_CONTRACT_SHA256,
        scriptSha256,
        focusedTestSha256,
      ].join('|'))),
      openedChunkFiles: input.openedChunkFiles,
      openedChunkMetadata: input.openedChunkMetadata,
      openedSealedChunk: input.openedSealedChunk,
      audit: input.audit,
      manifestFailedRanges: input.manifestFailedRanges,
      overlappingFailedRanges: input.overlappingFailedRanges,
    },
    implementationIdentity: {
      currentImplementationStatus:
        'FULL_ISOLATED_RESEARCH_IMPLEMENTATION_AFTER_CONTRACT_FREEZE',
      scriptPath: __filename,
      scriptSha256,
      focusedTestPath: TEST_PATH,
      focusedTestSha256,
    },
    phaseA: phaseAResult.evidence,
    phaseB,
    phaseC,
  };
  report.outcomeAudit = assertReportOutcomePermissions(report);
  const written = reportWriter(outputPath, report);
  return { report, written };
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

function main() {
  const result = runResearch(parseCli());
  process.stdout.write(`${JSON.stringify({
    researchId: result.report.researchId,
    finalStatus: result.report.finalStatus,
    frozenContractSha256: result.report.frozenContractSha256,
    phaseA: result.report.phaseA.status,
    phaseB: result.report.phaseB.status,
    phaseC: result.report.phaseC.status,
    outputPath: result.written.outputPath,
    outputSha256: result.written.sha256,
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
  BASELINES,
  BASE_SIGNAL_PARAMETERS,
  CACHE_DIRECTORY,
  COST_SCENARIOS,
  DATA_FROM,
  DEFAULT_OUTPUT_PATH,
  DESIGN_WINDOW,
  EXPLORATORY_ACCEPTANCE,
  FIFTEEN_MINUTES_MS,
  FROZEN_CONTRACT,
  FROZEN_CONTRACT_SHA256,
  IMPLEMENTATION_STATUS,
  MANIFEST_FEASIBILITY_AT_FREEZE,
  MANIFEST_PATH,
  PARENT_RESEARCH_ID,
  PERTURBATIONS,
  PHASE_C_OUTCOME_SCOPE,
  PHASE_A_GATES,
  PRE_HOLDOUT_TO,
  REPLAY_CANDIDATES,
  RESEARCH_ID,
  SEALED_FROM,
  SIGNAL_GATES,
  SYMBOL,
  TEST_PATH,
  TIMEFRAME,
  VALIDATION_WINDOW,
  assertNoOutcomeFields,
  assertReportOutcomePermissions,
  auditRows,
  buildFeatureRows,
  buildSeriesStructure,
  buildSignalFunnel,
  compareEventSets,
  cooldownAllows,
  detectRegime,
  evaluatePhaseBGate,
  evaluateSignalAtIndex,
  exactM15Window,
  loadCache,
  normalizeSignalParameters,
  runPhaseA,
  runPhaseB,
  runPhaseC,
  runResearch,
  summarizeEvents,
  trueRange,
  writeOnceReport,
};
