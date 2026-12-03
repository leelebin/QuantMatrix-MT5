const EventEmitter = require('events');

function makeDb() {
  const db = new EventEmitter();
  db.count = jest.fn();
  db.remove = jest.fn();
  db.persistence = {
    compactDatafile: jest.fn(() => {
      setImmediate(() => db.emit('compactionDone'));
    }),
  };
  return db;
}

const mockBacktestsDb = makeDb();
const mockBatchBacktestJobsDb = makeDb();
const mockDecisionAuditDb = makeDb();
const mockExecutionAuditDb = makeDb();
const mockTradesDb = makeDb();
mockTradesDb.__isLazyDatastore = true;
mockTradesDb.__isLoaded = jest.fn(() => false);
mockTradesDb.__load = jest.fn(async () => mockTradesDb);

const mockArchiveClosedTrades = jest.fn();
const mockGetArchiveStatus = jest.fn();

jest.mock('../src/config/db', () => ({
  DATA_DIR: 'C:\\fake-data',
  DATABASES: {
    trades: { filename: 'trades.db', db: mockTradesDb, lazy: true },
    backtests: { filename: 'backtests.db', db: mockBacktestsDb },
    batchBacktestJobs: { filename: 'batch_backtest_jobs.db', db: mockBatchBacktestJobsDb },
    decisionAudit: { filename: 'decision_audit.db', db: mockDecisionAuditDb },
    executionAudit: { filename: 'execution_audit.db', db: mockExecutionAuditDb },
  },
}));

jest.mock('../src/services/liveTradeArchiveService', () => ({
  archiveClosedTrades: mockArchiveClosedTrades,
  getArchiveStatus: mockGetArchiveStatus,
}));

const databaseMaintenanceService = require('../src/services/databaseMaintenanceService');

describe('database maintenance service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockBacktestsDb.count.mockResolvedValue(2);
    mockBacktestsDb.remove.mockResolvedValue(2);
    mockBatchBacktestJobsDb.count.mockResolvedValue(1);
    mockBatchBacktestJobsDb.remove.mockResolvedValue(1);
    mockDecisionAuditDb.count.mockResolvedValue(3);
    mockDecisionAuditDb.remove.mockResolvedValue(3);
    mockExecutionAuditDb.count.mockResolvedValue(4);
    mockExecutionAuditDb.remove.mockResolvedValue(4);
    mockTradesDb.count.mockResolvedValue(999);
    mockTradesDb.__isLoaded.mockReturnValue(false);
    mockArchiveClosedTrades.mockResolvedValue({ dryRun: true, eligible: 2 });
    mockGetArchiveStatus.mockReturnValue({ totalRecords: 10 });
  });

  test('getDatabaseStatus does not load lazy tradesDb just to count records', async () => {
    const result = await databaseMaintenanceService.getDatabaseStatus();
    const trades = result.databases.find((database) => database.name === 'trades');

    expect(trades).toEqual(expect.objectContaining({
      name: 'trades',
      lazy: true,
      loaded: false,
      count: null,
      countSkippedReason: 'lazy datastore not loaded',
      compactSupported: true,
    }));
    expect(mockTradesDb.count).not.toHaveBeenCalled();
    expect(mockTradesDb.__load).not.toHaveBeenCalled();
  });

  test('cleanupOldRecords previews supported targets without deleting', async () => {
    const now = new Date('2026-04-29T00:00:00.000Z');

    const result = await databaseMaintenanceService.cleanupOldRecords({
      dryRun: true,
      now,
      retentionDays: 10,
    });

    expect(result.dryRun).toBe(true);
    expect(result.totalMatched).toBe(10);
    expect(result.totalRemoved).toBe(0);
    expect(mockBacktestsDb.remove).not.toHaveBeenCalled();
    expect(mockBatchBacktestJobsDb.remove).not.toHaveBeenCalled();
    expect(mockDecisionAuditDb.remove).not.toHaveBeenCalled();
    expect(mockExecutionAuditDb.remove).not.toHaveBeenCalled();
    expect(mockBacktestsDb.count).toHaveBeenCalledWith({
      createdAt: { $lt: new Date('2026-04-19T00:00:00.000Z') },
    });
    expect(mockBatchBacktestJobsDb.count).toHaveBeenCalledWith({
      createdAt: { $lt: '2026-04-19T00:00:00.000Z' },
      status: { $in: ['completed', 'error'] },
    });
  });

  test('cleanupOldRecords deletes old records when dryRun is false', async () => {
    const result = await databaseMaintenanceService.cleanupOldRecords({
      targets: ['decisionAudit'],
      dryRun: false,
      now: new Date('2026-04-29T00:00:00.000Z'),
      retentionDays: 7,
    });

    expect(result.dryRun).toBe(false);
    expect(result.totalMatched).toBe(3);
    expect(result.totalRemoved).toBe(3);
    expect(mockDecisionAuditDb.remove).toHaveBeenCalledWith(
      { createdAt: { $lt: new Date('2026-04-22T00:00:00.000Z') } },
      { multi: true }
    );
  });

  test('cleanupOldRecords rejects unknown cleanup targets', async () => {
    await expect(
      databaseMaintenanceService.cleanupOldRecords({ targets: ['logs'] })
    ).rejects.toMatchObject({
      message: 'Unknown cleanup target: logs',
      statusCode: 400,
    });
  });

  test('compactDatabases waits for the NeDB compaction event', async () => {
    const result = await databaseMaintenanceService.compactDatabases({
      targets: ['backtests'],
      timeoutMs: 5000,
    });

    expect(mockBacktestsDb.persistence.compactDatafile).toHaveBeenCalledTimes(1);
    expect(result.results).toEqual([
      expect.objectContaining({
        name: 'backtests',
        filename: 'backtests.db',
        compacted: true,
      }),
    ]);
  });

  test('compactDatabases can compact a selected lazy database by loading it explicitly', async () => {
    const result = await databaseMaintenanceService.compactDatabases({
      targets: ['trades'],
      timeoutMs: 5000,
    });

    expect(mockTradesDb.__load).toHaveBeenCalledTimes(1);
    expect(mockTradesDb.persistence.compactDatafile).toHaveBeenCalledTimes(1);
    expect(result.results[0]).toEqual(expect.objectContaining({
      name: 'trades',
      filename: 'trades.db',
      compacted: true,
    }));
  });

  test('getLiveTradeArchiveStatus returns archive summary and dry-run preview', async () => {
    const result = await databaseMaintenanceService.getLiveTradeArchiveStatus({
      retentionDays: 45,
      limit: 100,
    });

    expect(mockArchiveClosedTrades).toHaveBeenCalledWith(expect.objectContaining({
      dryRun: true,
      retentionDays: 45,
      limit: 100,
    }));
    expect(mockGetArchiveStatus).toHaveBeenCalledWith(expect.objectContaining({
      retentionDays: 45,
      limit: 100,
    }));
    expect(result.archive).toEqual({ totalRecords: 10 });
    expect(result.preview).toEqual({ dryRun: true, eligible: 2 });
  });

  test('archiveClosedLiveTrades defaults to dry-run and forwards confirmation options', async () => {
    mockArchiveClosedTrades.mockResolvedValueOnce({ dryRun: false, archived: 2 });

    const result = await databaseMaintenanceService.archiveClosedLiveTrades({
      dryRun: false,
      confirm: 'ARCHIVE_CLOSED_LIVE_TRADES',
      compact: true,
      retentionDays: 60,
    });

    expect(mockArchiveClosedTrades).toHaveBeenCalledWith(expect.objectContaining({
      dryRun: false,
      confirm: 'ARCHIVE_CLOSED_LIVE_TRADES',
      compact: true,
      retentionDays: 60,
    }));
    expect(result).toEqual({ dryRun: false, archived: 2 });
  });
});
