const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const historicalCandleStore = require('../src/services/historicalCandleStore');

const RESEARCH_ID = 'XBRUSD_ICE_DAILY_SETTLEMENT_PRESSURE_RELEASE_EXPLORATORY_20260727';
const SYMBOL = 'XBRUSD';
const TIMEFRAME = '5m';
const TIMEFRAME_MS = 5 * 60 * 1000;
const DATA_FROM = '2025-07-17T03:00:00.000Z';
const DATA_TO = '2026-07-17T23:55:00.000Z';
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
  'xbrusd-ice-daily-settlement-pressure-release-exploratory-20260727-phase-a-iteration2.json',
);
const TEST_PATH = path.resolve(
  __dirname,
  '..',
  'tests',
  'explore-xbrusd-ice-daily-settlement-pressure-release.test.js',
);
const SUPERSEDED_REPORT = Object.freeze({
  relativePath:
    'reports/xbrusd-ice-daily-settlement-pressure-release-exploratory-20260727-phase-a.json',
  sha256: '83da5551ea625d9ce3798537031143714459dd52295440049489b19dcff9614d',
  originalStatus: 'STOP_DATA_CONTRACT',
  contaminationStatus: 'OLD_STOP_NOT_CONTAMINATED',
});

const OFFICIAL_SOURCE_URLS = Object.freeze([
  'https://www.ice.com/products/219/Brent-Crude-Futures',
  'https://www.ice.com/api/productguide/spec/219/pdf',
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
  eventBucketStartMinuteLondon: (19 * 60) + 25,
  settlementWindowStartMinuteLondon: (19 * 60) + 28,
  settlementWindowEndMinuteLondon: (19 * 60) + 30,
  priorActivityBars: 8,
  dailyTopRank: 3,
  minimumCompleteEventDays: 220,
  minimumDstRegimeDays: 60,
  minimumMedianEventToPrior8ActivityRatio: 1.25,
  minimumDailyTop3Rate: 0.55,
  minimumDstDailyTop3Rate: 0.50,
  minimumWinnerTop3Margin: 0.15,
});

const START_LABEL_CONTRACT = Object.freeze({
  requiredSemantic: 'bar_open',
  proven: false,
  status: 'UNPROVEN_HISTORICAL_CACHE_PROVENANCE',
  reason: 'historical_cache_lacks_immutable_bar_start_provenance',
  evidenceRequired:
    'write-once source receipt binding raw epoch, resolved broker symbol, producer identity, and timestampSemantic=bar_open to these cache bytes',
});

const TIME_SELECTION_CATEGORIES = Object.freeze([
  'exactEventCompleteness',
  'settlementActivityClock',
  'dstConsistency',
  'startLabelContract',
]);

const FORBIDDEN_FIELD_PATTERNS = Object.freeze([
  /^pf$/,
  /^pl$/,
  /^p\/l$/,
  /^p_l$/,
  /^roi$/,
  /^return$/,
  /^returns$/,
  /pnl/,
  /profit/,
  /grossgain/,
  /grossloss/,
  /winrate/,
  /^wins$/,
  /^losses$/,
  /expectancy/,
  /sharpe/,
  /sortino/,
  /calmar/,
  /cagr/,
  /payoffratio/,
  /drawdown/,
  /equitycurve/,
  /future/,
  /forward(?!fill)/,
  /futurehigh/,
  /futurelow/,
  /futurereturn/,
  /futuremove/,
  /forwardreturn/,
  /nextbarclose/,
  /nextcandleclose/,
  /reward/,
  /targethit/,
  /stophit/,
  /hitrate/,
  /lookahead/,
  /rmultiple/,
  /returnbps/,
  /totalreturn/,
  /netreturn/,
  /^exit$/,
  /exitprice/,
  /^mfe$/,
  /^mae$/,
  /^outcome$/,
]);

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

function normalizeFieldName(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9/_]/g, '');
}

function isForbiddenFieldName(value) {
  const normalized = normalizeFieldName(value);
  return FORBIDDEN_FIELD_PATTERNS.some((pattern) => pattern.test(normalized));
}

function assertNoForbiddenFields(value, location = 'root') {
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertNoForbiddenFields(item, `${location}[${index}]`));
    return true;
  }
  if (!value || typeof value !== 'object') return true;
  for (const key of Object.keys(value)) {
    if (isForbiddenFieldName(key)) {
      const error = new Error(`Forbidden research field at ${location}.${key}`);
      error.code = 'FORBIDDEN_RESEARCH_FIELD';
      throw error;
    }
    assertNoForbiddenFields(value[key], `${location}.${key}`);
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

function partsFromFormatter(formatter, epoch) {
  const values = {};
  for (const part of formatter.formatToParts(new Date(epoch))) {
    if (part.type !== 'literal') values[part.type] = part.value;
  }
  return {
    year: Number(values.year),
    month: Number(values.month),
    day: Number(values.day),
    hour: Number(values.hour),
    minute: Number(values.minute),
    second: Number(values.second || 0),
  };
}

function sameWallClock(left, right) {
  return ['year', 'month', 'day', 'hour', 'minute', 'second']
    .every((key) => Number(left?.[key]) === Number(right?.[key]));
}

function resolveUniqueWallClockEpoch(parts, timeZone) {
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
  const likelyOffsets = timeZone === 'Europe/London'
    ? [0, 60]
    : timeZone === 'Europe/Helsinki'
      ? [120, 180]
      : Array.from({ length: 113 }, (_, index) => -840 + (index * 15));
  const formatter = getZoneFormatter(timeZone);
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

function parseDateKey(dateKey) {
  const match = String(dateKey || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) throw new Error(`Invalid date key: ${dateKey}`);
  return {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
  };
}

function dateKeyFromEpoch(epoch) {
  return new Date(epoch).toISOString().slice(0, 10);
}

function addDaysToDateKey(dateKey, days) {
  const parts = parseDateKey(dateKey);
  return dateKeyFromEpoch(Date.UTC(parts.year, parts.month - 1, parts.day + days));
}

function dateKeysBetween(from, to) {
  const start = toEpoch(from);
  const endExclusive = toEpoch(to);
  if (start == null || endExclusive == null || endExclusive <= start) return [];
  const first = `${toIso(start).slice(0, 10)}`;
  const last = `${toIso(endExclusive - 1).slice(0, 10)}`;
  const values = [];
  for (let key = first; key <= last; key = addDaysToDateKey(key, 1)) values.push(key);
  return values;
}

function isWeekdayDateKey(dateKey) {
  const parts = parseDateKey(dateKey);
  const weekday = new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay();
  return weekday >= 1 && weekday <= 5;
}

function londonWallEpoch(dateKey, minuteOfDay) {
  const parts = parseDateKey(dateKey);
  const resolution = resolveUniqueWallClockEpoch({
    ...parts,
    hour: Math.floor(minuteOfDay / 60),
    minute: minuteOfDay % 60,
    second: 0,
  }, 'Europe/London');
  if (resolution.status !== 'UNIQUE_LOCAL_TIME') {
    const error = new Error(`London wall clock is not unique for ${dateKey} ${minuteOfDay}`);
    error.code = resolution.status;
    throw error;
  }
  return resolution.epochMs;
}

function londonDstRegime(epoch) {
  const wall = partsFromFormatter(getZoneFormatter('Europe/London'), epoch);
  const wallAsUtc = Date.UTC(
    wall.year,
    wall.month - 1,
    wall.day,
    wall.hour,
    wall.minute,
    wall.second,
  );
  return Math.round((wallAsUtc - epoch) / 60000) === 60
    ? 'LONDON_DST'
    : 'LONDON_STANDARD';
}

function cacheLabelIsoForActualEpoch(epoch, hypothesis) {
  if (!Number.isFinite(epoch)) throw new Error('Actual epoch must be finite');
  if (hypothesis?.kind === 'fixed') {
    return toIso(epoch + (Number(hypothesis.brokerOffsetMinutes || 0) * 60 * 1000));
  }
  if (hypothesis?.kind === 'iana_wall_clock') {
    const wall = partsFromFormatter(getZoneFormatter(hypothesis.timeZone), epoch);
    return toIso(Date.UTC(
      wall.year,
      wall.month - 1,
      wall.day,
      wall.hour,
      wall.minute,
      wall.second,
    ));
  }
  throw new Error(`Unknown time hypothesis: ${hypothesis?.id || 'undefined'}`);
}

function projectPhaseACandle(candle = {}) {
  assertNoForbiddenFields(candle, 'inputCandle');
  const time = toIso(candle.time);
  const tickActivity = Number(candle.tickVolume);
  const exchangeActivity = Number(candle.volume);
  const useTickActivity = Number.isFinite(tickActivity) && tickActivity >= 0;
  const activity = useTickActivity ? tickActivity : exchangeActivity;
  if (!time || !Number.isFinite(activity) || activity < 0) {
    const error = new Error('Phase-A candle requires a valid time and non-negative activity count');
    error.code = 'INVALID_PHASE_A_CANDLE';
    throw error;
  }
  return {
    time,
    activity,
    activitySource: useTickActivity ? 'tickVolume' : 'volume',
  };
}

function stableActivitySeriesHash(candles = []) {
  const rows = candles.map(projectPhaseACandle);
  return sha256(rows.map((row) => [
    row.time,
    row.activity,
    row.activitySource,
  ].join('|')).join('\n'));
}

function inspectInputSeries(candles = []) {
  let invalidCount = 0;
  let duplicateCount = 0;
  let outOfOrderCount = 0;
  let misalignedCount = 0;
  let previousEpoch = null;
  const times = new Set();
  const activitySources = {};
  for (const raw of Array.isArray(candles) ? candles : []) {
    let candle;
    try {
      candle = projectPhaseACandle(raw);
    } catch (error) {
      if (error.code === 'FORBIDDEN_RESEARCH_FIELD') throw error;
      invalidCount += 1;
      continue;
    }
    const epoch = toEpoch(candle.time);
    if (times.has(candle.time)) duplicateCount += 1;
    times.add(candle.time);
    if (previousEpoch != null && epoch < previousEpoch) outOfOrderCount += 1;
    if (epoch % TIMEFRAME_MS !== 0) misalignedCount += 1;
    previousEpoch = epoch;
    activitySources[candle.activitySource] = (activitySources[candle.activitySource] || 0) + 1;
  }
  return {
    rowCount: Array.isArray(candles) ? candles.length : 0,
    invalidCount,
    duplicateCount,
    outOfOrderCount,
    misalignedCount,
    firstTime: candles.length ? toIso(candles[0]?.time) : null,
    lastTime: candles.length ? toIso(candles[candles.length - 1]?.time) : null,
    activitySources,
    inputProjectionFields: ['time', 'tickVolume', 'volume'],
    priceFieldsProjected: false,
  };
}

function assertRowsInsideHalfOpenRange(candles, from, to) {
  const fromEpoch = toEpoch(from);
  const toEpochExclusive = toEpoch(to);
  for (const raw of Array.isArray(candles) ? candles : []) {
    const candle = projectPhaseACandle(raw);
    const epoch = toEpoch(candle.time);
    if (epoch < fromEpoch || epoch >= toEpochExclusive) {
      const error = new Error(`${candle.time} is outside [${from}, ${to})`);
      error.code = 'ROW_OUTSIDE_FROZEN_RANGE';
      throw error;
    }
  }
  return true;
}

function buildCandleMap(candles = []) {
  const result = new Map();
  for (const raw of candles) {
    const candle = projectPhaseACandle(raw);
    if (result.has(candle.time)) {
      const error = new Error(`Duplicate exact M5 label: ${candle.time}`);
      error.code = 'DUPLICATE_EXACT_M5_LABEL';
      throw error;
    }
    result.set(candle.time, candle);
  }
  return result;
}

function summarizeMonths(rows = []) {
  const grouped = new Map();
  for (const row of rows) {
    const month = row.date.slice(0, 7);
    if (!grouped.has(month)) grouped.set(month, []);
    grouped.get(month).push(row);
  }
  return [...grouped.entries()].map(([month, monthRows]) => ({
    month,
    completeEventDays: monthRows.length,
    dailyTop3Rate: round(
      monthRows.filter((row) => row.eventInDailyTop3).length / monthRows.length,
    ),
    medianEventToPrior8ActivityRatio: round(
      median(monthRows.map((row) => row.eventToPrior8ActivityRatio)),
    ),
  }));
}

function evaluateTimeHypothesis({
  candles,
  hypothesis,
  gates = PHASE_A_GATES,
  dateKeys = dateKeysBetween(DATA_FROM, DATA_TO),
}) {
  assertNoForbiddenFields({ hypothesis, gates });
  const byLabel = buildCandleMap(candles);
  const completeRows = [];
  const exclusions = {
    missingEventBucket: 0,
    missingPriorActivityBar: 0,
    nonPositivePriorMedian: 0,
    insufficientDailyActivityBars: 0,
  };
  let eligibleWeekdays = 0;

  for (const date of dateKeys) {
    if (!isWeekdayDateKey(date)) continue;
    eligibleWeekdays += 1;
    const eventEpoch = londonWallEpoch(date, gates.eventBucketStartMinuteLondon);
    const eventLabel = cacheLabelIsoForActualEpoch(eventEpoch, hypothesis);
    const event = byLabel.get(eventLabel);
    if (!event) {
      exclusions.missingEventBucket += 1;
      continue;
    }

    const prior = [];
    for (let offset = 1; offset <= gates.priorActivityBars; offset += 1) {
      const label = cacheLabelIsoForActualEpoch(eventEpoch - (offset * TIMEFRAME_MS), hypothesis);
      const row = byLabel.get(label);
      if (!row) break;
      prior.push(row.activity);
    }
    if (prior.length !== gates.priorActivityBars) {
      exclusions.missingPriorActivityBar += 1;
      continue;
    }
    const priorMedian = median(prior);
    if (!(priorMedian > 0)) {
      exclusions.nonPositivePriorMedian += 1;
      continue;
    }

    const dayStart = londonWallEpoch(date, 0);
    const nextDayStart = londonWallEpoch(addDaysToDateKey(date, 1), 0);
    const dailyActivity = [];
    for (let epoch = dayStart; epoch < nextDayStart; epoch += TIMEFRAME_MS) {
      const row = byLabel.get(cacheLabelIsoForActualEpoch(epoch, hypothesis));
      if (row) dailyActivity.push(row.activity);
    }
    if (dailyActivity.length < gates.dailyTopRank) {
      exclusions.insufficientDailyActivityBars += 1;
      continue;
    }
    const dailyRank = 1 + dailyActivity.filter((value) => value > event.activity).length;
    completeRows.push({
      date,
      dstRegime: londonDstRegime(eventEpoch),
      eventLabel,
      observedDailyBars: dailyActivity.length,
      eventActivity: event.activity,
      prior8ActivityMedian: priorMedian,
      eventToPrior8ActivityRatio: event.activity / priorMedian,
      dailyActivityRank: dailyRank,
      eventInDailyTop3: dailyRank <= gates.dailyTopRank,
    });
  }

  const completeEventDays = completeRows.length;
  const dailyTop3Rate = completeEventDays
    ? completeRows.filter((row) => row.eventInDailyTop3).length / completeEventDays
    : 0;
  const medianActivityRatio = median(
    completeRows.map((row) => row.eventToPrior8ActivityRatio),
  ) || 0;
  const dstRows = ['LONDON_STANDARD', 'LONDON_DST'].map((regime) => {
    const rows = completeRows.filter((row) => row.dstRegime === regime);
    const top3Count = rows.filter((row) => row.eventInDailyTop3).length;
    const rate = rows.length ? top3Count / rows.length : 0;
    return {
      regime,
      completeEventDays: rows.length,
      dailyTop3Rate: round(rate),
      passes: rows.length >= gates.minimumDstRegimeDays
        && rate >= gates.minimumDstDailyTop3Rate,
    };
  });
  const checks = {
    exactEventCompleteness: completeEventDays >= gates.minimumCompleteEventDays,
    settlementActivityClock:
      medianActivityRatio >= gates.minimumMedianEventToPrior8ActivityRatio
      && dailyTop3Rate >= gates.minimumDailyTop3Rate,
    dstConsistency: dstRows.every((row) => row.passes),
    startLabelContract: START_LABEL_CONTRACT.proven === true,
  };
  const diagnostic = {
    id: hypothesis.id,
    label: hypothesis.label,
    selectedBy: [...TIME_SELECTION_CATEGORIES],
    checks,
    allPass: TIME_SELECTION_CATEGORIES.every((category) => checks[category] === true),
    eligibleWeekdays,
    completeEventDays,
    exactEventCompleteRate: eligibleWeekdays ? round(completeEventDays / eligibleWeekdays) : 0,
    medianEventToPrior8ActivityRatio: round(medianActivityRatio),
    dailyTop3Rate: round(dailyTop3Rate),
    dstRows,
    observedDailyBars: {
      minimum: completeRows.length
        ? Math.min(...completeRows.map((row) => row.observedDailyBars))
        : null,
      median: round(median(completeRows.map((row) => row.observedDailyBars))),
      maximum: completeRows.length
        ? Math.max(...completeRows.map((row) => row.observedDailyBars))
        : null,
    },
    exclusions,
    monthlyRows: summarizeMonths(completeRows),
  };
  assertNoForbiddenFields(diagnostic);
  return diagnostic;
}

function selectTimeContract(diagnostics = [], gates = PHASE_A_GATES) {
  assertNoForbiddenFields({ diagnostics, gates });
  for (const diagnostic of diagnostics) {
    const categories = Object.keys(diagnostic?.checks || {});
    const unknown = categories.filter((key) => !TIME_SELECTION_CATEGORIES.includes(key));
    const missing = TIME_SELECTION_CATEGORIES.filter((key) => !categories.includes(key));
    if (unknown.length || missing.length) {
      const error = new Error(
        `Invalid time selection categories; unknown=${unknown.join(', ') || 'none'}; `
        + `missing=${missing.join(', ') || 'none'}`,
      );
      error.code = 'INVALID_TIME_SELECTION_CATEGORY';
      throw error;
    }
  }
  const ranking = [...diagnostics].sort((left, right) => (
    Number(right.dailyTop3Rate || 0) - Number(left.dailyTop3Rate || 0)
    || Number(right.medianEventToPrior8ActivityRatio || 0)
      - Number(left.medianEventToPrior8ActivityRatio || 0)
    || String(left.id).localeCompare(String(right.id))
  ));
  const best = ranking[0] || null;
  const runnerUp = ranking[1] || null;
  const winnerTop3Margin = best
    ? Number(best.dailyTop3Rate || 0) - Number(runnerUp?.dailyTop3Rate || 0)
    : 0;
  const empiricalCategories = TIME_SELECTION_CATEGORIES.filter(
    (category) => category !== 'startLabelContract',
  );
  const empiricalPassing = diagnostics.filter((row) => empiricalCategories.every(
    (category) => row.checks[category] === true,
  ));
  const passing = diagnostics.filter((row) => row.allPass === true);
  const base = {
    bestObservedHypothesisId: best?.id || null,
    selectedHypothesisId: null,
    passingHypothesisIds: passing.map((row) => row.id),
    empiricalPassingHypothesisIds: empiricalPassing.map((row) => row.id),
    winnerTop3Margin: round(winnerTop3Margin),
    requiredWinnerTop3Margin: gates.minimumWinnerTop3Margin,
    ranking: ranking.map((row) => ({
      id: row.id,
      dailyTop3Rate: row.dailyTop3Rate,
      medianEventToPrior8ActivityRatio: row.medianEventToPrior8ActivityRatio,
      allPass: row.allPass,
    })),
  };
  const startLabelProven = diagnostics.length > 0 && diagnostics.every(
    (row) => row.checks.startLabelContract === true,
  );
  if (!startLabelProven) {
    return {
      ...base,
      status: 'STOP_DATA_CONTRACT',
      reason: 'start_label_unproven',
    };
  }
  if (!passing.length) {
    return {
      ...base,
      status: 'STOP_DATA_CONTRACT',
      reason: 'no_time_hypothesis_met_frozen_phase_a_gates',
    };
  }
  if (passing.length !== 1 || best?.id !== passing[0].id) {
    return {
      ...base,
      status: 'STOP_DATA_CONTRACT',
      reason: 'time_hypothesis_not_unique_under_frozen_gates',
    };
  }
  if (winnerTop3Margin < gates.minimumWinnerTop3Margin) {
    return {
      ...base,
      status: 'STOP_DATA_CONTRACT',
      reason: 'winner_top3_margin_below_frozen_minimum',
    };
  }
  return {
    ...base,
    status: 'PASS_UNIQUE_EMPIRICAL_TIME_CONTRACT',
    selectedHypothesisId: passing[0].id,
    reason: 'unique_non_revenue_time_evidence_winner',
  };
}

async function runPhaseA(options = {}) {
  const from = options.from || DATA_FROM;
  const to = options.to || DATA_TO;
  if (from !== DATA_FROM || to !== DATA_TO) {
    const error = new Error(`Frozen half-open range must remain [${DATA_FROM}, ${DATA_TO})`);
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
    to,
  });
  const candles = Array.isArray(window?.candles) ? window.candles : [];
  const inputAudit = inspectInputSeries(candles);
  if (!candles.length
    || inputAudit.invalidCount
    || inputAudit.duplicateCount
    || inputAudit.outOfOrderCount
    || inputAudit.misalignedCount) {
    const error = new Error('XBRUSD M5 input failed structural validation');
    error.code = 'INPUT_SERIES_INVALID';
    throw error;
  }
  assertRowsInsideHalfOpenRange(candles, from, to);

  const diagnostics = TIME_HYPOTHESES.map((hypothesis) => evaluateTimeHypothesis({
    candles,
    hypothesis,
  }));
  const selection = selectTimeContract(diagnostics);
  const manifestPath = historicalCandleStore.getManifestPath(
    SYMBOL,
    TIMEFRAME,
    CACHE_STORE_DIR,
  );
  const seriesSha256 = stableActivitySeriesHash(candles);
  const combinedInputHash = sha256([
    from,
    to,
    seriesSha256,
    hashFileIfExists(manifestPath),
    sha256(JSON.stringify(TIME_HYPOTHESES)),
    sha256(JSON.stringify(PHASE_A_GATES)),
    sha256(JSON.stringify(START_LABEL_CONTRACT)),
    sha256(JSON.stringify(SUPERSEDED_REPORT)),
    hashFileIfExists(__filename),
    hashFileIfExists(TEST_PATH),
  ].join('|'));
  const passed = selection.status === 'PASS_UNIQUE_EMPIRICAL_TIME_CONTRACT';
  const report = {
    schemaVersion: 1,
    researchId: RESEARCH_ID,
    generatedAt: new Date().toISOString(),
    purpose: 'Test whether cached XBRUSD M5 activity can uniquely expose the ICE Brent daily settlement clock before any signal or replay work',
    finalStatus: selection.status,
    governance: {
      exploratoryOnly: true,
      phaseAOnly: true,
      revenueMetricsRead: false,
      priceFieldsProjected: false,
      startLabelProven: false,
      brokerRuntimeTouched: false,
      phaseBImplemented: false,
      paperLiveBlocked: true,
      existingXbrV1V2Unchanged: true,
    },
    evidenceSupersession: {
      iteration: 2,
      accepted: true,
      supersedes: SUPERSEDED_REPORT,
      statement:
        'The original write-once STOP report remains byte-identical and uncontaminated; iteration2 is the accepted evidence after strengthening fail-closed provenance and outcome-field contracts.',
    },
    officialEvidenceBoundary: {
      urls: [...OFFICIAL_SOURCE_URLS],
      supported: 'ICE Brent daily settlement uses a two-minute trade-weighted window beginning at 19:28 London time',
      notSupported: 'Broker CFD tick activity equivalence to ICE trade volume, cache source epoch lineage, post-settlement direction, or tradability',
    },
    frozenContract: {
      symbol: SYMBOL,
      timeframe: TIMEFRAME,
      halfOpenRange: { from, to },
      timeHypotheses: TIME_HYPOTHESES,
      phaseAGates: PHASE_A_GATES,
      startLabelContract: START_LABEL_CONTRACT,
      exactM5Only: true,
      forwardFill: false,
      nearestNeighbor: false,
      eventBucketSemantics: '19:25 London M5 open bucket contains the official 19:28-19:30 settlement window',
      activityMeasure: 'tickVolume preferred, volume only as a field-level fallback',
    },
    dataIdentity: {
      cacheStoreDir: CACHE_STORE_DIR,
      manifestPath,
      manifestSha256: hashFileIfExists(manifestPath),
      seriesSha256,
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
      status: selection.status,
      selection,
      diagnostics,
      timeLineage: {
        formalSourceEpochLineageVerified: false,
        barStartLabelVerified: false,
        needsReview: true,
        note:
          'An empirical activity-clock winner cannot pass while bar-start provenance is unproven and cannot rewrite cache Z labels',
      },
    },
    nextStage: {
      allowed: passed,
      status: 'NOT_RUN',
      reason: passed
        ? 'phase_a_only_script_finished; separate authorization and implementation required'
        : selection.reason === 'start_label_unproven'
          ? 'start_label_unproven; signal funnel and replay are prohibited'
          : 'phase_a_failed; signal funnel and replay are prohibited',
    },
  };
  assertNoForbiddenFields(report);
  return report;
}

function writeOnce(filePath, payload) {
  assertNoForbiddenFields(payload);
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
      if (!argv[index + 1]) throw new Error('--output requires a path');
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
  const report = await runPhaseA();
  const outputSha256 = writeOnce(options.outputPath, report);
  process.stdout.write(`${JSON.stringify({
    researchId: report.researchId,
    finalStatus: report.finalStatus,
    outputPath: options.outputPath,
    outputSha256,
    nextStage: report.nextStage,
    phaseASelection: report.phaseA.selection,
  }, null, 2)}\n`);
}

if (require.main === module) {
  main().catch((error) => {
    process.stderr.write(`${error.stack || error.message}\n`);
    process.exitCode = 1;
  });
}

module.exports = {
  CACHE_STORE_DIR,
  DATA_FROM,
  DATA_TO,
  DEFAULT_OUTPUT_PATH,
  FORBIDDEN_FIELD_PATTERNS,
  OFFICIAL_SOURCE_URLS,
  PHASE_A_GATES,
  RESEARCH_ID,
  START_LABEL_CONTRACT,
  SUPERSEDED_REPORT,
  SYMBOL,
  TIMEFRAME,
  TIME_HYPOTHESES,
  TIME_SELECTION_CATEGORIES,
  assertNoForbiddenFields,
  assertRowsInsideHalfOpenRange,
  cacheLabelIsoForActualEpoch,
  dateKeysBetween,
  evaluateTimeHypothesis,
  inspectInputSeries,
  londonDstRegime,
  londonWallEpoch,
  projectPhaseACandle,
  resolveUniqueWallClockEpoch,
  runPhaseA,
  selectTimeContract,
  stableActivitySeriesHash,
  writeOnce,
};
