const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  RESEARCH_ID,
  TERMINATION_ID,
  STATUS,
  DECISION,
  FROZEN_HASHES,
  SOURCE_AUDIT_BLOCKERS,
  SEALED_METADATA_ENUMERATION_INCIDENT,
  NO_DATA_NO_OUTCOME_BOUNDARY,
  PUBLIC_ENTRYPOINT_LOCK,
  TERMINATION_CONTRACT,
  TERMINATION_CONTRACT_SHA256,
  buildStopReport,
  validateStopReport,
  writeOnceStopReport,
} = require('../scripts/record-xtiusd-m15-impulse-exhaustion-reversion-audit-stop');

const activation = require(
  '../scripts/activate-xtiusd-m15-impulse-exhaustion-reversion-phase-ab',
);

describe('XTIUSD post-implementation audit rejection lock', () => {
  test('fails closed before every research phase without claiming data or result access', () => {
    expect(RESEARCH_ID).toBe(
      'XTIUSD_M15_IMPULSE_EXHAUSTION_REVERSION_EXPLORATORY_20260730'
    );
    expect(TERMINATION_ID).toContain('POST_IMPLEMENTATION_AUDIT_STOP');
    expect(STATUS).toBe('POST_IMPLEMENTATION_AUDIT_REJECTED_DO_NOT_RUN');
    expect(DECISION).toBe('STOP_AUDIT_BOUNDARY_VIOLATION');
    expect(TERMINATION_CONTRACT.phaseStatus).toEqual({
      phaseA: 'NOT_RUN',
      phaseB: 'NOT_RUN',
      phaseC: 'NOT_RUN',
    });
    expect(TERMINATION_CONTRACT.identityDisposition).toBe(
      'PERMANENTLY_STOPPED_NO_RESCUE'
    );
    expect(TERMINATION_CONTRACT.implementationDisposition).toEqual({
      executableLogicGenerated: false,
      registryEntryAdded: false,
      defaultDraftAdded: false,
      frontendVisibilityClaimed: false,
      backtestEligibilityClaimed: false,
    });
    expect(TERMINATION_CONTRACT.explicitlyNotAccessed).toEqual(
      expect.arrayContaining([
        'sealed chunk bytes',
        'decompressed candle rows',
        'future returns',
        'backtest results',
        'database state',
        'runtime state',
      ])
    );
    expect(NO_DATA_NO_OUTCOME_BOUNDARY).toEqual({
      auditEvidenceScope:
        'SOURCE_AND_TEST_ONLY_PLUS_INCIDENT_METADATA_ENUMERATION',
      sourceAuditCount: 2,
      realMarketDataRowsReadForAudit: false,
      sealedChunkBytesOpened: false,
      pnlOrFutureOutcomeReadForAudit: false,
      marketOrResultValuesUsedForDecision: false,
      causalResearchExecutionStarted: false,
      formalStopReportWrittenAtContractCreation: false,
    });
  });

  test('retains every historical hash as rejected evidence, never active trust', () => {
    expect(FROZEN_HASHES).toEqual({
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
    expect(TERMINATION_CONTRACT_SHA256).toMatch(/^[a-f0-9]{64}$/);
  });

  test('records all source-audit blockers and the sealed metadata incident', () => {
    expect(SOURCE_AUDIT_BLOCKERS.map(({ id }) => id)).toEqual([
      'writer_report_state_inconsistency',
      'activation_receipts_attestational_and_missing_nas_predecessor',
      'chunk_receipts_unbound_to_source_bytes',
      'candidate_fields_overread_claim',
      'permissive_time_parser',
      'spread_text_conflict',
      'manifest_outcome_getter_before_audit',
      'incomplete_outcome_blacklist',
      'timestamp_shift_into_hard_island',
      'forged_perturbation_result',
      'missing_executor_source_binding_and_final_decision',
    ]);
    expect(SEALED_METADATA_ENUMERATION_INCIDENT).toEqual(
      expect.objectContaining({
        occurred: true,
        incidentClass: 'SEALED_RESERVE_FILE_METADATA_ENUMERATION',
        sealedChunkBytesOpened: false,
        candleRowsRead: false,
        outcomeValuesRead: false,
      }),
    );
  });

  test('matches the permanent public lock in the rejected activation module', () => {
    expect(PUBLIC_ENTRYPOINT_LOCK).toEqual({
      status: STATUS,
      permanent: true,
      acceptsInputsBeforeThrow: false,
      disabledEntrypoints: [
        'validateActivationReceipt',
        'runInjectedPhaseB',
        'executeInjectedPhaseAB',
        'buildPhaseABReport',
        'validatePhaseABReport',
        'writeOncePhaseABReport',
      ],
    });
    expect(
      activation.POST_IMPLEMENTATION_AUDIT_REJECTED_DO_NOT_RUN
        .publicEntrypointsPermanentlyDisabled,
    ).toEqual(PUBLIC_ENTRYPOINT_LOCK.disabledEntrypoints);
    for (const entrypoint of PUBLIC_ENTRYPOINT_LOCK.disabledEntrypoints) {
      expect(() => activation[entrypoint]()).toThrow(
        /POST_IMPLEMENTATION_AUDIT_REJECTED_DO_NOT_RUN/,
      );
    }
  });

  test('builds only the exact frozen stop schema', () => {
    const report = validateStopReport(buildStopReport());
    expect(report).toEqual(expect.objectContaining({
      researchId: RESEARCH_ID,
      status: STATUS,
      decision: DECISION,
      terminationContractSha256: TERMINATION_CONTRACT_SHA256,
      phaseStatus: {
        phaseA: 'NOT_RUN',
        phaseB: 'NOT_RUN',
        phaseC: 'NOT_RUN',
      },
      accessBoundary: expect.objectContaining({
        marketOrResultValuesUsedForDecision: false,
        causalResearchExecutionStarted: false,
      }),
      sourceAudit: expect.objectContaining({
        auditCount: 2,
        evidenceScope: 'SOURCE_AND_TEST_ONLY',
        blockers: expect.arrayContaining([
          expect.objectContaining({ id: 'writer_report_state_inconsistency' }),
        ]),
      }),
      sealedMetadataEnumerationIncident: expect.objectContaining({
        occurred: true,
        sealedChunkBytesOpened: false,
      }),
      noDataNoOutcomeBoundary: NO_DATA_NO_OUTCOME_BOUNDARY,
      publicEntrypointLock: PUBLIC_ENTRYPOINT_LOCK,
    }));

    expect(() => validateStopReport({
      ...report,
      phaseStatus: { ...report.phaseStatus, phaseA: 'PASS_PHASE_A' },
    })).toThrow(/frozen termination contract/);
    expect(() => validateStopReport({
      ...report,
      profitFactor: 2,
    })).toThrow(/fields differ/);
  });

  test('writes exactly once and refuses overwrite', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xti-audit-stop-'));
    const outputPath = path.join(tempDir, 'stop.json');
    try {
      const first = writeOnceStopReport(outputPath);
      expect(first.sha256).toMatch(/^[a-f0-9]{64}$/);
      expect(first.bytes).toBeGreaterThan(0);
      const persisted = JSON.parse(fs.readFileSync(outputPath, 'utf8'));
      expect(validateStopReport(persisted).decision).toBe(DECISION);
      expect(() => writeOnceStopReport(outputPath)).toThrow();
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
