/**
 * Paper Trading Service
 * Connects to MT5 demo account, runs strategies with risk management,
 * executes trades on demo, and logs everything to trade_log.
 */

const { createHash, randomBytes } = require('crypto');
const { withAccountEntryLock, capRequestedVolume, applyApprovedEntry } = require('../utils/entryExecution');
const mt5Module = require('./mt5Service');
const { recordRejectedClose, restoreRejectedClose } = require('./rejectedCloseRecovery');
const { getPositionCloseCoordinator } = require('./positionCloseCoordinator');
const mt5Service = typeof mt5Module.getScopedService === 'function'
  ? mt5Module.getScopedService('paper')
  : mt5Module;
const strategyEngine = require('./strategyEngine');
const riskManager = require('./riskManager');
const websocketService = require('./websocketService');
const notificationHubService = require('./notificationHubService');
const tradeNotificationService = require('./tradeNotificationService');
const trailingStopService = require('./trailingStopService');
const directionControlRuntimeService = require('./directionControlRuntimeService');
const postBreakevenCandleCaptureService = require('./postBreakevenCandleCaptureService');
const breakevenService = require('./breakevenService');
const economicCalendarService = require('./economicCalendarService');
const TradeLog = require('../models/TradeLog');
const PaperTradingState = require('../models/PaperTradingState');
const ExecutionAudit = require('../models/ExecutionAudit');
const RiskProfile = require('../models/RiskProfile');
const { paperPositionsDb, tradeLogDb } = require('../config/db');
const { getInstrument, INSTRUMENT_CATEGORIES } = require('../config/instruments');
const Strategy = require('../models/Strategy');
const { buildClosedTradeSnapshot, validateBrokerSettlement } = require('../utils/mt5Reconciliation');
const { buildBrokerComment, buildTradeComment, parseStrategyFromBrokerComment } = require('../utils/tradeComment');
const {
  appendManagementEvent,
  buildManagedPositionState,
  createManagerAction,
} = require('../utils/positionExitState');
const {
  buildOpenTradeCapture,
  buildPositionExportSnapshot,
  buildSignalPlaybookTradeFields,
} = require('../utils/tradeDataCapture');
const { buildTradeAccountFields } = require('../utils/tradeAccountIdentity');
const { validTicket } = require('../utils/closeOwnershipContract');
const { summarizeBrokerDealRows } = require('../utils/brokerSettlementContract');
const auditService = require('./auditService');
const strategyDailyStopService = require('./strategyDailyStopService');
const riskAccountingService = require('./riskAccountingService');
const { containConfirmedProtectionBreach } = require('./protectiveOrderService');
const { deriveExitCandleTime } = require('./symbolCustomExecutionEligibilityService');
const { getStrategyInstance } = require('./strategyInstanceService');
const {
  buildSignalScanBucketStatus,
  CadenceScheduler,
  buildAssignmentStats,
  getPositionCadenceProfile,
  getScanReason,
  listActiveAssignments,
  resolveCategoryContext,
  toIsoOrNull,
} = require('./assignmentRuntimeService');
const {
  markCaptureAttempt,
  mergeCandlesIntoCapture,
  shouldCaptureTimeframe,
} = require('../utils/postBreakevenCandleCapture');

const BASE_MONITOR_TICK_MS = 15 * 1000;
const JUST_OPENED_WINDOW_MS = 5 * 60 * 1000;
const PAPER_OPEN_SYNC_GRACE_MS = 2 * 60 * 1000;
const MARKET_STOP_STALE_TICK_MS = 30 * 60 * 1000;
const MARKET_STOP_UNTRADEABLE_MODES = new Set(['DISABLED', 'CLOSEONLY']);
const POST_BE_CANDLE_FETCH_COUNT = Object.freeze({
  M1: 30,
  M5: 30,
  M15: 20,
});

function readRuntimeSwitch(name) {
  if (process.env[name] === undefined) return null;
  return process.env[name] === 'true';
}

function buildPaperRuntimeSwitchSnapshot(signal = {}, extra = {}) {
  const metadata = signal.metadata && typeof signal.metadata === 'object' ? signal.metadata : {};
  return {
    scope: 'paper',
    source: signal.source || metadata.source || null,
    symbol: signal.symbol || null,
    strategy: signal.strategy || null,
    symbolCustomName: signal.symbolCustomName || metadata.symbolCustomName || null,
    logicName: signal.logicName || metadata.logicName || null,
    mt5ServiceScope: 'paper',
    PAPER_TRADING_ENABLED: readRuntimeSwitch('PAPER_TRADING_ENABLED'),
    SYMBOL_CUSTOM_PAPER_ENABLED: readRuntimeSwitch('SYMBOL_CUSTOM_PAPER_ENABLED'),
    LIVE_TRADING_ENABLED: readRuntimeSwitch('LIVE_TRADING_ENABLED'),
    TRADING_ENABLED: readRuntimeSwitch('TRADING_ENABLED'),
    MT5_STRICT_RUNTIME_ISOLATION: readRuntimeSwitch('MT5_STRICT_RUNTIME_ISOLATION'),
    ...extra,
  };
}

function isCryptoSymbol(symbol) {
  const instrument = getInstrument(symbol);
  if (instrument?.category === INSTRUMENT_CATEGORIES.CRYPTO) {
    return true;
  }

  const normalized = String(symbol || '').toUpperCase();
  return /^(BTC|ETH|LTC|XRP|BCH|SOL|ADA|DOGE).*(USD|USDT)/.test(normalized);
}

function buildSymbolCustomPaperTradeFields(signal = {}) {
  if (signal.source !== 'symbolCustom') return {};
  const metadata = signal.metadata && typeof signal.metadata === 'object' ? signal.metadata : {};
  return {
    source: 'symbolCustom',
    symbolCustomId: signal.symbolCustomId || metadata.symbolCustomId || null,
    symbolCustomName: signal.symbolCustomName || metadata.symbolCustomName || null,
    logicName: signal.logicName || metadata.logicName || null,
    candidatePreset: signal.candidatePreset || metadata.candidatePreset || null,
    setupType: signal.setupType || metadata.setupType || 'symbol_custom',
    scope: 'paper',
    parameterSnapshot: signal.parameterSnapshot || metadata.parameterSnapshot || signal.parameters || {},
    strategyType: signal.strategyType || metadata.strategyType || 'SymbolCustom',
    symbolCustomMetadata: metadata,
  };
}

function consistentEntryTicket(...values) {
  const ids = new Set(values.filter(validTicket).map(String));
  return ids.size === 1 ? [...ids][0] : null;
}

function toEpochMs(value) {
  if (value == null) return null;

  if (value instanceof Date) {
    const timestamp = value.getTime();
    return Number.isFinite(timestamp) ? timestamp : null;
  }

  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) return null;
    return value > 1e12 ? value : value * 1000;
  }

  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function getPriceTickEpochMs(priceData = {}) {
  const candidates = [
    priceData.timeMsc,
    priceData.time_msc,
    priceData.tick?.timeMsc,
    priceData.tick?.time_msc,
    priceData.time,
    priceData.tick?.time,
  ];

  for (const candidate of candidates) {
    const timestamp = toEpochMs(candidate);
    if (timestamp) return timestamp;
  }
  return null;
}

function getTradeModeName(source = {}) {
  return String(
    source.tradeModeName
    || source.symbolInfo?.tradeModeName
    || source.info?.tradeModeName
    || source.tick?.tradeModeName
    || ''
  ).toUpperCase();
}

function getMarketStopReasonFromError(err) {
  const retcodeName = String(
    err?.retcodeName
    || err?.codeName
    || err?.details?.retcodeName
    || err?.details?.codeName
    || ''
  ).toUpperCase();
  const numericCode = Number(
    err?.retcode
    ?? err?.code
    ?? err?.details?.retcode
    ?? err?.details?.code
  );
  const message = String(err?.message || err?.error || '').toLowerCase();

  if (retcodeName.includes('MARKET_CLOSED') || numericCode === 10018 || message.includes('market closed')) {
    return 'MARKET_CLOSED';
  }
  if (retcodeName.includes('TRADE_DISABLED') || numericCode === 10017 || message.includes('trade disabled')) {
    return 'TRADE_DISABLED';
  }
  return null;
}

function valuesEqualForSnapshot(left, right) {
  if (left == null && right == null) return true;

  const leftNumber = Number(left);
  const rightNumber = Number(right);
  if (Number.isFinite(leftNumber) && Number.isFinite(rightNumber)) {
    return Math.abs(leftNumber - rightNumber) <= 1e-10;
  }

  return left === right;
}

function normalizeComparableText(value) {
  return String(value || '').trim();
}

function brokerCommentsMatch(left, right) {
  const a = normalizeComparableText(left);
  const b = normalizeComparableText(right);
  if (!a || !b) return false;
  return a === b
    || a.startsWith(b)
    || b.startsWith(a)
    || a.slice(0, 28) === b.slice(0, 28);
}

function isAdoptablePaperMt5Position(mt5Position = {}) {
  const comment = normalizeComparableText(mt5Position.comment);
  return comment.startsWith('PT|');
}

function buildDefaultValidation() {
  return { ok: false, warnings: [], errors: [] };
}

function withModeAlias(account = null) {
  if (!account) return null;
  return {
    ...account,
    mode: account.mode || account.tradeModeName || 'UNKNOWN',
  };
}

function getPaperPublicConfig() {
  try {
    return typeof mt5Service.getPublicConnectionConfig === 'function'
      ? mt5Service.getPublicConnectionConfig()
      : null;
  } catch (_) {
    return null;
  }
}

function finiteNumber(value, fallback = null) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : fallback;
}

function roundNumber(value, decimals = 2) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return null;
  return parseFloat(numeric.toFixed(decimals));
}

function buildBaselineAccount(accountInfo = {}) {
  return {
    login: accountInfo.login || null,
    server: accountInfo.server || null,
    mode: typeof mt5Service.getAccountModeName === 'function'
      ? mt5Service.getAccountModeName(accountInfo)
      : (accountInfo.mode || accountInfo.tradeModeName || 'UNKNOWN'),
  };
}

function enrichStatsWithBaseline(stats = {}, baseline = null, accountInfo = null) {
  const initialBalance = finiteNumber(baseline?.initialBalance, null);
  const initialEquity = finiteNumber(baseline?.initialEquity, initialBalance);
  const totalProfit = finiteNumber(stats.totalProfit, 0);
  const brokerBalance = finiteNumber(accountInfo?.balance, null);
  const brokerEquity = finiteNumber(accountInfo?.equity, null);
  const performanceBalance = brokerBalance != null
    ? brokerBalance
    : (initialBalance != null ? initialBalance + totalProfit : null);
  const returnBasis = brokerBalance != null && initialBalance != null
    ? brokerBalance - initialBalance
    : totalProfit;

  return {
    ...stats,
    baseline,
    initialBalance,
    initialEquity,
    currentBalance: roundNumber(performanceBalance),
    currentEquity: roundNumber(brokerEquity),
    returnPercent: initialBalance > 0 ? roundNumber((returnBasis / initialBalance) * 100) : null,
  };
}

function buildResetBaselineAvailability(running, positions) {
  const unsettled = positions.filter(row => row.status !== 'CLOSED' || row.paperEntryState === 'PENDING');
  const normalizedOpenPositions = unsettled.filter(row => (row.status || 'OPEN') === 'OPEN'
    && row.paperEntryState !== 'PENDING' && !['SUBMITTING', 'SUBMITTED', 'UNKNOWN', 'REJECTED'].includes(row.closeSubmissionState)).length;
  const pendingPositions = unsettled.length - normalizedOpenPositions;
  const nextSteps = [];
  const messageSteps = [];
  if (running) {
    nextSteps.push('Stop paper trading');
    messageSteps.push('stop paper trading');
  }
  if (normalizedOpenPositions > 0) {
    nextSteps.push(`Close ${normalizedOpenPositions} open paper position${normalizedOpenPositions === 1 ? '' : 's'}`);
    messageSteps.push(`close ${normalizedOpenPositions} open paper position${normalizedOpenPositions === 1 ? '' : 's'}`);
  }
  if (pendingPositions > 0) {
    nextSteps.push('Resolve pending Paper orders and positions');
    messageSteps.push('resolve pending Paper orders and positions');
  }
  const messageAction = messageSteps.join(' and ');

  return {
    allowed: nextSteps.length === 0,
    running: Boolean(running),
    openPositions: normalizedOpenPositions,
    pendingPositions,
    message: messageAction
      ? `${messageAction.charAt(0).toUpperCase()}${messageAction.slice(1)} before resetting initial funds`
      : null,
    nextSteps,
  };
}

function buildPaperRuntimeStatus(runtimeIdentity = null, running = false) {
  const config = getPaperPublicConfig();
  const account = withModeAlias(runtimeIdentity?.account || null);
  const connected = Boolean(runtimeIdentity?.connected);
  const validation = runtimeIdentity?.validation || buildDefaultValidation();
  const configured = Boolean(
    runtimeIdentity?.mt5Path
    || config?.pathConfigured
    || config?.login
    || config?.server
  );

  let message = null;
  if (account?.isReal) {
    message = 'Paper runtime is connected to REAL account. Paper trading is blocked.';
  } else if (!connected) {
    message = configured
      ? 'Paper runtime is not connected.'
      : 'Paper runtime not configured or not connected.';
  }

  return {
    scope: 'paper',
    enabled: process.env.PAPER_TRADING_ENABLED === 'true' || running,
    running,
    connected,
    mt5Path: runtimeIdentity?.mt5Path || null,
    account,
    validation,
    message,
  };
}

class PaperTradingService {
  constructor() {
    this.closeRequests = new Map();
    this.activeEntryIntents = new Set();
    this.running = false;
    this.scheduler = null;
    this.monitorInterval = null;
    this.monitorIntervalMs = BASE_MONITOR_TICK_MS;
    this.monitorBaseTickMs = BASE_MONITOR_TICK_MS;
    this.monitorProcessing = false;
    this.pendingMonitorSyncReason = null;
    this.lastLightScanAt = new Map();
    this.lastHeavyScanAt = new Map();
    this.knownPositionKeys = new Set();
    this.identityReviewPositionIds = new Set();
    this.monitorStatus = this._buildEmptyMonitorStatus();
    this.startedAt = null;
  }

  async getBaseline() {
    return await PaperTradingState.getBaseline();
  }

  _isCloseReconciliationPending(position) {
    return this.identityReviewPositionIds?.has(position?._id) === true
      || this.settlementPendingPositionIds?.has(position?._id) === true
      || (position != null && this._paperEntryNeedsBinding(position))
      || position?.status === 'CLOSED'
      || position?.status === 'RECONCILIATION_PENDING'
      || ['SUBMITTING', 'SUBMITTED', 'UNKNOWN'].includes(position?.closeSubmissionState);
  }

  async _runCloseOperation(id, action) {
    if (this.closeRequests.has(id)) return this.closeRequests.get(id);
    const work = Promise.resolve().then(action);
    this.closeRequests.set(id, work);
    try { return await work; }
    finally { if (this.closeRequests.get(id) === work) this.closeRequests.delete(id); }
  }

  async _alreadySettledPaperClose(position, { requireClosed = false } = {}) {
    const closed = await tradeLogDb.findOne({ positionDbId: position._id });
    if (requireClosed && closed?.status !== 'CLOSED') return null;
    if (!closed) return this._pendingPaperClose(position, 'PAPER_OPEN_LEDGER_UNAVAILABLE');
    if (closed.status !== 'CLOSED') {
      if (!position.accountKey || closed.accountKey !== position.accountKey
        || !closed.mt5PositionId || String(closed.mt5PositionId) !== String(position.mt5PositionId)) {
        return this._pendingPaperClose(position, 'BROKER_LEDGER_IDENTITY_MISMATCH');
      }
      return null;
    }
    if (!position.accountKey || closed.accountKey !== position.accountKey
      || !position.mt5PositionId || String(closed.mt5PositionId) !== String(position.mt5PositionId)) {
      return { success: false, reconciliationPending: true, code: 'BROKER_LEDGER_IDENTITY_MISMATCH' };
    }
    await riskAccountingService.replayClosed({ scope: 'paper', position, record: closed });
    await paperPositionsDb.remove({ _id: position._id, accountKey: position.accountKey, mt5PositionId: position.mt5PositionId });
    return { success: true, idempotent: true, brokerEvidenceVerified: closed.brokerEvidenceVerified === true };
  }

  async _pendingPaperClose(position, code) {
    await paperPositionsDb.update({ _id: position._id, status: { $ne: 'CLOSED' }, $or: [
      { canonicalCloseObservedAt: { $exists: false } }, { canonicalCloseObservedAt: null },
    ] }, { $set: { canonicalCloseObservedAt: position.canonicalCloseObservedAt || new Date() } });
    await paperPositionsDb.update({ _id: position._id, status: { $ne: 'CLOSED' } }, { $set: {
      status: 'RECONCILIATION_PENDING', reconciliationStatus: 'PENDING', reconciliationCode: code,
      lastReconciliationAt: new Date(),
    } });
    return { success: false, reconciliationPending: true, code };
  }

  async getStats(query = {}, options = {}) {
    const baseline = options.baseline || await this.getBaseline();
    const statsQuery = PaperTradingState.applyBaselineToClosedTradeQuery(query, baseline);
    const stats = await TradeLog.getStats(statsQuery);
    return enrichStatsWithBaseline(stats, baseline, options.accountInfo || null);
  }

  async _recordAudit(stage, status, signal, extra = {}) {
    const audit = await ExecutionAudit.create({
      scope: 'paper',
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
      source: 'paper_trading',
      details: extra.details || null,
      createdAt: extra.createdAt || new Date(),
    });

    websocketService.broadcast('status', 'execution_audit', audit);
    return audit;
  }

  _broadcastRejection(signal, reason, extra = {}) {
    websocketService.broadcast('signals', 'paper_trade_rejected', {
      symbol: signal.symbol,
      type: signal.signal,
      reason,
      stage: extra.stage || null,
      code: extra.code ?? null,
      codeName: extra.codeName || null,
      scope: 'paper',
    });
  }

  async _getActiveAssignments(activeProfile = null) {
    await Strategy.initDefaults(strategyEngine.getStrategiesInfo());
    return listActiveAssignments({ activeProfile, scope: 'paper' });
  }

  _buildEmptyMonitorStatus() {
    return {
      running: false,
      intervalMs: 0,
      baseTickMs: this.monitorBaseTickMs,
      lightCadenceMs: 0,
      heavyCadenceMs: 0,
      lightDuePositions: [],
      heavyDuePositions: [],
      fastModePositions: [],
      marketStoppedPositions: [],
      lastScanAt: null,
      lastForcedSyncAt: null,
    };
  }

  _getPositionKey(position) {
    return String(position?._id || position?.mt5PositionId || `${position?.symbol || 'unknown'}:${position?.strategy || 'unknown'}`);
  }

  _cleanupMonitorMaps(positions) {
    const activeKeys = new Set(positions.map((position) => this._getPositionKey(position)));
    for (const key of [...this.lastLightScanAt.keys()]) {
      if (!activeKeys.has(key)) this.lastLightScanAt.delete(key);
    }
    for (const key of [...this.lastHeavyScanAt.keys()]) {
      if (!activeKeys.has(key)) this.lastHeavyScanAt.delete(key);
    }
  }

  _didPaperPositionsChange(positions) {
    const nextKeys = new Set(positions.map((position) => this._getPositionKey(position)));
    if (nextKeys.size !== this.knownPositionKeys.size) {
      this.knownPositionKeys = nextKeys;
      return true;
    }

    for (const key of nextKeys) {
      if (!this.knownPositionKeys.has(key)) {
        this.knownPositionKeys = nextKeys;
        return true;
      }
    }

    this.knownPositionKeys = nextKeys;
    return false;
  }

  _isMarketStoppedPosition(position) {
    return position?.marketStop?.active === true;
  }

  _hasSnapshotChanges(position, patch) {
    return Object.entries(patch).some(([key, value]) => !valuesEqualForSnapshot(position?.[key], value));
  }

  _isWithinPaperOpenSyncGrace(position, now = new Date()) {
    const openedAt = toEpochMs(position?.openedAt || position?.createdAt);
    if (!openedAt) return false;

    const ageMs = now.getTime() - openedAt;
    return ageMs >= -PAPER_OPEN_SYNC_GRACE_MS && ageMs <= PAPER_OPEN_SYNC_GRACE_MS;
  }

  _paperSnapshotAccount(accountInfo) {
    const fields = buildTradeAccountFields(accountInfo, { scope: 'paper', identitySource: 'mt5_orphan_observation' });
    if (!fields.accountKey || fields.accountMode !== 'DEMO' || !/^[A-Z]{3}$/.test(accountInfo?.currency || '')
      || (accountInfo?.accountKey != null && accountInfo.accountKey !== fields.accountKey)) {
      throw Object.assign(new Error('Paper snapshot requires a verified demo account identity'), { code: 'PAPER_SYNC_ACCOUNT_UNVERIFIED' });
    }
    return { fields, currency: accountInfo.currency };
  }

  _hasPaperPositionAccount(position, accountKey) {
    if (!position?.accountKey || position.accountKey !== accountKey || position.accountScope !== 'paper') return false;
    const declared = buildTradeAccountFields(position, { scope: 'paper' });
    return declared.accountKey === accountKey && declared.accountMode === 'DEMO';
  }

  _paperBrokerSymbol(position) {
    return position.brokerSymbol || position.resolvedBrokerSymbol || mt5Service._resolveSymbol?.(position.symbol) || position.symbol;
  }

  _matchesPaperBrokerPosition(position, brokerPosition) {
    return this._paperBrokerSymbol(position) === brokerPosition.symbol
      && position.type === brokerPosition.type
      && (position.brokerMagic == null || position.brokerMagic === brokerPosition.magic)
      && (!position.mt5Comment || position.mt5Comment === brokerPosition.comment);
  }

  _paperEntryNeedsBinding(position) {
    return position.paperEntryState === 'PENDING'
      || position.mt5PositionIdCorrectionSource === 'mt5_position_match'
      || position.reconciliationCode === 'PAPER_ENTRY_POSITION_UNVERIFIED'
      || (!validTicket(position.mt5PositionId) && validTicket(position.mt5OrderId))
      || (position.status === 'OPEN' && position.entryBindingVerified !== true
        && validTicket(position.mt5OrderId) && String(position.mt5PositionId) === String(position.mt5OrderId));
  }

  async _paperLedgerRows(position, positionId = position.mt5PositionId) {
    const ticket = String(positionId);
    const ids = [ticket];
    if (validTicket(Number(ticket))) ids.push(Number(ticket));
    const rows = await tradeLogDb.find({ $or: [
      { positionDbId: position._id },
      { accountKey: position.accountKey, mt5PositionId: { $in: ids } },
    ] });
    if (!Array.isArray(rows)) throw new Error('PAPER_LEDGER_QUERY_UNVERIFIED');
    return rows;
  }

  _isOwnedOpenPaperLedger(ledger, position) {
    return !!ledger?._id
      && ledger.positionDbId === position._id
      && ledger.accountKey === position.accountKey
      && (ledger.accountScope || ledger.scope) === 'paper'
      && ledger.status === 'OPEN'
      && !Object.hasOwn(ledger, 'riskAccountingOutbox')
      && ledger.symbol === position.symbol
      && ledger.type === position.type;
  }

  async _reconcilePaperEntryBinding(position, positions, snapshotAccount, now) {
    if (!validTicket(position.mt5OrderId) || !['OPEN', 'RECONCILIATION_PENDING'].includes(position.status)
      || (position.status === 'RECONCILIATION_PENDING' && position.reconciliationCode !== 'PAPER_ENTRY_POSITION_UNVERIFIED'
        && position.mt5PositionIdCorrectionSource !== 'mt5_position_match')
      || position.partialCloseIntent
      || ['PREPARING', 'SUBMITTING', 'SUBMITTED', 'UNKNOWN'].includes(position.closeSubmissionState)) return null;

    const sameAccount = (info) => {
      const current = this._paperSnapshotAccount(info);
      return current.fields.accountKey === position.accountKey && current.currency === snapshotAccount.currency
        && info.isHedging === true && (info.marginMode ?? info.margin_mode) === 2;
    };
    if (!sameAccount(await mt5Service.getAccountInfo())) return null;
    const orderId = String(position.mt5OrderId);
    const deals = await mt5Service.getDealsByOrder(orderId);
    if (!sameAccount(await mt5Service.getAccountInfo())) return null;
    const entry = summarizeBrokerDealRows(deals, { symbol: this._paperBrokerSymbol(position), side: position.type });
    if (!entry.passed || entry.summary.exitDeals.length !== 0
      || entry.summary.entryDeals.some((deal) => deal.orderId !== orderId)
      || (validTicket(position.mt5EntryDealId) && !entry.summary.entryDeals.some((deal) => deal.id === String(position.mt5EntryDealId)))
      || Math.abs(entry.entryVolume - Number(position.lotSize)) > Math.max(1e-8, entry.entryVolume * 1e-8)
      || !(Number(position.lotSize) > 0)) return null;

    const positionId = entry.positionId;
    if (positions.some((other) => other._id !== position._id && String(other.mt5PositionId) === positionId)) return null;
    const ledgers = await this._paperLedgerRows(position, positionId);
    const ledger = ledgers[0];
    const allowedLedgerTickets = [null, position.mt5PositionId ?? null, orderId, positionId].map(String);
    if (ledgers.length !== 1 || !this._isOwnedOpenPaperLedger(ledger, position)
      || !allowedLedgerTickets.includes(String(ledger.mt5PositionId ?? null))
      || (validTicket(ledger.mt5OrderId) && String(ledger.mt5OrderId) !== orderId)
      || (validTicket(ledger.mt5DealId) && !entry.summary.entryDeals.some((deal) => deal.id === String(ledger.mt5DealId)))) return null;

    const positionQuery = {
      _id: position._id, accountKey: position.accountKey,
      mt5PositionId: position.mt5PositionId === undefined ? { $exists: false } : position.mt5PositionId,
      status: position.status,
      closeSubmissionState: { $nin: ['PREPARING', 'SUBMITTING', 'SUBMITTED', 'UNKNOWN'] },
      partialCloseIntent: position.partialCloseIntent === undefined ? { $exists: false } : position.partialCloseIntent,
    };
    const pending = {
      status: 'RECONCILIATION_PENDING', reconciliationCode: 'PAPER_ENTRY_POSITION_UNVERIFIED',
    };
    if (await paperPositionsDb.update(positionQuery, { $set: pending }) !== 1) return null;

    const lastDeal = entry.summary.entryDeals.at(-1);
    const binding = {
      mt5PositionId: positionId,
      mt5Comment: lastDeal.comment || position.mt5Comment || null,
      entryPrice: entry.summary.entryPrice,
      actualFilledVolume: entry.entryVolume,
      fillVolumeSource: 'EXACT_POSITION_ENTRY_DEALS',
      entryBindingVerified: true,
      mt5PositionIdCorrectedAt: now,
      mt5PositionIdCorrectionSource: 'exact_order_deals',
    };
    // Commit the ledger first. If activation fails, a retry proves the same order
    // and accepts the already-bound ledger before opening the local position.
    const ledgerQuery = {
      _id: ledger._id, accountKey: position.accountKey, positionDbId: position._id,
      mt5PositionId: ledger.mt5PositionId === undefined ? { $exists: false } : ledger.mt5PositionId,
      status: 'OPEN', riskAccountingOutbox: { $exists: false },
    };
    if (await tradeLogDb.update(ledgerQuery, { $set: {
      ...binding, mt5OrderId: orderId, mt5DealId: lastDeal.id,
      commission: entry.summary.commission, swap: entry.summary.swap, fee: entry.summary.fee,
    } }) !== 1) return null;

    const patch = { ...binding, mt5EntryDealId: lastDeal.id, brokerSymbol: entry.symbol,
      status: 'OPEN', reconciliationCode: null };
    if (await paperPositionsDb.update({ ...positionQuery, ...pending }, { $set: patch }) !== 1) return null;
    return { ...position, ...patch };
  }

  _isPaperAdoptionPending(position) {
    return position.syncSource === 'mt5_orphan_adoption'
      && position.status === 'RECONCILIATION_PENDING'
      && ['PENDING', 'UNCONFIRMED'].includes(position.adoptionLedgerState)
      && !position.partialCloseIntent
      && !['PREPARING', 'SUBMITTING', 'SUBMITTED', 'UNKNOWN'].includes(position.closeSubmissionState);
  }

  async _completePaperAdoption(position) {
    const query = {
      _id: position._id, accountKey: position.accountKey, mt5PositionId: position.mt5PositionId,
      status: 'RECONCILIATION_PENDING',
      adoptionLedgerState: { $in: ['PENDING', 'UNCONFIRMED'] },
      partialCloseIntent: position.partialCloseIntent === undefined ? { $exists: false } : position.partialCloseIntent,
      closeSubmissionState: { $nin: ['PREPARING', 'SUBMITTING', 'SUBMITTED', 'UNKNOWN'] },
    };
    try {
      const ledgers = await this._paperLedgerRows(position);
      if (ledgers.length > 1) throw new Error('PAPER_ADOPTION_LEDGER_AMBIGUOUS');
      const ledger = ledgers[0] || await TradeLog.logOpen({
        ...buildTradeAccountFields(position, { scope: 'paper', identitySource: 'mt5_orphan_observation' }),
        symbol: position.symbol,
        type: position.type,
        lotSize: position.lotSize,
        entryPrice: position.entryPrice,
        stopLoss: position.currentSl,
        takeProfit: position.currentTp,
        signalReason: 'Adopted from MT5 paper position',
        strategy: position.strategy,
        mt5PositionId: position.mt5PositionId,
        mt5Comment: position.mt5Comment,
        comment: position.comment,
        positionDbId: position._id,
        openedAt: position.openedAt,
      }, { id: 'paper-adoption:' + position.accountKey + ':' + position.mt5PositionId });
      if (!this._isOwnedOpenPaperLedger(ledger, position) || String(ledger.mt5PositionId) !== String(position.mt5PositionId)) {
        throw new Error('PAPER_ADOPTION_LEDGER_UNCONFIRMED');
      }
      const patch = { status: 'OPEN', adoptionLedgerState: 'CONFIRMED', adoptionLedgerId: ledger._id };
      if (await paperPositionsDb.update(query, { $set: patch }) !== 1) {
        throw new Error('PAPER_ADOPTION_ACTIVATION_UNCONFIRMED');
      }
      return { ...position, ...patch };
    } catch (error) {
      this.identityReviewPositionIds.add(position._id);
      // The activation may have committed before its acknowledgement was lost.
      // A retry may mark only a still-pending row, never revert an open one.
      await paperPositionsDb.update(query, { $set: { adoptionLedgerState: 'UNCONFIRMED' } })
        .catch(() => {});
      console.warn('[PaperTrading] Adopted position still pending:', error.code || error.message);
      return { ...position, adoptionLedgerState: 'UNCONFIRMED' };
    }
  }

  async _adoptPaperPositionFromMt5(mt5Position, now = new Date(), accountInfo) {
    // Caller brackets getPositions with matching account observations; this is
    // current-position attribution, never proof of historical entry ownership.
    const { fields: accountFields } = this._paperSnapshotAccount(accountInfo);
    const side = String(mt5Position?.type || '').toUpperCase();
    if (side !== 'BUY' && side !== 'SELL') return null;

    const symbol = String(mt5Position?.symbol || '').trim();
    if (!symbol || !validTicket(mt5Position?.id) || !(Number(mt5Position.volume) > 0)) return null;

    const entryPrice = Number(mt5Position.openPrice ?? mt5Position.currentPrice);
    const currentPrice = Number(mt5Position.currentPrice ?? entryPrice);
    const openedAtMs = toEpochMs(mt5Position.time);
    const openedAt = openedAtMs ? new Date(openedAtMs) : now;
    const mt5Comment = normalizeComparableText(mt5Position.comment);
    const strategy = parseStrategyFromBrokerComment(mt5Comment) || 'Unknown';
    const lotSize = Number(mt5Position.volume) || 0;
    const currentSl = mt5Position.stopLoss ?? null;
    const currentTp = mt5Position.takeProfit ?? null;
    const unrealizedPl = Number(mt5Position.unrealizedProfit ?? mt5Position.profit) || 0;

    const position = await paperPositionsDb.insert({
      ...accountFields,
      symbol,
      type: side,
      entryPrice: Number.isFinite(entryPrice) ? entryPrice : currentPrice,
      currentSl,
      currentTp,
      lotSize,
      originalLotSize: lotSize,
      mt5PositionId: String(mt5Position.id),
      brokerSymbol: symbol,
      brokerMagic: mt5Position.magic ?? null,
      mt5Comment,
      strategy,
      comment: buildTradeComment({ symbol, signal: side, strategy, reason: 'Adopted from MT5 paper position' }, mt5Comment),
      confidence: null,
      rawConfidence: null,
      reason: 'Adopted from MT5 paper position',
      atrAtEntry: 0,
      currentPrice: Number.isFinite(currentPrice) ? currentPrice : null,
      unrealizedPl,
      maxFavourablePrice: Number.isFinite(entryPrice) ? entryPrice : currentPrice,
      openedAt,
      status: 'RECONCILIATION_PENDING',
      syncSource: 'mt5_orphan_adoption',
      adoptionLedgerState: 'PENDING',
      adoptedAt: now,
    });

    const adopted = await this._completePaperAdoption(position);
    if (adopted.status !== 'OPEN') return adopted;

    auditService.orderOpened({
      symbol,
      strategy,
      module: 'paperTradingService',
      scope: 'paper',
      signal: side,
      calculatedLot: lotSize,
      price: Number.isFinite(entryPrice) ? entryPrice : currentPrice,
      sl: currentSl,
      tp: currentTp,
      positionDbId: position._id,
      reasonText: `Adopted existing MT5 paper position ${side} ${lotSize} ${symbol}`,
      details: {
        mt5PositionId: String(mt5Position.id),
        mt5Comment,
        syncSource: 'mt5_orphan_adoption',
      },
    });

    return adopted;
  }

  _isProtectedPosition(position, instrument) {
    if (!instrument) return false;

    const entryPrice = Number(position?.entryPrice);
    const currentSl = Number(position?.currentSl);
    if (!Number.isFinite(entryPrice) || entryPrice <= 0 || !Number.isFinite(currentSl) || currentSl <= 0) {
      return false;
    }

    const plan = breakevenService.getPositionExitPlan(position);
    const spreadCompensation = plan?.breakeven?.includeSpreadCompensation
      ? Number(instrument.spread || 0) * Number(instrument.pipSize || 0)
      : 0;
    const bufferDistance = Number(plan?.breakeven?.extraBufferPips || 0) * Number(instrument.pipSize || 0);
    const threshold = String(position?.type || '').toUpperCase() === 'SELL'
      ? entryPrice - spreadCompensation - bufferDistance
      : entryPrice + spreadCompensation + bufferDistance;

    if (String(position?.type || '').toUpperCase() === 'SELL') {
      return currentSl <= threshold;
    }
    return currentSl >= threshold;
  }

  async _resolvePaperMarketStopState(position, mt5Position, now = new Date()) {
    const symbol = position?.symbol || mt5Position?.symbol;
    if (!symbol) {
      return { active: false, reason: 'NO_SYMBOL' };
    }

    const crypto = isCryptoSymbol(symbol);

    try {
      const priceData = await mt5Service.getPrice(symbol);
      const tradeModeName = getTradeModeName(priceData);
      if (MARKET_STOP_UNTRADEABLE_MODES.has(tradeModeName)) {
        return {
          active: true,
          reason: `TRADE_MODE_${tradeModeName}`,
          details: { symbol, tradeModeName, crypto },
        };
      }

      const side = String(position?.type || '').toUpperCase();
      const quote = side === 'SELL' ? Number(priceData.ask) : Number(priceData.bid);
      const fallbackQuote = Number(mt5Position?.currentPrice ?? position?.currentPrice);
      if (!crypto && !Number.isFinite(quote) && !Number.isFinite(fallbackQuote)) {
        return {
          active: true,
          reason: 'PRICE_UNAVAILABLE',
          details: { symbol, crypto },
        };
      }

      const tickEpochMs = getPriceTickEpochMs(priceData);
      if (!crypto && tickEpochMs) {
        const tickAgeMs = now.getTime() - tickEpochMs;
        if (tickAgeMs > MARKET_STOP_STALE_TICK_MS) {
          return {
            active: true,
            reason: 'STALE_TICK',
            details: {
              symbol,
              crypto,
              tickTime: new Date(tickEpochMs).toISOString(),
              tickAgeSeconds: Math.round(tickAgeMs / 1000),
            },
          };
        }
      }

      return { active: false, reason: 'MARKET_OPEN', details: { symbol, crypto } };
    } catch (err) {
      const explicitReason = getMarketStopReasonFromError(err);
      if (explicitReason) {
        return {
          active: true,
          reason: explicitReason,
          details: {
            symbol,
            crypto,
            message: err.message,
          },
        };
      }

      if (!crypto) {
        return {
          active: true,
          reason: 'PRICE_UNAVAILABLE',
          details: {
            symbol,
            crypto,
            message: err.message,
          },
        };
      }

      return {
        active: false,
        reason: 'CRYPTO_PRICE_UNAVAILABLE_IGNORED',
        details: {
          symbol,
          crypto,
          message: err.message,
        },
      };
    }
  }

  async _applyPaperMarketStopState(position, marketState, now = new Date()) {
    const existing = position?.marketStop || null;
    const active = marketState?.active === true;
    const existingActive = existing?.active === true;
    const nowDate = now instanceof Date ? now : new Date(now);

    if (active) {
      const nextMarketStop = {
        active: true,
        startedAt: existingActive && existing?.startedAt ? existing.startedAt : nowDate,
        endedAt: null,
        reason: marketState.reason || 'MARKET_STOP',
        detectedAt: existingActive && existing?.detectedAt ? existing.detectedAt : nowDate,
        updatedAt: nowDate,
        details: marketState.details || null,
      };

      const reasonChanged = existingActive && existing?.reason !== nextMarketStop.reason;
      if (existingActive && !reasonChanged) {
        return { active: true, changed: false, position };
      }

      await paperPositionsDb.update(
        { _id: position._id },
        { $set: { marketStop: nextMarketStop } }
      );

      return {
        active: true,
        changed: true,
        position: { ...position, marketStop: nextMarketStop },
      };
    }

    if (existingActive) {
      const nextMarketStop = {
        ...existing,
        active: false,
        endedAt: nowDate,
        resolvedAt: nowDate,
        resolvedReason: marketState?.reason || 'MARKET_OPEN',
      };

      await paperPositionsDb.update(
        { _id: position._id },
        { $set: { marketStop: nextMarketStop } }
      );

      return {
        active: false,
        changed: true,
        position: { ...position, marketStop: nextMarketStop },
      };
    }

    return { active: false, changed: false, position };
  }

  async _buildPositionContexts(positions, now, forcedSyncReason = null) {
    const contexts = [];
    const strategyInstanceCache = new Map();
    let ensuredCalendar = false;

    const getCachedStrategyInstance = async (position) => {
      const strategyName = position?.strategy;
      if (!strategyName) return null;
      const cacheKey = `${position.symbol}:${strategyName}`;
      if (!strategyInstanceCache.has(cacheKey)) {
        strategyInstanceCache.set(cacheKey, getStrategyInstance(position.symbol, strategyName, {
          scope: 'paper',
        }).catch(() => null));
      }
      return strategyInstanceCache.get(cacheKey);
    };

    for (const position of positions) {
      const key = this._getPositionKey(position);
      if (this._isCloseReconciliationPending(position)) {
        contexts.push({ key, position, state: 'reconciliation_pending', dueLight: false, dueHeavy: false,
          lightCadenceMs: 0, heavyCadenceMs: 0, scanReason: 'reconciliation_pending' });
        continue;
      }
      const instrument = getInstrument(position.symbol);
      const categoryContext = resolveCategoryContext(position.symbol, instrument?.category, { warnSource: 'paper_position_monitor' });

      if (this._isMarketStoppedPosition(position)) {
        const cadenceProfile = getPositionCadenceProfile(categoryContext.category, 'normal');
        contexts.push({
          key,
          position,
          category: categoryContext.category,
          rawCategory: categoryContext.rawCategory,
          categoryFallback: categoryContext.categoryFallback,
          state: 'market_stopped',
          blackoutEvent: null,
          marketStop: position.marketStop,
          lightCadenceMs: cadenceProfile.lightCadenceMs,
          heavyCadenceMs: cadenceProfile.heavyCadenceMs,
          dueLight: false,
          dueHeavy: false,
          scanReason: 'market_stopped',
        });
        continue;
      }

      const strategyInstance = await getCachedStrategyInstance(position);
      const newsConfig = strategyInstance?.newsBlackout || null;

      let state = 'normal';
      let blackoutEvent = null;
      if (newsConfig?.enabled) {
        if (!ensuredCalendar) {
          await economicCalendarService.ensureCalendar();
          ensuredCalendar = true;
        }
        const blackout = economicCalendarService.isInBlackout(position.symbol, now, newsConfig);
        if (blackout.blocked) {
          state = 'news_fast_mode';
          blackoutEvent = blackout.event || null;
        }
      }

      if (state !== 'news_fast_mode') {
        const openedAt = position?.openedAt ? new Date(position.openedAt) : null;
        if (openedAt && !Number.isNaN(openedAt.getTime()) && (now.getTime() - openedAt.getTime()) < JUST_OPENED_WINDOW_MS) {
          state = 'just_opened';
        } else if (this._isProtectedPosition(position, instrument)) {
          state = 'protected';
        }
      }

      const cadenceProfile = getPositionCadenceProfile(categoryContext.category, state);
      const lastLightScanAt = this.lastLightScanAt.get(key) || null;
      const lastHeavyScanAt = this.lastHeavyScanAt.get(key) || null;
      const forcedSync = Boolean(forcedSyncReason);
      const dueLight = forcedSync
        || !lastLightScanAt
        || (now.getTime() - lastLightScanAt.getTime()) >= cadenceProfile.lightCadenceMs;
      const dueHeavy = forcedSync
        || !lastHeavyScanAt
        || (now.getTime() - lastHeavyScanAt.getTime()) >= cadenceProfile.heavyCadenceMs;

      contexts.push({
        key,
        position,
        category: categoryContext.category,
        rawCategory: categoryContext.rawCategory,
        categoryFallback: categoryContext.categoryFallback,
        state,
        blackoutEvent,
        lightCadenceMs: cadenceProfile.lightCadenceMs,
        heavyCadenceMs: cadenceProfile.heavyCadenceMs,
        dueLight,
        dueHeavy,
        scanReason: getScanReason(state, forcedSync),
      });
    }

    return contexts;
  }

  _buildMonitorStatus(contexts, now, forcedSyncReason = null) {
    const lightDuePositions = [];
    const heavyDuePositions = [];
    const fastModePositions = [];
    const marketStoppedPositions = [];
    const lightCadenceMs = contexts.length > 0
      ? Math.min(...contexts.map((context) => context.lightCadenceMs))
      : 0;
    const heavyCadenceMs = contexts.length > 0
      ? Math.min(...contexts.map((context) => context.heavyCadenceMs))
      : 0;

    for (const context of contexts) {
      const lightNextScanAt = context.dueLight
        ? new Date(now.getTime() + context.lightCadenceMs)
        : new Date((this.lastLightScanAt.get(context.key) || now).getTime() + context.lightCadenceMs);
      const heavyNextScanAt = context.dueHeavy
        ? new Date(now.getTime() + context.heavyCadenceMs)
        : new Date((this.lastHeavyScanAt.get(context.key) || now).getTime() + context.heavyCadenceMs);

      const basePayload = {
        symbol: context.position.symbol,
        strategy: context.position.strategy || null,
        category: context.category,
        categoryFallback: context.categoryFallback === true,
        state: context.state,
      };

      if (context.dueLight) {
        lightDuePositions.push({
          ...basePayload,
          scanMode: 'light',
          scanReason: context.scanReason,
          nextScanAt: toIsoOrNull(lightNextScanAt),
        });
      }

      if (context.dueHeavy) {
        heavyDuePositions.push({
          ...basePayload,
          scanMode: 'heavy',
          scanReason: context.scanReason,
          nextScanAt: toIsoOrNull(heavyNextScanAt),
        });
      }

      if (context.state === 'news_fast_mode') {
        fastModePositions.push({
          ...basePayload,
          scanMode: 'light',
          scanReason: 'news_fast_mode',
          nextScanAt: toIsoOrNull(lightNextScanAt),
          blackoutEvent: context.blackoutEvent || null,
        });
      }

      if (context.state === 'market_stopped') {
        marketStoppedPositions.push({
          ...basePayload,
          scanReason: 'market_stopped',
          marketStop: context.marketStop || context.position.marketStop || null,
        });
      }
    }

    return {
      running: this.running,
      intervalMs: this.running ? this.monitorBaseTickMs : 0,
      baseTickMs: this.monitorBaseTickMs,
      lightCadenceMs,
      heavyCadenceMs,
      lightDuePositions,
      heavyDuePositions,
      fastModePositions,
      marketStoppedPositions,
      lastScanAt: toIsoOrNull(now),
      lastForcedSyncAt: forcedSyncReason ? toIsoOrNull(now) : this.monitorStatus.lastForcedSyncAt || null,
    };
  }

  _buildScanMetadataMap(contexts, scanMode, now) {
    const metadata = new Map();
    for (const context of contexts) {
      metadata.set(context.key, {
        symbol: context.position.symbol,
        strategy: context.position.strategy || null,
        category: context.category,
        categoryFallback: context.categoryFallback === true,
        scanMode,
        scanReason: context.scanReason,
        nextScanAt: toIsoOrNull(new Date(now.getTime() + (scanMode === 'light' ? context.lightCadenceMs : context.heavyCadenceMs))),
      });
    }
    return metadata;
  }

  _getScheduler() {
    if (!this.scheduler) {
      this.scheduler = new CadenceScheduler({
        name: 'paper-trading',
        buildAssignments: async (bucket) => {
          const assignments = await this._getActiveAssignments();
          return assignments
            .filter((assignment) => assignment.cadenceMs === bucket.cadenceMs)
            .map((assignment) => ({
              symbol: assignment.symbol,
              strategyType: assignment.strategyType,
              strategyInstance: assignment.strategyInstance,
              category: assignment.category,
              categoryFallback: assignment.categoryFallback,
              scanMode: 'signal',
              scanReason: 'cadence',
            }));
        },
        runAssignments: async (analysisTasks) => {
          await this._runAnalysisCycle(analysisTasks);
          await this.syncMonitorNow('forced_sync');
        },
        onError: (error, bucket) => {
          console.error(`[PaperTrading ${bucket.timeframe}] Trading loop error:`, error.message);
        },
      });
    }

    return this.scheduler;
  }

  /**
   * Start paper trading mode
   * Connects to MT5 demo account and begins the analysis/execution loop
   */
  async ensureConnected() {
    if (!mt5Service.isConnected()) {
      await mt5Service.connect();
    }

    const accountInfo = await mt5Service.getAccountInfo();
    if (typeof mt5Service.validateRuntimeAccountIdentity === 'function') {
      mt5Service.validateRuntimeAccountIdentity(accountInfo);
    }
    mt5Service.ensurePaperTradingAccount(accountInfo);
    const runtimeIdentity = typeof mt5Service.buildRuntimeIdentityStatus === 'function'
      ? mt5Service.buildRuntimeIdentityStatus(accountInfo)
      : null;

    return {
      success: true,
      accountInfo,
      runtimeIdentity,
    };
  }

  async start() {
    if (this.running) {
      return { success: false, message: 'Paper trading is already running' };
    }

    try {
      const { accountInfo, runtimeIdentity } = await this.ensureConnected();
      console.log(`[PaperTrading] Connected to account: ${accountInfo.login} | Server: ${accountInfo.server}`);
      console.log(`[PaperTrading] Balance: ${accountInfo.balance} ${accountInfo.currency} | Leverage: 1:${accountInfo.leverage}`);

      // Initialize strategy configs in DB
      await Strategy.initDefaults(strategyEngine.getStrategiesInfo());

      // Enable trading flag for risk manager
      process.env.PAPER_TRADING_ENABLED = 'true';

      // Start position monitor (sync MT5 demo positions with local DB)
      this.running = true;
      this.startedAt = new Date();
      this._startPositionMonitor();
      this._startTradingLoop();

      // Notify via Telegram
      await notificationHubService.enqueueTelegram({
        type: 'system',
        scope: 'paper',
        priority: 6,
        title: 'Paper trading started',
        message: `<b>System: START</b>\n\nPaper Trading started\n`
          + `Account: ${accountInfo.login}\n`
          + `Balance: ${accountInfo.balance} ${accountInfo.currency}\n`
          + `Leverage: 1:${accountInfo.leverage}`,
        immediate: true,
      });

      // Broadcast via WebSocket
      websocketService.broadcast('status', 'paper_trading_started', {
        account: accountInfo.login,
        balance: accountInfo.balance,
        currency: accountInfo.currency,
      });

      return {
        success: true,
        message: 'Paper trading started',
        data: {
          account: {
            login: accountInfo.login,
            balance: accountInfo.balance,
            equity: accountInfo.equity,
            currency: accountInfo.currency,
            leverage: accountInfo.leverage,
            mode: mt5Service.getAccountModeName(accountInfo),
          },
          runtimeIdentity,
        },
      };
    } catch (err) {
      console.error('[PaperTrading] Start error:', err.message);
      this.running = false;
      return { success: false, message: err.message };
    }
  }

  async resetBaseline({ actor = 'manual-reset' } = {}) {
    const check = async () => buildResetBaselineAvailability(this.running, await paperPositionsDb.find({}));
    const blocked = availability => ({ success: false, code: 'PAPER_BASELINE_RESET_BLOCKED', ...availability });
    try {
      const initialAvailability = await check();
      if (!initialAvailability.allowed) return blocked(initialAvailability);

      const { accountInfo, runtimeIdentity } = await this.ensureConnected();
      const { accountKey } = buildTradeAccountFields(accountInfo);
      if (!accountKey || !accountInfo.bridgeSessionId) {
        return { success: false, code: 'PAPER_BASELINE_ACCOUNT_UNVERIFIED', message: 'Paper account identity is unverified' };
      }
      const matchesAccount = current => buildTradeAccountFields(current).accountKey === accountKey
        && current.currency === accountInfo.currency && current.bridgeSessionId === accountInfo.bridgeSessionId;
      const result = await withAccountEntryLock('paper', accountKey, async () => {
        const availability = await check();
        if (!availability.allowed) return blocked(availability);
        const before = await mt5Service.getAccountInfo();
        const positions = await mt5Service.getPositions({ requireComplete: true });
        const orders = await mt5Service.getOrders({ requireComplete: true });
        const after = await mt5Service.getAccountInfo();
        if (!matchesAccount(before) || !matchesAccount(after) || !Array.isArray(positions) || !Array.isArray(orders)) {
          return { success: false, code: 'PAPER_BASELINE_BROKER_STATE_UNVERIFIED', message: 'Paper broker state is unverified' };
        }
        if (positions.length || orders.length) {
          return { success: false, code: 'PAPER_BASELINE_BROKER_EXPOSURE', message: 'Settle the open positions and orders on the Paper account before resetting initial funds' };
        }
        if (![after.balance, after.equity].every(value => Number.isFinite(value) && value >= 0)) {
          return { success: false, code: 'PAPER_BASELINE_ACCOUNT_UNVERIFIED', message: 'Paper balance or equity is unverified' };
        }
        const finalAvailability = await check();
        if (!finalAvailability.allowed) return blocked(finalAvailability);

        const baseline = await PaperTradingState.saveBaseline({
          resetAt: new Date(),
          initialBalance: after.balance,
          initialEquity: after.equity,
          currency: after.currency || null,
          account: buildBaselineAccount(after),
          actor,
        });
        if (typeof riskManager.resetAccountState === 'function') {
          await riskManager.resetAccountState(after, 'paper');
        }
        return { success: true, message: 'Paper trading baseline reset', data: {
          resetAt: baseline.resetAt, initialBalance: baseline.initialBalance, initialEquity: baseline.initialEquity,
          currency: baseline.currency, account: baseline.account, baseline, runtimeIdentity,
        } };
      });
      if (!result.success) return result;
      const { baseline } = result.data;

      websocketService.broadcast('status', 'paper_trading_reset', result.data);

      try {
        await notificationHubService.enqueueTelegram({
          type: 'system',
          scope: 'paper',
          priority: 6,
          title: 'Paper trading baseline reset',
          message: `<b>System: PAPER RESET</b>\n\nPaper Trading initial funds reset\n`
            + `Account: ${baseline.account?.login || '-'}\n`
            + `Initial Balance: ${baseline.initialBalance} ${baseline.currency || ''}\n`
            + `Initial Equity: ${baseline.initialEquity} ${baseline.currency || ''}\n`
            + `Reset At: ${baseline.resetAt.toISOString()}`,
          immediate: true,
        });
      } catch (notificationError) {
        console.warn('[PaperTrading] Reset notification failed:', notificationError.message);
      }

      return result;
    } catch (err) {
      console.error('[PaperTrading] Reset baseline error:', err.message);
      return { success: false, message: err.message };
    }
  }

  /**
   * Stop paper trading mode
   */
  async stop() {
    if (!this.running) {
      return { success: false, message: 'Paper trading is not running' };
    }

    process.env.PAPER_TRADING_ENABLED = 'false';

    if (this.scheduler) {
      this.scheduler.stop();
      this.scheduler = null;
    }

    if (this.monitorInterval) {
      clearInterval(this.monitorInterval);
      this.monitorInterval = null;
    }
    this.monitorProcessing = false;
    this.pendingMonitorSyncReason = null;
    this.lastLightScanAt.clear();
    this.lastHeavyScanAt.clear();
    this.knownPositionKeys.clear();
    this.monitorStatus = this._buildEmptyMonitorStatus();

    this.running = false;
    const runtime = this.startedAt ? TradeLog.formatHoldingTime(Date.now() - this.startedAt.getTime()) : 'N/A';
    this.startedAt = null;

    await notificationHubService.enqueueTelegram({
      type: 'system',
      scope: 'paper',
      priority: 6,
      title: 'Paper trading stopped',
      message: `<b>System: STOP</b>\n\nPaper Trading stopped\nRuntime: ${runtime}`,
      immediate: true,
    });

    websocketService.broadcast('status', 'paper_trading_stopped', { runtime });

    console.log(`[PaperTrading] Stopped (runtime: ${runtime})`);
    return { success: true, message: 'Paper trading stopped', runtime };
  }

  /**
   * Start the strategy analysis and trade execution loop
   */
  _startTradingLoop() {
    this._getScheduler().start();
    console.log('[PaperTrading] Multi-cadence trading loop started');
  }

  /**
   * Run one full analysis cycle across all enabled symbols
   */
  async _runAnalysisCycle(analysisTasks = null) {
    if (!mt5Service.isConnected()) return;

    const resolvedTasks = Array.isArray(analysisTasks) ? analysisTasks : await this._getActiveAssignments();
    const activeAssignments = Array.isArray(resolvedTasks) ? resolvedTasks.length : 0;

    if (activeAssignments === 0) {
      console.log('[PaperTrading] No enabled strategy assignments to analyze');
      return;
    }

    // Run strategy engine analysis
    await strategyEngine.analyzeAll(
      // Candle data fetcher — request the latest `count` bars (no startTime)
      async (symbol, timeframe, count) => {
        const candles = await mt5Service.getCandles(symbol, timeframe, null, count);
        if (candles && candles.length > 0) {
          console.log(
            `[PaperTrading] Candles fetched: ${symbol} ${timeframe} `
            + `| requested=${count} received=${candles.length} `
            + `| first=${candles[0].time} last=${candles[candles.length - 1].time}`
          );
        } else {
          console.log(
            `[PaperTrading] Candles fetched: ${symbol} ${timeframe} `
            + `| requested=${count} received=0`
          );
        }
        return candles;
      },
      // Signal handler — execute paper trade
      async (signal) => {
        await this._executePaperTrade(signal);
      },
      null,
      { scope: 'paper', mode: 'paper', analysisTasks: resolvedTasks }
    );
  }

  /**
   * Public entry point for SymbolCustom paper-only signals.
   * Keeps SymbolCustom integration on the existing paper execution path.
   */
  async submitSymbolCustomSignal(signal) {
    const metadata = {
      ...(signal?.metadata || {}),
      source: 'symbolCustom',
      symbolCustomId: signal?.symbolCustomId || signal?.metadata?.symbolCustomId || null,
      symbolCustomName: signal?.symbolCustomName || signal?.metadata?.symbolCustomName || null,
      logicName: signal?.logicName || signal?.metadata?.logicName || null,
      candidatePreset: signal?.candidatePreset || signal?.metadata?.candidatePreset || null,
      setupType: signal?.setupType || signal?.metadata?.setupType || 'symbol_custom',
      scope: 'paper',
      parameterSnapshot: signal?.parameterSnapshot || signal?.metadata?.parameterSnapshot || signal?.parameters || {},
      strategyType: 'SymbolCustom',
    };
    const payload = {
      ...(signal || {}),
      scope: 'paper',
      source: 'symbolCustom',
      setupType: metadata.setupType,
      strategy: signal?.strategy || signal?.symbolCustomName,
      strategyType: signal?.strategyType || 'SymbolCustom',
      candidatePreset: metadata.candidatePreset,
      parameterSnapshot: metadata.parameterSnapshot,
      metadata,
    };

    return this._executePaperTrade(payload);
  }

  /**
   * Execute a paper trade on MT5 demo account with full logging
   * @param {object} signal - Strategy signal
   */
  async submitManualSignal(signal, options = {}) {
    await this.ensureConnected();
    return this._executePaperTrade({ ...signal, source: 'manual_debug' }, options);
  }

  async _executePaperTrade(signal, { requestedVolume } = {}) {
    if (!['BUY', 'SELL'].includes(signal.signal)) return { success: false, status: 'REJECTED', code: 'NO_TRADE_SIGNAL' };
    let accountInfo;
    try {
      accountInfo = await mt5Service.getAccountInfo();
    } catch (error) {
      return { success: false, status: 'REJECTED', code: error.code || 'PAPER_ACCOUNT_UNAVAILABLE', message: error.message };
    }
    const { accountKey } = buildTradeAccountFields(accountInfo || {});
    return withAccountEntryLock('paper', accountKey, () => this._executePaperTradeUnlocked(signal, accountInfo, requestedVolume));
  }

  async _executePaperTradeUnlocked(signal, accountInfo, requestedVolume) {
    let preflight = null;
    let intent = null;
    let orderSendAttempted = false;
    let brokerAccepted = false;

    try {
      mt5Service.ensurePaperTradingAccount(accountInfo);
      const accountFields = buildTradeAccountFields(accountInfo, {
        scope: 'paper',
        identitySource: 'paper_executor',
      });
      const priceData = await mt5Service.getPrice(signal.symbol);
      const quotedEntryPrice = signal.signal === 'BUY' ? priceData.ask : priceData.bid;
      signal.entryPrice = quotedEntryPrice;

      // Validate through risk manager (uses paper positions DB)
      let riskCheck = capRequestedVolume(await this._validatePaperTrade(signal, accountInfo), requestedVolume);
      if (!riskCheck.allowed) {
        await this._recordAudit('risk', 'BLOCKED', signal, {
          message: riskCheck.reason,
          code: 'RISK_RULE',
          codeName: 'RISK_RULE',
          volume: riskCheck.lotSize || null,
          accountInfo,
          details: { riskCheck },
        });
        console.log(`[PaperTrading] Trade rejected: ${signal.symbol} - ${riskCheck.reason}`);
        this._broadcastRejection(signal, riskCheck.reason, {
          stage: 'risk',
          code: 'RISK_RULE',
          codeName: 'RISK_RULE',
        });
        return { success: false, status: 'REJECTED', code: riskCheck.reasonCode || 'RISK_RULE',
          message: riskCheck.reason, orderSendAttempted: false };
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

      // Execute on MT5 demo account
      const brokerComment = 'qmp_' + randomBytes(12).toString('hex');
      const tradeComment = buildTradeComment(signal, buildBrokerComment(signal, 'PT'));
      preflight = await mt5Service.preflightOrder(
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
          details: {
            ...preflight,
            preflightAllowed: preflight.allowed,
            preflightRetcode: preflight.retcode,
            preflightRetcodeName: preflight.retcodeName,
          },
        });
        auditService.preflightRejected({
          symbol: signal.symbol,
          strategy: signal.strategy,
          module: 'paperTradingService',
          scope: 'paper',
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
        return { success: false, status: 'REJECTED', code: preflight.retcodeName || 'PREFLIGHT_REJECTED',
          message: preflightMessage, orderSendAttempted: false };
      }
      riskCheck = applyApprovedEntry(signal, riskCheck, preflight);
      const brokerSymbol = preflight.entryAuthorization?.request.symbol || this._paperBrokerSymbol(signal);
      const candleEpoch = toEpochMs(signal.entryCandleTime || signal.setupCandleTime || signal.timestamp);
      const paperSignalKey = candleEpoch == null ? null : createHash('sha256').update(JSON.stringify([
        accountFields.accountKey, brokerSymbol, signal.signal, signal.symbolCustomId || signal.strategy,
        signal.entryTimeframe || signal.setupTimeframe, candleEpoch,
      ])).digest('hex');
      const pending = await paperPositionsDb.findOne({ accountKey: accountFields.accountKey, brokerSymbol, paperEntryState: 'PENDING' });
      const duplicate = paperSignalKey && (await paperPositionsDb.findOne({ paperSignalKey })
        || await tradeLogDb.findOne({ paperSignalKey }));
      if (pending || duplicate) {
        return { success: false, status: pending ? 'PENDING' : 'REJECTED',
          code: pending ? 'PAPER_ENTRY_RECONCILIATION_PENDING' : 'PAPER_SIGNAL_ALREADY_EXECUTED',
          orderSendAttempted: false };
      }
      // Netting accounts must not merge a new intent into another lifecycle.
      if (accountInfo.marginMode !== 2 && preflight.entryAuthorization) {
        const positions = await mt5Service.getPositions();
        const orders = await mt5Service.getOrders();
        if (!Array.isArray(positions) || !Array.isArray(orders)
          || [...positions, ...orders].some(row => row.symbol === brokerSymbol)) {
          return { success: false, status: 'REJECTED', code: 'PAPER_NETTING_SYMBOL_NOT_FLAT', orderSendAttempted: false };
        }
      }
      const activeProfile = await RiskProfile.getActive();
      const strategyRecord = signal.strategy ? await Strategy.findByName(signal.strategy) : null;
      const breakevenConfig = signal.effectiveBreakeven || signal.effectiveTradeManagement?.breakeven
        || breakevenService.resolveEffectiveBreakeven(activeProfile, strategyRecord);
      const exitPlan = signal.effectiveExitPlan
        || breakevenService.resolveEffectiveExitPlan(activeProfile, strategyRecord, signal.exitPlan || null);
      intent = await paperPositionsDb.insert({
        ...accountFields, symbol: signal.symbol, type: signal.signal, strategy: signal.strategy,
        brokerSymbol, brokerMagic: 202400, mt5Comment: brokerComment, comment: tradeComment,
        paperSignalKey, paperEntryState: 'PENDING', status: 'RECONCILIATION_PENDING',
        reconciliationCode: 'PAPER_ENTRY_SUBMISSION_PENDING', entryBindingVerified: false,
        requestedVolume: riskCheck.lotSize, actualFilledVolume: null, remainingEntryVolume: riskCheck.lotSize,
        mt5OrderId: null, mt5PositionId: null, mt5EntryDealId: null,
        entryAuthorization: preflight.entryAuthorization || null, intentCreatedAt: new Date(),
        pendingEntry: { signal, riskCheck, priceData, quotedEntryPrice, breakevenConfig, exitPlan,
          preflightRetcode: preflight.retcode ?? null, preflightRetcodeName: preflight.retcodeName ?? null },
      });
      this.activeEntryIntents.add(intent._id);
      orderSendAttempted = true;
      const result = await mt5Service.placeOrder(
        signal.symbol, signal.signal, riskCheck.lotSize, signal.sl, signal.tp, brokerComment,
        { accountInfo, preflight }
      );
      brokerAccepted = true;
      const pendingReceipt = await this._rememberPaperEntryReceipt(intent, result);
      const exactVolume = Number(result.entryDeal?.volume ?? result.executedVolume);
      if (Number(result.retcode) !== 10009 || !validTicket(pendingReceipt.mt5PositionId)
        || !validTicket(pendingReceipt.mt5OrderId) || !validTicket(pendingReceipt.mt5EntryDealId)
        || !Number.isFinite(exactVolume) || Math.abs(exactVolume - intent.requestedVolume) > Math.max(1e-8, intent.requestedVolume * 1e-6)
        || !Number.isFinite(Number(result.entryDeal?.price)) || Number(result.entryDeal.price) <= 0
        || (intent.entryAuthorization && result.entryProtection?.passed !== true)) {
        if (Number(result.retcode) === 10009 && validTicket(pendingReceipt.mt5PositionId)
          && exactVolume > 0 && Math.abs(exactVolume - intent.requestedVolume) <= Math.max(1e-8, intent.requestedVolume * 1e-6)) {
          await containConfirmedProtectionBreach({ store: paperPositionsDb, localId: intent._id, brokerService: mt5Service,
            orderResult: { ...result, entryAuthorization: intent.entryAuthorization }, reasonCode: result.entryProtection?.code });
        }
        return { success: false, status: 'PENDING', code: pendingReceipt.reconciliationCode,
          brokerAccepted: true, orderSendAttempted: true, position: pendingReceipt };
      }
      const position = await this._completePaperEntry(pendingReceipt, result);
      try {
        await this.syncMonitorNow('forced_sync');
      } catch (syncError) {
        console.warn('[PaperTrading] Post-open monitor sync failed:', syncError.message);
      }
      return { success: true, status: 'FILLED', brokerAccepted: true, orderSendAttempted: true, position };
    } catch (err) {
      const definiteReject = err.details?.orderSendAttempted === false
        || (typeof err.code === 'number' && !mt5Service.isAmbiguousOrderSubmissionError?.(err));
      if (intent) {
        try {
          if (!orderSendAttempted || (!brokerAccepted && definiteReject)) {
            await paperPositionsDb.remove({ _id: intent._id, paperEntryState: 'PENDING' });
          } else if (err.orderResult) {
            brokerAccepted = true;
            await this._rememberPaperEntryReceipt(intent, err.orderResult);
          }
        } catch (trackingError) {
          console.warn('[PaperTrading] Entry intent remains reserved:', trackingError.message);
        }
      }
      console.error(`[PaperTrading] Execute error for ${signal.symbol}:`, err.message);
      try {
        let mt5Connected = null;
        let mt5ConnectionCheckError = null;
        try {
          mt5Connected = typeof mt5Service.isConnected === 'function' ? mt5Service.isConnected() : null;
        } catch (connectionCheckError) {
          mt5ConnectionCheckError = connectionCheckError.message;
        }
        const runtimeSwitches = buildPaperRuntimeSwitchSnapshot(signal, {
          mt5Connected,
          mt5ConnectionCheckError,
          failureMessage: err.message,
        });
        console.warn(`[PaperTrading] Runtime switches on paper execution failure: ${JSON.stringify(runtimeSwitches)}`);

        const accountInfo = mt5Connected ? await mt5Service.getAccountInfo() : null;
        const auditCode = err.code ?? err.details?.retcode ?? null;
        const auditCodeName = err.codeName ?? err.details?.retcodeName ?? null;
        const auditStage = err.method === 'placeOrder'
          ? 'order_send'
          : err.method === 'preflightOrder'
            ? 'preflight'
            : 'execution';

        await this._recordAudit(auditStage, 'ERROR', signal, {
          message: err.message,
          code: auditCode,
          codeName: auditCodeName,
          accountInfo,
          details: {
            ...(err.details || { method: err.method || null }),
            preflightAllowed: preflight?.allowed ?? null,
            preflightRetcode: preflight?.retcode ?? null,
            preflightRetcodeName: preflight?.retcodeName ?? null,
            sendRetcode: err.details?.retcode ?? err.code ?? null,
            sendRetcodeName: err.details?.retcodeName ?? err.codeName ?? null,
            runtimeSwitches,
          },
        });
        auditService.orderFailed({
          symbol: signal.symbol,
          strategy: signal.strategy,
          module: 'paperTradingService',
          scope: 'paper',
          signal: signal.signal,
          mt5Retcode: typeof auditCode === 'number' ? auditCode : null,
          reasonCode: auditCodeName || `ORDER_FAILED:${auditStage}`,
          reasonText: err.message,
          details: {
            ...(err.details || { method: err.method || null, stage: auditStage }),
            preflightAllowed: preflight?.allowed ?? null,
            preflightRetcode: preflight?.retcode ?? null,
            preflightRetcodeName: preflight?.retcodeName ?? null,
            sendRetcode: err.details?.retcode ?? err.code ?? null,
            sendRetcodeName: err.details?.retcodeName ?? err.codeName ?? null,
            runtimeSwitches,
          },
        });
        this._broadcastRejection(signal, err.message, {
          stage: auditStage,
          code: auditCode,
          codeName: auditCodeName,
        });
      } catch (auditError) {
        console.error('[PaperTrading] Failed to record execution audit:', auditError.message);
      }
      const pending = Boolean(intent && orderSendAttempted && (brokerAccepted || !definiteReject));
      return { success: false, status: pending ? 'PENDING' : 'REJECTED',
        code: err.code || 'PAPER_ENTRY_FAILED', message: err.message,
        brokerAccepted, orderSendAttempted: orderSendAttempted && err.details?.orderSendAttempted !== false };
    } finally {
      if (intent) this.activeEntryIntents.delete(intent._id);
    }
  }

  async _rememberPaperEntryReceipt(intent, result) {
    const filled = Number(result.entryDeal?.volume ?? result.executedVolume);
    const patch = {
      mt5PositionId: consistentEntryTicket(result.positionId, result.entryDeal?.positionId),
      mt5OrderId: consistentEntryTicket(result.orderId, result.entryDeal?.orderId),
      mt5EntryDealId: [result.entryDeal?.id, result.dealId].filter(validTicket).map(String)[0] || null,
      provisionalFilledVolume: filled > 0 ? filled : null,
      remainingEntryVolume: filled > 0 ? Math.max(0, intent.requestedVolume - filled) : intent.requestedVolume,
      brokerRetcodeOpen: result.retcode ?? null,
      reconciliationCode: result.entryProtection?.code || 'PAPER_ENTRY_FINALITY_PENDING',
    };
    const count = await paperPositionsDb.update({ _id: intent._id, paperEntryState: 'PENDING' }, { $set: patch });
    if (count !== 1) throw Object.assign(new Error('Paper entry receipt write unconfirmed'), { code: 'PAPER_ENTRY_RECEIPT_UNCONFIRMED' });
    return { ...intent, ...patch };
  }

  async _recoverPaperEntryIntent(intent, accountInfo, now) {
    const authorization = intent.entryAuthorization;
    if (!authorization || this.activeEntryIntents.has(intent._id)) return null;
    const sameSession = async () => {
      const latest = await mt5Service.getAccountInfo();
      return latest.bridgeSessionId === accountInfo.bridgeSessionId
        && latest.currency === accountInfo.currency && latest.marginMode === accountInfo.marginMode
        && buildTradeAccountFields(latest).accountKey === intent.accountKey;
    };
    if (!await sameSession()) return null;
    let orderId = intent.mt5OrderId;
    const matches = row => row.symbol === intent.brokerSymbol && row.magic === intent.brokerMagic
      && row.comment === intent.mt5Comment;
    if (!validTicket(orderId)) {
      const orders = await mt5Service.getOrders();
      const start = new Date(new Date(intent.intentCreatedAt).getTime() - 6 * 3600000);
      const deals = await mt5Service.getDeals(start, new Date(now.getTime() + 6 * 3600000));
      if (!Array.isArray(orders) || !Array.isArray(deals) || !await sameSession()) return null;
      const ids = new Set([
        ...orders.filter(row => matches(row) && row.typeName === intent.type).map(row => row.id),
        ...deals.filter(row => matches(row) && row.entryName === 'IN' && row.typeName === intent.type).map(row => row.orderId),
      ].filter(validTicket).map(String));
      if (ids.size === 0) {
        const historicalId = await mt5Service.findHistoricalPaperEntryOrder(authorization, accountInfo,
          start, new Date(now.getTime() + 6 * 3600000));
        if (validTicket(historicalId)) ids.add(String(historicalId));
      }
      if (ids.size !== 1) return null;
      [orderId] = ids;
    }
    const finality = await mt5Service.getEntryOrderFinality(orderId, authorization, accountInfo);
    if (!finality?.terminal || finality.orderId !== String(orderId)
      || ![2, 4, 5, 6].includes(finality.state) || !Number.isFinite(finality.remainingVolume)
      || finality.remainingVolume < 0 || finality.remainingVolume > intent.requestedVolume
      || (finality.state === 4 && finality.remainingVolume > 1e-8)) return null;
    const rawDeals = await mt5Service.getDealsByOrder(orderId);
    const after = await mt5Service.getEntryOrderFinality(orderId, authorization, accountInfo);
    if (!Array.isArray(rawDeals) || JSON.stringify(after) !== JSON.stringify(finality) || !await sameSession()) return null;
    const expectedVolume = intent.requestedVolume - finality.remainingVolume;
    const tolerance = Math.max(1e-8, intent.requestedVolume * 1e-6);
    if (rawDeals.length === 0 && Math.abs(expectedVolume) <= tolerance && [2, 5, 6].includes(finality.state)) {
      await paperPositionsDb.remove({ _id: intent._id, paperEntryState: 'PENDING' });
      return null;
    }
    if (rawDeals.some(deal => !matches(deal) || String(deal.orderId) !== String(orderId)
      || deal.entryName !== 'IN' || deal.typeName !== intent.type)) return null;
    const entry = summarizeBrokerDealRows(rawDeals, { symbol: intent.brokerSymbol, side: intent.type });
    if (!entry.passed || entry.summary.exitDeals.length !== 0 || Math.abs(entry.entryVolume - expectedVolume) > tolerance
      || (validTicket(intent.mt5EntryDealId) && !entry.summary.entryDeals.some(deal => deal.id === String(intent.mt5EntryDealId)))
      || (validTicket(intent.mt5PositionId) && String(intent.mt5PositionId) !== entry.positionId)) return null;
    let protection;
    let alreadyClosed = false;
    try {
      protection = await mt5Service.verifyEntryProtection(entry.positionId, entry.entryVolume, authorization, accountInfo);
    } catch (error) {
      if (error.code !== 'ENTRY_POSITION_UNVERIFIED') return null;
      const orderProtectionMatches = finality.sl === authorization.request.sl && finality.tp === authorization.request.tp;
      if (!orderProtectionMatches && !intent.entryContainmentState) return null;
      const lifecycle = await mt5Service.getPositionDealSummary(entry.positionId);
      const expectedIds = entry.summary.entryDeals.map(deal => deal.id).sort();
      if (lifecycle?.queryReceipt?.accountKey !== intent.accountKey || !lifecycle.queryReceipt.hedgingVerified
        || JSON.stringify(lifecycle.entryDeals.map(deal => deal.id).sort()) !== JSON.stringify(expectedIds)
        || Math.abs(lifecycle.exitDeals.reduce((sum, deal) => sum + deal.volume, 0) - entry.entryVolume) > tolerance) return null;
      const risk = await mt5Service.calculateOrderProfit(intent.symbol, intent.type, entry.entryVolume,
        entry.summary.entryPrice, authorization.request.sl);
      if (!await sameSession()) return null;
      const withinBudget = Number.isFinite(risk?.profit) && risk.profit < 0 && -risk.profit <= authorization.maxLoss + 1e-8;
      alreadyClosed = true;
      protection = { passed: orderProtectionMatches && withinBudget,
        expectedLossAmount: withinBudget ? -risk.profit : authorization.expectedLossAmount,
        ...(withinBudget ? {} : { code: 'ENTRY_RISK_BUDGET_UNVERIFIED_AFTER_CLOSE' }) };
    }
    if (!alreadyClosed && protection?.passed !== true) return null;
    const last = entry.summary.entryDeals.at(-1);
    const result = { positionId: entry.positionId, orderId: String(orderId),
      dealId: last.id, retcode: intent.brokerRetcodeOpen, entryProtection: protection, alreadyClosed,
      entryDeal: { ...last, price: entry.summary.entryPrice, volume: entry.entryVolume,
        commission: entry.summary.commission, swap: entry.summary.swap, fee: entry.summary.fee } };
    return await this._completePaperEntry(await this._rememberPaperEntryReceipt(intent, result), result);
  }

  async _completePaperEntry(intent, result) {
    const { signal, riskCheck, priceData, quotedEntryPrice, breakevenConfig, exitPlan,
      preflightRetcode, preflightRetcodeName } = intent.pendingEntry;
    const atrAtEntry = signal.indicatorsSnapshot?.atr || 0;
    const entryPrice = Number(result.entryDeal.price);
    const lotSize = Number(result.entryDeal.volume ?? result.executedVolume);
    const openedAt = new Date(result.entryDeal.time || intent.intentCreatedAt);
    const mt5PositionId = intent.mt5PositionId;
    const mt5OrderId = intent.mt5OrderId;
    const mt5DealId = intent.mt5EntryDealId;
    const mt5Comment = intent.mt5Comment;
    const tradeComment = intent.comment;
    const entryCommission = Number(result.entryDeal.commission) || 0;
    const entrySwap = Number(result.entryDeal.swap) || 0;
    const entryFee = Number(result.entryDeal.fee) || 0;
    const brokerRiskReceipt = result.entryProtection?.passed ? {
      ...riskCheck.brokerRiskReceipt, expectedLossAmount: result.entryProtection.expectedLossAmount,
    } : riskCheck.brokerRiskReceipt || null;
    const plannedRiskAmount = brokerRiskReceipt?.expectedLossAmount ?? riskCheck.plannedRiskAmount;
    const managedPositionState = buildManagedPositionState({
      signal,
      lotSize,
      entryPrice,
      breakevenConfig,
      exitPlan,
      plannedRiskAmount,
    });
    const openCapture = buildOpenTradeCapture(signal, managedPositionState);
    const playbookTradeFields = buildSignalPlaybookTradeFields(signal);
    const symbolCustomTradeFields = buildSymbolCustomPaperTradeFields(signal);
    const spreadAtEntry = Number.isFinite(Number(priceData.ask)) && Number.isFinite(Number(priceData.bid))
      ? Math.abs(Number(priceData.ask) - Number(priceData.bid))
      : null;
    const slippageEstimate = Number.isFinite(Number(entryPrice)) && Number.isFinite(Number(quotedEntryPrice))
      ? parseFloat((Number(entryPrice) - Number(quotedEntryPrice)).toFixed(10))
      : null;

    const patch = {
      symbol: signal.symbol,
      type: signal.signal,
      entryPrice,
      currentSl: signal.sl,
      currentTp: signal.tp,
      lotSize: lotSize,
      mt5PositionId,
      mt5OrderId,
      mt5EntryDealId: mt5DealId,
      entryBindingVerified: !!mt5PositionId,
      brokerSymbol: result.entryDeal?.symbol || mt5Service._resolveSymbol?.(signal.symbol) || signal.symbol,
      mt5Comment,
      strategy: signal.strategy,
      comment: tradeComment,
      confidence: signal.confidence,
      rawConfidence: signal.rawConfidence ?? signal.confidence,
      reason: openCapture.signalReason || signal.reason,
      atrAtEntry,
      ...managedPositionState,
      ...openCapture,
      ...playbookTradeFields,
      ...symbolCustomTradeFields,
      requestedEntryPrice: quotedEntryPrice,
      spreadAtEntry,
      slippageEstimate,
      brokerRetcodeOpen: result.retcode ?? null,
      sizingMethod: riskCheck.sizingMethod || null,
      brokerRiskReceipt,
      source: signal.source || null,
      symbolCustomName: signal.symbolCustomName || null,
      logicName: signal.logicName || null,
      candidatePreset: signal.candidatePreset || null,
      parameterSnapshot: signal.parameterSnapshot || null,
      setupType: signal.setupType || null,
      scope: 'paper',
      indicatorsSnapshot: openCapture.indicatorsSnapshot,
      openedAt,
      status: 'OPEN', paperEntryState: 'FILLED', reconciliationCode: null,
      requestedVolume: intent.requestedVolume, actualFilledVolume: lotSize, remainingEntryVolume: 0,
      unfilledEntryVolume: Math.max(0, intent.requestedVolume - lotSize),
      fillVolumeSource: 'EXACT_ENTRY_DEALS', entryProtection: result.entryProtection || null,
    };
    const position = { ...intent, ...patch };

    // Log to trade_log with all required fields
    const ledgers = await this._paperLedgerRows(intent, mt5PositionId);
    if (ledgers.length && (ledgers.length !== 1 || !this._isOwnedOpenPaperLedger(ledgers[0], position)
      || String(ledgers[0].mt5PositionId) !== String(mt5PositionId) || ledgers[0].lotSize !== lotSize
      || String(ledgers[0].mt5OrderId) !== String(mt5OrderId))) throw new Error('PAPER_ENTRY_LEDGER_CONFLICT');
    if (!ledgers.length) await TradeLog.logOpen({
      ...buildTradeAccountFields(intent, { scope: 'paper' }),
      paperSignalKey: intent.paperSignalKey, requestedVolume: intent.requestedVolume, actualFilledVolume: lotSize,
      fillVolumeSource: 'EXACT_ENTRY_DEALS',
      symbol: signal.symbol,
      type: signal.signal,
      lotSize: lotSize,
      entryPrice,
      stopLoss: signal.sl,
      takeProfit: signal.tp,
      signalReason: openCapture.signalReason || signal.reason,
      entryReason: openCapture.entryReason,
      setupReason: openCapture.setupReason,
      triggerReason: openCapture.triggerReason,
      strategy: signal.strategy,
      confidence: signal.confidence,
      rawConfidence: signal.rawConfidence ?? signal.confidence,
      indicatorsSnapshot: openCapture.indicatorsSnapshot,
      commission: entryCommission,
      swap: entrySwap,
      fee: entryFee,
      mt5PositionId,
      mt5OrderId,
      mt5DealId,
      mt5Comment,
      comment: tradeComment,
      positionDbId: position._id,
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
      ...symbolCustomTradeFields,
      initialSl: openCapture.initialSl,
      initialTp: openCapture.initialTp,
      finalSl: openCapture.finalSl,
      finalTp: openCapture.finalTp,
      requestedEntryPrice: quotedEntryPrice,
      spreadAtEntry,
      slippageEstimate,
      brokerRetcodeOpen: result.retcode ?? null,
      sizingMethod: riskCheck.sizingMethod || null,
      brokerRiskReceipt,
      source: signal.source || null,
      symbolCustomName: signal.symbolCustomName || null,
      logicName: signal.logicName || null,
      candidatePreset: signal.candidatePreset || null,
      parameterSnapshot: signal.parameterSnapshot || null,
      setupType: signal.setupType || null,
      scope: 'paper',
      openedAt,
    }, { id: 'paper-entry-' + position._id });
    const count = await paperPositionsDb.update({ _id: intent._id, paperEntryState: 'PENDING' },
      { $set: patch, $unset: { pendingEntry: true } });
    if (count !== 1) throw new Error('PAPER_ENTRY_ACTIVATION_UNCONFIRMED');
    if (result.alreadyClosed) return position;

    try {
      console.log(
        `[PaperTrading] Trade executed: ${signal.signal} ${lotSize} ${signal.symbol} `
        + `@ ${entryPrice} | SL: ${signal.sl} TP: ${signal.tp} | ${signal.reason}`
      );

      auditService.orderOpened({
        symbol: signal.symbol,
        strategy: signal.strategy,
        module: 'paperTradingService',
        scope: 'paper',
        signal: signal.signal,
        calculatedLot: lotSize,
        price: entryPrice,
        sl: signal.sl,
        tp: signal.tp,
        positionDbId: position._id,
        reasonText: `Paper opened ${signal.signal} ${lotSize} ${signal.symbol} @ ${entryPrice}`,
        details: {
          mt5PositionId,
          mt5DealId,
          orderId: result.orderId || null,
          preflightAllowed: true,
          preflightRetcode,
          preflightRetcodeName,
          sendRetcode: result.retcode ?? null,
        },
      });

      // Broadcast + notify
      const openPaperPositions = await paperPositionsDb.find({ status: 'OPEN' });
      websocketService.broadcast('positions', 'paper_positions_sync', openPaperPositions);
      websocketService.broadcast('positions', 'paper_position_update', { action: 'opened', position });
      websocketService.broadcast('trades', 'paper_trade_opened', position);
      await tradeNotificationService.notifyTradeOpened({
        scope: 'paper',
        ...position,
        symbol: position.symbol || signal.symbol,
        type: position.type || signal.signal,
        side: position.type || signal.signal,
        entryPrice: position.entryPrice ?? entryPrice,
        stopLoss: position.currentSl ?? signal.sl,
        takeProfit: position.currentTp ?? signal.tp,
        volume: position.lotSize ?? lotSize,
        strategy: position.strategy || signal.strategy,
        confidence: position.confidence ?? signal.confidence,
        reason: position.reason || openCapture.signalReason || signal.reason,
        openedAt: position.openedAt || openedAt,
        mt5OrderId: position.mt5OrderId || mt5OrderId,
        mt5PositionId: position.mt5PositionId || mt5PositionId,
        source: position.source || signal.source,
        symbolCustomName: position.symbolCustomName || signal.symbolCustomName,
        logicName: position.logicName || signal.logicName,
        candidatePreset: position.candidatePreset || signal.candidatePreset,
        parameterSnapshot: position.parameterSnapshot || signal.parameterSnapshot,
        setupType: position.setupType || signal.setupType,
      });
    } catch (error) {
      console.warn('[PaperTrading] Confirmed entry side effect failed:', error.message);
    }
    return position;
  }

  /**
   * Risk validation for paper trades (uses paperPositionsDb instead of positionsDb)
   */
  async _validatePaperTrade(signal, accountInfo) {
    return await riskManager.validateTrade(signal, accountInfo, {
      scope: 'paper',
      positionsStore: paperPositionsDb,
      tradingEnabled: process.env.PAPER_TRADING_ENABLED === 'true',
      mt5Service,
    });
  }

  /**
   * Start position monitor for paper trading
   * Syncs MT5 demo positions, detects closures, logs to trade_log
   */
  _startPositionMonitor() {
    if (this.monitorInterval) {
      return;
    }

    this.monitorIntervalMs = this.monitorBaseTickMs;
    this.monitorInterval = setInterval(async () => {
      try {
        await this._runMonitorCycle();
      } catch (err) {
        console.error('[PaperTrading] Monitor error:', err.message);
      }
    }, this.monitorBaseTickMs);

    if (typeof this.monitorInterval.unref === 'function') {
      this.monitorInterval.unref();
    }

    console.log(`[PaperTrading] Position monitor started (base tick: ${this.monitorBaseTickMs / 1000}s)`);
    this.syncMonitorNow('forced_sync').catch((err) => {
      console.error('[PaperTrading] Initial monitor sync error:', err.message);
    });
  }

  requestMonitorSync(reason = 'forced_sync') {
    this.pendingMonitorSyncReason = reason || 'forced_sync';
  }

  async syncMonitorNow(reason = 'forced_sync') {
    this.requestMonitorSync(reason);
    await this._runMonitorCycle();
  }

  /**
   * Sync MT5 demo positions with paper positions DB
   * Detect externally closed positions (SL/TP hit) and log them
   */
  async _syncPaperPositions({ broadcast = true, now = new Date() } = {}) {
    try {
      await riskAccountingService.drain();
      this.riskAccountingDelivery = { pending: false, checkedAt: now };
    } catch (error) {
      // A delivery failure must not suppress protective monitoring. The shared
      // pre-entry gate independently refuses incomplete accounting evidence.
      this.riskAccountingDelivery = { pending: true, code: error.code || 'RISK_ACCOUNTING_DELIVERY_FAILED', checkedAt: now };
      console.error('[PaperTrading] Risk accounting delivery pending:', this.riskAccountingDelivery.code);
    }
    if (!mt5Service.isConnected()) {
      return [];
    }

    const accountBefore = await mt5Service.getAccountInfo();
    const before = this._paperSnapshotAccount(accountBefore);
    const mt5Positions = await mt5Service.getPositions();
    const after = this._paperSnapshotAccount(await mt5Service.getAccountInfo());
    if (before.fields.accountKey !== after.fields.accountKey || before.currency !== after.currency) {
      throw Object.assign(new Error('Paper account changed during position snapshot'), { code: 'PAPER_SYNC_ACCOUNT_CHANGED' });
    }
    if (!Array.isArray(mt5Positions)) throw Object.assign(new Error('Paper position snapshot unavailable'), { code: 'PAPER_SYNC_POSITIONS_UNVERIFIED' });
    const brokerIds = mt5Positions.map((position) => String(position?.id));
    if (mt5Positions.some((position) => !validTicket(position?.id)) || new Set(brokerIds).size !== brokerIds.length) {
      throw Object.assign(new Error('Paper position inventory has invalid or duplicate tickets'), { code: 'PAPER_SYNC_POSITIONS_UNVERIFIED' });
    }
    const localPositions = await paperPositionsDb.find({});
    const ownedPositions = localPositions.filter(position => this._hasPaperPositionAccount(position, before.fields.accountKey));
    this.identityReviewPositionIds = new Set(localPositions.filter(position => !this._hasPaperPositionAccount(position, before.fields.accountKey))
      .map(position => position._id));

    for (const [index, position] of ownedPositions.entries()) {
      if (!this._paperEntryNeedsBinding(position)) continue;
      try {
        const bound = position.paperEntryState === 'PENDING'
          ? await this._recoverPaperEntryIntent(position, accountBefore, now)
          : await this._reconcilePaperEntryBinding(position, ownedPositions, before, now);
        if (bound) {
          ownedPositions[index] = bound;
          continue;
        }
      } catch (error) {
        console.warn('[PaperTrading] Entry binding still pending:', error.code || error.message);
      }
      this.identityReviewPositionIds.add(position._id);
    }

    const positionsByTicket = new Map();
    for (const position of ownedPositions) {
      if (!validTicket(position.mt5PositionId)) continue;
      const ticket = String(position.mt5PositionId);
      const matches = positionsByTicket.get(ticket) || [];
      matches.push(position);
      positionsByTicket.set(ticket, matches);
      if (matches.length > 1) matches.forEach(row => this.identityReviewPositionIds.add(row._id));
    }

    const matchedLocalIds = new Set();
    const matchedPairs = [];
    for (const mt5Pos of mt5Positions) {
      const candidates = positionsByTicket.get(String(mt5Pos.id)) || [];
      if (candidates.length > 0) {
        const localPos = candidates[0];
        if (candidates.length !== 1 || this.identityReviewPositionIds.has(localPos._id)) continue;
        if (!this._matchesPaperBrokerPosition(localPos, mt5Pos)) {
          this.identityReviewPositionIds.add(localPos._id);
          continue;
        }
        matchedLocalIds.add(localPos._id);
        const current = this._isPaperAdoptionPending(localPos) ? await this._completePaperAdoption(localPos) : localPos;
        matchedPairs.push({ mt5Pos, localPos: current });
        continue;
      }
      if (!isAdoptablePaperMt5Position(mt5Pos)) continue;
      const ambiguousLegacy = localPositions.some(position => !position.accountKey
        && ((position.mt5PositionId && String(position.mt5PositionId) === String(mt5Pos.id))
          || brokerCommentsMatch(position.mt5Comment, mt5Pos.comment)
          || brokerCommentsMatch(position.comment, mt5Pos.comment)));
      const unresolvedEntry = ownedPositions.some(position => this.identityReviewPositionIds.has(position._id)
        && this._paperEntryNeedsBinding(position)
        && this._paperBrokerSymbol(position) === mt5Pos.symbol && position.type === mt5Pos.type);
      if (ambiguousLegacy || unresolvedEntry) continue;
      const adoptedPosition = await this._adoptPaperPositionFromMt5(mt5Pos, now, accountBefore);
      if (adoptedPosition) matchedPairs.push({ mt5Pos, localPos: adoptedPosition });
    }

    // Detect positions closed externally (SL/TP hit or manual close on MT5)
    this.settlementPendingPositionIds = new Set();
    for (const localPos of ownedPositions) {
      if (localPos.mt5PositionId && !matchedLocalIds.has(localPos._id) && !this.identityReviewPositionIds.has(localPos._id)) {
        if (this._isWithinPaperOpenSyncGrace(localPos, now)) {
          continue;
        }
        try {
          const closed = await this._handlePaperClose(localPos);
          if (closed?.reconciliationPending) this.settlementPendingPositionIds.add(localPos._id);
        } catch (error) {
          this.settlementPendingPositionIds.add(localPos._id);
          this.riskAccountingDelivery = { pending: true, code: error.code || 'CLOSE_RECONCILIATION_FAILED', checkedAt: now };
          console.error('[PaperTrading] Close reconciliation pending:', this.riskAccountingDelivery.code);
        }
      }
    }

    // Update local positions with current MT5 data
    for (const { mt5Pos, localPos } of matchedPairs) {
      if (localPos) {
        if (this._isCloseReconciliationPending(localPos)) {
          if (localPos.closeSubmissionState === 'REJECTED') {
            await restoreRejectedClose(paperPositionsDb, mt5Service, localPos);
          } else if (localPos.partialCloseIntent?.claimKey) {
            await getPositionCloseCoordinator('paper', mt5Service).reconcilePosition(localPos._id);
          }
          continue;
        }
        const marketState = await this._resolvePaperMarketStopState(localPos, mt5Pos, now);
        const marketStopResult = await this._applyPaperMarketStopState(localPos, marketState, now);
        const effectiveLocalPos = marketStopResult.position || localPos;
        const snapshotPatch = {
          currentSl: mt5Pos.stopLoss ?? effectiveLocalPos.currentSl,
          currentTp: mt5Pos.takeProfit ?? effectiveLocalPos.currentTp,
        };
        if (!marketStopResult.active) {
          snapshotPatch.currentPrice = mt5Pos.currentPrice ?? effectiveLocalPos.currentPrice ?? null;
          snapshotPatch.unrealizedPl = mt5Pos.unrealizedProfit ?? mt5Pos.profit ?? 0;
        }
        if (this._hasSnapshotChanges(effectiveLocalPos, snapshotPatch)) {
          await paperPositionsDb.update(
            { _id: effectiveLocalPos._id },
            { $set: snapshotPatch }
          );
        }
      }
    }

    const updatedPositions = await paperPositionsDb.find({});
    if (broadcast) {
      websocketService.broadcast('positions', 'paper_positions_sync', updatedPositions);
    }
    return updatedPositions;
  }

  async _capturePostBreakevenCandles(positions = [], now = new Date()) {
    const requestedNow = now instanceof Date ? now : new Date(now);
    const captureNow = Number.isFinite(requestedNow.getTime()) && requestedNow.getTime() > Date.now()
      ? requestedNow
      : new Date();
    const candidates = Array.isArray(positions)
      ? positions.filter((position) => (
          position?._id
          && !this._isCloseReconciliationPending(position)
          && position?.symbol
          && position.postBreakevenCandleCapture?.active === true
        ))
      : [];
    let updatedCount = 0;

    for (const position of candidates) {
      let capture = position.postBreakevenCandleCapture;
      let changed = false;
      const timeframes = Array.isArray(capture.timeframes) ? capture.timeframes : [];

      for (const timeframe of timeframes) {
        const tf = String(timeframe || '').toUpperCase();
        if (!shouldCaptureTimeframe(capture, tf, captureNow)) continue;

        try {
          const count = POST_BE_CANDLE_FETCH_COUNT[tf] || 30;
          const candles = await mt5Service.getCandles(position.symbol, tf, null, count);
          const result = mergeCandlesIntoCapture(capture, candles, tf, position, captureNow);
          capture = result.capture;
          changed = changed || result.changed;
        } catch (err) {
          console.warn(`[PaperTrading] Post-BE candle capture skipped ${position.symbol} ${tf}: ${err.message}`);
          capture = markCaptureAttempt(capture, tf, captureNow);
          changed = true;
        }
      }

      if (changed) {
        await paperPositionsDb.update(
          { _id: position._id },
          { $set: { postBreakevenCandleCapture: capture } }
        );
        updatedCount += 1;
      }
    }

    return updatedCount;
  }

  async _runTrailingStops(
    positions = null,
    contexts = null,
    scanMode = 'heavy',
    now = new Date(),
    cycleState = { id: `paper-monitor:${Date.now()}`, fingerprints: new Set() }
  ) {
    if (!mt5Service.isConnected()) return [];
    const sourcePositions = Array.isArray(positions) ? positions : await paperPositionsDb.find({});
    const effectivePositions = sourcePositions.filter((position) => !this._isMarketStoppedPosition(position)
      && !this._isCloseReconciliationPending(position));
    if (effectivePositions.length === 0) return [];
    const effectiveKeys = new Set(effectivePositions.map((position) => this._getPositionKey(position)));
    const effectiveContexts = Array.isArray(contexts) && contexts.length > 0
      ? contexts.filter((context) => effectiveKeys.has(context.key) && !this._isMarketStoppedPosition(context.position))
      : (await this._buildPositionContexts(effectivePositions, now, null)).map((context) => ({
          ...context,
          dueLight: true,
          dueHeavy: true,
          scanReason: context.scanReason || 'cadence',
        }));
    const hooks = trailingStopService.createPositionManagementHooks({
      getCandlesFn: scanMode === 'heavy'
        ? async (symbol, timeframe) => mt5Service.getCandles(symbol, timeframe, null, 251)
        : null,
      closePositionFn: async (position, reason) => {
        if (!position?._id) {
          throw new Error('Paper position is missing local _id');
        }
        return this.closePosition(position._id, reason || 'TIME_EXIT');
      },
      partialCloseFn: async (position, volume, trigger) => {
        return getPositionCloseCoordinator('paper', mt5Service)
          .requestPartial(position?._id, volume, { source: 'trailing', index: trigger?.index });
      },
      updatePositionFn: async (localId, patch) => {
        await paperPositionsDb.update({ _id: localId }, { $set: patch });
      },
    });

    const metadataByPosition = this._buildScanMetadataMap(effectiveContexts, scanMode, now);
    const updates = await trailingStopService.processPositions(
      effectivePositions,
      async (symbol) => mt5Service.getPrice(symbol),
      async (positionId, newSl, newTp, position) => mt5Service.modifyPosition(positionId, newSl, newTp, { position }),
      hooks,
      {
        scanMode,
        cycleState,
        scanMetadataByPosition: metadataByPosition,
      }
    );

    const stoppedPositionIds = new Set(updates.filter((update) => update.stopManagementCycle === true)
      .map((update) => String(update.positionId)));
    const directionUpdates = await directionControlRuntimeService.evaluateRuntimeDirectionControl({
      positions: effectivePositions.filter((position) => !stoppedPositionIds.has(String(position.mt5PositionId))),
      scope: 'paper',
      getStrategyInstanceFn: async (position) => {
        if (!position?.strategy) return null;
        return getStrategyInstance(position.symbol, position.strategy, { scope: 'paper' }).catch(() => null);
      },
      getPriceFn: async (symbol) => mt5Service.getPrice(symbol),
      getCandlesFn: async (symbol, timeframe) => mt5Service.getCandles(symbol, timeframe, null, 251),
      updatePositionFn: async (localId, patch) => {
        await paperPositionsDb.update({ _id: localId }, { $set: patch });
      },
      now,
    });

    let postBeCaptureUpdates = 0;
    let postExitCaptureUpdates = 0;
    if (scanMode === 'heavy') {
      postBeCaptureUpdates = await this._capturePostBreakevenCandles(effectivePositions, now);
      try {
        const postExitResult = await postBreakevenCandleCaptureService.scanAndUpdate({
          source: 'paper',
          now,
          limit: 200,
        });
        postExitCaptureUpdates = postExitResult.updated || 0;
      } catch (err) {
        console.warn(`[PaperTrading] Post-exit BE capture scan skipped: ${err.message}`);
      }
    }

    if (updates.length === 0) {
      if (
        postBeCaptureUpdates > 0
        || postExitCaptureUpdates > 0
        || directionUpdates.some((update) => update && !update.error)
      ) {
        const refreshedPositions = await paperPositionsDb.find({});
        websocketService.broadcast('positions', 'paper_positions_sync', refreshedPositions);
      }
      return [];
    }

    const positionsByMt5Id = new Map(
      effectivePositions
        .filter((position) => position.mt5PositionId != null)
        .map((position) => [String(position.mt5PositionId), position])
    );

    for (const update of updates) {
      const localPosition = positionsByMt5Id.get(String(update.positionId));
      if (!localPosition) continue;

      if (update.newSl !== undefined) {
        await paperPositionsDb.update(
          { _id: localPosition._id },
          { $set: { currentSl: update.newSl } }
        );
      }

      const actionKind = update.kind || update.action || (update.newSl !== undefined ? 'SL_UPDATE' : null);
      let reasonCode = actionKind;
      if (actionKind === 'SL_UPDATE') {
        reasonCode = update.phase === 'breakeven'
          ? auditService.REASON.BREAKEVEN_SET
          : update.phase === 'trailing'
            ? auditService.REASON.TRAILING_UPDATED
            : 'SL_UPDATE';
      } else if (actionKind === 'PARTIAL_CLOSE') {
        reasonCode = auditService.REASON.PARTIAL_CLOSE;
      } else if (actionKind === 'PARTIAL_TP') {
        reasonCode = auditService.REASON.PARTIAL_TP;
      } else if (actionKind === 'TIME_EXIT') {
        reasonCode = auditService.REASON.TIME_EXIT;
      }

      auditService.positionManaged({
        symbol: localPosition.symbol,
        strategy: localPosition.strategy,
        module: 'paperTradingService',
        scope: 'paper',
        signal: localPosition.type,
        positionDbId: localPosition._id,
        reasonCode: reasonCode || 'POSITION_UPDATE',
        reasonText: update.message
          || (actionKind === 'SL_UPDATE'
            ? `SL updated to ${update.newSl}`
            : actionKind === 'PARTIAL_TP'
              ? `Partial close ${update.volume || ''}`
              : 'Position update'),
        details: update,
      });

      if (actionKind === 'SL_UPDATE' && update.newSl !== undefined) {
        await tradeNotificationService.notifyStopMoved({
          scope: 'paper',
          source: localPosition.source,
          symbol: localPosition.symbol,
          strategy: localPosition.strategy,
          symbolCustomName: localPosition.symbolCustomName,
          logicName: localPosition.logicName,
          oldSl: update.oldSl ?? localPosition.currentSl,
          newSl: update.newSl,
          phase: update.phase,
          positionId: localPosition.mt5PositionId || localPosition._id,
          mt5PositionId: localPosition.mt5PositionId,
          managerActionId: update.managerActionId,
        });
      }
    }

    const refreshedPositions = await paperPositionsDb.find({});
    websocketService.broadcast('positions', 'paper_positions_sync', refreshedPositions);
    return updates;
  }

  async _runMonitorCycle() {
    if (this.monitorProcessing || (!this.running && !this.pendingMonitorSyncReason)) {
      return;
    }

    this.monitorProcessing = true;
    const now = new Date();
    let forcedSyncReason = this.pendingMonitorSyncReason;
    this.pendingMonitorSyncReason = null;

    try {
      const syncedPositions = await this._syncPaperPositions({ broadcast: false, now });
      const positions = Array.isArray(syncedPositions) ? syncedPositions : [];
      const positionsChanged = this._didPaperPositionsChange(positions);
      if (positionsChanged && !forcedSyncReason) {
        forcedSyncReason = 'forced_sync';
      }
      this._cleanupMonitorMaps(positions);

      const contexts = await this._buildPositionContexts(positions, now, forcedSyncReason);
      const lightContexts = contexts.filter((context) => context.dueLight);
      const heavyContexts = contexts.filter((context) => context.dueHeavy);
      const cycleState = { id: `paper-monitor:${Date.now()}`, fingerprints: new Set() };

      if (lightContexts.length > 0) {
        const lightKeys = new Set(lightContexts.map((context) => context.key));
        const lightPositions = positions.filter((position) => lightKeys.has(this._getPositionKey(position)));
        await this._runTrailingStops(lightPositions, lightContexts, 'light', now, cycleState);
        lightContexts.forEach((context) => {
          this.lastLightScanAt.set(context.key, now);
        });
      }

      if (heavyContexts.length > 0) {
        const refreshedPositions = lightContexts.length > 0 ? await paperPositionsDb.find({}) : positions;
        const heavyKeys = new Set(heavyContexts.map((context) => context.key));
        const heavyPositions = refreshedPositions.filter((position) => heavyKeys.has(this._getPositionKey(position)));
        await this._runTrailingStops(heavyPositions, heavyContexts, 'heavy', now, cycleState);
        heavyContexts.forEach((context) => {
          this.lastHeavyScanAt.set(context.key, now);
        });
      }

      this.monitorStatus = this._buildMonitorStatus(contexts, now, forcedSyncReason);
    } catch (err) {
      console.error('[PaperTrading] Monitor error:', err.message);
      this.monitorStatus = {
        ...this.monitorStatus,
        running: this.running,
        intervalMs: this.running ? this.monitorBaseTickMs : 0,
        baseTickMs: this.monitorBaseTickMs,
        lastScanAt: toIsoOrNull(now),
      };
    } finally {
      this.monitorProcessing = false;
    }
  }

  /**
   * Handle a paper position that was closed externally
   */
  async _handlePaperClose(localPos) {
    return this._runCloseOperation(localPos._id, () => this._handlePaperCloseOnce(localPos));
  }

  async _handlePaperCloseOnce(localPos, options = {}) {
    // External-monitor snapshots can predate another reconciliation attempt.
    const current = await paperPositionsDb.findOne({ _id: localPos._id });
    if (current) localPos = current;
    const alreadyClosed = await this._alreadySettledPaperClose(localPos);
    if (alreadyClosed) return alreadyClosed;
    let dealSummary = null;
    if (localPos.mt5PositionId) {
      const reconciliationStart = localPos.openedAt
        ? new Date(new Date(localPos.openedAt).getTime() - (60 * 60 * 1000))
        : new Date(Date.now() - (7 * 24 * 60 * 60 * 1000));

      try {
        dealSummary = await mt5Service.getPositionDealSummary(
          localPos.mt5PositionId,
          reconciliationStart,
          new Date()
        );
      } catch (reconciliationError) {
        console.warn(`[PaperTrading] Deal reconciliation failed for ${localPos.symbol}: ${reconciliationError.message}`);
      }
    }

    const settlementPosition = { ...localPos, brokerSymbol: localPos.brokerSymbol || localPos.resolvedBrokerSymbol
      || mt5Service._resolveSymbol?.(localPos.symbol) || localPos.symbol };
    const settlement = validateBrokerSettlement(dealSummary, settlementPosition);
    if (!settlement.passed) return this._pendingPaperClose(localPos, settlement.reasonCode);
    const closedSnapshot = buildClosedTradeSnapshot(settlementPosition, dealSummary, {
      requireBrokerEvidence: true,
      reason: options.reason || 'EXTERNAL',
      pendingExitAction: localPos.pendingExitAction || null,
      canonicalCloseObservedAt: localPos.canonicalCloseObservedAt || new Date(),
    });
    const exitCandleTime = deriveExitCandleTime({
      ...localPos,
      closedAt: closedSnapshot.closedAt,
    }, localPos.entryTimeframe || localPos.setupTimeframe || null);
    const brokerPnlParityReceipt = await riskManager.reconcileClosedTradeRisk(
      localPos,
      closedSnapshot,
      { scope: 'paper', mt5Service }
    );

    const openedAt = new Date(localPos.openedAt);

    // Log closure to trade_log
    const ledgerWrites = await TradeLog.logClose(localPos._id, {
      riskAccounting: { position: settlementPosition, dealSummary },
      pnlSource: closedSnapshot.pnlSource,
      brokerEvidenceVerified: closedSnapshot.brokerEvidenceVerified,
      settlementReceipt: closedSnapshot.settlementReceipt,
      mt5CloseDealId: settlement.lastExitDealId,
      canonicalCloseObservedAt: closedSnapshot.canonicalCloseObservedAt,
      expectedLedgerIdentity: { accountKey: localPos.accountKey, mt5PositionId: localPos.mt5PositionId },
      exitPrice: closedSnapshot.exitPrice,
      exitReason: closedSnapshot.exitReason,
      profitLoss: closedSnapshot.profitLoss,
      profitPips: closedSnapshot.profitPips,
      commission: closedSnapshot.commission,
      swap: closedSnapshot.swap,
      fee: closedSnapshot.fee,
      grossProfitLoss: closedSnapshot.grossProfitLoss,
      finalSl: localPos.currentSl ?? localPos.finalSl ?? localPos.sl ?? null,
      finalTp: localPos.currentTp ?? localPos.finalTp ?? localPos.tp ?? null,
      brokerRetcodeModify: localPos.brokerRetcodeModify ?? null,
      brokerRetcodeClose: options.closeResult?.retcode ?? null,
      postBreakevenCandleCapture: closedSnapshot.postBreakevenCandleCapture || null,
      positionSnapshot: buildPositionExportSnapshot({
        ...localPos,
        postBreakevenCandleCapture: closedSnapshot.postBreakevenCandleCapture || localPos.postBreakevenCandleCapture || null,
      }),
      openedAt,
      closedAt: closedSnapshot.closedAt,
      exitCandleTime,
      brokerPnlParityReceipt,
      realizedRMultiple: closedSnapshot.realizedRMultiple,
      targetRMultipleCaptured: closedSnapshot.targetRMultipleCaptured,
    });

    if (ledgerWrites !== 1) return this._pendingPaperClose(localPos, 'PAPER_CLOSE_LEDGER_WRITE_UNCONFIRMED');

    await riskAccountingService.drain();

    // Remove from paper positions
    await paperPositionsDb.remove({ _id: localPos._id, accountKey: localPos.accountKey, mt5PositionId: localPos.mt5PositionId });

    const closedTrade = {
      ...localPos,
      ...closedSnapshot,
      exitCandleTime,
      brokerPnlParityReceipt,
      holdingTime: TradeLog.formatHoldingTime(closedSnapshot.closedAt - openedAt),
    };

    console.log(
      `[PaperTrading] Position closed: ${localPos.symbol} ${localPos.type} `
      + `| P/L: ${closedSnapshot.profitLoss.toFixed(2)} (${closedSnapshot.profitPips.toFixed(1)} pips) `
      + `| Reason: ${closedSnapshot.exitReason} | Held: ${closedTrade.holdingTime}`
    );

    auditService.orderClosed({
      symbol: localPos.symbol,
      strategy: localPos.strategy,
      module: 'paperTradingService',
      scope: 'paper',
      signal: localPos.type,
      price: closedSnapshot.exitPrice,
      positionDbId: localPos._id,
      exitReason: closedSnapshot.exitReason,
      pnl: closedSnapshot.profitLoss,
      reasonCode: closedSnapshot.exitReason || 'CLOSED',
      reasonText: `Paper closed ${localPos.symbol} ${localPos.type} P/L ${closedSnapshot.profitLoss.toFixed(2)}`,
      details: {
        exitPrice: closedSnapshot.exitPrice,
        profitPips: closedSnapshot.profitPips,
        holdingTime: closedTrade.holdingTime,
      },
    });

    websocketService.broadcast('trades', 'paper_trade_closed', closedTrade);
    await tradeNotificationService.notifyTradeClosed({
      scope: 'paper',
      ...closedTrade,
    });
    await this.syncMonitorNow('forced_sync');
    return { success: true, brokerEvidenceVerified: true, profitLoss: closedSnapshot.profitLoss,
      profitPips: closedSnapshot.profitPips, holdingTime: closedTrade.holdingTime };
  }

  /**
   * Manually close a paper position
   */
  async closePosition(positionDbId, reason = 'MANUAL') {
    return this._runCloseOperation(positionDbId, () => this._closePaperPositionOnce(positionDbId, reason));
  }

  async _closePaperPositionOnce(positionDbId, reason) {
    const position = await paperPositionsDb.findOne({ _id: positionDbId });
    if (!position) return { success: false, message: 'Paper position not found' };
    const bindingPending = this._paperEntryNeedsBinding(position);
    const alreadyClosed = await this._alreadySettledPaperClose(position, { requireClosed: bindingPending });
    if (alreadyClosed) return alreadyClosed;
    if (bindingPending) {
      return { success: false, reconciliationPending: true, code: 'PAPER_ENTRY_POSITION_UNVERIFIED', orderSendAttempted: false };
    }

    if (position.closeSubmissionState === 'REJECTED') {
      const restored = await restoreRejectedClose(paperPositionsDb, mt5Service, position);
      return { success: false, code: restored ? 'CLOSE_REJECTED_POSITION_RESTORED' : 'CLOSE_REJECTED_AWAITING_POSITION_PROOF',
        reconciliationPending: !restored, orderSendAttempted: false };
    }

    let closeResult = null;
    if (!this._isCloseReconciliationPending(position)) {
      let proof;
      try {
        if (!mt5Service.isConnected()) return { success: false, code: 'MT5_DISCONNECTED', orderSendAttempted: false };
        const accountInfo = await mt5Service.getAccountInfo();
        mt5Service.ensurePaperTradingAccount(accountInfo);
        proof = await mt5Service.preparePositionClose(position);
      } catch (error) {
        return { success: false, code: error.code || 'CLOSE_OWNERSHIP_REJECTED', orderSendAttempted: false };
      }
      const closeAction = createManagerAction(reason || 'MANUAL', { source: 'paperTradingService.closePosition' });
      const claimed = await paperPositionsDb.update({
        _id: positionDbId, status: 'OPEN',
        $or: [{ closeSubmissionState: { $exists: false } }, { closeSubmissionState: 'NOT_SUBMITTED' }],
      }, { $set: {
        status: 'RECONCILIATION_PENDING', closeSubmissionState: 'SUBMITTING',
        closeSubmissionActionId: closeAction.id, closeSubmissionClaimedAt: new Date(),
        closeOwnershipVersion: proof.version, pendingExitAction: closeAction,
        managerActionId: closeAction.id,
        managementEvents: appendManagementEvent(position, closeAction, { status: 'PENDING' }),
      } });
      if (claimed !== 1) return { success: false, code: 'CLOSE_SUBMISSION_CLAIM_UNAVAILABLE', orderSendAttempted: false };
      let submissionState = 'SUBMITTED';
      try {
        closeResult = await mt5Service.closePosition(position.mt5PositionId, { expectedOwnership: proof });
        if (closeResult?.success === false) submissionState = 'UNKNOWN';
      } catch (error) {
        if (error.orderSendAttempted === false) {
          await paperPositionsDb.update({ _id: positionDbId, closeSubmissionActionId: closeAction.id }, {
            $set: { status: 'OPEN', closeSubmissionState: 'NOT_SUBMITTED' },
          });
          return { success: false, code: error.code || 'CLOSE_OWNERSHIP_REJECTED', orderSendAttempted: false };
        }
        if (error.outcomeCertainty === 'DEFINITE_REJECTED') {
          return await recordRejectedClose(paperPositionsDb, mt5Service, position, closeAction, error);
        }
        submissionState = 'UNKNOWN';
      }
      await paperPositionsDb.update({ _id: positionDbId, closeSubmissionActionId: closeAction.id }, {
        $set: { closeSubmissionState: submissionState },
      });
      Object.assign(position, {
        status: 'RECONCILIATION_PENDING', closeSubmissionState: submissionState,
        pendingExitAction: closeAction, managerActionId: closeAction.id,
        managementEvents: appendManagementEvent(position, closeAction, { status: 'PENDING' }),
      });
    }
    // Accepted, partial, unknown and replayed requests all use the same exact
    // broker settlement gate. No quote/static P/L fallback and no resend.
    return this._handlePaperCloseOnce(position, { reason, closeResult });
  }

  /**
   * Get current paper trading status
   */
  async getStatus() {
    const openPositions = await paperPositionsDb.find({});
    const baselineReset = buildResetBaselineAvailability(this.running, openPositions);
    const baseline = await this.getBaseline();
    const todayTrades = (await TradeLog.findToday())
      .filter((trade) => PaperTradingState.isRecordOnOrAfterBaseline(trade, baseline, 'openedAt'));
    const assignments = await this._getActiveAssignments();
    const assignmentStats = buildAssignmentStats(assignments);
    const signalScanBuckets = buildSignalScanBucketStatus(
      assignments,
      this.scheduler ? this.scheduler.getBucketStates() : new Map()
    );
    let runtimeIdentity = typeof mt5Service.buildRuntimeIdentityStatus === 'function'
      ? mt5Service.buildRuntimeIdentityStatus()
      : null;
    let accountInfo = null;

    if (mt5Service.isConnected() && typeof mt5Service.buildRuntimeIdentityStatus === 'function') {
      try {
        accountInfo = await mt5Service.getAccountInfo();
        runtimeIdentity = mt5Service.buildRuntimeIdentityStatus(accountInfo);
      } catch (err) {
        runtimeIdentity = {
          ...(runtimeIdentity || { scope: 'paper', connected: true, mt5Path: null, account: null }),
          connected: mt5Service.isConnected(),
          validation: {
            ok: false,
            warnings: [],
            errors: [err.message],
          },
        };
      }
    }

    let strategyDailyStopStatus = null;
    try {
      const config = await strategyDailyStopService.getActiveConfig();
      const projection = accountInfo ? await riskAccountingService.projectAccount({ scope: 'paper', accountInfo }).catch(() => null) : null;
      strategyDailyStopStatus = strategyDailyStopService.buildProjectedStatus('paper', projection, config);
    } catch (_) {
      strategyDailyStopStatus = null;
    }
    const paperRuntime = buildPaperRuntimeStatus(runtimeIdentity, this.running);
    const allTimeStats = await this.getStats({}, { baseline, accountInfo });

    return {
      scope: 'paper',
      enabled: paperRuntime.enabled,
      running: this.running,
      startedAt: this.startedAt,
      runtime: this.startedAt ? TradeLog.formatHoldingTime(Date.now() - this.startedAt.getTime()) : null,
      connected: paperRuntime.connected,
      mt5Path: paperRuntime.mt5Path,
      account: paperRuntime.account,
      validation: paperRuntime.validation,
      message: paperRuntime.message,
      runtimeIdentity,
      paperRuntime,
      baseline,
      baselineReset,
      baselineResetAllowed: baselineReset.allowed,
      baselineResetBlockedReason: baselineReset.message,
      openPositions: openPositions.length,
      positions: openPositions,
      todayTrades: todayTrades.length,
      allTimeStats,
      activeAssignments: assignmentStats.activeAssignments,
      activeSymbols: assignmentStats.activeSymbols,
      signalScanBuckets,
      scanBuckets: signalScanBuckets,
      strategyDailyStop: strategyDailyStopStatus,
      riskAccountingDelivery: this.riskAccountingDelivery || { pending: true, code: 'RISK_ACCOUNTING_NOT_CHECKED' },
      todayStoppedStrategiesCount: strategyDailyStopStatus?.todayStoppedStrategiesCount || 0,
      blockedEntriesTodayByStrategyDailyStop: strategyDailyStopStatus?.blockedEntriesTodayByStrategyDailyStop || 0,
      positionMonitor: {
        ...this.monitorStatus,
        running: this.running,
        intervalMs: this.running ? this.monitorBaseTickMs : 0,
        baseTickMs: this.monitorBaseTickMs,
      },
      monitorIntervalMs: this.monitorIntervalMs,
    };
  }

  /**
   * Get open paper positions
   */
  async getPositions() {
    return await paperPositionsDb.find({});
  }
}

// Singleton
const paperTradingService = new PaperTradingService();

module.exports = paperTradingService;
