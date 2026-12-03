// Pure snapshot audits and real in-memory journal/outbox fixtures only.
// No runtime store, logger, account connection or filesystem reader is imported.
const Datastore = require('nedb-promises');
const { RiskAccountingSourceInventory, auditRiskAccountingSnapshot, FAMILIES, ENUMERATION_VERSION }
  = require('../src/services/riskAccountingSourceInventory');
const { RiskAccountingJournal, buildRiskAccountingBatch, policyContract } = require('../src/services/riskAccountingJournal');
const { RiskAccountingOutbox } = require('../src/services/riskAccountingOutbox');
const { validatePartialCloseReceipt } = require('../src/utils/partialCloseReceiptContract');
const { buildCloseOwnershipProof } = require('../src/utils/closeOwnershipContract');
const { buildTradeAccountFields } = require('../src/utils/tradeAccountIdentity');
const { input, policy, fixtureClock } = require('./helpers/riskAccountingFixtures');

function clone(value) {
  if (Object.prototype.toString.call(value) === '[object Date]') return new Date(value.getTime());
  if (Array.isArray(value)) return Array.from(value, clone);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, clone(item)]));
  return value;
}
const memory = () => Datastore.create({ inMemoryOnly: true });
const account = { login: 12345, server: 'Fixture-Demo', tradeMode: 0, isHedging: true, marginMode: 2, currency: 'USD' };
const accountKey = buildTradeAccountFields(account).accountKey;
const codes = (result) => result.issues.map((issue) => issue.code);
function snapshot(rows = {}) {
  return Object.fromEntries(FAMILIES.map((family) => [family, { version: ENUMERATION_VERSION,
    sourceId: `synthetic:${family}`, storageState: rows[family]?.length ? 'PRESENT' : 'EXPLICIT_EMPTY',
    exhaustive: true, rows: rows[family] || [] }]));
}
function setRows(s, family, rows) {
  s[family].rows = rows; s[family].storageState = rows.length ? 'PRESENT' : 'EXPLICIT_EMPTY';
}
function expectRejected(result, expectedCode) {
  expect(result.localConsistencyVerified).toBe(false);
  expect(result).toMatchObject({ sourceCoverageVerified: false, brokerUniverseVerified: false,
    cutoverVerified: false, entryAuthorized: false });
  if (expectedCode) expect(codes(result)).toContain(expectedCode);
}
const readersFor = (s) => Object.fromEntries(FAMILIES.map((family) => [family, jest.fn(async () => clone(s[family]))]));

async function closedFixture(scope = 'live', delivery = 'DELIVERED') {
  const x = input(1, -1, 1, accountKey); x.scope = scope; x.position._id = 'position-local';
  const sources = memory(); const journalStore = memory();
  const journal = new RiskAccountingJournal({ store: journalStore });
  const outbox = new RiskAccountingOutbox({ sourceStore: sources, journal, sourceKind: 'CLOSED_LEDGER' });
  const batch = buildRiskAccountingBatch(x);
  await sources.insert({ _id: 'ledger-local', positionDbId: 'position-local', accountKey, scope,
    mt5PositionId: '7001', status: 'OPEN' });
  await outbox.commit({ sourceId: 'ledger-local', expected: { status: 'OPEN' }, batch,
    patch: { status: 'CLOSED', profitLoss: -1, closedAt: new Date('2026-09-21T01:00:00Z') } });
  if (delivery === 'DELIVERED') await outbox.drain();
  else if (delivery === 'ACK_LOST') await journal.ingest(batch);
  return { snapshot: snapshot({ [scope === 'live' ? 'liveLedgers' : 'paperLedgers']: await sources.find({}),
    journals: await journalStore.find({}) }), batch, sources, journal, journalStore, outbox, x };
}

function unsentClaim(x) {
  const position = { ...x.position, lotSize: 0.5, status: 'OPEN' };
  return { _id: 'unsent-request', scope: 'live', accountKey, positionId: '7001', positionDbId: 'position-local',
    requestId: 'request-unsent', actionKey: 'trailing:0', requestedVolume: 0.1, state: 'NOT_SUBMITTED',
    frozenPosition: position, ownership: buildCloseOwnershipProof(position, account,
      [{ id: '7001', symbol: 'US30.test', type: 'BUY', volume: 0.5 }], account),
    beforeSummary: { queryReceipt: clone(x.dealSummary.queryReceipt), deals: [clone(x.dealSummary.deals[0])] },
    accountingContext: { version: 'risk_accounting_context_v1', accountKey, scope: 'live', currency: 'USD', policy: policyContract(policy) },
    orderId: null, receipt: null, verificationEvidence: null, appliedAt: null,
    lastObservedAt: null, observedStatus: null, brokerRetcode: null };
}

const partialProofFields = ['requestId', 'actionKey', 'requestedVolume', 'orderId', 'frozenPosition',
  'ownership', 'beforeSummary', 'verificationEvidence', 'receipt', 'accountingContext'];
const completed = (claim) => Object.fromEntries(partialProofFields.map((key) => [key, clone(claim[key])]));

async function partialFinalFixture({ scope = 'live', underfill = false } = {}) {
  const x = input(1, -1, 1, accountKey); x.scope = scope;
  const position = { ...x.position, _id: 'position-local', status: 'OPEN', lotSize: 0.5,
    brokerMagic: 202400, executionIntentToken: 'fixture-entry' };
  const entry = clone(x.dealSummary.deals[0]);
  const partialExit = { ...clone(x.dealSummary.deals[1]), volume: 0.2, profit: -0.4 };
  const finalExit = { ...partialExit, id: '9012', orderId: '8012', volume: 0.3, profit: -0.6,
    time: '2026-09-21T02:00:00.000Z' };
  const summary = (deals) => ({ queryReceipt: clone(x.dealSummary.queryReceipt), deals: clone(deals) });
  const inventory = { id: '7001', symbol: 'US30.test', type: 'BUY', volume: 0.5, magic: 202400, comment: 'fixture-entry' };
  const ownership = buildCloseOwnershipProof(position, account, [inventory], account);
  const requestedVolume = underfill ? 0.3 : 0.2;
  const orderFinality = { version: 'mt5_exact_close_order_finality_v1', orderId: partialExit.orderId, positionId: '7001',
    symbol: 'US30.test', accountKey, accountVerified: true, hedgingVerified: true, activeQueryComplete: true,
    historyQueryComplete: true, terminal: true, reasonCode: null, activeBefore: [], activeAfter: [], history: [{
      orderId: partialExit.orderId, positionId: '7001', symbol: 'US30.test', type: 'SELL',
      state: underfill ? 2 : 4, stateName: underfill ? 'CANCELED' : 'FILLED',
      volumeInitial: requestedVolume, volumeCurrent: underfill ? 0.1 : 0 }] };
  const beforeSummary = summary([entry]);
  const verificationEvidence = { afterSummary: summary([entry, partialExit]), orderFinality,
    brokerPositions: [{ ...inventory, volume: 0.3 }] };
  const receipt = validatePartialCloseReceipt({ position, ownership, beforeSummary,
    afterSummary: verificationEvidence.afterSummary, brokerPositions: verificationEvidence.brokerPositions,
    orderId: partialExit.orderId, requestedVolume, orderFinality });
  expect(receipt.passed).toBe(true);
  const claim = { _id: 'claim-local', version: 'durable_partial_close_intent_v1', requestId: 'request-1', actionKey: 'trailing:0',
    scope, accountKey, positionId: '7001', positionDbId: 'position-local', state: 'SUBMITTED', requestedVolume,
    orderId: partialExit.orderId, frozenPosition: position, ownership, beforeSummary,
    accountingContext: { version: 'risk_accounting_context_v1', accountKey, scope, currency: 'USD', policy: policyContract(policy) } };
  const claims = memory(); const ledgers = memory(); const journalStore = memory();
  const journal = new RiskAccountingJournal({ store: journalStore });
  const partialOutbox = new RiskAccountingOutbox({ sourceStore: claims, journal, sourceKind: 'PARTIAL_CLAIM' });
  const finalOutbox = new RiskAccountingOutbox({ sourceStore: ledgers, journal, sourceKind: 'CLOSED_LEDGER' });
  await claims.insert(claim);
  await partialOutbox.commit({ sourceId: claim._id, expected: { requestId: claim.requestId, state: 'SUBMITTED' },
    patch: { state: 'VERIFIED', receipt, verificationEvidence },
    batch: buildRiskAccountingBatch({ ...x, position, dealSummary: verificationEvidence.afterSummary }) });
  await partialOutbox.drain();
  const verified = await claims.findOne({ _id: claim._id });
  await claims.update({ _id: claim._id }, { $set: { state: 'APPLIED', completedReceipts: [completed(verified)] } });
  const applied = await claims.findOne({ _id: claim._id });
  expect(() => partialOutbox._verifyRetainedSource(applied)).not.toThrow();
  await ledgers.insert({ _id: 'ledger-local', accountKey, scope, mt5PositionId: '7001', positionDbId: 'position-local', status: 'OPEN' });
  await finalOutbox.commit({ sourceId: 'ledger-local', expected: { status: 'OPEN' },
    patch: { status: 'CLOSED', profitLoss: -1 },
    batch: buildRiskAccountingBatch({ ...x, position, dealSummary: summary([entry, partialExit, finalExit]) }) });
  await finalOutbox.drain();
  return snapshot({ [scope === 'live' ? 'liveLedgers' : 'paperLedgers']: await ledgers.find({}),
    partialClaims: await claims.find({}), journals: await journalStore.find({}) });
}

test.each(['live', 'paper'])('%s complete local source links are consistent without approving broker coverage', async (scope) => {
  const { snapshot: s } = await closedFixture(scope);
  const before = clone(s); const result = auditRiskAccountingSnapshot(s);
  expect(result).toMatchObject({ localConsistencyVerified: true, issues: [], sourceCoverageVerified: false,
    brokerUniverseVerified: false, cutoverVerified: false, entryAuthorized: false });
  expect(result.receipts.delivered).toBe(1);
  expect(s).toEqual(before);
});

test.each(['live', 'paper'])('%s retained partial followed by final close has two source-linked batches', async (scope) => {
  const s = await partialFinalFixture({ scope }); const result = auditRiskAccountingSnapshot(s);
  expect(result).toMatchObject({ localConsistencyVerified: true, issues: [], receipts: { delivered: 2 } });
  expect(result.entryAuthorized).toBe(false);
});

test.each(FAMILIES)('omitted %s is not an empty source family', (family) => {
  const s = snapshot(); delete s[family];
  const result = auditRiskAccountingSnapshot(s);
  expectRejected(result, 'SOURCE_FAMILY_UNAVAILABLE');
  expect(result.counts[family]).toBeNull();
});

test.each([
  ['wrong version', (e) => { e.version = 'old'; }],
  ['non-exhaustive', (e) => { e.exhaustive = false; }],
  ['missing exhaustive', (e) => { delete e.exhaustive; }],
  ['missing storage presence', (e) => { delete e.storageState; }],
  ['unknown storage', (e) => { e.storageState = 'MISSING'; }],
  ['blank source id', (e) => { e.sourceId = ' '; }],
  ['explicit empty with a row', (e) => { e.rows = [{ _id: 'unexpected' }]; }],
  ['non-array rows', (e) => { e.rows = {}; }],
])('malformed enumeration: %s fails closed', (_, mutate) => {
  const s = snapshot(); mutate(s.liveArchive);
  expectRejected(auditRiskAccountingSnapshot(s));
});

test.each([null, 42, [], { sourceId: 'unattested' }])('malformed envelope %p cannot certify a family', (value) => {
  const s = snapshot(); s.liveArchive = value;
  expectRejected(auditRiskAccountingSnapshot(s), 'SOURCE_FAMILY_UNAVAILABLE');
});

test('one physical source id cannot attest two distinct source families', () => {
  const s = snapshot(); s.liveArchive.sourceId = s.liveLedgers.sourceId;
  expectRejected(auditRiskAccountingSnapshot(s), 'SOURCE_ENUMERATION_ID_CONFLICT');
});

test.each([NaN, Infinity, undefined, new Date('invalid')])('unsupported snapshot value %p is not silently normalized', (value) => {
  const s = snapshot(); s.liveLedgers.extra = value;
  expectRejected(auditRiskAccountingSnapshot(s), 'INVENTORY_INPUT_INVALID');
});

test('sparse raw rows cannot disappear during copying', () => {
  const s = snapshot(); s.liveLedgers.rows = new Array(2); s.liveLedgers.storageState = 'PRESENT';
  expectRejected(auditRiskAccountingSnapshot(s), 'INVENTORY_INPUT_INVALID');
});

test.each([
  ['account', (r) => { delete r.accountKey; }, 'SOURCE_ACCOUNT_POSITION_UNVERIFIED'],
  ['native position', (r) => { delete r.mt5PositionId; }, 'SOURCE_ACCOUNT_POSITION_UNVERIFIED'],
  ['local owner', (r) => { delete r.positionDbId; }, 'SOURCE_LOCAL_OWNER_UNVERIFIED'],
  ['physical row id', (r) => { r._id = 7; }, 'SOURCE_ROW_ID_INVALID'],
  ['scope', (r) => { r.scope = 'paper'; }, 'SOURCE_SCOPE_CONFLICT'],
  ['account scope', (r) => { r.accountScope = 'paper'; }, 'SOURCE_SCOPE_CONFLICT'],
])('source %s identity cannot be inferred or borrowed from the journal', async (_, mutate, code) => {
  const { snapshot: s } = await closedFixture(); mutate(s.liveLedgers.rows[0]);
  expectRejected(auditRiskAccountingSnapshot(s), code);
});

test('same broker position on another account is not a duplicate owner', async () => {
  const { snapshot: s } = await closedFixture();
  s.liveLedgers.rows.push({ _id: 'foreign', accountKey: 'another-account', mt5PositionId: '7001', positionDbId: 'another-local', status: 'CLOSED' });
  const result = auditRiskAccountingSnapshot(s);
  expectRejected(result, 'CLOSED_SOURCE_WITHOUT_VALID_INTENT');
  expect(codes(result)).not.toContain('DUPLICATE_LEDGER_OWNER');
});

test.each(['same family', 'archive', 'paper'])('raw duplicate owner in %s is never hidden by deduplication', async (where) => {
  const { snapshot: s } = await closedFixture(); const duplicate = clone(s.liveLedgers.rows[0]);
  if (where === 'same family') s.liveLedgers.rows.push(duplicate);
  else setRows(s, where === 'archive' ? 'liveArchive' : 'paperLedgers', [duplicate]);
  const result = auditRiskAccountingSnapshot(s);
  expectRejected(result, 'DUPLICATE_LEDGER_OWNER');
  expect(codes(result)).toContain('BATCH_SOURCE_NOT_UNIQUE');
  if (where === 'same family') expect(codes(result)).toContain('DUPLICATE_PHYSICAL_ROW_ID');
});

test('active owners in both scopes cannot both own one native position', async () => {
  const { snapshot: s, x } = await closedFixture();
  setRows(s, 'livePositions', [{ ...x.position, status: 'OPEN' }]);
  setRows(s, 'paperPositions', [{ ...x.position, _id: 'paper-local', status: 'OPEN' }]);
  expectRejected(auditRiskAccountingSnapshot(s), 'DUPLICATE_ACTIVE_OWNER');
});

test('closed ledger with retained active owner remains unreconciled', async () => {
  const { snapshot: s, x } = await closedFixture(); setRows(s, 'livePositions', [{ ...x.position, status: 'CLOSED' }]);
  const result = auditRiskAccountingSnapshot(s);
  expectRejected(result, 'CLOSED_LEDGER_HAS_ACTIVE_POSITION');
  expect(codes(result)).toContain('ACTIVE_LIFECYCLE_REQUIRES_BROKER_RECONCILIATION');
});

test.each(['OPEN', 'RECONCILIATION_PENDING'])('%s without an active owner cannot disappear behind a CLOSED filter', (status) => {
  const s = snapshot({ liveLedgers: [{ _id: 'legacy', accountKey, mt5PositionId: '7001', positionDbId: 'position-local', status }] });
  const result = auditRiskAccountingSnapshot(s);
  expectRejected(result, 'NONFINAL_LEDGER_UNRECONCILED');
  expect(codes(result)).toContain('NONFINAL_LEDGER_WITHOUT_ACTIVE_OWNER');
});

test('journal evidence with its entire original source removed is orphaned', async () => {
  const { snapshot: s } = await closedFixture(); setRows(s, 'liveLedgers', []);
  expectRejected(auditRiskAccountingSnapshot(s), 'JOURNAL_BATCH_WITHOUT_RETAINED_SOURCE');
});

test.each(['wrong id', 'unknown extra row', 'deleted account', 'duplicate'])('all journal rows are audited: %s', async (change) => {
  const { snapshot: s } = await closedFixture();
  if (change === 'wrong id') s.journals.rows[0]._id = 'noncanonical';
  else if (change === 'unknown extra row') s.journals.rows.push({ _id: 'orphan-unknown', accountKey: 'unrequested-account' });
  else if (change === 'deleted account') delete s.journals.rows[0].accountKey;
  else s.journals.rows.push(clone(s.journals.rows[0]));
  expectRejected(auditRiskAccountingSnapshot(s), change === 'duplicate' ? 'DUPLICATE_ACCOUNT_JOURNAL' : 'JOURNAL_DOCUMENT_INVALID');
});

test.each(['PENDING', 'ACK_LOST'])('%s is reported without delivering or acknowledging anything', async (delivery) => {
  const { snapshot: s } = await closedFixture('live', delivery); const before = clone(s);
  const result = auditRiskAccountingSnapshot(s);
  expectRejected(result, delivery === 'PENDING' ? 'SOURCE_DELIVERY_PENDING' : 'SOURCE_ACKNOWLEDGEMENT_PENDING');
  expect(codes(result)).not.toContain('JOURNAL_BATCH_WITHOUT_RETAINED_SOURCE');
  expect(s).toEqual(before);
});

test('delivered receipt cannot survive missing receiver evidence', async () => {
  const { snapshot: s } = await closedFixture(); setRows(s, 'journals', []);
  expectRejected(auditRiskAccountingSnapshot(s), 'DELIVERED_RECEIVER_MISSING');
});

test('old delivered partial does not settle the current SUBMITTED request', async () => {
  const s = await partialFinalFixture(); const claim = s.partialClaims.rows[0];
  claim.requestId = 'request-2'; claim.actionKey = 'trailing:1'; claim.state = 'SUBMITTED';
  claim.receipt = null; claim.verificationEvidence = null; claim.orderId = '8012';
  const result = auditRiskAccountingSnapshot(s);
  expectRejected(result, 'PARTIAL_REQUEST_UNSETTLED');
  expect(result.receipts.delivered).toBe(2);
});

test.each(['new receipt', 'duplicate receipt', 'missing array', 'missing current'])('completed receipts remain bijective with request intents: %s', async (change) => {
  const s = await partialFinalFixture(); const claim = s.partialClaims.rows[0];
  if (change === 'new receipt') claim.completedReceipts.push({ ...clone(claim.completedReceipts[0]), requestId: 'request-without-batch' });
  else if (change === 'duplicate receipt') claim.completedReceipts.push(clone(claim.completedReceipts[0]));
  else if (change === 'missing array') claim.completedReceipts = null;
  else claim.completedReceipts = [];
  const result = auditRiskAccountingSnapshot(s);
  expectRejected(result, ['new receipt', 'duplicate receipt'].includes(change) ? 'COMPLETED_PROOF_WITHOUT_UNIQUE_INTENT'
    : change === 'missing array' ? 'COMPLETED_PROOFS_INVALID' : 'APPLIED_CLAIM_COMPLETION_MISSING');
});

test.each(['live', 'paper'])('%s underfilled receipt cannot be relabeled APPLIED even after final settlement', async (scope) => {
  const s = await partialFinalFixture({ scope, underfill: true });
  expect(s.partialClaims.rows[0].receipt).toMatchObject({ passed: true, requestedSatisfied: false });
  expectRejected(auditRiskAccountingSnapshot(s));
});

test('NOT_SUBMITTED may retain valid pre-send ownership, before evidence and accounting context', async () => {
  const { snapshot: s, x } = await closedFixture();
  setRows(s, 'partialClaims', [unsentClaim(x)]);
  expect(auditRiskAccountingSnapshot(s)).toMatchObject({ localConsistencyVerified: true, issues: [] });
});

test.each([
  ['verificationEvidence', { afterSummary: { deals: [] } }],
  ['orderId', '8011'],
  ['receipt', { passed: true }],
  ['appliedAt', new Date('2026-09-21T01:00:00Z')],
  ['lastObservedAt', new Date('2026-09-21T01:00:00Z')],
  ['observedStatus', 'CONFIRMED_REMAINDER'],
  ['brokerRetcode', 10009],
])('NOT_SUBMITTED cannot conceal retained post-send %s', async (field, value) => {
  const { snapshot: s, x } = await closedFixture();
  const claim = unsentClaim(x); claim[field] = value;
  setRows(s, 'partialClaims', [claim]);
  expectRejected(auditRiskAccountingSnapshot(s));
});

test('claim owner lineage cannot transfer to a replacement local id', async () => {
  const s = await partialFinalFixture(); s.liveLedgers.rows[0].positionDbId = 'different-local';
  expectRejected(auditRiskAccountingSnapshot(s), 'PARTIAL_LOCAL_OWNER_LINEAGE_UNVERIFIED');
});

test.each(['sourceId', 'storageState', 'exhaustive', 'rows'])('second-pass %s drift invalidates scan stability', async (field) => {
  const s = snapshot(); const readers = readersFor(s); let calls = 0;
  readers.liveArchive = jest.fn(async () => {
    const enumeration = clone(s.liveArchive); calls += 1;
    if (calls === 2) {
      if (field === 'sourceId') enumeration.sourceId = 'different-archive-root';
      else if (field === 'storageState') enumeration.storageState = 'PRESENT';
      else if (field === 'exhaustive') enumeration.exhaustive = false;
      else { enumeration.rows = [{ _id: 'new-raw-row' }]; enumeration.storageState = 'PRESENT'; }
    }
    return enumeration;
  });
  const result = await new RiskAccountingSourceInventory({ readers }).inspect();
  expectRejected(result, 'INVENTORY_SCAN_UNSTABLE'); expect(result.scanStable).toBe(false);
});

test('native Date changing to string is detected between observations', async () => {
  const { snapshot: s } = await closedFixture(); const readers = readersFor(s); let calls = 0;
  readers.liveLedgers = jest.fn(async () => {
    const enumeration = clone(s.liveLedgers); calls += 1;
    if (calls === 2) enumeration.rows[0].closedAt = enumeration.rows[0].closedAt.toISOString();
    return enumeration;
  });
  expectRejected(await new RiskAccountingSourceInventory({ readers }).inspect(), 'INVENTORY_SCAN_UNSTABLE');
});

test('row order alone does not manufacture scan instability or hide duplicate multiplicity', async () => {
  const s = snapshot({ liveArchive: [{ _id: 'first' }, { _id: 'second' }, { _id: 'first' }] });
  const readers = readersFor(s); let calls = 0;
  readers.liveArchive = jest.fn(async () => { const e = clone(s.liveArchive); if (++calls === 2) e.rows.reverse(); return e; });
  const result = await new RiskAccountingSourceInventory({ readers }).inspect();
  expect(result.scanStable).toBe(true);
  expectRejected(result, 'DUPLICATE_PHYSICAL_ROW_ID'); expect(result.counts.liveArchive).toBe(3);
});

test('missing archive reader is never substituted with an empty archive', async () => {
  const readers = readersFor(snapshot()); delete readers.liveArchive;
  expectRejected(await new RiskAccountingSourceInventory({ readers }).inspect(), 'SOURCE_READER_UNAVAILABLE');
});

test('reader failures stay visible and do not leak their arbitrary message', async () => {
  const readers = readersFor(snapshot());
  readers.journals = jest.fn(async () => { throw Error('synthetic-private-reader-message'); });
  const result = await new RiskAccountingSourceInventory({ readers }).inspect();
  expectRejected(result, 'SOURCE_READ_FAILED'); expect(JSON.stringify(result)).not.toContain('synthetic-private-reader-message');
});

test('even two equal empty enumerations do not attest an atomic snapshot or broker universe', async () => {
  const readers = readersFor(snapshot()); const result = await new RiskAccountingSourceInventory({ readers }).inspect();
  expect(result).toMatchObject({ scanStable: true, localConsistencyVerified: true, atomicSnapshotVerified: false,
    sourceCoverageVerified: false, brokerUniverseVerified: false, cutoverVerified: false, entryAuthorized: false });
  for (const reader of Object.values(readers)) {
    expect(reader).toHaveBeenCalledTimes(2); expect(reader.mock.calls.every((args) => args.length === 0)).toBe(true);
  }
});

test.each([{ maxRows: 1 }, { maxBytes: 1 }])('bounded audit refuses excess input: %p', async (limits) => {
  const { snapshot: s } = await closedFixture();
  expectRejected(auditRiskAccountingSnapshot(s, limits), 'INVENTORY_LIMIT_EXCEEDED');
});
