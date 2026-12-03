const fs = require('fs');
const path = require('path');

const LOG_DIR = path.resolve(process.cwd(), 'logs');
const MAX_FILE_BYTES = 5 * 1024 * 1024; // 5 MB
const MAX_ROTATIONS = 5;
// Unit/integration tests must never append to or rotate runtime evidence logs.
const IS_TEST_ENV = process.env.NODE_ENV === 'test' || typeof process.env.JEST_WORKER_ID !== 'undefined';

let initialized = false;

// Repeat suppression: the same message (digits ignored) is written once per
// window; later copies are counted and summarised as one "[REPEAT]" line.
// A runtime error that fires every scan used to add ~1,400 identical lines a
// day and buried everything else in error.log.
const REPEAT_WINDOW_MS = 15 * 60 * 1000;
const REPEAT_ALERT_THRESHOLD = 20;
const MAX_TRACKED_KEYS = 500;

function normalizeRepeatKey(text) {
  return String(text || '').replace(/\d+(\.\d+)?/g, '#').slice(0, 400);
}

function createRepeatFilter({ windowMs = REPEAT_WINDOW_MS, alertThreshold = REPEAT_ALERT_THRESHOLD, onAlert = null } = {}) {
  const entries = new Map();

  function summaryLine(entry, nowIso) {
    const minutes = Math.max(1, Math.round((entry.lastAt - entry.firstAt) / 60000));
    return `${nowIso} [REPEAT] x${entry.suppressed} more in ${minutes}m: ${entry.sample}`;
  }

  // Returns the lines that should actually be written for this message.
  function accept(body, nowMs = Date.now()) {
    const key = normalizeRepeatKey(body);
    const nowIso = new Date(nowMs).toISOString();
    const entry = entries.get(key);
    if (entry && nowMs - entry.firstAt < windowMs) {
      entry.suppressed += 1;
      entry.lastAt = nowMs;
      if (!entry.alerted && onAlert && entry.suppressed + 1 >= alertThreshold) {
        entry.alerted = true;
        try { onAlert({ text: body, count: entry.suppressed + 1, windowMinutes: Math.round(windowMs / 60000) }); } catch (_) {}
      }
      return [];
    }
    const lines = [];
    if (entry && entry.suppressed > 0) lines.push(summaryLine(entry, nowIso));
    if (!entry && entries.size >= MAX_TRACKED_KEYS) {
      const oldestKey = entries.keys().next().value;
      entries.delete(oldestKey);
    }
    entries.delete(key);
    entries.set(key, { firstAt: nowMs, lastAt: nowMs, suppressed: 0, sample: body, alerted: false });
    lines.push(`${nowIso} ${body}`);
    return lines;
  }

  // Emits summaries for windows that closed without a new copy arriving.
  function flush(nowMs = Date.now()) {
    const lines = [];
    const nowIso = new Date(nowMs).toISOString();
    for (const [key, entry] of entries) {
      if (nowMs - entry.firstAt < windowMs) continue;
      if (entry.suppressed > 0) lines.push(summaryLine(entry, nowIso));
      entries.delete(key);
    }
    return lines;
  }

  return { accept, flush };
}

function notifyRepeatedError(details) {
  try {
    require('./criticalAlertService').onRepeatedError(details);
  } catch (_) {}
}

const repeatFilters = {
  'system.log': createRepeatFilter(),
  'error.log': createRepeatFilter({ onAlert: notifyRepeatedError }),
};

function writeFiltered(fileName, body) {
  const filter = repeatFilters[fileName];
  if (!filter) {
    writeLine(fileName, `${new Date().toISOString()} ${body}`);
    return;
  }
  for (const line of filter.accept(body)) writeLine(fileName, line);
}

function flushRepeats() {
  for (const [fileName, filter] of Object.entries(repeatFilters)) {
    for (const line of filter.flush()) writeLine(fileName, line);
  }
}

function ensureDir() {
  if (!fs.existsSync(LOG_DIR)) {
    fs.mkdirSync(LOG_DIR, { recursive: true });
  }
}

function rotateIfNeeded(filePath) {
  try {
    if (!fs.existsSync(filePath)) return;
    const stats = fs.statSync(filePath);
    if (stats.size < MAX_FILE_BYTES) return;

    // Cascade rotate: .N -> .N+1 (drop oldest)
    for (let i = MAX_ROTATIONS - 1; i >= 1; i--) {
      const src = `${filePath}.${i}`;
      const dst = `${filePath}.${i + 1}`;
      if (fs.existsSync(src)) {
        try {
          fs.renameSync(src, dst);
        } catch (_) {}
      }
    }
    try {
      fs.renameSync(filePath, `${filePath}.1`);
    } catch (_) {}
  } catch (_) {
    // Rotation failures should never crash the process
  }
}

function writeLine(fileName, line) {
  if (IS_TEST_ENV) return;
  try {
    ensureDir();
    const filePath = path.join(LOG_DIR, fileName);
    rotateIfNeeded(filePath);
    fs.appendFileSync(filePath, line.endsWith('\n') ? line : line + '\n');
  } catch (_) {
    // Never throw from logging
  }
}

function fmtPayload(payload) {
  if (payload == null) return '';
  if (typeof payload === 'string') return payload;
  try {
    return JSON.stringify(payload);
  } catch (_) {
    return String(payload);
  }
}

function system(message, payload) {
  writeFiltered('system.log', `[SYS] ${message} ${fmtPayload(payload)}`.trim());
}

function error(message, payload) {
  const body = `[ERR] ${message} ${fmtPayload(payload)}`.trim();
  writeFiltered('error.log', body);
  writeFiltered('system.log', body);
}

function signalAudit(record) {
  const line = `${new Date().toISOString()} ${fmtPayload(record)}`;
  writeLine('signal_audit.log', line);
}

function executionAudit(record) {
  const line = `${new Date().toISOString()} ${fmtPayload(record)}`;
  writeLine('execution_audit.log', line);
}

// Install console.log/error mirroring once. Keeps console working.
function install() {
  if (IS_TEST_ENV) return;
  if (initialized) return;
  initialized = true;
  ensureDir();

  const origLog = console.log.bind(console);
  const origWarn = console.warn.bind(console);
  const origError = console.error.bind(console);

  const mirror = (level, origFn) => (...args) => {
    try {
      const body =
        `[${level}] ` +
        args
          .map((a) => (typeof a === 'string' ? a : fmtPayload(a)))
          .join(' ');
      writeFiltered('system.log', body);
      if (level === 'ERROR') writeFiltered('error.log', body);
    } catch (_) {}
    origFn(...args);
  };

  const flushTimer = setInterval(flushRepeats, 5 * 60 * 1000);
  if (typeof flushTimer.unref === 'function') flushTimer.unref();

  console.log = mirror('LOG', origLog);
  console.warn = mirror('WARN', origWarn);
  console.error = mirror('ERROR', origError);
}

module.exports = {
  install,
  system,
  error,
  signalAudit,
  executionAudit,
  LOG_DIR,
  _internals: { createRepeatFilter, normalizeRepeatKey },
};
