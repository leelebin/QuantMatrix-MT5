const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const { sha256, stableStringify } = require('./backtestDataQualityService');
const researchTrialLedgerService = require('./researchTrialLedgerService');

const PROMOTION_EVIDENCE_MANIFEST_VERSION = 'symbol_custom_promotion_evidence_v1';
const FORWARD_PAPER_RECEIPT_VERSION = 'symbol_custom_forward_paper_evidence_v2';
const HASH_PATTERN = /^[a-f0-9]{64}$/i;

const DEFAULT_PROMOTION_EVIDENCE_POLICY = Object.freeze({
  walkForward: Object.freeze({
    validationMode: 'anchored_walk_forward_v2',
    minWindows: 3,
    minTotalTrades: 500,
    minTradesPerWindow: 100,
    minProfitFactor: 1.5,
    minStressProfitFactor: 1.3,
    maxPositiveContributionShare: 0.35,
  }),
  holdout: Object.freeze({
    minTrades: 100,
    minProfitFactor: 1.5,
    minStressProfitFactor: 1.3,
    maxPositiveContributionShare: 0.35,
    exposureCount: 1,
  }),
  forwardPaper: Object.freeze({
    minTradingDays: 60,
    minTrades: 100,
    minProfitFactor: 1.2,
    maxDrawdown: 15,
    maxConsecutiveLosses: 4,
    minMatchedSignals: 20,
    minMatchRate: 0.95,
  }),
});

function cloneValue(value) {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value));
}

function buildCheck(name, passed, message, details = {}) {
  return {
    name,
    status: passed ? 'PASS' : 'FAIL',
    message,
    ...cloneValue(details),
  };
}

function toNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function toTime(value) {
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : null;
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

function isPathInsideRoot(filePath, rootPath) {
  if (!filePath || !rootPath) return false;
  const relative = path.relative(path.resolve(rootPath), path.resolve(filePath));
  return relative.length > 0
    && !relative.startsWith(`..${path.sep}`)
    && relative !== '..'
    && !path.isAbsolute(relative);
}

function stricterMinimum(defaultValue, overrideValue) {
  const override = toNumber(overrideValue);
  return override == null ? defaultValue : Math.max(defaultValue, override);
}

function stricterMaximum(defaultValue, overrideValue) {
  const override = toNumber(overrideValue);
  return override == null ? defaultValue : Math.min(defaultValue, override);
}

function resolvePolicy(overrides = {}) {
  const walkForward = overrides.walkForward || {};
  const holdout = overrides.holdout || {};
  const forwardPaper = overrides.forwardPaper || {};
  return {
    walkForward: {
      validationMode: DEFAULT_PROMOTION_EVIDENCE_POLICY.walkForward.validationMode,
      minWindows: stricterMinimum(DEFAULT_PROMOTION_EVIDENCE_POLICY.walkForward.minWindows, walkForward.minWindows),
      minTotalTrades: stricterMinimum(DEFAULT_PROMOTION_EVIDENCE_POLICY.walkForward.minTotalTrades, walkForward.minTotalTrades),
      minTradesPerWindow: stricterMinimum(DEFAULT_PROMOTION_EVIDENCE_POLICY.walkForward.minTradesPerWindow, walkForward.minTradesPerWindow),
      minProfitFactor: stricterMinimum(DEFAULT_PROMOTION_EVIDENCE_POLICY.walkForward.minProfitFactor, walkForward.minProfitFactor),
      minStressProfitFactor: stricterMinimum(DEFAULT_PROMOTION_EVIDENCE_POLICY.walkForward.minStressProfitFactor, walkForward.minStressProfitFactor),
      maxPositiveContributionShare: stricterMaximum(DEFAULT_PROMOTION_EVIDENCE_POLICY.walkForward.maxPositiveContributionShare, walkForward.maxPositiveContributionShare),
    },
    holdout: {
      minTrades: stricterMinimum(DEFAULT_PROMOTION_EVIDENCE_POLICY.holdout.minTrades, holdout.minTrades),
      minProfitFactor: stricterMinimum(DEFAULT_PROMOTION_EVIDENCE_POLICY.holdout.minProfitFactor, holdout.minProfitFactor),
      minStressProfitFactor: stricterMinimum(DEFAULT_PROMOTION_EVIDENCE_POLICY.holdout.minStressProfitFactor, holdout.minStressProfitFactor),
      maxPositiveContributionShare: stricterMaximum(DEFAULT_PROMOTION_EVIDENCE_POLICY.holdout.maxPositiveContributionShare, holdout.maxPositiveContributionShare),
      exposureCount: DEFAULT_PROMOTION_EVIDENCE_POLICY.holdout.exposureCount,
    },
    forwardPaper: {
      minTradingDays: stricterMinimum(DEFAULT_PROMOTION_EVIDENCE_POLICY.forwardPaper.minTradingDays, forwardPaper.minTradingDays),
      minTrades: stricterMinimum(DEFAULT_PROMOTION_EVIDENCE_POLICY.forwardPaper.minTrades, forwardPaper.minTrades),
      minProfitFactor: stricterMinimum(DEFAULT_PROMOTION_EVIDENCE_POLICY.forwardPaper.minProfitFactor, forwardPaper.minProfitFactor),
      maxDrawdown: stricterMaximum(DEFAULT_PROMOTION_EVIDENCE_POLICY.forwardPaper.maxDrawdown, forwardPaper.maxDrawdown),
      maxConsecutiveLosses: stricterMaximum(DEFAULT_PROMOTION_EVIDENCE_POLICY.forwardPaper.maxConsecutiveLosses, forwardPaper.maxConsecutiveLosses),
      minMatchedSignals: stricterMinimum(DEFAULT_PROMOTION_EVIDENCE_POLICY.forwardPaper.minMatchedSignals, forwardPaper.minMatchedSignals),
      minMatchRate: stricterMinimum(DEFAULT_PROMOTION_EVIDENCE_POLICY.forwardPaper.minMatchRate, forwardPaper.minMatchRate),
    },
  };
}

function getDigestPayload(manifest = {}) {
  const payload = cloneValue(manifest) || {};
  delete payload.integrity;
  if (payload.humanApproval) {
    delete payload.humanApproval.evidenceDigest;
    delete payload.humanApproval.signature;
  }
  return payload;
}

function computePromotionEvidenceDigest(manifest = {}) {
  return sha256(stableStringify(getDigestPayload(manifest)));
}

function sealPromotionEvidenceManifest(manifest = {}) {
  const sealed = cloneValue(manifest) || {};
  const digest = computePromotionEvidenceDigest(sealed);
  sealed.integrity = {
    algorithm: 'sha256',
    digest,
  };
  if (sealed.humanApproval) {
    sealed.humanApproval.evidenceDigest = digest;
  }
  return sealed;
}

function resolvePromotionEvidenceManifest({ evidenceManifest, evidenceManifestPath } = {}) {
  if (evidenceManifest) {
    return {
      manifest: cloneValue(evidenceManifest),
      path: evidenceManifestPath || null,
      error: null,
    };
  }

  if (!evidenceManifestPath) {
    return { manifest: null, path: null, error: null };
  }

  const absolutePath = path.isAbsolute(evidenceManifestPath)
    ? evidenceManifestPath
    : path.resolve(process.cwd(), evidenceManifestPath);
  try {
    return {
      manifest: JSON.parse(fs.readFileSync(absolutePath, 'utf8')),
      path: evidenceManifestPath,
      error: null,
    };
  } catch (error) {
    return {
      manifest: null,
      path: evidenceManifestPath,
      error: error.message,
    };
  }
}

function resolvePromotionApprovalPublicKey({ approvalPublicKey, approvalPublicKeyPath } = {}) {
  if (approvalPublicKey) {
    return {
      publicKey: approvalPublicKey,
      path: approvalPublicKeyPath || null,
      error: null,
    };
  }

  if (!approvalPublicKeyPath) {
    return { publicKey: null, path: null, error: null };
  }

  const absolutePath = path.isAbsolute(approvalPublicKeyPath)
    ? approvalPublicKeyPath
    : path.resolve(process.cwd(), approvalPublicKeyPath);
  try {
    return {
      publicKey: fs.readFileSync(absolutePath, 'utf8'),
      path: approvalPublicKeyPath,
      error: null,
    };
  } catch (error) {
    return {
      publicKey: null,
      path: approvalPublicKeyPath,
      error: error.message,
    };
  }
}

function verifyApprovalSignature(publicKey, digest, signature) {
  if (!publicKey || !digest || !signature) return false;
  try {
    return crypto.verify(
      null,
      Buffer.from(String(digest), 'utf8'),
      publicKey,
      Buffer.from(String(signature), 'base64')
    );
  } catch (_error) {
    return false;
  }
}

function compareMinimum(summary, field, expected, label) {
  const actual = toNumber(summary?.[field]);
  return buildCheck(
    `${label} ${field} >= ${expected}`,
    actual != null && actual >= expected,
    actual == null
      ? `${label} ${field} is missing.`
      : `${label} ${field} is ${actual}; required >= ${expected}.`,
    { actual, expected }
  );
}

function compareMaximum(summary, field, expected, label) {
  const actual = toNumber(summary?.[field]);
  return buildCheck(
    `${label} ${field} <= ${expected}`,
    actual != null && actual <= expected,
    actual == null
      ? `${label} ${field} is missing.`
      : `${label} ${field} is ${actual}; required <= ${expected}.`,
    { actual, expected }
  );
}

function evaluateProfitEvidence(summary, thresholds, label) {
  return [
    compareMinimum(summary, 'trades', thresholds.minTrades, label),
    buildCheck(
      `${label} netPnl > 0`,
      toNumber(summary?.netPnl) != null && Number(summary.netPnl) > 0,
      `${label} netPnl is ${toNumber(summary?.netPnl)}; required > 0.`,
      { actual: toNumber(summary?.netPnl), expected: '> 0' }
    ),
    compareMinimum(summary, 'profitFactor', thresholds.minProfitFactor, label),
    compareMinimum(summary, 'stressProfitFactor', thresholds.minStressProfitFactor, label),
    buildCheck(
      `${label} stress uses the fixed baseline signal set`,
      summary?.stressSignalSetComparable === true,
      `${label} stressSignalSetComparable is ${summary?.stressSignalSetComparable}; required true.`,
      { actual: summary?.stressSignalSetComparable, expected: true }
    ),
    buildCheck(
      `${label} top-five-percent removal remains profitable`,
      toNumber(summary?.topFivePercentRemovedNetPnl) != null
        && Number(summary.topFivePercentRemovedNetPnl) > 0,
      `${label} topFivePercentRemovedNetPnl is ${toNumber(summary?.topFivePercentRemovedNetPnl)}; required > 0.`,
      { actual: toNumber(summary?.topFivePercentRemovedNetPnl), expected: '> 0' }
    ),
    compareMaximum(
      summary,
      'maxPositiveContributionShare',
      thresholds.maxPositiveContributionShare,
      label
    ),
  ];
}

function evaluateForwardEvidence(forwardPaper, thresholds) {
  const summary = forwardPaper?.summary || {};
  const parity = forwardPaper?.parity || {};
  return [
    compareMinimum(forwardPaper, 'tradingDays', thresholds.minTradingDays, 'forward Paper'),
    compareMinimum(summary, 'trades', thresholds.minTrades, 'forward Paper'),
    buildCheck(
      'forward Paper netPnl > 0',
      toNumber(summary.netPnl) != null && Number(summary.netPnl) > 0,
      `forward Paper netPnl is ${toNumber(summary.netPnl)}; required > 0.`,
      { actual: toNumber(summary.netPnl), expected: '> 0' }
    ),
    compareMinimum(summary, 'profitFactor', thresholds.minProfitFactor, 'forward Paper'),
    compareMaximum(summary, 'maxDrawdown', thresholds.maxDrawdown, 'forward Paper'),
    compareMaximum(
      summary,
      'maxConsecutiveLosses',
      thresholds.maxConsecutiveLosses,
      'forward Paper'
    ),
    buildCheck(
      'forward Paper parity passed',
      parity.status === 'passed',
      `Forward Paper parity status is ${parity.status || '(missing)'}.`,
      { actual: parity.status || null, expected: 'passed' }
    ),
    compareMinimum(parity, 'matchedSignals', thresholds.minMatchedSignals, 'forward Paper parity'),
    compareMinimum(parity, 'matchRate', thresholds.minMatchRate, 'forward Paper parity'),
    buildCheck(
      'forward Paper costs reconciled',
      parity.costReconciled === true,
      'Forward Paper evidence must reconcile observed execution costs.',
      { actual: parity.costReconciled, expected: true }
    ),
  ];
}

function addIdentityChecks(checks, identity, expectedBinding) {
  const requiredHashes = [
    'researchIdentity',
    'executionCodeIdentity',
    'recordParameterHash',
    'recordRiskConfigHash',
    'dataSnapshotHash',
    'costContractHash',
    'riskContractHash',
    'validationReportHash',
  ];
  for (const field of requiredHashes) {
    checks.push(buildCheck(
      `promotion identity ${field} is sha256`,
      isHash(identity?.[field]),
      `${field} must be a 64-character SHA-256 value.`
    ));
  }

  checks.push(buildCheck(
    'promotion evidence matches current execution code',
    identity?.executionCodeIdentity === expectedBinding.currentExecutionCodeIdentity,
    'Evidence execution identity must match the currently loaded SymbolCustom implementation.',
    {
      actual: identity?.executionCodeIdentity || null,
      expected: expectedBinding.currentExecutionCodeIdentity || null,
    }
  ));
  checks.push(buildCheck(
    'promotion evidence matches current parameters',
    identity?.recordParameterHash === expectedBinding.currentParameterHash,
    'Evidence parameter hash must match the current SymbolCustom parameters.',
    { actual: identity?.recordParameterHash || null, expected: expectedBinding.currentParameterHash || null }
  ));
  checks.push(buildCheck(
    'promotion evidence matches current risk config',
    identity?.recordRiskConfigHash === expectedBinding.currentRiskConfigHash,
    'Evidence risk-config hash must match the current SymbolCustom record.',
    { actual: identity?.recordRiskConfigHash || null, expected: expectedBinding.currentRiskConfigHash || null }
  ));
  checks.push(buildCheck(
    'promotion evidence matches validation report',
    identity?.validationReportHash === expectedBinding.validationReportHash,
    'Evidence validation-report hash must match the supplied strict validation report.',
    { actual: identity?.validationReportHash || null, expected: expectedBinding.validationReportHash || null }
  ));
}

function addStageIdentityCheck(checks, name, stage, identity) {
  const passed = stage?.researchIdentity === identity?.researchIdentity
    && stage?.costContractHash === identity?.costContractHash
    && stage?.riskContractHash === identity?.riskContractHash;
  checks.push(buildCheck(
    `${name} uses frozen research identity and contracts`,
    passed,
    `${name} must use the exact research, cost, and risk identities frozen by the manifest.`
  ));
}

async function verifyPromotionEvidenceManifest({
  manifest,
  manifestError = null,
  symbolCustom,
  validationReport,
  currentBinding = {},
  approvalPublicKey = null,
  approvalPublicKeyError = null,
  evaluatedAt = new Date(),
  policy: policyOverrides = {},
  ledgerVerifier = researchTrialLedgerService.verifyLedger,
} = {}) {
  const policy = resolvePolicy(policyOverrides);
  if (!manifest) {
    return {
      valid: false,
      decision: 'FAIL',
      digest: null,
      policy,
      checks: [buildCheck(
        'E4/E5 promotion evidence manifest supplied',
        false,
        manifestError
          ? `Promotion evidence manifest could not be read: ${manifestError}`
          : 'A sealed E4/E5 promotion evidence manifest is required.'
      )],
    };
  }

  const checks = [];
  const identity = manifest.identity || {};
  const expectedDigest = computePromotionEvidenceDigest(manifest);
  const integrity = manifest.integrity || {};
  const approval = manifest.humanApproval || {};
  const generatedAt = toTime(manifest.generatedAt);
  const approvedAt = toTime(approval.approvedAt);
  const evaluatedAtMs = evaluatedAt instanceof Date
    ? evaluatedAt.getTime()
    : toTime(evaluatedAt);

  checks.push(buildCheck(
    'E4/E5 promotion evidence manifest supplied',
    true,
    'Promotion evidence manifest was supplied.'
  ));
  checks.push(buildCheck(
    'promotion evidence manifest version supported',
    manifest.version === PROMOTION_EVIDENCE_MANIFEST_VERSION,
    `Manifest version is ${manifest.version || '(missing)'}.`,
    { actual: manifest.version || null, expected: PROMOTION_EVIDENCE_MANIFEST_VERSION }
  ));
  checks.push(buildCheck(
    'promotion evidence level is E5',
    manifest.evidenceLevel === 'E5',
    `Evidence level is ${manifest.evidenceLevel || '(missing)'}; live-ready requires E5.`
  ));
  checks.push(buildCheck(
    'promotion evidence manifest generatedAt valid',
    generatedAt != null,
    `Manifest generatedAt is ${manifest.generatedAt || '(missing)'}.`
  ));
  checks.push(buildCheck(
    'promotion evidence integrity digest valid',
    integrity.algorithm === 'sha256' && integrity.digest === expectedDigest,
    'Manifest digest must match its canonical payload.',
    { actual: integrity.digest || null, expected: expectedDigest }
  ));
  checks.push(buildCheck(
    'human approval binds evidence digest',
    approval.decision === 'APPROVE_LIVE_READY'
      && approval.scope === 'symbol_custom_live_ready'
      && String(approval.approvedBy || '').trim().length > 0
      && String(approval.keyId || '').trim().length > 0
      && approval.signatureAlgorithm === 'ed25519'
      && approvedAt != null
      && approval.evidenceDigest === expectedDigest,
    'Live-ready requires an explicit human approval receipt bound to this evidence digest.'
  ));
  checks.push(buildCheck(
    'human approval Ed25519 signature valid',
    !approvalPublicKeyError
      && verifyApprovalSignature(approvalPublicKey, expectedDigest, approval.signature),
    approvalPublicKeyError
      ? `Approval public key could not be read: ${approvalPublicKeyError}`
      : 'Approval signature must verify against the explicitly supplied trusted Ed25519 public key.',
    { keyId: approval.keyId || null }
  ));
  checks.push(buildCheck(
    'human approval follows evidence generation',
    generatedAt != null && approvedAt != null && approvedAt >= generatedAt,
    'Approval time must be at or after manifest generation.'
  ));
  checks.push(buildCheck(
    'promotion evidence timestamps are not in the future',
    evaluatedAtMs != null
      && generatedAt != null
      && approvedAt != null
      && generatedAt <= evaluatedAtMs
      && approvedAt <= evaluatedAtMs,
    'Manifest generation and approval timestamps must be no later than evaluation time.'
  ));

  const subject = manifest.subject || {};
  checks.push(buildCheck(
    'promotion evidence matches SymbolCustom id',
    subject.symbolCustomId === symbolCustom?._id,
    `Manifest id ${subject.symbolCustomId || '(missing)'}; current id ${symbolCustom?._id || '(missing)'}.`
  ));
  checks.push(buildCheck(
    'promotion evidence matches logic',
    String(subject.logicName || '').trim() === normalizeLogicName(symbolCustom),
    `Manifest logic ${subject.logicName || '(missing)'}; current logic ${normalizeLogicName(symbolCustom) || '(missing)'}.`
  ));
  checks.push(buildCheck(
    'promotion evidence matches symbol',
    normalizeSymbol(subject.symbol) === normalizeSymbol(symbolCustom?.symbol),
    `Manifest symbol ${normalizeSymbol(subject.symbol) || '(missing)'}; current symbol ${normalizeSymbol(symbolCustom?.symbol) || '(missing)'}.`
  ));

  addIdentityChecks(checks, identity, {
    ...currentBinding,
    validationReportHash: validationReport ? sha256(stableStringify(validationReport)) : null,
  });

  const walkForward = manifest.walkForward || {};
  const windows = Array.isArray(walkForward.windows) ? walkForward.windows : [];
  checks.push(buildCheck(
    'walk-forward evaluation excludes all candidate-selection data',
    windows.length > 0 && windows.every(window => require('./walkForwardEvidenceContract').isIndependentWindow(
      window, walkForward.selectionUsage,
      { researchIdentity: identity.researchIdentity, parameterHash: identity.recordParameterHash }
    )),
    'Independent evaluation requires candidate-bound selection provenance and no overlap with any training or ranking window.'
  ));
  checks.push(buildCheck(
    'walk-forward validation mode supported',
    walkForward.validationMode === policy.walkForward.validationMode,
    `Walk-forward validation mode is ${walkForward.validationMode || '(missing)'}.`,
    { actual: walkForward.validationMode || null, expected: policy.walkForward.validationMode }
  ));
  checks.push(buildCheck(
    `walk-forward has at least ${policy.walkForward.minWindows} independent windows`,
    windows.length >= policy.walkForward.minWindows && windows.every((window) => window.independent === true),
    `Found ${windows.length} window(s); every window must be marked independent.`
  ));

  const parsedWindows = windows.map((window) => ({
    window,
    start: toTime(window.start),
    end: toTime(window.end),
  }));
  const validRanges = parsedWindows.every((entry) => (
    entry.start != null && entry.end != null && entry.start < entry.end
  ));
  const orderedWindows = [...parsedWindows].sort((left, right) => (left.start || 0) - (right.start || 0));
  const nonOverlapping = validRanges && orderedWindows.every((entry, index) => (
    index === 0 || entry.start >= orderedWindows[index - 1].end
  ));
  checks.push(buildCheck(
    'walk-forward windows are valid and non-overlapping',
    nonOverlapping,
    'Walk-forward windows must have valid UTC ranges and may not overlap.'
  ));

  let totalTrades = 0;
  for (const [index, window] of windows.entries()) {
    const label = `walk-forward window ${window.id || index + 1}`;
    totalTrades += toNumber(window.summary?.trades) || 0;
    addStageIdentityCheck(checks, label, window, identity);
    checks.push(...evaluateProfitEvidence(window.summary, {
      minTrades: policy.walkForward.minTradesPerWindow,
      minProfitFactor: policy.walkForward.minProfitFactor,
      minStressProfitFactor: policy.walkForward.minStressProfitFactor,
      maxPositiveContributionShare: policy.walkForward.maxPositiveContributionShare,
    }, label));
  }
  checks.push(buildCheck(
    `walk-forward total trades >= ${policy.walkForward.minTotalTrades}`,
    totalTrades >= policy.walkForward.minTotalTrades && toNumber(walkForward.totalTrades) === totalTrades,
    `Computed ${totalTrades} trades; manifest total is ${toNumber(walkForward.totalTrades)}.`,
    { actual: totalTrades, declared: toNumber(walkForward.totalTrades), expected: policy.walkForward.minTotalTrades }
  ));

  const ledger = manifest.trialLedger || {};
  const ledgerRoot = researchTrialLedgerService.getRoot();
  checks.push(buildCheck(
    'trial ledger path is inside configured research ledger root',
    isPathInsideRoot(ledger.path, ledgerRoot),
    'Trial ledger must resolve inside the configured research trial-ledger directory.',
    { path: ledger.path || null, root: ledgerRoot }
  ));
  let ledgerVerification = null;
  try {
    ledgerVerification = await ledgerVerifier(ledger);
  } catch (error) {
    ledgerVerification = { valid: false, status: 'error', error: error.message };
  }
  checks.push(buildCheck(
    'trial ledger is complete and immutable',
    ledger.complete === true
      && ledger.format === 'jsonl.gz'
      && isHash(ledger.sha256)
      && toNumber(ledger.rows) != null
      && Number(ledger.rows) > 0
      && ledgerVerification?.valid === true
      && ledgerVerification.sha256 === ledger.sha256
      && ledgerVerification.rows === Number(ledger.rows),
    'Trial ledger must be complete and its on-disk row count and SHA-256 must match the manifest.',
    { declared: cloneValue(ledger), verification: cloneValue(ledgerVerification) }
  ));

  const holdout = manifest.holdout || {};
  checks.push(buildCheck(
    'one-time holdout passed exactly once',
    holdout.status === 'passed'
      && Number(holdout.exposureCount) === policy.holdout.exposureCount
      && isHash(holdout.resultHash),
    'Holdout must be passed with exactly one exposure and a result hash.'
  ));
  addStageIdentityCheck(checks, 'one-time holdout', holdout, identity);
  checks.push(...evaluateProfitEvidence(holdout.summary, policy.holdout, 'one-time holdout'));

  const holdoutStart = toTime(holdout.start);
  const holdoutEnd = toTime(holdout.end);
  checks.push(buildCheck(
    'holdout range is valid and follows walk-forward windows',
    holdoutStart != null
      && holdoutEnd != null
      && holdoutStart < holdoutEnd
      && orderedWindows.length > 0
      && holdoutStart >= orderedWindows[orderedWindows.length - 1].end,
    'Holdout must be chronologically after the non-overlapping walk-forward windows.'
  ));

  const forwardPaper = manifest.forwardPaper || {};
  const forwardStart = toTime(forwardPaper.start);
  const forwardEnd = toTime(forwardPaper.end);
  checks.push(buildCheck(
    'fixed-version forward Paper evidence supported',
    forwardPaper.status === 'supported'
      && forwardPaper.receiptVersion === FORWARD_PAPER_RECEIPT_VERSION
      && typeof forwardPaper.accountKey === 'string' && /^acct_[a-f0-9]{20}$/.test(forwardPaper.accountKey)
      && Number.isFinite(forwardPaper.initialBalance) && forwardPaper.initialBalance > 0
      && forwardPaper.sampleIssues === 0
      && Number.isFinite(forwardPaper.summary?.maxDrawdown) && forwardPaper.summary.maxDrawdown >= 0
      && forwardPaper.researchIdentity === identity.researchIdentity
      && forwardPaper.executionCodeIdentity === identity.executionCodeIdentity
      && forwardPaper.costContractHash === identity.costContractHash
      && forwardPaper.riskContractHash === identity.riskContractHash,
    'Forward Paper evidence must support promotion and preserve the frozen research and execution identity.'
  ));
  checks.push(buildCheck(
    'forward Paper follows holdout and precedes approval',
    forwardStart != null
      && forwardEnd != null
      && forwardStart < forwardEnd
      && holdoutEnd != null
      && forwardStart >= holdoutEnd
      && generatedAt != null
      && generatedAt >= forwardEnd
      && approvedAt != null
      && approvedAt >= forwardEnd,
    'Forward Paper must occur after holdout and finish before manifest generation and approval.'
  ));
  checks.push(...evaluateForwardEvidence(forwardPaper, policy.forwardPaper));

  const requiredAudits = [
    'baselinesPassed',
    'concentrationPassed',
    'parameterStabilityPassed',
    'brokerCostsVerified',
    'brokerRiskVerified',
    'trialDebtComplete',
  ];
  for (const field of requiredAudits) {
    checks.push(buildCheck(
      `promotion audit ${field}`,
      manifest.audits?.[field] === true,
      `${field} must be explicitly true.`
    ));
  }

  const valid = checks.every((check) => check.status === 'PASS');
  return {
    valid,
    decision: valid ? 'PASS' : 'FAIL',
    digest: integrity.digest || null,
    computedDigest: expectedDigest,
    policy,
    ledgerVerification,
    checks,
  };
}

module.exports = {
  PROMOTION_EVIDENCE_MANIFEST_VERSION,
  FORWARD_PAPER_RECEIPT_VERSION,
  DEFAULT_PROMOTION_EVIDENCE_POLICY,
  computePromotionEvidenceDigest,
  resolvePromotionApprovalPublicKey,
  resolvePromotionEvidenceManifest,
  sealPromotionEvidenceManifest,
  verifyPromotionEvidenceManifest,
};
