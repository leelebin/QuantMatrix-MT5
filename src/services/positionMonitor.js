/**
 * Position Monitor
 * Syncs MT5 positions with local DB, manages exits, detects external closures,
 * and runs a light/heavy dual scan loop that is independent from signal cadence.
 */

const mt5Service = require('./mt5Service');
const { getPositionCloseCoordinator } = require('./positionCloseCoordinator');
const { restoreRejectedClose } = require('./rejectedCloseRecovery');
const trailingStopService = require('./trailingStopService');
const riskManager = require('./riskManager');
const riskAccountingService = require('./riskAccountingService');
const { emergencyCloseFilledOrder } = require('./protectiveOrderService');
const { deriveExitCandleTime } = require('./symbolCustomExecutionEligibilityService');
const websocketService = require('./websocketService');
const tradeNotificationService = require('./tradeNotificationService');
const breakevenService = require('./breakevenService');
const economicCalendarService = require('./economicCalendarService');
const { positionsDb, tradesDb } = require('../config/db');
const {
  buildClosedTradeSnapshot,
  buildPostFillProtectionReceipt,
  validateBrokerSettlement,
} = require('../utils/mt5Reconciliation');
const {
  buildOpenTradeCapture,
  buildPositionExportSnapshot,
} = require('../utils/tradeDataCapture');
const { buildManagedPositionState } = require('../utils/positionExitState');
const auditService = require('./auditService');
const { getStrategyInstance } = require('./strategyInstanceService');
const { getInstrument, INSTRUMENT_CATEGORIES } = require('../config/instruments');
const RiskProfile = require('../models/RiskProfile');
const indicatorService = require('./indicatorService');
const strategyEngine = require('./strategyEngine');
const tradeManagementService = require('./tradeManagementService');
const directionControlRuntimeService = require('./directionControlRuntimeService');
const postBreakevenCandleCaptureService = require('./postBreakevenCandleCaptureService');
const parityAuditService = require('./parityAuditService');
const { resolveTradeManagementPolicy } = require('./tradeManagementConfig');
const { getStrategyExecutionConfig } = require('../config/strategyExecution');
const { buildTradeAccountFields } = require('../utils/tradeAccountIdentity');
const {
  getPositionCadenceProfile,
  getScanReason,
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
const MARKET_STOP_STALE_TICK_MS = 30 * 60 * 1000;
const MARKET_STOP_UNTRADEABLE_MODES = new Set(['DISABLED', 'CLOSEONLY']);
const EXECUTION_INTENT_MAGIC = 202400;
const EXECUTION_INTENT_STATUSES = new Set([
  'EXECUTION_INTENT_PENDING',
  'EXECUTION_INTENT_AMBIGUOUS',
]);
const UNMATCHED_BROKER_POSITION_STATUS = 'UNMATCHED_BROKER_POSITION_QUARANTINED';
const POST_BE_CANDLE_FETCH_COUNT = Object.freeze({
  M1: 30,
  M5: 30,
  M15: 20,
});

function isCryptoSymbol(symbol) {
  const instrument = getInstrument(symbol);
  if (instrument?.category === (INSTRUMENT_CATEGORIES?.CRYPTO || 'crypto')) {
    return true;
  }

  const normalized = String(symbol || '').toUpperCase();
  return /^(BTC|ETH|LTC|XRP|BCH|SOL|ADA|DOGE).*(USD|USDT)/.test(normalized);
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

function getBrokerDealSide(deal = {}) {
  const named = String(deal.typeName || '').toUpperCase();
  if (named === 'BUY' || named === 'SELL') return named;
  const numeric = Number(deal.type);
  if (numeric === 0) return 'BUY';
  if (numeric === 1) return 'SELL';
  const fallback = String(deal.type || '').toUpperCase();
  return fallback === 'BUY' || fallback === 'SELL' ? fallback : null;
}

function getBrokerOrderSide(order = {}) {
  const named = String(order.typeName || '').toUpperCase();
  if (named.startsWith('BUY')) return 'BUY';
  if (named.startsWith('SELL')) return 'SELL';
  const numeric = Number(order.type);
  if ([0, 2, 4, 6].includes(numeric)) return 'BUY';
  if ([1, 3, 5, 7].includes(numeric)) return 'SELL';
  const fallback = String(order.type || '').toUpperCase();
  if (fallback.startsWith('BUY')) return 'BUY';
  if (fallback.startsWith('SELL')) return 'SELL';
  return null;
}

class PositionMonitor {
  constructor() {
    this.monitorInterval = null;
    this.running = false;
    this.processing = false;
    this.baseTickMs = BASE_MONITOR_TICK_MS;
    this.entryFinalityStabilityDelayMs = 100;
    this.pendingSyncReason = null;
    this.lastLightScanAt = new Map();
    this.lastHeavyScanAt = new Map();
    this.knownPositionKeys = new Set();
    this.lastStatus = this._buildEmptyStatus();
  }

  _buildEmptyStatus() {
    return {
      running: false,
      intervalMs: 0,
      baseTickMs: this.baseTickMs,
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

  _isReconciliationPendingPosition(position) {
    return this.settlementPendingPositionIds?.has(position?._id) === true
      || position?.status === 'CLOSED'
      || position?.status === 'EXECUTION_RECONCILIATION_PENDING'
      || position?.status === 'RECONCILIATION_PENDING'
      || ['SUBMITTING', 'SUBMITTED', 'UNKNOWN'].includes(position?.closeSubmissionState)
      || EXECUTION_INTENT_STATUSES.has(position?.status)
      || position?.status === UNMATCHED_BROKER_POSITION_STATUS;
  }

  _cleanupScanMaps(positions) {
    const activeKeys = new Set(positions.map((position) => this._getPositionKey(position)));
    for (const key of [...this.lastLightScanAt.keys()]) {
      if (!activeKeys.has(key)) this.lastLightScanAt.delete(key);
    }
    for (const key of [...this.lastHeavyScanAt.keys()]) {
      if (!activeKeys.has(key)) this.lastHeavyScanAt.delete(key);
    }
  }

  _didPositionsChange(positions) {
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

  _isPositionProtected(position, instrument) {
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

  async _resolveMarketStopState(position, mt5Position, now = new Date()) {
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

  async _applyMarketStopState(position, marketState, now = new Date()) {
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

      await positionsDb.update(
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

      await positionsDb.update(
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
          scope: 'live',
        }).catch(() => null));
      }
      return strategyInstanceCache.get(cacheKey);
    };

    for (const position of positions) {
      const key = this._getPositionKey(position);
      if (this._isReconciliationPendingPosition(position)) {
        contexts.push({
          key,
          position,
          category: null,
          rawCategory: null,
          categoryFallback: false,
          state: 'reconciliation_pending',
          blackoutEvent: null,
          marketStop: null,
          lightCadenceMs: 0,
          heavyCadenceMs: 0,
          dueLight: false,
          dueHeavy: false,
          scanReason: 'reconciliation_pending',
        });
        continue;
      }
      const instrument = getInstrument(position.symbol);
      const categoryContext = resolveCategoryContext(position.symbol, instrument?.category, { warnSource: 'position_monitor' });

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
        } else if (this._isPositionProtected(position, instrument)) {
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
      const scanReason = getScanReason(state, forcedSync);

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
        scanReason,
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
      intervalMs: this.running ? this.baseTickMs : 0,
      baseTickMs: this.baseTickMs,
      lightCadenceMs,
      heavyCadenceMs,
      lightDuePositions,
      heavyDuePositions,
      fastModePositions,
      marketStoppedPositions,
      lastScanAt: toIsoOrNull(now),
      lastForcedSyncAt: forcedSyncReason ? toIsoOrNull(now) : this.lastStatus.lastForcedSyncAt || null,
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

  _isOpposingDirection(positionType, signalDirection) {
    const positionSide = String(positionType || '').toUpperCase();
    const signalSide = String(signalDirection || '').toUpperCase();
    return (positionSide === 'BUY' && signalSide === 'SELL')
      || (positionSide === 'SELL' && signalSide === 'BUY');
  }

  _extractSignalDirection(result) {
    if (!result || typeof result !== 'object') return null;
    const signal = String(result.signal || '').toUpperCase();
    if (signal === 'BUY' || signal === 'SELL') return signal;
    const setupDirection = String(result.setupDirection || '').toUpperCase();
    if (result.setupActive === true && (setupDirection === 'BUY' || setupDirection === 'SELL')) {
      return setupDirection;
    }
    return null;
  }

  _probeOpposingStrategySignal({
    position,
    strategyInstance,
    candles,
    higherTfCandles,
    entryCandles,
    context,
  }) {
    if (!position?.symbol || !position?.strategy || !Array.isArray(candles) || candles.length < 50) {
      return { opposingSignal: false, details: null };
    }
    if (!strategyEngine || typeof strategyEngine.analyzeSymbol !== 'function') {
      return { opposingSignal: false, details: null };
    }

    try {
      const result = strategyEngine.analyzeSymbol(
        position.symbol,
        position.strategy,
        candles,
        higherTfCandles || null,
        entryCandles || null,
        {
          ...(strategyInstance || {}),
          scanMode: 'monitor',
          scanReason: 'invalidation_probe',
          category: context?.category || null,
          categoryFallback: context?.categoryFallback === true,
          recordSignal: false,
        }
      );
      const signalDirection = this._extractSignalDirection(result);
      return {
        opposingSignal: this._isOpposingDirection(position.type, signalDirection),
        details: {
          signal: result?.signal || 'NONE',
          setupActive: result?.setupActive === true,
          setupDirection: result?.setupDirection || null,
          status: result?.status || null,
          reason: result?.reason || result?.filterReason || null,
        },
      };
    } catch (err) {
      return {
        opposingSignal: false,
        details: { error: err && err.message ? err.message : String(err) },
      };
    }
  }

  async _capturePostBreakevenCandles(positions = [], now = new Date()) {
    const requestedNow = now instanceof Date ? now : new Date(now);
    const captureNow = Number.isFinite(requestedNow.getTime()) && requestedNow.getTime() > Date.now()
      ? requestedNow
      : new Date();
    const candidates = Array.isArray(positions)
      ? positions.filter((position) => (
          position?._id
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
          console.warn(`[Monitor] Post-BE candle capture skipped ${position.symbol} ${tf}: ${err.message}`);
          capture = markCaptureAttempt(capture, tf, captureNow);
          changed = true;
        }
      }

      if (changed) {
        await positionsDb.update(
          { _id: position._id },
          { $set: { postBreakevenCandleCapture: capture } }
        );
        updatedCount += 1;
      }
    }

    return updatedCount;
  }

  /**
   * After trailing/breakeven processing, run the conservative trade-management
   * evaluator on each position. All side-effects (close/partialClose/modifySl)
   * are gated inside the policy flags resolved from active profile +
   * strategyInstance — by default this only writes audit events.
   *
   * Wrapped in per-position try/catch so a single failure can never break the
   * monitor loop or the upstream trailing/breakeven flow.
   */
  async _runTradeManagementEvaluation(positions, contexts, scanMode, now) {
    if (!Array.isArray(positions) || positions.length === 0) return;

    let activeProfile = null;
    try {
      activeProfile = await RiskProfile.getActive();
    } catch (_err) {
      activeProfile = null;
    }

    const contextByKey = new Map(contexts.map((ctx) => [ctx.key, ctx]));
    const strategyInstanceCache = new Map();
    const candleCache = new Map();
    const priceCache = new Map();

    const getCachedStrategyInstance = async (position) => {
      const strategyName = position?.strategy;
      if (!strategyName) return null;
      const cacheKey = `${position.symbol}:${strategyName}`;
      if (!strategyInstanceCache.has(cacheKey)) {
        strategyInstanceCache.set(
          cacheKey,
          getStrategyInstance(position.symbol, strategyName, { activeProfile, scope: 'live' }).catch(() => null)
        );
      }
      return strategyInstanceCache.get(cacheKey);
    };

    const fetchPrice = async (symbol) => {
      if (priceCache.has(symbol)) return priceCache.get(symbol);
      const promise = mt5Service.getPrice(symbol).catch(() => null);
      priceCache.set(symbol, promise);
      return promise;
    };

    const fetchCandles = async (symbol, timeframe) => {
      const key = `${symbol}:${timeframe}`;
      if (candleCache.has(key)) return candleCache.get(key);
      const promise = mt5Service.getCandles(symbol, timeframe, null, 251).catch(() => null);
      candleCache.set(key, promise);
      return promise;
    };

    const partialAttemptedPositionIds = new Set();
    for (const position of positions) {
      try {
        if (this._isMarketStoppedPosition(position) || this._isReconciliationPendingPosition(position)) {
          continue;
        }

        const ctx = contextByKey.get(this._getPositionKey(position));
        if (!ctx) continue;

        const strategyInstance = await getCachedStrategyInstance(position);
        const policy = resolveTradeManagementPolicy({ activeProfile, strategyInstance });
        const instrument = getInstrument(position.symbol);

        const priceData = await fetchPrice(position.symbol);
        let currentPrice = null;
        if (priceData) {
          currentPrice = String(position.type || '').toUpperCase() === 'BUY'
            ? Number(priceData.bid)
            : Number(priceData.ask);
          if (!Number.isFinite(currentPrice)) {
            currentPrice = Number(priceData.last) || null;
          }
        }
        if (!Number.isFinite(currentPrice) && Number.isFinite(Number(position.currentPrice))) {
          currentPrice = Number(position.currentPrice);
        }

        let invalidationContext = null;
        if (scanMode === 'heavy') {
          const executionConfig = position.strategy
            ? getStrategyExecutionConfig(position.symbol, position.strategy)
            : null;
          const timeframe = position.timeframe
            || strategyInstance?.timeframe
            || executionConfig?.timeframe
            || 'H1';
          const candles = await fetchCandles(position.symbol, timeframe);
          const higherTfCandles = executionConfig?.higherTimeframe
            ? await fetchCandles(position.symbol, executionConfig.higherTimeframe)
            : null;
          const entryCandles = executionConfig?.entryTimeframe
            ? await fetchCandles(position.symbol, executionConfig.entryTimeframe)
            : null;
          let indicators = null;
          if (Array.isArray(candles) && candles.length >= 50) {
            const closes = candles.map((c) => Number(c.close)).filter(Number.isFinite);
            try {
              indicators = { ema50: indicatorService.ema(closes, 50) };
            } catch (_err) {
              indicators = null;
            }
          }
          const opposingSignalProbe = this._probeOpposingStrategySignal({
            position,
            strategyInstance,
            candles,
            higherTfCandles,
            entryCandles,
            context: ctx,
          });
          invalidationContext = {
            candles: candles || [],
            indicators,
            opposingSignal: opposingSignalProbe.opposingSignal,
            opposingSignalDetails: opposingSignalProbe.details,
            higherTrendChanged: false,
          };
        }

        const actions = {
          modifySlFn: async (pos, newSl) => {
            if (!pos?.mt5PositionId) throw new Error('mt5PositionId missing');
            return mt5Service.modifyPosition(pos.mt5PositionId, newSl, undefined, { position: pos });
          },
          partialCloseFn: async (pos, volume) => {
            return getPositionCloseCoordinator('live', mt5Service)
              .requestPartial(pos?._id, volume, { source: 'trade_management' });
          },
          closePositionFn: async (pos) => {
            if (!pos?.mt5PositionId) throw new Error('mt5PositionId missing');
            return mt5Service.closePosition(pos.mt5PositionId);
          },
        };

        const managementEvents = await tradeManagementService.evaluatePosition({
          position,
          instrument,
          policy,
          scanMode,
          scanReason: ctx.scanReason || null,
          newsBlackoutActive: ctx.state === 'news_fast_mode',
          blackoutEvent: ctx.blackoutEvent || null,
          currentPrice,
          now,
          invalidationContext,
          actions,
        });
        if (Array.isArray(managementEvents) && managementEvents.some((event) =>
          ['PARTIAL_TP_EXECUTED', 'PARTIAL_TP_PENDING'].includes(event?.type))) {
          partialAttemptedPositionIds.add(String(position.mt5PositionId));
        }
      } catch (err) {
        console.warn(`[Monitor] Trade management evaluation failed for ${position?.symbol}: ${err.message}`);
      }
    }

    const directionUpdates = await directionControlRuntimeService.evaluateRuntimeDirectionControl({
      positions: positions.filter((position) => !this._isMarketStoppedPosition(position)
        && !this._isReconciliationPendingPosition(position)
        && !partialAttemptedPositionIds.has(String(position.mt5PositionId))),
      scope: 'live',
      getStrategyInstanceFn: getCachedStrategyInstance,
      getPriceFn: fetchPrice,
      getCandlesFn: fetchCandles,
      updatePositionFn: async (localId, patch) => {
        const query = localId && typeof localId === 'string' && localId.length >= 16
          ? { _id: localId }
          : { mt5PositionId: String(localId) };
        await positionsDb.update(query, { $set: patch });
      },
      now,
    });
    if (directionUpdates.some((update) => update && !update.error)) {
      const refreshedPositions = await positionsDb.find({});
      websocketService.broadcast('positions', 'positions_sync', refreshedPositions);
    }
  }

  async _runPositionManagement(positions, contexts, scanMode, now, cycleState) {
    if (!Array.isArray(positions) || positions.length === 0) {
      return [];
    }

    const effectivePositions = positions.filter((position) => (
      position?.status === 'OPEN'
      && position?.executionOwnershipVerified === true
      && !this._isReconciliationPendingPosition(position)
      && !this._isMarketStoppedPosition(position)
    ));
    if (effectivePositions.length === 0) {
      return [];
    }
    const effectiveKeys = new Set(effectivePositions.map((position) => this._getPositionKey(position)));
    const effectiveContexts = Array.isArray(contexts)
      ? contexts.filter((context) => (
          effectiveKeys.has(context.key)
          && !this._isReconciliationPendingPosition(context.position)
          && !this._isMarketStoppedPosition(context.position)
        ))
      : [];

    const hooks = trailingStopService.createPositionManagementHooks({
      getCandlesFn: scanMode === 'heavy'
        ? async (symbol, timeframe) => mt5Service.getCandles(symbol, timeframe, null, 251)
        : null,
      closePositionFn: async (position) => {
        if (!position?.mt5PositionId) {
          throw new Error('Position is missing mt5PositionId');
        }
        return mt5Service.closePosition(position.mt5PositionId);
      },
      partialCloseFn: async (position, volume, trigger) => {
        return getPositionCloseCoordinator('live', mt5Service)
          .requestPartial(position?._id, volume, { source: 'trailing', index: trigger?.index });
      },
      updatePositionFn: async (localId, patch) => {
        const query = localId && typeof localId === 'string' && localId.length >= 16
          ? { _id: localId }
          : { mt5PositionId: String(localId) };
        await positionsDb.update(query, { $set: patch });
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
    await this._runTradeManagementEvaluation(
      effectivePositions.filter((position) => !stoppedPositionIds.has(String(position.mt5PositionId))),
      effectiveContexts, scanMode, now);

    let postBeCaptureUpdates = 0;
    let postExitCaptureUpdates = 0;
    if (scanMode === 'heavy') {
      postBeCaptureUpdates = await this._capturePostBreakevenCandles(effectivePositions, now);
      try {
        const postExitResult = await postBreakevenCandleCaptureService.scanAndUpdate({
          source: 'live',
          now,
          limit: 200,
        });
        postExitCaptureUpdates = postExitResult.updated || 0;
      } catch (err) {
        console.warn(`[Monitor] Post-exit BE capture scan skipped: ${err.message}`);
      }
    }

    if (updates.length === 0) {
      if (postBeCaptureUpdates > 0 || postExitCaptureUpdates > 0) {
        const refreshedPositions = await positionsDb.find({});
        websocketService.broadcast('positions', 'positions_sync', refreshedPositions);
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
        await positionsDb.update(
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
        module: 'positionMonitor',
        scope: 'live',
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
          scope: 'live',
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

    const refreshedPositions = await positionsDb.find({});
    websocketService.broadcast('positions', 'positions_sync', refreshedPositions);
    return updates;
  }

  start() {
    if (this.running) return;

    this.running = true;
    this.monitorInterval = setInterval(() => {
      this._tick().catch((err) => {
        console.error('[Monitor] Error:', err.message);
      });
    }, this.baseTickMs);

    if (typeof this.monitorInterval.unref === 'function') {
      this.monitorInterval.unref();
    }

    console.log(`[Monitor] Started (base tick: ${this.baseTickMs / 1000}s)`);
    this.syncNow('forced_sync').catch((err) => {
      console.error('[Monitor] Initial sync error:', err.message);
    });
  }

  stop() {
    if (this.monitorInterval) {
      clearInterval(this.monitorInterval);
      this.monitorInterval = null;
    }
    this.running = false;
    this.processing = false;
    this.pendingSyncReason = null;
    this.lastLightScanAt.clear();
    this.lastHeavyScanAt.clear();
    this.knownPositionKeys.clear();
    this.lastStatus = this._buildEmptyStatus();
    console.log('[Monitor] Stopped');
  }

  requestSync(reason = 'forced_sync') {
    this.pendingSyncReason = reason || 'forced_sync';
  }

  async syncNow(reason = 'forced_sync') {
    this.requestSync(reason);
    await this._tick();
  }

  async _tick() {
    if (this.processing || (!this.running && !this.pendingSyncReason)) {
      return;
    }

    this.processing = true;
    const now = new Date();
    let forcedSyncReason = this.pendingSyncReason;
    this.pendingSyncReason = null;

    try {
      const syncedPositions = await this.syncPositions({ broadcast: false, now });
      const positions = Array.isArray(syncedPositions) ? syncedPositions : [];
      const positionsChanged = this._didPositionsChange(positions);
      if (positionsChanged && !forcedSyncReason) {
        forcedSyncReason = 'forced_sync';
      }
      this._cleanupScanMaps(positions);

      const contexts = await this._buildPositionContexts(positions, now, forcedSyncReason);
      const lightContexts = contexts.filter((context) => context.dueLight);
      const heavyContexts = contexts.filter((context) => context.dueHeavy);
      const cycleState = { id: `monitor:${Date.now()}`, fingerprints: new Set() };

      if (lightContexts.length > 0) {
        const lightKeys = new Set(lightContexts.map((context) => context.key));
        const lightPositions = positions.filter((position) => lightKeys.has(this._getPositionKey(position)));
        await this._runPositionManagement(lightPositions, lightContexts, 'light', now, cycleState);
        lightContexts.forEach((context) => {
          this.lastLightScanAt.set(context.key, now);
        });
      }

      if (heavyContexts.length > 0) {
        const refreshedPositions = lightContexts.length > 0 ? await positionsDb.find({}) : positions;
        const heavyKeys = new Set(heavyContexts.map((context) => context.key));
        const heavyPositions = refreshedPositions.filter((position) => heavyKeys.has(this._getPositionKey(position)));
        await this._runPositionManagement(heavyPositions, heavyContexts, 'heavy', now, cycleState);
        heavyContexts.forEach((context) => {
          this.lastHeavyScanAt.set(context.key, now);
        });
      }

      this.lastStatus = this._buildMonitorStatus(contexts, now, forcedSyncReason);
    } catch (err) {
      console.error('[Monitor] Error:', err.message);
      this.lastStatus = {
        ...this.lastStatus,
        running: this.running,
        intervalMs: this.running ? this.baseTickMs : 0,
        baseTickMs: this.baseTickMs,
        lastScanAt: toIsoOrNull(now),
      };
    } finally {
      this.processing = false;
    }
  }

  _accountMatchesExecutionIntent(intent = {}, accountInfo = {}) {
    const current = buildTradeAccountFields(accountInfo, {
      scope: 'live',
      identitySource: 'position_monitor_recovery',
    });
    const expectedLogin = String(intent.accountLogin || '').trim();
    const currentLogin = String(current.accountLogin || '').trim();
    const expectedServer = String(intent.accountServer || '').trim().toLowerCase();
    const currentServer = String(current.accountServer || '').trim().toLowerCase();
    return Boolean(
      expectedLogin
      && currentLogin
      && expectedServer
      && currentServer
      && expectedLogin === currentLogin
      && expectedServer === currentServer
    );
  }

  _isExactOwnedExecutionIntentPosition(intent = {}, mt5Pos = {}, accountInfo = {}) {
    const token = intent.executionIntentToken;
    if (
      typeof token !== 'string'
      || token.length < 8
      || token.length > 31
      || !/^[A-Za-z0-9_-]+$/.test(token)
    ) return false;
    if (!this._accountMatchesExecutionIntent(intent, accountInfo)) return false;
    if (Number(intent.brokerMagic) !== EXECUTION_INTENT_MAGIC) return false;
    if (Number(mt5Pos.magic) !== EXECUTION_INTENT_MAGIC) return false;
    if (String(mt5Pos.comment || '') !== token) return false;
    if (String(mt5Pos.type || '').toUpperCase() !== String(intent.type || '').toUpperCase()) return false;

    // The resolved broker symbol is part of the durable execution intent. On
    // restart, alias discovery may not be ready yet, so never replace a
    // persisted alias with a transient canonical fallback.
    const expectedBrokerSymbol = intent.brokerSymbol || (
      typeof mt5Service._resolveSymbol === 'function'
        ? mt5Service._resolveSymbol(intent.symbol)
        : intent.symbol
    );
    return String(mt5Pos.symbol || '').toUpperCase() === String(expectedBrokerSymbol || '').toUpperCase();
  }

  _dealMatchesExecutionIntent(intent = {}, deal = {}, accountInfo = {}) {
    return this._accountMatchesExecutionIntent(intent, accountInfo)
      && Number(intent.brokerMagic) === EXECUTION_INTENT_MAGIC
      && Number(deal.magic) === EXECUTION_INTENT_MAGIC
      && String(deal.comment || '') === String(intent.executionIntentToken || '');
  }

  _isExactOwnedExecutionIntentOrder(intent = {}, order = {}, accountInfo = {}) {
    const token = String(intent.executionIntentToken || '');
    const expectedBrokerSymbol = intent.brokerSymbol || (
      typeof mt5Service._resolveSymbol === 'function'
        ? mt5Service._resolveSymbol(intent.symbol)
        : intent.symbol
    );
    return this._accountMatchesExecutionIntent(intent, accountInfo)
      && token.length >= 8
      && token.length <= 31
      && /^[A-Za-z0-9_-]+$/.test(token)
      && Number(intent.brokerMagic) === EXECUTION_INTENT_MAGIC
      && Number(order.magic) === EXECUTION_INTENT_MAGIC
      && String(order.comment || '') === token
      && String(order.symbol || '').toUpperCase() === String(expectedBrokerSymbol || '').toUpperCase()
      && getBrokerOrderSide(order) === String(intent.type || '').toUpperCase();
  }

  async _ensureExecutionIntentTrade(intent = {}) {
    if (!intent?._id || typeof tradesDb.findOne !== 'function' || typeof tradesDb.insert !== 'function') {
      return null;
    }
    const existing = await tradesDb.findOne({ positionDbId: intent._id });
    if (existing) return existing;
    const { _id, ...intentFields } = intent;
    return await tradesDb.insert({
      ...intentFields,
      positionDbId: _id,
      sl: intent.currentSl ?? intent.initialSl ?? null,
      tp: intent.currentTp ?? intent.initialTp ?? null,
      status: intent.status === 'OPEN' ? 'OPEN' : 'EXECUTION_RECONCILIATION_PENDING',
      exitPrice: null,
      exitReason: null,
      profitLoss: null,
      grossProfitLoss: null,
      profitPips: null,
      closedAt: null,
    });
  }

  _requireBrokerArray(value, label) {
    if (!Array.isArray(value)) {
      const error = new Error(`${label} response is not an array`);
      error.code = 'BROKER_RESPONSE_INVALID_SHAPE';
      throw error;
    }
    return value;
  }

  async _containExactOrderRemainder(orderId, entryAuthorization) {
    const receipt = {
      orderId: orderId ? String(orderId) : null,
      checked: false,
      activeBeforeCancel: false,
      cancellationAttempted: false,
      cancellationResult: null,
      cancellationAccepted: false,
      activeAfterCancel: false,
      cleared: !orderId,
      error: null,
    };
    if (!orderId) return receipt;

    const exactOrderId = String(orderId);
    if (entryAuthorization) {
      try {
        const accountInfo = await mt5Service.getAccountInfo();
        let finality = await mt5Service.getEntryOrderFinality(exactOrderId, entryAuthorization, accountInfo);
        receipt.checked = true;
        receipt.activeBeforeCancel = finality.active === true;
        if (finality.active) {
          receipt.cancellationAttempted = true;
          receipt.cancellationResult = await mt5Service.cancelOrder(exactOrderId, { entryAuthorization, accountInfo });
          receipt.cancellationAccepted = receipt.cancellationResult?.brokerAccepted === true;
          finality = await mt5Service.getEntryOrderFinality(exactOrderId, entryAuthorization, accountInfo);
        }
        receipt.activeAfterCancel = finality.active === true;
        receipt.cleared = finality.terminal === true;
        receipt.entryOrderFinality = finality;
      } catch (error) {
        receipt.error = error.message;
        receipt.errorCode = error.code || null;
      }
      return receipt;
    }
    const findExactOrder = (orders) => this._requireBrokerArray(
      orders,
      'MT5 active-order inventory'
    ).find((order) => (
      String(order?.id ?? order?.orderId ?? order?.ticket ?? '') === exactOrderId
    ));
    try {
      if (typeof mt5Service.getOrders !== 'function') {
        throw new Error('MT5 active-order inventory is unavailable');
      }
      receipt.checked = true;
      const activeOrder = findExactOrder(await mt5Service.getOrders());
      receipt.activeBeforeCancel = Boolean(activeOrder);
      if (activeOrder) {
        if (typeof mt5Service.cancelOrder !== 'function') {
          throw new Error('MT5 exact order cancellation is unavailable');
        }
        receipt.cancellationAttempted = true;
        receipt.cancellationResult = await mt5Service.cancelOrder(exactOrderId);
        receipt.cancellationAccepted = Boolean(
          receipt.cancellationResult
          && receipt.cancellationResult.success !== false
          && receipt.cancellationResult.brokerAccepted === true
          && (
            receipt.cancellationResult.cancelled === true
            || receipt.cancellationResult.alreadyAbsent === true
            || [10008, 10009].includes(Number(receipt.cancellationResult.retcode))
          )
        );
        receipt.activeAfterCancel = Boolean(findExactOrder(await mt5Service.getOrders()));
      }
      receipt.cleared = !receipt.activeAfterCancel
        && (!receipt.cancellationAttempted || receipt.cancellationAccepted);
    } catch (error) {
      receipt.error = error?.message || String(error);
      receipt.errorCode = error?.code || null;
      receipt.cleared = false;
    }
    return receipt;
  }

  _getOrderRemainderReasonCode(receipt = {}) {
    if (receipt.cancellationAttempted && receipt.cancellationAccepted !== true) {
      return 'ENTRY_ORDER_CANCELLATION_UNCONFIRMED';
    }
    if (receipt.error || receipt.checked !== true) {
      return 'ENTRY_ORDER_REMAINDER_UNVERIFIED';
    }
    return receipt.activeAfterCancel
      ? 'ENTRY_ORDER_REMAINDER_ACTIVE'
      : 'ENTRY_ORDER_REMAINDER_UNVERIFIED';
  }

  _buildEntryFillEvidence(localPos = {}, dealSummary = null, mt5Pos = null) {
    const entryDeals = Array.isArray(dealSummary?.entryDeals)
      ? dealSummary.entryDeals
      : [];
    const entryPrice = Number(dealSummary?.entryPrice);
    const hasEntryEvidence = entryDeals.length > 0
      && Number.isFinite(entryPrice)
      && entryPrice > 0;
    const actualFilledVolume = Number(entryDeals
      .reduce((sum, deal) => sum + (Number(deal?.volume) || 0), 0)
      .toFixed(10));
    const brokerPositionVolume = Number(mt5Pos?.volume);
    const volumeTolerance = Number.isFinite(actualFilledVolume) && Number.isFinite(brokerPositionVolume)
      ? Math.max(1e-8, Math.max(actualFilledVolume, brokerPositionVolume) * 1e-6)
      : null;
    const volumeEvidenceValid = hasEntryEvidence
      && Number.isFinite(actualFilledVolume)
      && actualFilledVolume > 0
      && Number.isFinite(brokerPositionVolume)
      && brokerPositionVolume > 0;
    const volumeMatchesBroker = volumeEvidenceValid
      && Math.abs(actualFilledVolume - brokerPositionVolume) <= volumeTolerance;
    const requestedVolume = Number(
      localPos.requestedVolume
      ?? localPos.requestedLotSize
      ?? localPos.lotSize
    );
    const fillVolumeReceipt = {
      requestedVolume: Number.isFinite(requestedVolume) ? requestedVolume : null,
      actualFilledVolume: volumeEvidenceValid ? actualFilledVolume : null,
      brokerPositionVolume: Number.isFinite(brokerPositionVolume) ? brokerPositionVolume : null,
      volumeTolerance,
      entryDealIds: entryDeals.map((deal) => deal?.id).filter(Boolean),
      matched: volumeMatchesBroker,
      source: 'EXACT_POSITION_ENTRY_DEALS_VS_OPEN_POSITION',
    };
    return {
      entryDeals,
      entryPrice,
      hasEntryEvidence,
      requestedVolume,
      actualFilledVolume,
      brokerPositionVolume,
      volumeMatchesBroker,
      fillVolumeReceipt,
    };
  }

  async _loadPostCancelEntryObservation(localPos = {}) {
    const positions = this._requireBrokerArray(
      await mt5Service.getPositions(),
      'MT5 post-cancel open-position inventory'
    );
    const mt5Pos = positions.find((position) => (
      String(position?.id ?? '') === String(localPos.mt5PositionId ?? '')
    )) || null;
    const dealSummary = mt5Pos
      ? await mt5Service.getPositionDealSummary(localPos.mt5PositionId)
      : null;
    return {
      mt5Pos,
      dealSummary,
      fillEvidence: this._buildEntryFillEvidence(localPos, dealSummary, mt5Pos),
    };
  }

  _areEntryFinalityObservationsStable(first = {}, second = {}) {
    const firstEvidence = first.fillEvidence || {};
    const secondEvidence = second.fillEvidence || {};
    if (
      !first.mt5Pos
      || !second.mt5Pos
      || !firstEvidence.hasEntryEvidence
      || !secondEvidence.hasEntryEvidence
      || !firstEvidence.volumeMatchesBroker
      || !secondEvidence.volumeMatchesBroker
    ) return false;
    const tolerance = Math.max(
      1e-8,
      Number(firstEvidence.fillVolumeReceipt?.volumeTolerance) || 0,
      Number(secondEvidence.fillVolumeReceipt?.volumeTolerance) || 0
    );
    const firstIds = [...(firstEvidence.fillVolumeReceipt?.entryDealIds || [])]
      .map(String)
      .sort();
    const secondIds = [...(secondEvidence.fillVolumeReceipt?.entryDealIds || [])]
      .map(String)
      .sort();
    return Math.abs(
      Number(firstEvidence.actualFilledVolume) - Number(secondEvidence.actualFilledVolume)
    ) <= tolerance
      && Math.abs(
        Number(firstEvidence.brokerPositionVolume) - Number(secondEvidence.brokerPositionVolume)
      ) <= tolerance
      && Math.abs(Number(firstEvidence.entryPrice) - Number(secondEvidence.entryPrice)) <= tolerance
      && JSON.stringify(firstIds) === JSON.stringify(secondIds);
  }

  async _waitForEntryFinalityStability() {
    const delayMs = Math.max(0, Number(this.entryFinalityStabilityDelayMs) || 0);
    if (delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }

  async _quarantineLocalOwnershipMismatch(localPos, mt5Pos = {}, now, accountInfo) {
    const patch = {
      status: UNMATCHED_BROKER_POSITION_STATUS,
      executionOwnershipVerified: false,
      reconciliationStatus: 'QUARANTINED',
      reconciliationCode: 'LOCAL_POSITION_OWNERSHIP_UNVERIFIED',
      brokerSymbol: mt5Pos.symbol || localPos.brokerSymbol || localPos.symbol || null,
      brokerMagic: mt5Pos.magic ?? localPos.brokerMagic ?? null,
      mt5Comment: mt5Pos.comment || localPos.mt5Comment || null,
      quarantineObservedAt: localPos.quarantineObservedAt || now,
      lastBrokerPositionSeenAt: now,
    };
    await positionsDb.update({ _id: localPos._id }, { $set: patch });
    await tradesDb.update({ positionDbId: localPos._id }, { $set: patch });
    if (typeof auditService.orderFailed === 'function') {
      await auditService.orderFailed({
        symbol: localPos.symbol || mt5Pos.symbol,
        strategy: localPos.strategy,
        module: 'positionMonitor',
        scope: 'live',
        signal: localPos.type || mt5Pos.type,
        positionDbId: localPos._id,
        status: 'PENDING',
        reasonCode: patch.reconciliationCode,
        reasonText: 'Local position ticket matched a broker position whose exact ownership could not be verified',
        details: {
          mt5PositionId: String(mt5Pos.id || localPos.mt5PositionId || ''),
          accountLogin: accountInfo?.login || null,
          accountServer: accountInfo?.server || null,
          brokerMagic: mt5Pos.magic ?? null,
          brokerComment: mt5Pos.comment || null,
        },
      });
    }
    return patch;
  }

  async _recoverOpenPositionClaim(localPos = {}, mt5Pos = {}, now = new Date()) {
    if (
      localPos.executionClaimState === 'submitted'
      || !localPos.executionClaimIdentity
      || !localPos.executionClaimAttemptId
      || !localPos.executionIntentToken
    ) return false;
    const accountInfo = await mt5Service.getAccountInfo();
    if (!this._isExactOwnedExecutionIntentPosition(localPos, mt5Pos, accountInfo)) return false;
    await parityAuditService.recoverLiveExecutionClaimSubmission({
      claimIdentity: localPos.executionClaimIdentity,
      claimRecordId: localPos.executionClaimRecordId || null,
      attemptId: localPos.executionClaimAttemptId,
      executionIntentToken: localPos.executionIntentToken,
      runtimeSignal: localPos.pendingSignalSnapshot || null,
      brokerReceipt: {
        positionId: String(mt5Pos.id),
        orderId: localPos.mt5OrderId || null,
        entryDealId: localPos.mt5EntryDealId || null,
        brokerMagic: EXECUTION_INTENT_MAGIC,
        brokerComment: localPos.executionIntentToken,
      },
    });
    const patch = {
      executionClaimState: 'submitted',
      executionClaimRecoveredAt: now,
      executionOutcome: 'SUBMITTED',
      outcomeCertainty: 'BROKER_ACCEPTED',
    };
    await positionsDb.update({ _id: localPos._id }, { $set: patch });
    await tradesDb.update({ positionDbId: localPos._id }, { $set: patch });
    return true;
  }

  async _recoverExecutionIntents(localPositions, mt5Positions, now = new Date()) {
    const intents = localPositions.filter((position) => (
      !['SUBMITTING', 'SUBMITTED', 'UNKNOWN'].includes(position?.closeSubmissionState)
      && (
        EXECUTION_INTENT_STATUSES.has(position?.status)
        || (
          position?.status === 'EXECUTION_RECONCILIATION_PENDING'
          && !position.mt5PositionId
          && position.mt5OrderId
        )
      )
    ));
    if (intents.length === 0) return { changed: false, recoveredPositionIds: new Set() };

    const accountInfo = await mt5Service.getAccountInfo();
    const recoveredPositionIds = new Set();
    let changed = false;

    for (const originalIntent of intents) {
      let intent = originalIntent;
      if (!intent.mt5OrderId) {
        let activeOrders;
        try {
          activeOrders = this._requireBrokerArray(
            await mt5Service.getOrders(),
            'MT5 execution-intent order inventory'
          );
        } catch (error) {
          await positionsDb.update({ _id: intent._id }, { $set: {
            reconciliationStatus: 'PENDING',
            reconciliationCode: 'EXECUTION_INTENT_ORDER_INVENTORY_UNVERIFIED',
            reconciliationError: error?.message || String(error),
            reconciliationAttempts: (Number(intent.reconciliationAttempts) || 0) + 1,
            lastReconciliationAt: now,
          } });
          changed = true;
          continue;
        }
        const ownedOrders = activeOrders.filter((order) => (
          this._isExactOwnedExecutionIntentOrder(intent, order, accountInfo)
        ));
        if (ownedOrders.length > 1) {
          await positionsDb.update({ _id: intent._id }, { $set: {
            status: 'EXECUTION_INTENT_AMBIGUOUS',
            reconciliationStatus: 'PENDING',
            reconciliationCode: 'EXECUTION_INTENT_MULTIPLE_BROKER_ORDERS',
            reconciliationAttempts: (Number(intent.reconciliationAttempts) || 0) + 1,
            lastReconciliationAt: now,
          } });
          changed = true;
          continue;
        }
        if (ownedOrders.length === 1) {
          const recoveredOrderId = String(
            ownedOrders[0].id ?? ownedOrders[0].orderId ?? ownedOrders[0].ticket
          );
          intent = {
            ...intent,
            mt5OrderId: recoveredOrderId,
            recoveredOrderIdFromIntentTokenAt: now,
          };
          // Persistence failure must not prevent the exact broker order from
          // being cancelled in this same pass. The original durable token/lease
          // remains enough for the next restart to rediscover it.
          try {
            await positionsDb.update({ _id: intent._id }, { $set: {
              mt5OrderId: recoveredOrderId,
              recoveredOrderIdFromIntentTokenAt: now,
              reconciliationStatus: 'PENDING',
              reconciliationCode: 'EXECUTION_INTENT_ORDER_RECOVERED',
              lastReconciliationAt: now,
            } });
          } catch (_) {}
          changed = true;
        }
      }

      const orderRemainderReceipt = await this._containExactOrderRemainder(intent.mt5OrderId, intent.entryAuthorization);
      if (!orderRemainderReceipt.cleared) {
        await positionsDb.update({ _id: intent._id }, { $set: {
          status: 'EXECUTION_RECONCILIATION_PENDING',
          reconciliationStatus: 'PENDING',
          reconciliationCode: this._getOrderRemainderReasonCode(orderRemainderReceipt),
          orderRemainderReceipt,
          reconciliationAttempts: (Number(intent.reconciliationAttempts) || 0) + 1,
          lastReconciliationAt: now,
        } });
        changed = true;
        continue;
      }

      let effectiveMt5Positions = mt5Positions;
      if (intent.mt5OrderId) {
        try {
          effectiveMt5Positions = this._requireBrokerArray(
            await mt5Service.getPositions(),
            'MT5 post-cancel recovery position inventory'
          );
        } catch (error) {
          await positionsDb.update({ _id: intent._id }, { $set: {
            status: 'EXECUTION_RECONCILIATION_PENDING',
            reconciliationStatus: 'PENDING',
            reconciliationCode: 'ENTRY_FINAL_STATE_UNVERIFIED',
            orderRemainderReceipt,
            reconciliationError: error?.message || String(error),
            reconciliationAttempts: (Number(intent.reconciliationAttempts) || 0) + 1,
            lastReconciliationAt: now,
          } });
          changed = true;
          continue;
        }
      }

      const openMatches = effectiveMt5Positions.filter((mt5Pos) => (
        this._isExactOwnedExecutionIntentPosition(intent, mt5Pos, accountInfo)
      ));
      if (openMatches.length > 1) {
        await positionsDb.update({ _id: intent._id }, { $set: {
          status: 'EXECUTION_INTENT_AMBIGUOUS',
          reconciliationStatus: 'PENDING',
          reconciliationCode: 'EXECUTION_INTENT_MULTIPLE_BROKER_MATCHES',
          reconciliationAttempts: (Number(intent.reconciliationAttempts) || 0) + 1,
          lastReconciliationAt: now,
        } });
        changed = true;
        continue;
      }

      let mt5Pos = openMatches[0] || null;
      let resolvedPositionId = mt5Pos?.id ? String(mt5Pos.id) : null;
      if (!resolvedPositionId && intent.mt5OrderId && typeof mt5Service.getDealsByOrder === 'function') {
        const orderDeals = await mt5Service.getDealsByOrder(intent.mt5OrderId);
        const ownedPositionIds = [...new Set(orderDeals
          .filter((deal) => this._dealMatchesExecutionIntent(intent, deal, accountInfo))
          .map((deal) => deal.positionId)
          .filter(Boolean)
          .map(String))];
        if (ownedPositionIds.length === 1) {
          [resolvedPositionId] = ownedPositionIds;
          mt5Pos = effectiveMt5Positions.find((position) => String(position.id) === resolvedPositionId) || null;
        } else if (ownedPositionIds.length > 1) {
          await positionsDb.update({ _id: intent._id }, { $set: {
            status: 'EXECUTION_INTENT_AMBIGUOUS',
            reconciliationStatus: 'PENDING',
            reconciliationCode: 'EXECUTION_INTENT_MULTIPLE_POSITION_IDS',
            reconciliationAttempts: (Number(intent.reconciliationAttempts) || 0) + 1,
            lastReconciliationAt: now,
          } });
          changed = true;
          continue;
        }
      }

      if (!resolvedPositionId && typeof mt5Service.getDeals === 'function') {
        const intentEpoch = toEpochMs(intent.intentCreatedAt) || now.getTime();
        const widenedStart = new Date(intentEpoch - (6 * 60 * 60 * 1000));
        const widenedEnd = new Date(now.getTime() + (6 * 60 * 60 * 1000));
        const expectedBrokerSymbol = intent.brokerSymbol || (
          typeof mt5Service._resolveSymbol === 'function'
            ? mt5Service._resolveSymbol(intent.symbol)
            : intent.symbol
        );
        const recoveryDeals = await mt5Service.getDeals(widenedStart, widenedEnd);
        const ownedEntryPositionIds = [...new Set(recoveryDeals
          .filter((deal) => {
            const entryName = String(deal.entryName || '').toUpperCase();
            return this._dealMatchesExecutionIntent(intent, deal, accountInfo)
              && (entryName === 'IN' || entryName === 'INOUT')
              && String(deal.symbol || '').toUpperCase() === String(expectedBrokerSymbol || '').toUpperCase()
              && getBrokerDealSide(deal) === String(intent.type || '').toUpperCase();
          })
          .map((deal) => deal.positionId)
          .filter(Boolean)
          .map(String))];
        if (ownedEntryPositionIds.length === 1) {
          [resolvedPositionId] = ownedEntryPositionIds;
          mt5Pos = effectiveMt5Positions.find((position) => String(position.id) === resolvedPositionId) || null;
        } else if (ownedEntryPositionIds.length > 1) {
          await positionsDb.update({ _id: intent._id }, { $set: {
            status: 'EXECUTION_INTENT_AMBIGUOUS',
            reconciliationStatus: 'PENDING',
            reconciliationCode: 'EXECUTION_INTENT_MULTIPLE_HISTORY_POSITION_IDS',
            reconciliationAttempts: (Number(intent.reconciliationAttempts) || 0) + 1,
            lastReconciliationAt: now,
          } });
          changed = true;
          continue;
        }
      }

      if (!resolvedPositionId) {
        if (intent.mt5OrderId) {
          await positionsDb.update({ _id: intent._id }, { $set: {
            status: 'EXECUTION_RECONCILIATION_PENDING',
            reconciliationStatus: 'PENDING',
            reconciliationCode: 'ENTRY_ORDER_CLEARED_AWAITING_DEAL_EVIDENCE',
            orderRemainderReceipt,
            reconciliationAttempts: (Number(intent.reconciliationAttempts) || 0) + 1,
            lastReconciliationAt: now,
          } });
          changed = true;
        }
        continue;
      }

      const recoveredPatch = {
        status: 'EXECUTION_RECONCILIATION_PENDING',
        executionOutcome: 'SUBMITTED_RECONCILIATION_PENDING',
        outcomeCertainty: 'BROKER_ACCEPTED',
        mt5PositionId: resolvedPositionId,
        reconciliationStatus: 'PENDING',
        reconciliationCode: 'EXECUTION_INTENT_RECOVERED',
        reconciliationAttempts: (Number(intent.reconciliationAttempts) || 0) + 1,
        lastReconciliationAt: now,
        lastBrokerPositionSeenAt: mt5Pos ? now : null,
        recoveredFromExecutionIntentAt: now,
        orderRemainderReceipt,
        executionOwnershipVerified: true,
        executionOwnershipVerifiedAt: now,
      };
      const recoveredIntent = { ...intent, ...recoveredPatch };
      try {
        if (
          intent.executionClaimIdentity
          && intent.executionClaimAttemptId
          && intent.executionIntentToken
          && typeof parityAuditService.recoverLiveExecutionClaimSubmission === 'function'
        ) {
          await parityAuditService.recoverLiveExecutionClaimSubmission({
            claimIdentity: intent.executionClaimIdentity,
            claimRecordId: intent.executionClaimRecordId || null,
            attemptId: intent.executionClaimAttemptId,
            executionIntentToken: intent.executionIntentToken,
            runtimeSignal: intent.pendingSignalSnapshot || null,
            brokerReceipt: {
              positionId: resolvedPositionId,
              orderId: intent.mt5OrderId || null,
              brokerMagic: EXECUTION_INTENT_MAGIC,
              brokerComment: intent.executionIntentToken,
            },
          });
        }
        await positionsDb.update({ _id: intent._id }, { $set: recoveredPatch });
        await this._ensureExecutionIntentTrade(recoveredIntent);
        if (typeof auditService.orderFailed === 'function') {
          await auditService.orderFailed({
            symbol: intent.symbol,
            strategy: intent.strategy,
            module: 'positionMonitor',
            scope: 'live',
            signal: intent.type,
            positionDbId: intent._id,
            status: 'PENDING',
            reasonCode: 'EXECUTION_INTENT_RECOVERED',
            reasonText: 'Durable execution intent matched an exact owned broker execution and entered reconciliation',
            details: {
              executionIntentToken: intent.executionIntentToken,
              mt5PositionId: resolvedPositionId,
              mt5OrderId: intent.mt5OrderId || null,
            },
          });
        }
      } catch (persistenceError) {
        if (mt5Pos) {
          await emergencyCloseFilledOrder({
            brokerService: mt5Service,
            orderResult: { positionId: resolvedPositionId },
            reasonCode: 'EXECUTION_INTENT_RECOVERY_PERSISTENCE_FAILED',
            details: { error: persistenceError?.message || String(persistenceError) },
          });
        }
        continue;
      }

      recoveredPositionIds.add(resolvedPositionId);
      changed = true;
      if (mt5Pos) {
        await this._handlePendingExecutionReconciliation(recoveredIntent, mt5Pos, now);
      } else {
        await this._handleExternalClose(recoveredIntent, now);
      }
    }

    return { changed, recoveredPositionIds };
  }

  async _quarantineUnmatchedBrokerPositions(localPositions, mt5Positions, now = new Date()) {
    const locallyTrackedIds = new Set(localPositions
      .map((position) => position.mt5PositionId)
      .filter(Boolean)
      .map(String));
    const unmatched = mt5Positions.filter((position) => !locallyTrackedIds.has(String(position.id)));
    if (unmatched.length === 0) return false;

    const accountInfo = await mt5Service.getAccountInfo();
    const accountFields = buildTradeAccountFields(accountInfo, {
      scope: 'live',
      identitySource: 'position_monitor_quarantine',
    });
    for (const mt5Pos of unmatched) {
      const quarantine = {
        ...accountFields,
        symbol: mt5Pos.symbol,
        brokerSymbol: mt5Pos.symbol,
        type: mt5Pos.type,
        lotSize: mt5Pos.volume,
        entryPrice: mt5Pos.openPrice ?? null,
        currentSl: mt5Pos.stopLoss ?? null,
        currentTp: mt5Pos.takeProfit ?? null,
        currentPrice: mt5Pos.currentPrice ?? null,
        unrealizedPl: mt5Pos.unrealizedProfit ?? mt5Pos.profit ?? 0,
        mt5PositionId: String(mt5Pos.id),
        mt5Comment: mt5Pos.comment || null,
        brokerMagic: mt5Pos.magic ?? null,
        status: UNMATCHED_BROKER_POSITION_STATUS,
        executionOwnershipVerified: false,
        reconciliationStatus: 'QUARANTINED',
        reconciliationCode: 'UNMATCHED_BROKER_POSITION_OWNERSHIP_UNVERIFIED',
        quarantineObservedAt: now,
        lastBrokerPositionSeenAt: now,
      };
      await positionsDb.insert(quarantine);
      if (typeof auditService.orderFailed === 'function') {
        await auditService.orderFailed({
          symbol: mt5Pos.symbol,
          module: 'positionMonitor',
          scope: 'live',
          signal: mt5Pos.type,
          status: 'PENDING',
          reasonCode: quarantine.reconciliationCode,
          reasonText: 'Unmatched broker position quarantined; ownership is not verified and no broker action is allowed',
          details: {
            mt5PositionId: quarantine.mt5PositionId,
            brokerMagic: quarantine.brokerMagic,
            brokerComment: quarantine.mt5Comment,
          },
        });
      }
    }
    return true;
  }

  async syncPositions(options = {}) {
    const { broadcast = true, now = new Date() } = options;
    try {
      await riskAccountingService.drain();
      this.riskAccountingDelivery = { pending: false, checkedAt: now };
    } catch (error) {
      // New entries fail closed in RiskManager. Keep managing other existing
      // positions even when one retained accounting source needs review.
      this.riskAccountingDelivery = { pending: true, code: error.code || 'RISK_ACCOUNTING_DELIVERY_FAILED', checkedAt: now };
      console.error('[Monitor] Risk accounting delivery pending:', this.riskAccountingDelivery.code);
    }
    if (!mt5Service.isConnected()) {
      return await positionsDb.find({});
    }

    const mt5Positions = this._requireBrokerArray(
      await mt5Service.getPositions(),
      'MT5 open-position inventory'
    );
    const accountInfo = await mt5Service.getAccountInfo();
    let localPositions = await positionsDb.find({});
    const recovery = await this._recoverExecutionIntents(localPositions, mt5Positions, now);
    if (recovery.changed) localPositions = await positionsDb.find({});
    const quarantined = await this._quarantineUnmatchedBrokerPositions(localPositions, mt5Positions, now);
    if (quarantined) localPositions = await positionsDb.find({});
    const mt5PositionIds = new Set(mt5Positions.map((p) => String(p.id)));
    this.settlementPendingPositionIds = new Set();

    for (const localPos of localPositions) {
      if (localPos.mt5PositionId && !mt5PositionIds.has(String(localPos.mt5PositionId))) {
        if (localPos.status === UNMATCHED_BROKER_POSITION_STATUS) {
          if (localPos.reconciliationCode === 'UNMATCHED_BROKER_POSITION_OWNERSHIP_UNVERIFIED') {
            await positionsDb.remove({ _id: localPos._id });
          }
          continue;
        }
        if (localPos.executionOwnershipVerified !== true) {
          await this._quarantineLocalOwnershipMismatch(
            localPos,
            {
              id: localPos.mt5PositionId,
              symbol: localPos.brokerSymbol || localPos.symbol,
              type: localPos.type,
            },
            now,
            accountInfo
          );
          continue;
        }
        try {
          const closed = await this._handleExternalClose(localPos, now);
          if (closed?.reconciliationPending) this.settlementPendingPositionIds.add(localPos._id);
        } catch (error) {
          this.settlementPendingPositionIds.add(localPos._id);
          this.riskAccountingDelivery = { pending: true, code: error.code || 'CLOSE_RECONCILIATION_FAILED', checkedAt: now };
          console.error('[Monitor] Close reconciliation pending:', this.riskAccountingDelivery.code);
        }
      }
    }

    for (const mt5Pos of mt5Positions) {
      let localPos = localPositions.find(
        (lp) => String(lp.mt5PositionId) === String(mt5Pos.id)
      );
      if (localPos) {
        if (localPos.status === UNMATCHED_BROKER_POSITION_STATUS) {
          await positionsDb.update({ _id: localPos._id }, { $set: {
            currentSl: mt5Pos.stopLoss ?? localPos.currentSl ?? null,
            currentTp: mt5Pos.takeProfit ?? localPos.currentTp ?? null,
            currentPrice: mt5Pos.currentPrice ?? localPos.currentPrice ?? null,
            unrealizedPl: mt5Pos.unrealizedProfit ?? mt5Pos.profit ?? 0,
            lastBrokerPositionSeenAt: now,
          } });
          continue;
        }
        if (
          ['OPEN', 'EXECUTION_RECONCILIATION_PENDING', 'RECONCILIATION_PENDING']
            .includes(localPos.status)
          && !this._isExactOwnedExecutionIntentPosition(localPos, mt5Pos, accountInfo)
        ) {
          await this._quarantineLocalOwnershipMismatch(localPos, mt5Pos, now, accountInfo);
          continue;
        }
        if (
          ['OPEN', 'EXECUTION_RECONCILIATION_PENDING', 'RECONCILIATION_PENDING']
            .includes(localPos.status)
          && localPos.executionOwnershipVerified !== true
        ) {
          const ownershipPatch = {
            executionOwnershipVerified: true,
            executionOwnershipVerifiedAt: now,
            brokerSymbol: mt5Pos.symbol || localPos.brokerSymbol || null,
            brokerMagic: mt5Pos.magic ?? localPos.brokerMagic ?? null,
            mt5Comment: mt5Pos.comment || localPos.mt5Comment || null,
          };
          await positionsDb.update({ _id: localPos._id }, { $set: ownershipPatch });
          await tradesDb.update({ positionDbId: localPos._id }, { $set: ownershipPatch });
          localPos = { ...localPos, ...ownershipPatch };
        }
        if (EXECUTION_INTENT_STATUSES.has(localPos.status)) {
          continue;
        }
        if (localPos.status === 'EXECUTION_RECONCILIATION_PENDING'
          && !['SUBMITTING', 'SUBMITTED', 'UNKNOWN'].includes(localPos.closeSubmissionState)) {
          try {
            await this._ensureExecutionIntentTrade(localPos);
          } catch (persistenceError) {
            await emergencyCloseFilledOrder({
              brokerService: mt5Service,
              orderResult: { positionId: localPos.mt5PositionId, entryAuthorization: localPos.entryAuthorization },
              reasonCode: 'LOCAL_TRADE_RECOVERY_FAILED',
              details: { error: persistenceError?.message || String(persistenceError) },
            });
            continue;
          }
          await this._handlePendingExecutionReconciliation(localPos, mt5Pos, now);
          continue;
        }
        if (
          localPos.status === 'RECONCILIATION_PENDING'
          || ['SUBMITTING', 'SUBMITTED', 'UNKNOWN'].includes(localPos.closeSubmissionState)
        ) {
          const pendingSnapshotPatch = {
            status: 'RECONCILIATION_PENDING',
            currentSl: mt5Pos.stopLoss ?? localPos.currentSl,
            currentTp: mt5Pos.takeProfit ?? localPos.currentTp,
            currentPrice: mt5Pos.currentPrice ?? localPos.currentPrice ?? null,
            unrealizedPl: mt5Pos.unrealizedProfit ?? mt5Pos.profit ?? 0,
            lastBrokerPositionSeenAt: now,
          };
          await positionsDb.update(
            { _id: localPos._id },
            { $set: pendingSnapshotPatch }
          );
          if (localPos.closeSubmissionState === 'REJECTED') {
            await restoreRejectedClose(positionsDb, mt5Service, localPos);
          } else if (localPos.partialCloseIntent?.claimKey) {
            await getPositionCloseCoordinator('live', mt5Service).reconcilePosition(localPos._id);
          }
          continue;
        }

        if (localPos.status === 'OPEN' && localPos.executionIntentToken) {
          try {
            await this._recoverOpenPositionClaim(localPos, mt5Pos, now);
          } catch (claimRecoveryError) {
            await positionsDb.update({ _id: localPos._id }, { $set: {
              status: 'EXECUTION_RECONCILIATION_PENDING',
              reconciliationStatus: 'PENDING',
              reconciliationCode: 'EXECUTION_CLAIM_RECOVERY_FAILED',
              executionClaimRecoveryError: claimRecoveryError?.message || String(claimRecoveryError),
              lastReconciliationAt: now,
            } });
            await emergencyCloseFilledOrder({
              brokerService: mt5Service,
              orderResult: { positionId: localPos.mt5PositionId, entryAuthorization: localPos.entryAuthorization },
              reasonCode: 'EXECUTION_CLAIM_RECOVERY_FAILED',
              details: { error: claimRecoveryError?.message || String(claimRecoveryError) },
            });
            continue;
          }
          try {
            await this._ensureExecutionIntentTrade(localPos);
          } catch (persistenceError) {
            await positionsDb.update({ _id: localPos._id }, { $set: {
              status: 'EXECUTION_RECONCILIATION_PENDING',
              reconciliationStatus: 'PENDING',
              reconciliationCode: 'LOCAL_TRADE_RECOVERY_FAILED',
              localPersistenceError: persistenceError?.message || String(persistenceError),
              lastReconciliationAt: now,
            } });
            await emergencyCloseFilledOrder({
              brokerService: mt5Service,
              orderResult: { positionId: localPos.mt5PositionId, entryAuthorization: localPos.entryAuthorization },
              reasonCode: 'LOCAL_TRADE_RECOVERY_FAILED',
              details: { error: persistenceError?.message || String(persistenceError) },
            });
            continue;
          }
        }

        const marketState = await this._resolveMarketStopState(localPos, mt5Pos, now);
        const marketStopResult = await this._applyMarketStopState(localPos, marketState, now);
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
          await positionsDb.update(
            { _id: effectiveLocalPos._id },
            { $set: snapshotPatch }
          );
        }
      }
    }

    const updatedPositions = await positionsDb.find({});
    if (broadcast) {
      websocketService.broadcast('positions', 'positions_sync', updatedPositions);
    }
    return updatedPositions;
  }

  async _handlePendingExecutionReconciliation(localPos, mt5Pos, now = new Date()) {
    if (['SUBMITTING', 'SUBMITTED', 'UNKNOWN'].includes(localPos?.closeSubmissionState)) {
      return { reconciliationPending: true, code: 'CLOSE_SUBMISSION_RECONCILIATION_REQUIRED' };
    }
    const brokerAcceptanceStatus = String(
      localPos.brokerAcceptanceStatus || localPos.brokerRetcodeName || ''
    ).toUpperCase();
    const requiresAcceptedOrderFinality = [10008, 10010].includes(Number(localPos.brokerRetcodeOpen))
      || ['PLACED', 'DONE_PARTIAL'].includes(brokerAcceptanceStatus);
    if (requiresAcceptedOrderFinality && !localPos.mt5OrderId) {
      const pendingPatch = {
        reconciliationCode: 'ENTRY_ORDER_ID_UNAVAILABLE',
        reconciliationAttempts: (Number(localPos.reconciliationAttempts) || 0) + 1,
        lastReconciliationAt: now,
        lastBrokerPositionSeenAt: now,
      };
      await positionsDb.update({ _id: localPos._id }, { $set: pendingPatch });
      await tradesDb.update({ positionDbId: localPos._id }, { $set: pendingPatch });
      return {
        reconciliationPending: true,
        code: pendingPatch.reconciliationCode,
      };
    }

    // A PLACED/DONE_PARTIAL remainder must be contained before any position is
    // promoted or emergency-closed. Otherwise the remainder may fill after the
    // snapshot (or after a close) and recreate/increase exposure.
    const orderRemainderReceipt = await this._containExactOrderRemainder(localPos.mt5OrderId, localPos.entryAuthorization);
    if (!orderRemainderReceipt.cleared) {
      const reasonCode = this._getOrderRemainderReasonCode(orderRemainderReceipt);
      const pendingPatch = {
        reconciliationCode: reasonCode,
        reconciliationAttempts: (Number(localPos.reconciliationAttempts) || 0) + 1,
        lastReconciliationAt: now,
        lastBrokerPositionSeenAt: now,
        orderRemainderReceipt,
      };
      await positionsDb.update({ _id: localPos._id }, { $set: pendingPatch });
      await tradesDb.update({ positionDbId: localPos._id }, { $set: pendingPatch });
      return {
        reconciliationPending: true,
        code: reasonCode,
        orderRemainderReceipt,
      };
    }

    let effectiveMt5Pos = mt5Pos;
    let dealSummary = null;
    let reconciliationError = null;
    let finalStateError = null;
    let entryFinalityReceipt = null;
    if (localPos.mt5OrderId) {
      let firstObservation = null;
      let secondObservation = null;
      try {
        firstObservation = await this._loadPostCancelEntryObservation(localPos);
        await this._waitForEntryFinalityStability();
        secondObservation = await this._loadPostCancelEntryObservation(localPos);
        effectiveMt5Pos = secondObservation.mt5Pos;
        dealSummary = secondObservation.dealSummary;
        const stable = this._areEntryFinalityObservationsStable(
          firstObservation,
          secondObservation
        );
        entryFinalityReceipt = {
          stable,
          observationCount: 2,
          first: firstObservation.fillEvidence?.fillVolumeReceipt || null,
          second: secondObservation.fillEvidence?.fillVolumeReceipt || null,
        };
        if (effectiveMt5Pos && !stable) {
          finalStateError = 'Post-cancel broker position/deal observations were not stable';
        }
      } catch (error) {
        finalStateError = error?.message || String(error);
      }

      if (finalStateError || !effectiveMt5Pos) {
        const reasonCode = !effectiveMt5Pos && !finalStateError
          ? 'ENTRY_FINAL_POSITION_UNAVAILABLE'
          : entryFinalityReceipt && entryFinalityReceipt.stable === false
            ? 'ENTRY_FINAL_STATE_UNSTABLE'
            : 'ENTRY_FINAL_STATE_UNVERIFIED';
        const emergencyClose = finalStateError && effectiveMt5Pos && localPos.mt5PositionId
          ? await emergencyCloseFilledOrder({
              brokerService: mt5Service,
              orderResult: { positionId: localPos.mt5PositionId, entryAuthorization: localPos.entryAuthorization },
              reasonCode,
              details: { finalStateError, orderRemainderReceipt, entryFinalityReceipt },
            })
          : null;
        const pendingPatch = {
          reconciliationCode: reasonCode,
          reconciliationAttempts: (Number(localPos.reconciliationAttempts) || 0) + 1,
          lastReconciliationAt: now,
          finalStateError,
          orderRemainderReceipt,
          entryFinalityReceipt,
          reconciliationEmergencyClose: emergencyClose || localPos.reconciliationEmergencyClose || null,
          emergencyCloseAttempts: emergencyClose
            ? (Number(localPos.emergencyCloseAttempts) || 0) + 1
            : (Number(localPos.emergencyCloseAttempts) || 0),
          lastEmergencyCloseAt: emergencyClose ? now : localPos.lastEmergencyCloseAt,
        };
        await positionsDb.update({ _id: localPos._id }, { $set: pendingPatch });
        await tradesDb.update({ positionDbId: localPos._id }, { $set: pendingPatch });
        return {
          reconciliationPending: true,
          code: reasonCode,
          orderRemainderReceipt,
          emergencyClose,
        };
      }
    } else {
      try {
        dealSummary = await mt5Service.getPositionDealSummary(localPos.mt5PositionId);
      } catch (error) {
        reconciliationError = error?.message || String(error);
      }
    }

    const fillEvidence = this._buildEntryFillEvidence(localPos, dealSummary, effectiveMt5Pos);
    const {
      entryPrice,
      hasEntryEvidence,
      requestedVolume,
      actualFilledVolume,
      brokerPositionVolume,
      volumeMatchesBroker,
      fillVolumeReceipt,
    } = fillEvidence;
    if (!hasEntryEvidence) {
      const shouldRetryEmergencyClose = localPos.reconciliationEmergencyClose?.succeeded !== true;
      const emergencyClose = shouldRetryEmergencyClose
        ? await emergencyCloseFilledOrder({
            brokerService: mt5Service,
            orderResult: { positionId: localPos.mt5PositionId, entryAuthorization: localPos.entryAuthorization },
            reasonCode: localPos.reconciliationCode || 'ENTRY_DEAL_UNAVAILABLE',
            details: {
              reconciliationError,
              reconciliationAttempt: (Number(localPos.reconciliationAttempts) || 0) + 1,
            },
          })
        : localPos.reconciliationEmergencyClose;
      const pendingPatch = {
        currentSl: effectiveMt5Pos.stopLoss || localPos.currentSl,
        currentTp: effectiveMt5Pos.takeProfit || localPos.currentTp,
        currentPrice: effectiveMt5Pos.currentPrice ?? localPos.currentPrice ?? null,
        unrealizedPl: effectiveMt5Pos.unrealizedProfit ?? effectiveMt5Pos.profit ?? 0,
        reconciliationAttempts: (Number(localPos.reconciliationAttempts) || 0) + 1,
        lastReconciliationAt: now,
        lastBrokerPositionSeenAt: now,
        reconciliationError,
        orderRemainderReceipt,
        entryFinalityReceipt,
        reconciliationEmergencyClose: emergencyClose,
        emergencyCloseAttempts: shouldRetryEmergencyClose
          ? (Number(localPos.emergencyCloseAttempts) || 0) + 1
          : (Number(localPos.emergencyCloseAttempts) || 0),
        lastEmergencyCloseAt: shouldRetryEmergencyClose ? now : localPos.lastEmergencyCloseAt,
      };
      await positionsDb.update({ _id: localPos._id }, { $set: pendingPatch });
      await tradesDb.update({ positionDbId: localPos._id }, { $set: pendingPatch });
      return {
        reconciliationPending: true,
        code: localPos.reconciliationCode || 'ENTRY_DEAL_UNAVAILABLE',
        emergencyClose,
      };
    }

    if (!volumeMatchesBroker) {
      const reasonCode = 'ENTRY_FILL_VOLUME_MISMATCH';
      const emergencyClose = await emergencyCloseFilledOrder({
        brokerService: mt5Service,
        orderResult: { positionId: localPos.mt5PositionId, entryAuthorization: localPos.entryAuthorization },
        reasonCode,
        details: {
          fillVolumeReceipt,
          reconciliationAttempt: (Number(localPos.reconciliationAttempts) || 0) + 1,
        },
      });
      const pendingPatch = {
        reconciliationCode: reasonCode,
        reconciliationAttempts: (Number(localPos.reconciliationAttempts) || 0) + 1,
        lastReconciliationAt: now,
        lastBrokerPositionSeenAt: now,
        fillVolumeReceipt,
        entryFinalityReceipt,
        actualFilledVolume: fillVolumeReceipt.actualFilledVolume,
        brokerPositionVolume: fillVolumeReceipt.brokerPositionVolume,
        reconciliationEmergencyClose: emergencyClose,
        emergencyCloseAttempts: (Number(localPos.emergencyCloseAttempts) || 0) + 1,
        lastEmergencyCloseAt: now,
      };
      await positionsDb.update({ _id: localPos._id }, { $set: pendingPatch });
      await tradesDb.update({ positionDbId: localPos._id }, { $set: pendingPatch });
      return {
        reconciliationPending: true,
        code: reasonCode,
        fillVolumeReceipt,
        emergencyClose,
      };
    }

    if (localPos.entryAuthorization) {
      try {
        const accountInfo = await mt5Service.getAccountInfo();
        const orderIds = new Set(fillEvidence.entryDeals.map(deal => String(deal.orderId)));
        const [orderId] = orderIds;
        if (orderIds.size !== 1 || (localPos.mt5OrderId && orderId !== String(localPos.mt5OrderId))) {
          throw new Error('Recovered entry fills do not belong to one original order');
        }
        const finality = await mt5Service.getEntryOrderFinality(orderId, localPos.entryAuthorization, accountInfo);
        const verified = await mt5Service.verifyEntryProtection(localPos.mt5PositionId, actualFilledVolume,
          localPos.entryAuthorization, accountInfo);
        if (finality.terminal !== true || verified.passed !== true) throw new Error('Recovered entry finality is unverified');
        localPos = { ...localPos, mt5OrderId: orderId, entryProtection: verified };
      } catch (error) {
        const code = error.code || 'ENTRY_POSITION_PROTECTION_UNVERIFIED';
        const patch = { reconciliationCode: code, lastReconciliationAt: now };
        await positionsDb.update({ _id: localPos._id }, { $set: patch });
        await tradesDb.update({ positionDbId: localPos._id }, { $set: patch });
        return { reconciliationPending: true, code };
      }
    }
    let actualBrokerRiskReceipt = null;
    let brokerRiskReceiptError = null;
    try {
      actualBrokerRiskReceipt = await riskManager.buildExactBrokerRiskReceipt({
        symbol: localPos.symbol,
        signal: localPos.type,
        entryPrice,
        sl: localPos.currentSl ?? localPos.initialSl,
        tp: localPos.currentTp ?? localPos.initialTp,
        source: localPos.source,
        strategy: localPos.strategy,
        symbolCustomName: localPos.symbolCustomName,
        logicName: localPos.logicName,
      }, actualFilledVolume, mt5Service);
    } catch (error) {
      brokerRiskReceiptError = error?.message || String(error);
    }
    const postFillProtectionReceipt = buildPostFillProtectionReceipt({
      side: localPos.type,
      plannedEntryPrice: localPos.requestedEntryPrice,
      executedEntryPrice: entryPrice,
      sl: localPos.currentSl ?? localPos.initialSl,
      tp: localPos.currentTp ?? localPos.initialTp,
      plannedRiskAmount: localPos.preFillBrokerRiskReceipt?.expectedLossAmount
        ?? localPos.preFillPlannedRiskAmount,
      actualRiskAmount: actualBrokerRiskReceipt?.expectedLossAmount,
    });
    if (!actualBrokerRiskReceipt || !postFillProtectionReceipt.passed) {
      const reasonCode = actualBrokerRiskReceipt
        ? postFillProtectionReceipt.reasonCode
        : 'BROKER_RISK_RECEIPT_UNAVAILABLE';
      const emergencyClose = await emergencyCloseFilledOrder({
        brokerService: mt5Service,
        orderResult: { positionId: localPos.mt5PositionId, entryAuthorization: localPos.entryAuthorization },
        reasonCode,
        details: {
          brokerRiskReceipt: actualBrokerRiskReceipt,
          brokerRiskReceiptError,
          postFillProtectionReceipt,
          reconciliationAttempt: (Number(localPos.reconciliationAttempts) || 0) + 1,
        },
      });
      const pendingPatch = {
        lotSize: actualFilledVolume,
        requestedVolume: Number.isFinite(requestedVolume) ? requestedVolume : null,
        actualFilledVolume,
        fillVolumeSource: 'EXACT_POSITION_ENTRY_DEALS',
        fillVolumeReceipt,
        orderRemainderReceipt,
        entryFinalityReceipt,
        reconciliationCode: reasonCode,
        reconciliationAttempts: (Number(localPos.reconciliationAttempts) || 0) + 1,
        lastReconciliationAt: now,
        lastBrokerPositionSeenAt: now,
        brokerEntryTime: dealSummary.entryTime || null,
        mt5EntryDealId: dealSummary.entryDeals.at(-1)?.id || null,
        brokerRiskReceipt: actualBrokerRiskReceipt,
        brokerRiskReceiptError,
        postFillProtectionReceipt,
        reconciliationEmergencyClose: emergencyClose,
        emergencyCloseAttempts: (Number(localPos.emergencyCloseAttempts) || 0) + 1,
        lastEmergencyCloseAt: now,
      };
      await positionsDb.update({ _id: localPos._id }, { $set: pendingPatch });
      await tradesDb.update({ positionDbId: localPos._id }, { $set: pendingPatch });
      return {
        reconciliationPending: true,
        code: reasonCode,
        postFillProtectionReceipt,
        emergencyClose,
      };
    }

    const signal = {
      ...(localPos.pendingSignalSnapshot || {}),
      symbol: localPos.symbol,
      signal: localPos.type,
      strategy: localPos.strategy,
      sl: localPos.currentSl ?? localPos.initialSl,
      tp: localPos.currentTp ?? localPos.initialTp,
      setupTimeframe: localPos.setupTimeframe,
      entryTimeframe: localPos.entryTimeframe,
      setupCandleTime: localPos.setupCandleTime,
      entryCandleTime: localPos.entryCandleTime,
    };
    const managedPositionState = buildManagedPositionState({
      signal,
      lotSize: actualFilledVolume,
      entryPrice,
      breakevenConfig: localPos.breakevenConfig || null,
      exitPlan: localPos.exitPlan || null,
      plannedRiskAmount: actualBrokerRiskReceipt.expectedLossAmount,
    });
    const openCapture = buildOpenTradeCapture(signal, managedPositionState);
    const entryDeal = dealSummary.entryDeals.at(-1);
    const confirmedPatch = {
      entryPrice,
      mt5PositionId: localPos.mt5PositionId,
      lotSize: actualFilledVolume,
      requestedVolume: Number.isFinite(requestedVolume) ? requestedVolume : null,
      actualFilledVolume,
      fillVolumeSource: 'EXACT_POSITION_ENTRY_DEALS',
      fillVolumeReceipt,
      orderRemainderReceipt,
      entryFinalityReceipt,
      mt5EntryDealId: entryDeal?.id || null,
      mt5Comment: entryDeal?.comment || localPos.mt5Comment || null,
      brokerEntryTime: dealSummary.entryTime || entryDeal?.time || null,
      slippageEstimate: parseFloat((entryPrice - Number(localPos.requestedEntryPrice)).toFixed(10)),
      plannedRiskAmount: actualBrokerRiskReceipt.expectedLossAmount,
      brokerRiskReceipt: actualBrokerRiskReceipt,
      postFillProtectionReceipt,
      actualRiskAmount: actualBrokerRiskReceipt.expectedLossAmount,
      ...managedPositionState,
      ...openCapture,
      status: 'OPEN',
      executionOwnershipVerified: true,
      executionOwnershipVerifiedAt: now,
      reconciliationStatus: 'CONFIRMED',
      reconciliationCode: null,
      reconciliationAttempts: (Number(localPos.reconciliationAttempts) || 0) + 1,
      lastReconciliationAt: now,
      lastBrokerPositionSeenAt: now,
    };
    await positionsDb.update({ _id: localPos._id }, { $set: confirmedPatch });
    await tradesDb.update({ positionDbId: localPos._id }, { $set: confirmedPatch });
    return {
      promoted: true,
      positionDbId: localPos._id,
      mt5PositionId: localPos.mt5PositionId,
      entryPrice,
      postFillProtectionReceipt,
    };
  }

  async _handleExternalClose(localPos, canonicalCloseObservedAt = new Date()) {
    // A retry after a crash must not downgrade a settled ledger merely because
    // broker history is temporarily unavailable, then record its loss twice.
    const alreadyClosed = typeof tradesDb.findOne === 'function'
      ? await tradesDb.findOne({ positionDbId: localPos._id, status: 'CLOSED' }) : null;
    if (alreadyClosed) {
      if (!localPos.accountKey || alreadyClosed.accountKey !== localPos.accountKey
          || !localPos.mt5PositionId || String(alreadyClosed.mt5PositionId) !== String(localPos.mt5PositionId)) {
        return { reconciliationPending: true, code: 'BROKER_LEDGER_IDENTITY_MISMATCH' };
      }
      await riskAccountingService.replayClosed({ scope: 'live', position: localPos, record: alreadyClosed });
      await positionsDb.remove({ _id: localPos._id, accountKey: localPos.accountKey, mt5PositionId: localPos.mt5PositionId });
      return { closed: true, idempotent: true, mt5CloseDealId: alreadyClosed.mt5CloseDealId || null,
        brokerEvidenceVerified: alreadyClosed.brokerEvidenceVerified === true, closedTrade: alreadyClosed };
    }
    console.log(`[Monitor] Position closed externally: ${localPos.symbol} ${localPos.type}`);
    const effectiveCanonicalCloseObservedAt = localPos.canonicalCloseObservedAt
      || canonicalCloseObservedAt;
    let dealSummary = null;
    let reconciliationErrorMessage = null;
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
        reconciliationErrorMessage = reconciliationError.message;
        console.warn(`[Monitor] Deal reconciliation failed for ${localPos.symbol}: ${reconciliationError.message}`);
      }
    }

    const settlementPosition = {
      ...localPos,
      brokerSymbol: localPos.brokerSymbol || localPos.resolvedBrokerSymbol
        || mt5Service._resolveSymbol?.(localPos.symbol) || localPos.symbol,
    };
    const settlement = validateBrokerSettlement(dealSummary, settlementPosition);
    if (!settlement.passed) {
      const pendingAt = new Date();
      const reconciliation = {
        status: 'PENDING',
        code: settlement.reasonCode,
        positionId: localPos.mt5PositionId || null,
        attempts: (Number(localPos.reconciliationAttempts) || 0) + 1,
        lastAttemptAt: pendingAt,
        error: reconciliationErrorMessage,
      };
      const pendingPatch = {
        status: 'RECONCILIATION_PENDING',
        reconciliationStatus: reconciliation.status,
        reconciliationCode: reconciliation.code,
        reconciliationAttempts: reconciliation.attempts,
        lastReconciliationAt: pendingAt,
        reconciliationError: reconciliation.error,
        canonicalCloseObservedAt: effectiveCanonicalCloseObservedAt,
      };
      await positionsDb.update({ _id: localPos._id }, { $set: pendingPatch });
      await tradesDb.update({ positionDbId: localPos._id, status: { $ne: 'CLOSED' } }, { $set: pendingPatch });
      auditService.orderFailed({
        symbol: localPos.symbol,
        strategy: localPos.strategy,
        module: 'positionMonitor',
        scope: 'live',
        signal: localPos.type,
        positionDbId: localPos._id,
        status: 'PENDING',
        reasonCode: reconciliation.code,
        reasonText: 'Broker position is absent but the exact exit deal is not yet available',
        details: reconciliation,
      });
      return {
        reconciliationPending: true,
        code: reconciliation.code,
        reconciliation,
      };
    }

    const mt5CloseDealId = settlement.lastExitDealId;
    const closedSnapshot = buildClosedTradeSnapshot(settlementPosition, dealSummary, {
      requireBrokerEvidence: true,
      reason: 'EXTERNAL',
      pendingExitAction: localPos.pendingExitAction || null,
      canonicalCloseObservedAt: effectiveCanonicalCloseObservedAt,
    });
    const exitCandleTime = deriveExitCandleTime({
      ...localPos,
      exitCandleTime: null,
      candleExitTime: null,
      exitTime: null,
      closedAt: closedSnapshot.closedAt,
    }, localPos.entryTimeframe || localPos.setupTimeframe || null);
    const brokerPnlParityReceipt = await riskManager.reconcileClosedTradeRisk(
      localPos,
      closedSnapshot,
      { scope: 'live', mt5Service }
    );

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
        pnlSource: closedSnapshot.pnlSource,
        brokerEvidenceVerified: closedSnapshot.brokerEvidenceVerified,
        settlementReceipt: closedSnapshot.settlementReceipt,
        finalSl: localPos.currentSl ?? localPos.finalSl ?? localPos.sl ?? null,
        finalTp: localPos.currentTp ?? localPos.finalTp ?? localPos.tp ?? null,
        brokerRetcodeModify: localPos.brokerRetcodeModify ?? null,
        mt5CloseDealId,
        brokerPnlParityReceipt,
        exitPlanSnapshot: closedSnapshot.exitPlanSnapshot || null,
        managementEvents: closedSnapshot.managementEvents || [],
        realizedRMultiple: closedSnapshot.realizedRMultiple,
        targetRMultipleCaptured: closedSnapshot.targetRMultipleCaptured,
        postBreakevenCandleCapture: closedSnapshot.postBreakevenCandleCapture || null,
        positionSnapshot: buildPositionExportSnapshot({
          ...localPos,
          postBreakevenCandleCapture: closedSnapshot.postBreakevenCandleCapture || localPos.postBreakevenCandleCapture || null,
        }),
      },
    });

    if (ledgerWrites !== 1) return { reconciliationPending: true, code: 'BROKER_LEDGER_WRITE_UNCONFIRMED' };

    await riskAccountingService.drain();

    await positionsDb.remove({ _id: localPos._id, accountKey: localPos.accountKey, mt5PositionId: localPos.mt5PositionId });

    const closedTrade = {
      ...localPos,
      ...closedSnapshot,
      exitCandleTime,
      brokerPnlParityReceipt,
    };

    auditService.orderClosed({
      symbol: localPos.symbol,
      strategy: localPos.strategy,
      module: 'positionMonitor',
      scope: 'live',
      signal: localPos.type,
      price: closedSnapshot.exitPrice,
      positionDbId: localPos._id,
      exitReason: closedSnapshot.exitReason,
      pnl: closedSnapshot.profitLoss,
      reasonCode: closedSnapshot.exitReason || 'EXTERNAL',
      reasonText: `Externally closed ${localPos.symbol} ${localPos.type} P/L ${closedSnapshot.profitLoss.toFixed(2)}`,
      details: {
        exitPrice: closedSnapshot.exitPrice,
        profitPips: closedSnapshot.profitPips,
      },
    });

    websocketService.broadcast('trades', 'trade_closed', closedTrade);
    websocketService.broadcast('positions', 'position_update', { action: 'closed', position: closedTrade });
    await tradeNotificationService.notifyTradeClosed({
      scope: 'live',
      ...closedTrade,
    });
    return closedTrade;
  }

  getStatus() {
    return {
      ...this.lastStatus,
      riskAccountingDelivery: this.riskAccountingDelivery || { pending: true, code: 'RISK_ACCOUNTING_NOT_CHECKED' },
      running: this.running,
      intervalMs: this.running ? this.baseTickMs : 0,
      baseTickMs: this.baseTickMs,
    };
  }
}

const positionMonitor = new PositionMonitor();

module.exports = positionMonitor;
