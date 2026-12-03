const mockCommandRouter = {
  handleUpdate: jest.fn(() => Promise.resolve({ status: 'ALLOWED' })),
};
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

jest.mock('../src/services/telegramCommandRouterService', () => mockCommandRouter);
jest.mock('../src/models/TelegramControlAudit', () => ({
  STATUS: {
    ALLOWED: 'ALLOWED',
    DENIED: 'DENIED',
    ERROR: 'ERROR',
  },
  create: jest.fn(() => Promise.resolve({ _id: 'audit-1' })),
}));
jest.mock('../src/services/tradeExecutor', () => mockTradeExecutor);
jest.mock('../src/services/riskManager', () => mockRiskManager);
jest.mock('../src/services/strategyEngine', () => mockStrategyEngine, { virtual: true });

const TelegramControlAudit = require('../src/models/TelegramControlAudit');
const tradeExecutor = require('../src/services/tradeExecutor');
const riskManager = require('../src/services/riskManager');
const strategyEngine = require('../src/services/strategyEngine');
const telegramUpdateReceiverService = require('../src/services/telegramUpdateReceiverService');

const ORIGINAL_ENV = { ...process.env };

function makeMessageUpdate(text = '/status') {
  return {
    update_id: 7001,
    message: {
      chat: { id: 100 },
      from: { id: 200, username: 'operator' },
      text,
    },
  };
}

function makeCallbackUpdate(data = 'qm:status') {
  return {
    update_id: 7002,
    callback_query: {
      id: 'callback-1',
      from: { id: 200, username: 'operator' },
      message: { chat: { id: 100 } },
      data,
    },
  };
}

describe('telegramUpdateReceiverService', () => {
  beforeEach(() => {
    process.env = { ...ORIGINAL_ENV };
    process.env.TELEGRAM_CONTROL_ENABLED = 'true';
    process.env.TELEGRAM_CONTROL_POLLING_ENABLED = 'true';
    process.env.TELEGRAM_CONTROL_MODE = 'read_only';
    process.env.TELEGRAM_CONTROL_ALLOWED_CHAT_IDS = '100';
    process.env.TELEGRAM_CONTROL_ALLOWED_USER_IDS = '200';
    process.env.TELEGRAM_TOKEN = 'dummy-token';
    process.env.TELEGRAM_CONTROL_POLL_INTERVAL_MS = '3000';
    process.env.TELEGRAM_CONTROL_MAX_UPDATES = '20';
    telegramUpdateReceiverService._resetForTests();
    jest.clearAllMocks();
  });

  afterEach(() => {
    telegramUpdateReceiverService._resetForTests();
    jest.restoreAllMocks();
  });

  afterAll(() => {
    process.env = ORIGINAL_ENV;
  });

  test('rejects updates when control is disabled and records DENIED audit', async () => {
    process.env.TELEGRAM_CONTROL_ENABLED = 'false';

    const result = await telegramUpdateReceiverService.processUpdate(makeMessageUpdate('/status'));

    expect(result).toMatchObject({
      status: 'DENIED',
      reasonCode: 'CONTROL_DISABLED',
    });
    expect(mockCommandRouter.handleUpdate).not.toHaveBeenCalled();
    expect(TelegramControlAudit.create).toHaveBeenCalledWith(expect.objectContaining({
      status: 'DENIED',
      reasonCode: 'CONTROL_DISABLED',
      command: '/status',
    }));
  });

  test('callback_query answers Telegram before routing', async () => {
    const answerSpy = jest
      .spyOn(telegramUpdateReceiverService, 'answerCallbackQuery')
      .mockResolvedValue({ ok: true });

    await telegramUpdateReceiverService.processUpdate(makeCallbackUpdate('qm:status'));

    expect(answerSpy).toHaveBeenCalledWith('callback-1', '');
    expect(mockCommandRouter.handleUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ update_id: 7002 }),
      telegramUpdateReceiverService
    );
  });

  test('start polling does not change live, paper, or SymbolCustom enablement env flags', () => {
    process.env.TRADING_ENABLED = 'true';
    process.env.PAPER_TRADING_ENABLED = 'false';
    process.env.SYMBOL_CUSTOM_PAPER_ENABLED = 'false';

    const status = telegramUpdateReceiverService.start();

    expect(status.running).toBe(true);
    expect(process.env.TRADING_ENABLED).toBe('true');
    expect(process.env.PAPER_TRADING_ENABLED).toBe('false');
    expect(process.env.SYMBOL_CUSTOM_PAPER_ENABLED).toBe('false');
  });

  test('stop polling does not change live, paper, or SymbolCustom enablement env flags', () => {
    process.env.TRADING_ENABLED = 'false';
    process.env.PAPER_TRADING_ENABLED = 'true';
    process.env.SYMBOL_CUSTOM_PAPER_ENABLED = 'false';

    telegramUpdateReceiverService.start();
    const status = telegramUpdateReceiverService.stop();

    expect(status.running).toBe(false);
    expect(process.env.TRADING_ENABLED).toBe('false');
    expect(process.env.PAPER_TRADING_ENABLED).toBe('true');
    expect(process.env.SYMBOL_CUSTOM_PAPER_ENABLED).toBe('false');
  });

  test('does not call tradeExecutor, riskManager, or strategy analysis while processing commands', async () => {
    jest.spyOn(telegramUpdateReceiverService, 'answerCallbackQuery').mockResolvedValue({ ok: true });

    await telegramUpdateReceiverService.processUpdate(makeMessageUpdate('/status'));
    await telegramUpdateReceiverService.processUpdate({ ...makeCallbackUpdate('qm:paper'), update_id: 7003 });

    expect(tradeExecutor.executeTrade).not.toHaveBeenCalled();
    expect(tradeExecutor.closePosition).not.toHaveBeenCalled();
    expect(riskManager.calculateLotSize).not.toHaveBeenCalled();
    expect(riskManager.validateTrade).not.toHaveBeenCalled();
    expect(strategyEngine.analyzeMarket).not.toHaveBeenCalled();
    expect(strategyEngine.analyzeAll).not.toHaveBeenCalled();
  });
});
