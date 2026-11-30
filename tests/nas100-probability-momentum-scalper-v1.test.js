const Nas100ProbabilityMomentumScalperV1 = require('../src/symbolCustom/logics/Nas100ProbabilityMomentumScalperV1');
const breakevenService = require('../src/services/breakevenService');

const {
  NAS100_PROBABILITY_MOMENTUM_SCALPER_V1,
  NAS100_PROBABILITY_MOMENTUM_SCALPER_V1_VERSION,
} = Nas100ProbabilityMomentumScalperV1;

function isoMinutes(base, offset) {
  return new Date(base.getTime() + offset * 60 * 1000).toISOString();
}

function candle(time, open, high, low, close, spread = 20, tickVolume = 1000) {
  return { time, open, high, low, close, spread, tickVolume };
}

function buildTrendCandles({
  count = 120,
  start = 29600,
  step = 3,
  minutesPerBar = 5,
  bearish = false,
  base = new Date('2026-07-09T00:00:00Z'),
} = {}) {
  const candles = [];
  for (let index = 0; index < count; index += 1) {
    const close = start + (bearish ? -step * index : step * index);
    const open = close + (bearish ? step * 0.4 : -step * 0.4);
    candles.push(candle(
      isoMinutes(base, index * minutesPerBar),
      open,
      Math.max(open, close) + 10,
      Math.min(open, close) - 18,
      close,
      20,
      1200 + index
    ));
  }
  return candles;
}

function buildBuyEntryCandles() {
  const base = new Date('2026-07-09T08:00:00Z');
  const candles = [];
  let price = 29945;
  for (let index = 0; index < 118; index += 1) {
    price += 0.4;
    candles.push(candle(isoMinutes(base, index), price - 0.25, price + 3.5, price - 3.5, price, 20));
  }
  for (let index = 118; index < 139; index += 1) {
    price -= 0.75;
    candles.push(candle(isoMinutes(base, index), price + 0.35, price + 3, price - 4.5, price, 20));
  }
  candles.push(candle(isoMinutes(base, 139), price - 1.2, price + 13, price - 5, price + 10.5, 20));
  return candles;
}

function buildSellEntryCandles() {
  const base = new Date('2026-07-09T08:00:00Z');
  const candles = [];
  let price = 30005;
  for (let index = 0; index < 118; index += 1) {
    price -= 0.4;
    candles.push(candle(isoMinutes(base, index), price + 0.25, price + 3.5, price - 3.5, price, 20));
  }
  for (let index = 118; index < 139; index += 1) {
    price += 0.75;
    candles.push(candle(isoMinutes(base, index), price - 0.35, price + 4.5, price - 3, price, 20));
  }
  candles.push(candle(isoMinutes(base, 139), price + 1.2, price + 5, price - 13, price - 10.5, 20));
  return candles;
}

function buildBuyContext(strategy, overrides = {}) {
  const parameters = {
    ...strategy.getDefaultParameters(),
    ...(overrides.parameters || {}),
  };
  return {
    scope: 'backtest',
    symbol: 'NAS100',
    candles: {
      entry: buildBuyEntryCandles(),
      setup: buildTrendCandles({ count: 130, start: 29600, step: 3, minutesPerBar: 5 }),
      higher: buildTrendCandles({ count: 100, start: 29200, step: 7, minutesPerBar: 15 }),
      macro: buildTrendCandles({ count: 90, start: 28000, step: 18, minutesPerBar: 60 }),
      ...(overrides.candles || {}),
    },
    parameters,
    ...overrides.context,
  };
}

function buildSellContext(strategy, overrides = {}) {
  const parameters = {
    ...strategy.getDefaultParameters(),
    ...(overrides.parameters || {}),
  };
  return {
    scope: 'backtest',
    symbol: 'NAS100',
    candles: {
      entry: buildSellEntryCandles(),
      setup: buildTrendCandles({ count: 130, start: 30350, step: 3, minutesPerBar: 5, bearish: true }),
      higher: buildTrendCandles({ count: 100, start: 30700, step: 7, minutesPerBar: 15, bearish: true }),
      macro: buildTrendCandles({ count: 90, start: 31800, step: 18, minutesPerBar: 60, bearish: true }),
      ...(overrides.candles || {}),
    },
    parameters,
    ...overrides.context,
  };
}

describe('Nas100ProbabilityMomentumScalperV1', () => {
  test('defaults expose the dedicated NAS100 probability momentum logic', () => {
    const strategy = new Nas100ProbabilityMomentumScalperV1();

    expect(strategy.name).toBe(NAS100_PROBABILITY_MOMENTUM_SCALPER_V1);
    expect(NAS100_PROBABILITY_MOMENTUM_SCALPER_V1_VERSION).toBe(1);
    expect(strategy.getDefaultParameters()).toEqual(expect.objectContaining({
      symbol: 'NAS100',
      setupTimeframe: '5m',
      entryTimeframe: '1m',
      higherTimeframe: '15m',
      macroTimeframe: '1h',
      allowedEntryUtcHours: [7, 8, 9, 10, 11, 13, 14, 15],
      maxTrendSeparationByUtcHour: { 9: 0.75 },
      blockedBuyUtcHours: [8, 11],
      blockedSellUtcHours: [14],
      blockedWickTurnBuyUtcHours: [],
      blockedWickTurnSellUtcHours: [],
      requireStrongTurnBuyUtcHours: [],
      requireStrongTurnSellUtcHours: [],
      entrySessionRangesUtc: [[7, 16]],
      enableSweepReversal: false,
      enableSweepBuy: true,
      enableSweepSell: false,
      blockedSweepLevelTypes: ['ROUND_NUMBER_HIGH'],
      minTrendProbability: 0.62,
      minSweepProbability: 0.64,
      minTrendProbabilityEdge: 0.08,
      minSweepProbabilityEdge: 0.1,
      tpAtrMultiplier: 0.65,
      slAtrMultiplier: 0.6,
      cooldownBarsAfterAnyExit: 3,
      maxDailyTrades: 10,
      blockNewsWindow: true,
    }));
  });

  test('enabled=false returns STRATEGY_DISABLED before market evaluation', () => {
    const strategy = new Nas100ProbabilityMomentumScalperV1();
    const result = strategy.analyze({
      scope: 'backtest',
      symbol: 'NAS100',
      parameters: { ...strategy.getDefaultParameters(), enabled: false },
    });

    expect(result).toEqual(expect.objectContaining({
      signal: 'NONE',
      status: 'FILTERED',
      reasonCode: 'STRATEGY_DISABLED',
    }));
  });

  test('blocks live analysis unless live readiness is explicit', () => {
    const strategy = new Nas100ProbabilityMomentumScalperV1();
    const result = strategy.analyze({
      scope: 'live',
      symbol: 'NAS100',
      parameters: strategy.getDefaultParameters(),
    });

    expect(result).toEqual(expect.objectContaining({
      signal: 'NONE',
      status: 'BLOCKED',
      reasonCode: 'SYMBOL_CUSTOM_LIVE_NOT_ALLOWED',
    }));
  });

  test('triggers BUY after M15/H1 aligned M5 VWAP trend pullback and M1 turn', () => {
    const strategy = new Nas100ProbabilityMomentumScalperV1();
    const result = strategy.analyze(buildBuyContext(strategy));

    expect(result).toEqual(expect.objectContaining({
      signal: 'BUY',
      status: 'TRIGGERED',
      confidence: expect.any(Number),
    }));
    expect(result.tp).toBeGreaterThan(result.entry);
    expect(result.sl).toBeLessThan(result.entry);
    expect(result.metadata).toEqual(expect.objectContaining({
      setupType: 'nas100_probability_momentum_scalper',
      module: 'NAS100_PROBABILITY_MOMENTUM_SCALPER',
      mode: 'TREND_PULLBACK',
      buyProbability: expect.any(Number),
      sellProbability: expect.any(Number),
      noTradeProbability: expect.any(Number),
      probabilityEdge: expect.any(Number),
      costAdjustedMinProbability: expect.any(Number),
    }));
    expect(result.metadata.buyProbability).toBeGreaterThanOrEqual(0.62);
    expect(result.metadata.probabilityEdge).toBeGreaterThanOrEqual(0.08);
    expect(result.exitPlan.breakeven.enabled).toBe(true);
    expect(result.exitPlan.timeExit.maxHoldMinutes).toBe(45);
    expect(() => breakevenService.normalizeExitPlan(result.exitPlan)).not.toThrow();
  });

  test('triggers SELL after aligned bearish trend rebound failure and M1 turn', () => {
    const strategy = new Nas100ProbabilityMomentumScalperV1();
    const result = strategy.analyze(buildSellContext(strategy));

    expect(result).toEqual(expect.objectContaining({
      signal: 'SELL',
      status: 'TRIGGERED',
      confidence: expect.any(Number),
    }));
    expect(result.tp).toBeLessThan(result.entry);
    expect(result.sl).toBeGreaterThan(result.entry);
    expect(result.metadata.mode).toBe('TREND_PULLBACK');
    expect(result.metadata.sellProbability).toBeGreaterThanOrEqual(0.62);
    expect(result.metadata.probabilityEdge).toBeGreaterThanOrEqual(0.08);
  });

  test('default sweep filters block weak high-round-number sweep sells without blocking trend sells', () => {
    const strategy = new Nas100ProbabilityMomentumScalperV1();
    const parameters = strategy.getDefaultParameters();

    expect(Nas100ProbabilityMomentumScalperV1._internals.isSweepSideEnabled('BUY', parameters)).toBe(true);
    expect(Nas100ProbabilityMomentumScalperV1._internals.isSweepSideEnabled('SELL', parameters)).toBe(false);
    expect(Nas100ProbabilityMomentumScalperV1._internals.isSweepLevelBlocked({
      type: 'RECENT_SWING_HIGH+ROUND_NUMBER_HIGH',
    }, parameters)).toBe(true);

    const trendSell = strategy.analyze(buildSellContext(strategy));
    expect(trendSell.signal).toBe('SELL');
    expect(trendSell.metadata.mode).toBe('TREND_PULLBACK');
  });

  test('hour-side gate blocks configured weak BUY contexts', () => {
    const strategy = new Nas100ProbabilityMomentumScalperV1();
    const parameters = strategy.getDefaultParameters();

    expect(Nas100ProbabilityMomentumScalperV1._internals.evaluateHourSidePatternGate({
      side: 'BUY',
      assessment: { mode: 'TREND_PULLBACK', pullback: { turn: { wickPassed: true, directionalRatioPassed: true } } },
    }, 8, parameters)).toEqual(expect.objectContaining({
      passed: false,
      reasonCode: 'BUY_UTC_HOUR_BLOCKED',
    }));

    expect(Nas100ProbabilityMomentumScalperV1._internals.evaluateHourSidePatternGate({
      side: 'BUY',
      assessment: { mode: 'TREND_PULLBACK', pullback: { turn: { wickPassed: true, directionalRatioPassed: true } } },
    }, 11, parameters)).toEqual(expect.objectContaining({
      passed: false,
      reasonCode: 'BUY_UTC_HOUR_BLOCKED',
    }));

    expect(Nas100ProbabilityMomentumScalperV1._internals.evaluateHourSidePatternGate({
      side: 'SELL',
      assessment: { mode: 'TREND_PULLBACK', pullback: { turn: { wickPassed: true, directionalRatioPassed: true } } },
    }, 14, parameters)).toEqual(expect.objectContaining({
      passed: false,
      reasonCode: 'SELL_UTC_HOUR_BLOCKED',
    }));

    expect(Nas100ProbabilityMomentumScalperV1._internals.evaluateHourSidePatternGate({
      side: 'BUY',
      assessment: { mode: 'TREND_PULLBACK', pullback: { turn: { wickPassed: false, directionalRatioPassed: true } } },
    }, 9, { ...parameters, requireStrongTurnBuyUtcHours: [9] })).toEqual(expect.objectContaining({
      passed: false,
      reasonCode: 'BUY_UTC_HOUR_REQUIRES_STRONG_TURN',
    }));

    expect(Nas100ProbabilityMomentumScalperV1._internals.evaluateHourSidePatternGate({
      side: 'SELL',
      assessment: { mode: 'TREND_PULLBACK', pullback: { turn: { wickPassed: false, directionalRatioPassed: true } } },
    }, 9, parameters, {
      setup: { separationAtr: 0.82 },
      higher: { separationAtr: 0.91 },
    })).toEqual(expect.objectContaining({
      passed: false,
      reasonCode: 'UTC_HOUR_TREND_TOO_EXTENDED',
      maxTrendSeparationAtr: 0.75,
    }));

    expect(Nas100ProbabilityMomentumScalperV1._internals.evaluateHourSidePatternGate({
      side: 'SELL',
      assessment: { mode: 'TREND_PULLBACK', pullback: { turn: { wickPassed: false, directionalRatioPassed: true } } },
    }, 9, parameters, {
      setup: { separationAtr: 0.62 },
      higher: { separationAtr: 0.9 },
    }).passed).toBe(true);

    expect(Nas100ProbabilityMomentumScalperV1._internals.evaluateHourSidePatternGate({
      side: 'BUY',
      assessment: { mode: 'TREND_PULLBACK', pullback: { turn: { wickPassed: true, directionalRatioPassed: true } } },
    }, 10, { ...parameters, blockedWickTurnBuyUtcHours: [10] })).toEqual(expect.objectContaining({
      passed: false,
      reasonCode: 'BUY_UTC_HOUR_WICK_TURN_BLOCKED',
    }));

    expect(Nas100ProbabilityMomentumScalperV1._internals.evaluateHourSidePatternGate({
      side: 'SELL',
      assessment: { mode: 'TREND_PULLBACK', pullback: { turn: { wickPassed: false, directionalRatioPassed: false } } },
    }, 8, parameters).passed).toBe(true);
  });

  test('returns no trade when required probability edge is too high', () => {
    const strategy = new Nas100ProbabilityMomentumScalperV1();
    const result = strategy.analyze(buildBuyContext(strategy, {
      parameters: {
        minTrendProbabilityEdge: 0.95,
      },
    }));

    expect(result).toEqual(expect.objectContaining({
      signal: 'NONE',
      status: 'NO_SETUP',
      reasonCode: 'NO_TRADE_PROBABILITY_DOMINANT',
    }));
    expect(result.metadata.debug.buyProbability).toBeGreaterThan(result.metadata.debug.sellProbability);
  });

  test('filters abnormal spread before entry', () => {
    const strategy = new Nas100ProbabilityMomentumScalperV1();
    const entry = buildBuyEntryCandles();
    entry[entry.length - 1].spread = 300;
    const result = strategy.analyze(buildBuyContext(strategy, {
      candles: { entry },
    }));

    expect(result).toEqual(expect.objectContaining({
      signal: 'NONE',
      status: 'FILTERED',
      reasonCode: 'SPREAD_POINTS_TOO_WIDE',
    }));
  });
});
