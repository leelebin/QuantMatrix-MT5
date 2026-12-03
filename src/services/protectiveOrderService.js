const INVALID_PROTECTIVE_LEVELS = 'INVALID_PROTECTIVE_LEVELS';
const STALE_PROTECTIVE_LEVELS = 'STALE_PROTECTIVE_LEVELS';
const POST_FILL_PROTECTION_FAILED = 'POST_FILL_PROTECTION_FAILED';

function toFiniteNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function validateProtectiveGeometry({ side, entryPrice, sl, tp } = {}) {
  const normalizedSide = String(side || '').trim().toUpperCase();
  const entry = toFiniteNumber(entryPrice);
  const stopLoss = toFiniteNumber(sl);
  const takeProfit = toFiniteNumber(tp);

  if (
    (normalizedSide !== 'BUY' && normalizedSide !== 'SELL')
    || !(entry > 0)
    || !(stopLoss > 0)
    || !(takeProfit > 0)
  ) {
    return {
      valid: false,
      reasonCode: INVALID_PROTECTIVE_LEVELS,
      reason: 'Side, entry price, stop loss, and take profit must be finite positive values',
      side: normalizedSide,
      entryPrice: entry,
      sl: stopLoss,
      tp: takeProfit,
    };
  }

  const valid = normalizedSide === 'BUY'
    ? stopLoss < entry && entry < takeProfit
    : takeProfit < entry && entry < stopLoss;

  if (!valid) {
    const expected = normalizedSide === 'BUY' ? 'SL < entry < TP' : 'TP < entry < SL';
    return {
      valid: false,
      reasonCode: STALE_PROTECTIVE_LEVELS,
      reason: `${normalizedSide} protective levels are stale or on the wrong side; expected ${expected}`,
      expected,
      side: normalizedSide,
      entryPrice: entry,
      sl: stopLoss,
      tp: takeProfit,
    };
  }

  return {
    valid: true,
    reasonCode: null,
    reason: null,
    side: normalizedSide,
    entryPrice: entry,
    sl: stopLoss,
    tp: takeProfit,
    stopDistance: Math.abs(entry - stopLoss),
    targetDistance: Math.abs(takeProfit - entry),
  };
}

const { buildTradeAccountFields } = require('../utils/tradeAccountIdentity');

function resolveFilledPositionId(orderResult = {}) {
  return orderResult.positionId
    || orderResult.position?.id
    || orderResult.entryDeal?.positionId
    || null;
}

async function emergencyCloseFilledOrder({ brokerService, orderResult, reasonCode, details = null } = {}) {
  const positionId = resolveFilledPositionId(orderResult);
  const receipt = {
    attempted: false,
    succeeded: false,
    positionId,
    reasonCode: reasonCode || POST_FILL_PROTECTION_FAILED,
    details,
    closeResult: null,
    error: null,
  };

  if (!positionId || !brokerService || typeof brokerService.closePosition !== 'function') {
    receipt.error = 'Filled position could not be identified or broker closePosition is unavailable';
    return receipt;
  }

  try {
    let expectedOwnership;
    const authorization = orderResult.entryAuthorization;
    if (authorization) {
      const rows = await brokerService.getPositions({ positionId });
      if (!Array.isArray(rows) || rows.length !== 1) throw new Error('Emergency close position could not be verified');
      expectedOwnership = await brokerService.preparePositionClose({
        status: 'OPEN', accountKey: buildTradeAccountFields(authorization.account).accountKey,
        mt5PositionId: positionId, brokerSymbol: authorization.request.symbol,
        type: authorization.request.type === 0 ? 'BUY' : 'SELL', lotSize: rows[0].volume,
        brokerMagic: 202400, mt5Comment: authorization.request.comment,
      });
    }
    receipt.attempted = true;
    receipt.closeResult = expectedOwnership
      ? await brokerService.closePosition(positionId, { expectedOwnership })
      : await brokerService.closePosition(positionId);
    receipt.succeeded = true;
  } catch (error) {
    receipt.error = error?.message || String(error);
  }
  return receipt;
}


async function containConfirmedProtectionBreach({ store, localId, brokerService, orderResult, reasonCode }) {
  if (!orderResult.entryAuthorization || !localId || ![
    'ENTRY_POSITION_PROTECTION_MISMATCH', 'ENTRY_PROTECTION_INVALID', 'ENTRY_RISK_BUDGET_EXCEEDED',
  ].includes(reasonCode)) return null;
  const query = { _id: localId, entryContainmentState: { $exists: false } };
  const count = await store.update(query, { $set: { entryContainmentState: 'SUBMITTING' } });
  if (count !== 1) return null;
  const receipt = await emergencyCloseFilledOrder({ brokerService, orderResult, reasonCode });
  await store.update({ _id: localId, entryContainmentState: 'SUBMITTING' },
    { $set: { entryContainmentState: 'RECONCILE', entryContainmentReceipt: receipt } });
  return receipt;
}

module.exports = {
  INVALID_PROTECTIVE_LEVELS,
  STALE_PROTECTIVE_LEVELS,
  POST_FILL_PROTECTION_FAILED,
  emergencyCloseFilledOrder,
  containConfirmedProtectionBreach,
  resolveFilledPositionId,
  validateProtectiveGeometry,
};
