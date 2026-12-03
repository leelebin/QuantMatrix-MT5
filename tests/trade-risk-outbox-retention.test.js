// Real embedded-store CAS, synthetic broker receipts and a unique temporary
// archive only. No runtime DB, terminal, connection or trade operation is used.
jest.mock('../src/config/db', () => ({
  tradesDb: require('nedb-promises').create({ inMemoryOnly: true }),
}));
jest.mock('../src/services/mt5Service', () => ({
  getPositionDealSummary: jest.fn(), getDealsByOrder: jest.fn(),
}));

const fs = require('fs');
const os = require('os');
const path = require('path');
const { tradesDb } = require('../src/config/db');
const Trade = require('../src/models/Trade');
const archive = require('../src/services/liveTradeArchiveService');
const history = require('../src/services/tradeHistoryService');
const broker = require('../src/services/mt5Service');
const { brokerPosition, brokerSummary, ACCOUNT_KEY } = require('./helpers/brokerSettlementFixtures');
const ERROR = 'RISK_ACCOUNTING_SOURCE_REQUIRES_REVIEW';
const markers = [null, {}, [], 'invalid', { items: [{ state: 'PENDING' }] }, { items: [{ state: 'DELIVERED' }] }];
const row = (extra = {}) => brokerPosition({ _id: 'source-1', strategy: 'Breakout', status: 'CLOSED',
  closedAt: new Date('2026-09-01T10:05:00.000Z'), openedAt: new Date('2026-09-01T10:00:00.000Z'),
  profitLoss: -99, mt5CloseDealId: '9002', ...extra });

describe('risk accounting source retention', () => {
  let archiveDir;
  let previousArchiveDir;
  beforeEach(async () => {
    archiveDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qm-outbox-retention-'));
    previousArchiveDir = process.env.LIVE_TRADE_ARCHIVE_DIR;
    process.env.LIVE_TRADE_ARCHIVE_DIR = archiveDir;
    await tradesDb.remove({}, { multi: true });
    broker.getPositionDealSummary.mockReset().mockResolvedValue(brokerSummary());
    broker.getDealsByOrder.mockReset();
  });
  afterEach(async () => {
    jest.restoreAllMocks();
    await tradesDb.remove({}, { multi: true });
    if (previousArchiveDir === undefined) delete process.env.LIVE_TRADE_ARCHIVE_DIR;
    else process.env.LIVE_TRADE_ARCHIVE_DIR = previousArchiveDir;
    if (path.dirname(archiveDir) !== path.resolve(os.tmpdir())
      || !path.basename(archiveDir).startsWith('qm-outbox-retention-')) throw new Error('Unexpected temporary path');
    fs.rmSync(archiveDir, { recursive: true, force: true });
  });
  const archiveOptions = () => ({ db: tradesDb, dryRun: false, confirm: archive.ARCHIVE_CONFIRM_TOKEN,
    now: new Date('2026-11-01T00:00:00.000Z'), retentionDays: 30 });

  test.each(markers)('any outbox presence preserves hot source and reports review: %j', async (marker) => {
    const original = await tradesDb.insert(row({ riskAccountingOutbox: marker }));
    expect(archive.isArchiveCandidate(original)).toBe(false);
    await expect(Trade.updateById(original._id, { profitLoss: 100 })).rejects.toMatchObject({ code: ERROR });
    const result = await archive.archiveClosedTrades(archiveOptions());
    expect(result).toMatchObject({ eligible: 0, archived: 0, removedFromHot: 0, reconciliationStatus: 'needs-review' });
    expect(result.retainedForReview).toEqual([{ id: original._id, reason: ERROR }]);
    expect(await tradesDb.findOne({ _id: original._id })).toEqual(original);
    expect(fs.readdirSync(archiveDir)).toEqual([]);
  });

  test.each([{}, { 'riskAccountingOutbox.items': [] }])('generic model cannot attach or replace delivery fields: %j', async (input) => {
    const fields = Object.keys(input).length ? input : { riskAccountingOutbox: null };
    const original = await tradesDb.insert(row());
    const update = jest.spyOn(tradesDb, 'update');
    await expect(Trade.updateById(original._id, fields)).rejects.toMatchObject({ code: ERROR });
    expect(update).not.toHaveBeenCalled();
    expect(await tradesDb.findOne({ _id: original._id })).toEqual(original);
  });

  test('model guarded write catches outbox attached after lookup and never falls back to archive', async () => {
    await tradesDb.insert(row());
    const update = tradesDb.update.bind(tradesDb);
    const fallback = jest.spyOn(archive, 'updateArchivedTradeById');
    jest.spyOn(tradesDb, 'update').mockImplementationOnce(async (query, patch) => {
      await update({ _id: 'source-1' }, { $set: { riskAccountingOutbox: {} } });
      return update(query, patch);
    });
    await expect(Trade.updateById('source-1', { profitLoss: 1 })).rejects.toMatchObject({ code: ERROR });
    expect(fallback).not.toHaveBeenCalled();
    expect(await tradesDb.findOne({ _id: 'source-1' })).toMatchObject({ profitLoss: -99, riskAccountingOutbox: {} });
  });

  test.each([undefined, null, 2, '1'])('model rejects unconfirmed write counts: %j', async (count) => {
    const original = await tradesDb.insert(row());
    jest.spyOn(tradesDb, 'update').mockResolvedValueOnce(count);
    const fallback = jest.spyOn(archive, 'updateArchivedTradeById');
    await expect(Trade.updateById('source-1', { profitLoss: 1 })).rejects.toMatchObject({ code: 'TRADE_UPDATE_UNCONFIRMED' });
    expect(fallback).not.toHaveBeenCalled();
    expect(await tradesDb.findOne({ _id: 'source-1' })).toEqual(original);
  });

  test('zero hot write with an existing unprotected source cannot mutate an archive duplicate', async () => {
    const original = await tradesDb.insert(row());
    jest.spyOn(tradesDb, 'update').mockResolvedValueOnce(0);
    const fallback = jest.spyOn(archive, 'updateArchivedTradeById');
    await expect(Trade.updateById('source-1', { profitLoss: 1 })).rejects.toMatchObject({ code: 'TRADE_UPDATE_UNCONFIRMED' });
    expect(fallback).not.toHaveBeenCalled();
    expect(await tradesDb.findOne({ _id: 'source-1' })).toEqual(original);
  });

  test.each(markers)('archive fallback preserves protected source bytes: %j', async (marker) => {
    const original = row({ riskAccountingOutbox: marker });
    const file = archive.getArchiveFilePath(original);
    archive.writeJsonl(file, [original]);
    const bytes = fs.readFileSync(file);
    await expect(Trade.updateById(original._id, { profitLoss: 1 })).rejects.toMatchObject({ code: ERROR });
    await expect(archive.updateArchivedTradeById(original._id, { profitLoss: 1 })).rejects.toMatchObject({ code: ERROR });
    expect(fs.readFileSync(file)).toEqual(bytes);
  });

  test('archive helper cannot retrofit an outbox onto a historical source', async () => {
    const file = archive.getArchiveFilePath(row());
    archive.writeJsonl(file, [row()]);
    const bytes = fs.readFileSync(file);
    await expect(archive.updateArchivedTradeById('source-1', { 'riskAccountingOutbox.revision': 1 }))
      .rejects.toMatchObject({ code: ERROR });
    expect(fs.readFileSync(file)).toEqual(bytes);
  });

  test('final conditional deletion retains an outbox attached after archive candidate selection', async () => {
    await tradesDb.insert(row());
    const remove = tradesDb.remove.bind(tradesDb);
    jest.spyOn(tradesDb, 'remove').mockImplementationOnce(async (query, options) => {
      await tradesDb.update({ _id: 'source-1' }, { $set: { riskAccountingOutbox: {} } });
      return remove(query, options);
    });
    const result = await archive.archiveClosedTrades(archiveOptions());
    expect(result).toMatchObject({ archived: 1, removedFromHot: 0, reconciliationStatus: 'needs-review',
      verification: { passed: false, stillInHotIds: ['source-1'] } });
    expect(result.retainedForReview).toEqual([{ id: 'source-1', reason: 'ARCHIVE_SOURCE_DELETE_UNCONFIRMED' }]);
    expect(await tradesDb.findOne({ _id: 'source-1' })).toMatchObject({ profitLoss: -99, riskAccountingOutbox: {} });
  });

  test.each(markers)('history group and direct reconciliation skip protected snapshots without broker access: %j', async (marker) => {
    const original = await tradesDb.insert(row({ riskAccountingOutbox: marker }));
    const summary = brokerSummary();
    const result = await history._syncBrokerTradeGroup({ summary, deals: summary.deals }, 'full', { accountKey: ACCOUNT_KEY });
    expect(result).toMatchObject({ action: 'skipped', reconciliationStatus: 'needs-review', reason: ERROR });
    expect(await history.reconcileTrade(original)).toMatchObject({ updated: false, reconciliationStatus: 'needs-review', reason: ERROR });
    expect(broker.getPositionDealSummary).not.toHaveBeenCalled();
    expect(await tradesDb.findOne({ _id: 'source-1' })).toEqual(original);
  });

  test.each(['group', 'direct'])('history %s catches outbox attachment while the broker receipt is in flight', async (route) => {
    const original = await tradesDb.insert(row());
    broker.getPositionDealSummary.mockImplementationOnce(async () => {
      await tradesDb.update({ _id: 'source-1' }, { $set: { riskAccountingOutbox: {} } });
      return brokerSummary();
    });
    const summary = brokerSummary();
    const result = route === 'group'
      ? await history._syncBrokerTradeGroup({ summary, deals: summary.deals }, 'full', { accountKey: ACCOUNT_KEY })
      : await history.reconcileTrade(original);
    expect(result).toMatchObject({ reconciliationStatus: 'needs-review', reason: ERROR });
    expect(await tradesDb.findOne({ _id: 'source-1' })).toMatchObject({ profitLoss: -99, riskAccountingOutbox: {} });
  });

  test('legacy records without an outbox retain existing update and archive behavior without backfill', async () => {
    await tradesDb.insert(row());
    const updated = await Trade.updateById('source-1', { profitLoss: 2 });
    expect(updated.profitLoss).toBe(2);
    expect(updated).not.toHaveProperty('riskAccountingOutbox');
    expect(await archive.archiveClosedTrades(archiveOptions())).toMatchObject({ archived: 1, removedFromHot: 1 });
    const archived = await Trade.updateById('source-1', { profitLoss: 3 });
    expect(archived.profitLoss).toBe(3);
    expect(archived).not.toHaveProperty('riskAccountingOutbox');
  });
});
