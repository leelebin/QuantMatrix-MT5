const XauusdBullishButterflyDConfirmV1 = require(
  '../src/symbolCustom/logics/XauusdBullishButterflyDConfirmV1'
);

function interpolate(anchors, index) {
  for (let cursor = 1; cursor < anchors.length; cursor += 1) {
    const [leftIndex, leftValue] = anchors[cursor - 1];
    const [rightIndex, rightValue] = anchors[cursor];
    if (index <= rightIndex) {
      const ratio = (index - leftIndex) / (rightIndex - leftIndex);
      return leftValue + (rightValue - leftValue) * ratio;
    }
  }
  return anchors.at(-1)[1];
}

function buildButterflyCandles({ bLow = 102.1, spreadPrice = 0.1 } = {}) {
  const anchors = [
    [0, 104],
    [10, 100.4],
    [20, 109.6],
    [30, bLow + 0.4],
    [40, 107.2],
    [50, 97.7],
    [51, 98.2],
    [52, 98.7],
    [53, 99.2],
  ];
  const start = Date.parse('2026-05-01T00:00:00.000Z');
  return Array.from({ length: 54 }, (_, index) => {
    const center = interpolate(anchors, index);
    const bar = {
      time: new Date(start + index * 5 * 60000).toISOString(),
      open: center - 0.1,
      high: center + 0.4,
      low: center - 0.4,
      close: center,
      tickVolume: 100,
      spread: 25,
      spreadPrice,
    };
    if (index === 10) Object.assign(bar, { high: 100.8, low: 100, close: 100.4 });
    if (index === 20) Object.assign(bar, { open: 109.4, high: 110, low: 109.2, close: 109.6 });
    if (index === 30) Object.assign(bar, {
      open: bLow + 0.3,
      high: bLow + 0.8,
      low: bLow,
      close: bLow + 0.4,
    });
    if (index === 40) Object.assign(bar, { open: 107, high: 107.6, low: 106.8, close: 107.2 });
    if (index === 50) Object.assign(bar, { open: 97.9, high: 98.1, low: 97.3, close: 97.7 });
    return bar;
  });
}

function buildContext(overrides = {}) {
  const logic = new XauusdBullishButterflyDConfirmV1();
  const entry = buildButterflyCandles();
  return {
    scope: 'backtest',
    symbol: 'XAUUSD',
    currentBar: entry.at(-1),
    currentIndex: entry.length - 1,
    candles: { setup: entry, entry, higher: entry },
    parameters: {
      ...logic.getDefaultParameters(),
      enabled: true,
      debugSignal: false,
    },
    todayTrades: [],
    ...overrides,
  };
}

describe('XAUUSD_BULLISH_BUTTERFLY_D_CONFIRM_V1', () => {
  test('source default is disabled and live analysis is blocked', () => {
    const logic = new XauusdBullishButterflyDConfirmV1();

    expect(logic.analyze({
      scope: 'backtest',
      symbol: 'XAUUSD',
      parameters: {},
    })).toEqual(expect.objectContaining({
      signal: 'NONE',
      status: 'DISABLED',
      reasonCode: 'STRATEGY_DISABLED',
    }));
    expect(logic.analyze(buildContext({ scope: 'live' }))).toEqual(expect.objectContaining({
      signal: 'NONE',
      status: 'BLOCKED',
      reasonCode: 'SYMBOL_CUSTOM_LIVE_NOT_SUPPORTED',
    }));
  });

  test('causal D confirmation emits one BUY with frozen geometry and exit plan', () => {
    const result = new XauusdBullishButterflyDConfirmV1().analyze(buildContext());

    expect(result).toEqual(expect.objectContaining({
      signal: 'BUY',
      status: 'TRIGGERED',
      setupTimeframe: '5m',
      entryTimeframe: '5m',
      higherTimeframe: '15m',
      setupCandleTime: '2026-05-01T04:10:00.000Z',
      entryCandleTime: '2026-05-01T04:25:00.000Z',
      riskReward: 2,
      confidence: 0.60,
    }));
    expect(result.sl).toBeLessThan(97.3);
    expect(result.tp).toBeGreaterThan(99.2);
    expect(result.metadata).toEqual(expect.objectContaining({
      closedBarSafe: true,
      repaintSafe: true,
      module: 'BULLISH_BUTTERFLY_D_CONFIRM',
      confidenceSemantics: 'framework_minimum_execution_score_not_calibrated_probability',
      ratios: expect.objectContaining({
        abXa: expect.any(Number),
        bcAb: expect.any(Number),
        adXa: expect.any(Number),
        cdBc: expect.any(Number),
      }),
    }));
    expect(result.metadata.ratios.abXa).toBeCloseTo(0.79, 2);
    expect(result.metadata.ratios.adXa).toBeCloseTo(1.27, 2);
    expect(result.exitPlan).toEqual({
      breakeven: { enabled: false },
      trailing: { enabled: false },
      partials: [],
      timeExit: {
        maxHoldMinutes: 720,
        reason: 'XAUUSD_BULLISH_BUTTERFLY_FIXED_TIME_EXIT',
      },
    });
  });

  test('D is not visible before the third right-hand candle closes', () => {
    const entry = buildButterflyCandles().slice(0, 53);
    const result = new XauusdBullishButterflyDConfirmV1().analyze(buildContext({
      currentBar: entry.at(-1),
      currentIndex: entry.length - 1,
      candles: { setup: entry, entry, higher: entry },
    }));

    expect(result).toEqual(expect.objectContaining({
      signal: 'NONE',
      reasonCode: 'D_PIVOT_NOT_CONFIRMED',
    }));
  });

  test('ratio, spread, symbol, news and daily gates fail closed', () => {
    const logic = new XauusdBullishButterflyDConfirmV1();
    const invalidRatio = buildButterflyCandles({ bLow: 100.5 });
    expect(logic.analyze(buildContext({
      currentBar: invalidRatio.at(-1),
      candles: { setup: invalidRatio, entry: invalidRatio, higher: invalidRatio },
    }))).toEqual(expect.objectContaining({
      signal: 'NONE',
      reasonCode: 'AB_XA_RATIO_FILTERED',
    }));

    const wideSpread = buildButterflyCandles({ spreadPrice: 5 });
    expect(logic.analyze(buildContext({
      currentBar: wideSpread.at(-1),
      candles: { setup: wideSpread, entry: wideSpread, higher: wideSpread },
    }))).toEqual(expect.objectContaining({
      signal: 'NONE',
      status: 'FILTERED',
      reasonCode: 'SPREAD_TOO_WIDE',
    }));

    expect(logic.analyze(buildContext({ symbol: 'US30' }))).toEqual(expect.objectContaining({
      signal: 'NONE',
      reasonCode: 'SYMBOL_NOT_SUPPORTED',
    }));
    expect(logic.analyze(buildContext({ isNewsBlackout: true }))).toEqual(expect.objectContaining({
      signal: 'NONE',
      reasonCode: 'NEWS_BLACKOUT',
    }));
    expect(logic.analyze(buildContext({ todayTrades: [{ side: 'BUY' }] }))).toEqual(expect.objectContaining({
      signal: 'NONE',
      reasonCode: 'MAX_DAILY_TRADES_REACHED',
    }));
  });

  test('open position closes at the frozen 720-minute boundary', () => {
    const context = buildContext();
    const current = Date.parse(context.currentBar.time);
    context.openPosition = {
      entryTime: new Date(current - 720 * 60000).toISOString(),
    };

    expect(new XauusdBullishButterflyDConfirmV1().analyze(context)).toEqual(expect.objectContaining({
      signal: 'CLOSE',
      status: 'TRIGGERED',
      reasonCode: 'MAX_MINUTES_IN_TRADE',
    }));
  });

  test('parameter schema exposes every frozen geometry and execution field', () => {
    const logic = new XauusdBullishButterflyDConfirmV1();
    const keys = logic.getDefaultParameterSchema().map((field) => field.key);

    expect(XauusdBullishButterflyDConfirmV1.normalizeParameters(logic.getDefaultParameters()))
      .toEqual(expect.objectContaining({ maxLegBars: 72, maxPatternBars: 240 }));

    expect(keys).toEqual(expect.arrayContaining([
      'pivotLeftBars',
      'pivotRightBars',
      'minXaAtr',
      'minAbXaRatio',
      'maxAbXaRatio',
      'minBcAbRatio',
      'maxBcAbRatio',
      'minAdXaRatio',
      'maxAdXaRatio',
      'minCdBcRatio',
      'maxCdBcRatio',
      'minRecoveryAtr',
      'stopBufferAtr',
      'minStopAtr',
      'maxStopAtr',
      'targetRewardRisk',
      'maxMinutesInTrade',
      'spreadMaxPoints',
      'spreadAtrMaxRatio',
    ]));
  });
});
