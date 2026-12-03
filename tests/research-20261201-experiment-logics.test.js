const Rsi2ReversionBothV1 = require('../src/symbolCustom/logics/Rsi2ReversionBothV1');
const IndexOpenDriveV1 = require('../src/symbolCustom/logics/IndexOpenDriveV1');
const MondayGapFadeV1 = require('../src/symbolCustom/logics/MondayGapFadeV1');
const SqueezeBreakoutD1V1 = require('../src/symbolCustom/logics/SqueezeBreakoutD1V1');
const { getSymbolCustomLogic } = require('../src/symbolCustom/registry');

function dailyBars(closes, start = Date.UTC(2024, 0, 1)) {
  return closes.map((c, i) => ({ time: new Date(start + i * 86400000).toISOString(), open: c, high: c + 1, low: c - 1, close: c }));
}

describe('research 2026-12-01 experiment logics', () => {
  test('all four are registered', () => {
    expect(getSymbolCustomLogic('RSI2_REVERSION_BOTH_V1')).toBeInstanceOf(Rsi2ReversionBothV1);
    expect(getSymbolCustomLogic('INDEX_OPEN_DRIVE_V1')).toBeInstanceOf(IndexOpenDriveV1);
    expect(getSymbolCustomLogic('MONDAY_GAP_FADE_V1')).toBeInstanceOf(MondayGapFadeV1);
    expect(getSymbolCustomLogic('SQUEEZE_BREAKOUT_D1_V1')).toBeInstanceOf(SqueezeBreakoutD1V1);
  });

  test('RSI2 both: sells a sharp rally below SMA200 and closes the short below SMA5', () => {
    const closes = [];
    for (let i = 0; i < 230; i += 1) closes.push(1000 - i);
    closes.push(closes[closes.length - 1] + 6, closes[closes.length - 1] + 12);
    const logic = new Rsi2ReversionBothV1();
    const entry = logic.analyze({ symbol: 'SPX500', candles: { entry: dailyBars(closes) } });
    expect(entry.signal).toBe('SELL');
    expect(entry.sl).toBeGreaterThan(entry.entry);
    const exit = logic.analyze({ symbol: 'SPX500', openPosition: { type: 'SELL' }, candles: { entry: dailyBars([...closes, 700]) } });
    expect(exit.signal).toBe('CLOSE');
    const hold = logic.analyze({ symbol: 'SPX500', openPosition: { side: 'BUY' }, candles: { entry: dailyBars([...closes, 700]) } });
    expect(hold.signal).toBe('NONE');
  });

  test('open drive: buys when the first 15 NY minutes rise, exits before the close', () => {
    // 2026-11-20 is a Friday; 16:30 broker (EET) = 09:30 New York.
    const bars = ['16:20', '16:25', '16:30', '16:35', '16:40'].map((hm, i) => ({
      time: `2026-11-20T${hm}:00Z`, open: 100 + i, high: 101 + i, low: 99 + i, close: 100.5 + i,
    }));
    const higher = dailyBars(Array.from({ length: 20 }, () => 100));
    const r = new IndexOpenDriveV1().analyze({ symbol: 'NAS100', candles: { entry: bars, higher } });
    expect(r.signal).toBe('BUY');
    expect(r.exitPlan.timeExit.maxHoldMinutes).toBe(370);
    expect(r.entry - r.sl).toBeCloseTo(0.2 * 2, 5);
    const early = new IndexOpenDriveV1().analyze({ symbol: 'NAS100', candles: { entry: bars.slice(0, 4), higher } });
    expect(early.signal).toBe('NONE');
  });

  test('gap fade: sells a large Monday gap up toward Friday close', () => {
    const setup = Array.from({ length: 40 }, (_, i) => ({
      time: new Date(Date.UTC(2026, 10, 20, 0) + i * 3600000).toISOString(), open: 100, high: 101, low: 99, close: 100,
    }));
    const entry = [
      { time: '2026-11-20T23:55:00Z', open: 100, high: 100, low: 100, close: 100 },
      { time: '2026-11-23T01:00:00Z', open: 103, high: 103.5, low: 102.5, close: 103 },
    ];
    const r = new MondayGapFadeV1().analyze({ symbol: 'US30', candles: { entry, setup } });
    expect(r.signal).toBe('SELL');
    expect(r.tp).toBeCloseTo(100, 5);
    const filled = new MondayGapFadeV1().analyze({ symbol: 'US30', candles: { entry: [entry[0], { ...entry[1], low: 99.5 }], setup } });
    expect(filled.reasonCode).toBe('ALREADY_FILLED');
  });

  test('D1 squeeze uses daily bars for the time exit', () => {
    expect(new SqueezeBreakoutD1V1().getDefaultParameters()).toMatchObject({ minSqueezeBars: 8, maxHoldBars: 40 });
  });
});
