const os = require('os');

const mt5Module = require('./mt5Service');
const paperTradingService = require('./paperTradingService');
const symbolCustomPaperRuntimeService = require('./symbolCustomPaperRuntimeService');
const notificationHubService = require('./notificationHubService');
const runtimeHeartbeatService = require('./runtimeHeartbeatService');
const dailyReportService = require('./dailyReportService');
const symbolCustomSafetyAuditService = require('./symbolCustomSafetyAuditService');
const SymbolCustom = require('../models/SymbolCustom');
const TelegramControlAudit = require('../models/TelegramControlAudit');
const {
  CANDIDATE_PRESET,
  USDJPY_JPY_MACRO_REVERSAL_V1,
} = require('../symbolCustom/logics/UsdjpyJpyMacroReversalV1');
const {
  extractCommand,
  extractUpdateContext,
} = require('./telegramControlAuthService');

const COMMANDS = Object.freeze([
  '/start',
  '/help',
  '/menu',
  '/status',
  '/heartbeat',
  '/notifications',
  '/deliveries',
  '/paper_status',
  '/symbolcustom_status',
  '/usdjpy_status',
  '/safety_audit',
  '/report_preview',
]);

const CALLBACK_COMMANDS = Object.freeze({
  'qm:status': '/status',
  'qm:paper': '/paper_status',
  'qm:usdjpy': '/usdjpy_status',
  'qm:notify': '/notifications',
  'qm:heartbeat': '/heartbeat',
  'qm:deliveries': '/deliveries',
  'qm:safety': '/safety_audit',
  'qm:report_preview': '/report_preview',
});

class TelegramCommandRouterService {
  async handleUpdate(update = {}, client) {
    const context = extractUpdateContext(update);
    const command = resolveCommand(context);
    const action = command || context.callbackData || 'unknown';

    try {
      const response = await this.buildCommandResponse(command, context);
      if (client && context.chatId) {
        if (response.keyboard) {
          await client.sendInlineKeyboard(context.chatId, response.text, response.keyboard);
        } else {
          await client.sendMessage(context.chatId, response.text);
        }
      }

      await this.audit(update, {
        ...context,
        command,
        action,
        status: TelegramControlAudit.STATUS.ALLOWED,
        message: `Handled ${action}`,
      });

      return {
        status: 'ALLOWED',
        command,
        callbackData: context.callbackData,
        action,
        response,
      };
    } catch (error) {
      await this.audit(update, {
        ...context,
        command,
        action,
        status: TelegramControlAudit.STATUS.ERROR,
        reasonCode: 'COMMAND_ERROR',
        message: sanitizeError(error),
      });

      if (client && context.chatId) {
        try {
          await client.sendMessage(context.chatId, '<b>Command error</b>\nUnable to build a read-only response.');
        } catch (_) {}
      }

      return {
        status: 'ERROR',
        command,
        callbackData: context.callbackData,
        action,
        error: sanitizeError(error),
      };
    }
  }

  async buildCommandResponse(command, context = {}) {
    const normalized = normalizeCommand(command || extractCommand(context.rawText || ''));
    switch (normalized) {
      case '/start':
        return buildStartResponse();
      case '/help':
        return buildHelpResponse();
      case '/menu':
        return buildMenuResponse();
      case '/status':
        return await buildStatusResponse();
      case '/heartbeat':
        return buildHeartbeatResponse();
      case '/notifications':
        return await buildNotificationsResponse();
      case '/deliveries':
        return await buildDeliveriesResponse();
      case '/paper_status':
        return await buildPaperStatusResponse();
      case '/symbolcustom_status':
        return buildSymbolCustomStatusResponse();
      case '/usdjpy_status':
        return await buildUsdjpyStatusResponse();
      case '/safety_audit':
        return await buildSafetyAuditResponse();
      case '/report_preview':
        return await buildReportPreviewResponse();
      default:
        return {
          text: `<b>Unknown command</b>\n${escapeHtml(normalized || '(empty)')}\n\nSend /help or use /menu.`,
        };
    }
  }

  async testCommand(command = '/status') {
    return await this.buildCommandResponse(command, {
      command,
      chatId: 'test',
      userId: 'test',
      username: 'local-test',
    });
  }

  async audit(update = {}, details = {}) {
    const context = extractUpdateContext(update);
    return await TelegramControlAudit.create({
      updateId: details.updateId ?? context.updateId,
      chatId: details.chatId ?? context.chatId,
      userId: details.userId ?? context.userId,
      username: details.username ?? context.username,
      command: details.command ?? context.command,
      callbackData: details.callbackData ?? context.callbackData,
      action: details.action || '',
      status: details.status,
      reasonCode: details.reasonCode || '',
      message: details.message || '',
    });
  }
}

function resolveCommand(context = {}) {
  if (context.callbackData && CALLBACK_COMMANDS[context.callbackData]) {
    return CALLBACK_COMMANDS[context.callbackData];
  }
  return normalizeCommand(context.command || extractCommand(context.rawText || ''));
}

function normalizeCommand(command) {
  const normalized = String(command || '').trim().split(/\s+/)[0].split('@')[0];
  return normalized.startsWith('/') ? normalized : '';
}

function buildStartResponse() {
  return {
    text: [
      '<b>QuantMatrix Telegram Control</b>',
      'Read-only control panel is available.',
      'No trade execution commands are supported.',
      '',
      'Use /menu to open the button panel.',
    ].join('\n'),
    keyboard: getControlKeyboard(),
  };
}

function buildHelpResponse() {
  return {
    text: [
      '<b>QuantMatrix Control Help</b>',
      'Mode: read_only',
      '',
      ...COMMANDS.map((command) => `${command}`),
      '',
      'This bot cannot open, close, modify, start, or stop trading.',
    ].join('\n'),
  };
}

function buildMenuResponse() {
  return {
    text: '<b>QuantMatrix Control Panel</b>',
    keyboard: getControlKeyboard(),
  };
}

function getControlKeyboard() {
  return [
    [
      { text: 'System Status', callback_data: 'qm:status' },
      { text: 'Paper Status', callback_data: 'qm:paper' },
    ],
    [
      { text: 'USDJPY Custom', callback_data: 'qm:usdjpy' },
      { text: 'Notifications', callback_data: 'qm:notify' },
    ],
    [
      { text: 'Heartbeat', callback_data: 'qm:heartbeat' },
      { text: 'Deliveries', callback_data: 'qm:deliveries' },
    ],
    [
      { text: 'Safety Audit', callback_data: 'qm:safety' },
      { text: 'Report Preview', callback_data: 'qm:report_preview' },
    ],
  ];
}

async function buildStatusResponse() {
  const live = buildMt5Status('live');
  const paper = buildMt5Status('paper');
  const paperRuntime = await safeAsync(() => paperTradingService.getStatus(), null);
  const symbolRuntime = safeCall(() => symbolCustomPaperRuntimeService.getStatus(), null);
  const notify = await safeAsync(() => notificationHubService.getStatus(), {});
  const heartbeat = safeCall(() => runtimeHeartbeatService.getStatus(), {});

  return {
    text: [
      '<b>System Status</b>',
      `Host: ${escapeHtml(os.hostname())}`,
      `Uptime: ${formatDuration(process.uptime())}`,
      `NODE_ENV: ${escapeHtml(process.env.NODE_ENV || 'development')}`,
      `MT5 live: configured ${formatBool(live.configured)} | connected ${formatBool(live.connected)}`,
      `MT5 paper: configured ${formatBool(paper.configured)} | connected ${formatBool(paper.connected)}`,
      `TRADING_ENABLED: ${escapeHtml(process.env.TRADING_ENABLED || 'false')}`,
      `PAPER_TRADING_ENABLED: ${escapeHtml(process.env.PAPER_TRADING_ENABLED || 'false')}`,
      `SYMBOL_CUSTOM_PAPER_ENABLED: ${escapeHtml(process.env.SYMBOL_CUSTOM_PAPER_ENABLED || 'false')}`,
      `Paper runtime: ${formatBool(paperRuntime?.running)}`,
      `SymbolCustom runtime: ${formatBool(symbolRuntime?.running)}`,
      `Notifications: pending ${safeNumber(notify.queueLength)} | failed ${safeNumber(notify.recentFailed)}`,
      `Heartbeat: enabled ${formatBool(heartbeat.enabled)} | running ${formatBool(heartbeat.running)}`,
    ].join('\n'),
  };
}

function buildHeartbeatResponse() {
  const status = safeCall(() => runtimeHeartbeatService.getStatus(), {});
  const alerts = Array.isArray(status.activeAlerts) ? status.activeAlerts : [];
  return {
    text: [
      '<b>Heartbeat</b>',
      `Enabled: ${formatBool(status.enabled)}`,
      `Running: ${formatBool(status.running)}`,
      `Last heartbeat: ${escapeHtml(status.lastHeartbeatAt || '--')}`,
      `Summary interval: ${escapeHtml(status.summaryIntervalMinutes || '--')}m`,
      `Active alerts: ${alerts.length}`,
      `Alert codes: ${escapeHtml(alerts.map((alert) => alert.code).join(', ') || '--')}`,
    ].join('\n'),
  };
}

async function buildNotificationsResponse() {
  const status = await safeAsync(() => notificationHubService.getStatus(), {});
  return {
    text: [
      '<b>Notifications</b>',
      `Telegram configured: ${formatBool(status.telegramConfigured)}`,
      `Queue length: ${safeNumber(status.queueLength)}`,
      `Sending: ${formatBool(status.sending)}`,
      `Started: ${formatBool(status.started)}`,
      `Recent sent: ${safeNumber(status.recentSent)}`,
      `Recent failed: ${safeNumber(status.recentFailed)}`,
      `Backoff until: ${escapeHtml(status.backoffUntil || '--')}`,
      `Rate limit: ${escapeHtml(status.rateLimitMs ?? '--')}ms`,
    ].join('\n'),
  };
}

async function buildDeliveriesResponse() {
  const deliveries = await safeAsync(() => notificationHubService.listRecentDeliveries({ limit: 5 }), []);
  const lines = ['<b>Recent Deliveries</b>'];
  if (!deliveries.length) {
    lines.push('No recent delivery logs.');
  }

  deliveries.forEach((delivery) => {
    lines.push('');
    lines.push(`${escapeHtml(formatDate(delivery.createdAt))} | ${escapeHtml(delivery.status || '--')} | ${escapeHtml(delivery.type || '--')} | ${escapeHtml(delivery.scope || '--')}`);
    lines.push(`Title: ${escapeHtml(delivery.title || '--')}`);
    lines.push(`Sent: ${escapeHtml(formatDate(delivery.sentAt))}`);
    if (delivery.lastError) lines.push(`Error: ${escapeHtml(delivery.lastError)}`);
  });

  return { text: lines.join('\n') };
}

async function buildPaperStatusResponse() {
  const status = await safeAsync(() => paperTradingService.getStatus(), {});
  const stats = status.allTimeStats || {};
  const account = status.account || status.runtimeIdentity?.account || {};
  const baseline = status.baseline || stats.baseline || null;
  return {
    text: [
      '<b>Paper Status</b>',
      `Running: ${formatBool(status.running)}`,
      `Open positions: ${safeNumber(status.openPositions)}`,
      `Balance: ${formatMoney(account.balance, account.currency)}`,
      `Equity: ${formatMoney(account.equity, account.currency)}`,
      `Initial funds: ${formatMoney(stats.initialBalance ?? baseline?.initialBalance, account.currency)}`,
      `Reset at: ${baseline?.resetAt ? formatDate(baseline.resetAt) : '-'}`,
      `Today trades: ${safeNumber(status.todayTrades)}`,
      `Current-cycle trades: ${safeNumber(stats.totalTrades)}`,
      `Current-cycle P/L: ${formatMoney(stats.totalProfit, account.currency)}`,
      `Current-cycle return: ${stats.returnPercent == null ? '-' : `${stats.returnPercent}%`}`,
    ].join('\n'),
  };
}

function buildSymbolCustomStatusResponse() {
  const status = safeCall(() => symbolCustomPaperRuntimeService.getStatus(), null);
  if (!status) {
    return { text: '<b>SymbolCustom Status</b>\nAvailable: No' };
  }
  return {
    text: [
      '<b>SymbolCustom Status</b>',
      'Available: Yes',
      `Enabled: ${formatBool(status.enabled)}`,
      `Running: ${formatBool(status.running)}`,
      `Last scan: ${escapeHtml(formatDate(status.lastScanAt))}`,
      `Active paper customs: ${safeNumber(status.activePaperCustoms)}`,
      `Last signal count: ${safeNumber(status.lastSignalCount)}`,
      `Last error: ${escapeHtml(status.lastError || '--')}`,
    ].join('\n'),
  };
}

async function buildUsdjpyStatusResponse() {
  const record = await findUsdjpyRecord();
  if (!record) {
    return {
      text: [
        '<b>USDJPY SymbolCustom</b>',
        'Record not found.',
        'Live scope: BLOCKED',
      ].join('\n'),
    };
  }

  const params = record.parameters || {};
  return {
    text: [
      '<b>USDJPY SymbolCustom</b>',
      `symbolCustomName: ${escapeHtml(record.symbolCustomName || USDJPY_JPY_MACRO_REVERSAL_V1)}`,
      `symbol: ${escapeHtml(record.symbol || 'USDJPY')}`,
      `logicName: ${escapeHtml(record.logicName || record.registryLogicName || USDJPY_JPY_MACRO_REVERSAL_V1)}`,
      `status: ${escapeHtml(record.status || '--')}`,
      `paperEnabled: ${formatBool(record.paperEnabled)}`,
      `liveEnabled: ${formatBool(record.liveEnabled)}`,
      `candidatePreset: ${escapeHtml(record.candidatePreset || params.candidatePreset || CANDIDATE_PRESET || '--')}`,
      `enableBuy: ${formatBool(params.enableBuy)}`,
      `enableSell: ${formatBool(params.enableSell)}`,
      `allowedUtcHours: ${escapeHtml(params.allowedUtcHours || '--')}`,
      `blockedUtcHours: ${escapeHtml(params.blockedUtcHours || '--')}`,
      `cooldownBarsAfterAnyExit: ${escapeHtml(params.cooldownBarsAfterAnyExit ?? '--')}`,
      `cooldownBarsAfterSL: ${escapeHtml(params.cooldownBarsAfterSL ?? '--')}`,
      `maxDailyLosses: ${escapeHtml(params.maxDailyLosses ?? '--')}`,
      `maxDailyTrades: ${escapeHtml(params.maxDailyTrades ?? '--')}`,
      'live scope: BLOCKED',
    ].join('\n'),
  };
}

async function buildSafetyAuditResponse() {
  const result = await symbolCustomSafetyAuditService.runSymbolCustomPhase1SafetyAudit();
  const summary = result.summary || {};
  const warning = (result.checks || []).find((check) => check.status === 'FAIL')
    || (result.checks || []).find((check) => check.status === 'WARN');
  return {
    text: [
      '<b>SymbolCustom Safety Audit</b>',
      `PASS: ${safeNumber(summary.pass)}`,
      `WARN: ${safeNumber(summary.warn)}`,
      `FAIL: ${safeNumber(summary.fail)}`,
      warning ? `Top issue: ${escapeHtml(warning.name || warning.message || '--')} - ${escapeHtml(warning.message || '')}` : 'Top issue: --',
    ].join('\n'),
  };
}

async function buildReportPreviewResponse() {
  const report = typeof dailyReportService.generatePreview === 'function'
    ? await dailyReportService.generatePreview(new Date(), {
      scope: process.env.DAILY_REPORT_SCOPE || 'paper',
      includeSymbolCustom: process.env.DAILY_REPORT_INCLUDE_SYMBOLCUSTOM,
    })
    : 'Daily report preview is unavailable.';
  return {
    text: buildShortPreview(report),
  };
}

function buildShortPreview(report) {
  const text = String(report || '').trim();
  if (text.length <= 3000) return text || '<b>Daily Report Preview</b>\nNo report content.';
  const lines = text.split('\n').slice(0, 28).join('\n');
  return `${lines}\n\nPreview truncated. Open the UI for the full daily report.`;
}

function buildMt5Status(scope) {
  const service = getScopedMt5Service(scope);
  const config = safeCall(() => service?.getPublicConnectionConfig?.(), null);
  return {
    configured: Boolean(config?.login || config?.server || config?.pathConfigured),
    connected: safeCall(() => Boolean(service?.isConnected?.()), false),
  };
}

function getScopedMt5Service(scope) {
  if (typeof mt5Module.getScopedService === 'function') {
    return mt5Module.getScopedService(scope);
  }
  return mt5Module;
}

async function findUsdjpyRecord() {
  const exact = await safeAsync(() => SymbolCustom.findByName('USDJPY', USDJPY_JPY_MACRO_REVERSAL_V1), null);
  if (exact) return exact;
  const rows = await safeAsync(() => SymbolCustom.findBySymbol('USDJPY'), []);
  return rows.find((row) => row.symbolCustomName === USDJPY_JPY_MACRO_REVERSAL_V1
    || row.logicName === USDJPY_JPY_MACRO_REVERSAL_V1
    || row.registryLogicName === USDJPY_JPY_MACRO_REVERSAL_V1) || null;
}

function formatBool(value) {
  return value ? 'Yes' : 'No';
}

function safeNumber(value) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : 0;
}

function formatMoney(value, currency = '') {
  if (value === undefined || value === null || value === '') return '--';
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return escapeHtml(value);
  return `${numeric >= 0 ? '' : '-'}${Math.abs(numeric).toFixed(2)}${currency ? ` ${escapeHtml(currency)}` : ''}`;
}

function formatDuration(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds || 0)));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const parts = [];
  if (days) parts.push(`${days}d`);
  if (hours) parts.push(`${hours}h`);
  parts.push(`${minutes}m`);
  return parts.join(' ');
}

function formatDate(value) {
  if (!value) return '--';
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? '--' : date.toISOString();
}

function safeCall(fn, fallback) {
  try {
    const value = fn();
    return value === undefined ? fallback : value;
  } catch (_) {
    return fallback;
  }
}

async function safeAsync(fn, fallback) {
  try {
    const value = await fn();
    return value === undefined ? fallback : value;
  } catch (_) {
    return fallback;
  }
}

function sanitizeError(error) {
  return String(error?.message || error || 'Telegram control command failed').slice(0, 300);
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

const telegramCommandRouterService = new TelegramCommandRouterService();

module.exports = telegramCommandRouterService;
module.exports.COMMANDS = COMMANDS;
module.exports.CALLBACK_COMMANDS = CALLBACK_COMMANDS;
module.exports._internals = {
  buildShortPreview,
  getControlKeyboard,
  normalizeCommand,
  resolveCommand,
};
