jest.mock('../src/config/db', () => ({ backtestsDb: {} }));
jest.mock('../src/config/instruments', () => ({
  getInstrument: () => ({ symbol: 'EURUSD', pipSize: 1, pipValue: 1, point: 0.1,
    contractSize: 1, minLot: 0.01, maxLot: 100, lotStep: 0.01, spread: 0,
    historicalPriceBasis: 'bid', timeframe: '1h', higherTimeframe: '4h', entryTimeframe: null,
    riskParams: { riskPercent: 0.01, slMultiplier: 1, tpMultiplier: 2 } }),
}));
jest.mock('../src/config/strategyExecution', () => ({
  getStrategyExecutionConfig: jest.fn(() => ({ timeframe: '1h', higherTimeframe: '4h', entryTimeframe: null })),
  getForcedTimeframeExecutionConfig: (_s, _t, timeframe) => ({ timeframe, higherTimeframe: '4h', entryTimeframe: null }),
}));

const engine = require('../src/services/backtestEngine');
const { runSharedPortfolioBacktest } = require('../src/services/sharedPortfolioBacktest');
const MeanReversion = require('../src/strategies/MeanReversionStrategy');
const origin = Date.parse('2025-01-01T00:00:00Z');
const iso = h => new Date(origin + h * 3600000).toISOString();
const bars = () => Array.from({ length: 320 }, (_, i) => ({
  time: iso(i), open: 100, high: 100.5, low: 99.5, close: 100, spread: 0, volume: 100,
}));
const plan = extra => ({ breakeven: { enabled: false }, trailing: { enabled: false },
  partials: [], timeExit: null, ...extra });
const costs = { spreadPips: 0, slippagePips: 0 };
const policy = { minExecutionScore: 0, duplicateEntryWindowBars: 0, cooldownBarsAfterLoss: 0 };

function setup(exitPlan, side = 'BUY', evaluateExit = () => null) {
  const strategy = { analyze: history => history.at(-1).time === iso(250)
    ? { signal: side, sl: side === 'BUY' ? 90 : 110, tp: side === 'BUY' ? 150 : 50,
      confidence: 1, exitPlan } : { signal: 'NONE' }, evaluateExit };
  jest.spyOn(engine, '_createStrategy').mockReturnValue(strategy);
  jest.spyOn(engine, '_buildIndicators').mockImplementation(candles => ({
    atr: candles.map(() => 1), rsi: candles.map(() => 60),
    bollingerBands: candles.map(() => ({ middle: 103, upper: 110, lower: 90 })),
  }));
  return strategy;
}
async function run(kind, candles, options = {}) {
  if (kind === 'single') return engine.simulate({ symbol: 'EURUSD', strategyType: 'MeanReversion',
    timeframe: '1h', candles, initialBalance: 1000, tradeStartTime: iso(250),
    executionPolicy: policy, costModel: costs, ...options });
  return runSharedPortfolioBacktest({ combinations: [{ symbol: 'EURUSD', strategy: 'MeanReversion' }],
    initialBalance: 1000, start: iso(250), endExclusive: iso(candles.length), costModel: costs,
    fetchCandles: async (_s, _tf, role) => ({ candles: role === 'primary' ? candles : [], inRangeCandles: candles.slice(250) }),
    ...options });
}
afterEach(() => jest.restoreAllMocks());
beforeEach(() => require('../src/config/strategyExecution').getStrategyExecutionConfig
  .mockReturnValue({ timeframe: '1h', higherTimeframe: '4h', entryTimeframe: null }));

describe.each(['single', 'shared'])('%s core exit lifecycle', kind => {
  test('time exit uses first eligible open before that bars later stop', async () => {
    setup(plan({ timeExit: { maxHoldMinutes: 60, reason: 'FROZEN_TIMEOUT' } }));
    const candles = bars();
    candles[252] = { ...candles[252], open: 103, close: 104, high: 110, low: 80 };
    const result = await run(kind, candles);
    expect(result.trades).toHaveLength(1);
    expect(result.trades[0]).toMatchObject({ exitTime: iso(252), exitPrice: 103, exitReason: 'FROZEN_TIMEOUT' });
  });

  test.each(['BUY', 'SELL'])('%s partial fills at next open with costs, once, and reconciles lifecycle cash', async side => {
    setup(plan({ partials: [{ atProfitAtr: 1, closeFraction: 0.5, label: 'half' }] }), side);
    const candles = bars();
    const sign = side === 'BUY' ? 1 : -1;
    candles[251] = { ...candles[251], close: 100 + 3 * sign, high: 104, low: 96 };
    candles[252] = { ...candles[252], open: 100 + 5 * sign, close: 100 + 5 * sign, high: 106, low: 94 };
    const result = await run(kind, candles, { costModel: { ...costs, slippagePips: 0.2,
      commissionPerLot: 2, commissionPerSide: true, fixedFeePerTrade: 3,
      swapLongPerLotPerDay: -0.5, swapShortPerLotPerDay: -0.5 } });
    const trade = result.trades[0];
    expect(trade.partialFills).toHaveLength(1);
    const partial = trade.partialFills[0];
    expect(partial).toMatchObject({ time: iso(252), decisionTime: iso(252), exitPrice: 100 + 4.8 * sign });
    expect(partial.lotSize + trade.remainingLotSize).toBeCloseTo(trade.lotSize, 10);
    expect(trade.commission).toBeCloseTo(-4 * trade.lotSize, 2);
    expect(trade.fee).toBe(-3);
    expect(trade.profitLoss).toBeCloseTo(partial.profitLoss + trade.settlementPnl, 8);
    const final = result.finalBalance ?? result.summary.finalBalance;
    expect(final).toBeCloseTo(1000 + trade.profitLoss, 8);
    expect(result.equityCurve.at(-1).equity).toBeCloseTo(final, 8);
  });

  test('partial requires a closed decision and does not fill at an intrabar high', async () => {
    setup(plan({ partials: [{ atProfitAtr: 2, closeFraction: 0.5 }] }));
    const candles = bars();
    candles[251].high = 108;
    const trade = (await run(kind, candles)).trades[0];
    expect(trade.partialFills).toEqual([]);
  });

  test('minimum lot cannot produce a fictional sub-minimum partial', async () => {
    setup(plan({ partials: [{ atProfitAtr: 1, closeFraction: 0.5 }] }));
    const candles = bars();
    candles[251].high = 104;
    candles[251].close = 103;
    const result = await run(kind, candles, { initialBalance: 1 });
    expect(result.trades[0].partialFills).toEqual([]);
    expect(result.trades[0].managementEvents).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'PARTIAL_TP', status: 'SKIPPED', reason: 'MIN_LOT_OR_REMAINDER' }),
    ]));
  });

  test('multiple partial triggers conserve original volume and only charge one fixed fee', async () => {
    setup(plan({ partials: [{ atProfitAtr: 1, closeFraction: 0.25 }, { atProfitAtr: 2, closeFraction: 0.25 }] }));
    const candles = bars();
    candles[251] = { ...candles[251], high: 104, close: 103 };
    candles[252] = { ...candles[252], open: 105, high: 106, close: 105 };
    const result = await run(kind, candles, { costModel: { ...costs, fixedFeePerTrade: 4 } });
    const trade = result.trades[0];
    expect(trade.partialFills).toHaveLength(2);
    expect(trade.partialFills.reduce((sum, x) => sum + x.lotSize, trade.remainingLotSize)).toBeCloseTo(trade.lotSize, 10);
    expect(trade.fee).toBe(-4);
    expect(trade.profitLoss).toBeCloseTo(trade.partialFills.reduce((sum, x) => sum + x.profitLoss, trade.settlementPnl), 8);
    expect(result.finalBalance ?? result.summary.finalBalance).toBeCloseTo(1000 + trade.profitLoss, 8);
  });

  test('an observed gap stop cancels pending partials before cash is credited', async () => {
    setup(plan({ partials: [{ atProfitAtr: 1, closeFraction: 0.5 }] }));
    const candles = bars();
    candles[251] = { ...candles[251], high: 104, close: 103 };
    candles[252] = { ...candles[252], open: 85, high: 100, low: 80 };
    const trade = (await run(kind, candles)).trades[0];
    expect(trade.partialFills).toHaveLength(0);
    expect(trade.exitPrice).toBe(85);
    expect(trade.exitReason).toBe('INITIAL_SL_HIT');
  });

  test('stop confirmed at the close cannot trigger against the earlier low', async () => {
    setup(plan({ breakeven: { enabled: true, triggerAtrMultiple: 1, includeSpreadCompensation: false } }));
    const candles = bars();
    candles[251] = { ...candles[251], high: 104, low: 95, close: 103 };
    candles[252] = { ...candles[252], open: 103, high: 104, low: 99, close: 100 };
    const trade = (await run(kind, candles)).trades[0];
    expect(trade.exitTime).toBe(iso(252));
    expect(trade.exitPrice).toBe(100);
    expect(trade.breakevenActivated).toBe(true);
  });

  test('adaptive evaluation sees closed history and can shorten the frozen timeout', async () => {
    const hook = jest.fn((position, context) => {
      expect(Date.parse(context.candles.at(-1).time) + 3600000).toBeLessThanOrEqual(context.nowMs);
      expect(context.indicators.atr.length).toBeLessThanOrEqual(context.candles.length);
      return { timeExit: { maxHoldMinutes: 60, reason: 'ADAPTIVE_TIMEOUT' } };
    });
    setup(plan({ timeExit: { maxHoldMinutes: 1440 }, adaptiveEvaluator: 'MeanReversion' }), 'BUY', hook);
    const trade = (await run(kind, bars())).trades[0];
    expect(hook).toHaveBeenCalled();
    expect(trade.exitReason).toBe('ADAPTIVE_TIMEOUT');
    expect(trade.exitTime).toBe(iso(252));
    expect(trade.exitPlanSnapshot.timeExit.maxHoldMinutes).toBe(1440);
  });

  test('actual MeanReversion adaptive rule applies the four-hour RSI timeout', async () => {
    const real = new MeanReversion();
    setup(real.buildExitPlan(), 'BUY', real.evaluateExit.bind(real));
    const trade = (await run(kind, bars())).trades[0];
    expect(trade.exitReason).toBe('MR_RSI_EXHAUSTED');
    expect(trade.exitTime).toBe(iso(255));
  });

  test('invalid configured exit plan rejects instead of silently replacing the strategy', async () => {
    setup(plan({ timeExit: { maxHoldMinutes: -1 } }));
    await expect(run(kind, bars())).rejects.toThrow();
  });

  test('unimplemented strategy-specific exit fields fail explicitly instead of disappearing', async () => {
    setup(plan({ noProgressExitMinutes: 30, minProgressAtr: 0.4 }));
    await expect(run(kind, bars())).rejects.toThrow('CORE_EXIT_PLAN_UNSUPPORTED: noProgressExitMinutes');
  });

  test('adaptive evaluator errors fail the simulation rather than produce a certified result', async () => {
    setup(plan({ adaptiveEvaluator: 'MeanReversion' }), 'BUY', () => { throw new Error('adaptive unavailable'); });
    await expect(run(kind, bars())).rejects.toThrow('adaptive unavailable');
  });
});

test.each(['baseline', 'stress', 'severe'])('%s complete exit lifecycle has single/shared cash parity', async costScenario => {
  setup(plan({ partials: [{ atProfitAtr: 1, closeFraction: 0.5 }], timeExit: { maxHoldMinutes: 180 } }));
  const candles = bars();
  for (let i = 251; i < 260; i++) candles[i] = { ...candles[i], open: 103, high: 105, close: 104 };
  const options = { costScenario, costModel: { ...costs, commissionPerLot: 1, fixedFeePerTrade: 2 } };
  const a = (await run('single', candles, options)).trades[0];
  const b = (await run('shared', candles, options)).trades[0];
  expect(a.partialFills.length).toBeGreaterThan(0);
  for (const key of ['entryTime', 'exitTime', 'entryPrice', 'exitPrice', 'exitReason', 'lotSize',
    'remainingLotSize', 'grossProfitLoss', 'commission', 'swap', 'fee', 'profitLoss', 'settlementPnl']) {
    expect(b[key]).toEqual(a[key]);
  }
  expect(b.partialFills).toEqual(a.partialFills);
});

test('15-minute execution bars apply 1-hour closed decisions without seeing the unfinished hour', async () => {
  const execution = { timeframe: '1h', higherTimeframe: '4h', entryTimeframe: '15m' };
  require('../src/config/strategyExecution').getStrategyExecutionConfig.mockReturnValue(execution);
  const hook = jest.fn((_position, context) => {
    expect(context.nowMs).toBe(Date.parse(context.candles.at(-1).time) + 3600000);
    return null;
  });
  setup(plan({ partials: [{ atProfitAtr: 1, closeFraction: 0.5 }], timeExit: { maxHoldMinutes: 90 } }), 'BUY', hook);
  const primary = bars();
  primary[251] = { ...primary[251], high: 104, close: 103 };
  const lower = Array.from({ length: primary.length * 4 }, (_, i) => ({
    time: iso(i / 4), open: 100, high: 101, low: 99, close: 100, spread: 0,
  }));
  lower[251 * 4 + 3] = { ...lower[251 * 4 + 3], high: 104, close: 103 };
  lower[252 * 4] = { ...lower[252 * 4], open: 105, high: 106, close: 105 };
  const one = await run('single', primary, { lowerTfCandles: lower, executionConfigOverride: execution });
  const shared = await run('shared', primary, { fetchCandles: async (_s, _tf, role) => ({
    candles: role === 'primary' ? primary : role === 'entry' ? lower : [], inRangeCandles: primary.slice(250),
  }) });
  for (const result of [one, shared]) {
    const trade = result.trades[0];
    expect(trade.partialFills).toHaveLength(1);
    expect(trade.partialFills[0]).toMatchObject({ time: iso(252), exitPrice: 105 });
    expect(trade.exitTime).toBe(iso(252.5));
    expect(trade.exitReason).toBe('TIME_EXIT');
  }
  expect(shared.trades[0].profitLoss).toBe(one.trades[0].profitLoss);
  expect(hook).toHaveBeenCalled();
});
