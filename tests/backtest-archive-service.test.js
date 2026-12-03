const fs = require('fs');
const os = require('os');
const path = require('path');

const archiveService = require('../src/services/backtestArchiveService');
const snapshotService = require('../src/services/backtestSnapshotService');

function candles() {
  return [
    { time: '2026-01-05T00:00:00.000Z', open: 1, high: 2, low: 0.5, close: 1.5, volume: 10 },
    { time: '2026-01-05T00:05:00.000Z', open: 1.5, high: 2, low: 1, close: 1.8, volume: 11 },
  ];
}

describe('backtestArchiveService', () => {
  let root;
  let archiveRoot;
  let storeDir;

  beforeEach(async () => {
    root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'qm-archive-'));
    archiveRoot = path.join(root, 'archive');
    storeDir = path.join(root, 'data', 'trading', 'backtest_snapshots');
    await fs.promises.mkdir(archiveRoot, { recursive: true });
  });

  afterEach(async () => {
    await fs.promises.rm(root, { recursive: true, force: true });
  });

  test('archives old manifests and exclusive objects, then reads them on demand', async () => {
    const snapshot = await snapshotService.createSnapshot({ datasets: [{ role: 'primary', symbol: 'EURUSD', timeframe: '5m', candles: candles() }] }, { storeDir });
    const old = new Date('2025-01-01T00:00:00.000Z');
    await fs.promises.utimes(snapshotService.getManifestPath(snapshot.snapshotId, { storeDir }), old, old);
    const result = await archiveService.archiveOldArtifacts({ hotRoot: root, archiveRoot, now: new Date('2026-07-01'), retentionDays: 180 });
    expect(result.status).toBe('completed');
    expect(await snapshotService.getSnapshot(snapshot.snapshotId, { storeDir, archiveRoot })).toMatchObject({ snapshotId: snapshot.snapshotId });
    await expect(snapshotService.readDataset(snapshot.snapshotId, 'primary', { storeDir, archiveRoot })).resolves.toMatchObject({ candles: expect.arrayContaining([expect.objectContaining({ close: 1.5 })]) });
  });

  test('does not move an object still referenced by a hot manifest', async () => {
    const first = await snapshotService.createSnapshot({ metadata: { run: 1 }, datasets: [{ role: 'primary', symbol: 'EURUSD', timeframe: '5m', candles: candles() }] }, { storeDir });
    const second = await snapshotService.createSnapshot({ metadata: { run: 2 }, datasets: [
      { role: 'primary', symbol: 'EURUSD', timeframe: '5m', candles: candles() },
      { role: 'higher', symbol: 'EURUSD', timeframe: '1h', candles: [candles()[0]] },
    ] }, { storeDir });
    expect(second.snapshotId).not.toBe(first.snapshotId);
    const old = new Date('2025-01-01T00:00:00.000Z');
    await fs.promises.utimes(snapshotService.getManifestPath(first.snapshotId, { storeDir }), old, old);
    await archiveService.archiveOldArtifacts({ hotRoot: root, archiveRoot, now: new Date('2026-07-01'), retentionDays: 180 });
    const hash = first.datasets[0].chunks[0].hash;
    expect(fs.existsSync(snapshotService.getObjectPath(hash, { storeDir }))).toBe(true);
    expect(await snapshotService.getSnapshot(second.snapshotId, { storeDir, archiveRoot })).not.toBeNull();
  });

  test('unavailable archive volume defers without deleting hot data', async () => {
    const snapshot = await snapshotService.createSnapshot({ datasets: [{ role: 'primary', symbol: 'EURUSD', timeframe: '5m', candles: candles() }] }, { storeDir });
    const manifestPath = snapshotService.getManifestPath(snapshot.snapshotId, { storeDir });
    const old = new Date('2025-01-01T00:00:00.000Z');
    await fs.promises.utimes(manifestPath, old, old);
    const missingArchive = path.join(root, 'missing-volume', 'archive');
    const result = await archiveService.archiveOldArtifacts({ hotRoot: root, archiveRoot: missingArchive, now: new Date('2026-07-01') });
    expect(result.status).toBe('archive_deferred');
    expect(fs.existsSync(manifestPath)).toBe(true);
  });

  test('CAS mark-and-sweep ignores referenced objects and removes only verified orphans', async () => {
    const snapshot = await snapshotService.createSnapshot({ datasets: [{ role: 'primary', symbol: 'EURUSD', timeframe: '5m', candles: candles() }] }, { storeDir });
    const orphanHash = 'f'.repeat(64);
    const orphanPath = snapshotService.getObjectPath(orphanHash, { storeDir });
    await fs.promises.mkdir(path.dirname(orphanPath), { recursive: true });
    await fs.promises.writeFile(orphanPath, 'orphan');
    const old = new Date('2025-01-01T00:00:00.000Z');
    await fs.promises.utimes(orphanPath, old, old);
    const dryRun = await archiveService.markAndSweepCas({ hotRoot: root, archiveRoot, dryRun: true, minimumAgeDays: 1 });
    expect(dryRun.candidates.map((row) => row.hash)).toContain(orphanHash);
    expect(dryRun.candidates.map((row) => row.hash)).not.toContain(snapshot.datasets[0].chunks[0].hash);
    await archiveService.markAndSweepCas({ hotRoot: root, archiveRoot, dryRun: false, minimumAgeDays: 1 });
    expect(fs.existsSync(orphanPath)).toBe(false);
  });
});
