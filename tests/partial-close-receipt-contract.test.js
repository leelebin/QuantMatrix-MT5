const { validatePartialCloseReceipt } = require('../src/utils/partialCloseReceiptContract');
const { buildTradeAccountFields } = require('../src/utils/tradeAccountIdentity');

const account = { login: '12345', server: 'Unit-Server', tradeMode: 2 };
const accountKey = buildTradeAccountFields(account).accountKey;
function deal(patch = {}) {
  return { id: '9001', orderId: '8001', positionId: '7001', symbol: 'US30.test',
    entryName: 'IN', typeName: 'BUY', volume: 0.5, price: 100, time: '2026-09-18T00:00:00.000Z',
    profit: 0, commission: -0.2, swap: 0, fee: 0, ...patch };
}
function summary(deals) {
  return { deals, queryReceipt: { version: 'mt5_position_deals_account_bound_v1',
    positionId: '7001', accountKey, accountVerified: true, hedgingVerified: true } };
}
function fixture(actual = 0.2) {
  const position = { status: 'RECONCILIATION_PENDING', accountKey, mt5PositionId: '7001',
    brokerSymbol: 'US30.test', type: 'BUY', lotSize: 0.5, brokerMagic: 202400,
    executionIntentToken: 'fixture', mt5OrderId: '8001', mt5EntryDealId: '9001',
    actualFilledVolume: 0.5, fillVolumeSource: 'EXACT_POSITION_ENTRY_DEALS' };
  const entry = deal();
  return { position, beforeSummary: summary([entry]),
    afterSummary: summary(actual > 0 ? [entry, deal({ id: '9002', orderId: '8002', entryName: 'OUT', typeName: 'SELL',
      volume: actual, price: 102, time: '2026-09-18T00:01:00.000Z', profit: 2, commission: -0.1, fee: -0.02 })] : [entry]),
    brokerPositions: [{ id: '7001', symbol: 'US30.test', type: 'BUY', volume: 0.5 - actual,
      magic: 202400, comment: 'fixture' }],
    ownership: { version: 'mt5_close_ownership_v1', accountKey, account: { ...account },
      positionId: '7001', symbol: 'US30.test', type: 'BUY', volume: 0.5, magic: 202400, comment: 'fixture' },
    orderId: '8002', requestedVolume: 0.2,
    orderFinality: { version: 'mt5_exact_close_order_finality_v1', orderId: '8002', positionId: '7001',
      symbol: 'US30.test', accountKey, accountVerified: true, hedgingVerified: true,
      activeQueryComplete: true, historyQueryComplete: true, terminal: true, reasonCode: null,
      activeBefore: [], activeAfter: [], history: [{ orderId: '8002', positionId: '7001', symbol: 'US30.test',
        type: 'SELL', state: 4, stateName: 'FILLED', volumeInitial: 0.2, volumeCurrent: 0 }] } };
}
const pending = (value, reasonCode) => expect(validatePartialCloseReceipt(value)).toMatchObject({ passed: false,
  status: 'RECONCILIATION_PENDING', ...(reasonCode ? { reasonCode } : {}), authorizesRetry: false });

test('confirms exact requested OUT and positive owned residual without authorizing actions', () => {
  const input = fixture();
  const before = JSON.stringify(input);
  const result = validatePartialCloseReceipt(input);
  expect(result).toMatchObject({ passed: true, status: 'CONFIRMED_REMAINDER', requestedSatisfied: true,
    actualClosedVolume: 0.2, remainingVolume: 0.3, incrementalExitDealIds: ['9002'],
    authorizesTrading: false, authorizesRetry: false, authorizesRecovery: false });
  expect(result.realizedCashDelta).toBeCloseTo(1.88);
  for (const field of ['beforeDealsSha256', 'afterDealsSha256', 'entryDealsSha256', 'newDealsSha256',
    'ownershipSha256', 'orderFinalitySha256', 'receiptSha256']) expect(result[field]).toMatch(/^[a-f0-9]{64}$/);
  expect(JSON.stringify(input)).toBe(before);
  expect(validatePartialCloseReceipt(input)).toEqual(result);
});

test('a canceled partially filled order reports only actual OUT, never planned subtraction', () => {
  const input = fixture(0.1);
  Object.assign(input.orderFinality.history[0], { state: 2, stateName: 'CANCELED', volumeCurrent: 0.1 });
  expect(validatePartialCloseReceipt(input)).toMatchObject({ passed: true, requestedSatisfied: false,
    actualClosedVolume: 0.1, remainingVolume: 0.4 });
});

test('terminal no-fill remains a non-pass without retry permission', () => {
  const input = fixture(0);
  Object.assign(input.orderFinality.history[0], { state: 2, stateName: 'CANCELED', volumeCurrent: 0.2 });
  expect(validatePartialCloseReceipt(input)).toMatchObject({ passed: false, status: 'TERMINAL_NO_FILL',
    actualClosedVolume: 0, remainingVolume: 0.5, requestedSatisfied: false, authorizesRetry: false });
});

test('fully closed lifecycle, including external stop race, goes only to full settlement', () => {
  const input = fixture();
  input.afterSummary.deals.push(deal({ id: '9003', orderId: '8003', entryName: 'OUT', typeName: 'SELL',
    volume: 0.3, time: '2026-09-18T00:01:01.000Z', reasonName: 'SL', profit: -3 }));
  input.brokerPositions = [];
  expect(validatePartialCloseReceipt(input)).toMatchObject({ passed: false, status: 'CLOSED_SETTLEMENT_PENDING',
    remainingVolume: 0, authorizesRecovery: false });
  expect(validatePartialCloseReceipt(input).actualClosedVolume).toBeUndefined();
});

test('flat claim contradicted by inventory cannot be handed to settlement', () => {
  const input = fixture(0.5);
  input.brokerPositions = [{ ...input.brokerPositions[0], volume: 0.1 }];
  pending(input, 'BROKER_LIFECYCLE_INVENTORY_UNVERIFIED');
});

test('still-open foreign OUT/SL race cannot be attributed to this partial', () => {
  const input = fixture(0.1);
  input.afterSummary.deals.push(deal({ id: '9003', orderId: '8003', entryName: 'OUT', typeName: 'SELL', volume: 0.1,
    time: '2026-09-18T00:01:01.000Z', reasonName: 'SL' }));
  input.brokerPositions[0].volume = 0.3;
  pending(input, 'PARTIAL_CLOSE_FOREIGN_NEW_DEAL');
});

test('a different old terminal order on the same position cannot stand in for this request', () => {
  const input = fixture();
  input.orderId = '8009'; input.orderFinality.orderId = '8009'; input.orderFinality.history[0].orderId = '8009';
  pending(input, 'PARTIAL_CLOSE_FOREIGN_NEW_DEAL');
});

test('an order already present in the frozen pre-request lifecycle cannot be reused', () => {
  const input = fixture(0.1);
  const previous = deal({ id: '8999', orderId: '8002', entryName: 'OUT', typeName: 'SELL', volume: 0.1,
    time: '2026-09-18T00:00:30.000Z' });
  input.beforeSummary.deals.push(previous); input.afterSummary.deals.push(previous);
  input.ownership.volume = 0.4; input.brokerPositions[0].volume = 0.3;
  pending(input, 'PARTIAL_CLOSE_ORDER_PRESENT_BEFORE_REQUEST');
});

test('preserves preceding partial history and treats mutable lotSize independently of original fills', () => {
  const input = fixture(0.1);
  const previous = deal({ id: '8999', orderId: '7999', entryName: 'OUT', typeName: 'SELL', volume: 0.1,
    time: '2026-09-18T00:00:30.000Z' });
  input.beforeSummary.deals.push(previous); input.afterSummary.deals.push(previous);
  input.ownership.volume = 0.4; input.position.lotSize = 0.4; input.brokerPositions[0].volume = 0.3;
  Object.assign(input.orderFinality.history[0], { state: 2, stateName: 'CANCELED', volumeCurrent: 0.1 });
  expect(validatePartialCloseReceipt(input)).toMatchObject({ passed: true, beforeRemainingVolume: 0.4,
    remainingVolume: 0.30000000000000004, actualClosedVolume: 0.1 });
  input.afterSummary.deals = input.afterSummary.deals.filter((row) => row.id !== '8999');
  input.brokerPositions[0].volume = 0.4;
  pending(input, 'PARTIAL_CLOSE_HISTORY_TRUNCATED');
});

test('any changed old row, including fees or metadata, invalidates the chain', () => {
  const input = fixture();
  input.afterSummary.deals[0] = { ...input.afterSummary.deals[0], commission: -0.3 };
  pending(input, 'PARTIAL_CLOSE_PRIOR_DEAL_CHANGED');
});

test('new entries cannot silently change the original entry set', () => {
  const input = fixture();
  input.afterSummary.deals.push(deal({ id: '9010', volume: 0.1 }));
  pending(input, 'BROKER_SETTLEMENT_ENTRY_VOLUME_MISMATCH');
});

test.each(['beforeSummary', 'afterSummary'])('truncated entry history fails %s against independent fill anchor', (key) => {
  const input = fixture(); input[key] = structuredClone(input[key]); input[key].deals[0].volume = 0.4;
  pending(input, 'BROKER_SETTLEMENT_ENTRY_VOLUME_MISMATCH');
});

test.each(['beforeSummary', 'afterSummary'])('invalid cash in %s cannot produce a receipt', (key) => {
  const input = fixture(); input[key] = structuredClone(input[key]); input[key].deals[0].fee = null;
  pending(input, 'BROKER_DEAL_CASH_INVALID');
});

test.each([undefined, null, '', '0', 0, true, Number.MAX_SAFE_INTEGER + 1])('no valid close order identity %p is never inferred', (orderId) => {
  const input = fixture(); input.orderId = orderId; pending(input, 'PARTIAL_CLOSE_ORDER_ID_REQUIRED');
});

test.each([undefined, null, [], [{ id: '7002' }]])('exact residual inventory is mandatory %p', (brokerPositions) => {
  pending({ ...fixture(), brokerPositions });
});

test.each([
  (x) => { x.position.accountKey = 'other'; }, (x) => { x.ownership.account.login = '99999'; },
  (x) => { x.ownership.symbol = 'OTHER'; }, (x) => { x.ownership.type = 'SELL'; },
  (x) => { x.ownership.positionId = '7002'; }, (x) => { x.ownership.magic = 99; },
  (x) => { x.ownership.comment = 'other'; }, (x) => { x.ownership.volume = NaN; },
])('invalid ownership %# fails before attribution', (change) => {
  const input = fixture(); change(input); pending(input, 'PARTIAL_CLOSE_OWNERSHIP_MISMATCH');
});

test.each(['beforeSummary', 'afterSummary'])('query account mismatch in %s stays pending', (key) => {
  const input = fixture(); input[key].queryReceipt.accountKey = 'other'; pending(input, 'BROKER_SETTLEMENT_ACCOUNT_MISMATCH');
});

test.each([
  (x) => { x.orderFinality = null; }, (x) => { x.orderFinality.version = 'old'; },
  (x) => { x.orderFinality.terminal = false; }, (x) => { x.orderFinality.accountKey = 'other'; },
  (x) => { x.orderFinality.historyQueryComplete = false; }, (x) => { x.orderFinality.activeQueryComplete = false; },
  (x) => { x.orderFinality.activeBefore = [x.orderFinality.history[0]]; },
  (x) => { x.orderFinality.activeAfter = null; }, (x) => { x.orderFinality.history = []; },
  (x) => { x.orderFinality.history.push(x.orderFinality.history[0]); },
  (x) => { x.orderFinality.history[0].orderId = '8003'; },
  (x) => { x.orderFinality.history[0].type = 'BUY'; },
  (x) => { x.orderFinality.history[0].state = 3; x.orderFinality.history[0].stateName = 'PARTIAL'; },
  (x) => { x.orderFinality.history[0].volumeInitial = 0.3; },
  (x) => { x.orderFinality.history[0].volumeCurrent = 0.1; },
])('missing/active/inconsistent finality %# stays pending', (change) => {
  const input = fixture(); change(input); pending(input, 'PARTIAL_CLOSE_ORDER_FINALITY_UNVERIFIED');
});

test.each([0, -1, NaN, Infinity, '0.2', null, true, 0.5, 0.6])('invalid partial request volume %p rejects', (requestedVolume) => {
  pending({ ...fixture(), requestedVolume });
});

test('frozen pre-send remainder must equal cumulative remaining volume', () => {
  const input = fixture(); input.ownership.volume = 0.4;
  pending(input, 'PARTIAL_CLOSE_BEFORE_VOLUME_UNVERIFIED');
});

test('new exact-order fills greater than request reject even if inventory balances', () => {
  pending(fixture(0.3), 'PARTIAL_CLOSE_INCREMENT_VOLUME_MISMATCH');
});

test('residual broker volume and magic/comment must agree with owned lifecycle', () => {
  const input = fixture(); input.brokerPositions[0].volume = 0.4;
  pending(input, 'BROKER_LIFECYCLE_REMAINING_VOLUME_MISMATCH');
  input.brokerPositions[0].volume = 0.3; input.brokerPositions[0].comment = 'foreign';
  pending(input, 'PARTIAL_CLOSE_REMAINDER_OWNERSHIP_MISMATCH');
});

test('missing exact entry anchor never falls back to requested or remaining lot size', () => {
  const input = fixture(); delete input.position.fillVolumeSource;
  pending(input, 'BROKER_ENTRY_VOLUME_ANCHOR_UNAVAILABLE');
});

test('duplicate identical rows normalize without double counting; conflicts fail closed', () => {
  const input = fixture(); input.afterSummary.deals.push({ ...input.afterSummary.deals[1] });
  expect(validatePartialCloseReceipt(input).actualClosedVolume).toBe(0.2);
  input.afterSummary.deals[2].fee = -1;
  pending(input, 'BROKER_DEAL_DUPLICATE_CONFLICT');
});

test('invalid outer input never throws', () => {
  for (const input of [null, undefined, 3, [], {}]) expect(() => validatePartialCloseReceipt(input)).not.toThrow();
});

test.each([0, 0.1])('FILLED order cannot certify incomplete observed fills %p', (actual) => {
  pending(fixture(actual), 'PARTIAL_CLOSE_ORDER_DEAL_VOLUME_MISMATCH');
});

test('canceled-order unfilled quantity must agree with its exact exit deals', () => {
  const input = fixture(0.1);
  Object.assign(input.orderFinality.history[0], { state: 2, stateName: 'CANCELED', volumeCurrent: 0.15 });
  pending(input, 'PARTIAL_CLOSE_ORDER_DEAL_VOLUME_MISMATCH');
});
