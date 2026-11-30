const fs = require('fs');
const path = require('path');

const XagusdTrendPullbackContinuationV1 = require('../src/symbolCustom/logics/XagusdTrendPullbackContinuationV1');
const { runSymbolCustomBacktestSimulation } = require('../src/services/symbolCustomBacktestRunnerService');

function pushCandle(candles, { index, close, previousClose, minutes = 15, spread = 2 }) {
  const open = previousClose;
  const time = new Date(Date.parse('2026-03-02T00:00:00Z') + index * minutes * 60 * 1000).toISOString();
  candles.push({
    time,
    open,
    high: Math.max(open, close) + 0.035,
    low: Math.min(open, close) - 0.035,
    close,
    volume: 180 + index,
    tickVolume: 180 + index,
    spread,
  });
}

function buildHigherCandles({ direction = 'BUY' } = {}) {
  const candles = [];
  const startMs = Date.parse('2026-02-20T00:00:00Z');
  let close = direction === 'BUY' ? 23 : 34;
  const drift = direction === 'BUY' ? 0.08 : -0.08;
  for (let index = 0; index < 90; index += 1) {
    const time = new Date(startMs + index * 60 * 60 * 1000).toISOString();
    const open = close;
    close = open + drift + ((index % 4) - 1.5) * 0.003;
    candles.push({
      time,
      open,
      high: Math.max(open, close) + 0.045,
      low: Math.min(open, close) - 0.045,
      close,
      volume: 500 + index,
      tickVolume: 500 + index,
      spread: 2,
    });
  }
  return candles;
}

function buildPullbackCandles({ direction = 'BUY', extraBars = 0, wideFinalSpread = false } = {}) {
  const candles = [];
  let close = direction === 'BUY' ? 24 : 32;
  const drift = direction === 'BUY' ? 0.018 : -0.018;
  for (let index = 0; index < 120; index += 1) {
    const previousClose = close;
    close = previousClose + drift + ((index % 5) - 2) * 0.001;
    pushCandle(candles, { index, close, previousClose });
  }

  const closes = candles.map((candle) => candle.close);
  const ema20 = XagusdTrendPullbackContinuationV1.calculateEmaSeries(closes, 20).slice(-1)[0];
  const pullbackClose = direction === 'BUY' ? ema20 - 0.025 : ema20 + 0.025;
  const pullbackIndex = candles.length;
  pushCandle(candles, {
    index: pullbackIndex,
    close: pullbackClose,
    previousClose: close,
  });
  candles[candles.length - 1].low = direction === 'BUY'
    ? Math.min(candles[candles.length - 1].low, ema20 - 0.055)
    : candles[candles.length - 1].low;
  candles[candles.length - 1].high = direction === 'SELL'
    ? Math.max(candles[candles.length - 1].high, ema20 + 0.055)
    : candles[candles.length - 1].high;

  close = pullbackClose;
  const reclaimIndex = candles.length;
  const reclaimClose = direction === 'BUY' ? ema20 + 0.13 : ema20 - 0.13;
  pushCandle(candles, {
    index: reclaimIndex,
    close: reclaimClose,
    previousClose: close,
    spread: wideFinalSpread ? 10 : 2,
  });
  close = reclaimClose;

  for (let index = 0; index < extraBars; index += 1) {
    const nextIndex = candles.length;
    const previousClose = close;
    close = direction === 'BUY' ? previousClose + 0.08 : previousClose - 0.08;
    pushCandle(candles, { index: nextIndex, close, previousClose });
  }

  return candles;
}

function buildContext({ direction = 'BUY', candles = null, higher = null, parameters = {}, overrides = {} } = {}) {
  const setup = candles || buildPullbackCandles({ direction });
  const higherCandles = higher || buildHigherCandles({ direction });
  return {
    scope: 'backtest',
    symbol: 'XAGUSD',
    symbolCustomName: 'XAGUSD_TREND_PULLBACK_CONTINUATION_V1',
    timeframes: {
      setupTimeframe: '15m',
      entryTimeframe: '15m',
      higherTimeframe: '1h',
    },
    candles: {
      setup,
      entry: setup,
      higher: higherCandles,
    },
    currentBar: setup[setup.length - 1],
    currentIndex: setup.length - 1,
    currentUtcHour: 8,
    parameters: {
      enabled: true,
      maxDailyTrades: 0,
      allowedUtcHours: [],
      maxAtrRatio: 10,
      maxAtrSpikeRatio: 10,
      minSignalScore: 60,
      ...parameters,
    },
    ...overrides,
  };
}

describe('XAGUSD_TREND_PULLBACK_CONTINUATION_V1', () => {
  test('default parameter enabled=false returns NONE', () => {
    const logic = new XagusdTrendPullbackContinuationV1();
    const result = logic.analyze(buildContext({ parameters: { enabled: false } }));

    expect(result).toEqual(expect.objectContaining({
      signal: 'NONE',
      reasonCode: 'STRATEGY_DISABLED',
    }));
  });

  test('BUY setup produces BUY with H1 trend, M15 reclaim, and exit plan metadata', () => {
    const logic = new XagusdTrendPullbackContinuationV1();
    const candles = buildPullbackCandles({ direction: 'BUY' });
    const close = candles[candles.length - 1].close;

    const result = logic.analyze(buildContext({ direction: 'BUY', candles }));

    expect(result.signal).toBe('BUY');
    expect(result.sl).toBeLessThan(close);
    expect(result.tp).toBeGreaterThan(close);
    expect(result.riskReward).toBeCloseTo(2.0, 5);
    expect(result.exitPlan.partials[0]).toEqual(expect.objectContaining({
      closeFraction: 0.5,
      label: 'XAGUSD_TP1_1R',
    }));
    expect(result.metadata).toEqual(expect.objectContaining({
      source: 'symbolCustom',
      symbolCustomName: 'XAGUSD_TREND_PULLBACK_CONTINUATION_V1',
      logicName: 'XAGUSD_TREND_PULLBACK_CONTINUATION_V1',
      setupType: 'xagusd_trend_pullback_continuation',
      module: 'TREND_PULLBACK_CONTINUATION',
      pattern: 'H1_UPTREND_M15_EMA20_RECLAIM',
      higherAdx: expect.any(Number),
      pullbackTouch: expect.objectContaining({ touched: true }),
      stopRiskAtr: expect.any(Number),
    }));
    expect(result.metadata.debug).toEqual(expect.objectContaining({
      higherTrendPassed: true,
      adxPassed: true,
      reclaimPassed: true,
      reclaimCrossPassed: true,
    }));
  });

  test('SELL setup produces SELL with protective levels', () => {
    const logic = new XagusdTrendPullbackContinuationV1();
    const candles = buildPullbackCandles({ direction: 'SELL' });
    const close = candles[candles.length - 1].close;

    const result = logic.analyze(buildContext({ direction: 'SELL', candles }));

    expect(result.signal).toBe('SELL');
    expect(result.sl).toBeGreaterThan(close);
    expect(result.tp).toBeLessThan(close);
    expect(result.metadata.pattern).toBe('H1_DOWNTREND_M15_EMA20_REJECTION');
  });

  test('spread average filter rejects a sudden wide spread', () => {
    const logic = new XagusdTrendPullbackContinuationV1();
    const candles = buildPullbackCandles({ direction: 'BUY', wideFinalSpread: true });

    const result = logic.analyze(buildContext({
      direction: 'BUY',
      candles,
      parameters: {
        spreadMaxPoints: 80,
        maxSpreadAverageMultiple: 1.5,
      },
    }));

    expect(result).toEqual(expect.objectContaining({
      signal: 'NONE',
      reasonCode: 'SPREAD_ABOVE_RECENT_AVERAGE',
    }));
  });

  test('open BUY position closes when M15 breaks below EMA50', () => {
    const logic = new XagusdTrendPullbackContinuationV1();
    const candles = buildPullbackCandles({ direction: 'BUY', extraBars: 6 });
    const closes = candles.map((candle) => candle.close);
    const ema50 = XagusdTrendPullbackContinuationV1.calculateEmaSeries(closes, 50).slice(-1)[0];
    candles[candles.length - 1] = {
      ...candles[candles.length - 1],
      close: ema50 - 0.35,
      low: ema50 - 0.42,
      high: ema50 - 0.2,
    };

    const result = logic.analyze(buildContext({
      direction: 'BUY',
      candles,
      overrides: {
        openPosition: {
          side: 'BUY',
          entryPrice: candles[candles.length - 8].close,
          sl: candles[candles.length - 8].close - 0.3,
          originalSl: candles[candles.length - 8].close - 0.3,
          entryIndex: candles.length - 8,
          entryTime: candles[candles.length - 8].time,
        },
      },
    }));

    expect(result).toEqual(expect.objectContaining({
      signal: 'CLOSE',
      status: 'TRIGGERED',
      reason: expect.stringContaining('EMA50'),
    }));
    expect(result.metadata.exitRule).toBe('M15_EMA50_INVALIDATION');
  });

  test('live scope remains blocked unless live analysis is explicitly allowed', () => {
    const logic = new XagusdTrendPullbackContinuationV1();

    expect(logic.analyze({ scope: 'live', symbol: 'XAGUSD' })).toEqual(expect.objectContaining({
      signal: 'NONE',
      status: 'BLOCKED',
      reason: XagusdTrendPullbackContinuationV1.LIVE_BLOCKED_REASON,
    }));
  });

  test('symbolCustom backtest runner can execute the logic', async () => {
    const logic = new XagusdTrendPullbackContinuationV1();
    const candles = buildPullbackCandles({ direction: 'BUY', extraBars: 12 });
    const higher = buildHigherCandles({ direction: 'BUY' });

    const result = await runSymbolCustomBacktestSimulation({
      symbolCustom: {
        _id: 'xag-trend-pullback',
        symbol: 'XAGUSD',
        symbolCustomName: 'XAGUSD_TREND_PULLBACK_CONTINUATION_V1',
        logicName: 'XAGUSD_TREND_PULLBACK_CONTINUATION_V1',
        timeframes: { setupTimeframe: '15m', entryTimeframe: '15m', higherTimeframe: '1h' },
        riskConfig: { maxRiskPerTradePct: 0.5 },
        parameters: { enabled: true, maxDailyTrades: 0, allowedUtcHours: [], maxAtrRatio: 10, maxAtrSpikeRatio: 10, minSignalScore: 60 },
      },
      logic,
      logicName: 'XAGUSD_TREND_PULLBACK_CONTINUATION_V1',
      candles: { setup: candles, entry: candles, higher },
      parameters: { enabled: true, maxDailyTrades: 0, allowedUtcHours: [], maxAtrRatio: 10, maxAtrSpikeRatio: 10, minSignalScore: 60 },
      costModel: { spread: 0.001, slippage: 0, commissionPerTrade: 0 },
      initialBalance: 500,
      options: {
        executionPolicy: {
          minExecutionScore: 0.6,
          cooldownBarsAfterLoss: 0,
          maxSameDirectionPositionsPerSymbol: 1,
          maxSameDirectionPositionsPerCategory: 2,
          duplicateEntryWindowBars: 0,
        },
      },
    });

    expect(result.status).toBe('completed');
    expect(result.summary.rawSignals).toBeGreaterThanOrEqual(1);
    expect(result.summary.openedSignals).toBeGreaterThanOrEqual(1);
    expect(result.trades.length).toBeGreaterThanOrEqual(1);
    expect(result.trades[0]).toEqual(expect.objectContaining({
      symbol: 'XAGUSD',
      symbolCustomName: 'XAGUSD_TREND_PULLBACK_CONTINUATION_V1',
      logicName: 'XAGUSD_TREND_PULLBACK_CONTINUATION_V1',
    }));
  });

  test('source file stays SymbolCustom-only', () => {
    const source = fs.readFileSync(
      path.join(__dirname, '..', 'src', 'symbolCustom', 'logics', 'XagusdTrendPullbackContinuationV1.js'),
      'utf8'
    );

    expect(source).not.toMatch(/src\/strategies|require\(['"].*strategies/);
    expect(source).not.toMatch(/tradeExecutor|riskManager|paperTradingService/);
  });
});
