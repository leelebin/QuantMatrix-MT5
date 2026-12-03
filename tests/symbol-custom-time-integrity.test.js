jest.mock('../src/config/db', () => ({ backtestsDb: {} }));
const runner = require('../src/services/symbolCustomBacktestRunnerService');
const { runSharedPortfolioBacktest } = require('../src/services/sharedPortfolioBacktest');
const MINUTE = 60000;
const start = Date.parse('2025-02-03T12:00:00Z');
const iso = (minute) => new Date(start + minute * MINUTE).toISOString();
const bars = (count, step) => Array.from({ length: count }, (_, i) => ({
  time: iso(i * step), open: 100, high: 101, low: 99, close: 100, spread: 0,
}));
const symbolCustom = { _id: 'time-fixture', symbol: 'US30', symbolCustomName: 'TIME_FIXTURE',
  timeframes: { entryTimeframe: '5m', setupTimeframe: '15m', higherTimeframe: '1h' },
  parameters: {}, riskConfig: { maxRiskPerTradePct: 1 } };
const candles = () => ({ entry: bars(16, 5), setup: bars(6, 15), higher: bars(2, 60) });
const options = { executionPolicy: { minExecutionScore: 0, cooldownBarsAfterLoss: 0, duplicateEntryWindowBars: 0 } };

async function replay(kind, logic, extra = {}) {
  if (kind === 'single') return runner.runSymbolCustomBacktestSimulation({ symbolCustom, logic,
    logicName: 'TIME_FIXTURE', parameters: {}, candles: candles(), initialBalance: 1000,
    costModel: { spread: 0, slippage: 0 }, options: { ...options, ...extra } });
  return runSharedPortfolioBacktest({ combinations: [{ source: 'symbolCustom', symbol: 'US30',
    strategy: 'TIME_FIXTURE', symbolCustom, logic, options }], initialBalance: 1000,
    start: iso(0), endExclusive: extra.tradeEndTime || iso(80), fetchCandles: jest.fn(),
    fetchSymbolCustomCandles: async () => candles(), costModel: { spread: 0, slippage: 0 } });
}

describe.each(['single', 'shared'])('SymbolCustom %s time integrity', (kind) => {
  test('setup and higher contexts contain only candles closed by the entry-bar close', async () => {
    const calls = [];
    await replay(kind, { analyze(context) {
      calls.push({ index: context.currentIndex, setup: context.candles.setup.map((bar) => bar.time),
        higher: context.candles.higher.map((bar) => bar.time) });
      return { signal: 'NONE' };
    } });
    expect(calls).toHaveLength(16);
    expect(calls[0].setup).toEqual([]);
    expect(calls[0].higher).toEqual([]);
    expect(calls[2].setup).toEqual([iso(0)]);
    expect(calls[11].higher).toEqual([iso(0)]);
  });

  test('the exclusive end bounds analysis, execution and final liquidation', async () => {
    const calls = [];
    const result = await replay(kind, { analyze(context) {
      calls.push(context.currentBar.time);
      return context.currentIndex === 0 ? { signal: 'BUY', sl: 90, tp: 120, confidence: 1 } : { signal: 'NONE' };
    } }, { tradeEndTime: iso(20) });
    expect(calls.every((time) => Date.parse(time) < Date.parse(iso(20)))).toBe(true);
    expect(result.trades).toHaveLength(1);
    expect(Date.parse(result.trades[0].exitTime)).toBeLessThan(Date.parse(iso(20)));
  });
});

test('a delayed pending signal is neither replaced nor counted twice', async () => {
  const result = await replay('single', { analyze: () => ({ signal: 'BUY', sl: 90, tp: 120, confidence: 1 }) }, { entryDelayBars: 2 });
  expect(result.trades).toHaveLength(1);
  expect(result.trades[0].signalIndex).toBe(0);
  expect(result.trades[0].entryIndex).toBe(3);
});

test('zero capital never creates an abstract unit position', async () => {
  const result = await runner.runSymbolCustomBacktestSimulation({ symbolCustom,
    logic: { analyze: () => ({ signal: 'BUY', sl: 90, tp: 120, confidence: 1 }) },
    candles: candles(), initialBalance: 0, parameters: {}, costModel: {}, options });
  expect(result.trades).toHaveLength(0);
});

test('a slow strategy cannot fund a fast entry with profit from a still-forming bar', async () => {
  const slow = { ...symbolCustom, _id: 'slow', symbolCustomName: 'SLOW',
    timeframes: { entryTimeframe: '1h', setupTimeframe: '1h', higherTimeframe: '1h' } };
  const fast = { ...symbolCustom, _id: 'fast', symbolCustomName: 'FAST',
    timeframes: { entryTimeframe: '5m', setupTimeframe: '5m', higherTimeframe: '5m' } };
  const slowBars = bars(3, 60);
  slowBars[1] = { ...slowBars[1], high: 106 };
  const fastBars = bars(16, 5);
  const result = await runSharedPortfolioBacktest({
    combinations: [slow, fast].map((record) => ({ source: 'symbolCustom', symbol: record.symbol,
      strategy: record.symbolCustomName, symbolCustom: record, options,
      logic: { analyze: (context) => context.currentIndex === (record === slow ? 0 : 12)
        ? { signal: 'BUY', sl: 95, tp: record === slow ? 105 : 120, confidence: 1 } : { signal: 'NONE' } },
    })), initialBalance: 1000, start: iso(0), endExclusive: iso(180), fetchCandles: jest.fn(),
    fetchSymbolCustomCandles: async (record) => {
      const series = record._id === 'slow' ? slowBars : fastBars;
      return { entry: series, setup: series, higher: series };
    }, costModel: { spread: 0, slippage: 0 },
  });
  expect(result.trades).toHaveLength(2);
  const slowTrade = result.trades.find((trade) => trade.symbolCustomId === 'slow');
  const fastTrade = result.trades.find((trade) => trade.symbolCustomId === 'fast');
  expect(slowTrade.pnl).toBeGreaterThan(0);
  expect(fastTrade.entryTime).toBe(iso(65));
  expect(fastTrade.requestedRiskAmount).toBe(10);
});

test('each portfolio member liquidates when its own dataset ends', async () => {
  const early = { ...symbolCustom, _id: 'early', timeframes: {
    entryTimeframe: '5m', setupTimeframe: '5m', higherTimeframe: '5m' } };
  const later = { ...early, _id: 'later', symbolCustomName: 'LATER' };
  const earlyBars = bars(4, 5);
  const laterBars = bars(8, 5);
  laterBars[7] = { ...laterBars[7], high: 200, close: 200 };
  const result = await runSharedPortfolioBacktest({ combinations: [early, later].map((record) => ({
    source: 'symbolCustom', symbol: 'US30', strategy: record._id, symbolCustom: record, options,
    logic: { analyze: (context) => record === early && context.currentIndex === 0
      ? { signal: 'BUY', sl: 90, tp: 300, confidence: 1 } : { signal: 'NONE' } },
  })), initialBalance: 1000, start: iso(0), endExclusive: iso(40), fetchCandles: jest.fn(),
    fetchSymbolCustomCandles: async (record) => {
      const series = record === early ? earlyBars : laterBars;
      return { entry: series, setup: series, higher: series };
    }, costModel: { spread: 0, slippage: 0 } });
  expect(result.trades).toHaveLength(1);
  expect(result.trades[0].exitTime).toBe(iso(15));
  expect(result.trades[0].exitPrice).toBe(100);
});
