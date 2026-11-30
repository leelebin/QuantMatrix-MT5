const fs = require('fs');
const os = require('os');
const path = require('path');
const engine = require('../src/services/backtestEngine');
const snapshots = require('../src/services/backtestSnapshotService');
const details = require('../src/services/backtestDetailStore');
const { backtestsDb } = require('../src/config/db');

test('real strategy, immutable snapshot, cash ledger, sidecar and chart round-trip together', async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'qm-backtest-system-'));
  const previousSnapshotDir = process.env.BACKTEST_SNAPSHOT_STORE_DIR;
  const previousDetailDir = process.env.BACKTEST_DETAIL_STORE_DIR;
  process.env.BACKTEST_SNAPSHOT_STORE_DIR = path.join(tempRoot, 'snapshots');
  process.env.BACKTEST_DETAIL_STORE_DIR = path.join(tempRoot, 'details');
  let backtestId;
  try {
    // Entirely generated prices. This is a software control, not market evidence.
    let previousClose = 75;
    const candles = Array.from({ length: 320 }, (_, index) => {
      const open = previousClose;
      const close = 75 + index * 0.025 + Math.sin(index * 0.35) * 0.4 + (index >= 260 ? 2 : 0);
      previousClose = close;
      return { time: new Date(Date.UTC(2025, 0, 6, 0, index * 5)).toISOString(),
        open, close, high: Math.max(open, close) + 0.03, low: Math.min(open, close) - 0.03,
        tickVolume: 100, spread: 2 };
    });
    const snapshot = await snapshots.createSnapshot({ datasets: [{ role: 'primary', symbol: 'XTIUSD',
      timeframe: '5m', source: 'synthetic_fixture', candles,
      diagnostics: { finality: { contract: 'mt5_closed_bars_v1', closedOnly: true,
        coveragePolicy: 'last_closed_bar_end' } },
    }], metadata: { purpose: 'synthetic_software_control' } });
    await snapshots.assertSnapshotExecutable(snapshot.snapshotId);
    const saved = await snapshots.readDataset(snapshot.snapshotId, 'primary');
    const result = await engine.run({ symbol: 'XTIUSD', strategyType: 'Breakout', timeframe: '5m',
      candles: saved.candles, initialBalance: 1000, tradeStartTime: candles[250].time,
      executionConfigOverride: { timeframe: '5m', higherTimeframe: null, entryTimeframe: null },
      costModel: { spreadPips: 1, slippagePips: 0.5, commissionPerLot: -2 },
      dataSnapshot: { snapshotId: snapshot.snapshotId }, includeChartData: true, includeCostScenarios: true,
    });
    backtestId = result.backtestId;
    expect(result.trades.length).toBeGreaterThan(0);
    expect(result.costScenarios.map((scenario) => scenario.name)).toEqual(['baseline', 'stress', 'severe']);
    expect(result.finalBalance).toBeCloseTo(1000 + result.trades.reduce((sum, trade) => sum + trade.profitLoss, 0), 8);
    expect(result.equityCurve.at(-1).equity).toBe(result.finalBalance);
    const record = await backtestsDb.findOne({ _id: backtestId });
    expect(record.trades).toBeUndefined();
    expect(record.equityCurve).toBeUndefined();
    expect(record.chartData).toBeUndefined();
    expect(record.identityInputs.snapshotIds).toEqual([snapshot.snapshotId]);
    expect(record.identityInputs.coreContractHashes.engine).toMatch(/^[a-f0-9]{64}$/);
    const reopened = await engine.getResult(backtestId);
    expect(reopened.trades).toEqual(result.trades);
    expect(reopened.equityCurve).toEqual(result.equityCurve);
    expect(reopened.chartData.tradeEvents.length).toBe(result.trades.length);
    expect(reopened.chartData.candles.length).toBeGreaterThan(0);
    await expect(snapshots.verifySnapshot(snapshot.snapshotId)).resolves.toMatchObject({ valid: true });
  } finally {
    if (backtestId) {
      await backtestsDb.remove({ _id: backtestId });
      await details.remove(backtestId);
    }
    if (previousSnapshotDir === undefined) delete process.env.BACKTEST_SNAPSHOT_STORE_DIR;
    else process.env.BACKTEST_SNAPSHOT_STORE_DIR = previousSnapshotDir;
    if (previousDetailDir === undefined) delete process.env.BACKTEST_DETAIL_STORE_DIR;
    else process.env.BACKTEST_DETAIL_STORE_DIR = previousDetailDir;
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
