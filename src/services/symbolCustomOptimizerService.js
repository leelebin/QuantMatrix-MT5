const SymbolCustom = require('../models/SymbolCustom');
const SymbolCustomOptimizerRun = require('../models/SymbolCustomOptimizerRun');
const ResearchRun = require('../models/ResearchRun');
const RiskProfile = require('../models/RiskProfile');
const { getSymbolCustomLogic } = require('../symbolCustom/registry');
const symbolCustomBacktestRunnerService = require('./symbolCustomBacktestRunnerService');
const symbolCustomCandleProviderService = require('./symbolCustomCandleProviderService');
const backtestSnapshotService = require('./backtestSnapshotService');
const backtestDataQualityService = require('./backtestDataQualityService');
const researchIdentityService = require('./researchIdentityService');
const researchTrialLedgerService = require('./researchTrialLedgerService');
const walkForwardResearchService = require('./walkForwardResearchService');
const {
  buildWalkForwardEvidenceReceipt,
} = require('./symbolCustomPromotionEvidenceAssemblerService');
const { calculateBacktestRobustScore } = require('../utils/backtestRobustScore');

const PHASE_1_OPTIMIZER_STUB_MESSAGE = 'SymbolCustom optimizer execution is not implemented in Phase 1';
const DEFAULT_MAX_COMBINATIONS = 50;

function cloneValue(value) {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value));
}

function isPlainObject(value) {
  return Boolean(value)
    && typeof value === 'object'
    && !Array.isArray(value)
    && !(value instanceof Date);
}

function buildHttpError(message, statusCode, details = undefined) {
  const error = new Error(message);
  error.statusCode = statusCode;
  if (details) error.details = details;
  return error;
}

function normalizeSymbol(value) {
  return String(value || '').trim().toUpperCase();
}

function normalizeLimit(value, fallback = DEFAULT_MAX_COMBINATIONS) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) return fallback;
  return parsed;
}

function normalizeNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function roundGridNumber(value) {
  return Number(Number(value).toFixed(10));
}

function getSchemaKey(item = {}) {
  return String(item.key || item.name || '').trim();
}

function applyParameterOverrides(parameterSchema = [], parameterOverrides = {}) {
  const overrides = isPlainObject(parameterOverrides) ? parameterOverrides : {};
  return (Array.isArray(parameterSchema) ? parameterSchema : []).map((item) => {
    const key = getSchemaKey(item);
    const override = key ? overrides[key] : undefined;
    if (Array.isArray(override)) {
      return {
        ...cloneValue(item),
        type: 'enum',
        options: cloneValue(override),
      };
    }
    if (isPlainObject(override)) {
      return {
        ...cloneValue(item),
        ...cloneValue(override),
      };
    }
    if (override !== undefined) {
      return {
        ...cloneValue(item),
        default: override,
        defaultValue: override,
      };
    }
    return cloneValue(item);
  });
}

function buildNumberDimension(item, key) {
  const min = normalizeNumber(item.min);
  const max = normalizeNumber(item.max);
  const step = normalizeNumber(item.step);
  const defaultValue = normalizeNumber(item.defaultValue ?? item.default);

  if (min != null && max != null && step != null && step > 0 && max >= min) {
    const count = Math.floor((max - min) / step) + 1;
    return {
      key,
      count,
      valueAt(index) {
        return roundGridNumber(min + (index * step));
      },
    };
  }

  if (defaultValue != null) {
    return {
      key,
      count: 1,
      valueAt() {
        return defaultValue;
      },
    };
  }

  return null;
}

function buildEnumDimension(item, key) {
  const rawOptions = Array.isArray(item.options) ? item.options : [];
  const defaultValue = item.defaultValue ?? item.default;
  const options = rawOptions.length > 0 ? cloneValue(rawOptions) : (defaultValue === undefined ? [] : [defaultValue]);
  if (!options.length) return null;

  const ordered = defaultValue !== undefined && options.some((option) => option === defaultValue)
    ? [defaultValue, ...options.filter((option) => option !== defaultValue)]
    : options;

  return {
    key,
    count: ordered.length,
    valueAt(index) {
      return ordered[index];
    },
  };
}

function buildBooleanDimension(item, key) {
  const defaultValue = typeof item.defaultValue === 'boolean'
    ? item.defaultValue
    : (typeof item.default === 'boolean' ? item.default : false);
  const values = [defaultValue, !defaultValue];

  return {
    key,
    count: values.length,
    valueAt(index) {
      return values[index];
    },
  };
}

function buildDimension(item) {
  const key = getSchemaKey(item);
  if (!key) return null;

  const type = String(item.type || '').trim().toLowerCase();
  if (type === 'number') return buildNumberDimension(item, key);
  if (type === 'enum' || type === 'select') return buildEnumDimension(item, key);
  if (type === 'boolean' || type === 'bool') return buildBooleanDimension(item, key);

  const defaultValue = item.defaultValue ?? item.default;
  if (defaultValue !== undefined) {
    return {
      key,
      count: 1,
      valueAt() {
        return defaultValue;
      },
    };
  }

  return null;
}

function buildCombinationAt(dimensions, index) {
  let cursor = index;
  const combination = {};

  for (let dimensionIndex = dimensions.length - 1; dimensionIndex >= 0; dimensionIndex -= 1) {
    const dimension = dimensions[dimensionIndex];
    const valueIndex = cursor % dimension.count;
    combination[dimension.key] = dimension.valueAt(valueIndex);
    cursor = Math.floor(cursor / dimension.count);
  }

  return combination;
}

function buildParameterGridPreview(parameterSchema = [], maxCombinations = DEFAULT_MAX_COMBINATIONS) {
  const limit = normalizeLimit(maxCombinations);
  const dimensions = (Array.isArray(parameterSchema) ? parameterSchema : [])
    .map(buildDimension)
    .filter(Boolean);

  const totalCombinations = dimensions.reduce((total, dimension) => total * dimension.count, 1);
  const previewCount = Math.min(limit, totalCombinations);
  const parameterGridPreview = [];

  for (let index = 0; index < previewCount; index += 1) {
    parameterGridPreview.push(buildCombinationAt(dimensions, index));
  }

  return {
    parameterGridPreview,
    totalCombinations,
    maxCombinations: limit,
  };
}

function resolveLogicName(symbolCustom = {}) {
  return String(symbolCustom.logicName || symbolCustom.registryLogicName || symbolCustom.symbolCustomName || '').trim();
}

function buildListFilter(filter = {}) {
  const query = {};
  const symbol = normalizeSymbol(filter.symbol);
  if (symbol) query.symbol = symbol;

  for (const field of ['symbolCustomId', 'symbolCustomName', 'logicName', 'status']) {
    const value = String(filter[field] || '').trim();
    if (value) query[field] = value;
  }

  return query;
}

function normalizeResearchSummary(summary = {}, initialBalance = 500) {
  const totalTrades = Number(summary.totalTrades ?? summary.trades) || 0;
  const netProfitMoney = Number(summary.netProfitMoney ?? summary.netPnl) || 0;
  const maxDrawdownMoney = Number(summary.maxDrawdownMoney ?? summary.maxDrawdown) || 0;
  const returnPercent = initialBalance > 0 ? (netProfitMoney / initialBalance) * 100 : 0;
  const maxDrawdownPercent = initialBalance > 0 ? (maxDrawdownMoney / initialBalance) * 100 : 0;
  const averageWinMoney = Number(summary.averageWinMoney ?? summary.avgWin) || 0;
  const averageLossMoney = Math.abs(Number(summary.averageLossMoney ?? summary.avgLoss) || 0);
  const normalized = {
    ...summary,
    totalTrades,
    netProfitMoney,
    returnPercent,
    maxDrawdownMoney,
    maxDrawdownPercent,
    returnToDrawdown: maxDrawdownPercent > 0 ? returnPercent / maxDrawdownPercent : (returnPercent > 0 ? returnPercent : 0),
    expectancyPerTrade: totalTrades > 0 ? netProfitMoney / totalTrades : 0,
    averageWinMoney,
    averageLossMoney,
    avgRealizedR: Number(summary.avgRealizedR ?? summary.avgR) || 0,
    medianRealizedR: Number(summary.medianRealizedR ?? summary.avgR) || 0,
  };
  return { ...normalized, ...calculateBacktestRobustScore(normalized) };
}

function candlesThrough(candles = [], end) {
  const endMs = new Date(end).getTime();
  return (candles || []).filter((candle) => new Date(candle.time).getTime() < endMs);
}

async function buildSymbolCustomWalkForwardPromotionEvidence({
  researchRun,
  symbolCustom,
  logic,
  logicName,
  candles,
  candidate,
  costModel,
  initialBalance,
  simulationContractVersion,
  strategyDailyStop,
  valuationOptions = {},
} = {}) {
  const frozenCandidate = {
    parameterKey: candidate.parameterKey,
    parameterHash: backtestDataQualityService.sha256(
      backtestDataQualityService.stableStringify(candidate.parameters || {})
    ),
    parameters: cloneValue(candidate.parameters || {}),
    selectionRank: 1,
    selectionPolicy: 'walk_forward_rank_v1',
    researchIdentity: researchRun.researchIdentity,
    selectedAt: new Date().toISOString(),
  };
  const windows = [];
  for (const fold of researchRun.folds || []) {
    const range = fold.validation;
    const scenarioTrades = {};
    for (const costScenario of ['baseline', 'stress']) {
      const simulation = await symbolCustomBacktestRunnerService.runSymbolCustomBacktestSimulation({
        symbolCustom,
        logic,
        logicName,
        candles: {
          entry: candlesThrough(candles.entry, range.end),
          setup: candlesThrough(candles.setup || candles.entry, range.end),
          higher: candlesThrough(candles.higher || candles.entry, range.end),
        },
        parameters: frozenCandidate.parameters,
        costModel,
        initialBalance,
        options: {
          ...valuationOptions,
          tradeStartTime: range.start,
          tradeEndTime: range.end,
          costScenario,
          simulationContractVersion,
          strategyDailyStop,
        },
      });
      scenarioTrades[costScenario] = simulation.trades || [];
    }
    windows.push({
      id: fold.id,
      start: range.start,
      end: range.end,
      baselineTrades: scenarioTrades.baseline,
      stressTrades: scenarioTrades.stress,
    });
  }
  return {
    frozenCandidate,
    walkForwardReceipt: buildWalkForwardEvidenceReceipt({ researchRun, windows, frozenCandidate }),
    generation: {
      status: 'diagnostic_only',
      reasonCode: 'VALIDATION_WINDOWS_USED_FOR_SELECTION',
      source: 'symbolCustomOptimizerService',
      generatedAt: new Date().toISOString(),
    },
  };
}

async function runSymbolCustomWalkForward({
  symbolCustom,
  parameterSchema,
  preview,
  startDate,
  endDate,
  initialBalance = 500,
  minimumTrades = 10,
  costModel = {},
  dataPolicy = 'strict',
  simulationContractVersion = 'v2_next_bar_open',
  options = {},
} = {}) {
  const valuationOptions = require('../utils/brokerValuationContract').freezeValuationOptions(symbolCustom.symbol, options);
  const instrumentContract = { symbol: symbolCustom.symbol,
    ...(valuationOptions.brokerValuationContract ? { valuationContract: valuationOptions.brokerValuationContract } : {}) };
  const logicName = resolveLogicName(symbolCustom);
  const logic = getSymbolCustomLogic(logicName);
  if (!logic) throw buildHttpError(`SymbolCustom logic is not registered: ${logicName}`, 422);
  const provider = symbolCustomCandleProviderService.buildCandleProviderForSymbolCustom(symbolCustom);
  const resolved = await provider({
    symbol: symbolCustom.symbol,
    timeframes: symbolCustom.timeframes || {},
    startDate,
    endDate,
  });
  let candles = resolved?.candles || resolved;
  const datasets = [];
  for (const [role, timeframeKey] of [['entry', 'entryTimeframe'], ['setup', 'setupTimeframe'], ['higher', 'higherTimeframe']]) {
    if (!Array.isArray(candles?.[role]) || !candles[role].length) continue;
    datasets.push({
      role,
      symbol: symbolCustom.symbol,
      timeframe: symbolCustom.timeframes?.[timeframeKey] || symbolCustom.timeframes?.entryTimeframe,
      candles: candles[role],
      requestedRange: { from: new Date(startDate).toISOString(), to: new Date(endDate).toISOString() },
      diagnostics: resolved?.diagnostics?.[role] || candles[role].cacheDiagnostics || null,
    });
  }
  const snapshot = await backtestSnapshotService.createSnapshot({
    dataPolicy,
    metadata: { runType: 'symbolCustomOptimizer', symbolCustomId: symbolCustom._id, logicName },
    datasets,
  });
  if (!snapshot.validity.valid) throw buildHttpError(snapshot.validity.errors[0]?.message || 'invalid_data', 422);
  const { datasets: executableCandles } = await backtestSnapshotService.readExecutableSnapshot(snapshot.snapshotId);
  candles = { ...executableCandles };
  let strategyDailyStop;
  try {
    strategyDailyStop = RiskProfile.getStrategyDailyStop(await RiskProfile.getActive());
  } catch (_) {
    strategyDailyStop = RiskProfile.getDefaultStrategyDailyStop();
  }
  const entryCandles = candles.entry || [];
  const split = walkForwardResearchService.buildAnchoredFolds(startDate, endDate);
  const coverage = walkForwardResearchService.validateFoldCoverage(entryCandles, split);
  const combinations = preview.parameterGridPreview;
  const trialRows = [];
  const validationRows = [];
  const folds = [];
  const candlesByEnd = new Map();
  for (const fold of split.folds) {
    const stages = [];
    for (const stage of ['train', 'validation']) {
      const range = fold[stage];
      if (!candlesByEnd.has(range.end)) {
        candlesByEnd.set(range.end, {
          entry: candlesThrough(candles.entry, range.end),
          setup: candlesThrough(candles.setup || candles.entry, range.end),
          higher: candlesThrough(candles.higher || candles.entry, range.end),
        });
      }
      const stageCandles = candlesByEnd.get(range.end);
      let validResults = 0;
      for (let index = 0; index < combinations.length; index += 1) {
        const parameters = { ...(symbolCustom.parameters || {}), ...combinations[index] };
        try {
          const simulation = await symbolCustomBacktestRunnerService.runSymbolCustomBacktestSimulation({
            symbolCustom,
            logic,
            logicName,
            candles: stageCandles,
            parameters,
            costModel,
            initialBalance,
            options: {
              ...valuationOptions,
              tradeStartTime: range.start,
              tradeEndTime: range.end,
              costScenario: 'baseline',
              simulationContractVersion,
              strategyDailyStop,
            },
          });
          const summary = normalizeResearchSummary(simulation.summary, initialBalance);
          const status = summary.totalTrades >= minimumTrades ? 'completed' : 'insufficient_trades';
          const row = { combinationIndex: index, parameters, summary, status, foldId: fold.id, stage };
          trialRows.push(row);
          if (status === 'completed') {
            validResults += 1;
            if (stage === 'validation') validationRows.push(row);
          }
        } catch (error) {
          trialRows.push({ combinationIndex: index, parameters, status: 'failed', error: error.message, foldId: fold.id, stage });
        }
      }
      stages.push({ stage, period: range, processedCombinations: combinations.length, validResults });
    }
    folds.push({ ...fold, stages });
  }
  const candidates = walkForwardResearchService.buildCandidates(validationRows);
  const dataSnapshot = { snapshotId: snapshot.snapshotId };
  const riskContract = researchIdentityService.buildSymbolCustomRiskContract({
    symbolCustom,
    strategyDailyStop,
  });
  const researchIdentity = researchIdentityService.buildResearchIdentity({
    source: 'symbolCustom',
    strategyType: symbolCustom.symbolCustomName,
    logic,
    parameters: { parameterSchema },
    dataSnapshot,
    timeframes: symbolCustom.timeframes || {},
    costContract: costModel,
    instrumentContract,
    riskContract,
    simulationContract: { version: simulationContractVersion },
    timeContract: backtestDataQualityService.TIME_CONTRACT,
  }).researchIdentity;
  const researchRun = await ResearchRun.create({
    source: 'symbolCustom',
    symbol: symbolCustom.symbol,
    strategy: symbolCustom.symbolCustomName,
    symbolCustomId: symbolCustom._id,
    logicName,
    timeframe: symbolCustom.timeframes?.entryTimeframe || null,
    timeframes: symbolCustom.timeframes || {},
    period: { start: startDate, end: endDate },
    initialBalance,
    parameterSchema,
    minimumTrades,
    folds,
    foldCoverage: coverage,
    candidates: candidates.eligible,
    researchIdentity,
    dataSnapshot,
    validity: snapshot.validity,
    simulationContract: { version: simulationContractVersion },
    timeContract: backtestDataQualityService.TIME_CONTRACT,
    costContract: costModel,
    riskContract,
    instrumentContract,
    executionContext: { symbolCustomId: symbolCustom._id, logicName, valuationOptions },
    holdout: { status: 'sealed', period: split.holdout, exposedAt: null, results: null, applicable: false },
    status: candidates.eligible.length ? 'validation_complete' : 'no_eligible_candidate',
  });
  const trialLedger = await researchTrialLedgerService.writeLedger(researchRun._id, trialRows);
  const savedRun = { ...researchRun, trialLedger };
  let promotionEvidence;
  if (valuationOptions.brokerValuationContract) {
    promotionEvidence = { frozenCandidate: null, walkForwardReceipt: null,
      generation: { status: 'blocked', reasonCode: 'VALUATION_HISTORY_UNATTESTED', source: 'symbolCustomOptimizerService' } };
  } else if (candidates.eligible[0]) {
    try {
      promotionEvidence = await buildSymbolCustomWalkForwardPromotionEvidence({
        researchRun: savedRun,
        symbolCustom,
        logic,
        logicName,
        candles,
        candidate: candidates.eligible[0],
        costModel,
        initialBalance,
        simulationContractVersion,
        strategyDailyStop,
        valuationOptions,
      });
    } catch (error) {
      promotionEvidence = {
        frozenCandidate: null,
        walkForwardReceipt: null,
        generation: {
          status: 'failed',
          source: 'symbolCustomOptimizerService',
          error: error.message,
          generatedAt: new Date().toISOString(),
        },
      };
    }
  }
  return ResearchRun.update(researchRun._id, { trialLedger, promotionEvidence });
}

async function createOptimizerRun({
  symbolCustomId,
  parameterOverrides,
  maxCombinations,
  startDate,
  endDate,
  initialBalance,
  minimumTrades,
  costModel,
  dataPolicy,
  simulationContractVersion,
  options = {},
} = {}) {
  if (!symbolCustomId) {
    throw buildHttpError('symbolCustomId is required', 400, [
      { field: 'symbolCustomId', message: 'Required' },
    ]);
  }

  const symbolCustom = await SymbolCustom.findById(symbolCustomId);
  if (!symbolCustom) {
    throw buildHttpError('SymbolCustom not found', 404);
  }

  const parameterSchema = applyParameterOverrides(symbolCustom.parameterSchema || [], parameterOverrides || {});
  const preview = buildParameterGridPreview(parameterSchema, maxCombinations);

  if (startDate && endDate) {
    const researchRun = await runSymbolCustomWalkForward({
      symbolCustom,
      parameterSchema,
      preview,
      startDate,
      endDate,
      initialBalance: Number(initialBalance) > 0 ? Number(initialBalance) : 500,
      minimumTrades: Number(minimumTrades) > 0 ? Number(minimumTrades) : 10,
      costModel: isPlainObject(costModel) ? costModel : {},
      dataPolicy: dataPolicy || 'strict',
      simulationContractVersion: simulationContractVersion || 'v2_next_bar_open',
      options,
    });
    return SymbolCustomOptimizerRun.create({
      symbolCustomId: symbolCustom._id,
      symbol: symbolCustom.symbol,
      symbolCustomName: symbolCustom.symbolCustomName,
      logicName: resolveLogicName(symbolCustom),
      status: researchRun.status,
      parameterSchema,
      parameterGridPreview: preview.parameterGridPreview,
      totalCombinations: preview.totalCombinations,
      maxCombinations: preview.maxCombinations,
      results: researchRun.candidates || [],
      bestResult: researchRun.candidates?.[0] || null,
      researchRunId: researchRun._id,
      validationMode: walkForwardResearchService.VALIDATION_MODE,
      holdout: researchRun.holdout,
      dataSnapshot: researchRun.dataSnapshot,
      researchIdentity: researchRun.researchIdentity,
      message: 'SymbolCustom walk-forward validation completed; holdout remains sealed.',
      error: null,
      completedAt: new Date(),
    });
  }

  return SymbolCustomOptimizerRun.create({
    symbolCustomId: symbolCustom._id,
    symbol: symbolCustom.symbol,
    symbolCustomName: symbolCustom.symbolCustomName,
    logicName: resolveLogicName(symbolCustom),
    status: 'stub',
    parameterSchema,
    parameterGridPreview: preview.parameterGridPreview,
    totalCombinations: preview.totalCombinations,
    maxCombinations: preview.maxCombinations,
    results: [],
    bestResult: null,
    message: PHASE_1_OPTIMIZER_STUB_MESSAGE,
    error: null,
    completedAt: new Date(),
  });
}

async function listOptimizerRuns(filter = {}) {
  return SymbolCustomOptimizerRun.findAll(buildListFilter(filter));
}

async function getOptimizerRun(id) {
  return SymbolCustomOptimizerRun.findById(id);
}

async function deleteOptimizerRun(id) {
  return SymbolCustomOptimizerRun.remove(id);
}

module.exports = {
  PHASE_1_OPTIMIZER_STUB_MESSAGE,
  DEFAULT_MAX_COMBINATIONS,
  createOptimizerRun,
  listOptimizerRuns,
  getOptimizerRun,
  deleteOptimizerRun,
  buildParameterGridPreview,
  normalizeResearchSummary,
  buildSymbolCustomWalkForwardPromotionEvidence,
  runSymbolCustomWalkForward,
};
