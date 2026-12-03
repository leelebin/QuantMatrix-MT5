const crypto = require('crypto');

const DATA_POLICY_STRICT = 'strict';
const TIME_CONTRACT = Object.freeze({
  version: 'canonical_epoch_utc_v2',
  canonicalTimezone: 'UTC',
  sourceEpochPreserved: true,
});
const US_INDEX_MARKET_CALENDAR_VERSION = 'us_index_cfd_exceptions_v2';
const PRECIOUS_METALS_MARKET_CALENDAR_VERSION = 'precious_metals_cfd_exceptions_v1';
const ENERGY_MARKET_CALENDAR_VERSION = 'energy_cfd_exceptions_v1';
const US_INDEX_SYMBOL_PATTERNS = Object.freeze([
  /(^|[^A-Z0-9])(US30|DJ30|WS30)([^A-Z0-9]|$)/,
  /(^|[^A-Z0-9])(NAS100|USTEC|US100)([^A-Z0-9]|$)/,
  /(^|[^A-Z0-9])(SPX500|US500)([^A-Z0-9]|$)/,
]);
const PRECIOUS_METALS_SYMBOL_PATTERNS = Object.freeze([
  /(^|[^A-Z0-9])(XAUUSD|GOLD)([^A-Z0-9]|$)/,
  /(^|[^A-Z0-9])(XAGUSD|SILVER)([^A-Z0-9]|$)/,
]);
const ENERGY_SYMBOL_PATTERNS = Object.freeze([
  /(^|[^A-Z0-9])(XTIUSD|WTI|USOIL)([^A-Z0-9]|$)/,
  /(^|[^A-Z0-9])(XBRUSD|BRENT|UKOIL)([^A-Z0-9]|$)/,
]);

function toTimeMs(value) {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value < 10_000_000_000 ? value * 1000 : value;
  }
  const parsed = new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : null;
}

function getTimeframeMs(timeframe) {
  const match = String(timeframe || '').trim().toLowerCase().match(/^(\d+)(m|h|d|w)$/);
  if (!match) return 60 * 60 * 1000;
  const amount = Number(match[1]);
  return amount * ({ m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 }[match[2]]);
}

function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function sha256(value) {
  const payload = Buffer.isBuffer(value)
    ? value
    : (typeof value === 'string' ? value : stableStringify(value));
  return crypto.createHash('sha256').update(payload).digest('hex');
}

function getWeekStartMs(timeMs) {
  const date = new Date(timeMs);
  const day = date.getUTCDay();
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - day);
}

function toDateKey(year, monthIndex, day) {
  return `${year}-${String(monthIndex + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function getNthWeekdayDateKey(year, monthIndex, weekday, occurrence) {
  const firstWeekday = new Date(Date.UTC(year, monthIndex, 1)).getUTCDay();
  const day = 1 + ((weekday - firstWeekday + 7) % 7) + ((occurrence - 1) * 7);
  return toDateKey(year, monthIndex, day);
}

function getLastWeekdayDateKey(year, monthIndex, weekday) {
  const lastDay = new Date(Date.UTC(year, monthIndex + 1, 0));
  const day = lastDay.getUTCDate() - ((lastDay.getUTCDay() - weekday + 7) % 7);
  return toDateKey(year, monthIndex, day);
}

function addDaysToDateKey(dateKey, days) {
  const date = new Date(`${dateKey}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function getGregorianEasterDateKey(year) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = ((19 * a) + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + (2 * e) + (2 * i) - h - k) % 7;
  const m = Math.floor((a + (11 * h) + (22 * l)) / 451);
  const month = Math.floor((h + l - (7 * m) + 114) / 31);
  const day = ((h + l - (7 * m) + 114) % 31) + 1;
  return toDateKey(year, month - 1, day);
}

function addObservedDate(exceptionDates, dateKey) {
  exceptionDates.add(dateKey);
  const date = new Date(`${dateKey}T00:00:00.000Z`);
  if (date.getUTCDay() === 6) exceptionDates.add(addDaysToDateKey(dateKey, -1));
  if (date.getUTCDay() === 0) exceptionDates.add(addDaysToDateKey(dateKey, 1));
}

function getNewYorkDateKey(timeMs) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(timeMs));
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function resolveMarketCalendarProfile(symbol) {
  const normalized = String(symbol || '').trim().toUpperCase();
  if (!normalized) return null;
  if (US_INDEX_SYMBOL_PATTERNS.some((pattern) => pattern.test(normalized))) return 'us_index_cfd';
  if (PRECIOUS_METALS_SYMBOL_PATTERNS.some((pattern) => pattern.test(normalized))) return 'precious_metals_cfd';
  if (ENERGY_SYMBOL_PATTERNS.some((pattern) => pattern.test(normalized))) return 'energy_cfd';
  return null;
}

function getMarketCalendarVersion(profile) {
  if (!profile) return null;
  if (profile === 'precious_metals_cfd') return PRECIOUS_METALS_MARKET_CALENDAR_VERSION;
  if (profile === 'energy_cfd') return ENERGY_MARKET_CALENDAR_VERSION;
  return US_INDEX_MARKET_CALENDAR_VERSION;
}

function getUsIndexExceptionDates(year) {
  const thanksgiving = getNthWeekdayDateKey(year, 10, 4, 4);
  const dates = new Set([
    getNthWeekdayDateKey(year, 0, 1, 3),
    getNthWeekdayDateKey(year, 1, 1, 3),
    addDaysToDateKey(getGregorianEasterDateKey(year), -2),
    getLastWeekdayDateKey(year, 4, 1),
    getNthWeekdayDateKey(year, 8, 1, 1),
    thanksgiving,
    addDaysToDateKey(thanksgiving, 1),
    toDateKey(year, 11, 24),
    toDateKey(year, 11, 31),
  ]);
  // NYSE/CME early close on July 3 when Independence Day falls Tue-Fri.
  const independenceDayWeekday = new Date(Date.UTC(year, 6, 4)).getUTCDay();
  if (independenceDayWeekday >= 2 && independenceDayWeekday <= 5) dates.add(toDateKey(year, 6, 3));
  [
    toDateKey(year, 0, 1),
    toDateKey(year, 5, 19),
    toDateKey(year, 6, 4),
    toDateKey(year, 11, 25),
  ].forEach((dateKey) => addObservedDate(dates, dateKey));
  return dates;
}

function getRangeNewYorkDateKeys(range) {
  if (!range || !Number.isFinite(range.fromMs) || !Number.isFinite(range.toMs)) return [];
  const dateKeys = new Set();
  const stepMs = 6 * 60 * 60 * 1000;
  for (let cursor = range.fromMs; cursor < range.toMs; cursor += stepMs) {
    dateKeys.add(getNewYorkDateKey(cursor));
  }
  dateKeys.add(getNewYorkDateKey(Math.max(range.fromMs, range.toMs - 1)));
  return Array.from(dateKeys).sort();
}

function getMarketExceptionDateSet(dateKeys = [], profile = null) {
  if (!profile) return new Set();
  const years = new Set(dateKeys.map((key) => Number(key.slice(0, 4))).filter(Number.isFinite));
  const exceptionDates = new Set();
  years.forEach((year) => getUsIndexExceptionDates(year).forEach((key) => exceptionDates.add(key)));
  return exceptionDates;
}

function buildFragmentedSpecialSessionEvidence(ranges = [], timeframeMs, symbol) {
  const profile = resolveMarketCalendarProfile(symbol);
  if (!profile || !Number.isFinite(timeframeMs) || timeframeMs <= 0) return new Map();

  const grouped = new Map();
  ranges.forEach((range, index) => {
    const durationMs = range.toMs - range.fromMs;
    if (!Number.isFinite(durationMs) || durationMs <= 0 || durationMs > 24 * 60 * 60 * 1000) return;
    const dateKeys = getRangeNewYorkDateKeys(range);
    const exceptionDates = getMarketExceptionDateSet(dateKeys, profile);
    if (dateKeys.length === 0 || !dateKeys.every((key) => exceptionDates.has(key))) return;

    dateKeys.forEach((dateKey) => {
      const group = grouped.get(dateKey) || { gapIndexes: new Set(), totalMissingMs: 0 };
      if (!group.gapIndexes.has(index)) {
        group.gapIndexes.add(index);
        group.totalMissingMs += Math.max(1, Number(range.missingBars) || 1) * timeframeMs;
      }
      grouped.set(dateKey, group);
    });
  });

  const qualified = new Map();
  grouped.forEach((group, dateKey) => {
    if (group.gapIndexes.size < 2 || group.totalMissingMs < 60 * 60 * 1000) return;
    qualified.set(dateKey, {
      gapCount: group.gapIndexes.size,
      totalMissingMinutes: Math.round(group.totalMissingMs / 60_000),
    });
  });
  return qualified;
}

function classifyMarketCalendarException(
  range,
  classification,
  symbol,
  fragmentedEvidence = new Map(),
  timeframeMs = 0,
) {
  const profile = resolveMarketCalendarProfile(symbol);
  if (!profile || !range || !classification || classification.truncated) return null;
  const observedDateKeys = getRangeNewYorkDateKeys(range);
  const exceptionDates = getMarketExceptionDateSet(observedDateKeys, profile);
  const matchedDates = observedDateKeys.filter((key) => exceptionDates.has(key));
  const durationMs = range.toMs - range.fromMs;
  const version = getMarketCalendarVersion(profile);

  const fragmentedMatch = durationMs <= 24 * 60 * 60 * 1000
    && observedDateKeys.length > 0
    && matchedDates.length === observedDateKeys.length
    && matchedDates.find((key) => fragmentedEvidence.has(key));
  if (fragmentedMatch) {
    return {
      profile,
      version,
      timezone: 'America/New_York',
      mode: 'fragmented_special_session',
      matchedDates,
      evidence: fragmentedEvidence.get(fragmentedMatch),
    };
  }

  const boundedSingleSession = durationMs >= Math.max(30 * 60 * 1000, timeframeMs * 2)
    && durationMs <= 24 * 60 * 60 * 1000
    && observedDateKeys.length > 0
    && matchedDates.length === observedDateKeys.length;
  if (boundedSingleSession) {
    return {
      profile,
      version,
      timezone: 'America/New_York',
      mode: 'bounded_special_session',
      matchedDates,
    };
  }

  if (durationMs < 4 * 60 * 60 * 1000 || durationMs > 4 * 24 * 60 * 60 * 1000) return null;
  if (matchedDates.length === 0) return null;
  const allObservedDatesMatched = observedDateKeys.length > 0
    && matchedDates.length === observedDateKeys.length;
  if (classification.expectedClosed <= 0 && !allObservedDatesMatched) return null;

  return {
    profile,
    version,
    timezone: 'America/New_York',
    matchedDates,
  };
}

function isBoundaryAlignedClosure(classification) {
  if (!classification || classification.truncated || classification.expectedClosed <= 0) return false;
  if (classification.expectedOpen === 0) return classification.variable > 0;
  if (classification.expectedOpen === 1) return true;
  if (classification.expectedOpen <= 2
    && classification.expectedOpen / Math.max(1, classification.sampled) <= 0.05) {
    return true;
  }
  const nonClosedBuckets = classification.expectedOpen + classification.variable;
  return classification.expectedOpen <= 3
    && classification.variable <= 5
    && nonClosedBuckets / Math.max(1, classification.sampled) <= 0.01;
}

function isVariableOnlyClosure(classification) {
  return Boolean(classification)
    && !classification.truncated
    && classification.expectedOpen === 0
    && classification.variable > 0;
}

// A short gap is treated as a DST-shifted daily break only when a recurring
// session-gap pattern of the same size exists ~60 minutes away and the
// pattern's own slot on that day actually traded (the break moved, it was
// not extended by lost data).
function findDstShiftedSessionGap(range, observedSessionGaps, timeframeMs, timeSet) {
  if (!range || !observedSessionGaps || !Array.isArray(observedSessionGaps.patterns)) return null;
  if (!Number.isFinite(timeframeMs) || timeframeMs <= 0 || !timeSet) return null;
  const timeframeMinutes = Math.max(1, timeframeMs / 60_000);
  const gapStartMinute = getMinuteOfDay(range.fromMs);
  const gapEndMinute = getMinuteOfDay(range.toMs);
  const circularDelta = (left, right) => {
    const forward = ((right - left) + 1440) % 1440;
    return forward > 720 ? forward - 1440 : forward;
  };
  for (const pattern of observedSessionGaps.patterns) {
    if (Math.abs(pattern.missingBars - range.missingBars) > 1) continue;
    const startShift = circularDelta(pattern.startMinuteUtc, gapStartMinute);
    const endShift = circularDelta(pattern.endMinuteUtc, gapEndMinute);
    if (Math.abs(Math.abs(startShift) - 60) > timeframeMinutes) continue;
    if (Math.abs(startShift - endShift) > timeframeMinutes) continue;
    const shiftMs = startShift * 60_000;
    let tradedInUsualSlot = false;
    for (let cursor = range.fromMs - shiftMs; cursor < range.toMs - shiftMs; cursor += timeframeMs) {
      if (timeSet.has(cursor)) {
        tradedInUsualSlot = true;
        break;
      }
    }
    if (!tradedInUsualSlot) continue;
    return {
      patternKey: pattern.exactKey,
      shiftMinutes: startShift,
      patternObservedDates: pattern.observedDates,
    };
  }
  return null;
}

// An external (uncovered) range is only excused when every normally-open
// bucket it contains falls on a known market exception date of the symbol's
// calendar profile (US index holidays / early closes), and the rest of the
// range is recurring closure or variable buckets (e.g. the weekend).
function classifyKnownMarketHolidayExternalRange(range, classification, symbol, timeframeMs, calendar) {
  const profile = resolveMarketCalendarProfile(symbol);
  // Only symbols with a known market calendar profile (US index, precious
  // metals and energy CFDs share the US exchange holiday list) qualify.
  if (!profile) return null;
  if (!range || !classification || classification.truncated || !calendar) return null;
  if (!Number.isFinite(timeframeMs) || timeframeMs <= 0) return null;
  // Either an early close alone (requested end inside the holiday) or an
  // early close followed by recurring closure (weekend) qualifies.
  if (classification.expectedOpen <= 0) return null;
  const durationMs = range.toMs - range.fromMs;
  if (durationMs <= 0 || durationMs > 4 * 24 * 60 * 60 * 1000) return null;

  const observedDateKeys = getRangeNewYorkDateKeys(range);
  const exceptionDates = getMarketExceptionDateSet(observedDateKeys, profile);
  const matchedDates = new Set();
  for (let cursor = range.fromMs; cursor < range.toMs; cursor += timeframeMs) {
    const bucket = calendar.buckets[getBucketKey(cursor, timeframeMs)];
    if (!bucket || bucket.state !== 'expected_open') continue;
    const dateKey = getNewYorkDateKey(cursor);
    if (!exceptionDates.has(dateKey)) return null;
    matchedDates.add(dateKey);
  }
  if (matchedDates.size === 0) return null;
  return {
    profile,
    version: getMarketCalendarVersion(profile),
    timezone: 'America/New_York',
    mode: 'known_holiday_external_range',
    matchedDates: Array.from(matchedDates).sort(),
  };
}

function isConfirmedTinyFeedGap(range, diagnostics = {}) {
  if (!range || range.missingBars > 3) return false;
  const source = diagnostics || {};
  const repairs = Array.isArray(source.internalGapRepairs)
    ? source.internalGapRepairs
    : [];
  return repairs.some((repair) => (
    repair.from === range.from
    && repair.to === range.to
    && ['empty', 'cooldown'].includes(repair.status)
  ));
}

function getBucketKey(timeMs, timeframeMs) {
  const date = new Date(timeMs);
  const slot = Math.floor(((date.getUTCHours() * 60) + date.getUTCMinutes()) / Math.max(1, timeframeMs / 60_000));
  return `${date.getUTCDay()}:${slot}`;
}

function inferFeedCalendar(candles = [], timeframe = '1h', options = {}) {
  const timeframeMs = getTimeframeMs(timeframe);
  const maxWeeks = Number(options.maxWeeks) || 8;
  const minWeeks = Number(options.minWeeks) || 6;
  const uniqueTimes = Array.from(new Set(candles.map((candle) => toTimeMs(candle.time)).filter(Number.isFinite))).sort((a, b) => a - b);
  const allWeekStarts = Array.from(new Set(uniqueTimes.map(getWeekStartMs))).sort((a, b) => a - b);
  // Boundary weeks are clipped by the requested range and must not teach the
  // feed calendar that yet-unseen buckets are closed.
  const completeWeekStarts = allWeekStarts.length > 2 ? allWeekStarts.slice(1, -1) : [];
  const weekStarts = completeWeekStarts.slice(-maxWeeks);
  const selectedWeeks = new Set(weekStarts);
  const observedByBucket = new Map();

  uniqueTimes.forEach((timeMs) => {
    const weekStart = getWeekStartMs(timeMs);
    if (!selectedWeeks.has(weekStart)) return;
    const key = getBucketKey(timeMs, timeframeMs);
    if (!observedByBucket.has(key)) observedByBucket.set(key, new Set());
    observedByBucket.get(key).add(weekStart);
  });

  const buckets = {};
  const slotsPerDay = Math.max(1, Math.ceil(86_400_000 / timeframeMs));
  const maxClosedBucketObservations = weekStarts.length >= minWeeks ? 1 : 0;
  for (let day = 0; day < 7; day += 1) {
    for (let slot = 0; slot < slotsPerDay; slot += 1) {
      const key = `${day}:${slot}`;
      const observedWeeks = observedByBucket.get(key)?.size || 0;
      const openRatio = weekStarts.length > 0 ? observedWeeks / weekStarts.length : 0;
      buckets[key] = {
        observedWeeks,
        openRatio: Number(openRatio.toFixed(4)),
        state: openRatio >= 0.9
          ? 'expected_open'
          : (observedWeeks <= maxClosedBucketObservations ? 'expected_closed' : 'variable'),
      };
    }
  }

  const marketCalendarProfile = resolveMarketCalendarProfile(options.symbol);
  const calendarCore = {
    version: 'feed_calendar_v2',
    timeframe,
    timeframeMs,
    marketCalendar: {
      profile: marketCalendarProfile,
      version: getMarketCalendarVersion(marketCalendarProfile),
    },
    boundaryWeeksExcluded: allWeekStarts.length - completeWeekStarts.length,
    sampleWeeks: weekStarts.map((week) => new Date(week).toISOString()),
    sampleWeekCount: weekStarts.length,
    verified: weekStarts.length >= minWeeks,
    buckets,
  };

  return {
    ...calendarCore,
    hash: sha256(calendarCore),
    status: calendarCore.verified ? 'verified' : 'calendar_unverified',
  };
}

function classifyMissingBuckets({ fromMs, toMs, timeframeMs, calendar, maxSamples = 250_000 }) {
  let expectedClosed = 0;
  let expectedOpen = 0;
  let variable = 0;
  let sampled = 0;
  for (let cursor = fromMs; cursor < toMs && sampled < maxSamples; cursor += timeframeMs) {
    sampled += 1;
    const bucket = calendar.buckets[getBucketKey(cursor, timeframeMs)];
    if (!bucket || bucket.state === 'variable') variable += 1;
    else if (bucket.state === 'expected_open') expectedOpen += 1;
    else expectedClosed += 1;
  }
  return {
    expectedClosed,
    expectedOpen,
    variable,
    sampled,
    truncated: fromMs + (sampled * timeframeMs) < toMs,
  };
}

function getMinuteOfDay(timeMs) {
  const date = new Date(timeMs);
  return (date.getUTCHours() * 60) + date.getUTCMinutes();
}

function getGapKeys(fromMs, toMs, missingBars) {
  const boundaryKey = `${getMinuteOfDay(fromMs)}:${getMinuteOfDay(toMs)}`;
  return {
    boundaryKey,
    exactKey: `${boundaryKey}:${missingBars}`,
  };
}

function inferObservedSessionGaps(gaps = [], timeframeMs, options = {}) {
  const minDates = Number(options.minDates) || 5;
  const minWeekdays = Number(options.minWeekdays) || 3;
  const maxDurationMs = Number(options.maxDurationMs) || (6 * 60 * 60 * 1000);
  const patterns = new Map();

  gaps.forEach((gap) => {
    if (!Number.isFinite(gap.fromMs) || !Number.isFinite(gap.toMs)) return;
    if (gap.toMs - gap.fromMs > maxDurationMs) return;
    const keys = getGapKeys(gap.fromMs, gap.toMs, gap.missingBars);
    if (!patterns.has(keys.exactKey)) {
      patterns.set(keys.exactKey, {
        ...keys,
        startMinuteUtc: getMinuteOfDay(gap.fromMs),
        endMinuteUtc: getMinuteOfDay(gap.toMs),
        missingBars: gap.missingBars,
        dates: new Set(),
        weekdays: new Set(),
      });
    }
    const pattern = patterns.get(keys.exactKey);
    pattern.dates.add(new Date(gap.fromMs).toISOString().slice(0, 10));
    pattern.weekdays.add(new Date(gap.fromMs).getUTCDay());
  });

  const recurring = Array.from(patterns.values())
    .filter((pattern) => pattern.dates.size >= minDates && pattern.weekdays.size >= minWeekdays)
    .map((pattern) => {
      const dates = Array.from(pattern.dates).sort();
      return {
        exactKey: pattern.exactKey,
        boundaryKey: pattern.boundaryKey,
        startMinuteUtc: pattern.startMinuteUtc,
        endMinuteUtc: pattern.endMinuteUtc,
        missingBars: pattern.missingBars,
        observedDates: pattern.dates.size,
        observedWeekdays: pattern.weekdays.size,
        firstDate: dates[0],
        lastDate: dates.at(-1),
      };
    });
  const timeframeMinutes = Math.max(1, timeframeMs / 60_000);
  const circularDelta = (left, right) => {
    const forward = ((right - left) + 1440) % 1440;
    return forward > 720 ? forward - 1440 : forward;
  };
  const hasShiftCounterpart = (pattern) => recurring.some((candidate) => {
    if (candidate.exactKey === pattern.exactKey) return false;
    const startShift = circularDelta(pattern.startMinuteUtc, candidate.startMinuteUtc);
    const endShift = circularDelta(pattern.endMinuteUtc, candidate.endMinuteUtc);
    if (Math.abs(startShift) < timeframeMinutes || Math.abs(startShift) > 120) return false;
    return Math.abs(startShift - endShift) <= timeframeMinutes
      && Math.abs(pattern.missingBars - candidate.missingBars) <= 1;
  });
  const classifiedPatterns = recurring.map((pattern) => ({
    ...pattern,
    hasShiftCounterpart: hasShiftCounterpart(pattern),
  }));

  return {
    patterns: classifiedPatterns,
    exactKeys: new Set(classifiedPatterns
      .filter((pattern) => pattern.hasShiftCounterpart)
      .map((pattern) => pattern.exactKey)),
    boundaryKeys: new Set(classifiedPatterns.map((pattern) => pattern.boundaryKey)),
  };
}

function isExtendedSessionClosure(gap, classification, observedSessionGaps) {
  if (!gap || !classification || classification.truncated) return false;
  const durationMs = gap.toMs - gap.fromMs;
  if (durationMs < 12 * 60 * 60 * 1000 || durationMs > 4 * 24 * 60 * 60 * 1000) return false;
  if (classification.expectedClosed === 0) return false;
  return observedSessionGaps.boundaryKeys.has(getGapKeys(
    gap.fromMs,
    gap.toMs,
    gap.missingBars,
  ).boundaryKey);
}

function normalizeRange(range = {}) {
  const fromMs = toTimeMs(range.from || range.start || range.startTime);
  const toMs = toTimeMs(range.to || range.end || range.endTime || range.endExclusive);
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || toMs <= fromMs) return null;
  return { fromMs, toMs, from: new Date(fromMs).toISOString(), to: new Date(toMs).toISOString() };
}

function clipExternalRangesToObservedEdges(ranges = [], firstMs, lastExclusiveMs) {
  if (!Number.isFinite(firstMs) || !Number.isFinite(lastExclusiveMs) || lastExclusiveMs <= firstMs) {
    return ranges;
  }
  return ranges.flatMap((range) => {
    const clipped = [];
    if (range.fromMs < firstMs) {
      const toMs = Math.min(range.toMs, firstMs);
      if (toMs > range.fromMs) {
        clipped.push(normalizeRange({ from: range.from, to: new Date(toMs).toISOString() }));
      }
    }
    if (range.toMs > lastExclusiveMs) {
      const fromMs = Math.max(range.fromMs, lastExclusiveMs);
      if (range.toMs > fromMs) {
        clipped.push(normalizeRange({ from: new Date(fromMs).toISOString(), to: range.to }));
      }
    }
    return clipped.filter(Boolean);
  });
}

function inspectCandles({
  candles = [],
  symbol = null,
  timeframe = '1h',
  requestedRange = null,
  diagnostics = null,
  dataPolicy = DATA_POLICY_STRICT,
  now = Date.now(),
} = {}) {
  const input = Array.isArray(candles) ? candles : [];
  const timeframeMs = getTimeframeMs(timeframe);
  const errors = [];
  const warnings = [];
  const duplicateTimes = [];
  const invalidCandles = [];
  const times = [];
  const seen = new Set();
  const candleByTime = new Map();
  let outOfOrderCount = 0;
  let previousMs = null;

  input.forEach((candle, index) => {
    const timeMs = toTimeMs(candle && (candle.time ?? candle.timestamp ?? candle.date ?? candle.datetime));
    const numeric = ['open', 'high', 'low', 'close'].reduce((result, key) => ({
      ...result,
      [key]: Number(candle && candle[key]),
    }), {});
    if (!Number.isFinite(timeMs)
      || Object.values(numeric).some((value) => !Number.isFinite(value))
      || numeric.high < numeric.low
      || numeric.high < Math.max(numeric.open, numeric.close)
      || numeric.low > Math.min(numeric.open, numeric.close)) {
      invalidCandles.push({ index, time: candle && candle.time, reason: 'invalid_time_or_ohlc' });
      return;
    }
    if (seen.has(timeMs)) duplicateTimes.push(new Date(timeMs).toISOString());
    seen.add(timeMs);
    if (!candleByTime.has(timeMs)) candleByTime.set(timeMs, candle);
    if (previousMs != null && timeMs < previousMs) outOfOrderCount += 1;
    previousMs = timeMs;
    times.push(timeMs);
  });

  const uniqueSortedTimes = Array.from(new Set(times)).sort((a, b) => a - b);
  const normalizedCandles = uniqueSortedTimes.map((timeMs) => candleByTime.get(timeMs)).filter(Boolean);
  const calendar = inferFeedCalendar(normalizedCandles, timeframe, { symbol });
  const internalGaps = [];
  const abnormalGaps = [];
  const expectedClosureGaps = [];
  const calendarExceptionGaps = [];
  const scheduleRegimeGaps = [];
  const unrecoverableTinyFeedGaps = [];
  const rawInternalGaps = [];

  for (let index = 1; index < uniqueSortedTimes.length; index += 1) {
    const previous = uniqueSortedTimes[index - 1];
    const current = uniqueSortedTimes[index];
    if (current - previous <= timeframeMs * 1.5) continue;
    rawInternalGaps.push({
      fromMs: previous + timeframeMs,
      toMs: current,
      from: new Date(previous + timeframeMs).toISOString(),
      to: new Date(current).toISOString(),
      missingBars: Math.max(1, Math.round((current - previous) / timeframeMs) - 1),
    });
  }

  const observedSessionGaps = inferObservedSessionGaps(rawInternalGaps, timeframeMs);
  const timeSet = new Set(uniqueSortedTimes);
  const fragmentedSpecialSessions = buildFragmentedSpecialSessionEvidence(
    rawInternalGaps,
    timeframeMs,
    symbol,
  );
  rawInternalGaps.forEach((range) => {
    const classification = classifyMissingBuckets({
      fromMs: range.fromMs,
      toMs: range.toMs,
      timeframeMs,
      calendar,
    });
    const item = {
      from: range.from,
      to: range.to,
      missingBars: range.missingBars,
      classification,
    };
    internalGaps.push(item);
    if (!calendar.verified) return;
    if (classification.expectedOpen === 0 && classification.variable === 0 && !classification.truncated) {
      expectedClosureGaps.push(item);
    } else if (observedSessionGaps.exactKeys.has(getGapKeys(
      range.fromMs,
      range.toMs,
      range.missingBars,
    ).exactKey)) {
      // Broker/exchange session hours can shift during DST transitions. A
      // repeated short gap across several dates and weekdays is a feed
      // schedule regime, not an isolated loss of historical data.
      scheduleRegimeGaps.push(item);
    } else if (isBoundaryAlignedClosure(classification)) {
      // One-off holidays and shortened sessions extend a recurring closed
      // period. They are usable for diagnosis, but not promotion evidence.
      calendarExceptionGaps.push(item);
    } else {
      const marketCalendarException = classifyMarketCalendarException(
        range,
        classification,
        symbol,
        fragmentedSpecialSessions,
        timeframeMs,
      );
      if (marketCalendarException) {
        // Broker-specific US index holiday hours are diagnostic-only evidence.
        calendarExceptionGaps.push({ ...item, marketCalendarException });
      } else if (isConfirmedTinyFeedGap(range, diagnostics)) {
        // MT5 has explicitly confirmed that a tiny provider-side hole cannot
        // be repaired. Keep the raw gap visible and exclude the run from
        // promotion instead of fabricating candles or blocking research.
        unrecoverableTinyFeedGaps.push(item);
      } else if (isExtendedSessionClosure(range, classification, observedSessionGaps)) {
        // Full-session holidays can contain buckets that are normally open.
        // Boundary alignment makes the run usable for diagnosis, but the lack
        // of an authoritative holiday calendar keeps it out of promotion.
        calendarExceptionGaps.push(item);
      } else if (isVariableOnlyClosure(classification)) {
        const dstShift = findDstShiftedSessionGap(range, observedSessionGaps, timeframeMs, timeSet);
        if (dstShift) {
          // A recurring daily break moved by about one hour for a few days
          // (EU/US DST mismatch week) while its usual slot traded normally.
          // No normally-open bucket is missing: diagnostic only.
          calendarExceptionGaps.push({ ...item, dstShiftedSessionGap: dstShift });
        } else {
          abnormalGaps.push(item);
        }
      } else {
        abnormalGaps.push(item);
      }
    }
  });

  let rawExternalRanges = (diagnostics && Array.isArray(diagnostics.missingRanges))
    ? diagnostics.missingRanges.map(normalizeRange).filter(Boolean)
    : [];
  const requested = normalizeRange(requestedRange || {});
  if (uniqueSortedTimes.length > 0) {
    const first = uniqueSortedTimes[0];
    const lastExclusive = uniqueSortedTimes[uniqueSortedTimes.length - 1] + timeframeMs;
    rawExternalRanges = clipExternalRangesToObservedEdges(rawExternalRanges, first, lastExclusive);
    // Provider coverage metadata can lag behind an already-populated candle
    // store. Actual candles are authoritative inside their observed extent;
    // internal holes are validated separately above.
    if (requested && rawExternalRanges.length === 0) {
      if (first > requested.fromMs) rawExternalRanges.push(normalizeRange({ from: requested.from, to: new Date(first).toISOString() }));
      if (lastExclusive < requested.toMs) rawExternalRanges.push(normalizeRange({ from: new Date(lastExclusive).toISOString(), to: requested.to }));
    }
  }

  const nowMs = toTimeMs(now);
  const futureRangeTails = [];
  const externalRanges = [];
  rawExternalRanges.forEach((range) => {
    if (!Number.isFinite(nowMs) || range.toMs <= nowMs) {
      externalRanges.push(range);
      return;
    }
    futureRangeTails.push({
      from: new Date(Math.max(range.fromMs, nowMs)).toISOString(),
      to: range.to,
    });
    if (range.fromMs < nowMs) {
      externalRanges.push(normalizeRange({ from: range.from, to: new Date(nowMs).toISOString() }));
    }
  });

  const abnormalExternalGaps = [];
  const expectedExternalClosures = [];
  const calendarExceptionExternalGaps = [];
  externalRanges.forEach((range) => {
    const classification = classifyMissingBuckets({
      fromMs: range.fromMs,
      toMs: range.toMs,
      timeframeMs,
      calendar,
    });
    const item = { from: range.from, to: range.to, classification };
    if (calendar.verified && classification.expectedOpen === 0 && classification.variable === 0 && !classification.truncated) {
      expectedExternalClosures.push(item);
    } else if (calendar.verified
      && classification.expectedOpen === 0
      && classification.variable > 0
      && !classification.truncated) {
      calendarExceptionExternalGaps.push(item);
    } else if (calendar.verified) {
      const marketCalendarException = classifyKnownMarketHolidayExternalRange(
        range,
        classification,
        symbol,
        timeframeMs,
        calendar,
      );
      if (marketCalendarException) {
        // Known market holiday / early close followed by a recurring closure
        // (e.g. US index Black Friday early close + weekend): diagnostic only.
        calendarExceptionExternalGaps.push({ ...item, marketCalendarException });
      } else {
        abnormalExternalGaps.push(item);
      }
    }
  });

  if (input.length === 0) errors.push({ code: 'empty_dataset', message: 'No candles were available for the requested dataset.' });
  if (invalidCandles.length > 0) errors.push({ code: 'invalid_ohlc', count: invalidCandles.length, message: 'Candles contain invalid time, NaN, or OHLC relationships.' });
  if (duplicateTimes.length > 0) errors.push({ code: 'duplicate_time', count: duplicateTimes.length, message: 'Duplicate candle timestamps were found.' });
  if (outOfOrderCount > 0) errors.push({ code: 'out_of_order', count: outOfOrderCount, message: 'Candles are not in ascending timestamp order.' });
  if (abnormalGaps.length > 0) errors.push({ code: 'abnormal_internal_gap', count: abnormalGaps.length, message: 'Unexpected gaps exist inside verified feed-open periods.' });
  if (abnormalExternalGaps.length > 0) errors.push({ code: 'range_not_covered', count: abnormalExternalGaps.length, message: 'The requested range is not covered during verified feed-open periods.' });
  if (!calendar.verified) warnings.push({ code: 'calendar_unverified', message: 'Fewer than six recent feed weeks are available; this dataset cannot be promotion evidence.' });
  if (calendarExceptionGaps.length > 0 || calendarExceptionExternalGaps.length > 0) {
    warnings.push({
      code: 'calendar_exception_gap',
      count: calendarExceptionGaps.length + calendarExceptionExternalGaps.length,
      message: 'One-off closures or shortened sessions extend recurring feed-closed periods; this dataset is diagnostic only.',
    });
  }
  if (scheduleRegimeGaps.length > 0) {
    warnings.push({
      code: 'feed_schedule_regime_gap',
      count: scheduleRegimeGaps.length,
      message: 'Repeated feed closures outside the latest calendar window indicate a session/DST schedule regime; this dataset is diagnostic only.',
    });
  }
  if (unrecoverableTinyFeedGaps.length > 0) {
    warnings.push({
      code: 'unrecoverable_tiny_feed_gap',
      count: unrecoverableTinyFeedGaps.length,
      message: 'MT5 could not repair one or more gaps of at most three candles; the run is diagnostic only and no candles were fabricated.',
    });
  }
  if (futureRangeTails.length > 0) {
    warnings.push({
      code: 'active_range_tail_ignored',
      count: futureRangeTails.length,
      message: 'The requested end date includes time that has not occurred yet; only available closed candles were validated.',
    });
  }

  const valid = dataPolicy !== DATA_POLICY_STRICT || errors.length === 0;
  const calendarExceptionsPresent = calendarExceptionGaps.length > 0
    || calendarExceptionExternalGaps.length > 0
    || scheduleRegimeGaps.length > 0
    || unrecoverableTinyFeedGaps.length > 0;
  const calendarEvidenceVerified = calendar.verified && !calendarExceptionsPresent;
  return {
    version: 'candle_quality_v2',
    dataPolicy,
    status: valid ? (calendarEvidenceVerified ? 'valid' : 'calendar_unverified') : 'invalid_data',
    valid,
    promotionEligible: valid && calendarEvidenceVerified,
    candleCount: input.length,
    uniqueCandleCount: uniqueSortedTimes.length,
    range: uniqueSortedTimes.length > 0 ? {
      from: new Date(uniqueSortedTimes[0]).toISOString(),
      to: new Date(uniqueSortedTimes[uniqueSortedTimes.length - 1]).toISOString(),
    } : null,
    requestedRange: requested ? { from: requested.from, to: requested.to } : null,
    errors,
    warnings,
    duplicateTimes: duplicateTimes.slice(0, 100),
    invalidCandles: invalidCandles.slice(0, 100),
    outOfOrderCount,
    internalGaps,
    abnormalGaps,
    expectedClosureGaps,
    calendarExceptionGaps,
    scheduleRegimeGaps,
    unrecoverableTinyFeedGaps,
    observedSessionGapPatterns: observedSessionGaps.patterns,
    externalGaps: rawExternalRanges.map((range) => ({ from: range.from, to: range.to })),
    abnormalExternalGaps,
    expectedExternalClosures,
    calendarExceptionExternalGaps,
    futureRangeTails,
    calendar,
    timeContract: TIME_CONTRACT,
  };
}

function combineQualityReports(reports = [], dataPolicy = DATA_POLICY_STRICT) {
  const items = reports.filter(Boolean);
  const valid = items.length > 0 && items.every((report) => report.valid);
  const calendarVerified = items.length > 0 && items.every((report) => (
    report.calendar
    && report.calendar.verified
    && report.status !== 'calendar_unverified'
  ));
  return {
    version: 'dataset_gate_v2',
    dataPolicy,
    status: valid ? (calendarVerified ? 'valid' : 'calendar_unverified') : 'invalid_data',
    valid,
    promotionEligible: valid && calendarVerified,
    errors: items.flatMap((report) => report.errors || []),
    warnings: items.flatMap((report) => report.warnings || []),
    datasets: items,
  };
}

module.exports = {
  DATA_POLICY_STRICT,
  TIME_CONTRACT,
  combineQualityReports,
  getTimeframeMs,
  inferFeedCalendar,
  isBoundaryAlignedClosure,
  inspectCandles,
  sha256,
  stableStringify,
  toTimeMs,
};
