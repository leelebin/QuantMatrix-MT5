const fs = require('fs');
const os = require('os');
const path = require('path');

const detailStore = require('../src/services/symbolCustomBacktestDetailStore');

function candle(time, close) {
  return {
    time,
    open: close - 1,
    high: close + 1,
    low: close - 2,
    close,
    volume: close * 10,
  };
}

describe('symbolCustomBacktestDetailStore candle chunks', () => {
  let detailDir;

  beforeEach(() => {
    detailDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scbt-detail-store-'));
  });

  afterEach(() => {
    fs.rmSync(detailDir, { recursive: true, force: true });
  });

  test('saves full candle chunks and loads an exact raw time window', async () => {
    await detailStore.saveCandleChunks('scbt-test-1', {
      entry: [
        candle('2026-01-31T23:58:00.000Z', 100),
        candle('2026-01-31T23:59:00.000Z', 101),
        candle('2026-02-01T00:00:00.000Z', 102),
        candle('2026-02-01T00:01:00.000Z', 103),
      ],
      setup: [
        candle('2026-02-01T00:00:00.000Z', 202),
      ],
    }, {
      detailsDir: detailDir,
      timeframes: { entryTimeframe: '1m', setupTimeframe: '5m' },
    });

    const manifest = await detailStore.loadCandleManifest('scbt-test-1', { detailsDir: detailDir });
    expect(manifest.roles.entry.totalCount).toBe(4);
    expect(manifest.roles.entry.chunks).toHaveLength(2);

    const window = await detailStore.loadCandleWindow('scbt-test-1', {
      role: 'entry',
      from: '2026-01-31T23:59:00.000Z',
      to: '2026-02-01T00:00:00.000Z',
    }, { detailsDir: detailDir });

    expect(window.roleManifest.timeframe).toBe('1m');
    expect(window.candles).toEqual([
      expect.objectContaining({ time: '2026-01-31T23:59:00.000Z', close: 101 }),
      expect.objectContaining({ time: '2026-02-01T00:00:00.000Z', close: 102 }),
    ]);
  });

  test('returns null for old backtests without a raw candle manifest', async () => {
    await expect(detailStore.loadCandleWindow('legacy-id', {
      role: 'entry',
      from: '2026-01-01T00:00:00.000Z',
      to: '2026-01-01T01:00:00.000Z',
    }, { detailsDir: detailDir })).resolves.toBeNull();
  });

  test('keeps V2 validity and reproducibility references in the main record', () => {
    const main = detailStore.stripBacktestDetails({
      _id: 'scbt-v2-fields',
      symbol: 'US30',
      validity: { status: 'invalid_data', valid: false },
      dataSnapshot: { snapshotId: 'snapshot-1' },
      simulationContract: { version: 'v2_next_bar_open' },
      timeContract: { version: 'canonical_epoch_utc_v2' },
      researchIdentity: 'research-1',
      costScenarios: [{ name: 'baseline' }],
      trades: [{ id: 1 }],
      chartData: { candles: [] },
    });

    expect(main).toEqual(expect.objectContaining({
      validity: { status: 'invalid_data', valid: false },
      dataSnapshot: { snapshotId: 'snapshot-1' },
      simulationContract: { version: 'v2_next_bar_open' },
      timeContract: { version: 'canonical_epoch_utc_v2' },
      researchIdentity: 'research-1',
      costScenarios: [{ name: 'baseline' }],
    }));
    expect(main.trades).toBeUndefined();
    expect(main.chartData).toBeUndefined();
  });

  test('expands tiny empty windows to nearby raw candles', async () => {
    const candles = Array.from({ length: 20 }, (_, index) => candle(
      new Date(Date.UTC(2026, 6, 1, 8, index * 5, 0)).toISOString(),
      100 + index
    ));

    await detailStore.saveCandleChunks('scbt-test-tiny-window', {
      entry: candles,
    }, {
      detailsDir: detailDir,
      timeframes: { entryTimeframe: '5m' },
    });

    const window = await detailStore.loadCandleWindow('scbt-test-tiny-window', {
      role: 'entry',
      from: '2026-07-01T08:12:00.000Z',
      to: '2026-07-01T08:12:30.000Z',
    }, {
      detailsDir: detailDir,
      minCandles: 8,
    });

    expect(window.expanded).toBe(true);
    expect(window.candles.length).toBeGreaterThanOrEqual(8);
    expect(window.candles.map((row) => row.time)).toContain('2026-07-01T08:10:00.000Z');
    expect(window.candles.every((row) => Number.isFinite(Number(row.close)))).toBe(true);
  });
});
