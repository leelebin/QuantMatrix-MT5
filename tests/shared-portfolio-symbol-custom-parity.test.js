jest.mock('../src/services/backtestEngine', () => ({}), { virtual: true });
jest.mock('../src/config/strategyExecution', () => ({}));
jest.mock('../src/config/strategyParameters', () => ({}), { virtual: true });
jest.mock('../src/config/instruments', () => ({ getInstrument: () => ({
  symbol: 'US30', pipSize: 1, point: 0.1, tickSize: 1, tickValue: 1,
  contractSize: 1, minLot: 0.1, lotStep: 0.1, maxLot: 100, historicalPriceBasis: 'bid',
}) }));
const runner = require('../src/services/symbolCustomBacktestRunnerService');
const { runSharedPortfolioBacktest } = require('../src/services/sharedPortfolioBacktest');
const identity = 'US30_PROBABILITY_RANGE_SCALPER_V1';
const { createBrokerValuationContract } = require('../src/utils/brokerValuationContract');
const nativeContract = () => createBrokerValuationContract({ symbol: 'US30', sourceReceiptSha256: 'b'.repeat(64),
  receipt: { status: 'BROKER_EVIDENCE_COLLECTED', accountIdentityVerified: true, terminalIsolated: true,
    terminalAlgoTradingEnabled: false, tradeCalls: 0, accountRef: '1234567890abcdef', currency: 'USD',
    collectedAtUtc: '2026-09-12T00:00:00Z', instrumentSpecs: { US30: { name: 'US30', point: 0.1, digits: 1,
      trade_tick_size: 0.1, trade_tick_value: 0.1, trade_tick_value_profit: 0.1, trade_tick_value_loss: 0.1,
      trade_contract_size: 1, volume_min: 0.1, volume_step: 0.1, volume_max: 150,
      currency_profit: 'USD', trade_calc_mode: 2 } } } });

async function compare({ mode, signals = [0, 2, 4], cooldown = 0, losses = [1, 3],
  times, timeExit = false, costScenario = 'baseline', slippage = 0, side = 'BUY',
  quiet = false, manualExitIndex = null, commissionPerTrade = 0, spread = 0,
  resetTimezone = 'UTC', sourceCandleTimeZone = null, brokerValuationContract = null } = {}) {
  const candles = Array.from({ length: 7 }, (_, i) => ({
    time: times?.[i] || new Date(Date.UTC(2026, 6, 30, 10, i * 5)).toISOString(),
    open: 100, close: 100, high: losses.includes(i) ? 101 : 106,
    low: losses.includes(i) ? 94 : 99, spread: 0,
  }));
  if (side === 'SELL') candles.forEach((c, i) => {
    c.high = losses.includes(i) ? 106 : 101; c.low = losses.includes(i) ? 99 : 94;
  });
  if (timeExit || quiet) candles.forEach((c) => { c.high = 101; c.low = 99; });
  candles.forEach((c) => { c.spreadPrice = spread; Object.freeze(c); });
  Object.freeze(candles);
  const symbolCustom = { _id: 'frozen-fixture', symbol: 'US30', symbolCustomName: identity,
    timeframes: { entryTimeframe: '5m', setupTimeframe: '5m', higherTimeframe: '5m' },
    parameters: { cooldownBarsAfterAnyExit: cooldown }, riskConfig: { maxRiskPerTradePct: 1 },
  };
  const calls = [[], []];
  const logic = (idx) => ({ analyze: async (context) => {
    calls[idx].push({ index: context.currentIndex, balance: context.balance, equity: context.equity,
      barsSinceLastExit: context.barsSinceLastExit, enabled: context.parameters.enabled });
    if (context.currentIndex === manualExitIndex) return { signal: 'CLOSE' };
    return signals.includes(context.currentIndex)
      ? { signal: side, confidence: 1, sl: side === 'BUY' ? 95 : 105, tp: side === 'BUY' ? 105 : 95,
        ...(timeExit ? { exitPlan: { timeExit: { maxHoldMinutes: 5 } } } : {}) }
      : { signal: 'NONE' };
  } });
  const options = { ...(mode ? { executionMode: mode } : {}), costScenario, sourceCandleTimeZone,
    ...(brokerValuationContract ? { brokerValuationContract, requireBrokerValuationContract: true } : {}),
    executionPolicy: { cooldownBarsAfterLoss: 0, duplicateEntryWindowBars: 0 },
    strategyDailyStop: { enabled: true, consecutiveLossesToStop: 2, resetTimezone, resetHour: 0, resetMinute: 0 },
  };
  const costModel = { spread, slippage, commissionPerTrade };
  const single = await runner.runSymbolCustomBacktestSimulation({ symbolCustom,
    logic: logic(0), logicName: identity, candles: { entry: candles, setup: candles, higher: candles },
    parameters: symbolCustom.parameters, initialBalance: 1000, costModel, options });
  const shared = await runSharedPortfolioBacktest({ combinations: [{ source: 'symbolCustom',
    symbol: 'US30', strategy: identity, symbolCustom, logicName: identity, logic: logic(1), options }],
    initialBalance: 1000, start: candles[0].time,
    endExclusive: new Date(Date.parse(candles[6].time) + 300000).toISOString(),
    fetchCandles: jest.fn(), fetchSymbolCustomCandles: async () => ({ entry: candles, setup: candles, higher: candles }),
    maxConcurrentPositions: 1, costModel, costScenario });
  expect(shared.errors).toEqual([]);
  expect(shared.skipped).toEqual([]);
  expect(shared.trades).toHaveLength(single.trades.length);
  single.trades.forEach((trade, i) => {
    const actual = shared.trades[i];
    for (const field of ['entryTime', 'exitTime', 'side', 'exitReason']) expect(actual[field]).toEqual(trade[field]);
    for (const field of ['entryPrice', 'exitPrice', 'lotSize', 'pnl']) expect(actual[field]).toBeCloseTo(trade[field], 7);
    expect(actual.exitExecution).toEqual(trade.exitExecution);
    expect(actual.exitIndex).toBe(trade.exitIndex);
  });
  expect(calls[1]).toEqual(calls[0]);
  const combined = shared.comboResults[0];
  expect(combined.executionMode).toBe(single.executionMode);
  expect(combined.executionContract.dailyStopSummary).toEqual(single.executionContract.dailyStopSummary);
  expect(combined.rejectedSignalDetails.map((r) => r.reasonCode))
    .toEqual(single.summary.rejectedSignalDetails.map((r) => r.reasonCode));
  return { single, shared };
}

test.each(['baseline', 'stress', 'severe'])('%s freezes the same broker valuation across entry, mark and exit', async (costScenario) => {
  const contract = nativeContract();
  const { single, shared } = await compare({ brokerValuationContract: contract, costScenario,
    spread: 0.2, slippage: 0.1, signals: [0], quiet: true, manualExitIndex: 2 });
  expect(single.executionContract.valuationContract).toEqual(contract);
  expect(shared.comboResults[0].executionContract.valuationContract).toEqual(contract);
  expect(single.trades[0].valuationContract).toEqual(contract);
  expect(shared.trades[0].valuationContract).toEqual(contract);
  expect(single.trades[0].pnl).toBeCloseTo((single.trades[0].exitPrice - single.trades[0].entryPrice)
    * single.trades[0].lotSize, 7);
});

test('required broker valuation cannot silently fall back in the direct runner', async () => {
  await expect(runner.runSymbolCustomBacktestSimulation({ symbolCustom: { symbol: 'US30' },
    logic: { analyze: () => ({ signal: 'NONE' }) }, candles: { entry: [] },
    options: { requireBrokerValuationContract: true } })).rejects.toThrow('BROKER_VALUATION_CONTRACT_REQUIRED');
});

test('US30 defaults to the same live-parity daily stop as the single runner', async () => {
  const { single } = await compare();
  expect(single.trades).toHaveLength(2);
});
test('both engines evaluate and reject the same exit-candle reentry', async () => {
  const { single } = await compare({ signals: [0, 1], cooldown: 1, losses: [] });
  expect(single.summary.rejectedSignalDetails[0].reasonCode).toBe('COOLDOWN_AFTER_ANY_EXIT');
});
test('an explicitly requested strategy-only replay retains legacy scheduling', async () => {
  await compare({ mode: 'strategy_only' });
});
test('daily stop resets on a new execution day', async () => {
  const times = [0, 5, 10, 15, 1440, 1445, 1450].map((m) => new Date(Date.UTC(2026, 6, 30, 10, m)).toISOString());
  const { single } = await compare({ times });
  expect(single.trades).toHaveLength(3);
});
test('time exit evaluates the exit candle in both live-parity paths', async () => {
  const { single } = await compare({ timeExit: true, signals: [0, 2], cooldown: 1 });
  expect(single.trades).toHaveLength(1);
  expect(single.trades[0].exitReason).toBe('TIME_EXIT');
  expect(Date.parse(single.trades[0].exitTime) - Date.parse(single.trades[0].entryTime)).toBe(300000);
  expect(single.summary.rejectedSignalDetails[0].reasonCode).toBe('COOLDOWN_AFTER_ANY_EXIT');
});
test.each(['baseline', 'stress', 'severe'])('%s has the same single-sleeve fill/cost results', async (costScenario) => {
  await compare({ costScenario, slippage: 0.1, commissionPerTrade: 0.2, spread: 0.2 });
});

test.each(['BUY', 'SELL'])('%s market close pays adverse slippage and records the actual exit bar', async (side) => {
  const { single } = await compare({ side, quiet: true, signals: [0], manualExitIndex: 2, slippage: 0.2 });
  expect(single.trades[0].exitReason).toBe('MANUAL_CLOSE');
  expect(single.trades[0].exitIndex).toBe(3);
  expect(single.trades[0].exitExecution.slippagePrice).toBe(0.2);
  expect(single.trades[0].exitPrice).toBe(side === 'BUY' ? 99.8 : 100.2);
});

test.each(['BUY', 'SELL'])('%s end-of-data liquidation pays the severe exit multiplier', async (side) => {
  const { single } = await compare({ side, quiet: true, signals: [0], costScenario: 'severe', slippage: 0.1 });
  expect(single.trades[0].exitReason).toBe('END_OF_DATA');
  expect(single.trades[0].exitExecution.slippagePrice).toBeCloseTo(0.3);
});

test('non-UTC daily reset and source timezone are forwarded unchanged', async () => {
  const times = [0, 5, 10, 15, 120, 125, 130].map((m) => new Date(Date.UTC(2026, 6, 30, 22, m)).toISOString());
  const { single, shared } = await compare({ times, resetTimezone: 'Asia/Kuala_Lumpur', sourceCandleTimeZone: 'Europe/Helsinki' });
  expect(shared.comboResults[0].executionContract.sourceCandleTimeZone).toBe('Europe/Helsinki');
  expect(single.trades).toHaveLength(2);
});
