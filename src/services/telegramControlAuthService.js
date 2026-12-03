const READ_ONLY_MODE = 'read_only';

function authorizeUpdate(update = {}) {
  const context = extractUpdateContext(update);
  if (process.env.TELEGRAM_CONTROL_ENABLED !== 'true') {
    return deny('CONTROL_DISABLED', context);
  }

  const allowedChatIds = parseIdList(process.env.TELEGRAM_CONTROL_ALLOWED_CHAT_IDS);
  if (!context.chatId || !allowedChatIds.has(String(context.chatId))) {
    return deny('CHAT_NOT_ALLOWED', context);
  }

  const allowedUserIds = parseIdList(process.env.TELEGRAM_CONTROL_ALLOWED_USER_IDS);
  if (!context.userId || !allowedUserIds.has(String(context.userId))) {
    return deny('USER_NOT_ALLOWED', context);
  }

  if (String(process.env.TELEGRAM_CONTROL_MODE || READ_ONLY_MODE).trim() !== READ_ONLY_MODE) {
    return deny('MODE_NOT_ALLOWED', context);
  }

  return {
    allowed: true,
    reasonCode: null,
    mode: READ_ONLY_MODE,
    ...context,
  };
}

function deny(reasonCode, context) {
  return {
    allowed: false,
    reasonCode,
    mode: String(process.env.TELEGRAM_CONTROL_MODE || READ_ONLY_MODE).trim() || READ_ONLY_MODE,
    ...context,
  };
}

function extractUpdateContext(update = {}) {
  const message = update.message || null;
  const callbackQuery = update.callback_query || null;
  const chat = message?.chat || callbackQuery?.message?.chat || {};
  const from = message?.from || callbackQuery?.from || {};
  const text = message?.text || '';
  const callbackData = callbackQuery?.data || '';

  return {
    updateId: update.update_id,
    chatId: chat.id,
    userId: from.id,
    username: from.username || '',
    command: extractCommand(text),
    callbackData,
    rawText: text,
    callbackQueryId: callbackQuery?.id || null,
  };
}

function extractCommand(text) {
  const trimmed = String(text || '').trim();
  if (!trimmed.startsWith('/')) return '';
  return trimmed.split(/\s+/)[0].split('@')[0];
}

function parseIdList(value) {
  return new Set(
    String(value || '')
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)
  );
}

function getConfigStatus() {
  return {
    enabled: process.env.TELEGRAM_CONTROL_ENABLED === 'true',
    pollingEnabled: process.env.TELEGRAM_CONTROL_POLLING_ENABLED === 'true',
    mode: String(process.env.TELEGRAM_CONTROL_MODE || READ_ONLY_MODE).trim() || READ_ONLY_MODE,
    allowedChatIdsCount: parseIdList(process.env.TELEGRAM_CONTROL_ALLOWED_CHAT_IDS).size,
    allowedUserIdsCount: parseIdList(process.env.TELEGRAM_CONTROL_ALLOWED_USER_IDS).size,
  };
}

module.exports = {
  READ_ONLY_MODE,
  authorizeUpdate,
  extractCommand,
  extractUpdateContext,
  getConfigStatus,
  parseIdList,
};
