const DEFAULT_INITIAL_BALANCE = 500;
const DEFAULT_RISK_PER_TRADE_PCT = 1;
const {
  DEFAULT_EXECUTION_POLICY,
  calculateExecutionScore,
  resolveExecutionPolicy,
} = require('./executionPolicyService');
const { resolveDirectionControlConfig } = require('./directionControlConfig');
const { evaluateDirectionControl } = require('./directionControlEvaluator');
const { buildDirectionControlSummary } = require('./directionControlSummary');
const { estimateBarDistance } = require('../utils/timeframe');
const { getInstrument } = require('../config/instruments');
const { resolveValuationInstrument, valuationEvidence, assertSupportedSymbolCustomCostFields } = require('../utils/brokerValuationContract');
const instrumentValuation = require('../utils/instrumentValuation');
const symbolCustomBacktestManagementService = require('./symbolCustomBacktestManagementService');
const historicalExecutionKernel = require('./historicalExecutionKernel');
const RiskProfile = require('../models/RiskProfile');
const { validateProtectiveGeometry } = require('./protectiveOrderService');
const { getTimeframeMs } = require('./backtestDataQualityService');
const { throwIfSymbolCustomBacktestCancelled } = require('../utils/symbolCustomBacktestCancellation');
const {
  EXECUTION_MODE_STRATEGY_ONLY,
  EXECUTION_MODE_LIVE_PARITY,
  createDailyStopTracker,
  evaluateClosedTradeCooldown,
  isDailyStopBlocked,
  recordDailyStopOutcome,
  summarizeDailyStopTracker,
} = require('./symbolCustomExecutionEligibilityService');

const EXECUTION_SCORE_TOO_LOW = 'EXECUTION_SCORE_TOO_LOW';
const SYMBOL_CUSTOM_BACKTEST_PROTECTIVE_LEVELS_REQUIRED = 'SYMBOL_CUSTOM_BACKTEST_PROTECTIVE_LEVELS_REQUIRED';
const SYMBOL_CUSTOM_LIVE_OPEN_POSITION_EXISTS = 'SYMBOL_CUSTOM_LIVE_OPEN_POSITION_EXISTS';
const ZERO_COST_BACKTEST_WARNING = 'ZERO_COST_BACKTEST';
const HISTORICAL_SPREAD_ONLY_COST_WARNING = 'HISTORICAL_SPREAD_ONLY_COST_MODEL';
const US30_PROBABILITY_RANGE_SCALPER_V1 = 'US30_PROBABILITY_RANGE_SCALPER_V1';

function resolveBacktestExecutionMode(symbolCustom = {}, options = {}) {
  const requested = String(options.executionMode || '').trim().toLowerCase();
  if (requested === EXECUTION_MODE_LIVE_PARITY || requested === EXECUTION_MODE_STRATEGY_ONLY) {
    return requested;
  }
  return String(symbolCustom.symbolCustomName || '').trim().toUpperCase() === US30_PROBABILITY_RANGE_SCALPER_V1
    ? EXECUTION_MODE_LIVE_PARITY
    : EXECUTION_MODE_STRATEGY_ONLY;
}

function resolveLiveParityDailyStopConfig(options = {}) {
  return {
    ...RiskProfile.getDefaultStrategyDailyStop(),
    ...(options.strategyDailyStop || {}),
  };
}

function cloneValue(value) {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value));
}

function toNumber(value, fallback = 0) {
  if (value == null || value === '') return fallback;
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function getBarTime(bar = {}) {
  return bar.time || bar.timestamp || bar.date || null;
}

function toEpoch(value) {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function toUtcDateKey(value) {
  const epoch = toEpoch(value);
  if (!epoch) return null;
  return new Date(epoch).toISOString().slice(0, 10);
}

function toUtcHour(value) {
  const epoch = toEpoch(value);
  if (!epoch) return null;
  return new Date(epoch).getUTCHours();
}

function getBarsUpTo(candles = [], currentBar = {}, durationMs = 0, evaluationDurationMs = 0) {
  const currentEpoch = toEpoch(getBarTime(currentBar));
  if (!Number.isFinite(currentEpoch)) return [];

  return candles.filter((bar) => {
    const barEpoch = toEpoch(getBarTime(bar));
    return Number.isFinite(barEpoch) && barEpoch + durationMs <= currentEpoch + evaluationDurationMs;
  });
}

function createTimeHistoryCursor(candles = [], durationMs = 0, evaluationDurationMs = 0) {
  return {
    candles: Array.isArray(candles) ? candles : [],
    nextIndex: 0,
    history: [],
    durationMs,
    evaluationDurationMs,
  };
}

function advanceTimeHistoryCursor(cursor, currentBar = {}) {
  const currentEpoch = toEpoch(getBarTime(currentBar));
  if (!Number.isFinite(currentEpoch)) return [];

  while (cursor.nextIndex < cursor.candles.length) {
    const candle = cursor.candles[cursor.nextIndex];
    const candleEpoch = toEpoch(getBarTime(candle));
    if (!Number.isFinite(candleEpoch)) throw new Error('BACKTEST_INVALID_CANDLE_TIME');
    if (candleEpoch + (cursor.durationMs || 0) > currentEpoch + (cursor.evaluationDurationMs || 0)) break;
    cursor.history.push(candle);
    cursor.nextIndex += 1;
  }

  return cursor.history;
}

function createRoleHistoryCursors(candles, symbolCustom = {}, parameters = {}) {
  const timeframes = symbolCustom.timeframes || {};
  const entry = timeframes.entryTimeframe || parameters.entryTimeframe;
  const setup = timeframes.setupTimeframe || parameters.setupTimeframe || entry;
  const higher = timeframes.higherTimeframe || parameters.higherTimeframe || setup;
  const entryMs = entry ? getTimeframeMs(entry) : 0;
  return {
    setupHistoryCursor: createTimeHistoryCursor(candles.setup, setup ? getTimeframeMs(setup) : 0, entryMs),
    higherHistoryCursor: createTimeHistoryCursor(candles.higher, higher ? getTimeframeMs(higher) : 0, entryMs),
  };
}

function normalizeCandles(candles = {}) {
  const entry = Array.isArray(candles.entry) ? candles.entry : [];
  return {
    setup: Array.isArray(candles.setup) ? candles.setup : entry,
    entry,
    higher: Array.isArray(candles.higher) ? candles.higher : entry,
  };
}

function normalizeCostModel(costModel = {}) {
  assertSupportedSymbolCustomCostFields(costModel);
  return {
    spread: toNumber(costModel.spread, 0),
    commissionPerTrade: toNumber(costModel.commissionPerTrade, 0),
    slippage: toNumber(costModel.slippage, 0),
  };
}

function getZeroCostWarnings(costModel = {}, candles = [], instrument = null) {
  const isZeroCost = toNumber(costModel.spread, 0) === 0
    && toNumber(costModel.commissionPerTrade, 0) === 0
    && toNumber(costModel.slippage, 0) === 0;

  const point = toNumber(instrument?.point ?? instrument?.tickSize, 0);
  const hasHistoricalSpread = Array.isArray(candles) && candles.some((candle) => (
    (candle?.spreadPrice != null && candle?.spreadPrice !== '' && Number.isFinite(Number(candle.spreadPrice)))
    || (candle?.spread != null && candle?.spread !== '' && Number.isFinite(Number(candle.spread)) && point > 0)
  ));

  if (isZeroCost && hasHistoricalSpread) {
    return [{
      reasonCode: HISTORICAL_SPREAD_ONLY_COST_WARNING,
      message: 'Backtest derives spread from historical candles, but commission and slippage are zero.',
    }];
  }

  return isZeroCost
    ? [{
      reasonCode: ZERO_COST_BACKTEST_WARNING,
      message: 'Backtest cost model uses zero spread, commission, and slippage.',
    }]
    : [];
}

function normalizeSignalStats(signalStats = {}) {
  if (typeof signalStats === 'number') {
    return {
      rawSignals: 0,
      openedSignals: 0,
      rejectedSignals: signalStats,
      rejectedSignalDetails: [],
      noSignalReasonCounts: {},
      noSignalReasonSamples: {},
      warnings: [],
    };
  }
  if (!signalStats || typeof signalStats !== 'object') {
    return normalizeSignalStats({});
  }

  const rejectedSignalDetails = Array.isArray(signalStats.rejectedSignalDetails)
    ? signalStats.rejectedSignalDetails
    : [];

  return {
    rawSignals: Math.max(0, Number(signalStats.rawSignals) || 0),
    openedSignals: Math.max(0, Number(signalStats.openedSignals) || 0),
    rejectedSignals: Math.max(0, Number(signalStats.rejectedSignals) || rejectedSignalDetails.length),
    rejectedSignalDetails,
    noSignalReasonCounts: signalStats.noSignalReasonCounts && typeof signalStats.noSignalReasonCounts === 'object'
      ? signalStats.noSignalReasonCounts
      : {},
    noSignalReasonSamples: signalStats.noSignalReasonSamples && typeof signalStats.noSignalReasonSamples === 'object'
      ? signalStats.noSignalReasonSamples
      : {},
    warnings: Array.isArray(signalStats.warnings) ? signalStats.warnings : [],
  };
}

function normalizeNoSignalReason(result = {}) {
  const metadata = result.metadata && typeof result.metadata === 'object' ? result.metadata : {};
  const reasonCode = result.reasonCode || metadata.reasonCode || null;
  const status = result.status || metadata.status || null;
  const reasonText = result.reason || metadata.reason || metadata.blockReason || null;
  const normalizedText = String(reasonText || '')
    .trim()
    .replace(/\b\d+(?:\.\d+)?\b/g, '#')
    .replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 96)
    .toUpperCase();
  const key = String(reasonCode || status || normalizedText || 'NO_SIGNAL')
    .trim()
    .slice(0, 120);

  return {
    key: key || 'NO_SIGNAL',
    sample: reasonText ? String(reasonText).trim().slice(0, 240) : null,
  };
}

function recordNoSignalReason(counts, samples, result = {}) {
  const normalized = normalizeNoSignalReason(result);
  counts.set(normalized.key, (counts.get(normalized.key) || 0) + 1);
  if (!normalized.sample) return;
  const existing = samples.get(normalized.key) || [];
  if (!existing.includes(normalized.sample) && existing.length < 3) {
    samples.set(normalized.key, [...existing, normalized.sample]);
  }
}

function resolveBacktestExecutionPolicy({ symbolCustom = {}, result = {}, options = {} } = {}) {
  if (result.executionPolicy && typeof result.executionPolicy === 'object') {
    return resolveExecutionPolicy(null, result.executionPolicy);
  }

  if (options.executionPolicy && typeof options.executionPolicy === 'object') {
    return resolveExecutionPolicy(null, options.executionPolicy);
  }

  if (symbolCustom.executionPolicy && typeof symbolCustom.executionPolicy === 'object') {
    return resolveExecutionPolicy(null, symbolCustom.executionPolicy);
  }

  return resolveExecutionPolicy(null, DEFAULT_EXECUTION_POLICY);
}

function buildExecutionSignal({ symbolCustom, logicName, result, currentBar, parameters }) {
  const metadata = result.metadata && typeof result.metadata === 'object' ? result.metadata : {};

  return {
    source: 'symbolCustom',
    scope: 'backtest',
    symbol: symbolCustom.symbol,
    symbolCustomId: symbolCustom._id || null,
    symbolCustomName: symbolCustom.symbolCustomName,
    logicName,
    strategy: symbolCustom.symbolCustomName,
    strategyType: 'SymbolCustom',
    setupType: metadata.setupType || metadata.setup || 'symbol_custom',
    signal: result.signal,
    confidence: result.confidence ?? metadata.confidence,
    marketQualityScore: result.marketQualityScore ?? metadata.marketQualityScore,
    marketQualityThreshold: result.marketQualityThreshold ?? metadata.marketQualityThreshold,
    reason: result.reason || null,
    sl: result.sl ?? result.stopLoss ?? null,
    tp: result.tp ?? result.takeProfit ?? null,
    parameters: cloneValue(parameters || {}),
    timestamp: getBarTime(currentBar),
    metadata: cloneValue(metadata),
  };
}

function buildParitySignalReceipt({
  symbolCustom,
  logicName,
  result = {},
  currentBar,
  parameters,
  executionGate,
  scope = 'live',
}) {
  const metadata = result.metadata && typeof result.metadata === 'object' ? result.metadata : {};
  const executionSignal = executionGate?.executionSignal || buildExecutionSignal({
    symbolCustom,
    logicName,
    result,
    currentBar,
    parameters,
  });
  const entryCandleTime = result.entryCandleTime
    || metadata.entryCandleTime
    || getBarTime(currentBar);
  const setupCandleTime = result.setupCandleTime || metadata.setupCandleTime || null;
  return {
    ...executionSignal,
    scope,
    status: result.status || 'SIGNAL',
    reasonCode: result.reasonCode || null,
    stopLoss: result.stopLoss ?? result.sl ?? null,
    takeProfit: result.takeProfit ?? result.tp ?? null,
    setupTimeframe: symbolCustom.timeframes?.setupTimeframe || parameters?.setupTimeframe || null,
    entryTimeframe: symbolCustom.timeframes?.entryTimeframe || parameters?.entryTimeframe || null,
    higherTimeframe: symbolCustom.timeframes?.higherTimeframe || parameters?.higherTimeframe || null,
    ...(setupCandleTime ? { setupCandleTime } : {}),
    entryCandleTime,
    candleTime: entryCandleTime,
    parameterSnapshot: cloneValue(parameters || {}),
    rawActionable: true,
    executionDisposition: executionGate?.allowed ? 'accepted' : 'rejected',
    executionReasonCode: executionGate?.allowed ? null : executionGate?.reasonCode || null,
    executionGate: {
      allowed: executionGate?.allowed === true,
      reasonCode: executionGate?.reasonCode || null,
      detail: executionGate?.detail ? cloneValue(executionGate.detail) : null,
    },
  };
}

function buildRejectedSignalDetail({
  symbolCustom,
  logicName,
  result = {},
  currentBar,
  currentIndex,
  reasonCode,
  reasonText,
  executionScore = null,
  executionPolicy = null,
  duplicateReference = null,
}) {
  return {
    symbol: symbolCustom.symbol,
    symbolCustomId: symbolCustom._id || null,
    symbolCustomName: symbolCustom.symbolCustomName,
    logicName,
    signal: result.signal || 'NONE',
    time: getBarTime(currentBar),
    index: currentIndex,
    reasonCode,
    reasonText,
    strategyReason: result.reason || null,
    executionScore: executionScore ? executionScore.score : null,
    minExecutionScore: executionScore ? executionScore.minExecutionScore : null,
    executionScoreDetails: executionScore ? cloneValue(executionScore.details) : null,
    executionPolicy: executionPolicy ? cloneValue(executionPolicy) : null,
    duplicateReference: duplicateReference ? cloneValue(duplicateReference) : null,
  };
}

function findBacktestDuplicateEntryReference({
  symbolCustom = {},
  result = {},
  currentBar = {},
  currentIndex = 0,
  closedTrades = [],
  executionPolicy = DEFAULT_EXECUTION_POLICY,
}) {
  const entryWindowBars = Number(executionPolicy.duplicateEntryWindowBars) || 0;
  if (entryWindowBars <= 0 || !Array.isArray(closedTrades) || closedTrades.length === 0) {
    return null;
  }

  const signalSide = String(result.signal || '').toUpperCase();
  const currentTime = getBarTime(currentBar);
  const comparableTimeframe = symbolCustom.timeframes?.setupTimeframe
    || symbolCustom.timeframes?.entryTimeframe
    || '1h';

  return [...closedTrades].reverse().find((trade) => {
    if (String(trade.side || '').toUpperCase() !== signalSide) return false;
    if (trade.symbol && symbolCustom.symbol && trade.symbol !== symbolCustom.symbol) return false;
    if (
      trade.symbolCustomName
      && symbolCustom.symbolCustomName
      && trade.symbolCustomName !== symbolCustom.symbolCustomName
    ) {
      return false;
    }

    const entryIndex = Number(trade.entryIndex);
    if (Number.isFinite(entryIndex)) {
      return Math.max(0, currentIndex - entryIndex) <= entryWindowBars;
    }

    if (!trade.entryTime || !currentTime) return false;
    return estimateBarDistance(trade.entryTime, currentTime, comparableTimeframe) <= entryWindowBars;
  }) || null;
}

function evaluateBacktestExecutionGate({
  symbolCustom,
  logicName,
  result,
  currentBar,
  currentIndex,
  parameters,
  options,
  closedTrades,
  executionMode = EXECUTION_MODE_STRATEGY_ONLY,
  dailyStopTracker = null,
  sourceCandleTimeZone = null,
}) {
  const executionPolicy = resolveBacktestExecutionPolicy({ symbolCustom, result, options });
  const duplicateReference = findBacktestDuplicateEntryReference({
    symbolCustom,
    result,
    currentBar,
    currentIndex,
    closedTrades,
    executionPolicy,
  });
  const executionSignal = buildExecutionSignal({
    symbolCustom,
    logicName,
    result,
    currentBar,
    parameters,
  });
  if (executionMode === EXECUTION_MODE_LIVE_PARITY) {
    const timeframe = symbolCustom.timeframes?.entryTimeframe
      || symbolCustom.timeframes?.setupTimeframe
      || '5m';
    const cooldown = evaluateClosedTradeCooldown({
      closedTrades,
      signalCandleTime: getBarTime(currentBar),
      timeframe,
      currentIndex,
      cooldownBarsAfterAnyExit: Number(parameters?.cooldownBarsAfterAnyExit) || 0,
      cooldownBarsAfterLoss: Number(executionPolicy.cooldownBarsAfterLoss) || 0,
    });
    if (!cooldown.allowed) {
      return {
        allowed: false,
        reasonCode: cooldown.reasonCode,
        detail: buildRejectedSignalDetail({
          symbolCustom,
          logicName,
          result,
          currentBar,
          currentIndex,
          reasonCode: cooldown.reasonCode,
          reasonText: cooldown.reason,
          executionPolicy,
          duplicateReference,
        }),
      };
    }

    const dailyStop = isDailyStopBlocked(
      dailyStopTracker,
      getBarTime(currentBar),
      sourceCandleTimeZone
    );
    if (dailyStop.blocked) {
      return {
        allowed: false,
        reasonCode: dailyStop.reasonCode,
        detail: buildRejectedSignalDetail({
          symbolCustom,
          logicName,
          result,
          currentBar,
          currentIndex,
          reasonCode: dailyStop.reasonCode,
          reasonText: dailyStop.reason,
          executionPolicy,
          duplicateReference,
        }),
      };
    }
  }
  const executionScore = calculateExecutionScore(executionSignal, executionPolicy, {
    sameDirectionSymbolPositions: 0,
    sameDirectionCategoryPositions: 0,
    duplicatePenalty: Boolean(duplicateReference),
  });

  if (executionScore.score < executionPolicy.minExecutionScore) {
    return {
      allowed: false,
      reasonCode: EXECUTION_SCORE_TOO_LOW,
      detail: buildRejectedSignalDetail({
        symbolCustom,
        logicName,
        result,
        currentBar,
        currentIndex,
        reasonCode: EXECUTION_SCORE_TOO_LOW,
        reasonText: `Execution score too low: ${executionScore.score.toFixed(2)} < ${executionPolicy.minExecutionScore.toFixed(2)}`,
        executionScore,
        executionPolicy,
        duplicateReference,
      }),
    };
  }

  return {
    allowed: true,
    executionSignal,
    executionScore,
    executionPolicy,
    duplicateReference,
  };
}

function resolveRiskPerTradePct(symbolCustom = {}, options = {}) {
  const fromRiskConfig = Number(symbolCustom.riskConfig?.maxRiskPerTradePct);
  if (Number.isFinite(fromRiskConfig) && fromRiskConfig > 0) return fromRiskConfig;

  const fromOptions = Number(options.riskPerTradePct);
  if (Number.isFinite(fromOptions) && fromOptions > 0) return fromOptions;

  return DEFAULT_RISK_PER_TRADE_PCT;
}

function resolveStopTakeProfit(result = {}, side, entryPrice) {
  let sl = result.sl ?? result.stopLoss;
  let tp = result.tp ?? result.takeProfit;

  if (sl == null && result.slDistance != null) {
    const distance = Math.abs(toNumber(result.slDistance, 0));
    if (distance > 0) sl = side === 'BUY' ? entryPrice - distance : entryPrice + distance;
  }

  if (tp == null && result.tpDistance != null) {
    const distance = Math.abs(toNumber(result.tpDistance, 0));
    if (distance > 0) tp = side === 'BUY' ? entryPrice + distance : entryPrice - distance;
  }

  sl = sl == null ? null : toNumber(sl, null);
  tp = tp == null ? null : toNumber(tp, null);

  return {
    sl: Number.isFinite(sl) ? sl : null,
    tp: Number.isFinite(tp) ? tp : null,
  };
}

function getEntryPrice(side, close, costModel) {
  const adjustment = costModel.spread + costModel.slippage;
  return side === 'BUY' ? close + adjustment : close - adjustment;
}

function resolveBacktestInstrument(symbol, options = {}) {
  return resolveValuationInstrument(getInstrument(symbol) || null, symbol, options);
}

function calculateQuantity({
  balance,
  entryPrice,
  sl,
  riskPerTradePct,
  instrument = null,
  aggressiveMinLot = true,
}) {
  const riskAmount = balance * (riskPerTradePct / 100);
  const slDistance = Math.abs(entryPrice - sl);

  if (instrument && riskAmount > 0 && slDistance > 0) {
    const riskPerLot = instrumentValuation.calculateRiskPerLot({
      entryPrice,
      slPrice: sl,
      instrument,
    });

    if (riskPerLot > 0) {
      const theoreticalLotSize = riskAmount / riskPerLot;
      // Keep SymbolCustom backtests aligned with live/paper Aggressive Min-Lot Mode.
      // Small accounts still open broker minLot; plannedRiskAmount records the real higher risk.
      const lotSize = instrumentValuation.normalizeLotSize(theoreticalLotSize, {
        instrument,
        aggressiveMinLot,
      });
      const plannedRiskAmount = instrumentValuation.calculatePlannedRiskAmount({
        entryPrice,
        slPrice: sl,
        lotSize,
        instrument,
      });
      const minLot = instrumentValuation.getMinLot(instrument);
      const lotStep = instrumentValuation.getLotStep(instrument);

      return {
        quantity: lotSize,
        lotSize,
        theoreticalLotSize,
        minLot,
        lotStep,
        aggressiveMinLotApplied: theoreticalLotSize > 0 && theoreticalLotSize < minLot && lotSize >= minLot,
        positionSizingMode: 'BROKER_LOT_RISK_BASED',
        plannedRiskAmount,
        requestedRiskAmount: riskAmount,
      };
    }
  }

  if (riskAmount > 0 && slDistance > 0) {
    return {
      quantity: riskAmount / slDistance,
      lotSize: null,
      theoreticalLotSize: null,
      minLot: null,
      lotStep: null,
      aggressiveMinLotApplied: false,
      positionSizingMode: 'RISK_BASED',
      plannedRiskAmount: riskAmount,
      requestedRiskAmount: riskAmount,
    };
  }

  return {
    quantity: 1,
    lotSize: null,
    theoreticalLotSize: null,
    minLot: null,
    lotStep: null,
    aggressiveMinLotApplied: false,
    positionSizingMode: 'ABSTRACT_UNIT',
    plannedRiskAmount: null,
    requestedRiskAmount: null,
  };
}

function calculatePnl(position, exitPrice, costModel) {
  const normalizedCostModel = normalizeCostModel(costModel || {});
  const instrument = position?.valuationInstrument || resolveBacktestInstrument(position?.symbol);
  if (instrument && String(position?.positionSizingMode || '').startsWith('BROKER_LOT')) {
    return instrumentValuation.calculateGrossProfitLoss({
      type: position.side,
      entryPrice: position.entryPrice,
      exitPrice,
      lotSize: position.quantity,
      instrument,
    }) - normalizedCostModel.commissionPerTrade;
  }

  const direction = position.side === 'BUY' ? 1 : -1;
  return ((exitPrice - position.entryPrice) * direction * position.quantity) - normalizedCostModel.commissionPerTrade;
}

function resolveMarketMarkFill(position, currentBar = {}, costModel = {}, options = {}) {
  if (!position) return null;
  return historicalExecutionKernel.getMarketExitFill({
    position,
    candle: currentBar,
    priceField: 'close',
    costModel: normalizeCostModel(costModel || {}),
    instrument: options.instrument || position.valuationInstrument || resolveBacktestInstrument(position.symbol) || {},
    spreadMultiplier: options.spreadMultiplier || 1,
    slippageMultiplier: 0, // An unrealized mark is not a hypothetical liquidation fill.
  });
}

function calculateUnrealizedPnl(position, currentBar = {}, costModel = {}, options = {}) {
  if (!position) return 0;
  const markFill = resolveMarketMarkFill(position, currentBar, costModel, options);
  const markPrice = markFill?.price ?? toNumber(currentBar.close, position.entryPrice);
  if (!Number.isFinite(markPrice)) return 0;
  return calculatePnl(position, markPrice, normalizeCostModel(costModel));
}

function calculateRMultiple(pnl, plannedRiskAmount) {
  if (!plannedRiskAmount || plannedRiskAmount <= 0) return null;
  return pnl / plannedRiskAmount;
}

function buildEquityCurvePoint(bar, balance, openPosition = null, costModel = {}, options = {}) {
  const markFill = resolveMarketMarkFill(openPosition, bar, costModel, options);
  const unrealizedPnl = calculateUnrealizedPnl(openPosition, bar, costModel, options);
  const equity = balance + unrealizedPnl;

  return {
    time: getBarTime(bar),
    balance,
    equity,
    openPosition: openPosition ? {
      side: openPosition.side,
      entryPrice: openPosition.entryPrice,
      quantity: openPosition.quantity,
      lotSize: openPosition.lotSize ?? openPosition.quantity,
      markPrice: markFill?.price ?? toNumber(bar.close, openPosition.entryPrice),
      unrealizedPnl,
    } : null,
  };
}

function detectStopTakeProfitExit(position, bar = {}, options = {}) {
  const exit = historicalExecutionKernel.evaluateBarriers(position, bar, options);
  return exit ? { ...exit, exitReason: exit.reason } : null;
}

function buildStaticContext({ symbolCustom, logicName, parameters }) {
  return {
    scope: 'backtest',
    symbol: symbolCustom.symbol,
    symbolCustomId: symbolCustom._id || null,
    symbolCustomName: symbolCustom.symbolCustomName,
    logicName,
    timeframes: cloneValue(symbolCustom.timeframes || {}),
    parameters: cloneValue(parameters || {}),
    riskConfig: cloneValue(symbolCustom.riskConfig || {}),
    sessionFilter: cloneValue(symbolCustom.sessionFilter || {}),
    newsFilter: cloneValue(symbolCustom.newsFilter || {}),
    beConfig: cloneValue(symbolCustom.beConfig || {}),
    entryConfig: cloneValue(symbolCustom.entryConfig || {}),
    exitConfig: cloneValue(symbolCustom.exitConfig || {}),
  };
}

function indexClosedTrade(trade, tradeIndexes = {}) {
  const exitDateUtc = toUtcDateKey(trade?.exitTime);
  if (exitDateUtc) {
    const tradesForExitDate = tradeIndexes.byExitDate.get(exitDateUtc) || [];
    tradesForExitDate.push(trade);
    tradeIndexes.byExitDate.set(exitDateUtc, tradesForExitDate);
  }

  const entryDateUtc = trade?.entryDateUtc;
  if (entryDateUtc) {
    const tradesForEntryDate = tradeIndexes.byEntryDate.get(entryDateUtc) || [];
    tradesForEntryDate.push(trade);
    tradeIndexes.byEntryDate.set(entryDateUtc, tradesForEntryDate);
  }
}

function buildContext({
  symbolCustom,
  logicName,
  parameters,
  candles,
  currentBar,
  currentIndex,
  openPosition,
  balance,
  closedTrades,
  candleHistories,
  staticContext,
  tradeIndexes,
  costModel,
  marketPricing,
}) {
  const currentTime = getBarTime(currentBar);
  const currentDateUtc = toUtcDateKey(currentTime);
  const lastClosedTrade = closedTrades.length ? closedTrades[closedTrades.length - 1] : null;
  const todayClosedTrades = currentDateUtc
    ? (tradeIndexes?.byExitDate.get(currentDateUtc) || [])
    : [];
  const todayTrades = currentDateUtc
    ? [...(tradeIndexes?.byEntryDate.get(currentDateUtc) || [])]
    : [];
  if (openPosition && openPosition.entryDateUtc === currentDateUtc) {
    todayTrades.push(cloneValue(openPosition));
  }

  const unrealizedPnl = calculateUnrealizedPnl(
    openPosition,
    currentBar,
    costModel || {},
    marketPricing || {}
  );

  return {
    ...(staticContext || buildStaticContext({ symbolCustom, logicName, parameters })),
    candles: {
      setup: candleHistories?.setup || getBarsUpTo(candles.setup, currentBar),
      entry: candleHistories?.entry || candles.entry.slice(0, currentIndex + 1),
      higher: candleHistories?.higher || getBarsUpTo(candles.higher, currentBar),
    },
    currentBar,
    currentIndex,
    openPosition: openPosition ? cloneValue(openPosition) : null,
    closedTrades,
    lastClosedTrade,
    currentUtcHour: toUtcHour(currentTime),
    todayClosedTrades,
    todayTrades,
    barsSinceLastExit: lastClosedTrade && Number.isFinite(Number(lastClosedTrade.exitIndex))
      ? currentIndex - Number(lastClosedTrade.exitIndex)
      : null,
    balance,
    equity: balance + unrealizedPnl,
    unrealizedPnl,
  };
}

function buildZeroSummary(signalStats = {}) {
  const normalizedStats = normalizeSignalStats(signalStats);
  return {
    trades: 0,
    wins: 0,
    losses: 0,
    netPnl: 0,
    grossWin: 0,
    grossLoss: 0,
    profitFactor: null,
    winRate: null,
    avgR: null,
    avgWin: 0,
    avgLoss: 0,
    maxDrawdown: 0,
    maxSingleLoss: 0,
    maxWin: 0,
    maxConsecutiveLosses: 0,
    dailyTradeCounts: {},
    modulePerformance: {},
    rawSignals: normalizedStats.rawSignals,
    openedSignals: normalizedStats.openedSignals,
    rejectedSignals: normalizedStats.rejectedSignals,
    rejectedSignalDetails: normalizedStats.rejectedSignalDetails,
    noSignalReasonCounts: normalizedStats.noSignalReasonCounts,
    noSignalReasonSamples: normalizedStats.noSignalReasonSamples,
    warnings: normalizedStats.warnings,
    directionControl: buildDirectionControlSummary([]),
  };
}

function getTradeModuleName(trade = {}) {
  return trade.moduleName
    || trade.executionSignal?.metadata?.moduleName
    || trade.executionSignal?.metadata?.module
    || trade.executionSignal?.metadata?.setupType
    || 'UNKNOWN';
}

function buildDailyTradeCounts(trades = []) {
  return trades.reduce((counts, trade) => {
    const key = trade.entryDateUtc || toUtcDateKey(trade.entryTime) || 'UNKNOWN';
    counts[key] = (counts[key] || 0) + 1;
    return counts;
  }, {});
}

function buildModulePerformance(trades = []) {
  return trades.reduce((modules, trade) => {
    const moduleName = getTradeModuleName(trade);
    if (!modules[moduleName]) {
      modules[moduleName] = {
        trades: 0,
        wins: 0,
        losses: 0,
        netPnl: 0,
        grossWin: 0,
        grossLoss: 0,
        profitFactor: null,
      };
    }
    const bucket = modules[moduleName];
    const pnl = toNumber(trade.pnl, 0);
    bucket.trades += 1;
    bucket.netPnl += pnl;
    if (pnl > 0) {
      bucket.wins += 1;
      bucket.grossWin += pnl;
    } else if (pnl < 0) {
      bucket.losses += 1;
      bucket.grossLoss += Math.abs(pnl);
    }
    bucket.profitFactor = bucket.grossLoss > 0 ? bucket.grossWin / bucket.grossLoss : null;
    return modules;
  }, {});
}

function calculateMaxConsecutiveLosses(trades = []) {
  let current = 0;
  let max = 0;
  trades.forEach((trade) => {
    if (toNumber(trade.pnl, 0) < 0) {
      current += 1;
      max = Math.max(max, current);
    } else if (toNumber(trade.pnl, 0) > 0) {
      current = 0;
    }
  });
  return max;
}

function buildSummary(trades, equityCurve, initialBalance, signalStats = {}) {
  const normalizedStats = normalizeSignalStats(signalStats);
  if (!trades.length) {
    return buildZeroSummary(normalizedStats);
  }

  const wins = trades.filter((trade) => trade.pnl > 0);
  const losses = trades.filter((trade) => trade.pnl < 0);
  const netPnl = trades.reduce((sum, trade) => sum + trade.pnl, 0);
  const grossWin = wins.reduce((sum, trade) => sum + trade.pnl, 0);
  const grossLoss = losses.reduce((sum, trade) => sum + Math.abs(trade.pnl), 0);
  const rValues = trades
    .map((trade) => trade.rMultiple)
    .filter((value) => Number.isFinite(value));

  let peak = initialBalance;
  let maxDrawdown = 0;
  equityCurve.forEach((point) => {
    const equity = toNumber(point.equity, peak);
    if (equity > peak) peak = equity;
    maxDrawdown = Math.max(maxDrawdown, peak - equity);
  });

  return {
    trades: trades.length,
    wins: wins.length,
    losses: losses.length,
    netPnl,
    grossWin,
    grossLoss,
    profitFactor: grossLoss > 0 ? grossWin / grossLoss : (grossWin > 0 ? null : null),
    winRate: trades.length ? wins.length / trades.length : null,
    avgR: rValues.length ? rValues.reduce((sum, value) => sum + value, 0) / rValues.length : null,
    avgWin: wins.length ? grossWin / wins.length : 0,
    avgLoss: losses.length ? grossLoss / losses.length : 0,
    maxDrawdown,
    maxSingleLoss: losses.length ? Math.min(...losses.map((trade) => trade.pnl)) : 0,
    maxWin: wins.length ? Math.max(...wins.map((trade) => trade.pnl)) : 0,
    maxConsecutiveLosses: calculateMaxConsecutiveLosses(trades),
    dailyTradeCounts: buildDailyTradeCounts(trades),
    modulePerformance: buildModulePerformance(trades),
    rawSignals: normalizedStats.rawSignals,
    openedSignals: normalizedStats.openedSignals,
    rejectedSignals: normalizedStats.rejectedSignals,
    rejectedSignalDetails: normalizedStats.rejectedSignalDetails,
    noSignalReasonCounts: normalizedStats.noSignalReasonCounts,
    noSignalReasonSamples: normalizedStats.noSignalReasonSamples,
    warnings: normalizedStats.warnings,
    directionControl: buildDirectionControlSummary(trades),
  };
}

function resolveSymbolCustomEntryThesisLevels(result = {}) {
  const metadata = result.metadata && typeof result.metadata === 'object' ? result.metadata : {};
  const indicators = result.indicators || metadata.indicators || metadata.indicatorsSnapshot || {};
  return {
    zone_boundary: result.zoneBoundary
      ?? result.zone_boundary
      ?? metadata.zoneBoundary
      ?? metadata.zone_boundary
      ?? indicators.zoneBoundary
      ?? indicators.zone_boundary,
    pinbar_extreme: result.pinbarExtreme
      ?? result.pinbar_extreme
      ?? metadata.pinbarExtreme
      ?? metadata.pinbar_extreme
      ?? indicators.pinbarExtreme
      ?? indicators.pinbar_extreme,
    entry_swing: result.entrySwing
      ?? result.entry_swing
      ?? result.structureAnchor
      ?? metadata.entrySwing
      ?? metadata.entry_swing
      ?? metadata.structureAnchor
      ?? indicators.entrySwing
      ?? indicators.entry_swing
      ?? indicators.structureAnchor,
  };
}

function isOpposingSignalForPosition(position, signal) {
  if (!position || !signal) return false;
  const side = String(position.side || position.type || '').toUpperCase();
  const direction = String(signal || '').toUpperCase();
  return (side === 'BUY' && direction === 'SELL') || (side === 'SELL' && direction === 'BUY');
}

function buildSymbolCustomOpposingSignal(position, result = {}, currentBar, currentIndex) {
  const signal = result.signal || 'NONE';
  if (!isOpposingSignalForPosition(position, signal)) return null;
  const metadata = result.metadata && typeof result.metadata === 'object' ? result.metadata : {};
  return {
    name: result.reasonCode || metadata.signalName || metadata.reasonCode || metadata.module || signal,
    direction: signal,
    signalTime: getBarTime(currentBar),
    barIndex: currentIndex,
    repaintSafe: result.repaintSafe === true
      || metadata.repaintSafe === true
      || metadata.closedBarSafe === true,
  };
}

function updateSymbolCustomDirectionControlPostTrigger(position, bar = {}) {
  if (!position?.directionControl?.firstTriggered) return;
  const triggerPrice = Number(position.directionControlTriggerPrice);
  const entryPrice = Number(position.entryPrice);
  const stopLoss = Number(position.sl);
  const high = Number(bar.high);
  const low = Number(bar.low);
  if (
    !Number.isFinite(triggerPrice)
    || !Number.isFinite(entryPrice)
    || !Number.isFinite(stopLoss)
    || !Number.isFinite(high)
    || !Number.isFinite(low)
  ) {
    return;
  }
  const riskDistance = Math.abs(entryPrice - stopLoss);
  if (!Number.isFinite(riskDistance) || riskDistance <= 0) return;
  const favourable = position.side === 'SELL'
    ? (triggerPrice - low) / riskDistance
    : (high - triggerPrice) / riskDistance;
  const adverse = position.side === 'SELL'
    ? (triggerPrice - high) / riskDistance
    : (low - triggerPrice) / riskDistance;
  if (Number.isFinite(favourable)) {
    position.directionControlPostTriggerMfeR = Math.max(
      Number(position.directionControlPostTriggerMfeR) || 0,
      favourable
    );
  }
  if (Number.isFinite(adverse)) {
    position.directionControlPostTriggerMaeR = Math.min(
      Number(position.directionControlPostTriggerMaeR) || 0,
      adverse
    );
  }
}

function evaluateSymbolCustomDirectionControlAudit({
  position,
  config,
  candles,
  currentBar,
  currentIndex,
  symbolCustom,
  logicName,
  result,
}) {
  if (!position || !config || config.enabled !== true) return null;
  updateSymbolCustomDirectionControlPostTrigger(position, currentBar);
  const metadata = result?.metadata && typeof result.metadata === 'object' ? result.metadata : {};
  const opposingSignal = buildSymbolCustomOpposingSignal(position, result || {}, currentBar, currentIndex);
  const evaluation = evaluateDirectionControl({
    config,
    position,
    candles,
    currentBar,
    currentIndex,
    existingState: position.directionControl || null,
    strategyContext: {
      symbol: symbolCustom?.symbol || position.symbol,
      symbolCustomId: symbolCustom?._id || position.symbolCustomId || null,
      symbolCustomName: symbolCustom?.symbolCustomName || position.symbolCustomName || null,
      strategy: position.strategyName || position.symbolCustomName || logicName,
      atr: metadata.atr ?? result?.atr ?? currentBar?.atr ?? null,
      entryThesisLevels: position.entryThesisLevels || null,
      opposingSignal,
      currentBarClosed: true,
    },
    serverTime: getBarTime(currentBar),
  });

  if (!evaluation?.event || !evaluation.statePatch?.directionControl) {
    return evaluation;
  }

  const existingEvents = Array.isArray(position.directionControlEvents)
    ? position.directionControlEvents
    : [];
  if (existingEvents.some((event) => event.eventKey === evaluation.event.eventKey)) {
    return evaluation;
  }

  position.directionControlEvents = [...existingEvents, evaluation.event];
  position.managementEvents = [
    ...(Array.isArray(position.managementEvents) ? position.managementEvents : []),
    evaluation.event,
  ];
  position.directionControl = {
    ...(position.directionControl || {}),
    ...evaluation.statePatch.directionControl,
  };
  position.directionControlTriggerPrice = Number(evaluation.event.currentPrice);
  position.directionControlPostTriggerMfeR = 0;
  position.directionControlPostTriggerMaeR = 0;
  updateSymbolCustomDirectionControlPostTrigger(position, currentBar);
  return evaluation;
}

function openTrade({
  symbolCustom,
  logicName,
  result,
  currentBar,
  currentIndex,
  balance,
  riskPerTradePct,
  costModel,
  executionGate = null,
  signalBar = null,
  signalIndex = null,
  scenarioConfig = null,
  instrument: frozenInstrument = null,
}) {
  if (!Number.isFinite(Number(balance)) || Number(balance) <= 0) return null;
  const side = result.signal;
  const metadata = result.metadata && typeof result.metadata === 'object' ? result.metadata : {};
  const instrument = frozenInstrument || resolveBacktestInstrument(symbolCustom.symbol);
  const fill = historicalExecutionKernel.getEntryFill({
    side,
    candle: currentBar,
    costModel,
    instrument: instrument || {},
    spreadMultiplier: scenarioConfig?.spreadMultiplier || 1,
    slippageMultiplier: scenarioConfig?.slippageMultiplier || 1,
  });
  if (!fill) return null;
  const entryPrice = fill.price;
  const { sl, tp } = resolveStopTakeProfit(result, side, entryPrice);
  if (sl == null || tp == null) return null;
  if (!validateProtectiveGeometry({ side, entryPrice, sl, tp }).valid) return null;

  const sizing = calculateQuantity({
    balance,
    entryPrice,
    sl,
    riskPerTradePct,
    instrument,
  });

  const exitPlan = symbolCustomBacktestManagementService.resolveSignalExitPlan(result, metadata);
  require('../utils/brokerValuationContract').assertNativeSimulationSupported(instrument, { exitPlan, priceLevels: [sl, tp] });
  const atrAtEntry = toNumber(result.indicatorsSnapshot?.atr ?? metadata.atr, null);
  const structureAnchor = toNumber(
    result.structureAnchor ?? metadata.structureAnchor ?? result.entrySwing ?? metadata.entrySwing,
    null
  );
  return {
    id: `${symbolCustom._id || symbolCustom.symbolCustomName || symbolCustom.symbol}:${currentIndex}`,
    symbol: symbolCustom.symbol,
    symbolCustomId: symbolCustom._id || null,
    symbolCustomName: symbolCustom.symbolCustomName,
    logicName,
    strategy: symbolCustom.symbolCustomName,
    valuationInstrument: instrument ? cloneValue(instrument) : null,
    valuationContract: valuationEvidence(instrument),
    side,
    type: side,
    entryTime: getBarTime(currentBar),
    openedAt: getBarTime(currentBar),
    entryIndex: currentIndex,
    entryHourUtc: toUtcHour(getBarTime(currentBar)),
    entryDateUtc: toUtcDateKey(getBarTime(currentBar)),
    entryPrice,
    sl,
    currentSl: sl,
    originalSl: sl,
    tp,
    currentTp: tp,
    originalTp: tp,
    entryReason: result.reason || null,
    signalTime: getBarTime(signalBar || currentBar),
    signalIndex: signalIndex ?? currentIndex,
    executionCost: {
      scenario: scenarioConfig?.scenario || 'baseline',
      spreadPrice: fill.spreadPrice,
      slippagePrice: fill.slippagePrice,
      spreadSource: fill.spreadSource,
    },
    strategyName: result.strategyName || metadata.strategyName || symbolCustom.symbolCustomName,
    moduleName: result.moduleName || metadata.moduleName || metadata.module || null,
    entryThesisLevels: resolveSymbolCustomEntryThesisLevels(result),
    indicators: cloneValue(result.indicators || metadata.indicators || metadata.indicatorsSnapshot || null),
    quantity: sizing.quantity,
    originalQuantity: sizing.quantity,
    lotSize: sizing.lotSize ?? sizing.quantity,
    originalLotSize: sizing.lotSize ?? sizing.quantity,
    theoreticalLotSize: sizing.theoreticalLotSize,
    minLot: sizing.minLot,
    lotStep: sizing.lotStep,
    aggressiveMinLotApplied: sizing.aggressiveMinLotApplied === true,
    requestedRiskAmount: sizing.requestedRiskAmount,
    realizedPnl: 0,
    partialsExecutedIndices: [],
    positionSizingMode: sizing.positionSizingMode,
    plannedRiskAmount: Number.isFinite(Number(sizing.plannedRiskAmount))
      ? parseFloat(Number(sizing.plannedRiskAmount).toFixed(4))
      : sizing.plannedRiskAmount,
    atrAtEntry,
    exitPlan,
    exitPlanSnapshot: exitPlan ? cloneValue(exitPlan) : null,
    structureAnchor,
    initialStructureAnchor: structureAnchor,
    protectiveStructureFormed: false,
    requireNewStructureForProtection: result.requireNewStructureForProtection === true
      || metadata.requireNewStructureForProtection === true,
    maxFavourablePrice: entryPrice,
    maxAdversePrice: entryPrice,
    breakevenActivated: false,
    trailingActivated: false,
    breakevenPhase: 'initial',
    confidence: result.confidence ?? result.metadata?.confidence ?? null,
    executionScore: executionGate?.executionScore?.score ?? null,
    executionScoreDetails: executionGate?.executionScore?.details ? cloneValue(executionGate.executionScore.details) : null,
    executionPolicy: executionGate?.executionPolicy ? cloneValue(executionGate.executionPolicy) : null,
    executionSignal: executionGate?.executionSignal ? cloneValue(executionGate.executionSignal) : null,
    managementEvents: [],
    directionControlEvents: [],
    directionControl: null,
  };
}

function closeTrade(position, currentBar, currentIndex, exitPrice, exitReason, costModel) {
  const remainingPnl = calculatePnl(position, exitPrice, costModel);
  const realizedPnl = toNumber(position.realizedPnl, 0);
  const pnl = realizedPnl + remainingPnl;
  const plannedRiskAmount = position.plannedRiskAmount;
  return {
    id: position.id || null,
    valuationContract: cloneValue(position.valuationContract || valuationEvidence(position.valuationInstrument)),
    symbol: position.symbol,
    symbolCustomId: position.symbolCustomId || null,
    symbolCustomName: position.symbolCustomName,
    logicName: position.logicName,
    side: position.side,
    entryTime: position.entryTime,
    entryIndex: position.entryIndex,
    entryHourUtc: position.entryHourUtc,
    entryDateUtc: position.entryDateUtc,
    entryPrice: position.entryPrice,
    signalTime: position.signalTime || null,
    signalIndex: position.signalIndex ?? null,
    executionCost: position.executionCost ? cloneValue(position.executionCost) : null,
    exitTime: getBarTime(currentBar),
    exitIndex: currentIndex,
    exitPrice,
    sl: position.sl,
    originalSl: position.originalSl ?? null,
    tp: position.tp,
    originalTp: position.originalTp ?? null,
    pnl,
    settlementPnl: remainingPnl,
    partialRealizedPnl: realizedPnl,
    rMultiple: calculateRMultiple(pnl, plannedRiskAmount),
    exitReason,
    entryReason: position.entryReason,
    strategyName: position.strategyName || null,
    moduleName: position.moduleName || null,
    indicators: cloneValue(position.indicators || null),
    quantity: position.originalQuantity ?? position.quantity,
    lotSize: position.originalLotSize ?? position.lotSize ?? position.originalQuantity ?? position.quantity,
    originalLotSize: position.originalLotSize ?? position.lotSize ?? null,
    theoreticalLotSize: position.theoreticalLotSize ?? null,
    minLot: position.minLot ?? null,
    lotStep: position.lotStep ?? null,
    aggressiveMinLotApplied: position.aggressiveMinLotApplied === true,
    requestedRiskAmount: position.requestedRiskAmount ?? null,
    remainingQuantityAtExit: position.quantity,
    positionSizingMode: position.positionSizingMode,
    plannedRiskAmount,
    atrAtEntry: position.atrAtEntry ?? null,
    exitPlanSnapshot: position.exitPlanSnapshot ? cloneValue(position.exitPlanSnapshot) : null,
    maxFavourablePrice: position.maxFavourablePrice ?? null,
    maxAdversePrice: position.maxAdversePrice ?? null,
    breakevenActivated: position.breakevenActivated === true,
    trailingActivated: position.trailingActivated === true,
    breakevenPhase: position.breakevenPhase || null,
    protectiveStructureFormed: position.protectiveStructureFormed === true,
    structureAnchor: position.structureAnchor ?? null,
    confidence: position.confidence,
    executionScore: position.executionScore,
    executionScoreDetails: position.executionScoreDetails ? cloneValue(position.executionScoreDetails) : null,
    executionPolicy: position.executionPolicy ? cloneValue(position.executionPolicy) : null,
    executionSignal: position.executionSignal ? cloneValue(position.executionSignal) : null,
    managementEvents: Array.isArray(position.managementEvents) ? cloneValue(position.managementEvents) : [],
    directionControlEvents: Array.isArray(position.directionControlEvents)
      ? cloneValue(position.directionControlEvents)
      : [],
    directionControl: position.directionControl ? cloneValue(position.directionControl) : null,
    directionControlPostTriggerMfeR: Number.isFinite(Number(position.directionControlPostTriggerMfeR))
      ? parseFloat(Number(position.directionControlPostTriggerMfeR).toFixed(4))
      : null,
    directionControlPostTriggerMaeR: Number.isFinite(Number(position.directionControlPostTriggerMaeR))
      ? parseFloat(Number(position.directionControlPostTriggerMaeR).toFixed(4))
      : null,
  };
}
function yieldToEventLoop() {
  return new Promise((resolve) => {
    if (typeof setImmediate === 'function') {
      setImmediate(resolve);
    } else {
      setTimeout(resolve, 0);
    }
  });
}

async function runSymbolCustomBacktestSimulation({
  symbolCustom,
  logic,
  logicName,
  candles,
  parameters,
  costModel,
  initialBalance,
  options,
  onProgress,
} = {}) {
  throwIfSymbolCustomBacktestCancelled(options, 'simulation_start');
  const normalizedCandles = normalizeCandles(candles || {});
  const endMs = options?.tradeEndTime ? Date.parse(options.tradeEndTime) : null;
  if (Number.isFinite(endMs)) {
    normalizedCandles.entry = normalizedCandles.entry.filter((bar) => toEpoch(getBarTime(bar)) < endMs);
  }
  const entryCandles = normalizedCandles.entry;
  // Selecting a SymbolCustom for historical research is an explicit request to
  // evaluate it. Runtime enabled flags still gate Paper/Live and are never persisted here.
  const effectiveParameters = {
    ...(parameters || {}),
    enabled: true,
  };
  const startingBalance = toNumber(initialBalance, DEFAULT_INITIAL_BALANCE);
  const costModelUsed = normalizeCostModel(costModel || {});
  const scenarioConfig = historicalExecutionKernel.buildScenarioCostModel(
    costModelUsed,
    options?.costScenario || 'baseline'
  );
  const entryDelayBars = Math.max(
    0,
    Number(options?.entryDelayBars ?? scenarioConfig.entryDelayBars) || 0
  );
  const tradeStartMs = options?.tradeStartTime ? Date.parse(options.tradeStartTime) : null;
  const tradeEndMs = options?.tradeEndTime ? Date.parse(options.tradeEndTime) : null;
  const signalReceiptStartMs = options?.signalReceiptStartTime
    ? Date.parse(options.signalReceiptStartTime)
    : null;
  const signalReceiptEndMs = options?.signalReceiptEndTime
    ? Date.parse(options.signalReceiptEndTime)
    : null;
  const managementInstrument = resolveBacktestInstrument(symbolCustom?.symbol, options || {}) || { spread: 0, pipSize: 0 };
  require('../utils/brokerValuationContract').assertNativeSimulationSupported(managementInstrument, { costModel });
  const riskPerTradePct = resolveRiskPerTradePct(symbolCustom, options || {});
  const warnings = getZeroCostWarnings(costModelUsed, entryCandles, managementInstrument);
  warnings.push({ reasonCode: 'VALUATION_HISTORY_UNATTESTED',
    message: 'Valuation is a frozen diagnostic assumption, not historical broker specification attestation.' });
  const executionMode = resolveBacktestExecutionMode(symbolCustom, options || {});
  const sourceCandleTimeZone = options?.sourceCandleTimeZone
    || symbolCustom?.riskConfig?.sourceCandleTimeZone
    || null;
  const strategyDailyStopConfig = resolveLiveParityDailyStopConfig(options || {});
  const dailyStopTracker = executionMode === EXECUTION_MODE_LIVE_PARITY
    ? createDailyStopTracker(strategyDailyStopConfig)
    : null;
  const directionControlConfig = resolveDirectionControlConfig({
    symbolCustom,
    source: 'symbolCustom',
  });

  let balance = startingBalance;
  let openPosition = null;
  let pendingEntry = null;
  let pendingClose = null;
  let rawSignals = 0;
  let openedSignals = 0;
  const rejectedSignalDetails = [];
  const signalReceipts = [];
  const noSignalReasonCounts = new Map();
  const noSignalReasonSamples = new Map();
  const trades = [];
  const equityCurve = [];
  const entryHistory = [];
  const { setupHistoryCursor, higherHistoryCursor } = createRoleHistoryCursors(normalizedCandles, symbolCustom, effectiveParameters);
  const staticContext = buildStaticContext({ symbolCustom, logicName, parameters: effectiveParameters });
  const tradeIndexes = {
    byExitDate: new Map(),
    byEntryDate: new Map(),
  };
  const totalCandles = entryCandles.length;
  let lastProgressPercent = -1;
  let lastProgressAt = 0;
  const reportProgress = async (currentIndex, force = false) => {
    throwIfSymbolCustomBacktestCancelled(options, 'simulation');
    if (typeof onProgress !== 'function') return;
    const current = Math.max(0, Math.min(totalCandles, currentIndex + 1));
    const ratio = totalCandles > 0 ? current / totalCandles : 0;
    const percent = Math.min(92, 20 + Math.floor(ratio * 72));
    const now = Date.now();
    const shouldReport = force
      || percent !== lastProgressPercent
      || now - lastProgressAt >= 1000
      || current === totalCandles;

    if (shouldReport) {
      onProgress({
        stage: 'Simulating trades',
        message: `Simulating ${current}/${totalCandles} entry candles`,
        percent,
        current,
        total: totalCandles,
      });
      lastProgressPercent = percent;
      lastProgressAt = now;
    }

    if (force || current % 250 === 0) {
      await yieldToEventLoop();
      throwIfSymbolCustomBacktestCancelled(options, 'simulation');
    }
  };

  await reportProgress(-1, true);

  for (let currentIndex = 0; currentIndex < entryCandles.length; currentIndex += 1) {
    throwIfSymbolCustomBacktestCancelled(options, 'simulation');
    const currentBar = entryCandles[currentIndex];
    entryHistory.push(currentBar);
    const setupHistory = advanceTimeHistoryCursor(setupHistoryCursor, currentBar);
    const higherHistory = advanceTimeHistoryCursor(higherHistoryCursor, currentBar);

    if (pendingClose && openPosition && currentIndex >= pendingClose.executeIndex) {
      const marketExitFill = historicalExecutionKernel.getMarketExitFill({
        position: openPosition,
        candle: currentBar,
        priceField: 'open',
        costModel: scenarioConfig.costModel,
        instrument: managementInstrument,
        spreadMultiplier: scenarioConfig.spreadMultiplier,
        slippageMultiplier: scenarioConfig.slippageMultiplier,
      });
      const trade = closeTrade(
        openPosition,
        currentBar,
        currentIndex,
        marketExitFill?.price ?? toNumber(currentBar.open, openPosition.entryPrice),
        historicalExecutionKernel.EXIT_REASONS.MANUAL_CLOSE,
        scenarioConfig.costModel
      );
      trade.exitExecution = marketExitFill ? cloneValue(marketExitFill) : null;
      trade.exitReasonDetail = pendingClose.reason;
      trades.push(trade);
      indexClosedTrade(trade, tradeIndexes);
      recordDailyStopOutcome(dailyStopTracker, trade, sourceCandleTimeZone);
      balance += trade.settlementPnl ?? trade.pnl;
      openPosition = null;
      pendingClose = null;
    }

    if (pendingEntry && !openPosition && currentIndex >= pendingEntry.executeIndex) {
      const nextPosition = openTrade({
        instrument: managementInstrument,
        symbolCustom,
        logicName,
        result: pendingEntry.result,
        currentBar,
        currentIndex,
        signalBar: pendingEntry.signalBar,
        signalIndex: pendingEntry.signalIndex,
        balance,
        riskPerTradePct,
        costModel: scenarioConfig.costModel,
        executionGate: pendingEntry.executionGate,
        scenarioConfig,
      });
      if (nextPosition) {
        openPosition = nextPosition;
        openedSignals += 1;
      } else {
        rejectedSignalDetails.push(buildRejectedSignalDetail({
          symbolCustom,
          logicName,
          result: pendingEntry.result,
          currentBar: pendingEntry.signalBar,
          currentIndex: pendingEntry.signalIndex,
          reasonCode: SYMBOL_CUSTOM_BACKTEST_PROTECTIVE_LEVELS_REQUIRED,
          reasonText: 'BUY/SELL signal rejected because SL/TP protective levels were missing or invalid at next-bar execution',
          executionScore: pendingEntry.executionGate.executionScore,
          executionPolicy: pendingEntry.executionGate.executionPolicy,
        }));
      }
      pendingEntry = null;
    }

    if (openPosition) {
      const timeExit = symbolCustomBacktestManagementService.evaluateSymbolCustomBacktestTimeExitAtBarOpen({
        position: openPosition,
        currentBar,
      });
      if (timeExit.close) {
        symbolCustomBacktestManagementService.applyManagementEvaluation(openPosition, timeExit);
        const marketExitFill = historicalExecutionKernel.getMarketExitFill({
          position: openPosition,
          candle: currentBar,
          priceField: 'open',
          costModel: scenarioConfig.costModel,
          instrument: managementInstrument,
          spreadMultiplier: scenarioConfig.spreadMultiplier,
          slippageMultiplier: scenarioConfig.slippageMultiplier,
        });
        const trade = closeTrade(
          openPosition,
          currentBar,
          currentIndex,
          marketExitFill?.price ?? timeExit.close.exitPrice,
          timeExit.close.exitReason,
          scenarioConfig.costModel
        );
        trade.exitExecution = marketExitFill ? cloneValue(marketExitFill) : null;
        trades.push(trade);
        indexClosedTrade(trade, tradeIndexes);
        recordDailyStopOutcome(dailyStopTracker, trade, sourceCandleTimeZone);
        balance += trade.settlementPnl ?? trade.pnl;
        openPosition = null;
        pendingClose = null;
        if (executionMode !== EXECUTION_MODE_LIVE_PARITY) {
          equityCurve.push(buildEquityCurvePoint(currentBar, balance, openPosition));
          await reportProgress(currentIndex);
          continue;
        }
      }
    }

    if (openPosition) {
      const barrierExit = detectStopTakeProfitExit(openPosition, currentBar, {
        instrument: managementInstrument,
        costModel: scenarioConfig.costModel,
        spreadMultiplier: scenarioConfig.spreadMultiplier,
        slippageMultiplier: scenarioConfig.slippageMultiplier,
      });
      if (barrierExit) {
        updateSymbolCustomDirectionControlPostTrigger(openPosition, currentBar);
        const trade = closeTrade(openPosition, currentBar, currentIndex, barrierExit.exitPrice, barrierExit.exitReason, scenarioConfig.costModel);
        trade.barrierAmbiguous = barrierExit.ambiguous === true;
        trade.gapExit = barrierExit.gap === true;
        trade.exitExecution = {
          rawPrice: barrierExit.rawPrice,
          quotePrice: barrierExit.quotePrice,
          slippagePrice: barrierExit.slippagePrice,
          slippageContractVersion: barrierExit.slippageContractVersion,
          spreadPrice: barrierExit.spreadPrice ?? null,
          spreadSource: barrierExit.spreadSource || null,
          historicalPriceBasis: barrierExit.historicalPriceBasis || null,
          quoteSide: barrierExit.quoteSide || null,
          barrier: barrierExit.barrier || null,
          gap: barrierExit.gap === true,
        };
        trades.push(trade);
        indexClosedTrade(trade, tradeIndexes);
        recordDailyStopOutcome(dailyStopTracker, trade, sourceCandleTimeZone);
        balance += trade.settlementPnl ?? trade.pnl;
        openPosition = null;
        if (executionMode !== EXECUTION_MODE_LIVE_PARITY) {
          equityCurve.push(buildEquityCurvePoint(currentBar, balance, openPosition));
          await reportProgress(currentIndex);
          continue;
        }
      }
    }

    const context = buildContext({
      symbolCustom,
      logicName,
      parameters: effectiveParameters,
      candles: normalizedCandles,
      currentBar,
      currentIndex,
      openPosition,
      balance,
      closedTrades: trades,
      candleHistories: {
        setup: setupHistory,
        entry: entryHistory,
        higher: higherHistory,
      },
      staticContext,
      tradeIndexes,
      costModel: scenarioConfig.costModel,
      marketPricing: {
        instrument: managementInstrument,
        spreadMultiplier: scenarioConfig.spreadMultiplier,
        slippageMultiplier: scenarioConfig.slippageMultiplier,
      },
    });

    const result = await logic.analyze(context) || {};
    throwIfSymbolCustomBacktestCancelled(options, 'strategy_analysis');
    const signal = result.signal || 'NONE';
    const signalBarEpoch = Date.parse(getBarTime(currentBar));
    const inTradeWindow = (
      (!Number.isFinite(tradeStartMs) || signalBarEpoch >= tradeStartMs)
      && (!Number.isFinite(tradeEndMs) || signalBarEpoch < tradeEndMs)
    );
    const inSignalReceiptWindow = (
      (!Number.isFinite(signalReceiptStartMs) || signalBarEpoch >= signalReceiptStartMs)
      && (!Number.isFinite(signalReceiptEndMs) || signalBarEpoch < signalReceiptEndMs)
    );

    if (openPosition && (signal === 'BUY' || signal === 'SELL') && inTradeWindow) {
      rawSignals += 1;
      if (options?.collectSignalReceipts === true && inSignalReceiptWindow) {
        signalReceipts.push(buildParitySignalReceipt({
          symbolCustom,
          logicName,
          result,
          currentBar,
          parameters: effectiveParameters,
          executionGate: {
            allowed: false,
            reasonCode: SYMBOL_CUSTOM_LIVE_OPEN_POSITION_EXISTS,
            detail: buildRejectedSignalDetail({
              symbolCustom,
              logicName,
              result,
              currentBar,
              currentIndex,
              reasonCode: SYMBOL_CUSTOM_LIVE_OPEN_POSITION_EXISTS,
              reasonText: 'BUY/SELL signal rejected because the strategy already has an open position',
            }),
          },
          scope: options.signalReceiptScope || 'live',
        }));
      }
    }

    if (!openPosition && !pendingEntry && signal === 'NONE') {
      recordNoSignalReason(noSignalReasonCounts, noSignalReasonSamples, result);
    }

    if (openPosition) {
      evaluateSymbolCustomDirectionControlAudit({
        position: openPosition,
        config: directionControlConfig,
        candles: entryCandles,
        currentBar,
        currentIndex,
        symbolCustom,
        logicName,
        result,
      });
    }

    if (openPosition && signal === 'CLOSE') {
      const exitPrice = toNumber(currentBar.close, openPosition.entryPrice);
      const exitReason = result.exitReason
        || result.metadata?.exitRule
        || result.reasonCode
        || 'CUSTOM_CLOSE';
      pendingClose = {
        executeIndex: currentIndex + 1,
        reason: exitReason,
      };
    } else if (openPosition) {
      const management = symbolCustomBacktestManagementService.evaluateSymbolCustomBacktestManagement({
        position: openPosition,
        currentBar,
        currentIndex,
        instrument: managementInstrument,
        recentCandles: entryHistory.slice(-12),
      });
      symbolCustomBacktestManagementService.applyManagementEvaluation(openPosition, management);
      balance += management.balanceDelta;
      if (management.close) {
        pendingClose = {
          executeIndex: currentIndex + 1,
          reason: management.close.exitReason,
        };
      }
    } else if (
      !openPosition
      && !pendingEntry
      && (signal === 'BUY' || signal === 'SELL')
      && inTradeWindow
    ) {
      rawSignals += 1;
      const executionGate = evaluateBacktestExecutionGate({
        symbolCustom,
        logicName,
        result,
        currentBar,
        currentIndex,
        parameters: effectiveParameters,
        options: options || {},
        closedTrades: trades,
        executionMode,
        dailyStopTracker,
        sourceCandleTimeZone,
      });

      if (options?.collectSignalReceipts === true && inSignalReceiptWindow) {
        signalReceipts.push(buildParitySignalReceipt({
          symbolCustom,
          logicName,
          result,
          currentBar,
          parameters: effectiveParameters,
          executionGate,
          scope: options.signalReceiptScope || 'live',
        }));
      }

      if (!executionGate.allowed) {
        rejectedSignalDetails.push(executionGate.detail);
        equityCurve.push(buildEquityCurvePoint(currentBar, balance, openPosition, scenarioConfig.costModel, {
          instrument: managementInstrument,
          spreadMultiplier: scenarioConfig.spreadMultiplier,
          slippageMultiplier: scenarioConfig.slippageMultiplier,
        }));
        await reportProgress(currentIndex);
        continue;
      }

      pendingEntry = {
        result: cloneValue(result),
        executionGate: cloneValue(executionGate),
        signalBar: cloneValue(currentBar),
        signalIndex: currentIndex,
        executeIndex: currentIndex + 1 + entryDelayBars,
      };
    }

    equityCurve.push(buildEquityCurvePoint(currentBar, balance, openPosition, scenarioConfig.costModel, {
      instrument: managementInstrument,
      spreadMultiplier: scenarioConfig.spreadMultiplier,
      slippageMultiplier: scenarioConfig.slippageMultiplier,
    }));
    await reportProgress(currentIndex);
  }

  const finalBar = entryCandles[entryCandles.length - 1] || null;
  if (openPosition && finalBar) {
    const finalIndex = entryCandles.length - 1;
    updateSymbolCustomDirectionControlPostTrigger(openPosition, finalBar);
    const marketExitFill = historicalExecutionKernel.getMarketExitFill({
      position: openPosition,
      candle: finalBar,
      priceField: 'close',
      costModel: scenarioConfig.costModel,
      instrument: managementInstrument,
      spreadMultiplier: scenarioConfig.spreadMultiplier,
      slippageMultiplier: scenarioConfig.slippageMultiplier,
    });
    const trade = closeTrade(
      openPosition,
      finalBar,
      finalIndex,
      marketExitFill?.price ?? toNumber(finalBar.close, openPosition.entryPrice),
      historicalExecutionKernel.EXIT_REASONS.END_OF_DATA,
      scenarioConfig.costModel
    );
    trade.exitExecution = marketExitFill ? cloneValue(marketExitFill) : null;
    trades.push(trade);
    indexClosedTrade(trade, tradeIndexes);
    recordDailyStopOutcome(dailyStopTracker, trade, sourceCandleTimeZone);
    balance += trade.settlementPnl ?? trade.pnl;
    openPosition = null;
    equityCurve.push(buildEquityCurvePoint(finalBar, balance, openPosition));
  }

  await reportProgress(totalCandles - 1, true);
  throwIfSymbolCustomBacktestCancelled(options, 'simulation_complete');

  return {
    status: 'completed',
    initialBalance: startingBalance,
    finalBalance: balance,
    parametersUsed: effectiveParameters,
    costModelUsed: {
      slippageContractVersion: historicalExecutionKernel.SLIPPAGE_CONTRACT_VERSION,
      ...scenarioConfig.costModel,
      scenario: scenarioConfig.scenario,
      spreadMultiplier: scenarioConfig.spreadMultiplier,
      slippageMultiplier: scenarioConfig.slippageMultiplier,
      commissionMultiplier: scenarioConfig.commissionMultiplier,
      entryDelayBars,
    },
    executionMode,
    executionContract: {
      closedRoleTiming: 'role_close_lte_signal_close_v1',
      valuationContract: valuationEvidence(managementInstrument),
      slippageContractVersion: historicalExecutionKernel.SLIPPAGE_CONTRACT_VERSION,
      mode: executionMode,
      sourceCandleTimeZone,
      historicalPriceBasis: historicalExecutionKernel.resolveHistoricalPriceBasis(managementInstrument),
      timeExitTiming: 'exact_threshold_bar_open',
      barrierTiming: 'entry_fill_then_full_bar_ohlc',
      instrument: managementInstrument ? {
        symbol: managementInstrument.symbol || symbolCustom?.symbol || null,
        point: toNumber(managementInstrument.point ?? managementInstrument.tickSize, null),
        tickSize: toNumber(managementInstrument.tickSize, null),
        pipSize: toNumber(managementInstrument.pipSize, null),
        pipValue: toNumber(managementInstrument.pipValue, null),
        contractSize: toNumber(managementInstrument.contractSize, null),
        minLot: toNumber(managementInstrument.minLot, null),
        lotStep: toNumber(managementInstrument.lotStep, null),
      } : null,
      cooldownBarsAfterAnyExit: Number(effectiveParameters.cooldownBarsAfterAnyExit) || 0,
      cooldownBarsAfterLoss: Number(resolveBacktestExecutionPolicy({ symbolCustom, options }).cooldownBarsAfterLoss) || 0,
      strategyDailyStop: executionMode === EXECUTION_MODE_LIVE_PARITY
        ? cloneValue(strategyDailyStopConfig)
        : null,
      dailyStopSummary: summarizeDailyStopTracker(dailyStopTracker),
    },
    summary: buildSummary(trades, equityCurve, startingBalance, {
      rawSignals,
      openedSignals,
      rejectedSignals: rejectedSignalDetails.length,
      rejectedSignalDetails,
      noSignalReasonCounts: Object.fromEntries(noSignalReasonCounts),
      noSignalReasonSamples: Object.fromEntries(noSignalReasonSamples),
      warnings,
    }),
    trades,
    signalReceipts,
    equityCurve,
    message: 'SymbolCustom backtest completed',
  };
}

module.exports = {
  resolveBacktestInstrument,
  resolveLiveParityDailyStopConfig,
  DEFAULT_INITIAL_BALANCE,
  DEFAULT_RISK_PER_TRADE_PCT,
  EXECUTION_SCORE_TOO_LOW,
  SYMBOL_CUSTOM_BACKTEST_PROTECTIVE_LEVELS_REQUIRED,
  SYMBOL_CUSTOM_LIVE_OPEN_POSITION_EXISTS,
  ZERO_COST_BACKTEST_WARNING,
  EXECUTION_MODE_STRATEGY_ONLY,
  EXECUTION_MODE_LIVE_PARITY,
  HISTORICAL_SPREAD_ONLY_COST_WARNING,
  SYMBOL_CUSTOM_BACKTEST_RUNNER_MODE: 'symbolCustom',
  runSymbolCustomBacktestSimulation,
  advanceTimeHistoryCursor,
  buildContext,
  buildParitySignalReceipt,
  buildRejectedSignalDetail,
  buildStaticContext,
  normalizeCandles,
  normalizeCostModel,
  calculatePnl,
  calculateUnrealizedPnl,
  closeTrade,
  createTimeHistoryCursor,
  createRoleHistoryCursors,
  detectStopTakeProfitExit,
  evaluateBacktestExecutionGate,
  evaluateSymbolCustomDirectionControlAudit,
  getBarTime,
  getZeroCostWarnings,
  indexClosedTrade,
  openTrade,
  resolveRiskPerTradePct,
  resolveBacktestExecutionMode,
  toNumber,
  buildSummary,
  updateSymbolCustomDirectionControlPostTrigger,
};
