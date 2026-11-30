const Datastore = require('nedb-promises');
const { RiskAccountingService } = require('../src/services/riskAccountingService');
const { policySha256 } = require('../src/services/riskAccountingJournal');
const {
  resolveEntryMode, buildLocalLedgerProjection, projectFromLocalLedger,
} = require('../src/services/riskLocalLedgerProjection');
const { buildTradeAccountFields } = require('../src/utils/tradeAccountIdentity');
const { policy } = require('./helpers/riskAccountingFixtures');

const liveAccount = { login: 51510001, server: 'Fixture-Live', tradeMode: 2, currency: 'USD' };
const accountKey = buildTradeAccountFields(liveAccount).accountKey;
const otherKey = buildTradeAccountFields({ ...liveAccount, login: 51510002 }).accountKey;
const NOW = new Date('2026-11-30T03:00:00.000Z'); // 11:00 Asia/Kuala_Lumpur

function closed(overrides = {}) {
  return { accountKey, status: 'CLOSED', strategy: 'XAUUSD_EMA50_PULLBACK_TREND_V1', symbol: 'XAUUSD',
    setupTimeframe: '15m', plannedRiskAmount: 10, profitLoss: -10, closedAt: new Date('2026-11-30T01:00:00.000Z'),
    mt5PositionId: String(Math.random()), ...overrides };
}

function makeService(stores, options = {}) {
  return new RiskAccountingService({ tradesStore: stores.live, paperTradesStore: stores.paper,
    claimsStore: stores.claims, journalStore: stores.journal,
    accountProvider: jest.fn(async () => ({ ...liveAccount })), policyProvider: jest.fn(async () => ({ ...policy })),
    ...options });
}

function makeStores() {
  return { live: Datastore.create({ inMemoryOnly: true }), paper: Datastore.create({ inMemoryOnly: true }),
    claims: Datastore.create({ inMemoryOnly: true }), journal: Datastore.create({ inMemoryOnly: true }) };
}

afterEach(() => { delete process.env.RISK_ACCOUNTING_ENTRY_MODE; });

describe('entry mode switch', () => {
  test.each([[undefined, 'strict'], ['', 'strict'], ['STRICT', 'strict'], ['local_ledger', 'local_ledger'],
    [' Local_Ledger ', 'local_ledger'], ['yes', 'strict']])('%p resolves to %s', (raw, expected) => {
    expect(resolveEntryMode(raw === undefined ? {} : { RISK_ACCOUNTING_ENTRY_MODE: raw })).toBe(expected);
  });
});

describe('local ledger projection', () => {
  test('sums only today\'s realized losses for the same account', () => {
    const projection = buildLocalLedgerProjection({ accountKey, scope: 'live', currency: 'USD', utcDay: '2026-11-30',
      policy, trades: [
        closed({ profitLoss: -12.5 }),
        closed({ profitLoss: 30 }),
        closed({ profitLoss: -7, closedAt: new Date('2026-11-29T23:00:00.000Z') }), // previous UTC day
        closed({ profitLoss: -99, accountKey: otherKey }),
        closed({ profitLoss: -50, status: 'OPEN' }),
      ] });
    expect(projection).toMatchObject({ accountKey, scope: 'live', currency: 'USD', utcDay: '2026-11-30',
      finalizedLifecycleLossUtcDay: 12.5, unresolved: [], internallyConsistent: true,
      sourceCoverageVerified: false, entryAuthorization: 'OPERATOR_LOCAL_LEDGER' });
  });

  test('two consecutive losses on one route in the KL trading day stop that route with the journal policy hash', () => {
    const projection = buildLocalLedgerProjection({ accountKey, scope: 'live', currency: 'USD', utcDay: '2026-11-30',
      policy, trades: [
        // 2026-11-29T20:00Z is already 2026-11-30 04:00 in Kuala Lumpur.
        closed({ profitLoss: -10, closedAt: new Date('2026-11-29T20:00:00.000Z') }),
        closed({ profitLoss: -10, closedAt: '2026-11-30T01:00:00.000Z' }),
        closed({ symbol: 'US30', strategy: 'US30_PROBABILITY_RANGE_SCALPER_V1', profitLoss: -10 }),
      ] });
    const xau = projection.strategyStops.find((row) => row.route[1] === 'XAUUSD');
    const us30 = projection.strategyStops.find((row) => row.route[1] === 'US30');
    expect(xau).toMatchObject({ route: ['XAUUSD_EMA50_PULLBACK_TREND_V1', 'XAUUSD', '15m'], tradingDay: '2026-11-30',
      consecutiveLossCount: 2, stopped: true, policySha256: policySha256(policy) });
    expect(us30).toMatchObject({ consecutiveLossCount: 1, stopped: false });
  });

  test('a win resets the consecutive-loss count', () => {
    const projection = buildLocalLedgerProjection({ accountKey, scope: 'live', currency: 'USD', utcDay: '2026-11-30',
      policy, trades: [
        closed({ profitLoss: -10, closedAt: new Date('2026-11-30T00:10:00.000Z') }),
        closed({ profitLoss: 15, closedAt: new Date('2026-11-30T00:20:00.000Z') }),
        closed({ profitLoss: -10, closedAt: new Date('2026-11-30T00:30:00.000Z') }),
      ] });
    expect(projection.strategyStops[0]).toMatchObject({ consecutiveLossCount: 1, stopped: false });
  });

  test.each([
    [{ profitLoss: null }, 'LOCAL_LEDGER_PNL_MISSING'],
    [{ closedAt: 'not-a-date' }, 'LOCAL_LEDGER_CLOSE_TIME_MISSING'],
  ])('ledger doubt %p fails closed', (overrides, code) => {
    const projection = buildLocalLedgerProjection({ accountKey, scope: 'live', currency: 'USD', utcDay: '2026-11-30',
      policy, trades: [closed(overrides)] });
    expect(projection).toMatchObject({ internallyConsistent: false, unresolved: [code], entryAuthorized: false });
  });

  test('an enabled but invalid daily-stop policy fails closed', () => {
    const projection = buildLocalLedgerProjection({ accountKey, scope: 'live', currency: 'USD', utcDay: '2026-11-30',
      policy: { ...policy, resetTimezone: 'Mars/Olympus' }, trades: [] });
    expect(projection.unresolved).toEqual(['LOCAL_LEDGER_POLICY_INVALID']);
  });

  test('store query finds Date and ISO-string closedAt rows inside the window only', async () => {
    const store = Datastore.create({ inMemoryOnly: true });
    await store.insert([
      closed({ profitLoss: -3, closedAt: new Date('2026-11-30T02:00:00.000Z') }),
      closed({ profitLoss: -4, closedAt: '2026-11-30T02:30:00.000Z' }),
      closed({ profitLoss: -500, closedAt: new Date('2026-11-20T02:00:00.000Z') }),
    ]);
    const projection = await projectFromLocalLedger({ store, accountKey, scope: 'live', currency: 'USD', now: NOW, policy });
    expect(projection.finalizedLifecycleLossUtcDay).toBe(7);
    expect(projection.internallyConsistent).toBe(true);
  });
});

test.each([
  ['missing', undefined],
  ['null', null],
  ['empty', ''],
  ['unparseable', 'yesterday-ish'],
])('store query: a closed trade with a %s close time blocks instead of being skipped', async (_label, closedAt) => {
  const store = Datastore.create({ inMemoryOnly: true });
  const damaged = closed({ profitLoss: -40 });
  if (closedAt === undefined) delete damaged.closedAt;
  else damaged.closedAt = closedAt;
  await store.insert([damaged, closed({ profitLoss: -3, closedAt: new Date('2026-11-30T02:00:00.000Z') })]);
  const projection = await projectFromLocalLedger({ store, accountKey, scope: 'live', currency: 'USD', now: NOW, policy });
  expect(projection).toMatchObject({ internallyConsistent: false, entryAuthorized: false,
    unresolved: ['LOCAL_LEDGER_CLOSE_TIME_MISSING'] });
});

test('store query: epoch-ms close times are counted and old closes are left out', async () => {
  const store = Datastore.create({ inMemoryOnly: true });
  await store.insert([
    closed({ profitLoss: -6, closedAt: Date.parse('2026-11-30T02:15:00.000Z') }),
    closed({ profitLoss: -500, closedAt: Date.parse('2026-10-01T02:00:00.000Z') }),
    closed({ profitLoss: -500, closedAt: new Date('2026-10-01T02:00:00.000Z') }),
  ]);
  const projection = await projectFromLocalLedger({ store, accountKey, scope: 'live', currency: 'USD', now: NOW, policy });
  expect(projection).toMatchObject({ finalizedLifecycleLossUtcDay: 6, internallyConsistent: true });
});

test('evaluateEntry blocks local_ledger entries when a closed trade has no close time', async () => {
  const stores = makeStores();
  const damaged = closed({ profitLoss: -40 });
  delete damaged.closedAt;
  await stores.live.insert(damaged);
  const result = await makeService(stores, { entryMode: 'local_ledger' })
    .evaluateEntry({ scope: 'live', accountInfo: liveAccount, now: NOW });
  expect(result).toMatchObject({ blocked: true, code: 'RISK_LOCAL_LEDGER_UNRESOLVED' });
});

describe('RiskAccountingService.evaluateEntry', () => {
  test('strict mode keeps blocking live entries exactly as before', async () => {
    const stores = makeStores();
    const result = await makeService(stores).evaluateEntry({ scope: 'live', accountInfo: liveAccount, now: NOW });
    expect(result).toMatchObject({ blocked: true, code: 'RISK_ACCOUNTING_UNAVAILABLE' });
    expect(result.operatorAuthorized).toBeUndefined();
  });

  test.each(['live', 'paper'])('%s local_ledger mode authorizes from the closed-trade ledger', async (scope) => {
    process.env.RISK_ACCOUNTING_ENTRY_MODE = 'local_ledger';
    const stores = makeStores();
    await stores[scope].insert(closed({ profitLoss: -20 }));
    const result = await makeService(stores).evaluateEntry({ scope, accountInfo: liveAccount, now: NOW });
    expect(result).toMatchObject({ blocked: false, operatorAuthorized: true, entryMode: 'local_ledger',
      sourceCoverageVerified: false, strictCode: 'RISK_ACCOUNTING_UNAVAILABLE',
      projection: { accountKey, scope, currency: 'USD', finalizedLifecycleLossUtcDay: 20, internallyConsistent: true } });
  });

  test('explicit policy from the risk gate is used for the daily-stop hash', async () => {
    const stores = makeStores();
    const service = makeService(stores, { entryMode: 'local_ledger' });
    const gatePolicy = { ...policy, consecutiveLossesToStop: 3 };
    const result = await service.evaluateEntry({ scope: 'live', accountInfo: liveAccount, now: NOW, policy: gatePolicy });
    expect(result.blocked).toBe(false);
    expect(service.policyProvider).not.toHaveBeenCalled();
    await stores.live.insert(closed());
    const again = await service.evaluateEntry({ scope: 'live', accountInfo: liveAccount, now: NOW, policy: gatePolicy });
    expect(again.projection.strategyStops[0].policySha256).toBe(policySha256(gatePolicy));
  });

  test('ledger doubt in local_ledger mode still blocks', async () => {
    const stores = makeStores();
    await stores.live.insert(closed({ profitLoss: 'n/a' }));
    const result = await makeService(stores, { entryMode: 'local_ledger' })
      .evaluateEntry({ scope: 'live', accountInfo: liveAccount, now: NOW });
    expect(result).toMatchObject({ blocked: true, code: 'RISK_LOCAL_LEDGER_UNRESOLVED' });
  });

  test('missing account currency in local_ledger mode still blocks', async () => {
    const result = await makeService(makeStores(), { entryMode: 'local_ledger' })
      .evaluateEntry({ scope: 'live', accountInfo: { ...liveAccount, currency: null }, now: NOW });
    expect(result).toMatchObject({ blocked: true, code: 'RISK_LOCAL_LEDGER_UNAVAILABLE' });
  });
});
