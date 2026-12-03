const fs = require('fs');
const os = require('os');
const path = require('path');

const subject = require(
  '../scripts/record-nas100-m15-volatility-feedback-persistence-data-contract-stop'
);
const preregistration = require(
  '../scripts/preregister-ordered-fallbacks-4-5'
);

describe('NAS100 M15 volatility-feedback rank-4 pre-data stop', () => {
  test('freezes the exact terminal decision before all research phases', () => {
    expect(subject.RESEARCH_ID).toBe(
      'NAS100_M15_VOLATILITY_FEEDBACK_PERSISTENCE_EXPLORATORY_20260730'
    );
    expect(subject.STATUS).toBe('PRE_DATA_AUDIT_REJECTED_DO_NOT_RUN');
    expect(subject.DECISION).toBe(
      'STOP_DATA_CONTRACT:SEALED_MANIFEST_DEPENDENCY_AND_PRE2026_CHUNK_RECEIPT_MISSING'
    );
    expect(subject.TERMINATION_CONTRACT.phaseStatus).toEqual({
      phaseA: 'NOT_RUN',
      phaseB: 'NOT_RUN',
      phaseC: 'NOT_RUN',
    });
    expect(subject.TERMINATION_CONTRACT.identityDisposition).toBe(
      'PERMANENTLY_STOPPED_NO_RESCUE'
    );
  });

  test('records every blocker without implying market or outcome access', () => {
    expect(subject.TERMINATION_CONTRACT.blockers.map(({ id }) => id)).toEqual([
      'SEALED_MANIFEST_DEPENDENCY',
      'PRE2026_COMPRESSED_CHUNK_RECEIPT_MISSING',
      'LEGACY_REPORT_NOT_A_SAFE_ACTIVATION_RECEIPT',
      'LEGACY_SERIES_SERIALIZER_NOT_FROZEN_IN_ORIGINAL_IDENTITY',
    ]);
    expect(subject.TERMINATION_CONTRACT.explicitlyNotAccessed).toEqual(
      expect.arrayContaining([
        'NAS100 gzip candle chunk bytes for this rank-4 identity',
        '2026 decompressed candle rows',
        '2026 OHLC fields',
        'future returns',
        'Phase C replay results',
        'database state',
        'runtime state',
      ])
    );
    expect(subject.TERMINATION_CONTRACT.implementationDisposition).toEqual({
      executableLogicGenerated: false,
      registryEntryAdded: false,
      defaultDraftAdded: false,
      frontendVisibilityClaimed: false,
      backtestEligibilityClaimed: false,
    });
  });

  test('pins active and superseded preregistration evidence', () => {
    expect(subject.PREREGISTRATION_EVIDENCE).toEqual({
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
    expect(subject.PREREGISTRATION_EVIDENCE.activeFallback4ContractSha256).toBe(
      preregistration.CANONICAL_HASHES.fallback4Sha256
    );
    expect(subject.PREREGISTRATION_EVIDENCE.activeCombinedContractSha256).toBe(
      preregistration.CANONICAL_HASHES.combinedSha256
    );
    expect(subject.PREREGISTRATION_EVIDENCE.activeFallback5ContractSha256).toBe(
      preregistration.CANONICAL_HASHES.fallback5Sha256
    );
    expect(subject.PREREGISTRATION_EVIDENCE.preregistrationId).toBe(
      preregistration.PREREGISTRATION_ID
    );
    expect(
      subject.PREREGISTRATION_EVIDENCE.conditionallyEligibleRank5ResearchId
    ).toBe(preregistration.FALLBACK_5.researchId);
    expect(subject.PREREGISTRATION_EVIDENCE.frozenLegacySeriesSha256).toBe(
      preregistration.FALLBACK_4.input.frozenKnownHashes.seriesSha256
    );
    expect(
      subject.PREREGISTRATION_EVIDENCE.supersededFallback4ContractSha256
    ).toBe(
      preregistration.PRE_DATA_AUDIT_REJECTED_HASHES.fallback4Sha256
    );
    expect(
      subject.PREREGISTRATION_EVIDENCE.supersededCombinedContractSha256
    ).toBe(
      preregistration.PRE_DATA_AUDIT_REJECTED_HASHES.combinedSha256
    );
    expect(subject.TERMINATION_CONTRACT_SHA256).toBe(
      '8e16f265eeb298c67df2f58041c422b9d4bf49ae40c44f44f1ee8f3db7dc4cce'
    );
  });

  test('rejects fabricated state and writes exactly once', () => {
    const valid = subject.buildStopReport();
    expect(subject.validateStopReport(valid)).toBe(valid);
    expect(() => subject.validateStopReport({
      ...valid,
      phaseStatus: { ...valid.phaseStatus, phaseA: 'PASS_PHASE_A' },
    })).toThrow(/frozen termination contract/);
    expect(() => subject.validateStopReport({
      ...valid,
      profitFactor: 2,
    })).toThrow(/fields differ/);

    const tempDirectory = fs.mkdtempSync(
      path.join(os.tmpdir(), 'nas-rank4-stop-')
    );
    const outputPath = path.join(tempDirectory, 'stop.json');
    try {
      const receipt = subject.writeOnceStopReport(outputPath);
      expect(receipt.sha256).toMatch(/^[a-f0-9]{64}$/);
      expect(receipt.bytes).toBeGreaterThan(0);
      const persisted = JSON.parse(fs.readFileSync(outputPath, 'utf8'));
      expect(subject.validateStopReport(persisted).decision).toBe(
        subject.DECISION
      );
      expect(() => subject.writeOnceStopReport(outputPath)).toThrow();
    } finally {
      fs.rmSync(tempDirectory, { recursive: true, force: true });
    }
  });
});
