'use strict';

const TOOL_SOURCE_SHA256 =
  'e952e2e8a5c35e92445044f7baccf2cc8b68c89ad14071bdcd5235fadc82fd6c';

const MONTHS = [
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
];

const TERMINAL_REPORTS = [
  {
    rank: 1,
    receiptClass:
      'ACTIVATION_PREFLIGHT_BROADER_NO_OUTCOME_TERMINAL_REPORT',
    relativePath:
      'reports/nas100-m15-adaptive-trend-pullback-continuation-exploratory-20260730.json',
    sha256:
      'c09234cf67b6d9e4cb74cd4eca01766bb3c61ef1fbb938d9df3997ba71e277e7',
    expectedFields: [
      {
        path: ['researchId'],
        value:
          'NAS100_M15_ADAPTIVE_TREND_PULLBACK_CONTINUATION_EXPLORATORY_20260730',
      },
      { path: ['finalStatus'], value: 'STOP_SIGNAL_INSTABILITY' },
      { path: ['phaseA', 'status'], value: 'PASS_PHASE_A' },
      {
        path: ['phaseB', 'status'],
        value: 'STOP_SIGNAL_INSTABILITY',
      },
      { path: ['phaseC', 'status'], value: 'NOT_RUN' },
      {
        path: ['permissions', 'outcomeFieldsRead'],
        value: false,
      },
      {
        path: ['permissions', 'sealedBoundaryRead'],
        value: false,
      },
      { path: ['outcomeAudit', 'passed'], value: true },
      {
        path: ['outcomeAudit', 'phaseCOutcomeScope'],
        value: 'NOT_OPENED',
      },
    ],
  },
  {
    rank: 2,
    receiptClass:
      'ACTIVATION_PREFLIGHT_BROADER_NO_OUTCOME_TERMINAL_REPORT',
    relativePath:
      'reports/usdchf-m15-accepted-range-break-continuation-exploratory-20260730-phase-a-b.json',
    sha256:
      '7d3bdffc069df8ef629ef2d9e5ca13e163f7cbe087cfbf7202503a4e8628e460',
    expectedFields: [
      {
        path: ['researchId'],
        value:
          'USDCHF_M15_ACCEPTED_RANGE_BREAK_CONTINUATION_EXPLORATORY_20260730',
      },
      { path: ['finalStatus'], value: 'STOP_SIGNAL_INSTABILITY' },
      { path: ['phaseA', 'status'], value: 'PASS_DATA_CONTRACT' },
      {
        path: ['phaseB', 'status'],
        value: 'STOP_SIGNAL_INSTABILITY',
      },
      {
        path: ['phaseC', 'status'],
        value: 'NOT_RUN_PROHIBITED',
      },
      {
        path: ['governance', 'outcomesRead'],
        value: false,
      },
      {
        path: ['governance', 'candidateValuesRead'],
        value: false,
      },
      {
        path: ['governance', 'phaseCAllowedInThisArtifact'],
        value: false,
      },
      { path: ['phaseC', 'outcomesRead'], value: false },
    ],
  },
  {
    rank: 3,
    receiptClass: 'SPECIALIZED_NO_OUTCOME_TERMINAL_STOP_REPORT',
    relativePath:
      'reports/xtiusd-m15-impulse-exhaustion-reversion-exploratory-20260730-audit-stop.json',
    sha256:
      '470ca9965120e6117e9af6184029b1f05ef984ee66d40c11583b308a6f3d824f',
    expectedFields: [
      {
        path: ['researchId'],
        value:
          'XTIUSD_M15_IMPULSE_EXHAUSTION_REVERSION_EXPLORATORY_20260730',
      },
      {
        path: ['status'],
        value: 'POST_IMPLEMENTATION_AUDIT_REJECTED_DO_NOT_RUN',
      },
      {
        path: ['decision'],
        value: 'STOP_AUDIT_BOUNDARY_VIOLATION',
      },
      { path: ['phaseStatus', 'phaseA'], value: 'NOT_RUN' },
      { path: ['phaseStatus', 'phaseB'], value: 'NOT_RUN' },
      { path: ['phaseStatus', 'phaseC'], value: 'NOT_RUN' },
    ],
  },
  {
    rank: 4,
    receiptClass: 'SPECIALIZED_NO_OUTCOME_TERMINAL_STOP_REPORT',
    relativePath:
      'reports/nas100-m15-volatility-feedback-persistence-exploratory-20260730-data-contract-stop.json',
    sha256:
      '554bef662a58bb7c9c8be48f8b68656c67979e771a8d28f6212de8aca3c999d9',
    expectedFields: [
      {
        path: ['researchId'],
        value:
          'NAS100_M15_VOLATILITY_FEEDBACK_PERSISTENCE_EXPLORATORY_20260730',
      },
      {
        path: ['status'],
        value: 'PRE_DATA_AUDIT_REJECTED_DO_NOT_RUN',
      },
      {
        path: ['decision'],
        value:
          'STOP_DATA_CONTRACT:SEALED_MANIFEST_DEPENDENCY_AND_PRE2026_CHUNK_RECEIPT_MISSING',
      },
      { path: ['phaseStatus', 'phaseA'], value: 'NOT_RUN' },
      { path: ['phaseStatus', 'phaseB'], value: 'NOT_RUN' },
      { path: ['phaseStatus', 'phaseC'], value: 'NOT_RUN' },
    ],
  },
];

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

const INPUT_RECEIPT_CONTRACT = deepFreeze({
  schemaVersion: 1,
  contractId:
    'XAUUSD_M15_ROUND_NUMBER_PIN_RELEASE_STAGE_0_COMPRESSED_BYTE_RECEIPT_20260730',
  researchId:
    'XAUUSD_M15_ROUND_NUMBER_PIN_RELEASE_EXPLORATORY_20260730',
  rank: 5,
  preregistration: {
    preregistrationId:
      'ORDERED_FALLBACKS_4_5_CONTRACT_ONLY_PREREGISTRATION_20260730',
    activeFallback5ContractSha256:
      'be8119052d54ed4ef323200e90428c40ba239560f5fafa0ec98f530404c24db6',
    activeCombinedContractSha256:
      '03d3599ab4836dfea6acb23961f049337a85745f18d3f520b8c8fbc8e5daaab8',
  },
  toolSource: {
    relativePath:
      'scripts/bootstrap-xauusd-m15-round-number-pin-release-input-receipt.js',
    sha256: TOOL_SOURCE_SHA256,
    byteLength: 32969,
  },
  terminalReports: TERMINAL_REPORTS,
  chunkInput: {
    baseDirectory:
      'data/trading/historical_candles/XAUUSD/15m',
    months: MONTHS,
    fileNameContract: 'literal YYYY-MM plus .json.gz',
  },
  outputRelativePath:
    'reports/xauusd-m15-round-number-pin-release-exploratory-20260730-input-receipt.json',
  terminalStatus:
    'COMPRESSED_BYTE_RECEIPT_FROZEN_PHASE_A_STILL_BLOCKED',
  unresolvedPrerequisites: {
    failedRangeReplacementLedger:
      'UNRESOLVED_NO_INDEPENDENT_REPLACEMENT_LEDGER',
    independentResearchPriceQuantumTickAttestation:
      'UNRESOLVED_NO_INDEPENDENT_ATTESTATION',
    projectedSeries:
      'NOT_BUILT_NOT_HASHED',
  },
  phaseStatus: {
    phaseA: 'NOT_RUN',
    phaseB: 'NOT_RUN',
    phaseC: 'NOT_RUN',
  },
  claimBoundary: {
    edgeClaimed: false,
    profitabilityClaimed: false,
    executableLogicClaimed: false,
    frontendVisibilityClaimed: false,
    backtestEligibilityClaimed: false,
    paperOrLiveEligibilityClaimed: false,
  },
});

module.exports = {
  TOOL_SOURCE_SHA256,
  INPUT_RECEIPT_CONTRACT,
};
