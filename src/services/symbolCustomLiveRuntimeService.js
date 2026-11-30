const SymbolCustom = require('../models/SymbolCustom');
const Position = require('../models/Position');
const RiskProfile = require('../models/RiskProfile');
const symbolCustomEngine = require('./symbolCustomEngine');
const parityAuditService = require('./parityAuditService');
const researchIdentityService = require('./researchIdentityService');
const { getSymbolCustomLogic } = require('../symbolCustom/registry');
const { getInstrument } = require('../config/instruments');
const {
  XAUUSD_EMA50_PULLBACK_TREND_V1,
} = require('../symbolCustom/logics/XauusdEma50PullbackTrendV1');
const {
  XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1,
} = require('../symbolCustom/logics/XauusdLiquidityProbabilityScalpV1');
const {
  US30_PROBABILITY_RANGE_SCALPER_V1,
} = require('../symbolCustom/logics/Us30ProbabilityRangeScalperV1');

const SYMBOL_CUSTOM_LIVE_ENABLED_ENV = 'SYMBOL_CUSTOM_LIVE_ENABLED';
const SYMBOL_CUSTOM_LIVE_EXECUTION_ENABLED_ENV = 'SYMBOL_CUSTOM_LIVE_EXECUTION_ENABLED';
const SYMBOL_CUSTOM_LIVE_ALLOWED_LOGICS_ENV = 'SYMBOL_CUSTOM_LIVE_ALLOWED_LOGICS';
const SYMBOL_CUSTOM_LIVE_RUNTIME_DISABLED = 'SYMBOL_CUSTOM_LIVE_RUNTIME_DISABLED';
const SYMBOL_CUSTOM_LIVE_EXECUTION_DISABLED = 'SYMBOL_CUSTOM_LIVE_EXECUTION_DISABLED';
const SYMBOL_CUSTOM_LIVE_SIGNAL_HANDLER_NOT_AVAILABLE = 'SYMBOL_CUSTOM_LIVE_SIGNAL_HANDLER_NOT_AVAILABLE';
const SYMBOL_CUSTOM_LIVE_LOGIC_NOT_ALLOWED = 'SYMBOL_CUSTOM_LIVE_LOGIC_NOT_ALLOWED';
const SYMBOL_CUSTOM_LIVE_NOT_PRIMARY = 'SYMBOL_CUSTOM_LIVE_NOT_PRIMARY';
const SYMBOL_CUSTOM_CANDLE_PROVIDER_REQUIRED = 'SYMBOL_CUSTOM_CANDLE_PROVIDER_REQUIRED';
const SYMBOL_CUSTOM_LIVE_DUPLICATE_SIGNAL = 'SYMBOL_CUSTOM_LIVE_DUPLICATE_SIGNAL';
const SYMBOL_CUSTOM_LIVE_OPEN_POSITION_EXISTS = 'SYMBOL_CUSTOM_LIVE_OPEN_POSITION_EXISTS';
const SYMBOL_CUSTOM_LIVE_EXECUTION_REJECTED = 'SYMBOL_CUSTOM_LIVE_EXECUTION_REJECTED';
const SYMBOL_CUSTOM_LIVE_STALE_SIGNAL = 'SYMBOL_CUSTOM_LIVE_STALE_SIGNAL';
const SYMBOL_CUSTOM_LIVE_SOURCE_CANDLE_REQUIRED = 'SYMBOL_CUSTOM_LIVE_SOURCE_CANDLE_REQUIRED';
const SYMBOL_CUSTOM_LIVE_PIPELINE_STALE = 'SYMBOL_CUSTOM_LIVE_PIPELINE_STALE';
const SYMBOL_CUSTOM_LIVE_EXECUTION_CLAIM_FAILED = 'SYMBOL_CUSTOM_LIVE_EXECUTION_CLAIM_FAILED';
const SYMBOL_CUSTOM_LIVE_EXECUTION_CLAIM_UNCERTAIN = 'SYMBOL_CUSTOM_LIVE_EXECUTION_CLAIM_UNCERTAIN';
const SYMBOL_CUSTOM_LIVE_EXECUTION_OUTCOME_UNCERTAIN = 'SYMBOL_CUSTOM_LIVE_EXECUTION_OUTCOME_UNCERTAIN';
const DEFAULT_SCAN_INTERVAL_MS = 15 * 1000;
const DEFAULT_MAX_PIPELINE_AGE_MS = 60 * 1000;
const MAX_LAST_SIGNALS = 20;
const DEFAULT_LIVE_ALLOWED_LOGICS = Object.freeze([
  XAUUSD_EMA50_PULLBACK_TREND_V1,
  XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1,
  US30_PROBABILITY_RANGE_SCALPER_V1,
]);
const LIVE_ALLOWED_LOGICS = DEFAULT_LIVE_ALLOWED_LOGICS;

let running = false;
let timer = null;
let runtimeGetCandlesFn = null;
let runtimeActiveProfile = null;
let lastScanAt = null;
let lastError = null;
let activeLiveCustoms = 0;
let lastSignalCount = 0;
let lastSignals = [];
let lastScanSummary = null;
let activeScanPromise = null;
let activeScanId = null;
let scanSequence = 0;

function isEnabled() {
  return process.env[SYMBOL_CUSTOM_LIVE_ENABLED_ENV] === 'true';
}

function isExecutionEnabled() {
  return process.env[SYMBOL_CUSTOM_LIVE_EXECUTION_ENABLED_ENV] === 'true';
}

function cloneValue(value) {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value));
}

function parseLiveAllowedLogics(value) {
  return String(value || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function getLiveAllowedLogics() {
  const configured = parseLiveAllowedLogics(process.env[SYMBOL_CUSTOM_LIVE_ALLOWED_LOGICS_ENV]);
  return configured.length > 0 ? configured : [...DEFAULT_LIVE_ALLOWED_LOGICS];
}

function buildHttpError(message, statusCode, details = []) {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.details = details;
  return error;
}

function getLogicName(symbolCustom = {}) {
  return String(
    symbolCustom.logicName
      || symbolCustom.registryLogicName
      || symbolCustom.symbolCustomName
      || ''
  ).trim();
}

function isLiveTradeSignal(signal = {}) {
  return signal.signal === 'BUY' || signal.signal === 'SELL';
}

function parseTimeframeMs(timeframe) {
  const match = String(timeframe || '').trim().toLowerCase().match(/^(\d+)\s*([smhd])$/);
  if (!match) return null;

  const value = Number(match[1]);
  if (!Number.isFinite(value) || value <= 0) return null;

  const unit = match[2];
  if (unit === 's') return value * 1000;
  if (unit === 'm') return value * 60 * 1000;
  if (unit === 'h') return value * 60 * 60 * 1000;
  if (unit === 'd') return value * 24 * 60 * 60 * 1000;
  return null;
}

function normalizeSignalTime(value) {
  if (!value) return null;
  const timestamp = new Date(value).getTime();
  return Number.isFinite(timestamp) ? timestamp : null;
}

function resolveClockDate(clock) {
  const candidate = typeof clock === 'function' ? clock() : new Date();
  const date = candidate instanceof Date ? candidate : new Date(candidate);
  return Number.isFinite(date.getTime()) ? date : new Date();
}

function createScanId(startedAt = new Date()) {
  scanSequence += 1;
  return `symbol-custom-live-${startedAt.getTime()}-${scanSequence}`;
}

function resolveSignalSourceCandleTime(signal = {}, fallback = null) {
  const value = signal.entryCandleTime
    || signal.metadata?.entryCandleTime
    || signal.sourceCandleTime
    || signal.metadata?.sourceCandleTime
    || fallback;
  const epoch = normalizeSignalTime(value);
  return epoch === null ? null : new Date(epoch).toISOString();
}

function resolveSignalEntryTimeframe(signal = {}) {
  return signal.entryTimeframe
    || signal.parameterSnapshot?.entryTimeframe
    || signal.parameters?.entryTimeframe
    || signal.metadata?.parameterSnapshot?.entryTimeframe
    || signal.metadata?.entryTimeframe
    || null;
}

function requiresFreshClosedCandle(signal = {}) {
  return getLogicName(signal) === US30_PROBABILITY_RANGE_SCALPER_V1
    || signal.metadata?.closedBarSafe === true;
}

function evaluateLiveSignalTiming(signal = {}, options = {}) {
  const sourceCandleTime = resolveSignalSourceCandleTime(signal, options.sourceCandleTime);
  const latestClosedCandleTime = resolveSignalSourceCandleTime({}, options.latestClosedCandleTime);
  const timeframeMs = parseTimeframeMs(resolveSignalEntryTimeframe(signal));
  const evaluatedAt = resolveClockDate(options.clock);
  const providerFetchedAt = options.providerFetchedAtUtc
    ? new Date(options.providerFetchedAtUtc)
    : null;
  const providerFetchedAtEpoch = providerFetchedAt && Number.isFinite(providerFetchedAt.getTime())
    ? providerFetchedAt.getTime()
    : null;
  const pipelineAgeMs = providerFetchedAtEpoch === null
    ? null
    : evaluatedAt.getTime() - providerFetchedAtEpoch;
  const common = {
    sourceCandleTime,
    latestClosedCandleTime,
    evaluatedAtUtc: evaluatedAt.toISOString(),
    providerFetchedAtUtc: providerFetchedAtEpoch === null ? null : providerFetchedAt.toISOString(),
    pipelineAgeMs,
  };

  if (!requiresFreshClosedCandle(signal)) {
    return { allowed: true, ...common };
  }
  if (!sourceCandleTime || !latestClosedCandleTime || !timeframeMs) {
    return {
      allowed: false,
      action: 'source_candle_rejected',
      reasonCode: SYMBOL_CUSTOM_LIVE_SOURCE_CANDLE_REQUIRED,
      reason: 'A valid signal candle, provider latest-closed candle, and entry timeframe are required before live execution',
      ...common,
    };
  }

  const sourceEpoch = new Date(sourceCandleTime).getTime();
  const validExecutionFromEpoch = sourceEpoch + timeframeMs;
  const validExecutionUntilEpoch = validExecutionFromEpoch + timeframeMs;
  const window = {
    validExecutionFrom: new Date(validExecutionFromEpoch).toISOString(),
    validExecutionUntil: new Date(validExecutionUntilEpoch).toISOString(),
  };
  if (latestClosedCandleTime
      && new Date(latestClosedCandleTime).getTime() !== sourceEpoch) {
    return {
      allowed: false,
      action: 'stale_signal_rejected',
      reasonCode: SYMBOL_CUSTOM_LIVE_STALE_SIGNAL,
      reason: 'Signal candle is not the latest closed entry candle returned by the provider',
      ...common,
      ...window,
    };
  }
  const maxPipelineAgeMs = Number.isFinite(Number(options.maxPipelineAgeMs))
    ? Math.max(0, Number(options.maxPipelineAgeMs))
    : DEFAULT_MAX_PIPELINE_AGE_MS;
  const crossedEntryBoundary = providerFetchedAtEpoch !== null
    && pipelineAgeMs >= 0
    && Math.floor(providerFetchedAtEpoch / timeframeMs) !== Math.floor(evaluatedAt.getTime() / timeframeMs);
  if (providerFetchedAtEpoch === null
      || pipelineAgeMs < 0
      || pipelineAgeMs > maxPipelineAgeMs
      || crossedEntryBoundary) {
    return {
      allowed: false,
      action: 'stale_pipeline_rejected',
      reasonCode: SYMBOL_CUSTOM_LIVE_PIPELINE_STALE,
      reason: providerFetchedAtEpoch === null
        ? 'A canonical provider fetch timestamp is required before live execution'
        : 'The candle snapshot became stale before live execution',
      crossedEntryBoundary,
      maxPipelineAgeMs,
      ...common,
      ...window,
    };
  }
  // Candle labels returned by this MT5 deployment are broker/source labels
  // serialized as ISO text. They are not canonical UTC, so Date.now() must not
  // be compared with them. Freshness is established only by provider sequence:
  // the signal must identify the provider's latest confirmed closed entry bar.
  return { allowed: true, ...common, ...window };
}

function resolveLatestEntryCandleTime(candleBundle = {}) {
  const entry = Array.isArray(candleBundle.entry) ? candleBundle.entry : [];
  const latest = entry[entry.length - 1];
  const epoch = normalizeSignalTime(latest?.time || latest?.timestamp || latest?.date);
  return epoch === null ? null : new Date(epoch).toISOString();
}

function decorateSignalWithScanContext(signal = {}, context = {}) {
  // Never manufacture an actionable signal's provenance from the provider
  // latest candle. Missing provenance must fail closed in the execution gate.
  const explicitSourceCandleTime = resolveSignalSourceCandleTime(signal);
  const sourceCandleTime = isLiveTradeSignal(signal)
    ? explicitSourceCandleTime
    : (explicitSourceCandleTime || context.latestClosedCandleTime || null);
  const metadata = {
    ...(cloneValue(signal.metadata || {})),
    scanId: context.scanId,
    scanStartedAt: context.scanStartedAt,
    sourceCandleTime,
    latestClosedCandleTime: context.latestClosedCandleTime || null,
    providerAsOf: context.providerAsOf || null,
    providerFetchedAtUtc: context.providerFetchedAtUtc || null,
  };
  return {
    ...signal,
    scanId: context.scanId,
    scanStartedAt: context.scanStartedAt,
    sourceCandleTime,
    latestClosedCandleTime: context.latestClosedCandleTime || null,
    providerAsOf: context.providerAsOf || null,
    providerFetchedAtUtc: context.providerFetchedAtUtc || null,
    metadata,
  };
}

function resolveSignalCandleBucket(signal = {}) {
  const explicitTime = normalizeSignalTime(
    signal.entryCandleTime
      || signal.setupCandleTime
      || signal.metadata?.entryCandleTime
      || signal.metadata?.setupCandleTime
  );
  if (explicitTime !== null) {
    return new Date(explicitTime).toISOString();
  }

  const timeframe = signal.entryTimeframe
    || signal.setupTimeframe
    || signal.parameterSnapshot?.entryTimeframe
    || signal.parameterSnapshot?.setupTimeframe
    || signal.metadata?.parameterSnapshot?.entryTimeframe
    || signal.metadata?.parameterSnapshot?.setupTimeframe;
  const timeframeMs = parseTimeframeMs(timeframe);
  const signalTime = normalizeSignalTime(signal.timestamp || signal.metadata?.timestamp || new Date());
  if (!timeframeMs || signalTime === null) {
    return signalTime === null ? 'unknown-time' : new Date(signalTime).toISOString();
  }

  return new Date(Math.floor(signalTime / timeframeMs) * timeframeMs).toISOString();
}

function buildLiveSignalDedupeKey(signal = {}) {
  return [
    signal.symbolCustomId || signal.symbolCustomName || signal.logicName || 'unknown-custom',
    signal.symbol || 'unknown-symbol',
    signal.logicName || 'unknown-logic',
    signal.signal || 'NONE',
    resolveSignalCandleBucket(signal),
  ].join('|');
}

function buildIgnoredLiveSignal(symbolCustom = {}, reasonCode, reason) {
  const logicName = getLogicName(symbolCustom);
  return symbolCustomEngine.buildSymbolCustomSignal(
    symbolCustom,
    {
      signal: 'NONE',
      status: 'IGNORED',
      reason,
      reasonCode,
    },
    {
      scope: 'live',
      logicName,
      timestamp: new Date(),
    }
  );
}

function getLiveRuntimeGate(symbolCustom = {}) {
  const logicName = getLogicName(symbolCustom);
  const readiness = symbolCustomEngine.evaluateSymbolCustomLiveReadiness(symbolCustom);
  if (!readiness.allowed) {
    return readiness;
  }

  if (!getLiveAllowedLogics().includes(logicName)) {
    return {
      allowed: false,
      reasonCode: SYMBOL_CUSTOM_LIVE_LOGIC_NOT_ALLOWED,
      reason: `SymbolCustom logic is not live-runtime allowed: ${logicName || 'UNKNOWN'}`,
    };
  }

  if (symbolCustom.isPrimaryLive !== true) {
    return {
      allowed: false,
      reasonCode: SYMBOL_CUSTOM_LIVE_NOT_PRIMARY,
      reason: 'SymbolCustom live runtime requires isPrimaryLive=true',
    };
  }

  return { allowed: true, reasonCode: null, reason: null };
}

function applyLiveRuntimeSafetyGate(symbolCustoms = []) {
  const allowed = [];
  const ignoredSignals = [];
  (Array.isArray(symbolCustoms) ? symbolCustoms : []).forEach((symbolCustom) => {
    const gate = getLiveRuntimeGate(symbolCustom);
    if (gate.allowed) {
      allowed.push(symbolCustom);
      return;
    }
    ignoredSignals.push(buildIgnoredLiveSignal(symbolCustom, gate.reasonCode, gate.reason));
  });

  return { allowed, ignoredSignals };
}

function rememberSignal(signal) {
  lastSignals = [cloneValue(signal), ...lastSignals].slice(0, MAX_LAST_SIGNALS);
}

function buildScanSignalSummary(signals = [], results = []) {
  return (Array.isArray(signals) ? signals : []).map((signal, index) => {
    const result = Array.isArray(results) ? results[index] : null;
    return {
      scanId: result?.scanId || signal.scanId || null,
      symbol: signal.symbol || null,
      logicName: signal.logicName || signal.symbolCustomName || null,
      symbolCustomName: signal.symbolCustomName || null,
      signal: signal.signal || null,
      status: signal.status || null,
      action: result?.action || null,
      reasonCode: result?.reasonCode || signal.reasonCode || null,
      openPositionId: result?.openPositionId || null,
      mt5PositionId: result?.mt5PositionId || null,
      sourceCandleTime: result?.sourceCandleTime || signal.sourceCandleTime || null,
      providerFetchedAtUtc: signal.providerFetchedAtUtc || null,
    };
  });
}

function buildLiveScanSummary(scan = {}) {
  return {
    at: scan.scanEndedAt || new Date().toISOString(),
    scanId: scan.scanId || null,
    scanStartedAt: scan.scanStartedAt || null,
    scanEndedAt: scan.scanEndedAt || null,
    sourceCandleTime: scan.sourceCandleTime || null,
    providerAsOf: scan.providerAsOf || null,
    providerFetchedAtUtc: scan.providerFetchedAtUtc || null,
    enabled: Boolean(scan.enabled),
    executionEnabled: isExecutionEnabled(),
    scanned: Number(scan.scanned || scan.activeLiveCustoms || 0),
    activeLiveCustoms: Number(scan.activeLiveCustoms || scan.scanned || 0),
    signalCount: Number(scan.signalCount || 0),
    submitted: Number(scan.submitted || 0),
    executionDisabled: Number(scan.executionDisabled || 0),
    duplicateSkipped: Number(scan.duplicateSkipped || 0),
    openPositionSkipped: Number(scan.openPositionSkipped || 0),
    executionRejected: Number(scan.executionRejected || 0),
    executionClaimFailed: Number(scan.executionClaimFailed || 0),
    executionClaimUncertain: Number(scan.executionClaimUncertain || 0),
    executionOutcomeUncertain: Number(scan.executionOutcomeUncertain || 0),
    staleRejected: Number(scan.staleRejected || 0),
    sourceCandleRejected: Number(scan.sourceCandleRejected || 0),
    ignored: Number(scan.ignored || 0),
    signals: buildScanSignalSummary(scan.signals, scan.results),
  };
}

function recordLiveScanSummary(scan) {
  lastScanSummary = buildLiveScanSummary(scan);
  console.log(`[SymbolCustom] Live scan summary ${JSON.stringify(lastScanSummary)}`);
}

function buildLiveSignalPayload(signal = {}, context = {}) {
  const rawMetadata = cloneValue(signal.metadata || {});
  const setupType = signal.setupType || rawMetadata.setupType || rawMetadata.setup || 'symbol_custom';
  const candidatePreset = signal.candidatePreset || rawMetadata.candidatePreset || null;
  const confidence = signal.confidence ?? rawMetadata.confidence;
  const rawConfidence = signal.rawConfidence ?? rawMetadata.rawConfidence ?? confidence;
  const marketQualityScore = signal.marketQualityScore ?? rawMetadata.marketQualityScore;
  const marketQualityThreshold = signal.marketQualityThreshold ?? rawMetadata.marketQualityThreshold;
  const parameterSnapshot = cloneValue(
    signal.parameterSnapshot
      || rawMetadata.parameterSnapshot
      || signal.parameters
      || {}
  );
  const parameters = cloneValue(signal.parameters || parameterSnapshot);
  const logicName = signal.logicName || signal.symbolCustomName || null;
  const logic = logicName ? getSymbolCustomLogic(logicName) : null;
  const instrumentContractSnapshot = cloneValue(
    getInstrument(signal.symbol) || { symbol: signal.symbol || null }
  );
  const riskConfigSnapshot = cloneValue(signal.riskConfig || rawMetadata.riskConfig || {});
  const strategyDailyStop = RiskProfile.getStrategyDailyStop(context.activeProfile || null);
  const riskContractSnapshot = researchIdentityService.buildSymbolCustomRiskContract({
    symbolCustom: signal,
    strategyDailyStop,
  });
  const researchContract = researchIdentityService.buildResearchIdentity({
    source: 'symbolCustom',
    strategyType: logicName,
    logic,
    parameters,
    timeframes: {
      setupTimeframe: signal.setupTimeframe || parameterSnapshot.setupTimeframe || null,
      entryTimeframe: signal.entryTimeframe || parameterSnapshot.entryTimeframe || null,
      higherTimeframe: signal.higherTimeframe || parameterSnapshot.higherTimeframe || null,
    },
    costContract: rawMetadata.costModelUsed || rawMetadata.costContract || null,
    instrumentContract: instrumentContractSnapshot,
    riskContract: riskContractSnapshot,
    simulationContract: {
      version: 'symbol_custom_live_runtime_v1',
      executionMode: 'live',
      scanCadenceMs: getScanIntervalMs(),
      fillTiming: 'observed_broker_fill',
    },
    timeContract: {
      sourceTimeDomain: 'mt5_broker_label',
      freshness: 'provider_latest_closed_sequence_and_canonical_pipeline_age_v1',
    },
  });
  const executionContract = researchIdentityService.buildSymbolCustomExecutionCodeIdentity({
    strategyType: logicName,
    logic,
  });
  const metadata = {
    ...rawMetadata,
    source: 'symbolCustom',
    symbolCustomId: signal.symbolCustomId || null,
    symbolCustomName: signal.symbolCustomName,
    logicName: signal.logicName,
    setupType,
    strategy: signal.symbolCustomName,
    strategyType: 'SymbolCustom',
    candidatePreset,
    scope: 'live',
    scanId: context.scanId || signal.scanId || rawMetadata.scanId || null,
    scanStartedAt: context.scanStartedAt || signal.scanStartedAt || rawMetadata.scanStartedAt || null,
    sourceCandleTime: resolveSignalSourceCandleTime(signal, context.sourceCandleTime),
    latestClosedCandleTime: context.latestClosedCandleTime
      || signal.latestClosedCandleTime
      || rawMetadata.latestClosedCandleTime
      || null,
    providerAsOf: context.providerAsOf || signal.providerAsOf || rawMetadata.providerAsOf || null,
    providerFetchedAtUtc: context.providerFetchedAtUtc
      || signal.providerFetchedAtUtc
      || rawMetadata.providerFetchedAtUtc
      || null,
    ...(confidence !== undefined ? { confidence } : {}),
    ...(rawConfidence !== undefined ? { rawConfidence } : {}),
    ...(marketQualityScore !== undefined ? { marketQualityScore } : {}),
    ...(marketQualityThreshold !== undefined ? { marketQualityThreshold } : {}),
    parameterSnapshot,
    parameters,
    researchIdentity: researchContract.researchIdentity,
    researchIdentityInputs: researchContract.identityInputs,
    executionCodeIdentity: executionContract.executionCodeIdentity,
    executionCodeIdentityInputs: executionContract.executionCodeIdentityInputs,
    instrumentContractSnapshot,
    riskConfigSnapshot,
    riskContractSnapshot,
  };

  return {
    ...cloneValue(signal),
    scope: 'live',
    scanId: metadata.scanId,
    scanStartedAt: metadata.scanStartedAt,
    sourceCandleTime: metadata.sourceCandleTime,
    latestClosedCandleTime: metadata.latestClosedCandleTime,
    providerAsOf: metadata.providerAsOf,
    providerFetchedAtUtc: metadata.providerFetchedAtUtc,
    source: 'symbolCustom',
    setupType,
    strategy: signal.symbolCustomName,
    strategyType: 'SymbolCustom',
    candidatePreset,
    ...(confidence !== undefined ? { confidence } : {}),
    ...(rawConfidence !== undefined ? { rawConfidence } : {}),
    ...(marketQualityScore !== undefined ? { marketQualityScore } : {}),
    ...(marketQualityThreshold !== undefined ? { marketQualityThreshold } : {}),
    parameterSnapshot,
    parameters,
    researchIdentity: metadata.researchIdentity,
    researchIdentityInputs: metadata.researchIdentityInputs,
    executionCodeIdentity: metadata.executionCodeIdentity,
    executionCodeIdentityInputs: metadata.executionCodeIdentityInputs,
    instrumentContractSnapshot: metadata.instrumentContractSnapshot,
    riskConfigSnapshot: metadata.riskConfigSnapshot,
    riskContractSnapshot: metadata.riskContractSnapshot,
    symbolCustomId: signal.symbolCustomId || null,
    symbolCustomName: signal.symbolCustomName,
    logicName: signal.logicName,
    metadata,
  };
}

function resolveLiveSignalHandler(service) {
  const candidateService = service || require('./tradeExecutor');
  if (candidateService && typeof candidateService.executeTrade === 'function') {
    return {
      handler: candidateService.executeTrade,
      context: candidateService,
      methodName: 'executeTrade',
    };
  }

  return { handler: null, context: null, methodName: null };
}

function normalizeComparableText(value) {
  return String(value || '').trim().toUpperCase();
}

function positionMatchesSymbolCustomSignal(position = {}, signal = {}) {
  const status = normalizeComparableText(position.status);
  if (status && status !== 'OPEN') return false;
  if (normalizeComparableText(position.symbol) !== normalizeComparableText(signal.symbol)) return false;

  const signalNames = new Set([
    signal.symbolCustomId,
    signal.symbolCustomName,
    signal.logicName,
    signal.strategy,
  ].map(normalizeComparableText).filter(Boolean));
  const positionNames = [
    position.symbolCustomId,
    position.symbolCustomName,
    position.logicName,
    position.strategy,
  ].map(normalizeComparableText).filter(Boolean);

  return positionNames.some((name) => signalNames.has(name));
}

async function findOpenSymbolCustomPosition(signal = {}, positionModel = Position) {
  if (!positionModel || typeof positionModel.findAll !== 'function') return null;
  const positions = await positionModel.findAll({ status: 'OPEN' });
  return (Array.isArray(positions) ? positions : [])
    .find((position) => positionMatchesSymbolCustomSignal(position, signal)) || null;
}

function normalizeExecutionOutcomeCertainty(execution = {}) {
  const candidate = execution.outcomeCertainty
    || execution.executionOutcomeCertainty
    || execution.executionOutcome
    || execution.orderOutcome
    || execution.executionIntent?.outcomeCertainty
    || execution.executionIntent?.outcome
    || null;
  const normalized = String(candidate || '').trim().toUpperCase();
  if (execution.success === true) return 'SUBMITTED';
  if (execution.preSendRejected === true
      || execution.orderSendAttempted === false
      || execution.orderAttempted === false
      || execution.executionDisposition === 'not_submitted'
      || execution.executionIntentState === 'EXECUTION_INTENT_RELEASED'
      || normalized === 'DEFINITE_NOT_SUBMITTED'
      || normalized === 'DEFINITELY_NOT_SUBMITTED'
      || normalized === 'PRE_SEND_REJECTED'
      || normalized === 'DEFINITIVE_REJECTION'
      || (normalized.includes('DEFINITE') && normalized.includes('REJECT'))) {
    return 'DEFINITE_NOT_SUBMITTED';
  }
  if (execution.reconciliationPending === true
      || execution.executionIntentState === 'EXECUTION_INTENT_PENDING'
      || execution.executionIntentState === 'EXECUTION_INTENT_AMBIGUOUS'
      || /AMBIGUOUS|UNKNOWN|PENDING|TIMEOUT|TRANSPORT/.test(normalized)) {
    return 'AMBIGUOUS';
  }
  // A bare success=false is not proof that order_send was never reached. It
  // must remain blocked until the executor/reconciler provides certainty.
  return 'UNKNOWN';
}

function buildExecutionClaimContext(claim = {}, claimState = null) {
  return {
    executionClaimIdentity: claim.claimIdentity || null,
    executionClaimRecordId: claim.claimRecordId || claim.record?._id || null,
    executionClaimAttemptId: claim.attemptId || null,
    executionClaimActiveAttemptId: claim.activeAttemptId || claim.attemptId || null,
    executionClaimState: claimState || claim.claimState || null,
    executionClaimAttemptCount: Number(claim.attemptCount || 0),
    executionClaimDuplicate: claim.duplicate === true,
    executionClaimUncertain: claim.uncertain === true,
    executionIntentToken: claim.executionIntentToken || null,
  };
}

async function tryFinalizeExecutionClaim(claim, outcome) {
  try {
    const record = await parityAuditService.finalizeLiveExecutionClaim(claim, outcome);
    return { record, error: null };
  } catch (error) {
    return { record: null, error };
  }
}

function attachExecutionClaimToPayload(payload, claim) {
  const claimContext = buildExecutionClaimContext(claim);
  return {
    ...payload,
    ...claimContext,
    metadata: {
      ...(payload.metadata || {}),
      ...claimContext,
    },
  };
}

async function handleSymbolCustomLiveSignal(signal, options = {}) {
  let payload = buildLiveSignalPayload(signal, options);
  rememberSignal(payload);
  const resultContext = {
    scanId: payload.scanId || null,
    sourceCandleTime: payload.sourceCandleTime || null,
    providerFetchedAtUtc: payload.providerFetchedAtUtc || null,
  };

  if (!isLiveTradeSignal(payload)) {
    return {
      success: true,
      action: 'ignored',
      signal: payload,
      ...resultContext,
    };
  }

  if (!isExecutionEnabled()) {
    return {
      success: true,
      action: 'live_execution_disabled',
      reasonCode: SYMBOL_CUSTOM_LIVE_EXECUTION_DISABLED,
      signal: payload,
      ...resultContext,
    };
  }

  const timing = evaluateLiveSignalTiming(payload, {
    clock: options.clock,
    sourceCandleTime: payload.sourceCandleTime,
    latestClosedCandleTime: payload.latestClosedCandleTime,
    providerFetchedAtUtc: payload.providerFetchedAtUtc,
    maxPipelineAgeMs: options.maxPipelineAgeMs,
  });
  if (!timing.allowed) {
    return {
      success: false,
      action: timing.action,
      reasonCode: timing.reasonCode,
      reason: timing.reason,
      signal: payload,
      ...resultContext,
      ...timing,
    };
  }

  const dedupeKey = buildLiveSignalDedupeKey(payload);
  let claim;
  try {
    if (typeof parityAuditService.acquireLiveExecutionClaim !== 'function') {
      throw new Error('Persistent live execution claim service is unavailable');
    }
    claim = await parityAuditService.acquireLiveExecutionClaim(payload, { dedupeKey });
  } catch (claimError) {
    return {
      success: false,
      action: 'execution_claim_failed',
      reasonCode: SYMBOL_CUSTOM_LIVE_EXECUTION_CLAIM_FAILED,
      reason: claimError.message,
      dedupeKey,
      signal: payload,
      ...resultContext,
    };
  }
  const acquiredClaimContext = buildExecutionClaimContext(claim);
  if (!claim.acquired) {
    if (claim.duplicate) {
      return {
        success: true,
        action: 'duplicate_skipped',
        reasonCode: SYMBOL_CUSTOM_LIVE_DUPLICATE_SIGNAL,
        dedupeKey,
        signal: payload,
        ...resultContext,
        ...acquiredClaimContext,
      };
    }
    return {
      success: false,
      action: 'execution_claim_uncertain',
      reasonCode: SYMBOL_CUSTOM_LIVE_EXECUTION_CLAIM_UNCERTAIN,
      reason: 'A prior execution attempt is still claimed or has an uncertain broker outcome',
      dedupeKey,
      signal: payload,
      ...resultContext,
      ...acquiredClaimContext,
    };
  }

  payload = attachExecutionClaimToPayload(payload, claim);
  const releasePreSendClaim = async (action, reasonCode) => tryFinalizeExecutionClaim(claim, {
    claimState: parityAuditService.LIVE_EXECUTION_CLAIM_STATES.RELEASED,
    disposition: 'not_submitted',
    action,
    reasonCode,
    outcomeCertainty: 'DEFINITE_NOT_SUBMITTED',
    executionIntentToken: claim.executionIntentToken,
  });

  let openPosition;
  try {
    openPosition = await findOpenSymbolCustomPosition(payload, options.positionModel);
  } catch (positionError) {
    const released = await releasePreSendClaim('position_check_failed', positionError.code || 'POSITION_CHECK_FAILED');
    if (released.error) {
      return {
        success: false,
        action: 'execution_claim_uncertain',
        reasonCode: SYMBOL_CUSTOM_LIVE_EXECUTION_CLAIM_UNCERTAIN,
        reason: released.error.message,
        claimFinalizationError: released.error.message,
        dedupeKey,
        signal: payload,
        ...resultContext,
        ...buildExecutionClaimContext(claim),
      };
    }
    throw positionError;
  }
  if (openPosition) {
    const released = await releasePreSendClaim('open_position_skipped', SYMBOL_CUSTOM_LIVE_OPEN_POSITION_EXISTS);
    if (released.error) {
      return {
        success: false,
        action: 'execution_claim_uncertain',
        reasonCode: SYMBOL_CUSTOM_LIVE_EXECUTION_CLAIM_UNCERTAIN,
        reason: released.error.message,
        claimFinalizationError: released.error.message,
        dedupeKey,
        signal: payload,
        ...resultContext,
        ...buildExecutionClaimContext(claim),
      };
    }
    return {
      success: true,
      action: 'open_position_skipped',
      reasonCode: SYMBOL_CUSTOM_LIVE_OPEN_POSITION_EXISTS,
      dedupeKey,
      openPositionId: openPosition._id || null,
      mt5PositionId: openPosition.mt5PositionId || null,
      signal: payload,
      ...resultContext,
      ...buildExecutionClaimContext(claim, released.record.claimState),
    };
  }

  const { handler, context } = resolveLiveSignalHandler(options.tradeExecutor);
  if (!handler) {
    const released = await releasePreSendClaim(
      'live_execution_rejected',
      SYMBOL_CUSTOM_LIVE_SIGNAL_HANDLER_NOT_AVAILABLE
    );
    if (released.error) {
      return {
        success: false,
        action: 'execution_claim_uncertain',
        reasonCode: SYMBOL_CUSTOM_LIVE_EXECUTION_CLAIM_UNCERTAIN,
        reason: released.error.message,
        claimFinalizationError: released.error.message,
        dedupeKey,
        signal: payload,
        ...resultContext,
        ...buildExecutionClaimContext(claim),
      };
    }
    return {
      success: false,
      action: 'live_execution_rejected',
      reasonCode: SYMBOL_CUSTOM_LIVE_SIGNAL_HANDLER_NOT_AVAILABLE,
      reason: SYMBOL_CUSTOM_LIVE_SIGNAL_HANDLER_NOT_AVAILABLE,
      dedupeKey,
      signal: payload,
      ...resultContext,
      ...buildExecutionClaimContext(claim, released.record.claimState),
    };
  }

  let execution;
  try {
    execution = await handler.call(context, payload);
  } catch (executionError) {
    const finalized = await tryFinalizeExecutionClaim(claim, {
      claimState: parityAuditService.LIVE_EXECUTION_CLAIM_STATES.UNCERTAIN,
      disposition: 'unknown',
      action: 'live_execution_uncertain',
      reasonCode: SYMBOL_CUSTOM_LIVE_EXECUTION_OUTCOME_UNCERTAIN,
      outcomeCertainty: 'AMBIGUOUS',
      executionIntentToken: claim.executionIntentToken,
    });
    return {
      success: false,
      action: 'live_execution_uncertain',
      reasonCode: SYMBOL_CUSTOM_LIVE_EXECUTION_OUTCOME_UNCERTAIN,
      reason: executionError.message,
      executionError: executionError.message,
      ...(finalized.error ? { claimFinalizationError: finalized.error.message } : {}),
      dedupeKey,
      signal: payload,
      ...resultContext,
      ...buildExecutionClaimContext(
        claim,
        finalized.record?.claimState || claim.claimState
      ),
    };
  }

  const outcomeCertainty = normalizeExecutionOutcomeCertainty(execution);
  const executionIntentToken = execution?.executionIntentToken
    || execution?.executionIntent?.token
    || claim.executionIntentToken;
  if (execution?.success === false) {
    if (outcomeCertainty === 'DEFINITE_NOT_SUBMITTED') {
      const released = await tryFinalizeExecutionClaim(claim, {
        claimState: parityAuditService.LIVE_EXECUTION_CLAIM_STATES.RELEASED,
        disposition: 'not_submitted',
        action: 'live_execution_rejected',
        reasonCode: execution.reasonCode || execution.code || SYMBOL_CUSTOM_LIVE_EXECUTION_REJECTED,
        outcomeCertainty,
        executionIntentToken,
      });
      if (released.error) {
        return {
          success: false,
          action: 'execution_claim_uncertain',
          reasonCode: SYMBOL_CUSTOM_LIVE_EXECUTION_CLAIM_UNCERTAIN,
          reason: released.error.message,
          claimFinalizationError: released.error.message,
          dedupeKey,
          signal: payload,
          execution,
          executionOutcomeCertainty: outcomeCertainty,
          ...resultContext,
          ...buildExecutionClaimContext(claim),
          executionIntentToken,
        };
      }
      return {
        success: false,
        action: 'live_execution_rejected',
        reasonCode: execution.reasonCode || execution.code || SYMBOL_CUSTOM_LIVE_EXECUTION_REJECTED,
        reason: execution.message || execution.reason || 'Live execution was rejected',
        dedupeKey,
        signal: payload,
        execution,
        executionOutcomeCertainty: outcomeCertainty,
        ...resultContext,
        ...buildExecutionClaimContext(claim, released.record.claimState),
        executionIntentToken,
      };
    }
    const uncertain = await tryFinalizeExecutionClaim(claim, {
      claimState: parityAuditService.LIVE_EXECUTION_CLAIM_STATES.UNCERTAIN,
      disposition: 'unknown',
      action: 'live_execution_uncertain',
      reasonCode: execution.reasonCode || execution.code || SYMBOL_CUSTOM_LIVE_EXECUTION_OUTCOME_UNCERTAIN,
      outcomeCertainty,
      executionIntentToken,
    });
    return {
      success: false,
      action: 'live_execution_uncertain',
      reasonCode: execution.reasonCode || execution.code || SYMBOL_CUSTOM_LIVE_EXECUTION_OUTCOME_UNCERTAIN,
      reason: execution.message || execution.reason || 'Live execution outcome is not proven not-submitted',
      dedupeKey,
      signal: payload,
      execution,
      executionOutcomeCertainty: outcomeCertainty,
      ...(uncertain.error ? { claimFinalizationError: uncertain.error.message } : {}),
      ...resultContext,
      ...buildExecutionClaimContext(claim, uncertain.record?.claimState || claim.claimState),
      executionIntentToken,
    };
  }

  const submitted = await tryFinalizeExecutionClaim(claim, {
    claimState: parityAuditService.LIVE_EXECUTION_CLAIM_STATES.SUBMITTED,
    disposition: 'submitted',
    action: 'live_submitted',
    reasonCode: null,
    outcomeCertainty: 'SUBMITTED',
    executionIntentToken,
  });
  return {
    success: true,
    action: 'live_submitted',
    dedupeKey,
    signal: payload,
    execution,
    executionOutcomeCertainty: 'SUBMITTED',
    ...(submitted.error ? { claimFinalizationError: submitted.error.message } : {}),
    ...resultContext,
    ...buildExecutionClaimContext(claim, submitted.record?.claimState || claim.claimState),
    executionIntentToken,
  };
}

function resetScanCounters() {
  activeLiveCustoms = 0;
  lastSignalCount = 0;
}

function buildDisabledScanResult(context = {}) {
  return {
    success: false,
    enabled: false,
    scanId: context.scanId || null,
    scanStartedAt: context.scanStartedAt || null,
    scanEndedAt: context.scanEndedAt || null,
    sourceCandleTime: null,
    providerAsOf: null,
    executionEnabled: isExecutionEnabled(),
    scanned: 0,
    submitted: 0,
    executionDisabled: 0,
    duplicateSkipped: 0,
    openPositionSkipped: 0,
    executionRejected: 0,
    executionClaimFailed: 0,
    executionClaimUncertain: 0,
    executionOutcomeUncertain: 0,
    staleRejected: 0,
    sourceCandleRejected: 0,
    ignored: 0,
    activeLiveCustoms: 0,
    signalCount: 0,
    signals: [],
    results: [],
    reasonCode: SYMBOL_CUSTOM_LIVE_RUNTIME_DISABLED,
  };
}

function assertCandleProviderAvailable(symbolCustoms, getCandlesFn) {
  if (typeof getCandlesFn === 'function') {
    return;
  }

  if (!Array.isArray(symbolCustoms) || symbolCustoms.length === 0) {
    return;
  }

  throw buildHttpError(SYMBOL_CUSTOM_CANDLE_PROVIDER_REQUIRED, 400, symbolCustoms.map((symbolCustom) => ({
    symbolCustomId: symbolCustom._id || null,
    symbolCustomName: symbolCustom.symbolCustomName,
    logicName: getLogicName(symbolCustom),
  })));
}

async function listActiveLiveSymbolCustoms() {
  const symbolCustoms = await SymbolCustom.findAll({ liveEnabled: true });
  return symbolCustoms.filter((symbolCustom) => symbolCustom.liveEnabled === true);
}

function resolveLatestIso(values = []) {
  const epochs = values
    .map((value) => normalizeSignalTime(value))
    .filter((value) => value !== null);
  return epochs.length > 0 ? new Date(Math.max(...epochs)).toISOString() : null;
}

async function executeLiveScan({
  getCandlesFn,
  activeProfile,
  tradeExecutor,
  clock,
  maxPipelineAgeMs,
  scanId,
  scanStartedAt,
} = {}) {
  const enabled = isEnabled();

  if (!enabled) {
    resetScanCounters();
    const scanEndedAt = resolveClockDate(clock).toISOString();
    const result = buildDisabledScanResult({ scanId, scanStartedAt, scanEndedAt });
    lastScanSummary = buildLiveScanSummary({
      ...result,
      enabled: false,
    });
    return result;
  }

  try {
    const effectiveGetCandlesFn = getCandlesFn || runtimeGetCandlesFn;
    const activeSymbolCustoms = await listActiveLiveSymbolCustoms();
    activeLiveCustoms = activeSymbolCustoms.length;
    const gated = applyLiveRuntimeSafetyGate(activeSymbolCustoms);
    assertCandleProviderAvailable(gated.allowed, effectiveGetCandlesFn);

    const analyzedSignals = [];
    for (const symbolCustom of gated.allowed) {
      const observation = {
        latestClosedCandleTime: null,
        providerAsOf: null,
        providerFetchedAtUtc: null,
      };
      const observedGetCandlesFn = async (...args) => {
        const candleBundle = await effectiveGetCandlesFn(...args);
        observation.latestClosedCandleTime = resolveLatestEntryCandleTime(candleBundle);
        observation.providerAsOf = candleBundle?.closedThrough || candleBundle?.asOf || null;
        observation.providerFetchedAtUtc = candleBundle?.fetchedAtUtc
          || resolveClockDate(clock).toISOString();
        return candleBundle;
      };
      const analyzedSignal = await symbolCustomEngine.analyzeSymbolCustom(
        symbolCustom,
        observedGetCandlesFn,
        {
          scope: 'live',
          liveAnalysisAllowed: true,
          activeProfile: activeProfile || runtimeActiveProfile,
          context: { scanId, scanStartedAt },
        }
      );
      analyzedSignals.push(decorateSignalWithScanContext(analyzedSignal, {
        scanId,
        scanStartedAt,
        latestClosedCandleTime: observation.latestClosedCandleTime,
        providerAsOf: observation.providerAsOf,
        providerFetchedAtUtc: observation.providerFetchedAtUtc,
      }));
    }

    const ignoredSignals = gated.ignoredSignals.map((signal) => decorateSignalWithScanContext(signal, {
      scanId,
      scanStartedAt,
      latestClosedCandleTime: null,
      providerAsOf: null,
      providerFetchedAtUtc: null,
    }));
    const signals = [...ignoredSignals, ...analyzedSignals];
    lastSignalCount = signals.length;
    lastError = null;

    const results = [];
    for (const signal of signals) {
      const result = await handleSymbolCustomLiveSignal(signal, {
        tradeExecutor,
        clock,
        scanId,
        scanStartedAt,
        sourceCandleTime: signal.sourceCandleTime,
        latestClosedCandleTime: signal.latestClosedCandleTime,
        providerAsOf: signal.providerAsOf,
        providerFetchedAtUtc: signal.providerFetchedAtUtc,
        maxPipelineAgeMs,
        activeProfile: activeProfile || runtimeActiveProfile,
      });
      results.push(result);
      if (isLiveTradeSignal(result.signal || signal)) {
        try {
          await parityAuditService.recordRuntimeExecutionReceipt(result.signal || signal, result);
          result.executionReceiptRecorded = true;
        } catch (auditError) {
          result.executionReceiptRecorded = false;
          result.executionReceiptError = auditError.message;
          console.error(`[SymbolCustom] Failed to record live execution receipt: ${auditError.message}`);
        }
      }
    }

    const scanEndedAt = resolveClockDate(clock).toISOString();
    const sourceCandleTime = resolveLatestIso(signals.map((signal) => signal.sourceCandleTime));
    const providerAsOf = resolveLatestIso(signals.map((signal) => signal.providerAsOf));
    const providerFetchedAtUtc = resolveLatestIso(signals.map((signal) => signal.providerFetchedAtUtc));
    lastScanAt = new Date(scanEndedAt);
    const scanResult = {
      success: true,
      enabled,
      scanId,
      scanStartedAt,
      scanEndedAt,
      sourceCandleTime,
      providerAsOf,
      providerFetchedAtUtc,
      executionEnabled: isExecutionEnabled(),
      scanned: activeLiveCustoms,
      activeLiveCustoms,
      signalCount: signals.length,
      submitted: results.filter((result) => result.action === 'live_submitted').length,
      executionDisabled: results.filter((result) => result.action === 'live_execution_disabled').length,
      duplicateSkipped: results.filter((result) => result.action === 'duplicate_skipped').length,
      openPositionSkipped: results.filter((result) => result.action === 'open_position_skipped').length,
      executionRejected: results.filter((result) => result.action === 'live_execution_rejected').length,
      executionClaimFailed: results.filter((result) => result.action === 'execution_claim_failed').length,
      executionClaimUncertain: results.filter((result) => result.action === 'execution_claim_uncertain').length,
      executionOutcomeUncertain: results.filter((result) => result.action === 'live_execution_uncertain').length,
      staleRejected: results.filter((result) => (
        result.action === 'stale_signal_rejected' || result.action === 'stale_pipeline_rejected'
      )).length,
      sourceCandleRejected: results.filter((result) => result.action === 'source_candle_rejected').length,
      ignored: results.filter((result) => result.action === 'ignored').length,
      signals,
      results,
    };
    recordLiveScanSummary(scanResult);
    return scanResult;
  } catch (error) {
    lastError = error.message;
    const scanEndedAt = resolveClockDate(clock).toISOString();
    lastScanAt = new Date(scanEndedAt);
    lastScanSummary = buildLiveScanSummary({
      scanId,
      scanStartedAt,
      scanEndedAt,
      enabled,
      error: error.message,
      signals: [],
      results: [],
    });
    error.scanId = error.scanId || scanId;
    throw error;
  }
}

function runLiveScan(options = {}) {
  if (activeScanPromise) return activeScanPromise;
  const scanStartedDate = resolveClockDate(options.clock);
  const scanId = createScanId(scanStartedDate);
  const scanStartedAt = scanStartedDate.toISOString();
  activeScanId = scanId;
  const execution = executeLiveScan({ ...options, scanId, scanStartedAt });
  const tracked = execution.finally(() => {
    if (activeScanPromise === tracked) {
      activeScanPromise = null;
      activeScanId = null;
    }
  });
  activeScanPromise = tracked;
  return tracked;
}

function getScanIntervalMs(options = {}) {
  const requested = Number(options.intervalMs || process.env.SYMBOL_CUSTOM_LIVE_SCAN_INTERVAL_MS);
  return Number.isFinite(requested) && requested > 0 ? requested : DEFAULT_SCAN_INTERVAL_MS;
}

function start(options = {}) {
  if (!isEnabled()) {
    return {
      success: false,
      enabled: false,
      executionEnabled: isExecutionEnabled(),
      running: false,
      message: 'SymbolCustom live runtime disabled',
    };
  }

  if (running) {
    return {
      success: true,
      enabled: true,
      executionEnabled: isExecutionEnabled(),
      running: true,
      message: 'SymbolCustom live runtime already running',
    };
  }

  runtimeGetCandlesFn = typeof options.getCandlesFn === 'function' ? options.getCandlesFn : null;
  runtimeActiveProfile = options.activeProfile || null;
  running = true;

  timer = setInterval(() => {
    runLiveScan({}).catch((error) => {
      lastError = error.message;
      console.error(`[SymbolCustom] Live runtime scan failed: ${error.message}`);
    });
  }, getScanIntervalMs(options));

  if (typeof timer.unref === 'function') {
    timer.unref();
  }

  return {
    success: true,
    enabled: true,
    executionEnabled: isExecutionEnabled(),
    running: true,
    message: 'SymbolCustom live runtime started',
  };
}

function stop() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
  running = false;
  runtimeGetCandlesFn = null;
  runtimeActiveProfile = null;

  return {
    success: true,
    enabled: isEnabled(),
    executionEnabled: isExecutionEnabled(),
    allowedLogics: getLiveAllowedLogics(),
    running,
    scanInFlight: Boolean(activeScanPromise),
    activeScanId,
    message: 'SymbolCustom live runtime stopped',
  };
}

function isRunning() {
  return running;
}

function getStatus() {
  return {
    enabled: isEnabled(),
    executionEnabled: isExecutionEnabled(),
    running,
    scanInFlight: Boolean(activeScanPromise),
    activeScanId,
    lastScanAt,
    lastError,
    activeLiveCustoms,
    lastSignalCount,
    lastSignals: cloneValue(lastSignals),
    lastScanSummary: cloneValue(lastScanSummary),
  };
}

module.exports = {
  SYMBOL_CUSTOM_LIVE_ENABLED_ENV,
  SYMBOL_CUSTOM_LIVE_EXECUTION_ENABLED_ENV,
  SYMBOL_CUSTOM_LIVE_ALLOWED_LOGICS_ENV,
  SYMBOL_CUSTOM_LIVE_RUNTIME_DISABLED,
  SYMBOL_CUSTOM_LIVE_EXECUTION_DISABLED,
  SYMBOL_CUSTOM_LIVE_SIGNAL_HANDLER_NOT_AVAILABLE,
  SYMBOL_CUSTOM_LIVE_LOGIC_NOT_ALLOWED,
  SYMBOL_CUSTOM_LIVE_NOT_PRIMARY,
  SYMBOL_CUSTOM_CANDLE_PROVIDER_REQUIRED,
  SYMBOL_CUSTOM_LIVE_DUPLICATE_SIGNAL,
  SYMBOL_CUSTOM_LIVE_OPEN_POSITION_EXISTS,
  SYMBOL_CUSTOM_LIVE_EXECUTION_REJECTED,
  SYMBOL_CUSTOM_LIVE_STALE_SIGNAL,
  SYMBOL_CUSTOM_LIVE_SOURCE_CANDLE_REQUIRED,
  SYMBOL_CUSTOM_LIVE_PIPELINE_STALE,
  SYMBOL_CUSTOM_LIVE_EXECUTION_CLAIM_FAILED,
  SYMBOL_CUSTOM_LIVE_EXECUTION_CLAIM_UNCERTAIN,
  SYMBOL_CUSTOM_LIVE_EXECUTION_OUTCOME_UNCERTAIN,
  DEFAULT_MAX_PIPELINE_AGE_MS,
  DEFAULT_SCAN_INTERVAL_MS,
  DEFAULT_LIVE_ALLOWED_LOGICS,
  LIVE_ALLOWED_LOGICS,
  getLiveAllowedLogics,
  isEnabled,
  isExecutionEnabled,
  runLiveScan,
  handleSymbolCustomLiveSignal,
  buildLiveSignalDedupeKey,
  evaluateLiveSignalTiming,
  normalizeExecutionOutcomeCertainty,
  findOpenSymbolCustomPosition,
  getLiveRuntimeGate,
  applyLiveRuntimeSafetyGate,
  listActiveLiveSymbolCustoms,
  start,
  stop,
  isRunning,
  getStatus,
};
