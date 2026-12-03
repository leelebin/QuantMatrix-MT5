const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

let mockTradesPath;

jest.mock('../src/config/db', () => ({
  DATABASES: {
    trades: {
      get path() {
        return mockTradesPath;
      },
    },
  },
}));

jest.mock('../src/services/liveTradeArchiveService', () => ({
  ARCHIVE_CONFIRM_TOKEN: 'ARCHIVE_CLOSED_LIVE_TRADES',
  getArchiveDir: jest.fn(() => 'archive-dir'),
  getArchiveStatus: jest.fn(() => ({ totalRecords: 0 })),
  archiveClosedTrades: jest.fn(),
}));

const {
  RESTORE_CONFIRM_TOKEN,
  restoreTradesDbBackup,
} = require('../scripts/restore-trades-db-backup');

describe('restore-trades-db-backup script', () => {
  let tempDir;
  let backupPath;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qm-restore-trades-'));
    mockTradesPath = path.join(tempDir, 'trades.db');
    backupPath = path.join(tempDir, 'trades-backup.db');
    fs.writeFileSync(mockTradesPath, 'current\n', 'utf8');
    fs.writeFileSync(backupPath, 'backup\n', 'utf8');
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  test('dry-run reports restore plan without changing target', async () => {
    const result = await restoreTradesDbBackup({
      backupPath,
      targetPath: mockTradesPath,
      dryRun: true,
    });

    expect(result).toEqual(expect.objectContaining({
      dryRun: true,
      confirmed: false,
      backupSizeBytes: 7,
      currentTargetSizeBytes: 8,
      restored: false,
    }));
    expect(fs.readFileSync(mockTradesPath, 'utf8')).toBe('current\n');
  });

  test('confirmed restore copies backup to target and keeps safety copy', async () => {
    const result = await restoreTradesDbBackup({
      backupPath,
      targetPath: mockTradesPath,
      dryRun: false,
      confirm: RESTORE_CONFIRM_TOKEN,
      allowRunningService: true,
    });

    expect(result.restored).toBe(true);
    expect(result.restoredSizeBytes).toBe(7);
    expect(fs.readFileSync(mockTradesPath, 'utf8')).toBe('backup\n');
    expect(fs.readFileSync(result.safetyCopyPath, 'utf8')).toBe('current\n');
  });

  test('restore refuses to run while service health endpoint is active', async () => {
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true }));
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

    try {
      await expect(restoreTradesDbBackup({
        backupPath,
        targetPath: mockTradesPath,
        dryRun: false,
        confirm: RESTORE_CONFIRM_TOKEN,
        port: server.address().port,
      })).rejects.toMatchObject({
        message: 'Refusing to restore trades.db while the local QuantMatrix service is running.',
      });
      expect(fs.readFileSync(mockTradesPath, 'utf8')).toBe('current\n');
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
