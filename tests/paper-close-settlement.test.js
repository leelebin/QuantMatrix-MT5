const mockBroker = {
  isConnected: jest.fn(), getAccountInfo: jest.fn(), getPositions: jest.fn(), ensurePaperTradingAccount: jest.fn(),
  preparePositionClose: jest.fn(), closePosition: jest.fn(), getPositionDealSummary: jest.fn(), getPrice: jest.fn(),
};
jest.mock('../src/services/mt5Service', () => ({ getScopedService: () => mockBroker }));
jest.mock('../src/config/db', () => ({
  paperPositionsDb: { findOne: jest.fn(), find: jest.fn(), update: jest.fn(), remove: jest.fn() },
  tradeLogDb: { findOne: jest.fn(), update: jest.fn() },
}));
jest.mock('../src/services/strategyEngine', () => ({}), { virtual: true });
jest.mock('../src/services/riskManager', () => ({ reconcileClosedTradeRisk: jest.fn(), recordLoss: jest.fn() }));
jest.mock('../src/services/websocketService', () => ({ broadcast: jest.fn() }));
jest.mock('../src/services/notificationHubService', () => ({}));
jest.mock('../src/services/tradeNotificationService', () => ({ notifyTradeClosed: jest.fn() }));
jest.mock('../src/services/trailingStopService', () => ({ processPositions: jest.fn() }));
jest.mock('../src/services/directionControlRuntimeService', () => ({}));
jest.mock('../src/services/postBreakevenCandleCaptureService', () => ({}));
jest.mock('../src/services/breakevenService', () => ({}));
jest.mock('../src/services/economicCalendarService', () => ({}));
jest.mock('../src/models/PaperTradingState', () => ({}));
jest.mock('../src/models/ExecutionAudit', () => ({}));
jest.mock('../src/models/RiskProfile', () => ({}));
jest.mock('../src/models/Strategy', () => ({}), { virtual: true });
jest.mock('../src/services/auditService', () => ({ orderClosed: jest.fn() }));
jest.mock('../src/services/strategyDailyStopService', () => ({ recordTradeOutcome: jest.fn() }));
jest.mock('../src/services/protectiveOrderService', () => ({}));
jest.mock('../src/services/symbolCustomExecutionEligibilityService', () => ({ deriveExitCandleTime: jest.fn() }));
jest.mock('../src/services/strategyInstanceService', () => ({}), { virtual: true });
jest.mock('../src/services/assignmentRuntimeService', () => ({}), { virtual: true });
jest.mock('../src/services/fileLogger', () => ({ install: jest.fn(), executionAudit: jest.fn() }));

const paper = require('../src/services/paperTradingService');
const { paperPositionsDb, tradeLogDb } = require('../src/config/db');
const risk = require('../src/services/riskManager');
const daily = require('../src/services/strategyDailyStopService');
const trailing = require('../src/services/trailingStopService');
const { brokerPosition, brokerSummary } = require('./helpers/brokerSettlementFixtures');
let position;
let ledger;

function matches(row, query) {
  return Object.entries(query).every(([key, wanted]) => {
    if (key === '$or') return wanted.some((item) => matches(row, item));
    if (wanted && typeof wanted === 'object') {
      if ('$exists' in wanted) return Object.hasOwn(row, key) === wanted.$exists;
      if ('$ne' in wanted) return row[key] !== wanted.$ne;
    }
    return row[key] === wanted;
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  position = brokerPosition({ _id: 'paper-1', status: 'OPEN', strategy: 'fixture',
    openedAt: new Date('2026-09-01T10:00:00Z'), actualFilledVolume: 0.1,
    fillVolumeSource: 'EXACT_POSITION_ENTRY_DEALS', mt5EntryDealId: '9001', mt5OrderId: '8001' });
  ledger = { positionDbId: 'paper-1', status: 'OPEN', accountKey: position.accountKey, mt5PositionId: '7001' };
  paper.closeRequests.clear();
  jest.spyOn(paper, 'syncMonitorNow').mockResolvedValue();
  paperPositionsDb.findOne.mockImplementation(async () => position ? { ...position } : null);
  paperPositionsDb.find.mockImplementation(async () => position ? [{ ...position }] : []);
  paperPositionsDb.update.mockImplementation(async (query, update) => {
    if (!position || !matches(position, query)) return 0;
    Object.assign(position, update.$set); return 1;
  });
  paperPositionsDb.remove.mockImplementation(async () => { position = null; return 1; });
  tradeLogDb.findOne.mockImplementation(async (query) => matches(ledger, query) ? { ...ledger } : null);
  tradeLogDb.update.mockImplementation(async (query, update) => {
    if (!matches(ledger, query)) return 0;
    Object.assign(ledger, update.$set); return 1;
  });
  mockBroker.isConnected.mockReturnValue(true);
  mockBroker.getAccountInfo.mockResolvedValue({ fixture: true });
  mockBroker.ensurePaperTradingAccount.mockReturnValue(undefined);
  mockBroker.preparePositionClose.mockResolvedValue({ version: 'mt5_close_ownership_v1', fixture: true });
  mockBroker.closePosition.mockResolvedValue({ success: true, retcode: 10009 });
  mockBroker.getPositionDealSummary.mockResolvedValue(brokerSummary());
  risk.reconcileClosedTradeRisk.mockResolvedValue(null);
});
afterEach(() => jest.restoreAllMocks());

function noSettlement() {
  expect(tradeLogDb.update).not.toHaveBeenCalled();
  expect(paperPositionsDb.remove).not.toHaveBeenCalled();
  expect(risk.recordLoss).not.toHaveBeenCalled();
  expect(daily.recordTradeOutcome).not.toHaveBeenCalled();
  expect(mockBroker.getPrice).not.toHaveBeenCalled();
  expect(position.status).toBe('RECONCILIATION_PENDING');
}

test.each(['external', 'manual'])('%s close requires complete evidence and preserves metadata', async (entry) => {
  const result = entry === 'external' ? await paper._handlePaperClose(position) : await paper.closePosition(position._id);
  expect(result).toMatchObject({ success: true, brokerEvidenceVerified: true, profitLoss: -1.4 });
  expect(ledger).toMatchObject({ status: 'CLOSED', pnlSource: 'BROKER_EXACT_DEALS', brokerEvidenceVerified: true,
    mt5CloseDealId: '9002', settlementReceipt: { passed: true, entryVolume: 0.1, exitVolume: 0.1 } });
  expect(ledger.canonicalCloseObservedAt).toBeInstanceOf(Date);
  expect(risk.recordLoss).not.toHaveBeenCalled();
  expect(require('../src/services/riskAccountingService').drain).toHaveBeenCalledTimes(1);
  expect(daily.recordTradeOutcome).not.toHaveBeenCalled();
  expect(mockBroker.closePosition).toHaveBeenCalledTimes(entry === 'external' ? 0 : 1);
  expect(mockBroker.getPrice).not.toHaveBeenCalled();
});

test.each([
  ['missing rows', () => null],
  ['empty rows', () => brokerSummary({ deals: [] })],
  ['partial exits', () => { const s = brokerSummary(); s.deals[1].volume = 0.04; return s; }],
  ['unknown cash', () => { const s = brokerSummary(); delete s.deals[1].fee; return s; }],
  ['wrong account', () => { const s = brokerSummary(); s.queryReceipt.accountKey = 'other'; return s; }],
  ['balanced truncated history', () => { const s = brokerSummary(); s.deals.forEach((r) => { r.volume = 0.04; }); return s; }],
])('manual and external keep %s pending without invented P/L', async (_, summary) => {
  mockBroker.getPositionDealSummary.mockResolvedValue(summary());
  expect(await paper.closePosition(position._id)).toMatchObject({ success: false, reconciliationPending: true });
  expect(await paper._handlePaperClose(position)).toMatchObject({ success: false, reconciliationPending: true });
  noSettlement();
  expect(mockBroker.closePosition).toHaveBeenCalledTimes(1);
});

test.each([10008, 10010])('accepted retcode %s is not evidence of a closed lifecycle', async (retcode) => {
  mockBroker.closePosition.mockResolvedValue({ success: true, retcode, volume: 0.04 });
  mockBroker.getPositionDealSummary.mockResolvedValue(null);
  await paper.closePosition(position._id);
  noSettlement();
});

test('query failure leaves accounting untouched', async () => {
  mockBroker.getPositionDealSummary.mockRejectedValue(new Error('fixture unavailable'));
  await paper._handlePaperClose(position);
  noSettlement();
});

test.each(['SUBMITTING', 'SUBMITTED', 'UNKNOWN'])('durable %s claim prevents resend even with stale OPEN status', async (state) => {
  position.closeSubmissionState = state;
  mockBroker.getPositionDealSummary.mockResolvedValue(null);
  await paper.closePosition(position._id);
  paper.closeRequests.clear(); // simulate a fresh process-local lock table
  await paper.closePosition(position._id);
  noSettlement();
  expect(mockBroker.closePosition).not.toHaveBeenCalled();
  expect(mockBroker.preparePositionClose).not.toHaveBeenCalled();
});

test('unknown send outcome persists before reconciliation and cannot resend', async () => {
  mockBroker.closePosition.mockRejectedValue(new Error('fixture timeout'));
  mockBroker.getPositionDealSummary.mockResolvedValue(null);
  await paper.closePosition(position._id);
  expect(position.closeSubmissionState).toBe('UNKNOWN');
  await paper.closePosition(position._id);
  expect(mockBroker.closePosition).toHaveBeenCalledTimes(1);
  noSettlement();
});

test('concurrent manual and external reconciliation settles once', async () => {
  const original = { ...position };
  const result = await Promise.all([paper.closePosition(position._id), paper.closePosition(position._id), paper._handlePaperClose(original)]);
  expect(result.every((item) => item.success)).toBe(true);
  expect(mockBroker.closePosition).toHaveBeenCalledTimes(1);
  expect(tradeLogDb.update).toHaveBeenCalledTimes(1);
  expect(risk.recordLoss).not.toHaveBeenCalled();
  expect(require('../src/services/riskAccountingService').drain).toHaveBeenCalledTimes(1);
});

test('failed durable claim sends nothing', async () => {
  paperPositionsDb.update.mockResolvedValue(0);
  expect(await paper.closePosition(position._id)).toMatchObject({ code: 'CLOSE_SUBMISSION_CLAIM_UNAVAILABLE', orderSendAttempted: false });
  expect(mockBroker.closePosition).not.toHaveBeenCalled();
  expect(tradeLogDb.update).not.toHaveBeenCalled();
});

test('definite pre-send ownership rejection releases only its own claim', async () => {
  mockBroker.closePosition.mockRejectedValue(Object.assign(new Error('fixture mismatch'), { orderSendAttempted: false, code: 'OWNERSHIP_MISMATCH' }));
  expect(await paper.closePosition(position._id)).toMatchObject({ success: false, orderSendAttempted: false });
  expect(position).toMatchObject({ status: 'OPEN', closeSubmissionState: 'NOT_SUBMITTED' });
  expect(tradeLogDb.update).not.toHaveBeenCalled();
});

test('failed ledger CAS does not remove position or book loss', async () => {
  tradeLogDb.update.mockResolvedValue(0);
  expect(await paper._handlePaperClose(position)).toMatchObject({ code: 'PAPER_CLOSE_LEDGER_WRITE_UNCONFIRMED' });
  expect(paperPositionsDb.remove).not.toHaveBeenCalled();
  expect(risk.recordLoss).not.toHaveBeenCalled();
  expect(daily.recordTradeOutcome).not.toHaveBeenCalled();
});

test.each(['manual', 'external'])('%s Paper retries actual accounting after lost receiver acknowledgement', async (path) => {
  const s = await require('./helpers/riskAccountingIntegrationFixture').accountingIntegrationFixture('paper');
  position = s.position;
  tradeLogDb.findOne.mockImplementation((q) => s.sourceStore.findOne(q));
  mockBroker.getPositionDealSummary.mockResolvedValue(s.summary);
  const accounting = require('../src/services/riskAccountingService');
  accounting.commitClosed.mockImplementationOnce((args) => s.service.commitClosed(args));
  accounting.drain.mockImplementationOnce(() => s.service.drain());
  accounting.replayClosed.mockImplementationOnce((args) => s.service.replayClosed(args));
  const ingest = s.service.journal.ingest.bind(s.service.journal);
  jest.spyOn(s.service.journal, 'ingest').mockImplementationOnce(async (...args) => {
    await ingest(...args); throw Error('fixture lost receiver ack');
  });
  const close = () => path === 'manual' ? paper.closePosition(s.position._id) : paper._handlePaperClose(s.position);
  await expect(close()).rejects.toThrow('fixture lost receiver ack');
  expect(paperPositionsDb.remove).not.toHaveBeenCalled();
  expect((await s.sourceStore.findOne({})).riskAccountingOutbox.items[0].state).toBe('PENDING');
  expect(await close()).toMatchObject({ success: true, idempotent: true });
  expect((await s.journalStore.findOne({})).revision).toBe(1);
  expect((await s.sourceStore.findOne({})).riskAccountingOutbox.items[0].state).toBe('DELIVERED');
  expect(mockBroker.closePosition).not.toHaveBeenCalled();
  expect(mockBroker.getPositionDealSummary).toHaveBeenCalledTimes(1);
  expect(paperPositionsDb.remove).toHaveBeenCalledTimes(1);
  expect(risk.recordLoss).not.toHaveBeenCalled(); expect(daily.recordTradeOutcome).not.toHaveBeenCalled();
});

test('disconnected Paper sync attempts delivery and exposes failure without touching the broker', async () => {
  mockBroker.isConnected.mockReturnValue(false);
  require('../src/services/riskAccountingService').drain.mockRejectedValueOnce(Error('fixture replay unavailable'));
  expect(await paper._syncPaperPositions()).toEqual([]);
  expect(paper.riskAccountingDelivery).toMatchObject({ pending: true, code: 'RISK_ACCOUNTING_DELIVERY_FAILED' });
  expect(mockBroker.getAccountInfo).not.toHaveBeenCalled();
  await paper._syncPaperPositions(); expect(paper.riskAccountingDelivery.pending).toBe(false);
});

test('one Paper reconciliation failure does not abort the next position and its management remains quarantined', async () => {
  const account = { login: 10101, server: 'Fixture-Demo', tradeMode: 0, currency: 'USD' };
  const fields = require('../src/utils/tradeAccountIdentity').buildTradeAccountFields(account, { scope: 'paper' });
  mockBroker.getAccountInfo.mockResolvedValue(account);
  const rows = ['paper-close-a', 'paper-close-b'].map((_id, i) => ({ ...position, ...fields, _id, mt5PositionId: String(100 + i) }));
  paperPositionsDb.find.mockResolvedValue(rows); mockBroker.getPositions.mockResolvedValue([]);
  const handler = jest.spyOn(paper, '_handlePaperClose').mockRejectedValueOnce(Error('fixture settlement failure'))
    .mockResolvedValueOnce({ success: true });
  await paper._syncPaperPositions({ broadcast: false });
  expect(handler).toHaveBeenCalledTimes(2);
  expect(paper._isCloseReconciliationPending(rows[0])).toBe(true);
  expect(paper._isCloseReconciliationPending(rows[1])).toBe(false);
  expect(paper.riskAccountingDelivery.pending).toBe(true);
});

test('already-closed ledger is not overwritten, rebooked, or upgraded to verified', async () => {
  ledger.status = 'CLOSED'; ledger.profitLoss = -99;
  expect(await paper.closePosition(position._id)).toMatchObject({ success: true, idempotent: true, brokerEvidenceVerified: false });
  expect(ledger.profitLoss).toBe(-99);
  expect(mockBroker.closePosition).not.toHaveBeenCalled();
  expect(tradeLogDb.update).not.toHaveBeenCalled();
  expect(risk.recordLoss).not.toHaveBeenCalled();
});

test('closed ledger with conflicting ownership cannot remove position', async () => {
  ledger.status = 'CLOSED'; ledger.accountKey = 'other';
  expect(await paper.closePosition(position._id)).toMatchObject({ code: 'BROKER_LEDGER_IDENTITY_MISMATCH' });
  expect(paperPositionsDb.remove).not.toHaveBeenCalled();
  expect(mockBroker.closePosition).not.toHaveBeenCalled();
});

test('pending position is excluded from trailing management', async () => {
  position.closeSubmissionState = 'UNKNOWN';
  await paper._runTrailingStops([position], [], 'light', Date.now(), { fingerprints: new Set() });
  expect(trailing.processPositions).not.toHaveBeenCalled();
});

test.each(['accountKey', 'mt5PositionId'])('conflicting OPEN ledger %s blocks submission and settlement', async (field) => {
  ledger[field] = 'other';
  expect(await paper.closePosition(position._id)).toMatchObject({ code: 'BROKER_LEDGER_IDENTITY_MISMATCH' });
  expect(mockBroker.closePosition).not.toHaveBeenCalled();
  noSettlement();
});

test('ledger ownership changing after preliminary check cannot pass the final CAS', async () => {
  mockBroker.getPositionDealSummary.mockImplementation(async () => {
    ledger.accountKey = 'other'; return brokerSummary();
  });
  expect(await paper._handlePaperClose(position)).toMatchObject({ code: 'PAPER_CLOSE_LEDGER_WRITE_UNCONFIRMED' });
  expect(ledger.status).toBe('OPEN');
  expect(paperPositionsDb.remove).not.toHaveBeenCalled();
  expect(risk.recordLoss).not.toHaveBeenCalled();
});

test('missing opening ledger does not permit a new close submission', async () => {
  tradeLogDb.findOne.mockResolvedValue(null);
  expect(await paper.closePosition(position._id)).toMatchObject({ code: 'PAPER_OPEN_LEDGER_UNAVAILABLE' });
  expect(mockBroker.closePosition).not.toHaveBeenCalled();
  noSettlement();
});

test('stale external snapshots and pending writes preserve the first close observation', async () => {
  const stale = { ...position };
  mockBroker.getPositionDealSummary.mockResolvedValue(null);
  await paper._handlePaperClose(position);
  const first = position.canonicalCloseObservedAt;
  await paper._pendingPaperClose(stale, 'FIXTURE_RETRY');
  expect(position.canonicalCloseObservedAt).toEqual(first);
  mockBroker.getPositionDealSummary.mockResolvedValue(brokerSummary());
  await paper._handlePaperClose(stale);
  expect(ledger.canonicalCloseObservedAt).toEqual(first);
});
jest.mock('../src/services/riskAccountingService', () => require('./helpers/riskAccountingRuntimeMock').createRuntimeMock());

// 2026-12-03: paper entries store EXACT_ENTRY_DEALS; a broker-side close must
// settle through the real risk journal instead of looping forever.
test('paper EXACT_ENTRY_DEALS position closed at the broker settles through the real journal', async () => {
  const s = await require('./helpers/riskAccountingIntegrationFixture').accountingIntegrationFixture('paper');
  Object.assign(s.position, { fillVolumeSource: 'EXACT_ENTRY_DEALS', scope: 'paper', entryBindingVerified: true, status: 'OPEN' });
  position = s.position;
  tradeLogDb.findOne.mockImplementation((q) => s.sourceStore.findOne(q));
  mockBroker.getPositionDealSummary.mockResolvedValue(s.summary);
  const accounting = require('../src/services/riskAccountingService');
  accounting.commitClosed.mockImplementationOnce((args) => s.service.commitClosed(args));
  accounting.drain.mockImplementationOnce(() => s.service.drain());
  expect(await paper._handlePaperClose(s.position)).toMatchObject({ success: true, brokerEvidenceVerified: true, profitLoss: -1.4 });
  expect((await s.journalStore.findOne({})).revision).toBe(1);
  expect((await s.sourceStore.findOne({})).status).toBe('CLOSED');
  expect(paperPositionsDb.remove).toHaveBeenCalledTimes(1);
});

test('a close that cannot settle is marked pending and logged once per hour, not every sync', async () => {
  const account = { login: 10101, server: 'Fixture-Demo', tradeMode: 0, currency: 'USD' };
  const fields = require('../src/utils/tradeAccountIdentity').buildTradeAccountFields(account, { scope: 'paper' });
  mockBroker.getAccountInfo.mockResolvedValue(account);
  position = { ...position, ...fields, _id: 'paper-stuck', mt5PositionId: '124203943' };
  mockBroker.getPositions.mockResolvedValue([]);
  jest.spyOn(paper, '_handlePaperClose').mockRejectedValue(Object.assign(Error('fixture'), { code: 'BROKER_ENTRY_VOLUME_ANCHOR_UNAVAILABLE' }));
  const errors = jest.spyOn(console, 'error').mockImplementation(() => {});
  paper._closeReconLog = new Map();
  for (let i = 0; i < 5; i += 1) await paper._syncPaperPositions({ broadcast: false });
  const lines = errors.mock.calls.map((args) => args.join(' ')).filter((line) => line.includes('Close reconciliation pending'));
  expect(lines).toHaveLength(1);
  expect(lines[0]).toContain('BROKER_ENTRY_VOLUME_ANCHOR_UNAVAILABLE');
  expect(lines[0]).toContain('#124203943');
  expect(position).toMatchObject({ status: 'RECONCILIATION_PENDING', reconciliationCode: 'BROKER_ENTRY_VOLUME_ANCHOR_UNAVAILABLE' });
  paper._closeReconLog.get('paper-stuck:BROKER_ENTRY_VOLUME_ANCHOR_UNAVAILABLE').lastAt -= 61 * 60 * 1000;
  await paper._syncPaperPositions({ broadcast: false });
  const after = errors.mock.calls.map((args) => args.join(' ')).filter((line) => line.includes('Close reconciliation pending'));
  expect(after).toHaveLength(2);
  expect(after[1]).toContain('repeated 4x');
});
