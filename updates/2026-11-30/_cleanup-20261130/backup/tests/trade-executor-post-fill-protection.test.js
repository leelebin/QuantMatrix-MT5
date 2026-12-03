jest.mock('../src/services/mt5Service', () => ({
  getAccountInfo: jest.fn(),
  ensureLiveTradingAllowed: jest.fn(),
  getAccountModeName: jest.fn(() => 'REAL'),
  getPrice: jest.fn(),
  preflightOrder: jest.fn(),
  isOrderAllowed: jest.fn(),
  getPreflightMessage: jest.fn(),
  placeOrder: jest.fn(),
  closePosition: jest.fn(),
  getPositions: jest.fn(),
  getOrders: jest.fn(),
}));

jest.mock('../src/services/riskManager', () => ({
  validateTrade: jest.fn(),
  buildExactBrokerRiskReceipt: jest.fn(),
}));

jest.mock('../src/config/db', () => ({
  positionsDb: {
    ensureIndex: jest.fn(),
    insert: jest.fn(),
    findOne: jest.fn(),
    update: jest.fn(),
    remove: jest.fn(),
  },
  tradesDb: {
    insert: jest.fn(),
    update: jest.fn(),
  },
}));

jest.mock('../src/models/ExecutionAudit', () => ({
  create: jest.fn(async (payload) => payload),
}));
jest.mock('../src/models/RiskProfile', () => ({ getActive: jest.fn() }));
jest.mock('../src/models/Strategy', () => ({ findByName: jest.fn() }));
jest.mock('../src/services/websocketService', () => ({ broadcast: jest.fn() }));
jest.mock('../src/services/tradeNotificationService', () => ({
  notifyTradeOpened: jest.fn(),
  notifyTradeClosed: jest.fn(),
}));
jest.mock('../src/services/breakevenService', () => ({
  resolveEffectiveBreakeven: jest.fn(),
  resolveEffectiveExitPlan: jest.fn(),
}));
jest.mock('../src/services/positionMonitor', () => ({ syncNow: jest.fn() }));
jest.mock('../src/services/strategyDailyStopService', () => ({
  recordTradeOutcome: jest.fn(),
  resolveTradingDay: jest.fn(() => ({ tradingDay: '2026-07-30', resetAt: '2026-07-31T16:00:00.000Z' })),
}));
jest.mock('../src/services/auditService', () => ({
  REASON: {
    BROKER_RISK_RECEIPT_UNAVAILABLE: 'BROKER_RISK_RECEIPT_UNAVAILABLE',
  },
  orderFailed: jest.fn(),
  orderOpened: jest.fn(),
  orderClosed: jest.fn(),
  preflightRejected: jest.fn(),
}));

const mt5Service = require('../src/services/mt5Service');
const riskManager = require('../src/services/riskManager');
const { positionsDb, tradesDb } = require('../src/config/db');
const ExecutionAudit = require('../src/models/ExecutionAudit');
const RiskProfile = require('../src/models/RiskProfile');
const Strategy = require('../src/models/Strategy');
const tradeExecutor = require('../src/services/tradeExecutor');

function expectPendingPosition(expected) {
  expect(positionsDb.update).toHaveBeenCalledWith(
    { _id: 'pending-position' },
    { $set: expect.objectContaining(expected) }
  );
}

describe('tradeExecutor post-fill protection', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    positionsDb.ensureIndex.mockResolvedValue(undefined);
    mt5Service.getAccountInfo.mockResolvedValue({
      login: 1,
      server: 'unit-test',
      balance: 10000,
      equity: 10000,
    });
    mt5Service.getPrice.mockResolvedValue({ bid: 100, ask: 101 });
    mt5Service.preflightOrder.mockResolvedValue({ allowed: true, retcode: 0, retcodeName: 'DONE' });
    mt5Service.isOrderAllowed.mockReturnValue(true);
    mt5Service.placeOrder.mockResolvedValue({
      positionId: 42,
      orderId: 41,
      price: 100,
      entryDeal: {
        id: '9001',
        positionId: 42,
        price: 106,
        time: '2026-08-03T18:40:56.000Z',
      },
    });
    mt5Service.closePosition.mockResolvedValue({ retcode: 10009 });
    mt5Service.getPositions.mockResolvedValue([]);
    mt5Service.getOrders.mockResolvedValue([]);
    positionsDb.findOne.mockResolvedValue(null);
    positionsDb.insert.mockResolvedValue({ _id: 'pending-position' });
    tradesDb.insert.mockResolvedValue({ _id: 'pending-trade' });
    riskManager.validateTrade.mockResolvedValue({
      allowed: true,
      lotSize: 0.1,
      brokerNativeRiskRequired: true,
      brokerRiskReceipt: { expectedLossAmount: 5 },
      plannedRiskAmount: 5,
    });
  });

  test('emergency closes when a SELL fill moves beyond its stop', async () => {
    const result = await tradeExecutor.executeTrade({
      symbol: 'US30',
      signal: 'SELL',
      sl: 105,
      tp: 95,
      source: 'symbolCustom',
      strategy: 'US30_PROBABILITY_RANGE_SCALPER_V1',
      symbolCustomName: 'US30_PROBABILITY_RANGE_SCALPER_V1',
      logicName: 'US30_PROBABILITY_RANGE_SCALPER_V1',
      confidence: 0.8,
    });

    expect(mt5Service.closePosition).toHaveBeenCalledWith(42);
    expect(result).toEqual(expect.objectContaining({
      success: false,
      emergencyClose: expect.objectContaining({ attempted: true, succeeded: true }),
    }));
    expectPendingPosition({
      status: 'EXECUTION_RECONCILIATION_PENDING',
      entryPrice: 106,
      plannedRiskAmount: null,
      mt5PositionId: 42,
      mt5EntryDealId: '9001',
      reconciliationCode: 'STALE_PROTECTIVE_LEVELS',
    });
    expect(tradesDb.insert).toHaveBeenCalledWith(expect.objectContaining({
      status: 'EXECUTION_RECONCILIATION_PENDING',
      profitLoss: null,
      exitPrice: null,
    }));
  });

  test('fails closed when the broker fill cannot be reconciled', async () => {
    mt5Service.placeOrder.mockResolvedValue({
      positionId: 42,
      orderId: 41,
      dealId: '0',
      price: 100,
      entryDeal: null,
      entryReconciliationPending: true,
      entryReconciliation: {
        status: 'PENDING',
        code: 'ENTRY_DEAL_UNAVAILABLE',
        attempts: 3,
      },
    });

    const result = await tradeExecutor.executeTrade({
      symbol: 'US30',
      signal: 'BUY',
      sl: 95,
      tp: 105,
      source: 'symbolCustom',
      strategy: 'US30_PROBABILITY_RANGE_SCALPER_V1',
      confidence: 0.8,
    });

    expect(mt5Service.closePosition).toHaveBeenCalledWith(42);
    expect(result).toEqual(expect.objectContaining({
      success: false,
      reconciliationPending: true,
      emergencyClose: expect.objectContaining({ attempted: true, succeeded: true }),
    }));
    expectPendingPosition({
      status: 'EXECUTION_RECONCILIATION_PENDING',
      entryPrice: null,
      plannedRiskAmount: null,
      mt5PositionId: 42,
      mt5EntryDealId: null,
      reconciliationCode: 'ENTRY_DEAL_UNAVAILABLE',
    });
  });

  test('still emergency closes and audits when missing-entry pending persistence rejects', async () => {
    mt5Service.placeOrder.mockResolvedValue({
      positionId: 42,
      orderId: 41,
      dealId: '0',
      price: 100,
      entryDeal: null,
      entryReconciliationPending: true,
      entryReconciliation: {
        status: 'PENDING',
        code: 'ENTRY_DEAL_UNAVAILABLE',
        attempts: 10,
      },
    });
    positionsDb.update.mockRejectedValue(new Error('positions datastore unavailable'));

    const result = await tradeExecutor.executeTrade({
      symbol: 'US30',
      signal: 'BUY',
      sl: 95,
      tp: 105,
      strategy: 'US30_PROBABILITY_RANGE_SCALPER_V1',
      confidence: 0.8,
    });

    expect(result).toEqual(expect.objectContaining({
      success: false,
      reconciliationPending: true,
      pendingTracking: expect.objectContaining({
        persistenceError: 'positions datastore unavailable',
      }),
      emergencyClose: expect.objectContaining({ attempted: true, succeeded: true }),
    }));
    expect(mt5Service.closePosition).toHaveBeenCalledWith(42);
    expect(ExecutionAudit.create).toHaveBeenCalledWith(expect.objectContaining({
      stage: 'entry_reconciliation',
      status: 'PENDING',
      code: 'ENTRY_DEAL_UNAVAILABLE',
    }));
  });

  test('validates protection against entryDeal.price rather than order result.price', async () => {
    mt5Service.placeOrder.mockResolvedValue({
      positionId: 42,
      orderId: 41,
      dealId: '9001',
      price: 100,
      entryDeal: {
        id: '9001',
        positionId: 42,
        price: 106,
        time: '2026-08-03T18:40:56.000Z',
      },
    });

    const result = await tradeExecutor.executeTrade({
      symbol: 'US30',
      signal: 'SELL',
      sl: 105,
      tp: 95,
      source: 'symbolCustom',
      strategy: 'US30_PROBABILITY_RANGE_SCALPER_V1',
      confidence: 0.8,
    });

    expect(mt5Service.closePosition).toHaveBeenCalledWith(42);
    expect(result.success).toBe(false);
    expectPendingPosition({
      status: 'EXECUTION_RECONCILIATION_PENDING',
      entryPrice: 106,
      mt5EntryDealId: '9001',
    });
  });

  test('blocks another order for a symbol with unresolved execution tracking', async () => {
    positionsDb.findOne.mockResolvedValue({
      _id: 'pending-position',
      symbol: 'US30',
      status: 'EXECUTION_RECONCILIATION_PENDING',
      mt5PositionId: 42,
      reconciliationCode: 'ENTRY_DEAL_UNAVAILABLE',
    });

    const result = await tradeExecutor.executeTrade({
      symbol: 'US30',
      signal: 'BUY',
      sl: 95,
      tp: 105,
      strategy: 'US30_PROBABILITY_RANGE_SCALPER_V1',
      confidence: 0.8,
    });

    expect(result).toEqual(expect.objectContaining({
      success: false,
      reconciliationPending: true,
      code: 'SYMBOL_EXECUTION_RECONCILIATION_PENDING',
    }));
    expect(mt5Service.getPrice).not.toHaveBeenCalled();
    expect(riskManager.validateTrade).not.toHaveBeenCalled();
    expect(mt5Service.placeOrder).not.toHaveBeenCalled();
  });

  test('fails closed when true post-fill broker risk exceeds the pre-order authorized budget', async () => {
    mt5Service.getPrice.mockResolvedValue({ bid: 99.8, ask: 100 });
    mt5Service.placeOrder.mockResolvedValue({
      positionId: 42,
      orderId: 41,
      price: 100,
      entryDeal: {
        id: '9001',
        positionId: 42,
        price: 103,
        time: '2026-08-03T18:40:56.000Z',
      },
    });
    riskManager.validateTrade.mockResolvedValue({
      allowed: true,
      lotSize: 0.1,
      brokerNativeRiskRequired: true,
      brokerRiskReceipt: { expectedLossAmount: 5 },
      plannedRiskAmount: 5,
    });
    riskManager.buildExactBrokerRiskReceipt.mockResolvedValue({ expectedLossAmount: 8 });

    const result = await tradeExecutor.executeTrade({
      symbol: 'US30',
      signal: 'BUY',
      sl: 95,
      tp: 108,
      source: 'symbolCustom',
      strategy: 'US30_PROBABILITY_RANGE_SCALPER_V1',
      confidence: 0.8,
    });

    expect(riskManager.buildExactBrokerRiskReceipt).toHaveBeenCalledWith(
      expect.objectContaining({ entryPrice: 103 }),
      0.1,
      mt5Service
    );
    expect(result).toEqual(expect.objectContaining({
      success: false,
      reconciliationPending: true,
      postFillProtectionReceipt: expect.objectContaining({
        passed: false,
        reasonCode: 'POST_FILL_RISK_DRIFT',
        plannedRiskAmount: 5,
        actualRiskAmount: 8,
      }),
    }));
    expect(mt5Service.closePosition).toHaveBeenCalledWith(42);
    expectPendingPosition({
      entryPrice: 103,
      status: 'EXECUTION_RECONCILIATION_PENDING',
    });
  });

  test('persists pending tracking and emergency closes when post-fill broker risk evidence throws', async () => {
    mt5Service.getPrice.mockResolvedValue({ bid: 99.8, ask: 100 });
    mt5Service.placeOrder.mockResolvedValue({
      positionId: 42,
      orderId: 41,
      entryDeal: {
        id: '9001',
        positionId: 42,
        price: 100.1,
        time: '2026-08-03T18:40:56.000Z',
      },
    });
    riskManager.buildExactBrokerRiskReceipt.mockRejectedValue(new Error('order_calc_profit unavailable'));

    const result = await tradeExecutor.executeTrade({
      symbol: 'US30',
      signal: 'BUY',
      sl: 95,
      tp: 110,
      source: 'symbolCustom',
      strategy: 'US30_PROBABILITY_RANGE_SCALPER_V1',
      confidence: 0.8,
    });

    expect(result).toEqual(expect.objectContaining({
      success: false,
      reconciliationPending: true,
      emergencyClose: expect.objectContaining({ attempted: true, succeeded: true }),
    }));
    expectPendingPosition({
      entryPrice: 100.1,
      status: 'EXECUTION_RECONCILIATION_PENDING',
      reconciliationCode: 'BROKER_RISK_RECEIPT_UNAVAILABLE',
    });
    expect(mt5Service.closePosition).toHaveBeenCalledWith(42);
  });

  test('always fails closed on invalid true-fill geometry even without broker-native sizing', async () => {
    riskManager.validateTrade.mockResolvedValue({
      allowed: true,
      lotSize: 0.1,
      brokerNativeRiskRequired: false,
      plannedRiskAmount: 5,
    });

    const result = await tradeExecutor.executeTrade({
      symbol: 'US30',
      signal: 'SELL',
      sl: 105,
      tp: 95,
      source: 'symbolCustom',
      strategy: 'US30_PROBABILITY_RANGE_SCALPER_V1',
      confidence: 0.8,
    });

    expect(result).toEqual(expect.objectContaining({
      success: false,
      reconciliationPending: true,
    }));
    expect(riskManager.buildExactBrokerRiskReceipt).not.toHaveBeenCalled();
    expectPendingPosition({
      entryPrice: 106,
      reconciliationCode: 'STALE_PROTECTIVE_LEVELS',
      status: 'EXECUTION_RECONCILIATION_PENDING',
    });
    expect(mt5Service.closePosition).toHaveBeenCalledWith(42);
  });

  test('still emergency closes and audits when invalid-post-fill pending persistence rejects', async () => {
    positionsDb.update.mockRejectedValue(new Error('pending insert rejected'));

    const result = await tradeExecutor.executeTrade({
      symbol: 'US30',
      signal: 'SELL',
      sl: 105,
      tp: 95,
      source: 'symbolCustom',
      strategy: 'US30_PROBABILITY_RANGE_SCALPER_V1',
      confidence: 0.8,
    });

    expect(result).toEqual(expect.objectContaining({
      success: false,
      reconciliationPending: true,
      pendingTracking: expect.objectContaining({
        persistenceError: 'pending insert rejected',
      }),
      emergencyClose: expect.objectContaining({ attempted: true, succeeded: true }),
    }));
    expect(mt5Service.closePosition).toHaveBeenCalledWith(42);
    expect(ExecutionAudit.create).toHaveBeenCalledWith(expect.objectContaining({
      stage: 'post_fill_protection',
      code: 'STALE_PROTECTIVE_LEVELS',
    }));
  });

  test.each([
    ['RiskProfile.getActive', () => {
      RiskProfile.getActive.mockRejectedValueOnce(new Error('risk profile read failed'));
    }],
    ['Strategy.findByName', () => {
      RiskProfile.getActive.mockResolvedValueOnce({ _id: 'risk-profile-1' });
      Strategy.findByName.mockRejectedValueOnce(new Error('strategy read failed'));
    }],
  ])('fails closed when %s throws after a confirmed safe fill', async (_, arrangeFailure) => {
    mt5Service.getPrice.mockResolvedValue({ bid: 99.8, ask: 100 });
    mt5Service.placeOrder.mockResolvedValue({
      positionId: 42,
      orderId: 41,
      dealId: '9001',
      entryDeal: {
        id: '9001',
        positionId: 42,
        price: 100.1,
        time: '2026-08-03T18:40:56.000Z',
      },
    });
    riskManager.buildExactBrokerRiskReceipt.mockResolvedValue({ expectedLossAmount: 5.1 });
    arrangeFailure();

    const result = await tradeExecutor.executeTrade({
      symbol: 'US30',
      signal: 'BUY',
      sl: 95,
      tp: 110,
      source: 'symbolCustom',
      strategy: 'US30_PROBABILITY_RANGE_SCALPER_V1',
      confidence: 0.8,
    });

    expect(result).toEqual(expect.objectContaining({
      success: false,
      reconciliationPending: true,
      code: 'POST_FILL_PROCESSING_FAILED',
      emergencyClose: expect.objectContaining({ attempted: true, succeeded: true }),
    }));
    expect(mt5Service.closePosition).toHaveBeenCalledWith(42);
    expectPendingPosition({
      status: 'EXECUTION_RECONCILIATION_PENDING',
      entryPrice: 100.1,
      mt5PositionId: 42,
    });
    expect(ExecutionAudit.create).toHaveBeenCalledWith(expect.objectContaining({
      stage: 'post_fill_persistence',
      code: 'POST_FILL_PROCESSING_FAILED',
    }));
  });

  test('fails closed on the observed 37-point fill geometry drift even when cash risk falls', async () => {
    mt5Service.getPrice.mockResolvedValue({ bid: 53058, ask: 53060 });
    mt5Service.placeOrder.mockResolvedValue({
      positionId: 42,
      orderId: 41,
      price: 53058,
      entryDeal: {
        id: '9001',
        positionId: 42,
        price: 53095,
        time: '2026-08-03T18:40:56.000Z',
      },
    });
    riskManager.validateTrade.mockResolvedValue({
      allowed: true,
      lotSize: 0.1,
      brokerNativeRiskRequired: true,
      brokerRiskReceipt: { expectedLossAmount: 62.155 },
      plannedRiskAmount: 62.155,
    });
    riskManager.buildExactBrokerRiskReceipt.mockResolvedValue({ expectedLossAmount: 25.155 });

    const result = await tradeExecutor.executeTrade({
      symbol: 'US30',
      signal: 'SELL',
      sl: 53120.155,
      tp: 52989.306,
      source: 'symbolCustom',
      strategy: 'US30_PROBABILITY_RANGE_SCALPER_V1',
      confidence: 0.8,
    });

    expect(result.postFillProtectionReceipt).toEqual(expect.objectContaining({
      passed: false,
      plannedEntryPrice: 53058,
      executedEntryPrice: 53095,
      plannedRiskAmount: 62.155,
      actualRiskAmount: 25.155,
    }));
    expect(result.postFillProtectionReceipt.stopDistanceDeviationPct).toBeGreaterThan(0.5);
    expect(result.postFillProtectionReceipt.rewardRiskDeviationPct).toBeGreaterThan(0.5);
    expect(mt5Service.closePosition).toHaveBeenCalledWith(42);
  });
});
