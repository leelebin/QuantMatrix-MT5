const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const scriptPath = path.join(__dirname, '..', 'scripts', 'compact-symbol-custom-backtests.js');

function writeSampleDb(dbPath) {
  const lines = [
    {
      $$indexCreated: { fieldName: 'symbol', unique: false, sparse: false },
    },
    {
      $$deleted: true,
      _id: 'deleted-backtest',
    },
    {
      symbol: 'USDJPY',
      symbolCustomName: 'MISSING_ID',
      status: 'completed',
    },
    {
      _id: 'bt-1',
      symbol: 'USDJPY',
      symbolCustomId: 'sc-1',
      symbolCustomName: 'A',
      logicName: 'LOGIC_A',
      mode: 'symbolCustom',
      status: 'completed',
      startDate: '2026-01-01',
      endDate: '2026-01-02',
      initialBalance: 500,
      finalBalance: 510,
      timeframes: { entryTimeframe: '5m' },
      parameters: { lookbackBars: 36 },
      costModel: { spread: 0 },
      costModelUsed: { spread: 0, commissionPerTrade: 0, slippage: 0 },
      summary: { trades: 1, netPnl: 10 },
      message: 'done',
      completedAt: '2026-01-02T00:00:00.000Z',
      createdAt: '2026-01-02T00:00:00.000Z',
      updatedAt: '2026-01-02T00:00:00.000Z',
      trades: [{ pnl: 10 }],
      equityCurve: [{ balance: 500 }, { balance: 510 }],
      chartData: { candles: [{ close: 150 }, { close: 151 }] },
    },
    {
      _id: 'bt-2',
      symbol: 'GBPJPY',
      symbolCustomId: 'sc-2',
      symbolCustomName: 'B',
      logicName: 'LOGIC_B',
      mode: 'symbolCustom',
      status: 'stub',
      summary: { trades: 0, netPnl: 0 },
      trades: [],
      equityCurve: [],
      chartData: null,
    },
  ];
  fs.writeFileSync(dbPath, lines.map((record) => JSON.stringify(record)).join('\n') + '\n', 'utf8');
}

function parseScriptOutput(output) {
  return JSON.parse(output.slice(output.indexOf('{')));
}

describe('compact-symbol-custom-backtests script', () => {
  test('dry-run estimates compaction without writing files', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scbt-compact-dry-'));
    try {
      const dbPath = path.join(tempDir, 'symbol_custom_backtests.db');
      const detailsDir = path.join(tempDir, 'details');
      const backupDir = path.join(tempDir, 'backups');
      writeSampleDb(dbPath);

      const output = execFileSync(process.execPath, [
        scriptPath,
        '--dry-run',
        '--db', dbPath,
        '--details-dir', detailsDir,
        '--backup-dir', backupDir,
      ], { encoding: 'utf8' });
      const result = parseScriptOutput(output);

      expect(result.dryRun).toBe(true);
      expect(result.records).toBe(2);
      expect(result.detailFiles).toBe(2);
      expect(result.skippedRecords).toBe(3);
      expect(result.skippedMetadataLines).toBe(1);
      expect(result.skippedTombstoneLines).toBe(1);
      expect(result.skippedMissingIdLines).toBe(1);
      expect(result.compactDbBytes).toBeGreaterThan(0);
      expect(fs.existsSync(detailsDir)).toBe(false);
      expect(fs.existsSync(backupDir)).toBe(false);
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  test('actual run backs up original db, writes compact db, and creates detail files', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'scbt-compact-run-'));
    try {
      const dbPath = path.join(tempDir, 'symbol_custom_backtests.db');
      const detailsDir = path.join(tempDir, 'details');
      const backupDir = path.join(tempDir, 'backups');
      writeSampleDb(dbPath);

      const output = execFileSync(process.execPath, [
        scriptPath,
        '--db', dbPath,
        '--details-dir', detailsDir,
        '--backup-dir', backupDir,
      ], { encoding: 'utf8' });
      const result = parseScriptOutput(output);

      expect(result.dryRun).toBe(false);
      expect(result.records).toBe(2);
      expect(result.skippedRecords).toBe(3);
      expect(fs.existsSync(result.backupDbPath)).toBe(true);
      expect(fs.readdirSync(detailsDir).filter((file) => file.endsWith('.json'))).toHaveLength(2);

      const compactLines = fs.readFileSync(dbPath, 'utf8').trim().split('\n').map(JSON.parse);
      expect(compactLines).toHaveLength(2);
      expect(compactLines.some((record) => record.$$indexCreated || record.$$deleted || !record._id)).toBe(false);
      expect(compactLines[0]).toEqual(expect.objectContaining({
        _id: 'bt-1',
        symbol: 'USDJPY',
        summary: { trades: 1, netPnl: 10 },
      }));
      expect(compactLines[0]).not.toHaveProperty('trades');
      expect(compactLines[0]).not.toHaveProperty('equityCurve');
      expect(compactLines[0]).not.toHaveProperty('chartData');

      const detail = JSON.parse(fs.readFileSync(path.join(detailsDir, 'bt-1.json'), 'utf8'));
      expect(detail.trades).toEqual([{ pnl: 10 }]);
      expect(detail.equityCurve).toEqual([{ balance: 500 }, { balance: 510 }]);
      expect(detail.chartData).toEqual({ candles: [{ close: 150 }, { close: 151 }] });
      expect(fs.existsSync(path.join(detailsDir, 'undefined.json'))).toBe(false);
      expect(fs.existsSync(path.join(detailsDir, 'deleted-backtest.json'))).toBe(false);
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
