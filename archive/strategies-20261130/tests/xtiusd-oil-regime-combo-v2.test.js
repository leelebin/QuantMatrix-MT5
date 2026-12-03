const XtiusdOilRegimeComboV2 = require('../src/symbolCustom/logics/XtiusdOilRegimeComboV2');

const MS_PER_MINUTE = 60 * 1000;

function candle(time, open, high, low, close, volume = 100) {
  return {
    time: new Date(time).toISOString(),
    open,
    high,
    low,
    close,
    volume,
    tickVolume: volume,
    spread: 4,
  };
}

function buildTrendCandles({
  start,
  count,
  stepMinutes,
  startPrice,
  drift,
  range = 0.08,
  volume = 120,
}) {
  const candles = [];
  let close = startPrice;
  const stepMs = stepMinutes * MS_PER_MINUTE;
  for (let index = 0; index < count; index += 1) {
    const open = close;
    close = open + drift + (Math.sin(index / 7) * drift * 0.15);
    candles.push(candle(
      start + (index * stepMs),
      open,
      Math.max(open, close) + range,
      Math.min(open, close) - range,
      close,
      volume + (index % 7)
    ));
  }
  return candles;
}

function buildOpeningRangeEntryCandles() {
  const start = Date.parse('2026-05-08T10:00:00Z');
  const bars = buildTrendCandles({
    start,
    count: 36,
    stepMinutes: 5,
    startPrice: 82,
    drift: 0.02,
    range: 0.04,
    volume: 110,
  });
  const orStart = Date.parse('2026-05-08T13:00:00Z');
  const orBars = [
    candle(orStart, 82.35, 82.55, 82.28, 82.47, 115),
    candle(orStart + (5 * MS_PER_MINUTE), 82.47, 82.6, 82.33, 82.39, 118),
    candle(orStart + (10 * MS_PER_MINUTE), 82.39, 82.58, 82.31, 82.51, 120),
    candle(orStart + (15 * MS_PER_MINUTE), 82.51, 82.63, 82.36, 82.42, 119),
    candle(orStart + (20 * MS_PER_MINUTE), 82.42, 82.59, 82.3, 82.53, 121),
    candle(orStart + (25 * MS_PER_MINUTE), 82.53, 82.61, 82.34, 82.56, 117),
  ];
  const breakout = candle(
    Date.parse('2026-05-08T13:30:00Z'),
    82.56,
    82.98,
    82.52,
    82.91,
    360
  );
  return [...bars, ...orBars, breakout];
}

describe('XtiusdOilRegimeComboV2', () => {
  test('selects the latest closed candle window without including future bars', () => {
    const rows = buildTrendCandles({
      start: Date.parse('2026-05-01T00:00:00Z'),
      count: 1000,
      stepMinutes: 5,
      startPrice: 70,
      drift: 0.01,
    });
    const evaluationCloseEpoch = Date.parse(rows[800].time) + (5 * MS_PER_MINUTE);

    const completed = XtiusdOilRegimeComboV2.filterCompletedCandles(
      rows,
      evaluationCloseEpoch,
      '5m',
      24,
    );

    expect(completed).toHaveLength(24);
    expect(completed[0].time).toBe(rows[777].time);
    expect(completed.at(-1).time).toBe(rows[800].time);
    expect(completed.some((row) => row.time === rows[801].time)).toBe(false);
  });

  test('default parameters expose the crude-oil regime controls', () => {
    const logic = new XtiusdOilRegimeComboV2();
    const defaults = logic.getDefaultParameters();
    const schemaKeys = logic.getDefaultParameterSchema().map((field) => field.key);

    expect(defaults).toEqual(expect.objectContaining({
      enabled: true,
      enableTrendPullback: true,
      enableNyOpeningRangeBreakout: true,
      useWeeklyEiaBlackout: true,
      eiaHour: 10,
      eiaMinute: 30,
      nyOpenHour: 9,
      nyOpenMinute: 0,
      spreadMaxPoints: 40,
      spreadAtrMaxRatio: 1.2,
    }));
    expect(schemaKeys).toEqual(expect.arrayContaining([
      'timeframeMode',
      'higherSlowEmaPeriod',
      'trendAdxThreshold',
      'openingRangeMinutes',
      'useWeeklyEiaBlackout',
      'lossStreakCooldownMinutes',
    ]));
  });

  test('blocks new entries during the weekly EIA blackout using New York time', () => {
    const logic = new XtiusdOilRegimeComboV2();
    const result = logic.analyze({
      currentBar: candle('2026-05-06T14:00:00Z', 80, 80.2, 79.9, 80.1),
      parameters: {
        ...logic.getDefaultParameters(),
        entryTimeframe: '15m',
      },
    });

    expect(result.signal).toBe('NONE');
    expect(result.reasonCode).toBe('EIA_BLACKOUT');
    expect(result.metadata.eventTimeUtc).toBe('2026-05-06T14:30:00.000Z');
  });

  test('triggers a M15/M5 New York opening-range breakout in trend regime', () => {
    const logic = new XtiusdOilRegimeComboV2();
    const currentBar = candle(
      '2026-05-08T13:30:00Z',
      82.56,
      82.98,
      82.52,
      82.91,
      360
    );
    const setup = buildTrendCandles({
      start: Date.parse('2026-05-04T00:00:00Z'),
      count: 440,
      stepMinutes: 15,
      startPrice: 70,
      drift: 0.035,
      range: 0.08,
      volume: 130,
    });
    const higher = buildTrendCandles({
      start: Date.parse('2026-03-20T00:00:00Z'),
      count: 320,
      stepMinutes: 240,
      startPrice: 60,
      drift: 0.08,
      range: 0.18,
      volume: 300,
    });
    const entry = buildOpeningRangeEntryCandles();

    const result = logic.analyze({
      currentBar,
      currentIndex: entry.length - 1,
      currentUtcHour: 13,
      candles: {
        setup,
        entry,
        higher,
      },
      parameters: {
        ...logic.getDefaultParameters(),
        timeframeMode: 'M15_M5',
        setupTimeframe: '15m',
        entryTimeframe: '5m',
        higherTimeframe: '4h',
        enableTrendPullback: false,
        enableNyOpeningRangeBreakout: true,
        useSpreadFilter: false,
        maxCurrentDayRangeToAverage: 10,
        maxAtrToAverage: 10,
        maxDailyTrades: 0,
        maxDailyLosses: 0,
        maxConsecutiveLosses: 0,
        cooldownBarsAfterAnyExit: 0,
        cooldownBarsAfterSL: 0,
        minRelativeVolume: 0,
        openingRangeMinAtr: 0.1,
        openingRangeMaxAtr: 4,
        minSignalScore: 50,
      },
    });

    expect(result.signal).toBe('BUY');
    expect(result.moduleName).toBe('NY_OPENING_RANGE_BREAKOUT');
    expect(result.metadata.marketState).toBe('TREND');
    expect(result.sl).toBeLessThan(82.91);
    expect(result.tp).toBeGreaterThan(82.91);
  });
});
