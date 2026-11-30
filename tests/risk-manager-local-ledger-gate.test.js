jest.mock('../src/services/riskAccountingService', () => require('./helpers/riskAccountingRuntimeMock').createRuntimeMock());

jest.mock('../src/config/db', () => ({
  positionsDb: {
    count: jest.fn(async () => 0),
    find: jest.fn(async () => []),
  },
  paperPositionsDb: {
    count: jest.fn(async () => 0),
    find: jest.fn(async () => []),
  },
  riskStateDb: {
    findOne: jest.fn(async () => null),
    update: jest.fn(async () => 1),
  },
  tradesDb: {
    find: jest.fn(async () => []),
  },
  tradeLogDb: {
    find: jest.fn(async () => []),
  },
  strategyDailyStopsDb: {
    findOne: jest.fn(async () => null),
    update: jest.fn(async () => 1),
  },
}));

jest.mock('../src/models/RiskProfile', () => ({
  getActive: jest.fn(),
  toRuntimeSettings: jest.fn(),
  getStrategyDailyStop: jest.fn(() => ({ enabled: true, consecutiveLossesToStop: 2,
    resetTimezone: 'Asia/Kuala_Lumpur', resetHour: 0, resetMinute: 0 })),
}));

jest.mock('../src/services/auditService', () => ({
  REASON: {
    UNKNOWN_INSTRUMENT: 'UNKNOWN_INSTRUMENT',
    TRADING_DISABLED: 'TRADING_DISABLED',
    DAILY_LOSS_LIMIT: 'DAILY_LOSS_LIMIT',
    MAX_DRAWDOWN: 'MAX_DRAWDOWN',
    MAX_POSITIONS_REACHED: 'MAX_POSITIONS_REACHED',
    SYMBOL_EXPOSURE_LIMIT: 'SYMBOL_EXPOSURE_LIMIT',
    CATEGORY_EXPOSURE_LIMIT: 'CATEGORY_EXPOSURE_LIMIT',
    LOT_BELOW_MIN: 'LOT_BELOW_MIN',
    INVALID_SL: 'INVALID_SL',
    INVALID_PROTECTIVE_LEVELS: 'INVALID_PROTECTIVE_LEVELS',
    STALE_PROTECTIVE_LEVELS: 'STALE_PROTECTIVE_LEVELS',
    SL_TOO_CLOSE: 'SL_TOO_CLOSE',
    BROKER_RISK_RECEIPT_UNAVAILABLE: 'BROKER_RISK_RECEIPT_UNAVAILABLE',
    BROKER_RISK_PARITY_BLOCKED: 'BROKER_RISK_PARITY_BLOCKED',
    BROKER_PNL_PARITY_MISMATCH: 'BROKER_PNL_PARITY_MISMATCH',
    COOLDOWN_AFTER_ANY_EXIT: 'COOLDOWN_AFTER_ANY_EXIT',
    COOLDOWN_AFTER_LOSS: 'COOLDOWN_AFTER_LOSS',
    STRATEGY_DAILY_STOP_ACTIVE: 'STRATEGY_DAILY_STOP_ACTIVE',
  },
  riskRejected: jest.fn(),
}));

jest.mock('../src/services/mt5Service', () => ({
  isConnected: jest.fn(),
  getResolvedSymbolInfo: jest.fn(),
  calculateOrderProfit: jest.fn(),
}));

const RiskProfile = require('../src/models/RiskProfile');
const mt5Service = require('../src/services/mt5Service');
const riskManager = require('../src/services/riskManager');
const { riskStateDb, tradesDb } = require('../src/config/db');
const strategyDailyStopService = require('../src/services/strategyDailyStopService');
const TEST_ACCOUNT = Object.freeze({ login: 10001, server: 'Fixture-Demo', tradeMode: 0, currency: 'USD' });
const TEST_ACCOUNT_KEY = require('../src/utils/tradeAccountIdentity').buildTradeAccountFields(TEST_ACCOUNT).accountKey;


const { policySha256 } = require('../src/services/riskAccountingJournal');
const accounting = require('../src/services/riskAccountingService');
const POLICY = { enabled: true, consecutiveLossesToStop: 2, countBreakEvenAsLoss: false, countSmallLossAsLoss: false,
  smallLossThresholdR: -0.3, breakevenEpsilonR: 0.05, useRealizedPnLOnly: true, stopUntil: 'end_of_day',
  resetTimezone: 'Asia/Kuala_Lumpur', resetHour: 0, resetMinute: 0 };

function localGate(accountInfo, scope, extra = {}, projectionExtra = {}) {
  const now = new Date();
  return { blocked: false, sourceCoverageVerified: false, operatorAuthorized: true, entryMode: 'local_ledger',
    strictCode: 'RISK_ACCOUNTING_UNAVAILABLE', ...extra,
    projection: { accountKey: TEST_ACCOUNT_KEY, scope, currency: 'USD', utcDay: now.toISOString().slice(0, 10),
      finalizedLifecycleLossUtcDay: 0, strategyStops: [], unresolved: [], internallyConsistent: true, ...projectionExtra } };
}

const signal = (overrides = {}) => ({ source: 'symbolCustom', symbol: 'XAUUSD', strategy: 'XAUUSD_EMA50_PULLBACK_TREND_V1',
  setupTimeframe: '15m', signal: 'BUY', confidence: 1, entryPrice: 2000, sl: 1995, tp: 2010,
  riskConfig: { maxRiskPerTradePct: 0.25 }, ...overrides });

describe('riskManager accounting gate with operator local-ledger mode', () => {
  afterEach(() => jest.restoreAllMocks());
  beforeEach(() => {
    jest.clearAllMocks();
    riskManager.stateByScope = new Map();
    riskManager.stateLoadPromises = new Map();
    mt5Service.isConnected.mockReturnValue(false);
    RiskProfile.getActive.mockResolvedValue({ name: 'Unit Test Profile', isActive: true });
    RiskProfile.toRuntimeSettings.mockReturnValue({
      profile: { name: 'Unit Test Profile' }, maxRiskPerTrade: 0.05, maxDailyLoss: 0.05, maxDrawdown: 0.10,
      maxConcurrentPositions: 5, maxPositionsPerSymbol: 2, allowAggressiveMinLot: false, strategyDailyStop: { ...POLICY },
    });
  });

  test.each(['live', 'paper'])('%s entry passes the gate when the operator enabled local_ledger', async (scope) => {
    const accountInfo = { ...TEST_ACCOUNT, balance: 10000, equity: 10000 };
    accounting.evaluateEntry.mockResolvedValueOnce(localGate(accountInfo, scope));
    const result = await riskManager.validateTrade(signal(), accountInfo, { scope, tradingEnabled: true });
    expect(result).toMatchObject({ allowed: true, lotSize: 0.05 });
    expect(accounting.evaluateEntry).toHaveBeenCalledWith({ scope, accountInfo, now: expect.any(Date), policy: POLICY });
  });

  test.each([
    ['operator flag without the mode', { entryMode: undefined }],
    ['mode without the operator flag', { operatorAuthorized: false }],
    ['blocked local ledger', { blocked: true, code: 'RISK_LOCAL_LEDGER_UNRESOLVED' }],
  ])('%s is rejected', async (_label, extra) => {
    const accountInfo = { ...TEST_ACCOUNT, balance: 10000, equity: 10000 };
    accounting.evaluateEntry.mockResolvedValueOnce(localGate(accountInfo, 'live', extra));
    const result = await riskManager.validateTrade(signal(), accountInfo, { scope: 'live', tradingEnabled: true });
    expect(result).toMatchObject({ allowed: false, lotSize: 0 });
    expect(['RISK_ACCOUNTING_UNAVAILABLE', 'RISK_LOCAL_LEDGER_UNRESOLVED']).toContain(result.reasonCode);
  });

  test('local-ledger daily loss still enforces the daily loss limit', async () => {
    const accountInfo = { ...TEST_ACCOUNT, balance: 1000, equity: 1000 };
    accounting.evaluateEntry.mockResolvedValueOnce(localGate(accountInfo, 'live', {}, { finalizedLifecycleLossUtcDay: 60 }));
    const result = await riskManager.validateTrade(signal(), accountInfo, { scope: 'live', tradingEnabled: true });
    expect(result).toMatchObject({ allowed: false, reasonCode: 'DAILY_LOSS_LIMIT' });
  });

  test('local-ledger strategy stop still blocks the stopped route', async () => {
    const accountInfo = { ...TEST_ACCOUNT, balance: 10000, equity: 10000 };
    const { tradingDay } = strategyDailyStopService.resolveTradingDay(new Date(), POLICY);
    accounting.evaluateEntry.mockResolvedValueOnce(localGate(accountInfo, 'live', {}, { strategyStops: [{
      route: ['XAUUSD_EMA50_PULLBACK_TREND_V1', 'XAUUSD', '15m'], tradingDay, consecutiveLossCount: 2, stopped: true,
      policySha256: policySha256(POLICY), positionIds: ['a', 'b'] }] }));
    const result = await riskManager.validateTrade(signal(), accountInfo, { scope: 'live', tradingEnabled: true });
    expect(result).toMatchObject({ allowed: false, reasonCode: 'STRATEGY_DAILY_STOP_ACTIVE' });
  });

  test('TRADING_ENABLED=false still rejects before the accounting gate', async () => {
    const accountInfo = { ...TEST_ACCOUNT, balance: 10000, equity: 10000 };
    const result = await riskManager.validateTrade(signal(), accountInfo, { scope: 'live', tradingEnabled: false });
    expect(result).toMatchObject({ allowed: false, reasonCode: 'TRADING_DISABLED' });
    expect(accounting.evaluateEntry).not.toHaveBeenCalled();
  });
});
