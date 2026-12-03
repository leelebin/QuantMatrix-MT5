const fs = require('fs');
const path = require('path');

const XauusdLiquidityProbabilityScalpV1 = require('../src/symbolCustom/logics/XauusdLiquidityProbabilityScalpV1');

const {
  XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1,
  XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1_VERSION,
} = XauusdLiquidityProbabilityScalpV1;

function isoMinutes(base, offset) {
  return new Date(base.getTime() + offset * 60 * 1000).toISOString();
}

function candle(time, open, high, low, close, spread = 20) {
  return { time, open, high, low, close, spread };
}

function buildTrendCandles({
  count = 100,
  start = 2340,
  step = 0.08,
  minutesPerBar = 5,
  bearish = false,
} = {}) {
  const base = new Date('2026-07-08T00:00:00Z');
  const candles = [];
  for (let index = 0; index < count; index += 1) {
    const close = start + (bearish ? -step * index : step * index);
    const open = close + (bearish ? step * 0.4 : -step * 0.4);
    candles.push(candle(
      isoMinutes(base, index * minutesPerBar),
      open,
      Math.max(open, close) + 1.2,
      Math.min(open, close) - 1.2,
      close,
      20
    ));
  }
  return candles;
}

function buildBuyEntryCandles({ currentSpread = 20 } = {}) {
  const base = new Date('2026-07-08T12:00:00Z');
  const candles = [];
  let price = 2352;
  for (let index = 0; index < 119; index += 1) {
    price += 0.01;
    const low = index >= 104 ? 2350.1 : price - 0.35;
    candles.push(candle(
      isoMinutes(base, index),
      price - 0.05,
      price + 0.35,
      low,
      price,
      20
    ));
  }
  candles.push(candle(isoMinutes(base, 119), 2350.05, 2351.2, 2349.6, 2350.9, currentSpread));
  return candles;
}

function buildSellEntryCandles() {
  const base = new Date('2026-07-08T12:00:00Z');
  const candles = [];
  let price = 2352;
  for (let index = 0; index < 119; index += 1) {
    price -= 0.01;
    const high = index >= 104 ? 2350.1 : price + 0.35;
    candles.push(candle(
      isoMinutes(base, index),
      price + 0.05,
      high,
      price - 0.35,
      price,
      20
    ));
  }
  candles.push(candle(isoMinutes(base, 119), 2350.05, 2350.6, 2348.8, 2349.15, 20));
  return candles;
}

function buildBuyContext(strategy, overrides = {}) {
  const parameters = {
    ...strategy.getDefaultParameters(),
    enabled: true,
    ...(overrides.parameters || {}),
  };
  return {
    scope: 'backtest',
    symbol: 'XAUUSD',
    currentUtcHour: 14,
    candles: {
      entry: buildBuyEntryCandles(overrides.entryOptions || {}),
      setup: buildTrendCandles({ count: 100, start: 2340, step: 0.08, minutesPerBar: 5 }),
      higher: buildTrendCandles({ count: 80, start: 2330, step: 0.18, minutesPerBar: 15 }),
      ...(overrides.candles || {}),
    },
    parameters,
    ...overrides.context,
  };
}

function buildSellContext(strategy, overrides = {}) {
  const parameters = {
    ...strategy.getDefaultParameters(),
    enabled: true,
    ...(overrides.parameters || {}),
  };
  return {
    scope: 'backtest',
    symbol: 'XAUUSD',
    currentUtcHour: 14,
    candles: {
      entry: buildSellEntryCandles(),
      setup: buildTrendCandles({ count: 100, start: 2365, step: 0.08, minutesPerBar: 5, bearish: true }),
      higher: buildTrendCandles({ count: 80, start: 2370, step: 0.18, minutesPerBar: 15, bearish: true }),
      ...(overrides.candles || {}),
    },
    parameters,
    ...overrides.context,
  };
}

describe('XauusdLiquidityProbabilityScalpV1', () => {
  test('defaults are disabled and expose the dedicated logic id', () => {
    const strategy = new XauusdLiquidityProbabilityScalpV1();

    expect(strategy.name).toBe(XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1);
    expect(XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1_VERSION).toBe(1);
    expect(strategy.getDefaultParameters()).toEqual(expect.objectContaining({
      logicId: XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1,
      enabled: false,
      tpUsd: 5,
      slUsd: 5,
      minBuyProbability: 0.62,
      minSellProbability: 0.62,
      minProbabilityEdge: 0.08,
      entryMinProbabilityEdge: 0,
      entryMaxAtrToTpRatio: null,
      entryMaxSweepBarsSince: null,
      entryMaxPostSweepDistanceAtr: null,
      entryDayHourSideFallbackEnabled: false,
      entryDayHourSideFallbackSessionRangesUtc: [[7, 20]],
      entryDayHourSideFallbackMinProbability: 0.68,
      entryDayHourSideFallbackMinProbabilityEdge: 0.22,
      entryDayHourSideFallbackMaxAtrToTpRatio: 0.95,
      entryDayHourSideFallbackMaxSweepBarsSince: 1,
      entryDayHourSideFallbackMaxPostSweepDistanceAtr: 1.5,
      entryDayHourSideRulesUtc: [],
      blockNewsWindow: true,
    }));
  });

  test('enabled=false returns STRATEGY_DISABLED before evaluating market context', () => {
    const strategy = new XauusdLiquidityProbabilityScalpV1();

    const result = strategy.analyze({
      scope: 'backtest',
      symbol: 'XAUUSD',
      parameters: strategy.getDefaultParameters(),
    });

    expect(result).toEqual(expect.objectContaining({
      signal: 'NONE',
      status: 'FILTERED',
      reasonCode: 'STRATEGY_DISABLED',
    }));
  });

  test('triggers BUY after low-side liquidity sweep and fast reclaim', () => {
    const strategy = new XauusdLiquidityProbabilityScalpV1();
    const result = strategy.analyze(buildBuyContext(strategy));

    expect(result).toEqual(expect.objectContaining({
      signal: 'BUY',
      status: 'TRIGGERED',
      confidence: expect.any(Number),
      riskReward: 1,
    }));
    expect(result.entry).toBeCloseTo(2350.9, 5);
    expect(result.sl).toBeCloseTo(2345.9, 5);
    expect(result.tp).toBeCloseTo(2355.9, 5);
    expect(result.metadata).toEqual(expect.objectContaining({
      setupType: 'xauusd_liquidity_probability_scalp',
      module: 'LIQUIDITY_PROBABILITY_SCALP',
      buyProbability: expect.any(Number),
      sellProbability: expect.any(Number),
      noTradeProbability: expect.any(Number),
      costAdjustedMinProbability: expect.any(Number),
      probabilityEdge: expect.any(Number),
    }));
    expect(result.metadata.buyProbability).toBeGreaterThanOrEqual(0.62);
    expect(result.metadata.probabilityEdge).toBeGreaterThanOrEqual(0.08);
    expect(result.metadata.liquiditySweep.level.type).toContain('RECENT');
    expect(result.exitPlan.breakeven.enabled).toBe(true);
    expect(result.exitPlan.timeExit.maxHoldMinutes).toBe(45);
  });

  test('triggers SELL after high-side liquidity sweep and rejection', () => {
    const strategy = new XauusdLiquidityProbabilityScalpV1();
    const result = strategy.analyze(buildSellContext(strategy));

    expect(result).toEqual(expect.objectContaining({
      signal: 'SELL',
      status: 'TRIGGERED',
      confidence: expect.any(Number),
      riskReward: 1,
    }));
    expect(result.entry).toBeCloseTo(2349.15, 5);
    expect(result.sl).toBeCloseTo(2354.15, 5);
    expect(result.tp).toBeCloseTo(2344.15, 5);
    expect(result.metadata.sellProbability).toBeGreaterThanOrEqual(0.62);
    expect(result.metadata.probabilityEdge).toBeGreaterThanOrEqual(0.08);
    expect(result.metadata.liquiditySweep.level.type).toContain('RECENT_SWING_HIGH');
  });

  test('returns no trade when probability edge is not large enough', () => {
    const strategy = new XauusdLiquidityProbabilityScalpV1();
    const result = strategy.analyze(buildBuyContext(strategy, {
      parameters: { minProbabilityEdge: 0.95 },
    }));

    expect(result).toEqual(expect.objectContaining({
      signal: 'NONE',
      status: 'NO_SETUP',
      reasonCode: 'NO_TRADE_PROBABILITY_DOMINANT',
    }));
    expect(result.metadata.buyProbability).toBeGreaterThan(result.metadata.sellProbability);
  });

  test('filters entries outside configured UTC day/hour/side rules', () => {
    const strategy = new XauusdLiquidityProbabilityScalpV1();
    const blocked = strategy.analyze(buildBuyContext(strategy, {
      parameters: {
        entryDayHourSideRulesUtc: ['1_14_BUY'],
      },
    }));
    const allowed = strategy.analyze(buildBuyContext(strategy, {
      parameters: {
        entryDayHourSideRulesUtc: ['3_14_BUY'],
      },
    }));

    expect(blocked).toEqual(expect.objectContaining({
      signal: 'NONE',
      status: 'NO_SETUP',
      reasonCode: 'NO_TRADE_PROBABILITY_DOMINANT',
    }));
    expect(blocked.metadata.debug.dayHourSideAllowed).toBe(false);
    expect(allowed.signal).toBe('BUY');
  });

  test('allows configured strong fallback outside UTC day/hour/side rules', () => {
    const strategy = new XauusdLiquidityProbabilityScalpV1();
    const result = strategy.analyze(buildBuyContext(strategy, {
      parameters: {
        entryDayHourSideRulesUtc: ['1_14_BUY'],
        entryDayHourSideFallbackEnabled: true,
        entryDayHourSideFallbackSessionRangesUtc: [[14, 15]],
        entryDayHourSideFallbackMinProbability: 0.5,
        entryDayHourSideFallbackMinProbabilityEdge: 0,
        entryDayHourSideFallbackMaxAtrToTpRatio: null,
        entryDayHourSideFallbackMaxSweepBarsSince: null,
        entryDayHourSideFallbackMaxPostSweepDistanceAtr: null,
      },
    }));

    expect(result.signal).toBe('BUY');
    expect(result.metadata.debug.dayHourSideAllowed).toBe(false);
    expect(result.metadata.debug.dayHourSideFallbackAllowed).toBe(true);
  });

  test('filters entries with post-signal metadata thresholds', () => {
    const strategy = new XauusdLiquidityProbabilityScalpV1();
    const result = strategy.analyze(buildBuyContext(strategy, {
      parameters: {
        minProbabilityEdge: 0,
        entryMinProbabilityEdge: 0.95,
      },
    }));

    expect(result).toEqual(expect.objectContaining({
      signal: 'NONE',
      status: 'NO_SETUP',
      reasonCode: 'NO_TRADE_PROBABILITY_DOMINANT',
    }));
    expect(result.metadata.debug.entryMetadataPassed).toBe(false);
  });

  test('filters entries when current spread is wider than the recent average and absolute point cap', () => {
    const strategy = new XauusdLiquidityProbabilityScalpV1();
    const result = strategy.analyze(buildBuyContext(strategy, {
      entryOptions: { currentSpread: 200 },
    }));

    expect(result).toEqual(expect.objectContaining({
      signal: 'NONE',
      status: 'FILTERED',
      reasonCode: 'SPREAD_POINTS_TOO_WIDE',
    }));
  });

  test('news blackout blocks new scalp entries', () => {
    const strategy = new XauusdLiquidityProbabilityScalpV1();
    const result = strategy.analyze(buildBuyContext(strategy, {
      context: {
        isNewsBlackout: true,
        newsReason: 'FOMC',
      },
    }));

    expect(result).toEqual(expect.objectContaining({
      signal: 'NONE',
      status: 'FILTERED',
      reasonCode: 'NEWS_BLACKOUT',
    }));
  });

  test('live scope requires engine live readiness flag', () => {
    const strategy = new XauusdLiquidityProbabilityScalpV1();

    const blocked = strategy.analyze({
      scope: 'live',
      symbol: 'XAUUSD',
      parameters: { ...strategy.getDefaultParameters(), enabled: true },
    });
    const allowed = strategy.analyze(buildBuyContext(strategy, {
      context: {
        scope: 'live',
        liveAnalysisAllowed: true,
      },
    }));

    expect(blocked).toEqual(expect.objectContaining({
      signal: 'NONE',
      status: 'BLOCKED',
      reasonCode: 'SYMBOL_CUSTOM_LIVE_NOT_ALLOWED',
    }));
    expect(allowed.signal).toBe('BUY');
  });

  test('source stays isolated from legacy execution and strategy services', () => {
    const source = fs.readFileSync(
      path.join(__dirname, '..', 'src/symbolCustom/logics/XauusdLiquidityProbabilityScalpV1.js'),
      'utf8'
    );

    expect(source).not.toMatch(/tradeExecutor|riskManager|paperTradingService|src\/strategies|\.\.\/strategies/);
  });
});
