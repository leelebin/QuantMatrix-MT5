const crypto = require('crypto');

const NotificationDelivery = require('../models/NotificationDelivery');
const SymbolCustom = require('../models/SymbolCustom');
const { getAffectedCurrencies } = require('../config/newsBlackout');
const { getTimeframeDurationMs } = require('../utils/timeframe');
const brokerTime = require('../utils/brokerTime');
const economicCalendarService = require('./economicCalendarService');
const mt5Service = require('./mt5Service');
const notificationHubService = require('./notificationHubService');
const runtimeSessionService = require('./runtimeSessionService');
const symbolCustomEngine = require('./symbolCustomEngine');

const DEFAULT_MAX_GAP_HOURS = 7 * 24;
const DEFAULT_ESTIMATED_BOUNDARY_OVERLAP_MINUTES = 2;
const DEFAULT_CONNECTION_WAIT_MS = 45 * 1000;
const MAX_CANDLES_PER_SERIES = 100000;
const HISTORY_WINDOW_SIZE = 251;

function cloneValue(value) {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value));
}

function parseBoolean(value, fallback = false) {
  if (value === undefined || value === null || value === '') return fallback;
  return String(value).trim().toLowerCase() === 'true';
}

function getReplayTimeframeDurationMs(timeframe) {
  const configuredDuration = getTimeframeDurationMs(timeframe);
  if (configuredDuration) return configuredDuration;

  const match = String(timeframe || '').trim().toLowerCase().match(/^(\d+)(m|h|d)$/);
  if (!match) return null;
  const amount = Number(match[1]);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const unitMs = match[2] === 'm'
    ? 60 * 1000
    : match[2] === 'h'
      ? 60 * 60 * 1000
      : 24 * 60 * 60 * 1000;
  return amount * unitMs;
}

function parsePositiveNumber(value, fallback) {
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric > 0 ? numeric : fallback;
}

function toTimeMs(value) {
  const parsed = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : null;
}

function uniqueStrings(values = []) {
  return [...new Set(values.filter(Boolean).map((value) => String(value)))];
}

function makeId(prefix = 'recovery') {
  const suffix = typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : crypto.randomBytes(12).toString('hex');
  return `${prefix}-${suffix}`;
}

function normalizeCandle(candle = {}, brokerOffsetMs = 0) {
  const rawTime = toTimeMs(candle.time);
  if (!Number.isFinite(rawTime)) return null;

  const normalized = {
    time: new Date(rawTime - brokerOffsetMs).toISOString(),
    open: Number(candle.open),
    high: Number(candle.high),
    low: Number(candle.low),
    close: Number(candle.close),
    volume: Number(candle.volume ?? candle.realVolume ?? candle.tickVolume ?? candle.tick_volume ?? 0),
    tickVolume: Number(candle.tickVolume ?? candle.tick_volume ?? candle.volume ?? 0),
    spread: Number(candle.spread ?? 0),
  };

  if (![normalized.open, normalized.high, normalized.low, normalized.close].every(Number.isFinite)) {
    return null;
  }
  return normalized;
}

function normalizeCandles(candles = [], brokerOffsetMs = 0) {
  const byTime = new Map();
  for (const candle of Array.isArray(candles) ? candles : []) {
    const normalized = normalizeCandle(candle, brokerOffsetMs);
    if (normalized) byTime.set(normalized.time, normalized);
  }
  return [...byTime.values()].sort((left, right) => toTimeMs(left.time) - toTimeMs(right.time));
}

function getCandleCloseMs(candle, timeframe) {
  const openMs = toTimeMs(candle?.time);
  const durationMs = getReplayTimeframeDurationMs(timeframe);
  if (!Number.isFinite(openMs) || !durationMs) return null;
  return openMs + durationMs;
}

function getClosedWindow(candles, timeframe, evaluationMs, limit = HISTORY_WINDOW_SIZE) {
  const closed = (candles || []).filter((candle) => {
    const closeMs = getCandleCloseMs(candle, timeframe);
    return Number.isFinite(closeMs) && closeMs <= evaluationMs;
  });
  return closed.slice(-limit);
}

function getRuntimeScopeFlag(runtime = {}, scope, source = 'strategy') {
  if (source === 'symbolCustom') {
    return scope === 'live'
      ? runtime.symbolCustomLiveEnabled === true && runtime.symbolCustomLiveExecutionEnabled === true
      : runtime.symbolCustomPaperEnabled === true;
  }
  return scope === 'live'
    ? runtime.liveTradingEnabled === true
    : runtime.paperTradingEnabled === true;
}

function resolveActiveScopes(item = {}, snapshot = {}, source = 'strategy') {
  const availableScopes = uniqueStrings(item.scopes || []);
  const runtime = snapshot.runtime || null;
  if (!runtime) return availableScopes;
  return availableScopes.filter((scope) => getRuntimeScopeFlag(runtime, scope, source));
}

function compactSymbolCustom(symbolCustom = {}) {
  return {
    ...cloneValue(symbolCustom),
    source: 'symbolCustom',
    scopes: uniqueStrings([
      symbolCustom.liveEnabled === true ? 'live' : null,
      symbolCustom.paperEnabled === true ? 'paper' : null,
    ]),
  };
}

function buildSignalFingerprint(signal = {}) {
  return [
    signal.source,
    signal.symbol,
    signal.strategy || signal.symbolCustomName,
    signal.direction,
    signal.setupCandleTime || '',
    signal.entryCandleTime || '',
    signal.signalTime || '',
  ].join(':');
}

function selectScopeConfig(assignment, activeScopes) {
  const preferredScope = activeScopes.includes('live') ? 'live' : activeScopes[0];
  return {
    preferredScope,
    config: assignment.scopeConfigs?.[preferredScope]
      || Object.values(assignment.scopeConfigs || {})[0]
      || {},
  };
}

function inferBrokerOffsetMsFromCandles(candles, timeframe, now = new Date()) {
  const configuredHours = Number(process.env.MT5_BROKER_TIME_OFFSET_HOURS);
  if (Number.isFinite(configuredHours) && Math.abs(configuredHours) <= 14) {
    return Math.round(configuredHours * 60 * 60 * 1000);
  }

  const durationMs = getReplayTimeframeDurationMs(timeframe);
  if (brokerTime.isBrokerTimezoneConfigured()) {
    // A configured broker IANA zone is authoritative (DST-aware); offset at
    // the latest broker-labelled candle. Without it, keep the guess below.
    const latestLabel = Array.isArray(candles) ? candles[candles.length - 1]?.time : null;
    const offsetMs = latestLabel != null
      ? brokerTime.getBrokerOffsetMsAtLabel(latestLabel, brokerTime.getConfiguredBrokerTimezone())
      : null;
    if (Number.isFinite(offsetMs)) return offsetMs;
  }
  const latest = Array.isArray(candles) ? candles[candles.length - 1] : null;
  const latestMs = toTimeMs(latest?.time);
  const nowMs = toTimeMs(now);
  if (!durationMs || !Number.isFinite(latestMs) || !Number.isFinite(nowMs)) return 0;

  let best = null;
  for (let offsetHours = -14; offsetHours <= 14; offsetHours += 1) {
    const offsetMs = offsetHours * 60 * 60 * 1000;
    const normalizedLatest = latestMs - offsetMs;
    const ageMs = nowMs - normalizedLatest;
    if (ageMs < -durationMs || ageMs > durationMs * 3) continue;
    const score = Math.abs(ageMs);
    if (!best || score < best.score) best = { offsetMs, score };
  }
  return best?.offsetMs || 0;
}

async function waitForMt5Connection(service, timeoutMs = DEFAULT_CONNECTION_WAIT_MS) {
  const deadline = Date.now() + timeoutMs;
  while (service?.connecting && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  if (service?.isConnected?.()) return service;
  await service.connect();
  return service;
}

async function selectCandleProvider(snapshot, mt5Module = mt5Service) {
  const scopes = new Set();
  for (const symbolCustom of snapshot.symbolCustoms || []) {
    resolveActiveScopes(symbolCustom, snapshot, 'symbolCustom').forEach((scope) => scopes.add(scope));
  }

  const preferredScopes = scopes.has('live') ? ['live', 'paper'] : ['paper', 'live'];
  const errors = [];
  for (const scope of preferredScopes) {
    const service = mt5Module.getScopedService(scope);
    try {
      await waitForMt5Connection(service);
      return { service, scope, errors };
    } catch (error) {
      errors.push({ scope, message: error.message });
    }
  }

  const error = new Error(`No MT5 candle provider available: ${errors.map((item) => `${item.scope}: ${item.message}`).join('; ')}`);
  error.details = errors;
  throw error;
}

function createSeriesFetcher({ service, brokerOffsetMs, gapFromMs, gapToMs }) {
  const cache = new Map();

  return async function fetchSeries(symbol, timeframe) {
    const key = `${symbol}:${timeframe}`;
    if (cache.has(key)) return cache.get(key);

    const promise = (async () => {
      const durationMs = getReplayTimeframeDurationMs(timeframe);
      if (!durationMs) throw new Error(`Unsupported timeframe for missed-signal replay: ${timeframe}`);

      const warmupMs = Math.max(3 * 24 * 60 * 60 * 1000, durationMs * 500);
      const requestFromMs = gapFromMs - warmupMs;
      const requestToMs = gapToMs + durationMs;
      const estimatedBars = Math.ceil((requestToMs - requestFromMs) / durationMs) + 50;
      const limit = Math.min(MAX_CANDLES_PER_SERIES, Math.max(HISTORY_WINDOW_SIZE + 10, estimatedBars));
      const shiftedFrom = new Date(requestFromMs + brokerOffsetMs);
      const shiftedTo = new Date(requestToMs + brokerOffsetMs);
      let raw = await service.getCandles(symbol, timeframe, shiftedFrom, limit, shiftedTo);
      let normalized = normalizeCandles(raw, brokerOffsetMs);

      if (normalized.length === 0 && brokerOffsetMs !== 0) {
        raw = await service.getCandles(symbol, timeframe, new Date(requestFromMs), limit, new Date(requestToMs));
        normalized = normalizeCandles(raw, brokerOffsetMs);
      }
      return normalized;
    })();

    cache.set(key, promise);
    return promise;
  };
}

async function replaySymbolCustom({
  symbolCustom,
  snapshot,
  fetchSeries,
  gapFromMs,
  gapToMs,
}) {
  const activeScopes = resolveActiveScopes(symbolCustom, snapshot, 'symbolCustom');
  if (activeScopes.length === 0) return { signals: [], blocked: 0, evaluations: 0 };

  const preferredScope = activeScopes.includes('live') ? 'live' : activeScopes[0];
  const timeframes = symbolCustom.timeframes || {};
  const setupTimeframe = timeframes.setupTimeframe || timeframes.entryTimeframe || '5m';
  const entryTimeframe = timeframes.entryTimeframe || setupTimeframe;
  const higherTimeframe = timeframes.higherTimeframe || setupTimeframe;
  const requestedTimeframes = uniqueStrings([setupTimeframe, entryTimeframe, higherTimeframe]);
  const seriesByTimeframe = {};
  for (const timeframe of requestedTimeframes) {
    seriesByTimeframe[timeframe] = await fetchSeries(symbolCustom.symbol, timeframe);
  }

  const evaluationCandles = seriesByTimeframe[entryTimeframe] || [];
  const seen = new Set();
  const signals = [];
  let blocked = 0;
  let evaluations = 0;

  for (const evaluationCandle of evaluationCandles) {
    const evaluationMs = getCandleCloseMs(evaluationCandle, entryTimeframe);
    if (!Number.isFinite(evaluationMs) || evaluationMs <= gapFromMs || evaluationMs > gapToMs) continue;

    const candles = {
      setup: getClosedWindow(seriesByTimeframe[setupTimeframe], setupTimeframe, evaluationMs, 500),
      entry: getClosedWindow(seriesByTimeframe[entryTimeframe], entryTimeframe, evaluationMs, 500),
      higher: getClosedWindow(seriesByTimeframe[higherTimeframe], higherTimeframe, evaluationMs, 500),
    };
    if (candles.setup.length < 20 || candles.entry.length < 20) continue;
    evaluations += 1;

    const newsConfig = symbolCustom.newsFilter || null;
    const blackout = newsConfig?.enabled
      ? economicCalendarService.isInBlackout(symbolCustom.symbol, new Date(evaluationMs), newsConfig)
      : { blocked: false };
    const currentBar = candles.entry[candles.entry.length - 1]
      || candles.setup[candles.setup.length - 1]
      || null;
    const result = await symbolCustomEngine.analyzeSymbolCustom(symbolCustom, null, {
      scope: preferredScope,
      liveAnalysisEnabled: true,
      timestamp: new Date(evaluationMs),
      candles,
      context: {
        currentBar,
        isNewsBlackout: blackout.blocked === true,
        newsReason: blackout.event?.title || null,
        newsFilter: {
          isNewsBlackout: blackout.blocked === true,
          newsReason: blackout.event?.title || null,
        },
      },
    });
    if (!result || result.signal === 'NONE') {
      if (blackout.blocked) blocked += 1;
      continue;
    }

    const signalRecord = {
      source: 'symbolCustom',
      scopes: activeScopes,
      preferredScope,
      symbol: symbolCustom.symbol,
      strategy: 'SymbolCustom',
      symbolCustomName: symbolCustom.symbolCustomName,
      logicName: result.logicName || symbolCustom.logicName || symbolCustom.symbolCustomName,
      timeframe: result.entryTimeframe || entryTimeframe,
      setupTimeframe: result.setupTimeframe || setupTimeframe,
      entryTimeframe: result.entryTimeframe || entryTimeframe,
      signalTime: new Date(evaluationMs).toISOString(),
      setupCandleTime: result.metadata?.setupCandleTime || candles.setup[candles.setup.length - 1]?.time || null,
      entryCandleTime: result.metadata?.entryCandleTime || candles.entry[candles.entry.length - 1]?.time || null,
      direction: result.signal,
      confidence: result.confidence ?? null,
      rawConfidence: result.rawConfidence ?? result.confidence ?? null,
      estimatedEntryPrice: Number(evaluationCandle.open),
      sl: result.sl ?? result.stopLoss ?? null,
      tp: result.tp ?? result.takeProfit ?? null,
      reason: result.reason || '',
      reasonCode: result.reasonCode || null,
      indicatorsSnapshot: cloneValue(result.indicatorsSnapshot || null),
      parameters: cloneValue(symbolCustom.parameters || {}),
    };

    const fingerprint = buildSignalFingerprint(signalRecord);
    if (seen.has(fingerprint)) continue;
    seen.add(fingerprint);
    signals.push(signalRecord);
  }

  return { signals, blocked, evaluations };
}

function buildTelegramMessage(scan = {}) {
  const tgFormat = require('./telegramFormat');
  const durationMinutes = Math.max(0, Math.round(Number(scan.gap?.durationMs || 0) / 60000));
  const signalCount = scan.signals?.length || 0;
  const lines = [
    signalCount > 0
      ? `\u{1F514} <b>停机期间漏掉 ${signalCount} 个入场信号</b>`
      : `\u{26A0}\u{FE0F} <b>漏信号检查: ${scan.status === 'COMPLETE' ? '完成但有错误' : '失败'}</b>`,
    `停机 ${tgFormat.formatMt5Time(scan.gap?.from) || '--'} → ${tgFormat.formatMt5Time(scan.gap?.to) || '--'} (${durationMinutes}分, MT5时间)`,
    `检查 ${scan.symbolCustomCount || 0} 个 SymbolCustom | 信号 ${signalCount} | 被过滤 ${scan.blockedCount || 0} | 错误 ${scan.errors?.length || 0}`,
  ];

  if (signalCount) {
    lines.push('', '<b>漏掉的信号 (K线时间, 未自动补单)</b>');
    for (const signal of scan.signals) {
      const name = signal.source === 'symbolCustom'
        ? signal.symbolCustomName
        : signal.strategy;
      const scopes = (signal.scopes || []).map((scope) => (scope === 'live' ? '实盘' : '模拟')).join('+');
      lines.push(
        `${String(signal.signalTime || '').replace('T', ' ').slice(0, 16)} | [${scopes}] `
        + `${signal.symbol} ${signal.direction} ${name} ${signal.timeframe || ''}`
      );
    }
  } else if (scan.status === 'COMPLETE' && !scan.errors?.length) {
    lines.push('', '停机期间没有漏掉入场信号');
  }

  if (scan.errors?.length) {
    lines.push('', '<b>错误</b>');
    for (const error of scan.errors.slice(0, 10)) {
      lines.push(`${error.target || error.scope || 'replay'}: ${error.message}`);
    }
  }
  return lines.join('\n');
}

async function findLegacyLastSeenAt() {
  const candidates = [];
  try {
    const lifecycle = await NotificationDelivery.listRecent({ type: 'heartbeat', limit: 20 });
    for (const delivery of lifecycle) {
      if (delivery.createdAt) candidates.push(toTimeMs(delivery.createdAt));
    }
  } catch (_) {}

  const valid = candidates.filter(Number.isFinite);
  return valid.length > 0 ? new Date(Math.max(...valid)).toISOString() : null;
}

class MissedSignalRecoveryService {
  constructor(dependencies = {}) {
    this.SymbolCustomModel = dependencies.SymbolCustomModel || SymbolCustom;
    this.runtimeSession = dependencies.runtimeSession || runtimeSessionService;
    this.notificationHub = dependencies.notificationHub || notificationHubService;
    this.mt5Module = dependencies.mt5Module || mt5Service;
    this.replaySnapshotFn = dependencies.replaySnapshotFn || null;
    this.running = false;
    this.lastScan = null;
  }

  async buildRuntimeSnapshot() {
    const symbolCustoms = await this.SymbolCustomModel.findAll({});

    return {
      capturedAt: new Date().toISOString(),
      runtime: {
        liveTradingEnabled: process.env.TRADING_ENABLED === 'true',
        paperTradingEnabled: process.env.PAPER_TRADING_ENABLED === 'true',
        symbolCustomPaperEnabled: process.env.SYMBOL_CUSTOM_PAPER_ENABLED === 'true',
        symbolCustomLiveEnabled: process.env.SYMBOL_CUSTOM_LIVE_ENABLED === 'true',
        symbolCustomLiveExecutionEnabled: process.env.SYMBOL_CUSTOM_LIVE_EXECUTION_ENABLED === 'true',
      },
      // Legacy classic-strategy assignments were removed; kept empty for
      // compatibility with session snapshots written by older versions.
      assignments: [],
      symbolCustoms: symbolCustoms
        .filter((item) => item.paperEnabled === true || item.liveEnabled === true)
        .map(compactSymbolCustom),
    };
  }

  async prepareRuntimeSession() {
    const [snapshot, legacyLastSeenAt] = await Promise.all([
      this.buildRuntimeSnapshot(),
      findLegacyLastSeenAt(),
    ]);
    const context = await this.runtimeSession.beginSession({ snapshot, legacyLastSeenAt });
    this.runtimeSession.start({ snapshotProvider: () => this.buildRuntimeSnapshot() });
    return context;
  }

  async runStartupRecovery(startupContext = null) {
    if (this.running) return this.lastScan;
    if (!parseBoolean(process.env.MISSED_SIGNAL_RECOVERY_ENABLED, true)) {
      return { status: 'DISABLED', signals: [] };
    }

    const context = startupContext || this.runtimeSession.getStartupContext();
    const gap = context?.gap || null;
    if (!gap) return { status: 'NO_GAP', signals: [] };

    const scanId = `startup:${context.currentSession?.sessionId || makeId('session')}`;
    if (this.lastScan?.scanId === scanId) return this.lastScan;

    this.running = true;
    const startedAt = new Date();
    const errors = [];
    let scan = null;

    try {
      const currentSnapshot = await this.buildRuntimeSnapshot();
      const previousSnapshot = context.previousSession?.snapshot || null;
      const snapshot = previousSnapshot || currentSnapshot;
      const configSource = previousSnapshot ? 'previous_session_snapshot' : 'current_config_fallback';
      const maxGapHours = parsePositiveNumber(
        process.env.MISSED_SIGNAL_MAX_GAP_HOURS,
        DEFAULT_MAX_GAP_HOURS
      );
      const originalFromMs = toTimeMs(gap.from);
      const gapToMs = toTimeMs(gap.to);
      const clippedFromMs = Math.max(originalFromMs, gapToMs - maxGapHours * 60 * 60 * 1000);
      const overlapMinutes = gap.confidence === 'estimated'
        ? parsePositiveNumber(
            process.env.MISSED_SIGNAL_ESTIMATED_OVERLAP_MINUTES,
            DEFAULT_ESTIMATED_BOUNDARY_OVERLAP_MINUTES
          )
        : 0;
      const gapFromMs = clippedFromMs - overlapMinutes * 60 * 1000;

      if (!Number.isFinite(gapFromMs) || !Number.isFinite(gapToMs) || gapFromMs >= gapToMs) {
        throw new Error('Invalid offline interval for missed-signal recovery');
      }

      if (!this.replaySnapshotFn) {
        try {
          await economicCalendarService.ensureCalendar();
        } catch (error) {
          errors.push({ target: 'economic-calendar', message: error.message });
        }
      }

      const replay = this.replaySnapshotFn
        ? await this.replaySnapshotFn({ snapshot, gapFromMs, gapToMs })
        : await this._replaySnapshot({ snapshot, gapFromMs, gapToMs, errors });

      scan = {
        recordType: 'MISSED_SIGNAL_SCAN',
        scanId,
        status: errors.length > 0 ? 'PARTIAL' : 'COMPLETE',
        startedAt: startedAt.toISOString(),
        finishedAt: new Date().toISOString(),
        previousSessionId: context.previousSession?.sessionId || null,
        currentSessionId: context.currentSession?.sessionId || null,
        gap: {
          ...cloneValue(gap),
          effectiveFrom: new Date(gapFromMs).toISOString(),
          clipped: clippedFromMs > originalFromMs,
          maxGapHours,
          overlapMinutes,
        },
        configSource,
        candleScope: replay.candleScope || null,
        brokerOffsetHours: (replay.brokerOffsetMs || 0) / (60 * 60 * 1000),
        assignmentCount: replay.assignmentCount || 0,
        symbolCustomCount: replay.symbolCustomCount || 0,
        evaluationCount: replay.evaluationCount || 0,
        blockedCount: replay.blockedCount || 0,
        signals: replay.signals || [],
        errors,
        limitations: [
          'Historical replay never submits orders.',
          'Dynamic account risk, hypothetical open positions, spread and slippage cannot be reconstructed exactly.',
          'Historical news-blackout replay is limited to events available in the economic-calendar cache.',
        ],
        historyPath: context.historyPath,
      };
    } catch (error) {
      errors.push({ target: 'startup-recovery', message: error.message });
      scan = {
        recordType: 'MISSED_SIGNAL_SCAN',
        scanId,
        status: 'FAILED',
        startedAt: startedAt.toISOString(),
        finishedAt: new Date().toISOString(),
        previousSessionId: context.previousSession?.sessionId || null,
        currentSessionId: context.currentSession?.sessionId || null,
        gap: cloneValue(gap),
        configSource: context.previousSession?.snapshot
          ? 'previous_session_snapshot'
          : 'current_config_fallback',
        assignmentCount: 0,
        symbolCustomCount: 0,
        evaluationCount: 0,
        blockedCount: 0,
        signals: [],
        errors,
        historyPath: context.historyPath,
      };
    }

    try {
      await this.runtimeSession.appendHistory(scan);
    } catch (error) {
      scan.errors.push({ target: 'history', message: error.message });
      scan.status = 'FAILED';
    }

    // Only bother the operator when something was actually missed or broke.
    const worthNotifying = scan.signals.length > 0 || scan.errors.length > 0 || scan.status !== 'COMPLETE';
    try {
      if (worthNotifying) await this.notificationHub.enqueueTelegram({
        type: 'missed_signal_recovery',
        scope: 'runtime',
        priority: scan.signals.length > 0 ? 9 : 5,
        title: 'Missed signal recovery',
        message: buildTelegramMessage(scan),
        dedupeKey: `missed-signal-recovery:${scanId}`,
        immediate: true,
      });
    } catch (error) {
      console.warn(`[MissedSignalRecovery] Telegram notification failed: ${error.message}`);
    }

    this.lastScan = scan;
    this.running = false;
    console.log(
      `[MissedSignalRecovery] ${scan.status} signals=${scan.signals.length} `
      + `blocked=${scan.blockedCount} errors=${scan.errors.length}`
    );
    return scan;
  }

  async _replaySnapshot({ snapshot, gapFromMs, gapToMs, errors }) {
    const symbolCustoms = (snapshot.symbolCustoms || []).filter(
      (item) => resolveActiveScopes(item, snapshot, 'symbolCustom').length > 0
    );
    if (symbolCustoms.length === 0) {
      return {
        signals: [],
        blockedCount: 0,
        evaluationCount: 0,
        assignmentCount: 0,
        symbolCustomCount: 0,
        candleScope: null,
        brokerOffsetMs: 0,
      };
    }

    const provider = await selectCandleProvider(snapshot, this.mt5Module);
    errors.push(...provider.errors);
    const reference = symbolCustoms[0];
    const referenceTimeframe = reference.timeframes?.entryTimeframe || reference.timeframes?.setupTimeframe || '1m';
    const latest = await provider.service.getCandles(reference.symbol, referenceTimeframe, null, 5);
    const brokerOffsetMs = inferBrokerOffsetMsFromCandles(latest, referenceTimeframe, new Date(gapToMs));
    const fetchSeries = createSeriesFetcher({
      service: provider.service,
      brokerOffsetMs,
      gapFromMs,
      gapToMs,
    });

    const signals = [];
    let blockedCount = 0;
    let evaluationCount = 0;
    for (const symbolCustom of symbolCustoms) {
      try {
        const result = await replaySymbolCustom({
          symbolCustom,
          snapshot,
          fetchSeries,
          gapFromMs,
          gapToMs,
        });
        signals.push(...result.signals);
        blockedCount += result.blocked;
        evaluationCount += result.evaluations;
      } catch (error) {
        errors.push({
          target: `SymbolCustom:${symbolCustom.symbolCustomName || symbolCustom.symbol}`,
          message: error.message,
        });
      }
    }

    signals.sort((left, right) => toTimeMs(left.signalTime) - toTimeMs(right.signalTime));
    return {
      signals,
      blockedCount,
      evaluationCount,
      assignmentCount: 0,
      symbolCustomCount: symbolCustoms.length,
      candleScope: provider.scope,
      brokerOffsetMs,
    };
  }

  getStatus() {
    return {
      enabled: parseBoolean(process.env.MISSED_SIGNAL_RECOVERY_ENABLED, true),
      running: this.running,
      lastScan: cloneValue(this.lastScan),
      affectedCurrenciesConfigured: getAffectedCurrencies('NAS100').length > 0,
    };
  }
}

const missedSignalRecoveryService = new MissedSignalRecoveryService();

module.exports = missedSignalRecoveryService;
module.exports.MissedSignalRecoveryService = MissedSignalRecoveryService;
module.exports._internals = {
  DEFAULT_MAX_GAP_HOURS,
  buildTelegramMessage,
  compactSymbolCustom,
  createSeriesFetcher,
  getCandleCloseMs,
  getClosedWindow,
  getReplayTimeframeDurationMs,
  inferBrokerOffsetMsFromCandles,
  normalizeCandles,
  replaySymbolCustom,
  resolveActiveScopes,
};
