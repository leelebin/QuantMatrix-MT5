const XauusdAsiaRangeBreakoutLnNyV1 = require('../src/symbolCustom/logics/XauusdAsiaRangeBreakoutLnNyV1');

function buildEntryCandles({ direction = 'BUY', wideAsia = false, falseBreakdown = false, wideSpread = false } = {}) {
  const candles = [];
  const startMs = Date.parse('2026-05-04T00:00:00Z');
  const base = direction === 'BUY' ? 2300 : 2350;
  const asiaWidth = wideAsia ? 5 : 0.35;

  for (let index = 0; index < 84; index += 1) {
    const time = new Date(startMs + index * 5 * 60 * 1000).toISOString();
    const wave = ((index % 6) - 2.5) * 0.03;
    const open = base + wave;
    const close = base - wave;
    candles.push({
      time,
      open,
      high: Math.max(open, close) + asiaWidth,
      low: Math.min(open, close) - asiaWidth,
      close,
      volume: 100,
      tickVolume: 100,
      spread: wideSpread ? 120 : 20,
    });
  }

  const highs = candles.map((candle) => candle.high);
  const lows = candles.map((candle) => candle.low);
  const asiaHigh = Math.max(...highs);
  const asiaLow = Math.min(...lows);

  if (direction === 'BUY') {
    candles.push({
      time: new Date(startMs + 84 * 5 * 60 * 1000).toISOString(),
      open: asiaHigh - 0.4,
      high: asiaHigh - 0.1,
      low: asiaHigh - 0.7,
      close: asiaHigh - 0.25,
      volume: 120,
      tickVolume: 120,
      spread: wideSpread ? 120 : 20,
    });
    candles.push({
      time: new Date(startMs + 85 * 5 * 60 * 1000).toISOString(),
      open: asiaHigh - 0.2,
      high: asiaHigh + 1.8,
      low: asiaHigh - 0.35,
      close: asiaHigh + 1.55,
      volume: 240,
      tickVolume: 240,
      spread: wideSpread ? 120 : 20,
    });
  } else {
    candles.push({
      time: new Date(startMs + 84 * 5 * 60 * 1000).toISOString(),
      open: asiaLow + 0.4,
      high: asiaLow + 0.7,
      low: asiaLow + 0.1,
      close: asiaLow + 0.25,
      volume: 120,
      tickVolume: 120,
      spread: wideSpread ? 120 : 20,
    });
    candles.push({
      time: new Date(startMs + 85 * 5 * 60 * 1000).toISOString(),
      open: asiaLow + 0.2,
      high: asiaLow + 0.35,
      low: falseBreakdown ? asiaLow - 4.5 : asiaLow - 1.8,
      close: asiaLow - 1.55,
      volume: 240,
      tickVolume: 240,
      spread: wideSpread ? 120 : 20,
    });
  }

  return candles;
}

function buildSetupCandles({ direction = 'BUY' } = {}) {
  const candles = [];
  const startMs = Date.parse('2026-05-03T15:00:00Z');
  let close = direction === 'BUY' ? 2285 : 2365;
  for (let index = 0; index < 66; index += 1) {
    const time = new Date(startMs + index * 15 * 60 * 1000).toISOString();
    const drift = direction === 'BUY' ? 0.18 : -0.18;
    const open = close;
    close = open + drift;
    candles.push({
      time,
      open,
      high: Math.max(open, close) + 0.45,
      low: Math.min(open, close) - 0.45,
      close,
      volume: 180,
      tickVolume: 180,
      spread: 20,
    });
  }
  return candles;
}

function buildHigherCandles({ direction = 'BUY', strongReverse = false } = {}) {
  const candles = [];
  const startMs = Date.parse('2026-05-01T00:00:00Z');
  let close = direction === 'BUY' ? 2260 : 2390;
  for (let index = 0; index < 80; index += 1) {
    const time = new Date(startMs + index * 60 * 60 * 1000).toISOString();
    const drift = strongReverse
      ? (direction === 'BUY' ? -1.5 : 1.5)
      : (direction === 'BUY' ? 0.25 : -0.25);
    const open = close;
    close = open + drift;
    candles.push({
      time,
      open,
      high: Math.max(open, close) + 3,
      low: Math.min(open, close) - 3,
      close,
      volume: 600,
      tickVolume: 600,
      spread: 20,
    });
  }
  return candles;
}

function buildContext({ direction = 'BUY', parameters = {}, entryOverrides = {}, higherOverrides = {}, overrides = {} } = {}) {
  const entry = buildEntryCandles({ direction, ...entryOverrides });
  const setup = buildSetupCandles({ direction });
  const higher = buildHigherCandles({ direction, ...higherOverrides });
  return {
    scope: 'backtest',
    symbol: 'XAUUSD',
    symbolCustomName: 'XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1',
    logicName: 'XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1',
    timeframes: {
      setupTimeframe: '15m',
      entryTimeframe: '5m',
      higherTimeframe: '1h',
    },
    candles: { setup, entry, higher },
    currentBar: entry[entry.length - 1],
    currentIndex: entry.length - 1,
    currentUtcHour: 7,
    parameters: {
      enabled: true,
      maxDailyTrades: 0,
      minSignalScore: 70,
      spreadAtrMaxRatio: 1,
      rejectIfAtrMedianUnavailable: false,
      ...parameters,
    },
    ...overrides,
  };
}

describe('XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1', () => {
  test('incremental ATR and EMA match the original full-series calculations', () => {
    const candles = buildEntryCandles({ direction: 'BUY' });
    const atrCache = {};
    const emaCache = {};
    const history = [];

    candles.forEach((row) => {
      history.push(row);
      const incrementalAtr = XauusdAsiaRangeBreakoutLnNyV1.updateIncrementalAtrSeries(atrCache, history, 14);
      const incrementalEma = XauusdAsiaRangeBreakoutLnNyV1.updateIncrementalEmaSeries(emaCache, history, 20);
      expect(incrementalAtr).toEqual(XauusdAsiaRangeBreakoutLnNyV1.calculateAtrSeries(history, 14));
      expect(incrementalEma).toEqual(XauusdAsiaRangeBreakoutLnNyV1.calculateEmaSeries(history.map((item) => item.close), 20));
    });
  });

  test('rolling ATR median matches the original fixed lookback median', () => {
    const atrSeries = [null, 1, 4, 2, 3, 8, 5, 7, 6];
    const cache = {};
    const parameters = { atrMedianLookbackBars: 4, minAtrMedianSamples: 2 };

    for (let index = 0; index < atrSeries.length; index += 1) {
      const expectedValues = atrSeries
        .slice(Math.max(0, index - parameters.atrMedianLookbackBars), index)
        .filter(Number.isFinite)
        .sort((left, right) => left - right);
      const expected = expectedValues.length < parameters.minAtrMedianSamples
        ? null
        : (expectedValues.length % 2
          ? expectedValues[Math.floor(expectedValues.length / 2)]
          : (expectedValues[(expectedValues.length / 2) - 1] + expectedValues[expectedValues.length / 2]) / 2);
      expect(XauusdAsiaRangeBreakoutLnNyV1.calculateRollingMedianAtr(
        cache,
        atrSeries,
        index,
        parameters,
      )).toEqual({ medianAtr: expected, sampleCount: expectedValues.length });
    }
  });

  test('default parameters keep the draft disabled', () => {
    const logic = new XauusdAsiaRangeBreakoutLnNyV1();
    const result = logic.analyze({
      scope: 'backtest',
      symbol: 'XAUUSD',
      parameters: {},
    });

    expect(result).toEqual(expect.objectContaining({
      signal: 'NONE',
      reasonCode: 'STRATEGY_DISABLED',
    }));
  });

  test('BUY setup emits an Asia high breakout signal with TP1/TP2 metadata', () => {
    const logic = new XauusdAsiaRangeBreakoutLnNyV1();
    const result = logic.analyze(buildContext({ direction: 'BUY' }));

    expect(result.signal).toBe('BUY');
    expect(result.sl).toBeLessThan(result.entry);
    expect(result.tp).toBeGreaterThan(result.entry);
    expect(result.riskReward).toBe(2);
    expect(result.marketQualityScore).toBeGreaterThanOrEqual(result.marketQualityThreshold);
    expect(result.metadata).toEqual(expect.objectContaining({
      source: 'symbolCustom',
      symbolCustomName: 'XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1',
      logicName: 'XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1',
      setupType: 'xauusd_asia_range_breakout_ln_ny',
      module: 'ASIA_RANGE_BREAKOUT_CONTINUATION',
      tp1: expect.any(Number),
      tp2: expect.any(Number),
      exitPlan: expect.objectContaining({
        tp1R: 1.2,
        tp2R: 2,
      }),
    }));
    expect(result.metadata.debug).toEqual(expect.objectContaining({
      breakoutPassed: true,
      bodyPassed: true,
      asiaRangePassed: true,
      m15Passed: true,
      h1Passed: true,
    }));
  });

  test('SELL setup rejects a long lower-wick false breakdown', () => {
    const logic = new XauusdAsiaRangeBreakoutLnNyV1();
    const result = logic.analyze(buildContext({
      direction: 'SELL',
      entryOverrides: { falseBreakdown: true },
    }));

    expect(result).toEqual(expect.objectContaining({
      signal: 'NONE',
      reasonCode: 'NO_ASIA_RANGE_BREAKOUT_SETUP',
    }));
  });

  test('wide Asia range is filtered by the H1 ATR range guard', () => {
    const logic = new XauusdAsiaRangeBreakoutLnNyV1();
    const result = logic.analyze(buildContext({
      direction: 'BUY',
      entryOverrides: { wideAsia: true },
    }));

    expect(result).toEqual(expect.objectContaining({
      signal: 'NONE',
      reasonCode: 'NO_ASIA_RANGE_BREAKOUT_SETUP',
    }));
    expect(result.metadata.debug.asiaRange.size / result.metadata.debug.h1Atr).toBeGreaterThan(0.8);
  });

  test('news blackout blocks entries by default', () => {
    const logic = new XauusdAsiaRangeBreakoutLnNyV1();
    const result = logic.analyze(buildContext({
      overrides: {
        isNewsBlackout: true,
        newsReason: 'USD high impact event',
      },
    }));

    expect(result).toEqual(expect.objectContaining({
      signal: 'NONE',
      status: 'FILTERED',
      reasonCode: 'NEWS_BLACKOUT',
    }));
  });

  test('live scope remains blocked until dedicated validation promotes the logic', () => {
    const logic = new XauusdAsiaRangeBreakoutLnNyV1();

    expect(logic.analyze({ scope: 'live', symbol: 'XAUUSD' })).toEqual(expect.objectContaining({
      signal: 'NONE',
      status: 'BLOCKED',
      reason: XauusdAsiaRangeBreakoutLnNyV1.LIVE_BLOCKED_REASON,
      reasonCode: 'SYMBOL_CUSTOM_LIVE_NOT_SUPPORTED',
    }));
  });
});
