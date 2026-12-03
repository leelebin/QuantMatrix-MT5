jest.mock('../src/services/notificationService', () => ({
  enabled: true,
  getStatus: jest.fn(() => ({ telegramConfigured: true })),
  sendTelegramRaw: jest.fn(() => Promise.resolve({ ok: true, result: { message_id: 1 } })),
  sendTelegram: jest.fn(() => Promise.resolve({ ok: true, result: { message_id: 1 } })),
}));

const notificationService = require('../src/services/notificationService');
const notificationHubService = require('../src/services/notificationHubService');
const tradeNotificationService = require('../src/services/tradeNotificationService');

const baseOpenedAt = '2026-05-06T10:00:00.000Z';

function openEvent(overrides = {}) {
  return {
    scope: 'paper',
    symbol: 'EURUSD',
    side: 'BUY',
    strategy: 'Momentum',
    timeframe: '1h',
    entryPrice: 1.0842,
    stopLoss: 1.0818,
    takeProfit: 1.0914,
    volume: 0.03,
    riskPercent: 0.25,
    quality: '3/3',
    reason: 'momentum confirmed with extra debug fields ignored',
    timestamp: baseOpenedAt,
    ...overrides,
  };
}

async function advanceMergeWindow() {
  await jest.advanceTimersByTimeAsync(10000);
}

describe('tradeNotificationService', () => {
  beforeEach(async () => {
    jest.useFakeTimers();
    process.env.TELEGRAM_TRADE_OPEN_MERGE_WINDOW_MS = '10000';
    process.env.NOTIFICATION_SEND_INTERVAL_MS = '0';
    process.env.MT5_BROKER_TIMEZONE = 'Europe/Athens';
    process.env.TELEGRAM_PAPER_OPEN_ENABLED = 'true';
    process.env.TELEGRAM_PAPER_STOP_MOVE_ENABLED = 'true';
    process.env.TELEGRAM_DATA_SYNC_SUCCESS_ENABLED = 'true';
    notificationService.enabled = true;
    notificationService.getStatus.mockReturnValue({ telegramConfigured: true });
    notificationService.sendTelegramRaw.mockClear();
    notificationService.sendTelegram.mockClear();
    notificationHubService._resetForTests();
    await notificationHubService._clearDeliveriesForTests();
    tradeNotificationService._resetForTests();
  });

  afterEach(() => {
    tradeNotificationService._resetForTests();
    notificationHubService._resetForTests();
    jest.useRealTimers();
    delete process.env.TELEGRAM_TRADE_OPEN_MERGE_WINDOW_MS;
    delete process.env.NOTIFICATION_SEND_INTERVAL_MS;
    delete process.env.TELEGRAM_TRADE_OPEN_IMMEDIATE;
    delete process.env.TELEGRAM_PAPER_OPEN_ENABLED;
    delete process.env.TELEGRAM_PAPER_STOP_MOVE_ENABLED;
    delete process.env.TELEGRAM_DATA_SYNC_SUCCESS_ENABLED;
  });

  test('paper open only sends PAPER OPEN after merge window', async () => {
    await tradeNotificationService.notifyTradeOpened(openEvent());

    expect(notificationService.sendTelegramRaw).not.toHaveBeenCalled();
    await advanceMergeWindow();

    expect(notificationService.sendTelegramRaw).toHaveBeenCalledTimes(1);
    const message = notificationService.sendTelegramRaw.mock.calls[0][0];
    expect(message).toContain('模拟开仓');
    expect(message).toContain('EURUSD BUY');
    expect(message).toContain('MT5时间 05-06 13:00');
  });

  test('immediate paper open sends PAPER OPEN without waiting for merge window', async () => {
    await expect(
      tradeNotificationService.notifyTradeOpened(openEvent(), { immediate: true })
    ).resolves.toEqual(expect.objectContaining({
      queued: true,
      sent: true,
      immediate: true,
      message: expect.stringContaining('模拟开仓'),
    }));

    expect(notificationService.sendTelegram).not.toHaveBeenCalled();
  });

  test('paper and live open with same key merge into one LIVE/PAPER OPEN', async () => {
    await tradeNotificationService.notifyTradeOpened(openEvent({ scope: 'paper' }));
    await tradeNotificationService.notifyTradeOpened(openEvent({
      scope: 'live',
      entryPrice: 1.08421,
      volume: 0.04,
      timestamp: '2026-05-06T10:00:05.000Z',
    }));

    await advanceMergeWindow();

    expect(notificationService.sendTelegramRaw).toHaveBeenCalledTimes(1);
    const message = notificationService.sendTelegramRaw.mock.calls[0][0];
    expect(message).toContain('实盘开仓');
    expect(message).toContain('EURUSD BUY');
    expect(message).toContain('MT5时间 05-06 13:00');
  });

  test('same symbol strategy and side with different timeframe does not merge', async () => {
    await tradeNotificationService.notifyTradeOpened(openEvent({ timeframe: '15m' }));
    await tradeNotificationService.notifyTradeOpened(openEvent({
      scope: 'live',
      timeframe: '1h',
      timestamp: '2026-05-06T10:00:05.000Z',
    }));

    await advanceMergeWindow();

    expect(notificationService.sendTelegramRaw).toHaveBeenCalledTimes(2);
    const messages = notificationService.sendTelegramRaw.mock.calls.map((call) => call[0]).join('\n---\n');
    expect(messages).toContain('EURUSD BUY');
    expect(messages).not.toContain('15m');
    expect(messages).not.toContain('1h');
  });

  test('live open only sends LIVE OPEN', async () => {
    await tradeNotificationService.notifyTradeOpened(openEvent({ scope: 'live' }));

    await advanceMergeWindow();

    expect(notificationService.sendTelegramRaw).toHaveBeenCalledTimes(1);
    expect(notificationService.sendTelegramRaw.mock.calls[0][0]).toContain('实盘开仓');
  });

  test('different symbols do not merge', async () => {
    await tradeNotificationService.notifyTradeOpened(openEvent({ symbol: 'EURUSD' }));
    await tradeNotificationService.notifyTradeOpened(openEvent({ scope: 'live', symbol: 'XAUUSD' }));

    await advanceMergeWindow();

    expect(notificationService.sendTelegramRaw).toHaveBeenCalledTimes(2);
    const messages = notificationService.sendTelegramRaw.mock.calls.map((call) => call[0]).join('\n---\n');
    expect(messages).toContain('EURUSD BUY');
    expect(messages).toContain('XAUUSD BUY');
  });

  test('different sides do not merge', async () => {
    await tradeNotificationService.notifyTradeOpened(openEvent({ side: 'BUY' }));
    await tradeNotificationService.notifyTradeOpened(openEvent({ scope: 'live', side: 'SELL' }));

    await advanceMergeWindow();

    expect(notificationService.sendTelegramRaw).toHaveBeenCalledTimes(2);
    const messages = notificationService.sendTelegramRaw.mock.calls.map((call) => call[0]).join('\n---\n');
    expect(messages).toContain('EURUSD BUY');
    expect(messages).toContain('EURUSD SELL');
  });

  test('immediate=false respects TELEGRAM_TRADE_OPEN_MERGE_WINDOW_MS', async () => {
    process.env.TELEGRAM_TRADE_OPEN_IMMEDIATE = 'false';

    await tradeNotificationService.notifyTradeOpened(openEvent({ immediate: true }));

    expect(notificationService.sendTelegramRaw).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(9999);
    expect(notificationService.sendTelegramRaw).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    expect(notificationService.sendTelegramRaw).toHaveBeenCalledTimes(1);
  });

  test('symbolCustom paper open includes custom metadata', async () => {
    await tradeNotificationService.notifyTradeOpened(openEvent({
      source: 'symbolCustom',
      symbolCustomName: 'USDJPY_JPY_MACRO_REVERSAL_V1',
      logicName: 'JPY_MACRO_REVERSAL',
      candidatePreset: 'trial-ready',
    }));

    await advanceMergeWindow();

    const message = notificationService.sendTelegramRaw.mock.calls[0][0];
    expect(message).toContain('模拟开仓');
    expect(message).toContain('EURUSD BUY');
    expect(message).toContain('MT5时间 05-06 13:00');
    expect(message).not.toContain('SymbolCustom USDJPY_JPY_MACRO_REVERSAL_V1');
    expect(message).not.toContain('Preset trial-ready');
  });

  test('close notification includes MT5 time, price range, P/L and reason', async () => {
    await tradeNotificationService.notifyTradeClosed({
      scope: 'paper',
      symbol: 'EURUSD',
      type: 'BUY',
      entryPrice: 1.08,
      exitPrice: 1.09,
      profitLoss: 12.34,
      profitPips: 100,
      realizedRMultiple: 1.5,
      exitReason: 'TP_HIT',
      openedAt: '2026-05-06T10:00:00.000Z',
      closedAt: '2026-05-06T12:10:00.000Z',
      strategy: 'Momentum',
    });

    const message = notificationService.sendTelegramRaw.mock.calls[0][0];
    expect(message).toContain('模拟平仓');
    expect(message).toContain('EURUSD BUY');
    expect(message).toContain('MT5时间 05-06 13:00 → 15:10 (2小时10分)');
    expect(message).toContain('价格 1.08 → 1.09');
    expect(message).toContain('原因 止盈');
    expect(message).toContain('盈利 +12.34 USD');
    expect(message).toContain('点数 +100');
    expect(message).toContain('R +1.5');
  });

  test('close notification shows BE_TRIGGERED when breakeven was applied before stop exit', async () => {
    await tradeNotificationService.notifyTradeClosed({
      scope: 'live',
      symbol: 'XAUUSD',
      type: 'BUY',
      entryPrice: 4324.2,
      exitPrice: 4324.69,
      exitReason: 'SL_HIT',
      openedAt: '2026-06-16T04:01:25.000Z',
      closedAt: '2026-06-17T07:29:13.000Z',
      strategy: 'XAUUSD_EMA50_PULLBACK_TREND_V1',
      managementEvents: [
        { type: 'BREAKEVEN_SET', status: 'APPLIED' },
      ],
    });

    const message = notificationService.sendTelegramRaw.mock.calls[0][0];
    expect(message).toContain('实盘平仓');
    expect(message).toContain('原因 保本止损');
    expect(message).not.toContain('原因 止损');
  });

  test('close notification preserves TP reason even if breakeven was applied', async () => {
    await tradeNotificationService.notifyTradeClosed({
      scope: 'live',
      symbol: 'XAUUSD',
      type: 'BUY',
      entryPrice: 4324.2,
      exitPrice: 4360.27,
      exitReason: 'TP_HIT',
      openedAt: '2026-06-16T04:01:25.000Z',
      closedAt: '2026-06-17T07:29:13.000Z',
      strategy: 'XAUUSD_EMA50_PULLBACK_TREND_V1',
      protectiveStopState: { phase: 'breakeven' },
    });

    const message = notificationService.sendTelegramRaw.mock.calls[0][0];
    expect(message).toContain('原因 止盈');
    expect(message).not.toContain('保本止损');
  });

  test('stop move notification supports BE, trailing, and generic SL moves', async () => {
    await tradeNotificationService.notifyStopMoved({
      scope: 'live',
      symbol: 'XAUUSD',
      strategy: 'XAUUSD_EMA50_PULLBACK_TREND_V1',
      phase: 'breakeven',
      oldSl: 4303.8,
      newSl: 4324.69,
      positionId: 'pos-1',
      managerActionId: 'action-be',
    });
    await tradeNotificationService.notifyStopMoved({
      scope: 'paper',
      symbol: 'BTCUSD',
      strategy: 'Momentum',
      phase: 'trailing',
      oldSl: 60636.1,
      newSl: 61200,
      positionId: 'pos-2',
      managerActionId: 'action-trail',
    });
    await tradeNotificationService.notifyStopMoved({
      scope: 'live',
      symbol: 'EURUSD',
      strategy: 'Breakout',
      oldSl: 1.0818,
      newSl: 1.083,
      positionId: 'pos-3',
      managerActionId: 'action-sl',
    });

    const messages = notificationService.sendTelegramRaw.mock.calls.map((call) => call[0]).join('\n---\n');
    expect(messages).toContain('实盘移到保本');
    expect(messages).toContain('策略 XAUUSD_EMA50_PULLBACK_TREND_V1');
    expect(messages).toContain('止损 4303.8 → 4324.69');
    expect(messages).toContain('模拟移动止损');
    expect(messages).toContain('BTCUSD');
    expect(messages).toContain('实盘调整止损');
    expect(messages).toContain('策略 Breakout');
  });

  test('stop move notification dedupes identical manager action', async () => {
    const payload = {
      scope: 'live',
      symbol: 'XAUUSD',
      strategy: 'Momentum',
      phase: 'breakeven',
      oldSl: 4303.8,
      newSl: 4324.69,
      positionId: 'pos-1',
      managerActionId: 'same-action',
    };

    await expect(tradeNotificationService.notifyStopMoved(payload)).resolves.toEqual(expect.objectContaining({
      queued: true,
      message: expect.stringContaining('实盘移到保本'),
    }));
    await expect(tradeNotificationService.notifyStopMoved(payload)).resolves.toEqual(expect.objectContaining({
      queued: false,
    }));

    expect(notificationService.sendTelegramRaw).toHaveBeenCalledTimes(1);
  });

  test('trade notification escapes dynamic text', async () => {
    await tradeNotificationService.notifyTradeOpened(openEvent({
      strategy: 'Momentum <script>',
    }));

    await advanceMergeWindow();

    const message = notificationService.sendTelegramRaw.mock.calls[0][0];
    expect(message).toContain('Momentum &lt;script&gt;');
    expect(message).not.toContain('Momentum <script>');
  });

  test('data sync success sends compact DATA SYNC notification', async () => {
    await tradeNotificationService.notifyDataSyncResult({
      success: true,
      fileCount: 128,
      totalBytes: 25800000,
      remotePath: 'quantmatrix-drive:QuantMatrix/backups/2026-05-06/',
    });

    expect(notificationService.sendTelegramRaw).toHaveBeenCalledTimes(1);
    const message = notificationService.sendTelegramRaw.mock.calls[0][0];
    expect(message).toContain('[DATA SYNC');
    expect(message).toContain('Files 128 | Size 24.6 MB');
    expect(message).toContain('Remote: QuantMatrix/backups/2026-05-06');
  });

  test('data sync failure sends compact DATA SYNC failed notification', async () => {
    await tradeNotificationService.notifyDataSyncResult({
      success: false,
      error: { code: 'RCLONE_VERSION_FAILED' },
    });

    expect(notificationService.sendTelegramRaw).toHaveBeenCalledTimes(1);
    const message = notificationService.sendTelegramRaw.mock.calls[0][0];
    expect(message).toContain('[DATA SYNC');
    expect(message).toContain('Error: UPLOAD_FAILED');
  });

  test('data sync disabled sends warning notification instead of failure', async () => {
    await tradeNotificationService.notifyDataSyncResult({
      success: true,
      uploadSkipped: true,
      skipReason: 'DATA_SYNC_DISABLED',
      fileCount: 49,
      totalBytes: 503633083,
    });

    expect(notificationService.sendTelegramRaw).toHaveBeenCalledTimes(1);
    const message = notificationService.sendTelegramRaw.mock.calls[0][0];
    expect(message).toContain('[DATA SYNC');
    expect(message).toContain('Local snapshot created');
    expect(message).toContain('Cloud upload: disabled');
    expect(message).toContain('Files 49 | Size');
    expect(message).not.toContain('Error: DATA_SYNC_DISABLED');
  });

  test('paper opens and paper stop moves are skipped by default, paper closes still send', async () => {
    delete process.env.TELEGRAM_PAPER_OPEN_ENABLED;
    delete process.env.TELEGRAM_PAPER_STOP_MOVE_ENABLED;

    await expect(tradeNotificationService.notifyTradeOpened(openEvent(), { immediate: true }))
      .resolves.toEqual(expect.objectContaining({ queued: false, reason: 'paper_open_disabled' }));
    await expect(tradeNotificationService.notifyStopMoved({
      scope: 'paper', symbol: 'EURUSD', strategy: 'Momentum', oldSl: 1.08, newSl: 1.081, positionId: 'p1',
    })).resolves.toEqual(expect.objectContaining({ queued: false, reason: 'paper_stop_move_disabled' }));
    await tradeNotificationService.notifyTradeClosed({
      scope: 'paper', symbol: 'EURUSD', type: 'SELL', entryPrice: 1.09, exitPrice: 1.1, profitLoss: -20,
      exitReason: 'SL_HIT', openedAt: baseOpenedAt, closedAt: '2026-05-06T11:00:00.000Z', strategy: 'Momentum',
    });

    expect(notificationService.sendTelegramRaw).toHaveBeenCalledTimes(1);
    const message = notificationService.sendTelegramRaw.mock.calls[0][0];
    expect(message).toContain('模拟平仓');
    expect(message).toContain('亏损 -20.00 USD');
    expect(message).toContain('原因 止损');
  });

  test('live open shows entry, lot, SL, TP even when paper opens are off', async () => {
    delete process.env.TELEGRAM_PAPER_OPEN_ENABLED;
    await tradeNotificationService.notifyTradeOpened(openEvent({ scope: 'live' }), { immediate: true });
    const message = notificationService.sendTelegramRaw.mock.calls[0][0];
    expect(message).toContain('实盘开仓');
    expect(message).toContain('入场 1.0842 | 手数 0.03');
    expect(message).toContain('止损 1.0818 | 止盈 1.0914');
  });

  test('Telegram disabled does not throw', async () => {
    notificationService.enabled = false;
    notificationService.getStatus.mockReturnValue({ telegramConfigured: false });

    await expect(tradeNotificationService.notifyTradeOpened(openEvent())).resolves.toEqual(expect.objectContaining({
      queued: true,
    }));
    await expect(advanceMergeWindow()).resolves.toBeUndefined();
    await expect(tradeNotificationService.notifyDataSyncResult({ success: true })).resolves.toEqual(expect.objectContaining({
      sent: false,
    }));

    expect(notificationService.sendTelegramRaw).not.toHaveBeenCalled();
  });
});
