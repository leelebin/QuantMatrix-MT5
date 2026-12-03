jest.mock('../src/config/db', () => ({
  DATABASES: {
    trades: {
      path: 'C:\\fake\\trades.db',
    },
  },
}));

const mockArchiveClosedTrades = jest.fn();
const mockGetArchiveStatus = jest.fn(() => ({ totalRecords: 0 }));
const mockGetArchiveDir = jest.fn(() => 'archive-dir');

jest.mock('../src/services/liveTradeArchiveService', () => ({
  ARCHIVE_CONFIRM_TOKEN: 'ARCHIVE_CLOSED_LIVE_TRADES',
  archiveClosedTrades: mockArchiveClosedTrades,
  getArchiveStatus: mockGetArchiveStatus,
  getArchiveDir: mockGetArchiveDir,
}));

const {
  MAINTENANCE_CONFIRM_TOKEN,
  getServerPid,
  runMaintenanceArchive,
} = require('../scripts/maintenance-archive-live-trades');

describe('maintenance-archive-live-trades script', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockArchiveClosedTrades.mockResolvedValue({
      archived: 2,
      removedFromHot: 2,
      verification: { passed: true },
    });
  });

  test('getServerPid extracts pid from health payload', () => {
    expect(getServerPid({ json: { resources: { memory: { pid: 1234 } } } })).toBe(1234);
    expect(getServerPid({ json: {} })).toBeNull();
  });

  test('dry-run reports plan without stopping or archiving', async () => {
    const report = await runMaintenanceArchive({
      dryRun: true,
      checkServerHealth: jest.fn().mockResolvedValue({
        running: true,
        json: { resources: { memory: { pid: 1234 } } },
      }),
    });

    expect(report.dryRun).toBe(true);
    expect(report.initialPid).toBe(1234);
    expect(report.backup).toEqual({ created: false, reason: 'dry-run' });
    expect(report.archiveResult).toBeNull();
    expect(mockArchiveClosedTrades).not.toHaveBeenCalled();
  });

  test('confirmed run stops service, backs up, archives, and restarts', async () => {
    const healthSequence = [
      { running: true, json: { resources: { memory: { pid: 1234 } } } },
      { running: false, reason: 'down' },
      { running: true, json: { resources: { memory: { pid: 5678 } } } },
      { running: true, json: { resources: { memory: { pid: 5678 } } } },
    ];
    const checkServerHealth = jest.fn(async () => healthSequence.shift() || { running: true });
    const killProcess = jest.fn();
    const backupTradesDb = jest.fn(() => ({
      created: true,
      backupPath: 'backup.db',
      sizeMatches: true,
    }));
    const startServer = jest.fn(() => ({
      requested: true,
      pid: 5678,
      outLog: 'out.log',
      errLog: 'err.log',
    }));

    const report = await runMaintenanceArchive({
      dryRun: false,
      confirm: MAINTENANCE_CONFIRM_TOKEN,
      retentionDays: 60,
      limit: 500,
      compact: true,
      checkServerHealth,
      killProcess,
      backupTradesDb,
      startServer,
      stopTimeoutMs: 1,
      startTimeoutMs: 1,
    });

    expect(killProcess).toHaveBeenCalledWith(1234, 'SIGTERM');
    expect(backupTradesDb).toHaveBeenCalledTimes(1);
    expect(mockArchiveClosedTrades).toHaveBeenCalledWith(expect.objectContaining({
      dryRun: false,
      confirm: 'ARCHIVE_CLOSED_LIVE_TRADES',
      retentionDays: 60,
      limit: 500,
      compact: true,
    }));
    expect(startServer).toHaveBeenCalledTimes(1);
    expect(report.archiveResult.archived).toBe(2);
    expect(report.restart.wait.reached).toBe(true);
  });

  test('confirmed run requires maintenance confirmation token', async () => {
    await expect(runMaintenanceArchive({
      dryRun: false,
      confirm: 'WRONG',
    })).rejects.toThrow(`--confirm=${MAINTENANCE_CONFIRM_TOKEN}`);
  });
});
