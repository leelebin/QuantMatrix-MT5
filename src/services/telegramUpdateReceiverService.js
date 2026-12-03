const https = require('https');

const telegramControlAuthService = require('./telegramControlAuthService');
const telegramCommandRouterService = require('./telegramCommandRouterService');
const TelegramControlAudit = require('../models/TelegramControlAudit');

const DEFAULT_POLL_INTERVAL_MS = 3000;
const DEFAULT_MAX_UPDATES = 20;
const TELEGRAM_CHUNK_LIMIT = 3900;

class TelegramUpdateReceiverService {
  constructor() {
    this.running = false;
    this.timer = null;
    this.lastUpdateId = null;
    this.lastPollAt = null;
    this.lastError = null;
    this.polling = false;
  }

  start() {
    const status = telegramControlAuthService.getConfigStatus();
    if (!status.enabled) {
      this.lastError = 'CONTROL_DISABLED';
      return this.getStatus();
    }
    if (!status.pollingEnabled) {
      this.lastError = 'POLLING_DISABLED';
      return this.getStatus();
    }
    if (status.mode !== telegramControlAuthService.READ_ONLY_MODE) {
      this.lastError = 'MODE_NOT_ALLOWED';
      return this.getStatus();
    }
    if (!getTelegramToken()) {
      this.lastError = 'TELEGRAM_TOKEN_MISSING';
      return this.getStatus();
    }
    if (this.running) {
      return this.getStatus();
    }

    this.running = true;
    this.lastError = null;
    this._schedulePoll(0);
    console.log(`[TelegramControl] Long polling started (${getPollIntervalMs()}ms interval)`);
    return this.getStatus();
  }

  stop() {
    if (this.timer) {
      clearTimeout(this.timer);
    }
    this.timer = null;
    this.running = false;
    this.polling = false;
    return this.getStatus();
  }

  getStatus() {
    const config = telegramControlAuthService.getConfigStatus();
    return {
      ...config,
      running: this.running,
      lastUpdateId: this.lastUpdateId,
      lastPollAt: this.lastPollAt,
      lastError: this.lastError,
    };
  }

  async processUpdate(update = {}) {
    if (!update || update.update_id === undefined || update.update_id === null) {
      return { skipped: true, reasonCode: 'INVALID_UPDATE' };
    }
    if (this.lastUpdateId !== null && Number(update.update_id) <= Number(this.lastUpdateId)) {
      return { skipped: true, reasonCode: 'DUPLICATE_UPDATE' };
    }

    const context = telegramControlAuthService.extractUpdateContext(update);
    if (context.callbackQueryId) {
      await this._safeAnswerCallback(context.callbackQueryId, '');
    }

    const auth = telegramControlAuthService.authorizeUpdate(update);
    if (!auth.allowed) {
      await TelegramControlAudit.create({
        updateId: context.updateId,
        chatId: context.chatId,
        userId: context.userId,
        username: context.username,
        command: context.command,
        callbackData: context.callbackData,
        action: 'auth',
        status: TelegramControlAudit.STATUS.DENIED,
        reasonCode: auth.reasonCode,
        message: `Denied ${auth.reasonCode}`,
      });
      return { status: 'DENIED', reasonCode: auth.reasonCode };
    }

    return await telegramCommandRouterService.handleUpdate(update, this);
  }

  async sendMessage(chatId, text, options = {}) {
    const chunks = splitMessage(String(text || '').trim(), TELEGRAM_CHUNK_LIMIT);
    const responses = [];
    for (let index = 0; index < chunks.length; index += 1) {
      const payload = {
        chat_id: chatId,
        text: chunks[index],
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      };
      if (index === 0 && options.reply_markup) {
        payload.reply_markup = options.reply_markup;
      }
      responses.push(await this._requestTelegram('sendMessage', payload));
    }
    return responses.length === 1 ? responses[0] : responses;
  }

  async sendInlineKeyboard(chatId, text, keyboard) {
    return await this.sendMessage(chatId, text, {
      reply_markup: {
        inline_keyboard: keyboard,
      },
    });
  }

  async answerCallbackQuery(callbackQueryId, text = '') {
    return await this._requestTelegram('answerCallbackQuery', {
      callback_query_id: callbackQueryId,
      text: String(text || '').slice(0, 180),
      show_alert: false,
    });
  }

  _schedulePoll(delayMs = getPollIntervalMs()) {
    if (!this.running) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      this._pollLoop().catch((error) => {
        this.lastError = error.message;
        console.warn(`[TelegramControl] Poll loop failed: ${error.message}`);
      });
    }, Math.max(0, delayMs));

    if (typeof this.timer.unref === 'function') {
      this.timer.unref();
    }
  }

  async _pollLoop() {
    if (!this.running || this.polling) return;
    this.polling = true;
    try {
      await this._pollOnce();
    } finally {
      this.polling = false;
      if (this.running) {
        this._schedulePoll(getPollIntervalMs());
      }
    }
  }

  async _pollOnce() {
    this.lastPollAt = new Date().toISOString();
    try {
      const updates = await this._getUpdates();
      for (const update of updates) {
        if (this.lastUpdateId !== null && Number(update.update_id) <= Number(this.lastUpdateId)) {
          continue;
        }
        try {
          await this.processUpdate(update);
        } catch (error) {
          this.lastError = error.message;
          await TelegramControlAudit.create({
            updateId: update.update_id,
            action: 'process_update',
            status: TelegramControlAudit.STATUS.ERROR,
            reasonCode: 'UPDATE_PROCESS_ERROR',
            message: error.message,
          });
          console.warn(`[TelegramControl] Update ${update.update_id} failed: ${error.message}`);
        } finally {
          this.lastUpdateId = Number(update.update_id);
        }
      }
      this.lastError = null;
      return updates;
    } catch (error) {
      this.lastError = error.message;
      await TelegramControlAudit.create({
        action: 'poll',
        status: TelegramControlAudit.STATUS.ERROR,
        reasonCode: 'POLL_ERROR',
        message: error.message,
      });
      console.warn(`[TelegramControl] Poll failed: ${error.message}`);
      return [];
    }
  }

  async _getUpdates() {
    const params = new URLSearchParams({
      offset: String(this.lastUpdateId === null ? 0 : Number(this.lastUpdateId) + 1),
      timeout: '25',
      limit: String(getMaxUpdates()),
    });
    const result = await this._requestTelegram('getUpdates', null, { method: 'GET', query: params });
    return Array.isArray(result?.result) ? result.result : [];
  }

  async _safeAnswerCallback(callbackQueryId, text) {
    try {
      await this.answerCallbackQuery(callbackQueryId, text);
    } catch (error) {
      this.lastError = error.message;
      console.warn(`[TelegramControl] answerCallbackQuery failed: ${error.message}`);
    }
  }

  _requestTelegram(method, payload = null, options = {}) {
    const token = getTelegramToken();
    if (!token) {
      return Promise.reject(new Error('Telegram token is not configured'));
    }

    const requestMethod = options.method || 'POST';
    const query = options.query ? `?${options.query.toString()}` : '';
    const body = payload ? JSON.stringify(payload) : null;
    const requestOptions = {
      hostname: 'api.telegram.org',
      path: `/bot${token}/${method}${query}`,
      method: requestMethod,
      headers: {},
      timeout: 30000,
    };

    if (body) {
      requestOptions.headers['Content-Type'] = 'application/json';
      requestOptions.headers['Content-Length'] = Buffer.byteLength(body);
    }

    return new Promise((resolve, reject) => {
      const req = https.request(requestOptions, (res) => {
        let data = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => { data += chunk; });
        res.on('end', () => {
          let parsed = null;
          try {
            parsed = data ? JSON.parse(data) : null;
          } catch (_) {}

          if (res.statusCode >= 200 && res.statusCode < 300 && (!parsed || parsed.ok !== false)) {
            resolve(parsed || { ok: true });
            return;
          }

          const error = new Error(`Telegram API error: ${res.statusCode}`);
          error.statusCode = res.statusCode;
          error.responseBody = parsed?.description || data;
          reject(error);
        });
      });

      req.on('timeout', () => {
        req.destroy(new Error('Telegram request timed out'));
      });
      req.on('error', reject);
      if (body) req.write(body);
      req.end();
    });
  }

  _resetForTests() {
    if (this.timer) clearTimeout(this.timer);
    this.running = false;
    this.timer = null;
    this.lastUpdateId = null;
    this.lastPollAt = null;
    this.lastError = null;
    this.polling = false;
  }
}

function getTelegramToken() {
  return String(process.env.TELEGRAM_TOKEN || '').trim();
}

function getPollIntervalMs() {
  const value = Number(process.env.TELEGRAM_CONTROL_POLL_INTERVAL_MS);
  return Number.isFinite(value) && value >= 250 ? Math.floor(value) : DEFAULT_POLL_INTERVAL_MS;
}

function getMaxUpdates() {
  const value = Number(process.env.TELEGRAM_CONTROL_MAX_UPDATES);
  return Number.isFinite(value) && value > 0 ? Math.min(Math.floor(value), 100) : DEFAULT_MAX_UPDATES;
}

function splitMessage(message, limit) {
  const text = String(message || '').trim();
  if (!text) return [''];
  if (text.length <= limit) return [text];

  const chunks = [];
  for (let offset = 0; offset < text.length; offset += limit) {
    chunks.push(text.slice(offset, offset + limit));
  }
  return chunks;
}

const telegramUpdateReceiverService = new TelegramUpdateReceiverService();

module.exports = telegramUpdateReceiverService;
module.exports._internals = {
  getMaxUpdates,
  getPollIntervalMs,
  splitMessage,
};
