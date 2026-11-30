'use strict';

// Local evidence-link audit, never broker-universe/cutover certification. No
// runtime imports, storage writes, delivery, account query or implicit backfill.
const crypto = require('crypto');
const { validateDocument } = require('./riskAccountingJournal');
const { verifyRetainedSource } = require('./riskAccountingOutbox');
const { validTicket } = require('../utils/closeOwnershipContract');

const FAMILIES = Object.freeze(['liveLedgers', 'paperLedgers', 'partialClaims',
  'livePositions', 'paperPositions', 'liveArchive', 'journals']);
const ENUMERATION_VERSION = 'risk_accounting_raw_enumeration_v1';
const text = (x) => typeof x === 'string' && x.length > 0 && x.trim() === x;
const object = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const own = (x, key) => Object.prototype.hasOwnProperty.call(x, key);
const fail = (code) => { throw Object.assign(new Error(code), { code }); };

function copy(x) {
  if (Object.prototype.toString.call(x) === '[object Date]') {
    if (!Number.isFinite(x.getTime())) fail('INVENTORY_VALUE_INVALID');
    return new Date(x.getTime());
  }
  if (Array.isArray(x)) {
    if (Object.keys(x).length !== x.length) fail('INVENTORY_VALUE_INVALID');
    return x.map(copy);
  }
  if (object(x)) return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, copy(v)]));
  if (x === null || ['string', 'boolean'].includes(typeof x) || typeof x === 'number' && Number.isFinite(x)) return x;
  fail('INVENTORY_VALUE_INVALID');
}
function canonical(x) {
  if (Object.prototype.toString.call(x) === '[object Date]') return ['date', x.toISOString()];
  if (Array.isArray(x)) return ['array', x.map(canonical)];
  if (object(x)) return ['object', Object.keys(x).sort().map((k) => [k, canonical(x[k])])];
  return [typeof x, x];
}
const encoded = (x) => JSON.stringify(canonical(x));
const same = (a, b) => encoded(a) === encoded(b);
const identity = (row, field) => text(row.accountKey) && validTicket(row[field])
  ? JSON.stringify([row.accountKey, String(row[field])]) : null;
const add = (map, key, item) => { if (key) { if (!map.has(key)) map.set(key, []); map.get(key).push(item); } };
function fingerprint(snapshot) {
  // Row ordering is not evidence; duplicates remain in the multiset. Nested
  // proof/deal ordering is preserved, as are Date versus string values.
  const body = FAMILIES.map((family) => {
    const value = snapshot[family];
    if (!value) return [family, null];
    const { rows, ...header } = value;
    return [family, canonical(header), Array.isArray(rows) ? rows.map(encoded).sort() : canonical(rows)];
  });
  return crypto.createHash('sha256').update(JSON.stringify(body)).digest('hex');
}

function auditRiskAccountingSnapshot(input, { maxRows = 100000, maxBytes = 64 * 1024 * 1024 } = {}) {
  if (!Number.isSafeInteger(maxRows) || maxRows < 1 || !Number.isSafeInteger(maxBytes) || maxBytes < 1) fail('INVENTORY_LIMIT_INVALID');
  const issues = [];
  const issue = (code, family, row, detailCode) => issues.push({ code, family,
    ...(text(row?._id) ? { recordId: row._id } : {}), ...(detailCode ? { detailCode } : {}) });
  let snapshot;
  try { snapshot = copy(input); } catch (error) { snapshot = {}; issue('INVENTORY_INPUT_INVALID', 'inventory', null, error.code); }
  if (!object(snapshot)) { snapshot = {}; issue('INVENTORY_INPUT_INVALID', 'inventory'); }
  const rowsByFamily = {};
  const counts = {};
  const sourceIds = new Set();
  let rowCount = 0;
  for (const family of FAMILIES) {
    const enumeration = snapshot[family];
    if (!object(enumeration) || !Array.isArray(enumeration.rows)) {
      issue('SOURCE_FAMILY_UNAVAILABLE', family); rowsByFamily[family] = []; counts[family] = null; continue;
    }
    counts[family] = enumeration.rows.length; rowCount += enumeration.rows.length;
    if (enumeration.version !== ENUMERATION_VERSION || !text(enumeration.sourceId)
      || enumeration.exhaustive !== true || !['PRESENT', 'EXPLICIT_EMPTY'].includes(enumeration.storageState)
      || enumeration.storageState === 'EXPLICIT_EMPTY' && enumeration.rows.length !== 0) {
      issue('SOURCE_ENUMERATION_UNATTESTED', family);
    }
    if (text(enumeration.sourceId)) {
      if (sourceIds.has(enumeration.sourceId)) issue('SOURCE_ENUMERATION_ID_CONFLICT', family);
      sourceIds.add(enumeration.sourceId);
    }
    rowsByFamily[family] = enumeration.rows;
  }
  const bytes = Buffer.byteLength(encoded(snapshot));
  const limited = rowCount > maxRows || bytes > maxBytes;
  if (limited) issue('INVENTORY_LIMIT_EXCEEDED', 'inventory');
  const sourceBatches = new Map();
  const receivedBatches = new Map();
  const ledgerOwners = new Map();
  const activeOwners = new Map();
  const claimOwners = new Map();
  const journals = new Map();
  const receipts = { delivered: 0, pendingDelivery: 0, pendingAcknowledgement: 0 };

  if (!limited) {
    for (const family of FAMILIES) {
      const ids = new Set();
      rowsByFamily[family] = rowsByFamily[family].filter((row) => {
        if (!object(row) || !text(row._id)) { issue('SOURCE_ROW_ID_INVALID', family, row); return false; }
        if (ids.has(row._id)) issue('DUPLICATE_PHYSICAL_ROW_ID', family, row);
        ids.add(row._id); return true;
      });
    }
    for (const family of ['liveLedgers', 'paperLedgers', 'liveArchive', 'partialClaims']) {
      const isClaim = family === 'partialClaims';
      const declaredScope = family === 'paperLedgers' ? 'paper' : 'live';
      for (const row of rowsByFamily[family]) {
        const key = identity(row, isClaim ? 'positionId' : 'mt5PositionId');
        if (!key) issue('SOURCE_ACCOUNT_POSITION_UNVERIFIED', family, row);
        if (!isClaim && ['scope', 'accountScope'].some((field) => own(row, field) && row[field] !== declaredScope)
          || isClaim && !['live', 'paper'].includes(row.scope)) issue('SOURCE_SCOPE_CONFLICT', family, row);
        const scope = isClaim ? row.scope : declaredScope;
        if (!text(row.positionDbId)) issue('SOURCE_LOCAL_OWNER_UNVERIFIED', family, row);
        add(isClaim ? claimOwners : ledgerOwners, key, { family, row, scope });
        let outbox = null;
        if (own(row, 'riskAccountingOutbox')) {
          try {
            outbox = verifyRetainedSource(row, isClaim ? 'PARTIAL_CLAIM' : 'CLOSED_LEDGER');
            for (const item of outbox.items) {
              if (item.batch.scope !== scope) issue('SOURCE_SCOPE_CONFLICT', family, row);
              add(sourceBatches, item.batch.batchId, { family, row, item });
            }
          } catch (error) { issue('SOURCE_PROOF_INVALID', family, row, error.code || 'PROOF_VALIDATION_FAILED'); }
        }
        if (!isClaim) {
          if (row.status === 'CLOSED' && !outbox) issue('CLOSED_SOURCE_WITHOUT_VALID_INTENT', family, row);
          else if (row.status !== 'CLOSED') issue('NONFINAL_LEDGER_UNRECONCILED', family, row);
          if (family === 'liveArchive' && own(row, 'riskAccountingOutbox')) issue('ACCOUNTING_SOURCE_IN_ARCHIVE_REQUIRES_REVIEW', family, row);
          continue;
        }
        if (!text(row.requestId)) issue('PARTIAL_REQUEST_ID_INVALID', family, row);
        const current = outbox?.items.filter((item) => item.partialProof.requestId === row.requestId) || [];
        if (!['APPLIED', 'NOT_SUBMITTED'].includes(row.state)) issue('PARTIAL_REQUEST_UNSETTLED', family, row);
        if (['VERIFIED', 'APPLIED', 'PARTIAL_REVIEW'].includes(row.state) && current.length !== 1) {
          issue('PARTIAL_REQUEST_WITHOUT_VALID_INTENT', family, row);
        }
        if (row.state === 'NOT_SUBMITTED' && (['orderId', 'receipt', 'verificationEvidence', 'appliedAt',
          'lastObservedAt', 'observedStatus', 'brokerRetcode'].some((field) => row[field] != null) || current.length)) {
          issue('UNSENT_CLAIM_HAS_EXECUTION_EVIDENCE', family, row);
        }
        if (row.state === 'APPLIED' && (row.receipt?.passed !== true || row.receipt?.requestedSatisfied !== true
          || row.receipt?.status !== 'CONFIRMED_REMAINDER')) issue('APPLIED_CLAIM_RECEIPT_UNSATISFIED', family, row);
        if (own(row, 'completedReceipts') && !Array.isArray(row.completedReceipts)) issue('COMPLETED_PROOFS_INVALID', family, row);
        const completed = Array.isArray(row.completedReceipts) ? row.completedReceipts : [];
        const requests = new Set();
        for (const proof of completed) {
          if (!text(proof?.requestId) || requests.has(proof.requestId)
            || (outbox?.items.filter((item) => item.partialProof.requestId === proof.requestId).length || 0) !== 1) {
            issue('COMPLETED_PROOF_WITHOUT_UNIQUE_INTENT', family, row);
          }
          requests.add(proof?.requestId);
        }
        if (row.state === 'APPLIED' && !requests.has(row.requestId)) issue('APPLIED_CLAIM_COMPLETION_MISSING', family, row);
      }
    }
    for (const family of ['livePositions', 'paperPositions']) {
      const scope = family === 'livePositions' ? 'live' : 'paper';
      for (const row of rowsByFamily[family]) {
        const key = identity(row, 'mt5PositionId');
        if (!key) issue('ACTIVE_ACCOUNT_POSITION_UNVERIFIED', family, row);
        if (['scope', 'accountScope'].some((field) => own(row, field) && row[field] !== scope)) issue('SOURCE_SCOPE_CONFLICT', family, row);
        add(activeOwners, key, { family, row, scope });
        const ledgers = ledgerOwners.get(key) || [];
        if (ledgers.filter((entry) => entry.scope === scope && entry.row.positionDbId === row._id).length !== 1) {
          issue('ACTIVE_POSITION_LEDGER_OWNER_UNVERIFIED', family, row);
        }
        issue('ACTIVE_LIFECYCLE_REQUIRES_BROKER_RECONCILIATION', family, row);
      }
    }
    for (const [owners, code] of [[ledgerOwners, 'DUPLICATE_LEDGER_OWNER'], [activeOwners, 'DUPLICATE_ACTIVE_OWNER'],
      [claimOwners, 'DUPLICATE_CLAIM_OWNER']]) {
      for (const rows of owners.values()) if (rows.length !== 1) for (const item of rows) issue(code, item.family, item.row);
    }
    for (const [key, rows] of ledgerOwners) {
      for (const item of rows) {
        const active = activeOwners.get(key) || [];
        if (item.row.status === 'CLOSED' && active.length) issue('CLOSED_LEDGER_HAS_ACTIVE_POSITION', item.family, item.row);
        if (item.row.status !== 'CLOSED' && !active.length) issue('NONFINAL_LEDGER_WITHOUT_ACTIVE_OWNER', item.family, item.row);
      }
    }
    for (const [key, claims] of claimOwners) for (const item of claims) {
      const owners = [...(ledgerOwners.get(key) || []), ...(activeOwners.get(key) || [])];
      if (!owners.length || owners.some((owner) => owner.scope !== item.scope
        || (owner.family.endsWith('Positions') ? owner.row._id : owner.row.positionDbId) !== item.row.positionDbId)) {
        issue('PARTIAL_LOCAL_OWNER_LINEAGE_UNVERIFIED', item.family, item.row);
      }
    }
    for (const row of rowsByFamily.journals) {
      try {
        validateDocument(row, row.accountKey);
        if (journals.has(row.accountKey)) issue('DUPLICATE_ACCOUNT_JOURNAL', 'journals', row);
        journals.set(row.accountKey, row);
        for (const batch of row.batches) add(receivedBatches, batch.batchId, { row, batch });
      } catch (error) { issue('JOURNAL_DOCUMENT_INVALID', 'journals', row, error.code || 'JOURNAL_VALIDATION_FAILED'); }
    }
    for (const [batchId, sources] of sourceBatches) {
      if (sources.length !== 1) for (const source of sources) issue('BATCH_SOURCE_NOT_UNIQUE', source.family, source.row);
      for (const source of sources) {
        const received = receivedBatches.get(batchId) || [];
        const matches = received.filter(({ batch }) => same(batch, source.item.batch));
        if (matches.length !== received.length || matches.length > 1) issue('SOURCE_RECEIVER_BATCH_CONFLICT', source.family, source.row);
        if (source.item.state === 'PENDING') {
          const hasReceiver = matches.length === 1;
          receipts[hasReceiver ? 'pendingAcknowledgement' : 'pendingDelivery'] += 1;
          issue(hasReceiver ? 'SOURCE_ACKNOWLEDGEMENT_PENDING' : 'SOURCE_DELIVERY_PENDING', source.family, source.row);
        } else {
          receipts.delivered += 1;
          if (matches.length !== 1) issue('DELIVERED_RECEIVER_MISSING', source.family, source.row);
          else if (source.item.receipt.journalRevision > matches[0].row.revision) issue('DELIVERED_REVISION_REGRESSED', source.family, source.row);
        }
      }
    }
    for (const [batchId, received] of receivedBatches) {
      if (!sourceBatches.has(batchId)) for (const item of received) issue('JOURNAL_BATCH_WITHOUT_RETAINED_SOURCE', 'journals', item.row);
    }
  }
  const uniqueIssues = [...new Map(issues.map((value) => [JSON.stringify(value), value])).values()];
  return { version: 'risk_accounting_local_inventory_v1', inventorySha256: fingerprint(snapshot), counts, receipts,
    localConsistencyVerified: uniqueIssues.length === 0, issues: uniqueIssues,
    sourceCoverageVerified: false, brokerUniverseVerified: false, cutoverVerified: false, entryAuthorized: false };
}

class RiskAccountingSourceInventory {
  constructor({ readers = {}, maxRows, maxBytes } = {}) {
    this.readers = readers; this.limits = { ...(maxRows === undefined ? {} : { maxRows }), ...(maxBytes === undefined ? {} : { maxBytes }) };
  }
  async inspect() {
    const readIssues = [];
    const capture = async () => {
      const snapshot = {};
      // Provider must explicitly attest raw exhaustive enumeration and storage
      // presence; a missing/uninitialized store is not an empty source family.
      await Promise.all(FAMILIES.map(async (family) => {
        if (typeof this.readers[family] !== 'function') { readIssues.push({ code: 'SOURCE_READER_UNAVAILABLE', family }); return; }
        try { snapshot[family] = copy(await this.readers[family]()); }
        catch (_) { readIssues.push({ code: 'SOURCE_READ_FAILED', family }); }
      }));
      return snapshot;
    };
    const first = await capture();
    const second = await capture();
    const result = auditRiskAccountingSnapshot(second, this.limits);
    result.scanStable = fingerprint(first) === fingerprint(second) && readIssues.length === 0;
    if (!result.scanStable) readIssues.push({ code: 'INVENTORY_SCAN_UNSTABLE', family: 'inventory' });
    result.issues = [...new Map([...result.issues, ...readIssues].map((value) => [JSON.stringify(value), value])).values()];
    result.localConsistencyVerified = result.issues.length === 0;
    // Two equal observations do not prove an atomic snapshot or absence of ABA.
    result.atomicSnapshotVerified = false;
    return result;
  }
}

module.exports = { RiskAccountingSourceInventory, auditRiskAccountingSnapshot, FAMILIES, ENUMERATION_VERSION };
