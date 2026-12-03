const SymbolCustom = require('../models/SymbolCustom');
const SymbolCustomBacktest = require('../models/SymbolCustomBacktest');
const { getSymbolCustomLogic } = require('../symbolCustom/registry');
const { PLACEHOLDER_SYMBOL_CUSTOM } = require('../symbolCustom/logics/PlaceholderSymbolCustom');
const symbolCustomBacktestRunnerService = require('./symbolCustomBacktestRunnerService');
const symbolCustomCandleProviderService = require('./symbolCustomCandleProviderService');
const symbolCustomBacktestDetailStore = require('./symbolCustomBacktestDetailStore');
const symbolCustomBacktestProgressService = require('./symbolCustomBacktestProgressService');
const backtestSnapshotService = require('./backtestSnapshotService');
const backtestDataQualityService = require('./backtestDataQualityService');
const historicalExecutionKernel = require('./historicalExecutionKernel');
const researchIdentityService = require('./researchIdentityService');
const { normalizeDateRange } = require('../utils/candleRange');
const RiskProfile = require('../models/RiskProfile');
const {
  throwIfSymbolCustomBacktestCancelled,
  isSymbolCustomBacktestCancelled,
} = require('../utils/symbolCustomBacktestCancellation');

const SYMBOL_CUSTOM_LOGIC_NOT_REGISTERED = 'SYMBOL_CUSTOM_LOGIC_NOT_REGISTERED';
const SYMBOL_CUSTOM_BACKTEST_CANDLES_REQUIRED = 'SYMBOL_CUSTOM_BACKTEST_CANDLES_REQUIRED';
const {
  SYMBOL_CUSTOM_BACKTEST_DATE_RANGE_REQUIRED,
  SYMBOL_CUSTOM_BACKTEST_CANDLES_NOT_FOUND,
} = symbolCustomCandleProviderService;
const PHASE_1_PLACEHOLDER_BACKTEST_MESSAGE = 'Placeholder SymbolCustom has no active backtest logic';
const DEFAULT_MAX_STORED_CHART_CANDLES = 5000;
const DEFAULT_MAX_STORED_EQUITY_POINTS = 5000;
const DEFAULT_INITIAL_CHART_WINDOW_CANDLES = 1000;

function buildHttpError(message, statusCode, details = undefined) {
  const error = new Error(message);
  error.statusCode = statusCode;
  if (details) error.details = details;
  return error;
}

function normalizeSymbol(value) {
  return String(value || '').trim().toUpperCase();
}

function normalizeBooleanFilter(value) {
  if (value === true || value === false) return value;
  if (value === undefined || value === null || value === '') return undefined;

  const normalized = String(value).trim().toLowerCase();
  if (normalized === 'true') return true;
  if (normalized === 'false') return false;
  return undefined;
}

function normalizePositiveInteger(value) {
  if (value === undefined || value === null || value === '') return undefined;
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return undefined;
  return Math.floor(number);
}

function normalizeMaxSeriesLength(value, fallback) {
  const normalized = normalizePositiveInteger(value);
  return normalized || fallback;
}

function normalizeTruthy(value) {
  if (value === true) return true;
  if (value === false || value === undefined || value === null || value === '') return false;
  return ['true', '1', 'yes'].includes(String(value).trim().toLowerCase());
}

function buildListFilter(filter = {}) {
  const query = {};
  const symbol = normalizeSymbol(filter.symbol);
  if (symbol) query.symbol = symbol;

  for (const field of ['symbolCustomId', 'symbolCustomName', 'logicName', 'status']) {
    const value = String(filter[field] || '').trim();
    if (value) query[field] = value;
  }

  const mode = String(filter.mode || '').trim();
  if (mode) query.mode = mode;

  const hasTrades = normalizeBooleanFilter(filter.hasTrades);
  if (hasTrades !== undefined) {
    query['summary.trades'] = hasTrades ? { $gt: 0 } : 0;
  }

  return query;
}

function buildListOptions(filter = {}) {
  return {
    limit: normalizePositiveInteger(filter.limit),
    summary: !normalizeTruthy(filter.includeDetails || filter.full || filter.detail),
  };
}

function buildZeroSummary() {
  return {
    trades: 0,
    wins: 0,
    losses: 0,
    netPnl: 0,
    grossWin: 0,
    grossLoss: 0,
    profitFactor: null,
    winRate: null,
    avgR: null,
    maxDrawdown: 0,
    maxSingleLoss: 0,
    maxWin: 0,
    rejectedSignals: 0,
  };
}

function normalizeChartCandle(candle = {}) {
  return {
    time: candle.time || candle.timestamp || candle.date || null,
    open: Number(candle.open),
    high: Number(candle.high),
    low: Number(candle.low),
    close: Number(candle.close),
    volume: Number(candle.volume ?? candle.tickVolume ?? 0),
  };
}

function getCandleTime(candle = {}) {
  return candle.time || candle.timestamp || candle.date || candle.datetime || null;
}

function getSeriesRange(candles = []) {
  if (!Array.isArray(candles) || candles.length === 0) {
    return { firstTime: null, lastTime: null, count: 0 };
  }
  return {
    firstTime: getCandleTime(candles[0]),
    lastTime: getCandleTime(candles[candles.length - 1]),
    count: candles.length,
  };
}

function getDefaultVisibleRange(candles = []) {
  if (!Array.isArray(candles) || candles.length === 0) {
    return { from: null, to: null };
  }

  const windowSize = Math.min(160, candles.length);
  return {
    from: candles[Math.max(0, candles.length - windowSize)].time,
    to: candles[candles.length - 1].time,
  };
}

function buildSymbolCustomTradeEvents(trades = []) {
  return (Array.isArray(trades) ? trades : []).map((trade, index) => ({
    tradeId: trade.tradeId != null ? trade.tradeId : index + 1,
    direction: trade.side || trade.direction || '--',
    entryTime: trade.entryTime || null,
    entryPrice: trade.entryPrice,
    entryReason: trade.entryReason || '',
    setupReason: trade.entryReason || '',
    triggerReason: trade.logicName || '',
    exitTime: trade.exitTime || null,
    exitPrice: trade.exitPrice,
    exitReason: trade.exitReasonDetail
      ? `${trade.exitReason || 'MANUAL_CLOSE'}: ${trade.exitReasonDetail}`
      : (trade.exitReason || ''),
    exitReasonCode: trade.exitReason || '',
    exitReasonDetail: trade.exitReasonDetail || null,
    profitLoss: trade.pnl,
    profitPips: null,
    module: trade.logicName || 'SymbolCustom',
  }));
}

function buildSymbolCustomChartData({
  symbolCustom,
  logicName,
  candles,
  trades,
  startDate,
  endDate,
  backtestId = null,
  maxInitialCandles = DEFAULT_INITIAL_CHART_WINDOW_CANDLES,
}) {
  const entryCandles = candles && Array.isArray(candles.entry) ? candles.entry : [];
  if (!entryCandles.length) return null;
  const normalizedEntryCandles = entryCandles.map(normalizeChartCandle);
  const displayedCandles = maxInitialCandles && normalizedEntryCandles.length > maxInitialCandles
    ? normalizedEntryCandles.slice(-maxInitialCandles)
    : normalizedEntryCandles;
  const availableRoles = ['entry', 'setup', 'higher'].filter((role) => (
    candles && Array.isArray(candles[role]) && candles[role].length > 0
  ));
  const candleCounts = availableRoles.reduce((counts, role) => {
    counts[role] = Array.isArray(candles[role]) ? candles[role].length : 0;
    return counts;
  }, {});
  const fullRange = getSeriesRange(normalizedEntryCandles);
  const loadedRange = getSeriesRange(displayedCandles);
  return {
    source: 'symbolCustom',
    symbol: symbolCustom.symbol,
    strategy: symbolCustom.symbolCustomName,
    logicName,
    effectiveTimeframe: symbolCustom.timeframes?.entryTimeframe || '--',
    period: {
      start: startDate,
      end: endDate,
    },
    candles: displayedCandles,
    panels: [
      { kind: 'price', title: 'Price', series: [], referenceLines: [] },
    ],
    tradeEvents: buildSymbolCustomTradeEvents(trades),
    defaultVisibleRange: getDefaultVisibleRange(displayedCandles),
    windowing: backtestId ? {
      enabled: true,
      backtestId,
      role: 'entry',
      availableRoles,
      endpoint: `/api/symbol-customs/backtests/${encodeURIComponent(backtestId)}/chart-window`,
      totalCandleCount: normalizedEntryCandles.length,
      loadedCandleCount: displayedCandles.length,
      candleCounts,
      range: {
        from: fullRange.firstTime,
        to: fullRange.lastTime,
        loadedFrom: loadedRange.firstTime,
        loadedTo: loadedRange.lastTime,
      },
    } : null,
  };
}

function resolveLogicName(symbolCustom = {}) {
  return String(symbolCustom.logicName || symbolCustom.registryLogicName || symbolCustom.symbolCustomName || '').trim();
}

function hasUsableCandles(candles = {}) {
  return Boolean(candles)
    && typeof candles === 'object'
    && !Array.isArray(candles)
    && Array.isArray(candles.entry)
    && candles.entry.length > 0;
}

function buildCandleDiagnostics(candles = {}, timeframes = {}) {
  const setupTimeframe = timeframes.setupTimeframe || timeframes.entryTimeframe || null;
  const entryTimeframe = timeframes.entryTimeframe || null;
  const higherTimeframe = timeframes.higherTimeframe || setupTimeframe;
  const setupRange = getSeriesRange(candles.setup);
  const entryRange = getSeriesRange(candles.entry);
  const higherRange = getSeriesRange(candles.higher);
  return {
    setupTimeframe,
    entryTimeframe,
    higherTimeframe,
    setupCandles: setupRange.count,
    entryCandles: entryRange.count,
    higherCandles: higherRange.count,
    setupFirstTime: setupRange.firstTime,
    setupLastTime: setupRange.lastTime,
    entryFirstTime: entryRange.firstTime,
    entryLastTime: entryRange.lastTime,
    higherFirstTime: higherRange.firstTime,
    higherLastTime: higherRange.lastTime,
  };
}

async function resolveBacktestCandles({
  symbolCustom,
  startDate,
  endDate,
  candles,
  candleProvider,
  options = {},
}) {
  if (hasUsableCandles(candles)) {
    return { candles, source: 'body' };
  }

  const useHistoricalCandles = options.useHistoricalCandles !== false;
  if (!useHistoricalCandles) {
    return { candles: null, source: 'disabled' };
  }

  if (!startDate || !endDate) {
    throw buildHttpError(SYMBOL_CUSTOM_BACKTEST_DATE_RANGE_REQUIRED, 400, [
      { field: 'startDate', message: 'startDate is required when using historical candles' },
      { field: 'endDate', message: 'endDate is required when using historical candles' },
    ]);
  }

  const provider = typeof candleProvider === 'function'
    ? candleProvider
    : symbolCustomCandleProviderService.buildCandleProviderForSymbolCustom(symbolCustom);

  const provided = await provider({
    symbol: symbolCustom.symbol,
    timeframes: symbolCustom.timeframes || {},
    startDate,
    endDate,
    limit: options.limit,
  });
  if (hasUsableCandles(provided)) {
    return {
      candles: provided,
      source: typeof candleProvider === 'function' ? 'injectedProvider' : 'historicalProvider',
    };
  }

  return {
    candles: null,
    source: typeof candleProvider === 'function' ? 'injectedProvider' : 'historicalProvider',
    diagnostics: buildCandleDiagnostics(provided, symbolCustom.timeframes || {}),
  };
}

function buildBacktestPayload({
  _id = null,
  queueJobId = null,
  groupId = null,
  symbolCustom,
  logicName,
  status,
  startDate,
  endDate,
  initialBalance,
  finalBalance,
  parameters,
  costModel,
  costModelUsed,
  summary,
  trades,
  equityCurve,
  chartData,
  performance = null,
  candleDiagnostics = null,
  validity = null,
  dataSnapshot = null,
  simulationContract = null,
  timeContract = null,
  researchIdentity = null,
  researchIdentityInputs = null,
  costScenarios = null,
  message,
  error = null,
}) {
  return {
    ...(_id ? { _id } : {}),
    ...(queueJobId ? { queueJobId } : {}),
    ...(groupId ? { groupId } : {}),
    symbol: symbolCustom.symbol,
    symbolCustomId: symbolCustom._id,
    symbolCustomName: symbolCustom.symbolCustomName,
    logicName,
    mode: 'symbolCustom',
    status,
    startDate,
    endDate,
    initialBalance,
    finalBalance,
    timeframes: symbolCustom.timeframes || {},
    parameters,
    costModel,
    costModelUsed: costModelUsed || costModel || {},
    summary,
    performance: performance || {},
    candleDiagnostics: candleDiagnostics || {},
    ...(validity ? { validity } : {}),
    ...(dataSnapshot ? { dataSnapshot } : {}),
    ...(simulationContract ? { simulationContract } : {}),
    ...(timeContract ? { timeContract } : {}),
    ...(researchIdentity ? { researchIdentity } : {}),
    ...(researchIdentityInputs ? { researchIdentityInputs } : {}),
    ...(costScenarios ? { costScenarios } : {}),
    trades,
    equityCurve,
    chartData,
    message,
    error,
    completedAt: new Date(),
  };
}

function downsampleSeriesByIndex(series = [], maxLength) {
  if (!Array.isArray(series) || series.length <= maxLength) return series;
  if (maxLength <= 1) return [series[0]];

  const sampled = [];
  const usedIndexes = new Set();
  const step = (series.length - 1) / (maxLength - 1);

  for (let index = 0; index < maxLength; index += 1) {
    const sourceIndex = Math.min(series.length - 1, Math.round(index * step));
    if (!usedIndexes.has(sourceIndex)) {
      sampled.push(series[sourceIndex]);
      usedIndexes.add(sourceIndex);
    }
  }

  const lastIndex = series.length - 1;
  if (!usedIndexes.has(lastIndex)) {
    sampled[sampled.length - 1] = series[lastIndex];
  }

  return sampled;
}

function compactChartDataForStorage(chartData, maxCandles) {
  if (chartData?.windowing?.enabled) {
    return chartData;
  }
  if (!chartData || !Array.isArray(chartData.candles) || chartData.candles.length <= maxCandles) {
    return chartData;
  }

  const candles = downsampleSeriesByIndex(chartData.candles, maxCandles);
  return {
    ...chartData,
    candles,
    storage: {
      ...(chartData.storage || {}),
      downsampledCandles: true,
      originalCandleCount: chartData.candles.length,
      storedCandleCount: candles.length,
    },
  };
}

function compactBacktestPayloadForStorage(payload = {}, options = {}) {
  if (options.persistFullSeries === true) return payload;

  const maxChartCandles = normalizeMaxSeriesLength(options.maxStoredChartCandles, DEFAULT_MAX_STORED_CHART_CANDLES);
  const maxEquityPoints = normalizeMaxSeriesLength(options.maxStoredEquityPoints, DEFAULT_MAX_STORED_EQUITY_POINTS);
  const originalEquityCount = Array.isArray(payload.equityCurve) ? payload.equityCurve.length : 0;
  const equityCurve = downsampleSeriesByIndex(payload.equityCurve || [], maxEquityPoints);
  const chartData = compactChartDataForStorage(payload.chartData, maxChartCandles);
  const summary = { ...(payload.summary || {}) };
  const windowedCandles = Boolean(chartData?.windowing?.enabled);
  const originalCandleCount = windowedCandles
    ? Number(chartData.windowing.totalCandleCount || chartData.candles?.length || 0)
    : Number(chartData?.storage?.originalCandleCount || chartData?.candles?.length || 0);
  const storedCandleCount = windowedCandles
    ? Number(chartData.windowing.loadedCandleCount || chartData.candles?.length || 0)
    : Number(chartData?.storage?.storedCandleCount || chartData?.candles?.length || 0);

  if (originalEquityCount > equityCurve.length || chartData?.storage?.downsampledCandles || originalCandleCount > storedCandleCount) {
    summary.seriesStorage = {
      downsampled: originalEquityCount > equityCurve.length || Boolean(chartData?.storage?.downsampledCandles),
      windowedCandles,
      originalEquityPointCount: originalEquityCount,
      storedEquityPointCount: equityCurve.length,
      originalCandleCount,
      storedCandleCount,
    };
  }

  return {
    ...payload,
    summary,
    chartData,
    equityCurve,
  };
}

async function createStoredBacktest(fullPayload, options = {}) {
  const payloadWithId = {
    _id: fullPayload._id || symbolCustomBacktestDetailStore.createBacktestId(),
    ...fullPayload,
  };
  const compactedPayload = compactBacktestPayloadForStorage(payloadWithId, options);
  const storeStartedAt = Date.now();
  if (options.candleSeries) {
    await symbolCustomBacktestDetailStore.saveCandleChunks(
      payloadWithId._id,
      options.candleSeries,
      { timeframes: payloadWithId.timeframes || {}, detailsDir: options.detailsDir }
    );
  }
  if (compactedPayload.performance || options.performanceStartMs) {
    compactedPayload.performance = {
      ...(compactedPayload.performance || {}),
      chartStoreMs: Date.now() - storeStartedAt,
      totalMs: options.performanceStartMs ? Date.now() - options.performanceStartMs : compactedPayload.performance?.totalMs,
    };
  }
  const mainRecord = symbolCustomBacktestDetailStore.stripBacktestDetails(compactedPayload);
  const { details } = await symbolCustomBacktestDetailStore.saveBacktestDetails(compactedPayload);
  const created = await SymbolCustomBacktest.create(mainRecord, { includeDetails: false });
  return symbolCustomBacktestDetailStore.mergeBacktestDetails(created, details);
}

async function runSymbolCustomBacktest({
  symbolCustomId,
  symbolCustomSnapshot,
  queueJobId,
  groupId,
  startDate,
  endDate,
  initialBalance,
  parameters,
  costModel,
  candles,
  candleProvider,
  options,
  progressRunId,
  simulationContractVersion = 'v2_next_bar_open',
  dataPolicy = 'strict',
} = {}) {
  const performanceStartMs = Date.now();
  throwIfSymbolCustomBacktestCancelled(options, 'request_start');
  if (!symbolCustomId) {
    throw buildHttpError('symbolCustomId is required', 400, [
      { field: 'symbolCustomId', message: 'Required' },
    ]);
  }

  const snapshotId = symbolCustomSnapshot && symbolCustomSnapshot._id
    ? String(symbolCustomSnapshot._id)
    : null;
  if (snapshotId && snapshotId !== String(symbolCustomId)) {
    throw buildHttpError('SymbolCustom snapshot does not match symbolCustomId', 400);
  }
  const symbolCustom = symbolCustomSnapshot
    ? JSON.parse(JSON.stringify(symbolCustomSnapshot))
    : await SymbolCustom.findById(symbolCustomId);
  if (!symbolCustom) {
    throw buildHttpError('SymbolCustom not found', 404);
  }
  options = { ...options, ...require('../utils/brokerValuationContract').freezeValuationOptions(symbolCustom.symbol, options) };
  throwIfSymbolCustomBacktestCancelled(options, 'record_loaded');

  const logicName = resolveLogicName(symbolCustom);
  if (progressRunId) {
    symbolCustomBacktestProgressService.startRun(progressRunId, {
      symbol: symbolCustom.symbol,
      symbolCustomId,
      symbolCustomName: symbolCustom.symbolCustomName,
      logicName,
      startDate,
      endDate,
      stage: 'Loading SymbolCustom logic',
      message: 'Resolving SymbolCustom record and registered logic',
      percent: 4,
    });
  }
  const logic = getSymbolCustomLogic(logicName);
  if (!logic) {
    if (progressRunId) {
      symbolCustomBacktestProgressService.failRun(progressRunId, new Error(SYMBOL_CUSTOM_LOGIC_NOT_REGISTERED), {
        stage: 'Logic not registered',
      });
    }
    throw buildHttpError(SYMBOL_CUSTOM_LOGIC_NOT_REGISTERED, 400, [
      { field: 'logicName', message: SYMBOL_CUSTOM_LOGIC_NOT_REGISTERED },
    ]);
  }

  if (logic.name === PLACEHOLDER_SYMBOL_CUSTOM) {
    throwIfSymbolCustomBacktestCancelled(options, 'before_placeholder_persist');
    const stored = await createStoredBacktest(buildBacktestPayload({
        queueJobId,
        groupId,
        symbolCustom,
        logicName,
        status: 'stub',
        startDate,
        endDate,
        initialBalance,
        finalBalance: initialBalance ?? null,
        parameters: parameters || symbolCustom.parameters || {},
        costModel: costModel || {},
        costModelUsed: costModel || {},
        summary: buildZeroSummary(),
        trades: [],
        equityCurve: [],
        message: PHASE_1_PLACEHOLDER_BACKTEST_MESSAGE,
      }), options || {});
    if (progressRunId) {
      symbolCustomBacktestProgressService.completeRun(progressRunId, {
        stage: 'Placeholder complete',
        message: PHASE_1_PLACEHOLDER_BACKTEST_MESSAGE,
      });
    }
    return stored;
  }

  if (progressRunId) {
    symbolCustomBacktestProgressService.updateRun(progressRunId, {
      stage: 'Resolving historical candles',
      message: 'Loading entry/setup/higher timeframe candles',
      percent: 10,
    });
  }
  const fetchStartedAt = Date.now();
  const resolved = await resolveBacktestCandles({
    symbolCustom,
    startDate,
    endDate,
    candles,
    candleProvider,
    options,
  });
  throwIfSymbolCustomBacktestCancelled(options, 'candles_loaded');
  const fetchMs = Date.now() - fetchStartedAt;
  const candleDiagnostics = buildCandleDiagnostics(resolved.candles || {}, symbolCustom.timeframes || {});

  if (!resolved.candles) {
    const missingCandlesReason = (resolved.source === 'historicalProvider' || resolved.source === 'injectedProvider')
      ? SYMBOL_CUSTOM_BACKTEST_CANDLES_NOT_FOUND
      : SYMBOL_CUSTOM_BACKTEST_CANDLES_REQUIRED;
    if (progressRunId) {
      symbolCustomBacktestProgressService.failRun(progressRunId, new Error(missingCandlesReason), {
        stage: 'Candles unavailable',
      });
    }
    if (resolved.source === 'historicalProvider' || resolved.source === 'injectedProvider') {
      const diagnostics = resolved.diagnostics || candleDiagnostics || buildCandleDiagnostics({}, symbolCustom.timeframes || {});
      const entryTimeframe = diagnostics.entryTimeframe || 'entry timeframe';
      const error = buildHttpError(SYMBOL_CUSTOM_BACKTEST_CANDLES_NOT_FOUND, 400, [
        {
          field: 'candles.entry',
          message: `No ${entryTimeframe} entry candles found for selected date range`,
          ...diagnostics,
        },
      ]);
      error.reasonCode = SYMBOL_CUSTOM_BACKTEST_CANDLES_NOT_FOUND;
      error.hint = `This SymbolCustom requires ${entryTimeframe} entry candles, but MT5 returned ${diagnostics.entryCandles}. Load more ${entryTimeframe} history in MT5 or choose a date range covered by the terminal history cache.`;
      throw error;
    }

    throw buildHttpError(SYMBOL_CUSTOM_BACKTEST_CANDLES_REQUIRED, 400, [
      { field: 'candles', message: 'candles.entry or candleProvider is required for non-placeholder SymbolCustom backtests' },
    ]);
  }

  const snapshotStartedAt = Date.now();
  const roleTimeframes = {
    entry: symbolCustom.timeframes?.entryTimeframe,
    setup: symbolCustom.timeframes?.setupTimeframe || symbolCustom.timeframes?.entryTimeframe,
    higher: symbolCustom.timeframes?.higherTimeframe || symbolCustom.timeframes?.setupTimeframe || symbolCustom.timeframes?.entryTimeframe,
  };
  const normalizedRequestedRange = normalizeDateRange(startDate, endDate);
  const snapshotRequestedRange = {
    from: normalizedRequestedRange.start.toISOString(),
    to: normalizedRequestedRange.endExclusive.toISOString(),
  };
  const snapshot = await backtestSnapshotService.createSnapshot({
    dataPolicy,
    metadata: {
      runType: 'symbolCustom',
      symbolCustomId,
      logicName,
    },
    datasets: ['entry', 'setup', 'higher']
      .filter((role) => Array.isArray(resolved.candles[role]) && resolved.candles[role].length > 0)
      .map((role) => ({
        role,
        symbol: symbolCustom.symbol,
        timeframe: roleTimeframes[role],
        candles: resolved.candles[role],
        requestedRange: snapshotRequestedRange,
        // Request-body candles are not an authoritative historical source. Ignore any
        // caller-supplied provenance so an API payload cannot self-attest finality.
        diagnostics: resolved.source === 'body'
          ? null
          : (resolved.candles[role].cacheDiagnostics || null),
        source: resolved.source,
      })),
  });
  throwIfSymbolCustomBacktestCancelled(options, 'snapshot_created');
  const dataSnapshot = {
    snapshotId: snapshot.snapshotId,
    schemaVersion: snapshot.schemaVersion,
    verificationStatus: snapshot.validity?.finality?.status || backtestSnapshotService.LEGACY_UNVERIFIED_STATUS,
    datasets: snapshot.datasets.map((dataset) => ({
      role: dataset.role,
      symbol: dataset.symbol,
      timeframe: dataset.timeframe,
      count: dataset.count,
      chunkHashes: dataset.chunks.map((chunk) => chunk.hash),
      finality: dataset.finality,
    })),
  };
  if (!snapshot.validity.valid) {
    throwIfSymbolCustomBacktestCancelled(options, 'before_invalid_data_persist');
    const integrityError = snapshot.validity.errors[0]?.message || 'invalid_data';
    const stored = await createStoredBacktest(buildBacktestPayload({
      queueJobId,
      groupId,
      symbolCustom,
      logicName,
      status: 'invalid_data',
      startDate,
      endDate,
      initialBalance,
      finalBalance: initialBalance ?? null,
      parameters: parameters || symbolCustom.parameters || {},
      costModel: costModel || {},
      costModelUsed: costModel || {},
      summary: buildZeroSummary(),
      trades: [],
      equityCurve: [],
      performance: { fetchMs, snapshotMs: Date.now() - snapshotStartedAt, totalMs: Date.now() - performanceStartMs },
      candleDiagnostics,
      validity: snapshot.validity,
      dataSnapshot,
      simulationContract: { version: simulationContractVersion },
      timeContract: backtestDataQualityService.TIME_CONTRACT,
      message: 'SymbolCustom backtest was not simulated because candle data failed the strict integrity gate.',
      error: integrityError,
    }), options || {});
    if (progressRunId) {
      symbolCustomBacktestProgressService.failRun(progressRunId, new Error(integrityError), {
        stage: 'Data integrity gate failed',
      });
    }
    return stored;
  }

  const { datasets: executableCandles } = await backtestSnapshotService.readExecutableSnapshot(snapshot.snapshotId);

  try {
    throwIfSymbolCustomBacktestCancelled(options, 'before_simulation');
    if (progressRunId) {
      symbolCustomBacktestProgressService.updateRun(progressRunId, {
        stage: 'Preparing simulation',
        message: 'Merging parameters and initializing backtest runner',
        percent: 16,
      });
    }
    const mergedParameters = {
      ...(symbolCustom.parameters || {}),
      ...(parameters || {}),
    };
    const runnerOptions = {
      ...(options || {}),
      costScenario: 'baseline',
      entryDelayBars: 0,
      simulationContractVersion,
    };
    if (!runnerOptions.strategyDailyStop) {
      try {
        runnerOptions.strategyDailyStop = RiskProfile.getStrategyDailyStop(await RiskProfile.getActive());
      } catch (_) {
        runnerOptions.strategyDailyStop = RiskProfile.getDefaultStrategyDailyStop();
      }
    }
    const simulationStartedAt = Date.now();
    const simulation = await symbolCustomBacktestRunnerService.runSymbolCustomBacktestSimulation({
      symbolCustom,
      logic,
      logicName,
      candles: executableCandles,
      parameters: mergedParameters,
      costModel: costModel || {},
      initialBalance,
      options: runnerOptions,
      onProgress: progressRunId
        ? (progress) => symbolCustomBacktestProgressService.updateRun(progressRunId, progress)
        : null,
    });
    throwIfSymbolCustomBacktestCancelled(options, 'baseline_complete');
    const simulationMs = Date.now() - simulationStartedAt;
    const effectiveParameters = simulation.parametersUsed || mergedParameters;
    const costScenarios = [{
      name: 'baseline',
      summary: simulation.summary,
      costModelUsed: simulation.costModelUsed,
    }];
    if (options?.includeCostScenarios !== false) {
      for (const scenarioName of ['stress', 'severe']) {
        throwIfSymbolCustomBacktestCancelled(options, `before_${scenarioName}_simulation`);
        const scenario = historicalExecutionKernel.buildScenarioCostModel(costModel || {}, scenarioName);
        const scenarioSimulation = await symbolCustomBacktestRunnerService.runSymbolCustomBacktestSimulation({
          symbolCustom,
          logic,
          logicName,
          candles: executableCandles,
          parameters: mergedParameters,
          costModel: costModel || {},
          initialBalance,
          options: {
            ...runnerOptions,
            costScenario: scenarioName,
            entryDelayBars: scenario.entryDelayBars,
            simulationContractVersion,
          },
          onProgress: null,
        });
        throwIfSymbolCustomBacktestCancelled(options, `${scenarioName}_simulation_complete`);
        costScenarios.push({
          name: scenarioName,
          summary: scenarioSimulation.summary,
          costModelUsed: scenarioSimulation.costModelUsed,
        });
      }
    }
    const resolvedRiskContract = researchIdentityService.buildSymbolCustomRiskContract({
      symbolCustom,
      strategyDailyStop: simulation.executionContract?.strategyDailyStop
        || runnerOptions.strategyDailyStop
        || null,
    });
    const researchContract = researchIdentityService.buildResearchIdentity({
      source: 'symbolCustom',
      strategyType: symbolCustom.symbolCustomName,
      logic,
      parameters: effectiveParameters,
      dataSnapshot,
      timeframes: symbolCustom.timeframes || {},
      costContract: simulation.costModelUsed,
      instrumentContract: { symbol: symbolCustom.symbol, valuationContract: simulation.executionContract?.valuationContract || null },
      riskContract: resolvedRiskContract,
      simulationContract: {
        version: simulationContractVersion,
        executionMode: simulation.executionMode,
        executionContract: simulation.executionContract,
      },
      timeContract: backtestDataQualityService.TIME_CONTRACT,
    });
    const researchIdentity = researchContract.researchIdentity;
    throwIfSymbolCustomBacktestCancelled(options, 'before_chart_build');
    if (progressRunId) {
      symbolCustomBacktestProgressService.updateRun(progressRunId, {
        stage: 'Building chart snapshot',
        message: 'Preparing candle chart data and trade markers',
        percent: 94,
      });
    }
    const backtestId = symbolCustomBacktestDetailStore.createBacktestId();
    const chartBuildStartedAt = Date.now();
    const chartData = buildSymbolCustomChartData({
      symbolCustom,
      logicName,
      candles: executableCandles,
      trades: simulation.trades,
      startDate,
      endDate,
      backtestId,
      maxInitialCandles: options?.initialChartWindowCandles || DEFAULT_INITIAL_CHART_WINDOW_CANDLES,
    });
    throwIfSymbolCustomBacktestCancelled(options, 'chart_built');
    const chartBuildMs = Date.now() - chartBuildStartedAt;

    const payload = buildBacktestPayload({
      _id: backtestId,
      queueJobId,
      groupId,
      symbolCustom,
      logicName,
      status: simulation.status,
      startDate,
      endDate,
      initialBalance: simulation.initialBalance,
      finalBalance: simulation.finalBalance,
      parameters: effectiveParameters,
      costModel: simulation.costModelUsed,
      costModelUsed: simulation.costModelUsed,
      costScenarios,
      summary: simulation.summary,
      trades: simulation.trades,
      equityCurve: simulation.equityCurve,
      chartData,
      performance: {
        fetchMs,
        snapshotMs: Date.now() - snapshotStartedAt,
        simulationMs,
        chartBuildMs,
        chartStoreMs: 0,
        totalMs: Date.now() - performanceStartMs,
      },
      candleDiagnostics,
      validity: snapshot.validity,
      dataSnapshot,
      simulationContract: {
        version: simulationContractVersion,
        executionMode: simulation.executionMode,
        executionContract: simulation.executionContract,
      },
      timeContract: backtestDataQualityService.TIME_CONTRACT,
      researchIdentity,
      researchIdentityInputs: researchContract.identityInputs,
      message: simulation.message,
    });

    if (progressRunId) {
      symbolCustomBacktestProgressService.updateRun(progressRunId, {
        stage: 'Saving result',
        message: 'Persisting summary, trades, equity curve, and chart detail',
        percent: 97,
      });
    }
    throwIfSymbolCustomBacktestCancelled(options, 'before_result_persist');
    const stored = await createStoredBacktest(payload, {
      ...(options || {}),
      candleSeries: executableCandles,
      performanceStartMs,
    });
    if (progressRunId) {
      symbolCustomBacktestProgressService.completeRun(progressRunId, {
        stage: 'Completed',
        message: 'SymbolCustom backtest completed',
      });
    }
    return stored;
  } catch (error) {
    if (isSymbolCustomBacktestCancelled(error)) {
      if (progressRunId) {
        symbolCustomBacktestProgressService.cancelRun(progressRunId, {
          stage: 'Cancelled',
          message: error.message || 'SymbolCustom backtest cancelled',
        });
      }
      throw error;
    }
    if (progressRunId) {
      symbolCustomBacktestProgressService.failRun(progressRunId, error);
    }
    return createStoredBacktest(buildBacktestPayload({
      queueJobId,
      groupId,
      symbolCustom,
      logicName,
      status: 'failed',
      startDate,
      endDate,
      initialBalance,
      finalBalance: initialBalance ?? null,
      parameters: parameters || symbolCustom.parameters || {},
      costModel: costModel || {},
      costModelUsed: costModel || {},
      summary: buildZeroSummary(),
      trades: [],
      equityCurve: [],
      message: 'SymbolCustom backtest failed',
      error: error.message,
    }), options || {});
  }
}

async function getSymbolCustomBacktest(id) {
  const record = await SymbolCustomBacktest.findById(id);
  return symbolCustomBacktestDetailStore.hydrateBacktest(record);
}

async function getSymbolCustomBacktestChartWindow(id, query = {}) {
  const record = await getSymbolCustomBacktest(id);
  if (!record) return null;

  const window = await symbolCustomBacktestDetailStore.loadCandleWindow(id, {
    role: query.role || 'entry',
    from: query.from,
    to: query.to,
  }, {
    minCandles: 12,
  });

  if (!window) {
    const error = buildHttpError('Stored raw candle window is not available for this SymbolCustom backtest', 404);
    error.reasonCode = 'SYMBOL_CUSTOM_CHART_MANIFEST_NOT_FOUND';
    error.hint = 'This is likely an older backtest created before raw candle window storage was added. Run a new SymbolCustom backtest to enable full candle replay.';
    throw error;
  }

  const roles = window.manifest.roles || {};
  const candleCounts = Object.keys(roles).reduce((counts, role) => {
    counts[role] = roles[role].totalCount || 0;
    return counts;
  }, {});
  const normalizedCandles = (window.candles || []).map(normalizeChartCandle);
  const loadedRange = getSeriesRange(normalizedCandles);

  return {
    backtestId: id,
    role: window.role,
    chartData: {
      source: 'symbolCustom',
      symbol: record.symbol,
      strategy: record.symbolCustomName,
      logicName: record.logicName,
      effectiveTimeframe: window.roleManifest.timeframe || record.timeframes?.entryTimeframe || '--',
      period: {
        start: record.startDate,
        end: record.endDate,
      },
      candles: normalizedCandles,
      panels: [
        { kind: 'price', title: 'Price', series: [], referenceLines: [] },
      ],
      tradeEvents: buildSymbolCustomTradeEvents(record.trades || []),
      defaultVisibleRange: loadedRange.count > 0
        ? { from: loadedRange.firstTime, to: loadedRange.lastTime }
        : { from: window.requestedRange.from, to: window.requestedRange.to },
      windowing: {
        enabled: true,
        backtestId: id,
        role: window.role,
        availableRoles: Object.keys(roles),
        endpoint: `/api/symbol-customs/backtests/${encodeURIComponent(id)}/chart-window`,
        totalCandleCount: window.roleManifest.totalCount || 0,
        loadedCandleCount: normalizedCandles.length,
        candleCounts,
        range: {
          from: window.roleManifest.firstTime || null,
          to: window.roleManifest.lastTime || null,
          loadedFrom: loadedRange.firstTime,
          loadedTo: loadedRange.lastTime,
          requestedFrom: window.requestedRange.from,
          requestedTo: window.requestedRange.to,
          expandedFromRequestedRange: Boolean(window.expanded),
        },
      },
    },
  };
}

async function listSymbolCustomBacktests(filter = {}) {
  return SymbolCustomBacktest.findAll(buildListFilter(filter), buildListOptions(filter));
}

async function listSymbolCustomBacktestsPage(filter = {}) {
  const page = Math.max(1, Math.floor(Number(filter.page) || 1));
  const requestedPageSize = filter.pageSize || filter.limit || 50;
  const pageSize = Math.min(100, Math.max(1, Math.floor(Number(requestedPageSize) || 50)));
  const query = buildListFilter(filter);
  const listOptions = buildListOptions(filter);
  listOptions.limit = pageSize;
  listOptions.skip = (page - 1) * pageSize;

  const [backtests, total] = await Promise.all([
    SymbolCustomBacktest.findAll(query, listOptions),
    SymbolCustomBacktest.count(query),
  ]);
  const totalPages = total > 0 ? Math.ceil(total / pageSize) : 0;

  return {
    backtests,
    pagination: {
      page,
      pageSize,
      total,
      totalPages,
      hasMore: page < totalPages,
    },
  };
}

async function deleteSymbolCustomBacktest(id) {
  const existing = await getSymbolCustomBacktest(id);
  if (!existing) return null;

  await SymbolCustomBacktest.remove(id);
  await symbolCustomBacktestDetailStore.deleteBacktestDetails(id);
  return existing;
}

module.exports = {
  PHASE_1_PLACEHOLDER_BACKTEST_MESSAGE,
  SYMBOL_CUSTOM_LOGIC_NOT_REGISTERED,
  SYMBOL_CUSTOM_BACKTEST_CANDLES_REQUIRED,
  SYMBOL_CUSTOM_BACKTEST_DATE_RANGE_REQUIRED,
  SYMBOL_CUSTOM_BACKTEST_CANDLES_NOT_FOUND,
  runSymbolCustomBacktest,
  getSymbolCustomBacktest,
  getSymbolCustomBacktestChartWindow,
  listSymbolCustomBacktests,
  listSymbolCustomBacktestsPage,
  deleteSymbolCustomBacktest,
};
