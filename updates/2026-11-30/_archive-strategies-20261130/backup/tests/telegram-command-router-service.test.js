const mockTradeExecutor = {
  executeTrade: jest.fn(),
  closePosition: jest.fn(),
};
const mockRiskManager = {
  calculateLotSize: jest.fn(),
  validateTrade: jest.fn(),
};
const mockStrategyEngine = {
  analyzeMarket: jest.fn(),
  analyzeAll: jest.fn(),
};
const mockSymbolCustomUpdate = jest.fn();

jest.mock('../src/services/mt5Service', () => ({
  getScopedService: jest.fn((scope) => ({
    getPublicConnectionConfig: jest.fn(() => ({
      login: scope === 'live' ? 'live-login' : 'paper-login',
      server: `${scope}-server`,
      pathConfigured: true,
    })),
    isConnected: jest.fn(() => scope === 'paper'),
  })),
}));

jest.mock('../src/services/paperTradingService', () => ({
  getStatus: jest.fn(() => Promise.resolve({
    running: true,
    openPositions: 2,
    todayTrades: 3,
    account: {
      balance: 10000,
      equity: 10025,
      currency: 'USD',
    },
    allTimeStats: {
      totalTrades: 12,
      totalProfit: 225,
    },
  })),
}));

jest.mock('../src/services/symbolCustomPaperRuntimeService', () => ({
  getStatus: jest.fn(() => ({
    enabled: true,
    running: true,
    lastScanAt: '2026-05-22T00:00:00.000Z',
    activePaperCustoms: 1,
    lastSignalCount: 0,
    lastError: '',
  })),
}));

jest.mock('../src/services/notificationHubService', () => ({
  getStatus: jest.fn(() => Promise.resolve({
    telegramConfigured: true,
    queueLength: 1,
    sending: false,
    started: true,
    recentSent: 5,
    recentFailed: 0,
    backoffUntil: null,
    rateLimitMs: 1000,
  })),
  listRecentDeliveries: jest.fn(() => Promise.resolve([
    {
      createdAt: '2026-05-22T01:00:00.000Z',
      sentAt: '2026-05-22T01:00:01.000Z',
      status: 'SENT',
      type: 'remote_access',
      scope: 'system',
      title: 'Remote access',
      message: 'full message includes secret-password',
      lastError: '',
    },
  ])),
  enqueueTelegram: jest.fn(() => Promise.resolve({ queued: 1 })),
}));

jest.mock('../src/services/runtimeHeartbeatService', () => ({
  getStatus: jest.fn(() => ({
    enabled: true,
    running: true,
    lastHeartbeatAt: '2026-05-22T02:00:00.000Z',
    activeAlerts: [{ code: 'SERVER_STARTED' }],
    summaryIntervalMinutes: 360,
  })),
}));

jest.mock('../src/services/dailyReportService', () => ({
  generatePreview: jest.fn(() => Promise.resolve('<b>Daily Report Preview</b>\nPAPER Summary\nNo official send.')),
}));

jest.mock('../src/services/symbolCustomSafetyAuditService', () => ({
  runSymbolCustomPhase1SafetyAudit: jest.fn(() => Promise.resolve({
    summary: { pass: 3, warn: 1, fail: 0 },
    checks: [{ status: 'WARN', name: 'Read-only warning', message: 'Review runtime settings' }],
  })),
}));

jest.mock('../src/models/SymbolCustom', () => ({
  findByName: jest.fn(() => Promise.resolve({
    symbolCustomName: 'USDJPY_JPY_MACRO_REVERSAL_V1',
    symbol: 'USDJPY',
    logicName: 'USDJPY_JPY_MACRO_REVERSAL_V1',
    status: 'paper_trial_ready',
    paperEnabled: true,
    liveEnabled: false,
    candidatePreset: 'paper-only-trial',
    parameters: {
      enableBuy: true,
      enableSell: true,
      allowedUtcHours: '0,1,2',
      blockedUtcHours: '21,22',
      cooldownBarsAfterAnyExit: 4,
      cooldownBarsAfterSL: 8,
      maxDailyLosses: 2,
      maxDailyTrades: 3,
    },
  })),
  findBySymbol: jest.fn(() => Promise.resolve([])),
  update: mockSymbolCustomUpdate,
}));

jest.mock('../src/models/TelegramControlAudit', () => ({
  STATUS: {
    ALLOWED: 'ALLOWED',
    DENIED: 'DENIED',
    ERROR: 'ERROR',
  },
  create: jest.fn(() => Promise.resolve({ _id: 'audit-1' })),
}));

jest.mock('../src/symbolCustom/logics/UsdjpyJpyMacroReversalV1', () => ({
  CANDIDATE_PRESET: 'paper-only-trial',
  USDJPY_JPY_MACRO_REVERSAL_V1: 'USDJPY_JPY_MACRO_REVERSAL_V1',
}));

jest.mock('../src/services/tradeExecutor', () => mockTradeExecutor);
jest.mock('../src/services/riskManager', () => mockRiskManager);
jest.mock('../src/services/strategyEngine', () => mockStrategyEngine, { virtual: true });

const notificationHubService = require('../src/services/notificationHubService');
const dailyReportService = require('../src/services/dailyReportService');
const TelegramControlAudit = require('../src/models/TelegramControlAudit');
const tradeExecutor = require('../src/services/tradeExecutor');
const riskManager = require('../src/services/riskManager');
const strategyEngine = require('../src/services/strategyEngine');
const telegramCommandRouterService = require('../src/services/telegramCommandRouterService');

function makeMessageUpdate(text = '/status') {
  return {
    update_id: 5001,
    message: {
      chat: { id: 100 },
      from: { id: 200, username: 'operator' },
      text,
    },
  };
}

function makeCallbackUpdate(data = 'qm:status') {
  return {
    update_id: 5002,
    callback_query: {
      id: 'callback-1',
      from: { id: 200, username: 'operator' },
      message: { chat: { id: 100 } },
      data,
    },
  };
}

describe('telegramCommandRouterService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.TRADING_ENABLED = 'false';
    process.env.PAPER_TRADING_ENABLED = 'false';
    process.env.SYMBOL_CUSTOM_PAPER_ENABLED = 'false';
  });

  test('authorized /status builds a read-only system status response', async () => {
    const result = await telegramCommandRouterService.testCommand('/status');

    expect(result.text).toContain('<b>System Status</b>');
    expect(result.text).toContain('MT5 live');
    expect(result.text).toContain('PAPER_TRADING_ENABLED');
  });

  test('/menu returns the inline keyboard control panel', async () => {
    const result = await telegramCommandRouterService.testCommand('/menu');

    expect(result.text).toContain('QuantMatrix Control Panel');
    expect(result.keyboard).toEqual(expect.arrayContaining([
      expect.arrayContaining([
        expect.objectContaining({ text: 'System Status', callback_data: 'qm:status' }),
        expect.objectContaining({ text: 'Paper Status', callback_data: 'qm:paper' }),
      ]),
    ]));
  });

  test('callback qm:status maps to the status handler', async () => {
    const client = {
      sendMessage: jest.fn(() => Promise.resolve({ ok: true })),
      sendInlineKeyboard: jest.fn(() => Promise.resolve({ ok: true })),
    };

    const result = await telegramCommandRouterService.handleUpdate(makeCallbackUpdate('qm:status'), client);

    expect(result).toMatchObject({
      status: 'ALLOWED',
      command: '/status',
      callbackData: 'qm:status',
    });
    expect(client.sendMessage).toHaveBeenCalledWith(100, expect.stringContaining('<b>System Status</b>'));
  });

  test('/deliveries does not include full delivery messages', async () => {
    const result = await telegramCommandRouterService.testCommand('/deliveries');

    expect(result.text).toContain('Remote access');
    expect(result.text).not.toContain('full message includes secret-password');
    expect(result.text).not.toContain('secret-password');
  });

  test('/usdjpy_status does not expose environment secrets', async () => {
    process.env.TELEGRAM_TOKEN = 'secret-token-value';
    process.env.TELEGRAM_CHAT_ID = 'secret-chat-id';

    const result = await telegramCommandRouterService.testCommand('/usdjpy_status');

    expect(result.text).toContain('USDJPY_JPY_MACRO_REVERSAL_V1');
    expect(result.text).toContain('live scope: BLOCKED');
    expect(result.text).not.toContain('secret-token-value');
    expect(result.text).not.toContain('secret-chat-id');
  });

  test('/report_preview does not enqueue or send the official daily report', async () => {
    const result = await telegramCommandRouterService.testCommand('/report_preview');

    expect(result.text).toContain('Daily Report Preview');
    expect(dailyReportService.generatePreview).toHaveBeenCalled();
    expect(notificationHubService.enqueueTelegram).not.toHaveBeenCalled();
  });

  test('records ALLOWED audit for handled commands', async () => {
    const client = {
      sendMessage: jest.fn(() => Promise.resolve({ ok: true })),
      sendInlineKeyboard: jest.fn(() => Promise.resolve({ ok: true })),
    };

    await telegramCommandRouterService.handleUpdate(makeMessageUpdate('/status'), client);

    expect(TelegramControlAudit.create).toHaveBeenCalledWith(expect.objectContaining({
      command: '/status',
      action: '/status',
      status: 'ALLOWED',
    }));
  });

  test('records ERROR audit when a command reply fails', async () => {
    const client = {
      sendMessage: jest.fn(() => Promise.reject(new Error('send failed'))),
      sendInlineKeyboard: jest.fn(() => Promise.resolve({ ok: true })),
    };

    const result = await telegramCommandRouterService.handleUpdate(makeMessageUpdate('/status'), client);

    expect(result.status).toBe('ERROR');
    expect(TelegramControlAudit.create).toHaveBeenCalledWith(expect.objectContaining({
      command: '/status',
      status: 'ERROR',
      reasonCode: 'COMMAND_ERROR',
    }));
  });

  test('does not call tradeExecutor, riskManager, strategies, or SymbolCustom mutation paths', async () => {
    await telegramCommandRouterService.testCommand('/status');
    await telegramCommandRouterService.testCommand('/paper_status');
    await telegramCommandRouterService.testCommand('/symbolcustom_status');
    await telegramCommandRouterService.testCommand('/usdjpy_status');
    await telegramCommandRouterService.testCommand('/safety_audit');
    await telegramCommandRouterService.testCommand('/report_preview');

    expect(tradeExecutor.executeTrade).not.toHaveBeenCalled();
    expect(tradeExecutor.closePosition).not.toHaveBeenCalled();
    expect(riskManager.calculateLotSize).not.toHaveBeenCalled();
    expect(riskManager.validateTrade).not.toHaveBeenCalled();
    expect(strategyEngine.analyzeMarket).not.toHaveBeenCalled();
    expect(strategyEngine.analyzeAll).not.toHaveBeenCalled();
    expect(mockSymbolCustomUpdate).not.toHaveBeenCalled();
  });
});
