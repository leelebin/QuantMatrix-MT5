/**
 * Trade Executor
 * Receives strategy signals, validates through risk manager, executes on MT5
 */

const { randomBytes } = require('crypto');
const { withAccountEntryLock, capRequestedVolume, applyApprovedEntry } = require('../utils/entryExecution');
const mt5Service = require('./mt5Service');
const { recordRejectedClose, restoreRejectedClose } = require('./rejectedCloseRecovery');
const riskManager = require('./riskManager');
const websocketService = require('./websocketService');
const tradeNotificationService = require('./tradeNotificationService');
const breakevenService = require('./breakevenService');
const positionMonitor = require('./positionMonitor');
const { positionsDb, tradesDb } = require('../config/db');
const ExecutionAudit = require('../models/ExecutionAudit');
const RiskProfile = require('../models/RiskProfile');
const {
  buildClosedTradeSnapshot,
  buildPostFillProtectionReceipt,
  validateBrokerSettlement,
} = require('../utils/mt5Reconciliation');
const { buildBrokerComment, buildTradeComment } = require('../utils/tradeComment');
const {
  appendManagementEvent,
  buildManagedPositionState,
  createManagerAction,
} = require('../utils/positionExitState');
const {
  buildOpenTradeCapture,
  buildPositionExportSnapshot,
} = require('../utils/tradeDataCapture');
const auditService = require('./auditService');
const riskAccountingService = require('./riskAccountingService');
const { buildTradeAccountFields } = require('../utils/tradeAccountIdentity');
const {
  emergencyCloseFilledOrder,
  containConfirmedProtectionBreach,
  validateProtectiveGeometry,
} = require('./protectiveOrderService');
const { deriveExitCandleTime } = require('./symbolCustomExecutionEligibilityService');

const EXECUTION_INTENT_MAGIC = 202400;
const EXECUTION_INTENT_STATUSES = Object.freeze([
  'EXECUTION_INTENT_PENDING',
  'EXECUTION_INTENT_AMBIGUOUS',
]);
let executionLeaseIndexPromise = null;

async function ensureExecutionLeaseIndex() {
  if (!executionLeaseIndexPromise) {
    if (typeof positionsDb.ensureIndex !== 'function') {
      const error = new Error('positionsDb cannot enforce the live execution lease index');
      error.code = 'EXECUTION_LEASE_INDEX_UNAVAILABLE';
      throw error;
    }
    executionLeaseIndexPromise = Promise.resolve(positionsDb.ensureIndex({
      fieldName: 'executionLeaseKey',
      unique: true,
      sparse: true,
    })).catch((error) => {
      executionLeaseIndexPromise = null;
      throw error;
    });
  }
  await executionLeaseIndexPromise;
}

function buildExecutionLeaseKey(accountFields = {}, brokerSymbol = '') {
  const accountKey = String(accountFields.accountKey || '').trim();
  const normalizedBrokerSymbol = String(brokerSymbol || '').trim().toUpperCase();
  if (!accountKey || !normalizedBrokerSymbol) {
    const error = new Error('Account identity and resolved broker symbol are required for a live execution lease');
    error.code = 'EXECUTION_LEASE_IDENTITY_UNAVAILABLE';
    throw error;
  }
  return `${accountKey}|${normalizedBrokerSymbol}`;
}

function createExecutionIntentToken() {
  const timePart = Date.now().toString(36).slice(-8);
  const randomPart = randomBytes(6).toString('hex');
  return `QMI-${timePart}-${randomPart}`.slice(0, 31);
}

function resolveExecutionIntentToken(signal = {}) {
  const metadata = signal.metadata && typeof signal.metadata === 'object'
    ? signal.metadata
    : {};
  const supplied = signal.executionIntentToken ?? metadata.executionIntentToken;
  if (supplied === undefined || supplied === null) return createExecutionIntentToken();
  if (
    typeof supplied !== 'string'
    || supplied.length < 8
    || supplied.length > 31
    || !/^[A-Za-z0-9_-]+$/.test(supplied)
  ) {
    const error = new Error('Invalid execution intent token; expected 8-31 broker-safe characters');
    error.code = 'INVALID_EXECUTION_INTENT_TOKEN';
    throw error;
  }
  return supplied;
}

function buildSignalPlaybookTradeFields(signal = {}) {
  const playbook = signal.playbook && typeof signal.playbook === 'object' && !Array.isArray(signal.playbook)
    ? signal.playbook
    : null;

  return {
    setupType: signal.setupType || null,
    playbookRole: playbook?.role || null,
    preferredEntryStyle: playbook?.preferredEntryStyle || null,
    beStyle: playbook?.beStyle || null,
    riskWeight: playbook?.riskWeight ?? null,
    liveBias: playbook?.liveBias || null,
    symbolPlaybookSnapshot: playbook || null,
  };
}

function cloneExecutionValue(value) {
  if (value === undefined || value === null) return null;
  try {
    return JSON.parse(JSON.stringify(value));
  } catch (_) {
    return null;
  }
}

function buildExecutionContractFields(signal = {}) {
  const metadata = signal.metadata && typeof signal.metadata === 'object'
    ? signal.metadata
    : {};
  return {
    scanId: signal.scanId || metadata.scanId || null,
    scanStartedAt: signal.scanStartedAt || metadata.scanStartedAt || null,
    sourceCandleTime: signal.sourceCandleTime
      || metadata.sourceCandleTime
      || signal.entryCandleTime
      || metadata.entryCandleTime
      || null,
    latestClosedCandleTime: signal.latestClosedCandleTime
      || metadata.latestClosedCandleTime
      || null,
    providerAsOf: signal.providerAsOf || metadata.providerAsOf || null,
    providerFetchedAtUtc: signal.providerFetchedAtUtc || metadata.providerFetchedAtUtc || null,
    parameters: cloneExecutionValue(signal.parameters || metadata.parameters),
    parameterSnapshot: cloneExecutionValue(
      signal.parameterSnapshot
      || metadata.parameterSnapshot
      || signal.parameters
      || metadata.parameters
    ),
    researchIdentity: cloneExecutionValue(signal.researchIdentity || metadata.researchIdentity),
    researchIdentityInputs: cloneExecutionValue(
      signal.researchIdentityInputs || metadata.researchIdentityInputs
    ),
    executionCodeIdentity: cloneExecutionValue(
      signal.executionCodeIdentity || metadata.executionCodeIdentity
    ),
    executionCodeIdentityInputs: cloneExecutionValue(
      signal.executionCodeIdentityInputs || metadata.executionCodeIdentityInputs
    ),
    instrumentContractSnapshot: cloneExecutionValue(
      signal.instrumentContractSnapshot || metadata.instrumentContractSnapshot
    ),
    riskConfigSnapshot: cloneExecutionValue(
      signal.riskConfigSnapshot || metadata.riskConfigSnapshot || signal.riskConfig || metadata.riskConfig
    ),
    executionClaimIdentity: signal.executionClaimIdentity || metadata.executionClaimIdentity || null,
    executionClaimRecordId: signal.executionClaimRecordId || metadata.executionClaimRecordId || null,
    executionClaimAttemptId: signal.executionClaimAttemptId || metadata.executionClaimAttemptId || null,
    executionClaimState: signal.executionClaimState || metadata.executionClaimState || null,
  };
}

function buildActiveRiskProfileFields(profile = null) {
  return {
    riskProfileId: profile?._id || null,
    riskProfileRevision: profile?.revision
      ?? profile?.version
      ?? profile?.updatedAt
      ?? null,
    riskProfileSnapshot: cloneExecutionValue(profile),
  };
}

class TradeExecutor {
  constructor() {
    // Process-local coalescing only; the persisted claim below also survives a restart.
    this.closeRequests = new Map();
  }

  async _recordAudit(stage, status, signal, extra = {}) {
    const audit = await ExecutionAudit.create({
      scope: 'live',
      stage,
      status,
      symbol: signal?.symbol || extra.symbol || null,
      type: signal?.signal || extra.type || null,
      strategy: signal?.strategy || null,
      volume: extra.volume ?? null,
      code: extra.code ?? null,
      codeName: extra.codeName || null,
      message: extra.message || '',
      accountMode: extra.accountInfo ? mt5Service.getAccountModeName(extra.accountInfo) : null,
      accountLogin: extra.accountInfo?.login || null,
      accountServer: extra.accountInfo?.server || null,
      source: 'live_executor',
      details: extra.details || null,
      createdAt: extra.createdAt || new Date(),
    });

    websocketService.broadcast('status', 'execution_audit', audit);
    return audit;
  }

  _broadcastRejection(signal, reason, extra = {}) {
    websocketService.broadcast('signals', 'trade_rejected', {
      symbol: signal.symbol,
      type: signal.signal,
      reason,
      stage: extra.stage || null,
      code: extra.code ?? null,
      codeName: extra.codeName || null,
      scope: 'live',
    });
  }

  async _findPendingSymbolReconciliation(symbol) {
    if (!symbol) return null;
    const brokerSymbol = typeof mt5Service._resolveSymbol === 'function'
      ? mt5Service._resolveSymbol(symbol)
      : symbol;
    const unresolvedStatuses = [
      ...EXECUTION_INTENT_STATUSES,
      'EXECUTION_RECONCILIATION_PENDING',
      'RECONCILIATION_PENDING',
    ];
    return positionsDb.findOne({
      $or: [
        { symbol, status: { $in: unresolvedStatuses } },
        { symbol: brokerSymbol, status: { $in: unresolvedStatuses } },
        { brokerSymbol, status: { $in: unresolvedStatuses } },
        // If an alias cannot be reversed safely, fail closed globally rather
        // than allow another order beside an ownership-unknown broker position.
        { status: 'UNMATCHED_BROKER_POSITION_QUARANTINED' },
      ],
    });
  }

  async _checkPreSendBrokerInventory(signal = {}) {
    const brokerSymbol = typeof mt5Service._resolveSymbol === 'function'
      ? mt5Service._resolveSymbol(signal.symbol)
      : signal.symbol;
    let positions;
    let orders;
    try {
      [positions, orders] = await Promise.all([
        mt5Service.getPositions(),
        mt5Service.getOrders(),
      ]);
      if (!Array.isArray(positions) || !Array.isArray(orders)) {
        const shapeError = new Error('MT5 broker inventory response is malformed');
        shapeError.code = 'BROKER_INVENTORY_INVALID_SHAPE';
        throw shapeError;
      }
    } catch (error) {
      const inventoryError = new Error('Broker inventory could not be proven safe before order_send');
      inventoryError.code = error?.code === 'BROKER_INVENTORY_INVALID_SHAPE'
        ? 'BROKER_INVENTORY_INVALID_SHAPE'
        : 'BROKER_INVENTORY_UNAVAILABLE';
      inventoryError.codeName = inventoryError.code;
      inventoryError.method = 'preSendInventory';
      inventoryError.cause = error;
      throw inventoryError;
    }
    const sameSymbol = (item) => (
      String(item?.symbol || '').toUpperCase() === String(brokerSymbol || '').toUpperCase()
    );
    const symbolPositions = positions.filter(sameSymbol);
    const symbolOrders = orders.filter(sameSymbol);
    if (symbolPositions.length > 0 || symbolOrders.length > 0) {
      return {
        allowed: false,
        code: 'BROKER_SYMBOL_INVENTORY_NOT_FLAT',
        brokerSymbol,
        positionIds: symbolPositions.map((position) => String(position.id)).filter(Boolean),
        orderIds: symbolOrders.map((order) => String(order.id)).filter(Boolean),
      };
    }
    return {
      allowed: true,
      code: null,
      brokerSymbol,
      positionIds: [],
      orderIds: [],
    };
  }

  async _createExecutionIntent({
    signal,
    riskCheck,
    accountInfo,
    accountFields,
    executionIntentToken,
    quotedEntryPrice,
    tradeComment,
    brokerSymbol,
    entryAuthorization,
  }) {
    await ensureExecutionLeaseIndex();
    const intentCreatedAt = new Date();
    const executionContractFields = buildExecutionContractFields(signal);
    const executionLeaseKey = buildExecutionLeaseKey(accountFields, brokerSymbol);
    const intentFields = {
      ...accountFields,
      symbol: signal.symbol,
      type: signal.signal,
      strategy: signal.strategy,
      source: signal.source || null,
      symbolCustomId: signal.symbolCustomId || null,
      symbolCustomName: signal.symbolCustomName || null,
      logicName: signal.logicName || null,
      ...executionContractFields,
      executionIntentToken,
      executionLeaseKey,
      brokerSymbol,
      brokerMagic: EXECUTION_INTENT_MAGIC,
      mt5Comment: executionIntentToken,
      comment: tradeComment,
      requestedEntryPrice: quotedEntryPrice,
      requestedVolume: riskCheck.lotSize,
      lotSize: riskCheck.lotSize,
      currentSl: signal.sl,
      currentTp: signal.tp,
      initialSl: signal.sl,
      initialTp: signal.tp,
      preFillPlannedRiskAmount: riskCheck.plannedRiskAmount ?? null,
      preFillBrokerRiskReceipt: riskCheck.brokerRiskReceipt || null,
      ...(entryAuthorization ? { entryAuthorization } : {}),
      pendingSignalSnapshot: cloneExecutionValue({
        ...signal,
        ...executionContractFields,
      }),
      status: 'EXECUTION_INTENT_PENDING',
      executionOwnershipVerified: false,
      executionOutcome: 'PENDING_SUBMISSION',
      outcomeCertainty: 'NOT_YET_SUBMITTED',
      intentCreatedAt,
      lastReconciliationAt: intentCreatedAt,
      mt5PositionId: null,
      mt5OrderId: null,
      mt5EntryDealId: null,
      entryPrice: null,
      plannedRiskAmount: null,
    };
    const intent = await positionsDb.insert(intentFields);
    try {
      await this._recordAudit('execution_intent', 'PENDING', signal, {
        message: 'Durable execution intent recorded before order_send',
        code: 'EXECUTION_INTENT_DURABLE',
        codeName: 'EXECUTION_INTENT_DURABLE',
        volume: riskCheck.lotSize,
        accountInfo,
        details: {
          ...executionContractFields,
          executionIntentToken,
          brokerMagic: EXECUTION_INTENT_MAGIC,
          positionDbId: intent?._id || null,
        },
      });
    } catch (auditError) {
      console.error('[Executor] Failed to audit durable execution intent:', auditError?.message || String(auditError));
    }
    return intent;
  }

  _isAmbiguousOrderSubmissionError(error = null) {
    if (typeof mt5Service.isAmbiguousOrderSubmissionError === 'function') {
      return mt5Service.isAmbiguousOrderSubmissionError(error);
    }
    const code = String(error?.code || '').toUpperCase();
    const method = error?.method || error?.details?.method || null;
    return error?.executionOutcome === 'AMBIGUOUS'
      || (method === 'placeOrder' && [
        'MT5_COMMAND_TIMEOUT',
        'MT5_BRIDGE_EXITED',
        'MT5_BRIDGE_WRITE_FAILED',
        'EPIPE',
        'ECONNRESET',
      ].includes(code));
  }

  async _handleOrderSubmissionFailure({
    error,
    intent,
    signal,
    riskCheck,
    accountInfo,
    accountFields,
    brokerComment,
    tradeComment,
    quotedEntryPrice,
    spreadAtEntry,
  }) {
    const executionIntentToken = intent?.executionIntentToken || brokerComment || null;
    if (error?.orderResult) {
      const result = error.orderResult;
      const failClosed = await this._failClosedAfterLocalPersistenceError({
        stage: 'entry_reconciliation',
        error,
        signal,
        riskCheck,
        result,
        accountInfo,
        accountFields,
        brokerComment,
        tradeComment,
        quotedEntryPrice,
        spreadAtEntry,
        brokerRiskReceipt: riskCheck.brokerRiskReceipt || null,
        postFillProtectionReceipt: null,
        position: intent,
      });
      return {
        ...failClosed,
        executionOutcome: 'SUBMITTED_RECONCILIATION_PENDING',
        outcomeCertainty: 'BROKER_ACCEPTED',
        executionIntentToken,
      };
    }

    if (this._isAmbiguousOrderSubmissionError(error)) {
      const ambiguousAt = new Date();
      const patch = {
        status: 'EXECUTION_INTENT_AMBIGUOUS',
        executionOutcome: 'AMBIGUOUS',
        outcomeCertainty: 'AMBIGUOUS',
        reconciliationStatus: 'PENDING',
        reconciliationCode: 'ORDER_SUBMISSION_OUTCOME_AMBIGUOUS',
        lastReconciliationAt: ambiguousAt,
        orderSubmissionError: error?.message || String(error),
      };
      try {
        await positionsDb.update({ _id: intent._id }, { $set: patch });
      } catch (trackingError) {
        patch.intentUpdateError = trackingError?.message || String(trackingError);
      }
      try {
        await this._recordAudit('order_send', 'PENDING', signal, {
          message: 'order_send transport outcome is ambiguous; durable intent remains blocked for exact recovery',
          code: patch.reconciliationCode,
          codeName: patch.reconciliationCode,
          volume: riskCheck.lotSize,
          accountInfo,
          details: {
            executionIntentToken,
            brokerMagic: EXECUTION_INTENT_MAGIC,
            positionDbId: intent._id,
            error: patch.orderSubmissionError,
            intentUpdateError: patch.intentUpdateError || null,
          },
        });
      } catch (auditError) {
        console.error('[Executor] Failed to audit ambiguous order submission:', auditError?.message || String(auditError));
      }
      return {
        success: false,
        message: 'Order submission outcome is ambiguous; symbol remains blocked pending exact broker recovery',
        trade: null,
        reconciliationPending: true,
        code: patch.reconciliationCode,
        executionOutcome: 'AMBIGUOUS',
        outcomeCertainty: 'AMBIGUOUS',
        orderSendAttempted: true,
        executionIntentToken,
        pendingTracking: {
          positionDbId: intent._id,
          mt5PositionId: null,
          persistenceError: patch.intentUpdateError || null,
        },
      };
    }

    const rejectedPatch = {
      status: 'EXECUTION_INTENT_REJECTED',
      executionOutcome: 'DEFINITE_REJECT',
      outcomeCertainty: 'DEFINITE',
      reconciliationStatus: 'REJECTED',
      reconciliationCode: error?.codeName || error?.code || 'ORDER_SEND_REJECTED',
      orderSubmissionError: error?.message || String(error),
      lastReconciliationAt: new Date(),
    };
    try {
      await positionsDb.update({ _id: intent._id }, { $set: rejectedPatch });
      await positionsDb.remove({ _id: intent._id });
    } catch (cleanupError) {
      rejectedPatch.cleanupError = cleanupError?.message || String(cleanupError);
    }
    try {
      await this._recordAudit('order_send', 'BLOCKED', signal, {
        message: rejectedPatch.orderSubmissionError,
        code: error?.code ?? null,
        codeName: error?.codeName || 'ORDER_SEND_REJECTED',
        volume: riskCheck.lotSize,
        accountInfo,
        details: {
          executionIntentToken,
          positionDbId: intent._id,
          cleanupError: rejectedPatch.cleanupError || null,
          method: error?.method || null,
        },
      });
    } catch (auditError) {
      console.error('[Executor] Failed to audit definite order rejection:', auditError?.message || String(auditError));
    }
    return {
      success: false,
      message: rejectedPatch.orderSubmissionError,
      trade: null,
      executionOutcome: 'DEFINITE_REJECT',
      outcomeCertainty: 'DEFINITE_NOT_SUBMITTED',
      orderSendAttempted: error?.details?.orderSendAttempted !== false,
      executionIntentToken,
      code: rejectedPatch.reconciliationCode,
    };
  }

  async _persistExecutionReconciliationPending({
    signal,
    riskCheck,
    result,
    accountFields,
    brokerComment,
    tradeComment,
    quotedEntryPrice,
    spreadAtEntry,
    reconciliationCode = null,
    reconciliationDetails = null,
    brokerRiskReceipt = null,
    existingPosition = null,
  }) {
    const pendingAt = new Date();
    const mt5PositionId = result.positionId || result.entryDeal?.positionId || null;
    const mt5OrderId = result.orderId || null;
    const entryDeal = result.entryDeal || null;
    const provisionalFilledVolume = Number(entryDeal?.volume ?? result.executedVolume);
    const hasProvisionalFilledVolume = Number.isFinite(provisionalFilledVolume)
      && provisionalFilledVolume > 0;
    const confirmedEntryPrice = Number.isFinite(Number(entryDeal?.price)) && Number(entryDeal.price) > 0
      ? Number(entryDeal.price)
      : null;
    const reconciliation = {
      status: 'PENDING',
      code: reconciliationCode || result.entryReconciliation?.code || 'ENTRY_DEAL_UNAVAILABLE',
      attempts: result.entryReconciliation?.attempts || 0,
      positionId: mt5PositionId,
      orderId: mt5OrderId,
      lastAttemptAt: pendingAt,
      details: reconciliationDetails || result.entryReconciliation || null,
    };
    const executionContractFields = buildExecutionContractFields(signal);
    const pendingFields = {
      ...accountFields,
      symbol: signal.symbol,
      type: signal.signal,
      entryPrice: confirmedEntryPrice,
      requestedEntryPrice: quotedEntryPrice,
      currentPrice: null,
      currentSl: signal.sl,
      currentTp: signal.tp,
      initialSl: signal.sl,
      initialTp: signal.tp,
      finalSl: signal.sl,
      finalTp: signal.tp,
      lotSize: riskCheck.lotSize,
      requestedVolume: Number(riskCheck.lotSize),
      actualFilledVolume: hasProvisionalFilledVolume ? provisionalFilledVolume : null,
      fillVolumeSource: hasProvisionalFilledVolume
        ? 'BROKER_ACCEPTED_PROVISIONAL_PENDING_FINALITY'
        : null,
      strategy: signal.strategy,
      source: signal.source || null,
      symbolCustomId: signal.symbolCustomId || null,
      symbolCustomName: signal.symbolCustomName || null,
      logicName: signal.logicName || null,
      ...executionContractFields,
      executionIntentToken: existingPosition?.executionIntentToken || brokerComment || null,
      brokerMagic: existingPosition?.brokerMagic ?? EXECUTION_INTENT_MAGIC,
      confidence: signal.confidence,
      rawConfidence: signal.rawConfidence ?? signal.confidence,
      reason: signal.reason || null,
      entryReason: signal.entryReason || null,
      setupReason: signal.setupReason || null,
      triggerReason: signal.triggerReason || null,
      setupTimeframe: signal.setupTimeframe || null,
      entryTimeframe: signal.entryTimeframe || null,
      setupCandleTime: signal.setupCandleTime || null,
      entryCandleTime: signal.entryCandleTime || executionContractFields.sourceCandleTime || null,
      breakevenConfig: cloneExecutionValue(
        signal.effectiveBreakeven || signal.effectiveTradeManagement?.breakeven
      ),
      exitPlan: cloneExecutionValue(signal.effectiveExitPlan || signal.exitPlan),
      pendingSignalSnapshot: cloneExecutionValue({
        symbol: signal.symbol,
        signal: signal.signal,
        confidence: signal.confidence,
        rawConfidence: signal.rawConfidence ?? signal.confidence,
        sl: signal.sl,
        tp: signal.tp,
        reason: signal.reason || null,
        indicatorsSnapshot: signal.indicatorsSnapshot || null,
        executionScore: signal.executionScore ?? null,
        executionScoreDetails: signal.executionScoreDetails || null,
        executionPolicy: signal.executionPolicy || null,
        ...executionContractFields,
      }),
      comment: tradeComment,
      mt5PositionId,
      mt5OrderId,
      mt5EntryDealId: entryDeal?.id || null,
      mt5Comment: entryDeal?.comment || brokerComment,
      brokerRetcodeOpen: result.retcode ?? null,
      brokerAcceptanceStatus: result.brokerAcceptanceStatus
        || result.retcodeName
        || null,
      spreadAtEntry,
      slippageEstimate: confirmedEntryPrice === null
        ? null
        : parseFloat((confirmedEntryPrice - Number(quotedEntryPrice)).toFixed(10)),
      plannedRiskAmount: null,
      preFillPlannedRiskAmount: riskCheck.plannedRiskAmount ?? null,
      preFillBrokerRiskReceipt: riskCheck.brokerRiskReceipt || null,
      brokerRiskReceipt,
      status: 'EXECUTION_RECONCILIATION_PENDING',
      executionOwnershipVerified: false,
      executionOutcome: 'SUBMITTED_RECONCILIATION_PENDING',
      outcomeCertainty: 'BROKER_ACCEPTED',
      reconciliationStatus: reconciliation.status,
      reconciliationCode: reconciliation.code,
      reconciliationAttempts: reconciliation.attempts,
      lastReconciliationAt: pendingAt,
      entryReconciliation: reconciliation,
      brokerEntryTime: entryDeal?.time || null,
      openedAt: pendingAt,
    };

    let position = null;
    let persistenceError = null;
    try {
      if (existingPosition?._id) {
        await positionsDb.update({ _id: existingPosition._id }, { $set: pendingFields });
        position = { ...existingPosition, ...pendingFields };
      } else {
        position = await positionsDb.insert(pendingFields);
      }
      const pendingTradeFields = {
        ...pendingFields,
        positionDbId: position._id,
        sl: signal.sl,
        tp: signal.tp,
        exitPrice: null,
        exitReason: null,
        profitLoss: null,
        grossProfitLoss: null,
        profitPips: null,
        closedAt: null,
      };
      const existingTrade = typeof tradesDb.findOne === 'function'
        ? await tradesDb.findOne({ positionDbId: position._id })
        : null;
      if (existingTrade?._id) {
        await tradesDb.update({ _id: existingTrade._id }, { $set: pendingTradeFields });
      } else {
        await tradesDb.insert(pendingTradeFields);
      }
    } catch (error) {
      persistenceError = error?.message || String(error);
    }

    return {
      positionDbId: position?._id || null,
      mt5PositionId,
      reconciliation,
      persistenceError,
    };
  }

  async _failClosedAfterLocalPersistenceError({
    stage,
    error,
    signal,
    riskCheck,
    result,
    accountInfo,
    accountFields,
    brokerComment,
    tradeComment,
    quotedEntryPrice,
    spreadAtEntry,
    brokerRiskReceipt,
    postFillProtectionReceipt,
    position = null,
  }) {
    const failureContracts = {
      entry_reconciliation: {
        code: 'ENTRY_RECONCILIATION_PERSISTENCE_FAILED',
        text: 'Broker order accepted but entry reconciliation tracking failed',
      },
      post_fill_protection: {
        code: 'POST_FILL_PROTECTION_PERSISTENCE_FAILED',
        text: 'Broker order filled but post-fill protection tracking failed',
      },
      post_fill_processing: {
        code: 'POST_FILL_PROCESSING_FAILED',
        text: 'Broker order filled but local post-fill processing failed',
      },
      position: {
        code: 'LOCAL_POSITION_PERSISTENCE_FAILED',
        text: 'Broker order filled but local position persistence failed',
      },
      trade: {
        code: 'LOCAL_TRADE_PERSISTENCE_FAILED',
        text: 'Broker order filled but local trade persistence failed',
      },
    };
    const failureContract = failureContracts[stage] || failureContracts.post_fill_processing;
    const reasonCode = failureContract.code;
    const reasonText = failureContract.text;
    const failureMessage = error?.message || String(error);
    let pendingTracking = null;

    if (position?._id) {
      const pendingAt = new Date();
      const pendingPatch = {
        status: 'EXECUTION_RECONCILIATION_PENDING',
        executionOwnershipVerified: false,
        executionOutcome: 'SUBMITTED_RECONCILIATION_PENDING',
        outcomeCertainty: 'BROKER_ACCEPTED',
        mt5PositionId: result.positionId || result.entryDeal?.positionId || null,
        mt5OrderId: result.orderId || null,
        mt5EntryDealId: result.entryDeal?.id || result.dealId || null,
        mt5Comment: result.entryDeal?.comment || brokerComment || null,
        entryPrice: Number.isFinite(Number(result.entryDeal?.price))
          && Number(result.entryDeal.price) > 0
          ? Number(result.entryDeal.price)
          : null,
        brokerEntryTime: result.entryDeal?.time || null,
        brokerRiskReceipt: brokerRiskReceipt || null,
        postFillProtectionReceipt: postFillProtectionReceipt || null,
        reconciliationStatus: 'PENDING',
        reconciliationCode: reasonCode,
        reconciliationAttempts: 1,
        lastReconciliationAt: pendingAt,
        localPersistenceError: failureMessage,
      };
      let persistenceError = null;
      try {
        await positionsDb.update({ _id: position._id }, { $set: pendingPatch });
        await tradesDb.update({ positionDbId: position._id }, { $set: pendingPatch });
      } catch (trackingError) {
        persistenceError = trackingError?.message || String(trackingError);
      }
      pendingTracking = {
        positionDbId: position._id,
        mt5PositionId: result.positionId || result.entryDeal?.positionId || null,
        reconciliation: {
          status: 'PENDING',
          code: reasonCode,
          attempts: 1,
          details: { stage, failureMessage },
        },
        persistenceError,
      };
    } else {
      try {
        pendingTracking = await this._persistExecutionReconciliationPending({
          signal,
          riskCheck,
          result,
          accountFields,
          brokerComment,
          tradeComment,
          quotedEntryPrice,
          spreadAtEntry,
          reconciliationCode: reasonCode,
          reconciliationDetails: {
            stage,
            failureMessage,
            brokerRiskReceipt,
            postFillProtectionReceipt,
          },
          brokerRiskReceipt,
        });
      } catch (trackingError) {
        pendingTracking = {
          positionDbId: null,
          mt5PositionId: result?.positionId || result?.entryDeal?.positionId || null,
          reconciliation: {
            status: 'PENDING',
            code: reasonCode,
            attempts: 1,
            details: { stage, failureMessage },
          },
          persistenceError: trackingError?.message || String(trackingError),
        };
      }
    }

    // Broker containment is deliberately attempted after the tracking attempt
    // regardless of whether local persistence succeeded or threw.
    const emergencyClose = await emergencyCloseFilledOrder({
      brokerService: mt5Service,
      orderResult: result,
      reasonCode,
      details: {
        stage,
        failureMessage,
        pendingTracking,
      },
    });
    if (pendingTracking?.positionDbId) {
      const emergencyClosePatch = {
        reconciliationEmergencyClose: emergencyClose,
        lastReconciliationAt: new Date(),
      };
      try {
        await positionsDb.update(
          { _id: pendingTracking.positionDbId },
          { $set: emergencyClosePatch }
        );
        await tradesDb.update(
          { positionDbId: pendingTracking.positionDbId },
          { $set: emergencyClosePatch }
        );
      } catch (trackingError) {
        pendingTracking.persistenceError = pendingTracking.persistenceError
          || trackingError?.message
          || String(trackingError);
      }
    }

    const executionContractFields = buildExecutionContractFields(signal);
    const auditDetails = {
      ...executionContractFields,
      stage,
      failureMessage,
      positionDbId: pendingTracking?.positionDbId || null,
      mt5PositionId: result.positionId || result.entryDeal?.positionId || null,
      mt5EntryDealId: result.entryDeal?.id || result.dealId || null,
      orderId: result.orderId || null,
      pendingTracking,
      emergencyClose,
    };
    let executionAuditError = null;
    try {
      await this._recordAudit('post_fill_persistence', 'FAILED', signal, {
        message: `${reasonText}; emergency close ${emergencyClose.succeeded ? 'completed' : 'failed'}`,
        code: reasonCode,
        codeName: reasonCode,
        volume: riskCheck.lotSize,
        accountInfo,
        details: auditDetails,
      });
    } catch (auditError) {
      executionAuditError = auditError?.message || String(auditError);
      console.error('[Executor] Failed to persist post-fill ExecutionAudit:', executionAuditError);
    }
    try {
      await auditService.orderFailed({
        symbol: signal.symbol,
        strategy: signal.strategy,
        module: 'tradeExecutor',
        scope: 'live',
        signal: signal.signal,
        calculatedLot: riskCheck.lotSize,
        status: 'FAILED',
        reasonCode,
        reasonText,
        details: {
          ...auditDetails,
          executionAuditError,
        },
      });
    } catch (auditError) {
      console.error('[Executor] Failed to persist fallback order audit:', auditError?.message || String(auditError));
    }
    try {
      this._broadcastRejection(signal, reasonText, {
        stage: 'post_fill_persistence',
        code: reasonCode,
        codeName: reasonCode,
      });
    } catch (broadcastError) {
      console.error('[Executor] Failed to broadcast post-fill rejection:', broadcastError?.message || String(broadcastError));
    }
    return {
      success: false,
      message: reasonText,
      trade: null,
      reconciliationPending: true,
      code: reasonCode,
      pendingTracking,
      emergencyClose,
      executionAuditError,
      executionOutcome: 'SUBMITTED_RECONCILIATION_PENDING',
      outcomeCertainty: 'BROKER_ACCEPTED',
      orderSendAttempted: true,
      executionIntentToken: position?.executionIntentToken
        || signal?.executionIntentToken
        || brokerComment
        || null,
    };
  }

  /**
   * Execute a trade based on a strategy signal
   * @param {object} signal - { symbol, signal, confidence, sl, tp, reason, indicatorsSnapshot, strategy }
   * @returns {{ success: boolean, message: string, trade: object|null }}
   */
  async executeTrade(signal, { requestedVolume } = {}) {
    let accountInfo = null;
    let accountError = null;
    if (signal?.signal !== 'NONE') {
      try {
        accountInfo = await mt5Service.getAccountInfo();
      } catch (error) {
        accountError = error;
      }
    }
    const { accountKey } = buildTradeAccountFields(accountInfo || {});
    return withAccountEntryLock('live', accountKey,
      () => this._executeTradeUnlocked(signal, { accountInfo, accountError, requestedVolume }));
  }

  async _executeTradeUnlocked(signal, { accountInfo, accountError, requestedVolume }) {
    let executionIntentToken = null;
    try {
      executionIntentToken = resolveExecutionIntentToken(signal);
      signal.executionIntentToken = executionIntentToken;
    } catch (tokenError) {
      return {
        success: false,
        message: tokenError.message,
        trade: null,
        code: tokenError.code,
        executionOutcome: 'DEFINITE_REJECT',
        outcomeCertainty: 'DEFINITE_NOT_SUBMITTED',
        orderSendAttempted: false,
      };
    }
    if (signal.signal === 'NONE') {
      return {
        success: false,
        message: 'No signal to execute',
        trade: null,
        executionOutcome: 'DEFINITE_REJECT',
        outcomeCertainty: 'DEFINITE_NOT_SUBMITTED',
        orderSendAttempted: false,
        executionIntentToken,
      };
    }

    // Once order_send returns a broker identity, every exception until both
    // local records are durable must retain identity and attempt containment.
    let postFillFailureContext = null;
    let orderSendAttempted = false;
    try {
      if (accountError) throw accountError;
      mt5Service.ensureLiveTradingAllowed(accountInfo);
      const accountFields = buildTradeAccountFields(accountInfo, {
        scope: 'live',
        identitySource: 'live_executor',
      });

      const pendingSymbolReconciliation = await this._findPendingSymbolReconciliation(signal.symbol);
      if (pendingSymbolReconciliation) {
        const reasonCode = 'SYMBOL_EXECUTION_RECONCILIATION_PENDING';
        const reasonText = `${signal.symbol} has an unresolved broker execution; new entries are blocked`;
        await this._recordAudit('entry_reconciliation', 'BLOCKED', signal, {
          message: reasonText,
          code: reasonCode,
          codeName: reasonCode,
          accountInfo,
          details: {
            positionDbId: pendingSymbolReconciliation._id || null,
            mt5PositionId: pendingSymbolReconciliation.mt5PositionId || null,
            reconciliationCode: pendingSymbolReconciliation.reconciliationCode || null,
          },
        });
        this._broadcastRejection(signal, reasonText, {
          stage: 'entry_reconciliation',
          code: reasonCode,
          codeName: reasonCode,
        });
        return {
          success: false,
          message: reasonText,
          trade: null,
          reconciliationPending: true,
          code: reasonCode,
          executionOutcome: 'DEFINITE_REJECT',
          outcomeCertainty: 'DEFINITE_NOT_SUBMITTED',
          orderSendAttempted: false,
          executionIntentToken,
        };
      }

      // Get current price for entry
      const priceData = await mt5Service.getPrice(signal.symbol);
      const quotedEntryPrice = signal.signal === 'BUY' ? priceData.ask : priceData.bid;
      signal.entryPrice = quotedEntryPrice;
      if (typeof mt5Service.normalizeProtectivePrices === 'function') {
        const protective = await mt5Service.normalizeProtectivePrices(signal.symbol, signal.sl, signal.tp);
        if (protective?.normalized) {
          signal.sl = protective.sl;
          signal.tp = protective.tp;
        }
      }

      // Validate through risk manager
      let riskCheck = capRequestedVolume(await riskManager.validateTrade(signal, accountInfo), requestedVolume);
      if (!riskCheck.allowed) {
        console.log(`[Executor] Trade rejected for ${signal.symbol}: ${riskCheck.reason}`);
        await this._recordAudit('risk', 'BLOCKED', signal, {
          message: riskCheck.reason,
          code: 'RISK_RULE',
          codeName: 'RISK_RULE',
          volume: riskCheck.lotSize || null,
          accountInfo,
          details: { riskCheck },
        });

        // Broadcast rejection via WebSocket
        this._broadcastRejection(signal, riskCheck.reason, {
          stage: 'risk',
          code: 'RISK_RULE',
          codeName: 'RISK_RULE',
        });

        return {
          success: false,
          message: riskCheck.reason,
          trade: null,
          code: riskCheck.reasonCode || 'RISK_RULE',
          executionOutcome: 'DEFINITE_REJECT',
          outcomeCertainty: 'DEFINITE_NOT_SUBMITTED',
          orderSendAttempted: false,
          executionIntentToken,
        };
      }

      if (riskCheck.overrideApplied && riskCheck.auditMessage) {
        await this._recordAudit('risk', 'INFO', signal, {
          message: riskCheck.auditMessage,
          code: 'AGGRESSIVE_MIN_LOT',
          codeName: 'AGGRESSIVE_MIN_LOT',
          volume: riskCheck.lotSize,
          accountInfo,
          details: { riskCheck },
        });
      }

      signal.executionScore = riskCheck.executionScore ?? signal.executionScore ?? null;
      signal.executionScoreDetails = riskCheck.executionScoreDetails || signal.executionScoreDetails || null;
      signal.executionPolicy = riskCheck.executionPolicy || signal.executionPolicy || null;

      const descriptiveBrokerComment = buildBrokerComment(signal, 'QM');
      const brokerComment = executionIntentToken;
      const tradeComment = buildTradeComment(signal, descriptiveBrokerComment);
      const preflight = await mt5Service.preflightOrder(
        signal.symbol,
        signal.signal,
        riskCheck.lotSize,
        signal.sl,
        signal.tp,
        brokerComment,
        { accountInfo, maxLoss: riskCheck.maxEntryLoss ?? riskCheck.plannedRiskAmount }
      );
      if (!mt5Service.isOrderAllowed(preflight)) {
        const preflightMessage = mt5Service.getPreflightMessage(preflight);
        await this._recordAudit('preflight', 'BLOCKED', signal, {
          message: preflightMessage,
          code: preflight.retcode,
          codeName: preflight.retcodeName,
          volume: riskCheck.lotSize,
          accountInfo,
          details: preflight,
        });
        auditService.preflightRejected({
          symbol: signal.symbol,
          strategy: signal.strategy,
          module: 'tradeExecutor',
          scope: 'live',
          signal: signal.signal,
          calculatedLot: riskCheck.lotSize,
          mt5Retcode: preflight.retcode,
          preflightMessage,
          reasonCode: preflight.retcodeName || 'PREFLIGHT_REJECTED',
          reasonText: preflightMessage,
          details: preflight,
        });
        this._broadcastRejection(signal, preflightMessage, {
          stage: 'preflight',
          code: preflight.retcode,
          codeName: preflight.retcodeName,
        });
        return {
          success: false,
          message: preflightMessage,
          trade: null,
          executionOutcome: 'DEFINITE_REJECT',
          outcomeCertainty: 'DEFINITE_NOT_SUBMITTED',
          orderSendAttempted: false,
          executionIntentToken,
        };
      }

      riskCheck = applyApprovedEntry(signal, riskCheck, preflight);
      let brokerInventory = null;
      try {
        brokerInventory = await this._checkPreSendBrokerInventory(signal);
      } catch (inventoryError) {
        const reasonCode = inventoryError.code || 'BROKER_INVENTORY_UNAVAILABLE';
        const reasonText = inventoryError.message;
        await this._recordAudit('pre_send_inventory', 'BLOCKED', signal, {
          message: reasonText,
          code: reasonCode,
          codeName: reasonCode,
          volume: riskCheck.lotSize,
          accountInfo,
          details: { brokerInventory: null },
        });
        return {
          success: false,
          message: reasonText,
          trade: null,
          code: reasonCode,
          executionOutcome: 'DEFINITE_REJECT',
          outcomeCertainty: 'DEFINITE_NOT_SUBMITTED',
          orderSendAttempted: false,
          executionIntentToken,
        };
      }
      if (!brokerInventory.allowed) {
        const reasonText = `${signal.symbol} broker inventory is not flat; automated order is blocked`;
        await this._recordAudit('pre_send_inventory', 'BLOCKED', signal, {
          message: reasonText,
          code: brokerInventory.code,
          codeName: brokerInventory.code,
          volume: riskCheck.lotSize,
          accountInfo,
          details: { brokerInventory },
        });
        this._broadcastRejection(signal, reasonText, {
          stage: 'pre_send_inventory',
          code: brokerInventory.code,
          codeName: brokerInventory.code,
        });
        return {
          success: false,
          message: reasonText,
          trade: null,
          code: brokerInventory.code,
          brokerInventory,
          executionOutcome: 'DEFINITE_REJECT',
          outcomeCertainty: 'DEFINITE_NOT_SUBMITTED',
          orderSendAttempted: false,
          executionIntentToken,
        };
      }

      let executionIntent = null;
      try {
        executionIntent = await this._createExecutionIntent({
          signal,
          riskCheck,
          accountInfo,
          accountFields,
          executionIntentToken,
          quotedEntryPrice,
          tradeComment,
          brokerSymbol: brokerInventory.brokerSymbol,
          entryAuthorization: preflight.entryAuthorization,
        });
      } catch (intentError) {
        const reasonCode = 'EXECUTION_INTENT_PERSISTENCE_FAILED';
        const reasonText = 'Order not sent because the durable execution intent could not be persisted';
        try {
          await this._recordAudit('execution_intent', 'BLOCKED', signal, {
            message: reasonText,
            code: reasonCode,
            codeName: reasonCode,
            volume: riskCheck.lotSize,
            accountInfo,
            details: { error: intentError?.message || String(intentError) },
          });
        } catch (_) {}
        return {
          success: false,
          message: reasonText,
          trade: null,
          code: reasonCode,
          executionOutcome: 'DEFINITE_REJECT',
          outcomeCertainty: 'DEFINITE_NOT_SUBMITTED',
          orderSendAttempted: false,
          executionIntentToken,
        };
      }

      // Execute on MT5
      let result = null;
      try {
        orderSendAttempted = true;
        result = await mt5Service.placeOrder(
          signal.symbol,
          signal.signal,
          riskCheck.lotSize,
          signal.sl,
          signal.tp,
          brokerComment,
          { accountInfo, preflight }
        );
      } catch (orderError) {
        return await this._handleOrderSubmissionFailure({
          error: orderError,
          intent: executionIntent,
          signal,
          riskCheck,
          accountInfo,
          accountFields,
          brokerComment,
          tradeComment,
          quotedEntryPrice,
          spreadAtEntry: Number.isFinite(Number(priceData.ask)) && Number.isFinite(Number(priceData.bid))
            ? Math.abs(Number(priceData.ask) - Number(priceData.bid))
            : null,
        });
      }
      const failClosedSpreadAtEntry = Number.isFinite(Number(priceData.ask))
        && Number.isFinite(Number(priceData.bid))
        ? Math.abs(Number(priceData.ask) - Number(priceData.bid))
        : null;
      postFillFailureContext = {
        stage: 'entry_reconciliation',
        signal,
        riskCheck,
        result,
        accountInfo,
        accountFields,
        brokerComment,
        tradeComment,
        quotedEntryPrice,
        spreadAtEntry: failClosedSpreadAtEntry,
        brokerRiskReceipt: riskCheck.brokerRiskReceipt || null,
        postFillProtectionReceipt: null,
        position: executionIntent,
      };

      const brokerAcceptanceStatus = String(
        result.brokerAcceptanceStatus || result.retcodeName || ''
      ).toUpperCase();
      const partialAcceptance = Number(result.retcode) === 10010
        || brokerAcceptanceStatus === 'DONE_PARTIAL';
      const placedAcceptance = Number(result.retcode) === 10008
        || brokerAcceptanceStatus === 'PLACED';
      const exactFilledVolume = Number(result.entryDeal?.volume ?? result.executedVolume);
      const hasExactFilledVolume = Number.isFinite(exactFilledVolume) && exactFilledVolume > 0;
      const doneAcceptance = Number(result.retcode) === 10009
        || brokerAcceptanceStatus === 'DONE';
      const brokerReportedDoneVolume = Number(
        result.volume ?? result.requestedVolume
      );
      const doneVolumeTolerance = hasExactFilledVolume && Number.isFinite(brokerReportedDoneVolume)
        ? Math.max(1e-8, Math.max(exactFilledVolume, brokerReportedDoneVolume) * 1e-6)
        : null;
      const doneEntryVolumeIncomplete = doneAcceptance
        && Number.isFinite(brokerReportedDoneVolume)
        && brokerReportedDoneVolume > 0
        && (
          !hasExactFilledVolume
          || Math.abs(exactFilledVolume - brokerReportedDoneVolume) > doneVolumeTolerance
        );
      const requiresAcceptedOrderFinality = partialAcceptance
        || placedAcceptance
        || doneEntryVolumeIncomplete;
      const hasConfirmedEntryDeal = Boolean(
        result.entryDeal
        && Number.isFinite(Number(result.entryDeal.price))
        && Number(result.entryDeal.price) > 0
        && (!partialAcceptance || hasExactFilledVolume)
      );
      if (requiresAcceptedOrderFinality) {
        const reasonText = doneEntryVolumeIncomplete
          ? 'Broker DONE fill evidence is incomplete; entry remains blocked until exact position/deal volume is reconciled'
          : 'Broker accepted a placed/partial order; entry remains blocked until the exact remainder is cancelled and final position/deal volume is reconciled';
        const spreadAtEntry = failClosedSpreadAtEntry;
        const pendingTracking = await this._persistExecutionReconciliationPending({
          signal,
          riskCheck,
          result,
          accountFields,
          brokerComment,
          tradeComment,
          quotedEntryPrice,
          spreadAtEntry,
          reconciliationCode: doneEntryVolumeIncomplete
            ? 'BROKER_DONE_FILL_VOLUME_PENDING'
            : 'BROKER_ACCEPTED_ORDER_FINALITY_PENDING',
          reconciliationDetails: {
            brokerAcceptanceStatus,
            brokerRetcode: result.retcode ?? null,
            provisionalEntryDeal: result.entryDeal || null,
            provisionalExecutedVolume: hasExactFilledVolume ? exactFilledVolume : null,
            brokerReportedDoneVolume: Number.isFinite(brokerReportedDoneVolume)
              ? brokerReportedDoneVolume
              : null,
          },
          existingPosition: executionIntent,
        });

        let orderRemainderReceipt;
        if (!result.orderId) {
          orderRemainderReceipt = {
            orderId: null,
            checked: false,
            activeBeforeCancel: false,
            cancellationAttempted: false,
            cancellationResult: null,
            activeAfterCancel: false,
            cleared: false,
            error: 'Broker accepted status did not provide an exact order id',
            errorCode: 'ENTRY_ORDER_ID_UNAVAILABLE',
          };
        } else {
          try {
            if (typeof positionMonitor._containExactOrderRemainder !== 'function') {
              throw new Error('Exact order remainder containment is unavailable');
            }
            orderRemainderReceipt = preflight.entryAuthorization
              ? await positionMonitor._containExactOrderRemainder(result.orderId, preflight.entryAuthorization)
              : await positionMonitor._containExactOrderRemainder(result.orderId);
          } catch (error) {
            orderRemainderReceipt = {
              orderId: String(result.orderId),
              checked: false,
              activeBeforeCancel: false,
              cancellationAttempted: false,
              cancellationResult: null,
              activeAfterCancel: false,
              cleared: false,
              error: error?.message || String(error),
              errorCode: error?.code || null,
            };
          }
        }

        const finalityCode = doneEntryVolumeIncomplete && orderRemainderReceipt.cleared
          ? 'BROKER_DONE_FILL_VOLUME_PENDING'
          : !result.orderId
          ? 'ENTRY_ORDER_ID_UNAVAILABLE'
            : orderRemainderReceipt.cleared
              ? 'BROKER_ACCEPTED_ORDER_FINALITY_PENDING'
              : typeof positionMonitor._getOrderRemainderReasonCode === 'function'
                ? positionMonitor._getOrderRemainderReasonCode(orderRemainderReceipt)
                : 'ENTRY_ORDER_REMAINDER_UNVERIFIED';
        let finalityPersistenceError = pendingTracking.persistenceError || null;
        if (pendingTracking.positionDbId) {
          const finalityPatch = {
            brokerAcceptanceStatus,
            brokerRetcodeOpen: result.retcode ?? null,
            reconciliationCode: finalityCode,
            orderRemainderReceipt,
            lastReconciliationAt: new Date(),
          };
          try {
            await positionsDb.update(
              { _id: pendingTracking.positionDbId },
              { $set: finalityPatch }
            );
            await tradesDb.update(
              { positionDbId: pendingTracking.positionDbId },
              { $set: finalityPatch }
            );
          } catch (error) {
            finalityPersistenceError = error?.message || String(error);
          }
        }

        if (finalityPersistenceError) {
          const persistenceError = new Error(finalityPersistenceError);
          return await this._failClosedAfterLocalPersistenceError({
            stage: 'entry_reconciliation',
            error: persistenceError,
            signal,
            riskCheck,
            result,
            accountInfo,
            accountFields,
            brokerComment,
            tradeComment,
            quotedEntryPrice,
            spreadAtEntry,
            brokerRiskReceipt: riskCheck.brokerRiskReceipt || null,
            postFillProtectionReceipt: null,
            position: executionIntent,
          });
        }

        try {
          await this._recordAudit('entry_order_finality', 'PENDING', signal, {
            message: reasonText,
            code: finalityCode,
            codeName: finalityCode,
            volume: riskCheck.lotSize,
            accountInfo,
            details: {
              brokerAcceptanceStatus,
              brokerRetcode: result.retcode ?? null,
              pendingTracking,
              orderRemainderReceipt,
            },
          });
        } catch (auditError) {
          console.error('[Executor] Failed to audit accepted order finality:', auditError?.message || String(auditError));
        }
        try {
          await auditService.orderFailed({
            symbol: signal.symbol,
            strategy: signal.strategy,
            module: 'tradeExecutor',
            scope: 'live',
            signal: signal.signal,
            calculatedLot: riskCheck.lotSize,
            status: 'PENDING',
            reasonCode: finalityCode,
            reasonText,
            details: { pendingTracking, orderRemainderReceipt },
          });
        } catch (auditError) {
          console.error('[Executor] Failed to persist accepted order finality audit:', auditError?.message || String(auditError));
        }
        return {
          success: false,
          message: reasonText,
          trade: null,
          reconciliationPending: true,
          code: finalityCode,
          pendingTracking,
          orderRemainderReceipt,
          executionOutcome: 'SUBMITTED_RECONCILIATION_PENDING',
          outcomeCertainty: 'BROKER_ACCEPTED',
          orderSendAttempted: true,
          executionIntentToken,
        };
      }
      if (preflight.entryAuthorization && hasConfirmedEntryDeal && result.entryProtection?.passed !== true) {
        const code = result.entryProtection?.code || 'ENTRY_POSITION_PROTECTION_UNVERIFIED';
        const pendingTracking = await this._persistExecutionReconciliationPending({
          ...postFillFailureContext, existingPosition: executionIntent, reconciliationCode: code,
        });
        let emergencyClose = null;
        if (!pendingTracking.persistenceError) {
          try {
            emergencyClose = await containConfirmedProtectionBreach({
              store: positionsDb, localId: pendingTracking.positionDbId, brokerService: mt5Service,
              orderResult: result, reasonCode: code,
            });
          } catch (error) {
            console.error('[Executor] Post-fill containment remains pending:', error.message);
          }
        }
        return { success: false, reconciliationPending: true, code, pendingTracking, emergencyClose,
          executionOutcome: 'SUBMITTED_RECONCILIATION_PENDING', outcomeCertainty: 'BROKER_ACCEPTED',
          orderSendAttempted: true, executionIntentToken };
      }
      if (!hasConfirmedEntryDeal) {
        const reasonCode = result.entryReconciliation?.code || 'ENTRY_DEAL_UNAVAILABLE';
        const reasonText = 'Broker entry fill could not be reconciled; refusing order-result or quote fallback';
        const spreadAtEntry = Number.isFinite(Number(priceData.ask)) && Number.isFinite(Number(priceData.bid))
          ? Math.abs(Number(priceData.ask) - Number(priceData.bid))
          : null;
        const pendingTracking = await this._persistExecutionReconciliationPending({
          signal,
          riskCheck,
          result,
          accountFields,
          brokerComment,
          tradeComment,
          quotedEntryPrice,
          spreadAtEntry,
          existingPosition: executionIntent,
        });
        const emergencyClose = await emergencyCloseFilledOrder({
          brokerService: mt5Service,
          orderResult: result,
          reasonCode,
          details: {
            entryReconciliation: result.entryReconciliation || null,
            pendingTracking,
          },
        });
        if (pendingTracking.positionDbId) {
          const emergencyClosePatch = {
            reconciliationEmergencyClose: emergencyClose,
            lastReconciliationAt: new Date(),
          };
          await positionsDb.update(
            { _id: pendingTracking.positionDbId },
            { $set: emergencyClosePatch }
          );
          await tradesDb.update(
            { positionDbId: pendingTracking.positionDbId },
            { $set: emergencyClosePatch }
          );
        }
        await this._recordAudit(
          'entry_reconciliation',
          emergencyClose.succeeded ? 'PENDING' : 'FAILED',
          signal,
          {
            message: `${reasonText}; emergency close ${emergencyClose.succeeded ? 'completed' : 'failed'}`,
            code: reasonCode,
            codeName: reasonCode,
            volume: riskCheck.lotSize,
            accountInfo,
            details: {
              entryReconciliation: result.entryReconciliation || null,
              pendingTracking,
              emergencyClose,
            },
          }
        );
        auditService.orderFailed({
          symbol: signal.symbol,
          strategy: signal.strategy,
          module: 'tradeExecutor',
          scope: 'live',
          signal: signal.signal,
          calculatedLot: riskCheck.lotSize,
          status: emergencyClose.succeeded ? 'PENDING' : 'FAILED',
          reasonCode,
          reasonText,
          details: {
            entryReconciliation: result.entryReconciliation || null,
            pendingTracking,
            emergencyClose,
          },
        });
        this._broadcastRejection(signal, reasonText, {
          stage: 'entry_reconciliation',
          code: reasonCode,
          codeName: reasonCode,
        });
        return {
          success: false,
          message: reasonText,
          trade: null,
          reconciliationPending: true,
          entryReconciliation: result.entryReconciliation || null,
          pendingTracking,
          emergencyClose,
          executionOutcome: 'SUBMITTED_RECONCILIATION_PENDING',
          outcomeCertainty: 'BROKER_ACCEPTED',
          orderSendAttempted: true,
          executionIntentToken,
        };
      }

      // Calculate ATR for trailing stop tracking
      const atrAtEntry = signal.indicatorsSnapshot?.atr || 0;
      const requestedLotSize = Number(riskCheck.lotSize);
      const actualFilledVolume = hasExactFilledVolume ? exactFilledVolume : requestedLotSize;
      riskCheck = {
        ...riskCheck,
        requestedLotSize,
        lotSize: actualFilledVolume,
        actualFilledVolume,
        fillVolumeSource: hasExactFilledVolume ? 'EXACT_ENTRY_DEALS' : 'LEGACY_REQUESTED_VOLUME',
      };
      postFillFailureContext.riskCheck = riskCheck;
      const executedEntryPrice = Number(result.entryDeal.price);
      const openedAt = new Date();
      const brokerEntryTime = result.entryDeal?.time || null;
      const mt5PositionId = result.positionId || result.entryDeal?.positionId || null;
      const mt5EntryDealId = result.entryDeal?.id || result.dealId || null;
      const mt5Comment = result.entryDeal?.comment || brokerComment;
      const entryCommission = Number(result.entryDeal?.commission) || 0;
      const entrySwap = Number(result.entryDeal?.swap) || 0;
      const entryFee = Number(result.entryDeal?.fee) || 0;
      const postFillGeometry = validateProtectiveGeometry({
        side: signal.signal,
        entryPrice: executedEntryPrice,
        sl: signal.sl,
        tp: signal.tp,
      });
      let brokerRiskReceipt = riskCheck.brokerNativeRiskRequired
        ? null
        : (riskCheck.brokerRiskReceipt || null);
      let brokerRiskReceiptError = null;
      if (riskCheck.brokerNativeRiskRequired && postFillGeometry.valid) {
        try {
          brokerRiskReceipt = await riskManager.buildExactBrokerRiskReceipt(
            { ...signal, entryPrice: executedEntryPrice },
            riskCheck.lotSize,
            mt5Service
          );
        } catch (error) {
          brokerRiskReceiptError = error?.message || String(error);
        }
      }
      const preFillRiskAmount = Number(
        preflight.entryAuthorization?.expectedLossAmount ?? riskCheck.brokerRiskReceipt?.expectedLossAmount ?? riskCheck.plannedRiskAmount
      );
      const postFillRiskAmount = Number(result.entryProtection?.expectedLossAmount ?? brokerRiskReceipt?.expectedLossAmount);
      const postFillProtectionReceipt = riskCheck.brokerNativeRiskRequired
        ? buildPostFillProtectionReceipt({
            side: signal.signal,
            plannedEntryPrice: quotedEntryPrice,
            executedEntryPrice,
            sl: signal.sl,
            tp: signal.tp,
            plannedRiskAmount: preFillRiskAmount,
            actualRiskAmount: postFillRiskAmount,
          })
        : null;
      postFillFailureContext = {
        ...postFillFailureContext,
        stage: 'post_fill_protection',
        brokerRiskReceipt,
        postFillProtectionReceipt,
      };
      if (
        !postFillGeometry.valid
        || (
          riskCheck.brokerNativeRiskRequired
          && (!brokerRiskReceipt || !postFillProtectionReceipt?.passed)
        )
      ) {
        const reasonCode = !postFillGeometry.valid
          ? postFillGeometry.reasonCode
          : !brokerRiskReceipt
            ? auditService.REASON.BROKER_RISK_RECEIPT_UNAVAILABLE
            : postFillProtectionReceipt.reasonCode;
        const reasonText = !postFillGeometry.valid
          ? postFillGeometry.reason
          : !brokerRiskReceipt
            ? 'Post-fill broker-native risk receipt is unavailable'
            : `Post-fill protection/risk drift exceeded ${(postFillProtectionReceipt.tolerancePct * 100).toFixed(1)}% tolerance`;
        const spreadAtEntry = Number.isFinite(Number(priceData.ask)) && Number.isFinite(Number(priceData.bid))
          ? Math.abs(Number(priceData.ask) - Number(priceData.bid))
          : null;
        const pendingTracking = await this._persistExecutionReconciliationPending({
          signal,
          riskCheck,
          result,
          accountFields,
          brokerComment,
          tradeComment,
          quotedEntryPrice,
          spreadAtEntry,
          reconciliationCode: reasonCode,
          reconciliationDetails: {
            preFillBrokerRiskReceipt: riskCheck.brokerRiskReceipt || null,
            brokerRiskReceipt,
            brokerRiskReceiptError,
            postFillProtectionReceipt,
          },
          brokerRiskReceipt,
          existingPosition: executionIntent,
        });
        const emergencyClose = await emergencyCloseFilledOrder({
          brokerService: mt5Service,
          orderResult: result,
          reasonCode,
          details: {
            postFillGeometry,
            brokerRiskReceipt,
            brokerRiskReceiptError,
            postFillProtectionReceipt,
            pendingTracking,
          },
        });
        if (pendingTracking.positionDbId) {
          const emergencyClosePatch = {
            reconciliationEmergencyClose: emergencyClose,
            lastReconciliationAt: new Date(),
          };
          await positionsDb.update(
            { _id: pendingTracking.positionDbId },
            { $set: emergencyClosePatch }
          );
          await tradesDb.update(
            { positionDbId: pendingTracking.positionDbId },
            { $set: emergencyClosePatch }
          );
        }
        await this._recordAudit('post_fill_protection', emergencyClose.succeeded ? 'BLOCKED' : 'FAILED', signal, {
          message: `${reasonText}; emergency close ${emergencyClose.succeeded ? 'completed' : 'failed'}`,
          code: reasonCode,
          codeName: reasonCode,
          volume: riskCheck.lotSize,
          accountInfo,
          details: {
            postFillGeometry,
            brokerRiskReceipt,
            brokerRiskReceiptError,
            postFillProtectionReceipt,
            pendingTracking,
            emergencyClose,
          },
        });
        auditService.orderFailed({
          symbol: signal.symbol,
          strategy: signal.strategy,
          module: 'tradeExecutor',
          scope: 'live',
          signal: signal.signal,
          calculatedLot: riskCheck.lotSize,
          reasonCode,
          reasonText,
          details: {
            postFillGeometry,
            brokerRiskReceipt,
            brokerRiskReceiptError,
            postFillProtectionReceipt,
            pendingTracking,
            emergencyClose,
          },
        });
        this._broadcastRejection(signal, reasonText, {
          stage: 'post_fill_protection',
          code: reasonCode,
          codeName: reasonCode,
        });
        return {
          success: false,
          message: reasonText,
          trade: null,
          reconciliationPending: true,
          postFillProtectionReceipt,
          pendingTracking,
          emergencyClose,
          executionOutcome: 'SUBMITTED_RECONCILIATION_PENDING',
          outcomeCertainty: 'BROKER_ACCEPTED',
          orderSendAttempted: true,
          executionIntentToken,
        };
      }
      postFillFailureContext.stage = 'post_fill_processing';
      const requestedPlannedRiskAmount = Number(riskCheck.plannedRiskAmount);
      const fillRatio = Number.isFinite(requestedLotSize) && requestedLotSize > 0
        ? actualFilledVolume / requestedLotSize
        : 1;
      const plannedRiskAmount = Number.isFinite(postFillRiskAmount)
        ? postFillRiskAmount
        : Number.isFinite(requestedPlannedRiskAmount)
          ? requestedPlannedRiskAmount * fillRatio
          : riskCheck.plannedRiskAmount;
      const activeProfile = await RiskProfile.getActive();
      const activeRiskProfileFields = buildActiveRiskProfileFields(activeProfile);
      const strategyRecord = null; // legacy Strategy records removed; SymbolCustom names never matched one
      const breakevenConfig = signal.effectiveBreakeven
        || signal.effectiveTradeManagement?.breakeven
        || breakevenService.resolveEffectiveBreakeven(activeProfile, strategyRecord);
      const exitPlan = signal.effectiveExitPlan
        || breakevenService.resolveEffectiveExitPlan(
          activeProfile,
          strategyRecord,
          signal.exitPlan || null
        );
      const managedPositionState = buildManagedPositionState({
        signal,
        lotSize: riskCheck.lotSize,
        entryPrice: executedEntryPrice,
        breakevenConfig,
        exitPlan,
        plannedRiskAmount,
      });
      const openCapture = buildOpenTradeCapture(signal, managedPositionState);
      const playbookTradeFields = buildSignalPlaybookTradeFields(signal);
      const executionContractFields = buildExecutionContractFields(signal);
      const spreadAtEntry = Number.isFinite(Number(priceData.ask)) && Number.isFinite(Number(priceData.bid))
        ? Math.abs(Number(priceData.ask) - Number(priceData.bid))
        : null;
      const slippageEstimate = Number.isFinite(Number(executedEntryPrice)) && Number.isFinite(Number(quotedEntryPrice))
        ? parseFloat((Number(executedEntryPrice) - Number(quotedEntryPrice)).toFixed(10))
        : null;

      // Save position to local DB. A broker fill without durable local tracking
      // is fail-closed below; it must never fall through to the generic catch.
      const positionRecord = {
        ...accountFields,
        symbol: signal.symbol,
        type: signal.signal,
        entryPrice: executedEntryPrice,
        currentSl: signal.sl,
        currentTp: signal.tp,
        lotSize: riskCheck.lotSize,
        requestedVolume: requestedLotSize,
        actualFilledVolume,
        fillVolumeSource: riskCheck.fillVolumeSource,
        mt5PositionId,
        mt5OrderId: result.orderId || null,
        mt5EntryDealId,
        mt5Comment,
        executionIntentToken,
        brokerMagic: executionIntent?.brokerMagic ?? EXECUTION_INTENT_MAGIC,
        strategy: signal.strategy,
        source: signal.source || null,
        symbolCustomId: signal.symbolCustomId || null,
        symbolCustomName: signal.symbolCustomName || null,
        logicName: signal.logicName || null,
        ...executionContractFields,
        ...activeRiskProfileFields,
        comment: tradeComment,
        confidence: signal.confidence,
        rawConfidence: signal.rawConfidence ?? signal.confidence,
        reason: openCapture.signalReason || signal.reason,
        atrAtEntry,
        ...managedPositionState,
        ...openCapture,
        ...playbookTradeFields,
        requestedEntryPrice: quotedEntryPrice,
        spreadAtEntry,
        slippageEstimate,
        brokerRetcodeOpen: result.retcode ?? null,
        sizingMethod: riskCheck.sizingMethod || null,
        preFillBrokerRiskReceipt: riskCheck.brokerRiskReceipt || null,
        brokerRiskReceipt,
        postFillProtectionReceipt,
        actualRiskAmount: postFillRiskAmount,
        indicatorsSnapshot: openCapture.indicatorsSnapshot,
        brokerEntryTime,
        openedAt,
        status: 'EXECUTION_RECONCILIATION_PENDING',
        executionOwnershipVerified: false,
        executionOutcome: 'SUBMITTED_RECONCILIATION_PENDING',
        outcomeCertainty: 'BROKER_ACCEPTED',
        reconciliationStatus: 'PENDING',
        reconciliationCode: 'LOCAL_TRADE_PERSISTENCE_PENDING',
        lastReconciliationAt: new Date(),
      };
      let position = null;
      try {
        await positionsDb.update(
          { _id: executionIntent._id },
          { $set: positionRecord }
        );
        position = { ...executionIntent, ...positionRecord };
        postFillFailureContext.position = position;
      } catch (persistenceError) {
        return await this._failClosedAfterLocalPersistenceError({
          stage: 'position',
          error: persistenceError,
          signal,
          riskCheck,
          result,
          accountInfo,
          accountFields,
          brokerComment,
          tradeComment,
          quotedEntryPrice,
          spreadAtEntry,
          brokerRiskReceipt,
          postFillProtectionReceipt,
          position: executionIntent,
        });
      }

      // Save to trade log
      const tradeRecord = {
        ...accountFields,
        symbol: signal.symbol,
        type: signal.signal,
        entryPrice: executedEntryPrice,
        sl: signal.sl,
        tp: signal.tp,
        lotSize: riskCheck.lotSize,
        requestedVolume: requestedLotSize,
        actualFilledVolume,
        fillVolumeSource: riskCheck.fillVolumeSource,
        strategy: signal.strategy,
        source: signal.source || null,
        symbolCustomId: signal.symbolCustomId || null,
        symbolCustomName: signal.symbolCustomName || null,
        logicName: signal.logicName || null,
        ...executionContractFields,
        ...activeRiskProfileFields,
        confidence: signal.confidence,
        rawConfidence: signal.rawConfidence ?? signal.confidence,
        reason: openCapture.signalReason || signal.reason,
        entryReason: openCapture.entryReason,
        setupReason: openCapture.setupReason,
        triggerReason: openCapture.triggerReason,
        breakevenConfig,
        exitPlan,
        executionPolicy: signal.executionPolicy || null,
        executionScore: managedPositionState.executionScore,
        executionScoreDetails: managedPositionState.executionScoreDetails,
        plannedRiskAmount: managedPositionState.plannedRiskAmount,
        targetRMultiple: managedPositionState.targetRMultiple,
        atrAtEntry,
        exitPlanSnapshot: managedPositionState.exitPlanSnapshot,
        managementEvents: managedPositionState.managementEvents,
        setupTimeframe: managedPositionState.setupTimeframe,
        entryTimeframe: managedPositionState.entryTimeframe,
        setupCandleTime: managedPositionState.setupCandleTime,
        entryCandleTime: managedPositionState.entryCandleTime,
        ...playbookTradeFields,
        initialSl: openCapture.initialSl,
        initialTp: openCapture.initialTp,
        finalSl: openCapture.finalSl,
        finalTp: openCapture.finalTp,
        requestedEntryPrice: quotedEntryPrice,
        spreadAtEntry,
        slippageEstimate,
        brokerRetcodeOpen: result.retcode ?? null,
        sizingMethod: riskCheck.sizingMethod || null,
        preFillBrokerRiskReceipt: riskCheck.brokerRiskReceipt || null,
        brokerRiskReceipt,
        postFillProtectionReceipt,
        actualRiskAmount: postFillRiskAmount,
        indicatorsSnapshot: openCapture.indicatorsSnapshot,
        commission: entryCommission,
        swap: entrySwap,
        fee: entryFee,
        mt5PositionId,
        mt5OrderId: result.orderId || null,
        mt5EntryDealId,
        mt5Comment,
        executionIntentToken,
        brokerMagic: executionIntent?.brokerMagic ?? EXECUTION_INTENT_MAGIC,
        brokerEntryTime,
        comment: tradeComment,
        positionDbId: position._id,
        status: 'OPEN',
        executionOwnershipVerified: false,
        openedAt,
        closedAt: null,
        exitPrice: null,
        exitReason: null,
        profitLoss: null,
        profitPips: null,
      };
      let trade = null;
      try {
        trade = await tradesDb.insert(tradeRecord);
      } catch (persistenceError) {
        return await this._failClosedAfterLocalPersistenceError({
          stage: 'trade',
          error: persistenceError,
          signal,
          riskCheck,
          result,
          accountInfo,
          accountFields,
          brokerComment,
          tradeComment,
          quotedEntryPrice,
          spreadAtEntry,
          brokerRiskReceipt,
          postFillProtectionReceipt,
          position,
        });
      }
      try {
        const openPatch = {
          status: 'OPEN',
          executionOutcome: 'SUBMITTED',
          outcomeCertainty: 'BROKER_ACCEPTED',
          reconciliationStatus: 'CONFIRMED',
          reconciliationCode: null,
          lastReconciliationAt: new Date(),
        };
        await positionsDb.update({ _id: position._id }, { $set: openPatch });
        position = { ...position, ...openPatch };
      } catch (persistenceError) {
        return await this._failClosedAfterLocalPersistenceError({
          stage: 'position',
          error: persistenceError,
          signal,
          riskCheck,
          result,
          accountInfo,
          accountFields,
          brokerComment,
          tradeComment,
          quotedEntryPrice,
          spreadAtEntry,
          brokerRiskReceipt,
          postFillProtectionReceipt,
          position,
        });
      }
      postFillFailureContext = null;

      console.log(
        `[Executor] Trade executed: ${signal.signal} ${riskCheck.lotSize} ${signal.symbol} @ ${executedEntryPrice} | SL: ${signal.sl} TP: ${signal.tp}`
      );

      const postOpenSideEffectErrors = [];
      try {
        await auditService.orderOpened({
          symbol: signal.symbol,
          strategy: signal.strategy,
          module: 'tradeExecutor',
          scope: 'live',
          signal: signal.signal,
          calculatedLot: riskCheck.lotSize,
          price: executedEntryPrice,
          sl: signal.sl,
          tp: signal.tp,
          positionDbId: position._id,
          tradeLogId: trade?._id || null,
          setupTimeframe: managedPositionState.setupTimeframe,
          entryTimeframe: managedPositionState.entryTimeframe,
          setupCandleTime: managedPositionState.setupCandleTime,
          entryCandleTime: managedPositionState.entryCandleTime,
          reasonText: `Opened ${signal.signal} ${riskCheck.lotSize} ${signal.symbol} @ ${executedEntryPrice}`,
          details: {
            ...executionContractFields,
            ...activeRiskProfileFields,
            positionDbId: position._id,
            tradeLogId: trade?._id || null,
            mt5PositionId,
            mt5EntryDealId,
            orderId: result.orderId || null,
            executionIntentToken,
            brokerMagic: executionIntent?.brokerMagic ?? EXECUTION_INTENT_MAGIC,
          },
        });
      } catch (sideEffectError) {
        postOpenSideEffectErrors.push({
          stage: 'ORDER_OPENED_AUDIT',
          message: sideEffectError?.message || String(sideEffectError),
        });
      }

      try {
        websocketService.broadcast('trades', 'trade_opened', position);
        websocketService.broadcast('positions', 'position_update', { action: 'opened', position });
      } catch (sideEffectError) {
        postOpenSideEffectErrors.push({
          stage: 'WEBSOCKET_BROADCAST',
          message: sideEffectError?.message || String(sideEffectError),
        });
      }

      try {
        await tradeNotificationService.notifyTradeOpened({
          scope: 'live',
          ...position,
          symbol: position.symbol || signal.symbol,
          type: position.type || signal.signal,
          side: position.type || signal.signal,
          entryPrice: position.entryPrice ?? executedEntryPrice,
          stopLoss: position.currentSl ?? signal.sl,
          takeProfit: position.currentTp ?? signal.tp,
          volume: position.lotSize ?? riskCheck.lotSize,
          strategy: position.strategy || signal.strategy,
          confidence: position.confidence ?? signal.confidence,
          reason: position.reason || openCapture.signalReason || signal.reason,
          openedAt: position.openedAt || openedAt,
          mt5OrderId: position.mt5OrderId || result.orderId || null,
          mt5PositionId: position.mt5PositionId || mt5PositionId,
        });
      } catch (sideEffectError) {
        postOpenSideEffectErrors.push({
          stage: 'TRADE_NOTIFICATION',
          message: sideEffectError?.message || String(sideEffectError),
        });
      }
      try {
        await positionMonitor.syncNow('forced_sync');
      } catch (sideEffectError) {
        postOpenSideEffectErrors.push({
          stage: 'POSITION_SYNC',
          message: sideEffectError?.message || String(sideEffectError),
        });
      }

      return {
        success: true,
        message: 'Trade executed',
        trade: position,
        executionOutcome: 'SUBMITTED',
        outcomeCertainty: 'BROKER_ACCEPTED',
        orderSendAttempted: true,
        executionIntentToken,
        postOpenSideEffectErrors,
      };
    } catch (err) {
      if (postFillFailureContext) {
        return await this._failClosedAfterLocalPersistenceError({
          ...postFillFailureContext,
          error: err,
        });
      }
      console.error(`[Executor] Error executing trade for ${signal.symbol}:`, err.message);
      const auditCode = err.code ?? err.details?.retcode ?? null;
      const auditCodeName = err.codeName ?? err.details?.retcodeName ?? null;
      const auditStage = err.method === 'placeOrder'
        ? 'order_send'
        : err.method === 'preflightOrder'
          ? 'preflight'
          : (String(err.message || '').includes('Live trading') || String(err.message || '').includes('REAL MT5 account'))
            ? 'account_guard'
            : 'execution';

      try {
        const accountInfo = mt5Service.isConnected() ? await mt5Service.getAccountInfo() : null;
        await this._recordAudit(auditStage, 'ERROR', signal, {
          message: err.message,
          code: auditCode,
          codeName: auditCodeName,
          accountInfo,
          details: err.details || { method: err.method || null },
        });
      } catch (auditError) {
        console.error('[Executor] Failed to record execution audit:', auditError.message);
      }

      auditService.orderFailed({
        symbol: signal.symbol,
        strategy: signal.strategy,
        module: 'tradeExecutor',
        scope: 'live',
        signal: signal.signal,
        mt5Retcode: typeof auditCode === 'number' ? auditCode : null,
        reasonCode: auditCodeName || `ORDER_FAILED:${auditStage}`,
        reasonText: err.message,
        details: err.details || { method: err.method || null, stage: auditStage },
      });

      this._broadcastRejection(signal, err.message, {
        stage: auditStage,
        code: auditCode,
        codeName: auditCodeName,
      });
      return {
        success: false,
        message: err.message,
        trade: null,
        executionOutcome: orderSendAttempted ? 'AMBIGUOUS' : 'DEFINITE_REJECT',
        outcomeCertainty: orderSendAttempted ? 'AMBIGUOUS' : 'DEFINITE_NOT_SUBMITTED',
        orderSendAttempted,
        executionIntentToken,
      };
    }
  }

  /**
   * Close a position
   * @param {string} positionDbId - Local DB position ID
   * @param {string} reason - Exit reason
   */
  async closePosition(positionDbId, reason = 'MANUAL') {
    if (this.closeRequests.has(positionDbId)) return this.closeRequests.get(positionDbId);
    const request = this._closePositionOnce(positionDbId, reason);
    this.closeRequests.set(positionDbId, request);
    try {
      return await request;
    } finally {
      if (this.closeRequests.get(positionDbId) === request) this.closeRequests.delete(positionDbId);
    }
  }

  async _closePositionOnce(positionDbId, reason) {
    let position = null;

    try {
      position = await positionsDb.findOne({ _id: positionDbId });
      if (!position) {
        return { success: false, message: 'Position not found' };
      }

      if (typeof tradesDb.findOne === 'function') {
        const alreadySettled = await tradesDb.findOne({
          positionDbId,
          status: 'CLOSED',
        });
        if (alreadySettled) {
          if (!position.accountKey || alreadySettled.accountKey !== position.accountKey
            || !position.mt5PositionId || String(alreadySettled.mt5PositionId) !== String(position.mt5PositionId)) {
            return { success: false, reconciliationPending: true, code: 'BROKER_LEDGER_IDENTITY_MISMATCH' };
          }
          await riskAccountingService.replayClosed({ scope: 'live', position, record: alreadySettled });
          await positionsDb.remove({ _id: positionDbId, accountKey: position.accountKey, mt5PositionId: position.mt5PositionId });
          return {
            success: true,
            idempotent: true,
            message: 'Position already has a closed ledger record; historical evidence is unchanged',
            brokerEvidenceVerified: alreadySettled.brokerEvidenceVerified === true,
            trade: alreadySettled,
          };
        }
      }

      if (position.closeSubmissionState === 'REJECTED') {
        const restored = await restoreRejectedClose(positionsDb, mt5Service, position);
        if (!restored) return { success: false, code: 'CLOSE_REJECTED_AWAITING_POSITION_PROOF',
          reconciliationPending: true, orderSendAttempted: false };
        return { success: false, code: 'CLOSE_REJECTED_POSITION_RESTORED',
          message: 'Position remains open and can be managed again', orderSendAttempted: false };
      }

      // A missing receipt must never cause an automatic second broker request.
      let closeResult = null;
      const closeAction = position.pendingExitAction || createManagerAction(reason || 'MANUAL', {
        source: 'tradeExecutor.closePosition',
      });
      const reconcileOnly = position.status === 'RECONCILIATION_PENDING'
        || ['SUBMITTING', 'SUBMITTED', 'UNKNOWN'].includes(position.closeSubmissionState);
      if (!reconcileOnly) {
        const proof = await mt5Service.preparePositionClose(position);
        const claimed = await positionsDb.update({
          _id: positionDbId,
          status: 'OPEN',
          $or: [{ closeSubmissionState: { $exists: false } }, { closeSubmissionState: 'NOT_SUBMITTED' }],
        }, { $set: {
          status: 'RECONCILIATION_PENDING',
          closeSubmissionState: 'SUBMITTING',
          closeSubmissionActionId: closeAction.id,
          closeSubmissionClaimedAt: new Date(),
          closeOwnershipVersion: proof.version,
          pendingExitAction: closeAction,
          managerActionId: closeAction.id,
          managementEvents: appendManagementEvent(position, closeAction, { status: 'PENDING' }),
        } });
        if (claimed !== 1) {
          return { success: false, code: 'CLOSE_SUBMISSION_CLAIM_UNAVAILABLE',
            message: 'Close claim unavailable; no broker request sent', orderSendAttempted: false };
        }
        let submissionState = 'SUBMITTED';
        try {
          closeResult = await mt5Service.closePosition(position.mt5PositionId, { expectedOwnership: proof });
        } catch (error) {
          if (error.orderSendAttempted === false) {
            await positionsDb.update({ _id: positionDbId, closeSubmissionActionId: closeAction.id }, {
              $set: { status: 'OPEN', closeSubmissionState: 'NOT_SUBMITTED' },
            });
            return { success: false, code: error.code || 'CLOSE_OWNERSHIP_REJECTED',
              message: 'Ownership check blocked the close before submission', orderSendAttempted: false };
          }
          if (error.outcomeCertainty === 'DEFINITE_REJECTED') {
            return await recordRejectedClose(positionsDb, mt5Service, position, closeAction, error);
          }
          submissionState = 'UNKNOWN';
        }
        await positionsDb.update({ _id: positionDbId, closeSubmissionActionId: closeAction.id }, {
          $set: { closeSubmissionState: submissionState },
        });
        position.closeSubmissionState = submissionState;
      }
      position.pendingExitAction = closeAction;
      position.managerActionId = closeAction.id;
      position.managementEvents = appendManagementEvent(position, closeAction, { status: 'PENDING' });
      const canonicalCloseObservedAt = new Date();

      let dealSummary = null;
      if (position.mt5PositionId) {
        const reconciliationStart = position.openedAt
          ? new Date(new Date(position.openedAt).getTime() - (60 * 60 * 1000))
          : new Date(Date.now() - (7 * 24 * 60 * 60 * 1000));

        try {
          dealSummary = await mt5Service.getPositionDealSummary(
            position.mt5PositionId,
            reconciliationStart,
            new Date()
          );
        } catch (reconciliationError) {
          console.warn(`[Executor] Deal reconciliation failed for ${position.symbol}: ${reconciliationError.message}`);
        }
      }

      const settlementPosition = {
        ...position,
        brokerSymbol: position.brokerSymbol || position.resolvedBrokerSymbol
          || mt5Service._resolveSymbol?.(position.symbol) || position.symbol,
      };
      const settlement = validateBrokerSettlement(dealSummary, settlementPosition);
      if (!settlement.passed) {
        const pendingAt = new Date();
        const pendingPatch = {
          status: 'RECONCILIATION_PENDING',
          reconciliationStatus: 'PENDING',
          reconciliationCode: settlement.reasonCode,
          reconciliationAttempts: (Number(position.reconciliationAttempts) || 0) + 1,
          lastReconciliationAt: pendingAt,
          canonicalCloseObservedAt: position.canonicalCloseObservedAt || canonicalCloseObservedAt,
        };
        await positionsDb.update({ _id: positionDbId }, { $set: pendingPatch });
        await tradesDb.update({ positionDbId, status: { $ne: 'CLOSED' } }, { $set: pendingPatch });
        await this._recordAudit('close_reconciliation', 'PENDING', {
          symbol: position.symbol,
          signal: position.type,
          strategy: position.strategy,
        }, {
          message: 'Close request completed but the exact broker exit deal is not yet available',
          code: pendingPatch.reconciliationCode,
          codeName: pendingPatch.reconciliationCode,
          details: {
            positionId: position.mt5PositionId,
            closeResult: closeResult || null,
          },
        });
        return {
          success: false,
          message: 'Close is awaiting exact broker deal reconciliation',
          reconciliationPending: true,
          code: pendingPatch.reconciliationCode,
        };
      }

      const closedSnapshot = buildClosedTradeSnapshot(settlementPosition, dealSummary, {
        requireBrokerEvidence: true,
        exitPrice: closeResult?.closeDeal?.price || closeResult?.price,
        reason,
        pendingExitAction: position.pendingExitAction || null,
        canonicalCloseObservedAt,
      });
      const exitCandleTime = deriveExitCandleTime({
        ...position,
        exitCandleTime: null,
        candleExitTime: null,
        exitTime: null,
        closedAt: closedSnapshot.closedAt,
      }, position.entryTimeframe || position.setupTimeframe || null);
      const brokerPnlParityReceipt = await riskManager.reconcileClosedTradeRisk(
        position,
        closedSnapshot,
        { scope: 'live', mt5Service }
      );

      // A receipt for this account/position cannot finalize another ledger row,
      // nor overwrite an already finalized result in a concurrent close path.
      const ledgerWrites = await riskAccountingService.commitClosed({ scope: 'live', position: settlementPosition, dealSummary,
        patch: {
          status: 'CLOSED',
          exitPrice: closedSnapshot.exitPrice,
          exitReason: closedSnapshot.exitReason,
          profitLoss: closedSnapshot.profitLoss,
          profitPips: closedSnapshot.profitPips,
          closedAt: closedSnapshot.closedAt,
          canonicalCloseObservedAt: closedSnapshot.canonicalCloseObservedAt,
          brokerExitLabelTime: closedSnapshot.brokerExitLabelTime,
          brokerExitTimeConversionReceipt: closedSnapshot.brokerExitTimeConversionReceipt,
          timeDomain: closedSnapshot.timeDomain,
          exitCandleTime,
          commission: closedSnapshot.commission,
          swap: closedSnapshot.swap,
          fee: closedSnapshot.fee,
          grossProfitLoss: closedSnapshot.grossProfitLoss,
          finalSl: position.currentSl ?? position.finalSl ?? position.sl ?? null,
          finalTp: position.currentTp ?? position.finalTp ?? position.tp ?? null,
          brokerRetcodeClose: closeResult?.retcode ?? null,
          brokerRetcodeModify: position.brokerRetcodeModify ?? null,
          mt5CloseDealId: settlement.lastExitDealId,
          pnlSource: closedSnapshot.pnlSource,
          brokerEvidenceVerified: closedSnapshot.brokerEvidenceVerified,
          settlementReceipt: closedSnapshot.settlementReceipt,
          brokerPnlParityReceipt,
          exitPlanSnapshot: closedSnapshot.exitPlanSnapshot || null,
          managementEvents: closedSnapshot.managementEvents || [],
          realizedRMultiple: closedSnapshot.realizedRMultiple,
          targetRMultipleCaptured: closedSnapshot.targetRMultipleCaptured,
          postBreakevenCandleCapture: closedSnapshot.postBreakevenCandleCapture || null,
          positionSnapshot: buildPositionExportSnapshot({
            ...position,
            postBreakevenCandleCapture: closedSnapshot.postBreakevenCandleCapture || position.postBreakevenCandleCapture || null,
          }),
        },
      });
      if (ledgerWrites !== 1) return { success: false, reconciliationPending: true,
        code: 'BROKER_LEDGER_WRITE_UNCONFIRMED', message: 'Exact owned ledger commit is unconfirmed' };

      // Do not mark/remove the local position or deliver risk outcomes unless
      // the owned ledger CAS above has committed exactly one record.
      await positionsDb.update({ _id: positionDbId, accountKey: position.accountKey,
        mt5PositionId: position.mt5PositionId }, {
        $set: { status: 'CLOSED', closedAt: closedSnapshot.closedAt,
          canonicalCloseObservedAt: closedSnapshot.canonicalCloseObservedAt,
          brokerExitLabelTime: closedSnapshot.brokerExitLabelTime,
          brokerExitTimeConversionReceipt: closedSnapshot.brokerExitTimeConversionReceipt,
          timeDomain: closedSnapshot.timeDomain, exitCandleTime, brokerPnlParityReceipt },
      });

      // The source intent is already durable. A failed delivery stays replayable;
      // never additionally increment the legacy non-idempotent risk counters.
      await riskAccountingService.drain();

      // Remove from active positions
      await positionsDb.remove({ _id: positionDbId, accountKey: position.accountKey, mt5PositionId: position.mt5PositionId });

      console.log(
        `[Executor] Position closed: ${position.symbol} ${position.type} | P/L: ${closedSnapshot.profitLoss.toFixed(2)} (${closedSnapshot.profitPips.toFixed(1)} pips) | Reason: ${closedSnapshot.exitReason}`
      );

      auditService.orderClosed({
        symbol: position.symbol,
        strategy: position.strategy,
        module: 'tradeExecutor',
        scope: 'live',
        signal: position.type,
        price: closedSnapshot.exitPrice,
        positionDbId: position._id,
        exitReason: closedSnapshot.exitReason,
        pnl: closedSnapshot.profitLoss,
        reasonCode: closedSnapshot.exitReason || 'CLOSED',
        reasonText: `Closed ${position.symbol} ${position.type} P/L ${closedSnapshot.profitLoss.toFixed(2)}`,
        details: {
          exitPrice: closedSnapshot.exitPrice,
          profitPips: closedSnapshot.profitPips,
          commission: closedSnapshot.commission,
          swap: closedSnapshot.swap,
          fee: closedSnapshot.fee,
        },
      });

      const closedTrade = {
        ...position,
        ...closedSnapshot,
        exitCandleTime,
        brokerPnlParityReceipt,
      };

      // Broadcast via WebSocket
      websocketService.broadcast('trades', 'trade_closed', closedTrade);
      websocketService.broadcast('positions', 'position_update', { action: 'closed', position: closedTrade });

      // Send Telegram notification
      await tradeNotificationService.notifyTradeClosed({
        scope: 'live',
        ...closedTrade,
      });
      await positionMonitor.syncNow('forced_sync');

      return {
        success: true,
        message: 'Position closed',
        profitLoss: closedSnapshot.profitLoss,
        profitPips: closedSnapshot.profitPips,
      };
    } catch (err) {
      console.error(`[Executor] Error closing position ${positionDbId}:`, err.message);
      if (position) {
        try {
          const accountInfo = mt5Service.isConnected() ? await mt5Service.getAccountInfo() : null;
          await this._recordAudit('close', 'ERROR', {
            symbol: position.symbol,
            signal: position.type,
            strategy: position.strategy,
          }, {
            message: err.message,
            code: err.code ?? err.details?.retcode ?? null,
            codeName: err.codeName ?? err.details?.retcodeName ?? null,
            volume: position.lotSize,
            accountInfo,
            details: err.details || { positionDbId, reason },
          });
        } catch (auditError) {
          console.error('[Executor] Failed to record close audit:', auditError.message);
        }
      }
      return { success: false, message: err.message, code: err.code || null,
        ...(err.orderSendAttempted === false ? { orderSendAttempted: false } : {}) };
    }
  }
}

const tradeExecutor = new TradeExecutor();

module.exports = tradeExecutor;
