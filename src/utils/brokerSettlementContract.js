const crypto = require('crypto');

const BROKER_SETTLEMENT_CONTRACT = 'broker_exact_position_settlement_v1';
const BROKER_QUERY_CONTRACT = 'mt5_position_deals_account_bound_v1';
const CASH_FIELDS = ['profit', 'commission', 'swap', 'fee'];

function failure(reasonCode) {
  return { passed: false, contract: BROKER_SETTLEMENT_CONTRACT, reasonCode };
}

function ticket(value) {
  if (typeof value === 'number' && (!Number.isSafeInteger(value) || value <= 0)) return null;
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  const text = String(value);
  return /^[1-9]\d*$/.test(text) ? text : null;
}

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])]));
  }
  return value;
}

function finiteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function summarizeBrokerDealRows(input, options = {}) {
  if (!Array.isArray(input) || input.length === 0) return failure('BROKER_EXIT_DEAL_UNAVAILABLE');
  const byId = new Map();
  let duplicateCount = 0;
  for (const source of input) {
    if (!source || typeof source !== 'object' || Array.isArray(source)) return failure('BROKER_DEAL_INVALID_SHAPE');
    const id = ticket(source.id);
    const orderId = ticket(source.orderId);
    const positionId = ticket(source.positionId);
    if (!id || !orderId || !positionId) return failure('BROKER_DEAL_IDENTITY_INVALID');
    const symbol = typeof source.symbol === 'string' ? source.symbol.trim() : '';
    const entryName = String(source.entryName || '').toUpperCase();
    const typeName = String(source.typeName || '').toUpperCase();
    if (!symbol || !['BUY', 'SELL'].includes(typeName)) return failure('BROKER_DEAL_IDENTITY_INVALID');
    if (entryName === 'INOUT') return failure('BROKER_SETTLEMENT_REVERSAL_UNSUPPORTED');
    if (entryName === 'OUT_BY') return failure('BROKER_SETTLEMENT_CLOSE_BY_UNSUPPORTED');
    if (!['IN', 'OUT', 'OUT_BY'].includes(entryName)) return failure('BROKER_DEAL_ENTRY_INVALID');
    if (source.entry != null && ({ IN: 0, OUT: 1, OUT_BY: 3 })[entryName] !== source.entry) return failure('BROKER_DEAL_ENTRY_INVALID');
    if (source.type != null && ({ BUY: 0, SELL: 1 })[typeName] !== source.type) return failure('BROKER_DEAL_SIDE_INVALID');
    if (!CASH_FIELDS.every((field) => finiteNumber(source[field]))) return failure('BROKER_DEAL_CASH_INVALID');
    if (!finiteNumber(source.volume) || source.volume <= 0 || !finiteNumber(source.price) || source.price <= 0) {
      return failure('BROKER_DEAL_PRICE_VOLUME_INVALID');
    }
    if (typeof source.time !== 'string' || !Number.isFinite(Date.parse(source.time))) return failure('BROKER_DEAL_TIME_INVALID');
    if (source.timeMsc != null && (!Number.isSafeInteger(source.timeMsc) || source.timeMsc <= 0)) return failure('BROKER_DEAL_TIME_INVALID');
    const deal = { ...source, id, orderId, positionId, symbol, entryName, typeName };
    const signature = JSON.stringify(stable(deal));
    if (byId.has(id)) {
      if (byId.get(id).signature !== signature) return failure('BROKER_DEAL_DUPLICATE_CONFLICT');
      duplicateCount += 1;
    } else byId.set(id, { deal, signature });
  }
  const deals = [...byId.values()].map((row) => row.deal).sort((a, b) => (
    Date.parse(a.time) - Date.parse(b.time)
    || (a.timeMsc || 0) - (b.timeMsc || 0)
    || (BigInt(a.id) < BigInt(b.id) ? -1 : BigInt(a.id) > BigInt(b.id) ? 1 : 0)
  ));
  const positionId = deals[0].positionId;
  const symbol = deals[0].symbol;
  if (deals.some((deal) => deal.positionId !== positionId || deal.symbol !== symbol)) return failure('BROKER_DEAL_IDENTITY_MISMATCH');
  if (options.positionId != null && ticket(options.positionId) !== positionId) return failure('BROKER_DEAL_POSITION_MISMATCH');
  if (options.symbol != null && options.symbol !== symbol) return failure('BROKER_DEAL_SYMBOL_MISMATCH');
  const entryDeals = deals.filter((deal) => deal.entryName === 'IN');
  const exitDeals = deals.filter((deal) => deal.entryName !== 'IN');
  if (!entryDeals.length) return failure('BROKER_ENTRY_DEAL_UNAVAILABLE');
  const side = entryDeals[0].typeName;
  if ((options.side && options.side !== side)
    || entryDeals.some((deal) => deal.typeName !== side)
    || exitDeals.some((deal) => deal.typeName === side)) return failure('BROKER_DEAL_SIDE_MISMATCH');
  const entryVolume = entryDeals.reduce((sum, deal) => sum + deal.volume, 0);
  const exitVolume = exitDeals.reduce((sum, deal) => sum + deal.volume, 0);
  const tolerance = Math.max(1e-8, entryVolume * 1e-8);
  let outstandingVolume = 0;
  for (const deal of deals) {
    outstandingVolume += deal.entryName === 'IN' ? deal.volume : -deal.volume;
    if (outstandingVolume < -tolerance) return failure('BROKER_SETTLEMENT_VOLUME_EXCESS');
  }
  if (![entryVolume, exitVolume, outstandingVolume].every(Number.isFinite)) return failure('BROKER_DEAL_PRICE_VOLUME_INVALID');
  const closed = exitDeals.length > 0 && Math.abs(entryVolume - exitVolume) <= tolerance;
  if (options.requireClosed && !closed) return failure(exitDeals.length ? 'BROKER_SETTLEMENT_VOLUME_INCOMPLETE' : 'BROKER_EXIT_DEAL_UNAVAILABLE');
  const sum = (field) => deals.reduce((total, deal) => total + deal[field], 0);
  const weighted = (rows, volume) => volume > 0 ? rows.reduce((total, deal) => total + deal.price * deal.volume, 0) / volume : null;
  const grossProfitLoss = sum('profit');
  const commission = sum('commission');
  const swap = sum('swap');
  const fee = sum('fee');
  const realizedProfit = grossProfitLoss + commission + swap + fee;
  const entryPrice = weighted(entryDeals, entryVolume);
  const exitPrice = weighted(exitDeals, exitVolume);
  if (![grossProfitLoss, commission, swap, fee, realizedProfit, entryPrice].every(Number.isFinite)
    || (exitDeals.length && !Number.isFinite(exitPrice))) return failure('BROKER_DEAL_CASH_INVALID');
  const lastExitDeal = exitDeals.at(-1) || null;
  const summary = {
    deals, entryDeals, exitDeals, lastExitDeal, positionId, symbol,
    entryPrice, exitPrice, entryVolume, exitVolume,
    entryTime: entryDeals[0].time, entryTimeDomain: entryDeals[0].timeDomain || null,
    exitTime: lastExitDeal?.time || null, exitTimeDomain: lastExitDeal?.timeDomain || null,
    exitReason: lastExitDeal?.reasonName || null,
    realizedProfit, grossProfitLoss, commission, swap, fee,
  };
  return {
    passed: true, contract: BROKER_SETTLEMENT_CONTRACT, reasonCode: null,
    positionId, symbol, side, entryVolume, exitVolume, remainingVolume: closed ? 0 : Math.max(0, outstandingVolume), closed,
    duplicateCount, uniqueDealCount: deals.length, lastExitDealId: lastExitDeal?.id || null,
    dealsSha256: crypto.createHash('sha256').update(JSON.stringify(stable(deals))).digest('hex'),
    summary,
  };
}

function validateBrokerPositionLifecycle(dealSummary, position = null, options = {}) {
  if (options.requireEntryAnchor && !position) return failure('BROKER_ENTRY_VOLUME_ANCHOR_UNAVAILABLE');
  if (!dealSummary || !Array.isArray(dealSummary.deals) || dealSummary.deals.length === 0) {
    return failure('BROKER_EXIT_DEAL_UNAVAILABLE');
  }
  const expectedPositionId = position?.mt5PositionId || position?.positionId || null;
  const expectedSymbol = position?.brokerSymbol || position?.resolvedBrokerSymbol || position?.symbol || null;
  if (position && (!ticket(expectedPositionId) || !expectedSymbol)) return failure('BROKER_SETTLEMENT_EXPECTED_IDENTITY_MISSING');
  if (position) {
    const query = dealSummary?.queryReceipt;
    if (!position.accountKey || !query || query.version !== BROKER_QUERY_CONTRACT || query.accountVerified !== true
      || !query.accountKey) return failure('BROKER_SETTLEMENT_ACCOUNT_UNVERIFIED');
    if (query.accountKey !== position.accountKey) return failure('BROKER_SETTLEMENT_ACCOUNT_MISMATCH');
    if (query.hedgingVerified !== true) return failure('BROKER_SETTLEMENT_HEDGING_UNVERIFIED');
    if (ticket(query.positionId) !== ticket(expectedPositionId)) return failure('BROKER_DEAL_POSITION_MISMATCH');
  }
  const result = summarizeBrokerDealRows(dealSummary?.deals, {
    positionId: expectedPositionId,
    symbol: expectedSymbol,
    side: position?.type || position?.side || null,
    requireClosed: options.requireClosed === true,
  });
  if (result.passed && position) {
    if (position.mt5OrderId && !result.summary.entryDeals.some((d) => d.orderId === ticket(position.mt5OrderId))) {
      return failure('BROKER_SETTLEMENT_ENTRY_ORDER_MISMATCH');
    }
    if (position.mt5EntryDealId && !result.summary.entryDeals.some((d) => d.id === ticket(position.mt5EntryDealId))) {
      return failure('BROKER_SETTLEMENT_ENTRY_DEAL_MISMATCH');
    }
    // Never substitute mutable remaining lots, requested lots or provisional fills
    // for an independently confirmed entry quantity.
    const anchors = [];
    if (position.fillVolumeSource === 'EXACT_POSITION_ENTRY_DEALS') {
      anchors.push({ source: 'EXACT_POSITION_ENTRY_DEALS', volume: position.actualFilledVolume });
    }
    // Paper entries record the filled volume from the broker's own entry deals
    // of the bound order (direct receipt or order-deal recovery) and label it
    // EXACT_ENTRY_DEALS. Accept it only for a verified paper binding with a
    // concrete entry deal id; the order/deal identity checks above already tie
    // it to this lifecycle and the volume check below still compares it.
    if (position.fillVolumeSource === 'EXACT_ENTRY_DEALS' && position.scope === 'paper'
      && position.entryBindingVerified === true && ticket(position.mt5EntryDealId)) {
      anchors.push({ source: 'PAPER_EXACT_ENTRY_DEALS', volume: position.actualFilledVolume });
    }
    const receipt = position.fillVolumeReceipt;
    const exactReceipt = receipt?.matched === true
      && receipt.source === 'EXACT_POSITION_ENTRY_DEALS_VS_OPEN_POSITION';
    if (exactReceipt) anchors.push({ source: receipt.source, volume: receipt.actualFilledVolume });
    if (anchors.some((anchor) => !finiteNumber(anchor.volume) || anchor.volume <= 0)) {
      return failure('BROKER_ENTRY_VOLUME_ANCHOR_INVALID');
    }
    if (anchors.some((anchor) => Math.abs(anchor.volume - result.entryVolume) > Math.max(1e-8, anchor.volume * 1e-8))) {
      return failure('BROKER_SETTLEMENT_ENTRY_VOLUME_MISMATCH');
    }
    let entryDealIds = [];
    if (exactReceipt) {
      if (!Array.isArray(receipt.entryDealIds) || receipt.entryDealIds.length === 0) {
        return failure('BROKER_ENTRY_DEAL_SET_UNAVAILABLE');
      }
      entryDealIds = receipt.entryDealIds.map(ticket);
      const actualIds = new Set(result.summary.entryDeals.map((deal) => deal.id));
      if (entryDealIds.some((id) => !id) || new Set(entryDealIds).size !== entryDealIds.length
        || actualIds.size !== entryDealIds.length || entryDealIds.some((id) => !actualIds.has(id))) {
        return failure('BROKER_SETTLEMENT_ENTRY_DEAL_SET_MISMATCH');
      }
    }
    result.entryVolumeEvidence = { status: anchors.length ? 'CONFIRMED_LOCAL_ENTRY_RECEIPT' : 'BROKER_QUERY_ONLY',
      volume: anchors[0]?.volume ?? null, sources: anchors.map((anchor) => anchor.source), entryDealIds };
    if (options.requireEntryAnchor && !anchors.length) return failure('BROKER_ENTRY_VOLUME_ANCHOR_UNAVAILABLE');
    if (Object.prototype.hasOwnProperty.call(options, 'brokerPositions')) {
      const inventory = options.brokerPositions;
      if (!Array.isArray(inventory) || inventory.length !== (result.closed ? 0 : 1)) {
        return failure('BROKER_LIFECYCLE_INVENTORY_UNVERIFIED');
      }
      if (!result.closed) {
        const current = inventory[0];
        if (ticket(current?.id) !== result.positionId || current.symbol !== result.symbol
          || current.type !== result.side || !finiteNumber(current.volume) || current.volume <= 0
          || Math.abs(current.volume - result.remainingVolume) > Math.max(1e-8, result.entryVolume * 1e-8)) {
          return failure('BROKER_LIFECYCLE_REMAINING_VOLUME_MISMATCH');
        }
      }
    }
    result.accountKey = position.accountKey;
    result.accountVerified = true;
    result.summary.queryReceipt = { ...dealSummary.queryReceipt };
  }
  return result;
}

function validateBrokerSettlement(dealSummary, position = null) {
  return validateBrokerPositionLifecycle(dealSummary, position, { requireClosed: true });
}

module.exports = { BROKER_SETTLEMENT_CONTRACT, BROKER_QUERY_CONTRACT, summarizeBrokerDealRows,
  validateBrokerSettlement, validateBrokerPositionLifecycle };
