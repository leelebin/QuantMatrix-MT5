// Display helper: MT5 candle/signal times are broker-server wall-clock labels
// serialized as "...Z". Show them together with the true UTC instant.
// Mirrors src/utils/brokerTime.js. Zone defaults to Europe/Athens (EET/EEST);
// override with localStorage.qmBrokerTimezone to match MT5_BROKER_TIMEZONE.
(function brokerTimeUi(global) {
  const DEFAULT_ZONE = 'Europe/Athens';
  const formatters = {};

  function getZone() {
    try {
      const stored = global.localStorage && global.localStorage.getItem('qmBrokerTimezone');
      if (stored && stored.trim()) return stored.trim();
    } catch (_) { /* storage unavailable */ }
    return DEFAULT_ZONE;
  }

  function zoneOffsetMs(utcMs, zone) {
    if (!formatters[zone]) {
      formatters[zone] = new Intl.DateTimeFormat('en-US', {
        timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit',
      });
    }
    const floored = Math.floor(utcMs / 1000) * 1000;
    const parts = {};
    formatters[zone].formatToParts(new Date(floored)).forEach((part) => { parts[part.type] = part.value; });
    return Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second) - floored;
  }

  function brokerLabelToUtcMs(label, zone) {
    const labelMs = Date.parse(String(label));
    if (!Number.isFinite(labelMs)) return null;
    const tz = zone || getZone();
    const first = zoneOffsetMs(labelMs, tz);
    const offsets = [first, zoneOffsetMs(labelMs - first, tz)];
    const matches = offsets
      .map((offset) => labelMs - offset)
      .filter((utcMs) => utcMs + zoneOffsetMs(utcMs, tz) === labelMs)
      .sort((a, b) => a - b);
    return matches.length ? matches[0] : labelMs - zoneOffsetMs(labelMs - first - 3 * 3600 * 1000, tz);
  }

  const pad = (value) => String(value).padStart(2, '0');
  const hm = (ms) => {
    const d = new Date(ms);
    return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate())
      + ' ' + pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes());
  };

  // "2026-08-10 18:00 (券商时间) / 15:00 UTC"
  function formatBrokerLabelWithUtc(label, zone) {
    if (label == null || label === '') return '--';
    const labelMs = Date.parse(String(label));
    if (!Number.isFinite(labelMs)) return String(label);
    const utcMs = brokerLabelToUtcMs(label, zone);
    if (utcMs == null) return String(label);
    const utc = hm(utcMs);
    const sameDay = utc.slice(0, 10) === hm(labelMs).slice(0, 10);
    return hm(labelMs) + ' (券商时间) / ' + (sameDay ? utc.slice(11) : utc) + ' UTC';
  }

  global.brokerTimeUi = { brokerLabelToUtcMs, formatBrokerLabelWithUtc, getZone };
}(typeof window !== 'undefined' ? window : globalThis));
