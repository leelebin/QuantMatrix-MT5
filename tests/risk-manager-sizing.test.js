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

describe('riskManager sizing', () => {
  afterEach(() => jest.restoreAllMocks());
  beforeEach(() => {
    jest.clearAllMocks();
    riskManager.stateByScope = new Map();
    riskManager.stateLoadPromises = new Map();
    process.env.TRADING_ENABLED = 'true';
    RiskProfile.getActive.mockResolvedValue({
      name: 'Unit Test Profile',
      maxRiskPerTradePct: 5,
      maxDailyLossPct: 5,
      maxDrawdownPct: 10,
      maxConcurrentPositions: 5,
      maxPositionsPerSymbol: 2,
      allowAggressiveMinLot: false,
      isActive: true,
    });
    RiskProfile.toRuntimeSettings.mockReturnValue({
      profile: { name: 'Unit Test Profile' },
      maxRiskPerTrade: 0.05,
      maxDailyLoss: 0.05,
      maxDrawdown: 0.10,
      maxConcurrentPositions: 5,
      maxPositionsPerSymbol: 2,
      allowAggressiveMinLot: false,
    });
    tradesDb.find.mockResolvedValue([]);
  });

  test.each(['live', 'paper'].flatMap((scope) => ['pending', 'malformed', 'throw'].map((mode) => [scope, mode])))(
    '%s accounting %s rejects before lot sizing', async (scope, mode) => {
      const accounting = require('../src/services/riskAccountingService');
      if (mode === 'throw') accounting.evaluateEntry.mockRejectedValueOnce(Error('fixture storage error'));
      else accounting.evaluateEntry.mockResolvedValueOnce(mode === 'pending'
        ? { blocked: true, code: 'RISK_ACCOUNTING_EVIDENCE_PENDING' } : { blocked: false });
      const accountInfo = { ...TEST_ACCOUNT, balance: 500, equity: 500 };
      const result = await riskManager.validateTrade({ symbol: 'EURUSD', signal: 'BUY', entryPrice: 1.1,
        sl: 1.099, tp: 1.102, confidence: 1 }, accountInfo, { scope, tradingEnabled: true });
      expect(result).toMatchObject({ allowed: false, lotSize: 0,
        reasonCode: mode === 'pending' ? 'RISK_ACCOUNTING_EVIDENCE_PENDING' : 'RISK_ACCOUNTING_UNAVAILABLE' });
      expect(accounting.evaluateEntry).toHaveBeenCalledWith({ scope, accountInfo, now: expect.any(Date) });
      expect(mt5Service.calculateOrderProfit).not.toHaveBeenCalled();
      expect(mt5Service.getResolvedSymbolInfo).not.toHaveBeenCalled();
    }
  );

  test('uses MT5 broker profit estimation for ETHUSD sizing', async () => {
    mt5Service.isConnected.mockReturnValue(true);
    mt5Service.getResolvedSymbolInfo.mockResolvedValue({
      volumeMin: 0.01,
      volumeStep: 0.01,
    });
    mt5Service.calculateOrderProfit.mockImplementation(async (symbol, type, volume) => ({
      symbol,
      type,
      volume,
      profit: -131.1 * volume,
    }));

    const result = await riskManager.validateTrade({
      symbol: 'ETHUSD',
      signal: 'BUY',
      confidence: 1,
      entryPrice: 2318.15,
      sl: 2305.04,
      tp: 2344.37,
      strategy: 'VolumeFlowHybrid',
      strategyParams: { riskPercent: 0.0075 },
    }, {
      ...TEST_ACCOUNT,
      balance: 10000,
      equity: 10000,
    });

    expect(result.allowed).toBe(true);
    expect(result.lotSize).toBe(0.57);
    expect(result.effectiveRiskPercent).toBeCloseTo(0.0075);
    expect(result.sizingMethod).toBe('broker_order_profit_exact_volume');
    expect(result.plannedRiskAmount).toBeCloseTo(74.727);
    expect(mt5Service.calculateOrderProfit).toHaveBeenNthCalledWith(
      1,
      'ETHUSD',
      'BUY',
      0.01,
      2318.15,
      2305.04
    );
    expect(mt5Service.calculateOrderProfit).toHaveBeenNthCalledWith(
      2,
      'ETHUSD',
      'BUY',
      0.57,
      2318.15,
      2305.04
    );
  });

  test('respects strategy riskPercent when broker sizing is unavailable', async () => {
    mt5Service.isConnected.mockReturnValue(false);

    const result = await riskManager.validateTrade({
      symbol: 'XAUUSD',
      signal: 'BUY',
      confidence: 1,
      entryPrice: 100,
      sl: 99,
      tp: 102,
      strategy: 'VolumeFlowHybrid',
      strategyParams: { riskPercent: 0.0075 },
    }, {
      ...TEST_ACCOUNT,
      balance: 10000,
      equity: 10000,
    });

    expect(result.allowed).toBe(true);
    expect(result.lotSize).toBe(0.75);
    expect(result.effectiveRiskPercent).toBeCloseTo(0.0075);
    expect(result.sizingMethod).toBe('config_pip_value');
  });

  test.each(['live', 'paper'])('%s rejects a new entry when strategy-stop calendar is unavailable', async (scope) => {
    jest.spyOn(strategyDailyStopService, 'resolveTradingDay').mockImplementation(() => { throw new Error('fixture calendar error'); });
    mt5Service.calculateOrderProfit.mockClear();
    const result = await riskManager.validateTrade({ symbol: 'EURUSD', signal: 'BUY', strategy: 'TrendFollowing',
      setupTimeframe: '1h', entryPrice: 1.1, sl: 1.09, tp: 1.12, confidence: 1 },
      { ...TEST_ACCOUNT, balance: 1000, equity: 1000 }, { scope, tradingEnabled: true });
    expect(result).toMatchObject({ allowed: false, reasonCode: 'STRATEGY_DAILY_STOP_UNAVAILABLE', lotSize: 0 });
    expect(mt5Service.calculateOrderProfit).not.toHaveBeenCalled();
  });

  test.each([null, {}, { blocked: 'false' }])('malformed projected strategy stop %p cannot authorize an entry', async (result) => {
    const accounting = require('../src/services/riskAccountingService');
    const project = accounting.projectAccount.getMockImplementation();
    accounting.projectAccount.mockImplementationOnce(async args => ({ ...(await project(args)), strategyStops: [result] }));
    const decision = await riskManager.validateTrade({ symbol: 'EURUSD', signal: 'BUY', strategy: 'TrendFollowing',
      setupTimeframe: '1h', entryPrice: 1.1, sl: 1.09, tp: 1.12, confidence: 1 }, { ...TEST_ACCOUNT, balance: 1000, equity: 1000 });
    expect(decision).toMatchObject({ allowed: false, reasonCode: 'RISK_ACCOUNTING_PROJECTION_UNVERIFIED' });
  });

  test('allows only the approved US30 SymbolCustom to use the broker minimum lot', async () => {
    mt5Service.isConnected.mockReturnValue(true);
    mt5Service.getResolvedSymbolInfo.mockResolvedValue({
      volumeMin: 0.1,
      volumeStep: 0.1,
    });
    mt5Service.calculateOrderProfit.mockResolvedValue({
      symbol: 'US30',
      volume: 0.1,
      profit: -39.36,
    });

    const result = await riskManager.validateTrade({
      symbol: 'US30',
      signal: 'BUY',
      confidence: 1,
      entryPrice: 40000,
      sl: 39900,
      tp: 40125,
      source: 'symbolCustom',
      strategy: 'US30_PROBABILITY_RANGE_SCALPER_V1',
      symbolCustomName: 'US30_PROBABILITY_RANGE_SCALPER_V1',
      logicName: 'US30_PROBABILITY_RANGE_SCALPER_V1',
      riskConfig: {
        maxRiskPerTradePct: 0.15,
        allowAggressiveMinLot: true,
      },
    }, {
      ...TEST_ACCOUNT,
      balance: 10000,
      equity: 10000,
    });

    expect(result.allowed).toBe(true);
    expect(result.lotSize).toBe(0.1);
    expect(result.theoreticalLotSize).toBe(0);
    expect(result.effectiveRiskPercent).toBeCloseTo(0.0015);
    expect(result.overrideApplied).toBe(true);
    expect(result.allowAggressiveMinLot).toBe(true);
    expect(result.minLotOverrideSource).toBe('US30_PROBABILITY_RANGE_SCALPER_V1');
    expect(result.plannedRiskAmount).toBe(39.36);
    expect(result.brokerRiskReceipt).toEqual(expect.objectContaining({
      volume: 0.1,
      expectedLossAmount: 39.36,
      method: 'mt5_order_calc_profit_exact_volume',
    }));
    expect(mt5Service.calculateOrderProfit).toHaveBeenCalledTimes(1);
    expect(mt5Service.calculateOrderProfit).toHaveBeenCalledWith(
      'US30',
      'BUY',
      0.1,
      40000,
      39900
    );
  });

  test('does not grant the broker minimum-lot override to another US30 strategy', async () => {
    mt5Service.isConnected.mockReturnValue(true);
    mt5Service.getResolvedSymbolInfo.mockResolvedValue({
      volumeMin: 0.1,
      volumeStep: 0.1,
    });
    mt5Service.calculateOrderProfit.mockResolvedValue({
      profit: -2000,
    });

    const result = await riskManager.validateTrade({
      symbol: 'US30',
      signal: 'BUY',
      confidence: 1,
      entryPrice: 40000,
      sl: 39900,
      tp: 40125,
      source: 'symbolCustom',
      strategy: 'US30_OTHER_SYMBOL_CUSTOM',
      symbolCustomName: 'US30_OTHER_SYMBOL_CUSTOM',
      logicName: 'US30_OTHER_SYMBOL_CUSTOM',
      riskConfig: {
        maxRiskPerTradePct: 0.15,
        allowAggressiveMinLot: true,
      },
    }, {
      ...TEST_ACCOUNT,
      balance: 10000,
      equity: 10000,
    });

    expect(result.allowed).toBe(false);
    expect(result.reasonCode).toBe('LOT_BELOW_MIN');
    expect(result.lotSize).toBe(0);
  });

  test('rejects stale SELL protection before sizing or broker submission', async () => {
    mt5Service.isConnected.mockReturnValue(true);

    const result = await riskManager.validateTrade({
      symbol: 'US30',
      signal: 'SELL',
      confidence: 1,
      entryPrice: 52474,
      sl: 52463,
      tp: 52420,
      source: 'symbolCustom',
      strategy: 'US30_PROBABILITY_RANGE_SCALPER_V1',
      symbolCustomName: 'US30_PROBABILITY_RANGE_SCALPER_V1',
      logicName: 'US30_PROBABILITY_RANGE_SCALPER_V1',
      riskConfig: { allowAggressiveMinLot: true },
    }, { ...TEST_ACCOUNT, balance: 10000, equity: 10000 });

    expect(result.allowed).toBe(false);
    expect(result.reasonCode).toBe('STALE_PROTECTIVE_LEVELS');
    expect(mt5Service.getResolvedSymbolInfo).not.toHaveBeenCalled();
    expect(mt5Service.calculateOrderProfit).not.toHaveBeenCalled();
  });

  test('requires a direct broker-native risk receipt for the approved US30 custom', async () => {
    mt5Service.isConnected.mockReturnValue(true);
    mt5Service.getResolvedSymbolInfo.mockResolvedValue({ volumeMin: 0.1, volumeStep: 0.1 });
    mt5Service.calculateOrderProfit.mockResolvedValue({ profit: null });

    const result = await riskManager.validateTrade({
      symbol: 'US30',
      signal: 'BUY',
      confidence: 1,
      entryPrice: 40000,
      sl: 39950,
      tp: 40062.5,
      source: 'symbolCustom',
      strategy: 'US30_PROBABILITY_RANGE_SCALPER_V1',
      symbolCustomName: 'US30_PROBABILITY_RANGE_SCALPER_V1',
      logicName: 'US30_PROBABILITY_RANGE_SCALPER_V1',
      riskConfig: { allowAggressiveMinLot: true },
    }, { ...TEST_ACCOUNT, balance: 10000, equity: 10000 });

    expect(result.allowed).toBe(false);
    expect(result.reasonCode).toBe('BROKER_RISK_RECEIPT_UNAVAILABLE');
  });

  test('blocks a US30 re-entry on the candle in which the previous trade exited', async () => {
    tradesDb.find.mockResolvedValue([{
      _id: 'jul30-loss',
      symbol: 'US30',
      strategy: 'US30_PROBABILITY_RANGE_SCALPER_V1',
      type: 'SELL',
      status: 'CLOSED',
      profitLoss: -59,
      entryCandleTime: '2026-07-30T19:40:00.000Z',
      openedAt: '2026-07-30T16:45:04.000Z',
      closedAt: '2026-07-30T16:53:15.000Z',
    }]);

    const result = await riskManager.validateTrade({
      symbol: 'US30',
      signal: 'SELL',
      confidence: 1,
      entryPrice: 52000,
      sl: 52050,
      tp: 51937.5,
      source: 'symbolCustom',
      strategy: 'US30_PROBABILITY_RANGE_SCALPER_V1',
      symbolCustomName: 'US30_PROBABILITY_RANGE_SCALPER_V1',
      logicName: 'US30_PROBABILITY_RANGE_SCALPER_V1',
      setupTimeframe: '5m',
      entryTimeframe: '5m',
      entryCandleTime: '2026-07-30T19:50:00.000Z',
      parameters: { cooldownBarsAfterAnyExit: 1 },
      riskConfig: { allowAggressiveMinLot: true },
    }, { ...TEST_ACCOUNT, balance: 10000, equity: 10000 });

    expect(result.allowed).toBe(false);
    expect(result.reasonCode).toBe('COOLDOWN_AFTER_ANY_EXIT');
    expect(result.cooldown).toEqual(expect.objectContaining({
      barDistance: 0,
      comparableExitCandleTime: '2026-07-30T19:50:00.000Z',
    }));
  });


  test.each(['live', 'paper'].flatMap((scope) => ['BUY', 'SELL'].map((side) => [scope, side])))(
    '%s %s respects a normal SymbolCustom risk cap without a min-lot exception', async (scope, side) => {
      mt5Service.isConnected.mockReturnValue(false);
      const result = await riskManager.validateTrade({
        source: 'symbolCustom', symbol: 'XAUUSD', strategy: 'XAUUSD_RISK_CAP_FIXTURE',
        signal: side, confidence: 1, entryPrice: 2000,
        sl: side === 'BUY' ? 1995 : 2005, tp: side === 'BUY' ? 2010 : 1990,
        riskConfig: { maxRiskPerTradePct: 0.25 },
      }, { ...TEST_ACCOUNT, balance: 10000, equity: 10000 }, { scope, tradingEnabled: true });
      expect(result).toMatchObject({ allowed: true, lotSize: 0.05, overrideApplied: false });
      expect(result.effectiveRiskPercent).toBeCloseTo(0.0025);
      expect(result.plannedRiskAmount).toBeCloseTo(25);
    }
  );

  test.each([
    [{ strategyParams: { riskPercent: 0.02 } }, 0.0025, 0.05],
    [{ riskPercent: 0.03 }, 0.0025, 0.05],
    [{ strategyParams: { riskPercent: 0.001 } }, 0.001, 0.02],
  ])('SymbolCustom cap cannot be raised by requested risk %p', async (request, expectedRisk, expectedLot) => {
    mt5Service.isConnected.mockReturnValue(false);
    const result = await riskManager.validateTrade({
      source: 'symbolCustom', symbol: 'XAUUSD', signal: 'BUY', confidence: 1,
      entryPrice: 2000, sl: 1995, tp: 2010,
      riskConfig: { maxRiskPerTradePct: 0.25 }, ...request,
    }, { ...TEST_ACCOUNT, balance: 10000, equity: 10000 });
    expect(result.allowed).toBe(true);
    expect(result.effectiveRiskPercent).toBeCloseTo(expectedRisk);
    expect(result.lotSize).toBe(expectedLot);
  });

  test('a SymbolCustom cap cannot raise the active profile ceiling', async () => {
    mt5Service.isConnected.mockReturnValue(false);
    RiskProfile.toRuntimeSettings.mockReturnValue({
      profile: {}, maxRiskPerTrade: 0.001, maxDailyLoss: 0.05, maxDrawdown: 0.1,
      maxConcurrentPositions: 5, maxPositionsPerSymbol: 2, allowAggressiveMinLot: false,
    });
    const result = await riskManager.validateTrade({
      source: 'symbolCustom', symbol: 'XAUUSD', signal: 'BUY', confidence: 1,
      entryPrice: 2000, sl: 1995, tp: 2010, riskConfig: { maxRiskPerTradePct: 0.25 },
    }, { ...TEST_ACCOUNT, balance: 10000, equity: 10000 });
    expect(result).toMatchObject({ allowed: true, lotSize: 0.02 });
    expect(result.effectiveRiskPercent).toBeCloseTo(0.001);
  });

  test.each([null, undefined])('an unset SymbolCustom cap %p preserves the instrument default', async (cap) => {
    mt5Service.isConnected.mockReturnValue(false);
    const result = await riskManager.validateTrade({
      source: 'symbolCustom', symbol: 'XAUUSD', signal: 'BUY', confidence: 1,
      entryPrice: 2000, sl: 1995, tp: 2010, riskConfig: { maxRiskPerTradePct: cap },
    }, { ...TEST_ACCOUNT, balance: 10000, equity: 10000 });
    expect(result).toMatchObject({ allowed: true, lotSize: 0.3 });
    expect(result.effectiveRiskPercent).toBeCloseTo(0.015);
  });

  test.each([0, -0.25, Infinity, NaN, 'invalid', '', true, {}, [], [0.25]])(
    'an invalid explicit SymbolCustom cap %p cannot authorize a minimum lot', async (cap) => {
      mt5Service.isConnected.mockReturnValue(false);
      const settings = RiskProfile.toRuntimeSettings();
      RiskProfile.toRuntimeSettings.mockReturnValue({ ...settings, allowAggressiveMinLot: true });
      const result = await riskManager.validateTrade({
        source: 'symbolCustom', symbol: 'XAUUSD', signal: 'BUY', confidence: 1,
        entryPrice: 2000, sl: 1995, tp: 2010, riskConfig: { maxRiskPerTradePct: cap },
      }, { ...TEST_ACCOUNT, balance: 10000, equity: 10000 });
      expect(result).toMatchObject({ allowed: false, lotSize: 0, reasonCode: 'INVALID_RISK_BUDGET' });
    }
  );

  test.each([0, -100, Infinity, NaN])('sizing cannot turn balance %p into an aggressive minimum lot', (balance) => {
    const instrument = require('../src/config/instruments').getInstrument('XAUUSD');
    const result = riskManager.calculateLotSizeDetails({
      symbol: 'XAUUSD', signal: 'BUY', entryPrice: 2000, sl: 1995,
    }, instrument, balance, { maxRiskPerTrade: 0.01, allowAggressiveMinLot: true });
    expect(result).toMatchObject({ allowed: false, finalLotSize: 0, overrideApplied: false, reasonCode: 'INVALID_RISK_BUDGET' });
  });

  test.each([0, -0.01, Infinity, NaN])('sizing cannot turn profile risk %p into a minimum lot', (maxRiskPerTrade) => {
    const instrument = require('../src/config/instruments').getInstrument('XAUUSD');
    const result = riskManager.calculateLotSizeDetails({
      symbol: 'XAUUSD', signal: 'BUY', entryPrice: 2000, sl: 1995,
    }, instrument, 10000, { maxRiskPerTrade, allowAggressiveMinLot: true });
    expect(result).toMatchObject({ allowed: false, finalLotSize: 0, overrideApplied: false, reasonCode: 'INVALID_RISK_BUDGET' });
  });

  test.each(['live', 'paper'])('%s rejects an exact broker loss above the sized budget', async (scope) => {
    mt5Service.isConnected.mockReturnValue(true);
    mt5Service.getResolvedSymbolInfo.mockResolvedValue({ volumeMin: 0.01, volumeStep: 0.01 });
    mt5Service.calculateOrderProfit.mockImplementation(async (symbol, type, volume) => ({
      symbol, type, volume, profit: volume === 0.01 ? -5 : -200,
    }));
    const result = await riskManager.validateTrade({
      source: 'symbolCustom', symbol: 'XAUUSD', signal: 'BUY', confidence: 1,
      entryPrice: 2000, sl: 1995, tp: 2010, riskConfig: { maxRiskPerTradePct: 0.25 },
    }, { ...TEST_ACCOUNT, balance: 10000, equity: 10000 }, { scope, tradingEnabled: true });
    expect(result).toMatchObject({ allowed: false, lotSize: 0, reasonCode: 'RISK_BUDGET_EXCEEDED' });
  });

  test('resetAccountState clears paper losses and resets peak balance/equity', async () => {
    const createdAt = new Date('2026-06-28T00:00:00.000Z');
    riskManager.stateByScope.set('paper:' + TEST_ACCOUNT_KEY, {
      version: 'account_risk_state_v1', scope: 'paper', accountKey: TEST_ACCOUNT_KEY, currency: 'USD',
      dailyLossTracker: { '2026-06-28': 350 },
      peakBalance: 12000,
      peakEquity: 11800,
      createdAt,
      loaded: true,
    });

    const result = await riskManager.resetAccountState({
      ...TEST_ACCOUNT,
      balance: 50000,
      equity: 49900,
    }, 'paper');

    expect(result).toEqual({
      peakBalance: 50000,
      peakEquity: 49900,
      todayLoss: 0,
    });
    expect(riskStateDb.update).toHaveBeenCalledWith(
      { _id: 'paper:' + TEST_ACCOUNT_KEY },
      expect.objectContaining({
        _id: 'paper:' + TEST_ACCOUNT_KEY,
        scope: 'paper',
        dailyLossTracker: {},
        peakBalance: 50000,
        peakEquity: 49900,
        createdAt,
      }),
      { upsert: true }
    );
  });
});
