'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const RESEARCH_ID =
  'EURUSD_H1_FAILED_RANGE_BREAK_CONTINUATION_V2_EXPLORATORY_20260729';
const PARENT_RESEARCH_ID =
  'EURUSD_H1_24H_FAILED_RANGE_BREAK_REVERSION_EXPLORATORY_20260727';
const EVIDENCE_LABEL = 'ADAPTIVE_FOLLOWUP_SELECTION_OVERLAP';
const SYMBOL = 'EURUSD';
const TIMEFRAME = '1h';
const HOUR_MS = 60 * 60 * 1000;
const DATA_FROM = '2022-09-01T00:00:00.000Z';
const PRE_HOLDOUT_TO = '2026-01-01T00:00:00.000Z';
const SEALED_FROM = PRE_HOLDOUT_TO;
const DESIGN_WINDOW = Object.freeze({
  from: DATA_FROM,
  toExclusive: '2025-01-01T00:00:00.000Z',
});
const VALIDATION_WINDOW = Object.freeze({
  from: DESIGN_WINDOW.toExclusive,
  toExclusive: PRE_HOLDOUT_TO,
});
const DEFAULT_OUTPUT_PATH = path.resolve(
  __dirname,
  '..',
  'reports',
  'eurusd-h1-failed-range-break-continuation-v2-exploratory-20260729.json',
);
const V1_SCRIPT_PATH = path.resolve(
  __dirname,
  'explore-eurusd-h1-24h-failed-range-break-reversion.js',
);
const TEST_PATH = path.resolve(
  __dirname,
  '..',
  'tests',
  'explore-eurusd-h1-failed-range-break-continuation-v2.test.js',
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

const REPLAY_CANDIDATES = deepFreeze(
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
    id: 'ORIGINAL_V1_REVERSION_DIRECTION',
    eventSource: 'base_v1_formation_before_v2_direction_flip',
    directionPolicy: 'ORIGINAL_V1_REVERSION',
  },
  {
    id: 'FIXED_LONG_ON_BASE_EVENTS',
    eventSource: 'v2_base_signal_events',
    directionPolicy: 'LONG',
  },
  {
    id: 'FIXED_SHORT_ON_BASE_EVENTS',
    eventSource: 'v2_base_signal_events',
    directionPolicy: 'SHORT',
  },
  {
    id: 'FIXED_SEED_RANDOM_DIRECTION_ON_BASE_EVENTS',
    eventSource: 'v2_base_signal_events',
    directionPolicy: 'SEEDED_RANDOM',
    seed: 'EURUSD_H1_FAILED_RANGE_BREAK_CONTINUATION_V2_20260729_DIRECTION_SEED',
  },
  {
    id: 'SIMPLE_RANGE_BREAKOUT_CONTINUATION',
    eventSource: 'independently_rebuilt_causal_prior_range_touch',
    directionPolicy: 'FOLLOW_RANGE_TOUCH',
  },
]);

const EXPLORATORY_ACCEPTANCE = deepFreeze({
  evidenceLabel: EVIDENCE_LABEL,
  minimumValidationTrades: 30,
  minimumValidationProfitFactor: 1.15,
  minimumValidationNetRExclusive: 0,
  maximumValidationDrawdownR: 10,
  requiredPositiveValidationHalves: ['2025-H1', '2025-H2'],
  minimumStressProfitFactor: 1.0,
  minimumStressNetR: 0,
  requireDesignValidationSameNetDirection: true,
  promotionMeaning:
    'future_finalist_pool_only; never an edge claim or Paper/Live permission',
});

const FINALIST_RULE = deepFreeze({
  eligibility:
    'candidate_must_pass_every_unchanged_V1_acceptance_gate_before_ranking',
  ordering: [
    'validation_stress_profit_factor_desc',
    'validation_stress_net_r_desc',
    'validation_baseline_profit_factor_desc',
    'validation_baseline_maximum_drawdown_r_asc',
    'candidate_id_asc',
  ],
  selectionCount: 1,
  noEligibleStatus: 'STOP_EXPLORATORY_NO_CANDIDATE',
  eligibleStatus:
    'ADAPTIVE_FOLLOWUP_SELECTION_OVERLAP_FUTURE_FINALIST_FROZEN',
  futureMeaning:
    'identity_only_for_a_separate_future_protocol; this_script_must_not_open_2026_or_claim_final_holdout_or_edge',
});

const FROZEN_CONTRACT = deepFreeze({
  researchId: RESEARCH_ID,
  identityStatus: 'ISOLATED_EXPLORATORY_UNREGISTERED',
  evidenceLabel: EVIDENCE_LABEL,
  adaptiveSelection: {
    parentResearchId: PARENT_RESEARCH_ID,
    trigger:
      'direction_flip_was_chosen_after_observing_strongly_negative_V1_reversion_results',
    selectionOverlap: true,
    independentEdgeEvidence: false,
    materiallyNewInformation:
      'none; same data and formation with direction inverted to the original breach direction',
    cumulativeFamilyTrialDebt: true,
    interpretation:
      'adaptive_followup_only; results_cannot_be_called_edge_or_untouched_validation',
  },
  artifactScope: {
    allowed: [
      'scripts/explore-eurusd-h1-failed-range-break-continuation-v2.js',
      'tests/explore-eurusd-h1-failed-range-break-continuation-v2.test.js',
      'reports/eurusd-h1-failed-range-break-continuation-v2-exploratory-20260729.json',
    ],
    v1MutationForbidden: true,
    wikiMutationForbidden: true,
  },
  implementationReuse: {
    v1Script:
      'scripts/explore-eurusd-h1-24h-failed-range-break-reversion.js',
    allowedExports:
      'causal_input_projection_data_audit_prior_range_formation_replay_and_write_once_primitives',
    dependencyHashMustBeRecorded: true,
  },
  input: {
    symbol: SYMBOL,
    timeframe: TIMEFRAME,
    halfOpen: {
      from: DATA_FROM,
      toExclusive: PRE_HOLDOUT_TO,
    },
    sealedFrom: SEALED_FROM,
    sealedRule:
      '2026_01_and_later_must_not_be_requested_loaded_mapped_counted_or_hashed',
    access:
      'open_only_existing_cache_window_before_sealed_boundary; no request_or_runtime_fetch',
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
    exactSameAsV1: true,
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
    exactSameFormationAndGatesAsV1: true,
    causalAvailability: 'current_complete_bar_and_earlier_only',
    parameters: BASE_SIGNAL_PARAMETERS,
    formationContract: {
      referenceRange:
        'highest_high_and_lowest_low_of_prior_24_exact_H1_bars_excluding_decision_bar',
      upperFailure:
        'decision_high_gte_prior_high_plus_0_05_ATR_and_close_lte_prior_high_minus_0_05_ATR_and_upper_wick_over_body_gte_0_75',
      lowerFailure:
        'decision_low_lte_prior_low_minus_0_05_ATR_and_close_gte_prior_low_plus_0_05_ATR_and_lower_wick_over_body_gte_0_75',
      bodyRequirement: 'strictly_positive_body; zero_body_fails_closed',
      dualSidePolicy: 'reject_ambiguous_if_both_mirrored_conditions_pass',
      candidate:
        'next_exact_H1_timestamp_exists_but_candidate_OHLC_and_spread_are_forbidden',
      cooldown: '12_candidate_bars',
    },
    v2DirectionContract: {
      upperFailedBreak: 'LONG_original_upper_breach_direction',
      lowerFailedBreak: 'SHORT_original_lower_breach_direction',
      relationshipToV1: 'exact_direction_inverse',
      rebuildRule:
        'build_base_and_each_of_eight_perturbations_independently_from_causal_formation_then_flip_each_event_direction_before_distribution_and_stability_comparison',
    },
    gates: SIGNAL_GATES,
    perturbations: PERTURBATIONS,
    failureStatus: 'STOP_SIGNAL_INSTABILITY',
    rescueProhibition:
      'do_not_change_A_or_B_gates_formation_perturbations_cooldown_or_window_after_observing_counts',
  },
  phaseC: {
    executionPermission:
      'ONLY_IF_PHASE_A_AND_ALL_PHASE_B_GATES_PASS',
    initialStatus: 'NOT_RUN',
    evidenceLabel: EVIDENCE_LABEL,
    noEdgeClaim: true,
    noFinalHoldoutClaim: true,
    designWindow: DESIGN_WINDOW,
    validationWindow: VALIDATION_WINDOW,
    entry: 'next_exact_H1_open',
    sameBarCollision: 'pessimistic_stop_first',
    candidates: REPLAY_CANDIDATES,
    referenceReplayParameters: REFERENCE_REPLAY_PARAMETERS,
    costScenarios: COST_SCENARIOS,
    baselines: BASELINES,
    baselineSignalContracts: {
      originalV1ReversionDirection:
        'same_base_formation_and_candidate_timestamps_as_V2_but_original_V1_SHORT_on_upper_failure_and_LONG_on_lower_failure; first_control',
      fixedLongShortAndRandom:
        'same_V2_base_event_timestamps_with_frozen_direction_policy',
      simpleRangeBreakoutContinuation:
        'touch_or_cross_exact_prior_24H_high_then_LONG_or_low_then_SHORT; dual_touch_rejected; no_reclaim_or_wick_filter; next_exact_timestamp; 12_bar_cooldown',
    },
    acceptance: EXPLORATORY_ACCEPTANCE,
    finalistRule: FINALIST_RULE,
    mutationProhibition:
      'do_not_change_A_or_B_gates_formation_perturbations_cooldown_windows_costs_candidate_grid_acceptance_or_ranking_from_phase_C_results',
    outputRule:
      'all_eight_candidates_and_all_five_controls; finalist_only_if_eligible_and_never_best_only',
  },
  outcomeGovernance: {
    beforePhaseC: 'all_outcome_fields_forbidden',
    phaseC: 'permitted_only_after_A_and_B_pass_and_always_labeled_selection_overlap',
  },
  testRequirements: [
    'direction_flip',
    'phase_B_outcome_ban',
    'all_candidate_grid_and_controls',
    'deterministic_finalist_rule',
    'sealed_boundary',
    'write_once',
  ],
  permissions: {
    strategyLogicCreated: false,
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

let v1Research = null;

function getV1Research() {
  if (!v1Research) v1Research = require(V1_SCRIPT_PATH);
  return v1Research;
}

function hashFileIfExists(filePath) {
  return filePath && fs.existsSync(filePath)
    ? sha256(fs.readFileSync(filePath))
    : null;
}

function assertV1ContractParity() {
  const v1 = getV1Research();
  const comparisons = {
    phaseAGates: [PHASE_A_GATES, v1.PHASE_A_GATES],
    signalParameters: [BASE_SIGNAL_PARAMETERS, v1.BASE_SIGNAL_PARAMETERS],
    signalGates: [SIGNAL_GATES, v1.SIGNAL_GATES],
    perturbations: [PERTURBATIONS, v1.PERTURBATIONS],
    replayCandidates: [REPLAY_CANDIDATES, v1.TRAINING_REPLAY_CANDIDATES],
    referenceReplayParameters: [
      REFERENCE_REPLAY_PARAMETERS,
      v1.REFERENCE_REPLAY_PARAMETERS,
    ],
    costScenarios: [COST_SCENARIOS, v1.COST_SCENARIOS],
    acceptance: [
      {
        minimumValidationTrades:
          EXPLORATORY_ACCEPTANCE.minimumValidationTrades,
        minimumValidationProfitFactor:
          EXPLORATORY_ACCEPTANCE.minimumValidationProfitFactor,
        minimumValidationNetRExclusive:
          EXPLORATORY_ACCEPTANCE.minimumValidationNetRExclusive,
        maximumValidationDrawdownR:
          EXPLORATORY_ACCEPTANCE.maximumValidationDrawdownR,
        requiredPositiveValidationHalves:
          EXPLORATORY_ACCEPTANCE.requiredPositiveValidationHalves,
        minimumStressProfitFactor:
          EXPLORATORY_ACCEPTANCE.minimumStressProfitFactor,
        minimumStressNetR:
          EXPLORATORY_ACCEPTANCE.minimumStressNetR,
        requireDesignValidationSameNetDirection:
          EXPLORATORY_ACCEPTANCE.requireDesignValidationSameNetDirection,
      },
      {
        minimumValidationTrades:
          v1.EXPLORATORY_ACCEPTANCE.minimumValidationTrades,
        minimumValidationProfitFactor:
          v1.EXPLORATORY_ACCEPTANCE.minimumValidationProfitFactor,
        minimumValidationNetRExclusive:
          v1.EXPLORATORY_ACCEPTANCE.minimumValidationNetRExclusive,
        maximumValidationDrawdownR:
          v1.EXPLORATORY_ACCEPTANCE.maximumValidationDrawdownR,
        requiredPositiveValidationHalves:
          v1.EXPLORATORY_ACCEPTANCE.requiredPositiveValidationHalves,
        minimumStressProfitFactor:
          v1.EXPLORATORY_ACCEPTANCE.minimumStressProfitFactor,
        minimumStressNetR:
          v1.EXPLORATORY_ACCEPTANCE.minimumStressNetR,
        requireDesignValidationSameNetDirection:
          v1.EXPLORATORY_ACCEPTANCE.requireDesignValidationSameNetDirection,
      },
    ],
    designWindow: [DESIGN_WINDOW, v1.DESIGN_WINDOW],
    validationWindow: [VALIDATION_WINDOW, v1.VALIDATION_WINDOW],
  };
  const drift = Object.entries(comparisons)
    .filter(([, [current, parent]]) => (
      JSON.stringify(current) !== JSON.stringify(parent)
    ))
    .map(([key]) => key);
  if (drift.length) {
    const error = new Error(
      `V1 frozen-contract parity failed: ${drift.join(', ')}`,
    );
    error.code = 'V1_CONTRACT_DRIFT';
    error.drift = drift;
    throw error;
  }
  return true;
}

function assertNoOutcomeFields(value, location = 'root') {
  return getV1Research().assertNoOutcomeFields(value, location);
}

function invertDirection(direction) {
  if (direction === 'LONG') return 'SHORT';
  if (direction === 'SHORT') return 'LONG';
  const error = new Error(`Cannot invert unsupported direction: ${direction}`);
  error.code = 'INVALID_DIRECTION';
  throw error;
}

function flipV1EventDirection(
  event,
  formationContract =
    'mirrored_24H_failed_range_break_continuation_next_exact_timestamp',
) {
  const direction = invertDirection(event.direction);
  const flipped = {
    ...event,
    id: `${event.candidateTime}|${direction}`,
    direction,
    originalV1Direction: event.direction,
    directionTransformation:
      'inverse_of_V1_reversion_to_original_breach_direction',
    formationContract,
  };
  assertNoOutcomeFields(flipped, 'phaseB.flippedEvent');
  return flipped;
}

function buildContinuationFunnel(
  rows,
  parameters = BASE_SIGNAL_PARAMETERS,
) {
  const v1Funnel = getV1Research().buildSignalFunnel(rows, parameters);
  const events = v1Funnel.events.map((event) => flipV1EventDirection(event));
  const summary = getV1Research().summarizeEvents(events);
  const result = {
    parameters,
    rowCount: v1Funnel.rowCount,
    rawCandidatesBeforeCooldown: v1Funnel.rawCandidatesBeforeCooldown,
    rejectionCounts: v1Funnel.rejectionCounts,
    ...summary,
    events,
    directionTransformationAppliedBeforeSummary: true,
  };
  assertNoOutcomeFields(result, 'phaseB.continuationFunnel');
  return result;
}

function runSignalFunnel(rows) {
  const v1 = getV1Research();
  const baseline = buildContinuationFunnel(rows, BASE_SIGNAL_PARAMETERS);
  const perturbationRows = PERTURBATIONS.map((perturbation) => {
    const rebuilt = buildContinuationFunnel(rows, perturbation.parameters);
    return {
      id: perturbation.id,
      changedField: perturbation.changedField,
      parameters: perturbation.parameters,
      directionTransformationAppliedBeforeSummaryAndComparison: true,
      summary: {
        eventCount: rebuilt.eventCount,
        directionCounts: rebuilt.directionCounts,
        monthCounts: rebuilt.monthCounts,
        eventMonths: rebuilt.eventMonths,
        maximumSingleMonthShare: rebuilt.maximumSingleMonthShare,
        topThreeMonthShare: rebuilt.topThreeMonthShare,
      },
      comparison: v1.compareEventSets(baseline.events, rebuilt.events),
      events: rebuilt.events,
    };
  });
  const gate = v1.evaluateSignalGate({
    baseline,
    perturbationRows,
    gates: SIGNAL_GATES,
  });
  const result = {
    status: gate.status,
    evidenceLabel: EVIDENCE_LABEL,
    selectionOverlap: true,
    baseline,
    perturbationRows,
    gate,
    noOutcomeFieldsRead: true,
  };
  assertNoOutcomeFields(result, 'phaseB');
  return result;
}

function setEventDirection(event, direction, formationContract) {
  const projected = {
    ...event,
    id: `${event.candidateTime}|${direction}`,
    direction,
    formationContract,
  };
  assertNoOutcomeFields(projected, 'phaseC.controlEvent');
  return projected;
}

function baselineEvents(rows, baseEvents, baseline) {
  const v1 = getV1Research();
  let events;
  if (baseline.id === 'ORIGINAL_V1_REVERSION_DIRECTION') {
    events = baseEvents.map((event) => setEventDirection(
      event,
      event.originalV1Direction || invertDirection(event.direction),
      'original_V1_failed_range_break_reversion_direction_control',
    ));
  } else if (baseline.id === 'SIMPLE_RANGE_BREAKOUT_CONTINUATION') {
    events = v1.buildSimpleRangeTouchReversionEvents(rows)
      .map((event) => flipV1EventDirection(
        event,
        'simple_prior_24H_range_breakout_continuation',
      ));
  } else {
    events = baseEvents.map((event) => {
      const direction = baseline.directionPolicy === 'SEEDED_RANDOM'
        ? v1.seededDirection(baseline.seed, event.candidateTime)
        : baseline.directionPolicy;
      return setEventDirection(
        event,
        direction,
        `${baseline.id.toLowerCase()}_control`,
      );
    });
  }
  assertNoOutcomeFields(events, `phaseC.controlEvents.${baseline.id}`);
  return events;
}

function replayAcrossWindows(rows, events, replayParameters) {
  const run = (window, costScenario) => (
    getV1Research().runReplayForEvents({
      rows,
      events,
      replayParameters,
      costScenario,
      window,
    })
  );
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

function evaluateReplayAcceptance(result) {
  const v1Acceptance = getV1Research().evaluateReplayAcceptance(result);
  const v1AllGatesPassed =
    v1Acceptance.status === 'EXPLORATORY_UNTRUSTED_ACCEPT'
    && Object.values(v1Acceptance.checks).every(Boolean);
  return {
    status: v1AllGatesPassed
      ? 'ADAPTIVE_FOLLOWUP_SELECTION_OVERLAP_ELIGIBLE'
      : 'ADAPTIVE_FOLLOWUP_SELECTION_OVERLAP_REJECT',
    v1AcceptanceStatus: v1Acceptance.status,
    v1AllGatesPassed,
    checks: v1Acceptance.checks,
  };
}

function numericProfitFactor(metrics = {}) {
  if (metrics.profitFactor === 'INF') return Number.POSITIVE_INFINITY;
  const value = Number(metrics.profitFactor);
  return Number.isFinite(value) ? value : Number.NEGATIVE_INFINITY;
}

function finiteOr(value, fallback) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : fallback;
}

function candidateRankingRow(candidate) {
  return {
    candidateId: candidate.candidateId,
    validationStressProfitFactor:
      numericProfitFactor(candidate.validation.stress.metrics),
    validationStressNetR:
      finiteOr(candidate.validation.stress.metrics.netR, Number.NEGATIVE_INFINITY),
    validationBaselineProfitFactor:
      numericProfitFactor(candidate.validation.baseline.metrics),
    validationBaselineMaximumDrawdownR:
      finiteOr(
        candidate.validation.baseline.metrics.maximumDrawdownR,
        Number.POSITIVE_INFINITY,
      ),
  };
}

function compareFinalistCandidates(leftCandidate, rightCandidate) {
  const left = candidateRankingRow(leftCandidate);
  const right = candidateRankingRow(rightCandidate);
  const descendingFields = [
    'validationStressProfitFactor',
    'validationStressNetR',
    'validationBaselineProfitFactor',
  ];
  for (const field of descendingFields) {
    if (left[field] !== right[field]) return right[field] - left[field];
  }
  if (left.validationBaselineMaximumDrawdownR
    !== right.validationBaselineMaximumDrawdownR) {
    return left.validationBaselineMaximumDrawdownR
      - right.validationBaselineMaximumDrawdownR;
  }
  if (left.candidateId < right.candidateId) return -1;
  if (left.candidateId > right.candidateId) return 1;
  return 0;
}

function selectFutureFinalist(candidates) {
  const eligible = candidates.filter((candidate) => (
    candidate.acceptance?.v1AllGatesPassed === true
    && Object.values(candidate.acceptance.checks || {}).every(Boolean)
  ));
  const ranked = [...eligible].sort(compareFinalistCandidates);
  const winner = ranked[0] || null;
  return {
    eligibleCandidateIds: ranked.map((candidate) => candidate.candidateId),
    finalist: winner
      ? {
        candidateId: winner.candidateId,
        parameters: winner.parameters,
        rank: 1,
        rankCriteria: candidateRankingRow(winner),
        evidenceLabel: EVIDENCE_LABEL,
        selectionOverlap: true,
        meaning:
          'frozen_identity_for_separate_future_protocol_only_not_edge_or_final_holdout_evidence',
      }
      : null,
  };
}

function runTrainingReplay(rows, baseEvents) {
  const candidates = REPLAY_CANDIDATES.map((parameters) => {
    const windows = replayAcrossWindows(rows, baseEvents, parameters);
    const result = {
      candidateId: parameters.id,
      parameters,
      evidenceLabel: EVIDENCE_LABEL,
      selectionOverlap: true,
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
      eventSummary: getV1Research().summarizeEvents(events),
      evidenceLabel: EVIDENCE_LABEL,
      selectionOverlap: true,
      ...replayAcrossWindows(
        rows,
        events,
        REFERENCE_REPLAY_PARAMETERS,
      ),
    };
  });
  const selection = selectFutureFinalist(candidates);
  const status = selection.finalist
    ? FINALIST_RULE.eligibleStatus
    : FINALIST_RULE.noEligibleStatus;
  return {
    status,
    evidenceLabel: EVIDENCE_LABEL,
    selectionOverlap: true,
    allCandidatesSaved: candidates.length === REPLAY_CANDIDATES.length,
    allBaselinesSaved: baselines.length === BASELINES.length,
    originalV1DirectionIsFirstControl:
      baselines[0]?.baselineId === 'ORIGINAL_V1_REVERSION_DIRECTION',
    futureFinalistFrozen: selection.finalist != null,
    finalist: selection.finalist,
    eligibleCandidateIds: selection.eligibleCandidateIds,
    edgeClaim: false,
    finalHoldoutOpened: false,
    candidates,
    baselines,
  };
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

function assertReportOutcomePermissions(report) {
  const phaseAPassed = report.phaseA?.status === 'PASS_DATA_CONTRACT';
  const phaseBPassed = report.phaseB?.status
    === 'PERMIT_EXPLORATORY_UNTRUSTED_TRAINING_REPLAY';
  const phaseCOpened = [
    FINALIST_RULE.noEligibleStatus,
    FINALIST_RULE.eligibleStatus,
  ].includes(report.phaseC?.status);
  if (phaseCOpened && (!phaseAPassed || !phaseBPassed)) {
    throw new Error(
      'Phase C outcomes present without Phase A and Phase B permission',
    );
  }
  const outsidePhaseC = { ...report };
  delete outsidePhaseC.frozenContract;
  delete outsidePhaseC.phaseC;
  delete outsidePhaseC.outcomeAudit;
  assertNoOutcomeFields(outsidePhaseC, 'report');
  if (!phaseCOpened) assertNoOutcomeFields(report.phaseC, 'report.phaseC');
  return {
    passed: true,
    phaseCOutcomeScope: phaseCOpened
      ? 'PERMITTED_ADAPTIVE_FOLLOWUP_SELECTION_OVERLAP_ONLY'
      : 'NOT_OPENED',
  };
}

async function runExploration(options = {}) {
  assertV1ContractParity();
  const from = options.from || DATA_FROM;
  const toExclusive = options.toExclusive || PRE_HOLDOUT_TO;
  if (from !== DATA_FROM || toExclusive !== PRE_HOLDOUT_TO) {
    const error = new Error(
      `Frozen range must remain [${DATA_FROM}, ${PRE_HOLDOUT_TO})`,
    );
    error.code = 'FROZEN_RANGE_MISMATCH';
    throw error;
  }
  const v1 = getV1Research();
  const historicalCandleStore =
    options.historicalCandleStore
    || require('../src/services/historicalCandleStore');
  const loadWindow = options.loadWindow || (
    (request) => historicalCandleStore.getWindow(
      request,
      { storeDir: v1.CACHE_STORE_DIR },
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
  const rows = rawCandles.map(v1.projectInputCandle);
  v1.assertRowsInsideHalfOpenRange(rows, from, toExclusive);

  const inputAudit = v1.auditRows(rows, window?.coverage);
  const phaseA = v1.evaluatePhaseA(inputAudit, PHASE_A_GATES);
  let phaseB = {
    status: 'NOT_RUN_DATA_CONTRACT_FAILED',
    reason: 'phase_a_failed',
    evidenceLabel: EVIDENCE_LABEL,
    noOutcomeFieldsRead: true,
  };
  let phaseC = {
    status: 'NOT_RUN',
    reason: 'phase_a_or_phase_b_failed',
    evidenceLabel: EVIDENCE_LABEL,
    selectionOverlap: true,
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
    v1.CACHE_STORE_DIR,
  );
  const scriptSha256 = hashFileIfExists(__filename);
  const focusedTestSha256 = hashFileIfExists(TEST_PATH);
  const v1DependencySha256 = hashFileIfExists(V1_SCRIPT_PATH);
  const manifestSha256 = hashFileIfExists(manifestPath);
  const seriesSha256 = v1.stableSeriesHash(rows);
  const combinedInputContractImplementationSha256 = sha256(
    Buffer.from(JSON.stringify({
      researchId: RESEARCH_ID,
      frozenContractSha256: FROZEN_CONTRACT_SHA256,
      manifestSha256,
      seriesSha256,
      scriptSha256,
      focusedTestSha256,
      v1DependencySha256,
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
      'Adaptive direction-inverted follow-up using the V1 causal failed-range-break formation; selection-overlap evidence only',
    finalStatus,
    evidenceLabel: EVIDENCE_LABEL,
    selectionOverlap: true,
    frozenContract: FROZEN_CONTRACT,
    frozenContractSha256: FROZEN_CONTRACT_SHA256,
    permissions: {
      isolatedExploratoryOnly: true,
      adaptiveFollowupSelectionOverlap: true,
      phaseBAllowed: phaseA.status === 'PASS_DATA_CONTRACT',
      phaseCAllowed,
      outcomeFieldsRead: phaseCAllowed,
      sealedBoundaryRead: false,
      finalHoldoutOpened: false,
      edgeClaim: false,
      paperLiveBlocked: true,
      strategyLogicCreated: false,
      registryDefaultRuntimeChanged: false,
      wikiChanged: false,
      tradingPermission: false,
    },
    dataIdentity: {
      cacheStoreDir: v1.CACHE_STORE_DIR,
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
      v1DependencyPath: V1_SCRIPT_PATH,
      v1DependencySha256,
    },
    phaseA,
    phaseB,
    phaseC,
  };
  report.outcomeAudit = assertReportOutcomePermissions(report);
  return report;
}

function writeOnceReport(outputPath, report) {
  return getV1Research().writeOnceReport(outputPath, report);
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
    evidenceLabel: report.evidenceLabel,
    selectionOverlap: report.selectionOverlap,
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
  COST_SCENARIOS,
  DATA_FROM,
  DEFAULT_OUTPUT_PATH,
  DESIGN_WINDOW,
  EVIDENCE_LABEL,
  EXPLORATORY_ACCEPTANCE,
  FINALIST_RULE,
  FROZEN_CONTRACT,
  FROZEN_CONTRACT_SHA256,
  HOUR_MS,
  PARENT_RESEARCH_ID,
  PERTURBATIONS,
  PHASE_A_GATES,
  PRE_HOLDOUT_TO,
  REFERENCE_REPLAY_PARAMETERS,
  REPLAY_CANDIDATES,
  RESEARCH_ID,
  SEALED_FROM,
  SIGNAL_GATES,
  SYMBOL,
  TEST_PATH,
  TIMEFRAME,
  VALIDATION_WINDOW,
  V1_SCRIPT_PATH,
  assertNoOutcomeFields,
  assertReportOutcomePermissions,
  assertV1ContractParity,
  baselineEvents,
  buildContinuationFunnel,
  candidateRankingRow,
  compareFinalistCandidates,
  evaluateReplayAcceptance,
  flipV1EventDirection,
  invertDirection,
  replayAcrossWindows,
  runExploration,
  runSignalFunnel,
  runTrainingReplay,
  selectFutureFinalist,
  writeOnceReport,
};
