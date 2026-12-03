jest.mock('dotenv', () => ({ parse: jest.fn(() => ({})) }));
const { MT5Service } = require('../src/services/mt5Service');
const { buildTradeAccountFields } = require('../src/utils/tradeAccountIdentity');
const { validateBrokerSettlement } = require('../src/utils/brokerSettlementContract');
const { brokerSummary, brokerPosition } = require('./helpers/brokerSettlementFixtures');

describe('account-bound exact-position settlement query (no connection)', () => {
  const account = { login: 12345, server: 'Test-Server', tradeMode: 2, isHedging: true, marginMode: 2 };
  function setup() {
    const service = new MT5Service({ symbolResolver: { resolveForBroker: (x) => x } });
    service.getAccountInfo = jest.fn().mockResolvedValue(account);
    service.getDealsByPosition = jest.fn().mockResolvedValue(brokerSummary().deals);
    return service;
  }
  test('validates both account observations and the raw rows', async () => {
    const service = setup();
    const summary = await service.getPositionDealSummary('7001');
    const accountKey = buildTradeAccountFields(account).accountKey;
    expect(validateBrokerSettlement(summary, brokerPosition({ accountKey })).passed).toBe(true);
    expect(service.getAccountInfo).toHaveBeenCalledTimes(2);
    expect(service.getDealsByPosition).toHaveBeenCalledWith('7001', null, null);
  });
  test('rejects an account switch across history lookup', async () => {
    const service = setup();
    service.getAccountInfo.mockResolvedValueOnce(account).mockResolvedValueOnce({ ...account, login: 54321 });
    await expect(service.getPositionDealSummary('7001')).rejects.toThrow('ACCOUNT_CHANGED');
  });
  test('does not coerce absent fees to zero', async () => {
    const service = setup();
    const deals = brokerSummary().deals;
    delete deals[1].fee;
    service.getDealsByPosition.mockResolvedValue(deals);
    await expect(service.getPositionDealSummary('7001')).rejects.toThrow('CASH_INVALID');
  });
  test('keeps valid open entry evidence usable, but never settled', async () => {
    const service = setup();
    service.getDealsByPosition.mockResolvedValue(brokerSummary().deals.slice(0, 1));
    const summary = await service.getPositionDealSummary('7001');
    expect(summary.entryVolume).toBe(0.1);
    expect(validateBrokerSettlement(summary).passed).toBe(false);
  });
  test('netting or an unverified margin mode cannot attest final settlement', async () => {
    const service = setup();
    service.getAccountInfo.mockResolvedValue({ ...account, isHedging: false, marginMode: 0 });
    const summary = await service.getPositionDealSummary('7001');
    expect(validateBrokerSettlement(summary, brokerPosition({ accountKey: buildTradeAccountFields(account).accountKey })).reasonCode)
      .toBe('BROKER_SETTLEMENT_HEDGING_UNVERIFIED');
  });
});
