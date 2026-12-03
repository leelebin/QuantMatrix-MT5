const crypto = require('crypto');
const path = require('path');

const EMA50_LOGIC = 'XAUUSD_EMA50_PULLBACK_TREND_V1';
const XAUUSD_LIQUIDITY_LOGIC = 'XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1';
const NAS100_V2_LOGIC = 'NAS100_INDEX_OPENING_RANGE_MOMENTUM_V2';
const { sha256, stableStringify } = require('../src/services/backtestDataQualityService');
const {
  PROMOTION_EVIDENCE_MANIFEST_VERSION,
  FORWARD_PAPER_RECEIPT_VERSION,
  sealPromotionEvidenceManifest,
} = require('../src/services/symbolCustomPromotionEvidenceService');
const { getRoot: getTrialLedgerRoot } = require('../src/services/researchTrialLedgerService');

const TEST_RESEARCH_IDENTITY = 'a'.repeat(64);
const TEST_DATA_SNAPSHOT_HASH = 'd'.repeat(64);
const TEST_COST_CONTRACT_HASH = 'e'.repeat(64);
const TEST_RISK_CONTRACT_HASH = 'f'.repeat(64);
const TEST_LEDGER_HASH = '1'.repeat(64);
const TEST_RESULT_HASH = '2'.repeat(64);
const TEST_APPROVAL_KEYS = crypto.generateKeyPairSync('ed25519');

function buildRecord(overrides = {}) {
  return {
    _id: 'sc-ema50',
    symbol: 'XAUUSD',
    symbolCustomName: EMA50_LOGIC,
    logicName: EMA50_LOGIC,
    status: 'paper_testing',
    paperEnabled: true,
    liveEnabled: true,
    allowLive: false,
    isPrimaryLive: false,
    parameters: {
      enabled: true,
      maxDailyTrades: 1,
      maxRollingConsecutiveLosses: 4,
      rollingLossCooldownBars: 144,
    },
    ...overrides,
  };
}

function buildValidationReport(overrides = {}) {
  return {
    symbolCustomId: 'sc-ema50',
    symbolCustomName: EMA50_LOGIC,
    logicName: EMA50_LOGIC,
    symbol: 'XAUUSD',
    results: [
      {
        label: 'full_window',
        summary: {
          trades: 230,
          netPnl: 187.75,
          profitFactor: 1.56,
          maxDrawdown: 16.76,
          maxConsecutiveLosses: 4,
          equityCurveHasBalance: true,
          equityCurveHasEquity: true,
        },
      },
      {
        label: 'recent_window',
        summary: {
          trades: 49,
          netPnl: 40.62,
          profitFactor: 1.64,
          maxDrawdown: 13.24,
          maxConsecutiveLosses: 4,
          equityCurveHasBalance: true,
          equityCurveHasEquity: true,
        },
      },
    ],
    ...overrides,
  };
}

function buildNas100V2Record(overrides = {}) {
  return buildRecord({
    _id: 'sc-nas100-v2',
    symbol: 'NAS100',
    symbolCustomName: NAS100_V2_LOGIC,
    logicName: NAS100_V2_LOGIC,
    status: 'paper_testing',
    paperEnabled: true,
    liveEnabled: true,
    allowLive: false,
    isPrimaryLive: false,
    parameters: {
      enabled: true,
      cooldownBarsAfterAnyExit: 16,
      cooldownBarsAfterSL: 96,
    },
    ...overrides,
  });
}

function buildNas100V2ValidationReport(overrides = {}) {
  return buildValidationReport({
    symbolCustomId: 'sc-nas100-v2',
    symbolCustomName: NAS100_V2_LOGIC,
    logicName: NAS100_V2_LOGIC,
    symbol: 'NAS100',
    results: [
      {
        label: 'full_window',
        summary: {
          trades: 392,
          netPnl: 121.8295,
          profitFactor: 1.6018,
          maxDrawdown: 9.6212,
          maxConsecutiveLosses: 4,
          equityCurveHasBalance: true,
          equityCurveHasEquity: true,
        },
      },
      {
        label: 'recent_window',
        summary: {
          trades: 135,
          netPnl: 48.0148,
          profitFactor: 1.7409,
          maxDrawdown: 7.3981,
          maxConsecutiveLosses: 4,
          equityCurveHasBalance: true,
          equityCurveHasEquity: true,
        },
      },
    ],
    ...overrides,
  });
}

function buildXauusdLiquidityRecord(overrides = {}) {
  return buildRecord({
    _id: 'sc-xauusd-liquidity',
    symbol: 'XAUUSD',
    symbolCustomName: XAUUSD_LIQUIDITY_LOGIC,
    logicName: XAUUSD_LIQUIDITY_LOGIC,
    status: 'paper_testing',
    paperEnabled: true,
    liveEnabled: true,
    allowLive: false,
    isPrimaryLive: false,
    parameters: {
      enabled: true,
      tpUsd: 3,
      slUsd: 2.5,
      entryMaxAtrToTpRatio: 1.4,
    },
    ...overrides,
  });
}

function buildXauusdLiquidityValidationReport(overrides = {}) {
  return buildValidationReport({
    symbolCustomId: 'sc-xauusd-liquidity',
    symbolCustomName: XAUUSD_LIQUIDITY_LOGIC,
    logicName: XAUUSD_LIQUIDITY_LOGIC,
    symbol: 'XAUUSD',
    results: [
      {
        label: 'full_window',
        summary: {
          trades: 439,
          netPnl: 249.372,
          profitFactor: 1.5208,
          maxDrawdown: 19.124,
          maxConsecutiveLosses: 4,
          equityCurveHasBalance: true,
          equityCurveHasEquity: true,
        },
      },
      {
        label: 'recent_window',
        summary: {
          trades: 120,
          netPnl: 60.25,
          profitFactor: 1.55,
          maxDrawdown: 10.5,
          maxConsecutiveLosses: 4,
          equityCurveHasBalance: true,
          equityCurveHasEquity: true,
        },
      },
    ],
    ...overrides,
  });
}

function buildPromotionEvidence(service, record, validationReport) {
  const binding = service.buildCurrentPromotionBinding(record);
  const buildSummary = (trades = 180) => ({
    trades,
    netPnl: 90,
    profitFactor: 1.7,
    stressProfitFactor: 1.4,
    stressSignalSetComparable: true,
    stressSignalSetMatchRate: 1,
    topFivePercentRemovedNetPnl: 25,
    maxPositiveContributionShare: 0.2,
  });
  const buildWindow = (id, start, end) => ({
    id,
    start,
    end,
    independent: true,
    researchIdentity: TEST_RESEARCH_IDENTITY,
    costContractHash: TEST_COST_CONTRACT_HASH,
    riskContractHash: TEST_RISK_CONTRACT_HASH,
    summary: buildSummary(),
  });

  const sealed = sealPromotionEvidenceManifest({
    version: PROMOTION_EVIDENCE_MANIFEST_VERSION,
    evidenceLevel: 'E5',
    generatedAt: '2026-06-02T00:00:00.000Z',
    subject: {
      symbolCustomId: record._id,
      logicName: record.logicName,
      symbol: record.symbol,
    },
    identity: {
      researchIdentity: TEST_RESEARCH_IDENTITY,
      executionCodeIdentity: binding.currentExecutionCodeIdentity,
      recordParameterHash: binding.currentParameterHash,
      recordRiskConfigHash: binding.currentRiskConfigHash,
      dataSnapshotHash: TEST_DATA_SNAPSHOT_HASH,
      costContractHash: TEST_COST_CONTRACT_HASH,
      riskContractHash: TEST_RISK_CONTRACT_HASH,
      validationReportHash: sha256(stableStringify(validationReport)),
    },
    walkForward: {
      validationMode: 'anchored_walk_forward_v2',
      selectionUsage: require('../src/services/walkForwardEvidenceContract').buildSelectionUsage({
        researchIdentity: TEST_RESEARCH_IDENTITY,
        folds: [{ id: 'selection', train: { start: '2024-01-01', end: '2024-07-01' },
          validation: { start: '2024-07-01', end: '2025-01-01' } }],
      }, { parameterHash: binding.currentParameterHash }),
      totalTrades: 540,
      windows: [
        buildWindow('wf-1', '2025-01-01T00:00:00.000Z', '2025-03-01T00:00:00.000Z'),
        buildWindow('wf-2', '2025-03-01T00:00:00.000Z', '2025-05-01T00:00:00.000Z'),
        buildWindow('wf-3', '2025-05-01T00:00:00.000Z', '2025-07-01T00:00:00.000Z'),
      ],
    },
    trialLedger: {
      path: path.join(getTrialLedgerRoot(), 'test-ledger.jsonl.gz'),
      format: 'jsonl.gz',
      rows: 42,
      sha256: TEST_LEDGER_HASH,
      complete: true,
    },
    holdout: {
      status: 'passed',
      exposureCount: 1,
      resultHash: TEST_RESULT_HASH,
      start: '2025-07-01T00:00:00.000Z',
      end: '2025-09-01T00:00:00.000Z',
      researchIdentity: TEST_RESEARCH_IDENTITY,
      costContractHash: TEST_COST_CONTRACT_HASH,
      riskContractHash: TEST_RISK_CONTRACT_HASH,
      summary: buildSummary(120),
    },
    forwardPaper: {
      status: 'supported',
      receiptVersion: FORWARD_PAPER_RECEIPT_VERSION,
      accountKey: 'acct_' + 'a'.repeat(20),
      initialBalance: 500,
      sampleIssues: 0,
      start: '2025-09-01T00:00:00.000Z',
      end: '2026-06-01T00:00:00.000Z',
      tradingDays: 180,
      researchIdentity: TEST_RESEARCH_IDENTITY,
      executionCodeIdentity: binding.currentExecutionCodeIdentity,
      costContractHash: TEST_COST_CONTRACT_HASH,
      riskContractHash: TEST_RISK_CONTRACT_HASH,
      summary: {
        trades: 130,
        netPnl: 80,
        profitFactor: 1.3,
        maxDrawdown: 10,
        maxConsecutiveLosses: 3,
      },
      parity: {
        status: 'passed',
        matchedSignals: 120,
        matchRate: 0.98,
        costReconciled: true,
      },
    },
    audits: {
      baselinesPassed: true,
      concentrationPassed: true,
      parameterStabilityPassed: true,
      brokerCostsVerified: true,
      brokerRiskVerified: true,
      trialDebtComplete: true,
    },
    humanApproval: {
      decision: 'APPROVE_LIVE_READY',
      scope: 'symbol_custom_live_ready',
      approvedBy: 'test-risk-owner',
      approvedAt: '2026-06-03T00:00:00.000Z',
      keyId: 'test-risk-owner-ed25519',
      signatureAlgorithm: 'ed25519',
    },
  });
  sealed.humanApproval.signature = crypto.sign(
    null,
    Buffer.from(sealed.integrity.digest, 'utf8'),
    TEST_APPROVAL_KEYS.privateKey
  ).toString('base64');
  return sealed;
}

function verifyTestLedger() {
  return Promise.resolve({
    valid: true,
    status: 'verified',
    sha256: TEST_LEDGER_HASH,
    rows: 42,
  });
}

function loadService({ record = buildRecord(), allRecords = null } = {}) {
  jest.resetModules();

  let stored = record ? JSON.parse(JSON.stringify(record)) : null;
  const SymbolCustom = {
    findById: jest.fn(async (id) => (stored && stored._id === id ? { ...stored } : null)),
    findAll: jest.fn(async () => (allRecords || (stored ? [stored] : [])).map((item) => ({ ...item }))),
    update: jest.fn(async (id, patch) => {
      if (!stored || stored._id !== id) return null;
      stored = {
        ...stored,
        ...patch,
        updatedAt: new Date('2026-06-04T04:00:00.000Z'),
      };
      return { ...stored };
    }),
  };

  jest.doMock('../src/models/SymbolCustom', () => SymbolCustom);

  return {
    service: require('../src/services/symbolCustomLivePromotionService'),
    SymbolCustom,
  };
}

describe('symbolCustomLivePromotionService', () => {
  afterEach(() => {
    jest.dontMock('../src/models/SymbolCustom');
  });

  test('dry-run passes EMA50 with strict full and recent evidence without updating DB', async () => {
    const { service, SymbolCustom } = loadService();
    const record = buildRecord();
    const validationReport = buildValidationReport();

    const result = await service.evaluateSymbolCustomLivePromotion({
      symbolCustomId: 'sc-ema50',
      validationReport,
      evidenceManifest: buildPromotionEvidence(service, record, validationReport),
      evidenceLedgerVerifier: verifyTestLedger,
      approvalPublicKey: TEST_APPROVAL_KEYS.publicKey,
      now: new Date('2026-06-04T04:00:00.000Z'),
    });

    expect(result).toEqual(expect.objectContaining({
      success: true,
      mode: 'dry_run',
      eligible: true,
      decision: 'PASS',
      plannedPatch: {
        status: 'live_ready',
        allowLive: true,
        isPrimaryLive: true,
      },
      flagsBefore: expect.objectContaining({
        paperEnabled: true,
        liveEnabled: true,
        allowLive: false,
        isPrimaryLive: false,
        status: 'paper_testing',
      }),
    }));
    expect(result.summary.fail).toBe(0);
    expect(SymbolCustom.update).not.toHaveBeenCalled();
  });

  test('strict validation report alone cannot promote without E4/E5 manifest', async () => {
    const { service, SymbolCustom } = loadService();

    const result = await service.promoteSymbolCustomToLiveReady({
      symbolCustomId: 'sc-ema50',
      validationReport: buildValidationReport(),
    });

    expect(result.eligible).toBe(false);
    expect(result.applied).toBe(false);
    expect(result.checks).toEqual(expect.arrayContaining([
      expect.objectContaining({
        name: 'E4/E5 promotion evidence manifest supplied',
        status: 'FAIL',
      }),
    ]));
    expect(SymbolCustom.update).not.toHaveBeenCalled();
  });

  test('apply promotes only status allowLive and isPrimaryLive while preserving paper/live flags', async () => {
    const { service, SymbolCustom } = loadService();
    const record = buildRecord();
    const validationReport = buildValidationReport();

    const result = await service.promoteSymbolCustomToLiveReady({
      symbolCustomId: 'sc-ema50',
      validationReport,
      evidenceManifest: buildPromotionEvidence(service, record, validationReport),
      evidenceLedgerVerifier: verifyTestLedger,
      approvalPublicKey: TEST_APPROVAL_KEYS.publicKey,
      now: new Date('2026-06-04T04:00:00.000Z'),
    });

    expect(result).toEqual(expect.objectContaining({
      success: true,
      mode: 'apply',
      applied: true,
      appliedPatch: {
        status: 'live_ready',
        allowLive: true,
        isPrimaryLive: true,
      },
      flagsAfter: expect.objectContaining({
        paperEnabled: true,
        liveEnabled: true,
        allowLive: true,
        isPrimaryLive: true,
        status: 'live_ready',
      }),
    }));
    expect(result.policy).toEqual(expect.objectContaining({
      paperEnabledPreserved: true,
      liveEnabledPreserved: true,
    }));
    expect(SymbolCustom.update).toHaveBeenCalledWith('sc-ema50', {
      status: 'live_ready',
      allowLive: true,
      isPrimaryLive: true,
    });
  });

  test('dry-run passes NAS100 V2 after manual liveEnabled flag and strict evidence', async () => {
    const record = buildNas100V2Record();
    const { service, SymbolCustom } = loadService({ record });
    const validationReport = buildNas100V2ValidationReport();

    const result = await service.evaluateSymbolCustomLivePromotion({
      symbolCustomId: 'sc-nas100-v2',
      validationReport,
      evidenceManifest: buildPromotionEvidence(service, record, validationReport),
      evidenceLedgerVerifier: verifyTestLedger,
      approvalPublicKey: TEST_APPROVAL_KEYS.publicKey,
      now: new Date('2026-06-21T14:30:00.000Z'),
    });

    expect(result).toEqual(expect.objectContaining({
      success: true,
      mode: 'dry_run',
      eligible: true,
      decision: 'PASS',
      plannedPatch: {
        status: 'live_ready',
        allowLive: true,
        isPrimaryLive: true,
      },
      flagsBefore: expect.objectContaining({
        paperEnabled: true,
        liveEnabled: true,
        allowLive: false,
        isPrimaryLive: false,
        status: 'paper_testing',
      }),
    }));
    expect(result.checks).toEqual(expect.arrayContaining([
      expect.objectContaining({
        name: 'logic is live promotion allowed',
        status: 'PASS',
      }),
    ]));
    expect(SymbolCustom.update).not.toHaveBeenCalled();
  });

  test('dry-run passes XAUUSD liquidity probability scalp after manual liveEnabled flag and strict evidence', async () => {
    const record = buildXauusdLiquidityRecord();
    const { service, SymbolCustom } = loadService({ record });
    const validationReport = buildXauusdLiquidityValidationReport();

    const result = await service.evaluateSymbolCustomLivePromotion({
      symbolCustomId: 'sc-xauusd-liquidity',
      validationReport,
      evidenceManifest: buildPromotionEvidence(service, record, validationReport),
      evidenceLedgerVerifier: verifyTestLedger,
      approvalPublicKey: TEST_APPROVAL_KEYS.publicKey,
      now: new Date('2026-07-09T06:30:00.000Z'),
    });

    expect(result).toEqual(expect.objectContaining({
      success: true,
      mode: 'dry_run',
      eligible: true,
      decision: 'PASS',
      plannedPatch: {
        status: 'live_ready',
        allowLive: true,
        isPrimaryLive: true,
      },
    }));
    expect(result.checks).toEqual(expect.arrayContaining([
      expect.objectContaining({
        name: 'logic is live promotion allowed',
        status: 'PASS',
      }),
    ]));
    expect(SymbolCustom.update).not.toHaveBeenCalled();
  });

  test('paper-disabled records are not eligible and are not updated', async () => {
    const { service, SymbolCustom } = loadService({
      record: buildRecord({ paperEnabled: false }),
    });

    const result = await service.promoteSymbolCustomToLiveReady({
      symbolCustomId: 'sc-ema50',
      validationReport: buildValidationReport(),
    });

    expect(result.eligible).toBe(false);
    expect(result.applied).toBe(false);
    expect(result.checks).toEqual(expect.arrayContaining([
      expect.objectContaining({
        name: 'paperEnabled remains enabled',
        status: 'FAIL',
      }),
    ]));
    expect(SymbolCustom.update).not.toHaveBeenCalled();
  });

  test('below-threshold validation evidence blocks promotion', async () => {
    const { service, SymbolCustom } = loadService();

    const result = await service.promoteSymbolCustomToLiveReady({
      symbolCustomId: 'sc-ema50',
      validationReport: buildValidationReport({
        results: [
          {
            label: 'full_window',
            summary: {
              trades: 230,
              netPnl: 187.75,
              profitFactor: 1.2,
              maxDrawdown: 16.76,
              maxConsecutiveLosses: 4,
              equityCurveHasBalance: true,
              equityCurveHasEquity: true,
            },
          },
          {
            label: 'recent_window',
            summary: {
              trades: 49,
              netPnl: 40.62,
              profitFactor: 1.64,
              maxDrawdown: 13.24,
              maxConsecutiveLosses: 4,
              equityCurveHasBalance: true,
              equityCurveHasEquity: true,
            },
          },
        ],
      }),
    });

    expect(result.eligible).toBe(false);
    expect(result.checks).toEqual(expect.arrayContaining([
      expect.objectContaining({
        name: 'full_window profitFactor >= 1.5',
        status: 'FAIL',
      }),
    ]));
    expect(SymbolCustom.update).not.toHaveBeenCalled();
  });

  test('existing primary live record on same symbol blocks promotion', async () => {
    const record = buildRecord();
    const { service, SymbolCustom } = loadService({
      record,
      allRecords: [
        record,
        buildRecord({
          _id: 'sc-existing-primary',
          symbolCustomName: 'XAUUSD_OTHER_LIVE',
          logicName: 'XAUUSD_OTHER_LIVE',
          isPrimaryLive: true,
        }),
      ],
    });

    const result = await service.promoteSymbolCustomToLiveReady({
      symbolCustomId: 'sc-ema50',
      validationReport: buildValidationReport(),
    });

    expect(result.eligible).toBe(false);
    expect(result.checks).toEqual(expect.arrayContaining([
      expect.objectContaining({
        name: 'no existing primary live conflict',
        status: 'FAIL',
      }),
    ]));
    expect(SymbolCustom.update).not.toHaveBeenCalled();
  });

  test('non-allowlisted logic is not eligible for live promotion', async () => {
    const { service, SymbolCustom } = loadService({
      record: buildRecord({
        symbolCustomName: 'XAUUSD_VOLUME_PROFILE_STRATEGY_V1',
        logicName: 'XAUUSD_VOLUME_PROFILE_STRATEGY_V1',
      }),
    });

    const result = await service.promoteSymbolCustomToLiveReady({
      symbolCustomId: 'sc-ema50',
      validationReport: buildValidationReport({
        logicName: 'XAUUSD_VOLUME_PROFILE_STRATEGY_V1',
        symbolCustomName: 'XAUUSD_VOLUME_PROFILE_STRATEGY_V1',
      }),
    });

    expect(result.eligible).toBe(false);
    expect(result.checks).toEqual(expect.arrayContaining([
      expect.objectContaining({
        name: 'logic is live promotion allowed',
        status: 'FAIL',
      }),
    ]));
    expect(SymbolCustom.update).not.toHaveBeenCalled();
  });
});
