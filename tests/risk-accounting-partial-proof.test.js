// Only dependency-injected in-memory stores and synthetic, independently
// revalidated broker receipts. No runtime database or broker module import.
const Datastore = require('nedb-promises');
const crypto = require('crypto');
const { RiskAccountingJournal, buildRiskAccountingBatch, policyContract } = require('../src/services/riskAccountingJournal');
const { RiskAccountingOutbox } = require('../src/services/riskAccountingOutbox');
const { RiskAccountingService } = require('../src/services/riskAccountingService');
const { PositionCloseCoordinator } = require('../src/services/positionCloseCoordinator');
const { validatePartialCloseReceipt } = require('../src/utils/partialCloseReceiptContract');
const { buildCloseOwnershipProof } = require('../src/utils/closeOwnershipContract');
const { buildTradeAccountFields } = require('../src/utils/tradeAccountIdentity');
const { policy, fixtureClock } = require('./helpers/riskAccountingFixtures');

const clone = (value) => JSON.parse(JSON.stringify(value));
const account = { login: 12345, server: 'Fixture-Demo', tradeMode: 0, isHedging: true, marginMode: 2, currency: 'USD' };
const accountKey = buildTradeAccountFields(account).accountKey;
const entry = { id: '9001', orderId: '8001', positionId: '7001', symbol: 'US30.test', entryName: 'IN',
  typeName: 'BUY', volume: 0.5, price: 100, profit: 0, commission: -0.2, swap: 0, fee: 0,
  time: '2026-09-21T00:00:00.000Z' };
const firstExit = { ...entry, id: '9002', orderId: '8002', entryName: 'OUT', typeName: 'SELL', volume: 0.2,
  price: 102, profit: 0.4, commission: -0.1, time: '2026-09-21T00:01:00.000Z' };
const secondExit = { ...firstExit, id: '9003', orderId: '8003', volume: 0.1, profit: 0.2, commission: -0.05,
  time: '2026-09-21T00:02:00.000Z' };
const summary = (deals) => ({ deals: clone(deals), queryReceipt: {
  version: 'mt5_position_deals_account_bound_v1', positionId: '7001', accountKey, accountVerified: true, hedgingVerified: true,
} });
const proofFields = ['requestId', 'actionKey', 'requestedVolume', 'orderId', 'frozenPosition',
  'ownership', 'beforeSummary', 'verificationEvidence', 'receipt', 'accountingContext'];
const completed = (source) => Object.fromEntries(proofFields.map((key) => [key, clone(source[key])]));

function fixture(index = 0, scope = 'live') {
  const beforeVolume = index ? 0.3 : 0.5;
  const exit = index ? secondExit : firstExit;
  const requestedVolume = exit.volume;
  const frozenPosition = { _id: 'position-local', status: 'OPEN', accountKey, mt5PositionId: '7001', symbol: 'US30', brokerSymbol: 'US30.test',
    type: 'BUY', lotSize: beforeVolume, actualFilledVolume: 0.5, fillVolumeSource: 'EXACT_POSITION_ENTRY_DEALS',
    mt5EntryDealId: '9001', mt5OrderId: '8001', brokerMagic: 202400, executionIntentToken: 'fixture-entry',
    strategy: 'FIXTURE', setupTimeframe: '5m', plannedRiskAmount: 5 };
  const beforeInventory = { id: '7001', symbol: 'US30.test', type: 'BUY', volume: beforeVolume, magic: 202400, comment: 'fixture-entry' };
  const ownership = buildCloseOwnershipProof(frozenPosition, account, [beforeInventory], account);
  const beforeSummary = summary(index ? [entry, firstExit] : [entry]);
  const verificationEvidence = { afterSummary: summary(index ? [entry, firstExit, secondExit] : [entry, firstExit]),
    brokerPositions: [{ ...beforeInventory, volume: index ? 0.2 : 0.3 }],
    orderFinality: { version: 'mt5_exact_close_order_finality_v1', orderId: exit.orderId, positionId: '7001', symbol: 'US30.test',
      accountKey, accountVerified: true, hedgingVerified: true, activeQueryComplete: true, historyQueryComplete: true,
      terminal: true, reasonCode: null, activeBefore: [], activeAfter: [], history: [{ orderId: exit.orderId, positionId: '7001',
        symbol: 'US30.test', type: 'SELL', state: 4, stateName: 'FILLED', volumeInitial: requestedVolume, volumeCurrent: 0 }] } };
  const receipt = validatePartialCloseReceipt({ position: frozenPosition, ownership, beforeSummary,
    afterSummary: verificationEvidence.afterSummary, brokerPositions: verificationEvidence.brokerPositions,
    orderId: exit.orderId, requestedVolume, orderFinality: verificationEvidence.orderFinality });
  if (!receipt.passed) throw new Error(`Invalid synthetic partial fixture: ${receipt.reasonCode}`);
  const accountingContext = { version: 'risk_accounting_context_v1', scope, accountKey, currency: 'USD', policy: policyContract(policy) };
  const source = { _id: 'claim-source', scope, accountKey, positionId: '7001', positionDbId: frozenPosition._id,
    state: 'SUBMITTED', requestId: `request-${index + 1}`, actionKey: `trailing:${index}`, requestedVolume,
    orderId: exit.orderId, frozenPosition, ownership, beforeSummary, accountingContext };
  const batch = buildRiskAccountingBatch({ scope, currency: accountingContext.currency, policy: accountingContext.policy,
    position: frozenPosition, dealSummary: verificationEvidence.afterSummary, resolveDealClock: fixtureClock });
  const patch = { state: 'VERIFIED', receipt, verificationEvidence };
  return { source, batch, patch };
}

async function setup(scope = 'live') {
  const sourceStore = Datastore.create({ inMemoryOnly: true });
  const journalStore = Datastore.create({ inMemoryOnly: true });
  const journal = new RiskAccountingJournal({ store: journalStore });
  const outbox = new RiskAccountingOutbox({ sourceStore, journal, sourceKind: 'PARTIAL_CLAIM' });
  const first = fixture(0, scope);
  await sourceStore.insert(first.source);
  return { sourceStore, journalStore, journal, outbox, first,
    read: () => sourceStore.findOne({ _id: 'claim-source' }),
    restart: () => new RiskAccountingOutbox({ sourceStore,
      journal: new RiskAccountingJournal({ store: journalStore }), sourceKind: 'PARTIAL_CLAIM' }) };
}
const commit = (s, data = s.first) => s.outbox.commit({ sourceId: 'claim-source',
  expected: { requestId: data.source.requestId, state: 'SUBMITTED' }, patch: data.patch, batch: data.batch });
async function reuse(s, next = fixture(1, s.first.source.scope)) {
  const current = await s.read();
  const { _id, ...fields } = next.source;
  await s.sourceStore.update({ _id: 'claim-source', requestId: current.requestId }, {
    $set: fields, $addToSet: { completedReceipts: completed(current) },
  });
  return next;
}
afterEach(() => jest.restoreAllMocks());

test.each(['live', 'paper'])('%s valid partial proof is frozen with its batch and survives offline replay', async (scope) => {
  const s = await setup(scope);
  expect(await commit(s)).toEqual({ committed: true, duplicate: false });
  const current = await s.read();
  expect(current.state).toBe('VERIFIED');
  expect(current.riskAccountingOutbox.items[0].partialProof).toEqual(completed(current));
  expect(await s.restart().drain()).toMatchObject({ delivered: 1, entryAuthorized: false });
  expect(await s.restart().drain()).toMatchObject({ delivered: 0 });
  const projection = await s.journal.project({ accountKey, scope, currency: 'USD', utcDay: '2026-09-21' });
  expect(projection.cashNetUtcDay).toBeCloseTo(0.1);
  expect(projection.finalizedLifecycleLossUtcDay).toBe(0);
});

const invalidProofCases = [
  ['missing receipt', (d) => { delete d.patch.receipt; }],
  ['missing before summary', (d) => { delete d.source.beforeSummary; }],
  ['missing ownership', (d) => { delete d.source.ownership; }],
  ['missing frozen position', (d) => { delete d.source.frozenPosition; }],
  ['missing after evidence', (d) => { delete d.patch.verificationEvidence; }],
  ['missing context', (d) => { delete d.source.accountingContext; }],
  ['before cash changed', (d) => { d.source.beforeSummary.deals[0].commission = -0.9; }],
  ['after cash changed', (d) => { d.patch.verificationEvidence.afterSummary.deals[1].profit = 10; }],
  ['after account unverified', (d) => { d.patch.verificationEvidence.afterSummary.queryReceipt.accountVerified = false; }],
  ['wrong remaining inventory', (d) => { d.patch.verificationEvidence.brokerPositions[0].volume = 0.4; }],
  ['wrong close order', (d) => { d.patch.verificationEvidence.orderFinality.orderId = '8888'; }],
  ['active order', (d) => { d.patch.verificationEvidence.orderFinality.activeAfter = [{ orderId: '8002' }]; }],
  ['forged receipt', (d) => { d.patch.receipt.receiptSha256 = '0'.repeat(64); }],
  ['different request volume', (d) => { d.source.requestedVolume = 0.1; }],
  ['wrong scope', (d) => { d.source.scope = 'paper'; }],
  ['wrong action', (d) => { d.source.actionKey = 'unknown:action'; }],
  ['wrong frozen account', (d) => { d.source.frozenPosition.accountKey = 'other'; }],
  ['wrong local owner', (d) => { d.source.positionDbId = 'other'; }],
  ['wrong context account', (d) => { d.source.accountingContext.accountKey = 'other'; }],
  ['wrong context scope', (d) => { d.source.accountingContext.scope = 'paper'; }],
  ['invalid currency', (d) => { d.source.accountingContext.currency = 'usd'; }],
  ['valid different currency', (d) => { d.source.accountingContext.currency = 'EUR'; }],
  ['different valid policy', (d) => { d.source.accountingContext.policy.consecutiveLossesToStop = 3; }],
  ['invalid policy', (d) => { d.source.accountingContext.policy.consecutiveLossesToStop = 0; }],
];
test.each(invalidProofCases)('partial commit rejects %s without changing source or journal', async (_, mutate) => {
  const s = await setup();
  const data = clone(s.first); mutate(data);
  await s.sourceStore.update({ _id: 'claim-source' }, data.source);
  const before = await s.read();
  await expect(commit(s, data)).rejects.toThrow();
  expect(await s.read()).toEqual(before);
  expect(await s.journalStore.count({})).toBe(0);
});

test('a valid differently priced receipt cannot authorize the original batch', async () => {
  const s = await setup();
  const data = clone(s.first);
  data.patch.verificationEvidence.afterSummary.deals[1].profit = 8;
  data.patch.receipt = validatePartialCloseReceipt({ position: data.source.frozenPosition, ownership: data.source.ownership,
    beforeSummary: data.source.beforeSummary, afterSummary: data.patch.verificationEvidence.afterSummary,
    brokerPositions: data.patch.verificationEvidence.brokerPositions, orderId: data.source.orderId,
    requestedVolume: data.source.requestedVolume, orderFinality: data.patch.verificationEvidence.orderFinality });
  expect(data.patch.receipt.passed).toBe(true);
  await expect(commit(s, data)).rejects.toMatchObject({ code: 'RISK_OUTBOX_PARTIAL_BATCH_MISMATCH' });
  expect((await s.read()).riskAccountingOutbox).toBeUndefined();
});

test.each(['requestId', 'actionKey'])('commit patch cannot replace the frozen %s', async (key) => {
  const s = await setup();
  const data = clone(s.first);
  data.patch[key] = key === 'requestId' ? 'forged-request' : 'trailing:99';
  await expect(commit(s, data)).rejects.toThrow();
  expect(await s.read()).toEqual(s.first.source);
});

test('a policy-consistent forged batch cannot replace the pre-send accounting context', async () => {
  const s = await setup();
  const data = clone(s.first);
  data.patch.accountingContext = clone(data.source.accountingContext);
  data.patch.accountingContext.policy.consecutiveLossesToStop = 3;
  data.batch = buildRiskAccountingBatch({ scope: 'live', currency: 'USD', policy: data.patch.accountingContext.policy,
    position: data.source.frozenPosition, dealSummary: data.patch.verificationEvidence.afterSummary, resolveDealClock: fixtureClock });
  await expect(commit(s, data)).rejects.toThrow();
  expect(await s.read()).toEqual(s.first.source);
});

test('old request duplicate cannot confirm a reused current request', async () => {
  const s = await setup(); await commit(s);
  await reuse(s);
  const before = await s.read();
  await expect(commit(s)).rejects.toMatchObject({ code: 'RISK_OUTBOX_SOURCE_CHANGED' });
  expect(await s.read()).toEqual(before);
  expect(before).toMatchObject({ state: 'SUBMITTED', requestId: 'request-2' });
});

test('new request cannot appropriate a previous request batch', async () => {
  const s = await setup(); await commit(s);
  const next = await reuse(s);
  next.batch = s.first.batch;
  await expect(commit(s, next)).rejects.toMatchObject({ code: 'RISK_OUTBOX_SOURCE_CHANGED' });
  expect(await s.read()).toMatchObject({ state: 'SUBMITTED', requestId: 'request-2' });
});

test.each(['APPLIED', 'PARTIAL_REVIEW', 'PREPARING'])('prior proof is retained and independently replayable with current state %s', async (state) => {
  const s = await setup(); await commit(s);
  await reuse(s);
  await s.sourceStore.update({ _id: 'claim-source' }, { $set: { state } });
  expect(await s.restart().drain()).toMatchObject({ delivered: 1 });
  const current = await s.read();
  expect(current.state).toBe(state);
  expect(current.completedReceipts[0].requestId).toBe('request-1');
  expect(current.riskAccountingOutbox.items[0]).toMatchObject({ state: 'DELIVERED', partialProof: { requestId: 'request-1' } });
});

test.each(['deleted', 'wrong request', 'receipt changed', 'evidence changed', 'context changed'])('reused claim rejects old proof %s before journal ingest', async (mode) => {
  const s = await setup(); await commit(s); await reuse(s);
  const current = await s.read();
  if (mode === 'deleted') current.completedReceipts = [];
  else if (mode === 'wrong request') current.completedReceipts[0].requestId = 'unrelated';
  else if (mode === 'receipt changed') current.completedReceipts[0].receipt.realizedCashDelta = 88;
  else if (mode === 'evidence changed') current.completedReceipts[0].verificationEvidence.afterSummary.deals[1].profit = 88;
  else current.completedReceipts[0].accountingContext.currency = 'EUR';
  await s.sourceStore.update({ _id: 'claim-source' }, current);
  await expect(s.restart().drain()).rejects.toMatchObject({ code: 'RISK_OUTBOX_PARTIAL_SOURCE_CHANGED' });
  expect(await s.journalStore.count({})).toBe(0);
  expect((await s.read()).riskAccountingOutbox.items[0].state).toBe('PENDING');
});

test('outbox item proof tampering is rejected even while current proof is intact', async () => {
  const s = await setup(); await commit(s);
  const current = await s.read();
  current.riskAccountingOutbox.items[0].partialProof.receipt.receiptSha256 = '0'.repeat(64);
  await s.sourceStore.update({ _id: 'claim-source' }, current);
  await expect(s.restart().drain()).rejects.toMatchObject({ code: 'RISK_OUTBOX_PARTIAL_PROOF_INVALID' });
  expect(await s.journalStore.count({})).toBe(0);
});

test('duplicate cash batch retains its original receipt when a later query adds finality metadata', async () => {
  const s = await setup(); await commit(s);
  const before = await s.read();
  const later = clone(s.first);
  later.patch.verificationEvidence.orderFinality.queriedAt = '2026-09-21T00:03:00.000Z';
  later.patch.receipt = validatePartialCloseReceipt({ position: later.source.frozenPosition, ownership: later.source.ownership,
    beforeSummary: later.source.beforeSummary, afterSummary: later.patch.verificationEvidence.afterSummary,
    brokerPositions: later.patch.verificationEvidence.brokerPositions, orderId: later.source.orderId,
    requestedVolume: later.source.requestedVolume, orderFinality: later.patch.verificationEvidence.orderFinality });
  expect(later.patch.receipt.passed).toBe(true);
  expect(later.patch.receipt.receiptSha256).not.toBe(s.first.patch.receipt.receiptSha256);
  expect(await s.outbox.commit({ sourceId: 'claim-source', expected: { requestId: 'request-1', state: 'VERIFIED' },
    patch: later.patch, batch: later.batch })).toEqual({ committed: false, duplicate: true });
  expect(await s.read()).toEqual(before);
  expect(await s.restart().drain()).toMatchObject({ delivered: 1 });
});

test('coordinator recovery applies the frozen receipt when fresh finality metadata changes its hash', async () => {
  const s = await setup();
  // The production coordinator freezes identity fields, not transient status.
  const coordinatorIdentity = ['_id', 'accountKey', 'mt5PositionId', 'brokerSymbol', 'resolvedBrokerSymbol', 'symbol', 'type',
    'lotSize', 'brokerMagic', 'executionIntentToken', 'mt5Comment', 'actualFilledVolume', 'fillVolumeSource',
    'fillVolumeReceipt', 'mt5OrderId', 'mt5EntryDealId', 'openedAt', 'strategy', 'setupTimeframe', 'timeframe', 'plannedRiskAmount'];
  const frozenPosition = Object.fromEntries(coordinatorIdentity.filter((key) => s.first.source.frozenPosition[key] !== undefined)
    .map((key) => [key, s.first.source.frozenPosition[key]]));
  await s.sourceStore.update({ _id: 'claim-source' }, {
    $set: { frozenPosition, version: 'durable_partial_close_intent_v1', trigger: { source: 'trailing', index: 0 } } });
  await commit(s);
  const frozenReceipt = clone((await s.read()).receipt);
  const positionsStore = Datastore.create({ inMemoryOnly: true });
  const otherPositionsStore = Datastore.create({ inMemoryOnly: true });
  await positionsStore.insert({ ...s.first.source.frozenPosition, status: 'RECONCILIATION_PENDING',
    closeSubmissionState: 'SUBMITTED', closeSubmissionActionId: 'request-1',
    partialCloseIntent: { claimKey: 'claim-source', requestId: 'request-1', state: 'SUBMITTED' } });
  const freshFinality = { ...clone(s.first.patch.verificationEvidence.orderFinality), queriedAt: '2026-09-21T00:03:00.000Z' };
  const broker = { getAccountInfo: jest.fn(async () => ({ ...account })),
    getOrderFinality: jest.fn(async () => clone(freshFinality)),
    getPositionDealSummary: jest.fn(async () => clone(s.first.patch.verificationEvidence.afterSummary)),
    getPositions: jest.fn(async () => clone(s.first.patch.verificationEvidence.brokerPositions)),
    partialClosePosition: jest.fn() };
  const accounting = new RiskAccountingService({ tradesStore: Datastore.create({ inMemoryOnly: true }),
    paperTradesStore: Datastore.create({ inMemoryOnly: true }), claimsStore: s.sourceStore, journalStore: s.journalStore,
    accountProvider: async () => ({ ...account }), policyProvider: async () => ({ ...policy }), resolveDealClock: fixtureClock });
  const coordinator = new PositionCloseCoordinator({ scope: 'live', positionsStore,
    allPositionStores: [positionsStore, otherPositionsStore], claimsStore: s.sourceStore, broker, accounting });
  expect(await coordinator.reconcilePosition('position-local')).toMatchObject({ success: true, applied: true, receipt: frozenReceipt });
  expect(broker.partialClosePosition).not.toHaveBeenCalled();
  expect(await positionsStore.findOne({ _id: 'position-local' })).toMatchObject({ lotSize: 0.3, lastPartialCloseReceipt: frozenReceipt });
  const current = await s.read();
  expect(current.completedReceipts).toHaveLength(1);
  expect(current.completedReceipts[0].receipt).toEqual(frozenReceipt);
  expect(() => s.outbox._verifyRetainedSource(current)).not.toThrow();
  expect(await accounting.drain()).toMatchObject({ delivered: 0 });
  expect((await s.journal.project({ accountKey, scope: 'live', currency: 'USD', utcDay: '2026-09-21' })).cashNetUtcDay).toBeCloseTo(0.1);
});

test.each(['local id', 'scope'])('a reusable claim cannot move to another %s or lose its original evidence', async (change) => {
  const s = await setup(); await commit(s);
  const claimKey = 'position-close:' + crypto.createHash('sha256').update(JSON.stringify([accountKey, '7001'])).digest('hex');
  const original = await s.read();
  const retained = { ...original, _id: claimKey, state: 'APPLIED', completedReceipts: [completed(original)],
    version: 'durable_partial_close_intent_v1', trigger: { source: 'trailing', index: 0 } };
  await s.sourceStore.remove({ _id: 'claim-source' });
  await s.sourceStore.insert(retained);
  expect(() => s.outbox._verifyRetainedSource(retained)).not.toThrow();
  const before = await s.sourceStore.findOne({ _id: claimKey });
  const scope = change === 'scope' ? 'paper' : 'live';
  const positions = [Datastore.create({ inMemoryOnly: true }), Datastore.create({ inMemoryOnly: true })];
  const positionsStore = positions[scope === 'paper' ? 1 : 0];
  const currentPosition = { ...s.first.source.frozenPosition, _id: change === 'local id' ? 'replacement-local' : 'position-local',
    status: 'OPEN', lotSize: 0.3 };
  // The former active owner no longer exists; exactly one replacement remains.
  await positionsStore.insert(currentPosition);
  const broker = { getAccountInfo: jest.fn(async () => ({ ...account })), ensurePaperTradingAccount: jest.fn(),
    preparePositionClose: jest.fn(), partialClosePosition: jest.fn(), getPositionDealSummary: jest.fn() };
  const accounting = new RiskAccountingService({ tradesStore: Datastore.create({ inMemoryOnly: true }),
    paperTradesStore: Datastore.create({ inMemoryOnly: true }), claimsStore: s.sourceStore, journalStore: s.journalStore,
    accountProvider: async () => ({ ...account }), policyProvider: async () => ({ ...policy }), resolveDealClock: fixtureClock });
  jest.spyOn(accounting, 'captureContext');
  const coordinator = new PositionCloseCoordinator({ scope, positionsStore, allPositionStores: positions,
    claimsStore: s.sourceStore, broker, accounting });
  const result = await coordinator.requestPartial(currentPosition._id, 0.1, { source: 'trailing', index: 1 });
  expect(result).toMatchObject({ success: false, reconciliationPending: true, code: 'PARTIAL_COORDINATOR_OWNER_CONFLICT' });
  expect(await s.sourceStore.findOne({ _id: claimKey })).toEqual(before);
  expect(await positionsStore.findOne({ _id: currentPosition._id })).toEqual(currentPosition);
  expect(accounting.captureContext).not.toHaveBeenCalled();
  expect(broker.preparePositionClose).not.toHaveBeenCalled();
  expect(broker.partialClosePosition).not.toHaveBeenCalled();
  expect(await s.journalStore.count({})).toBe(0);
});

test('a different cash batch cannot overwrite the already frozen proof of the same request', async () => {
  const s = await setup(); await commit(s);
  const before = await s.read();
  const changed = clone(s.first);
  changed.patch.verificationEvidence.afterSummary.deals[1].profit = 8;
  changed.patch.receipt = validatePartialCloseReceipt({ position: changed.source.frozenPosition, ownership: changed.source.ownership,
    beforeSummary: changed.source.beforeSummary, afterSummary: changed.patch.verificationEvidence.afterSummary,
    brokerPositions: changed.patch.verificationEvidence.brokerPositions, orderId: changed.source.orderId,
    requestedVolume: changed.source.requestedVolume, orderFinality: changed.patch.verificationEvidence.orderFinality });
  expect(changed.patch.receipt.passed).toBe(true);
  changed.batch = buildRiskAccountingBatch({ scope: 'live', currency: 'USD', policy: changed.source.accountingContext.policy,
    position: changed.source.frozenPosition, dealSummary: changed.patch.verificationEvidence.afterSummary, resolveDealClock: fixtureClock });
  expect(changed.batch.batchId).not.toBe(s.first.batch.batchId);
  await expect(s.outbox.commit({ sourceId: 'claim-source', expected: { requestId: 'request-1', state: 'VERIFIED' },
    patch: changed.patch, batch: changed.batch })).rejects.toThrow();
  expect(await s.read()).toEqual(before);
  expect(await s.journalStore.count({})).toBe(0);
  expect(await s.restart().drain()).toMatchObject({ delivered: 1 });
});

test.each([
  ['scope', 'paper'],
  ['positionDbId', 'other-local-owner'],
  ['accountingContext.currency', 'EUR'],
  ['frozenPosition.strategy', 'OTHER_STRATEGY'],
  ['beforeSummary.deals.0.commission', -0.9],
  ['requestedVolume', 0.1],
])('commit CAS detects concurrent frozen %s drift before attaching an intent', async (key, value) => {
  const s = await setup();
  const update = s.sourceStore.update.bind(s.sourceStore);
  let injected = false;
  jest.spyOn(s.sourceStore, 'update').mockImplementation(async (query, patch, options) => {
    if (!injected && patch.$set?.riskAccountingOutbox) {
      injected = true;
      await update({ _id: 'claim-source' }, { $set: { [key]: value } });
    }
    return update(query, patch, options);
  });
  await expect(commit(s)).rejects.toThrow();
  expect(injected).toBe(true);
  expect((await s.read()).riskAccountingOutbox).toBeUndefined();
  expect((await s.read()).state).toBe('SUBMITTED');
  expect(await s.journalStore.count({})).toBe(0);
});

test('ACK and claim reuse preserve both request proofs and both once-only cash batches', async () => {
  const s = await setup(); await commit(s);
  const ingest = s.journal.ingest.bind(s.journal);
  jest.spyOn(s.journal, 'ingest').mockImplementationOnce(async (batch) => {
    const receipt = await ingest(batch);
    const next = await reuse(s);
    await commit(s, next);
    return receipt;
  });
  expect(await s.outbox.drain()).toMatchObject({ delivered: 1 });
  let current = await s.read();
  expect(current).toMatchObject({ requestId: 'request-2', state: 'VERIFIED' });
  expect(current.riskAccountingOutbox.items.map((item) => item.state)).toEqual(['DELIVERED', 'PENDING']);
  expect(current.completedReceipts).toHaveLength(1);
  expect(await s.restart().drain()).toMatchObject({ delivered: 1 });
  expect(await s.restart().drain()).toMatchObject({ delivered: 0 });
  current = await s.read();
  expect(current.riskAccountingOutbox.items.map((item) => item.partialProof.requestId)).toEqual(['request-1', 'request-2']);
  const projection = await s.journal.project({ accountKey, scope: 'live', currency: 'USD', utcDay: '2026-09-21' });
  expect(projection.cashNetUtcDay).toBeCloseTo(0.25);
  expect(projection.finalizedLifecycleLossUtcDay).toBe(0);
});

test('ACK revision conflict reloads without dropping a concurrently appended partial batch', async () => {
  const s = await setup(); await commit(s);
  const update = s.sourceStore.update.bind(s.sourceStore);
  let injected = false;
  jest.spyOn(s.sourceStore, 'update').mockImplementation(async (query, patch, options) => {
    if (!injected && patch.$set?.riskAccountingOutbox?.items?.[0]?.state === 'DELIVERED') {
      injected = true;
      const next = await reuse(s);
      await commit(s, next);
    }
    return update(query, patch, options);
  });
  await s.outbox.drain();
  await s.restart().drain();
  expect(injected).toBe(true);
  const current = await s.read();
  expect(current.riskAccountingOutbox.items).toHaveLength(2);
  expect(current.riskAccountingOutbox.items.every((item) => item.state === 'DELIVERED')).toBe(true);
  expect(current.completedReceipts).toHaveLength(1);
  expect((await s.journal.project({ accountKey, scope: 'live', currency: 'USD', utcDay: '2026-09-21' })).cashNetUtcDay).toBeCloseTo(0.25);
});
