const crypto = require('crypto');
const path = require('path');
const { sha256, stableStringify } = require('../src/services/backtestDataQualityService');
const { getRoot: getTrialLedgerRoot } = require('../src/services/researchTrialLedgerService');
const {
  PROMOTION_EVIDENCE_MANIFEST_VERSION,
  FORWARD_PAPER_RECEIPT_VERSION,
  computePromotionEvidenceDigest,
  sealPromotionEvidenceManifest,
  verifyPromotionEvidenceManifest,
} = require('../src/services/symbolCustomPromotionEvidenceService');

const HASHES = Object.freeze({
  research: 'a'.repeat(64),
  execution: 'b'.repeat(64),
  parameters: 'c'.repeat(64),
  riskConfig: 'd'.repeat(64),
  data: 'e'.repeat(64),
  cost: 'f'.repeat(64),
  risk: '1'.repeat(64),
  result: '2'.repeat(64),
  ledger: '3'.repeat(64),
});
const TEST_APPROVAL_KEYS = crypto.generateKeyPairSync('ed25519');

function buildContext() {
  const symbolCustom = {
    _id: 'sc-evidence',
    symbol: 'XAUUSD',
    symbolCustomName: 'XAUUSD_EMA50_PULLBACK_TREND_V1',
    logicName: 'XAUUSD_EMA50_PULLBACK_TREND_V1',
    parameters: { enabled: true, maxDailyTrades: 1 },
    riskConfig: { maxRiskPerTradePct: 0.1 },
  };
  const validationReport = {
    symbolCustomId: symbolCustom._id,
    logicName: symbolCustom.logicName,
    symbol: symbolCustom.symbol,
    results: [],
  };
  const currentBinding = {
    currentExecutionCodeIdentity: HASHES.execution,
    currentParameterHash: HASHES.parameters,
    currentRiskConfigHash: HASHES.riskConfig,
  };
  return {
    symbolCustom,
    validationReport,
    currentBinding,
    approvalPublicKey: TEST_APPROVAL_KEYS.publicKey,
    evaluatedAt: new Date('2026-09-04T00:00:00.000Z'),
  };
}

function buildSummary(overrides = {}) {
  return {
    trades: 180,
    netPnl: 90,
    profitFactor: 1.7,
    stressProfitFactor: 1.4,
    stressSignalSetComparable: true,
    stressSignalSetMatchRate: 1,
    topFivePercentRemovedNetPnl: 25,
    maxPositiveContributionShare: 0.2,
    ...overrides,
  };
}

function buildStage(start, end, id) {
  return {
    id,
    start,
    end,
    independent: true,
    researchIdentity: HASHES.research,
    costContractHash: HASHES.cost,
    riskContractHash: HASHES.risk,
    summary: buildSummary(),
  };
}

function signManifest(sealed) {
  sealed.humanApproval.signature = crypto.sign(
    null,
    Buffer.from(sealed.integrity.digest, 'utf8'),
    TEST_APPROVAL_KEYS.privateKey
  ).toString('base64');
  return sealed;
}

function buildManifest(context = buildContext()) {
  const sealed = sealPromotionEvidenceManifest({
    version: PROMOTION_EVIDENCE_MANIFEST_VERSION,
    evidenceLevel: 'E5',
    generatedAt: '2026-09-02T00:00:00.000Z',
    subject: {
      symbolCustomId: context.symbolCustom._id,
      logicName: context.symbolCustom.logicName,
      symbol: context.symbolCustom.symbol,
    },
    identity: {
      researchIdentity: HASHES.research,
      executionCodeIdentity: HASHES.execution,
      recordParameterHash: HASHES.parameters,
      recordRiskConfigHash: HASHES.riskConfig,
      dataSnapshotHash: HASHES.data,
      costContractHash: HASHES.cost,
      riskContractHash: HASHES.risk,
      validationReportHash: sha256(stableStringify(context.validationReport)),
    },
    walkForward: {
      validationMode: 'anchored_walk_forward_v2',
      selectionUsage: require('../src/services/walkForwardEvidenceContract').buildSelectionUsage({
        researchIdentity: HASHES.research,
        folds: [{ id: 'selection', train: { start: '2024-01-01', end: '2024-07-01' },
          validation: { start: '2024-07-01', end: '2025-01-01' } }],
      }, { parameterHash: HASHES.parameters }),
      totalTrades: 540,
      windows: [
        buildStage('2025-01-01T00:00:00.000Z', '2025-03-01T00:00:00.000Z', 'wf-1'),
        buildStage('2025-03-01T00:00:00.000Z', '2025-05-01T00:00:00.000Z', 'wf-2'),
        buildStage('2025-05-01T00:00:00.000Z', '2025-07-01T00:00:00.000Z', 'wf-3'),
      ],
    },
    trialLedger: {
      path: path.join(getTrialLedgerRoot(), 'test-ledger.jsonl.gz'),
      format: 'jsonl.gz',
      rows: 42,
      sha256: HASHES.ledger,
      complete: true,
    },
    holdout: {
      status: 'passed',
      exposureCount: 1,
      resultHash: HASHES.result,
      start: '2025-07-01T00:00:00.000Z',
      end: '2025-09-01T00:00:00.000Z',
      researchIdentity: HASHES.research,
      costContractHash: HASHES.cost,
      riskContractHash: HASHES.risk,
      summary: buildSummary({ trades: 120 }),
    },
    forwardPaper: {
      status: 'supported',
      receiptVersion: FORWARD_PAPER_RECEIPT_VERSION,
      accountKey: 'acct_' + 'a'.repeat(20),
      initialBalance: 500,
      sampleIssues: 0,
      start: '2025-09-01T00:00:00.000Z',
      end: '2026-09-01T00:00:00.000Z',
      tradingDays: 240,
      researchIdentity: HASHES.research,
      executionCodeIdentity: HASHES.execution,
      costContractHash: HASHES.cost,
      riskContractHash: HASHES.risk,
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
      approvedBy: 'risk-owner',
      approvedAt: '2026-09-03T00:00:00.000Z',
      keyId: 'test-risk-owner-ed25519',
      signatureAlgorithm: 'ed25519',
    },
  });
  return signManifest(sealed);
}

test.each(['missing', 'overlap', 'future_selection', 'wrong_candidate'])(
  'signed independent=true cannot override %s selection provenance', async kind => {
    const context = buildContext();
    const manifest = buildManifest(context);
    if (kind === 'missing') delete manifest.walkForward.selectionUsage;
    if (kind === 'overlap') manifest.walkForward.selectionUsage.ranges[1].end = '2025-04-01';
    if (kind === 'future_selection') manifest.walkForward.selectionUsage.ranges.forEach(range => {
      range.start = '2025-08-01'; range.end = '2025-09-01';
    });
    if (kind === 'wrong_candidate') manifest.walkForward.selectionUsage.candidateParameterHash = '9'.repeat(64);
    const result = await verifyPromotionEvidenceManifest({ manifest: signManifest(sealPromotionEvidenceManifest(manifest)),
      ...context, ledgerVerifier: buildLedgerVerifier() });
    expect(result.valid).toBe(false);
    expect(result.checks).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'walk-forward evaluation excludes all candidate-selection data', status: 'FAIL' }),
    ]));
  }
);

function buildLedgerVerifier(overrides = {}) {
  return jest.fn(async () => ({
    valid: true,
    status: 'verified',
    sha256: HASHES.ledger,
    rows: 42,
    ...overrides,
  }));
}

describe('symbolCustomPromotionEvidenceService', () => {
  test('accepts a sealed, identity-bound E5 evidence chain', async () => {
    const context = buildContext();
    const manifest = buildManifest(context);
    const result = await verifyPromotionEvidenceManifest({
      manifest,
      ...context,
      ledgerVerifier: buildLedgerVerifier(),
    });

    expect(result.valid).toBe(true);
    expect(result.decision).toBe('PASS');
    expect(result.digest).toBe(computePromotionEvidenceDigest(manifest));
    expect(result.checks.every((check) => check.status === 'PASS')).toBe(true);
  });

  test('does not allow caller policy overrides to weaken default gates', async () => {
    const context = buildContext();
    const manifest = buildManifest(context);
    manifest.walkForward.windows[0].summary.profitFactor = 1.1;
    const resealed = signManifest(sealPromotionEvidenceManifest(manifest));

    const result = await verifyPromotionEvidenceManifest({
      manifest: resealed,
      ...context,
      policy: {
        walkForward: { minProfitFactor: 1 },
        holdout: { exposureCount: 2 },
      },
      ledgerVerifier: buildLedgerVerifier(),
    });

    expect(result.valid).toBe(false);
    expect(result.policy.walkForward.minProfitFactor).toBe(1.5);
    expect(result.policy.holdout.exposureCount).toBe(1);
    expect(result.checks).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'walk-forward window wf-1 profitFactor >= 1.5', status: 'FAIL' }),
    ]));
  });

  test('rejects post-seal tampering', async () => {
    const context = buildContext();
    const manifest = buildManifest(context);
    manifest.forwardPaper.summary.netPnl = 999;

    const result = await verifyPromotionEvidenceManifest({
      manifest,
      ...context,
      ledgerVerifier: buildLedgerVerifier(),
    });

    expect(result.valid).toBe(false);
    expect(result.checks).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'promotion evidence integrity digest valid', status: 'FAIL' }),
    ]));
  });

  test('rejects a signed receipt when no trusted approval public key is supplied', async () => {
    const context = buildContext();
    const { approvalPublicKey: _approvalPublicKey, ...contextWithoutKey } = context;
    const result = await verifyPromotionEvidenceManifest({
      manifest: buildManifest(context),
      ...contextWithoutKey,
      ledgerVerifier: buildLedgerVerifier(),
    });

    expect(result.valid).toBe(false);
    expect(result.checks).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'human approval Ed25519 signature valid', status: 'FAIL' }),
    ]));
  });

  test('rejects overlapping walk-forward windows and unsupported forward Paper evidence', async () => {
    const context = buildContext();
    const manifest = buildManifest(context);
    manifest.walkForward.windows[1].start = '2025-02-15T00:00:00.000Z';
    manifest.forwardPaper.status = 'failed';
    const resealed = signManifest(sealPromotionEvidenceManifest(manifest));

    const result = await verifyPromotionEvidenceManifest({
      manifest: resealed,
      ...context,
      ledgerVerifier: buildLedgerVerifier(),
    });

    expect(result.valid).toBe(false);
    expect(result.checks).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'walk-forward windows are valid and non-overlapping', status: 'FAIL' }),
      expect.objectContaining({ name: 'fixed-version forward Paper evidence supported', status: 'FAIL' }),
    ]));
  });

  test('rejects evidence when execution identity or immutable ledger drifts', async () => {
    const context = buildContext();
    const result = await verifyPromotionEvidenceManifest({
      manifest: buildManifest(context),
      ...context,
      currentBinding: {
        ...context.currentBinding,
        currentExecutionCodeIdentity: '9'.repeat(64),
      },
      ledgerVerifier: buildLedgerVerifier({ rows: 41 }),
    });

    expect(result.valid).toBe(false);
    expect(result.checks).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'promotion evidence matches current execution code', status: 'FAIL' }),
      expect.objectContaining({ name: 'trial ledger is complete and immutable', status: 'FAIL' }),
    ]));
  });

  test('rejects a ledger reference outside the configured research-ledger root', async () => {
    const context = buildContext();
    const manifest = buildManifest(context);
    manifest.trialLedger.path = path.resolve(getTrialLedgerRoot(), '..', 'outside.jsonl.gz');
    const resealed = signManifest(sealPromotionEvidenceManifest(manifest));

    const result = await verifyPromotionEvidenceManifest({
      manifest: resealed,
      ...context,
      ledgerVerifier: buildLedgerVerifier(),
    });

    expect(result.valid).toBe(false);
    expect(result.checks).toEqual(expect.arrayContaining([
      expect.objectContaining({
        name: 'trial ledger path is inside configured research ledger root',
        status: 'FAIL',
      }),
    ]));
  });
});

test.each(['old_receipt', 'missing_drawdown'])('a signed manifest cannot certify %s forward evidence', async kind => {
  const context = buildContext();
  const manifest = buildManifest(context);
  if (kind === 'old_receipt') delete manifest.forwardPaper.receiptVersion;
  else manifest.forwardPaper.summary.maxDrawdown = null;
  const result = await verifyPromotionEvidenceManifest({ manifest: signManifest(sealPromotionEvidenceManifest(manifest)),
    ...context, ledgerVerifier: buildLedgerVerifier() });
  expect(result.valid).toBe(false);
  expect(result.checks).toEqual(expect.arrayContaining([
    expect.objectContaining({ name: 'fixed-version forward Paper evidence supported', status: 'FAIL' }),
  ]));
});
