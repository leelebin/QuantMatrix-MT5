// Shared helpers for Telegram text: MT5 server time, Chinese labels, money.
// Times are shown in the broker's server time zone (MT5_BROKER_TIMEZONE,
// default Europe/Athens) so they match the MT5 terminal's history tab.

const DEFAULT_BROKER_TIMEZONE = 'Europe/Athens';

function getBrokerTimeZone() {
  const configured = String(process.env.MT5_BROKER_TIMEZONE || '').trim();
  if (configured) {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: configured });
      return configured;
    } catch (_) {
      // fall through to default
    }
  }
  return DEFAULT_BROKER_TIMEZONE;
}

function toDate(value) {
  if (value === undefined || value === null || value === '') return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function getParts(date) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: getBrokerTimeZone(),
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const out = {};
  for (const part of parts) out[part.type] = part.value;
  return out;
}

// "11-30 16:32" in MT5 server time.
function formatMt5Time(value, { withYear = false, withSeconds = false } = {}) {
  const date = toDate(value);
  if (!date) return '';
  const p = getParts(date);
  const day = withYear ? `${p.year}-${p.month}-${p.day}` : `${p.month}-${p.day}`;
  return `${day} ${p.hour}:${p.minute}${withSeconds ? `:${p.second}` : ''}`;
}

// "2026-11-30" calendar date in MT5 server time.
function formatMt5Date(value) {
  const date = toDate(value);
  if (!date) return '';
  const p = getParts(date);
  return `${p.year}-${p.month}-${p.day}`;
}

// Start (as a real Date) of the MT5 server day that contains `value`.
function getMt5DayStart(value = new Date()) {
  const date = toDate(value) || new Date();
  const p = getParts(date);
  const wallAsUtc = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second));
  const offsetMs = wallAsUtc - Math.floor(date.getTime() / 1000) * 1000;
  const midnightWallAsUtc = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day));
  return new Date(midnightWallAsUtc - offsetMs);
}

function mt5TimeLine(value = new Date()) {
  return `MT5时间 ${formatMt5Time(value)}`;
}

function scopeLabel(scope) {
  return scope === 'live' ? '实盘' : '模拟';
}

const EXIT_REASON_LABELS = Object.freeze({
  TP_HIT: '止盈',
  TP: '止盈',
  TAKE_PROFIT: '止盈',
  SL_HIT: '止损',
  SL: '止损',
  STOP_LOSS: '止损',
  BE_TRIGGERED: '保本止损',
  BREAKEVEN: '保本止损',
  TRAILING_STOP: '移动止损',
  TRAILING_SL_HIT: '移动止损',
  MANUAL: '手动平仓',
  MANUAL_CLOSE: '手动平仓',
  TIME_EXIT: '到时离场',
  SESSION_END: '收盘离场',
  END_OF_DAY: '收盘离场',
  INVALIDATION: '信号失效',
  BROKER_CLOSED: '券商端平仓',
  CLOSED: '已平仓',
});

function exitReasonLabel(reason) {
  const raw = String(reason || '').trim();
  if (!raw) return '';
  const label = EXIT_REASON_LABELS[raw.toUpperCase()];
  return label ? label : raw;
}

function formatMoney(value, currency = 'USD') {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return '';
  const sign = numeric > 0 ? '+' : numeric < 0 ? '-' : '';
  return `${sign}${Math.abs(numeric).toFixed(2)} ${currency}`;
}

function formatDurationZh(ms) {
  const value = Number(ms);
  if (!Number.isFinite(value) || value < 0) return '';
  const minutes = Math.floor(value / 60000);
  if (minutes < 60) return `${minutes}分`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}小时${minutes % 60 ? `${minutes % 60}分` : ''}`;
  const days = Math.floor(hours / 24);
  return `${days}天${hours % 24 ? `${hours % 24}小时` : ''}`;
}

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function parseBooleanEnv(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const normalized = String(raw).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
  return fallback;
}

module.exports = {
  DEFAULT_BROKER_TIMEZONE,
  escapeHtml,
  exitReasonLabel,
  formatDurationZh,
  formatMoney,
  formatMt5Date,
  formatMt5Time,
  getBrokerTimeZone,
  getMt5DayStart,
  mt5TimeLine,
  parseBooleanEnv,
  scopeLabel,
};
