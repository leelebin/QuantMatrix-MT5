'use strict';

const crypto = require('crypto');

const PREREGISTRATION_ID =
  'ORDERED_FALLBACKS_4_5_CONTRACT_ONLY_PREREGISTRATION_20260730';
const CONTRACT_STATUS = 'CONTRACT_ONLY_FROZEN_DORMANT';
const UPSTREAM_XTI_OUTCOME = 'UNKNOWN_NOT_READ';
const CANONICALIZATION = 'recursive_key_sort_json_utf8_sha256_v1';
const PRE_DATA_AUDIT_REJECTED_HASHES = Object.freeze({
  status: 'PRE_DATA_AUDIT_REJECTED_DO_NOT_RUN',
  fallback4Sha256:
    '45e8b5b507b5640d9c30cec1c057a3d2217edeec5b2352d57413d41be3593cd2',
  fallback5Sha256:
    '36931f66d9b28372e4335b1f70b49e478e01db46a52ffc60a972372017ffd570',
  combinedSha256:
    'e06daf28c30bc93b439e841400813aaab4b8a4369d4cece252f8069e234be120',
  reason:
    'retained audit evidence for the superseded contract before lifecycle, exact Phase C controls/costs, numeric denominators, directional stops, and tick normalization were clarified',
  executable: false,
  activationAllowed: false,
});

function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  Object.values(value).forEach(deepFreeze);
  return Object.freeze(value);
}

function stableStringify(value) {
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }
  if (value && typeof value === 'object') {
    const entries = Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value);
}

function sha256(value) {
  return crypto.createHash('sha256').update(String(value), 'utf8').digest('hex');
}

const GLOBAL_BOUNDARY = deepFreeze({
  artifactType: 'CONTRACT_ONLY_PREREGISTRATION',
  createdLabelDate: '2026-07-30',
  upstreamXtiResearchId:
    'XTIUSD_M15_IMPULSE_EXHAUSTION_REVERSION_EXPLORATORY_20260730',
  upstreamXtiOutcomeAtFreeze: UPSTREAM_XTI_OUTCOME,
  upstreamOutcomeReadBeforeFreeze: false,
  marketDataReadByThisArtifact: false,
  manifestReadByThisArtifact: false,
  candleChunkReadByThisArtifact: false,
  outcomeReadByThisArtifact: false,
  reportReadByThisArtifact: false,
  runtimeReadByThisArtifact: false,
  databaseReadByThisArtifact: false,
  preRegistrationInventoryUsedFullManifestMetadata: true,
  sealed2026ExistenceAndHashMetadataKnownBeforeThisArtifact: true,
  sealed2026PriceRowOhlcSpreadSignalOutcomeBytesOpened: false,
  finalUntouchedHoldoutClaim: false,
  writersPresent: false,
  allowedRuntimeDependencies: ['crypto'],
  forbiddenDependencies: [
    'fs',
    'http',
    'https',
    'net',
    'tls',
    'child_process',
    'symbolCustomBacktestRunnerService',
    'historicalExecutionKernel',
    'backtestSnapshotService',
    'database',
    'reportWriter',
  ],
  forbiddenActions: [
    'read_market_data',
    'read_manifest',
    'read_candle_chunk',
    'read_outcome',
    'read_report',
    'read_runtime',
    'read_database',
    'write_report',
    'write_database',
    'register_logic',
    'seed_default',
    'start_runner',
    'start_service',
    'paper_trade',
    'live_trade',
  ],
  registrationState: {
    registry: 'ABSENT_REQUIRED',
    defaults: 'ABSENT_REQUIRED',
    persistence: 'ABSENT_REQUIRED',
    frontend: 'ABSENT_REQUIRED',
    paper: 'PROHIBITED',
    live: 'PROHIBITED',
  },
  interpretation:
    'Pre-existing inventory had read full manifest existence/hash metadata, so it cannot support an untouched-final-holdout claim. This artifact opens no manifest, candle, price, row, OHLC, spread, signal, outcome, report, runtime, or database bytes. Freezing these contracts neither activates a fallback nor asserts edge, profitability, Paper permission, Live permission, or trading advice.',
});

const EXACT_NUMERIC_CONTRACT = deepFreeze({
  arithmetic:
    'finite IEEE-754 Number operations on raw projected values only',
  thresholdComparison:
    'use the written <, <=, >, or >= comparison directly on raw values',
  epsilon: 'FORBIDDEN',
  preComparisonRounding: 'FORBIDDEN',
  decimalStringFormattingForComparison: 'FORBIDDEN',
  reportRounding:
    'allowed only on a copied presentation value after every gate decision and identity hash input has been fixed',
  exactTimestampComparison:
    'integer epoch difference must equal 900000 milliseconds exactly',
  nonFinitePolicy: 'fail closed before the affected formula or gate',
});

const STRICT_TIMESTAMP_CONTRACT = deepFreeze({
  acceptedRawType: 'string only',
  acceptedSyntax:
    'exact YYYY-MM-DDTHH:mm:ss.sssZ matching /^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$/',
  rejectedRepresentations: [
    'numeric epoch input',
    'Date object input',
    'timezone offset other than literal Z',
    'missing milliseconds',
    'locale date string',
  ],
  parseRule:
    'epochMs=Date.parse(rawTime); require Number.isSafeInteger(epochMs) and new Date(epochMs).toISOString()===rawTime',
  semanticLimit:
    'strict Z syntax proves only cache-label representation; it does not prove original broker/source epoch or canonical market-session UTC',
});

const SERIES_HASH_SERIALIZATION_CONTRACT = deepFreeze({
  rowOrder:
    'preserve projected source order exactly; never sort, deduplicate, repair, or omit a projected row before hashing',
  projectedColumns: ['time', 'open', 'high', 'low', 'close', 'spread'],
  rowEncoding:
    'JSON.stringify([rawTimeString,rawOpenNumber,rawHighNumber,rawLowNumber,rawCloseNumber,rawSpreadNumber])',
  numberRule:
    'all five numeric fields must be finite Number values and not negative zero; use raw Number values with no rounding, epsilon, toFixed, or decimal reformatting',
  seriesEncoding:
    'join encoded rows with one LF character and no trailing LF',
  digest: 'SHA-256 of exact UTF-8 seriesEncoding bytes, lowercase hex',
  structuralFailure:
    'hash may be recorded for the admitted projection, but any invalid timestamp, non-finite field, negative zero, duplicate, out-of-order row, or geometry error independently fails Phase A',
});

const CONSTANT_LABEL_SHIFT_CONTRACT = deepFreeze({
  offsetsMs: [-300000, 300000],
  baselineAdmission:
    'first admit only original rows whose strict raw labels are inside the frozen half-open input and whose file path is authorized; never fetch an extra boundary row',
  transform:
    'for each admitted row, replace only its in-memory label with new Date(originalEpochMs+offsetMs).toISOString(); OHLC and spread bytes and row order are unchanged',
  authorizedWindowHandling:
    'a shifted in-memory label may fall outside the written half-open clock boundary, but it remains authorized only because its original row was admitted; it must not cause any additional path, row, sealed byte, manifest, or report read',
  rebuild:
    'independently rebuild exact segments, all causal features, events, candidate timestamps, and cooldown from the shifted labels',
  identityNormalization:
    'subtract the applied offset from every shifted candidate epoch, then compare the exact ordered sequence of normalized candidate epoch plus direction against baseline',
  requiredAgreement:
    'both offsets require identical ordered identities, identical counts, and direction agreement 1.0; month/level concentration gates continue to use original unshifted labels',
  failureStatus: 'STOP_SIGNAL_INSTABILITY',
});

const WILDER_ATR14_CONTRACT = deepFreeze({
  period: 14,
  segmentReset:
    'start a new segment after every non-exact M15 transition; no true range or ATR state crosses the transition',
  firstTrueRange:
    'for segment-local index 0, TR_0=high_0-low_0',
  laterTrueRange:
    'for segment-local index j>0, TR_j=max(high_j-low_j,abs(high_j-close_j-1),abs(low_j-close_j-1))',
  seed:
    'ATR14 first exists at segment-local index 13 as arithmeticMean(TR_0 through TR_13)',
  recurrence:
    'for segment-local index j>=14, ATR14_j=(13*ATR14_j-1+TR_j)/14',
  priorOnlyAtEvent:
    'an event at index i uses ATR14_i-1; current event-bar TR never enters its own normalization',
  rounding: 'NONE',
});

const PHASE_C_EXECUTION_CONTRACT = deepFreeze({
  rawEntry:
    'candidate timestamp candle raw open before spread, slippage, or commission',
  protectiveActivation:
    'SL and TP are active from the candidate entry candle immediately after its open fill',
  sameBarCollision: 'if SL and TP are both touched, execute SL first',
  holdBarCounting:
    'the candidate entry candle is holding bar 1; count only observed exact M15 candles',
  timeExit:
    'after maxHoldBars holding candles have closed without SL or TP, emit a close decision and execute it at the next exact M15 open',
  futureGapExclusion: false,
  gapHandling:
    'never remove a trade because a future gap is known; an open trade that encounters a non-exact transition is handled causally at the first observed post-gap open by the shared kernel',
  spreadApplication:
    'effectiveSpreadPrice is a full round-trip price cost applied exactly once as one-half adverse price on entry and one-half adverse price on exit',
  slippageApplication:
    'slippagePerSide is adverse once at entry and once at exit',
  commissionApplication:
    'verified round-turn commission is applied exactly once per completed trade',
  controlParity:
    'every candidate and control uses the same fill, barrier, collision, hold counting, gap, spread, slippage, commission, and applicable swap rules',
});

const IMPLEMENTATION_LIFECYCLE_CONTRACT = deepFreeze({
  preCodeStop: {
    appliesWhen:
      'the research identity stops in Phase A, Phase B, risk geometry, the pre-Phase-C execution contract, or exploratory Phase C before an executable logic class is generated',
    registry: 'DO_NOT_ADD',
    defaults: 'DO_NOT_ADD',
    persistence: 'DO_NOT_ENSURE',
    frontend: 'DO_NOT_CLAIM_VISIBLE',
  },
  implementedThenRejected: {
    appliesWhen:
      'an executable logic was generated after the research gates allowed implementation and a later formal replay, parity, validation, or holdout gate rejected it',
    registry: 'RETAIN_BACKTEST_ONLY',
    defaults: 'RETAIN_DISABLED_BACKTEST_ONLY',
    frontend: 'RETAIN_FOR_HUMAN_REPLAY_AND_AUDIT',
    displayNamePrefix: '[Rejected Research]',
    designNotesMarker: 'REJECTED_RESEARCH_IDENTITY',
    evidenceRequirement:
      'retain the exact rejection reason, consumed-holdout status when applicable, source/parameter/data hashes, and prohibition on Paper/Live promotion',
    deletionForPoorPerformance: 'PROHIBITED',
  },
  browserVisibleClaim: {
    sourceWiringAloneSufficient: false,
    requiredPersistenceStep:
      'POST /api/symbol-customs/defaults/ensure with body {backtestOnly:true}',
    requiredApiChecks: [
      'the persisted by-symbol API returns the exact stable identity',
      'the returned record is not archived and is eligible for historical backtest',
      'the formal backtest API completes a read-only smoke with explicit nonzero costs or returns an evidence-preserving zero-signal diagnostic',
    ],
    requiredBrowserChecks: [
      'the exact display name and stable identity appear in Backtest -> SymbolCustom',
      'the copied historical request sets enabled=true and backtestEnabledOverride=true without mutating stored flags',
      'the Run Backtest action reaches the formal API and renders completion or an evidence-preserving zero-signal diagnostic',
    ],
    claimAllowedOnlyAfterAllChecksPass: true,
  },
  immutableRuntimeFlags: {
    enabled: false,
    paperEnabled: false,
    liveEnabled: false,
    allowLive: false,
    isPrimaryLive: false,
  },
});

const NAS100_BASE_SIGNAL = deepFreeze({
  atrPeriod: 14,
  causalMedianTrueRangeBars: 32,
  minimumShockRangeToPriorAtr: 1.6,
  minimumShockRangeToPriorMedianTrueRange: 1.8,
  minimumShockBodyToRange: 0.65,
  minimumDirectionalCloseLocation: 0.8,
  maximumRetentionAdverseExcursionShockRange: 0.45,
  cooldownExactCandidateBars: 16,
});

const NAS100_PERTURBATIONS = deepFreeze([
  {
    id: 'shock_atr_1_40',
    changedField: 'minimumShockRangeToPriorAtr',
    parameters: { ...NAS100_BASE_SIGNAL, minimumShockRangeToPriorAtr: 1.4 },
  },
  {
    id: 'shock_atr_1_80',
    changedField: 'minimumShockRangeToPriorAtr',
    parameters: { ...NAS100_BASE_SIGNAL, minimumShockRangeToPriorAtr: 1.8 },
  },
  {
    id: 'shock_median_tr_1_60',
    changedField: 'minimumShockRangeToPriorMedianTrueRange',
    parameters: {
      ...NAS100_BASE_SIGNAL,
      minimumShockRangeToPriorMedianTrueRange: 1.6,
    },
  },
  {
    id: 'shock_median_tr_2_00',
    changedField: 'minimumShockRangeToPriorMedianTrueRange',
    parameters: {
      ...NAS100_BASE_SIGNAL,
      minimumShockRangeToPriorMedianTrueRange: 2.0,
    },
  },
  {
    id: 'shock_body_ratio_0_55',
    changedField: 'minimumShockBodyToRange',
    parameters: { ...NAS100_BASE_SIGNAL, minimumShockBodyToRange: 0.55 },
  },
  {
    id: 'shock_body_ratio_0_75',
    changedField: 'minimumShockBodyToRange',
    parameters: { ...NAS100_BASE_SIGNAL, minimumShockBodyToRange: 0.75 },
  },
  {
    id: 'retention_retrace_0_35',
    changedField: 'maximumRetentionAdverseExcursionShockRange',
    parameters: {
      ...NAS100_BASE_SIGNAL,
      maximumRetentionAdverseExcursionShockRange: 0.35,
    },
  },
  {
    id: 'retention_retrace_0_55',
    changedField: 'maximumRetentionAdverseExcursionShockRange',
    parameters: {
      ...NAS100_BASE_SIGNAL,
      maximumRetentionAdverseExcursionShockRange: 0.55,
    },
  },
]);

const NAS100_PHASE_C_CANDIDATES = deepFreeze(
  [1.0, 1.25].flatMap((stopATR) => (
    [1.0, 1.5].flatMap((targetR) => (
      [4, 8].map((maxHoldBars) => ({
        id:
          `stop_${stopATR.toFixed(2)}_target_${targetR.toFixed(2)}`
          + `_hold_${maxHoldBars}_bars`,
        stopATR,
        targetR,
        maxHoldBars,
      }))
    ))
  )),
);

const FALLBACK_4 = deepFreeze({
  rank: 4,
  researchId:
    'NAS100_M15_VOLATILITY_FEEDBACK_PERSISTENCE_EXPLORATORY_20260730',
  futureLogicId: 'NAS100_M15_VOLATILITY_FEEDBACK_PERSISTENCE_V1',
  stateAtFreeze: 'FROZEN_DORMANT_CONTRACT_ONLY',
  activation: {
    predecessorResearchId:
      'XTIUSD_M15_IMPULSE_EXHAUSTION_REVERSION_EXPLORATORY_20260730',
    predecessorOutcomeAtFreeze: UPSTREAM_XTI_OUTCOME,
    activateOnlyAfter:
      'the predecessor has a frozen terminal stop/reject decision and no higher-ranked research candidate remains eligible',
    activationMustBeExternalAndRecorded: true,
    activationReadsPerformedByThisArtifact: false,
    autoActivation: false,
  },
  inheritedTrialDebt: {
    inherited: true,
    families: [
      'NAS100_M15_ADAPTIVE_TREND_PULLBACK_CONTINUATION',
      'NAS100_H1_ADAPTIVE_TREND_PULLBACK_CONTINUATION',
      'NAS100_INDEX_OPENING_RANGE_MOMENTUM',
      'NAS100_VWAP_MEAN_REVERSION',
      'NAS100_US30_RELATIVE_DISLOCATION',
    ],
    materiallyNewInformation:
      'gap-local directional volatility shock followed by one exact-bar price retention; no EMA trend, pullback, opening-range, VWAP, cross-symbol residual, session clock, or target-bucket table',
    trialDebtResetByNewName: false,
  },
  hypothesis: {
    mechanism:
      'A high-efficiency directional M15 volatility shock can trigger persistent stop, hedge, and volatility-control flow. If the next exact closed M15 bar retains the shock close with bounded adverse excursion, unfinished flow may continue for the next one to eight M15 bars.',
    causalChain:
      'prior exact M15 bars -> prior-only ATR14 and median true range -> closed directional shock -> one closed exact retention bar -> next exact M15 candidate timestamp',
    nullAlternative:
      'events are sparse, concentrated, unstable under fixed perturbations, indistinguishable from simple shock momentum controls, or unable to survive verified execution costs',
    sessionClaim: 'NONE',
    clockClaim: 'LABEL_ORDER_ONLY',
  },
  input: {
    symbol: 'NAS100',
    timeframe: '15m',
    exactDeltaMs: 900000,
    halfOpen: {
      from: '2023-07-01T00:00:00.000Z',
      toExclusive: '2026-01-01T00:00:00.000Z',
    },
    designWindow: {
      from: '2023-07-01T00:00:00.000Z',
      toExclusive: '2025-01-01T00:00:00.000Z',
    },
    validationWindow: {
      from: '2025-01-01T00:00:00.000Z',
      toExclusive: '2026-01-01T00:00:00.000Z',
    },
    sealedFrom: '2026-01-01T00:00:00.000Z',
    sealedRule:
      '2026-and-later candle, price, row, OHLC, spread, signal, future-path, and outcome bytes must not be requested, opened, loaded, mapped, counted, or diagnosed; pre-existing full-manifest existence/hash metadata is known and cannot support an untouched-final-holdout claim',
    sealedMetadataStatus: {
      preExistingExistenceAndHashMetadataKnown: true,
      sealedCandleOrOutcomeBytesOpened: false,
      untouchedFinalHoldoutClaimAllowed: false,
    },
    frozenKnownHashes: {
      manifestSha256:
        '8579b1ca4ccd3eca93b65c7717d35f05bea359deb4586145d5e31d96c49836a8',
      seriesSha256:
        'f8102d5da02b50c5c17d4b193ee82e967b3de5463492e6a08b53998c3a13317f',
      activationRule: 'both hashes must match exactly before Phase A',
    },
    metadataKnownBeforeThisArtifact: {
      observedRows: 58284,
      observedLabelMonths: 30,
      maximumObservedExactSegmentRows: 93,
      evidenceScope:
        'pre-existing audited full-manifest metadata only; this artifact performs no verification read and opens no 2026 candle or outcome bytes',
    },
    requiredFields: ['time', 'open', 'high', 'low', 'close', 'spread'],
    forbiddenAlignment: [
      'session_filter',
      'weekday_filter',
      'hour_filter',
      'timezone_selector',
      'nearest_neighbor',
      'forward_fill',
      'resampling',
      'synthetic_candles',
    ],
    gapReset:
      'every non-exact M15 transition resets ATR, median-TR, shock, retention, candidate, and cooldown state',
    constantLabelShiftInvariant: true,
    numericContract: EXACT_NUMERIC_CONTRACT,
    timestampContract: STRICT_TIMESTAMP_CONTRACT,
    seriesHashSerialization: SERIES_HASH_SERIALIZATION_CONTRACT,
    atr14Contract: WILDER_ATR14_CONTRACT,
  },
  phaseA: {
    permission: 'ONLY_AFTER_EXTERNAL_ACTIVATION',
    signalAccess: 'FORBIDDEN',
    outcomeAccess: 'FORBIDDEN',
    gates: {
      maximumInvalidTimeCount: 0,
      maximumOutsideFrozenRangeCount: 0,
      maximumDuplicateCount: 0,
      maximumOutOfOrderCount: 0,
      maximumOffGridCount: 0,
      maximumMissingRequiredFieldCount: 0,
      maximumInvalidOhlcGeometryCount: 0,
      minimumRows: 57000,
      minimumObservedCacheLabelMonths: 30,
      minimumExactConsecutiveM15Transitions: 56000,
      minimumCausalFeatureReadyRows: 25000,
      minimumPositiveSpreadFieldRate: 0.985,
      maximumFeatureCrossGapCount: 0,
      openedSealedChunk: false,
    },
    denominators: {
      projectedRawRows:
        'all rows projected from already hash-matched chunks whose raw labels fall inside the frozen half-open interval; sealed labels are excluded before projection',
      structuralErrorCounts:
        'projectedRawRows; each row is counted once per applicable structural error category',
      exactTransitionCount:
        'numerator is adjacent structurally valid row pairs whose integer epoch difference equals 900000 exactly; comparison population is max(structurallyValidRows-1,0), including pairs across gaps as non-exact',
      observedLabelMonths:
        'distinct raw cache-label YYYY-MM values represented by at least one structurally valid in-window row; no timezone reinterpretation',
      causalFeatureReadyRows:
        'numerator is structurally valid rows with finite prior-only ATR14 and 32-prior-TR median inside one exact segment; denominator is structurallyValidRows',
      positiveSpreadFieldRate:
        'numerator is structurally valid rows with finite spread>0; denominator is all structurallyValidRows before gap warmup',
    },
    comparisonRule: EXACT_NUMERIC_CONTRACT,
    causalFeatureWarmup:
      '32 prior true ranges plus prior-only Wilder ATR14 inside one exact segment',
    failedRangeTreatment:
      'unobserved only; never fill, synthesize, infer flat volatility, or count zero events',
    failureStatus: 'STOP_DATA_CONTRACT',
  },
  phaseB: {
    permission: 'ONLY_IF_ALL_PHASE_A_GATES_PASS',
    outcomeAccess: 'FORBIDDEN',
    candidateOutcomeFieldsForbidden: [
      'candidateOpen',
      'candidateHigh',
      'candidateLow',
      'candidateClose',
      'candidateSpread',
      'futureReturn',
      'MFE',
      'MAE',
      'entryPrice',
      'exitPrice',
      'P/L',
      'PF',
      'winRate',
    ],
    parameters: NAS100_BASE_SIGNAL,
    constantLabelShiftTest: CONSTANT_LABEL_SHIFT_CONTRACT,
    formulas: {
      trueRange:
        'max(high_i-low_i, abs(high_i-close_i_minus_1), abs(low_i-close_i_minus_1))',
      priorAtr14:
        'Wilder ATR14 through i-1 only; shock bar i is excluded',
      priorMedianTrueRange:
        'sort the 32 raw complete true ranges i-32 through i-1 ascending within the same exact segment; with zero-based order statistics r[0..31], median32=(r[15]+r[16])/2 using raw values and no rounding',
      shockRange: 'high_i-low_i',
      shockBodyToRange: 'abs(close_i-open_i)/(high_i-low_i)',
      longCloseLocation: '(close_i-low_i)/(high_i-low_i)',
      shortCloseLocation: '(high_i-close_i)/(high_i-low_i)',
      shock:
        'shockRange/priorAtr14>=1.60 AND shockRange/priorMedianTrueRange>=1.80 AND shockBodyToRange>=0.65 AND directionalCloseLocation>=0.80',
      longRetention:
        'bar i+1 exact; close_i+1>open_i+1; close_i+1>=close_i; close_i-(low_i+1)<=0.45*shockRange',
      shortRetention:
        'bar i+1 exact; close_i+1<open_i+1; close_i+1<=close_i; (high_i+1-close_i)<=0.45*shockRange',
      candidate:
        'timestamp i+2 only when i->i+1 and i+1->i+2 are exact M15; candidate OHLC and spread remain unread',
      cooldown:
        '16 exact candidate bars from the accepted candidate timestamp; any non-exact transition resets cooldown',
    },
    gates: {
      minimumIndependentEvents: 300,
      minimumDesignEvents: 180,
      minimumValidationEvents: 90,
      minimumMinorityDirectionEvents: 100,
      minimumEventLabelMonths: 24,
      maximumDirectionShare: 0.65,
      maximumSingleMonthShare: 0.1,
      maximumTopThreeMonthShare: 0.25,
      chronologicalHalfYears: [
        '2023-H2',
        '2024-H1',
        '2024-H2',
        '2025-H1',
        '2025-H2',
      ],
      minimumEventsPerChronologicalHalfYear: 30,
      minimumPerturbationCountRatio: 0.65,
      maximumPerturbationCountRatio: 1.35,
      requiredSharedTimestampDirectionAgreement: 1,
      minimumPerturbationJaccard: 0.45,
      allEightPerturbationsRequired: true,
      constantLabelShiftIdentityAgreement: 1,
    },
    perturbations: NAS100_PERTURBATIONS,
    perturbationRule:
      'independently rebuild all gap-local features, shocks, retention bars, candidates, and cooldown for exactly eight perturbations',
    failureStatus: 'STOP_SIGNAL_INSTABILITY',
    rescueProhibition:
      'do not add EMA, session, hour, weekday, direction, window, volume, VWAP, target bucket, or post-count threshold rescue',
  },
  prePhaseCExecutionContract: {
    required: true,
    statusAtFreeze: 'UNPROVEN_NO_READ',
    requiredLineage: [
      'immutable source epoch and canonical-time mapping',
      'immutable snapshot hash and source identity',
      'resolved NAS100 broker symbol',
      'point, tick size, tick value, volume minimum, and volume step',
      'spread field to price-unit conversion',
      'commission and slippage contract',
      'v2_next_bar_open shared-kernel parity',
    ],
    missingAnyStatus: 'STOP_EXECUTION_CONTRACT',
    fallbackSpreadConversionAllowed: false,
  },
  phaseC: {
    permission:
      'ONLY_IF_PHASE_A_PHASE_B_AND_PRE_PHASE_C_EXECUTION_CONTRACT_ALL_PASS',
    initialStatus: 'NOT_RUN',
    evidenceLabel: 'EXPLORATORY_UNTRUSTED',
    noFinalHoldoutClaim: true,
    executionContract: PHASE_C_EXECUTION_CONTRACT,
    entry: {
      eventTimestamp:
        'the Phase B candidate timestamp i+2 is the entry-candle timestamp',
      rawEntryPrice: 'raw open of candidate candle i+2',
      referenceAtr:
        'the event priorAtr14 frozen at shock index i-1; never recompute it with shock, retention, candidate, or future bars',
    },
    protectiveLevels: {
      stopDistance:
        'candidate stopATR multiplied by event referenceAtr',
      longStop: 'rawEntryPrice-stopATR*referenceAtr',
      shortStop: 'rawEntryPrice+stopATR*referenceAtr',
      longTarget:
        'rawEntryPrice+targetR*(stopATR*referenceAtr)',
      shortTarget:
        'rawEntryPrice-targetR*(stopATR*referenceAtr)',
      outwardDirectionRequired: true,
    },
    timeExit:
      'maxHoldBars is 4 or 8; entry candle is bar 1; after that numbered bar closes, exit at the next exact M15 open',
    futureGapExclusion: PHASE_C_EXECUTION_CONTRACT.futureGapExclusion,
    gapHandling: PHASE_C_EXECUTION_CONTRACT.gapHandling,
    sameBarCollision: 'STOP_FIRST',
    candidates: NAS100_PHASE_C_CANDIDATES,
    candidateBudget: 8,
    costScenarios: [
      {
        id: 'BASELINE_VERIFIED_ACTUAL_SPREAD_PLUS_0_5_PER_SIDE',
        effectiveSpreadPriceFormula:
          'verifiedActualEntryCandleSpreadPrice',
        effectiveSpreadAppliedCount: 1,
        slippagePerSideIndexPoints: 0.5,
        commission:
          'verified round-turn commission, applied exactly once',
      },
      {
        id: 'STRESS_1_5X_VERIFIED_ACTUAL_SPREAD_PLUS_1_0_PER_SIDE',
        effectiveSpreadPriceFormula:
          '1.5*verifiedActualEntryCandleSpreadPrice',
        effectiveSpreadAppliedCount: 1,
        slippagePerSideIndexPoints: 1,
        commission:
          'verified round-turn commission, applied exactly once',
      },
    ],
    controls: [
      {
        id: 'SAME_EVENT_FIXED_LONG',
        comparisonClass: 'MATCHED_ACCEPTANCE_CONTROL',
        eventSource:
          'exact baseline accepted Phase B candidate timestamps after baseline cooldown',
        direction: 'LONG',
        entry:
          'same raw candidate open as the corresponding baseline event',
        exitAndCost:
          'run every one of the eight frozen Phase C candidate exit tuples under the identical execution and cost contracts',
      },
      {
        id: 'SAME_EVENT_FIXED_SHORT',
        comparisonClass: 'MATCHED_ACCEPTANCE_CONTROL',
        eventSource:
          'exact baseline accepted Phase B candidate timestamps after baseline cooldown',
        direction: 'SHORT',
        entry:
          'same raw candidate open as the corresponding baseline event',
        exitAndCost:
          'run every one of the eight frozen Phase C candidate exit tuples under the identical execution and cost contracts',
      },
      {
        id: 'SAME_EVENT_FIXED_SEED_RANDOM_DIRECTION',
        comparisonClass: 'MATCHED_ACCEPTANCE_CONTROL',
        eventSource:
          'exact baseline accepted Phase B candidate timestamps after baseline cooldown',
        direction:
          'one deterministic LONG/SHORT draw per event from the frozen seed in ascending candidate timestamp order',
        entry:
          'same raw candidate open as the corresponding baseline event',
        exitAndCost:
          'run every one of the eight frozen Phase C candidate exit tuples under the identical execution and cost contracts',
      },
      {
        id: 'DIRECTIONAL_SHOCK_WITHOUT_RETENTION',
        comparisonClass: 'INDEPENDENT_DESCRIPTIVE_CONTROL',
        eventSource:
          'independently rebuild baseline shock bars only; candidate is exact i+1 timestamp; apply 16-candidate-bar cooldown from that candidate',
        direction: 'shock direction',
        entry: 'raw open of exact i+1 candidate candle',
        exitAndCost:
          'run every frozen Phase C exit tuple with shock priorAtr14 and identical execution and cost contracts',
      },
      {
        id: 'SIMPLE_ONE_BAR_DIRECTIONAL_MOMENTUM',
        comparisonClass: 'INDEPENDENT_DESCRIPTIVE_CONTROL',
        eventSource:
          'independently accept any closed bar with body/range>=0.65 and directional close-location>=0.80; candidate is next exact M15 timestamp; apply 16-candidate-bar cooldown',
        direction: 'bar direction',
        entry: 'raw open of next exact candidate candle',
        exitAndCost:
          'use prior-only ATR14 and run every frozen Phase C exit tuple under identical execution and cost contracts',
      },
      {
        id: 'MATCHED_VOLATILITY_SHOCK_RANDOM_DIRECTION',
        comparisonClass: 'SHOCK_CONTROL_MATCHED_TO_SHOCK_WITHOUT_RETENTION',
        eventSource:
          'the exact accepted event timestamps of DIRECTIONAL_SHOCK_WITHOUT_RETENTION',
        direction:
          'one deterministic LONG/SHORT draw per event from the frozen shock-control seed in ascending candidate timestamp order',
        entry:
          'same raw candidate open as DIRECTIONAL_SHOCK_WITHOUT_RETENTION',
        exitAndCost:
          'run every frozen Phase C exit tuple under identical execution and cost contracts',
      },
    ],
    seededRandomDirectionSeed:
      'NAS100_M15_VOLATILITY_FEEDBACK_PERSISTENCE_20260730_DIRECTION_SEED',
    shockControlRandomDirectionSeed:
      'NAS100_M15_VOLATILITY_FEEDBACK_PERSISTENCE_20260730_SHOCK_CONTROL_SEED',
    controlComparisonRule:
      'acceptance lead gates use only MATCHED_ACCEPTANCE_CONTROL rows with the same baseline event timestamps; independent descriptive controls are reported but cannot satisfy or fail the matched-control lead gate',
    acceptance: {
      minimumValidationTrades: 60,
      minimumBaselineProfitFactor: 1.3,
      minimumBaselineNetRExclusive: 0,
      minimumStressProfitFactor: 1.15,
      minimumStressNetRExclusive: 0,
      requiredPositiveValidationHalves: ['2025-H1', '2025-H2'],
      maximumDrawdownR: 12,
      requireTopFivePercentWinnerRemovedNetRPositive: true,
      strongestControlPopulation: 'MATCHED_ACCEPTANCE_CONTROL_ONLY',
      minimumProfitFactorLeadOverStrongestMatchedControl: 0.15,
      minimumAverageRLeadOverStrongestMatchedControl: 0.05,
    },
    outputRule:
      'output all eight candidates and all controls; never save, rank, or publish only the best',
    finalistSelection: 'FORBIDDEN',
    noCandidateStatus: 'STOP_EXPLORATORY_NO_CANDIDATE',
    passMeaning:
      'potential research implementation only; no edge, holdout, Paper, Live, or trading claim',
  },
  us30Comparison: {
    rawCashComparison: 'FORBIDDEN',
    allowedDimensions: [
      'profitFactor',
      'averageR',
      'drawdownR',
      'costStress',
      'independentTradeCadence',
    ],
    selectionOverlappingUs30EvidenceCaveat: true,
  },
  frontendAfterPass: {
    allowedOnlyAfter:
      'Phase A, Phase B, execution lineage, and exploratory Phase C acceptance all pass under this exact identity',
    logicFile:
      'src/symbolCustom/logics/Nas100M15VolatilityFeedbackPersistenceV1.js',
    requiredWiring: [
      'src/symbolCustom/registry.js',
      'src/config/defaultSymbolCustoms.js',
      'focused logic tests',
      'tests/symbol-custom-frontend-backtest-contract.test.js',
      'formal shared SymbolCustom backtest runner',
    ],
    defaultFlags: {
      enabled: false,
      paperEnabled: false,
      liveEnabled: false,
      allowLive: false,
      isPrimaryLive: false,
    },
    requiredEvidenceLabel: 'EXPLORATORY_UNTRUSTED',
    lifecycle: IMPLEMENTATION_LIFECYCLE_CONTRACT,
    sourceVisibilityDoesNotProvePersistenceOrBrowserVisibility: true,
  },
});

const XAUUSD_BASE_SIGNAL = deepFreeze({
  atrPeriod: 14,
  roundNumberStepUsd: 10,
  pinWindowBars: 8,
  minimumPinnedCloses: 6,
  pinRadiusAtr: 0.25,
  minimumLevelTouchBars: 2,
  maximumPinWindowRangeAtr: 2.5,
  minimumReleaseDistanceAtr: 0.5,
  minimumReleaseBodyToRange: 0.65,
  minimumReleaseTrueRangeAtr: 1,
  minimumDirectionalCloseLocation: 0.8,
  cooldownExactCandidateBars: 16,
});

const XAUUSD_PERTURBATIONS = deepFreeze([
  {
    id: 'pin_window_6_min_5',
    changedFields: ['pinWindowBars', 'minimumPinnedCloses'],
    parameters: {
      ...XAUUSD_BASE_SIGNAL,
      pinWindowBars: 6,
      minimumPinnedCloses: 5,
    },
  },
  {
    id: 'pin_window_10_min_7',
    changedFields: ['pinWindowBars', 'minimumPinnedCloses'],
    parameters: {
      ...XAUUSD_BASE_SIGNAL,
      pinWindowBars: 10,
      minimumPinnedCloses: 7,
    },
  },
  {
    id: 'pin_radius_atr_0_20',
    changedFields: ['pinRadiusAtr'],
    parameters: { ...XAUUSD_BASE_SIGNAL, pinRadiusAtr: 0.2 },
  },
  {
    id: 'pin_radius_atr_0_30',
    changedFields: ['pinRadiusAtr'],
    parameters: { ...XAUUSD_BASE_SIGNAL, pinRadiusAtr: 0.3 },
  },
  {
    id: 'release_distance_atr_0_40',
    changedFields: ['minimumReleaseDistanceAtr'],
    parameters: { ...XAUUSD_BASE_SIGNAL, minimumReleaseDistanceAtr: 0.4 },
  },
  {
    id: 'release_distance_atr_0_60',
    changedFields: ['minimumReleaseDistanceAtr'],
    parameters: { ...XAUUSD_BASE_SIGNAL, minimumReleaseDistanceAtr: 0.6 },
  },
  {
    id: 'release_body_ratio_0_55',
    changedFields: ['minimumReleaseBodyToRange'],
    parameters: { ...XAUUSD_BASE_SIGNAL, minimumReleaseBodyToRange: 0.55 },
  },
  {
    id: 'release_body_ratio_0_75',
    changedFields: ['minimumReleaseBodyToRange'],
    parameters: { ...XAUUSD_BASE_SIGNAL, minimumReleaseBodyToRange: 0.75 },
  },
]);

const XAUUSD_PHASE_C_CANDIDATES = deepFreeze(
  [1.0, 1.5].flatMap((targetR) => (
    [8, 16].map((maxHoldBars) => ({
      id: `target_${targetR.toFixed(2)}_hold_${maxHoldBars}_bars`,
      targetR,
      maxHoldBars,
      stopModel: 'DIRECTIONAL_OUTWARD_PIN_EXTREME_0_15_ATR',
    }))
  )),
);

const FALLBACK_5 = deepFreeze({
  rank: 5,
  researchId:
    'XAUUSD_M15_ROUND_NUMBER_PIN_RELEASE_EXPLORATORY_20260730',
  futureLogicId: 'XAUUSD_M15_ROUND_NUMBER_PIN_RELEASE_V1',
  stateAtFreeze: 'FROZEN_DORMANT_CONTRACT_ONLY',
  activation: {
    predecessorResearchId:
      'NAS100_M15_VOLATILITY_FEEDBACK_PERSISTENCE_EXPLORATORY_20260730',
    predecessorOutcomeAtFreeze: 'UNKNOWN_NOT_RUN',
    activateOnlyAfter:
      'fallback rank 4 has a frozen terminal stop/reject decision and no higher-ranked research candidate remains eligible',
    activationMustBeExternalAndRecorded: true,
    activationReadsPerformedByThisArtifact: false,
    autoActivation: false,
  },
  inheritedTrialDebt: {
    inherited: true,
    families: [
      'XAUUSD_VOLATILITY_COMPRESSION_BREAKOUT',
      'XAUUSD_FALSE_BREAK_REVERSION',
      'XAUUSD_LIQUIDITY_SWEEP',
      'XAUUSD_VWAP_REVERSION',
      'XAUUSD_OPENING_RANGE',
      'XAUUSD_MACRO_SHOCK',
      'XAUUSD_PROBABILITY_RANGE_SCALPER',
    ],
    materiallyNewInformation:
      'fixed ex-ante USD 10 price lattice plus repeated two-sided pinning before release; not a generic rolling-range compression, session breakout, sweep, VWAP, external event, or target-bucket table',
    overlapRisk:
      'release still contains a compression/breakout shape, so the fixed lattice and two-sided pin requirements are mandatory and all XAU family debt remains binding',
    trialDebtResetByNewName: false,
  },
  hypothesis: {
    mechanism:
      'Resting orders, barriers, and clustered discretionary attention can pin XAUUSD around a major USD 10 round number. A decisive closed M15 release followed by one exact bar that holds outside the pin radius may express stored imbalance.',
    causalChain:
      'prior exact M15 bars -> prior-only ATR14 -> fixed USD 10 lattice -> repeated two-sided pin -> closed release -> one closed exact hold -> next exact M15 candidate timestamp',
    nullAlternative:
      'events are sparse or concentrated, a half-offset lattice or generic compression control is equally strong, perturbations destroy identity, or verified costs remove the result',
    sessionClaim: 'NONE',
    clockClaim: 'LABEL_ORDER_ONLY',
  },
  input: {
    symbol: 'XAUUSD',
    timeframe: '15m',
    exactDeltaMs: 900000,
    halfOpen: {
      from: '2024-07-01T00:00:00.000Z',
      toExclusive: '2026-01-01T00:00:00.000Z',
    },
    designWindow: {
      from: '2024-07-01T00:00:00.000Z',
      toExclusive: '2025-07-01T00:00:00.000Z',
    },
    validationWindow: {
      from: '2025-07-01T00:00:00.000Z',
      toExclusive: '2026-01-01T00:00:00.000Z',
    },
    sealedFrom: '2026-01-01T00:00:00.000Z',
    sealedRule:
      '2026-and-later candle, price, row, OHLC, spread, signal, future-path, and outcome bytes must not be requested, opened, loaded, mapped, counted, or diagnosed; pre-existing full-manifest existence/hash metadata is known and cannot support an untouched-final-holdout claim',
    sealedMetadataStatus: {
      preExistingExistenceAndHashMetadataKnown: true,
      sealedCandleOrOutcomeBytesOpened: false,
      untouchedFinalHoldoutClaimAllowed: false,
    },
    frozenKnownHashes: {
      manifestSha256: 'NOT_USED_DIRECT_PRE_2026_PATH_ALLOWLIST',
      allowlistSha256: 'UNRESOLVED_NOT_READ_AT_PREREGISTRATION',
      seriesSha256: 'UNRESOLVED_NOT_READ_AT_PREREGISTRATION',
      freezeRule:
        'activation must write-once record the exact direct-path allowlist hash and projected pre-2026 series hash; once recorded they are immutable for this identity',
    },
    directPre2026ReadRoute: {
      manifestParsing: 'FORBIDDEN',
      reportParsing: 'FORBIDDEN',
      baseDirectory:
        'data/trading/historical_candles/XAUUSD/15m',
      allowedLabelMonths: [
        '2024-07',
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
        '2025-07',
        '2025-08',
        '2025-09',
        '2025-10',
        '2025-11',
        '2025-12',
      ],
      pathAdmission:
        'an external activation record must enumerate exact normalized files beneath baseDirectory whose filename identity maps one-to-one to the allowed label months; reject extra, missing, duplicate, redirected, or 2026-and-later paths before opening bytes',
      hashAdmission:
        'hash the normalized ordered path plus file-hash allowlist before candle projection, then hash the projected pre-2026 series; neither hash may be selected or changed from signal or outcome results',
    },
    metadataKnownBeforeThisArtifact: {
      observedRows: 35099,
      observedLabelMonths: 18,
      observedFailedRanges: 3,
      evidenceScope:
        'pre-existing full-manifest inventory metadata only; this artifact performs no verification read and opens no 2026 candle or outcome bytes',
    },
    requiredFields: ['time', 'open', 'high', 'low', 'close', 'spread'],
    forbiddenAlignment: [
      'session_filter',
      'weekday_filter',
      'hour_filter',
      'timezone_selector',
      'nearest_neighbor',
      'forward_fill',
      'resampling',
      'synthetic_candles',
    ],
    gapReset:
      'every non-exact M15 transition resets ATR, pin, release, confirmation, candidate, and cooldown state',
    failedRangeTreatment:
      'preserve all three records as unobserved; never fill or synthesize; any overlapping failed range without a later hash-complete replacement is an unclassified blocker',
    constantLabelShiftInvariant: true,
    numericContract: EXACT_NUMERIC_CONTRACT,
    timestampContract: STRICT_TIMESTAMP_CONTRACT,
    seriesHashSerialization: SERIES_HASH_SERIALIZATION_CONTRACT,
    atr14Contract: WILDER_ATR14_CONTRACT,
    priceTickContract: {
      tickSizeStatusAtFreeze: 'UNPROVEN_NO_READ',
      requiredBeforePhaseB: true,
      normalize:
        'priceTicks=Math.round(rawPrice/verifiedTickSize); require rawPrice===priceTicks*verifiedTickSize exactly or record one tick-grid violation',
      normalizationRoundingException:
        'Math.round is permitted only for the integer-tick projection above and never for an ATR ratio, distance, gate, or report-selected threshold',
      requiredOhlcGrid:
        'every structurally valid open, high, low, and close must reconstruct exactly from integer ticks',
      usd10StepTicks:
        'stepTicks=10/verifiedTickSize must be a positive integer exactly',
      evenWindowMedian:
        'sort integer close ticks ascending; medianTwiceTicks=sortedCloseTicks[3]+sortedCloseTicks[4] for the baseline 8-bar pin window',
      nearestLevel:
        'choose the USD 10 stepTicks multiple whose doubled tick distance from medianTwiceTicks is smallest',
      exactHalfTie:
        'if lower and upper USD 10 levels have equal doubled tick distance, choose the upper level toward positive infinity',
      levelPrice:
        'levelPrice=levelTicks*verifiedTickSize and must reconstruct exactly',
    },
  },
  phaseA: {
    permission: 'ONLY_AFTER_EXTERNAL_ACTIVATION',
    signalAccess: 'FORBIDDEN',
    outcomeAccess: 'FORBIDDEN',
    gates: {
      maximumInvalidTimeCount: 0,
      maximumOutsideFrozenRangeCount: 0,
      maximumDuplicateCount: 0,
      maximumOutOfOrderCount: 0,
      maximumOffGridCount: 0,
      maximumMissingRequiredFieldCount: 0,
      maximumInvalidOhlcGeometryCount: 0,
      minimumRows: 34000,
      minimumObservedCacheLabelMonths: 18,
      minimumExactConsecutiveM15Transitions: 32000,
      minimumCausalFeatureReadyRows: 24000,
      minimumPositiveSpreadFieldRate: 0.985,
      maximumFeatureCrossGapCount: 0,
      maximumUnclassifiedOverlappingFailedRanges: 0,
      maximumPriceTickGridViolationCount: 0,
      usd10StepTicksMustBePositiveInteger: true,
      openedSealedChunk: false,
    },
    denominators: {
      projectedRawRows:
        'all rows projected from the exact admitted direct-path allowlist whose recorded labels fall inside the frozen half-open interval after the allowlist and projected-series hashes have been write-once recorded; sealed candle bytes are never admitted',
      structuralErrorCounts:
        'projectedRawRows; each row is counted once per applicable structural error category',
      exactTransitionCount:
        'numerator is adjacent structurally valid row pairs whose integer epoch difference equals 900000 exactly; comparison population is max(structurallyValidRows-1,0), including pairs across gaps as non-exact',
      observedLabelMonths:
        'distinct raw cache-label YYYY-MM values represented by at least one structurally valid in-window row; no timezone reinterpretation',
      causalFeatureReadyRows:
        'numerator is structurally valid rows with finite prior-only ATR14 and a complete baseline pin window inside one exact segment; denominator is structurallyValidRows',
      positiveSpreadFieldRate:
        'numerator is structurally valid rows with finite spread>0; denominator is all structurallyValidRows before gap warmup',
      priceTickGridViolationCount:
        'evaluate open, high, low, and close for every structurally valid row; a row contributes one violation when any required price fails exact tick reconstruction',
      unclassifiedOverlappingFailedRanges:
        'denominator is all recorded failed ranges intersecting the frozen half-open interval; numerator is those without a later hash-complete replacement classification',
    },
    comparisonRule: EXACT_NUMERIC_CONTRACT,
    causalFeatureWarmup:
      'prior-only Wilder ATR14 and complete pin window inside one exact segment',
    failureStatus: 'STOP_DATA_CONTRACT',
  },
  phaseB: {
    permission: 'ONLY_IF_ALL_PHASE_A_GATES_PASS',
    outcomeAccess: 'FORBIDDEN',
    candidateOutcomeFieldsForbidden: [
      'candidateOpen',
      'candidateHigh',
      'candidateLow',
      'candidateClose',
      'candidateSpread',
      'futureReturn',
      'MFE',
      'MAE',
      'entryPrice',
      'exitPrice',
      'P/L',
      'PF',
      'winRate',
    ],
    parameters: XAUUSD_BASE_SIGNAL,
    constantLabelShiftTest: CONSTANT_LABEL_SHIFT_CONTRACT,
    formulas: {
      priorAtr14:
        'Wilder ATR14 through release index i-1 only; release bar i is excluded',
      pinWindow: 'exactly bars i-8 through i-1 inside one exact segment',
      pinLevel:
        'use input.priceTickContract: integer close ticks, medianTwiceTicks, nearest USD 10 stepTicks multiple, and upper-level exact-half-tie rule; no floating modulo or decimal rounding',
      pinRadius: '0.25*priorAtr14',
      pinnedCloses:
        'at least 6 of 8 closes have abs(close-level)<=pinRadius',
      twoSidedPin:
        'at least two pin-window bars touch or cross level and at least one close is below level and at least one close is above level',
      boundedPin:
        '(max pin high-min pin low)/priorAtr14<=2.50',
      releaseRange: 'high_i-low_i',
      releaseBodyToRange: 'abs(close_i-open_i)/(high_i-low_i)',
      releaseTrueRangeAtr: 'trueRange_i/priorAtr14',
      longRelease:
        'close_i>=level+0.50*priorAtr14 AND body/range>=0.65 AND TR/priorATR14>=1.00 AND (close_i-low_i)/(high_i-low_i)>=0.80',
      shortRelease:
        'close_i<=level-0.50*priorAtr14 AND body/range>=0.65 AND TR/priorATR14>=1.00 AND (high_i-close_i)/(high_i-low_i)>=0.80',
      longConfirmation:
        'bar i+1 exact; close_i+1>open_i+1; close_i+1>=level+pinRadius; close_i+1>level',
      shortConfirmation:
        'bar i+1 exact; close_i+1<open_i+1; close_i+1<=level-pinRadius; close_i+1<level',
      candidate:
        'timestamp i+2 only when i->i+1 and i+1->i+2 are exact M15; candidate OHLC and spread remain unread',
      cooldown:
        '16 exact candidate bars from the accepted candidate timestamp; any non-exact transition resets cooldown',
      longOutwardStop:
        'minimum raw low across the pin window minus 0.15*priorAtr14',
      shortOutwardStop:
        'maximum raw high across the pin window plus 0.15*priorAtr14',
      longStructureStopProxy:
        'releaseClose-(minimumPinWindowLow-0.15*priorAtr14)',
      shortStructureStopProxy:
        '(maximumPinWindowHigh+0.15*priorAtr14)-releaseClose',
    },
    gates: {
      minimumIndependentEvents: 160,
      minimumDesignEvents: 100,
      minimumValidationEvents: 45,
      minimumMinorityDirectionEvents: 60,
      minimumEventLabelMonths: 15,
      minimumDistinctUsd10Levels: 20,
      maximumSingleLevelShare: 0.12,
      maximumDirectionShare: 0.65,
      maximumSingleMonthShare: 0.12,
      maximumTopThreeMonthShare: 0.28,
      minimumStructureStopProxyAtr: 0.5,
      maximumStructureStopProxyAtr: 1.5,
      minimumEventsWithinRiskGeometryShare: 0.8,
      minimumPerturbationCountRatio: 0.65,
      maximumPerturbationCountRatio: 1.35,
      requiredSharedTimestampDirectionAgreement: 1,
      minimumPerturbationJaccard: 0.4,
      allEightPerturbationsRequired: true,
      constantLabelShiftIdentityAgreement: 1,
    },
    gateDenominators: {
      riskGeometry:
        'denominator is every baseline accepted event with finite priorAtr14 and finite directional structure-stop proxy; any accepted event lacking either value fails the risk-geometry gate; numerator is events with raw proxy/priorAtr14 in inclusive [0.50,1.50]',
      directionShare:
        'all baseline accepted independent events after cooldown',
      monthAndLevelShares:
        'all baseline accepted independent events after cooldown; use raw cache-label month and integer-tick USD 10 level identity',
      perturbationCountRatio:
        'perturbation accepted independent event count divided by baseline accepted independent event count using raw integer counts',
      perturbationJaccard:
        'intersection size divided by union size of exact candidate timestamp plus direction identities; empty union fails closed',
    },
    perturbations: XAUUSD_PERTURBATIONS,
    perturbationRule:
      'independently rebuild ATR, pin level, pin state, release, confirmation, candidate, risk proxy, and cooldown for exactly eight perturbations',
    noOutcomeDiagnosticControls: [
      'report fixed half-offset lattice levels 10*n+5 without selecting a grid',
    ],
    failureStatuses: [
      'STOP_SIGNAL_INSTABILITY',
      'STOP_RISK_GEOMETRY',
    ],
    rescueProhibition:
      'do not switch to USD 5 or USD 20 grids, add session/hour/weekday/direction filters, change pin radius/window/release after counts, or retune exits',
  },
  prePhaseCExecutionContract: {
    required: true,
    statusAtFreeze: 'UNPROVEN_NO_READ',
    requiredLineage: [
      'immutable source epoch and canonical-time mapping',
      'immutable snapshot hash and source identity',
      'resolved XAUUSD broker symbol',
      'point, tick size, tick value, volume minimum, and volume step',
      'spread field to USD price-unit conversion',
      'commission and slippage contract',
      'worst-one-rollover swap treatment for a possible four-hour hold',
      'v2_next_bar_open shared-kernel parity',
    ],
    missingAnyStatus: 'STOP_EXECUTION_CONTRACT',
    fallbackSpreadConversionAllowed: false,
  },
  phaseC: {
    permission:
      'ONLY_IF_PHASE_A_PHASE_B_RISK_GEOMETRY_AND_PRE_PHASE_C_EXECUTION_CONTRACT_ALL_PASS',
    initialStatus: 'NOT_RUN',
    evidenceLabel: 'EXPLORATORY_UNTRUSTED',
    noFinalHoldoutClaim: true,
    executionContract: PHASE_C_EXECUTION_CONTRACT,
    entry: {
      eventTimestamp:
        'the Phase B candidate timestamp i+2 is the entry-candle timestamp',
      rawEntryPrice: 'raw open of candidate candle i+2',
      referenceAtr:
        'the priorAtr14 frozen at release index i-1; never recompute it with release, confirmation, candidate, or future bars',
    },
    directionalOutwardStop: {
      longStop:
        'minimum raw low across the event pin window minus 0.15*referenceAtr',
      shortStop:
        'maximum raw high across the event pin window plus 0.15*referenceAtr',
      longRiskDistance: 'rawEntryPrice-longStop',
      shortRiskDistance: 'shortStop-rawEntryPrice',
      gate:
        'selected-direction riskDistance/referenceAtr must be inclusively within [0.50,1.50] on raw values or the event fails closed',
      longTarget: 'rawEntryPrice+targetR*longRiskDistance',
      shortTarget: 'rawEntryPrice-targetR*shortRiskDistance',
      outwardDirectionRequired: true,
    },
    timeExit:
      'maxHoldBars is 8 or 16; entry candle is bar 1; after that numbered bar closes, exit at the next exact M15 open',
    futureGapExclusion: PHASE_C_EXECUTION_CONTRACT.futureGapExclusion,
    gapHandling: PHASE_C_EXECUTION_CONTRACT.gapHandling,
    sameBarCollision: 'STOP_FIRST',
    candidates: XAUUSD_PHASE_C_CANDIDATES,
    candidateBudget: 4,
    costScenarios: [
      {
        id: 'BASELINE_VERIFIED_XAU_COST',
        effectiveSpreadPriceFormula:
          'max(verifiedActualEntryCandleSpreadPrice,0.25)',
        effectiveSpreadAppliedCount: 1,
        slippagePerSideUsd: 0.002,
        commission:
          'verified round-turn commission, applied exactly once',
        swap:
          'verified applicable rollover charge, applied only when the frozen broker rollover boundary is crossed',
      },
      {
        id: 'STRESS_VERIFIED_XAU_COST',
        effectiveSpreadPriceFormula:
          'max(1.5*verifiedActualEntryCandleSpreadPrice,0.35)',
        effectiveSpreadAppliedCount: 1,
        slippagePerSideUsd: 0.005,
        commission:
          'verified round-turn commission, applied exactly once',
        swap:
          'conservative verified one-rollover charge applied to every stress trade',
      },
    ],
    controls: [
      {
        id: 'SAME_EVENT_FIXED_LONG',
        comparisonClass: 'MATCHED_ACCEPTANCE_CONTROL',
        eventSource:
          'exact baseline accepted Phase B candidate timestamps after baseline cooldown',
        direction: 'LONG',
        entry:
          'same raw candidate open as the corresponding baseline event',
        stop:
          'rawEntryPrice minus the corresponding baseline strategy event accepted directional riskDistance; this mirrors risk magnitude and preserves the matched event set',
        exitAndCost:
          'run every one of the four frozen Phase C target/hold tuples under identical execution and cost contracts',
      },
      {
        id: 'SAME_EVENT_FIXED_SHORT',
        comparisonClass: 'MATCHED_ACCEPTANCE_CONTROL',
        eventSource:
          'exact baseline accepted Phase B candidate timestamps after baseline cooldown',
        direction: 'SHORT',
        entry:
          'same raw candidate open as the corresponding baseline event',
        stop:
          'rawEntryPrice plus the corresponding baseline strategy event accepted directional riskDistance; this mirrors risk magnitude and preserves the matched event set',
        exitAndCost:
          'run every one of the four frozen Phase C target/hold tuples under identical execution and cost contracts',
      },
      {
        id: 'SAME_EVENT_FIXED_SEED_RANDOM_DIRECTION',
        comparisonClass: 'MATCHED_ACCEPTANCE_CONTROL',
        eventSource:
          'exact baseline accepted Phase B candidate timestamps after baseline cooldown',
        direction:
          'one deterministic LONG/SHORT draw per event from the frozen seed in ascending candidate timestamp order',
        entry:
          'same raw candidate open as the corresponding baseline event',
        stop:
          'mirror the corresponding baseline strategy event accepted directional riskDistance outward from rawEntryPrice for the deterministic random side',
        exitAndCost:
          'run every one of the four frozen Phase C target/hold tuples under identical execution and cost contracts',
      },
      {
        id: 'HALF_OFFSET_LATTICE_10N_PLUS_5_FULL_PIPELINE',
        comparisonClass: 'INDEPENDENT_DESCRIPTIVE_CONTROL',
        eventSource:
          'independently rebuild the complete baseline pin/release/confirmation/cooldown pipeline with levels 10*n+5 USD; use the same tick normalization and upper half-tie rule translated to the half-offset lattice',
        direction: 'release direction',
        entry: 'raw open of its independently generated exact i+2 candidate',
        stop:
          'directional outward stop from its own pin-window extreme',
        exitAndCost:
          'run every frozen Phase C target/hold tuple under identical execution and cost contracts',
      },
      {
        id: 'GENERIC_8_BAR_COMPRESSION_RELEASE_IDENTICAL_RELEASE_CONFIRMATION',
        comparisonClass: 'INDEPENDENT_DESCRIPTIVE_CONTROL',
        eventSource:
          'independently require only 8-bar high-low<=2.50*priorAtr14; LONG release closes>=windowHigh+0.50*priorAtr14, SHORT release closes<=windowLow-0.50*priorAtr14; retain baseline release body, TR, close-location, exact confirmation, candidate, and cooldown rules',
        direction: 'release direction',
        entry: 'raw open of its independently generated exact i+2 candidate',
        stop:
          'LONG windowLow-0.15*referenceAtr; SHORT windowHigh+0.15*referenceAtr',
        exitAndCost:
          'run every frozen Phase C target/hold tuple under identical execution and cost contracts',
      },
      {
        id: 'RELEASE_WITHOUT_PIN',
        comparisonClass: 'INDEPENDENT_DESCRIPTIVE_CONTROL',
        eventSource:
          'independently use the baseline nearest USD 10 level and baseline release/confirmation/candidate/cooldown rules but omit pinned-close, two-sided-touch, and bounded-pin requirements',
        direction: 'release direction',
        entry: 'raw open of its independently generated exact i+2 candidate',
        stop:
          'directional outward stop from its preceding 8-bar window extreme',
        exitAndCost:
          'run every frozen Phase C target/hold tuple under identical execution and cost contracts',
      },
    ],
    seededRandomDirectionSeed:
      'XAUUSD_M15_ROUND_NUMBER_PIN_RELEASE_20260730_DIRECTION_SEED',
    controlComparisonRule:
      'acceptance lead gates use only MATCHED_ACCEPTANCE_CONTROL rows with the same baseline event timestamps; independent descriptive controls are reported but cannot satisfy or fail the matched-control lead gate',
    acceptance: {
      minimumValidationTrades: 45,
      minimumBaselineProfitFactor: 1.3,
      minimumBaselineNetRExclusive: 0,
      minimumStressProfitFactor: 1.15,
      minimumStressNetRExclusive: 0,
      requiredPositiveValidationSubwindows: [
        '2025-Q3',
        '2025-Q4',
      ],
      maximumDrawdownR: 12,
      requireTopFivePercentWinnerRemovedNetRPositive: true,
      strongestControlPopulation: 'MATCHED_ACCEPTANCE_CONTROL_ONLY',
      minimumProfitFactorLeadOverStrongestMatchedControl: 0.15,
      minimumAverageRLeadOverStrongestMatchedControl: 0.05,
    },
    outputRule:
      'output all four candidates and all controls; never save, rank, or publish only the best',
    finalistSelection: 'FORBIDDEN',
    noCandidateStatus: 'STOP_EXPLORATORY_NO_CANDIDATE',
    passMeaning:
      'potential research implementation only; no edge, holdout, Paper, Live, or trading claim',
  },
  us30Comparison: {
    rawCashComparison: 'FORBIDDEN',
    allowedDimensions: [
      'profitFactor',
      'averageR',
      'drawdownR',
      'costStress',
      'independentTradeCadence',
    ],
    selectionOverlappingUs30EvidenceCaveat: true,
  },
  frontendAfterPass: {
    allowedOnlyAfter:
      'Phase A, Phase B, risk geometry, execution lineage, and exploratory Phase C acceptance all pass under this exact identity',
    logicFile:
      'src/symbolCustom/logics/XauusdM15RoundNumberPinReleaseV1.js',
    requiredWiring: [
      'src/symbolCustom/registry.js',
      'src/config/defaultSymbolCustoms.js',
      'focused logic tests',
      'tests/symbol-custom-frontend-backtest-contract.test.js',
      'formal shared SymbolCustom backtest runner',
    ],
    defaultFlags: {
      enabled: false,
      paperEnabled: false,
      liveEnabled: false,
      allowLive: false,
      isPrimaryLive: false,
    },
    requiredEvidenceLabel: 'EXPLORATORY_UNTRUSTED',
    lifecycle: IMPLEMENTATION_LIFECYCLE_CONTRACT,
    sourceVisibilityDoesNotProvePersistenceOrBrowserVisibility: true,
  },
});

const PREREGISTRATION = deepFreeze({
  preregistrationId: PREREGISTRATION_ID,
  status: CONTRACT_STATUS,
  canonicalization: CANONICALIZATION,
  boundary: GLOBAL_BOUNDARY,
  supersededContractEvidence: PRE_DATA_AUDIT_REJECTED_HASHES,
  sharedContracts: {
    exactNumeric: EXACT_NUMERIC_CONTRACT,
    strictTimestamp: STRICT_TIMESTAMP_CONTRACT,
    seriesHashSerialization: SERIES_HASH_SERIALIZATION_CONTRACT,
    constantLabelShift: CONSTANT_LABEL_SHIFT_CONTRACT,
    wilderAtr14: WILDER_ATR14_CONTRACT,
    phaseCExecution: PHASE_C_EXECUTION_CONTRACT,
    implementationLifecycle: IMPLEMENTATION_LIFECYCLE_CONTRACT,
  },
  ordering: {
    fixedRanks: [4, 5],
    activationOrder: [
      FALLBACK_4.researchId,
      FALLBACK_5.researchId,
    ],
    parallelActivation: false,
    resultBasedReordering: 'FORBIDDEN',
    upstreamXtiOutcomeAtFreeze: UPSTREAM_XTI_OUTCOME,
  },
  fallbacks: [FALLBACK_4, FALLBACK_5],
  noOutcomeSelection: {
    phaseAOutcomeAccess: 'FORBIDDEN',
    phaseBOutcomeAccess: 'FORBIDDEN',
    phaseCOnlyAfterAllPrerequisites: true,
    bestOnlyOutput: 'FORBIDDEN',
    finalistSelection: 'FORBIDDEN',
    postOutcomeContractMutation: 'FORBIDDEN',
    stoppedIdentityParameterRescue: 'FORBIDDEN',
  },
  registrationPolicy: {
    contractOnlyIdentitiesExecutable: false,
    stoppedIdentitiesExecutable: false,
    implementationOnlyAfterOwnPass: true,
    paperOrLivePermission: false,
  },
});

const CANONICAL_JSON = stableStringify(PREREGISTRATION);
const CANONICAL_HASHES = deepFreeze({
  fallback4Sha256: sha256(stableStringify(FALLBACK_4)),
  fallback5Sha256: sha256(stableStringify(FALLBACK_5)),
  combinedSha256: sha256(CANONICAL_JSON),
});

if (require.main === module) {
  console.log(JSON.stringify({
    preregistrationId: PREREGISTRATION_ID,
    status: CONTRACT_STATUS,
    upstreamXtiOutcomeAtFreeze: UPSTREAM_XTI_OUTCOME,
    ranks: PREREGISTRATION.ordering.fixedRanks,
    researchIds: PREREGISTRATION.ordering.activationOrder,
    canonicalHashes: CANONICAL_HASHES,
    supersededCanonicalHashes: PRE_DATA_AUDIT_REJECTED_HASHES,
    sideEffects: 'NONE_CONTRACT_ONLY',
  }, null, 2));
}

module.exports = {
  PREREGISTRATION_ID,
  CONTRACT_STATUS,
  UPSTREAM_XTI_OUTCOME,
  CANONICALIZATION,
  PRE_DATA_AUDIT_REJECTED_HASHES,
  GLOBAL_BOUNDARY,
  EXACT_NUMERIC_CONTRACT,
  STRICT_TIMESTAMP_CONTRACT,
  SERIES_HASH_SERIALIZATION_CONTRACT,
  CONSTANT_LABEL_SHIFT_CONTRACT,
  WILDER_ATR14_CONTRACT,
  PHASE_C_EXECUTION_CONTRACT,
  IMPLEMENTATION_LIFECYCLE_CONTRACT,
  NAS100_BASE_SIGNAL,
  NAS100_PERTURBATIONS,
  NAS100_PHASE_C_CANDIDATES,
  FALLBACK_4,
  XAUUSD_BASE_SIGNAL,
  XAUUSD_PERTURBATIONS,
  XAUUSD_PHASE_C_CANDIDATES,
  FALLBACK_5,
  PREREGISTRATION,
  CANONICAL_JSON,
  CANONICAL_HASHES,
  stableStringify,
};
