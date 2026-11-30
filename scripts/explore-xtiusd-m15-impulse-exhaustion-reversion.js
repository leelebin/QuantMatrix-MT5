'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const RESEARCH_ID = 'XTIUSD_M15_IMPULSE_EXHAUSTION_REVERSION_EXPLORATORY_20260730';
const CONTRACT_KIND = 'CONTRACT_ONLY_NO_CANDLE_SIGNAL_OR_OUTCOME_ACCESS';
const SYMBOL = 'XTIUSD';
const TIMEFRAME = '15m';
const ROOT = path.resolve(__dirname, '..');
const MANIFEST_PATH = path.join(
  ROOT,
  'data',
  'trading',
  'historical_candles',
  SYMBOL,
  TIMEFRAME,
  'manifest.json',
);
const EXPECTED_MANIFEST_SHA256 =
  '29d2158794ad433cebd18ef7447779ab7d40cf7246f8d2d6e85ca5c34b317861';

function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  Object.getOwnPropertyNames(value).forEach((key) => deepFreeze(value[key]));
  return Object.freeze(value);
}

const ORDERED_FALLBACK_CONTRACT = deepFreeze({
  orderedFallbackRank: 3,
  orderedSymbols: ['NAS100', 'USDCHF', 'XTIUSD'],
  precedingFallbackSlots: [
    {
      rank: 1,
      symbol: 'NAS100',
      researchId:
        'NAS100_M15_ADAPTIVE_TREND_PULLBACK_CONTINUATION_EXPLORATORY_20260730',
      contractSha256Reference: '536a6893...5cdb',
      contractSha256ReferenceKind: 'upstream_supplied_abbreviation',
      contractStatusWhenThisContractWasFrozen: 'FROZEN',
      resultKnownWhenThisContractWasFrozen: false,
    },
    {
      rank: 2,
      symbol: 'USDCHF',
      researchId:
        'USDCHF_M15_ACCEPTED_RANGE_BREAK_CONTINUATION_EXPLORATORY_20260730',
      contractStatusWhenThisContractWasFrozen: 'BEING_FROZEN',
      resultKnownWhenThisContractWasFrozen: false,
    },
  ],
  preregisteredBeforePrecedingResults: true,
  activationRule:
    'Run this identity only after fallback ranks 1 and 2 return their frozen decisions or stop on their frozen prerequisites.',
  antiSelectionRule:
    'NAS100 or USDCHF result values may change execution order only; they may not change this XTIUSD mechanism, windows, thresholds, perturbations, exits, costs, controls, gates, or reserve.',
});

const WINDOWS = deepFreeze({
  preOutcomeHalfOpen: {
    from: '2024-07-02T01:00:00.000Z',
    to: '2026-01-01T00:00:00.000Z',
  },
  designW0: {
    from: '2024-07-02T01:00:00.000Z',
    to: '2025-01-01T00:00:00.000Z',
  },
  validationW1: {
    from: '2025-01-01T00:00:00.000Z',
    to: '2025-07-03T00:00:00.000Z',
  },
  hardDataIslandBreak: {
    from: '2025-07-03T00:00:00.000Z',
    to: '2025-07-17T01:00:00.000Z',
    bridgeAllowed: false,
  },
  validationW2: {
    from: '2025-07-17T01:00:00.000Z',
    to: '2026-01-01T00:00:00.000Z',
  },
  candidateSpecificOutcomeReserve: {
    from: '2026-01-01T00:00:00.000Z',
    to: '2026-07-18T00:00:00.000Z',
    status: 'CANDIDATE_SPECIFIC_OUTCOME_UNOPENED_RESERVE',
    globallyUntouchedClaimAllowed: false,
    limitation:
      'Earlier XTIUSD diagnostics inspected cache timestamps, volume, and cross-timeframe structure. This reserve is not a globally untouched final holdout.',
  },
});

const GAP_RESET_CONTRACT = deepFreeze({
  expectedStepMs: 15 * 60 * 1000,
  resetWhen: 'current_epoch_minus_previous_epoch_is_not_exactly_900000ms',
  resetState: [
    'atr14',
    'prior_true_range_median20',
    'prior_tick_volume_median20',
    'active_impulse_pattern',
    'confirmation_state',
    'cooldown_state',
  ],
  minimumWarmupExactBars: 20,
  bridgeHardDataIslandBreak: false,
  forwardFillAllowed: false,
  nearestNeighborAllowed: false,
  resampleAllowed: false,
  sessionClockFilterAllowed: false,
  consequence:
    'Session-invariant means no absolute hour, timezone, DST, weekday, or external-event selection; bars-since-gap remains a required stability dimension.',
});

const PHASE_A_CONTRACT = deepFreeze({
  name: 'SHAPE_AND_LINEAGE_DATA_CONTRACT',
  manifest: {
    expectedSha256: EXPECTED_MANIFEST_SHA256,
    expectedSchemaVersion: 1,
    expectedSymbol: SYMBOL,
    expectedTimeframe: TIMEFRAME,
    minimumPreOutcomeRows: 30000,
    minimumRowsPerWindow: 8000,
    minimumPreOutcomeMonthChunks: 16,
    requiredCoveredRanges: [
      {
        from: '2024-07-02T00:00:00.000Z',
        to: '2025-07-03T00:00:00.000Z',
      },
      {
        from: '2025-07-17T00:00:00.000Z',
        to: '2026-07-18T00:00:00.000Z',
      },
    ],
  },
  shapeGatesRequiringFutureRowAudit: {
    invalidTimestampCount: 0,
    duplicateTimestampCount: 0,
    outOfOrderCount: 0,
    offGridCount: 0,
    missingRequiredFieldCount: 0,
    invalidOhlcGeometryCount: 0,
    minimumSpreadUsableRate: 0.98,
    minimumAtrUsableRate: 0.98,
    minimumExactTransitionShare: 0.985,
    minimumUsableRateAfterGapReset: 0.60,
    constantTimestampShiftInvariance: {
      shiftsMinutes: [-15, 15],
      requiredRowIndexAndDirectionIdentity: 1.0,
      reason:
        'A uniform label shift must not alter a session-invariant row-sequence event identity.',
    },
  },
  lineageGatesRequiredBeforePhaseC: {
    requiredManifestPaths: [
      'lineage.resolvedBrokerSymbol',
      'lineage.brokerServerScope',
      'lineage.contractKind',
      'lineage.continuousOrRollPolicy',
      'lineage.rawEpochField',
      'lineage.timestampSemantic',
      'lineage.timestampTimezone',
      'lineage.terminalBuild',
      'lineage.metaTrader5PackageVersion',
      'lineage.producerOrBridgeHash',
      'lineage.fetchSessionId',
      'lineage.rawResponseHash',
      'lineage.normalizedSeriesHash',
      'lineage.chunkHashes',
      'lineage.parentSnapshotHash',
      'lineage.brokerCostSpecification',
    ],
    requiredTimestampSemantic: 'bar_open',
    requiredTimestampTimezone: 'UTC',
    immutableOrCasRequired: true,
    sealedRefetchAlternative:
      'A same-resolved-symbol full-window sealed refetch must match every OHLCV and spread row. Equivalence may be labelled validated_equivalent_to_sealed_refetch; any mismatch remains lineage-unverified.',
  },
  phaseTransitions: {
    shapeFailure: 'STOP_DATA_CONTRACT',
    shapePassLineageFailure: 'B_DIAGNOSTIC_ONLY',
    shapeAndLineagePass: 'A_READY_FOR_NO_OUTCOME_B',
  },
});

const BASE_SIGNAL_PARAMETERS = deepFreeze({
  atrPeriod: 14,
  priorMedianBars: 20,
  impulseBars: 4,
  minimumDirectionalBodyShare: 0.75,
  minimumImpulseNetAtr: 1.80,
  minimumPathEfficiency: 0.70,
  minimumImpulseMeanVolumeRatio: 1.40,
  minimumTerminalDirectionalCloseLocation: 0.80,
  minimumRejectionSweepAtr: 0.05,
  minimumRejectionRetraceAtr: 0.35,
  minimumRejectionOppositeCloseLocation: 0.65,
  minimumConfirmationMoveAtr: 0.10,
  stopBufferAtr: 0.10,
  minimumProvisionalRiskAtr: 0.40,
  maximumProvisionalRiskAtr: 1.50,
  maximumDecisionSpreadToProvisionalRisk: 0.15,
  cooldownBars: 16,
});

const PERTURBATIONS = deepFreeze([
  {
    id: 'impulse_bars_3',
    changedField: 'impulseBars',
    parameters: { impulseBars: 3 },
  },
  {
    id: 'impulse_bars_5',
    changedField: 'impulseBars',
    parameters: { impulseBars: 5 },
  },
  {
    id: 'minimum_impulse_atr_minus_10pct',
    changedField: 'minimumImpulseNetAtr',
    parameters: { minimumImpulseNetAtr: 1.62 },
  },
  {
    id: 'minimum_impulse_atr_plus_10pct',
    changedField: 'minimumImpulseNetAtr',
    parameters: { minimumImpulseNetAtr: 1.98 },
  },
  {
    id: 'impulse_volume_ratio_minus_10pct',
    changedField: 'minimumImpulseMeanVolumeRatio',
    parameters: { minimumImpulseMeanVolumeRatio: 1.26 },
  },
  {
    id: 'impulse_volume_ratio_plus_10pct',
    changedField: 'minimumImpulseMeanVolumeRatio',
    parameters: { minimumImpulseMeanVolumeRatio: 1.54 },
  },
  {
    id: 'rejection_retrace_atr_0_30',
    changedField: 'minimumRejectionRetraceAtr',
    parameters: { minimumRejectionRetraceAtr: 0.30 },
  },
  {
    id: 'rejection_retrace_atr_0_40',
    changedField: 'minimumRejectionRetraceAtr',
    parameters: { minimumRejectionRetraceAtr: 0.40 },
  },
]);

const PHASE_B_CONTRACT = deepFreeze({
  name: 'NO_OUTCOME_CAUSAL_SIGNAL_FUNNEL',
  signalFormation: [
    'Use only exact M15 bars inside one gap-reset segment.',
    'Compute ATR14 and prior median true-range/tick-volume20 strictly before the impulse.',
    'Four impulse bars require directional-body share, net ATR displacement, path efficiency, mean tick-volume expansion, and a terminal directional close.',
    'The rejection bar must sweep the impulse extreme, close back by the frozen ATR amount, and finish at the opposite-side close location.',
    'The confirmation bar must move farther against the impulse and must not create a new impulse-direction extreme.',
    'The event direction is opposite the impulse direction.',
    'The candidate exists only on the next exact bar after confirmation; Phase B may record its timestamp/index but must not read any candidate OHLC, spread, return, or path.',
    'Estimate provisional stop/risk only from decision-time data and apply the frozen cooldown after cost/risk executability.',
  ],
  baseParameters: BASE_SIGNAL_PARAMETERS,
  perturbations: PERTURBATIONS,
  hardSupportGates: {
    minimumIndependentExecutableEvents: 500,
    minimumEventsPerDirection: 150,
    minimumEventsW0: 100,
    minimumEventsW1: 100,
    minimumEventsW2: 100,
    minimumEventMonths: 15,
    maximumSingleMonthEventShare: 0.15,
    maximumTopThreeMonthEventShare: 0.35,
    minimumEventsPreGapIsland: 100,
    minimumEventsPostGapIsland: 100,
    minimumBarsSinceGapBinsRepresented: 3,
    maximumSingleBarsSinceGapBinShare: 0.50,
    minimumRawConfirmationToExecutableRate: 0.50,
    perturbationsRequiredToPass: 8,
    perturbationCountRatioRange: [0.70, 1.30],
    minimumPerturbationSharedDirectionAgreement: 0.90,
    minimumPerturbationExactTimestampJaccard: 0.55,
  },
  advisoryOnlyBand: {
    fromIndependentEventsInclusive: 300,
    toIndependentEventsExclusive: 500,
    label: 'INSUFFICIENT_FOR_STRONG_SUPPORT',
    permitsPhaseC: false,
  },
  stopDecision: 'STOP_SIGNAL_INSTABILITY',
  passWithLineageFailureDecision: 'INVEST_IN_FORMAL_DATA_ENGINEERING',
  passWithLineageSuccessDecision: 'PERMIT_EXPLORATORY_TRAINING_REPLAY',
});

const OUTCOME_FIELD_BAN = deepFreeze({
  appliesTo: ['phaseA', 'phaseB', 'manifestOnlyFeasibility'],
  bannedFieldParts: [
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
  ],
  bannedExactFields: ['pf', 'pl', 'roi'],
});

const EXIT_CANDIDATES = deepFreeze(
  [0.75, 1.0, 1.25, 1.5].flatMap((targetR) => (
    [4, 8].map((maxHoldBars) => ({
      id: `target_${String(targetR).replace('.', '_')}_hold_${maxHoldBars}`,
      targetR,
      maxHoldBars,
    }))
  )),
);

const PHASE_C_CONTRACT = deepFreeze({
  name: 'LINEAGE_GATED_EXPLORATORY_REPLAY',
  executionStatus: 'FROZEN_NOT_RUN',
  permissionRequires: [
    'phaseA.shape=PASS',
    'phaseA.lineage=PASS',
    'phaseB=PASS',
  ],
  currentManifestPermission: false,
  outputLabelRequired: 'EXPLORATORY_UNTRUSTED',
  entryFill: 'next_bar_open',
  stop: {
    type: 'impulse_or_rejection_extreme_plus_buffer',
    bufferAtr: BASE_SIGNAL_PARAMETERS.stopBufferAtr,
    minimumActualRiskAtr: BASE_SIGNAL_PARAMETERS.minimumProvisionalRiskAtr,
    maximumActualRiskAtr: BASE_SIGNAL_PARAMETERS.maximumProvisionalRiskAtr,
  },
  intrabarCollisionPolicy: 'stop_first',
  breakEvenAllowed: false,
  trailingAllowed: false,
  partialExitAllowed: false,
  nonExactGapDuringPosition:
    'Mark the candidate execution-invalid and fail the candidate gate; do not delete only gap-exposed trades from performance summaries.',
  costScenarios: {
    baseline: {
      spreadSource: 'actual_candle_spread',
      slippagePerSidePrice: 0.01,
    },
    stress: {
      spreadSource: 'cloned_candles',
      spreadMultiplier: 1.5,
      slippagePerSidePrice: 0.02,
    },
    severe: {
      spreadSource: 'cloned_candles',
      spreadMultiplier: 2.0,
      slippagePerSidePrice: 0.03,
    },
    commissionAndSwap:
      'Must come from the sealed broker contract receipt. Unknown commission or swap blocks Phase C.',
  },
  brokerGeometry: {
    requiredFields: [
      'point',
      'tickSize',
      'tickValue',
      'contractSize',
      'minimumLot',
      'lotStep',
      'marginContract',
    ],
    maximumMinimumLotRiskRatio: 1.05,
  },
  exitCandidates: EXIT_CANDIDATES,
  controls: [
    { id: 'FIXED_LONG', direction: 'LONG' },
    { id: 'FIXED_SHORT', direction: 'SHORT' },
    { id: 'FIXED_SEED_RANDOM', seed: 20260730 },
    { id: 'IMPULSE_CONTINUATION', direction: 'same_as_impulse' },
    {
      id: 'PLAIN_FOUR_BAR_REVERSAL_WITHOUT_REJECTION',
      direction: 'opposite_impulse',
    },
  ],
  selectionAndValidation: {
    design:
      'Run and output all eight exits on W0, then freeze at most one provisional candidate using the deterministic rank.',
    deterministicRank: [
      'design_stress_pf_desc',
      'design_stress_net_r_desc',
      'design_baseline_pf_desc',
      'design_max_drawdown_asc',
      'candidate_id_asc',
    ],
    validation:
      'Run W1 and W2 only for the single frozen provisional candidate. A failed finalist may not be replaced by a runner-up.',
    minimumTotalTrades: 500,
    minimumTradesPerWindow: 100,
    minimumAggregateBaselinePf: 1.50,
    minimumAggregateStressPf: 1.30,
    eachValidationWindowBaselineAndStressNetRPositive: true,
    topFivePercentRemovedStressNetRPositive: true,
    maximumSingleMonthPositiveContributionShare: 0.35,
    longAndShortStressNetRNonNegative: true,
    maximumStressDrawdownR: 15,
    minimumStressNetRToDrawdown: 1.0,
    minimumSeverePf: 1.10,
    severeNetRPositive: true,
    minimumPositiveAdjacentDesignExits: 2,
    minimumStressPfAdvantageOverStrongestControl: 0.10,
    minimumStressNetRAdvantageOverStrongestControl: 3.0,
  },
  failureDecisions: ['STOP_NO_EDGE', 'STOP_VALIDATION'],
  successDecision:
    'FREEZE_ONE_EXPLORATORY_FINALIST_WITHOUT_STRATEGY_REGISTRATION_OR_PAPER_LIVE_AUTHORIZATION',
});

const FROZEN_CONTRACT = deepFreeze({
  schemaVersion: 1,
  researchId: RESEARCH_ID,
  contractKind: CONTRACT_KIND,
  frozenAt: '2026-07-30',
  symbol: SYMBOL,
  timeframe: TIMEFRAME,
  parentFailureFamilies: [
    'XTIUSD_OIL_BREAKOUT_RETEST',
    'XTIUSD_OIL_REGIME_COMBO',
    'XBRUSD_SESSION_INVARIANT_COMPRESSION_RELEASE',
  ],
  materiallyNewInformation:
    'A single-series, session-invariant M15 terminal-impulse rejection and exhaustion reversal, without higher-timeframe, external-event, fixed-hour, or cross-symbol inputs.',
  nullAlternative:
    'The rejection filter is unstable or does not add value beyond plain four-bar reversal, impulse continuation, fixed direction, or seeded-random direction.',
  orderedFallback: ORDERED_FALLBACK_CONTRACT,
  windows: WINDOWS,
  gapReset: GAP_RESET_CONTRACT,
  phaseA: PHASE_A_CONTRACT,
  phaseB: PHASE_B_CONTRACT,
  phaseC: PHASE_C_CONTRACT,
  outcomeFieldBan: OUTCOME_FIELD_BAN,
  accessBoundary: {
    manifestReadAllowed: true,
    candleChunkReadAllowed: false,
    signalConstructionAllowed: false,
    outcomeReadAllowed: false,
    reportWriteAllowed: false,
    runtimeOrTradingActionAllowed: false,
  },
});

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, canonicalize(value[key])]),
  );
}

function canonicalJson(value) {
  return JSON.stringify(canonicalize(value));
}

function getPath(value, dottedPath) {
  return String(dottedPath)
    .split('.')
    .reduce(
      (current, key) => (
        current && Object.prototype.hasOwnProperty.call(current, key)
          ? current[key]
          : undefined
      ),
      value,
    );
}

function sameRange(left, right) {
  return left?.from === right?.from && left?.to === right?.to;
}

function monthChunkCount(manifest, fromMonth, toMonth) {
  return Object.entries(manifest?.chunks || {})
    .filter(([month]) => month >= fromMonth && month <= toMonth)
    .reduce((sum, [, metadata]) => sum + Number(metadata?.count || 0), 0);
}

function assessManifestOnlyFeasibility(manifest, manifestSha256) {
  const blockers = [];
  if (manifestSha256 !== EXPECTED_MANIFEST_SHA256) blockers.push('manifest_hash_drift');
  if (manifest?.schemaVersion !== PHASE_A_CONTRACT.manifest.expectedSchemaVersion) {
    blockers.push('manifest_schema_version');
  }
  if (manifest?.symbol !== SYMBOL) blockers.push('manifest_symbol');
  if (manifest?.timeframe !== TIMEFRAME) blockers.push('manifest_timeframe');

  const chunkEntries = Object.entries(manifest?.chunks || {});
  const totalManifestRows = chunkEntries.reduce(
    (sum, [, metadata]) => sum + Number(metadata?.count || 0),
    0,
  );
  const preOutcomeRows = chunkEntries
    .filter(([month]) => month < '2026-01')
    .reduce((sum, [, metadata]) => sum + Number(metadata?.count || 0), 0);
  const preOutcomeMonthChunks = chunkEntries.filter(([month]) => month < '2026-01').length;

  if (preOutcomeRows < PHASE_A_CONTRACT.manifest.minimumPreOutcomeRows) {
    blockers.push('minimum_pre_outcome_rows');
  }
  if (preOutcomeMonthChunks < PHASE_A_CONTRACT.manifest.minimumPreOutcomeMonthChunks) {
    blockers.push('minimum_pre_outcome_month_chunks');
  }

  const coveredRanges = Array.isArray(manifest?.coveredRanges)
    ? manifest.coveredRanges
    : [];
  const coveredRangesMatch = PHASE_A_CONTRACT.manifest.requiredCoveredRanges.every(
    (required) => coveredRanges.some((actual) => sameRange(actual, required)),
  );
  if (!coveredRangesMatch) blockers.push('required_data_islands');

  const metadataWindowLowerBounds = {
    designW0: monthChunkCount(manifest, '2024-07', '2024-12'),
    validationW1ExcludingPartialJuly: monthChunkCount(manifest, '2025-01', '2025-06'),
    validationW2ExcludingPartialJuly: monthChunkCount(manifest, '2025-08', '2025-12'),
  };
  Object.values(metadataWindowLowerBounds).forEach((rowCount) => {
    if (rowCount < PHASE_A_CONTRACT.manifest.minimumRowsPerWindow) {
      blockers.push('minimum_manifest_window_lower_bound');
    }
  });

  const missingLineagePaths =
    PHASE_A_CONTRACT.lineageGatesRequiredBeforePhaseC.requiredManifestPaths
      .filter((requiredPath) => {
        const value = getPath(manifest, requiredPath);
        return value == null || value === '' || (Array.isArray(value) && !value.length);
      });

  return {
    researchId: RESEARCH_ID,
    contractOnly: true,
    manifestPath: MANIFEST_PATH,
    expectedManifestSha256: EXPECTED_MANIFEST_SHA256,
    actualManifestSha256: manifestSha256,
    metadata: {
      schemaVersion: manifest?.schemaVersion ?? null,
      symbol: manifest?.symbol ?? null,
      timeframe: manifest?.timeframe ?? null,
      chunkCount: chunkEntries.length,
      totalManifestRows,
      preOutcomeRows,
      preOutcomeMonthChunks,
      metadataWindowLowerBounds,
      coveredRanges,
      failedRangeCount: Array.isArray(manifest?.failedRanges)
        ? manifest.failedRanges.length
        : 0,
      hardDataIslandBreak: WINDOWS.hardDataIslandBreak,
    },
    shapeManifestPrecheck: {
      status: blockers.length
        ? 'STOP_MANIFEST_PRECHECK'
        : 'MANIFEST_ONLY_FEASIBLE_ROW_AUDIT_NOT_RUN',
      blockers,
      rowAuditRun: false,
      candleChunksOpened: false,
      shapePassClaimed: false,
    },
    lineagePrecheck: {
      status: missingLineagePaths.length
        ? 'LINEAGE_UNVERIFIED_PHASE_C_BLOCKED'
        : 'LINEAGE_FIELDS_PRESENT_INDEPENDENT_VERIFICATION_REQUIRED',
      missingLineagePaths,
      lineagePassClaimed: false,
    },
    permissions: {
      phaseBSignalPermissionInThisScript: false,
      phaseCReplayPermission: false,
      reportWritePermission: false,
    },
    nextDecision:
      blockers.length
        ? 'STOP_DATA_CONTRACT'
        : 'ROW_SHAPE_AUDIT_THEN_NO_OUTCOME_B_DIAGNOSTIC_ONLY',
  };
}

function readManifestOnly() {
  const resolved = path.resolve(MANIFEST_PATH);
  const expected = path.resolve(
    ROOT,
    'data',
    'trading',
    'historical_candles',
    SYMBOL,
    TIMEFRAME,
    'manifest.json',
  );
  if (resolved !== expected || path.extname(resolved).toLowerCase() !== '.json') {
    throw new Error('Contract-only reader is restricted to the frozen manifest.json');
  }
  const raw = fs.readFileSync(resolved);
  return {
    manifest: JSON.parse(raw.toString('utf8')),
    manifestSha256: sha256(raw),
  };
}

function buildContractOnlyOutput() {
  const { manifest, manifestSha256 } = readManifestOnly();
  return {
    researchId: RESEARCH_ID,
    contractKind: CONTRACT_KIND,
    contractSha256: sha256(canonicalJson(FROZEN_CONTRACT)),
    scriptSha256: sha256(fs.readFileSync(__filename)),
    orderedFallback: ORDERED_FALLBACK_CONTRACT,
    manifestOnlyFeasibility: assessManifestOnlyFeasibility(manifest, manifestSha256),
    executionBoundary: {
      candleChunksOpened: false,
      signalConstructed: false,
      outcomeRead: false,
      reportCreated: false,
      phaseCExecuted: false,
    },
  };
}

if (require.main === module) {
  process.stdout.write(`${JSON.stringify(buildContractOnlyOutput(), null, 2)}\n`);
}

module.exports = {
  RESEARCH_ID,
  CONTRACT_KIND,
  SYMBOL,
  TIMEFRAME,
  MANIFEST_PATH,
  EXPECTED_MANIFEST_SHA256,
  ORDERED_FALLBACK_CONTRACT,
  WINDOWS,
  GAP_RESET_CONTRACT,
  PHASE_A_CONTRACT,
  BASE_SIGNAL_PARAMETERS,
  PERTURBATIONS,
  PHASE_B_CONTRACT,
  OUTCOME_FIELD_BAN,
  EXIT_CANDIDATES,
  PHASE_C_CONTRACT,
  FROZEN_CONTRACT,
  canonicalJson,
  assessManifestOnlyFeasibility,
  readManifestOnly,
  buildContractOnlyOutput,
};
