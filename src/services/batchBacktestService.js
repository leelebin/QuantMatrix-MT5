const backtestSnapshotService = require('./backtestSnapshotService');
const researchTaskQueueService = require('./researchTaskQueueService');
const backtestDetailStore = require('./backtestDetailStore');
const { runSharedPortfolioBacktest } = require('./sharedPortfolioBacktest');
const SymbolCustom = require('../models/SymbolCustom');
const RiskProfile = require('../models/RiskProfile');
const BatchBacktestJob = require('../models/BatchBacktestJob');
const { backtestsDb } = require('../config/db');
const symbolCustomCandleProviderService = require('./symbolCustomCandleProviderService');
const {
  clampDateRangeToNow,
  normalizeDateRange,
} = require('../utils/candleRange');
const {
  buildSharedPortfolioReport,
  filterBatchResults,
  paginateBatchResults,
  sortBatchResults,
} = require('../utils/batchBacktestAnalysis');

const RUN_MODELS = ['independent', 'shared_portfolio'];
const DEFAULT_BACKTEST_INITIAL_BALANCE = 500;

function normalizeBoolean(value) {
  if (value === true) return true;
  if (value === false || value === undefined || value === null || value === '') return false;
  return ['true', '1', 'yes', 'on'].includes(String(value).trim().toLowerCase());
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

    // Classic-strategy batch scopes ('enabled_assigned_only', 'all_strategies')
    // and the independent run model were removed with the classic strategies.
    // Batch backtests now always run paper-enabled SymbolCustoms on one shared
    // portfolio.
    const requestedStrategyScopeMode = params.strategyScopeMode || 'paper_enabled_symbol_customs';
    if (requestedStrategyScopeMode !== 'paper_enabled_symbol_customs' && !normalizeBoolean(params.symbolCustomEnabled)) {
      const error = new Error(
        `Unsupported strategyScopeMode: ${requestedStrategyScopeMode}. Classic strategies were removed; use paper_enabled_symbol_customs.`
      );
      error.statusCode = 400;
      throw error;
    }
    const requestedRunModel = params.runModel || 'shared_portfolio';
    if (!RUN_MODELS.includes(requestedRunModel)) {
      const error = new Error(
        `Unsupported runModel: ${requestedRunModel}. Expected one of: ${RUN_MODELS.join(', ')}.`
      );
      error.statusCode = 400;
      throw error;
    }
    const symbolCustomEnabled = true;
    const strategyScopeMode = 'paper_enabled_symbol_customs';
    const runModel = 'shared_portfolio';

    const ruinThreshold = Math.max(0, Number(params.ruinThreshold) || 0);

    const timeframeMode = 'strategy_default';
    const forcedTimeframe = null;
    const eligibleScope = await this._buildSymbolCustomScope();

    if (eligibleScope.combinations.length === 0) {
      const error = new Error(
        'No paper-enabled SymbolCustom strategies are available for batch backtest. Enable paper on at least one SymbolCustom first.'
      );
      error.statusCode = 400;
      throw error;
    }

    const combinations = eligibleScope.combinations;
    const brokerValuationContracts = {};
    const valuationRequested = params.requireBrokerValuationContract === true
      || Object.keys(params.brokerValuationContracts || {}).length > 0;
    if (valuationRequested) {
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

      if (!job.symbolCustomEnabled || (job.runModel || 'independent') !== 'shared_portfolio') {
        throw new Error('Classic-strategy batch jobs can no longer run: classic strategies were removed');
      }

      const start = new Date(job.period.start);
      const endExclusive = new Date(new Date(job.period.end).getTime() + 1);
      let combinations = this._buildCombinationsFromScope(job.scope || {});
      combinations = await this._hydrateSymbolCustomCombinations(combinations);
      const candleCache = new Map();
      candleCache.metrics = { fetchMs: 0, snapshotMs: 0, candleCount: 0, cacheHits: 0, cacheMisses: 0 };
      candleCache.dataPolicy = job.dataPolicy || 'strict';

      return await this._runSharedPortfolioJob(jobId, {
        job,
        combinations,
        start,
        endExclusive,
        candleCache,
        hooks,
        jobStartedAt,
        initialHeapUsed,
      });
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
      fetchSymbolCustomCandles,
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
        fetchSymbolCustomCandles,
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

    // Classic-strategy scopes were removed.
    return [];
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

    // Child results only existed for classic-strategy independent jobs; they are
    // still readable from the stored backtest records.
    const result = await backtestsDb.findOne({ _id: backtestId });
    if (!result) return null;
    const details = await backtestDetailStore.load(backtestId).catch(() => null);
    return backtestDetailStore.hydrate(result, details);
  }
}

module.exports = new BatchBacktestService();
