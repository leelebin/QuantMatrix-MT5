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
  archiveClosedTrades: jest.fn(),
  getArchiveDir: jest.fn(() => 'archive-dir'),
  getArchiveStatus: jest.fn(() => ({ totalRecords: 0 })),
}));

const {
  backupTradesDb,
  checkServerHealth,
  getTradesDbPath,
  parseArgs,
  parseBoolean,
} = require('../scripts/archive-live-trades');

describe('archive-live-trades script helpers', () => {
  let tempDir;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qm-archive-script-'));
    mockTradesPath = path.join(tempDir, 'trades.db');
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  test('parseArgs and parseBoolean normalize command line inputs', () => {
    expect(parseArgs(['--retentionDays=60', '--compact=true', '--flag'])).toEqual({
      retentionDays: '60',
      compact: 'true',
      flag: true,
    });
    expect(parseBoolean('true')).toBe(true);
    expect(parseBoolean('0', true)).toBe(false);
    expect(parseBoolean(undefined, true)).toBe(true);
  });

  test('backupTradesDb creates a byte-identical backup before apply', () => {
    fs.writeFileSync(mockTradesPath, 'trade-row\n', 'utf8');
    const backupDir = path.join(tempDir, 'backups');

    const backup = backupTradesDb({
      backupDir,
      now: new Date('2026-06-27T12:00:00.000Z'),
    });

    expect(getTradesDbPath()).toBe(mockTradesPath);
    expect(backup).toEqual(expect.objectContaining({
      created: true,
      sourcePath: mockTradesPath,
      sourceSizeBytes: 10,
      backupSizeBytes: 10,
      sizeMatches: true,
    }));
    expect(fs.readFileSync(backup.backupPath, 'utf8')).toBe('trade-row\n');
  });

  test('checkServerHealth detects an active local service', async () => {
    const server = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true }));
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;

    try {
      const status = await checkServerHealth({ port, timeoutMs: 1000 });
      expect(status).toEqual(expect.objectContaining({
        running: true,
        statusCode: 200,
      }));
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
