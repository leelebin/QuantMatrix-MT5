const backtestEngine = require('../services/backtestEngine');
const backtestSnapshotService = require('../services/backtestSnapshotService');
const backtestDataQualityService = require('../services/backtestDataQualityService');
const batchBacktestService = require('../services/batchBacktestService');
const historicalCandleService = require('../services/historicalCandleService');
const researchTaskQueueService = require('../services/researchTaskQueueService');
const strategyEngine = require('../services/strategyEngine');
const websocketService = require('../services/websocketService');
const breakevenService = require('../services/breakevenService');
const Strategy = require('../models/Strategy');
const OptimizerRun = require('../models/OptimizerRun');
const RiskProfile = require('../models/RiskProfile');
const { backtestsDb } = require('../config/db');
const { getStrategyInstance } = require('../services/strategyInstanceService');
const { resolveStrategyParameters } = require('../config/strategyParameters');
const {
  FORCED_TIMEFRAME_OPTIONS,
  getForcedTimeframeExecutionConfig,
  getStrategyExecutionConfig,
  isValidForcedTimeframe,
} = require('../config/strategyExecution');
const { getInstrument, getAllSymbols } = require('../config/instruments');
const {
  clampDateRangeToNow,
  DEFAULT_WARMUP_BARS,
  estimateFetchLimit,
  filterCandlesByRange,
  getWarmupStart,
  normalizeDateRange,
} = require('../utils/candleRange');

const VALID_STRATEGIES = ['TrendFollowing', 'MeanReversion', 'MultiTimeframe', 'Momentum', 'Breakout', 'VolumeFlowHybrid'];
const DEFAULT_BACKTEST_INITIAL_BALANCE = 500;

async function resolveBacktestParameterPreset({ symbol, strategyType, parameterPreset = 'default', runtimeOverrides = null }) {
  const instrument = getInstrument(symbol);
  if (!instrument) {
    const error = new Error(`Invalid symbol: ${symbol}. Available: ${getAllSymbols().join(', ')}`);
    error.statusCode = 400;
    throw error;
  }

  if (!VALID_STRATEGIES.includes(strategyType)) {
    const error = new Error(`Invalid strategy: ${strategyType}. Available: ${VALID_STRATEGIES.join(', ')}`);
    error.statusCode = 400;
    throw error;
  }

  const strategyInstance = await getStrategyInstance(symbol, strategyType);
  const preset = parameterPreset === 'optimized' ? 'optimized' : 'default';
  let runtimeParameters = runtimeOverrides && Object.keys(runtimeOverrides).length > 0
    ? { ...runtimeOverrides }
    : null;
  let resolvedFrom = runtimeParameters ? 'runtime_overrides' : 'instance';
  let fallbackUsed = false;
  let optimizerRecord = null;

  if (!runtimeParameters && preset === 'optimized') {
    optimizerRecord = await OptimizerRun.findLatestBestResult(symbol, strategyType);
    const optimizerParams = optimizerRecord?.bestResult?.parameters;
    if (optimizerParams && Object.keys(optimizerParams).length > 0) {
      runtimeParameters = { ...optimizerParams };
      resolvedFrom = 'optimizer_best_result';
    } else {
      fallbackUsed = true;
    }
  }

  const effectiveParameters = resolveStrategyParameters({
    strategyType,
    instrument,
    storedParameters: strategyInstance.parameters,
    overrides: runtimeParameters,
  });

  return {
    effectiveParameters,
    strategyInstance,
    runtimeParameters,
    parameterPreset: preset,
    parameterPresetResolution: {
      preset,
      fallbackUsed,
      resolvedFrom,
      optimizerHistoryId: optimizerRecord?._id || null,
      optimizerCompletedAt: optimizerRecord?.completedAt || null,
      optimizerTimeframe: optimizerRecord?.timeframe || null,
      optimizerOptimizeFor: optimizerRecord?.optimizeFor || null,
    },
  };
}

// @desc    Run a backtest
// @route   POST /api/backtest/run
exports.runBacktest = async (req, res) => {
  try {
    const {
      symbol,
      strategyType,
      timeframe,
      startDate,
      endDate,
      initialBalance,
      strategyParams,
      parameterPreset,
      costModel,
      simulationContractVersion = 'v2_next_bar_open',
      dataPolicy = 'strict',
    } = req.body;

    // Validate inputs
    const instrument = getInstrument(symbol);
    if (!instrument) {
      return res.status(400).json({
        success: false,
        message: `Invalid symbol: ${symbol}. Available: ${getAllSymbols().join(', ')}`,
      });
    }

    if (!VALID_STRATEGIES.includes(strategyType)) {
      return res.status(400).json({
        success: false,
        message: `Invalid strategy: ${strategyType}. Available: ${VALID_STRATEGIES.join(', ')}`,
      });
    }
    const presetResolution = await resolveBacktestParameterPreset({
      symbol,
      strategyType,
      parameterPreset,
      runtimeOverrides: strategyParams || null,
    });
    const effectiveBreakeven = presetResolution.strategyInstance.effectiveBreakeven
      || presetResolution.strategyInstance.effectiveTradeManagement?.breakeven
      || breakevenService.resolveEffectiveBreakeven(
        await RiskProfile.getActive(),
        await Strategy.findByName(strategyType)
      );

    if (timeframe && !isValidForcedTimeframe(timeframe)) {
      return res.status(400).json({
        success: false,
        message: `Invalid timeframe: ${timeframe}. Allowed: ${FORCED_TIMEFRAME_OPTIONS.join(', ')}`,
      });
    }

    const executionConfig = timeframe
      ? getForcedTimeframeExecutionConfig(symbol, strategyType, timeframe)
      : (getStrategyExecutionConfig(symbol, strategyType) || instrument);
    const tf = executionConfig.timeframe || instrument.timeframe || timeframe || '1h';
    const normalizedRange = normalizeDateRange(startDate, endDate);
    const { start, endExclusive } = clampDateRangeToNow(normalizedRange.start, normalizedRange.endExclusive);
    const rangeEnd = new Date(endExclusive.getTime() - 1);
    const fetchStart = getWarmupStart(start, tf, DEFAULT_WARMUP_BARS);
    const candleLimit = estimateFetchLimit(tf, fetchStart, endExclusive);

    console.log(`[Backtest] Starting: ${symbol} ${strategyType} ${tf} from ${start.toISOString()} to ${rangeEnd.toISOString()}`);

    const higherTimeframe = executionConfig.higherTimeframe || null;
    const entryTimeframe = executionConfig.entryTimeframe || null;

    const candleRequests = [
      historicalCandleService.getCandlesWindow({
        symbol,
        timeframe: tf,
        startTime: fetchStart,
        endTime: endExclusive,
        limit: candleLimit,
      }, { priority: 100 }),
    ];

    let higherTfMeta = null;
    if (higherTimeframe) {
      const higherTfStart = getWarmupStart(start, higherTimeframe, DEFAULT_WARMUP_BARS);
      const higherTfLimit = estimateFetchLimit(higherTimeframe, higherTfStart, endExclusive);
      higherTfMeta = { timeframe: higherTimeframe, start: higherTfStart, limit: higherTfLimit };
      candleRequests.push(historicalCandleService.getCandlesWindow({
        symbol,
        timeframe: higherTimeframe,
        startTime: higherTfStart,
        endTime: endExclusive,
        limit: higherTfLimit,
      }, { priority: 100 }));
    }

    let lowerTfMeta = null;
    if (entryTimeframe) {
      const lowerTfStart = getWarmupStart(start, entryTimeframe, DEFAULT_WARMUP_BARS);
      const lowerTfLimit = estimateFetchLimit(entryTimeframe, lowerTfStart, endExclusive);
      lowerTfMeta = { timeframe: entryTimeframe, start: lowerTfStart, limit: lowerTfLimit };
      candleRequests.push(historicalCandleService.getCandlesWindow({
        symbol,
        timeframe: entryTimeframe,
        startTime: lowerTfStart,
        endTime: endExclusive,
        limit: lowerTfLimit,
      }, { priority: 100 }));
    }

    const responses = await Promise.all(candleRequests);
    const rawCandles = responses[0].candles || [];
    const candles = filterCandlesByRange(rawCandles, fetchStart, endExclusive);
    const inRangeCandles = filterCandlesByRange(rawCandles, start, endExclusive);

    const fallbackNow = new Date();
    const effectiveStart = inRangeCandles[0] ? new Date(inRangeCandles[0].time) : null;
    const effectiveEnd = inRangeCandles[inRangeCandles.length - 1]
      ? new Date(inRangeCandles[inRangeCandles.length - 1].time)
      : new Date(Math.min(rangeEnd.getTime(), fallbackNow.getTime()));

    console.log(
      `[Backtest] Candle fetch: ${rawCandles.length} raw, ${candles.length} with warmup, ${inRangeCandles.length} in range`
    );

    let higherTfCandles = null;
    if (higherTfMeta) {
      higherTfCandles = filterCandlesByRange(responses[1].candles || [], higherTfMeta.start, endExclusive);
    }

    let lowerTfCandles = null;
    if (lowerTfMeta) {
      const lowerIndex = higherTfMeta ? 2 : 1;
      lowerTfCandles = filterCandlesByRange(responses[lowerIndex].candles || [], lowerTfMeta.start, endExclusive);
    }

    const snapshotStartedAt = Date.now();
    const snapshot = await backtestSnapshotService.createSnapshot({
      dataPolicy,
      metadata: {
        runType: 'single',
        strategyType,
        requestedPeriod: { start: start.toISOString(), endExclusive: endExclusive.toISOString() },
      },
      datasets: [
        {
          role: 'primary',
          symbol,
          timeframe: tf,
          candles,
          requestedRange: { from: fetchStart.toISOString(), to: endExclusive.toISOString() },
          diagnostics: responses[0].diagnostics || null,
        },
        ...(higherTfMeta ? [{
          role: 'higher',
          symbol,
          timeframe: higherTimeframe,
          candles: higherTfCandles,
          requestedRange: { from: higherTfMeta.start.toISOString(), to: endExclusive.toISOString() },
          diagnostics: responses[1].diagnostics || null,
        }] : []),
        ...(lowerTfMeta ? [{
          role: 'entry',
          symbol,
          timeframe: entryTimeframe,
          candles: lowerTfCandles,
          requestedRange: { from: lowerTfMeta.start.toISOString(), to: endExclusive.toISOString() },
          diagnostics: responses[higherTfMeta ? 2 : 1].diagnostics || null,
        }] : []),
      ],
    }, { priority: 100 });
    const insufficientData = !candles || candles.length < DEFAULT_WARMUP_BARS + 2 || inRangeCandles.length < 50;
    const validity = insufficientData
      ? {
          ...snapshot.validity,
          status: 'invalid_data',
          valid: false,
          promotionEligible: false,
          errors: [
            ...(snapshot.validity.errors || []),
            {
              code: 'insufficient_candles',
              message: `Got ${inRangeCandles.length} in-range candles; at least 50 plus warmup are required.`,
            },
          ],
        }
      : snapshot.validity;

    const dataSnapshot = {
      snapshotId: snapshot.snapshotId,
      schemaVersion: snapshot.schemaVersion,
      datasetCount: snapshot.datasets.length,
      datasets: snapshot.datasets.map((dataset) => ({
        role: dataset.role,
        symbol: dataset.symbol,
        timeframe: dataset.timeframe,
        count: dataset.count,
        range: dataset.range,
        chunkHashes: dataset.chunks.map((chunk) => chunk.hash),
        calendarHash: dataset.calendarHash,
        spreadSource: dataset.spreadSource,
      })),
    };

    if (!validity.valid) {
      const saved = await backtestsDb.insert({
        status: 'invalid_data',
        symbol,
        strategy: strategyType,
        timeframe: tf,
        period: { start: start.toISOString(), end: effectiveEnd.toISOString() },
        initialBalance: Number(initialBalance) || DEFAULT_BACKTEST_INITIAL_BALANCE,
        validity,
        dataSnapshot,
        simulationContract: { version: simulationContractVersion },
        timeContract: backtestDataQualityService.TIME_CONTRACT,
        performance: {
          fetchMs: responses.reduce((sum, response) => sum + Number(response.diagnostics?.fetchMs || 0), 0),
          cacheMs: responses.reduce((sum, response) => sum + Number(response.diagnostics?.storeMs || 0), 0),
          snapshotMs: Date.now() - snapshotStartedAt,
        },
        candleDiagnostics: responses.map((response) => response.diagnostics || null),
        createdAt: new Date(),
      });
      return res.status(422).json({
        success: false,
        message: validity.errors[0]?.message || 'Backtest data failed the strict integrity gate.',
        data: { backtestId: saved._id, status: 'invalid_data', validity, dataSnapshot },
      });
    }

    const { datasets: hydratedDatasets } = await backtestSnapshotService.readExecutableSnapshot(snapshot.snapshotId, { priority: 100 });
    const executableCandles = hydratedDatasets.primary;
    const executableHigherTfCandles = higherTfMeta ? hydratedDatasets.higher : null;
    const executableLowerTfCandles = lowerTfMeta ? hydratedDatasets.entry : null;
    if (!Array.isArray(executableCandles)) {
      const error = new Error('Executable snapshot primary dataset is unavailable');
      error.code = 'BACKTEST_SNAPSHOT_DATASET_UNAVAILABLE';
      error.statusCode = 409;
      throw error;
    }

    // Run backtest
    const simulationStartedAt = Date.now();
    const runParams = {
      symbol,
      strategyType,
      timeframe: tf,
      candles: executableCandles,
      higherTfCandles: executableHigherTfCandles,
      lowerTfCandles: executableLowerTfCandles,
      initialBalance: Number(initialBalance) || DEFAULT_BACKTEST_INITIAL_BALANCE,
      tradeStartTime: (effectiveStart || start).toISOString(),
      tradeEndTime: effectiveEnd.toISOString(),
      storedStrategyParameters: presetResolution.strategyInstance.parameters,
      strategyParams: presetResolution.runtimeParameters,
      parameterPreset: presetResolution.parameterPreset,
      parameterPresetResolution: presetResolution.parameterPresetResolution,
      breakevenConfig: effectiveBreakeven,
      directionControlConfig: presetResolution.strategyInstance.effectiveTradeManagement?.directionControl || null,
      strategyInstance: presetResolution.strategyInstance,
      executionPolicy: presetResolution.strategyInstance.executionPolicy,
      includeChartData: true,
      costModel: costModel || null,
      validity,
      dataSnapshot,
      simulationContractVersion,
      timeContract: backtestDataQualityService.TIME_CONTRACT,
      performance: {
        fetchMs: responses.reduce((sum, response) => sum + Number(response.diagnostics?.fetchMs || 0), 0),
        cacheMs: responses.reduce((sum, response) => sum + Number(response.diagnostics?.storeMs || 0), 0),
        snapshotMs: Date.now() - snapshotStartedAt,
      },
    };
    const result = await researchTaskQueueService.enqueue({
      type: 'single',
      candleCount: executableCandles.length
        + (executableHigherTfCandles?.length || 0)
        + (executableLowerTfCandles?.length || 0),
    }, () => backtestEngine.run(runParams));
    result.performance = {
      ...(result.performance || {}),
      queueAndRunMs: Date.now() - simulationStartedAt,
    };

    console.log(`[Backtest] Completed: ${result.summary.totalTrades} trades, WR: ${(result.summary.winRate * 100).toFixed(1)}%, PF: ${result.summary.profitFactor}`);
    const withDiagnosticTimeframe = (diagnostics, diagnosticTimeframe) => (
      diagnostics ? { ...diagnostics, timeframe: diagnosticTimeframe } : null
    );
    result.candleDiagnostics = {
      primary: withDiagnosticTimeframe(responses[0].diagnostics || null, tf),
      higher: higherTfMeta ? withDiagnosticTimeframe(responses[1].diagnostics || null, higherTimeframe) : null,
      entry: lowerTfMeta ? withDiagnosticTimeframe(responses[higherTfMeta ? 2 : 1].diagnostics || null, entryTimeframe) : null,
    };

    res.json({ success: true, data: result });
  } catch (err) {
    console.error('[Backtest] Error:', err.message);
    res.status(err.statusCode || 500).json({ success: false, message: err.message, ...(err.code ? { code: err.code } : {}) });
  }
};

// @desc    Resolve the current single-backtest parameter preset
// @route   GET /api/backtest/preset
exports.getBacktestParameterPreset = async (req, res) => {
  try {
    const symbol = String(req.query.symbol || '').trim();
    const strategyType = String(req.query.strategyType || '').trim();
    const parameterPreset = String(req.query.preset || 'default').trim();

    if (!symbol || !strategyType) {
      return res.status(400).json({
        success: false,
        message: 'symbol and strategyType are required',
      });
    }

    const presetResolution = await resolveBacktestParameterPreset({
      symbol,
      strategyType,
      parameterPreset,
    });

    res.json({
      success: true,
      data: {
        symbol,
        strategyType,
        parameterPreset: presetResolution.parameterPreset,
        parameterPresetResolution: presetResolution.parameterPresetResolution,
        parameterSource: {
          hasStoredParameters: Boolean(
            presetResolution.strategyInstance.parameters
            && Object.keys(presetResolution.strategyInstance.parameters).length > 0
          ),
          hasRuntimeOverrides: Boolean(
            presetResolution.runtimeParameters
            && Object.keys(presetResolution.runtimeParameters).length > 0
          ),
          preset: presetResolution.parameterPreset,
          resolvedFrom: presetResolution.parameterPresetResolution.resolvedFrom,
          fallbackUsed: presetResolution.parameterPresetResolution.fallbackUsed,
          optimizerHistoryId: presetResolution.parameterPresetResolution.optimizerHistoryId,
          optimizerCompletedAt: presetResolution.parameterPresetResolution.optimizerCompletedAt,
          optimizerTimeframe: presetResolution.parameterPresetResolution.optimizerTimeframe,
          optimizerOptimizeFor: presetResolution.parameterPresetResolution.optimizerOptimizeFor,
        },
        parameters: presetResolution.effectiveParameters,
        newsBlackout: presetResolution.strategyInstance.newsBlackout,
        instanceSource: presetResolution.strategyInstance.source,
      },
    });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};

// @desc    Run a backtest for the given symbol across every registered strategy
// @route   POST /api/backtest/run-all-strategies
exports.runAllStrategies = async (req, res) => {
  try {
    const { symbol, timeframe, startDate, endDate, initialBalance, costModel } = req.body;

    const instrument = getInstrument(symbol);
    if (!instrument) {
      return res.status(400).json({
        success: false,
        message: `Invalid symbol: ${symbol}. Available: ${getAllSymbols().join(', ')}`,
      });
    }

    const strategiesInfo = strategyEngine.getStrategiesInfo();
    if (!strategiesInfo || strategiesInfo.length === 0) {
      return res.status(500).json({ success: false, message: 'No strategies registered' });
    }

    if (timeframe && !isValidForcedTimeframe(timeframe)) {
      return res.status(400).json({
        success: false,
        message: `Invalid timeframe: ${timeframe}. Allowed: ${FORCED_TIMEFRAME_OPTIONS.join(', ')}`,
      });
    }

    const normalizedRange = normalizeDateRange(startDate, endDate);
    const { start, endExclusive } = clampDateRangeToNow(normalizedRange.start, normalizedRange.endExclusive);
    const rangeEnd = new Date(endExclusive.getTime() - 1);
    const balance = Number(initialBalance) || DEFAULT_BACKTEST_INITIAL_BALANCE;

    const candleCache = new Map();
    const fetchCandles = async (sym, tf) => {
      const fetchStart = getWarmupStart(start, tf, DEFAULT_WARMUP_BARS);
      const key = `${sym}|${tf}|${fetchStart.getTime()}|${endExclusive.getTime()}`;
      if (!candleCache.has(key)) {
        const limit = estimateFetchLimit(tf, fetchStart, endExclusive);
        candleCache.set(key, historicalCandleService.getCandlesWindow({
          symbol: sym,
          timeframe: tf,
          startTime: fetchStart,
          endTime: endExclusive,
          limit,
        }).then((window) => ({ raw: window.candles || [], fetchStart, diagnostics: window.diagnostics || null })));
      }
      return candleCache.get(key);
    };

    console.log(`[Backtest-All] Starting: ${symbol} x ${strategiesInfo.length} strategies from ${start.toISOString()} to ${rangeEnd.toISOString()}`);

    const results = [];
    for (const info of strategiesInfo) {
      const strategyType = info.type;
      const entry = { strategyType, displayName: info.name || strategyType };
      try {
        const executionConfig = timeframe
          ? getForcedTimeframeExecutionConfig(symbol, strategyType, timeframe)
          : (getStrategyExecutionConfig(symbol, strategyType) || instrument);
        const tf = executionConfig.timeframe || instrument.timeframe || timeframe || '1h';
        entry.timeframe = tf;

        const strategyInstance = await getStrategyInstance(symbol, strategyType);
        const effectiveBreakeven = strategyInstance.effectiveBreakeven
          || strategyInstance.effectiveTradeManagement?.breakeven
          || breakevenService.resolveEffectiveBreakeven(
            await RiskProfile.getActive(),
            await Strategy.findByName(strategyType)
          );

        const higherTimeframe = executionConfig.higherTimeframe || null;
        const entryTimeframe = executionConfig.entryTimeframe || null;

        const [mainResp, higherResp, lowerResp] = await Promise.all([
          fetchCandles(symbol, tf),
          higherTimeframe ? fetchCandles(symbol, higherTimeframe) : null,
          entryTimeframe ? fetchCandles(symbol, entryTimeframe) : null,
        ]);
        const { raw: mainRaw, fetchStart } = mainResp;

        const candles = filterCandlesByRange(mainRaw, fetchStart, endExclusive);
        const inRangeCandles = filterCandlesByRange(mainRaw, start, endExclusive);
        if (!candles || candles.length < DEFAULT_WARMUP_BARS + 2 || inRangeCandles.length < 50) {
          entry.error = `Insufficient historical data: got ${inRangeCandles.length} candles, need at least 50 after warmup`;
          results.push(entry);
          continue;
        }

        const higherTfCandles = higherResp
          ? filterCandlesByRange(higherResp.raw, higherResp.fetchStart, endExclusive)
          : null;
        const lowerTfCandles = lowerResp
          ? filterCandlesByRange(lowerResp.raw, lowerResp.fetchStart, endExclusive)
          : null;

        const fallbackNow = new Date();
        const effectiveStart = inRangeCandles[0] ? new Date(inRangeCandles[0].time) : null;
        const effectiveEnd = inRangeCandles[inRangeCandles.length - 1]
          ? new Date(inRangeCandles[inRangeCandles.length - 1].time)
          : new Date(Math.min(rangeEnd.getTime(), fallbackNow.getTime()));

        const snapshot = await backtestSnapshotService.createSnapshot({
          dataPolicy: 'strict',
          metadata: {
            runType: 'single',
            batchMode: 'allStrategies',
            strategyType,
            requestedPeriod: { start: start.toISOString(), endExclusive: endExclusive.toISOString() },
          },
          datasets: [
            {
              role: 'primary',
              symbol,
              timeframe: tf,
              candles,
              source: 'historicalProvider',
              requestedRange: { from: fetchStart.toISOString(), to: endExclusive.toISOString() },
              diagnostics: mainResp.diagnostics || null,
            },
            ...(higherTfCandles ? [{
              role: 'higher',
              symbol,
              timeframe: higherTimeframe,
              candles: higherTfCandles,
              source: 'historicalProvider',
              requestedRange: { from: higherResp.fetchStart.toISOString(), to: endExclusive.toISOString() },
              diagnostics: higherResp.diagnostics || null,
            }] : []),
            ...(lowerTfCandles ? [{
              role: 'entry',
              symbol,
              timeframe: entryTimeframe,
              candles: lowerTfCandles,
              source: 'historicalProvider',
              requestedRange: { from: lowerResp.fetchStart.toISOString(), to: endExclusive.toISOString() },
              diagnostics: lowerResp.diagnostics || null,
            }] : []),
          ],
        }, { priority: 100 });
        if (!snapshot.validity?.valid) {
          entry.error = snapshot.validity?.errors?.[0]?.message
            || 'Backtest data failed the strict integrity gate.';
          entry.validity = snapshot.validity;
          results.push(entry);
          continue;
        }
        const { datasets: hydratedDatasets } = await backtestSnapshotService.readExecutableSnapshot(snapshot.snapshotId, { priority: 100 });
        const dataSnapshot = {
          snapshotId: snapshot.snapshotId,
          schemaVersion: snapshot.schemaVersion,
          datasetCount: snapshot.datasets.length,
        };

        const result = await backtestEngine.run({
          symbol,
          strategyType,
          timeframe: tf,
          candles: hydratedDatasets.primary,
          higherTfCandles: higherTimeframe ? hydratedDatasets.higher : null,
          lowerTfCandles: entryTimeframe ? hydratedDatasets.entry : null,
          initialBalance: balance,
          tradeStartTime: (effectiveStart || start).toISOString(),
          tradeEndTime: effectiveEnd.toISOString(),
          storedStrategyParameters: strategyInstance.parameters,
          strategyParams: null,
          breakevenConfig: effectiveBreakeven,
          directionControlConfig: strategyInstance.effectiveTradeManagement?.directionControl || null,
          strategyInstance,
          executionPolicy: strategyInstance.executionPolicy,
          costModel: costModel || null,
          validity: snapshot.validity,
          dataSnapshot,
          simulationContractVersion: 'v2_next_bar_open',
          timeContract: backtestDataQualityService.TIME_CONTRACT,
        });

        entry.summary = result.summary;
        entry.backtestId = result._id || result.id || null;
      } catch (err) {
        console.error(`[Backtest-All] ${strategyType} failed: ${err.message}`);
        entry.error = err.message;
      }
      results.push(entry);
    }

    const completed = results.filter((r) => r.summary).length;
    console.log(`[Backtest-All] Completed: ${completed}/${results.length} strategies produced results`);

    res.json({
      success: true,
      data: {
        symbol,
        startDate: start.toISOString(),
        endDate: rangeEnd.toISOString(),
        initialBalance: balance,
        results,
      },
    });
  } catch (err) {
    console.error('[Backtest-All] Error:', err.message);
    res.status(err.statusCode || 500).json({ success: false, message: err.message, ...(err.code ? { code: err.code } : {}) });
  }
};

// @desc    Get all backtest results
// @route   GET /api/backtest/results
exports.getResults = async (req, res) => {
  try {
    const pageSize = req.query.pageSize || req.query.limit || 50;
    const result = await backtestEngine.getResultsPage({
      page: req.query.page,
      pageSize,
    });
    res.json({
      success: true,
      data: result.items,
      count: result.items.length,
      pagination: result.pagination,
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// @desc    Get single backtest result (full details)
// @route   GET /api/backtest/results/:id
exports.getResult = async (req, res) => {
  try {
    const result = await backtestEngine.getResult(req.params.id);
    if (!result) {
      return res.status(404).json({ success: false, message: 'Backtest result not found' });
    }
    res.json({ success: true, data: result });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// @desc    Delete backtest result
// @route   DELETE /api/backtest/results/:id
exports.deleteResult = async (req, res) => {
  try {
    await backtestEngine.deleteResult(req.params.id);
    res.json({ success: true, message: 'Backtest result deleted' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// @desc    Start batch backtest job
// @route   POST /api/backtest/batch/run
exports.runBatchBacktest = async (req, res) => {
  try {
    const {
      startDate,
      endDate,
      initialBalance,
      ruinThreshold,
      timeframeMode,
      forcedTimeframe,
      strategyScopeMode,
      runModel,
      symbolCustomEnabled,
      costModel,
      simulationContractVersion = 'v2_next_bar_open',
      dataPolicy = 'strict',
    } = req.body;
    const job = await batchBacktestService.startJob(
      {
        startDate,
        endDate,
        initialBalance,
        ruinThreshold,
        timeframeMode,
        forcedTimeframe,
        strategyScopeMode,
        runModel,
        symbolCustomEnabled,
        costModel,
        simulationContractVersion,
        dataPolicy,
      },
      {
        onProgress: (data) => {
          websocketService.broadcast('status', 'batch_backtest_progress', data);
        },
        onComplete: (data) => {
          websocketService.broadcast('status', 'batch_backtest_complete', data);
        },
        onError: (data) => {
          websocketService.broadcast('status', 'batch_backtest_error', data);
        },
      }
    );

    res.json({
      success: true,
      message: 'Batch backtest started',
      data: await batchBacktestService.getJob(job._id),
    });
  } catch (err) {
    const statusCode = err.statusCode || 500;
    res.status(statusCode).json({ success: false, message: err.message });
  }
};

// @desc    Get batch backtest jobs
// @route   GET /api/backtest/batch/jobs
exports.getBatchJobs = async (req, res) => {
  try {
    const limit = parseInt(req.query.limit, 10) || 20;
    const jobs = await batchBacktestService.getJobs(limit);
    res.json({ success: true, data: jobs, count: jobs.length });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// @desc    Get batch backtest job summary
// @route   GET /api/backtest/batch/jobs/:id
exports.getBatchJob = async (req, res) => {
  try {
    const job = await batchBacktestService.getJob(req.params.id);
    if (!job) {
      return res.status(404).json({ success: false, message: 'Batch backtest job not found' });
    }
    res.json({ success: true, data: job });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// @desc    Get batch backtest job results
// @route   GET /api/backtest/batch/jobs/:id/results
exports.getBatchJobResults = async (req, res) => {
  try {
    const payload = await batchBacktestService.getJobResults(req.params.id, {
      page: req.query.page,
      pageSize: req.query.pageSize,
      strategy: req.query.strategy,
      symbol: req.query.symbol,
      status: req.query.status,
      minTrades: req.query.minTrades,
      sortBy: req.query.sortBy,
      sortDir: req.query.sortDir,
    });

    if (!payload) {
      return res.status(404).json({ success: false, message: 'Batch backtest job not found' });
    }

    res.json({
      success: true,
      data: payload.items,
      pagination: payload.pagination,
      filters: payload.filters,
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// @desc    Get batch backtest report
// @route   GET /api/backtest/batch/jobs/:id/report
exports.getBatchJobReport = async (req, res) => {
  try {
    const report = await batchBacktestService.getJobReport(req.params.id);
    if (!report) {
      return res.status(404).json({ success: false, message: 'Batch backtest job not found' });
    }
    res.json({ success: true, data: report });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// @desc    Get child backtest result for a batch job
// @route   GET /api/backtest/batch/jobs/:id/child/:backtestId
exports.getBatchJobChildResult = async (req, res) => {
  try {
    const result = await batchBacktestService.getJobChildResult(req.params.id, req.params.backtestId);
    if (!result) {
      return res.status(404).json({ success: false, message: 'Batch child backtest not found' });
    }
    res.json({ success: true, data: result });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};
