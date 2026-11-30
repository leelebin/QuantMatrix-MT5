const mt5Service = require('../services/mt5Service');
const strategyEngine = require('../services/strategyEngine');
const tradeExecutor = require('../services/tradeExecutor');
const positionMonitor = require('../services/positionMonitor');
const riskManager = require('../services/riskManager');
const strategyDailyStopService = require('../services/strategyDailyStopService');
const indicatorService = require('../services/indicatorService');
const websocketService = require('../services/websocketService');
const notificationHubService = require('../services/notificationHubService');
const Strategy = require('../models/Strategy');
const {
  CadenceScheduler,
  buildAssignmentStats,
  buildSignalScanBucketStatus,
  listActiveAssignments,
} = require('../services/assignmentRuntimeService');
const { getAllSymbols, getInstrument, instruments, INSTRUMENT_CATEGORIES } = require('../config/instruments');
const symbolResolver = require('../services/symbolResolver');
const liveTradingPermissionService = require('../services/liveTradingPermissionService');
const symbolCustomLiveRuntimeService = require('../services/symbolCustomLiveRuntimeService');
const symbolCustomPaperCandleProviderService = require('../services/symbolCustomPaperCandleProviderService');
const { resolveEntryMode } = require('../services/riskLocalLedgerProjection');

let tradingScheduler = null;

function getPricePrecision(instrument) {
  const pipSize = String(instrument?.pipSize || '0.01');
  if (pipSize.includes('e-')) {
    return parseInt(pipSize.split('e-')[1], 10);
  }

  const decimalPart = pipSize.split('.')[1];
  return decimalPart ? decimalPart.length : 2;
}

function roundPrice(value, instrument) {
  return parseFloat(Number(value).toFixed(getPricePrecision(instrument)));
}

function getLotPrecision(instrument) {
  const lotStep = String(instrument?.lotStep || instrument?.minLot || '0.01');
  if (lotStep.includes('e-')) {
    return parseInt(lotStep.split('e-')[1], 10);
  }

  const decimalPart = lotStep.split('.')[1];
  return decimalPart ? decimalPart.length : 2;
}

function createHttpError(message, statusCode = 400, details = null) {
  const error = new Error(message);
  error.statusCode = statusCode;
  if (details) error.details = details;
  return error;
}

function normalizeManualVolume(volume, instrument) {
  const numericVolume = Number(volume);
  if (!Number.isFinite(numericVolume) || numericVolume <= 0) {
    throw createHttpError('Lot size must be a positive number.');
  }

  const lotStep = Number(instrument?.lotStep) || 0.01;
  const minLot = Number(instrument?.minLot) || lotStep;
  const precision = getLotPrecision(instrument);
  const normalizedVolume = parseFloat(numericVolume.toFixed(precision));
  const stepRatio = normalizedVolume / lotStep;

  if (normalizedVolume < minLot) {
    throw createHttpError(
      `Lot size must be at least ${minLot.toFixed(precision)} for ${instrument.symbol}.`
    );
  }

  if (Math.abs(stepRatio - Math.round(stepRatio)) > 1e-8) {
    throw createHttpError(
      `Lot size must follow step ${lotStep.toFixed(precision)} for ${instrument.symbol}.`
    );
  }

  return normalizedVolume;
}

async function buildProtectedTestSignal(symbol, direction, priceData, broker) {
  const instrument = getInstrument(symbol);
  if (!instrument) {
    throw createHttpError(`Unknown instrument: ${symbol}`);
  }

  const entryPrice = direction === 'BUY' ? Number(priceData.ask) : Number(priceData.bid);
  if (!Number.isFinite(entryPrice) || entryPrice <= 0) {
    throw createHttpError(`Cannot determine entry price for ${symbol}`);
  }

  let atr = null;
  try {
    const candles = await broker.getCandles(symbol, instrument.timeframe || '1h', null, 120);
    const closedCandles = Array.isArray(candles) && candles.length > 1 ? candles.slice(0, -1) : [];
    if (closedCandles.length >= 20) {
      const atrSeries = indicatorService.atr(closedCandles, 14);
      const latestAtr = atrSeries[atrSeries.length - 1];
      if (Number.isFinite(latestAtr) && latestAtr > 0) {
        atr = latestAtr;
      }
    }
  } catch (err) {
    atr = null;
  }

  const minSlDistance = instrument.spread * instrument.pipSize * 3;
  const slDistance = atr
    ? Math.max(atr * (Number(instrument.riskParams?.slMultiplier) || 1), minSlDistance)
    : minSlDistance;
  const tpDistance = atr
    ? Math.max(atr * (Number(instrument.riskParams?.tpMultiplier) || 2), minSlDistance)
    : (minSlDistance * Math.max(Number(instrument.riskParams?.tpMultiplier) || 2, 1));

  const sl = direction === 'BUY'
    ? roundPrice(entryPrice - slDistance, instrument)
    : roundPrice(entryPrice + slDistance, instrument);
  const tp = direction === 'BUY'
    ? roundPrice(entryPrice + tpDistance, instrument)
    : roundPrice(entryPrice - tpDistance, instrument);

  return {
    symbol,
    signal: direction,
    strategy: 'TestOrder',
    confidence: 1,
    entryPrice,
    sl,
    tp,
    reason: atr ? 'Protected live test order' : 'Protected live test order (fallback distance)',
    indicatorsSnapshot: atr ? { atr } : {},
  };
}

async function getLiveAssignments(activeProfile = null) {
  await Strategy.initDefaults(strategyEngine.getStrategiesInfo());
  return listActiveAssignments({ activeProfile, scope: 'live' });
}

async function getLiveAccountInfo({ reconnectOnMismatch = false } = {}) {
  if (typeof mt5Service.reloadConnectionEnvFromFile === 'function') {
    mt5Service.reloadConnectionEnvFromFile();
  }

  if (mt5Service.isConnected()) {
    const accountInfo = await mt5Service.getAccountInfo();
    if (typeof mt5Service.getAccountConfigMatch !== 'function') {
      return { accountInfo, accountConfigMatch: null, reconnected: false };
    }

    const accountConfigMatch = mt5Service.getAccountConfigMatch(accountInfo);
    if (accountConfigMatch.matches || !reconnectOnMismatch) {
      return { accountInfo, accountConfigMatch, reconnected: false };
    }

    await mt5Service.disconnect();
  }

  await mt5Service.connect();
  const accountInfo = await mt5Service.getAccountInfo();
  const accountConfigMatch = typeof mt5Service.getAccountConfigMatch === 'function'
    ? mt5Service.getAccountConfigMatch(accountInfo)
    : null;
  return { accountInfo, accountConfigMatch, reconnected: true };
}

function buildDefaultValidation() {
  return { ok: false, warnings: [], errors: [] };
}

function withModeAlias(account = null) {
  if (!account) return null;
  return {
    ...account,
    mode: account.mode || account.tradeModeName || 'UNKNOWN',
  };
}

function buildLiveRuntimeStatus(runtimeIdentity = null) {
  const account = withModeAlias(runtimeIdentity?.account || null);
  return {
    scope: 'live',
    connected: Boolean(runtimeIdentity?.connected),
    running: Boolean(tradingScheduler && tradingScheduler.isRunning()),
    mt5Path: runtimeIdentity?.mt5Path || null,
    account,
    validation: runtimeIdentity?.validation || buildDefaultValidation(),
  };
}

function buildLiveConnectionStatus(accountInfo = null, accountConfigMatch = null) {
  if (typeof mt5Service.reloadConnectionEnvFromFile === 'function') {
    mt5Service.reloadConnectionEnvFromFile();
  }

  const config = typeof mt5Service.getPublicConnectionConfig === 'function'
    ? mt5Service.getPublicConnectionConfig()
    : null;
  const match = accountConfigMatch || (
    accountInfo && typeof mt5Service.getAccountConfigMatch === 'function'
      ? mt5Service.getAccountConfigMatch(accountInfo)
      : null
  );
  const runtimeIdentity = typeof mt5Service.buildRuntimeIdentityStatus === 'function'
    ? mt5Service.buildRuntimeIdentityStatus(accountInfo)
    : null;

  return {
    scope: 'live',
    config,
    runtimeIdentity,
    runtime: buildLiveRuntimeStatus(runtimeIdentity),
    accountConfigMatch: match,
    warning: match && !match.matches
      ? `Live MT5 account mismatch: expected ${match.expected.login || '--'}@${match.expected.server || '--'}, got ${match.actual.login || '--'}@${match.actual.server || '--'}`
      : null,
  };
}

function getSafeLiveConnectionStatus() {
  try {
    return buildLiveConnectionStatus();
  } catch (error) {
    return {
      scope: 'live',
      config: null,
      runtimeIdentity: null,
      runtime: buildLiveRuntimeStatus(null),
      accountConfigMatch: null,
      warning: error.message || 'Unable to build live connection diagnostics',
    };
  }
}

function buildLiveTradingStartFailure(error) {
  const liveConnection = getSafeLiveConnectionStatus();
  const diagnostics = error.details?.diagnostics || error.details || null;
  const config = diagnostics?.config || liveConnection.config || {};
  const expected = diagnostics?.expectedAccount || {
    login: config.login || null,
    server: config.server || null,
  };
  const nextSteps = [];

  if (!config.pathConfigured) {
    nextSteps.push(`Set ${config.env?.path || 'MT5_LIVE_PATH'} to the real-account MT5 terminal64.exe path on this machine/VPS.`);
  } else {
    nextSteps.push(`Open/check the MT5 terminal at ${config.path}; make sure it is not updating or waiting for login/UAC prompts.`);
  }

  if (diagnostics?.peer?.connected) {
    nextSteps.push(`Paper is already connected. Use separate terminal installs and set both MT5_LIVE_PATH and MT5_PAPER_PATH.`);
  }

  nextSteps.push(`Verify ${config.env?.login || 'MT5_LIVE_LOGIN'} / ${config.env?.server || 'MT5_LIVE_SERVER'} points to the REAL account you want to trade.`);
  nextSteps.push('Restart the backend after changing terminal paths, then click Start Live Trading again.');

  let message = error.message || 'Failed to start live trading';
  if (error.code === 'MT5_CONNECT_TIMEOUT' || error.code === 'MT5_COMMAND_TIMEOUT' || /timeout/i.test(message)) {
    message = `Live MT5 connection timed out for ${expected.login || '--'}@${expected.server || '--'}. `
      + 'The backend could not get a response from MT5 connect. See diagnostics for the likely cause.';
  }

  return {
    message,
    data: {
      errorCode: error.code || null,
      method: error.method || null,
      liveConnection,
      diagnostics,
      nextSteps,
    },
  };
}

function getTradingScheduler() {
  if (!tradingScheduler) {
    tradingScheduler = new CadenceScheduler({
      name: 'live-trading',
      buildAssignments: async (bucket) => {
        const assignments = await getLiveAssignments();
        return assignments
          .filter((assignment) => assignment.cadenceMs === bucket.cadenceMs)
          .map((assignment) => ({
            symbol: assignment.symbol,
            strategyType: assignment.strategyType,
            strategyInstance: assignment.strategyInstance,
            category: assignment.category,
            categoryFallback: assignment.categoryFallback,
            scanMode: 'signal',
            scanReason: 'cadence',
          }));
      },
      runAssignments: async (analysisTasks) => {
        await strategyEngine.analyzeAll(
          async (symbol, timeframe, count) => await mt5Service.getCandles(symbol, timeframe, null, count),
          async (signal) => {
            await tradeExecutor.executeTrade(signal);
          },
          null,
          { scope: 'live', mode: 'live', analysisTasks }
        );
        await positionMonitor.syncNow('forced_sync');
      },
      onError: (error, bucket) => {
        console.error(`[Trading Loop ${bucket.timeframe}] Error:`, error.message);
      },
    });
  }

  return tradingScheduler;
}

function startSymbolCustomLiveRuntime() {
  return symbolCustomLiveRuntimeService.start({
    getCandlesFn: symbolCustomPaperCandleProviderService.getSymbolCustomLiveCandles,
  });
}

function stopSymbolCustomLiveRuntime() {
  return symbolCustomLiveRuntimeService.stop();
}

function getSymbolCustomLiveRuntimeStatus() {
  return symbolCustomLiveRuntimeService.getStatus();
}

// @desc    Start automated trading
// @route   POST /api/trading/start
exports.startTrading = async (req, res) => {
  try {
    const { accountInfo, accountConfigMatch, reconnected } = await getLiveAccountInfo({ reconnectOnMismatch: true });
    let liveTradingPermission = null;
    const body = req.body || {};
    const shouldAllowLiveTrading = body.allowLiveTrading === true || body.allowLiveTrading === 'true';

    if (shouldAllowLiveTrading) {
      mt5Service.ensureLiveAccountReady(accountInfo);
      liveTradingPermission = await liveTradingPermissionService.setAllowLiveTrading(true, {
        persist: body.persistAllowLiveTrading !== false,
      });
    }

    mt5Service.ensureLiveTradingAllowed(accountInfo);

    process.env.TRADING_ENABLED = 'true';
    const assignments = await getLiveAssignments();
    const assignmentStats = buildAssignmentStats(assignments);
    positionMonitor.start();
    getTradingScheduler().start();
    const symbolCustomLiveRuntime = startSymbolCustomLiveRuntime();

    const signalScanBuckets = buildSignalScanBucketStatus(assignments, getTradingScheduler().getBucketStates());
    queueLiveTradingSystemNotification('start', {
      accountInfo,
      assignmentStats,
      symbolCustomLiveRuntime,
      reconnected,
    });

    res.json({
      success: true,
      message: 'Trading started',
      data: {
        account: {
          balance: accountInfo.balance,
          equity: accountInfo.equity,
          currency: accountInfo.currency,
          mode: mt5Service.getAccountModeName(accountInfo),
        },
        symbols: assignmentStats.activeSymbols || getAllSymbols().length,
        activeAssignments: assignmentStats.activeAssignments,
        activeSymbols: assignmentStats.activeSymbols,
        monitorRunning: true,
        signalScanBuckets,
        scanBuckets: signalScanBuckets,
        positionMonitor: positionMonitor.getStatus(),
        symbolCustomLiveRuntime,
        liveTradingAllowed: liveTradingPermissionService.isAllowLiveTradingEnabled(),
        allowLiveTradingPersisted: Boolean(liveTradingPermission?.persisted),
        liveConnection: buildLiveConnectionStatus(accountInfo, accountConfigMatch),
        reconnected,
      },
    });
  } catch (err) {
    console.error('[Trading] Start error:', err.message);
    const failure = buildLiveTradingStartFailure(err);
    // Paper start always reports to Telegram; a failed live start used to be
    // silent, which looked like "live never started". Report it explicitly.
    queueLiveTradingSystemNotification('start_failed', { errorMessage: failure.message });
    res.status(500).json({ success: false, message: failure.message, data: failure.data });
  }
};

// @desc    Stop automated trading
// @route   POST /api/trading/stop
exports.stopTrading = async (req, res) => {
  try {
    process.env.TRADING_ENABLED = 'false';

    if (tradingScheduler) {
      tradingScheduler.stop();
      tradingScheduler = null;
    }

    positionMonitor.stop();
    const symbolCustomLiveRuntime = stopSymbolCustomLiveRuntime();
    queueLiveTradingSystemNotification('stop');

    res.json({
      success: true,
      message: 'Trading stopped',
      data: {
        symbolCustomLiveRuntime,
      },
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

function queueLiveTradingSystemNotification(event, details = {}) {
  const started = event === 'start';
  const failed = event === 'start_failed';
  const account = details.accountInfo || {};
  const assignmentStats = details.assignmentStats || {};
  const lines = failed
    ? ['<b>System: START FAILED</b>', '', 'Live Trading did not start',
      `Reason: ${escapeNotification(String(details.errorMessage || 'unknown error').slice(0, 500))}`]
    : [
      `<b>System: ${started ? 'START' : 'STOP'}</b>`,
      '',
      `Live Trading ${started ? 'started' : 'stopped'}`,
    ];

  if (started) {
    lines.push(`Account: ${escapeNotification(account.login || '--')}`);
    lines.push(`Server: ${escapeNotification(account.server || '--')}`);
    if (account.balance !== undefined) {
      lines.push(`Balance: ${formatNotificationNumber(account.balance)} ${escapeNotification(account.currency || '')}`.trim());
    }
    lines.push(`Active assignments: ${Number(assignmentStats.activeAssignments || 0)}`);
    lines.push(`Active symbols: ${Number(assignmentStats.activeSymbols || 0)}`);
    if (details.symbolCustomLiveRuntime) {
      lines.push(`SymbolCustom live runtime: ${details.symbolCustomLiveRuntime.running ? 'running' : 'stopped'}`);
    }
    if (details.reconnected) {
      lines.push('MT5: reconnected to configured live account');
    }
    lines.push(`Risk accounting entry mode: ${escapeNotification(resolveEntryMode())}`);
  }

  lines.push(`Time: ${new Date().toISOString().replace('T', ' ').slice(0, 19)}`);

  try {
    notificationHubService.enqueueTelegram({
      type: 'system',
      scope: 'live',
      priority: 9,
      title: failed ? 'Live trading start failed' : (started ? 'Live trading started' : 'Live trading stopped'),
      message: lines.join('\n'),
      immediate: true,
    }).catch((error) => {
      console.warn(`[Trading] Live system notification failed: ${error.message}`);
    });
  } catch (error) {
    console.warn(`[Trading] Live system notification failed: ${error.message}`);
  }
}

function escapeNotification(value) {
  return notificationHubService._internals?.escapeHtml
    ? notificationHubService._internals.escapeHtml(value)
    : String(value ?? '');
}

function formatNotificationNumber(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return escapeNotification(value);
  return numeric.toFixed(2);
}

// @desc    Get trading status
// @route   GET /api/trading/status
exports.getStatus = async (req, res) => {
  try {
    const connected = mt5Service.isConnected();
    const tradingEnabled = process.env.TRADING_ENABLED === 'true';
    const monitorStatus = positionMonitor.getStatus();

    let riskStatus = null;
    let account = null;
    let liveConnection = buildLiveConnectionStatus();
    const assignments = await getLiveAssignments();
    const assignmentStats = buildAssignmentStats(assignments);
    if (connected) {
      const { accountInfo, accountConfigMatch } = await getLiveAccountInfo({ reconnectOnMismatch: false });
      liveConnection = buildLiveConnectionStatus(accountInfo, accountConfigMatch);
      riskStatus = await riskManager.getRiskStatus(accountInfo);
      const identityAccount = withModeAlias(liveConnection.runtimeIdentity?.account || null);
      account = {
        ...(identityAccount || {}),
        login: accountInfo.login,
        server: accountInfo.server,
        mode: mt5Service.getAccountModeName(accountInfo),
        tradeModeName: identityAccount?.tradeModeName || mt5Service.getAccountModeName(accountInfo),
        isReal: identityAccount?.isReal,
        isDemo: identityAccount?.isDemo,
        balance: identityAccount?.balance,
        equity: identityAccount?.equity,
        currency: identityAccount?.currency,
        tradeAllowed: accountInfo.tradeAllowed,
      };
    }

    let strategyDailyStopStatus = null;
    try {
      const config = await strategyDailyStopService.getActiveConfig();
      strategyDailyStopStatus = strategyDailyStopService.buildProjectedStatus('live', riskStatus?.riskAccountingProjection, config);
    } catch (_) {
      strategyDailyStopStatus = null;
    }

    const liveRuntime = buildLiveRuntimeStatus(liveConnection.runtimeIdentity);
    const symbolCustomLiveRuntime = getSymbolCustomLiveRuntimeStatus();

    res.json({
      success: true,
      data: {
        scope: 'live',
        connected: liveRuntime.connected,
        running: liveRuntime.running,
        mt5Path: liveRuntime.mt5Path,
        validation: liveRuntime.validation,
        mt5Connected: connected,
        account: account || liveRuntime.account,
        liveRuntime,
        liveConnection,
        runtimeIdentity: liveRuntime,
        liveRuntimeIdentity: liveRuntime,
        symbolCustomLiveRuntime,
        wsClients: websocketService.getClientCount(),
        tradingEnabled,
        liveTradingAllowed: liveTradingPermissionService.isAllowLiveTradingEnabled(),
        tradingLoopActive: Boolean(tradingScheduler && tradingScheduler.isRunning()),
        activeAssignments: assignmentStats.activeAssignments,
        activeSymbols: assignmentStats.activeSymbols,
        signalScanBuckets: buildSignalScanBucketStatus(assignments, tradingScheduler ? tradingScheduler.getBucketStates() : new Map()),
        scanBuckets: buildSignalScanBucketStatus(assignments, tradingScheduler ? tradingScheduler.getBucketStates() : new Map()),
        positionMonitor: monitorStatus,
        monitor: monitorStatus,
        risk: riskStatus,
        strategyDailyStop: strategyDailyStopStatus,
        todayStoppedStrategiesCount: strategyDailyStopStatus?.todayStoppedStrategiesCount || 0,
        blockedEntriesTodayByStrategyDailyStop: strategyDailyStopStatus?.blockedEntriesTodayByStrategyDailyStop || 0,
        recentSignals: strategyEngine.getRecentSignals(null, 10),
      },
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};

// @desc    Test/debug order placement - supports manual lot size and optional auto-close
// @route   POST /api/trading/test-order
exports.testOrder = async (req, res) => {
  try {
    const { symbol = 'EURUSD', type = 'BUY', volume, autoClose, scope } = req.body || {};
    const direction = String(type).toUpperCase();
    if (!['BUY', 'SELL'].includes(direction) || (scope != null && !['live', 'paper'].includes(scope))) {
      throw createHttpError('Order direction or scope is invalid');
    }
    const instrument = getInstrument(symbol);
    if (!instrument) throw createHttpError('Unknown instrument: ' + symbol);
    const manual = volume != null && String(volume).trim() !== '';
    const requestedVolume = manual ? normalizeManualVolume(volume, instrument) : undefined;
    const shouldAutoClose = autoClose === undefined ? !manual : autoClose === true || autoClose === 'true';
    let executionScope = scope;
    if (executionScope == null || executionScope === 'live') {
      if (!mt5Service.isConnected()) await mt5Service.connect();
      const account = await mt5Service.getAccountInfo();
      executionScope = executionScope || (mt5Service.isDemoLikeAccount(account) ? 'paper' : 'live');
      if (executionScope === 'live') mt5Service.ensureLiveTradingAllowed(account);
    }
    const paper = executionScope === 'paper' ? require('../services/paperTradingService') : null;
    const broker = paper ? mt5Service.getScopedService('paper') : mt5Service;
    if (paper) await paper.ensureConnected();
    const accountMode = broker.getAccountModeName(await broker.getAccountInfo());
    const signal = await buildProtectedTestSignal(symbol, direction, await broker.getPrice(symbol), broker);
    signal.strategy = manual ? 'ManualDebug' : 'TestOrder';
    const result = paper
      ? await paper.submitManualSignal(signal, { requestedVolume })
      : await tradeExecutor.executeTrade(signal, { requestedVolume });
    const position = result?.position || result?.trade;
    if (!result?.success || !position?._id) {
      const pending = result?.status === 'PENDING' || result?.reconciliationPending === true;
      return res.status(pending ? 202 : 400).json({ success: false,
        message: result?.message || result?.code || 'Debug entry was not confirmed', code: result?.code || null,
        data: { executionScope, accountMode, reconciliationPending: pending } });
    }
    const data = { symbol, type: direction, volume: position.lotSize, openPrice: position.entryPrice,
      accountMode, executionScope, stopLoss: position.currentSl, takeProfit: position.currentTp,
      autoClose: shouldAutoClose, position };
    if (!shouldAutoClose) return res.json({ success: true, message: 'Debug order opened', data });

    const closeResult = await (paper || tradeExecutor).closePosition(position._id);
    if (!closeResult?.success) {
      return res.status(202).json({ success: false,
        message: closeResult?.message || closeResult?.code || 'Debug entry is open and its close is pending',
        data: { ...data, closeResult } });
    }
    return res.json({ success: true, message: 'Debug order opened and closed', data: { ...data, closeResult } });
  } catch (error) {
    console.error('[Test Order] Error:', error.message);
    return res.status(error.statusCode || 500).json({ success: false, message: error.message });
  }
};

// @desc    List all canonical trading symbols with metadata
// @route   GET /api/trading/symbols
// Returns canonical symbol, category, strategy type, pip config, plus
// broker alias resolution status (OK / MISSING / CANONICAL / UNKNOWN).
// Safe to call when MT5 is disconnected — resolution just reports UNKNOWN.
exports.getSymbolsStatus = async (req, res) => {
  try {
    const report = symbolResolver.getStatusReport();
    const reportByCanonical = Object.fromEntries(
      report.map((entry) => [entry.canonical, entry])
    );

    const symbols = getAllSymbols().map((canonical) => {
      const instrument = instruments[canonical];
      const resolution = reportByCanonical[canonical] || symbolResolver.getResolution(canonical);
      return {
        canonical,
        category: instrument.category,
        strategyType: instrument.strategyType,
        pipSize: instrument.pipSize,
        pipValue: instrument.pipValue,
        contractSize: instrument.contractSize,
        minLot: instrument.minLot,
        lotStep: instrument.lotStep,
        spread: instrument.spread,
        timeframe: instrument.timeframe,
        higherTimeframe: instrument.higherTimeframe || null,
        entryTimeframe: instrument.entryTimeframe || null,
        broker: resolution.broker,
        resolutionStatus: resolution.status,
        resolutionError: resolution.error,
        candidates: resolution.candidates,
      };
    });

    const byCategory = {};
    for (const entry of symbols) {
      if (!byCategory[entry.category]) byCategory[entry.category] = [];
      byCategory[entry.category].push(entry.canonical);
    }

    res.json({
      success: true,
      data: {
        symbols,
        categories: INSTRUMENT_CATEGORIES,
        byCategory,
        mt5Connected: mt5Service.isConnected(),
      },
    });
  } catch (err) {
    console.error('[Trading] getSymbolsStatus error:', err.message);
    res.status(500).json({ success: false, message: err.message });
  }
};

// @desc    Re-run broker symbol alias discovery
// @route   POST /api/trading/symbols/rediscover
exports.rediscoverSymbols = async (req, res) => {
  try {
    if (!mt5Service.isConnected()) {
      return res.status(400).json({
        success: false,
        message: 'MT5 is not connected. Connect before running discovery.',
      });
    }

    symbolResolver.clear();
    const report = await symbolResolver.discoverAll(mt5Service);
    res.json({
      success: true,
      data: {
        total: report.total,
        resolved: report.resolved.length,
        missing: report.missing.map((m) => m.canonical),
        errors: report.errors.map((e) => ({ canonical: e.canonical, error: e.error })),
      },
    });
  } catch (err) {
    console.error('[Trading] rediscoverSymbols error:', err.message);
    res.status(500).json({ success: false, message: err.message });
  }
};

// @desc    Get MT5 account info
// @route   GET /api/trading/account
exports.getAccount = async (req, res) => {
  try {
    if (!mt5Service.isConnected()) {
      await mt5Service.connect();
    }
    const accountInfo = await mt5Service.getAccountInfo();
    const runtimeIdentity = typeof mt5Service.buildRuntimeIdentityStatus === 'function'
      ? mt5Service.buildRuntimeIdentityStatus(accountInfo)
      : null;
    const runtime = buildLiveRuntimeStatus(runtimeIdentity);
    const account = withModeAlias(runtime.account || {
      login: accountInfo.login,
      server: accountInfo.server,
      tradeModeName: mt5Service.getAccountModeName(accountInfo),
      balance: accountInfo.balance,
      equity: accountInfo.equity,
      currency: accountInfo.currency,
    });
    res.json({
      success: true,
      data: {
        ...accountInfo,
        ...runtime,
        account,
        runtimeIdentity: runtime,
      },
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
};
