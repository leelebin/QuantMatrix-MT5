const BaseSymbolCustom = require('../BaseSymbolCustom');
const { getTimeframeDurationMs } = require('../../utils/timeframe');

const XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1 = 'XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1';
const XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1_VERSION = 1;
const CANDIDATE_PRESET = 'xauusd_m5_asia_range_breakout_ln_ny_v1';
const LIVE_BLOCKED_REASON = 'XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1 live execution is blocked until dedicated validation passes';

const DEFAULT_PARAMETER_SCHEMA = Object.freeze([
  { key: 'logicId', label: 'Logic ID', type: 'string', defaultValue: XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1 },
  { key: 'mode', label: 'Mode', type: 'string', defaultValue: 'SYMBOLCUSTOM' },
  { key: 'source', label: 'Source', type: 'string', defaultValue: 'symbolCustom' },
  { key: 'symbol', label: 'Symbol', type: 'string', defaultValue: 'XAUUSD' },
  { key: 'enabled', label: 'Enabled', type: 'boolean', defaultValue: false },
  { key: 'setupTimeframe', label: 'Setup Timeframe', type: 'string', defaultValue: '15m' },
  { key: 'entryTimeframe', label: 'Entry Timeframe', type: 'string', defaultValue: '5m' },
  { key: 'higherTimeframe', label: 'Higher Timeframe', type: 'string', defaultValue: '1h' },
  { key: 'enableBuy', label: 'Enable BUY', type: 'boolean', defaultValue: true },
  { key: 'enableSell', label: 'Enable SELL', type: 'boolean', defaultValue: true },
  { key: 'asiaRangeStartUtcHour', label: 'Asia Range Start UTC Hour', type: 'number', defaultValue: 0, min: 0, max: 23, step: 1 },
  { key: 'asiaRangeEndUtcHour', label: 'Asia Range End UTC Hour', type: 'number', defaultValue: 7, min: 1, max: 24, step: 1 },
  { key: 'entrySessionRangesUtc', label: 'Entry Session Ranges UTC', type: 'json', defaultValue: [[7, 12], [13, 18]] },
  { key: 'minAsiaRangeBars', label: 'Minimum Asia Range Bars', type: 'number', defaultValue: 36, min: 6, max: 160, step: 1 },
  { key: 'maxAsiaRangeH1Atr', label: 'Max Asia Range / H1 ATR', type: 'number', defaultValue: 0.8, min: 0.2, max: 3, step: 0.05 },
  { key: 'breakoutBufferAtr', label: 'Breakout Buffer ATR', type: 'number', defaultValue: 0.1, min: 0, max: 1, step: 0.01 },
  { key: 'minBreakoutBodyAtr', label: 'Min Breakout Body ATR', type: 'number', defaultValue: 0.4, min: 0, max: 2, step: 0.05 },
  { key: 'maxOppositeWickBodyRatio', label: 'Max Opposite Wick / Body', type: 'number', defaultValue: 1.2, min: 0, max: 5, step: 0.1 },
  { key: 'atrPeriod', label: 'ATR Period', type: 'number', defaultValue: 14, min: 5, max: 50, step: 1 },
  { key: 'atrMedianLookbackBars', label: 'ATR Median Lookback Bars', type: 'number', defaultValue: 5760, min: 20, max: 20000, step: 20 },
  { key: 'minAtrMedianSamples', label: 'Minimum ATR Median Samples', type: 'number', defaultValue: 120, min: 20, max: 2000, step: 10 },
  { key: 'minAtrMedianRatio', label: 'Min ATR / Median ATR', type: 'number', defaultValue: 1, min: 0.1, max: 2, step: 0.05 },
  { key: 'rejectIfAtrMedianUnavailable', label: 'Reject If ATR Median Unavailable', type: 'boolean', defaultValue: false },
  { key: 'm15FastEmaPeriod', label: 'M15 Fast EMA Period', type: 'number', defaultValue: 20, min: 5, max: 80, step: 1 },
  { key: 'm15SlowEmaPeriod', label: 'M15 Slow EMA Period', type: 'number', defaultValue: 50, min: 10, max: 160, step: 5 },
  { key: 'higherFastEmaPeriod', label: 'H1 Fast EMA Period', type: 'number', defaultValue: 20, min: 5, max: 80, step: 1 },
  { key: 'higherSlowEmaPeriod', label: 'H1 Slow EMA Period', type: 'number', defaultValue: 50, min: 10, max: 200, step: 5 },
  { key: 'strongReverseTrendAtr', label: 'Strong Reverse Trend ATR', type: 'number', defaultValue: 0.8, min: 0, max: 5, step: 0.05 },
  { key: 'stopMode', label: 'Stop Mode', type: 'string', defaultValue: 'swing_or_atr' },
  { key: 'swingLookbackBars', label: 'Swing Lookback Bars', type: 'number', defaultValue: 12, min: 3, max: 80, step: 1 },
  { key: 'slAtrMultiplier', label: 'SL ATR Multiplier', type: 'number', defaultValue: 1, min: 0.5, max: 3, step: 0.05 },
  { key: 'minStopAtr', label: 'Minimum Stop ATR', type: 'number', defaultValue: 0.8, min: 0.2, max: 3, step: 0.05 },
  { key: 'maxSwingStopAtr', label: 'Max Swing Stop ATR', type: 'number', defaultValue: 1.8, min: 0.5, max: 5, step: 0.05 },
  { key: 'tp1R', label: 'TP1 R', type: 'number', defaultValue: 1.2, min: 0.5, max: 5, step: 0.1 },
  { key: 'tp2R', label: 'TP2 R', type: 'number', defaultValue: 2, min: 1, max: 8, step: 0.1 },
  { key: 'maxBarsInTrade', label: 'Max Bars In Trade', type: 'number', defaultValue: 72, min: 6, max: 240, step: 1 },
  { key: 'maxMinutesInTrade', label: 'Max Minutes In Trade', type: 'number', defaultValue: 720, min: 30, max: 2880, step: 30 },
  { key: 'cooldownBarsAfterAnyExit', label: 'Cooldown Bars After Any Exit', type: 'number', defaultValue: 6, min: 0, max: 120, step: 1 },
  { key: 'cooldownBarsAfterSL', label: 'Cooldown Bars After SL', type: 'number', defaultValue: 24, min: 0, max: 240, step: 1 },
  { key: 'maxDailyTrades', label: 'Max Daily Trades', type: 'number', defaultValue: 2, min: 0, max: 10, step: 1 },
  { key: 'maxDailyLosses', label: 'Max Daily Losses', type: 'number', defaultValue: 2, min: 0, max: 8, step: 1 },
  { key: 'maxConsecutiveLosses', label: 'Max Consecutive Losses', type: 'number', defaultValue: 2, min: 0, max: 8, step: 1 },
  { key: 'useSpreadFilter', label: 'Use Spread Filter', type: 'boolean', defaultValue: true },
  { key: 'spreadMaxPoints', label: 'Max Spread Points', type: 'number', defaultValue: 60, min: 0, max: 300, step: 1 },
  { key: 'spreadPointSize', label: 'Spread Point Size', type: 'number', defaultValue: 0.01, min: 0.00001, max: 1, step: 0.00001 },
  { key: 'spreadAtrMaxRatio', label: 'Max Spread ATR Ratio', type: 'number', defaultValue: 0.08, min: 0, max: 0.5, step: 0.005 },
  { key: 'rejectIfSpreadUnavailable', label: 'Reject If Spread Unavailable', type: 'boolean', defaultValue: false },
  { key: 'blockNewsWindow', label: 'Block News Window', type: 'boolean', defaultValue: true },
  { key: 'minSignalScore', label: 'Min Signal Score', type: 'number', defaultValue: 72, min: 40, max: 100, step: 1 },
  { key: 'debugSignal', label: 'Debug Signal', type: 'boolean', defaultValue: true },
]);

function cloneValue(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function toNumber(value, fallback = null) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function toInteger(value, fallback) {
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
  return DEFAULT_PARAMETER_SCHEMA.reduce((params, field) => {
    params[field.key] = cloneValue(field.defaultValue);
    return params;
  }, {});
}

function parseHourRanges(value) {
  if (!Array.isArray(value)) return [];
  return value.reduce((ranges, range) => {
    if (!Array.isArray(range) || range.length < 2) return ranges;
    const start = Math.max(0, Math.min(23, toInteger(range[0], -1)));
    const end = Math.max(0, Math.min(24, toInteger(range[1], -1)));
    if (start < 0 || end < 0 || start === end) return ranges;
    ranges.push([start, end]);
    return ranges;
  }, []);
}

function normalizeParameters(rawParameters = {}) {
  const merged = {
    ...buildDefaultParameters(),
    ...(rawParameters || {}),
  };

  return {
    ...merged,
    enabled: toBoolean(merged.enabled, false),
    enableBuy: toBoolean(merged.enableBuy, true),
    enableSell: toBoolean(merged.enableSell, true),
    asiaRangeStartUtcHour: Math.max(0, Math.min(23, toInteger(merged.asiaRangeStartUtcHour, 0))),
    asiaRangeEndUtcHour: Math.max(1, Math.min(24, toInteger(merged.asiaRangeEndUtcHour, 7))),
    entrySessionRangesUtc: parseHourRanges(merged.entrySessionRangesUtc),
    minAsiaRangeBars: Math.max(1, toInteger(merged.minAsiaRangeBars, 36)),
    maxAsiaRangeH1Atr: Math.max(0.01, toNumber(merged.maxAsiaRangeH1Atr, 0.8)),
    breakoutBufferAtr: Math.max(0, toNumber(merged.breakoutBufferAtr, 0.1)),
    minBreakoutBodyAtr: Math.max(0, toNumber(merged.minBreakoutBodyAtr, 0.4)),
    maxOppositeWickBodyRatio: Math.max(0, toNumber(merged.maxOppositeWickBodyRatio, 1.2)),
    atrPeriod: Math.max(2, toInteger(merged.atrPeriod, 14)),
    atrMedianLookbackBars: Math.max(1, toInteger(merged.atrMedianLookbackBars, 5760)),
    minAtrMedianSamples: Math.max(1, toInteger(merged.minAtrMedianSamples, 120)),
    minAtrMedianRatio: Math.max(0, toNumber(merged.minAtrMedianRatio, 1)),
    rejectIfAtrMedianUnavailable: toBoolean(merged.rejectIfAtrMedianUnavailable, false),
    m15FastEmaPeriod: Math.max(2, toInteger(merged.m15FastEmaPeriod, 20)),
    m15SlowEmaPeriod: Math.max(3, toInteger(merged.m15SlowEmaPeriod, 50)),
    higherFastEmaPeriod: Math.max(2, toInteger(merged.higherFastEmaPeriod, 20)),
    higherSlowEmaPeriod: Math.max(3, toInteger(merged.higherSlowEmaPeriod, 50)),
    strongReverseTrendAtr: Math.max(0, toNumber(merged.strongReverseTrendAtr, 0.8)),
    stopMode: String(merged.stopMode || 'swing_or_atr'),
    swingLookbackBars: Math.max(1, toInteger(merged.swingLookbackBars, 12)),
    slAtrMultiplier: Math.max(0.1, toNumber(merged.slAtrMultiplier, 1)),
    minStopAtr: Math.max(0.01, toNumber(merged.minStopAtr, 0.8)),
    maxSwingStopAtr: Math.max(0.01, toNumber(merged.maxSwingStopAtr, 1.8)),
    tp1R: Math.max(0.1, toNumber(merged.tp1R, 1.2)),
    tp2R: Math.max(0.1, toNumber(merged.tp2R, 2)),
    maxBarsInTrade: Math.max(1, toInteger(merged.maxBarsInTrade, 72)),
    maxMinutesInTrade: Math.max(1, toInteger(merged.maxMinutesInTrade, 720)),
    cooldownBarsAfterAnyExit: Math.max(0, toInteger(merged.cooldownBarsAfterAnyExit, 6)),
    cooldownBarsAfterSL: Math.max(0, toInteger(merged.cooldownBarsAfterSL, 24)),
    maxDailyTrades: Math.max(0, toInteger(merged.maxDailyTrades, 2)),
    maxDailyLosses: Math.max(0, toInteger(merged.maxDailyLosses, 2)),
    maxConsecutiveLosses: Math.max(0, toInteger(merged.maxConsecutiveLosses, 2)),
    useSpreadFilter: toBoolean(merged.useSpreadFilter, true),
    spreadMaxPoints: Math.max(0, toNumber(merged.spreadMaxPoints, 60)),
    spreadPointSize: Math.max(0.00001, toNumber(merged.spreadPointSize, 0.01)),
    spreadAtrMaxRatio: Math.max(0, toNumber(merged.spreadAtrMaxRatio, 0.08)),
    rejectIfSpreadUnavailable: toBoolean(merged.rejectIfSpreadUnavailable, false),
    blockNewsWindow: toBoolean(merged.blockNewsWindow, true),
    minSignalScore: Math.max(1, toInteger(merged.minSignalScore, 72)),
    debugSignal: toBoolean(merged.debugSignal, true),
  };
}

function getCandleTime(candle = {}) {
  return candle.time || candle.timestamp || candle.date || null;
}

function toEpoch(value) {
  if (!value) return null;
  const epoch = Date.parse(value);
  return Number.isFinite(epoch) ? epoch : null;
}

function getUtcHour(context = {}, candle = {}) {
  const explicit = Number(context.currentUtcHour);
  if (Number.isInteger(explicit) && explicit >= 0 && explicit <= 23) return explicit;
  const epoch = toEpoch(getCandleTime(candle));
  return epoch == null ? null : new Date(epoch).getUTCHours();
}

function getUtcDateKey(candle = {}) {
  const epoch = toEpoch(getCandleTime(candle));
  if (epoch == null) return null;
  return new Date(epoch).toISOString().slice(0, 10);
}

function getEvaluationCloseEpoch(context = {}, currentBar = {}, parameters = {}) {
  const currentEpoch = toEpoch(getCandleTime(currentBar));
  if (currentEpoch == null) return null;
  const duration = getTimeframeDurationMs(context.timeframes?.entryTimeframe || parameters.entryTimeframe);
  return currentEpoch + (duration || 0);
}

function getClosedCandlesAtEvaluation(candles = [], evaluationCloseEpoch, timeframe) {
  if (!Array.isArray(candles) || evaluationCloseEpoch == null) return candles;
  const duration = getTimeframeDurationMs(timeframe);
  if (!duration) return candles;
  let endIndex = candles.length;
  while (endIndex > 0) {
    const candleEpoch = toEpoch(getCandleTime(candles[endIndex - 1]));
    if (candleEpoch != null && candleEpoch + duration <= evaluationCloseEpoch) break;
    endIndex -= 1;
  }
  return endIndex === candles.length ? candles : candles.slice(0, endIndex);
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

function normalizeSymbol(symbol) {
  return String(symbol || '').trim().toUpperCase();
}

function isXauusdSymbol(symbol) {
  const normalized = normalizeSymbol(symbol);
  return normalized === 'XAUUSD' || /^XAUUSD[A-Z0-9._-]*$/.test(normalized);
}

function hourInRange(hour, start, end) {
  if (!Number.isInteger(hour)) return false;
  if (start < end) return hour >= start && hour < end;
  return hour >= start || hour < end;
}

function hourInRanges(hour, ranges = []) {
  if (!ranges.length) return true;
  return ranges.some(([start, end]) => hourInRange(hour, start, end));
}

function calculateEmaSeries(values = [], period = 20) {
  const safePeriod = Math.max(1, toInteger(period, 20));
  const clean = values.map((value) => toNumber(value, null));
  const result = Array(clean.length).fill(null);
  if (clean.length < safePeriod || clean.slice(0, safePeriod).some((value) => !Number.isFinite(value))) return result;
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
    return Number.isFinite(previousClose)
      ? Math.max(high - low, Math.abs(high - previousClose), Math.abs(low - previousClose))
      : high - low;
  });
  if (trueRanges.slice(1, safePeriod + 1).some((value) => !Number.isFinite(value))) return result;
  let atr = trueRanges.slice(1, safePeriod + 1).reduce((sum, value) => sum + value, 0) / safePeriod;
  result[safePeriod] = atr;
  for (let index = safePeriod + 1; index < trueRanges.length; index += 1) {
    if (!Number.isFinite(trueRanges[index])) continue;
    atr = ((atr * (safePeriod - 1)) + trueRanges[index]) / safePeriod;
    result[index] = atr;
  }
  return result;
}

function candleFingerprint(candle = {}) {
  return [
    getCandleTime(candle),
    candle.open,
    candle.high,
    candle.low,
    candle.close,
  ].join('|');
}

function resetIncrementalSeries(cache, candles, period, kind) {
  cache.source = candles;
  cache.period = period;
  cache.kind = kind;
  cache.processedLength = 0;
  cache.series = [];
  cache.seedSum = 0;
  cache.value = null;
  cache.lastFingerprint = null;
}

function canContinueIncrementalSeries(cache, candles, period, kind) {
  if (cache.source !== candles || cache.period !== period || cache.kind !== kind) return false;
  if (cache.processedLength > candles.length) return false;
  if (cache.processedLength === 0) return true;
  return cache.lastFingerprint === candleFingerprint(candles[cache.processedLength - 1]);
}

function updateIncrementalEmaSeries(cache, candles = [], period = 20) {
  const safePeriod = Math.max(1, toInteger(period, 20));
  if (!canContinueIncrementalSeries(cache, candles, safePeriod, 'ema')) {
    resetIncrementalSeries(cache, candles, safePeriod, 'ema');
  }
  const multiplier = 2 / (safePeriod + 1);
  for (let index = cache.processedLength; index < candles.length; index += 1) {
    const close = getClose(candles[index]);
    cache.series[index] = null;
    if (!Number.isFinite(close)) continue;
    if (index < safePeriod) cache.seedSum += close;
    if (index === safePeriod - 1) {
      cache.value = cache.seedSum / safePeriod;
      cache.series[index] = cache.value;
    } else if (index >= safePeriod && Number.isFinite(cache.value)) {
      cache.value = ((close - cache.value) * multiplier) + cache.value;
      cache.series[index] = cache.value;
    }
  }
  cache.processedLength = candles.length;
  cache.lastFingerprint = candles.length ? candleFingerprint(candles[candles.length - 1]) : null;
  return cache.series;
}

function updateIncrementalAtrSeries(cache, candles = [], period = 14) {
  const safePeriod = Math.max(1, toInteger(period, 14));
  if (!canContinueIncrementalSeries(cache, candles, safePeriod, 'atr')) {
    resetIncrementalSeries(cache, candles, safePeriod, 'atr');
  }
  for (let index = cache.processedLength; index < candles.length; index += 1) {
    cache.series[index] = null;
    if (index === 0) continue;
    const high = getHigh(candles[index]);
    const low = getLow(candles[index]);
    const previousClose = getClose(candles[index - 1]);
    if (![high, low, previousClose].every(Number.isFinite)) continue;
    const trueRange = Math.max(high - low, Math.abs(high - previousClose), Math.abs(low - previousClose));
    if (index <= safePeriod) cache.seedSum += trueRange;
    if (index === safePeriod) {
      cache.value = cache.seedSum / safePeriod;
      cache.series[index] = cache.value;
    } else if (index > safePeriod && Number.isFinite(cache.value)) {
      cache.value = ((cache.value * (safePeriod - 1)) + trueRange) / safePeriod;
      cache.series[index] = cache.value;
    }
  }
  cache.processedLength = candles.length;
  cache.lastFingerprint = candles.length ? candleFingerprint(candles[candles.length - 1]) : null;
  return cache.series;
}

function lowerBound(values, target) {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (values[middle] < target) low = middle + 1;
    else high = middle;
  }
  return low;
}

function insertSorted(values, value) {
  values.splice(lowerBound(values, value), 0, value);
}

function removeSorted(values, value) {
  const index = lowerBound(values, value);
  if (index < values.length && values[index] === value) values.splice(index, 1);
}

function calculateRollingMedianAtr(cache, atrSeries = [], index, parameters) {
  const lookback = Math.max(1, toInteger(parameters.atrMedianLookbackBars, 1));
  const rebuild = cache.source !== atrSeries
    || cache.lookback !== lookback
    || !Number.isInteger(cache.lastIndex)
    || index < cache.lastIndex
    || index > cache.lastIndex + 1;
  if (rebuild) {
    const start = Math.max(0, index - lookback);
    cache.source = atrSeries;
    cache.lookback = lookback;
    cache.values = atrSeries.slice(start, index).filter(Number.isFinite).sort((left, right) => left - right);
  } else if (index === cache.lastIndex + 1) {
    const oldStart = Math.max(0, cache.lastIndex - lookback);
    const newStart = Math.max(0, index - lookback);
    if (newStart > oldStart && Number.isFinite(atrSeries[oldStart])) removeSorted(cache.values, atrSeries[oldStart]);
    if (Number.isFinite(atrSeries[index - 1])) insertSorted(cache.values, atrSeries[index - 1]);
  }
  cache.lastIndex = index;
  const sampleCount = cache.values.length;
  if (sampleCount < parameters.minAtrMedianSamples) return { medianAtr: null, sampleCount };
  const midpoint = Math.floor(sampleCount / 2);
  const medianAtr = sampleCount % 2 === 0
    ? (cache.values[midpoint - 1] + cache.values[midpoint]) / 2
    : cache.values[midpoint];
  return { medianAtr, sampleCount };
}

function median(values = []) {
  const clean = values.filter(Number.isFinite).sort((left, right) => left - right);
  if (!clean.length) return null;
  const midpoint = Math.floor(clean.length / 2);
  return clean.length % 2 === 0 ? (clean[midpoint - 1] + clean[midpoint]) / 2 : clean[midpoint];
}

function calculateMedianAtr(atrSeries = [], index, parameters) {
  const start = Math.max(0, index - parameters.atrMedianLookbackBars);
  const values = atrSeries.slice(start, index).filter(Number.isFinite);
  if (values.length < parameters.minAtrMedianSamples) {
    return { medianAtr: null, sampleCount: values.length };
  }
  return { medianAtr: median(values), sampleCount: values.length };
}

function calculateRange(candles = []) {
  const highs = candles.map(getHigh).filter(Number.isFinite);
  const lows = candles.map(getLow).filter(Number.isFinite);
  if (!highs.length || !lows.length) return null;
  const high = Math.max(...highs);
  const low = Math.min(...lows);
  return { high, low, size: high - low, bars: candles.length };
}

function findAsiaRange(entryCandles = [], currentBar = {}, parameters = {}) {
  const dateKey = getUtcDateKey(currentBar);
  const currentEpoch = toEpoch(getCandleTime(currentBar));
  if (!dateKey || currentEpoch == null) return null;
  const rangeCandles = [];
  for (let index = entryCandles.length - 1; index >= 0; index -= 1) {
    const candle = entryCandles[index];
    const epoch = toEpoch(getCandleTime(candle));
    if (epoch == null || epoch >= currentEpoch) continue;
    const date = new Date(epoch);
    const candleDateKey = date.toISOString().slice(0, 10);
    if (candleDateKey < dateKey) break;
    if (candleDateKey !== dateKey) continue;
    if (hourInRange(date.getUTCHours(), parameters.asiaRangeStartUtcHour, parameters.asiaRangeEndUtcHour)) {
      rangeCandles.push(candle);
    }
  }
  const range = calculateRange(rangeCandles);
  return range ? { ...range, startUtcHour: parameters.asiaRangeStartUtcHour, endUtcHour: parameters.asiaRangeEndUtcHour } : null;
}

function resolveSpreadInfo(currentBar = {}, atr = null, parameters = {}) {
  if (!parameters.useSpreadFilter) {
    return { passed: true, spread: null, spreadPoints: null, spreadAtr: null, spreadSource: 'disabled', score: 10 };
  }

  const rawPriceSpread = currentBar.spreadPrice ?? currentBar.currentSpreadPrice;
  const rawPointSpread = currentBar.spread ?? currentBar.currentSpread ?? currentBar.spreadPoints;
  let spread = null;
  let spreadPoints = null;
  let spreadSource = null;
  if (rawPriceSpread !== undefined && rawPriceSpread !== null && rawPriceSpread !== '') {
    spread = toNumber(rawPriceSpread, null);
    spreadPoints = Number.isFinite(spread) ? spread / parameters.spreadPointSize : null;
    spreadSource = 'price';
  } else if (rawPointSpread !== undefined && rawPointSpread !== null && rawPointSpread !== '') {
    spreadPoints = toNumber(rawPointSpread, null);
    spread = Number.isFinite(spreadPoints) ? spreadPoints * parameters.spreadPointSize : null;
    spreadSource = 'points';
  }

  const spreadAtr = Number.isFinite(spread) && Number.isFinite(atr) && atr > 0 ? spread / atr : null;
  if (!Number.isFinite(spread)) {
    return {
      passed: !parameters.rejectIfSpreadUnavailable,
      reasonCode: parameters.rejectIfSpreadUnavailable ? 'SPREAD_UNAVAILABLE' : null,
      spread,
      spreadPoints,
      spreadAtr,
      spreadSource,
      score: parameters.rejectIfSpreadUnavailable ? 0 : 6,
    };
  }
  if (Number.isFinite(spreadPoints) && parameters.spreadMaxPoints > 0 && spreadPoints > parameters.spreadMaxPoints) {
    return { passed: false, reasonCode: 'SPREAD_TOO_WIDE', spread, spreadPoints, spreadAtr, spreadSource, score: 0 };
  }
  if (Number.isFinite(spreadAtr) && parameters.spreadAtrMaxRatio > 0 && spreadAtr > parameters.spreadAtrMaxRatio) {
    return { passed: false, reasonCode: 'SPREAD_ATR_TOO_WIDE', spread, spreadPoints, spreadAtr, spreadSource, score: 0 };
  }
  return { passed: true, spread, spreadPoints, spreadAtr, spreadSource, score: 10 };
}

function countConsecutiveLosses(trades = []) {
  let count = 0;
  for (let index = trades.length - 1; index >= 0; index -= 1) {
    const pnl = toNumber(trades[index].pnl ?? trades[index].profitLoss ?? trades[index].profit, 0);
    if (pnl < 0) count += 1;
    else break;
  }
  return count;
}

function checkGuards(context = {}, parameters = {}) {
  const barsSinceLastExit = context.barsSinceLastExit == null ? null : toNumber(context.barsSinceLastExit, null);
  const lastExitReason = String(context.lastClosedTrade?.exitReason || context.lastExitReason || '').toUpperCase();
  if (Number.isFinite(barsSinceLastExit) && barsSinceLastExit < parameters.cooldownBarsAfterAnyExit) {
    return { blocked: true, reasonCode: 'COOLDOWN_ACTIVE', reason: 'Cooldown active after previous exit' };
  }
  if (Number.isFinite(barsSinceLastExit) && lastExitReason.includes('SL') && barsSinceLastExit < parameters.cooldownBarsAfterSL) {
    return { blocked: true, reasonCode: 'COOLDOWN_AFTER_SL_ACTIVE', reason: 'Cooldown active after stop loss' };
  }
  const todayTrades = Array.isArray(context.todayTrades) ? context.todayTrades : [];
  if (parameters.maxDailyTrades > 0 && todayTrades.length >= parameters.maxDailyTrades) {
    return { blocked: true, reasonCode: 'MAX_DAILY_TRADES_REACHED', reason: 'Max daily trades reached' };
  }
  const todayClosedTrades = Array.isArray(context.todayClosedTrades) ? context.todayClosedTrades : [];
  const todayLosses = todayClosedTrades.filter((trade) => toNumber(trade.pnl ?? trade.profitLoss ?? trade.profit, 0) < 0).length;
  if (parameters.maxDailyLosses > 0 && todayLosses >= parameters.maxDailyLosses) {
    return { blocked: true, reasonCode: 'DAILY_LOSS_LIMIT_REACHED', reason: 'Max daily losses reached' };
  }
  const closedTrades = Array.isArray(context.closedTrades) ? context.closedTrades : todayClosedTrades;
  const consecutiveLosses = countConsecutiveLosses(closedTrades);
  if (parameters.maxConsecutiveLosses > 0 && consecutiveLosses >= parameters.maxConsecutiveLosses) {
    return { blocked: true, reasonCode: 'CONSECUTIVE_LOSS_GUARD_ACTIVE', reason: 'Max consecutive losses reached' };
  }
  return { blocked: false, todayTradeCount: todayTrades.length, todayLosses, consecutiveLosses };
}

function buildNoSignal({ reasonCode, reason, status = 'NO_SETUP', side = null, parameters = {}, debug = {} }) {
  return {
    signal: 'NONE',
    hasSignal: false,
    status,
    side,
    reason,
    reasonCode,
    filterReason: reason,
    confidence: 0,
    marketQualityScore: 0,
    marketQualityThreshold: parameters.minSignalScore,
    metadata: {
      source: 'symbolCustom',
      symbolCustomName: XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1,
      logicName: XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1,
      strategyType: 'SymbolCustom',
      setupType: 'xauusd_asia_range_breakout_ln_ny',
      module: 'ASIA_RANGE_BREAKOUT_CONTINUATION',
      candidatePreset: CANDIDATE_PRESET,
      hasSignal: false,
      side,
      reasonCode,
      debug: parameters.debugSignal === false ? undefined : debug,
    },
  };
}

function buildCloseSignal({ reasonCode, reason, metadata = {} }) {
  return {
    signal: 'CLOSE',
    status: 'TRIGGERED',
    reason,
    reasonCode,
    metadata: {
      source: 'symbolCustom',
      symbolCustomName: XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1,
      logicName: XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1,
      setupType: 'xauusd_asia_range_breakout_ln_ny',
      module: 'ASIA_RANGE_POSITION_GUARD',
      exitRule: reasonCode,
      ...metadata,
    },
  };
}

function checkOpenPositionExit(context = {}, parameters = {}) {
  const openPosition = context.openPosition;
  if (!openPosition) return null;
  const currentIndex = Number(context.currentIndex);
  const entryIndex = Number(openPosition.entryIndex);
  if (Number.isFinite(currentIndex) && Number.isFinite(entryIndex) && currentIndex - entryIndex >= parameters.maxBarsInTrade) {
    return buildCloseSignal({
      reasonCode: 'MAX_BARS_IN_TRADE',
      reason: 'XAUUSD Asia range breakout reached max bars in trade',
      metadata: { currentIndex, entryIndex, barsHeld: currentIndex - entryIndex },
    });
  }
  const currentEpoch = toEpoch(getCandleTime(context.currentBar || {}));
  const entryEpoch = toEpoch(openPosition.entryTime || openPosition.openTime);
  if (currentEpoch != null && entryEpoch != null) {
    const minutesHeld = (currentEpoch - entryEpoch) / 60000;
    if (minutesHeld >= parameters.maxMinutesInTrade) {
      return buildCloseSignal({
        reasonCode: 'MAX_MINUTES_IN_TRADE',
        reason: 'XAUUSD Asia range breakout reached max minutes in trade',
        metadata: { minutesHeld: round(minutesHeld, 2), maxMinutesInTrade: parameters.maxMinutesInTrade },
      });
    }
  }
  return null;
}

function getSwingStop(entryCandles = [], side, index, parameters) {
  const start = Math.max(0, index - parameters.swingLookbackBars);
  const window = entryCandles.slice(start, index);
  if (!window.length) return null;
  if (side === 'BUY') {
    const lows = window.map(getLow).filter(Number.isFinite);
    return lows.length ? Math.min(...lows) : null;
  }
  const highs = window.map(getHigh).filter(Number.isFinite);
  return highs.length ? Math.max(...highs) : null;
}

function resolveStopPlan({ side, close, atr, entryCandles, index, parameters }) {
  const atrDistance = atr * parameters.slAtrMultiplier;
  const minDistance = atr * parameters.minStopAtr;
  const swingStop = getSwingStop(entryCandles, side, index, parameters);
  const swingDistance = Number.isFinite(swingStop)
    ? (side === 'BUY' ? close - swingStop : swingStop - close)
    : null;
  const swingUsable = parameters.stopMode !== 'atr'
    && Number.isFinite(swingDistance)
    && swingDistance > 0
    && swingDistance >= minDistance
    && swingDistance <= atr * parameters.maxSwingStopAtr;
  const riskDistance = swingUsable ? swingDistance : Math.max(minDistance, atrDistance);
  const stopLoss = side === 'BUY' ? close - riskDistance : close + riskDistance;
  return {
    stopLoss,
    riskDistance,
    swingStop,
    swingDistance,
    stopSource: swingUsable ? 'swing' : 'atr',
  };
}

function getLatestValues(candles = [], fastPeriod, slowPeriod, atrPeriod) {
  const closes = candles.map(getClose);
  const fast = calculateEmaSeries(closes, fastPeriod);
  const slow = calculateEmaSeries(closes, slowPeriod);
  const atr = calculateAtrSeries(candles, atrPeriod);
  const index = candles.length - 1;
  return {
    index,
    close: getClose(candles[index] || {}),
    fast: toNumber(fast[index], null),
    slow: toNumber(slow[index], null),
    atr: toNumber(atr[index], null),
  };
}

function analyzeSide({
  side,
  entryCandles,
  m15,
  h1,
  index,
  atr,
  medianAtr,
  asiaRange,
  h1Atr,
  spreadInfo,
  parameters,
}) {
  const current = entryCandles[index] || {};
  const previous = entryCandles[index - 1] || {};
  const close = getClose(current);
  const open = getOpen(current);
  const high = getHigh(current);
  const low = getLow(current);
  const previousClose = getClose(previous);
  if (![close, open, high, low, previousClose, atr].every(Number.isFinite)) {
    return { passed: false, reasonCode: 'ENTRY_DATA_UNAVAILABLE' };
  }

  const breakoutLevel = side === 'BUY'
    ? asiaRange.high + atr * parameters.breakoutBufferAtr
    : asiaRange.low - atr * parameters.breakoutBufferAtr;
  const breakoutPassed = side === 'BUY'
    ? previousClose <= breakoutLevel && close > breakoutLevel
    : previousClose >= breakoutLevel && close < breakoutLevel;
  const body = Math.abs(close - open);
  const bodyAtr = body / atr;
  const bodyPassed = bodyAtr >= parameters.minBreakoutBodyAtr;
  const oppositeWick = side === 'BUY'
    ? high - Math.max(open, close)
    : Math.min(open, close) - low;
  const oppositeWickBodyRatio = body > 0 ? oppositeWick / body : Infinity;
  const wickPassed = oppositeWickBodyRatio <= parameters.maxOppositeWickBodyRatio;
  const rangeAtrRatio = Number.isFinite(h1Atr) && h1Atr > 0 ? asiaRange.size / h1Atr : null;
  const asiaRangePassed = Number.isFinite(rangeAtrRatio) && rangeAtrRatio <= parameters.maxAsiaRangeH1Atr;
  const atrMedianRatio = Number.isFinite(medianAtr) && medianAtr > 0 ? atr / medianAtr : null;
  const atrMedianPassed = Number.isFinite(atrMedianRatio)
    ? atrMedianRatio >= parameters.minAtrMedianRatio
    : !parameters.rejectIfAtrMedianUnavailable;

  if (![m15.close, m15.fast, m15.slow, h1.close, h1.fast, h1.slow, h1.atr].every(Number.isFinite)) {
    return { passed: false, reasonCode: 'CONFIRMATION_DATA_UNAVAILABLE' };
  }

  const m15Passed = side === 'BUY'
    ? m15.close > m15.fast && m15.fast >= m15.slow
    : m15.close < m15.fast && m15.fast <= m15.slow;
  const h1SeparationAtr = h1.atr > 0 ? Math.abs(h1.fast - h1.slow) / h1.atr : 0;
  const strongBull = h1.fast > h1.slow && h1.close > h1.fast && h1SeparationAtr >= parameters.strongReverseTrendAtr;
  const strongBear = h1.fast < h1.slow && h1.close < h1.fast && h1SeparationAtr >= parameters.strongReverseTrendAtr;
  const h1Passed = side === 'BUY' ? !strongBear : !strongBull;

  const passed = breakoutPassed
    && bodyPassed
    && wickPassed
    && asiaRangePassed
    && atrMedianPassed
    && m15Passed
    && h1Passed;

  const score = {
    asiaRangeScore: asiaRangePassed ? 14 : 0,
    breakoutScore: breakoutPassed ? 20 : 0,
    bodyScore: bodyPassed ? 14 : 0,
    wickScore: wickPassed ? 8 : 0,
    atrScore: atrMedianPassed ? 10 : 0,
    m15Score: m15Passed ? 14 : 0,
    h1Score: h1Passed ? 10 : 0,
    costScore: spreadInfo.score || 0,
  };
  score.totalScore = Math.min(100, Object.values(score).reduce((sum, value) => sum + value, 0));

  return {
    passed,
    reasonCode: passed ? null : 'SIDE_FILTERS_FAILED',
    score,
    values: {
      close,
      open,
      high,
      low,
      previousClose,
      breakoutLevel,
      body,
      bodyAtr,
      oppositeWick,
      oppositeWickBodyRatio,
      rangeAtrRatio,
      atrMedianRatio,
      m15,
      h1,
      h1SeparationAtr,
      strongBull,
      strongBear,
      breakoutPassed,
      bodyPassed,
      wickPassed,
      asiaRangePassed,
      atrMedianPassed,
      m15Passed,
      h1Passed,
    },
  };
}

function buildSignal({ side, currentBar, entryCandles, index, atr, parameters, score, debug }) {
  const close = getClose(currentBar);
  const stop = resolveStopPlan({ side, close, atr, entryCandles, index, parameters });
  const tp1 = side === 'BUY'
    ? close + stop.riskDistance * parameters.tp1R
    : close - stop.riskDistance * parameters.tp1R;
  const tp2 = side === 'BUY'
    ? close + stop.riskDistance * parameters.tp2R
    : close - stop.riskDistance * parameters.tp2R;
  const confidence = round(clamp(score.totalScore / 100, 0, 0.95), 4);
  const reason = side === 'BUY'
    ? 'XAUUSD M5 closed above Asia high during London/New York session with M15 momentum and no strong H1 bearish structure'
    : 'XAUUSD M5 closed below Asia low during London/New York session with M15 momentum and no strong H1 bullish structure';

  return {
    signal: side,
    hasSignal: true,
    side,
    status: 'TRIGGERED',
    reason,
    reasonCode: `XAUUSD_ASIA_RANGE_BREAKOUT_${side}`,
    confidence,
    rawConfidence: confidence,
    marketQualityScore: score.totalScore,
    marketQualityThreshold: parameters.minSignalScore,
    entry: round(close),
    sl: round(stop.stopLoss),
    tp: round(tp2),
    stopLoss: round(stop.stopLoss),
    takeProfit: round(tp2),
    riskReward: parameters.tp2R,
    logic: XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1,
    pattern: side === 'BUY' ? 'ASIA_HIGH_BREAKOUT_CONTINUATION' : 'ASIA_LOW_BREAKDOWN_CONTINUATION',
    timeframe: parameters.entryTimeframe,
    metadata: {
      source: 'symbolCustom',
      symbolCustomName: XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1,
      logicName: XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1,
      strategyType: 'SymbolCustom',
      setupType: 'xauusd_asia_range_breakout_ln_ny',
      module: 'ASIA_RANGE_BREAKOUT_CONTINUATION',
      candidatePreset: CANDIDATE_PRESET,
      hasSignal: true,
      side,
      entry: round(close),
      entryPrice: round(close),
      sl: round(stop.stopLoss),
      tp: round(tp2),
      stopLoss: round(stop.stopLoss),
      takeProfit: round(tp2),
      tp1: round(tp1),
      tp2: round(tp2),
      riskReward: parameters.tp2R,
      confidence,
      marketQualityScore: score.totalScore,
      marketQualityThreshold: parameters.minSignalScore,
      atrAtEntry: round(atr),
      stopSource: stop.stopSource,
      swingStop: round(stop.swingStop),
      riskDistance: round(stop.riskDistance),
      exitPlan: {
        tp1R: parameters.tp1R,
        tp2R: parameters.tp2R,
        primaryBacktestTarget: 'TP2',
        trailingReference: 'EMA20_OR_M5_SWING_AFTER_TP1',
      },
      scoreBreakdown: score,
      debug: parameters.debugSignal === false ? undefined : debug,
    },
  };
}

class XauusdAsiaRangeBreakoutLnNyV1 extends BaseSymbolCustom {
  constructor() {
    super({
      name: XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1,
      symbol: 'XAUUSD',
      description: 'XAUUSD M5 Asia range breakout continuation for London/New York expansion sessions.',
    });
    this._indicatorCache = new Map();
    this._medianAtrCache = {};
  }

  getCachedSeries(key, candles, period, type) {
    if (!this._indicatorCache.has(key)) this._indicatorCache.set(key, {});
    const cache = this._indicatorCache.get(key);
    return type === 'ema'
      ? updateIncrementalEmaSeries(cache, candles, period)
      : updateIncrementalAtrSeries(cache, candles, period);
  }

  getCachedLatestValues(role, candles, fastPeriod, slowPeriod, atrPeriod) {
    const fast = this.getCachedSeries(`${role}:ema:${fastPeriod}`, candles, fastPeriod, 'ema');
    const slow = this.getCachedSeries(`${role}:ema:${slowPeriod}`, candles, slowPeriod, 'ema');
    const atr = this.getCachedSeries(`${role}:atr:${atrPeriod}`, candles, atrPeriod, 'atr');
    const index = candles.length - 1;
    return {
      index,
      close: getClose(candles[index] || {}),
      fast: toNumber(fast[index], null),
      slow: toNumber(slow[index], null),
      atr: toNumber(atr[index], null),
    };
  }

  getDefaultParameterSchema() {
    return cloneValue(DEFAULT_PARAMETER_SCHEMA);
  }

  getDefaultParameters() {
    return buildDefaultParameters();
  }

  analyze(context = {}) {
    const scope = String(context.scope || 'backtest').toLowerCase();
    if (scope === 'live') {
      return {
        signal: 'NONE',
        status: 'BLOCKED',
        reason: LIVE_BLOCKED_REASON,
        reasonCode: 'SYMBOL_CUSTOM_LIVE_NOT_SUPPORTED',
      };
    }

    const parameters = normalizeParameters(context.parameters || {});
    if (!parameters.enabled) {
      return buildNoSignal({
        reasonCode: 'STRATEGY_DISABLED',
        reason: 'XAUUSD Asia range breakout parameter enabled=false',
        status: 'FILTERED',
        parameters,
      });
    }

    const symbol = context.symbol || parameters.symbol || this.symbol;
    if (!isXauusdSymbol(symbol)) {
      return buildNoSignal({
        reasonCode: 'SYMBOL_NOT_SUPPORTED',
        reason: 'XAUUSD Asia range breakout only supports XAUUSD symbols',
        status: 'FILTERED',
        parameters,
        debug: { symbol },
      });
    }

    const currentBar = context.currentBar
      || context.candles?.entry?.[context.candles.entry.length - 1]
      || context.candles?.setup?.[context.candles.setup.length - 1]
      || {};
    const exitSignal = checkOpenPositionExit({ ...context, currentBar }, parameters);
    if (exitSignal) return exitSignal;

    const currentUtcHour = getUtcHour(context, currentBar);
    if (!hourInRanges(currentUtcHour, parameters.entrySessionRangesUtc)) {
      return buildNoSignal({
        reasonCode: 'UTC_HOUR_FILTERED',
        reason: 'Current UTC hour is outside London/New York breakout sessions',
        status: 'FILTERED',
        parameters,
        debug: { currentUtcHour, entrySessionRangesUtc: parameters.entrySessionRangesUtc },
      });
    }

    if (parameters.blockNewsWindow && (context.isNewsBlackout || context.newsFilter?.isNewsBlackout)) {
      return buildNoSignal({
        reasonCode: 'NEWS_BLACKOUT',
        reason: `News blackout: ${context.newsReason || context.newsFilter?.newsReason || 'active'}`,
        status: 'FILTERED',
        parameters,
        debug: { isNewsBlackout: true, newsReason: context.newsReason || context.newsFilter?.newsReason || null },
      });
    }

    const guard = checkGuards(context, parameters);
    if (guard.blocked) {
      return buildNoSignal({
        reasonCode: guard.reasonCode,
        reason: guard.reason,
        status: 'FILTERED',
        parameters,
        debug: guard,
      });
    }

    const rawEntryCandles = Array.isArray(context.candles?.entry) ? context.candles.entry : [];
    const rawSetupCandles = Array.isArray(context.candles?.setup) && context.candles.setup.length ? context.candles.setup : rawEntryCandles;
    const rawHigherCandles = Array.isArray(context.candles?.higher) && context.candles.higher.length ? context.candles.higher : rawSetupCandles;
    const evaluationCloseEpoch = getEvaluationCloseEpoch(context, currentBar, parameters);
    const entryCandles = getClosedCandlesAtEvaluation(rawEntryCandles, evaluationCloseEpoch, context.timeframes?.entryTimeframe || parameters.entryTimeframe);
    const setupCandles = getClosedCandlesAtEvaluation(rawSetupCandles, evaluationCloseEpoch, context.timeframes?.setupTimeframe || parameters.setupTimeframe);
    const higherCandles = getClosedCandlesAtEvaluation(rawHigherCandles, evaluationCloseEpoch, context.timeframes?.higherTimeframe || parameters.higherTimeframe);
    const minEntryBars = Math.max(parameters.atrPeriod + parameters.swingLookbackBars + 5, parameters.minAsiaRangeBars + 2);
    const minSetupBars = Math.max(parameters.m15SlowEmaPeriod + 5, parameters.atrPeriod + 5);
    const minHigherBars = Math.max(parameters.higherSlowEmaPeriod + 5, parameters.atrPeriod + 5);
    if (entryCandles.length < minEntryBars || setupCandles.length < minSetupBars || higherCandles.length < minHigherBars) {
      return buildNoSignal({
        reasonCode: 'NOT_ENOUGH_CANDLES',
        reason: 'Not enough M5/M15/H1 candles for XAUUSD Asia range breakout',
        status: 'NO_SETUP',
        parameters,
        debug: {
          entryCandles: entryCandles.length,
          setupCandles: setupCandles.length,
          higherCandles: higherCandles.length,
          minEntryBars,
          minSetupBars,
          minHigherBars,
        },
      });
    }

    const index = entryCandles.length - 1;
    const entryAtrSeries = this.getCachedSeries(
      `entry:atr:${parameters.atrPeriod}`,
      entryCandles,
      parameters.atrPeriod,
      'atr',
    );
    const atr = toNumber(entryAtrSeries[index], null);
    if (!Number.isFinite(atr) || atr <= 0) {
      return buildNoSignal({
        reasonCode: 'ATR_UNAVAILABLE',
        reason: 'M5 ATR unavailable for XAUUSD Asia range breakout',
        status: 'FILTERED',
        parameters,
        debug: { atr },
      });
    }

    const { medianAtr, sampleCount } = calculateRollingMedianAtr(
      this._medianAtrCache,
      entryAtrSeries,
      index,
      parameters,
    );
    if (!Number.isFinite(medianAtr) && parameters.rejectIfAtrMedianUnavailable) {
      return buildNoSignal({
        reasonCode: 'ATR_MEDIAN_UNAVAILABLE',
        reason: 'ATR median sample is unavailable for XAUUSD Asia range breakout',
        status: 'FILTERED',
        parameters,
        debug: { sampleCount, minAtrMedianSamples: parameters.minAtrMedianSamples },
      });
    }

    const asiaRange = findAsiaRange(entryCandles, currentBar, parameters);
    if (!asiaRange || asiaRange.bars < parameters.minAsiaRangeBars) {
      return buildNoSignal({
        reasonCode: 'ASIA_RANGE_UNAVAILABLE',
        reason: 'Asia range does not have enough M5 candles for XAUUSD breakout',
        status: 'NO_SETUP',
        parameters,
        debug: { asiaRange, minAsiaRangeBars: parameters.minAsiaRangeBars },
      });
    }

    const m15 = this.getCachedLatestValues(
      'setup',
      setupCandles,
      parameters.m15FastEmaPeriod,
      parameters.m15SlowEmaPeriod,
      parameters.atrPeriod,
    );
    const h1 = this.getCachedLatestValues(
      'higher',
      higherCandles,
      parameters.higherFastEmaPeriod,
      parameters.higherSlowEmaPeriod,
      parameters.atrPeriod,
    );
    const h1Atr = h1.atr;
    if (!Number.isFinite(h1Atr) || h1Atr <= 0) {
      return buildNoSignal({
        reasonCode: 'H1_ATR_UNAVAILABLE',
        reason: 'H1 ATR unavailable for Asia range size filter',
        status: 'FILTERED',
        parameters,
        debug: { h1Atr },
      });
    }

    const spreadInfo = resolveSpreadInfo(currentBar, atr, parameters);
    if (!spreadInfo.passed) {
      return buildNoSignal({
        reasonCode: spreadInfo.reasonCode || 'SPREAD_TOO_WIDE',
        reason: 'Spread too wide or unavailable for XAUUSD Asia range breakout',
        status: 'FILTERED',
        parameters,
        debug: { ...spreadInfo, atr },
      });
    }

    const candidates = [];
    for (const side of ['BUY', 'SELL']) {
      if (side === 'BUY' && !parameters.enableBuy) continue;
      if (side === 'SELL' && !parameters.enableSell) continue;
      const sideAnalysis = analyzeSide({
        side,
        entryCandles,
        m15,
        h1,
        index,
        atr,
        medianAtr,
        asiaRange,
        h1Atr,
        spreadInfo,
        parameters,
      });
      if (!sideAnalysis.passed) continue;
      candidates.push({
        side,
        score: sideAnalysis.score,
        debug: {
          scope,
          symbol,
          currentUtcHour,
          setupTimeframe: context.timeframes?.setupTimeframe || parameters.setupTimeframe,
          entryTimeframe: context.timeframes?.entryTimeframe || parameters.entryTimeframe,
          higherTimeframe: context.timeframes?.higherTimeframe || parameters.higherTimeframe,
          atr,
          medianAtr,
          atrMedianSampleCount: sampleCount,
          h1Atr,
          asiaRange,
          spread: spreadInfo.spread,
          spreadPoints: spreadInfo.spreadPoints,
          spreadAtr: spreadInfo.spreadAtr,
          guard,
          parameters: cloneValue(parameters),
          ...sideAnalysis.values,
        },
      });
    }

    if (!candidates.length) {
      return buildNoSignal({
        reasonCode: 'NO_ASIA_RANGE_BREAKOUT_SETUP',
        reason: 'No side passed Asia range breakout, candle body, wick, M15 momentum, H1 reverse-trend, ATR, and spread filters',
        status: 'NO_SETUP',
        parameters,
        debug: {
          currentUtcHour,
          atr,
          medianAtr,
          atrMedianSampleCount: sampleCount,
          h1Atr,
          asiaRange,
          close: round(getClose(currentBar)),
          spreadInfo,
        },
      });
    }

    candidates.sort((left, right) => right.score.totalScore - left.score.totalScore);
    const best = candidates[0];
    if (best.score.totalScore < parameters.minSignalScore) {
      return buildNoSignal({
        reasonCode: 'SIGNAL_SCORE_TOO_LOW',
        reason: `Signal score below threshold: ${best.score.totalScore} < ${parameters.minSignalScore}`,
        status: 'FILTERED',
        side: best.side,
        parameters,
        debug: best.debug,
      });
    }

    return buildSignal({
      side: best.side,
      currentBar,
      entryCandles,
      index,
      atr,
      parameters,
      score: best.score,
      debug: best.debug,
    });
  }
}

XauusdAsiaRangeBreakoutLnNyV1.XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1 = XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1;
XauusdAsiaRangeBreakoutLnNyV1.XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1_VERSION = XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1_VERSION;
XauusdAsiaRangeBreakoutLnNyV1.CANDIDATE_PRESET = CANDIDATE_PRESET;
XauusdAsiaRangeBreakoutLnNyV1.LIVE_BLOCKED_REASON = LIVE_BLOCKED_REASON;
XauusdAsiaRangeBreakoutLnNyV1.DEFAULT_PARAMETER_SCHEMA = DEFAULT_PARAMETER_SCHEMA;
XauusdAsiaRangeBreakoutLnNyV1.normalizeParameters = normalizeParameters;
XauusdAsiaRangeBreakoutLnNyV1.calculateAtrSeries = calculateAtrSeries;
XauusdAsiaRangeBreakoutLnNyV1.calculateEmaSeries = calculateEmaSeries;
XauusdAsiaRangeBreakoutLnNyV1.updateIncrementalAtrSeries = updateIncrementalAtrSeries;
XauusdAsiaRangeBreakoutLnNyV1.updateIncrementalEmaSeries = updateIncrementalEmaSeries;
XauusdAsiaRangeBreakoutLnNyV1.calculateRollingMedianAtr = calculateRollingMedianAtr;

module.exports = XauusdAsiaRangeBreakoutLnNyV1;
module.exports.XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1 = XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1;
module.exports.XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1_VERSION = XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1_VERSION;
