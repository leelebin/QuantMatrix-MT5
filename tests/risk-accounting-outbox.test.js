const Datastore = require('nedb-promises');
const { RiskAccountingJournal, buildRiskAccountingBatch } = require('../src/services/riskAccountingJournal');
const { RiskAccountingOutbox } = require('../src/services/riskAccountingOutbox');
const { input, batch, query, fixtureClock } = require('./helpers/riskAccountingFixtures');

async function setup(sourceKind = 'CLOSED_LEDGER') {
  const sourceStore = Datastore.create({ inMemoryOnly: true });
  const journalStore = Datastore.create({ inMemoryOnly: true });
  const journal = new RiskAccountingJournal({ store: journalStore });
  const options = { sourceStore, journal, sourceKind };
  const outbox = new RiskAccountingOutbox(options);
  await sourceStore.insert({ _id: 'source', accountKey: 'fixture-account-A', mt5PositionId: '7001',
    positionId: '7001', status: 'OPEN', state: 'SUBMITTED', requestId: 'fixture-request-1' });
  return { sourceStore, journalStore, journal, outbox, options,
    restart: () => new RiskAccountingOutbox({ ...options, journal: new RiskAccountingJournal({ store: journalStore }) }),
    source: () => sourceStore.findOne({ _id: 'source' }) };
}
const commit = (s, event = batch()) => s.outbox.commit({ sourceId: 'source', expected: { status: 'OPEN' },
  patch: { status: 'CLOSED', profitLoss: -5 }, batch: event });
afterEach(() => jest.restoreAllMocks());

test('source CLOSED and pending intent are one atomic write, then drain without broker/active position', async () => {
  const s = await setup(); await commit(s);
  expect(await s.source()).toMatchObject({ status: 'CLOSED', riskAccountingOutbox: { items: [{ state: 'PENDING' }] } });
  expect(await s.restart().drain()).toMatchObject({ delivered: 1, entryAuthorized: false, sourceCoverageVerified: false });
  expect(await s.source()).toMatchObject({ riskAccountingOutbox: { items: [{ state: 'DELIVERED', receipt: { journalRevision: 1 } }] } });
  expect(await s.journal.project(query())).toMatchObject({ finalizedLifecycleLossUtcDay: 5 });
  expect(await s.restart().drain()).toMatchObject({ delivered: 0 });
});

test.each(['missing', 'corrupt', 'receipt'])('acknowledged %s receiver evidence is not silently trusted or recreated', async (mode) => {
  const s = await setup(); await commit(s); await s.outbox.drain();
  if (mode === 'missing') await s.journalStore.remove({}, { multi: true });
  if (mode === 'corrupt') await s.journalStore.update({}, { $set: { revision: 99 } });
  if (mode === 'receipt') {
    const source = await s.source(); source.riskAccountingOutbox.items[0].receipt.journalRevision = 99;
    await s.sourceStore.update({ _id: source._id }, source);
  }
  await expect(s.restart().drain()).rejects.toThrow();
  expect((await s.source()).riskAccountingOutbox.items[0].state).toBe('DELIVERED');
  if (mode === 'missing') expect(await s.journalStore.find({})).toHaveLength(0);
});

test('delivered batches share one verified read of their account journal', async () => {
  const s = await setup();
  await commit(s);
  for (let id = 2; id <= 8; id++) {
    const event = batch(id);
    const sourceId = 'source-' + id;
    await s.sourceStore.insert({ _id: sourceId, accountKey: event.accountKey, mt5PositionId: event.positionId, status: 'OPEN' });
    await s.outbox.commit({ sourceId, expected: { status: 'OPEN' },
      patch: { status: 'CLOSED', profitLoss: -5 }, batch: event });
  }
  await s.outbox.drain();
  const read = jest.spyOn(s.journalStore, 'findOne');
  expect(await s.restart().drain()).toMatchObject({ delivered: 0 });
  expect(read).toHaveBeenCalledTimes(1);
});

test('source write failure before commit leaves both status and intent untouched', async () => {
  const s = await setup(); jest.spyOn(s.sourceStore, 'update').mockRejectedValueOnce(new Error('disk unavailable'));
  await expect(commit(s)).rejects.toThrow('disk unavailable');
  expect((await s.source()).status).toBe('OPEN'); expect((await s.source()).riskAccountingOutbox).toBeUndefined();
  expect(await s.journalStore.find({})).toHaveLength(0);
});

test('lost source commit acknowledgement resumes from the stored intent', async () => {
  const s = await setup(); const update = s.sourceStore.update.bind(s.sourceStore);
  jest.spyOn(s.sourceStore, 'update').mockImplementationOnce(async (...args) => { await update(...args); throw Error('crash after commit'); });
  await expect(commit(s)).rejects.toThrow('crash after commit');
  expect(await commit(s)).toMatchObject({ duplicate: true });
  await s.restart().drain(); expect((await s.journal.project(query())).finalizedLifecycleLossUtcDay).toBe(5);
});

test('receiver failure leaves intent pending and can be retried', async () => {
  const s = await setup(); await commit(s); jest.spyOn(s.journal, 'ingest').mockRejectedValueOnce(Error('consumer unavailable'));
  await expect(s.outbox.drain()).rejects.toThrow('consumer unavailable');
  expect((await s.source()).riskAccountingOutbox.items[0].state).toBe('PENDING');
  await s.restart().drain(); expect((await s.journal.project(query())).finalizedLifecycleLossUtcDay).toBe(5);
});

test('receiver commit followed by lost acknowledgement is idempotent on retry', async () => {
  const s = await setup(); await commit(s); const ingest = s.journal.ingest.bind(s.journal);
  jest.spyOn(s.journal, 'ingest').mockImplementationOnce(async (...args) => { await ingest(...args); throw Error('consumer ack lost'); });
  await expect(s.outbox.drain()).rejects.toThrow('consumer ack lost');
  await s.restart().drain(); expect((await s.journal.project(query())).finalizedLifecycleLossUtcDay).toBe(5);
});

test.each([false, true])('failure at source acknowledgement, committed=%s, cannot duplicate money', async (committed) => {
  const s = await setup(); await commit(s); const update = s.sourceStore.update.bind(s.sourceStore);
  jest.spyOn(s.sourceStore, 'update').mockImplementationOnce(async (...args) => { if (committed) await update(...args); throw Error('ack failure'); });
  await expect(s.outbox.drain()).rejects.toThrow('ack failure');
  await s.restart().drain(); expect((await s.journal.project(query())).finalizedLifecycleLossUtcDay).toBe(5);
  expect((await s.journalStore.find({}))[0].revision).toBe(1);
});

test('two drains race safely without double outcome', async () => {
  const s = await setup(); await commit(s); await Promise.all([s.outbox.drain(), s.restart().drain()]);
  expect((await s.journalStore.find({}))[0].revision).toBe(1);
  expect((await s.journal.project(query())).finalizedLifecycleLossUtcDay).toBe(5);
});

test('two finalizers can only commit the same pending batch once', async () => {
  const s = await setup(); const results = await Promise.all([commit(s), commit(s)]);
  expect(results.filter((r) => r.committed)).toHaveLength(1);
  expect((await s.source()).riskAccountingOutbox.items).toHaveLength(1);
});

test('legacy CLOSED rows are not silently backfilled', async () => {
  const s = await setup(); await s.sourceStore.update({ _id: 'source' }, { $set: { status: 'CLOSED' } });
  await expect(commit(s)).rejects.toMatchObject({ code: 'RISK_OUTBOX_LEGACY_CLOSED_REQUIRES_REVIEW' });
});

test('duplicate same-account position sources reject before any update', async () => {
  const s = await setup(); await s.sourceStore.insert({ ...(await s.source()), _id: 'shadow' });
  await expect(commit(s)).rejects.toMatchObject({ code: 'RISK_OUTBOX_SOURCE_NOT_UNIQUE' });
  expect((await s.source()).status).toBe('OPEN');
});

test('account mutation between source read and CAS cannot close another owner', async () => {
  const s = await setup(); const update = s.sourceStore.update.bind(s.sourceStore);
  jest.spyOn(s.sourceStore, 'update').mockImplementationOnce(async (...args) => {
    await update({ _id: 'source' }, { $set: { accountKey: 'foreign' } }); return update(...args);
  });
  await expect(commit(s)).rejects.toMatchObject({ code: 'RISK_OUTBOX_SOURCE_IDENTITY_MISMATCH' });
  expect((await s.source()).status).toBe('OPEN');
});

test('status mutation between read and CAS preserves the caller precondition', async () => {
  const s = await setup(); const update = s.sourceStore.update.bind(s.sourceStore);
  jest.spyOn(s.sourceStore, 'update').mockImplementationOnce(async (...args) => {
    await update({ _id: 'source' }, { $set: { status: 'RECONCILIATION_PENDING' } }); return update(...args);
  });
  await expect(commit(s)).rejects.toMatchObject({ code: 'RISK_OUTBOX_SOURCE_CHANGED' });
  expect((await s.source()).status).toBe('RECONCILIATION_PENDING');
  expect((await s.source()).riskAccountingOutbox).toBeUndefined();
});

test('source removal after receiver commit is visible, not successful acknowledgement', async () => {
  const s = await setup(); await commit(s); const ingest = s.journal.ingest.bind(s.journal);
  jest.spyOn(s.journal, 'ingest').mockImplementationOnce(async (...args) => { const r = await ingest(...args); await s.sourceStore.remove({ _id: 'source' }); return r; });
  await expect(s.outbox.drain()).rejects.toMatchObject({ code: 'RISK_OUTBOX_SOURCE_LOST' });
  expect((await s.journal.project(query())).finalizedLifecycleLossUtcDay).toBe(5);
});

test.each([undefined, 2])('unknown source write result %s is not success', async (count) => {
  const s = await setup(); jest.spyOn(s.sourceStore, 'update').mockResolvedValueOnce(count);
  await expect(commit(s)).rejects.toMatchObject({ code: 'RISK_OUTBOX_COMMIT_UNCONFIRMED' });
});

test('scan failure and malformed delivered receipt cannot disappear as empty work', async () => {
  const s = await setup(); jest.spyOn(s.sourceStore, 'find').mockResolvedValueOnce(undefined);
  await expect(s.outbox.drain()).rejects.toMatchObject({ code: 'RISK_OUTBOX_SCAN_UNAVAILABLE' });
  await commit(s); await s.outbox.drain(); const source = await s.source();
  source.riskAccountingOutbox.items[0].receipt.accountKey = 'foreign';
  await s.sourceStore.update({ _id: 'source' }, source);
  await expect(s.outbox.drain()).rejects.toMatchObject({ code: 'RISK_OUTBOX_RECEIPT_INVALID' });
});

test('a partial cash batch alone cannot invent a verified partial request', async () => {
  const s = await setup('PARTIAL_CLAIM'); const x = input(); x.dealSummary.deals[1].volume = 0.2;
  await expect(s.outbox.commit({ sourceId: 'source', expected: { requestId: 'fixture-request-1' }, patch: { state: 'VERIFIED' },
    batch: buildRiskAccountingBatch(x) })).rejects.toMatchObject({ code: 'RISK_OUTBOX_PARTIAL_PROOF_INVALID' });
  expect((await s.source()).state).toBe('SUBMITTED');
  expect((await s.source()).riskAccountingOutbox).toBeUndefined();
  expect(await s.journalStore.find({})).toHaveLength(0);
});

test('wrong declared settlement amount is rejected before source commit', async () => {
  const s = await setup();
  await expect(s.outbox.commit({ sourceId: 'source', patch: { status: 'CLOSED', profitLoss: -50 }, batch: batch() }))
    .rejects.toMatchObject({ code: 'RISK_OUTBOX_SETTLEMENT_MISMATCH' });
});

test.each(['before-drain', 'before-ack', 'duplicate-commit'])('changed CLOSED source is detected at %s', async (phase) => {
  const s = await setup(); await commit(s);
  if (phase === 'before-ack') {
    const ingest = s.journal.ingest.bind(s.journal);
    jest.spyOn(s.journal, 'ingest').mockImplementationOnce(async (...args) => {
      const r = await ingest(...args); await s.sourceStore.update({ _id: 'source' }, { $set: { profitLoss: -99 } }); return r;
    });
  } else await s.sourceStore.update({ _id: 'source' }, { $set: { profitLoss: -99 } });
  await expect(phase === 'duplicate-commit' ? commit(s) : s.outbox.drain())
    .rejects.toMatchObject({ code: 'RISK_OUTBOX_RETAINED_SOURCE_CHANGED' });
  expect((await s.source()).riskAccountingOutbox.items[0].state).toBe('PENDING');
});
