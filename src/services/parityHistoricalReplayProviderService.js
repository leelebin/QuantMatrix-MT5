const SymbolCustom = require('../models/SymbolCustom');
const RiskProfile = require('../models/RiskProfile');
const { getSymbolCustomLogic } = require('../symbolCustom/registry');
const symbolCustomCandleProviderService = require('./symbolCustomCandleProviderService');
const symbolCustomBacktestRunnerService = require('./symbolCustomBacktestRunnerService');
const symbolCustomLiveRuntimeService = require('./symbolCustomLiveRuntimeService');
const researchIdentityService = require('./researchIdentityService');

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_WARMUP_DAYS = 14;

function buildProviderError(code, message, details = null) {
  const error = new Error(message);
  error.code = code;
  if (details) error.details = details;
  return error;
}

function normalizeRange({ start, end } = {}) {
  const startEpoch = new Date(start).getTime();
  const endEpoch = new Date(end).getTime();
  if (!Number.isFinite(startEpoch) || !Number.isFinite(endEpoch) || endEpoch <= startEpoch) {
    throw buildProviderError(
      'PARITY_REPLAY_RANGE_INVALID',
      'Historical parity replay requires a valid closed start/end range'
    );
  }
  return {
    start: new Date(startEpoch).toISOString(),
    end: new Date(endEpoch).toISOString(),
    startEpoch,
    endEpoch,
  };
}

async function resolveProductionStrategyDailyStop() {
  try {
    return RiskProfile.getStrategyDailyStop(await RiskProfile.getActive());
  } catch (_error) {
    return RiskProfile.getDefaultStrategyDailyStop();
  }
}

class ParityHistoricalReplayProviderService {
  constructor({
    symbolCustomModel = SymbolCustom,
    candleProvider = symbolCustomCandleProviderService,
    runner = symbolCustomBacktestRunnerService,
    getSymbolCustomLogic: logicProvider = getSymbolCustomLogic,
    liveGate = symbolCustomLiveRuntimeService.getLiveRuntimeGate,
    strategyDailyStopProvider = resolveProductionStrategyDailyStop,
    warmupDays = Number(process.env.PARITY_AUDIT_WARMUP_DAYS) || DEFAULT_WARMUP_DAYS,
  } = {}) {
    this.symbolCustomModel = symbolCustomModel;
    this.candleProvider = candleProvider;
    this.runner = runner;
    this.getSymbolCustomLogic = logicProvider;
    this.liveGate = liveGate;
    this.strategyDailyStopProvider = strategyDailyStopProvider;
    this.warmupDays = Math.max(1, Math.floor(Number(warmupDays) || DEFAULT_WARMUP_DAYS));
    this.replayRange = this.replayRange.bind(this);
  }

  async listCurrentLiveSymbolCustoms() {
    const records = await this.symbolCustomModel.findAll({ liveEnabled: true });
    return (Array.isArray(records) ? records : []).filter((record) => (
      record.liveEnabled === true && this.liveGate(record)?.allowed === true
    ));
  }

  async replaySymbolCustom(symbolCustom, range, strategyDailyStop) {
    const logicName = symbolCustom.logicName || symbolCustom.symbolCustomName;
    const logic = this.getSymbolCustomLogic(logicName);
    if (!logic || typeof logic.analyze !== 'function') {
      throw buildProviderError(
        'PARITY_REPLAY_LOGIC_UNAVAILABLE',
        `Historical parity replay logic is unavailable: ${logicName || '(empty)'}`,
        { symbolCustomId: symbolCustom._id || null, logicName }
      );
    }

    const warmupStart = new Date(range.startEpoch - (this.warmupDays * DAY_MS)).toISOString();
    const candles = await this.candleProvider.getSymbolCustomCandles({
      symbol: symbolCustom.symbol,
      timeframes: symbolCustom.timeframes || {},
      startDate: warmupStart,
      endDate: range.end,
    });
    if (!Array.isArray(candles?.entry) || candles.entry.length === 0) {
      throw buildProviderError(
        'PARITY_REPLAY_FINAL_CANDLES_UNAVAILABLE',
        `Closed-only final entry candles are unavailable for ${logicName}`,
        { symbolCustomId: symbolCustom._id || null, symbol: symbolCustom.symbol, range }
      );
    }

    const simulation = await this.runner.runSymbolCustomBacktestSimulation({
      symbolCustom,
      logic,
      logicName,
      candles,
      parameters: symbolCustom.parameters || {},
      costModel: symbolCustom.costModel || {},
      options: {
        executionMode: this.runner.EXECUTION_MODE_LIVE_PARITY,
        collectSignalReceipts: true,
        signalReceiptScope: 'live',
        tradeStartTime: warmupStart,
        tradeEndTime: range.end,
        signalReceiptStartTime: range.start,
        signalReceiptEndTime: range.end,
        sourceCandleTimeZone: symbolCustom.riskConfig?.sourceCandleTimeZone || null,
        strategyDailyStop,
        readOnly: true,
      },
    });
    if (!Array.isArray(simulation?.signalReceipts)) {
      throw buildProviderError(
        'PARITY_REPLAY_SIGNAL_RECEIPTS_UNAVAILABLE',
        `Historical runner did not return raw signal receipts for ${logicName}`,
        { symbolCustomId: symbolCustom._id || null, symbol: symbolCustom.symbol, range }
      );
    }
    const executionContract = researchIdentityService.buildSymbolCustomExecutionCodeIdentity({
      strategyType: logicName,
      logic,
    });
    return simulation.signalReceipts.map((receipt) => ({
      ...receipt,
      executionCodeIdentity: executionContract.executionCodeIdentity,
      executionCodeIdentityInputs: executionContract.executionCodeIdentityInputs,
    }));
  }

  async replayRange(inputRange) {
    const range = normalizeRange(inputRange);
    const symbolCustoms = await this.listCurrentLiveSymbolCustoms();
    const strategyDailyStop = typeof this.strategyDailyStopProvider === 'function'
      ? await this.strategyDailyStopProvider()
      : undefined;
    const receipts = [];
    const diagnostics = [];
    for (const symbolCustom of symbolCustoms) {
      const startedAt = Date.now();
      const replayed = await this.replaySymbolCustom(symbolCustom, range, strategyDailyStop);
      receipts.push(...replayed);
      diagnostics.push({
        symbolCustomId: symbolCustom._id || null,
        symbol: symbolCustom.symbol || null,
        logicName: symbolCustom.logicName || symbolCustom.symbolCustomName || null,
        signalReceipts: replayed.length,
        replayMs: Date.now() - startedAt,
      });
    }
    Object.defineProperty(receipts, 'providerDiagnostics', {
      value: {
        readOnly: true,
        executionMode: this.runner.EXECUTION_MODE_LIVE_PARITY,
        finalCandleContract: 'historical_closed_only_final',
        range: { start: range.start, end: range.end },
        warmupDays: this.warmupDays,
        symbolCustoms: diagnostics,
      },
      enumerable: false,
      configurable: true,
    });
    return receipts;
  }
}

module.exports = new ParityHistoricalReplayProviderService();
module.exports.ParityHistoricalReplayProviderService = ParityHistoricalReplayProviderService;
module.exports.DEFAULT_WARMUP_DAYS = DEFAULT_WARMUP_DAYS;
module.exports.normalizeRange = normalizeRange;
