const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const historicalCandleStore = require('../src/services/historicalCandleStore');

const RESEARCH_ID = 'EURUSD_LONDON_DISPLACEMENT_NY_OVERLAP_CONTINUATION_EXPLORATORY_20260727';
const SYMBOL = 'EURUSD';
const TIMEFRAME = '1h';
const HOUR_MS = 60 * 60 * 1000;
const DATA_FROM = '2022-06-21T14:00:00.000Z';
const ANALYSIS_FROM = '2022-09-01T00:00:00.000Z';
const PRE_HOLDOUT_TO = '2026-01-01T00:00:00.000Z';
const SEALED_HOLDOUT_FROM = PRE_HOLDOUT_TO;

const CACHE_STORE_DIR = path.resolve(
  __dirname,
  '..',
  'data',
  'trading',
  'historical_candles',
);
const DEFAULT_OUTPUT_PATH = path.resolve(
  __dirname,
  '..',
  'reports',
  'eurusd-london-displacement-ny-overlap-continuation-exploratory-20260727-phase-a-b.json',
);
const TEST_PATH = path.resolve(
  __dirname,
  '..',
  'tests',
  'explore-eurusd-london-displacement-ny-overlap-continuation.test.js',
);

const RESEARCH_WINDOWS = Object.freeze([
  Object.freeze({
    id: 'DESIGN',
    from: ANALYSIS_FROM,
    to: '2024-07-01T00:00:00.000Z',
  }),
  Object.freeze({
    id: 'VALIDATION_2024_H2',
    from: '2024-07-01T00:00:00.000Z',
    to: '2025-01-01T00:00:00.000Z',
  }),
  Object.freeze({
    id: 'VALIDATION_2025_H1',
    from: '2025-01-01T00:00:00.000Z',
    to: '2025-07-01T00:00:00.000Z',
  }),
  Object.freeze({
    id: 'VALIDATION_2025_H2',
    from: '2025-07-01T00:00:00.000Z',
    to: PRE_HOLDOUT_TO,
  }),
]);

const TIME_HYPOTHESES = Object.freeze([
  Object.freeze({
    id: 'CACHE_LABEL_IS_UTC',
    label: 'Cache ISO label is already UTC',
    kind: 'fixed',
    brokerOffsetMinutes: 0,
  }),
  Object.freeze({
    id: 'FIXED_BROKER_UTC_PLUS_2',
    label: 'Cache ISO label is fixed broker UTC+2 wall clock',
    kind: 'fixed',
    brokerOffsetMinutes: 120,
  }),
  Object.freeze({
    id: 'FIXED_BROKER_UTC_PLUS_3',
    label: 'Cache ISO label is fixed broker UTC+3 wall clock',
    kind: 'fixed',
    brokerOffsetMinutes: 180,
  }),
  Object.freeze({
    id: 'BROKER_EET_EEST_EUROPE_HELSINKI',
    label: 'Cache ISO label is Europe/Helsinki EET/EEST broker wall clock',
    kind: 'iana_wall_clock',
    timeZone: 'Europe/Helsinki',
  }),
]);

const PHASE_A_GATES = Object.freeze({
  minimumCompleteDays: 750,
  minimumSessionCompleteRate: 0.95,
  minimumWeekendGapSamples: 150,
  minimumWeekendClosureAlignmentRate: 0.80,
  minimumDstRegimeDays: 200,
  minimumMorningVsQuietVolumeRatio: 1.20,
  minimumOverlapVsQuietVolumeRatio: 1.35,
  maximumDstDominantHourDistance: 1,
  topActiveHourCount: 6,
});

const SIGNAL_CONTRACT = Object.freeze({
  rollingSessions: 60,
  atrPeriod: 14,
  londonStartHour: 7,
  londonEndHourExclusive: 11,
  confirmationHour: 11,
  decisionHour: 12,
  displacementQuantile: 0.70,
  minimumDirectionalCloseLocation: 0.75,
  minimumRetainedDisplacementFraction: 0.50,
  timePerturbationHours: Object.freeze([-1, 1]),
  dailyMaximumEvents: 1,
});

const PHASE_B_GATES = Object.freeze({
  minimumConfirmedIndependentEvents: 180,
  minimumEventsPerDirection: 60,
  minimumEventMonths: 24,
  maximumSingleMonthShare: 0.10,
  minimumTimePerturbationJaccard: 0.65,
});

const TIME_SELECTION_CATEGORIES = Object.freeze([
  'sessionCompleteness',
  'activeClockVolumeProfile',
  'dstBoundaryConsistency',
  'weekendClosurePattern',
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
  'mfe',
  'mae',
  'exit',
  'exitPrice',
  'future',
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
  'outcome',
  'lookahead',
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

const LONDON_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/London',
  calendar: 'gregory',
  numberingSystem: 'latn',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});
const ZONE_FORMATTERS = new Map();

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function hashFileIfExists(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  return sha256(fs.readFileSync(filePath));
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

function quantile(values = [], probability = 0.5) {
  const clean = values.filter(Number.isFinite).sort((left, right) => left - right);
  if (!clean.length) return null;
  const bounded = Math.min(1, Math.max(0, Number(probability)));
  const position = (clean.length - 1) * bounded;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  if (lower === upper) return clean[lower];
  const weight = position - lower;
  return clean[lower] + ((clean[upper] - clean[lower]) * weight);
}

function normalizeFieldName(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function isForbiddenOutcomeField(field) {
  if (OUTCOME_GOVERNANCE_KEYS.has(String(field))) return false;
  const normalized = normalizeFieldName(field);
  if (!normalized) return false;
  if (BANNED_OUTCOME_EXACT_KEYS.has(normalized)) return true;
  return BANNED_OUTCOME_KEYS.some((key) => {
    const normalizedKey = normalizeFieldName(key);
    return normalized === normalizedKey || normalized.includes(normalizedKey);
  });
}

function assertNoOutcomeFields(value, location = 'root') {
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertNoOutcomeFields(item, `${location}[${index}]`));
    return true;
  }
  if (!value || typeof value !== 'object') return true;
  for (const [key, child] of Object.entries(value)) {
    if (isForbiddenOutcomeField(key)) {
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

function toIso(value) {
  const epoch = typeof value === 'number' ? value : toEpoch(value);
  return Number.isFinite(epoch) ? new Date(epoch).toISOString() : null;
}

function partsFromFormatter(formatter, epoch) {
  const parts = {};
  for (const part of formatter.formatToParts(new Date(epoch))) {
    if (part.type === 'literal') continue;
    parts[part.type] = part.value;
  }
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    second: Number(parts.second || 0),
  };
}

function getZoneFormatter(timeZone) {
  if (!ZONE_FORMATTERS.has(timeZone)) {
    ZONE_FORMATTERS.set(timeZone, new Intl.DateTimeFormat('en-CA', {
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
  return ZONE_FORMATTERS.get(timeZone);
}

function sameWallClock(left, right) {
  return ['year', 'month', 'day', 'hour', 'minute', 'second']
    .every((key) => Number(left?.[key]) === Number(right?.[key]));
}

function cacheLabelWallParts(value) {
  const match = String(value || '').match(
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?Z$/,
  );
  if (!match) {
    const error = new Error(`Invalid cache ISO label: ${value}`);
    error.code = 'INVALID_CACHE_LABEL';
    throw error;
  }
  return {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
    hour: Number(match[4]),
    minute: Number(match[5]),
    second: Number(match[6] || 0),
  };
}

function resolveUniqueWallClockEpoch(parts, timeZone = 'Europe/Helsinki') {
  const normalized = {
    year: Number(parts?.year),
    month: Number(parts?.month),
    day: Number(parts?.day),
    hour: Number(parts?.hour),
    minute: Number(parts?.minute),
    second: Number(parts?.second || 0),
  };
  if (Object.values(normalized).some((value) => !Number.isFinite(value))) {
    return { status: 'INVALID_LOCAL_TIME', candidates: [] };
  }
  const naiveEpoch = Date.UTC(
    normalized.year,
    normalized.month - 1,
    normalized.day,
    normalized.hour,
    normalized.minute,
    normalized.second,
  );
  const formatter = getZoneFormatter(timeZone);
  const likelyOffsets = timeZone === 'Europe/Helsinki'
    ? [120, 180]
    : Array.from({ length: 113 }, (_, index) => -840 + (index * 15));
  const candidates = likelyOffsets
    .map((offsetMinutes) => naiveEpoch - (offsetMinutes * 60 * 1000))
    .filter((epoch, index, values) => values.indexOf(epoch) === index)
    .filter((epoch) => sameWallClock(partsFromFormatter(formatter, epoch), normalized))
    .sort((left, right) => left - right);
  if (candidates.length === 1) {
    return {
      status: 'UNIQUE_LOCAL_TIME',
      epochMs: candidates[0],
      candidates,
    };
  }
  return {
    status: candidates.length ? 'AMBIGUOUS_LOCAL_TIME' : 'NONEXISTENT_LOCAL_TIME',
    candidates,
  };
}

function mapCacheTimestamp(value, hypothesis) {
  const parts = cacheLabelWallParts(value);
  const naiveEpoch = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
  if (hypothesis?.kind === 'fixed') {
    return naiveEpoch - (Number(hypothesis.brokerOffsetMinutes || 0) * 60 * 1000);
  }
  if (hypothesis?.kind === 'iana_wall_clock') {
    const resolved = resolveUniqueWallClockEpoch(parts, hypothesis.timeZone);
    if (resolved.status !== 'UNIQUE_LOCAL_TIME') {
      const error = new Error(
        `${hypothesis.id} cannot uniquely map ${value}: ${resolved.status}`,
      );
      error.code = resolved.status;
      throw error;
    }
    return resolved.epochMs;
  }
  throw new Error(`Unknown time hypothesis: ${hypothesis?.id || 'undefined'}`);
}

function londonParts(epoch) {
  const parts = partsFromFormatter(LONDON_FORMATTER, epoch);
  const date = [
    String(parts.year).padStart(4, '0'),
    String(parts.month).padStart(2, '0'),
    String(parts.day).padStart(2, '0'),
  ].join('-');
  return {
    ...parts,
    date,
    minuteOfDay: (parts.hour * 60) + parts.minute,
    weekday: new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay(),
  };
}

function londonDstRegime(epoch) {
  const parts = londonParts(epoch);
  const wallAsUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
  const offsetMinutes = Math.round((wallAsUtc - epoch) / 60000);
  return offsetMinutes === 60 ? 'LONDON_DST' : 'LONDON_STANDARD';
}

function projectInputCandle(candle = {}) {
  return {
    time: candle.time,
    open: Number(candle.open),
    high: Number(candle.high),
    low: Number(candle.low),
    close: Number(candle.close),
    tickVolume: Number(candle.tickVolume ?? candle.volume),
    spread: Number(candle.spread ?? candle.spreadPrice ?? 0),
  };
}

function stableSeriesHash(candles = []) {
  const body = candles.map((candle) => {
    const row = projectInputCandle(candle);
    return [
      row.time,
      row.open,
      row.high,
      row.low,
      row.close,
      row.tickVolume,
      row.spread,
    ].join('|');
  }).join('\n');
  return sha256(body);
}

function assertRowsInsideHalfOpenRange(candles, from, to, label = 'series') {
  const fromEpoch = toEpoch(from);
  const toEpochExclusive = toEpoch(to);
  for (const candle of Array.isArray(candles) ? candles : []) {
    const epoch = toEpoch(candle?.time);
    if (epoch == null || epoch < fromEpoch || epoch >= toEpochExclusive) {
      const error = new Error(
        `${label} row ${candle?.time || 'invalid'} is outside [${from}, ${to})`,
      );
      error.code = 'ROW_OUTSIDE_HALF_OPEN_RANGE';
      throw error;
    }
  }
  return true;
}

function inspectInputSeries(candles = []) {
  let invalidTimeCount = 0;
  let duplicateCount = 0;
  let outOfOrderCount = 0;
  const seen = new Set();
  let previous = null;
  for (const candle of candles) {
    const epoch = toEpoch(candle?.time);
    if (epoch == null) {
      invalidTimeCount += 1;
      continue;
    }
    if (seen.has(epoch)) duplicateCount += 1;
    seen.add(epoch);
    if (previous != null && epoch <= previous) outOfOrderCount += 1;
    previous = epoch;
  }
  return {
    count: candles.length,
    first: candles.length ? candles[0].time : null,
    last: candles.length ? candles[candles.length - 1].time : null,
    invalidTimeCount,
    duplicateCount,
    outOfOrderCount,
    hasRequiredFields: candles.every((candle) => (
      ['time', 'open', 'high', 'low', 'close', 'tickVolume', 'spread']
        .every((field) => candle?.[field] != null)
      && ['open', 'high', 'low', 'close', 'tickVolume', 'spread']
        .every((field) => Number.isFinite(Number(candle[field])))
    )),
  };
}

function mapCandles(candles = [], hypothesis) {
  return candles.map((candle) => {
    const mappedEpoch = mapCacheTimestamp(candle.time, hypothesis);
    return {
      ...projectInputCandle(candle),
      rawTime: candle.time,
      mappedEpoch,
      mappedTime: toIso(mappedEpoch),
      london: londonParts(mappedEpoch),
      dstRegime: londonDstRegime(mappedEpoch),
    };
  }).sort((left, right) => left.mappedEpoch - right.mappedEpoch);
}

function groupMappedByLondonDate(mappedRows = []) {
  const grouped = new Map();
  for (const row of mappedRows) {
    if (!grouped.has(row.london.date)) {
      grouped.set(row.london.date, {
        byHour: new Map(),
        duplicateHours: new Set(),
      });
    }
    const group = grouped.get(row.london.date);
    if (row.london.minute !== 0) continue;
    if (group.byHour.has(row.london.hour)) group.duplicateHours.add(row.london.hour);
    group.byHour.set(row.london.hour, row);
  }
  return grouped;
}

function isWeekday(parts = {}) {
  return parts.weekday >= 1 && parts.weekday <= 5;
}

function summarizeVolumeProfile(mappedRows = []) {
  const byHour = new Map();
  for (let hour = 0; hour < 24; hour += 1) byHour.set(hour, []);
  for (const row of mappedRows) {
    if (!isWeekday(row.london) || row.london.minute !== 0) continue;
    if (Number.isFinite(row.tickVolume) && row.tickVolume > 0) {
      byHour.get(row.london.hour).push(row.tickVolume);
    }
  }
  const medians = Object.fromEntries(
    [...byHour.entries()].map(([hour, values]) => [hour, round(median(values))]),
  );
  const ranked = Object.entries(medians)
    .map(([hour, value]) => ({ hour: Number(hour), medianTickVolume: Number(value) }))
    .filter((row) => Number.isFinite(row.medianTickVolume))
    .sort((left, right) => (
      right.medianTickVolume - left.medianTickVolume || left.hour - right.hour
    ));
  const quietMedian = median([0, 1, 2, 3, 4, 22, 23].map((hour) => medians[hour]));
  const morningMedian = median([7, 8, 9, 10].map((hour) => medians[hour]));
  const overlapMedian = median([13, 14, 15, 16].map((hour) => medians[hour]));
  return {
    medians,
    ranked,
    dominantActiveHour: ranked.find((row) => row.hour >= 7 && row.hour <= 16)?.hour ?? null,
    morningVsQuietVolumeRatio: quietMedian > 0 ? round(morningMedian / quietMedian) : null,
    overlapVsQuietVolumeRatio: quietMedian > 0 ? round(overlapMedian / quietMedian) : null,
  };
}

function summarizeWeekendClosures(mappedRows = []) {
  const gaps = [];
  for (let index = 1; index < mappedRows.length; index += 1) {
    const previous = mappedRows[index - 1];
    const current = mappedRows[index];
    const gapMs = current.mappedEpoch - previous.mappedEpoch;
    if (gapMs < 36 * HOUR_MS) continue;
    const aligned = previous.london.weekday === 5
      && current.london.weekday === 0
      && previous.london.hour >= 20
      && previous.london.hour <= 23
      && current.london.hour >= 20
      && current.london.hour <= 23;
    gaps.push({
      previous: previous.mappedTime,
      current: current.mappedTime,
      previousLondonDate: previous.london.date,
      previousLondonHour: previous.london.hour,
      currentLondonDate: current.london.date,
      currentLondonHour: current.london.hour,
      aligned,
    });
  }
  const alignedCount = gaps.filter((gap) => gap.aligned).length;
  return {
    samples: gaps.length,
    alignedCount,
    alignmentRate: gaps.length ? round(alignedCount / gaps.length) : 0,
    examples: gaps.slice(0, 8),
  };
}

function evaluateTimeHypothesis({
  candles,
  hypothesis,
  gates = PHASE_A_GATES,
}) {
  let mappedRows;
  try {
    mappedRows = mapCandles(candles, hypothesis);
  } catch (error) {
    const checks = Object.fromEntries(
      TIME_SELECTION_CATEGORIES.map((category) => [category, false]),
    );
    return {
      id: hypothesis.id,
      label: hypothesis.label,
      allPass: false,
      checks,
      blockers: [`mapping_failed:${error.code || 'ERROR'}`],
      mappingError: {
        code: error.code || null,
        message: error.message,
      },
    };
  }

  const grouped = groupMappedByLondonDate(mappedRows);
  const requiredHours = [7, 8, 9, 10, 11, 12];
  let eligibleDays = 0;
  let completeDays = 0;
  for (const group of grouped.values()) {
    const first = group.byHour.values().next().value;
    if (!first || !isWeekday(first.london)) continue;
    eligibleDays += 1;
    if (
      group.duplicateHours.size === 0
      && requiredHours.every((hour) => group.byHour.has(hour))
    ) {
      completeDays += 1;
    }
  }
  const sessionCompleteRate = eligibleDays ? completeDays / eligibleDays : 0;
  const volumeProfile = summarizeVolumeProfile(mappedRows);
  const topHours = volumeProfile.ranked
    .slice(0, gates.topActiveHourCount)
    .map((row) => row.hour);
  const morningTopHourPresent = topHours.some((hour) => hour >= 7 && hour <= 10);
  const overlapTopHourPresent = topHours.some((hour) => hour >= 13 && hour <= 16);

  const regimeRows = {
    LONDON_STANDARD: mappedRows.filter((row) => row.dstRegime === 'LONDON_STANDARD'),
    LONDON_DST: mappedRows.filter((row) => row.dstRegime === 'LONDON_DST'),
  };
  const regimeProfiles = Object.fromEntries(
    Object.entries(regimeRows).map(([regime, rows]) => {
      const dates = new Set(
        rows.filter((row) => isWeekday(row.london)).map((row) => row.london.date),
      );
      return [regime, {
        days: dates.size,
        ...summarizeVolumeProfile(rows),
      }];
    }),
  );
  const standardPeak = regimeProfiles.LONDON_STANDARD.dominantActiveHour;
  const dstPeak = regimeProfiles.LONDON_DST.dominantActiveHour;
  const dominantHourDistance = Number.isFinite(standardPeak) && Number.isFinite(dstPeak)
    ? Math.abs(standardPeak - dstPeak)
    : null;
  const dstRowsSufficient = Object.values(regimeProfiles)
    .every((profile) => profile.days >= gates.minimumDstRegimeDays);
  const dstVolumeRatiosPass = Object.values(regimeProfiles).every((profile) => (
    profile.morningVsQuietVolumeRatio >= gates.minimumMorningVsQuietVolumeRatio
    && profile.overlapVsQuietVolumeRatio >= gates.minimumOverlapVsQuietVolumeRatio
  ));

  const weekend = summarizeWeekendClosures(mappedRows);
  const checks = {
    sessionCompleteness: completeDays >= gates.minimumCompleteDays
      && sessionCompleteRate >= gates.minimumSessionCompleteRate,
    activeClockVolumeProfile: morningTopHourPresent
      && overlapTopHourPresent
      && volumeProfile.morningVsQuietVolumeRatio >= gates.minimumMorningVsQuietVolumeRatio
      && volumeProfile.overlapVsQuietVolumeRatio >= gates.minimumOverlapVsQuietVolumeRatio,
    dstBoundaryConsistency: dstRowsSufficient
      && dstVolumeRatiosPass
      && dominantHourDistance != null
      && dominantHourDistance <= gates.maximumDstDominantHourDistance,
    weekendClosurePattern: weekend.samples >= gates.minimumWeekendGapSamples
      && weekend.alignmentRate >= gates.minimumWeekendClosureAlignmentRate,
  };
  const blockers = Object.entries(checks)
    .filter(([, passed]) => !passed)
    .map(([category]) => category);
  const diagnostic = {
    id: hypothesis.id,
    label: hypothesis.label,
    allPass: blockers.length === 0,
    checks,
    blockers,
    metrics: {
      eligibleDays,
      completeDays,
      sessionCompleteRate: round(sessionCompleteRate),
      topActiveHours: topHours,
      morningTopHourPresent,
      overlapTopHourPresent,
      morningVsQuietVolumeRatio: volumeProfile.morningVsQuietVolumeRatio,
      overlapVsQuietVolumeRatio: volumeProfile.overlapVsQuietVolumeRatio,
      regimeProfiles: Object.fromEntries(
        Object.entries(regimeProfiles).map(([regime, profile]) => [regime, {
          days: profile.days,
          dominantActiveHour: profile.dominantActiveHour,
          morningVsQuietVolumeRatio: profile.morningVsQuietVolumeRatio,
          overlapVsQuietVolumeRatio: profile.overlapVsQuietVolumeRatio,
        }]),
      ),
      dominantHourDistance,
      weekend,
    },
  };
  assertNoOutcomeFields(diagnostic);
  return diagnostic;
}

function selectTimeContract(diagnostics = []) {
  assertNoOutcomeFields(diagnostics);
  for (const diagnostic of diagnostics) {
    const categories = Object.keys(diagnostic?.checks || {});
    if (
      categories.length !== TIME_SELECTION_CATEGORIES.length
      || categories.some((category) => !TIME_SELECTION_CATEGORIES.includes(category))
    ) {
      const error = new Error(`Invalid time-selection category set for ${diagnostic?.id}`);
      error.code = 'INVALID_TIME_SELECTION_CATEGORY';
      throw error;
    }
  }
  const passing = diagnostics.filter((diagnostic) => (
    diagnostic.allPass === true
    && TIME_SELECTION_CATEGORIES.every((category) => diagnostic.checks[category] === true)
  ));
  return {
    status: passing.length === 1
      ? 'PASS_UNIQUE_EMPIRICAL_TIME_CONTRACT'
      : 'STOP_DATA_CONTRACT',
    selectedHypothesisId: passing.length === 1 ? passing[0].id : null,
    passingHypothesisIds: passing.map((row) => row.id),
    passingCount: passing.length,
    reason: passing.length === 1
      ? 'exactly_one_non_outcome_time_hypothesis_passed'
      : passing.length === 0
        ? 'no_time_hypothesis_passed'
        : 'multiple_time_hypotheses_passed',
  };
}

function causalAtrBeforeByEpoch(mappedRows = [], period = SIGNAL_CONTRACT.atrPeriod) {
  const trueRanges = mappedRows.map((row, index) => {
    if (index === 0) return row.high - row.low;
    const previousClose = mappedRows[index - 1].close;
    return Math.max(
      row.high - row.low,
      Math.abs(row.high - previousClose),
      Math.abs(row.low - previousClose),
    );
  });
  const result = new Map();
  for (let index = 0; index < mappedRows.length; index += 1) {
    if (index < period) {
      result.set(mappedRows[index].mappedEpoch, null);
      continue;
    }
    const values = trueRanges.slice(index - period, index);
    result.set(
      mappedRows[index].mappedEpoch,
      values.length === period && values.every(Number.isFinite)
        ? values.reduce((sum, value) => sum + value, 0) / period
        : null,
    );
  }
  return result;
}

function researchWindowId(epoch) {
  const window = RESEARCH_WINDOWS.find((row) => (
    epoch >= toEpoch(row.from) && epoch < toEpoch(row.to)
  ));
  return window?.id || null;
}

function sessionFromHourMap({
  date,
  byHour,
  epochSet,
  atrBefore,
  shiftHours = 0,
}) {
  const startHour = SIGNAL_CONTRACT.londonStartHour + shiftHours;
  const endHourExclusive = SIGNAL_CONTRACT.londonEndHourExclusive + shiftHours;
  const confirmationHour = SIGNAL_CONTRACT.confirmationHour + shiftHours;
  const decisionHour = SIGNAL_CONTRACT.decisionHour + shiftHours;
  const displacementHours = [];
  for (let hour = startHour; hour < endHourExclusive; hour += 1) {
    displacementHours.push(hour);
  }
  const requiredHours = [...displacementHours, confirmationHour];
  if (!requiredHours.every((hour) => byHour.has(hour))) return null;
  const displacementBars = displacementHours.map((hour) => byHour.get(hour));
  const confirmation = byHour.get(confirmationHour);
  const decisionEpoch = confirmation.mappedEpoch + HOUR_MS;
  if (!epochSet.has(decisionEpoch)) return null;
  if (!Number.isFinite(atrBefore) || atrBefore <= 0) return null;

  const startOpen = displacementBars[0].open;
  const endClose = displacementBars.at(-1).close;
  const rangeHigh = Math.max(...displacementBars.map((bar) => bar.high));
  const rangeLow = Math.min(...displacementBars.map((bar) => bar.low));
  const range = rangeHigh - rangeLow;
  const displacement = endClose - startOpen;
  if (
    !Number.isFinite(startOpen)
    || !Number.isFinite(endClose)
    || !Number.isFinite(range)
    || range <= 0
    || !Number.isFinite(displacement)
    || displacement === 0
  ) {
    return null;
  }
  const direction = displacement > 0 ? 'LONG' : 'SHORT';
  const closeLocation = (endClose - rangeLow) / range;
  const directionCloseLocation = direction === 'LONG'
    ? closeLocation
    : 1 - closeLocation;
  const midpoint = rangeLow + (range / 2);
  const retainedDisplacementFraction = direction === 'LONG'
    ? (confirmation.close - startOpen) / Math.abs(displacement)
    : (startOpen - confirmation.close) / Math.abs(displacement);
  const midpointHeld = direction === 'LONG'
    ? confirmation.close >= midpoint
    : confirmation.close <= midpoint;

  return {
    date,
    month: date.slice(0, 7),
    direction,
    dstRegime: displacementBars[0].dstRegime,
    shiftHours,
    startTime: displacementBars[0].mappedTime,
    confirmationTime: confirmation.mappedTime,
    decisionTime: toIso(decisionEpoch),
    decisionEpoch,
    windowId: researchWindowId(decisionEpoch),
    atrBefore,
    displacement,
    normalizedDisplacement: Math.abs(displacement) / atrBefore,
    rangeHigh,
    rangeLow,
    midpoint,
    closeLocation,
    directionCloseLocation,
    retainedDisplacementFraction,
    midpointHeld,
    decisionTimestampExists: true,
    decisionPriceRead: false,
  };
}

function buildCompleteSessions(mappedRows = [], shiftHours = 0) {
  const grouped = groupMappedByLondonDate(mappedRows);
  const atrByEpoch = causalAtrBeforeByEpoch(mappedRows);
  const epochSet = new Set(mappedRows.map((row) => row.mappedEpoch));
  const sessions = [];
  for (const [date, group] of grouped.entries()) {
    const first = group.byHour.values().next().value;
    if (!first || !isWeekday(first.london) || group.duplicateHours.size) continue;
    const startHour = SIGNAL_CONTRACT.londonStartHour + shiftHours;
    const startBar = group.byHour.get(startHour);
    if (!startBar) continue;
    const session = sessionFromHourMap({
      date,
      byHour: group.byHour,
      epochSet,
      atrBefore: atrByEpoch.get(startBar.mappedEpoch),
      shiftHours,
    });
    if (session) sessions.push(session);
  }
  return sessions.sort((left, right) => left.decisionEpoch - right.decisionEpoch);
}

function previousCompleteSessions(
  sessions,
  index,
  count = SIGNAL_CONTRACT.rollingSessions,
) {
  const current = sessions[index];
  if (!current) return [];
  return sessions
    .slice(0, index)
    .filter((session) => (
      session.decisionEpoch < current.decisionEpoch
      && Number.isFinite(session.normalizedDisplacement)
    ))
    .slice(-count);
}

function evaluateSessionAgainstHistory(
  session,
  history,
  contract = SIGNAL_CONTRACT,
) {
  const threshold = quantile(
    history.map((row) => row.normalizedDisplacement),
    contract.displacementQuantile,
  );
  const rollingReady = history.length === contract.rollingSessions
    && Number.isFinite(threshold);
  const displacementPassed = rollingReady
    && session.normalizedDisplacement >= threshold;
  const closeLocationPassed = session.directionCloseLocation
    >= contract.minimumDirectionalCloseLocation;
  const confirmationPassed = session.retainedDisplacementFraction
    >= contract.minimumRetainedDisplacementFraction
    && session.midpointHeld === true;
  return {
    rollingReady,
    rollingThreshold: threshold,
    displacementPassed,
    closeLocationPassed,
    confirmationPassed,
    passed: rollingReady
      && displacementPassed
      && closeLocationPassed
      && confirmationPassed
      && session.decisionTimestampExists === true
      && session.decisionPriceRead === false,
  };
}

function assertDailyEventLimit(events = []) {
  const counts = new Map();
  for (const event of events) {
    const next = (counts.get(event.date) || 0) + 1;
    if (next > SIGNAL_CONTRACT.dailyMaximumEvents) {
      const error = new Error(`Daily event limit exceeded for ${event.date}`);
      error.code = 'DAILY_EVENT_LIMIT_EXCEEDED';
      throw error;
    }
    counts.set(event.date, next);
  }
  return true;
}

function buildSignalFunnel({
  candles,
  hypothesis,
  shiftHours = 0,
}) {
  const mappedRows = mapCandles(candles, hypothesis);
  const sessions = buildCompleteSessions(mappedRows, shiftHours);
  const analysisFromEpoch = toEpoch(ANALYSIS_FROM);
  const counts = {
    completeSessions: 0,
    rollingReady: 0,
    displacementTopThirtyPercent: 0,
    directionalCloseLocation: 0,
    retainedAndMidpointHeld: 0,
    confirmedIndependentEvents: 0,
  };
  const events = [];
  for (let index = 0; index < sessions.length; index += 1) {
    const session = sessions[index];
    if (session.decisionEpoch < analysisFromEpoch || !session.windowId) continue;
    counts.completeSessions += 1;
    const history = previousCompleteSessions(sessions, index);
    const evaluation = evaluateSessionAgainstHistory(session, history);
    if (!evaluation.rollingReady) continue;
    counts.rollingReady += 1;
    if (!evaluation.displacementPassed) continue;
    counts.displacementTopThirtyPercent += 1;
    if (!evaluation.closeLocationPassed) continue;
    counts.directionalCloseLocation += 1;
    if (!evaluation.confirmationPassed) continue;
    counts.retainedAndMidpointHeld += 1;
    if (!evaluation.passed) continue;

    events.push({
      date: session.date,
      month: session.month,
      direction: session.direction,
      dstRegime: session.dstRegime,
      windowId: session.windowId,
      shiftHours,
      decisionTime: session.decisionTime,
      normalizedDisplacement: round(session.normalizedDisplacement),
      rollingThreshold: round(evaluation.rollingThreshold),
      directionCloseLocation: round(session.directionCloseLocation),
      retainedDisplacementFraction: round(session.retainedDisplacementFraction),
      midpointHeld: session.midpointHeld,
      rollingHistoryFirstDate: history[0].date,
      rollingHistoryLastDate: history.at(-1).date,
      rollingHistoryCount: history.length,
      currentDateExcludedFromRolling: history.every((row) => row.date < session.date),
      decisionTimestampExists: true,
      decisionPriceRead: false,
    });
    counts.confirmedIndependentEvents += 1;
  }

  assertDailyEventLimit(events);
  const directionCounts = {
    LONG: events.filter((event) => event.direction === 'LONG').length,
    SHORT: events.filter((event) => event.direction === 'SHORT').length,
  };
  const monthCounts = Object.fromEntries(
    [...new Set(events.map((event) => event.month))]
      .sort()
      .map((month) => [month, events.filter((event) => event.month === month).length]),
  );
  const dstCounts = {
    LONDON_STANDARD: events.filter((event) => event.dstRegime === 'LONDON_STANDARD').length,
    LONDON_DST: events.filter((event) => event.dstRegime === 'LONDON_DST').length,
  };
  const windowCounts = Object.fromEntries(
    RESEARCH_WINDOWS.map((window) => [
      window.id,
      events.filter((event) => event.windowId === window.id).length,
    ]),
  );
  const report = {
    shiftHours,
    counts,
    directionCounts,
    monthCounts,
    dstCounts,
    windowCounts,
    events,
  };
  assertNoOutcomeFields(report);
  return report;
}

function eventKey(event) {
  return `${event.date}|${event.direction}`;
}

function compareEventSets(baseEvents = [], alternateEvents = []) {
  const base = new Set(baseEvents.map(eventKey));
  const alternate = new Set(alternateEvents.map(eventKey));
  const intersection = [...base].filter((key) => alternate.has(key)).length;
  const union = new Set([...base, ...alternate]).size;
  return {
    baseCount: base.size,
    alternateCount: alternate.size,
    intersection,
    union,
    jaccard: union ? round(intersection / union) : 0,
  };
}

function maximumShare(countObject = {}) {
  const values = Object.values(countObject).filter(Number.isFinite);
  const total = values.reduce((sum, value) => sum + value, 0);
  return total ? Math.max(...values) / total : 0;
}

function evaluateSignalGate({
  base,
  timePerturbations,
  gates = PHASE_B_GATES,
}) {
  const blockers = [];
  const totalEvents = base.counts.confirmedIndependentEvents;
  const eventMonths = Object.keys(base.monthCounts).length;
  const maximumSingleMonthShare = maximumShare(base.monthCounts);
  if (totalEvents < gates.minimumConfirmedIndependentEvents) {
    blockers.push('confirmed_independent_events_below_gate');
  }
  if (base.directionCounts.LONG < gates.minimumEventsPerDirection) {
    blockers.push('long_events_below_gate');
  }
  if (base.directionCounts.SHORT < gates.minimumEventsPerDirection) {
    blockers.push('short_events_below_gate');
  }
  if (eventMonths < gates.minimumEventMonths) {
    blockers.push('event_months_below_gate');
  }
  if (maximumSingleMonthShare > gates.maximumSingleMonthShare) {
    blockers.push('single_month_share_above_gate');
  }
  for (const perturbation of timePerturbations) {
    if (perturbation.comparison.jaccard < gates.minimumTimePerturbationJaccard) {
      blockers.push(`time_${perturbation.shiftHours}_jaccard_below_gate`);
    }
  }
  return {
    status: blockers.length ? 'STOP_SIGNAL_INSTABILITY' : 'PASS_SIGNAL_FUNNEL',
    blockers,
    metrics: {
      totalEvents,
      longEvents: base.directionCounts.LONG,
      shortEvents: base.directionCounts.SHORT,
      eventMonths,
      maximumSingleMonthShare: round(maximumSingleMonthShare),
      timePerturbationJaccards: timePerturbations.map((row) => ({
        shiftHours: row.shiftHours,
        jaccard: row.comparison.jaccard,
      })),
    },
  };
}

async function runExploration(options = {}) {
  const from = options.from || DATA_FROM;
  const preHoldoutTo = options.preHoldoutTo || PRE_HOLDOUT_TO;
  if (from !== DATA_FROM || preHoldoutTo !== PRE_HOLDOUT_TO) {
    const error = new Error(
      `Frozen half-open range must remain [${DATA_FROM}, ${PRE_HOLDOUT_TO})`,
    );
    error.code = 'FROZEN_RANGE_MISMATCH';
    throw error;
  }
  const loadWindow = options.loadWindow || (
    (request) => historicalCandleStore.getWindow(
      request,
      { storeDir: CACHE_STORE_DIR },
    )
  );
  const window = await loadWindow({
    symbol: SYMBOL,
    timeframe: TIMEFRAME,
    from,
    to: preHoldoutTo,
  });
  const rawCandles = Array.isArray(window?.candles) ? window.candles : [];
  assertNoOutcomeFields(rawCandles, 'input');
  const candles = rawCandles.map(projectInputCandle);
  assertRowsInsideHalfOpenRange(candles, from, preHoldoutTo, SYMBOL);
  const inputAudit = inspectInputSeries(candles);
  if (
    !candles.length
    || inputAudit.invalidTimeCount
    || inputAudit.duplicateCount
    || inputAudit.outOfOrderCount
    || !inputAudit.hasRequiredFields
  ) {
    const error = new Error('Input series failed structural validation');
    error.code = 'INPUT_SERIES_INVALID';
    throw error;
  }

  const diagnostics = TIME_HYPOTHESES.map((hypothesis) => evaluateTimeHypothesis({
    candles,
    hypothesis,
  }));
  const timeSelection = selectTimeContract(diagnostics);
  let phaseB = {
    status: 'NOT_RUN',
    reason: 'phase_a_did_not_select_a_unique_time_contract',
  };
  if (timeSelection.status === 'PASS_UNIQUE_EMPIRICAL_TIME_CONTRACT') {
    const hypothesis = TIME_HYPOTHESES.find(
      (row) => row.id === timeSelection.selectedHypothesisId,
    );
    const base = buildSignalFunnel({ candles, hypothesis });
    const timePerturbations = SIGNAL_CONTRACT.timePerturbationHours.map((shiftHours) => {
      const funnel = buildSignalFunnel({ candles, hypothesis, shiftHours });
      return {
        shiftHours,
        comparison: compareEventSets(base.events, funnel.events),
        funnel,
      };
    });
    const gate = evaluateSignalGate({ base, timePerturbations });
    phaseB = {
      status: gate.status,
      mechanism: 'London 07:00-11:00 displacement retained through one closed H1 bar before New York overlap continuation',
      nullHypothesis: 'The accepted London displacement is no more stable than adjacent one-hour session reconstructions',
      outcomePath: 'NOT_READ',
      noOutcomeFieldsRead: true,
      base,
      timePerturbations,
      gate,
    };
  }

  const manifestPath = historicalCandleStore.getManifestPath(
    SYMBOL,
    TIMEFRAME,
    CACHE_STORE_DIR,
  );
  const combinedInputHash = sha256([
    from,
    preHoldoutTo,
    stableSeriesHash(candles),
    hashFileIfExists(manifestPath),
    sha256(JSON.stringify(RESEARCH_WINDOWS)),
    sha256(JSON.stringify(TIME_HYPOTHESES)),
    sha256(JSON.stringify(PHASE_A_GATES)),
    sha256(JSON.stringify(SIGNAL_CONTRACT)),
    sha256(JSON.stringify(PHASE_B_GATES)),
    hashFileIfExists(__filename),
    hashFileIfExists(TEST_PATH),
  ].join('|'));
  const finalStatus = timeSelection.status === 'STOP_DATA_CONTRACT'
    ? 'STOP_DATA_CONTRACT'
    : phaseB.status;
  const report = {
    schemaVersion: 1,
    researchId: RESEARCH_ID,
    generatedAt: new Date().toISOString(),
    purpose: 'Evaluate EURUSD cache-time semantics and a no-outcome London-to-New-York signal funnel before strategy or replay code exists',
    finalStatus,
    stageCAllowed: phaseB.status === 'PASS_SIGNAL_FUNNEL',
    stageCCreated: false,
    governance: {
      exploratoryOnly: true,
      notRevenueEvidence: true,
      notTradingAdvice: true,
      paperLiveBlocked: true,
      outcomePath: 'NOT_READ',
      outcomeFieldsPresent: false,
      noOutcomeFieldsRead: true,
      finalHoldoutOpened: false,
      sealedHoldoutFrom: SEALED_HOLDOUT_FROM,
      sealedHoldoutStatement: 'No row at or after 2026-01-01T00:00:00.000Z was requested, loaded, hashed, mapped, or counted',
      strategyLogicCreated: false,
      registryDefaultRuntimeChanged: false,
    },
    frozenContract: {
      symbol: SYMBOL,
      timeframe: TIMEFRAME,
      halfOpenRange: { from, to: preHoldoutTo },
      analysisFrom: ANALYSIS_FROM,
      researchWindows: RESEARCH_WINDOWS,
      timeHypotheses: TIME_HYPOTHESES,
      phaseAGates: PHASE_A_GATES,
      signalContract: SIGNAL_CONTRACT,
      phaseBGates: PHASE_B_GATES,
      exactH1Only: true,
      forwardFill: false,
      nearestNeighbor: false,
      dailyMaximumEvents: SIGNAL_CONTRACT.dailyMaximumEvents,
    },
    dataIdentity: {
      cacheStoreDir: CACHE_STORE_DIR,
      manifestPath,
      manifestSha256: hashFileIfExists(manifestPath),
      seriesSha256: stableSeriesHash(candles),
      combinedInputHash,
      inputAudit,
      coverageComplete: window?.coverage?.complete === true,
      missingRangeCount: Array.isArray(window?.coverage?.missingRanges)
        ? window.coverage.missingRanges.length
        : null,
      failedRangeCount: Array.isArray(window?.coverage?.failedRanges)
        ? window.coverage.failedRanges.length
        : null,
    },
    implementationIdentity: {
      scriptPath: __filename,
      scriptSha256: hashFileIfExists(__filename),
      focusedTestPath: TEST_PATH,
      focusedTestSha256: hashFileIfExists(TEST_PATH),
    },
    phaseA: {
      status: timeSelection.status,
      selection: timeSelection,
      diagnostics,
      timeLineage: {
        conclusion: timeSelection.selectedHypothesisId
          ? 'unique empirical mapping for this exploratory cache'
          : 'no unique empirical mapping',
        formalSourceEpochLineageVerified: false,
        needsReview: true,
        note: 'An empirical clock winner does not rewrite Z labels or prove broker source epoch lineage',
      },
    },
    phaseB,
  };
  assertNoOutcomeFields(report);
  return report;
}

function writeOnce(filePath, payload) {
  const body = `${JSON.stringify(payload, null, 2)}\n`;
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, body, { flag: 'wx' });
  return sha256(body);
}

function parseCli(argv = process.argv.slice(2)) {
  const options = { outputPath: DEFAULT_OUTPUT_PATH };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--output') {
      options.outputPath = path.resolve(argv[index + 1]);
      index += 1;
    } else {
      throw new Error(`Unknown argument: ${token}`);
    }
  }
  return options;
}

async function main() {
  const options = parseCli();
  const report = await runExploration();
  const outputSha256 = writeOnce(options.outputPath, report);
  process.stdout.write(`${JSON.stringify({
    researchId: report.researchId,
    finalStatus: report.finalStatus,
    stageCAllowed: report.stageCAllowed,
    outputPath: options.outputPath,
    outputSha256,
    dataIdentity: report.dataIdentity,
    phaseA: report.phaseA.selection,
    phaseB: report.phaseB.status === 'NOT_RUN'
      ? report.phaseB
      : {
        status: report.phaseB.status,
        counts: report.phaseB.base.counts,
        directionCounts: report.phaseB.base.directionCounts,
        gate: report.phaseB.gate,
      },
  }, null, 2)}\n`);
}

if (require.main === module) {
  main().catch((error) => {
    process.stderr.write(`${error.stack || error.message}\n`);
    process.exitCode = 1;
  });
}

module.exports = {
  ANALYSIS_FROM,
  BANNED_OUTCOME_EXACT_KEYS,
  BANNED_OUTCOME_KEYS,
  CACHE_STORE_DIR,
  DATA_FROM,
  DEFAULT_OUTPUT_PATH,
  PHASE_A_GATES,
  PHASE_B_GATES,
  PRE_HOLDOUT_TO,
  RESEARCH_ID,
  RESEARCH_WINDOWS,
  SEALED_HOLDOUT_FROM,
  SIGNAL_CONTRACT,
  SYMBOL,
  TIMEFRAME,
  TIME_HYPOTHESES,
  TIME_SELECTION_CATEGORIES,
  assertDailyEventLimit,
  assertNoOutcomeFields,
  assertRowsInsideHalfOpenRange,
  buildCompleteSessions,
  buildSignalFunnel,
  compareEventSets,
  evaluateSessionAgainstHistory,
  evaluateSignalGate,
  evaluateTimeHypothesis,
  londonParts,
  mapCacheTimestamp,
  mapCandles,
  previousCompleteSessions,
  projectInputCandle,
  quantile,
  resolveUniqueWallClockEpoch,
  runExploration,
  selectTimeContract,
  sessionFromHourMap,
  stableSeriesHash,
  writeOnce,
};
