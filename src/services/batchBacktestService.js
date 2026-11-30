const backtestEngine = require('./backtestEngine');
const historicalCandleService = require('./historicalCandleService');
const backtestSnapshotService = require('./backtestSnapshotService');
const backtestDataQualityService = require('./backtestDataQualityService');
const researchTaskQueueService = require('./researchTaskQueueService');
const researchWorkerPoolService = require('./researchWorkerPoolService');
const backtestDetailStore = require('./backtestDetailStore');
const historicalExecutionKernel = require('./historicalExecutionKernel');
const strategyEngine = require('./strategyEngine');
const { runSharedPortfolioBacktest } = require('./sharedPortfolioBacktest');
const Strategy = require('../models/Strategy');
const SymbolCustom = require('../models/SymbolCustom');
const RiskProfile = require('../models/RiskProfile');
const BatchBacktestJob = require('../models/BatchBacktestJob');
const { getAllSymbols } = require('../config/instruments');
const { getStrategyInstance } = require('./strategyInstanceService');
const symbolCustomCandleProviderService = require('./symbolCustomCandleProviderService');
const {
  FORCED_TIMEFRAME_OPTIONS,
  getStrategyExecutionConfig,
  getForcedTimeframeExecutionConfig,
  isValidForcedTimeframe,
} = require('../config/strategyExecution');
const {
  clampDateRangeToNow,
  DEFAULT_WARMUP_BARS,
  estimateFetchLimit,
  filterCandlesByRange,
  getWarmupStart,
  normalizeDateRange,
} = require('../utils/candleRange');
const {
  buildBatchAggregate,
  buildBatchReport,
  buildSharedPortfolioReport,
  filterBatchResults,
  paginateBatchResults,
  sortBatchResults,
} = require('../utils/batchBacktestAnalysis');

const RUN_MODELS = ['independent', 'shared_portfolio'];
const DEFAULT_BACKTEST_INITIAL_BALANCE = 500;
const STRATEGY_SCOPE_MODES = [
  'enabled_assigned_only',
  'all_strategies',
  'paper_enabled_symbol_customs',
];

function normalizeBoolean(value) {
  if (value === true) return true;
  if (value === false || value === undefined || value === null || value === '') return false;
  return ['true', '1', 'yes', 'on'].includes(String(value).trim().toLowerCase());
}

function buildCombinationKey(symbol, strategy) {
  return `${symbol}:${strategy}`;
}

function resolveSymbolCustomLogicName(symbolCustom = {}) {
  return String(
    symbolCustom.logicName
      || symbolCustom.registryLogicName
      || symbolCustom.symbolCustomName
      || ''
  ).trim();
}

class BatchBacktestService {
  constructor() {
    this.activeJobId = null;
  }

  get running() {
    return Boolean(this.activeJobId);
  }

  async startJob(params = {}, hooks = {}) {
    if (this.activeJobId) {
      const error = new Error('A batch backtest job is already running');
      error.statusCode = 409;
      throw error;
    }

    const normalizedRange = normalizeDateRange(params.startDate, params.endDate);
    const { start, endExclusive } = clampDateRangeToNow(normalizedRange.start, normalizedRange.endExclusive);
    const rangeEnd = new Date(endExclusive.getTime() - 1);

    const requestedStrategyScopeMode = params.strategyScopeMode || 'enabled_assigned_only';
    if (!STRATEGY_SCOPE_MODES.includes(requestedStrategyScopeMode)) {
      const error = new Error(
        `Unsupported strategyScopeMode: ${requestedStrategyScopeMode}. Expected one of: ${STRATEGY_SCOPE_MODES.join(', ')}.`
      );
      error.statusCode = 400;
      throw error;
    }
    const symbolCustomEnabled = normalizeBoolean(params.symbolCustomEnabled)
      || requestedStrategyScopeMode === 'paper_enabled_symbol_customs';
    const strategyScopeMode = symbolCustomEnabled
      ? 'paper_enabled_symbol_customs'
      : requestedStrategyScopeMode;

    const requestedRunModel = params.runModel || 'shared_portfolio';
    if (!RUN_MODELS.includes(requestedRunModel)) {
      const error = new Error(
        `Unsupported runModel: ${requestedRunModel}. Expected one of: ${RUN_MODELS.join(', ')}.`
      );
      error.statusCode = 400;
      throw error;
    }
    const runModel = symbolCustomEnabled ? 'shared_portfolio' : requestedRunModel;

    const ruinThreshold = Math.max(0, Number(params.ruinThreshold) || 0);

    const timeframeMode = params.timeframeMode || 'strategy_default';
    if (!['strategy_default', 'forced_timeframe'].includes(timeframeMode)) {
      const error = new Error(
        `Unsupported timeframeMode: ${timeframeMode}. Expected 'strategy_default' or 'forced_timeframe'.`
      );
      error.statusCode = 400;
      throw error;
    }

    let forcedTimeframe = null;
    if (timeframeMode === 'forced_timeframe') {
      forcedTimeframe = params.forcedTimeframe;
      if (!isValidForcedTimeframe(forcedTimeframe)) {
        const error = new Error(
          `Invalid forcedTimeframe: ${forcedTimeframe}. Allowed: ${FORCED_TIMEFRAME_OPTIONS.join(', ')}`
        );
        error.statusCode = 400;
        throw error;
      }
    }

    let strategyInfos = [];
    let strategyRecords = [];
    let eligibleScope;
    if (symbolCustomEnabled) {
      eligibleScope = await this._buildSymbolCustomScope();
    } else {
      strategyInfos = strategyEngine.getStrategiesInfo();
      await Strategy.initDefaults(strategyInfos);
      strategyRecords = await Strategy.findAll();
      eligibleScope = strategyScopeMode === 'all_strategies'
        ? this._buildAllStrategiesScope(strategyInfos)
        : await this._buildEligibleScope(strategyRecords);
    }

    if (eligibleScope.combinations.length === 0) {
      const error = new Error(
        symbolCustomEnabled
          ? 'No paper-enabled SymbolCustom strategies are available for batch backtest. Enable paper on at least one SymbolCustom first.'
          : strategyScopeMode === 'all_strategies'
          ? 'No strategies or symbols available for all_strategies scope.'
          : 'No enabled strategy assignments are available for batch backtest. Assign strategies to symbols in Strategies first.'
      );
      error.statusCode = 400;
      throw error;
    }

    const combinations = eligibleScope.combinations;
    const brokerValuationContracts = {};
    const valuationRequested = params.requireBrokerValuationContract === true
      || Object.keys(params.brokerValuationContracts || {}).length > 0;
    if (valuationRequested) {
      if (!symbolCustomEnabled || runModel !== 'shared_portfolio') {
        throw new Error('BROKER_VALUATION_UNSUPPORTED_BATCH_ROUTE');
      }
      for (const symbol of new Set(combinations.map((combo) => combo.symbol))) {
        const frozen = require('../utils/brokerValuationContract').freezeValuationOptions(symbol, {
          brokerValuationContract: params.brokerValuationContracts?.[symbol],
          requireBrokerValuationContract: true,
        });
        brokerValuationContracts[symbol] = frozen.brokerValuationContract;
      }
    }
    const progress = this._createProgress(combinations.length);

    const job = await BatchBacktestJob.create({
      status: 'queued',
      scope: {
        source: eligibleScope.source || 'strategy',
        symbols: eligibleScope.symbols,
        strategies: eligibleScope.strategies,
        assignmentsBySymbol: eligibleScope.assignmentsBySymbol,
        symbolCustomIds: eligibleScope.symbolCustomIds || [],
        logicNames: eligibleScope.logicNames || [],
        symbolCustomAssignments: eligibleScope.symbolCustomAssignments || [],
        eligibilityRule: eligibleScope.eligibilityRule,
      },
      runModel,
      symbolCustomEnabled,
      period: {
        start: start.toISOString(),
        end: rangeEnd.toISOString(),
      },
      initialBalance: Number(params.initialBalance) || DEFAULT_BACKTEST_INITIAL_BALANCE,
      ruinThreshold,
      strategyScopeMode,
      timeframeMode,
      forcedTimeframe,
      costModel: params.costModel || null,
      brokerValuationContracts,
      requireBrokerValuationContract: valuationRequested,
      dataPolicy: params.dataPolicy || 'strict',
      simulationContractVersion: params.simulationContractVersion || 'v2_next_bar_open',
      progress,
      aggregate: null,
      results: [],
      reportText: '',
      reportMarkdown: '',
      error: null,
      createdAt: new Date().toISOString(),
      completedAt: null,
    });

    this.activeJobId = job._id;

    setImmediate(() => {
      researchTaskQueueService.enqueue({ id: `batch-${job._id}`, type: 'batch' }, ({ workerCount }) => (
        this._runJob(job._id, hooks, { workerCount })
      )).catch((err) => {
        console.error('[Batch Backtest] Fatal job error:', err.message);
      });
    });

    return job;
  }

  async _runJob(jobId, hooks = {}, queueContext = {}) {
    const jobStartedAt = Date.now();
    const initialHeapUsed = process.memoryUsage().heapUsed;
    let progress = null;
    try {
      let job = await BatchBacktestJob.findById(jobId);
      if (!job) {
        throw new Error(`Batch backtest job not found: ${jobId}`);
      }

      if (!job.symbolCustomEnabled) {
        const strategyInfos = strategyEngine.getStrategiesInfo();
        await Strategy.initDefaults(strategyInfos);
        await Strategy.findAll();
      }

      const start = new Date(job.period.start);
      const endExclusive = new Date(new Date(job.period.end).getTime() + 1);
      let combinations = this._buildCombinationsFromScope(job.scope || {});
      if (job.symbolCustomEnabled) {
        combinations = await this._hydrateSymbolCustomCombinations(combinations);
      }
      const strategyInstancesByCombination = job.symbolCustomEnabled
        ? new Map()
        : await this._buildStrategyInstancesByCombination(combinations);
      const jobTimeframeMode = job.timeframeMode || 'strategy_default';
      const jobForcedTimeframe = jobTimeframeMode === 'forced_timeframe' ? job.forcedTimeframe || null : null;
      const jobRunModel = job.runModel || 'independent';
      const candleCache = new Map();
      candleCache.metrics = { fetchMs: 0, snapshotMs: 0, candleCount: 0, cacheHits: 0, cacheMisses: 0 };
      candleCache.dataPolicy = job.dataPolicy || 'strict';

      if (jobRunModel === 'shared_portfolio') {
        return await this._runSharedPortfolioJob(jobId, {
          job,
          combinations,
          start,
          endExclusive,
          candleCache,
          strategyInstancesByCombination,
          jobForcedTimeframe,
          hooks,
          jobStartedAt,
          initialHeapUsed,
        });
      }

      const resultsByIndex = new Array(combinations.length);
      const requestedWorkerCount = researchWorkerPoolService.isAvailable()
        ? Math.max(1, Number(queueContext.workerCount) || 1)
        : 1;
      const workerCount = Math.max(1, Math.min(requestedWorkerCount, combinations.length));

      progress = {
        ...(job.progress || this._createProgress(combinations.length)),
        total: combinations.length,
        queued: 0,
        percent: 0,
      };

      job = await BatchBacktestJob.update(jobId, {
        status: 'running',
        startedAt: new Date().toISOString(),
        progress,
      });

      let nextIndex = 0;
      let completedCount = 0;
      let progressWrite = Promise.resolve();
      const runNext = async () => {
        while (nextIndex < combinations.length) {
          const index = nextIndex;
          nextIndex += 1;
          const combo = combinations[index];
          let resultItem;
          try {
            resultItem = await this._runCombination({
              jobId,
              combo,
              start,
              endExclusive,
              initialBalance: job.initialBalance,
              candleCache,
              strategyInstance: strategyInstancesByCombination.get(
                buildCombinationKey(combo.symbol, combo.strategy)
              ) || null,
              forcedTimeframe: jobForcedTimeframe,
              costModel: job.costModel || null,
              dataPolicy: job.dataPolicy || 'strict',
              simulationContractVersion: job.simulationContractVersion || 'v2_next_bar_open',
            });
          } catch (err) {
            resultItem = {
              symbol: combo.symbol,
              strategy: combo.strategy,
              timeframe: null,
              status: this._classifyError(err),
              summary: null,
              parameters: null,
              parameterSource: null,
              error: err.message,
              backtestId: null,
            };
          }

          resultsByIndex[index] = resultItem;
          completedCount += 1;
          const completionNumber = completedCount;
          progressWrite = progressWrite.then(async () => {
            progress.current = completionNumber;
            progress.queued = Math.max(0, progress.total - progress.current);
            progress.currentSymbol = combo.symbol;
            progress.currentStrategy = combo.strategy;
            progress = this._advanceProgress(progress, resultItem.status);
            const completedResults = resultsByIndex.filter(Boolean);
            const shouldFlushResults = completionNumber === 1
              || completionNumber % 5 === 0
              || completionNumber === combinations.length;
            await BatchBacktestJob.update(jobId, {
              progress,
              ...(shouldFlushResults ? { results: completedResults } : {}),
            });
            if (typeof hooks.onProgress === 'function') {
              hooks.onProgress({
                jobId,
                status: 'running',
                progress: { ...progress },
                latestResult: resultItem,
              });
            }
          });
          await progressWrite;
        }
      };

      await Promise.all(Array.from({ length: workerCount }, () => runNext()));
      await progressWrite;
      const results = resultsByIndex.filter(Boolean);

      const reportStartedAt = Date.now();
      const aggregate = buildBatchAggregate(results, { initialBalance: job.initialBalance });
      const report = buildBatchReport(job, aggregate);
      const reportMs = Date.now() - reportStartedAt;
      const persistStartedAt = Date.now();
      const completedJob = await BatchBacktestJob.update(jobId, {
        status: 'completed',
        completedAt: new Date().toISOString(),
        progress: {
          ...progress,
          percent: 100,
          queued: 0,
        },
        aggregate,
        results,
        reportText: report.reportText,
        reportMarkdown: report.reportMarkdown,
        recommendations: report.recommendations,
        performance: {
          ...candleCache.metrics,
          simulationMs: results.reduce((sum, item) => sum + (Number(item.performance?.simulationMs) || 0), 0),
          persistMs: Date.now() - persistStartedAt,
          reportMs,
          totalMs: Date.now() - jobStartedAt,
          workerCount,
          peakMemoryEstimateBytes: Math.max(initialHeapUsed, process.memoryUsage().heapUsed),
        },
        error: null,
      });

      if (typeof hooks.onComplete === 'function') {
        hooks.onComplete(await this.getJob(jobId));
      }

      return completedJob;
    } catch (err) {
      await BatchBacktestJob.update(jobId, {
        status: 'error',
        completedAt: new Date().toISOString(),
        error: err.message,
        performance: {
          totalMs: Date.now() - jobStartedAt,
          workerCount: Math.max(1, Number(queueContext.workerCount) || 1),
          peakMemoryEstimateBytes: Math.max(initialHeapUsed, process.memoryUsage().heapUsed),
        },
        progress: progress
          ? {
              ...progress,
              queued: Math.max(0, progress.total - progress.current),
            }
          : null,
      });

      if (typeof hooks.onError === 'function') {
        hooks.onError({
          jobId,
          status: 'error',
          error: err.message,
          progress,
        });
      }

      return null;
    } finally {
      if (this.activeJobId === jobId) {
        this.activeJobId = null;
      }
    }
  }

  async _runSharedPortfolioJob(jobId, {
    job,
    combinations,
    start,
    endExclusive,
    candleCache,
    strategyInstancesByCombination,
    jobForcedTimeframe,
    hooks,
    jobStartedAt,
    initialHeapUsed,
  }) {
    const progress = {
      ...(job.progress || this._createProgress(combinations.length)),
      total: combinations.length,
      current: 0,
      queued: combinations.length,
      percent: 0,
      phase: 'prepare',
      runModel: 'shared_portfolio',
    };

    await BatchBacktestJob.update(jobId, {
      status: 'running',
      startedAt: new Date().toISOString(),
      progress,
    });

    const fetchCandles = async (symbol, timeframe, role = 'primary') => {
      return this._fetchCandlesWindow(candleCache, symbol, timeframe, start, endExclusive, role);
    };
    const fetchSymbolCustomCandles = async (symbolCustom) => {
      return this._fetchSymbolCustomCandles(candleCache, symbolCustom, start, endExclusive);
    };

    const simulationStartedAt = Date.now();
    // Freeze the active strategy-day risk settings once for all cost scenarios,
    // as the single SymbolCustom service does. Explicit per-combo settings win.
    if (combinations.some((combo) => combo.source === 'symbolCustom' || combo.symbolCustom)) {
      let strategyDailyStop;
      try {
        strategyDailyStop = RiskProfile.getStrategyDailyStop(await RiskProfile.getActive());
      } catch (_) {
        strategyDailyStop = RiskProfile.getDefaultStrategyDailyStop();
      }
      combinations = combinations.map((combo) => (combo.source === 'symbolCustom' || combo.symbolCustom) ? {
        ...combo,
        options: {
          ...(combo.options || {}),
          ...require('../utils/brokerValuationContract').freezeValuationOptions(combo.symbol, {
            brokerValuationContract: job.brokerValuationContracts?.[combo.symbol] || combo.options?.brokerValuationContract,
            requireBrokerValuationContract: job.requireBrokerValuationContract === true || combo.options?.requireBrokerValuationContract === true,
          }),
          strategyDailyStop: JSON.parse(JSON.stringify(combo.options?.strategyDailyStop || strategyDailyStop)),
        },
      } : combo);
    }
    const portfolioResult = await runSharedPortfolioBacktest({
      combinations,
      initialBalance: job.initialBalance,
      ruinThreshold: job.ruinThreshold,
      start,
      endExclusive,
      fetchCandles,
      fetchSymbolCustomCandles,
      strategyInstancesByCombination,
      forcedTimeframe: jobForcedTimeframe,
      costModel: job.costModel || null,
      costScenario: 'baseline',
      onProgress: async (update) => {
        if (update.phase === 'prepare') {
          progress.phase = 'prepare';
          progress.current = update.preparedCount || 0;
          progress.queued = Math.max(0, progress.total - progress.current);
          progress.percent = progress.total > 0
            ? Math.round((progress.current / progress.total) * 50)
            : 0;
          progress.currentSymbol = update.currentSymbol;
          progress.currentStrategy = update.currentStrategy;
        } else if (update.phase === 'simulate') {
          progress.phase = 'simulate';
          progress.percent = 50 + Math.round((update.percent || 0) * 0.5);
          progress.balance = update.balance;
          progress.openPositions = update.openPositions;
          progress.trades = update.trades;
          progress.processedEvents = update.processedEvents;
          progress.totalEvents = update.totalEvents;
        } else if (update.phase === 'bust') {
          progress.phase = 'bust';
          progress.percent = 50 + Math.round((update.percent || 0) * 0.5);
          progress.balance = update.balance;
          progress.openPositions = 0;
          progress.trades = update.trades;
          progress.processedEvents = update.processedEvents;
          progress.totalEvents = update.totalEvents;
        }

        if (typeof hooks.onProgress === 'function') {
          hooks.onProgress({
            jobId,
            status: 'running',
            runModel: 'shared_portfolio',
            progress: { ...progress },
            bust: update.bust || null,
          });
        }
      },
    });
    const costScenarios = [{ name: 'baseline', summary: portfolioResult.summary, costModelUsed: portfolioResult.costModelUsed }];
    for (const scenarioName of ['stress', 'severe']) {
      const scenarioResult = await runSharedPortfolioBacktest({
        combinations,
        initialBalance: job.initialBalance,
        ruinThreshold: job.ruinThreshold,
        start,
        endExclusive,
        fetchCandles,
        fetchSymbolCustomCandles,
        strategyInstancesByCombination,
        forcedTimeframe: jobForcedTimeframe,
        costModel: job.costModel || null,
        costScenario: scenarioName,
        onProgress: null,
      });
      costScenarios.push({ name: scenarioName, summary: scenarioResult.summary, costModelUsed: scenarioResult.costModelUsed });
    }
    portfolioResult.costScenarios = costScenarios;

    // Convert skipped entries into synthetic "results" so the results table
    // (filters + listing) continues to work for the portfolio job.
    const syntheticResults = (portfolioResult.skipped || []).map((item) => ({
      source: item.source || null,
      symbol: item.symbol,
      strategy: item.strategy,
      symbolCustomId: item.symbolCustomId || null,
      symbolCustomName: item.symbolCustomName || null,
      logicName: item.logicName || null,
      timeframe: item.timeframe || null,
      status: item.status || 'error',
      summary: null,
      parameters: null,
      parameterSource: null,
      error: item.reason || null,
      backtestId: null,
    }));
    const comboResults = Array.isArray(portfolioResult.comboResults)
      ? portfolioResult.comboResults
      : [];

    const reportStartedAt = Date.now();
    const report = buildSharedPortfolioReport(
      { ...job, runModel: 'shared_portfolio' },
      portfolioResult
    );
    const reportMs = Date.now() - reportStartedAt;

    const finalProgress = {
      ...progress,
      percent: 100,
      queued: 0,
      phase: 'completed',
      current: combinations.length,
      trades: portfolioResult.summary.totalTrades,
      balance: portfolioResult.summary.finalBalance,
      openPositions: 0,
    };

    const completedJob = await BatchBacktestJob.update(jobId, {
      status: 'completed',
      completedAt: new Date().toISOString(),
      progress: finalProgress,
      aggregate: null,
      portfolioResult,
      results: [...comboResults, ...syntheticResults],
      reportText: report.reportText,
      reportMarkdown: report.reportMarkdown,
      recommendations: report.recommendations,
      performance: {
        ...(candleCache.metrics || {}),
        simulationMs: Date.now() - simulationStartedAt,
        reportMs,
        totalMs: Date.now() - jobStartedAt,
        workerCount: 1,
        peakMemoryEstimateBytes: Math.max(initialHeapUsed, process.memoryUsage().heapUsed),
      },
      error: null,
    });

    if (typeof hooks.onComplete === 'function') {
      hooks.onComplete(await this.getJob(jobId));
    }

    return completedJob;
  }

  async _runCombination({
    jobId,
    combo,
    start,
    endExclusive,
    initialBalance,
    candleCache,
    strategyInstance = null,
    forcedTimeframe = null,
    costModel = null,
    dataPolicy = 'strict',
    simulationContractVersion = 'v2_next_bar_open',
  }) {
    const executionConfig = forcedTimeframe
      ? getForcedTimeframeExecutionConfig(combo.symbol, combo.strategy, forcedTimeframe)
      : getStrategyExecutionConfig(combo.symbol, combo.strategy);
    if (!executionConfig) {
      throw new Error(`Unknown symbol: ${combo.symbol}`);
    }

    const primaryWindow = await this._fetchCandlesWindow(
      candleCache,
      combo.symbol,
      executionConfig.timeframe,
      start,
      endExclusive,
      'primary'
    );

    if (
      !primaryWindow.candles ||
      primaryWindow.candles.length < DEFAULT_WARMUP_BARS + 2 ||
      primaryWindow.inRangeCandles.length < 50
    ) {
      return {
        symbol: combo.symbol,
        strategy: combo.strategy,
        timeframe: executionConfig.timeframe,
        higherTimeframe: executionConfig.higherTimeframe || null,
        entryTimeframe: executionConfig.entryTimeframe || null,
        status: 'insufficient_data',
        summary: null,
        parameters: null,
        parameterSource: null,
        error: `Insufficient historical data: ${primaryWindow.inRangeCandles.length} candles in range`,
        backtestId: null,
      };
    }

    let higherTfCandles = null;
    let higherWindow = null;
    if (executionConfig.higherTimeframe) {
      higherWindow = await this._fetchCandlesWindow(
        candleCache,
        combo.symbol,
        executionConfig.higherTimeframe,
        start,
        endExclusive,
        'higher'
      );
      higherTfCandles = higherWindow.candles;
    }

    let lowerTfCandles = null;
    let lowerWindow = null;
    if (executionConfig.entryTimeframe) {
      lowerWindow = await this._fetchCandlesWindow(
        candleCache,
        combo.symbol,
        executionConfig.entryTimeframe,
        start,
        endExclusive,
        'entry'
      );
      lowerTfCandles = lowerWindow.candles;
    }

    const snapshotWindows = [primaryWindow, higherWindow, lowerWindow].filter(Boolean);
    if (!candleCache.combinedSnapshots) candleCache.combinedSnapshots = new Map();
    const combinedKey = snapshotWindows
      .map((window) => `${window.snapshot.datasets[0].role}:${window.snapshot.snapshotId}`)
      .join('|');
    if (!candleCache.combinedSnapshots.has(combinedKey)) {
      const snapshotStartedAt = Date.now();
      candleCache.combinedSnapshots.set(combinedKey, backtestSnapshotService.createSnapshot({
        dataPolicy,
        metadata: { runType: 'batch_combination_dataset' },
        datasets: snapshotWindows.map((window) => ({
          role: window.snapshot.datasets[0].role,
          symbol: window.snapshot.datasets[0].symbol,
          timeframe: window.snapshot.datasets[0].timeframe,
          candles: window.candles,
          requestedRange: window.snapshot.datasets[0].range?.requested || null,
          diagnostics: window.diagnostics || null,
        })),
      }, { priority: 10 }).finally(() => {
        if (candleCache.metrics) candleCache.metrics.snapshotMs += Date.now() - snapshotStartedAt;
      }));
    }
    const combinedSnapshot = await candleCache.combinedSnapshots.get(combinedKey);
    const validity = combinedSnapshot.validity;
    const dataSnapshot = {
      snapshotId: combinedSnapshot.snapshotId,
      datasets: combinedSnapshot.datasets.map((dataset) => ({
        snapshotId: combinedSnapshot.snapshotId,
        role: dataset.role,
        symbol: dataset.symbol,
        timeframe: dataset.timeframe,
        count: dataset.count,
      })),
    };
    if (!validity.valid) {
      return {
        symbol: combo.symbol,
        strategy: combo.strategy,
        timeframe: executionConfig.timeframe,
        status: 'invalid_data',
        summary: null,
        parameters: null,
        parameterSource: null,
        error: validity.errors[0]?.message || 'Dataset failed strict integrity gate',
        validity,
        dataSnapshot,
        backtestId: null,
      };
    }
    const { datasets: verified } = await backtestSnapshotService.readExecutableSnapshot(combinedSnapshot.snapshotId);

    const tradeEnd = new Date(endExclusive.getTime() - 1);
    const runParams = {
      symbol: combo.symbol,
      strategyType: combo.strategy,
      timeframe: executionConfig.timeframe,
      candles: verified.primary,
      higherTfCandles: verified.higher || null,
      lowerTfCandles: verified.entry || null,
      initialBalance,
      tradeStartTime: start.toISOString(),
      tradeEndTime: tradeEnd.toISOString(),
      storedStrategyParameters: strategyInstance?.parameters || {},
      breakevenConfig: strategyInstance?.effectiveBreakeven
        || strategyInstance?.effectiveTradeManagement?.breakeven
        || null,
      directionControlConfig: strategyInstance?.effectiveTradeManagement?.directionControl || null,
      strategyInstance,
      executionPolicy: strategyInstance?.executionPolicy || null,
      batchJobId: jobId,
      executionConfigOverride: forcedTimeframe ? executionConfig : null,
      costModel,
      validity,
      dataSnapshot,
      snapshotStoreDir: backtestSnapshotService.getStoreDir(),
      simulationContractVersion,
      timeContract: backtestDataQualityService.TIME_CONTRACT,
    };
    delete runParams.strategyInstance;

    let result;
    if (researchWorkerPoolService.isAvailable()) {
      const backtestId = backtestDetailStore.createBacktestId();
      try {
        const handle = researchWorkerPoolService.runTask('core_backtest', {
          backtestId,
          detailStoreDir: backtestDetailStore.getStoreDir(),
          runParams: {
            ...runParams,
            candles: null,
            higherTfCandles: null,
            lowerTfCandles: null,
          },
        });
        result = await handle.promise;
        await backtestEngine.persistPreparedResult(result, {
          backtestId,
          batchJobId: jobId,
          detailRef: result.detailRef,
        });
      } catch (workerError) {
        console.warn(`[Batch Backtest] Worker fallback for ${combo.symbol}/${combo.strategy}: ${workerError.message}`);
        result = await backtestEngine.run(runParams);
      }
    } else {
      result = await backtestEngine.run(runParams);
    }

    return {
      symbol: combo.symbol,
      strategy: combo.strategy,
      timeframe: executionConfig.timeframe,
      higherTimeframe: executionConfig.higherTimeframe || null,
      entryTimeframe: executionConfig.entryTimeframe || null,
      forcedTimeframe: forcedTimeframe || null,
      higherTimeframeDisabled: executionConfig.higherTimeframeDisabled || null,
      entryTimeframeDisabled: executionConfig.entryTimeframeDisabled || null,
      status: result.summary.totalTrades > 0 ? 'completed' : 'no_trades',
      summary: result.summary,
      parameters: result.parameters,
      parameterSource: result.parameterSource,
      costModelUsed: result.costModelUsed || null,
      error: null,
      backtestId: result.backtestId,
      validity: result.validity,
      dataSnapshot: result.dataSnapshot,
      simulationContract: result.simulationContract,
      timeContract: result.timeContract,
      researchIdentity: result.researchIdentity,
      costScenarios: result.costScenarios || [],
      performance: result.performance || null,
    };
  }

  _buildCombinations(symbols, strategies) {
    const combinations = [];
    for (const symbol of symbols) {
      for (const strategy of strategies) {
        combinations.push({ symbol, strategy });
      }
    }
    return combinations;
  }

  async _buildEligibleScope(strategyRecords = []) {
    const validSymbols = getAllSymbols();
    const validSymbolSet = new Set(validSymbols);
    const assignmentsBySymbol = new Map();
    const strategies = [];
    const seenStrategies = new Set();

    for (const strategyRecord of strategyRecords) {
      if (!Array.isArray(strategyRecord.symbols)) {
        continue;
      }

      const eligibleSymbols = [];
      const symbols = [...new Set(strategyRecord.symbols)]
        .filter((symbol) => validSymbolSet.has(symbol));

      for (const symbol of symbols) {
        const strategyInstance = await getStrategyInstance(symbol, strategyRecord.name);
        if (strategyInstance.enabled === false) {
          continue;
        }
        eligibleSymbols.push(symbol);
      }

      if (eligibleSymbols.length === 0) {
        continue;
      }

      if (!seenStrategies.has(strategyRecord.name)) {
        seenStrategies.add(strategyRecord.name);
        strategies.push(strategyRecord.name);
      }

      eligibleSymbols.forEach((symbol) => {
        if (!assignmentsBySymbol.has(symbol)) {
          assignmentsBySymbol.set(symbol, []);
        }

        const assignedStrategies = assignmentsBySymbol.get(symbol);
        if (!assignedStrategies.includes(strategyRecord.name)) {
          assignedStrategies.push(strategyRecord.name);
        }
      });
    }

    const symbols = validSymbols.filter((symbol) => assignmentsBySymbol.has(symbol));
    const normalizedAssignmentsBySymbol = Object.fromEntries(
      symbols.map((symbol) => [symbol, assignmentsBySymbol.get(symbol)])
    );

    return {
      symbols,
      strategies,
      assignmentsBySymbol: normalizedAssignmentsBySymbol,
      eligibilityRule: 'enabled_assignments',
      combinations: this._buildCombinationsFromScope({
        symbols,
        strategies,
        assignmentsBySymbol: normalizedAssignmentsBySymbol,
      }),
    };
  }

  async _buildSymbolCustomScope() {
    const records = await SymbolCustom.findAll({ paperEnabled: true });
    const paperEnabledRecords = (records || []).filter((record) => record && record.paperEnabled === true);
    const symbols = [];
    const strategies = [];
    const symbolCustomIds = [];
    const logicNames = [];
    const assignmentsBySymbol = {};
    const symbolCustomAssignments = [];
    const seenSymbols = new Set();
    const seenStrategies = new Set();
    const seenLogicNames = new Set();

    for (const record of paperEnabledRecords) {
      const symbol = String(record.symbol || '').trim().toUpperCase();
      const symbolCustomName = String(record.symbolCustomName || '').trim();
      if (!symbol || !symbolCustomName) continue;

      const logicName = resolveSymbolCustomLogicName(record);
      if (!seenSymbols.has(symbol)) {
        seenSymbols.add(symbol);
        symbols.push(symbol);
      }
      if (!seenStrategies.has(symbolCustomName)) {
        seenStrategies.add(symbolCustomName);
        strategies.push(symbolCustomName);
      }
      if (logicName && !seenLogicNames.has(logicName)) {
        seenLogicNames.add(logicName);
        logicNames.push(logicName);
      }
      if (record._id) {
        symbolCustomIds.push(record._id);
      }
      if (!assignmentsBySymbol[symbol]) {
        assignmentsBySymbol[symbol] = [];
      }
      if (!assignmentsBySymbol[symbol].includes(symbolCustomName)) {
        assignmentsBySymbol[symbol].push(symbolCustomName);
      }

      symbolCustomAssignments.push({
        source: 'symbolCustom',
        symbol,
        strategy: symbolCustomName,
        symbolCustomId: record._id || null,
        symbolCustomName,
        logicName,
      });
    }

    return {
      source: 'symbolCustom',
      symbols,
      strategies,
      assignmentsBySymbol,
      symbolCustomIds,
      logicNames,
      symbolCustomAssignments,
      eligibilityRule: 'paper_enabled_symbol_customs',
      combinations: symbolCustomAssignments.map((assignment) => ({ ...assignment })),
    };
  }

  // Builds a full cross product of every registered strategy and every
  // supported symbol, irrespective of user assignments or enabled flags.
  // This is the input for the `all_strategies` scope mode, useful for
  // exploratory benchmarks across the complete strategy library.
  _buildAllStrategiesScope(strategyInfos = []) {
    const validSymbols = getAllSymbols();
    const strategies = strategyInfos
      .map((info) => (info && info.name ? info.name : null))
      .filter(Boolean);

    const assignmentsBySymbol = Object.fromEntries(
      validSymbols.map((symbol) => [symbol, [...strategies]])
    );

    return {
      symbols: validSymbols,
      strategies,
      assignmentsBySymbol,
      eligibilityRule: 'all_strategies',
      combinations: this._buildCombinationsFromScope({
        symbols: validSymbols,
        strategies,
        assignmentsBySymbol,
      }),
    };
  }

  _buildCombinationsFromScope(scope = {}) {
    if (scope.source === 'symbolCustom') {
      return (scope.symbolCustomAssignments || []).map((assignment) => ({
        source: 'symbolCustom',
        symbol: assignment.symbol,
        strategy: assignment.strategy || assignment.symbolCustomName,
        symbolCustomId: assignment.symbolCustomId || null,
        symbolCustomName: assignment.symbolCustomName || assignment.strategy,
        logicName: assignment.logicName || null,
      }));
    }

    const assignmentsBySymbol = scope.assignmentsBySymbol;
    if (assignmentsBySymbol && typeof assignmentsBySymbol === 'object' && !Array.isArray(assignmentsBySymbol)) {
      const orderedSymbols = Array.isArray(scope.symbols) && scope.symbols.length > 0
        ? scope.symbols
        : Object.keys(assignmentsBySymbol);
      const allowedStrategies = Array.isArray(scope.strategies) && scope.strategies.length > 0
        ? new Set(scope.strategies)
        : null;
      const combinations = [];
      const seen = new Set();

      for (const symbol of orderedSymbols) {
        const strategies = Array.isArray(assignmentsBySymbol[symbol]) ? assignmentsBySymbol[symbol] : [];
        for (const strategy of strategies) {
          if (allowedStrategies && !allowedStrategies.has(strategy)) {
            continue;
          }

          const key = `${symbol}:${strategy}`;
          if (seen.has(key)) {
            continue;
          }

          seen.add(key);
          combinations.push({ symbol, strategy });
        }
      }

      return combinations;
    }

    return this._buildCombinations(scope.symbols || [], scope.strategies || []);
  }

  async _buildStrategyInstancesByCombination(combinations = []) {
    const strategyInstances = new Map();

    for (const combo of combinations) {
      if (combo.source === 'symbolCustom') {
        continue;
      }
      const strategyInstance = await getStrategyInstance(combo.symbol, combo.strategy);
      strategyInstances.set(
        buildCombinationKey(combo.symbol, combo.strategy),
        strategyInstance || null
      );
    }

    return strategyInstances;
  }

  async _hydrateSymbolCustomCombinations(combinations = []) {
    const hydrated = [];
    for (const combo of combinations) {
      if (combo.source !== 'symbolCustom') {
        hydrated.push(combo);
        continue;
      }

      const symbolCustom = combo.symbolCustomId
        ? await SymbolCustom.findById(combo.symbolCustomId)
        : null;
      if (!symbolCustom || symbolCustom.paperEnabled !== true) {
        hydrated.push({
          ...combo,
          symbolCustom: null,
          missingSymbolCustom: true,
        });
        continue;
      }

      hydrated.push({
        ...combo,
        symbol: symbolCustom.symbol || combo.symbol,
        strategy: symbolCustom.symbolCustomName || combo.strategy,
        symbolCustomName: symbolCustom.symbolCustomName || combo.symbolCustomName,
        logicName: resolveSymbolCustomLogicName(symbolCustom),
        symbolCustom,
      });
    }
    return hydrated;
  }

  _createProgress(total) {
    return {
      total,
      current: 0,
      percent: 0,
      queued: total,
      completedRuns: 0,
      noTradeRuns: 0,
      insufficientDataRuns: 0,
      errorRuns: 0,
      currentSymbol: null,
      currentStrategy: null,
    };
  }

  _advanceProgress(progress, status) {
    const next = {
      ...progress,
      percent: progress.total > 0 ? Math.round((progress.current / progress.total) * 100) : 100,
    };

    if (status === 'completed') next.completedRuns += 1;
    else if (status === 'no_trades') next.noTradeRuns += 1;
    else if (status === 'insufficient_data') next.insufficientDataRuns += 1;
    else next.errorRuns += 1;

    return next;
  }

  async _fetchCandlesWindow(cache, symbol, timeframe, start, endExclusive, role = 'primary') {
    const fetchStart = getWarmupStart(start, timeframe, DEFAULT_WARMUP_BARS);
    const candleLimit = estimateFetchLimit(timeframe, fetchStart, endExclusive);
    const cacheKey = [
      symbol,
      timeframe,
      fetchStart.toISOString(),
      endExclusive.toISOString(),
      candleLimit,
      role,
    ].join(':');

    if (!cache.has(cacheKey)) {
      if (cache.metrics) cache.metrics.cacheMisses += 1;
      const requestStartedAt = Date.now();
      cache.set(cacheKey, historicalCandleService.getCandlesWindow({
        symbol,
        timeframe,
        startTime: fetchStart,
        endTime: endExclusive,
        limit: candleLimit,
      }, { priority: 10 }).then(async (window) => {
        if (cache.metrics) cache.metrics.fetchMs += Date.now() - requestStartedAt;
        const rawCandles = window.candles || [];
        const candles = filterCandlesByRange(rawCandles, fetchStart, endExclusive);
        const snapshotStartedAt = Date.now();
        const snapshot = await backtestSnapshotService.createSnapshot({
          dataPolicy: cache.dataPolicy || 'strict',
          metadata: { runType: 'batch_dataset' },
          datasets: [{
            role,
            symbol,
            timeframe,
            candles,
            requestedRange: { from: fetchStart.toISOString(), to: endExclusive.toISOString() },
            diagnostics: window.diagnostics || null,
          }],
        }, { priority: 10 });
        if (!snapshot.validity.valid) {
          const error = new Error(snapshot.validity.errors?.[0]?.message || 'Dataset failed strict integrity gate');
          error.resultStatus = 'invalid_data';
          throw error;
        }
        const { datasets: verified } = await backtestSnapshotService.readExecutableSnapshot(snapshot.snapshotId);
        const executableCandles = verified[role];
        if (cache.metrics) {
          cache.metrics.snapshotMs += Date.now() - snapshotStartedAt;
          cache.metrics.candleCount += executableCandles.length;
        }
        return {
          candles: executableCandles,
          inRangeCandles: filterCandlesByRange(executableCandles, start, endExclusive),
          fetchStart,
          endExclusive,
          diagnostics: window.diagnostics || null,
          snapshot,
        };
      }));
    } else if (cache.metrics) {
      cache.metrics.cacheHits += 1;
    }

    return cache.get(cacheKey);
  }

  async _fetchSymbolCustomCandles(cache, symbolCustom, start, endExclusive) {
    const id = symbolCustom && (symbolCustom._id || symbolCustom.symbolCustomId || symbolCustom.symbolCustomName);
    if (!symbolCustom || !id) {
      throw new Error('SymbolCustom record is required for batch historical candle fetch.');
    }

    const rangeEnd = new Date(endExclusive.getTime() - 1);
    const cacheKey = [
      'symbolCustom',
      id,
      start.toISOString(),
      rangeEnd.toISOString(),
    ].join(':');

    if (!cache.has(cacheKey)) {
      if (cache.metrics) cache.metrics.cacheMisses += 1;
      const requestStartedAt = Date.now();
      cache.set(cacheKey, symbolCustomCandleProviderService.getSymbolCustomCandles({
        symbol: symbolCustom.symbol,
        timeframes: symbolCustom.timeframes || {},
        startDate: start.toISOString(),
        endDate: rangeEnd.toISOString(),
      }).then(async (candles) => {
        if (cache.metrics) cache.metrics.fetchMs += Date.now() - requestStartedAt;
        const roleTimeframes = {
          entry: symbolCustom.timeframes?.entryTimeframe,
          setup: symbolCustom.timeframes?.setupTimeframe || symbolCustom.timeframes?.entryTimeframe,
          higher: symbolCustom.timeframes?.higherTimeframe || symbolCustom.timeframes?.setupTimeframe || symbolCustom.timeframes?.entryTimeframe,
        };
        const snapshotStartedAt = Date.now();
        const snapshot = await backtestSnapshotService.createSnapshot({
          dataPolicy: cache.dataPolicy || 'strict',
          metadata: { runType: 'batch_symbol_custom', symbolCustomId: id },
          datasets: ['entry', 'setup', 'higher']
            .filter((role) => Array.isArray(candles?.[role]) && candles[role].length)
            .map((role) => ({
              role,
              symbol: symbolCustom.symbol,
              timeframe: roleTimeframes[role],
              candles: candles[role],
              requestedRange: { from: start.toISOString(), to: rangeEnd.toISOString() },
              diagnostics: candles[role].cacheDiagnostics || null,
            })),
        }, { priority: 10 });
        if (!snapshot.validity.valid) {
          const error = new Error(snapshot.validity.errors?.[0]?.message || 'Dataset failed strict integrity gate');
          error.resultStatus = 'invalid_data';
          throw error;
        }
        const { datasets: executableCandles } = await backtestSnapshotService.readExecutableSnapshot(snapshot.snapshotId);
        if (cache.metrics) {
          cache.metrics.snapshotMs += Date.now() - snapshotStartedAt;
          cache.metrics.candleCount += ['entry', 'setup', 'higher']
            .reduce((sum, role) => sum + (executableCandles?.[role]?.length || 0), 0);
        }
        return {
          ...candles,
          ...executableCandles,
          __snapshot: snapshot,
          __dataSnapshot: { snapshotId: snapshot.snapshotId },
        };
      }));
    } else if (cache.metrics) {
      cache.metrics.cacheHits += 1;
    }

    return cache.get(cacheKey);
  }

  _classifyError(err) {
    const message = String(err && err.message ? err.message : err || '').toLowerCase();
    if (message.includes('insufficient') || message.includes('need at least') || message.includes('historical data')) {
      return 'insufficient_data';
    }
    return 'error';
  }

  async getJobs(limit = 20) {
    const jobs = await BatchBacktestJob.findAll(limit);
    return jobs.map((job) => {
      const summary = BatchBacktestJob.toSummary(job);
      // For list view only expose the portfolio summary header, not the
      // full trades/equityCurve payload (can be tens of MB on big jobs).
      if (summary.portfolioResult) {
        summary.portfolioResult = {
          runModel: summary.portfolioResult.runModel,
          initialBalance: summary.portfolioResult.initialBalance,
          finalBalance: summary.portfolioResult.finalBalance,
          summary: summary.portfolioResult.summary,
          bust: summary.portfolioResult.bust || null,
          combinationsRequested: summary.portfolioResult.combinationsRequested,
          combinationsUsed: (summary.portfolioResult.combinationsUsed || []).length,
        };
      }
      return {
        ...summary,
        reportAvailable: Boolean(job.reportText || job.reportMarkdown),
        error: job.error || null,
      };
    });
  }

  async getJob(jobId) {
    const job = await BatchBacktestJob.findById(jobId);
    if (!job) return null;

    return {
      ...BatchBacktestJob.toSummary(job),
      reportAvailable: Boolean(job.reportText || job.reportMarkdown),
      error: job.error || null,
      recommendations: job.recommendations || [],
    };
  }

  async getJobResults(jobId, query = {}) {
    const job = await BatchBacktestJob.findById(jobId);
    if (!job) return null;

    const filtered = filterBatchResults(job.results || [], {
      strategy: query.strategy || '',
      symbol: query.symbol || '',
      status: query.status || '',
      minTrades: query.minTrades,
    });
    const sorted = sortBatchResults(filtered, query.sortBy, query.sortDir);
    const paginated = paginateBatchResults(sorted, query.page, query.pageSize);

    return {
      jobId,
      items: paginated.items,
      pagination: paginated.pagination,
      filters: {
        strategy: query.strategy || '',
        symbol: query.symbol || '',
        status: query.status || '',
        minTrades: query.minTrades != null ? Number(query.minTrades) || 0 : 0,
      },
    };
  }

  async getJobReport(jobId) {
    const job = await BatchBacktestJob.findById(jobId);
    if (!job) return null;

    return {
      jobId,
      reportText: job.reportText || '',
      reportMarkdown: job.reportMarkdown || '',
      recommendations: job.recommendations || [],
    };
  }

  async getJobChildResult(jobId, backtestId) {
    const job = await BatchBacktestJob.findById(jobId);
    if (!job) return null;

    const linked = (job.results || []).find((item) => item.backtestId === backtestId);
    if (!linked) return null;

    return backtestEngine.getResult(backtestId);
  }
}

module.exports = new BatchBacktestService();
