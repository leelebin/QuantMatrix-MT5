// MT5 bar/tick times are the broker server's wall clock, serialized by the
// bridge as if they were UTC ("broker labels"). Strategies, the candle cache
// and backtests intentionally keep using those labels. This module only
// translates between a broker label and true UTC for display, diagnostics and
// real-clock comparisons. It never rewrites candle.time.

const DEFAULT_BROKER_TIMEZONE = 'Europe/Athens'; // EET/EEST, EU DST rules
const TIME_BASIS_MT5_SERVER = 'mt5_server';

const formatterCache = new Map();

function getConfiguredBrokerTimezone(env = process.env) {
  const configured = String(env.MT5_BROKER_TIMEZONE || '').trim();
  return configured || DEFAULT_BROKER_TIMEZONE;
}

function isBrokerTimezoneConfigured(env = process.env) {
  return String(env.MT5_BROKER_TIMEZONE || '').trim() !== '';
}

function getFormatter(timeZone) {
  if (!formatterCache.has(timeZone)) {
    formatterCache.set(timeZone, new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }));
  }
  return formatterCache.get(timeZone);
}

function toTimeMs(value) {
  if (value == null || value === '') return NaN;
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number') return value;
  const unwrapped = typeof value === 'object' && value.$$date != null ? value.$$date : value;
  if (typeof unwrapped === 'number') return unwrapped;
  return Date.parse(String(unwrapped));
}

// Offset (ms) of the zone's wall clock from UTC at a true UTC instant.
function getZoneOffsetMs(utcMs, timeZone = getConfiguredBrokerTimezone()) {
  const flooredMs = Math.floor(utcMs / 1000) * 1000;
  const parts = Object.fromEntries(getFormatter(timeZone)
    .formatToParts(new Date(flooredMs))
    .map((part) => [part.type, part.value]));
  const wallAsUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );
  return wallAsUtc - flooredMs;
}

// True UTC instant -> broker label (ms). Never ambiguous.
function utcToBrokerLabelMs(utcValue, timeZone = getConfiguredBrokerTimezone()) {
  const utcMs = toTimeMs(utcValue);
  if (!Number.isFinite(utcMs)) return null;
  return utcMs + getZoneOffsetMs(utcMs, timeZone);
}

// Broker label -> true UTC instant (ms). In the autumn fall-back hour a label
// occurs twice; the earlier (summer-offset) instant is returned. A label in the
// spring-forward gap does not exist on a broker clock; it is mapped with the
// pre-transition offset.
function brokerLabelToUtcMs(labelValue, timeZone = getConfiguredBrokerTimezone()) {
  const labelMs = toTimeMs(labelValue);
  if (!Number.isFinite(labelMs)) return null;
  const firstOffset = getZoneOffsetMs(labelMs, timeZone);
  const candidates = new Set([firstOffset]);
  candidates.add(getZoneOffsetMs(labelMs - firstOffset, timeZone));
  // Probe both sides of a possible transition within +/- 3 hours.
  candidates.add(getZoneOffsetMs(labelMs - firstOffset - (3 * 3600 * 1000), timeZone));
  candidates.add(getZoneOffsetMs(labelMs - firstOffset + (3 * 3600 * 1000), timeZone));
  const exact = Array.from(candidates)
    .map((offset) => labelMs - offset)
    .filter((utcMs) => utcToBrokerLabelMs(utcMs, timeZone) === labelMs)
    .sort((left, right) => left - right);
  if (exact.length > 0) return exact[0];
  // Nonexistent wall time (spring gap): use the pre-transition offset, which
  // moves the label forward past the gap (same convention as JS Date).
  const preTransitionOffset = getZoneOffsetMs(labelMs - firstOffset - (3 * 3600 * 1000), timeZone);
  return labelMs - preTransitionOffset;
}

function brokerLabelToUtcIso(labelValue, timeZone) {
  const utcMs = brokerLabelToUtcMs(labelValue, timeZone);
  return utcMs == null ? null : new Date(utcMs).toISOString();
}

function getBrokerOffsetMsAtLabel(labelValue, timeZone) {
  const labelMs = toTimeMs(labelValue);
  const utcMs = brokerLabelToUtcMs(labelMs, timeZone);
  return utcMs == null ? null : labelMs - utcMs;
}

// Returns a copy of a candle annotated with its time basis and true UTC.
// Intended for API/display responses only; persisted and hashed candle
// objects keep their original shape.
function annotateCandleTime(candle = {}, timeZone) {
  if (!candle || typeof candle !== 'object') return candle;
  const label = candle.time ?? candle.timestamp ?? candle.date ?? null;
  return {
    ...candle,
    timeBasis: TIME_BASIS_MT5_SERVER,
    brokerTimezone: timeZone || getConfiguredBrokerTimezone(),
    utcTime: label == null ? null : brokerLabelToUtcIso(label, timeZone),
  };
}

module.exports = {
  DEFAULT_BROKER_TIMEZONE,
  TIME_BASIS_MT5_SERVER,
  annotateCandleTime,
  brokerLabelToUtcIso,
  brokerLabelToUtcMs,
  getBrokerOffsetMsAtLabel,
  getConfiguredBrokerTimezone,
  getZoneOffsetMs,
  isBrokerTimezoneConfigured,
  utcToBrokerLabelMs,
};
