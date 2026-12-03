const {
  SOURCE_RECEIPT_VERSIONS,
  assemblePromotionEvidenceManifest,
  attachPromotionApprovalSignature,
  buildForwardPaperEvidenceReceipt,
  buildHoldoutEvidenceReceipt,
  buildProfitEvidenceSummary,
  buildPromotionAuditReceipt,
  buildWalkForwardEvidenceReceipt,
  computeSourceReceiptDigest,
  sealSourceReceipt,
  signalSetComparison,
} = require('../src/services/symbolCustomPromotionEvidenceAssemblerService');
const { sha256, stableStringify } = require('../src/services/backtestDataQualityService');
const { getRoot: getTrialLedgerRoot } = require('../src/services/researchTrialLedgerService');
const path = require('path');

const HASHES = Object.freeze({
  research: 'a'.repeat(64),
  execution: 'b'.repeat(64),
  parameters: 'c'.repeat(64),
  riskConfig: 'd'.repeat(64),
  data: 'e'.repeat(64),
  ledger: 'f'.repeat(64),
  result: '1'.repeat(64),
});

const FORWARD_ACCOUNT = 'acct_' + 'a'.repeat(20);

function forwardInputs(fixture) {
  const identity = { accountKey: FORWARD_ACCOUNT, researchIdentity: HASHES.research, executionCodeIdentity: HASHES.execution };
  const at = (day, hour = 0) => new Date(Date.UTC(2025, 8, 1 + day, hour)).toISOString();
  return {
    researchRun: fixture.researchRun,
    currentBinding: fixture.currentBinding,
    campaign: { start: '2025-09-01', end: '2026-09-01', initialBalance: 500, accountKey: FORWARD_ACCOUNT },
    paperTrades: Array.from({ length: 100 }, (_, index) => ({
      ...identity, status: 'CLOSED', scope: 'paper',
      mt5PositionId: String(7001 + index), mt5CloseDealId: String(9001 + index),
      openedAt: at(index % 60, 8), closedAt: at(index % 60, 9),
      pnl: index % 4 === 0 ? -0.5 : 1, costReconciled: true,
      brokerEvidenceVerified: true, pnlSource: 'BROKER_EXACT_DEALS',
    })),
    dailyObservations: Array.from({ length: 60 }, (_, index) => ({ ...identity, status: 'complete', tradingDate: at(index) })),
    parityAudits: Array.from({ length: 20 }, (_, index) => ({
      ...identity, status: 'matched', identity: 'signal-' + index, signalTime: at(index, 7),
    })),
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

function buildFixture() {
  const symbolCustom = {
    _id: 'sc-assembler',
    symbol: 'NAS100',
    logicName: 'NAS100_INDEX_OPENING_RANGE_MOMENTUM_V2',
    symbolCustomName: 'NAS100_INDEX_OPENING_RANGE_MOMENTUM_V2',
  };
  const costContract = { spreadMode: 'broker_observed', slippagePoints: 4 };
  const riskContract = { maxRiskPerTradePct: 0.1, maxDailyTrades: 1 };
  const costContractHash = sha256(stableStringify(costContract));
  const riskContractHash = sha256(stableStringify(riskContract));
  const researchRun = {
    _id: 'run-assembler',
    source: 'symbolCustom',
    symbolCustomId: symbolCustom._id,
    symbolCustomName: symbolCustom.symbolCustomName,
    logicName: symbolCustom.logicName,
    symbol: symbolCustom.symbol,
    researchIdentity: HASHES.research,
    folds: [{ id: 'selection', train: { start: '2024-01-01', end: '2024-07-01' },
      validation: { start: '2024-07-01', end: '2025-01-01' } }],
    dataSnapshot: { snapshotHash: HASHES.data },
    costContract,
    riskContract,
    trialLedger: {
      path: path.join(getTrialLedgerRoot(), 'run-assembler.jsonl.gz'),
      format: 'jsonl.gz',
      rows: 42,
      sha256: HASHES.ledger,
      complete: true,
    },
  };
  const identity = {
    researchRunId: researchRun._id,
    researchIdentity: HASHES.research,
    costContractHash,
    riskContractHash,
  };
  const walkForwardReceipt = sealSourceReceipt({
    version: SOURCE_RECEIPT_VERSIONS.walkForward,
    source: 'walkForwardResearchService',
    ...identity,
    evidence: {
      validationMode: 'anchored_walk_forward_v2',
      selectionUsage: require('../src/services/walkForwardEvidenceContract').buildSelectionUsage(
        researchRun, { parameterHash: HASHES.parameters }),
      totalTrades: 540,
      windows: [
        ['wf-1', '2025-01-01T00:00:00.000Z', '2025-03-01T00:00:00.000Z'],
        ['wf-2', '2025-03-01T00:00:00.000Z', '2025-05-01T00:00:00.000Z'],
        ['wf-3', '2025-05-01T00:00:00.000Z', '2025-07-01T00:00:00.000Z'],
      ].map(([id, start, end]) => ({
        id,
        start,
        end,
        independent: true,
        researchIdentity: HASHES.research,
        costContractHash,
        riskContractHash,
        summary: buildSummary(),
      })),
    },
  });
  const holdoutReceipt = sealSourceReceipt({
    version: SOURCE_RECEIPT_VERSIONS.holdout,
    source: 'walkForwardResearchService',
    ...identity,
    evidence: {
      status: 'passed',
      exposureCount: 1,
      resultHash: HASHES.result,
      start: '2025-07-01T00:00:00.000Z',
      end: '2025-09-01T00:00:00.000Z',
      researchIdentity: HASHES.research,
      costContractHash,
      riskContractHash,
      summary: buildSummary({ trades: 120 }),
    },
  });
  const forwardPaperReceipt = sealSourceReceipt({
    version: SOURCE_RECEIPT_VERSIONS.forwardPaper,
    source: 'symbolCustomForwardPaperEvidenceService',
    ...identity,
    executionCodeIdentity: HASHES.execution,
    evidence: {
      status: 'supported',
      receiptVersion: SOURCE_RECEIPT_VERSIONS.forwardPaper,
      accountKey: FORWARD_ACCOUNT,
      initialBalance: 500,
      sampleIssues: 0,
      start: '2025-09-01T00:00:00.000Z',
      end: '2026-09-01T00:00:00.000Z',
      tradingDays: 240,
      researchIdentity: HASHES.research,
      executionCodeIdentity: HASHES.execution,
      costContractHash,
      riskContractHash,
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
  });
  const auditReceipt = sealSourceReceipt({
    version: SOURCE_RECEIPT_VERSIONS.audits,
    source: 'symbolCustomPromotionAuditService',
    ...identity,
    evidence: {
      baselinesPassed: true,
      concentrationPassed: true,
      parameterStabilityPassed: true,
      brokerCostsVerified: true,
      brokerRiskVerified: true,
      trialDebtComplete: true,
    },
  });
  researchRun.promotionEvidence = { walkForwardReceipt, holdoutReceipt,
    frozenCandidate: { parameterHash: HASHES.parameters } };
  return {
    symbolCustom,
    currentBinding: {
      currentExecutionCodeIdentity: HASHES.execution,
      currentParameterHash: HASHES.parameters,
      currentRiskConfigHash: HASHES.riskConfig,
    },
    validationReport: {
      symbolCustomId: symbolCustom._id,
      logicName: symbolCustom.logicName,
      symbol: symbolCustom.symbol,
      status: 'passed',
    },
    researchRun,
    forwardPaperReceipt,
    auditReceipt,
    approvalRequest: {
      decision: 'APPROVE_LIVE_READY',
      scope: 'symbol_custom_live_ready',
      approvedBy: 'risk-owner',
      approvedAt: '2026-09-03T00:00:00.000Z',
      keyId: 'risk-owner-ed25519',
      signatureAlgorithm: 'ed25519',
    },
    generatedAt: '2026-09-02T00:00:00.000Z',
    ledgerVerifier: jest.fn(async () => ({
      valid: true,
      status: 'verified',
      sha256: HASHES.ledger,
      rows: 42,
    })),
  };
}

describe('symbolCustomPromotionEvidenceAssemblerService', () => {
  test('non-overlapping reused validation windows are selection evidence, not independent evaluation', () => {
    const fixture = buildFixture();
    const windows = [
      { start: '2025-01-01', end: '2025-03-01' },
      { start: '2025-03-01', end: '2025-05-01' },
      { start: '2025-05-01', end: '2025-07-01' },
    ];
    fixture.researchRun.folds = windows.map((range, i) => ({ id: `f${i}`,
      train: { start: '2024-01-01', end: range.start }, validation: range }));
    const receipt = buildWalkForwardEvidenceReceipt({ researchRun: fixture.researchRun, windows });
    expect(receipt.evidence.windows.every(window => window.independent === false)).toBe(true);
    expect(receipt.evidence.selectionUsage.ranges).toHaveLength(6);
  });

  test('missing selection provenance cannot be inferred from evaluation dates', () => {
    const fixture = buildFixture();
    delete fixture.researchRun.folds;
    const receipt = buildWalkForwardEvidenceReceipt({ researchRun: fixture.researchRun,
      windows: [{ start: '2025-01-01', end: '2025-03-01' }] });
    expect(receipt.evidence.windows[0].independent).toBe(false);
  });

  test('assembler rejects selection ranges omitted from a correctly sealed receipt', async () => {
    const fixture = buildFixture();
    fixture.researchRun.folds.push({ id: 'later-selection', train: { start: '2024-01-01', end: '2025-01-01' },
      validation: { start: '2025-01-01', end: '2025-03-01' } });
    const result = await assemblePromotionEvidenceManifest(fixture);
    expect(result.blockers).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'WALK_FORWARD_SELECTION_USAGE_UNVERIFIED' }),
    ]));
  });

  test('assembles an E5 draft only from sealed canonical source receipts', async () => {
    const fixture = buildFixture();
    const result = await assemblePromotionEvidenceManifest(fixture);

    expect(result.status).toBe('ready_for_signature');
    expect(result.blockers).toEqual([]);
    expect(result.manifest.subject).toEqual({
      symbolCustomId: fixture.symbolCustom._id,
      logicName: fixture.symbolCustom.logicName,
      symbol: 'NAS100',
    });
    expect(result.manifest.identity.recordParameterHash).toBe(HASHES.parameters);
    expect(result.manifest.walkForward.totalTrades).toBe(540);
    expect(result.digest).toMatch(/^[a-f0-9]{64}$/);
    expect(result.manifest.humanApproval.signature).toBeUndefined();
  });

  test('attaches an external approval signature without changing the evidence digest', async () => {
    const result = await assemblePromotionEvidenceManifest(buildFixture());
    const signed = attachPromotionApprovalSignature(result.manifest, 'base64-signature');

    expect(signed.integrity.digest).toBe(result.digest);
    expect(signed.humanApproval.evidenceDigest).toBe(result.digest);
    expect(signed.humanApproval.signature).toBe('base64-signature');
  });

  test('rejects a receipt changed after it was generated', async () => {
    const fixture = buildFixture();
    fixture.researchRun.promotionEvidence.walkForwardReceipt.evidence.totalTrades = 999;
    const result = await assemblePromotionEvidenceManifest(fixture);

    expect(result.status).toBe('blocked');
    expect(result.manifest).toBeNull();
    expect(result.blockers).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'WALKFORWARD_RECEIPT_INTEGRITY_INVALID' }),
    ]));
  });

  test('rejects a legacy ResearchRun with no promotion source receipts', async () => {
    const fixture = buildFixture();
    delete fixture.researchRun.promotionEvidence;
    const result = await assemblePromotionEvidenceManifest(fixture);

    expect(result.status).toBe('blocked');
    expect(result.manifest).toBeNull();
    expect(result.blockers).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'WALKFORWARD_RECEIPT_MISSING' }),
      expect.objectContaining({ code: 'HOLDOUT_RECEIPT_MISSING' }),
    ]));
  });

  test('rejects a trial ledger whose current bytes or row count drifted', async () => {
    const fixture = buildFixture();
    fixture.ledgerVerifier = jest.fn(async () => ({
      valid: false,
      status: 'hash_mismatch',
      sha256: '9'.repeat(64),
      rows: 41,
    }));
    const result = await assemblePromotionEvidenceManifest(fixture);

    expect(result.status).toBe('blocked');
    expect(result.blockers).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'TRIAL_LEDGER_VERIFICATION_FAILED' }),
    ]));
  });

  test('source receipt digest is deterministic and excludes only integrity', () => {
    const receipt = sealSourceReceipt({ version: 'test', payload: { b: 2, a: 1 } });
    expect(receipt.integrity.digest).toBe(computeSourceReceiptDigest(receipt));
  });

  test('reports partial stress signal overlap without positional undercounting', () => {
    const trade = (day) => ({
      side: 'BUY',
      entryTime: `2025-01-${String(day).padStart(2, '0')}T00:00:00.000Z`,
      pnl: 1,
    });
    expect(signalSetComparison([trade(1), trade(2), trade(3)], [trade(1), trade(3)])).toEqual({
      comparable: false,
      matchRate: 0.666667,
    });
  });

  test('derives walk-forward and holdout summaries from raw baseline and stress trades', () => {
    const fixture = buildFixture();
    fixture.researchRun.validationMode = 'anchored_walk_forward_v2';
    fixture.researchRun.holdout = {
      period: { start: '2025-07-01T00:00:00.000Z', end: '2025-09-01T00:00:00.000Z' },
      exposureCount: 1,
      frozenCandidate: { parameterKey: 'p=1' },
    };
    const makeTrades = (count, lossEvery = 3) => Array.from({ length: count }, (_, index) => ({
      symbol: 'NAS100',
      side: index % 2 ? 'BUY' : 'SELL',
      entryTime: new Date(Date.UTC(2025, 0, 1 + (index % 60), index % 24)).toISOString(),
      pnl: index % lossEvery === 0 ? -0.7 : 1,
    }));
    const baselineTrades = makeTrades(180);
    const stressTrades = makeTrades(180, 4);
    const summary = buildProfitEvidenceSummary({ baselineTrades, stressTrades });
    expect(summary).toMatchObject({ trades: 180 });
    expect(summary.profitFactor).toBeGreaterThan(1.5);
    expect(summary.stressProfitFactor).toBeGreaterThan(1.3);
    expect(summary.stressSignalSetComparable).toBe(true);
    expect(summary.stressSignalSetMatchRate).toBe(1);
    expect(summary.topFivePercentRemovedNetPnl).toBeGreaterThan(0);

    const oneSidedAcrossMonths = Array.from({ length: 90 }, (_, index) => ({
      side: 'BUY',
      entryTime: new Date(Date.UTC(2025, index < 30 ? 0 : (index < 60 ? 1 : 2), 1 + (index % 28))).toISOString(),
      pnl: 1,
    }));
    expect(buildProfitEvidenceSummary({
      baselineTrades: oneSidedAcrossMonths,
      stressTrades: oneSidedAcrossMonths,
    }).maxPositiveContributionShare).toBeLessThanOrEqual(0.35);

    const windows = [
      { id: 'wf-1', start: '2025-01-01', end: '2025-03-01', baselineTrades, stressTrades },
      { id: 'wf-2', start: '2025-03-01', end: '2025-05-01', baselineTrades, stressTrades },
      { id: 'wf-3', start: '2025-05-01', end: '2025-07-01', baselineTrades, stressTrades },
    ];
    const walkReceipt = buildWalkForwardEvidenceReceipt({ researchRun: fixture.researchRun, windows });
    const holdoutReceipt = buildHoldoutEvidenceReceipt({ researchRun: fixture.researchRun, baselineTrades, stressTrades });
    expect(walkReceipt.evidence.totalTrades).toBe(540);
    expect(walkReceipt.integrity.digest).toBe(computeSourceReceiptDigest(walkReceipt));
    expect(holdoutReceipt.evidence.exposureCount).toBe(1);
    expect(holdoutReceipt.evidence.resultHash).toMatch(/^[a-f0-9]{64}$/);
  });

  test('derives forward Paper and audit receipts from identity-bound raw records', () => {
    const fixture = buildFixture();
    const forwardReceipt = buildForwardPaperEvidenceReceipt(forwardInputs(fixture));
    expect(forwardReceipt.evidence).toMatchObject({
      status: 'supported',
      tradingDays: 60,
      summary: { trades: 100, netPnl: 62.5, profitFactor: 6 },
      parity: { status: 'passed', matchedSignals: 20, matchRate: 1, costReconciled: true },
    });

    const auditReceipt = buildPromotionAuditReceipt({
      researchRun: fixture.researchRun,
      auditRecords: ['baselines', 'concentration', 'parameter_stability', 'broker_costs', 'broker_risk', 'trial_debt']
        .map((name) => ({ name, status: 'passed', sourceHash: HASHES.data })),
    });
    expect(Object.values(auditReceipt.evidence).every(Boolean)).toBe(true);
  });
});

test('uses unique native positions and signals even when copied rows have different database IDs', () => {
  const input = forwardInputs(buildFixture());
  input.paperTrades = Array.from({ length: 100 }, (_, index) => ({ ...input.paperTrades[index % 2], _id: 'copied-' + index }));
  input.parityAudits = Array.from({ length: 20 }, (_, index) => ({ ...input.parityAudits[0], _id: 'copied-audit-' + index }));
  expect(buildForwardPaperEvidenceReceipt(input).evidence).toMatchObject({
    status: 'insufficient', tradingDays: 60, summary: { trades: 2, netPnl: 0.5 },
    parity: { matchedSignals: 1 },
  });
});

test('excludes prior observations and events on the exclusive end boundary', () => {
  const input = forwardInputs(buildFixture());
  input.campaign = { ...input.campaign, start: '2026-09-01', end: '2026-09-02' };
  input.paperTrades[0] = { ...input.paperTrades[0], openedAt: '2026-09-01T01:00:00Z', closedAt: '2026-09-02T00:00:00Z' };
  input.parityAudits[0].signalTime = '2026-09-02T00:00:00Z';
  expect(buildForwardPaperEvidenceReceipt(input).evidence).toMatchObject({
    status: 'insufficient', tradingDays: 0, summary: { trades: 0 }, parity: { matchedSignals: 0 },
  });
});

test('rejects missing initial balance and conflicting repeats in otherwise sufficient evidence', () => {
  const noBalance = forwardInputs(buildFixture());
  delete noBalance.campaign.initialBalance;
  expect(buildForwardPaperEvidenceReceipt(noBalance).evidence).toMatchObject({ status: 'insufficient', summary: { maxDrawdown: null } });

  const input = forwardInputs(buildFixture());
  input.paperTrades.push({ ...input.paperTrades[0], pnl: 99 });
  input.parityAudits.push({ ...input.parityAudits[0], status: 'mismatched' });
  input.dailyObservations.push({ ...input.dailyObservations[0], tradingDate: '2025-02-30' });
  expect(buildForwardPaperEvidenceReceipt(input).evidence).toMatchObject({
    status: 'insufficient', tradingDays: 60, sampleIssues: 3, summary: { trades: 100 },
  });
});

test('rejects a sealed v1 forward receipt before preparing a new promotion manifest', async () => {
  const fixture = buildFixture();
  fixture.forwardPaperReceipt = sealSourceReceipt({ ...fixture.forwardPaperReceipt, version: 'symbol_custom_forward_paper_evidence_v1' });
  const result = await assemblePromotionEvidenceManifest(fixture);
  expect(result.status).toBe('blocked');
  expect(result.blockers).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'FORWARDPAPER_RECEIPT_VERSION_INVALID' })]));
});

test('an unreconciled closed row cannot be counted as broker-confirmed Paper PnL', () => {
  const input = forwardInputs(buildFixture());
  input.paperTrades[0].brokerEvidenceVerified = false;
  expect(buildForwardPaperEvidenceReceipt(input).evidence).toMatchObject({
    status: 'insufficient', sampleIssues: 1, summary: { trades: 99 },
  });
});
