/**
 * Backtest Engine
 * Simulates strategy execution on historical data
 * Outputs machine-readable JSON for analysis and strategy tuning
 */

const indicatorService = require('./indicatorService');
const breakevenService = require('./breakevenService');
const volumeFeatureService = require('./volumeFeatureService');
const backtestChartService = require('./backtestChartService');
const historicalExecutionKernel = require('./historicalExecutionKernel');
const coreManagement = require('./coreBacktestManagementService');
const researchIdentityService = require('./researchIdentityService');
const backtestRecordMetadataService = require('./backtestRecordMetadataService');
const backtestDetailStore = require('./backtestDetailStore');
const backtestSnapshotService = require('./backtestSnapshotService');
const { getTimeframeMs } = require('./backtestDataQualityService');
const coreExecutionPolicy = require('./coreBacktestExecutionPolicy');
const { normalizeDirectionControlConfig, resolveDirectionControlConfig } = require('./directionControlConfig');
const { evaluateDirectionControl } = require('./directionControlEvaluator');
const { buildDirectionControlSummary } = require('./directionControlSummary');
const { getInstrument } = require('../config/instruments');
const { getStrategyExecutionConfig } = require('../config/strategyExecution');
const { backtestsDb } = require('../config/db');
const instrumentValuation = require('../utils/instrumentValuation');
const backtestCostModel = require('../utils/backtestCostModel');
const { calculateBacktestRobustScore } = require('../utils/backtestRobustScore');
const {
  resolveStrategyParameters,
} = require('../config/strategyParameters');
const TrendFollowingStrategy = require('../strategies/TrendFollowingStrategy');
const MeanReversionStrategy = require('../strategies/MeanReversionStrategy');
const MultiTimeframeStrategy = require('../strategies/MultiTimeframeStrategy');
const MomentumStrategy = require('../strategies/MomentumStrategy');
const BreakoutStrategy = require('../strategies/BreakoutStrategy');
const VolumeFlowHybridStrategy = require('../strategies/VolumeFlowHybridStrategy');

const HISTORY_WINDOW_SIZE = 251;
const DEFAULT_BACKTEST_INITIAL_BALANCE = 500;
const BREAKEVEN_NEUTRAL_R_EPSILON = 0.05;
const BREAKEVEN_NEUTRAL_PIPS_EPSILON = 1;
const PROTECTIVE_STOP_REASONS = new Set([
  'BREAKEVEN_SL_HIT',
  'TRAILING_SL_HIT',
  'PROTECTIVE_SL_HIT',
  // Legacy aliases kept so old history records still classify correctly.
  'BREAKEVEN',
  'TRAILING_STOP',
]);

const STRATEGY_MAP = {
  TrendFollowing: TrendFollowingStrategy,
  MeanReversion: MeanReversionStrategy,
  MultiTimeframe: MultiTimeframeStrategy,
  Momentum: MomentumStrategy,
  Breakout: BreakoutStrategy,
  // Additive — backtesting support for the new volume hybrid strategy.
  VolumeFlowHybrid: VolumeFlowHybridStrategy,
};

class BacktestEngine {
  _createStrategy(strategyType) {
    const StrategyClass = STRATEGY_MAP[strategyType];
    if (!StrategyClass) throw new Error(`Unknown strategy: ${strategyType}`);
    return new StrategyClass();
  }

  _buildTradingInstrument(instrument, resolvedParams, strategyType = null, executionConfigOverride = null) {
    // Additive: layer the strategy's execution config (setup/higher/entry timeframes)
    // on top of the instrument so per-strategy timeframes (e.g. VolumeFlowHybrid M5/M1/M15)
    // are honoured by the strategy at backtest time without mutating the base instrument.
    // When an override is supplied (e.g. batch forced-timeframe mode), we
    // use it directly instead of the strategy's default execution config so
    // the strategy sees cohesive primary/higher/entry timeframes.
    const executionConfig = executionConfigOverride
      || (strategyType ? getStrategyExecutionConfig(instrument.symbol, strategyType) : null);
    const merged = executionConfig ? { ...instrument, ...executionConfig } : { ...instrument };
    return {
      ...merged,
      riskParams: {
        ...instrument.riskParams,
        ...(executionConfig?.riskParams || {}),
        riskPercent: Number(resolvedParams.riskPercent ?? instrument.riskParams.riskPercent),
        slMultiplier: Number(resolvedParams.slMultiplier ?? instrument.riskParams.slMultiplier),
        tpMultiplier: Number(resolvedParams.tpMultiplier ?? instrument.riskParams.tpMultiplier),
      },
    };
  }

  _buildIndicators(candles, resolvedParams, strategyType = null) {
    return indicatorService.calculateForStrategy(strategyType, candles, resolvedParams);
  }

  _strategyNeedsEntryIndicators(strategyType) {
    return strategyType === 'TrendFollowing' || strategyType === 'MultiTimeframe';
  }

  _buildVolumeFeatureSeries(candles, resolvedParams, strategyType = null) {
    if (strategyType !== 'VolumeFlowHybrid') {
      return null;
    }

    return volumeFeatureService.buildFeatureSeries(candles, {
      volumeAvgPeriod: Math.max(5, Math.round(Number(resolvedParams.volume_avg_period) || 20)),
      deltaSmoothing: Math.max(2, Math.round(Number(resolvedParams.cumulative_delta_smoothing) || 8)),
    });
  }

  _toTimeMs(value) {
    return value instanceof Date ? value.getTime() : new Date(value).getTime();
  }

  _sliceIndicatorWindow(fullIndicators, totalCandles, windowStart, windowEnd) {
    const sliced = {};
    for (const [key, values] of Object.entries(fullIndicators || {})) {
      if (!Array.isArray(values)) {
        sliced[key] = values;
        continue;
      }

      const offset = totalCandles - values.length;
      const sliceStart = Math.max(0, windowStart - offset);
      const sliceEnd = Math.max(0, windowEnd - offset);
      sliced[key] = sliceStart < sliceEnd ? values.slice(sliceStart, sliceEnd) : [];
    }
    return sliced;
  }

  _prepareIndicatorSeries(fullIndicators, totalCandles) {
    const constants = {};
    const series = [];

    for (const [key, values] of Object.entries(fullIndicators || {})) {
      if (!Array.isArray(values)) {
        constants[key] = values;
        continue;
      }

      series.push({
        key,
        values,
        offset: totalCandles - values.length,
      });
    }

    return { constants, series };
  }

  _buildPreparedIndicatorWindow(preparedSeries, windowStart, windowEnd) {
    if (!preparedSeries) {
      return null;
    }

    const sliced = { ...preparedSeries.constants };

    for (const entry of preparedSeries.series) {
      const sliceStart = Math.max(0, windowStart - entry.offset);
      const sliceEnd = Math.max(0, windowEnd - entry.offset);
      sliced[entry.key] = sliceStart < sliceEnd ? entry.values.slice(sliceStart, sliceEnd) : [];
    }

    return sliced;
  }

  _createRollingArrayWindowState(source = [], maxSize = HISTORY_WINDOW_SIZE) {
    return {
      source,
      maxSize,
      cursor: -1,
      window: [],
    };
  }

  _advanceRollingArrayWindowState(state, cursor) {
    if (!state) {
      return null;
    }

    if (!Array.isArray(state.source) || cursor < 0) {
      state.cursor = cursor;
      state.window = [];
      return state.window;
    }

    if (
      state.cursor === -1
      || !Array.isArray(state.window)
      || cursor < state.cursor
      || (cursor - state.cursor) >= state.maxSize
    ) {
      const start = Math.max(0, cursor - state.maxSize + 1);
      state.window = state.source.slice(start, cursor + 1);
      state.cursor = cursor;
      return state.window;
    }

    for (let index = state.cursor + 1; index <= cursor; index++) {
      state.window.push(state.source[index]);
      if (state.window.length > state.maxSize) {
        state.window.shift();
      }
    }

    state.cursor = cursor;
    return state.window;
  }

  _createRollingIndicatorWindowState(preparedSeries = null, maxSize = HISTORY_WINDOW_SIZE) {
    return {
      preparedSeries,
      maxSize,
      cursor: -1,
      window: preparedSeries ? { ...preparedSeries.constants } : null,
    };
  }

  _advanceRollingIndicatorWindowState(state, cursor) {
    if (!state || !state.preparedSeries) {
      return null;
    }

    if (cursor < 0) {
      state.cursor = cursor;
      state.window = { ...state.preparedSeries.constants };
      for (const entry of state.preparedSeries.series) {
        state.window[entry.key] = [];
      }
      return state.window;
    }

    if (
      state.cursor === -1
      || !state.window
      || cursor < state.cursor
      || (cursor - state.cursor) >= state.maxSize
    ) {
      const start = Math.max(0, cursor - state.maxSize + 1);
      state.window = this._buildPreparedIndicatorWindow(state.preparedSeries, start, cursor + 1);
      state.cursor = cursor;
      return state.window;
    }

    for (let index = state.cursor + 1; index <= cursor; index++) {
      const previousStart = Math.max(0, index - state.maxSize);
      const nextStart = Math.max(0, index - state.maxSize + 1);

      for (const entry of state.preparedSeries.series) {
        const removedValueIndex = previousStart - entry.offset;
        if (
          nextStart > previousStart
          && removedValueIndex >= 0
          && removedValueIndex < entry.values.length
          && state.window[entry.key].length > 0
        ) {
          state.window[entry.key].shift();
        }

        const valueIndex = index - entry.offset;
        if (valueIndex >= 0 && valueIndex < entry.values.length) {
          state.window[entry.key].push(entry.values[valueIndex]);
        }
      }
    }

    state.cursor = cursor;
    return state.window;
  }

  _buildHigherTimeframeTrendSeries(higherTfCandles, resolvedParams) {
    if (!higherTfCandles || higherTfCandles.length === 0) {
      return null;
    }

    const trendPeriod = Number(resolvedParams.ema_trend) || 200;
    const closes = higherTfCandles.map((candle) => candle.close);
    const ema = indicatorService.ema(closes, trendPeriod);

    return {
      closes,
      ema,
      emaOffset: closes.length - ema.length,
    };
  }

  _applyHigherTimeframeTrend(strategy, higherTfCandles, trendSeries, cursor) {
    if (!higherTfCandles || !trendSeries || !strategy.setHigherTimeframeTrend || cursor < 0) {
      return;
    }

    const emaIndex = cursor - trendSeries.emaOffset;
    if (emaIndex < 0 || emaIndex >= trendSeries.ema.length) {
      return;
    }

    const latestEma = trendSeries.ema[emaIndex];
    const latestPrice = trendSeries.closes[cursor];
    strategy.setHigherTimeframeTrend(
      latestPrice > latestEma ? 'BULLISH' : 'BEARISH',
      { ema200: latestEma, price: latestPrice }
    );
  }

  async _runSimulation(params) {
    const {
      symbol,
      strategyType,
      timeframe,
      candles: inputCandles,
      higherTfCandles = null,
      lowerTfCandles = null,
      initialBalance = DEFAULT_BACKTEST_INITIAL_BALANCE,
      spreadPips = 0,
      slippagePips = 0.5,
      tradeStartTime = null,
      tradeEndTime = null,
      strategyParams = null,
      storedStrategyParameters = null,
      parameterPreset = 'default',
      parameterPresetResolution = null,
      breakevenConfig = null,
      directionControlConfig = null,
      strategyInstance = null,
      executionPolicy = null,
      executionConfigOverride = null,
      includeChartData = false,
      costModel: requestCostModel = null,
      validity = null,
      dataSnapshot = null,
      simulationContractVersion = 'v2_next_bar_open',
      timeContract = null,
      researchIdentity = null,
      performance = null,
      includeCostScenarios = false,
      costScenario = 'baseline',
      entryDelayBars = null,
    } = params;

    const tradeEndMs = tradeEndTime ? new Date(tradeEndTime).getTime() : null;
    const candles = Number.isFinite(tradeEndMs)
      ? (inputCandles || []).filter((candle) => this._toTimeMs(candle.time) <= tradeEndMs)
      : inputCandles;
    const warmupPeriod = 250;
    if (!Array.isArray(candles) || candles.length < warmupPeriod + 2) {
      throw new Error(`Need at least ${warmupPeriod + 2} candles including warmup, got ${candles?.length || 0}`);
    }

    const instrument = getInstrument(symbol);
    if (!instrument) throw new Error(`Unknown symbol: ${symbol}`);

    const resolvedParams = resolveStrategyParameters({
      strategyType,
      instrument,
      storedParameters: storedStrategyParameters,
      overrides: strategyParams,
    });
    const { costModel: resolvedCostModel, sources: costModelSources } = backtestCostModel.resolveCostModel({
      instrumentCostModel: instrument.costModel || null,
      strategyCostModel: resolvedParams && resolvedParams.costModel ? resolvedParams.costModel : null,
      requestCostModel,
    });
    const effectiveBreakeven = breakevenConfig
      ? breakevenService.normalizeBreakevenConfig(breakevenConfig, {
          partial: false,
          defaults: breakevenService.DEFAULT_BREAKEVEN_CONFIG,
          baseConfig: breakevenService.DEFAULT_BREAKEVEN_CONFIG,
        })
      : breakevenService.getDefaultBreakevenConfig();
    const effectiveDirectionControl = directionControlConfig
      ? normalizeDirectionControlConfig(directionControlConfig)
      : resolveDirectionControlConfig({ strategyInstance });
    const tradingInstrument = this._buildTradingInstrument(instrument, resolvedParams, strategyType, executionConfigOverride);
    const valuation = instrumentValuation.getValuationContext(tradingInstrument);
    const strategy = this._createStrategy(strategyType);
    const effectiveExecutionPolicy = coreExecutionPolicy.resolvePolicy(executionPolicy || strategyInstance?.executionPolicy);
    // costModel.spreadPips / slippagePips (when not null) override the legacy
    // request-level spreadPips / slippagePips params. Old callers that pass
    // spreadPips directly still work — costModel just adds another layer.
    const costModelSpreadPips = Number.isFinite(resolvedCostModel.spreadPips) ? resolvedCostModel.spreadPips : null;
    const costModelSlippagePips = Number.isFinite(resolvedCostModel.slippagePips) ? resolvedCostModel.slippagePips : null;
    const effectiveSpreadPips = costModelSpreadPips !== null
      ? costModelSpreadPips
      : (spreadPips || valuation.spreadPips);
    const effectiveSlippagePips = costModelSlippagePips !== null
      ? costModelSlippagePips
      : slippagePips;
    const scenarioConfig = historicalExecutionKernel.buildScenarioCostModel({
      ...resolvedCostModel,
      spreadPips: effectiveSpreadPips,
      slippagePips: effectiveSlippagePips,
    }, costScenario);
    const effectiveEntryDelayBars = Math.max(0, Math.floor(Number(entryDelayBars ?? scenarioConfig.entryDelayBars) || 0));
    const primaryDurationMs = getTimeframeMs(timeframe);
    const entryDurationMs = getTimeframeMs(tradingInstrument.entryTimeframe || timeframe);
    const higherDurationMs = getTimeframeMs(tradingInstrument.higherTimeframe || timeframe);
    const simulationEndMs = this._toTimeMs(candles[candles.length - 1].time) + primaryDurationMs;
    const needsEntryIndicators = this._strategyNeedsEntryIndicators(strategyType);

    let balance = initialBalance;
    let equity = initialBalance;
    const trades = [];
    const equityCurve = [{ time: tradeStartTime || candles[0]?.time || '', equity: initialBalance }];
    const lastTradeByType = new Map();
    let lastLossTrade = null;
    const recordClosedTrade = (trade) => {
      if (!trade) return;
      if (trade.type) lastTradeByType.set(trade.type, trade);
      if (Number(trade.profitLoss) < 0 && trade.exitTime) {
        lastLossTrade = trade;
      }
    };
    let openPosition = null;
    const tradeStartMs = tradeStartTime ? new Date(tradeStartTime).getTime() : null;
    const candleTimes = candles.map((candle) => this._toTimeMs(candle.time));
    const fullIndicators = this._buildIndicators(candles, resolvedParams, strategyType);
    const preparedIndicators = this._prepareIndicatorSeries(fullIndicators, candles.length);
    const fullVolumeFeatureSeries = this._buildVolumeFeatureSeries(candles, resolvedParams, strategyType);
    const volumeFlowHybridFilterStats = {};
    const lowerTfTimes = lowerTfCandles ? lowerTfCandles.map((candle) => this._toTimeMs(candle.time)) : null;
    const fullLowerIndicators = lowerTfCandles && tradingInstrument.entryTimeframe && needsEntryIndicators
      ? this._buildIndicators(lowerTfCandles, resolvedParams, strategyType)
      : null;
    const preparedLowerIndicators = fullLowerIndicators
      ? this._prepareIndicatorSeries(fullLowerIndicators, lowerTfCandles.length)
      : null;
    const higherTfTimes = higherTfCandles ? higherTfCandles.map((candle) => this._toTimeMs(candle.time)) : null;
    const higherTrendSeries = this._buildHigherTimeframeTrendSeries(higherTfCandles, resolvedParams);
    const higherHistoryWindowState = higherTfCandles
      ? this._createRollingArrayWindowState(higherTfCandles)
      : null;
    const historyWindowState = this._createRollingArrayWindowState(candles);
    const indicatorWindowState = this._createRollingIndicatorWindowState(preparedIndicators);
    const lowerHistoryWindowState = lowerTfCandles && tradingInstrument.entryTimeframe
      ? this._createRollingArrayWindowState(lowerTfCandles)
      : null;
    const lowerIndicatorWindowState = preparedLowerIndicators
      ? this._createRollingIndicatorWindowState(preparedLowerIndicators)
      : null;
    let lowerCursor = -1;
    let higherCursor = -1;
    let executionCursor = 0;

    for (let i = warmupPeriod; i < candles.length; i++) {
      const currentCandle = candles[i];
      const currentTimeMs = candleTimes[i];
      const signalReadyTime = currentTimeMs + primaryDurationMs;
      let nextCandle = candles[i + 1 + effectiveEntryDelayBars] || null;
      let nextCandleIndex = i + 1 + effectiveEntryDelayBars;
      const historicalCandles = this._advanceRollingArrayWindowState(historyWindowState, i);
      const ind = this._advanceRollingIndicatorWindowState(indicatorWindowState, i);
      let lowerHistoricalCandles = null;
      let lowerInd = null;
      let pendingEntry = null;

      if (lowerTfCandles && tradingInstrument.entryTimeframe) {
        while (lowerCursor + 1 < lowerTfTimes.length && lowerTfTimes[lowerCursor + 1] + entryDurationMs <= signalReadyTime) {
          lowerCursor += 1;
        }

        if (lowerCursor >= 0) {
          lowerHistoricalCandles = this._advanceRollingArrayWindowState(lowerHistoryWindowState, lowerCursor);
          if (preparedLowerIndicators) {
            lowerInd = this._advanceRollingIndicatorWindowState(lowerIndicatorWindowState, lowerCursor);
          }
        }

        if (needsEntryIndicators && lowerHistoricalCandles && lowerHistoricalCandles.length > 1) {
          lowerInd = lowerInd || {};
        }

        const nextEntry = historicalExecutionKernel.findFirstCandleAtOrAfter(
          lowerTfCandles,
          signalReadyTime,
          Math.max(0, lowerCursor + 1),
          effectiveEntryDelayBars
        );
        if (nextEntry) {
          nextCandle = nextEntry.candle;
          nextCandleIndex = nextEntry.index;
        } else {
          nextCandle = null;
        }
      }

      let higherHistoricalCandles = null;
      if (higherTfCandles) {
        while (higherCursor + 1 < higherTfTimes.length && higherTfTimes[higherCursor + 1] + higherDurationMs <= signalReadyTime) {
          higherCursor += 1;
        }
        higherHistoricalCandles = this._advanceRollingArrayWindowState(higherHistoryWindowState, higherCursor);
        if (strategy.setHigherTimeframeTrend) {
          this._applyHigherTimeframeTrend(strategy, higherTfCandles, higherTrendSeries, higherCursor);
        }
      }

      const executionBars = [];
      if (lowerTfCandles && tradingInstrument.entryTimeframe) {
        while (executionCursor < lowerTfCandles.length && lowerTfTimes[executionCursor] + entryDurationMs <= signalReadyTime) {
          if (lowerTfTimes[executionCursor] >= currentTimeMs) executionBars.push(lowerTfCandles[executionCursor]);
          executionCursor += 1;
        }
      } else {
        executionBars.push(currentCandle);
      }
      let exitedThisBar = false;
      for (const executionBar of executionBars) {
        if (!openPosition || this._toTimeMs(executionBar.time) < this._toTimeMs(openPosition.entryTime)) continue;
        const executionOptions = {
          instrument: tradingInstrument,
          costModel: scenarioConfig.costModel,
          spreadMultiplier: scenarioConfig.spreadMultiplier,
          slippageMultiplier: scenarioConfig.slippageMultiplier,
        };
        const opening = coreManagement.evaluateOpen({ position: openPosition, candle: executionBar,
          instrument: tradingInstrument, options: executionOptions });
        balance += opening.balanceDelta;
        const hit = opening.close || this._checkSlTp(openPosition, executionBar, executionOptions);
        if (hit) {
          this._updateDirectionControlPostTriggerExcursion(openPosition, executionBar);
          const trade = this._closeTrade(openPosition, hit.exitPrice, hit.reason, executionBar.time, tradingInstrument, hit);
          balance += trade.settlementPnl;
          trades.push(trade);
          recordClosedTrade(trade);
          openPosition = null;
          equity = balance;
          equityCurve.push({ time: executionBar.time, equity: balance });
          exitedThisBar = true;
          break;
        }

        this._updateBacktestPositionExcursions(openPosition,
          historicalExecutionKernel.resolveExitQuoteCandle(openPosition, executionBar, executionOptions));
        if (tradeStartMs === null || currentTimeMs >= tradeStartMs) {
          equityCurve.push({ time: executionBar.time, equity: balance
            + this._calculateUnrealizedPnl(openPosition, executionBar, tradingInstrument, scenarioConfig) });
        }
      }
      if (openPosition && this._toTimeMs(openPosition.entryTime) < signalReadyTime) {
        await coreManagement.evaluateClose({ position: openPosition, strategy, candles: historicalCandles,
          indicators: ind, instrument: tradingInstrument, candle: currentCandle, nowMs: signalReadyTime,
          options: { spreadMultiplier: scenarioConfig.spreadMultiplier },
          adjustStop: this._simulateTrailingStop.bind(this) });
        this._evaluateBacktestDirectionControlAudit({
          position: openPosition,
          config: effectiveDirectionControl,
          candles,
          currentBar: currentCandle,
          currentIndex: i,
          indicators: ind,
          strategyType,
          strategyInstance,
          symbol,
        });
      }

      if (!exitedThisBar && !openPosition && nextCandle
        && this._toTimeMs(nextCandle.time) < simulationEndMs
        && this._toTimeMs(nextCandle.time) + (lowerTfCandles && tradingInstrument.entryTimeframe ? entryDurationMs : primaryDurationMs) <= simulationEndMs
        && Number(balance) > 0 && (tradeStartMs === null || currentTimeMs >= tradeStartMs)) {
        const result = strategy.analyze(historicalCandles, ind, tradingInstrument, {
          higherTfCandles: higherHistoricalCandles,
          entryCandles: lowerHistoricalCandles,
          entryIndicators: lowerInd,
          volumeFeatureSnapshot: fullVolumeFeatureSeries ? fullVolumeFeatureSeries[i] : null,
          strategyParams: resolvedParams,
        });

        if (strategyType === 'VolumeFlowHybrid' && result.signal === 'NONE') {
          this._recordVolumeFlowHybridFilter(volumeFlowHybridFilterStats, result);
        }

        if (result.signal !== 'NONE') {
          const entryFill = historicalExecutionKernel.getEntryFill({
            side: result.signal,
            candle: nextCandle,
            costModel: scenarioConfig.costModel,
            instrument: tradingInstrument,
            spreadMultiplier: scenarioConfig.spreadMultiplier,
            slippageMultiplier: scenarioConfig.slippageMultiplier,
          });
          if (!entryFill) continue;
          const entryPrice = entryFill.price;
          const sl = Number(result.sl);
          const tp = Number(result.tp);
          if (!Number.isFinite(sl) || !Number.isFinite(tp)
            || (result.signal === 'BUY' ? !(sl < entryPrice && entryPrice < tp) : !(tp < entryPrice && entryPrice < sl))) continue;
          const slDistance = Math.abs(entryPrice - result.sl);
          const lotSize = instrumentValuation.calculateLotSize({
            entryPrice,
            slPrice: result.sl,
            balance,
            riskPercent: tradingInstrument.riskParams.riskPercent,
            instrument: tradingInstrument,
          });
          if (!(lotSize > 0) || !Number.isFinite(lotSize)) continue;

          const currentAtr = ind.atr && ind.atr.length > 0 ? ind.atr[ind.atr.length - 1] : 0;
          const signalTime = result.entryCandleTime || result.setupCandleTime || currentCandle.time;
          const gate = coreExecutionPolicy.evaluate({ signal: result, policy: effectiveExecutionPolicy,
            candleTime: currentCandle.time, timeframe, lastTradeByType, lastLossTrade });
          const executionScore = gate.executionScore;
          if (!gate.allowed) {
            if (strategyType === 'VolumeFlowHybrid' && gate.reason === 'EXECUTION_SCORE_TOO_LOW') {
              this._recordVolumeFlowHybridFilter(volumeFlowHybridFilterStats, {
                ...result,
                signal: 'NONE',
                status: 'FILTERED',
                filterReason: `Execution score too low: ${executionScore.score.toFixed(2)} < ${effectiveExecutionPolicy.minExecutionScore}`,
              });
            }
            continue;
          }
          const plannedRiskAmount = parseFloat(
            instrumentValuation.calculatePlannedRiskAmount({
              entryPrice,
              slPrice: result.sl,
              lotSize,
              instrument: tradingInstrument,
            }).toFixed(4)
          );
          const targetRMultiple = slDistance > 0
            ? parseFloat((Math.abs(result.tp - entryPrice) / slDistance).toFixed(4))
            : null;
          const positionExitPlan = this._resolveBacktestExitPlan(result, effectiveBreakeven);

          pendingEntry = {
            id: trades.length + 1,
            symbol,
            strategy: strategyType,
            strategyInstanceId: strategyInstance?._id || null,
            type: result.signal,
            side: result.signal,
            entryPrice,
            entryTime: nextCandle.time,
            entryIndex: nextCandleIndex,
            sl: result.sl,
            originalSl: result.sl,
            tp: result.tp,
            currentSl: result.sl,
            breakevenActivated: false,
            trailingActivated: false,
            breakevenPhase: null,
            lotSize,
            originalLotSize: lotSize,
            partialFills: [],
            realizedPnl: 0,
            atrAtEntry: currentAtr,
            breakevenConfig: effectiveBreakeven,
            exitPlan: positionExitPlan,
            exitPlanSnapshot: JSON.parse(JSON.stringify(positionExitPlan)),
            executionPolicy: effectiveExecutionPolicy,
            executionScore: executionScore.score,
            executionScoreDetails: executionScore.details,
            plannedRiskAmount,
            targetRMultiple,
            maxFavourablePrice: entryPrice,
            maxAdversePrice: entryPrice,
            structureAnchor: this._resolveBacktestStructureAnchor(result),
            costModel: scenarioConfig.costModel,
            costModelSources,
            executionCost: {
              ...entryFill,
              scenario: scenarioConfig.scenario,
              spreadPrice: entryFill.spreadPrice,
              slippagePrice: entryFill.slippagePrice,
              spreadSource: entryFill.spreadSource,
            },
            indicatorsSnapshot: result.indicatorsSnapshot,
            entryThesisLevels: this._resolveBacktestEntryThesisLevels(result),
            reason: result.reason,
            entryReason: result.entryReason || [result.reason, result.triggerReason].filter(Boolean).join(' | ') || result.reason,
            setupReason: result.setupReason || result.reason || '',
            triggerReason: result.triggerReason || '',
            setupTimeframe: result.setupTimeframe || timeframe,
            entryTimeframe: result.entryTimeframe || null,
            setupCandleTime: result.setupCandleTime || currentCandle.time,
            entryCandleTime: result.entryCandleTime || signalTime,
            managementEvents: [],
            directionControlEvents: [],
            directionControl: null,
          };
        }
      }

      if (tradeStartMs === null || currentTimeMs >= tradeStartMs) {
        const markCandle = executionBars[executionBars.length - 1] || currentCandle;
        let currentEquity = balance;
        if (openPosition && this._toTimeMs(openPosition.entryTime) < signalReadyTime) {
          currentEquity += this._calculateUnrealizedPnl(openPosition, markCandle, tradingInstrument, {
            ...scenarioConfig,
          });
        }
        equity = currentEquity;
        equityCurve.push({ time: markCandle.time, equity: currentEquity });
      }

      if (!openPosition && pendingEntry) {
        openPosition = pendingEntry;
      }
    }

    if (openPosition) {
      const lastCandle = lowerTfCandles && tradingInstrument.entryTimeframe && executionCursor > 0
        ? lowerTfCandles[executionCursor - 1]
        : candles[candles.length - 1];
      this._updateDirectionControlPostTriggerExcursion(openPosition, lastCandle);
      const exitFill = historicalExecutionKernel.getMarketExitFill({ position: openPosition, candle: lastCandle,
        priceField: 'close', instrument: tradingInstrument, costModel: scenarioConfig.costModel,
        spreadMultiplier: scenarioConfig.spreadMultiplier, slippageMultiplier: scenarioConfig.slippageMultiplier });
      const trade = this._closeTrade(openPosition, exitFill.price, 'END_OF_DATA', lastCandle.time, tradingInstrument, exitFill);
      balance += trade.settlementPnl;
      trades.push(trade);
      recordClosedTrade(trade);
      equityCurve.push({ time: lastCandle.time, equity: balance });
    }

    equity = balance;
    const summary = this._generateSummary(trades, initialBalance, balance, equityCurve);
    const monthlyBreakdown = this._generateMonthlyBreakdown(trades);
    const volumeFlowHybridBreakdown = strategyType === 'VolumeFlowHybrid'
      ? this._generateVolumeFlowHybridBreakdown(trades, symbol, volumeFlowHybridFilterStats)
      : null;
    const resolvedPreset = parameterPresetResolution || {
      preset: parameterPreset || 'default',
      fallbackUsed: false,
      resolvedFrom: strategyParams && Object.keys(strategyParams).length > 0 ? 'runtime_overrides' : 'instance',
      optimizerHistoryId: null,
      optimizerCompletedAt: null,
      optimizerTimeframe: null,
      optimizerOptimizeFor: null,
    };
    const chartStartedAt = Date.now();
    const chartData = includeChartData
      ? backtestChartService.buildChartData({
          symbol,
          strategyType,
          timeframe,
          candles,
          indicators: fullIndicators,
          resolvedParams,
          tradeStartTime: tradeStartTime || candles[warmupPeriod]?.time || '',
          tradeEndTime: tradeEndTime || candles[candles.length - 1]?.time || '',
          trades,
          volumeFeatureSeries: fullVolumeFeatureSeries,
        })
      : null;

    const simulationContract = {
      version: simulationContractVersion || historicalExecutionKernel.SIMULATION_CONTRACT_VERSION,
      closedRoleTiming: 'role_close_lte_signal_close_v1',
      slippageContractVersion: historicalExecutionKernel.SLIPPAGE_CONTRACT_VERSION,
      entryDelayBars: effectiveEntryDelayBars,
      executionTimeframe: lowerTfCandles && tradingInstrument.entryTimeframe ? tradingInstrument.entryTimeframe : timeframe,
      management: coreManagement.CONTRACT,
      entryPolicy: coreExecutionPolicy.VERSION,
    };
    const identityResult = researchIdentityService.buildResearchIdentity({
      source: 'core',
      strategyType,
      parameters: resolvedParams,
      dataSnapshot,
      timeframes: {
        primary: timeframe,
        higher: tradingInstrument.higherTimeframe || null,
        entry: tradingInstrument.entryTimeframe || null,
      },
      costContract: { scenario: scenarioConfig.scenario, costModel: scenarioConfig.costModel },
      instrumentContract: {
        symbol: tradingInstrument.symbol,
        pipSize: tradingInstrument.pipSize,
        pipValue: tradingInstrument.pipValue,
        contractSize: tradingInstrument.contractSize,
        minLot: tradingInstrument.minLot,
        lotStep: tradingInstrument.lotStep,
      },
      riskContract: { initialBalance, tradeStartTime, tradeEndTime, breakeven: effectiveBreakeven,
        directionControl: effectiveDirectionControl, executionPolicy: effectiveExecutionPolicy },
      simulationContract,
      timeContract,
    });

    const output = {
      symbol,
      strategy: strategyType,
      timeframe,
      period: {
        start: tradeStartTime || candles[warmupPeriod]?.time || '',
        end: tradeEndTime || candles[candles.length - 1]?.time || '',
      },
      parameters: resolvedParams,
      parameterPreset: resolvedPreset.preset || 'default',
      parameterPresetResolution: resolvedPreset,
      parameterSource: {
        hasStoredParameters: Boolean(storedStrategyParameters && Object.keys(storedStrategyParameters).length > 0),
        hasRuntimeOverrides: Boolean(strategyParams && Object.keys(strategyParams).length > 0),
        preset: resolvedPreset.preset || 'default',
        resolvedFrom: resolvedPreset.resolvedFrom || 'instance',
        fallbackUsed: Boolean(resolvedPreset.fallbackUsed),
        optimizerHistoryId: resolvedPreset.optimizerHistoryId || null,
        optimizerCompletedAt: resolvedPreset.optimizerCompletedAt || null,
        optimizerTimeframe: resolvedPreset.optimizerTimeframe || null,
        optimizerOptimizeFor: resolvedPreset.optimizerOptimizeFor || null,
      },
      breakevenConfigUsed: effectiveBreakeven,
      directionControlConfigUsed: effectiveDirectionControl,
      executionPolicyUsed: effectiveExecutionPolicy,
      costModelUsed: {
        costModel: scenarioConfig.costModel,
        sources: costModelSources,
        scenario: scenarioConfig.scenario,
        spreadMultiplier: scenarioConfig.spreadMultiplier,
        slippageMultiplier: scenarioConfig.slippageMultiplier,
        commissionMultiplier: scenarioConfig.commissionMultiplier,
        entryDelayBars: effectiveEntryDelayBars,
      },
      summary,
      monthlyBreakdown,
      volumeFlowHybridBreakdown,
      trades,
      equityCurve,
      chartData,
      initialBalance,
      finalBalance: balance,
      finalEquity: equity,
      validity,
      dataSnapshot,
      simulationContract,
      timeContract,
      researchIdentity: identityResult.researchIdentity,
      ...(researchIdentity ? { requestedResearchIdentity: researchIdentity } : {}),
      identityInputs: identityResult.identityInputs,
      performance: {
        ...(performance || {}),
        chartMs: includeChartData ? Date.now() - chartStartedAt : 0,
        candleCount: candles.length + (higherTfCandles?.length || 0) + (lowerTfCandles?.length || 0),
        peakMemoryEstimateBytes: process.memoryUsage().heapUsed,
      },
    };

    if (includeCostScenarios && costScenario === 'baseline') {
      output.costScenarios = [{ name: 'baseline', summary: output.summary, costModelUsed: output.costModelUsed }];
      for (const scenarioName of ['stress', 'severe']) {
        const scenario = historicalExecutionKernel.buildScenarioCostModel(resolvedCostModel, scenarioName);
        const scenarioResult = await this._runSimulation({
          ...params,
          includeChartData: false,
          includeCostScenarios: false,
          costScenario: scenarioName,
          entryDelayBars: scenario.entryDelayBars,
          researchIdentity: null,
        });
        output.costScenarios.push({
          name: scenarioName,
          summary: scenarioResult.summary,
          costModelUsed: scenarioResult.costModelUsed,
          researchIdentity: scenarioResult.researchIdentity,
        });
      }
    } else {
      output.costScenarios = [{ name: costScenario, summary: output.summary, costModelUsed: output.costModelUsed }];
    }

    return output;
  }

  /**
   * Run a backtest
   */
  async run(params) {
    const totalStartedAt = Date.now();
    const simulationStartedAt = Date.now();
    const result = await this._runSimulation({ ...params, includeCostScenarios: params.includeCostScenarios !== false });
    result.performance = {
      ...(result.performance || {}),
      simulationMs: Date.now() - simulationStartedAt,
    };
    const backtestId = params.backtestId || backtestDetailStore.createBacktestId();
    const persistStartedAt = Date.now();
    const detailRef = await backtestDetailStore.save(backtestId, result);
    const persistedResult = backtestDetailStore.compactRecord(result);
    const saved = await backtestsDb.insert({
      _id: backtestId,
      ...persistedResult,
      detailRef,
      batchJobId: params.batchJobId || null,
      isBatchChild: Boolean(params.batchJobId),
      createdAt: new Date(),
    });
    result.performance.persistMs = Date.now() - persistStartedAt;
    result.performance.totalMs = Date.now() - totalStartedAt;
    if (saved?._id && typeof backtestsDb.update === 'function') {
      await backtestsDb.update({ _id: saved._id }, { $set: { performance: result.performance } }, {}).catch(() => {});
    }
    result.detailRef = detailRef;
    result.backtestId = saved._id || backtestId;
    return result;
  }

  async persistPreparedResult(result, params = {}) {
    const backtestId = params.backtestId || result.backtestId || backtestDetailStore.createBacktestId();
    const detailRef = params.detailRef || result.detailRef || await backtestDetailStore.save(backtestId, result);
    const persistedResult = backtestDetailStore.compactRecord(result);
    const saved = await backtestsDb.insert({
      _id: backtestId,
      ...persistedResult,
      detailRef,
      batchJobId: params.batchJobId || result.batchJobId || null,
      isBatchChild: Boolean(params.batchJobId || result.batchJobId),
      createdAt: result.createdAt || new Date(),
    });
    return { ...persistedResult, detailRef, backtestId: saved?._id || backtestId };
  }

  /**
   * Run a backtest without persisting the result.
   */
  async simulate(params) {
    return this._runSimulation({ ...params, includeCostScenarios: params.includeCostScenarios === true });
  }

  /**
   * Check if SL or TP was hit during a candle
   */
  _checkSlTp(position, candle, options = {}) {
    return historicalExecutionKernel.evaluateBarriers(position, candle, options);
  }

  _calculateUnrealizedPnl(position, candle, instrument, options = {}) {
    const fill = historicalExecutionKernel.getMarketExitFill({ position, candle, instrument,
      priceField: 'close', costModel: position.costModel || {},
      spreadMultiplier: options.spreadMultiplier ?? 1, slippageMultiplier: 0 });
    const grossProfitLoss = instrumentValuation.calculateGrossProfitLoss({ type: position.type,
      entryPrice: position.entryPrice, exitPrice: fill.price, lotSize: position.lotSize, instrument });
    const remaining = coreManagement.leg(position, fill.price, candle.time, position.lotSize, instrument);
    return instrumentValuation.calculateNetProfitLoss({ grossProfitLoss, ...remaining });
  }

  /**
   * Simulate trailing stop within backtest
   */
  _simulateTrailingStop(position, candle, instrument) {
    const currentPrice = position.type === 'BUY' ? candle.high : candle.low;
    const result = breakevenService.calculateExitAdjustment(
      position,
      currentPrice,
      instrument,
      position.exitPlan || null
    );

    if (!result.shouldUpdate) {
      return { updated: false, phase: result.phase };
    }

    return { updated: true, newSl: result.newSl, phase: result.phase };
  }

  _resolveBacktestExitPlan(result = {}, breakevenConfig = null) {
    const basePlan = breakevenService.breakevenConfigToExitPlan(
      breakevenConfig || breakevenService.getDefaultBreakevenConfig()
    );
    if (result.effectiveExitPlan != null || result.exitPlan != null) {
      coreManagement.assertSupportedPlan(result.effectiveExitPlan ?? result.exitPlan);
      return breakevenService.normalizeExitPlan(result.effectiveExitPlan ?? result.exitPlan, { baseConfig: basePlan });
    }
    return basePlan;
  }

  _resolveBacktestStructureAnchor(result = {}) {
    const candidate = result.structureAnchor
      ?? result.indicatorsSnapshot?.structureAnchor
      ?? result.indicatorsSnapshot?.structureLevel;
    const numericCandidate = Number(candidate);
    return Number.isFinite(numericCandidate) && numericCandidate > 0 ? numericCandidate : null;
  }

  _updateBacktestPositionExcursions(position, candle = {}) {
    if (!position || !candle) return;
    const high = Number(candle.high);
    const low = Number(candle.low);
    if (!Number.isFinite(high) || !Number.isFinite(low)) return;

    if (position.type === 'SELL') {
      position.maxFavourablePrice = Number.isFinite(Number(position.maxFavourablePrice))
        ? Math.min(Number(position.maxFavourablePrice), low)
        : low;
      position.maxAdversePrice = Number.isFinite(Number(position.maxAdversePrice))
        ? Math.max(Number(position.maxAdversePrice), high)
        : high;
      return;
    }

    position.maxFavourablePrice = Number.isFinite(Number(position.maxFavourablePrice))
      ? Math.max(Number(position.maxFavourablePrice), high)
      : high;
    position.maxAdversePrice = Number.isFinite(Number(position.maxAdversePrice))
      ? Math.min(Number(position.maxAdversePrice), low)
      : low;
  }

  _markBreakevenState(position, phase) {
    if (!position || !phase) return;
    if (phase === 'breakeven') {
      position.breakevenActivated = true;
      position.breakevenPhase = 'breakeven';
    } else if (phase === 'trailing') {
      position.breakevenActivated = true;
      position.trailingActivated = true;
      position.breakevenPhase = 'trailing';
    }
  }

  _resolveBacktestEntryThesisLevels(result = {}) {
    const snapshot = result.indicatorsSnapshot || {};
    const structureAnchor = this._resolveBacktestStructureAnchor(result);
    return {
      zone_boundary: result.zoneBoundary
        ?? result.zone_boundary
        ?? snapshot.zoneBoundary
        ?? snapshot.zone_boundary
        ?? snapshot.zone,
      pinbar_extreme: result.pinbarExtreme
        ?? result.pinbar_extreme
        ?? snapshot.pinbarExtreme
        ?? snapshot.pinbar_extreme,
      entry_swing: result.entrySwing
        ?? result.entry_swing
        ?? snapshot.entrySwing
        ?? snapshot.entry_swing
        ?? structureAnchor,
    };
  }

  _getLatestIndicatorValue(indicators = {}, key) {
    const value = indicators ? indicators[key] : null;
    if (Array.isArray(value) && value.length > 0) {
      const latest = Number(value[value.length - 1]);
      return Number.isFinite(latest) ? latest : null;
    }
    const numeric = Number(value);
    return Number.isFinite(numeric) ? numeric : null;
  }

  _evaluateBacktestDirectionControlAudit({
    position,
    config,
    candles,
    currentBar,
    currentIndex,
    indicators,
    strategyType,
    strategyInstance,
    symbol,
  }) {
    if (!position || !config || config.enabled !== true) {
      return null;
    }

    this._updateDirectionControlPostTriggerExcursion(position, currentBar);
    const atr = this._getLatestIndicatorValue(indicators, 'atr');
    const result = evaluateDirectionControl({
      config,
      position,
      candles,
      currentBar,
      currentIndex,
      existingState: position.directionControl || null,
      strategyContext: {
        atr,
        symbol,
        strategy: strategyType,
        strategyInstanceId: strategyInstance?._id || position.strategyInstanceId || null,
        entryThesisLevels: position.entryThesisLevels || null,
        currentBarClosed: true,
      },
      serverTime: currentBar?.time || null,
    });

    if (!result || !result.event || !result.statePatch?.directionControl) {
      return result;
    }

    const existingEvents = Array.isArray(position.directionControlEvents)
      ? position.directionControlEvents
      : [];
    if (existingEvents.some((event) => event.eventKey === result.event.eventKey)) {
      return result;
    }

    position.directionControlEvents = [...existingEvents, result.event];
    position.managementEvents = [
      ...(Array.isArray(position.managementEvents) ? position.managementEvents : []),
      result.event,
    ];
    position.directionControl = {
      ...(position.directionControl || {}),
      ...result.statePatch.directionControl,
    };
    position.directionControlTriggerPrice = Number(result.event.currentPrice);
    position.directionControlPostTriggerMfeR = 0;
    position.directionControlPostTriggerMaeR = 0;
    this._updateDirectionControlPostTriggerExcursion(position, currentBar);
    return result;
  }

  _updateDirectionControlPostTriggerExcursion(position, candle = {}) {
    if (!position?.directionControl?.firstTriggered) return;
    const triggerPrice = Number(position.directionControlTriggerPrice);
    const entryPrice = Number(position.entryPrice);
    const stopLoss = Number(position.sl);
    const high = Number(candle.high);
    const low = Number(candle.low);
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
    const favourable = position.type === 'SELL'
      ? (triggerPrice - low) / riskDistance
      : (high - triggerPrice) / riskDistance;
    const adverse = position.type === 'SELL'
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

  _classifyStopExitReason(position) {
    return historicalExecutionKernel.classifyStopExitReason(position);
  }

  _isProtectiveStopTrade(trade) {
    if (!trade) return false;
    if (PROTECTIVE_STOP_REASONS.has(trade.exitReason)) return true;
    if (trade.exitReason === 'TP_HIT') return false;
    return Boolean(trade.breakevenActivated || trade.trailingActivated);
  }

  _classifyTradeOutcome(trade, basis = 'pips') {
    if (!trade) return 'neutral';

    if (this._isProtectiveStopTrade(trade)) {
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
      ? Number(trade.profitLoss)
      : Number(trade.profitPips);
    if (value > 0) return 'win';
    if (value < 0) return 'loss';
    return 'neutral';
  }

  /**
   * Close a trade and calculate P/L
   *
   * Money math is delegated to instrumentValuation so the same gross/net
   * logic applies to backtests, paper, and any live fallback path. Cost
   * fields (commission/swap/fee) are kept in the trade record for future
   * cost-model work — they default to 0 today.
   */
  _closeTrade(position, exitPrice, reason, exitTime, instrument, exitExecution = null) {
    const partialFills = position.partialFills || [];
    const finalLeg = coreManagement.leg(position, exitPrice, exitTime, position.lotSize, instrument);
    const legs = [...partialFills, finalLeg];
    const sum = field => legs.reduce((total, item) => total + Number(item[field] || 0), 0);
    const originalLotSize = position.originalLotSize || position.lotSize;
    const profitPips = legs.reduce((total, item) => total + instrumentValuation.calculateProfitPips({
      type: position.type, entryPrice: position.entryPrice, exitPrice: item.exitPrice, instrument,
    }) * item.lotSize / originalLotSize, 0);
    const grossProfitLoss = sum('grossProfitLoss');
    const commission = sum('commission');
    const swap = sum('swap');
    const fee = sum('fee');
    const profitLoss = sum('profitLoss');
    const realizedRMultiple = Number(position.plannedRiskAmount) > 0
      ? parseFloat((profitLoss / position.plannedRiskAmount).toFixed(4))
      : null;
    const targetRMultipleCaptured = Number.isFinite(realizedRMultiple)
      && Number(position.targetRMultiple) > 0
      ? parseFloat((realizedRMultiple / position.targetRMultiple).toFixed(4))
      : null;

    return {
      id: position.id,
      type: position.type,
      entryTime: position.entryTime,
      entryPrice: position.entryPrice,
      executionCost: position.executionCost || null,
      exitExecution,
      barrierAmbiguous: exitExecution?.ambiguous === true,
      gapExit: exitExecution?.gap === true,
      exitTime,
      exitPrice,
      sl: position.sl,
      tp: position.tp,
      finalSl: position.currentSl,
      lotSize: originalLotSize,
      remainingLotSize: position.lotSize,
      partialFills: JSON.parse(JSON.stringify(partialFills)),
      settlementPnl: finalLeg.profitLoss,
      profitPips: parseFloat(profitPips.toFixed(1)),
      grossProfitLoss: parseFloat(grossProfitLoss.toFixed(2)),
      commission: parseFloat(commission.toFixed(2)),
      swap: parseFloat(swap.toFixed(2)),
      fee: parseFloat(fee.toFixed(2)),
      profitLoss: parseFloat(profitLoss.toFixed(2)),
      overnightDays: finalLeg.overnightDays,
      costModelUsed: position.costModelSources || ['default'],
      plannedRiskAmount: Number(position.plannedRiskAmount) || 0,
      realizedRMultiple,
      targetRMultipleCaptured,
      atrAtEntry: Number(position.atrAtEntry) || null,
      exitPlanSnapshot: position.exitPlanSnapshot || position.exitPlan || null,
      exitPlanAtClose: position.exitPlan || null,
      maxFavourablePrice: position.maxFavourablePrice ?? null,
      maxAdversePrice: position.maxAdversePrice ?? null,
      breakevenActivated: Boolean(position.breakevenActivated),
      trailingActivated: Boolean(position.trailingActivated),
      breakevenPhase: position.breakevenPhase || null,
      managementEvents: Array.isArray(position.managementEvents) ? JSON.parse(JSON.stringify(position.managementEvents)) : [],
      directionControlEvents: Array.isArray(position.directionControlEvents)
        ? JSON.parse(JSON.stringify(position.directionControlEvents))
        : [],
      directionControl: position.directionControl ? JSON.parse(JSON.stringify(position.directionControl)) : null,
      directionControlPostTriggerMfeR: Number.isFinite(Number(position.directionControlPostTriggerMfeR))
        ? parseFloat(Number(position.directionControlPostTriggerMfeR).toFixed(4))
        : null,
      directionControlPostTriggerMaeR: Number.isFinite(Number(position.directionControlPostTriggerMaeR))
        ? parseFloat(Number(position.directionControlPostTriggerMaeR).toFixed(4))
        : null,
      exitReason: reason,
      exitReasonText: backtestChartService.humanizeExitReason(reason),
      reason: position.reason,
      entryReason: position.entryReason || position.reason || '',
      setupReason: position.setupReason || position.reason || '',
      triggerReason: position.triggerReason || '',
      executionScore: position.executionScore ?? null,
      executionScoreDetails: position.executionScoreDetails || null,
      executionPolicy: position.executionPolicy || null,
      setupTimeframe: position.setupTimeframe || null,
      entryTimeframe: position.entryTimeframe || null,
      setupCandleTime: position.setupCandleTime || null,
      entryCandleTime: position.entryCandleTime || null,
      indicatorsAtEntry: position.indicatorsSnapshot,
    };
  }

  /**
   * Generate summary statistics
   */
  _calculateMaxDrawdownFromCurve(equityCurve = [], initialBalance = 0) {
    const points = Array.isArray(equityCurve) ? equityCurve : [];
    const startingEquity = Number(initialBalance) || 0;

    if (points.length === 0 && startingEquity <= 0) {
      return 0;
    }

    let peak = startingEquity > 0
      ? startingEquity
      : Number(points[0] && points[0].equity) || 0;
    let maxDrawdown = 0;

    for (const point of points) {
      const equityValue = Number(point && point.equity);
      if (!Number.isFinite(equityValue)) {
        continue;
      }

      if (equityValue > peak) {
        peak = equityValue;
      }

      if (peak > 0) {
        const drawdown = (peak - equityValue) / peak;
        if (drawdown > maxDrawdown) {
          maxDrawdown = drawdown;
        }
      }
    }

    return maxDrawdown;
  }

  _generateSummary(trades, initialBalance, finalBalance, equityCurve = null) {
    if (trades.length === 0) {
      const emptySummary = {
        totalTrades: 0, winningTrades: 0, losingTrades: 0, winRate: 0,
        profitFactor: 0, grossProfitMoney: 0, grossLossMoney: 0,
        totalProfitPips: 0, totalLossPips: 0, netProfitPips: 0,
        netProfitMoney: 0, returnPercent: 0, averageWinPips: 0, averageLossPips: 0,
        maxConsecutiveWins: 0, maxConsecutiveLosses: 0, maxDrawdownPercent: 0,
        neutralTrades: 0, neutralRate: 0, decisiveTrades: 0, lossRate: 0,
        sharpeRatio: 0, averageHoldingPeriodHours: 0,
        totalCommission: 0, totalSwap: 0, totalFees: 0, totalTradingCosts: 0,
        grossNetDifference: 0, netWinningTrades: 0, netLosingTrades: 0,
        netWinRate: 0, netProfitFactor: 0, netGrossProfitMoney: 0,
        netGrossLossMoney: 0, averageNetTradeMoney: 0,
        netNeutralTrades: 0, netDecisiveTrades: 0,
        breakevenExitTrades: 0, breakevenExitRate: 0,
        breakevenTriggeredTrades: 0, breakevenTriggerRate: 0,
        requiredBreakevenWinRate: 0,
        averageWinMoney: 0, averageLossMoney: 0, payoffRatio: 0, expectancyPerTrade: 0,
        avgRealizedR: 0, medianRealizedR: 0,
        profitConcentrationTop1: 0, profitConcentrationTop3: 0, profitConcentrationTop5: 0,
        returnToDrawdown: 0,
      };
      return {
        ...emptySummary,
        directionControl: buildDirectionControlSummary([]),
        ...calculateBacktestRobustScore(emptySummary),
      };
    }

    const outcomes = trades.map((trade) => this._classifyTradeOutcome(trade, 'pips'));
    const netOutcomes = trades.map((trade) => this._classifyTradeOutcome(trade, 'net'));
    const winners = trades.filter((_, index) => outcomes[index] === 'win');
    const losers = trades.filter((_, index) => outcomes[index] === 'loss');
    const neutralTrades = trades.filter((_, index) => outcomes[index] === 'neutral');
    const decisiveTrades = winners.length + losers.length;
    const totalProfitPips = winners.reduce((sum, trade) => sum + trade.profitPips, 0);
    const totalLossPips = losers.reduce((sum, trade) => sum + trade.profitPips, 0);
    const netProfitPips = trades.reduce((sum, trade) => sum + (Number(trade.profitPips) || 0), 0);
    const tradeGross = (trade) => {
      const gross = Number(trade.grossProfitLoss);
      return Number.isFinite(gross) ? gross : Number(trade.profitLoss) || 0;
    };
    const tradeNet = (trade) => Number(trade.profitLoss) || 0;
    // Gross PF uses pre-cost grossProfitLoss so the metric stays comparable
    // across runs with and without a cost model. Net impact is exposed
    // separately via netProfitFactor/netWinRate + grossNetDifference.
    const grossWinners = trades.filter((t) => tradeGross(t) > 0);
    const grossLosers = trades.filter((t) => tradeGross(t) <= 0);
    const totalProfitMoney = grossWinners.reduce((sum, trade) => sum + tradeGross(trade), 0);
    const totalLossMoney = grossLosers.reduce((sum, trade) => sum + Math.abs(tradeGross(trade)), 0);
    const netMoneyWinners = trades.filter((t) => tradeNet(t) > 0);
    const netMoneyLosers = trades.filter((t) => tradeNet(t) < 0);
    const netWinners = trades.filter((_, index) => netOutcomes[index] === 'win');
    const netLosers = trades.filter((_, index) => netOutcomes[index] === 'loss');
    const netNeutralTrades = trades.filter((_, index) => netOutcomes[index] === 'neutral');
    const netDecisiveTrades = netWinners.length + netLosers.length;
    const netGrossProfitMoney = netMoneyWinners.reduce((sum, trade) => sum + tradeNet(trade), 0);
    const netGrossLossMoney = netMoneyLosers.reduce((sum, trade) => sum + Math.abs(tradeNet(trade)), 0);
    const breakevenExitTrades = trades.filter((trade) => (
      trade.exitReason === 'BREAKEVEN_SL_HIT' || trade.exitReason === 'BREAKEVEN'
    )).length;
    const breakevenTriggeredTrades = trades.filter((trade) => {
      return Boolean(trade.breakevenActivated || trade.trailingActivated)
        || PROTECTIVE_STOP_REASONS.has(trade.exitReason);
    }).length;
    const decisiveNetWinners = trades.filter((trade, index) => netOutcomes[index] === 'win' && tradeNet(trade) > 0);
    const decisiveNetLosers = trades.filter((trade, index) => netOutcomes[index] === 'loss' && tradeNet(trade) < 0);
    const decisiveNetProfitMoney = decisiveNetWinners.reduce((sum, trade) => sum + tradeNet(trade), 0);
    const decisiveNetLossMoney = decisiveNetLosers.reduce((sum, trade) => sum + Math.abs(tradeNet(trade)), 0);
    const avgNetWinMoney = decisiveNetWinners.length > 0 ? decisiveNetProfitMoney / decisiveNetWinners.length : 0;
    const avgNetLossMoney = decisiveNetLosers.length > 0 ? decisiveNetLossMoney / decisiveNetLosers.length : 0;
    let requiredBreakevenWinRate = 0;
    if (avgNetWinMoney > 0 && avgNetLossMoney > 0) {
      requiredBreakevenWinRate = avgNetLossMoney / (avgNetWinMoney + avgNetLossMoney);
    } else if (avgNetWinMoney <= 0 && avgNetLossMoney > 0) {
      requiredBreakevenWinRate = 1;
    }

    let maxConsWins = 0;
    let maxConsLosses = 0;
    let consWins = 0;
    let consLosses = 0;
    for (const trade of trades) {
      const outcome = this._classifyTradeOutcome(trade, 'pips');
      if (outcome === 'win') {
        consWins++;
        consLosses = 0;
      } else if (outcome === 'loss') {
        consLosses++;
        consWins = 0;
      } else {
        consWins = 0;
        consLosses = 0;
      }
      maxConsWins = Math.max(maxConsWins, consWins);
      maxConsLosses = Math.max(maxConsLosses, consLosses);
    }

    const maxDD = this._calculateMaxDrawdownFromCurve(equityCurve, initialBalance);

    const returns = trades.map((trade) => trade.profitLoss / initialBalance);
    const avgReturn = returns.reduce((sum, value) => sum + value, 0) / returns.length;
    const stdReturn = Math.sqrt(
      returns.reduce((sum, value) => sum + Math.pow(value - avgReturn, 2), 0) / returns.length
    );
    const sharpe = stdReturn > 0 ? (avgReturn / stdReturn) * Math.sqrt(252) : 0;

    let totalHours = 0;
    let holdingCount = 0;
    for (const trade of trades) {
      if (trade.entryTime && trade.exitTime) {
        const diff = new Date(trade.exitTime) - new Date(trade.entryTime);
        totalHours += diff / (1000 * 60 * 60);
        holdingCount++;
      }
    }

    const costs = backtestCostModel.summarizeCosts(trades);
    const grossNet = totalProfitMoney - totalLossMoney;
    const netProfitMoney = parseFloat((finalBalance - initialBalance).toFixed(2));
    const netProfitFactor = netGrossLossMoney > 0
      ? parseFloat((netGrossProfitMoney / netGrossLossMoney).toFixed(2))
      : netGrossProfitMoney > 0 ? 999 : 0;
    const averageWinMoney = netMoneyWinners.length > 0 ? netGrossProfitMoney / netMoneyWinners.length : 0;
    const averageLossMoney = netMoneyLosers.length > 0 ? -(netGrossLossMoney / netMoneyLosers.length) : 0;
    const payoffRatio = Math.abs(averageLossMoney) > 0
      ? averageWinMoney / Math.abs(averageLossMoney)
      : averageWinMoney > 0 ? 999 : 0;
    const positiveNetProfits = trades
      .map((trade) => tradeNet(trade))
      .filter((value) => value > 0)
      .sort((a, b) => b - a);
    const concentrationBase = netProfitMoney > 0 ? netProfitMoney : 0;
    const topProfit = (count) => positiveNetProfits
      .slice(0, count)
      .reduce((sum, value) => sum + value, 0);
    const realizedRValues = trades
      .map((trade) => Number(trade.realizedRMultiple))
      .filter((value) => Number.isFinite(value))
      .sort((a, b) => a - b);
    const realizedRCount = realizedRValues.length;
    const avgRealizedR = realizedRCount > 0
      ? realizedRValues.reduce((sum, value) => sum + value, 0) / realizedRCount
      : 0;
    const medianRealizedR = realizedRCount > 0
      ? (
          realizedRCount % 2 === 1
            ? realizedRValues[Math.floor(realizedRCount / 2)]
            : (realizedRValues[(realizedRCount / 2) - 1] + realizedRValues[realizedRCount / 2]) / 2
        )
      : 0;
    const returnPercent = parseFloat(((finalBalance - initialBalance) / initialBalance * 100).toFixed(2));
    const maxDrawdownPercent = parseFloat((maxDD * 100).toFixed(2));
    const returnToDrawdown = maxDrawdownPercent > 0
      ? returnPercent / maxDrawdownPercent
      : returnPercent > 0 ? 5 : 0;

    const summary = {
      totalTrades: trades.length,
      winningTrades: winners.length,
      losingTrades: losers.length,
      neutralTrades: neutralTrades.length,
      decisiveTrades,
      winRate: decisiveTrades > 0 ? parseFloat((winners.length / decisiveTrades).toFixed(4)) : 0,
      lossRate: decisiveTrades > 0 ? parseFloat((losers.length / decisiveTrades).toFixed(4)) : 0,
      neutralRate: parseFloat((neutralTrades.length / trades.length).toFixed(4)),
      profitFactor: totalLossMoney > 0 ? parseFloat((totalProfitMoney / totalLossMoney).toFixed(2)) : totalProfitMoney > 0 ? 999 : 0,
      // grossProfitMoney/grossLossMoney are kept alongside profitFactor so
      // portfolio-level aggregation can compute true PF across many runs
      // without averaging each run's individual PF.
      grossProfitMoney: parseFloat(totalProfitMoney.toFixed(2)),
      grossLossMoney: parseFloat(totalLossMoney.toFixed(2)),
      netWinningTrades: netWinners.length,
      netLosingTrades: netLosers.length,
      netNeutralTrades: netNeutralTrades.length,
      netDecisiveTrades,
      netWinRate: netDecisiveTrades > 0 ? parseFloat((netWinners.length / netDecisiveTrades).toFixed(4)) : 0,
      netProfitFactor,
      netGrossProfitMoney: parseFloat(netGrossProfitMoney.toFixed(2)),
      netGrossLossMoney: parseFloat(netGrossLossMoney.toFixed(2)),
      breakevenExitTrades,
      breakevenExitRate: parseFloat((breakevenExitTrades / trades.length).toFixed(4)),
      breakevenTriggeredTrades,
      breakevenTriggerRate: parseFloat((breakevenTriggeredTrades / trades.length).toFixed(4)),
      requiredBreakevenWinRate: parseFloat(requiredBreakevenWinRate.toFixed(4)),
      totalProfitPips: parseFloat(totalProfitPips.toFixed(1)),
      totalLossPips: parseFloat(totalLossPips.toFixed(1)),
      netProfitPips: parseFloat(netProfitPips.toFixed(1)),
      netProfitMoney,
      returnPercent,
      averageNetTradeMoney: trades.length > 0 ? parseFloat((netProfitMoney / trades.length).toFixed(2)) : 0,
      averageWinMoney: parseFloat(averageWinMoney.toFixed(2)),
      averageLossMoney: parseFloat(averageLossMoney.toFixed(2)),
      payoffRatio: parseFloat(payoffRatio.toFixed(4)),
      expectancyPerTrade: trades.length > 0 ? parseFloat((netProfitMoney / trades.length).toFixed(2)) : 0,
      averageWinPips: winners.length > 0 ? parseFloat((totalProfitPips / winners.length).toFixed(1)) : 0,
      averageLossPips: losers.length > 0 ? parseFloat((totalLossPips / losers.length).toFixed(1)) : 0,
      maxConsecutiveWins: maxConsWins,
      maxConsecutiveLosses: maxConsLosses,
      maxDrawdownPercent,
      returnToDrawdown: parseFloat(returnToDrawdown.toFixed(4)),
      avgRealizedR: parseFloat(avgRealizedR.toFixed(4)),
      medianRealizedR: parseFloat(medianRealizedR.toFixed(4)),
      profitConcentrationTop1: concentrationBase > 0
        ? parseFloat(Math.min(topProfit(1) / concentrationBase, 1).toFixed(4))
        : 0,
      profitConcentrationTop3: concentrationBase > 0
        ? parseFloat(Math.min(topProfit(3) / concentrationBase, 1).toFixed(4))
        : 0,
      profitConcentrationTop5: concentrationBase > 0
        ? parseFloat(Math.min(topProfit(5) / concentrationBase, 1).toFixed(4))
        : 0,
      sharpeRatio: parseFloat(sharpe.toFixed(2)),
      averageHoldingPeriodHours: holdingCount > 0 ? parseFloat((totalHours / holdingCount).toFixed(1)) : 0,
      totalCommission: parseFloat(costs.totalCommission.toFixed(2)),
      totalSwap: parseFloat(costs.totalSwap.toFixed(2)),
      totalFees: parseFloat(costs.totalFees.toFixed(2)),
      totalTradingCosts: parseFloat(costs.totalTradingCosts.toFixed(2)),
      // grossNetDifference = (gross gain - gross loss) - net P&L. With cost
      // model active this equals -totalTradingCosts; with no costs it's 0.
      grossNetDifference: parseFloat((grossNet - netProfitMoney).toFixed(2)),
      directionControl: buildDirectionControlSummary(trades),
    };

    return {
      ...summary,
      ...calculateBacktestRobustScore(summary),
    };
  }

  _recordVolumeFlowHybridFilter(stats, result = {}) {
    if (!stats) return;
    const snapshot = result.indicatorsSnapshot || {};
    const reason = result.filterReason || result.reason || result.status || 'NO_SETUP';
    if (!stats[reason]) {
      stats[reason] = {
        totalSignals: 0,
        module: snapshot.module || null,
        session: snapshot.sessionName || null,
        status: result.status || null,
      };
    }
    stats[reason].totalSignals += 1;
  }

  _generateVolumeFlowHybridBreakdown(trades = [], symbol = null, filterStats = {}) {
    const categorizeFilterReason = (reason) => {
      const text = String(reason || '').toLowerCase();
      if (text.includes('session') || text.includes('rollover') || text.includes('asia') || text.includes('london') || text.includes('new york')) {
        return 'session';
      }
      if (text.includes('news')) return 'news';
      if (text.includes('spread')) return 'spread';
      if (text.includes('execution score')) return 'execution';
      if (text.includes('module disabled')) return 'module';
      if (text.includes('correlation') || text.includes('exposure')) return 'exposure';
      if (
        text.includes('structure')
        || text.includes('vwap')
        || text.includes('confidence')
        || text.includes('delta')
        || text.includes('doji')
        || text.includes('body')
        || text.includes('rvol')
        || text.includes('wick')
        || text.includes('trend')
      ) {
        return 'setup_quality';
      }
      return 'other';
    };

    const summarizeFilterImpact = (stats = {}) => {
      const impact = {};
      Object.entries(stats || {}).forEach(([reason, details]) => {
        const category = categorizeFilterReason(reason);
        if (!impact[category]) {
          impact[category] = {
            totalSignals: 0,
            reasons: {},
          };
        }
        const totalSignals = Number(details?.totalSignals) || 0;
        impact[category].totalSignals += totalSignals;
        impact[category].reasons[reason] = {
          totalSignals,
          module: details?.module || null,
          session: details?.session || null,
          status: details?.status || null,
        };
      });
      return impact;
    };

    const hasPartialEvent = (trade) => (Array.isArray(trade?.managementEvents) ? trade.managementEvents : [])
      .some((event) => String(event?.type || event?.action || event?.reason || '').toUpperCase().includes('PARTIAL'));

    const hasDirectionControlTrigger = (trade) => Boolean(
      trade?.directionControl?.firstTriggered
      || (Array.isArray(trade?.directionControlEvents) && trade.directionControlEvents.length > 0)
    );

    const isStopExit = (reason) => (
      reason === 'INITIAL_SL_HIT'
      || PROTECTIVE_STOP_REASONS.has(reason)
      || String(reason || '').includes('SL')
    );

    const summarizeManagement = (groupTrades = []) => {
      const totalTrades = groupTrades.length;
      const breakevenExitTrades = groupTrades.filter((trade) => trade.exitReason === 'BREAKEVEN_SL_HIT' || trade.exitReason === 'BREAKEVEN').length;
      const trailingExitTrades = groupTrades.filter((trade) => trade.exitReason === 'TRAILING_SL_HIT' || trade.exitReason === 'TRAILING_STOP').length;
      const breakevenTriggeredTrades = groupTrades.filter((trade) => Boolean(trade.breakevenActivated || trade.trailingActivated)).length;
      const trailingTriggeredTrades = groupTrades.filter((trade) => Boolean(trade.trailingActivated)).length;
      const partialCloseTrades = groupTrades.filter(hasPartialEvent).length;
      const configuredPartialPlanTrades = groupTrades.filter((trade) => Array.isArray(trade.exitPlanSnapshot?.partials) && trade.exitPlanSnapshot.partials.length > 0).length;
      const configuredTimeExitTrades = groupTrades.filter((trade) => Boolean(trade.exitPlanSnapshot?.timeExit)).length;
      const maxHoldingExitTrades = groupTrades.filter((trade) => String(trade.exitReason || '').includes('MAX_HOLD')).length;
      const directionControlTriggeredTrades = groupTrades.filter(hasDirectionControlTrigger).length;
      const directionControlThenHitTp = groupTrades.filter((trade) => hasDirectionControlTrigger(trade) && trade.exitReason === 'TP_HIT').length;
      const directionControlThenHitSl = groupTrades.filter((trade) => hasDirectionControlTrigger(trade) && isStopExit(trade.exitReason)).length;
      const directionControlThenOther = Math.max(0, directionControlTriggeredTrades - directionControlThenHitTp - directionControlThenHitSl);

      return {
        totalTrades,
        breakevenExitTrades,
        breakevenTriggeredTrades,
        breakevenTriggerRate: totalTrades > 0 ? parseFloat((breakevenTriggeredTrades / totalTrades).toFixed(4)) : 0,
        trailingExitTrades,
        trailingTriggeredTrades,
        partialCloseTrades,
        configuredPartialPlanTrades,
        partialCloseSimulationStatus: configuredPartialPlanTrades > 0 && partialCloseTrades === 0
          ? 'not_simulated_or_not_triggered'
          : 'observed_or_not_configured',
        configuredTimeExitTrades,
        maxHoldingExitTrades,
        maxHoldingSimulationStatus: configuredTimeExitTrades > 0 && maxHoldingExitTrades === 0
          ? 'not_simulated_or_not_triggered'
          : 'observed_or_not_configured',
        directionControlTriggeredTrades,
        directionControlThenHitTp,
        directionControlThenHitSl,
        directionControlThenOther,
        directionControlTpRateAfterTrigger: directionControlTriggeredTrades > 0
          ? parseFloat((directionControlThenHitTp / directionControlTriggeredTrades).toFixed(4))
          : 0,
        directionControlSlRateAfterTrigger: directionControlTriggeredTrades > 0
          ? parseFloat((directionControlThenHitSl / directionControlTriggeredTrades).toFixed(4))
          : 0,
        bePostExitTpReachStatus: breakevenExitTrades > 0
          ? 'requires_post_exit_candle_capture'
          : 'not_applicable',
      };
    };

    const emptyBuckets = () => ({
      module: {},
      symbol: {},
      session: {},
      direction: {},
      filterReason: {},
    });

    if (!Array.isArray(trades) || trades.length === 0) {
      return {
        ...emptyBuckets(),
        filterReason: filterStats || {},
        filterImpact: summarizeFilterImpact(filterStats || {}),
        management: summarizeManagement([]),
      };
    }

    const buckets = emptyBuckets();
    const addToBucket = (bucket, key, trade) => {
      const bucketKey = key || 'UNKNOWN';
      if (!bucket[bucketKey]) bucket[bucketKey] = [];
      bucket[bucketKey].push(trade);
    };

    for (const trade of trades) {
      const snapshot = trade.indicatorsAtEntry || {};
      addToBucket(buckets.module, snapshot.module, trade);
      addToBucket(buckets.symbol, symbol || snapshot.symbol, trade);
      addToBucket(buckets.session, snapshot.sessionName, trade);
      addToBucket(buckets.direction, trade.type, trade);
    }

    const summarizeGroup = (groupTrades) => {
      const totalTrades = groupTrades.length;
      const netPnl = groupTrades.reduce((sum, trade) => sum + (Number(trade.profitLoss) || 0), 0);
      const winners = groupTrades.filter((trade) => (Number(trade.profitLoss) || 0) > 0);
      const losers = groupTrades.filter((trade) => (Number(trade.profitLoss) || 0) < 0);
      const grossWin = winners.reduce((sum, trade) => sum + (Number(trade.profitLoss) || 0), 0);
      const grossLoss = Math.abs(losers.reduce((sum, trade) => sum + (Number(trade.profitLoss) || 0), 0));
      const averageR = groupTrades.reduce((sum, trade) => sum + (Number(trade.realizedRMultiple) || 0), 0) / totalTrades;
      let equity = 0;
      let peak = 0;
      let maxDrawdown = 0;
      let currentLosses = 0;
      let maxConsecutiveLosses = 0;
      let holdingMinutes = 0;
      let holdingCount = 0;

      for (const trade of groupTrades) {
        const pnl = Number(trade.profitLoss) || 0;
        equity += pnl;
        peak = Math.max(peak, equity);
        maxDrawdown = Math.max(maxDrawdown, peak - equity);
        if (pnl < 0) {
          currentLosses += 1;
          maxConsecutiveLosses = Math.max(maxConsecutiveLosses, currentLosses);
        } else {
          currentLosses = 0;
        }
        const entryMs = trade.entryTime ? new Date(trade.entryTime).getTime() : null;
        const exitMs = trade.exitTime ? new Date(trade.exitTime).getTime() : null;
        if (Number.isFinite(entryMs) && Number.isFinite(exitMs) && exitMs >= entryMs) {
          holdingMinutes += (exitMs - entryMs) / 60000;
          holdingCount += 1;
        }
      }

      return {
        totalTrades,
        winRate: totalTrades > 0 ? parseFloat((winners.length / totalTrades).toFixed(4)) : 0,
        netPnl: parseFloat(netPnl.toFixed(2)),
        averageR: parseFloat(averageR.toFixed(4)),
        maxDrawdown: parseFloat(maxDrawdown.toFixed(2)),
        maxConsecutiveLosses,
        averageHoldingTimeMinutes: holdingCount > 0 ? parseFloat((holdingMinutes / holdingCount).toFixed(2)) : 0,
        profitFactor: grossLoss > 0 ? parseFloat((grossWin / grossLoss).toFixed(4)) : grossWin > 0 ? 999 : 0,
        expectancyPerTrade: totalTrades > 0 ? parseFloat((netPnl / totalTrades).toFixed(2)) : 0,
      };
    };

    const summarizeBuckets = (bucket) => Object.fromEntries(
      Object.entries(bucket).map(([key, groupTrades]) => [key, summarizeGroup(groupTrades)])
    );

    return {
      module: summarizeBuckets(buckets.module),
      symbol: summarizeBuckets(buckets.symbol),
      session: summarizeBuckets(buckets.session),
      direction: summarizeBuckets(buckets.direction),
      filterReason: filterStats || buckets.filterReason,
      filterImpact: summarizeFilterImpact(filterStats || buckets.filterReason),
      management: summarizeManagement(trades),
      managementByModule: Object.fromEntries(
        Object.entries(buckets.module).map(([key, groupTrades]) => [key, summarizeManagement(groupTrades)])
      ),
    };
  }

  /**
   * Generate monthly performance breakdown
   */
  _generateMonthlyBreakdown(trades) {
    const months = {};

    for (const trade of trades) {
      const month = trade.exitTime ? trade.exitTime.substring(0, 7) : trade.entryTime.substring(0, 7);
      if (!months[month]) {
        months[month] = { month, trades: 0, wins: 0, netPips: 0, netMoney: 0 };
      }
      months[month].trades++;
      if (this._classifyTradeOutcome(trade, 'pips') === 'win') months[month].wins++;
      months[month].netPips += trade.profitPips;
      months[month].netMoney += trade.profitLoss;
    }

    return Object.values(months).map((month) => ({
      month: month.month,
      trades: month.trades,
      winRate: month.trades > 0 ? parseFloat((month.wins / month.trades).toFixed(2)) : 0,
      netPips: parseFloat(month.netPips.toFixed(1)),
      netMoney: parseFloat(month.netMoney.toFixed(2)),
    })).sort((a, b) => a.month.localeCompare(b.month));
  }

  async getResults(limit = 50, options = {}) {
    const query = options.includeBatchChildren ? {} : { isBatchChild: { $ne: true } };
    const safeLimit = Math.max(1, Number(limit) || 50);
    const safeSkip = Math.max(0, Number(options.skip) || 0);
    const results = await backtestsDb.find(query)
      .sort({ createdAt: -1, _id: -1 })
      .skip(safeSkip)
      .limit(safeLimit);
    return results.map((result) => backtestRecordMetadataService.decorate({
      _id: result._id,
      symbol: result.symbol,
      strategy: result.strategy,
      timeframe: result.timeframe,
      period: result.period,
      parameters: result.parameters,
      parameterSource: result.parameterSource,
      summary: result.summary,
      validity: result.validity || null,
      dataSnapshot: result.dataSnapshot || null,
      simulationContract: result.simulationContract || null,
      timeContract: result.timeContract || null,
      researchIdentity: result.researchIdentity || null,
      costScenarios: result.costScenarios || [],
      performance: result.performance || null,
      createdAt: result.createdAt,
    }));
  }

  async getResultsPage(options = {}) {
    const page = Math.max(1, Math.floor(Number(options.page) || 1));
    const pageSize = Math.min(100, Math.max(1, Math.floor(Number(options.pageSize) || 50)));
    const includeBatchChildren = Boolean(options.includeBatchChildren);
    const query = includeBatchChildren ? {} : { isBatchChild: { $ne: true } };
    const skip = (page - 1) * pageSize;
    const [items, total] = await Promise.all([
      this.getResults(pageSize, { includeBatchChildren, skip }),
      backtestsDb.count(query),
    ]);
    const totalPages = total > 0 ? Math.ceil(total / pageSize) : 0;

    return {
      items,
      pagination: {
        page,
        pageSize,
        total,
        totalPages,
        hasMore: page < totalPages,
      },
    };
  }

  async _buildStoredChart(result, details) {
    if (!result?.dataSnapshot || !Array.isArray(details?.trades)) return null;
    const combinedSnapshotId = result.dataSnapshot.snapshotId || null;
    const primaryRef = Array.isArray(result.dataSnapshot.datasets)
      ? result.dataSnapshot.datasets.find((dataset) => dataset.role === 'primary')
      : null;
    const snapshotId = combinedSnapshotId || primaryRef?.snapshotId || null;
    if (!snapshotId) return null;
    const loaded = await backtestSnapshotService.readDataset(snapshotId, 'primary');
    if (!loaded?.candles?.length) return null;
    return backtestChartService.buildChartData({
      symbol: result.symbol,
      strategyType: result.strategy,
      timeframe: result.timeframe,
      candles: loaded.candles,
      resolvedParams: result.parameters || {},
      tradeStartTime: result.period?.start || null,
      tradeEndTime: result.period?.end || null,
      trades: details.trades,
    });
  }

  async getResult(id, options = {}) {
    let result = await backtestsDb.findOne({ _id: id });
    if (!result) {
      return null;
    }

    let details = await backtestDetailStore.load(id);
    if (!details && (Array.isArray(result.trades) || Array.isArray(result.equityCurve))) {
      details = backtestDetailStore.extractDetails(result, id);
    }
    if (options.includeChart !== false && details && !details.chartData) {
      const chartData = await this._buildStoredChart(result, details).catch(() => null);
      if (chartData) {
        details = { ...details, chartData };
        await backtestDetailStore.save(id, details).catch(() => {});
      }
    }
    result = backtestDetailStore.hydrate(result, details);

    if (
      (result.initialBalance == null || Number.isNaN(Number(result.initialBalance)))
      && result.finalBalance != null
      && result.summary
      && result.summary.netProfitMoney != null
    ) {
      result.initialBalance = Number(result.finalBalance) - Number(result.summary.netProfitMoney);
    }

    if (typeof result.chartData === 'undefined') {
      result.chartData = null;
    }

    return backtestRecordMetadataService.decorate(result);
  }

  async deleteResult(id) {
    const removed = await backtestsDb.remove({ _id: id });
    await backtestDetailStore.remove(id).catch(() => {});
    return removed;
  }
}

const backtestEngine = new BacktestEngine();

module.exports = backtestEngine;
