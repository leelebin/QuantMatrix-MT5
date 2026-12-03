const XauusdBalancedSessionVwapReversionV1 = require('../src/symbolCustom/logics/XauusdBalancedSessionVwapReversionV1');

function candle(time, open, high, low, close, extra = {}) {
  return {
    time,
    open,
    high,
    low,
    close,
    volume: 100,
    tickVolume: 100,
    spreadPrice: 0.25,
    ...extra,
  };
}

function buildBalancedContext(overrides = {}) {
  const entry = [];
  const entryStart = Date.parse('2026-05-04T04:00:00.000Z');
  for (let index = 0; index < 60; index += 1) {
    const center = 2300 + (index % 4 < 2 ? 0.25 : -0.25);
    const open = center + (index % 2 ? 0.12 : -0.12);
    const close = center - (index % 2 ? 0.12 : -0.12);
    entry.push(candle(
      new Date(entryStart + index * 5 * 60000).toISOString(),
      open,
      Math.max(open, close) + 0.55,
      Math.min(open, close) - 0.55,
      close
    ));
  }
  entry.push(candle('2026-05-04T09:00:00.000Z', 2299.1, 2299.25, 2297.85, 2298.0));
  entry.push(candle('2026-05-04T09:05:00.000Z', 2298.1, 2299.25, 2297.95, 2299.0));

  const setup = [];
  const setupStart = Date.parse('2026-05-04T00:00:00.000Z');
  for (let index = 0; index < 38; index += 1) {
    const open = 2300 + (index % 2 ? 0.2 : -0.2);
    const close = 2300 - (index % 2 ? 0.2 : -0.2);
    setup.push(candle(
      new Date(setupStart + index * 15 * 60000).toISOString(),
      open,
      2300.8,
      2299.2,
      close
    ));
  }

  return {
    scope: 'backtest',
    symbol: 'XAUUSD',
    symbolCustomName: 'XAUUSD_BALANCED_SESSION_VWAP_REVERSION_V1',
    logicName: 'XAUUSD_BALANCED_SESSION_VWAP_REVERSION_V1',
    currentBar: entry[entry.length - 1],
    currentIndex: entry.length - 1,
    candles: { entry, setup, higher: setup },
    parameters: {
      enabled: true,
      minVwapCrosses: 0,
      minSessionRangeAtr: 0,
      maxSessionRangeAtr: 10,
      maxDirectionalEfficiency: 1,
      maxSetupDisplacementAtr: 8,
      minDeviationAtr: 0.5,
      minDeviationZ: 0.5,
      minRemainingDeviationAtr: 0.2,
      minTargetR: 0.1,
      maxTargetR: 6,
      maxStopAtr: 5,
      spreadAtrMaxRatio: 1,
      minSignalScore: 40,
      maxDailyTrades: 0,
      maxDailyLosses: 0,
      maxConsecutiveLosses: 0,
      maxTradesPerSession: 0,
      cooldownBarsAfterAnyExit: 0,
      cooldownBarsAfterSL: 0,
    },
    ...overrides,
  };
}

describe('XAUUSD_BALANCED_SESSION_VWAP_REVERSION_V1', () => {
  test('default draft remains disabled', () => {
    const logic = new XauusdBalancedSessionVwapReversionV1();
    expect(logic.analyze({ scope: 'backtest', symbol: 'XAUUSD', parameters: {} })).toEqual(expect.objectContaining({
      signal: 'NONE',
      status: 'DISABLED',
      reasonCode: 'STRATEGY_DISABLED',
    }));
  });

  test('M15 setup history excludes a bar that is still forming at the current M5 close', () => {
    const setup = [
      candle('2026-05-04T08:45:00.000Z', 1, 2, 0, 1),
      candle('2026-05-04T09:00:00.000Z', 1, 2, 0, 1),
    ];
    const currentBar = candle('2026-05-04T09:05:00.000Z', 1, 2, 0, 1);

    expect(XauusdBalancedSessionVwapReversionV1.getFullyClosedCandles(setup, currentBar, '15m', '5m'))
      .toEqual([setup[0]]);
  });

  test('balanced London session emits a BUY toward anchored session VWAP', () => {
    const result = new XauusdBalancedSessionVwapReversionV1().analyze(buildBalancedContext());

    expect(result.signal).toBe('BUY');
    expect(result.sl).toBeLessThan(result.entry);
    expect(result.tp).toBeGreaterThan(result.entry);
    expect(result.entryCandleTime).toBe('2026-05-04T09:05:00.000Z');
    expect(result.setupCandleTime).toBe('2026-05-04T08:45:00.000Z');
    expect(result.metadata).toEqual(expect.objectContaining({
      module: 'BALANCED_SESSION_VALUE_REVERSION',
      sessionName: 'LONDON_BALANCE',
      sessionKey: '2026-05-04:LONDON_BALANCE',
      exitPlan: expect.objectContaining({ targetMode: 'session_vwap' }),
    }));
  });

  test('upward M15 path can admit a BUY through the explicit trend-aligned branch', () => {
    const context = buildBalancedContext();
    context.candles.setup = context.candles.setup.map((row, index) => {
      const open = 2296.2 + index * 0.1;
      const close = open + 0.1;
      return candle(row.time, open, close + 0.75, open - 0.75, close);
    });
    context.parameters.maxDirectionalEfficiency = 0.05;
    context.parameters.maxSetupDisplacementAtr = 0.5;
    context.parameters.allowTrendAlignedBuy = true;
    context.parameters.minTrendAlignedDisplacementAtr = 0.5;
    context.parameters.maxTrendAlignedDisplacementAtr = 5;
    context.parameters.maxTrendAlignedEfficiency = 1;

    const result = new XauusdBalancedSessionVwapReversionV1().analyze(context);
    expect(result.signal).toBe('BUY');
    expect(result.metadata).toEqual(expect.objectContaining({
      module: 'SESSION_VWAP_TREND_ALIGNED_PULLBACK',
      regimeType: 'TREND_ALIGNED_PULLBACK',
    }));
  });

  test('news blackout blocks an otherwise valid entry', () => {
    const result = new XauusdBalancedSessionVwapReversionV1().analyze(buildBalancedContext({
      isNewsBlackout: true,
      newsReason: 'USD high impact event',
    }));

    expect(result).toEqual(expect.objectContaining({
      signal: 'NONE',
      status: 'FILTERED',
      reasonCode: 'NEWS_BLACKOUT',
    }));
  });

  test('missing previous-exit state does not activate cooldown', () => {
    const context = buildBalancedContext();
    context.parameters.cooldownBarsAfterAnyExit = 6;
    context.parameters.cooldownBarsAfterSL = 18;
    context.barsSinceLastExit = null;
    context.barsSinceLastSL = null;

    expect(new XauusdBalancedSessionVwapReversionV1().analyze(context).signal).toBe('BUY');
  });

  test('consecutive-loss circuit resets with the UTC trading day', () => {
    const context = buildBalancedContext({
      closedTrades: [{ pnl: -1 }, { pnl: -1 }],
      todayClosedTrades: [],
      todayTrades: [],
    });
    context.parameters.maxConsecutiveLosses = 2;

    expect(new XauusdBalancedSessionVwapReversionV1().analyze(context).signal).toBe('BUY');
  });

  test('stop-loss cooldown is derived from closed trade indexes when runtime field is absent', () => {
    const context = buildBalancedContext({
      closedTrades: [{ pnl: -1, exitReason: 'INITIAL_SL_HIT', exitIndex: 56 }],
      todayClosedTrades: [],
      todayTrades: [],
    });
    context.parameters.cooldownBarsAfterSL = 18;

    expect(new XauusdBalancedSessionVwapReversionV1().analyze(context)).toEqual(expect.objectContaining({
      signal: 'NONE',
      reasonCode: 'COOLDOWN_AFTER_SL_ACTIVE',
    }));
  });

  test('open position closes at the configured bar limit', () => {
    const context = buildBalancedContext({
      currentIndex: 80,
      openPosition: {
        entryIndex: 62,
        entryTime: '2026-05-04T07:35:00.000Z',
      },
    });
    const result = new XauusdBalancedSessionVwapReversionV1().analyze(context);

    expect(result).toEqual(expect.objectContaining({
      signal: 'CLOSE',
      reasonCode: 'MAX_BARS_IN_TRADE',
    }));
  });

  test('live analysis requires the runtime approval flag', () => {
    const logic = new XauusdBalancedSessionVwapReversionV1();
    expect(logic.analyze(buildBalancedContext({ scope: 'live' }))).toEqual(expect.objectContaining({
      signal: 'NONE',
      status: 'BLOCKED',
      reasonCode: 'SYMBOL_CUSTOM_LIVE_NOT_SUPPORTED',
    }));
    expect(logic.analyze(buildBalancedContext({ scope: 'live', liveAnalysisAllowed: true })).signal).toBe('BUY');
  });
});
