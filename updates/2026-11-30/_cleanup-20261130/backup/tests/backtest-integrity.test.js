jest.mock('../src/config/db', () => ({ backtestsDb: {} }));
jest.mock('../src/config/instruments', () => ({
  getInstrument: () => ({
    symbol: 'EURUSD', pipSize: 1, pipValue: 1, point: 0.1, contractSize: 1,
    minLot: 0.01, maxLot: 100, lotStep: 0.01, historicalPriceBasis: 'bid', spread: 0,
    timeframe: '1h', higherTimeframe: '4h', entryTimeframe: null,
    riskParams: { riskPercent: 1, slMultiplier: 1, tpMultiplier: 2 },
  }),
}));
jest.mock('../src/config/strategyExecution', () => ({
  getStrategyExecutionConfig: jest.fn(() => ({ timeframe: '1h', higherTimeframe: '4h', entryTimeframe: null })),
  getForcedTimeframeExecutionConfig: () => ({ timeframe: '1h', higherTimeframe: '4h', entryTimeframe: null }),
}));

const engine = require('../src/services/backtestEngine');
const { runSharedPortfolioBacktest } = require('../src/services/sharedPortfolioBacktest');
const identities = require('../src/services/researchIdentityService');
const { getStrategyExecutionConfig } = require('../src/config/strategyExecution');
const HOUR = 3600000;
const origin = Date.parse('2025-01-01T00:00:00Z');
const iso = (hour) => new Date(origin + hour * HOUR).toISOString();
const bars = (count = 320, step = 1) => Array.from({ length: count }, (_, i) => ({
  time: iso(i * step), open: 100, high: 101, low: 99, close: 100, spread: 0, volume: 100,
}));
const policy = { minExecutionScore: 0, duplicateEntryWindowBars: 0, cooldownBarsAfterLoss: 0 };

function arrange(analyze) {
  jest.spyOn(engine, '_createStrategy').mockImplementation(() => ({ analyze, setHigherTimeframeTrend: jest.fn() }));
  jest.spyOn(engine, '_buildIndicators').mockImplementation((candles) => ({ atr: candles.map(() => 1) }));
  jest.spyOn(engine, '_simulateTrailingStop').mockReturnValue({ updated: false });
}
function signalOnce(side = 'BUY', sl = 90, tp = 120) {
  return (history) => history.at(-1).time === iso(250)
    ? { signal: side, sl, tp, confidence: 1 }
    : { signal: 'NONE' };
}
async function single(candles, options = {}) {
  return engine.simulate({ symbol: 'EURUSD', strategyType: 'Momentum', timeframe: '1h', candles,
    initialBalance: 1000, tradeStartTime: iso(250), costModel: { spreadPips: 0, slippagePips: 0 },
    executionPolicy: policy, ...options });
}
async function shared(candles, options = {}) {
  return runSharedPortfolioBacktest({ combinations: [{ symbol: 'EURUSD', strategy: 'Momentum' }],
    initialBalance: 1000, start: iso(250), endExclusive: iso(320),
    fetchCandles: async (_symbol, _tf, role) => ({ candles: role === 'primary' ? candles : [], inRangeCandles: candles.slice(250) }),
    costModel: { spreadPips: 0, slippagePips: 0 }, ...options });
}

afterEach(() => jest.restoreAllMocks());
beforeEach(() => getStrategyExecutionConfig.mockReturnValue({ timeframe: '1h', higherTimeframe: '4h', entryTimeframe: null }));

describe('core backtest causal data and fill contracts', () => {
  test('only closed higher candles reach analyze and the higher-trend cursor', async () => {
    const higher = bars(65, 4);
    const calls = [];
    arrange((history, _ind, _instrument, context) => {
      calls.push({ ready: Date.parse(history.at(-1).time) + HOUR,
        higher: context.higherTfCandles.map((bar) => Date.parse(bar.time)) });
      return { signal: 'NONE' };
    });
    const trendSpy = jest.spyOn(engine, '_applyHigherTimeframeTrend');
    await single(bars(), { higherTfCandles: higher });
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) expect(call.higher.every((open) => open + 4 * HOUR <= call.ready)).toBe(true);
    const first = trendSpy.mock.calls[0];
    expect(Date.parse(higher[first[3]].time) + 4 * HOUR).toBeLessThanOrEqual(origin + 251 * HOUR);
  });

  test.each(['baseline', 'severe'])('%s delay never exits before the scheduled entry', async (costScenario) => {
    const candles = bars();
    candles[251] = { ...candles[251], low: 80 };
    arrange(signalOnce());
    const result = await single(candles, { costScenario, entryDelayBars: 2 });
    expect(result.trades).toHaveLength(1);
    expect(result.trades[0].entryTime).toBe(iso(253));
    expect(Date.parse(result.trades[0].exitTime)).toBeGreaterThanOrEqual(Date.parse(result.trades[0].entryTime));
    expect(result.trades[0].exitReason).toBe('END_OF_DATA');
  });

  test('severe direct runs actually execute their advertised one-bar delay', async () => {
    arrange(signalOnce());
    const result = await single(bars(), { costScenario: 'severe' });
    expect(result.costModelUsed.entryDelayBars).toBe(1);
    expect(result.trades[0].entryTime).toBe(iso(252));
  });

  test('lower entry bars determine barrier order inside a primary candle', async () => {
    const candles = bars();
    const lower = bars(256 * 4, 0.25);
    candles[251] = { ...candles[251], high: 125, low: 85 };
    lower[251 * 4] = { ...lower[251 * 4], high: 125 };
    lower[251 * 4 + 1] = { ...lower[251 * 4 + 1], low: 85 };
    arrange(signalOnce());
    const result = await single(candles, { lowerTfCandles: lower,
      executionConfigOverride: { timeframe: '1h', entryTimeframe: '15m', higherTimeframe: '4h' } });
    expect(result.trades[0].exitReason).toBe('TP_HIT');
    expect(result.trades[0].exitPrice).toBe(120);
  });

  test('lower-bar delayed entries ignore price movement before their fill', async () => {
    const candles = bars();
    const lower = bars(256 * 4, 0.25);
    candles[251] = { ...candles[251], high: 125, low: 85 };
    lower[251 * 4] = { ...lower[251 * 4], low: 85 };
    lower[251 * 4 + 2] = { ...lower[251 * 4 + 2], high: 125 };
    arrange(signalOnce());
    const result = await single(candles, { lowerTfCandles: lower, entryDelayBars: 1,
      executionConfigOverride: { timeframe: '1h', entryTimeframe: '15m', higherTimeframe: '4h' } });
    expect(result.trades[0].entryTime).toBe(iso(251.25));
    expect(result.trades[0].exitTime).toBe(iso(251.5));
    expect(result.trades[0].exitReason).toBe('TP_HIT');
  });
});

describe('core costs, equity and shared execution', () => {
  test.each(['BUY', 'SELL'])('%s stop exits pay adverse slippage and retain quote receipts', async (side) => {
    const candles = bars();
    candles[252] = { ...candles[252], high: 115, low: 85 };
    arrange(signalOnce(side, side === 'BUY' ? 90 : 110, side === 'BUY' ? 120 : 80));
    const result = await single(candles, { costModel: { spreadPips: 0, slippagePips: 0.5 } });
    expect(result.trades[0].exitPrice).toBe(side === 'BUY' ? 89.5 : 110.5);
    expect(result.trades[0].exitExecution).toMatchObject({ slippagePrice: 0.5, quoteSide: side === 'BUY' ? 'BID' : 'ASK' });
    expect(result.trades[0].executionCost).toMatchObject({ slippagePrice: 0.5 });
  });

  test.each(['BUY', 'SELL'])('%s final market exit uses Bid/Ask and adverse slippage', async (side) => {
    arrange(signalOnce(side, side === 'BUY' ? 90 : 110, side === 'BUY' ? 120 : 80));
    const result = await single(bars(), { costModel: { spreadPips: 2, slippagePips: 0.5 } });
    // Explicit historical zero spread wins over the configured fallback.
    expect(result.trades[0].exitPrice).toBe(side === 'BUY' ? 99.5 : 100.5);
  });

  test('legacy request slippage is the slippage actually applied', async () => {
    arrange(signalOnce());
    const result = await single(bars(), { costModel: null, slippagePips: 2 });
    expect(result.trades[0].entryPrice).toBe(102);
    expect(result.trades[0].exitPrice).toBe(98);
  });

  test('equity records a one-bar floating loss and reconciles all realized cash', async () => {
    const candles = bars();
    candles[253] = { ...candles[253], low: 93, close: 94 };
    arrange(signalOnce());
    const result = await single(candles, { costModel: { spreadPips: 0, slippagePips: 0, commissionPerLot: -2 } });
    expect(result.equityCurve.find((point) => point.time === iso(253)).equity).toBeLessThan(1000);
    expect(result.summary.maxDrawdownPercent).toBeGreaterThan(0);
    expect(result.finalBalance).toBeCloseTo(1000 + result.trades.reduce((sum, trade) => sum + trade.profitLoss, 0), 8);
    expect(result.equityCurve.at(-1).equity).toBe(result.finalBalance);
  });

  test('a depleted balance cannot open another broker minimum lot', async () => {
    arrange(signalOnce());
    expect((await single(bars(), { initialBalance: 0 })).trades).toHaveLength(0);
  });

  test.each(['baseline', 'stress', 'severe'])('%s single and one-member shared fills agree', async (costScenario) => {
    arrange(signalOnce());
    const costModel = { spreadPips: 0, slippagePips: 0.5, commissionPerLot: -2 };
    const one = await single(bars(), { costScenario, costModel });
    const portfolio = await shared(bars(), { costScenario, costModel });
    expect(portfolio.errors).toEqual([]);
    expect(portfolio.trades).toHaveLength(one.trades.length);
    for (const key of ['entryTime', 'exitTime', 'entryPrice', 'exitPrice', 'lotSize', 'commission', 'profitLoss']) {
      expect(portfolio.trades[0][key]).toEqual(one.trades[0][key]);
    }
  });

  test('shared replay respects its exclusive end even when the provider returns extra candles', async () => {
    arrange(signalOnce());
    const result = await shared(bars(), { endExclusive: iso(253) });
    expect(Date.parse(result.trades[0].exitTime)).toBeLessThan(Date.parse(iso(253)));
  });

  test('shared lower-timeframe execution agrees with single execution and keeps equity chronological', async () => {
    getStrategyExecutionConfig.mockReturnValue({ timeframe: '1h', higherTimeframe: '4h', entryTimeframe: '15m' });
    const candles = bars();
    const lower = bars(320 * 4, 0.25);
    candles[251] = { ...candles[251], high: 125, low: 85 };
    lower[251 * 4] = { ...lower[251 * 4], high: 125 };
    lower[251 * 4 + 1] = { ...lower[251 * 4 + 1], low: 85 };
    arrange(signalOnce());
    const one = await single(candles, { lowerTfCandles: lower });
    const portfolio = await shared(candles, { fetchCandles: async (_symbol, _tf, role) => ({
      candles: role === 'primary' ? candles : role === 'entry' ? lower : [], inRangeCandles: candles.slice(250),
    }) });
    expect(portfolio.errors).toEqual([]);
    expect(one.trades[0].exitReason).toBe('TP_HIT');
    for (const key of ['entryTime', 'exitTime', 'exitPrice', 'profitLoss']) {
      expect(portfolio.trades[0][key]).toEqual(one.trades[0][key]);
    }
    for (const curve of [one.equityCurve, portfolio.equityCurve]) {
      expect(curve.every((point, i) => !i || Date.parse(point.time) >= Date.parse(curve[i - 1].time))).toBe(true);
    }
  });
});

describe('core reproducibility identity', () => {
  test.each(['engine', 'management', 'structureManagement', 'entryPolicy', 'timeframeUtils'])('%s implementation changes invalidate core identities', (component) => {
    expect(identities.getCoreContractHashes()[component]).toMatch(/^[a-f0-9]{64}$/);
    const base = { source: 'core', strategyType: 'Momentum', parameters: {}, dataSnapshot: { snapshotId: 'fixed' } };
    const a = identities.buildResearchIdentity(base, { coreContractHashes: { [component]: 'a' } });
    const b = identities.buildResearchIdentity(base, { coreContractHashes: { [component]: 'b' } });
    expect(a.researchIdentity).not.toBe(b.researchIdentity);
  });

  test('risk and execution settings change the saved identity', async () => {
    arrange(signalOnce());
    const a = await single(bars());
    const b = await single(bars(), { executionPolicy: { ...policy, duplicateEntryWindowBars: 3 } });
    expect(a.researchIdentity).not.toBe(b.researchIdentity);
    expect(a.identityInputs).toMatchObject({ riskContract: { initialBalance: 1000 } });
  });

  test('a supplied identity cannot mask the implementation and contract actually executed', async () => {
    arrange(signalOnce());
    const result = await single(bars(), { researchIdentity: 'outdated-request-identity' });
    expect(result.researchIdentity).not.toBe('outdated-request-identity');
    expect(result.requestedResearchIdentity).toBe('outdated-request-identity');
    const { sha256, stableStringify } = require('../src/services/backtestDataQualityService');
    expect(result.researchIdentity).toBe(sha256(stableStringify(result.identityInputs)));
  });
});
