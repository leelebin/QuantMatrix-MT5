jest.mock('../src/services/riskAccountingService', () => require('./helpers/riskAccountingRuntimeMock').createRuntimeMock());
const mockPartialCoordinator = { requestPartial: jest.fn(), reconcilePosition: jest.fn() };
jest.mock('../src/services/positionCloseCoordinator', () => ({
  ...jest.requireActual('../src/services/positionCloseCoordinator'),
  getPositionCloseCoordinator: jest.fn(() => mockPartialCoordinator),
}));
jest.mock('../src/config/db', () => ({
  paperPositionsDb: {
    insert: jest.fn(),
    update: jest.fn(),
    findOne: jest.fn(),
    remove: jest.fn(),
    find: jest.fn(),
    count: jest.fn(),
  },
  tradeLogDb: {
    findOne: jest.fn(),
    insert: jest.fn(),
    update: jest.fn(),
    find: jest.fn(),
  },
  executionAuditDb: {
    insert: jest.fn(),
    find: jest.fn(),
  },
  riskProfilesDb: {
    find: jest.fn(),
    findOne: jest.fn(),
    insert: jest.fn(),
    update: jest.fn(),
    remove: jest.fn(),
    count: jest.fn(),
  },
  strategiesDb: {
    find: jest.fn(),
    findOne: jest.fn(),
    insert: jest.fn(),
    update: jest.fn(),
    count: jest.fn(),
  },
}));

jest.mock('../src/services/mt5Service', () => ({
  getPrice: jest.fn(),
  getCandles: jest.fn(),
  modifyPosition: jest.fn(),
  partialClosePosition: jest.fn(),
  closePosition: jest.fn(),
  getPositions: jest.fn(),
  getPositionDealSummary: jest.fn(),
  getDealsByOrder: jest.fn(),
  getAccountInfo: jest.fn(),
  getAccountModeName: jest.fn(),
  ensurePaperTradingAccount: jest.fn(),
  isConnected: jest.fn(),
  placeOrder: jest.fn(),
  preflightOrder: jest.fn(),
  isOrderAllowed: jest.fn(),
  getPreflightMessage: jest.fn(),
}));

jest.mock('../src/services/websocketService', () => ({
  broadcast: jest.fn(),
}));

jest.mock('../src/services/economicCalendarService', () => ({
  ensureCalendar: jest.fn(),
  isInBlackout: jest.fn(),
}));

jest.mock('../src/services/notificationService', () => ({
  notifyTradeOpened: jest.fn(),
  notifyTradeClosed: jest.fn(),
  notifySystem: jest.fn(),
}));

jest.mock('../src/services/riskManager', () => ({
  validateTrade: jest.fn(),
  recordLoss: jest.fn(),
  syncAccountState: jest.fn(),
}));

jest.mock('../src/services/strategyInstanceService', () => ({
  getStrategyInstance: jest.fn(),
}), { virtual: true });

jest.mock('../src/services/strategyEngine', () => ({
  strategies: {
    Breakout: {
      evaluateExit: jest.fn(),
    },
  },
  getStrategiesInfo: jest.fn(),
  analyzeAll: jest.fn(),
}), { virtual: true });

jest.mock('../src/models/TradeLog', () => ({
  logOpen: jest.fn(),
  logClose: jest.fn(),
  formatHoldingTime: jest.fn(() => '1h'),
}));

const { paperPositionsDb, tradeLogDb } = require('../src/config/db');
const mt5Service = require('../src/services/mt5Service');
const websocketService = require('../src/services/websocketService');
const economicCalendarService = require('../src/services/economicCalendarService');
const strategyEngine = require('../src/services/strategyEngine');
const { getStrategyInstance } = require('../src/services/strategyInstanceService');
const paperTradingService = require('../src/services/paperTradingService');
const { getPositionCloseCoordinator } = require('../src/services/positionCloseCoordinator');
const { buildTradeAccountFields } = require('../src/utils/tradeAccountIdentity');
const TradeLog = require('../src/models/TradeLog');
const ACCOUNT = Object.freeze({ login: 111, server: 'Fixture-Demo', tradeMode: 0, currency: 'USD', marginMode: 2, isHedging: true });
const FIELDS = buildTradeAccountFields(ACCOUNT, { scope: 'paper', identitySource: 'mt5_orphan_observation' });
const NATIVE = Object.freeze({ id: '7001', symbol: 'EURUSD', type: 'BUY', volume: .2, openPrice: 1.1,
  currentPrice: 1.101, stopLoss: 1.09, takeProfit: 1.12, comment: 'PT|Breakout|BUY|0.91', profit: 5 });
const NOW = new Date('2026-11-06T01:00:00Z');
beforeEach(() => {
  jest.clearAllMocks(); paperTradingService.identityReviewPositionIds = new Set();
  mt5Service.isConnected.mockReturnValue(true); mt5Service.getAccountInfo.mockResolvedValue({ ...ACCOUNT });
  mt5Service.getPositions.mockResolvedValue([{ ...NATIVE }]);
  mt5Service.getPrice.mockResolvedValue({ bid: 1.101, ask: 1.102, time: NOW.toISOString() });
  paperPositionsDb.find.mockResolvedValue([]); paperPositionsDb.update.mockResolvedValue(1);
  tradeLogDb.find.mockResolvedValue([]); tradeLogDb.findOne.mockResolvedValue(null); tradeLogDb.update.mockResolvedValue(1);
  mt5Service.getDealsByOrder.mockResolvedValue([]);
  paperPositionsDb.insert.mockImplementation(async row => ({ ...row, _id: 'adopted' }));
  TradeLog.logOpen.mockImplementation(async row => ({ ...row, _id: 'ledger', status: 'OPEN' }));
});
afterEach(() => jest.restoreAllMocks());
test('orphan position and ledger retain the same verified demo account snapshot', async () => {
  await paperTradingService._syncPaperPositions({ broadcast: false, now: NOW });
  const expected = { ...FIELDS, mt5PositionId: '7001' };
  expect(paperPositionsDb.insert).toHaveBeenCalledWith(expect.objectContaining(expected));
  expect(TradeLog.logOpen).toHaveBeenCalledWith(expect.objectContaining({ ...expected, positionDbId: 'adopted' }),
    { id: 'paper-adoption:' + FIELDS.accountKey + ':7001' });
  expect(mt5Service.getAccountInfo).toHaveBeenCalledTimes(2);
});
test.each([{}, { ...ACCOUNT, tradeMode: 2 }, { ...ACCOUNT, server: '' }, { ...ACCOUNT, currency: null },
  { ...ACCOUNT, accountKey: 'conflict' }])('unsafe paper snapshot %p cannot create position or ledger', async account => {
  mt5Service.getAccountInfo.mockResolvedValue(account);
  await expect(paperTradingService._syncPaperPositions({ broadcast: false, now: NOW }))
    .rejects.toMatchObject({ code: 'PAPER_SYNC_ACCOUNT_UNVERIFIED' });
  expect(paperPositionsDb.insert).not.toHaveBeenCalled(); expect(TradeLog.logOpen).not.toHaveBeenCalled();
});
test.each(['login', 'server', 'currency', 'tradeMode'])('account %s change around native read rejects before mutation', async field => {
  const other = { ...ACCOUNT, [field]: { login: 222, server: 'Other-Demo', currency: 'EUR', tradeMode: 2 }[field] };
  mt5Service.getAccountInfo.mockResolvedValueOnce(ACCOUNT).mockResolvedValueOnce(other);
  await expect(paperTradingService._syncPaperPositions({ broadcast: false, now: NOW })).rejects.toThrow();
  expect(paperPositionsDb.insert).not.toHaveBeenCalled(); expect(paperPositionsDb.update).not.toHaveBeenCalled();
});
test('same native ticket in another account cannot mutate or close that account row', async () => {
  const foreign = { ...buildTradeAccountFields({ ...ACCOUNT, login: 222 }, { scope: 'paper' }),
    _id: 'foreign', symbol: NATIVE.symbol, type: NATIVE.type, mt5PositionId: NATIVE.id, lotSize: .2 };
  paperPositionsDb.find.mockResolvedValue([foreign]);
  const close = jest.spyOn(paperTradingService, '_handlePaperClose').mockResolvedValue({});
  await paperTradingService._syncPaperPositions({ broadcast: false, now: NOW });
  expect(paperPositionsDb.insert).toHaveBeenCalledWith(expect.objectContaining({ accountKey: FIELDS.accountKey }));
  expect(paperPositionsDb.update.mock.calls.some(([query]) => query._id === foreign._id)).toBe(false);
  expect(close).not.toHaveBeenCalled();
  expect(paperTradingService._isCloseReconciliationPending(foreign)).toBe(true);
});
test('unattributed legacy row is quarantined without duplicate adoption or guessed account', async () => {
  const legacy = { _id: 'legacy', symbol: NATIVE.symbol, type: NATIVE.type, mt5PositionId: NATIVE.id, lotSize: .2 };
  paperPositionsDb.find.mockResolvedValue([legacy]);
  await paperTradingService._syncPaperPositions({ broadcast: false, now: NOW });
  expect(paperPositionsDb.insert).not.toHaveBeenCalled(); expect(paperPositionsDb.update).not.toHaveBeenCalled();
  expect(paperTradingService._isCloseReconciliationPending(legacy)).toBe(true);
});
test('unattributed absent local row is not finalized against the current account', async () => {
  const legacy = { _id: 'legacy', mt5PositionId: '9999' };
  paperPositionsDb.find.mockResolvedValue([legacy]); mt5Service.getPositions.mockResolvedValue([]);
  const close = jest.spyOn(paperTradingService, '_handlePaperClose').mockResolvedValue({});
  await paperTradingService._syncPaperPositions({ broadcast: false, now: NOW });
  expect(close).not.toHaveBeenCalled(); expect(paperPositionsDb.update).not.toHaveBeenCalled();
});
test('a failed ledger insert retains the account-bound position for explicit reconciliation', async () => {
  TradeLog.logOpen.mockRejectedValueOnce(Error('ledger failure'));
  await paperTradingService._syncPaperPositions({ broadcast: false, now: NOW });
  expect(paperPositionsDb.insert).toHaveBeenCalledWith(expect.objectContaining({ accountKey: FIELDS.accountKey }));
  expect(paperTradingService._isCloseReconciliationPending({ _id: 'adopted' })).toBe(true);
});

test('position is persisted pending before the ledger is attempted, so a crash cannot activate it', async () => {
  TradeLog.logOpen.mockImplementationOnce(async row => {
    expect(paperPositionsDb.insert.mock.calls[0][0]).toMatchObject({
      status: 'RECONCILIATION_PENDING', adoptionLedgerState: 'PENDING', accountKey: FIELDS.accountKey });
    return { ...row, _id: 'ledger', status: 'OPEN' };
  });
  await paperTradingService._syncPaperPositions({ broadcast: false, now: NOW });
  expect(paperPositionsDb.update).toHaveBeenCalledWith(expect.objectContaining({ status: 'RECONCILIATION_PENDING', adoptionLedgerState: { $in: ['PENDING', 'UNCONFIRMED'] } }),
    { $set: { status: 'OPEN', adoptionLedgerState: 'CONFIRMED', adoptionLedgerId: 'ledger' } });
});
test('lost activation write acknowledgement keeps the adoption pending', async () => {
  paperPositionsDb.update.mockRejectedValueOnce(Error('activation write acknowledgement lost'));
  await paperTradingService._syncPaperPositions({ broadcast: false, now: NOW });
  expect(paperTradingService._isCloseReconciliationPending({ _id: 'adopted' })).toBe(true);
  expect(paperPositionsDb.update).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'RECONCILIATION_PENDING' }),
    { $set: { adoptionLedgerState: 'UNCONFIRMED' } });
});

function ownedPosition(overrides = {}) {
  return { ...FIELDS, _id: 'owned', symbol: NATIVE.symbol, type: NATIVE.type, status: 'OPEN',
    mt5PositionId: NATIVE.id, mt5Comment: NATIVE.comment, lotSize: NATIVE.volume, entryPrice: NATIVE.openPrice,
    openedAt: new Date(NOW.getTime() - 86400000), currentSl: NATIVE.stopLoss, currentTp: NATIVE.takeProfit, ...overrides };
}

async function useMemoryStores(position, ledgers = []) {
  const Datastore = require('nedb-promises');
  const positions = Datastore.create({ inMemoryOnly: true });
  const ledger = Datastore.create({ inMemoryOnly: true });
  await positions.insert(position);
  if (ledgers.length) await ledger.insert(ledgers);
  for (const method of ['find', 'insert', 'update']) {
    paperPositionsDb[method].mockImplementation((...args) => positions[method](...args));
    tradeLogDb[method].mockImplementation((...args) => ledger[method](...args));
  }
  TradeLog.logOpen.mockImplementation((trade, { id } = {}) => ledger.insert({ ...trade, _id: id, status: 'OPEN' }));
  return { positions, ledger };
}

const sync = () => paperTradingService._syncPaperPositions({ broadcast: false, now: NOW });

test('does not retarget a confirmed ticket to an unrelated position with identical broker comments', async () => {
  const old = ownedPosition({ mt5EntryDealId: '7101', entryBindingVerified: true });
  const { positions, ledger } = await useMemoryStores(old);
  mt5Service.getPositions.mockResolvedValue([{ ...NATIVE, id: '9002' }]);
  const close = jest.spyOn(paperTradingService, '_handlePaperClose').mockResolvedValue({ reconciliationPending: true });
  await sync();
  expect(await positions.findOne({ _id: old._id })).toMatchObject({ mt5PositionId: '7001', mt5EntryDealId: '7101' });
  expect(close).toHaveBeenCalledWith(expect.objectContaining({ _id: old._id, mt5PositionId: '7001' }));
  expect(await ledger.findOne({ mt5PositionId: '9002' })).toMatchObject({ accountKey: old.accountKey });
});

test('reserves the exact ticket even if another broker position with the same comment appears first', async () => {
  const old = ownedPosition();
  const { positions } = await useMemoryStores(old);
  mt5Service.getPositions.mockResolvedValue([{ ...NATIVE, id: '9002' }, { ...NATIVE }]);
  await sync();
  expect(await positions.findOne({ _id: old._id })).toMatchObject({ mt5PositionId: '7001' });
  expect(await positions.find({ mt5PositionId: '7001' })).toHaveLength(1);
});

test('quarantines an exact ticket with mismatching side', async () => {
  const old = ownedPosition();
  paperPositionsDb.find.mockResolvedValue([old]);
  mt5Service.getPositions.mockResolvedValue([{ ...NATIVE, type: 'SELL' }]);
  await sync();
  expect(paperTradingService._isCloseReconciliationPending(old)).toBe(true);
  expect(paperPositionsDb.update).not.toHaveBeenCalled();
  expect(paperPositionsDb.insert).not.toHaveBeenCalled();
});

test('keeps an unbound order pending when identical comments lack exact deal evidence', async () => {
  const old = ownedPosition({ mt5PositionId: '5001', mt5OrderId: '5001', mt5EntryDealId: '7101' });
  paperPositionsDb.find.mockResolvedValue([old]);
  const close = jest.spyOn(paperTradingService, '_handlePaperClose').mockResolvedValue({});
  await sync();
  expect(mt5Service.getDealsByOrder).toHaveBeenCalledWith('5001');
  expect(paperTradingService._isCloseReconciliationPending(old)).toBe(true);
  expect(paperPositionsDb.insert).not.toHaveBeenCalled();
  expect(tradeLogDb.update).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
});

test('persists broker-cleared stops and classifies a short without SL as unprotected', async () => {
  const old = ownedPosition({ type: 'SELL', currentSl: 1.09 });
  const { positions } = await useMemoryStores(old);
  mt5Service.getPositions.mockResolvedValue([{ ...NATIVE, type: 'SELL', stopLoss: 0, takeProfit: 0 }]);
  await sync();
  const refreshed = await positions.findOne({ _id: old._id });
  expect(refreshed).toMatchObject({ currentSl: 0, currentTp: 0 });
  expect(paperTradingService._isProtectedPosition(refreshed, { pipSize: 0.0001 })).toBe(false);
});

test('recovers an adoption from the unique committed ledger without inserting a second row', async () => {
  const old = ownedPosition({ status: 'RECONCILIATION_PENDING', syncSource: 'mt5_orphan_adoption', adoptionLedgerState: 'UNCONFIRMED' });
  const ledgerRow = { ...old, _id: 'matching-ledger', positionDbId: old._id, status: 'OPEN' };
  const { positions, ledger } = await useMemoryStores(old, [ledgerRow]);
  await sync();
  await sync();
  expect(await positions.findOne({ _id: old._id })).toMatchObject({ status: 'OPEN', adoptionLedgerState: 'CONFIRMED', adoptionLedgerId: ledgerRow._id });
  expect(await ledger.find({})).toHaveLength(1);
  expect(TradeLog.logOpen).not.toHaveBeenCalled();
});

test('recovers after the ledger insert commits but its acknowledgement is lost', async () => {
  const old = ownedPosition({ status: 'RECONCILIATION_PENDING', syncSource: 'mt5_orphan_adoption', adoptionLedgerState: 'PENDING' });
  const { positions, ledger } = await useMemoryStores(old);
  TradeLog.logOpen.mockImplementationOnce(async (trade, { id }) => {
    await ledger.insert({ ...trade, _id: id, status: 'OPEN' });
    throw new Error('ledger acknowledgement lost');
  });
  await sync();
  expect(await positions.findOne({ _id: old._id })).toMatchObject({ status: 'RECONCILIATION_PENDING' });
  await sync();
  expect(await positions.findOne({ _id: old._id })).toMatchObject({ status: 'OPEN', adoptionLedgerState: 'CONFIRMED' });
  expect(await ledger.find({})).toHaveLength(1);
  expect(TradeLog.logOpen).toHaveBeenCalledTimes(1);
});

test('does not activate against two competing ledger records', async () => {
  const old = ownedPosition({ status: 'RECONCILIATION_PENDING', syncSource: 'mt5_orphan_adoption', adoptionLedgerState: 'PENDING' });
  const ledgerRows = ['one', 'two'].map(id => ({ ...old, _id: id, positionDbId: old._id, status: 'OPEN' }));
  const { positions } = await useMemoryStores(old, ledgerRows);
  await sync();
  expect(await positions.findOne({ _id: old._id })).toMatchObject({ status: 'RECONCILIATION_PENDING', adoptionLedgerState: 'UNCONFIRMED' });
  expect(TradeLog.logOpen).not.toHaveBeenCalled();
});

test('retries entry binding after the ledger commits and local activation fails', async () => {
  const old = ownedPosition({ mt5PositionId: '5001', mt5OrderId: '5001', mt5EntryDealId: '9001' });
  const { positions, ledger } = await useMemoryStores(old, [{ ...old, _id: 'open-ledger', positionDbId: old._id, mt5DealId: '9001' }]);
  mt5Service.getDealsByOrder.mockResolvedValue([{
    id: '9001', orderId: '5001', positionId: NATIVE.id, symbol: NATIVE.symbol, entryName: 'IN', typeName: NATIVE.type,
    volume: NATIVE.volume, price: NATIVE.openPrice, time: old.openedAt.toISOString(),
    profit: 0, swap: 0, commission: 0, fee: 0,
  }]);
  paperPositionsDb.update
    .mockImplementationOnce((...args) => positions.update(...args))
    .mockRejectedValueOnce(new Error('failed local activation'));
  await sync();
  expect(await positions.findOne({ _id: old._id })).toMatchObject({ mt5PositionId: '5001', status: 'RECONCILIATION_PENDING' });
  expect(await ledger.findOne({ _id: 'open-ledger' })).toMatchObject({ mt5PositionId: NATIVE.id });
  await sync();
  expect(await positions.findOne({ _id: old._id })).toMatchObject({ mt5PositionId: NATIVE.id, status: 'OPEN', entryBindingVerified: true });
  expect(await ledger.find({})).toHaveLength(1);
});

test('syncs cleared broker protection during a market stop while retaining the last valid quote', async () => {
  const old = ownedPosition({ currentPrice: 1.101, unrealizedPl: 4 });
  const { positions } = await useMemoryStores(old);
  mt5Service.getPositions.mockResolvedValue([{ ...NATIVE, stopLoss: 0, takeProfit: 0, currentPrice: 1.099, profit: -2 }]);
  mt5Service.getPrice.mockResolvedValue({ bid: 1.099, ask: 1.100, time: new Date(NOW.getTime() - 31 * 60000).toISOString() });
  await sync();
  expect(await positions.findOne({ _id: old._id })).toMatchObject({
    currentSl: 0, currentTp: 0, currentPrice: 1.101, unrealizedPl: 4, marketStop: { active: true },
  });
});

test('manual close cannot submit or replace an unresolved order binding with settlement state', async () => {
  const old = ownedPosition({ mt5PositionId: '5001', mt5OrderId: '5001', mt5EntryDealId: '9001' });
  paperPositionsDb.findOne.mockResolvedValue(old);
  const settle = jest.spyOn(paperTradingService, '_handlePaperCloseOnce').mockResolvedValue({});
  expect(await paperTradingService.closePosition(old._id)).toMatchObject({
    success: false, reconciliationPending: true, code: 'PAPER_ENTRY_POSITION_UNVERIFIED', orderSendAttempted: false,
  });
  expect(mt5Service.closePosition).not.toHaveBeenCalled();
  expect(settle).not.toHaveBeenCalled();
  expect(paperPositionsDb.update).not.toHaveBeenCalled();
});
