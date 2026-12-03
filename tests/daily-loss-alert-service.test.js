const dailyLossAlertService = require('../src/services/dailyLossAlertService');

describe('dailyLossAlertService', () => {
  let send;
  let closed;
  let equity;

  beforeEach(() => {
    process.env.MT5_BROKER_TIMEZONE = 'Europe/Athens';
    delete process.env.DAILY_LOSS_ALERT_PERCENT;
    send = jest.fn(async () => ({}));
    closed = [];
    equity = 970;
    dailyLossAlertService._resetForTests();
    dailyLossAlertService._setDepsForTests({
      findClosedTrades: async () => closed,
      getAccountInfo: async () => ({ equity, currency: 'USD' }),
      send,
      now: () => new Date('2026-11-30T12:00:00.000Z'),
    });
  });

  afterEach(() => {
    dailyLossAlertService._resetForTests();
    delete process.env.MT5_BROKER_TIMEZONE;
  });

  test('warns once at 3% of start-of-day equity and again at 6%', async () => {
    closed = [{ _id: 'a', profitLoss: -10 }];
    await dailyLossAlertService.onLiveTradeClosed({ _id: 'b', profitLoss: -20, closedAt: '2026-11-30T11:59:00Z' });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0].message).toContain('实盘今日亏损 -30.00 USD');
    expect(send.mock.calls[0][0].message).toContain('约占账户 3.0%');

    closed = [{ _id: 'a', profitLoss: -10 }, { _id: 'b', profitLoss: -20 }];
    await dailyLossAlertService.onLiveTradeClosed({ _id: 'b', profitLoss: -20 });
    expect(send).toHaveBeenCalledTimes(1);

    equity = 940;
    closed.push({ _id: 'c', profitLoss: -30 });
    await dailyLossAlertService.onLiveTradeClosed({ _id: 'c', profitLoss: -30 });
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[1][0].message).toContain('提醒线 6%');
  });

  test('small losses, profits, and a 0 setting stay silent', async () => {
    closed = [{ _id: 'a', profitLoss: -5 }];
    await dailyLossAlertService.onLiveTradeClosed({ _id: 'a', profitLoss: -5 });
    closed = [{ _id: 'a', profitLoss: 50 }];
    await dailyLossAlertService.onLiveTradeClosed({ _id: 'a', profitLoss: 50 });
    process.env.DAILY_LOSS_ALERT_PERCENT = '0';
    closed = [{ _id: 'a', profitLoss: -500 }];
    await dailyLossAlertService.onLiveTradeClosed({ _id: 'a', profitLoss: -500 });
    expect(send).not.toHaveBeenCalled();
  });
});
