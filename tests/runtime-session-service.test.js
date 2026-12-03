const fs = require('fs');
const os = require('os');
const path = require('path');

const { RuntimeSessionService } = require('../src/services/runtimeSessionService');

describe('runtimeSessionService', () => {
  let tempDir;
  let statePath;
  let historyPath;
  let now;

  beforeEach(async () => {
    tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'qm-runtime-session-'));
    statePath = path.join(tempDir, 'runtime-session-state.json');
    historyPath = path.join(tempDir, 'missed-signal-history.jsonl');
    now = new Date('2026-06-23T00:00:00.000Z');
  });

  afterEach(async () => {
    await fs.promises.rm(tempDir, { recursive: true, force: true });
  });

  function createService() {
    return new RuntimeSessionService({
      statePath,
      historyPath,
      nowFn: () => new Date(now),
    });
  }

  test('persists a session and calculates the next offline gap from graceful stop', async () => {
    const first = createService();
    const firstContext = await first.beginSession({
      snapshot: { runtime: { liveTradingEnabled: true } },
    });
    expect(firstContext.gap).toBeNull();

    now = new Date('2026-06-23T01:00:00.000Z');
    await first.endSession('SIGTERM');

    now = new Date('2026-06-23T03:30:00.000Z');
    const second = createService();
    const secondContext = await second.beginSession({ snapshot: {} });

    expect(secondContext.previousSession.status).toBe('STOPPED');
    expect(secondContext.gap).toEqual(expect.objectContaining({
      from: '2026-06-23T01:00:00.000Z',
      to: '2026-06-23T03:30:00.000Z',
      durationMs: 2.5 * 60 * 60 * 1000,
      boundarySource: 'graceful_stop',
      confidence: 'exact',
    }));
  });

  test('uses last heartbeat as an estimated boundary after an unclean stop', async () => {
    const first = createService();
    await first.beginSession({ snapshot: { version: 1 } });
    now = new Date('2026-06-23T00:05:00.000Z');
    await first.touch({ snapshot: { version: 2 } });

    now = new Date('2026-06-23T00:20:00.000Z');
    const second = createService();
    const context = await second.beginSession({ snapshot: {} });

    expect(context.previousSession.snapshot).toEqual({ version: 2 });
    expect(context.gap).toEqual(expect.objectContaining({
      from: '2026-06-23T00:05:00.000Z',
      to: '2026-06-23T00:20:00.000Z',
      boundarySource: 'last_heartbeat',
      confidence: 'estimated',
    }));
  });

  test('appends one JSON line per recovery scan', async () => {
    const service = createService();
    await service.appendHistory({
      recordType: 'MISSED_SIGNAL_SCAN',
      scanId: 'scan-1',
      signals: [{ symbol: 'NAS100', direction: 'BUY' }],
    });

    const lines = (await fs.promises.readFile(historyPath, 'utf8')).trim().split('\n');
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0])).toEqual(expect.objectContaining({
      recordType: 'MISSED_SIGNAL_SCAN',
      scanId: 'scan-1',
      signals: [{ symbol: 'NAS100', direction: 'BUY' }],
      recordedAt: '2026-06-23T00:00:00.000Z',
    }));
  });
});
