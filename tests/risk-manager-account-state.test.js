jest.mock('../src/config/db', () => ({
  riskStateDb: require('nedb-promises').create({ inMemoryOnly: true }),
  positionsDb: { count: jest.fn(async () => 0), find: jest.fn(async () => []) },
  paperPositionsDb: { count: jest.fn(async () => 0), find: jest.fn(async () => []) },
  tradesDb: { find: jest.fn(async () => []) }, tradeLogDb: { find: jest.fn(async () => []) },
}));
jest.mock('../src/services/riskAccountingService', () => require('./helpers/riskAccountingRuntimeMock').createRuntimeMock());
jest.mock('../src/services/auditService', () => ({ REASON: {}, riskRejected: jest.fn() }));
jest.mock('../src/services/mt5Service', () => ({ isConnected: jest.fn(() => false) }));
jest.mock('../src/services/strategyDailyStopService', () => ({
  resolveTradingDay: jest.fn(() => ({ resetAt: '2030-01-02T00:00:00.000Z' })),
  recordBlockedEntry: jest.fn(),
}));
jest.mock('../src/models/RiskProfile', () => ({ getActive: jest.fn(async () => ({})),
  toRuntimeSettings: jest.fn(() => ({ maxRiskPerTrade: .01, maxDailyLoss: .05, maxDrawdown: .1,
    maxConcurrentPositions: 5, maxPositionsPerSymbol: 2, strategyDailyStop: { enabled: false } })) }));
const risk = require('../src/services/riskManager');
const { riskStateDb: store } = require('../src/config/db');
const accounting = require('../src/services/riskAccountingService');
const { buildTradeAccountFields } = require('../src/utils/tradeAccountIdentity');
const A = Object.freeze({ login: 111, server: 'Fixture-Demo', tradeMode: 0, currency: 'USD', balance: 1000, equity: 1000 });
const B = Object.freeze({ ...A, login: 222, balance: 200, equity: 200 });
const key = a => buildTradeAccountFields(a).accountKey;
const id = (scope, a) => scope + ':' + key(a);
const signal = { symbol: 'EURUSD', signal: 'BUY', entryPrice: 1.1, sl: 1.09, tp: 1.12, confidence: 1 };
function restart() { risk.stateByScope = new Map(); risk.stateLoadPromises = new Map(); risk.stateMutationPromises = new Map(); }
beforeEach(async () => { jest.clearAllMocks(); await store.remove({}, { multi: true }); restart(); });
afterEach(() => jest.restoreAllMocks());

test.each(['live', 'paper'])('%s preserves distinct peaks across account switch and restart', async scope => {
  await risk.syncAccountState({ ...A, balance: 1500, equity: 1600 }, scope);
  expect(await risk.syncAccountState(B, scope)).toMatchObject({ accountKey: key(B), peakBalance: 200, peakEquity: 200 });
  restart();
  expect(await risk.syncAccountState({ ...A, equity: 900 }, scope)).toMatchObject({ accountKey: key(A), peakBalance: 1500, peakEquity: 1600 });
  expect((await store.find({})).map(r => r._id).sort()).toEqual([id(scope, A), id(scope, B)].sort());
});
test('same account in live/paper has distinct peak and daily-loss state', async () => {
  await risk.syncAccountState(A, 'live'); await risk.syncAccountState({ ...A, balance: 300, equity: 250 }, 'paper');
  await risk.recordLoss(25, new Date(), 'live', A);
  expect(await risk.getTodayLoss(new Date(), 'live', A)).toBe(25);
  expect(await risk.getTodayLoss(new Date(), 'paper', A)).toBe(0);
  expect(await risk.getPeakEquity('paper', A)).toBe(250);
});
test('parallel switches do not overwrite another account or regress the same peak', async () => {
  await Promise.all([risk.syncAccountState({ ...A, equity: 1800 }, 'live'),
    risk.syncAccountState(B, 'live'), risk.syncAccountState({ ...A, equity: 1200 }, 'live')]);
  restart(); expect(await risk.getPeakEquity('live', A)).toBe(1800);
  expect(await risk.getPeakEquity('live', B)).toBe(200);
});
test('a state write failure cannot be accepted only in memory on retry', async () => {
  const update = jest.spyOn(store, 'update').mockRejectedValueOnce(Error('disk failure'));
  await expect(risk.syncAccountState(A, 'paper')).rejects.toThrow('disk failure');
  await risk.syncAccountState(A, 'paper'); expect(update).toHaveBeenCalledTimes(2);
  restart(); expect(await risk.getPeakEquity('paper', A)).toBe(1000);
});
test('legacy scope state is preserved and cannot authorize entries or be cleared by account reset', async () => {
  const legacy = { _id: 'paper', peakBalance: 5000, peakEquity: 5100, dailyLossTracker: { legacy: 99 } };
  await store.insert(legacy);
  const result = await risk.validateTrade(signal, A, { scope: 'paper', tradingEnabled: true });
  expect(result).toMatchObject({ allowed: false, lotSize: 0, reasonCode: 'RISK_STATE_LEGACY_REVIEW_REQUIRED' });
  expect(accounting.evaluateEntry).not.toHaveBeenCalled();
  await risk.resetAccountState(A, 'paper'); restart();
  expect(await risk.validateTrade(signal, A, { scope: 'paper', tradingEnabled: true }))
    .toMatchObject({ allowed: false, reasonCode: 'RISK_STATE_LEGACY_REVIEW_REQUIRED' });
  expect(await store.findOne({ _id: 'paper' })).toEqual(legacy);
});
test.each([{}, { ...A, server: '' }, { ...A, tradeMode: null }, { ...A, currency: null },
  { ...A, accountKey: key(B) }, { ...A, equity: NaN }, { ...A, equity: Infinity }])(
  'invalid current identity/balance fails before any state write: %p', async account => {
    const result = await risk.validateTrade(signal, account, { tradingEnabled: true });
    expect(result).toMatchObject({ allowed: false, lotSize: 0, reasonCode: 'RISK_STATE_ACCOUNT_UNVERIFIED' });
    expect(await store.find({})).toEqual([]); expect(accounting.evaluateEntry).not.toHaveBeenCalled();
  });
test('zero equity is retained, not replaced with balance', async () => {
  await risk.syncAccountState(A, 'live');
  const status = await risk.getRiskStatus({ ...A, equity: 0 }, { scope: 'live' });
  expect(status).toMatchObject({ equity: 0, peakEquity: 1000, currentDrawdown: 100, drawdownReached: true });
});
test('stored account identity or currency conflict refuses recovery', async () => {
  await risk.syncAccountState(A, 'paper');
  await store.update({ _id: id('paper', A) }, { $set: { accountKey: key(B) } }); restart();
  await expect(risk.syncAccountState(A, 'paper')).rejects.toMatchObject({ code: 'RISK_STATE_IDENTITY_CONFLICT' });
});
test('same identity cannot silently change its accounting currency', async () => {
  await risk.syncAccountState(A, 'paper');
  await expect(risk.syncAccountState({ ...A, currency: 'EUR' }, 'paper'))
    .rejects.toMatchObject({ code: 'RISK_STATE_CURRENCY_CONFLICT' });
});
test('a reset affects only its account and scope', async () => {
  await risk.syncAccountState(A, 'paper'); await risk.syncAccountState(B, 'paper');
  await risk.recordLoss(5, new Date(), 'paper', A); await risk.recordLoss(7, new Date(), 'paper', B);
  await risk.resetAccountState(A, 'paper'); restart();
  expect(await risk.getTodayLoss(new Date(), 'paper', A)).toBe(0);
  expect(await risk.getTodayLoss(new Date(), 'paper', B)).toBe(7);
});
test('source-backed broker parity block belongs to the settled account and survives sync/restart', async () => {
  await risk.syncAccountState(A, 'paper');
  const position = { accountKey: key(A), symbol: 'US30', strategy: 'US30_PROBABILITY_RANGE_SCALPER_V1', source: 'symbolCustom' };
  await risk._recordBrokerParityBlock(position, { accountKey: key(A), accountCurrency: 'USD', closedAt: '2030-01-01T00:00:00Z' }, 'paper');
  restart();
  const stateA = await risk.syncAccountState(A, 'paper'); const stateB = await risk.syncAccountState(B, 'paper');
  expect(risk._getActiveBrokerParityBlock(stateA, position, new Date('2030-01-01T01:00:00Z'))).toBeTruthy();
  expect(risk._getActiveBrokerParityBlock(stateB, position, new Date('2030-01-01T01:00:00Z'))).toBeNull();
});
test('unbound legacy mutation APIs reject missing identity', async () => {
  await expect(risk.recordLoss(10)).rejects.toMatchObject({ code: 'RISK_STATE_ACCOUNT_UNVERIFIED' });
  await expect(risk.resetAccountState({ balance: 100, equity: 100 })).rejects.toMatchObject({ code: 'RISK_STATE_ACCOUNT_UNVERIFIED' });
  expect(await store.find({})).toEqual([]);
});

test.each(['getPeakBalance', 'getPeakEquity'])('read API %s refuses a different accounting currency', async method => {
  await risk.syncAccountState(A, 'paper');
  await expect(risk[method]('paper', { ...A, currency: 'EUR' })).rejects.toMatchObject({ code: 'RISK_STATE_CURRENCY_CONFLICT' });
});
test('daily loss read refuses a different currency', async () => {
  await risk.syncAccountState(A, 'paper');
  await expect(risk.getTodayLoss(new Date(), 'paper', { ...A, currency: 'EUR' })).rejects.toMatchObject({ code: 'RISK_STATE_CURRENCY_CONFLICT' });
});
test.each([null, [], 'corrupt'])('malformed persisted parity blocks %p cannot be erased by recovery', async blocks => {
  await risk.syncAccountState(A, 'paper');
  await store.update({ _id: id('paper', A) }, { $set: { brokerRiskParityBlocks: blocks } }); restart();
  await expect(risk.syncAccountState(A, 'paper')).rejects.toMatchObject({ code: 'RISK_STATE_IDENTITY_CONFLICT' });
});

test('current account observations do not certify historical risk coverage', async () => {
  const status = await risk.getRiskStatus(A, { scope: 'paper' });
  expect(status).toMatchObject({ accountKey: key(A), accountStateIdentityVerified: true, riskStateCoverageVerified: false });
});

test('dashboard and entry gate use finalized journal loss rather than legacy loss state', async () => {
  const { RiskAccountingJournal, buildRiskAccountingBatch } = require('../src/services/riskAccountingJournal');
  const { input } = require('./helpers/riskAccountingFixtures');
  const journal = new RiskAccountingJournal({ store: require('nedb-promises').create({ inMemoryOnly: true }) });
  const utcDay = new Date().toISOString().slice(0, 10);
  const evidence = input(1, -80, 1, key(A));
  evidence.dealSummary.deals = evidence.dealSummary.deals.map(deal => ({ ...deal, time: utcDay + deal.time.slice(10) }));
  await journal.ingest(buildRiskAccountingBatch(evidence));
  const projection = await journal.project({ accountKey: key(A), scope: 'live', currency: 'USD', utcDay });
  accounting.projectAccount.mockResolvedValueOnce(projection);
  expect(await risk.getRiskStatus(A)).toMatchObject({ todayLoss: 80, dailyLossLimit: 50,
    dailyLossReached: true, riskStateCoverageVerified: false, todayLossSource: 'BROKER_RISK_JOURNAL' });
  accounting.evaluateEntry.mockResolvedValueOnce({ blocked: false, sourceCoverageVerified: true, projection });
  expect(await risk.validateTrade(signal, A, { tradingEnabled: true })).toMatchObject({ allowed: false, lotSize: 0 });
  expect(require('../src/services/auditService').riskRejected).toHaveBeenCalledWith(expect.objectContaining({
    reasonText: expect.stringContaining('80.00 >= 50.00'),
  }));
});

test('a journal-backed two-loss stop blocks entries below the account loss cap', async () => {
  const Datastore = require('nedb-promises');
  const { RiskAccountingJournal, buildRiskAccountingBatch } = require('../src/services/riskAccountingJournal');
  const { input, policy } = require('./helpers/riskAccountingFixtures');
  const clock = require('../src/services/strategyDailyStopService');
  const audit = require('../src/services/auditService');
  const profile = require('../src/models/RiskProfile');
  const journal = new RiskAccountingJournal({ store: Datastore.create({ inMemoryOnly: true }) });
  const utcDay = new Date().toISOString().slice(0, 10);
  for (let id = 1; id <= 2; ++id) {
    const evidence = input(id, -10, id, key(A));
    evidence.dealSummary.deals = evidence.dealSummary.deals.map(deal => ({ ...deal, time: utcDay + deal.time.slice(10) }));
    await journal.ingest(buildRiskAccountingBatch(evidence));
  }
  const projection = await journal.project({ accountKey: key(A), scope: 'live', currency: 'USD', utcDay });
  const [record] = projection.strategyStops;
  const [strategy, symbol, setupTimeframe] = record.route;
  expect(record).toMatchObject({ stopped: true, consecutiveLossCount: 2 });
  expect(projection.finalizedLifecycleLossUtcDay).toBe(20);
  profile.toRuntimeSettings.mockReturnValueOnce({ ...profile.toRuntimeSettings(), strategyDailyStop: policy });
  clock.resolveTradingDay.mockReturnValueOnce({ tradingDay: record.tradingDay });
  audit.REASON.STRATEGY_DAILY_STOP_ACTIVE = 'STRATEGY_DAILY_STOP_ACTIVE';
  accounting.evaluateEntry.mockResolvedValueOnce({ blocked: false, sourceCoverageVerified: true, projection });
  const result = await risk.validateTrade({ ...signal, strategy, symbol, setupTimeframe }, A, { tradingEnabled: true });
  expect(result).toMatchObject({ allowed: false, reasonCode: 'STRATEGY_DAILY_STOP_ACTIVE' });
  expect(clock.recordBlockedEntry).toHaveBeenCalledWith(expect.objectContaining({ scope: 'live', strategy, symbol, record }));
});

test.each([[5, true], [80, false]])('signed Demo coverage with a %s loss follows the normal risk gate', async (loss, allowed) => {
  const Datastore = require('nedb-promises');
  const { generateKeyPairSync, sign } = require('node:crypto');
  const { stableStringify } = require('../src/services/backtestDataQualityService');
  const { VERSION } = require('../src/services/riskAccountingCoverage');
  const { buildRiskAccountingBatch } = require('../src/services/riskAccountingJournal');
  const { RiskAccountingService } = jest.requireActual('../src/services/riskAccountingService');
  const { input } = require('./helpers/riskAccountingFixtures');
  const [tradesStore, paperTradesStore, claimsStore, journalStore] = Array.from({ length: 4 },
    () => Datastore.create({ inMemoryOnly: true }));
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  let envelope;
  const service = new RiskAccountingService({ tradesStore, paperTradesStore, claimsStore, journalStore,
    coveragePublicKey: publicKey, coverageProvider: async () => envelope });
  const now = new Date();
  const at = now.getTime();
  const midnight = Date.parse(now.toISOString().slice(0, 10) + 'T00:00:00Z');
  const evidence = input(1, -loss, 1, key(A));
  evidence.scope = 'paper';
  evidence.dealSummary.deals[0].time = new Date(midnight - 1000).toISOString();
  evidence.dealSummary.deals[1].time = new Date(Math.max(midnight, at - 2000)).toISOString();
  await service.journal.ingest(buildRiskAccountingBatch(evidence));
  const projection = await service.projectAccount({ scope: 'paper', accountInfo: A, now });
  const receipt = { version: VERSION, scope: 'paper', accountKey: key(A), currency: 'USD',
    journalRevision: projection.journalRevision, journalSha256: projection.journalSha256,
    clockContractSha256: 'a'.repeat(64), brokerUniverseSha256: 'b'.repeat(64),
    localInventorySha256: 'c'.repeat(64), cutoverSha256: 'd'.repeat(64),
    historyFromMs: midnight - 172800000, historyThroughMs: at - 1000, issuedAtMs: at, expiresAtMs: at + 60000 };
  envelope = { receipt, signature: sign(null, Buffer.from(stableStringify(receipt)), privateKey).toString('base64') };
  accounting.evaluateEntry.mockImplementationOnce(args => service.evaluateEntry(args));
  const decision = await risk.validateTrade({ ...signal, sl: 1.095 }, A, { scope: 'paper', tradingEnabled: true });
  expect([decision.allowed, decision.reason ?? null]).toEqual(allowed ? [true, 'All risk checks passed']
    : [false, expect.stringContaining('80.00 >= 50.00')]);
});
