const fs = require('fs');
const os = require('os');
const path = require('path');

jest.mock('../src/config/db', () => ({
  backtestsDb: {
    insert: jest.fn(),
    find: jest.fn(),
    count: jest.fn(),
    findOne: jest.fn(),
    remove: jest.fn(),
  },
}));

const backtestEngine = require('../src/services/backtestEngine');
const backtestDetailStore = require('../src/services/backtestDetailStore');
const backtestSnapshotService = require('../src/services/backtestSnapshotService');
const { backtestsDb } = require('../src/config/db');

describe('backtest engine persistence', () => {
  let tempRoot;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'qm-backtest-persist-'));
    process.env.BACKTEST_DETAIL_STORE_DIR = path.join(tempRoot, 'details');
    process.env.BACKTEST_SNAPSHOT_STORE_DIR = path.join(tempRoot, 'snapshots');
    jest.clearAllMocks();
    jest.spyOn(backtestEngine, '_runSimulation').mockResolvedValue({
      symbol: 'EURUSD',
      strategy: 'TrendFollowing',
      timeframe: '1h',
      period: {
        start: '2026-04-01T00:00:00.000Z',
        end: '2026-04-05T00:00:00.000Z',
      },
      parameters: { ema_fast: 20, ema_slow: 50 },
      parameterPreset: 'default',
      parameterSource: {
        hasStoredParameters: true,
        hasRuntimeOverrides: false,
      },
      summary: {
        totalTrades: 3,
        netProfitMoney: 100,
      },
      trades: [],
      equityCurve: [],
      chartData: {
        symbol: 'EURUSD',
        strategy: 'TrendFollowing',
        candles: [{ time: '2026-04-01T00:00:00.000Z', open: 1, high: 1, low: 1, close: 1 }],
        panels: [],
        tradeEvents: [],
      },
      initialBalance: 10000,
      finalBalance: 10100,
      finalEquity: 10100,
    });
    backtestsDb.insert.mockResolvedValue({ _id: 'bt-1' });
  });

  afterEach(() => {
    jest.restoreAllMocks();
    delete process.env.BACKTEST_DETAIL_STORE_DIR;
    delete process.env.BACKTEST_SNAPSHOT_STORE_DIR;
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  test('run returns chartData but strips it from persisted single backtests', async () => {
    const result = await backtestEngine.run({ symbol: 'EURUSD', strategyType: 'TrendFollowing' });

    expect(backtestsDb.insert).toHaveBeenCalledWith(expect.objectContaining({
      initialBalance: 10000,
      isBatchChild: false,
    }));
    const persisted = backtestsDb.insert.mock.calls[0][0];
    expect(persisted.chartData).toBeUndefined();
    expect(result.chartData).toEqual(expect.objectContaining({
      symbol: 'EURUSD',
      strategy: 'TrendFollowing',
    }));
    expect(result.backtestId).toBe('bt-1');
  });

  test('run strips chartData for batch child backtests', async () => {
    await backtestEngine.run({
      symbol: 'EURUSD',
      strategyType: 'TrendFollowing',
      batchJobId: 'job-1',
    });

    const persisted = backtestsDb.insert.mock.calls[0][0];
    expect(persisted).toEqual(expect.objectContaining({
      batchJobId: 'job-1',
      isBatchChild: true,
    }));
    expect(persisted.chartData).toBeUndefined();
  });

  test('getResult backfills initialBalance and chartData for legacy records', async () => {
    backtestsDb.findOne.mockResolvedValue({
      _id: 'legacy-1',
      summary: { netProfitMoney: 250 },
      finalBalance: 10250,
    });

    const result = await backtestEngine.getResult('legacy-1');

    expect(result.initialBalance).toBe(10000);
    expect(result.chartData).toBeNull();
  });

  test('getResultsPage returns compact stable pages and excludes batch children from totals', async () => {
    const cursor = {
      sort: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      limit: jest.fn().mockResolvedValue([
        {
          _id: 'bt-51',
          symbol: 'EURUSD',
          strategy: 'TrendFollowing',
          summary: { totalTrades: 3 },
          createdAt: new Date('2026-08-01T00:00:00.000Z'),
        },
      ]),
    };
    backtestsDb.find.mockReturnValue(cursor);
    backtestsDb.count.mockResolvedValue(51);

    const result = await backtestEngine.getResultsPage({ page: 2, pageSize: 50 });

    expect(backtestsDb.find).toHaveBeenCalledWith({ isBatchChild: { $ne: true } });
    expect(cursor.sort).toHaveBeenCalledWith({ createdAt: -1, _id: -1 });
    expect(cursor.skip).toHaveBeenCalledWith(50);
    expect(cursor.limit).toHaveBeenCalledWith(50);
    expect(backtestsDb.count).toHaveBeenCalledWith({ isBatchChild: { $ne: true } });
    expect(result).toEqual(expect.objectContaining({
      items: [expect.objectContaining({ _id: 'bt-51', symbol: 'EURUSD' })],
      pagination: { page: 2, pageSize: 50, total: 51, totalPages: 2, hasMore: false },
    }));
  });

  test('hydrates sidecar details and builds a missing chart from the immutable snapshot', async () => {
    const candles = Array.from({ length: 60 }, (_, index) => ({
      time: new Date(Date.UTC(2026, 3, 1, index)).toISOString(),
      open: 1 + index * 0.001,
      high: 1.01 + index * 0.001,
      low: 0.99 + index * 0.001,
      close: 1.005 + index * 0.001,
      volume: 100,
    }));
    const snapshot = await backtestSnapshotService.createSnapshot({
      dataPolicy: 'research',
      datasets: [{ role: 'primary', symbol: 'EURUSD', timeframe: '1h', candles }],
    });
    await backtestDetailStore.save('bt-history', {
      trades: [],
      equityCurve: [{ time: candles[0].time, equity: 500 }],
      chartData: null,
    });
    backtestsDb.findOne.mockResolvedValue({
      _id: 'bt-history',
      symbol: 'EURUSD',
      strategy: 'TrendFollowing',
      timeframe: '1h',
      period: { start: candles[0].time, end: candles[candles.length - 1].time },
      parameters: { ema_fast: 20, ema_slow: 50 },
      dataSnapshot: { snapshotId: snapshot.snapshotId },
      initialBalance: 500,
      summary: { netProfitMoney: 0 },
    });

    const result = await backtestEngine.getResult('bt-history');

    expect(result.equityCurve).toEqual([{ time: candles[0].time, equity: 500 }]);
    expect(result.chartData).toEqual(expect.objectContaining({
      symbol: 'EURUSD',
      strategy: 'TrendFollowing',
      candles: expect.any(Array),
    }));
  });
});
