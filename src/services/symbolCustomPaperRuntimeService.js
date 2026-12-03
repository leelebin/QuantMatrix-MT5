const symbolCustomEngine = require('./symbolCustomEngine');
const { PLACEHOLDER_SYMBOL_CUSTOM } = require('../symbolCustom/logics/PlaceholderSymbolCustom');
const symbolCustomRunMode = require('./symbolCustomRunMode');
const { getSymbolCustomLogic } = require('../symbolCustom/registry');

const SYMBOL_CUSTOM_PAPER_ENABLED_ENV = 'SYMBOL_CUSTOM_PAPER_ENABLED';
const SYMBOL_CUSTOM_PAPER_RUNTIME_DISABLED = 'SYMBOL_CUSTOM_PAPER_RUNTIME_DISABLED';
const SYMBOL_CUSTOM_PAPER_SIGNAL_HANDLER_NOT_AVAILABLE = 'SYMBOL_CUSTOM_PAPER_SIGNAL_HANDLER_NOT_AVAILABLE';
const SYMBOL_CUSTOM_CANDLE_PROVIDER_REQUIRED = 'SYMBOL_CUSTOM_CANDLE_PROVIDER_REQUIRED';
const SYMBOL_CUSTOM_PAPER_LOGIC_NOT_ALLOWED = 'SYMBOL_CUSTOM_PAPER_LOGIC_NOT_ALLOWED';
const DEFAULT_SCAN_INTERVAL_MS = 60 * 1000;
// Logics that manage their own exits on paper: they receive the open paper
// position as context.openPosition, may emit CLOSE, and never stack a second
// position for the same config (matches the SymbolCustom backtest runner).
const POSITION_AWARE_PAPER_LOGICS = new Set(['METALS_SQUEEZE_BREAKOUT_V1', 'INDEX_RSI2_PULLBACK_V1', 'RSI2_REVERSION_BOTH_V1', 'INDEX_OPEN_DRIVE_V1', 'MONDAY_GAP_FADE_V1', 'SQUEEZE_BREAKOUT_D1_V1']);
const OPEN_PAPER_POSITION_STATUSES = ['OPEN', 'RECONCILIATION_PENDING'];
const MAX_LAST_SIGNALS = 20;
// Any registered logic may run on paper; there is no separate allow-list.

let running = false;
let timer = null;
let runtimeGetCandlesFn = null;
let runtimeActiveProfile = null;
let lastScanAt = null;
let lastError = null;
let activePaperCustoms = 0;
let lastSignalCount = 0;
let lastSignals = [];

// The paper runtime always runs. Which configs it scans is decided only by
// each config's runMode (paper or live). SYMBOL_CUSTOM_PAPER_ENABLED is ignored.
function isEnabled() {
  return true;
}

function cloneValue(value) {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value));
}

function buildHttpError(message, statusCode, details = []) {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.details = details;
  return error;
}

function isPositionAwareLogic(logicName) {
  return POSITION_AWARE_PAPER_LOGICS.has(String(logicName || '').trim());
}

async function findOpenPaperPosition({ symbol, symbolCustomName }, options = {}) {
  const db = options.paperPositionsDb || require('../config/db').paperPositionsDb;
  if (!db || !symbolCustomName) return null;
  const rows = await db.find({ status: { $in: OPEN_PAPER_POSITION_STATUSES }, strategy: symbolCustomName });
  return (Array.isArray(rows) ? rows : []).find((row) => !symbol || row.symbol === symbol) || null;
}

async function resolvePaperContext(symbolCustom = {}, options = {}) {
  if (!isPositionAwareLogic(getLogicName(symbolCustom))) return null;
  const position = await findOpenPaperPosition({
    symbol: symbolCustom.symbol,
    symbolCustomName: symbolCustom.symbolCustomName,
  }, options);
  if (!position) return { openPosition: null };
  return {
    openPosition: {
      _id: position._id,
      type: position.type,
      entryPrice: position.entryPrice ?? null,
      entryTime: position.openedAt || position.createdAt || null,
      openedAt: position.openedAt || null,
      sl: position.currentSl ?? position.sl ?? null,
      status: position.status,
    },
  };
}

function isPaperTradeSignal(signal = {}) {
  return signal.signal === 'BUY' || signal.signal === 'SELL' || signal.signal === 'CLOSE';
}

function getLogicName(symbolCustom = {}) {
  return String(
    symbolCustom.logicName
      || symbolCustom.registryLogicName
      || symbolCustom.symbolCustomName
      || ''
  ).trim();
}

function isPlaceholderSymbolCustom(symbolCustom = {}) {
  return getLogicName(symbolCustom) === PLACEHOLDER_SYMBOL_CUSTOM;
}

function buildIgnoredPaperSignal(symbolCustom = {}, reasonCode, reason) {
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
      scope: 'paper',
      logicName,
      timestamp: new Date(),
    }
  );
}

function getPaperRuntimeGate(symbolCustom = {}) {
  const logicName = getLogicName(symbolCustom);
  if (!symbolCustomRunMode.runsPaper(symbolCustom)) {
    return {
      allowed: false,
      reasonCode: 'SYMBOL_CUSTOM_PAPER_NOT_ENABLED',
      reason: `SymbolCustom run mode is "${symbolCustomRunMode.getRunMode(symbolCustom)}"`,
    };
  }

  if (isPlaceholderSymbolCustom(symbolCustom) || !getSymbolCustomLogic(logicName)) {
    return {
      allowed: false,
      reasonCode: SYMBOL_CUSTOM_PAPER_LOGIC_NOT_ALLOWED,
      reason: `SymbolCustom logic is not registered: ${logicName || 'UNKNOWN'}`,
    };
  }

  return { allowed: true, reasonCode: null, reason: null };
}

function applyPaperRuntimeSafetyGate(symbolCustoms = []) {
  const allowed = [];
  const ignoredSignals = [];
  (Array.isArray(symbolCustoms) ? symbolCustoms : []).forEach((symbolCustom) => {
    const gate = getPaperRuntimeGate(symbolCustom);
    if (gate.allowed) {
      allowed.push(symbolCustom);
      return;
    }
    ignoredSignals.push(buildIgnoredPaperSignal(symbolCustom, gate.reasonCode, gate.reason));
  });

  return { allowed, ignoredSignals };
}

function rememberSignal(signal) {
  lastSignals = [cloneValue(signal), ...lastSignals].slice(0, MAX_LAST_SIGNALS);
}

function buildPaperSignalPayload(signal = {}) {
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
    scope: 'paper',
    ...(confidence !== undefined ? { confidence } : {}),
    ...(rawConfidence !== undefined ? { rawConfidence } : {}),
    ...(marketQualityScore !== undefined ? { marketQualityScore } : {}),
    ...(marketQualityThreshold !== undefined ? { marketQualityThreshold } : {}),
    parameterSnapshot,
  };

  return {
    ...cloneValue(signal),
    scope: 'paper',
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
    symbolCustomId: signal.symbolCustomId || null,
    symbolCustomName: signal.symbolCustomName,
    logicName: signal.logicName,
    metadata,
  };
}

function resolvePaperSignalHandler(service, options = {}) {
  const candidateService = options.paperTradingService || service;
  for (const methodName of ['submitSymbolCustomSignal', 'submitExternalPaperSignal']) {
    if (candidateService && typeof candidateService[methodName] === 'function') {
      return {
        handler: candidateService[methodName],
        context: candidateService,
        methodName,
      };
    }
  }

  return { handler: null, context: null, methodName: null };
}

function getDefaultPaperTradingService() {
  return require('./paperTradingService');
}

async function ensurePaperTradingConnected(paperTradingService) {
  if (paperTradingService && typeof paperTradingService.ensureConnected === 'function') {
    await paperTradingService.ensureConnected({ source: 'symbolCustomPaperRuntime' });
  }
}

async function handleSymbolCustomPaperSignal(signal, options = {}) {
  const payload = buildPaperSignalPayload(signal);
  rememberSignal(payload);

  if (!isPaperTradeSignal(payload)) {
    console.log(
      `[SymbolCustom] Paper signal ignored source=symbolCustom scope=paper `
      + `symbolCustomName=${payload.symbolCustomName || 'UNKNOWN'} `
      + `logicName=${payload.logicName || 'UNKNOWN'} signal=${payload.signal || 'NONE'}`
    );
    return {
      success: true,
      action: 'ignored',
      signal: payload,
    };
  }

  const paperTradingService = options.paperTradingService || getDefaultPaperTradingService();

  if (isPositionAwareLogic(payload.logicName)) {
    const openPosition = await findOpenPaperPosition(payload, options);
    if (payload.signal === 'CLOSE') {
      if (!openPosition || openPosition.status !== 'OPEN') {
        return { success: true, action: 'ignored', reasonCode: 'NO_OPEN_PAPER_POSITION', signal: payload };
      }
      if (typeof paperTradingService.closePosition !== 'function') {
        throw buildHttpError(SYMBOL_CUSTOM_PAPER_SIGNAL_HANDLER_NOT_AVAILABLE, 500);
      }
      const reason = payload.exitReason || payload.reasonCode || 'STRATEGY_EXIT';
      console.log(`[SymbolCustom] Paper strategy exit symbolCustomName=${payload.symbolCustomName} positionId=${openPosition._id} reason=${reason}`);
      const closeResult = await paperTradingService.closePosition(openPosition._id, reason);
      return { ...(closeResult || {}), success: closeResult?.success === true, action: 'paper_closed', signal: payload };
    }
    if (openPosition) {
      return { success: true, action: 'open_position_skipped', positionId: openPosition._id, signal: payload };
    }
  } else if (payload.signal === 'CLOSE') {
    return { success: true, action: 'ignored', reasonCode: 'CLOSE_NOT_SUPPORTED_FOR_LOGIC', signal: payload };
  }

  const { handler, context, methodName } = resolvePaperSignalHandler(paperTradingService, options);
  if (!handler) {
    throw buildHttpError(SYMBOL_CUSTOM_PAPER_SIGNAL_HANDLER_NOT_AVAILABLE, 500);
  }

  await ensurePaperTradingConnected(paperTradingService);

  const result = methodName === 'submitExternalPaperSignal'
    ? await handler.call(context, payload, { source: 'symbolCustom' })
    : await handler.call(context, payload);
  const action = result?.status === 'FILLED' ? 'paper_filled'
    : result?.status === 'PENDING' ? 'paper_pending' : 'paper_rejected';
  return { ...result, success: result?.status === 'FILLED' && result.success === true, action, signal: payload };
}

function resetScanCounters() {
  activePaperCustoms = 0;
  lastSignalCount = 0;
}

function buildDisabledScanResult() {
  return {
    success: false,
    enabled: false,
    forced: false,
    scanned: 0,
    submitted: 0,
    ignored: 0,
    activePaperCustoms: 0,
    signalCount: 0,
    signals: [],
    results: [],
    reasonCode: SYMBOL_CUSTOM_PAPER_RUNTIME_DISABLED,
  };
}

function assertCandleProviderAvailable(symbolCustoms, getCandlesFn) {
  if (typeof getCandlesFn === 'function') {
    return;
  }

  const requiresCandles = symbolCustoms.filter((symbolCustom) => !isPlaceholderSymbolCustom(symbolCustom));
  if (requiresCandles.length === 0) {
    return;
  }

  throw buildHttpError(SYMBOL_CUSTOM_CANDLE_PROVIDER_REQUIRED, 400, requiresCandles.map((symbolCustom) => ({
    symbolCustomId: symbolCustom._id || null,
    symbolCustomName: symbolCustom.symbolCustomName,
    logicName: getLogicName(symbolCustom),
  })));
}

async function runPaperScan({ getCandlesFn, activeProfile, force = false } = {}) {
  const forced = force === true;
  const enabled = isEnabled();

  if (!enabled && !forced) {
    resetScanCounters();
    return buildDisabledScanResult();
  }

  try {
    const effectiveGetCandlesFn = getCandlesFn || runtimeGetCandlesFn;
    const activeSymbolCustoms = await symbolCustomEngine.listActivePaperSymbolCustoms();
    activePaperCustoms = activeSymbolCustoms.length;
    const gated = applyPaperRuntimeSafetyGate(activeSymbolCustoms);
    assertCandleProviderAvailable(gated.allowed, effectiveGetCandlesFn);

    const analyzedSignals = await symbolCustomEngine.analyzeAllPaperSymbolCustoms(
      effectiveGetCandlesFn,
      {
        scope: 'paper',
        activeProfile: activeProfile || runtimeActiveProfile,
        symbolCustoms: gated.allowed,
        resolveContext: (symbolCustom) => resolvePaperContext(symbolCustom),
      }
    );
    const signals = [...gated.ignoredSignals, ...analyzedSignals];

    lastSignalCount = signals.length;
    lastScanAt = new Date();
    lastError = null;

    const results = [];
    for (const signal of signals) {
      results.push(await handleSymbolCustomPaperSignal(signal));
    }

    return {
      success: true,
      enabled,
      forced,
      scanned: activePaperCustoms,
      activePaperCustoms,
      signalCount: signals.length,
      submitted: results.filter(result => result.brokerAccepted === true).length,
      filled: results.filter(result => result.action === 'paper_filled').length,
      pending: results.filter(result => result.action === 'paper_pending').length,
      rejected: results.filter(result => result.action === 'paper_rejected').length,
      ignored: results.filter((result) => result.action === 'ignored').length,
      signals,
      results,
    };
  } catch (error) {
    lastError = error.message;
    throw error;
  }
}

function getScanIntervalMs(options = {}) {
  const requested = Number(options.intervalMs || process.env.SYMBOL_CUSTOM_PAPER_SCAN_INTERVAL_MS);
  return Number.isFinite(requested) && requested > 0 ? requested : DEFAULT_SCAN_INTERVAL_MS;
}

function start(options = {}) {
  if (!isEnabled()) {
    return {
      success: false,
      enabled: false,
      running: false,
      message: 'SymbolCustom paper runtime disabled',
    };
  }

  if (running) {
    return {
      success: true,
      enabled: true,
      running: true,
      message: 'SymbolCustom paper runtime already running',
    };
  }

  runtimeGetCandlesFn = typeof options.getCandlesFn === 'function' ? options.getCandlesFn : null;
  runtimeActiveProfile = options.activeProfile || null;
  running = true;

  timer = setInterval(() => {
    runPaperScan({}).catch((error) => {
      lastError = error.message;
      console.error(`[SymbolCustom] Paper runtime scan failed: ${error.message}`);
    });
  }, getScanIntervalMs(options));

  if (typeof timer.unref === 'function') {
    timer.unref();
  }

  return {
    success: true,
    enabled: true,
    running: true,
    message: 'SymbolCustom paper runtime started',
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
    running,
    message: 'SymbolCustom paper runtime stopped',
  };
}

function isRunning() {
  return running;
}

function getStatus() {
  return {
    enabled: isEnabled(),
    running,
    lastScanAt,
    lastError,
    activePaperCustoms,
    lastSignalCount,
    lastSignals: cloneValue(lastSignals),
  };
}

module.exports = {
  SYMBOL_CUSTOM_PAPER_ENABLED_ENV,
  SYMBOL_CUSTOM_PAPER_RUNTIME_DISABLED,
  SYMBOL_CUSTOM_PAPER_SIGNAL_HANDLER_NOT_AVAILABLE,
  SYMBOL_CUSTOM_CANDLE_PROVIDER_REQUIRED,
  SYMBOL_CUSTOM_PAPER_LOGIC_NOT_ALLOWED,
  POSITION_AWARE_PAPER_LOGICS,
  isEnabled,
  resolvePaperContext,
  runPaperScan,
  handleSymbolCustomPaperSignal,
  start,
  stop,
  isRunning,
  getStatus,
};
