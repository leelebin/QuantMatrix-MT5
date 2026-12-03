/**
 * Daily Report Service
 * Sends one Chinese Telegram report per MT5 server day (the same day boundary
 * MT5 uses for its history), live and paper in separate sections.
 */

const TradeLog = require('../models/TradeLog');
const PaperTradingState = require('../models/PaperTradingState');
const notificationHubService = require('./notificationHubService');
const { paperPositionsDb, positionsDb } = require('../config/db');
const liveTradeArchiveService = require('./liveTradeArchiveService');
const tgFormat = require('./telegramFormat');

const DEFAULT_SCOPE = 'all';
const DEFAULT_REPORT_TIME = '23:55';
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_TRADE_LINES = 10;

class DailyReportService {
  constructor() {
    this.schedulerInterval = null;
    this.reportTime = DEFAULT_REPORT_TIME;
    this.lastReportDate = null;
    this.accountInfoFn = defaultLiveAccountInfo;
  }

  // Fires once per MT5 day at DAILY_REPORT_MT5_TIME (MT5 server clock).
  start() {
    if (this.schedulerInterval) return this.getStatus();
    this.reportTime = getReportTime();

    this.schedulerInterval = setInterval(() => {
      this.tick().catch((err) => console.error('[DailyReport] Error generating report:', err.message));
    }, 60 * 1000);
    if (typeof this.schedulerInterval.unref === 'function') this.schedulerInterval.unref();

    console.log(`[DailyReport] Scheduler started (report at MT5 ${this.reportTime})`);
    return this.getStatus();
  }

  async tick(now = new Date()) {
    const hhmm = tgFormat.formatMt5Time(now).slice(6);
    const today = tgFormat.formatMt5Date(now);
    if (hhmm !== this.reportTime || this.lastReportDate === today) return null;
    this.lastReportDate = today;
    return await this.generateAndSendReport(now, { scheduled: true });
  }

  stop() {
    if (this.schedulerInterval) {
      clearInterval(this.schedulerInterval);
      this.schedulerInterval = null;
    }
  }

  async generateAndSendReport(date = new Date(), options = {}) {
    const { dateStr, report, empty, scope } = await this._build(date, options);
    if (options.scheduled && empty && isWeekendMt5Day(date)) {
      console.log(`[DailyReport] ${dateStr} is a quiet weekend day; report skipped`);
      return report;
    }

    try {
      await notificationHubService.enqueueTelegram({
        type: 'daily_report',
        scope,
        priority: 4,
        title: `Daily report ${dateStr}`,
        message: report,
        dedupeKey: options.scheduled ? `daily_report:${scope}:${dateStr}` : null,
        immediate: true,
      });
      console.log(`[DailyReport] Report sent for ${dateStr}`);
    } catch (err) {
      console.error(`[DailyReport] Failed to send report: ${err.message}`);
    }
    return report;
  }

  async generatePreview(date = new Date(), options = {}) {
    return (await this._build(date, options)).report;
  }

  async _build(date, options = {}) {
    const dayStart = tgFormat.getMt5DayStart(date);
    const range = { start: dayStart, end: new Date(dayStart.getTime() + DAY_MS - 1) };
    const dateStr = tgFormat.formatMt5Date(date);
    const scope = normalizeReportScope(options.scope || process.env.DAILY_REPORT_SCOPE || DEFAULT_SCOPE);
    const data = await this._loadReportData(range, { scope });
    const report = this._buildReportMessage(dateStr, data, { scope });
    const empty = Object.values(data).every((section) => (
      section.closedTrades.length === 0 && section.openedCount === 0 && section.openPositions.length === 0
    ));
    return { dateStr, report, empty, scope };
  }

  async _loadReportData(range, options = {}) {
    const scopes = expandScopes(options.scope);
    const result = {};

    if (scopes.includes('live')) {
      const [closedTrades, openedToday, openPositions, account] = await Promise.all([
        liveTradeArchiveService.findTrades(
          { status: 'CLOSED', closedAt: { $gte: range.start, $lte: range.end } },
          { sort: { closedAt: 1 } }
        ),
        liveTradeArchiveService.findTrades({ openedAt: { $gte: range.start, $lte: range.end } }, {}),
        positionsDb.find({}),
        safeAsync(() => this.accountInfoFn(), null),
      ]);
      result.live = {
        scope: 'live',
        closedTrades: closedTrades || [],
        openedCount: (openedToday || []).length,
        openPositions: openPositions || [],
        account,
      };
    }

    if (scopes.includes('paper')) {
      const baseline = await PaperTradingState.getBaseline();
      const closedTrades = ((await TradeLog.findClosedBetween(range.start, range.end)) || [])
        .filter((trade) => PaperTradingState.isRecordOnOrAfterBaseline(trade, baseline, 'closedAt'))
        .sort((a, b) => new Date(a.closedAt) - new Date(b.closedAt));
      const openedToday = ((await TradeLog.findByDateRange(range.start, range.end)) || [])
        .filter((trade) => PaperTradingState.isRecordOnOrAfterBaseline(trade, baseline, 'openedAt'));
      const openPositions = await paperPositionsDb.find({});
      const cycleStats = await TradeLog.getStats(PaperTradingState.applyBaselineToClosedTradeQuery({}, baseline));
      result.paper = {
        scope: 'paper',
        closedTrades,
        openedCount: openedToday.length,
        openPositions: openPositions || [],
        cycleStats,
        baseline,
      };
    }

    return result;
  }

  _buildReportMessage(dateStr, data, options = {}) {
    const lines = [`\u{1F4CA} <b>每日报告 ${escapeHtml(dateStr)}</b> (MT5日)`];
    for (const scope of expandScopes(options.scope)) {
      if (data[scope]) appendScopeSection(lines, data[scope]);
    }
    return lines.join('\n');
  }

  getStatus() {
    return {
      running: this.schedulerInterval !== null,
      reportTime: `MT5 ${this.reportTime}`,
      timeZone: tgFormat.getBrokerTimeZone(),
      lastReportDate: this.lastReportDate,
      scope: normalizeReportScope(process.env.DAILY_REPORT_SCOPE || DEFAULT_SCOPE),
    };
  }

  _setAccountInfoFnForTests(fn) {
    this.accountInfoFn = fn || defaultLiveAccountInfo;
  }
}

function appendScopeSection(lines, section) {
  const label = section.scope === 'live' ? '实盘' : '模拟';
  const stats = buildStats(section.closedTrades);
  lines.push('');
  lines.push(`<b>━ ${label}</b>${formatAccount(section.account)}`);

  if (stats.totalTrades === 0) {
    lines.push(`今日平仓 0 笔 | 开仓 ${section.openedCount} 笔`);
  } else {
    lines.push(`今日平仓 ${stats.totalTrades} 笔 (胜 ${stats.wins} 负 ${stats.totalTrades - stats.wins}) | 开仓 ${section.openedCount} 笔`);
    lines.push(`今日盈亏 <b>${tgFormat.formatMoney(stats.totalProfit)}</b> | 胜率 ${formatPercent(stats.winRate)}`);
    const byStrategy = aggregateBy(section.closedTrades, (trade) => trade.symbolCustomName || trade.strategy || 'Unknown');
    if (byStrategy.length > 1) {
      for (const row of byStrategy.slice(0, 8)) {
        lines.push(`· ${escapeHtml(row.key)}: ${row.trades}笔 ${tgFormat.formatMoney(row.profit)}`);
      }
    }
    for (const trade of section.closedTrades.slice(-MAX_TRADE_LINES)) {
      lines.push(
        `  ${tgFormat.formatMt5Time(trade.closedAt).slice(6)} ${escapeHtml(trade.symbol || '-')} ${escapeHtml(trade.type || trade.side || '-')}`
        + ` ${tgFormat.formatMoney(trade.profitLoss || 0)}`
        + `${trade.exitReason ? ` ${escapeHtml(tgFormat.exitReasonLabel(trade.exitReason))}` : ''}`
      );
    }
    if (section.closedTrades.length > MAX_TRADE_LINES) {
      lines.push(`  ...另有 ${section.closedTrades.length - MAX_TRADE_LINES} 笔`);
    }
  }

  if (section.openPositions.length) {
    lines.push(`持仓 ${section.openPositions.length} 笔:`);
    for (const position of section.openPositions.slice(0, 10)) {
      const floating = firstDefined(position.unrealizedPl, position.unrealizedProfit, position.profitLoss);
      lines.push(
        `  ${escapeHtml(position.symbol || '-')} ${escapeHtml(position.type || '-')}`
        + `${position.lotSize ? ` ${escapeHtml(position.lotSize)}手` : ''}`
        + `${floating !== undefined ? ` 浮动 ${tgFormat.formatMoney(floating)}` : ''}`
      );
    }
  } else {
    lines.push('持仓 0 笔');
  }

  if (section.scope === 'paper' && section.cycleStats) {
    const cycle = section.cycleStats;
    lines.push(
      `本轮累计 ${cycle.totalTrades || 0} 笔 | 胜率 ${formatPercent(cycle.winRate || 0)}`
      + ` | 盈亏 ${tgFormat.formatMoney(cycle.totalProfit || 0)}`
      + `${cycle.profitFactor !== undefined ? ` | PF ${escapeHtml(cycle.profitFactor)}` : ''}`
    );
  }
}

function formatAccount(account) {
  if (!account) return '';
  const parts = [];
  if (account.login) parts.push(`#${escapeHtml(account.login)}`);
  const equity = Number(account.equity);
  if (Number.isFinite(equity)) parts.push(`净值 ${equity.toFixed(2)} ${escapeHtml(account.currency || '')}`.trim());
  return parts.length ? ` ${parts.join(' ')}` : '';
}

async function defaultLiveAccountInfo() {
  const mt5Module = require('./mt5Service');
  const service = typeof mt5Module.getScopedService === 'function' ? mt5Module.getScopedService('live') : mt5Module;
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

function aggregateBy(trades, getKey) {
  const map = new Map();
  for (const trade of trades) {
    const key = String(getKey(trade) || 'Unknown');
    if (!map.has(key)) map.set(key, { key, trades: 0, profit: 0 });
    const row = map.get(key);
    row.trades += 1;
    row.profit += Number(trade.profitLoss || 0);
  }
  return Array.from(map.values()).sort((a, b) => Math.abs(b.profit) - Math.abs(a.profit));
}

function buildStats(trades = []) {
  let wins = 0;
  let totalProfit = 0;
  let grossProfit = 0;
  let grossLoss = 0;
  for (const trade of trades) {
    const pnl = Number(trade.profitLoss || 0);
    totalProfit += pnl;
    if (pnl > 0) {
      wins += 1;
      grossProfit += pnl;
    } else {
      grossLoss += Math.abs(pnl);
    }
  }
  return {
    totalTrades: trades.length,
    wins,
    winRate: trades.length ? wins / trades.length : 0,
    totalProfit: round(totalProfit, 2),
    profitFactor: grossLoss > 0 ? round(grossProfit / grossLoss, 2) : grossProfit > 0 ? Infinity : 0,
  };
}

function isWeekendMt5Day(date) {
  const day = new Date(`${tgFormat.formatMt5Date(date)}T00:00:00Z`).getUTCDay();
  return day === 0 || day === 6;
}

function getReportTime() {
  const raw = String(process.env.DAILY_REPORT_MT5_TIME || '').trim();
  const match = raw.match(/^(\d{1,2}):(\d{2})$/);
  if (match && Number(match[1]) < 24 && Number(match[2]) < 60) {
    return `${match[1].padStart(2, '0')}:${match[2]}`;
  }
  return DEFAULT_REPORT_TIME;
}

function normalizeReportScope(value) {
  const normalized = String(value || DEFAULT_SCOPE).trim().toLowerCase();
  return ['paper', 'live', 'all'].includes(normalized) ? normalized : DEFAULT_SCOPE;
}

function expandScopes(scope) {
  const normalized = normalizeReportScope(scope);
  return normalized === 'all' ? ['live', 'paper'] : [normalized];
}

async function safeAsync(fn, fallback) {
  try {
    return await fn();
  } catch (_) {
    return fallback;
  }
}

function firstDefined(...values) {
  return values.find((value) => value !== undefined && value !== null && value !== '');
}

function formatPercent(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return '0%';
  const percent = Math.abs(numeric) <= 1 ? numeric * 100 : numeric;
  return `${percent.toFixed(0)}%`;
}

function round(value, digits) {
  const factor = 10 ** digits;
  return Math.round(Number(value || 0) * factor) / factor;
}

function escapeHtml(value) {
  return tgFormat.escapeHtml(value);
}

const dailyReportService = new DailyReportService();

module.exports = dailyReportService;
module.exports._internals = {
  buildStats,
  getReportTime,
  isWeekendMt5Day,
  normalizeReportScope,
};
