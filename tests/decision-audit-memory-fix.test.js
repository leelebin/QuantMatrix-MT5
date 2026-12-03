const fs = require('fs');
const os = require('os');
const path = require('path');
const Datastore = require('nedb-promises');

const { trimDecisionAuditFile, trimBeforeLoad } = require('../src/services/decisionAuditFileTrim');
const { MemoryHousekeepingService } = require('../src/services/memoryHousekeepingService');

const NOW = new Date('2026-11-30T12:00:00Z');
const DAY = 24 * 60 * 60 * 1000;

function line(doc) {
  return JSON.stringify(doc);
}

function record(id, daysAgo, extra = {}) {
  return { _id: id, stage: 'NO_SETUP', createdAt: { $$date: NOW.getTime() - daysAgo * DAY }, ...extra };
}

describe('decision audit file trim', () => {
  let dir;
  let file;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'da-trim-'));
    file = path.join(dir, 'decision_audit.db');
    fs.writeFileSync(file, [
      line({ $$indexCreated: { fieldName: 'createdAt' } }),
      line(record('old1', 40)),
      line(record('new1', 1)),
      line(record('new2', 2)),
      line({ $$deleted: true, _id: 'new2' }),
      line(record('new3', 3, { stage: 'SCAN' })),
      line(record('new3', 3, { stage: 'FILTERED' })),
      line({ _id: 'ts1', stage: 'SCAN', timestamp: new Date(NOW.getTime() - 2 * DAY).toISOString() }),
      'not json',
      line(record('old2', 8)),
    ].join('\r\n') + '\r\n');
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test('dry run changes nothing', async () => {
    const before = fs.readFileSync(file, 'utf8');
    const result = await trimDecisionAuditFile({ filePath: file, retentionDays: 7, now: NOW, dryRun: true });
    expect(result.trimmed).toBe(false);
    expect(result.keptRecords).toBe(3);
    expect(fs.readFileSync(file, 'utf8')).toBe(before);
  });

  test('keeps recent records (last version wins), archives the original, and NeDB loads the result', async () => {
    const original = fs.readFileSync(file, 'utf8');
    const result = await trimDecisionAuditFile({ filePath: file, retentionDays: 7, now: NOW });

    expect(result.trimmed).toBe(true);
    expect(result.unparsable).toBe(1);
    expect(fs.readFileSync(result.archivePath, 'utf8')).toBe(original);
    expect(path.dirname(result.archivePath)).toBe(path.join(dir, 'archive'));

    const db = Datastore.create({ filename: file, autoload: false });
    await db.load();
    const docs = await db.find({}).sort({ _id: 1 });
    expect(docs.map((doc) => doc._id)).toEqual(['new1', 'new3', 'ts1']);
    expect(docs.find((doc) => doc._id === 'new3').stage).toBe('FILTERED');
    expect(docs.find((doc) => doc._id === 'new1').createdAt).toBeInstanceOf(Date);
  });

  test('trimBeforeLoad skips small files and never throws', async () => {
    const logger = { log: jest.fn(), error: jest.fn() };
    const small = await trimBeforeLoad(file, { logger, env: { DECISION_AUDIT_TRIM_ABOVE_MB: '50' } });
    expect(small.reason).toBe('below_threshold');

    const missing = await trimBeforeLoad(path.join(dir, 'nope.db'), { logger, env: {} });
    expect(missing.reason).toBe('file_missing');

    const off = await trimBeforeLoad(file, { logger, env: { DECISION_AUDIT_TRIM_ON_LOAD: 'false' } });
    expect(off).toBeNull();

    fs.mkdirSync(path.join(dir, 'blocked.db'));
    const failed = await trimBeforeLoad(path.join(dir, 'blocked.db'), {
      logger,
      env: { DECISION_AUDIT_TRIM_ABOVE_MB: '0.000001' },
    });
    expect(failed).toBeNull();
    expect(logger.error).toHaveBeenCalled();
  });
});

describe('memory housekeeping retention', () => {
  test('does not load the decision audit datastore when it is not loaded yet', async () => {
    const maintenance = { cleanupOldRecords: jest.fn(), compactDatabases: jest.fn() };
    const service = new MemoryHousekeepingService({
      env: {},
      logger: { log: jest.fn(), error: jest.fn() },
      getDecisionAuditDb: () => ({ __isLoaded: () => false }),
      getMaintenance: () => maintenance,
    });
    await expect(service.runDecisionAuditRetention()).resolves.toEqual({ skipped: 'not_loaded' });
    expect(maintenance.cleanupOldRecords).not.toHaveBeenCalled();
  });

  test('removes old records and compacts when loaded', async () => {
    const maintenance = {
      cleanupOldRecords: jest.fn().mockResolvedValue({ totalRemoved: 5 }),
      compactDatabases: jest.fn().mockResolvedValue({ totalFreedBytes: 10 }),
    };
    const service = new MemoryHousekeepingService({
      env: { DECISION_AUDIT_RETENTION_DAYS: '3' },
      logger: { log: jest.fn(), error: jest.fn() },
      getDecisionAuditDb: () => ({ __isLoaded: () => true }),
      getMaintenance: () => maintenance,
    });
    const result = await service.runDecisionAuditRetention();
    expect(maintenance.cleanupOldRecords).toHaveBeenCalledWith({
      targets: ['decisionAudit'], dryRun: false, retentionDays: 3,
    });
    expect(maintenance.compactDatabases).toHaveBeenCalledWith({ targets: ['decisionAudit'], timeoutMs: 120000 });
    expect(result.removed).toBe(5);
  });

  test('memory log writes one system.log line', () => {
    const writeSystemLog = jest.fn();
    const service = new MemoryHousekeepingService({ env: {}, writeSystemLog });
    const snapshot = service.logMemory();
    expect(writeSystemLog).toHaveBeenCalledWith('[memory]', expect.objectContaining({ rssMb: expect.any(Number) }));
    expect(snapshot.heapUsedMb).toBeGreaterThan(0);
  });
});

describe('trim-decision-audit script', () => {
  const { main } = require('../scripts/trim-decision-audit');

  test('refuses --apply while the server port answers', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'da-script-'));
    const file = path.join(dir, 'decision_audit.db');
    fs.writeFileSync(file, `${line(record('a', 100))}\n`);
    await expect(main(['--apply', `--file=${file}`], { cwd: dir, log: () => {}, checkPort: async () => true }))
      .rejects.toMatchObject({ code: 'SERVER_RUNNING' });
    expect(fs.existsSync(file)).toBe(true);

    const result = await main(['--apply', `--file=${file}`], { cwd: dir, log: () => {}, checkPort: async () => false });
    expect(result.trimmed).toBe(true);
    expect(result.keptRecords).toBe(0);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
