const Datastore = require('nedb-promises');
const crypto = require('crypto');
const { RiskAccountingJournal, buildRiskAccountingBatch, validateBatch } = require('../src/services/riskAccountingJournal');

const { input, batch, query, policy, fixtureClock } = require('./helpers/riskAccountingFixtures');
async function setup() {
  const store = Datastore.create({ inMemoryOnly: true });
  const journal = new RiskAccountingJournal({ store });
  return { store, journal, restart: () => new RiskAccountingJournal({ store }), project: (key) => journal.project(query(key)) };
}
afterEach(() => jest.restoreAllMocks());

test('duplicate delivery and restart never count the same loss twice', async () => {
  const s = await setup(); const event = batch();
  expect(await s.journal.ingest(event)).toMatchObject({ applied: true, revision: 1 });
  expect(await s.restart().ingest(event)).toMatchObject({ duplicate: true, revision: 1 });
  expect(await s.project()).toMatchObject({ finalizedLifecycleLossUtcDay: 5, cashNetUtcDay: -5,
    sourceCoverageVerified: false, entryAuthorized: false, internallyConsistent: true,
    strategyStops: [{ consecutiveLossCount: 1, stopped: false }] });
});

test('two separate consumers concurrently insert/update without a lost event', async () => {
  const s = await setup();
  await Promise.all([s.journal.ingest(batch(1)), s.restart().ingest(batch(2, -5, 2))]);
  expect(await s.project()).toMatchObject({ finalizedLifecycleLossUtcDay: 10,
    strategyStops: [{ consecutiveLossCount: 2, stopped: true }] });
});

test('eight concurrent distinct outcomes plus duplicates survive CAS retries', async () => {
  const s = await setup();
  await Promise.all(Array.from({ length: 16 }, (_, i) => s.restart().ingest(batch(i % 8 + 1, -5, i % 8 + 1))));
  const [doc] = await s.store.find({});
  expect(doc.revision).toBe(8); expect(doc.deals).toHaveLength(16);
  expect((await s.project()).finalizedLifecycleLossUtcDay).toBe(40);
});

test.each([[3, 1, 2], [2, 3, 1], [1, 2, 3]])('arrival permutation %j folds verified close order', async (...order) => {
  const s = await setup();
  for (const id of order) await s.journal.ingest(batch(id, id === 1 ? 5 : -5, id));
  expect(await s.project()).toMatchObject({ strategyStops: [{ consecutiveLossCount: 2, stopped: true }], internallyConsistent: true });
});

test('the chronological daily stop stays latched after a later winner', async () => {
  const s = await setup();
  for (const id of [3, 2, 1]) await s.journal.ingest(batch(id, id === 3 ? 5 : -5, id));
  expect(await s.project()).toMatchObject({ strategyStops: [{ consecutiveLossCount: 0, stopped: true }] });
});

test('account native IDs may repeat without sharing totals', async () => {
  const s = await setup(); await s.journal.ingest(batch()); await s.journal.ingest(batch(1, -8, 1, 'fixture-account-B'));
  expect((await s.project()).finalizedLifecycleLossUtcDay).toBe(5);
  expect((await s.project('fixture-account-B')).finalizedLifecycleLossUtcDay).toBe(8);
});

test.each(['scope', 'currency'])('same broker account cannot silently change %s partition', async (key) => {
  const s = await setup(); await s.journal.ingest(batch());
  const changed = input(2); changed[key] = key === 'scope' ? 'paper' : 'EUR';
  await expect(s.journal.ingest(buildRiskAccountingBatch(changed))).rejects.toMatchObject({ code: 'RISK_JOURNAL_ACCOUNT_CONFLICT' });
  expect((await s.project()).finalizedLifecycleLossUtcDay).toBe(5);
});

test('partial cash including entry fees is not final loss; final union does not count cash twice', async () => {
  const s = await setup(); const partial = input();
  partial.dealSummary.deals[0].commission = -1;
  partial.dealSummary.deals[1].volume = 0.2;
  await s.journal.ingest(buildRiskAccountingBatch(partial));
  expect(await s.project()).toMatchObject({ cashNetUtcDay: -6, finalizedLifecycleLossUtcDay: 0,
    unresolved: ['OPEN_LIFECYCLE_CASH_NOT_FINAL_LOSS'], internallyConsistent: false });
  const full = structuredClone({ ...partial, resolveDealClock: undefined }); full.resolveDealClock = fixtureClock;
  full.dealSummary.deals.push({ ...full.dealSummary.deals[1], id: '9999', orderId: '8999', volume: 0.3,
    profit: 10, time: '2026-09-21T02:00:00.000Z' });
  await s.journal.ingest(buildRiskAccountingBatch(full));
  await s.restart().ingest(buildRiskAccountingBatch(partial));
  expect(await s.project()).toMatchObject({ cashNetUtcDay: 4, finalizedLifecycleLossUtcDay: 0, internallyConsistent: true,
    strategyStops: [{ consecutiveLossCount: 0 }] });
  expect((await s.store.find({}))[0].deals).toHaveLength(3);
});

test('final negative lifecycle adds only its whole net once after a partial', async () => {
  const s = await setup(); const partial = input(); partial.dealSummary.deals[1].volume = 0.2;
  await s.journal.ingest(buildRiskAccountingBatch(partial));
  partial.dealSummary.deals.push({ ...partial.dealSummary.deals[1], id: '9999', orderId: '8999', volume: 0.3,
    profit: 2, time: '2026-09-21T02:00:00.000Z' });
  const full = buildRiskAccountingBatch(partial); await s.journal.ingest(full); await s.journal.ingest(full);
  expect(await s.project()).toMatchObject({ finalizedLifecycleLossUtcDay: 3, cashNetUtcDay: -3 });
});

test('entry fee day and final lifecycle close day remain different projections', async () => {
  const s = await setup(); const x = input(); x.dealSummary.deals[0].time = '2026-09-20T23:00:00.000Z';
  x.dealSummary.deals[0].commission = -1; await s.journal.ingest(buildRiskAccountingBatch(x));
  expect(await s.journal.project({ ...query(), utcDay: '2026-09-20' })).toMatchObject({ cashNetUtcDay: -1, finalizedLifecycleLossUtcDay: 0 });
  expect(await s.project()).toMatchObject({ cashNetUtcDay: -5, finalizedLifecycleLossUtcDay: 6 });
});

test('same native deal with different cash is a conflict, not a new loss', async () => {
  const s = await setup(); await s.journal.ingest(batch());
  await expect(s.journal.ingest(batch(1, -6))).rejects.toMatchObject({ code: 'RISK_JOURNAL_DEAL_CONFLICT' });
  expect((await s.project()).finalizedLifecycleLossUtcDay).toBe(5);
});

test('changing policy or attribution cannot create a new event for the same final position', async () => {
  const s = await setup(); await s.journal.ingest(batch()); const x = input(); x.policy.consecutiveLossesToStop = 3;
  await expect(s.journal.ingest(buildRiskAccountingBatch(x))).rejects.toMatchObject({ code: 'RISK_JOURNAL_POSITION_CONFLICT' });
});

test('conflicting policies within one route/day are not reinterpreted', async () => {
  const s = await setup(); await s.journal.ingest(batch()); const x = input(2, -5, 2); x.policy.consecutiveLossesToStop = 3;
  await s.journal.ingest(buildRiskAccountingBatch(x));
  expect(await s.project()).toMatchObject({ internallyConsistent: false, unresolved: ['INTRADAY_POLICY_CONFLICT'], strategyStops: [] });
});

test('unverified rendered Z labels do not become UTC or zero-risk permission', async () => {
  const s = await setup(); const x = input(); delete x.resolveDealClock;
  await s.journal.ingest(buildRiskAccountingBatch(x));
  expect(await s.project()).toMatchObject({ internallyConsistent: false, unresolved: ['UNVERIFIED_DEAL_CLOCK'], entryAuthorized: false });
});

test('same-time mixed outcomes require review; native ticket order is not proof', async () => {
  const s = await setup(); await s.journal.ingest(batch(1, -5)); await s.journal.ingest(batch(2, 5));
  expect(await s.project()).toMatchObject({ internallyConsistent: false, unresolved: ['AMBIGUOUS_SIMULTANEOUS_OUTCOMES'], strategyStops: [] });
});

test('second-resolution versus millisecond-resolution overlap is ambiguous, not an artificial order', async () => {
  const s = await setup(); const a = input(1, -5); const b = input(2, 5);
  a.resolveDealClock = (d) => ({ ...fixtureClock(d), precision: 'second' });
  b.dealSummary.deals[1].time = '2026-09-21T01:00:00.500Z';
  await s.journal.ingest(buildRiskAccountingBatch(a)); await s.journal.ingest(buildRiskAccountingBatch(b));
  expect((await s.project()).unresolved).toContain('AMBIGUOUS_SIMULTANEOUS_OUTCOMES');
});

test('converted exit preceding entry cannot establish a final risk outcome', async () => {
  const s = await setup(); const x = input();
  x.resolveDealClock = (d) => ({ ...fixtureClock(d), utcMs: Date.parse(d.entryName === 'IN'
    ? '2026-09-21T01:00:00Z' : '2026-09-21T00:00:00Z') });
  await s.journal.ingest(buildRiskAccountingBatch(x));
  expect(await s.project()).toMatchObject({ finalizedLifecycleLossUtcDay: 0, unresolved: ['CLOCK_ORDER_CONFLICT'], internallyConsistent: false });
});

test('changing the calendar cannot evade the conflict check by changing the day label', async () => {
  const s = await setup(); await s.journal.ingest(batch()); const x = input(2, -5, 2); x.policy.resetHour = 12;
  await s.journal.ingest(buildRiskAccountingBatch(x));
  expect((await s.project()).unresolved).toContain('CALENDAR_TRANSITION_UNVERIFIED');
});

test('a final snapshot cannot omit an already observed partial deal while preserving total volume', async () => {
  const s = await setup(); const x = input(); x.dealSummary.deals[1].volume = 0.2;
  await s.journal.ingest(buildRiskAccountingBatch(x));
  x.dealSummary.deals[1] = { ...x.dealSummary.deals[1], id: '9999', orderId: '8999', volume: 0.5 };
  await expect(s.journal.ingest(buildRiskAccountingBatch(x))).rejects.toMatchObject({ code: 'RISK_JOURNAL_FINAL_HISTORY_TRUNCATED' });
});

test('missing route is visible even when account loss can be calculated', async () => {
  const s = await setup(); const x = input(); delete x.position.setupTimeframe;
  await s.journal.ingest(buildRiskAccountingBatch(x));
  expect(await s.project()).toMatchObject({ finalizedLifecycleLossUtcDay: 5, unresolved: ['MISSING_STRATEGY_ROUTING'], internallyConsistent: false });
});

test('unknown account, database errors and malformed state never yield a valid zero', async () => {
  const s = await setup(); await expect(s.project()).rejects.toMatchObject({ code: 'RISK_JOURNAL_ACCOUNT_UNINITIALIZED' });
  jest.spyOn(s.store, 'findOne').mockRejectedValueOnce(new Error('read unavailable'));
  await expect(s.journal.ingest(batch())).rejects.toThrow('read unavailable');
  await s.journal.ingest(batch());
  await s.store.update({}, { $set: { deals: [] } });
  await expect(s.project()).rejects.toMatchObject({ code: 'RISK_JOURNAL_STATE_INVALID' });
});

test.each([undefined, 2])('non-unit update result %s cannot be reported as success', async (result) => {
  const s = await setup(); await s.journal.ingest(batch()); jest.spyOn(s.store, 'update').mockResolvedValueOnce(result);
  await expect(s.journal.ingest(batch(2, -5, 2))).rejects.toMatchObject({ code: 'RISK_JOURNAL_WRITE_UNCONFIRMED' });
});

test.each(['insert', 'update'])('crash after %s commit recovers duplicate without increment', async (method) => {
  const s = await setup(); if (method === 'update') await s.journal.ingest(batch(2, 5, 2));
  const original = s.store[method].bind(s.store);
  jest.spyOn(s.store, method).mockImplementationOnce(async (...args) => { await original(...args); throw new Error('lost acknowledgement'); });
  await expect(s.journal.ingest(batch())).rejects.toThrow('lost acknowledgement');
  expect(await s.restart().ingest(batch())).toMatchObject({ duplicate: true });
  expect((await s.project()).finalizedLifecycleLossUtcDay).toBe(5);
});

test('CAS exhaustion is explicit and does not overwrite another revision', async () => {
  const s = await setup(); await s.journal.ingest(batch()); jest.spyOn(s.store, 'update').mockResolvedValue(0);
  await expect(new RiskAccountingJournal({ store: s.store, maxAttempts: 2 }).ingest(batch(2, -5, 2)))
    .rejects.toMatchObject({ code: 'RISK_JOURNAL_CONCURRENT_RETRY_EXHAUSTED' });
});

test.each([null, '', false, NaN])('invalid policy value %p cannot default silently', (value) => {
  const x = input(); x.policy.consecutiveLossesToStop = value;
  expect(() => buildRiskAccountingBatch(x)).toThrow('RISK_JOURNAL_POLICY_INVALID');
});

test('batch validates independently anchored source, not just its self-hash', () => {
  const x = input(); delete x.position.fillVolumeSource;
  expect(() => buildRiskAccountingBatch(x)).toThrow('BROKER_ENTRY_VOLUME_ANCHOR_UNAVAILABLE');
  const event = batch(); event.deals[1].profit = -100;
  expect(() => validateBatch(event)).toThrow('RISK_JOURNAL_BATCH_DIGEST_MISMATCH');
  const sort = (v) => Array.isArray(v) ? v.map(sort) : v && typeof v === 'object'
    ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sort(v[k])])) : v;
  const { batchId, ...body } = event; event.batchId = crypto.createHash('sha256').update(JSON.stringify(sort(body))).digest('hex');
  expect(() => validateBatch(event)).toThrow('RISK_JOURNAL_LIFECYCLE_INVALID');
});
