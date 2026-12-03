const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const historicalCandleStore = require('../src/services/historicalCandleStore');

const RESEARCH_ID = 'USDCHF_LONDON_FIX_INVENTORY_UNWIND_EXPLORATORY_20260726';
const SYMBOL = 'USDCHF';
const TIMEFRAME = '5m';
const TIMEFRAME_MS = 5 * 60 * 1000;
const DATA_FROM = '2024-08-01T00:00:00.000Z';
const PRE_HOLDOUT_TO = '2026-03-01T00:00:00.000Z';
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
  'usdchf-london-fix-inventory-unwind-exploratory-20260726-phase-a-b-iteration3.json',
);
const SUPERSEDED_OUTPUT_PATH = path.resolve(
  __dirname,
  '..',
  'reports',
  'usdchf-london-fix-inventory-unwind-exploratory-20260726-phase-a-b-iteration2.json',
);
const EARLIER_SUPERSEDED_OUTPUT_PATH = path.resolve(
  __dirname,
  '..',
  'reports',
  'usdchf-london-fix-inventory-unwind-exploratory-20260726-phase-a-b.json',
);
const TEST_PATH = path.resolve(
  __dirname,
  '..',
  'tests',
  'explore-usdchf-london-fix-inventory-unwind.test.js',
);

const OFFICIAL_SOURCE_URLS = Object.freeze([
  'https://www.lseg.com/en/ftse-russell/benchmarks/wmr-fx-benchmarks',
  'https://www.lseg.com/content/dam/ftse-russell/en_us/documents/ground-rules/wmr-fx-methodology.pdf',
  'https://www.fca.org.uk/publications/occasional-papers/occasional-paper-no-46-fixing-fix-assessing-effectiveness-4pm-fix',
  'https://www.bankofengland.co.uk/minutes/2025/march/fxjsc-main-committee-meeting-13-march-2025',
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
  minimumCompleteEventDays: 380,
  minimumSessionCompleteRate: 0.97,
  minimumFixTop3Rate: 0.60,
  minimumFixVolumeRatio: 1.25,
  minimumRegimeDays: 40,
  minimumRegimeFixTop3Rate: 0.60,
  minimumWeekendGapSamples: 40,
  minimumWeekendClosureAlignmentRate: 0.80,
  acceptedAggregatePeakMinutes: Object.freeze([15 * 60 + 50, 15 * 60 + 55, 16 * 60]),
});

const SIGNAL_CONTRACT = Object.freeze({
  rollingSessions: 60,
  zEntry: 1.50,
  zNeighborhood: Object.freeze([1.35, 1.65]),
  fixMinuteLondon: 16 * 60,
  pseudoFixMinutesLondon: Object.freeze([15 * 60, 17 * 60]),
  displacementStartOffsetMinutes: -30,
  displacementEndOffsetMinutes: -5,
  minimumDirectionalEfficiency: 0.60,
  minimumFixVolumeRatio: 1.25,
  minimumCloseLocationFraction: 0.75,
  confirmationOffsetsMinutes: Object.freeze([0, 5]),
  decisionOffsetMinutes: 10,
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
  zNeighborhoodCountRatio: Object.freeze([0.70, 1.30]),
  minimumZNeighborhoodDirectionAgreement: 0.85,
  minimumZNeighborhoodEventMonths: 12,
  minimumRealVsPseudoConfirmedRateMultiple: 1.20,
});

const TIME_SELECTION_CATEGORIES = Object.freeze([
  'fixVolumeClock',
  'dstConsistency',
  'eventWindowCompleteness',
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

function mad(values = [], center = median(values)) {
  if (!Number.isFinite(center)) return null;
  return median(values.filter(Number.isFinite).map((value) => Math.abs(value - center)));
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
    tickVolume: Number(candle.tickVolume ?? candle.volume ?? 0),
    spread: Number(candle.spread ?? 0),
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
    )),
  };
}

function mapCandles(candles, hypothesis, perturbationMinutes = 0) {
  return candles.map((raw) => {
    const candle = projectInputCandle(raw);
    const mappedEpoch = mapCacheTimestamp(candle.time, hypothesis)
      + (perturbationMinutes * 60 * 1000);
    return {
      ...candle,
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
    if (!grouped.has(row.london.date)) grouped.set(row.london.date, new Map());
    const byMinute = grouped.get(row.london.date);
    if (byMinute.has(row.london.minuteOfDay)) {
      const error = new Error(
        `Duplicate London minute ${row.london.date} ${row.london.minuteOfDay}`,
      );
      error.code = 'DUPLICATE_MAPPED_MINUTE';
      throw error;
    }
    byMinute.set(row.london.minuteOfDay, row);
  }
  return grouped;
}

function minuteRange(startMinute, endMinute) {
  const values = [];
  for (let minute = startMinute; minute <= endMinute; minute += 5) values.push(minute);
  return values;
}

function summarizeWeekendClosures(mappedRows = []) {
  const gaps = [];
  for (let index = 1; index < mappedRows.length; index += 1) {
    const previous = mappedRows[index - 1];
    const current = mappedRows[index];
    const gapMs = current.mappedEpoch - previous.mappedEpoch;
    if (gapMs < 24 * 60 * 60 * 1000) continue;
    const aligned = previous.london.weekday === 5
      && current.london.weekday === 0
      && previous.london.hour >= 20
      && previous.london.hour <= 23
      && current.london.hour >= 20
      && current.london.hour <= 23;
    gaps.push({
      previous: previous.mappedTime,
      current: current.mappedTime,
      previousLondon: `${previous.london.date} ${String(previous.london.hour).padStart(2, '0')}:${String(previous.london.minute).padStart(2, '0')}`,
      currentLondon: `${current.london.date} ${String(current.london.hour).padStart(2, '0')}:${String(current.london.minute).padStart(2, '0')}`,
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
  const mappedRows = mapCandles(candles, hypothesis);
  const grouped = groupMappedByLondonDate(mappedRows);
  const requiredMinutes = minuteRange(15 * 60, 16 * 60 + 30);
  const eligibleDays = [];
  const completeDays = [];
  const minuteVolumes = new Map();
  for (const [date, byMinute] of grouped.entries()) {
    const first = byMinute.values().next().value;
    if (!first || first.london.weekday < 1 || first.london.weekday > 5) continue;
    eligibleDays.push(date);
    if (!requiredMinutes.every((minute) => byMinute.has(minute))) continue;
    completeDays.push({
      date,
      byMinute,
      dstRegime: byMinute.get(16 * 60)?.dstRegime || first.dstRegime,
    });
    for (const minute of requiredMinutes) {
      if (!minuteVolumes.has(minute)) minuteVolumes.set(minute, []);
      minuteVolumes.get(minute).push(byMinute.get(minute).tickVolume);
    }
  }

  const completeRate = eligibleDays.length ? completeDays.length / eligibleDays.length : 0;
  const dailyPeakRows = completeDays.map((day) => {
    const ranked = requiredMinutes
      .map((minute) => ({
        minute,
        tickVolume: day.byMinute.get(minute).tickVolume,
      }))
      .sort((left, right) => right.tickVolume - left.tickVolume);
    const topThree = ranked.slice(0, 3).map((row) => row.minute);
    const fixInTopThree = topThree.includes(15 * 60 + 55) || topThree.includes(16 * 60);
    return {
      date: day.date,
      dstRegime: day.dstRegime,
      topThree,
      fixInTopThree,
    };
  });
  const fixTop3Rate = dailyPeakRows.length
    ? dailyPeakRows.filter((row) => row.fixInTopThree).length / dailyPeakRows.length
    : 0;
  const aggregateMinuteMedians = [...minuteVolumes.entries()]
    .map(([minute, values]) => ({ minute, medianTickVolume: median(values) }))
    .sort((left, right) => right.medianTickVolume - left.medianTickVolume);
  const aggregatePeakMinute = aggregateMinuteMedians[0]?.minute ?? null;
  const fixVolume = Math.max(
    median(minuteVolumes.get(15 * 60 + 55) || []) || 0,
    median(minuteVolumes.get(16 * 60) || []) || 0,
  );
  const baselineVolume = median(
    minuteRange(15 * 60, 15 * 60 + 30)
      .map((minute) => median(minuteVolumes.get(minute) || []))
      .filter(Number.isFinite),
  );
  const fixVolumeRatio = baselineVolume > 0 ? fixVolume / baselineVolume : 0;

  const regimeRows = ['LONDON_STANDARD', 'LONDON_DST'].map((regime) => {
    const rows = dailyPeakRows.filter((row) => row.dstRegime === regime);
    const passCount = rows.filter((row) => row.fixInTopThree).length;
    return {
      regime,
      days: rows.length,
      fixTop3Rate: rows.length ? round(passCount / rows.length) : 0,
      passes: rows.length >= gates.minimumRegimeDays
        && (rows.length ? passCount / rows.length : 0) >= gates.minimumRegimeFixTop3Rate,
    };
  });
  const weekendClosure = summarizeWeekendClosures(mappedRows);

  const checks = {
    fixVolumeClock: completeDays.length >= gates.minimumCompleteEventDays
      && fixTop3Rate >= gates.minimumFixTop3Rate
      && fixVolumeRatio >= gates.minimumFixVolumeRatio
      && gates.acceptedAggregatePeakMinutes.includes(aggregatePeakMinute),
    dstConsistency: regimeRows.every((row) => row.passes),
    eventWindowCompleteness: completeDays.length >= gates.minimumCompleteEventDays
      && completeRate >= gates.minimumSessionCompleteRate,
    weekendClosurePattern: weekendClosure.samples >= gates.minimumWeekendGapSamples
      && weekendClosure.alignmentRate >= gates.minimumWeekendClosureAlignmentRate,
  };
  const allPass = TIME_SELECTION_CATEGORIES.every((category) => checks[category] === true);
  const diagnostic = {
    id: hypothesis.id,
    label: hypothesis.label,
    selectedBy: [...TIME_SELECTION_CATEGORIES],
    checks,
    allPass,
    completeEventDays: completeDays.length,
    eligibleWeekdays: eligibleDays.length,
    sessionCompleteRate: round(completeRate),
    fixTop3Rate: round(fixTop3Rate),
    aggregatePeakMinute,
    aggregatePeakClock: aggregatePeakMinute == null
      ? null
      : `${String(Math.floor(aggregatePeakMinute / 60)).padStart(2, '0')}:${String(aggregatePeakMinute % 60).padStart(2, '0')}`,
    fixVolumeRatio: round(fixVolumeRatio),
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
  const passing = diagnostics.filter((diagnostic) => diagnostic.allPass === true);
  if (passing.length !== 1) {
    return {
      status: 'STOP_DATA_CONTRACT',
      selectedHypothesisId: null,
      passingHypothesisIds: passing.map((diagnostic) => diagnostic.id),
      reason: passing.length
        ? 'multiple_time_hypotheses_passed'
        : 'no_time_hypothesis_passed',
    };
  }
  return {
    status: 'PASS_UNIQUE_EMPIRICAL_TIME_CONTRACT',
    selectedHypothesisId: passing[0].id,
    passingHypothesisIds: [passing[0].id],
    reason: 'unique_non_revenue_time_evidence_winner',
  };
}

function sessionFromMinuteMap(date, byMinute, anchorMinute) {
  const offsets = minuteRange(-30, 10);
  const required = offsets.map((offset) => anchorMinute + offset);
  if (!required.every((minute) => byMinute.has(minute))) return null;
  const bars = new Map(offsets.map((offset) => [offset, byMinute.get(anchorMinute + offset)]));
  const preBars = [-30, -25, -20, -15, -10, -5].map((offset) => bars.get(offset));
  const start = bars.get(-30);
  const fixCloseBar = bars.get(-5);
  const displacement = fixCloseBar.close - start.open;
  const pathDistance = preBars.reduce(
    (sum, bar) => sum + Math.abs(Number(bar.close) - Number(bar.open)),
    0,
  );
  const preHigh = Math.max(...preBars.map((bar) => bar.high));
  const preLow = Math.min(...preBars.map((bar) => bar.low));
  const range = preHigh - preLow;
  const direction = displacement > 0 ? 'SHORT' : displacement < 0 ? 'LONG' : 'FLAT';
  const typicalNumerator = preBars.reduce((sum, bar) => {
    const typical = (bar.high + bar.low + bar.close) / 3;
    return sum + (typical * Math.max(0, bar.tickVolume));
  }, 0);
  const volumeDenominator = preBars.reduce(
    (sum, bar) => sum + Math.max(0, bar.tickVolume),
    0,
  );
  const vwap = volumeDenominator > 0 ? typicalNumerator / volumeDenominator : null;
  const midpoint = start.open + (displacement * 0.5);
  const closeLocation = range > 0 ? (fixCloseBar.close - preLow) / range : null;
  return {
    date,
    anchorMinute,
    mappedAnchorEpoch: bars.get(0).mappedEpoch,
    mappedDecisionEpoch: bars.get(10).mappedEpoch,
    dstRegime: bars.get(0).dstRegime,
    displacement,
    direction,
    directionalEfficiency: pathDistance > 0 ? Math.abs(displacement) / pathDistance : null,
    preHigh,
    preLow,
    fixClose: fixCloseBar.close,
    closeLocation,
    midpoint,
    vwap,
    fixWindowVolume: bars.get(-10).tickVolume + bars.get(-5).tickVolume,
    firstPost: bars.get(0),
    secondPost: bars.get(5),
    nextTimestampExists: Boolean(bars.get(10)),
  };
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

function assertDailyEventLimit(events = []) {
  const counts = new Map();
  for (const event of events) {
    const date = String(event?.date || '');
    counts.set(date, (counts.get(date) || 0) + 1);
    if (counts.get(date) > SIGNAL_CONTRACT.dailyMaximumEvents) {
      const error = new Error(`Daily event limit exceeded for ${date}`);
      error.code = 'DAILY_EVENT_LIMIT_BREACH';
      throw error;
    }
  }
  return true;
}

function buildCompleteSessions(mappedRows, anchorMinute) {
  const grouped = groupMappedByLondonDate(mappedRows);
  const sessions = [];
  for (const [date, byMinute] of grouped.entries()) {
    const first = byMinute.values().next().value;
    if (!first || first.london.weekday < 1 || first.london.weekday > 5) continue;
    const session = sessionFromMinuteMap(date, byMinute, anchorMinute);
    if (session) sessions.push(session);
  }
  return sessions.sort((left, right) => left.mappedAnchorEpoch - right.mappedAnchorEpoch);
}

function qualifiesConfirmations(session, minimumUnwindFraction = SIGNAL_CONTRACT.minimumUnwindFraction) {
  if (!session || !['LONG', 'SHORT'].includes(session.direction)) {
    return {
      confirmation1: false,
      confirmation2: false,
      reentered: false,
      unwindFraction: null,
    };
  }
  const { firstPost, secondPost } = session;
  const positiveDisplacement = session.direction === 'SHORT';
  const confirmation1 = positiveDisplacement
    ? firstPost.close < firstPost.open && firstPost.high <= session.preHigh
    : firstPost.close > firstPost.open && firstPost.low >= session.preLow;
  const confirmation2 = positiveDisplacement
    ? secondPost.close < secondPost.open && secondPost.high <= session.preHigh
    : secondPost.close > secondPost.open && secondPost.low >= session.preLow;
  const unwindDistance = positiveDisplacement
    ? Math.max(0, session.fixClose - secondPost.close)
    : Math.max(0, secondPost.close - session.fixClose);
  const unwindFraction = Math.abs(session.displacement) > 0
    ? unwindDistance / Math.abs(session.displacement)
    : 0;
  const structuralReentry = positiveDisplacement
    ? secondPost.close <= Math.max(session.midpoint, session.vwap)
    : secondPost.close >= Math.min(session.midpoint, session.vwap);
  return {
    confirmation1,
    confirmation2,
    reentered: confirmation1
      && confirmation2
      && structuralReentry
      && unwindFraction >= minimumUnwindFraction,
    unwindFraction: round(unwindFraction),
  };
}

function buildSignalFunnel({
  candles,
  hypothesis,
  anchorMinute = SIGNAL_CONTRACT.fixMinuteLondon,
  zEntry = SIGNAL_CONTRACT.zEntry,
  perturbationMinutes = 0,
}) {
  const mappedRows = mapCandles(candles, hypothesis, perturbationMinutes);
  const sessions = buildCompleteSessions(mappedRows, anchorMinute);
  const counts = {
    completeEventDays: sessions.length,
    rollingReady: 0,
    robustZReady: 0,
    rawImbalances: 0,
    directionalEfficiency: 0,
    fixVolume: 0,
    closeLocation: 0,
    confirmation1: 0,
    confirmation2: 0,
    structuralReentry: 0,
    confirmedIndependentEvents: 0,
  };
  const events = [];
  for (let index = 0; index < sessions.length; index += 1) {
    const session = sessions[index];
    const history = previousCompleteSessions(
      sessions,
      index,
      SIGNAL_CONTRACT.rollingSessions,
    );
    if (history.length < SIGNAL_CONTRACT.rollingSessions) continue;
    counts.rollingReady += 1;
    const displacementMedian = median(history.map((row) => row.displacement));
    const displacementMad = mad(history.map((row) => row.displacement), displacementMedian);
    const robustScale = Number.isFinite(displacementMad) ? displacementMad * 1.4826 : null;
    const volumeMedian = median(history.map((row) => row.fixWindowVolume));
    if (!(robustScale > 0) || !(volumeMedian > 0)) continue;
    counts.robustZReady += 1;
    const z = (session.displacement - displacementMedian) / robustScale;
    if (Math.abs(z) < zEntry || session.direction === 'FLAT') continue;
    counts.rawImbalances += 1;
    if (!(session.directionalEfficiency >= SIGNAL_CONTRACT.minimumDirectionalEfficiency)) continue;
    counts.directionalEfficiency += 1;
    const volumeRatio = session.fixWindowVolume / volumeMedian;
    if (volumeRatio < SIGNAL_CONTRACT.minimumFixVolumeRatio) continue;
    counts.fixVolume += 1;
    const closeLocationPass = session.direction === 'SHORT'
      ? session.closeLocation >= SIGNAL_CONTRACT.minimumCloseLocationFraction
      : session.closeLocation <= (1 - SIGNAL_CONTRACT.minimumCloseLocationFraction);
    if (!closeLocationPass) continue;
    counts.closeLocation += 1;
    const confirmations = qualifiesConfirmations(session);
    if (!confirmations.confirmation1) continue;
    counts.confirmation1 += 1;
    if (!confirmations.confirmation2) continue;
    counts.confirmation2 += 1;
    if (!confirmations.reentered) continue;
    counts.structuralReentry += 1;
    if (!session.nextTimestampExists) continue;
    const event = {
      date: session.date,
      month: session.date.slice(0, 7),
      direction: session.direction,
      dstRegime: session.dstRegime,
      anchorMinute,
      perturbationMinutes,
      decisionTime: toIso(session.mappedDecisionEpoch),
      z: round(z),
      directionalEfficiency: round(session.directionalEfficiency),
      volumeRatio: round(volumeRatio),
      closeLocation: round(session.closeLocation),
      unwindFraction: confirmations.unwindFraction,
      rollingHistoryFirstDate: history[0].date,
      rollingHistoryLastDate: history[history.length - 1].date,
      rollingHistoryCount: history.length,
      currentDateExcludedFromRolling: history.every((row) => row.date < session.date),
      nextTimestampExists: true,
      nextPriceRead: false,
    };
    events.push(event);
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
  const report = {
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
    countRatio: base.size ? round(alternate.size / base.size) : null,
    intersection,
    union,
    jaccard: union ? round(intersection / union) : 0,
    directionAgreement: intersection
      ? round(intersection / Math.min(base.size, alternate.size))
      : 0,
  };
}

function maximumShares(countObject = {}) {
  const values = Object.values(countObject).filter(Number.isFinite).sort((a, b) => b - a);
  const total = values.reduce((sum, value) => sum + value, 0);
  return {
    maximumSingleShare: total ? (values[0] || 0) / total : 0,
    topThreeShare: total ? values.slice(0, 3).reduce((sum, value) => sum + value, 0) / total : 0,
  };
}

function evaluateSignalGate({
  base,
  timePerturbations,
  zNeighborhood,
  placebos,
  gates = PHASE_B_GATES,
}) {
  const blockers = [];
  const totalEvents = base.counts.confirmedIndependentEvents;
  const directions = base.directionCounts;
  const minorityShare = totalEvents
    ? Math.min(directions.LONG, directions.SHORT) / totalEvents
    : 0;
  const eventMonths = Object.keys(base.monthCounts).length;
  const monthShares = maximumShares(base.monthCounts);
  const regimeShares = maximumShares(base.dstCounts);
  const baseRate = base.counts.rawImbalances
    ? totalEvents / base.counts.rawImbalances
    : 0;
  const placeboRates = placebos.map((placebo) => ({
    anchorMinute: placebo.anchorMinute,
    rawImbalances: placebo.counts.rawImbalances,
    confirmedIndependentEvents: placebo.counts.confirmedIndependentEvents,
    confirmedRate: placebo.counts.rawImbalances
      ? placebo.counts.confirmedIndependentEvents / placebo.counts.rawImbalances
      : 0,
  }));
  const maximumPlaceboRate = Math.max(0, ...placeboRates.map((row) => row.confirmedRate));
  const realVsPseudoMultiple = maximumPlaceboRate > 0
    ? baseRate / maximumPlaceboRate
    : baseRate > 0 ? Number.POSITIVE_INFINITY : 0;

  if (base.counts.completeEventDays < gates.minimumCompleteEventDays) {
    blockers.push('complete_event_days_below_gate');
  }
  if (base.counts.rawImbalances < gates.minimumRawImbalances) {
    blockers.push('raw_imbalances_below_gate');
  }
  if (totalEvents < gates.minimumConfirmedEvents) {
    blockers.push('confirmed_events_below_gate');
  }
  if (directions.LONG < gates.minimumEventsPerDirection) {
    blockers.push('long_events_below_gate');
  }
  if (directions.SHORT < gates.minimumEventsPerDirection) {
    blockers.push('short_events_below_gate');
  }
  if (minorityShare < gates.minimumMinorityDirectionShare) {
    blockers.push('minority_direction_share_below_gate');
  }
  if (eventMonths < gates.minimumEventMonths) {
    blockers.push('event_months_below_gate');
  }
  if (monthShares.maximumSingleShare > gates.maximumSingleMonthShare) {
    blockers.push('single_month_share_above_gate');
  }
  if (monthShares.topThreeShare > gates.maximumTopThreeMonthShare) {
    blockers.push('top_three_month_share_above_gate');
  }
  if (!base.dstCounts.LONDON_STANDARD || !base.dstCounts.LONDON_DST) {
    blockers.push('dst_regime_missing');
  }
  if (regimeShares.maximumSingleShare > gates.maximumDstRegimeShare) {
    blockers.push('dst_regime_share_above_gate');
  }
  for (const row of timePerturbations) {
    if (row.comparison.jaccard < gates.minimumTimePerturbationJaccard) {
      blockers.push(`time_${row.perturbationMinutes}_jaccard_below_gate`);
    }
  }
  for (const row of zNeighborhood) {
    const [minimumRatio, maximumRatio] = gates.zNeighborhoodCountRatio;
    if (!(row.comparison.countRatio >= minimumRatio && row.comparison.countRatio <= maximumRatio)) {
      blockers.push(`z_${row.zEntry}_count_ratio_outside_gate`);
    }
    if (row.comparison.directionAgreement < gates.minimumZNeighborhoodDirectionAgreement) {
      blockers.push(`z_${row.zEntry}_direction_agreement_below_gate`);
    }
    if (Object.keys(row.funnel.monthCounts).length < gates.minimumZNeighborhoodEventMonths) {
      blockers.push(`z_${row.zEntry}_event_months_below_gate`);
    }
  }
  if (!(realVsPseudoMultiple >= gates.minimumRealVsPseudoConfirmedRateMultiple)) {
    blockers.push('real_fix_not_distinct_from_pseudo_fix');
  }
  return {
    status: blockers.length ? 'STOP_SIGNAL_INSTABILITY' : 'PASS_SIGNAL_FUNNEL',
    blockers,
    metrics: {
      totalEvents,
      minorityShare: round(minorityShare),
      eventMonths,
      maximumSingleMonthShare: round(monthShares.maximumSingleShare),
      topThreeMonthShare: round(monthShares.topThreeShare),
      maximumDstRegimeShare: round(regimeShares.maximumSingleShare),
      realFixConfirmedRate: round(baseRate),
      pseudoFixRates: placeboRates.map((row) => ({
        ...row,
        confirmedRate: round(row.confirmedRate),
      })),
      realVsPseudoConfirmedRateMultiple: Number.isFinite(realVsPseudoMultiple)
        ? round(realVsPseudoMultiple)
        : 'INFINITY',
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
  const candles = Array.isArray(window?.candles) ? window.candles : [];
  assertRowsInsideHalfOpenRange(candles, from, preHoldoutTo, SYMBOL);
  const inputAudit = inspectInputSeries(candles);
  if (!candles.length
    || inputAudit.invalidTimeCount
    || inputAudit.duplicateCount
    || inputAudit.outOfOrderCount
    || !inputAudit.hasRequiredFields) {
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
    const timePerturbations = [-5, 5].map((perturbationMinutes) => {
      const funnel = buildSignalFunnel({ candles, hypothesis, perturbationMinutes });
      return {
        perturbationMinutes,
        comparison: compareEventSets(base.events, funnel.events),
        funnel,
      };
    });
    const zNeighborhood = SIGNAL_CONTRACT.zNeighborhood.map((zEntry) => {
      const funnel = buildSignalFunnel({ candles, hypothesis, zEntry });
      return {
        zEntry,
        comparison: compareEventSets(base.events, funnel.events),
        funnel,
      };
    });
    const placebos = SIGNAL_CONTRACT.pseudoFixMinutesLondon.map((anchorMinute) => (
      buildSignalFunnel({ candles, hypothesis, anchorMinute })
    ));
    const gate = evaluateSignalGate({
      base,
      timePerturbations,
      zNeighborhood,
      placebos,
    });
    phaseB = {
      status: gate.status,
      mechanism: 'pre-16:00-London WMR fix imbalance followed by two closed-bar inventory unwind confirmation',
      nullHypothesis: '16:00 London fix has no distinct forced-flow unwind beyond matched pseudo-fix clocks',
      outcomePath: 'NOT_READ',
      noOutcomeFieldsRead: true,
      futurePriceFieldsRead: false,
      base,
      timePerturbations,
      zNeighborhood,
      placebos,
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
    purpose: 'Evaluate time/data semantics and no-revenue signal stability before any strategy or replay exists',
    finalStatus,
    stageCAllowed: phaseB.status === 'PASS_SIGNAL_FUNNEL',
    stageCCreated: false,
    governance: {
      exploratoryOnly: true,
      notRevenueEvidence: true,
      notTradingAdvice: true,
      paperLiveBlocked: true,
      originalUsdchfBreakoutIdentityUnchanged: true,
      outcomePath: 'NOT_READ',
      outcomeFieldsPresent: false,
      noOutcomeFieldsRead: true,
      holdoutOpened: false,
      sealedHoldoutFrom: SEALED_HOLDOUT_FROM,
      sealedHoldoutStatement: 'Rows at or after the half-open boundary were not loaded for signal or revenue analysis',
      candidateBudgetIfPhaseBPasses: {
        targetR: [1.0, 1.25],
        timeExitMinutes: [30, 45],
        candidates: 4,
        stop: 'fix extreme plus 0.1 ATR14, capped at 1.2 ATR14',
      },
      supersededIterations: [
        {
          path: SUPERSEDED_OUTPUT_PATH,
          sha256: hashFileIfExists(SUPERSEDED_OUTPUT_PATH),
          reason: 'iteration 2 had an incomplete outcome-field alias ban: PF, P/L, p_l, ROI, and bare return aliases were not rejected; the report contained none of those fields and its STOP result was not contaminated',
        },
        {
          path: EARLIER_SUPERSEDED_OUTPUT_PATH,
          sha256: hashFileIfExists(EARLIER_SUPERSEDED_OUTPUT_PATH),
          reason: 'iteration 1 measured unwind distance from the pre-fix extreme instead of the frozen fix close; that bias could only over-count, not rescue, confirmations',
        },
      ],
    },
    officialSourceBoundary: {
      urls: [...OFFICIAL_SOURCE_URLS],
      supported: 'A daily London 16:00 WMR benchmark clock, five-minute calculation window, CHF trade-currency status, and concentrated fix-period market activity',
      notSupported: 'Post-fix reversal, USDCHF CFD profitability, or broker-cache time lineage',
    },
    frozenContract: {
      symbol: SYMBOL,
      timeframe: TIMEFRAME,
      halfOpenRange: { from, to: preHoldoutTo },
      timeHypotheses: TIME_HYPOTHESES,
      phaseAGates: PHASE_A_GATES,
      signalContract: SIGNAL_CONTRACT,
      phaseBGates: PHASE_B_GATES,
      dailyMaximumEvents: 1,
      exactM5Only: true,
      forwardFill: false,
      nearestNeighbor: false,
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
  BANNED_OUTCOME_KEYS,
  BANNED_OUTCOME_EXACT_KEYS,
  CACHE_STORE_DIR,
  DATA_FROM,
  DEFAULT_OUTPUT_PATH,
  EARLIER_SUPERSEDED_OUTPUT_PATH,
  PHASE_A_GATES,
  PHASE_B_GATES,
  PRE_HOLDOUT_TO,
  RESEARCH_ID,
  SEALED_HOLDOUT_FROM,
  SIGNAL_CONTRACT,
  SUPERSEDED_OUTPUT_PATH,
  TIME_HYPOTHESES,
  TIME_SELECTION_CATEGORIES,
  assertNoOutcomeFields,
  assertRowsInsideHalfOpenRange,
  assertDailyEventLimit,
  buildCompleteSessions,
  buildSignalFunnel,
  compareEventSets,
  evaluateSignalGate,
  evaluateTimeHypothesis,
  londonParts,
  mapCacheTimestamp,
  mapCandles,
  previousCompleteSessions,
  qualifiesConfirmations,
  resolveUniqueWallClockEpoch,
  runExploration,
  selectTimeContract,
  sessionFromMinuteMap,
  stableSeriesHash,
  writeOnce,
};
