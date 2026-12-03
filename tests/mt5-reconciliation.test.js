const {
  buildClosedTradeSnapshot,
  buildPostFillProtectionReceipt,
  mapDealReasonToExitReason,
  normalizeExitReasonCode,
  hasBrokerExitEvidence,
} = require('../src/utils/mt5Reconciliation');
const { brokerSummary, brokerPosition } = require('./helpers/brokerSettlementFixtures');

describe('strict Live broker settlement evidence', () => {
  test('accepts complete account-bound deals and derives cash from raw deals, not the summary claim', () => {
    const summary = brokerSummary({ realizedProfit: 999 });
    expect(hasBrokerExitEvidence(summary, brokerPosition())).toBe(true);
    const snapshot = buildClosedTradeSnapshot(brokerPosition(), summary, { requireBrokerEvidence: true });
    expect(snapshot.profitLoss).toBeCloseTo(-1.4);
    expect(snapshot.grossProfitLoss).toBeCloseTo(-1);
    expect(snapshot.pnlSource).toBe('BROKER_EXACT_DEALS');
    expect(snapshot.settlementReceipt).toMatchObject({ passed: true, lastExitDealId: '9002' });
  });

  test.each([
    ['missing ticket', (s) => { delete s.deals[1].id; }],
    ['zero ticket', (s) => { s.deals[1].id = '0'; }],
    ['wrong position', (s) => { s.deals[1].positionId = '7002'; }],
    ['wrong symbol', (s) => { s.deals[1].symbol = 'NAS100'; }],
    ['missing profit', (s) => { delete s.deals[1].profit; }],
    ['null commission', (s) => { s.deals[1].commission = null; }],
    ['nonfinite fee', (s) => { s.deals[1].fee = Number.NaN; }],
    ['missing swap', (s) => { delete s.deals[1].swap; }],
    ['wrong exit direction', (s) => { s.deals[1].typeName = 'BUY'; }],
    ['partial exit', (s) => { s.deals[1].volume = 0.05; }],
    ['excess exit', (s) => { s.deals[1].volume = 0.2; }],
    ['INOUT reversal', (s) => { s.deals[1].entryName = 'INOUT'; }],
    ['unattributed close-by', (s) => { s.deals[1].entryName = 'OUT_BY'; }],
    ['unverified hedging', (s) => { delete s.queryReceipt.hedgingVerified; }],
    ['wrong query account', (s) => { s.queryReceipt.accountKey = 'acct_other'; }],
    ['missing query account binding', (s) => { delete s.queryReceipt; }],
    ['conflicting duplicate ticket', (s) => { s.deals.push({ ...s.deals[1], profit: -2 }); }],
  ])('keeps %s out of Live settlement', (_, mutate) => {
    const summary = brokerSummary();
    mutate(summary);
    expect(hasBrokerExitEvidence(summary, brokerPosition())).toBe(false);
    expect(() => buildClosedTradeSnapshot(brokerPosition(), summary, { requireBrokerEvidence: true })).toThrow();
  });

  test('deduplicates identical broker tickets and allows fully closed managed partials', () => {
    const summary = brokerSummary();
    summary.deals[1].volume = 0.04;
    summary.deals[1].profit = -0.4;
    summary.deals.push({ ...summary.deals[1], id: '9003', orderId: '8003', volume: 0.06, profit: -0.6 });
    summary.deals.push({ ...summary.deals[1] });
    const snapshot = buildClosedTradeSnapshot(brokerPosition({ lotSize: 0.06 }), summary, { requireBrokerEvidence: true });
    expect(snapshot.profitLoss).toBeCloseTo(-1.6);
    expect(snapshot.settlementReceipt).toMatchObject({ entryVolume: 0.1, exitVolume: 0.1, duplicateCount: 1 });
  });

  test('requires account provenance for Live, without rewriting existing closed ledger rows', () => {
    expect(hasBrokerExitEvidence(brokerSummary(), brokerPosition({ accountKey: null }))).toBe(false);
    expect(() => buildClosedTradeSnapshot(brokerPosition(), null, { requireBrokerEvidence: true })).toThrow();
  });

  test('matches persisted entry order/deal identities when present', () => {
    expect(hasBrokerExitEvidence(brokerSummary(), brokerPosition({ mt5OrderId: '8001', mt5EntryDealId: '9001' }))).toBe(true);
    expect(hasBrokerExitEvidence(brokerSummary(), brokerPosition({ mt5OrderId: '8002' }))).toBe(false);
    expect(hasBrokerExitEvidence(brokerSummary(), brokerPosition({ mt5EntryDealId: '9002' }))).toBe(false);
  });

  test('labels an intentional offline estimate explicitly', () => {
    const snapshot = buildClosedTradeSnapshot(brokerPosition(), null, { exitPrice: 90 });
    expect(snapshot.pnlSource).toBe('ESTIMATED_STATIC_CONTRACT');
    expect(snapshot.brokerEvidenceVerified).toBe(false);
  });
});

describe('MT5 post-fill broker risk budget', () => {
  test('accepts lower cash risk from a partial fill when price geometry remains within tolerance', () => {
    const receipt = buildPostFillProtectionReceipt({
      side: 'BUY',
      plannedEntryPrice: 100,
      executedEntryPrice: 100,
      sl: 95,
      tp: 110,
      plannedRiskAmount: 10,
      actualRiskAmount: 6,
    });

    expect(receipt).toEqual(expect.objectContaining({
      passed: true,
      reasonCode: null,
      riskAmountDeviationPct: 0.4,
      riskAmountExcessPct: 0,
    }));
  });

  test('rejects broker-native cash risk above the authorized tolerance', () => {
    const receipt = buildPostFillProtectionReceipt({
      side: 'BUY',
      plannedEntryPrice: 100,
      executedEntryPrice: 100,
      sl: 95,
      tp: 110,
      plannedRiskAmount: 10,
      actualRiskAmount: 11,
    });

    expect(receipt).toEqual(expect.objectContaining({
      passed: false,
      reasonCode: 'POST_FILL_RISK_DRIFT',
      riskAmountExcessPct: 0.1,
    }));
  });
});

describe('MT5 exit reason normalization', () => {
  test('keeps raw stop-loss reason while preserving protective stop categories', () => {
    expect(mapDealReasonToExitReason('SL')).toBe('SL_HIT');
    expect(mapDealReasonToExitReason('SL', 'EXTERNAL', {
      protectiveStopState: { phase: 'breakeven' },
    })).toBe('BREAKEVEN_SL_HIT');
    expect(mapDealReasonToExitReason('SL', 'EXTERNAL', {
      protectiveStopState: { phase: 'trailing' },
    })).toBe('TRAILING_SL_HIT');
    expect(mapDealReasonToExitReason('SL', 'EXTERNAL', {
      protectiveStopState: { phase: 'custom_protection' },
    })).toBe('PROTECTIVE_SL_HIT');
  });

  test('normalizes external and manual close aliases', () => {
    expect(normalizeExitReasonCode('SL_HIT')).toBe('SL_HIT');
    expect(normalizeExitReasonCode('TRAILING_STOP')).toBe('TRAILING_SL_HIT');
    expect(normalizeExitReasonCode('MANUAL')).toBe('MANUAL_CLOSE');
    expect(normalizeExitReasonCode('EXTERNAL')).toBe('BROKER_EXTERNAL');
    expect(mapDealReasonToExitReason('CLIENT', 'MANUAL')).toBe('MANUAL_CLOSE');
    expect(mapDealReasonToExitReason('EXPERT', 'EXTERNAL')).toBe('BROKER_EXTERNAL');
  });
});

describe('MT5 close time-domain reconciliation', () => {
  const position = {
    symbol: 'US30',
    type: 'BUY',
    entryPrice: 53000,
    lotSize: 0.1,
    openedAt: '2026-01-01T00:00:00.000Z',
    riskConfigSnapshot: {
      sourceCandleTimeZone: 'Europe/Athens',
    },
  };

  test.each([
    ['summer UTC+3', '2026-08-03T15:45:00.000Z', '2026-08-03T12:45:00.000Z'],
    ['winter UTC+2', '2026-01-03T15:45:00.000Z', '2026-01-03T13:45:00.000Z'],
  ])('converts a %s broker wall-clock label with IANA DST rules', (_, brokerLabel, expectedUtc) => {
    const snapshot = buildClosedTradeSnapshot(position, {
      entryPrice: 53000,
      exitPrice: 53010,
      exitTime: brokerLabel,
      exitReason: 'TP',
      realizedProfit: 10,
      exitDeals: [{ id: '9001' }],
    }, {
      canonicalCloseObservedAt: new Date('2026-08-21T12:00:00.000Z'),
    });

    expect(snapshot.closedAt.toISOString()).toBe(expectedUtc);
    expect(snapshot.canonicalCloseObservedAt.toISOString()).toBe('2026-08-21T12:00:00.000Z');
    expect(snapshot.brokerExitLabelTime).toBe(brokerLabel);
    expect(snapshot.brokerExitTimeConversionReceipt).toEqual(expect.objectContaining({
      sourceLabel: brokerLabel,
      sourceTimeZone: 'Europe/Athens',
      convertedUtc: expectedUtc,
      method: 'IANA_TIME_ZONE_WALL_CLOCK_CONVERSION',
    }));
    expect(snapshot.timeDomain).toEqual(expect.objectContaining({
      closedAt: 'BROKER_LABEL_IANA_CONVERTED_TO_UTC',
      brokerExitLabelTime: 'MT5_BROKER_WALL_CLOCK_LABEL_NOT_UTC',
    }));
  });

  test('uses the first application observation when no trusted broker time zone exists', () => {
    const observedAt = new Date('2026-08-03T12:45:01.000Z');
    const snapshot = buildClosedTradeSnapshot({
      ...position,
      riskConfigSnapshot: null,
    }, {
      entryPrice: 53000,
      exitPrice: 53010,
      exitTime: '2026-08-03T15:45:00.000Z',
      exitReason: 'TP',
      realizedProfit: 10,
      exitDeals: [{ id: '9001' }],
    }, {
      canonicalCloseObservedAt: observedAt,
    });

    expect(snapshot.closedAt).toEqual(observedAt);
    expect(snapshot.brokerExitLabelTime).toBe('2026-08-03T15:45:00.000Z');
    expect(snapshot.brokerExitTimeConversionReceipt).toBeNull();
    expect(snapshot.timeDomain.closedAt).toBe('APPLICATION_UTC_OBSERVED_AT');
  });
});
