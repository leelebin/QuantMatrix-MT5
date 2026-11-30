jest.mock('../src/config/db', () => ({ backtestsDb: {} }));
jest.mock('../src/config/instruments', () => ({
  getInstrument: symbol => ({ symbol, category: 'forex', pipSize: 1, pipValue: 1, point: 0.1,
    contractSize: 1, minLot: 0.01, maxLot: 100, lotStep: 0.01, spread: 0,
    historicalPriceBasis: 'bid', timeframe: '1h', higherTimeframe: null, entryTimeframe: null,
    riskParams: { riskPercent: 0.01, slMultiplier: 1, tpMultiplier: 2 } }),
}));
jest.mock('../src/config/strategyExecution', () => ({
  getStrategyExecutionConfig: () => ({ timeframe: '1h', higherTimeframe: null, entryTimeframe: null }),
  getForcedTimeframeExecutionConfig: (_s, _t, timeframe) => ({ timeframe, higherTimeframe: null, entryTimeframe: null }),
}));

const engine = require('../src/services/backtestEngine');
const { runSharedPortfolioBacktest } = require('../src/services/sharedPortfolioBacktest');
const origin = Date.parse('2025-01-01T00:00:00Z');
const iso = hour => new Date(origin + hour * 3600000).toISOString();
const bars = () => Array.from({ length: 320 }, (_, i) => ({
  time: iso(i), open: 100, high: 100.5, low: 99.5, close: 100, spread: 0, volume: 100,
}));
const costs = { spreadPips: 0, slippagePips: 0 };
const exitPlan = { breakeven: { enabled: false }, trailing: { enabled: false }, partials: [], timeExit: null };
const signal = (extra = {}) => ({ signal: 'BUY', confidence: 0.9, sl: 90, tp: 110, exitPlan, ...extra });

function setup(analyze, evaluateExit = () => null) {
  jest.spyOn(engine, '_createStrategy').mockImplementation(strategyType => ({
    analyze: (history, indicators, instrument) => analyze(history, instrument, strategyType),
    evaluateExit,
  }));
  jest.spyOn(engine, '_buildIndicators').mockImplementation(candles => ({ atr: candles.map(() => 1) }));
}
async function run(kind, candles, policy, options = {}) {
  const instances = new Map([['EURUSD:Momentum', { executionPolicy: policy }]]);
  if (kind === 'single') return engine.simulate({ symbol: 'EURUSD', strategyType: 'Momentum',
    timeframe: '1h', candles, initialBalance: 1000, tradeStartTime: iso(250),
    executionPolicy: policy, costModel: costs, ...options });
  return runSharedPortfolioBacktest({ combinations: [{ symbol: 'EURUSD', strategy: 'Momentum' }],
    strategyInstancesByCombination: instances,
    initialBalance: 1000, start: iso(250), endExclusive: iso(320), costModel: costs,
    fetchCandles: async () => ({ candles, inRangeCandles: candles.slice(250) }), ...options });
}
afterEach(() => jest.restoreAllMocks());

describe.each(['single', 'shared'])('%s core execution policy', kind => {
  test('rejects confidence below the default threshold', async () => {
    setup(history => history.at(-1).time === iso(250) ? signal({ confidence: 0.5 }) : { signal: 'NONE' });
    expect((await run(kind, bars())).trades).toHaveLength(0);
  });

  test('applies market-quality score before accepting an otherwise confident signal', async () => {
    setup(history => history.at(-1).time === iso(250)
      ? signal({ confidence: 1, marketQualityScore: 0.25, marketQualityThreshold: 1 })
      : { signal: 'NONE' });
    expect((await run(kind, bars())).trades).toHaveLength(0);
  });

  test('honors the configured policy and retains the accepted score receipt', async () => {
    setup(history => history.at(-1).time === iso(250) ? signal() : { signal: 'NONE' });
    const trade = (await run(kind, bars(), { minExecutionScore: 0.85 })).trades[0];
    expect(trade).toBeDefined();
    expect(trade.executionScore).toBe(0.9);
    expect(trade.executionScoreDetails).toMatchObject({ rawConfidence: 0.9, qualityFactor: 1 });
    expect(trade.executionPolicy).toMatchObject({ minExecutionScore: 0.85, cooldownBarsAfterLoss: 3 });
  });

  test('rejects a signal below its instance policy even when the default would allow it', async () => {
    setup(history => history.at(-1).time === iso(250) ? signal({ confidence: 0.8 }) : { signal: 'NONE' });
    expect((await run(kind, bars(), { minExecutionScore: 0.9 })).trades).toHaveLength(0);
  });

  test('a rejected signal cannot reserve the delayed-entry slot ahead of a valid signal', async () => {
    setup(history => history.at(-1).time === iso(250) ? signal({ confidence: 0.2 })
      : history.at(-1).time === iso(251) ? signal() : { signal: 'NONE' });
    const result = await run(kind, bars(), { minExecutionScore: 0.6 }, { entryDelayBars: 2 });
    expect(result.trades.map(t => t.entryTime)).toEqual([iso(254)]);
  });

  test('waits through the exact configured loss cooldown boundary', async () => {
    const candles = bars();
    candles[251].low = 85;
    setup(history => [250, 252, 254, 255].some(h => history.at(-1).time === iso(h))
      ? signal() : { signal: 'NONE' });
    const result = await run(kind, candles, { minExecutionScore: 0.6, cooldownBarsAfterLoss: 3,
      duplicateEntryWindowBars: 0 });
    expect(result.trades.map(t => t.entryTime)).toEqual([iso(251), iso(256)]);
    expect(result.trades[0].profitLoss).toBeLessThan(0);
  });

  test('duplicate penalty expires after the configured signal window', async () => {
    const candles = bars();
    candles[251].high = 112;
    setup(history => [250, 252, 261].some(h => history.at(-1).time === iso(h))
      ? signal({ confidence: 0.7 }) : { signal: 'NONE' });
    const result = await run(kind, candles, { minExecutionScore: 0.6, duplicateEntryWindowBars: 10,
      cooldownBarsAfterLoss: 0 });
    expect(result.trades.map(t => t.entryTime)).toEqual([iso(251), iso(262)]);
    expect(result.trades[0].profitLoss).toBeGreaterThan(0);
  });

  test('an asynchronous exit evaluator is awaited rather than silently dropping its plan', async () => {
    setup(history => history.at(-1).time === iso(250) ? signal() : { signal: 'NONE' },
      async () => ({ timeExit: { maxHoldMinutes: 60, reason: 'ASYNC_TIMEOUT' } }));
    const trade = (await run(kind, bars())).trades[0];
    expect(trade).toMatchObject({ exitTime: iso(252), exitReason: 'ASYNC_TIMEOUT' });
  });

  test('asynchronous evaluator failures reject the simulation', async () => {
    setup(history => history.at(-1).time === iso(250) ? signal() : { signal: 'NONE' },
      async () => { throw new Error('ASYNC_EXIT_FAILED'); });
    await expect(run(kind, bars())).rejects.toThrow('ASYNC_EXIT_FAILED');
  });

  test.each([['true', true], ['false', false], ['zero', 0], ['empty string', '']])('%s evaluator result cannot become a successful unchanged plan', async (_label, invalid) => {
    setup(history => history.at(-1).time === iso(250) ? signal() : { signal: 'NONE' }, () => invalid);
    await expect(run(kind, bars())).rejects.toThrow('CORE_EXIT_PLAN_INVALID');
  });
});

async function portfolio(combinations, policy) {
  const candles = bars();
  const instances = new Map(combinations.map(c => [c.symbol + ':' + c.strategy, { executionPolicy: policy }]));
  return run('shared', candles, undefined, { combinations,
    strategyInstancesByCombination: instances, maxConcurrentPositions: 4 });
}

test('same-time pending entries recheck the symbol direction limit at execution', async () => {
  setup(history => history.at(-1).time === iso(250) ? signal({ confidence: 1 }) : { signal: 'NONE' });
  const result = await portfolio([{ symbol: 'EURUSD', strategy: 'Momentum' },
    { symbol: 'EURUSD', strategy: 'Breakout' }], { minExecutionScore: 0 });
  expect(result.trades).toHaveLength(1);
  expect(result.rejectedSignals.SAME_DIRECTION_SYMBOL_LIMIT).toBe(1);
});

test('same-time pending entries recheck the category direction limit at execution', async () => {
  setup(history => history.at(-1).time === iso(250) ? signal({ confidence: 1 }) : { signal: 'NONE' });
  const result = await portfolio([{ symbol: 'EURUSD', strategy: 'Momentum' },
    { symbol: 'GBPUSD', strategy: 'Momentum' }], { minExecutionScore: 0,
    maxSameDirectionPositionsPerSymbol: 1, maxSameDirectionPositionsPerCategory: 1 });
  expect(result.trades).toHaveLength(1);
  expect(result.rejectedSignals.SAME_DIRECTION_CATEGORY_LIMIT).toBe(1);
});

test('opposite directions do not consume the same-direction slot', async () => {
  setup((history, _instrument, type) => history.at(-1).time === iso(250)
    ? signal(type === 'Momentum' ? {} : { signal: 'SELL', sl: 110, tp: 90 }) : { signal: 'NONE' });
  const result = await portfolio([{ symbol: 'EURUSD', strategy: 'Momentum' },
    { symbol: 'EURUSD', strategy: 'Breakout' }], { minExecutionScore: 0 });
  expect(result.trades).toHaveLength(2);
  expect(result.trades.map(t => t.type).sort()).toEqual(['BUY', 'SELL']);
});

test('execution score is recomputed against positions opened at the same timestamp', async () => {
  setup(history => history.at(-1).time === iso(250) ? signal({ confidence: 0.75 }) : { signal: 'NONE' });
  const result = await portfolio([{ symbol: 'EURUSD', strategy: 'Momentum' },
    { symbol: 'EURUSD', strategy: 'Breakout' }], { minExecutionScore: 0.6,
    maxSameDirectionPositionsPerSymbol: 2, maxSameDirectionPositionsPerCategory: 2 });
  expect(result.trades).toHaveLength(1);
  expect(result.rejectedSignals.EXECUTION_SCORE_TOO_LOW).toBe(1);
});

test('one members loss does not impose a cooldown on another strategy', async () => {
  const candles = bars();
  candles[251].low = 85;
  setup((history, _instrument, type) => history.at(-1).time === iso(type === 'Momentum' ? 250 : 252)
    ? signal() : { signal: 'NONE' });
  const result = await run('shared', candles, undefined, {
    combinations: [{ symbol: 'EURUSD', strategy: 'Momentum' }, { symbol: 'EURUSD', strategy: 'Breakout' }],
  });
  expect(result.trades.map(t => t.entryTime)).toEqual([iso(251), iso(253)]);
});
