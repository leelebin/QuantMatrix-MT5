// Raw synthetic enumerations and real in-memory receiver/source documents.
// No production store, archive, broker or filesystem access.
const Datastore = require('nedb-promises');
const { RiskAccountingJournal } = require('../src/services/riskAccountingJournal');
const { RiskAccountingOutbox } = require('../src/services/riskAccountingOutbox');
const { RiskAccountingService } = require('../src/services/riskAccountingService');
const { RiskAccountingSourceInventory, auditRiskAccountingSnapshot, FAMILIES, ENUMERATION_VERSION }
  = require('../src/services/riskAccountingSourceInventory');
const { batch } = require('./helpers/riskAccountingFixtures');

const envelope = (family, rows = []) => ({ version: ENUMERATION_VERSION, sourceId: `fixture:${family}`,
  storageState: 'PRESENT', exhaustive: true, rows });
const empty = () => Object.fromEntries(FAMILIES.map((name) => [name, envelope(name)]));
const codes = (result) => result.issues.map((issue) => issue.code);
const inspect = (snapshot) => new RiskAccountingSourceInventory({
  readers: Object.fromEntries(FAMILIES.map((name) => [name, jest.fn(async () => snapshot[name])])),
});

async function fixture(scope = 'live', delivered = true) {
  const sourceStore = Datastore.create({ inMemoryOnly: true });
  const journalStore = Datastore.create({ inMemoryOnly: true });
  const journal = new RiskAccountingJournal({ store: journalStore });
  const outbox = new RiskAccountingOutbox({ sourceStore, journal, sourceKind: 'CLOSED_LEDGER' });
  const b = batch();
  if (scope === 'paper') {
    const { input } = require('./helpers/riskAccountingFixtures');
    const { buildRiskAccountingBatch } = require('../src/services/riskAccountingJournal');
    Object.assign(b, buildRiskAccountingBatch({ ...input(), scope }));
  }
  await sourceStore.insert({ _id: 'ledger', positionDbId: 'local-position', accountKey: b.accountKey,
    mt5PositionId: b.positionId, status: 'OPEN' });
  await outbox.commit({ sourceId: 'ledger', expected: { status: 'OPEN' },
    patch: { status: 'CLOSED', profitLoss: -5 }, batch: b });
  if (delivered) await outbox.drain();
  const snapshot = empty();
  snapshot[scope === 'live' ? 'liveLedgers' : 'paperLedgers'].rows = await sourceStore.find({});
  snapshot.journals.rows = await journalStore.find({});
  return { snapshot, sourceStore, journalStore, journal, outbox, batch: b };
}

test.each(['live', 'paper'])('%s complete local linkage still cannot certify broker coverage or entry', async (scope) => {
  const { snapshot } = await fixture(scope);
  const before = structuredClone(snapshot);
  const scanner = inspect(snapshot); const result = await scanner.inspect();
  expect(result).toMatchObject({ localConsistencyVerified: true, scanStable: true, atomicSnapshotVerified: false,
    issues: [], receipts: { delivered: 1, pendingDelivery: 0, pendingAcknowledgement: 0 },
    sourceCoverageVerified: false, brokerUniverseVerified: false, cutoverVerified: false, entryAuthorized: false });
  expect(snapshot).toEqual(before);
  for (const reader of Object.values(scanner.readers)) expect(reader).toHaveBeenCalledTimes(2);
});

test('explicitly empty local families are different from missing sources and never imply broker emptiness', async () => {
  const snapshot = empty();
  for (const value of Object.values(snapshot)) value.storageState = 'EXPLICIT_EMPTY';
  expect(await inspect(snapshot).inspect()).toMatchObject({ localConsistencyVerified: true, sourceCoverageVerified: false,
    brokerUniverseVerified: false, entryAuthorized: false });
  const missing = await new RiskAccountingSourceInventory().inspect();
  expect(missing.localConsistencyVerified).toBe(false);
  expect(codes(missing)).toContain('SOURCE_FAMILY_UNAVAILABLE');
});

test.each(FAMILIES)('missing %s family cannot become an empty successful scan', (family) => {
  const snapshot = empty(); delete snapshot[family];
  const result = auditRiskAccountingSnapshot(snapshot);
  expect(result.localConsistencyVerified).toBe(false);
  expect(result.counts[family]).toBeNull();
  expect(result.issues).toContainEqual({ code: 'SOURCE_FAMILY_UNAVAILABLE', family });
});

test.each(['exhaustive', 'storageState', 'version', 'sourceId'])('invalid enumeration %s remains unverified', (field) => {
  const snapshot = empty(); delete snapshot.liveArchive[field];
  expect(codes(auditRiskAccountingSnapshot(snapshot))).toContain('SOURCE_ENUMERATION_UNATTESTED');
});

test('new history import CLOSED without intent is detected and never auto-backfilled', () => {
  const snapshot = empty(); const row = { _id: 'history-import', accountKey: 'fixture-account-A', mt5PositionId: '7001',
    positionDbId: 'local-position', status: 'CLOSED', closedAt: new Date('2026-09-24T00:01:00Z') };
  snapshot.liveLedgers.rows.push(row);
  const before = structuredClone(snapshot);
  expect(codes(auditRiskAccountingSnapshot(snapshot))).toContain('CLOSED_SOURCE_WITHOUT_VALID_INTENT');
  expect(snapshot).toEqual(before);
});

test.each(['accountKey', 'mt5PositionId', 'positionDbId'])('missing raw %s cannot be inferred from a display identity', (field) => {
  const snapshot = empty(); const row = { _id: 'legacy', accountKey: 'fixture-account-A', mt5PositionId: '7001',
    positionDbId: 'local-position', accountLogin: 'fake', accountServer: 'fixture', status: 'CLOSED' };
  delete row[field]; snapshot.liveLedgers.rows.push(row);
  const result = auditRiskAccountingSnapshot(snapshot);
  expect(codes(result)).toContain(field === 'positionDbId' ? 'SOURCE_LOCAL_OWNER_UNVERIFIED' : 'SOURCE_ACCOUNT_POSITION_UNVERIFIED');
  expect(row[field]).toBeUndefined();
});

test('both directions are checked: delivered receiver loss and orphan receiver batch', async () => {
  const { snapshot } = await fixture();
  const noReceiver = structuredClone(snapshot); noReceiver.journals.rows = [];
  expect(codes(auditRiskAccountingSnapshot(noReceiver))).toContain('DELIVERED_RECEIVER_MISSING');
  snapshot.liveLedgers.rows = [];
  expect(codes(auditRiskAccountingSnapshot(snapshot))).toContain('JOURNAL_BATCH_WITHOUT_RETAINED_SOURCE');
});

test('pending source versus receiver-committed ACK loss remain distinct without delivery side effects', async () => {
  const s = await fixture('live', false);
  expect(auditRiskAccountingSnapshot(s.snapshot).receipts).toMatchObject({ pendingDelivery: 1, pendingAcknowledgement: 0 });
  await s.journal.ingest(s.batch); s.snapshot.journals.rows = await s.journalStore.find({});
  const before = await s.sourceStore.find({});
  const result = await inspect(s.snapshot).inspect();
  expect(result.receipts).toMatchObject({ pendingDelivery: 0, pendingAcknowledgement: 1 });
  expect(codes(result)).toContain('SOURCE_ACKNOWLEDGEMENT_PENDING');
  expect(codes(result)).not.toContain('JOURNAL_BATCH_WITHOUT_RETAINED_SOURCE');
  expect(await s.sourceStore.find({})).toEqual(before);
});

test('hot/archive duplicate IDs and owners are not hidden by presentation deduplication', async () => {
  const { snapshot } = await fixture();
  snapshot.liveArchive.rows = structuredClone(snapshot.liveLedgers.rows);
  const result = auditRiskAccountingSnapshot(snapshot);
  expect(codes(result)).toEqual(expect.arrayContaining(['DUPLICATE_LEDGER_OWNER', 'BATCH_SOURCE_NOT_UNIQUE',
    'ACCOUNTING_SOURCE_IN_ARCHIVE_REQUIRES_REVIEW']));
  expect(result.counts.liveArchive).toBe(1); expect(result.counts.liveLedgers).toBe(1);
});

test('active owner without ledger and unresolved nonfinal ledger remain visible', () => {
  const snapshot = empty();
  snapshot.livePositions.rows.push({ _id: 'local-position', accountKey: 'fixture-account-A', mt5PositionId: '7001', status: 'OPEN' });
  expect(codes(auditRiskAccountingSnapshot(snapshot))).toContain('ACTIVE_POSITION_LEDGER_OWNER_UNVERIFIED');
  snapshot.livePositions.rows = [];
  snapshot.liveLedgers.rows.push({ _id: 'pending', accountKey: 'fixture-account-A', mt5PositionId: '7001',
    positionDbId: 'local-position', status: 'RECONCILIATION_PENDING' });
  expect(codes(auditRiskAccountingSnapshot(snapshot))).toEqual(expect.arrayContaining(['NONFINAL_LEDGER_UNRECONCILED',
    'NONFINAL_LEDGER_WITHOUT_ACTIVE_OWNER']));
});

test('every journal document is validated, including unknown-account and malformed rows', async () => {
  const { snapshot } = await fixture();
  snapshot.journals.rows.push({ _id: 'not-the-account-digest', accountKey: 'unknown', version: 'wrong' });
  expect(codes(auditRiskAccountingSnapshot(snapshot))).toContain('JOURNAL_DOCUMENT_INVALID');
});

test('row enumeration reordering is harmless but same-count content drift is not', async () => {
  const s = await fixture();
  const scanner = inspect(s.snapshot);
  const changed = structuredClone(s.snapshot.liveLedgers); changed.rows[0].status = 'OPEN';
  scanner.readers.liveLedgers.mockResolvedValueOnce(s.snapshot.liveLedgers).mockResolvedValueOnce(changed);
  expect(await scanner.inspect()).toMatchObject({ localConsistencyVerified: false, scanStable: false });
});

test('reader failure does not drop the family or report a stable complete scan', async () => {
  const scanner = inspect(empty()); scanner.readers.liveArchive.mockRejectedValueOnce(Error('fixture read failure'));
  const result = await scanner.inspect();
  expect(codes(result)).toContain('SOURCE_READ_FAILED'); expect(result.scanStable).toBe(false);
});

test.each([{ maxRows: 1 }, { maxBytes: 1 }])('bounded audit refuses oversized input instead of truncating it (%j)', async (limits) => {
  const { snapshot } = await fixture();
  expect(codes(auditRiskAccountingSnapshot(snapshot, limits))).toContain('INVENTORY_LIMIT_EXCEEDED');
});

test('runtime diagnostic uses raw unfiltered reads only and does not attest default store presence', async () => {
  const stores = Array.from({ length: 4 }, () => Datastore.create({ inMemoryOnly: true }));
  await stores[0].insert({ _id: 'unknown-account', status: 'CLOSED' });
  const spies = stores.map((store) => ({ read: jest.spyOn(store, 'find'),
    write: jest.spyOn(store, 'update'), insert: jest.spyOn(store, 'insert') }));
  const accountProvider = jest.fn(), policyProvider = jest.fn();
  const service = new RiskAccountingService({ tradesStore: stores[0], paperTradesStore: stores[1], claimsStore: stores[2],
    journalStore: stores[3], accountProvider, policyProvider });
  const result = await service.auditLocalSources();
  expect(codes(result)).toEqual(expect.arrayContaining(['SOURCE_ENUMERATION_UNATTESTED', 'SOURCE_FAMILY_UNAVAILABLE',
    'SOURCE_ACCOUNT_POSITION_UNVERIFIED']));
  expect(result.counts.liveLedgers).toBe(1);
  expect(result.counts.liveArchive).toBeNull();
  for (const spy of spies) {
    expect(spy.read).toHaveBeenCalledTimes(2); expect(spy.read).toHaveBeenCalledWith({});
    expect(spy.write).not.toHaveBeenCalled(); expect(spy.insert).not.toHaveBeenCalled();
  }
  expect(accountProvider).not.toHaveBeenCalled(); expect(policyProvider).not.toHaveBeenCalled();
});
