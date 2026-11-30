const ACCOUNT_KEY = 'acct_test_settlement';

function brokerDeal(overrides = {}) {
  return {
    id: '9001', orderId: '8001', positionId: '7001', symbol: 'US30',
    entryName: 'IN', typeName: 'BUY', volume: 0.1, price: 100,
    profit: 0, commission: -0.2, swap: 0, fee: 0,
    time: '2026-09-01T10:00:00.000Z',
    ...overrides,
  };
}

function brokerSummary(overrides = {}) {
  const entry = brokerDeal();
  const exit = brokerDeal({
    id: '9002', orderId: '8002', entryName: 'OUT', typeName: 'SELL',
    price: 90, profit: -1, commission: -0.2,
    time: '2026-09-01T10:05:00.000Z', reasonName: 'SL',
  });
  return {
    deals: [entry, exit], entryDeals: [entry], exitDeals: [exit], lastExitDeal: exit,
    positionId: '7001', entryPrice: 100, exitPrice: 90,
    entryTime: entry.time, exitTime: exit.time, exitReason: 'SL',
    entryVolume: 0.1, exitVolume: 0.1, realizedProfit: -1.4,
    commission: -0.4, swap: 0, fee: 0,
    queryReceipt: {
      version: 'mt5_position_deals_account_bound_v1', positionId: '7001',
      accountKey: ACCOUNT_KEY, accountVerified: true, hedgingVerified: true,
    },
    ...overrides,
  };
}

function brokerPosition(overrides = {}) {
  return {
    symbol: 'US30', brokerSymbol: 'US30', type: 'BUY',
    mt5PositionId: '7001', accountKey: ACCOUNT_KEY,
    entryPrice: 100, lotSize: 0.1, ...overrides,
  };
}

// Explicit synthetic receipts for integration tests; never completes runtime evidence.
function completeBrokerSummary({ positionId, symbol, side, volume, entryTime, exitId, ...summary }) {
  const entry = brokerDeal({
    id: '8901', orderId: '8801', positionId, symbol, typeName: side,
    price: summary.entryPrice, volume, time: entryTime, commission: 0,
  });
  const exit = brokerDeal({
    id: exitId, orderId: '8802', positionId, symbol,
    entryName: 'OUT', typeName: side === 'BUY' ? 'SELL' : 'BUY',
    price: summary.exitPrice, volume, time: summary.exitTime, reasonName: summary.exitReason,
    profit: summary.realizedProfit - summary.commission - summary.swap - summary.fee,
    commission: summary.commission, swap: summary.swap, fee: summary.fee,
  });
  return brokerSummary({
    ...summary, positionId, deals: [entry, exit], entryDeals: [entry], exitDeals: [exit],
    lastExitDeal: exit, queryReceipt: {
      version: 'mt5_position_deals_account_bound_v1', positionId,
      accountKey: ACCOUNT_KEY, accountVerified: true, hedgingVerified: true,
    },
  });
}

module.exports = { ACCOUNT_KEY, brokerDeal, brokerSummary, brokerPosition, completeBrokerSummary };
