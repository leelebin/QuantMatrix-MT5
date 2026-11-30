'use strict';

// Offline only. Reads frozen, sanitized receipts and verifies original input hashes.
// Never imports application services, loads credentials, connects MT5 or writes files.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { reconcilePosition } = require('./reconcile-us30-broker-evidence');
const hash = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const same = (a, b) => typeof a === 'number' && typeof b === 'number'
  && Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) < 1e-8;
const sum = (rows, get) => rows.reduce((total, row) => total + get(row), 0);

function reconcileCollection(broker, local) {
  if (broker.status !== 'BROKER_EVIDENCE_COLLECTED' || broker.accountIdentityVerified !== true
      || broker.terminalIsolated !== true || broker.terminalAlgoTradingEnabled !== false
      || broker.tradeCalls !== 0 || broker.marginMode !== 2 || broker.currency !== 'USD') {
    throw new Error('AUTHENTICATED_READ_ONLY_HEDGING_ENVELOPE_REQUIRED');
  }
  if (!Array.isArray(broker.rows) || !Array.isArray(local.rows) || broker.rows.length !== 20
      || local.rows.length !== 20 || new Set(broker.rows.map((r) => r.positionRef)).size !== 20
      || new Set(local.rows.map((r) => r.positionRef)).size !== 20) {
    throw new Error('EXACT_TWENTY_POSITION_INCIDENT_SET_REQUIRED');
  }
  const rows = broker.rows.map((receipt) => {
    const source = local.rows.find((r) => r.positionRef === receipt.positionRef);
    if (!source) throw new Error('INCIDENT_POSITION_SET_MISMATCH');
    const result = reconcilePosition(receipt, source, { marginMode: broker.marginMode });
    const a = result.aggregate;
    const direction = source.side === 'BUY' ? 1 : -1;
    const signedMove = (entry, exit, volume) => (exit - entry) * direction * volume;
    return {
      ...result, applicationOpenUtc: source.applicationOpenUtc,
      local: { audit: source.audit, stored: source.stored, auditSource: source.auditSource,
        storedSource: source.storedSource },
      diagnostics: a ? {
        // Algebraic decomposition, NOT a ledger correction or a universal contract rule.
        auditPnlMatchesTenTimesSignedMove: same(source.audit.pnl,
          signedMove(source.audit.entry, source.audit.exit, source.audit.volume) * 10),
        brokerGrossMatchesUnitSignedMove: same(a.gross, signedMove(a.entryVwap, a.exitVwap, a.entryVolume)),
        unitContractAtAuditPrices: signedMove(source.audit.entry, source.audit.exit, source.audit.volume),
        brokerEntryLabelMinusApplicationObservationMs:
          a.firstEntryTimeRaw.milliseconds - Date.parse(source.applicationOpenUtc),
        sourceSignalCandlePresent: Boolean(source.stored.signalCandle),
        canonicalClockVerified: false,
      } : null,
    };
  }).sort((a, b) => a.applicationOpenUtc.localeCompare(b.applicationOpenUtc));
  const summarize = (group) => {
    const allVerified = group.every((r) => r.brokerEvidenceStatus === 'verified');
    return {
      positions: group.length,
      brokerVerified: group.filter((r) => r.brokerEvidenceStatus === 'verified').length,
      auditReportedPnl: sum(group, (r) => r.local.audit.pnl),
      storedReportedNetPnl: sum(group, (r) => r.local.stored.netPnl),
      brokerNetPnl: allVerified ? sum(group, (r) => r.aggregate.net) : null,
      unitContractAtAuditPrices: allVerified ? sum(group, (r) => r.diagnostics.unitContractAtAuditPrices) : null,
      storedMonetaryFieldsMatched: group.filter((r) => r.deltas
        && Object.values(r.deltas.stored).every((delta) => same(delta, 0))).length,
      auditPriceOrVolumeMismatches: group.filter((r) => r.deltas
        && ['entry', 'exit', 'volume'].some((key) => !same(r.deltas.audit[key], 0))).length,
      volumeMismatches: group.filter((r) => r.deltas && !same(r.deltas.audit.volume, 0)).length,
      missingSourceSignalCandle: group.filter((r) => !r.local.stored.signalCandle).length,
    };
  };
  return {
    schemaVersion: 'us30_broker_reconciliation_report_v1',
    generatedAtUtc: new Date().toISOString(), brokerCollectedAtUtc: broker.collectedAtUtc,
    verdict: 'BROKER_RECEIPTS_RECONCILED_LOCAL_MISMATCHES_REMAIN_NOT_BACKTEST_ACCEPTANCE',
    currency: broker.currency,
    summary: { all: summarize(rows), july13: summarize(rows.filter((r) => r.applicationOpenUtc.startsWith('2026-07-13'))),
      later: summarize(rows.filter((r) => !r.applicationOpenUtc.startsWith('2026-07-13'))) },
    limitations: ['Collection envelope is a local audit receipt, not a broker-signed statement.',
      'Pseudonymized IDs and native digests do not allow independent native-ticket re-attestation from this projection alone.',
      'Exact-position fees are summed as returned; account-level or separately booked adjustments are outside this scope.',
      'Current symbol specifications are not an attestation of historical specifications.',
      'Broker epoch labels and application observation clocks are not silently shifted or used as nearest-time joins.',
      'No strategy replay, historical tick-path reconstruction, ledger correction, profitability or Paper/Live acceptance.'],
    rows, brokerCalls: 0, inputWrites: 0,
  };
}

function buildReport(root = process.cwd()) {
  const brokerFile = 'reports/us30-broker-evidence-20260912.json';
  const localFile = 'reports/us30-backtest-live-reconciliation-20260912.json';
  const brokerBytes = fs.readFileSync(path.join(root, brokerFile));
  const localBytes = fs.readFileSync(path.join(root, localFile));
  const local = JSON.parse(localBytes);
  const report = reconcileCollection(JSON.parse(brokerBytes), local);
  report.protectedInputs = local.manifest.map((entry) => ({ ...entry,
    unchanged: hash(fs.readFileSync(path.join(root, entry.file))) === entry.sha256 }));
  if (report.protectedInputs.some((entry) => !entry.unchanged)) throw new Error('ORIGINAL_INPUT_DRIFT_REQUIRES_NEW_REVIEW');
  report.manifest = [{ file: brokerFile, sha256: hash(brokerBytes) }, { file: localFile, sha256: hash(localBytes) },
    ...['scripts/build-us30-broker-reconciliation-report.js', 'scripts/reconcile-us30-broker-evidence.js',
      'scripts/fetch-us30-broker-evidence-readonly.py', 'scripts/query-us30-broker-evidence-readonly.js'].map((file) =>
      ({ file, sha256: hash(fs.readFileSync(path.join(root, file))) }))];
  return report;
}

if (require.main === module) process.stdout.write(JSON.stringify(buildReport(), null, 2) + '\n');
module.exports = { reconcileCollection, buildReport };
