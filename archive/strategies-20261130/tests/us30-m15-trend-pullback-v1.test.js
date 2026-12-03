const fs = require('fs');
const path = require('path');

const Us30M15TrendPullbackV1 = require('../src/symbolCustom/logics/Us30M15TrendPullbackV1');

function candle(time, open, high, low, close, extra = {}) {
  return {
    time,
    open,
    high,
    low,
    close,
    volume: 220,
    tickVolume: 220,
    spread: 20,
    ...extra,
  };
}

function addMinutes(startMs, minutes) {
  return new Date(startMs + minutes * 60 * 1000).toISOString();
}

function buildSetupCandles({ direction = 'BUY' } = {}) {
  const candles = [];
  const startMs = Date.parse('2026-06-14T12:45:00Z');
  let close = direction === 'BUY' ? 38600 : 39400;

  for (let index = 0; index < 100; index += 1) {
    const open = close;
    const drift = direction === 'BUY'
      ? 6.2 + ((index % 3) - 1) * 0.3
      : -6.2 + ((index % 3) - 1) * 0.3;
    close = open + drift;
    candles.push(candle(
      addMinutes(startMs, index * 15),
      open,
      Math.max(open, close) + 20,
      Math.min(open, close) - 20,
      close
    ));
  }

  return candles;
}

function buildEntryCandles({ direction = 'BUY' } = {}) {
  const candles = [];
  const startMs = Date.parse('2026-06-15T04:20:00Z');
  let close = direction === 'BUY' ? 38900 : 39100;

  for (let index = 0; index < 110; index += 1) {
    const open = close;
    const drift = direction === 'BUY'
      ? 3.2 + ((index % 4) - 1.5) * 0.15
      : -3.2 + ((index % 4) - 1.5) * 0.15;
    close = open + drift;
    candles.push(candle(
      addMinutes(startMs, index * 5),
      open,
      Math.max(open, close) + 12,
      Math.min(open, close) - 12,
      close
    ));
  }

  let timeIndex = candles.length;
  if (direction === 'BUY') {
    let open = close;
    close = open - 18;
    candles.push(candle(addMinutes(startMs, timeIndex * 5), open, open + 8, close - 8, close, { volume: 210 }));
    timeIndex += 1;

    open = close;
    close = open - 12;
    candles.push(candle(addMinutes(startMs, timeIndex * 5), open, open + 6, close - 10, close, { volume: 205 }));
    timeIndex += 1;

    open = close;
    close = open - 8;
    candles.push(candle(addMinutes(startMs, timeIndex * 5), open, open + 5, close - 12, close, { volume: 198 }));
    timeIndex += 1;

    open = close;
    close = open + 24;
    candles.push(candle(addMinutes(startMs, timeIndex * 5), open, close + 8, open - 14, close, { volume: 230 }));
  } else {
    let open = close;
    close = open + 18;
    candles.push(candle(addMinutes(startMs, timeIndex * 5), open, close + 8, open - 8, close, { volume: 210 }));
    timeIndex += 1;

    open = close;
    close = open + 12;
    candles.push(candle(addMinutes(startMs, timeIndex * 5), open, close + 10, open - 6, close, { volume: 205 }));
    timeIndex += 1;

    open = close;
    close = open + 8;
    candles.push(candle(addMinutes(startMs, timeIndex * 5), open, close + 12, open - 5, close, { volume: 198 }));
    timeIndex += 1;

    open = close;
    close = open - 24;
    candles.push(candle(addMinutes(startMs, timeIndex * 5), open, open + 14, close - 8, close, { volume: 230 }));
  }

  return candles;
}

function buildContext({ direction = 'BUY', parameters = {}, overrides = {} } = {}) {
  const setup = buildSetupCandles({ direction });
  const entry = buildEntryCandles({ direction });
  return {
    scope: 'backtest',
    symbol: 'US30',
    symbolCustomName: 'US30_M15_TREND_PULLBACK_V1',
    timeframes: {
      setupTimeframe: '15m',
      entryTimeframe: '5m',
      higherTimeframe: '1h',
    },
    candles: { setup, entry, higher: setup },
    currentBar: entry[entry.length - 1],
    currentIndex: entry.length - 1,
    currentUtcHour: 13,
    parameters: {
      enabled: true,
      blockNewsWindow: false,
      maxDailyTrades: 2,
      minSignalScore: 60,
      ...parameters,
    },
    ...overrides,
  };
}

describe('US30_M15_TREND_PULLBACK_V1', () => {
  test('default parameters keep the draft disabled', () => {
    const logic = new Us30M15TrendPullbackV1();
    const context = buildContext();
    context.parameters = {};
    const result = logic.analyze(context);

    expect(result).toEqual(expect.objectContaining({
      signal: 'NONE',
      reasonCode: 'STRATEGY_DISABLED',
    }));
  });

  test('BUY setup triggers after M15 uptrend and M5 EMA pullback confirmation', () => {
    const logic = new Us30M15TrendPullbackV1();
    const context = buildContext({ direction: 'BUY' });
    const close = context.currentBar.close;
    const result = logic.analyze(context);

    expect(result.signal).toBe('BUY');
    expect(result.sl).toBeLessThan(close);
    expect(result.tp).toBeGreaterThan(close);
    expect(result.riskReward).toBe(2);
    expect(result.effectiveExitPlan).toEqual(expect.objectContaining({
      adaptiveEvaluator: expect.any(String),
    }));
    expect(result.metadata).toEqual(expect.objectContaining({
      source: 'symbolCustom',
      symbolCustomName: 'US30_M15_TREND_PULLBACK_V1',
      logicName: 'US30_M15_TREND_PULLBACK_V1',
      setupType: 'us30_m15_trend_pullback',
      module: 'US30_M15_TREND_PULLBACK_CONTINUATION',
      pattern: 'US30_BULL_M15_TREND_M5_EMA_PULLBACK',
      closedBarSafe: true,
      repaintSafe: true,
    }));
    expect(result.metadata.pullback).toEqual(expect.objectContaining({
      touched: true,
      bodyShrinking: true,
    }));
  });

  test('SELL setup triggers after M15 downtrend and M5 EMA rebound confirmation', () => {
    const logic = new Us30M15TrendPullbackV1();
    const context = buildContext({ direction: 'SELL' });
    const close = context.currentBar.close;
    const result = logic.analyze(context);

    expect(result.signal).toBe('SELL');
    expect(result.sl).toBeGreaterThan(close);
    expect(result.tp).toBeLessThan(close);
    expect(result.metadata.pattern).toBe('US30_BEAR_M15_TREND_M5_EMA_PULLBACK');
    expect(['BEARISH_ENGULFING', 'BEARISH_PIN_BAR', 'BREAK_PREVIOUS_LOW']).toContain(
      result.metadata.pullback.confirmation.pattern
    );
  });

  test('false-breakout first loss blocks a second trade until fresh M15 reconfirmation', () => {
    const logic = new Us30M15TrendPullbackV1();
    const context = buildContext({
      direction: 'BUY',
      parameters: {
        cooldownBarsAfterAnyExit: 0,
        cooldownBarsAfterSL: 0,
      },
      overrides: {
        todayClosedTrades: [{
          pnl: -10,
          exitReason: 'FAILED_BREAKOUT_SL',
          exitTime: '2026-06-15T13:40:00Z',
        }],
        todayTrades: [{ pnl: -10 }],
        barsSinceLastExit: 1,
      },
    });

    const result = logic.analyze(context);

    expect(result).toEqual(expect.objectContaining({
      signal: 'NONE',
      status: 'FILTERED',
      reasonCode: 'WAITING_FOR_M15_TREND_RECONFIRM_AFTER_FALSE_BREAKOUT_LOSS',
    }));
  });

  test('live scope remains blocked before validation gate allows it', () => {
    const logic = new Us30M15TrendPullbackV1();

    expect(logic.analyze({ scope: 'live', symbol: 'US30' })).toEqual(expect.objectContaining({
      signal: 'NONE',
      status: 'BLOCKED',
      reason: Us30M15TrendPullbackV1.LIVE_BLOCKED_REASON,
    }));
  });

  test('source file stays SymbolCustom-only', () => {
    const source = fs.readFileSync(
      path.join(__dirname, '..', 'src', 'symbolCustom', 'logics', 'Us30M15TrendPullbackV1.js'),
      'utf8'
    );

    expect(source).not.toMatch(/src\/strategies|require\(['"].*strategies/);
    expect(source).not.toMatch(/tradeExecutor|riskManager|paperTradingService/);
  });
});
