const mockPaperMt5Service = {
  isConnected: jest.fn(),
  connect: jest.fn(),
  getAccountInfo: jest.fn(),
  getPositions: jest.fn(),
  getOrders: jest.fn(),
  buildRuntimeIdentityStatus: jest.fn(),
  getPublicConnectionConfig: jest.fn(),
  validateRuntimeAccountIdentity: jest.fn(),
  ensurePaperTradingAccount: jest.fn(),
  getAccountModeName: jest.fn(() => 'DEMO'),
};

jest.mock('../src/services/mt5Service', () => ({
  getScopedService: jest.fn(() => mockPaperMt5Service),
}));

jest.mock('../src/config/db', () => ({
  paperPositionsDb: {
    find: jest.fn(),
  },
  paperTradingStateDb: {
    findOne: jest.fn(),
    update: jest.fn(),
  },
}));

jest.mock('../src/models/TradeLog', () => ({
  findToday: jest.fn(),
  getStats: jest.fn(),
  formatHoldingTime: jest.fn(() => '1m'),
}));

jest.mock('../src/models/Strategy', () => ({
  initDefaults: jest.fn(),
}), { virtual: true });

jest.mock('../src/models/ExecutionAudit', () => ({
  create: jest.fn(),
}));

jest.mock('../src/models/RiskProfile', () => ({}));

jest.mock('../src/services/strategyEngine', () => ({
  getStrategiesInfo: jest.fn(() => []),
  analyzeAll: jest.fn(),
}), { virtual: true });

jest.mock('../src/services/riskManager', () => ({
  validateTrade: jest.fn(),
  recordLoss: jest.fn(),
  resetAccountState: jest.fn(),
}));

jest.mock('../src/services/websocketService', () => ({
  broadcast: jest.fn(),
}));

jest.mock('../src/services/notificationService', () => ({
  notifySystem: jest.fn(),
  notifyTradeOpened: jest.fn(),
  notifyTradeClosed: jest.fn(),
}));

jest.mock('../src/services/notificationHubService', () => ({
  enqueueTelegram: jest.fn(),
}));

jest.mock('../src/services/trailingStopService', () => ({}));
jest.mock('../src/services/breakevenService', () => ({}));
jest.mock('../src/services/economicCalendarService', () => ({}));
jest.mock('../src/services/auditService', () => ({}));

jest.mock('../src/services/strategyInstanceService', () => ({
  getStrategyInstance: jest.fn(),
}), { virtual: true });

jest.mock('../src/services/strategyDailyStopService', () => ({
  getActiveConfig: jest.fn(),
  resolveTradingDay: jest.fn(),
  getTodayStoppedStrategies: jest.fn(),
  getBlockedEntriesToday: jest.fn(),
}));

jest.mock('../src/services/assignmentRuntimeService', () => ({
  buildSignalScanBucketStatus: jest.fn(() => []),
  CadenceScheduler: jest.fn(),
  buildAssignmentStats: jest.fn((assignments = []) => ({
    activeAssignments: assignments.length,
    activeSymbols: new Set(assignments.map((assignment) => assignment.symbol)).size,
  })),
  getPositionCadenceProfile: jest.fn(),
  getScanReason: jest.fn(),
  listActiveAssignments: jest.fn(),
  resolveCategoryContext: jest.fn(),
  toIsoOrNull: jest.fn((value) => (value ? new Date(value).toISOString() : null)),
}), { virtual: true });

const paperTradingService = require('../src/services/paperTradingService');
const { paperPositionsDb, paperTradingStateDb } = require('../src/config/db');
const TradeLog = require('../src/models/TradeLog');
const Strategy = require('../src/models/Strategy');
const riskManager = require('../src/services/riskManager');
const websocketService = require('../src/services/websocketService');
const notificationHubService = require('../src/services/notificationHubService');
const strategyDailyStopService = require('../src/services/strategyDailyStopService');
const {
  listActiveAssignments,
} = require('../src/services/assignmentRuntimeService');

const originalPaperTradingEnabled = process.env.PAPER_TRADING_ENABLED;

function buildIdentity(overrides = {}) {
  return {
    scope: 'paper',
    connected: true,
    mt5Path: 'C:\\MT5-Paper\\terminal64.exe',
    account: {
      login: '222222',
      server: 'Broker-Demo',
      tradeModeName: 'DEMO',
      bridgeSessionId: 'a'.repeat(32),
      mode: 'DEMO',
      isReal: false,
      isDemo: true,
      balance: 25000,
      equity: 24900,
      currency: 'USD',
    },
    validation: {
      ok: true,
      warnings: [],
      errors: [],
    },
    ...overrides,
  };
}

describe('paperTradingService.getStatus runtime identity', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.PAPER_TRADING_ENABLED = 'false';
    paperTradingService.running = false;
    paperTradingService.startedAt = null;
    paperTradingService.scheduler = null;

    paperPositionsDb.find.mockResolvedValue([]);
    mockPaperMt5Service.getPositions.mockResolvedValue([]);
    mockPaperMt5Service.getOrders.mockResolvedValue([]);
    paperTradingStateDb.findOne.mockResolvedValue(null);
    paperTradingStateDb.update.mockResolvedValue(1);
    TradeLog.findToday.mockResolvedValue([]);
    TradeLog.getStats.mockResolvedValue({ totalTrades: 0, winRate: 0, totalProfit: 0 });
    Strategy.initDefaults.mockResolvedValue();
    listActiveAssignments.mockResolvedValue([]);
    strategyDailyStopService.getActiveConfig.mockResolvedValue({ enabled: true });
    strategyDailyStopService.resolveTradingDay.mockReturnValue({
      tradingDay: '2026-05-05',
      resetAt: '2026-05-06T00:00:00.000Z',
    });
    strategyDailyStopService.getTodayStoppedStrategies.mockResolvedValue([]);
    strategyDailyStopService.getBlockedEntriesToday.mockReturnValue(0);
    mockPaperMt5Service.getPublicConnectionConfig.mockReturnValue({
      scope: 'paper',
      login: '222222',
      server: 'Broker-Demo',
      pathConfigured: true,
    });
    riskManager.resetAccountState.mockResolvedValue({ peakBalance: 25000, peakEquity: 24900, todayLoss: 0 });
    notificationHubService.enqueueTelegram.mockResolvedValue([]);
  });

  afterEach(() => {
    if (originalPaperTradingEnabled === undefined) {
      delete process.env.PAPER_TRADING_ENABLED;
    } else {
      process.env.PAPER_TRADING_ENABLED = originalPaperTradingEnabled;
    }
  });

  test('includes paper account identity when connected', async () => {
    const identity = buildIdentity();
    mockPaperMt5Service.isConnected.mockReturnValue(true);
    mockPaperMt5Service.getAccountInfo.mockResolvedValue(identity.account);
    mockPaperMt5Service.buildRuntimeIdentityStatus.mockImplementation((accountInfo = null) => (
      accountInfo ? identity : buildIdentity({ account: null })
    ));

    const status = await paperTradingService.getStatus();

    expect(status).toEqual(expect.objectContaining({
      scope: 'paper',
      enabled: false,
      running: false,
      connected: true,
      mt5Path: 'C:\\MT5-Paper\\terminal64.exe',
      account: expect.objectContaining({
        login: '222222',
        server: 'Broker-Demo',
        tradeModeName: 'DEMO',
        isDemo: true,
        balance: 25000,
        equity: 24900,
        currency: 'USD',
      }),
      validation: expect.objectContaining({ ok: true, errors: [] }),
      message: null,
      baselineReset: expect.objectContaining({
        allowed: true,
        openPositions: 0,
        message: null,
      }),
    }));
  });

  test('returns safe payload when paper runtime is not configured or connected', async () => {
    mockPaperMt5Service.isConnected.mockReturnValue(false);
    mockPaperMt5Service.getPublicConnectionConfig.mockReturnValue({
      scope: 'paper',
      login: null,
      server: null,
      pathConfigured: false,
    });
    mockPaperMt5Service.buildRuntimeIdentityStatus.mockReturnValue({
      scope: 'paper',
      connected: false,
      mt5Path: null,
      account: null,
      validation: { ok: false, warnings: [], errors: [] },
    });

    const status = await paperTradingService.getStatus();

    expect(status).toEqual(expect.objectContaining({
      scope: 'paper',
      connected: false,
      mt5Path: null,
      account: null,
      validation: { ok: false, warnings: [], errors: [] },
      message: 'Paper runtime not configured or not connected.',
    }));
    expect(mockPaperMt5Service.getAccountInfo).not.toHaveBeenCalled();
  });

  test('surfaces validation error when paper runtime is connected to REAL account', async () => {
    const identity = buildIdentity({
      account: {
        login: '999999',
        server: 'Broker-Real',
        tradeModeName: 'REAL',
        mode: 'REAL',
        isReal: true,
        isDemo: false,
        balance: 50000,
        equity: 50000,
        currency: 'USD',
      },
      validation: {
        ok: false,
        warnings: [],
        errors: ['Paper MT5 runtime must not use a REAL account.'],
      },
    });
    mockPaperMt5Service.isConnected.mockReturnValue(true);
    mockPaperMt5Service.getAccountInfo.mockResolvedValue(identity.account);
    mockPaperMt5Service.buildRuntimeIdentityStatus.mockImplementation((accountInfo = null) => (
      accountInfo ? identity : buildIdentity({ account: null })
    ));

    const status = await paperTradingService.getStatus();

    expect(status).toEqual(expect.objectContaining({
      scope: 'paper',
      connected: true,
      account: expect.objectContaining({
        login: '999999',
        tradeModeName: 'REAL',
        isReal: true,
      }),
      validation: expect.objectContaining({
        ok: false,
        errors: ['Paper MT5 runtime must not use a REAL account.'],
      }),
      message: 'Paper runtime is connected to REAL account. Paper trading is blocked.',
    }));
  });

  test('ensureConnected connects and validates paper account identity when disconnected', async () => {
    const identity = buildIdentity();
    mockPaperMt5Service.isConnected.mockReturnValue(false);
    mockPaperMt5Service.connect.mockResolvedValue(true);
    mockPaperMt5Service.getAccountInfo.mockResolvedValue(identity.account);
    mockPaperMt5Service.buildRuntimeIdentityStatus.mockReturnValue(identity);

    const result = await paperTradingService.ensureConnected();

    expect(mockPaperMt5Service.connect).toHaveBeenCalledTimes(1);
    expect(mockPaperMt5Service.getAccountInfo).toHaveBeenCalledTimes(1);
    expect(mockPaperMt5Service.validateRuntimeAccountIdentity).toHaveBeenCalledWith(identity.account);
    expect(mockPaperMt5Service.ensurePaperTradingAccount).toHaveBeenCalledWith(identity.account);
    expect(result).toEqual({
      success: true,
      accountInfo: identity.account,
      runtimeIdentity: identity,
    });
  });

  test('ensureConnected validates existing paper connection without reconnecting', async () => {
    const identity = buildIdentity();
    mockPaperMt5Service.isConnected.mockReturnValue(true);
    mockPaperMt5Service.getAccountInfo.mockResolvedValue(identity.account);
    mockPaperMt5Service.buildRuntimeIdentityStatus.mockReturnValue(identity);

    await paperTradingService.ensureConnected();

    expect(mockPaperMt5Service.connect).not.toHaveBeenCalled();
    expect(mockPaperMt5Service.validateRuntimeAccountIdentity).toHaveBeenCalledWith(identity.account);
    expect(mockPaperMt5Service.ensurePaperTradingAccount).toHaveBeenCalledWith(identity.account);
  });

  test('resetBaseline stores current broker balance and resets paper risk state', async () => {
    const identity = buildIdentity();
    mockPaperMt5Service.isConnected.mockReturnValue(true);
    mockPaperMt5Service.getAccountInfo.mockResolvedValue(identity.account);
    mockPaperMt5Service.buildRuntimeIdentityStatus.mockReturnValue(identity);

    const result = await paperTradingService.resetBaseline({ actor: 'operator@example.com' });

    expect(result.success).toBe(true);
    expect(result.message).toBe('Paper trading baseline reset');
    expect(paperPositionsDb.find).toHaveBeenCalledWith({});
    expect(mockPaperMt5Service.validateRuntimeAccountIdentity).toHaveBeenCalledWith(identity.account);
    expect(mockPaperMt5Service.ensurePaperTradingAccount).toHaveBeenCalledWith(identity.account);
    expect(paperTradingStateDb.update).toHaveBeenCalledWith(
      { _id: 'paperBaseline' },
      expect.objectContaining({
        _id: 'paperBaseline',
        initialBalance: 25000,
        initialEquity: 24900,
        currency: 'USD',
        account: {
          login: '222222',
          server: 'Broker-Demo',
          mode: 'DEMO',
        },
        actor: 'operator@example.com',
      }),
      { upsert: true }
    );
    expect(riskManager.resetAccountState).toHaveBeenCalledWith(identity.account, 'paper');
    expect(websocketService.broadcast).toHaveBeenCalledWith(
      'status',
      'paper_trading_reset',
      expect.objectContaining({
        initialBalance: 25000,
        initialEquity: 24900,
        currency: 'USD',
      })
    );
    expect(notificationHubService.enqueueTelegram).toHaveBeenCalled();
  });

  test('resetBaseline blocks a durable entry intent when the runtime is stopped', async () => {
    paperPositionsDb.find.mockResolvedValueOnce([{ _id: 'unknown-order', status: 'RECONCILIATION_PENDING', paperEntryState: 'PENDING' }]);
    expect(await paperTradingService.resetBaseline()).toMatchObject({
      success: false, code: 'PAPER_BASELINE_RESET_BLOCKED', openPositions: 0, pendingPositions: 1,
    });
    expect(paperTradingStateDb.update).not.toHaveBeenCalled();
  });

  test('resetBaseline requires an empty inventory on the same broker session', async () => {
    const identity = buildIdentity();
    mockPaperMt5Service.isConnected.mockReturnValue(true);
    mockPaperMt5Service.getAccountInfo.mockResolvedValue(identity.account);
    mockPaperMt5Service.buildRuntimeIdentityStatus.mockReturnValue(identity);
    mockPaperMt5Service.getOrders.mockResolvedValueOnce([{ id: '9001' }]);
    expect(await paperTradingService.resetBaseline()).toMatchObject({ code: 'PAPER_BASELINE_BROKER_EXPOSURE' });
    mockPaperMt5Service.getAccountInfo.mockResolvedValueOnce(identity.account).mockResolvedValueOnce(identity.account)
      .mockResolvedValueOnce({ ...identity.account, bridgeSessionId: 'b'.repeat(32) });
    expect(await paperTradingService.resetBaseline()).toMatchObject({ code: 'PAPER_BASELINE_BROKER_STATE_UNVERIFIED' });
    expect(paperTradingStateDb.update).not.toHaveBeenCalled();
  });

  test('resetBaseline rejects while paper trading is running', async () => {
    paperTradingService.running = true;

    const result = await paperTradingService.resetBaseline();

    expect(result).toEqual(expect.objectContaining({
      success: false,
      message: 'Stop paper trading before resetting initial funds',
      code: 'PAPER_BASELINE_RESET_BLOCKED',
      running: true,
      openPositions: 0,
      nextSteps: ['Stop paper trading'],
    }));
    expect(paperPositionsDb.find).toHaveBeenCalledWith({});
    expect(mockPaperMt5Service.getAccountInfo).not.toHaveBeenCalled();
  });

  test('resetBaseline rejects when open paper positions exist', async () => {
    paperPositionsDb.find.mockResolvedValueOnce([{ _id: 'paper-position-1', status: 'OPEN' }]);

    const result = await paperTradingService.resetBaseline();

    expect(result).toEqual(expect.objectContaining({
      success: false,
      message: 'Close 1 open paper position before resetting initial funds',
      code: 'PAPER_BASELINE_RESET_BLOCKED',
      running: false,
      openPositions: 1,
      nextSteps: ['Close 1 open paper position'],
    }));
    expect(mockPaperMt5Service.getAccountInfo).not.toHaveBeenCalled();
    expect(paperTradingStateDb.update).not.toHaveBeenCalled();
  });

  test('resetBaseline reports both running and open-position blockers', async () => {
    paperTradingService.running = true;
    paperPositionsDb.find.mockResolvedValueOnce([{ _id: 'paper-position-1', status: 'OPEN' }]);

    const result = await paperTradingService.resetBaseline();

    expect(result).toEqual(expect.objectContaining({
      success: false,
      message: 'Stop paper trading and close 1 open paper position before resetting initial funds',
      code: 'PAPER_BASELINE_RESET_BLOCKED',
      running: true,
      openPositions: 1,
      nextSteps: ['Stop paper trading', 'Close 1 open paper position'],
    }));
    expect(mockPaperMt5Service.getAccountInfo).not.toHaveBeenCalled();
    expect(paperTradingStateDb.update).not.toHaveBeenCalled();
  });

  test('status filters current-cycle paper stats and today trades by baseline', async () => {
    const resetAt = new Date('2026-05-05T12:00:00.000Z');
    paperTradingStateDb.findOne.mockResolvedValue({
      _id: 'paperBaseline',
      resetAt,
      initialBalance: 25000,
      initialEquity: 25000,
      currency: 'USD',
    });
    TradeLog.findToday.mockResolvedValue([
      { _id: 'old', openedAt: new Date('2026-05-05T11:00:00.000Z') },
      { _id: 'new', openedAt: new Date('2026-05-05T12:30:00.000Z') },
    ]);
    TradeLog.getStats.mockResolvedValue({ totalTrades: 2, winRate: 0.5, totalProfit: 125 });
    mockPaperMt5Service.isConnected.mockReturnValue(false);
    mockPaperMt5Service.buildRuntimeIdentityStatus.mockReturnValue({
      scope: 'paper',
      connected: false,
      mt5Path: null,
      account: null,
      validation: { ok: false, warnings: [], errors: [] },
    });

    const status = await paperTradingService.getStatus();

    expect(TradeLog.getStats).toHaveBeenCalledWith({
      closedAt: { $gte: resetAt },
    });
    expect(status.todayTrades).toBe(1);
    expect(status.baseline).toEqual(expect.objectContaining({
      resetAt,
      initialBalance: 25000,
      initialEquity: 25000,
      currency: 'USD',
    }));
    expect(status.allTimeStats).toEqual(expect.objectContaining({
      totalTrades: 2,
      totalProfit: 125,
      initialBalance: 25000,
      returnPercent: 0.5,
    }));
  });
});
