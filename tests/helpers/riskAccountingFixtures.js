const { buildRiskAccountingBatch } = require('../../src/services/riskAccountingJournal');
const policy = { enabled: true, consecutiveLossesToStop: 2, countBreakEvenAsLoss: false, countSmallLossAsLoss: false,
  smallLossThresholdR: -0.3, breakevenEpsilonR: 0.05, useRealizedPnLOnly: true, stopUntil: 'end_of_day',
  resetTimezone: 'Asia/Kuala_Lumpur', resetHour: 0, resetMinute: 0 };
const fixtureClock = (d) => ({ utcMs: Date.parse(d.time), precision: 'millisecond', contractSha256: 'a'.repeat(64) });
function input(id = 1, net = -5, hour = 1, accountKey = 'fixture-account-A') {
  const positionId = String(7000 + id);
  const entryId = String(9000 + id * 10);
  const entry = { id: entryId, orderId: String(8000 + id * 10), positionId, symbol: 'US30.test', entryName: 'IN',
    typeName: 'BUY', volume: 0.5, price: 100, profit: 0, commission: 0, swap: 0, fee: 0, time: '2026-09-21T00:00:00.000Z' };
  return { scope: 'live', currency: 'USD', policy: { ...policy }, resolveDealClock: fixtureClock,
    position: { accountKey, mt5PositionId: positionId, brokerSymbol: 'US30.test', symbol: 'US30', type: 'BUY',
      strategy: 'FIXTURE', setupTimeframe: '5m', actualFilledVolume: 0.5, fillVolumeSource: 'EXACT_POSITION_ENTRY_DEALS',
      mt5EntryDealId: entryId, mt5OrderId: entry.orderId, plannedRiskAmount: 5 },
    dealSummary: { queryReceipt: { version: 'mt5_position_deals_account_bound_v1', accountKey, positionId,
      accountVerified: true, hedgingVerified: true }, deals: [entry, { ...entry, id: String(9001 + id * 10),
      orderId: String(8001 + id * 10), entryName: 'OUT', typeName: 'SELL', profit: net,
      time: `2026-09-21T${String(hour).padStart(2, '0')}:00:00.000Z` }] } };
}
const batch = (...args) => buildRiskAccountingBatch(input(...args));
const query = (accountKey = 'fixture-account-A') => ({ accountKey, scope: 'live', currency: 'USD', utcDay: '2026-09-21' });
module.exports = { input, batch, query, policy, fixtureClock };
