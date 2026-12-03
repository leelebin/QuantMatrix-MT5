const mockTradeExecutor = { executeTrade: jest.fn(), closePosition: jest.fn() };
const mockRiskManager = { calculateLotSize: jest.fn(), validateTrade: jest.fn() };

jest.mock('../src/services/mt5Service', () => ({
  getScopedService: jest.fn((scope) => ({
    isConnected: jest.fn(() => scope === 'paper'),
  })),
}));

jest.mock('../src/services/paperTradingService', () => ({
  getStatus: jest.fn(() => Promise.resolve({ running: true, account: { equity: 10025 } })),
}));

jest.mock('../src/services/symbolCustomPaperRuntimeService', () => ({
  getStatus: jest.fn(() => ({ enabled: true, running: true })),
}));

jest.mock('../src/services/runtimeHeartbeatService', () => ({
  getStatus: jest.fn(() => ({
    activeAlerts: [
      { code: 'MT5_LIVE_DISCONNECTED', title: 'MT5 live disconnected', sent: true },
      { code: 'MEMORY_HIGH', title: 'Memory high', sent: false },
    ],
  })),
}));

jest.mock('../src/services/dailyReportService', () => ({
  generatePreview: jest.fn(() => Promise.resolve('每日报告 preview')),
  generateAndSendReport: jest.fn(),
}));

jest.mock('../src/models/TelegramControlAudit', () => ({
  STATUS: { ALLOWED: 'ALLOWED', DENIED: 'DENIED', ERROR: 'ERROR' },
  create: jest.fn(() => Promise.resolve({ _id: 'audit-1' })),
}));

jest.mock('../src/services/tradeExecutor', () => mockTradeExecutor);
jest.mock('../src/services/riskManager', () => mockRiskManager);

const dailyReportService = require('../src/services/dailyReportService');
const TelegramControlAudit = require('../src/models/TelegramControlAudit');
const telegramCommandRouterService = require('../src/services/telegramCommandRouterService');

function makeMessageUpdate(text = '/status') {
  return { update_id: 5001, message: { chat: { id: 100 }, from: { id: 200, username: 'operator' }, text } };
}

function makeCallbackUpdate(data = 'qm:status') {
  return {
    update_id: 5002,
    callback_query: { id: 'callback-1', from: { id: 200 }, message: { chat: { id: 100 } }, data },
  };
}

describe('telegramCommandRouterService', () => {
  const pause = jest.fn(() => ({ wasEnabled: true }));

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.TRADING_ENABLED = 'true';
    process.env.ALLOW_LIVE_TRADING = 'true';
    telegramCommandRouterService._setDependenciesForTests({
      pauseLiveEntriesFn: pause,
      accountInfoFn: async () => ({ login: 44938841, equity: 1000, currency: 'USD' }),
      positionsFn: async () => ({
        live: [{ symbol: 'US30', type: 'BUY', lotSize: 0.1, entryPrice: 44210.5, currentSl: 44150, currentTp: 44300, unrealizedPl: 12 }],
        paper: [],
      }),
    });
  });

  afterEach(() => {
    telegramCommandRouterService._setDependenciesForTests();
    delete process.env.TRADING_ENABLED;
    delete process.env.ALLOW_LIVE_TRADING;
  });

  test('/status shows live entry state, account and only reported alerts', async () => {
    const { text } = await telegramCommandRouterService.testCommand('/status');
    expect(text).toContain('实盘自动开仓: ▶️ 开启');
    expect(text).toContain('#44938841 净值 1000 USD');
    expect(text).toContain('MT5 live disconnected');
    expect(text).not.toContain('Memory high');
  });

  test('/positions lists live and paper positions', async () => {
    const { text } = await telegramCommandRouterService.testCommand('/positions');
    expect(text).toContain('<b>实盘</b> 1 笔');
    expect(text).toContain('US30 BUY 0.1手 @44210.5 止损 44150 止盈 44300 浮动 +12.00 USD');
    expect(text).toContain('<b>模拟</b> 0 笔');
  });

  test('/today shows the report preview without sending the official report', async () => {
    const { text } = await telegramCommandRouterService.testCommand('/today');
    expect(text).toContain('每日报告');
    expect(dailyReportService.generateAndSendReport).not.toHaveBeenCalled();
  });

  test('/stop only asks for confirmation; the button press pauses live entries', async () => {
    const prompt = await telegramCommandRouterService.testCommand('/stop');
    expect(prompt.keyboard[0][0].callback_data).toBe('qm:stop_confirm');
    expect(pause).not.toHaveBeenCalled();

    // Typing the confirm command does not bypass the button.
    const client = { sendMessage: jest.fn(async () => ({})), sendInlineKeyboard: jest.fn(async () => ({})) };
    await telegramCommandRouterService.handleUpdate(makeMessageUpdate('/stop_confirm'), client);
    expect(pause).not.toHaveBeenCalled();

    await telegramCommandRouterService.handleUpdate(makeCallbackUpdate('qm:stop_confirm'), client);
    expect(pause).toHaveBeenCalledTimes(1);
    expect(client.sendMessage.mock.calls.at(-1)[1]).toContain('已停止实盘自动开仓');
  });

  test('cancel leaves trading untouched', async () => {
    const client = { sendMessage: jest.fn(async () => ({})), sendInlineKeyboard: jest.fn(async () => ({})) };
    await telegramCommandRouterService.handleUpdate(makeCallbackUpdate('qm:stop_cancel'), client);
    expect(pause).not.toHaveBeenCalled();
  });

  test('records ALLOWED audit for handled commands and ERROR when reply fails', async () => {
    const ok = { sendMessage: jest.fn(async () => ({})), sendInlineKeyboard: jest.fn(async () => ({})) };
    await telegramCommandRouterService.handleUpdate(makeMessageUpdate('/status'), ok);
    expect(TelegramControlAudit.create).toHaveBeenCalledWith(expect.objectContaining({ command: '/status', status: 'ALLOWED' }));

    const failing = { sendMessage: jest.fn(() => Promise.reject(new Error('send failed'))), sendInlineKeyboard: jest.fn() };
    const result = await telegramCommandRouterService.handleUpdate(makeMessageUpdate('/status'), failing);
    expect(result.status).toBe('ERROR');
  });

  test('no command opens trades or touches risk sizing', async () => {
    for (const command of ['/start', '/help', '/menu', '/status', '/positions', '/today', '/stop', '/bogus']) {
      await telegramCommandRouterService.testCommand(command);
    }
    expect(mockTradeExecutor.executeTrade).not.toHaveBeenCalled();
    expect(mockTradeExecutor.closePosition).not.toHaveBeenCalled();
    expect(mockRiskManager.calculateLotSize).not.toHaveBeenCalled();
  });
});
