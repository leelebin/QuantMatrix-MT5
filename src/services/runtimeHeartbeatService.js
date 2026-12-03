const fs = require('fs');
const os = require('os');
const path = require('path');

const mt5Module = require('./mt5Service');
const paperTradingService = require('./paperTradingService');
const dataSyncSchedulerService = require('./dataSyncSchedulerService');
const notificationHubService = require('./notificationHubService');
const DecisionAudit = require('../models/DecisionAudit');
const tgFormat = require('./telegramFormat');

const ALERT_TYPES = Object.freeze({
  MT5_LIVE_DISCONNECTED: 'MT5_LIVE_DISCONNECTED',
  MT5_PAPER_DISCONNECTED: 'MT5_PAPER_DISCONNECTED',
  PAPER_RUNTIME_STOPPED: 'PAPER_RUNTIME_STOPPED',
  SYMBOL_CUSTOM_RUNTIME_STOPPED: 'SYMBOL_CUSTOM_RUNTIME_STOPPED',
  DATA_SYNC_FAILED: 'DATA_SYNC_FAILED',
  MEMORY_HIGH: 'MEMORY_HIGH',
  NO_SIGNAL_SCAN_ACTIVITY: 'NO_SIGNAL_SCAN_ACTIVITY',
  SERVER_STARTED: 'SERVER_STARTED',
  SERVER_STOPPING: 'SERVER_STOPPING',
});

const DEFAULT_INTERVAL_MINUTES = 5;
// Periodic summaries are off by default: the daily report covers the day and
// the startup summary covers restarts. Set a positive number to turn them on.
const DEFAULT_SUMMARY_INTERVAL_MINUTES = 0;
const DEFAULT_MEMORY_ALERT_MB = 1500;
// A problem must still be there this many minutes after it is first seen
// before Telegram hears about it (MT5 reconnecting after a restart, etc.).
const DEFAULT_ALERT_CONFIRM_MINUTES = 5;
const DEFAULT_STARTUP_SUMMARY_DELAY_SECONDS = 120;
const ALERT_LABELS = Object.freeze({
  MT5_LIVE_DISCONNECTED: '实盘 MT5 未连接',
  MT5_PAPER_DISCONNECTED: '模拟 MT5 未连接',
  PAPER_RUNTIME_STOPPED: '模拟盘运行器没有在跑',
  SYMBOL_CUSTOM_RUNTIME_STOPPED: 'SymbolCustom 运行器没有在跑',
  DATA_SYNC_FAILED: '数据备份失败',
  MEMORY_HIGH: '内存占用过高',
  NO_SIGNAL_SCAN_ACTIVITY: '一段时间内没有扫描信号',
});
const DEFAULT_NO_SCAN_MINUTES = 0;

class RuntimeHeartbeatService {
  constructor() {
    this.timer = null;
    this.lastHeartbeatAt = null;
    this.lastSummaryAt = null;
    this.activeAlerts = new Map();
    this.lastSnapshot = null;
    this.symbolCustomRuntimeService = loadOptionalSymbolCustomRuntime();
    this.nowFn = () => new Date();
    this.memoryUsageFn = () => process.memoryUsage();
  }

  start() {
    if (!isHeartbeatEnabled()) {
      return this.getStatus();
    }

    if (this.timer) {
      return this.getStatus();
    }

    // One startup message, sent after MT5 has had time to connect, instead of
    // a "started" notice plus a burst of transient disconnect alerts.
    this.startupTimer = setTimeout(() => {
      this.startupTimer = null;
      this.notifyServerStarted().catch((error) => {
        console.warn(`[Heartbeat] Failed to send server started alert: ${error.message}`);
      });
    }, getStartupSummaryDelaySeconds() * 1000);
    if (typeof this.startupTimer.unref === 'function') {
      this.startupTimer.unref();
    }

    this.checkNow({ reason: 'startup' }).catch((error) => {
      console.warn(`[Heartbeat] Initial check failed: ${error.message}`);
    });

    this.timer = setInterval(() => {
      this.checkNow().catch((error) => {
        console.warn(`[Heartbeat] Check failed: ${error.message}`);
      });
    }, getIntervalMinutes() * 60 * 1000);

    if (typeof this.timer.unref === 'function') {
      this.timer.unref();
    }

    console.log(`[Heartbeat] Runtime heartbeat started (${getIntervalMinutes()}m interval)`);
    return this.getStatus();
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.startupTimer) {
      clearTimeout(this.startupTimer);
      this.startupTimer = null;
    }
    return this.getStatus();
  }

  async notifyServerStarted() {
    if (!isHeartbeatEnabled()) return { skipped: true };
    const snapshot = await this.collectSnapshot();
    const liveAccount = await readLiveAccount();
    return this._sendLifecycle({
      code: ALERT_TYPES.SERVER_STARTED,
      title: 'Server started',
      message: buildStartupMessage(snapshot, liveAccount, evaluateSnapshot(snapshot)),
    });
  }

  async notifyServerStopping(reason = 'shutdown') {
    if (!isHeartbeatEnabled()) return { skipped: true };
    const snapshot = await this.collectSnapshot();
    return this._sendLifecycle({
      code: ALERT_TYPES.SERVER_STOPPING,
      title: 'Server stopping',
      message: buildLifecycleMessage(`\u{1F6D1} 系统正在停止 (${reason})`, snapshot),
    });
  }

  async checkNow(options = {}) {
    const now = this._now();
    const snapshot = await this.collectSnapshot(now);
    const alerts = evaluateSnapshot(snapshot);
    const alertMap = new Map(alerts.map((alert) => [alert.code, alert]));
    const sentAlerts = [];
    const resolvedAlerts = [];

    this.lastHeartbeatAt = now.toISOString();
    this.lastSnapshot = snapshot;

    const confirmMs = getAlertConfirmMinutes() * 60 * 1000;
    for (const alert of alerts) {
      let active = this.activeAlerts.get(alert.code);
      if (active) {
        active.lastSeenAt = now.toISOString();
        active.snapshot = alert.snapshot;
        active.message = alert.message;
      } else {
        active = {
          ...alert,
          startedAt: now.toISOString(),
          lastSeenAt: now.toISOString(),
          sent: false,
        };
        this.activeAlerts.set(alert.code, active);
      }

      if (active.sent) continue;
      if (now.getTime() - new Date(active.startedAt).getTime() < confirmMs) continue;
      active.sent = true;
      await this._sendAlert(active, snapshot);
      sentAlerts.push(active);
    }

    for (const [code, active] of [...this.activeAlerts.entries()]) {
      if (alertMap.has(code)) continue;
      this.activeAlerts.delete(code);
      // A problem that cleared before it was reported stays silent.
      if (!active.sent) continue;
      await this._sendResolved(active, snapshot);
      resolvedAlerts.push(active);
    }

    const summarySent = await this._sendSummaryIfDue(snapshot, {
      force: options.forceSummary === true,
      reason: options.reason || 'scheduled',
      now,
    });

    return {
      snapshot,
      sentAlerts,
      resolvedAlerts,
      summarySent,
      activeAlerts: this._listActiveAlerts(),
    };
  }

  async sendTestHeartbeat() {
    const snapshot = await this.collectSnapshot();
    return notificationHubService.enqueueTelegram({
      type: 'heartbeat_test',
      scope: 'runtime',
      priority: 8,
      title: 'Test heartbeat',
      message: buildSummaryMessage(snapshot, { title: '心跳测试' }),
      immediate: true,
    });
  }

  async collectSnapshot(now = this._now()) {
    const liveMt5 = getScopedMt5Service('live');
    const paperMt5 = getScopedMt5Service('paper');
    const [paperRuntime, symbolCustomRuntime, decisionAuditActivity] = await Promise.all([
      getPaperRuntimeStatus(),
      getSymbolCustomRuntimeStatus(this.symbolCustomRuntimeService),
      getDecisionAuditActivity(now),
    ]);
    const dataSync = safeCall(() => dataSyncSchedulerService.getStatus(), null);
    const memory = this.memoryUsageFn();

    return {
      checkedAt: now.toISOString(),
      host: os.hostname(),
      pid: process.pid,
      uptimeSeconds: Math.round(process.uptime()),
      memory: {
        rssBytes: memory.rss || 0,
        rssMb: bytesToMb(memory.rss || 0),
        heapUsedMb: bytesToMb(memory.heapUsed || 0),
      },
      mt5: {
        live: buildMt5Snapshot(liveMt5, 'live'),
        paper: buildMt5Snapshot(paperMt5, 'paper'),
      },
      paperRuntime,
      symbolCustomRuntime,
      dataSync,
      decisionAudit: decisionAuditActivity,
    };
  }

  getStatus() {
    return {
      enabled: isHeartbeatEnabled(),
      running: Boolean(this.timer),
      intervalMinutes: getIntervalMinutes(),
      summaryIntervalMinutes: getSummaryIntervalMinutes(),
      memoryAlertMb: getMemoryAlertMb(),
      noScanMinutes: getNoScanMinutes(),
      lastHeartbeatAt: this.lastHeartbeatAt,
      lastSummaryAt: this.lastSummaryAt,
      activeAlerts: this._listActiveAlerts(),
      lastSnapshot: this.lastSnapshot,
    };
  }

  _sendLifecycle({ code, title, message }) {
    return notificationHubService.enqueueTelegram({
      type: 'heartbeat',
      scope: 'runtime',
      priority: 8,
      title,
      message,
      dedupeKey: `heartbeat:${code}:${process.pid}:${Date.now()}`,
      immediate: true,
    });
  }

  async _sendAlert(alert, snapshot) {
    return notificationHubService.enqueueTelegram({
      type: 'heartbeat_alert',
      scope: 'runtime',
      priority: alert.priority || 9,
      title: alert.title,
      message: buildAlertMessage(alert, snapshot),
      dedupeKey: `heartbeat:${alert.code}:active:${alert.startedAt}`,
      immediate: true,
    });
  }

  async _sendResolved(alert, snapshot) {
    return notificationHubService.enqueueTelegram({
      type: 'heartbeat_resolved',
      scope: 'runtime',
      priority: 7,
      title: `${alert.code} resolved`,
      message: buildResolvedMessage(alert, snapshot),
      immediate: true,
    });
  }

  async _sendSummaryIfDue(snapshot, options = {}) {
    const now = options.now || this._now();
    const summaryIntervalMs = getSummaryIntervalMinutes() * 60 * 1000;
    if (summaryIntervalMs <= 0 && options.force !== true) return false;
    if (!this.lastSummaryAt && options.force !== true) {
      this.lastSummaryAt = now.toISOString();
      return false;
    }

    const due = options.force === true
      || (now.getTime() - new Date(this.lastSummaryAt).getTime()) >= summaryIntervalMs;

    if (!due) return false;

    await notificationHubService.enqueueTelegram({
      type: 'heartbeat_summary',
      scope: 'runtime',
      priority: 3,
      title: 'Heartbeat summary',
      message: buildSummaryMessage(snapshot, {
        title: options.reason === 'startup' ? '启动状态汇总' : '定时运行状态',
      }),
      dedupeKey: options.force === true ? null : `heartbeat:summary:${toDateBucket(now, getSummaryIntervalMinutes())}`,
      immediate: true,
    });
    this.lastSummaryAt = now.toISOString();
    return true;
  }

  _listActiveAlerts() {
    return Array.from(this.activeAlerts.values()).map((alert) => ({
      code: alert.code,
      title: alert.title,
      severity: alert.severity,
      startedAt: alert.startedAt,
      lastSeenAt: alert.lastSeenAt,
      sent: Boolean(alert.sent),
      message: alert.message,
    }));
  }

  _now() {
    return this.nowFn();
  }

  _resetForTests() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.startupTimer) clearTimeout(this.startupTimer);
    this.startupTimer = null;
    this.lastHeartbeatAt = null;
    this.lastSummaryAt = null;
    this.activeAlerts.clear();
    this.lastSnapshot = null;
    this.symbolCustomRuntimeService = null;
    this.nowFn = () => new Date();
    this.memoryUsageFn = () => process.memoryUsage();
  }

  _setNowForTests(value) {
    this.nowFn = typeof value === 'function' ? value : () => new Date(value);
  }

  _setMemoryUsageForTests(value) {
    this.memoryUsageFn = typeof value === 'function' ? value : () => value;
  }

  _setSymbolCustomRuntimeForTests(service) {
    this.symbolCustomRuntimeService = service;
  }
}

function evaluateSnapshot(snapshot) {
  const alerts = [];
  // Live MT5 only matters while live auto-trading is switched on; it is not
  // connected at all until Start Trading is pressed.
  if (snapshot.mt5.live.configured && !snapshot.mt5.live.connected && parseBoolean(process.env.TRADING_ENABLED, false)) {
    alerts.push(createAlert(ALERT_TYPES.MT5_LIVE_DISCONNECTED, 'MT5 live disconnected', '实盘自动交易已开启, 但实盘 MT5 没有连接。', snapshot.mt5.live));
  }
  if (snapshot.mt5.paper.configured && !snapshot.mt5.paper.connected) {
    alerts.push(createAlert(ALERT_TYPES.MT5_PAPER_DISCONNECTED, 'MT5 paper disconnected', '模拟账户 MT5 没有连接。', snapshot.mt5.paper));
  }
  if (isPaperRuntimeExpected(snapshot.paperRuntime) && !snapshot.paperRuntime.running) {
    alerts.push(createAlert(ALERT_TYPES.PAPER_RUNTIME_STOPPED, 'Paper runtime stopped', '模拟盘持仓监控没有运行: 模拟单平仓不会被记录和通知。请在网页按 Start Paper Trading。', snapshot.paperRuntime));
  }
  if (isSymbolCustomRuntimeExpected(snapshot.symbolCustomRuntime) && !snapshot.symbolCustomRuntime.running) {
    alerts.push(createAlert(ALERT_TYPES.SYMBOL_CUSTOM_RUNTIME_STOPPED, 'SymbolCustom runtime stopped', 'SymbolCustom 模拟运行器没有运行, 不会扫描信号。', snapshot.symbolCustomRuntime));
  }
  if (snapshot.dataSync?.lastRun && snapshot.dataSync.lastRun.success === false) {
    alerts.push(createAlert(
      ALERT_TYPES.DATA_SYNC_FAILED,
      'Data sync failed',
      `最近一次数据备份失败${snapshot.dataSync.lastRun.errorCode ? `: ${snapshot.dataSync.lastRun.errorCode}` : ''}`,
      snapshot.dataSync.lastRun
    ));
  }
  if (snapshot.memory.rssMb >= getMemoryAlertMb()) {
    alerts.push(createAlert(
      ALERT_TYPES.MEMORY_HIGH,
      'Memory high',
      `进程内存 ${snapshot.memory.rssMb} MB (提醒线 ${getMemoryAlertMb()} MB)`,
      snapshot.memory
    ));
  }
  if (shouldAlertNoScanActivity() && snapshot.decisionAudit.recentCount === 0 && getNoScanMinutes() > 0) {
    alerts.push(createAlert(
      ALERT_TYPES.NO_SIGNAL_SCAN_ACTIVITY,
      'No signal scan activity',
      `最近 ${getNoScanMinutes()} 分钟没有任何信号扫描记录`,
      snapshot.decisionAudit
    ));
  }
  return alerts;
}

function createAlert(code, title, message, details) {
  return {
    code,
    title,
    message,
    details,
    severity: code === ALERT_TYPES.MEMORY_HIGH ? 'warning' : 'critical',
    priority: code === ALERT_TYPES.MEMORY_HIGH ? 8 : 9,
  };
}

function alertLabel(code) {
  return ALERT_LABELS[code] || code;
}

function buildAlertMessage(alert, snapshot) {
  return [
    `\u{26A0}\u{FE0F} <b>${escapeHtml(alertLabel(alert.code))}</b>`,
    escapeHtml(alert.message),
    `已持续 ${formatDuration(Math.round((new Date(snapshot.checkedAt).getTime() - new Date(alert.startedAt || snapshot.checkedAt).getTime()) / 1000))}`,
    `代码 ${escapeHtml(alert.code)} | 主机 ${escapeHtml(snapshot.host)}`,
    tgFormat.mt5TimeLine(snapshot.checkedAt),
  ].join('\n');
}

function buildResolvedMessage(alert, snapshot) {
  return [
    `\u{2705} <b>已恢复: ${escapeHtml(alertLabel(alert.code))}</b>`,
    `从 ${tgFormat.formatMt5Time(alert.startedAt)} 开始`,
    `代码 ${escapeHtml(alert.code)}`,
    tgFormat.mt5TimeLine(snapshot.checkedAt),
  ].join('\n');
}

function buildLifecycleMessage(title, snapshot) {
  return [
    `<b>${escapeHtml(title)}</b>`,
    `主机 ${escapeHtml(snapshot.host)} | 运行 ${formatDuration(snapshot.uptimeSeconds)} | 内存 ${snapshot.memory.rssMb} MB`,
    tgFormat.mt5TimeLine(snapshot.checkedAt),
  ].join('\n');
}

function buildStartupMessage(snapshot, liveAccount, problems = []) {
  const tradingEnabled = parseBoolean(process.env.TRADING_ENABLED, false);
  const allowLive = parseBoolean(process.env.ALLOW_LIVE_TRADING, false);
  const liveState = tradingEnabled && allowLive
    ? '允许开仓'
    : !allowLive ? '禁止 (ALLOW_LIVE_TRADING 未开)' : '未开启 (需在网页按 Start Trading)';
  const lines = [
    '\u{1F680} <b>系统已启动</b>',
    `实盘 MT5 ${formatBool(snapshot.mt5.live.connected)}${formatAccountLine(liveAccount)}`,
    `模拟 MT5 ${formatBool(snapshot.mt5.paper.connected)}`,
    `实盘开仓: ${liveState}`,
    `模拟盘 ${formatBool(snapshot.paperRuntime.running)} | SymbolCustom ${formatOptionalRuntime(snapshot.symbolCustomRuntime)}`,
  ];
  if (problems.length) {
    lines.push(`\u{26A0}\u{FE0F} 待处理: ${problems.map((alert) => escapeHtml(alertLabel(alert.code))).join('、')}`);
    lines.push(`(持续 ${getAlertConfirmMinutes()} 分钟还没好会再单独提醒)`);
  }
  lines.push(`主机 ${escapeHtml(snapshot.host)} | 内存 ${snapshot.memory.rssMb} MB`);
  lines.push(tgFormat.mt5TimeLine(snapshot.checkedAt));
  return lines.join('\n');
}

function formatAccountLine(account) {
  if (!account) return '';
  const parts = [];
  if (account.login) parts.push(`#${escapeHtml(account.login)}`);
  if (Number.isFinite(Number(account.equity))) {
    parts.push(`净值 ${Number(account.equity).toFixed(2)} ${escapeHtml(account.currency || '')}`.trim());
  }
  return parts.length ? ` | ${parts.join(' ')}` : '';
}

async function readLiveAccount() {
  const service = getScopedMt5Service('live');
  if (!service || typeof service.getAccountInfo !== 'function') return null;
  if (!safeCall(() => Boolean(service.isConnected?.()), false)) return null;
  try {
    const info = await Promise.race([
      service.getAccountInfo(),
      new Promise((resolve) => {
        const timer = setTimeout(() => resolve(null), 5000);
        if (typeof timer.unref === 'function') timer.unref();
      }),
    ]);
    if (!info) return null;
    const source = info.accountInfo && typeof info.accountInfo === 'object' ? { ...info, ...info.accountInfo } : info;
    return {
      login: source.login || null,
      equity: source.equity ?? source.balance ?? null,
      currency: source.currency || '',
    };
  } catch (_) {
    return null;
  }
}

function buildSummaryMessage(snapshot, options = {}) {
  const activeAlertCount = evaluateSnapshot(snapshot).length;
  const lines = [
    `<b>${escapeHtml(options.title || '运行状态')}</b>`,
    `MT5: 实盘 ${formatBool(snapshot.mt5.live.connected)} | 模拟 ${formatBool(snapshot.mt5.paper.connected)}`,
    `运行器: 模拟盘 ${formatBool(snapshot.paperRuntime.running)} | SymbolCustom ${formatOptionalRuntime(snapshot.symbolCustomRuntime)}`,
    `数据备份: ${formatDataSync(snapshot.dataSync)}`,
    `信号扫描: ${formatDecisionAudit(snapshot.decisionAudit)}`,
    `当前告警: ${activeAlertCount}`,
    `主机 ${escapeHtml(snapshot.host)} | 运行 ${formatDuration(snapshot.uptimeSeconds)} | 内存 ${snapshot.memory.rssMb} MB`,
    tgFormat.mt5TimeLine(snapshot.checkedAt),
  ];
  return lines.join('\n');
}

function buildMt5Snapshot(service, scope) {
  const connected = safeCall(() => Boolean(service?.isConnected?.()), Boolean(service?.connected));
  const publicConfig = safeCall(() => service?.getPublicConnectionConfig?.(), null);
  const runtimeIdentity = safeCall(() => service?.buildRuntimeIdentityStatus?.(), null);
  return {
    scope,
    connected,
    configured: isMt5Configured(publicConfig, service),
    config: publicConfig,
    runtimeIdentity,
  };
}

async function getPaperRuntimeStatus() {
  try {
    if (typeof paperTradingService.getStatus === 'function') {
      const status = await paperTradingService.getStatus();
      return {
        available: true,
        enabled: Boolean(status.enabled),
        running: Boolean(status.running),
        connected: Boolean(status.connected),
        lastScanAt: status.positionMonitor?.lastScanAt || null,
      };
    }
  } catch (error) {
    return {
      available: true,
      enabled: parseBoolean(process.env.PAPER_TRADING_ENABLED, false),
      running: false,
      connected: false,
      error: error.message,
    };
  }

  return {
    available: true,
    enabled: parseBoolean(process.env.PAPER_TRADING_ENABLED, false),
    running: Boolean(paperTradingService.running),
    connected: false,
  };
}

async function getSymbolCustomRuntimeStatus(service) {
  if (!service) {
    return { available: false, enabled: false, running: false };
  }

  try {
    if (typeof service.getStatus === 'function') {
      const status = await service.getStatus();
      return {
        available: true,
        enabled: Boolean(status.enabled),
        running: Boolean(status.running),
        lastScanAt: status.lastScanAt || status.lastHeartbeatAt || null,
      };
    }
  } catch (error) {
    return {
      available: true,
      enabled: true,
      running: false,
      error: error.message,
    };
  }

  return {
    available: true,
    enabled: Boolean(service.enabled),
    running: Boolean(service.running),
  };
}

async function getDecisionAuditActivity(now) {
  const minutes = getNoScanMinutes();
  if (minutes <= 0 || !shouldAlertNoScanActivity()) {
    return { enabled: false, recentCount: null, windowMinutes: minutes };
  }

  const cutoff = new Date(now.getTime() - minutes * 60 * 1000);
  try {
    const recentCount = await DecisionAudit.count({ createdAt: { $gte: cutoff } });
    return {
      enabled: true,
      recentCount,
      windowMinutes: minutes,
      cutoffAt: cutoff.toISOString(),
    };
  } catch (error) {
    return {
      enabled: true,
      recentCount: null,
      windowMinutes: minutes,
      cutoffAt: cutoff.toISOString(),
      error: error.message,
    };
  }
}

function getScopedMt5Service(scope) {
  if (typeof mt5Module.getScopedService === 'function') {
    return mt5Module.getScopedService(scope);
  }
  return mt5Module;
}

function isMt5Configured(publicConfig, service) {
  if (publicConfig) {
    return Boolean(publicConfig.login || publicConfig.server || publicConfig.pathConfigured);
  }
  return Boolean(service);
}

function isPaperRuntimeExpected(status) {
  return Boolean(status?.running || status?.enabled || parseBoolean(process.env.PAPER_TRADING_ENABLED, false));
}

function isSymbolCustomRuntimeExpected(status) {
  return Boolean(status?.available && (status.running || status.enabled));
}

function shouldAlertNoScanActivity() {
  return parseBoolean(process.env.TRADING_ENABLED, false)
    || parseBoolean(process.env.PAPER_TRADING_ENABLED, false)
    || parseBoolean(process.env.TELEGRAM_ALERT_NO_SCAN_ALWAYS, false);
}

function loadOptionalSymbolCustomRuntime() {
  const servicePath = path.join(__dirname, 'symbolCustomPaperRuntimeService.js');
  if (!fs.existsSync(servicePath)) return null;
  return require(servicePath);
}

// On by default once Telegram is configured, so MT5 disconnects and stopped
// runtimes are reported without a separate switch. Set
// TELEGRAM_HEARTBEAT_ENABLED=false to turn it off.
function isHeartbeatEnabled() {
  const telegramConfigured = Boolean(String(process.env.TELEGRAM_TOKEN || process.env.TELEGRAM_BOT_TOKEN || '').trim()
    && String(process.env.TELEGRAM_CHAT_ID || '').trim());
  return parseBoolean(process.env.TELEGRAM_HEARTBEAT_ENABLED, telegramConfigured);
}

function getIntervalMinutes() {
  return getPositiveNumber(process.env.TELEGRAM_HEARTBEAT_INTERVAL_MINUTES, DEFAULT_INTERVAL_MINUTES);
}

function getSummaryIntervalMinutes() {
  return getNonNegativeNumber(process.env.TELEGRAM_HEARTBEAT_SUMMARY_INTERVAL_MINUTES, DEFAULT_SUMMARY_INTERVAL_MINUTES);
}

function getAlertConfirmMinutes() {
  return getNonNegativeNumber(process.env.TELEGRAM_ALERT_CONFIRM_MINUTES, DEFAULT_ALERT_CONFIRM_MINUTES);
}

function getStartupSummaryDelaySeconds() {
  return getNonNegativeNumber(process.env.TELEGRAM_STARTUP_SUMMARY_DELAY_SECONDS, DEFAULT_STARTUP_SUMMARY_DELAY_SECONDS);
}

function getMemoryAlertMb() {
  return getPositiveNumber(process.env.TELEGRAM_ALERT_MEMORY_MB, DEFAULT_MEMORY_ALERT_MB);
}

function getNoScanMinutes() {
  return getNonNegativeNumber(process.env.TELEGRAM_ALERT_NO_SCAN_MINUTES, DEFAULT_NO_SCAN_MINUTES);
}

function getPositiveNumber(value, fallback) {
  const numeric = Number(value);
  if (Number.isFinite(numeric) && numeric > 0) return numeric;
  return fallback;
}

function getNonNegativeNumber(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  const numeric = Number(value);
  if (Number.isFinite(numeric) && numeric >= 0) return numeric;
  return fallback;
}

function parseBoolean(value, fallback = false) {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value === 'boolean') return value;
  const normalized = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
  return fallback;
}

function safeCall(fn, fallback) {
  try {
    const value = fn();
    return value === undefined ? fallback : value;
  } catch (_) {
    return fallback;
  }
}

function bytesToMb(bytes) {
  return Math.round((Number(bytes || 0) / (1024 * 1024)) * 10) / 10;
}

function formatDuration(seconds) {
  const total = Math.max(0, Number(seconds || 0));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const parts = [];
  if (days) parts.push(`${days}天`);
  if (hours) parts.push(`${hours}小时`);
  if (minutes || parts.length === 0) parts.push(`${minutes}分`);
  return parts.join('');
}

function formatBool(value) {
  return value ? '\u{2705}' : '\u{274C}';
}

function formatOptionalRuntime(status) {
  if (!status?.available) return '-';
  return formatBool(status.running);
}

function formatDataSync(status) {
  if (!status) return 'n/a';
  if (status.running) return 'running';
  if (!status.lastRun) return 'no run yet';
  return status.lastRun.success
    ? `last OK ${status.lastRun.finishedAt || ''}`.trim()
    : `last FAILED ${status.lastRun.errorCode || ''}`.trim();
}

function formatDecisionAudit(activity) {
  if (!activity?.enabled) return 'disabled';
  if (activity.recentCount === null) return activity.error ? `error ${activity.error}` : 'unknown';
  return `${activity.recentCount} records / ${activity.windowMinutes}m`;
}

function toDateBucket(date, minutes) {
  const bucketMs = minutes * 60 * 1000;
  return Math.floor(date.getTime() / bucketMs);
}

function escapeHtml(value) {
  return notificationHubService._internals.escapeHtml(value);
}

const runtimeHeartbeatService = new RuntimeHeartbeatService();

module.exports = runtimeHeartbeatService;
module.exports.ALERT_TYPES = ALERT_TYPES;
module.exports._internals = {
  buildAlertMessage,
  buildResolvedMessage,
  buildStartupMessage,
  buildSummaryMessage,
  evaluateSnapshot,
  parseBoolean,
  shouldAlertNoScanActivity,
};
