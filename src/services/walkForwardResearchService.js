const backtestEngine = require('./backtestEngine');
const backtestSnapshotService = require('./backtestSnapshotService');
const dataQualityService = require('./backtestDataQualityService');
const historicalExecutionKernel = require('./historicalExecutionKernel');
const optimizerService = require('./optimizerService');
const researchIdentityService = require('./researchIdentityService');
const trialLedgerService = require('./researchTrialLedgerService');
const {
  buildHoldoutEvidenceReceipt,
} = require('./symbolCustomPromotionEvidenceAssemblerService');
const ResearchRun = require('../models/ResearchRun');

const VALIDATION_MODE = 'anchored_walk_forward_v2';
const MINIMUM_RANGE_DAYS = 180;
const DEFAULT_MINIMUM_FOLD_CANDLES = 50;

function toMs(value) {
  const result = new Date(value).getTime();
  return Number.isFinite(result) ? result : null;
}

function isoAt(startMs, endMs, fraction) {
  return new Date(startMs + ((endMs - startMs) * fraction)).toISOString();
}

function buildAnchoredFolds(start, end) {
  const startMs = toMs(start);
  const endMs = toMs(end);
  if (startMs == null || endMs == null || endMs <= startMs) {
    const error = new Error('insufficient_validation_window: invalid date range');
    error.code = 'insufficient_validation_window';
    error.statusCode = 422;
    throw error;
  }
  const days = (endMs - startMs) / 86400000;
  if (days < MINIMUM_RANGE_DAYS) {
    const error = new Error(`insufficient_validation_window: ${days.toFixed(1)} days, need at least ${MINIMUM_RANGE_DAYS}`);
    error.code = 'insufficient_validation_window';
    error.statusCode = 422;
    throw error;
  }
  return {
    mode: VALIDATION_MODE,
    discovery: { start: new Date(startMs).toISOString(), end: isoAt(startMs, endMs, 0.8) },
    folds: [
      { id: 'fold_1', train: { start: new Date(startMs).toISOString(), end: isoAt(startMs, endMs, 0.5) }, validation: { start: isoAt(startMs, endMs, 0.5), end: isoAt(startMs, endMs, 0.6) } },
      { id: 'fold_2', train: { start: new Date(startMs).toISOString(), end: isoAt(startMs, endMs, 0.6) }, validation: { start: isoAt(startMs, endMs, 0.6), end: isoAt(startMs, endMs, 0.7) } },
      { id: 'fold_3', train: { start: new Date(startMs).toISOString(), end: isoAt(startMs, endMs, 0.7) }, validation: { start: isoAt(startMs, endMs, 0.7), end: isoAt(startMs, endMs, 0.8) } },
    ],
    holdout: { start: isoAt(startMs, endMs, 0.8), end: new Date(endMs).toISOString() },
    rangeDays: Number(days.toFixed(2)),
  };
}

function countCandles(candles, range) {
  const from = toMs(range.start);
  const to = toMs(range.end);
  return (candles || []).filter((candle) => {
    const time = toMs(candle.time);
    return time != null && time >= from && time < to;
  }).length;
}

function validateFoldCoverage(candles, split, minimumFoldCandles = DEFAULT_MINIMUM_FOLD_CANDLES) {
  const coverage = split.folds.map((fold) => ({
    id: fold.id,
    trainCandles: countCandles(candles, fold.train),
    validationCandles: countCandles(candles, fold.validation),
  }));
  const holdoutCandles = countCandles(candles, split.holdout);
  const invalid = coverage.find((fold) => fold.trainCandles < minimumFoldCandles || fold.validationCandles < minimumFoldCandles);
  if (invalid || holdoutCandles < minimumFoldCandles) {
    const error = new Error('insufficient_validation_window: one or more folds do not contain enough candles');
    error.code = 'insufficient_validation_window';
    error.statusCode = 422;
    error.coverage = { folds: coverage, holdoutCandles, minimumFoldCandles };
    throw error;
  }
  return { folds: coverage, holdoutCandles, minimumFoldCandles };
}

function median(values = []) {
  const sorted = values.map(Number).filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function parameterKey(parameters = {}) {
  return dataQualityService.stableStringify(parameters || {});
}

function summarizeValidationRows(rows = []) {
  const summaries = rows.map((row) => row.summary || {});
  const positiveFolds = summaries.filter((summary) => Number(summary.profitFactor) > 1 && Number(summary.returnPercent) > 0).length;
  return {
    foldCount: rows.length,
    positiveFolds,
    medianRobustScore: median(summaries.map((summary) => summary.robustScore)) ?? Number.NEGATIVE_INFINITY,
    medianProfitFactor: median(summaries.map((summary) => summary.profitFactor)) ?? 0,
    medianReturnToDrawdown: median(summaries.map((summary) => summary.returnToDrawdown)) ?? 0,
    medianTrades: median(summaries.map((summary) => summary.totalTrades)) ?? 0,
    folds: rows.map((row) => ({ foldId: row.foldId, summary: row.summary, researchIdentity: row.researchIdentity || null })),
  };
}

function compareCandidates(left, right) {
  return (right.validation.medianRobustScore - left.validation.medianRobustScore)
    || (right.validation.medianProfitFactor - left.validation.medianProfitFactor)
    || (right.validation.medianReturnToDrawdown - left.validation.medianReturnToDrawdown)
    || (right.validation.medianTrades - left.validation.medianTrades)
    || left.parameterKey.localeCompare(right.parameterKey);
}

function areGridNeighbors(left = {}, right = {}) {
  const keys = Array.from(new Set([...Object.keys(left), ...Object.keys(right)])).sort();
  let differences = 0;
  for (const key of keys) {
    if (dataQualityService.stableStringify(left[key]) !== dataQualityService.stableStringify(right[key])) differences += 1;
    if (differences > 1) return false;
  }
  return differences === 1;
}

function buildCandidates(validationRows = []) {
  const grouped = new Map();
  for (const row of validationRows) {
    const key = parameterKey(row.parameters);
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(row);
  }
  const all = Array.from(grouped.entries()).map(([key, rows]) => ({
    parameterKey: key,
    parameters: rows[0].parameters,
    validation: summarizeValidationRows(rows),
  }));
  for (const candidate of all) {
    candidate.summary = {
      robustScore: candidate.validation.medianRobustScore,
      profitFactor: candidate.validation.medianProfitFactor,
      returnToDrawdown: candidate.validation.medianReturnToDrawdown,
      totalTrades: candidate.validation.medianTrades,
      positiveValidationFolds: candidate.validation.positiveFolds,
    };
  }
  all.sort(compareCandidates);
  for (const candidate of all) {
    const neighbors = all.filter((other) => other !== candidate && areGridNeighbors(candidate.parameters, other.parameters));
    const neighborMedian = median(neighbors.map((item) => item.validation.medianRobustScore));
    candidate.stability = {
      neighborCount: neighbors.length,
      neighborMedianRobustScore: neighborMedian,
      parameterSpike: neighbors.length > 0
        && candidate.validation.medianRobustScore > 0
        && (neighborMedian == null || neighborMedian < candidate.validation.medianRobustScore * 0.7),
    };
    candidate.eligible = candidate.validation.foldCount === 3
      && candidate.validation.positiveFolds >= 2
      && !candidate.stability.parameterSpike;
  }
  return { all, eligible: all.filter((candidate) => candidate.eligible).slice(0, 10) };
}

function buildRandomBaseline(candles = [], tradeCount = 0, seed = 20260717) {
  let state = seed >>> 0;
  const random = () => {
    state = ((1664525 * state) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
  const available = Math.max(0, candles.length - 1);
  const count = Math.min(Math.max(0, Number(tradeCount) || 0), available);
  const returns = [];
  for (let index = 0; index < count; index += 1) {
    const candleIndex = Math.min(available - 1, Math.floor(random() * available));
    const entry = Number(candles[candleIndex]?.open);
    const exit = Number(candles[candleIndex + 1]?.close);
    const side = random() >= 0.5 ? 1 : -1;
    if (Number.isFinite(entry) && entry !== 0 && Number.isFinite(exit)) returns.push(side * ((exit - entry) / entry) * 100);
  }
  const totalReturnPercent = returns.reduce((sum, value) => sum + value, 0);
  return { seed, matchedTradeCount: count, totalReturnPercent: Number(totalReturnPercent.toFixed(4)), averageReturnPercent: count ? Number((totalReturnPercent / count).toFixed(6)) : 0 };
}

function buildConcentration(trades = []) {
  const profits = trades.map((trade) => Number(trade.profitLoss ?? trade.pnl) || 0);
  const positiveTotal = profits.filter((value) => value > 0).reduce((sum, value) => sum + value, 0);
  const top = [...profits].sort((a, b) => b - a).slice(0, 5).reduce((sum, value) => sum + Math.max(0, value), 0);
  const groups = { direction: {}, day: {}, month: {}, hourUtc: {} };
  for (const trade of trades) {
    const pnl = Number(trade.profitLoss ?? trade.pnl) || 0;
    const time = new Date(trade.entryTime);
    const direction = String(trade.side || trade.type || 'UNKNOWN').toUpperCase();
    const day = Number.isFinite(time.getTime()) ? time.toISOString().slice(0, 10) : 'unknown';
    const month = day.slice(0, 7);
    const hour = Number.isFinite(time.getTime()) ? String(time.getUTCHours()).padStart(2, '0') : 'unknown';
    for (const [bucket, key] of [['direction', direction], ['day', day], ['month', month], ['hourUtc', hour]]) {
      groups[bucket][key] = Number(((groups[bucket][key] || 0) + pnl).toFixed(4));
    }
  }
  return { top5ProfitShare: positiveTotal > 0 ? Number((top / positiveTotal).toFixed(4)) : 0, ...groups };
}

function resolveFrozenCandidate(run = {}, selectedAt = new Date().toISOString()) {
  const candidates = Array.isArray(run.candidates) ? run.candidates : [];
  const existing = run.promotionEvidence?.frozenCandidate || run.holdout?.frozenCandidate || null;
  const candidate = existing
    ? candidates.find((item) => parameterKey(item.parameters) === existing.parameterKey)
    : candidates[0];
  if (!candidate) return null;
  const parameterHash = dataQualityService.sha256(dataQualityService.stableStringify(candidate.parameters || {}));
  if (existing?.parameterHash && existing.parameterHash !== parameterHash) return null;
  return {
    candidate,
    receipt: {
      parameterKey: parameterKey(candidate.parameters),
      parameterHash,
      parameters: JSON.parse(JSON.stringify(candidate.parameters || {})),
      selectionRank: existing?.selectionRank || 1,
      selectionPolicy: existing?.selectionPolicy || 'walk_forward_rank_v1',
      researchIdentity: run.researchIdentity,
      selectedAt: existing?.selectedAt || selectedAt,
    },
  };
}

async function runCoreDiscovery(params = {}) {
  const runStartedAt = Date.now();
  const split = buildAnchoredFolds(params.tradeStartTime, params.tradeEndTime);
  const coverage = validateFoldCoverage(params.candles, split, params.minimumFoldCandles);
  const trialRows = [];
  const validationRows = [];
  const foldResults = [];

  for (let foldIndex = 0; foldIndex < split.folds.length; foldIndex += 1) {
    const fold = split.folds[foldIndex];
    const stages = [];
    for (const [stageIndex, stageName] of ['train', 'validation'].entries()) {
      params.signal?.throwIfAborted();
      const range = fold[stageName];
      const stageNumber = foldIndex * 2 + stageIndex;
      const result = await optimizerService.run({
        ...params,
        tradeStartTime: range.start,
        tradeEndTime: range.end,
        parallelWorkers: params.parallelWorkers || 1,
        onProgress: typeof params.onProgress === 'function'
          ? (progress) => {
            const current = stageNumber * progress.total + progress.current;
            const total = split.folds.length * 2 * progress.total;
            params.onProgress({ ...progress, current, total, percent: total ? Math.round(current / total * 1000) / 10 : 0,
              foldId: fold.id, stage: stageName, foldIndex });
          }
          : null,
      });
      params.signal?.throwIfAborted();
      if (result.stopped) throw Object.assign(new Error('Optimizer stopped'), { code: 'OPTIMIZER_STOPPED' });
      const taggedTrials = (result.trialLedgerRows || []).map((row) => ({ ...row, foldId: fold.id, stage: stageName }));
      trialRows.push(...taggedTrials);
      if (stageName === 'validation') {
        validationRows.push(...(result.allResults || []).map((row) => ({ ...row, foldId: fold.id })));
      }
      stages.push({ stage: stageName, period: range, processedCombinations: result.processedCombinations, validResults: result.validResults });
    }
    foldResults.push({ id: fold.id, train: fold.train, validation: fold.validation, stages });
  }

  params.onFinalizing?.();
  const candidates = buildCandidates(validationRows);
  const identity = researchIdentityService.buildResearchIdentity({
    source: 'core',
    strategyType: params.strategyType,
    parameters: { parameterGrid: params.paramRanges || null },
    dataSnapshot: params.dataSnapshot,
    timeframes: { primary: params.timeframe },
    costContract: params.costModel || null,
    instrumentContract: { symbol: params.symbol },
    simulationContract: { version: params.simulationContractVersion || historicalExecutionKernel.SIMULATION_CONTRACT_VERSION },
    timeContract: params.timeContract,
  }).researchIdentity;
  const run = await ResearchRun.create({
    source: 'core',
    symbol: params.symbol,
    strategy: params.strategyType,
    timeframe: params.timeframe,
    period: { start: params.tradeStartTime, end: params.tradeEndTime },
    initialBalance: params.initialBalance,
    paramRanges: params.paramRanges || null,
    minimumTrades: params.minimumTrades,
    validationMode: VALIDATION_MODE,
    folds: foldResults,
    foldCoverage: coverage,
    candidates: candidates.eligible,
    rejectedCandidateCount: candidates.all.length - candidates.eligible.length,
    researchIdentity: identity,
    dataSnapshot: params.dataSnapshot,
    validity: params.validity,
    simulationContract: { version: params.simulationContractVersion || historicalExecutionKernel.SIMULATION_CONTRACT_VERSION },
    timeContract: params.timeContract,
    costContract: params.costModel || null,
    executionContext: {
      storedStrategyParameters: params.storedStrategyParameters || null,
      breakevenConfig: params.breakevenConfig || null,
      executionPolicy: params.executionPolicy || null,
      executionConfigOverride: params.executionConfigOverride || null,
    },
    baselines: { noTrade: { trades: 0, returnPercent: 0 } },
    holdout: { status: 'sealed', period: split.holdout, exposedAt: null, results: null, applicable: false },
    status: candidates.eligible.length ? 'validation_complete' : 'no_eligible_candidate',
    performance: {
      ...(params.performance || {}),
      simulationMs: Date.now() - runStartedAt,
      totalMs: Date.now() - runStartedAt,
      candleCount: (params.candles?.length || 0)
        + (params.higherTfCandles?.length || 0)
        + (params.lowerTfCandles?.length || 0),
      workerCount: params.parallelWorkers || 1,
      peakMemoryEstimateBytes: process.memoryUsage().heapUsed,
    },
  });
  const trialLedger = await trialLedgerService.writeLedger(run._id, trialRows);
  const saved = await ResearchRun.update(run._id, { trialLedger });
  return {
    researchRun: saved,
    optimizerResult: {
      symbol: params.symbol,
      strategy: params.strategyType,
      timeframe: params.timeframe,
      initialBalance: params.initialBalance,
      minimumTrades: params.minimumTrades,
      costModelUsed: params.costModel || null,
      workerCount: saved.performance?.workerCount || 1,
      optimizeFor: 'medianRobustScore',
      validationMode: VALIDATION_MODE,
      status: saved.status,
      totalCombinations: trialRows.length,
      processedCombinations: trialRows.length,
      validResults: candidates.eligible.length,
      bestResult: candidates.eligible[0] || null,
      top10: candidates.eligible,
      allResults: candidates.all,
      folds: foldResults,
      holdout: saved.holdout,
      researchRunId: saved._id,
      researchIdentity: identity,
      validity: params.validity,
      dataSnapshot: params.dataSnapshot,
      simulationContract: saved.simulationContract,
      timeContract: params.timeContract,
      performance: saved.performance || null,
      completedAt: new Date().toISOString(),
    },
  };
}

async function loadSnapshotCandles(snapshotId, options = {}) {
  await backtestSnapshotService.assertSnapshotExecutable(snapshotId, options);
  const roles = {};
  for (const role of ['primary', 'higher', 'entry', 'setup']) {
    const dataset = await backtestSnapshotService.readDataset(snapshotId, role, options);
    if (dataset) roles[role] = dataset.candles;
  }
  if (!roles.primary && !roles.entry) {
    throw new Error('Research snapshot primary or SymbolCustom entry dataset is unavailable');
  }
  return roles;
}

async function runHoldout(runId) {
  let run = await ResearchRun.findById(runId);
  if (!run) return null;
  if (run.instrumentContract?.valuationContract?.historicalApplicability === 'UNATTESTED'
      || run.executionContext?.valuationOptions?.brokerValuationContract?.historicalApplicability === 'UNATTESTED') {
    throw Object.assign(new Error('VALUATION_HISTORY_UNATTESTED: diagnostic valuation cannot expose holdout'), { statusCode: 409 });
  }
  if (run.holdout?.status === 'exposed' || run.holdout?.status === 'passed' || run.holdout?.status === 'failed') return run;
  if (!Array.isArray(run.candidates) || !run.candidates.length) {
    const error = new Error('No validation candidate is eligible for holdout');
    error.statusCode = 409;
    throw error;
  }
  let symbolCustom = null;
  let symbolCustomLogic = null;
  if (run.source === 'symbolCustom') {
    const SymbolCustom = require('../models/SymbolCustom');
    const { getSymbolCustomLogic } = require('../symbolCustom/registry');
    symbolCustom = await SymbolCustom.findById(run.symbolCustomId);
    symbolCustomLogic = getSymbolCustomLogic(run.logicName);
    if (!symbolCustom || !symbolCustomLogic) {
      const error = new Error('SymbolCustom or registered logic is unavailable for holdout replay');
      error.statusCode = 409;
      throw error;
    }
  }
  const currentIdentity = researchIdentityService.buildResearchIdentity({
    source: run.source || 'core',
    strategyType: run.strategy,
    logic: symbolCustomLogic,
    parameters: run.source === 'symbolCustom'
      ? { parameterSchema: run.parameterSchema || null }
      : { parameterGrid: run.paramRanges || null },
    dataSnapshot: run.dataSnapshot,
    timeframes: run.source === 'symbolCustom' ? (run.timeframes || {}) : { primary: run.timeframe },
    costContract: run.costContract || null,
    instrumentContract: run.instrumentContract || { symbol: run.symbol },
    riskContract: run.riskContract || null,
    simulationContract: run.simulationContract,
    timeContract: run.timeContract,
  }).researchIdentity;
  if (currentIdentity !== run.researchIdentity) {
    return ResearchRun.update(runId, {
      status: 'identity_changed',
      holdout: { ...run.holdout, status: 'identity_changed_before_exposure', applicable: false },
    });
  }
  const frozenSelection = resolveFrozenCandidate(run);
  if (!frozenSelection) {
    return ResearchRun.update(runId, {
      status: 'identity_changed',
      holdout: { ...run.holdout, status: 'identity_changed_before_exposure', applicable: false },
    });
  }
  const selectedCandidate = frozenSelection.candidate;
  const exposedAt = new Date().toISOString();
  const exposureCount = (Number(run.holdout?.exposureCount) || 0) + 1;
  const frozenCandidate = frozenSelection.receipt;
  run = await ResearchRun.exposeHoldout(runId, {
    status: 'holdout_exposed',
    promotionEvidence: { ...(run.promotionEvidence || {}), frozenCandidate },
    holdout: {
      ...run.holdout,
      status: 'exposed',
      exposedAt,
      exposureCount,
      frozenCandidate,
      applicable: false,
    },
  });
  if (!run) return ResearchRun.findById(runId);
  const snapshotStoreDir = run.snapshotStoreDir || run.dataSnapshot?.storeDir || null;
  const candles = await loadSnapshotCandles(
    run.dataSnapshot.snapshotId,
    snapshotStoreDir ? { storeDir: snapshotStoreDir } : {}
  );
  const results = [];
  let holdoutBaselineTrades = [];
  let holdoutStressTrades = [];
  for (const candidate of [selectedCandidate]) {
    const scenarios = [];
    for (const scenarioName of ['baseline', 'stress', 'severe']) {
      const scenario = historicalExecutionKernel.buildScenarioCostModel(run.costContract || {}, scenarioName);
      let simulation;
      if (run.source === 'symbolCustom') {
        const runner = require('./symbolCustomBacktestRunnerService');
        const normalize = require('./symbolCustomOptimizerService').normalizeResearchSummary;
        const through = (series = []) => series.filter((candle) => toMs(candle.time) < toMs(run.holdout.period.end));
        simulation = await runner.runSymbolCustomBacktestSimulation({
          symbolCustom,
          logic: symbolCustomLogic,
          logicName: run.logicName,
          candles: {
            entry: through(candles.entry || candles.primary),
            setup: through(candles.setup || candles.entry || candles.primary),
            higher: through(candles.higher || candles.entry || candles.primary),
          },
          parameters: candidate.parameters,
          costModel: run.costContract || null,
          initialBalance: run.initialBalance,
          options: {
            ...(run.executionContext?.valuationOptions || {}),
            tradeStartTime: run.holdout.period.start,
            tradeEndTime: run.holdout.period.end,
            costScenario: scenarioName,
            entryDelayBars: scenario.entryDelayBars,
            simulationContractVersion: run.simulationContract.version,
            strategyDailyStop: run.riskContract?.strategyDailyStop || undefined,
          },
        });
        simulation.summary = normalize(simulation.summary, run.initialBalance);
      } else {
        simulation = await backtestEngine.simulate({
          symbol: run.symbol,
          strategyType: run.strategy,
          timeframe: run.timeframe,
          candles: candles.primary,
          higherTfCandles: candles.higher || null,
          lowerTfCandles: candles.entry || null,
          initialBalance: run.initialBalance,
          costModel: run.costContract || null,
          tradeStartTime: run.holdout.period.start,
          tradeEndTime: run.holdout.period.end,
          strategyParams: candidate.parameters,
          ...(run.executionContext || {}),
          validity: run.validity,
          dataSnapshot: run.dataSnapshot,
          simulationContractVersion: run.simulationContract.version,
          timeContract: run.timeContract,
          costScenario: scenarioName,
          entryDelayBars: scenario.entryDelayBars,
          includeCostScenarios: false,
        });
      }
      scenarios.push({ name: scenarioName, summary: simulation.summary, trades: simulation.trades, researchIdentity: simulation.researchIdentity || run.researchIdentity });
    }
    holdoutBaselineTrades = scenarios.find((scenario) => scenario.name === 'baseline')?.trades || [];
    holdoutStressTrades = scenarios.find((scenario) => scenario.name === 'stress')?.trades || [];
    const passedCostGate = scenarios.every((scenario) => Number(scenario.summary.profitFactor) > 1 && Number(scenario.summary.returnPercent) > 0);
    results.push({
      parameters: candidate.parameters,
      validation: candidate.validation,
      stability: candidate.stability,
      scenarios: scenarios.map(({ trades, ...scenario }) => scenario),
      passedCostGate,
      concentration: buildConcentration(scenarios[0].trades),
    });
  }
  const bestTrades = results[0]?.scenarios?.[0]?.summary?.totalTrades || 0;
  const baselineCandles = candles.entry || candles.primary;
  const holdoutCandles = baselineCandles.filter((candle) => {
    const time = toMs(candle.time);
    return time >= toMs(run.holdout.period.start) && time < toMs(run.holdout.period.end);
  });
  const passed = results.some((result) => result.passedCostGate && result.stability?.parameterSpike !== true);
  const holdout = {
    ...run.holdout,
    status: passed ? 'passed' : 'failed',
    exposedAt,
    exposureCount,
    frozenResearchIdentity: run.researchIdentity,
    frozenCandidate,
    applicable: passed,
    results,
  };
  const holdoutReceipt = buildHoldoutEvidenceReceipt({
    researchRun: { ...run, holdout },
    baselineTrades: holdoutBaselineTrades,
    stressTrades: holdoutStressTrades,
  });
  holdout.promotionApplicable = holdoutReceipt.evidence.status === 'passed';
  return ResearchRun.update(runId, {
    status: passed ? 'holdout_passed' : 'holdout_failed',
    baselines: {
      noTrade: { trades: 0, returnPercent: 0 },
      matchedFrequencyRandom: buildRandomBaseline(holdoutCandles, bestTrades),
    },
    promotionEvidence: { ...(run.promotionEvidence || {}), frozenCandidate, holdoutReceipt },
    holdout,
  });
}

module.exports = {
  DEFAULT_MINIMUM_FOLD_CANDLES,
  MINIMUM_RANGE_DAYS,
  VALIDATION_MODE,
  areGridNeighbors,
  buildAnchoredFolds,
  buildCandidates,
  buildConcentration,
  buildRandomBaseline,
  loadSnapshotCandles,
  median,
  parameterKey,
  resolveFrozenCandidate,
  runCoreDiscovery,
  runHoldout,
  summarizeValidationRows,
  validateFoldCoverage,
};
