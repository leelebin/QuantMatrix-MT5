// Runtime adapter. Imports remain side-effect free; stores/providers are only
// obtained on an explicit call. No worker, broker connection or migration is
// started by this module. Missing evidence must never fall back to old totals.
const { RiskAccountingJournal, buildRiskAccountingBatch, policyContract } = require('./riskAccountingJournal');
const { RiskAccountingOutbox, validateAccountingContext } = require('./riskAccountingOutbox');
const { buildTradeAccountFields } = require('../utils/tradeAccountIdentity');
const { RiskAccountingSourceInventory, ENUMERATION_VERSION } = require('./riskAccountingSourceInventory');
const { verifyDemoCoverage } = require('./riskAccountingCoverage');
const { resolveEntryMode, projectFromLocalLedger, ENTRY_MODE_LOCAL_LEDGER } = require('./riskLocalLedgerProjection');
const fail = (code) => { throw Object.assign(new Error(code), { code }); };

class RiskAccountingService {
  constructor({ tradesStore, paperTradesStore, claimsStore, journalStore, accountProvider, policyProvider,
    resolveDealClock = () => null, coverageProvider = null, coveragePublicKey = null, entryMode = null }) {
    this.stores = { live: tradesStore, paper: paperTradesStore };
    this.claimsStore = claimsStore;
    this.journal = new RiskAccountingJournal({ store: journalStore });
    this.outboxes = { live: new RiskAccountingOutbox({ sourceStore: tradesStore, journal: this.journal, sourceKind: 'CLOSED_LEDGER' }),
      paper: new RiskAccountingOutbox({ sourceStore: paperTradesStore, journal: this.journal, sourceKind: 'CLOSED_LEDGER' }),
      partial: new RiskAccountingOutbox({ sourceStore: claimsStore, journal: this.journal, sourceKind: 'PARTIAL_CLAIM' }) };
    this.accountProvider = accountProvider; this.policyProvider = policyProvider; this.resolveDealClock = resolveDealClock;
    this.coverageProvider = coverageProvider; this.coveragePublicKey = coveragePublicKey;
    // null = read RISK_ACCOUNTING_ENTRY_MODE at each evaluation (default strict).
    this.entryMode = entryMode;
  }

  getEntryMode() {
    return this.entryMode || resolveEntryMode();
  }

  async captureContext({ scope, position }) {
    if (!['live', 'paper'].includes(scope)) fail('RISK_ACCOUNTING_SCOPE_INVALID');
    const account = await this.accountProvider(scope);
    const fields = buildTradeAccountFields(account);
    if (!position?.accountKey || fields.accountKey !== position.accountKey || !/^[A-Z]{3}$/.test(account?.currency || '')) {
      fail('RISK_ACCOUNTING_ACCOUNT_CURRENCY_UNVERIFIED');
    }
    const claims = await this.claimsStore.find({ accountKey: position.accountKey, positionId: String(position.mt5PositionId) });
    if (!Array.isArray(claims) || claims.length > 1) fail('RISK_ACCOUNTING_CLAIM_IDENTITY_UNVERIFIED');
    if (claims[0] && Object.hasOwn(claims[0], 'riskAccountingOutbox')) {
      // A single position keeps its first verified context across successive
      // partials and final close. Later profile changes cannot rewrite its cash.
      const retained = this.outboxes.partial._verifyRetainedSource(claims[0]);
      const context = retained.items[0].partialProof.accountingContext;
      validateAccountingContext(context, scope, position.accountKey);
      if (context.currency !== account.currency || claims[0].positionDbId !== position._id) fail('RISK_ACCOUNTING_CONTEXT_INVALID');
      return context;
    }
    return { version: 'risk_accounting_context_v1', scope, accountKey: position.accountKey, currency: account.currency,
      policy: policyContract(await this.policyProvider()) };
  }

  async prepareBatch({ scope, position, dealSummary, context }) {
    const frozen = context || await this.captureContext({ scope, position });
    validateAccountingContext(frozen, scope, position.accountKey);
    // This is observed currency/policy, not historical broker/clock attestation.
    return buildRiskAccountingBatch({ scope, currency: frozen.currency, position, dealSummary,
      policy: frozen.policy, resolveDealClock: this.resolveDealClock });
  }

  async commitPartial({ scope, claim, receipt, verificationEvidence }) {
    const source = await this.claimsStore.findOne({ _id: claim?._id });
    if (!source || source.requestId !== claim.requestId || source.scope !== scope
      || source.accountKey !== claim.accountKey || source.positionDbId !== claim.positionDbId
      || source.positionId !== claim.positionId) fail('RISK_ACCOUNTING_CLAIM_IDENTITY_UNVERIFIED');
    validateAccountingContext(source.accountingContext, scope, source.accountKey);
    const batch = await this.prepareBatch({ scope, position: source.frozenPosition,
      dealSummary: verificationEvidence?.afterSummary, context: source.accountingContext });
    await this.outboxes.partial.commit({ sourceId: source._id, expected: { requestId: source.requestId, state: source.state },
      patch: { state: 'VERIFIED', receipt, verificationEvidence }, batch });
    const current = await this.claimsStore.findOne({ _id: source._id });
    this._partialSource(current, scope, claim.requestId);
    if (!['VERIFIED', 'APPLIED', 'PARTIAL_REVIEW'].includes(current.state)) fail('RISK_ACCOUNTING_PARTIAL_COMMIT_UNCONFIRMED');
    return current;
  }

  _partialSource(source, scope, requestId) {
    if (!source || source.scope !== scope || source.requestId !== requestId) fail('RISK_ACCOUNTING_CLAIM_IDENTITY_UNVERIFIED');
    if (!['VERIFIED', 'APPLIED', 'PARTIAL_REVIEW'].includes(source.state)) fail('RISK_ACCOUNTING_PARTIAL_COMMIT_UNCONFIRMED');
    if (!source.riskAccountingOutbox) fail('RISK_ACCOUNTING_LEGACY_PARTIAL_REQUIRES_REVIEW');
    const outbox = this.outboxes.partial._verifyRetainedSource(source);
    const items = outbox.items.filter((item) => item.partialProof.requestId === requestId);
    if (items.length !== 1) fail('RISK_ACCOUNTING_PARTIAL_COMMIT_UNCONFIRMED');
    return items[0];
  }

  async replayPartial({ scope, claim }) {
    this._partialSource(await this.claimsStore.findOne({ _id: claim?._id }), scope, claim?.requestId);
    await this.outboxes.partial.drain();
    const current = await this.claimsStore.findOne({ _id: claim._id });
    if (this._partialSource(current, scope, claim.requestId).state !== 'DELIVERED') fail('RISK_ACCOUNTING_DELIVERY_UNCONFIRMED');
    return current;
  }

  async commitClosed({ scope, position, dealSummary, patch }) {
    const batch = await this.prepareBatch({ scope, position, dealSummary });
    const store = this.stores[scope];
    const rows = await store.find({ positionDbId: position._id });
    if (!Array.isArray(rows) || rows.length !== 1 || !rows[0]._id
      || rows[0].accountKey !== position.accountKey || String(rows[0].mt5PositionId) !== String(position.mt5PositionId)) {
      fail('RISK_ACCOUNTING_LEDGER_IDENTITY_UNVERIFIED');
    }
    await this.outboxes[scope].commit({ sourceId: rows[0]._id, expected: { status: rows[0].status }, patch, batch });
    return 1;
  }

  async replayClosed({ scope, position, record }) {
    if (!['live', 'paper'].includes(scope) || !position?.accountKey || record?.accountKey !== position.accountKey
      || !position.mt5PositionId || String(record.mt5PositionId) !== String(position.mt5PositionId)) fail('RISK_ACCOUNTING_LEDGER_IDENTITY_UNVERIFIED');
    if (!record.riskAccountingOutbox) fail('RISK_ACCOUNTING_LEGACY_CLOSED_REQUIRES_REVIEW');
    await this.outboxes[scope].drain();
    const current = await this.stores[scope].findOne({ _id: record._id });
    if (!current || current.accountKey !== position.accountKey || current.status !== 'CLOSED'
      || String(current.mt5PositionId) !== String(position.mt5PositionId)
      || !current.riskAccountingOutbox?.items?.length
      || current.riskAccountingOutbox.items.some((item) => item.state !== 'DELIVERED')) fail('RISK_ACCOUNTING_DELIVERY_UNCONFIRMED');
    return { delivered: true };
  }

  async drain() {
    const results = [];
    for (const outbox of Object.values(this.outboxes)) results.push(await outbox.drain());
    return { delivered: results.reduce((n, r) => n + r.delivered, 0), sourceCoverageVerified: false, entryAuthorized: false };
  }

  async auditLocalSources({ readers = {}, maxRows, maxBytes } = {}) {
    // Explicit diagnostic, not drain or pre-entry approval. Raw store queries
    // have no filtering/limit/normalization/deduplication. Store presence,
    // archive enumeration and atomic snapshot provenance require independent
    // providers; a NeDB empty result cannot attest them by itself.
    const stores = { liveLedgers: this.stores.live, paperLedgers: this.stores.paper,
      partialClaims: this.claimsStore, journals: this.journal.store };
    const observed = Object.fromEntries(Object.entries(stores).filter(([, store]) => typeof store?.find === 'function')
      .map(([family, store]) => [family, async () => ({ version: ENUMERATION_VERSION, sourceId: `runtime:${family}`,
        storageState: 'UNVERIFIED', exhaustive: true, rows: await store.find({}) })]));
    return new RiskAccountingSourceInventory({ readers: { ...observed, ...readers }, maxRows, maxBytes }).inspect();
  }

  async projectAccount({ scope, accountInfo, now = new Date() }) {
    if (!['live', 'paper'].includes(scope)) fail('RISK_ACCOUNTING_SCOPE_INVALID');
    const accountKey = buildTradeAccountFields(accountInfo).accountKey;
    if (!accountKey || !/^[A-Z]{3}$/.test(accountInfo?.currency || '')) fail('RISK_ACCOUNTING_ACCOUNT_CURRENCY_UNVERIFIED');
    return await this.journal.project({ accountKey, scope, currency: accountInfo.currency,
      utcDay: new Date(now).toISOString().slice(0, 10) });
  }

  async evaluateEntry({ scope, accountInfo, now = new Date(), policy } = {}) {
    const strict = await this._evaluateStrictEntry({ scope, accountInfo, now });
    if (strict.blocked === false || this.getEntryMode() !== ENTRY_MODE_LOCAL_LEDGER) return strict;
    return await this._evaluateLocalLedgerEntry({ scope, accountInfo, now, policy, strict });
  }

  // Operator opt-in (RISK_ACCOUNTING_ENTRY_MODE=local_ledger): when the strict
  // journal cannot attest coverage, use the same account's closed-trade ledger
  // for daily loss and strategy daily-stop. Any ledger doubt still blocks.
  async _evaluateLocalLedgerEntry({ scope, accountInfo, now, policy, strict }) {
    try {
      const store = this.stores[scope];
      if (!store) fail('RISK_ACCOUNTING_SCOPE_INVALID');
      const fields = buildTradeAccountFields(accountInfo);
      if (!fields.accountKey || !/^[A-Z]{3}$/.test(accountInfo?.currency || '')) fail('RISK_ACCOUNTING_ACCOUNT_CURRENCY_UNVERIFIED');
      const effectivePolicy = policy !== undefined ? policy : await this.policyProvider();
      const projection = await projectFromLocalLedger({ store, accountKey: fields.accountKey, scope,
        currency: accountInfo.currency, now, policy: effectivePolicy });
      if (!projection.internallyConsistent) {
        return { blocked: true, code: 'RISK_LOCAL_LEDGER_UNRESOLVED', projection, strictCode: strict.code || null };
      }
      return { blocked: false, sourceCoverageVerified: false, operatorAuthorized: true,
        entryMode: ENTRY_MODE_LOCAL_LEDGER, strictCode: strict.code || null, projection };
    } catch (error) {
      return { blocked: true, code: 'RISK_LOCAL_LEDGER_UNAVAILABLE', detailCode: error?.code || 'RISK_LOCAL_LEDGER_READ_FAILED',
        strictCode: strict.code || null };
    }
  }

  async _evaluateStrictEntry({ scope, accountInfo, now = new Date() }) {
    const startedAt = Date.now();
    try {
      if (!this.stores[scope]) fail('RISK_ACCOUNTING_SCOPE_INVALID');
      await this.drain();
      const projection = await this.projectAccount({ scope, accountInfo, now });
      // The local projection cannot attest the broker universe or cutover. An
      // isolated Demo can use independently signed evidence for this revision.
      if (scope === 'paper' && buildTradeAccountFields(accountInfo).accountMode === 'DEMO'
        && this.coveragePublicKey && typeof this.coverageProvider === 'function') {
        const evidence = await this.coverageProvider({ accountKey: projection.accountKey, scope,
          currency: projection.currency, journalRevision: projection.journalRevision });
        const checkedAt = () => new Date(new Date(now).getTime() + Math.max(0, Date.now() - startedAt));
        if (verifyDemoCoverage(evidence, this.coveragePublicKey, projection, checkedAt())) {
          // The evidence reader may have waited while a close was committed.
          await this.drain();
          const latest = await this.projectAccount({ scope, accountInfo, now });
          if (verifyDemoCoverage(evidence, this.coveragePublicKey, latest, checkedAt())) {
            return { blocked: false, sourceCoverageVerified: true,
              projection: { ...latest, sourceCoverageVerified: true, entryAuthorized: true } };
          }
        }
      }
      return { blocked: true, code: projection.unresolved.length ? 'RISK_ACCOUNTING_EVIDENCE_PENDING'
        : 'RISK_ACCOUNTING_COVERAGE_UNVERIFIED', projection };
    } catch (error) {
      return { blocked: true, code: 'RISK_ACCOUNTING_UNAVAILABLE', detailCode: error?.code || 'RISK_ACCOUNTING_READ_FAILED' };
    }
  }
}

let runtime;
function getRuntime() {
  if (!runtime) {
    const db = require('../config/db');
    runtime = new RiskAccountingService({ tradesStore: db.tradesDb, paperTradesStore: db.tradeLogDb,
      claimsStore: db.positionCloseClaimsDb, journalStore: db.riskAccountingJournalDb,
      accountProvider: (scope) => require('./mt5Service').getScopedService(scope).getAccountInfo(),
      // Read the raw persisted policy: model-level fallback must not fabricate
      // the source policy of an accounting event.
      policyProvider: async () => (await require('../models/RiskProfile').getActive())?.strategyDailyStop });
  }
  return runtime;
}
module.exports = { RiskAccountingService,
  captureContext: (args) => getRuntime().captureContext(args), commitPartial: (args) => getRuntime().commitPartial(args),
  replayPartial: (args) => getRuntime().replayPartial(args),
  auditLocalSources: (args) => getRuntime().auditLocalSources(args),
  commitClosed: (args) => getRuntime().commitClosed(args), replayClosed: (args) => getRuntime().replayClosed(args),
  projectAccount: (args) => getRuntime().projectAccount(args),
  drain: () => getRuntime().drain(), evaluateEntry: (args) => getRuntime().evaluateEntry(args),
  getEntryMode: () => getRuntime().getEntryMode() };
