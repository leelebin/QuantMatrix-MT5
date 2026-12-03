const { telegramControlAuditDb } = require('../config/db');

const STATUS = Object.freeze({
  ALLOWED: 'ALLOWED',
  DENIED: 'DENIED',
  ERROR: 'ERROR',
});

let memoryRows = [];
let memoryId = 0;

function hasDb() {
  return telegramControlAuditDb
    && typeof telegramControlAuditDb.insert === 'function'
    && typeof telegramControlAuditDb.find === 'function';
}

function clone(row) {
  return row ? { ...row } : row;
}

function matches(row, query = {}) {
  return Object.entries(query).every(([key, expected]) => {
    if (expected && typeof expected === 'object' && !Array.isArray(expected)) {
      if (Object.prototype.hasOwnProperty.call(expected, '$in')) {
        return expected.$in.includes(row[key]);
      }
      return row[key] === expected;
    }
    return row[key] === expected;
  });
}

function sortRows(rows, sortSpec = {}) {
  const entries = Object.entries(sortSpec);
  return rows.slice().sort((a, b) => {
    for (const [key, direction] of entries) {
      const dir = direction < 0 ? -1 : 1;
      const aValue = a[key] instanceof Date ? a[key].getTime() : a[key];
      const bValue = b[key] instanceof Date ? b[key].getTime() : b[key];
      if (aValue < bValue) return -1 * dir;
      if (aValue > bValue) return 1 * dir;
    }
    return 0;
  });
}

async function memoryInsert(row) {
  const stored = { ...row, _id: row._id || `telegram-control-audit-${++memoryId}` };
  memoryRows.push(stored);
  return clone(stored);
}

async function memoryFind(query = {}, sortSpec = {}, limit = 0) {
  let rows = memoryRows.filter((row) => matches(row, query));
  if (sortSpec && Object.keys(sortSpec).length > 0) {
    rows = sortRows(rows, sortSpec);
  }
  if (limit > 0) rows = rows.slice(0, limit);
  return rows.map(clone);
}

async function dbFind(query = {}, sortSpec = {}, limit = 0) {
  if (!hasDb()) return memoryFind(query, sortSpec, limit);
  let cursor = telegramControlAuditDb.find(query);
  if (sortSpec && Object.keys(sortSpec).length > 0) cursor = cursor.sort(sortSpec);
  if (limit > 0) cursor = cursor.limit(limit);
  return await cursor;
}

const TelegramControlAudit = {
  STATUS,

  async create(entry = {}) {
    const row = {
      updateId: normalizeNullable(entry.updateId),
      chatId: normalizeNullable(entry.chatId),
      userId: normalizeNullable(entry.userId),
      username: entry.username ? String(entry.username) : '',
      command: entry.command ? String(entry.command) : '',
      callbackData: entry.callbackData ? String(entry.callbackData) : '',
      action: entry.action ? String(entry.action) : '',
      status: normalizeStatus(entry.status),
      reasonCode: entry.reasonCode ? String(entry.reasonCode) : '',
      message: entry.message ? String(entry.message).slice(0, 500) : '',
      createdAt: entry.createdAt || new Date(),
    };

    if (!hasDb()) return memoryInsert(row);
    return await telegramControlAuditDb.insert(row);
  },

  async listRecent(filters = {}) {
    const query = {};
    if (filters.status) query.status = String(filters.status).toUpperCase();
    if (filters.command) query.command = String(filters.command);
    if (filters.callbackData) query.callbackData = String(filters.callbackData);
    const limit = normalizeLimit(filters.limit, 50);
    return await dbFind(query, { createdAt: -1 }, limit);
  },

  async clearAll() {
    if (!hasDb()) {
      memoryRows = [];
      memoryId = 0;
      return 0;
    }
    return await telegramControlAuditDb.remove({}, { multi: true });
  },

  _resetForTests() {
    memoryRows = [];
    memoryId = 0;
  },
};

function normalizeStatus(value) {
  const normalized = String(value || '').toUpperCase();
  return Object.values(STATUS).includes(normalized) ? normalized : STATUS.ERROR;
}

function normalizeNullable(value) {
  if (value === undefined || value === null || value === '') return null;
  return String(value);
}

function normalizeLimit(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.min(parsed, 500);
}

module.exports = TelegramControlAudit;
