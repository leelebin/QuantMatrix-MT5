'use strict';

// Diagnostic only: no identity reconstruction/backfill, no broker or database
// initialization. A self-consistent declaration is NOT external account proof.
const { createRiskAccountingFileReaders } = require('../src/services/riskAccountingFileReaders');
const { RiskAccountingSourceInventory } = require('../src/services/riskAccountingSourceInventory');
const { buildAccountKey } = require('../src/utils/tradeAccountIdentity');
const { validTicket } = require('../src/utils/closeOwnershipContract');
const { parseArgs } = require('./audit-risk-accounting-files-readonly');
const own = (value, field) => Object.prototype.hasOwnProperty.call(value, field);
const text = (value) => typeof value === 'string' && value.length > 0 && value.trim() === value;
const object = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const fail = () => { throw Object.assign(new Error('LEGACY_INPUT_INVALID'), { code: 'LEGACY_INPUT_INVALID' }); };
const buckets = (names) => Object.fromEntries(names.map((name) => [name, 0]));
const FAMILIES = Object.freeze({ liveLedgers: 'live', paperLedgers: 'paper', liveArchive: 'live',
  livePositions: 'live', paperPositions: 'paper' });

function classifyIdentity(row) {
  if (!object(row)) fail();
  const key = row.accountKey;
  if (key === undefined || key === null || key === '') return 'KEY_MISSING';
  if (typeof key !== 'string' || !/^acct_[0-9a-f]{20}$/.test(key)) return 'KEY_NONCANONICAL';
  if (!validTicket(row.accountLogin) || !text(row.accountServer)
    || !['DEMO', 'REAL', 'CONTEST'].includes(row.accountMode)) return 'DECLARATION_INCOMPLETE';
  const declared = buildAccountKey({ login: row.accountLogin, server: row.accountServer, mode: row.accountMode });
  return key === declared ? 'DECLARATION_SELF_CONSISTENT' : 'KEY_FIELDS_CONFLICT';
}

function classifyScope(row, expected) {
  const declarations = ['scope', 'accountScope'].filter((key) => own(row, key));
  if (!declarations.length) return 'UNDECLARED';
  if (declarations.some((key) => !['live', 'paper'].includes(row[key]))) return 'NONCANONICAL';
  return declarations.every((key) => row[key] === expected) ? 'DECLARED_MATCH' : 'CONFLICT';
}

function summarizeRows(family, rows) {
  if (!own(FAMILIES, family) || !Array.isArray(rows) || rows.some((row) => !object(row))) fail();
  const positionFamily = family.endsWith('Positions');
  const summary = { rows: rows.length,
    identity: buckets(['KEY_MISSING', 'KEY_NONCANONICAL', 'DECLARATION_INCOMPLETE', 'KEY_FIELDS_CONFLICT', 'DECLARATION_SELF_CONSISTENT']),
    nativePosition: buckets(['MISSING', 'INVALID', 'VALID']),
    localOwner: buckets(['MISSING_OR_INVALID', 'PRESENT']),
    scope: buckets(['UNDECLARED', 'NONCANONICAL', 'CONFLICT', 'DECLARED_MATCH']),
    status: buckets(['CLOSED', 'OPEN', 'RECONCILIATION_PENDING', 'OTHER']),
    intent: buckets(['NO_INTENT_CLOSED', 'NO_INTENT_NONFINAL', 'FIELD_PRESENT_UNVERIFIED', 'NOT_APPLICABLE_ACTIVE_POSITION']),
    identityOriginLabel: buckets(['runtime_account', 'mt5_history_sync', 'paper_executor', 'MISSING', 'OTHER']),
    declaredBrokerEvidenceTrue: 0, settlementReceiptPresent: 0,
    distinctCanonicalDeclaredKeys: 0, distinctSelfConsistentDeclaredKeys: 0,
    selfConsistentAttributionRows: 0, brokerOwnershipVerified: false, cutoverEligible: false, backfillAuthorized: false };
  const declaredKeys = new Set(); const selfConsistentKeys = new Set();
  for (const row of rows) {
    const identity = classifyIdentity(row); summary.identity[identity] += 1;
    const native = row.mt5PositionId === undefined || row.mt5PositionId === null || row.mt5PositionId === ''
      ? 'MISSING' : validTicket(row.mt5PositionId) ? 'VALID' : 'INVALID';
    summary.nativePosition[native] += 1;
    const localOwner = text(row[positionFamily ? '_id' : 'positionDbId']);
    summary.localOwner[localOwner ? 'PRESENT' : 'MISSING_OR_INVALID'] += 1;
    const scope = classifyScope(row, FAMILIES[family]); summary.scope[scope] += 1;
    summary.status[['CLOSED', 'OPEN', 'RECONCILIATION_PENDING'].includes(row.status) ? row.status : 'OTHER'] += 1;
    summary.intent[positionFamily ? 'NOT_APPLICABLE_ACTIVE_POSITION' : own(row, 'riskAccountingOutbox') ? 'FIELD_PRESENT_UNVERIFIED'
      : row.status === 'CLOSED' ? 'NO_INTENT_CLOSED' : 'NO_INTENT_NONFINAL'] += 1;
    const origin = row.accountIdentitySource;
    summary.identityOriginLabel[origin === undefined || origin === null || origin === '' ? 'MISSING'
      : ['runtime_account', 'mt5_history_sync', 'paper_executor'].includes(origin) ? origin : 'OTHER'] += 1;
    if (row.brokerEvidenceVerified === true) summary.declaredBrokerEvidenceTrue += 1;
    if (own(row, 'settlementReceipt')) summary.settlementReceiptPresent += 1;
    if (typeof row.accountKey === 'string' && /^acct_[0-9a-f]{20}$/.test(row.accountKey)) declaredKeys.add(row.accountKey);
    if (identity === 'DECLARATION_SELF_CONSISTENT') {
      selfConsistentKeys.add(row.accountKey);
      if (native === 'VALID' && localOwner && scope === 'DECLARED_MATCH') summary.selfConsistentAttributionRows += 1;
    }
  }
  summary.distinctCanonicalDeclaredKeys = declaredKeys.size;
  summary.distinctSelfConsistentDeclaredKeys = selfConsistentKeys.size;
  return summary;
}

async function auditLegacyIdentity(options) {
  const readers = createRiskAccountingFileReaders(options); const observations = {};
  const wrapped = Object.fromEntries(Object.entries(readers).map(([family, read]) => [family, async () => {
    if (!observations[family]) observations[family] = [];
    try {
      const source = await read();
      observations[family].push({ status: 'OBSERVED', rows: source.rows.length,
        ...(own(FAMILIES, family) ? { attribution: summarizeRows(family, source.rows) } : {}),
        provenance: source.provenance });
      return source;
    } catch (error) {
      // Provider-generated codes are fixed, not arbitrary record/error text.
      const code = /^(?:FILE_|ARCHIVE_|LEGACY_)[A-Z_]+$/.test(error.code || '') && error.message === error.code
        ? error.code : 'LEGACY_SOURCE_READ_FAILED';
      observations[family].push({ status: 'UNAVAILABLE', code });
      throw error;
    }
  }]));
  const inventory = await new RiskAccountingSourceInventory({ readers: wrapped }).inspect();
  return { version: 'risk_accounting_legacy_identity_diagnostic_v1', verdict: 'NEEDS_REVIEW',
    observedAtUtc: new Date().toISOString(), inventorySha256: inventory.inventorySha256,
    counts: inventory.counts, observations, scanStable: inventory.scanStable,
    declarationNotProof: true, sourceCoverageVerified: false, brokerOwnershipVerified: false,
    effectiveConfigurationVerified: false, atomicSnapshotVerified: false, cutoverEligible: false,
    backfillAuthorized: false, entryAuthorized: false };
}

if (require.main === module) {
  Promise.resolve().then(() => auditLegacyIdentity(parseArgs(process.argv.slice(2))))
    .then((result) => { process.stdout.write(JSON.stringify(result, null, 2) + '\n'); process.exitCode = 1; })
    .catch((error) => {
      const code = /^(?:FILE_|AUDIT_|LEGACY_)[A-Z_]+$/.test(error.code || '') && error.message === error.code
        ? error.code : 'LEGACY_AUDIT_FAILED';
      process.stdout.write(JSON.stringify({ verdict: 'NEEDS_REVIEW', code, entryAuthorized: false }) + '\n'); process.exitCode = 1;
    });
}

module.exports = { classifyIdentity, classifyScope, summarizeRows, auditLegacyIdentity };
