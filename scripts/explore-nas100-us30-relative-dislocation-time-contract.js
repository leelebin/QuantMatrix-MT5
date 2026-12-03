const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const historicalCandleStore = require('../src/services/historicalCandleStore');
const backtestDataQualityService = require('../src/services/backtestDataQualityService');

const RESEARCH_ID = 'NAS100_US30_RELATIVE_DISLOCATION_EXPLORATORY_20260726';
const ORIGINAL_RESEARCH_ID = 'NAS100_US30_RELATIVE_DISLOCATION_V1';
const TRADE_SYMBOL = 'NAS100';
const REFERENCE_SYMBOL = 'US30';
const TIMEFRAME = '5m';
const TIMEFRAME_MS = 5 * 60 * 1000;
const DATA_FROM = '2024-07-09T00:00:00.000Z';
const PRE_HOLDOUT_TO = '2026-02-27T00:00:00.000Z';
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
  'nas100-us30-relative-dislocation-exploratory-20260726-phase-a-b-iteration2.json',
);
const SUPERSEDED_OUTPUT_PATH = path.resolve(
  __dirname,
  '..',
  'reports',
  'nas100-us30-relative-dislocation-exploratory-20260726-phase-a-b.json',
);
const MT5_BRIDGE_PATH = path.resolve(__dirname, '..', 'mt5_bridge.py');
const TEST_PATH = path.resolve(
  __dirname,
  '..',
  'tests',
  'explore-nas100-us30-relative-dislocation-time-contract.test.js',
);

const TIME_HYPOTHESES = Object.freeze([
  Object.freeze({
    id: 'CACHE_LABEL_IS_UTC',
    label: 'Cache ISO label is already UTC',
    kind: 'fixed',
    brokerOffsetMinutes: 0,
  }),
  Object.freeze({
    id: 'FIXED_BROKER_UTC_PLUS_2',
    label: 'Cache ISO fields are fixed broker UTC+2 wall clock',
    kind: 'fixed',
    brokerOffsetMinutes: 120,
  }),
  Object.freeze({
    id: 'FIXED_BROKER_UTC_PLUS_3',
    label: 'Cache ISO fields are fixed broker UTC+3 wall clock',
    kind: 'fixed',
    brokerOffsetMinutes: 180,
  }),
  Object.freeze({
    id: 'BROKER_EET_EEST_EUROPE_HELSINKI',
    label: 'Cache ISO fields are Europe/Helsinki EET/EEST broker wall clock',
    kind: 'iana_wall_clock',
    timeZone: 'Europe/Helsinki',
  }),
]);

const REQUIRED_DST_REGIMES = Object.freeze({
  BOTH_STANDARD: 100,
  BOTH_DST: 100,
  US_DST_EU_STANDARD: 10,
});

const PHASE_A_GATES = Object.freeze({
  exactJoinPct: 99.5,
  volumeTop3Rate: 0.60,
  volumePeakStartMinute: 9 * 60 + 25,
  volumePeakEndMinute: 9 * 60 + 35,
  volumeRatioAt0930: 1.20,
  maintenanceSamples: 100,
  maintenanceAlignmentRate: 0.90,
  maintenanceRegimeAlignmentRate: 0.80,
  weekendSamples: 40,
  weekendAlignmentRate: 0.80,
  sessionOverallRate: 0.96,
  sessionRegimeRate: 0.95,
  sessionLegMismatchRate: 0.01,
  mismatchTop3DeteriorationPoints: 0.20,
});

const PHASE_B_GATES = Object.freeze({
  minimumIndependentEvents: 60,
  minimumEventsPerDirection: 20,
  minimumMinorityShare: 0.25,
  minimumEligibleMonths: 12,
  minimumEligibleDaysPerMonth: 10,
  minimumEventMonths: 10,
  maximumSingleMonthShare: 0.20,
  maximumTopThreeMonthShare: 0.45,
  minimumOccupiedAnchorBuckets: 3,
  maximumAnchorBucketShare: 0.55,
  perturbationCountRatio: Object.freeze([0.70, 1.30]),
  perturbationJaccard: 0.60,
  perturbationDirectionAgreement: 0.85,
  perturbationMinimumEventMonths: 8,
  perturbationMaximumMonthShare: 0.25,
});

const TIME_SELECTION_CATEGORIES = Object.freeze([
  'ny0930VolumePeakStability',
  'weekendMaintenanceClosureAlignment',
  'dstBoundaryConsistency',
  'jointSessionCompleteness',
]);

const BANNED_OUTCOME_KEYS = Object.freeze([
  'pnl',
  'profit',
  'profitFactor',
  'grossProfit',
  'winRate',
  'hitRate',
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
  'result',
  'outcome',
]);

const OUTCOME_GOVERNANCE_KEYS = new Set([
  'outcomePath',
  'outcomeFieldsPresent',
  'noOutcomeFieldsRead',
]);

const NY_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/New_York',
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

function toEpoch(value) {
  const epoch = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(epoch) ? epoch : null;
}

function toIso(value) {
  const epoch = toEpoch(value);
  return epoch == null ? null : new Date(epoch).toISOString();
}

function normalizeFieldName(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function isForbiddenOutcomeField(field) {
  if (OUTCOME_GOVERNANCE_KEYS.has(String(field))) return false;
  const normalized = normalizeFieldName(field);
  if (!normalized) return false;
  const exact = new Set(BANNED_OUTCOME_KEYS.map(normalizeFieldName));
  if (exact.has(normalized)) return true;
  return normalized.includes('pnl')
    || normalized.includes('profitfactor')
    || normalized.includes('grossprofit')
    || normalized.includes('winrate')
    || normalized.includes('hitrate')
    || normalized.includes('expectancy')
    || normalized.includes('sharpe')
    || normalized.includes('sortino')
    || normalized.includes('calmar')
    || normalized.includes('payoff')
    || normalized.includes('exitprice')
    || normalized.includes('futurereturn')
    || normalized.includes('futuremove')
    || normalized.includes('forwardreturn')
    || normalized.includes('returnbps')
    || normalized.includes('totalreturn')
    || normalized.includes('netreturn')
    || normalized.includes('drawdown')
    || normalized.includes('equitycurve')
    || normalized.includes('futurehigh')
    || normalized.includes('futurelow');
}

function assertNoOutcomeFields(value, trail = '$') {
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertNoOutcomeFields(item, `${trail}[${index}]`));
    return true;
  }
  if (!value || typeof value !== 'object') return true;
  for (const key of Object.keys(value)) {
    if (isForbiddenOutcomeField(key)) {
      throw new Error(`forbidden outcome field at ${trail}.${key}`);
    }
    assertNoOutcomeFields(value[key], `${trail}.${key}`);
  }
  return true;
}

function projectInputCandle(candle = {}) {
  return {
    time: candle.time,
    open: Number(candle.open),
    high: Number(candle.high),
    low: Number(candle.low),
    close: Number(candle.close),
    tickVolume: Number(candle.tickVolume ?? candle.volume ?? 0),
  };
}

function stableSeriesHash(candles = []) {
  const body = (Array.isArray(candles) ? candles : [])
    .map((candle) => {
      const projected = projectInputCandle(candle);
      return [
        projected.time,
        projected.open,
        projected.high,
        projected.low,
        projected.close,
        projected.tickVolume,
      ].join('|');
    })
    .join('\n');
  return sha256(body);
}

function inspectInputSeries(candles = []) {
  const rows = Array.isArray(candles) ? candles : [];
  let invalidTimeCount = 0;
  let duplicateCount = 0;
  let outOfOrderCount = 0;
  let offGridCount = 0;
  let invalidPriceCount = 0;
  let invalidVolumeCount = 0;
  let previousEpoch = null;
  const seen = new Set();

  for (const candle of rows) {
    const projected = projectInputCandle(candle);
    const epoch = toEpoch(projected.time);
    if (epoch == null) {
      invalidTimeCount += 1;
      continue;
    }
    if (seen.has(epoch)) duplicateCount += 1;
    seen.add(epoch);
    if (previousEpoch != null && epoch <= previousEpoch) outOfOrderCount += 1;
    if (epoch % TIMEFRAME_MS !== 0) offGridCount += 1;
    previousEpoch = epoch;

    const prices = [
      projected.open,
      projected.high,
      projected.low,
      projected.close,
    ];
    if (prices.some((number) => !Number.isFinite(number))
      || projected.high < projected.low
      || projected.high < Math.max(projected.open, projected.close)
      || projected.low > Math.min(projected.open, projected.close)) {
      invalidPriceCount += 1;
    }
    if (!Number.isFinite(projected.tickVolume) || projected.tickVolume < 0) {
      invalidVolumeCount += 1;
    }
  }

  return {
    count: rows.length,
    invalidTimeCount,
    duplicateCount,
    outOfOrderCount,
    offGridCount,
    invalidPriceCount,
    invalidVolumeCount,
    strictInputContractPassed: rows.length > 0
      && invalidTimeCount === 0
      && duplicateCount === 0
      && outOfOrderCount === 0
      && offGridCount === 0
      && invalidPriceCount === 0
      && invalidVolumeCount === 0,
  };
}

function assertRowsInsideHalfOpenRange(candles, from, to, label = 'series') {
  const fromEpoch = toEpoch(from);
  const toEpochExclusive = toEpoch(to);
  for (const candle of Array.isArray(candles) ? candles : []) {
    const epoch = toEpoch(candle?.time);
    if (epoch == null || epoch < fromEpoch || epoch >= toEpochExclusive) {
      const error = new Error(
        `${label} loader returned a candle outside the requested half-open range`,
      );
      error.code = 'OUT_OF_RANGE_CANDLE';
      error.details = {
        label,
        time: candle?.time,
        from,
        toExclusive: to,
      };
      throw error;
    }
  }
  return true;
}

function joinExactTimestamps(tradeCandles = [], referenceCandles = []) {
  const tradeRows = Array.isArray(tradeCandles) ? tradeCandles : [];
  const referenceRows = Array.isArray(referenceCandles) ? referenceCandles : [];
  const pairs = [];
  const onlyTradeExamples = [];
  const onlyReferenceExamples = [];
  let leftIndex = 0;
  let rightIndex = 0;
  let onlyTradeSymbol = 0;
  let onlyReferenceSymbol = 0;

  while (leftIndex < tradeRows.length && rightIndex < referenceRows.length) {
    const tradeEpoch = toEpoch(tradeRows[leftIndex]?.time);
    const referenceEpoch = toEpoch(referenceRows[rightIndex]?.time);
    if (tradeEpoch == null || referenceEpoch == null) {
      throw new Error('Exact join received an invalid timestamp');
    }
    if (tradeEpoch === referenceEpoch) {
      pairs.push({
        epoch: tradeEpoch,
        time: new Date(tradeEpoch).toISOString(),
        trade: projectInputCandle(tradeRows[leftIndex]),
        reference: projectInputCandle(referenceRows[rightIndex]),
      });
      leftIndex += 1;
      rightIndex += 1;
    } else if (tradeEpoch < referenceEpoch) {
      onlyTradeSymbol += 1;
      if (onlyTradeExamples.length < 5) {
        onlyTradeExamples.push(new Date(tradeEpoch).toISOString());
      }
      leftIndex += 1;
    } else {
      onlyReferenceSymbol += 1;
      if (onlyReferenceExamples.length < 5) {
        onlyReferenceExamples.push(new Date(referenceEpoch).toISOString());
      }
      rightIndex += 1;
    }
  }

  while (leftIndex < tradeRows.length) {
    const epoch = toEpoch(tradeRows[leftIndex]?.time);
    onlyTradeSymbol += 1;
    if (epoch != null && onlyTradeExamples.length < 5) {
      onlyTradeExamples.push(new Date(epoch).toISOString());
    }
    leftIndex += 1;
  }
  while (rightIndex < referenceRows.length) {
    const epoch = toEpoch(referenceRows[rightIndex]?.time);
    onlyReferenceSymbol += 1;
    if (epoch != null && onlyReferenceExamples.length < 5) {
      onlyReferenceExamples.push(new Date(epoch).toISOString());
    }
    rightIndex += 1;
  }

  const smallerSeries = Math.min(tradeRows.length, referenceRows.length);
  const exactPctOfSmallerSeries = smallerSeries > 0
    ? (pairs.length / smallerSeries) * 100
    : 0;
  return {
    pairs,
    summary: {
      tradeCount: tradeRows.length,
      referenceCount: referenceRows.length,
      exactCount: pairs.length,
      onlyTradeSymbol,
      onlyReferenceSymbol,
      exactPctOfSmallerSeries,
      onlyTradeExamples,
      onlyReferenceExamples,
      alignment: 'exact_timestamp_only_no_forward_fill_no_nearest_neighbor',
    },
  };
}

function summarizeExactJoin(tradeCandles = [], referenceCandles = []) {
  return joinExactTimestamps(tradeCandles, referenceCandles).summary;
}

function requireExactPairAt({ epoch, tradeByEpoch, referenceByEpoch } = {}) {
  if (!tradeByEpoch?.has(epoch)) {
    return { ok: false, epoch, reasonCode: 'MISSING_TRADE_LEG' };
  }
  if (!referenceByEpoch?.has(epoch)) {
    return { ok: false, epoch, reasonCode: 'MISSING_REFERENCE_LEG' };
  }
  return {
    ok: true,
    epoch,
    trade: tradeByEpoch.get(epoch),
    reference: referenceByEpoch.get(epoch),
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

function partsFromFormatter(formatter, epoch) {
  const values = {};
  for (const part of formatter.formatToParts(new Date(epoch))) {
    if (part.type !== 'literal') values[part.type] = Number(part.value);
  }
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
  return left.year === right.year
    && left.month === right.month
    && left.day === right.day
    && left.hour === right.hour
    && left.minute === right.minute
    && Number(left.second || 0) === Number(right.second || 0);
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
    : Array.from({ length: 113 }, (_, index) => -840 + index * 15);
  const candidates = likelyOffsets
    .map((offsetMinutes) => naiveEpoch - offsetMinutes * 60 * 1000)
    .filter((epoch, index, values) => values.indexOf(epoch) === index)
    .filter((epoch) => sameWallClock(partsFromFormatter(formatter, epoch), normalized))
    .sort((left, right) => left - right);

  if (candidates.length === 0) {
    return { status: 'NONEXISTENT_LOCAL_TIME', candidates };
  }
  if (candidates.length > 1) {
    return { status: 'AMBIGUOUS_LOCAL_TIME', candidates };
  }
  return {
    status: 'UNIQUE_LOCAL_TIME',
    candidates,
    epochMs: candidates[0],
  };
}

function cacheLabelWallParts(value) {
  const epoch = toEpoch(value);
  if (epoch == null) throw new Error(`Invalid cache timestamp: ${value}`);
  const date = new Date(epoch);
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
    hour: date.getUTCHours(),
    minute: date.getUTCMinutes(),
    second: date.getUTCSeconds(),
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
    return naiveEpoch - Number(hypothesis.brokerOffsetMinutes || 0) * 60 * 1000;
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

function nyParts(epoch) {
  const parts = partsFromFormatter(NY_FORMATTER, epoch);
  const date = `${String(parts.year).padStart(4, '0')}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
  return {
    ...parts,
    date,
    minuteOfDay: parts.hour * 60 + parts.minute,
  };
}

function zoneOffsetMinutes(epoch, timeZone) {
  const parts = partsFromFormatter(getZoneFormatter(timeZone), epoch);
  const represented = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
  return Math.round((represented - epoch) / (60 * 1000));
}

function dstRegimeForNyDate(nyDate) {
  const probeEpoch = Date.parse(`${nyDate}T16:00:00.000Z`);
  const nyOffset = zoneOffsetMinutes(probeEpoch, 'America/New_York');
  const euOffset = zoneOffsetMinutes(probeEpoch, 'Europe/Helsinki');
  if (nyOffset === -300 && euOffset === 120) return 'BOTH_STANDARD';
  if (nyOffset === -240 && euOffset === 180) return 'BOTH_DST';
  if (nyOffset === -240 && euOffset === 120) return 'US_DST_EU_STANDARD';
  return `OTHER_NY_${nyOffset}_EU_${euOffset}`;
}

function median(values = []) {
  const sorted = values
    .filter((value) => Number.isFinite(value))
    .slice()
    .sort((left, right) => left - right);
  if (sorted.length === 0) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}

function minuteLabel(minuteOfDay) {
  const hour = Math.floor(minuteOfDay / 60);
  const minute = minuteOfDay % 60;
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function makeMinuteRange(startMinute, endMinute) {
  const values = [];
  for (let minute = startMinute; minute <= endMinute; minute += 5) {
    values.push(minute);
  }
  return values;
}

function projectSeriesToNewYork(candles, hypothesis, perturbationMinutes = 0) {
  const projected = [];
  let previousEpoch = null;
  for (const candle of candles) {
    const mappedEpoch = mapCacheTimestamp(candle.time, hypothesis)
      + perturbationMinutes * 60 * 1000;
    if (previousEpoch != null && mappedEpoch <= previousEpoch) {
      throw new Error(`${hypothesis.id} produced a duplicate or nonascending epoch`);
    }
    previousEpoch = mappedEpoch;
    const local = nyParts(mappedEpoch);
    projected.push({
      epoch: mappedEpoch,
      nyDate: local.date,
      minuteOfDay: local.minuteOfDay,
      candle,
    });
  }
  return projected;
}

function groupProjectedByDate(projected = []) {
  const days = new Map();
  for (const row of projected) {
    if (!days.has(row.nyDate)) days.set(row.nyDate, new Map());
    const minutes = days.get(row.nyDate);
    if (minutes.has(row.minuteOfDay)) {
      throw new Error(`Duplicate New York minute ${row.nyDate} ${row.minuteOfDay}`);
    }
    minutes.set(row.minuteOfDay, row);
  }
  return days;
}

function summarizeVolumeEvidence(projected = []) {
  const days = groupProjectedByDate(projected);
  const expectedMinutes = makeMinuteRange(9 * 60, 10 * 60 + 30);
  const byRegime = {};

  for (const [date, minutes] of days.entries()) {
    if (!expectedMinutes.every((minute) => minutes.has(minute))) continue;
    const regime = dstRegimeForNyDate(date);
    if (!byRegime[regime]) byRegime[regime] = [];
    byRegime[regime].push({ date, minutes });
  }

  const regimes = {};
  for (const [regime, regimeDays] of Object.entries(byRegime)) {
    const aggregateByMinute = {};
    for (const minute of expectedMinutes) {
      aggregateByMinute[minute] = median(
        regimeDays.map(({ minutes }) => Number(minutes.get(minute).candle.tickVolume)),
      );
    }
    const peakMinute = expectedMinutes.reduce((best, minute) => (
      aggregateByMinute[minute] > aggregateByMinute[best] ? minute : best
    ), expectedMinutes[0]);
    let topThree0930Count = 0;
    for (const { minutes } of regimeDays) {
      const volumes = expectedMinutes
        .map((minute) => Number(minutes.get(minute).candle.tickVolume))
        .sort((left, right) => right - left);
      const third = volumes[Math.min(2, volumes.length - 1)];
      if (Number(minutes.get(9 * 60 + 30).candle.tickVolume) >= third) {
        topThree0930Count += 1;
      }
    }
    const volume0930 = median(
      regimeDays.map(({ minutes }) => Number(minutes.get(9 * 60 + 30).candle.tickVolume)),
    );
    const baseline = median(regimeDays.flatMap(({ minutes }) => (
      makeMinuteRange(9 * 60, 9 * 60 + 25)
        .map((minute) => Number(minutes.get(minute).candle.tickVolume))
    )));
    regimes[regime] = {
      completeDays: regimeDays.length,
      aggregatePeakMinute: minuteLabel(peakMinute),
      aggregatePeakMinuteOfDay: peakMinute,
      daily0930TopThreeRate: regimeDays.length > 0
        ? topThree0930Count / regimeDays.length
        : 0,
      median0930ToEarlyBaselineRatio: Number.isFinite(volume0930)
        && Number.isFinite(baseline)
        && baseline > 0
        ? volume0930 / baseline
        : null,
    };
  }

  const reasons = [];
  for (const [regime, minimumDays] of Object.entries(REQUIRED_DST_REGIMES)) {
    const metrics = regimes[regime];
    if (!metrics || metrics.completeDays < minimumDays) {
      reasons.push(`${regime}_complete_days_below_${minimumDays}`);
      continue;
    }
    if (metrics.aggregatePeakMinuteOfDay < PHASE_A_GATES.volumePeakStartMinute
      || metrics.aggregatePeakMinuteOfDay > PHASE_A_GATES.volumePeakEndMinute) {
      reasons.push(`${regime}_aggregate_peak_outside_0925_0935`);
    }
    if (metrics.daily0930TopThreeRate < PHASE_A_GATES.volumeTop3Rate) {
      reasons.push(`${regime}_0930_top_three_rate_below_060`);
    }
    if (!(metrics.median0930ToEarlyBaselineRatio >= PHASE_A_GATES.volumeRatioAt0930)) {
      reasons.push(`${regime}_0930_baseline_ratio_below_120`);
    }
  }
  return {
    passed: reasons.length === 0,
    expectedWindow: '09:00-10:30 America/New_York exact 19 M5 bars',
    regimes,
    reasons,
  };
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
  const startYear = Number(startDate.slice(0, 4));
  const endYear = Number(endDate.slice(0, 4));
  const exceptions = new Set();
  for (let year = startYear; year <= endYear; year += 1) {
    for (const date of getFrozenUsIndexExceptionDates(year)) {
      exceptions.add(date);
    }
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

function summarizeClosureEvidence(projected = []) {
  const maintenance = [];
  const weekends = [];
  for (let index = 1; index < projected.length; index += 1) {
    const previous = projected[index - 1];
    const current = projected[index];
    const gapMinutes = (current.epoch - previous.epoch) / (60 * 1000);
    if (gapMinutes >= 45 && gapMinutes <= 100) {
      maintenance.push({
        regime: dstRegimeForNyDate(previous.nyDate),
        aligned: previous.minuteOfDay >= 16 * 60 + 40
          && previous.minuteOfDay <= 17 * 60 + 5
          && current.minuteOfDay >= 17 * 60 + 50
          && current.minuteOfDay <= 18 * 60 + 20,
      });
    }
    if (gapMinutes >= 2000 && gapMinutes <= 4500) {
      weekends.push({
        regime: dstRegimeForNyDate(previous.nyDate),
        aligned: weekdayForDate(previous.nyDate) === 5
          && previous.minuteOfDay >= 16 * 60 + 30
          && previous.minuteOfDay <= 17 * 60 + 20
          && weekdayForDate(current.nyDate) === 0
          && current.minuteOfDay >= 17 * 60 + 30
          && current.minuteOfDay <= 18 * 60 + 40,
      });
    }
  }

  function summarize(samples) {
    const byRegime = {};
    for (const sample of samples) {
      if (!byRegime[sample.regime]) byRegime[sample.regime] = { count: 0, aligned: 0 };
      byRegime[sample.regime].count += 1;
      if (sample.aligned) byRegime[sample.regime].aligned += 1;
    }
    for (const metrics of Object.values(byRegime)) {
      metrics.alignmentRate = metrics.count > 0 ? metrics.aligned / metrics.count : 0;
    }
    const aligned = samples.filter((sample) => sample.aligned).length;
    return {
      count: samples.length,
      aligned,
      alignmentRate: samples.length > 0 ? aligned / samples.length : 0,
      byRegime,
    };
  }

  const maintenanceSummary = summarize(maintenance);
  const weekendSummary = summarize(weekends);
  const reasons = [];
  if (maintenanceSummary.count < PHASE_A_GATES.maintenanceSamples) {
    reasons.push('maintenance_sample_count_below_100');
  }
  if (maintenanceSummary.alignmentRate < PHASE_A_GATES.maintenanceAlignmentRate) {
    reasons.push('maintenance_alignment_rate_below_090');
  }
  for (const [regime, metrics] of Object.entries(maintenanceSummary.byRegime)) {
    if (metrics.count >= 10
      && metrics.alignmentRate < PHASE_A_GATES.maintenanceRegimeAlignmentRate) {
      reasons.push(`${regime}_maintenance_alignment_rate_below_080`);
    }
  }
  if (weekendSummary.count < PHASE_A_GATES.weekendSamples) {
    reasons.push('weekend_sample_count_below_40');
  }
  if (weekendSummary.alignmentRate < PHASE_A_GATES.weekendAlignmentRate) {
    reasons.push('weekend_alignment_rate_below_080');
  }
  return {
    passed: reasons.length === 0,
    maintenance: maintenanceSummary,
    weekend: weekendSummary,
    reasons,
  };
}

function summarizeJointSessionCompleteness(tradeProjected = [], referenceProjected = []) {
  const tradeDays = groupProjectedByDate(tradeProjected);
  const referenceDays = groupProjectedByDate(referenceProjected);
  const observedDates = [...tradeDays.keys(), ...referenceDays.keys()].sort();
  const dates = frozenExpectedUsIndexSessionDates(
    observedDates[0],
    observedDates[observedDates.length - 1],
  );
  const expected = makeMinuteRange(9 * 60 + 30, 13 * 60);
  const samples = [];

  for (const date of dates) {
    const tradeMinutes = tradeDays.get(date) || new Map();
    const referenceMinutes = referenceDays.get(date) || new Map();
    const tradeComplete = expected.every((minute) => tradeMinutes.has(minute));
    const referenceComplete = expected.every((minute) => referenceMinutes.has(minute));
    samples.push({
      date,
      regime: dstRegimeForNyDate(date),
      tradeComplete,
      referenceComplete,
      jointComplete: tradeComplete && referenceComplete,
      legStatusMismatch: tradeComplete !== referenceComplete,
    });
  }

  const byRegime = {};
  for (const sample of samples) {
    if (!byRegime[sample.regime]) {
      byRegime[sample.regime] = {
        candidateSessions: 0,
        jointCompleteSessions: 0,
        legStatusMismatches: 0,
      };
    }
    const metrics = byRegime[sample.regime];
    metrics.candidateSessions += 1;
    if (sample.jointComplete) metrics.jointCompleteSessions += 1;
    if (sample.legStatusMismatch) metrics.legStatusMismatches += 1;
  }
  for (const metrics of Object.values(byRegime)) {
    metrics.jointCompleteRate = metrics.candidateSessions > 0
      ? metrics.jointCompleteSessions / metrics.candidateSessions
      : 0;
  }
  const jointCompleteSessions = samples.filter((sample) => sample.jointComplete).length;
  const legStatusMismatches = samples.filter((sample) => sample.legStatusMismatch).length;
  const overallRate = samples.length > 0 ? jointCompleteSessions / samples.length : 0;
  const legMismatchRate = samples.length > 0 ? legStatusMismatches / samples.length : 1;
  const reasons = [];
  if (overallRate < PHASE_A_GATES.sessionOverallRate) {
    reasons.push('joint_session_complete_rate_below_096');
  }
  if (legMismatchRate > PHASE_A_GATES.sessionLegMismatchRate) {
    reasons.push('leg_complete_status_mismatch_rate_above_001');
  }
  for (const regime of Object.keys(REQUIRED_DST_REGIMES)) {
    const metrics = byRegime[regime];
    if (!metrics || metrics.candidateSessions < REQUIRED_DST_REGIMES[regime]) {
      reasons.push(`${regime}_session_sample_count_insufficient`);
    } else if (metrics.jointCompleteRate < PHASE_A_GATES.sessionRegimeRate) {
      reasons.push(`${regime}_joint_session_complete_rate_below_095`);
    }
  }
  return {
    passed: reasons.length === 0,
    expectedSession: '09:30-13:00 America/New_York exact 43 M5 bars',
    denominatorContract: 'Every Monday-Friday date inside the mapped range except the frozen US index CFD exception calendar; jointly absent sessions remain in the denominator.',
    calendarVersion: 'us_index_cfd_exceptions_v2_frozen_copy',
    candidateSessions: samples.length,
    jointCompleteSessions,
    jointCompleteRate: overallRate,
    legStatusMismatches,
    legStatusMismatchRate: legMismatchRate,
    byRegime,
    reasons,
  };
}

function summarizeDstConsistency(tradeVolume, referenceVolume, tradeClosure, referenceClosure) {
  const reasons = [];
  for (const [label, evidence] of [
    [TRADE_SYMBOL, tradeVolume],
    [REFERENCE_SYMBOL, referenceVolume],
  ]) {
    const mismatch = evidence.regimes.US_DST_EU_STANDARD;
    const normalRates = [
      evidence.regimes.BOTH_STANDARD?.daily0930TopThreeRate,
      evidence.regimes.BOTH_DST?.daily0930TopThreeRate,
    ].filter(Number.isFinite);
    const weakerNormal = normalRates.length > 0 ? Math.min(...normalRates) : null;
    if (!mismatch || weakerNormal == null) {
      reasons.push(`${label}_dst_regime_evidence_missing`);
      continue;
    }
    const deterioration = weakerNormal - mismatch.daily0930TopThreeRate;
    if (deterioration > PHASE_A_GATES.mismatchTop3DeteriorationPoints) {
      reasons.push(`${label}_dst_mismatch_top3_deterioration_above_020`);
    }
    if (mismatch.aggregatePeakMinuteOfDay < PHASE_A_GATES.volumePeakStartMinute
      || mismatch.aggregatePeakMinuteOfDay > PHASE_A_GATES.volumePeakEndMinute) {
      reasons.push(`${label}_dst_mismatch_peak_outside_0925_0935`);
    }
  }
  for (const [label, evidence] of [
    [TRADE_SYMBOL, tradeClosure],
    [REFERENCE_SYMBOL, referenceClosure],
  ]) {
    const mismatch = evidence.maintenance.byRegime.US_DST_EU_STANDARD;
    if (!mismatch || mismatch.count < 10
      || mismatch.alignmentRate < PHASE_A_GATES.maintenanceRegimeAlignmentRate) {
      reasons.push(`${label}_dst_mismatch_maintenance_not_stable`);
    }
  }
  return { passed: reasons.length === 0, reasons };
}

function evaluateTimeHypothesis({
  hypothesis,
  tradeCandles,
  referenceCandles,
  exactJoinSummary,
} = {}) {
  try {
    const tradeProjected = projectSeriesToNewYork(tradeCandles, hypothesis);
    const referenceProjected = projectSeriesToNewYork(referenceCandles, hypothesis);
    const tradeVolume = summarizeVolumeEvidence(tradeProjected);
    const referenceVolume = summarizeVolumeEvidence(referenceProjected);
    const tradeClosure = summarizeClosureEvidence(tradeProjected);
    const referenceClosure = summarizeClosureEvidence(referenceProjected);
    const jointSession = summarizeJointSessionCompleteness(
      tradeProjected,
      referenceProjected,
    );
    const dstConsistency = summarizeDstConsistency(
      tradeVolume,
      referenceVolume,
      tradeClosure,
      referenceClosure,
    );
    const exactJoinPassed = exactJoinSummary.exactPctOfSmallerSeries
      >= PHASE_A_GATES.exactJoinPct;
    const selectionEvidence = {
      ny0930VolumePeakStability: {
        passed: tradeVolume.passed && referenceVolume.passed,
        reasons: [...tradeVolume.reasons, ...referenceVolume.reasons],
      },
      weekendMaintenanceClosureAlignment: {
        passed: tradeClosure.passed && referenceClosure.passed,
        reasons: [...tradeClosure.reasons, ...referenceClosure.reasons],
      },
      dstBoundaryConsistency: dstConsistency,
      jointSessionCompleteness: {
        passed: exactJoinPassed && jointSession.passed,
        reasons: [
          ...(exactJoinPassed ? [] : ['exact_join_pct_below_995']),
          ...jointSession.reasons,
        ],
      },
    };
    return {
      hypothesisId: hypothesis.id,
      label: hypothesis.label,
      mappingStatus: 'MAPPED_WITHOUT_AMBIGUOUS_ACTIVE_BARS',
      selectionEvidence,
      diagnostics: {
        exactJoin: exactJoinSummary,
        tradeVolume,
        referenceVolume,
        tradeClosure,
        referenceClosure,
        dstConsistency,
        jointSession,
      },
    };
  } catch (error) {
    const selectionEvidence = Object.fromEntries(TIME_SELECTION_CATEGORIES.map(
      (category) => [category, {
        passed: false,
        reasons: [`mapping_failed:${error.code || error.message}`],
      }],
    ));
    return {
      hypothesisId: hypothesis.id,
      label: hypothesis.label,
      mappingStatus: 'MAPPING_FAILED_CLOSED',
      mappingError: {
        code: error.code || 'TIME_MAPPING_ERROR',
        message: error.message,
      },
      selectionEvidence,
      diagnostics: {},
    };
  }
}

function validateTimeSelectionEvidence(candidate) {
  assertNoOutcomeFields(candidate);
  const evidence = candidate?.selectionEvidence;
  if (!evidence || typeof evidence !== 'object') {
    throw new Error(`Missing selection evidence for ${candidate?.hypothesisId}`);
  }
  const actual = Object.keys(evidence).sort();
  const expected = TIME_SELECTION_CATEGORIES.slice().sort();
  if (actual.length !== expected.length
    || actual.some((key, index) => key !== expected[index])) {
    throw new Error(
      `Time selection may use only frozen independent evidence categories: ${expected.join(', ')}`,
    );
  }
  for (const category of TIME_SELECTION_CATEGORIES) {
    if (typeof evidence[category]?.passed !== 'boolean') {
      throw new Error(`Invalid ${category} evidence for ${candidate.hypothesisId}`);
    }
  }
  return true;
}

function selectTimeContract(candidates = []) {
  candidates.forEach(validateTimeSelectionEvidence);
  const passing = candidates.filter((candidate) => (
    TIME_SELECTION_CATEGORIES.every(
      (category) => candidate.selectionEvidence[category].passed === true,
    )
  ));
  if (passing.length !== 1) {
    return {
      status: 'STOP_DATA_CONTRACT',
      passingHypothesisIds: passing.map((candidate) => candidate.hypothesisId),
      reason: passing.length === 0
        ? 'NO_FROZEN_TIME_HYPOTHESIS_PASSED_ALL_INDEPENDENT_GATES'
        : 'MULTIPLE_TIME_HYPOTHESES_PASSED_WITHOUT_A_UNIQUE_CONTRACT',
      selectedTimeContract: null,
    };
  }
  const selected = passing[0];
  return {
    status: 'PROCEED_NO_OUTCOME_SIGNAL_FUNNEL',
    passingHypothesisIds: [selected.hypothesisId],
    reason: 'EXACTLY_ONE_FROZEN_TIME_HYPOTHESIS_PASSED_ALL_INDEPENDENT_GATES',
    selectedTimeContract: selected.hypothesisId === 'BROKER_EET_EEST_EUROPE_HELSINKI'
      ? 'INFERRED_EXPLORATORY_EET_EEST'
      : `INFERRED_EXPLORATORY_${selected.hypothesisId}`,
    selectedHypothesisId: selected.hypothesisId,
  };
}

function mapExactPairsToNewYork(pairs, hypothesis, perturbationMinutes = 0) {
  return pairs.map((pair) => {
    const epoch = mapCacheTimestamp(pair.time, hypothesis)
      + perturbationMinutes * 60 * 1000;
    const local = nyParts(epoch);
    return {
      epoch,
      sourceEpoch: pair.epoch,
      nyDate: local.date,
      minuteOfDay: local.minuteOfDay,
      regime: dstRegimeForNyDate(local.date),
      trade: pair.trade,
      reference: pair.reference,
    };
  });
}

function groupPairsByDate(rows = []) {
  const days = new Map();
  for (const row of rows) {
    if (!days.has(row.nyDate)) days.set(row.nyDate, new Map());
    const minutes = days.get(row.nyDate);
    if (minutes.has(row.minuteOfDay)) {
      throw new Error(`Duplicate exact pair at ${row.nyDate} ${row.minuteOfDay}`);
    }
    minutes.set(row.minuteOfDay, row);
  }
  return days;
}

function isCompleteTrainingSession(minutes) {
  const required = makeMinuteRange(9 * 60 + 25, 12 * 60 + 55);
  if (!required.every((minute) => minutes.has(minute))) return false;
  let cumulativeVolume = 0;
  for (const minute of required) {
    const volume = Number(minutes.get(minute).trade.tickVolume);
    if (!Number.isFinite(volume) || volume < 0) return false;
    cumulativeVolume += volume;
  }
  return cumulativeVolume > 0;
}

function backwardLogChange(minutes, minute, leg) {
  const current = minutes.get(minute)?.[leg];
  const previous = minutes.get(minute - 30)?.[leg];
  const currentClose = Number(current?.close);
  const previousClose = Number(previous?.close);
  if (!(currentClose > 0) || !(previousClose > 0)) return null;
  return Math.log(currentClose / previousClose);
}

function fitSameClockModel(historyDays, currentMinutes, minute) {
  if (!Array.isArray(historyDays) || historyDays.length !== 60) return null;
  const samples = [];
  for (const day of historyDays) {
    const x = backwardLogChange(day.minutes, minute, 'reference');
    const y = backwardLogChange(day.minutes, minute, 'trade');
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    samples.push({ x, y });
  }
  const currentX = backwardLogChange(currentMinutes, minute, 'reference');
  const currentY = backwardLogChange(currentMinutes, minute, 'trade');
  if (!Number.isFinite(currentX) || !Number.isFinite(currentY)) return null;
  const meanX = samples.reduce((sum, sample) => sum + sample.x, 0) / samples.length;
  const meanY = samples.reduce((sum, sample) => sum + sample.y, 0) / samples.length;
  const varianceX = samples.reduce(
    (sum, sample) => sum + (sample.x - meanX) ** 2,
    0,
  );
  if (!(varianceX > Number.EPSILON)) return null;
  const covariance = samples.reduce(
    (sum, sample) => sum + (sample.x - meanX) * (sample.y - meanY),
    0,
  );
  const beta = covariance / varianceX;
  const alpha = meanY - beta * meanX;
  const residuals = samples.map((sample) => sample.y - alpha - beta * sample.x);
  const residualMedian = median(residuals);
  const absoluteDeviations = residuals.map(
    (residual) => Math.abs(residual - residualMedian),
  );
  const mad = median(absoluteDeviations);
  const robustScale = Number(mad) * 1.4826;
  if (!(robustScale > Number.EPSILON)) return null;
  const residual = currentY - alpha - beta * currentX;
  return {
    residual,
    zScore: (residual - residualMedian) / robustScale,
  };
}

function sessionVwap(minutes, throughMinute) {
  const rows = makeMinuteRange(9 * 60 + 30, throughMinute)
    .map((minute) => minutes.get(minute))
    .filter(Boolean);
  if (rows.length !== ((throughMinute - (9 * 60 + 30)) / 5) + 1) return null;
  let weighted = 0;
  let volume = 0;
  for (const row of rows) {
    const candle = row.trade;
    const rowVolume = Number(candle.tickVolume);
    const typicalPrice = (
      Number(candle.high) + Number(candle.low) + Number(candle.close)
    ) / 3;
    if (!Number.isFinite(rowVolume) || rowVolume < 0 || !Number.isFinite(typicalPrice)) {
      return null;
    }
    weighted += typicalPrice * rowVolume;
    volume += rowVolume;
  }
  return volume > 0 ? weighted / volume : null;
}

function sameNonzeroSign(left, right) {
  return Math.sign(left) !== 0 && Math.sign(left) === Math.sign(right);
}

function anchorBucket(minute) {
  if (minute <= 10 * 60 + 10) return '10:00-10:10';
  if (minute <= 10 * 60 + 25) return '10:15-10:25';
  if (minute <= 10 * 60 + 40) return '10:30-10:40';
  if (minute <= 10 * 60 + 55) return '10:45-10:55';
  return '11:00-11:15';
}

function selectFirstDailyAnchor(crossings = []) {
  const ordered = crossings.slice().sort(
    (left, right) => left.anchorMinute - right.anchorMinute,
  );
  if (ordered.length === 0) return { locked: false, event: null };
  const first = ordered[0];
  return {
    locked: true,
    lockedAnchorMinute: first.anchorMinute,
    event: first.confirmed === true ? first : null,
    laterCrossingsIgnored: Math.max(ordered.length - 1, 0),
  };
}

function increment(object, key) {
  object[key] = Number(object[key] || 0) + 1;
}

function buildSignalFunnel({
  exactPairs,
  hypothesis,
  perturbationMinutes = 0,
} = {}) {
  const rows = mapExactPairsToNewYork(exactPairs, hypothesis, perturbationMinutes);
  const days = groupPairsByDate(rows);
  const sortedDates = Array.from(days.keys()).sort();
  const completeTrainingDays = sortedDates
    .filter((date) => isCompleteTrainingSession(days.get(date)))
    .map((date) => ({ date, minutes: days.get(date) }));
  const completeByDate = new Map(
    completeTrainingDays.map((day, index) => [day.date, index]),
  );
  const events = [];
  const eligibleDays = [];
  const exclusions = {};
  const funnel = {
    candidateDays: sortedDates.length,
    completeTrainingSessions: completeTrainingDays.length,
    daysWithSixtyPriorCompleteSessions: 0,
    zReadyDays: 0,
    firstCrossings: 0,
    firstAnchorsLocked: 0,
    confirmationBarOnePassed: 0,
    confirmationBarTwoPassed: 0,
    anchorVwapSidePassed: 0,
    vwapConvergencePassed: 0,
    independentDailyEvents: 0,
  };

  for (const date of sortedDates) {
    const minutes = days.get(date);
    const insertionIndex = completeTrainingDays.findIndex((day) => day.date >= date);
    const priorEnd = insertionIndex === -1 ? completeTrainingDays.length : insertionIndex;
    const priorComplete = completeTrainingDays.slice(Math.max(0, priorEnd - 60), priorEnd);
    if (priorComplete.length !== 60) {
      increment(exclusions, 'FEWER_THAN_60_PRIOR_COMPLETE_SESSIONS');
      continue;
    }
    funnel.daysWithSixtyPriorCompleteSessions += 1;

    const models = new Map();
    for (const minute of makeMinuteRange(9 * 60 + 55, 11 * 60 + 25)) {
      const model = fitSameClockModel(priorComplete, minutes, minute);
      if (model) models.set(minute, model);
    }
    const anchorMinutes = makeMinuteRange(10 * 60, 11 * 60 + 15);
    if (!anchorMinutes.some(
      (minute) => models.has(minute - 5) && models.has(minute),
    )) {
      increment(exclusions, 'NO_ROBUST_SAME_CLOCK_MODEL');
      continue;
    }
    funnel.zReadyDays += 1;
    eligibleDays.push({
      date,
      regime: dstRegimeForNyDate(date),
      completeTrainingSession: completeByDate.has(date),
    });

    let anchor = null;
    for (const minute of anchorMinutes) {
      const previous = models.get(minute - 5);
      const current = models.get(minute);
      if (!previous || !current) continue;
      if (Math.abs(previous.zScore) < 1.5 && Math.abs(current.zScore) >= 1.5) {
        anchor = { minute, model: current };
        break;
      }
    }
    if (!anchor) {
      increment(exclusions, 'NO_FIRST_Z_CROSSING');
      continue;
    }
    funnel.firstCrossings += 1;
    funnel.firstAnchorsLocked += 1;

    const confirmationOne = models.get(anchor.minute + 5);
    const confirmationTwo = models.get(anchor.minute + 10);
    if (!confirmationOne
      || !sameNonzeroSign(anchor.model.residual, confirmationOne.residual)
      || !(Math.abs(confirmationOne.residual) < Math.abs(anchor.model.residual))) {
      increment(exclusions, 'FIRST_LOCKED_ANCHOR_CONFIRMATION_ONE_FAILED');
      continue;
    }
    funnel.confirmationBarOnePassed += 1;
    if (!confirmationTwo
      || !sameNonzeroSign(anchor.model.residual, confirmationTwo.residual)
      || !(Math.abs(confirmationTwo.residual) < Math.abs(confirmationOne.residual))) {
      increment(exclusions, 'FIRST_LOCKED_ANCHOR_CONFIRMATION_TWO_FAILED');
      continue;
    }
    funnel.confirmationBarTwoPassed += 1;

    const anchorRow = minutes.get(anchor.minute);
    const confirmationOneRow = minutes.get(anchor.minute + 5);
    const confirmationTwoRow = minutes.get(anchor.minute + 10);
    if (!anchorRow || !confirmationOneRow || !confirmationTwoRow) {
      increment(exclusions, 'MISSING_EXACT_PAIR_INSIDE_CONFIRMATION');
      continue;
    }
    const anchorVwap = sessionVwap(minutes, anchor.minute);
    const confirmationOneVwap = sessionVwap(minutes, anchor.minute + 5);
    const confirmationTwoVwap = sessionVwap(minutes, anchor.minute + 10);
    if (![anchorVwap, confirmationOneVwap, confirmationTwoVwap].every(Number.isFinite)) {
      increment(exclusions, 'VWAP_UNAVAILABLE_WITHOUT_COMPLETE_PAST_VOLUME');
      continue;
    }
    const anchorDistance = Number(anchorRow.trade.close) - anchorVwap;
    const confirmationOneDistance = Number(confirmationOneRow.trade.close)
      - confirmationOneVwap;
    const confirmationTwoDistance = Number(confirmationTwoRow.trade.close)
      - confirmationTwoVwap;
    if (!sameNonzeroSign(anchor.model.residual, anchorDistance)) {
      increment(exclusions, 'ANCHOR_NOT_ON_RESIDUAL_SIDE_OF_VWAP');
      continue;
    }
    funnel.anchorVwapSidePassed += 1;
    if (!(Math.abs(confirmationOneDistance) < Math.abs(anchorDistance))
      || !(Math.abs(confirmationTwoDistance) < Math.abs(confirmationOneDistance))) {
      increment(exclusions, 'VWAP_DISTANCE_DID_NOT_CONVERGE_TWICE');
      continue;
    }
    funnel.vwapConvergencePassed += 1;
    const entryRow = minutes.get(anchor.minute + 15);
    if (!entryRow) {
      increment(exclusions, 'NEXT_EXACT_ENTRY_TIMESTAMP_UNAVAILABLE');
      continue;
    }

    events.push({
      date,
      direction: anchor.model.residual > 0 ? 'SHORT' : 'LONG',
      regime: dstRegimeForNyDate(date),
      anchorMinute: minuteLabel(anchor.minute),
      anchorMinuteOfDay: anchor.minute,
      eventMinute: minuteLabel(anchor.minute + 15),
      sourceDecisionEpoch: confirmationTwoRow.sourceEpoch + TIMEFRAME_MS,
      anchorBucket: anchorBucket(anchor.minute),
    });
    funnel.independentDailyEvents += 1;
  }

  return {
    perturbationMinutes,
    timeContract: hypothesis.id,
    barSemantics: 'M5 cache label is bar-open; a bar is usable only at mapped epoch plus five minutes',
    trainingContract: 'Exactly the previous 60 complete sessions; current date is excluded',
    firstAnchorLock: true,
    dailyMaximumEvents: 1,
    outcomePath: 'NOT_READ',
    funnel,
    exclusions,
    eligibleDays,
    events,
  };
}

function countBy(items, selector) {
  const counts = {};
  for (const item of items) increment(counts, selector(item));
  return counts;
}

function shareOfLargest(counts, total, howMany = 1) {
  if (!(total > 0)) return 0;
  return Object.values(counts)
    .sort((left, right) => right - left)
    .slice(0, howMany)
    .reduce((sum, count) => sum + count, 0) / total;
}

function setJaccard(leftValues, rightValues) {
  const left = new Set(leftValues);
  const right = new Set(rightValues);
  const union = new Set([...left, ...right]);
  if (union.size === 0) return 0;
  let intersection = 0;
  for (const value of left) if (right.has(value)) intersection += 1;
  return intersection / union.size;
}

function directionAgreement(leftEvents, rightEvents) {
  const left = new Map(
    leftEvents.map((event) => [event.sourceDecisionEpoch, event.direction]),
  );
  const right = new Map(
    rightEvents.map((event) => [event.sourceDecisionEpoch, event.direction]),
  );
  const shared = Array.from(left.keys()).filter((date) => right.has(date));
  if (shared.length === 0) return 0;
  return shared.filter((date) => left.get(date) === right.get(date)).length
    / shared.length;
}

function summarizeSignalDistribution(run) {
  const events = run.events;
  const eligibleDays = run.eligibleDays;
  return {
    byMonth: countBy(events, (event) => event.date.slice(0, 7)),
    byDirection: countBy(events, (event) => event.direction),
    byDstRegime: countBy(events, (event) => event.regime),
    byAnchorBucket: countBy(events, (event) => event.anchorBucket),
    eligibleDaysByMonth: countBy(eligibleDays, (day) => day.date.slice(0, 7)),
    eligibleDaysByDstRegime: countBy(eligibleDays, (day) => day.regime),
  };
}

function evaluateSignalGate(baseRun, perturbationRuns = []) {
  const distribution = summarizeSignalDistribution(baseRun);
  const eventCount = baseRun.events.length;
  const longCount = Number(distribution.byDirection.LONG || 0);
  const shortCount = Number(distribution.byDirection.SHORT || 0);
  const minorityShare = eventCount > 0 ? Math.min(longCount, shortCount) / eventCount : 0;
  const eligibleMonths = Object.values(distribution.eligibleDaysByMonth)
    .filter((count) => count >= PHASE_B_GATES.minimumEligibleDaysPerMonth)
    .length;
  const eventMonths = Object.keys(distribution.byMonth).length;
  const occupiedAnchorBuckets = Object.keys(distribution.byAnchorBucket).length;
  const eligibleMismatch = Number(
    distribution.eligibleDaysByDstRegime.US_DST_EU_STANDARD || 0,
  );
  const eventMismatch = Number(distribution.byDstRegime.US_DST_EU_STANDARD || 0);
  const eligibleMismatchShare = baseRun.eligibleDays.length > 0
    ? eligibleMismatch / baseRun.eligibleDays.length
    : 0;
  const eventMismatchShare = eventCount > 0 ? eventMismatch / eventCount : 0;
  const checks = {
    independentEventsAtLeast60:
      eventCount >= PHASE_B_GATES.minimumIndependentEvents,
    longEventsAtLeast20: longCount >= PHASE_B_GATES.minimumEventsPerDirection,
    shortEventsAtLeast20: shortCount >= PHASE_B_GATES.minimumEventsPerDirection,
    minorityDirectionAtLeast25Pct:
      minorityShare >= PHASE_B_GATES.minimumMinorityShare,
    eligibleMonthsAtLeast12: eligibleMonths >= PHASE_B_GATES.minimumEligibleMonths,
    eventMonthsAtLeast10: eventMonths >= PHASE_B_GATES.minimumEventMonths,
    singleMonthAtMost20Pct:
      shareOfLargest(distribution.byMonth, eventCount, 1)
        <= PHASE_B_GATES.maximumSingleMonthShare,
    topThreeMonthsAtMost45Pct:
      shareOfLargest(distribution.byMonth, eventCount, 3)
        <= PHASE_B_GATES.maximumTopThreeMonthShare,
    atLeastThreeAnchorBuckets:
      occupiedAnchorBuckets >= PHASE_B_GATES.minimumOccupiedAnchorBuckets,
    singleAnchorBucketAtMost55Pct:
      shareOfLargest(distribution.byAnchorBucket, eventCount, 1)
        <= PHASE_B_GATES.maximumAnchorBucketShare,
    dstMismatchNotDisproportionatelyConcentrated:
      !(eligibleMismatchShare < 0.15 && eventMismatchShare > 0.40),
  };

  const perturbations = {};
  for (const run of perturbationRuns) {
    const candidateDistribution = summarizeSignalDistribution(run);
    const candidateCount = run.events.length;
    const countRatio = eventCount > 0 ? candidateCount / eventCount : 0;
    const identityJaccard = setJaccard(
      baseRun.events.map(
        (event) => `${event.sourceDecisionEpoch}|${event.direction}`,
      ),
      run.events.map(
        (event) => `${event.sourceDecisionEpoch}|${event.direction}`,
      ),
    );
    const agreement = directionAgreement(baseRun.events, run.events);
    const directions = candidateDistribution.byDirection;
    const candidateMonths = Object.keys(candidateDistribution.byMonth).length;
    const maximumMonthShare = shareOfLargest(
      candidateDistribution.byMonth,
      candidateCount,
      1,
    );
    const perturbationChecks = {
      countRatioWithin070To130:
        countRatio >= PHASE_B_GATES.perturbationCountRatio[0]
        && countRatio <= PHASE_B_GATES.perturbationCountRatio[1],
      sourceDecisionEpochDirectionJaccardAtLeast060:
        identityJaccard >= PHASE_B_GATES.perturbationJaccard,
      sharedDecisionEpochDirectionAgreementAtLeast085:
        agreement >= PHASE_B_GATES.perturbationDirectionAgreement,
      bothDirectionsPresent:
        Number(directions.LONG || 0) > 0 && Number(directions.SHORT || 0) > 0,
      eventMonthsAtLeast8:
        candidateMonths >= PHASE_B_GATES.perturbationMinimumEventMonths,
      singleMonthAtMost25Pct:
        maximumMonthShare <= PHASE_B_GATES.perturbationMaximumMonthShare,
    };
    perturbations[String(run.perturbationMinutes)] = {
      eventCount: candidateCount,
      countRatio,
      sourceDecisionEpochDirectionJaccard: identityJaccard,
      sharedDecisionEpochDirectionAgreement: agreement,
      eventMonths: candidateMonths,
      maximumMonthShare,
      checks: perturbationChecks,
      passed: Object.values(perturbationChecks).every(Boolean),
    };
  }
  checks.plusAndMinusFiveMinuteRebuildsStable = perturbationRuns.length === 2
    && Object.values(perturbations).every((entry) => entry.passed);
  const blockers = Object.entries(checks)
    .filter(([, passed]) => !passed)
    .map(([name]) => name);
  return {
    status: blockers.length === 0
      ? 'PROCEED_EXPLORATORY_TRAINING_REPLAY'
      : 'STOP_SIGNAL_INSTABILITY',
    checks,
    blockers,
    distribution,
    perturbations,
    summary: {
      independentEvents: eventCount,
      longEvents: longCount,
      shortEvents: shortCount,
      minorityDirectionShare: minorityShare,
      eligibleMonths,
      eventMonths,
      occupiedAnchorBuckets,
      eligibleMismatchShare,
      eventMismatchShare,
    },
  };
}

function parseArgs(argv = []) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--from') args.from = argv[++index];
    else if (arg === '--pre-holdout-to') args.preHoldoutTo = argv[++index];
    else if (arg === '--output') args.outputPath = path.resolve(argv[++index]);
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return args;
}

async function runExploration(options = {}) {
  const from = toIso(options.from || DATA_FROM);
  const preHoldoutTo = toIso(options.preHoldoutTo || PRE_HOLDOUT_TO);
  if (!from || !preHoldoutTo || toEpoch(preHoldoutTo) <= toEpoch(from)) {
    throw new Error('A valid half-open pre-holdout range is required');
  }
  if (options.allowTestRange !== true
    && (from !== DATA_FROM || preHoldoutTo !== PRE_HOLDOUT_TO)) {
    const error = new Error(
      `Exploration range is frozen to ${DATA_FROM} -> ${PRE_HOLDOUT_TO}`,
    );
    error.code = 'FROZEN_PRE_HOLDOUT_RANGE_VIOLATION';
    throw error;
  }
  const loadWindow = options.loadWindow || (
    (request) => historicalCandleStore.getWindow(
      request,
      { storeDir: CACHE_STORE_DIR },
    )
  );
  const [tradeWindow, referenceWindow] = await Promise.all([
    loadWindow({
      symbol: TRADE_SYMBOL,
      timeframe: TIMEFRAME,
      from,
      to: preHoldoutTo,
    }),
    loadWindow({
      symbol: REFERENCE_SYMBOL,
      timeframe: TIMEFRAME,
      from,
      to: preHoldoutTo,
    }),
  ]);
  const tradeCandles = Array.isArray(tradeWindow?.candles)
    ? tradeWindow.candles
    : [];
  const referenceCandles = Array.isArray(referenceWindow?.candles)
    ? referenceWindow.candles
    : [];
  assertRowsInsideHalfOpenRange(tradeCandles, from, preHoldoutTo, TRADE_SYMBOL);
  assertRowsInsideHalfOpenRange(
    referenceCandles,
    from,
    preHoldoutTo,
    REFERENCE_SYMBOL,
  );
  const tradeAudit = inspectInputSeries(tradeCandles);
  const referenceAudit = inspectInputSeries(referenceCandles);
  const join = joinExactTimestamps(tradeCandles, referenceCandles);

  const hypothesisDiagnostics = TIME_HYPOTHESES.map((hypothesis) => (
    evaluateTimeHypothesis({
      hypothesis,
      tradeCandles,
      referenceCandles,
      exactJoinSummary: join.summary,
    })
  ));
  if (!tradeAudit.strictInputContractPassed || !referenceAudit.strictInputContractPassed) {
    for (const diagnostic of hypothesisDiagnostics) {
      diagnostic.selectionEvidence.jointSessionCompleteness = {
        passed: false,
        reasons: [
          ...diagnostic.selectionEvidence.jointSessionCompleteness.reasons,
          'input_series_strict_contract_failed',
        ],
      };
    }
  }
  const phaseASelection = selectTimeContract(hypothesisDiagnostics);

  let phaseB = {
    status: 'NOT_RUN_STOP_DATA_CONTRACT',
    outcomePath: 'NOT_READ',
  };
  if (phaseASelection.status === 'PROCEED_NO_OUTCOME_SIGNAL_FUNNEL') {
    const selectedHypothesis = TIME_HYPOTHESES.find(
      (hypothesis) => hypothesis.id === phaseASelection.selectedHypothesisId,
    );
    const buildSignal = options.buildSignalFunnel || buildSignalFunnel;
    const baseRun = buildSignal({
      exactPairs: join.pairs,
      hypothesis: selectedHypothesis,
      perturbationMinutes: 0,
    });
    const perturbationRuns = [-5, 5].map((perturbationMinutes) => buildSignal({
      exactPairs: join.pairs,
      hypothesis: selectedHypothesis,
      perturbationMinutes,
    }));
    const gate = evaluateSignalGate(baseRun, perturbationRuns);
    phaseB = {
      status: gate.status,
      contract: {
        sameClockTrainingSessions: 60,
        residualScale: 'median and 1.4826 * MAD from prior sessions only',
        anchor: 'first abs(z) crossing at 10:00-11:15 America/New_York',
        confirmation: 'two exact closed M5 bars with same-sign shrinking residual',
        vwap: 'NAS100 session typical-price tick-volume VWAP through each closed bar',
        dailyMaximumEvents: 1,
        mappingPerturbationsMinutes: [-5, 0, 5],
      },
      base: {
        perturbationMinutes: baseRun.perturbationMinutes,
        timeContract: baseRun.timeContract,
        barSemantics: baseRun.barSemantics,
        trainingContract: baseRun.trainingContract,
        firstAnchorLock: baseRun.firstAnchorLock,
        dailyMaximumEvents: baseRun.dailyMaximumEvents,
        outcomePath: baseRun.outcomePath,
        funnel: baseRun.funnel,
        exclusions: baseRun.exclusions,
      },
      gate,
      outcomePath: 'NOT_READ',
    };
  }

  const finalStatus = phaseASelection.status === 'STOP_DATA_CONTRACT'
    ? 'STOP_DATA_CONTRACT'
    : phaseB.status;
  const tradeManifestPath = historicalCandleStore.getManifestPath(
    TRADE_SYMBOL,
    TIMEFRAME,
    CACHE_STORE_DIR,
  );
  const referenceManifestPath = historicalCandleStore.getManifestPath(
    REFERENCE_SYMBOL,
    TIMEFRAME,
    CACHE_STORE_DIR,
  );
  const hypothesisHash = sha256(JSON.stringify(TIME_HYPOTHESES));
  const phaseAGatesHash = sha256(JSON.stringify(PHASE_A_GATES));
  const phaseBGatesHash = sha256(JSON.stringify(PHASE_B_GATES));
  const implementationHash = hashFileIfExists(__filename);
  const tradeSeriesHash = stableSeriesHash(tradeCandles);
  const referenceSeriesHash = stableSeriesHash(referenceCandles);
  const combinedInputHash = sha256([
    from,
    preHoldoutTo,
    tradeSeriesHash,
    referenceSeriesHash,
    hypothesisHash,
    phaseAGatesHash,
    phaseBGatesHash,
    implementationHash,
  ].join('|'));
  const report = {
    generatedAt: new Date().toISOString(),
    researchId: RESEARCH_ID,
    reportIteration: 2,
    supersededAuditArtifact: {
      path: SUPERSEDED_OUTPUT_PATH,
      preservedWriteOnce: fs.existsSync(SUPERSEDED_OUTPUT_PATH),
      reason: 'Iteration 1 lacked a frozen-range enforcement guard and an explicit out-of-range loader assertion. Its bytes are preserved and it is not the accepted report.',
    },
    originalResearchIdentity: {
      researchId: ORIGINAL_RESEARCH_ID,
      existingDecision: 'NO_CODE_REJECT',
      decisionChangedByThisSandbox: false,
    },
    scope: 'ISOLATED_NO_OUTCOME_EXPLORATORY_DATA_AND_SIGNAL_CONTRACT',
    status: finalStatus,
    pointInTimeContract: {
      loadedRange: { from, toExclusive: preHoldoutTo },
      preHoldoutOnly: true,
      untouchedFinalHoldoutClaim: 'NOT_MADE',
      exactTimestampJoinOnly: true,
      forwardFill: false,
      nearestNeighbor: false,
      outcomePath: 'NOT_READ',
    },
    sourceTimeContractReview: {
      currentDeclaredContract: backtestDataQualityService.TIME_CONTRACT,
      currentBridgePath: MT5_BRIDGE_PATH,
      currentBridgeSha256: hashFileIfExists(MT5_BRIDGE_PATH),
      cacheManifestSourceEpochHashesPresent: false,
      empiricalSelectionMayOverrideDeclaredUtc: false,
      interpretation: 'The empirical winner is conditional and exploratory. It does not rewrite persisted Z labels or prove their source lineage; the conflict between current UTC declarations and cache clock/closure evidence remains needs-review for formal data engineering.',
    },
    dataIdentity: {
      cacheStoreDir: CACHE_STORE_DIR,
      trade: {
        symbol: TRADE_SYMBOL,
        timeframe: TIMEFRAME,
        audit: tradeAudit,
        seriesSha256: tradeSeriesHash,
        manifestPath: tradeManifestPath,
        manifestSha256: hashFileIfExists(tradeManifestPath),
        missingRangeCount: Array.isArray(tradeWindow?.coverage?.missingRanges)
          ? tradeWindow.coverage.missingRanges.length
          : null,
        failedRangeCount: Array.isArray(tradeWindow?.coverage?.failedRanges)
          ? tradeWindow.coverage.failedRanges.length
          : null,
      },
      reference: {
        symbol: REFERENCE_SYMBOL,
        timeframe: TIMEFRAME,
        audit: referenceAudit,
        seriesSha256: referenceSeriesHash,
        manifestPath: referenceManifestPath,
        manifestSha256: hashFileIfExists(referenceManifestPath),
        missingRangeCount: Array.isArray(referenceWindow?.coverage?.missingRanges)
          ? referenceWindow.coverage.missingRanges.length
          : null,
        failedRangeCount: Array.isArray(referenceWindow?.coverage?.failedRanges)
          ? referenceWindow.coverage.failedRanges.length
          : null,
      },
      exactJoin: join.summary,
      frozenHypothesesSha256: hypothesisHash,
      phaseAGatesSha256: phaseAGatesHash,
      phaseBGatesSha256: phaseBGatesHash,
      implementationSha256: implementationHash,
      combinedInputSha256: combinedInputHash,
    },
    implementationIdentity: {
      nodeVersion: process.version,
      icuVersion: process.versions.icu || null,
      defaultRuntimeTimeZone:
        Intl.DateTimeFormat().resolvedOptions().timeZone || null,
      scriptSha256: implementationHash,
      focusedTestSha256: hashFileIfExists(TEST_PATH),
    },
    phaseA: {
      status: phaseASelection.status,
      prohibitedSelectorInputs: [
        'P/L',
        'profit factor',
        'win rate',
        'future price movement',
        'trade exit information',
      ],
      hypotheses: hypothesisDiagnostics,
      selection: phaseASelection,
      outcomePath: 'NOT_READ',
    },
    phaseB,
    trainingReplay: {
      status: finalStatus === 'PROCEED_EXPLORATORY_TRAINING_REPLAY'
        ? 'PERMITTED_BUT_NOT_RUN_BY_PHASE_A_B_SCRIPT'
        : 'PROHIBITED_BY_STOP_GATE',
      classificationIfLaterRun: 'EXPLORATORY_UNTRUSTED',
    },
    safety: {
      sourceLogicCreated: false,
      registryChanged: false,
      defaultsChanged: false,
      databaseChanged: false,
      paperLiveChanged: false,
      runtimeChanged: false,
      mt5OrBridgeStarted: false,
      originalV1NoCodeRejectPreserved: true,
      noOutcomeFieldsRead: true,
    },
    conclusion: finalStatus === 'STOP_DATA_CONTRACT'
      ? 'No unique reproducible time contract. Stop before signal construction or replay.'
      : finalStatus === 'STOP_SIGNAL_INSTABILITY'
        ? 'The independently selected time contract did not yield a stable no-outcome signal population. Stop before replay.'
        : 'A unique exploratory time contract and the no-outcome signal stability gates passed. A separate EXPLORATORY_UNTRUSTED training replay may now be implemented without changing the original V1 rejection.',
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

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const outputPath = args.outputPath || DEFAULT_OUTPUT_PATH;
  const report = await runExploration(args);
  const reportSha256 = writeOnce(outputPath, report);
  console.log(JSON.stringify({
    researchId: report.researchId,
    status: report.status,
    outputPath,
    reportSha256,
    combinedInputSha256: report.dataIdentity.combinedInputSha256,
    exactJoin: report.dataIdentity.exactJoin,
    selectedTimeContract: report.phaseA.selection.selectedTimeContract,
    signalGateBlockers: report.phaseB.gate?.blockers || [],
  }, null, 2));
  if (report.status === 'STOP_DATA_CONTRACT') process.exitCode = 2;
  else if (report.status === 'STOP_SIGNAL_INSTABILITY') process.exitCode = 3;
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}

module.exports = {
  BANNED_OUTCOME_KEYS,
  CACHE_STORE_DIR,
  DATA_FROM,
  DEFAULT_OUTPUT_PATH,
  ORIGINAL_RESEARCH_ID,
  PHASE_A_GATES,
  PHASE_B_GATES,
  PRE_HOLDOUT_TO,
  RESEARCH_ID,
  REQUIRED_DST_REGIMES,
  TIME_HYPOTHESES,
  TIME_SELECTION_CATEGORIES,
  assertNoOutcomeFields,
  assertRowsInsideHalfOpenRange,
  buildSignalFunnel,
  dstRegimeForNyDate,
  evaluateSignalGate,
  evaluateTimeHypothesis,
  fitSameClockModel,
  inspectInputSeries,
  joinExactTimestamps,
  mapCacheTimestamp,
  requireExactPairAt,
  resolveUniqueWallClockEpoch,
  runExploration,
  selectFirstDailyAnchor,
  selectTimeContract,
  sessionVwap,
  stableSeriesHash,
  summarizeExactJoin,
  summarizeJointSessionCompleteness,
  summarizeSignalDistribution,
  summarizeVolumeEvidence,
  writeOnce,
};
