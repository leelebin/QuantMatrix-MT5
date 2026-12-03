const mockPaperMt5Service = {
  isConnected: jest.fn(),
  getAccountInfo: jest.fn(),
  getAccountModeName: jest.fn(),
  ensurePaperTradingAccount: jest.fn(),
  getPrice: jest.fn(),
  preflightOrder: jest.fn(),
  isOrderAllowed: jest.fn(),
  getPreflightMessage: jest.fn(),
  placeOrder: jest.fn(),
};

jest.mock('../src/services/mt5Service', () => ({
  getScopedService: jest.fn(() => mockPaperMt5Service),
}));

jest.mock('../src/config/db', () => ({
  paperPositionsDb: {
    insert: jest.fn(),
    update: jest.fn(),
    find: jest.fn(),
    findOne: jest.fn(),
    remove: jest.fn(),
    count: jest.fn(),
  },
  tradeLogDb: {
    insert: jest.fn(),
    update: jest.fn(),
    find: jest.fn(),
  },
}));

jest.mock('../src/models/ExecutionAudit', () => ({
  create: jest.fn(),
}));

jest.mock('../src/models/RiskProfile', () => ({
  getActive: jest.fn(),
}));

jest.mock('../src/models/Strategy', () => ({
  findByName: jest.fn(),
  initDefaults: jest.fn(),
}), { virtual: true });

jest.mock('../src/services/riskManager', () => ({
  validateTrade: jest.fn(),
  recordLoss: jest.fn(),
}));

jest.mock('../src/services/websocketService', () => ({
  broadcast: jest.fn(),
}));

jest.mock('../src/services/notificationService', () => ({
  notifySystem: jest.fn(),
  notifyTradeOpened: jest.fn(),
  notifyTradeClosed: jest.fn(),
}));

jest.mock('../src/services/tradeNotificationService', () => ({
  notifyTradeOpened: jest.fn(),
}));

jest.mock('../src/services/strategyEngine', () => ({
  getStrategiesInfo: jest.fn(() => []),
  analyzeAll: jest.fn(),
}), { virtual: true });

jest.mock('../src/services/breakevenService', () => ({
  resolveEffectiveBreakeven: jest.fn(() => ({ enabled: true, triggerAtrMultiple: 1 })),
  resolveEffectiveExitPlan: jest.fn(() => ({ breakeven: { enabled: true }, trailing: { enabled: false }, partials: [] })),
}));

jest.mock('../src/services/economicCalendarService', () => ({
  ensureCalendar: jest.fn(),
  isInBlackout: jest.fn(),
}));

jest.mock('../src/services/trailingStopService', () => ({
  createPositionManagementHooks: jest.fn(),
  processPositions: jest.fn(),
}));

jest.mock('../src/services/auditService', () => ({
  REASON: {},
  preflightRejected: jest.fn(),
  orderOpened: jest.fn(),
  orderFailed: jest.fn(),
  orderClosed: jest.fn(),
  positionManaged: jest.fn(),
}));

jest.mock('../src/services/strategyDailyStopService', () => ({
  recordTradeOutcome: jest.fn(),
  getActiveConfig: jest.fn(),
  resolveTradingDay: jest.fn(),
  getTodayStoppedStrategies: jest.fn(),
  getBlockedEntriesToday: jest.fn(),
}));

jest.mock('../src/services/strategyInstanceService', () => ({
  getStrategyInstance: jest.fn(),
}), { virtual: true });

jest.mock('../src/services/assignmentRuntimeService', () => ({
  buildSignalScanBucketStatus: jest.fn(() => []),
  CadenceScheduler: jest.fn(),
  buildAssignmentStats: jest.fn(() => ({ activeAssignments: 0, activeSymbols: 0 })),
  getPositionCadenceProfile: jest.fn(() => ({ lightCadenceMs: 15000, heavyCadenceMs: 60000 })),
  getScanReason: jest.fn(() => 'cadence'),
  listActiveAssignments: jest.fn(() => []),
  resolveCategoryContext: jest.fn(() => ({ category: 'forex', rawCategory: 'forex_major', categoryFallback: false })),
  toIsoOrNull: jest.fn((value) => (value ? new Date(value).toISOString() : null)),
}), { virtual: true });

const { paperPositionsDb, tradeLogDb } = require('../src/config/db');
const RiskProfile = require('../src/models/RiskProfile');
const Strategy = require('../src/models/Strategy');
const riskManager = require('../src/services/riskManager');
const tradeNotificationService = require('../src/services/tradeNotificationService');
const websocketService = require('../src/services/websocketService');
const paperTradingService = require('../src/services/paperTradingService');
const TradeLog = require('../src/models/TradeLog');

describe('paperTradingService playbook metadata persistence', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(paperTradingService, 'syncMonitorNow').mockResolvedValue();

    paperPositionsDb.insert.mockImplementation(async fields => ({ _id: 'paper-pos-1', ...fields }));
    paperPositionsDb.findOne.mockResolvedValue(null);
    paperPositionsDb.find.mockResolvedValue([]);
    paperPositionsDb.update.mockResolvedValue(1);
    tradeLogDb.insert.mockResolvedValue({ _id: 'paper-trade-1' });
    tradeLogDb.find.mockResolvedValue([]);
    tradeLogDb.update.mockResolvedValue(1);

    mockPaperMt5Service.isConnected.mockReturnValue(true);
    mockPaperMt5Service.getAccountInfo.mockResolvedValue({
      login: '222222',
      balance: 10000,
      equity: 10000,
      isDemo: true,
      tradeModeName: 'DEMO',
    });
    mockPaperMt5Service.ensurePaperTradingAccount.mockImplementation(() => {});
    mockPaperMt5Service.getPrice.mockResolvedValue({ ask: 2289.9, bid: 2289.6 });
    mockPaperMt5Service.preflightOrder.mockResolvedValue({
      allowed: true,
      retcode: 10009,
      retcodeName: 'DONE',
      comment: 'Done',
    });
    mockPaperMt5Service.isOrderAllowed.mockImplementation((preflight = {}) => preflight.allowed === true);
    mockPaperMt5Service.getPreflightMessage.mockReturnValue('Rejected');
    mockPaperMt5Service.placeOrder.mockResolvedValue({
      positionId: '7001',
      orderId: '5001',
      dealId: '9001',
      price: 2289.92,
      retcode: 10009,
      entryDeal: {
        id: '9001',
        volume: 0.2,
        price: 2289.92,
        time: '2026-05-10T01:02:03.000Z',
        comment: 'PT|Breakout|BUY|0.91',
        commission: -1.25,
        swap: 0,
        fee: -0.35,
      },
    });

    riskManager.validateTrade.mockResolvedValue({
      allowed: true,
      reason: 'All risk checks passed',
      lotSize: 0.2,
      plannedRiskAmount: 100,
    });
    RiskProfile.getActive.mockResolvedValue({ _id: 'profile-paper', tradeManagement: null });
    Strategy.findByName.mockResolvedValue({ name: 'Breakout', tradeManagement: null });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('submitSymbolCustomSignal is a public wrapper for SymbolCustom paper signals', async () => {
    const executeSpy = jest.spyOn(paperTradingService, '_executePaperTrade').mockResolvedValue({ success: true });

    await paperTradingService.submitSymbolCustomSignal({
      symbol: 'GBPJPY',
      signal: 'BUY',
      symbolCustomId: 'sc-1',
      symbolCustomName: 'GBPJPY_SYMBOL_CUSTOM',
      logicName: 'MOCK_SYMBOL_CUSTOM',
    });

    expect(executeSpy).toHaveBeenCalledWith(expect.objectContaining({
      scope: 'paper',
      source: 'symbolCustom',
      setupType: 'symbol_custom',
      strategy: 'GBPJPY_SYMBOL_CUSTOM',
      strategyType: 'SymbolCustom',
      symbolCustomId: 'sc-1',
      symbolCustomName: 'GBPJPY_SYMBOL_CUSTOM',
      logicName: 'MOCK_SYMBOL_CUSTOM',
    }));
  });

  test('paper position and trade log records store setup and symbol playbook metadata', async () => {
    const signal = {
      symbol: 'XAUUSD',
      signal: 'BUY',
      setupType: 'event_breakout',
      playbook: {
        role: 'growth_engine',
        category: 'metals',
        allowedSetups: ['event_breakout', 'trend_pullback'],
        preferredEntryStyle: 'pullback_after_breakout',
        riskWeight: 1,
        beStyle: 'medium_loose',
        liveBias: 'allowed_observe',
      },
      confidence: 0.91,
      rawConfidence: 0.91,
      sl: 2280.5,
      tp: 2298.5,
      reason: 'Breakout confirmed',
      indicatorsSnapshot: { atr: 3.2 },
      strategy: 'Breakout',
    };

    await paperTradingService._executePaperTrade(signal);

    const expectedMetadata = {
      setupType: 'event_breakout',
      playbookRole: 'growth_engine',
      preferredEntryStyle: 'pullback_after_breakout',
      beStyle: 'medium_loose',
      riskWeight: 1,
      liveBias: 'allowed_observe',
      symbolPlaybookSnapshot: signal.playbook,
    };

    expect(mockPaperMt5Service.placeOrder).toHaveBeenCalledWith(
      'XAUUSD',
      'BUY',
      0.2,
      2280.5,
      2298.5,
      expect.any(String),
      expect.objectContaining({ preflight: expect.objectContaining({ allowed: true }) })
    );
    expect(paperPositionsDb.update).toHaveBeenCalledWith(expect.objectContaining({ _id: 'paper-pos-1' }),
      expect.objectContaining({ $set: expect.objectContaining(expectedMetadata) }));
    expect(tradeLogDb.insert).toHaveBeenCalledWith(expect.objectContaining(expectedMetadata));
    expect(websocketService.broadcast).toHaveBeenCalledWith(
      'positions',
      'paper_position_update',
      expect.objectContaining({
        action: 'opened',
        position: expect.objectContaining({ _id: 'paper-pos-1' }),
      })
    );
  });

  test('paper trade open without playbook metadata does not throw and stores null-compatible fields', async () => {
    await expect(paperTradingService._executePaperTrade({
      symbol: 'EURUSD',
      signal: 'BUY',
      confidence: 0.88,
      sl: 1.095,
      tp: 1.11,
      reason: 'Trend breakout',
      indicatorsSnapshot: { atr: 0.0021 },
      strategy: 'TrendFollowing',
    })).resolves.toMatchObject({ status: 'FILLED', success: true });

    const expectedMetadata = {
      setupType: null,
      playbookRole: null,
      preferredEntryStyle: null,
      beStyle: null,
      riskWeight: null,
      liveBias: null,
      symbolPlaybookSnapshot: null,
    };

    expect(paperPositionsDb.update).toHaveBeenCalledWith(expect.objectContaining({ _id: 'paper-pos-1' }),
      expect.objectContaining({ $set: expect.objectContaining(expectedMetadata) }));
    expect(tradeLogDb.insert).toHaveBeenCalledWith(expect.objectContaining(expectedMetadata));
  });

  test('paper open notification is queued before monitor sync failures are reported', async () => {
    paperTradingService.syncMonitorNow.mockRejectedValue(new Error('MT5 positions lagged after open'));

    await expect(paperTradingService._executePaperTrade({
      symbol: 'EURUSD',
      signal: 'BUY',
      confidence: 0.88,
      sl: 1.095,
      tp: 1.11,
      reason: 'Trend breakout',
      indicatorsSnapshot: { atr: 0.0021 },
      strategy: 'TrendFollowing',
    })).resolves.toMatchObject({ status: 'FILLED', success: true });

    expect(paperPositionsDb.insert).toHaveBeenCalled();
    expect(tradeNotificationService.notifyTradeOpened).toHaveBeenCalledWith(expect.objectContaining({
      scope: 'paper',
      _id: 'paper-pos-1',
    }));
    expect(tradeNotificationService.notifyTradeOpened.mock.calls[0][1]).toBeUndefined();
  });

  test('legacy trade log records without playbook metadata remain readable', async () => {
    const legacyTrade = {
      _id: 'legacy-paper-trade',
      symbol: 'EURUSD',
      type: 'BUY',
      status: 'CLOSED',
      openedAt: new Date('2026-05-09T00:00:00.000Z'),
    };
    const limit = jest.fn().mockResolvedValue([legacyTrade]);
    const sort = jest.fn(() => ({ limit }));
    tradeLogDb.find.mockReturnValue({ sort });

    await expect(TradeLog.findAll({}, 10)).resolves.toEqual([legacyTrade]);
    expect(tradeLogDb.find).toHaveBeenCalledWith({});
    expect(sort).toHaveBeenCalledWith({ openedAt: -1 });
    expect(limit).toHaveBeenCalledWith(10);
  });

  function setupPaperEntryRecovery({ retcode, volume }) {
    const Datastore = require('nedb-promises');
    const positions = Datastore.create({ inMemoryOnly: true });
    const ledger = Datastore.create({ inMemoryOnly: true });
    for (const method of ['findOne', 'find', 'update', 'insert', 'remove']) {
      paperPositionsDb[method].mockImplementation((...args) => positions[method](...args));
    }
    for (const method of ['findOne', 'find', 'insert', 'update']) {
      tradeLogDb[method] ||= jest.fn();
      tradeLogDb[method].mockImplementation((...args) => ledger[method](...args));
    }
    const account = { login: 222222, server: 'Demo Fixture', tradeMode: 0, tradeModeName: 'DEMO',
      marginMode: 2, isHedging: true, bridgeSessionId: 'a'.repeat(32), currency: 'USD', balance: 10000, equity: 10000 };
    mockPaperMt5Service.getAccountInfo.mockResolvedValue(account);
    mockPaperMt5Service.preflightOrder.mockImplementation(async (symbol, type, requested, sl, tp, comment) => ({
      allowed: true, entryAuthorization: { request: { symbol, type: 0, volume: requested, price: 2289.9, sl, tp, comment },
        maxLoss: 100, expectedLossAmount: 80 },
    }));
    let deal;
    mockPaperMt5Service.placeOrder.mockImplementation(async (symbol, _type, _volume, _sl, _tp, comment) => {
      deal = { id: '9001', orderId: '5001', positionId: '7001', symbol, entry: 0, entryName: 'IN', type: 0,
        typeName: 'BUY', volume, price: 2289.92, profit: 0, swap: 0, commission: -1, fee: 0,
        time: '2026-11-10T01:00:00.000Z', magic: 202400, comment };
      if (retcode === null) throw Object.assign(new Error('response lost'), { code: 'MT5_COMMAND_TIMEOUT' });
      return { positionId: deal.positionId, orderId: deal.orderId, dealId: deal.id, entryDeal: deal, retcode };
    });
    mockPaperMt5Service.getOrders = jest.fn(async () => []);
    mockPaperMt5Service.getDeals = jest.fn(async () => [deal]);
    mockPaperMt5Service.getDealsByOrder = jest.fn(async () => [deal]);
    mockPaperMt5Service.getEntryOrderFinality = jest.fn(async () => ({ orderId: '5001', active: false, terminal: true,
      state: volume === 0.2 ? 4 : 2, remainingVolume: Math.max(0, 0.2 - volume) }));
    mockPaperMt5Service.verifyEntryProtection = jest.fn(async () => ({ passed: true, expectedLossAmount: 15 }));
    const signal = { symbol: 'XAUUSD', signal: 'BUY', confidence: 0.91, sl: 2280.5, tp: 2298.5,
      entryCandleTime: '2026-11-10T00:55:00.000Z', strategy: 'TrendFollowing' };
    const restart = () => new paperTradingService.constructor();
    return { positions, ledger, account, signal, restart };
  }

  test('recovers a lost send receipt from the exact original token after restart, without sending again', async () => {
    const { positions, ledger, account, signal, restart } = setupPaperEntryRecovery({ retcode: null, volume: 0.2 });
    expect(await paperTradingService.submitSymbolCustomSignal(signal)).toMatchObject({ status: 'PENDING', orderSendAttempted: true });
    const resumed = restart();
    expect(await resumed.submitSymbolCustomSignal(signal)).toMatchObject({ status: 'PENDING', orderSendAttempted: false });
    const pending = await positions.findOne({});
    expect(pending).toMatchObject({ paperEntryState: 'PENDING', mt5OrderId: null });
    const opened = await resumed._recoverPaperEntryIntent(pending, account, new Date('2026-11-10T01:01:00.000Z'));
    expect(opened).toMatchObject({ status: 'OPEN', mt5PositionId: '7001', mt5OrderId: '5001', lotSize: 0.2 });
    expect(await ledger.count({})).toBe(1);
    expect(await resumed.submitSymbolCustomSignal(signal)).toMatchObject({ code: 'PAPER_SIGNAL_ALREADY_EXECUTED' });
    expect(mockPaperMt5Service.placeOrder).toHaveBeenCalledTimes(1);
  });

  test('a history-only cancellation releases a pending entry after exact zero-fill proof', async () => {
    const { positions, ledger, account, signal, restart } = setupPaperEntryRecovery({ retcode: null, volume: 0 });
    expect(await paperTradingService.submitSymbolCustomSignal(signal)).toMatchObject({ status: 'PENDING' });
    mockPaperMt5Service.getDeals.mockResolvedValue([]);
    mockPaperMt5Service.getDealsByOrder.mockResolvedValue([]);
    mockPaperMt5Service.findHistoricalPaperEntryOrder = jest.fn(async () => '5001');
    mockPaperMt5Service.getEntryOrderFinality.mockResolvedValue({
      orderId: '5001', active: false, terminal: true, state: 2, remainingVolume: 0.2,
    });
    const resumed = restart();
    const pending = await positions.findOne({});
    const now = new Date('2026-11-10T01:01:00.000Z');
    await resumed._recoverPaperEntryIntent(pending, account, now);
    expect(mockPaperMt5Service.findHistoricalPaperEntryOrder).toHaveBeenCalledWith(
      pending.entryAuthorization, account, expect.any(Date), expect.any(Date),
    );
    expect(await positions.count({})).toBe(0);
    expect(await ledger.count({})).toBe(0);
    expect(mockPaperMt5Service.placeOrder).toHaveBeenCalledTimes(1);
  });

  test('keeps a partial entry pending until terminal and activates only confirmed volume', async () => {
    const { positions, ledger, account, signal, restart } = setupPaperEntryRecovery({ retcode: 10010, volume: 0.06 });
    const submitted = await paperTradingService.submitSymbolCustomSignal(signal);
    expect(submitted).toMatchObject({ status: 'PENDING', brokerAccepted: true,
      position: { provisionalFilledVolume: 0.06, requestedVolume: 0.2, paperEntryState: 'PENDING' } });
    expect(await ledger.count({})).toBe(0);
    const resumed = restart();
    const pending = await positions.findOne({});
    mockPaperMt5Service.getEntryOrderFinality.mockResolvedValueOnce({ active: true, terminal: false, orderId: '5001' });
    const now = new Date('2026-11-10T01:01:00.000Z');
    expect(await resumed._recoverPaperEntryIntent(pending, account, now)).toBeNull();
    const opened = await resumed._recoverPaperEntryIntent(pending, account, now);
    expect(opened).toMatchObject({ status: 'OPEN', actualFilledVolume: 0.06, requestedVolume: 0.2,
      lotSize: 0.06, remainingEntryVolume: 0 });
    expect(await ledger.findOne({})).toMatchObject({ mt5PositionId: '7001', lotSize: 0.06,
      actualFilledVolume: 0.06, requestedVolume: 0.2 });
  });
});
