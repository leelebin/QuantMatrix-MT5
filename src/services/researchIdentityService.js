const fs = require('fs');
const path = require('path');

const { sha256, stableStringify } = require('./backtestDataQualityService');

const STRATEGY_FILES = Object.freeze({
  TrendFollowing: 'TrendFollowingStrategy.js',
  MeanReversion: 'MeanReversionStrategy.js',
  MultiTimeframe: 'MultiTimeframeStrategy.js',
  Momentum: 'MomentumStrategy.js',
  Breakout: 'BreakoutStrategy.js',
  VolumeFlowHybrid: 'VolumeFlowHybridStrategy.js',
});

const CORE_CONTRACT_FILES = Object.freeze({
  engine: path.join(__dirname, 'backtestEngine.js'),
  management: path.join(__dirname, 'coreBacktestManagementService.js'),
  entryPolicy: path.join(__dirname, 'coreBacktestExecutionPolicy.js'),
  timeframeUtils: path.join(__dirname, '..', 'utils', 'timeframe.js'),
  structureManagement: path.join(__dirname, 'symbolCustomBacktestManagementService.js'),
  sharedPortfolio: path.join(__dirname, 'sharedPortfolioBacktest.js'),
  indicators: path.join(__dirname, 'indicatorService.js'),
  volumeFeatures: path.join(__dirname, 'volumeFeatureService.js'),
  costs: path.join(__dirname, '..', 'utils', 'backtestCostModel.js'),
  valuation: path.join(__dirname, '..', 'utils', 'instrumentValuation.js'),
  instruments: path.join(__dirname, '..', 'config', 'instruments.js'),
  strategyParameters: path.join(__dirname, '..', 'config', 'strategyParameters.js'),
  strategyExecution: path.join(__dirname, '..', 'config', 'strategyExecution.js'),
  breakeven: path.join(__dirname, 'breakevenService.js'),
  executionPolicy: path.join(__dirname, 'executionPolicyService.js'),
  directionControl: path.join(__dirname, 'directionControlEvaluator.js'),
});

const SYMBOL_CUSTOM_CONTRACT_FILES = Object.freeze({
  brokerValuationContract: path.join(__dirname, '..', 'utils', 'brokerValuationContract.js'),
  brokerSettlementContract: path.join(__dirname, '..', 'utils', 'brokerSettlementContract.js'),
  sharedPortfolio: path.join(__dirname, 'sharedPortfolioBacktest.js'),
  batchBacktestService: path.join(__dirname, 'batchBacktestService.js'),
  candleTimeLineage: path.join(__dirname, '..', 'utils', 'candleTimeLineage.js'),
  runner: path.join(__dirname, 'symbolCustomBacktestRunnerService.js'),
  symbolCustomEngine: path.join(__dirname, 'symbolCustomEngine.js'),
  executionEligibility: path.join(__dirname, 'symbolCustomExecutionEligibilityService.js'),
  executionPolicy: path.join(__dirname, 'executionPolicyService.js'),
  directionControlConfig: path.join(__dirname, 'directionControlConfig.js'),
  directionControlEvaluator: path.join(__dirname, 'directionControlEvaluator.js'),
  directionControlSummary: path.join(__dirname, 'directionControlSummary.js'),
  backtestManagement: path.join(__dirname, 'symbolCustomBacktestManagementService.js'),
  walkForwardEvidence: path.join(__dirname, 'walkForwardEvidenceContract.js'),
  promotionEvidenceAssembler: path.join(__dirname, 'symbolCustomPromotionEvidenceAssemblerService.js'),
  promotionEvidenceVerifier: path.join(__dirname, 'symbolCustomPromotionEvidenceService.js'),
  optimizer: path.join(__dirname, 'symbolCustomOptimizerService.js'),
  backtestService: path.join(__dirname, 'symbolCustomBacktestService.js'),
  historicalCandleProvider: path.join(__dirname, 'symbolCustomCandleProviderService.js'),
  liveCandleProvider: path.join(__dirname, 'symbolCustomPaperCandleProviderService.js'),
  liveRuntime: path.join(__dirname, 'symbolCustomLiveRuntimeService.js'),
  parityAuditService: path.join(__dirname, 'parityAuditService.js'),
  historicalCandleService: path.join(__dirname, 'historicalCandleService.js'),
  historicalCandleStore: path.join(__dirname, 'historicalCandleStore.js'),
  backtestSnapshotService: path.join(__dirname, 'backtestSnapshotService.js'),
  backtestDataQualityService: path.join(__dirname, 'backtestDataQualityService.js'),
  mt5Service: path.join(__dirname, 'mt5Service.js'),
  mt5Bridge: path.join(__dirname, '..', '..', 'mt5_bridge.py'),
  tradeExecutor: path.join(__dirname, 'tradeExecutor.js'),
  positionMonitor: path.join(__dirname, 'positionMonitor.js'),
  mt5Reconciliation: path.join(__dirname, '..', 'utils', 'mt5Reconciliation.js'),
  protectiveOrderService: path.join(__dirname, 'protectiveOrderService.js'),
  riskManager: path.join(__dirname, 'riskManager.js'),
  strategyDailyStopService: path.join(__dirname, 'strategyDailyStopService.js'),
  trailingStopService: path.join(__dirname, 'trailingStopService.js'),
  instrumentRegistry: path.join(__dirname, '..', 'config', 'instruments.js'),
  instrumentValuation: path.join(__dirname, '..', 'utils', 'instrumentValuation.js'),
  timeframeUtils: path.join(__dirname, '..', 'utils', 'timeframe.js'),
});

function hashFile(filePath) {
  try {
    return sha256(fs.readFileSync(filePath));
  } catch (_error) {
    return null;
  }
}

function getCoreStrategyHash(strategyType) {
  const filename = STRATEGY_FILES[strategyType];
  if (!filename) return null;
  return hashFile(path.join(__dirname, '..', 'strategies', filename));
}

function getKernelHash() {
  return hashFile(path.join(__dirname, 'historicalExecutionKernel.js'));
}

function getCoreContractHashes() {
  return Object.fromEntries(Object.entries(CORE_CONTRACT_FILES).map(([name, filePath]) => [name, hashFile(filePath)]));
}

function getSymbolCustomContractHashes() {
  return Object.fromEntries(
    Object.entries(SYMBOL_CUSTOM_CONTRACT_FILES)
      .map(([name, filePath]) => [name, hashFile(filePath)])
  );
}

function getSymbolCustomLogicModuleHash(logic) {
  const constructor = typeof logic === 'function' ? logic : logic?.constructor;
  if (!constructor || constructor === Object) return null;
  const marker = `${path.sep}src${path.sep}symbolCustom${path.sep}logics${path.sep}`;
  const moduleRecord = Object.values(require.cache).find((candidate) => (
    candidate?.filename?.includes(marker)
      && (
        candidate.exports === constructor
        || (candidate.exports && typeof candidate.exports === 'object'
          && Object.values(candidate.exports).includes(constructor))
      )
  ));
  return moduleRecord ? hashFile(moduleRecord.filename) : null;
}

function buildSymbolCustomExecutionCodeIdentity({ strategyType = null, logic = null } = {}, dependencies = {}) {
  const inputs = {
    version: 'symbol_custom_execution_code_v1',
    strategyType,
    logicSourceHash: logic ? sha256(String(logic.analyze || logic)) : null,
    logicModuleHash: logic ? getSymbolCustomLogicModuleHash(logic) : null,
    kernelHash: dependencies.kernelHash || getKernelHash(),
    symbolCustomContractHashes: dependencies.symbolCustomContractHashes || getSymbolCustomContractHashes(),
  };
  return {
    executionCodeIdentity: sha256(stableStringify(inputs)),
    executionCodeIdentityInputs: inputs,
  };
}

function cloneIdentityValue(value, fallback = null) {
  if (value === undefined) return fallback;
  return JSON.parse(JSON.stringify(value));
}

function buildSymbolCustomRiskContract({ symbolCustom = {}, strategyDailyStop = null } = {}) {
  return {
    version: 'symbol_custom_behavior_risk_contract_v1',
    symbolCustomRiskConfig: cloneIdentityValue(symbolCustom.riskConfig, {}),
    sessionFilter: cloneIdentityValue(symbolCustom.sessionFilter, {}),
    newsFilter: cloneIdentityValue(symbolCustom.newsFilter, {}),
    beConfig: cloneIdentityValue(symbolCustom.beConfig, {}),
    entryConfig: cloneIdentityValue(symbolCustom.entryConfig, {}),
    exitConfig: cloneIdentityValue(symbolCustom.exitConfig, {}),
    executionPolicy: cloneIdentityValue(symbolCustom.executionPolicy, {}),
    strategyDailyStop: cloneIdentityValue(strategyDailyStop, null),
  };
}

function buildResearchIdentity({
  source = 'core',
  strategyType = null,
  logic = null,
  parameters = {},
  dataSnapshot = null,
  timeframes = null,
  costContract = null,
  instrumentContract = null,
  riskContract = null,
  simulationContract = null,
  timeContract = null,
} = {}, dependencies = {}) {
  const symbolCustomContractHashes = source === 'symbolCustom'
    ? (dependencies.symbolCustomContractHashes || getSymbolCustomContractHashes())
    : null;
  const identity = {
    version: 'research_identity_v3',
    source,
    strategyType,
    strategySourceHash: source === 'core' ? getCoreStrategyHash(strategyType) : null,
    logicSourceHash: source === 'symbolCustom' && logic ? sha256(String(logic.analyze || logic)) : null,
    logicModuleHash: source === 'symbolCustom' && logic ? getSymbolCustomLogicModuleHash(logic) : null,
    kernelHash: getKernelHash(),
    ...(source === 'core' ? { coreContractHashes: dependencies.coreContractHashes || getCoreContractHashes() } : {}),
    symbolCustomContractHashes,
    parameters,
    snapshotIds: dataSnapshot?.snapshotIds || (dataSnapshot?.snapshotId ? [dataSnapshot.snapshotId] : []),
    timeframes,
    costContract,
    instrumentContract,
    riskContract,
    simulationContract,
    timeContract,
  };
  return {
    researchIdentity: sha256(stableStringify(identity)),
    identityInputs: identity,
  };
}

module.exports = {
  CORE_CONTRACT_FILES,
  getCoreContractHashes,
  SYMBOL_CUSTOM_CONTRACT_FILES,
  buildResearchIdentity,
  buildSymbolCustomRiskContract,
  buildSymbolCustomExecutionCodeIdentity,
  getCoreStrategyHash,
  getKernelHash,
  getSymbolCustomContractHashes,
  getSymbolCustomLogicModuleHash,
  hashFile,
};
