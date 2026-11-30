jest.mock('../src/config/db', () => ({
  positionsDb: {
    ensureIndex: jest.fn(),
    insert: jest.fn(),
    update: jest.fn(),
    findOne: jest.fn(),
    remove: jest.fn(),
    find: jest.fn(),
    count: jest.fn(),
  },
  tradesDb: {
    insert: jest.fn(),
    update: jest.fn(),
    findOne: jest.fn(),
    find: jest.fn(),
  },
  paperPositionsDb: {
    insert: jest.fn(),
    update: jest.fn(),
    findOne: jest.fn(),
    remove: jest.fn(),
    find: jest.fn(),
    count: jest.fn(),
  },
  tradeLogDb: {
    insert: jest.fn(),
    update: jest.fn(),
    find: jest.fn(),
  },
  riskStateDb: {
    findOne: jest.fn(),
    update: jest.fn(),
  },
  executionAuditDb: {
    insert: jest.fn(),
    find: jest.fn(),
  },
  decisionAuditDb: {
    insert: jest.fn(),
    find: jest.fn(),
    count: jest.fn(),
    remove: jest.fn(),
  },
  riskProfilesDb: {
    find: jest.fn(),
    findOne: jest.fn(),
    insert: jest.fn(),
    update: jest.fn(),
    remove: jest.fn(),
    count: jest.fn(),
  },
  strategiesDb: {
    find: jest.fn(),
    findOne: jest.fn(),
    insert: jest.fn(),
    update: jest.fn(),
    count: jest.fn(),
  },
}));

jest.mock('../src/services/mt5Service', () => ({
  getAccountInfo: jest.fn(),
  getAccountModeName: jest.fn(),
  ensureLiveTradingAllowed: jest.fn(),
  ensurePaperTradingAccount: jest.fn(),
  getPrice: jest.fn(),
  getCandles: jest.fn(),
  isOrderAllowed: jest.fn(),
  getPreflightMessage: jest.fn(),
  preflightOrder: jest.fn(),
  placeOrder: jest.fn(),
  closePosition: jest.fn(),
  preparePositionClose: jest.fn(),
  modifyPosition: jest.fn(),
  partialClosePosition: jest.fn(),
  getPositionDealSummary: jest.fn(),
  getDealsByOrder: jest.fn(),
  getDeals: jest.fn(),
  getPositions: jest.fn(),
  getOrders: jest.fn(),
  cancelOrder: jest.fn(),
  _resolveSymbol: jest.fn((symbol) => symbol),
  isConnected: jest.fn(),
}));

jest.mock('../src/services/parityAuditService', () => ({
  recoverLiveExecutionClaimSubmission: jest.fn(),
}));

jest.mock('../src/services/riskManager', () => ({
  validateTrade: jest.fn(),
  recordLoss: jest.fn(),
  buildExactBrokerRiskReceipt: jest.fn(),
  reconcileClosedTradeRisk: jest.fn(),
  syncAccountState: jest.fn(),
}));

jest.mock('../src/services/strategyDailyStopService', () => ({
  recordTradeOutcome: jest.fn(),
}));

jest.mock('../src/services/websocketService', () => ({
  broadcast: jest.fn(),
}));

jest.mock('../src/services/notificationService', () => ({
  notifyTradeOpened: jest.fn(),
  notifyTradeClosed: jest.fn(),
}));

jest.mock('../src/services/tradeNotificationService', () => ({
  notifyTradeOpened: jest.fn(),
  notifyTradeClosed: jest.fn(),
}));

const {
  positionsDb,
  tradesDb,
  executionAuditDb,
  decisionAuditDb,
  riskProfilesDb,
  strategiesDb,
} = require('../src/config/db');
const mt5Service = require('../src/services/mt5Service');
const riskManager = require('../src/services/riskManager');
const strategyDailyStopService = require('../src/services/strategyDailyStopService');
const websocketService = require('../src/services/websocketService');
const notificationService = require('../src/services/notificationService');
const tradeNotificationService = require('../src/services/tradeNotificationService');
const parityAuditService = require('../src/services/parityAuditService');
const tradeExecutor = require('../src/services/tradeExecutor');
const positionMonitor = require('../src/services/positionMonitor');

describe('MT5 mock integration flows', () => {
  test.each(['SUBMITTING', 'SUBMITTED', 'UNKNOWN'])('entry recovery cannot bypass durable close %s via direct helpers', async (state) => {
    const pending = { status: 'EXECUTION_INTENT_PENDING', closeSubmissionState: state };
    expect(await positionMonitor._recoverExecutionIntents([pending], [])).toMatchObject({ changed: false });
    expect(await positionMonitor._handlePendingExecutionReconciliation(pending, {})).toMatchObject({
      reconciliationPending: true, code: 'CLOSE_SUBMISSION_RECONCILIATION_REQUIRED',
    });
    expect(mt5Service.closePosition).not.toHaveBeenCalled();
    expect(mt5Service.cancelOrder).not.toHaveBeenCalled();
    expect(mt5Service.getOrders).not.toHaveBeenCalled();
  });

  test.each(['OPEN', 'EXECUTION_RECONCILIATION_PENDING'].flatMap((status) =>
    ['SUBMITTING', 'SUBMITTED', 'UNKNOWN'].map((closeSubmissionState) => [status, closeSubmissionState])))
  ('sync %s with durable close %s cannot enter entry-recovery or resend containment', async (status, closeSubmissionState) => {
    const local = { _id: 'close-claimed-fixture', mt5PositionId: '7001', symbol: 'US30', type: 'BUY',
      status, closeSubmissionState, executionIntentToken: 'fixture-token', executionOwnershipVerified: true };
    const owned = jest.spyOn(positionMonitor, '_isExactOwnedExecutionIntentPosition').mockReturnValue(true);
    const quarantined = jest.spyOn(positionMonitor, '_quarantineUnmatchedBrokerPositions').mockResolvedValue(false);
    const recovered = jest.spyOn(positionMonitor, '_recoverOpenPositionClaim').mockRejectedValue(new Error('must not run'));
    const ensured = jest.spyOn(positionMonitor, '_ensureExecutionIntentTrade').mockRejectedValue(new Error('must not run'));
    const entry = jest.spyOn(positionMonitor, '_handlePendingExecutionReconciliation').mockRejectedValue(new Error('must not run'));
    try {
      mt5Service.isConnected.mockReturnValue(true);
      mt5Service.getPositions.mockResolvedValue([{ id: '7001', symbol: 'US30', type: 'BUY', volume: 0.05 }]);
      positionsDb.find.mockResolvedValue([local]);
      expect(positionMonitor._isReconciliationPendingPosition(local)).toBe(true);
      await positionMonitor.syncPositions({ broadcast: false });
      expect(recovered).not.toHaveBeenCalled();
      expect(ensured).not.toHaveBeenCalled();
      expect(entry).not.toHaveBeenCalled();
      expect(mt5Service.closePosition).not.toHaveBeenCalled();
      expect(mt5Service.modifyPosition).not.toHaveBeenCalled();
      expect(positionsDb.update).toHaveBeenCalledWith({ _id: local._id }, { $set: expect.objectContaining({ status: 'RECONCILIATION_PENDING' }) });
    } finally {
      for (const spy of [owned, quarantined, recovered, ensured, entry]) spy.mockRestore();
    }
  });

  beforeEach(() => {
    jest.clearAllMocks();
    positionMonitor.entryFinalityStabilityDelayMs = 0;

    positionsDb.ensureIndex.mockResolvedValue(undefined);
    positionsDb.insert.mockResolvedValue({ _id: 'pos-db-1' });
    positionsDb.update.mockResolvedValue(1);
    positionsDb.findOne.mockResolvedValue(null);
    positionsDb.remove.mockResolvedValue(1);
    positionsDb.find.mockResolvedValue([]);
    positionsDb.count.mockResolvedValue(0);

    tradesDb.insert.mockResolvedValue({ _id: 'trade-db-1' });
    tradesDb.update.mockResolvedValue(1);
    tradesDb.findOne.mockResolvedValue(null);
    tradesDb.find.mockResolvedValue([]);
    executionAuditDb.insert.mockImplementation(async (event) => ({ _id: `audit-${Date.now()}`, ...event }));
    executionAuditDb.find.mockResolvedValue([]);
    decisionAuditDb.insert.mockImplementation(async (event) => ({ _id: `decision-${Date.now()}`, ...event }));
    decisionAuditDb.find.mockResolvedValue([]);
    decisionAuditDb.count.mockResolvedValue(0);
    decisionAuditDb.remove.mockResolvedValue(0);
    riskManager.buildExactBrokerRiskReceipt.mockResolvedValue(null);
    riskManager.reconcileClosedTradeRisk.mockResolvedValue(null);
    strategyDailyStopService.recordTradeOutcome.mockResolvedValue(null);
    mt5Service.getDealsByOrder.mockResolvedValue([]);
    mt5Service.preparePositionClose.mockReset().mockImplementation(async (position) => ({
      version: 'mt5_close_ownership_v1', positionId: position.mt5PositionId,
      accountKey: position.accountKey, volume: position.lotSize,
    }));
    mt5Service.getDeals.mockResolvedValue([]);
    mt5Service.getOrders.mockResolvedValue([]);
    mt5Service.cancelOrder.mockResolvedValue({
      orderId: 'cancelled-order',
      cancelled: true,
      brokerAccepted: true,
      retcode: 10009,
      retcodeName: 'DONE',
    });
    mt5Service._resolveSymbol.mockImplementation((symbol) => symbol);
    parityAuditService.recoverLiveExecutionClaimSubmission.mockResolvedValue({
      claim: { claimState: 'submitted' },
      runtimeReceipt: { executionDisposition: 'submitted' },
    });

    // Seed an active risk profile so tradeExecutor.resolveEffectiveExitPlan() works
    const activeProfile = {
      _id: 'profile-active',
      name: 'Test Profile',
      nameKey: 'test profile',
      maxRiskPerTradePct: 1,
      maxDailyLossPct: 5,
      maxDrawdownPct: 10,
      maxConcurrentPositions: 5,
      maxPositionsPerSymbol: 2,
      allowAggressiveMinLot: false,
      isActive: true,
      tradeManagement: null,
      updatedAt: '2026-04-01T00:00:00.000Z',
    };
    riskProfilesDb.count.mockResolvedValue(1);
    riskProfilesDb.find.mockReturnValue({ sort: () => Promise.resolve([activeProfile]) });
    riskProfilesDb.findOne.mockImplementation(async (query) => {
      if (query && query.isActive === true) return activeProfile;
      return activeProfile;
    });
    riskProfilesDb.update.mockResolvedValue(1);
    riskProfilesDb.remove.mockResolvedValue(1);
    riskProfilesDb.insert.mockImplementation(async (doc) => ({ _id: 'profile-seed', ...doc }));

    strategiesDb.count.mockResolvedValue(0);
    strategiesDb.find.mockResolvedValue([]);
    strategiesDb.findOne.mockResolvedValue(null);
    strategiesDb.insert.mockImplementation(async (doc) => ({ _id: 'strat-1', ...doc }));
    strategiesDb.update.mockResolvedValue(1);

    mt5Service.getAccountInfo.mockResolvedValue({
      login: '87654321',
      server: 'Pepperstone-Live01',
      balance: 10000,
      equity: 10000,
      isReal: true,
      tradeAllowed: true,
      tradeModeName: 'REAL',
    });
    mt5Service.getAccountModeName.mockImplementation((accountInfo = {}) => accountInfo.tradeModeName || 'UNKNOWN');
    mt5Service.ensureLiveTradingAllowed.mockImplementation(() => {});
    mt5Service.getPrice.mockResolvedValue({ ask: 1.1005, bid: 1.1003 });
    mt5Service.getCandles.mockResolvedValue([]);
    mt5Service.isOrderAllowed.mockImplementation((preflight = {}) => preflight.allowed === true);
    mt5Service.getPreflightMessage.mockImplementation((preflight = {}) => preflight.comment || 'MT5 order preflight rejected');
    mt5Service.preflightOrder.mockResolvedValue({
      allowed: true,
      retcode: 10009,
      retcodeName: 'DONE',
      comment: 'Done',
    });
    mt5Service.placeOrder.mockResolvedValue({
      positionId: '7001',
      orderId: '5001',
      dealId: '9001',
      price: 1.1007,
      entryDeal: {
        id: '9001',
        price: 1.10072,
        time: '2026-04-12T01:02:03.000Z',
        comment: 'QM|TrendFollowing|BUY|0.88',
        commission: -1.25,
        swap: 0,
        fee: -0.35,
      },
    });
    mt5Service.closePosition.mockResolvedValue({
      positionId: '7001',
      orderId: '5002',
      dealId: '9002',
      price: 1.1055,
      closeDeal: {
        id: '9002',
        price: 1.1055,
      },
    });
    mt5Service.getPositionDealSummary.mockResolvedValue(null);
    mt5Service.getPositions.mockResolvedValue([]);
    mt5Service.isConnected.mockReturnValue(true);

    riskManager.validateTrade.mockResolvedValue({
      allowed: true,
      reason: 'All risk checks passed',
      lotSize: 0.2,
    });
    riskManager.recordLoss.mockResolvedValue();
    riskManager.syncAccountState.mockResolvedValue({
      peakBalance: 10000,
      todayLoss: 0,
    });

    websocketService.broadcast.mockImplementation(() => {});
    notificationService.notifyTradeOpened.mockResolvedValue();
    notificationService.notifyTradeClosed.mockResolvedValue();
    tradeNotificationService.notifyTradeOpened.mockResolvedValue();
    tradeNotificationService.notifyTradeClosed.mockResolvedValue();
  });

  test('uses the broker fill price and entry deal metadata when opening a trade', async () => {
    const confirmationStartedAt = Date.now();
    const signal = {
      symbol: 'EURUSD',
      signal: 'BUY',
      confidence: 0.88,
      sl: 1.095,
      tp: 1.11,
      reason: 'Trend breakout',
      indicatorsSnapshot: { atr: 0.0021 },
      strategy: 'TrendFollowing',
      scanId: 'scan-live-001',
      scanStartedAt: '2026-04-12T01:01:55.000Z',
      sourceCandleTime: '2026-04-12T01:00:00.000Z',
      latestClosedCandleTime: '2026-04-12T01:00:00.000Z',
      providerAsOf: '2026-04-12T01:01:54.000Z',
      providerFetchedAtUtc: '2026-04-12T01:01:54.500Z',
      parameters: { minConfidence: 0.8 },
      parameterSnapshot: { minConfidence: 0.8, version: 1 },
      researchIdentity: { hash: 'research-v3-hash' },
      researchIdentityInputs: { logicHash: 'logic-hash' },
      executionCodeIdentity: { hash: 'execution-hash' },
      executionCodeIdentityInputs: { runtimeHash: 'runtime-hash' },
      instrumentContractSnapshot: { symbol: 'EURUSD', digits: 5 },
      riskConfigSnapshot: { sourceCandleTimeZone: 'Europe/Athens' },
      executionClaimIdentity: 'claim-live-001',
      executionClaimRecordId: 'claim-record-live-001',
      executionClaimAttemptId: 'claim-attempt-live-001',
      executionClaimState: 'claimed',
      executionIntentToken: 'qmx0123456789abcdef012345',
    };

    const result = await tradeExecutor.executeTrade(signal);

    expect(result.success).toBe(true);
    expect(mt5Service.ensureLiveTradingAllowed).toHaveBeenCalled();
    expect(positionsDb.insert).toHaveBeenCalledWith(expect.objectContaining({
      status: 'EXECUTION_INTENT_PENDING',
      symbol: 'EURUSD',
      entryPrice: null,
      executionIntentToken: expect.stringMatching(/^[A-Za-z0-9_-]{8,31}$/),
      executionLeaseKey: expect.stringMatching(/^acct_[a-f0-9]{20}\|EURUSD$/),
      brokerSymbol: 'EURUSD',
      brokerMagic: 202400,
      executionClaimIdentity: 'claim-live-001',
      executionClaimAttemptId: 'claim-attempt-live-001',
    }));
    expect(positionsDb.ensureIndex).toHaveBeenCalledWith({
      fieldName: 'executionLeaseKey',
      unique: true,
      sparse: true,
    });
    expect(positionsDb.update).toHaveBeenCalledWith(
      { _id: 'pos-db-1' },
      { $set: expect.objectContaining({
      symbol: 'EURUSD',
      entryPrice: 1.10072,
      accountBroker: 'Pepperstone',
      accountLogin: '87654321',
      accountServer: 'Pepperstone-Live01',
      originalLotSize: 0.2,
      exitPlan: expect.any(Object),
      partialsExecutedIndices: [],
      maxFavourablePrice: 1.10072,
      mt5PositionId: '7001',
      mt5EntryDealId: '9001',
      mt5Comment: 'QM|TrendFollowing|BUY|0.88',
      comment: expect.stringContaining('Strategy=TrendFollowing'),
      brokerEntryTime: '2026-04-12T01:02:03.000Z',
      openedAt: expect.any(Date),
      scanId: 'scan-live-001',
      sourceCandleTime: '2026-04-12T01:00:00.000Z',
      parameters: { minConfidence: 0.8 },
      parameterSnapshot: { minConfidence: 0.8, version: 1 },
      researchIdentity: { hash: 'research-v3-hash' },
      executionCodeIdentity: { hash: 'execution-hash' },
      providerFetchedAtUtc: '2026-04-12T01:01:54.500Z',
      executionCodeIdentityInputs: { runtimeHash: 'runtime-hash' },
      instrumentContractSnapshot: { symbol: 'EURUSD', digits: 5 },
      riskConfigSnapshot: { sourceCandleTimeZone: 'Europe/Athens' },
      riskProfileId: 'profile-active',
      riskProfileRevision: '2026-04-01T00:00:00.000Z',
      riskProfileSnapshot: expect.objectContaining({ _id: 'profile-active', name: 'Test Profile' }),
      status: 'EXECUTION_RECONCILIATION_PENDING',
      executionClaimIdentity: 'claim-live-001',
      executionClaimAttemptId: 'claim-attempt-live-001',
      executionIntentToken: 'qmx0123456789abcdef012345',
    }) }
    );
    expect(tradesDb.insert).toHaveBeenCalledWith(expect.objectContaining({
      entryPrice: 1.10072,
      accountBroker: 'Pepperstone',
      accountLogin: '87654321',
      accountServer: 'Pepperstone-Live01',
      commission: -1.25,
      fee: -0.35,
      swap: 0,
      mt5PositionId: '7001',
      mt5EntryDealId: '9001',
      mt5Comment: 'QM|TrendFollowing|BUY|0.88',
      brokerEntryTime: '2026-04-12T01:02:03.000Z',
      comment: expect.stringContaining('Reason=Trend breakout'),
      scanId: 'scan-live-001',
      sourceCandleTime: '2026-04-12T01:00:00.000Z',
      parameters: { minConfidence: 0.8 },
      parameterSnapshot: { minConfidence: 0.8, version: 1 },
      researchIdentity: { hash: 'research-v3-hash' },
      executionCodeIdentity: { hash: 'execution-hash' },
      providerFetchedAtUtc: '2026-04-12T01:01:54.500Z',
      executionCodeIdentityInputs: { runtimeHash: 'runtime-hash' },
      instrumentContractSnapshot: { symbol: 'EURUSD', digits: 5 },
      riskConfigSnapshot: { sourceCandleTimeZone: 'Europe/Athens' },
      riskProfileId: 'profile-active',
      riskProfileRevision: '2026-04-01T00:00:00.000Z',
      riskProfileSnapshot: expect.objectContaining({ _id: 'profile-active', name: 'Test Profile' }),
      status: 'OPEN',
      executionClaimIdentity: 'claim-live-001',
      executionClaimAttemptId: 'claim-attempt-live-001',
      executionIntentToken: 'qmx0123456789abcdef012345',
    }));
    expect(positionsDb.update).toHaveBeenCalledWith(
      { _id: 'pos-db-1' },
      { $set: expect.objectContaining({ status: 'OPEN', reconciliationStatus: 'CONFIRMED' }) }
    );
    expect(mt5Service.placeOrder).toHaveBeenCalledWith(
      'EURUSD',
      'BUY',
      0.2,
      1.095,
      1.11,
      'qmx0123456789abcdef012345',
      expect.objectContaining({ preflight: expect.objectContaining({ allowed: true }) })
    );
    const persistedPosition = positionsDb.update.mock.calls
      .map((call) => call[1]?.$set)
      .find((patch) => patch?.entryPrice === 1.10072);
    expect(persistedPosition.openedAt.getTime()).toBeGreaterThanOrEqual(confirmationStartedAt);
    expect(persistedPosition.openedAt.toISOString()).not.toBe('2026-04-12T01:02:03.000Z');
    expect(decisionAuditDb.insert).toHaveBeenCalledWith(expect.objectContaining({
      stage: 'ORDER_OPENED',
      positionDbId: 'pos-db-1',
      tradeLogId: 'trade-db-1',
      details: expect.objectContaining({
        scanId: 'scan-live-001',
        sourceCandleTime: '2026-04-12T01:00:00.000Z',
        researchIdentity: { hash: 'research-v3-hash' },
        executionCodeIdentity: { hash: 'execution-hash' },
        providerFetchedAtUtc: '2026-04-12T01:01:54.500Z',
        executionCodeIdentityInputs: { runtimeHash: 'runtime-hash' },
        instrumentContractSnapshot: { symbol: 'EURUSD', digits: 5 },
        riskConfigSnapshot: { sourceCandleTimeZone: 'Europe/Athens' },
        riskProfileId: 'profile-active',
        positionDbId: 'pos-db-1',
        tradeLogId: 'trade-db-1',
        mt5PositionId: '7001',
        mt5EntryDealId: '9001',
        orderId: '5001',
      }),
    }));
    expect(tradeNotificationService.notifyTradeOpened).toHaveBeenCalledWith(expect.objectContaining({
      scope: 'live',
    }));
    expect(tradeNotificationService.notifyTradeOpened.mock.calls[0][1]).toBeUndefined();
    expect(mt5Service.placeOrder).toHaveBeenCalledTimes(1);
  });

  test('fails closed and keeps the inserted position pending when trade-log persistence fails', async () => {
    tradesDb.insert.mockRejectedValueOnce(new Error('trade log disk unavailable'));

    const result = await tradeExecutor.executeTrade({
      symbol: 'EURUSD',
      signal: 'BUY',
      confidence: 0.88,
      sl: 1.095,
      tp: 1.11,
      reason: 'Trend breakout',
      indicatorsSnapshot: { atr: 0.0021 },
      strategy: 'TrendFollowing',
      scanId: 'scan-persistence-1',
      executionCodeIdentity: { hash: 'execution-hash' },
    });

    expect(result).toEqual(expect.objectContaining({
      success: false,
      reconciliationPending: true,
      code: 'LOCAL_TRADE_PERSISTENCE_FAILED',
      emergencyClose: expect.objectContaining({ attempted: true, succeeded: true }),
    }));
    expect(positionsDb.update).toHaveBeenCalledWith(
      { _id: 'pos-db-1' },
      { $set: expect.objectContaining({
        status: 'EXECUTION_RECONCILIATION_PENDING',
        reconciliationCode: 'LOCAL_TRADE_PERSISTENCE_FAILED',
        localPersistenceError: 'trade log disk unavailable',
      }) }
    );
    expect(mt5Service.closePosition).toHaveBeenCalledWith('7001');
    expect(decisionAuditDb.insert).toHaveBeenCalledWith(expect.objectContaining({
      stage: 'ORDER_FAILED',
      reasonCode: 'LOCAL_TRADE_PERSISTENCE_FAILED',
      details: expect.objectContaining({
        scanId: 'scan-persistence-1',
        executionCodeIdentity: { hash: 'execution-hash' },
        positionDbId: 'pos-db-1',
        mt5PositionId: '7001',
        mt5EntryDealId: '9001',
      }),
    }));
    expect(decisionAuditDb.insert).not.toHaveBeenCalledWith(expect.objectContaining({
      stage: 'ORDER_OPENED',
    }));
  });

  test('returns submitted after durable OPEN even when a post-open notification fails', async () => {
    tradeNotificationService.notifyTradeOpened.mockRejectedValueOnce(new Error('notification offline'));

    const result = await tradeExecutor.executeTrade({
      symbol: 'EURUSD',
      signal: 'BUY',
      confidence: 0.88,
      sl: 1.095,
      tp: 1.11,
      reason: 'Trend breakout',
      indicatorsSnapshot: { atr: 0.0021 },
      strategy: 'TrendFollowing',
      executionIntentToken: 'qmx-post-open-side-effect',
    });

    expect(result).toEqual(expect.objectContaining({
      success: true,
      executionOutcome: 'SUBMITTED',
      outcomeCertainty: 'BROKER_ACCEPTED',
      postOpenSideEffectErrors: [expect.objectContaining({
        stage: 'TRADE_NOTIFICATION',
        message: 'notification offline',
      })],
    }));
    expect(positionsDb.update).toHaveBeenCalledWith(
      { _id: 'pos-db-1' },
      { $set: expect.objectContaining({ status: 'OPEN' }) }
    );
    expect(mt5Service.closePosition).not.toHaveBeenCalled();
  });

  test('does not call order_send when the durable execution intent cannot be inserted', async () => {
    positionsDb.insert.mockRejectedValueOnce(new Error('intent datastore offline'));

    const result = await tradeExecutor.executeTrade({
      symbol: 'EURUSD',
      signal: 'BUY',
      confidence: 0.88,
      sl: 1.095,
      tp: 1.11,
      reason: 'Trend breakout',
      indicatorsSnapshot: { atr: 0.0021 },
      strategy: 'TrendFollowing',
      executionIntentToken: 'qmx-intent-insert-fails',
    });

    expect(result).toEqual(expect.objectContaining({
      success: false,
      code: 'EXECUTION_INTENT_PERSISTENCE_FAILED',
      outcomeCertainty: 'DEFINITE_NOT_SUBMITTED',
      orderSendAttempted: false,
      executionIntentToken: 'qmx-intent-insert-fails',
    }));
    expect(mt5Service.placeOrder).not.toHaveBeenCalled();
    expect(mt5Service.closePosition).not.toHaveBeenCalled();
  });

  test('emergency closes and audits when even position persistence cannot be recovered', async () => {
    positionsDb.update.mockRejectedValue(new Error('positions DB unavailable'));

    const result = await tradeExecutor.executeTrade({
      symbol: 'EURUSD',
      signal: 'BUY',
      confidence: 0.88,
      sl: 1.095,
      tp: 1.11,
      reason: 'Trend breakout',
      indicatorsSnapshot: { atr: 0.0021 },
      strategy: 'TrendFollowing',
      scanId: 'scan-persistence-2',
    });

    expect(result).toEqual(expect.objectContaining({
      success: false,
      reconciliationPending: true,
      code: 'LOCAL_POSITION_PERSISTENCE_FAILED',
      pendingTracking: expect.objectContaining({
        positionDbId: 'pos-db-1',
        persistenceError: 'positions DB unavailable',
      }),
      emergencyClose: expect.objectContaining({ attempted: true, succeeded: true }),
    }));
    expect(positionsDb.insert).toHaveBeenCalledTimes(1);
    expect(mt5Service.closePosition).toHaveBeenCalledWith('7001');
    expect(decisionAuditDb.insert).toHaveBeenCalledWith(expect.objectContaining({
      stage: 'ORDER_FAILED',
      reasonCode: 'LOCAL_POSITION_PERSISTENCE_FAILED',
      details: expect.objectContaining({
        scanId: 'scan-persistence-2',
        positionDbId: 'pos-db-1',
        mt5PositionId: '7001',
        mt5EntryDealId: '9001',
      }),
    }));
  });

  test('stores setup and symbol playbook metadata on live position and trade open records', async () => {
    const signal = {
      symbol: 'XAUUSD',
      signal: 'BUY',
      setupType: 'event_breakout',
      playbook: {
        role: 'growth_engine',
        category: 'metals',
        allowedSetups: ['event_breakout', 'trend_pullback'],
        preferredEntryStyle: 'pullback_after_breakout',
        riskWeight: 1,
        beStyle: 'medium_loose',
        liveBias: 'allowed_observe',
      },
      confidence: 0.91,
      sl: 2280.5,
      tp: 2298.5,
      reason: 'Breakout confirmed',
      indicatorsSnapshot: { atr: 3.2 },
      strategy: 'Breakout',
    };

    mt5Service.getPrice.mockResolvedValue({ ask: 2289.9, bid: 2289.6 });
    mt5Service.placeOrder.mockResolvedValue({
      positionId: '7101',
      orderId: '5101',
      dealId: '9101',
      entryDeal: {
        id: '9101',
        price: 2289.95,
        time: '2026-04-12T01:02:03.000Z',
        comment: 'QM|Breakout|BUY|0.91',
      },
    });

    const result = await tradeExecutor.executeTrade(signal);

    const expectedMetadata = {
      setupType: 'event_breakout',
      playbookRole: 'growth_engine',
      preferredEntryStyle: 'pullback_after_breakout',
      beStyle: 'medium_loose',
      riskWeight: 1,
      liveBias: 'allowed_observe',
      symbolPlaybookSnapshot: signal.playbook,
    };

    expect(result.success).toBe(true);
    expect(mt5Service.placeOrder).toHaveBeenCalledWith(
      'XAUUSD',
      'BUY',
      0.2,
      2280.5,
      2298.5,
      expect.any(String),
      expect.objectContaining({ preflight: expect.objectContaining({ allowed: true }) })
    );
    expect(positionsDb.update).toHaveBeenCalledWith(
      { _id: 'pos-db-1' },
      { $set: expect.objectContaining(expectedMetadata) }
    );
    expect(tradesDb.insert).toHaveBeenCalledWith(expect.objectContaining(expectedMetadata));
  });

  test('opens a live trade without playbook metadata and stores null-compatible fields', async () => {
    const signal = {
      symbol: 'EURUSD',
      signal: 'BUY',
      confidence: 0.88,
      sl: 1.095,
      tp: 1.11,
      reason: 'Trend breakout',
      indicatorsSnapshot: { atr: 0.0021 },
      strategy: 'TrendFollowing',
    };

    const result = await tradeExecutor.executeTrade(signal);

    const expectedMetadata = {
      setupType: null,
      playbookRole: null,
      preferredEntryStyle: null,
      beStyle: null,
      riskWeight: null,
      liveBias: null,
      symbolPlaybookSnapshot: null,
    };

    expect(result.success).toBe(true);
    expect(positionsDb.update).toHaveBeenCalledWith(
      { _id: 'pos-db-1' },
      { $set: expect.objectContaining(expectedMetadata) }
    );
    expect(tradesDb.insert).toHaveBeenCalledWith(expect.objectContaining(expectedMetadata));
  });

  test('persists structure and higher-timeframe snapshots when the signal carries them', async () => {
    const signal = {
      symbol: 'XAUUSD',
      signal: 'BUY',
      confidence: 0.91,
      sl: 2280.5,
      tp: 2298.5,
      reason: 'Multi-timeframe continuation',
      indicatorsSnapshot: {
        atr: 3.2,
        structureLevel: 2284.75,
        higherTfTrend: {
          trend: 'BULLISH',
          ema200: 2271.4,
          price: 2289.8,
          timeframe: '4h',
        },
      },
      strategy: 'MultiTimeframe',
    };

    mt5Service.getPrice.mockResolvedValue({ ask: 2289.9, bid: 2289.6 });
    mt5Service.placeOrder.mockResolvedValue({
      positionId: '7102',
      orderId: '5102',
      dealId: '9102',
      entryDeal: {
        id: '9102',
        price: 2289.95,
        time: '2026-04-12T01:02:03.000Z',
        comment: 'QM|MultiTimeframe|BUY|0.91',
      },
    });

    await tradeExecutor.executeTrade(signal);

    expect(positionsDb.update).toHaveBeenCalledWith(
      { _id: 'pos-db-1' },
      { $set: expect.objectContaining({
        symbol: 'XAUUSD',
        structureAnchor: 2284.75,
        higherTfTrend: expect.objectContaining({
          trend: 'BULLISH',
          ema200: 2271.4,
          price: 2289.8,
          timeframe: '4h',
        }),
      }) }
    );
  });

  test('reconciles close data from broker deals instead of current quote guesses', async () => {
    const { ACCOUNT_KEY, completeBrokerSummary } = require('./helpers/brokerSettlementFixtures');
    positionsDb.findOne.mockResolvedValue({
      accountKey: ACCOUNT_KEY,
      _id: 'pos-db-1',
      symbol: 'EURUSD',
      type: 'BUY',
      entryPrice: 1.10072,
      status: 'OPEN',
      lotSize: 0.2,
      mt5PositionId: '7001',
      strategy: 'TrendFollowing',
      openedAt: '2026-04-12T01:02:03.000Z',
    });
    mt5Service.getPositionDealSummary.mockResolvedValue(completeBrokerSummary({
      positionId: '7001', symbol: 'EURUSD', side: 'BUY', volume: 0.2,
      entryTime: '2026-04-12T01:02:03.000Z', exitId: '9002',
      entryPrice: 1.10072,
      exitPrice: 1.1055,
      exitTime: '2026-04-12T04:05:06.000Z',
      exitReason: 'TP',
      commission: -1.6,
      swap: -0.1,
      fee: -0.2,
      realizedProfit: 223.1,
      exitDeals: [{ id: '9002' }],
      lastExitDeal: { id: '9002' },
    }));

    const result = await tradeExecutor.closePosition('pos-db-1', 'MANUAL');

    expect(result.success).toBe(true);
    expect(mt5Service.getPositionDealSummary).toHaveBeenCalledWith(
      '7001',
      expect.any(Date),
      expect.any(Date)
    );
    expect(tradesDb.update).toHaveBeenCalledWith(
      { positionDbId: 'pos-db-1', accountKey: ACCOUNT_KEY, mt5PositionId: '7001', status: { $ne: 'CLOSED' } },
      {
        $set: expect.objectContaining({
          exitPrice: 1.1055,
          exitReason: 'TP_HIT',
          profitLoss: 223.1,
          commission: -1.6,
          swap: -0.1,
          fee: -0.2,
          mt5CloseDealId: '9002',
        }),
      }
    );
    expect(riskManager.recordLoss).not.toHaveBeenCalled();
  });

  test('keeps an executor close pending without final P/L, ledger loss, or daily-stop outcome', async () => {
    const closeCompletedAt = new Date('2026-08-03T12:45:01.000Z');
    jest.useFakeTimers().setSystemTime(closeCompletedAt);
    positionsDb.findOne.mockResolvedValue({
      _id: 'pos-db-close-pending',
      status: 'OPEN',
      accountKey: require('./helpers/brokerSettlementFixtures').ACCOUNT_KEY,
      symbol: 'US30',
      type: 'SELL',
      entryPrice: 53095,
      lotSize: 0.1,
      mt5PositionId: '7003',
      strategy: 'US30_PROBABILITY_RANGE_SCALPER_V1',
      setupTimeframe: '5m',
      openedAt: '2026-08-03T15:40:56.000Z',
    });
    mt5Service.getPositionDealSummary.mockResolvedValue({
      entryDeals: [],
      exitDeals: [],
      exitPrice: null,
      exitTime: null,
    });

    let result;
    try {
      result = await tradeExecutor.closePosition('pos-db-close-pending', 'MANUAL');
    } finally {
      jest.useRealTimers();
    }

    expect(result).toEqual(expect.objectContaining({
      success: false,
      reconciliationPending: true,
      code: 'BROKER_EXIT_DEAL_UNAVAILABLE',
    }));
    expect(tradesDb.update).toHaveBeenCalledWith(
      { positionDbId: 'pos-db-close-pending', status: { $ne: 'CLOSED' } },
      { $set: expect.objectContaining({
        status: 'RECONCILIATION_PENDING',
        canonicalCloseObservedAt: closeCompletedAt,
      }) }
    );
    const pendingTradePatch = tradesDb.update.mock.calls.at(-1)[1].$set;
    expect(pendingTradePatch).not.toHaveProperty('profitLoss');
    expect(pendingTradePatch).not.toHaveProperty('closedAt');
    expect(riskManager.recordLoss).not.toHaveBeenCalled();
    expect(strategyDailyStopService.recordTradeOutcome).not.toHaveBeenCalled();
    expect(positionsDb.remove).not.toHaveBeenCalled();
  });

  test('manual ownership failure never submits or settles', async () => {
    positionsDb.findOne.mockResolvedValue({ _id: 'guarded', status: 'OPEN', mt5PositionId: '7001' });
    mt5Service.preparePositionClose.mockRejectedValue(Object.assign(new Error('CLOSE_OWNERSHIP_ACCOUNT_MISMATCH'), {
      code: 'CLOSE_OWNERSHIP_ACCOUNT_MISMATCH', orderSendAttempted: false,
    }));
    const result = await tradeExecutor.closePosition('guarded');
    expect(result).toMatchObject({ success: false, orderSendAttempted: false });
    expect(mt5Service.closePosition).not.toHaveBeenCalled();
    expect(mt5Service.getPositionDealSummary).not.toHaveBeenCalled();
    expect(positionsDb.update).not.toHaveBeenCalled();
    expect(riskManager.recordLoss).not.toHaveBeenCalled();
  });

  test('manual close refuses to send unless the durable claim was acquired', async () => {
    positionsDb.findOne.mockResolvedValue({ _id: 'claim-lost', status: 'OPEN', mt5PositionId: '7001' });
    positionsDb.update.mockResolvedValue(0);
    expect(await tradeExecutor.closePosition('claim-lost')).toMatchObject({
      success: false, code: 'CLOSE_SUBMISSION_CLAIM_UNAVAILABLE', orderSendAttempted: false,
    });
    expect(mt5Service.closePosition).not.toHaveBeenCalled();
  });

  test('concurrent manual requests coalesce; unknown submission survives later calls without resending', async () => {
    const { brokerPosition } = require('./helpers/brokerSettlementFixtures');
    const stored = brokerPosition({ _id: 'unknown-submission', status: 'OPEN' });
    positionsDb.findOne.mockImplementation(async () => ({ ...stored }));
    positionsDb.update.mockImplementation(async (_query, patch) => { Object.assign(stored, patch.$set); return 1; });
    mt5Service.closePosition.mockRejectedValue(new Error('synthetic transport timeout'));
    mt5Service.getPositionDealSummary.mockResolvedValue({ entryDeals: [], exitDeals: [] });
    const results = await Promise.all([tradeExecutor.closePosition(stored._id), tradeExecutor.closePosition(stored._id)]);
    expect(results.every((result) => result.reconciliationPending)).toBe(true);
    expect(stored.closeSubmissionState).toBe('UNKNOWN');
    expect(mt5Service.closePosition).toHaveBeenCalledTimes(1);
    expect(mt5Service.closePosition).toHaveBeenCalledWith(stored.mt5PositionId, { expectedOwnership: expect.any(Object) });
    await tradeExecutor.closePosition(stored._id);
    expect(mt5Service.closePosition).toHaveBeenCalledTimes(1);
    expect(riskManager.recordLoss).not.toHaveBeenCalled();
    expect(strategyDailyStopService.recordTradeOutcome).not.toHaveBeenCalled();
  });

  test.each(['SUBMITTING', 'SUBMITTED', 'UNKNOWN'])('restart with %s close claim is reconciliation-only', async (closeSubmissionState) => {
    positionsDb.findOne.mockResolvedValue({ _id: 'restart-claim', status: 'OPEN', mt5PositionId: '7001', closeSubmissionState });
    mt5Service.getPositionDealSummary.mockResolvedValue({ entryDeals: [], exitDeals: [] });
    expect(await tradeExecutor.closePosition('restart-claim')).toMatchObject({ reconciliationPending: true });
    expect(mt5Service.preparePositionClose).not.toHaveBeenCalled();
    expect(mt5Service.closePosition).not.toHaveBeenCalled();
  });

  test('definite broker rejection restores management after ownership proof without resending', async () => {
    const { brokerPosition } = require('./helpers/brokerSettlementFixtures');
    const stored = brokerPosition({ _id: 'market-closed', status: 'OPEN' });
    positionsDb.findOne.mockImplementation(async () => ({ ...stored }));
    positionsDb.update.mockImplementation(async (_query, patch) => {
      Object.assign(stored, patch.$set);
      for (const key of Object.keys(patch.$unset || {})) delete stored[key];
      return 1;
    });
    mt5Service.closePosition.mockRejectedValue(Object.assign(new Error('Market closed'), {
      code: 10018, outcomeCertainty: 'DEFINITE_REJECTED', orderSendAttempted: true,
    }));
    const proof = { version: 'mt5_close_ownership_v1', positionId: stored.mt5PositionId, accountKey: stored.accountKey };
    mt5Service.preparePositionClose.mockResolvedValueOnce(proof).mockResolvedValueOnce({ ...proof, accountKey: 'different' });
    expect(await tradeExecutor.closePosition(stored._id)).toMatchObject({
      code: 'BROKER_CLOSE_REJECTED', retcode: 10018, reconciliationPending: true,
    });
    expect(stored).toMatchObject({ status: 'RECONCILIATION_PENDING', closeSubmissionState: 'REJECTED' });
    expect(await tradeExecutor.closePosition(stored._id)).toMatchObject({ code: 'CLOSE_REJECTED_POSITION_RESTORED' });
    expect(stored).toMatchObject({ status: 'OPEN', closeSubmissionState: 'NOT_SUBMITTED' });
    expect(stored.pendingExitAction).toBeUndefined();
    expect(mt5Service.closePosition).toHaveBeenCalledTimes(1);
  });

  test('a definite bridge ownership rejection leaves an explicit non-submission marker', async () => {
    positionsDb.findOne.mockResolvedValue({ _id: 'bridge-guard', status: 'OPEN', mt5PositionId: '7001' });
    mt5Service.closePosition.mockRejectedValue(Object.assign(new Error('CLOSE_OWNERSHIP_POSITION_MISMATCH'), {
      code: 'CLOSE_OWNERSHIP_POSITION_MISMATCH', orderSendAttempted: false,
    }));
    expect(await tradeExecutor.closePosition('bridge-guard')).toMatchObject({ success: false, orderSendAttempted: false });
    expect(positionsDb.update.mock.calls.at(-1)[1].$set).toEqual({ status: 'OPEN', closeSubmissionState: 'NOT_SUBMITTED' });
    expect(mt5Service.getPositionDealSummary).not.toHaveBeenCalled();
  });

  test('manual close is idempotent after an exact broker exit was already settled', async () => {
    positionsDb.findOne.mockResolvedValue({
      _id: 'pos-db-already-closed',
      accountKey: 'acct_test_settlement',
      symbol: 'US30',
      type: 'SELL',
      mt5PositionId: '7008',
      strategy: 'US30_PROBABILITY_RANGE_SCALPER_V1',
    });
    tradesDb.findOne.mockResolvedValue({
      _id: 'trade-db-already-closed',
      positionDbId: 'pos-db-already-closed',
      accountKey: 'acct_test_settlement',
      mt5PositionId: '7008',
      status: 'CLOSED',
      mt5CloseDealId: '9008',
      profitLoss: -20,
    });

    const result = await tradeExecutor.closePosition('pos-db-already-closed', 'MANUAL');

    expect(result).toEqual(expect.objectContaining({
      success: true,
      idempotent: true,
    }));
    expect(mt5Service.closePosition).not.toHaveBeenCalled();
    expect(mt5Service.getPositionDealSummary).not.toHaveBeenCalled();
    expect(riskManager.recordLoss).not.toHaveBeenCalled();
    expect(strategyDailyStopService.recordTradeOutcome).not.toHaveBeenCalled();
    expect(positionsDb.remove).toHaveBeenCalledWith({ _id: 'pos-db-already-closed',
      accountKey: 'acct_test_settlement', mt5PositionId: '7008' });
  });

  test.each(['executor', 'monitor'])('%s refuses incomplete/mismatched receipts without final P/L or another close request', async (route) => {
    const { brokerSummary, brokerPosition } = require('./helpers/brokerSettlementFixtures');
    const mutations = [
      (s) => { delete s.deals[1].fee; },
      (s) => { s.deals[1].volume = 0.05; },
      (s) => { s.queryReceipt.accountKey = 'acct_other'; },
      (s) => { s.deals[1].positionId = '9999'; },
      (s) => { s.deals.push({ ...s.deals[1], profit: 100 }); },
    ];
    for (const mutate of mutations) {
      const summary = brokerSummary(); mutate(summary);
      const position = brokerPosition({ _id: 'strict-pending', status: 'RECONCILIATION_PENDING', strategy: 'FIXTURE' });
      positionsDb.findOne.mockResolvedValue(position);
      mt5Service.getPositionDealSummary.mockResolvedValue(summary);
      const result = route === 'executor' ? await tradeExecutor.closePosition(position._id)
        : await positionMonitor._handleExternalClose(position);
      expect(result.reconciliationPending).toBe(true);
      expect(tradesDb.update.mock.calls.at(-1)[1].$set).not.toHaveProperty('profitLoss');
      expect(mt5Service.closePosition).not.toHaveBeenCalled();
      expect(riskManager.recordLoss).not.toHaveBeenCalled();
      expect(strategyDailyStopService.recordTradeOutcome).not.toHaveBeenCalled();
      expect(positionsDb.remove).not.toHaveBeenCalled();
    }
  });

  test('restart with an already-closed ledger never downgrades it when history is unavailable', async () => {
    const { brokerPosition } = require('./helpers/brokerSettlementFixtures');
    const position = brokerPosition({ _id: 'crash-after-ledger' });
    tradesDb.findOne.mockResolvedValue({ ...position, _id: 'settled-trade', positionDbId: position._id,
      status: 'CLOSED', mt5CloseDealId: '9002', brokerEvidenceVerified: true });
    mt5Service.getPositionDealSummary.mockRejectedValue(new Error('history unavailable'));
    const result = await positionMonitor._handleExternalClose(position);
    expect(result).toMatchObject({ closed: true, idempotent: true, brokerEvidenceVerified: true });
    expect(mt5Service.getPositionDealSummary).not.toHaveBeenCalled();
    expect(tradesDb.update).not.toHaveBeenCalled();
    expect(riskManager.recordLoss).not.toHaveBeenCalled();
  });

  describe('owned Live CLOSED commit guards', () => {
    test('one failed close reconciliation does not abort remaining monitor work or re-enable its management', async () => {
      const rows = ['close-a', 'close-b'].map((_id, i) => ({ _id, status: 'OPEN',
        mt5PositionId: String(100 + i), executionOwnershipVerified: true }));
      positionsDb.find.mockResolvedValue(rows); mt5Service.isConnected.mockReturnValue(true);
      mt5Service.getPositions.mockResolvedValue([]);
      const recovery = jest.spyOn(positionMonitor, '_recoverExecutionIntents').mockResolvedValue({ changed: false });
      const quarantine = jest.spyOn(positionMonitor, '_quarantineUnmatchedBrokerPositions').mockResolvedValue(false);
      const handler = jest.spyOn(positionMonitor, '_handleExternalClose').mockRejectedValueOnce(Error('fixture settlement failure'))
        .mockResolvedValueOnce({ closed: true });
      try {
        await positionMonitor.syncPositions({ broadcast: false });
        expect(handler).toHaveBeenCalledTimes(2);
        expect(positionMonitor._isReconciliationPendingPosition(rows[0])).toBe(true);
        expect(positionMonitor._isReconciliationPendingPosition(rows[1])).toBe(false);
        expect(positionMonitor.getStatus().riskAccountingDelivery.pending).toBe(true);
      } finally {
        recovery.mockRestore(); quarantine.mockRestore(); handler.mockRestore();
        positionMonitor.settlementPendingPositionIds = new Set();
      }
    });

    test.each(['manual', 'external'])('%s real accounting retries a lost receiver acknowledgement exactly once', async (path) => {
      const s = await require('./helpers/riskAccountingIntegrationFixture').accountingIntegrationFixture('live');
      const accounting = require('../src/services/riskAccountingService');
      positionsDb.findOne.mockResolvedValue(s.position);
      tradesDb.findOne.mockImplementation((q) => s.sourceStore.findOne(q));
      mt5Service.getPositionDealSummary.mockResolvedValue(s.summary);
      accounting.commitClosed.mockImplementationOnce((args) => s.service.commitClosed(args));
      accounting.drain.mockImplementationOnce(() => s.service.drain());
      accounting.replayClosed.mockImplementationOnce((args) => s.service.replayClosed(args));
      const ingest = s.service.journal.ingest.bind(s.service.journal);
      jest.spyOn(s.service.journal, 'ingest').mockImplementationOnce(async (...args) => {
        await ingest(...args); throw Error('fixture lost receiver ack');
      });
      const close = () => path === 'manual' ? tradeExecutor.closePosition(s.position._id) : positionMonitor._handleExternalClose(s.position);
      if (path === 'manual') expect(await close()).toMatchObject({ success: false });
      else await expect(close()).rejects.toThrow('fixture lost receiver ack');
      expect(positionsDb.remove).not.toHaveBeenCalled();
      expect(await s.sourceStore.findOne({})).toMatchObject({ status: 'CLOSED', riskAccountingOutbox: { items: [{ state: 'PENDING' }] } });
      expect(await close()).toMatchObject({ idempotent: true });
      expect((await s.sourceStore.findOne({})).riskAccountingOutbox.items[0].state).toBe('DELIVERED');
      expect((await s.journalStore.findOne({})).revision).toBe(1);
      expect(positionsDb.remove).toHaveBeenCalledTimes(1);
      expect(mt5Service.closePosition).not.toHaveBeenCalled();
      expect(mt5Service.getPositionDealSummary).toHaveBeenCalledTimes(1);
      expect(riskManager.recordLoss).not.toHaveBeenCalled();
      expect(strategyDailyStopService.recordTradeOutcome).not.toHaveBeenCalled();
    });

    test('disconnected replay failure is visible without suppressing the position inventory', async () => {
      const accounting = require('../src/services/riskAccountingService');
      mt5Service.isConnected.mockReturnValue(false);
      positionsDb.find.mockResolvedValue([{ _id: 'existing-position' }]);
      accounting.drain.mockRejectedValueOnce(Error('fixture replay unavailable'));
      expect(await positionMonitor.syncPositions()).toEqual([{ _id: 'existing-position' }]);
      expect(accounting.drain).toHaveBeenCalledTimes(1);
      expect(positionMonitor.getStatus()).toMatchObject({ riskAccountingDelivery: { pending: true } });
      expect(mt5Service.getPositions).not.toHaveBeenCalled();
      await positionMonitor.syncPositions();
      expect(positionMonitor.getStatus()).toMatchObject({ riskAccountingDelivery: { pending: false } });
    });

    const fixture = () => require('./helpers/brokerSettlementFixtures').brokerPosition({
      _id: 'owned-ledger-close', status: 'RECONCILIATION_PENDING', strategy: 'Fixture', setupTimeframe: '5m',
      openedAt: '2026-09-01T10:00:00Z', plannedRiskAmount: 10,
    });
    async function closeThrough(path, position) {
      positionsDb.findOne.mockResolvedValue(position);
      mt5Service.getPositionDealSummary.mockResolvedValue(require('./helpers/brokerSettlementFixtures').brokerSummary());
      return path === 'manual' ? tradeExecutor.closePosition(position._id) : positionMonitor._handleExternalClose(position);
    }

    test.each(['manual', 'external'].flatMap((path) => [0, 2, undefined].map((count) => [path, count])))(
      '%s unconfirmed ledger write count %p cannot deliver risk or remove the position', async (path, count) => {
        tradesDb.update.mockResolvedValue(count);
        const result = await closeThrough(path, fixture());
        expect(result).toMatchObject({ reconciliationPending: true, code: 'BROKER_LEDGER_WRITE_UNCONFIRMED' });
        expect(riskManager.recordLoss).not.toHaveBeenCalled();
        expect(strategyDailyStopService.recordTradeOutcome).not.toHaveBeenCalled();
        expect(positionsDb.remove).not.toHaveBeenCalled();
        expect(positionsDb.update.mock.calls.some(([, modifier]) => modifier.$set?.status === 'CLOSED')).toBe(false);
      }
    );

    test.each(['manual', 'external'].flatMap((path) => [
      { accountKey: 'different-account' }, { mt5PositionId: '9999' }, { accountKey: null },
    ].map((change) => [path, change])))(
      '%s refuses already-CLOSED shortcut with unverified identity %j', async (path, change) => {
        const position = fixture();
        tradesDb.findOne.mockResolvedValue({ ...position, _id: 'ledger', positionDbId: position._id, status: 'CLOSED', ...change });
        const result = await closeThrough(path, position);
        expect(result).toMatchObject({ reconciliationPending: true, code: 'BROKER_LEDGER_IDENTITY_MISMATCH' });
        expect(positionsDb.remove).not.toHaveBeenCalled(); expect(tradesDb.update).not.toHaveBeenCalled();
        expect(mt5Service.closePosition).not.toHaveBeenCalled(); expect(mt5Service.getPositionDealSummary).not.toHaveBeenCalled();
      }
    );

    test.each(['manual', 'external'])('%s real in-memory CAS rejects identity changing during receipt processing', async (path) => {
      const store = require('nedb-promises').create({ inMemoryOnly: true });
      const position = fixture();
      await store.insert({ _id: 'ledger', positionDbId: position._id, accountKey: position.accountKey,
        mt5PositionId: position.mt5PositionId, status: 'OPEN', profitLoss: 123 });
      tradesDb.findOne.mockImplementation((query) => store.findOne(query));
      tradesDb.update.mockImplementation((...args) => store.update(...args));
      riskManager.reconcileClosedTradeRisk.mockImplementationOnce(async () => {
        await store.update({ _id: 'ledger' }, { $set: { accountKey: 'different-account' } });
        return null;
      });
      expect(await closeThrough(path, position)).toMatchObject({ code: 'BROKER_LEDGER_WRITE_UNCONFIRMED' });
      expect(await store.findOne({ _id: 'ledger' })).toMatchObject({ status: 'OPEN', profitLoss: 123 });
      expect(riskManager.recordLoss).not.toHaveBeenCalled(); expect(positionsDb.remove).not.toHaveBeenCalled();
    });

    test('simultaneous manual/external finalizers cannot both deliver the same CLOSED result', async () => {
      const store = require('nedb-promises').create({ inMemoryOnly: true });
      const position = fixture();
      await store.insert({ _id: 'ledger', positionDbId: position._id, accountKey: position.accountKey,
        mt5PositionId: position.mt5PositionId, status: 'OPEN' });
      tradesDb.findOne.mockImplementation((query) => store.findOne(query));
      tradesDb.update.mockImplementation((...args) => store.update(...args));
      await Promise.all([closeThrough('manual', position), closeThrough('external', position)]);
      expect((await store.findOne({ _id: 'ledger' })).status).toBe('CLOSED');
      expect(riskManager.recordLoss).not.toHaveBeenCalled();
      expect(require('../src/services/riskAccountingService').drain).toHaveBeenCalledTimes(1);
      expect(strategyDailyStopService.recordTradeOutcome).not.toHaveBeenCalled();
      expect(positionsDb.remove).toHaveBeenCalledTimes(1);
    });
  });

  test('attributes external closes to SL_HIT from broker deal reason and records the realized loss', async () => {
    const { ACCOUNT_KEY, completeBrokerSummary } = require('./helpers/brokerSettlementFixtures');
    mt5Service.getPositionDealSummary.mockResolvedValue(completeBrokerSummary({
      positionId: '7002', symbol: 'EURUSD', side: 'BUY', volume: 0.1,
      entryTime: '2026-04-12T01:06:07.000Z', exitId: '9003',
      entryPrice: 1.1,
      exitPrice: 1.098,
      exitTime: '2026-04-12T05:06:07.000Z',
      exitReason: 'SL',
      commission: -1.1,
      swap: 0,
      fee: -0.2,
      realizedProfit: -95.5,
      exitDeals: [{ id: '9003' }],
      lastExitDeal: { id: '9003' },
    }));

    const canonicalCloseObservedAt = new Date('2026-04-12T02:06:07.000Z');
    await positionMonitor._handleExternalClose({
      _id: 'pos-db-2',
      accountKey: ACCOUNT_KEY,
      symbol: 'EURUSD',
      type: 'BUY',
      entryPrice: 1.1,
      lotSize: 0.1,
      mt5PositionId: '7002',
      strategy: 'TrendFollowing',
      openedAt: '2026-04-12T01:06:07.000Z',
      entryCandleTime: '2026-04-12T01:05:00.000Z',
      entryTimeframe: '5m',
    }, canonicalCloseObservedAt);

    expect(tradesDb.update).toHaveBeenCalledWith(
      { positionDbId: 'pos-db-2', accountKey: ACCOUNT_KEY, mt5PositionId: '7002', status: { $ne: 'CLOSED' } },
      {
        $set: expect.objectContaining({
          exitReason: 'SL_HIT',
          profitLoss: -95.5,
          commission: -1.1,
          fee: -0.2,
          mt5CloseDealId: '9003',
          closedAt: canonicalCloseObservedAt,
          canonicalCloseObservedAt,
          brokerExitLabelTime: '2026-04-12T05:06:07.000Z',
          exitCandleTime: '2026-04-12T02:10:00.000Z',
        }),
      }
    );
    expect(riskManager.recordLoss).not.toHaveBeenCalled();
    expect(strategyDailyStopService.recordTradeOutcome).not.toHaveBeenCalled();
    expect(require('../src/services/riskAccountingService').commitClosed).toHaveBeenCalledWith(expect.objectContaining({
      scope: 'live', patch: expect.objectContaining({ profitLoss: -95.5, closedAt: canonicalCloseObservedAt }),
    }));
    expect(positionsDb.remove).toHaveBeenCalledWith({ _id: 'pos-db-2', accountKey: ACCOUNT_KEY, mt5PositionId: '7002' });
  });

  test('keeps an external close pending when the broker exit deal is unavailable', async () => {
    mt5Service.getPositionDealSummary.mockResolvedValue({
      entryDeals: [],
      exitDeals: [],
      exitPrice: null,
      exitTime: null,
      realizedProfit: 0,
    });

    const result = await positionMonitor._handleExternalClose({
      _id: 'pos-db-pending',
      symbol: 'US30',
      type: 'SELL',
      entryPrice: 53095,
      lotSize: 0.1,
      mt5PositionId: '7003',
      strategy: 'US30_PROBABILITY_RANGE_SCALPER_V1',
      openedAt: '2026-08-03T15:40:56.000Z',
    });

    expect(result).toEqual(expect.objectContaining({
      reconciliationPending: true,
      code: 'BROKER_EXIT_DEAL_UNAVAILABLE',
    }));
    expect(positionsDb.update).toHaveBeenCalledWith(
      { _id: 'pos-db-pending' },
      { $set: expect.objectContaining({ status: 'RECONCILIATION_PENDING' }) }
    );
    expect(tradesDb.update).toHaveBeenCalledWith(
      { positionDbId: 'pos-db-pending', status: { $ne: 'CLOSED' } },
      { $set: expect.objectContaining({ status: 'RECONCILIATION_PENDING' }) }
    );
    expect(mt5Service.getPrice).not.toHaveBeenCalled();
    expect(riskManager.recordLoss).not.toHaveBeenCalled();
    expect(strategyDailyStopService.recordTradeOutcome).not.toHaveBeenCalled();
    expect(positionsDb.remove).not.toHaveBeenCalled();
  });

  test('settles a pending exit once exact deal evidence arrives and ignores duplicate settlement', async () => {
    const { ACCOUNT_KEY, completeBrokerSummary } = require('./helpers/brokerSettlementFixtures');
    const localPos = {
      accountKey: ACCOUNT_KEY,
      _id: 'pos-db-exit-eventual',
      symbol: 'US30',
      type: 'SELL',
      entryPrice: 53095,
      lotSize: 0.1,
      mt5PositionId: '7007',
      strategy: 'US30_PROBABILITY_RANGE_SCALPER_V1',
      setupTimeframe: '5m',
      plannedRiskAmount: 25,
      openedAt: '2026-08-03T12:40:56.000Z',
    };
    const exactSummary = completeBrokerSummary({
      positionId: '7007', symbol: 'US30', side: 'SELL', volume: 0.1,
      entryTime: '2026-08-03T15:40:56.000Z', exitId: '9007',
      entryPrice: 53095,
      exitPrice: 53120,
      exitTime: '2026-08-03T15:45:00.000Z',
      exitReason: 'SL',
      commission: -1,
      swap: 0,
      fee: 0,
      realizedProfit: -26,
      exitDeals: [{ id: '9007' }],
      lastExitDeal: { id: '9007' },
    });
    mt5Service.getPositionDealSummary
      .mockResolvedValueOnce({ exitDeals: [], exitPrice: null, exitTime: null })
      .mockResolvedValueOnce(exactSummary);
    tradesDb.findOne
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        _id: 'trade-exit-eventual',
        positionDbId: 'pos-db-exit-eventual',
        accountKey: ACCOUNT_KEY,
        mt5PositionId: '7007',
        status: 'CLOSED',
        mt5CloseDealId: '9007',
        profitLoss: -26,
      });

    const firstObservedAt = new Date('2026-08-03T12:45:01.000Z');
    const delayedReconciliationAt = new Date('2026-08-04T02:00:00.000Z');
    const pending = await positionMonitor._handleExternalClose(localPos, firstObservedAt);
    expect(pending).toEqual(expect.objectContaining({ reconciliationPending: true }));
    expect(positionsDb.update).toHaveBeenCalledWith(
      { _id: 'pos-db-exit-eventual' },
      { $set: expect.objectContaining({ canonicalCloseObservedAt: firstObservedAt }) }
    );
    expect(riskManager.recordLoss).not.toHaveBeenCalled();
    expect(strategyDailyStopService.recordTradeOutcome).not.toHaveBeenCalled();

    const settled = await positionMonitor._handleExternalClose({
      ...localPos,
      status: 'RECONCILIATION_PENDING',
      canonicalCloseObservedAt: firstObservedAt,
    }, delayedReconciliationAt);
    expect(settled).toEqual(expect.objectContaining({
      profitLoss: -26,
      closedAt: firstObservedAt,
      canonicalCloseObservedAt: firstObservedAt,
      brokerExitLabelTime: '2026-08-03T15:45:00.000Z',
    }));
    expect(require('../src/services/riskAccountingService').commitClosed).toHaveBeenCalledWith(expect.objectContaining({
      patch: expect.objectContaining({ closedAt: firstObservedAt }),
    }));
    expect(riskManager.recordLoss).not.toHaveBeenCalled();
    expect(require('../src/services/riskAccountingService').drain).toHaveBeenCalledTimes(1);
    expect(strategyDailyStopService.recordTradeOutcome).not.toHaveBeenCalled();

    const duplicate = await positionMonitor._handleExternalClose({
      ...localPos,
      status: 'RECONCILIATION_PENDING',
      canonicalCloseObservedAt: firstObservedAt,
    }, delayedReconciliationAt);
    expect(duplicate).toEqual(expect.objectContaining({
      closed: true,
      idempotent: true,
      mt5CloseDealId: '9007',
    }));
    expect(riskManager.recordLoss).not.toHaveBeenCalled();
    expect(require('../src/services/riskAccountingService').drain).toHaveBeenCalledTimes(1);
    expect(strategyDailyStopService.recordTradeOutcome).not.toHaveBeenCalled();
  });

  test('retries emergency close when a pending entry fill proves out of risk tolerance', async () => {
    const localPos = {
      _id: 'pos-db-entry-risk-pending',
      symbol: 'US30',
      type: 'BUY',
      requestedEntryPrice: 100,
      entryPrice: null,
      currentSl: 95,
      currentTp: 110,
      initialSl: 95,
      initialTp: 110,
      lotSize: 0.1,
      mt5PositionId: '7004',
      strategy: 'US30_PROBABILITY_RANGE_SCALPER_V1',
      preFillPlannedRiskAmount: 5,
      preFillBrokerRiskReceipt: { expectedLossAmount: 5 },
      reconciliationAttempts: 1,
      emergencyCloseAttempts: 1,
      status: 'EXECUTION_RECONCILIATION_PENDING',
    };
    const mt5Pos = {
      id: '7004',
      volume: 0.1,
      stopLoss: 95,
      takeProfit: 110,
      currentPrice: 103,
      profit: -2,
    };
    mt5Service.getPositionDealSummary.mockResolvedValue({
      entryPrice: 103,
      entryTime: '2026-08-18T10:00:00.000Z',
      entryDeals: [{ id: '9004', price: 103, volume: 0.1, positionId: '7004' }],
      exitDeals: [],
    });
    riskManager.buildExactBrokerRiskReceipt.mockResolvedValue({ expectedLossAmount: 8 });
    mt5Service.closePosition
      .mockRejectedValueOnce(new Error('temporary bridge timeout'))
      .mockResolvedValueOnce({ retcode: 10009, positionId: '7004' });

    const first = await positionMonitor._handlePendingExecutionReconciliation(
      localPos,
      mt5Pos,
      new Date('2026-08-18T10:00:01.000Z')
    );
    const second = await positionMonitor._handlePendingExecutionReconciliation(
      { ...localPos, reconciliationAttempts: 2, emergencyCloseAttempts: 2 },
      mt5Pos,
      new Date('2026-08-18T10:00:02.000Z')
    );

    expect(first).toEqual(expect.objectContaining({
      reconciliationPending: true,
      code: 'POST_FILL_RISK_DRIFT',
      emergencyClose: expect.objectContaining({ attempted: true, succeeded: false }),
    }));
    expect(second).toEqual(expect.objectContaining({
      reconciliationPending: true,
      emergencyClose: expect.objectContaining({ attempted: true, succeeded: true }),
    }));
    expect(mt5Service.closePosition).toHaveBeenCalledTimes(2);
    expect(mt5Service.closePosition).toHaveBeenNthCalledWith(1, '7004');
    expect(mt5Service.closePosition).toHaveBeenNthCalledWith(2, '7004');
    expect(positionsDb.update).toHaveBeenLastCalledWith(
      { _id: 'pos-db-entry-risk-pending' },
      { $set: expect.objectContaining({
        reconciliationCode: 'POST_FILL_RISK_DRIFT',
        reconciliationEmergencyClose: expect.objectContaining({ succeeded: true }),
        emergencyCloseAttempts: 3,
      }) }
    );
    expect(tradesDb.update).toHaveBeenLastCalledWith(
      { positionDbId: 'pos-db-entry-risk-pending' },
      { $set: expect.not.objectContaining({ status: 'OPEN' }) }
    );
    expect(strategyDailyStopService.recordTradeOutcome).not.toHaveBeenCalled();
  });

  test('retries a previously failed emergency close while entry deal evidence is still pending', async () => {
    mt5Service.getPositionDealSummary.mockResolvedValue({
      entryPrice: null,
      entryDeals: [],
      exitDeals: [],
    });
    mt5Service.closePosition.mockResolvedValue({ retcode: 10009, positionId: '7006' });

    const result = await positionMonitor._handlePendingExecutionReconciliation(
      {
        _id: 'pos-db-entry-no-deal',
        symbol: 'US30',
        type: 'SELL',
        mt5PositionId: '7006',
        currentSl: 53120,
        currentTp: 52989,
        reconciliationCode: 'ENTRY_DEAL_UNAVAILABLE',
        reconciliationAttempts: 3,
        emergencyCloseAttempts: 1,
        reconciliationEmergencyClose: { attempted: true, succeeded: false },
        status: 'EXECUTION_RECONCILIATION_PENDING',
      },
      {
        id: '7006',
        stopLoss: 53120,
        takeProfit: 52989,
        currentPrice: 53090,
        profit: -1,
      },
      new Date('2026-08-18T10:00:03.000Z')
    );

    expect(result).toEqual(expect.objectContaining({
      reconciliationPending: true,
      code: 'ENTRY_DEAL_UNAVAILABLE',
      emergencyClose: expect.objectContaining({ attempted: true, succeeded: true }),
    }));
    expect(mt5Service.closePosition).toHaveBeenCalledWith('7006');
    expect(positionsDb.update).toHaveBeenCalledWith(
      { _id: 'pos-db-entry-no-deal' },
      { $set: expect.objectContaining({
        reconciliationEmergencyClose: expect.objectContaining({ succeeded: true }),
        emergencyCloseAttempts: 2,
      }) }
    );
    const patch = positionsDb.update.mock.calls.at(-1)[1].$set;
    expect(patch).not.toHaveProperty('status');
    expect(mt5Service.modifyPosition).not.toHaveBeenCalled();
    expect(strategyDailyStopService.recordTradeOutcome).not.toHaveBeenCalled();
  });

  test('promotes a pending entry to OPEN only after exact fill and post-fill risk parity pass', async () => {
    const localPos = {
      _id: 'pos-db-entry-promote',
      symbol: 'US30',
      type: 'BUY',
      requestedEntryPrice: 100,
      entryPrice: null,
      currentSl: 95,
      currentTp: 110,
      initialSl: 95,
      initialTp: 110,
      lotSize: 0.1,
      mt5PositionId: '7005',
      strategy: 'US30_PROBABILITY_RANGE_SCALPER_V1',
      setupTimeframe: '5m',
      entryTimeframe: '5m',
      preFillPlannedRiskAmount: 5,
      preFillBrokerRiskReceipt: { expectedLossAmount: 5 },
      reconciliationAttempts: 2,
      status: 'EXECUTION_RECONCILIATION_PENDING',
      pendingSignalSnapshot: {
        confidence: 0.91,
        reason: 'range setup',
        indicatorsSnapshot: { atr: 12 },
      },
    };
    mt5Service.getPositionDealSummary.mockResolvedValue({
      entryPrice: 100.1,
      entryTime: '2026-08-18T10:00:00.000Z',
      entryDeals: [{
        id: '9005',
        price: 100.1,
        volume: 0.1,
        positionId: '7005',
        comment: 'QM-US30',
      }],
      exitDeals: [],
    });
    riskManager.buildExactBrokerRiskReceipt.mockResolvedValue({ expectedLossAmount: 5.1 });

    const result = await positionMonitor._handlePendingExecutionReconciliation(
      localPos,
      {
        id: '7005',
        volume: 0.1,
        stopLoss: 95,
        takeProfit: 110,
        currentPrice: 101,
        profit: 0.5,
      },
      new Date('2026-08-18T10:00:01.000Z')
    );

    expect(result).toEqual(expect.objectContaining({
      promoted: true,
      entryPrice: 100.1,
    }));
    expect(positionsDb.update).toHaveBeenCalledWith(
      { _id: 'pos-db-entry-promote' },
      { $set: expect.objectContaining({
        status: 'OPEN',
        reconciliationStatus: 'CONFIRMED',
        reconciliationCode: null,
        entryPrice: 100.1,
        mt5EntryDealId: '9005',
        plannedRiskAmount: 5.1,
        actualRiskAmount: 5.1,
        postFillProtectionReceipt: expect.objectContaining({ passed: true }),
      }) }
    );
    expect(tradesDb.update).toHaveBeenCalledWith(
      { positionDbId: 'pos-db-entry-promote' },
      { $set: expect.objectContaining({ status: 'OPEN', entryPrice: 100.1 }) }
    );
    expect(mt5Service.modifyPosition).not.toHaveBeenCalled();
    expect(mt5Service.closePosition).not.toHaveBeenCalled();
    expect(strategyDailyStopService.recordTradeOutcome).not.toHaveBeenCalled();
  });

  test('promotes delayed partial fill with exact 0.06 volume and cancels the remaining order', async () => {
    const localPos = {
      _id: 'pos-db-delayed-partial',
      symbol: 'US30',
      type: 'BUY',
      requestedEntryPrice: 100,
      entryPrice: null,
      currentSl: 95,
      currentTp: 110,
      initialSl: 95,
      initialTp: 110,
      requestedVolume: 0.2,
      lotSize: 0.2,
      mt5PositionId: 'position-delayed-partial',
      mt5OrderId: 'order-delayed-partial',
      strategy: 'US30_PROBABILITY_RANGE_SCALPER_V1',
      preFillPlannedRiskAmount: 20,
      preFillBrokerRiskReceipt: { expectedLossAmount: 20 },
      reconciliationAttempts: 2,
      status: 'EXECUTION_RECONCILIATION_PENDING',
      pendingSignalSnapshot: {
        confidence: 0.91,
        reason: 'delayed partial',
        indicatorsSnapshot: { atr: 12 },
      },
    };
    mt5Service.getPositionDealSummary.mockResolvedValue({
      entryPrice: 100,
      entryTime: '2026-08-21T10:00:00.000Z',
      entryDeals: [{
        id: 'partial-a', price: 99.9, volume: 0.04,
        positionId: 'position-delayed-partial', comment: 'qmx-delayed-partial',
      }, {
        id: 'partial-b', price: 100.2, volume: 0.02,
        positionId: 'position-delayed-partial', comment: 'qmx-delayed-partial',
      }],
      exitDeals: [],
    });
    mt5Service.getOrders
      .mockResolvedValueOnce([{ id: 'order-delayed-partial', symbol: 'US30' }])
      .mockResolvedValueOnce([]);
    mt5Service.cancelOrder.mockResolvedValue({
      orderId: 'order-delayed-partial', cancelled: true, brokerAccepted: true,
      retcode: 10009, retcodeName: 'DONE',
    });
    mt5Service.getPositions.mockResolvedValue([{
      id: 'position-delayed-partial', volume: 0.06,
      stopLoss: 95, takeProfit: 110, currentPrice: 101, profit: 0.5,
    }]);
    riskManager.buildExactBrokerRiskReceipt.mockResolvedValue({ expectedLossAmount: 6 });

    const result = await positionMonitor._handlePendingExecutionReconciliation(
      localPos,
      {
        id: 'position-delayed-partial', volume: 0.06,
        stopLoss: 95, takeProfit: 110, currentPrice: 101, profit: 0.5,
      },
      new Date('2026-08-21T10:00:01.000Z')
    );

    expect(result).toEqual(expect.objectContaining({
      promoted: true,
      entryPrice: 100,
    }));
    expect(mt5Service.cancelOrder).toHaveBeenCalledWith('order-delayed-partial');
    expect(riskManager.buildExactBrokerRiskReceipt).toHaveBeenCalledWith(
      expect.objectContaining({ entryPrice: 100 }),
      0.06,
      mt5Service
    );
    expect(positionsDb.update).toHaveBeenCalledWith(
      { _id: 'pos-db-delayed-partial' },
      { $set: expect.objectContaining({
        status: 'OPEN',
        lotSize: 0.06,
        requestedVolume: 0.2,
        actualFilledVolume: 0.06,
        fillVolumeSource: 'EXACT_POSITION_ENTRY_DEALS',
        plannedRiskAmount: 6,
        originalLotSize: 0.06,
        fillVolumeReceipt: expect.objectContaining({
          requestedVolume: 0.2,
          actualFilledVolume: 0.06,
          brokerPositionVolume: 0.06,
          matched: true,
        }),
        orderRemainderReceipt: expect.objectContaining({
          activeBeforeCancel: true,
          cancellationAttempted: true,
          activeAfterCancel: false,
          cleared: true,
        }),
      }) }
    );
    expect(tradesDb.update).toHaveBeenCalledWith(
      { positionDbId: 'pos-db-delayed-partial' },
      { $set: expect.objectContaining({
        status: 'OPEN',
        lotSize: 0.06,
        actualFilledVolume: 0.06,
      }) }
    );
    expect(mt5Service.closePosition).not.toHaveBeenCalled();
  });

  test('uses the stable post-cancel 0.20 fill when a remainder completed before final observations', async () => {
    const localPos = {
      _id: 'pos-db-cancel-race-settled', symbol: 'US30', type: 'BUY',
      requestedEntryPrice: 100, requestedVolume: 0.2, lotSize: 0.2,
      currentSl: 95, currentTp: 110, initialSl: 95, initialTp: 110,
      mt5PositionId: 'position-cancel-race-settled', mt5OrderId: 'order-cancel-race-settled',
      strategy: 'US30_PROBABILITY_RANGE_SCALPER_V1',
      preFillPlannedRiskAmount: 20,
      preFillBrokerRiskReceipt: { expectedLossAmount: 20 },
      status: 'EXECUTION_RECONCILIATION_PENDING',
    };
    const finalPosition = {
      id: localPos.mt5PositionId, volume: 0.2,
      stopLoss: 95, takeProfit: 110, currentPrice: 101, profit: 1,
    };
    const finalSummary = {
      entryPrice: 100,
      entryDeals: [
        { id: 'race-fill-a', price: 99.8, volume: 0.06, positionId: localPos.mt5PositionId },
        { id: 'race-fill-b', price: 100.0857142857, volume: 0.14, positionId: localPos.mt5PositionId },
      ],
      exitDeals: [],
    };
    mt5Service.getOrders
      .mockResolvedValueOnce([{ id: localPos.mt5OrderId, symbol: 'US30' }])
      .mockResolvedValueOnce([]);
    mt5Service.getPositions.mockResolvedValue([finalPosition]);
    mt5Service.getPositionDealSummary.mockResolvedValue(finalSummary);
    riskManager.buildExactBrokerRiskReceipt.mockResolvedValue({ expectedLossAmount: 20 });

    const result = await positionMonitor._handlePendingExecutionReconciliation(
      localPos,
      { ...finalPosition, volume: 0.06 },
      new Date('2026-08-21T10:00:01.500Z')
    );

    expect(result).toEqual(expect.objectContaining({ promoted: true, entryPrice: 100 }));
    expect(riskManager.buildExactBrokerRiskReceipt).toHaveBeenCalledWith(
      expect.objectContaining({ entryPrice: 100 }),
      0.2,
      mt5Service
    );
    expect(positionsDb.update).toHaveBeenCalledWith(
      { _id: localPos._id },
      { $set: expect.objectContaining({
        status: 'OPEN',
        lotSize: 0.2,
        actualFilledVolume: 0.2,
        entryFinalityReceipt: expect.objectContaining({ stable: true, observationCount: 2 }),
      }) }
    );
  });

  test('does not promote when a late remainder fill changes volume between post-cancel observations', async () => {
    const localPos = {
      _id: 'pos-db-cancel-race-late', symbol: 'US30', type: 'BUY',
      requestedEntryPrice: 100, requestedVolume: 0.2, lotSize: 0.2,
      currentSl: 95, currentTp: 110, initialSl: 95, initialTp: 110,
      mt5PositionId: 'position-cancel-race-late', mt5OrderId: 'order-cancel-race-late',
      strategy: 'US30_PROBABILITY_RANGE_SCALPER_V1',
      preFillPlannedRiskAmount: 20,
      preFillBrokerRiskReceipt: { expectedLossAmount: 20 },
      status: 'EXECUTION_RECONCILIATION_PENDING',
    };
    mt5Service.getOrders
      .mockResolvedValueOnce([{ id: localPos.mt5OrderId, symbol: 'US30' }])
      .mockResolvedValueOnce([]);
    mt5Service.getPositions
      .mockResolvedValueOnce([{ id: localPos.mt5PositionId, volume: 0.06 }])
      .mockResolvedValueOnce([{ id: localPos.mt5PositionId, volume: 0.2 }]);
    mt5Service.getPositionDealSummary
      .mockResolvedValueOnce({
        entryPrice: 100,
        entryDeals: [{ id: 'late-a', price: 100, volume: 0.06, positionId: localPos.mt5PositionId }],
        exitDeals: [],
      })
      .mockResolvedValueOnce({
        entryPrice: 100,
        entryDeals: [
          { id: 'late-a', price: 100, volume: 0.06, positionId: localPos.mt5PositionId },
          { id: 'late-b', price: 100, volume: 0.14, positionId: localPos.mt5PositionId },
        ],
        exitDeals: [],
      });
    mt5Service.closePosition.mockResolvedValue({ retcode: 10009, positionId: localPos.mt5PositionId });

    const result = await positionMonitor._handlePendingExecutionReconciliation(
      localPos,
      { id: localPos.mt5PositionId, volume: 0.06 },
      new Date('2026-08-21T10:00:01.750Z')
    );

    expect(result).toEqual(expect.objectContaining({
      reconciliationPending: true,
      code: 'ENTRY_FINAL_STATE_UNSTABLE',
      emergencyClose: expect.objectContaining({ attempted: true, succeeded: true }),
    }));
    expect(riskManager.buildExactBrokerRiskReceipt).not.toHaveBeenCalled();
    expect(mt5Service.closePosition).toHaveBeenCalledWith(localPos.mt5PositionId);
    expect(positionsDb.update).toHaveBeenCalledWith(
      { _id: localPos._id },
      { $set: expect.objectContaining({
        reconciliationCode: 'ENTRY_FINAL_STATE_UNSTABLE',
        entryFinalityReceipt: expect.objectContaining({ stable: false }),
      }) }
    );
  });

  test.each([
    ['before cancellation', [null]],
    ['after cancellation', [[{ id: 'order-malformed-after', symbol: 'US30' }], { orders: [] }]],
  ])('keeps entry pending when order inventory shape is malformed %s', async (_label, orderResponses) => {
    const orderId = _label === 'before cancellation'
      ? 'order-malformed-before'
      : 'order-malformed-after';
    orderResponses.forEach((response) => mt5Service.getOrders.mockResolvedValueOnce(response));

    const result = await positionMonitor._handlePendingExecutionReconciliation(
      {
        _id: `pos-${orderId}`, symbol: 'US30', type: 'BUY',
        requestedEntryPrice: 100, requestedVolume: 0.2, lotSize: 0.2,
        currentSl: 95, currentTp: 110, initialSl: 95, initialTp: 110,
        mt5PositionId: `position-${orderId}`, mt5OrderId: orderId,
        status: 'EXECUTION_RECONCILIATION_PENDING',
      },
      { id: `position-${orderId}`, volume: 0.06 },
      new Date('2026-08-21T10:00:01.900Z')
    );

    expect(result).toEqual(expect.objectContaining({
      reconciliationPending: true,
      code: 'ENTRY_ORDER_REMAINDER_UNVERIFIED',
      orderRemainderReceipt: expect.objectContaining({ cleared: false }),
    }));
    expect(riskManager.buildExactBrokerRiskReceipt).not.toHaveBeenCalled();
    expect(positionsDb.update).toHaveBeenCalledWith(
      { _id: `pos-${orderId}` },
      { $set: expect.not.objectContaining({ status: 'OPEN' }) }
    );
  });

  test('does not accept a failed cancel receipt merely because the order disappears', async () => {
    const orderId = 'order-cancel-failed-disappeared';
    mt5Service.getOrders
      .mockResolvedValueOnce([{ id: orderId, symbol: 'US30' }])
      .mockResolvedValueOnce([]);
    mt5Service.cancelOrder.mockResolvedValue({
      success: false,
      brokerAccepted: false,
      code: 10013,
    });

    const result = await positionMonitor._handlePendingExecutionReconciliation(
      {
        _id: 'pos-cancel-failed-disappeared', symbol: 'US30', type: 'BUY',
        requestedEntryPrice: 100, requestedVolume: 0.2, lotSize: 0.2,
        currentSl: 95, currentTp: 110, initialSl: 95, initialTp: 110,
        mt5PositionId: 'position-cancel-failed-disappeared', mt5OrderId: orderId,
        status: 'EXECUTION_RECONCILIATION_PENDING',
      },
      { id: 'position-cancel-failed-disappeared', volume: 0.06 },
      new Date('2026-08-21T10:00:01.950Z')
    );

    expect(result).toEqual(expect.objectContaining({
      reconciliationPending: true,
      code: 'ENTRY_ORDER_CANCELLATION_UNCONFIRMED',
      orderRemainderReceipt: expect.objectContaining({
        cancellationAccepted: false,
        activeAfterCancel: false,
        cleared: false,
      }),
    }));
    expect(riskManager.buildExactBrokerRiskReceipt).not.toHaveBeenCalled();
  });

  test('restart recovery includes PLACED reconciliation intent with no initial position id', async () => {
    const now = new Date('2026-08-21T10:05:00.000Z');
    const intent = {
      _id: 'placed-no-position-intent',
      status: 'EXECUTION_RECONCILIATION_PENDING',
      accountLogin: '87654321', accountServer: 'Pepperstone-Live01',
      brokerMagic: 202400, executionIntentToken: 'qmx-placed-restart-001',
      executionClaimIdentity: 'claim-placed-restart',
      executionClaimRecordId: 'claim-record-placed-restart',
      executionClaimAttemptId: 'attempt-placed-restart',
      executionClaimState: 'uncertain',
      symbol: 'US30', type: 'BUY', strategy: 'US30_PROBABILITY_RANGE_SCALPER_V1',
      requestedEntryPrice: 100, requestedVolume: 0.2, lotSize: 0.2,
      currentSl: 95, currentTp: 110, initialSl: 95, initialTp: 110,
      mt5PositionId: null, mt5OrderId: 'order-placed-restart',
      preFillPlannedRiskAmount: 20,
      preFillBrokerRiskReceipt: { expectedLossAmount: 20 },
      pendingSignalSnapshot: { symbol: 'US30', signal: 'BUY' },
      intentCreatedAt: new Date('2026-08-21T09:59:58.000Z'),
    };
    const brokerPosition = {
      id: 'position-placed-restart', symbol: 'US30', type: 'BUY', volume: 0.06,
      openPrice: 100, stopLoss: 95, takeProfit: 110, currentPrice: 101, profit: 0.5,
      magic: 202400, comment: 'qmx-placed-restart-001',
    };
    mt5Service.getPositions.mockResolvedValue([brokerPosition]);
    mt5Service.getPositionDealSummary.mockResolvedValue({
      entryPrice: 100,
      entryTime: '2026-08-21T10:00:00.000Z',
      entryDeals: [{
        id: 'deal-placed-restart', positionId: 'position-placed-restart',
        price: 100, volume: 0.06, comment: 'qmx-placed-restart-001',
      }],
      exitDeals: [],
    });
    mt5Service.getOrders.mockResolvedValue([]);
    riskManager.buildExactBrokerRiskReceipt.mockResolvedValue({ expectedLossAmount: 6 });

    const recovered = await positionMonitor._recoverExecutionIntents(
      [intent], [brokerPosition], now
    );

    expect(recovered.recoveredPositionIds).toEqual(new Set(['position-placed-restart']));
    expect(positionsDb.update).toHaveBeenCalledWith(
      { _id: intent._id },
      { $set: expect.objectContaining({
        status: 'OPEN',
        mt5PositionId: 'position-placed-restart',
        lotSize: 0.06,
        requestedVolume: 0.2,
        actualFilledVolume: 0.06,
      }) }
    );
    expect(parityAuditService.recoverLiveExecutionClaimSubmission).toHaveBeenCalledWith(
      expect.objectContaining({
        claimIdentity: 'claim-placed-restart',
        runtimeSignal: intent.pendingSignalSnapshot,
        brokerReceipt: expect.objectContaining({ positionId: 'position-placed-restart' }),
      })
    );
  });

  test('restart cancels a still-active PLACED order even when no position or deal exists yet', async () => {
    const now = new Date('2026-08-21T10:06:00.000Z');
    const intent = {
      _id: 'placed-no-fill-restart',
      status: 'EXECUTION_RECONCILIATION_PENDING',
      accountLogin: '87654321', accountServer: 'Pepperstone-Live01',
      brokerMagic: 202400, executionIntentToken: 'qmx-placed-no-fill-restart',
      brokerSymbol: 'US30', symbol: 'US30', type: 'SELL',
      mt5PositionId: null, mt5OrderId: 'order-placed-no-fill-restart',
      intentCreatedAt: new Date('2026-08-21T10:05:58.000Z'),
    };
    mt5Service.getOrders
      .mockResolvedValueOnce([{ id: intent.mt5OrderId, symbol: 'US30' }])
      .mockResolvedValueOnce([]);
    mt5Service.getPositions.mockResolvedValue([]);
    mt5Service.getDealsByOrder.mockResolvedValue([]);
    mt5Service.getDeals.mockResolvedValue([]);

    const recovered = await positionMonitor._recoverExecutionIntents([intent], [], now);

    expect(recovered.recoveredPositionIds).toEqual(new Set());
    expect(mt5Service.cancelOrder).toHaveBeenCalledWith(intent.mt5OrderId);
    expect(positionsDb.update).toHaveBeenCalledWith(
      { _id: intent._id },
      { $set: expect.objectContaining({
        reconciliationCode: 'ENTRY_ORDER_CLEARED_AWAITING_DEAL_EVIDENCE',
        orderRemainderReceipt: expect.objectContaining({ cleared: true }),
      }) }
    );
    expect(mt5Service.closePosition).not.toHaveBeenCalled();
  });

  test('restart rediscovers an active owned order by durable token when mt5OrderId persistence was lost', async () => {
    const now = new Date('2026-08-21T10:07:00.000Z');
    const intent = {
      _id: 'intent-token-order-recovery',
      status: 'EXECUTION_INTENT_PENDING',
      accountLogin: '87654321', accountServer: 'Pepperstone-Live01',
      brokerMagic: 202400, executionIntentToken: 'qmx-token-order-recovery',
      brokerSymbol: 'US30.alias', symbol: 'US30', type: 'BUY',
      mt5PositionId: null, mt5OrderId: null,
      intentCreatedAt: new Date('2026-08-21T10:06:58.000Z'),
    };
    const ownedOrder = {
      id: 'order-recovered-by-token', symbol: 'US30.alias',
      type: 0, typeName: 'BUY', magic: 202400,
      comment: intent.executionIntentToken,
    };
    mt5Service._resolveSymbol.mockReturnValue('US30');
    mt5Service.getOrders
      .mockResolvedValueOnce([ownedOrder])
      .mockResolvedValueOnce([ownedOrder])
      .mockResolvedValueOnce([]);
    mt5Service.getPositions.mockResolvedValue([]);
    mt5Service.getDealsByOrder.mockResolvedValue([]);
    mt5Service.getDeals.mockResolvedValue([]);
    positionsDb.update
      .mockRejectedValueOnce(new Error('simulated mt5OrderId persistence loss'))
      .mockResolvedValue(1);

    const recovered = await positionMonitor._recoverExecutionIntents([intent], [], now);

    expect(recovered.recoveredPositionIds).toEqual(new Set());
    expect(mt5Service.cancelOrder).toHaveBeenCalledWith(ownedOrder.id);
    expect(positionsDb.update).toHaveBeenCalledWith(
      { _id: intent._id },
      { $set: expect.objectContaining({
        reconciliationCode: 'ENTRY_ORDER_CLEARED_AWAITING_DEAL_EVIDENCE',
        orderRemainderReceipt: expect.objectContaining({ orderId: ownedOrder.id, cleared: true }),
      }) }
    );
    expect(mt5Service._resolveSymbol).not.toHaveBeenCalled();
  });

  test('fails closed when exact entry-deal volume disagrees with the open broker position', async () => {
    mt5Service.getPositionDealSummary.mockResolvedValue({
      entryPrice: 100,
      entryDeals: [{
        id: 'volume-mismatch-deal', price: 100, volume: 0.06,
        positionId: 'volume-mismatch-position',
      }],
      exitDeals: [],
    });
    mt5Service.closePosition.mockResolvedValue({
      retcode: 10009, positionId: 'volume-mismatch-position',
    });

    const result = await positionMonitor._handlePendingExecutionReconciliation(
      {
        _id: 'pos-db-volume-mismatch', symbol: 'US30', type: 'BUY',
        requestedEntryPrice: 100, requestedVolume: 0.2, lotSize: 0.2,
        currentSl: 95, currentTp: 110, initialSl: 95, initialTp: 110,
        mt5PositionId: 'volume-mismatch-position',
        status: 'EXECUTION_RECONCILIATION_PENDING',
      },
      {
        id: 'volume-mismatch-position', volume: 0.07,
        stopLoss: 95, takeProfit: 110, currentPrice: 100, profit: 0,
      },
      new Date('2026-08-21T10:00:02.000Z')
    );

    expect(result).toEqual(expect.objectContaining({
      reconciliationPending: true,
      code: 'ENTRY_FILL_VOLUME_MISMATCH',
      fillVolumeReceipt: expect.objectContaining({
        actualFilledVolume: 0.06,
        brokerPositionVolume: 0.07,
        matched: false,
      }),
      emergencyClose: expect.objectContaining({ attempted: true, succeeded: true }),
    }));
    expect(mt5Service.closePosition).toHaveBeenCalledWith('volume-mismatch-position');
    expect(riskManager.buildExactBrokerRiskReceipt).not.toHaveBeenCalled();
    expect(positionsDb.update).toHaveBeenCalledWith(
      { _id: 'pos-db-volume-mismatch' },
      { $set: expect.objectContaining({
        reconciliationCode: 'ENTRY_FILL_VOLUME_MISMATCH',
        reconciliationEmergencyClose: expect.objectContaining({ succeeded: true }),
      }) }
    );
  });

  test('keeps partial entry pending when the exact remainder order cannot be proven cancelled', async () => {
    const activeRemainder = { id: 'order-remainder-still-active', symbol: 'US30' };
    mt5Service.getPositionDealSummary.mockResolvedValue({
      entryPrice: 100,
      entryDeals: [{
        id: 'partial-only', price: 100, volume: 0.06,
        positionId: 'position-with-remainder',
      }],
      exitDeals: [],
    });
    mt5Service.getOrders
      .mockResolvedValueOnce([activeRemainder])
      .mockResolvedValueOnce([activeRemainder]);
    mt5Service.cancelOrder.mockResolvedValue({
      orderId: activeRemainder.id, brokerAccepted: true, retcode: 10008, retcodeName: 'PLACED',
    });

    const result = await positionMonitor._handlePendingExecutionReconciliation(
      {
        _id: 'pos-db-active-remainder', symbol: 'US30', type: 'BUY',
        requestedEntryPrice: 100, requestedVolume: 0.2, lotSize: 0.2,
        currentSl: 95, currentTp: 110, initialSl: 95, initialTp: 110,
        mt5PositionId: 'position-with-remainder', mt5OrderId: activeRemainder.id,
        status: 'EXECUTION_RECONCILIATION_PENDING',
      },
      {
        id: 'position-with-remainder', volume: 0.06,
        stopLoss: 95, takeProfit: 110, currentPrice: 100, profit: 0,
      },
      new Date('2026-08-21T10:00:03.000Z')
    );

    expect(result).toEqual(expect.objectContaining({
      reconciliationPending: true,
      code: 'ENTRY_ORDER_REMAINDER_ACTIVE',
      orderRemainderReceipt: expect.objectContaining({
        cancellationAttempted: true,
        activeAfterCancel: true,
        cleared: false,
      }),
    }));
    expect(mt5Service.cancelOrder).toHaveBeenCalledWith(activeRemainder.id);
    expect(riskManager.buildExactBrokerRiskReceipt).not.toHaveBeenCalled();
    expect(mt5Service.closePosition).not.toHaveBeenCalled();
    expect(positionsDb.update).toHaveBeenCalledWith(
      { _id: 'pos-db-active-remainder' },
      { $set: expect.not.objectContaining({ status: 'OPEN' }) }
    );
  });

  test('recovers a crash-after-fill intent by exact account, magic, token, symbol, and side', async () => {
    const now = new Date('2026-08-21T10:00:00.000Z');
    const intent = {
      _id: 'intent-crash-open',
      status: 'EXECUTION_INTENT_PENDING',
      accountLogin: '87654321',
      accountServer: 'Pepperstone-Live01',
      brokerMagic: 202400,
      executionIntentToken: 'qmx-crash-open-001',
      executionClaimIdentity: 'claim-crash-open',
      executionClaimRecordId: 'claim-record-crash-open',
      executionClaimAttemptId: 'attempt-crash-open',
      executionClaimState: 'claimed',
      symbol: 'US30',
      type: 'SELL',
      strategy: 'US30_PROBABILITY_RANGE_SCALPER_V1',
      lotSize: 0.1,
      requestedEntryPrice: 100,
      currentSl: 105,
      currentTp: 95,
      initialSl: 105,
      initialTp: 95,
      preFillPlannedRiskAmount: 5,
      preFillBrokerRiskReceipt: { expectedLossAmount: 5 },
      pendingSignalSnapshot: {
        symbol: 'US30',
        signal: 'SELL',
        strategy: 'US30_PROBABILITY_RANGE_SCALPER_V1',
        sl: 105,
        tp: 95,
      },
      intentCreatedAt: new Date('2026-08-21T09:59:58.000Z'),
    };
    const brokerPosition = {
      id: '700-crash-open',
      symbol: 'US30',
      type: 'SELL',
      volume: 0.1,
      openPrice: 100,
      stopLoss: 105,
      takeProfit: 95,
      currentPrice: 99,
      profit: 1,
      magic: 202400,
      comment: 'qmx-crash-open-001',
    };
    mt5Service.getPositionDealSummary.mockResolvedValue({
      entryPrice: 100,
      entryTime: '2026-08-21T12:59:59.000Z',
      entryDeals: [{ id: 'deal-crash-open', positionId: '700-crash-open', price: 100, volume: 0.1 }],
      exitDeals: [],
    });
    riskManager.buildExactBrokerRiskReceipt.mockResolvedValue({ expectedLossAmount: 5 });

    const recovered = await positionMonitor._recoverExecutionIntents([intent], [brokerPosition], now);

    expect(recovered.recoveredPositionIds).toEqual(new Set(['700-crash-open']));
    expect(parityAuditService.recoverLiveExecutionClaimSubmission).toHaveBeenCalledWith(
      expect.objectContaining({
        claimIdentity: 'claim-crash-open',
        claimRecordId: 'claim-record-crash-open',
        attemptId: 'attempt-crash-open',
        executionIntentToken: 'qmx-crash-open-001',
        runtimeSignal: intent.pendingSignalSnapshot,
        brokerReceipt: expect.objectContaining({ positionId: '700-crash-open' }),
      })
    );
    expect(positionsDb.update).toHaveBeenCalledWith(
      { _id: 'intent-crash-open' },
      { $set: expect.objectContaining({
        status: 'EXECUTION_RECONCILIATION_PENDING',
        mt5PositionId: '700-crash-open',
        reconciliationCode: 'EXECUTION_INTENT_RECOVERED',
      }) }
    );
    expect(positionsDb.update).toHaveBeenCalledWith(
      { _id: 'intent-crash-open' },
      { $set: expect.objectContaining({ status: 'OPEN', reconciliationStatus: 'CONFIRMED' }) }
    );
    expect(tradesDb.insert).toHaveBeenCalledWith(expect.objectContaining({
      positionDbId: 'intent-crash-open',
      status: 'EXECUTION_RECONCILIATION_PENDING',
    }));
    expect(mt5Service.closePosition).not.toHaveBeenCalled();
  });

  test('restart recovery prefers the persisted broker alias while resolver discovery is not ready', async () => {
    const now = new Date('2026-08-21T10:00:00.500Z');
    const intent = {
      _id: 'intent-alias-recovery', status: 'EXECUTION_INTENT_PENDING',
      accountLogin: '87654321', accountServer: 'Pepperstone-Live01',
      brokerMagic: 202400, executionIntentToken: 'qmx-alias-recovery-001',
      brokerSymbol: 'US30.alias', symbol: 'US30', type: 'SELL',
      strategy: 'US30_PROBABILITY_RANGE_SCALPER_V1',
      requestedEntryPrice: 100, requestedVolume: 0.1, lotSize: 0.1,
      currentSl: 105, currentTp: 95, initialSl: 105, initialTp: 95,
      preFillPlannedRiskAmount: 5,
      preFillBrokerRiskReceipt: { expectedLossAmount: 5 },
      intentCreatedAt: new Date('2026-08-21T09:59:59.000Z'),
    };
    const brokerPosition = {
      id: 'position-alias-recovery', symbol: 'US30.alias', type: 'SELL', volume: 0.1,
      openPrice: 100, stopLoss: 105, takeProfit: 95, currentPrice: 99, profit: 1,
      magic: 202400, comment: intent.executionIntentToken,
    };
    mt5Service._resolveSymbol.mockReturnValue('US30');
    mt5Service.getOrders.mockResolvedValue([]);
    mt5Service.getPositionDealSummary.mockResolvedValue({
      entryPrice: 100,
      entryDeals: [{
        id: 'deal-alias-recovery', positionId: brokerPosition.id,
        price: 100, volume: 0.1, comment: intent.executionIntentToken,
      }],
      exitDeals: [],
    });
    riskManager.buildExactBrokerRiskReceipt.mockResolvedValue({ expectedLossAmount: 5 });

    const recovered = await positionMonitor._recoverExecutionIntents(
      [intent], [brokerPosition], now
    );

    expect(recovered.recoveredPositionIds).toEqual(new Set([brokerPosition.id]));
    expect(mt5Service._resolveSymbol).not.toHaveBeenCalled();
    expect(positionsDb.update).toHaveBeenCalledWith(
      { _id: intent._id },
      { $set: expect.objectContaining({
        status: 'OPEN',
        mt5PositionId: brokerPosition.id,
        executionOwnershipVerified: true,
      }) }
    );
  });

  test('recovers a fast-closed no-orderId intent from real numeric deal shape and settles its loss', async () => {
    const { ACCOUNT_KEY, brokerSummary } = require('./helpers/brokerSettlementFixtures');
    const now = new Date('2026-08-21T10:10:00.000Z');
    const intent = {
      _id: 'intent-crash-closed',
      accountKey: ACCOUNT_KEY,
      status: 'EXECUTION_INTENT_AMBIGUOUS',
      accountLogin: '87654321',
      accountServer: 'Pepperstone-Live01',
      brokerMagic: 202400,
      executionIntentToken: 'qmx-crash-closed-001',
      executionClaimIdentity: 'claim-crash-closed',
      executionClaimRecordId: 'claim-record-crash-closed',
      executionClaimAttemptId: 'attempt-crash-closed',
      executionClaimState: 'uncertain',
      symbol: 'US30',
      type: 'SELL',
      strategy: 'US30_PROBABILITY_RANGE_SCALPER_V1',
      lotSize: 0.1,
      requestedEntryPrice: 100,
      currentSl: 105,
      currentTp: 95,
      initialSl: 105,
      initialTp: 95,
      openedAt: new Date('2026-08-21T10:00:00.000Z'),
      intentCreatedAt: new Date('2026-08-21T09:59:58.000Z'),
      pendingSignalSnapshot: { symbol: 'US30', signal: 'SELL' },
    };
    const entryDeal = {
      id: '9901', orderId: '9801', positionId: '7901', symbol: 'US30',
      type: 1, typeName: 'SELL', entryName: 'IN', magic: 202400,
      comment: 'qmx-crash-closed-001', price: 100, volume: 0.1,
      time: '2026-08-21T13:00:00.000Z', profit: 0, commission: 0, swap: 0, fee: 0,
    };
    const exitDeal = {
      id: '9902', orderId: '9802', positionId: '7901', symbol: 'US30',
      type: 0, typeName: 'BUY', entryName: 'OUT', magic: 202400,
      comment: 'qmx-crash-closed-001', reasonName: 'SL', price: 105, volume: 0.1,
      profit: -5, commission: 0, swap: 0, fee: 0, time: '2026-08-21T13:02:00.000Z',
    };
    mt5Service.getDeals.mockResolvedValue([entryDeal, exitDeal]);
    mt5Service.getPositionDealSummary.mockResolvedValue({
      deals: [entryDeal, exitDeal], entryDeals: [entryDeal], exitDeals: [exitDeal],
      queryReceipt: { ...brokerSummary().queryReceipt, positionId: '7901' },
      entryPrice: 100, exitPrice: 105, entryTime: entryDeal.time, exitTime: exitDeal.time,
      realizedProfit: -5, commission: 0, swap: 0, fee: 0, exitReason: 'SL', lastExitDeal: exitDeal,
    });

    const recovered = await positionMonitor._recoverExecutionIntents([intent], [], now);

    expect(recovered.recoveredPositionIds).toEqual(new Set(['7901']));
    expect(mt5Service.getDeals).toHaveBeenCalledWith(
      new Date('2026-08-21T03:59:58.000Z'),
      new Date('2026-08-21T16:10:00.000Z')
    );
    expect(parityAuditService.recoverLiveExecutionClaimSubmission).toHaveBeenCalledWith(
      expect.objectContaining({
        claimIdentity: 'claim-crash-closed',
        executionIntentToken: 'qmx-crash-closed-001',
        runtimeSignal: intent.pendingSignalSnapshot,
      })
    );
    expect(tradesDb.update).toHaveBeenCalledWith(
      { positionDbId: 'intent-crash-closed', accountKey: ACCOUNT_KEY, mt5PositionId: '7901', status: { $ne: 'CLOSED' } },
      { $set: expect.objectContaining({ status: 'CLOSED', mt5CloseDealId: '9902', profitLoss: -5,
        pnlSource: 'BROKER_EXACT_DEALS', brokerEvidenceVerified: true }) }
    );
    expect(riskManager.recordLoss).not.toHaveBeenCalled();
    expect(require('../src/services/riskAccountingService').commitClosed).toHaveBeenCalledWith(expect.objectContaining({
      patch: expect.objectContaining({ profitLoss: -5 }),
    }));
    expect(positionsDb.remove).toHaveBeenCalledWith({ _id: 'intent-crash-closed', accountKey: ACCOUNT_KEY, mt5PositionId: '7901' });
  });

  test('quarantines an unmatched ManualDebug position without any broker action', async () => {
    const manualPosition = {
      id: 'manual-position-1', symbol: 'US30.alias', type: 'BUY', volume: 0.01,
      openPrice: 54000, stopLoss: 0, takeProfit: 0, currentPrice: 54001, profit: 0.01,
      magic: 202400, comment: 'QM|ManualDebug|BUY',
    };

    const changed = await positionMonitor._quarantineUnmatchedBrokerPositions(
      [], [manualPosition], new Date('2026-08-21T10:20:00.000Z')
    );

    expect(changed).toBe(true);
    expect(positionsDb.insert).toHaveBeenCalledWith(expect.objectContaining({
      mt5PositionId: 'manual-position-1',
      brokerSymbol: 'US30.alias',
      mt5Comment: 'QM|ManualDebug|BUY',
      brokerMagic: 202400,
      status: 'UNMATCHED_BROKER_POSITION_QUARANTINED',
      executionOwnershipVerified: false,
    }));
    expect(mt5Service.closePosition).not.toHaveBeenCalled();
  });

  test('quarantines a stale local OPEN ticket that collides with a ManualDebug broker position', async () => {
    const now = new Date('2026-08-21T10:25:00.000Z');
    const localOpen = {
      _id: 'stale-local-ticket', status: 'OPEN',
      accountLogin: '87654321', accountServer: 'Pepperstone-Live01',
      brokerMagic: 202400, executionIntentToken: 'qmx-stale-local-ticket',
      executionOwnershipVerified: true,
      brokerSymbol: 'US30.alias', symbol: 'US30', type: 'BUY',
      mt5PositionId: 'shared-ticket-1', lotSize: 0.1,
    };
    const manualPosition = {
      id: 'shared-ticket-1', symbol: 'US30.alias', type: 'BUY', volume: 0.01,
      openPrice: 54000, stopLoss: 0, takeProfit: 0, currentPrice: 54001, profit: 0.01,
      magic: 202400, comment: 'QM|ManualDebug|BUY',
    };
    positionsDb.find.mockResolvedValue([localOpen]);
    mt5Service.getPositions.mockResolvedValue([manualPosition]);
    const marketStateSpy = jest.spyOn(positionMonitor, '_resolveMarketStopState');

    await positionMonitor.syncPositions({ broadcast: false, now });

    expect(positionsDb.update).toHaveBeenCalledWith(
      { _id: localOpen._id },
      { $set: expect.objectContaining({
        status: 'UNMATCHED_BROKER_POSITION_QUARANTINED',
        executionOwnershipVerified: false,
        reconciliationCode: 'LOCAL_POSITION_OWNERSHIP_UNVERIFIED',
      }) }
    );
    expect(marketStateSpy).not.toHaveBeenCalled();
    expect(mt5Service.closePosition).not.toHaveBeenCalled();
    expect(mt5Service.modifyPosition).not.toHaveBeenCalled();
    expect(riskManager.recordLoss).not.toHaveBeenCalled();
    marketStateSpy.mockRestore();
  });

  test('does not settle a disappeared local OPEN when durable execution ownership was never verified', async () => {
    const now = new Date('2026-08-21T10:26:00.000Z');
    const staleLocal = {
      _id: 'stale-local-disappeared', status: 'OPEN',
      accountLogin: '87654321', accountServer: 'Pepperstone-Live01',
      brokerMagic: 202400, executionIntentToken: 'qmx-stale-disappeared',
      executionOwnershipVerified: false,
      brokerSymbol: 'US30.alias', symbol: 'US30', type: 'SELL',
      mt5PositionId: 'manual-ticket-already-closed', lotSize: 0.1,
    };
    positionsDb.find.mockResolvedValue([staleLocal]);
    mt5Service.getPositions.mockResolvedValue([]);

    await positionMonitor.syncPositions({ broadcast: false, now });

    expect(positionsDb.update).toHaveBeenCalledWith(
      { _id: staleLocal._id },
      { $set: expect.objectContaining({
        status: 'UNMATCHED_BROKER_POSITION_QUARANTINED',
        executionOwnershipVerified: false,
        reconciliationCode: 'LOCAL_POSITION_OWNERSHIP_UNVERIFIED',
      }) }
    );
    expect(mt5Service.getPositionDealSummary).not.toHaveBeenCalled();
    expect(riskManager.recordLoss).not.toHaveBeenCalled();
    expect(strategyDailyStopService.recordTradeOutcome).not.toHaveBeenCalled();
    expect(positionsDb.remove).not.toHaveBeenCalled();
  });

  test('repairs an OPEN crash window with an OPEN trade and exact claim receipt', async () => {
    const now = new Date('2026-08-21T10:30:00.000Z');
    const localOpen = {
      _id: 'open-without-trade', status: 'OPEN',
      accountLogin: '87654321', accountServer: 'Pepperstone-Live01', brokerMagic: 202400,
      executionIntentToken: 'qmx-open-no-trade-001',
      executionClaimIdentity: 'claim-open-no-trade',
      executionClaimRecordId: 'claim-record-open-no-trade',
      executionClaimAttemptId: 'attempt-open-no-trade', executionClaimState: 'claimed',
      symbol: 'US30', type: 'SELL', strategy: 'US30_PROBABILITY_RANGE_SCALPER_V1',
      lotSize: 0.1, entryPrice: 100, currentSl: 105, currentTp: 95,
      mt5PositionId: 'position-open-no-trade', mt5EntryDealId: 'deal-open-no-trade',
      openedAt: new Date('2026-08-21T10:25:00.000Z'),
      pendingSignalSnapshot: { symbol: 'US30', signal: 'SELL' },
    };
    const brokerPosition = {
      id: 'position-open-no-trade', symbol: 'US30', type: 'SELL', volume: 0.1,
      openPrice: 100, stopLoss: 105, takeProfit: 95, currentPrice: 99, profit: 1,
      magic: 202400, comment: 'qmx-open-no-trade-001',
    };
    positionsDb.find.mockResolvedValue([localOpen]);
    mt5Service.getPositions.mockResolvedValue([brokerPosition]);

    await positionMonitor.syncPositions({ broadcast: false, now });

    expect(parityAuditService.recoverLiveExecutionClaimSubmission).toHaveBeenCalledWith(
      expect.objectContaining({
        claimIdentity: 'claim-open-no-trade',
        executionIntentToken: 'qmx-open-no-trade-001',
        runtimeSignal: localOpen.pendingSignalSnapshot,
      })
    );
    expect(tradesDb.insert).toHaveBeenCalledWith(expect.objectContaining({
      positionDbId: 'open-without-trade',
      status: 'OPEN',
      executionIntentToken: 'qmx-open-no-trade-001',
    }));
    expect(positionsDb.update).toHaveBeenCalledWith(
      { _id: 'open-without-trade' },
      { $set: expect.objectContaining({ executionClaimState: 'submitted' }) }
    );
    expect(mt5Service.closePosition).not.toHaveBeenCalled();
  });

  test('blocks same-symbol broker inventory before durable intent and order_send', async () => {
    mt5Service.getPositions.mockResolvedValue([{
      id: 'manual-preexisting', symbol: 'EURUSD', type: 'BUY', magic: 202400,
      comment: 'QM|ManualDebug|BUY',
    }]);

    const result = await tradeExecutor.executeTrade({
      symbol: 'EURUSD', signal: 'BUY', confidence: 0.88, sl: 1.095, tp: 1.11,
      reason: 'Trend breakout', indicatorsSnapshot: { atr: 0.0021 },
      strategy: 'TrendFollowing', executionIntentToken: 'qmx-inventory-gate-001',
    });

    expect(result).toEqual(expect.objectContaining({
      success: false,
      code: 'BROKER_SYMBOL_INVENTORY_NOT_FLAT',
      outcomeCertainty: 'DEFINITE_NOT_SUBMITTED',
      orderSendAttempted: false,
    }));
    expect(positionsDb.insert).not.toHaveBeenCalled();
    expect(mt5Service.placeOrder).not.toHaveBeenCalled();
    expect(mt5Service.closePosition).not.toHaveBeenCalled();
  });

  test('fails closed when broker inventory response is malformed', async () => {
    mt5Service.getPositions.mockResolvedValue(null);
    mt5Service.getOrders.mockResolvedValue({ orders: [] });

    const result = await tradeExecutor.executeTrade({
      symbol: 'EURUSD', signal: 'BUY', confidence: 0.88, sl: 1.095, tp: 1.11,
      reason: 'Malformed inventory test', indicatorsSnapshot: { atr: 0.0021 },
      strategy: 'TrendFollowing', executionIntentToken: 'qmx-inventory-malformed',
    });

    expect(result).toEqual(expect.objectContaining({
      success: false,
      code: 'BROKER_INVENTORY_INVALID_SHAPE',
      outcomeCertainty: 'DEFINITE_NOT_SUBMITTED',
      orderSendAttempted: false,
    }));
    expect(positionsDb.insert).not.toHaveBeenCalled();
    expect(mt5Service.placeOrder).not.toHaveBeenCalled();
  });

  test('keeps synchronous DONE_PARTIAL pending and cancels its exact remainder before final-volume reconciliation', async () => {
    riskManager.validateTrade.mockResolvedValue({
      allowed: true,
      reason: 'All risk checks passed',
      lotSize: 0.2,
      brokerNativeRiskRequired: true,
      brokerRiskReceipt: { expectedLossAmount: 20 },
      plannedRiskAmount: 20,
    });
    riskManager.buildExactBrokerRiskReceipt.mockResolvedValue({ expectedLossAmount: 6 });
    mt5Service.placeOrder.mockResolvedValue({
      retcode: 10010,
      retcodeName: 'DONE_PARTIAL',
      brokerAccepted: true,
      positionId: 'partial-position',
      orderId: 'partial-order',
      dealId: 'partial-deal',
      requestedVolume: 0.2,
      executedVolume: 0.06,
      entryDeal: {
        id: 'partial-deal',
        positionId: 'partial-position',
        price: 1.1005,
        volume: 0.06,
        time: '2026-08-21T10:00:00.000Z',
        comment: 'qmx-partial-live-001',
      },
    });
    mt5Service.getOrders
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: 'partial-order', symbol: 'EURUSD' }])
      .mockResolvedValueOnce([]);

    const result = await tradeExecutor.executeTrade({
      symbol: 'EURUSD', signal: 'BUY', confidence: 0.88, sl: 1.095, tp: 1.11,
      reason: 'Partial fill test', indicatorsSnapshot: { atr: 0.0021 },
      strategy: 'TrendFollowing', executionIntentToken: 'qmx-partial-live-001',
    });

    expect(result).toEqual(expect.objectContaining({
      success: false,
      reconciliationPending: true,
      code: 'BROKER_ACCEPTED_ORDER_FINALITY_PENDING',
      executionOutcome: 'SUBMITTED_RECONCILIATION_PENDING',
      outcomeCertainty: 'BROKER_ACCEPTED',
      orderRemainderReceipt: expect.objectContaining({
        activeBeforeCancel: true,
        cancellationAttempted: true,
        activeAfterCancel: false,
        cleared: true,
      }),
    }));
    expect(mt5Service.placeOrder).toHaveBeenCalledWith(
      'EURUSD', 'BUY', 0.2, 1.095, 1.11, 'qmx-partial-live-001',
      expect.objectContaining({ preflight: expect.objectContaining({ allowed: true }) })
    );
    expect(mt5Service.cancelOrder).toHaveBeenCalledWith('partial-order');
    expect(riskManager.buildExactBrokerRiskReceipt).not.toHaveBeenCalled();
    expect(positionsDb.update).toHaveBeenCalledWith(
      { _id: 'pos-db-1' },
      { $set: expect.objectContaining({
        mt5PositionId: 'partial-position',
        status: 'EXECUTION_RECONCILIATION_PENDING',
        lotSize: 0.2,
        requestedVolume: 0.2,
        actualFilledVolume: 0.06,
        fillVolumeSource: 'BROKER_ACCEPTED_PROVISIONAL_PENDING_FINALITY',
      }) }
    );
    expect(tradesDb.insert).toHaveBeenCalledWith(expect.objectContaining({
      status: 'EXECUTION_RECONCILIATION_PENDING',
      lotSize: 0.2,
      requestedVolume: 0.2,
      actualFilledVolume: 0.06,
      fillVolumeSource: 'BROKER_ACCEPTED_PROVISIONAL_PENDING_FINALITY',
    }));
    expect(tradeNotificationService.notifyTradeOpened).not.toHaveBeenCalled();
  });

  test('retains a PLACED broker acceptance by order id without inventing a position id', async () => {
    mt5Service.placeOrder.mockResolvedValue({
      retcode: 10008,
      retcodeName: 'PLACED',
      brokerAccepted: true,
      positionId: null,
      orderId: 'placed-order-only',
      dealId: '0',
      requestedVolume: 0.2,
      executedVolume: null,
      entryDeal: null,
      entryReconciliationPending: true,
      entryReconciliation: {
        status: 'PENDING',
        code: 'ENTRY_DEAL_UNAVAILABLE',
        attempts: 10,
      },
    });
    mt5Service.getOrders
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: 'placed-order-only', symbol: 'EURUSD' }])
      .mockResolvedValueOnce([]);

    const result = await tradeExecutor.executeTrade({
      symbol: 'EURUSD', signal: 'SELL', confidence: 0.88, sl: 1.11, tp: 1.095,
      reason: 'Placed pending test', indicatorsSnapshot: { atr: 0.0021 },
      strategy: 'TrendFollowing', executionIntentToken: 'qmx-placed-live-001',
    });

    expect(result).toEqual(expect.objectContaining({
      success: false,
      reconciliationPending: true,
      executionOutcome: 'SUBMITTED_RECONCILIATION_PENDING',
      outcomeCertainty: 'BROKER_ACCEPTED',
      orderSendAttempted: true,
      executionIntentToken: 'qmx-placed-live-001',
    }));
    expect(positionsDb.update).toHaveBeenCalledWith(
      { _id: 'pos-db-1' },
      { $set: expect.objectContaining({
        status: 'EXECUTION_RECONCILIATION_PENDING',
        mt5OrderId: 'placed-order-only',
        mt5PositionId: null,
      }) }
    );
    expect(tradesDb.insert).toHaveBeenCalledWith(expect.objectContaining({
      status: 'EXECUTION_RECONCILIATION_PENDING',
      mt5OrderId: 'placed-order-only',
      mt5PositionId: null,
    }));
    expect(positionsDb.remove).not.toHaveBeenCalled();
    expect(mt5Service.cancelOrder).toHaveBeenCalledWith('placed-order-only');
    expect(mt5Service.closePosition).not.toHaveBeenCalled();
  });

  test('does not promote PLACED even when an immediate entry deal is already visible', async () => {
    mt5Service.placeOrder.mockResolvedValue({
      retcode: 10008,
      retcodeName: 'PLACED',
      brokerAccepted: true,
      positionId: 'placed-visible-position',
      orderId: 'placed-visible-order',
      requestedVolume: 0.2,
      executedVolume: 0.06,
      entryDeal: {
        id: 'placed-visible-deal', positionId: 'placed-visible-position',
        price: 1.1005, volume: 0.06, comment: 'qmx-placed-visible-deal',
      },
    });
    mt5Service.getOrders
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: 'placed-visible-order', symbol: 'EURUSD' }])
      .mockResolvedValueOnce([]);

    const result = await tradeExecutor.executeTrade({
      symbol: 'EURUSD', signal: 'BUY', confidence: 0.88, sl: 1.095, tp: 1.11,
      reason: 'Placed visible deal test', indicatorsSnapshot: { atr: 0.0021 },
      strategy: 'TrendFollowing', executionIntentToken: 'qmx-placed-visible-deal',
    });

    expect(result).toEqual(expect.objectContaining({
      success: false,
      reconciliationPending: true,
      executionOutcome: 'SUBMITTED_RECONCILIATION_PENDING',
      orderRemainderReceipt: expect.objectContaining({ cleared: true }),
    }));
    expect(mt5Service.cancelOrder).toHaveBeenCalledWith('placed-visible-order');
    expect(riskManager.buildExactBrokerRiskReceipt).not.toHaveBeenCalled();
    expect(tradeNotificationService.notifyTradeOpened).not.toHaveBeenCalled();
  });

  test('keeps DONE pending when immediate aggregated entry volume is only a propagated subset', async () => {
    mt5Service.placeOrder.mockResolvedValue({
      retcode: 10009,
      retcodeName: 'DONE',
      brokerAccepted: true,
      positionId: 'done-subset-position',
      orderId: 'done-subset-order',
      requestedVolume: 0.2,
      volume: 0.2,
      executedVolume: 0.06,
      entryDeal: {
        id: 'done-subset-deal', positionId: 'done-subset-position',
        price: 1.1005, volume: 0.06, comment: 'qmx-done-subset',
      },
      entryDeals: [{
        id: 'done-subset-deal', positionId: 'done-subset-position',
        price: 1.1005, volume: 0.06, comment: 'qmx-done-subset',
      }],
    });
    mt5Service.getOrders.mockResolvedValue([]);

    const result = await tradeExecutor.executeTrade({
      symbol: 'EURUSD', signal: 'BUY', confidence: 0.88, sl: 1.095, tp: 1.11,
      reason: 'DONE propagation subset test', indicatorsSnapshot: { atr: 0.0021 },
      strategy: 'TrendFollowing', executionIntentToken: 'qmx-done-subset',
    });

    expect(result).toEqual(expect.objectContaining({
      success: false,
      reconciliationPending: true,
      code: 'BROKER_DONE_FILL_VOLUME_PENDING',
      executionOutcome: 'SUBMITTED_RECONCILIATION_PENDING',
    }));
    expect(riskManager.buildExactBrokerRiskReceipt).not.toHaveBeenCalled();
    expect(positionsDb.update).toHaveBeenCalledWith(
      { _id: 'pos-db-1' },
      { $set: expect.objectContaining({
        status: 'EXECUTION_RECONCILIATION_PENDING',
        reconciliationCode: 'BROKER_DONE_FILL_VOLUME_PENDING',
        actualFilledVolume: 0.06,
      }) }
    );
  });

  test('serializes same resolved broker symbol through inventory and order_send', async () => {
    let releaseFirstInventory;
    let markFirstInventoryStarted;
    const firstInventoryStarted = new Promise((resolve) => {
      markFirstInventoryStarted = resolve;
    });
    const firstInventoryRelease = new Promise((resolve) => {
      releaseFirstInventory = resolve;
    });
    let inventoryCalls = 0;
    mt5Service.getPositions.mockImplementation(async () => {
      inventoryCalls += 1;
      if (inventoryCalls === 1) {
        markFirstInventoryStarted();
        await firstInventoryRelease;
        return [];
      }
      return [{ id: 'first-strategy-position', symbol: 'EURUSD' }];
    });
    const definiteReject = new Error('Broker rejected first test order');
    definiteReject.code = 'ORDER_REJECTED';
    definiteReject.method = 'placeOrder';
    mt5Service.placeOrder.mockRejectedValue(definiteReject);

    const first = tradeExecutor.executeTrade({
      symbol: 'EURUSD', signal: 'BUY', confidence: 0.88, sl: 1.095, tp: 1.11,
      reason: 'First concurrent signal', indicatorsSnapshot: { atr: 0.0021 },
      strategy: 'TrendFollowing', executionIntentToken: 'qmx-mutex-live-first',
    });
    await firstInventoryStarted;
    const second = tradeExecutor.executeTrade({
      symbol: 'EURUSD', signal: 'SELL', confidence: 0.88, sl: 1.11, tp: 1.095,
      reason: 'Second concurrent signal', indicatorsSnapshot: { atr: 0.0021 },
      strategy: 'TrendFollowing', executionIntentToken: 'qmx-mutex-live-second',
    });
    await Promise.resolve();
    await Promise.resolve();

    try {
      expect(mt5Service.getAccountInfo).toHaveBeenCalledTimes(2);
      expect(mt5Service.getPositions).toHaveBeenCalledTimes(1);
    } finally {
      releaseFirstInventory();
    }
    const [firstResult, secondResult] = await Promise.all([first, second]);

    expect(firstResult).toEqual(expect.objectContaining({
      success: false,
      outcomeCertainty: 'DEFINITE_NOT_SUBMITTED',
      orderSendAttempted: true,
    }));
    expect(secondResult).toEqual(expect.objectContaining({
      success: false,
      code: 'BROKER_SYMBOL_INVENTORY_NOT_FLAT',
      orderSendAttempted: false,
    }));
    expect(mt5Service.placeOrder).toHaveBeenCalledTimes(1);
  });

  test('reserves the final account slot before a different symbol may validate', async () => {
    let releaseSend;
    let enterSend;
    const pendingSend = new Promise(resolve => { releaseSend = resolve; });
    const sending = new Promise(resolve => { enterSend = resolve; });
    let reserved = 0;
    positionsDb.insert.mockImplementation(async fields => {
      reserved += 1;
      return { ...fields, _id: 'reserved-entry' };
    });
    riskManager.validateTrade.mockImplementation(async () => reserved < 1
      ? { allowed: true, lotSize: 0.2, plannedRiskAmount: 5 }
      : { allowed: false, lotSize: 0, reasonCode: 'MAX_POSITIONS_REACHED', reason: 'Account slot reserved' });
    mt5Service.placeOrder.mockImplementation(async () => {
      enterSend();
      await pendingSend;
      throw Object.assign(new Error('MT5 command timed out'), { code: 'MT5_COMMAND_TIMEOUT', method: 'placeOrder' });
    });
    const makeSignal = symbol => ({ symbol, signal: 'BUY', confidence: 0.9, sl: 1.095, tp: 1.11,
      strategy: 'TrendFollowing', indicatorsSnapshot: { atr: 0.002 } });
    const first = tradeExecutor.executeTrade(makeSignal('EURUSD'));
    await sending;
    const second = tradeExecutor.executeTrade(makeSignal('GBPUSD'));
    await new Promise(resolve => setImmediate(resolve));
    try {
      expect(riskManager.validateTrade).toHaveBeenCalledTimes(1);
    } finally {
      releaseSend();
    }
    const [a, b] = await Promise.all([first, second]);
    expect(a).toMatchObject({ reconciliationPending: true, orderSendAttempted: true });
    expect(b).toMatchObject({ code: 'MAX_POSITIONS_REACHED', orderSendAttempted: false });
    expect(mt5Service.placeOrder).toHaveBeenCalledTimes(1);
  });

  test('blocks market-closed orders at preflight and records an execution audit entry', async () => {
    mt5Service.preflightOrder.mockResolvedValue({
      allowed: false,
      retcode: 10018,
      retcodeName: 'MARKET_CLOSED',
      comment: 'Market closed',
      symbolInfo: {
        tradeModeName: 'FULL',
      },
    });

    const result = await tradeExecutor.executeTrade({
      symbol: 'EURUSD',
      signal: 'BUY',
      confidence: 0.6,
      sl: 1.095,
      tp: 1.11,
      reason: 'Session test',
      indicatorsSnapshot: { atr: 0.002 },
      strategy: 'TrendFollowing',
    });

    expect(result.success).toBe(false);
    expect(result.message).toBe('Market closed');
    expect(mt5Service.placeOrder).not.toHaveBeenCalled();
    expect(executionAuditDb.insert).toHaveBeenCalledWith(expect.objectContaining({
      scope: 'live',
      stage: 'preflight',
      status: 'BLOCKED',
      code: 10018,
      codeName: 'MARKET_CLOSED',
      message: 'Market closed',
    }));
    expect(websocketService.broadcast).toHaveBeenCalledWith(
      'signals',
      'trade_rejected',
      expect.objectContaining({
        symbol: 'EURUSD',
        stage: 'preflight',
        code: 10018,
        codeName: 'MARKET_CLOSED',
      })
    );
  });
});
jest.mock('../src/services/riskAccountingService', () => require('./helpers/riskAccountingRuntimeMock').createRuntimeMock());
