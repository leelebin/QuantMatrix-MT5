// Real embedded-store CAS in memory; all broker methods are synthetic mocks.
const Datastore = require('nedb-promises');
const { PositionCloseCoordinator, isAppliedPartialCloseResult } = require('../src/services/positionCloseCoordinator');
const { buildTradeAccountFields } = require('../src/utils/tradeAccountIdentity');
const { buildCloseOwnershipProof } = require('../src/utils/closeOwnershipContract');
const { RiskAccountingService } = require('../src/services/riskAccountingService');
const { policy, fixtureClock } = require('./helpers/riskAccountingFixtures');

const account = { login: 12345, server: 'Fixture-Demo', tradeMode: 0, isHedging: true, marginMode: 2, currency: 'USD' };
const accountKey = buildTradeAccountFields(account).accountKey;
const entry = { id: '9001', orderId: '8001', positionId: '7001', symbol: 'US30.test', entryName: 'IN',
  typeName: 'BUY', volume: 0.5, price: 100, profit: 0, commission: -0.2, swap: 0, fee: 0,
  time: '2026-09-19T00:00:00.000Z' };
const exit = { ...entry, id: '9002', orderId: '8002', entryName: 'OUT', typeName: 'SELL', volume: 0.2,
  price: 102, profit: 0.4, commission: -0.1, time: '2026-09-19T00:01:00.000Z' };
const summary = (rows) => ({ deals: structuredClone(rows), queryReceipt: {
  version: 'mt5_position_deals_account_bound_v1', positionId: '7001', accountKey, accountVerified: true, hedgingVerified: true,
} });

async function setup(scope = 'live') {
  const stores = [Datastore.create({ inMemoryOnly: true }), Datastore.create({ inMemoryOnly: true })];
  const positionsStore = stores[scope === 'live' ? 0 : 1];
  const claimsStore = Datastore.create({ inMemoryOnly: true });
  const position = { _id: 'local-1', status: 'OPEN', accountKey, mt5PositionId: '7001',
    symbol: 'US30', brokerSymbol: 'US30.test', type: 'BUY', lotSize: 0.5, actualFilledVolume: 0.5,
    fillVolumeSource: 'EXACT_POSITION_ENTRY_DEALS', mt5EntryDealId: '9001', mt5OrderId: '8001',
    brokerMagic: 202400, executionIntentToken: 'fixture-entry', strategy: 'FIXTURE', setupTimeframe: '5m', plannedRiskAmount: 5 };
  await positionsStore.insert(position);
  const inventory = { id: '7001', symbol: 'US30.test', type: 'BUY', volume: 0.3, magic: 202400, comment: 'fixture-entry' };
  const finality = { version: 'mt5_exact_close_order_finality_v1', orderId: '8002', positionId: '7001', symbol: 'US30.test',
    accountKey, accountVerified: true, hedgingVerified: true, activeQueryComplete: true, historyQueryComplete: true,
    terminal: true, reasonCode: null, activeBefore: [], activeAfter: [], history: [{ orderId: '8002', positionId: '7001',
      symbol: 'US30.test', type: 'SELL', state: 4, stateName: 'FILLED', volumeInitial: 0.2, volumeCurrent: 0 }] };
  const broker = {
    getAccountInfo: jest.fn(async () => ({ ...account })), ensurePaperTradingAccount: jest.fn(),
    preparePositionClose: jest.fn(async (pos) => buildCloseOwnershipProof(pos, account, [{ ...inventory, volume: 0.5 }], account)),
    partialClosePosition: jest.fn(async () => ({ orderId: '8002', retcode: 10009, brokerAccepted: true })),
    getPositionDealSummary: jest.fn(async () => summary(broker.partialClosePosition.mock.calls.length ? [entry, exit] : [entry])),
    getPositions: jest.fn(async () => [{ ...inventory }]), getOrderFinality: jest.fn(async () => structuredClone(finality)),
  };
  const journalStore = Datastore.create({ inMemoryOnly: true });
  const tradesStore = Datastore.create({ inMemoryOnly: true });
  const paperTradesStore = Datastore.create({ inMemoryOnly: true });
  const policyProvider = jest.fn(async () => ({ ...policy }));
  const accounting = new RiskAccountingService({ tradesStore, paperTradesStore, claimsStore, journalStore,
    accountProvider: async () => broker.getAccountInfo(), policyProvider, resolveDealClock: fixtureClock });
  const options = { scope, positionsStore, allPositionStores: stores, claimsStore, broker, accounting };
  const coordinator = new PositionCloseCoordinator(options);
  return { ...options, stores, position, inventory, finality, coordinator, journalStore, tradesStore, paperTradesStore, policyProvider,
    restart: () => new PositionCloseCoordinator(options),
    read: () => positionsStore.findOne({ _id: 'local-1' }),
    claim: () => claimsStore.findOne({ positionDbId: 'local-1' }) };
}
const request = (s, trigger = { source: 'trailing', index: 0 }) => s.coordinator.requestPartial('local-1', 0.2, trigger);
const projectCash = (s) => s.accounting.journal.project({ accountKey, scope: s.scope, currency: 'USD', utcDay: '2026-09-19' });
afterEach(() => jest.restoreAllMocks());

test.each(['live', 'paper'])('%s production factory wires the real scoped accounting adapter in isolated stores', async (scope) => {
  const s = await setup(scope);
  const getScopedService = jest.fn(() => s.broker);
  try {
    await jest.isolateModulesAsync(async () => {
      jest.doMock('../src/config/db', () => ({ positionsDb: s.stores[0], paperPositionsDb: s.stores[1],
        positionCloseClaimsDb: s.claimsStore, tradesDb: s.tradesStore, tradeLogDb: s.paperTradesStore,
        riskAccountingJournalDb: s.journalStore }));
      jest.doMock('../src/services/mt5Service', () => ({ getScopedService }));
      jest.doMock('../src/models/RiskProfile', () => ({ getActive: async () => ({ strategyDailyStop: policy }) }));
      const { getPositionCloseCoordinator } = require('../src/services/positionCloseCoordinator');
      const wired = getPositionCloseCoordinator(scope, s.broker);
      expect(wired).toBe(getPositionCloseCoordinator(scope, s.broker));
      expect(await wired.requestPartial('local-1', 0.2, { source: 'trailing', index: 0 })).toMatchObject({ success: true });
    });
    expect(getScopedService).toHaveBeenCalledWith(scope);
    expect((await s.claim()).riskAccountingOutbox.items[0].state).toBe('DELIVERED');
    expect((await s.journalStore.findOne({})).revision).toBe(1);
    expect((await projectCash(s)).unresolved).toContain('UNVERIFIED_DEAL_CLOCK');
  } finally {
    jest.dontMock('../src/config/db'); jest.dontMock('../src/services/mt5Service'); jest.dontMock('../src/models/RiskProfile');
  }
});

test.each(['live', 'paper'].flatMap((scope) => ['currency', 'policy'].map((failure) => [scope, failure])))(
  '%s missing pre-send %s leaves no broker send or accounting intent', async (scope, failure) => {
    const s = await setup(scope);
    if (failure === 'currency') s.broker.getAccountInfo.mockResolvedValue({ ...account, currency: null });
    else s.policyProvider.mockResolvedValue(undefined);
    expect(await request(s)).toMatchObject({ success: false, status: 'NOT_SUBMITTED', orderSendAttempted: false });
    expect(s.broker.partialClosePosition).not.toHaveBeenCalled();
    expect((await s.claim()).riskAccountingOutbox).toBeUndefined();
    expect((await s.read()).lotSize).toBe(0.5);
  }
);

test.each(['before-source-commit', 'after-source-commit', 'after-receiver-commit'])(
  '%s failure keeps quantity blocked; offline replay and fresh reconciliation apply exactly once', async (failure) => {
    const s = await setup();
    if (failure === 'after-receiver-commit') {
      const ingest = s.accounting.journal.ingest.bind(s.accounting.journal);
      jest.spyOn(s.accounting.journal, 'ingest').mockImplementationOnce(async (...args) => {
        await ingest(...args); throw Error('fixture lost receiver acknowledgement');
      });
    } else {
      const update = s.claimsStore.update.bind(s.claimsStore); let failOnce = true;
      jest.spyOn(s.claimsStore, 'update').mockImplementation(async (query, change, ...args) => {
        if (change.$set?.state === 'VERIFIED' && failOnce) {
          failOnce = false;
          if (failure === 'after-source-commit') await update(query, change, ...args);
          throw Error('fixture source commit failure');
        }
        return update(query, change, ...args);
      });
    }
    expect(await request(s)).toMatchObject({ success: false, reconciliationPending: true });
    expect(await s.read()).toMatchObject({ lotSize: 0.5, status: 'RECONCILIATION_PENDING' });
    const source = await s.claim();
    if (failure === 'before-source-commit') {
      expect(source.state).toBe('SUBMITTED'); expect(source.riskAccountingOutbox).toBeUndefined();
    } else {
      expect(source.state).toBe('VERIFIED'); expect(source.riskAccountingOutbox.items[0].state).toBe('PENDING');
      s.broker.getAccountInfo.mockClear(); s.broker.getPositionDealSummary.mockClear();
      await s.accounting.drain();
      expect(s.broker.getAccountInfo).not.toHaveBeenCalled(); expect(s.broker.getPositionDealSummary).not.toHaveBeenCalled();
      expect((await projectCash(s)).cashNetUtcDay).toBeCloseTo(0.1);
      s.broker.getAccountInfo.mockRejectedValueOnce(Error('fixture offline'));
      expect(await s.restart().reconcilePosition('local-1')).toMatchObject({ success: false });
      expect((await s.read()).lotSize).toBe(0.5);
    }
    expect(await s.restart().reconcilePosition('local-1')).toMatchObject({ success: true, applied: true });
    expect(await s.restart().reconcilePosition('local-1')).toMatchObject({ success: true, idempotent: true });
    expect((await s.read()).lotSize).toBe(0.3);
    expect((await s.journalStore.findOne({})).revision).toBe(1);
    expect((await s.claim()).riskAccountingOutbox.items[0].state).toBe('DELIVERED');
    expect(s.broker.partialClosePosition).toHaveBeenCalledTimes(1);
  }
);

test.each(['live', 'paper'])('%s final settlement can arrive before an orphan pending partial without double money', async (scope) => {
  const s = await setup(scope);
  jest.spyOn(s.accounting, 'replayPartial').mockRejectedValueOnce(Error('fixture interruption before delivery'));
  expect(await request(s)).toMatchObject({ success: false });
  const claim = await s.claim();
  expect(claim.riskAccountingOutbox.items[0].state).toBe('PENDING');
  const finalExit = { ...exit, id: '9003', orderId: '8003', volume: 0.3, profit: -1.2,
    time: '2026-09-19T00:02:00.000Z' };
  const deals = [entry, exit, finalExit];
  const net = deals.reduce((sum, d) => sum + d.profit + d.commission + d.swap + d.fee, 0);
  const store = scope === 'paper' ? s.paperTradesStore : s.tradesStore;
  await store.insert({ _id: 'final-ledger', positionDbId: s.position._id, accountKey, mt5PositionId: '7001', status: 'OPEN' });
  expect(await s.accounting.commitClosed({ scope, position: s.position, dealSummary: summary(deals),
    patch: { status: 'CLOSED', profitLoss: net } })).toBe(1);
  await s.positionsStore.remove({ _id: s.position._id });
  s.broker.getAccountInfo.mockClear(); s.broker.getPositionDealSummary.mockClear();
  await s.accounting.drain(); await s.accounting.drain();
  expect(s.broker.getAccountInfo).not.toHaveBeenCalled(); expect(s.broker.getPositionDealSummary).not.toHaveBeenCalled();
  expect(await projectCash(s)).toMatchObject({ finalizedLifecycleLossUtcDay: -net, unresolved: [] });
  expect((await projectCash(s)).cashNetUtcDay).toBeCloseTo(net);
  expect((await s.journalStore.findOne({})).revision).toBe(2);
  expect((await s.claim()).riskAccountingOutbox.items[0].state).toBe('DELIVERED');
});

test('legacy applied partial source cannot authorize another trigger or invent delivery evidence', async () => {
  const s = await setup(); await request(s); const claim = await s.claim();
  await s.claimsStore.update({ _id: claim._id }, { $unset: { riskAccountingOutbox: true } });
  expect(await s.restart().requestPartial('local-1', 0.1, { source: 'trailing', index: 1 }))
    .toMatchObject({ code: 'RISK_ACCOUNTING_LEGACY_PARTIAL_REQUIRES_REVIEW' });
  expect(s.broker.partialClosePosition).toHaveBeenCalledTimes(1);
});

test.each(['live', 'paper'])('%s applies only confirmed OUT, once, with immutable original entry volume', async (scope) => {
  const s = await setup(scope);
  expect(await request(s)).toMatchObject({ success: true, applied: true, status: 'CONFIRMED_REMAINDER',
    receipt: { actualClosedVolume: 0.2, remainingVolume: 0.3 } });
  expect(await s.read()).toMatchObject({ status: 'OPEN', lotSize: 0.3, actualFilledVolume: 0.5,
    closeSubmissionState: 'NOT_SUBMITTED', partialsExecutedIndices: [0], partialCloseCompletedKeys: ['trailing:0'] });
  expect((await s.claim()).completedReceipts).toHaveLength(1);
  expect(await request(s)).toMatchObject({ code: 'PARTIAL_COORDINATOR_TRIGGER_ALREADY_APPLIED' });
  expect(s.broker.partialClosePosition).toHaveBeenCalledTimes(1);
  expect(s.broker.partialClosePosition.mock.calls[0][2].expectedOwnership.volume).toBe(0.5);
  expect(s.broker.ensurePaperTradingAccount).toHaveBeenCalledTimes(scope === 'paper' ? 1 : 0);
});

test('trade-management trigger persists its own once-only marker', async () => {
  const s = await setup(); await request(s, { source: 'trade_management' });
  expect(await s.read()).toMatchObject({ partialCloseCompletedKeys: ['trade_management:partial'] });
  expect((await s.read()).partialsExecutedIndices).toBeUndefined();
  expect((await s.claim()).riskAccountingOutbox.items[0].state).toBe('DELIVERED');
  expect(await projectCash(s)).toMatchObject({ finalizedLifecycleLossUtcDay: 0, unresolved: ['OPEN_LIFECYCLE_CASH_NOT_FINAL_LOSS'] });
});

test('accepted but active order cannot decrement local quantity or unlock management', async () => {
  const s = await setup(); s.finality.terminal = false;
  expect(await request(s)).toMatchObject({ success: false, reconciliationPending: true });
  expect(await s.read()).toMatchObject({ lotSize: 0.5, status: 'RECONCILIATION_PENDING', closeSubmissionState: 'SUBMITTED' });
  await s.restart().requestPartial('local-1', 0.2, { source: 'trailing', index: 0 });
  expect(s.broker.partialClosePosition).toHaveBeenCalledTimes(1);
});

test('underfilled terminal order applies actual quantity but remains pending review, without retry', async () => {
  const s = await setup();
  s.broker.getPositionDealSummary.mockImplementation(async () => summary(s.broker.partialClosePosition.mock.calls.length
    ? [entry, { ...exit, volume: 0.1 }] : [entry]));
  s.inventory.volume = 0.4;
  Object.assign(s.finality.history[0], { state: 2, stateName: 'CANCELED', volumeCurrent: 0.1 });
  expect(await request(s)).toMatchObject({ success: false, applied: true, status: 'PARTIAL_REVIEW',
    receipt: { actualClosedVolume: 0.1, remainingVolume: 0.4, requestedSatisfied: false } });
  expect(await s.read()).toMatchObject({ lotSize: 0.4, status: 'RECONCILIATION_PENDING', actualFilledVolume: 0.5 });
  expect((await s.claim()).riskAccountingOutbox.items[0].state).toBe('DELIVERED');
  expect(await projectCash(s)).toMatchObject({ finalizedLifecycleLossUtcDay: 0, unresolved: ['OPEN_LIFECYCLE_CASH_NOT_FINAL_LOSS'] });
  expect((await s.read()).partialsExecutedIndices).toBeUndefined();
  await s.restart().requestPartial('local-1', 0.2, { source: 'trailing', index: 0 });
  expect((await s.read()).lotSize).toBe(0.4);
  expect(s.broker.partialClosePosition).toHaveBeenCalledTimes(1);
});

test('unknown timeout without exact order ID never queries another order or resends after restart', async () => {
  const s = await setup(); s.broker.partialClosePosition.mockRejectedValue(new Error('fixture timeout'));
  expect(await request(s)).toMatchObject({ code: 'PARTIAL_COORDINATOR_EXACT_ORDER_UNAVAILABLE' });
  expect(await s.read()).toMatchObject({ status: 'RECONCILIATION_PENDING', lotSize: 0.5, closeSubmissionState: 'UNKNOWN' });
  await s.restart().requestPartial('local-1', 0.2, { source: 'trailing', index: 0 });
  expect(s.broker.partialClosePosition).toHaveBeenCalledTimes(1);
  expect(s.broker.getOrderFinality).not.toHaveBeenCalled();
});

test.each([10008, 10010])('retcode %s is not a substitute for deal evidence', async (retcode) => {
  const s = await setup(); s.broker.partialClosePosition.mockResolvedValue({ retcode, orderId: '8002' });
  s.broker.getPositionDealSummary.mockImplementation(async () => s.broker.partialClosePosition.mock.calls.length ? null : summary([entry]));
  expect(await request(s)).toMatchObject({ success: false });
  expect((await s.read()).lotSize).toBe(0.5);
});

test('definite native pre-send rejection can release only this request', async () => {
  const s = await setup(); s.broker.partialClosePosition.mockRejectedValue(Object.assign(new Error('fixture'),
    { code: 'CLOSE_OWNERSHIP_PARTIAL_GRID_INVALID', orderSendAttempted: false }));
  expect(await request(s)).toMatchObject({ status: 'NOT_SUBMITTED', orderSendAttempted: false });
  expect(await s.read()).toMatchObject({ status: 'OPEN', lotSize: 0.5, closeSubmissionState: 'NOT_SUBMITTED' });
  expect((await s.claim()).state).toBe('NOT_SUBMITTED');
});

test('missing confirmed entry anchor is rejected before sending', async () => {
  const s = await setup(); await s.positionsStore.update({ _id: 'local-1' }, { $unset: { fillVolumeSource: true } });
  expect(await request(s)).toMatchObject({ status: 'NOT_SUBMITTED', code: 'BROKER_ENTRY_VOLUME_ANCHOR_UNAVAILABLE' });
  expect(s.broker.partialClosePosition).not.toHaveBeenCalled();
  expect((await s.read()).lotSize).toBe(0.5);
});

test('account switching during reconciliation cannot apply quantity', async () => {
  const s = await setup(); s.broker.getAccountInfo.mockResolvedValueOnce(account).mockResolvedValue({ ...account, login: 99999 });
  expect(await request(s)).toMatchObject({ success: false });
  expect((await s.read()).lotSize).toBe(0.5);
});

test('duplicate owner across live/paper stores rejects before submission', async () => {
  const s = await setup(); await s.stores[1].insert({ ...s.position, _id: 'shadow-owner' });
  expect(await request(s)).toMatchObject({ code: 'PARTIAL_COORDINATOR_AMBIGUOUS_LOCAL_OWNER' });
  expect(s.broker.preparePositionClose).not.toHaveBeenCalled();
  expect(s.broker.partialClosePosition).not.toHaveBeenCalled();
});

test.each(['SUBMITTING', 'SUBMITTED', 'UNKNOWN'])('existing full-close %s claim blocks partial submission', async (state) => {
  const s = await setup(); await s.positionsStore.update({ _id: 'local-1' }, { $set: { closeSubmissionState: state } });
  expect(await request(s)).toMatchObject({ code: 'PARTIAL_COORDINATOR_CLOSE_ALREADY_PENDING' });
  expect(s.broker.partialClosePosition).not.toHaveBeenCalled();
});

test('concurrent competing callbacks have a single owner; busy caller cannot consume another receipt', async () => {
  const s = await setup();
  const results = await Promise.all([request(s), request(s, { source: 'trade_management' })]);
  expect(results.filter((r) => r.success)).toHaveLength(1);
  expect(results.find((r) => !r.success).code).toBe('PARTIAL_COORDINATOR_BUSY');
  expect(s.broker.partialClosePosition).toHaveBeenCalledTimes(1);
});

test('two coordinator instances share a durable single-writer store claim', async () => {
  const s = await setup();
  await Promise.all([request(s), s.restart().requestPartial('local-1', 0.2, { source: 'trailing', index: 0 })]);
  expect(s.broker.partialClosePosition).toHaveBeenCalledTimes(1);
});

test('crash after local quantity apply but before global completion cannot apply twice', async () => {
  const s = await setup(); await request(s);
  const claim = await s.claim(); await s.claimsStore.update({ _id: claim._id }, { $set: { state: 'VERIFIED' } });
  s.broker.getPositionDealSummary.mockClear();
  expect(await s.restart().reconcilePosition('local-1')).toMatchObject({ success: true, idempotent: true });
  expect((await s.read()).lotSize).toBe(0.3);
  expect(s.broker.getPositionDealSummary).not.toHaveBeenCalled();
  expect(s.broker.partialClosePosition).toHaveBeenCalledTimes(1);
});

test('local persistence failure before send leaves durable pending intent without sending', async () => {
  const s = await setup(); const original = s.positionsStore.update.bind(s.positionsStore);
  jest.spyOn(s.positionsStore, 'update').mockImplementation((query, update, ...args) =>
    update.$set?.closeSubmissionState === 'SUBMITTING' ? Promise.resolve(0) : original(query, update, ...args));
  expect(await request(s)).toMatchObject({ code: 'PARTIAL_COORDINATOR_PRE_SEND_PERSISTENCE_FAILED' });
  expect((await s.claim()).state).toBe('SUBMITTING');
  expect(s.broker.partialClosePosition).not.toHaveBeenCalled();
  await s.restart().reconcilePosition('local-1');
  expect(s.broker.partialClosePosition).not.toHaveBeenCalled();
});

test('foreign stop that closes lifecycle hands off to settlement without applying planned partial', async () => {
  const s = await setup();
  s.broker.getPositionDealSummary.mockImplementation(async () => summary(s.broker.partialClosePosition.mock.calls.length
    ? [entry, exit, { ...exit, id: '9003', orderId: '8003', volume: 0.3, time: '2026-09-19T00:02:00.000Z' }] : [entry]));
  s.broker.getPositions.mockResolvedValue([]);
  expect(await request(s)).toMatchObject({ success: false, status: 'CLOSED_SETTLEMENT_PENDING' });
  expect((await s.read()).lotSize).toBe(0.5);
  expect((await s.read()).status).toBe('RECONCILIATION_PENDING');
});

test.each([{ type: 'SELL' }, { brokerSymbol: 'OTHER' }, { actualFilledVolume: 0.6 }, { lotSize: 0.4 },
  { strategy: 'OTHER' }, { setupTimeframe: '15m' }, { plannedRiskAmount: 99 }])(
  'changed local identity %j cannot consume the frozen receipt on restart', async (change) => {
    const s = await setup(); s.finality.terminal = false; await request(s);
    await s.positionsStore.update({ _id: 'local-1' }, { $set: change });
    s.finality.terminal = true;
    expect(await s.restart().reconcilePosition('local-1')).toMatchObject({ code: 'PARTIAL_COORDINATOR_FROZEN_IDENTITY_CHANGED' });
    expect((await s.read()).lotSize).toBe(change.lotSize || 0.5);
    expect(s.broker.partialClosePosition).toHaveBeenCalledTimes(1);
  }
);

test('identity changed while broker evidence is in flight cannot win the local apply CAS', async () => {
  const s = await setup();
  s.broker.getPositions.mockImplementation(async () => {
    await s.positionsStore.update({ _id: 'local-1' }, { $set: { type: 'SELL' } });
    return [s.inventory];
  });
  expect(await request(s)).toMatchObject({ code: 'PARTIAL_COORDINATOR_APPLY_UNCONFIRMED' });
  expect(await s.read()).toMatchObject({ lotSize: 0.5, type: 'SELL', status: 'RECONCILIATION_PENDING' });
});

test('tampered local applied receipt cannot complete a surviving global claim', async () => {
  const s = await setup(); await request(s);
  await s.positionsStore.update({ _id: 'local-1' }, { $set: { 'lastPartialCloseReceipt.remainingVolume': 0.4 } });
  expect(await s.restart().reconcilePosition('local-1')).toMatchObject({ code: 'PARTIAL_COORDINATOR_APPLIED_RECEIPT_MISMATCH' });
});

test('global receipt persistence failure never applies quantity or automatically resends', async () => {
  const s = await setup(); const original = s.claimsStore.update.bind(s.claimsStore);
  jest.spyOn(s.claimsStore, 'update').mockImplementation((query, update, ...args) =>
    update.$set?.state === 'SUBMITTED' ? Promise.resolve(0) : original(query, update, ...args));
  expect(await request(s)).toMatchObject({ code: 'PARTIAL_COORDINATOR_SEND_RECEIPT_NOT_PERSISTED' });
  expect((await s.read()).lotSize).toBe(0.5);
  expect(await s.restart().reconcilePosition('local-1')).toMatchObject({ code: 'PARTIAL_COORDINATOR_EXACT_ORDER_UNAVAILABLE' });
  await s.restart().requestPartial('local-1', 0.2, { source: 'trailing', index: 0 });
  expect(s.broker.partialClosePosition).toHaveBeenCalledTimes(1);
});

test('receipt consumer requires its own action, before volume and conserved remaining volume', async () => {
  const s = await setup(); const result = await request(s);
  expect(isAppliedPartialCloseResult(result, s.position, 0.2, 'trailing:0')).toBe(true);
  expect(isAppliedPartialCloseResult(result, s.position, 0.2, 'trade_management:partial')).toBe(false);
  expect(isAppliedPartialCloseResult(result, { ...s.position, lotSize: 0.4 }, 0.2, 'trailing:0')).toBe(false);
  expect(isAppliedPartialCloseResult({ ...result, receipt: { ...result.receipt, remainingVolume: 0.4 } },
    s.position, 0.2, 'trailing:0')).toBe(false);
});

test('a second owner appearing while pending prevents receipt application', async () => {
  const s = await setup(); s.finality.terminal = false; await request(s);
  await s.stores[1].insert({ ...s.position, _id: 'late-shadow-owner' });
  s.finality.terminal = true;
  expect(await s.restart().reconcilePosition('local-1')).toMatchObject({ code: 'PARTIAL_COORDINATOR_AMBIGUOUS_LOCAL_OWNER' });
  expect((await s.read()).lotSize).toBe(0.5);
  expect(s.broker.partialClosePosition).toHaveBeenCalledTimes(1);
});

test('actual failure between local apply and claim completion recovers both quantity and audit exactly once', async () => {
  const s = await setup(); const original = s.claimsStore.update.bind(s.claimsStore);
  let failCompletion = true;
  jest.spyOn(s.claimsStore, 'update').mockImplementation((query, update, ...args) => {
    if (update.$set?.state === 'APPLIED' && failCompletion) {
      failCompletion = false; return Promise.reject(new Error('fixture crash before global completion'));
    }
    return original(query, update, ...args);
  });
  expect(await request(s)).toMatchObject({ success: false });
  expect((await s.read()).lotSize).toBe(0.3);
  expect((await s.claim()).state).toBe('VERIFIED');
  expect((await s.claim()).completedReceipts).toBeUndefined();
  expect(await s.restart().reconcilePosition('local-1')).toMatchObject({ applied: true, idempotent: true });
  await s.restart().reconcilePosition('local-1');
  expect((await s.claim()).completedReceipts).toHaveLength(1);
  expect((await s.read()).lotSize).toBe(0.3);
  expect(s.broker.partialClosePosition).toHaveBeenCalledTimes(1);
});

test('a later different trigger keeps the first request evidence and uses the actual residual volume', async () => {
  const s = await setup(); await request(s);
  s.policyProvider.mockResolvedValue({ ...policy, consecutiveLossesToStop: 99 });
  const secondExit = { ...exit, id: '9003', orderId: '8003', volume: 0.1, time: '2026-09-19T00:02:00.000Z' };
  s.broker.preparePositionClose.mockImplementation(async (pos) =>
    buildCloseOwnershipProof(pos, account, [{ ...s.inventory, volume: 0.3 }], account));
  s.broker.partialClosePosition.mockResolvedValue({ orderId: '8003', retcode: 10009, brokerAccepted: true });
  s.broker.getPositionDealSummary.mockImplementation(async () => summary(
    s.broker.partialClosePosition.mock.calls.length === 1 ? [entry, exit] : [entry, exit, secondExit]));
  s.inventory.volume = 0.2;
  s.finality.orderId = '8003'; Object.assign(s.finality.history[0], { orderId: '8003', volumeInitial: 0.1 });
  expect(await s.restart().requestPartial('local-1', 0.1, { source: 'trailing', index: 1 })).toMatchObject({ success: true });
  const claim = await s.claim();
  expect(claim.completedReceipts).toHaveLength(2);
  expect(claim.completedReceipts[0].beforeSummary.deals).toHaveLength(1);
  expect(claim.completedReceipts[0].verificationEvidence.afterSummary.deals).toHaveLength(2);
  expect(claim.completedReceipts[1].beforeSummary.deals).toHaveLength(2);
  expect(claim.completedReceipts[1].verificationEvidence.afterSummary.deals).toHaveLength(3);
  expect(claim.completedReceipts.map((receipt) => receipt.ownership.volume)).toEqual([0.5, 0.3]);
  expect(await s.read()).toMatchObject({ actualFilledVolume: 0.5, partialsExecutedIndices: [0, 1] });
  expect((await s.read()).lotSize).toBeCloseTo(0.2, 8);
  expect(s.broker.partialClosePosition).toHaveBeenCalledTimes(2);
  expect(claim.riskAccountingOutbox.items).toHaveLength(2);
  expect(claim.riskAccountingOutbox.items.every((item) => item.state === 'DELIVERED')).toBe(true);
  const finalExit = { ...exit, id: '9004', orderId: '8004', volume: 0.2, profit: -0.8, time: '2026-09-19T00:03:00.000Z' };
  const deals = [entry, exit, secondExit, finalExit];
  const net = deals.reduce((sum, d) => sum + d.profit + d.commission + d.swap + d.fee, 0);
  await s.tradesStore.insert({ _id: 'final', positionDbId: s.position._id, accountKey, mt5PositionId: '7001', status: 'OPEN' });
  await s.accounting.commitClosed({ scope: 'live', position: await s.read(), dealSummary: summary(deals), patch: { status: 'CLOSED', profitLoss: net } });
  await s.accounting.drain();
  expect((await projectCash(s)).cashNetUtcDay).toBeCloseTo(net);
  expect((await projectCash(s)).finalizedLifecycleLossUtcDay).toBeCloseTo(-net);
  expect((await s.journalStore.findOne({})).revision).toBe(3);
  expect(s.policyProvider).toHaveBeenCalledTimes(1);
});
