const path = require('path');
const { parentPort } = require('worker_threads');

const dbModulePath = path.resolve(__dirname, '../config/db.js');
require.cache[dbModulePath] = {
  id: dbModulePath,
  filename: dbModulePath,
  loaded: true,
  exports: {
    backtestsDb: {
      insert: async (doc) => ({ _id: null, ...doc }),
      update: async () => 0,
      find: () => ({ sort: () => ({ limit: async () => [] }) }),
      findOne: async () => null,
      remove: async () => 0,
    },
  },
};

const backtestEngine = require('../services/backtestEngine');
const backtestDetailStore = require('../services/backtestDetailStore');
const snapshotService = require('../services/backtestSnapshotService');
const { combinationAt } = require('../services/optimizerGrid');
const { DEFAULT_OPTIMIZER_MINIMUM_TRADES } = require('../utils/optimizerInputs');

const SNAPSHOT_CACHE_LIMIT = 4;
const datasetCache = new Map();
const cancelledTasks = new Set();

function touchCache(key, value) {
  datasetCache.delete(key);
  datasetCache.set(key, value);
  while (datasetCache.size > SNAPSHOT_CACHE_LIMIT) {
    datasetCache.delete(datasetCache.keys().next().value);
  }
  return value;
}

async function readExecutableSnapshot(snapshotId, storeDir) {
  const options = storeDir ? { storeDir } : {};
  const key = `${snapshotService.getStoreDir(options)}|${snapshotId}`;
  if (datasetCache.has(key)) return touchCache(key, datasetCache.get(key));
  const { datasets } = await snapshotService.readExecutableSnapshot(snapshotId, options);
  return touchCache(key, datasets);
}

async function hydrateRunParams(sharedRunParams = {}) {
  const snapshotId = sharedRunParams.dataSnapshot?.snapshotId || null;
  if (!snapshotId) return sharedRunParams;
  const snapshotStoreDir = sharedRunParams.snapshotStoreDir || sharedRunParams.dataSnapshot?.storeDir || null;
  const { primary, higher, entry } = await readExecutableSnapshot(snapshotId, snapshotStoreDir);
  if (!primary?.length) {
    throw new Error(`Snapshot ${snapshotId} does not contain a primary candle dataset`);
  }
  return {
    ...sharedRunParams,
    candles: primary,
    higherTfCandles: higher || null,
    lowerTfCandles: entry || null,
  };
}

async function runOptimizerChunk(taskId, payload = {}) {
  const {
    startIndex,
    endIndex,
    paramSpecs,
    sharedRunParams: rawRunParams,
    minimumTrades = DEFAULT_OPTIMIZER_MINIMUM_TRADES,
    progressEvery = 1,
  } = payload;
  const sharedRunParams = await hydrateRunParams(rawRunParams);
  const results = [];
  const trials = [];
  let processed = 0;

  for (let comboIndex = startIndex; comboIndex < endIndex; comboIndex += 1) {
    if (cancelledTasks.has(taskId)) break;
    const combo = combinationAt(paramSpecs, comboIndex);
    try {
      const simulation = await backtestEngine.simulate({
        ...sharedRunParams,
        strategyParams: combo,
      });
      if (simulation.summary.totalTrades >= minimumTrades) {
        const row = {
          combinationIndex: comboIndex,
          parameters: simulation.parameters,
          parameterSource: simulation.parameterSource,
          breakevenConfigUsed: simulation.breakevenConfigUsed || sharedRunParams.breakevenConfig || null,
          volumeFlowHybridBreakdown: simulation.volumeFlowHybridBreakdown || null,
          summary: simulation.summary,
          researchIdentity: simulation.researchIdentity || null,
        };
        results.push(row);
        trials.push({ ...row, status: 'completed' });
      } else {
        trials.push({
          combinationIndex: comboIndex,
          parameters: simulation.parameters || combo,
          status: 'insufficient_trades',
          summary: simulation.summary,
          researchIdentity: simulation.researchIdentity || null,
        });
      }
    } catch (error) {
      trials.push({ combinationIndex: comboIndex, parameters: combo, status: 'failed', error: error.message });
    }
    processed += 1;
    if (processed === 1 || processed % progressEvery === 0 || comboIndex === endIndex - 1) {
      parentPort.postMessage({
        type: 'progress',
        taskId,
        progress: { processed, lastIndex: comboIndex + 1, currentParams: combo },
      });
    }
  }
  return { processedCombinations: processed, results, trials, stopped: cancelledTasks.has(taskId) };
}

async function runCoreBacktest(payload = {}) {
  const startedAt = Date.now();
  const runParams = await hydrateRunParams(payload.runParams || {});
  const simulationStartedAt = Date.now();
  const simulation = await backtestEngine.simulate({
    ...runParams,
    includeChartData: false,
    includeCostScenarios: runParams.includeCostScenarios !== false,
  });
  simulation.performance = {
    ...(simulation.performance || {}),
    simulationMs: Date.now() - simulationStartedAt,
  };
  const backtestId = payload.backtestId || backtestDetailStore.createBacktestId();
  const persistStartedAt = Date.now();
  const detailRef = await backtestDetailStore.save(
    backtestId,
    simulation,
    payload.detailStoreDir ? { storeDir: payload.detailStoreDir } : {}
  );
  simulation.performance.persistMs = Date.now() - persistStartedAt;
  simulation.performance.totalMs = Date.now() - startedAt;
  return {
    ...backtestDetailStore.compactRecord(simulation),
    backtestId,
    detailRef,
  };
}

async function executeTask(taskId, taskType, payload) {
  if (taskType === 'optimizer_chunk') return runOptimizerChunk(taskId, payload);
  if (taskType === 'core_backtest') return runCoreBacktest(payload);
  if (taskType === 'ping') return { pong: true, workerPid: process.pid, cacheEntries: datasetCache.size };
  throw new Error(`Unknown research worker task type: ${taskType}`);
}

parentPort.on('message', async (message) => {
  if (message?.type === 'cancel' && message.taskId) {
    cancelledTasks.add(message.taskId);
    return;
  }
  if (message?.type !== 'run') return;
  const { taskId, taskType, payload } = message;
  cancelledTasks.delete(taskId);
  try {
    const result = await executeTask(taskId, taskType, payload);
    parentPort.postMessage({ type: 'result', taskId, result });
  } catch (error) {
    parentPort.postMessage({
      type: 'error',
      taskId,
      error: {
        message: error.message,
        stack: error.stack,
        code: error.code || null,
        statusCode: error.statusCode || null,
      },
    });
  } finally {
    cancelledTasks.delete(taskId);
  }
});

parentPort.postMessage({ type: 'ready' });
