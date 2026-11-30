jest.mock('../src/services/mt5Service', () => ({ isConnected: () => true, getCandles: jest.fn() }));
const mt5 = require('../src/services/mt5Service');
const store = require('../src/services/historicalCandleStore');
const provider = require('../src/services/symbolCustomCandleProviderService');
const snapshot = require('../src/services/backtestSnapshotService');

test('raw epoch and its unit survive provider, cache normalization and snapshot canonicalization', async () => {
  const raw = Object.freeze({ time: '2026-01-01T00:00:00.000Z', sourceEpoch: 1767225600,
    sourceEpochUnit: 'seconds', open: 100, high: 101, low: 99, close: 100, volume: 3 });
  mt5.getCandles.mockResolvedValue([raw]);
  const normalized = await provider.getSymbolCustomCandles({ symbol: 'US30', timeframes: { entryTimeframe: '5m' },
    startDate: '2026-01-01', endDate: '2026-01-02' });
  const cached = store.normalizeCandles(normalized.entry);
  const canonical = snapshot.canonicalizeCandles(cached)[0];
  expect(canonical.sourceEpoch).toBe(raw.sourceEpoch);
  expect(canonical.sourceEpochUnit).toBe('seconds');
  expect(canonical.time).toBe(raw.time);
});

test.each([undefined, null, '', false, [], {}, Number.MAX_SAFE_INTEGER + 1])('cache does not invent epoch provenance for %p', (sourceEpoch) => {
  const raw = { time: '2026-01-01T00:00:00.000Z', sourceEpoch, sourceEpochUnit: 'seconds', open: 1, high: 1, low: 1, close: 1 };
  const [candle] = store.normalizeCandles([raw]);
  expect(candle).not.toHaveProperty('sourceEpoch');
  expect(candle).not.toHaveProperty('sourceEpochUnit');
});
