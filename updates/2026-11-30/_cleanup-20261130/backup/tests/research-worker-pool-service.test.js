const fs = require('fs');
const os = require('os');
const path = require('path');

const { ResearchWorkerPool } = require('../src/services/researchWorkerPoolService');
const snapshotService = require('../src/services/backtestSnapshotService');
const detailStore = require('../src/services/backtestDetailStore');

describe('researchWorkerPoolService', () => {
  test('reuses persistent workers across tasks and respects the configured limit', async () => {
    const pool = new ResearchWorkerPool({ maxWorkers: 2 });
    try {
      const firstWave = await Promise.all([
        pool.runTask('ping').promise,
        pool.runTask('ping').promise,
      ]);
      expect(new Set(firstWave.map((row) => row.workerPid)).size).toBeLessThanOrEqual(2);
      expect(pool.getStatus().workers).toBeLessThanOrEqual(2);

      const existingPids = new Set(firstWave.map((row) => row.workerPid));
      const next = await pool.runTask('ping').promise;
      expect(existingPids.has(next.workerPid)).toBe(true);
      expect(pool.getStatus()).toMatchObject({ maxWorkers: 2, active: 0, queued: 0 });
    } finally {
      await pool.close();
    }
  });

  test('loads candles from a snapshot and returns only compact backtest metadata', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qm-research-worker-'));
    const previousSnapshotDir = process.env.BACKTEST_SNAPSHOT_STORE_DIR;
    const previousDetailDir = process.env.BACKTEST_DETAIL_STORE_DIR;
    process.env.BACKTEST_SNAPSHOT_STORE_DIR = path.join(root, 'snapshots');
    process.env.BACKTEST_DETAIL_STORE_DIR = path.join(root, 'details');
    const candles = Array.from({ length: 270 }, (_, index) => {
      const close = 75 + (index * 0.02);
      return {
        time: new Date(Date.UTC(2026, 0, 1, index)).toISOString(),
        open: close - 0.1,
        high: close + 0.2,
        low: close - 0.2,
        close,
        volume: 100,
      };
    });
    const snapshot = await snapshotService.createSnapshot({
      dataPolicy: 'research',
      datasets: [{
        role: 'primary',
        symbol: 'XTIUSD',
        timeframe: '1h',
        candles,
        diagnostics: {
          finality: {
            contract: 'mt5_closed_bars_v1',
            closedOnly: true,
            coveragePolicy: 'last_closed_bar_end',
          },
        },
      }],
    });
    const pool = new ResearchWorkerPool({ maxWorkers: 1 });
    try {
      const backtestId = detailStore.createBacktestId();
      const result = await pool.runTask('core_backtest', {
        backtestId,
        detailStoreDir: process.env.BACKTEST_DETAIL_STORE_DIR,
        runParams: {
          symbol: 'XTIUSD',
          strategyType: 'Breakout',
          timeframe: '1h',
          candles: null,
          initialBalance: 500,
          tradeStartTime: candles[250].time,
          tradeEndTime: candles[candles.length - 1].time,
          strategyParams: {
            lookback_period: 20,
            body_multiplier: 1.2,
            slMultiplier: 2,
            tpMultiplier: 5,
          },
          dataSnapshot: { snapshotId: snapshot.snapshotId },
          snapshotStoreDir: process.env.BACKTEST_SNAPSHOT_STORE_DIR,
          includeCostScenarios: false,
        },
      }).promise;

      expect(result).toEqual(expect.objectContaining({ backtestId, summary: expect.any(Object) }));
      expect(result.trades).toBeUndefined();
      expect(result.equityCurve).toBeUndefined();
      expect(result.chartData).toBeUndefined();
      const details = await detailStore.load(backtestId);
      expect(details).toEqual(expect.objectContaining({
        backtestId,
        trades: expect.any(Array),
        equityCurve: expect.any(Array),
        chartData: null,
      }));
    } finally {
      await pool.close();
      if (previousSnapshotDir === undefined) delete process.env.BACKTEST_SNAPSHOT_STORE_DIR;
      else process.env.BACKTEST_SNAPSHOT_STORE_DIR = previousSnapshotDir;
      if (previousDetailDir === undefined) delete process.env.BACKTEST_DETAIL_STORE_DIR;
      else process.env.BACKTEST_DETAIL_STORE_DIR = previousDetailDir;
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  test('refuses to execute a readable legacy snapshot in a worker', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qm-research-worker-legacy-'));
    const snapshotStoreDir = path.join(root, 'snapshots');
    const snapshot = await snapshotService.createSnapshot({
      datasets: [{
        role: 'primary',
        symbol: 'XTIUSD',
        timeframe: '1h',
        candles: [{
          time: '2026-01-01T00:00:00.000Z',
          open: 75,
          high: 76,
          low: 74,
          close: 75.5,
          volume: 100,
        }],
      }],
    }, { storeDir: snapshotStoreDir });
    const pool = new ResearchWorkerPool({ maxWorkers: 1 });
    try {
      const task = pool.runTask('core_backtest', {
        runParams: {
          symbol: 'XTIUSD',
          strategyType: 'Breakout',
          timeframe: '1h',
          dataSnapshot: { snapshotId: snapshot.snapshotId },
          snapshotStoreDir,
        },
      });
      await expect(task.promise).rejects.toMatchObject({
        code: 'BACKTEST_SNAPSHOT_LEGACY_UNVERIFIED',
        statusCode: 409,
      });
    } finally {
      await pool.close();
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  class TestWorker extends require('events') {
    constructor() {
      super();
      queueMicrotask(() => this.emit('message', { type: 'ready' }));
    }
    postMessage({ type, taskId, taskType }) {
      if (type === 'cancel' || taskType === 'hold') return;
      if (taskType === 'exit') queueMicrotask(() => this.emit('exit', 0));
      else queueMicrotask(() => this.emit('message', { type: 'result', taskId, result: { ok: true } }));
    }
    async terminate() { this.emit('exit', 1); }
  }

  test('rejects an in-flight task on exit 0 and continues the queued work', async () => {
    const pool = new ResearchWorkerPool({ maxWorkers: 1, Worker: TestWorker });
    try {
      const active = pool.runTask('exit');
      const next = pool.runTask('ping');
      await expect(active.promise).rejects.toThrow('exited with code 0');
      await expect(next.promise).resolves.toEqual({ ok: true });
      expect(pool.getStatus()).toMatchObject({ taskIds: [], queued: 0, active: 0 });
    } finally {
      await pool.close();
    }
  });

  test('closing rejects both running and queued tasks and can be called concurrently', async () => {
    const pool = new ResearchWorkerPool({ maxWorkers: 1, Worker: TestWorker });
    const running = pool.runTask('hold');
    const queued = pool.runTask('ping');
    await new Promise(resolve => setImmediate(resolve));
    expect(pool.getStatus()).toMatchObject({ active: 1, queued: 1 });
    const promises = Promise.allSettled([running.promise, queued.promise]);
    await Promise.all([pool.close(), pool.close()]);
    expect((await promises).map(result => result.status)).toEqual(['rejected', 'rejected']);
    expect(pool.getStatus()).toMatchObject({ taskIds: [], workers: 0, queued: 0 });
    await expect(pool.runTask('ping').promise).resolves.toEqual({ ok: true });
    await pool.close();
  });

  test('a worker that ignores cancellation is terminated and the queue continues', async () => {
    const pool = new ResearchWorkerPool({ maxWorkers: 1, Worker: TestWorker, cancelGraceMs: 5 });
    try {
      const active = pool.runTask('hold');
      await new Promise(resolve => setImmediate(resolve));
      expect(active.cancel()).toBe(true);
      const next = pool.runTask('ping');
      await expect(active.promise).rejects.toMatchObject({ code: 'RESEARCH_WORKER_CANCEL_TIMEOUT' });
      await expect(next.promise).resolves.toEqual({ ok: true });
      expect(pool.getStatus()).toMatchObject({ taskIds: [], active: 0 });
    } finally {
      await pool.close();
    }
  });
});
