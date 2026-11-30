const BaseSymbolCustom = require('../BaseSymbolCustom');

const NAS100_PROBABILITY_MOMENTUM_SCALPER_V1 = 'NAS100_PROBABILITY_MOMENTUM_SCALPER_V1';
const NAS100_PROBABILITY_MOMENTUM_SCALPER_V1_VERSION = 1;
const CANDIDATE_PRESET = 'nas100_probability_momentum_scalper_v1';
const LIVE_BLOCKED_REASON = 'NAS100_PROBABILITY_MOMENTUM_SCALPER_V1 live analysis requires explicit SymbolCustom live readiness';

const DEFAULTS = Object.freeze({
  enabled: true,
  symbol: 'NAS100',
  setupTimeframe: '5m',
  entryTimeframe: '1m',
  higherTimeframe: '15m',
  macroTimeframe: '1h',
  enableBuy: true,
  enableSell: true,
  enableTrendPullback: true,
  enableSweepReversal: false,
  enableSweepBuy: true,
  enableSweepSell: false,
  blockedSweepLevelTypes: ['ROUND_NUMBER_HIGH'],
  allowedEntryUtcHours: [7, 8, 9, 10, 11, 13, 14, 15],
  maxTrendSeparationByUtcHour: { 9: 0.75 },
  blockedBuyUtcHours: [8, 11],
  blockedSellUtcHours: [14],
  blockedWickTurnBuyUtcHours: [],
  blockedWickTurnSellUtcHours: [],
  requireStrongTurnBuyUtcHours: [],
  requireStrongTurnSellUtcHours: [],
  entrySessionRangesUtc: [[7, 16]],
  blockedUtcMinuteWindows: [[805, 825], [865, 885]],
  rejectIfSessionUnavailable: false,
  blockNewsWindow: true,
  lookaheadMinutes: 30,
  minTrendProbability: 0.62,
  minSweepProbability: 0.64,
  minTrendProbabilityEdge: 0.08,
  minSweepProbabilityEdge: 0.1,
  minCostAdjustedProbability: 0.57,
  costProbabilityBuffer: 0.03,
  exitProbabilityFloor: 0.5,
  exitProbabilityEdge: 0.12,
  atrPeriod: 14,
  shortAtrPeriod: 5,
  longAtrPeriod: 60,
  minAtrPoints: 8,
  minAtrRatio: 0.45,
  maxAtrRatio: 2.2,
  maxAtrSpikeRatio: 2.3,
  tpAtrMultiplier: 0.65,
  slAtrMultiplier: 0.6,
  buyTpAtrMultiplier: 0,
  buySlAtrMultiplier: 0,
  sellTpAtrMultiplier: 0,
  sellSlAtrMultiplier: 0,
  minTpPoints: 12,
  maxTpPoints: 45,
  minSlPoints: 12,
  maxSlPoints: 45,
  minRiskReward: 0.85,
  maxRiskReward: 1.25,
  setupFastEmaPeriod: 20,
  setupSlowEmaPeriod: 50,
  higherFastEmaPeriod: 20,
  higherSlowEmaPeriod: 50,
  macroFastEmaPeriod: 20,
  macroSlowEmaPeriod: 50,
  entryFastEmaPeriod: 20,
  trendSlopeLookbackBars: 4,
  minSetupTrendSeparationAtr: 0.14,
  minHigherTrendSeparationAtr: 0.1,
  minTrendSlopeAtr: 0.025,
  strongTrendSeparationAtr: 0.75,
  vwapAnchorUtcHour: 0,
  minVwapBars: 20,
  allowVwapWithoutVolume: true,
  structureLookbackBars: 18,
  pullbackLookbackBars: 10,
  minPullbackDepthAtr: 0.12,
  maxPullbackDepthAtr: 1.35,
  emaPullbackToleranceAtr: 0.35,
  structureBreakBufferAtr: 0.12,
  minTurnBodyToRangeRatio: 0.22,
  minTurnCloseLocation: 0.56,
  minTurnWickRatio: 0.18,
  directionalCloseLookbackBars: 5,
  minDirectionalCloseRatio: 0.42,
  liquidityLookbackBars: 180,
  sweepLookbackBars: 3,
  reclaimMaxBars: 3,
  sweepBufferAtr: 0.04,
  minSweepWickRatio: 0.32,
  maxPostSweepDistanceAtr: 0.9,
  roundNumberStepPoints: 50,
  roundNumberToleranceAtr: 0.12,
  asiaStartUtcHour: 0,
  asiaEndUtcHour: 7,
  nyOpenRangeMinutes: 30,
  blockStrongContinuationAgainstSweep: true,
  useSpreadFilter: true,
  spreadMaxPoints: 45,
  spreadPointSize: 0.1,
  spreadAtrMaxRatio: 0.16,
  spreadAverageLookbackBars: 30,
  maxSpreadAverageMultiple: 1.6,
  rejectIfSpreadUnavailable: false,
  cooldownBarsAfterAnyExit: 3,
  cooldownBarsAfterSL: 15,
  maxDailyTrades: 10,
  maxDailyLosses: 2,
  maxConsecutiveLosses: 3,
  lossStreakCooldownBars: 30,
  maxBarsInTrade: 45,
  maxMinutesInTrade: 45,
  breakevenAtTpProgress: 0.65,
  minSignalScore: 70,
  debugSignal: true,
});

const NUMERIC_META = Object.freeze({
  lookaheadMinutes: [10, 45, 5],
  minTrendProbability: [0.5, 0.9, 0.01],
  minSweepProbability: [0.5, 0.9, 0.01],
  minTrendProbabilityEdge: [0, 0.4, 0.01],
  minSweepProbabilityEdge: [0, 0.4, 0.01],
  minCostAdjustedProbability: [0.5, 0.85, 0.01],
  costProbabilityBuffer: [0, 0.2, 0.01],
  exitProbabilityFloor: [0.3, 0.75, 0.01],
  exitProbabilityEdge: [0.05, 0.35, 0.01],
  atrPeriod: [5, 40, 1],
  shortAtrPeriod: [3, 20, 1],
  longAtrPeriod: [30, 160, 5],
  minAtrPoints: [0, 60, 1],
  minAtrRatio: [0.1, 2, 0.05],
  maxAtrRatio: [0.5, 5, 0.05],
  maxAtrSpikeRatio: [1, 6, 0.1],
  tpAtrMultiplier: [0.2, 1.5, 0.05],
  slAtrMultiplier: [0.2, 1.5, 0.05],
  buyTpAtrMultiplier: [0, 1.5, 0.05],
  buySlAtrMultiplier: [0, 1.5, 0.05],
  sellTpAtrMultiplier: [0, 1.5, 0.05],
  sellSlAtrMultiplier: [0, 1.5, 0.05],
  minTpPoints: [1, 80, 1],
  maxTpPoints: [1, 120, 1],
  minSlPoints: [1, 80, 1],
  maxSlPoints: [1, 120, 1],
  minRiskReward: [0.5, 2, 0.05],
  maxRiskReward: [0.5, 3, 0.05],
  setupFastEmaPeriod: [5, 80, 1],
  setupSlowEmaPeriod: [20, 160, 5],
  higherFastEmaPeriod: [5, 80, 1],
  higherSlowEmaPeriod: [20, 160, 5],
  macroFastEmaPeriod: [5, 80, 1],
  macroSlowEmaPeriod: [20, 160, 5],
  entryFastEmaPeriod: [5, 80, 1],
  trendSlopeLookbackBars: [1, 20, 1],
  minSetupTrendSeparationAtr: [0, 2, 0.02],
  minHigherTrendSeparationAtr: [0, 2, 0.02],
  minTrendSlopeAtr: [0, 1, 0.005],
  strongTrendSeparationAtr: [0.1, 3, 0.05],
  vwapAnchorUtcHour: [0, 23, 1],
  minVwapBars: [3, 160, 1],
  structureLookbackBars: [5, 80, 1],
  pullbackLookbackBars: [3, 40, 1],
  minPullbackDepthAtr: [0, 2, 0.05],
  maxPullbackDepthAtr: [0.2, 4, 0.05],
  emaPullbackToleranceAtr: [0, 2, 0.05],
  structureBreakBufferAtr: [0, 1, 0.02],
  minTurnBodyToRangeRatio: [0, 1, 0.01],
  minTurnCloseLocation: [0.5, 0.95, 0.01],
  minTurnWickRatio: [0, 1, 0.01],
  directionalCloseLookbackBars: [2, 20, 1],
  minDirectionalCloseRatio: [0, 1, 0.01],
  liquidityLookbackBars: [30, 500, 5],
  sweepLookbackBars: [1, 12, 1],
  reclaimMaxBars: [1, 10, 1],
  sweepBufferAtr: [0, 0.5, 0.01],
  minSweepWickRatio: [0, 1, 0.01],
  maxPostSweepDistanceAtr: [0.1, 4, 0.05],
  roundNumberStepPoints: [1, 500, 1],
  roundNumberToleranceAtr: [0, 1, 0.01],
  asiaStartUtcHour: [0, 23, 1],
  asiaEndUtcHour: [0, 23, 1],
  nyOpenRangeMinutes: [5, 120, 5],
  spreadMaxPoints: [0, 300, 1],
  spreadPointSize: [0.00001, 10, 0.00001],
  spreadAtrMaxRatio: [0.005, 0.5, 0.005],
  spreadAverageLookbackBars: [3, 160, 1],
  maxSpreadAverageMultiple: [1, 5, 0.1],
  cooldownBarsAfterAnyExit: [0, 120, 1],
  cooldownBarsAfterSL: [0, 240, 1],
  maxDailyTrades: [0, 40, 1],
  maxDailyLosses: [0, 12, 1],
  maxConsecutiveLosses: [0, 12, 1],
  lossStreakCooldownBars: [0, 240, 1],
  maxBarsInTrade: [5, 180, 1],
  maxMinutesInTrade: [10, 180, 5],
  breakevenAtTpProgress: [0.5, 1, 0.01],
  minSignalScore: [40, 100, 1],
});

const INTEGER_FIELDS = new Set([
  'lookaheadMinutes',
  'atrPeriod',
  'shortAtrPeriod',
  'longAtrPeriod',
  'setupFastEmaPeriod',
  'setupSlowEmaPeriod',
  'higherFastEmaPeriod',
  'higherSlowEmaPeriod',
  'macroFastEmaPeriod',
  'macroSlowEmaPeriod',
  'entryFastEmaPeriod',
  'trendSlopeLookbackBars',
  'vwapAnchorUtcHour',
  'minVwapBars',
  'structureLookbackBars',
  'pullbackLookbackBars',
  'directionalCloseLookbackBars',
  'liquidityLookbackBars',
  'sweepLookbackBars',
  'reclaimMaxBars',
  'asiaStartUtcHour',
  'asiaEndUtcHour',
  'nyOpenRangeMinutes',
  'spreadAverageLookbackBars',
  'cooldownBarsAfterAnyExit',
  'cooldownBarsAfterSL',
  'maxDailyTrades',
  'maxDailyLosses',
  'maxConsecutiveLosses',
  'lossStreakCooldownBars',
  'maxBarsInTrade',
  'maxMinutesInTrade',
  'minSignalScore',
]);

const BOOLEAN_FIELDS = new Set([
  'enabled',
  'enableBuy',
  'enableSell',
  'enableTrendPullback',
  'enableSweepReversal',
  'enableSweepBuy',
  'enableSweepSell',
  'rejectIfSessionUnavailable',
  'blockNewsWindow',
  'allowVwapWithoutVolume',
  'blockStrongContinuationAgainstSweep',
  'useSpreadFilter',
  'rejectIfSpreadUnavailable',
  'debugSignal',
]);

function cloneValue(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function toNumber(value, fallback = null) {
  if (value === undefined || value === null || value === '') return fallback;
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function toInteger(value, fallback = 0) {
  const number = Math.floor(Number(value));
  return Number.isFinite(number) ? number : fallback;
}

function toBoolean(value, fallback = false) {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'true') return true;
    if (normalized === 'false') return false;
  }
  return Number(value) === 1;
}

function clamp(value, min = 0, max = 1) {
  const number = Number(value);
  if (!Number.isFinite(number)) return min;
  return Math.max(min, Math.min(max, number));
}

function round(value, digits = 5) {
  const number = Number(value);
  return Number.isFinite(number) ? parseFloat(number.toFixed(digits)) : null;
}

function buildDefaultParameters() {
  return cloneValue(DEFAULTS);
}

function buildDefaultParameterSchema() {
  return Object.freeze(Object.entries(DEFAULTS).map(([key, defaultValue]) => {
    if (NUMERIC_META[key]) {
      const [min, max, step] = NUMERIC_META[key];
      return { key, label: key, type: 'number', defaultValue: cloneValue(defaultValue), min, max, step };
    }
    if (BOOLEAN_FIELDS.has(key)) {
      return { key, label: key, type: 'boolean', defaultValue };
    }
    if (
      key === 'entrySessionRangesUtc'
      || key === 'blockedUtcMinuteWindows'
      || key === 'blockedSweepLevelTypes'
      || key === 'allowedEntryUtcHours'
      || key === 'maxTrendSeparationByUtcHour'
      || key === 'blockedBuyUtcHours'
      || key === 'blockedSellUtcHours'
      || key === 'blockedWickTurnBuyUtcHours'
      || key === 'blockedWickTurnSellUtcHours'
      || key === 'requireStrongTurnBuyUtcHours'
      || key === 'requireStrongTurnSellUtcHours'
    ) {
      return { key, label: key, type: 'json', defaultValue: cloneValue(defaultValue) };
    }
    return { key, label: key, type: 'string', defaultValue: cloneValue(defaultValue) };
  }));
}

function parseRanges(value) {
  if (!Array.isArray(value)) return [];
  return value
    .map((range) => {
      if (!Array.isArray(range) || range.length < 2) return null;
      const start = toInteger(range[0], null);
      const end = toInteger(range[1], null);
      if (!Number.isInteger(start) || !Number.isInteger(end)) return null;
      return [clamp(start, 0, 24), clamp(end, 0, 24)];
    })
    .filter(Boolean);
}

function parseMinuteWindows(value) {
  if (!Array.isArray(value)) return [];
  return value
    .map((range) => {
      if (!Array.isArray(range) || range.length < 2) return null;
      const start = toInteger(range[0], null);
      const end = toInteger(range[1], null);
      if (!Number.isInteger(start) || !Number.isInteger(end)) return null;
      return [clamp(start, 0, 1440), clamp(end, 0, 1440)];
    })
    .filter(Boolean);
}

function parseStringList(value) {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => String(item || '').trim().toUpperCase())
    .filter(Boolean);
}

function parseHourList(value) {
  if (!Array.isArray(value)) return [];
  const hours = value
    .map((item) => toInteger(item, null))
    .filter((item) => Number.isInteger(item) && item >= 0 && item <= 23);
  return Array.from(new Set(hours)).sort((left, right) => left - right);
}

function parseNumberMap(value) {
  let source = value;
  if (typeof source === 'string') {
    try {
      source = JSON.parse(source);
    } catch (error) {
      return {};
    }
  }
  if (!source || typeof source !== 'object' || Array.isArray(source)) return {};
  return Object.entries(source).reduce((acc, [key, rawValue]) => {
    const hour = toInteger(key, null);
    const numericValue = toNumber(rawValue, null);
    if (Number.isInteger(hour) && hour >= 0 && hour <= 23 && Number.isFinite(numericValue)) {
      acc[hour] = numericValue;
    }
    return acc;
  }, {});
}

function normalizeParameters(raw = {}) {
  const merged = { ...buildDefaultParameters(), ...(raw || {}) };
  const normalized = {};
  Object.entries(DEFAULTS).forEach(([key, defaultValue]) => {
    if (BOOLEAN_FIELDS.has(key)) normalized[key] = toBoolean(merged[key], defaultValue);
    else if (INTEGER_FIELDS.has(key)) normalized[key] = toInteger(merged[key], defaultValue);
    else if (typeof defaultValue === 'number') normalized[key] = toNumber(merged[key], defaultValue);
    else if (key === 'entrySessionRangesUtc') normalized[key] = parseRanges(merged[key]);
    else if (key === 'blockedUtcMinuteWindows') normalized[key] = parseMinuteWindows(merged[key]);
    else if (key === 'blockedSweepLevelTypes') normalized[key] = parseStringList(merged[key]);
    else if (key === 'maxTrendSeparationByUtcHour') normalized[key] = parseNumberMap(merged[key]);
    else if (key === 'allowedEntryUtcHours') normalized[key] = parseHourList(merged[key]);
    else if (key === 'blockedBuyUtcHours') normalized[key] = parseHourList(merged[key]);
    else if (key === 'blockedSellUtcHours') normalized[key] = parseHourList(merged[key]);
    else if (key === 'blockedWickTurnBuyUtcHours') normalized[key] = parseHourList(merged[key]);
    else if (key === 'blockedWickTurnSellUtcHours') normalized[key] = parseHourList(merged[key]);
    else if (key === 'requireStrongTurnBuyUtcHours') normalized[key] = parseHourList(merged[key]);
    else if (key === 'requireStrongTurnSellUtcHours') normalized[key] = parseHourList(merged[key]);
    else normalized[key] = merged[key];
  });
  normalized.maxTpPoints = Math.max(normalized.minTpPoints, normalized.maxTpPoints);
  normalized.maxSlPoints = Math.max(normalized.minSlPoints, normalized.maxSlPoints);
  normalized.maxRiskReward = Math.max(normalized.minRiskReward, normalized.maxRiskReward);
  normalized.setupSlowEmaPeriod = Math.max(normalized.setupFastEmaPeriod + 1, normalized.setupSlowEmaPeriod);
  normalized.higherSlowEmaPeriod = Math.max(normalized.higherFastEmaPeriod + 1, normalized.higherSlowEmaPeriod);
  normalized.macroSlowEmaPeriod = Math.max(normalized.macroFastEmaPeriod + 1, normalized.macroSlowEmaPeriod);
  return normalized;
}

function getCandleTime(candle = {}) {
  return candle.time || candle.timestamp || candle.date || null;
}

function toEpoch(value) {
  if (!value) return null;
  const epoch = Date.parse(value);
  return Number.isFinite(epoch) ? epoch : null;
}

function getEpoch(candle = {}) {
  return toEpoch(getCandleTime(candle));
}

function getOpen(candle = {}) {
  return toNumber(candle.open, null);
}

function getHigh(candle = {}) {
  return toNumber(candle.high, null);
}

function getLow(candle = {}) {
  return toNumber(candle.low, null);
}

function getClose(candle = {}) {
  return toNumber(candle.close, null);
}

function getVolume(candle = {}) {
  return toNumber(candle.tickVolume ?? candle.volume ?? candle.realVolume, null);
}

function getTypicalPrice(candle = {}) {
  const high = getHigh(candle);
  const low = getLow(candle);
  const close = getClose(candle);
  if (![high, low, close].every(Number.isFinite)) return null;
  return (high + low + close) / 3;
}

function normalizeSymbol(symbol) {
  return String(symbol || '').trim().toUpperCase();
}

function isNas100Symbol(symbol) {
  const normalized = normalizeSymbol(symbol);
  return normalized === 'NAS100' || /^NAS100[A-Z0-9._-]*$/.test(normalized);
}

function getUtcMinuteOfDay(context = {}, currentBar = {}) {
  const explicit = Number(context.currentUtcMinuteOfDay);
  if (Number.isInteger(explicit) && explicit >= 0 && explicit < 1440) return explicit;
  const hour = Number(context.currentUtcHour);
  const minute = Number(context.currentUtcMinute);
  if (Number.isInteger(hour) && hour >= 0 && hour <= 23) {
    return (hour * 60) + (Number.isInteger(minute) && minute >= 0 && minute <= 59 ? minute : 0);
  }
  const epoch = getEpoch(currentBar);
  if (epoch == null) return null;
  const date = new Date(epoch);
  return (date.getUTCHours() * 60) + date.getUTCMinutes();
}

function isValueInWrappedRange(value, [start, end]) {
  if (!Number.isInteger(value)) return false;
  if (start === end) return true;
  if (start < end) return value >= start && value < end;
  return value >= start || value < end;
}

function isWithinSession(context = {}, currentBar = {}, parameters = {}) {
  const minuteOfDay = getUtcMinuteOfDay(context, currentBar);
  const hour = Number.isInteger(minuteOfDay) ? Math.floor(minuteOfDay / 60) : null;
  const ranges = parameters.entrySessionRangesUtc || [];
  const allowedHours = parameters.allowedEntryUtcHours || [];
  const inSession = ranges.length === 0 || ranges.some((range) => isValueInWrappedRange(hour, range));
  const inAllowedHour = allowedHours.length === 0 || allowedHours.includes(hour);
  const inBlockedWindow = (parameters.blockedUtcMinuteWindows || [])
    .some((range) => isValueInWrappedRange(minuteOfDay, range));
  if (!Number.isInteger(minuteOfDay)) {
    return {
      passed: !parameters.rejectIfSessionUnavailable,
      currentUtcHour: null,
      minuteOfDay: null,
      ranges,
      allowedEntryUtcHours: allowedHours,
      blockedUtcMinuteWindows: parameters.blockedUtcMinuteWindows,
      reasonCode: parameters.rejectIfSessionUnavailable ? 'SESSION_TIME_UNAVAILABLE' : null,
    };
  }
  return {
    passed: inSession && inAllowedHour && !inBlockedWindow,
    currentUtcHour: hour,
    minuteOfDay,
    ranges,
    allowedEntryUtcHours: allowedHours,
    blockedUtcMinuteWindows: parameters.blockedUtcMinuteWindows,
    inSession,
    inAllowedHour,
    inBlockedWindow,
    reasonCode: !inSession || !inAllowedHour ? 'UTC_SESSION_FILTERED' : inBlockedWindow ? 'OPEN_CHAOS_WINDOW_FILTERED' : null,
  };
}

function calculateEmaSeries(values = [], period = 20) {
  const safePeriod = Math.max(1, toInteger(period, 20));
  const clean = values.map((value) => toNumber(value, null));
  const result = Array(clean.length).fill(null);
  if (clean.length < safePeriod || clean.slice(0, safePeriod).some((value) => !Number.isFinite(value))) {
    return result;
  }
  const multiplier = 2 / (safePeriod + 1);
  let ema = clean.slice(0, safePeriod).reduce((sum, value) => sum + value, 0) / safePeriod;
  result[safePeriod - 1] = ema;
  for (let index = safePeriod; index < clean.length; index += 1) {
    if (!Number.isFinite(clean[index])) continue;
    ema = ((clean[index] - ema) * multiplier) + ema;
    result[index] = ema;
  }
  return result;
}

function latestSeriesValue(series = []) {
  for (let index = series.length - 1; index >= 0; index -= 1) {
    if (Number.isFinite(series[index])) return series[index];
  }
  return null;
}

function calculateAtrSeries(candles = [], period = 14) {
  const safePeriod = Math.max(1, toInteger(period, 14));
  const result = Array(candles.length).fill(null);
  if (!Array.isArray(candles) || candles.length < safePeriod + 1) return result;
  const trueRanges = candles.map((candle, index) => {
    const high = getHigh(candle);
    const low = getLow(candle);
    if (!Number.isFinite(high) || !Number.isFinite(low)) return null;
    if (index === 0) return high - low;
    const previousClose = getClose(candles[index - 1]);
    if (!Number.isFinite(previousClose)) return null;
    return Math.max(high - low, Math.abs(high - previousClose), Math.abs(low - previousClose));
  });
  if (trueRanges.slice(0, safePeriod).some((value) => !Number.isFinite(value))) return result;
  let atr = trueRanges.slice(0, safePeriod).reduce((sum, value) => sum + value, 0) / safePeriod;
  result[safePeriod - 1] = atr;
  for (let index = safePeriod; index < trueRanges.length; index += 1) {
    if (!Number.isFinite(trueRanges[index])) continue;
    atr = ((atr * (safePeriod - 1)) + trueRanges[index]) / safePeriod;
    result[index] = atr;
  }
  return result;
}

function latestAtr(candles = [], period = 14) {
  const series = calculateAtrSeries(candles, period);
  for (let index = series.length - 1; index >= 0; index -= 1) {
    if (Number.isFinite(series[index])) return series[index];
  }
  return null;
}

function simpleAtr(candles = [], period = 5) {
  const source = Array.isArray(candles) ? candles.slice(-Math.max(2, period + 1)) : [];
  if (source.length < period + 1) return null;
  const ranges = [];
  for (let index = 1; index < source.length; index += 1) {
    const high = getHigh(source[index]);
    const low = getLow(source[index]);
    const previousClose = getClose(source[index - 1]);
    if (![high, low, previousClose].every(Number.isFinite)) return null;
    ranges.push(Math.max(high - low, Math.abs(high - previousClose), Math.abs(low - previousClose)));
  }
  return ranges.length ? ranges.reduce((sum, value) => sum + value, 0) / ranges.length : null;
}

function calculateRange(candles = []) {
  const highs = candles.map(getHigh).filter(Number.isFinite);
  const lows = candles.map(getLow).filter(Number.isFinite);
  if (!highs.length || !lows.length) return { high: null, low: null };
  return { high: Math.max(...highs), low: Math.min(...lows) };
}

function getUtcDayKey(candle = {}) {
  const epoch = getEpoch(candle);
  return epoch == null ? null : new Date(epoch).toISOString().slice(0, 10);
}

function getSessionAnchorEpoch(currentEpoch, anchorHour) {
  const date = new Date(currentEpoch);
  const anchor = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), anchorHour, 0, 0, 0);
  return currentEpoch >= anchor ? anchor : anchor - (24 * 60 * 60 * 1000);
}

function calculateSessionVwap(candles = [], index = candles.length - 1, parameters = {}) {
  const currentEpoch = getEpoch(candles[index] || {});
  if (currentEpoch == null) {
    return { vwap: null, bars: 0, source: 'time_unavailable' };
  }
  const anchorEpoch = getSessionAnchorEpoch(currentEpoch, parameters.vwapAnchorUtcHour);
  let weightedSum = 0;
  let volumeSum = 0;
  let simpleSum = 0;
  let simpleCount = 0;
  for (let cursor = index; cursor >= 0; cursor -= 1) {
    const candle = candles[cursor] || {};
    const epoch = getEpoch(candle);
    if (epoch == null || epoch < anchorEpoch || epoch > currentEpoch) continue;
    const typical = getTypicalPrice(candle);
    if (!Number.isFinite(typical)) continue;
    const volume = getVolume(candle);
    if (Number.isFinite(volume) && volume > 0) {
      weightedSum += typical * volume;
      volumeSum += volume;
    }
    simpleSum += typical;
    simpleCount += 1;
  }
  if (volumeSum > 0) return { vwap: weightedSum / volumeSum, bars: simpleCount, source: 'volume' };
  if (parameters.allowVwapWithoutVolume && simpleCount > 0) {
    return { vwap: simpleSum / simpleCount, bars: simpleCount, source: 'typical_price_average' };
  }
  return { vwap: null, bars: simpleCount, source: 'volume_unavailable' };
}

function calculateCandleShape(candle = {}) {
  const open = getOpen(candle);
  const high = getHigh(candle);
  const low = getLow(candle);
  const close = getClose(candle);
  if (![open, high, low, close].every(Number.isFinite)) {
    return {
      range: null,
      body: null,
      bodyToRangeRatio: null,
      upperWickRatio: null,
      lowerWickRatio: null,
      closeLocation: null,
      direction: 'NEUTRAL',
    };
  }
  const range = Math.max(0, high - low);
  const body = Math.abs(close - open);
  if (range <= 0) {
    return {
      range,
      body,
      bodyToRangeRatio: null,
      upperWickRatio: null,
      lowerWickRatio: null,
      closeLocation: null,
      direction: 'NEUTRAL',
    };
  }
  return {
    range,
    body,
    bodyToRangeRatio: body / range,
    upperWickRatio: (high - Math.max(open, close)) / range,
    lowerWickRatio: (Math.min(open, close) - low) / range,
    closeLocation: (close - low) / range,
    direction: close > open ? 'BULL' : close < open ? 'BEAR' : 'NEUTRAL',
  };
}

function calculateDirectionalCloseRatio(candles = [], side = 'BUY', lookback = 5) {
  const source = Array.isArray(candles) ? candles.slice(-Math.max(lookback + 1, 2)) : [];
  if (source.length < 2) return null;
  let directional = 0;
  let total = 0;
  for (let index = 1; index < source.length; index += 1) {
    const close = getClose(source[index]);
    const previousClose = getClose(source[index - 1]);
    if (![close, previousClose].every(Number.isFinite)) continue;
    if (side === 'BUY' && close > previousClose) directional += 1;
    if (side === 'SELL' && close < previousClose) directional += 1;
    total += 1;
  }
  return total > 0 ? directional / total : null;
}

function classifyTrend(candles = [], atr, fastPeriod, slowPeriod, slopeLookbackBars, minSeparationAtr, minSlopeAtr) {
  const source = Array.isArray(candles) ? candles : [];
  const closes = source.map(getClose);
  const fastSeries = calculateEmaSeries(closes, fastPeriod);
  const slowSeries = calculateEmaSeries(closes, slowPeriod);
  const index = source.length - 1;
  const close = getClose(source[index] || {});
  const fast = fastSeries[index];
  const slow = slowSeries[index];
  const slopeIndex = Math.max(0, index - slopeLookbackBars);
  const fastPrior = fastSeries[slopeIndex];
  const slope = Number.isFinite(fast) && Number.isFinite(fastPrior) ? fast - fastPrior : null;
  const separationAtr = [fast, slow, atr].every(Number.isFinite) && atr > 0 ? Math.abs(fast - slow) / atr : null;
  const slopeAtr = Number.isFinite(slope) && Number.isFinite(atr) && atr > 0 ? slope / atr : null;
  let bias = 'NEUTRAL';
  if ([close, fast, slow].every(Number.isFinite)) {
    if (close > fast && fast > slow) bias = 'BULL';
    else if (close < fast && fast < slow) bias = 'BEAR';
  }
  const separated = Number.isFinite(separationAtr) && separationAtr >= minSeparationAtr;
  const sloped = Number.isFinite(slopeAtr) && Math.abs(slopeAtr) >= minSlopeAtr;
  const directionalSlope = (bias === 'BULL' && slopeAtr > 0) || (bias === 'BEAR' && slopeAtr < 0);
  return {
    bias,
    strong: bias !== 'NEUTRAL' && separated && sloped && directionalSlope,
    close,
    fast,
    slow,
    slope,
    slopeAtr,
    separationAtr,
    separated,
    sloped,
    directionalSlope,
  };
}

function buildTrendState({ setupCandles, higherCandles, macroCandles, atr, parameters }) {
  const setup = classifyTrend(
    setupCandles,
    atr,
    parameters.setupFastEmaPeriod,
    parameters.setupSlowEmaPeriod,
    parameters.trendSlopeLookbackBars,
    parameters.minSetupTrendSeparationAtr,
    parameters.minTrendSlopeAtr
  );
  const higherAtr = latestAtr(higherCandles, parameters.atrPeriod) || atr;
  const higher = classifyTrend(
    higherCandles,
    higherAtr,
    parameters.higherFastEmaPeriod,
    parameters.higherSlowEmaPeriod,
    parameters.trendSlopeLookbackBars,
    parameters.minHigherTrendSeparationAtr,
    parameters.minTrendSlopeAtr
  );
  const macroAtr = latestAtr(macroCandles, parameters.atrPeriod) || higherAtr || atr;
  const macro = classifyTrend(
    macroCandles,
    macroAtr,
    parameters.macroFastEmaPeriod,
    parameters.macroSlowEmaPeriod,
    parameters.trendSlopeLookbackBars,
    0,
    0
  );
  let direction = null;
  if (setup.bias === 'BULL' && higher.bias === 'BULL' && macro.bias !== 'BEAR') direction = 'BUY';
  if (setup.bias === 'BEAR' && higher.bias === 'BEAR' && macro.bias !== 'BULL') direction = 'SELL';
  return { direction, setup, higher, macro };
}

function getSpreadPrice(candle = {}, parameters = {}) {
  const rawSpread = candle.spreadPrice ?? candle.currentSpreadPrice;
  if (rawSpread !== undefined && rawSpread !== null && rawSpread !== '') return toNumber(rawSpread, null);
  const rawPoints = candle.spread ?? candle.currentSpread ?? candle.spreadPoints;
  if (rawPoints !== undefined && rawPoints !== null && rawPoints !== '') {
    const points = toNumber(rawPoints, null);
    return Number.isFinite(points) ? points * parameters.spreadPointSize : null;
  }
  return null;
}

function getSpreadPoints(candle = {}, parameters = {}) {
  const rawPoints = candle.spread ?? candle.currentSpread ?? candle.spreadPoints;
  if (rawPoints !== undefined && rawPoints !== null && rawPoints !== '') return toNumber(rawPoints, null);
  const spreadPrice = getSpreadPrice(candle, parameters);
  return Number.isFinite(spreadPrice) && parameters.spreadPointSize > 0 ? spreadPrice / parameters.spreadPointSize : null;
}

function resolveSpreadInfo(candles = [], index = candles.length - 1, atr = null, parameters = {}) {
  if (!parameters.useSpreadFilter) {
    return { passed: true, score: 0.02, source: 'disabled', spread: null, spreadPoints: null, spreadAtr: null };
  }
  const currentBar = candles[index] || {};
  const spread = getSpreadPrice(currentBar, parameters);
  const spreadPoints = getSpreadPoints(currentBar, parameters);
  const spreadAtr = Number.isFinite(spread) && Number.isFinite(atr) && atr > 0 ? spread / atr : null;
  const recent = candles.slice(Math.max(0, index - parameters.spreadAverageLookbackBars), index)
    .map((candle) => getSpreadPoints(candle, parameters))
    .filter(Number.isFinite);
  const averageSpreadPoints = recent.length ? recent.reduce((sum, value) => sum + value, 0) / recent.length : null;
  const spreadAverageMultiple = Number.isFinite(spreadPoints) && Number.isFinite(averageSpreadPoints) && averageSpreadPoints > 0
    ? spreadPoints / averageSpreadPoints
    : null;

  if (!Number.isFinite(spread) && !Number.isFinite(spreadPoints)) {
    return {
      passed: !parameters.rejectIfSpreadUnavailable,
      score: parameters.rejectIfSpreadUnavailable ? -0.08 : 0,
      spread: null,
      spreadPoints: null,
      spreadAtr: null,
      averageSpreadPoints,
      spreadAverageMultiple,
      reasonCode: parameters.rejectIfSpreadUnavailable ? 'SPREAD_UNAVAILABLE' : null,
    };
  }
  if (Number.isFinite(spreadPoints) && parameters.spreadMaxPoints > 0 && spreadPoints > parameters.spreadMaxPoints) {
    return {
      passed: false,
      score: -0.08,
      spread,
      spreadPoints,
      spreadAtr,
      averageSpreadPoints,
      spreadAverageMultiple,
      reasonCode: 'SPREAD_POINTS_TOO_WIDE',
    };
  }
  if (Number.isFinite(spreadAtr) && parameters.spreadAtrMaxRatio > 0 && spreadAtr > parameters.spreadAtrMaxRatio) {
    return {
      passed: false,
      score: -0.08,
      spread,
      spreadPoints,
      spreadAtr,
      averageSpreadPoints,
      spreadAverageMultiple,
      reasonCode: 'SPREAD_ATR_TOO_WIDE',
    };
  }
  if (
    Number.isFinite(spreadAverageMultiple)
    && parameters.maxSpreadAverageMultiple > 0
    && spreadAverageMultiple > parameters.maxSpreadAverageMultiple
  ) {
    return {
      passed: false,
      score: -0.08,
      spread,
      spreadPoints,
      spreadAtr,
      averageSpreadPoints,
      spreadAverageMultiple,
      reasonCode: 'SPREAD_ABOVE_RECENT_AVERAGE',
    };
  }
  return {
    passed: true,
    score: Number.isFinite(spreadAtr) && spreadAtr <= parameters.spreadAtrMaxRatio * 0.5 ? 0.03 : 0.02,
    spread,
    spreadPoints,
    spreadAtr,
    averageSpreadPoints,
    spreadAverageMultiple,
    reasonCode: null,
  };
}

function evaluateVolatility({ atr, longAtr, shortAtr, parameters }) {
  const atrRatio = Number.isFinite(atr) && Number.isFinite(longAtr) && longAtr > 0 ? atr / longAtr : null;
  const atrSpikeRatio = Number.isFinite(shortAtr) && Number.isFinite(longAtr) && longAtr > 0 ? shortAtr / longAtr : null;
  if (!Number.isFinite(atr) || atr <= 0 || atr < parameters.minAtrPoints) {
    return { passed: false, reasonCode: 'ATR_TOO_LOW', score: -0.08, atr, longAtr, shortAtr, atrRatio, atrSpikeRatio };
  }
  if (Number.isFinite(atrRatio) && (atrRatio < parameters.minAtrRatio || atrRatio > parameters.maxAtrRatio)) {
    return { passed: false, reasonCode: 'ATR_REGIME_UNSUITABLE', score: -0.06, atr, longAtr, shortAtr, atrRatio, atrSpikeRatio };
  }
  if (Number.isFinite(atrSpikeRatio) && atrSpikeRatio > parameters.maxAtrSpikeRatio) {
    return { passed: false, reasonCode: 'ATR_SPIKE_AVOID_CHASING', score: -0.08, atr, longAtr, shortAtr, atrRatio, atrSpikeRatio };
  }
  return {
    passed: true,
    reasonCode: null,
    score: 0.035 + (Number.isFinite(atrRatio) && atrRatio >= 0.75 && atrRatio <= 1.55 ? 0.015 : 0),
    atr,
    longAtr,
    shortAtr,
    atrRatio,
    atrSpikeRatio,
  };
}

function evaluateTurnCandle({ side, candles, currentBar, parameters }) {
  const shape = calculateCandleShape(currentBar);
  const bullish = shape.direction === 'BULL';
  const bearish = shape.direction === 'BEAR';
  const directionPassed = side === 'BUY' ? bullish : bearish;
  const bodyPassed = Number.isFinite(shape.bodyToRangeRatio)
    && shape.bodyToRangeRatio >= parameters.minTurnBodyToRangeRatio;
  const closeLocationPassed = side === 'BUY'
    ? Number.isFinite(shape.closeLocation) && shape.closeLocation >= parameters.minTurnCloseLocation
    : Number.isFinite(shape.closeLocation) && shape.closeLocation <= 1 - parameters.minTurnCloseLocation;
  const wickPassed = side === 'BUY'
    ? Number.isFinite(shape.lowerWickRatio) && shape.lowerWickRatio >= parameters.minTurnWickRatio
    : Number.isFinite(shape.upperWickRatio) && shape.upperWickRatio >= parameters.minTurnWickRatio;
  const directionalCloseRatio = calculateDirectionalCloseRatio(candles, side, parameters.directionalCloseLookbackBars);
  const directionalRatioPassed = !Number.isFinite(directionalCloseRatio)
    || directionalCloseRatio >= parameters.minDirectionalCloseRatio;
  const passed = directionPassed && (bodyPassed || closeLocationPassed || wickPassed);
  const score = (directionPassed ? 0.035 : -0.025)
    + (bodyPassed ? 0.02 : 0)
    + (closeLocationPassed ? 0.02 : 0)
    + (wickPassed ? 0.015 : 0)
    + (directionalRatioPassed ? 0.01 : -0.015);
  return {
    passed,
    reasonCode: passed ? null : 'M1_TURN_NOT_CONFIRMED',
    score,
    shape,
    directionalCloseRatio,
    directionPassed,
    bodyPassed,
    closeLocationPassed,
    wickPassed,
    directionalRatioPassed,
  };
}

function evaluateTrendPullback({ side, entryCandles, setupCandles, currentBar, atr, vwap, trend, parameters }) {
  if (!parameters.enableTrendPullback) {
    return { passed: false, reasonCode: 'TREND_PULLBACK_DISABLED', score: -0.05 };
  }
  const desiredBias = side === 'BUY' ? 'BULL' : 'BEAR';
  const setupAligned = trend.setup.bias === desiredBias;
  const higherAligned = trend.higher.bias === desiredBias;
  const macroOpposite = side === 'BUY' ? trend.macro.bias === 'BEAR' : trend.macro.bias === 'BULL';
  const currentClose = getClose(currentBar);
  const currentLow = getLow(currentBar);
  const currentHigh = getHigh(currentBar);
  if (![currentClose, atr].every(Number.isFinite) || atr <= 0) {
    return { passed: false, reasonCode: 'PULLBACK_DATA_UNAVAILABLE', score: -0.06 };
  }
  const setupCloses = setupCandles.map(getClose);
  const setupFast = latestSeriesValue(calculateEmaSeries(setupCloses, parameters.setupFastEmaPeriod));
  const setupSlow = latestSeriesValue(calculateEmaSeries(setupCloses, parameters.setupSlowEmaPeriod));
  const setupEmaAligned = side === 'BUY'
    ? Number.isFinite(setupFast) && Number.isFinite(setupSlow) && setupFast > setupSlow
    : Number.isFinite(setupFast) && Number.isFinite(setupSlow) && setupFast < setupSlow;
  const vwapAligned = Number.isFinite(vwap)
    ? side === 'BUY' ? currentClose > vwap : currentClose < vwap
    : false;
  const entryCloses = entryCandles.map(getClose);
  const entryFast = latestSeriesValue(calculateEmaSeries(entryCloses, parameters.entryFastEmaPeriod));
  const pullbackWindow = entryCandles.slice(-Math.max(parameters.pullbackLookbackBars + 1, 3), -1);
  const pullbackRange = calculateRange(pullbackWindow);
  const recentExtreme = side === 'BUY' ? pullbackRange.low : pullbackRange.high;
  const recentOpposite = side === 'BUY' ? pullbackRange.high : pullbackRange.low;
  const pullbackDepth = side === 'BUY' ? recentOpposite - recentExtreme : recentExtreme - recentOpposite;
  const pullbackDepthAtr = Number.isFinite(pullbackDepth) && atr > 0 ? pullbackDepth / atr : null;
  const touchedEntryMean = Number.isFinite(entryFast)
    ? side === 'BUY'
      ? recentExtreme <= entryFast + parameters.emaPullbackToleranceAtr * atr
      : recentExtreme >= entryFast - parameters.emaPullbackToleranceAtr * atr
    : false;
  const touchedVwap = Number.isFinite(vwap)
    ? side === 'BUY'
      ? recentExtreme <= vwap + parameters.emaPullbackToleranceAtr * atr
      : recentExtreme >= vwap - parameters.emaPullbackToleranceAtr * atr
    : false;
  const structure = calculateRange(setupCandles.slice(-Math.max(parameters.structureLookbackBars, 3), -1));
  const structureHeld = side === 'BUY'
    ? !Number.isFinite(structure.low) || recentExtreme >= structure.low - parameters.structureBreakBufferAtr * atr
    : !Number.isFinite(structure.high) || recentExtreme <= structure.high + parameters.structureBreakBufferAtr * atr;
  const turn = evaluateTurnCandle({ side, candles: entryCandles, currentBar, parameters });
  const turnReclaimedMean = Number.isFinite(entryFast)
    ? side === 'BUY' ? currentClose > entryFast : currentClose < entryFast
    : true;
  const validDepth = Number.isFinite(pullbackDepthAtr)
    && pullbackDepthAtr >= parameters.minPullbackDepthAtr
    && pullbackDepthAtr <= parameters.maxPullbackDepthAtr;
  const notOverExtended = side === 'BUY'
    ? !Number.isFinite(currentLow) || currentLow >= recentExtreme - parameters.structureBreakBufferAtr * atr
    : !Number.isFinite(currentHigh) || currentHigh <= recentExtreme + parameters.structureBreakBufferAtr * atr;
  const passed = setupAligned
    && higherAligned
    && !macroOpposite
    && setupEmaAligned
    && vwapAligned
    && validDepth
    && (touchedEntryMean || touchedVwap)
    && structureHeld
    && turn.passed
    && turnReclaimedMean
    && notOverExtended;
  const score = (setupAligned ? 0.05 : -0.04)
    + (higherAligned ? 0.04 : -0.035)
    + (!macroOpposite ? 0.015 : -0.04)
    + (setupEmaAligned ? 0.04 : -0.03)
    + (vwapAligned ? 0.045 : -0.035)
    + (validDepth ? 0.035 : -0.025)
    + ((touchedEntryMean || touchedVwap) ? 0.035 : -0.02)
    + (structureHeld ? 0.025 : -0.04)
    + (turnReclaimedMean ? 0.02 : -0.02)
    + turn.score;
  return {
    passed,
    reasonCode: passed ? null : 'TREND_PULLBACK_NOT_READY',
    score,
    setupAligned,
    higherAligned,
    macroOpposite,
    setupEmaAligned,
    vwapAligned,
    pullbackDepthAtr,
    touchedEntryMean,
    touchedVwap,
    structureHeld,
    turnReclaimedMean,
    notOverExtended,
    entryFast,
    setupFast,
    setupSlow,
    recentExtreme,
    structure,
    turn,
  };
}

function pushLevel(levels, type, side, price, quality) {
  if (!Number.isFinite(price)) return;
  levels.push({ type, side, price, quality });
}

function buildRoundLevels(close, parameters = {}) {
  if (!Number.isFinite(close) || parameters.roundNumberStepPoints <= 0) return [];
  const step = parameters.roundNumberStepPoints;
  const lower = Math.floor(close / step) * step;
  const upper = Math.ceil(close / step) * step;
  const levels = [];
  pushLevel(levels, 'ROUND_NUMBER_LOW', 'LOW', lower, 0.015);
  pushLevel(levels, 'ROUND_NUMBER_HIGH', 'HIGH', upper, 0.015);
  return levels;
}

function getCurrentDaySessionRange(candles = [], index = candles.length - 1, startHour = 0, endHour = 7) {
  const day = getUtcDayKey(candles[index] || {});
  if (!day) return { high: null, low: null };
  const source = candles.slice(0, index + 1).filter((candle) => {
    if (getUtcDayKey(candle) !== day) return false;
    const epoch = getEpoch(candle);
    if (epoch == null) return false;
    const hour = new Date(epoch).getUTCHours();
    return isValueInWrappedRange(hour, [startHour, endHour]);
  });
  return calculateRange(source);
}

function getPriorDayRange(candles = [], index = candles.length - 1) {
  const currentDay = getUtcDayKey(candles[index] || {});
  if (!currentDay) return { high: null, low: null };
  let priorDay = null;
  for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
    const day = getUtcDayKey(candles[cursor] || {});
    if (day && day !== currentDay) {
      priorDay = day;
      break;
    }
  }
  if (!priorDay) return { high: null, low: null };
  return calculateRange(candles.slice(0, index).filter((candle) => getUtcDayKey(candle) === priorDay));
}

function buildLiquidityLevels(candles = [], index = candles.length - 1, parameters = {}) {
  const currentBar = candles[index] || {};
  const close = getClose(currentBar);
  const recent = candles.slice(Math.max(0, index - parameters.liquidityLookbackBars), index);
  const recentRange = calculateRange(recent);
  const swingRange = calculateRange(recent.slice(-Math.max(parameters.structureLookbackBars, 3)));
  const priorDay = getPriorDayRange(candles, index);
  const asiaRange = getCurrentDaySessionRange(candles, index, parameters.asiaStartUtcHour, parameters.asiaEndUtcHour);
  const levels = [];
  pushLevel(levels, 'PRIOR_DAY_LOW', 'LOW', priorDay.low, 0.055);
  pushLevel(levels, 'PRIOR_DAY_HIGH', 'HIGH', priorDay.high, 0.055);
  pushLevel(levels, 'ASIA_LOW', 'LOW', asiaRange.low, 0.05);
  pushLevel(levels, 'ASIA_HIGH', 'HIGH', asiaRange.high, 0.05);
  pushLevel(levels, 'RECENT_SWING_LOW', 'LOW', swingRange.low, 0.04);
  pushLevel(levels, 'RECENT_SWING_HIGH', 'HIGH', swingRange.high, 0.04);
  pushLevel(levels, 'RECENT_RANGE_LOW', 'LOW', recentRange.low, 0.03);
  pushLevel(levels, 'RECENT_RANGE_HIGH', 'HIGH', recentRange.high, 0.03);
  buildRoundLevels(close, parameters).forEach((level) => levels.push(level));
  const deduped = [];
  levels.forEach((level) => {
    const existing = deduped.find((item) => (
      item.side === level.side && Math.abs(item.price - level.price) < 0.0001
    ));
    if (existing) {
      existing.type = `${existing.type}+${level.type}`;
      existing.quality = Math.max(existing.quality, level.quality);
    } else {
      deduped.push(level);
    }
  });
  return deduped;
}

function detectLiquiditySweep({ side, candles, index, levels, atr, parameters }) {
  const currentBar = candles[index] || {};
  const close = getClose(currentBar);
  if (!Number.isFinite(close) || !Number.isFinite(atr) || atr <= 0) {
    return { passed: false, reasonCode: 'SWEEP_DATA_UNAVAILABLE', score: -0.06, level: null };
  }
  const relevantSide = side === 'BUY' ? 'LOW' : 'HIGH';
  const candidates = levels.filter((level) => level.side === relevantSide && Number.isFinite(level.price));
  const start = Math.max(0, index - parameters.sweepLookbackBars + 1);
  const window = candles.slice(start, index + 1);
  let best = null;
  candidates.forEach((level) => {
    window.forEach((bar, offset) => {
      const absoluteIndex = start + offset;
      const high = getHigh(bar);
      const low = getLow(bar);
      const barClose = getClose(bar);
      if (![high, low, barClose].every(Number.isFinite)) return;
      const buffer = parameters.sweepBufferAtr * atr;
      const swept = side === 'BUY' ? low <= level.price - buffer : high >= level.price + buffer;
      if (!swept) return;
      const barsSinceSweep = index - absoluteIndex;
      if (barsSinceSweep > parameters.reclaimMaxBars) return;
      const reclaimed = side === 'BUY' ? close > level.price : close < level.price;
      if (!reclaimed) return;
      const shape = calculateCandleShape(bar);
      const wickRatio = side === 'BUY' ? shape.lowerWickRatio : shape.upperWickRatio;
      const wickPassed = Number.isFinite(wickRatio) && wickRatio >= parameters.minSweepWickRatio;
      const postSweepDistance = side === 'BUY' ? close - level.price : level.price - close;
      const postSweepDistanceAtr = postSweepDistance / atr;
      if (postSweepDistance < 0 || postSweepDistanceAtr > parameters.maxPostSweepDistanceAtr) return;
      const recencyScore = (parameters.reclaimMaxBars - barsSinceSweep + 1) * 0.012;
      const score = 0.13 + level.quality + recencyScore + (wickPassed ? 0.035 : -0.015);
      const candidate = {
        passed: wickPassed,
        reasonCode: wickPassed ? null : 'SWEEP_WICK_TOO_WEAK',
        score,
        level,
        sweptBarIndex: absoluteIndex,
        barsSinceSweep,
        wickRatio,
        postSweepDistance,
        postSweepDistanceAtr,
      };
      if (!best || candidate.score > best.score) best = candidate;
    });
  });
  if (best) return best;
  return { passed: false, reasonCode: 'NO_LIQUIDITY_SWEEP_RECLAIM', score: -0.07, level: null };
}

function isSweepSideEnabled(side, parameters = {}) {
  if (side === 'BUY') return parameters.enableSweepBuy !== false;
  if (side === 'SELL') return parameters.enableSweepSell !== false;
  return true;
}

function isSweepLevelBlocked(level = {}, parameters = {}) {
  const blockedTypes = Array.isArray(parameters.blockedSweepLevelTypes)
    ? parameters.blockedSweepLevelTypes
    : [];
  if (!blockedTypes.length) return false;
  const levelTypes = String(level.type || '')
    .toUpperCase()
    .split('+')
    .map((item) => item.trim())
    .filter(Boolean);
  return blockedTypes.some((blocked) => levelTypes.includes(String(blocked || '').toUpperCase()));
}

function evaluateSweepReversal({ side, entryCandles, setupCandles, currentBar, atr, trend, levels, parameters }) {
  if (!parameters.enableSweepReversal) {
    return { passed: false, reasonCode: 'SWEEP_REVERSAL_DISABLED', score: -0.05 };
  }
  if (!isSweepSideEnabled(side, parameters)) {
    return { passed: false, reasonCode: `SWEEP_${side}_DISABLED`, score: -0.05 };
  }
  const index = entryCandles.length - 1;
  const sweep = detectLiquiditySweep({ side, candles: entryCandles, index, levels, atr, parameters });
  const turn = evaluateTurnCandle({ side, candles: entryCandles, currentBar, parameters });
  const blockedLevel = sweep.passed && isSweepLevelBlocked(sweep.level, parameters);
  const strongContinuationAgainstSweep = side === 'BUY'
    ? trend.setup.bias === 'BEAR' && trend.setup.strong && trend.higher.bias === 'BEAR'
    : trend.setup.bias === 'BULL' && trend.setup.strong && trend.higher.bias === 'BULL';
  const setupCloses = setupCandles.map(getClose);
  const setupFast = latestSeriesValue(calculateEmaSeries(setupCloses, parameters.setupFastEmaPeriod));
  const setupSlow = latestSeriesValue(calculateEmaSeries(setupCloses, parameters.setupSlowEmaPeriod));
  const close = getClose(currentBar);
  const noStrongSameDirectionTrend = !parameters.blockStrongContinuationAgainstSweep || !strongContinuationAgainstSweep;
  const notChasingTrend = side === 'BUY'
    ? !(Number.isFinite(setupFast) && Number.isFinite(setupSlow) && Number.isFinite(close) && close < setupFast && setupFast < setupSlow && trend.setup.strong)
    : !(Number.isFinite(setupFast) && Number.isFinite(setupSlow) && Number.isFinite(close) && close > setupFast && setupFast > setupSlow && trend.setup.strong);
  const passed = sweep.passed && !blockedLevel && turn.passed && noStrongSameDirectionTrend && notChasingTrend;
  const score = sweep.score
    + turn.score
    + (blockedLevel ? -0.08 : 0)
    + (noStrongSameDirectionTrend ? 0.025 : -0.06)
    + (notChasingTrend ? 0.02 : -0.04)
    + (trend.macro.bias === 'NEUTRAL' ? 0.01 : 0);
  return {
    passed,
    reasonCode: passed ? null : blockedLevel ? 'SWEEP_LEVEL_BLOCKED' : 'SWEEP_REVERSAL_NOT_READY',
    score,
    sweep,
    turn,
    blockedLevel,
    strongContinuationAgainstSweep,
    notChasingTrend,
  };
}

function buildDistances(atr, parameters, spreadInfo = {}) {
  const spread = Math.max(0, toNumber(spreadInfo.spread, 0));
  return buildDistancesFromMultipliers({
    atr,
    parameters,
    spread,
    tpAtrMultiplier: parameters.tpAtrMultiplier,
    slAtrMultiplier: parameters.slAtrMultiplier,
  });
}

function buildDistancesFromMultipliers({
  atr,
  parameters,
  spread = 0,
  tpAtrMultiplier,
  slAtrMultiplier,
}) {
  const rawTp = clamp(atr * tpAtrMultiplier, parameters.minTpPoints, parameters.maxTpPoints);
  const rawSl = clamp(atr * slAtrMultiplier, parameters.minSlPoints, parameters.maxSlPoints);
  let tpDistance = rawTp;
  let slDistance = rawSl;
  let riskReward = tpDistance / slDistance;
  if (riskReward < parameters.minRiskReward) {
    tpDistance = Math.min(parameters.maxTpPoints, slDistance * parameters.minRiskReward);
    riskReward = tpDistance / slDistance;
  }
  if (riskReward > parameters.maxRiskReward) {
    tpDistance = Math.max(parameters.minTpPoints, slDistance * parameters.maxRiskReward);
    riskReward = tpDistance / slDistance;
  }
  const breakevenProbability = (slDistance + spread) / Math.max(0.0001, tpDistance + slDistance);
  const costAdjustedMinProbability = clamp(Math.max(
    parameters.minCostAdjustedProbability,
    breakevenProbability + parameters.costProbabilityBuffer
  ), 0.01, 0.99);
  return {
    tpDistance,
    slDistance,
    riskReward,
    spread,
    breakevenProbability,
    costAdjustedMinProbability,
  };
}

function buildSideDistances({ side, atr, parameters, spreadInfo = {}, fallbackDistances }) {
  const tpAtrMultiplier = side === 'BUY'
    ? parameters.buyTpAtrMultiplier
    : parameters.sellTpAtrMultiplier;
  const slAtrMultiplier = side === 'BUY'
    ? parameters.buySlAtrMultiplier
    : parameters.sellSlAtrMultiplier;
  if (!(tpAtrMultiplier > 0) && !(slAtrMultiplier > 0)) return fallbackDistances;
  return buildDistancesFromMultipliers({
    atr,
    parameters,
    spread: Math.max(0, toNumber(spreadInfo.spread, 0)),
    tpAtrMultiplier: tpAtrMultiplier > 0 ? tpAtrMultiplier : parameters.tpAtrMultiplier,
    slAtrMultiplier: slAtrMultiplier > 0 ? slAtrMultiplier : parameters.slAtrMultiplier,
  });
}

function evaluateSideProbability({
  side,
  entryCandles,
  setupCandles,
  currentBar,
  atr,
  trend,
  vwapInfo,
  volatility,
  spreadInfo,
  session,
  levels,
  parameters,
}) {
  const pullback = evaluateTrendPullback({
    side,
    entryCandles,
    setupCandles,
    currentBar,
    atr,
    vwap: vwapInfo.vwap,
    trend,
    parameters,
  });
  const sweep = evaluateSweepReversal({
    side,
    entryCandles,
    setupCandles,
    currentBar,
    atr,
    trend,
    levels,
    parameters,
  });
  const preferredMode = pullback.passed ? 'TREND_PULLBACK' : sweep.passed ? 'SWEEP_REVERSAL' : 'NO_TRADE';
  const modeScore = Math.max(pullback.score || -0.08, sweep.score || -0.08);
  let probability = 0.42;
  probability += modeScore;
  probability += volatility.passed ? volatility.score : -0.06;
  probability += spreadInfo.passed ? spreadInfo.score : -0.07;
  probability += session.passed ? 0.02 : -0.06;
  if (vwapInfo.bars < parameters.minVwapBars) probability -= 0.03;
  if (preferredMode === 'SWEEP_REVERSAL') probability += 0.015;
  const clampedProbability = round(clamp(probability, 0.05, 0.9), 4);
  return {
    side,
    mode: preferredMode,
    probability: clampedProbability,
    passedCore: pullback.passed || sweep.passed,
    pullback,
    sweep,
    scoreBreakdown: {
      base: 0.42,
      mode: round(modeScore, 4),
      volatility: volatility.passed ? round(volatility.score, 4) : -0.06,
      spread: spreadInfo.passed ? round(spreadInfo.score, 4) : -0.07,
      session: session.passed ? 0.02 : -0.06,
      vwapBars: vwapInfo.bars < parameters.minVwapBars ? -0.03 : 0,
    },
  };
}

function getOpenPositionSide(openPosition = {}) {
  const raw = String(openPosition.side || openPosition.signal || openPosition.type || openPosition.direction || '').toUpperCase();
  if (raw === 'BUY' || raw === 'LONG') return 'BUY';
  if (raw === 'SELL' || raw === 'SHORT') return 'SELL';
  return null;
}

function getConsecutiveLosses(closedTrades = []) {
  let count = 0;
  for (let index = closedTrades.length - 1; index >= 0; index -= 1) {
    if (toNumber(closedTrades[index]?.pnl, 0) < 0) count += 1;
    else break;
  }
  return count;
}

function checkRiskGuards(context = {}, parameters = {}) {
  const barsSinceLastExit = toNumber(context.barsSinceLastExit, null);
  const lastReason = String(context.lastClosedTrade?.exitReason || '').toUpperCase();
  if (Number.isFinite(barsSinceLastExit) && barsSinceLastExit < parameters.cooldownBarsAfterAnyExit) {
    return { blocked: true, reasonCode: 'COOLDOWN_AFTER_EXIT' };
  }
  if (Number.isFinite(barsSinceLastExit) && lastReason.includes('SL') && barsSinceLastExit < parameters.cooldownBarsAfterSL) {
    return { blocked: true, reasonCode: 'COOLDOWN_AFTER_SL' };
  }
  const todayTrades = Array.isArray(context.todayTrades) ? context.todayTrades : [];
  if (parameters.maxDailyTrades > 0 && todayTrades.length >= parameters.maxDailyTrades) {
    return { blocked: true, reasonCode: 'MAX_DAILY_TRADES' };
  }
  const todayClosedTrades = Array.isArray(context.todayClosedTrades) ? context.todayClosedTrades : [];
  const todayLosses = todayClosedTrades.filter((trade) => toNumber(trade.pnl, 0) < 0).length;
  if (parameters.maxDailyLosses > 0 && todayLosses >= parameters.maxDailyLosses) {
    return { blocked: true, reasonCode: 'MAX_DAILY_LOSSES' };
  }
  const consecutiveLosses = getConsecutiveLosses(todayClosedTrades);
  if (
    parameters.maxConsecutiveLosses > 0
    && consecutiveLosses >= parameters.maxConsecutiveLosses
    && (!Number.isFinite(barsSinceLastExit) || barsSinceLastExit < parameters.lossStreakCooldownBars)
  ) {
    return { blocked: true, reasonCode: 'CONSECUTIVE_LOSS_COOLDOWN', consecutiveLosses };
  }
  return { blocked: false, todayTradeCount: todayTrades.length, todayLosses, consecutiveLosses };
}

function checkOpenPositionTimeExit(context = {}, parameters = {}) {
  if (!context.openPosition) return null;
  const currentIndex = Number(context.currentIndex);
  const entryIndex = Number(context.openPosition.entryIndex);
  if (Number.isFinite(currentIndex) && Number.isFinite(entryIndex) && currentIndex - entryIndex >= parameters.maxBarsInTrade) {
    return {
      signal: 'CLOSE',
      status: 'TRIGGERED',
      reasonCode: 'NAS100_PROBABILITY_MAX_BARS_EXIT',
      reason: 'NAS100 probability momentum scalper max bars in trade reached',
      metadata: {
        source: 'symbolCustom',
        symbolCustomName: NAS100_PROBABILITY_MOMENTUM_SCALPER_V1,
        logicName: NAS100_PROBABILITY_MOMENTUM_SCALPER_V1,
        setupType: 'nas100_probability_momentum_scalper',
        exitRule: 'MAX_BARS_IN_TRADE',
      },
    };
  }
  const currentEpoch = toEpoch(getCandleTime(context.currentBar || {}));
  const entryEpoch = toEpoch(context.openPosition.entryTime || context.openPosition.openTime || context.openPosition.createdAt);
  if (currentEpoch != null && entryEpoch != null) {
    const holdingMinutes = (currentEpoch - entryEpoch) / (60 * 1000);
    if (holdingMinutes >= parameters.maxMinutesInTrade) {
      return {
        signal: 'CLOSE',
        status: 'TRIGGERED',
        reasonCode: 'NAS100_PROBABILITY_TIME_EXIT',
        reason: 'NAS100 probability momentum scalper max minutes in trade reached',
        metadata: {
          source: 'symbolCustom',
          symbolCustomName: NAS100_PROBABILITY_MOMENTUM_SCALPER_V1,
          logicName: NAS100_PROBABILITY_MOMENTUM_SCALPER_V1,
          setupType: 'nas100_probability_momentum_scalper',
          exitRule: 'MAX_MINUTES_IN_TRADE',
          holdingMinutes: round(holdingMinutes, 2),
        },
      };
    }
  }
  return null;
}

function buildNoSignal({ reasonCode, reason, status = 'FILTERED', parameters = {}, debug = {} }) {
  return {
    signal: 'NONE',
    hasSignal: false,
    status,
    reasonCode,
    reason,
    filterReason: reason,
    metadata: {
      source: 'symbolCustom',
      symbolCustomName: NAS100_PROBABILITY_MOMENTUM_SCALPER_V1,
      logicName: NAS100_PROBABILITY_MOMENTUM_SCALPER_V1,
      strategyType: 'SymbolCustom',
      setupType: 'nas100_probability_momentum_scalper',
      module: 'NAS100_PROBABILITY_MOMENTUM_SCALPER',
      candidatePreset: CANDIDATE_PRESET,
      hasSignal: false,
      reasonCode,
      buyProbability: debug.buyProbability,
      sellProbability: debug.sellProbability,
      noTradeProbability: debug.noTradeProbability,
      debug: parameters.debugSignal === false ? undefined : debug,
    },
  };
}

function buildExitPlan({ atr, distances, parameters }) {
  const triggerAtrMultiple = Number.isFinite(atr) && atr > 0
    ? (distances.tpDistance * parameters.breakevenAtTpProgress) / atr
    : 1;
  return {
    breakeven: {
      enabled: true,
      triggerAtrMultiple: round(triggerAtrMultiple, 4),
      includeSpreadCompensation: true,
      extraBufferPips: 0,
    },
    trailing: {
      enabled: false,
      startAtrMultiple: 1.5,
      distanceAtrMultiple: 1,
      mode: 'atr',
    },
    partials: [],
    timeExit: {
      maxHoldMinutes: parameters.maxMinutesInTrade,
      reason: 'NAS100_PROBABILITY_MOMENTUM_TIME_EXIT',
    },
    adaptiveEvaluator: null,
  };
}

function buildSignal({
  side,
  currentBar,
  atr,
  parameters,
  distances,
  buyAssessment,
  sellAssessment,
  trend,
  volatility,
  spreadInfo,
  session,
  vwapInfo,
  levels,
  debug,
}) {
  const entry = getClose(currentBar);
  if (!Number.isFinite(entry)) {
    return buildNoSignal({
      reasonCode: 'ENTRY_PRICE_UNAVAILABLE',
      reason: 'NAS100 probability momentum entry price is unavailable',
      parameters,
      debug,
    });
  }
  const effectiveDistances = buildSideDistances({
    side,
    atr,
    parameters,
    spreadInfo,
    fallbackDistances: distances,
  });
  const sl = side === 'BUY' ? entry - effectiveDistances.slDistance : entry + effectiveDistances.slDistance;
  const tp = side === 'BUY' ? entry + effectiveDistances.tpDistance : entry - effectiveDistances.tpDistance;
  const sideAssessment = side === 'BUY' ? buyAssessment : sellAssessment;
  const oppositeAssessment = side === 'BUY' ? sellAssessment : buyAssessment;
  const probabilityEdge = round(sideAssessment.probability - oppositeAssessment.probability, 4);
  const noTradeProbability = round(clamp(1 - Math.max(buyAssessment.probability, sellAssessment.probability), 0, 1), 4);
  const mode = sideAssessment.mode;
  const minProbability = mode === 'SWEEP_REVERSAL' ? parameters.minSweepProbability : parameters.minTrendProbability;
  const minEdge = mode === 'SWEEP_REVERSAL' ? parameters.minSweepProbabilityEdge : parameters.minTrendProbabilityEdge;
  const marketQualityScore = round(sideAssessment.probability * 100, 2);
  const exitPlan = buildExitPlan({ atr, distances, parameters });
  const pattern = mode === 'SWEEP_REVERSAL'
    ? side === 'BUY' ? 'LOW_SWEEP_RECLAIM_PROBABILITY_REVERSAL' : 'HIGH_SWEEP_REJECT_PROBABILITY_REVERSAL'
    : side === 'BUY' ? 'BULL_TREND_PULLBACK_PROBABILITY_CONTINUATION' : 'BEAR_TREND_PULLBACK_PROBABILITY_CONTINUATION';
  const metadata = {
    source: 'symbolCustom',
    symbolCustomName: NAS100_PROBABILITY_MOMENTUM_SCALPER_V1,
    logicName: NAS100_PROBABILITY_MOMENTUM_SCALPER_V1,
    strategyType: 'SymbolCustom',
    setupType: 'nas100_probability_momentum_scalper',
    module: 'NAS100_PROBABILITY_MOMENTUM_SCALPER',
    candidatePreset: CANDIDATE_PRESET,
    hasSignal: true,
    side,
    mode,
    marketMode: mode,
    pattern,
    entry,
    entryPrice: entry,
    sl,
    tp,
    stopLoss: sl,
    takeProfit: tp,
    slDistance: effectiveDistances.slDistance,
    tpDistance: effectiveDistances.tpDistance,
    riskReward: effectiveDistances.riskReward,
    lookaheadMinutes: parameters.lookaheadMinutes,
    confidence: sideAssessment.probability,
    buyProbability: buyAssessment.probability,
    sellProbability: sellAssessment.probability,
    noTradeProbability,
    probabilityEdge,
    minProbability,
    minProbabilityEdge: minEdge,
    costAdjustedMinProbability: effectiveDistances.costAdjustedMinProbability,
    breakevenProbability: effectiveDistances.breakevenProbability,
    trend,
    volatility,
    spreadInfo,
    session,
    vwap: vwapInfo,
    liquidityLevels: levels,
    sideAssessment,
    oppositeAssessment,
    probabilityBreakdown: {
      BUY: buyAssessment.scoreBreakdown,
      SELL: sellAssessment.scoreBreakdown,
    },
    exitPlan,
    effectiveExitPlan: exitPlan,
    debug: parameters.debugSignal === false ? undefined : debug,
  };
  return {
    signal: side,
    hasSignal: true,
    side,
    status: 'TRIGGERED',
    reasonCode: `NAS100_PROBABILITY_${mode}_${side}`,
    reason: `${side} NAS100 probability momentum scalper: ${mode} probability edge`,
    confidence: sideAssessment.probability,
    rawConfidence: sideAssessment.probability,
    marketQualityScore,
    marketQualityThreshold: round(Math.max(minProbability, effectiveDistances.costAdjustedMinProbability) * 100, 2),
    entry,
    sl: round(sl),
    tp: round(tp),
    stopLoss: round(sl),
    takeProfit: round(tp),
    riskReward: round(effectiveDistances.riskReward, 4),
    logic: NAS100_PROBABILITY_MOMENTUM_SCALPER_V1,
    pattern,
    exitPlan,
    effectiveExitPlan: exitPlan,
    metadata,
  };
}

function getAssessmentTurn(assessment = {}) {
  if (assessment.mode === 'TREND_PULLBACK') return assessment.pullback?.turn || {};
  if (assessment.mode === 'SWEEP_REVERSAL') return assessment.sweep?.turn || {};
  return {};
}

function getMinTrendSeparationAtr(trend = {}) {
  const setupSeparation = Math.abs(toNumber(trend?.setup?.separationAtr, NaN));
  const higherSeparation = Math.abs(toNumber(trend?.higher?.separationAtr, NaN));
  const values = [setupSeparation, higherSeparation].filter(Number.isFinite);
  return values.length ? Math.min(...values) : null;
}

function evaluateHourSidePatternGate(candidate = {}, currentUtcHour = null, parameters = {}, trend = null) {
  if (!Number.isInteger(currentUtcHour)) return { passed: true, reasonCode: null };
  const side = candidate.side;
  const blockedHours = side === 'BUY' ? parameters.blockedBuyUtcHours : parameters.blockedSellUtcHours;
  if (Array.isArray(blockedHours) && blockedHours.includes(currentUtcHour)) {
    return { passed: false, reasonCode: `${side}_UTC_HOUR_BLOCKED`, currentUtcHour };
  }

  const maxTrendSeparation = parameters.maxTrendSeparationByUtcHour?.[currentUtcHour];
  if (Number.isFinite(maxTrendSeparation)) {
    const minTrendSeparationAtr = getMinTrendSeparationAtr(trend);
    if (Number.isFinite(minTrendSeparationAtr) && minTrendSeparationAtr >= maxTrendSeparation) {
      return {
        passed: false,
        reasonCode: `UTC_HOUR_TREND_TOO_EXTENDED`,
        currentUtcHour,
        minTrendSeparationAtr,
        maxTrendSeparationAtr: maxTrendSeparation,
      };
    }
  }

  const wickBlockedHours = side === 'BUY'
    ? parameters.blockedWickTurnBuyUtcHours
    : parameters.blockedWickTurnSellUtcHours;
  if (Array.isArray(wickBlockedHours) && wickBlockedHours.includes(currentUtcHour)) {
    const turn = getAssessmentTurn(candidate.assessment);
    if (turn.wickPassed === true) {
      return {
        passed: false,
        reasonCode: `${side}_UTC_HOUR_WICK_TURN_BLOCKED`,
        currentUtcHour,
        wickPassed: true,
      };
    }
  }

  const strongTurnHours = side === 'BUY'
    ? parameters.requireStrongTurnBuyUtcHours
    : parameters.requireStrongTurnSellUtcHours;
  if (Array.isArray(strongTurnHours) && strongTurnHours.includes(currentUtcHour)) {
    const turn = getAssessmentTurn(candidate.assessment);
    const strongTurn = turn.wickPassed === true && turn.directionalRatioPassed === true;
    if (!strongTurn) {
      return {
        passed: false,
        reasonCode: `${side}_UTC_HOUR_REQUIRES_STRONG_TURN`,
        currentUtcHour,
        wickPassed: turn.wickPassed === true,
        directionalRatioPassed: turn.directionalRatioPassed === true,
      };
    }
  }

  return { passed: true, reasonCode: null, currentUtcHour };
}

function pickBestCandidate({ buyAssessment, sellAssessment, distances, parameters, currentUtcHour = null, trend = null }) {
  const buyEdge = buyAssessment.probability - sellAssessment.probability;
  const sellEdge = sellAssessment.probability - buyAssessment.probability;
  const candidates = [];
  if (parameters.enableBuy) {
    const minProbability = buyAssessment.mode === 'SWEEP_REVERSAL' ? parameters.minSweepProbability : parameters.minTrendProbability;
    const minEdge = buyAssessment.mode === 'SWEEP_REVERSAL' ? parameters.minSweepProbabilityEdge : parameters.minTrendProbabilityEdge;
    candidates.push({ side: 'BUY', assessment: buyAssessment, edge: buyEdge, minProbability, minEdge });
  }
  if (parameters.enableSell) {
    const minProbability = sellAssessment.mode === 'SWEEP_REVERSAL' ? parameters.minSweepProbability : parameters.minTrendProbability;
    const minEdge = sellAssessment.mode === 'SWEEP_REVERSAL' ? parameters.minSweepProbabilityEdge : parameters.minTrendProbabilityEdge;
    candidates.push({ side: 'SELL', assessment: sellAssessment, edge: sellEdge, minProbability, minEdge });
  }
  return candidates
    .filter((candidate) => candidate.assessment.passedCore)
    .filter((candidate) => candidate.assessment.mode !== 'NO_TRADE')
    .filter((candidate) => candidate.assessment.probability >= Math.max(candidate.minProbability, distances.costAdjustedMinProbability))
    .filter((candidate) => candidate.edge >= candidate.minEdge)
    .filter((candidate) => candidate.assessment.probability * 100 >= parameters.minSignalScore)
    .filter((candidate) => evaluateHourSidePatternGate(candidate, currentUtcHour, parameters, trend).passed)
    .sort((left, right) => {
      if (right.assessment.probability !== left.assessment.probability) {
        return right.assessment.probability - left.assessment.probability;
      }
      return right.edge - left.edge;
    })[0] || null;
}

class Nas100ProbabilityMomentumScalperV1 extends BaseSymbolCustom {
  constructor() {
    super({
      name: NAS100_PROBABILITY_MOMENTUM_SCALPER_V1,
      symbol: 'NAS100',
      description: 'NAS100 probability momentum scalper using trend pullback first, strict liquidity sweep reversal second, dynamic ATR TP/SL, and cost-adjusted hit-TP-first probabilities.',
    });
    this.candidatePreset = CANDIDATE_PRESET;
    this.setupType = 'nas100_probability_momentum_scalper';
    this.allowLiveAnalysis = false;
  }

  getDefaultParameterSchema() {
    return cloneValue(buildDefaultParameterSchema());
  }

  getDefaultParameters() {
    return buildDefaultParameters();
  }

  normalizeParameters(raw) {
    return normalizeParameters(raw);
  }

  analyze(context = {}) {
    const parameters = normalizeParameters(context.parameters || {});
    const scope = String(context.scope || 'backtest').toLowerCase();
    if (scope === 'live' && context.liveAnalysisAllowed !== true) {
      return {
        signal: 'NONE',
        status: 'BLOCKED',
        reasonCode: 'SYMBOL_CUSTOM_LIVE_NOT_ALLOWED',
        reason: LIVE_BLOCKED_REASON,
        metadata: {
          source: 'symbolCustom',
          symbolCustomName: NAS100_PROBABILITY_MOMENTUM_SCALPER_V1,
          logicName: NAS100_PROBABILITY_MOMENTUM_SCALPER_V1,
          setupType: 'nas100_probability_momentum_scalper',
          module: 'NAS100_PROBABILITY_MOMENTUM_SCALPER',
        },
      };
    }
    if (!['backtest', 'paper', 'live'].includes(scope)) {
      return buildNoSignal({
        reasonCode: 'SCOPE_NOT_SUPPORTED',
        reason: 'NAS100 probability momentum scalper supports backtest, paper, and live scopes only',
        status: 'BLOCKED',
        parameters,
        debug: { scope },
      });
    }
    if (!parameters.enabled) {
      return buildNoSignal({
        reasonCode: 'STRATEGY_DISABLED',
        reason: 'NAS100 probability momentum scalper parameter enabled=false',
        status: 'FILTERED',
        parameters,
      });
    }
    const symbol = context.symbol || this.symbol;
    if (!isNas100Symbol(symbol)) {
      return buildNoSignal({
        reasonCode: 'SYMBOL_NOT_SUPPORTED',
        reason: 'NAS100 probability momentum scalper only supports NAS100 symbols',
        status: 'FILTERED',
        parameters,
        debug: { symbol },
      });
    }

    const entryCandlesRaw = Array.isArray(context.candles?.entry) ? context.candles.entry : [];
    const setupCandlesRaw = Array.isArray(context.candles?.setup) && context.candles.setup.length
      ? context.candles.setup
      : entryCandlesRaw;
    const higherCandlesRaw = Array.isArray(context.candles?.higher) && context.candles.higher.length
      ? context.candles.higher
      : setupCandlesRaw;
    const macroCandlesRaw = Array.isArray(context.candles?.macro) && context.candles.macro.length
      ? context.candles.macro
      : Array.isArray(context.candles?.h1) && context.candles.h1.length
        ? context.candles.h1
        : higherCandlesRaw;
    const entryCandles = entryCandlesRaw.length ? entryCandlesRaw : setupCandlesRaw;
    const setupCandles = setupCandlesRaw.length ? setupCandlesRaw : entryCandles;
    const higherCandles = higherCandlesRaw.length ? higherCandlesRaw : setupCandles;
    const macroCandles = macroCandlesRaw.length ? macroCandlesRaw : higherCandles;
    const currentBar = context.currentBar || entryCandles[entryCandles.length - 1] || {};

    const openPositionTimeExit = checkOpenPositionTimeExit({ ...context, currentBar }, parameters);
    if (openPositionTimeExit) return openPositionTimeExit;

    const minEntryBars = Math.max(
      parameters.entryFastEmaPeriod + parameters.pullbackLookbackBars + 4,
      parameters.longAtrPeriod + 4,
      parameters.liquidityLookbackBars / 2
    );
    const minSetupBars = Math.max(parameters.setupSlowEmaPeriod + parameters.trendSlopeLookbackBars + 6, parameters.longAtrPeriod + 4);
    const minHigherBars = parameters.higherSlowEmaPeriod + parameters.trendSlopeLookbackBars + 6;
    const minMacroBars = Math.min(parameters.macroSlowEmaPeriod + parameters.trendSlopeLookbackBars + 6, minHigherBars);
    if (
      entryCandles.length < minEntryBars
      || setupCandles.length < minSetupBars
      || higherCandles.length < minHigherBars
      || macroCandles.length < minMacroBars
    ) {
      return buildNoSignal({
        reasonCode: 'NOT_ENOUGH_CANDLES',
        reason: 'Not enough M1/M5/M15/H1 candles for NAS100 probability momentum analysis',
        status: 'NO_SETUP',
        parameters,
        debug: {
          entryCandles: entryCandles.length,
          setupCandles: setupCandles.length,
          higherCandles: higherCandles.length,
          macroCandles: macroCandles.length,
          minEntryBars,
          minSetupBars,
          minHigherBars,
          minMacroBars,
        },
      });
    }

    const session = isWithinSession(context, currentBar, parameters);
    if (!session.passed && !context.openPosition) {
      return buildNoSignal({
        reasonCode: session.reasonCode || 'UTC_SESSION_FILTERED',
        reason: 'Current UTC time is outside NAS100 probability momentum entry sessions',
        status: 'FILTERED',
        parameters,
        debug: session,
      });
    }
    if (parameters.blockNewsWindow && (context.isNewsBlackout || context.newsFilter?.isNewsBlackout) && !context.openPosition) {
      return buildNoSignal({
        reasonCode: 'NEWS_BLACKOUT',
        reason: `News blackout: ${context.newsReason || context.newsFilter?.newsReason || 'active'}`,
        status: 'FILTERED',
        parameters,
        debug: { isNewsBlackout: true, newsReason: context.newsReason || context.newsFilter?.newsReason || null },
      });
    }
    if (!context.openPosition) {
      const guard = checkRiskGuards(context, parameters);
      if (guard.blocked) {
        return buildNoSignal({
          reasonCode: guard.reasonCode,
          reason: 'NAS100 probability momentum risk guard is active',
          status: 'FILTERED',
          parameters,
          debug: guard,
        });
      }
    }

    const entryWindow = Math.max(parameters.liquidityLookbackBars + 10, parameters.longAtrPeriod + parameters.pullbackLookbackBars + 20);
    const setupWindow = Math.max(parameters.setupSlowEmaPeriod + parameters.longAtrPeriod + 30, 150);
    const higherWindow = Math.max(parameters.higherSlowEmaPeriod + parameters.trendSlopeLookbackBars + 30, 100);
    const macroWindow = Math.max(parameters.macroSlowEmaPeriod + parameters.trendSlopeLookbackBars + 30, 80);
    const entrySlice = entryCandles.slice(-entryWindow);
    const setupSlice = setupCandles.slice(-setupWindow);
    const higherSlice = higherCandles.slice(-higherWindow);
    const macroSlice = macroCandles.slice(-macroWindow);
    const entryIndex = entrySlice.length - 1;
    const setupIndex = setupSlice.length - 1;

    const atr = latestAtr(setupSlice, parameters.atrPeriod);
    const longAtr = latestAtr(setupSlice, parameters.longAtrPeriod);
    const shortAtr = simpleAtr(setupSlice, parameters.shortAtrPeriod);
    const volatility = evaluateVolatility({ atr, longAtr, shortAtr, parameters });
    if (!volatility.passed && !context.openPosition) {
      return buildNoSignal({
        reasonCode: volatility.reasonCode,
        reason: 'ATR regime is not suitable for NAS100 probability momentum scalping',
        status: 'FILTERED',
        parameters,
        debug: volatility,
      });
    }
    const spreadInfo = resolveSpreadInfo(entrySlice, entryIndex, atr, parameters);
    if (!spreadInfo.passed && !context.openPosition) {
      return buildNoSignal({
        reasonCode: spreadInfo.reasonCode || 'SPREAD_TOO_WIDE',
        reason: 'Spread is too wide or abnormal for NAS100 probability momentum scalping',
        status: 'FILTERED',
        parameters,
        debug: { ...spreadInfo, atr },
      });
    }
    const vwapInfo = calculateSessionVwap(setupSlice, setupIndex, parameters);
    if (vwapInfo.bars < parameters.minVwapBars && !context.openPosition) {
      return buildNoSignal({
        reasonCode: 'VWAP_SESSION_TOO_THIN',
        reason: 'Session VWAP has too few bars for NAS100 probability momentum analysis',
        status: 'NO_SETUP',
        parameters,
        debug: { vwapInfo },
      });
    }
    const trend = buildTrendState({
      setupCandles: setupSlice,
      higherCandles: higherSlice,
      macroCandles: macroSlice,
      atr,
      parameters,
    });
    const levels = buildLiquidityLevels(entrySlice, entryIndex, parameters);
    const distances = buildDistances(atr, parameters, spreadInfo);
    const buyAssessment = evaluateSideProbability({
      side: 'BUY',
      entryCandles: entrySlice,
      setupCandles: setupSlice,
      currentBar,
      atr,
      trend,
      vwapInfo,
      volatility,
      spreadInfo,
      session,
      levels,
      parameters,
    });
    const sellAssessment = evaluateSideProbability({
      side: 'SELL',
      entryCandles: entrySlice,
      setupCandles: setupSlice,
      currentBar,
      atr,
      trend,
      vwapInfo,
      volatility,
      spreadInfo,
      session,
      levels,
      parameters,
    });
    const noTradeProbability = round(clamp(1 - Math.max(buyAssessment.probability, sellAssessment.probability), 0, 1), 4);
    const debug = {
      scope,
      symbol,
      currentUtcHour: session.currentUtcHour,
      entryTimeframe: context.timeframes?.entryTimeframe || parameters.entryTimeframe,
      setupTimeframe: context.timeframes?.setupTimeframe || parameters.setupTimeframe,
      higherTimeframe: context.timeframes?.higherTimeframe || parameters.higherTimeframe,
      macroTimeframe: context.timeframes?.macroTimeframe || parameters.macroTimeframe,
      atr,
      longAtr,
      shortAtr,
      distances,
      session,
      spreadInfo,
      volatility,
      vwapInfo,
      trend,
      levels,
      buyAssessment,
      sellAssessment,
      buyProbability: buyAssessment.probability,
      sellProbability: sellAssessment.probability,
      noTradeProbability,
      parameters: cloneValue(parameters),
    };

    if (context.openPosition) {
      const openSide = getOpenPositionSide(context.openPosition);
      const currentAssessment = openSide === 'BUY' ? buyAssessment : openSide === 'SELL' ? sellAssessment : null;
      const oppositeAssessment = openSide === 'BUY' ? sellAssessment : openSide === 'SELL' ? buyAssessment : null;
      if (
        currentAssessment
        && oppositeAssessment
        && (
          currentAssessment.probability < parameters.exitProbabilityFloor
          || oppositeAssessment.probability - currentAssessment.probability >= parameters.exitProbabilityEdge
        )
      ) {
        return {
          signal: 'CLOSE',
          status: 'TRIGGERED',
          reasonCode: 'NAS100_PROBABILITY_REVERSAL_EXIT',
          reason: 'NAS100 probability momentum edge reversed after entry',
          metadata: {
            source: 'symbolCustom',
            symbolCustomName: NAS100_PROBABILITY_MOMENTUM_SCALPER_V1,
            logicName: NAS100_PROBABILITY_MOMENTUM_SCALPER_V1,
            setupType: 'nas100_probability_momentum_scalper',
            exitRule: 'PROBABILITY_REVERSAL',
            openSide,
            buyProbability: buyAssessment.probability,
            sellProbability: sellAssessment.probability,
            noTradeProbability,
          },
        };
      }
      return buildNoSignal({
        reasonCode: 'OPEN_POSITION_MANAGED',
        reason: 'Open NAS100 probability momentum position remains managed by SL/TP, delayed breakeven, time stop, and probability reversal guard',
        status: 'NO_SETUP',
        parameters,
        debug,
      });
    }

    const candidate = pickBestCandidate({
      buyAssessment,
      sellAssessment,
      distances,
      parameters,
      currentUtcHour: session.currentUtcHour,
      trend,
    });
    if (!candidate) {
      return buildNoSignal({
        reasonCode: 'NO_TRADE_PROBABILITY_DOMINANT',
        reason: 'Neither NAS100 BUY nor SELL has enough cost-adjusted hit-TP-first probability edge',
        status: 'NO_SETUP',
        parameters,
        debug,
      });
    }

    return buildSignal({
      side: candidate.side,
      currentBar,
      atr,
      parameters,
      distances,
      buyAssessment,
      sellAssessment,
      trend,
      volatility,
      spreadInfo,
      session,
      vwapInfo,
      levels,
      debug,
    });
  }
}

Nas100ProbabilityMomentumScalperV1.NAS100_PROBABILITY_MOMENTUM_SCALPER_V1 = NAS100_PROBABILITY_MOMENTUM_SCALPER_V1;
Nas100ProbabilityMomentumScalperV1.NAS100_PROBABILITY_MOMENTUM_SCALPER_V1_VERSION = NAS100_PROBABILITY_MOMENTUM_SCALPER_V1_VERSION;
Nas100ProbabilityMomentumScalperV1.CANDIDATE_PRESET = CANDIDATE_PRESET;
Nas100ProbabilityMomentumScalperV1.DEFAULTS = DEFAULTS;
Nas100ProbabilityMomentumScalperV1._internals = {
  buildDistances,
  buildSideDistances,
  buildLiquidityLevels,
  buildTrendState,
  calculateSessionVwap,
  detectLiquiditySweep,
  evaluateSideProbability,
  evaluateSweepReversal,
  evaluateTrendPullback,
  evaluateHourSidePatternGate,
  getMinTrendSeparationAtr,
  isSweepLevelBlocked,
  isSweepSideEnabled,
  normalizeParameters,
};

module.exports = Nas100ProbabilityMomentumScalperV1;
module.exports.NAS100_PROBABILITY_MOMENTUM_SCALPER_V1 = NAS100_PROBABILITY_MOMENTUM_SCALPER_V1;
module.exports.NAS100_PROBABILITY_MOMENTUM_SCALPER_V1_VERSION = NAS100_PROBABILITY_MOMENTUM_SCALPER_V1_VERSION;
module.exports.CANDIDATE_PRESET = CANDIDATE_PRESET;
