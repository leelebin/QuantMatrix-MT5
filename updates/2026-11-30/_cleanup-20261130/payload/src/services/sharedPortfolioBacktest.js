/**
 * Shared Portfolio Backtest
 *
 * Runs every (symbol, strategy) combination against ONE shared account:
 *   - one initial balance
 *   - one equity / drawdown curve
 *   - one open-position pool (with portfolio-level max concurrency)
 *   - one trade log
 *
 * Unlike the per-sleeve independent aggregator, all signals across every
 * combination are processed in chronological order. Position sizing is
 * computed from the CURRENT shared balance at the moment a signal fires,
 * so winners fuel size for later trades and losers shrink future risk.
 *
 * This is a real simulation, not a post-hoc aggregation of independent
 * runs. It reuses low-level helpers on BacktestEngine (indicator builds,
 * trailing stop, SL/TP checks, trade close math) to guarantee the same
 * per-trade P/L computation as the single-sleeve engine.
 */

const { valuationEvidence } = require('../utils/brokerValuationContract');
const { getSymbolCustomLogic } = require('../symbolCustom/registry');
const symbolCustomRunner = require('./symbolCustomBacktestRunnerService');
const symbolCustomBacktestManagement = require('./symbolCustomBacktestManagementService');
const { resolveDirectionControlConfig } = require('./directionControlConfig');
const { buildDirectionControlSummary } = require('./directionControlSummary');
const backtestCostModel = require('../utils/backtestCostModel');
const historicalExecutionKernel = require('./historicalExecutionKernel');
const { getTimeframeMs } = require('./backtestDataQualityService');
const { createDailyStopTracker, recordDailyStopOutcome, summarizeDailyStopTracker,
  EXECUTION_MODE_LIVE_PARITY } = require('./symbolCustomExecutionEligibilityService');

const DEFAULT_BACKTEST_INITIAL_BALANCE = 500;
const DEFAULT_MAX_CONCURRENT_POSITIONS = 10;
const MAX_EQUITY_POINTS = 2000;
const BREAKEVEN_EXIT_REASONS = new Set(['BREAKEVEN_SL_HIT', 'BREAKEVEN']);
const PROTECTIVE_EXIT_REASONS = new Set([
  'BREAKEVEN_SL_HIT',
  'TRAILING_SL_HIT',
  'PROTECTIVE_SL_HIT',
  'BREAKEVEN',
  'TRAILING_STOP',
]);

function toTimeMs(value) {
  return value instanceof Date ? value.getTime() : new Date(value).getTime();
}

function downsample(curve, cap = MAX_EQUITY_POINTS) {
  if (!Array.isArray(curve) || curve.length <= cap) return curve || [];
  const step = curve.length / cap;
  const result = [];
  for (let i = 0; i < cap; i++) {
    result.push(curve[Math.floor(i * step)]);
  }
  // always include the last point so the final equity is accurate
  if (result[result.length - 1] !== curve[curve.length - 1]) {
    result.push(curve[curve.length - 1]);
  }
  return result;
}

function round2(value) {
  return parseFloat(Number(value).toFixed(2));
}

function round4(value) {
  return parseFloat(Number(value).toFixed(4));
}

function cloneValue(value) {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value));
}

// Same classification the classic backtest engine used: protective-stop exits
// (breakeven/trailing) within a small epsilon count as neutral.
const BREAKEVEN_NEUTRAL_R_EPSILON = 0.05;
const BREAKEVEN_NEUTRAL_PIPS_EPSILON = 1;
const PROTECTIVE_STOP_REASONS = new Set([
  'BREAKEVEN_SL_HIT',
  'TRAILING_SL_HIT',
  'PROTECTIVE_SL_HIT',
  'BREAKEVEN',
  'TRAILING_STOP',
]);

function isProtectiveStopTrade(trade) {
  if (!trade) return false;
  if (PROTECTIVE_STOP_REASONS.has(trade.exitReason)) return true;
  if (trade.exitReason === 'TP_HIT') return false;
  return Boolean(trade.breakevenActivated || trade.trailingActivated);
}

function classifyTradeOutcome(trade, basis = 'net') {
  if (!trade) return 'neutral';
  if (isProtectiveStopTrade(trade)) {
    const realizedR = Number(trade.realizedRMultiple);
    if (Number.isFinite(realizedR)) {
      if (Math.abs(realizedR) <= BREAKEVEN_NEUTRAL_R_EPSILON) return 'neutral';
      return realizedR > 0 ? 'win' : 'loss';
    }
    const profitPips = Number(trade.profitPips);
    if (Number.isFinite(profitPips)) {
      if (Math.abs(profitPips) <= BREAKEVEN_NEUTRAL_PIPS_EPSILON) return 'neutral';
      return profitPips > 0 ? 'win' : 'loss';
    }
  }
  const value = basis === 'net'
    ? Number(trade && trade.profitLoss)
    : Number(trade && trade.profitPips);
  if (value > 0) return 'win';
  if (value < 0) return 'loss';
  return 'neutral';
}

function isBreakevenExit(trade) {
  return Boolean(trade && BREAKEVEN_EXIT_REASONS.has(trade.exitReason));
}

function isProtectiveExitOrTriggered(trade) {
  return Boolean(trade && (
    trade.breakevenActivated
    || trade.trailingActivated
    || PROTECTIVE_EXIT_REASONS.has(trade.exitReason)
  ));
}

function isSymbolCustomCombo(combo = {}) {
  return combo.source === 'symbolCustom' || combo.type === 'symbolCustom';
}

function getComboKey(combo = {}) {
  return isSymbolCustomCombo(combo)
    ? `${combo.symbol}:${combo.symbolCustomId || combo.symbolCustomName || combo.strategy}`
    : `${combo.symbol}:${combo.strategy}`;
}

function getSymbolCustomLogicName(symbolCustom = {}, combo = {}) {
  return String(
    combo.logicName
      || symbolCustom.logicName
      || symbolCustom.registryLogicName
      || symbolCustom.symbolCustomName
      || combo.strategy
      || ''
  ).trim();
}

function getTradeProfitLoss(trade = {}) {
  if (trade.profitLoss != null) return Number(trade.profitLoss) || 0;
  if (trade.pnl != null) return Number(trade.pnl) || 0;
  return 0;
}

function normalizeSymbolCustomClosedTrade(trade = {}, combo = {}, comboIdx = null) {
  const profitLoss = getTradeProfitLoss(trade);
  const normalized = {
    ...trade,
    type: trade.type || trade.side,
    direction: trade.direction || trade.side,
    strategy: combo.strategy || trade.symbolCustomName || combo.symbolCustomName || 'SymbolCustom',
    symbol: combo.symbol || trade.symbol,
    symbolCustomId: combo.symbolCustomId || trade.symbolCustomId || null,
    symbolCustomName: combo.symbolCustomName || trade.symbolCustomName || combo.strategy || null,
    logicName: combo.logicName || trade.logicName || null,
    profitLoss,
    grossProfitLoss: trade.grossProfitLoss != null ? trade.grossProfitLoss : profitLoss,
    comboIndex: comboIdx,
  };

  if (normalized.exitReason && !normalized.reason) {
    normalized.reason = normalized.exitReason;
  }

  return normalized;
}

function markToMarketSymbolCustomPosition(position, latest, costModel = {}, options = {}) {
  if (!position || !latest) return 0;
  const close = symbolCustomRunner.toNumber(latest.close, null);
  if (!Number.isFinite(close)) return 0;
  return symbolCustomRunner.calculateUnrealizedPnl(position, latest, costModel, options);
}

function buildSymbolCustomComboState({
  combo,
  candles,
  requestCostModel = null,
  costScenario = 'baseline',
}) {
  const symbolCustom = combo.symbolCustom;
  if (!symbolCustom) {
    throw new Error(`SymbolCustom record not loaded: ${combo.symbolCustomId || combo.strategy || combo.symbol}`);
  }

  const logicName = getSymbolCustomLogicName(symbolCustom, combo);
  const logic = combo.logic || getSymbolCustomLogic(logicName);
  if (!logic) {
    throw new Error(`SymbolCustom logic is not registered: ${logicName || '(empty)'}`);
  }

  const normalizedCandles = symbolCustomRunner.normalizeCandles(candles || {});
  const entryCandles = normalizedCandles.entry;
  const parameters = {
    ...(symbolCustom.parameters || {}),
    ...(combo.parameters || {}),
    // Explicit historical research, matching the single runner; never persisted to runtime.
    enabled: true,
  };
  const costModel = historicalExecutionKernel.buildScenarioCostModel(
    symbolCustomRunner.normalizeCostModel(requestCostModel || combo.costModel || {}), costScenario
  ).costModel;
  require('../utils/brokerValuationContract').assertNativeSimulationSupported(
    symbolCustomRunner.resolveBacktestInstrument(combo.symbol, combo.options || {}),
    { costModel: requestCostModel || combo.costModel || {} }
  );
  const executionMode = symbolCustomRunner.resolveBacktestExecutionMode(symbolCustom, combo.options || {});
  const strategyDailyStopConfig = symbolCustomRunner.resolveLiveParityDailyStopConfig(combo.options || {});

  return {
    kind: 'symbolCustom',
    combo: {
      ...combo,
      source: 'symbolCustom',
      strategy: combo.strategy || symbolCustom.symbolCustomName,
      symbolCustomName: combo.symbolCustomName || symbolCustom.symbolCustomName,
      logicName,
    },
    symbolCustom,
    logic,
    logicName,
    parameters,
    costModel,
    executionMode,
    sourceCandleTimeZone: combo.options?.sourceCandleTimeZone || symbolCustom.riskConfig?.sourceCandleTimeZone || null,
    strategyDailyStopConfig,
    dailyStopTracker: executionMode === EXECUTION_MODE_LIVE_PARITY ? createDailyStopTracker(strategyDailyStopConfig) : null,
    instrument: symbolCustomRunner.resolveBacktestInstrument(combo.symbol, combo.options || {}),
    riskPerTradePct: symbolCustomRunner.resolveRiskPerTradePct(symbolCustom, combo.options || {}),
    directionControlConfig: resolveDirectionControlConfig({
      symbolCustom,
      source: 'symbolCustom',
    }),
    normalizedCandles,
    candles: entryCandles,
    candleTimes: entryCandles.map((candle) => toTimeMs(symbolCustomRunner.getBarTime(candle))),
    ...symbolCustomRunner.createRoleHistoryCursors(normalizedCandles, symbolCustom, parameters),
    entryHistory: [],
    staticContext: symbolCustomRunner.buildStaticContext({ symbolCustom, logicName, parameters }),
    tradeIndexes: {
      byExitDate: new Map(),
      byEntryDate: new Map(),
    },
    closedTrades: [],
    rawSignals: 0,
    openedSignals: 0,
    rejectedSignalDetails: [],
    openPosition: null,
    pendingEntry: null,
    pendingClose: null,
    disabled: false,
    startBarIndex: 0,
  };
}

function markToMarketEquity(state) {
  let eq = state.balance;
  state.openPositionComboIdx.forEach((idx) => {
    const s = state.combos[idx];
    const pos = s.openPosition;
    const latest = state.latestCandleBySymbol[s.combo.symbol];
    if (!pos || !latest) return;
    if (s.kind === 'symbolCustom') {
      eq += markToMarketSymbolCustomPosition(pos, latest, s.costModel, {
        instrument: s.instrument,
        spreadMultiplier: state.scenarioConfig.spreadMultiplier,
        slippageMultiplier: state.scenarioConfig.slippageMultiplier,
      });
    }
  });
  return eq;
}

function isEquityBust(state, ruinThreshold) {
  return markToMarketEquity(state) <= ruinThreshold;
}

function recordEquityPoint(state, time, equity) {
  state.equityCurve.push({ time, equity: round2(equity), balance: round2(state.balance) });
  if (equity > state.peakEquity) state.peakEquity = equity;
  const dd = state.peakEquity > 0 ? (state.peakEquity - equity) / state.peakEquity : 0;
  if (dd > state.maxDrawdown) state.maxDrawdown = dd;
}

function closePositionForCombo(state, comboIdx, exitPrice, reason, exitTime, exitBar = null) {
  const s = state.combos[comboIdx];
  if (!s.openPosition) return null;
  if (s.kind === 'symbolCustom') {
    const currentIndex = Number.isFinite(Number(s.openPosition.currentIndex))
      ? Number(s.openPosition.currentIndex)
      : Math.max(0, s.candles.length - 1);
    const currentBar = {
      ...(exitBar || state.latestCandleBySymbol[s.combo.symbol] || s.candles[currentIndex] || {}),
      time: exitTime,
      close: exitPrice,
    };
    symbolCustomRunner.updateSymbolCustomDirectionControlPostTrigger(s.openPosition, currentBar);
    const rawTrade = symbolCustomRunner.closeTrade(
      s.openPosition,
      currentBar,
      currentIndex,
      exitPrice,
      reason,
      s.costModel
    );
    const trade = normalizeSymbolCustomClosedTrade(rawTrade, s.combo, comboIdx);
    state.balance += rawTrade.settlementPnl ?? rawTrade.pnl;
    state.trades.push(trade);
    s.closedTrades.push(rawTrade);
    symbolCustomRunner.indexClosedTrade(rawTrade, s.tradeIndexes);
    recordDailyStopOutcome(s.dailyStopTracker, rawTrade, s.sourceCandleTimeZone);
    state.openPositionComboIdx.delete(comboIdx);
    s.openPosition = null;
    if (state.balance > state.peakBalance) state.peakBalance = state.balance;
    return trade;
  }
  return null;
}

function triggerBustAndHalt(state, ruinThreshold, currentCandleTime, eventIndex, totalEvents) {
  const equityAtBust = round2(markToMarketEquity(state));
  let forcedCloseCount = 0;

  Array.from(state.openPositionComboIdx).forEach((comboIdx) => {
    const s = state.combos[comboIdx];
    const latest = state.latestCandleBySymbol[s.combo.symbol];
    if (!s.openPosition || !latest) return;

    const marketExitFill = historicalExecutionKernel.getMarketExitFill({
          position: s.openPosition,
          candle: latest,
          priceField: 'close',
          costModel: s.costModel,
          instrument: s.instrument,
          spreadMultiplier: state.scenarioConfig.spreadMultiplier,
          slippageMultiplier: state.scenarioConfig.slippageMultiplier,
        });
    const exitPrice = marketExitFill?.price ?? latest.close;
    const trade = closePositionForCombo(state, comboIdx, exitPrice, 'BUST', currentCandleTime);
    if (trade && marketExitFill) trade.exitExecution = marketExitFill;
    if (trade) forcedCloseCount += 1;
  });

  state.bust = {
    triggered: true,
    time: currentCandleTime,
    balance: round2(state.balance),
    equityAtBust,
    forcedCloseCount,
    remainingEventsSkipped: Math.max(0, totalEvents - (eventIndex + 1)),
    reason: 'RUIN_EQUITY',
  };

  recordEquityPoint(state, currentCandleTime, state.balance);
}

async function processSymbolCustomEvent(state, comboIdx, barIdx, phase = 'close', eventTime = null) {
  const s = state.combos[comboIdx];
  if (s.disabled) return;
  const currentBar = s.candles[barIdx];
  if (!currentBar) return;

  const currentTime = symbolCustomRunner.getBarTime(currentBar);
  eventTime = eventTime || currentTime;
  if (s.openPosition) s.openPosition.currentIndex = barIdx;
  state.latestCandleBySymbol[s.combo.symbol] = phase === 'open'
    ? { ...currentBar, high: currentBar.open, low: currentBar.open, close: currentBar.open }
    : currentBar;
  s.lastExecutionBar = state.latestCandleBySymbol[s.combo.symbol];

  if (phase === 'open') {
    if (s.pendingClose && s.openPosition && barIdx >= s.pendingClose.executeIndex) {
      const marketExitFill = historicalExecutionKernel.getMarketExitFill({
        position: s.openPosition,
        candle: currentBar,
        priceField: 'open',
        costModel: s.costModel,
        instrument: s.instrument,
        spreadMultiplier: state.scenarioConfig.spreadMultiplier,
        slippageMultiplier: state.scenarioConfig.slippageMultiplier,
      });
      const trade = closePositionForCombo(
        state,
        comboIdx,
        marketExitFill?.price ?? symbolCustomRunner.toNumber(currentBar.open, s.openPosition.entryPrice),
        historicalExecutionKernel.EXIT_REASONS.MANUAL_CLOSE,
        currentTime
      );
      if (trade) {
        trade.exitReasonDetail = s.pendingClose.reason;
        trade.exitExecution = marketExitFill;
      }
      s.pendingClose = null;
    }

    if (s.pendingEntry && !s.openPosition && barIdx >= s.pendingEntry.executeIndex) {
      if (state.openPositionComboIdx.size >= state.maxConcurrentPositions) {
        state.rejectedSignals.noCapacity += 1;
      } else {
        const nextPosition = symbolCustomRunner.openTrade({
          instrument: s.instrument,
          symbolCustom: s.symbolCustom,
          logicName: s.logicName,
          result: s.pendingEntry.result,
          currentBar,
          currentIndex: barIdx,
          signalBar: s.pendingEntry.signalBar,
          signalIndex: s.pendingEntry.signalIndex,
          balance: state.balance,
          riskPerTradePct: s.riskPerTradePct,
          costModel: s.costModel,
          executionGate: s.pendingEntry.executionGate,
          scenarioConfig: state.scenarioConfig,
        });
        if (nextPosition) {
          nextPosition.currentIndex = barIdx;
          s.openPosition = nextPosition;
          state.openPositionComboIdx.add(comboIdx);
          s.openedSignals += 1;
        } else {
          state.rejectedSignals.zeroSize += 1;
          s.rejectedSignalDetails.push(symbolCustomRunner.buildRejectedSignalDetail({
            symbolCustom: s.symbolCustom,
            logicName: s.logicName,
            result: s.pendingEntry.result,
            currentBar: s.pendingEntry.signalBar,
            currentIndex: s.pendingEntry.signalIndex,
            reasonCode: symbolCustomRunner.SYMBOL_CUSTOM_BACKTEST_PROTECTIVE_LEVELS_REQUIRED,
            reasonText: 'BUY/SELL signal rejected because SL/TP protective levels were missing or invalid at next-bar execution',
            executionScore: s.pendingEntry.executionGate?.executionScore,
            executionPolicy: s.pendingEntry.executionGate?.executionPolicy,
          }));
        }
      }
      s.pendingEntry = null;
    }

    if (s.openPosition) {
      s.openPosition.currentIndex = barIdx;
      const timeExit = symbolCustomBacktestManagement.evaluateSymbolCustomBacktestTimeExitAtBarOpen({
        position: s.openPosition,
        currentBar,
      });
      if (timeExit.close) {
        symbolCustomBacktestManagement.applyManagementEvaluation(s.openPosition, timeExit);
        const marketExitFill = historicalExecutionKernel.getMarketExitFill({
          position: s.openPosition,
          candle: currentBar,
          priceField: 'open',
          costModel: s.costModel,
          instrument: s.instrument,
          spreadMultiplier: state.scenarioConfig.spreadMultiplier,
          slippageMultiplier: state.scenarioConfig.slippageMultiplier,
        });
        const trade = closePositionForCombo(
          state,
          comboIdx,
          marketExitFill?.price ?? timeExit.close.exitPrice,
          timeExit.close.exitReason,
          currentTime
        );
        if (trade) trade.exitExecution = marketExitFill;
        recordEquityPoint(state, eventTime, markToMarketEquity(state));
        if (s.executionMode !== EXECUTION_MODE_LIVE_PARITY) s.skipAnalysisIndex = barIdx;
      }
    }
    // Open quotes are known now; intrabar highs/lows become available at close.
    if (s.openPosition) {
      const openQuote = { ...currentBar, high: currentBar.open, low: currentBar.open, close: currentBar.open };
      const gap = symbolCustomRunner.detectStopTakeProfitExit(s.openPosition, openQuote, {
        instrument: s.instrument, costModel: s.costModel,
        spreadMultiplier: state.scenarioConfig.spreadMultiplier, slippageMultiplier: state.scenarioConfig.slippageMultiplier,
      });
      if (gap) {
        const trade = closePositionForCombo(state, comboIdx, gap.exitPrice, gap.exitReason, currentTime);
        if (trade) {
          trade.barrierAmbiguous = false;
          trade.gapExit = true;
          trade.exitExecution = { rawPrice: gap.rawPrice, quotePrice: gap.quotePrice, slippagePrice: gap.slippagePrice,
            slippageContractVersion: gap.slippageContractVersion, barrier: gap.barrier, gap: true,
            spreadPrice: gap.spreadPrice ?? null, spreadSource: gap.spreadSource || null,
            historicalPriceBasis: gap.historicalPriceBasis || null, quoteSide: gap.quoteSide || null };
        }
        if (s.executionMode !== EXECUTION_MODE_LIVE_PARITY) s.skipAnalysisIndex = barIdx;
      }
    }
    recordEquityPoint(state, eventTime, markToMarketEquity(state));
    return;
  }

  s.entryHistory.push(currentBar);
  const setupHistory = symbolCustomRunner.advanceTimeHistoryCursor(s.setupHistoryCursor, currentBar);
  const higherHistory = symbolCustomRunner.advanceTimeHistoryCursor(s.higherHistoryCursor, currentBar);
  if (s.skipAnalysisIndex === barIdx) {
    recordEquityPoint(state, eventTime, markToMarketEquity(state));
    return;
  }
  if (s.openPosition) {
    const barrierExit = symbolCustomRunner.detectStopTakeProfitExit(s.openPosition, currentBar, {
      instrument: s.instrument,
      costModel: s.costModel,
      spreadMultiplier: state.scenarioConfig.spreadMultiplier,
      slippageMultiplier: state.scenarioConfig.slippageMultiplier,
    });
    if (barrierExit) {
      symbolCustomRunner.updateSymbolCustomDirectionControlPostTrigger(s.openPosition, currentBar);
      const trade = closePositionForCombo(state, comboIdx, barrierExit.exitPrice, barrierExit.exitReason, currentTime);
      if (trade) {
        trade.barrierAmbiguous = barrierExit.ambiguous === true;
        trade.gapExit = barrierExit.gap === true;
        trade.exitExecution = {
          rawPrice: barrierExit.rawPrice,
          quotePrice: barrierExit.quotePrice,
          slippagePrice: barrierExit.slippagePrice,
          slippageContractVersion: barrierExit.slippageContractVersion,
          barrier: barrierExit.barrier || null,
          gap: barrierExit.gap === true,
          spreadPrice: barrierExit.spreadPrice ?? null,
          spreadSource: barrierExit.spreadSource || null,
          historicalPriceBasis: barrierExit.historicalPriceBasis || null,
          quoteSide: barrierExit.quoteSide || null,
        };
      }
      recordEquityPoint(state, eventTime, markToMarketEquity(state));
      if (s.executionMode !== EXECUTION_MODE_LIVE_PARITY) return;
    }
  }

  const context = symbolCustomRunner.buildContext({
    symbolCustom: s.symbolCustom,
    logicName: s.logicName,
    parameters: s.parameters,
    candles: s.normalizedCandles,
    currentBar,
    currentIndex: barIdx,
    openPosition: s.openPosition,
    balance: state.balance,
    closedTrades: s.closedTrades,
    candleHistories: {
      setup: setupHistory,
      entry: s.entryHistory,
      higher: higherHistory,
    },
    staticContext: s.staticContext,
    tradeIndexes: s.tradeIndexes,
    costModel: s.costModel,
    marketPricing: {
      instrument: s.instrument,
      spreadMultiplier: state.scenarioConfig.spreadMultiplier,
    },
  });

  let result = null;
  try {
    result = await s.logic.analyze(context) || {};
  } catch (err) {
    s.disabled = true;
    state.errors.push({
      symbol: s.combo.symbol,
      strategy: s.combo.strategy,
      symbolCustomId: s.combo.symbolCustomId || null,
      message: err.message,
    });
    recordEquityPoint(state, eventTime, markToMarketEquity(state));
    return;
  }

  const signal = result.signal || 'NONE';
  if (s.openPosition) {
    symbolCustomRunner.evaluateSymbolCustomDirectionControlAudit({
      position: s.openPosition,
      config: s.directionControlConfig,
      candles: s.candles,
      currentBar,
      currentIndex: barIdx,
      symbolCustom: s.symbolCustom,
      logicName: s.logicName,
      result,
    });
  }

  if (s.openPosition && signal === 'CLOSE') {
    const exitReason = result.exitReason
      || result.metadata?.exitRule
      || result.reasonCode
      || 'CUSTOM_CLOSE';
    s.pendingClose = { executeIndex: barIdx + 1, reason: exitReason };
  } else {
    if (s.openPosition) {
      const management = symbolCustomBacktestManagement.evaluateSymbolCustomBacktestManagement({
        position: s.openPosition,
        currentBar,
        currentIndex: barIdx,
        instrument: s.instrument,
        recentCandles: s.entryHistory.slice(-12),
      });
      state.balance += management.balanceDelta || 0;
      symbolCustomBacktestManagement.applyManagementEvaluation(s.openPosition, management);

      if (management.close) {
        s.pendingClose = { executeIndex: barIdx + 1, reason: management.close.exitReason };
      }
    }

    if (!s.openPosition && !s.pendingEntry && (signal === 'BUY' || signal === 'SELL')) {
      s.rawSignals += 1;
      const executionGate = symbolCustomRunner.evaluateBacktestExecutionGate({
        symbolCustom: s.symbolCustom,
        logicName: s.logicName,
        result,
        currentBar,
        currentIndex: barIdx,
        parameters: s.parameters,
        options: s.combo.options || {},
        closedTrades: s.closedTrades,
        executionMode: s.executionMode,
        dailyStopTracker: s.dailyStopTracker,
        sourceCandleTimeZone: s.sourceCandleTimeZone,
      });

      if (!executionGate.allowed) {
        s.rejectedSignalDetails.push(executionGate.detail);
      } else if (barIdx + 1 + state.entryDelayBars < s.candles.length) {
        s.pendingEntry = {
          result: cloneValue(result),
          executionGate: cloneValue(executionGate),
          signalBar: cloneValue(currentBar),
          signalIndex: barIdx,
          executeIndex: barIdx + 1 + state.entryDelayBars,
        };
      }
    }
  }

  recordEquityPoint(state, eventTime, markToMarketEquity(state));
}

async function processEvent(state, comboIdx, barIdx, phase = 'decision', eventTime = null, executionIndex = null) {
  const s = state.combos[comboIdx];
  if (phase === 'finalize') {
    const lastBar = s.lastExecutionBar;
    if (s.openPosition && lastBar) {
      const fill = historicalExecutionKernel.getMarketExitFill({ position: s.openPosition, candle: lastBar,
        priceField: 'close', costModel: s.costModel,
        instrument: s.instrument,
        spreadMultiplier: state.scenarioConfig.spreadMultiplier, slippageMultiplier: state.scenarioConfig.slippageMultiplier });
      const trade = closePositionForCombo(state, comboIdx, fill.price, 'END_OF_DATA', symbolCustomRunner.getBarTime(lastBar), lastBar);
      if (trade) trade.exitExecution = fill;
    }
    s.pendingEntry = null;
    s.pendingClose = null;
    recordEquityPoint(state, eventTime, markToMarketEquity(state));
    return;
  }
  if (s.kind === 'symbolCustom') {
    await processSymbolCustomEvent(state, comboIdx, barIdx, phase, eventTime);
    return;
  }
}

function buildContributions(trades) {
  const byStrategy = new Map();
  const bySymbol = new Map();

  trades.forEach((trade) => {
    const strategyKey = trade.strategy || 'unknown';
    const symbolKey = trade.symbol || 'unknown';
    if (!byStrategy.has(strategyKey)) {
      byStrategy.set(strategyKey, { strategy: strategyKey, trades: 0, wins: 0, losses: 0, neutrals: 0, breakevenExitTrades: 0, breakevenTriggeredTrades: 0, netMoney: 0, grossProfit: 0, grossLoss: 0 });
    }
    if (!bySymbol.has(symbolKey)) {
      bySymbol.set(symbolKey, { symbol: symbolKey, trades: 0, wins: 0, losses: 0, neutrals: 0, breakevenExitTrades: 0, breakevenTriggeredTrades: 0, netMoney: 0, grossProfit: 0, grossLoss: 0 });
    }
    const s = byStrategy.get(strategyKey);
    const y = bySymbol.get(symbolKey);
    s.trades += 1;
    y.trades += 1;
    s.netMoney += trade.profitLoss;
    y.netMoney += trade.profitLoss;
    if (isBreakevenExit(trade)) {
      s.breakevenExitTrades += 1; y.breakevenExitTrades += 1;
    }
    if (isProtectiveExitOrTriggered(trade)) {
      s.breakevenTriggeredTrades += 1; y.breakevenTriggeredTrades += 1;
    }
    const outcome = classifyTradeOutcome(trade, 'net');
    if (outcome === 'win') {
      s.wins += 1; y.wins += 1;
    } else if (outcome === 'loss') {
      s.losses += 1; y.losses += 1;
    } else {
      s.neutrals += 1; y.neutrals += 1;
    }
    if (trade.profitLoss > 0) {
      s.grossProfit += trade.profitLoss;
      y.grossProfit += trade.profitLoss;
    } else if (trade.profitLoss < 0) {
      s.grossLoss += Math.abs(trade.profitLoss);
      y.grossLoss += Math.abs(trade.profitLoss);
    }
  });

  const finalize = (entry) => ({
    ...entry,
    netMoney: round2(entry.netMoney),
    grossProfit: round2(entry.grossProfit),
    grossLoss: round2(entry.grossLoss),
    neutralTrades: entry.neutrals,
    neutralRate: entry.trades > 0 ? round4(entry.neutrals / entry.trades) : 0,
    winRate: (entry.wins + entry.losses) > 0 ? round4(entry.wins / (entry.wins + entry.losses)) : 0,
    lossRate: (entry.wins + entry.losses) > 0 ? round4(entry.losses / (entry.wins + entry.losses)) : 0,
    breakevenExitRate: entry.trades > 0 ? round4(entry.breakevenExitTrades / entry.trades) : 0,
    breakevenTriggerRate: entry.trades > 0 ? round4(entry.breakevenTriggeredTrades / entry.trades) : 0,
    profitFactor: entry.grossLoss > 0
      ? round2(entry.grossProfit / entry.grossLoss)
      : (entry.grossProfit > 0 ? 999 : 0),
  });

  return {
    perStrategy: Array.from(byStrategy.values()).map(finalize).sort((a, b) => b.netMoney - a.netMoney),
    perSymbol: Array.from(bySymbol.values()).map(finalize).sort((a, b) => b.netMoney - a.netMoney),
  };
}

function buildComboResultSummary(trades = [], initialBalance = 0) {
  const totalTrades = trades.length;
  const outcomes = trades.map((trade) => classifyTradeOutcome(trade, 'net'));
  const winningTrades = outcomes.filter((outcome) => outcome === 'win').length;
  const losingTrades = outcomes.filter((outcome) => outcome === 'loss').length;
  const neutralTrades = outcomes.filter((outcome) => outcome === 'neutral').length;
  const decisiveTrades = winningTrades + losingTrades;
  const netProfitMoney = trades.reduce((sum, trade) => sum + getTradeProfitLoss(trade), 0);
  const grossProfitMoney = trades.reduce((sum, trade) => {
    const value = getTradeProfitLoss(trade);
    return value > 0 ? sum + value : sum;
  }, 0);
  const grossLossMoney = trades.reduce((sum, trade) => {
    const value = getTradeProfitLoss(trade);
    return value < 0 ? sum + Math.abs(value) : sum;
  }, 0);

  return {
    totalTrades,
    winningTrades,
    losingTrades,
    neutralTrades,
    decisiveTrades,
    winRate: decisiveTrades > 0 ? round4(winningTrades / decisiveTrades) : 0,
    lossRate: decisiveTrades > 0 ? round4(losingTrades / decisiveTrades) : 0,
    neutralRate: totalTrades > 0 ? round4(neutralTrades / totalTrades) : 0,
    netProfitMoney: round2(netProfitMoney),
    returnPercent: initialBalance > 0 ? round2((netProfitMoney / initialBalance) * 100) : 0,
    grossProfitMoney: round2(grossProfitMoney),
    grossLossMoney: round2(grossLossMoney),
    profitFactor: grossLossMoney > 0 ? round2(grossProfitMoney / grossLossMoney) : (grossProfitMoney > 0 ? 999 : 0),
    netProfitFactor: grossLossMoney > 0 ? round2(grossProfitMoney / grossLossMoney) : (grossProfitMoney > 0 ? 999 : 0),
    maxDrawdownPercent: 0,
    totalTradingCosts: 0,
  };
}

function buildComboResults(state, readiedComboInfo = [], initialBalance = 0) {
  return readiedComboInfo.map((info, comboIndex) => {
    const trades = state.trades.filter((trade) => trade.comboIndex === comboIndex);
    return {
      ...info,
      status: trades.length > 0 ? 'completed' : 'no_trades',
      summary: buildComboResultSummary(trades, initialBalance),
      parameters: info.parameters || null,
      parameterSource: info.parameterSource || null,
      ...(state.combos[comboIndex]?.kind === 'symbolCustom' ? {
        executionMode: state.combos[comboIndex].executionMode,
        executionContract: {
          valuationContract: valuationEvidence(state.combos[comboIndex].instrument),
          mode: state.combos[comboIndex].executionMode,
          sourceCandleTimeZone: state.combos[comboIndex].sourceCandleTimeZone,
          strategyDailyStop: state.combos[comboIndex].dailyStopTracker ? state.combos[comboIndex].strategyDailyStopConfig : null,
          dailyStopSummary: summarizeDailyStopTracker(state.combos[comboIndex].dailyStopTracker),
          slippageContractVersion: historicalExecutionKernel.SLIPPAGE_CONTRACT_VERSION,
        },
        rejectedSignalDetails: state.combos[comboIndex].rejectedSignalDetails,
      } : {}),
      error: null,
      backtestId: null,
    };
  });
}

function buildSummary(state, initialBalance) {
  const trades = state.trades;
  const totalTrades = trades.length;
  const outcomes = trades.map((trade) => classifyTradeOutcome(trade, 'net'));
  const winners = trades.filter((_, index) => outcomes[index] === 'win');
  const losers = trades.filter((_, index) => outcomes[index] === 'loss');
  const neutrals = trades.filter((_, index) => outcomes[index] === 'neutral');
  const decisiveTrades = winners.length + losers.length;
  const moneyWinners = trades.filter((t) => t.profitLoss > 0);
  const moneyLosers = trades.filter((t) => t.profitLoss < 0);
  const grossProfit = moneyWinners.reduce((s, t) => s + t.profitLoss, 0);
  const grossLoss = moneyLosers.reduce((s, t) => s + Math.abs(t.profitLoss), 0);
  const netProfit = state.balance - initialBalance;
  const breakevenExitTrades = trades.filter(isBreakevenExit).length;
  const breakevenTriggeredTrades = trades.filter(isProtectiveExitOrTriggered).length;
  const costs = backtestCostModel.summarizeCosts(trades);
  const grossNet = trades.reduce((sum, trade) => {
    const gross = Number(trade.grossProfitLoss);
    if (Number.isFinite(gross)) return sum + gross;
    return sum + (Number(trade.profitLoss) || 0);
  }, 0);
  const decisiveNetWinners = trades.filter((trade, index) => outcomes[index] === 'win' && trade.profitLoss > 0);
  const decisiveNetLosers = trades.filter((trade, index) => outcomes[index] === 'loss' && trade.profitLoss < 0);
  const decisiveNetProfit = decisiveNetWinners.reduce((sum, trade) => sum + trade.profitLoss, 0);
  const decisiveNetLoss = decisiveNetLosers.reduce((sum, trade) => sum + Math.abs(trade.profitLoss), 0);
  const avgWin = decisiveNetWinners.length > 0 ? decisiveNetProfit / decisiveNetWinners.length : 0;
  const avgLoss = decisiveNetLosers.length > 0 ? decisiveNetLoss / decisiveNetLosers.length : 0;
  let requiredBreakevenWinRate = 0;
  if (avgWin > 0 && avgLoss > 0) {
    requiredBreakevenWinRate = avgLoss / (avgWin + avgLoss);
  } else if (avgWin <= 0 && avgLoss > 0) {
    requiredBreakevenWinRate = 1;
  }

  let maxConsWins = 0;
  let maxConsLosses = 0;
  let consWins = 0;
  let consLosses = 0;
  for (const trade of trades) {
    const outcome = classifyTradeOutcome(trade, 'net');
    if (outcome === 'win') {
      consWins += 1; consLosses = 0;
    } else if (outcome === 'loss') {
      consLosses += 1; consWins = 0;
    } else {
      consWins = 0; consLosses = 0;
    }
    if (consWins > maxConsWins) maxConsWins = consWins;
    if (consLosses > maxConsLosses) maxConsLosses = consLosses;
  }

  return {
    initialBalance: round2(initialBalance),
    finalBalance: round2(state.balance),
    netProfitMoney: round2(netProfit),
    returnPercent: initialBalance > 0 ? round2((netProfit / initialBalance) * 100) : 0,
    totalTrades,
    winningTrades: winners.length,
    losingTrades: losers.length,
    neutralTrades: neutrals.length,
    decisiveTrades,
    winRate: decisiveTrades > 0 ? round4(winners.length / decisiveTrades) : 0,
    lossRate: decisiveTrades > 0 ? round4(losers.length / decisiveTrades) : 0,
    neutralRate: totalTrades > 0 ? round4(neutrals.length / totalTrades) : 0,
    grossProfitMoney: round2(grossProfit),
    grossLossMoney: round2(grossLoss),
    profitFactor: grossLoss > 0 ? round2(grossProfit / grossLoss) : (grossProfit > 0 ? 999 : 0),
    breakevenExitTrades,
    breakevenExitRate: totalTrades > 0 ? round4(breakevenExitTrades / totalTrades) : 0,
    breakevenTriggeredTrades,
    breakevenTriggerRate: totalTrades > 0 ? round4(breakevenTriggeredTrades / totalTrades) : 0,
    requiredBreakevenWinRate: round4(requiredBreakevenWinRate),
    averageTradeMoney: totalTrades > 0 ? round2(netProfit / totalTrades) : 0,
    netWinningTrades: winners.length,
    netLosingTrades: losers.length,
    netNeutralTrades: neutrals.length,
    netDecisiveTrades: decisiveTrades,
    netWinRate: decisiveTrades > 0 ? round4(winners.length / decisiveTrades) : 0,
    netProfitFactor: grossLoss > 0 ? round2(grossProfit / grossLoss) : (grossProfit > 0 ? 999 : 0),
    netGrossProfitMoney: round2(grossProfit),
    netGrossLossMoney: round2(grossLoss),
    averageNetTradeMoney: totalTrades > 0 ? round2(netProfit / totalTrades) : 0,
    totalCommission: round2(costs.totalCommission),
    totalSwap: round2(costs.totalSwap),
    totalFees: round2(costs.totalFees),
    totalTradingCosts: round2(costs.totalTradingCosts),
    grossNetDifference: round2(grossNet - netProfit),
    maxDrawdownPercent: round2(state.maxDrawdown * 100),
    maxConsecutiveWins: maxConsWins,
    maxConsecutiveLosses: maxConsLosses,
    peakBalance: round2(state.peakBalance),
    peakEquity: round2(state.peakEquity),
    directionControl: buildDirectionControlSummary(trades),
  };
}

async function runSharedPortfolioBacktest({
  combinations,
  initialBalance,
  ruinThreshold = 0,
  start,
  endExclusive,
  fetchSymbolCustomCandles = null,
  maxConcurrentPositions = null,
  onProgress = null,
  costModel: requestCostModel = null,
  entryDelayBars = null,
  costScenario = 'baseline',
}) {
  if (!Array.isArray(combinations) || combinations.length === 0) {
    throw new Error('No combinations provided for shared portfolio backtest.');
  }
  combinations = combinations.map((combo) => {
    const requested = combo.options?.brokerValuationContract || combo.options?.requireBrokerValuationContract;
    if (requested && combo.source !== 'symbolCustom' && !combo.symbolCustom) throw new Error('BROKER_VALUATION_UNSUPPORTED_CORE_ROUTE');
    if (requested) require('../utils/brokerValuationContract').assertNativeSimulationSupported(
      symbolCustomRunner.resolveBacktestInstrument(combo.symbol, combo.options || {}),
      { costModel: requestCostModel || combo.costModel || {} }
    );
    if (combo.source === 'symbolCustom' || combo.symbolCustom) {
      require('../utils/brokerValuationContract').assertSupportedSymbolCustomCostFields(requestCostModel || combo.costModel || {});
    }
    return { ...combo, options: { ...combo.options,
      ...require('../utils/brokerValuationContract').freezeValuationOptions(combo.symbol, combo.options) } };
  });

  const safeInitialBalance = initialBalance != null && Number.isFinite(Number(initialBalance))
    ? Number(initialBalance) : DEFAULT_BACKTEST_INITIAL_BALANCE;
  const safeRuinThreshold = Math.max(0, Number(ruinThreshold) || 0);
  const tradeStartMs = start ? toTimeMs(start) : null;
  const scenarioConfig = historicalExecutionKernel.buildScenarioCostModel(requestCostModel || {}, costScenario);

  const state = {
    balance: safeInitialBalance,
    peakBalance: safeInitialBalance,
    peakEquity: safeInitialBalance,
    maxDrawdown: 0,
    trades: [],
    equityCurve: [{
      time: start ? new Date(start).toISOString() : '',
      equity: safeInitialBalance,
      balance: safeInitialBalance,
    }],
    openPositionComboIdx: new Set(),
    latestCandleBySymbol: {},
    rejectedSignals: { noCapacity: 0, zeroSize: 0 },
    errors: [],
    combos: [],
    bust: {
      triggered: false,
      time: null,
      balance: null,
      equityAtBust: null,
      forcedCloseCount: 0,
      remainingEventsSkipped: 0,
      reason: null,
    },
    maxConcurrentPositions: Number(maxConcurrentPositions)
      || Math.min(combinations.length, DEFAULT_MAX_CONCURRENT_POSITIONS),
    entryDelayBars: Math.max(0, Number(entryDelayBars ?? scenarioConfig.entryDelayBars) || 0),
    scenarioConfig,
  };

  const skipped = [];
  const prepared = [];
  const readiedCombos = [];
  const readiedComboInfo = [];

  for (let idx = 0; idx < combinations.length; idx++) {
    const combo = combinations[idx];
    if (isSymbolCustomCombo(combo)) {
      try {
        if (typeof fetchSymbolCustomCandles !== 'function') {
          throw new Error('fetchSymbolCustomCandles function is required for SymbolCustom portfolio combinations.');
        }
        const fetchedCustomCandles = await fetchSymbolCustomCandles(combo.symbolCustom || combo);
        const customCandles = endExclusive ? { ...fetchedCustomCandles, entry: (fetchedCustomCandles?.entry || [])
          .filter((bar) => toTimeMs(symbolCustomRunner.getBarTime(bar)) < toTimeMs(endExclusive)) } : fetchedCustomCandles;
        if (customCandles?.__snapshot?.validity?.valid === false) {
          const error = new Error(customCandles.__snapshot.validity.errors?.[0]?.message || 'Dataset failed strict integrity gate');
          error.resultStatus = 'invalid_data';
          throw error;
        }
        const entryCandles = customCandles && Array.isArray(customCandles.entry)
          ? customCandles.entry
          : [];
        if (entryCandles.length < 2) {
          skipped.push({
            source: 'symbolCustom',
            symbol: combo.symbol,
            strategy: combo.strategy,
            symbolCustomId: combo.symbolCustomId || null,
            symbolCustomName: combo.symbolCustomName || combo.strategy,
            logicName: combo.logicName || null,
            status: 'insufficient_data',
            timeframe: combo.symbolCustom?.timeframes?.entryTimeframe || null,
            reason: `Insufficient historical data: ${entryCandles.length} entry candles in range`,
          });
          continue;
        }

        const comboState = buildSymbolCustomComboState({
          combo,
          candles: customCandles,
          requestCostModel,
          costScenario,
        });
        prepared.push({ comboState, primaryCandles: comboState.candles });
        state.combos.push(comboState);
        readiedCombos.push(comboState.combo);
        readiedComboInfo.push({
          source: 'symbolCustom',
          symbol: comboState.combo.symbol,
          strategy: comboState.combo.strategy,
          symbolCustomId: comboState.combo.symbolCustomId || comboState.symbolCustom._id || null,
          symbolCustomName: comboState.combo.symbolCustomName || comboState.symbolCustom.symbolCustomName,
          logicName: comboState.logicName,
          timeframe: comboState.symbolCustom.timeframes?.entryTimeframe || null,
          setupTimeframe: comboState.symbolCustom.timeframes?.setupTimeframe || null,
          higherTimeframe: comboState.symbolCustom.timeframes?.higherTimeframe || null,
          entryTimeframe: comboState.symbolCustom.timeframes?.entryTimeframe || null,
          costModelUsed: comboState.costModel,
          parameters: comboState.parameters,
          validity: customCandles?.__snapshot?.validity || null,
          dataSnapshot: customCandles?.__dataSnapshot || null,
          simulationContract: { version: historicalExecutionKernel.SIMULATION_CONTRACT_VERSION },
        });

        if (typeof onProgress === 'function') {
          onProgress({
            phase: 'prepare',
            preparedCount: prepared.length,
            totalCombinations: combinations.length,
            currentSymbol: combo.symbol,
            currentStrategy: combo.strategy,
          });
        }
      } catch (err) {
        skipped.push({
          source: 'symbolCustom',
          symbol: combo.symbol,
          strategy: combo.strategy,
          symbolCustomId: combo.symbolCustomId || null,
          symbolCustomName: combo.symbolCustomName || combo.strategy,
          logicName: combo.logicName || null,
          status: err.resultStatus || 'error',
          reason: err.message,
        });
      }
      continue;
    }

    // Classic-strategy combinations were removed with the classic backtest engine.
    skipped.push({
      symbol: combo.symbol,
      strategy: combo.strategy,
      status: 'error',
      reason: 'Classic strategies were removed; only SymbolCustom combinations are supported',
    });
  }

  if (state.combos.length === 0) {
    throw new Error('No combinations had enough data for shared portfolio simulation.');
  }

  const events = [];
  for (let cIdx = 0; cIdx < state.combos.length; cIdx++) {
    const s = state.combos[cIdx];
    const startBarIndex = Number.isInteger(s.startBarIndex) ? s.startBarIndex : 0;
    const primaryTimeframe = s.symbolCustom.timeframes?.entryTimeframe || s.parameters.entryTimeframe || '1m';
    const primaryMs = getTimeframeMs(primaryTimeframe);
    const endMs = endExclusive ? toTimeMs(endExclusive) : Infinity;
    const firstExecutionMs = Math.max(tradeStartMs ?? -Infinity, s.candleTimes[startBarIndex] ?? Infinity);
    let lastExecutionCloseMs = null;
    s.entryHistory = s.candles.filter((bar) => toTimeMs(symbolCustomRunner.getBarTime(bar)) < firstExecutionMs);
    for (let bar = startBarIndex; bar < s.candles.length; bar++) {
      const openMs = s.candleTimes[bar];
      if (openMs < firstExecutionMs || openMs + primaryMs > endMs) continue;
      events.push({ timeMs: openMs, comboIdx: cIdx, barIdx: bar, phase: 'open' });
      events.push({ timeMs: openMs + primaryMs, comboIdx: cIdx, barIdx: bar, phase: 'close' });
      lastExecutionCloseMs = openMs + primaryMs;
    }
    if (lastExecutionCloseMs != null) events.push({ timeMs: lastExecutionCloseMs, comboIdx: cIdx, phase: 'finalize' });
  }

  const phaseOrder = { close: 0, finalize: 1, decision: 2, open: 3 };
  events.sort((a, b) => {
    if (a.timeMs !== b.timeMs) return a.timeMs - b.timeMs;
    if (a.phase !== b.phase) return phaseOrder[a.phase] - phaseOrder[b.phase];
    return a.comboIdx - b.comboIdx;
  });

  const progressEvery = Math.max(1, Math.floor(events.length / 25));
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    const eventTime = new Date(ev.timeMs).toISOString();
    await processEvent(state, ev.comboIdx, ev.barIdx, ev.phase, eventTime, ev.executionIndex);
    if (isEquityBust(state, safeRuinThreshold)) {
      const currentCandleTime = eventTime;
      triggerBustAndHalt(state, safeRuinThreshold, currentCandleTime, i, events.length);
      if (typeof onProgress === 'function') {
        onProgress({
          phase: 'bust',
          processedEvents: i + 1,
          totalEvents: events.length,
          percent: Math.round(((i + 1) / events.length) * 100),
          balance: state.bust.balance,
          openPositions: 0,
          trades: state.trades.length,
          bust: state.bust,
        });
      }
      break;
    }
    if (typeof onProgress === 'function' && i % progressEvery === 0) {
      onProgress({
        phase: 'simulate',
        processedEvents: i + 1,
        totalEvents: events.length,
        percent: Math.round(((i + 1) / events.length) * 100),
        balance: round2(state.balance),
        openPositions: state.openPositionComboIdx.size,
        trades: state.trades.length,
      });
    }
  }

  if (!state.bust.triggered) {
    // Close any remaining open positions at their combo's last candle
    state.openPositionComboIdx.forEach((cIdx) => {
      const s = state.combos[cIdx];
      const lastCandle = s.lastExecutionBar || state.latestCandleBySymbol[s.combo.symbol];
      if (!lastCandle || !s.openPosition) return;
      const marketExitFill = historicalExecutionKernel.getMarketExitFill({
            position: s.openPosition,
            candle: lastCandle,
            priceField: 'close',
            costModel: s.costModel,
            instrument: s.instrument,
            spreadMultiplier: state.scenarioConfig.spreadMultiplier,
            slippageMultiplier: state.scenarioConfig.slippageMultiplier,
          });
      const exitPrice = marketExitFill?.price ?? lastCandle.close;
      const trade = closePositionForCombo(
        state,
        cIdx,
        exitPrice,
        historicalExecutionKernel.EXIT_REASONS.END_OF_DATA,
        symbolCustomRunner.getBarTime(lastCandle)
      );
      if (trade && marketExitFill) trade.exitExecution = marketExitFill;
    });
    if (state.openPositionComboIdx.size > 0) state.openPositionComboIdx.clear();
    recordEquityPoint(state, state.equityCurve[state.equityCurve.length - 1].time, state.balance);
  }

  const summary = buildSummary(state, safeInitialBalance);
  const contributions = buildContributions(state.trades);
  const comboResults = buildComboResults(state, readiedComboInfo, safeInitialBalance);
  const snapshotIds = [...new Set(readiedComboInfo.flatMap((info) => (
    info.dataSnapshot?.snapshotIds || (info.dataSnapshot?.snapshotId ? [info.dataSnapshot.snapshotId] : [])
  )))];

  return {
    runModel: 'shared_portfolio',
    initialBalance: safeInitialBalance,
    finalBalance: summary.finalBalance,
    summary,
    trades: state.trades,
    equityCurve: downsample(state.equityCurve, MAX_EQUITY_POINTS),
    equityCurvePoints: state.equityCurve.length,
    comboResults,
    perStrategyContribution: contributions.perStrategy,
    perSymbolContribution: contributions.perSymbol,
    rejectedSignals: state.rejectedSignals,
    bust: state.bust,
    skipped,
    errors: state.errors,
    combinationsUsed: readiedComboInfo,
    combinationsRequested: combinations.length,
    maxConcurrentPositions: state.maxConcurrentPositions,
    costModelUsed: {
      slippageContractVersion: historicalExecutionKernel.SLIPPAGE_CONTRACT_VERSION,
      ...scenarioConfig.costModel,
      scenario: scenarioConfig.scenario,
      spreadMultiplier: scenarioConfig.spreadMultiplier,
      slippageMultiplier: scenarioConfig.slippageMultiplier,
      commissionMultiplier: scenarioConfig.commissionMultiplier,
      entryDelayBars: state.entryDelayBars,
    },
    costScenario,
    validity: { valid: true, status: 'valid' },
    dataSnapshot: { snapshotIds },
    simulationContract: {
      slippageContractVersion: historicalExecutionKernel.SLIPPAGE_CONTRACT_VERSION,
      valuationContracts: comboResults.map((combo) => combo.executionContract?.valuationContract || null),
      valuationEvidenceStatus: 'HISTORICAL_APPLICABILITY_UNATTESTED',
      version: historicalExecutionKernel.SIMULATION_CONTRACT_VERSION,
      decision: 'closed_candle',
      portfolioEventTiming: 'close_then_decision_then_open_v1',
      entry: 'next_entry_candle_open',
      entryDelayBars: state.entryDelayBars,
      intrabarConflict: 'sl_first',
    },
  };
}

module.exports = {
  runSharedPortfolioBacktest,
};
