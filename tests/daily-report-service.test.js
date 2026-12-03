jest.mock('../src/models/TradeLog', () => ({
  findClosedBetween: jest.fn(),
  findByDateRange: jest.fn(),
  getStats: jest.fn(),
}));

jest.mock('../src/services/notificationHubService', () => ({
  enqueueTelegram: jest.fn(() => Promise.resolve({ queued: 1, skipped: 0 })),
  _internals: { escapeHtml: (value) => String(value ?? '') },
}));

jest.mock('../src/services/liveTradeArchiveService', () => ({
  findTrades: jest.fn(),
}));

jest.mock('../src/config/db', () => ({
  paperPositionsDb: { find: jest.fn() },
  paperTradingStateDb: { findOne: jest.fn(), update: jest.fn() },
  positionsDb: { find: jest.fn() },
  tradesDb: { find: jest.fn() },
}));

const TradeLog = require('../src/models/TradeLog');
const notificationHubService = require('../src/services/notificationHubService');
const liveTradeArchiveService = require('../src/services/liveTradeArchiveService');
const { paperPositionsDb, paperTradingStateDb, positionsDb } = require('../src/config/db');
const dailyReportService = require('../src/services/dailyReportService');

function closedTrade(overrides = {}) {
  return {
    symbol: 'US30',
    type: 'BUY',
    strategy: 'US30_PROBABILITY_RANGE_SCALPER_V1',
    profitLoss: 10,
    exitReason: 'TP_HIT',
    closedAt: new Date('2026-11-30T10:00:00.000Z'),
    ...overrides,
  };
}

describe('dailyReportService (MT5 day, Chinese)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.MT5_BROKER_TIMEZONE = 'Europe/Athens';
    delete process.env.DAILY_REPORT_SCOPE;
    delete process.env.DAILY_REPORT_MT5_TIME;
    TradeLog.findClosedBetween.mockResolvedValue([]);
    TradeLog.findByDateRange.mockResolvedValue([]);
    TradeLog.getStats.mockResolvedValue({ totalTrades: 4, winRate: 0.5, totalProfit: -3, profitFactor: 0.8 });
    liveTradeArchiveService.findTrades.mockResolvedValue([]);
    paperPositionsDb.find.mockResolvedValue([]);
    positionsDb.find.mockResolvedValue([]);
    paperTradingStateDb.findOne.mockResolvedValue(null);
    dailyReportService._setAccountInfoFnForTests(async () => ({ login: 44938841, equity: 1000, currency: 'USD' }));
    dailyReportService.lastReportDate = null;
  });

  afterEach(() => {
    dailyReportService._setAccountInfoFnForTests(null);
    delete process.env.MT5_BROKER_TIMEZONE;
  });

  test('uses the MT5 server day as the report window', async () => {
    // 23:30 UTC on 11-30 is already 12-01 01:30 in MT5 (EET, UTC+2).
    await dailyReportService.generatePreview(new Date('2026-11-30T23:30:00.000Z'));
    const [start, end] = TradeLog.findClosedBetween.mock.calls[0];
    expect(start.toISOString()).toBe('2026-11-30T22:00:00.000Z');
    expect(end.toISOString()).toBe('2026-12-01T21:59:59.999Z');
  });

  test('report has live and paper sections with P/L, trades and positions', async () => {
    liveTradeArchiveService.findTrades.mockImplementation(async (query) => (
      query.status === 'CLOSED'
        ? [closedTrade({ profitLoss: 25.5 }), closedTrade({ profitLoss: -10, exitReason: 'SL_HIT', type: 'SELL' })]
        : [{}, {}]
    ));
    positionsDb.find.mockResolvedValue([{ symbol: 'XAUUSD', type: 'BUY', lotSize: 0.01, unrealizedPl: 3.2 }]);
    TradeLog.findClosedBetween.mockResolvedValue([closedTrade({ profitLoss: -4, strategy: 'PaperOne' })]);

    const report = await dailyReportService.generateAndSendReport(new Date('2026-11-30T12:00:00.000Z'));

    expect(report).toContain('每日报告 2026-11-30');
    expect(report).toContain('实盘</b> #44938841 净值 1000.00 USD');
    expect(report).toContain('今日平仓 2 笔 (胜 1 负 1)');
    expect(report).toContain('今日盈亏 <b>+15.50 USD</b>');
    expect(report).toContain('12:00 US30 BUY +25.50 USD 止盈');
    expect(report).toContain('XAUUSD BUY 0.01手 浮动 +3.20 USD');
    expect(report).toContain('模拟');
    expect(report).toContain('-4.00 USD');
    expect(report).toContain('本轮累计 4 笔');
    expect(notificationHubService.enqueueTelegram).toHaveBeenCalledWith(expect.objectContaining({
      type: 'daily_report',
      message: report,
      immediate: true,
    }));
  });

  test('scheduler fires once at the MT5 report time and skips empty weekends', async () => {
    // 21:55 UTC = 23:55 MT5 on Monday 11-30.
    await dailyReportService.tick(new Date('2026-11-30T21:54:00.000Z'));
    expect(notificationHubService.enqueueTelegram).not.toHaveBeenCalled();
    await dailyReportService.tick(new Date('2026-11-30T21:55:10.000Z'));
    await dailyReportService.tick(new Date('2026-11-30T21:55:40.000Z'));
    expect(notificationHubService.enqueueTelegram).toHaveBeenCalledTimes(1);

    // Saturday 12-05 with nothing to report: skipped.
    await dailyReportService.tick(new Date('2026-12-05T21:55:10.000Z'));
    expect(notificationHubService.enqueueTelegram).toHaveBeenCalledTimes(1);
  });
});
