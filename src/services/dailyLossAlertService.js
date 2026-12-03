// Telegram warning when today's realized live loss (MT5 server day) reaches
// DAILY_LOSS_ALERT_PERCENT of the account (default 3%), and again at twice
// that. It only warns; it never stops trading by itself (/stop does that).

const tgFormat = require('./telegramFormat');

const IS_TEST_ENV = process.env.NODE_ENV === 'test' || typeof process.env.JEST_WORKER_ID !== 'undefined';
const DEFAULT_ALERT_PERCENT = 3;

const sentLevels = new Map();
let deps = null;

function defaultDeps() {
  if (IS_TEST_ENV) return null;
  return {
    findClosedTrades: (start) => require('./liveTradeArchiveService').findTrades(
      { status: 'CLOSED', closedAt: { $gte: start } },
      {}
    ),
    getAccountInfo: async () => {
      const mt5Module = require('./mt5Service');
      const service = typeof mt5Module.getScopedService === 'function' ? mt5Module.getScopedService('live') : mt5Module;
      if (!service || typeof service.getAccountInfo !== 'function') return null;
      return await service.getAccountInfo();
    },
    send: (payload) => require('./notificationHubService').enqueueTelegram(payload),
    now: () => new Date(),
  };
}

function getAlertPercent() {
  const raw = process.env.DAILY_LOSS_ALERT_PERCENT;
  if (raw === undefined || String(raw).trim() === '') return DEFAULT_ALERT_PERCENT;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : DEFAULT_ALERT_PERCENT;
}

function sameTrade(a = {}, b = {}) {
  const ids = (t) => [t._id, t.positionDbId, t.mt5PositionId, t.positionId].filter((v) => v !== undefined && v !== null && v !== '').map(String);
  const left = ids(a);
  return ids(b).some((id) => left.includes(id));
}

async function onLiveTradeClosed(closedTrade = {}) {
  const d = deps || defaultDeps();
  const percent = getAlertPercent();
  if (!d || percent <= 0) return null;

  try {
    const now = d.now();
    const dayStart = tgFormat.getMt5DayStart(now);
    const dayKey = tgFormat.formatMt5Date(now);
    const trades = [...((await d.findClosedTrades(dayStart)) || [])];
    const closedAt = closedTrade.closedAt ? new Date(closedTrade.closedAt) : now;
    if (closedAt >= dayStart && !trades.some((trade) => sameTrade(trade, closedTrade))) {
      trades.push(closedTrade);
    }
    const pnl = trades.reduce((sum, trade) => sum + (Number(trade.profitLoss) || 0), 0);
    if (!(pnl < 0)) return null;

    const info = await d.getAccountInfo().catch(() => null);
    const source = info && info.accountInfo && typeof info.accountInfo === 'object' ? { ...info, ...info.accountInfo } : (info || {});
    const equity = Number(source.equity ?? source.balance);
    if (!Number.isFinite(equity) || equity <= 0) return null;
    const startOfDay = equity - pnl;
    const lossPercent = (-pnl / startOfDay) * 100;
    const level = lossPercent >= percent * 2 ? 2 : lossPercent >= percent ? 1 : 0;
    if (level === 0 || (sentLevels.get(dayKey) || 0) >= level) return null;
    sentLevels.set(dayKey, level);
    for (const key of sentLevels.keys()) if (key !== dayKey) sentLevels.delete(key);

    const message = [
      `\u{1F6A8} <b>实盘今日亏损 ${tgFormat.formatMoney(pnl, source.currency || 'USD')}</b>`,
      `约占账户 ${lossPercent.toFixed(1)}% (提醒线 ${level === 2 ? percent * 2 : percent}%)`,
      `今日已平仓 ${trades.length} 笔 | 当前净值 ${equity.toFixed(2)}`,
      '只是提醒, 系统不会自动停止。要停止实盘开仓请发 /stop',
      tgFormat.mt5TimeLine(now),
    ].join('\n');
    await d.send({
      type: 'daily_loss_alert',
      scope: 'live',
      priority: 10,
      title: 'Daily loss alert',
      message,
      dedupeKey: `daily_loss_alert:${dayKey}:${level}`,
      immediate: true,
    });
    return { level, lossPercent, pnl };
  } catch (error) {
    console.warn(`[DailyLossAlert] check failed: ${error.message}`);
    return null;
  }
}

module.exports = {
  getAlertPercent,
  onLiveTradeClosed,
  _setDepsForTests(value) { deps = value; },
  _resetForTests() { deps = null; sentLevels.clear(); },
};
