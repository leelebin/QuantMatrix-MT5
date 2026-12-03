const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const RESEARCH_ID =
  'XTIUSD_M15_IMPULSE_EXHAUSTION_REVERSION_EXPLORATORY_20260730';
const TERMINATION_ID =
  'XTIUSD_M15_IMPULSE_EXHAUSTION_REVERSION_POST_IMPLEMENTATION_AUDIT_STOP_20260730';
const STATUS = 'POST_IMPLEMENTATION_AUDIT_REJECTED_DO_NOT_RUN';
const DECISION = 'STOP_AUDIT_BOUNDARY_VIOLATION';
const DEFAULT_REPORT_PATH = path.resolve(
  __dirname,
  '..',
  'reports',
  'xtiusd-m15-impulse-exhaustion-reversion-exploratory-20260730-audit-stop.json'
);

const FROZEN_HASHES = Object.freeze({
  upstreamScriptSha256:
    '842606d1b632c3e541c00e4e9d633b9d35744648f147731f03ad51c925c43f5c',
  upstreamContractSha256:
    '9e734259829f5440b85fcc9b506042d1ba54b17f02e4cebe8b0f65db2158577b',
  rejectedSemanticsV1Sha256:
    '2c891a1a85331c246284a9561538fcbbaec876bfa476f58a79d4e9728d7b5724',
  rejectedActivationV1Sha256:
    '31290aceeed0f8c5644bc10a2bd64f0033b9fcfd3c1b58d269d037ecd241c7f4',
  rejectedDeclaredSemanticsV2Sha256:
    '87fecb2a7039859c0f8b228ef1a98af7faae2778bd3a14c8c36a08833e18ccca',
  rejectedActivationV2Sha256:
    '8a6a5c22dcfbf5cb53cc0d135d3c72746400a180a97d838e85152d4ecae6d3b6',
  rejectedActivationV2SourceSha256:
    'b2b3bd5bbe08bd8f0b8648a08797523ec60127b12890a4289ff9d204dd526938',
  rejectedActivationV2TestSha256:
    'c1dd0577860a6b7ca694292243bdbd4bb2580685aaa8bb61ba23a2b680266f22',
});

const SOURCE_AUDIT_BLOCKERS = Object.freeze([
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

const SEALED_METADATA_ENUMERATION_INCIDENT = Object.freeze({
  occurred: true,
  incidentClass: 'SEALED_RESERVE_FILE_METADATA_ENUMERATION',
  violatedBoundary:
    'Sealed labels must not be requested, opened, loaded, mapped, counted, hashed, or diagnosed.',
  observedMetadataCategories: Object.freeze([
    'sealed chunk file names',
    'sealed chunk compressed byte lengths',
    'sealed chunk last-write timestamps',
  ]),
  sealedChunkBytesOpened: false,
  candleRowsRead: false,
  outcomeValuesRead: false,
});

const NO_DATA_NO_OUTCOME_BOUNDARY = Object.freeze({
  auditEvidenceScope: 'SOURCE_AND_TEST_ONLY_PLUS_INCIDENT_METADATA_ENUMERATION',
  sourceAuditCount: 2,
  realMarketDataRowsReadForAudit: false,
  sealedChunkBytesOpened: false,
  pnlOrFutureOutcomeReadForAudit: false,
  marketOrResultValuesUsedForDecision: false,
  causalResearchExecutionStarted: false,
  formalStopReportWrittenAtContractCreation: false,
});

const PUBLIC_ENTRYPOINT_LOCK = Object.freeze({
  status: STATUS,
  permanent: true,
  acceptsInputsBeforeThrow: false,
  disabledEntrypoints: Object.freeze([
    'validateActivationReceipt',
    'runInjectedPhaseB',
    'executeInjectedPhaseAB',
    'buildPhaseABReport',
    'validatePhaseABReport',
    'writeOncePhaseABReport',
  ]),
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

const TERMINATION_CONTRACT = Object.freeze({
  schemaVersion: 2,
  terminationId: TERMINATION_ID,
  researchId: RESEARCH_ID,
  status: STATUS,
  decision: DECISION,
  auditRecordKind:
    'TWO_SOURCE_ONLY_AUDITS_PLUS_SEALED_METADATA_ENUMERATION_INCIDENT',
  sourceAuditBlockers: SOURCE_AUDIT_BLOCKERS,
  sealedMetadataEnumerationIncident: SEALED_METADATA_ENUMERATION_INCIDENT,
  noDataNoOutcomeBoundary: NO_DATA_NO_OUTCOME_BOUNDARY,
  publicEntrypointLock: PUBLIC_ENTRYPOINT_LOCK,
  explicitlyNotAccessed: Object.freeze([
    'sealed chunk bytes',
    'decompressed candle rows',
    'OHLC fields',
    'spread fields',
    'tick-volume fields',
    'future returns',
    'profit or loss',
    'profit factor',
    'MFE or MAE',
    'entry or exit prices',
    'backtest results',
    'database state',
    'runtime state',
  ]),
  phaseStatus: Object.freeze({
    phaseA: 'NOT_RUN',
    phaseB: 'NOT_RUN',
    phaseC: 'NOT_RUN',
  }),
  identityDisposition: 'PERMANENTLY_STOPPED_NO_RESCUE',
  implementationDisposition: Object.freeze({
    executableLogicGenerated: false,
    registryEntryAdded: false,
    defaultDraftAdded: false,
    frontendVisibilityClaimed: false,
    backtestEligibilityClaimed: false,
  }),
  frozenHashes: FROZEN_HASHES,
  nextStep:
    'Activate the independently preregistered rank-4 NAS100 contract; do not resume, rename, retune, or backtest this XTIUSD identity.',
});

const TERMINATION_CONTRACT_SHA256 = sha256(canonicalJson(TERMINATION_CONTRACT));

const REPORT_FIELDS = Object.freeze([
  'schemaVersion',
  'reportKind',
  'terminationId',
  'researchId',
  'status',
  'decision',
  'terminationContractSha256',
  'auditRecordKind',
  'sourceAudit',
  'sealedMetadataEnumerationIncident',
  'noDataNoOutcomeBoundary',
  'publicEntrypointLock',
  'phaseStatus',
  'accessBoundary',
  'identityDisposition',
  'implementationDisposition',
  'frozenHashes',
  'nextStep',
]);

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

function buildStopReport() {
  return {
    schemaVersion: 2,
    reportKind: 'POST_IMPLEMENTATION_AUDIT_STOP_WRITE_ONCE',
    terminationId: TERMINATION_ID,
    researchId: RESEARCH_ID,
    status: STATUS,
    decision: DECISION,
    terminationContractSha256: TERMINATION_CONTRACT_SHA256,
    auditRecordKind: TERMINATION_CONTRACT.auditRecordKind,
    sourceAudit: {
      auditCount: NO_DATA_NO_OUTCOME_BOUNDARY.sourceAuditCount,
      evidenceScope: 'SOURCE_AND_TEST_ONLY',
      blockers: SOURCE_AUDIT_BLOCKERS.map((blocker) => ({ ...blocker })),
    },
    sealedMetadataEnumerationIncident: {
      occurred: SEALED_METADATA_ENUMERATION_INCIDENT.occurred,
      incidentClass: SEALED_METADATA_ENUMERATION_INCIDENT.incidentClass,
      violatedBoundary: SEALED_METADATA_ENUMERATION_INCIDENT.violatedBoundary,
      observedMetadataCategories: [
        ...SEALED_METADATA_ENUMERATION_INCIDENT.observedMetadataCategories,
      ],
      sealedChunkBytesOpened:
        SEALED_METADATA_ENUMERATION_INCIDENT.sealedChunkBytesOpened,
      candleRowsRead: SEALED_METADATA_ENUMERATION_INCIDENT.candleRowsRead,
      outcomeValuesRead:
        SEALED_METADATA_ENUMERATION_INCIDENT.outcomeValuesRead,
    },
    noDataNoOutcomeBoundary: { ...NO_DATA_NO_OUTCOME_BOUNDARY },
    publicEntrypointLock: {
      ...PUBLIC_ENTRYPOINT_LOCK,
      disabledEntrypoints: [...PUBLIC_ENTRYPOINT_LOCK.disabledEntrypoints],
    },
    phaseStatus: { ...TERMINATION_CONTRACT.phaseStatus },
    accessBoundary: {
      explicitlyNotAccessed: [...TERMINATION_CONTRACT.explicitlyNotAccessed],
      marketOrResultValuesUsedForDecision: false,
      causalResearchExecutionStarted: false,
    },
    identityDisposition: TERMINATION_CONTRACT.identityDisposition,
    implementationDisposition: {
      ...TERMINATION_CONTRACT.implementationDisposition,
    },
    frozenHashes: { ...FROZEN_HASHES },
    nextStep: TERMINATION_CONTRACT.nextStep,
  };
}

function validateStopReport(report) {
  validateExactKeys(report, REPORT_FIELDS, 'report');
  validateExactKeys(report.sourceAudit, [
    'auditCount',
    'evidenceScope',
    'blockers',
  ], 'report.sourceAudit');
  if (!Array.isArray(report.sourceAudit.blockers)) {
    throw new Error('report.sourceAudit.blockers must be an array');
  }
  report.sourceAudit.blockers.forEach((blocker, index) => {
    validateExactKeys(
      blocker,
      ['id', 'finding'],
      `report.sourceAudit.blockers[${index}]`,
    );
  });
  validateExactKeys(report.sealedMetadataEnumerationIncident, [
    'occurred',
    'incidentClass',
    'violatedBoundary',
    'observedMetadataCategories',
    'sealedChunkBytesOpened',
    'candleRowsRead',
    'outcomeValuesRead',
  ], 'report.sealedMetadataEnumerationIncident');
  validateExactKeys(
    report.noDataNoOutcomeBoundary,
    Object.keys(NO_DATA_NO_OUTCOME_BOUNDARY),
    'report.noDataNoOutcomeBoundary',
  );
  validateExactKeys(
    report.publicEntrypointLock,
    Object.keys(PUBLIC_ENTRYPOINT_LOCK),
    'report.publicEntrypointLock',
  );
  validateExactKeys(report.phaseStatus, [
    'phaseA',
    'phaseB',
    'phaseC',
  ], 'report.phaseStatus');
  validateExactKeys(report.accessBoundary, [
    'explicitlyNotAccessed',
    'marketOrResultValuesUsedForDecision',
    'causalResearchExecutionStarted',
  ], 'report.accessBoundary');
  validateExactKeys(
    report.implementationDisposition,
    Object.keys(TERMINATION_CONTRACT.implementationDisposition),
    'report.implementationDisposition'
  );
  validateExactKeys(
    report.frozenHashes,
    Object.keys(FROZEN_HASHES),
    'report.frozenHashes'
  );
  if (
    report.schemaVersion !== 2
    || report.reportKind !== 'POST_IMPLEMENTATION_AUDIT_STOP_WRITE_ONCE'
    || report.terminationId !== TERMINATION_ID
    || report.researchId !== RESEARCH_ID
    || report.status !== STATUS
    || report.decision !== DECISION
  ) {
    throw new Error('Report identity or decision mismatch');
  }
  if (report.terminationContractSha256 !== TERMINATION_CONTRACT_SHA256) {
    throw new Error('Termination contract hash mismatch');
  }
  if (
    report.auditRecordKind !== TERMINATION_CONTRACT.auditRecordKind
    || canonicalJson(report.sourceAudit)
      !== canonicalJson({
        auditCount: NO_DATA_NO_OUTCOME_BOUNDARY.sourceAuditCount,
        evidenceScope: 'SOURCE_AND_TEST_ONLY',
        blockers: SOURCE_AUDIT_BLOCKERS,
      })
    || canonicalJson(report.sealedMetadataEnumerationIncident)
      !== canonicalJson(SEALED_METADATA_ENUMERATION_INCIDENT)
    || canonicalJson(report.noDataNoOutcomeBoundary)
      !== canonicalJson(NO_DATA_NO_OUTCOME_BOUNDARY)
    || canonicalJson(report.publicEntrypointLock)
      !== canonicalJson(PUBLIC_ENTRYPOINT_LOCK)
    || canonicalJson(report.phaseStatus)
      !== canonicalJson(TERMINATION_CONTRACT.phaseStatus)
    || canonicalJson(report.implementationDisposition)
      !== canonicalJson(TERMINATION_CONTRACT.implementationDisposition)
    || canonicalJson(report.frozenHashes) !== canonicalJson(FROZEN_HASHES)
    || report.identityDisposition !== TERMINATION_CONTRACT.identityDisposition
    || report.nextStep !== TERMINATION_CONTRACT.nextStep
  ) {
    throw new Error('Report content differs from the frozen termination contract');
  }
  if (
    canonicalJson(report.accessBoundary.explicitlyNotAccessed)
      !== canonicalJson(TERMINATION_CONTRACT.explicitlyNotAccessed)
    || report.accessBoundary.marketOrResultValuesUsedForDecision !== false
    || report.accessBoundary.causalResearchExecutionStarted !== false
  ) {
    throw new Error('Report access boundary mismatch');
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
  const receipt = writeOnceStopReport();
  console.log(JSON.stringify({
    terminationId: TERMINATION_ID,
    researchId: RESEARCH_ID,
    status: STATUS,
    decision: DECISION,
    terminationContractSha256: TERMINATION_CONTRACT_SHA256,
    report: receipt,
  }, null, 2));
}

module.exports = {
  RESEARCH_ID,
  TERMINATION_ID,
  STATUS,
  DECISION,
  DEFAULT_REPORT_PATH,
  FROZEN_HASHES,
  SOURCE_AUDIT_BLOCKERS,
  SEALED_METADATA_ENUMERATION_INCIDENT,
  NO_DATA_NO_OUTCOME_BOUNDARY,
  PUBLIC_ENTRYPOINT_LOCK,
  TERMINATION_CONTRACT,
  TERMINATION_CONTRACT_SHA256,
  REPORT_FIELDS,
  canonicalize,
  canonicalJson,
  sha256,
  buildStopReport,
  validateStopReport,
  writeOnceStopReport,
};
