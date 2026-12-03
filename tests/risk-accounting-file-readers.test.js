'use strict';

// Only private temporary fixtures and in-memory NeDB. No application DB import.
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const model = require('@seald-io/nedb/lib/model');
const Datastore = require('nedb-promises');
const { createRiskAccountingFileReaders, FILES } = require('../src/services/riskAccountingFileReaders');
const { RiskAccountingSourceInventory } = require('../src/services/riskAccountingSourceInventory');
const { RiskAccountingJournal } = require('../src/services/riskAccountingJournal');
const { RiskAccountingOutbox } = require('../src/services/riskAccountingOutbox');
const { batch, input } = require('./helpers/riskAccountingFixtures');
const { buildRiskAccountingBatch } = require('../src/services/riskAccountingJournal');
const { auditDeclaredFiles, parseArgs } = require('../scripts/audit-risk-accounting-files-readonly');

let root; let tradingDir; let archiveDir;
const sha = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const file = (family) => path.join(tradingDir, FILES[family]);
const serialize = (rows) => rows.map((row) => model.serialize(row)).join('\n') + (rows.length ? '\n' : '');
const readers = (options = {}) => createRiskAccountingFileReaders({ tradingDir, archiveDir, ...options });

beforeEach(async () => {
  root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'qm-accounting-reader-'));
  tradingDir = path.join(root, 'trading'); archiveDir = path.join(root, 'archive');
  await fs.promises.mkdir(tradingDir); await fs.promises.mkdir(archiveDir);
  for (const name of Object.values(FILES)) await fs.promises.writeFile(path.join(tradingDir, name), '');
});
afterEach(async () => {
  jest.restoreAllMocks();
  const checked = path.resolve(root);
  if (path.dirname(checked) !== path.resolve(os.tmpdir()) || !path.basename(checked).startsWith('qm-accounting-reader-')) {
    throw Error('Unsafe temporary fixture cleanup');
  }
  await fs.promises.rm(checked, { recursive: true, force: true });
});

test('all seven physically present empty sources remain observation-only', async () => {
  const result = await new RiskAccountingSourceInventory({ readers: readers() }).inspect();
  expect(result).toMatchObject({ localConsistencyVerified: true, scanStable: true, atomicSnapshotVerified: false,
    sourceCoverageVerified: false, brokerUniverseVerified: false, cutoverVerified: false, entryAuthorized: false });
  const r = readers();
  expect(await r.liveLedgers()).toMatchObject({ storageState: 'PRESENT', rows: [], exhaustive: true });
  expect(await r.liveArchive()).toMatchObject({ storageState: 'EXPLICIT_EMPTY', rows: [], exhaustive: true });
});

test.each(Object.keys(FILES))('%s uses exact declared filename, no model limit or identity normalization', async (family) => {
  const rows = Array.from({ length: 250 }, (_, n) => ({ _id: `raw-${n}`, symbol: 'FIXTURE' }));
  await fs.promises.writeFile(file(family), serialize(rows));
  const observed = await readers()[family]();
  expect(observed.rows).toEqual(rows);
  expect(observed.rows.every((row) => !Object.hasOwn(row, 'accountKey'))).toBe(true);
  expect(observed.provenance).toMatchObject({ format: 'NEDB_APPEND_LOG', effectiveConfigurationVerified: false,
    atomicSnapshotVerified: false, files: [{ name: FILES[family], lines: 250, replacements: 0, deletions: 0 }] });
});

test('strict replay agrees with installed NeDB on valid append replacements, deletion, resurrection and dates', async () => {
  const records = [{ $$indexCreated: { fieldName: 'scope', unique: false, sparse: true } },
    { _id: 'a', old: 'must disappear', at: new Date(0) }, { _id: 'b', n: 2 },
    { _id: 'a', current: true, nested: { at: new Date('2026-09-24T01:02:03.456Z') } },
    { _id: 'b', $$deleted: true }, { _id: 'b', restored: true }, { $$indexRemoved: 'scope' }];
  const raw = serialize(records); await fs.promises.writeFile(file('liveLedgers'), raw);
  const db = Datastore.create({ inMemoryOnly: true });
  const native = await db.persistence.treatRawData(raw);
  const observed = await readers().liveLedgers();
  expect(observed.rows).toEqual(native.data);
  expect(observed.rows[0].old).toBeUndefined();
  expect(Object.prototype.toString.call(observed.rows[0].nested.at)).toBe('[object Date]');
  expect(observed.provenance.files[0]).toMatchObject({ sha256: sha(raw), lines: 7, replacements: 1, deletions: 1, indexRecords: 2 });
});

test.each(['live', 'paper'])('%s full source to receiver linkage survives actual serialized-file decoding', async (scope) => {
  const source = Datastore.create({ inMemoryOnly: true }); const receiver = Datastore.create({ inMemoryOnly: true });
  const journal = new RiskAccountingJournal({ store: receiver });
  const outbox = new RiskAccountingOutbox({ sourceStore: source, journal, sourceKind: 'CLOSED_LEDGER' });
  const b = scope === 'live' ? batch() : buildRiskAccountingBatch({ ...input(), scope });
  await source.insert({ _id: 'row', positionDbId: 'local-position', accountKey: b.accountKey,
    mt5PositionId: b.positionId, status: 'OPEN' });
  await outbox.commit({ sourceId: 'row', expected: { status: 'OPEN' }, patch: { status: 'CLOSED', profitLoss: -5 }, batch: b });
  await outbox.drain();
  await fs.promises.writeFile(file(scope === 'live' ? 'liveLedgers' : 'paperLedgers'), serialize(await source.find({})));
  await fs.promises.writeFile(file('journals'), serialize(await receiver.find({})));
  const before = await fs.promises.readFile(file('journals'));
  const result = await new RiskAccountingSourceInventory({ readers: readers() }).inspect();
  expect(result).toMatchObject({ localConsistencyVerified: true, scanStable: true, receipts: { delivered: 1 },
    sourceCoverageVerified: false, entryAuthorized: false });
  expect(await fs.promises.readFile(file('journals'))).toEqual(before);
});

test('archive keeps duplicate rows, original metadata and ISO strings across monthly files', async () => {
  const row = { _id: 'same', closedAt: '2026-08-01T01:00:00.000Z', archiveMetadata: { originalId: 'same' } };
  for (const month of ['08', '09']) {
    await fs.promises.writeFile(path.join(archiveDir, `live-trades-2026-${month}.jsonl`), JSON.stringify(row) + '\n');
  }
  const observed = await readers().liveArchive();
  expect(observed.rows).toEqual([row, row]);
  expect(observed.provenance.files.map((receipt) => receipt.name)).toEqual(['live-trades-2026-08.jsonl', 'live-trades-2026-09.jsonl']);
  expect(observed.rows[0].archiveMetadata.archivePath).toBeUndefined();
});

test('reader uses only read handles and preserves exact bytes and write timestamps', async () => {
  await fs.promises.writeFile(file('liveLedgers'), serialize([{ _id: 'a', note: '非账户样本' }]));
  const before = await fs.promises.readFile(file('liveLedgers'));
  const stat = await fs.promises.stat(file('liveLedgers'), { bigint: true });
  const open = jest.spyOn(fs.promises, 'open');
  const writes = ['writeFile', 'appendFile', 'mkdir', 'rename', 'unlink', 'truncate'].map((key) => jest.spyOn(fs.promises, key));
  await new RiskAccountingSourceInventory({ readers: readers() }).inspect();
  for (const [, flags] of open.mock.calls) expect(flags).toBe('r');
  for (const spy of writes) expect(spy).not.toHaveBeenCalled();
  expect(await fs.promises.readFile(file('liveLedgers'))).toEqual(before);
  expect((await fs.promises.stat(file('liveLedgers'), { bigint: true })).mtimeNs).toBe(stat.mtimeNs);
});

test.each(['liveLedgers', 'liveArchive'])('missing %s is unavailable, never explicit emptiness or auto-created', async (family) => {
  const target = family === 'liveArchive' ? archiveDir : file(family);
  if (family === 'liveArchive') await fs.promises.rmdir(target); else await fs.promises.unlink(target);
  await expect(readers()[family]()).rejects.toMatchObject({ code: 'FILE_SOURCE_MISSING' });
  const result = await new RiskAccountingSourceInventory({ readers: readers() }).inspect();
  expect(result.localConsistencyVerified).toBe(false); expect(result.scanStable).toBe(false);
  expect(result.issues).toContainEqual({ code: 'SOURCE_READ_FAILED', family });
  expect(fs.existsSync(target)).toBe(false);
});

test('bigint inode identity remains exact, and missing bigint identity fails closed', async () => {
  await fs.promises.writeFile(file('liveLedgers'), serialize([{ _id: 'a' }]));
  const exact = 78531518502444214n;
  const wrap = (s) => new Proxy(s, { get: (target, key) => key === 'ino' ? exact : Reflect.get(target, key) });
  const io = { ...fs.promises, lstat: async (...args) => wrap(await fs.promises.lstat(...args)),
    open: async (...args) => { const h = await fs.promises.open(...args); return {
      read: h.read.bind(h), close: h.close.bind(h), stat: async (...a) => wrap(await h.stat(...a)) }; } };
  expect((await readers({ io }).liveLedgers()).provenance.files[0].identity.ino).toBe('78531518502444214');
  io.lstat = async (...args) => new Proxy(await fs.promises.lstat(...args), {
    get: (target, key) => key === 'ino' ? Number(exact) : Reflect.get(target, key) });
  await expect(readers({ io }).liveLedgers()).rejects.toMatchObject({ code: 'FILE_IDENTITY_UNAVAILABLE' });
});

test('real archive hard link is rejected rather than counted as a second independent file', async () => {
  const a = path.join(archiveDir, 'live-trades-2026-08.jsonl');
  const b = path.join(archiveDir, 'live-trades-2026-09.jsonl');
  await fs.promises.writeFile(a, '{"_id":"a"}\n'); await fs.promises.link(a, b);
  await expect(readers().liveArchive()).rejects.toMatchObject({ code: 'FILE_SOURCE_UNSAFE' });
});

test('same records but changed append history is visible in the two-pass fingerprint', async () => {
  const raw = serialize([{ _id: 'a' }]); await fs.promises.writeFile(file('liveLedgers'), raw);
  const all = readers(); const read = all.liveLedgers; let n = 0;
  const altered = { ...all, liveLedgers: async () => {
    const observed = await read(); if (++n === 1) await fs.promises.appendFile(file('liveLedgers'), raw); return observed;
  } };
  const result = await new RiskAccountingSourceInventory({ readers: altered }).inspect();
  expect(result.scanStable).toBe(false); expect(result.localConsistencyVerified).toBe(false);
  expect(result.issues).toContainEqual({ code: 'INVENTORY_SCAN_UNSTABLE', family: 'inventory' });
});

test.each([{ maxBytes: 1 }, { maxLineBytes: 1 }, { maxLines: 1 }, { maxRows: 1 }])('rejects rather than truncates under %j', async (limits) => {
  await fs.promises.writeFile(file('liveLedgers'), serialize([{ _id: 'a' }, { _id: 'b' }]));
  await expect(readers({ limits }).liveLedgers()).rejects.toThrow();
});

test.each([{ maxRows: 0 }, { maxBytes: NaN }, { maxFiles: 1.5 }, { unrecognized: 1 }])('invalid limits fail before opening anything (%j)', (limits) => {
  const open = jest.spyOn(fs.promises, 'open');
  expect(() => readers({ limits })).toThrow('FILE_READER_LIMIT_INVALID'); expect(open).not.toHaveBeenCalled();
});

test('aggregate audit output omits raw account/row data while keeping missing sources and issue counts', async () => {
  const sensitive = 'DO_NOT_PRINT_SYNTHETIC_ACCOUNT';
  await fs.promises.writeFile(file('liveLedgers'), serialize([{ _id: sensitive, accountKey: sensitive,
    positionDbId: 'local', mt5PositionId: '777', status: 'CLOSED' }]));
  await fs.promises.unlink(file('journals'));
  const result = await auditDeclaredFiles({ tradingDir, archiveDir });
  expect(JSON.stringify(result)).not.toContain(sensitive);
  expect(JSON.stringify(result)).not.toContain(tradingDir);
  expect(result).toMatchObject({ verdict: 'NEEDS_REVIEW', entryAuthorized: false,
    effectiveConfigurationVerified: false, legacyAndRecoverySourcesVerified: false });
  expect(result.observations.journals).toEqual(Array(2).fill({ status: 'UNAVAILABLE', code: 'FILE_SOURCE_MISSING' }));
  expect(result.issues).toContainEqual({ family: 'liveLedgers', code: 'CLOSED_SOURCE_WITHOUT_VALID_INTENT', count: 1 });
});

test('CLI requires two explicit paths and accepts no output or recovery mutation options', () => {
  expect(parseArgs(['--trading-dir', tradingDir, '--archive-dir', archiveDir])).toEqual({ tradingDir, archiveDir });
  for (const args of [[], ['--trading-dir', tradingDir], ['--output', 'file'],
    ['constructor', 'x', '--trading-dir', tradingDir, '--archive-dir', archiveDir],
    ['--trading-dir', tradingDir, '--trading-dir', tradingDir, '--archive-dir', archiveDir]]) {
    expect(() => parseArgs(args)).toThrow();
  }
});
