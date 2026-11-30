jest.mock('../src/services/backtestEngine', () => ({
  _buildTradingInstrument: jest.fn(),
  _createStrategy: jest.fn(),
  _buildIndicators: jest.fn(),
  _prepareIndicatorSeries: jest.fn(),
  _buildVolumeFeatureSeries: jest.fn(),
  _strategyNeedsEntryIndicators: jest.fn(),
  _createRollingArrayWindowState: jest.fn(),
  _createRollingIndicatorWindowState: jest.fn(),
  _advanceRollingArrayWindowState: jest.fn(),
  _advanceRollingIndicatorWindowState: jest.fn(),
  _buildHigherTimeframeTrendSeries: jest.fn(),
  _sliceIndicatorWindow: jest.fn(),
  _applyHigherTimeframeTrend: jest.fn(),
  _checkSlTp: jest.fn(),
  _simulateTrailingStop: jest.fn(),
  _resolveBacktestExitPlan: jest.fn(),
  _closeTrade: jest.fn(),
}));

jest.mock('../src/services/breakevenService', () => {
  const actual = jest.requireActual('../src/services/breakevenService');
  return {
    ...actual,
    getDefaultBreakevenConfig: jest.fn(),
    normalizeBreakevenConfig: jest.fn(),
    DEFAULT_BREAKEVEN_CONFIG: {},
  };
});

jest.mock('../src/config/instruments', () => ({
  getInstrument: jest.fn(),
}));

jest.mock('../src/config/strategyParameters', () => ({
  resolveStrategyParameters: jest.fn(),
}));

jest.mock('../src/config/strategyExecution', () => ({
  getStrategyExecutionConfig: jest.fn(),
  getForcedTimeframeExecutionConfig: jest.fn(),
}));

const backtestEngine = require('../src/services/backtestEngine');
const breakevenService = require('../src/services/breakevenService');
const { getInstrument } = require('../src/config/instruments');
const { resolveStrategyParameters } = require('../src/config/strategyParameters');
const { getStrategyExecutionConfig } = require('../src/config/strategyExecution');
const { runSharedPortfolioBacktest } = require('../src/services/sharedPortfolioBacktest');

function createCandles() {
  const startMs = new Date('2025-01-01T00:00:00.000Z').getTime();
  const stepMs = 60 * 60 * 1000;

  return Array.from({ length: 320 }, (_, index) => {
    let open = 100;
    let close = 100;

    if (index >= 251) {
      open = 100 - (index - 251);
      close = 99 - (index - 251);
    }

    return {
      time: new Date(startMs + index * stepMs).toISOString(),
      open,
      high: Math.max(open, close),
      low: Math.min(open, close),
      close,
      tickVolume: 1000,
      spread: 0,
      volume: 1000,
    };
  });
}

function createFetchCandles(candles) {
  return jest.fn(async () => ({
    candles,
    inRangeCandles: candles,
  }));
}

function createSymbolCustomCandles() {
  const startMs = new Date('2025-02-01T00:00:00.000Z').getTime();
  return [100, 100, 120, 100, 120].map((close, index) => ({
    time: new Date(startMs + index * 60 * 1000).toISOString(),
    open: close,
    high: close,
    low: close,
    close,
    volume: 1000,
  }));
}

function createUs30BidCandles(bars, startIso = '2025-02-10T00:00:00.000Z') {
  const startMs = new Date(startIso).getTime();
  return bars.map((bar, index) => ({
    time: new Date(startMs + index * 60 * 1000).toISOString(),
    open: bar.open,
    high: bar.high ?? bar.open,
    low: bar.low ?? bar.open,
    close: bar.close ?? bar.open,
    spread: 20,
    volume: 1000,
  }));
}

async function runUs30SymbolCustomScenario({
  candles,
  logic,
  ruinThreshold = 0,
  initialBalance = 1000,
} = {}) {
  getInstrument.mockReturnValue({
    symbol: 'US30',
    point: 0.01,
    pipSize: 0.01,
    tickSize: 0.01,
    tickValue: 1,
    contractSize: 1,
    minLot: 0.1,
    maxLot: 100,
    lotStep: 0.1,
    historicalPriceBasis: 'bid',
    riskParams: { riskPercent: 1 },
  });
  return runSharedPortfolioBacktest({
    combinations: [{
      source: 'symbolCustom',
      symbol: 'US30',
      strategy: 'US30_SHARED_PARITY',
      symbolCustomId: 'us30-shared-parity',
      symbolCustomName: 'US30_SHARED_PARITY',
      logicName: 'US30_SHARED_PARITY_LOGIC',
      logic,
      symbolCustom: {
        _id: 'us30-shared-parity',
        symbol: 'US30',
        symbolCustomName: 'US30_SHARED_PARITY',
        logicName: 'US30_SHARED_PARITY_LOGIC',
        paperEnabled: true,
        timeframes: { setupTimeframe: '1m', entryTimeframe: '1m', higherTimeframe: '1m' },
        parameters: {},
        riskConfig: { maxRiskPerTradePct: 1 },
      },
    }],
    initialBalance,
    ruinThreshold,
    start: candles[0].time,
    endExclusive: new Date(new Date(candles[candles.length - 1].time).getTime() + 60 * 1000).toISOString(),
    fetchCandles: jest.fn(),
    fetchSymbolCustomCandles: jest.fn(async () => ({
      setup: candles,
      entry: candles,
      higher: candles,
    })),
    maxConcurrentPositions: 1,
    costModel: { spread: 0, commissionPerTrade: 0, slippage: 0 },
  });
}

describe('shared portfolio ruin stop', () => {
  beforeEach(() => {
    jest.clearAllMocks();

    getInstrument.mockImplementation((symbol) => ({
      symbol,
      spread: 0,
      pipSize: 0,
    }));

    resolveStrategyParameters.mockReturnValue({});
    getStrategyExecutionConfig.mockImplementation((symbol, strategy) => ({
      symbol,
      strategy,
      timeframe: '1h',
      higherTimeframe: null,
      entryTimeframe: null,
    }));

    breakevenService.getDefaultBreakevenConfig.mockReturnValue({ enabled: false });
    breakevenService.normalizeBreakevenConfig.mockReturnValue({ enabled: false });

    backtestEngine._buildTradingInstrument.mockReturnValue({
      pipSize: 1,
      pipValue: 1,
      minLot: 1,
      lotStep: 1,
      contractSize: 20,
      riskParams: { riskPercent: 1 },
    });
    backtestEngine._buildIndicators.mockImplementation((candles) => ({
      atr: candles.map(() => 1),
    }));
    backtestEngine._prepareIndicatorSeries.mockImplementation((indicators) => indicators);
    backtestEngine._buildVolumeFeatureSeries.mockReturnValue(null);
    backtestEngine._strategyNeedsEntryIndicators.mockReturnValue(false);
    backtestEngine._createRollingArrayWindowState.mockImplementation((candles) => ({ candles }));
    backtestEngine._createRollingIndicatorWindowState.mockImplementation((indicators) => ({ indicators }));
    backtestEngine._advanceRollingArrayWindowState.mockImplementation((state, barIdx) => (
      state && state.candles ? state.candles.slice(0, barIdx + 1) : []
    ));
    backtestEngine._advanceRollingIndicatorWindowState.mockImplementation((state, barIdx) => {
      const ind = state && state.indicators ? state.indicators : {};
      const out = {};
      Object.keys(ind).forEach((key) => {
        out[key] = Array.isArray(ind[key]) ? ind[key].slice(0, barIdx + 1) : ind[key];
      });
      return out;
    });
    backtestEngine._buildHigherTimeframeTrendSeries.mockReturnValue(null);
    backtestEngine._sliceIndicatorWindow.mockImplementation((indicators, _length, start, end) => ({
      atr: indicators.atr.slice(start, end),
    }));
    backtestEngine._applyHigherTimeframeTrend.mockImplementation(() => {});
    backtestEngine._checkSlTp.mockReturnValue(null);
    backtestEngine._simulateTrailingStop.mockReturnValue({ updated: false });
    backtestEngine._resolveBacktestExitPlan.mockReturnValue({
      breakeven: { enabled: false }, trailing: { enabled: false },
      partials: [], timeExit: null, adaptiveEvaluator: null,
    });
    backtestEngine._closeTrade.mockImplementation((position, exitPrice, reason, exitTime, tradingInstrument) => ({
      ...position,
      exitPrice,
      exitTime,
      reason,
      profitLoss: (position.type === 'BUY'
        ? exitPrice - position.entryPrice
        : position.entryPrice - exitPrice) * position.lotSize * tradingInstrument.contractSize,
    }));
    backtestEngine._createStrategy.mockImplementation(() => {
      let signaled = false;
      return {
        analyze() {
          if (signaled) {
            return { signal: 'NONE' };
          }
          signaled = true;
          return {
            signal: 'BUY',
            sl: 50,
            tp: 150,
            confidence: 1,
            reason: 'test-entry',
            indicatorsSnapshot: null,
          };
        },
      };
    });
  });

  test('triggers bust, force-closes open positions, and stops the event loop early', async () => {
    const candles = createCandles();
    const result = await runSharedPortfolioBacktest({
      combinations: [
        { symbol: 'EURUSD', strategy: 'TrendFollowing' },
        { symbol: 'USDJPY', strategy: 'Momentum' },
      ],
      initialBalance: 100,
      ruinThreshold: 0,
      start: candles[0].time,
      endExclusive: new Date(new Date(candles[candles.length - 1].time).getTime() + 60 * 60 * 1000).toISOString(),
      fetchCandles: createFetchCandles(candles),
      storedParametersByStrategy: new Map(),
      breakevenByStrategy: new Map(),
    });

    expect(result.bust).toEqual(expect.objectContaining({
      triggered: true,
      reason: 'RUIN_EQUITY',
    }));
    expect(result.bust.forcedCloseCount).toBeGreaterThanOrEqual(2);
    expect(result.bust.remainingEventsSkipped).toBeGreaterThan(0);
    expect(result.trades.filter((trade) => trade.reason === 'BUST')).toHaveLength(2);

    const lastEquityPoint = result.equityCurve[result.equityCurve.length - 1];
    expect(new Date(lastEquityPoint.time).getTime()).toBeLessThan(new Date(candles[candles.length - 1].time).getTime());
  });

  test('higher ruin thresholds trigger earlier than zero', async () => {
    const candles = createCandles();
    const baseArgs = {
      combinations: [
        { symbol: 'EURUSD', strategy: 'TrendFollowing' },
        { symbol: 'USDJPY', strategy: 'Momentum' },
      ],
      initialBalance: 100,
      start: candles[0].time,
      endExclusive: new Date(new Date(candles[candles.length - 1].time).getTime() + 60 * 60 * 1000).toISOString(),
      fetchCandles: createFetchCandles(candles),
      storedParametersByStrategy: new Map(),
      breakevenByStrategy: new Map(),
    };

    const bustAtZero = await runSharedPortfolioBacktest({
      ...baseArgs,
      ruinThreshold: 0,
    });
    const bustAtHalf = await runSharedPortfolioBacktest({
      ...baseArgs,
      ruinThreshold: 50,
    });

    expect(bustAtZero.bust.triggered).toBe(true);
    expect(bustAtHalf.bust.triggered).toBe(true);
    expect(new Date(bustAtHalf.bust.time).getTime()).toBeLessThan(new Date(bustAtZero.bust.time).getTime());
  });

  test('applies request cost model to shared portfolio trade closes', async () => {
    const candles = createCandles().map((candle) => ({
      ...candle,
      open: 100,
      high: 100,
      low: 100,
      close: 100,
    }));
    backtestEngine._buildTradingInstrument.mockReturnValue({
      pipSize: 1,
      pipValue: 1,
      minLot: 1,
      maxLot: 1,
      lotStep: 1,
      contractSize: 20,
      riskParams: { riskPercent: 1 },
    });
    backtestEngine._closeTrade.mockImplementation((position, exitPrice, reason, exitTime, tradingInstrument) => {
      const grossProfitLoss = (position.type === 'BUY'
        ? exitPrice - position.entryPrice
        : position.entryPrice - exitPrice) * position.lotSize * tradingInstrument.contractSize;
      const commission = position.costModel
        ? -Math.abs(Number(position.costModel.commissionPerLot || 0)) * position.lotSize
        : 0;
      const fee = position.costModel
        ? -Math.abs(Number(position.costModel.fixedFeePerTrade || 0))
        : 0;
      return {
        ...position,
        exitPrice,
        exitTime,
        reason,
        grossProfitLoss,
        commission,
        swap: 0,
        fee,
        profitLoss: grossProfitLoss + commission + fee,
        costModelUsed: position.costModelSources || ['default'],
      };
    });

    const result = await runSharedPortfolioBacktest({
      combinations: [
        { symbol: 'EURUSD', strategy: 'TrendFollowing' },
      ],
      initialBalance: 10000,
      ruinThreshold: 0,
      start: candles[0].time,
      endExclusive: new Date(new Date(candles[candles.length - 1].time).getTime() + 60 * 60 * 1000).toISOString(),
      fetchCandles: createFetchCandles(candles),
      costModel: { commissionPerLot: 7, fixedFeePerTrade: 0.5, slippagePips: 0 },
    });

    expect(backtestEngine._closeTrade).toHaveBeenCalledWith(
      expect.objectContaining({
        costModel: expect.objectContaining({ commissionPerLot: 7, fixedFeePerTrade: 0.5 }),
        costModelSources: expect.arrayContaining(['request']),
      }),
      expect.any(Number),
      expect.any(String),
      expect.any(String),
      expect.any(Object)
    );
    expect(result.summary.totalCommission).toBe(-7);
    expect(result.summary.totalFees).toBe(-0.5);
    expect(result.summary.totalTradingCosts).toBe(-7.5);
    expect(result.combinationsUsed[0].costModelUsed.sources).toEqual(expect.arrayContaining(['request']));
    expect(result.trades[0].costModelUsed).toEqual(expect.arrayContaining(['request']));
  });

  test('settles SymbolCustom partial profit once in shared balance before breakeven exit', async () => {
    const startMs = new Date('2025-02-02T00:00:00.000Z').getTime();
    const prices = [
      { open: 100, high: 100, low: 100, close: 100 },
      { open: 100, high: 114, low: 100, close: 114 },
      { open: 114, high: 116, low: 113, close: 116 },
      { open: 116, high: 116, low: 99, close: 100 },
    ];
    const candles = prices.map((bar, index) => ({
      ...bar,
      time: new Date(startMs + index * 60 * 1000).toISOString(),
      volume: 1000,
    }));
    const exitPlan = {
      partials: [{ atProfitAtr: 1.3, closeFraction: 0.4, label: 'clear_move' }],
      breakeven: {
        enabled: true,
        triggerAtrMultiple: 1.6,
        includeSpreadCompensation: false,
        extraBufferPips: 0,
      },
      trailing: { enabled: false },
      timeExit: { maxHoldMinutes: 720, reason: 'TEST_TIME_EXIT' },
      adaptiveEvaluator: null,
    };
    const logic = {
      analyze: jest.fn(async (context) => (context.currentIndex === 0
        ? {
            signal: 'BUY',
            confidence: 0.8,
            sl: 90,
            tp: 200,
            indicatorsSnapshot: { atr: 10 },
            effectiveExitPlan: exitPlan,
            requireNewStructureForProtection: false,
          }
        : { signal: 'NONE' })),
    };

    const result = await runSharedPortfolioBacktest({
      combinations: [{
        source: 'symbolCustom',
        symbol: 'NAS100',
        strategy: 'NAS100_MANAGED',
        symbolCustomId: 'nas-managed',
        symbolCustomName: 'NAS100_MANAGED',
        logicName: 'NAS100_MANAGED_LOGIC',
        logic,
        symbolCustom: {
          _id: 'nas-managed',
          symbol: 'NAS100',
          symbolCustomName: 'NAS100_MANAGED',
          logicName: 'NAS100_MANAGED_LOGIC',
          paperEnabled: true,
          timeframes: { setupTimeframe: '1m', entryTimeframe: '1m', higherTimeframe: '1m' },
          parameters: {},
          riskConfig: { maxRiskPerTradePct: 1 },
        },
      }],
      initialBalance: 1000,
      ruinThreshold: 0,
      start: candles[0].time,
      endExclusive: new Date(startMs + candles.length * 60 * 1000).toISOString(),
      fetchCandles: jest.fn(),
      fetchSymbolCustomCandles: jest.fn(async () => ({
        setup: candles,
        entry: candles,
        higher: candles,
      })),
      maxConcurrentPositions: 1,
    });

    expect(result.trades).toHaveLength(1);
    expect(result.trades[0].exitReason).toBe('BREAKEVEN_SL_HIT');
    expect(result.trades[0].profitLoss).toBeCloseTo(5.6, 8);
    expect(result.trades[0].managementEvents.map((event) => event.type)).toEqual(
      expect.arrayContaining(['PARTIAL_TP', 'BREAKEVEN_SET'])
    );
    expect(result.finalBalance).toBeCloseTo(1005.6, 8);
    expect(result.equityCurve[result.equityCurve.length - 1].balance).toBeCloseTo(1005.6, 8);
  });

  test('marks open SymbolCustom broker-lot positions to market with instrument contract value', async () => {
    getInstrument.mockImplementation((symbol) => (symbol === 'XAUUSD'
      ? {
          symbol: 'XAUUSD',
          spread: 0,
          pipSize: 0.01,
          pipValue: 1,
          contractSize: 100,
          minLot: 0.01,
          lotStep: 0.01,
          riskParams: { riskPercent: 0.01 },
        }
      : {
          symbol,
          spread: 0,
          pipSize: 0,
        }));

    const startMs = new Date('2025-02-03T00:00:00.000Z').getTime();
    const candles = [2000, 2000, 2005].map((close, index) => ({
      time: new Date(startMs + index * 60 * 1000).toISOString(),
      open: close,
      high: close,
      low: close,
      close,
      volume: 1000,
    }));
    const logic = {
      analyze: jest.fn(async (context) => (context.currentIndex === 0
        ? {
            signal: 'BUY',
            confidence: 0.8,
            sl: 1990,
            tp: 2020,
            reason: 'xau broker-lot mtm',
          }
        : { signal: 'NONE' })),
    };

    const result = await runSharedPortfolioBacktest({
      combinations: [{
        source: 'symbolCustom',
        symbol: 'XAUUSD',
        strategy: 'XAUUSD_BROKER_LOT_MTM',
        symbolCustomId: 'xau-mtm',
        symbolCustomName: 'XAUUSD_BROKER_LOT_MTM',
        logicName: 'XAUUSD_BROKER_LOT_MTM_LOGIC',
        logic,
        symbolCustom: {
          _id: 'xau-mtm',
          symbol: 'XAUUSD',
          symbolCustomName: 'XAUUSD_BROKER_LOT_MTM',
          logicName: 'XAUUSD_BROKER_LOT_MTM_LOGIC',
          paperEnabled: true,
          timeframes: { setupTimeframe: '1m', entryTimeframe: '1m', higherTimeframe: '1m' },
          parameters: {},
          riskConfig: { maxRiskPerTradePct: 1 },
        },
      }],
      initialBalance: 500,
      ruinThreshold: 0,
      start: candles[0].time,
      endExclusive: new Date(startMs + candles.length * 60 * 1000).toISOString(),
      fetchCandles: jest.fn(),
      fetchSymbolCustomCandles: jest.fn(async () => ({
        setup: candles,
        entry: candles,
        higher: candles,
      })),
      maxConcurrentPositions: 1,
    });

    expect(result.trades).toHaveLength(1);
    expect(result.trades[0]).toEqual(expect.objectContaining({
      entryTime: candles[1].time,
      lotSize: 0.01,
      theoreticalLotSize: 0.005,
      aggressiveMinLotApplied: true,
      requestedRiskAmount: 5,
      plannedRiskAmount: 10,
      profitLoss: 5,
    }));
    expect(result.equityCurve).toEqual(expect.arrayContaining([
      expect.objectContaining({
        time: candles[2].time,
        equity: 505,
      }),
    ]));
  });

  test('runs paper SymbolCustom combinations against one shared balance with equity and balance curve points', async () => {
    getInstrument.mockImplementation((symbol) => (symbol === 'XAUUSD'
      ? {
          symbol: 'XAUUSD',
          spread: 0,
          pipSize: 0.01,
          pipValue: 1,
          contractSize: 100,
          minLot: 0.01,
          lotStep: 0.01,
          riskParams: { riskPercent: 0.01 },
        }
      : {
          symbol,
          spread: 0,
          pipSize: 0,
        }));

    const candles = createSymbolCustomCandles();
    const logicA = {
      analyze: jest.fn(async (context) => (context.currentIndex === 0
        ? { signal: 'BUY', confidence: 0.8, sl: 90, tp: 120, reason: 'custom-a' }
        : { signal: 'NONE' })),
    };
    const logicB = {
      analyze: jest.fn(async (context) => (context.currentIndex === 2
        ? { signal: 'BUY', confidence: 0.8, sl: 90, tp: 120, reason: 'custom-b' }
        : { signal: 'NONE' })),
    };

    const result = await runSharedPortfolioBacktest({
      combinations: [
        {
          source: 'symbolCustom',
          symbol: 'XAUUSD',
          strategy: 'SC_ONE',
          symbolCustomId: 'sc-1',
          symbolCustomName: 'SC_ONE',
          logicName: 'SC_ONE_LOGIC',
          logic: logicA,
          symbolCustom: {
            _id: 'sc-1',
            symbol: 'XAUUSD',
            symbolCustomName: 'SC_ONE',
            logicName: 'SC_ONE_LOGIC',
            paperEnabled: true,
            timeframes: { setupTimeframe: '1m', entryTimeframe: '1m', higherTimeframe: '1m' },
            parameters: {},
            riskConfig: { maxRiskPerTradePct: 1 },
          },
        },
        {
          source: 'symbolCustom',
          symbol: 'XAUUSD',
          strategy: 'SC_TWO',
          symbolCustomId: 'sc-2',
          symbolCustomName: 'SC_TWO',
          logicName: 'SC_TWO_LOGIC',
          logic: logicB,
          symbolCustom: {
            _id: 'sc-2',
            symbol: 'XAUUSD',
            symbolCustomName: 'SC_TWO',
            logicName: 'SC_TWO_LOGIC',
            paperEnabled: true,
            timeframes: { setupTimeframe: '1m', entryTimeframe: '1m', higherTimeframe: '1m' },
            parameters: {},
            riskConfig: { maxRiskPerTradePct: 1 },
          },
        },
      ],
      initialBalance: 1000,
      ruinThreshold: 0,
      start: candles[0].time,
      endExclusive: new Date(new Date(candles[candles.length - 1].time).getTime() + 60 * 1000).toISOString(),
      fetchCandles: jest.fn(),
      fetchSymbolCustomCandles: jest.fn(async () => ({
        setup: candles,
        entry: candles,
        higher: candles,
      })),
      maxConcurrentPositions: 2,
    });

    expect(result.trades).toHaveLength(2);
    expect(result.trades.map((trade) => trade.strategy)).toEqual(['SC_ONE', 'SC_TWO']);
    expect(result.trades[0].profitLoss).toBe(20);
    expect(result.trades[1].plannedRiskAmount).toBeCloseTo(10, 5);
    expect(result.finalBalance).toBeCloseTo(1040, 5);
    expect(result.equityCurve[0]).toEqual(expect.objectContaining({
      equity: 1000,
      balance: 1000,
    }));
    expect(result.equityCurve[result.equityCurve.length - 1]).toEqual(expect.objectContaining({
      equity: 1040,
      balance: 1040,
    }));
    expect(result.perStrategyContribution.map((item) => item.strategy).sort()).toEqual(['SC_ONE', 'SC_TWO']);
    expect(result.perSymbolContribution[0]).toEqual(expect.objectContaining({
      symbol: 'XAUUSD',
      trades: 2,
    }));
    expect(result.comboResults).toEqual([
      expect.objectContaining({ source: 'symbolCustom', strategy: 'SC_ONE', status: 'completed' }),
      expect.objectContaining({ source: 'symbolCustom', strategy: 'SC_TWO', status: 'completed' }),
    ]);
  });

  test('uses Ask-side barriers for a SELL over Bid-basis US30 candles', async () => {
    const candles = createUs30BidCandles([
      { open: 100 },
      { open: 100 },
      { open: 100, high: 100.4, low: 99.8 },
    ]);
    const logic = {
      analyze: jest.fn(async (context) => (context.currentIndex === 0
        ? { signal: 'SELL', confidence: 0.8, sl: 100.5, tp: 90, reason: 'ask barrier' }
        : { signal: 'NONE' })),
    };

    const result = await runUs30SymbolCustomScenario({ candles, logic });

    expect(result.trades).toHaveLength(1);
    expect(result.trades[0]).toEqual(expect.objectContaining({
      side: 'SELL',
      exitReason: 'INITIAL_SL_HIT',
      exitPrice: 100.5,
      exitExecution: expect.objectContaining({ quoteSide: 'ASK', spreadPrice: 0.2 }),
    }));
  });

  test('executes the exact bar-open time exit using the SELL Ask quote', async () => {
    const candles = createUs30BidCandles([
      { open: 100 },
      { open: 100 },
      { open: 99 },
      { open: 98 },
    ]);
    const exitPlan = {
      partials: [],
      breakeven: { enabled: false },
      trailing: { enabled: false },
      timeExit: { maxHoldMinutes: 1, reason: 'TEST_TIME_EXIT' },
      adaptiveEvaluator: null,
    };
    const logic = {
      analyze: jest.fn(async (context) => (context.currentIndex === 0
        ? {
            signal: 'SELL',
            confidence: 0.8,
            sl: 105,
            tp: 90,
            effectiveExitPlan: exitPlan,
            reason: 'time exit',
          }
        : { signal: 'NONE' })),
    };

    const result = await runUs30SymbolCustomScenario({ candles, logic });

    expect(result.trades).toHaveLength(1);
    expect(result.trades[0]).toEqual(expect.objectContaining({
      side: 'SELL',
      exitReason: 'TEST_TIME_EXIT',
      exitTime: candles[2].time,
      exitPrice: 99.2,
      exitExecution: expect.objectContaining({ quoteSide: 'ASK', rawPrice: 99 }),
    }));
  });

  test('executes a custom SELL CLOSE on the next bar Ask open', async () => {
    const candles = createUs30BidCandles([
      { open: 100 },
      { open: 100 },
      { open: 99 },
      { open: 98 },
    ]);
    const logic = {
      analyze: jest.fn(async (context) => {
        if (context.currentIndex === 0) {
          return { signal: 'SELL', confidence: 0.8, sl: 105, tp: 90, reason: 'entry' };
        }
        if (context.currentIndex === 1) return { signal: 'CLOSE', reason: 'custom close' };
        return { signal: 'NONE' };
      }),
    };

    const result = await runUs30SymbolCustomScenario({ candles, logic });

    expect(result.trades[0]).toEqual(expect.objectContaining({
      exitReason: 'MANUAL_CLOSE',
      exitReasonDetail: 'CUSTOM_CLOSE',
      exitTime: candles[2].time,
      exitPrice: 99.2,
      exitExecution: expect.objectContaining({ quoteSide: 'ASK', rawPrice: 99 }),
    }));
  });

  test('uses the SELL Ask quote when a shared-account ruin stop force-closes', async () => {
    const candles = createUs30BidCandles([
      { open: 100 },
      { open: 100 },
      { open: 99 },
    ]);
    const logic = {
      analyze: jest.fn(async (context) => (context.currentIndex === 0
        ? { signal: 'SELL', confidence: 0.8, sl: 100.5, tp: 90, reason: 'bust mark' }
        : { signal: 'NONE' })),
    };

    const result = await runUs30SymbolCustomScenario({
      candles,
      logic,
      ruinThreshold: 999,
    });

    expect(result.bust.triggered).toBe(true);
    expect(result.trades[0]).toEqual(expect.objectContaining({
      exitReason: 'BUST',
      exitPrice: 100.2,
    }));
  });

  test('uses Bid for BUY and Ask for SELL end-of-data exits', async () => {
    const candles = createUs30BidCandles([
      { open: 100 },
      { open: 100 },
      { open: 98 },
    ]);
    const buildLogic = (side) => ({
      analyze: jest.fn(async (context) => (context.currentIndex === 0
        ? {
            signal: side,
            confidence: 0.8,
            sl: side === 'BUY' ? 95 : 105,
            tp: side === 'BUY' ? 110 : 90,
            reason: 'end of data',
          }
        : { signal: 'NONE' })),
    });

    const sell = await runUs30SymbolCustomScenario({ candles, logic: buildLogic('SELL') });
    const buy = await runUs30SymbolCustomScenario({ candles, logic: buildLogic('BUY') });

    expect(sell.trades[0]).toEqual(expect.objectContaining({
      exitReason: 'END_OF_DATA',
      exitPrice: 98.2,
      exitExecution: expect.objectContaining({ quoteSide: 'ASK', rawPrice: 98 }),
    }));
    expect(buy.trades[0]).toEqual(expect.objectContaining({
      exitReason: 'END_OF_DATA',
      exitPrice: 98,
      exitExecution: expect.objectContaining({ quoteSide: 'BID', rawPrice: 98 }),
    }));
  });
});
