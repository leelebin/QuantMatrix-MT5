global.window = global;
require('../public/js/backtestLwChart');

const { normalizeBars, floorBarIndex, buildTradeGeometry, buildMarkers, buildPathSegments } = window.BacktestLwChart._internals;

describe('backtest lightweight chart helpers', () => {
  const candles = [
    { time: '2026-11-02T10:10:00.000Z', open: 2, high: 3, low: 1, close: 2.5 },
    { time: '2026-11-02T10:00:00.000Z', open: 1, high: 2, low: 0.5, close: 1.5 },
    { time: '2026-11-02T10:05:00.000Z', open: 1.5, high: 2.5, low: 1, close: 2 },
    { time: '2026-11-02T10:05:00.000Z', open: 1.6, high: 2.6, low: 1.1, close: 2.1 },
    { time: 'bad', open: 1, high: 1, low: 1, close: 1 },
    { time: '2026-11-02T10:15:00.000Z', open: 2.5, high: 3, low: 2, close: 2.8 },
  ];

  test('bars are sorted, de-duplicated and converted to unix seconds', () => {
    const bars = normalizeBars(candles);
    expect(bars.map((bar) => bar.time)).toEqual([1793613600, 1793613900, 1793614200, 1793614500]);
    expect(bars[1].open).toBe(1.6);
  });

  test('fills snap to the bar that contains them', () => {
    const times = normalizeBars(candles).map((bar) => bar.time);
    expect(floorBarIndex(times, 1793613600 - 1)).toBe(-1);
    expect(floorBarIndex(times, 1793613600)).toBe(0);
    expect(floorBarIndex(times, 1793614000)).toBe(1);
    expect(floorBarIndex(times, 1793619999)).toBe(3);
  });

  test('markers and entry->exit segments are built for every trade', () => {
    const times = normalizeBars(candles).map((bar) => bar.time);
    const items = buildTradeGeometry([
      { tradeId: 7, direction: 'SELL', entryTime: '2026-11-02T10:05:00.000Z', entryPrice: 2, exitTime: '2026-11-02T10:15:00.000Z', exitPrice: 2.4 },
      { tradeId: 8, side: 'BUY', entryTime: '2026-11-02T10:15:00.000Z', entryPrice: 2.6, exitTime: null, exitPrice: null },
    ], times);
    const markers = buildMarkers(items, times, '7');
    expect(markers).toHaveLength(3);
    expect(markers[0]).toMatchObject({ shape: 'arrowDown', position: 'atPriceMiddle', price: 2, text: '#7' });
    expect(markers.find((marker) => marker.id === 'entry:8')).toMatchObject({ shape: 'arrowUp' });
    expect(buildPathSegments(items)).toEqual([{ tradeId: '7', from: 1, to: 3, fromPrice: 2, toPrice: 2.4 }]);
  });
});
