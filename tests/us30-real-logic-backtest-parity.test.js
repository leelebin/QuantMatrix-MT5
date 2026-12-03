// Generated prices only. Exercises the actual strategy and indicators; no market
// data, parameter search, old incident reconstruction or profitability assertion.
jest.mock('../src/config/db', () => ({ backtestsDb: {} }));
const Logic = require('../src/symbolCustom/logics/Us30ProbabilityRangeScalperV1');
const runner = require('../src/services/symbolCustomBacktestRunnerService');
const { runSharedPortfolioBacktest } = require('../src/services/sharedPortfolioBacktest');
const { sha256, stableStringify } = require('../src/services/backtestDataQualityService');

function fixture() {
  const start = Date.parse('2025-01-06T00:00:00Z');
  const entry = Array.from({ length: 864 }, (_, i) => {
    const open = 39000 + 20 * Math.sin(i / 3);
    const close = 39000 + 20 * Math.sin((i + 1) / 3);
    return Object.freeze({ time: new Date(start + i * 300000).toISOString(), open, close,
      high: Math.max(open, close) + 32, low: Math.min(open, close) - 32,
      spread: 30, tickVolume: 250, volume: 250 });
  });
  const higher = [];
  for (let i = 0; i < entry.length; i += 3) {
    const group = entry.slice(i, i + 3);
    higher.push(Object.freeze({ ...group[0], high: Math.max(...group.map(x => x.high)),
      low: Math.min(...group.map(x => x.low)), close: group[2].close, tickVolume: 750, volume: 750 }));
  }
  return { entry: Object.freeze(entry), setup: Object.freeze(entry), higher: Object.freeze(higher) };
}

test.each(['baseline', 'stress', 'severe'])('real US30 default target-bucket logic has nonzero %s single/shared parity', async costScenario => {
  const candles = fixture();
  const parameters = new Logic().getDefaultParameters();
  const symbolCustom = { _id: 'generated-us30-contract-fixture', symbol: 'US30',
    symbolCustomName: 'US30_PROBABILITY_RANGE_SCALPER_V1', parameters,
    timeframes: { entryTimeframe: '5m', setupTimeframe: '5m', higherTimeframe: '15m' },
    riskConfig: { maxRiskPerTradePct: 0.35 } };
  const before = sha256(stableStringify({ candles, symbolCustom }));
  const options = { executionMode: 'live_parity', costScenario,
    strategyDailyStop: { enabled: false },
    executionPolicy: { cooldownBarsAfterLoss: 0, duplicateEntryWindowBars: 0 } };
  const costModel = { spread: 0.3, slippage: 0.2, commissionPerTrade: 0.1 };
  const observations = [[], []];
  const observed = index => {
    const instance = new Logic();
    const analyze = instance.analyze.bind(instance);
    instance.analyze = async context => {
      const result = await analyze(context);
      observations[index].push({ time: context.currentBar.time, signal: result.signal,
        sl: result.sl ?? null, tp: result.tp ?? null, reason: result.reasonCode ?? null,
        rule: result.metadata?.targetBucketRule ?? null });
      return result;
    };
    return instance;
  };
  const single = await runner.runSymbolCustomBacktestSimulation({ symbolCustom, logic: observed(0),
    logicName: symbolCustom.symbolCustomName, candles, parameters, initialBalance: 10000, costModel, options });
  const shared = await runSharedPortfolioBacktest({ combinations: [{ source: 'symbolCustom',
    symbol: 'US30', strategy: symbolCustom.symbolCustomName, symbolCustom,
    logicName: symbolCustom.symbolCustomName, logic: observed(1), options }],
    initialBalance: 10000, start: candles.entry[0].time,
    endExclusive: new Date(Date.parse(candles.entry.at(-1).time) + 300000).toISOString(),
    fetchCandles: async () => { throw new Error('Unexpected core data fetch'); },
    fetchSymbolCustomCandles: async () => candles, costModel, costScenario });
  expect(single.trades.length).toBeGreaterThan(0);
  expect(shared.errors).toEqual([]);
  expect(shared.skipped).toEqual([]);
  expect(observations[1]).toEqual(observations[0]);
  expect(shared.trades).toHaveLength(single.trades.length);
  single.trades.forEach((trade, i) => {
    for (const field of ['entryTime', 'exitTime', 'side', 'exitReason', 'entryIndex', 'exitIndex']) {
      expect(shared.trades[i][field]).toEqual(trade[field]);
    }
    for (const field of ['entryPrice', 'exitPrice', 'lotSize', 'pnl']) {
      expect(shared.trades[i][field]).toBeCloseTo(trade[field], 8);
    }
    expect(shared.trades[i].exitExecution).toEqual(trade.exitExecution);
  });
  expect(shared.comboResults[0].executionContract.dailyStopSummary).toEqual(single.executionContract.dailyStopSummary);
  expect(shared.summary.finalBalance).toBeCloseTo(single.finalBalance, 2);
  expect(sha256(stableStringify({ candles, symbolCustom }))).toBe(before);
});
