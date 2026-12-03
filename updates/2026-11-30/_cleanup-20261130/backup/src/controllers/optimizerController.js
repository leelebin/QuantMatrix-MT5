const { randomUUID } = require('node:crypto');
const optimizerService = require('../services/optimizerService');
const walkForwardResearchService = require('../services/walkForwardResearchService');
const researchTaskQueueService = require('../services/researchTaskQueueService');
const historicalCandleService = require('../services/historicalCandleService');
const backtestSnapshotService = require('../services/backtestSnapshotService');
const backtestDataQualityService = require('../services/backtestDataQualityService');
const websocketService = require('../services/websocketService');
const notificationHubService = require('../services/notificationHubService');
const Strategy = require('../models/Strategy');
const OptimizerRun = require('../models/OptimizerRun');
const ResearchRun = require('../models/ResearchRun');
const RiskProfile = require('../models/RiskProfile');
const breakevenService = require('../services/breakevenService');
const { getStrategyInstance } = require('../services/strategyInstanceService');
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
const {
  normalizeOptimizerMinimumTrades,
  normalizeOptimizerObjective,
} = require('../utils/optimizerInputs');

const DEFAULT_OPTIMIZER_INITIAL_BALANCE = 500;
let activeOptimizerJob = null;
let latestOptimizerJob = null;

function optimizerJobProgress(job, running) {
  return { jobId: job.id, phase: job.phase, running, stopRequested: job.abort.signal.aborted,
    progress: job.progress, workerCount: job.progress.workerCount || 0 };
}

function finishOptimizerJob(job, phase, result = null, error = null) {
  Object.assign(job, { phase, result, error });
  latestOptimizerJob = job;
  if (activeOptimizerJob === job) activeOptimizerJob = null;
}
const OPTIMIZER_COST_MODEL_NUMERIC_FIELDS = new Set([
  'spreadPips',
  'slippagePips',
  'commissionPerLot',
  'swapLongPerLotPerDay',
  'swapShortPerLotPerDay',
  'fixedFeePerTrade',
]);
const OPTIMIZER_COST_MODEL_BOOLEAN_FIELDS = new Set(['commissionPerSide']);

function normalizeInitialBalanceInput(value) {
  if (value == null || value === '') return DEFAULT_OPTIMIZER_INITIAL_BALANCE;

  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    const err = new Error('initialBalance must be a positive number');
    err.statusCode = 400;
    throw err;
  }

  return parsed;
}

function buildBadRequest(message) {
  const err = new Error(message);
  err.statusCode = 400;
  return err;
}

function normalizeOptimizerCostModelInput(value) {
  if (value == null || value === '') return null;
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw buildBadRequest('costModel must be an object');
  }

  const normalized = {};
  for (const [field, rawValue] of Object.entries(value)) {
    if (OPTIMIZER_COST_MODEL_NUMERIC_FIELDS.has(field)) {
      const parsed = Number(rawValue);
      if (!Number.isFinite(parsed)) {
        throw buildBadRequest(`costModel.${field} must be a finite number`);
      }
      normalized[field] = parsed;
      continue;
    }

    if (OPTIMIZER_COST_MODEL_BOOLEAN_FIELDS.has(field)) {
      if (typeof rawValue !== 'boolean') {
        throw buildBadRequest(`costModel.${field} must be a boolean`);
      }
      normalized[field] = rawValue;
      continue;
    }

    throw buildBadRequest(`Unsupported costModel field: ${field}`);
  }

  return normalized;
}

// @desc    Run optimizer
// @route   POST /api/optimizer/run
exports.runOptimizer = async (req, res) => {
  const requestStartedAt = Date.now();
  let job;
  try {
    const {
      symbol,
      strategyType,
      timeframe,
      startDate,
      endDate,
      paramRanges,
      optimizeFor,
      parallelWorkers,
      initialBalance,
      minimumTrades,
      costModel,
      simulationContractVersion = 'v2_next_bar_open',
      dataPolicy = 'strict',
      validationMode = walkForwardResearchService.VALIDATION_MODE,
    } = req.body;
    const normalizedInitialBalance = normalizeInitialBalanceInput(initialBalance);
    const normalizedObjective = normalizeOptimizerObjective(optimizeFor);
    const normalizedMinimumTrades = normalizeOptimizerMinimumTrades(minimumTrades);
    const normalizedCostModel = normalizeOptimizerCostModelInput(costModel);
    const instrument = getInstrument(symbol);
    if (!instrument) {
      return res.status(400).json({
        success: false,
        message: `Invalid symbol: ${symbol}. Available: ${getAllSymbols().join(', ')}`,
      });
    }

    const validStrategies = ['TrendFollowing', 'MeanReversion', 'MultiTimeframe', 'Momentum', 'Breakout', 'VolumeFlowHybrid'];
    if (!validStrategies.includes(strategyType)) {
      return res.status(400).json({
        success: false,
        message: `Invalid strategy: ${strategyType}. Available: ${validStrategies.join(', ')}`,
      });
    }

    if (timeframe && !isValidForcedTimeframe(timeframe)) {
      return res.status(400).json({
        success: false,
        message: `Invalid timeframe: ${timeframe}. Allowed: ${FORCED_TIMEFRAME_OPTIONS.join(', ')}`,
      });
    }

    if (activeOptimizerJob || optimizerService.running || optimizerService.starting) {
      return res.status(409).json({ success: false, message: 'Optimizer is already running' });
    }

    job = {
      id: randomUUID(), phase: 'preparing', abort: new AbortController(),
      progress: { current: 0, total: 0, percent: 0 },
    };
    activeOptimizerJob = job;

    const strategyInstance = await getStrategyInstance(symbol, strategyType);
    const effectiveBreakeven = strategyInstance.effectiveBreakeven
      || strategyInstance.effectiveTradeManagement?.breakeven
      || breakevenService.resolveEffectiveBreakeven(
        await RiskProfile.getActive(),
        await Strategy.findByName(strategyType)
      );

    const executionConfig = timeframe
      ? getForcedTimeframeExecutionConfig(symbol, strategyType, timeframe)
      : (getStrategyExecutionConfig(symbol, strategyType) || instrument);
    const tf = executionConfig.timeframe || instrument.timeframe || timeframe || '1h';
    const normalizedRange = normalizeDateRange(startDate, endDate);
    const { start, endExclusive } = clampDateRangeToNow(normalizedRange.start, normalizedRange.endExclusive);
    const rangeEnd = new Date(endExclusive.getTime() - 1);
    const fetchStart = getWarmupStart(start, tf, DEFAULT_WARMUP_BARS);
    const candleLimit = estimateFetchLimit(tf, fetchStart, endExclusive);
    const higherTimeframe = executionConfig.higherTimeframe || null;
    const entryTimeframe = executionConfig.entryTimeframe || null;

    const candleRequests = [
      historicalCandleService.getCandlesWindow({
        symbol,
        timeframe: tf,
        startTime: fetchStart,
        endTime: endExclusive,
        limit: candleLimit,
      }, { priority: 20 }),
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
      }, { priority: 20 }));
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
      }, { priority: 20 }));
    }

    const fetchStartedAt = Date.now();
    const responses = await Promise.all(candleRequests);
    const fetchMs = Date.now() - fetchStartedAt;
    const rawCandles = responses[0].candles || [];
    const candles = filterCandlesByRange(rawCandles, fetchStart, endExclusive);
    const inRangeCandles = filterCandlesByRange(rawCandles, start, endExclusive);
    const fallbackNow = new Date();
    const effectiveStart = inRangeCandles[0] ? new Date(inRangeCandles[0].time) : null;
    const effectiveEnd = inRangeCandles[inRangeCandles.length - 1]
      ? new Date(inRangeCandles[inRangeCandles.length - 1].time)
      : new Date(Math.min(rangeEnd.getTime(), fallbackNow.getTime()));

    console.log(
      `[Optimizer] Candle fetch: ${rawCandles.length} raw, ${candles.length} with warmup, ${inRangeCandles.length} in range`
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
      metadata: { runType: 'optimizer', strategyType },
      datasets: [
        {
          role: 'primary', symbol, timeframe: tf, candles,
          requestedRange: { from: fetchStart.toISOString(), to: endExclusive.toISOString() },
          diagnostics: responses[0].diagnostics || null,
        },
        ...(higherTfMeta ? [{
          role: 'higher', symbol, timeframe: higherTimeframe, candles: higherTfCandles,
          requestedRange: { from: higherTfMeta.start.toISOString(), to: endExclusive.toISOString() },
          diagnostics: responses[1].diagnostics || null,
        }] : []),
        ...(lowerTfMeta ? [{
          role: 'entry', symbol, timeframe: entryTimeframe, candles: lowerTfCandles,
          requestedRange: { from: lowerTfMeta.start.toISOString(), to: endExclusive.toISOString() },
          diagnostics: responses[higherTfMeta ? 2 : 1].diagnostics || null,
        }] : []),
      ],
    }, { priority: 20 });
    const snapshotMs = Date.now() - snapshotStartedAt;
    const insufficientData = !candles || candles.length < DEFAULT_WARMUP_BARS + 2 || inRangeCandles.length < 50;
    if (!snapshot.validity.valid || insufficientData) {
      return res.status(422).json({
        success: false,
        message: snapshot.validity.errors[0]?.message
          || `Insufficient data in the selected range: got ${inRangeCandles.length} candles, need at least 50 after warmup`,
        data: {
          status: 'invalid_data',
          validity: snapshot.validity,
          dataSnapshot: { snapshotId: snapshot.snapshotId },
        },
      });
    }

    if (validationMode !== 'legacy_grid') {
      try {
        const split = walkForwardResearchService.buildAnchoredFolds(
          (effectiveStart || start).toISOString(),
          effectiveEnd.toISOString()
        );
        walkForwardResearchService.validateFoldCoverage(candles, split);
      } catch (validationError) {
        return res.status(validationError.statusCode || 422).json({
          success: false,
          message: validationError.message,
          data: {
            status: 'insufficient_validation_window',
            coverage: validationError.coverage || null,
          },
        });
      }
    }

    job.phase = 'queued';
    res.json({
      success: true,
      message: 'Optimizer started',
      data: {
        jobId: job.id,
        symbol,
        strategyType,
        initialBalance: normalizedInitialBalance,
        optimizeFor: normalizedObjective.key,
        minimumTrades: normalizedMinimumTrades,
        costModelUsed: normalizedCostModel,
        candles: candles.length,
        paramRanges: paramRanges || optimizerService.getDefaultRanges(strategyType),
        validity: snapshot.validity,
        dataSnapshot: { snapshotId: snapshot.snapshotId },
        simulationContract: { version: simulationContractVersion },
        validationMode,
        performance: {
          fetchMs,
          snapshotMs,
          candleCount: candles.length + (higherTfCandles?.length || 0) + (lowerTfCandles?.length || 0),
          requestPreparationMs: Date.now() - requestStartedAt,
        },
      },
    });

    // Run async
    try {
      job.abort.signal.throwIfAborted();
      const optimizerParams = {
        symbol,
        strategyType,
        timeframe: tf,
        candles,
        higherTfCandles,
        lowerTfCandles,
        initialBalance: normalizedInitialBalance,
        paramRanges: paramRanges || undefined,
        optimizeFor: normalizedObjective.key,
        minimumTrades: normalizedMinimumTrades,
        costModel: normalizedCostModel,
        parallelWorkers: parallelWorkers || undefined,
        tradeStartTime: (effectiveStart || start).toISOString(),
        tradeEndTime: effectiveEnd.toISOString(),
        storedStrategyParameters: strategyInstance.parameters,
        breakevenConfig: effectiveBreakeven,
        executionPolicy: strategyInstance.executionPolicy,
        signal: job.abort.signal,
        onFinalizing: () => { job.phase = 'finalizing'; },
        onProgress: (progress) => {
          job.progress = progress;
          websocketService.broadcast('status', 'optimizer_progress', progress);
        },
        validity: snapshot.validity,
        dataSnapshot: { snapshotId: snapshot.snapshotId },
        simulationContractVersion,
        timeContract: backtestDataQualityService.TIME_CONTRACT,
        performance: { fetchMs, snapshotMs },
      };
      const result = await researchTaskQueueService.enqueue({
        id: job.id,
        type: 'optimizer',
        candleCount: candles.length + (higherTfCandles?.length || 0) + (lowerTfCandles?.length || 0),
        requestedWorkers: parallelWorkers,
      }, async ({ workerCount }) => {
        job.abort.signal.throwIfAborted();
        job.phase = 'running';
        optimizerParams.parallelWorkers = parallelWorkers || workerCount;
        const research = validationMode === 'legacy_grid'
          ? null
          : await walkForwardResearchService.runCoreDiscovery(optimizerParams);
        return research ? research.optimizerResult : optimizerService.run(optimizerParams);
      });
      job.phase = 'finalizing';
      result.performance = {
        fetchMs,
        snapshotMs,
        ...(result.performance || {}),
        queueAndResearchMs: Date.now() - requestStartedAt,
      };
      let historyRecord = null;
      try {
        historyRecord = await OptimizerRun.createFromResult(result, {
          period: {
            start: (effectiveStart || start).toISOString(),
            end: effectiveEnd.toISOString(),
          },
        });
      } catch (historyErr) {
        console.error('[Optimizer] Failed to save history:', historyErr.message);
      }
      const payload = {
        ...result,
        historyId: historyRecord && historyRecord._id ? historyRecord._id : null,
      };

      finishOptimizerJob(job, result.stopped ? 'stopped' : 'completed', payload);
      if (result.stopped) {
        websocketService.broadcast('status', 'optimizer_stopped', payload);
      } else {
        websocketService.broadcast('status', 'optimizer_complete', payload);
        if (payload.bestResult) {
          await notificationHubService.enqueueTelegram({
            type: 'optimizer',
            scope: 'system',
            priority: 3,
            title: 'Optimizer complete',
            message: buildOptimizerNotification(payload),
            dedupeKey: `optimizer:${payload.symbol}:${payload.strategy}:${payload.historyId || Date.now()}`,
            immediate: true,
          });
        }
      }
    } catch (err) {
      if (job.phase === 'completed' || job.phase === 'stopped') {
        console.warn('[Optimizer] Completion notification failed:', err.message);
      } else if (job.abort.signal.aborted || err.code === 'OPTIMIZER_STOPPED') {
        const payload = { symbol, strategy: strategyType, timeframe: tf, validationMode,
          stopped: true, status: 'stopped', totalCombinations: job.progress.total,
          processedCombinations: job.progress.current, validResults: 0, bestResult: null, top10: [], allResults: [] };
        finishOptimizerJob(job, 'stopped', payload);
        websocketService.broadcast('status', 'optimizer_stopped', payload);
      } else {
        finishOptimizerJob(job, 'error', null, err.message);
        console.error('[Optimizer] Error:', err.message);
        websocketService.broadcast('status', 'optimizer_error', { error: err.message });
      }
    }
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message, ...(err.code ? { code: err.code } : {}) });
  } finally {
    if (activeOptimizerJob === job) activeOptimizerJob = null;
  }
};

function buildOptimizerNotification(result) {
  const best = result.bestResult || {};
  const summary = best.summary || {};
  const parameters = best.parameters || {};
  return [
    `<b>Optimizer Complete</b>`,
    '',
    `<b>Symbol:</b> ${result.symbol}`,
    `<b>Strategy:</b> ${result.strategy}`,
    `<b>Combinations:</b> ${result.totalCombinations}`,
    `<b>Best Parameters:</b>`,
    Object.entries(parameters).map(([key, value]) => `  ${key}: ${value}`).join('\n'),
    '',
    `<b>Results:</b>`,
    `  Win Rate: ${formatPercent(summary.winRate)}`,
    `  Profit Factor: ${summary.profitFactor ?? '-'}`,
    `  Return: ${summary.returnPercent ?? '-'}%`,
    `  Sharpe: ${summary.sharpeRatio ?? '-'}`,
    `  Max DD: ${summary.maxDrawdownPercent ?? '-'}%`,
  ].filter((line) => line !== undefined && line !== null).join('\n');
}

function formatPercent(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return '-';
  return `${(numeric * 100).toFixed(1)}%`;
}

// @desc    Request optimizer stop
// @route   POST /api/optimizer/stop
exports.stopOptimizer = (req, res) => {
  let stopState;
  const job = activeOptimizerJob;
  if (!job) {
    stopState = optimizerService.requestStop();
  } else if (job.phase === 'finalizing') {
    stopState = { ...optimizerJobProgress(job, true), accepted: false, message: 'Optimizer is saving results' };
  } else {
    const reason = Object.assign(new Error('Optimizer stopped'), { code: 'OPTIMIZER_STOPPED' });
    job.abort.abort(reason);
    if (job.phase === 'queued') researchTaskQueueService.cancel(job.id, reason);
    if (job.phase === 'running') optimizerService.requestStop();
    stopState = { ...optimizerJobProgress(job, true), accepted: true, message: 'Optimizer stop requested' };
  }

  if (stopState.accepted) {
    websocketService.broadcast('status', 'optimizer_stop_requested', stopState);
  }

  res.json({
    success: true,
    message: stopState.message,
    data: stopState,
  });
};

// @desc    Get optimizer progress
// @route   GET /api/optimizer/progress
exports.getProgress = (req, res) => {
  const data = activeOptimizerJob ? optimizerJobProgress(activeOptimizerJob, true)
    : latestOptimizerJob ? optimizerJobProgress(latestOptimizerJob, false) : optimizerService.getProgress();
  res.json({ success: true, data });
};

// @desc    Get last optimizer result
// @route   GET /api/optimizer/result
async function withCurrentResearch(result) {
  if (!result.researchRunId) return result;
  const research = await ResearchRun.findById(result.researchRunId);
  if (!research) return result;
  return { ...result, status: research.status, holdout: research.holdout, baselines: research.baselines };
}

async function respondWithOptimizerResult(res, full) {
  if (activeOptimizerJob) {
    return res.status(409).json({ success: false, message: 'Optimizer is still running' });
  }
  if (latestOptimizerJob?.error) {
    return res.status(500).json({ success: false, message: latestOptimizerJob.error });
  }
  const result = latestOptimizerJob ? latestOptimizerJob.result : optimizerService.getLastResult();
  if (!result) return res.status(404).json({ success: false, message: 'No optimizer results available' });
  try {
    const current = await withCurrentResearch(result);
    if (activeOptimizerJob) {
      return res.status(409).json({ success: false, message: 'Optimizer is still running' });
    }
    const { allResults, ...summary } = current;
    return res.json({ success: true, data: full ? current : summary });
  } catch (err) {
    return res.status(500).json({ success: false, message: err.message });
  }
}

exports.getResult = (req, res) => respondWithOptimizerResult(res, false);

// @desc    Get full optimizer result with all combinations
// @route   GET /api/optimizer/result/full
exports.getFullResult = (req, res) => respondWithOptimizerResult(res, true);

// @desc    Get default parameter ranges for a strategy
// @route   GET /api/optimizer/ranges/:strategyType
exports.getDefaultRanges = (req, res) => {
  const ranges = optimizerService.getDefaultRanges(req.params.strategyType);
  if (!ranges) {
    return res.status(404).json({ success: false, message: 'No default ranges for this strategy' });
  }
  res.json({ success: true, data: ranges });
};

// @desc    Get optimizer history
// @route   GET /api/optimizer/history
exports.getHistory = async (req, res) => {
  try {
    const requested = Number(req.query.limit);
    const limit = Number.isFinite(requested) && requested > 0
      ? Math.min(Math.floor(requested), 100)
      : 50;
    const history = await OptimizerRun.findAll(limit);
    res.json({ success: true, data: history });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// @desc    Get latest optimizer best-result for a symbol + strategy
// @route   GET /api/optimizer/latest
exports.getLatestBestResult = async (req, res) => {
  try {
    const symbol = String(req.query.symbol || '').trim();
    const strategy = String(req.query.strategy || '').trim();

    if (!symbol || !strategy) {
      return res.status(400).json({
        success: false,
        message: 'symbol and strategy are required',
      });
    }

    const record = await OptimizerRun.findLatestBestResult(symbol, strategy);
    if (!record || !record.bestResult || !record.bestResult.parameters) {
      return res.status(404).json({
        success: false,
        message: `No optimizer best result found for ${symbol} / ${strategy}`,
      });
    }

    res.json({
      success: true,
      data: {
        historyId: record._id,
        symbol: record.symbol,
        strategy: record.strategy,
        timeframe: record.timeframe || null,
        initialBalance: record.initialBalance,
        optimizeFor: record.optimizeFor || null,
        completedAt: record.completedAt || null,
        createdAt: record.createdAt || null,
        bestResult: record.bestResult,
      },
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// @desc    Get optimizer history detail
// @route   GET /api/optimizer/history/:id
exports.getHistoryDetail = async (req, res) => {
  try {
    const record = await OptimizerRun.findById(req.params.id);
    if (!record) {
      return res.status(404).json({ success: false, message: 'Optimizer history record not found' });
    }
    res.json({ success: true, data: await withCurrentResearch(record) });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};
