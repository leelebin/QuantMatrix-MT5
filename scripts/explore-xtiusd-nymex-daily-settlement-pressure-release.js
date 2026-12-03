'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const RESEARCH_ID = 'XTIUSD_NYMEX_DAILY_SETTLEMENT_PRESSURE_RELEASE_EXPLORATORY_20260727';
const SYMBOL = 'XTIUSD';
const TIMEFRAME = '5m';
const DATA_FROM = '2025-02-01T00:00:00.000Z';
const PRE_HOLDOUT_TO = '2026-03-01T00:00:00.000Z';
const SEALED_HOLDOUT_FROM = PRE_HOLDOUT_TO;
const ROOT = path.resolve(__dirname, '..');
const CACHE_ROOT = path.join(ROOT, 'data', 'trading', 'historical_candles', SYMBOL);
const TEST_PATH = path.join(
  ROOT,
  'tests',
  'explore-xtiusd-nymex-daily-settlement-pressure-release.test.js',
);
const DEFAULT_OUTPUT_PATH = path.join(
  ROOT,
  'reports',
  'xtiusd-nymex-daily-settlement-pressure-release-exploratory-20260727-phase-a.json',
);

const OFFICIAL_SOURCE_URLS = Object.freeze([
  'https://www.cmegroup.com/trading/energy/files/NYMEX_Energy_Futures_Daily_Settlement_Procedure.pdf',
  'https://www.cmegroup.com/trading/about-settlements.html',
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

const SETTLEMENT_CLOCK = Object.freeze({
  officialWindowStartMinuteNewYork: 14 * 60 + 28,
  officialWindowEndMinuteExclusiveNewYork: 14 * 60 + 30,
  proxyBucketStartMinuteNewYork: 14 * 60 + 25,
  proxyBucketEndMinuteExclusiveNewYork: 14 * 60 + 30,
  earliestDecisionMinuteNewYork: 14 * 60 + 30,
  localWindowStartMinuteNewYork: 13 * 60 + 45,
  localWindowEndMinuteNewYork: 14 * 60 + 35,
  priorExactBars: 8,
  expectedMaintenancePreviousMinuteNewYork: 16 * 60 + 55,
  expectedMaintenanceCurrentMinuteNewYork: 18 * 60,
  maintenanceClockToleranceMinutes: 5,
});

const PHASE_A_GATES = Object.freeze({
  minimumCompleteEventDays: 240,
  minimumRegimeEventDays: 70,
  minimumMedianEventVolumeRatio: 1.50,
  minimumLocalWindowTopThreeRate: 0.60,
  minimumRegimeMedianEventVolumeRatio: 1.40,
  minimumRegimeTopThreeRate: 0.55,
  minimumWinnerTopThreeMargin: 0.15,
  minimumWinnerVolumeRatioMargin: 0.25,
  minimumMaintenanceWeekendAlignmentRate: 0.90,
  minimumMaintenanceWeekendSamples: 40,
});

const TIME_SELECTION_CATEGORIES = Object.freeze([
  'eventSupport',
  'eventVolumeClock',
  'dstConsistency',
  'winnerSeparation',
  'maintenanceWeekendClock',
  'startLabelContract',
]);

const BANNED_FIELD_PARTS = Object.freeze([
  'pnl',
  'profit',
  'profitfactor',
  'winrate',
  'expectancy',
  'sharpe',
  'sortino',
  'calmar',
  'cagr',
  'payoff',
  'rmultiple',
  'return',
  'mfe',
  'mae',
  'exitprice',
  'drawdown',
  'equitycurve',
  'future',
  'forward',
  'nextbarclose',
  'nextcandleclose',
  'reward',
  'targethit',
  'stophit',
  'hitrate',
  'outcome',
]);
const BANNED_EXACT_FIELDS = new Set(['pf', 'pl', 'roi']);
const FORMATTERS = new Map();

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function hashFileIfExists(filePath) {
  return filePath && fs.existsSync(filePath) ? sha256(fs.readFileSync(filePath)) : null;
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

function toEpoch(value) {
  const epoch = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isFinite(epoch) ? epoch : null;
}

function normalizeFieldName(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function isForbiddenField(field) {
  const normalized = normalizeFieldName(field);
  if (!normalized) return false;
  if (BANNED_EXACT_FIELDS.has(normalized)) return true;
  return BANNED_FIELD_PARTS.some((part) => normalized.includes(part));
}

function assertNoOutcomeFields(value, location = 'root') {
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertNoOutcomeFields(item, `${location}[${index}]`));
    return true;
  }
  if (!value || typeof value !== 'object') return true;
  for (const [key, child] of Object.entries(value)) {
    if (isForbiddenField(key)) {
      const error = new Error(`Forbidden field at ${location}.${key}`);
      error.code = 'FORBIDDEN_REVENUE_FIELD';
      throw error;
    }
    assertNoOutcomeFields(child, `${location}.${key}`);
  }
  return true;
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
  const offsets = timeZone === 'Europe/Helsinki'
    ? [120, 180]
    : Array.from({ length: 113 }, (_, index) => -14 * 60 + index * 15);
  return [...new Set(offsets
    .map((offset) => naive - offset * 60000)
    .filter((epoch) => sameWallClock(zoneParts(epoch, timeZone), wall)))]
    .sort((left, right) => left - right);
}

function mapCacheTimestamp(value, hypothesis) {
  if (!hypothesis || !hypothesis.kind) {
    return { status: 'invalid_hypothesis', epoch: null };
  }
  if (hypothesis.kind === 'fixed') {
    const sourceEpoch = toEpoch(value);
    return Number.isFinite(sourceEpoch)
      ? {
        status: 'ok',
        epoch: sourceEpoch - Number(hypothesis.brokerOffsetMinutes || 0) * 60000,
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
  const offsetMinutes = timeZoneOffsetMinutes(epoch, 'America/New_York');
  return {
    ...parts,
    date: `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day)
      .padStart(2, '0')}`,
    minuteOfDay: parts.hour * 60 + parts.minute,
    weekday: new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay(),
    offsetMinutes,
    dstRegime: offsetMinutes === -240 ? 'NEW_YORK_DAYLIGHT' : 'NEW_YORK_STANDARD',
  };
}

function projectCandle(row) {
  return {
    time: String(row?.time || ''),
    open: Number(row?.open),
    high: Number(row?.high),
    low: Number(row?.low),
    close: Number(row?.close),
    tickVolume: Number(row?.tickVolume ?? row?.tick_volume ?? row?.volume),
  };
}

function auditRows(rows, from = DATA_FROM, to = PRE_HOLDOUT_TO) {
  const fromEpoch = toEpoch(from);
  const toEpochExclusive = toEpoch(to);
  const seen = new Set();
  let previous = null;
  let invalidTimeCount = 0;
  let duplicateCount = 0;
  let outOfOrderCount = 0;
  let offGridCount = 0;
  let missingRequiredFieldCount = 0;
  let invalidGeometryCount = 0;
  for (const row of rows) {
    const epoch = toEpoch(row.time);
    if (!Number.isFinite(epoch) || epoch < fromEpoch || epoch >= toEpochExclusive) {
      invalidTimeCount += 1;
    }
    if (Number.isFinite(epoch) && epoch % (5 * 60000) !== 0) offGridCount += 1;
    if (seen.has(epoch)) duplicateCount += 1;
    seen.add(epoch);
    if (previous != null && epoch <= previous) outOfOrderCount += 1;
    previous = epoch;
    const required = ['open', 'high', 'low', 'close', 'tickVolume']
      .map((key) => Number(row[key]));
    if (!required.every(Number.isFinite)) {
      missingRequiredFieldCount += 1;
      continue;
    }
    if (Number(row.tickVolume) < 0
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
    offGridCount,
    missingRequiredFieldCount,
    invalidGeometryCount,
  };
}

function overlapsHalfOpen(range, from, to) {
  return toEpoch(range?.to) > toEpoch(from) && toEpoch(range?.from) < toEpoch(to);
}

function loadCache({
  cacheRoot = CACHE_ROOT,
  from = DATA_FROM,
  to = PRE_HOLDOUT_TO,
} = {}) {
  if (from !== DATA_FROM || to !== PRE_HOLDOUT_TO) {
    const error = new Error('Frozen half-open range cannot be changed');
    error.code = 'FROZEN_RANGE_MISMATCH';
    throw error;
  }
  const directory = path.join(cacheRoot, TIMEFRAME);
  const manifestPath = path.join(directory, 'manifest.json');
  const manifestBytes = fs.readFileSync(manifestPath);
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  if (String(manifest.symbol || '').toUpperCase() !== SYMBOL
    || String(manifest.timeframe || '').toLowerCase() !== TIMEFRAME) {
    const error = new Error('Cache identity does not match frozen symbol/timeframe');
    error.code = 'CACHE_IDENTITY_MISMATCH';
    throw error;
  }
  const fromEpoch = toEpoch(from);
  const toEpochExclusive = toEpoch(to);
  const chunks = Object.values(manifest.chunks || {})
    .filter((chunk) => toEpoch(chunk.to) >= fromEpoch && toEpoch(chunk.from) < toEpochExclusive)
    .sort((left, right) => String(left.from).localeCompare(String(right.from)));
  const rows = [];
  const openedChunkFiles = [];
  for (const chunk of chunks) {
    const chunkPath = path.join(directory, chunk.file);
    openedChunkFiles.push(chunk.file);
    const parsed = JSON.parse(zlib.gunzipSync(fs.readFileSync(chunkPath)).toString('utf8'));
    for (const source of parsed) {
      const epoch = toEpoch(source.time);
      if (epoch >= fromEpoch && epoch < toEpochExclusive) rows.push(projectCandle(source));
    }
  }
  const audit = auditRows(rows, from, to);
  if (audit.invalidTimeCount || audit.duplicateCount || audit.outOfOrderCount
    || audit.offGridCount || audit.missingRequiredFieldCount || audit.invalidGeometryCount) {
    const error = new Error('Invalid frozen XTIUSD M5 cache input');
    error.code = 'INVALID_CACHE_INPUT';
    error.audit = audit;
    throw error;
  }
  return {
    timeframe: TIMEFRAME,
    manifest,
    manifestPath,
    manifestSha256: sha256(manifestBytes),
    seriesSha256: sha256(Buffer.from(JSON.stringify(rows))),
    openedChunkFiles,
    rows,
    audit,
    overlappingFailedRanges: Array.isArray(manifest.failedRanges)
      ? manifest.failedRanges.filter((range) => overlapsHalfOpen(range, from, to))
      : [],
  };
}

function mapRows(rows, hypothesis) {
  const mapped = [];
  const mappingStatusCounts = {};
  for (const row of rows) {
    const result = mapCacheTimestamp(row.time, hypothesis);
    mappingStatusCounts[result.status] = (mappingStatusCounts[result.status] || 0) + 1;
    if (result.status !== 'ok') continue;
    mapped.push({
      ...row,
      sourceEpoch: toEpoch(row.time),
      mappedEpoch: result.epoch,
      ny: newYorkParts(result.epoch),
    });
  }
  mapped.sort((left, right) => left.mappedEpoch - right.mappedEpoch);
  return { rows: mapped, mappingStatusCounts };
}

function groupMappedByNewYorkDate(rows) {
  const groups = new Map();
  for (const row of rows) {
    const date = row.ny.date;
    if (!groups.has(date)) {
      groups.set(date, {
        date,
        byMinute: new Map(),
        duplicateMinutes: new Set(),
      });
    }
    const group = groups.get(date);
    if (group.byMinute.has(row.ny.minuteOfDay)) {
      group.duplicateMinutes.add(row.ny.minuteOfDay);
    } else {
      group.byMinute.set(row.ny.minuteOfDay, row);
    }
  }
  return groups;
}

function minuteRange(start, end, step = 5) {
  const result = [];
  for (let minute = start; minute <= end; minute += step) result.push(minute);
  return result;
}

function weekdayDatesBetween(fromDate, toDateExclusive) {
  const dates = [];
  const cursor = new Date(`${fromDate}T12:00:00.000Z`);
  const end = new Date(`${toDateExclusive}T12:00:00.000Z`);
  while (cursor < end) {
    const weekday = cursor.getUTCDay();
    if (weekday >= 1 && weekday <= 5) dates.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return dates;
}

function rankOfTarget(valuesByMinute, targetMinute) {
  const target = Number(valuesByMinute.get(targetMinute));
  if (!Number.isFinite(target)) return null;
  return 1 + [...valuesByMinute.values()].filter((value) => Number(value) > target).length;
}

function evaluateSettlementDay(date, group) {
  const localMinutes = minuteRange(
    SETTLEMENT_CLOCK.localWindowStartMinuteNewYork,
    SETTLEMENT_CLOCK.localWindowEndMinuteNewYork,
  );
  if (!group) return { date, complete: false, reason: 'missing_new_york_date' };
  if (localMinutes.some((minute) => group.duplicateMinutes.has(minute))) {
    return { date, complete: false, reason: 'duplicate_exact_window_minute' };
  }
  if (!localMinutes.every((minute) => group.byMinute.has(minute))) {
    return { date, complete: false, reason: 'missing_exact_window_leg' };
  }
  const event = group.byMinute.get(SETTLEMENT_CLOCK.proxyBucketStartMinuteNewYork);
  const priorMinutes = minuteRange(
    SETTLEMENT_CLOCK.localWindowStartMinuteNewYork,
    SETTLEMENT_CLOCK.proxyBucketStartMinuteNewYork - 5,
  );
  if (priorMinutes.length !== SETTLEMENT_CLOCK.priorExactBars) {
    throw new Error('Frozen prior-bar contract is internally inconsistent');
  }
  const priorMedian = median(priorMinutes.map(
    (minute) => group.byMinute.get(minute).tickVolume,
  ));
  if (!Number.isFinite(priorMedian) || priorMedian <= 0) {
    return { date, complete: false, reason: 'nonpositive_prior_volume_median' };
  }
  const profile = new Map(localMinutes.map(
    (minute) => [minute, group.byMinute.get(minute).tickVolume],
  ));
  const rank = rankOfTarget(profile, SETTLEMENT_CLOCK.proxyBucketStartMinuteNewYork);
  return {
    date,
    complete: true,
    dstRegime: event.ny.dstRegime,
    proxyBucketStartEpoch: event.mappedEpoch,
    proxyBucketEndEpochExclusive:
      event.mappedEpoch + (SETTLEMENT_CLOCK.proxyBucketEndMinuteExclusiveNewYork
        - SETTLEMENT_CLOCK.proxyBucketStartMinuteNewYork) * 60000,
    eventVolumeRatio: round(event.tickVolume / priorMedian),
    localWindowVolumeRank: rank,
    localWindowTopThree: rank <= 3,
  };
}

function clockDistance(left, right) {
  return Math.abs(Number(left) - Number(right));
}

function summarizeMaintenanceWeekendClock(mappedRows) {
  const ordered = [...mappedRows].sort((left, right) => left.mappedEpoch - right.mappedEpoch);
  const samples = [];
  for (let index = 1; index < ordered.length; index += 1) {
    const previous = ordered[index - 1];
    const current = ordered[index];
    const gapMinutes = (current.mappedEpoch - previous.mappedEpoch) / 60000;
    const previousSourceWeekday = new Date(previous.sourceEpoch).getUTCDay();
    const currentSourceWeekday = new Date(current.sourceEpoch).getUTCDay();
    const maintenance = gapMinutes >= 60 && gapMinutes <= 180;
    const weekend = gapMinutes >= 24 * 60 && gapMinutes <= 96 * 60
      && previousSourceWeekday === 5
      && currentSourceWeekday === 1;
    if (!maintenance && !weekend) continue;
    const clocksAligned = clockDistance(
      previous.ny.minuteOfDay,
      SETTLEMENT_CLOCK.expectedMaintenancePreviousMinuteNewYork,
    ) <= SETTLEMENT_CLOCK.maintenanceClockToleranceMinutes
      && clockDistance(
        current.ny.minuteOfDay,
        SETTLEMENT_CLOCK.expectedMaintenanceCurrentMinuteNewYork,
      ) <= SETTLEMENT_CLOCK.maintenanceClockToleranceMinutes;
    const weekdaysAligned = weekend
      ? previous.ny.weekday === 5 && current.ny.weekday === 0
      : previous.ny.date === current.ny.date;
    samples.push({
      kind: weekend ? 'weekend' : 'maintenance',
      previousSourceTime: previous.time,
      currentSourceTime: current.time,
      previousNewYorkDate: previous.ny.date,
      previousNewYorkMinute: previous.ny.minuteOfDay,
      currentNewYorkDate: current.ny.date,
      currentNewYorkMinute: current.ny.minuteOfDay,
      aligned: clocksAligned && weekdaysAligned,
    });
  }
  const alignedCount = samples.filter((sample) => sample.aligned).length;
  return {
    samples: samples.length,
    maintenanceSamples: samples.filter((sample) => sample.kind === 'maintenance').length,
    weekendSamples: samples.filter((sample) => sample.kind === 'weekend').length,
    alignedCount,
    alignmentRate: samples.length ? round(alignedCount / samples.length) : 0,
    examples: samples.slice(0, 8),
  };
}

function buildStartLabelEvidence(rows) {
  const alignedRows = rows.filter((row) => {
    const epoch = toEpoch(row.time);
    return Number.isFinite(epoch) && epoch % (5 * 60000) === 0;
  }).length;
  return {
    required: true,
    proven: false,
    exactFiveMinuteGridRows: alignedRows,
    totalRows: rows.length,
    structuralGridRate: rows.length ? round(alignedRows / rows.length) : 0,
    reason:
      'A single stored M5 series cannot distinguish start labels from end labels without raw source lineage or an independent lower-resolution timestamp contract',
  };
}

function evaluateTimeHypothesis({
  rows,
  hypothesis,
  startLabelEvidence,
  gates = PHASE_A_GATES,
}) {
  const mapped = mapRows(rows, hypothesis);
  const grouped = groupMappedByNewYorkDate(mapped.rows);
  const expectedDates = weekdayDatesBetween(
    DATA_FROM.slice(0, 10),
    PRE_HOLDOUT_TO.slice(0, 10),
  );
  const eventDayRows = expectedDates.map((date) => (
    evaluateSettlementDay(date, grouped.get(date))
  ));
  const complete = eventDayRows.filter((row) => row.complete);
  const medianEventVolumeRatio = round(median(
    complete.map((row) => row.eventVolumeRatio),
  ));
  const localWindowTopThreeRate = complete.length
    ? round(complete.filter((row) => row.localWindowTopThree).length / complete.length)
    : 0;
  const regimeRows = ['NEW_YORK_STANDARD', 'NEW_YORK_DAYLIGHT'].map((regime) => {
    const subset = complete.filter((row) => row.dstRegime === regime);
    const regimeMedianRatio = round(median(subset.map((row) => row.eventVolumeRatio)));
    const regimeTopThreeRate = subset.length
      ? round(subset.filter((row) => row.localWindowTopThree).length / subset.length)
      : 0;
    return {
      regime,
      completeEventDays: subset.length,
      medianEventVolumeRatio: regimeMedianRatio,
      localWindowTopThreeRate: regimeTopThreeRate,
      passes: subset.length >= gates.minimumRegimeEventDays
        && regimeMedianRatio >= gates.minimumRegimeMedianEventVolumeRatio
        && regimeTopThreeRate >= gates.minimumRegimeTopThreeRate,
    };
  });
  const maintenanceWeekendClock = summarizeMaintenanceWeekendClock(mapped.rows);
  const checks = {
    eventSupport: complete.length >= gates.minimumCompleteEventDays,
    eventVolumeClock:
      medianEventVolumeRatio >= gates.minimumMedianEventVolumeRatio
      && localWindowTopThreeRate >= gates.minimumLocalWindowTopThreeRate,
    dstConsistency: regimeRows.every((row) => row.passes),
    winnerSeparation: false,
    maintenanceWeekendClock:
      maintenanceWeekendClock.samples >= gates.minimumMaintenanceWeekendSamples
      && maintenanceWeekendClock.alignmentRate
        >= gates.minimumMaintenanceWeekendAlignmentRate,
    startLabelContract: startLabelEvidence?.proven === true,
  };
  const diagnostic = {
    id: hypothesis.id,
    label: hypothesis.label,
    mappingStatusCounts: mapped.mappingStatusCounts,
    expectedWeekdayDates: expectedDates.length,
    completeEventDays: complete.length,
    incompleteReasonCounts: eventDayRows
      .filter((row) => !row.complete)
      .reduce((counts, row) => ({
        ...counts,
        [row.reason]: (counts[row.reason] || 0) + 1,
      }), {}),
    medianEventVolumeRatio,
    localWindowTopThreeRate,
    regimeRows,
    maintenanceWeekendClock,
    eventDayRows,
    winnerTopThreeMargin: null,
    winnerVolumeRatioMargin: null,
    checks,
    allPass: false,
  };
  assertNoOutcomeFields(diagnostic);
  return diagnostic;
}

function uniqueMaximum(rows, field) {
  const finite = rows.filter((row) => Number.isFinite(Number(row[field])));
  if (!finite.length) return { id: null, value: null, second: null, unique: false };
  const sorted = [...finite].sort((left, right) => Number(right[field]) - Number(left[field]));
  const best = Number(sorted[0][field]);
  const leaders = sorted.filter((row) => Number(row[field]) === best);
  const secondRow = sorted.find((row) => row.id !== leaders[0].id);
  return {
    id: leaders.length === 1 ? leaders[0].id : null,
    value: best,
    second: secondRow ? Number(secondRow[field]) : null,
    unique: leaders.length === 1,
  };
}

function finalizeHypothesisChecks(diagnostics, gates = PHASE_A_GATES) {
  assertNoOutcomeFields(diagnostics);
  const topThreeLeader = uniqueMaximum(diagnostics, 'localWindowTopThreeRate');
  const ratioLeader = uniqueMaximum(diagnostics, 'medianEventVolumeRatio');
  const commonLeaderId = topThreeLeader.unique
    && ratioLeader.unique
    && topThreeLeader.id === ratioLeader.id
    ? topThreeLeader.id
    : null;
  return diagnostics.map((row) => {
    const topThreeMargin = row.id === commonLeaderId
      && Number.isFinite(topThreeLeader.second)
      ? Number(row.localWindowTopThreeRate) - topThreeLeader.second
      : null;
    const ratioMargin = row.id === commonLeaderId
      && Number.isFinite(ratioLeader.second)
      ? Number(row.medianEventVolumeRatio) - ratioLeader.second
      : null;
    const checks = {
      ...row.checks,
      winnerSeparation: Number.isFinite(topThreeMargin)
        && topThreeMargin >= gates.minimumWinnerTopThreeMargin
        && Number.isFinite(ratioMargin)
        && ratioMargin >= gates.minimumWinnerVolumeRatioMargin,
    };
    return {
      ...row,
      winnerTopThreeMargin: round(topThreeMargin),
      winnerVolumeRatioMargin: round(ratioMargin),
      checks,
      allPass: TIME_SELECTION_CATEGORIES.every(
        (category) => checks[category] === true,
      ),
    };
  });
}

function selectTimeContract(diagnostics) {
  assertNoOutcomeFields(diagnostics);
  for (const row of diagnostics) {
    const unknown = Object.keys(row?.checks || {})
      .filter((key) => !TIME_SELECTION_CATEGORIES.includes(key));
    if (unknown.length) {
      const error = new Error(`Unknown time selection categories: ${unknown.join(', ')}`);
      error.code = 'INVALID_TIME_SELECTION_CATEGORY';
      throw error;
    }
  }
  const passing = diagnostics.filter((row) => row.allPass);
  const empiricalPassing = diagnostics.filter((row) => TIME_SELECTION_CATEGORIES
    .filter((category) => category !== 'startLabelContract')
    .every((category) => row.checks[category] === true));
  if (passing.length !== 1) {
    const startLabelUnproven = diagnostics.every(
      (row) => row.checks.startLabelContract !== true,
    );
    return {
      status: 'STOP_DATA_CONTRACT',
      selectedHypothesisId: null,
      passingHypothesisIds: passing.map((row) => row.id),
      empiricalPassingHypothesisIds: empiricalPassing.map((row) => row.id),
      reason: startLabelUnproven
        ? 'start_label_unproven'
        : passing.length
          ? 'multiple_time_hypotheses_passed'
          : 'no_time_hypothesis_passed',
    };
  }
  return {
    status: 'PASS_UNIQUE_EMPIRICAL_TIME_CONTRACT',
    selectedHypothesisId: passing[0].id,
    passingHypothesisIds: [passing[0].id],
    empiricalPassingHypothesisIds: empiricalPassing.map((row) => row.id),
    reason: 'exactly_one_hypothesis_passed_all_phase_a_gates',
  };
}

function writeOnceReport(outputPath, report) {
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  assertNoOutcomeFields(report);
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
  cacheRoot = CACHE_ROOT,
  from = DATA_FROM,
  preHoldoutTo = PRE_HOLDOUT_TO,
} = {}) {
  if (from !== DATA_FROM || preHoldoutTo !== PRE_HOLDOUT_TO) {
    const error = new Error('Frozen half-open range cannot be changed');
    error.code = 'FROZEN_RANGE_MISMATCH';
    throw error;
  }
  const input = loadCache({ cacheRoot, from, to: preHoldoutTo });
  const startLabelEvidence = buildStartLabelEvidence(input.rows);
  const rawDiagnostics = TIME_HYPOTHESES.map((hypothesis) => evaluateTimeHypothesis({
    rows: input.rows,
    hypothesis,
    startLabelEvidence,
  }));
  const diagnostics = finalizeHypothesisChecks(rawDiagnostics);
  const selection = selectTimeContract(diagnostics);
  const scriptSha256 = hashFileIfExists(__filename);
  const focusedTestSha256 = hashFileIfExists(TEST_PATH);
  const combinedInputHash = sha256(Buffer.from(JSON.stringify({
    researchId: RESEARCH_ID,
    halfOpenRange: { from, to: preHoldoutTo },
    symbol: SYMBOL,
    timeframe: TIMEFRAME,
    manifestSha256: input.manifestSha256,
    seriesSha256: input.seriesSha256,
    officialSourceUrls: OFFICIAL_SOURCE_URLS,
    timeHypotheses: TIME_HYPOTHESES,
    settlementClock: SETTLEMENT_CLOCK,
    phaseAGates: PHASE_A_GATES,
    scriptSha256,
    focusedTestSha256,
  })));
  const report = {
    schemaVersion: 1,
    researchId: RESEARCH_ID,
    generatedAt: new Date().toISOString(),
    finalStatus: selection.status,
    stageBAllowed: false,
    stageBStatus: 'NOT_RUN_PHASE_A_ONLY',
    governance: {
      exploratoryOnly: true,
      phaseAOnly: true,
      tradingUseBlocked: true,
      paperLiveBlocked: true,
      pricePathEvaluationRead: false,
      sealedBoundaryRead: false,
      sealedHoldoutFrom: SEALED_HOLDOUT_FROM,
      sealedBoundaryStatement: 'Rows at or after the half-open boundary were not opened',
    },
    officialSourceBoundary: {
      urls: [...OFFICIAL_SOURCE_URLS],
      supportedClaim:
        'NYMEX WTI daily settlement uses CME Globex activity from 14:28:00 through 14:30:00 Eastern Time',
      proxyLimitation:
        'A start-labelled XTIUSD M5 candle beginning 14:25 ET can only be called a settlement-containing proxy bucket; it is not the CME futures settlement series',
      earliestDecisionStatement:
        'No decision may be timestamped before the proxy bucket has ended at 14:30 ET',
    },
    frozenContract: {
      symbol: SYMBOL,
      inputTimeframe: TIMEFRAME,
      inputSeriesCount: 1,
      halfOpenRange: { from, to: preHoldoutTo },
      sealedHoldoutFrom: SEALED_HOLDOUT_FROM,
      exactTimestampOnly: true,
      fillMissingBars: false,
      nearestTimestampMatch: false,
      deriveOtherTimeframes: false,
      settlementClock: SETTLEMENT_CLOCK,
      timeHypotheses: TIME_HYPOTHESES,
      phaseAGates: PHASE_A_GATES,
    },
    dataIdentity: {
      manifestPath: input.manifestPath,
      manifestSha256: input.manifestSha256,
      seriesSha256: input.seriesSha256,
      inputAudit: input.audit,
      openedChunkFiles: input.openedChunkFiles,
      totalFailedRangeCount: Array.isArray(input.manifest.failedRanges)
        ? input.manifest.failedRanges.length
        : 0,
      overlappingFailedRangeCount: input.overlappingFailedRanges.length,
      overlappingFailedRanges: input.overlappingFailedRanges,
      combinedInputHash,
    },
    implementationIdentity: {
      scriptPath: __filename,
      scriptSha256,
      focusedTestPath: TEST_PATH,
      focusedTestSha256,
    },
    phaseA: {
      startLabelEvidence,
      diagnostics,
      selection,
      timeLineage: {
        rawBrokerEpochLineageVerified: false,
        resolvedBrokerSymbolRecordedInManifest: false,
        statement:
          'Any empirical clock concentration remains conditional until immutable raw epoch and resolved-symbol lineage exist',
      },
    },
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
  const result = runResearch(parseCli());
  process.stdout.write(`${JSON.stringify({
    researchId: result.report.researchId,
    finalStatus: result.report.finalStatus,
    stageBAllowed: result.report.stageBAllowed,
    outputPath: result.written.outputPath,
    outputSha256: result.written.sha256,
    inputHash: result.report.dataIdentity.combinedInputHash,
    selection: result.report.phaseA.selection,
  }, null, 2)}\n`);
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
  BANNED_EXACT_FIELDS,
  BANNED_FIELD_PARTS,
  DATA_FROM,
  DEFAULT_OUTPUT_PATH,
  OFFICIAL_SOURCE_URLS,
  PHASE_A_GATES,
  PRE_HOLDOUT_TO,
  RESEARCH_ID,
  SEALED_HOLDOUT_FROM,
  SETTLEMENT_CLOCK,
  SYMBOL,
  TIMEFRAME,
  TIME_HYPOTHESES,
  TIME_SELECTION_CATEGORIES,
  assertNoOutcomeFields,
  auditRows,
  buildStartLabelEvidence,
  evaluateSettlementDay,
  evaluateTimeHypothesis,
  finalizeHypothesisChecks,
  groupMappedByNewYorkDate,
  loadCache,
  mapCacheTimestamp,
  mapRows,
  newYorkParts,
  runResearch,
  selectTimeContract,
  summarizeMaintenanceWeekendClock,
  wallClockEpochCandidates,
  weekdayDatesBetween,
  writeOnceReport,
};
