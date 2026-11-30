const { validateBrokerSettlement, validateBrokerPositionLifecycle } = require('../src/utils/brokerSettlementContract');
const { brokerPosition, brokerSummary, brokerDeal } = require('./helpers/brokerSettlementFixtures');
const anchored = (extra = {}) => brokerPosition({ actualFilledVolume: 0.1,
  fillVolumeSource: 'EXACT_POSITION_ENTRY_DEALS', ...extra });

test('rejects a balanced but truncated lifecycle against confirmed initial fills', () => {
  const summary = brokerSummary();
  summary.deals = summary.deals.map((row) => ({ ...row, volume: 0.04 }));
  expect(validateBrokerSettlement(summary, anchored({ lotSize: 0.06 })))
    .toMatchObject({ passed: false, reasonCode: 'BROKER_SETTLEMENT_ENTRY_VOLUME_MISMATCH' });
});

test('keeps cumulative entry/exit separate from remaining local lotSize', () => {
  const summary = brokerSummary();
  summary.deals[1].volume = 0.04;
  summary.deals.push({ ...summary.deals[1], id: '9003', orderId: '8003', volume: 0.06 });
  expect(validateBrokerSettlement(summary, anchored({ lotSize: 0.06 }))).toMatchObject({
    passed: true, entryVolume: 0.1, exitVolume: 0.1, remainingVolume: 0,
    entryVolumeEvidence: { status: 'CONFIRMED_LOCAL_ENTRY_RECEIPT', volume: 0.1 },
  });
});

test.each([0, null, NaN, Infinity, '0.1', true])('rejects malformed confirmed quantity %p', (actualFilledVolume) => {
  expect(validateBrokerSettlement(brokerSummary(), anchored({ actualFilledVolume }))).toMatchObject({
    passed: false, reasonCode: 'BROKER_ENTRY_VOLUME_ANCHOR_INVALID',
  });
});

test('a matched recovery receipt binds the complete original entry-deal set', () => {
  const position = anchored({ fillVolumeReceipt: { matched: true,
    source: 'EXACT_POSITION_ENTRY_DEALS_VS_OPEN_POSITION', actualFilledVolume: 0.1, entryDealIds: ['9001', '9010'] } });
  expect(validateBrokerSettlement(brokerSummary(), position)).toMatchObject({
    passed: false, reasonCode: 'BROKER_SETTLEMENT_ENTRY_DEAL_SET_MISMATCH',
  });
  const summary = brokerSummary(); summary.deals[0].volume = 0.04;
  summary.deals.push(brokerDeal({ id: '9010', volume: 0.06 }));
  expect(validateBrokerSettlement(summary, position).passed).toBe(true);
});

test('provisional/requested/original volume is not promoted to confirmed evidence', () => {
  const position = brokerPosition({ actualFilledVolume: 0.1, fillVolumeSource: 'REQUESTED_VOLUME_FALLBACK',
    originalLotSize: 0.1, requestedVolume: 0.1 });
  expect(validateBrokerSettlement(brokerSummary(), position).entryVolumeEvidence.status).toBe('BROKER_QUERY_ONLY');
  expect(validateBrokerPositionLifecycle(brokerSummary(), position, { requireEntryAnchor: true })).toMatchObject({
    passed: false, reasonCode: 'BROKER_ENTRY_VOLUME_ANCHOR_UNAVAILABLE',
  });
});

test('verifies open residual only when cumulative deals and exact inventory balance', () => {
  const summary = brokerSummary(); summary.deals[1].volume = 0.04;
  const brokerPositions = [{ id: '7001', symbol: 'US30', type: 'BUY', volume: 0.06 }];
  expect(validateBrokerPositionLifecycle(summary, anchored(), { requireEntryAnchor: true, brokerPositions }))
    .toMatchObject({ passed: true, closed: false, entryVolume: 0.1, exitVolume: 0.04, remainingVolume: 0.060000000000000005 });
  expect(validateBrokerSettlement(summary, anchored()).passed).toBe(false);
  brokerPositions[0].volume = 0.1;
  expect(validateBrokerPositionLifecycle(summary, anchored(), { brokerPositions })).toMatchObject({
    passed: false, reasonCode: 'BROKER_LIFECYCLE_REMAINING_VOLUME_MISMATCH',
  });
});

test.each([null, [], [{ id: '7002', symbol: 'US30', type: 'BUY', volume: 0.06 }]])('open residual rejects missing/wrong inventory %p', (brokerPositions) => {
  const summary = brokerSummary(); summary.deals[1].volume = 0.04;
  expect(validateBrokerPositionLifecycle(summary, anchored(), { brokerPositions }).passed).toBe(false);
});

test('closed receipt cannot contradict a still-open exact broker position', () => {
  expect(validateBrokerPositionLifecycle(brokerSummary(), anchored(), { brokerPositions: [{ id: '7001' }] }).passed).toBe(false);
  expect(validateBrokerPositionLifecycle(brokerSummary(), anchored(), { brokerPositions: [] }).passed).toBe(true);
});
