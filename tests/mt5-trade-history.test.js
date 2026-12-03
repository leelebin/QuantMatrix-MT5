jest.mock('../src/config/db', () => ({
  tradesDb: {
    findOne: jest.fn(),
    update: jest.fn(),
  },
}));

jest.mock('../src/services/mt5Service', () => ({
  getPositionDealSummary: jest.fn(),
  getDealsByOrder: jest.fn(),
  isConnected: jest.fn(),
  connect: jest.fn(),
  disconnect: jest.fn(),
}));

const { tradesDb } = require('../src/config/db');
const mt5Service = require('../src/services/mt5Service');
const tradeHistoryService = require('../src/services/tradeHistoryService');
const { buildClosedTradeSnapshot } = require('../src/utils/mt5Reconciliation');

describe('trade history reconciliation', () => {
  test('recognizes provenance-only updates and preserves exact broker aliases', () => {
    const { brokerSummary, brokerPosition } = require('./helpers/brokerSettlementFixtures');
    const summary = brokerSummary();
    summary.deals.forEach((d) => { d.symbol = 'US30.a'; });
    const original = brokerPosition({ symbol: 'US30', brokerSymbol: 'US30.a' });
    const record = tradeHistoryService._buildBrokerTradeRecord(summary, summary.deals, original);
    expect(record).toMatchObject({ brokerSymbol: 'US30.a', brokerEvidenceVerified: true, pnlSource: 'BROKER_EXACT_DEALS' });
    expect(tradeHistoryService._hasMeaningfulChanges({}, { pnlSource: 'BROKER_EXACT_DEALS',
      brokerEvidenceVerified: true, settlementReceipt: { passed: true } })).toBe(true);
  });
  beforeEach(() => {
    jest.clearAllMocks();
    tradesDb.findOne.mockResolvedValue({ _id: 'trade-1' });
    tradesDb.update.mockResolvedValue(1);
  });

  test('uses pipValue fallback so JPY pairs are approximated in account currency', () => {
    const snapshot = buildClosedTradeSnapshot({
      symbol: 'USDJPY',
      type: 'BUY',
      lotSize: 0.04,
      entryPrice: 159.196,
    }, null, {
      exitPrice: 158.927,
      reason: 'SL_HIT',
      closedAt: new Date('2026-04-10T15:30:02.000Z'),
    });

    expect(snapshot.profitLoss).toBeCloseTo(-7.21, 2);
    expect(snapshot.profitPips).toBeCloseTo(-26.9, 1);
    expect(snapshot.exitReason).toBe('SL_HIT');
  });

  test('history reconciliation cannot bypass finite-cash/account/closure checks or rewrite the old ledger', async () => {
    const { brokerSummary, brokerPosition } = require('./helpers/brokerSettlementFixtures');
    for (const mutate of [
      (s) => { s.deals[1].commission = null; },
      (s) => { s.deals[1].volume = 0.05; },
      (s) => { delete s.queryReceipt; },
    ]) {
      const summary = brokerSummary(); mutate(summary);
      mt5Service.getPositionDealSummary.mockResolvedValue(summary);
      const result = await tradeHistoryService.reconcileTrade(brokerPosition({ _id: 'old-ledger', status: 'CLOSED' }));
      expect(result).toMatchObject({ updated: false, reconciliationStatus: 'needs-review' });
      expect(tradesDb.update).not.toHaveBeenCalled();
    }
  });

  test('reconciles a closed trade from broker history when only mt5OrderId is present', async () => {
    const { ACCOUNT_KEY, brokerDeal, brokerSummary } = require('./helpers/brokerSettlementFixtures');
    const entry = brokerDeal({ id: '37379719', orderId: '38189876', positionId: '38189876', symbol: 'USDJPY',
      typeName: 'BUY', volume: 0.04, price: 159.196, commission: 0, comment: 'QM|TrendFollowing|BUY|0.50',
      time: '2026-04-10T03:08:38.000Z' });
    const exit = brokerDeal({ id: '37596008', orderId: '38189877', positionId: '38189876', symbol: 'USDJPY',
      typeName: 'SELL', entryName: 'OUT', volume: 0.04, price: 158.927, commission: 0, profit: -6.77,
      reasonName: 'SL', time: '2026-04-10T15:30:02.000Z' });
    mt5Service.getPositionDealSummary.mockResolvedValue({
      deals: [{ id: '37379719' }, { id: '37596008' }],
      positionId: '38189876',
      entryDeals: [{ id: '37379719', comment: 'QM|TrendFollowing|BUY|0.50' }],
      exitDeals: [{ id: '37596008' }],
      lastExitDeal: { id: '37596008' },
      entryPrice: 159.196,
      exitPrice: 158.927,
      entryTime: '2026-04-10T03:08:38.000Z',
      exitTime: '2026-04-10T15:30:02.000Z',
      realizedProfit: -6.77,
      commission: 0,
      swap: 0,
      fee: 0,
      exitReason: 'SL',
      deals: [entry, exit], entryDeals: [entry], exitDeals: [exit], lastExitDeal: exit,
      queryReceipt: { ...brokerSummary().queryReceipt, positionId: '38189876' },
    });

    const result = await tradeHistoryService.reconcileTrade({
      _id: 'trade-1',
      accountKey: ACCOUNT_KEY,
      symbol: 'USDJPY',
      type: 'BUY',
      lotSize: 0.04,
      entryPrice: 159.196,
      exitPrice: 159.024,
      profitLoss: -688,
      mt5OrderId: '38189876',
      openedAt: '2026-04-10T00:08:38.266Z',
      closedAt: '2026-04-10T12:30:10.333Z',
      exitReason: 'SL_HIT',
      status: 'CLOSED',
    });

    expect(mt5Service.getPositionDealSummary).toHaveBeenCalledWith(
      '38189876',
      expect.any(Date),
      expect.any(Date)
    );
    expect(tradesDb.update).toHaveBeenCalledWith(
      { _id: 'trade-1', riskAccountingOutbox: { $exists: false } },
      {
        $set: expect.objectContaining({
          entryPrice: 159.196,
          exitPrice: 158.927,
          profitLoss: -6.77,
          mt5PositionId: '38189876',
          mt5EntryDealId: '37379719',
          mt5CloseDealId: '37596008',
          mt5Comment: 'QM|TrendFollowing|BUY|0.50',
          comment: expect.stringContaining('Strategy=TrendFollowing'),
          openedAt: new Date('2026-04-10T03:08:38.000Z'),
          // Keep the existing canonical application close time; broker exitTime
          // is a separately interpreted broker wall-clock label.
          closedAt: new Date('2026-04-10T12:30:10.333Z'),
        }),
      }
    );
    expect(result.updated).toBe(true);
  });
});
