// Telegram bot commands. Everything is read-only except /stop, which can only
// switch live auto-entries OFF (never on) and needs a confirm button press.
// Who may talk to the bot is checked earlier by telegramControlAuthService.

const os = require('os');

const mt5Module = require('./mt5Service');
const paperTradingService = require('./paperTradingService');
const symbolCustomPaperRuntimeService = require('./symbolCustomPaperRuntimeService');
const runtimeHeartbeatService = require('./runtimeHeartbeatService');
const dailyReportService = require('./dailyReportService');
const tgFormat = require('./telegramFormat');
const TelegramControlAudit = require('../models/TelegramControlAudit');
const {
  extractCommand,
  extractUpdateContext,
} = require('./telegramControlAuthService');

const COMMANDS = Object.freeze([
  '/start',
  '/help',
  '/menu',
  '/status',
  '/positions',
  '/today',
  '/stop',
]);

const CALLBACK_COMMANDS = Object.freeze({
  'qm:status': '/status',
  'qm:positions': '/positions',
  'qm:today': '/today',
  'qm:stop': '/stop',
  'qm:stop_confirm': '/stop_confirm',
  'qm:stop_cancel': '/stop_cancel',
});

const HELP_LINES = Object.freeze([
  '/status - 系统状态: MT5 连接、实盘是否允许开仓、账户净值',
  '/positions - 当前持仓 (实盘 + 模拟)',
  '/today - 今日盈亏 (MT5日)',
  '/stop - 停止实盘自动开仓 (需要再按确认; 不能用 Telegram 开启)',
  '/menu - 按钮面板',
]);

class TelegramCommandRouterService {
  constructor() {
    this.pauseLiveEntriesFn = null;
    this.accountInfoFn = null;
    this.positionsFn = null;
  }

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

      return { status: 'ALLOWED', command, callbackData: context.callbackData, action, response };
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
          await client.sendMessage(context.chatId, `\u{274C} 命令执行出错: ${escapeHtml(sanitizeError(error))}`);
        } catch (_) {}
      }

      return { status: 'ERROR', command, callbackData: context.callbackData, action, error: sanitizeError(error) };
    }
  }

  async buildCommandResponse(command, context = {}) {
    const normalized = normalizeCommand(command || extractCommand(context.rawText || ''));
    switch (normalized) {
      case '/start':
      case '/help':
        return { text: ['<b>QuantMatrix 机器人</b>', '', ...HELP_LINES].join('\n'), keyboard: getControlKeyboard() };
      case '/menu':
        return { text: '<b>QuantMatrix 面板</b>', keyboard: getControlKeyboard() };
      case '/status':
        return await this.buildStatusResponse();
      case '/positions':
        return await this.buildPositionsResponse();
      case '/today':
        return await buildTodayResponse();
      case '/stop':
        return buildStopPromptResponse();
      case '/stop_confirm':
        return this.confirmStop();
      case '/stop_cancel':
        return { text: '已取消, 实盘状态没有变化。' };
      default:
        return { text: `不认识的命令 ${escapeHtml(normalized || '(空)')}\n发送 /help 查看可用命令。` };
    }
  }

  async buildStatusResponse() {
    const live = buildMt5Status('live');
    const paper = buildMt5Status('paper');
    const tradingEnabled = process.env.TRADING_ENABLED === 'true';
    const allowLive = String(process.env.ALLOW_LIVE_TRADING || '').toLowerCase() === 'true';
    const paperRuntime = await safeAsync(() => paperTradingService.getStatus(), null);
    const symbolRuntime = safeCall(() => symbolCustomPaperRuntimeService.getStatus(), null);
    const heartbeat = safeCall(() => runtimeHeartbeatService.getStatus(), {});
    const account = await safeAsync(() => (this.accountInfoFn || defaultLiveAccountInfo)(), null);
    const alerts = (heartbeat.activeAlerts || []).filter((alert) => alert.sent);

    const lines = [
      '<b>系统状态</b>',
      `实盘 MT5 ${live.connected ? '\u{2705}' : '\u{274C}'}${account ? ` #${escapeHtml(account.login || '-')} 净值 ${formatNumber(account.equity)} ${escapeHtml(account.currency || '')}` : ''}`,
      `实盘自动开仓: ${tradingEnabled && allowLive ? '\u{25B6}\u{FE0F} 开启' : '\u{23F8}\u{FE0F} 关闭'}`,
      `模拟 MT5 ${paper.connected ? '\u{2705}' : '\u{274C}'} | 模拟盘 ${paperRuntime?.running ? '运行中' : '未运行'}`
        + `${paperRuntime?.account?.equity !== undefined ? ` 净值 ${formatNumber(paperRuntime.account.equity)}` : ''}`,
      `SymbolCustom 模拟: ${symbolRuntime?.running ? '运行中' : '未运行'}`,
      alerts.length
        ? `\u{26A0}\u{FE0F} 告警: ${alerts.map((alert) => escapeHtml(alert.title || alert.code)).join('、')}`
        : '告警: 无',
      `运行 ${formatDuration(process.uptime())} | 主机 ${escapeHtml(os.hostname())}`,
      tgFormat.mt5TimeLine(new Date()),
    ];
    return { text: lines.join('\n') };
  }

  async buildPositionsResponse() {
    const { live, paper } = await (this.positionsFn || defaultPositions)();
    const lines = ['<b>当前持仓</b>'];
    appendPositions(lines, '实盘', live);
    appendPositions(lines, '模拟', paper);
    lines.push(tgFormat.mt5TimeLine(new Date()));
    return { text: lines.join('\n') };
  }

  confirmStop() {
    const pause = this.pauseLiveEntriesFn || (() => require('../controllers/tradingController').pauseLiveEntries('telegram'));
    const result = pause();
    return {
      text: result?.wasEnabled === false
        ? '实盘自动开仓本来就是关闭的, 已再次确认关闭。'
        : '\u{23F8}\u{FE0F} 已停止实盘自动开仓。已有持仓不受影响, 止损止盈照常生效。\n要重新开启请在网页按 Start Trading。',
    };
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

  _setDependenciesForTests({ pauseLiveEntriesFn = null, accountInfoFn = null, positionsFn = null } = {}) {
    this.pauseLiveEntriesFn = pauseLiveEntriesFn;
    this.accountInfoFn = accountInfoFn;
    this.positionsFn = positionsFn;
  }
}

function resolveCommand(context = {}) {
  if (context.callbackData && CALLBACK_COMMANDS[context.callbackData]) {
    return CALLBACK_COMMANDS[context.callbackData];
  }
  const command = normalizeCommand(context.command || extractCommand(context.rawText || ''));
  // The confirm step is only reachable by pressing the button.
  return command === '/stop_confirm' ? '/stop' : command;
}

function normalizeCommand(command) {
  const normalized = String(command || '').trim().split(/\s+/)[0].split('@')[0].toLowerCase();
  return normalized.startsWith('/') ? normalized : '';
}

function getControlKeyboard() {
  return [
    [
      { text: '系统状态', callback_data: 'qm:status' },
      { text: '持仓', callback_data: 'qm:positions' },
      { text: '今日盈亏', callback_data: 'qm:today' },
    ],
    [
      { text: '\u{23F8}\u{FE0F} 停止实盘开仓', callback_data: 'qm:stop' },
    ],
  ];
}

function buildStopPromptResponse() {
  return {
    text: '确定要停止<b>实盘自动开仓</b>吗?\n已有持仓不会被平掉, 止损止盈照常生效。',
    keyboard: [[
      { text: '确认停止', callback_data: 'qm:stop_confirm' },
      { text: '取消', callback_data: 'qm:stop_cancel' },
    ]],
  };
}

async function buildTodayResponse() {
  const report = await dailyReportService.generatePreview(new Date());
  return { text: report };
}

function appendPositions(lines, label, positions = []) {
  lines.push('');
  lines.push(`<b>${label}</b> ${positions.length} 笔`);
  for (const position of positions.slice(0, 20)) {
    const floating = [position.unrealizedPl, position.unrealizedProfit, position.profitLoss]
      .find((value) => value !== undefined && value !== null && value !== '');
    lines.push(
      `${escapeHtml(position.symbol || '-')} ${escapeHtml(position.type || '-')}`
      + `${position.lotSize ? ` ${escapeHtml(position.lotSize)}手` : ''}`
      + ` @${formatNumber(position.entryPrice)}`
      + ` 止损 ${formatNumber(position.currentSl ?? position.sl)} 止盈 ${formatNumber(position.currentTp ?? position.tp)}`
      + `${floating !== undefined ? ` 浮动 ${tgFormat.formatMoney(floating)}` : ''}`
    );
  }
}

async function defaultPositions() {
  const { positionsDb, paperPositionsDb } = require('../config/db');
  const [live, paper] = await Promise.all([
    safeAsync(() => positionsDb.find({}), []),
    safeAsync(() => paperPositionsDb.find({}), []),
  ]);
  return { live: live || [], paper: paper || [] };
}

async function defaultLiveAccountInfo() {
  const service = getScopedMt5Service('live');
  if (!service || typeof service.getAccountInfo !== 'function') return null;
  if (typeof service.isConnected === 'function' && !service.isConnected()) return null;
  const info = await Promise.race([
    service.getAccountInfo(),
    new Promise((resolve) => {
      const timer = setTimeout(() => resolve(null), 5000);
      if (typeof timer.unref === 'function') timer.unref();
    }),
  ]);
  if (!info) return null;
  const source = info.accountInfo && typeof info.accountInfo === 'object' ? { ...info, ...info.accountInfo } : info;
  return { login: source.login || null, equity: source.equity ?? source.balance ?? null, currency: source.currency || '' };
}

function buildMt5Status(scope) {
  const service = getScopedMt5Service(scope);
  return { connected: safeCall(() => Boolean(service?.isConnected?.()), false) };
}

function getScopedMt5Service(scope) {
  if (typeof mt5Module.getScopedService === 'function') return mt5Module.getScopedService(scope);
  return mt5Module;
}

function formatNumber(value) {
  const numeric = Number(value);
  if (value === undefined || value === null || value === '' || !Number.isFinite(numeric)) return '-';
  return String(Math.abs(numeric) >= 100 ? Number(numeric.toFixed(2)) : Number(numeric.toFixed(5)));
}

function formatDuration(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  if (days) return `${days}天${hours}小时`;
  if (hours) return `${hours}小时${minutes}分`;
  return `${minutes}分`;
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
  return String(error?.message || error || 'Unknown error').replace(/\d{6,}:[\w-]{20,}/g, '[redacted]').slice(0, 300);
}

function escapeHtml(value) {
  return tgFormat.escapeHtml(value);
}

const telegramCommandRouterService = new TelegramCommandRouterService();

module.exports = telegramCommandRouterService;
module.exports.COMMANDS = COMMANDS;
module.exports.CALLBACK_COMMANDS = CALLBACK_COMMANDS;
module.exports._internals = {
  getControlKeyboard,
  normalizeCommand,
  resolveCommand,
};
