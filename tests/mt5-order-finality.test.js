jest.mock('dotenv', () => ({ parse: jest.fn(() => { throw new Error('Credential reads forbidden'); }) }));
jest.mock('child_process', () => ({ spawn: jest.fn(() => { throw new Error('Bridge starts forbidden'); }) }));
const { MT5Service } = require('../src/services/mt5Service');
const { buildTradeAccountFields } = require('../src/utils/tradeAccountIdentity');

const account = { login: 12345, server: 'Unit-Server', tradeMode: 2, marginMode: 2, isHedging: true };
const accountKey = buildTradeAccountFields(account).accountKey;
const ownership = () => ({ version: 'mt5_close_ownership_v1', accountKey,
  account: { login: '12345', server: 'Unit-Server', tradeMode: 2 },
  positionId: '7001', symbol: 'US30.test', type: 'BUY', volume: 0.5, magic: 202400, comment: 'fixture' });
const order = (patch = {}) => ({ orderId: '8002', positionId: '7001', symbol: 'US30.test', type: 'SELL',
  state: 4, stateName: 'FILLED', volumeInitial: 0.2, volumeCurrent: 0, ...patch });
const receipt = (patch = {}) => ({ version: 'mt5_exact_close_order_finality_v1', orderId: '8002',
  positionId: '7001', symbol: 'US30.test', accountKey, accountVerified: true, hedgingVerified: true,
  activeQueryComplete: true, historyQueryComplete: true, activeBefore: [], history: [order()], activeAfter: [],
  terminal: true, reasonCode: null, ...patch });
function setup(value = receipt()) {
  const service = new MT5Service({ symbolResolver: { resolveForBroker: (value) => value } });
  service.connected = true;
  service.getAccountInfo = jest.fn().mockResolvedValue({ ...account });
  service._sendCommand = jest.fn().mockResolvedValue(value);
  service.preparePositionClose = jest.fn(() => { throw new Error('Must not rebind ownership'); });
  return service;
}
const query = (service, proof = ownership(), orderId = '8002') => service.getOrderFinality(orderId, { expectedOwnership: proof });

describe('read-only close-order finality, all transport/account calls mocked', () => {
  test('queries only the supplied exact order and original proof between account checks', async () => {
    const service = setup(); const proof = ownership();
    expect(await query(service, proof)).toMatchObject({ terminal: true, accountKey });
    expect(service._sendCommand).toHaveBeenCalledWith('getOrderFinality', { orderId: '8002', expectedOwnership: proof });
    expect(service.getAccountInfo).toHaveBeenCalledTimes(2);
    expect(service.preparePositionClose).not.toHaveBeenCalled();
    const sentProof = service._sendCommand.mock.calls[0][1].expectedOwnership;
    expect(Object.isFrozen(sentProof)).toBe(true);
    expect(Object.isFrozen(sentProof.account)).toBe(true);
    expect(sentProof).not.toBe(proof);
  });

  test.each([[2, 'CANCELED'], [4, 'FILLED'], [5, 'REJECTED'], [6, 'EXPIRED']])(
    'permits terminal state %s only with verified absence of active order', async (state, stateName) => {
      expect((await query(setup(receipt({ history: [order({ state, stateName })] })))).terminal).toBe(true);
    });

  test.each([[0, 'STARTED'], [1, 'PLACED'], [3, 'PARTIAL'], [7, 'REQUEST_ADD'],
    [8, 'REQUEST_MODIFY'], [9, 'REQUEST_CANCEL'], [99, 'UNKNOWN']])(
    'does not treat nonterminal/unknown state %s as final', async (state, stateName) => {
      const result = await query(setup(receipt({ history: [order({ state, stateName })], terminal: false,
        reasonCode: 'ORDER_FINALITY_HISTORY_NOT_TERMINAL' })));
      expect(result.terminal).toBe(false);
    });

  test('successful empty queries are unknown, not terminal and not a rejection of the prior send', async () => {
    const result = await query(setup(receipt({ history: [], terminal: false, reasonCode: 'ORDER_FINALITY_ORDER_NOT_FOUND' })));
    expect(result.terminal).toBe(false);
    expect(result.orderSendAttempted).toBeUndefined();
    expect(result.outcomeCertainty).toBeUndefined();
  });

  test.each(['activeBefore', 'activeAfter'])('an active %s snapshot defeats historical finality', async (field) => {
    const result = await query(setup(receipt({ [field]: [order({ state: 3, stateName: 'PARTIAL', volumeCurrent: 0.1 })],
      terminal: false, reasonCode: 'ORDER_FINALITY_ACTIVE_ORDER_PRESENT' })));
    expect(result.terminal).toBe(false);
  });

  test.each([null, undefined, '', '0', '008002', -1, 0, NaN, 1.5, Number.MAX_SAFE_INTEGER + 1])(
    'never queries without an exact safe order identity %p', async (id) => {
      const service = setup();
      await expect(service.getOrderFinality(id, { expectedOwnership: ownership() })).rejects.toMatchObject({
        code: 'ORDER_FINALITY_ORDER_ID_REQUIRED', terminal: false });
      expect(service._sendCommand).not.toHaveBeenCalled();
      expect(service.getAccountInfo).not.toHaveBeenCalled();
    });

  test.each([null, {}, { version: 'old' }, { ...ownership(), accountKey: 'acct_other' },
    { ...ownership(), volume: NaN }, { ...ownership(), type: 'UNKNOWN' },
    { ...ownership(), account: { ...ownership().account, tradeMode: true } }])(
    'requires an existing valid ownership proof %p', async (proof) => {
      const service = setup();
      await expect(query(service, proof)).rejects.toMatchObject({ code: 'ORDER_FINALITY_OWNERSHIP_REQUIRED' });
      expect(service._sendCommand).not.toHaveBeenCalled();
    });

  test.each(['before', 'after'])('rejects account switching %s the native query', async (when) => {
    const service = setup();
    if (when === 'after') service.getAccountInfo.mockResolvedValueOnce(account);
    service.getAccountInfo.mockResolvedValue({ ...account, login: 99999 });
    await expect(query(service)).rejects.toMatchObject({ code: 'ORDER_FINALITY_ACCOUNT_MISMATCH' });
    expect(service._sendCommand).toHaveBeenCalledTimes(when === 'before' ? 0 : 1);
  });

  test.each([null, { ...account, isHedging: false }, { ...account, marginMode: 0 }])(
    'rejects missing/nonhedging account observations', async (info) => {
      const service = setup(); service.getAccountInfo.mockResolvedValue(info);
      await expect(query(service)).rejects.toMatchObject({ terminal: false });
      expect(service._sendCommand).not.toHaveBeenCalled();
    });

  test.each([
    { orderId: '8003' }, { positionId: '7002' }, { symbol: 'OTHER' }, { accountKey: 'other' },
    { accountVerified: false }, { hedgingVerified: false }, { historyQueryComplete: false },
    { activeQueryComplete: false }, { activeBefore: null }, { history: [order(), order()] },
    { history: [order({ type: 'BUY' })] }, { history: [order({ orderId: '8003' })] },
    { history: [order({ volumeCurrent: 0.1 })] }, { history: [order({ volumeInitial: NaN })] },
    { history: [order({ state: 3, stateName: 'FILLED' })] },
    { activeAfter: [order()] }, { history: [] }, { terminal: false }, { reasonCode: 'whatever' },
  ])('rejects inconsistent or forged terminal receipt %#', async (patch) => {
    await expect(query(setup(receipt(patch)))).rejects.toMatchObject({ code: 'ORDER_FINALITY_RECEIPT_INVALID' });
  });

  test('keeps query failures sanitized and never marks the old send definitely unsubmitted', async () => {
    const service = setup(); service._sendCommand.mockRejectedValue(new Error('private transport content'));
    await expect(query(service)).rejects.toMatchObject({ code: 'ORDER_FINALITY_QUERY_UNAVAILABLE', readOnly: true, terminal: false });
    try { await query(service); } catch (error) {
      expect(error.message).not.toContain('private');
      expect(error.orderSendAttempted).toBeUndefined();
      expect(error.outcomeCertainty).toBeUndefined();
    }
  });

  test('does not re-read mutable caller proof after an async boundary', async () => {
    const service = setup(); const proof = ownership();
    service.getAccountInfo.mockImplementationOnce(async () => {
      proof.account.login = '99999'; proof.positionId = '99999'; return account;
    });
    expect((await query(service, proof)).terminal).toBe(true);
    expect(service._sendCommand.mock.calls[0][1].expectedOwnership.positionId).toBe('7001');
  });
});
