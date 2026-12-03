const fs = require('fs');
const os = require('os');
const path = require('path');
const audit = require('../scripts/audit-nas100-mt5-history-source');

function createTerminalFixture(root, id, installDir, server, maxBars, years) {
  const dataDir = path.join(root, id);
  fs.mkdirSync(path.join(dataDir, 'config'), { recursive: true });
  fs.mkdirSync(path.join(dataDir, 'bases', server, 'history', 'NAS100'), { recursive: true });
  fs.writeFileSync(
    path.join(dataDir, 'origin.txt'),
    Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(installDir, 'utf16le')])
  );
  fs.writeFileSync(
    path.join(dataDir, 'config', 'common.ini'),
    Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(`[Charts]\nMaxBars=${maxBars}\n`, 'utf16le')])
  );
  for (const year of years) {
    fs.writeFileSync(
      path.join(dataDir, 'bases', server, 'history', 'NAS100', `${year}.hcc`),
      Buffer.alloc(year - 2000)
    );
  }
}

describe('NAS100 MT5 history source audit', () => {
  test('parses chart limits and cached HCC years without credentials', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nas100-mt5-audit-'));
    try {
      const liveInstall = path.join(root, 'MetaTrader 5');
      const paperInstall = path.join(root, 'MetaTrader 5 Paper');
      createTerminalFixture(root, 'LIVE_ID', liveInstall, 'Broker-Real', 100000, [2023, 2024, 2025]);
      createTerminalFixture(root, 'PAPER_ID', paperInstall, 'Broker-Demo', 1500000, [2024, 2025]);
      const report = audit.buildAudit({
        terminalRoot: root,
        env: {
          MT5_LIVE_PATH: path.join(liveInstall, 'terminal64.exe'),
          MT5_LIVE_SERVER: 'Broker-Real',
          MT5_LIVE_LOGIN: 'should-not-appear',
          MT5_LIVE_PASSWORD: 'should-not-appear',
          MT5_PAPER_PATH: path.join(paperInstall, 'terminal64.exe'),
          MT5_PAPER_SERVER: 'Broker-Demo',
          MT5_PAPER_PASSWORD: 'should-not-appear',
        },
      });

      expect(report.findings).toEqual({
        liveChartHistoryLikelyCapped: true,
        paperHasHigherChartLimit: true,
        paperHasPre2025Hcc: true,
        liveHasPre2025Hcc: true,
      });
      expect(report.scopes.find((entry) => entry.scope === 'live')).toEqual(expect.objectContaining({
        maxBars: 100000,
        historyYears: [2023, 2024, 2025],
      }));
      expect(report.scopes.find((entry) => entry.scope === 'paper')).toEqual(expect.objectContaining({
        maxBars: 1500000,
        historyYears: [2024, 2025],
      }));
      expect(JSON.stringify(report)).not.toContain('should-not-appear');
      expect(report.credentialsIncluded).toBe(false);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  test('parseMaxBars safely handles missing values', () => {
    expect(audit.parseMaxBars('[Charts]\nMaxBars=1500000\n')).toBe(1500000);
    expect(audit.parseMaxBars('[Charts]\nPreloadCharts=1\n')).toBeNull();
  });
});
