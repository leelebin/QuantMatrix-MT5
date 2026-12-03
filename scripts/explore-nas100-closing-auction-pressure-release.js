'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const RESEARCH_ID = 'NAS100_CLOSING_AUCTION_PRESSURE_RELEASE_EXPLORATORY_20260726';
const SYMBOL = 'NAS100';
const DATA_FROM = '2024-08-01T00:00:00.000Z';
const PRE_HOLDOUT_TO = '2026-03-01T00:00:00.000Z';
const SEALED_HOLDOUT_FROM = PRE_HOLDOUT_TO;
const ROOT = path.resolve(__dirname, '..');
const CACHE_ROOT = path.join(ROOT, 'data', 'trading', 'historical_candles', SYMBOL);
const TEST_PATH = path.join(
  ROOT,
  'tests',
  'explore-nas100-closing-auction-pressure-release.test.js',
);
const DEFAULT_OUTPUT_PATH = path.join(
  ROOT,
  'reports',
  'nas100-closing-auction-pressure-release-exploratory-20260726-phase-a-b-iteration4.json',
);
const SUPERSEDED_OUTPUT_PATH = path.join(
  ROOT,
  'reports',
  'nas100-closing-auction-pressure-release-exploratory-20260726-phase-a-b-iteration3.json',
);
const EARLIER_SUPERSEDED_OUTPUT_PATH = path.join(
  ROOT,
  'reports',
  'nas100-closing-auction-pressure-release-exploratory-20260726-phase-a-b-iteration2.json',
);
const FIRST_OUTPUT_PATH = path.join(
  ROOT,
  'reports',
  'nas100-closing-auction-pressure-release-exploratory-20260726-phase-a-b.json',
);

const OFFICIAL_SOURCE_URLS = Object.freeze([
  'https://nasdaqtrader.com/Trader.aspx?id=OpenClose',
  'https://nasdaqtrader.com/content/ProductsServices/Trading/Crosses/openclose_faqs.pdf',
  'https://nasdaqtrader.com/Trader.aspx?id=Calendar',
]);

const TIME_HYPOTHESES = Object.freeze([
  {
    id: 'CACHE_LABEL_IS_UTC',
    label: 'Cache ISO label is already UTC',
    kind: 'fixed',
    brokerOffsetMinutes: 0,
  },
  {
    id: 'FIXED_BROKER_UTC_PLUS_2',
    label: 'Cache ISO label is fixed broker UTC+2 wall clock',
    kind: 'fixed',
    brokerOffsetMinutes: 120,
  },
  {
    id: 'FIXED_BROKER_UTC_PLUS_3',
    label: 'Cache ISO label is fixed broker UTC+3 wall clock',
    kind: 'fixed',
    brokerOffsetMinutes: 180,
  },
  {
    id: 'BROKER_EET_EEST_EUROPE_HELSINKI',
    label: 'Cache ISO label is Europe/Helsinki EET/EEST broker wall clock',
    kind: 'iana_wall_clock',
    timeZone: 'Europe/Helsinki',
  },
]);

const PHASE_A_GATES = Object.freeze({
  minimumCompleteNormalCloseDays: 380,
  minimumSessionCompleteRate: 0.95,
  minimumOpenDailyTopThreeRate: 0.85,
  maximumOpenAggregateRank: 3,
  minimumCloseDailyTopFiveRate: 0.60,
  maximumCloseAggregateRank: 5,
  minimumRegimeDays: 150,
  minimumRegimeOpenTopThreeRate: 0.80,
  minimumRegimeCloseTopFiveRate: 0.50,
  minimumWeekendSamples: 40,
  minimumWeekendAlignmentRate: 0.90,
  minimumParitySharedGroups: 100000,
  minimumParityCoverageRate: 0.995,
  minimumParityMatchRate: 0.999,
});

const PHASE_A_CLOCK_CONTRACT = Object.freeze({
  calendarVersion: 'us_index_cfd_exceptions_v2_frozen_copy',
  cashSessionStartMinute: 9 * 60 + 30,
  cashSessionEndMinute: 15 * 60 + 59,
  openWindowStartMinute: 9 * 60,
  openWindowEndMinute: 10 * 60 + 30,
  openTargetMinute: 9 * 60 + 30,
  closeWindowStartMinute: 15 * 60 + 30,
  closeWindowEndMinute: 16 * 60 + 30,
  closeTargetMinute: 16 * 60,
  expectedWeekendPreviousMinute: 16 * 60 + 59,
  expectedWeekendCurrentMinute: 18 * 60,
  weekendClockToleranceMinutes: 5,
});

const SIGNAL_CONTRACT = Object.freeze({
  rollingSessions: 60,
  zEntry: 1.5,
  zNeighborhood: [1.35, 1.65],
  anchorMinuteNewYork: 16 * 60,
  pseudoAnchorMinutesNewYork: [14 * 60 + 30, 15 * 60],
  timePerturbationsMinutes: [-5, -1, 1, 5],
  displacementStartOffsetMinutes: -20,
  displacementEndOffsetMinutes: -1,
  lastVolumeWindowStartOffsetMinutes: -10,
  minimumDirectionalEfficiency: 0.65,
  minimumLastTenVolumeRatio: 1.5,
  minimumCloseLocationFraction: 0.80,
  eventBarOffsetMinutes: 0,
  confirmationOffsetsMinutes: [1, 2],
  decisionOffsetMinutes: 3,
  minimumUnwindFraction: 0.20,
  dailyMaximumEvents: 1,
});

const PHASE_B_GATES = Object.freeze({
  minimumCompleteEventDays: 380,
  minimumRawImbalances: 80,
  minimumConfirmedEvents: 50,
  minimumEventsPerDirection: 15,
  minimumMinorityDirectionShare: 0.30,
  minimumEventMonths: 14,
  maximumSingleMonthShare: 0.15,
  maximumTopThreeMonthShare: 0.35,
  maximumDstRegimeShare: 0.70,
  minimumTimePerturbationJaccard: 0.65,
  zNeighborhoodCountRatio: [0.70, 1.30],
  minimumZNeighborhoodDirectionAgreement: 0.85,
  minimumZNeighborhoodEventMonths: 12,
  minimumRealVsPseudoConfirmedRateMultiple: 1.20,
});

const TIME_SELECTION_CATEGORIES = Object.freeze([
  'openVolumeClock',
  'closeVolumeClock',
  'dstConsistency',
  'eventWindowCompleteness',
  'weekendClosurePattern',
  'm1M5StartLabelParity',
]);

const BANNED_OUTCOME_KEYS = Object.freeze([
  'pnl',
  'profit',
  'profitFactor',
  'grossProfit',
  'grossLoss',
  'winRate',
  'wins',
  'losses',
  'expectancy',
  'sharpe',
  'sortino',
  'calmar',
  'cagr',
  'payoffRatio',
  'rMultiple',
  'return',
  'mfe',
  'mae',
  'exitPrice',
  'futureReturn',
  'futureMove',
  'forwardReturn',
  'returnBps',
  'totalReturn',
  'netReturn',
  'drawdown',
  'equityCurve',
  'futureHigh',
  'futureLow',
  'futureClose',
  'nextBarClose',
  'nextCandleClose',
  'reward',
  'targetHit',
  'stopHit',
  'hitRate',
  'outcome',
]);

const BANNED_OUTCOME_EXACT_KEYS = new Set([
  'pf',
  'pl',
  'roi',
  'return',
  'returns',
]);

const OUTCOME_GOVERNANCE_KEYS = new Set([
  'outcomePath',
  'outcomeFieldsPresent',
  'noOutcomeFieldsRead',
]);

const FORMATTERS = new Map();

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function hashFileIfExists(filePath) {
  return filePath && fs.existsSync(filePath)
    ? sha256(fs.readFileSync(filePath))
    : null;
}

function round(value, digits = 6) {
  const number = Number(value);
  return Number.isFinite(number) ? Number(number.toFixed(digits)) : null;
}

function median(values = []) {
  const clean = values.filter(Number.isFinite).sort((left, right) => left - right);
  if (!clean.length) return null;
  const middle = Math.floor(clean.length / 2);
  return clean.length % 2
    ? clean[middle]
    : (clean[middle - 1] + clean[middle]) / 2;
}

function mad(values = [], center = median(values)) {
  if (!Number.isFinite(center)) return null;
  return median(values.filter(Number.isFinite).map((value) => Math.abs(value - center)));
}

function normalizeFieldName(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function isForbiddenOutcomeField(field) {
  const normalized = normalizeFieldName(field);
  if (!normalized) return false;
  if (BANNED_OUTCOME_EXACT_KEYS.has(normalized)) return true;
  return BANNED_OUTCOME_KEYS.some((key) => {
    const normalizedKey = normalizeFieldName(key);
    return normalized === normalizedKey || normalized.includes(normalizedKey);
  });
}

function isAllowedOutcomeGovernanceField(field, location) {
  if (!OUTCOME_GOVERNANCE_KEYS.has(String(field))) return false;
  if (location === 'root.governance') return true;
  return field === 'noOutcomeFieldsRead' && location === 'root.phaseB';
}

function assertNoOutcomeFields(value, location = 'root') {
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertNoOutcomeFields(item, `${location}[${index}]`));
    return true;
  }
  if (!value || typeof value !== 'object') return true;
  for (const [key, child] of Object.entries(value)) {
    if (!isAllowedOutcomeGovernanceField(key, location)
      && isForbiddenOutcomeField(key)) {
      const error = new Error(`Forbidden outcome field at ${location}.${key}`);
      error.code = 'FORBIDDEN_OUTCOME_FIELD';
      throw error;
    }
    assertNoOutcomeFields(child, `${location}.${key}`);
  }
  return true;
}

function toEpoch(value) {
  const epoch = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isFinite(epoch) ? epoch : null;
}

function toIso(epoch) {
  return Number.isFinite(epoch) ? new Date(epoch).toISOString() : null;
}

function formatterFor(timeZone) {
  if (!FORMATTERS.has(timeZone)) {
    FORMATTERS.set(timeZone, new Intl.DateTimeFormat('en-CA', {
      timeZone,
      calendar: 'gregory',
      numberingSystem: 'latn',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }));
  }
  return FORMATTERS.get(timeZone);
}

function zoneParts(epoch, timeZone) {
  const values = Object.fromEntries(
    formatterFor(timeZone)
      .formatToParts(new Date(epoch))
      .filter((part) => part.type !== 'literal')
      .map((part) => [part.type, Number(part.value)]),
  );
  return {
    year: values.year,
    month: values.month,
    day: values.day,
    hour: values.hour,
    minute: values.minute,
    second: values.second,
  };
}

function sameWallClock(left, right) {
  return ['year', 'month', 'day', 'hour', 'minute', 'second']
    .every((key) => left[key] === right[key]);
}

function parseIsoWallClock(value) {
  const match = String(value || '').match(
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{3})?)?Z$/,
  );
  if (!match) return null;
  return {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
    hour: Number(match[4]),
    minute: Number(match[5]),
    second: Number(match[6] || 0),
  };
}

function wallClockEpochCandidates(value, timeZone) {
  const wall = parseIsoWallClock(value);
  if (!wall) return [];
  const naive = Date.UTC(
    wall.year,
    wall.month - 1,
    wall.day,
    wall.hour,
    wall.minute,
    wall.second,
  );
  const candidates = [];
  const candidateOffsets = timeZone === 'Europe/Helsinki'
    ? [120, 180]
    : Array.from({ length: 113 }, (_, index) => -14 * 60 + index * 15);
  for (const offset of candidateOffsets) {
    const epoch = naive - (offset * 60000);
    if (sameWallClock(zoneParts(epoch, timeZone), wall)) candidates.push(epoch);
  }
  return [...new Set(candidates)].sort((left, right) => left - right);
}

function mapCacheTimestamp(value, hypothesis) {
  if (!hypothesis || !hypothesis.kind) {
    return { status: 'invalid_hypothesis', epoch: null };
  }
  if (hypothesis.kind === 'fixed') {
    const rawEpoch = toEpoch(value);
    return Number.isFinite(rawEpoch)
      ? {
        status: 'ok',
        epoch: rawEpoch - (Number(hypothesis.brokerOffsetMinutes || 0) * 60000),
      }
      : { status: 'invalid_timestamp', epoch: null };
  }
  if (hypothesis.kind === 'iana_wall_clock') {
    const candidates = wallClockEpochCandidates(value, hypothesis.timeZone);
    if (candidates.length === 1) return { status: 'ok', epoch: candidates[0] };
    return {
      status: candidates.length ? 'ambiguous_wall_clock' : 'nonexistent_wall_clock',
      epoch: null,
    };
  }
  return { status: 'unsupported_hypothesis', epoch: null };
}

function timeZoneOffsetMinutes(epoch, timeZone) {
  const parts = zoneParts(epoch, timeZone);
  const asUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
  return Math.round((asUtc - epoch) / 60000);
}

function newYorkParts(epoch) {
  const parts = zoneParts(epoch, 'America/New_York');
  const weekday = new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay();
  const offsetMinutes = timeZoneOffsetMinutes(epoch, 'America/New_York');
  return {
    ...parts,
    date: `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`,
    minuteOfDay: parts.hour * 60 + parts.minute,
    weekday,
    offsetMinutes,
    dstRegime: offsetMinutes === -240 ? 'NEW_YORK_DST' : 'NEW_YORK_STANDARD',
  };
}

function projectCandle(row) {
  return {
    time: String(row?.time || ''),
    open: Number(row?.open),
    high: Number(row?.high),
    low: Number(row?.low),
    close: Number(row?.close),
    tickVolume: Number(row?.tickVolume),
  };
}

function auditRows(rows, from, to) {
  const fromEpoch = toEpoch(from);
  const toEpochExclusive = toEpoch(to);
  let previous = null;
  const seen = new Set();
  let invalidTimeCount = 0;
  let duplicateCount = 0;
  let outOfOrderCount = 0;
  let hasRequiredFields = true;
  let invalidGeometryCount = 0;
  for (const row of rows) {
    const epoch = toEpoch(row.time);
    if (!Number.isFinite(epoch) || epoch < fromEpoch || epoch >= toEpochExclusive) {
      invalidTimeCount += 1;
    }
    if (seen.has(epoch)) duplicateCount += 1;
    seen.add(epoch);
    if (previous != null && epoch <= previous) outOfOrderCount += 1;
    previous = epoch;
    if (!['open', 'high', 'low', 'close', 'tickVolume']
      .every((key) => Number.isFinite(Number(row[key])))) {
      hasRequiredFields = false;
    } else if (Number(row.tickVolume) < 0
      || Number(row.high) < Math.max(Number(row.open), Number(row.close))
      || Number(row.low) > Math.min(Number(row.open), Number(row.close))
      || Number(row.high) < Number(row.low)) {
      invalidGeometryCount += 1;
    }
  }
  return {
    count: rows.length,
    first: rows.length ? rows[0].time : null,
    last: rows.length ? rows[rows.length - 1].time : null,
    invalidTimeCount,
    duplicateCount,
    outOfOrderCount,
    hasRequiredFields,
    invalidGeometryCount,
  };
}

function loadCache(timeframe, from = DATA_FROM, to = PRE_HOLDOUT_TO) {
  const directory = path.join(CACHE_ROOT, timeframe);
  const manifestPath = path.join(directory, 'manifest.json');
  const manifestBytes = fs.readFileSync(manifestPath);
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  const fromEpoch = toEpoch(from);
  const toEpochExclusive = toEpoch(to);
  const chunks = Object.values(manifest.chunks || {})
    .filter((chunk) => toEpoch(chunk.to) >= fromEpoch && toEpoch(chunk.from) < toEpochExclusive)
    .sort((left, right) => String(left.from).localeCompare(String(right.from)));
  const rows = [];
  for (const chunk of chunks) {
    const bytes = fs.readFileSync(path.join(directory, chunk.file));
    const parsed = JSON.parse(zlib.gunzipSync(bytes).toString('utf8'));
    for (const source of parsed) {
      const epoch = toEpoch(source.time);
      if (epoch >= fromEpoch && epoch < toEpochExclusive) rows.push(projectCandle(source));
    }
  }
  rows.sort((left, right) => toEpoch(left.time) - toEpoch(right.time));
  const audit = auditRows(rows, from, to);
  if (audit.invalidTimeCount || audit.duplicateCount || audit.outOfOrderCount
    || !audit.hasRequiredFields || audit.invalidGeometryCount) {
    const error = new Error(`Invalid ${SYMBOL} ${timeframe} cache input`);
    error.code = 'INVALID_CACHE_INPUT';
    error.audit = audit;
    throw error;
  }
  return {
    timeframe,
    manifest,
    manifestPath,
    manifestSha256: sha256(manifestBytes),
    seriesSha256: sha256(Buffer.from(JSON.stringify(rows))),
    rows,
    audit,
    overlappingFailedRanges: Array.isArray(manifest.failedRanges)
      ? manifest.failedRanges.filter(
        (range) => toEpoch(range.to) > fromEpoch && toEpoch(range.from) < toEpochExclusive,
      )
      : [],
    overlappingMissingRanges: Array.isArray(manifest.missingRanges)
      ? manifest.missingRanges.filter(
        (range) => toEpoch(range.to) > fromEpoch && toEpoch(range.from) < toEpochExclusive,
      )
      : [],
  };
}

function mapCandles(candles, hypothesis) {
  const mapped = [];
  const statusCounts = {};
  for (const candle of candles) {
    const result = mapCacheTimestamp(candle.time, hypothesis);
    statusCounts[result.status] = (statusCounts[result.status] || 0) + 1;
    if (result.status !== 'ok') continue;
    mapped.push({
      ...candle,
      sourceEpoch: toEpoch(candle.time),
      mappedEpoch: result.epoch,
      ny: newYorkParts(result.epoch),
    });
  }
  return { rows: mapped, statusCounts };
}

function groupMappedByNewYorkDate(mappedRows) {
  const groups = new Map();
  for (const row of mappedRows) {
    const date = row.ny.date;
    if (!groups.has(date)) {
      groups.set(date, {
        date,
        weekday: row.ny.weekday,
        dstRegime: row.ny.dstRegime,
        byMinute: new Map(),
        duplicateMinutes: new Set(),
      });
    }
    const group = groups.get(date);
    const minute = row.ny.minuteOfDay;
    if (group.byMinute.has(minute)) {
      group.duplicateMinutes.add(minute);
      group.byMinute.delete(minute);
    } else if (!group.duplicateMinutes.has(minute)) {
      group.byMinute.set(minute, row);
    }
  }
  return groups;
}

function minuteRange(start, end) {
  const values = [];
  for (let minute = start; minute <= end; minute += 1) values.push(minute);
  return values;
}

function rankOfMinute(volumeByMinute, targetMinute) {
  const target = volumeByMinute.get(targetMinute);
  if (!Number.isFinite(target)) return null;
  return 1 + [...volumeByMinute.values()].filter((value) => value > target).length;
}

function weekdayForDate(date) {
  return new Date(`${date}T12:00:00.000Z`).getUTCDay();
}

function toDateKey(year, monthIndex, day) {
  return `${year}-${String(monthIndex + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function addDaysToDateKey(dateKey, days) {
  const date = new Date(`${dateKey}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function getNthWeekdayDateKey(year, monthIndex, weekday, occurrence) {
  const firstWeekday = new Date(Date.UTC(year, monthIndex, 1)).getUTCDay();
  const day = 1
    + ((weekday - firstWeekday + 7) % 7)
    + ((occurrence - 1) * 7);
  return toDateKey(year, monthIndex, day);
}

function getLastWeekdayDateKey(year, monthIndex, weekday) {
  const lastDay = new Date(Date.UTC(year, monthIndex + 1, 0));
  const day = lastDay.getUTCDate()
    - ((lastDay.getUTCDay() - weekday + 7) % 7);
  return toDateKey(year, monthIndex, day);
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
  const weekday = weekdayForDate(dateKey);
  if (weekday === 6) exceptionDates.add(addDaysToDateKey(dateKey, -1));
  if (weekday === 0) exceptionDates.add(addDaysToDateKey(dateKey, 1));
}

function getFrozenUsIndexExceptionDates(year) {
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
  [
    toDateKey(year, 0, 1),
    toDateKey(year, 5, 19),
    toDateKey(year, 6, 4),
    toDateKey(year, 11, 25),
  ].forEach((dateKey) => addObservedDate(dates, dateKey));
  return dates;
}

function frozenExpectedUsIndexSessionDates(startDate, endDate) {
  if (!startDate || !endDate || startDate > endDate) return [];
  const exceptions = new Set();
  for (let year = Number(startDate.slice(0, 4));
    year <= Number(endDate.slice(0, 4));
    year += 1) {
    for (const date of getFrozenUsIndexExceptionDates(year)) exceptions.add(date);
  }
  const dates = [];
  const cursor = new Date(`${startDate}T12:00:00.000Z`);
  const end = new Date(`${endDate}T12:00:00.000Z`);
  while (cursor <= end) {
    const date = cursor.toISOString().slice(0, 10);
    const weekday = cursor.getUTCDay();
    if (weekday >= 1 && weekday <= 5 && !exceptions.has(date)) dates.push(date);
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return dates;
}

function summarizeWeekendClosures(mappedRows) {
  const ordered = [...mappedRows].sort((left, right) => left.mappedEpoch - right.mappedEpoch);
  const samples = [];
  for (let index = 1; index < ordered.length; index += 1) {
    const previous = ordered[index - 1];
    const current = ordered[index];
    const gapHours = (current.mappedEpoch - previous.mappedEpoch) / 3600000;
    if (gapHours < 24 || gapHours > 96) continue;
    const previousSourceWeekday = new Date(previous.sourceEpoch).getUTCDay();
    const currentSourceWeekday = new Date(current.sourceEpoch).getUTCDay();
    if (previousSourceWeekday !== 5 || currentSourceWeekday !== 1) continue;
    const previousClockDelta = Math.abs(
      previous.ny.minuteOfDay - PHASE_A_CLOCK_CONTRACT.expectedWeekendPreviousMinute,
    );
    const currentClockDelta = Math.abs(
      current.ny.minuteOfDay - PHASE_A_CLOCK_CONTRACT.expectedWeekendCurrentMinute,
    );
    const aligned = previous.ny.weekday === 5
      && current.ny.weekday === 0
      && previousClockDelta <= PHASE_A_CLOCK_CONTRACT.weekendClockToleranceMinutes
      && currentClockDelta <= PHASE_A_CLOCK_CONTRACT.weekendClockToleranceMinutes;
    samples.push({
      previous: previous.time,
      current: current.time,
      previousNewYork: `${previous.ny.date} ${String(previous.ny.hour).padStart(2, '0')}:${String(previous.ny.minute).padStart(2, '0')}`,
      currentNewYork: `${current.ny.date} ${String(current.ny.hour).padStart(2, '0')}:${String(current.ny.minute).padStart(2, '0')}`,
      aligned,
    });
  }
  const alignedCount = samples.filter((sample) => sample.aligned).length;
  return {
    samples: samples.length,
    alignedCount,
    alignmentRate: samples.length ? round(alignedCount / samples.length) : 0,
    examples: samples.slice(0, 8),
  };
}

function aggregateM1ToM5(m1Rows) {
  const groups = new Map();
  for (const row of m1Rows) {
    const epoch = toEpoch(row.time);
    const bucketEpoch = Math.floor(epoch / 300000) * 300000;
    if (!groups.has(bucketEpoch)) groups.set(bucketEpoch, []);
    groups.get(bucketEpoch).push(row);
  }
  const aggregated = new Map();
  for (const [bucketEpoch, rows] of groups.entries()) {
    rows.sort((left, right) => toEpoch(left.time) - toEpoch(right.time));
    const exact = rows.length === 5
      && rows.every((row, index) => toEpoch(row.time) === bucketEpoch + index * 60000);
    if (!exact) continue;
    aggregated.set(bucketEpoch, {
      time: toIso(bucketEpoch),
      open: rows[0].open,
      high: Math.max(...rows.map((row) => row.high)),
      low: Math.min(...rows.map((row) => row.low)),
      close: rows[4].close,
      tickVolume: rows.reduce((sum, row) => sum + row.tickVolume, 0),
    });
  }
  return aggregated;
}

function numbersEqual(left, right, tolerance = 1e-9) {
  return Number.isFinite(left)
    && Number.isFinite(right)
    && Math.abs(left - right) <= tolerance;
}

function evaluateM1M5StartLabelParity(m1Rows, m5Rows, gates = PHASE_A_GATES) {
  const aggregated = aggregateM1ToM5(m1Rows);
  const m5ByEpoch = new Map(m5Rows.map((row) => [toEpoch(row.time), row]));
  let sharedGroups = 0;
  let matchedGroups = 0;
  for (const [epoch, synthetic] of aggregated.entries()) {
    const stored = m5ByEpoch.get(epoch);
    if (!stored) continue;
    sharedGroups += 1;
    const matches = ['open', 'high', 'low', 'close', 'tickVolume']
      .every((field) => numbersEqual(synthetic[field], stored[field]));
    if (matches) matchedGroups += 1;
  }
  const coverageRate = m5Rows.length ? sharedGroups / m5Rows.length : 0;
  const matchRate = sharedGroups ? matchedGroups / sharedGroups : 0;
  return {
    completeM1Groups: aggregated.size,
    storedM5Rows: m5Rows.length,
    sharedGroups,
    matchedGroups,
    coverageRate: round(coverageRate),
    matchRate: round(matchRate),
    startLabelSupported: sharedGroups >= gates.minimumParitySharedGroups
      && coverageRate >= gates.minimumParityCoverageRate
      && matchRate >= gates.minimumParityMatchRate,
  };
}

function evaluateTimeHypothesis({
  candles,
  hypothesis,
  parity,
  gates = PHASE_A_GATES,
}) {
  const mapped = mapCandles(candles, hypothesis);
  const grouped = groupMappedByNewYorkDate(mapped.rows);
  const expectedDates = frozenExpectedUsIndexSessionDates(
    DATA_FROM.slice(0, 10),
    addDaysToDateKey(PRE_HOLDOUT_TO.slice(0, 10), -1),
  );
  const cashMinutes = minuteRange(
    PHASE_A_CLOCK_CONTRACT.cashSessionStartMinute,
    PHASE_A_CLOCK_CONTRACT.cashSessionEndMinute,
  );
  const openMinutes = minuteRange(
    PHASE_A_CLOCK_CONTRACT.openWindowStartMinute,
    PHASE_A_CLOCK_CONTRACT.openWindowEndMinute,
  );
  const closeMinutes = minuteRange(
    PHASE_A_CLOCK_CONTRACT.closeWindowStartMinute,
    PHASE_A_CLOCK_CONTRACT.closeWindowEndMinute,
  );
  const cashComplete = expectedDates
    .map((date) => grouped.get(date))
    .filter((group) => group && cashMinutes.every((minute) => group.byMinute.has(minute)));
  const openDaily = expectedDates
    .map((date) => grouped.get(date))
    .filter((group) => group && openMinutes.every((minute) => group.byMinute.has(minute)))
    .map((group) => {
      const profile = new Map(
        openMinutes.map((minute) => [minute, group.byMinute.get(minute).tickVolume]),
      );
      return {
        date: group.date,
        dstRegime: group.dstRegime,
        rank: rankOfMinute(profile, PHASE_A_CLOCK_CONTRACT.openTargetMinute),
        group,
      };
    });
  const closeDaily = expectedDates
    .map((date) => grouped.get(date))
    .filter((group) => group && closeMinutes.every((minute) => group.byMinute.has(minute)))
    .map((group) => {
      const profile = new Map(
        closeMinutes.map((minute) => [minute, group.byMinute.get(minute).tickVolume]),
      );
      return {
        date: group.date,
        dstRegime: group.dstRegime,
        rank: rankOfMinute(profile, PHASE_A_CLOCK_CONTRACT.closeTargetMinute),
        group,
      };
    });
  const medianProfile = (rows, minutes) => new Map(minutes.map((minute) => [
    minute,
    median(rows.map((row) => row.group.byMinute.get(minute).tickVolume)),
  ]));
  const openAggregateProfile = medianProfile(openDaily, openMinutes);
  const closeAggregateProfile = medianProfile(closeDaily, closeMinutes);
  const openTopThreeRate = openDaily.length
    ? openDaily.filter((row) => row.rank <= 3).length / openDaily.length
    : 0;
  const closeTopFiveRate = closeDaily.length
    ? closeDaily.filter((row) => row.rank <= 5).length / closeDaily.length
    : 0;
  const regimeRows = ['NEW_YORK_STANDARD', 'NEW_YORK_DST'].map((regime) => {
    const openRows = openDaily.filter((row) => row.dstRegime === regime);
    const closeRows = closeDaily.filter((row) => row.dstRegime === regime);
    const openRate = openRows.length
      ? openRows.filter((row) => row.rank <= 3).length / openRows.length
      : 0;
    const closeRate = closeRows.length
      ? closeRows.filter((row) => row.rank <= 5).length / closeRows.length
      : 0;
    return {
      regime,
      openEligibleDays: openRows.length,
      closeEligibleDays: closeRows.length,
      openTopThreeRate: round(openRate),
      closeTopFiveRate: round(closeRate),
      openAggregateRank: rankOfMinute(
        medianProfile(openRows, openMinutes),
        PHASE_A_CLOCK_CONTRACT.openTargetMinute,
      ),
      closeAggregateRank: rankOfMinute(
        medianProfile(closeRows, closeMinutes),
        PHASE_A_CLOCK_CONTRACT.closeTargetMinute,
      ),
      passes: openRows.length >= gates.minimumRegimeDays
        && closeRows.length >= gates.minimumRegimeDays
        && openRate >= gates.minimumRegimeOpenTopThreeRate
        && closeRate >= gates.minimumRegimeCloseTopFiveRate,
    };
  });
  const weekendClosure = summarizeWeekendClosures(mapped.rows);
  const sessionCompleteRate = expectedDates.length
    ? cashComplete.length / expectedDates.length
    : 0;
  const openAggregateRank = rankOfMinute(
    openAggregateProfile,
    PHASE_A_CLOCK_CONTRACT.openTargetMinute,
  );
  const closeAggregateRank = rankOfMinute(
    closeAggregateProfile,
    PHASE_A_CLOCK_CONTRACT.closeTargetMinute,
  );
  const checks = {
    openVolumeClock: openTopThreeRate >= gates.minimumOpenDailyTopThreeRate
      && openAggregateRank <= gates.maximumOpenAggregateRank,
    closeVolumeClock: closeTopFiveRate >= gates.minimumCloseDailyTopFiveRate
      && closeAggregateRank <= gates.maximumCloseAggregateRank,
    dstConsistency: regimeRows.every((row) => row.passes),
    eventWindowCompleteness: cashComplete.length >= gates.minimumCompleteNormalCloseDays
      && sessionCompleteRate >= gates.minimumSessionCompleteRate,
    weekendClosurePattern: weekendClosure.samples >= gates.minimumWeekendSamples
      && weekendClosure.alignmentRate >= gates.minimumWeekendAlignmentRate,
    m1M5StartLabelParity: parity.startLabelSupported === true,
  };
  const diagnostic = {
    id: hypothesis.id,
    label: hypothesis.label,
    selectedBy: [...TIME_SELECTION_CATEGORIES],
    checks,
    allPass: TIME_SELECTION_CATEGORIES.every((category) => checks[category] === true),
    mappingStatusCounts: mapped.statusCounts,
    calendarVersion: PHASE_A_CLOCK_CONTRACT.calendarVersion,
    expectedNormalCloseDays: expectedDates.length,
    completeNormalCloseDays: cashComplete.length,
    sessionCompleteRate: round(sessionCompleteRate),
    openEligibleDays: openDaily.length,
    closeEligibleDays: closeDaily.length,
    openDailyTopThreeRate: round(openTopThreeRate),
    closeDailyTopFiveRate: round(closeTopFiveRate),
    openAggregateRank,
    closeAggregateRank,
    regimeRows,
    weekendClosure,
  };
  assertNoOutcomeFields(diagnostic);
  return diagnostic;
}

function selectTimeContract(diagnostics = []) {
  assertNoOutcomeFields(diagnostics);
  for (const diagnostic of diagnostics) {
    const unknown = Object.keys(diagnostic?.checks || {})
      .filter((key) => !TIME_SELECTION_CATEGORIES.includes(key));
    if (unknown.length) {
      const error = new Error(`Unknown time selection categories: ${unknown.join(', ')}`);
      error.code = 'INVALID_TIME_SELECTION_CATEGORY';
      throw error;
    }
  }
  const passing = diagnostics.filter((row) => row.allPass === true);
  if (passing.length !== 1) {
    return {
      status: 'STOP_DATA_CONTRACT',
      selectedHypothesisId: null,
      passingHypothesisIds: passing.map((row) => row.id),
      reason: passing.length ? 'multiple_time_hypotheses_passed' : 'no_time_hypothesis_passed',
    };
  }
  return {
    status: 'PASS_UNIQUE_EMPIRICAL_TIME_CONTRACT',
    selectedHypothesisId: passing[0].id,
    passingHypothesisIds: [passing[0].id],
    reason: 'unique_non_revenue_time_evidence_winner',
  };
}

function sessionFromMinuteMap(date, group, anchorMinute) {
  const { byMinute } = group;
  const priceOffsets = minuteRange(
    SIGNAL_CONTRACT.displacementStartOffsetMinutes,
    SIGNAL_CONTRACT.confirmationOffsetsMinutes[1],
  );
  if (!priceOffsets.every((offset) => byMinute.has(anchorMinute + offset))) return null;
  const decisionRow = byMinute.get(anchorMinute + SIGNAL_CONTRACT.decisionOffsetMinutes);
  if (!decisionRow) return null;
  const preBars = minuteRange(
    SIGNAL_CONTRACT.displacementStartOffsetMinutes,
    SIGNAL_CONTRACT.displacementEndOffsetMinutes,
  ).map((offset) => byMinute.get(anchorMinute + offset));
  const lastTenBars = minuteRange(
    SIGNAL_CONTRACT.lastVolumeWindowStartOffsetMinutes,
    SIGNAL_CONTRACT.displacementEndOffsetMinutes,
  ).map((offset) => byMinute.get(anchorMinute + offset));
  const start = preBars[0];
  const preClose = preBars[preBars.length - 1];
  const displacement = preClose.close - start.open;
  const pathDistance = preBars.reduce(
    (sum, bar) => sum + Math.abs(bar.close - bar.open),
    0,
  );
  const preHigh = Math.max(...preBars.map((bar) => bar.high));
  const preLow = Math.min(...preBars.map((bar) => bar.low));
  const preRange = preHigh - preLow;
  return {
    date,
    anchorMinute,
    mappedAnchorEpoch: byMinute.get(anchorMinute).mappedEpoch,
    mappedDecisionEpoch: decisionRow.mappedEpoch,
    dstRegime: byMinute.get(anchorMinute).ny.dstRegime,
    displacement,
    direction: displacement > 0 ? 'SHORT' : displacement < 0 ? 'LONG' : 'FLAT',
    directionalEfficiency: pathDistance > 0 ? Math.abs(displacement) / pathDistance : null,
    preHigh,
    preLow,
    preClose: preClose.close,
    closeLocation: preRange > 0 ? (preClose.close - preLow) / preRange : null,
    lastTenVolume: lastTenBars.reduce((sum, bar) => sum + bar.tickVolume, 0),
    eventClose: byMinute.get(anchorMinute).close,
    firstConfirmation: byMinute.get(anchorMinute + 1),
    secondConfirmation: byMinute.get(anchorMinute + 2),
    nextTimestampExists: true,
  };
}

function buildCompleteSessions(grouped, anchorMinute) {
  const sessions = [];
  for (const [date, group] of grouped.entries()) {
    if (group.weekday < 1 || group.weekday > 5) continue;
    const session = sessionFromMinuteMap(date, group, anchorMinute);
    if (session) sessions.push(session);
  }
  return sessions.sort((left, right) => left.mappedAnchorEpoch - right.mappedAnchorEpoch);
}

function previousCompleteSessions(sessions, index, count = SIGNAL_CONTRACT.rollingSessions) {
  const current = sessions[index];
  const history = sessions.slice(Math.max(0, index - count), index);
  if (current && history.some((row) => row.mappedAnchorEpoch >= current.mappedAnchorEpoch)) {
    const error = new Error('Rolling context contains the current or a later session');
    error.code = 'ROLLING_CONTEXT_LEAKAGE';
    throw error;
  }
  return history;
}

function qualifiesConfirmations(session) {
  if (!session || !['LONG', 'SHORT'].includes(session.direction)) {
    return {
      confirmation1: false,
      confirmation2: false,
      sufficientUnwind: false,
      unwindFraction: null,
    };
  }
  const { firstConfirmation: first, secondConfirmation: second } = session;
  const positivePressure = session.direction === 'SHORT';
  const confirmation1 = positivePressure
    ? first.close < first.open
    : first.close > first.open;
  const confirmation2 = positivePressure
    ? second.close < second.open && second.close < first.close
    : second.close > second.open && second.close > first.close;
  const unwindDistance = positivePressure
    ? Math.max(0, session.eventClose - second.close)
    : Math.max(0, second.close - session.eventClose);
  const unwindFraction = Math.abs(session.displacement) > 0
    ? unwindDistance / Math.abs(session.displacement)
    : 0;
  return {
    confirmation1,
    confirmation2,
    sufficientUnwind: confirmation1
      && confirmation2
      && unwindFraction >= SIGNAL_CONTRACT.minimumUnwindFraction,
    unwindFraction: round(unwindFraction),
  };
}

function assertDailyEventLimit(events = []) {
  const counts = new Map();
  for (const event of events) {
    counts.set(event.date, (counts.get(event.date) || 0) + 1);
    if (counts.get(event.date) > SIGNAL_CONTRACT.dailyMaximumEvents) {
      const error = new Error(`Daily event limit exceeded for ${event.date}`);
      error.code = 'DAILY_EVENT_LIMIT_BREACH';
      throw error;
    }
  }
  return true;
}

function buildSignalFunnel({
  grouped,
  anchorMinute = SIGNAL_CONTRACT.anchorMinuteNewYork,
  zEntry = SIGNAL_CONTRACT.zEntry,
  perturbationMinutes = 0,
}) {
  const effectiveAnchorMinute = anchorMinute + perturbationMinutes;
  const sessions = buildCompleteSessions(grouped, effectiveAnchorMinute);
  const counts = {
    completeEventDays: sessions.length,
    rollingReady: 0,
    robustZReady: 0,
    rawImbalances: 0,
    directionalEfficiency: 0,
    lastTenVolume: 0,
    closeLocation: 0,
    confirmation1: 0,
    confirmation2: 0,
    sufficientUnwind: 0,
    confirmedIndependentEvents: 0,
  };
  const events = [];
  for (let index = 0; index < sessions.length; index += 1) {
    const session = sessions[index];
    const history = previousCompleteSessions(sessions, index);
    if (history.length < SIGNAL_CONTRACT.rollingSessions) continue;
    counts.rollingReady += 1;
    const center = median(history.map((row) => row.displacement));
    const scaleMad = mad(history.map((row) => row.displacement), center);
    const robustScale = Number.isFinite(scaleMad) ? 1.4826 * scaleMad : null;
    const volumeMedian = median(history.map((row) => row.lastTenVolume));
    if (!(robustScale > 0) || !(volumeMedian > 0)) continue;
    counts.robustZReady += 1;
    const z = (session.displacement - center) / robustScale;
    if (Math.abs(z) < zEntry || session.direction === 'FLAT') continue;
    counts.rawImbalances += 1;
    if (session.directionalEfficiency < SIGNAL_CONTRACT.minimumDirectionalEfficiency) continue;
    counts.directionalEfficiency += 1;
    const volumeRatio = session.lastTenVolume / volumeMedian;
    if (volumeRatio < SIGNAL_CONTRACT.minimumLastTenVolumeRatio) continue;
    counts.lastTenVolume += 1;
    const closePass = session.direction === 'SHORT'
      ? session.closeLocation >= SIGNAL_CONTRACT.minimumCloseLocationFraction
      : session.closeLocation <= (1 - SIGNAL_CONTRACT.minimumCloseLocationFraction);
    if (!closePass) continue;
    counts.closeLocation += 1;
    const confirmation = qualifiesConfirmations(session);
    if (!confirmation.confirmation1) continue;
    counts.confirmation1 += 1;
    if (!confirmation.confirmation2) continue;
    counts.confirmation2 += 1;
    if (!confirmation.sufficientUnwind) continue;
    counts.sufficientUnwind += 1;
    if (!session.nextTimestampExists) continue;
    events.push({
      date: session.date,
      month: session.date.slice(0, 7),
      direction: session.direction,
      dstRegime: session.dstRegime,
      anchorMinute,
      perturbationMinutes,
      decisionTime: toIso(session.mappedDecisionEpoch),
      z: round(z),
      directionalEfficiency: round(session.directionalEfficiency),
      lastTenVolumeRatio: round(volumeRatio),
      closeLocation: round(session.closeLocation),
      unwindFraction: confirmation.unwindFraction,
      rollingHistoryFirstDate: history[0].date,
      rollingHistoryLastDate: history[history.length - 1].date,
      rollingHistoryCount: history.length,
      currentDateExcludedFromRolling: true,
      nextTimestampExists: true,
      nextPriceRead: false,
    });
  }
  assertDailyEventLimit(events);
  counts.confirmedIndependentEvents = events.length;
  const directionCounts = { LONG: 0, SHORT: 0 };
  const monthCounts = {};
  const dstCounts = { NEW_YORK_STANDARD: 0, NEW_YORK_DST: 0 };
  for (const event of events) {
    directionCounts[event.direction] += 1;
    monthCounts[event.month] = (monthCounts[event.month] || 0) + 1;
    dstCounts[event.dstRegime] = (dstCounts[event.dstRegime] || 0) + 1;
  }
  const result = {
    anchorMinute,
    anchorClock: `${String(Math.floor(anchorMinute / 60)).padStart(2, '0')}:${String(anchorMinute % 60).padStart(2, '0')}`,
    zEntry,
    perturbationMinutes,
    counts,
    directionCounts,
    monthCounts,
    dstCounts,
    events,
  };
  assertNoOutcomeFields(result);
  return result;
}

function eventKey(event) {
  return `${event.date}|${event.direction}`;
}

function compareEventSets(referenceEvents = [], candidateEvents = []) {
  const reference = new Set(referenceEvents.map(eventKey));
  const candidate = new Set(candidateEvents.map(eventKey));
  const intersection = [...reference].filter((key) => candidate.has(key)).length;
  const union = new Set([...reference, ...candidate]).size;
  return {
    referenceCount: reference.size,
    candidateCount: candidate.size,
    intersection,
    union,
    jaccard: union ? round(intersection / union) : 1,
  };
}

function directionAgreement(referenceEvents = [], candidateEvents = []) {
  const reference = new Map(referenceEvents.map((event) => [event.date, event.direction]));
  const candidate = new Map(candidateEvents.map((event) => [event.date, event.direction]));
  const sharedDates = [...reference.keys()].filter((date) => candidate.has(date));
  const matches = sharedDates.filter((date) => reference.get(date) === candidate.get(date)).length;
  return {
    sharedDates: sharedDates.length,
    matches,
    agreementRate: sharedDates.length ? round(matches / sharedDates.length) : 0,
  };
}

function evaluateSignalGate({ base, perturbations, zNeighborhood, placebos }) {
  const total = base.events.length;
  const monthValues = Object.values(base.monthCounts).sort((left, right) => right - left);
  const minority = Math.min(base.directionCounts.LONG, base.directionCounts.SHORT);
  const minorityShare = total ? minority / total : 0;
  const maximumSingleMonthShare = total ? (monthValues[0] || 0) / total : 1;
  const topThreeMonthShare = total
    ? monthValues.slice(0, 3).reduce((sum, value) => sum + value, 0) / total
    : 1;
  const maximumDstRegimeShare = total
    ? Math.max(...Object.values(base.dstCounts)) / total
    : 1;
  const realRate = base.counts.rawImbalances
    ? base.counts.confirmedIndependentEvents / base.counts.rawImbalances
    : 0;
  const pseudoRates = placebos.map((row) => ({
    anchorMinute: row.anchorMinute,
    rawImbalances: row.counts.rawImbalances,
    confirmedIndependentEvents: row.counts.confirmedIndependentEvents,
    confirmedRate: row.counts.rawImbalances
      ? round(row.counts.confirmedIndependentEvents / row.counts.rawImbalances)
      : 0,
  }));
  const maxPseudoRate = Math.max(0, ...pseudoRates.map((row) => row.confirmedRate));
  const realVsPseudo = maxPseudoRate > 0
    ? realRate / maxPseudoRate
    : (realRate > 0 ? Number.POSITIVE_INFINITY : 0);
  const blockers = [];
  const block = (condition, code) => {
    if (condition) blockers.push(code);
  };
  block(base.counts.completeEventDays < PHASE_B_GATES.minimumCompleteEventDays,
    'complete_event_days_below_gate');
  block(base.counts.rawImbalances < PHASE_B_GATES.minimumRawImbalances,
    'raw_imbalances_below_gate');
  block(total < PHASE_B_GATES.minimumConfirmedEvents, 'confirmed_events_below_gate');
  block(base.directionCounts.LONG < PHASE_B_GATES.minimumEventsPerDirection,
    'long_events_below_gate');
  block(base.directionCounts.SHORT < PHASE_B_GATES.minimumEventsPerDirection,
    'short_events_below_gate');
  block(minorityShare < PHASE_B_GATES.minimumMinorityDirectionShare,
    'minority_direction_share_below_gate');
  block(Object.keys(base.monthCounts).length < PHASE_B_GATES.minimumEventMonths,
    'event_months_below_gate');
  block(maximumSingleMonthShare > PHASE_B_GATES.maximumSingleMonthShare,
    'single_month_share_above_gate');
  block(topThreeMonthShare > PHASE_B_GATES.maximumTopThreeMonthShare,
    'top_three_month_share_above_gate');
  block(maximumDstRegimeShare > PHASE_B_GATES.maximumDstRegimeShare,
    'dst_regime_share_above_gate');
  const perturbationRows = perturbations.map((row) => ({
    perturbationMinutes: row.perturbationMinutes,
    ...compareEventSets(base.events, row.events),
  }));
  for (const row of perturbationRows) {
    block(row.jaccard < PHASE_B_GATES.minimumTimePerturbationJaccard,
      `time_${row.perturbationMinutes}_jaccard_below_gate`);
  }
  const zRows = zNeighborhood.map((row) => {
    const ratio = total ? row.events.length / total : (row.events.length ? Infinity : 1);
    return {
      zEntry: row.zEntry,
      eventCount: row.events.length,
      countRatio: round(ratio),
      eventMonths: Object.keys(row.monthCounts).length,
      directionAgreement: directionAgreement(base.events, row.events),
    };
  });
  for (const row of zRows) {
    block(
      row.countRatio < PHASE_B_GATES.zNeighborhoodCountRatio[0]
        || row.countRatio > PHASE_B_GATES.zNeighborhoodCountRatio[1],
      `z_${row.zEntry}_count_ratio_outside_gate`,
    );
    block(
      row.directionAgreement.agreementRate
        < PHASE_B_GATES.minimumZNeighborhoodDirectionAgreement,
      `z_${row.zEntry}_direction_agreement_below_gate`,
    );
    block(
      row.eventMonths < PHASE_B_GATES.minimumZNeighborhoodEventMonths,
      `z_${row.zEntry}_event_months_below_gate`,
    );
  }
  block(realVsPseudo < PHASE_B_GATES.minimumRealVsPseudoConfirmedRateMultiple,
    'real_close_not_distinct_from_pseudo_anchors');
  return {
    status: blockers.length ? 'STOP_SIGNAL_INSTABILITY' : 'PASS_SIGNAL_FUNNEL',
    blockers,
    metrics: {
      totalEvents: total,
      minorityShare: round(minorityShare),
      eventMonths: Object.keys(base.monthCounts).length,
      maximumSingleMonthShare: round(maximumSingleMonthShare),
      topThreeMonthShare: round(topThreeMonthShare),
      maximumDstRegimeShare: round(maximumDstRegimeShare),
      realConfirmedRate: round(realRate),
      pseudoRates,
      realVsPseudoConfirmedRateMultiple: Number.isFinite(realVsPseudo)
        ? round(realVsPseudo)
        : 'INFINITY',
    },
    perturbationRows,
    zRows,
  };
}

function writeOnceReport(outputPath, report) {
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const bytes = Buffer.from(`${JSON.stringify(report, null, 2)}\n`, 'utf8');
  let descriptor;
  try {
    descriptor = fs.openSync(outputPath, 'wx');
    fs.writeFileSync(descriptor, bytes);
  } catch (error) {
    if (error.code === 'EEXIST') {
      const writeOnce = new Error(`Write-once report already exists: ${outputPath}`);
      writeOnce.code = 'WRITE_ONCE_REPORT_EXISTS';
      throw writeOnce;
    }
    throw error;
  } finally {
    if (descriptor != null) fs.closeSync(descriptor);
  }
  return {
    outputPath,
    sha256: sha256(bytes),
  };
}

function runResearch({
  outputPath = DEFAULT_OUTPUT_PATH,
  from = DATA_FROM,
  preHoldoutTo = PRE_HOLDOUT_TO,
} = {}) {
  if (from !== DATA_FROM || preHoldoutTo !== PRE_HOLDOUT_TO) {
    const error = new Error('Frozen half-open range cannot be changed');
    error.code = 'FROZEN_RANGE_MISMATCH';
    throw error;
  }
  const m1 = loadCache('1m', from, preHoldoutTo);
  const m5 = loadCache('5m', from, preHoldoutTo);
  const parity = evaluateM1M5StartLabelParity(m1.rows, m5.rows);
  const diagnostics = TIME_HYPOTHESES.map((hypothesis) => evaluateTimeHypothesis({
    candles: m1.rows,
    hypothesis,
    parity,
  }));
  const selection = selectTimeContract(diagnostics);
  let phaseB = {
    status: 'NOT_RUN_DATA_CONTRACT_FAILED',
    noOutcomeFieldsRead: true,
    futurePriceFieldsRead: false,
  };
  if (selection.status === 'PASS_UNIQUE_EMPIRICAL_TIME_CONTRACT') {
    const selected = TIME_HYPOTHESES.find(
      (hypothesis) => hypothesis.id === selection.selectedHypothesisId,
    );
    const mapped = mapCandles(m1.rows, selected);
    const grouped = groupMappedByNewYorkDate(mapped.rows);
    const base = buildSignalFunnel({ grouped });
    const perturbations = SIGNAL_CONTRACT.timePerturbationsMinutes.map(
      (perturbationMinutes) => buildSignalFunnel({ grouped, perturbationMinutes }),
    );
    const zNeighborhood = SIGNAL_CONTRACT.zNeighborhood.map(
      (zEntry) => buildSignalFunnel({ grouped, zEntry }),
    );
    const placebos = SIGNAL_CONTRACT.pseudoAnchorMinutesNewYork.map(
      (anchorMinute) => buildSignalFunnel({ grouped, anchorMinute }),
    );
    const gate = evaluateSignalGate({ base, perturbations, zNeighborhood, placebos });
    phaseB = {
      status: gate.status,
      noOutcomeFieldsRead: true,
      futurePriceFieldsRead: false,
      base,
      perturbations,
      zNeighborhood,
      placebos,
      gate,
    };
  }
  const finalStatus = selection.status === 'STOP_DATA_CONTRACT'
    ? 'STOP_DATA_CONTRACT'
    : phaseB.status;
  const scriptSha256 = hashFileIfExists(__filename);
  const testSha256 = hashFileIfExists(TEST_PATH);
  const combinedInputHash = sha256(Buffer.from(JSON.stringify({
    researchId: RESEARCH_ID,
    range: { from, to: preHoldoutTo },
    m1ManifestSha256: m1.manifestSha256,
    m1SeriesSha256: m1.seriesSha256,
    m5ManifestSha256: m5.manifestSha256,
    m5SeriesSha256: m5.seriesSha256,
    timeHypotheses: TIME_HYPOTHESES,
    phaseAClockContract: PHASE_A_CLOCK_CONTRACT,
    phaseAGates: PHASE_A_GATES,
    signalContract: SIGNAL_CONTRACT,
    phaseBGates: PHASE_B_GATES,
    scriptSha256,
    testSha256,
  })));
  const report = {
    schemaVersion: 1,
    researchId: RESEARCH_ID,
    generatedAt: new Date().toISOString(),
    purpose: 'Test time/data semantics and no-revenue closing-auction event stability before any strategy or replay exists',
    finalStatus,
    stageCAllowed: finalStatus === 'PASS_SIGNAL_FUNNEL',
    stageCCreated: false,
    governance: {
      exploratoryOnly: true,
      notRevenueEvidence: true,
      notTradingAdvice: true,
      paperLiveBlocked: true,
      outcomePath: 'NOT_READ',
      outcomeFieldsPresent: false,
      noOutcomeFieldsRead: true,
      holdoutOpened: false,
      sealedHoldoutFrom: SEALED_HOLDOUT_FROM,
      sealedHoldoutStatement: 'Rows at or after the half-open boundary were not loaded',
      supersededIterations: [
        {
          path: SUPERSEDED_OUTPUT_PATH,
          sha256: hashFileIfExists(SUPERSEDED_OUTPUT_PATH),
          reason: 'iteration 3 had incomplete outcome-alias coverage and reported whole-manifest failed-range counts without separating overlap with the frozen input range. Its report contained no outcome aliases, Phase B did not run, and STOP was not contaminated.',
        },
        {
          path: EARLIER_SUPERSEDED_OUTPUT_PATH,
          sha256: hashFileIfExists(EARLIER_SUPERSEDED_OUTPUT_PATH),
          reason: 'iteration 2 included holiday long gaps in the weekend-closure denominator; iteration 3 first freezes raw Friday-to-Monday gaps and then scores mapped New York closure clocks. The open/close volume failures and STOP decision are unchanged.',
        },
        {
          path: FIRST_OUTPUT_PATH,
          sha256: hashFileIfExists(FIRST_OUTPUT_PATH),
          reason: 'iteration 1 ranked clock targets over the full cash session, used only observed local dates as its denominator, and treated weekday-only weekend gaps as aligned; it also stopped before Phase B.',
        },
      ],
    },
    officialSourceBoundary: {
      urls: [...OFFICIAL_SOURCE_URLS],
      supported: 'Nasdaq disseminates Closing Cross imbalance information from 15:50 ET and initiates the Closing Cross at 16:00 ET',
      notSupported: 'NAS100 CFD pressure release, broker-cache source epoch lineage, or profitability',
    },
    frozenContract: {
      symbol: SYMBOL,
      inputTimeframes: ['1m', '5m'],
      halfOpenRange: { from, to: preHoldoutTo },
      exactMinuteOnly: true,
      forwardFill: false,
      nearestNeighbor: false,
      timeHypotheses: TIME_HYPOTHESES,
      phaseAClockContract: PHASE_A_CLOCK_CONTRACT,
      phaseAGates: PHASE_A_GATES,
      signalContract: SIGNAL_CONTRACT,
      phaseBGates: PHASE_B_GATES,
    },
    dataIdentity: {
      m1: {
        manifestPath: m1.manifestPath,
        manifestSha256: m1.manifestSha256,
        seriesSha256: m1.seriesSha256,
        inputAudit: m1.audit,
        totalMissingRangeCount: Array.isArray(m1.manifest.missingRanges)
          ? m1.manifest.missingRanges.length
          : 0,
        overlappingMissingRangeCount: m1.overlappingMissingRanges.length,
        totalFailedRangeCount: Array.isArray(m1.manifest.failedRanges)
          ? m1.manifest.failedRanges.length
          : 0,
        overlappingFailedRangeCount: m1.overlappingFailedRanges.length,
        overlappingFailedRanges: m1.overlappingFailedRanges,
      },
      m5: {
        manifestPath: m5.manifestPath,
        manifestSha256: m5.manifestSha256,
        seriesSha256: m5.seriesSha256,
        inputAudit: m5.audit,
        totalMissingRangeCount: Array.isArray(m5.manifest.missingRanges)
          ? m5.manifest.missingRanges.length
          : 0,
        overlappingMissingRangeCount: m5.overlappingMissingRanges.length,
        totalFailedRangeCount: Array.isArray(m5.manifest.failedRanges)
          ? m5.manifest.failedRanges.length
          : 0,
        overlappingFailedRangeCount: m5.overlappingFailedRanges.length,
        overlappingFailedRanges: m5.overlappingFailedRanges,
      },
      combinedInputHash,
    },
    implementationIdentity: {
      scriptPath: __filename,
      scriptSha256,
      focusedTestPath: TEST_PATH,
      focusedTestSha256: testSha256,
    },
    phaseA: {
      status: selection.status,
      parity,
      diagnostics,
      selection,
      timeLineage: {
        formalSourceEpochLineageVerified: false,
        needsReview: true,
        statement: 'Any winner is an empirical cache mapping only; it does not replace raw broker epoch/timezone provenance',
      },
    },
    phaseB,
  };
  assertNoOutcomeFields(report);
  const written = writeOnceReport(outputPath, report);
  return { report, written };
}

function parseCli(argv = process.argv.slice(2)) {
  const options = { outputPath: DEFAULT_OUTPUT_PATH };
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--output') {
      options.outputPath = path.resolve(argv[index + 1]);
      index += 1;
    } else {
      throw new Error(`Unknown argument: ${argv[index]}`);
    }
  }
  return options;
}

function main() {
  const { outputPath } = parseCli();
  const result = runResearch({ outputPath });
  const summary = {
    researchId: result.report.researchId,
    finalStatus: result.report.finalStatus,
    stageCAllowed: result.report.stageCAllowed,
    outputPath: result.written.outputPath,
    outputSha256: result.written.sha256,
    phaseA: result.report.phaseA.selection,
    phaseB: result.report.phaseB.status === 'NOT_RUN_DATA_CONTRACT_FAILED'
      ? { status: result.report.phaseB.status }
      : {
        status: result.report.phaseB.status,
        counts: result.report.phaseB.base.counts,
        directionCounts: result.report.phaseB.base.directionCounts,
        gate: result.report.phaseB.gate,
      },
  };
  process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  process.exitCode = result.report.stageCAllowed ? 0 : 2;
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    process.stderr.write(`${error.stack || error.message}\n`);
    process.exitCode = 1;
  }
}

module.exports = {
  BANNED_OUTCOME_EXACT_KEYS,
  BANNED_OUTCOME_KEYS,
  DATA_FROM,
  DEFAULT_OUTPUT_PATH,
  EARLIER_SUPERSEDED_OUTPUT_PATH,
  FIRST_OUTPUT_PATH,
  PHASE_A_CLOCK_CONTRACT,
  PHASE_A_GATES,
  PHASE_B_GATES,
  PRE_HOLDOUT_TO,
  RESEARCH_ID,
  SEALED_HOLDOUT_FROM,
  SIGNAL_CONTRACT,
  SUPERSEDED_OUTPUT_PATH,
  TIME_HYPOTHESES,
  TIME_SELECTION_CATEGORIES,
  aggregateM1ToM5,
  assertDailyEventLimit,
  assertNoOutcomeFields,
  auditRows,
  buildCompleteSessions,
  buildSignalFunnel,
  compareEventSets,
  directionAgreement,
  evaluateM1M5StartLabelParity,
  evaluateSignalGate,
  evaluateTimeHypothesis,
  frozenExpectedUsIndexSessionDates,
  groupMappedByNewYorkDate,
  mapCacheTimestamp,
  mapCandles,
  newYorkParts,
  previousCompleteSessions,
  qualifiesConfirmations,
  runResearch,
  selectTimeContract,
  sessionFromMinuteMap,
  summarizeWeekendClosures,
  wallClockEpochCandidates,
  writeOnceReport,
};
