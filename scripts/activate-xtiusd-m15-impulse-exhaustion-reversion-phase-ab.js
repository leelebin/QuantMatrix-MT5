'use strict';

const crypto = require('crypto');

const RESEARCH_ID =
  'XTIUSD_M15_IMPULSE_EXHAUSTION_REVERSION_EXPLORATORY_20260730';
const FLAWED_ACTIVATION_CONTRACT_KIND_V2 =
  'PHASE_AB_ACTIVATION_EXECUTOR_SEMANTICS_V2_INJECTED_ROWS_ONLY_NO_CHUNK_READER';
const CONTRACT_KIND =
  'POST_IMPLEMENTATION_AUDIT_REJECTED_DO_NOT_RUN_FORENSIC_LOCK';
const SYMBOL = 'XTIUSD';
const TIMEFRAME = '15m';
const EXPECTED_STEP_MS = 15 * 60 * 1000;
const XTIUSD_SPREAD_POINT_SIZE = 0.001;

const UPSTREAM_CONTRACT = Object.freeze({
  scriptPath: 'scripts/explore-xtiusd-m15-impulse-exhaustion-reversion.js',
  scriptSha256:
    '842606d1b632c3e541c00e4e9d633b9d35744648f147731f03ad51c925c43f5c',
  contractSha256:
    '9e734259829f5440b85fcc9b506042d1ba54b17f02e4cebe8b0f65db2158577b',
  manifestSha256:
    '29d2158794ad433cebd18ef7447779ab7d40cf7246f8d2d6e85ca5c34b317861',
});

const ACTIVATION_EVIDENCE = Object.freeze({
  orderedFallbackRank: 3,
  precedingResearchId:
    'USDCHF_M15_ACCEPTED_RANGE_BREAK_CONTINUATION_EXPLORATORY_20260730',
  precedingDecision: 'STOP_SIGNAL_INSTABILITY',
  precedingWriteOnceReportSha256:
    '7d3bdffc069df8ef629ef2d9e5ca13e163f7cbe087cfbf7202503a4e8628e460',
  precedingDecisionUsedOnlyToActivateFrozenRank:
    'The USDCHF result activates rank 3 and does not alter XTIUSD formulas, gates, windows, or perturbations.',
});

const WINDOWS = Object.freeze({
  preOutcome: Object.freeze({
    from: '2024-07-02T01:00:00.000Z',
    toExclusive: '2026-01-01T00:00:00.000Z',
  }),
  W0: Object.freeze({
    from: '2024-07-02T01:00:00.000Z',
    toExclusive: '2025-01-01T00:00:00.000Z',
  }),
  W1: Object.freeze({
    from: '2025-01-01T00:00:00.000Z',
    toExclusive: '2025-07-03T00:00:00.000Z',
  }),
  hardDataIslandBreak: Object.freeze({
    from: '2025-07-03T00:00:00.000Z',
    toExclusive: '2025-07-17T01:00:00.000Z',
  }),
  W2: Object.freeze({
    from: '2025-07-17T01:00:00.000Z',
    toExclusive: '2026-01-01T00:00:00.000Z',
  }),
  sealedFrom: '2026-01-01T00:00:00.000Z',
});

const REQUIRED_COVERED_RANGES = Object.freeze([
  Object.freeze({
    from: '2024-07-02T00:00:00.000Z',
    to: '2025-07-03T00:00:00.000Z',
  }),
  Object.freeze({
    from: '2025-07-17T00:00:00.000Z',
    to: '2026-07-18T00:00:00.000Z',
  }),
]);

const ALLOWED_PRE_2026_CHUNK_MONTHS = Object.freeze([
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
]);

const BASE_PARAMETERS = Object.freeze({
  atrPeriod: 14,
  priorMedianBars: 20,
  impulseBars: 4,
  minimumDirectionalBodyShare: 0.75,
  minimumImpulseNetAtr: 1.8,
  minimumPathEfficiency: 0.7,
  minimumImpulseMeanVolumeRatio: 1.4,
  minimumTerminalDirectionalCloseLocation: 0.8,
  minimumRejectionSweepAtr: 0.05,
  minimumRejectionRetraceAtr: 0.35,
  minimumRejectionOppositeCloseLocation: 0.65,
  minimumConfirmationMoveAtr: 0.1,
  stopBufferAtr: 0.1,
  minimumProvisionalRiskAtr: 0.4,
  maximumProvisionalRiskAtr: 1.5,
  maximumDecisionSpreadToProvisionalRisk: 0.15,
  cooldownBars: 16,
});

const PERTURBATIONS = Object.freeze([
  Object.freeze({
    id: 'impulse_bars_3',
    changedField: 'impulseBars',
    value: 3,
  }),
  Object.freeze({
    id: 'impulse_bars_5',
    changedField: 'impulseBars',
    value: 5,
  }),
  Object.freeze({
    id: 'minimum_impulse_atr_minus_10pct',
    changedField: 'minimumImpulseNetAtr',
    value: 1.62,
  }),
  Object.freeze({
    id: 'minimum_impulse_atr_plus_10pct',
    changedField: 'minimumImpulseNetAtr',
    value: 1.98,
  }),
  Object.freeze({
    id: 'impulse_volume_ratio_minus_10pct',
    changedField: 'minimumImpulseMeanVolumeRatio',
    value: 1.26,
  }),
  Object.freeze({
    id: 'impulse_volume_ratio_plus_10pct',
    changedField: 'minimumImpulseMeanVolumeRatio',
    value: 1.54,
  }),
  Object.freeze({
    id: 'rejection_retrace_atr_0_30',
    changedField: 'minimumRejectionRetraceAtr',
    value: 0.3,
  }),
  Object.freeze({
    id: 'rejection_retrace_atr_0_40',
    changedField: 'minimumRejectionRetraceAtr',
    value: 0.4,
  }),
]);

const PHASE_A_GATES = Object.freeze({
  minimumRows: 30000,
  minimumRowsPerWindow: 8000,
  requiredExactPreSealedChunkMonthCount: 18,
  invalidTimestampCount: 0,
  duplicateTimestampCount: 0,
  outOfOrderCount: 0,
  offGridCount: 0,
  missingRequiredFieldCount: 0,
  invalidOhlcGeometryCount: 0,
  minimumSpreadUsableRate: 0.98,
  minimumAtrUsableRate: 0.98,
  minimumExactTransitionShare: 0.985,
  minimumUsableRateAfterGapReset: 0.6,
  constantTimestampShiftMinutes: Object.freeze([-15, 15]),
  requiredShiftRowDirectionIdentity: 1,
});

const PHASE_B_GATES = Object.freeze({
  minimumIndependentExecutableEvents: 500,
  minimumEventsPerDirection: 150,
  minimumEventsPerWindow: 100,
  minimumEventMonths: 15,
  maximumSingleMonthEventShare: 0.15,
  maximumTopThreeMonthEventShare: 0.35,
  minimumEventsPreGapIsland: 100,
  minimumEventsPostGapIsland: 100,
  minimumBarsSinceGapBinsRepresented: 3,
  maximumSingleBarsSinceGapBinShare: 0.5,
  minimumRawConfirmationToExecutableRate: 0.5,
  perturbationsRequiredToPass: 8,
  perturbationCountRatioRange: Object.freeze([0.7, 1.3]),
  minimumPerturbationSharedDirectionAgreement: 0.9,
  minimumPerturbationExactTimestampJaccard: 0.55,
});

const BARS_SINCE_GAP_BINS = Object.freeze([
  Object.freeze({ id: '20_39', minimumInclusive: 20, maximumInclusive: 39 }),
  Object.freeze({ id: '40_79', minimumInclusive: 40, maximumInclusive: 79 }),
  Object.freeze({ id: '80_159', minimumInclusive: 80, maximumInclusive: 159 }),
  Object.freeze({
    id: '160_PLUS',
    minimumInclusive: 160,
    maximumInclusive: null,
    unboundedMaximum: true,
  }),
]);

const INPUT_FIELD_ALLOWLIST = Object.freeze([
  'time',
  'timestamp',
  'openTime',
  'epoch',
  'open',
  'high',
  'low',
  'close',
  'tickVolume',
  'tick_volume',
  'spreadPrice',
  'spread',
]);

const CANDIDATE_OUTPUT_ALLOWLIST = Object.freeze([
  'eventId',
  'candidateIndex',
  'candidateTime',
  'confirmationIndex',
  'segmentId',
  'barsSinceGap',
  'barsSinceGapBin',
  'month',
  'window',
  'impulseDirection',
  'direction',
  'atrReference',
  'priorTrueRangeMedian',
  'priorTickVolumeMedian',
  'directionalBodyShare',
  'impulseNetAtr',
  'pathEfficiency',
  'impulseMeanVolumeRatio',
  'terminalDirectionalCloseLocation',
  'rejectionSweepAtr',
  'rejectionRetraceAtr',
  'rejectionOppositeCloseLocation',
  'confirmationMoveAtr',
  'provisionalEntryPrice',
  'provisionalStopPrice',
  'provisionalRiskPrice',
  'provisionalRiskAtr',
  'decisionSpreadPrice',
  'decisionSpreadToProvisionalRisk',
]);

const OUTCOME_FIELD_PARTS = Object.freeze([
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
  'result',
]);

const OUTCOME_FIELD_EXACT = Object.freeze(['pf', 'pl', 'roi']);

const EXACT_FORMULAS = Object.freeze({
  trueRange:
    'segment offset 0: null; offsets >=1: max(high-low, abs(high-previousClose), abs(low-previousClose))',
  atrSeed:
    'Wilder ATR14: arithmetic mean of segment TR offsets 1..14 at offset 14; later ATR=(previousATR*13+currentTR)/14',
  priorMedians:
    'At impulse start i, median(TR[i-20..i-1]) and median(tickVolume[i-20..i-1]); earliest impulse offset is 21 so every TR is defined; even median is the mean of the two centre sorted values',
  warmup:
    'Impulse start requires segment offset >=21 and finite ATR at i-1 plus both 20-bar prior medians',
  directionalBodyShare:
    'sum(max(impulseSign*(close-open),0))/sum(abs(close-open))',
  impulseNetAtr:
    'abs(lastImpulseClose-preImpulseClose)/ATR_at_bar_before_impulse; preImpulseClose is passed explicitly',
  pathEfficiency:
    'abs(lastImpulseClose-preImpulseClose)/(abs(firstImpulseClose-preImpulseClose)+sum(abs(currentImpulseClose-previousImpulseClose)))',
  terminalCloseLocation:
    'bull=(close-low)/(high-low); bear=(high-close)/(high-low)',
  rejection:
    'bull sweep=(rejectionHigh-maxImpulseHigh)/ATR, retrace=(rejectionHigh-rejectionClose)/ATR, oppositeLocation=(high-close)/(high-low); bear mirrors around lows',
  confirmation:
    'bull move=(rejectionClose-confirmationClose)/ATR and confirmationHigh<=rejectionHigh; bear mirrors and confirmationLow>=rejectionLow',
  equality:
    'Every minimum boundary is raw-number inclusive >= and every maximum/no-new-extreme boundary is raw-number inclusive <=; no epsilon or pre-gate rounding is allowed',
  provisionalEntry:
    'confirmation close only; candidate OHLC and spread are forbidden',
  provisionalStop:
    'opposite-impulse stop beyond max/min of impulse and rejection by 0.10 ATR',
  spread:
    'positive finite decision spreadPrice is direct price; otherwise non-negative finite decision spread points times provisional diagnostic XTI point size 0.001; this does not claim broker lineage or Phase C geometry',
  rawConfirmationDenominator:
    'all structural confirmations with an exact next candidate timestamp; costRiskExecutable/rawConfirmation is computed before cooldown',
  independence:
    'after risk and cost pass, accept if segment changed or confirmationIndex-lastAcceptedConfirmationIndex>=16; any gap resets cooldown',
  eventTimestamp:
    'candidate time/index only; no candidate OHLC, spread, path, or result field may be read or emitted',
});

const SEMANTICS_V1_SHA256 =
  '2c891a1a85331c246284a9561538fcbbaec876bfa476f58a79d4e9728d7b5724';
const REJECTED_ACTIVATION_CONTRACT_V1_SHA256 =
  '31290aceeed0f8c5644bc10a2bd64f0033b9fcfd3c1b58d269d037ecd241c7f4';
const REJECTED_DECLARED_SEMANTICS_V2_SHA256 =
  '87fecb2a7039859c0f8b228ef1a98af7faae2778bd3a14c8c36a08833e18ccca';
const REJECTED_ACTIVATION_CONTRACT_V2_SHA256 =
  '8a6a5c22dcfbf5cb53cc0d135d3c72746400a180a97d838e85152d4ecae6d3b6';
const REJECTED_ACTIVATION_V2_SOURCE_SHA256 =
  'b2b3bd5bbe08bd8f0b8648a08797523ec60127b12890a4289ff9d204dd526938';
const REJECTED_ACTIVATION_V2_TEST_SHA256 =
  'c1dd0577860a6b7ca694292243bdbd4bb2580685aaa8bb61ba23a2b680266f22';

const POST_IMPLEMENTATION_SOURCE_AUDIT_BLOCKERS = Object.freeze([
  Object.freeze({
    id: 'writer_report_state_inconsistency',
    finding:
      'The writer accepted a report whose declared formalReportWritten state remained false after persistence.',
  }),
  Object.freeze({
    id: 'activation_receipts_attestational_and_missing_nas_predecessor',
    finding:
      'Activation receipts were caller attestations, and the ordered NAS predecessor decision was not byte-bound.',
  }),
  Object.freeze({
    id: 'chunk_receipts_unbound_to_source_bytes',
    finding:
      'Injected chunk receipts were not independently bound to source bytes by the executor.',
  }),
  Object.freeze({
    id: 'candidate_fields_overread_claim',
    finding:
      'The candidate-field boundary claimed timestamp-only access while candidate source projection permitted broader fields.',
  }),
  Object.freeze({
    id: 'permissive_time_parser',
    finding:
      'The timestamp parser accepted ambiguous or coercible representations instead of one exact frozen format.',
  }),
  Object.freeze({
    id: 'spread_text_conflict',
    finding:
      'The spread contract text conflicted with the implemented zero spreadPrice precedence.',
  }),
  Object.freeze({
    id: 'manifest_outcome_getter_before_audit',
    finding:
      'Manifest property access could invoke an outcome-bearing getter before the recursive prohibited-field audit.',
  }),
  Object.freeze({
    id: 'incomplete_outcome_blacklist',
    finding:
      'The prohibited outcome-name blacklist was incomplete and therefore could not substantiate a no-outcome claim.',
  }),
  Object.freeze({
    id: 'timestamp_shift_into_hard_island',
    finding:
      'A constant timestamp shift could move rows into the hard data island without a complete fail-closed proof.',
  }),
  Object.freeze({
    id: 'forged_perturbation_result',
    finding:
      'Perturbation summaries were not executor-source-bound and could be supplied or forged as trusted evidence.',
  }),
  Object.freeze({
    id: 'missing_executor_source_binding_and_final_decision',
    finding:
      'The executor/report did not bind its own source bytes and did not emit one frozen final decision.',
  }),
]);

const PUBLIC_ENTRYPOINT_LOCK_ERROR_CODE =
  'XTIUSD_POST_IMPLEMENTATION_AUDIT_REJECTED_DO_NOT_RUN';

const POST_IMPLEMENTATION_AUDIT_REJECTED_DO_NOT_RUN = Object.freeze({
  status: 'POST_IMPLEMENTATION_AUDIT_REJECTED_DO_NOT_RUN',
  decision: 'STOP_AUDIT_BOUNDARY_VIOLATION',
  researchId: RESEARCH_ID,
  recordKind: 'SOURCE_ONLY_FORENSIC_REJECTION_LOCK',
  previousDeclaredV2StatusRejected: 'ACTIVE_PRE_DATA_CONTRACT',
  sourceAuditCount: 2,
  sourceAuditBlockers: POST_IMPLEMENTATION_SOURCE_AUDIT_BLOCKERS,
  sealedMetadataEnumerationIncident: Object.freeze({
    occurred: true,
    category: 'SEALED_RESERVE_FILE_METADATA_ENUMERATION',
    observedMetadataOnly: Object.freeze([
      'sealed chunk file names',
      'sealed chunk compressed byte lengths',
      'sealed chunk last-write timestamps',
    ]),
    sealedChunkBytesOpened: false,
    candleRowsRead: false,
    outcomeValuesRead: false,
  }),
  noDataNoOutcomeBoundary: Object.freeze({
    sourceAndTestInspectionOnly: true,
    realMarketDataRowsReadForAudit: false,
    pnlOrFutureOutcomeReadForAudit: false,
    phaseAExecuted: false,
    phaseBExecuted: false,
    phaseCExecuted: false,
    formalReportWritten: false,
  }),
  publicEntrypointsPermanentlyDisabled: Object.freeze([
    'validateActivationReceipt',
    'runInjectedPhaseB',
    'executeInjectedPhaseAB',
    'buildPhaseABReport',
    'validatePhaseABReport',
    'writeOncePhaseABReport',
  ]),
  rejectedEvidenceHashes: Object.freeze({
    upstreamScriptSha256: UPSTREAM_CONTRACT.scriptSha256,
    upstreamContractSha256: UPSTREAM_CONTRACT.contractSha256,
    rejectedSemanticsV1Sha256: SEMANTICS_V1_SHA256,
    rejectedActivationV1Sha256: REJECTED_ACTIVATION_CONTRACT_V1_SHA256,
    rejectedDeclaredSemanticsV2Sha256:
      REJECTED_DECLARED_SEMANTICS_V2_SHA256,
    rejectedActivationV2Sha256: REJECTED_ACTIVATION_CONTRACT_V2_SHA256,
    rejectedActivationV2SourceSha256: REJECTED_ACTIVATION_V2_SOURCE_SHA256,
    rejectedActivationV2TestSha256: REJECTED_ACTIVATION_V2_TEST_SHA256,
  }),
  upstreamFrozenContractMutated: false,
  implementationOrResearchMayResume: false,
});

const PRE_DATA_AUDIT_REJECTED_DO_NOT_RUN = Object.freeze({
  status: 'PRE_DATA_AUDIT_REJECTED_DO_NOT_RUN',
  rejectedSemanticsId: 'XTIUSD_M15_PHASE_AB_SEMANTICS_V1',
  rejectedSemanticsV1Sha256: SEMANTICS_V1_SHA256,
  rejectedActivationContractV1Sha256:
    REJECTED_ACTIVATION_CONTRACT_V1_SHA256,
  rejectionRecordedBeforeAnyRealXtiRowRead: true,
  upstreamFrozenContractMutated: false,
  blockers: Object.freeze([
    'first_segment_true_range_and_atr_seed',
    'pre_impulse_anchor',
    'epsilon_and_pre_gate_rounding',
    'phase_a_denominators',
    'raw_confirmation_denominator',
    'hard_island_authorization',
    'strict_raw_numeric_types',
    'zero_spread_price_precedence',
    'chunk_and_byte_receipts',
    'recursive_prohibited_field_audit',
    'timestamp_shift_phase_assignment',
    'empty_ratio_semantics',
    'activation_byte_receipt',
  ]),
});

const SEMANTICS_V1 = Object.freeze({
  id: 'XTIUSD_M15_PHASE_AB_SEMANTICS_V1',
  sha256: SEMANTICS_V1_SHA256,
  status: PRE_DATA_AUDIT_REJECTED_DO_NOT_RUN.status,
});

const ACTIVATION_RECEIPT_CONTRACT = Object.freeze({
  receiptKind: 'USDCHF_PHASE_AB_WRITE_ONCE_BYTE_RECEIPT',
  reportByteSha256: ACTIVATION_EVIDENCE.precedingWriteOnceReportSha256,
  researchId: ACTIVATION_EVIDENCE.precedingResearchId,
  decision: ACTIVATION_EVIDENCE.precedingDecision,
  phaseCStatus: 'NOT_RUN',
  causalInputBoundaryMaintained: true,
  requiresPositiveIntegerReportByteLength: true,
  hashMustBeComputedFromReportBytesByFutureLoader: true,
  fieldsMustBeParsedFromSameReportBytesByFutureLoader: true,
});

const FLAWED_DECLARED_SEMANTICS_V2 = Object.freeze({
  schemaVersion: 2,
  supplementKind: 'XTIUSD_M15_PHASE_AB_SEMANTICS_V2',
  status: 'ACTIVE_PRE_DATA_CONTRACT',
  relationshipToUpstream:
    'Supplement only: it closes formulas omitted by the upstream frozen contract without replacing or mutating that FROZEN_CONTRACT.',
  supersedesRejectedPreDataAudit: PRE_DATA_AUDIT_REJECTED_DO_NOT_RUN,
  upstreamContractSha256: UPSTREAM_CONTRACT.contractSha256,
  upstreamScriptSha256: UPSTREAM_CONTRACT.scriptSha256,
  activationReceipt: ACTIVATION_RECEIPT_CONTRACT,
  atr: Object.freeze({
    method: 'WILDER_ATR',
    period: BASE_PARAMETERS.atrPeriod,
    seed: EXACT_FORMULAS.atrSeed,
    trueRange: EXACT_FORMULAS.trueRange,
    atrGateEligibleMinimumBarsSinceGap: 20,
    earliestImpulseBarsSinceGap: 21,
    resetAtEveryNonExactTransition: true,
    forceResetAcrossHardIsland: true,
  }),
  priorMedian: Object.freeze({
    bars: BASE_PARAMETERS.priorMedianBars,
    trueRangeSource: 'causal same-segment true ranges only',
    volumeSource:
      'strict finite non-negative tickVolume or tick_volume number only; generic volume is not a source',
    formula: EXACT_FORMULAS.priorMedians,
  }),
  featureFormulas: Object.freeze({
    directionalBodyShare: EXACT_FORMULAS.directionalBodyShare,
    impulseNetAtr: EXACT_FORMULAS.impulseNetAtr,
    pathEfficiency: EXACT_FORMULAS.pathEfficiency,
    terminalCloseLocation: EXACT_FORMULAS.terminalCloseLocation,
    rejection: EXACT_FORMULAS.rejection,
    confirmation: EXACT_FORMULAS.confirmation,
  }),
  equalityPolicy: EXACT_FORMULAS.equality,
  provisionalCostGeometry: Object.freeze({
    lineageStatus: 'UNVERIFIED_DIAGNOSTIC_ONLY',
    entry: EXACT_FORMULAS.provisionalEntry,
    stop: EXACT_FORMULAS.provisionalStop,
    spread: EXACT_FORMULAS.spread,
    spreadPointSize: XTIUSD_SPREAD_POINT_SIZE,
    phaseCGeometryClaimed: false,
  }),
  independence: EXACT_FORMULAS.independence,
  rawConfirmationDenominator: EXACT_FORMULAS.rawConfirmationDenominator,
  barsSinceGapBins: BARS_SINCE_GAP_BINS,
  authorizedRowWindows: Object.freeze(['W0', 'W1', 'W2']),
  requiredCoveredRanges: REQUIRED_COVERED_RANGES,
  allowedPre2026ChunkMonths: ALLOWED_PRE_2026_CHUNK_MONTHS,
  receiptBoundary: Object.freeze({
    manifestReceiptFields: Object.freeze([
      'sourceByteSha256',
      'sourceByteLength',
      'derivedFromSourceBytes',
    ]),
    chunkReceiptFields: Object.freeze([
      'monthKey',
      'sourceByteSha256',
      'sourceByteLength',
      'projectedRowsSha256',
      'projectedRowCount',
      'derivedFromSourceBytes',
    ]),
    injectedReceiptsRemainUnverifiedUntilFutureByteLoader: true,
  }),
  phaseAssignment: Object.freeze({
    constantTimestampShift: 'PHASE_A_DATA_CONTRACT',
    shiftFailureDecision: 'STOP_DATA_CONTRACT',
    phaseBAfterShiftFailure: 'NOT_RUN',
  }),
  emptyMetricPolicy:
    'Empty ratios, shares, Jaccard, and direction agreement are null and explicitly fail their gates.',
  perturbationEmptySetPolicy:
    'If baseline or perturbation is empty: count ratio, Jaccard, and shared direction agreement are null; pass=false.',
  candidateOutputAllowlist: CANDIDATE_OUTPUT_ALLOWLIST,
  inputFieldAllowlist: INPUT_FIELD_ALLOWLIST,
});

const computedRejectedDeclaredSemanticsV2Sha256 = sha256(
  canonicalJson(FLAWED_DECLARED_SEMANTICS_V2),
);
if (
  computedRejectedDeclaredSemanticsV2Sha256
  !== REJECTED_DECLARED_SEMANTICS_V2_SHA256
) {
  throw new Error('Rejected declared V2 semantics historical hash mismatch');
}

const SEMANTICS_V2 = Object.freeze({
  supplementKind: 'XTIUSD_M15_PHASE_AB_SEMANTICS_V2',
  status: POST_IMPLEMENTATION_AUDIT_REJECTED_DO_NOT_RUN.status,
  historicalDeclarationStatus:
    FLAWED_DECLARED_SEMANTICS_V2.status,
  rejectedDeclaredSemanticsV2Sha256:
    REJECTED_DECLARED_SEMANTICS_V2_SHA256,
  dispositionRecord: POST_IMPLEMENTATION_AUDIT_REJECTED_DO_NOT_RUN,
  receiptBoundary: FLAWED_DECLARED_SEMANTICS_V2.receiptBoundary,
});

const REPORT_TOP_LEVEL_FIELDS = Object.freeze([
  'schemaVersion',
  'reportKind',
  'researchId',
  'contractKind',
  'activationReceipt',
  'contracts',
  'inputIdentity',
  'phaseA',
  'phaseB',
  'accessBoundary',
]);

const PHASE_A_REPORT_FIELDS = Object.freeze([
  'status',
  'blockers',
  'metrics',
  'manifestMetadataAudit',
  'lineageStatus',
  'shiftChecks',
  'sourceChunkReaderUsed',
  'causalInputBoundaryMaintained',
]);

const PHASE_B_REPORT_FIELDS = Object.freeze([
  'status',
  'blockers',
  'baseline',
  'perturbations',
  'perturbationPassCount',
  'causalInputBoundaryMaintained',
  'phaseCExecuted',
]);

const REPORT_ACCESS_BOUNDARY_FIELDS = Object.freeze([
  'injectedRowsOnly',
  'manifestMetadataOnly',
  'sourceCandleChunksOpened',
  'candidateMarketFieldsRead',
  'causalInputBoundaryMaintained',
  'phaseCExecuted',
  'formalReportWritten',
  'reportWriteMode',
  'causalPhaseABOnly',
]);

const REPORT_CONTRACT_FIELDS = Object.freeze([
  'upstreamScriptSha256',
  'upstreamContractSha256',
  'rejectedSemanticsV1Sha256',
  'rejectedActivationContractV1Sha256',
  'semanticsV2Sha256',
  'activationContractSha256',
]);

const FLAWED_ACTIVATION_CONTRACT_V2 = Object.freeze({
  schemaVersion: 2,
  researchId: RESEARCH_ID,
  contractKind: FLAWED_ACTIVATION_CONTRACT_KIND_V2,
  symbol: SYMBOL,
  timeframe: TIMEFRAME,
  frozenAt: '2026-07-30',
  upstream: UPSTREAM_CONTRACT,
  rejectedPreDataAudit: PRE_DATA_AUDIT_REJECTED_DO_NOT_RUN,
  activationEvidence: ACTIVATION_EVIDENCE,
  activationReceiptContract: ACTIVATION_RECEIPT_CONTRACT,
  windows: WINDOWS,
  baseParameters: BASE_PARAMETERS,
  perturbations: PERTURBATIONS,
  phaseAGates: PHASE_A_GATES,
  phaseBGates: PHASE_B_GATES,
  barsSinceGapBins: BARS_SINCE_GAP_BINS,
  inputFieldAllowlist: INPUT_FIELD_ALLOWLIST,
  candidateOutputAllowlist: CANDIDATE_OUTPUT_ALLOWLIST,
  exactFormulas: EXACT_FORMULAS,
  semanticsSupplement: Object.freeze({
    id: FLAWED_DECLARED_SEMANTICS_V2.supplementKind,
    sha256: REJECTED_DECLARED_SEMANTICS_V2_SHA256,
    status: FLAWED_DECLARED_SEMANTICS_V2.status,
    mutatesUpstreamFrozenContract: false,
  }),
  inputIdentity: Object.freeze({
    byteReceipts:
      'Caller must inject manifestReceipt and sorted unique per-month chunkReceipts; no chunk path or reader is accepted.',
    projectedSeriesHash:
      'SHA256 of canonical JSON for the projected allowlisted candle rows.',
    rowMonthCoverage:
      'Every projected row month must have exactly one matching chunk receipt and every receipt month must contain projected rows.',
    sealedBoundary:
      'Only W0, W1, and W2 rows plus the exact frozen pre-2026 chunk-month set are authorized.',
  }),
  accessBoundary: Object.freeze({
    manifestMetadataMayBeInjected: true,
    manifestFileReaderExported: false,
    candleChunkReaderExported: false,
    pathInputAcceptedByExecutor: false,
    injectedRowsRequired: true,
    candidatePriceReadAllowed: false,
    causalMarketInputOnly: true,
    phaseCAllowed: false,
    formalReportWrittenByDefault: false,
  }),
  reportContract: Object.freeze({
    schemaVersion: 2,
    reportKind: 'XTIUSD_M15_PHASE_AB_NO_OUTCOME_WRITE_ONCE',
    writeMode: 'wx',
    requiredTopLevelFields: REPORT_TOP_LEVEL_FIELDS,
    requiredPhaseAFields: PHASE_A_REPORT_FIELDS,
    requiredPhaseBFields: PHASE_B_REPORT_FIELDS,
    requiredContractFields: REPORT_CONTRACT_FIELDS,
  }),
});

const computedRejectedActivationContractV2Sha256 = sha256(
  canonicalJson(FLAWED_ACTIVATION_CONTRACT_V2),
);
if (
  computedRejectedActivationContractV2Sha256
  !== REJECTED_ACTIVATION_CONTRACT_V2_SHA256
) {
  throw new Error('Rejected V2 activation contract historical hash mismatch');
}

const ACTIVATION_CONTRACT = Object.freeze({
  schemaVersion: 3,
  researchId: RESEARCH_ID,
  contractKind: CONTRACT_KIND,
  status: POST_IMPLEMENTATION_AUDIT_REJECTED_DO_NOT_RUN.status,
  decision: POST_IMPLEMENTATION_AUDIT_REJECTED_DO_NOT_RUN.decision,
  symbol: SYMBOL,
  timeframe: TIMEFRAME,
  rejectedPreDataAudit: PRE_DATA_AUDIT_REJECTED_DO_NOT_RUN,
  rejectedPostImplementationAudit:
    POST_IMPLEMENTATION_AUDIT_REJECTED_DO_NOT_RUN,
  semanticsSupplement: SEMANTICS_V2,
  rejectedHistoricalArtifacts: Object.freeze({
    semanticsV2: Object.freeze({
      declaredStatus: FLAWED_DECLARED_SEMANTICS_V2.status,
      sha256: REJECTED_DECLARED_SEMANTICS_V2_SHA256,
      currentDisposition:
        POST_IMPLEMENTATION_AUDIT_REJECTED_DO_NOT_RUN.status,
    }),
    activationContractV2: Object.freeze({
      sha256: REJECTED_ACTIVATION_CONTRACT_V2_SHA256,
      currentDisposition:
        POST_IMPLEMENTATION_AUDIT_REJECTED_DO_NOT_RUN.status,
    }),
  }),
  publicExecutionAllowed: false,
  publicReportBuildAllowed: false,
  publicReportValidationAllowed: false,
  publicReportWriteAllowed: false,
  formalReportWritten: false,
});

const ACTIVATION_CONTRACT_SHA256 = sha256(canonicalJson(ACTIVATION_CONTRACT));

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

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function normalizedFieldName(value) {
  return String(value).toLowerCase().replace(/[^a-z0-9]/g, '');
}

function isOutcomeField(field) {
  const normalized = normalizedFieldName(field);
  return OUTCOME_FIELD_EXACT.includes(normalized)
    || OUTCOME_FIELD_PARTS.some((part) => normalized.includes(part));
}

function assertNoOutcomeFields(value, location = 'root', seen = new WeakSet()) {
  if (!value || typeof value !== 'object') return;
  if (seen.has(value)) return;
  seen.add(value);
  Object.keys(value).forEach((key) => {
    if (isOutcomeField(key)) {
      throw new Error(`Forbidden outcome field at ${location}.${key}`);
    }
    assertNoOutcomeFields(value[key], `${location}.${key}`, seen);
  });
}

function firstDefined(object, keys) {
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(object, key)) return object[key];
  }
  return undefined;
}

function toEpoch(value) {
  if (value == null || value === '') return Number.NaN;
  if (Number.isFinite(Number(value))) {
    const numeric = Number(value);
    return numeric < 10_000_000_000 ? numeric * 1000 : numeric;
  }
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

function requireStrictFiniteNumber(value, location, { minimum = null } = {}) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`${location} must be a finite raw number`);
  }
  if (minimum != null && value < minimum) {
    throw new RangeError(`${location} must be >= ${minimum}`);
  }
  return value;
}

function optionalStrictFiniteNumber(
  object,
  field,
  location,
  { minimum = null } = {},
) {
  if (!Object.prototype.hasOwnProperty.call(object, field)) return null;
  return requireStrictFiniteNumber(
    object[field],
    `${location}.${field}`,
    { minimum },
  );
}

function projectInputCandle(candle = {}, rowIndex = -1) {
  assertNoOutcomeFields(candle, `rows[${rowIndex}]`);
  const location = `rows[${rowIndex}]`;
  const time = toEpoch(firstDefined(candle, ['time', 'timestamp', 'openTime', 'epoch']));
  const rawTickVolume = firstDefined(candle, ['tickVolume', 'tick_volume']);
  const tickVolume = requireStrictFiniteNumber(
    rawTickVolume,
    `${location}.tickVolume`,
    { minimum: 0 },
  );
  const projected = {
    time,
    open: requireStrictFiniteNumber(candle.open, `${location}.open`),
    high: requireStrictFiniteNumber(candle.high, `${location}.high`),
    low: requireStrictFiniteNumber(candle.low, `${location}.low`),
    close: requireStrictFiniteNumber(candle.close, `${location}.close`),
    tickVolume,
  };
  if (Object.prototype.hasOwnProperty.call(candle, 'spreadPrice')) {
    projected.spreadPrice = optionalStrictFiniteNumber(
      candle,
      'spreadPrice',
      location,
      { minimum: 0 },
    );
  }
  if (Object.prototype.hasOwnProperty.call(candle, 'spread')) {
    projected.spread = optionalStrictFiniteNumber(
      candle,
      'spread',
      location,
      { minimum: 0 },
    );
  }
  return projected;
}

function projectInjectedRows(rows) {
  if (!Array.isArray(rows)) throw new TypeError('Injected rows must be an array');
  return rows.map(projectInputCandle);
}

function resolveDecisionSpreadPrice(candle = {}) {
  const direct = candle.spreadPrice;
  if (typeof direct === 'number' && Number.isFinite(direct) && direct >= 0) {
    return direct;
  }
  const points = candle.spread;
  if (typeof points === 'number' && Number.isFinite(points) && points >= 0) {
    return points * XTIUSD_SPREAD_POINT_SIZE;
  }
  return null;
}

function normalizeManifestReceipt(receipt = {}) {
  validateExactKeys(receipt, [
    'sourceByteSha256',
    'sourceByteLength',
    'derivedFromSourceBytes',
  ], 'inputIdentity.manifestReceipt');
  assertNoOutcomeFields(receipt, 'inputIdentity.manifestReceipt');
  const sourceByteSha256 = String(receipt.sourceByteSha256 || '').toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(sourceByteSha256)) {
    throw new Error('manifestReceipt.sourceByteSha256 must be a SHA256');
  }
  if (!Number.isInteger(receipt.sourceByteLength) || receipt.sourceByteLength <= 0) {
    throw new Error('manifestReceipt.sourceByteLength must be a positive integer');
  }
  if (receipt.derivedFromSourceBytes !== true) {
    throw new Error('manifestReceipt must be marked derivedFromSourceBytes');
  }
  return {
    sourceByteSha256,
    sourceByteLength: receipt.sourceByteLength,
    derivedFromSourceBytes: true,
  };
}

function normalizeChunkReceipts(chunkReceipts) {
  if (!Array.isArray(chunkReceipts) || !chunkReceipts.length) {
    throw new Error('inputIdentity.chunkReceipts must be a non-empty array');
  }
  const normalized = chunkReceipts.map((receipt, index) => {
    validateExactKeys(receipt, [
      'monthKey',
      'sourceByteSha256',
      'sourceByteLength',
      'projectedRowsSha256',
      'projectedRowCount',
      'derivedFromSourceBytes',
    ], `inputIdentity.chunkReceipts[${index}]`);
    assertNoOutcomeFields(receipt, `inputIdentity.chunkReceipts[${index}]`);
    const monthKey = String(receipt?.monthKey || '');
    if (!ALLOWED_PRE_2026_CHUNK_MONTHS.includes(monthKey)) {
      throw new Error(`Unauthorized pre-2026 chunk month: ${monthKey}`);
    }
    const sourceByteSha256 =
      String(receipt?.sourceByteSha256 || '').toLowerCase();
    const projectedRowsSha256 =
      String(receipt?.projectedRowsSha256 || '').toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(sourceByteSha256)) {
      throw new Error(`Invalid source byte SHA256 at chunk receipt ${index}`);
    }
    if (!/^[a-f0-9]{64}$/.test(projectedRowsSha256)) {
      throw new Error(`Invalid projected rows SHA256 at chunk receipt ${index}`);
    }
    if (
      !Number.isInteger(receipt?.sourceByteLength)
      || receipt.sourceByteLength <= 0
    ) {
      throw new Error(`Invalid source byte length at chunk receipt ${index}`);
    }
    if (
      !Number.isInteger(receipt?.projectedRowCount)
      || receipt.projectedRowCount <= 0
    ) {
      throw new Error(`Invalid projected row count at chunk receipt ${index}`);
    }
    if (receipt?.derivedFromSourceBytes !== true) {
      throw new Error(`Chunk receipt ${index} is not byte-derived`);
    }
    return {
      monthKey,
      sourceByteSha256,
      sourceByteLength: receipt.sourceByteLength,
      projectedRowsSha256,
      projectedRowCount: receipt.projectedRowCount,
      derivedFromSourceBytes: true,
    };
  }).sort((left, right) => left.monthKey.localeCompare(right.monthKey));
  const uniqueMonths = new Set(normalized.map((row) => row.monthKey));
  if (uniqueMonths.size !== normalized.length) {
    throw new Error('Duplicate chunk receipt monthKey is forbidden');
  }
  return normalized;
}

function groupProjectedRowsByMonth(rows) {
  const grouped = new Map();
  rows.forEach((row, index) => {
    if (!Number.isFinite(row.time)) {
      throw new Error(`Projected row ${index} has invalid time`);
    }
    const monthKey = monthOf(row.time);
    if (!ALLOWED_PRE_2026_CHUNK_MONTHS.includes(monthKey)) {
      throw new Error(`Projected row month is not authorized: ${monthKey}`);
    }
    if (!grouped.has(monthKey)) grouped.set(monthKey, []);
    grouped.get(monthKey).push(row);
  });
  return grouped;
}

function buildInputIdentity(rows, inputIdentity = {}) {
  const manifestReceipt = normalizeManifestReceipt(
    inputIdentity.manifestReceipt,
  );
  const chunkReceipts = normalizeChunkReceipts(inputIdentity.chunkReceipts);
  const rowsByMonth = groupProjectedRowsByMonth(rows);
  const rowMonths = [...rowsByMonth.keys()].sort();
  const receiptMonths = chunkReceipts.map((receipt) => receipt.monthKey);
  if (canonicalJson(rowMonths) !== canonicalJson(receiptMonths)) {
    throw new Error('Projected row months and chunk receipt months differ');
  }
  chunkReceipts.forEach((receipt) => {
    const monthRows = rowsByMonth.get(receipt.monthKey);
    const actualProjectedRowsSha256 = sha256(canonicalJson(monthRows));
    if (receipt.projectedRowCount !== monthRows.length) {
      throw new Error(`Projected row count mismatch for ${receipt.monthKey}`);
    }
    if (receipt.projectedRowsSha256 !== actualProjectedRowsSha256) {
      throw new Error(`Projected rows hash mismatch for ${receipt.monthKey}`);
    }
  });
  const projectedSeriesSha256 = sha256(canonicalJson(rows));
  if (
    inputIdentity.expectedProjectedSeriesSha256
    && inputIdentity.expectedProjectedSeriesSha256 !== projectedSeriesSha256
  ) {
    throw new Error('Projected series hash mismatch');
  }
  return {
    manifestReceipt,
    manifestHashMatchesFrozen:
      manifestReceipt.sourceByteSha256 === UPSTREAM_CONTRACT.manifestSha256,
    chunkReceipts,
    chunkReceiptSetSha256: sha256(canonicalJson(chunkReceipts)),
    rowMonths,
    rowMonthReceiptCoverageExact: true,
    projectedSeriesSha256,
    receiptVerificationStatus:
      'STRUCTURE_AND_PROJECTED_ROWS_VERIFIED_SOURCE_BYTES_NOT_OPENED',
    rowCount: rows.length,
    firstTime: rows.length && Number.isFinite(rows[0].time)
      ? new Date(rows[0].time).toISOString()
      : null,
    lastTime: rows.length && Number.isFinite(rows[rows.length - 1].time)
      ? new Date(rows[rows.length - 1].time).toISOString()
      : null,
  };
}

function validateManifestMetadata(manifestMetadata = {}, inputIdentity = {}) {
  const blockers = [];
  if (manifestMetadata.schemaVersion !== 1) blockers.push('manifest_schema_version');
  if (manifestMetadata.symbol !== SYMBOL) blockers.push('manifest_symbol');
  if (manifestMetadata.timeframe !== TIMEFRAME) blockers.push('manifest_timeframe');
  if (!inputIdentity.manifestHashMatchesFrozen) blockers.push('manifest_hash_drift');
  const coveredRanges = Array.isArray(manifestMetadata.coveredRanges)
    ? manifestMetadata.coveredRanges
    : [];
  if (canonicalJson(coveredRanges) !== canonicalJson(REQUIRED_COVERED_RANGES)) {
    blockers.push('required_covered_ranges');
  }
  const authorizedChunkMonths =
    inputIdentity.chunkReceipts.map((receipt) => receipt.monthKey);
  if (
    canonicalJson(authorizedChunkMonths)
    !== canonicalJson(ALLOWED_PRE_2026_CHUNK_MONTHS)
  ) {
    blockers.push('exact_pre_2026_chunk_months');
  }
  if (!inputIdentity.rowMonthReceiptCoverageExact) {
    blockers.push('row_month_chunk_receipt_coverage');
  }
  return {
    metadataOnly: true,
    fileRead: false,
    schemaVersion: manifestMetadata.schemaVersion ?? null,
    symbol: manifestMetadata.symbol ?? null,
    timeframe: manifestMetadata.timeframe ?? null,
    coveredRanges,
    requiredCoveredRanges: REQUIRED_COVERED_RANGES,
    authorizedChunkMonths,
    exactAllowedPre2026ChunkMonths: ALLOWED_PRE_2026_CHUNK_MONTHS,
    sourceBytesOpenedByThisExecutor: false,
    receiptByteVerification:
      'FUTURE_REAL_LOADER_MUST_COMPUTE_SOURCE_BYTE_FIELDS',
    blockers,
    status: blockers.length ? 'STOP_MANIFEST_PRECHECK' : 'PASS_METADATA_PRECHECK',
  };
}

function rowGeometryValid(row) {
  if (
    !Number.isFinite(row.open)
    || !Number.isFinite(row.high)
    || !Number.isFinite(row.low)
    || !Number.isFinite(row.close)
  ) {
    return false;
  }
  return row.high >= row.low
    && row.high >= row.open
    && row.high >= row.close
    && row.low <= row.open
    && row.low <= row.close;
}

function signalSourceRowValid(row) {
  if (!rowGeometryValid(row)) return false;
  if (
    typeof row.tickVolume !== 'number'
    || !Number.isFinite(row.tickVolume)
    || row.tickVolume < 0
  ) return false;
  for (const field of ['spreadPrice', 'spread']) {
    if (
      Object.prototype.hasOwnProperty.call(row, field)
      && (
        typeof row[field] !== 'number'
        || !Number.isFinite(row[field])
        || row[field] < 0
      )
    ) return false;
  }
  return true;
}

function buildGapResetStructure(rows) {
  const segmentIdByIndex = [];
  const segmentOffsetByIndex = [];
  let segmentId = -1;
  let segmentOffset = 0;
  rows.forEach((row, index) => {
    const previousWindow = index > 0 ? windowOf(rows[index - 1]?.time) : null;
    const currentWindow = windowOf(row.time);
    const crossesHardIsland =
      previousWindow === 'W1' && currentWindow === 'W2';
    const isNewSegment = index === 0
      || !Number.isFinite(row.time)
      || !Number.isFinite(rows[index - 1]?.time)
      || row.time - rows[index - 1].time !== EXPECTED_STEP_MS
      || crossesHardIsland;
    if (isNewSegment) {
      segmentId += 1;
      segmentOffset = 0;
    } else {
      segmentOffset += 1;
    }
    segmentIdByIndex[index] = segmentId;
    segmentOffsetByIndex[index] = segmentOffset;
  });
  return {
    segmentIdByIndex,
    segmentOffsetByIndex,
    segmentCount: rows.length ? segmentId + 1 : 0,
  };
}

function sameSegment(structure, startIndex, endIndex) {
  return startIndex >= 0
    && endIndex >= startIndex
    && endIndex < structure.segmentIdByIndex.length
    && structure.segmentIdByIndex[startIndex]
      === structure.segmentIdByIndex[endIndex];
}

function trueRangeAt(rows, structure, index) {
  const row = rows[index];
  if (!rowGeometryValid(row)) return null;
  if (
    index === 0
    || structure.segmentIdByIndex[index] !== structure.segmentIdByIndex[index - 1]
  ) {
    return null;
  }
  const previousClose = rows[index - 1].close;
  if (!Number.isFinite(previousClose)) return null;
  return Math.max(
    row.high - row.low,
    Math.abs(row.high - previousClose),
    Math.abs(row.low - previousClose),
  );
}

function median(values) {
  if (!Array.isArray(values) || !values.length) return null;
  const sorted = values.filter(Number.isFinite).slice().sort((a, b) => a - b);
  if (sorted.length !== values.length) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}

function buildCausalIndicators(rows, structure = buildGapResetStructure(rows)) {
  const trueRanges = new Array(rows.length).fill(null);
  const atr = new Array(rows.length).fill(null);
  const priorTrueRangeMedian = new Array(rows.length).fill(null);
  const priorTickVolumeMedian = new Array(rows.length).fill(null);
  for (let index = 0; index < rows.length; index += 1) {
    trueRanges[index] = trueRangeAt(rows, structure, index);
    const offset = structure.segmentOffsetByIndex[index];
    if (offset === BASE_PARAMETERS.atrPeriod) {
      const segmentStart = index - offset;
      const seed = trueRanges.slice(segmentStart + 1, index + 1);
      atr[index] = seed.length === BASE_PARAMETERS.atrPeriod
        && seed.every(Number.isFinite)
        ? seed.reduce((sum, value) => sum + value, 0) / BASE_PARAMETERS.atrPeriod
        : null;
    } else if (
      offset > BASE_PARAMETERS.atrPeriod
      && Number.isFinite(atr[index - 1])
      && Number.isFinite(trueRanges[index])
    ) {
      atr[index] = (
        atr[index - 1] * (BASE_PARAMETERS.atrPeriod - 1)
        + trueRanges[index]
      ) / BASE_PARAMETERS.atrPeriod;
    }
    if (offset >= BASE_PARAMETERS.priorMedianBars + 1) {
      const from = index - BASE_PARAMETERS.priorMedianBars;
      const priorTr = trueRanges.slice(from, index);
      const priorVolumes = rows.slice(from, index).map((row) => row.tickVolume);
      priorTrueRangeMedian[index] = median(priorTr);
      priorTickVolumeMedian[index] = median(priorVolumes);
    }
  }
  return {
    trueRanges,
    atr,
    priorTrueRangeMedian,
    priorTickVolumeMedian,
  };
}

function ratio(numerator, denominator) {
  return Number.isFinite(numerator)
    && Number.isFinite(denominator)
    && denominator > 0
    ? numerator / denominator
    : null;
}

function gte(value, boundary) {
  return Number.isFinite(value)
    && Number.isFinite(boundary)
    && value >= boundary;
}

function lte(value, boundary) {
  return Number.isFinite(value)
    && Number.isFinite(boundary)
    && value <= boundary;
}

function candidateTimestampOnly(candidateRow = {}) {
  const time = toEpoch(firstDefined(candidateRow, ['time', 'timestamp', 'openTime', 'epoch']));
  return Number.isFinite(time) ? time : null;
}

function barCloseLocation(bar, direction) {
  const range = bar.high - bar.low;
  if (!(range > 0)) return null;
  return direction === 'BULL'
    ? (bar.close - bar.low) / range
    : (bar.high - bar.close) / range;
}

function mean(values) {
  if (!values.length || !values.every(Number.isFinite)) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function parametersFor(perturbation = null) {
  if (!perturbation) return { ...BASE_PARAMETERS };
  if (!PERTURBATIONS.some((row) => row.id === perturbation.id)) {
    throw new Error(`Unknown perturbation: ${perturbation.id}`);
  }
  return {
    ...BASE_PARAMETERS,
    [perturbation.changedField]: perturbation.value,
  };
}

function monthOf(epoch) {
  return Number.isFinite(epoch) ? new Date(epoch).toISOString().slice(0, 7) : null;
}

function windowOf(epoch) {
  if (!Number.isFinite(epoch)) return 'OUTSIDE_FROZEN_WINDOWS';
  const iso = new Date(epoch).toISOString();
  if (iso >= WINDOWS.W0.from && iso < WINDOWS.W0.toExclusive) return 'W0';
  if (iso >= WINDOWS.W1.from && iso < WINDOWS.W1.toExclusive) return 'W1';
  if (iso >= WINDOWS.W2.from && iso < WINDOWS.W2.toExclusive) return 'W2';
  if (
    iso >= WINDOWS.hardDataIslandBreak.from
    && iso < WINDOWS.hardDataIslandBreak.toExclusive
  ) {
    return 'HARD_DATA_ISLAND_BREAK';
  }
  return 'OUTSIDE_FROZEN_WINDOWS';
}

function barsSinceGapBin(value) {
  const match = BARS_SINCE_GAP_BINS.find(
    (bin) => (
      value >= bin.minimumInclusive
      && (
        bin.unboundedMaximum
        || value <= bin.maximumInclusive
      )
    ),
  );
  return match?.id || 'BELOW_WARMUP';
}

function selectAllowedCandidateFields(candidate) {
  return Object.fromEntries(
    CANDIDATE_OUTPUT_ALLOWLIST.map((key) => [key, candidate[key]]),
  );
}

function assertCandidateOutputAllowlist(candidate) {
  const keys = Object.keys(candidate).sort();
  const allowed = [...CANDIDATE_OUTPUT_ALLOWLIST].sort();
  if (canonicalJson(keys) !== canonicalJson(allowed)) {
    throw new Error('Candidate output fields differ from the frozen allowlist');
  }
  assertNoOutcomeFields(candidate, 'candidate');
  return candidate;
}

function buildRawConfirmationFromBars({
  preImpulseClose,
  impulseRows,
  rejectionBar,
  confirmationBar,
  candidateRow,
  candidateIndex,
  confirmationIndex,
  segmentId,
  barsSinceGap,
  atrReference,
  priorTrueRangeMedian,
  priorTickVolumeMedian,
  parameters = BASE_PARAMETERS,
}) {
  if (!Array.isArray(impulseRows) || impulseRows.length !== parameters.impulseBars) {
    return null;
  }
  if (
    !impulseRows.every(signalSourceRowValid)
    || !signalSourceRowValid(rejectionBar)
    || !signalSourceRowValid(confirmationBar)
    || typeof preImpulseClose !== 'number'
    || !Number.isFinite(preImpulseClose)
    || !(atrReference > 0)
    || !(priorTrueRangeMedian > 0)
    || !(priorTickVolumeMedian > 0)
  ) {
    return null;
  }
  const first = impulseRows[0];
  const last = impulseRows[impulseRows.length - 1];
  const signedNet = last.close - preImpulseClose;
  if (!Number.isFinite(signedNet) || signedNet === 0) return null;
  const impulseDirection = signedNet > 0 ? 'BULL' : 'BEAR';
  const sign = impulseDirection === 'BULL' ? 1 : -1;
  const totalBody = impulseRows.reduce(
    (sum, row) => sum + Math.abs(row.close - row.open),
    0,
  );
  const alignedBody = impulseRows.reduce(
    (sum, row) => sum + Math.max(sign * (row.close - row.open), 0),
    0,
  );
  const directionalBodyShare = ratio(alignedBody, totalBody);
  const impulseNetAtr = Math.abs(signedNet) / atrReference;
  const pathSteps = [
    Math.abs(first.close - preImpulseClose),
    ...impulseRows.slice(1).map(
      (row, index) => Math.abs(row.close - impulseRows[index].close),
    ),
  ];
  const pathEfficiency = ratio(Math.abs(signedNet), pathSteps.reduce(
    (sum, value) => sum + value,
    0,
  ));
  const impulseMeanVolumeRatio = ratio(
    mean(impulseRows.map((row) => row.tickVolume)),
    priorTickVolumeMedian,
  );
  const terminalDirectionalCloseLocation = barCloseLocation(last, impulseDirection);
  if (
    !gte(directionalBodyShare, parameters.minimumDirectionalBodyShare)
    || !gte(impulseNetAtr, parameters.minimumImpulseNetAtr)
    || !gte(pathEfficiency, parameters.minimumPathEfficiency)
    || !gte(
      impulseMeanVolumeRatio,
      parameters.minimumImpulseMeanVolumeRatio,
    )
    || !gte(
      terminalDirectionalCloseLocation,
      parameters.minimumTerminalDirectionalCloseLocation,
    )
  ) {
    return null;
  }

  const impulseHigh = Math.max(...impulseRows.map((row) => row.high));
  const impulseLow = Math.min(...impulseRows.map((row) => row.low));
  const rejectionRange = rejectionBar.high - rejectionBar.low;
  let rejectionSweepAtr;
  let rejectionRetraceAtr;
  let rejectionOppositeCloseLocation;
  let confirmationMoveAtr;
  let noNewExtreme;
  let provisionalStopPrice;
  let direction;
  if (impulseDirection === 'BULL') {
    rejectionSweepAtr = (rejectionBar.high - impulseHigh) / atrReference;
    rejectionRetraceAtr = (rejectionBar.high - rejectionBar.close) / atrReference;
    rejectionOppositeCloseLocation = rejectionRange > 0
      ? (rejectionBar.high - rejectionBar.close) / rejectionRange
      : null;
    confirmationMoveAtr = (
      rejectionBar.close - confirmationBar.close
    ) / atrReference;
    noNewExtreme = lte(confirmationBar.high, rejectionBar.high);
    provisionalStopPrice = Math.max(impulseHigh, rejectionBar.high)
      + parameters.stopBufferAtr * atrReference;
    direction = 'SHORT';
  } else {
    rejectionSweepAtr = (impulseLow - rejectionBar.low) / atrReference;
    rejectionRetraceAtr = (rejectionBar.close - rejectionBar.low) / atrReference;
    rejectionOppositeCloseLocation = rejectionRange > 0
      ? (rejectionBar.close - rejectionBar.low) / rejectionRange
      : null;
    confirmationMoveAtr = (
      confirmationBar.close - rejectionBar.close
    ) / atrReference;
    noNewExtreme = gte(confirmationBar.low, rejectionBar.low);
    provisionalStopPrice = Math.min(impulseLow, rejectionBar.low)
      - parameters.stopBufferAtr * atrReference;
    direction = 'LONG';
  }
  if (
    !gte(rejectionSweepAtr, parameters.minimumRejectionSweepAtr)
    || !gte(rejectionRetraceAtr, parameters.minimumRejectionRetraceAtr)
    || !gte(
      rejectionOppositeCloseLocation,
      parameters.minimumRejectionOppositeCloseLocation,
    )
    || !gte(confirmationMoveAtr, parameters.minimumConfirmationMoveAtr)
    || !noNewExtreme
  ) {
    return null;
  }

  const candidateTime = candidateTimestampOnly(candidateRow);
  if (!Number.isFinite(candidateTime)) return null;
  const candidateWindow = windowOf(candidateTime);
  if (!['W0', 'W1', 'W2'].includes(candidateWindow)) return null;
  const provisionalEntryPrice = confirmationBar.close;
  const provisionalRiskPrice = Math.abs(
    provisionalEntryPrice - provisionalStopPrice,
  );
  const provisionalRiskAtr = ratio(provisionalRiskPrice, atrReference);
  const decisionSpreadPrice = resolveDecisionSpreadPrice(confirmationBar);
  const decisionSpreadToProvisionalRisk = ratio(
    decisionSpreadPrice,
    provisionalRiskPrice,
  );
  const month = monthOf(candidateTime);
  const candidate = {
    eventId: `${new Date(candidateTime).toISOString()}|${direction}`,
    candidateIndex,
    candidateTime: new Date(candidateTime).toISOString(),
    confirmationIndex,
    segmentId,
    barsSinceGap,
    barsSinceGapBin: barsSinceGapBin(barsSinceGap),
    month,
    window: candidateWindow,
    impulseDirection,
    direction,
    atrReference,
    priorTrueRangeMedian,
    priorTickVolumeMedian,
    directionalBodyShare,
    impulseNetAtr,
    pathEfficiency,
    impulseMeanVolumeRatio,
    terminalDirectionalCloseLocation,
    rejectionSweepAtr,
    rejectionRetraceAtr,
    rejectionOppositeCloseLocation,
    confirmationMoveAtr,
    provisionalEntryPrice,
    provisionalStopPrice,
    provisionalRiskPrice,
    provisionalRiskAtr,
    decisionSpreadPrice,
    decisionSpreadToProvisionalRisk,
  };
  return assertCandidateOutputAllowlist(selectAllowedCandidateFields(candidate));
}

function scanRawConfirmations(
  rows,
  parameters = BASE_PARAMETERS,
  structure = buildGapResetStructure(rows),
  indicators = buildCausalIndicators(rows, structure),
) {
  const rawConfirmations = [];
  const requiredAfterImpulse = 3;
  for (
    let impulseStart = parameters.priorMedianBars + 1;
    impulseStart + parameters.impulseBars + requiredAfterImpulse - 1 < rows.length;
    impulseStart += 1
  ) {
    const rejectionIndex = impulseStart + parameters.impulseBars;
    const confirmationIndex = rejectionIndex + 1;
    const candidateIndex = confirmationIndex + 1;
    if (
      structure.segmentOffsetByIndex[impulseStart]
      < parameters.priorMedianBars + 1
    ) {
      continue;
    }
    if (!sameSegment(
      structure,
      impulseStart - parameters.priorMedianBars,
      candidateIndex,
    )) {
      continue;
    }
    const atrReference = indicators.atr[impulseStart - 1];
    const priorTrueRangeMedian =
      indicators.priorTrueRangeMedian[impulseStart];
    const priorTickVolumeMedian =
      indicators.priorTickVolumeMedian[impulseStart];
    const event = buildRawConfirmationFromBars({
      preImpulseClose: rows[impulseStart - 1].close,
      impulseRows: rows.slice(
        impulseStart,
        impulseStart + parameters.impulseBars,
      ),
      rejectionBar: rows[rejectionIndex],
      confirmationBar: rows[confirmationIndex],
      candidateRow: { time: rows[candidateIndex].time },
      candidateIndex,
      confirmationIndex,
      segmentId: structure.segmentIdByIndex[confirmationIndex],
      barsSinceGap: structure.segmentOffsetByIndex[candidateIndex],
      atrReference,
      priorTrueRangeMedian,
      priorTickVolumeMedian,
      parameters,
    });
    if (event) rawConfirmations.push(event);
  }
  return rawConfirmations;
}

function applyExecutabilityAndIndependence(
  rawConfirmations,
  parameters = BASE_PARAMETERS,
) {
  const diagnostics = {
    rawConfirmationCount: rawConfirmations.length,
    provisionalRiskExecutableCount: 0,
    costRiskExecutableCount: 0,
    cooldownRejectedCount: 0,
    invalidRiskCount: 0,
    invalidDecisionSpreadCount: 0,
  };
  const events = [];
  const lastAcceptedConfirmationBySegment = new Map();
  rawConfirmations.forEach((event) => {
    if (
      !gte(event.provisionalRiskAtr, parameters.minimumProvisionalRiskAtr)
      || !lte(event.provisionalRiskAtr, parameters.maximumProvisionalRiskAtr)
    ) {
      diagnostics.invalidRiskCount += 1;
      return;
    }
    diagnostics.provisionalRiskExecutableCount += 1;
    if (
      !(event.decisionSpreadPrice >= 0)
      || !lte(
        event.decisionSpreadToProvisionalRisk,
        parameters.maximumDecisionSpreadToProvisionalRisk,
      )
    ) {
      diagnostics.invalidDecisionSpreadCount += 1;
      return;
    }
    diagnostics.costRiskExecutableCount += 1;
    const previous = lastAcceptedConfirmationBySegment.get(event.segmentId);
    if (
      Number.isInteger(previous)
      && event.confirmationIndex - previous < parameters.cooldownBars
    ) {
      diagnostics.cooldownRejectedCount += 1;
      return;
    }
    events.push(event);
    lastAcceptedConfirmationBySegment.set(
      event.segmentId,
      event.confirmationIndex,
    );
  });
  diagnostics.independentExecutableCount = events.length;
  diagnostics.rawConfirmationToExecutableRate = rawConfirmations.length
    ? diagnostics.costRiskExecutableCount / rawConfirmations.length
    : null;
  return { events, diagnostics };
}

function increment(counter, key) {
  counter[key] = (counter[key] || 0) + 1;
}

function shares(counter, total) {
  if (!total) return null;
  return Object.fromEntries(
    Object.entries(counter).map(([key, count]) => [
      key,
      count / total,
    ]),
  );
}

function summarizeExecutableEvents(events, diagnostics) {
  const byDirection = {};
  const byWindow = {};
  const byMonth = {};
  const byBarsSinceGapBin = {};
  events.forEach((event) => {
    increment(byDirection, event.direction);
    increment(byWindow, event.window);
    increment(byMonth, event.month);
    increment(byBarsSinceGapBin, event.barsSinceGapBin);
  });
  const total = events.length;
  const monthCountsDescending = Object.values(byMonth).sort((a, b) => b - a);
  const barsSinceGapCountsDescending = Object.values(byBarsSinceGapBin)
    .sort((a, b) => b - a);
  return {
    ...diagnostics,
    eventCount: total,
    byDirection,
    byWindow,
    byMonth,
    byMonthShare: shares(byMonth, total),
    byBarsSinceGapBin,
    byBarsSinceGapBinShare: shares(byBarsSinceGapBin, total),
    eventMonthCount: Object.keys(byMonth).length,
    barsSinceGapBinCount: Object.keys(byBarsSinceGapBin).length,
    maximumSingleMonthEventShare: total
      ? (monthCountsDescending[0] || 0) / total
      : null,
    topThreeMonthEventShare: total
      ? monthCountsDescending.slice(0, 3).reduce((sum, value) => sum + value, 0)
        / total
      : null,
    maximumSingleBarsSinceGapBinShare: total
      ? (barsSinceGapCountsDescending[0] || 0) / total
      : null,
    preGapIslandCount: (byWindow.W0 || 0) + (byWindow.W1 || 0),
    postGapIslandCount: byWindow.W2 || 0,
  };
}

function buildSignalFunnel(rows, parameters = BASE_PARAMETERS) {
  const structure = buildGapResetStructure(rows);
  const indicators = buildCausalIndicators(rows, structure);
  const rawConfirmations = scanRawConfirmations(
    rows,
    parameters,
    structure,
    indicators,
  );
  const filtered = applyExecutabilityAndIndependence(
    rawConfirmations,
    parameters,
  );
  return {
    parameters: { ...parameters },
    rawConfirmations,
    events: filtered.events,
    summary: summarizeExecutableEvents(
      filtered.events,
      filtered.diagnostics,
    ),
  };
}

function eventIdentityMap(events, keyKind = 'timestamp') {
  return new Map(events.map((event) => {
    const key = keyKind === 'row'
      ? String(event.candidateIndex)
      : event.candidateTime;
    return [key, event.direction];
  }));
}

function compareEventSets(baselineEvents, perturbedEvents) {
  if (!baselineEvents.length || !perturbedEvents.length) {
    return {
      baselineCount: baselineEvents.length,
      perturbationCount: perturbedEvents.length,
      countRatio: null,
      exactTimestampJaccard: null,
      sharedDirectionAgreement: null,
      sharedTimestampCount: 0,
      emptySetFailClosed: true,
      pass: false,
      blockers: ['empty_event_set'],
    };
  }
  const baseline = eventIdentityMap(baselineEvents);
  const perturbed = eventIdentityMap(perturbedEvents);
  const baselineKeys = new Set(baseline.keys());
  const perturbedKeys = new Set(perturbed.keys());
  const shared = [...baselineKeys].filter((key) => perturbedKeys.has(key));
  const union = new Set([...baselineKeys, ...perturbedKeys]);
  const countRatio = perturbedEvents.length / baselineEvents.length;
  const exactTimestampJaccard = union.size ? shared.length / union.size : 0;
  const sharedDirectionAgreement = shared.length
    ? shared.filter((key) => baseline.get(key) === perturbed.get(key)).length
      / shared.length
    : null;
  const blockers = [];
  if (
    countRatio < PHASE_B_GATES.perturbationCountRatioRange[0]
    || countRatio > PHASE_B_GATES.perturbationCountRatioRange[1]
  ) blockers.push('count_ratio');
  if (
    exactTimestampJaccard
    < PHASE_B_GATES.minimumPerturbationExactTimestampJaccard
  ) blockers.push('timestamp_jaccard');
  if (
    !Number.isFinite(sharedDirectionAgreement)
    || sharedDirectionAgreement
      < PHASE_B_GATES.minimumPerturbationSharedDirectionAgreement
  ) blockers.push('direction_agreement');
  return {
    baselineCount: baselineEvents.length,
    perturbationCount: perturbedEvents.length,
    countRatio,
    exactTimestampJaccard,
    sharedDirectionAgreement,
    sharedTimestampCount: shared.length,
    emptySetFailClosed: false,
    pass: blockers.length === 0,
    blockers,
  };
}

function compareRowDirectionIdentity(leftEvents, rightEvents) {
  if (!leftEvents.length || !rightEvents.length) return null;
  const left = eventIdentityMap(leftEvents, 'row');
  const right = eventIdentityMap(rightEvents, 'row');
  const keys = new Set([...left.keys(), ...right.keys()]);
  if (!keys.size) return null;
  const identical = [...keys].filter(
    (key) => left.get(key) && left.get(key) === right.get(key),
  ).length;
  return identical / keys.size;
}

function shiftProjectedRows(rows, shiftMinutes) {
  return rows.map((row) => ({
    ...row,
    time: row.time + shiftMinutes * 60 * 1000,
  }));
}

function evaluatePhaseBGates(baseline, perturbationComparisons) {
  const summary = baseline.summary;
  const blockers = [];
  if (summary.eventCount < PHASE_B_GATES.minimumIndependentExecutableEvents) {
    blockers.push('minimum_independent_executable_events');
  }
  ['LONG', 'SHORT'].forEach((direction) => {
    if ((summary.byDirection[direction] || 0) < PHASE_B_GATES.minimumEventsPerDirection) {
      blockers.push(`minimum_events_${direction.toLowerCase()}`);
    }
  });
  ['W0', 'W1', 'W2'].forEach((window) => {
    if ((summary.byWindow[window] || 0) < PHASE_B_GATES.minimumEventsPerWindow) {
      blockers.push(`minimum_events_${window.toLowerCase()}`);
    }
  });
  if (summary.eventMonthCount < PHASE_B_GATES.minimumEventMonths) {
    blockers.push('minimum_event_months');
  }
  if (
    !Number.isFinite(summary.maximumSingleMonthEventShare)
    || summary.maximumSingleMonthEventShare
      > PHASE_B_GATES.maximumSingleMonthEventShare
  ) blockers.push('maximum_single_month_share');
  if (
    !Number.isFinite(summary.topThreeMonthEventShare)
    || summary.topThreeMonthEventShare
      > PHASE_B_GATES.maximumTopThreeMonthEventShare
  ) blockers.push('maximum_top_three_month_share');
  if (summary.preGapIslandCount < PHASE_B_GATES.minimumEventsPreGapIsland) {
    blockers.push('minimum_pre_gap_island_events');
  }
  if (summary.postGapIslandCount < PHASE_B_GATES.minimumEventsPostGapIsland) {
    blockers.push('minimum_post_gap_island_events');
  }
  if (
    summary.barsSinceGapBinCount
    < PHASE_B_GATES.minimumBarsSinceGapBinsRepresented
  ) blockers.push('minimum_bars_since_gap_bins');
  if (
    !Number.isFinite(summary.maximumSingleBarsSinceGapBinShare)
    || summary.maximumSingleBarsSinceGapBinShare
      > PHASE_B_GATES.maximumSingleBarsSinceGapBinShare
  ) blockers.push('maximum_single_bars_since_gap_bin_share');
  if (
    !Number.isFinite(summary.rawConfirmationToExecutableRate)
    || summary.rawConfirmationToExecutableRate
      < PHASE_B_GATES.minimumRawConfirmationToExecutableRate
  ) blockers.push('raw_confirmation_to_executable_rate');
  const perturbationPassCount = perturbationComparisons
    .filter((row) => row.pass).length;
  if (perturbationPassCount !== PHASE_B_GATES.perturbationsRequiredToPass) {
    blockers.push('perturbation_stability');
  }
  return {
    status: blockers.length ? 'STOP_SIGNAL_INSTABILITY' : 'PASS_PHASE_B',
    blockers,
    perturbationPassCount,
  };
}

function forensicRunInjectedPhaseB(rows) {
  const baseline = buildSignalFunnel(rows, parametersFor());
  const perturbations = PERTURBATIONS.map((perturbation) => {
    const funnel = buildSignalFunnel(rows, parametersFor(perturbation));
    return {
      id: perturbation.id,
      changedField: perturbation.changedField,
      value: perturbation.value,
      summary: funnel.summary,
      comparison: compareEventSets(baseline.events, funnel.events),
    };
  });
  const gate = evaluatePhaseBGates(
    baseline,
    perturbations.map((row) => row.comparison),
  );
  return {
    status: gate.status,
    blockers: gate.blockers,
    baseline: {
      summary: baseline.summary,
      events: baseline.events,
    },
    perturbations,
    perturbationPassCount: gate.perturbationPassCount,
    causalInputBoundaryMaintained: true,
    phaseCExecuted: false,
  };
}

function countRowsInWindow(rows, window) {
  return rows.filter((row) => {
    if (!Number.isFinite(row.time)) return false;
    const iso = new Date(row.time).toISOString();
    return iso >= window.from && iso < window.toExclusive;
  }).length;
}

function auditInjectedRows(rows, inputIdentity, manifestMetadata = {}) {
  let invalidTimestampCount = 0;
  let duplicateTimestampCount = 0;
  let outOfOrderCount = 0;
  let offGridCount = 0;
  let missingRequiredFieldCount = 0;
  let invalidOhlcGeometryCount = 0;
  let exactTransitionCount = 0;
  let transitionCount = 0;
  let spreadUsableCount = 0;
  const seen = new Set();
  rows.forEach((row, index) => {
    if (!Number.isFinite(row.time)) invalidTimestampCount += 1;
    else {
      if (seen.has(row.time)) duplicateTimestampCount += 1;
      seen.add(row.time);
      if (row.time % EXPECTED_STEP_MS !== 0) offGridCount += 1;
      if (index > 0 && Number.isFinite(rows[index - 1].time)) {
        transitionCount += 1;
        const delta = row.time - rows[index - 1].time;
        if (delta <= 0) outOfOrderCount += 1;
        if (delta === EXPECTED_STEP_MS) exactTransitionCount += 1;
      }
    }
    if (
      !Number.isFinite(row.open)
      || !Number.isFinite(row.high)
      || !Number.isFinite(row.low)
      || !Number.isFinite(row.close)
      || !Number.isFinite(row.tickVolume)
    ) missingRequiredFieldCount += 1;
    if (!rowGeometryValid(row)) invalidOhlcGeometryCount += 1;
    if (Number.isFinite(resolveDecisionSpreadPrice(row))) spreadUsableCount += 1;
  });
  const structure = buildGapResetStructure(rows);
  const indicators = buildCausalIndicators(rows, structure);
  const atrEligibleIndexes = rows
    .map((row, index) => ({ row, index }))
    .filter(({ index }) => (
      structure.segmentOffsetByIndex[index] >= BASE_PARAMETERS.priorMedianBars
    ));
  const atrUsableCount = atrEligibleIndexes.filter(
    ({ index }) => Number.isFinite(indicators.atr[index]),
  ).length;
  const featureUsableIndexes = rows
    .map((row, index) => ({ row, index }))
    .filter(({ index }) => (
      structure.segmentOffsetByIndex[index]
        >= BASE_PARAMETERS.priorMedianBars + 1
      && Number.isFinite(indicators.atr[index - 1])
      && Number.isFinite(indicators.priorTrueRangeMedian[index])
      && Number.isFinite(indicators.priorTickVolumeMedian[index])
    ));
  const featureUsableCount = featureUsableIndexes.length;
  const windowRows = {
    W0: countRowsInWindow(rows, WINDOWS.W0),
    W1: countRowsInWindow(rows, WINDOWS.W1),
    W2: countRowsInWindow(rows, WINDOWS.W2),
  };
  const metric = {
    rowCount: rows.length,
    invalidTimestampCount,
    duplicateTimestampCount,
    outOfOrderCount,
    offGridCount,
    missingRequiredFieldCount,
    invalidOhlcGeometryCount,
    exactTransitionShare: transitionCount
      ? exactTransitionCount / transitionCount
      : null,
    spreadUsableRate: rows.length ? spreadUsableCount / rows.length : null,
    atrUsableRate: atrEligibleIndexes.length
      ? atrUsableCount / atrEligibleIndexes.length
      : null,
    featureUsableCount,
    usableRateAfterGapReset: rows.length
      ? featureUsableCount / rows.length
      : null,
    segmentCount: structure.segmentCount,
    windowRows,
  };
  const manifest = validateManifestMetadata(manifestMetadata, inputIdentity);
  const baselineShiftFunnel = buildSignalFunnel(rows, parametersFor());
  const shiftChecks = PHASE_A_GATES.constantTimestampShiftMinutes.map(
    (shiftMinutes) => {
      const shifted = buildSignalFunnel(
        shiftProjectedRows(rows, shiftMinutes),
        parametersFor(),
      );
      return {
        shiftMinutes,
        rowDirectionIdentity: compareRowDirectionIdentity(
          baselineShiftFunnel.events,
          shifted.events,
        ),
      };
    },
  );
  const blockers = [...manifest.blockers];
  if (rows.length < PHASE_A_GATES.minimumRows) blockers.push('minimum_rows');
  Object.entries(windowRows).forEach(([window, count]) => {
    if (count < PHASE_A_GATES.minimumRowsPerWindow) {
      blockers.push(`minimum_rows_${window.toLowerCase()}`);
    }
  });
  [
    'invalidTimestampCount',
    'duplicateTimestampCount',
    'outOfOrderCount',
    'offGridCount',
    'missingRequiredFieldCount',
    'invalidOhlcGeometryCount',
  ].forEach((key) => {
    if (metric[key] !== PHASE_A_GATES[key]) blockers.push(key);
  });
  if (
    !Number.isFinite(metric.spreadUsableRate)
    || metric.spreadUsableRate < PHASE_A_GATES.minimumSpreadUsableRate
  ) {
    blockers.push('minimum_spread_usable_rate');
  }
  if (
    !Number.isFinite(metric.atrUsableRate)
    || metric.atrUsableRate < PHASE_A_GATES.minimumAtrUsableRate
  ) {
    blockers.push('minimum_atr_usable_rate');
  }
  if (
    !Number.isFinite(metric.exactTransitionShare)
    || metric.exactTransitionShare < PHASE_A_GATES.minimumExactTransitionShare
  ) {
    blockers.push('minimum_exact_transition_share');
  }
  if (
    !Number.isFinite(metric.usableRateAfterGapReset)
    || metric.usableRateAfterGapReset
      < PHASE_A_GATES.minimumUsableRateAfterGapReset
  ) blockers.push('minimum_usable_rate_after_gap_reset');
  if (shiftChecks.some(
    (row) => !Number.isFinite(row.rowDirectionIdentity)
      || row.rowDirectionIdentity
        !== PHASE_A_GATES.requiredShiftRowDirectionIdentity,
  )) blockers.push('constant_timestamp_shift_invariance');
  return {
    status: blockers.length ? 'STOP_DATA_CONTRACT' : 'PASS_PHASE_A',
    blockers: [...new Set(blockers)],
    metrics: metric,
    manifestMetadataAudit: manifest,
    lineageStatus: 'UNVERIFIED_PHASE_C_BLOCKED',
    shiftChecks,
    sourceChunkReaderUsed: false,
    causalInputBoundaryMaintained: true,
  };
}

function assertRowsInsideFrozenPreOutcome(rows) {
  const from = Date.parse(WINDOWS.preOutcome.from);
  const toExclusive = Date.parse(WINDOWS.preOutcome.toExclusive);
  rows.forEach((row, index) => {
    if (!Number.isFinite(row.time) || row.time < from || row.time >= toExclusive) {
      throw new Error(`Injected row ${index} is outside the frozen pre-outcome window`);
    }
    const authorizedWindow = windowOf(row.time);
    if (!['W0', 'W1', 'W2'].includes(authorizedWindow)) {
      throw new Error(
        `Injected row ${index} is inside the hard island or outside W0/W1/W2`,
      );
    }
  });
}

function validateExactKeys(value, expectedKeys, location) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${location} must be an object`);
  }
  const actual = Object.keys(value).sort();
  const expected = [...expectedKeys].sort();
  if (canonicalJson(actual) !== canonicalJson(expected)) {
    throw new Error(`${location} fields differ from the frozen schema`);
  }
}

function forensicValidateActivationReceipt(receipt = {}) {
  const expectedFields = [
    'receiptKind',
    'reportByteSha256',
    'reportByteLength',
    'hashComputedFromReportBytes',
    'fieldsParsedFromSameReportBytes',
    'researchId',
    'decision',
    'phaseCStatus',
    'causalInputBoundaryMaintained',
  ];
  validateExactKeys(receipt, expectedFields, 'activationReceipt');
  assertNoOutcomeFields(receipt, 'activationReceipt');
  if (receipt.receiptKind !== ACTIVATION_RECEIPT_CONTRACT.receiptKind) {
    throw new Error('Activation receipt kind mismatch');
  }
  if (
    receipt.reportByteSha256
    !== ACTIVATION_RECEIPT_CONTRACT.reportByteSha256
  ) throw new Error('Activation report byte hash mismatch');
  if (!Number.isInteger(receipt.reportByteLength) || receipt.reportByteLength <= 0) {
    throw new Error('Activation report byte length must be a positive integer');
  }
  if (receipt.hashComputedFromReportBytes !== true) {
    throw new Error('Activation hash must be computed from report bytes');
  }
  if (receipt.fieldsParsedFromSameReportBytes !== true) {
    throw new Error('Activation fields must be parsed from the same report bytes');
  }
  if (receipt.researchId !== ACTIVATION_RECEIPT_CONTRACT.researchId) {
    throw new Error('Activation research identity mismatch');
  }
  if (receipt.decision !== ACTIVATION_RECEIPT_CONTRACT.decision) {
    throw new Error('Activation decision mismatch');
  }
  if (receipt.phaseCStatus !== ACTIVATION_RECEIPT_CONTRACT.phaseCStatus) {
    throw new Error('Activation Phase C must be NOT_RUN');
  }
  if (receipt.causalInputBoundaryMaintained !== true) {
    throw new Error('Activation no-result boundary was not maintained');
  }
  return Object.freeze({ ...receipt });
}

function forensicExecuteInjectedPhaseAB({
  rows,
  inputIdentity,
  manifestMetadata,
  activationReceipt,
} = {}) {
  const suppliedKeys = Object.keys(arguments[0] || {});
  if (suppliedKeys.some((key) => normalizedFieldName(key).includes('path'))) {
    throw new Error('Path inputs are forbidden; inject projected source rows and hashes');
  }
  const frozenActivationReceipt =
    forensicValidateActivationReceipt(activationReceipt);
  const projectedRows = projectInjectedRows(rows);
  assertRowsInsideFrozenPreOutcome(projectedRows);
  const frozenInputIdentity = buildInputIdentity(projectedRows, inputIdentity);
  const phaseA = auditInjectedRows(
    projectedRows,
    frozenInputIdentity,
    manifestMetadata,
  );
  const phaseB = phaseA.status === 'PASS_PHASE_A'
    ? forensicRunInjectedPhaseB(projectedRows)
    : {
      status: 'NOT_RUN_PHASE_A_FAILED',
      blockers: ['phase_a_failed'],
      baseline: null,
      perturbations: [],
      perturbationPassCount: 0,
      causalInputBoundaryMaintained: true,
      phaseCExecuted: false,
    };
  return {
    researchId: RESEARCH_ID,
    contractKind: FLAWED_ACTIVATION_CONTRACT_KIND_V2,
    activationContractSha256: REJECTED_ACTIVATION_CONTRACT_V2_SHA256,
    semanticsV2Sha256: REJECTED_DECLARED_SEMANTICS_V2_SHA256,
    rejectedPreDataAudit: PRE_DATA_AUDIT_REJECTED_DO_NOT_RUN,
    activationReceipt: frozenActivationReceipt,
    inputIdentity: frozenInputIdentity,
    phaseA,
    phaseB,
    accessBoundary: {
      injectedRowsOnly: true,
      manifestMetadataOnly: true,
      sourceCandleChunksOpened: false,
      candidateMarketFieldsRead: false,
      causalInputBoundaryMaintained: true,
      phaseCExecuted: false,
      formalReportWritten: false,
    },
  };
}

function forensicBuildPhaseABReport(execution) {
  if (!execution || execution.researchId !== RESEARCH_ID) {
    throw new Error('Execution does not belong to the frozen XTIUSD identity');
  }
  const report = {
    schemaVersion: 2,
    reportKind: FLAWED_ACTIVATION_CONTRACT_V2.reportContract.reportKind,
    researchId: RESEARCH_ID,
    contractKind: FLAWED_ACTIVATION_CONTRACT_KIND_V2,
    activationReceipt: execution.activationReceipt,
    contracts: {
      upstreamScriptSha256: UPSTREAM_CONTRACT.scriptSha256,
      upstreamContractSha256: UPSTREAM_CONTRACT.contractSha256,
      rejectedSemanticsV1Sha256: SEMANTICS_V1_SHA256,
      rejectedActivationContractV1Sha256:
        REJECTED_ACTIVATION_CONTRACT_V1_SHA256,
      semanticsV2Sha256: REJECTED_DECLARED_SEMANTICS_V2_SHA256,
      activationContractSha256: REJECTED_ACTIVATION_CONTRACT_V2_SHA256,
    },
    inputIdentity: execution.inputIdentity,
    phaseA: execution.phaseA,
    phaseB: execution.phaseB,
    accessBoundary: {
      ...execution.accessBoundary,
      reportWriteMode: 'WRITE_ONCE_WX',
      causalPhaseABOnly: true,
    },
  };
  return forensicValidatePhaseABReport(report);
}

function forensicValidatePhaseABReport(report) {
  validateExactKeys(report, REPORT_TOP_LEVEL_FIELDS, 'report');
  validateExactKeys(report.contracts, REPORT_CONTRACT_FIELDS, 'report.contracts');
  validateExactKeys(report.phaseA, PHASE_A_REPORT_FIELDS, 'report.phaseA');
  validateExactKeys(report.phaseB, PHASE_B_REPORT_FIELDS, 'report.phaseB');
  validateExactKeys(
    report.accessBoundary,
    REPORT_ACCESS_BOUNDARY_FIELDS,
    'report.accessBoundary',
  );
  assertNoOutcomeFields(report, 'report');
  if (report.schemaVersion !== 2) throw new Error('Report schemaVersion mismatch');
  if (
    report.reportKind
    !== FLAWED_ACTIVATION_CONTRACT_V2.reportContract.reportKind
  ) {
    throw new Error('Report kind mismatch');
  }
  if (
    report.researchId !== RESEARCH_ID
    || report.contractKind !== FLAWED_ACTIVATION_CONTRACT_KIND_V2
  ) {
    throw new Error('Report identity mismatch');
  }
  forensicValidateActivationReceipt(report.activationReceipt);
  if (report.contracts.upstreamScriptSha256 !== UPSTREAM_CONTRACT.scriptSha256) {
    throw new Error('Report upstream script hash mismatch');
  }
  if (report.contracts.upstreamContractSha256 !== UPSTREAM_CONTRACT.contractSha256) {
    throw new Error('Report upstream contract hash mismatch');
  }
  if (
    report.contracts.semanticsV2Sha256
    !== REJECTED_DECLARED_SEMANTICS_V2_SHA256
  ) {
    throw new Error('Report rejected declared V2 semantics hash mismatch');
  }
  if (
    report.contracts.rejectedSemanticsV1Sha256 !== SEMANTICS_V1_SHA256
    || report.contracts.rejectedActivationContractV1Sha256
      !== REJECTED_ACTIVATION_CONTRACT_V1_SHA256
  ) throw new Error('Report rejected V1 audit hashes mismatch');
  if (
    report.contracts.activationContractSha256
    !== REJECTED_ACTIVATION_CONTRACT_V2_SHA256
  ) throw new Error('Report rejected V2 activation contract hash mismatch');
  if (
    report.phaseA.causalInputBoundaryMaintained !== true
    || report.phaseB.causalInputBoundaryMaintained !== true
    || report.phaseB.phaseCExecuted !== false
  ) throw new Error('Report causal Phase A/B boundary mismatch');
  return report;
}

function throwPostImplementationAuditLock(entrypoint) {
  const error = new Error(
    `${PUBLIC_ENTRYPOINT_LOCK_ERROR_CODE}: ${entrypoint} is permanently disabled`,
  );
  error.code = PUBLIC_ENTRYPOINT_LOCK_ERROR_CODE;
  error.status = POST_IMPLEMENTATION_AUDIT_REJECTED_DO_NOT_RUN.status;
  error.entrypoint = entrypoint;
  throw error;
}

function validateActivationReceipt() {
  return throwPostImplementationAuditLock('validateActivationReceipt');
}

function runInjectedPhaseB() {
  return throwPostImplementationAuditLock('runInjectedPhaseB');
}

function executeInjectedPhaseAB() {
  return throwPostImplementationAuditLock('executeInjectedPhaseAB');
}

function buildPhaseABReport() {
  return throwPostImplementationAuditLock('buildPhaseABReport');
}

function validatePhaseABReport() {
  return throwPostImplementationAuditLock('validatePhaseABReport');
}

function writeOncePhaseABReport() {
  return throwPostImplementationAuditLock('writeOncePhaseABReport');
}

const FORENSIC_TEST_ONLY = Object.freeze({
  status: POST_IMPLEMENTATION_AUDIT_REJECTED_DO_NOT_RUN.status,
  warning:
    'Synthetic source-only forensic helpers; never use with market data, manifests, chunks, outcomes, or formal reports.',
  validateActivationReceipt: forensicValidateActivationReceipt,
  runInjectedPhaseB: forensicRunInjectedPhaseB,
  executeInjectedPhaseAB: forensicExecuteInjectedPhaseAB,
  buildPhaseABReport: forensicBuildPhaseABReport,
  validatePhaseABReport: forensicValidatePhaseABReport,
});

module.exports = {
  RESEARCH_ID,
  CONTRACT_KIND,
  FLAWED_ACTIVATION_CONTRACT_KIND_V2,
  SYMBOL,
  TIMEFRAME,
  EXPECTED_STEP_MS,
  XTIUSD_SPREAD_POINT_SIZE,
  UPSTREAM_CONTRACT,
  ACTIVATION_EVIDENCE,
  WINDOWS,
  REQUIRED_COVERED_RANGES,
  ALLOWED_PRE_2026_CHUNK_MONTHS,
  BASE_PARAMETERS,
  PERTURBATIONS,
  PHASE_A_GATES,
  PHASE_B_GATES,
  BARS_SINCE_GAP_BINS,
  INPUT_FIELD_ALLOWLIST,
  CANDIDATE_OUTPUT_ALLOWLIST,
  EXACT_FORMULAS,
  PRE_DATA_AUDIT_REJECTED_DO_NOT_RUN,
  POST_IMPLEMENTATION_SOURCE_AUDIT_BLOCKERS,
  POST_IMPLEMENTATION_AUDIT_REJECTED_DO_NOT_RUN,
  PUBLIC_ENTRYPOINT_LOCK_ERROR_CODE,
  REJECTED_ACTIVATION_CONTRACT_V1_SHA256,
  REJECTED_DECLARED_SEMANTICS_V2_SHA256,
  REJECTED_ACTIVATION_CONTRACT_V2_SHA256,
  REJECTED_ACTIVATION_V2_SOURCE_SHA256,
  REJECTED_ACTIVATION_V2_TEST_SHA256,
  SEMANTICS_V1,
  SEMANTICS_V1_SHA256,
  ACTIVATION_RECEIPT_CONTRACT,
  FLAWED_DECLARED_SEMANTICS_V2,
  SEMANTICS_V2,
  REPORT_TOP_LEVEL_FIELDS,
  PHASE_A_REPORT_FIELDS,
  PHASE_B_REPORT_FIELDS,
  REPORT_ACCESS_BOUNDARY_FIELDS,
  REPORT_CONTRACT_FIELDS,
  FLAWED_ACTIVATION_CONTRACT_V2,
  ACTIVATION_CONTRACT,
  ACTIVATION_CONTRACT_SHA256,
  canonicalJson,
  sha256,
  isOutcomeField,
  assertNoOutcomeFields,
  projectInputCandle,
  projectInjectedRows,
  resolveDecisionSpreadPrice,
  normalizeManifestReceipt,
  normalizeChunkReceipts,
  groupProjectedRowsByMonth,
  buildInputIdentity,
  validateManifestMetadata,
  rowGeometryValid,
  signalSourceRowValid,
  buildGapResetStructure,
  trueRangeAt,
  median,
  buildCausalIndicators,
  gte,
  lte,
  candidateTimestampOnly,
  parametersFor,
  barsSinceGapBin,
  assertCandidateOutputAllowlist,
  buildRawConfirmationFromBars,
  scanRawConfirmations,
  applyExecutabilityAndIndependence,
  summarizeExecutableEvents,
  buildSignalFunnel,
  compareEventSets,
  compareRowDirectionIdentity,
  runInjectedPhaseB,
  auditInjectedRows,
  assertRowsInsideFrozenPreOutcome,
  validateActivationReceipt,
  executeInjectedPhaseAB,
  buildPhaseABReport,
  validatePhaseABReport,
  writeOncePhaseABReport,
  FORENSIC_TEST_ONLY,
};
