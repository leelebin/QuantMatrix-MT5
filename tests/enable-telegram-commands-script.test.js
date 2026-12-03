const { applyChanges, planChanges, readEnv } = require('../scripts/enable-telegram-commands');

describe('enable-telegram-commands script', () => {
  test('adds missing keys using the chat id, keeps other lines and CRLF', () => {
    const text = 'TELEGRAM_TOKEN=abc\r\nTELEGRAM_CHAT_ID=12345\r\nTELEGRAM_CONTROL_ENABLED=false\r\n';
    const changes = planChanges(readEnv(text));
    const out = applyChanges(text, changes);
    expect(out).toContain('TELEGRAM_TOKEN=abc\r\n');
    expect(out).toContain('TELEGRAM_CONTROL_ENABLED=true\r\n');
    expect(out).toContain('TELEGRAM_CONTROL_ALLOWED_CHAT_IDS=12345\r\n');
    expect(out).toContain('TELEGRAM_CONTROL_ALLOWED_USER_IDS=12345\r\n');
    expect(out).not.toMatch(/[^\r]\n/);
  });

  test('leaves existing allow-lists alone and refuses without a token', () => {
    const text = 'TELEGRAM_TOKEN=a\nTELEGRAM_CHAT_ID=1\nTELEGRAM_CONTROL_ENABLED=true\nTELEGRAM_CONTROL_POLLING_ENABLED=true\nTELEGRAM_CONTROL_MODE=read_only\nTELEGRAM_CONTROL_ALLOWED_CHAT_IDS=9\nTELEGRAM_CONTROL_ALLOWED_USER_IDS=9\n';
    expect(planChanges(readEnv(text))).toEqual([]);
    expect(() => planChanges(readEnv('TELEGRAM_CHAT_ID=1\n'))).toThrow('TELEGRAM_TOKEN');
  });
});
