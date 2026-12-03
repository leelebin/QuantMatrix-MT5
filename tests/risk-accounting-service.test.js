const Datastore = require('nedb-promises');
const { RiskAccountingService } = require('../src/services/riskAccountingService');
const { buildTradeAccountFields } = require('../src/utils/tradeAccountIdentity');
const { input, policy, fixtureClock } = require('./helpers/riskAccountingFixtures');

const account = { login: 10101, server: 'Fixture-Demo', tradeMode: 0, currency: 'USD' };
const accountKey = buildTradeAccountFields(account).accountKey;
async function setup(scope = 'live', clock = fixtureClock) {
  const stores = Array.from({ length: 4 }, () => Datastore.create({ inMemoryOnly: true }));
  const x = input(1, -5, 1, accountKey); x.scope = scope; x.position._id = 'position-local';
  const sourceStore = stores[scope === 'live' ? 0 : 1];
  await sourceStore.insert({ _id: 'ledger-local', positionDbId: x.position._id, accountKey,
    mt5PositionId: x.position.mt5PositionId, status: 'OPEN' });
  const options = { tradesStore: stores[0], paperTradesStore: stores[1], claimsStore: stores[2], journalStore: stores[3],
    accountProvider: jest.fn(async () => ({ ...account })), policyProvider: jest.fn(async () => ({ ...policy })), resolveDealClock: clock };
  const service = new RiskAccountingService(options);
  const closedAt = new Date('2026-09-21T01:00:00Z');
  const args = { scope, position: x.position, dealSummary: x.dealSummary, patch: { status: 'CLOSED', profitLoss: -5, closedAt } };
  return { stores, sourceStore, options, service, args, source: () => sourceStore.findOne({ _id: 'ledger-local' }),
    restart: () => new RiskAccountingService(options) };
}
afterEach(() => jest.restoreAllMocks());

test.each(['live', 'paper'])('%s uses the owned source transaction and preserves native date fields', async (scope) => {
  const s = await setup(scope); expect(await s.service.commitClosed(s.args)).toBe(1);
  expect(s.options.accountProvider).toHaveBeenCalledWith(scope);
  const row = await s.source(); expect(row.status).toBe('CLOSED'); expect(row.closedAt).toBeInstanceOf(Date);
  expect(row.closedAt.getTime()).toBe(s.args.patch.closedAt.getTime());
  expect(await s.sourceStore.find({ closedAt: { $gte: new Date('2026-09-21T00:00:00Z'),
    $lt: new Date('2026-09-22T00:00:00Z') } })).toHaveLength(1);
  const model = require('@seald-io/nedb/lib/model');
  const persisted = model.deserialize(model.serialize(row));
  expect(persisted.closedAt).toBeInstanceOf(Date);
  expect(persisted.closedAt.getTime()).toBe(row.closedAt.getTime());
  expect(row.riskAccountingOutbox.items).toHaveLength(1);
  await s.service.drain(); await s.restart().replayClosed({ scope, position: s.args.position, record: row });
  expect((await s.stores[3].find({}))[0].revision).toBe(1);
  expect((await s.source()).riskAccountingOutbox.items[0].state).toBe('DELIVERED');
});

test('drain after restart needs neither live account provider nor policy provider', async () => {
  const s = await setup(); await s.service.commitClosed(s.args);
  s.options.accountProvider.mockRejectedValue(Error('offline')); s.options.policyProvider.mockRejectedValue(Error('offline'));
  expect(await s.restart().drain()).toMatchObject({ delivered: 1 });
  expect(s.options.accountProvider).toHaveBeenCalledTimes(1); expect(s.options.policyProvider).toHaveBeenCalledTimes(1);
});

test.each(['currency', 'account', 'policy'])('unavailable %s cannot finalize the source', async (kind) => {
  const s = await setup();
  if (kind === 'currency') s.options.accountProvider.mockResolvedValue({ ...account, currency: null });
  if (kind === 'account') s.options.accountProvider.mockResolvedValue({ ...account, login: 20202 });
  if (kind === 'policy') s.options.policyProvider.mockResolvedValue(undefined);
  await expect(s.service.commitClosed(s.args)).rejects.toThrow();
  expect((await s.source()).status).toBe('OPEN'); expect((await s.source()).riskAccountingOutbox).toBeUndefined();
});

test('legacy CLOSED has no invented delivery receipt and no broker query', async () => {
  const s = await setup(); await s.sourceStore.update({}, { $set: { status: 'CLOSED' } });
  await expect(s.service.replayClosed({ scope: 'live', position: s.args.position, record: await s.source() }))
    .rejects.toMatchObject({ code: 'RISK_ACCOUNTING_LEGACY_CLOSED_REQUIRES_REVIEW' });
  expect(s.options.accountProvider).not.toHaveBeenCalled();
});

test('pending source stays recoverable after receiver failure', async () => {
  const s = await setup(); await s.service.commitClosed(s.args);
  jest.spyOn(s.stores[3], 'insert').mockRejectedValueOnce(Error('fixture disk error'));
  await expect(s.service.drain()).rejects.toThrow('fixture disk error');
  expect((await s.source()).riskAccountingOutbox.items[0].state).toBe('PENDING');
  await s.restart().replayClosed({ scope: 'live', position: s.args.position, record: await s.source() });
  expect((await s.stores[3].find({}))[0].revision).toBe(1);
});

test('exact source identity and uniqueness are required', async () => {
  const s = await setup(); await s.sourceStore.insert({ ...(await s.source()), _id: 'duplicate' });
  await expect(s.service.commitClosed(s.args)).rejects.toMatchObject({ code: 'RISK_ACCOUNTING_LEDGER_IDENTITY_UNVERIFIED' });
});

test('default clock adapter stores evidence but never upgrades rendered Z to UTC', async () => {
  const s = await setup('live', undefined); delete s.options.resolveDealClock;
  const service = new RiskAccountingService(s.options); await service.commitClosed(s.args); await service.drain();
  expect(await service.evaluateEntry({ scope: 'live', accountInfo: account, now: '2026-09-21T02:00:00Z' }))
    .toMatchObject({ blocked: true, code: 'RISK_ACCOUNTING_EVIDENCE_PENDING',
      projection: { unresolved: ['UNVERIFIED_DEAL_CLOCK'], sourceCoverageVerified: false, entryAuthorized: false } });
});

test('even a consistent synthetic projection cannot certify missing source coverage', async () => {
  const s = await setup(); await s.service.commitClosed(s.args);
  expect(await s.service.evaluateEntry({ scope: 'live', accountInfo: account, now: '2026-09-21T02:00:00Z' }))
    .toMatchObject({ blocked: true, code: 'RISK_ACCOUNTING_COVERAGE_UNVERIFIED', projection: { internallyConsistent: true } });
});

test('entry evaluation rejects unreadable or uninitialized accounting rather than returning zero loss', async () => {
  const s = await setup();
  expect(await s.service.evaluateEntry({ scope: 'live', accountInfo: account }))
    .toMatchObject({ blocked: true, code: 'RISK_ACCOUNTING_UNAVAILABLE', detailCode: 'RISK_JOURNAL_ACCOUNT_UNINITIALIZED' });
  jest.spyOn(s.stores[0], 'find').mockRejectedValueOnce(Error('scan failed'));
  expect(await s.service.evaluateEntry({ scope: 'live', accountInfo: account })).toMatchObject({ blocked: true, code: 'RISK_ACCOUNTING_UNAVAILABLE' });
});

test('default runtime reads the requested scoped account rather than the default Live provider', async () => {
  const s = await setup('paper');
  const scopedAccount = jest.fn(async () => ({ ...account }));
  const scopedService = jest.fn(() => ({ getAccountInfo: scopedAccount }));
  try {
    await jest.isolateModulesAsync(async () => {
      jest.doMock('../src/config/db', () => ({ tradesDb: s.stores[0], tradeLogDb: s.stores[1],
        positionCloseClaimsDb: s.stores[2], riskAccountingJournalDb: s.stores[3] }));
      jest.doMock('../src/services/mt5Service', () => ({ getScopedService: scopedService,
        getAccountInfo: () => { throw Error('wrong unscoped account provider'); } }));
      jest.doMock('../src/models/RiskProfile', () => ({ getActive: async () => ({ strategyDailyStop: policy }) }));
      expect(await require('../src/services/riskAccountingService').commitClosed(s.args)).toBe(1);
    });
    expect(scopedService).toHaveBeenCalledWith('paper'); expect(scopedAccount).toHaveBeenCalledTimes(1);
    expect((await s.source()).riskAccountingOutbox.items[0].state).toBe('PENDING');
  } finally {
    jest.dontMock('../src/config/db'); jest.dontMock('../src/services/mt5Service'); jest.dontMock('../src/models/RiskProfile');
  }
});

test('import does not load the runtime database or broker', () => {
  jest.isolateModules(() => {
    jest.doMock('../src/config/db', () => { throw Error('unexpected runtime DB import'); });
    jest.doMock('../src/services/mt5Service', () => { throw Error('unexpected broker import'); });
    expect(() => require('../src/services/riskAccountingService')).not.toThrow();
  });
  jest.dontMock('../src/config/db'); jest.dontMock('../src/services/mt5Service');
});

test('accepts only a fresh signed Demo receipt for the exact journal revision after restart', async () => {
  const { generateKeyPairSync, sign } = require('node:crypto');
  const { stableStringify } = require('../src/services/backtestDataQualityService');
  const { VERSION } = require('../src/services/riskAccountingCoverage');
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const s = await setup('paper');
  const now = new Date('2026-09-21T01:10:00.000Z');
  await s.service.commitClosed(s.args);
  await s.service.drain();
  const projection = await s.service.projectAccount({ scope: 'paper', accountInfo: account, now });
  const receipt = { version: VERSION, accountKey, scope: 'paper', currency: 'USD',
    journalRevision: projection.journalRevision, journalSha256: projection.journalSha256,
    clockContractSha256: 'a'.repeat(64), brokerUniverseSha256: 'b'.repeat(64),
    localInventorySha256: 'c'.repeat(64), cutoverSha256: 'd'.repeat(64),
    historyFromMs: Date.parse('2026-09-19T00:00:00Z'), historyThroughMs: now.getTime() - 2000,
    issuedAtMs: now.getTime() - 1000, expiresAtMs: now.getTime() + 60000,
  };
  const signature = sign(null, Buffer.from(stableStringify(receipt)), privateKey).toString('base64');
  const envelope = { receipt, signature };
  const coverageProvider = jest.fn(async () => envelope);
  const options = { ...s.options, coverageProvider, coveragePublicKey: publicKey };
  const gate = new RiskAccountingService(options);
  const args = { scope: 'paper', accountInfo: account, now };
  await expect(gate.evaluateEntry(args)).resolves.toMatchObject({
    blocked: false, sourceCoverageVerified: true, projection: { finalizedLifecycleLossUtcDay: 5 },
  });
  expect(coverageProvider).toHaveBeenCalledWith({ scope: 'paper', accountKey, currency: 'USD', journalRevision: 1 });
  await expect(new RiskAccountingService(options).evaluateEntry(args)).resolves.toMatchObject({ blocked: false });
  await expect(gate.evaluateEntry({ ...args, accountInfo: { ...account, login: 999 } })).resolves.toMatchObject({ blocked: true });
  await expect(gate.evaluateEntry({ ...args, now: new Date(receipt.expiresAtMs) })).resolves.toMatchObject({ blocked: true });
  coverageProvider.mockResolvedValueOnce({ receipt: { ...receipt, cutoverSha256: 'e'.repeat(64) }, signature });
  await expect(gate.evaluateEntry(args)).resolves.toMatchObject({ blocked: true });
  const newEvent = input(2, -6, 1, accountKey);
  await gate.journal.ingest(require('../src/services/riskAccountingJournal').buildRiskAccountingBatch({ ...newEvent, scope: 'paper' }));
  await expect(gate.evaluateEntry(args)).resolves.toMatchObject({ blocked: true, code: 'RISK_ACCOUNTING_COVERAGE_UNVERIFIED' });
});

