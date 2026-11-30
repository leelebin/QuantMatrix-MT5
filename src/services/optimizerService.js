/**
 * Strategy Parameter Optimizer
 * Runs a grid search by reusing the formal backtest engine.
 */

const os = require('os');

const backtestEngine = require('./backtestEngine');
const researchWorkerPoolService = require('./researchWorkerPoolService');
const backtestSnapshotService = require('./backtestSnapshotService');
const {
  getOptimizerParameterRanges,
} = require('../config/strategyParameters');
const {
  MAX_OPTIMIZER_COMBINATIONS,
  buildParamSpecs,
  countCombinations,
  iterateCombinations,
} = require('./optimizerGrid');
const {
  DEFAULT_OPTIMIZER_OBJECTIVE,
  DEFAULT_OPTIMIZER_MINIMUM_TRADES,
  OPTIMIZER_OBJECTIVES,
  buildMinimumTradesWarning,
  normalizeOptimizerMinimumTrades,
  normalizeOptimizerObjective,
} = require('../utils/optimizerInputs');
const {
  attachOptimizerRecommendations,
  buildRecommendationSummary,
} = require('../utils/optimizerRecommendations');

const DEFAULT_MAX_PARALLEL_WORKERS = 8;
const MIN_COMBINATIONS_PER_WORKER = 25;
const MEDIUM_DATASET_CANDLE_THRESHOLD = 120000;
const LARGE_DATASET_CANDLE_THRESHOLD = 300000;
const VERY_LARGE_DATASET_CANDLE_THRESHOLD = 900000;
const VERY_SMALL_SAMPLE_FLAG = 'VERY_SMALL_SAMPLE';
const DEFAULT_OPTIMIZER_INITIAL_BALANCE = 500;
const DEFAULT_SECONDARY_OBJECTIVES = ['robustScore', 'profitFactor', 'returnToDrawdown', 'totalTrades'];
const ROBUST_SCORE_SECONDARY_OBJECTIVES = ['profitFactor', 'returnToDrawdown', 'expectancyPerTrade', 'totalTrades'];

class OptimizerService {
  constructor() {
    this.running = false;
    this.starting = false;
    this.progress = null;
    this.lastResult = null;
    this.stopRequested = false;
    this.activeWorkers = [];
    this.activeWorkerCount = 1;
  }

  _parsePositiveInt(value) {
    const numeric = Number(value);
    if (!Number.isInteger(numeric) || numeric <= 0) {
      return null;
    }
    return numeric;
  }

  _estimateCandleLoad(candles = null, higherTfCandles = null, lowerTfCandles = null) {
    return (candles ? candles.length : 0)
      + (higherTfCandles ? higherTfCandles.length : 0)
      + (lowerTfCandles ? lowerTfCandles.length : 0);
  }

  _resolveWorkerCount({
    parallelWorkers = null,
    totalCombinations,
    candles,
    higherTfCandles = null,
    lowerTfCandles = null,
    dataSnapshot = null,
  }) {
    const logicalCpuCount = Math.max(1, Array.isArray(os.cpus()) ? os.cpus().length : 1);
    const envRequested = this._parsePositiveInt(process.env.OPTIMIZER_MAX_WORKERS);
    const configuredDefault = envRequested || Math.min(DEFAULT_MAX_PARALLEL_WORKERS, logicalCpuCount);
    let workerCount = this._parsePositiveInt(parallelWorkers) || configuredDefault;

    workerCount = Math.max(1, Math.min(workerCount, logicalCpuCount, totalCombinations));

    while (workerCount > 1 && (totalCombinations / workerCount) < MIN_COMBINATIONS_PER_WORKER) {
      workerCount -= 1;
    }

    const candleLoad = this._estimateCandleLoad(candles, higherTfCandles, lowerTfCandles);
    if (dataSnapshot?.snapshotId) {
      const estimatedPerWorker = Math.max(128 * 1024 * 1024, candleLoad * 240);
      const memoryWorkerLimit = Math.max(1, Math.floor((os.freemem() * 0.5) / estimatedPerWorker));
      workerCount = Math.min(workerCount, memoryWorkerLimit);
    } else if (candleLoad >= VERY_LARGE_DATASET_CANDLE_THRESHOLD) {
      workerCount = 1;
    } else if (candleLoad >= LARGE_DATASET_CANDLE_THRESHOLD) {
      workerCount = Math.min(workerCount, 2);
    } else if (candleLoad >= MEDIUM_DATASET_CANDLE_THRESHOLD) {
      workerCount = Math.min(workerCount, 3);
    }

    if (!researchWorkerPoolService.isAvailable()) {
      workerCount = 1;
    }

    return workerCount;
  }

  _updateProgress({ current, total, currentParams = null, onProgress = null, workerCount = 1 }) {
    this.progress = {
      current,
      total,
      percent: total > 0 ? parseFloat(((current / total) * 100).toFixed(1)) : 0,
      currentParams,
      stopRequested: this.stopRequested,
      workerCount,
    };

    if (typeof onProgress === 'function') {
      onProgress(this.progress);
    }
  }

  _getSortableSummaryValue(result, summaryKey) {
    const rawValue = result?.summary?.[summaryKey];
    if (rawValue == null) {
      return Number.NEGATIVE_INFINITY;
    }
    const value = Number(rawValue);
    return Number.isFinite(value) ? value : Number.NEGATIVE_INFINITY;
  }

  async _hydrateExecutableSnapshotParams(params = {}) {
    const snapshotId = params.dataSnapshot?.snapshotId || null;
    if (!snapshotId) return params;

    const requestedStoreDir = params.snapshotStoreDir || params.dataSnapshot?.storeDir || null;
    const snapshotOptions = requestedStoreDir ? { storeDir: requestedStoreDir } : {};
    const { datasets: { primary, higher, entry } } = await backtestSnapshotService.readExecutableSnapshot(snapshotId, snapshotOptions);
    if (!primary?.length) {
      const error = new Error(`Snapshot ${snapshotId} does not contain a primary candle dataset`);
      error.code = 'BACKTEST_SNAPSHOT_PRIMARY_DATASET_MISSING';
      error.statusCode = 409;
      throw error;
    }

    return {
      ...params,
      candles: primary,
      higherTfCandles: higher || null,
      lowerTfCandles: entry || null,
      snapshotStoreDir: backtestSnapshotService.getStoreDir(snapshotOptions),
    };
  }

  _hasVerySmallSampleWarning(result) {
    return Array.isArray(result?.summary?.warningFlags)
      && result.summary.warningFlags.includes(VERY_SMALL_SAMPLE_FLAG);
  }

  _getPrimarySortValue(result, objective) {
    const value = this._getSortableSummaryValue(result, objective.summaryKey);
    if (objective.summaryKey === 'robustScore' || !this._hasVerySmallSampleWarning(result)) {
      return value;
    }

    if (value === Number.NEGATIVE_INFINITY) {
      return value;
    }

    if (objective.summaryKey === 'profitFactor') {
      return Math.min(value, 1.2);
    }

    if (objective.summaryKey === 'winRate') {
      return Math.min(value, 0.5);
    }

    if (
      objective.summaryKey === 'returnPercent'
      || objective.summaryKey === 'sharpeRatio'
      || objective.summaryKey === 'returnToDrawdown'
      || objective.summaryKey === 'expectancyPerTrade'
      || objective.summaryKey === 'avgRealizedR'
      || objective.summaryKey === 'medianRealizedR'
    ) {
      return Math.min(value, 0);
    }

    return value * 0.5;
  }

  _getSortKeysForObjective(objective) {
    const secondaryKeys = objective.summaryKey === 'robustScore'
      ? ROBUST_SCORE_SECONDARY_OBJECTIVES
      : DEFAULT_SECONDARY_OBJECTIVES;
    return [
      { key: objective.summaryKey, primary: true },
      ...secondaryKeys
        .filter((key) => key !== objective.summaryKey)
        .map((key) => ({ key, primary: false })),
    ];
  }

  _sortResults(results, objective) {
    const sortKeys = this._getSortKeysForObjective(objective);
    results.sort((a, b) => {
      for (const sortKey of sortKeys) {
        const valueA = sortKey.primary
          ? this._getPrimarySortValue(a, objective)
          : this._getSortableSummaryValue(a, sortKey.key);
        const valueB = sortKey.primary
          ? this._getPrimarySortValue(b, objective)
          : this._getSortableSummaryValue(b, sortKey.key);
        if (valueB !== valueA) {
          return valueB - valueA;
        }
      }
      return (a.combinationIndex ?? 0) - (b.combinationIndex ?? 0);
    });
  }

  _stripInternalResultFields(results) {
    return results.map(({ combinationIndex, ...row }) => row);
  }

  _prepareOptimizerResults(results, context) {
    return attachOptimizerRecommendations(this._stripInternalResultFields(results), context);
  }

  async _runSequential(params) {
    const {
      symbol,
      strategyType,
      timeframe,
      candles,
      higherTfCandles = null,
      lowerTfCandles = null,
      initialBalance = DEFAULT_OPTIMIZER_INITIAL_BALANCE,
      costModel = null,
      tradeStartTime = null,
      tradeEndTime = null,
      storedStrategyParameters = null,
      breakevenConfig = null,
      executionPolicy = null,
      executionConfigOverride = null,
      validity = null,
      dataSnapshot = null,
      simulationContractVersion = 'v2_next_bar_open',
      timeContract = null,
      onProgress = null,
      minimumTrades = DEFAULT_OPTIMIZER_MINIMUM_TRADES,
      paramSpecs,
      totalCombinations,
      workerCount,
    } = params;

    const results = [];
    const trials = [];
    let processedCombinations = 0;

    for (const combo of iterateCombinations(paramSpecs)) {
      if (this.stopRequested) {
        break;
      }

      processedCombinations += 1;
      this._updateProgress({
        current: processedCombinations,
        total: totalCombinations,
        currentParams: combo,
        onProgress,
        workerCount,
      });

      try {
        const simulation = await backtestEngine.simulate({
          symbol,
          strategyType,
          timeframe,
          candles,
          higherTfCandles,
          lowerTfCandles,
          initialBalance,
          costModel,
          tradeStartTime,
          tradeEndTime,
          strategyParams: combo,
          storedStrategyParameters,
          breakevenConfig,
          executionPolicy,
          executionConfigOverride,
          validity,
          dataSnapshot,
          simulationContractVersion,
          timeContract,
          includeCostScenarios: false,
        });

        if (simulation.summary.totalTrades >= minimumTrades) {
          const row = {
            combinationIndex: processedCombinations - 1,
            parameters: simulation.parameters,
            parameterSource: simulation.parameterSource,
            breakevenConfigUsed: simulation.breakevenConfigUsed || breakevenConfig || null,
            volumeFlowHybridBreakdown: simulation.volumeFlowHybridBreakdown || null,
            summary: simulation.summary,
            researchIdentity: simulation.researchIdentity || null,
          };
          results.push(row);
          trials.push({ ...row, status: 'completed' });
        } else {
          trials.push({
            combinationIndex: processedCombinations - 1,
            parameters: simulation.parameters || combo,
            status: 'insufficient_trades',
            summary: simulation.summary,
            researchIdentity: simulation.researchIdentity || null,
          });
        }
      } catch (err) {
        trials.push({
          combinationIndex: processedCombinations - 1,
          parameters: combo,
          status: 'failed',
          error: err.message,
        });
      }

      if (this.stopRequested) {
        break;
      }

      if (processedCombinations % 10 === 0) {
        await new Promise((resolve) => setImmediate(resolve));
      }
    }

    return { processedCombinations, results, trials };
  }

  _buildWorkerSpecs(totalCombinations, workerCount) {
    const specs = [];
    const chunkSize = Math.ceil(totalCombinations / workerCount);

    for (let workerIndex = 0; workerIndex < workerCount; workerIndex++) {
      const startIndex = workerIndex * chunkSize;
      const endIndex = Math.min(totalCombinations, startIndex + chunkSize);
      if (startIndex >= endIndex) {
        break;
      }
      specs.push({ workerIndex, startIndex, endIndex });
    }

    return specs;
  }

  _sumProcessedCombinations(progressByWorker) {
    let total = 0;
    for (const processed of progressByWorker.values()) {
      total += processed;
    }
    return total;
  }

  async _runParallel(params) {
    const {
      symbol,
      strategyType,
      timeframe,
      candles,
      higherTfCandles = null,
      lowerTfCandles = null,
      initialBalance = DEFAULT_OPTIMIZER_INITIAL_BALANCE,
      costModel = null,
      tradeStartTime = null,
      tradeEndTime = null,
      storedStrategyParameters = null,
      breakevenConfig = null,
      executionPolicy = null,
      executionConfigOverride = null,
      validity = null,
      dataSnapshot = null,
      snapshotStoreDir = null,
      simulationContractVersion = 'v2_next_bar_open',
      timeContract = null,
      onProgress = null,
      minimumTrades = DEFAULT_OPTIMIZER_MINIMUM_TRADES,
      paramSpecs,
      totalCombinations,
      workerCount,
    } = params;

    const workerSpecs = this._buildWorkerSpecs(totalCombinations, workerCount);
    const progressByWorker = new Map(workerSpecs.map((spec) => [spec.workerIndex, 0]));
    const taskHandles = [];
    const useSnapshot = Boolean(dataSnapshot?.snapshotId);

    const sharedRunParams = {
      symbol,
      strategyType,
      timeframe,
      candles: useSnapshot ? null : candles,
      higherTfCandles: useSnapshot ? null : higherTfCandles,
      lowerTfCandles: useSnapshot ? null : lowerTfCandles,
      initialBalance,
      costModel,
      tradeStartTime,
      tradeEndTime,
      storedStrategyParameters,
      breakevenConfig,
      executionPolicy,
      executionConfigOverride,
      validity,
      dataSnapshot,
      snapshotStoreDir: useSnapshot
        ? (snapshotStoreDir || backtestSnapshotService.getStoreDir())
        : null,
      simulationContractVersion,
      timeContract,
      includeCostScenarios: false,
    };

    this.activeWorkers = taskHandles;
    this.activeWorkerCount = workerSpecs.length;

    try {
      const workerResults = await Promise.all(workerSpecs.map((spec) => {
        const progressEvery = Math.max(1, Math.min(25, Math.floor((spec.endIndex - spec.startIndex) / 50) || 1));
        const handle = researchWorkerPoolService.runTask('optimizer_chunk', {
          ...spec,
          paramSpecs,
          sharedRunParams,
          minimumTrades,
          progressEvery,
        }, {
          onProgress: (progress) => {
            progressByWorker.set(spec.workerIndex, progress.processed || 0);
            this._updateProgress({
              current: this._sumProcessedCombinations(progressByWorker),
              total: totalCombinations,
              currentParams: progress.currentParams || null,
              onProgress,
              workerCount,
            });
          },
        });
        taskHandles.push(handle);
        if (this.stopRequested) handle.cancel();
        return handle.promise.then((payload) => {
          progressByWorker.set(spec.workerIndex, payload.processedCombinations || 0);
          this._updateProgress({
            current: this._sumProcessedCombinations(progressByWorker),
            total: totalCombinations,
            currentParams: null,
            onProgress,
            workerCount,
          });
          return payload;
        });
      }));

      const results = [];
      const trials = [];
      let processedCombinations = 0;
      for (const workerResult of workerResults) {
        processedCombinations += workerResult.processedCombinations || 0;
        if (Array.isArray(workerResult.results) && workerResult.results.length > 0) {
          results.push(...workerResult.results);
        }
        if (Array.isArray(workerResult.trials) && workerResult.trials.length > 0) {
          trials.push(...workerResult.trials);
        }
      }

      return { processedCombinations, results, trials };
    } catch (err) {
      taskHandles.forEach((handle) => handle.cancel());
      throw err;
    } finally {
      this.activeWorkers = [];
      this.activeWorkerCount = 1;
    }
  }

  async run(params) {
    const runStartedAt = Date.now();
    if (this.running || this.starting) {
      throw new Error('Optimizer is already running');
    }
    this.starting = true;
    let executableParams;
    try {
      executableParams = await this._hydrateExecutableSnapshotParams(params);
      params.signal?.throwIfAborted();
    } finally {
      this.starting = false;
    }
    const {
      symbol,
      strategyType,
      timeframe,
      candles,
      higherTfCandles = null,
      lowerTfCandles = null,
      initialBalance = DEFAULT_OPTIMIZER_INITIAL_BALANCE,
      costModel = null,
      paramRanges = null,
      optimizeFor = DEFAULT_OPTIMIZER_OBJECTIVE,
      tradeStartTime = null,
      tradeEndTime = null,
      storedStrategyParameters = null,
      breakevenConfig = null,
      executionPolicy = null,
      executionConfigOverride = null,
      onProgress = null,
      minimumTrades = DEFAULT_OPTIMIZER_MINIMUM_TRADES,
      parallelWorkers = null,
      validity = null,
      dataSnapshot = null,
      snapshotStoreDir = null,
      simulationContractVersion = 'v2_next_bar_open',
      timeContract = null,
    } = executableParams;

    const objective = normalizeOptimizerObjective(optimizeFor);
    const normalizedMinimumTrades = normalizeOptimizerMinimumTrades(minimumTrades);
    const minimumTradesWarningMessage = buildMinimumTradesWarning(normalizedMinimumTrades);

    const ranges = paramRanges || getOptimizerParameterRanges(strategyType);
    if (!ranges || Object.keys(ranges).length === 0) {
      throw new Error(`No optimizer ranges for strategy: ${strategyType}`);
    }

    const paramSpecs = buildParamSpecs(ranges);
    const totalCombinations = countCombinations(paramSpecs, MAX_OPTIMIZER_COMBINATIONS);
    const workerCount = this._resolveWorkerCount({
      parallelWorkers,
      totalCombinations,
      candles,
      higherTfCandles,
      lowerTfCandles,
      dataSnapshot,
    });

    this.running = true;
    this.stopRequested = false;
    this.lastResult = null;
    this.activeWorkerCount = workerCount;
    this._updateProgress({
      current: 0,
      total: totalCombinations,
      currentParams: null,
      onProgress,
      workerCount,
    });

    console.log(
      `[Optimizer] Starting grid search: ${symbol} ${strategyType} | ${totalCombinations} combinations`
      + ` | workers: ${workerCount}`
    );

    try {
      const runState = workerCount > 1
        ? await this._runParallel({
            symbol,
            strategyType,
            timeframe,
            candles,
            higherTfCandles,
            lowerTfCandles,
            initialBalance,
            costModel,
            tradeStartTime,
            tradeEndTime,
            storedStrategyParameters,
            breakevenConfig,
            executionPolicy,
            executionConfigOverride,
            validity,
            dataSnapshot,
            snapshotStoreDir,
            simulationContractVersion,
            timeContract,
            onProgress,
            minimumTrades: normalizedMinimumTrades,
            paramSpecs,
            totalCombinations,
            workerCount,
          })
        : await this._runSequential({
            symbol,
            strategyType,
            timeframe,
            candles,
            higherTfCandles,
            lowerTfCandles,
            initialBalance,
            costModel,
            tradeStartTime,
            tradeEndTime,
            storedStrategyParameters,
            breakevenConfig,
            executionPolicy,
            executionConfigOverride,
            validity,
            dataSnapshot,
            simulationContractVersion,
            timeContract,
            onProgress,
            minimumTrades: normalizedMinimumTrades,
            paramSpecs,
            totalCombinations,
            workerCount,
          });

      this._sortResults(runState.results, objective);
      const normalizedResults = this._prepareOptimizerResults(runState.results, {
        symbol,
        strategy: strategyType,
      });
      const processedCombinations = runState.processedCombinations || 0;
      const stopped = this.stopRequested && processedCombinations < totalCombinations;
      const optimizerResult = {
        symbol,
        strategy: strategyType,
        timeframe: timeframe || null,
        initialBalance,
        totalCombinations,
        processedCombinations,
        validResults: normalizedResults.length,
        optimizeFor: objective.key,
        requestedOptimizeFor: objective.requestedKey,
        optimizeForLabel: objective.label,
        costModelUsed: costModel || null,
        minimumTrades: normalizedMinimumTrades,
        minimumTradesWarning: Boolean(minimumTradesWarningMessage),
        minimumTradesWarningMessage,
        recommendationSummary: buildRecommendationSummary(normalizedResults),
        stopped,
        status: stopped ? 'stopped' : 'completed',
        workerCount,
        breakevenConfigUsed: normalizedResults[0]?.breakevenConfigUsed || breakevenConfig || null,
        bestResult: normalizedResults[0] || null,
        top10: normalizedResults.slice(0, 10),
        allResults: normalizedResults,
        trialLedgerRows: runState.trials || [],
        completedAt: new Date().toISOString(),
        validity,
        dataSnapshot,
        simulationContract: { version: simulationContractVersion },
        timeContract,
        performance: {
          simulationMs: Date.now() - runStartedAt,
          totalMs: Date.now() - runStartedAt,
          candleCount: this._estimateCandleLoad(candles, higherTfCandles, lowerTfCandles),
          workerCount,
          peakMemoryEstimateBytes: process.memoryUsage().heapUsed,
        },
      };

      this.lastResult = optimizerResult;

      if (stopped) {
        console.log(
          `[Optimizer] Stopped: ${normalizedResults.length} valid results from `
          + `${processedCombinations}/${totalCombinations} combinations`
          + (normalizedResults[0] ? ` | Best ${objective.key}: ${normalizedResults[0].summary[objective.summaryKey]}` : '')
        );
      } else {
        console.log(
          `[Optimizer] Complete: ${normalizedResults.length} valid results from ${totalCombinations} combinations`
          + (normalizedResults[0] ? ` | Best ${objective.key}: ${normalizedResults[0].summary[objective.summaryKey]}` : '')
        );
      }

      return optimizerResult;
    } catch (err) {
      if (workerCount > 1 && researchWorkerPoolService.isAvailable()) {
        console.warn(`[Optimizer] Parallel worker run failed, falling back to sequential mode: ${err.message}`);
        this.activeWorkers = [];
        this.activeWorkerCount = 1;
        this.stopRequested = false;
        this._updateProgress({
          current: 0,
          total: totalCombinations,
          currentParams: null,
          onProgress,
          workerCount: 1,
        });

        const sequentialState = await this._runSequential({
          symbol,
          strategyType,
          timeframe,
          candles,
          higherTfCandles,
          lowerTfCandles,
          initialBalance,
          costModel,
          tradeStartTime,
          tradeEndTime,
          storedStrategyParameters,
          breakevenConfig,
          executionPolicy,
          executionConfigOverride,
          validity,
          dataSnapshot,
          simulationContractVersion,
          timeContract,
          onProgress,
          minimumTrades: normalizedMinimumTrades,
          paramSpecs,
          totalCombinations,
          workerCount: 1,
        });

        this._sortResults(sequentialState.results, objective);
        const normalizedResults = this._prepareOptimizerResults(sequentialState.results, {
          symbol,
          strategy: strategyType,
        });
        const processedCombinations = sequentialState.processedCombinations || 0;
        const stopped = this.stopRequested && processedCombinations < totalCombinations;
        const optimizerResult = {
          symbol,
          strategy: strategyType,
          timeframe: timeframe || null,
          initialBalance,
          totalCombinations,
          processedCombinations,
          validResults: normalizedResults.length,
          optimizeFor: objective.key,
          requestedOptimizeFor: objective.requestedKey,
          optimizeForLabel: objective.label,
          costModelUsed: costModel || null,
          minimumTrades: normalizedMinimumTrades,
          minimumTradesWarning: Boolean(minimumTradesWarningMessage),
          minimumTradesWarningMessage,
          recommendationSummary: buildRecommendationSummary(normalizedResults),
          stopped,
          status: stopped ? 'stopped' : 'completed',
          workerCount: 1,
          breakevenConfigUsed: normalizedResults[0]?.breakevenConfigUsed || breakevenConfig || null,
          bestResult: normalizedResults[0] || null,
          top10: normalizedResults.slice(0, 10),
          allResults: normalizedResults,
          trialLedgerRows: sequentialState.trials || [],
          completedAt: new Date().toISOString(),
          validity,
          dataSnapshot,
          simulationContract: { version: simulationContractVersion },
          timeContract,
          performance: {
            simulationMs: Date.now() - runStartedAt,
            totalMs: Date.now() - runStartedAt,
            candleCount: this._estimateCandleLoad(candles, higherTfCandles, lowerTfCandles),
            workerCount: 1,
            parallelFallbackUsed: true,
            peakMemoryEstimateBytes: process.memoryUsage().heapUsed,
          },
        };

        this.lastResult = optimizerResult;
        return optimizerResult;
      }

      throw err;
    } finally {
      this.running = false;
      this.progress = null;
      this.stopRequested = false;
      this.activeWorkers = [];
      this.activeWorkerCount = 1;
    }
  }

  requestStop() {
    if (!this.running) {
      return {
        accepted: false,
        running: false,
        progress: this.progress,
        message: 'Optimizer is not running',
      };
    }

    this.stopRequested = true;
    if (this.progress) {
      this.progress = {
        ...this.progress,
        stopRequested: true,
      };
    }

    for (const worker of this.activeWorkers) {
      try {
        if (typeof worker.cancel === 'function') worker.cancel();
        else if (typeof worker.postMessage === 'function') worker.postMessage({ type: 'stop' });
      } catch (err) {
        // Ignore stop races against worker teardown.
      }
    }

    return {
      accepted: true,
      running: true,
      progress: this.progress,
      message: 'Stop requested. Optimizer will halt after the in-flight combination(s) finish.',
    };
  }

  getProgress() {
    return {
      running: this.running,
      progress: this.progress,
      stopRequested: this.stopRequested,
      workerCount: this.activeWorkerCount,
    };
  }

  getLastResult() {
    return this.lastResult;
  }

  getDefaultRanges(strategyType) {
    return getOptimizerParameterRanges(strategyType);
  }
}

const optimizerService = new OptimizerService();
optimizerService.MAX_OPTIMIZER_COMBINATIONS = MAX_OPTIMIZER_COMBINATIONS;
optimizerService.OPTIMIZER_OBJECTIVES = OPTIMIZER_OBJECTIVES;
optimizerService.DEFAULT_OPTIMIZER_MINIMUM_TRADES = DEFAULT_OPTIMIZER_MINIMUM_TRADES;

module.exports = optimizerService;
