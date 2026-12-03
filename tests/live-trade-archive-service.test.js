const fs = require('fs');
const os = require('os');
const path = require('path');
const { tradesDb } = require('../src/config/db');
const liveTradeArchiveService = require('../src/services/liveTradeArchiveService');

function makeTempArchiveDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'qm-live-trade-archive-'));
}

async function clearTradesDb() {
  await tradesDb.remove({}, { multi: true });
}

describe('liveTradeArchiveService', () => {
  let archiveDir;

  beforeEach(async () => {
    archiveDir = makeTempArchiveDir();
    await clearTradesDb();
  });

  afterEach(async () => {
    await clearTradesDb();
    fs.rmSync(archiveDir, { recursive: true, force: true });
  });

  test('dry-run previews eligible closed trades without moving records', async () => {
    await tradesDb.insert([
      {
        _id: 'old-synced',
        symbol: 'XAUUSD',
        strategy: 'Breakout',
        status: 'CLOSED',
        closedAt: new Date('2026-04-01T00:00:00.000Z'),
        openedAt: new Date('2026-03-31T23:00:00.000Z'),
        mt5CloseDealId: 'close-1',
      },
      {
        _id: 'old-unsynced',
        symbol: 'NAS100',
        strategy: 'Breakout',
        status: 'CLOSED',
        closedAt: new Date('2026-04-02T00:00:00.000Z'),
        openedAt: new Date('2026-04-01T23:00:00.000Z'),
      },
      {
        _id: 'recent-synced',
        symbol: 'XAUUSD',
        strategy: 'Momentum',
        status: 'CLOSED',
        closedAt: new Date('2026-06-20T00:00:00.000Z'),
        openedAt: new Date('2026-06-19T23:00:00.000Z'),
        mt5CloseDealId: 'close-2',
      },
      {
        _id: 'open-live',
        symbol: 'GBPUSD',
        strategy: 'Momentum',
        status: 'OPEN',
        openedAt: new Date('2026-04-01T00:00:00.000Z'),
      },
    ]);

    const result = await liveTradeArchiveService.archiveClosedTrades({
      archiveDir,
      db: tradesDb,
      dryRun: true,
      now: new Date('2026-06-27T00:00:00.000Z'),
      retentionDays: 30,
    });

    expect(result).toMatchObject({
      dryRun: true,
      matched: 2,
      eligible: 1,
      archived: 0,
      removedFromHot: 0,
    });
    expect(fs.readdirSync(archiveDir)).toEqual([]);
    expect(await tradesDb.count({})).toBe(4);
  });

  test('confirmed run archives eligible trades and removes them from hot tradesDb', async () => {
    await tradesDb.insert({
      _id: 'trade-1',
      symbol: 'XAUUSD',
      strategy: 'Breakout',
      type: 'BUY',
      status: 'CLOSED',
      openedAt: new Date('2026-03-31T23:00:00.000Z'),
      closedAt: new Date('2026-04-01T00:00:00.000Z'),
      profitLoss: 12.5,
      mt5PositionId: 'pos-1',
      mt5CloseDealId: 'close-1',
    });

    const result = await liveTradeArchiveService.archiveClosedTrades({
      archiveDir,
      db: tradesDb,
      dryRun: false,
      confirm: liveTradeArchiveService.ARCHIVE_CONFIRM_TOKEN,
      now: new Date('2026-06-27T00:00:00.000Z'),
      retentionDays: 30,
    });

    expect(result.archived).toBe(1);
    expect(result.removedFromHot).toBe(1);
    expect(result.verification).toEqual(expect.objectContaining({
      checked: 1,
      archivedAvailable: 1,
      removedFromHotConfirmed: 1,
      passed: true,
      archivedMissingIds: [],
      stillInHotIds: [],
    }));
    expect(await tradesDb.count({})).toBe(0);

    const archived = await liveTradeArchiveService.findArchivedTrades(
      { symbol: 'XAUUSD' },
      { archiveDir }
    );
    expect(archived).toHaveLength(1);
    expect(archived[0]).toMatchObject({
      _id: 'trade-1',
      profitLoss: 12.5,
      archiveMetadata: {
        archiveSource: 'trades.db',
        originalId: 'trade-1',
      },
    });

    const combined = await liveTradeArchiveService.findTrades(
      { status: 'CLOSED' },
      { archiveDir, db: tradesDb }
    );
    expect(combined.map((trade) => trade._id)).toEqual(['trade-1']);

    const status = liveTradeArchiveService.getArchiveStatus({ archiveDir });
    expect(status).toMatchObject({
      exists: true,
      totalFiles: 1,
      totalRecords: 1,
    });
    expect(status.files[0]).toEqual(expect.objectContaining({
      name: 'live-trades-2026-04.jsonl',
      records: 1,
      firstTradeAt: '2026-04-01T00:00:00.000Z',
      lastTradeAt: '2026-04-01T00:00:00.000Z',
    }));
  });

  test('archived trades can be found by broker refs and updated in place', async () => {
    await tradesDb.insert({
      _id: 'trade-2',
      symbol: 'NAS100',
      strategy: 'Breakout',
      type: 'SELL',
      status: 'CLOSED',
      openedAt: new Date('2026-03-31T23:00:00.000Z'),
      closedAt: new Date('2026-04-01T00:00:00.000Z'),
      profitLoss: -4,
      mt5PositionId: 'pos-2',
      mt5CloseDealId: 'close-2',
    });
    await liveTradeArchiveService.archiveClosedTrades({
      archiveDir,
      db: tradesDb,
      dryRun: false,
      confirm: liveTradeArchiveService.ARCHIVE_CONFIRM_TOKEN,
      now: new Date('2026-06-27T00:00:00.000Z'),
      retentionDays: 30,
    });

    const found = await liveTradeArchiveService.findArchivedTradeByBrokerRefs(
      { positionId: 'pos-2' },
      { archiveDir }
    );
    expect(found._id).toBe('trade-2');

    const updated = await liveTradeArchiveService.updateArchivedTradeById(
      'trade-2',
      { profitLoss: 3.25, brokerSyncedAt: new Date('2026-06-27T01:00:00.000Z') },
      { archiveDir }
    );
    expect(updated.profitLoss).toBe(3.25);

    const reloaded = await liveTradeArchiveService.findArchivedTradeById('trade-2', { archiveDir });
    expect(reloaded.profitLoss).toBe(3.25);
    expect(reloaded.archiveMetadata.archiveUpdatedAt).toBeTruthy();
  });
});
