const telegramControlAuthService = require('../src/services/telegramControlAuthService');

const ORIGINAL_ENV = { ...process.env };

function makeMessageUpdate(overrides = {}) {
  return {
    update_id: 1001,
    message: {
      chat: { id: overrides.chatId ?? 100 },
      from: { id: overrides.userId ?? 200, username: 'operator' },
      text: overrides.text || '/status',
    },
  };
}

describe('telegramControlAuthService', () => {
  beforeEach(() => {
    process.env = { ...ORIGINAL_ENV };
    process.env.TELEGRAM_CONTROL_ENABLED = 'true';
    process.env.TELEGRAM_CONTROL_MODE = 'read_only';
    process.env.TELEGRAM_CONTROL_ALLOWED_CHAT_IDS = '100';
    process.env.TELEGRAM_CONTROL_ALLOWED_USER_IDS = '200';
  });

  afterAll(() => {
    process.env = ORIGINAL_ENV;
  });

  test('rejects commands when Telegram Control is disabled', () => {
    process.env.TELEGRAM_CONTROL_ENABLED = 'false';

    const result = telegramControlAuthService.authorizeUpdate(makeMessageUpdate());

    expect(result).toMatchObject({
      allowed: false,
      reasonCode: 'CONTROL_DISABLED',
    });
  });

  test('rejects commands from chats outside the whitelist', () => {
    const result = telegramControlAuthService.authorizeUpdate(makeMessageUpdate({ chatId: 999 }));

    expect(result).toMatchObject({
      allowed: false,
      reasonCode: 'CHAT_NOT_ALLOWED',
    });
  });

  test('rejects commands from users outside the whitelist', () => {
    const result = telegramControlAuthService.authorizeUpdate(makeMessageUpdate({ userId: 999 }));

    expect(result).toMatchObject({
      allowed: false,
      reasonCode: 'USER_NOT_ALLOWED',
    });
  });

  test('rejects non-read-only control modes', () => {
    process.env.TELEGRAM_CONTROL_MODE = 'write';

    const result = telegramControlAuthService.authorizeUpdate(makeMessageUpdate());

    expect(result).toMatchObject({
      allowed: false,
      reasonCode: 'MODE_NOT_ALLOWED',
    });
  });

  test('allows whitelisted read-only commands', () => {
    const result = telegramControlAuthService.authorizeUpdate(makeMessageUpdate());

    expect(result).toMatchObject({
      allowed: true,
      mode: 'read_only',
      chatId: 100,
      userId: 200,
      command: '/status',
    });
  });
});
