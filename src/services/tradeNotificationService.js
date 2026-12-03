const os = require('os');

const notificationHubService = require('./notificationHubService');
const tgFormat = require('./telegramFormat');

const DEFAULT_MERGE_WINDOW_MS = 10000;
const MAX_REASON_LENGTH = 120;
const MAX_OPEN_MESSAGE_LENGTH = 1200;

class TradeNotificationService {
  constructor() {
    this.pendingOpenEvents = new Map();
  }

  async notifyTradeOpened(event = {}, options = {}) {
    const normalized = normalizeOpenEvent(event);
    if (!normalized) {
      return { queued: false, reason: 'invalid_open_event' };
    }
    if (normalized.scope === 'paper' && !isPaperOpenEnabled()) {
      return { queued: false, reason: 'paper_open_disabled' };
    }

    if (shouldSendOpenImmediately(options)) {
      const message = buildOpenMessage({ [normalized.scope]: normalized });
      if (!message) return { queued: false, sent: false, reason: 'empty_open_message' };

      const result = await this.sendTelegram(message, {
        type: 'trade_open',
        scope: normalized.scope,
        priority: normalized.scope === 'live' ? 9 : 7,
        title: 'Trade open',
        dedupeKey: buildDedupeKey(normalized),
        immediate: true,
      });
      return {
        queued: result.queued > 0,
        sent: result.configured === true && result.queued > 0,
        immediate: true,
        message,
        delivery: result,
      };
    }

    const key = findMergeKey(this.pendingOpenEvents, normalized) || buildDedupeKey(normalized);
    let pending = this.pendingOpenEvents.get(key);

    if (!pending) {
      pending = {
        key,
        fingerprint: buildFingerprint(normalized),
        firstTimestamp: normalized.timestamp,
        events: {},
        timer: null,
      };
      pending.timer = setTimeout(() => {
        this.flushOpenEvent(key).catch((error) => {
          console.warn(`[TradeNotify] Failed to send open notification: ${error.message}`);
        });
      }, getMergeWindowMs());

      if (typeof pending.timer.unref === 'function') {
        pending.timer.unref();
      }

      this.pendingOpenEvents.set(key, pending);
    }

    pending.events[normalized.scope] = normalized;
    return { queued: true, key };
  }

  async notifyTradeClosed(event = {}) {
    const message = buildCloseMessage(event);
    if (!message) {
      return { queued: false, reason: 'invalid_close_event' };
    }

    const normalized = normalizeCloseEvent(event);
    const result = await this.sendTelegram(message, {
      type: 'trade_close',
      scope: normalized.scope,
      priority: normalized.scope === 'live' ? 9 : 7,
      title: `${normalized.symbol} ${normalized.side} closed`,
      dedupeKey: buildCloseDedupeKey(normalized),
      immediate: true,
    });

    if (normalized.scope === 'live') {
      require('./dailyLossAlertService').onLiveTradeClosed(event).catch(() => {});
    }

    return {
      queued: result.queued > 0,
      message,
      delivery: result,
    };
  }

  async notifyStopMoved(event = {}) {
    const normalized = normalizeStopMoveEvent(event);
    if (!normalized) {
      return { queued: false, reason: 'invalid_stop_move_event' };
    }
    if (normalized.scope === 'paper' && !isPaperStopMoveEnabled()) {
      return { queued: false, reason: 'paper_stop_move_disabled' };
    }

    const message = buildStopMoveMessage(normalized);
    if (!message) {
      return { queued: false, reason: 'empty_stop_move_message' };
    }

    const result = await this.sendTelegram(message, {
      type: 'stop_move',
      scope: normalized.scope,
      priority: normalized.scope === 'live' ? 8 : 6,
      title: `${normalized.symbol} stop moved`,
      dedupeKey: buildStopMoveDedupeKey(normalized),
      immediate: true,
    });

    return {
      queued: result.queued > 0,
      message,
      delivery: result,
    };
  }

  async notifyDataSyncResult(result = {}) {
    // Successful backups are routine; only failures/warnings go to Telegram
    // unless TELEGRAM_DATA_SYNC_SUCCESS_ENABLED=true.
    const success = Boolean(result.success) && !result.uploadSkipped;
    if (success && !tgFormat.parseBooleanEnv('TELEGRAM_DATA_SYNC_SUCCESS_ENABLED', false)) {
      return { sent: false, skipped: 'success_notifications_disabled', message: buildDataSyncMessage(result) };
    }
    const message = buildDataSyncMessage(result);
    const delivery = await this.sendTelegram(message, {
      type: 'data_sync',
      scope: 'system',
      priority: result.success ? 3 : 6,
      title: 'Data sync',
      immediate: true,
    });
    return { sent: delivery.configured === true && delivery.queued > 0, message, delivery };
  }

  async flushOpenEvent(key) {
    const pending = this.pendingOpenEvents.get(key);
    if (!pending) return null;

    this.pendingOpenEvents.delete(key);
    if (pending.timer) {
      clearTimeout(pending.timer);
    }

    const message = buildOpenMessage(pending.events);
    if (!message) return null;

    await this.sendTelegram(message, {
      type: 'trade_open',
      scope: pending.events.live ? 'live' : 'paper',
      priority: pending.events.live ? 9 : 7,
      title: 'Trade open',
      dedupeKey: key,
      immediate: true,
    });
    return message;
  }

  async flushAll() {
    const keys = Array.from(this.pendingOpenEvents.keys());
    const messages = [];
    for (const key of keys) {
      const message = await this.flushOpenEvent(key);
      if (message) messages.push(message);
    }
    return messages;
  }

  async sendTelegram(message, options = {}) {
    try {
      return await notificationHubService.enqueueTelegram({
        type: options.type || 'trade',
        scope: options.scope || 'system',
        priority: options.priority ?? 5,
        title: options.title || '',
        message,
        dedupeKey: options.dedupeKey || null,
        immediate: options.immediate === true,
      });
    } catch (error) {
      console.warn(`[TradeNotify] Telegram enqueue failed: ${error.message}`);
      return { configured: false, queued: 0, skipped: 0, deliveries: [], error: error.message };
    }
  }

  getMergeWindowMs() {
    return getMergeWindowMs();
  }

  _resetForTests() {
    for (const pending of this.pendingOpenEvents.values()) {
      if (pending.timer) clearTimeout(pending.timer);
    }
    this.pendingOpenEvents.clear();
  }
}

function getMergeWindowMs() {
  const raw = process.env.TELEGRAM_TRADE_OPEN_MERGE_WINDOW_MS;
  if (raw !== undefined && raw !== '') {
    const configured = Number(raw);
    if (Number.isFinite(configured) && configured >= 0) {
      return configured;
    }
  }
  return DEFAULT_MERGE_WINDOW_MS;
}

function shouldSendOpenImmediately(options = {}) {
  if (options.immediate === true) return true;
  if (options.immediate === false) return false;

  if (parseBoolean(process.env.TELEGRAM_TRADE_OPEN_IMMEDIATE, false)) {
    return true;
  }

  const raw = process.env.TELEGRAM_TRADE_OPEN_MERGE_WINDOW_MS;
  if (raw !== undefined && raw !== '') {
    const configured = Number(raw);
    if (Number.isFinite(configured) && configured === 0) {
      return true;
    }
  }

  return getMergeWindowMs() === 0;
}

function normalizeOpenEvent(event) {
  const scope = normalizeScope(event.scope);
  if (scope !== 'paper' && scope !== 'live') return null;

  const symbol = String(event.symbol || '').trim().toUpperCase();
  const side = String(event.side || event.type || event.signal || '').trim().toUpperCase();
  if (!symbol || (side !== 'BUY' && side !== 'SELL')) return null;

  const timestamp = toValidDate(event.timestamp || event.openedAt || event.createdAt) || new Date();

  return {
    scope,
    source: cleanText(event.source || ''),
    symbol,
    side,
    strategy: resolveDisplayStrategy(event),
    timeframe: cleanText(event.timeframe || event.setupTimeframe || event.entryTimeframe || ''),
    entryPrice: firstDefined(event.entryPrice, event.entry, event.openPrice),
    stopLoss: firstDefined(event.stopLoss, event.currentSl, event.sl, event.initialSl, event.finalSl),
    takeProfit: firstDefined(event.takeProfit, event.currentTp, event.tp, event.initialTp, event.finalTp),
    volume: firstDefined(event.volume, event.lotSize, event.originalLotSize),
    riskPercent: firstDefined(event.riskPercent, event.plannedRiskPercent),
    confidence: firstDefined(event.confidence, event.rawConfidence),
    quality: firstDefined(event.quality, event.executionQuality, event.executionScore),
    reason: cleanReason(event.reason || event.signalReason || event.entryReason || event.setupReason || event.triggerReason),
    orderId: firstDefined(event.orderId, event.mt5OrderId),
    positionId: firstDefined(event.positionId, event.mt5PositionId, event._id),
    symbolCustomName: cleanText(event.symbolCustomName || ''),
    logicName: cleanText(event.logicName || ''),
    candidatePreset: compactValue(event.candidatePreset),
    parameterSnapshot: event.parameterSnapshot || null,
    setupType: cleanText(event.setupType || ''),
    timestamp,
  };
}

function normalizeCloseEvent(event = {}) {
  const scope = normalizeScope(event.scope || (event.source === 'symbolCustom' ? 'paper' : 'live'));
  const symbol = String(event.symbol || '').trim().toUpperCase();
  const side = String(event.side || event.type || event.signal || '').trim().toUpperCase();
  const openedAt = toValidDate(event.openedAt);
  const closedAt = toValidDate(event.closedAt) || new Date();
  const rawExitReason = cleanText(event.exitReason || event.reason || event.brokerExitReason || 'CLOSED');

  return {
    scope: scope === 'paper' ? 'paper' : 'live',
    source: cleanText(event.source || ''),
    symbol,
    side,
    strategy: resolveDisplayStrategy(event),
    timeframe: cleanText(event.timeframe || event.setupTimeframe || event.entryTimeframe || ''),
    entryPrice: firstDefined(event.entryPrice, event.entry, event.openPrice),
    exitPrice: firstDefined(event.exitPrice, event.closePrice),
    profitLoss: firstDefined(event.profitLoss, event.pnl),
    profitPips: event.profitPips,
    realizedRMultiple: event.realizedRMultiple,
    exitReason: normalizeCloseReason(rawExitReason, event),
    holdingTime: formatDuration(event.holdingTimeMs, openedAt, closedAt) || event.holdingTime,
    symbolCustomName: cleanText(event.symbolCustomName || ''),
    logicName: cleanText(event.logicName || ''),
    candidatePreset: compactValue(event.candidatePreset),
    parameterSnapshot: event.parameterSnapshot || null,
    setupType: cleanText(event.setupType || ''),
    positionId: firstDefined(event.positionId, event.mt5PositionId, event._id),
    openedAt,
    closedAt,
  };
}

function normalizeStopMoveEvent(event = {}) {
  const scope = normalizeScope(event.scope || (event.source === 'symbolCustom' ? 'paper' : 'live'));
  const symbol = String(event.symbol || '').trim().toUpperCase();
  if (!symbol) return null;

  const oldSl = firstDefined(event.oldSl, event.previousSl, event.fromSl, event.currentSl);
  const newSl = firstDefined(event.newSl, event.toSl, event.stopLoss);
  if (oldSl === undefined || oldSl === null || oldSl === '' || newSl === undefined || newSl === null || newSl === '') {
    return null;
  }

  return {
    scope: scope === 'paper' ? 'paper' : 'live',
    source: cleanText(event.source || ''),
    symbol,
    strategy: resolveDisplayStrategy(event),
    phase: normalizeStopMovePhase(event.phase || event.reasonCode || event.action || event.kind),
    oldSl,
    newSl,
    positionId: firstDefined(event.positionId, event.mt5PositionId, event._id),
    managerActionId: firstDefined(event.managerActionId, event.actionId, event.eventId),
  };
}

function buildDedupeKey(event) {
  const bucket = Math.floor(event.timestamp.getTime() / getMergeWindowMs());
  return `${buildFingerprint(event)}|${bucket}`;
}

function buildCloseDedupeKey(event) {
  const positionId = event.positionId || 'unknown-position';
  const closedAt = event.closedAt instanceof Date ? event.closedAt.getTime() : Date.now();
  return [
    'trade_close',
    event.scope,
    event.symbol,
    event.side,
    positionId,
    closedAt,
  ].join('|');
}

function buildStopMoveDedupeKey(event) {
  return [
    'stop_move',
    event.scope,
    event.symbol,
    event.positionId || 'unknown-position',
    event.phase || 'sl',
    normalizeDedupeNumber(event.oldSl),
    normalizeDedupeNumber(event.newSl),
    event.managerActionId || 'no-action',
  ].join('|');
}

function buildFingerprint(event) {
  return [
    event.symbol,
    event.strategy.toLowerCase(),
    event.side,
    event.timeframe.toLowerCase(),
  ].join('|');
}

function findMergeKey(pendingOpenEvents, event) {
  const fingerprint = buildFingerprint(event);
  const windowMs = getMergeWindowMs();

  for (const [key, pending] of pendingOpenEvents.entries()) {
    if (pending.fingerprint !== fingerprint || !pending.firstTimestamp) continue;
    if (Math.abs(event.timestamp.getTime() - pending.firstTimestamp.getTime()) <= windowMs) {
      return key;
    }
  }

  return null;
}

// Paper opens and paper stop moves are off by default (paper sends closes only).
function isPaperOpenEnabled() {
  return tgFormat.parseBooleanEnv('TELEGRAM_PAPER_OPEN_ENABLED', false);
}

function isPaperStopMoveEnabled() {
  return tgFormat.parseBooleanEnv('TELEGRAM_PAPER_STOP_MOVE_ENABLED', false);
}

function buildOpenMessage(events = {}) {
  const paper = events.paper || null;
  const live = events.live || null;
  const source = live || paper;
  if (!source) return null;

  const label = live ? '实盘开仓' : '模拟开仓';
  const icon = source.side === 'BUY' ? '\u{1F7E2}' : '\u{1F534}';
  const lines = [
    `${icon} <b>${label}</b> | ${escapeHtml(source.symbol)} ${escapeHtml(source.side)}`,
    `策略 ${escapeHtml(source.strategy)}`,
    joinCompact([
      source.entryPrice !== undefined ? `入场 ${formatPriceValue(source.entryPrice)}` : null,
      source.volume !== undefined ? `手数 ${escapeHtml(formatNumber(source.volume))}` : null,
    ], ' | '),
    joinCompact([
      source.stopLoss !== undefined ? `止损 ${formatPriceValue(source.stopLoss)}` : null,
      source.takeProfit !== undefined ? `止盈 ${formatPriceValue(source.takeProfit)}` : null,
    ], ' | '),
    formatRiskPercent(source.riskPercent),
    live && paper ? '(模拟盘同步开仓)' : null,
    tgFormat.mt5TimeLine(source.timestamp),
  ];

  return truncateMessage(lines.filter(Boolean).join('\n'), MAX_OPEN_MESSAGE_LENGTH);
}

function buildCloseMessage(event = {}) {
  const trade = normalizeCloseEvent(event);
  if (!trade.symbol || (trade.side !== 'BUY' && trade.side !== 'SELL')) return null;

  const pnl = Number(trade.profitLoss);
  const hasPnl = trade.profitLoss !== undefined && Number.isFinite(pnl);
  const icon = !hasPnl ? '\u{26AA}' : pnl > 0 ? '\u{2705}' : pnl < 0 ? '\u{274C}' : '\u{26AA}';
  const label = `${tgFormat.scopeLabel(trade.scope)}平仓`;
  const resultText = hasPnl ? `${pnl >= 0 ? '盈利' : '亏损'} ${tgFormat.formatMoney(pnl)}` : '盈亏未知';

  const lines = [
    `${icon} <b>${label}</b> | ${escapeHtml(trade.symbol)} ${escapeHtml(trade.side)} | <b>${resultText}</b>`,
    `策略 ${escapeHtml(trade.strategy)}`,
    joinCompact([
      buildPriceRangeLine(trade),
      formatPips(trade.profitPips),
      formatRMultiple(trade.realizedRMultiple),
    ], ' | '),
    trade.exitReason ? `原因 ${escapeHtml(tgFormat.exitReasonLabel(trade.exitReason))}` : null,
    buildTimeRangeLine(trade),
  ];

  return lines.filter(Boolean).join('\n');
}

function buildStopMoveMessage(event = {}) {
  const label = event.phase === 'breakeven' ? '移到保本' : event.phase === 'trailing' ? '移动止损' : '调整止损';
  return [
    `\u{1F512} <b>${tgFormat.scopeLabel(event.scope)}${label}</b> | ${escapeHtml(event.symbol)}`,
    `策略 ${escapeHtml(event.strategy)}`,
    `止损 ${escapeHtml(formatNumber(event.oldSl))} → ${escapeHtml(formatNumber(event.newSl))}`,
    tgFormat.mt5TimeLine(new Date()),
  ].filter(Boolean).join('\n');
}

function getOpenScopeLabel({ live, paper }) {
  if (live && paper) {
    return paper.source === 'symbolCustom' ? 'LIVE/SYMBOLCUSTOM PAPER' : 'LIVE/PAPER';
  }
  if (live) return 'LIVE';
  if (paper?.source === 'symbolCustom') return 'SYMBOLCUSTOM PAPER';
  return 'PAPER';
}

function getScopeLabel(event) {
  if (event.scope === 'live') return 'LIVE';
  if (event.scope === 'paper' && event.source === 'symbolCustom') return 'SYMBOLCUSTOM PAPER';
  return 'PAPER';
}

function buildSymbolCustomLine(event) {
  if (!event || event.source !== 'symbolCustom') return null;
  return joinCompact([
    event.symbolCustomName ? `SymbolCustom ${escapeHtml(event.symbolCustomName)}` : 'SymbolCustom',
    event.logicName ? `Logic ${escapeHtml(event.logicName)}` : null,
    event.candidatePreset ? `Preset ${escapeHtml(event.candidatePreset)}` : null,
  ], ' | ');
}

function resolveDisplayStrategy(event = {}) {
  return cleanText(event.strategy || event.symbolCustomName || event.logicName || 'Unknown');
}

function buildTimeRangeLine(trade = {}) {
  const opened = tgFormat.formatMt5Time(trade.openedAt);
  const closed = tgFormat.formatMt5Time(trade.closedAt);
  const duration = cleanText(trade.holdingTime || '');
  if (opened && closed) {
    const closePart = opened.slice(0, 5) === closed.slice(0, 5) ? closed.slice(6) : closed;
    return `MT5时间 ${opened} → ${closePart}${duration ? ` (${escapeHtml(duration)})` : ''}`;
  }
  if (closed) {
    return `MT5时间 ${closed}${duration ? ` (${escapeHtml(duration)})` : ''}`;
  }
  return duration ? `持仓 ${escapeHtml(duration)}` : null;
}

function buildPriceRangeLine(trade = {}) {
  const entry = formatPriceValue(trade.entryPrice);
  const exit = formatPriceValue(trade.exitPrice);
  if (!entry && !exit) return null;
  return `价格 ${entry || '--'} → ${exit || '--'}`;
}

function normalizeCloseReason(rawReason, event = {}) {
  const reason = cleanText(rawReason || 'CLOSED') || 'CLOSED';
  if (hasBreakevenEvidence(event) && isStopLikeExitReason(reason, event)) {
    return 'BE_TRIGGERED';
  }
  return reason;
}

function hasBreakevenEvidence(event = {}) {
  if (event.breakevenActivated === true) return true;
  if (String(event.protectiveStopState?.phase || '').toLowerCase() === 'breakeven') return true;

  const events = Array.isArray(event.managementEvents) ? event.managementEvents : [];
  return events.some((managementEvent) => {
    const haystack = [
      managementEvent?.type,
      managementEvent?.action,
      managementEvent?.reasonCode,
      managementEvent?.phase,
      managementEvent?.triggerType,
      managementEvent?.eventType,
    ].map((value) => String(value || '').toUpperCase());
    return haystack.some((value) => (
      value === 'BREAKEVEN'
      || value === 'BREAKEVEN_SET'
      || value === 'TRAILING_TO_BE'
      || value.includes('BREAKEVEN')
    ));
  });
}

function isStopLikeExitReason(reason, event = {}) {
  const values = [
    reason,
    event.exitReason,
    event.reason,
    event.brokerExitReason,
    event.brokerCloseComment,
  ].map((value) => String(value || '').toUpperCase());

  return values.some((value) => (
    value.includes('SL')
    || value.includes('STOP')
    || value.includes('BREAKEVEN')
    || value.includes('PROTECTIVE')
    || value.includes('[SL ')
  ));
}

function normalizeStopMovePhase(value) {
  const normalized = String(value || '').trim().toLowerCase();
  if (normalized.includes('breakeven') || normalized === 'be' || normalized === 'breakeven_set') {
    return 'breakeven';
  }
  if (normalized.includes('trail')) return 'trailing';
  return 'sl';
}

function normalizeDedupeNumber(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return cleanText(value);
  return trimTrailingZeros(numeric.toFixed(8));
}

function buildDataSyncMessage(result = {}) {
  const success = Boolean(result.success) && !result.uploadSkipped;
  if (success) {
    return [
      `[DATA SYNC ${'\u2705'}]`,
      `Files ${Number(result.fileCount || 0)} | Size ${formatBytes(result.totalBytes)}`,
      `Remote: ${escapeHtml(formatRemotePath(result.remotePath))}`,
      `Host: ${escapeHtml(os.hostname())}`,
    ].join('\n');
  }

  if (result.uploadSkipped && result.skipReason === 'DATA_SYNC_DISABLED') {
    return [
      `[DATA SYNC ${'\u26A0\uFE0F'}]`,
      'Local snapshot created',
      'Cloud upload: disabled',
      `Files ${Number(result.fileCount || 0)} | Size ${formatBytes(result.totalBytes)}`,
      `Host: ${escapeHtml(os.hostname())}`,
    ].join('\n');
  }

  const errorCode = normalizeDataSyncFailureCode(
    result.error?.code || (result.uploadSkipped ? 'DATA_SYNC_DISABLED' : 'UPLOAD_FAILED')
  );

  return [
    `[DATA SYNC ${'\u274C'}]`,
    `Error: ${escapeHtml(errorCode)}`,
    `Host: ${escapeHtml(os.hostname())}`,
  ].join('\n');
}

function normalizeDataSyncFailureCode(code) {
  if (code === 'RCLONE_NOT_FOUND' || code === 'SNAPSHOT_FAILED' || code === 'DATA_SYNC_DISABLED') {
    return code;
  }
  if (code === 'RUN_IN_PROGRESS') {
    return code;
  }
  return 'UPLOAD_FAILED';
}

function formatRemotePath(remotePath) {
  const trimmed = String(remotePath || '').replace(/\/+$/, '');
  const colonIndex = trimmed.indexOf(':');
  return colonIndex === -1 ? trimmed : trimmed.slice(colonIndex + 1);
}

function formatBytes(bytes) {
  const value = Number(bytes || 0);
  if (value >= 1024 * 1024 * 1024) return `${(value / (1024 * 1024 * 1024)).toFixed(1)} GB`;
  if (value >= 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MB`;
  if (value >= 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${value} B`;
}

function firstDefined(...values) {
  return values.find((value) => value !== undefined && value !== null && value !== '');
}

function toValidDate(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function cleanText(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

function cleanReason(value) {
  const text = cleanText(value);
  if (!text) return '';
  return text.length > MAX_REASON_LENGTH ? `${text.slice(0, MAX_REASON_LENGTH - 3)}...` : text;
}

function compactValue(value) {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return cleanText(value);
  }
  if (typeof value === 'object') {
    return cleanText(value.name || value.id || value.key || JSON.stringify(value).slice(0, 80));
  }
  return cleanText(value);
}

function joinCompact(parts, separator) {
  return parts.filter(Boolean).join(separator);
}

function formatField(label, value) {
  if (value === undefined || value === null || value === '') return null;
  return `${label} ${escapeHtml(formatNumber(value))}`;
}

function formatPercent(label, value) {
  if (value === undefined || value === null || value === '') return null;
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) {
    return `${label} ${escapeHtml(String(value))}`;
  }

  const percent = Math.abs(numeric) <= 1 ? numeric * 100 : numeric;
  return `${label} ${trimTrailingZeros(percent.toFixed(2))}%`;
}

function formatRiskPercent(value) {
  if (value === undefined || value === null || value === '') return null;
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) {
    return `风险 ${escapeHtml(String(value))}`;
  }

  const percent = Math.abs(numeric) <= 0.05 ? numeric * 100 : numeric;
  return `风险 ${trimTrailingZeros(percent.toFixed(2))}%`;
}

function formatQuality(event) {
  if (event.quality !== undefined && event.quality !== null && event.quality !== '') {
    return `Q ${escapeHtml(formatQualityValue(event.quality))}`;
  }

  if (event.confidence !== undefined && event.confidence !== null && event.confidence !== '') {
    return formatPercent('Conf', event.confidence);
  }

  return null;
}

function formatQualityValue(value) {
  if (typeof value === 'string') return cleanText(value);
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return String(value);
  if (numeric >= 0 && numeric <= 1) return `${trimTrailingZeros((numeric * 100).toFixed(0))}%`;
  return trimTrailingZeros(numeric.toFixed(2));
}

function formatProfitLoss(value) {
  if (value === undefined || value === null || value === '') return null;
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return `P/L ${escapeHtml(String(value))}`;
  return `P/L ${numeric >= 0 ? '+' : ''}${trimTrailingZeros(numeric.toFixed(2))}`;
}

function formatPips(value) {
  if (value === undefined || value === null || value === '') return null;
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return `点数 ${escapeHtml(String(value))}`;
  return `点数 ${numeric >= 0 ? '+' : ''}${trimTrailingZeros(numeric.toFixed(1))}`;
}

function formatRMultiple(value) {
  if (value === undefined || value === null || value === '') return null;
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return `R ${escapeHtml(String(value))}`;
  return `R ${numeric >= 0 ? '+' : ''}${trimTrailingZeros(numeric.toFixed(2))}`;
}

function formatNumber(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return String(value);
  const decimals = Math.abs(numeric) >= 100 ? 2 : 5;
  return trimTrailingZeros(numeric.toFixed(decimals));
}

function formatPriceValue(value) {
  if (value === undefined || value === null || value === '') return '';
  return escapeHtml(formatNumber(value));
}

function formatMessageTime(value) {
  const date = toValidDate(value);
  if (!date) return '';
  return date.toISOString().replace('T', ' ').slice(0, 16);
}

function formatDuration(holdingTimeMs, openedAt, closedAt) {
  const explicit = Number(holdingTimeMs);
  const ms = holdingTimeMs !== undefined && holdingTimeMs !== null && Number.isFinite(explicit)
    ? explicit
    : openedAt && closedAt
      ? closedAt.getTime() - openedAt.getTime()
      : null;
  return tgFormat.formatDurationZh(ms);
}

function trimTrailingZeros(value) {
  return String(value).replace(/(\.\d*?[1-9])0+$/, '$1').replace(/\.0+$/, '');
}

function escapeHtml(value) {
  return notificationHubService._internals.escapeHtml(value);
}

function truncateMessage(message, maxLength) {
  if (message.length <= maxLength) return message;
  return `${message.slice(0, maxLength - 3)}...`;
}

function normalizeScope(value) {
  const normalized = String(value || '').trim().toLowerCase();
  if (normalized === 'paper' || normalized === 'live') return normalized;
  return normalized;
}

function parseBoolean(value, fallback = false) {
  if (value === undefined || value === null || value === '') return fallback;
  const normalized = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
  return fallback;
}

const tradeNotificationService = new TradeNotificationService();

module.exports = tradeNotificationService;
module.exports._internals = {
  buildCloseMessage,
  buildDataSyncMessage,
  buildDedupeKey,
  buildFingerprint,
  buildOpenMessage,
  buildStopMoveDedupeKey,
  buildStopMoveMessage,
  findMergeKey,
  formatBytes,
  formatMessageTime,
  formatRemotePath,
  formatRiskPercent,
  getMergeWindowMs,
  isPaperOpenEnabled,
  isPaperStopMoveEnabled,
  normalizeCloseEvent,
  normalizeDataSyncFailureCode,
  normalizeOpenEvent,
  normalizeStopMoveEvent,
};
