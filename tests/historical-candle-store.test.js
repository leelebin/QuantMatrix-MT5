const fs = require('fs');
const os = require('os');
const path = require('path');

const candleStore = require('../src/services/historicalCandleStore');

function candle(time, close) {
  return {
    time,
    open: close - 1,
    high: close + 1,
    low: close - 2,
    close,
    tickVolume: close * 10,
    spread: 12,
  };
}

describe('historicalCandleStore', () => {
  let storeDir;

  beforeEach(() => {
    storeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qm-candle-store-'));
  });

  afterEach(() => {
    fs.rmSync(storeDir, { recursive: true, force: true });
  });

  test('upserts candles by time and reads a cross-month window in order', async () => {
    await candleStore.upsertCandles({
      symbol: 'EURUSD',
      timeframe: 'M5',
      candles: [
        candle('2026-01-31T23:55:00.000Z', 100),
        candle('2026-02-01T00:00:00.000Z', 101),
        candle('2026-02-01T00:05:00.000Z', 102),
      ],
    }, { storeDir });

    await candleStore.upsertCandles({
      symbol: 'EURUSD',
      timeframe: '5m',
      candles: [
        candle('2026-02-01T00:00:00.000Z', 201),
      ],
    }, { storeDir });

    const window = await candleStore.getWindow({
      symbol: 'eurusd',
      timeframe: '5m',
      from: '2026-01-31T23:50:00.000Z',
      to: '2026-02-01T00:10:00.000Z',
    }, { storeDir });

    expect(window.candles.map((row) => row.time)).toEqual([
      '2026-01-31T23:55:00.000Z',
      '2026-02-01T00:00:00.000Z',
      '2026-02-01T00:05:00.000Z',
    ]);
    expect(window.candles[1].close).toBe(201);
    expect(window.candles[1].spread).toBe(12);
  });

  test('coverage reports only uncovered gaps and merges adjacent covered ranges', async () => {
    await candleStore.upsertCandles({
      symbol: 'XAUUSD',
      timeframe: '1m',
      candles: [
        candle('2026-01-01T00:00:00.000Z', 100),
        candle('2026-01-01T01:59:00.000Z', 101),
      ],
    }, { storeDir });
    await candleStore.addCoveredRange({
      symbol: 'XAUUSD',
      timeframe: '1m',
      from: '2026-01-01T00:00:00.000Z',
      to: '2026-01-01T01:00:00.000Z',
    }, { storeDir });
    await candleStore.addCoveredRange({
      symbol: 'XAUUSD',
      timeframe: '1m',
      from: '2026-01-01T01:00:00.000Z',
      to: '2026-01-01T02:00:00.000Z',
    }, { storeDir });

    const coverage = await candleStore.getCoverage({
      symbol: 'XAUUSD',
      timeframe: 'M1',
      from: '2026-01-01T00:30:00.000Z',
      to: '2026-01-01T02:30:00.000Z',
    }, { storeDir });

    expect(coverage.complete).toBe(false);
    expect(coverage.coveredRanges).toEqual([
      { from: '2026-01-01T00:00:00.000Z', to: '2026-01-01T02:00:00.000Z' },
    ]);
    expect(coverage.missingRanges).toEqual([
      { from: '2026-01-01T02:00:00.000Z', to: '2026-01-01T02:30:00.000Z' },
    ]);
  });

  test('atomically replaces a legacy window and persists its closed-only finality coverage', async () => {
    await candleStore.upsertCandles({
      symbol: 'US30',
      timeframe: '5m',
      candles: [
        candle('2026-04-01T00:00:00.000Z', 999),
        candle('2026-04-01T00:02:00.000Z', 998),
        candle('2026-04-01T00:05:00.000Z', 101),
      ],
    }, { storeDir });
    await candleStore.addCoveredRange({
      symbol: 'US30',
      timeframe: '5m',
      from: '2026-04-01T00:00:00.000Z',
      to: '2026-04-01T00:10:00.000Z',
    }, { storeDir });

    let coverage = await candleStore.getCoverage({
      symbol: 'US30',
      timeframe: '5m',
      from: '2026-04-01T00:00:00.000Z',
      to: '2026-04-01T00:10:00.000Z',
    }, { storeDir });
    expect(coverage.finality).toEqual(expect.objectContaining({
      contract: null,
      complete: false,
    }));

    await candleStore.replaceWindow({
      symbol: 'US30',
      timeframe: '5m',
      from: '2026-04-01T00:00:00.000Z',
      to: '2026-04-01T00:10:00.000Z',
      candles: [
        candle('2026-04-01T00:00:00.000Z', 100),
        candle('2026-04-01T00:05:00.000Z', 101),
      ],
      coveredTo: '2026-04-01T00:10:00.000Z',
      finalityContract: 'mt5_closed_bars_v1',
    }, { storeDir });

    const window = await candleStore.getWindow({
      symbol: 'US30',
      timeframe: '5m',
      from: '2026-04-01T00:00:00.000Z',
      to: '2026-04-01T00:10:00.000Z',
    }, { storeDir });
    coverage = window.coverage;
    expect(window.candles.map((row) => [row.time, row.close])).toEqual([
      ['2026-04-01T00:00:00.000Z', 100],
      ['2026-04-01T00:05:00.000Z', 101],
    ]);
    expect(coverage.finality).toEqual(expect.objectContaining({
      contract: 'mt5_closed_bars_v1',
      verifiedRanges: [{ from: '2026-04-01T00:00:00.000Z', to: '2026-04-01T00:10:00.000Z' }],
      missingRanges: [],
      complete: true,
    }));
  });

  test('serializes overlapping series mutations without losing candles or finality ranges', async () => {
    const contract = 'mt5_closed_bars_v1';
    const first = candleStore.replaceWindow({
      symbol: 'US30',
      timeframe: '5m',
      from: '2026-04-01T00:00:00.000Z',
      to: '2026-04-01T00:20:00.000Z',
      coveredTo: '2026-04-01T00:20:00.000Z',
      finalityContract: contract,
      candles: [
        candle('2026-04-01T00:00:00.000Z', 100),
        candle('2026-04-01T00:05:00.000Z', 101),
        candle('2026-04-01T00:10:00.000Z', 102),
        candle('2026-04-01T00:15:00.000Z', 103),
      ],
    }, { storeDir });
    const second = candleStore.replaceWindow({
      symbol: 'US30',
      timeframe: '5m',
      from: '2026-04-01T00:10:00.000Z',
      to: '2026-04-01T00:30:00.000Z',
      coveredTo: '2026-04-01T00:30:00.000Z',
      finalityContract: contract,
      candles: [
        candle('2026-04-01T00:10:00.000Z', 102),
        candle('2026-04-01T00:15:00.000Z', 103),
        candle('2026-04-01T00:20:00.000Z', 104),
        candle('2026-04-01T00:25:00.000Z', 105),
      ],
    }, { storeDir });

    await Promise.all([first, second]);

    const window = await candleStore.getWindow({
      symbol: 'US30',
      timeframe: '5m',
      from: '2026-04-01T00:00:00.000Z',
      to: '2026-04-01T00:30:00.000Z',
    }, { storeDir });
    expect(window.candles.map((row) => row.time)).toEqual([
      '2026-04-01T00:00:00.000Z',
      '2026-04-01T00:05:00.000Z',
      '2026-04-01T00:10:00.000Z',
      '2026-04-01T00:15:00.000Z',
      '2026-04-01T00:20:00.000Z',
      '2026-04-01T00:25:00.000Z',
    ]);
    expect(window.coverage.finality).toEqual(expect.objectContaining({
      contract,
      complete: true,
      verifiedRanges: [{
        from: '2026-04-01T00:00:00.000Z',
        to: '2026-04-01T00:30:00.000Z',
      }],
    }));
  });

  test('preserves the union of concurrent upserts to the same month', async () => {
    const rows = Array.from({ length: 12 }, (_value, index) => candle(
      new Date(Date.parse('2026-04-01T00:00:00.000Z') + (index * 5 * 60 * 1000)).toISOString(),
      100 + index
    ));

    await Promise.all(rows.map((row) => candleStore.upsertCandles({
      symbol: 'US30',
      timeframe: '5m',
      candles: [row],
    }, { storeDir })));

    const window = await candleStore.getWindow({
      symbol: 'US30',
      timeframe: '5m',
      from: '2026-04-01T00:00:00.000Z',
      to: '2026-04-01T01:00:00.000Z',
    }, { storeDir });
    expect(window.candles.map((row) => row.time)).toEqual(rows.map((row) => row.time));
  });

  test('releases the series mutation lock after a failed transaction', async () => {
    const failed = candleStore.replaceWindow({
      symbol: 'US30',
      timeframe: '5m',
      from: '2026-04-01T00:00:00.000Z',
      to: '2026-04-01T00:10:00.000Z',
      coveredTo: '2026-04-01T00:00:00.000Z',
      finalityContract: 'mt5_closed_bars_v1',
      candles: [],
    }, { storeDir });
    const succeeded = candleStore.upsertCandles({
      symbol: 'US30',
      timeframe: '5m',
      candles: [candle('2026-04-01T00:00:00.000Z', 100)],
    }, { storeDir });

    const results = await Promise.allSettled([failed, succeeded]);

    expect(results[0]).toEqual(expect.objectContaining({ status: 'rejected' }));
    expect(results[1]).toEqual(expect.objectContaining({ status: 'fulfilled' }));
    const window = await candleStore.getWindow({
      symbol: 'US30',
      timeframe: '5m',
      from: '2026-04-01T00:00:00.000Z',
      to: '2026-04-01T00:05:00.000Z',
    }, { storeDir });
    expect(window.candles).toHaveLength(1);
  });

  test('coverage is clipped to actual chunk extent to repair legacy over-covered manifests', async () => {
    await candleStore.upsertCandles({
      symbol: 'EURUSD',
      timeframe: '1h',
      candles: [
        candle('2026-06-18T17:00:00.000Z', 100),
      ],
    }, { storeDir });
    await candleStore.addCoveredRange({
      symbol: 'EURUSD',
      timeframe: '1h',
      from: '2026-06-01T00:00:00.000Z',
      to: '2026-07-01T00:00:00.000Z',
    }, { storeDir });

    const coverage = await candleStore.getCoverage({
      symbol: 'EURUSD',
      timeframe: '1h',
      from: '2026-06-18T16:00:00.000Z',
      to: '2026-07-01T00:00:00.000Z',
    }, { storeDir });

    expect(coverage.rawCoveredRanges).toEqual([
      { from: '2026-06-01T00:00:00.000Z', to: '2026-07-01T00:00:00.000Z' },
    ]);
    expect(coverage.coveredRanges).toEqual([
      { from: '2026-06-18T17:00:00.000Z', to: '2026-06-18T18:00:00.000Z' },
    ]);
    expect(coverage.missingRanges).toEqual([
      { from: '2026-06-18T16:00:00.000Z', to: '2026-06-18T17:00:00.000Z' },
      { from: '2026-06-18T18:00:00.000Z', to: '2026-07-01T00:00:00.000Z' },
    ]);
  });

  test('failed ranges preserve reason metadata and are cleared by successful coverage', async () => {
    await candleStore.addFailedRange({
      symbol: 'NAS100',
      timeframe: '5m',
      from: '2026-07-01T00:00:00.000Z',
      to: '2026-07-01T01:00:00.000Z',
      reason: 'empty_mt5_response',
      message: 'MT5 returned no bars',
    }, { storeDir });
    await candleStore.addFailedRange({
      symbol: 'NAS100',
      timeframe: 'M5',
      from: '2026-07-01T00:00:00.000Z',
      to: '2026-07-01T01:00:00.000Z',
      reason: 'empty_mt5_response',
      message: 'MT5 returned no bars',
    }, { storeDir });

    let coverage = await candleStore.getCoverage({
      symbol: 'NAS100',
      timeframe: '5m',
      from: '2026-07-01T00:00:00.000Z',
      to: '2026-07-01T01:00:00.000Z',
    }, { storeDir });

    expect(coverage.failedRanges).toHaveLength(1);
    expect(coverage.failedRanges[0]).toMatchObject({
      from: '2026-07-01T00:00:00.000Z',
      to: '2026-07-01T01:00:00.000Z',
      reason: 'empty_mt5_response',
      message: 'MT5 returned no bars',
      attemptCount: 2,
    });

    await candleStore.upsertCandles({
      symbol: 'NAS100',
      timeframe: '5m',
      candles: [
        candle('2026-07-01T00:00:00.000Z', 100),
        candle('2026-07-01T00:55:00.000Z', 101),
      ],
    }, { storeDir });
    await candleStore.addCoveredRange({
      symbol: 'NAS100',
      timeframe: '5m',
      from: '2026-07-01T00:00:00.000Z',
      to: '2026-07-01T01:00:00.000Z',
    }, { storeDir });

    coverage = await candleStore.getCoverage({
      symbol: 'NAS100',
      timeframe: '5m',
      from: '2026-07-01T00:00:00.000Z',
      to: '2026-07-01T01:00:00.000Z',
    }, { storeDir });

    expect(coverage.failedRanges).toEqual([]);
    expect(coverage.missingRanges).toEqual([]);
  });

  test('listSeriesHealth summarizes cache series and target gaps', async () => {
    await candleStore.upsertCandles({
      symbol: 'EURUSD',
      timeframe: '15m',
      candles: [
        candle('2026-04-01T00:00:00.000Z', 100),
        candle('2026-04-01T00:15:00.000Z', 101),
      ],
    }, { storeDir });
    await candleStore.addCoveredRange({
      symbol: 'EURUSD',
      timeframe: '15m',
      from: '2026-04-01T00:00:00.000Z',
      to: '2026-04-01T00:30:00.000Z',
    }, { storeDir });

    const all = await candleStore.listSeriesHealth({ storeDir });
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({
      symbol: 'EURUSD',
      timeframe: '15m',
      status: 'ready',
      candleCount: 2,
      chunkCount: 1,
    });

    const ranged = await candleStore.getSeriesHealth({
      symbol: 'EURUSD',
      timeframe: '15m',
      from: '2026-04-01T00:00:00.000Z',
      to: '2026-04-01T01:00:00.000Z',
    }, { storeDir });

    expect(ranged.complete).toBe(false);
    expect(ranged.missingRanges).toEqual([
      { from: '2026-04-01T00:30:00.000Z', to: '2026-04-01T01:00:00.000Z' },
    ]);
  });
});
