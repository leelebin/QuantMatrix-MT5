'use strict';

const crypto = require('crypto');
const { validateBrokerPositionLifecycle } = require('./brokerSettlementContract');
const { buildTradeAccountFields } = require('./tradeAccountIdentity');
const { validTicket } = require('./closeOwnershipContract');

const PARTIAL_CLOSE_RECEIPT_CONTRACT = 'broker_partial_close_receipt_v1';
const ORDER_FINALITY_CONTRACT = 'mt5_exact_close_order_finality_v1';
const TERMINAL_STATES = { 2: 'CANCELED', 4: 'FILLED', 5: 'REJECTED', 6: 'EXPIRED' };
const number = (value) => typeof value === 'number' && Number.isFinite(value);
const positive = (value) => number(value) && value > 0;
const normalizeTicket = (value) => validTicket(value) ? String(value) : null;
const stable = (value) => Array.isArray(value) ? value.map(stable)
  : value && typeof value === 'object'
    ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])])) : value;
const digest = (value) => crypto.createHash('sha256').update(JSON.stringify(stable(value))).digest('hex');

function result(passed, status, reasonCode, evidence = {}) {
  return { contract: PARTIAL_CLOSE_RECEIPT_CONTRACT, passed, status, reasonCode,
    readOnly: true, authorizesTrading: false, authorizesRetry: false, authorizesRecovery: false, ...evidence };
}
const pending = (reasonCode) => result(false, 'RECONCILIATION_PENDING', reasonCode);

function ownershipMatches(position, ownership) {
  if (!position || !ownership || ownership.version !== 'mt5_close_ownership_v1') return false;
  const account = ownership.account;
  const symbol = position.brokerSymbol || position.resolvedBrokerSymbol || position.symbol;
  const side = position.type || position.side;
  const magic = position.brokerMagic ?? null;
  const comment = position.executionIntentToken || position.mt5Comment || null;
  return !!(account && typeof account.login === 'string' && validTicket(account.login)
    && typeof account.server === 'string' && account.server.trim() && [0, 1, 2].includes(account.tradeMode)
    && ownership.accountKey && position.accountKey === ownership.accountKey
    && buildTradeAccountFields(account).accountKey === ownership.accountKey
    && typeof ownership.positionId === 'string' && normalizeTicket(ownership.positionId)
    && ownership.positionId === normalizeTicket(position.mt5PositionId || position.positionId)
    && typeof symbol === 'string' && symbol.trim() && ownership.symbol === symbol
    && ['BUY', 'SELL'].includes(side) && ownership.type === side && positive(ownership.volume)
    && (magic === null || (Number.isSafeInteger(magic) && ownership.magic === magic))
    && (comment === null || ownership.comment === comment));
}

function finalityMatches(finality, orderId, ownership, requestedVolume, tolerance) {
  if (!finality || finality.version !== ORDER_FINALITY_CONTRACT || finality.orderId !== orderId
    || finality.positionId !== ownership.positionId || finality.symbol !== ownership.symbol
    || finality.accountKey !== ownership.accountKey || finality.accountVerified !== true
    || finality.hedgingVerified !== true || finality.activeQueryComplete !== true
    || finality.historyQueryComplete !== true || finality.terminal !== true || finality.reasonCode !== null
    || !Array.isArray(finality.activeBefore) || finality.activeBefore.length !== 0
    || !Array.isArray(finality.activeAfter) || finality.activeAfter.length !== 0
    || !Array.isArray(finality.history) || finality.history.length !== 1) return false;
  const order = finality.history[0];
  return !!(order && order.orderId === orderId && order.positionId === ownership.positionId
    && order.symbol === ownership.symbol && order.type === (ownership.type === 'BUY' ? 'SELL' : 'BUY')
    && Number.isInteger(order.state) && TERMINAL_STATES[order.state]
    && order.stateName === TERMINAL_STATES[order.state]
    && positive(order.volumeInitial) && Math.abs(order.volumeInitial - requestedVolume) <= tolerance
    && number(order.volumeCurrent) && order.volumeCurrent >= 0
    && order.volumeCurrent <= order.volumeInitial + tolerance
    && (order.stateName !== 'FILLED' || order.volumeCurrent <= tolerance));
}

/** Pure, offline evidence classification only. No I/O, sends, retries or automatic
 *  management recovery. A production caller must separately bind these snapshots
 *  to its durable pre-send intent and account-bracketed inventory observations. */
function validatePartialCloseReceipt(input = {}) {
  try {
    const { position, beforeSummary, afterSummary, brokerPositions, ownership,
      requestedVolume, orderFinality } = input;
    const orderId = normalizeTicket(input.orderId);
    if (!orderId) return pending('PARTIAL_CLOSE_ORDER_ID_REQUIRED');
    if (!ownershipMatches(position, ownership)) return pending('PARTIAL_CLOSE_OWNERSHIP_MISMATCH');
    if (!positive(requestedVolume)) return pending('PARTIAL_CLOSE_REQUEST_VOLUME_INVALID');

    const before = validateBrokerPositionLifecycle(beforeSummary, position, { requireEntryAnchor: true });
    if (!before.passed) return pending(before.reasonCode);
    const tolerance = Math.max(1e-8, before.entryVolume * 1e-8);
    if (before.closed || !positive(before.remainingVolume)
      || Math.abs(before.remainingVolume - ownership.volume) > tolerance) {
      return pending('PARTIAL_CLOSE_BEFORE_VOLUME_UNVERIFIED');
    }
    if (requestedVolume >= before.remainingVolume - tolerance) return pending('PARTIAL_CLOSE_REQUEST_NOT_PARTIAL');
    if (!finalityMatches(orderFinality, orderId, ownership, requestedVolume, tolerance)) {
      return pending('PARTIAL_CLOSE_ORDER_FINALITY_UNVERIFIED');
    }
    if (before.summary.deals.some((deal) => deal.orderId === orderId)) {
      return pending('PARTIAL_CLOSE_ORDER_PRESENT_BEFORE_REQUEST');
    }

    // Explicitly passing even undefined inventory makes missing evidence fail closed.
    const after = validateBrokerPositionLifecycle(afterSummary, position, { requireEntryAnchor: true, brokerPositions });
    if (!after.passed) return pending(after.reasonCode);
    const beforeIds = new Set(before.summary.deals.map((deal) => deal.id));
    const afterById = new Map(after.summary.deals.map((deal) => [deal.id, deal]));
    for (const deal of before.summary.deals) {
      if (!afterById.has(deal.id)) return pending('PARTIAL_CLOSE_HISTORY_TRUNCATED');
      if (digest(deal) !== digest(afterById.get(deal.id))) return pending('PARTIAL_CLOSE_PRIOR_DEAL_CHANGED');
    }
    if (digest(before.summary.entryDeals) !== digest(after.summary.entryDeals)) {
      return pending('PARTIAL_CLOSE_ENTRY_SET_CHANGED');
    }
    const newDeals = after.summary.deals.filter((deal) => !beforeIds.has(deal.id));
    const evidence = { accountKey: ownership.accountKey, positionId: ownership.positionId, orderId,
      requestedVolume, beforeRemainingVolume: before.remainingVolume, remainingVolume: after.remainingVolume,
      beforeDealsSha256: before.dealsSha256, afterDealsSha256: after.dealsSha256,
      entryDealsSha256: digest(before.summary.entryDeals), newDealsSha256: digest(newDeals),
      ownershipSha256: digest(ownership), orderFinalitySha256: digest(orderFinality) };

    // A flat lifecycle may include an external stop racing the partial request.
    // Hand it to full settlement without attributing all its exits to this intent.
    if (after.closed) return result(false, 'CLOSED_SETTLEMENT_PENDING', 'PARTIAL_CLOSE_LIFECYCLE_CLOSED', evidence);
    const inventory = brokerPositions[0];
    if ((ownership.magic != null && inventory.magic !== ownership.magic)
      || (ownership.comment != null && inventory.comment !== ownership.comment)) {
      return pending('PARTIAL_CLOSE_REMAINDER_OWNERSHIP_MISMATCH');
    }
    if (newDeals.some((deal) => deal.entryName !== 'OUT' || deal.orderId !== orderId)) {
      return pending('PARTIAL_CLOSE_FOREIGN_NEW_DEAL');
    }
    const actualClosedVolume = newDeals.reduce((sum, deal) => sum + deal.volume, 0);
    if (!number(actualClosedVolume) || actualClosedVolume > requestedVolume + tolerance
      || Math.abs(before.remainingVolume - after.remainingVolume - actualClosedVolume) > tolerance) {
      return pending('PARTIAL_CLOSE_INCREMENT_VOLUME_MISMATCH');
    }
    const historicalOrder = orderFinality.history[0];
    const orderExecutedVolume = historicalOrder.volumeInitial - historicalOrder.volumeCurrent;
    if (Math.abs(actualClosedVolume - orderExecutedVolume) > tolerance) {
      return pending('PARTIAL_CLOSE_ORDER_DEAL_VOLUME_MISMATCH');
    }
    if (actualClosedVolume <= tolerance) {
      return result(false, 'TERMINAL_NO_FILL', 'PARTIAL_CLOSE_TERMINAL_NO_FILL', {
        ...evidence, actualClosedVolume: 0, requestedSatisfied: false });
    }
    const realizedCashDelta = newDeals.reduce((sum, deal) => sum + deal.profit + deal.commission + deal.swap + deal.fee, 0);
    if (!number(realizedCashDelta)) return pending('PARTIAL_CLOSE_CASH_DELTA_INVALID');
    const receipt = { ...evidence, actualClosedVolume,
      requestedSatisfied: Math.abs(actualClosedVolume - requestedVolume) <= tolerance,
      realizedCashDelta, incrementalExitDealIds: newDeals.map((deal) => deal.id) };
    return result(true, 'CONFIRMED_REMAINDER', null, { ...receipt, receiptSha256: digest(receipt) });
  } catch (_) {
    return pending('PARTIAL_CLOSE_RECEIPT_INVALID');
  }
}

module.exports = { PARTIAL_CLOSE_RECEIPT_CONTRACT, validatePartialCloseReceipt };
