// Push the few errors that need a human to Telegram: live entries blocked by
// risk/preflight/order failure (this includes account mismatch reasons), and
// errors that keep repeating. Each alert key is sent at most once per cooldown
// so a failure that repeats every scan sends one message, not hundreds.
// MT5 disconnects are covered by runtimeHeartbeatService.

const IS_TEST_ENV = process.env.NODE_ENV === 'test' || typeof process.env.JEST_WORKER_ID !== 'undefined';
const DEFAULT_COOLDOWN_MS = 60 * 60 * 1000;
const LIVE_BLOCK_STAGES = Object.freeze(['RISK_REJECTED', 'PREFLIGHT_REJECTED', 'ORDER_FAILED']);

const lastSentAt = new Map();
let sender = null;
let clock = () => Date.now();

function getSender() {
  if (sender) return sender;
  if (IS_TEST_ENV) return null;
  return (payload) => require('./notificationHubService').enqueueTelegram(payload);
}

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function notify({ key, title, lines = [], cooldownMs = DEFAULT_COOLDOWN_MS } = {}) {
  const send = getSender();
  if (!send || !key) return false;
  const now = clock();
  const previous = lastSentAt.get(key);
  if (previous != null && now - previous < cooldownMs) return false;
  lastSentAt.set(key, now);
  const message = [`\u{26A0}\u{FE0F} <b>${escapeHtml(title)}</b>`, '', ...lines.map(escapeHtml),
    require('./telegramFormat').mt5TimeLine(new Date(now))].join('\n');
  try {
    Promise.resolve(send({
      type: 'critical_alert',
      scope: 'system',
      priority: 9,
      title,
      message,
      dedupeKey: `critical:${key}:${Math.floor(now / cooldownMs)}`,
    })).catch(() => {});
  } catch (_) {
    // Alerting must never break trading or logging.
  }
  return true;
}

// Called for every decision-audit record; only live blocks alert.
function onDecisionAudit(record = {}) {
  if (!record || record.scope !== 'live' || !LIVE_BLOCK_STAGES.includes(record.stage)) return false;
  const key = `live:${record.stage}:${record.reasonCode || 'UNKNOWN'}:${record.symbol || '-'}`;
  return notify({
    key,
    title: `实盘开单被拦: ${record.symbol || ''} ${record.stage}`,
    lines: [
      `Strategy: ${record.strategy || '-'}`,
      `Reason: ${record.reasonCode || '-'}`,
      record.reasonText ? `Detail: ${record.reasonText}` : '',
      '同一原因 1 小时内只提醒一次',
    ].filter(Boolean),
  });
}

// Called by fileLogger when one error line keeps repeating.
function onRepeatedError({ text, count, windowMinutes }) {
  const normalized = String(text || '').slice(0, 300);
  return notify({
    key: `repeat:${normalized.replace(/\d+(\.\d+)?/g, '#').slice(0, 160)}`,
    title: '同一个错误在反复出现',
    lines: [`${count} 次 / ${windowMinutes} 分钟`, normalized],
  });
}

module.exports = {
  LIVE_BLOCK_STAGES,
  notify,
  onDecisionAudit,
  onRepeatedError,
  _setSenderForTests(fn) { sender = fn; },
  _setClockForTests(fn) { clock = fn || (() => Date.now()); },
  _resetForTests() { lastSentAt.clear(); sender = null; clock = () => Date.now(); },
};
