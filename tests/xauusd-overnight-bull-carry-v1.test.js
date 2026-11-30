const XauusdOvernightBullCarryV1 = require('../src/symbolCustom/logics/XauusdOvernightBullCarryV1');

function candle(time, open, high, low, close, extra = {}) {
  return {
    time,
    open,
    high,
    low,
    close,
    tickVolume: 100,
    spreadPrice: 0.25,
    ...extra,
  };
}

function buildBullContext(overrides = {}) {
  const defaults = new XauusdOvernightBullCarryV1().getDefaultParameters();
  const entry = [];
  const end = Date.parse('2026-05-04T20:55:00.000Z');
  const count = 900;
  for (let index = 0; index < count; index += 1) {
    const center = 2200 + index * 0.08;
    const open = center - 0.04;
    const close = center + 0.04;
    entry.push(candle(
      new Date(end - (count - index - 1) * 5 * 60000).toISOString(),
      open,
      close + 0.65,
      open - 0.65,
      close
    ));
  }
  return {
    scope: 'backtest',
    symbol: 'XAUUSD',
    currentBar: entry.at(-1),
    currentIndex: entry.length - 1,
    candles: { setup: entry, entry, higher: entry },
    parameters: { ...defaults, enabled: true, debugSignal: false },
    ...overrides,
  };
}

describe('XAUUSD_OVERNIGHT_BULL_CARRY_V1', () => {
  test('source default remains disabled and live blocked', () => {
    const logic = new XauusdOvernightBullCarryV1();

    expect(logic.analyze({ scope: 'backtest', symbol: 'XAUUSD', parameters: {} })).toEqual(expect.objectContaining({
      signal: 'NONE',
      status: 'DISABLED',
      reasonCode: 'STRATEGY_DISABLED',
    }));
    expect(logic.analyze(buildBullContext({ scope: 'live' }))).toEqual(expect.objectContaining({
      signal: 'NONE',
      status: 'BLOCKED',
      reasonCode: 'SYMBOL_CUSTOM_LIVE_NOT_SUPPORTED',
    }));
  });

  test('scheduled bullish carry emits BUY with the frozen exit plan', () => {
    const result = new XauusdOvernightBullCarryV1().analyze(buildBullContext());

    expect(result).toEqual(expect.objectContaining({
      signal: 'BUY',
      status: 'TRIGGERED',
      setupCandleTime: '2026-05-04T20:55:00.000Z',
      entryCandleTime: '2026-05-04T20:55:00.000Z',
      riskReward: 4,
    }));
    expect(result.slDistance).toBeGreaterThan(0);
    expect(result.tpDistance).toBeCloseTo(result.slDistance * 4, 4);
    expect(result.exitPlan).toEqual(expect.objectContaining({
      breakeven: expect.objectContaining({
        enabled: true,
        triggerAtrMultiple: 5,
        includeSpreadCompensation: true,
      }),
      trailing: { enabled: false },
      timeExit: expect.objectContaining({ maxHoldMinutes: 360 }),
    }));
  });

  test('signal time and news blackout filter entries', () => {
    const offTime = buildBullContext();
    offTime.currentBar = { ...offTime.currentBar, time: '2026-05-04T20:50:00.000Z' };
    expect(new XauusdOvernightBullCarryV1().analyze(offTime)).toEqual(expect.objectContaining({
      signal: 'NONE',
      reasonCode: 'SIGNAL_TIME_FILTERED',
    }));

    expect(new XauusdOvernightBullCarryV1().analyze(buildBullContext({ isNewsBlackout: true }))).toEqual(expect.objectContaining({
      signal: 'NONE',
      reasonCode: 'NEWS_BLACKOUT',
    }));
  });

  test('open position closes after the fixed 360-minute window', () => {
    const context = buildBullContext({
      openPosition: { entryTime: '2026-05-04T14:55:00.000Z' },
    });
    expect(new XauusdOvernightBullCarryV1().analyze(context)).toEqual(expect.objectContaining({
      signal: 'CLOSE',
      status: 'TRIGGERED',
      reasonCode: 'MAX_MINUTES_IN_TRADE',
    }));
  });
});
