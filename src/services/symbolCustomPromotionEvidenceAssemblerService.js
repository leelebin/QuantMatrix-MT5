const {
  DEFAULT_PROMOTION_EVIDENCE_POLICY,
  PROMOTION_EVIDENCE_MANIFEST_VERSION,
  FORWARD_PAPER_RECEIPT_VERSION,
  sealPromotionEvidenceManifest,
  verifyPromotionEvidenceManifest,
} = require('./symbolCustomPromotionEvidenceService');
const { sha256, stableStringify } = require('./backtestDataQualityService');
const researchTrialLedgerService = require('./researchTrialLedgerService');
const { validTicket } = require('../utils/closeOwnershipContract');

const SOURCE_RECEIPT_VERSIONS = Object.freeze({
  walkForward: 'symbol_custom_walk_forward_evidence_v1',
  holdout: 'symbol_custom_holdout_evidence_v1',
  forwardPaper: FORWARD_PAPER_RECEIPT_VERSION,
  audits: 'symbol_custom_promotion_audits_v1',
});
const SOURCE_RECEIPT_PRODUCERS = Object.freeze({
  walkForward: 'walkForwardResearchService',
  holdout: 'walkForwardResearchService',
  forwardPaper: 'symbolCustomForwardPaperEvidenceService',
  audits: 'symbolCustomPromotionAuditService',
});
const HASH_PATTERN = /^[a-f0-9]{64}$/i;

function cloneValue(value) {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value));
}

function isHash(value) {
  return HASH_PATTERN.test(String(value || ''));
}

function normalizeSymbol(value) {
  return String(value || '').trim().toUpperCase();
}

function normalizeLogicName(symbolCustom = {}) {
  return String(
    symbolCustom.logicName
      || symbolCustom.registryLogicName
      || symbolCustom.symbolCustomName
      || ''
  ).trim();
}

function sourceReceiptPayload(receipt = {}) {
  const payload = cloneValue(receipt) || {};
  delete payload.integrity;
  return payload;
}

function computeSourceReceiptDigest(receipt = {}) {
  return sha256(stableStringify(sourceReceiptPayload(receipt)));
}

function sealSourceReceipt(receipt = {}) {
  const sealed = sourceReceiptPayload(receipt);
  sealed.integrity = {
    algorithm: 'sha256',
    digest: computeSourceReceiptDigest(sealed),
  };
  return sealed;
}

function validateSourceReceipt(receipt, expectedVersion, expectedSource, label, blockers) {
  if (!receipt || typeof receipt !== 'object') {
    blockers.push({ code: `${label.toUpperCase()}_RECEIPT_MISSING`, message: `${label} source receipt is missing.` });
    return false;
  }
  if (receipt.version !== expectedVersion) {
    blockers.push({
      code: `${label.toUpperCase()}_RECEIPT_VERSION_INVALID`,
      message: `${label} source receipt version must be ${expectedVersion}.`,
    });
  }
  if (receipt.source !== expectedSource) {
    blockers.push({
      code: `${label.toUpperCase()}_RECEIPT_SOURCE_INVALID`,
      message: `${label} source receipt producer must be ${expectedSource}.`,
    });
  }
  const digest = computeSourceReceiptDigest(receipt);
  if (receipt.integrity?.algorithm !== 'sha256' || receipt.integrity?.digest !== digest) {
    blockers.push({
      code: `${label.toUpperCase()}_RECEIPT_INTEGRITY_INVALID`,
      message: `${label} source receipt SHA-256 does not match its generated payload.`,
    });
  }
  return blockers.length === 0;
}

function addIdentityBlockers({ receipt, label, expected, blockers }) {
  const comparisons = [
    ['researchIdentity', expected.researchIdentity],
    ['costContractHash', expected.costContractHash],
    ['riskContractHash', expected.riskContractHash],
  ];
  if (label === 'forwardPaper') {
    comparisons.push(['executionCodeIdentity', expected.executionCodeIdentity]);
  }
  for (const [field, expectedValue] of comparisons) {
    if (!isHash(receipt?.[field]) || receipt[field] !== expectedValue) {
      blockers.push({
        code: `${label.toUpperCase()}_${field.replace(/[A-Z]/g, (letter) => `_${letter}`).toUpperCase()}_MISMATCH`,
        message: `${label}.${field} does not match the frozen evidence identity.`,
      });
    }
  }
}

function deriveDataSnapshotHash(researchRun = {}) {
  const snapshot = researchRun.dataSnapshot || {};
  const existing = snapshot.integrity?.digest || snapshot.snapshotHash || snapshot.snapshotId || snapshot.hash;
  return isHash(existing) ? existing : sha256(stableStringify(snapshot));
}

function deriveContractHash(contract = {}) {
  return sha256(stableStringify(contract || {}));
}

function tradePnl(trade = {}) {
  const value = Number(trade.netPnl ?? trade.profitLoss ?? trade.pnl ?? trade.profit);
  return Number.isFinite(value) ? value : 0;
}

function profitFactor(values = []) {
  const grossProfit = values.filter((value) => value > 0).reduce((sum, value) => sum + value, 0);
  const grossLoss = Math.abs(values.filter((value) => value < 0).reduce((sum, value) => sum + value, 0));
  return grossLoss > 0 ? Number((grossProfit / grossLoss).toFixed(6)) : (grossProfit > 0 ? null : 0);
}

function maxPositiveContributionShare(trades = []) {
  const positiveTotal = trades.map(tradePnl).filter((value) => value > 0).reduce((sum, value) => sum + value, 0);
  if (!(positiveTotal > 0)) return 0;
  const buckets = new Map();
  let attributableTrades = 0;
  for (const trade of trades) {
    const pnl = tradePnl(trade);
    if (!(pnl > 0)) continue;
    const time = new Date(trade.entryTime || trade.openedAt || trade.time);
    const keys = [];
    if (Number.isFinite(time.getTime())) keys.push(`month:${time.toISOString().slice(0, 7)}`);
    const cluster = trade.eventClusterId
      || trade.clusterId
      || trade.executionSignal?.metadata?.eventClusterId
      || trade.metadata?.eventClusterId;
    if (cluster != null && String(cluster).trim()) keys.push(`cluster:${String(cluster).trim()}`);
    if (keys.length > 0) attributableTrades += 1;
    for (const key of keys) {
      buckets.set(key, (buckets.get(key) || 0) + pnl);
    }
  }
  if (attributableTrades === 0) return 1;
  const maximum = Math.max(0, ...Array.from(buckets.values()));
  return Number((maximum / positiveTotal).toFixed(6));
}

function tradeSignalKey(trade = {}) {
  const time = trade.entryTime || trade.openedAt || trade.time;
  const epoch = new Date(time).getTime();
  if (!Number.isFinite(epoch)) return null;
  return `${new Date(epoch).toISOString()}|${String(trade.side || trade.type || 'UNKNOWN').toUpperCase()}`;
}

function signalSetComparison(baselineTrades = [], stressTrades = []) {
  const baseline = baselineTrades.map(tradeSignalKey);
  const stress = stressTrades.map(tradeSignalKey);
  if (baseline.some((key) => !key) || stress.some((key) => !key)) {
    return { comparable: false, matchRate: 0 };
  }
  const counts = new Map();
  for (const key of baseline) counts.set(key, (counts.get(key) || 0) + 1);
  let matches = 0;
  for (const key of stress) {
    const remaining = counts.get(key) || 0;
    if (remaining > 0) {
      matches += 1;
      counts.set(key, remaining - 1);
    }
  }
  const denominator = Math.max(baseline.length, stress.length, 1);
  return {
    comparable: baseline.length === stress.length && matches === baseline.length,
    matchRate: Number((matches / denominator).toFixed(6)),
  };
}

function buildProfitEvidenceSummary({ baselineTrades = [], stressTrades = [] } = {}) {
  const baseline = baselineTrades.map(tradePnl);
  const stress = stressTrades.map(tradePnl);
  const stressSignals = signalSetComparison(baselineTrades, stressTrades);
  const removedCount = baseline.length ? Math.max(1, Math.ceil(baseline.length * 0.05)) : 0;
  const removedProfit = [...baseline]
    .sort((left, right) => right - left)
    .slice(0, removedCount)
    .reduce((sum, value) => sum + value, 0);
  const netPnl = baseline.reduce((sum, value) => sum + value, 0);
  return {
    trades: baseline.length,
    netPnl: Number(netPnl.toFixed(6)),
    profitFactor: profitFactor(baseline),
    stressProfitFactor: profitFactor(stress),
    stressSignalSetComparable: stressSignals.comparable,
    stressSignalSetMatchRate: stressSignals.matchRate,
    topFivePercentRemovedNetPnl: Number((netPnl - removedProfit).toFixed(6)),
    maxPositiveContributionShare: maxPositiveContributionShare(baselineTrades),
  };
}

function buildReceiptIdentity(researchRun = {}) {
  return {
    researchRunId: researchRun._id,
    researchIdentity: researchRun.researchIdentity,
    costContractHash: deriveContractHash(researchRun.costContract),
    riskContractHash: deriveContractHash(researchRun.riskContract),
  };
}

function buildWalkForwardEvidenceReceipt({ researchRun, windows = [], frozenCandidate } = {}) {
  const { buildSelectionUsage, isIndependentWindow } = require('./walkForwardEvidenceContract');
  const selectionUsage = buildSelectionUsage(researchRun, frozenCandidate);
  const ordered = [...windows].sort((left, right) => Date.parse(left.start) - Date.parse(right.start));
  const evidenceWindows = ordered.map((window, index) => ({
    id: window.id || `wf-${index + 1}`,
    start: window.start,
    end: window.end,
    independent: isIndependentWindow(window, selectionUsage)
      && (index === 0 || Date.parse(window.start) >= Date.parse(ordered[index - 1].end)),
    researchIdentity: researchRun?.researchIdentity,
    costContractHash: deriveContractHash(researchRun?.costContract),
    riskContractHash: deriveContractHash(researchRun?.riskContract),
    summary: buildProfitEvidenceSummary(window),
  }));
  return sealSourceReceipt({
    version: SOURCE_RECEIPT_VERSIONS.walkForward,
    source: 'walkForwardResearchService',
    ...buildReceiptIdentity(researchRun),
    evidence: {
      validationMode: researchRun?.validationMode,
      selectionUsage,
      totalTrades: evidenceWindows.reduce((sum, window) => sum + window.summary.trades, 0),
      windows: evidenceWindows,
    },
  });
}

function profitEvidencePasses(summary = {}, policy = DEFAULT_PROMOTION_EVIDENCE_POLICY.holdout) {
  return Number(summary.trades) >= policy.minTrades
    && Number(summary.netPnl) > 0
    && Number(summary.profitFactor) >= policy.minProfitFactor
    && Number(summary.stressProfitFactor) >= policy.minStressProfitFactor
    && summary.stressSignalSetComparable === true
    && Number(summary.topFivePercentRemovedNetPnl) > 0
    && Number(summary.maxPositiveContributionShare) <= policy.maxPositiveContributionShare;
}

function buildHoldoutEvidenceReceipt({ researchRun, baselineTrades = [], stressTrades = [] } = {}) {
  const summary = buildProfitEvidenceSummary({ baselineTrades, stressTrades });
  const exposureCount = Number(researchRun?.holdout?.exposureCount) || 0;
  const resultHash = sha256(stableStringify({
    researchRunId: researchRun?._id,
    researchIdentity: researchRun?.researchIdentity,
    period: researchRun?.holdout?.period,
    frozenCandidate: researchRun?.holdout?.frozenCandidate,
    baselineTrades,
    stressTrades,
  }));
  const identity = buildReceiptIdentity(researchRun);
  return sealSourceReceipt({
    version: SOURCE_RECEIPT_VERSIONS.holdout,
    source: 'walkForwardResearchService',
    ...identity,
    evidence: {
      status: exposureCount === 1 && profitEvidencePasses(summary) ? 'passed' : 'failed',
      exposureCount,
      resultHash,
      start: researchRun?.holdout?.period?.start,
      end: researchRun?.holdout?.period?.end,
      researchIdentity: identity.researchIdentity,
      costContractHash: identity.costContractHash,
      riskContractHash: identity.riskContractHash,
      summary,
    },
  });
}

function maxDrawdownPercent(values = [], initialBalance) {
  let equity = Number(initialBalance);
  if (!(equity > 0)) return null;
  let peak = equity;
  let maximum = 0;
  for (const pnl of values) {
    equity += pnl;
    peak = Math.max(peak, equity);
    if (peak > 0) maximum = Math.max(maximum, ((peak - equity) / peak) * 100);
  }
  return Number(maximum.toFixed(6));
}

function maxConsecutiveLosses(values = []) {
  let current = 0;
  let maximum = 0;
  for (const value of values) {
    current = value < 0 ? current + 1 : 0;
    maximum = Math.max(maximum, current);
  }
  return maximum;
}

function forwardTime(value) {
  if (value instanceof Date) return value.getTime();
  if (typeof value !== 'string'
    || !/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2}))?$/.test(value)) return NaN;
  const day = value.slice(0, 10);
  const midnight = Date.parse(day + 'T00:00:00Z');
  if (!Number.isFinite(midnight) || new Date(midnight).toISOString().slice(0, 10) !== day) return NaN;
  return Date.parse(value);
}

function retainForwardSample(samples, key, sample) {
  if (samples.has(key)) return stableStringify(samples.get(key)) === stableStringify(sample);
  samples.set(key, sample);
  return true;
}

function buildForwardPaperEvidenceReceipt({
  researchRun,
  currentBinding,
  campaign = {},
  paperTrades = [],
  dailyObservations = [],
  parityAudits = [],
} = {}) {
  const identity = buildReceiptIdentity(researchRun);
  const expectedResearchIdentity = identity.researchIdentity;
  const expectedExecutionIdentity = currentBinding?.currentExecutionCodeIdentity;
  const start = forwardTime(campaign?.start);
  const end = forwardTime(campaign?.end);
  const { accountKey, initialBalance } = campaign || {};
  const validAccountKey = (key) => typeof key === 'string' && /^acct_[a-f0-9]{20}$/.test(key);
  const validCampaign = isHash(expectedResearchIdentity) && isHash(expectedExecutionIdentity)
    && validAccountKey(accountKey) && start < end && Number.isFinite(initialBalance) && initialBalance > 0
    && [paperTrades, dailyObservations, parityAudits].every(Array.isArray);
  const inPeriod = (time) => Number.isFinite(time) && time >= start && time < end;
  const isBound = (row) => row?.researchIdentity === expectedResearchIdentity
    && row?.executionCodeIdentity === expectedExecutionIdentity;
  const tradeSamples = new Map();
  const exitDealOwners = new Map();
  const observations = new Set();
  const auditSamples = new Map();
  let sampleIssues = 0;

  if (validCampaign) {
    for (const trade of paperTrades) {
      if (!isBound(trade) || trade.status !== 'CLOSED') continue;
      if (!validAccountKey(trade.accountKey)) {
        sampleIssues += 1;
        continue;
      }
      if (trade.accountKey !== accountKey) continue;
      const openedAt = forwardTime(trade.openedAt);
      const closedAt = forwardTime(trade.closedAt);
      if (!Number.isFinite(openedAt) || !Number.isFinite(closedAt) || openedAt > closedAt) {
        sampleIssues += 1;
        continue;
      }
      if (!inPeriod(openedAt) || !inPeriod(closedAt)) continue;
      const pnl = trade.netPnl ?? trade.profitLoss ?? trade.pnl;
      if ((trade.accountScope || trade.scope) !== 'paper' || (trade.scope && trade.scope !== 'paper')
        || trade.brokerEvidenceVerified !== true || trade.pnlSource !== 'BROKER_EXACT_DEALS'
        || !validTicket(trade.mt5PositionId) || !validTicket(trade.mt5CloseDealId) || !Number.isFinite(pnl)) {
        sampleIssues += 1;
        continue;
      }
      const positionId = String(trade.mt5PositionId);
      const exitDealId = String(trade.mt5CloseDealId);
      const exitOwner = exitDealOwners.get(exitDealId);
      const sample = { openedAt, closedAt, exitDealId, pnl, costReconciled: trade.costReconciled === true };
      if ((exitOwner && exitOwner !== positionId) || !retainForwardSample(tradeSamples, positionId, sample)) {
        sampleIssues += 1;
        continue;
      }
      exitDealOwners.set(exitDealId, positionId);
    }

    for (const receipt of dailyObservations) {
      if (!isBound(receipt) || receipt.status !== 'complete') continue;
      if (!validAccountKey(receipt.accountKey)) {
        sampleIssues += 1;
        continue;
      }
      if (receipt.accountKey !== accountKey) continue;
      const observedTime = forwardTime(receipt.tradingDate);
      if (!Number.isFinite(observedTime)) {
        sampleIssues += 1;
        continue;
      }
      const date = new Date(observedTime).toISOString().slice(0, 10);
      const dayStart = Date.parse(date + 'T00:00:00Z');
      if (dayStart >= start && dayStart + 86400000 <= end) observations.add(date);
    }

    for (const audit of parityAudits) {
      if (!isBound(audit) || !['matched', 'mismatched'].includes(audit.status)) continue;
      if (!validAccountKey(audit.accountKey)) {
        sampleIssues += 1;
        continue;
      }
      if (audit.accountKey !== accountKey) continue;
      const signalTime = forwardTime(audit.signalTime ?? audit.runtimeSignal?.entryCandleTime ?? audit.runtimeSignal?.candleTime);
      if (!Number.isFinite(signalTime)) {
        sampleIssues += 1;
        continue;
      }
      if (!inPeriod(signalTime)) continue;
      const signalId = audit.identity || audit.signalId;
      if (typeof signalId !== 'string' || !signalId.trim()
        || !retainForwardSample(auditSamples, signalId.trim(), { signalTime, status: audit.status })) {
        sampleIssues += 1;
      }
    }
  }

  const orderedTrades = [...tradeSamples.entries()]
    .sort(([leftId, left], [rightId, right]) => left.closedAt - right.closedAt || leftId.localeCompare(rightId))
    .map(([, trade]) => trade);
  const values = orderedTrades.map((trade) => trade.pnl);
  const matchedSignals = [...auditSamples.values()].filter((audit) => audit.status === 'matched').length;
  const matchRate = auditSamples.size ? matchedSignals / auditSamples.size : 0;
  const costReconciled = orderedTrades.length > 0 && orderedTrades.every((trade) => trade.costReconciled);
  const summary = {
    trades: orderedTrades.length,
    netPnl: Number(values.reduce((sum, value) => sum + value, 0).toFixed(6)),
    profitFactor: profitFactor(values),
    maxDrawdown: maxDrawdownPercent(values, initialBalance),
    maxConsecutiveLosses: maxConsecutiveLosses(values),
  };
  const policy = DEFAULT_PROMOTION_EVIDENCE_POLICY.forwardPaper;
  const parity = {
    status: auditSamples.size > 0 && matchedSignals === auditSamples.size ? 'passed' : 'failed',
    matchedSignals,
    matchRate: Number(matchRate.toFixed(6)),
    costReconciled,
  };
  const supported = validCampaign && sampleIssues === 0
    && observations.size >= policy.minTradingDays
    && summary.trades >= policy.minTrades
    && Number.isFinite(summary.netPnl) && summary.netPnl > 0
    && Number.isFinite(summary.profitFactor) && summary.profitFactor >= policy.minProfitFactor
    && Number.isFinite(summary.maxDrawdown) && summary.maxDrawdown <= policy.maxDrawdown
    && summary.maxConsecutiveLosses <= policy.maxConsecutiveLosses
    && parity.status === 'passed' && parity.matchedSignals >= policy.minMatchedSignals
    && matchRate >= policy.minMatchRate && parity.costReconciled;
  return sealSourceReceipt({
    version: SOURCE_RECEIPT_VERSIONS.forwardPaper,
    source: SOURCE_RECEIPT_PRODUCERS.forwardPaper,
    ...identity,
    executionCodeIdentity: expectedExecutionIdentity,
    evidence: {
      status: supported ? 'supported' : 'insufficient',
      receiptVersion: SOURCE_RECEIPT_VERSIONS.forwardPaper,
      start: campaign?.start,
      end: campaign?.end,
      accountKey,
      initialBalance,
      sampleIssues,
      tradingDays: observations.size,
      researchIdentity: expectedResearchIdentity,
      executionCodeIdentity: expectedExecutionIdentity,
      costContractHash: identity.costContractHash,
      riskContractHash: identity.riskContractHash,
      summary,
      parity,
    },
  });
}

function buildPromotionAuditReceipt({ researchRun, auditRecords = [] } = {}) {
  const mapping = {
    baselines: 'baselinesPassed',
    concentration: 'concentrationPassed',
    parameter_stability: 'parameterStabilityPassed',
    broker_costs: 'brokerCostsVerified',
    broker_risk: 'brokerRiskVerified',
    trial_debt: 'trialDebtComplete',
  };
  const evidence = {};
  for (const [name, field] of Object.entries(mapping)) {
    const record = auditRecords.find((item) => item.name === name);
    evidence[field] = record?.status === 'passed' && isHash(record?.sourceHash);
  }
  return sealSourceReceipt({
    version: SOURCE_RECEIPT_VERSIONS.audits,
    source: 'symbolCustomPromotionAuditService',
    ...buildReceiptIdentity(researchRun),
    evidence,
  });
}

function compareSubject({ symbolCustom, researchRun, blockers }) {
  const expectedLogic = normalizeLogicName(symbolCustom);
  if (researchRun?.source !== 'symbolCustom') {
    blockers.push({ code: 'RESEARCH_RUN_SOURCE_INVALID', message: 'ResearchRun source must be symbolCustom.' });
  }
  if (String(researchRun?.symbolCustomId || '') !== String(symbolCustom?._id || '')) {
    blockers.push({ code: 'RESEARCH_RUN_SYMBOL_CUSTOM_MISMATCH', message: 'ResearchRun does not belong to the current SymbolCustom record.' });
  }
  if (String(researchRun?.logicName || '').trim() !== expectedLogic) {
    blockers.push({ code: 'RESEARCH_RUN_LOGIC_MISMATCH', message: 'ResearchRun logic does not match the current SymbolCustom logic.' });
  }
  if (normalizeSymbol(researchRun?.symbol) !== normalizeSymbol(symbolCustom?.symbol)) {
    blockers.push({ code: 'RESEARCH_RUN_SYMBOL_MISMATCH', message: 'ResearchRun symbol does not match the current SymbolCustom symbol.' });
  }
}

function addHashBlocker(value, code, message, blockers) {
  if (!isHash(value)) blockers.push({ code, message });
}

function validateApprovalRequest(approval = {}, blockers) {
  const required = ['decision', 'scope', 'approvedBy', 'approvedAt', 'keyId', 'signatureAlgorithm'];
  for (const field of required) {
    if (!String(approval[field] || '').trim()) {
      blockers.push({ code: `APPROVAL_${field.replace(/[A-Z]/g, (letter) => `_${letter}`).toUpperCase()}_MISSING`, message: `Approval field ${field} is missing.` });
    }
  }
  if (approval.decision && approval.decision !== 'APPROVE_LIVE_READY') {
    blockers.push({ code: 'APPROVAL_DECISION_INVALID', message: 'Approval decision must be APPROVE_LIVE_READY.' });
  }
  if (approval.scope && approval.scope !== 'symbol_custom_live_ready') {
    blockers.push({ code: 'APPROVAL_SCOPE_INVALID', message: 'Approval scope must be symbol_custom_live_ready.' });
  }
  if (approval.signatureAlgorithm && approval.signatureAlgorithm !== 'ed25519') {
    blockers.push({ code: 'APPROVAL_ALGORITHM_INVALID', message: 'Approval signature algorithm must be ed25519.' });
  }
}

async function assemblePromotionEvidenceManifest({
  symbolCustom,
  currentBinding,
  validationReport,
  researchRun,
  forwardPaperReceipt,
  auditReceipt,
  approvalRequest,
  generatedAt = new Date().toISOString(),
  ledgerVerifier = researchTrialLedgerService.verifyLedger,
} = {}) {
  const blockers = [];
  if (!symbolCustom || !currentBinding || !validationReport || !researchRun) {
    return {
      status: 'blocked',
      manifest: null,
      blockers: [{ code: 'CANONICAL_SOURCE_MISSING', message: 'SymbolCustom, current binding, validation report, and ResearchRun are required.' }],
    };
  }

  compareSubject({ symbolCustom, researchRun, blockers });
  if (String(validationReport.symbolCustomId || '') !== String(symbolCustom._id || '')) {
    blockers.push({ code: 'VALIDATION_REPORT_SYMBOL_CUSTOM_MISMATCH', message: 'Validation report does not belong to the current SymbolCustom record.' });
  }
  if (String(validationReport.logicName || '').trim() !== normalizeLogicName(symbolCustom)) {
    blockers.push({ code: 'VALIDATION_REPORT_LOGIC_MISMATCH', message: 'Validation report logic does not match the current SymbolCustom logic.' });
  }
  if (normalizeSymbol(validationReport.symbol) !== normalizeSymbol(symbolCustom.symbol)) {
    blockers.push({ code: 'VALIDATION_REPORT_SYMBOL_MISMATCH', message: 'Validation report symbol does not match the current SymbolCustom symbol.' });
  }
  if (!researchRun.dataSnapshot || Object.keys(researchRun.dataSnapshot).length === 0) {
    blockers.push({ code: 'DATA_SNAPSHOT_MISSING', message: 'ResearchRun must reference an immutable data snapshot.' });
  }
  if (!researchRun.costContract || Object.keys(researchRun.costContract).length === 0) {
    blockers.push({ code: 'COST_CONTRACT_MISSING', message: 'ResearchRun cost contract is missing.' });
  }
  if (!researchRun.riskContract || Object.keys(researchRun.riskContract).length === 0) {
    blockers.push({ code: 'RISK_CONTRACT_MISSING', message: 'ResearchRun risk contract is missing.' });
  }
  const expected = {
    researchIdentity: researchRun.researchIdentity,
    executionCodeIdentity: currentBinding.currentExecutionCodeIdentity,
    recordParameterHash: currentBinding.currentParameterHash,
    recordRiskConfigHash: currentBinding.currentRiskConfigHash,
    dataSnapshotHash: deriveDataSnapshotHash(researchRun),
    costContractHash: deriveContractHash(researchRun.costContract),
    riskContractHash: deriveContractHash(researchRun.riskContract),
    validationReportHash: sha256(stableStringify(validationReport)),
  };

  for (const [field, value] of Object.entries(expected)) {
    addHashBlocker(value, `IDENTITY_${field.replace(/[A-Z]/g, (letter) => `_${letter}`).toUpperCase()}_INVALID`, `Derived ${field} is not a SHA-256 identity.`, blockers);
  }

  const promotionEvidence = researchRun.promotionEvidence || {};
  const walkForwardReceipt = promotionEvidence.walkForwardReceipt;
  const holdoutReceipt = promotionEvidence.holdoutReceipt;
  const expectedSelectionUsage = require('./walkForwardEvidenceContract').buildSelectionUsage(researchRun);
  if (!expectedSelectionUsage || stableStringify(expectedSelectionUsage)
    !== stableStringify(walkForwardReceipt?.evidence?.selectionUsage || null)) {
    blockers.push({ code: 'WALK_FORWARD_SELECTION_USAGE_UNVERIFIED',
      message: 'Walk-forward evidence must retain every ResearchRun train/validation selection range and frozen candidate.' });
  } else if (!(walkForwardReceipt?.evidence?.windows || []).length
    || walkForwardReceipt.evidence.windows.some(window => !require('./walkForwardEvidenceContract').isIndependentWindow(
      window, expectedSelectionUsage, { researchIdentity: expected.researchIdentity, parameterHash: expected.recordParameterHash }
    ))) {
    blockers.push({ code: 'WALK_FORWARD_SELECTION_LEAKAGE',
      message: 'Candidate-selection windows cannot also supply independent promotion evidence.' });
  }
  validateSourceReceipt(walkForwardReceipt, SOURCE_RECEIPT_VERSIONS.walkForward, SOURCE_RECEIPT_PRODUCERS.walkForward, 'walkForward', blockers);
  validateSourceReceipt(holdoutReceipt, SOURCE_RECEIPT_VERSIONS.holdout, SOURCE_RECEIPT_PRODUCERS.holdout, 'holdout', blockers);
  validateSourceReceipt(forwardPaperReceipt, SOURCE_RECEIPT_VERSIONS.forwardPaper, SOURCE_RECEIPT_PRODUCERS.forwardPaper, 'forwardPaper', blockers);
  validateSourceReceipt(auditReceipt, SOURCE_RECEIPT_VERSIONS.audits, SOURCE_RECEIPT_PRODUCERS.audits, 'audits', blockers);

  for (const [label, receipt] of [
    ['walkForward', walkForwardReceipt],
    ['holdout', holdoutReceipt],
    ['forwardPaper', forwardPaperReceipt],
    ['audits', auditReceipt],
  ]) {
    if (receipt) {
      addIdentityBlockers({ receipt, label, expected, blockers });
      if (String(receipt.researchRunId || '') !== String(researchRun._id || '')) {
        blockers.push({ code: `${label.toUpperCase()}_RESEARCH_RUN_MISMATCH`, message: `${label} receipt belongs to another ResearchRun.` });
      }
    }
  }

  const ledger = researchRun.trialLedger || {};
  let ledgerVerification;
  try {
    ledgerVerification = await ledgerVerifier(ledger);
  } catch (error) {
    ledgerVerification = { valid: false, status: 'error', error: error.message };
  }
  if (
    ledger.complete !== true
    || ledger.format !== 'jsonl.gz'
    || !isHash(ledger.sha256)
    || !(Number(ledger.rows) > 0)
    || ledgerVerification?.valid !== true
    || ledgerVerification.sha256 !== ledger.sha256
    || Number(ledgerVerification.rows) !== Number(ledger.rows)
  ) {
    blockers.push({
      code: 'TRIAL_LEDGER_VERIFICATION_FAILED',
      message: 'ResearchRun trial ledger is missing, incomplete, or does not match the on-disk SHA-256 and row count.',
      verification: cloneValue(ledgerVerification),
    });
  }

  validateApprovalRequest(approvalRequest || {}, blockers);
  if (blockers.length > 0) {
    return { status: 'blocked', manifest: null, blockers, ledgerVerification };
  }

  const manifest = sealPromotionEvidenceManifest({
    version: PROMOTION_EVIDENCE_MANIFEST_VERSION,
    evidenceLevel: 'E5',
    generatedAt,
    subject: {
      symbolCustomId: symbolCustom._id,
      logicName: normalizeLogicName(symbolCustom),
      symbol: normalizeSymbol(symbolCustom.symbol),
    },
    identity: expected,
    walkForward: cloneValue(walkForwardReceipt.evidence),
    trialLedger: cloneValue(ledger),
    holdout: cloneValue(holdoutReceipt.evidence),
    forwardPaper: cloneValue(forwardPaperReceipt.evidence),
    audits: cloneValue(auditReceipt.evidence),
    humanApproval: {
      decision: approvalRequest.decision,
      scope: approvalRequest.scope,
      approvedBy: approvalRequest.approvedBy,
      approvedAt: approvalRequest.approvedAt,
      keyId: approvalRequest.keyId,
      signatureAlgorithm: approvalRequest.signatureAlgorithm,
    },
  });

  const preflight = await verifyPromotionEvidenceManifest({
    manifest,
    symbolCustom,
    currentBinding,
    validationReport,
    evaluatedAt: new Date(),
    ledgerVerifier,
  });
  const allowedUnsignedChecks = new Set([
    'human approval receipt complete and digest-bound',
    'human approval Ed25519 signature valid',
  ]);
  const evidenceFailures = preflight.checks.filter((check) => (
    check.status === 'FAIL' && !allowedUnsignedChecks.has(check.name)
  ));
  if (evidenceFailures.length > 0) {
    return {
      status: 'blocked',
      manifest: null,
      blockers: evidenceFailures.map((check) => ({
        code: 'PROMOTION_EVIDENCE_PREFLIGHT_FAILED',
        check: check.name,
        message: check.message,
      })),
      ledgerVerification,
      preflight,
    };
  }

  return {
    status: 'ready_for_signature',
    manifest,
    digest: manifest.integrity.digest,
    blockers: [],
    ledgerVerification,
    preflight,
  };
}

function attachPromotionApprovalSignature(manifest, signature) {
  if (!manifest?.integrity?.digest || !manifest?.humanApproval) {
    throw new Error('A sealed promotion evidence draft is required.');
  }
  const value = String(signature || '').trim();
  if (!value) throw new Error('An Ed25519 approval signature is required.');
  const signed = cloneValue(manifest);
  signed.humanApproval.evidenceDigest = signed.integrity.digest;
  signed.humanApproval.signature = value;
  return signed;
}

module.exports = {
  SOURCE_RECEIPT_VERSIONS,
  SOURCE_RECEIPT_PRODUCERS,
  assemblePromotionEvidenceManifest,
  attachPromotionApprovalSignature,
  buildForwardPaperEvidenceReceipt,
  buildHoldoutEvidenceReceipt,
  buildProfitEvidenceSummary,
  buildPromotionAuditReceipt,
  buildWalkForwardEvidenceReceipt,
  computeSourceReceiptDigest,
  maxPositiveContributionShare,
  sealSourceReceipt,
  signalSetComparison,
};
