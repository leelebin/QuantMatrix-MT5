// 2026-12-03: paper positions closed at the broker stayed "OPEN" forever with
// BROKER_ENTRY_VOLUME_ANCHOR_UNAVAILABLE because paper entries record their
// fill volume as EXACT_ENTRY_DEALS, which the settlement contract did not accept.
jest.mock('dotenv', () => ({ parse: jest.fn(() => { throw new Error('Credential reads forbidden'); }) }));
jest.mock('child_process', () => ({ spawn: jest.fn(() => { throw new Error('Bridge starts forbidden'); }) }));
jest.mock('../src/services/riskAccountingService', () => require('./helpers/riskAccountingRuntimeMock').createRuntimeMock());
const { validateBrokerSettlement, validateBrokerPositionLifecycle } = require('../src/utils/brokerSettlementContract');
const { buildRiskAccountingBatch, validateBatch } = require('../src/services/riskAccountingJournal');
const { MT5Service } = require('../src/services/mt5Service');
const { brokerPosition, brokerSummary } = require('./helpers/brokerSettlementFixtures');
const { policy, fixtureClock } = require('./helpers/riskAccountingFixtures');

const paperFill = (extra = {}) => brokerPosition({ actualFilledVolume: 0.1, fillVolumeSource: 'EXACT_ENTRY_DEALS',
  scope: 'paper', entryBindingVerified: true, mt5EntryDealId: '9001', mt5OrderId: '8001', ...extra });

describe('paper EXACT_ENTRY_DEALS entry anchor', () => {
  test('a verified paper binding anchors the closed lifecycle', () => {
    const result = validateBrokerPositionLifecycle(brokerSummary(), paperFill(), { requireEntryAnchor: true, requireClosed: true });
    expect(result).toMatchObject({ passed: true, closed: true,
      entryVolumeEvidence: { status: 'CONFIRMED_LOCAL_ENTRY_RECEIPT', volume: 0.1, sources: ['PAPER_EXACT_ENTRY_DEALS'] } });
    expect(validateBrokerSettlement(brokerSummary(), paperFill()).entryVolumeEvidence.status).toBe('CONFIRMED_LOCAL_ENTRY_RECEIPT');
  });

  test.each([
    ['live scope', { scope: 'live' }],
    ['no scope', { scope: undefined }],
    ['unverified binding', { entryBindingVerified: false }],
    ['no entry deal id', { mt5EntryDealId: undefined }],
  ])('%s is still not an anchor', (_, extra) => {
    expect(validateBrokerPositionLifecycle(brokerSummary(), paperFill(extra), { requireEntryAnchor: true })).toMatchObject({
      passed: false, reasonCode: 'BROKER_ENTRY_VOLUME_ANCHOR_UNAVAILABLE' });
  });

  test('a wrong recorded volume is still rejected', () => {
    expect(validateBrokerSettlement(brokerSummary(), paperFill({ actualFilledVolume: 0.05 }))).toMatchObject({
      passed: false, reasonCode: 'BROKER_SETTLEMENT_ENTRY_VOLUME_MISMATCH' });
  });

  test('the risk journal builds and re-validates a batch from the persisted paper evidence', () => {
    const batch = buildRiskAccountingBatch({ scope: 'paper', currency: 'USD', position: paperFill(),
      dealSummary: brokerSummary(), policy, resolveDealClock: fixtureClock });
    expect(batch.sourceEvidence.position).toMatchObject({ scope: 'paper', entryBindingVerified: true });
    expect(validateBatch(JSON.parse(JSON.stringify(batch)))).toMatchObject({ batchId: batch.batchId, closed: true });
  });
});

describe('MT5Service.normalizeProtectivePrices', () => {
  const service = (info) => {
    const s = new MT5Service({ symbolResolver: { resolveForBroker: (value) => value } });
    s.connected = true;
    s._sendCommand = jest.fn().mockResolvedValue(info);
    return s;
  };

  test('rounds the stops that caused ENTRY_POSITION_PROTECTION_MISMATCH to the broker digits', async () => {
    const s = service({ digits: 1, point: 0.1, tradeTickSize: 0.1 });
    expect(await s.normalizeProtectivePrices('US30', 51357.30032579708, 51173.924592753654))
      .toMatchObject({ normalized: true, sl: 51357.3, tp: 51173.9 });
    const xag = service({ digits: 3, point: 0.001, tradeTickSize: 0.001 });
    expect(await xag.normalizeProtectivePrices('XAGUSD', 43.90866339563922, 35.99236604360778))
      .toMatchObject({ sl: 43.909, tp: 35.992 });
  });

  test('uses a coarser tick size and caches the grid per symbol', async () => {
    const s = service({ digits: 2, point: 0.01, tradeTickSize: 0.25 });
    expect(await s.normalizeProtectivePrices('NAS100', 100.13, 100.4)).toMatchObject({ sl: 100.25, tp: 100.5 });
    await s.normalizeProtectivePrices('NAS100', 1, 2);
    expect(s._sendCommand).toHaveBeenCalledTimes(1);
  });

  test('leaves prices unchanged when the symbol grid is unknown', async () => {
    const s = service(null);
    expect(await s.normalizeProtectivePrices('US30', 1.23456, 2.34567)).toEqual({ sl: 1.23456, tp: 2.34567, normalized: false });
  });
});
