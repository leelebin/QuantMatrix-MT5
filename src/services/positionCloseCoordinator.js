'use strict';

// Dependency-injected state machine: importing this file performs no I/O.
// Embedded-store CAS assumes the application's single database writer. It is
// not a distributed broker lock or permission to deploy/start trading.
const crypto = require('crypto');
const { buildTradeAccountFields } = require('../utils/tradeAccountIdentity');
const { validTicket } = require('../utils/closeOwnershipContract');
const { validateBrokerPositionLifecycle } = require('../utils/brokerSettlementContract');
const { validatePartialCloseReceipt } = require('../utils/partialCloseReceiptContract');

const ACTIVE_SEND = new Set(['SUBMITTING', 'SUBMITTED', 'UNKNOWN']);
const REUSABLE = new Set(['APPLIED', 'NOT_SUBMITTED']);
const positive = (n) => typeof n === 'number' && Number.isFinite(n) && n > 0;
const sameVolume = (a, b) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= Math.max(1e-8, Math.abs(a) * 1e-8);
const clone = (value) => JSON.parse(JSON.stringify(value));
const pending = (code, extra = {}) => ({ success: false, reconciliationPending: true,
  status: 'RECONCILIATION_PENDING', code, ...extra });
const fail = (code) => { throw Object.assign(new Error(code), { code }); };

const IDENTITY_FIELDS = ['_id', 'accountKey', 'mt5PositionId', 'brokerSymbol', 'resolvedBrokerSymbol', 'symbol', 'type',
    'lotSize', 'brokerMagic', 'executionIntentToken', 'mt5Comment', 'actualFilledVolume', 'fillVolumeSource',
    'fillVolumeReceipt', 'scope', 'entryBindingVerified', 'mt5OrderId', 'mt5EntryDealId', 'openedAt',
    'strategy', 'setupTimeframe', 'timeframe', 'plannedRiskAmount'];
function frozenPosition(position) {
  return clone(Object.fromEntries(IDENTITY_FIELDS.filter((key) => position[key] !== undefined).map((key) => [key, position[key]])));
}
function identityQuery(position) {
  return Object.fromEntries(IDENTITY_FIELDS.map((key) => [key,
    position[key] === undefined ? { $exists: false } : position[key]]));
}
function matchesFrozenIdentity(position, claim, applied = false) {
  if (!claim.frozenPosition) return false;
  const current = frozenPosition(position);
  if (applied) current.lotSize = claim.frozenPosition.lotSize;
  return JSON.stringify(current) === JSON.stringify(claim.frozenPosition);
}

function verifyAccount(account, proof) {
  if (account?.isHedging !== true || (account.marginMode ?? account.margin_mode) !== 2
    || buildTradeAccountFields(account).accountKey !== proof.accountKey) fail('PARTIAL_COORDINATOR_ACCOUNT_MISMATCH');
}

class PositionCloseCoordinator {
  constructor({ scope, positionsStore, allPositionStores, claimsStore, broker, accounting, now = () => new Date(), requestId = () => crypto.randomUUID() }) {
    if (!['live', 'paper'].includes(scope)) throw new Error('Invalid close coordinator scope');
    Object.assign(this, { scope, positionsStore, allPositionStores, claimsStore, broker, accounting, now, requestId });
    this.operations = new Map();
  }

  async _serial(id, operation) {
    // Concurrent callers must not interpret another trigger's receipt as their
    // own. Busy callers stop this scan; only the owner consumes the result.
    if (this.operations.has(id)) return pending('PARTIAL_COORDINATOR_BUSY');
    const work = Promise.resolve().then(operation);
    this.operations.set(id, work);
    try { return await work; }
    finally { if (this.operations.get(id) === work) this.operations.delete(id); }
  }

  requestPartial(positionDbId, volume, trigger = {}) {
    return this._serial(positionDbId, () => this._requestPartial(positionDbId, volume, trigger));
  }

  reconcilePosition(positionDbId) {
    return this._serial(positionDbId, async () => {
      try {
        const position = await this.positionsStore.findOne({ _id: positionDbId });
        if (!position?.partialCloseIntent?.claimKey) return pending('PARTIAL_COORDINATOR_INTENT_UNAVAILABLE');
        const claim = await this.claimsStore.findOne({ _id: position.partialCloseIntent.claimKey });
        return await this._reconcile(claim, position);
      } catch (_) { return pending('PARTIAL_COORDINATOR_RECONCILIATION_UNAVAILABLE'); }
    });
  }

  async _requestPartial(positionDbId, volume, trigger) {
    let claim = null;
    let localClaimed = false;
    let submissionMarked = false;
    try {
      const position = await this.positionsStore.findOne({ _id: positionDbId });
      if (!position || !position.accountKey || !validTicket(position.mt5PositionId)) return pending('PARTIAL_COORDINATOR_POSITION_UNVERIFIED');
      if (!this.claimsStore || !Array.isArray(this.allPositionStores) || this.allPositionStores.length < 2) {
        return pending('PARTIAL_COORDINATOR_STORES_UNAVAILABLE');
      }
      if (!this.accounting || !['captureContext', 'commitPartial', 'replayPartial'].every((key) => typeof this.accounting[key] === 'function')) {
        return pending('PARTIAL_COORDINATOR_ACCOUNTING_UNAVAILABLE');
      }
      if (position.partialCloseIntent?.claimKey && !REUSABLE.has(position.partialCloseIntent.state)) {
        return this._reconcile(await this.claimsStore.findOne({ _id: position.partialCloseIntent.claimKey }), position);
      }
      if (position.status !== 'OPEN' || ACTIVE_SEND.has(position.closeSubmissionState)) return pending('PARTIAL_COORDINATOR_CLOSE_ALREADY_PENDING');
      if (!positive(volume) || !positive(position.lotSize) || volume >= position.lotSize) return pending('PARTIAL_COORDINATOR_VOLUME_INVALID');
      const actionKey = trigger.source === 'trailing' && Number.isSafeInteger(trigger.index) && trigger.index >= 0
        ? `trailing:${trigger.index}` : trigger.source === 'trade_management' ? 'trade_management:partial' : null;
      if (!actionKey) return pending('PARTIAL_COORDINATOR_TRIGGER_INVALID');
      if ((position.partialCloseCompletedKeys || []).includes(actionKey)) return pending('PARTIAL_COORDINATOR_TRIGGER_ALREADY_APPLIED');

      // Do not claim a broker position that is represented by multiple local
      // owners/scopes. The shared claim _id additionally serializes writers.
      let owners = 0;
      for (const store of this.allPositionStores) {
        const rows = await store.find({ accountKey: position.accountKey });
        if (!Array.isArray(rows)) return pending('PARTIAL_COORDINATOR_OWNER_QUERY_UNAVAILABLE');
        owners += rows.filter((row) => String(row.mt5PositionId) === String(position.mt5PositionId)).length;
      }
      if (owners !== 1) return pending('PARTIAL_COORDINATOR_AMBIGUOUS_LOCAL_OWNER');
      const claimKey = 'position-close:' + crypto.createHash('sha256')
        .update(JSON.stringify([position.accountKey, String(position.mt5PositionId)])).digest('hex');
      const previous = await this.claimsStore.findOne({ _id: claimKey });
      // Reusable state does not transfer ownership of retained broker proof.
      // Reject a different local owner/scope before replacing any claim fields.
      if (previous && (previous.scope !== this.scope || previous.positionDbId !== positionDbId
        || previous.accountKey !== position.accountKey || previous.positionId !== String(position.mt5PositionId))) {
        return pending('PARTIAL_COORDINATOR_OWNER_CONFLICT');
      }
      if (previous && !previous.riskAccountingOutbox
        && (previous.state === 'APPLIED' || previous.completedReceipts?.length)) {
        return pending('RISK_ACCOUNTING_LEGACY_PARTIAL_REQUIRES_REVIEW');
      }
      if (previous && !REUSABLE.has(previous.state)) {
        return this._reconcile(previous, position);
      }
      claim = { _id: claimKey, version: 'durable_partial_close_intent_v1', requestId: this.requestId(),
        scope: this.scope, positionDbId, accountKey: position.accountKey, positionId: String(position.mt5PositionId),
        actionKey, trigger: clone(trigger), requestedVolume: volume, state: 'PREPARING', createdAt: this.now(),
        frozenPosition: frozenPosition(position), orderId: null, ownership: null, beforeSummary: null, receipt: null,
        verificationEvidence: null, accountingContext: null, appliedAt: null, lastCode: null, observedStatus: null, lastObservedAt: null, brokerRetcode: null };
      if (previous) {
        const { _id, ...fields } = claim;
        if (await this.claimsStore.update({ _id, requestId: previous.requestId, state: previous.state }, { $set: fields }) !== 1) {
          return pending('PARTIAL_COORDINATOR_CLAIM_UNAVAILABLE');
        }
      } else {
        try { await this.claimsStore.insert(claim); }
        catch (_) { return pending('PARTIAL_COORDINATOR_CLAIM_UNAVAILABLE'); }
      }
      const localCount = await this.positionsStore.update({ ...identityQuery(position), status: 'OPEN',
        $or: [{ closeSubmissionState: { $exists: false } }, { closeSubmissionState: 'NOT_SUBMITTED' }],
      }, { $set: { status: 'RECONCILIATION_PENDING', closeSubmissionState: 'PREPARING',
        closeSubmissionActionId: claim.requestId, partialCloseIntent: this._intent(claim),
      } });
      if (localCount !== 1) return await this._releaseUnsent(claim, false, 'PARTIAL_COORDINATOR_LOCAL_CLAIM_UNAVAILABLE');
      localClaimed = true;

      claim.accountingContext = await this.accounting.captureContext({ scope: this.scope, position: claim.frozenPosition });
      if (this.scope === 'paper') this.broker.ensurePaperTradingAccount(await this.broker.getAccountInfo());
      claim.ownership = await this.broker.preparePositionClose(position);
      claim.beforeSummary = await this.broker.getPositionDealSummary(position.mt5PositionId);
      const before = validateBrokerPositionLifecycle(claim.beforeSummary, claim.frozenPosition, { requireEntryAnchor: true });
      if (!before.passed || before.closed || !sameVolume(before.remainingVolume, claim.ownership.volume)) {
        fail(before.reasonCode || 'PARTIAL_COORDINATOR_BEFORE_VOLUME_MISMATCH');
      }
      // Persist the complete frozen evidence before any possible broker send.
      if (await this.claimsStore.update({ _id: claimKey, requestId: claim.requestId, state: 'PREPARING' }, {
        $set: { state: 'SUBMITTING', ownership: clone(claim.ownership), beforeSummary: clone(claim.beforeSummary),
          accountingContext: clone(claim.accountingContext) },
      }) !== 1) fail('PARTIAL_COORDINATOR_PRE_SEND_PERSISTENCE_FAILED');
      submissionMarked = true;
      claim.state = 'SUBMITTING';
      if (await this.positionsStore.update({ ...identityQuery(position), status: 'RECONCILIATION_PENDING',
        closeSubmissionActionId: claim.requestId }, {
        $set: { closeSubmissionState: 'SUBMITTING', partialCloseIntent: this._intent(claim) },
      }) !== 1) return pending('PARTIAL_COORDINATOR_PRE_SEND_PERSISTENCE_FAILED');

      let response;
      try {
        response = await this.broker.partialClosePosition(position.mt5PositionId, volume, { expectedOwnership: claim.ownership });
      } catch (error) {
        if (error.orderSendAttempted === false) return await this._releaseUnsent(claim, true, error.code || 'PARTIAL_COORDINATOR_PRE_SEND_REJECTED');
        claim.state = 'UNKNOWN';
      }
      claim.orderId = validTicket(response?.orderId) ? String(response.orderId) : null;
      claim.state = claim.orderId && (response.brokerAccepted === true || [10008, 10009, 10010].includes(response.retcode))
        ? 'SUBMITTED' : 'UNKNOWN';
      if (await this.claimsStore.update({ _id: claimKey, requestId: claim.requestId, state: 'SUBMITTING' }, {
        $set: { state: claim.state, orderId: claim.orderId, brokerRetcode: response?.retcode ?? null },
      }) !== 1) return pending('PARTIAL_COORDINATOR_SEND_RECEIPT_NOT_PERSISTED');
      await this.positionsStore.update({ _id: positionDbId, closeSubmissionActionId: claim.requestId }, {
        $set: { closeSubmissionState: claim.state, partialCloseIntent: this._intent(claim) },
      });
      return await this._reconcile(claim, await this.positionsStore.findOne({ _id: positionDbId }));
    } catch (error) {
      const code = /^(PARTIAL_COORDINATOR_|CLOSE_OWNERSHIP_|BROKER_|RISK_)[A-Z_]+$/.test(error?.code || '')
        ? error.code : 'PARTIAL_COORDINATOR_OPERATION_UNAVAILABLE';
      if (claim && !submissionMarked) {
        try { return await this._releaseUnsent(claim, localClaimed, code); } catch (_) {}
      }
      return pending(code);
    }
  }

  _intent(claim) {
    return { claimKey: claim._id, requestId: claim.requestId, state: claim.state,
      actionKey: claim.actionKey, requestedVolume: claim.requestedVolume, orderId: claim.orderId };
  }

  _completedReceipt(claim, receipt) {
    return { requestId: claim.requestId, actionKey: claim.actionKey, createdAt: claim.createdAt,
      requestedVolume: claim.requestedVolume, orderId: claim.orderId, trigger: claim.trigger,
      frozenPosition: claim.frozenPosition, ownership: claim.ownership,
      beforeSummary: claim.beforeSummary, verificationEvidence: claim.verificationEvidence,
      accountingContext: claim.accountingContext, receipt };
  }

  async _releaseUnsent(claim, localClaimed, code) {
    if (await this.claimsStore.update({ _id: claim._id, requestId: claim.requestId }, {
      $set: { state: 'NOT_SUBMITTED', lastCode: code },
    }) !== 1) return pending('PARTIAL_COORDINATOR_RELEASE_UNAVAILABLE');
    if (localClaimed) await this.positionsStore.update({ _id: claim.positionDbId, closeSubmissionActionId: claim.requestId }, {
      $set: { status: 'OPEN', closeSubmissionState: 'NOT_SUBMITTED',
        partialCloseIntent: this._intent({ ...claim, state: 'NOT_SUBMITTED' }) },
    });
    return { success: false, status: 'NOT_SUBMITTED', code, orderSendAttempted: false };
  }

  async _reconcile(claim, position) {
    try {
      if (!claim || !position || claim.scope !== this.scope || claim.positionDbId !== position._id
        || claim.accountKey !== position.accountKey || claim.positionId !== String(position.mt5PositionId)
        || position.closeSubmissionActionId !== claim.requestId) return pending('PARTIAL_COORDINATOR_INTENT_IDENTITY_MISMATCH');
      const alreadyApplied = position.lastPartialAppliedRequestId === claim.requestId;
      if (!matchesFrozenIdentity(position, claim, alreadyApplied)) return pending('PARTIAL_COORDINATOR_FROZEN_IDENTITY_CHANGED');
      let owners = 0;
      for (const store of this.allPositionStores) {
        const rows = await store.find({ accountKey: claim.accountKey });
        if (!Array.isArray(rows)) return pending('PARTIAL_COORDINATOR_OWNER_QUERY_UNAVAILABLE');
        owners += rows.filter((row) => String(row.mt5PositionId) === claim.positionId).length;
      }
      if (owners !== 1) return pending('PARTIAL_COORDINATOR_AMBIGUOUS_LOCAL_OWNER');
      if (position.lastPartialAppliedRequestId === claim.requestId && claim.receipt?.passed === true) {
        if (!sameVolume(position.lotSize, claim.receipt.remainingVolume)
          || JSON.stringify(position.lastPartialCloseReceipt) !== JSON.stringify(claim.receipt)) {
          return pending('PARTIAL_COORDINATOR_APPLIED_RECEIPT_MISMATCH');
        }
        claim = await this.accounting.replayPartial({ scope: this.scope, claim });
        const completed = claim.receipt.requestedSatisfied === true;
        if (await this.claimsStore.update({ _id: claim._id, requestId: claim.requestId,
          state: { $in: ['VERIFIED', 'APPLIED', 'PARTIAL_REVIEW'] } }, {
          $set: { state: completed ? 'APPLIED' : 'PARTIAL_REVIEW', appliedAt: claim.appliedAt || this.now() },
          $addToSet: { completedReceipts: this._completedReceipt(claim, claim.receipt) },
        }) !== 1) return pending('PARTIAL_COORDINATOR_COMPLETION_PERSISTENCE_FAILED');
        return { coordinatorVersion: claim.version, requestId: claim.requestId, actionKey: claim.actionKey,
          success: completed, applied: true, idempotent: true, status: completed ? 'CONFIRMED_REMAINDER' : 'PARTIAL_REVIEW',
          reconciliationPending: !completed, receipt: claim.receipt };
      }
      if (!validTicket(claim.orderId) || !claim.ownership || !claim.beforeSummary) {
        return pending('PARTIAL_COORDINATOR_EXACT_ORDER_UNAVAILABLE');
      }
      verifyAccount(await this.broker.getAccountInfo(), claim.ownership);
      const orderFinality = await this.broker.getOrderFinality(claim.orderId, { expectedOwnership: claim.ownership });
      const afterSummary = await this.broker.getPositionDealSummary(claim.positionId);
      const brokerPositions = await this.broker.getPositions({ positionId: claim.positionId });
      verifyAccount(await this.broker.getAccountInfo(), claim.ownership);
      let receipt = validatePartialCloseReceipt({ position: claim.frozenPosition, beforeSummary: claim.beforeSummary,
        afterSummary, brokerPositions, ownership: claim.ownership, orderId: claim.orderId,
        requestedVolume: claim.requestedVolume, orderFinality });
      if (!receipt.passed) {
        await this.claimsStore.update({ _id: claim._id, requestId: claim.requestId }, { $set: { lastCode: receipt.reasonCode,
          observedStatus: receipt.status, lastObservedAt: this.now() } });
        return pending(receipt.reasonCode, { status: receipt.status });
      }
      const verificationEvidence = clone({ orderFinality, afterSummary, brokerPositions });
      // The verified source receipt and its cash-delivery intent commit in the
      // same claim CAS, before local quantity can reopen management.
      claim = await this.accounting.commitPartial({ scope: this.scope, claim, receipt, verificationEvidence });
      claim = await this.accounting.replayPartial({ scope: this.scope, claim });
      // A duplicate cash batch keeps its first committed receipt. Later query
      // metadata must not replace that proof in local or completed state.
      receipt = claim.receipt;
      const complete = receipt.requestedSatisfied === true;
      const appliedState = complete ? 'APPLIED' : 'PARTIAL_REVIEW';
      const patch = { $set: { lotSize: receipt.remainingVolume, status: complete ? 'OPEN' : 'RECONCILIATION_PENDING',
        closeSubmissionState: complete ? 'NOT_SUBMITTED' : 'SUBMITTED',
        partialCloseIntent: this._intent({ ...claim, state: appliedState }),
        lastPartialAppliedRequestId: claim.requestId, lastPartialCloseReceipt: receipt } };
      if (complete) {
        patch.$addToSet = { partialCloseCompletedKeys: claim.actionKey };
        if (claim.trigger.source === 'trailing') patch.$addToSet.partialsExecutedIndices = claim.trigger.index;
      }
      if (await this.positionsStore.update({ ...identityQuery(position), status: 'RECONCILIATION_PENDING',
        closeSubmissionActionId: claim.requestId, lastPartialAppliedRequestId: { $ne: claim.requestId },
      }, patch) !== 1) return pending('PARTIAL_COORDINATOR_APPLY_UNCONFIRMED');
      if (await this.claimsStore.update({ _id: claim._id, requestId: claim.requestId, state: 'VERIFIED' }, {
        $set: { state: appliedState, appliedAt: this.now() },
        $addToSet: { completedReceipts: this._completedReceipt(claim, receipt) },
      }) !== 1) return pending('PARTIAL_COORDINATOR_COMPLETION_PERSISTENCE_FAILED');
      return { coordinatorVersion: claim.version, requestId: claim.requestId, actionKey: claim.actionKey,
        success: complete, applied: true, status: complete ? 'CONFIRMED_REMAINDER' : 'PARTIAL_REVIEW',
        reconciliationPending: !complete, receipt };
    } catch (error) {
      return pending(/^RISK_[A-Z_]+$/.test(error?.code || '') ? error.code : 'PARTIAL_COORDINATOR_RECONCILIATION_UNAVAILABLE');
    }
  }
}

function isAppliedPartialCloseResult(result, position, requestedVolume, expectedActionKey) {
  const receipt = result?.receipt;
  return result?.coordinatorVersion === 'durable_partial_close_intent_v1'
    && typeof result.requestId === 'string' && result.requestId.length > 0
    && typeof expectedActionKey === 'string' && result.actionKey === expectedActionKey
    && result.success === true && result.applied === true && result.status === 'CONFIRMED_REMAINDER'
    && receipt?.contract === 'broker_partial_close_receipt_v1' && receipt.passed === true
    && receipt.requestedSatisfied === true && receipt.status === 'CONFIRMED_REMAINDER'
    && !!position?.accountKey && receipt.accountKey === position.accountKey
    && receipt.positionId === String(position.mt5PositionId)
    && positive(receipt.actualClosedVolume) && positive(receipt.remainingVolume)
    && sameVolume(receipt.beforeRemainingVolume, position.lotSize)
    && sameVolume(receipt.beforeRemainingVolume - receipt.actualClosedVolume, receipt.remainingVolume)
    && sameVolume(receipt.requestedVolume, requestedVolume)
    && sameVolume(receipt.actualClosedVolume, requestedVolume);
}

const coordinators = new WeakMap();
function getPositionCloseCoordinator(scope, broker) {
  if (!coordinators.has(broker)) coordinators.set(broker, new Map());
  const byScope = coordinators.get(broker);
  if (!byScope.has(scope)) {
    const { positionsDb, paperPositionsDb, positionCloseClaimsDb } = require('../config/db');
    byScope.set(scope, new PositionCloseCoordinator({ scope, broker,
      positionsStore: scope === 'paper' ? paperPositionsDb : positionsDb,
      allPositionStores: [positionsDb, paperPositionsDb], claimsStore: positionCloseClaimsDb,
      accounting: require('./riskAccountingService') }));
  }
  return byScope.get(scope);
}

module.exports = { PositionCloseCoordinator, getPositionCloseCoordinator, isAppliedPartialCloseResult };
