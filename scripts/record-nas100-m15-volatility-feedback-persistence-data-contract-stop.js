const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const RESEARCH_ID =
  'NAS100_M15_VOLATILITY_FEEDBACK_PERSISTENCE_EXPLORATORY_20260730';
const TERMINATION_ID =
  'NAS100_M15_VOLATILITY_FEEDBACK_PERSISTENCE_PRE_DATA_CONTRACT_STOP_20260730';
const STATUS = 'PRE_DATA_AUDIT_REJECTED_DO_NOT_RUN';
const DECISION =
  'STOP_DATA_CONTRACT:SEALED_MANIFEST_DEPENDENCY_AND_PRE2026_CHUNK_RECEIPT_MISSING';
const DEFAULT_REPORT_PATH = path.resolve(
  __dirname,
  '..',
  'reports',
  'nas100-m15-volatility-feedback-persistence-exploratory-20260730-data-contract-stop.json'
);

const PREREGISTRATION_EVIDENCE = Object.freeze({
  preregistrationId:
    'ORDERED_FALLBACKS_4_5_CONTRACT_ONLY_PREREGISTRATION_20260730',
  activeFallback4ContractSha256:
    '092896706b109b24348e8ff2c4f71cb60ce9f35a393888092117a3830eee990e',
  activeCombinedContractSha256:
    '03d3599ab4836dfea6acb23961f049337a85745f18d3f520b8c8fbc8e5daaab8',
  conditionallyEligibleRank5ResearchId:
    'XAUUSD_M15_ROUND_NUMBER_PIN_RELEASE_EXPLORATORY_20260730',
  activeFallback5ContractSha256:
    'be8119052d54ed4ef323200e90428c40ba239560f5fafa0ec98f530404c24db6',
  supersededFallback4ContractSha256:
    '45e8b5b507b5640d9c30cec1c057a3d2217edeec5b2352d57413d41be3593cd2',
  supersededCombinedContractSha256:
    'e06daf28c30bc93b439e841400813aaab4b8a4369d4cece252f8069e234be120',
  frozenLegacySeriesSha256:
    'f8102d5da02b50c5c17d4b193ee82e967b3de5463492e6a08b53998c3a13317f',
});

const TERMINATION_CONTRACT = Object.freeze({
  schemaVersion: 1,
  terminationId: TERMINATION_ID,
  researchId: RESEARCH_ID,
  status: STATUS,
  decision: DECISION,
  stoppedBeforeMarketDataExecution: true,
  blockers: Object.freeze([
    Object.freeze({
      id: 'SEALED_MANIFEST_DEPENDENCY',
      evidence:
        'The rank-4 contract requires a full manifest byte hash but does not define how to reverify it without touching post-seal metadata; the ambiguity cannot be resolved safely after freeze.',
    }),
    Object.freeze({
      id: 'PRE2026_COMPRESSED_CHUNK_RECEIPT_MISSING',
      evidence:
        'The frozen loader and activation evidence do not bind the 30 pre-2026 paths to immutable per-gzip byte lengths and SHA-256 receipts before decompression.',
    }),
    Object.freeze({
      id: 'LEGACY_REPORT_NOT_A_SAFE_ACTIVATION_RECEIPT',
      evidence:
        'The prior no-outcome report contains post-seal failed-range metadata and no per-gzip byte digest, so it cannot be consumed as a pre-2026-only activation receipt.',
    }),
    Object.freeze({
      id: 'LEGACY_SERIES_SERIALIZER_NOT_FROZEN_IN_ORIGINAL_IDENTITY',
      evidence:
        'A projected-series hash was known, but the original rank-4 contract did not freeze the exact serializer required to reproduce and verify it safely.',
    }),
  ]),
  accessIncident: Object.freeze({
    observed:
      'A source-first read-only metadata audit searched the legacy no-outcome report and discovered that it carries post-seal failed-range metadata.',
    consequence:
      'The rank-4 identity is stopped rather than weakening or retrospectively changing its sealed-label contract.',
  }),
  explicitlyNotAccessed: Object.freeze([
    'NAS100 gzip candle chunk bytes for this rank-4 identity',
    '2026 decompressed candle rows',
    '2026 OHLC fields',
    '2026 spread fields',
    '2026 signals',
    'future returns',
    'profit or loss',
    'profit factor',
    'MFE or MAE',
    'entry or exit prices',
    'Phase C replay results',
    'database state',
    'runtime state',
  ]),
  phaseStatus: Object.freeze({
    phaseA: 'NOT_RUN',
    phaseB: 'NOT_RUN',
    phaseC: 'NOT_RUN',
  }),
  implementationDisposition: Object.freeze({
    executableLogicGenerated: false,
    registryEntryAdded: false,
    defaultDraftAdded: false,
    frontendVisibilityClaimed: false,
    backtestEligibilityClaimed: false,
  }),
  preregistrationEvidence: PREREGISTRATION_EVIDENCE,
  identityDisposition: 'PERMANENTLY_STOPPED_NO_RESCUE',
  nextStep:
    'XAUUSD_M15_ROUND_NUMBER_PIN_RELEASE_EXPLORATORY_20260730 at contract be8119052d54ed4ef323200e90428c40ba239560f5fafa0ec98f530404c24db6 becomes eligible only if external evidence verifies and records that no higher-ranked identity remains eligible; this stop artifact does not auto-activate rank 5. Do not rename, retune, implement, or backtest this rank-4 identity.',
});

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    return Object.keys(value)
      .sort()
      .reduce((result, key) => {
        result[key] = canonicalize(value[key]);
        return result;
      }, {});
  }
  return value;
}

function canonicalJson(value) {
  return JSON.stringify(canonicalize(value));
}

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

const TERMINATION_CONTRACT_SHA256 = sha256(canonicalJson(TERMINATION_CONTRACT));

function validateExactKeys(value, expectedKeys, location) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${location} must be an object`);
  }
  if (
    canonicalJson(Object.keys(value).sort())
    !== canonicalJson([...expectedKeys].sort())
  ) {
    throw new Error(`${location} fields differ from the frozen schema`);
  }
}

function buildStopReport() {
  return {
    schemaVersion: 1,
    reportKind: 'PRE_DATA_CONTRACT_STOP_WRITE_ONCE',
    terminationId: TERMINATION_ID,
    researchId: RESEARCH_ID,
    status: STATUS,
    decision: DECISION,
    terminationContractSha256: TERMINATION_CONTRACT_SHA256,
    stoppedBeforeMarketDataExecution:
      TERMINATION_CONTRACT.stoppedBeforeMarketDataExecution,
    blockers: TERMINATION_CONTRACT.blockers.map((blocker) => ({ ...blocker })),
    accessIncident: { ...TERMINATION_CONTRACT.accessIncident },
    accessBoundary: {
      explicitlyNotAccessed: [...TERMINATION_CONTRACT.explicitlyNotAccessed],
      marketOrResultValuesUsedForDecision: false,
      causalResearchExecutionStarted: false,
    },
    phaseStatus: { ...TERMINATION_CONTRACT.phaseStatus },
    implementationDisposition: {
      ...TERMINATION_CONTRACT.implementationDisposition,
    },
    preregistrationEvidence: { ...PREREGISTRATION_EVIDENCE },
    identityDisposition: TERMINATION_CONTRACT.identityDisposition,
    nextStep: TERMINATION_CONTRACT.nextStep,
  };
}

function validateStopReport(report) {
  validateExactKeys(report, [
    'schemaVersion',
    'reportKind',
    'terminationId',
    'researchId',
    'status',
    'decision',
    'terminationContractSha256',
    'stoppedBeforeMarketDataExecution',
    'blockers',
    'accessIncident',
    'accessBoundary',
    'phaseStatus',
    'implementationDisposition',
    'preregistrationEvidence',
    'identityDisposition',
    'nextStep',
  ], 'report');
  validateExactKeys(report.accessBoundary, [
    'explicitlyNotAccessed',
    'marketOrResultValuesUsedForDecision',
    'causalResearchExecutionStarted',
  ], 'report.accessBoundary');
  validateExactKeys(
    report.accessIncident,
    Object.keys(TERMINATION_CONTRACT.accessIncident),
    'report.accessIncident'
  );
  validateExactKeys(
    report.phaseStatus,
    Object.keys(TERMINATION_CONTRACT.phaseStatus),
    'report.phaseStatus'
  );
  validateExactKeys(
    report.implementationDisposition,
    Object.keys(TERMINATION_CONTRACT.implementationDisposition),
    'report.implementationDisposition'
  );
  validateExactKeys(
    report.preregistrationEvidence,
    Object.keys(PREREGISTRATION_EVIDENCE),
    'report.preregistrationEvidence'
  );
  report.blockers.forEach((blocker, index) => validateExactKeys(
    blocker,
    ['id', 'evidence'],
    `report.blockers[${index}]`
  ));
  if (
    report.schemaVersion !== 1
    || report.reportKind !== 'PRE_DATA_CONTRACT_STOP_WRITE_ONCE'
    || report.terminationId !== TERMINATION_ID
    || report.researchId !== RESEARCH_ID
    || report.status !== STATUS
    || report.decision !== DECISION
    || report.terminationContractSha256 !== TERMINATION_CONTRACT_SHA256
  ) {
    throw new Error('Report identity, status, decision, or contract hash mismatch');
  }
  if (
    canonicalJson(report.blockers) !== canonicalJson(TERMINATION_CONTRACT.blockers)
    || canonicalJson(report.accessIncident)
      !== canonicalJson(TERMINATION_CONTRACT.accessIncident)
    || canonicalJson(report.accessBoundary.explicitlyNotAccessed)
      !== canonicalJson(TERMINATION_CONTRACT.explicitlyNotAccessed)
    || canonicalJson(report.phaseStatus)
      !== canonicalJson(TERMINATION_CONTRACT.phaseStatus)
    || canonicalJson(report.implementationDisposition)
      !== canonicalJson(TERMINATION_CONTRACT.implementationDisposition)
    || canonicalJson(report.preregistrationEvidence)
      !== canonicalJson(PREREGISTRATION_EVIDENCE)
    || report.identityDisposition !== TERMINATION_CONTRACT.identityDisposition
    || report.nextStep !== TERMINATION_CONTRACT.nextStep
    || report.stoppedBeforeMarketDataExecution !== true
    || report.accessBoundary.marketOrResultValuesUsedForDecision !== false
    || report.accessBoundary.causalResearchExecutionStarted !== false
  ) {
    throw new Error('Report differs from the frozen termination contract');
  }
  return report;
}

function writeOnceStopReport(outputPath = DEFAULT_REPORT_PATH) {
  const report = validateStopReport(buildStopReport());
  const resolved = path.resolve(outputPath);
  const payload = `${JSON.stringify(report, null, 2)}\n`;
  const descriptor = fs.openSync(resolved, 'wx');
  try {
    fs.writeFileSync(descriptor, payload, 'utf8');
  } finally {
    fs.closeSync(descriptor);
  }
  return {
    outputPath: resolved,
    sha256: sha256(payload),
    bytes: Buffer.byteLength(payload),
  };
}

if (require.main === module) {
  console.log(JSON.stringify({
    terminationId: TERMINATION_ID,
    researchId: RESEARCH_ID,
    status: STATUS,
    decision: DECISION,
    terminationContractSha256: TERMINATION_CONTRACT_SHA256,
    report: writeOnceStopReport(),
  }, null, 2));
}

module.exports = {
  RESEARCH_ID,
  TERMINATION_ID,
  STATUS,
  DECISION,
  DEFAULT_REPORT_PATH,
  PREREGISTRATION_EVIDENCE,
  TERMINATION_CONTRACT,
  TERMINATION_CONTRACT_SHA256,
  canonicalize,
  canonicalJson,
  sha256,
  buildStopReport,
  validateStopReport,
  writeOnceStopReport,
};
