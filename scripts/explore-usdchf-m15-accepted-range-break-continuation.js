'use strict';

/**
 * Contract-only preregistration.
 *
 * This file intentionally provides no candle-chunk loader, signal runner,
 * replay engine, report writer, SymbolCustom implementation, registry/default
 * wiring, or runtime integration. The only permitted executable inspection is
 * manifest.json metadata so data capacity can be assessed without opening any
 * candle, signal, or outcome.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const RESEARCH_ID =
  'USDCHF_M15_ACCEPTED_RANGE_BREAK_CONTINUATION_EXPLORATORY_20260730';
const UPSTREAM_RESEARCH_ID =
  'NAS100_M15_ADAPTIVE_TREND_PULLBACK_CONTINUATION_EXPLORATORY_20260730';
const UPSTREAM_CONTRACT_SHA256 =
  '536a6893debb881b9fc6884d702ccb7a5688b6a355cdb594024d61d664385cdb';

const MANIFEST_PATH = path.resolve(
  __dirname,
  '..',
  'data',
  'trading',
  'historical_candles',
  'USDCHF',
  '15m',
  'manifest.json',
);
const EXPECTED_MANIFEST_SHA256 =
  '76dc0dd67c7235d959247abf3ab1b9e4a03072575b6269571f190fe2eafc90bc';

const DATA_FROM = '2024-08-01T00:00:00.000Z';
const DESIGN_TO_EXCLUSIVE = '2025-07-01T00:00:00.000Z';
const PRE_HOLDOUT_TO_EXCLUSIVE = '2026-01-01T00:00:00.000Z';
const IDENTITY_SEALED_FROM = PRE_HOLDOUT_TO_EXCLUSIVE;

const DESIGN_MONTH_KEYS = Object.freeze([
  '2024-08',
  '2024-09',
  '2024-10',
  '2024-11',
  '2024-12',
  '2025-01',
  '2025-02',
  '2025-03',
  '2025-04',
  '2025-05',
  '2025-06',
]);
const VALIDATION_MONTH_KEYS = Object.freeze([
  '2025-07',
  '2025-08',
  '2025-09',
  '2025-10',
  '2025-11',
  '2025-12',
]);
const PRE_HOLDOUT_MONTH_KEYS = Object.freeze([
  ...DESIGN_MONTH_KEYS,
  ...VALIDATION_MONTH_KEYS,
]);
const SEALED_2026_H1_MONTH_KEYS = Object.freeze([
  '2026-01',
  '2026-02',
  '2026-03',
  '2026-04',
  '2026-05',
  '2026-06',
]);

function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) {
    return value;
  }
  Object.values(value).forEach(deepFreeze);
  return Object.freeze(value);
}

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

const BASELINE_SIGNAL = deepFreeze({
  timeframe: '15m',
  exactIntervalMilliseconds: 15 * 60 * 1000,
  warmupBarsAfterEveryGap: 64,
  rangeBars: 32,
  atr: {
    type: 'WILDER_ATR',
    period: 14,
    reference:
      'last_fully_closed_bar_before_breakout; frozen for range, breakout, acceptance, and replay geometry',
  },
  priorRange: {
    high: 'maximum high of the 32 exact bars immediately before breakout',
    low: 'minimum low of the 32 exact bars immediately before breakout',
    excludesBreakoutBar: true,
    minimumWidthAtr: 2.0,
    maximumWidthAtr: 6.0,
  },
  breakout: {
    longCloseBufferAtr: 0.1,
    shortCloseBufferAtr: 0.1,
    minimumBodyAtr: 0.6,
    minimumTrueRangeAtr: 0.8,
    maximumTrueRangeAtr: 2.5,
    longMinimumCloseLocation: 0.75,
    shortMaximumCloseLocation: 0.25,
    maximumSpreadAtr: 0.2,
    dualDirectionDisposition: 'REJECT',
  },
  acceptance: {
    timestamp: 'next_exact_M15_after_breakout',
    longCloseBufferAtr: 0.05,
    shortCloseBufferAtr: 0.05,
    maximumIntrabarReentryAtr: 0.2,
    maximumCloseExtensionAtr: 1.5,
    maximumSpreadAtr: 0.2,
    long:
      'close >= priorRangeHigh + 0.05ATR; low >= priorRangeHigh - 0.20ATR; close-priorRangeHigh <= 1.50ATR',
    short:
      'close <= priorRangeLow - 0.05ATR; high <= priorRangeLow + 0.20ATR; priorRangeLow-close <= 1.50ATR',
  },
  candidate: {
    timestamp: 'next_exact_M15_after_acceptance',
    phaseBReadRule:
      'timestamp existence only; candidate OHLC, spread, entry price, and future path are forbidden',
  },
  direction: {
    upperAcceptedBreak: 'LONG',
    lowerAcceptedBreak: 'SHORT',
  },
  independence: {
    cooldownExactBarsAfterAcceptance: 32,
    directionScope: 'BOTH_DIRECTIONS',
    overlappingFormationEvents: 'REJECT',
  },
});

const SIGNAL_PERTURBATIONS = deepFreeze([
  {
    id: 'RANGE_BARS_28',
    change: { rangeBars: 28 },
  },
  {
    id: 'RANGE_BARS_36',
    change: { rangeBars: 36 },
  },
  {
    id: 'BREAKOUT_BUFFER_ATR_0_05',
    change: {
      breakout: {
        longCloseBufferAtr: 0.05,
        shortCloseBufferAtr: 0.05,
      },
    },
  },
  {
    id: 'BREAKOUT_BUFFER_ATR_0_15',
    change: {
      breakout: {
        longCloseBufferAtr: 0.15,
        shortCloseBufferAtr: 0.15,
      },
    },
  },
  {
    id: 'MINIMUM_BODY_ATR_0_50',
    change: { breakout: { minimumBodyAtr: 0.5 } },
  },
  {
    id: 'MINIMUM_BODY_ATR_0_70',
    change: { breakout: { minimumBodyAtr: 0.7 } },
  },
  {
    id: 'ACCEPTANCE_CLOSE_BUFFER_ATR_0_00',
    change: {
      acceptance: {
        longCloseBufferAtr: 0,
        shortCloseBufferAtr: 0,
      },
    },
  },
  {
    id: 'ACCEPTANCE_CLOSE_BUFFER_ATR_0_10',
    change: {
      acceptance: {
        longCloseBufferAtr: 0.1,
        shortCloseBufferAtr: 0.1,
      },
    },
  },
]);

const REPLAY_CANDIDATES = deepFreeze(
  [0.8, 1.0].flatMap((stopAtr) => (
    [1.0, 1.25].flatMap((targetR) => (
      [8, 16].map((maxHoldBars) => ({
        id:
          `stop_${stopAtr.toFixed(2)}`
          + `_target_${targetR.toFixed(2)}`
          + `_hold_${maxHoldBars}`,
        stopAtr,
        targetR,
        maxHoldBars,
      }))
    ))
  )),
);

const COST_SCENARIOS = deepFreeze({
  baseline: {
    id: 'BASELINE_ACTUAL_SPREAD_PLUS_0_00002_SLIPPAGE_PER_SIDE',
    spreadMultiplier: 1,
    slippagePerSidePrice: 0.00002,
  },
  stress: {
    id: 'STRESS_1_5X_ACTUAL_SPREAD_PLUS_0_00004_SLIPPAGE_PER_SIDE',
    spreadMultiplier: 1.5,
    slippagePerSidePrice: 0.00004,
  },
});

const CONTROLS = deepFreeze([
  {
    id: 'CORE_BREAKOUT_STRATEGY_M15_SIGNAL_PROXY',
    signal:
      'current BreakoutStrategy one-bar signal contract, evaluated on exact M15 segments',
  },
  {
    id: 'SINGLE_CLOSE_RANGE_BREAKOUT',
    signal:
      'same 32-bar range and breakout rule with no acceptance-bar requirement',
  },
  {
    id: 'ACCEPTED_EVENT_FIXED_LONG',
    signal: 'same accepted-event timestamps; always LONG',
  },
  {
    id: 'ACCEPTED_EVENT_FIXED_SHORT',
    signal: 'same accepted-event timestamps; always SHORT',
  },
  {
    id: 'ACCEPTED_EVENT_FIXED_SEED_RANDOM_DIRECTION',
    signal:
      'same accepted-event timestamps; deterministic direction from frozen seed 20260730',
    seed: 20260730,
  },
  {
    id: 'ACCEPTED_EVENT_OPPOSITE_DIRECTION_FADE',
    signal: 'same accepted-event timestamps; direction inverted',
  },
]);

const OUTCOME_FIELD_DENYLIST = deepFreeze([
  'profit',
  'profitFactor',
  'PF',
  'pnl',
  'P/L',
  'p_l',
  'ROI',
  'return',
  'futureReturn',
  'netR',
  'MFE',
  'MAE',
  'entryPrice',
  'exitPrice',
  'stopHit',
  'targetHit',
  'futurePrice',
]);

const FROZEN_CONTRACT = deepFreeze({
  researchId: RESEARCH_ID,
  identityStatus: 'CONTRACT_ONLY_PREREGISTERED_UNREGISTERED',
  evidenceLabel: 'NEW_FORMATION_SELECTION_AWARE_EXPLORATORY',
  preregistrationSequence: {
    orderedFallbackRank: 2,
    upstreamFallbackRank: 1,
    upstreamResearchId: UPSTREAM_RESEARCH_ID,
    upstreamContractSha256: UPSTREAM_CONTRACT_SHA256,
    upstreamOutcomeAtFreeze: 'UNKNOWN_NOT_READ',
    freezeReason:
      'preregister fallback #2 before NAS100 M15 outcome exists so symbol, direction, formation, gates, exits, and acceptance cannot be selected after observing fallback #1',
    activationRule:
      'execute only after the ordered research controller reaches fallback #2; do not reorder using outcome quality',
  },
  parentFailureFamilies: [
    'EURUSD_H1_24H_FAILED_RANGE_BREAK_REVERSION_EXPLORATORY_20260727',
    'EURUSD_H1_FAILED_RANGE_BREAK_CONTINUATION_V2_EXPLORATORY_20260729',
    'generic_single_bar_BreakoutStrategy',
  ],
  materiallyNewInformation:
    'two consecutive exact M15 closes accept price beyond a bounded causal range; unlike failed-break reclaim and unlike one-bar breakout chasing',
  hypothesis:
    'when USDCHF closes beyond a bounded 32-bar range and the next exact M15 bar remains accepted outside with limited re-entry and bounded extension, continuation may persist for 2-4 hours',
  nullAlternative:
    'accepted breaks are no more predictive than single-close breakout, fixed direction, seeded direction, opposite fade, or the current core BreakoutStrategy proxy after costs',
  artifactScope: {
    contractOnlyStepAllowed: [
      'scripts/explore-usdchf-m15-accepted-range-break-continuation.js',
    ],
    notCreatedInThisStep: [
      'tests',
      'reports',
      'SymbolCustom logic',
      'registry/defaults',
      'Wiki',
      'database/runtime configuration',
    ],
  },
  dataContract: {
    symbol: 'USDCHF',
    timeframe: '15m',
    manifestPath:
      'data/trading/historical_candles/USDCHF/15m/manifest.json',
    expectedManifestSha256: EXPECTED_MANIFEST_SHA256,
    manifestSchemaVersion: 1,
    manifestExpected: {
      chunkCount: 25,
      totalChunkRows: 49973,
      failedRanges: 0,
      firstChunkKey: '2024-07',
      lastChunkKey: '2026-07',
      preHoldoutMonthKeys: PRE_HOLDOUT_MONTH_KEYS,
      preHoldoutRows: 35275,
      designRows: 22699,
      validationRows: 12576,
      identitySealed2026H1RowsMetadataOnly: 12287,
    },
    windows: {
      preHoldout: {
        from: DATA_FROM,
        toExclusive: PRE_HOLDOUT_TO_EXCLUSIVE,
      },
      design: {
        from: DATA_FROM,
        toExclusive: DESIGN_TO_EXCLUSIVE,
      },
      orderedValidation: {
        from: DESIGN_TO_EXCLUSIVE,
        toExclusive: PRE_HOLDOUT_TO_EXCLUSIVE,
      },
      identitySealedFuture: {
        from: IDENTITY_SEALED_FROM,
        availabilityMetadataThroughExclusive:
          '2026-07-01T00:00:00.000Z',
        candleAccess: 'FORBIDDEN_IN_THIS_IDENTITY',
        globalUntouchedClaim: false,
        meaning:
          'identity-sealed only; current manifest metadata can describe capacity but no 2026 chunk may be opened, mapped, counted from rows, or hashed',
      },
      partial2026July: {
        disposition: 'EXCLUDED',
      },
    },
    access:
      'existing manifest metadata only in contract-only mode; no chunk, candle, signal, outcome, runtime fetch, DB, MT5, or bridge access',
    writeOnceEvidenceRule:
      'a later A/B implementation must use exclusive creation and record manifest, selected input chunk, contract, implementation, and test hashes without opening the sealed boundary',
  },
  sourceLineage: {
    canonicalUtcProven: false,
    brokerEpochTimezoneVersionProven: false,
    priorEmpiricalUsdchfM5Mapping:
      'not imported as canonical M15 or runtime truth',
    sessionInvariant: true,
    forbiddenSignalDimensions: [
      'UTC hour',
      'broker hour',
      'London/New York session',
      'weekday filter',
      'DST regime filter',
      'news clock',
    ],
    allowedTimestampUse:
      'ordering, exact 15-minute adjacency, frozen evaluation boundaries, and non-selective audit grouping only',
    promotionBlock:
      'source epoch and broker-native timestamp lineage remain required before Paper/Live or session-sensitive claims',
  },
  gapReset: {
    exactIntervalMilliseconds: BASELINE_SIGNAL.exactIntervalMilliseconds,
    onAnyNonExactDelta: [
      'close current causal segment',
      'clear ATR and range buffers',
      'clear pending breakout and acceptance',
      'clear event cooldown state',
      'start a new 64-bar warmup',
    ],
    forwardFill: false,
    nearestNeighbor: false,
    crossGapSignalFormation: false,
    futureGapTradeExclusion: false,
    openPositionGapRule:
      'later replay must exit at first observed post-gap open with gap-aware adverse fill; it may not drop the trade because a future gap is known in hindsight',
  },
  baselineSignal: BASELINE_SIGNAL,
  phaseA: {
    outcomeAccess: 'FORBIDDEN',
    requiredChecks: {
      manifestShaMatches: true,
      selectedManifestRowsEqual: 35275,
      parsedRowsEqualManifestRows: true,
      selectedMonthKeysExact: PRE_HOLDOUT_MONTH_KEYS,
      failedRangesEqual: 0,
      invalidOhlcEqual: 0,
      duplicateTimestampsEqual: 0,
      outOfOrderTimestampsEqual: 0,
      offGridTimestampsEqual: 0,
      minimumFinitePositiveSpreadCoverage: 0.995,
      minimumPostResetUsableRows: 28000,
      minimumObservedCacheLabelMonths: 17,
      sealedBoundaryRead: false,
    },
    stopStatus: 'STOP_DATA_CONTRACT',
    passStatus: 'PASS_DATA_CONTRACT',
    manifestWarning:
      'consecutive month keys and failedRanges=[] establish metadata capacity only; they do not prove candle-level internal continuity',
  },
  phaseB: {
    outcomeAccess: 'FORBIDDEN',
    funnel: [
      'post_gap_warmup_ready',
      'bounded_prior_range',
      'raw_close_break',
      'body_range_and_close_location',
      'breakout_cost_executable',
      'next_exact_acceptance',
      'bounded_reentry_and_extension',
      'next_exact_candidate_timestamp_exists_without_candidate_values',
      '32_bar_independent_event_cooldown',
    ],
    baselineGates: {
      minimumIndependentEvents: 400,
      minimumDesignEvents: 250,
      minimumValidationEvents: 120,
      minimumEventsPerDirection: 140,
      minimumCacheLabelMonths: 15,
      maximumSingleMonthShare: 0.1,
      maximumTopThreeMonthShare: 0.25,
      minimumCostExecutableToAcceptedRatio: 0.7,
      exactBreakoutAcceptanceCandidateRate: 1,
    },
    perturbationGates: {
      requiredPassCount: 8,
      minimumIndependentEventsEach: 300,
      minimumEventsPerDirectionEach: 100,
      minimumCacheLabelMonthsEach: 14,
      minimumCountRatioToBaseline: 0.65,
      maximumCountRatioToBaseline: 1.35,
      minimumTimestampDirectionJaccard: 0.5,
      identityKey: 'candidateTime|direction',
    },
    perturbations: SIGNAL_PERTURBATIONS,
    auditOnlyDistributions: [
      'cache-label month',
      'cache-label hour',
      'direction',
      'fixed 28-day ordinal block',
      'bars since gap reset',
      'range-width/ATR bucket',
      'spread/ATR bucket',
    ],
    distributionSelectionRule:
      'report all; never filter or rescue the identity using a favorable hour, month, side, DST label, or subgroup',
    stopStatus: 'STOP_SIGNAL_INSTABILITY',
    passStatus: 'PERMIT_EXPLORATORY_UNTRUSTED_TRAINING_REPLAY',
  },
  phaseC: {
    allowedOnlyIf:
      'every Phase A and Phase B baseline and perturbation gate passes unchanged',
    evidenceLabel: 'EXPLORATORY_UNTRUSTED',
    windows: {
      design: {
        from: DATA_FROM,
        toExclusive: DESIGN_TO_EXCLUSIVE,
      },
      orderedValidation: {
        from: DESIGN_TO_EXCLUSIVE,
        toExclusive: PRE_HOLDOUT_TO_EXCLUSIVE,
      },
      maximumHoldBoundaryEmbargoBars: 16,
    },
    entry: 'next_exact_M15_open_after_acceptance',
    atrForReplayGeometry:
      'same causal ATR reference frozen by the accepted event',
    sameBarCollision: 'PESSIMISTIC_STOP_FIRST',
    candidates: REPLAY_CANDIDATES,
    costs: COST_SCENARIOS,
    controls: CONTROLS,
    controlReferenceExit: {
      stopAtr: 1,
      targetR: 1,
      maxHoldBars: 8,
    },
    brokerContractLimits: {
      currentStaticPipValueIsPromotionEvidence: false,
      commissionVerified: false,
      swapVerified: false,
      accountCurrencyTickValueVerified: false,
      resultUnit: 'R',
      requiredBeforePaperLive:
        'broker-native tick size/value, commission, swap/rollover, min-lot risk, margin, and timestamp lineage',
    },
    strongCandidateAcceptance: {
      minimumDesignTrades: 220,
      minimumValidationTrades: 100,
      minimumCombinedPreHoldoutTrades: 350,
      minimumCombinedBaselineProfitFactor: 1.5,
      minimumCombinedStressProfitFactor: 1.3,
      minimumDesignBaselineProfitFactor: 1.25,
      minimumValidationBaselineProfitFactor: 1.25,
      minimumDesignStressProfitFactor: 1.1,
      minimumValidationStressProfitFactor: 1.1,
      requirePositiveDesignBaselineNetR: true,
      requirePositiveValidationBaselineNetR: true,
      requirePositiveDesignStressNetR: true,
      requirePositiveValidationStressNetR: true,
      requiredPositiveValidationSubwindows: [
        '2025-Q3',
        '2025-Q4',
      ],
      maximumValidationBaselineDrawdownR: 10,
      maximumValidationStressDrawdownR: 12,
      minimumValidationTradesPerDirection: 30,
      requirePositiveValidationNetRPerDirection: true,
      requirePositiveNetRAfterRemovingTopFivePercent: true,
      maximumSingleMonthPositiveProfitShare: 0.35,
      minimumValidationProfitFactorAdvantageOverStrongestControl: 0.1,
      minimumValidationNetRAdvantageOverStrongestControl: 5,
      minimumAdjacentPositiveCandidates: 2,
    },
    finalist: {
      selectionCount: 1,
      ordering: [
        'validation_stress_profit_factor_desc',
        'validation_stress_net_r_desc',
        'validation_baseline_profit_factor_desc',
        'validation_baseline_drawdown_r_asc',
        'candidate_id_asc',
      ],
      noEligibleStatus: 'STOP_EXPLORATORY_NO_CANDIDATE',
      eligibleStatus:
        'FREEZE_SEPARATE_IDENTITY_SPECIFIC_2026_FINAL_REPLAY',
      mutationProhibition:
        'do not change formation, direction, gap reset, windows, perturbations, support gates, exits, costs, controls, acceptance, or ranking after Phase C results',
    },
    separate2026FinalReplayMinimums: {
      minimumHoldoutTrades: 100,
      minimumHoldoutBaselineProfitFactor: 1.25,
      minimumHoldoutStressProfitFactor: 1.1,
      requirePositive2026Q1AndQ2: true,
      requirePositiveHoldoutAfterRemovingTopFivePercent: true,
      maximumHoldoutDrawdownR: 10,
      minimumThreeWindowAggregateTrades: 500,
      minimumThreeWindowAggregateBaselineProfitFactor: 1.5,
      minimumThreeWindowAggregateStressProfitFactor: 1.3,
      meaning:
        'separate identity-specific holdout evidence only; never claim globally untouched data without an access audit',
    },
    outputRule:
      'output all eight candidates, both costs, every control, every acceptance check, and the full rejection ledger; never best-only',
  },
  outcomeGovernance: {
    phaseABDeniedFields: OUTCOME_FIELD_DENYLIST,
    phaseABCandidateValuesRead: false,
    phaseCAllowedBeforeABPass: false,
    sealed2026CandleRead: false,
  },
  laterTestRequirements: [
    'manifest-only contract mode cannot open chunk files',
    'manifest drift fails closed',
    'exact M15 adjacency and 64-bar gap reset',
    'no signal crosses a gap',
    'candidate timestamp existence without candidate values',
    'recursive outcome-field aliases fail closed',
    'all eight perturbations rebuild from raw rows',
    'all eight replay candidates and all controls are output',
    'pessimistic SL-first collision',
    'deterministic finalist ordering',
    'identity-sealed 2026 boundary',
    'write-once evidence output in a later implementation',
  ],
  permissions: {
    strategyLogicCreated: false,
    testCreatedInContractOnlyStep: false,
    reportCreatedInContractOnlyStep: false,
    registryOrDefaultsModified: false,
    wikiModifiedInContractOnlyStep: false,
    databaseOrRuntimeAccess: false,
    mt5BridgeOrTradingAccess: false,
    paperLivePermission: false,
    edgeClaim: false,
  },
});

const FROZEN_CONTRACT_SHA256 = sha256(
  Buffer.from(JSON.stringify(FROZEN_CONTRACT)),
);

function sumChunkCounts(manifest, keys) {
  return keys.reduce((sum, key) => {
    const count = Number(manifest?.chunks?.[key]?.count);
    return sum + (Number.isFinite(count) ? count : 0);
  }, 0);
}

function hasExactKeys(manifest, keys) {
  return keys.every((key) => (
    manifest
    && manifest.chunks
    && Object.prototype.hasOwnProperty.call(manifest.chunks, key)
  ));
}

function inspectManifestOnly(manifestPath = MANIFEST_PATH) {
  const manifestBytes = fs.readFileSync(manifestPath);
  const manifestSha256 = sha256(manifestBytes);
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  const chunkKeys = Object.keys(manifest.chunks || {});
  const totalChunkRows = sumChunkCounts(manifest, chunkKeys);
  const preHoldoutRows = sumChunkCounts(
    manifest,
    PRE_HOLDOUT_MONTH_KEYS,
  );
  const designRows = sumChunkCounts(manifest, DESIGN_MONTH_KEYS);
  const validationRows = sumChunkCounts(
    manifest,
    VALIDATION_MONTH_KEYS,
  );
  const identitySealed2026H1RowsMetadataOnly = sumChunkCounts(
    manifest,
    SEALED_2026_H1_MONTH_KEYS,
  );

  const checks = {
    manifestShaMatches:
      manifestSha256 === EXPECTED_MANIFEST_SHA256,
    schemaVersionMatches: manifest.schemaVersion === 1,
    symbolMatches: manifest.symbol === 'USDCHF',
    timeframeMatches: manifest.timeframe === '15m',
    chunkCountMatches: chunkKeys.length === 25,
    totalChunkRowsMatch: totalChunkRows === 49973,
    failedRangesEmpty:
      Array.isArray(manifest.failedRanges)
      && manifest.failedRanges.length === 0,
    firstChunkKeyMatches: chunkKeys[0] === '2024-07',
    lastChunkKeyMatches:
      chunkKeys[chunkKeys.length - 1] === '2026-07',
    preHoldoutKeysPresent:
      hasExactKeys(manifest, PRE_HOLDOUT_MONTH_KEYS),
    preHoldoutRowsMatch: preHoldoutRows === 35275,
    designRowsMatch: designRows === 22699,
    validationRowsMatch: validationRows === 12576,
    sealed2026H1MetadataRowsMatch:
      identitySealed2026H1RowsMetadataOnly === 12287,
  };
  const feasible = Object.values(checks).every(Boolean);

  return {
    status: feasible
      ? 'MANIFEST_ONLY_CAPACITY_FEASIBLE_NOT_DATA_CONTRACT'
      : 'STOP_MANIFEST_DRIFT',
    researchId: RESEARCH_ID,
    manifestPath,
    manifestSha256,
    manifestOnly: true,
    candleChunksOpened: false,
    candlesRead: false,
    signalsComputed: false,
    outcomesRead: false,
    reportWritten: false,
    checks,
    metadata: {
      chunkCount: chunkKeys.length,
      totalChunkRows,
      preHoldoutRows,
      designRows,
      validationRows,
      identitySealed2026H1RowsMetadataOnly,
      optimisticPreHoldoutCooldownCapacity:
        Math.floor(preHoldoutRows / 32),
    },
    interpretation:
      'metadata capacity can support the frozen A/B minimums in principle; candle continuity, post-gap usable rows, spread coverage, event support, and edge remain untested',
  };
}

const USDCHF_POINT_SIZE = 0.00001;
const EXACT_M15_MS = 15 * 60 * 1000;
const TWENTY_EIGHT_DAYS_MS = 28 * 24 * 60 * 60 * 1000;
const DEFAULT_PHASE_AB_REPORT_PATH = path.resolve(
  __dirname,
  '..',
  'reports',
  'usdchf-m15-accepted-range-break-continuation-exploratory-20260730-phase-a-b.json',
);

const BASE_SIGNAL_PARAMETERS = deepFreeze({
  rangeBars: BASELINE_SIGNAL.rangeBars,
  atrPeriod: BASELINE_SIGNAL.atr.period,
  warmupBarsAfterGap: BASELINE_SIGNAL.warmupBarsAfterEveryGap,
  minimumRangeWidthAtr: BASELINE_SIGNAL.priorRange.minimumWidthAtr,
  maximumRangeWidthAtr: BASELINE_SIGNAL.priorRange.maximumWidthAtr,
  breakoutBufferAtr: BASELINE_SIGNAL.breakout.longCloseBufferAtr,
  minimumBodyAtr: BASELINE_SIGNAL.breakout.minimumBodyAtr,
  minimumTrueRangeAtr: BASELINE_SIGNAL.breakout.minimumTrueRangeAtr,
  maximumTrueRangeAtr: BASELINE_SIGNAL.breakout.maximumTrueRangeAtr,
  longMinimumCloseLocation:
    BASELINE_SIGNAL.breakout.longMinimumCloseLocation,
  shortMaximumCloseLocation:
    BASELINE_SIGNAL.breakout.shortMaximumCloseLocation,
  maximumSpreadAtr: BASELINE_SIGNAL.breakout.maximumSpreadAtr,
  acceptanceCloseBufferAtr:
    BASELINE_SIGNAL.acceptance.longCloseBufferAtr,
  maximumAcceptanceReentryAtr:
    BASELINE_SIGNAL.acceptance.maximumIntrabarReentryAtr,
  maximumAcceptanceExtensionAtr:
    BASELINE_SIGNAL.acceptance.maximumCloseExtensionAtr,
  cooldownBarsAfterAcceptance:
    BASELINE_SIGNAL.independence.cooldownExactBarsAfterAcceptance,
});

const AUDIT_DISTRIBUTION_BINS = deepFreeze({
  barsSinceReset: [
    { id: '64_95', minimumInclusive: 64, maximumExclusive: 96 },
    { id: '96_159', minimumInclusive: 96, maximumExclusive: 160 },
    { id: '160_319', minimumInclusive: 160, maximumExclusive: 320 },
    {
      id: '320_PLUS',
      minimumInclusive: 320,
      maximumExclusive: Number.POSITIVE_INFINITY,
    },
  ],
  rangeWidthAtr: [
    { id: '2_3', minimumInclusive: 2, maximumExclusive: 3 },
    { id: '3_4', minimumInclusive: 3, maximumExclusive: 4 },
    { id: '4_5', minimumInclusive: 4, maximumExclusive: 5 },
    {
      id: '5_6_INCLUSIVE',
      minimumInclusive: 5,
      maximumInclusive: 6,
    },
  ],
  spreadAtr: [
    { id: '0_0_05', minimumInclusive: 0, maximumExclusive: 0.05 },
    {
      id: '0_05_0_10',
      minimumInclusive: 0.05,
      maximumExclusive: 0.1,
    },
    {
      id: '0_10_0_15',
      minimumInclusive: 0.1,
      maximumExclusive: 0.15,
    },
    {
      id: '0_15_0_20_INCLUSIVE',
      minimumInclusive: 0.15,
      maximumInclusive: 0.2,
    },
  ],
});

function round(value, digits = 6) {
  const numeric = Number(value);
  return Number.isFinite(numeric)
    ? Number(numeric.toFixed(digits))
    : null;
}

function toEpoch(value) {
  const epoch = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isFinite(epoch) ? epoch : null;
}

function normalizeFieldName(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

const BANNED_OUTCOME_EXACT = new Set(
  OUTCOME_FIELD_DENYLIST.map(normalizeFieldName),
);
const BANNED_OUTCOME_PARTS = Object.freeze([
  'profit',
  'pnl',
  'return',
  'mfe',
  'mae',
  'entryprice',
  'exitprice',
  'targethit',
  'stophit',
]);

function isForbiddenOutcomeField(field) {
  const normalized = normalizeFieldName(field);
  if (!normalized) return false;
  if (BANNED_OUTCOME_EXACT.has(normalized)) return true;
  return BANNED_OUTCOME_PARTS.some((part) => normalized.includes(part));
}

function assertNoOutcomeFields(value, location = 'root') {
  if (Array.isArray(value)) {
    value.forEach((item, index) => {
      assertNoOutcomeFields(item, `${location}[${index}]`);
    });
    return true;
  }
  if (!value || typeof value !== 'object') return true;
  for (const [key, child] of Object.entries(value)) {
    if (isForbiddenOutcomeField(key)) {
      const error = new Error(
        `Forbidden outcome field at ${location}.${key}`,
      );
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
    volume:
      candle.volume == null ? null : Number(candle.volume),
    tickVolume:
      candle.tickVolume == null ? null : Number(candle.tickVolume),
    spread:
      candle.spread == null ? null : Number(candle.spread),
    spreadPrice:
      candle.spreadPrice == null ? null : Number(candle.spreadPrice),
  };
}

function resolveSpreadPrice(candle = {}) {
  if (candle.spreadPrice != null) {
    const explicit = Number(candle.spreadPrice);
    if (Number.isFinite(explicit) && explicit > 0) return explicit;
  }
  if (candle.spread != null) {
    const points = Number(candle.spread);
    if (Number.isFinite(points) && points > 0) {
      return points * USDCHF_POINT_SIZE;
    }
  }
  return null;
}

function assertRowsInsidePreHoldout(rows) {
  const fromEpoch = toEpoch(DATA_FROM);
  const toEpochExclusive = toEpoch(PRE_HOLDOUT_TO_EXCLUSIVE);
  for (const row of rows) {
    const epoch = toEpoch(row.time);
    if (!Number.isFinite(epoch)
      || epoch < fromEpoch
      || epoch >= toEpochExclusive) {
      const error = new Error(
        `Candle ${row.time} violates the frozen pre-holdout boundary`,
      );
      error.code = 'SEALED_BOUNDARY_VIOLATION';
      throw error;
    }
  }
  return true;
}

function assertChunkMetadataBeforeSealed(monthKey, metadata = {}) {
  const fromEpoch = toEpoch(metadata.from);
  const toEpochInclusive = toEpoch(metadata.to);
  const frozenFromEpoch = toEpoch(DATA_FROM);
  const sealedEpoch = toEpoch(IDENTITY_SEALED_FROM);
  if (!PRE_HOLDOUT_MONTH_KEYS.includes(monthKey)
    || !Number.isFinite(fromEpoch)
    || !Number.isFinite(toEpochInclusive)
    || fromEpoch < frozenFromEpoch
    || fromEpoch >= sealedEpoch
    || toEpochInclusive >= sealedEpoch) {
    const error = new Error(
      `Chunk ${monthKey} is outside the frozen Phase A/B boundary`,
    );
    error.code = 'SEALED_BOUNDARY_VIOLATION';
    throw error;
  }
  return true;
}

function resolveSafeChunkPath(manifestPath, chunkMetadata = {}) {
  const cacheDirectory = path.dirname(path.resolve(manifestPath));
  const file = String(chunkMetadata.file || '');
  if (!file || path.basename(file) !== file || !file.endsWith('.json.gz')) {
    const error = new Error(`Unsafe historical chunk filename: ${file}`);
    error.code = 'UNSAFE_CHUNK_PATH';
    throw error;
  }
  const resolved = path.resolve(cacheDirectory, file);
  const directoryPrefix = `${cacheDirectory}${path.sep}`;
  if (!resolved.startsWith(directoryPrefix)) {
    const error = new Error(`Chunk path escapes cache directory: ${file}`);
    error.code = 'UNSAFE_CHUNK_PATH';
    throw error;
  }
  return resolved;
}

function loadPhaseABCache(options = {}) {
  const manifestPath = path.resolve(options.manifestPath || MANIFEST_PATH);
  const expectedManifestSha256 =
    options.expectedManifestSha256 || EXPECTED_MANIFEST_SHA256;
  const readFileSync = options.readFileSync || fs.readFileSync;
  const manifestBytes = readFileSync(manifestPath);
  const manifestSha256 = sha256(manifestBytes);
  if (manifestSha256 !== expectedManifestSha256) {
    const error = new Error(
      `Manifest hash drift: expected ${expectedManifestSha256}, got ${manifestSha256}`,
    );
    error.code = 'MANIFEST_HASH_DRIFT';
    throw error;
  }

  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  if (manifest.schemaVersion !== 1
    || manifest.symbol !== 'USDCHF'
    || manifest.timeframe !== '15m'
    || !Array.isArray(manifest.failedRanges)
    || manifest.failedRanges.length !== 0) {
    const error = new Error('Manifest identity or failed-range contract mismatch');
    error.code = 'MANIFEST_CONTRACT_MISMATCH';
    throw error;
  }

  const rows = [];
  const chunkHashes = [];
  const openedChunkPaths = [];
  for (const monthKey of PRE_HOLDOUT_MONTH_KEYS) {
    const metadata = manifest?.chunks?.[monthKey];
    if (!metadata) {
      const error = new Error(`Missing frozen chunk ${monthKey}`);
      error.code = 'MISSING_FROZEN_CHUNK';
      throw error;
    }
    assertChunkMetadataBeforeSealed(monthKey, metadata);
    const chunkPath = resolveSafeChunkPath(manifestPath, metadata);
    if (chunkPath.includes(`${path.sep}2026-`)) {
      const error = new Error(`Attempted sealed chunk access: ${chunkPath}`);
      error.code = 'SEALED_BOUNDARY_VIOLATION';
      throw error;
    }
    const compressed = readFileSync(chunkPath);
    const rawRows = JSON.parse(zlib.gunzipSync(compressed).toString('utf8'));
    if (!Array.isArray(rawRows)
      || rawRows.length !== Number(metadata.count)) {
      const error = new Error(`Chunk count mismatch for ${monthKey}`);
      error.code = 'CHUNK_COUNT_MISMATCH';
      throw error;
    }
    assertNoOutcomeFields(rawRows, `chunk.${monthKey}`);
    const projected = rawRows.map(projectInputCandle);
    assertRowsInsidePreHoldout(projected);
    rows.push(...projected);
    openedChunkPaths.push(chunkPath);
    chunkHashes.push({
      monthKey,
      file: metadata.file,
      count: rawRows.length,
      compressedSha256: sha256(compressed),
    });
  }

  if (rows.length !== 35275) {
    const error = new Error(
      `Frozen pre-holdout row count mismatch: ${rows.length}`,
    );
    error.code = 'PRE_HOLDOUT_ROW_COUNT_MISMATCH';
    throw error;
  }

  return {
    rows,
    manifest,
    manifestPath,
    manifestSha256,
    selectedMonthKeys: [...PRE_HOLDOUT_MONTH_KEYS],
    selectedManifestRows: sumChunkCounts(
      manifest,
      PRE_HOLDOUT_MONTH_KEYS,
    ),
    chunkHashes,
    combinedChunkIdentitySha256: sha256(
      Buffer.from(JSON.stringify(chunkHashes)),
    ),
    seriesSha256: sha256(Buffer.from(JSON.stringify(rows))),
    openedChunkPaths,
    sealedBoundaryRead: false,
    sealedChunkKeysOpened: [],
    outcomesRead: false,
  };
}

function rowGeometryValid(row = {}) {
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

function buildGapResetStructure(rows) {
  const epochs = Array(rows.length).fill(null);
  const segmentIds = Array(rows.length).fill(null);
  const barsSinceReset = Array(rows.length).fill(0);
  const gapBefore = Array(rows.length).fill(false);
  let segmentId = 0;
  let gapCount = 0;
  for (let index = 0; index < rows.length; index += 1) {
    const epoch = toEpoch(rows[index]?.time);
    epochs[index] = epoch;
    if (index === 0) {
      segmentIds[index] = segmentId;
      continue;
    }
    const previousEpoch = epochs[index - 1];
    const exact = Number.isFinite(epoch)
      && Number.isFinite(previousEpoch)
      && epoch - previousEpoch === EXACT_M15_MS;
    if (!exact) {
      segmentId += 1;
      gapCount += 1;
      gapBefore[index] = true;
      barsSinceReset[index] = 0;
    } else {
      barsSinceReset[index] = barsSinceReset[index - 1] + 1;
    }
    segmentIds[index] = segmentId;
  }
  return {
    epochs,
    segmentIds,
    barsSinceReset,
    gapBefore,
    gapCount,
    segmentCount: rows.length ? segmentId + 1 : 0,
  };
}

function exactWindow(structure, startIndex, endIndexInclusive) {
  if (!structure
    || startIndex < 0
    || endIndexInclusive < startIndex
    || endIndexInclusive >= structure.epochs.length) {
    return false;
  }
  const firstSegment = structure.segmentIds[startIndex];
  const lastSegment = structure.segmentIds[endIndexInclusive];
  if (firstSegment == null || firstSegment !== lastSegment) return false;
  for (let index = startIndex; index <= endIndexInclusive; index += 1) {
    if (!Number.isFinite(structure.epochs[index])) return false;
  }
  return true;
}

function trueRangeAt(rows, structure, index) {
  const row = rows[index];
  if (!row || !rowGeometryValid(row)) return null;
  const high = Number(row.high);
  const low = Number(row.low);
  if (index === 0
    || structure.segmentIds[index] !== structure.segmentIds[index - 1]) {
    return high - low;
  }
  const previousClose = Number(rows[index - 1]?.close);
  if (!Number.isFinite(previousClose)) return null;
  return Math.max(
    high - low,
    Math.abs(high - previousClose),
    Math.abs(low - previousClose),
  );
}

function buildCausalAtrReferences(
  rows,
  structure = buildGapResetStructure(rows),
  period = BASE_SIGNAL_PARAMETERS.atrPeriod,
) {
  const atrClosed = Array(rows.length).fill(null);
  const atrBefore = Array(rows.length).fill(null);
  let seedRanges = [];
  let currentAtr = null;
  let activeSegment = null;

  for (let index = 0; index < rows.length; index += 1) {
    const segmentId = structure.segmentIds[index];
    if (segmentId !== activeSegment) {
      activeSegment = segmentId;
      seedRanges = [];
      currentAtr = null;
    } else if (index > 0) {
      atrBefore[index] = atrClosed[index - 1];
    }

    const range = trueRangeAt(rows, structure, index);
    if (!Number.isFinite(range) || range <= 0) continue;
    if (currentAtr == null) {
      seedRanges.push(range);
      if (seedRanges.length === period) {
        currentAtr =
          seedRanges.reduce((sum, value) => sum + value, 0) / period;
      }
    } else {
      currentAtr = (
        currentAtr * (period - 1) + range
      ) / period;
    }
    if (currentAtr != null) atrClosed[index] = currentAtr;
  }
  return { atrClosed, atrBefore };
}

function auditPhaseARows(rows, inputIdentity = {}) {
  const structure = buildGapResetStructure(rows);
  const indicators = buildCausalAtrReferences(rows, structure);
  const seen = new Set();
  const months = new Set();
  let invalidTimeCount = 0;
  let duplicateCount = 0;
  let outOfOrderCount = 0;
  let offGridCount = 0;
  let invalidGeometryCount = 0;
  let positiveSpreadCount = 0;
  let postResetUsableRows = 0;
  let previousEpoch = null;

  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    const epoch = structure.epochs[index];
    const timeValid = Number.isFinite(epoch);
    if (!timeValid) invalidTimeCount += 1;
    if (timeValid && epoch % EXACT_M15_MS !== 0) offGridCount += 1;
    if (timeValid) {
      if (seen.has(epoch)) duplicateCount += 1;
      seen.add(epoch);
      if (previousEpoch != null && epoch <= previousEpoch) {
        outOfOrderCount += 1;
      }
      previousEpoch = epoch;
      months.add(String(row.time).slice(0, 7));
    }
    const geometryValid = rowGeometryValid(row);
    if (!geometryValid) invalidGeometryCount += 1;
    const spreadValid = Number.isFinite(resolveSpreadPrice(row));
    if (spreadValid) positiveSpreadCount += 1;
    if (timeValid
      && geometryValid
      && spreadValid
      && structure.barsSinceReset[index]
        >= BASE_SIGNAL_PARAMETERS.warmupBarsAfterGap
      && Number.isFinite(indicators.atrBefore[index])) {
      postResetUsableRows += 1;
    }
  }

  return {
    rawRowCount: rows.length,
    selectedManifestRows: Number(inputIdentity.selectedManifestRows),
    parsedRowsEqualManifestRows:
      rows.length === Number(inputIdentity.selectedManifestRows),
    distinctCacheLabelMonths: months.size,
    invalidTimeCount,
    duplicateCount,
    outOfOrderCount,
    offGridCount,
    invalidGeometryCount,
    positiveSpreadCount,
    positiveSpreadCoverage: rows.length
      ? round(positiveSpreadCount / rows.length)
      : 0,
    postResetUsableRows,
    gapCount: structure.gapCount,
    segmentCount: structure.segmentCount,
    manifestSha256: inputIdentity.manifestSha256 || null,
    selectedMonthKeys: inputIdentity.selectedMonthKeys || [],
    failedRangeCount:
      Array.isArray(inputIdentity.manifest?.failedRanges)
        ? inputIdentity.manifest.failedRanges.length
        : null,
    sealedBoundaryRead: inputIdentity.sealedBoundaryRead === true,
  };
}

function evaluatePhaseA(audit) {
  const expected = FROZEN_CONTRACT.phaseA.requiredChecks;
  const checks = {
    manifestShaMatches:
      audit.manifestSha256 === EXPECTED_MANIFEST_SHA256,
    selectedManifestRowsEqual:
      audit.selectedManifestRows === expected.selectedManifestRowsEqual,
    parsedRowsEqualManifestRows:
      audit.parsedRowsEqualManifestRows
      === expected.parsedRowsEqualManifestRows,
    selectedMonthKeysExact:
      JSON.stringify(audit.selectedMonthKeys)
      === JSON.stringify(expected.selectedMonthKeysExact),
    failedRangesEqual:
      audit.failedRangeCount === expected.failedRangesEqual,
    invalidOhlcEqual:
      audit.invalidGeometryCount === expected.invalidOhlcEqual,
    duplicateTimestampsEqual:
      audit.duplicateCount === expected.duplicateTimestampsEqual,
    outOfOrderTimestampsEqual:
      audit.outOfOrderCount === expected.outOfOrderTimestampsEqual,
    offGridTimestampsEqual:
      audit.offGridCount === expected.offGridTimestampsEqual,
    minimumFinitePositiveSpreadCoverage:
      audit.positiveSpreadCoverage
      >= expected.minimumFinitePositiveSpreadCoverage,
    minimumPostResetUsableRows:
      audit.postResetUsableRows >= expected.minimumPostResetUsableRows,
    minimumObservedCacheLabelMonths:
      audit.distinctCacheLabelMonths
      >= expected.minimumObservedCacheLabelMonths,
    sealedBoundaryRead:
      audit.sealedBoundaryRead === expected.sealedBoundaryRead,
  };
  const blockers = Object.entries(checks)
    .filter(([, passed]) => !passed)
    .map(([key]) => key);
  const result = {
    status: blockers.length
      ? FROZEN_CONTRACT.phaseA.stopStatus
      : FROZEN_CONTRACT.phaseA.passStatus,
    checks,
    blockers,
    audit,
    outcomesRead: false,
  };
  assertNoOutcomeFields(result, 'phaseA');
  return result;
}

function parametersForPerturbation(perturbation) {
  const parameters = { ...BASE_SIGNAL_PARAMETERS };
  const change = perturbation?.change || {};
  if (change.rangeBars != null) {
    parameters.rangeBars = Number(change.rangeBars);
  }
  if (change.breakout?.longCloseBufferAtr != null) {
    parameters.breakoutBufferAtr =
      Number(change.breakout.longCloseBufferAtr);
  }
  if (change.breakout?.minimumBodyAtr != null) {
    parameters.minimumBodyAtr =
      Number(change.breakout.minimumBodyAtr);
  }
  if (change.acceptance?.longCloseBufferAtr != null) {
    parameters.acceptanceCloseBufferAtr =
      Number(change.acceptance.longCloseBufferAtr);
  }
  return deepFreeze(parameters);
}

function candidateTimestampOnly(candidateRow = {}) {
  return String(candidateRow.time || '');
}

function buildAcceptedBreakCandidate({
  rows,
  structure,
  atrBefore,
  breakoutIndex,
  parameters = BASE_SIGNAL_PARAMETERS,
}) {
  const acceptanceIndex = breakoutIndex + 1;
  const candidateIndex = breakoutIndex + 2;
  const diagnostics = {
    acceptedConfirmation: false,
    costExecutable: false,
  };
  const reject = (reason) => ({
    status: 'reject',
    reason,
    diagnostics: { ...diagnostics },
  });
  if (acceptanceIndex >= rows.length) {
    return reject('acceptance_timestamp_missing');
  }
  if (structure.barsSinceReset[breakoutIndex]
    < parameters.warmupBarsAfterGap) {
    return reject('post_gap_warmup');
  }
  const rangeStart = breakoutIndex - parameters.rangeBars;
  if (!exactWindow(structure, rangeStart, acceptanceIndex)) {
    return reject('gap_reset_or_non_exact_formation');
  }

  const atrReference = Number(atrBefore[breakoutIndex]);
  if (!Number.isFinite(atrReference) || atrReference <= 0) {
    return reject('atr_unavailable');
  }
  const priorRows = rows.slice(rangeStart, breakoutIndex);
  const rangeHigh = Math.max(...priorRows.map((row) => Number(row.high)));
  const rangeLow = Math.min(...priorRows.map((row) => Number(row.low)));
  const rangeWidth = rangeHigh - rangeLow;
  const rangeWidthAtr = rangeWidth / atrReference;
  if (!Number.isFinite(rangeWidthAtr)
    || rangeWidthAtr < parameters.minimumRangeWidthAtr
    || rangeWidthAtr > parameters.maximumRangeWidthAtr) {
    return reject('bounded_prior_range');
  }

  const breakout = rows[breakoutIndex];
  if (!rowGeometryValid(breakout)) return reject('breakout_geometry');
  const close = Number(breakout.close);
  const longBreak =
    close >= rangeHigh + parameters.breakoutBufferAtr * atrReference;
  const shortBreak =
    close <= rangeLow - parameters.breakoutBufferAtr * atrReference;
  if (longBreak === shortBreak) return reject('raw_close_break');
  const direction = longBreak ? 'LONG' : 'SHORT';
  const bodyAtr =
    Math.abs(Number(breakout.close) - Number(breakout.open))
    / atrReference;
  const trueRange = trueRangeAt(rows, structure, breakoutIndex);
  const trueRangeAtr = trueRange / atrReference;
  const candleRange = Number(breakout.high) - Number(breakout.low);
  const closeLocation = candleRange > 0
    ? (Number(breakout.close) - Number(breakout.low)) / candleRange
    : null;
  const closeLocationPass = direction === 'LONG'
    ? closeLocation >= parameters.longMinimumCloseLocation
    : closeLocation <= parameters.shortMaximumCloseLocation;
  if (!Number.isFinite(bodyAtr)
    || bodyAtr < parameters.minimumBodyAtr
    || !Number.isFinite(trueRangeAtr)
    || trueRangeAtr < parameters.minimumTrueRangeAtr
    || trueRangeAtr > parameters.maximumTrueRangeAtr
    || !closeLocationPass) {
    return reject('body_range_and_close_location');
  }

  const acceptance = rows[acceptanceIndex];
  if (!rowGeometryValid(acceptance)) {
    return reject('acceptance_geometry');
  }
  const acceptancePass = direction === 'LONG'
    ? Number(acceptance.close)
        >= rangeHigh
          + parameters.acceptanceCloseBufferAtr * atrReference
      && Number(acceptance.low)
        >= rangeHigh
          - parameters.maximumAcceptanceReentryAtr * atrReference
      && Number(acceptance.close) - rangeHigh
        <= parameters.maximumAcceptanceExtensionAtr * atrReference
    : Number(acceptance.close)
        <= rangeLow
          - parameters.acceptanceCloseBufferAtr * atrReference
      && Number(acceptance.high)
        <= rangeLow
          + parameters.maximumAcceptanceReentryAtr * atrReference
      && rangeLow - Number(acceptance.close)
        <= parameters.maximumAcceptanceExtensionAtr * atrReference;
  if (!acceptancePass) return reject('acceptance_not_confirmed');
  diagnostics.acceptedConfirmation = true;

  const breakoutSpread = resolveSpreadPrice(breakout);
  const acceptanceSpread = resolveSpreadPrice(acceptance);
  const breakoutSpreadAtr = breakoutSpread / atrReference;
  const acceptanceSpreadAtr = acceptanceSpread / atrReference;
  if (!Number.isFinite(breakoutSpreadAtr)
    || !Number.isFinite(acceptanceSpreadAtr)
    || breakoutSpreadAtr > parameters.maximumSpreadAtr
    || acceptanceSpreadAtr > parameters.maximumSpreadAtr) {
    return reject('spread_not_cost_executable');
  }
  diagnostics.costExecutable = true;

  if (candidateIndex >= rows.length) {
    return reject('candidate_timestamp_missing');
  }
  const acceptanceEpoch = structure.epochs[acceptanceIndex];
  const candidateEpochFromStructure = structure.epochs[candidateIndex];
  const candidateExact = Number.isFinite(acceptanceEpoch)
    && Number.isFinite(candidateEpochFromStructure)
    && candidateEpochFromStructure - acceptanceEpoch === EXACT_M15_MS
    && structure.segmentIds[candidateIndex]
      === structure.segmentIds[acceptanceIndex];
  if (!candidateExact) {
    return reject('candidate_timestamp_not_exact');
  }
  const candidateTime = candidateTimestampOnly(rows[candidateIndex]);
  const candidateEpoch = toEpoch(candidateTime);
  if (!Number.isFinite(candidateEpoch)) {
    return reject('candidate_timestamp_missing');
  }
  const event = {
    id: `${candidateTime}|${direction}`,
    breakoutTime: String(breakout.time),
    acceptanceTime: String(acceptance.time),
    candidateTime,
    candidateAccess: 'TIMESTAMP_ONLY',
    direction,
    breakoutIndex,
    acceptanceIndex,
    candidateIndex,
    segmentId: structure.segmentIds[breakoutIndex],
    barsSinceReset: structure.barsSinceReset[breakoutIndex],
    cacheLabelMonth: candidateTime.slice(0, 7),
    ordinal28DayBlock: Math.floor(
      (candidateEpoch - toEpoch(DATA_FROM)) / TWENTY_EIGHT_DAYS_MS,
    ),
    evaluationWindow:
      candidateEpoch < toEpoch(DESIGN_TO_EXCLUSIVE)
        ? 'DESIGN'
        : 'ORDERED_VALIDATION',
    atrReference: round(atrReference, 8),
    rangeWidthAtr: round(rangeWidthAtr),
    breakoutBodyAtr: round(bodyAtr),
    breakoutTrueRangeAtr: round(trueRangeAtr),
    breakoutCloseLocation: round(closeLocation),
    breakoutSpreadAtr: round(breakoutSpreadAtr),
    acceptanceSpreadAtr: round(acceptanceSpreadAtr),
    maximumSignalSpreadAtr: round(
      Math.max(breakoutSpreadAtr, acceptanceSpreadAtr),
    ),
  };
  assertNoOutcomeFields(event, 'phaseB.event');
  return {
    status: 'candidate',
    event,
    diagnostics: { ...diagnostics },
  };
}

function cooldownAllows(
  lastAcceptanceIndex,
  currentAcceptanceIndex,
  cooldownBars = BASE_SIGNAL_PARAMETERS.cooldownBarsAfterAcceptance,
  lastSegmentId = null,
  currentSegmentId = null,
) {
  if (lastSegmentId != null
    && currentSegmentId != null
    && lastSegmentId !== currentSegmentId) {
    return true;
  }
  return lastAcceptanceIndex == null
    || currentAcceptanceIndex - lastAcceptanceIndex >= cooldownBars;
}

function increment(counter, key) {
  counter[key] = (counter[key] || 0) + 1;
}

function deterministicBucket(value, bins, fallback = 'OUT_OF_CONTRACT') {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return 'UNAVAILABLE';
  const match = bins.find((bin) => {
    const minimumPass = numeric >= bin.minimumInclusive;
    const maximumPass = bin.maximumExclusive != null
      ? numeric < bin.maximumExclusive
      : numeric <= bin.maximumInclusive;
    return minimumPass && maximumPass;
  });
  return match?.id || fallback;
}

function cacheLabelHour(time) {
  const match = String(time || '').match(/T(\d{2}):/);
  return match ? match[1] : 'UNAVAILABLE';
}

function barsSinceResetBucket(value) {
  return deterministicBucket(
    value,
    AUDIT_DISTRIBUTION_BINS.barsSinceReset,
    'BELOW_FROZEN_WARMUP',
  );
}

function rangeWidthAtrBucket(value) {
  return deterministicBucket(
    value,
    AUDIT_DISTRIBUTION_BINS.rangeWidthAtr,
  );
}

function spreadAtrBucket(value) {
  return deterministicBucket(
    value,
    AUDIT_DISTRIBUTION_BINS.spreadAtr,
  );
}

function summarizeEvents(events, diagnostics = {}) {
  const directionCounts = { LONG: 0, SHORT: 0 };
  const monthCounts = {};
  const blockCounts = {};
  const cacheLabelHourCounts = {};
  const barsSinceResetBucketCounts = {};
  const rangeWidthAtrBucketCounts = {};
  const spreadAtrBucketCounts = {};
  let designEvents = 0;
  let validationEvents = 0;
  for (const event of events) {
    increment(directionCounts, event.direction);
    increment(monthCounts, event.cacheLabelMonth);
    increment(blockCounts, String(event.ordinal28DayBlock));
    increment(cacheLabelHourCounts, cacheLabelHour(event.candidateTime));
    increment(
      barsSinceResetBucketCounts,
      barsSinceResetBucket(event.barsSinceReset),
    );
    increment(
      rangeWidthAtrBucketCounts,
      rangeWidthAtrBucket(event.rangeWidthAtr),
    );
    increment(
      spreadAtrBucketCounts,
      spreadAtrBucket(event.maximumSignalSpreadAtr),
    );
    if (event.evaluationWindow === 'DESIGN') designEvents += 1;
    else if (event.evaluationWindow === 'ORDERED_VALIDATION') {
      validationEvents += 1;
    }
  }
  const monthShares = Object.values(monthCounts)
    .map((count) => count / Math.max(1, events.length))
    .sort((left, right) => right - left);
  return {
    eventCount: events.length,
    designEvents,
    validationEvents,
    directionCounts,
    monthCounts,
    ordinal28DayBlockCounts: blockCounts,
    cacheLabelHourCounts,
    barsSinceResetBucketCounts,
    rangeWidthAtrBucketCounts,
    spreadAtrBucketCounts,
    cacheLabelMonths: Object.keys(monthCounts).length,
    maximumSingleMonthShare: round(monthShares[0] || 0),
    maximumTopThreeMonthShare: round(
      monthShares.slice(0, 3).reduce((sum, value) => sum + value, 0),
    ),
    acceptedConfirmationCount:
      Number(diagnostics.acceptedConfirmationCount) || 0,
    costExecutableCount:
      Number(diagnostics.costExecutableCount) || 0,
    costExecutableToAcceptedRatio:
      diagnostics.acceptedConfirmationCount
        ? round(
          diagnostics.costExecutableCount
            / diagnostics.acceptedConfirmationCount,
        )
        : 0,
    rawExactCandidateCount:
      Number(diagnostics.rawCandidatesBeforeCooldown) || 0,
    exactBreakoutAcceptanceCandidateRate:
      diagnostics.costExecutableCount
        ? round(
          (Number(diagnostics.rawCandidatesBeforeCooldown) || 0)
            / diagnostics.costExecutableCount,
        )
        : 0,
  };
}

function buildSignalFunnel(
  rows,
  parameters = BASE_SIGNAL_PARAMETERS,
) {
  const structure = buildGapResetStructure(rows);
  const indicators = buildCausalAtrReferences(
    rows,
    structure,
    parameters.atrPeriod,
  );
  const events = [];
  const rejectionCounts = {};
  let acceptedConfirmationCount = 0;
  let costExecutableCount = 0;
  let rawCandidatesBeforeCooldown = 0;
  let lastAcceptanceIndex = null;
  let lastAcceptanceSegmentId = null;

  for (let breakoutIndex = 0;
    breakoutIndex + 1 < rows.length;
    breakoutIndex += 1) {
    const built = buildAcceptedBreakCandidate({
      rows,
      structure,
      atrBefore: indicators.atrBefore,
      breakoutIndex,
      parameters,
    });
    if (built.diagnostics.acceptedConfirmation) {
      acceptedConfirmationCount += 1;
    }
    if (built.diagnostics.costExecutable) costExecutableCount += 1;
    if (built.status !== 'candidate') {
      increment(rejectionCounts, built.reason);
      continue;
    }
    rawCandidatesBeforeCooldown += 1;
    if (!cooldownAllows(
      lastAcceptanceIndex,
      built.event.acceptanceIndex,
      parameters.cooldownBarsAfterAcceptance,
      lastAcceptanceSegmentId,
      built.event.segmentId,
    )) {
      increment(rejectionCounts, 'cooldown');
      continue;
    }
    events.push(built.event);
    lastAcceptanceIndex = built.event.acceptanceIndex;
    lastAcceptanceSegmentId = built.event.segmentId;
  }

  const result = {
    parameters,
    gapReset: {
      gapCount: structure.gapCount,
      segmentCount: structure.segmentCount,
      warmupBars: parameters.warmupBarsAfterGap,
    },
    rawCandidatesBeforeCooldown,
    rejectionCounts,
    ...summarizeEvents(events, {
      acceptedConfirmationCount,
      costExecutableCount,
      rawCandidatesBeforeCooldown,
    }),
    events,
  };
  assertNoOutcomeFields(result, 'phaseB.funnel');
  return result;
}

function compareEventSets(baselineEvents, rebuiltEvents) {
  const baseline = new Set(baselineEvents.map((event) => event.id));
  const rebuilt = new Set(rebuiltEvents.map((event) => event.id));
  let intersection = 0;
  for (const id of baseline) {
    if (rebuilt.has(id)) intersection += 1;
  }
  const union = new Set([...baseline, ...rebuilt]).size;
  return {
    baselineCount: baseline.size,
    rebuiltCount: rebuilt.size,
    sharedCount: intersection,
    countRatio: baseline.size
      ? round(rebuilt.size / baseline.size)
      : null,
    timestampDirectionJaccard: union
      ? round(intersection / union)
      : 0,
  };
}

function evaluatePhaseBGate({ baseline, perturbationRows }) {
  const baselineGates = FROZEN_CONTRACT.phaseB.baselineGates;
  const perturbationGates =
    FROZEN_CONTRACT.phaseB.perturbationGates;
  const baselineChecks = {
    minimumIndependentEvents:
      baseline.eventCount >= baselineGates.minimumIndependentEvents,
    minimumDesignEvents:
      baseline.designEvents >= baselineGates.minimumDesignEvents,
    minimumValidationEvents:
      baseline.validationEvents >= baselineGates.minimumValidationEvents,
    minimumLongEvents:
      baseline.directionCounts.LONG
      >= baselineGates.minimumEventsPerDirection,
    minimumShortEvents:
      baseline.directionCounts.SHORT
      >= baselineGates.minimumEventsPerDirection,
    minimumCacheLabelMonths:
      baseline.cacheLabelMonths >= baselineGates.minimumCacheLabelMonths,
    maximumSingleMonthShare:
      baseline.maximumSingleMonthShare
      <= baselineGates.maximumSingleMonthShare,
    maximumTopThreeMonthShare:
      baseline.maximumTopThreeMonthShare
      <= baselineGates.maximumTopThreeMonthShare,
    minimumCostExecutableToAcceptedRatio:
      baseline.costExecutableToAcceptedRatio
      >= baselineGates.minimumCostExecutableToAcceptedRatio,
    exactBreakoutAcceptanceCandidateRate:
      baseline.exactBreakoutAcceptanceCandidateRate
      === baselineGates.exactBreakoutAcceptanceCandidateRate,
  };
  const expectedIds = new Set(
    SIGNAL_PERTURBATIONS.map((row) => row.id),
  );
  const perturbationSetExact =
    perturbationRows.length === perturbationGates.requiredPassCount
    && new Set(perturbationRows.map((row) => row.id)).size
      === perturbationGates.requiredPassCount
    && perturbationRows.every((row) => expectedIds.has(row.id));
  const perturbationChecks = perturbationRows.map((row) => {
    const summary = row.summary;
    const checks = {
      minimumIndependentEvents:
        summary.eventCount
        >= perturbationGates.minimumIndependentEventsEach,
      minimumLongEvents:
        summary.directionCounts.LONG
        >= perturbationGates.minimumEventsPerDirectionEach,
      minimumShortEvents:
        summary.directionCounts.SHORT
        >= perturbationGates.minimumEventsPerDirectionEach,
      minimumCacheLabelMonths:
        summary.cacheLabelMonths
        >= perturbationGates.minimumCacheLabelMonthsEach,
      minimumCountRatio:
        Number.isFinite(row.comparison.countRatio)
        && row.comparison.countRatio
          >= perturbationGates.minimumCountRatioToBaseline,
      maximumCountRatio:
        Number.isFinite(row.comparison.countRatio)
        && row.comparison.countRatio
          <= perturbationGates.maximumCountRatioToBaseline,
      minimumTimestampDirectionJaccard:
        row.comparison.timestampDirectionJaccard
        >= perturbationGates.minimumTimestampDirectionJaccard,
    };
    return {
      id: row.id,
      checks,
      passes: Object.values(checks).every(Boolean),
    };
  });
  const baselinePass = Object.values(baselineChecks).every(Boolean);
  const perturbationsPass =
    perturbationSetExact
    && perturbationChecks.every((row) => row.passes);
  return {
    status: baselinePass && perturbationsPass
      ? FROZEN_CONTRACT.phaseB.passStatus
      : FROZEN_CONTRACT.phaseB.stopStatus,
    baselineChecks,
    perturbationSetExact,
    perturbationChecks,
    baselinePass,
    perturbationsPass,
  };
}

function runPhaseB(rows, options = {}) {
  const funnelBuilder = options.funnelBuilder || buildSignalFunnel;
  const baseline = funnelBuilder(rows, BASE_SIGNAL_PARAMETERS);
  const perturbationRows = SIGNAL_PERTURBATIONS.map((perturbation) => {
    const parameters = parametersForPerturbation(perturbation);
    const rebuilt = funnelBuilder(rows, parameters);
    return {
      id: perturbation.id,
      parameters,
      summary: summarizeEvents(rebuilt.events || [], {
        acceptedConfirmationCount: rebuilt.acceptedConfirmationCount,
        costExecutableCount: rebuilt.costExecutableCount,
        rawCandidatesBeforeCooldown: rebuilt.rawCandidatesBeforeCooldown,
      }),
      comparison: compareEventSets(
        baseline.events || [],
        rebuilt.events || [],
      ),
      eventSetSha256: sha256(Buffer.from(JSON.stringify(
        (rebuilt.events || []).map((event) => event.id),
      ))),
    };
  });
  const gate = evaluatePhaseBGate({ baseline, perturbationRows });
  const result = {
    status: gate.status,
    baseline,
    perturbationRows,
    gate,
    fullRebuildCount: 1 + perturbationRows.length,
    outcomesRead: false,
  };
  assertNoOutcomeFields(result, 'phaseB');
  return result;
}

function summarizeFunnelForReport(funnel) {
  return {
    parameters: funnel.parameters,
    gapReset: funnel.gapReset,
    rawCandidatesBeforeCooldown: funnel.rawCandidatesBeforeCooldown,
    rejectionCounts: funnel.rejectionCounts,
    eventCount: funnel.eventCount,
    designEvents: funnel.designEvents,
    validationEvents: funnel.validationEvents,
    directionCounts: funnel.directionCounts,
    monthCounts: funnel.monthCounts,
    ordinal28DayBlockCounts: funnel.ordinal28DayBlockCounts,
    cacheLabelHourCounts: funnel.cacheLabelHourCounts,
    barsSinceResetBucketCounts: funnel.barsSinceResetBucketCounts,
    rangeWidthAtrBucketCounts: funnel.rangeWidthAtrBucketCounts,
    spreadAtrBucketCounts: funnel.spreadAtrBucketCounts,
    cacheLabelMonths: funnel.cacheLabelMonths,
    maximumSingleMonthShare: funnel.maximumSingleMonthShare,
    maximumTopThreeMonthShare: funnel.maximumTopThreeMonthShare,
    acceptedConfirmationCount: funnel.acceptedConfirmationCount,
    costExecutableCount: funnel.costExecutableCount,
    costExecutableToAcceptedRatio:
      funnel.costExecutableToAcceptedRatio,
    rawExactCandidateCount: funnel.rawExactCandidateCount,
    exactBreakoutAcceptanceCandidateRate:
      funnel.exactBreakoutAcceptanceCandidateRate,
    eventSetSha256: sha256(Buffer.from(JSON.stringify(
      (funnel.events || []).map((event) => event.id),
    ))),
  };
}

function buildPhaseABReport({
  inputIdentity,
  phaseA,
  phaseB,
  scriptSha256 = null,
  focusedTestSha256 = null,
}) {
  const phaseBSummary = phaseB?.baseline
    ? {
      status: phaseB.status,
      baseline: summarizeFunnelForReport(phaseB.baseline),
      perturbationRows: phaseB.perturbationRows.map((row) => ({
        ...row,
      })),
      gate: phaseB.gate,
      fullRebuildCount: phaseB.fullRebuildCount,
      outcomesRead: false,
    }
    : phaseB;
  const finalStatus = phaseA.status === 'PASS_DATA_CONTRACT'
    ? phaseBSummary.status
    : 'STOP_DATA_CONTRACT';
  const report = {
    schemaVersion: 1,
    researchId: RESEARCH_ID,
    orderedFallback: {
      rank: 2,
      upstreamResearchId: UPSTREAM_RESEARCH_ID,
      upstreamContractSha256: UPSTREAM_CONTRACT_SHA256,
      upstreamOutcomeAtPreregistration: 'UNKNOWN_NOT_READ',
      activationEvidence:
        'upstream reported STOP_SIGNAL_INSTABILITY under its frozen no-outcome gate',
    },
    contractOnlyPreregistrationSha256: FROZEN_CONTRACT_SHA256,
    implementationIdentity: {
      scriptSha256,
      focusedTestSha256,
    },
    finalStatus,
    dataIdentity: {
      manifestPath: inputIdentity.manifestPath,
      manifestSha256: inputIdentity.manifestSha256,
      selectedMonthKeys: inputIdentity.selectedMonthKeys,
      selectedManifestRows: inputIdentity.selectedManifestRows,
      chunkHashes: inputIdentity.chunkHashes,
      combinedChunkIdentitySha256:
        inputIdentity.combinedChunkIdentitySha256,
      seriesSha256: inputIdentity.seriesSha256,
      sealedBoundaryRead: false,
    },
    governance: {
      candleChunksOpened:
        'only 2024-08 through 2025-12 pre-holdout chunks',
      outcomesRead: false,
      candidateValuesRead: false,
      phaseCAllowedInThisArtifact: false,
      reportMode: 'PHASE_A_B_ONLY',
      paperLiveBlocked: true,
      strategyLogicCreated: false,
      registryDefaultsModified: false,
    },
    phaseA,
    phaseB: phaseBSummary,
    phaseC: {
      status: 'NOT_RUN_PROHIBITED',
      runnerPresent: false,
      outcomesRead: false,
      reason:
        'this implementation is limited to frozen Phase A/B; Phase C requires a separate authorized continuation after A/B evidence review',
    },
  };
  assertNoOutcomeFields(report, 'report');
  return report;
}

function writeOncePhaseABReport(outputPath, report) {
  if (report?.phaseC?.status !== 'NOT_RUN_PROHIBITED'
    || report?.phaseC?.runnerPresent !== false) {
    const error = new Error('Phase C is prohibited in an A/B-only report');
    error.code = 'PHASE_C_PROHIBITED';
    throw error;
  }
  assertNoOutcomeFields(report, 'report');
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const bytes = Buffer.from(`${JSON.stringify(report, null, 2)}\n`);
  let descriptor;
  try {
    descriptor = fs.openSync(outputPath, 'wx');
    fs.writeFileSync(descriptor, bytes);
  } catch (error) {
    if (error.code === 'EEXIST') {
      const writeOnce = new Error(
        `Write-once Phase A/B report already exists: ${outputPath}`,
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
    bytes: bytes.length,
  };
}

if (require.main === module) {
  const result = {
    researchId: RESEARCH_ID,
    contractOnly: true,
    frozenContractSha256: FROZEN_CONTRACT_SHA256,
    scriptSha256: sha256(fs.readFileSync(__filename)),
    manifestFeasibility: inspectManifestOnly(),
  };
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

module.exports = {
  RESEARCH_ID,
  UPSTREAM_RESEARCH_ID,
  UPSTREAM_CONTRACT_SHA256,
  MANIFEST_PATH,
  EXPECTED_MANIFEST_SHA256,
  FROZEN_CONTRACT,
  FROZEN_CONTRACT_SHA256,
  BASELINE_SIGNAL,
  SIGNAL_PERTURBATIONS,
  REPLAY_CANDIDATES,
  COST_SCENARIOS,
  CONTROLS,
  OUTCOME_FIELD_DENYLIST,
  USDCHF_POINT_SIZE,
  EXACT_M15_MS,
  DEFAULT_PHASE_AB_REPORT_PATH,
  BASE_SIGNAL_PARAMETERS,
  AUDIT_DISTRIBUTION_BINS,
  assertNoOutcomeFields,
  assertRowsInsidePreHoldout,
  assertChunkMetadataBeforeSealed,
  resolveSafeChunkPath,
  loadPhaseABCache,
  rowGeometryValid,
  buildGapResetStructure,
  exactWindow,
  trueRangeAt,
  buildCausalAtrReferences,
  auditPhaseARows,
  evaluatePhaseA,
  parametersForPerturbation,
  candidateTimestampOnly,
  buildAcceptedBreakCandidate,
  cooldownAllows,
  deterministicBucket,
  cacheLabelHour,
  barsSinceResetBucket,
  rangeWidthAtrBucket,
  spreadAtrBucket,
  summarizeEvents,
  buildSignalFunnel,
  compareEventSets,
  evaluatePhaseBGate,
  runPhaseB,
  summarizeFunnelForReport,
  buildPhaseABReport,
  writeOncePhaseABReport,
  inspectManifestOnly,
};
