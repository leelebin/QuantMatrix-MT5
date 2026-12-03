'use strict';
// Read-only, offline incident audit. Emits stdout only; no application services.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { parseLines } = require('./audit-us30-backtest-live-reconciliation');
const { reconcileCollection } = require('./build-us30-broker-reconciliation-report');
const { createBrokerValuationContract, resolveValuationInstrument } = require('../src/utils/brokerValuationContract');
const { calculateGrossProfitLoss } = require('../src/utils/instrumentValuation');
const { getInstrument } = require('../src/config/instruments');
const hash = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const present = (x) => x !== undefined && x !== null && x !== '';

function diagnoseCash(rows, contract) {
  const instrument = resolveValuationInstrument(getInstrument('US30'), 'US30', {
    brokerValuationContract: contract, requireBrokerValuationContract: true,
  });
  return rows.map((row) => {
    if (row.brokerEvidenceStatus !== 'verified' || row.aggregate?.entryDealCount !== 1
        || row.aggregate?.exitDealCount !== 1) throw new Error('VERIFIED_ONE_ENTRY_ONE_EXIT_SAMPLE_REQUIRED');
    const a = row.aggregate;
    const gross = calculateGrossProfitLoss({ type: a.side, entryPrice: a.entryVwap, exitPrice: a.exitVwap,
      lotSize: a.entryVolume, instrument });
    const net = gross + a.commission + a.swap + a.fee;
    return { positionRef: row.positionRef, brokerNet: a.net, frozenValuationNet: net,
      difference: net - a.net, matched: Math.abs(net - a.net) < 1e-8 };
  });
}

function inspectSignalLinks(localRows, audits, storedRows) {
  return localRows.map((row) => {
    const opened = audits.find((a) => a.file === row.auditSource.file && a.line === row.auditSource.line)?.value;
    const stored = storedRows.find((s) => s.file === row.storedSource?.file && s.line === row.storedSource?.line)?.value;
    if (!opened || !stored || hash(String(opened.details?.mt5PositionId)).slice(0, 16) !== row.positionRef
        || hash(String(stored.mt5PositionId)).slice(0, 16) !== row.positionRef
        || stored.symbol !== opened.symbol || stored.strategy !== opened.strategy) {
      throw new Error('SOURCE_IDENTITY_DRIFT');
    }
    // Never link by nearby timestamps, direction, or a matching price.
    const linked = audits.filter(({ value: a }) => a.scope === 'live' && a.strategy === opened.strategy
      && a.symbol === opened.symbol && ((present(opened.positionDbId) && a.positionDbId === opened.positionDbId)
        || (present(a.details?.mt5PositionId) && String(a.details.mt5PositionId) === String(opened.details.mt5PositionId))));
    const candidates = [stored, stored.positionSnapshot || {}, ...linked.map((a) => a.value),
      ...linked.map((a) => a.value.details || {})];
    const fieldEvidence = (keys) => candidates.some((x) => keys.some((key) => present(x[key])
      && (typeof x[key] !== 'object' || Object.keys(x[key]).length > 0)));
    const sourceGroups = new Map();
    for (const a of linked) {
      const key = `${a.file}|${a.value.stage}`;
      if (!sourceGroups.has(key)) sourceGroups.set(key, { file: a.file, stage: a.value.stage, lines: [] });
      sourceGroups.get(key).lines.push(a.line);
    }
    return { positionRef: row.positionRef, applicationOpenUtc: row.applicationOpenUtc,
      storedSourceCandle: row.stored.signalCandle, sourceCandleMissing: !row.stored.signalCandle,
      targetBucketRuleText: /target bucket scalp \| (.*?) \| RR /.exec(stored.entryReason || '')?.[1] || null,
      linkedAuditRows: linked.length,
      linkedSources: [...sourceGroups.values()],
      anyExplicitSourceCandle: fieldEvidence(['entryCandleTime', 'sourceCandleTime']),
      parameterSnapshotPresent: fieldEvidence(['parameterSnapshot', 'parametersSnapshot']),
      researchIdentityPresent: fieldEvidence(['researchIdentity', 'researchIdentityInputs']),
      executionIdentityPresent: fieldEvidence(['executionCodeIdentity', 'executionCodeIdentityInputs']),
      canonicalClockAttested: false,
      verdict: 'NEEDS_REVIEW_NOT_SIGNAL_REPLAY_ATTESTATION' };
  });
}

function buildReport(root = process.cwd()) {
  const inputs = [];
  const read = (file) => {
    const bytes = fs.readFileSync(path.join(root, file));
    inputs.push({ file, sha256: hash(bytes), size: bytes.length });
    return bytes;
  };
  const brokerBytes = read('reports/us30-broker-evidence-20260912.json');
  const broker = JSON.parse(brokerBytes);
  const local = JSON.parse(read('reports/us30-backtest-live-reconciliation-20260912.json'));
  const protectedInputs = local.manifest.map((item) => {
    const bytes = read(item.file);
    const unchanged = hash(bytes) === item.sha256 && bytes.length === item.size;
    const originalPrefixVerified = bytes.length >= item.size && hash(bytes.subarray(0, item.size)) === item.sha256;
    if (!unchanged && (!item.file.startsWith('logs/execution_audit.log') || !originalPrefixVerified)) {
      throw new Error(`PROTECTED_INPUT_DRIFT: ${item.file}`);
    }
    // Use only the exact original hashed evidence bytes. Exclude any new tail;
    // explicitly retain drift instead of refreshing or silently blessing it.
    return { ...item, unchanged, originalPrefixVerified, currentSha256: hash(bytes), currentSize: bytes.length,
      excludedTailBytes: bytes.length - item.size,
      excludedTailSha256: unchanged ? null : hash(bytes.subarray(item.size)),
      bytes: bytes.subarray(0, item.size) };
  });
  const contract = createBrokerValuationContract({ receipt: broker, symbol: 'US30', sourceReceiptSha256: hash(brokerBytes) });
  const reconciled = reconcileCollection(broker, local);
  const cash = diagnoseCash(reconciled.rows, contract);
  const audits = protectedInputs.filter((p) => p.file.startsWith('logs/execution_audit.log'))
    .flatMap((p) => parseLines(p.bytes.toString('utf8'), p.file));
  const database = protectedInputs.find((p) => p.file === 'data/trading/trades.db');
  const signals = inspectSignalLinks(local.rows, audits, parseLines(database.bytes.toString('utf8'), database.file, true));
  return { schemaVersion: 'us30_settlement_valuation_diagnostic_v1', generatedAtUtc: new Date().toISOString(),
    scriptSha256: hash(fs.readFileSync(__filename)),
    verdict: cash.every((r) => r.matched)
      ? 'CASH_DIAGNOSTIC_MATCHED_SIGNAL_AND_HISTORICAL_CONTRACT_NEEDS_REVIEW' : 'CASH_DIAGNOSTIC_MISMATCH_NEEDS_REVIEW',
    brokerCalls: 0, inputWrites: 0, strategyReplay: false, holdoutRead: false,
    contract, cashSummary: { positions: cash.length, matched: cash.filter((r) => r.matched).length,
      brokerNet: cash.reduce((s, r) => s + r.brokerNet, 0), frozenValuationNet: cash.reduce((s, r) => s + r.frozenValuationNet, 0) },
    signalSummary: { positions: signals.length, missingSourceCandle: signals.filter((r) => r.sourceCandleMissing).length,
      targetBucketRuleTextPresent: signals.filter((r) => r.targetBucketRuleText).length,
      parameterSnapshotPresent: signals.filter((r) => r.parameterSnapshotPresent).length,
      researchIdentityPresent: signals.filter((r) => r.researchIdentityPresent).length,
      executionIdentityPresent: signals.filter((r) => r.executionIdentityPresent).length },
    inputs, protectedInputs: protectedInputs.map(({ bytes, ...p }) => p), cash, signals,
    limitations: ['A current native scalar matching realized fills does not attest historical specification continuity.',
      'Pseudonymized local receipts are not a broker-signed statement or full-account performance.',
      'Exact-ID audit links only; signal-only rows without identifiers are not guessed by clock proximity.',
      'No ledger rewrite, strategy tuning, simulation-profit claim, broker action or trading authorization.'] };
}
if (require.main === module) process.stdout.write(`${JSON.stringify(buildReport(), null, 2)}\n`);
module.exports = { buildReport, diagnoseCash, inspectSignalLinks };
