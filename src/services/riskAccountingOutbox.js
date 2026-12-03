// Dependency-injected source-side commit/replay. No database is opened here.
// Called by scoped finalizers and replay adapters; complete source coverage is
// still unverified. This core never starts a worker or a broker.
const { validateBatch, buildRiskAccountingBatch, policyContract } = require('./riskAccountingJournal');
const { validatePartialCloseReceipt } = require('../utils/partialCloseReceiptContract');
const { isDeepStrictEqual } = require('util');
const VERSION = 'risk_accounting_outbox_v1';
const fail = (code) => { throw Object.assign(new Error(code), { code }); };
// Preserve NeDB's Date type, including dates from a different JS realm. JSON
// cloning loses the type; structuredClone can return foreign-realm instances.
function clone(value) {
  if (Object.prototype.toString.call(value) === '[object Date]') return new Date(value.getTime());
  if (Array.isArray(value)) return value.map(clone);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, clone(item)]));
  return value;
}

const PARTIAL_PROOF_FIELDS = ['requestId', 'actionKey', 'requestedVolume', 'orderId', 'frozenPosition',
  'ownership', 'beforeSummary', 'verificationEvidence', 'receipt', 'accountingContext'];
function partialProof(source) {
  return clone(Object.fromEntries(PARTIAL_PROOF_FIELDS.map((key) => [key, source[key]])));
}

function validateAccountingContext(context, scope, accountKey) {
  if (!context || context.version !== 'risk_accounting_context_v1' || context.scope !== scope
    || !['live', 'paper'].includes(scope) || context.accountKey !== accountKey || !accountKey
    || !/^[A-Z]{3}$/.test(context.currency || '') || !isDeepStrictEqual(policyContract(context.policy), context.policy)) {
    fail('RISK_ACCOUNTING_CONTEXT_INVALID');
  }
  return context;
}

function validatePartialProof(proof, batch, source) {
  if (!proof || typeof proof.requestId !== 'string' || !proof.requestId || !proof.frozenPosition?._id
    || proof.frozenPosition._id !== source.positionDbId || source.scope !== batch.scope
    || proof.frozenPosition.accountKey !== source.accountKey
    || String(proof.frozenPosition.mt5PositionId) !== String(source.positionId)
    || !/^(trailing:\d+|trade_management:partial)$/.test(proof.actionKey || '')) fail('RISK_OUTBOX_PARTIAL_PROOF_INVALID');
  const context = validateAccountingContext(proof.accountingContext, source.scope, source.accountKey);
  const receipt = validatePartialCloseReceipt({ position: proof.frozenPosition, beforeSummary: proof.beforeSummary,
    afterSummary: proof.verificationEvidence?.afterSummary, brokerPositions: proof.verificationEvidence?.brokerPositions,
    ownership: proof.ownership, orderId: proof.orderId, requestedVolume: proof.requestedVolume,
    orderFinality: proof.verificationEvidence?.orderFinality });
  if (!receipt.passed || !isDeepStrictEqual(receipt, proof.receipt)) fail('RISK_OUTBOX_PARTIAL_PROOF_INVALID');
  const rebuilt = buildRiskAccountingBatch({ scope: context.scope, currency: context.currency, policy: context.policy,
    position: proof.frozenPosition, dealSummary: proof.verificationEvidence.afterSummary,
    resolveDealClock: (deal) => batch.deals.find((item) => item.id === deal.id)?.clock });
  if (batch.closed || rebuilt.batchId !== batch.batchId) fail('RISK_OUTBOX_PARTIAL_BATCH_MISMATCH');
  return proof;
}

function validateOutbox(outbox, source, positionField) {
  if (!outbox || outbox.version !== VERSION || !Number.isSafeInteger(outbox.revision) || outbox.revision < 1
    || !Array.isArray(outbox.items) || outbox.items.length === 0) fail('RISK_OUTBOX_INVALID');
  const ids = new Set();
  for (const item of outbox.items) {
    validateBatch(item.batch);
    if (ids.has(item.batch.batchId) || item.batch.accountKey !== source.accountKey
      || item.batch.positionId !== String(source[positionField])
      || !['PENDING', 'DELIVERED'].includes(item.state)) fail('RISK_OUTBOX_IDENTITY_CONFLICT');
    ids.add(item.batch.batchId);
    if (item.state === 'DELIVERED' && (item.receipt?.batchId !== item.batch.batchId
      || item.receipt?.accountKey !== item.batch.accountKey || item.receipt?.scope !== item.batch.scope
      || item.receipt?.currency !== item.batch.currency || !Number.isSafeInteger(item.receipt?.journalRevision)
      || item.receipt.journalRevision < 1)) fail('RISK_OUTBOX_RECEIPT_INVALID');
    if (item.state === 'PENDING' && item.receipt != null) fail('RISK_OUTBOX_RECEIPT_INVALID');
  }
  return outbox;
}

// Pure retained-source check, also used by the read-only inventory audit.
function verifyRetainedSource(source, kind) {
  if (!['CLOSED_LEDGER', 'PARTIAL_CLAIM'].includes(kind)) fail('RISK_OUTBOX_CONFIGURATION_INVALID');
  const positionField = kind === 'CLOSED_LEDGER' ? 'mt5PositionId' : 'positionId';
  const outbox = validateOutbox(source.riskAccountingOutbox, source, positionField);
  if (kind === 'CLOSED_LEDGER') {
    for (const item of outbox.items) {
      const net = item.batch.deals.reduce((n, d) => n + d.profit + d.commission + d.swap + d.fee, 0);
      if (source.status !== 'CLOSED' || !item.batch.closed || typeof source.profitLoss !== 'number'
        || !Number.isFinite(source.profitLoss) || Math.abs(source.profitLoss - net) > Math.max(1e-8, Math.abs(net) * 1e-10)) {
        fail('RISK_OUTBOX_RETAINED_SOURCE_CHANGED');
      }
    }
  } else {
    const requests = new Set();
    for (const item of outbox.items) {
      validatePartialProof(item.partialProof, item.batch, source);
      if (requests.has(item.partialProof.requestId)) fail('RISK_OUTBOX_PARTIAL_REQUEST_CONFLICT');
      requests.add(item.partialProof.requestId);
      const candidates = [source, ...(Array.isArray(source.completedReceipts) ? source.completedReceipts : [])]
        .filter((proof) => proof.requestId === item.partialProof.requestId);
      if (!candidates.length || candidates.some((proof) => !isDeepStrictEqual(partialProof(proof), item.partialProof))) {
        fail('RISK_OUTBOX_PARTIAL_SOURCE_CHANGED');
      }
    }
  }
  return outbox;
}

class RiskAccountingOutbox {
  constructor({ sourceStore, journal, sourceKind, maxAttempts = 32 }) {
    if (!['CLOSED_LEDGER', 'PARTIAL_CLAIM'].includes(sourceKind)
      || !sourceStore || !['find', 'findOne', 'update'].every((k) => typeof sourceStore[k] === 'function')
      || !journal || !['ingest', 'verifyDelivery'].every((key) => typeof journal[key] === 'function')
      || !Number.isSafeInteger(maxAttempts) || maxAttempts < 1) fail('RISK_OUTBOX_CONFIGURATION_INVALID');
    this.store = sourceStore; this.journal = journal; this.kind = sourceKind; this.maxAttempts = maxAttempts;
    this.positionField = sourceKind === 'CLOSED_LEDGER' ? 'mt5PositionId' : 'positionId';
  }

  _verifyRetainedSource(source) {
    return verifyRetainedSource(source, this.kind);
  }

  // Only use as part of the original source transition, never a second write
  // after CLOSED. It preserves earlier pending intents when a claim is reused.
  async commit({ sourceId, expected = {}, patch, batch: input }) {
    const batch = clone(validateBatch(input));
    if (typeof sourceId !== 'string' || !sourceId || !patch || typeof patch !== 'object' || Array.isArray(patch)
      || Object.keys(patch).some((k) => ['_id', 'accountKey', this.positionField, 'riskAccountingOutbox'].includes(k) || k.includes('.') || k.startsWith('$'))
      || Object.keys(expected).some((k) => !['status', 'state', 'requestId'].includes(k))
      || Object.values(expected).some((v) => !['string', 'number'].includes(typeof v))) fail('RISK_OUTBOX_COMMIT_INVALID');
    if (this.kind === 'CLOSED_LEDGER') {
      const net = batch.deals.reduce((n, d) => n + d.profit + d.commission + d.swap + d.fee, 0);
      if (!batch.closed || patch.status !== 'CLOSED' || typeof patch.profitLoss !== 'number'
        || !Number.isFinite(patch.profitLoss) || Math.abs(patch.profitLoss - net) > Math.max(1e-8, Math.abs(net) * 1e-10)) fail('RISK_OUTBOX_SETTLEMENT_MISMATCH');
    } else if (batch.closed || patch.state !== 'VERIFIED' || typeof expected.requestId !== 'string' || !expected.requestId
      || Object.keys(patch).some((key) => !['state', 'receipt', 'verificationEvidence'].includes(key))) {
      fail('RISK_OUTBOX_PARTIAL_TRANSITION_INVALID');
    }

    for (let attempt = 0; attempt < this.maxAttempts; attempt += 1) {
      const source = await this.store.findOne({ _id: sourceId });
      if (!source || source.accountKey !== batch.accountKey || String(source[this.positionField]) !== batch.positionId) fail('RISK_OUTBOX_SOURCE_IDENTITY_MISMATCH');
      const owners = await this.store.find({ accountKey: source.accountKey });
      if (!Array.isArray(owners) || owners.filter((row) => String(row[this.positionField]) === batch.positionId).length !== 1) fail('RISK_OUTBOX_SOURCE_NOT_UNIQUE');
      const previous = source.riskAccountingOutbox == null ? null : validateOutbox(source.riskAccountingOutbox, source, this.positionField);
      if (this.kind === 'PARTIAL_CLAIM' && source.requestId !== expected.requestId) fail('RISK_OUTBOX_SOURCE_CHANGED');
      if (previous?.items.some((item) => item.batch.batchId === batch.batchId)) {
        this._verifyRetainedSource(source);
        if (this.kind === 'PARTIAL_CLAIM' && !previous.items.some((item) => item.batch.batchId === batch.batchId
          && item.partialProof.requestId === expected.requestId)) fail('RISK_OUTBOX_SOURCE_CHANGED');
        return { committed: false, duplicate: true };
      }
      if (this.kind === 'CLOSED_LEDGER' && source.status === 'CLOSED') fail('RISK_OUTBOX_LEGACY_CLOSED_REQUIRES_REVIEW');
      if (this.kind === 'CLOSED_LEDGER' && typeof source.status !== 'string') fail('RISK_OUTBOX_SOURCE_CHANGED');
      if (this.kind === 'PARTIAL_CLAIM' && !['SUBMITTED', 'UNKNOWN', 'VERIFIED'].includes(source.state)) fail('RISK_OUTBOX_PARTIAL_TRANSITION_INVALID');
      if (Object.entries(expected).some(([key, value]) => source[key] !== value)) fail('RISK_OUTBOX_SOURCE_CHANGED');
      if (previous) this._verifyRetainedSource(source);
      if (this.kind === 'PARTIAL_CLAIM' && previous?.items.some((item) => item.partialProof.requestId === expected.requestId)) {
        fail('RISK_OUTBOX_PARTIAL_REQUEST_CONFLICT');
      }
      const proof = this.kind === 'PARTIAL_CLAIM' ? validatePartialProof(partialProof({ ...source, ...patch }), batch, source) : null;
      const outbox = previous ? clone(previous) : { version: VERSION, revision: 0, items: [] };
      outbox.items.push({ batch, state: 'PENDING', receipt: null, ...(proof ? { partialProof: proof } : {}) }); outbox.revision += 1;
      const query = { _id: sourceId, accountKey: source.accountKey, [this.positionField]: source[this.positionField],
        ...expected, ...(this.kind === 'CLOSED_LEDGER' ? { status: source.status } : { state: source.state }),
        ...(previous ? { 'riskAccountingOutbox.revision': previous.revision } : { riskAccountingOutbox: { $exists: false } }) };
      if (this.kind === 'PARTIAL_CLAIM') {
        // Bind the raw frozen evidence, not only the request/state/revision.
        // A changed source must be re-read and revalidated before committing.
        const originalProof = partialProof(source);
        const completed = clone(source.completedReceipts);
        query.$where = function unchangedPartialSource() {
          return this.scope === source.scope && this.positionDbId === source.positionDbId
            && isDeepStrictEqual(partialProof(this), originalProof)
            && isDeepStrictEqual(clone(this.completedReceipts), completed);
        };
      }
      const count = await this.store.update(query, { $set: { ...clone(patch), riskAccountingOutbox: outbox } });
      if (count === 1) return { committed: true, duplicate: false };
      if (count !== 0) fail('RISK_OUTBOX_COMMIT_UNCONFIRMED');
    }
    fail('RISK_OUTBOX_CONCURRENT_RETRY_EXHAUSTED');
  }

  async drain() {
    // Deliberately no status/active-position/broker-connectivity predicate.
    const sources = await this.store.find({ riskAccountingOutbox: { $exists: true } });
    if (!Array.isArray(sources)) fail('RISK_OUTBOX_SCAN_UNAVAILABLE');
    const deliveredItems = [];
    const pendingItems = [];
    for (const source of sources) {
      const outbox = this._verifyRetainedSource(source);
      for (const item of outbox.items) {
        if (item.state === 'DELIVERED') deliveredItems.push(item);
        else pendingItems.push({ source, batch: item.batch });
      }
    }

    // Revalidate the actual receiving journal for every acknowledgement.
    // A group shares one verified journal revision per account for this scan.
    if (deliveredItems.length > 0) {
      if (typeof this.journal.verifyDeliveries === 'function') {
        if ((await this.journal.verifyDeliveries(deliveredItems))?.verified !== true) {
          fail('RISK_OUTBOX_CONSUMER_UNCONFIRMED');
        }
      } else {
        for (const { batch, receipt } of deliveredItems) {
          if ((await this.journal.verifyDelivery(batch, receipt))?.verified !== true) fail('RISK_OUTBOX_CONSUMER_UNCONFIRMED');
        }
      }
    }

    let delivered = 0;
    for (const { source, batch } of pendingItems) {
      const result = await this.journal.ingest(batch);
      if (!result || !Number.isSafeInteger(result.revision) || result.revision < 1
        || !(result.applied === true && result.duplicate === false || result.applied === false && result.duplicate === true)) {
        fail('RISK_OUTBOX_CONSUMER_UNCONFIRMED');
      }
      await this._acknowledge(source, batch, result.revision);
      delivered += 1;
    }
    return { delivered, sourceCoverageVerified: false, entryAuthorized: false };
  }

  async _acknowledge(original, batch, revision) {
    for (let attempt = 0; attempt < this.maxAttempts; attempt += 1) {
      const current = await this.store.findOne({ _id: original._id });
      if (!current || current.accountKey !== original.accountKey || current[this.positionField] !== original[this.positionField]) fail('RISK_OUTBOX_SOURCE_LOST');
      const outbox = clone(this._verifyRetainedSource(current));
      const item = outbox.items.find((i) => i.batch.batchId === batch.batchId);
      if (!item) fail('RISK_OUTBOX_SOURCE_LOST');
      if (item.state === 'DELIVERED') return;
      item.state = 'DELIVERED';
      item.receipt = { batchId: batch.batchId, accountKey: batch.accountKey, scope: batch.scope,
        currency: batch.currency, journalRevision: revision };
      outbox.revision += 1;
      const count = await this.store.update({ _id: current._id, accountKey: current.accountKey,
        [this.positionField]: current[this.positionField], 'riskAccountingOutbox.revision': current.riskAccountingOutbox.revision },
      { $set: { riskAccountingOutbox: outbox } });
      if (count === 1) return;
      if (count !== 0) fail('RISK_OUTBOX_ACK_UNCONFIRMED');
    }
    fail('RISK_OUTBOX_CONCURRENT_RETRY_EXHAUSTED');
  }
}

module.exports = { RiskAccountingOutbox, VERSION, validateOutbox, validateAccountingContext, verifyRetainedSource };
