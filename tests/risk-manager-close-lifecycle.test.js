jest.mock('../src/config/db', () => ({
  positionsDb: { find: jest.fn(), count: jest.fn() },
  paperPositionsDb: { find: jest.fn(), count: jest.fn() },
  riskStateDb: { findOne: jest.fn(), update: jest.fn() },
  tradesDb: { find: jest.fn() }, tradeLogDb: { find: jest.fn() },
}));
jest.mock('../src/models/RiskProfile', () => ({ getActive: jest.fn(), toRuntimeSettings: jest.fn() }));
jest.mock('../src/services/auditService', () => ({
  REASON: { BROKER_PNL_PARITY_MISMATCH: 'BROKER_PNL_PARITY_MISMATCH' }, riskRejected: jest.fn(),
}));
jest.mock('../src/services/fileLogger', () => ({
  install: jest.fn(), system: jest.fn(), error: jest.fn(), signalAudit: jest.fn(), executionAudit: jest.fn(),
}));
jest.mock('../src/services/mt5Service', () => ({
  isConnected: jest.fn(), getAccountInfo: jest.fn(), calculateOrderProfit: jest.fn(),
}));
jest.mock('../src/services/strategyDailyStopService', () => ({ resolveTradingDay: jest.fn() }));
jest.mock('../src/services/executionPolicyService', () => ({
  calculateExecutionScore: jest.fn(), DEFAULT_EXECUTION_POLICY: {},
}));
jest.mock('../src/services/protectiveOrderService', () => ({ validateProtectiveGeometry: jest.fn() }));
jest.mock('../src/services/symbolCustomExecutionEligibilityService', () => ({
  COOLDOWN_AFTER_ANY_EXIT: 'COOLDOWN_AFTER_ANY_EXIT', evaluateClosedTradeCooldown: jest.fn(),
}));

const riskManager = require('../src/services/riskManager');
const auditService = require('../src/services/auditService');
const fileLogger = require('../src/services/fileLogger');
const db = require('../src/config/db');
const { buildTradeAccountFields } = require('../src/utils/tradeAccountIdentity');
const { validateBrokerSettlement, BROKER_QUERY_CONTRACT } = require('../src/utils/brokerSettlementContract');

const ACCOUNT = Object.freeze({
  login: 10001, server: 'Fixture-Demo', tradeMode: 0,
  currency: 'USD', marginMode: 2, isHedging: true,
});
const ACCOUNT_KEY = buildTradeAccountFields(ACCOUNT).accountKey;
const SPEC = Object.freeze({
  symbol: 'US30', currencyProfit: 'USD', tradeCalcMode: 2,
  tradeContractSize: 1, tradeTickSize: 0.1, tradeTickValue: 0.1,
  tradeTickValueProfit: 0.1, tradeTickValueLoss: 0.1,
});

function deal(index, entryName, volume, price, profit = 0, side = 'BUY') {
  return {
    id: String(9001 + index), orderId: String(8001 + index), positionId: '7001', symbol: 'US30',
    entryName, typeName: entryName === 'IN' ? side : side === 'BUY' ? 'SELL' : 'BUY',
    volume, price, profit, commission: -0.1, swap: 0, fee: 0,
    time: new Date(Date.UTC(2026, 8, 18, 10, index)).toISOString(),
  };
}

function fixture(rows = [deal(0, 'IN', 0.2, 1000), deal(1, 'OUT', 0.1, 1100, 10), deal(2, 'OUT', 0.1, 1200, 20)]) {
  const entries = [...new Map(rows.filter((row) => row.entryName === 'IN').map((row) => [row.id, row])).values()];
  const entryVolume = entries.reduce((sum, row) => sum + row.volume, 0);
  const position = {
    symbol: 'US30', brokerSymbol: 'US30', strategy: 'US30_PROBABILITY_RANGE_SCALPER_V1',
    source: 'symbolCustom', type: entries[0].typeName, mt5PositionId: '7001', accountKey: ACCOUNT_KEY,
    mt5EntryDealId: entries[0].id, mt5OrderId: entries[0].orderId,
    lotSize: 0.1, requestedVolume: 9, entryPrice: entries[0].price,
    actualFilledVolume: entryVolume, fillVolumeSource: 'EXACT_POSITION_ENTRY_DEALS',
    fillVolumeReceipt: {
      source: 'EXACT_POSITION_ENTRY_DEALS_VS_OPEN_POSITION', matched: true,
      actualFilledVolume: entryVolume, brokerPositionVolume: entryVolume,
      entryDealIds: entries.map((row) => row.id),
    },
  };
  const summary = { deals: rows, queryReceipt: {
    version: BROKER_QUERY_CONTRACT, positionId: '7001',
    accountKey: ACCOUNT_KEY, accountVerified: true, hedgingVerified: true,
  } };
  const validated = validateBrokerSettlement(summary, position);
  if (!validated.passed) throw new Error(`Invalid test receipt: ${validated.reasonCode}`);
  return { position, snapshot: {
    brokerEvidenceVerified: true, pnlSource: 'BROKER_EXACT_DEALS',
    settlementReceipt: { ...validated, summary: undefined }, dealSummary: validated.summary,
    grossProfitLoss: validated.summary.grossProfitLoss,
    entryPrice: validated.summary.entryPrice, exitPrice: validated.summary.exitPrice,
    closedAt: '2026-09-18T11:00:00.000Z',
  } };
}

function nativeEstimate(symbol, type, volume, openPrice, closePrice, overrides = {}) {
  return { symbol, type, volume, openPrice, closePrice,
    profit: (closePrice - openPrice) * volume * (type === 'BUY' ? 1 : -1),
    symbolInfo: { ...SPEC }, ...overrides };
}

describe('broker-native closed lifecycle P/L parity (fully isolated)', () => {
  let broker;
  let recordBlock;
  beforeEach(() => {
    jest.clearAllMocks();
    broker = {
      isConnected: jest.fn(() => true),
      getAccountInfo: jest.fn(async () => ({ ...ACCOUNT })),
      calculateOrderProfit: jest.fn(async (...args) => nativeEstimate(...args)),
    };
    recordBlock = jest.spyOn(riskManager, '_recordBrokerParityBlock').mockResolvedValue({ fixture: true });
  });
  afterEach(() => {
    expect(fileLogger.executionAudit).not.toHaveBeenCalled();
    expect(fileLogger.system).not.toHaveBeenCalled();
    expect(db.riskStateDb.update).not.toHaveBeenCalled();
    recordBlock.mockRestore();
  });
  const reconcile = (data, broker) => riskManager.reconcileClosedTradeRisk(
    data.position, data.snapshot, { mt5Service: broker }
  );

  test('values both real exits, not the remaining/requested volume against exit VWAP', async () => {
    const data = fixture();
    const before = JSON.stringify(data);
    const result = await reconcile(data, broker);
    expect(result).toMatchObject({ available: true, passed: true, needsReview: false,
      volume: 0.2, entryVolume: 0.2, exitVolume: 0.2, actualGrossProfit: 30, expectedGrossProfit: 30,
      historicalApplicability: 'UNATTESTED', historicalParityVerified: false,
      valuationScope: 'CURRENT_NATIVE_CONTRACT_DIAGNOSTIC' });
    expect(broker.calculateOrderProfit.mock.calls).toEqual([
      ['US30', 'BUY', 0.1, 1000, 1100], ['US30', 'BUY', 0.1, 1000, 1200],
    ]);
    expect(broker.getAccountInfo).toHaveBeenCalledTimes(4);
    expect(recordBlock).not.toHaveBeenCalled();
    expect(JSON.stringify(data)).toBe(before);
  });

  test('keeps a verified non-partial lifecycle comparable with current bridge metadata', async () => {
    const data = fixture([deal(0, 'IN', 0.2, 1000), deal(1, 'OUT', 0.2, 1150, 30)]);
    broker.calculateOrderProfit.mockImplementation(async (...args) => {
      const estimate = nativeEstimate(...args);
      delete estimate.symbolInfo.tradeCalcMode;
      return estimate;
    });
    expect(await reconcile(data, broker)).toMatchObject({ available: true, passed: true, expectedGrossProfit: 30 });
    expect(broker.calculateOrderProfit).toHaveBeenCalledTimes(1);
  });

  test('uses the proper SELL side for every partial exit', async () => {
    const data = fixture([deal(0, 'IN', 0.2, 1200, 0, 'SELL'),
      deal(1, 'OUT', 0.1, 1100, 10, 'SELL'), deal(2, 'OUT', 0.1, 1000, 20, 'SELL')]);
    expect(await reconcile(data, broker)).toMatchObject({ passed: true, expectedGrossProfit: 30 });
    expect(broker.calculateOrderProfit.mock.calls.every((call) => call[1] === 'SELL')).toBe(true);
  });

  test('values multiple different-price entries at the contemporaneous linear cost basis', async () => {
    const data = fixture([deal(0, 'IN', 0.1, 1000), deal(1, 'IN', 0.1, 1100),
      deal(2, 'OUT', 0.1, 1200, 15), deal(3, 'OUT', 0.1, 1300, 25)]);
    expect(await reconcile(data, broker)).toMatchObject({ passed: true, expectedGrossProfit: 40 });
    expect(broker.calculateOrderProfit.mock.calls).toEqual([
      ['US30', 'BUY', 0.1, 1050, 1200], ['US30', 'BUY', 0.1, 1050, 1300],
    ]);
  });

  test('rebuilds the outstanding cost basis when another fill arrives after a partial exit', async () => {
    const data = fixture([deal(0, 'IN', 0.2, 1000), deal(1, 'OUT', 0.1, 1100, 10),
      deal(2, 'IN', 0.1, 1200), deal(3, 'OUT', 0.2, 1300, 40)]);
    expect(await reconcile(data, broker)).toMatchObject({ passed: true, expectedGrossProfit: 50 });
    expect(broker.calculateOrderProfit.mock.calls).toEqual([
      ['US30', 'BUY', 0.1, 1000, 1100], ['US30', 'BUY', 0.2, 1100, 1300],
    ]);
  });

  test('does not invent ordering for a tied partial exit and a different-price entry fill', async () => {
    const rows = [deal(0, 'IN', 0.2, 1000), deal(1, 'OUT', 0.1, 1100, 10),
      deal(2, 'IN', 0.1, 1200), deal(3, 'OUT', 0.2, 1300, 40)];
    rows[2].time = rows[1].time;
    expect(await reconcile(fixture(rows), broker)).toMatchObject({ available: false, passed: null,
      reasonCode: 'LIFECYCLE_COST_BASIS_ORDER_UNVERIFIED' });
    expect(broker.calculateOrderProfit).not.toHaveBeenCalled();
  });

  test('allows distinct broker millisecond timestamps to resolve that ordering', async () => {
    const rows = [deal(0, 'IN', 0.2, 1000), deal(1, 'OUT', 0.1, 1100, 10),
      deal(2, 'IN', 0.1, 1200), deal(3, 'OUT', 0.2, 1300, 40)];
    rows[2].time = rows[1].time;
    rows[1].timeMsc = Date.parse(rows[1].time) + 100;
    rows[2].timeMsc = Date.parse(rows[2].time) + 200;
    expect(await reconcile(fixture(rows), broker)).toMatchObject({ passed: true, expectedGrossProfit: 50 });
  });

  test('accepts same-price split entries without inventing a missing linear calc-mode field', async () => {
    const data = fixture([deal(0, 'IN', 0.1, 1000), deal(1, 'IN', 0.1, 1000), deal(2, 'OUT', 0.2, 1100, 20)]);
    broker.calculateOrderProfit.mockImplementation(async (...args) => {
      const estimate = nativeEstimate(...args);
      delete estimate.symbolInfo.tradeCalcMode;
      return estimate;
    });
    expect(await reconcile(data, broker)).toMatchObject({ passed: true, expectedGrossProfit: 20 });
  });

  test('deduplicates raw tickets before producing valuation legs', async () => {
    const rows = [deal(0, 'IN', 0.2, 1000), deal(1, 'OUT', 0.2, 1100, 20)];
    rows.push({ ...rows[1] });
    expect(await reconcile(fixture(rows), broker)).toMatchObject({ passed: true, expectedGrossProfit: 20 });
    expect(broker.calculateOrderProfit).toHaveBeenCalledTimes(1);
  });

  test('retains the existing mismatch tolerance and risk-block behavior', async () => {
    const data = fixture([deal(0, 'IN', 0.2, 1000), deal(1, 'OUT', 0.2, 1100, 30)]);
    const result = await reconcile(data, broker);
    expect(result).toMatchObject({ available: true, passed: false, tolerance: 1,
      expectedGrossProfit: 20, actualGrossProfit: 30, absoluteDeviation: 10 });
    expect(recordBlock).toHaveBeenCalledTimes(1);
    expect(auditService.riskRejected).toHaveBeenCalledTimes(1);
  });

  test('does not turn an explicitly zero native P/L into unavailable', async () => {
    const data = fixture([deal(0, 'IN', 0.2, 1000), deal(1, 'OUT', 0.2, 1000, 0)]);
    expect(await reconcile(data, broker)).toMatchObject({ passed: true, expectedGrossProfit: 0, actualGrossProfit: 0 });
  });

  test.each([
    ['missing verification', (d) => { d.snapshot.brokerEvidenceVerified = false; }],
    ['missing receipt', (d) => { delete d.snapshot.settlementReceipt; }],
    ['receipt hash changed', (d) => { d.snapshot.settlementReceipt.dealsSha256 = '0'.repeat(64); }],
    ['receipt volume changed', (d) => { d.snapshot.settlementReceipt.entryVolume = 0.1; }],
    ['wrong position', (d) => { d.position.mt5PositionId = '7999'; }],
    ['wrong account', (d) => { d.position.accountKey = 'acct_wrong'; }],
    ['missing raw rows', (d) => { delete d.snapshot.dealSummary.deals; }],
    ['partial-only rows', (d) => { d.snapshot.dealSummary.deals.pop(); }],
    ['unknown cash', (d) => { d.snapshot.dealSummary.deals[1].profit = null; }],
    ['unknown aggregate cash', (d) => { d.snapshot.grossProfitLoss = null; }],
    ['aggregate cash differs', (d) => { d.snapshot.grossProfitLoss = 999; }],
    ['unknown close time', (d) => { d.snapshot.closedAt = 'not-a-date'; }],
    ['unknown filled volume', (d) => { d.position.actualFilledVolume = null; }],
    ['entry set changed', (d) => { d.position.fillVolumeReceipt.entryDealIds = ['9999']; }],
  ])('keeps %s unavailable without a native query or risk block', async (_, mutate) => {
    const data = fixture();
    mutate(data);
    expect(await reconcile(data, broker)).toMatchObject({ available: false, passed: null, needsReview: true });
    expect(broker.calculateOrderProfit).not.toHaveBeenCalled();
    expect(recordBlock).not.toHaveBeenCalled();
  });

  test('does not accept provisional/requested volume as an independent complete-entry anchor', async () => {
    const data = fixture();
    delete data.position.fillVolumeSource;
    delete data.position.fillVolumeReceipt;
    const validated = validateBrokerSettlement(data.snapshot.dealSummary, data.position);
    expect(validated.passed).toBe(true);
    data.snapshot.settlementReceipt = { ...validated, summary: undefined };
    expect(await reconcile(data, broker)).toMatchObject({ available: false, passed: null,
      reasonCode: 'LIFECYCLE_ENTRY_ANCHOR_UNAVAILABLE' });
    expect(broker.calculateOrderProfit).not.toHaveBeenCalled();
  });

  test.each(['before-first-query', 'after-first-query', 'between-legs', 'after-last-query'])('rejects account switch %s', async (phase) => {
    const switched = { ...ACCOUNT, login: 20002 };
    const switchIndex = ['before-first-query', 'after-first-query', 'between-legs', 'after-last-query'].indexOf(phase);
    broker.getAccountInfo.mockImplementation(async () => (
      broker.getAccountInfo.mock.calls.length - 1 === switchIndex ? switched : { ...ACCOUNT }
    ));
    expect(await reconcile(fixture(), broker)).toMatchObject({ available: false, passed: null,
      reasonCode: 'LIFECYCLE_ACCOUNT_MISMATCH' });
    expect(recordBlock).not.toHaveBeenCalled();
    expect(auditService.riskRejected).not.toHaveBeenCalled();
  });

  test.each([
    ['unknown account mode', { tradeMode: null }],
    ['misleading account mode label', { tradeMode: 'NOT_REAL' }],
    ['conflicting account mode fields', { tradeModeName: 'REAL' }],
    ['unsafe numeric account login', { login: Number.MAX_SAFE_INTEGER + 1 }],
    ['unknown currency', { currency: null }],
    ['netting account', { isHedging: false, marginMode: 0 }],
    ['missing account login', { login: null }],
  ])('rejects %s', async (_, patch) => {
    broker.getAccountInfo.mockResolvedValue({ ...ACCOUNT, ...patch });
    expect(await reconcile(fixture(), broker)).toMatchObject({ available: false, passed: null,
      reasonCode: 'LIFECYCLE_ACCOUNT_UNVERIFIED' });
    expect(broker.calculateOrderProfit).not.toHaveBeenCalled();
  });

  test('rejects account-currency change around a native query', async () => {
    broker.getAccountInfo.mockResolvedValueOnce({ ...ACCOUNT }).mockResolvedValue({ ...ACCOUNT, currency: 'EUR' });
    expect(await reconcile(fixture(), broker)).toMatchObject({ available: false, passed: null,
      reasonCode: 'LIFECYCLE_ACCOUNT_CURRENCY_CHANGED' });
  });

  test.each([
    ['null profit', (e) => { e.profit = null; }, 'LIFECYCLE_NATIVE_PROFIT_INVALID'],
    ['string profit', (e) => { e.profit = '10'; }, 'LIFECYCLE_NATIVE_PROFIT_INVALID'],
    ['nonfinite profit', (e) => { e.profit = Infinity; }, 'LIFECYCLE_NATIVE_PROFIT_INVALID'],
    ['wrong native symbol', (e) => { e.symbol = 'US30.other'; }, 'LIFECYCLE_NATIVE_QUERY_MISMATCH'],
    ['wrong native volume', (e) => { e.volume = 1; }, 'LIFECYCLE_NATIVE_QUERY_MISMATCH'],
    ['wrong native side', (e) => { e.type = 'SELL'; }, 'LIFECYCLE_NATIVE_QUERY_MISMATCH'],
    ['missing native spec', (e) => { delete e.symbolInfo; }, 'LIFECYCLE_NATIVE_CONTRACT_UNVERIFIED'],
    ['unknown native tick', (e) => { e.symbolInfo.tradeTickSize = null; }, 'LIFECYCLE_NATIVE_CONTRACT_UNVERIFIED'],
    ['profit currency conversion', (e) => { e.symbolInfo.currencyProfit = 'EUR'; }, 'LIFECYCLE_HISTORICAL_FX_CONVERSION_UNAVAILABLE'],
    ['nonlinear calc mode', (e) => { e.symbolInfo.tradeCalcMode = 1; }, 'LIFECYCLE_NATIVE_CALC_MODE_UNSUPPORTED'],
  ])('marks %s unavailable instead of coercing or using static valuation', async (_, mutate, reasonCode) => {
    broker.calculateOrderProfit.mockImplementation(async (...args) => {
      const estimate = nativeEstimate(...args); mutate(estimate); return estimate;
    });
    expect(await reconcile(fixture(), broker)).toMatchObject({ available: false, passed: null, needsReview: true, reasonCode });
    expect(recordBlock).not.toHaveBeenCalled();
  });

  test('requires explicit linear-mode evidence before averaging different entry prices', async () => {
    const data = fixture([deal(0, 'IN', 0.1, 1000), deal(1, 'IN', 0.1, 1100), deal(2, 'OUT', 0.2, 1200, 30)]);
    broker.calculateOrderProfit.mockImplementation(async (...args) => {
      const estimate = nativeEstimate(...args); delete estimate.symbolInfo.tradeCalcMode; return estimate;
    });
    expect(await reconcile(data, broker)).toMatchObject({ available: false, passed: null,
      reasonCode: 'LIFECYCLE_LINEAR_COST_BASIS_UNVERIFIED' });
  });

  test('detects native contract changes between valued legs', async () => {
    broker.calculateOrderProfit.mockImplementation(async (...args) => {
      const estimate = nativeEstimate(...args);
      if (broker.calculateOrderProfit.mock.calls.length === 2) {
        estimate.symbolInfo.tradeContractSize = 2;
        estimate.symbolInfo.tradeTickValue = 0.2;
        estimate.symbolInfo.tradeTickValueProfit = 0.2;
        estimate.symbolInfo.tradeTickValueLoss = 0.2;
      }
      return estimate;
    });
    expect(await reconcile(fixture(), broker)).toMatchObject({ available: false, passed: null,
      reasonCode: 'LIFECYCLE_NATIVE_CONTRACT_CHANGED' });
    expect(recordBlock).not.toHaveBeenCalled();
  });

  test('query exceptions disclose no raw broker payload and do not become a mismatch block', async () => {
    broker.calculateOrderProfit.mockRejectedValue(new Error('sensitive broker payload not for persistence'));
    const result = await reconcile(fixture(), broker);
    expect(result).toMatchObject({ available: false, passed: null, reasonCode: 'LIFECYCLE_BROKER_QUERY_FAILED' });
    expect(JSON.stringify(result)).not.toContain('sensitive broker');
    expect(recordBlock).not.toHaveBeenCalled();
  });

  test('a query-only broker adapter is required; absent/disconnected adapter does not use a static fallback', async () => {
    const data = fixture();
    delete broker.getAccountInfo;
    expect(await reconcile(data, broker)).toMatchObject({ available: false, passed: null });
    expect(broker.calculateOrderProfit).not.toHaveBeenCalled();
    broker.getAccountInfo = jest.fn(); broker.isConnected.mockReturnValue(false);
    expect(await reconcile(data, broker)).toMatchObject({ available: false, passed: null });
    expect(broker.getAccountInfo).not.toHaveBeenCalled();
  });

  test('does not broaden broker-risk gating to unrelated strategies', async () => {
    const data = fixture(); data.position.strategy = 'OTHER_STRATEGY';
    expect(await reconcile(data, broker)).toBeNull();
    expect(broker.calculateOrderProfit).not.toHaveBeenCalled();
  });
});
