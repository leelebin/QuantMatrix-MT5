jest.mock('dotenv', () => ({ parse: jest.fn(() => { throw new Error('Credential reads forbidden'); }) }));
jest.mock('child_process', () => ({ spawn: jest.fn(() => { throw new Error('Bridge starts forbidden'); }) }));
const { MT5Service } = require('../src/services/mt5Service');
const { buildTradeAccountFields } = require('../src/utils/tradeAccountIdentity');

const account = { login: 12345, server: 'Unit-Server', tradeMode: 2, marginMode: 2, isHedging: true };
const brokerPosition = () => ({ id: '7001', symbol: 'US30.test', type: 'BUY', volume: 0.1,
  magic: 202400, comment: 'qm-owned-fixture' });
const localPosition = () => ({ _id: 'local-fixture', status: 'OPEN', ...buildTradeAccountFields(account),
  symbol: 'US30', brokerSymbol: 'US30.test', type: 'BUY', lotSize: 0.1,
  mt5PositionId: '7001', brokerMagic: 202400, executionIntentToken: 'qm-owned-fixture' });

function setup() {
  const service = new MT5Service({ entryDealRetryAttempts: 1, entryDealRetryDelayMs: 0,
    symbolResolver: { resolveForBroker: (x) => x } });
  service.connected = true;
  service.getAccountInfo = jest.fn().mockResolvedValue({ ...account });
  service.getPositions = jest.fn().mockResolvedValue([brokerPosition()]);
  service._sendCommand = jest.fn().mockResolvedValue({ brokerAccepted: true, retcode: 10009 });
  return service;
}

describe('manual close ownership gate: entirely mocked transport', () => {
  test('guarded partial sends the exact smaller request with revalidated ownership', async () => {
    const service = setup(); const proof = await service.preparePositionClose(localPosition());
    await service.partialClosePosition('7001', 0.04, { expectedOwnership: proof });
    expect(service._sendCommand).toHaveBeenCalledWith('partialClosePosition', {
      positionId: '7001', volume: 0.04, expectedOwnership: proof,
    });
    expect(service.getAccountInfo).toHaveBeenCalledTimes(4);
  });

  test.each([null, '0.04', true, NaN, Infinity, 0, -0.01, 0.1, 0.2])('guarded partial rejects invalid volume %p', async (volume) => {
    const service = setup(); const proof = await service.preparePositionClose(localPosition());
    await expect(service.partialClosePosition('7001', volume, { expectedOwnership: proof }))
      .rejects.toMatchObject({ orderSendAttempted: false });
    expect(service._sendCommand).not.toHaveBeenCalled();
  });

  test('guarded partial account switch and unknown transport are distinguished', async () => {
    const service = setup(); const proof = await service.preparePositionClose(localPosition());
    service.getAccountInfo.mockResolvedValue({ ...account, login: 99999 });
    await expect(service.partialClosePosition('7001', 0.04, { expectedOwnership: proof }))
      .rejects.toMatchObject({ orderSendAttempted: false });
    expect(service._sendCommand).not.toHaveBeenCalled();
    service.getAccountInfo.mockResolvedValue(account);
    service._sendCommand.mockRejectedValue(new Error('fixture timeout'));
    await expect(service.partialClosePosition('7001', 0.04, { expectedOwnership: proof }))
      .rejects.toMatchObject({ orderSendAttempted: true, outcomeCertainty: 'AMBIGUOUS' });
    expect(service._sendCommand).toHaveBeenCalledTimes(1);
  });

  test('binds a stored position to both account observations and forwards its frozen proof', async () => {
    const service = setup();
    const proof = await service.preparePositionClose(localPosition());
    expect(Object.isFrozen(proof)).toBe(true);
    expect(proof).toMatchObject({ version: 'mt5_close_ownership_v1', positionId: '7001',
      symbol: 'US30.test', type: 'BUY', volume: 0.1, magic: 202400, comment: 'qm-owned-fixture' });
    expect(service.getPositions).toHaveBeenCalledWith({ positionId: '7001' });
    await service.closePosition('7001', { expectedOwnership: proof });
    expect(service._sendCommand).toHaveBeenCalledTimes(1);
    expect(service._sendCommand).toHaveBeenCalledWith('closePosition', { positionId: '7001', expectedOwnership: proof });
    expect(service.getAccountInfo).toHaveBeenCalledTimes(4);
  });

  test.each([
    ['missing account identity', (p) => { delete p.accountKey; }],
    ['invalid ticket', (p) => { p.mt5PositionId = '0'; }],
    ['missing side', (p) => { delete p.type; }],
    ['invalid volume', (p) => { p.lotSize = NaN; }],
    ['quarantined ownership', (p) => { p.status = 'UNMATCHED_BROKER_POSITION_QUARANTINED'; }],
  ])('fails closed on %s', async (_, change) => {
    const service = setup(); const position = localPosition(); change(position);
    await expect(service.preparePositionClose(position)).rejects.toThrow('CLOSE_OWNERSHIP');
    expect(service._sendCommand).not.toHaveBeenCalled();
  });

  test.each([
    ['ticket', { id: '7002' }], ['symbol', { symbol: 'OTHER' }], ['direction', { type: 'SELL' }],
    ['volume', { volume: 0.2 }], ['missing volume', { volume: null }],
    ['magic', { magic: 9 }], ['comment', { comment: 'someone-else' }],
  ])('rejects mismatching broker %s without sending', async (_, patch) => {
    const service = setup(); service.getPositions.mockResolvedValue([{ ...brokerPosition(), ...patch }]);
    await expect(service.preparePositionClose(localPosition())).rejects.toThrow('CLOSE_OWNERSHIP');
    expect(service._sendCommand).not.toHaveBeenCalled();
  });

  test.each([null, [], {}, [brokerPosition(), brokerPosition()]])('rejects absent or ambiguous inventory %p', async (rows) => {
    const service = setup(); service.getPositions.mockResolvedValue(rows);
    await expect(service.preparePositionClose(localPosition())).rejects.toThrow('CLOSE_OWNERSHIP');
    expect(service._sendCommand).not.toHaveBeenCalled();
  });

  test('rejects a switch during the initial position lookup', async () => {
    const service = setup(); service.getAccountInfo.mockResolvedValueOnce(account)
      .mockResolvedValueOnce({ ...account, login: 99999 });
    await expect(service.preparePositionClose(localPosition())).rejects.toThrow('CLOSE_OWNERSHIP_ACCOUNT');
    expect(service._sendCommand).not.toHaveBeenCalled();
  });

  test('rechecks after preparation and never sends after an account switch', async () => {
    const service = setup(); const proof = await service.preparePositionClose(localPosition());
    service.getAccountInfo.mockResolvedValue({ ...account, login: 99999 });
    await expect(service.closePosition('7001', { expectedOwnership: proof })).rejects.toMatchObject({ orderSendAttempted: false });
    expect(service._sendCommand).not.toHaveBeenCalled();
  });

  test('rejects wrong requested position even with an otherwise valid proof', async () => {
    const service = setup(); const proof = await service.preparePositionClose(localPosition());
    await expect(service.closePosition('7002', { expectedOwnership: proof })).rejects.toThrow('CLOSE_OWNERSHIP');
    expect(service._sendCommand).not.toHaveBeenCalled();
  });

  test('transport timeout remains unknown, with exactly one send attempt', async () => {
    const service = setup(); const proof = await service.preparePositionClose(localPosition());
    service._sendCommand.mockRejectedValue(Object.assign(new Error('synthetic timeout'), { code: 'MT5_COMMAND_TIMEOUT' }));
    await expect(service.closePosition('7001', { expectedOwnership: proof })).rejects.toMatchObject({
      orderSendAttempted: true, outcomeCertainty: 'AMBIGUOUS',
    });
    expect(service._sendCommand).toHaveBeenCalledTimes(1);
  });

  test('bridge ownership rejection preserves definite non-submission', async () => {
    const service = setup(); const proof = await service.preparePositionClose(localPosition());
    service._sendCommand.mockRejectedValue(Object.assign(new Error('CLOSE_OWNERSHIP_ACCOUNT_MISMATCH'), {
      code: 'CLOSE_OWNERSHIP_ACCOUNT_MISMATCH', details: { orderSendAttempted: false },
    }));
    await expect(service.closePosition('7001', { expectedOwnership: proof })).rejects.toMatchObject({
      orderSendAttempted: false, outcomeCertainty: 'DEFINITE_NOT_SUBMITTED',
    });
  });
});

test('SL-only modification sends a verified ticket and leaves an absent TP field to the bridge', async () => {
  const service = setup();
  await service.modifyPosition('7001', 99, null, { position: localPosition() });
  const [method, payload] = service._sendCommand.mock.calls[0];
  expect(method).toBe('modifyPosition');
  expect(payload).toMatchObject({ positionId: '7001', sl: 99,
    expectedOwnership: { positionId: '7001', symbol: 'US30.test', account: { login: '12345' } } });
  expect(payload).not.toHaveProperty('tp');
});

test('modify rejects a missing stored identity or a different ticket before contacting MT5', async () => {
  const service = setup();
  await expect(service.modifyPosition('7001', 99)).rejects.toMatchObject({ code: 'MODIFY_OWNERSHIP_REQUIRED' });
  await expect(service.modifyPosition('7002', 99, undefined, { position: localPosition() }))
    .rejects.toMatchObject({ code: 'MODIFY_OWNERSHIP_REQUIRED' });
  expect(service.getPositions).not.toHaveBeenCalled();
  expect(service._sendCommand).not.toHaveBeenCalled();
});

test('modification verifies an unchanged netting margin mode while close ownership still requires hedging', async () => {
  const service = setup();
  service.getAccountInfo.mockResolvedValue({ ...account, marginMode: 0, isHedging: false });
  await expect(service.preparePositionClose(localPosition())).rejects.toMatchObject({ code: 'CLOSE_OWNERSHIP_ACCOUNT_UNVERIFIED' });
  await service.modifyPosition('7001', 99, undefined, { position: localPosition() });
  expect(service._sendCommand).toHaveBeenCalledWith('modifyPosition', expect.objectContaining({
    expectedOwnership: expect.objectContaining({ version: 'mt5_modify_ownership_v1',
      account: expect.objectContaining({ marginMode: 0 }) }),
  }));
});
