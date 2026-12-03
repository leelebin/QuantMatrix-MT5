const { ADX } = require('technicalindicators');
const BaseSymbolCustom = require('../BaseSymbolCustom');
const indicatorService = require('../../services/indicatorService');
const { getTimeframeDurationMs } = require('../../utils/timeframe');

const XTIUSD_OIL_REGIME_COMBO_V2 = 'XTIUSD_OIL_REGIME_COMBO_V2';
const XTIUSD_OIL_REGIME_COMBO_V2_VERSION = 2;
const CANDIDATE_PRESET = 'xtiusd_oil_regime_combo_v2';
const NEW_YORK_TIME_ZONE = 'America/New_York';
const MS_PER_MINUTE = 60 * 1000;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const NEW_YORK_TIME_CACHE_LIMIT = 150000;
const newYorkTimePartsCache = new Map();

const newYorkTimeFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: NEW_YORK_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

const DEFAULTS = Object.freeze({
  enabled: true,
  enableBuy: true,
  enableSell: true,
  timeframeMode: 'H1_M15',
  setupTimeframe: '1h',
  entryTimeframe: '15m',
  higherTimeframe: '4h',
  enableTrendPullback: true,
  enableNyOpeningRangeBreakout: true,
  enableRangeMeanReversion: false,
  enableEiaEventBreakout: false,
  allowOpeningRangeInNeutral: false,
  higherFastEmaPeriod: 50,
  higherSlowEmaPeriod: 200,
  higherStructureLookbackBars: 20,
  regimeEmaPeriod: 50,
  adxPeriod: 14,
  trendAdxThreshold: 22,
  rangeAdxThreshold: 18,
  trendSlopeLookbackBars: 4,
  minTrendSlopeAtr: 0.04,
  sameSideBars: 4,
  entryFastEmaPeriod: 20,
  entrySlowEmaPeriod: 50,
  atrPeriod: 14,
  atrAverageLookbackBars: 20,
  minAtrVsAverage: 0.7,
  pullbackLookbackBars: 8,
  pullbackTouchToleranceAtr: 0.15,
  structureBufferAtr: 0.3,
  minSlAtr: 1.2,
  trendRiskReward: 2.2,
  nyOpenHour: 9,
  nyOpenMinute: 0,
  openingRangeMinutes: 30,
  openingRangeMinBars: 2,
  openingRangeMinAtr: 0.4,
  openingRangeMaxAtr: 1.2,
  breakoutBodyRatio: 0.5,
  volumeLookbackBars: 20,
  minRelativeVolume: 1,
  rejectIfVolumeUnavailable: false,
  maxOpeningBreakoutAgeMinutes: 240,
  openingRangeRiskReward: 2,
  useWeeklyEiaBlackout: true,
  eiaDayOfWeek: 3,
  eiaHour: 10,
  eiaMinute: 30,
  eiaBeforeMinutes: 30,
  eiaAfterMinutes: 30,
  blockNewsWindow: true,
  maxCurrentDayRangeToAverage: 1.8,
  dailyRangeLookbackDays: 20,
  maxAtrToAverage: 2,
  allowedUtcHours: [],
  blockedUtcHours: [],
  cooldownBarsAfterAnyExit: 6,
  cooldownBarsAfterSL: 24,
  maxDailyTrades: 3,
  maxDailyLosses: 2,
  maxConsecutiveLosses: 2,
  lossStreakCooldownMinutes: 240,
  maxBarsInTrade: 32,
  maxMinutesInTrade: 480,
  minSignalScore: 68,
  useSpreadFilter: true,
  spreadMaxPoints: 40,
  spreadPointSize: 0.01,
  spreadAtrMaxRatio: 1.2,
  rejectIfSpreadUnavailable: false,
  partialAtAtr: 1.8,
  partialCloseFraction: 0.5,
  breakevenTriggerAtr: 1.6,
  trailingStartAtr: 2.4,
  trailingDistanceAtr: 1.2,
  trailingMode: 'structure',
  debugSignal: true,
});

const SCHEMA_META = Object.freeze({
  higherFastEmaPeriod: [20, 100, 1],
  higherSlowEmaPeriod: [100, 300, 5],
  higherStructureLookbackBars: [10, 60, 1],
  regimeEmaPeriod: [20, 100, 1],
  adxPeriod: [7, 30, 1],
  trendAdxThreshold: [10, 40, 1],
  rangeAdxThreshold: [8, 30, 1],
  trendSlopeLookbackBars: [2, 12, 1],
  minTrendSlopeAtr: [0, 0.5, 0.01],
  sameSideBars: [2, 10, 1],
  entryFastEmaPeriod: [8, 50, 1],
  entrySlowEmaPeriod: [20, 100, 1],
  atrPeriod: [7, 30, 1],
  atrAverageLookbackBars: [10, 80, 1],
  minAtrVsAverage: [0, 2, 0.05],
  pullbackLookbackBars: [3, 30, 1],
  pullbackTouchToleranceAtr: [0, 0.8, 0.01],
  structureBufferAtr: [0, 1.5, 0.05],
  minSlAtr: [0.3, 4, 0.1],
  trendRiskReward: [1.2, 5, 0.1],
  nyOpenHour: [0, 23, 1],
  nyOpenMinute: [0, 59, 1],
  openingRangeMinutes: [10, 120, 5],
  openingRangeMinBars: [1, 24, 1],
  openingRangeMinAtr: [0.05, 3, 0.05],
  openingRangeMaxAtr: [0.2, 5, 0.05],
  breakoutBodyRatio: [0.1, 0.95, 0.05],
  volumeLookbackBars: [5, 80, 1],
  minRelativeVolume: [0, 4, 0.05],
  maxOpeningBreakoutAgeMinutes: [30, 480, 15],
  openingRangeRiskReward: [1, 5, 0.1],
  eiaDayOfWeek: [0, 6, 1],
  eiaHour: [0, 23, 1],
  eiaMinute: [0, 59, 1],
  eiaBeforeMinutes: [0, 180, 5],
  eiaAfterMinutes: [0, 240, 5],
  maxCurrentDayRangeToAverage: [0.5, 5, 0.1],
  dailyRangeLookbackDays: [5, 60, 1],
  maxAtrToAverage: [0.8, 5, 0.1],
  cooldownBarsAfterAnyExit: [0, 96, 1],
  cooldownBarsAfterSL: [0, 240, 1],
  maxDailyTrades: [0, 10, 1],
  maxDailyLosses: [0, 6, 1],
  maxConsecutiveLosses: [0, 6, 1],
  lossStreakCooldownMinutes: [0, 1440, 30],
  maxBarsInTrade: [6, 240, 1],
  maxMinutesInTrade: [30, 1440, 30],
  minSignalScore: [40, 95, 1],
  spreadMaxPoints: [1, 500, 1],
  spreadPointSize: [0.00001, 10, 0.00001],
  spreadAtrMaxRatio: [0.005, 2, 0.05],
  partialAtAtr: [0.5, 5, 0.1],
  partialCloseFraction: [0.1, 0.8, 0.05],
  breakevenTriggerAtr: [0.5, 5, 0.1],
  trailingStartAtr: [0.8, 8, 0.1],
  trailingDistanceAtr: [0.3, 5, 0.1],
});

const INTEGER_FIELDS = new Set([
  'higherFastEmaPeriod', 'higherSlowEmaPeriod', 'higherStructureLookbackBars',
  'regimeEmaPeriod', 'adxPeriod', 'trendAdxThreshold', 'rangeAdxThreshold',
  'trendSlopeLookbackBars', 'sameSideBars', 'entryFastEmaPeriod', 'entrySlowEmaPeriod',
  'atrPeriod', 'atrAverageLookbackBars', 'pullbackLookbackBars', 'nyOpenHour',
  'nyOpenMinute', 'openingRangeMinutes', 'openingRangeMinBars', 'volumeLookbackBars',
  'maxOpeningBreakoutAgeMinutes', 'eiaDayOfWeek', 'eiaHour', 'eiaMinute',
  'eiaBeforeMinutes', 'eiaAfterMinutes', 'dailyRangeLookbackDays',
  'cooldownBarsAfterAnyExit', 'cooldownBarsAfterSL', 'maxDailyTrades',
  'maxDailyLosses', 'maxConsecutiveLosses', 'lossStreakCooldownMinutes',
  'maxBarsInTrade', 'maxMinutesInTrade', 'spreadMaxPoints', 'minSignalScore',
]);

const BOOLEAN_FIELDS = new Set([
  'enabled', 'enableBuy', 'enableSell', 'enableTrendPullback',
  'enableNyOpeningRangeBreakout', 'enableRangeMeanReversion', 'enableEiaEventBreakout',
  'allowOpeningRangeInNeutral', 'useWeeklyEiaBlackout', 'blockNewsWindow',
  'rejectIfVolumeUnavailable', 'useSpreadFilter', 'rejectIfSpreadUnavailable',
  'debugSignal',
]);

const JSON_FIELDS = new Set(['allowedUtcHours', 'blockedUtcHours']);

const DEFAULT_PARAMETER_SCHEMA = Object.freeze(Object.entries(DEFAULTS).map(([key, defaultValue]) => {
  if (SCHEMA_META[key]) {
    const [min, max, step] = SCHEMA_META[key];
    return { key, label: key, type: 'number', defaultValue, min, max, step };
  }
  if (BOOLEAN_FIELDS.has(key)) return { key, label: key, type: 'boolean', defaultValue };
  if (JSON_FIELDS.has(key)) return { key, label: key, type: 'json', defaultValue };
  return { key, label: key, type: 'string', defaultValue };
}));

function cloneValue(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function toNumber(value, fallback = null) {
  if (value == null || value === '') return fallback;
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function toInteger(value, fallback = 0) {
  const number = toNumber(value, fallback);
  return Number.isFinite(number) ? Math.round(number) : fallback;
}

function toBoolean(value, fallback = false) {
  if (typeof value === 'boolean') return value;
  if (value == null || value === '') return fallback;
  const text = String(value).trim().toLowerCase();
  if (['true', '1', 'yes', 'y', 'on'].includes(text)) return true;
  if (['false', '0', 'no', 'n', 'off'].includes(text)) return false;
  return fallback;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function round(value, digits = 5) {
  const number = Number(value);
  return Number.isFinite(number) ? parseFloat(number.toFixed(digits)) : null;
}

function getBarTime(bar = {}) {
  return bar.time || bar.timestamp || bar.date || null;
}

function getEpoch(barOrTime) {
  const raw = typeof barOrTime === 'object' && barOrTime !== null
    ? getBarTime(barOrTime)
    : barOrTime;
  const epoch = raw instanceof Date
    ? raw.getTime()
    : (Number.isFinite(Number(raw)) ? Number(raw) : Date.parse(raw || ''));
  return Number.isFinite(epoch) ? epoch : null;
}

function getOpen(candle = {}) {
  return toNumber(candle.open ?? candle.o, null);
}

function getHigh(candle = {}) {
  return toNumber(candle.high ?? candle.h, null);
}

function getLow(candle = {}) {
  return toNumber(candle.low ?? candle.l, null);
}

function getClose(candle = {}) {
  return toNumber(candle.close ?? candle.c, null);
}

function getVolume(candle = {}) {
  return indicatorService.candleVolume(candle);
}

function average(values = []) {
  const finite = values.filter((value) => Number.isFinite(Number(value))).map(Number);
  if (finite.length === 0) return null;
  return finite.reduce((sum, value) => sum + value, 0) / finite.length;
}

function latestFinite(values = [], offset = 0) {
  let seen = 0;
  for (let index = values.length - 1; index >= 0; index -= 1) {
    const value = values[index];
    const number = typeof value === 'object' && value !== null
      ? toNumber(value.adx ?? value.value, null)
      : toNumber(value, null);
    if (!Number.isFinite(number)) continue;
    if (seen === offset) return number;
    seen += 1;
  }
  return null;
}

function normalizeHours(value) {
  if (Array.isArray(value)) {
    return value.map((item) => toInteger(item, null)).filter((item) => Number.isInteger(item) && item >= 0 && item <= 23);
  }
  if (value == null || value === '') return [];
  return String(value)
    .split(',')
    .map((item) => toInteger(item.trim(), null))
    .filter((item) => Number.isInteger(item) && item >= 0 && item <= 23);
}

function normalizeParameters(input = {}) {
  const normalized = { ...DEFAULTS, ...(input || {}) };
  Object.keys(normalized).forEach((key) => {
    if (BOOLEAN_FIELDS.has(key)) normalized[key] = toBoolean(normalized[key], DEFAULTS[key]);
    if (INTEGER_FIELDS.has(key)) normalized[key] = toInteger(normalized[key], DEFAULTS[key]);
    if (SCHEMA_META[key] && !INTEGER_FIELDS.has(key)) normalized[key] = toNumber(normalized[key], DEFAULTS[key]);
  });
  normalized.allowedUtcHours = normalizeHours(normalized.allowedUtcHours);
  normalized.blockedUtcHours = normalizeHours(normalized.blockedUtcHours);
  normalized.timeframeMode = String(normalized.timeframeMode || DEFAULTS.timeframeMode).trim().toUpperCase();
  normalized.setupTimeframe = String(normalized.setupTimeframe || DEFAULTS.setupTimeframe).trim().toLowerCase();
  normalized.entryTimeframe = String(normalized.entryTimeframe || DEFAULTS.entryTimeframe).trim().toLowerCase();
  normalized.higherTimeframe = String(normalized.higherTimeframe || DEFAULTS.higherTimeframe).trim().toLowerCase();
  normalized.trailingMode = String(normalized.trailingMode || DEFAULTS.trailingMode).trim().toLowerCase();
  normalized.minSignalScore = clamp(normalized.minSignalScore, 0, 100);
  normalized.openingRangeMaxAtr = Math.max(normalized.openingRangeMaxAtr, normalized.openingRangeMinAtr);
  normalized.rangeAdxThreshold = Math.min(normalized.rangeAdxThreshold, normalized.trendAdxThreshold);
  return normalized;
}

function getCandles(context = {}, key) {
  if (Array.isArray(context.candles?.[key])) return context.candles[key];
  if (Array.isArray(context.candleHistories?.[key])) return context.candleHistories[key];
  if (Array.isArray(context[`${key}Candles`])) return context[`${key}Candles`];
  return [];
}

function filterCompletedCandles(candles = [], evaluationCloseEpoch, timeframe, maxBars = 600) {
  const durationMs = getTimeframeDurationMs(timeframe) || 0;
  const cutoffEpoch = Number(evaluationCloseEpoch) - durationMs;
  if (!Number.isFinite(cutoffEpoch) || !Array.isArray(candles) || candles.length === 0) return [];

  // Candle histories are normalized in chronological order by every runtime
  // adapter. Binary search avoids re-filtering and sorting the full growing
  // history on every backtest bar.
  let low = 0;
  let high = candles.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    const epoch = getEpoch(candles[middle]);
    if (!Number.isFinite(epoch)) {
      return candles
        .filter((candle) => {
          const candidateEpoch = getEpoch(candle);
          return Number.isFinite(candidateEpoch) && candidateEpoch <= cutoffEpoch;
        })
        .sort((left, right) => getEpoch(left) - getEpoch(right))
        .slice(-maxBars);
    }
    if (epoch <= cutoffEpoch) low = middle + 1;
    else high = middle;
  }

  return candles.slice(Math.max(0, low - maxBars), low);
}

function alignSeries(length, calculated = []) {
  return Array(Math.max(0, length - calculated.length)).fill(null).concat(calculated);
}

function emaSeries(candles = [], period) {
  const closes = candles.map(getClose).filter(Number.isFinite);
  if (closes.length !== candles.length || closes.length < period) return [];
  return alignSeries(candles.length, indicatorService.ema(closes, period));
}

function atrSeries(candles = [], period) {
  if (candles.length < period + 1) return [];
  return alignSeries(candles.length, indicatorService.atr(candles, period));
}

function adxSeries(candles = [], period) {
  if (candles.length < (period * 2) + 1) return [];
  try {
    return alignSeries(candles.length, ADX.calculate({
      high: candles.map(getHigh),
      low: candles.map(getLow),
      close: candles.map(getClose),
      period,
    }));
  } catch (_) {
    return [];
  }
}

function getNewYorkTimeParts(value) {
  const epoch = value instanceof Date ? value.getTime() : Number(value);
  if (!Number.isFinite(epoch)) return null;
  const cached = newYorkTimePartsCache.get(epoch);
  if (cached) return cached;
  const lookup = {};
  for (const part of newYorkTimeFormatter.formatToParts(new Date(epoch))) {
    if (part.type !== 'literal') lookup[part.type] = part.value;
  }
  const year = Number(lookup.year);
  const month = Number(lookup.month);
  const day = Number(lookup.day);
  const hour = Number(lookup.hour);
  const minute = Number(lookup.minute);
  if (![year, month, day, hour, minute].every(Number.isFinite)) return null;
  const result = {
    year,
    month,
    day,
    hour,
    minute,
    minuteOfDay: (hour * 60) + minute,
    dayOfWeek: new Date(Date.UTC(year, month - 1, day)).getUTCDay(),
    dateKey: [year, String(month).padStart(2, '0'), String(day).padStart(2, '0')].join('-'),
  };
  if (newYorkTimePartsCache.size >= NEW_YORK_TIME_CACHE_LIMIT) newYorkTimePartsCache.clear();
  newYorkTimePartsCache.set(epoch, result);
  return result;
}

function getTimeZoneOffsetMs(date, timeZone) {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const lookup = {};
  for (const part of formatter.formatToParts(date)) {
    if (part.type !== 'literal') lookup[part.type] = part.value;
  }
  const asUtc = Date.UTC(
    Number(lookup.year),
    Number(lookup.month) - 1,
    Number(lookup.day),
    Number(lookup.hour),
    Number(lookup.minute),
    Number(lookup.second)
  );
  return asUtc - date.getTime();
}

function zonedTimeToUtcEpoch(parts, timeZone) {
  const guess = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute || 0, 0);
  const firstOffset = getTimeZoneOffsetMs(new Date(guess), timeZone);
  const firstEpoch = guess - firstOffset;
  const secondOffset = getTimeZoneOffsetMs(new Date(firstEpoch), timeZone);
  return guess - secondOffset;
}

function getWeeklyEiaBlackout(evaluationCloseEpoch, parameters) {
  if (!parameters.useWeeklyEiaBlackout) return { inBlackout: false };
  const ny = getNewYorkTimeParts(evaluationCloseEpoch);
  if (!ny || ny.dayOfWeek !== parameters.eiaDayOfWeek) return { inBlackout: false };
  const eventEpoch = zonedTimeToUtcEpoch({
    year: ny.year,
    month: ny.month,
    day: ny.day,
    hour: parameters.eiaHour,
    minute: parameters.eiaMinute,
  }, NEW_YORK_TIME_ZONE);
  const minutesFromEvent = (evaluationCloseEpoch - eventEpoch) / MS_PER_MINUTE;
  const inBlackout = minutesFromEvent >= -parameters.eiaBeforeMinutes
    && minutesFromEvent <= parameters.eiaAfterMinutes;
  return {
    inBlackout,
    eventEpoch,
    minutesFromEvent,
    eventTimeUtc: new Date(eventEpoch).toISOString(),
  };
}

function hasExternalNewsBlackout(context = {}) {
  return context.isNewsBlackout === true
    || context.newsBlackout === true
    || context.newsFilter?.isInBlackout === true
    || context.newsFilter?.isNewsBlackout === true;
}

function aggregateCandles(candles = [], bucketMs) {
  if (!bucketMs) return candles.slice();
  const buckets = new Map();
  candles.forEach((candle) => {
    const epoch = getEpoch(candle);
    const open = getOpen(candle);
    const high = getHigh(candle);
    const low = getLow(candle);
    const close = getClose(candle);
    if (![epoch, open, high, low, close].every(Number.isFinite)) return;
    const key = Math.floor(epoch / bucketMs) * bucketMs;
    const volume = getVolume(candle);
    const existing = buckets.get(key);
    if (!existing) {
      buckets.set(key, {
        time: new Date(key).toISOString(),
        open,
        high,
        low,
        close,
        volume,
        tickVolume: volume,
      });
      return;
    }
    existing.high = Math.max(existing.high, high);
    existing.low = Math.min(existing.low, low);
    existing.close = close;
    existing.volume += volume;
    existing.tickVolume += volume;
  });
  return [...buckets.entries()]
    .sort(([left], [right]) => left - right)
    .map(([, candle]) => candle);
}

function getTimeframes(context = {}, parameters = {}) {
  const configured = context.symbolCustom?.timeframes || context.timeframes || {};
  return {
    setup: String(configured.setupTimeframe || parameters.setupTimeframe || DEFAULTS.setupTimeframe).toLowerCase(),
    entry: String(configured.entryTimeframe || parameters.entryTimeframe || DEFAULTS.entryTimeframe).toLowerCase(),
    higher: String(configured.higherTimeframe || parameters.higherTimeframe || DEFAULTS.higherTimeframe).toLowerCase(),
  };
}

function buildWorkingCandles({ completedSetup, completedEntry, parameters }) {
  if (parameters.timeframeMode === 'M15_M5') {
    return {
      regimeCandles: aggregateCandles(completedSetup, getTimeframeDurationMs('1h')),
      triggerCandles: completedSetup,
      executionCandles: completedEntry,
      regimeTimeframe: '1h',
      triggerTimeframe: '15m',
      executionTimeframe: '5m',
    };
  }
  return {
    regimeCandles: completedSetup,
    triggerCandles: completedEntry,
    executionCandles: completedEntry,
    regimeTimeframe: '1h',
    triggerTimeframe: '15m',
    executionTimeframe: '15m',
  };
}

function countLosingTrades(trades = []) {
  return trades.filter((trade) => {
    const rMultiple = toNumber(trade.rMultiple, null);
    if (Number.isFinite(rMultiple)) return rMultiple < 0;
    return toNumber(trade.pnl, 0) < 0;
  }).length;
}

function countConsecutiveLosses(closedTrades = []) {
  let count = 0;
  for (let index = closedTrades.length - 1; index >= 0; index -= 1) {
    const trade = closedTrades[index];
    const rMultiple = toNumber(trade.rMultiple, null);
    const losing = Number.isFinite(rMultiple) ? rMultiple < 0 : toNumber(trade.pnl, 0) < 0;
    if (!losing) break;
    count += 1;
  }
  return count;
}

function calculateDailyRangeRatio(entryCandles = [], currentEpoch, parameters) {
  if (!Number.isFinite(currentEpoch) || entryCandles.length < 20) return null;
  const currentDay = Math.floor(currentEpoch / MS_PER_DAY);
  const daily = new Map();
  entryCandles.forEach((candle) => {
    const epoch = getEpoch(candle);
    const high = getHigh(candle);
    const low = getLow(candle);
    if (![epoch, high, low].every(Number.isFinite)) return;
    const key = Math.floor(epoch / MS_PER_DAY);
    const existing = daily.get(key) || { high, low };
    existing.high = Math.max(existing.high, high);
    existing.low = Math.min(existing.low, low);
    daily.set(key, existing);
  });
  const current = daily.get(currentDay);
  const priorRanges = [...daily.entries()]
    .filter(([key]) => key < currentDay)
    .slice(-parameters.dailyRangeLookbackDays)
    .map(([, day]) => day.high - day.low)
    .filter((range) => Number.isFinite(range) && range > 0);
  const averageRange = average(priorRanges);
  if (!current || !averageRange) return null;
  return (current.high - current.low) / averageRange;
}

function evaluateSpread(context = {}, currentBar = {}, atr, parameters) {
  if (!parameters.useSpreadFilter) return { passed: true, reasonCode: null, spreadPoints: null };
  const spreadPoints = toNumber(
    currentBar.spread
      ?? currentBar.spreadPoints
      ?? context.spread
      ?? context.market?.spread
      ?? context.marketData?.spread,
    null
  );
  if (!Number.isFinite(spreadPoints)) {
    return parameters.rejectIfSpreadUnavailable
      ? { passed: false, reasonCode: 'SPREAD_UNAVAILABLE', spreadPoints: null }
      : { passed: true, reasonCode: null, spreadPoints: null };
  }
  if (spreadPoints > parameters.spreadMaxPoints) {
    return { passed: false, reasonCode: 'SPREAD_TOO_WIDE_POINTS', spreadPoints };
  }
  const spreadPrice = spreadPoints * parameters.spreadPointSize;
  if (Number.isFinite(atr) && atr > 0 && spreadPrice > atr * parameters.spreadAtrMaxRatio) {
    return { passed: false, reasonCode: 'SPREAD_TOO_WIDE_ATR', spreadPoints };
  }
  return { passed: true, reasonCode: null, spreadPoints };
}

function buildRegimeState({ regimeCandles, entryCandles, currentEpoch, parameters, eia, externalNews, spread }) {
  if (eia?.inBlackout || externalNews) {
    return { state: 'EVENT', reasonCode: eia?.inBlackout ? 'EIA_BLACKOUT' : 'NEWS_BLACKOUT' };
  }

  const closes = regimeCandles.map(getClose);
  const ema = emaSeries(regimeCandles, parameters.regimeEmaPeriod);
  const atr = atrSeries(regimeCandles, parameters.atrPeriod);
  const adx = adxSeries(regimeCandles, parameters.adxPeriod);
  const latestEma = latestFinite(ema);
  const priorEma = ema[ema.length - 1 - parameters.trendSlopeLookbackBars];
  const latestAtr = latestFinite(atr);
  const latestAdx = latestFinite(adx.map((item) => item?.adx));
  const latestPdi = latestFinite(adx.map((item) => item?.pdi));
  const latestMdi = latestFinite(adx.map((item) => item?.mdi));
  const latestClose = latestFinite(closes);
  const atrAverage = average(atr.slice(-parameters.atrAverageLookbackBars));
  const atrRatio = Number.isFinite(latestAtr) && atrAverage ? latestAtr / atrAverage : null;
  const slopeAtr = Number.isFinite(latestEma) && Number.isFinite(priorEma) && Number.isFinite(latestAtr) && latestAtr > 0
    ? (latestEma - priorEma) / latestAtr
    : 0;

  const sameSideSlice = regimeCandles.slice(-parameters.sameSideBars);
  const sameSideEma = ema.slice(-parameters.sameSideBars);
  const closesAbove = sameSideSlice.length >= parameters.sameSideBars
    && sameSideSlice.every((candle, index) => Number.isFinite(sameSideEma[index]) && getClose(candle) > sameSideEma[index]);
  const closesBelow = sameSideSlice.length >= parameters.sameSideBars
    && sameSideSlice.every((candle, index) => Number.isFinite(sameSideEma[index]) && getClose(candle) < sameSideEma[index]);

  const dailyRangeRatio = calculateDailyRangeRatio(entryCandles, currentEpoch, parameters);
  const chaosReasons = [];
  if (spread && spread.passed === false) chaosReasons.push(spread.reasonCode);
  if (dailyRangeRatio != null && dailyRangeRatio > parameters.maxCurrentDayRangeToAverage) chaosReasons.push('DAILY_RANGE_EXTREME');
  if (atrRatio != null && atrRatio > parameters.maxAtrToAverage) chaosReasons.push('ATR_SPIKE');
  if (chaosReasons.length > 0) {
    return {
      state: 'CHAOS',
      reasonCode: chaosReasons[0],
      chaosReasons,
      adx: latestAdx,
      atr: latestAtr,
      atrRatio,
      dailyRangeRatio,
    };
  }

  const trendSide = slopeAtr > 0 ? 'BUY' : (slopeAtr < 0 ? 'SELL' : null);
  const trendAligned = trendSide === 'BUY' ? closesAbove && latestPdi >= latestMdi : closesBelow && latestMdi >= latestPdi;
  if (
    Number.isFinite(latestAdx)
    && latestAdx >= parameters.trendAdxThreshold
    && Math.abs(slopeAtr) >= parameters.minTrendSlopeAtr
    && trendAligned
  ) {
    return {
      state: 'TREND',
      trendSide,
      reasonCode: 'TREND_REGIME',
      adx: latestAdx,
      atr: latestAtr,
      atrRatio,
      dailyRangeRatio,
      slopeAtr,
      latestClose,
      latestEma,
    };
  }

  if (
    Number.isFinite(latestAdx)
    && latestAdx <= parameters.rangeAdxThreshold
    && Math.abs(slopeAtr) < parameters.minTrendSlopeAtr
    && (atrRatio == null || atrRatio <= 1)
  ) {
    return {
      state: 'RANGE',
      reasonCode: 'RANGE_REGIME',
      adx: latestAdx,
      atr: latestAtr,
      atrRatio,
      dailyRangeRatio,
      slopeAtr,
      latestClose,
      latestEma,
    };
  }

  return {
    state: 'NEUTRAL',
    reasonCode: 'NO_ACTIVE_REGIME',
    adx: latestAdx,
    atr: latestAtr,
    atrRatio,
    dailyRangeRatio,
    slopeAtr,
    latestClose,
    latestEma,
  };
}

function analyzeHigherTrend(higherCandles = [], parameters) {
  const required = parameters.higherSlowEmaPeriod + parameters.higherStructureLookbackBars + 5;
  if (higherCandles.length < required) {
    return { direction: null, reasonCode: 'INSUFFICIENT_HIGHER_TREND_BARS' };
  }
  const fast = emaSeries(higherCandles, parameters.higherFastEmaPeriod);
  const slow = emaSeries(higherCandles, parameters.higherSlowEmaPeriod);
  const latestFast = latestFinite(fast);
  const latestSlow = latestFinite(slow);
  const latestClose = getClose(higherCandles[higherCandles.length - 1]);
  const recent = higherCandles.slice(-parameters.higherStructureLookbackBars);
  const half = Math.max(2, Math.floor(recent.length / 2));
  const first = recent.slice(0, half);
  const second = recent.slice(half);
  const firstHigh = Math.max(...first.map(getHigh));
  const secondHigh = Math.max(...second.map(getHigh));
  const firstLow = Math.min(...first.map(getLow));
  const secondLow = Math.min(...second.map(getLow));
  const structureLow = Math.min(...recent.map(getLow));
  const structureHigh = Math.max(...recent.map(getHigh));

  if (
    [latestFast, latestSlow, latestClose, firstHigh, secondHigh, firstLow, secondLow].every(Number.isFinite)
    && latestClose > latestSlow
    && latestFast > latestSlow
    && secondHigh > firstHigh
    && secondLow > firstLow
  ) {
    return { direction: 'BUY', structureLow, structureHigh, latestFast, latestSlow, latestClose };
  }
  if (
    [latestFast, latestSlow, latestClose, firstHigh, secondHigh, firstLow, secondLow].every(Number.isFinite)
    && latestClose < latestSlow
    && latestFast < latestSlow
    && secondHigh < firstHigh
    && secondLow < firstLow
  ) {
    return { direction: 'SELL', structureLow, structureHigh, latestFast, latestSlow, latestClose };
  }
  return { direction: null, structureLow, structureHigh, latestFast, latestSlow, latestClose, reasonCode: 'HIGHER_TREND_NOT_ALIGNED' };
}

function calculateVolumeRelative(candles = [], lookbackBars) {
  if (candles.length < lookbackBars + 1) return { available: false, relativeVolume: null };
  const current = getVolume(candles[candles.length - 1]);
  const previous = candles.slice(-(lookbackBars + 1), -1).map(getVolume).filter((value) => value > 0);
  const avgVolume = average(previous);
  if (!avgVolume || !(current > 0)) return { available: false, relativeVolume: null };
  return { available: true, relativeVolume: current / avgVolume, currentVolume: current, averageVolume: avgVolume };
}

function buildExitPlan(parameters) {
  return {
    breakeven: {
      enabled: true,
      triggerAtrMultiple: parameters.breakevenTriggerAtr,
      includeSpreadCompensation: true,
      extraBufferPips: 0,
    },
    trailing: {
      enabled: true,
      startAtrMultiple: parameters.trailingStartAtr,
      distanceAtrMultiple: parameters.trailingDistanceAtr,
      mode: ['atr', 'structure', 'chandelier'].includes(parameters.trailingMode) ? parameters.trailingMode : 'structure',
    },
    partials: [{
      atProfitAtr: parameters.partialAtAtr,
      closeFraction: parameters.partialCloseFraction,
      label: 'tp1_atr_partial',
    }],
    timeExit: parameters.maxMinutesInTrade > 0
      ? { maxHoldMinutes: parameters.maxMinutesInTrade, reason: 'XTIUSD_MAX_HOLD_TIME' }
      : null,
    adaptiveEvaluator: null,
  };
}

function buildSignal({ side, moduleName, score, entryPrice, sl, tp, atr, parameters, marketState, details = {} }) {
  const confidence = round(score / 100, 4);
  return {
    signal: side,
    status: 'TRIGGERED',
    confidence,
    marketQualityScore: round(score, 2),
    marketQualityThreshold: parameters.minSignalScore,
    sl: round(sl, 5),
    tp: round(tp, 5),
    strategyName: 'XTIUSD Oil Regime Combo V2',
    moduleName,
    reason: `XTIUSD Oil Regime Combo V2 ${moduleName} ${side} in ${marketState.state}`,
    effectiveExitPlan: buildExitPlan(parameters),
    indicatorsSnapshot: {
      atr: round(atr, 5),
      adx: round(marketState.adx, 2),
      atrRatio: round(marketState.atrRatio, 4),
    },
    metadata: {
      source: 'symbolCustom',
      strategyName: 'XTIUSD Oil Regime Combo V2',
      moduleName,
      setupType: CANDIDATE_PRESET,
      timeframeMode: parameters.timeframeMode,
      marketState: marketState.state,
      marketStateReason: marketState.reasonCode,
      confidence,
      score: round(score, 2),
      atr: round(atr, 5),
      ...details,
    },
  };
}

function buildNone(reason, reasonCode = 'NO_SIGNAL', metadata = {}) {
  return {
    signal: 'NONE',
    status: metadata.status || 'FILTERED',
    reason,
    reasonCode,
    metadata,
  };
}

function evaluateTrendPullback({
  higherCandles,
  triggerCandles,
  currentBar,
  parameters,
  marketState,
}) {
  const higherTrend = analyzeHigherTrend(higherCandles, parameters);
  if (!higherTrend.direction) return null;
  if (marketState.trendSide && marketState.trendSide !== higherTrend.direction) return null;
  if (higherTrend.direction === 'BUY' && !parameters.enableBuy) return null;
  if (higherTrend.direction === 'SELL' && !parameters.enableSell) return null;

  const needed = Math.max(
    parameters.entrySlowEmaPeriod + parameters.pullbackLookbackBars + 5,
    parameters.atrPeriod + parameters.atrAverageLookbackBars + 2
  );
  if (triggerCandles.length < needed) return null;

  const fast = emaSeries(triggerCandles, parameters.entryFastEmaPeriod);
  const slow = emaSeries(triggerCandles, parameters.entrySlowEmaPeriod);
  const atrValues = atrSeries(triggerCandles, parameters.atrPeriod);
  const latestFast = latestFinite(fast);
  const previousFast = fast[fast.length - 2];
  const latestSlow = latestFinite(slow);
  const atr = latestFinite(atrValues);
  const averageAtr = average(atrValues.slice(-parameters.atrAverageLookbackBars));
  const currentTrigger = triggerCandles[triggerCandles.length - 1];
  const previousTrigger = triggerCandles[triggerCandles.length - 2];
  const triggerClose = getClose(currentTrigger);
  const previousClose = getClose(previousTrigger);
  const entryPrice = getClose(currentBar);
  if (![latestFast, previousFast, latestSlow, atr, averageAtr, triggerClose, previousClose, entryPrice].every(Number.isFinite)) {
    return null;
  }
  if (atr < averageAtr * parameters.minAtrVsAverage) return null;

  const side = higherTrend.direction;
  const pullbackWindow = triggerCandles.slice(-parameters.pullbackLookbackBars);
  const fastWindow = fast.slice(-parameters.pullbackLookbackBars);
  const slowWindow = slow.slice(-parameters.pullbackLookbackBars);
  const tolerance = atr * parameters.pullbackTouchToleranceAtr;
  const buffer = atr * parameters.structureBufferAtr;

  const touched = pullbackWindow.some((candle, index) => {
    const fastValue = fastWindow[index];
    const slowValue = slowWindow[index];
    if (![fastValue, slowValue].every(Number.isFinite)) return false;
    if (side === 'BUY') return getLow(candle) <= Math.max(fastValue, slowValue) + tolerance;
    return getHigh(candle) >= Math.min(fastValue, slowValue) - tolerance;
  });
  if (!touched) return null;

  const reclaimed = side === 'BUY'
    ? previousClose <= previousFast && triggerClose > latestFast
    : previousClose >= previousFast && triggerClose < latestFast;
  const directionalClose = side === 'BUY'
    ? triggerClose > getHigh(previousTrigger)
    : triggerClose < getLow(previousTrigger);
  if (!reclaimed && !directionalClose) return null;

  const pullbackLow = Math.min(...pullbackWindow.map(getLow));
  const pullbackHigh = Math.max(...pullbackWindow.map(getHigh));
  if (side === 'BUY' && pullbackLow <= higherTrend.structureLow - buffer) return null;
  if (side === 'SELL' && pullbackHigh >= higherTrend.structureHigh + buffer) return null;

  const sl = side === 'BUY'
    ? Math.min(pullbackLow - buffer, entryPrice - (parameters.minSlAtr * atr))
    : Math.max(pullbackHigh + buffer, entryPrice + (parameters.minSlAtr * atr));
  const risk = Math.abs(entryPrice - sl);
  if (!(risk > 0)) return null;
  const tp = side === 'BUY'
    ? entryPrice + (risk * parameters.trendRiskReward)
    : entryPrice - (risk * parameters.trendRiskReward);

  const trendScore = Number.isFinite(marketState.adx)
    ? clamp((marketState.adx - parameters.trendAdxThreshold) * 0.8, 0, 14)
    : 0;
  const atrScore = clamp(((atr / averageAtr) - parameters.minAtrVsAverage) * 12, 0, 8);
  const reclaimScore = reclaimed ? 8 : 4;
  const score = clamp(66 + trendScore + atrScore + reclaimScore, 0, 96);

  return buildSignal({
    side,
    moduleName: 'H4_M15_TREND_PULLBACK',
    score,
    entryPrice,
    sl,
    tp,
    atr,
    parameters,
    marketState,
    details: {
      higherTrend: side,
      triggerClose: round(triggerClose, 5),
      emaFast: round(latestFast, 5),
      emaSlow: round(latestSlow, 5),
      pullbackLow: round(pullbackLow, 5),
      pullbackHigh: round(pullbackHigh, 5),
      reclaimed,
      directionalClose,
    },
  });
}

function evaluateOpeningRangeBreakout({
  executionCandles,
  currentBar,
  evaluationCloseEpoch,
  executionTimeframe,
  parameters,
  marketState,
}) {
  const entryDurationMs = getTimeframeDurationMs(executionTimeframe) || getTimeframeDurationMs(parameters.entryTimeframe);
  if (!entryDurationMs || executionCandles.length < parameters.volumeLookbackBars + parameters.openingRangeMinBars + 2) {
    return null;
  }
  const ny = getNewYorkTimeParts(evaluationCloseEpoch - 1);
  if (!ny) return null;
  const openEpoch = zonedTimeToUtcEpoch({
    year: ny.year,
    month: ny.month,
    day: ny.day,
    hour: parameters.nyOpenHour,
    minute: parameters.nyOpenMinute,
  }, NEW_YORK_TIME_ZONE);
  const rangeEndEpoch = openEpoch + (parameters.openingRangeMinutes * MS_PER_MINUTE);
  const latestEpoch = getEpoch(executionCandles[executionCandles.length - 1]);
  if (!Number.isFinite(latestEpoch)) return null;
  if (evaluationCloseEpoch <= rangeEndEpoch) return null;
  if (evaluationCloseEpoch > rangeEndEpoch + (parameters.maxOpeningBreakoutAgeMinutes * MS_PER_MINUTE)) return null;

  const rangeCandles = executionCandles.filter((candle) => {
    const epoch = getEpoch(candle);
    return Number.isFinite(epoch) && epoch >= openEpoch && epoch < rangeEndEpoch;
  });
  if (rangeCandles.length < parameters.openingRangeMinBars) return null;

  const orHigh = Math.max(...rangeCandles.map(getHigh));
  const orLow = Math.min(...rangeCandles.map(getLow));
  const orMid = (orHigh + orLow) / 2;
  const orRange = orHigh - orLow;
  const atrValues = atrSeries(executionCandles, parameters.atrPeriod);
  const atr = latestFinite(atrValues);
  if (![orHigh, orLow, orRange, atr].every(Number.isFinite) || !(orRange > 0) || !(atr > 0)) return null;
  const rangeAtr = orRange / atr;
  if (rangeAtr < parameters.openingRangeMinAtr || rangeAtr > parameters.openingRangeMaxAtr) return null;

  const current = executionCandles[executionCandles.length - 1];
  const previous = executionCandles[executionCandles.length - 2];
  const open = getOpen(current);
  const close = getClose(current);
  const high = getHigh(current);
  const low = getLow(current);
  const previousClose = getClose(previous);
  if (![open, close, high, low, previousClose].every(Number.isFinite)) return null;
  const candleRange = high - low;
  const bodyRatio = candleRange > 0 ? Math.abs(close - open) / candleRange : 0;
  if (bodyRatio < parameters.breakoutBodyRatio) return null;

  const volume = calculateVolumeRelative(executionCandles, parameters.volumeLookbackBars);
  if (!volume.available && parameters.rejectIfVolumeUnavailable) return null;
  if (volume.available && volume.relativeVolume < parameters.minRelativeVolume) return null;

  let side = null;
  if (close > orHigh && previousClose <= orHigh && close > open) side = 'BUY';
  if (close < orLow && previousClose >= orLow && close < open) side = 'SELL';
  if (!side) return null;
  if (side === 'BUY' && !parameters.enableBuy) return null;
  if (side === 'SELL' && !parameters.enableSell) return null;
  if (marketState.trendSide && marketState.trendSide !== side) return null;

  const entryPrice = getClose(currentBar);
  if (!Number.isFinite(entryPrice)) return null;
  const sl = side === 'BUY'
    ? Math.min(orMid, entryPrice - atr)
    : Math.max(orMid, entryPrice + atr);
  const risk = Math.abs(entryPrice - sl);
  if (!(risk > 0)) return null;
  const tp = side === 'BUY'
    ? entryPrice + (risk * parameters.openingRangeRiskReward)
    : entryPrice - (risk * parameters.openingRangeRiskReward);
  const volumeScore = volume.available ? clamp((volume.relativeVolume - parameters.minRelativeVolume) * 8, 0, 10) : 0;
  const bodyScore = clamp((bodyRatio - parameters.breakoutBodyRatio) * 30, 0, 10);
  const rangeScore = 1 - Math.abs(rangeAtr - ((parameters.openingRangeMinAtr + parameters.openingRangeMaxAtr) / 2));
  const score = clamp(68 + volumeScore + bodyScore + clamp(rangeScore * 6, 0, 6), 0, 95);

  return buildSignal({
    side,
    moduleName: 'NY_OPENING_RANGE_BREAKOUT',
    score,
    entryPrice,
    sl,
    tp,
    atr,
    parameters,
    marketState,
    details: {
      orHigh: round(orHigh, 5),
      orLow: round(orLow, 5),
      orRange: round(orRange, 5),
      rangeAtr: round(rangeAtr, 4),
      bodyRatio: round(bodyRatio, 4),
      relativeVolume: round(volume.relativeVolume, 4),
      nyDateKey: ny.dateKey,
      openingRangeStartUtc: new Date(openEpoch).toISOString(),
      openingRangeEndUtc: new Date(rangeEndEpoch).toISOString(),
    },
  });
}

function evaluateEntryGate(context = {}, parameters = {}, currentEpoch) {
  const currentUtcHour = Number.isInteger(context.currentUtcHour)
    ? context.currentUtcHour
    : new Date(currentEpoch).getUTCHours();
  if (parameters.allowedUtcHours.length > 0 && !parameters.allowedUtcHours.includes(currentUtcHour)) {
    return { allowed: false, reasonCode: 'UTC_HOUR_NOT_ALLOWED' };
  }
  if (parameters.blockedUtcHours.includes(currentUtcHour)) {
    return { allowed: false, reasonCode: 'UTC_HOUR_BLOCKED' };
  }
  const todayTrades = Array.isArray(context.todayTrades) ? context.todayTrades.length : 0;
  if (parameters.maxDailyTrades > 0 && todayTrades >= parameters.maxDailyTrades) {
    return { allowed: false, reasonCode: 'MAX_DAILY_TRADES' };
  }
  const todayLosses = countLosingTrades(Array.isArray(context.todayClosedTrades) ? context.todayClosedTrades : []);
  if (parameters.maxDailyLosses > 0 && todayLosses >= parameters.maxDailyLosses) {
    return { allowed: false, reasonCode: 'MAX_DAILY_LOSSES' };
  }
  const barsSinceLastExit = toNumber(context.barsSinceLastExit, null);
  if (Number.isFinite(barsSinceLastExit) && barsSinceLastExit < parameters.cooldownBarsAfterAnyExit) {
    return { allowed: false, reasonCode: 'COOLDOWN_AFTER_EXIT' };
  }
  const lastClosedTrade = context.lastClosedTrade || null;
  if (
    lastClosedTrade
    && String(lastClosedTrade.exitReason || '').toUpperCase().includes('SL')
    && Number.isFinite(barsSinceLastExit)
    && barsSinceLastExit < parameters.cooldownBarsAfterSL
  ) {
    return { allowed: false, reasonCode: 'COOLDOWN_AFTER_SL' };
  }
  const consecutiveLosses = countConsecutiveLosses(Array.isArray(context.closedTrades) ? context.closedTrades : []);
  if (parameters.maxConsecutiveLosses > 0 && consecutiveLosses >= parameters.maxConsecutiveLosses) {
    const exitEpoch = getEpoch(lastClosedTrade?.exitTime);
    const elapsedMinutes = Number.isFinite(exitEpoch) ? (currentEpoch - exitEpoch) / MS_PER_MINUTE : null;
    if (elapsedMinutes == null || elapsedMinutes < parameters.lossStreakCooldownMinutes) {
      return { allowed: false, reasonCode: 'LOSS_STREAK_COOLDOWN' };
    }
  }
  return { allowed: true, reasonCode: null, consecutiveLosses };
}

function evaluateOpenPositionExit(context = {}, parameters = {}, currentEpoch) {
  const position = context.openPosition;
  if (!position) return null;
  const entryEpoch = getEpoch(position.entryTime || position.openedAt);
  if (Number.isFinite(entryEpoch) && parameters.maxMinutesInTrade > 0) {
    const elapsedMinutes = (currentEpoch - entryEpoch) / MS_PER_MINUTE;
    if (elapsedMinutes >= parameters.maxMinutesInTrade) {
      return {
        signal: 'CLOSE',
        status: 'TRIGGERED',
        reason: 'XTIUSD Oil Regime Combo V2 max hold minutes reached',
        reasonCode: 'MAX_HOLD_TIME',
        metadata: {
          setupType: CANDIDATE_PRESET,
          moduleName: 'TRADE_MANAGEMENT',
          elapsedMinutes: round(elapsedMinutes, 2),
        },
      };
    }
  }
  const currentIndex = toInteger(context.currentIndex, null);
  const entryIndex = toInteger(position.entryIndex, null);
  if (
    Number.isInteger(currentIndex)
    && Number.isInteger(entryIndex)
    && parameters.maxBarsInTrade > 0
    && currentIndex - entryIndex >= parameters.maxBarsInTrade
  ) {
    return {
      signal: 'CLOSE',
      status: 'TRIGGERED',
      reason: 'XTIUSD Oil Regime Combo V2 max hold bars reached',
      reasonCode: 'MAX_HOLD_BARS',
      metadata: {
        setupType: CANDIDATE_PRESET,
        moduleName: 'TRADE_MANAGEMENT',
        elapsedBars: currentIndex - entryIndex,
      },
    };
  }
  return {
    signal: 'NONE',
    status: 'OPEN_POSITION',
    reason: 'Open position is managed by protective levels and exit plan',
    reasonCode: 'OPEN_POSITION_MANAGEMENT',
    metadata: { setupType: CANDIDATE_PRESET },
  };
}

class XtiusdOilRegimeComboV2 extends BaseSymbolCustom {
  constructor() {
    super({
      name: XTIUSD_OIL_REGIME_COMBO_V2,
      symbol: 'XTIUSD',
      description: 'WTI/XTIUSD regime-switching draft using H4 trend, M15/M5 execution, NY opening range, and EIA blackout filters.',
    });
    this.version = XTIUSD_OIL_REGIME_COMBO_V2_VERSION;
    this.runtimeScopes = ['backtest', 'paper'];
    this.candidatePreset = CANDIDATE_PRESET;
  }

  getDefaultParameterSchema() {
    return cloneValue(DEFAULT_PARAMETER_SCHEMA);
  }

  getDefaultParameters() {
    return cloneValue(DEFAULTS);
  }

  analyze(context = {}) {
    const parameters = normalizeParameters(context.parameters || {});
    const runtimeScope = String(context.runtimeScope || context.scope || '').toLowerCase();
    if (runtimeScope === 'live') {
      return buildNone('XTIUSD Oil Regime Combo V2 is draft/backtest-paper only', 'SYMBOL_CUSTOM_LIVE_NOT_SUPPORTED');
    }
    if (!parameters.enabled) {
      return buildNone('XTIUSD Oil Regime Combo V2 disabled', 'STRATEGY_DISABLED');
    }

    const currentBar = context.currentBar || null;
    const currentEpoch = getEpoch(currentBar);
    if (!currentBar || !Number.isFinite(currentEpoch)) {
      return buildNone('Missing current bar for XTIUSD Oil Regime Combo V2', 'CURRENT_BAR_REQUIRED');
    }
    const timeframes = getTimeframes(context, parameters);
    const entryDurationMs = getTimeframeDurationMs(timeframes.entry);
    if (!entryDurationMs) {
      return buildNone('Unsupported entry timeframe for XTIUSD Oil Regime Combo V2', 'UNSUPPORTED_ENTRY_TIMEFRAME');
    }
    const evaluationCloseEpoch = currentEpoch + entryDurationMs;

    const openExit = evaluateOpenPositionExit(context, parameters, evaluationCloseEpoch);
    if (openExit && openExit.signal === 'CLOSE') return openExit;
    if (context.openPosition) return openExit;

    const eia = getWeeklyEiaBlackout(evaluationCloseEpoch, parameters);
    const externalNews = parameters.blockNewsWindow && hasExternalNewsBlackout(context);
    if (eia.inBlackout) {
      return buildNone('EIA weekly crude inventory blackout is active', 'EIA_BLACKOUT', {
        status: 'FILTERED',
        setupType: CANDIDATE_PRESET,
        eventTimeUtc: eia.eventTimeUtc,
        minutesFromEvent: round(eia.minutesFromEvent, 2),
      });
    }
    if (externalNews) {
      return buildNone('External news blackout is active', 'NEWS_BLACKOUT', { setupType: CANDIDATE_PRESET });
    }

    const completedSetup = filterCompletedCandles(getCandles(context, 'setup'), evaluationCloseEpoch, timeframes.setup);
    const completedEntry = filterCompletedCandles(getCandles(context, 'entry'), evaluationCloseEpoch, timeframes.entry);
    const completedHigher = filterCompletedCandles(getCandles(context, 'higher'), evaluationCloseEpoch, timeframes.higher);
    if (completedEntry.length < 40 || completedSetup.length < 40 || completedHigher.length < 40) {
      return buildNone('Insufficient candles for XTIUSD Oil Regime Combo V2', 'INSUFFICIENT_CANDLES', {
        setupBars: completedSetup.length,
        entryBars: completedEntry.length,
        higherBars: completedHigher.length,
      });
    }

    const working = buildWorkingCandles({ completedSetup, completedEntry, parameters });
    const gate = evaluateEntryGate(context, parameters, evaluationCloseEpoch);
    parameters._consecutiveLosses = gate.consecutiveLosses || countConsecutiveLosses(context.closedTrades || []);

    const entryAtr = latestFinite(atrSeries(working.executionCandles, parameters.atrPeriod));
    const spread = evaluateSpread(context, currentBar, entryAtr, parameters);
    const marketState = buildRegimeState({
      regimeCandles: working.regimeCandles,
      entryCandles: working.executionCandles,
      currentEpoch: evaluationCloseEpoch,
      parameters,
      eia,
      externalNews,
      spread,
    });

    if (!gate.allowed) {
      return buildNone(`Entry gate blocked: ${gate.reasonCode}`, gate.reasonCode, {
        setupType: CANDIDATE_PRESET,
        marketState: marketState.state,
      });
    }
    if (marketState.state === 'CHAOS') {
      return buildNone(`CHAOS regime blocked: ${marketState.reasonCode}`, marketState.reasonCode, {
        setupType: CANDIDATE_PRESET,
        marketState: marketState.state,
        chaosReasons: marketState.chaosReasons,
      });
    }
    if (marketState.state === 'EVENT') {
      return buildNone(`EVENT regime blocked: ${marketState.reasonCode}`, marketState.reasonCode, {
        setupType: CANDIDATE_PRESET,
        marketState: marketState.state,
      });
    }

    const allowTrendModules = marketState.state === 'TREND'
      || (marketState.state === 'NEUTRAL' && parameters.allowOpeningRangeInNeutral);
    if (!allowTrendModules) {
      return buildNone(`No active XTIUSD module for ${marketState.state} regime`, 'REGIME_NOT_ENABLED', {
        setupType: CANDIDATE_PRESET,
        marketState: marketState.state,
        marketStateReason: marketState.reasonCode,
        adx: round(marketState.adx, 2),
        slopeAtr: round(marketState.slopeAtr, 4),
      });
    }

    const candidates = [];
    if (parameters.enableTrendPullback && marketState.state === 'TREND') {
      const trendSignal = evaluateTrendPullback({
        higherCandles: completedHigher,
        triggerCandles: working.triggerCandles,
        currentBar,
        parameters,
        marketState,
      });
      if (trendSignal) candidates.push(trendSignal);
    }
    if (parameters.enableNyOpeningRangeBreakout) {
      const breakoutSignal = evaluateOpeningRangeBreakout({
        executionCandles: working.executionCandles,
        currentBar,
        evaluationCloseEpoch,
        executionTimeframe: working.executionTimeframe,
        parameters,
        marketState,
      });
      if (breakoutSignal) candidates.push(breakoutSignal);
    }

    if (candidates.length === 0) {
      return buildNone('XTIUSD Oil Regime Combo V2 found no qualified setup', 'NO_QUALIFIED_SETUP', {
        setupType: CANDIDATE_PRESET,
        marketState: marketState.state,
        marketStateReason: marketState.reasonCode,
      });
    }
    const best = candidates.sort((left, right) => (right.marketQualityScore || 0) - (left.marketQualityScore || 0))[0];
    if ((best.marketQualityScore || 0) < parameters.minSignalScore) {
      return buildNone('XTIUSD signal score below threshold', 'SIGNAL_SCORE_BELOW_THRESHOLD', {
        setupType: CANDIDATE_PRESET,
        marketState: marketState.state,
        score: best.marketQualityScore,
        threshold: parameters.minSignalScore,
        rejectedModule: best.moduleName,
      });
    }
    return best;
  }
}

module.exports = XtiusdOilRegimeComboV2;
module.exports.filterCompletedCandles = filterCompletedCandles;
module.exports.XTIUSD_OIL_REGIME_COMBO_V2 = XTIUSD_OIL_REGIME_COMBO_V2;
module.exports.XTIUSD_OIL_REGIME_COMBO_V2_VERSION = XTIUSD_OIL_REGIME_COMBO_V2_VERSION;
module.exports.CANDIDATE_PRESET = CANDIDATE_PRESET;
