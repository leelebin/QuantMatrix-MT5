const fs = require('fs');
const path = require('path');

jest.mock('../src/services/mt5Service', () => ({
  getScopedService: jest.fn(),
}));

const scopedFetch = require('../scripts/fetch-nas100-scoped-candles');

describe('fetch-nas100-scoped-candles', () => {
  test('requires an explicit paper or live source scope', () => {
    expect(scopedFetch.normalizeScope('paper')).toBe('paper');
    expect(scopedFetch.normalizeScope('LIVE')).toBe('live');
    expect(() => scopedFetch.normalizeScope('')).toThrow(/scope=paper or --scope=live/);
    expect(() => scopedFetch.normalizeScope('mixed')).toThrow(/scope=paper or --scope=live/);
  });

  test('merges and deduplicates candles by normalized timestamp', () => {
    const merged = scopedFetch.mergeCandles(
      [{ time: '2026-01-01T00:00:00Z', open: 1, high: 2, low: 0, close: 1.5, volume: 1 }],
      [
        { time: '2026-01-01T00:00:00.000Z', open: 1, high: 3, low: 0, close: 2, volume: 0, tickVolume: 12 },
        { time: '2026-01-01T00:05:00.000Z', open: 2, high: 4, low: 1, close: 3, volume: 2 },
      ]
    );

    expect(merged).toHaveLength(2);
    expect(merged[0]).toEqual(expect.objectContaining({
      time: '2026-01-01T00:00:00.000Z',
      close: 2,
      volume: 12,
    }));
  });

  test('utility is read-only with respect to trading APIs', () => {
    const source = fs.readFileSync(
      path.join(__dirname, '..', 'scripts', 'fetch-nas100-scoped-candles.js'),
      'utf8'
    );

    expect(source).toMatch(/getScopedService\(scope\)/);
    expect(source).toMatch(/service\.getCandles/);
    expect(source).not.toMatch(/placeOrder|preflightOrder|closePosition|modifyPosition|partialClose/);
    expect(source).not.toMatch(/PASSWORD|password|LOGIN|login/);
  });
});
