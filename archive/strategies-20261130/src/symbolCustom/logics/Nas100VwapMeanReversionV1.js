const BaseSymbolCustom = require('../BaseSymbolCustom');
const { getTimeframeDurationMs } = require('../../utils/timeframe');

const NAS100_VWAP_MEAN_REVERSION_V1 = 'NAS100_VWAP_MEAN_REVERSION_V1';
const NAS100_VWAP_MEAN_REVERSION_V1_VERSION = 1;
const CANDIDATE_PRESET = 'nas100_m5_vwap_mean_reversion_v1';

const DEFAULTS = Object.freeze({
  enabled: true,
  enableBuy: true,
  enableSell: true,
  symbol: 'NAS100',
  setupTimeframe: '15m',
  entryTimeframe: '5m',
  higherTimeframe: '15m',
  allowedUtcHours: [2, 3, 4],
  blockNewsWindow: true,
  vwapAnchorUtcHour: 0,
  minVwapBars: 12,
  allowVwapWithoutVolume: true,
  atrPeriod: 14,
  longAtrPeriod: 80,
  shortAtrPeriod: 5,
  minAtrRatio: 0.45,
  maxAtrRatio: 1.6,
  maxAtrSpikeRatio: 1.8,
  minDeviationAtr: 1.6,
  minCloseDeviationAtr: 0.45,
  maxDeviationAtr: 3.5,
  rejectionLookbackBars: 12,
  breakoutBufferAtr: 0.05,
  minWickAtr: 0.35,
  minWickBodyRatio: 1.15,
  minReversalBodyAtr: 0.08,
  requireFalseBreakoutOrWick: true,
  requireReversalCandle: true,
  useRsiFilter: false,
  rsiPeriod: 14,
  buyMaxRsi: 38,
  sellMinRsi: 62,
  rejectIfTrendUnavailable: true,
  fastEmaPeriod: 20,
  slowEmaPeriod: 50,
  trendSlopeLookbackBars: 4,
  directionalEfficiencyLookbackBars: 12,
  maxTrendSeparationAtr: 0.45,
  maxTrendSlopeAtr: 0.08,
  maxDirectionalEfficiency: 0.48,
  maxSameSideVwapBars: 6,
  sameSideDriftAtr: 0.8,
  stopBufferAtr: 0.2,
  minRiskAtr: 0.45,
  maxRiskAtr: 2.4,
  minRewardRisk: 0.85,
  maxTargetR: 2.8,
  targetPastVwapAtr: 0,
  maxBarsInTrade: 36,
  maxMinutesInTrade: 180,
  cooldownBarsAfterAnyExit: 6,
  cooldownBarsAfterSL: 24,
  maxDailyTrades: 2,
  maxDailyLosses: 1,
  maxConsecutiveLosses: 2,
  lossStreakCooldownBars: 48,
  useSpreadFilter: true,
  spreadMaxPoints: 40,
  spreadPointSize: 0.1,
  spreadAtrMaxRatio: 0.2,
  rejectIfSpreadUnavailable: false,
  minSignalScore: 88,
  debugSignal: true,
});

const NUMERIC_META = Object.freeze({
  vwapAnchorUtcHour: [0, 23, 1],
  minVwapBars: [3, 96, 1],
  atrPeriod: [5, 40, 1],
  longAtrPeriod: [30, 240, 5],
  shortAtrPeriod: [3, 20, 1],
  minAtrRatio: [0.1, 2, 0.05],
  maxAtrRatio: [0.5, 4, 0.05],
  maxAtrSpikeRatio: [1, 6, 0.1],
  minDeviationAtr: [0.5, 4, 0.05],
  minCloseDeviationAtr: [0, 2, 0.05],
  maxDeviationAtr: [1, 8, 0.1],
  rejectionLookbackBars: [4, 48, 1],
  breakoutBufferAtr: [0, 0.5, 0.01],
  minWickAtr: [0, 2, 0.05],
  minWickBodyRatio: [0, 5, 0.05],
  minReversalBodyAtr: [0, 1, 0.02],
  rsiPeriod: [5, 40, 1],
  buyMaxRsi: [10, 60, 1],
  sellMinRsi: [40, 90, 1],
  fastEmaPeriod: [5, 80, 1],
  slowEmaPeriod: [20, 160, 5],
  trendSlopeLookbackBars: [2, 12, 1],
  directionalEfficiencyLookbackBars: [4, 36, 1],
  maxTrendSeparationAtr: [0, 2, 0.02],
  maxTrendSlopeAtr: [0, 1, 0.01],
  maxDirectionalEfficiency: [0, 1, 0.02],
  maxSameSideVwapBars: [2, 20, 1],
  sameSideDriftAtr: [0, 3, 0.05],
  stopBufferAtr: [0, 1, 0.02],
  minRiskAtr: [0.1, 2, 0.05],
  maxRiskAtr: [0.5, 6, 0.1],
  minRewardRisk: [0.1, 3, 0.05],
  maxTargetR: [0.5, 5, 0.1],
  targetPastVwapAtr: [0, 2, 0.05],
  maxBarsInTrade: [4, 160, 1],
  maxMinutesInTrade: [15, 1440, 15],
  cooldownBarsAfterAnyExit: [0, 96, 1],
  cooldownBarsAfterSL: [0, 240, 1],
  maxDailyTrades: [0, 12, 1],
  maxDailyLosses: [0, 8, 1],
  maxConsecutiveLosses: [0, 8, 1],
  lossStreakCooldownBars: [0, 240, 1],
  spreadMaxPoints: [0, 300, 1],
  spreadPointSize: [0.00001, 10, 0.00001],
  spreadAtrMaxRatio: [0.005, 0.5, 0.005],
  minSignalScore: [40, 100, 1],
});

const INTEGER_FIELDS = new Set([
  'vwapAnchorUtcHour', 'minVwapBars', 'atrPeriod', 'longAtrPeriod', 'shortAtrPeriod',
  'rejectionLookbackBars', 'rsiPeriod', 'fastEmaPeriod', 'slowEmaPeriod',
  'trendSlopeLookbackBars', 'directionalEfficiencyLookbackBars', 'maxSameSideVwapBars',
  'maxBarsInTrade', 'maxMinutesInTrade', 'cooldownBarsAfterAnyExit', 'cooldownBarsAfterSL',
  'maxDailyTrades', 'maxDailyLosses', 'maxConsecutiveLosses', 'lossStreakCooldownBars',
  'minSignalScore',
]);

const BOOLEAN_FIELDS = new Set([
  'enabled', 'enableBuy', 'enableSell', 'blockNewsWindow', 'allowVwapWithoutVolume',
  'requireFalseBreakoutOrWick', 'requireReversalCandle', 'useRsiFilter',
  'rejectIfTrendUnavailable', 'useSpreadFilter', 'rejectIfSpreadUnavailable', 'debugSignal',
]);

function cloneValue(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function toNumber(value, fallback = null) {
  if (value == null || value === '') return fallback;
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

function clamp(value, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return min;
  return Math.max(min, Math.min(max, number));
}

function round(value, digits = 5) {
  const number = Number(value);
  return Number.isFinite(number) ? parseFloat(number.toFixed(digits)) : null;
}

function parseUtcHours(value) {
  if (Array.isArray(value)) {
    return value.map((hour) => Number(hour)).filter((hour) => Number.isInteger(hour) && hour >= 0 && hour <= 23);
  }
  if (value == null || String(value).trim() === '') return [];
  return String(value)
    .split(',')
    .map((item) => Number(String(item).trim()))
    .filter((hour) => Number.isInteger(hour) && hour >= 0 && hour <= 23);
}

function buildParameterSchema(defaults = DEFAULTS) {
  return Object.freeze(Object.entries(defaults).map(([key, defaultValue]) => {
    if (NUMERIC_META[key]) {
      const [min, max, step] = NUMERIC_META[key];
      return { key, label: key, type: 'number', defaultValue: cloneValue(defaultValue), min, max, step };
    }
    if (BOOLEAN_FIELDS.has(key)) return { key, label: key, type: 'boolean', defaultValue };
    if (key === 'allowedUtcHours') return { key, label: key, type: 'json', defaultValue: cloneValue(defaultValue) };
    return { key, label: key, type: 'string', defaultValue: cloneValue(defaultValue) };
  }));
}

function normalizeParameters(raw = {}) {
  const merged = { ...cloneValue(DEFAULTS), ...(raw || {}) };
  const normalized = {};
  for (const [key, defaultValue] of Object.entries(DEFAULTS)) {
    if (key === 'allowedUtcHours') {
      normalized[key] = parseUtcHours(merged[key]);
    } else if (BOOLEAN_FIELDS.has(key)) {
      normalized[key] = toBoolean(merged[key], defaultValue);
    } else if (INTEGER_FIELDS.has(key)) {
      normalized[key] = toInteger(merged[key], defaultValue);
    } else if (typeof defaultValue === 'number') {
      normalized[key] = toNumber(merged[key], defaultValue);
    } else {
      normalized[key] = merged[key];
    }
  }
  normalized.vwapAnchorUtcHour = clamp(normalized.vwapAnchorUtcHour, 0, 23);
  normalized.minVwapBars = Math.max(1, normalized.minVwapBars);
  normalized.maxTargetR = Math.max(normalized.minRewardRisk, normalized.maxTargetR);
  return normalized;
}

function getTime(candle = {}) {
  return candle.time || candle.timestamp || candle.date || null;
}

function getEpoch(candle = {}) {
  const epoch = Date.parse(getTime(candle));
  return Number.isFinite(epoch) ? epoch : null;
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

function getEvaluationCloseEpoch(context = {}, currentBar = {}, parameters = {}) {
  const currentEpoch = getEpoch(currentBar);
  if (currentEpoch == null) return null;
  const entryTimeframe = context.timeframes?.entryTimeframe || parameters.entryTimeframe;
  const durationMs = getTimeframeDurationMs(entryTimeframe);
  return currentEpoch + (durationMs || 0);
}

function getClosedCandlesAtEvaluation(candles = [], evaluationCloseEpoch, timeframe) {
  if (!Array.isArray(candles) || evaluationCloseEpoch == null) return candles;
  const durationMs = getTimeframeDurationMs(timeframe);
  if (!durationMs) return candles;
  let left = 0;
  let right = candles.length;
  while (left < right) {
    const middle = Math.floor((left + right) / 2);
    const candleEpoch = getEpoch(candles[middle]);
    const closedEpoch = candleEpoch == null ? -Infinity : candleEpoch + durationMs;
    if (closedEpoch <= evaluationCloseEpoch) left = middle + 1;
    else right = middle;
  }
  const endIndex = left;
  return endIndex === candles.length ? candles : candles.slice(0, endIndex);
}

function selectEvaluation(context = {}, parameters = {}) {
  const entryAll = Array.isArray(context.candles?.entry) ? context.candles.entry : [];
  const sourceCurrentBar = context.currentBar || entryAll[entryAll.length - 1] || null;
  if (!sourceCurrentBar) return null;
  const evaluationCloseEpoch = getEvaluationCloseEpoch(context, sourceCurrentBar, parameters);
  const entryCandles = getClosedCandlesAtEvaluation(entryAll, evaluationCloseEpoch, parameters.entryTimeframe);
  const currentBar = entryCandles[entryCandles.length - 1] || null;
  if (!currentBar) return null;
  const currentEpoch = getEpoch(currentBar);
  const setupCandles = getClosedCandlesAtEvaluation(
    Array.isArray(context.candles?.setup) ? context.candles.setup : [],
    evaluationCloseEpoch,
    parameters.setupTimeframe
  );
  return {
    entryCandles,
    setupCandles,
    currentBar,
    currentEpoch,
    evaluationCloseEpoch,
  };
}

function getUtcHour(currentBar = {}) {
  const epoch = getEpoch(currentBar);
  return epoch == null ? null : new Date(epoch).getUTCHours();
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
    if (!Number.isFinite(previousClose)) return high - low;
    return Math.max(high - low, Math.abs(high - previousClose), Math.abs(low - previousClose));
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

function latestAtr(candles = [], period = 14) {
  return calculateAtrSeries(candles, period).filter(Number.isFinite).at(-1) ?? null;
}

function simpleAtr(candles = [], period = 5) {
  const safePeriod = Math.max(1, toInteger(period, 5));
  if (!Array.isArray(candles) || candles.length < safePeriod + 1) return null;
  const slice = candles.slice(-safePeriod - 1);
  const ranges = [];
  for (let index = 1; index < slice.length; index += 1) {
    const high = getHigh(slice[index]);
    const low = getLow(slice[index]);
    const previousClose = getClose(slice[index - 1]);
    if (!Number.isFinite(high) || !Number.isFinite(low)) continue;
    ranges.push(Number.isFinite(previousClose)
      ? Math.max(high - low, Math.abs(high - previousClose), Math.abs(low - previousClose))
      : high - low);
  }
  return ranges.length ? ranges.reduce((sum, value) => sum + value, 0) / ranges.length : null;
}

function calculateRsi(candles = [], period = 14) {
  const safePeriod = Math.max(1, toInteger(period, 14));
  if (!Array.isArray(candles) || candles.length < safePeriod + 1) return null;
  const closes = candles.map(getClose);
  if (closes.some((close) => !Number.isFinite(close))) return null;
  let gains = 0;
  let losses = 0;
  const start = closes.length - safePeriod;
  for (let index = start; index < closes.length; index += 1) {
    const delta = closes[index] - closes[index - 1];
    if (delta >= 0) gains += delta;
    else losses += Math.abs(delta);
  }
  if (losses === 0) return 100;
  const rs = (gains / safePeriod) / (losses / safePeriod);
  return 100 - (100 / (1 + rs));
}

function getSessionAnchorMs(currentEpoch, anchorUtcHour) {
  const current = new Date(currentEpoch);
  let anchorMs = Date.UTC(
    current.getUTCFullYear(),
    current.getUTCMonth(),
    current.getUTCDate(),
    anchorUtcHour,
    0,
    0,
    0
  );
  if (currentEpoch < anchorMs) anchorMs -= 24 * 60 * 60 * 1000;
  return anchorMs;
}

function calculateSessionVwap(candles = [], currentBar = null, parameters = DEFAULTS) {
  const currentEpoch = getEpoch(currentBar || candles[candles.length - 1]);
  if (currentEpoch == null) return { available: false, reasonCode: 'VWAP_TIME_UNAVAILABLE' };
  const anchorMs = getSessionAnchorMs(currentEpoch, parameters.vwapAnchorUtcHour);
  const sessionCandles = [];
  for (let index = candles.length - 1; index >= 0; index -= 1) {
    const candle = candles[index];
    const epoch = getEpoch(candle);
    if (epoch == null || epoch > currentEpoch) continue;
    if (epoch < anchorMs) break;
    sessionCandles.push(candle);
  }
  sessionCandles.reverse();
  if (sessionCandles.length < parameters.minVwapBars) {
    return { available: false, reasonCode: 'VWAP_SESSION_TOO_SHORT', bars: sessionCandles.length, anchorMs };
  }
  let weighted = 0;
  let weight = 0;
  let usedFallbackVolume = false;
  for (const candle of sessionCandles) {
    const typical = getTypicalPrice(candle);
    if (!Number.isFinite(typical)) continue;
    let volume = getVolume(candle);
    if (!Number.isFinite(volume) || volume <= 0) {
      if (!parameters.allowVwapWithoutVolume) continue;
      volume = 1;
      usedFallbackVolume = true;
    }
    weighted += typical * volume;
    weight += volume;
  }
  if (weight <= 0) return { available: false, reasonCode: 'VWAP_VOLUME_UNAVAILABLE', bars: sessionCandles.length, anchorMs };
  return {
    available: true,
    vwap: weighted / weight,
    bars: sessionCandles.length,
    anchorMs,
    usedFallbackVolume,
  };
}

function calculateRecentVwapStates(candles = [], parameters = DEFAULTS, count = 6) {
  const recent = candles.slice(-Math.max(1, count));
  return recent.map((candle, index) => {
    const end = candles.length - recent.length + index + 1;
    const vwap = calculateSessionVwap(candles.slice(0, end), candle, parameters);
    const close = getClose(candle);
    return {
      candle,
      close,
      vwap: vwap.vwap,
      side: Number.isFinite(close) && Number.isFinite(vwap.vwap)
        ? Math.sign(close - vwap.vwap)
        : 0,
    };
  });
}

function directionalEfficiency(candles = [], lookbackBars = 12) {
  const safeLookback = Math.max(2, toInteger(lookbackBars, 12));
  if (!Array.isArray(candles) || candles.length < safeLookback + 1) return null;
  const slice = candles.slice(-safeLookback - 1);
  const closes = slice.map(getClose);
  if (closes.some((close) => !Number.isFinite(close))) return null;
  const net = Math.abs(closes[closes.length - 1] - closes[0]);
  let path = 0;
  for (let index = 1; index < closes.length; index += 1) {
    path += Math.abs(closes[index] - closes[index - 1]);
  }
  return path > 0 ? net / path : 0;
}

function analyzeTrendFilter(setupCandles = [], entryCandles = [], atr, parameters = DEFAULTS) {
  const source = setupCandles.length >= parameters.slowEmaPeriod + parameters.trendSlopeLookbackBars
    ? setupCandles
    : entryCandles;
  const atrRef = latestAtr(source, parameters.atrPeriod) || atr;
  const closes = source.map(getClose);
  const fastSeries = calculateEmaSeries(closes, parameters.fastEmaPeriod);
  const slowSeries = calculateEmaSeries(closes, parameters.slowEmaPeriod);
  const fast = fastSeries.at(-1);
  const slow = slowSeries.at(-1);
  const previousFast = fastSeries.at(-1 - parameters.trendSlopeLookbackBars);
  const efficiency = directionalEfficiency(source, parameters.directionalEfficiencyLookbackBars);
  if (![fast, slow, previousFast, atrRef, efficiency].every(Number.isFinite) || atrRef <= 0) {
    return {
      passed: !parameters.rejectIfTrendUnavailable,
      reasonCode: 'TREND_FILTER_UNAVAILABLE',
      available: false,
    };
  }
  const separationAtr = Math.abs(fast - slow) / atrRef;
  const slopeAtr = Math.abs(fast - previousFast) / atrRef;
  const direction = fast > slow ? 'UP' : fast < slow ? 'DOWN' : 'FLAT';
  const strongTrend = (
    separationAtr > parameters.maxTrendSeparationAtr
    && slopeAtr > parameters.maxTrendSlopeAtr
  ) || efficiency > parameters.maxDirectionalEfficiency;
  return {
    passed: !strongTrend,
    reasonCode: strongTrend ? 'M15_TREND_TOO_STRONG_FOR_MEAN_REVERSION' : null,
    available: true,
    direction,
    separationAtr,
    slopeAtr,
    efficiency,
    atrRef,
  };
}

function analyzeSameSideVwapPush(entryCandles = [], direction, atr, parameters = DEFAULTS) {
  const states = calculateRecentVwapStates(entryCandles, parameters, parameters.maxSameSideVwapBars);
  if (states.length < parameters.maxSameSideVwapBars) return { passed: true, reasonCode: null, states };
  const desiredSide = direction === 'SELL' ? 1 : -1;
  const allSameSide = states.every((state) => state.side === desiredSide);
  const firstClose = states[0].close;
  const lastClose = states.at(-1).close;
  const drift = direction === 'SELL' ? lastClose - firstClose : firstClose - lastClose;
  const persistentPush = allSameSide && Number.isFinite(drift) && drift > parameters.sameSideDriftAtr * atr;
  return {
    passed: !persistentPush,
    reasonCode: persistentPush ? 'VWAP_ONE_SIDE_PUSH_FILTERED' : null,
    states: parameters.debugSignal ? states.map((state) => ({
      close: round(state.close),
      vwap: round(state.vwap),
      side: state.side,
    })) : undefined,
    driftAtr: Number.isFinite(drift) ? drift / atr : null,
  };
}

function highestHigh(candles = []) {
  const highs = candles.map(getHigh).filter(Number.isFinite);
  return highs.length ? Math.max(...highs) : null;
}

function lowestLow(candles = []) {
  const lows = candles.map(getLow).filter(Number.isFinite);
  return lows.length ? Math.min(...lows) : null;
}

function analyzeReversalPattern(entryCandles = [], currentBar = {}, direction, atr, parameters = DEFAULTS) {
  const open = getOpen(currentBar);
  const high = getHigh(currentBar);
  const low = getLow(currentBar);
  const close = getClose(currentBar);
  if (![open, high, low, close, atr].every(Number.isFinite) || atr <= 0) {
    return { passed: false, reasonCode: 'REVERSAL_BAR_UNAVAILABLE' };
  }
  const prior = entryCandles.slice(-parameters.rejectionLookbackBars - 1, -1);
  const body = Math.abs(close - open);
  const range = high - low;
  const upperWick = high - Math.max(open, close);
  const lowerWick = Math.min(open, close) - low;
  const previousClose = getClose(entryCandles[entryCandles.length - 2]);
  const recentHigh = highestHigh(prior);
  const recentLow = lowestLow(prior);
  const falseBreakout = direction === 'SELL'
    ? Number.isFinite(recentHigh) && high > recentHigh + (parameters.breakoutBufferAtr * atr) && close < recentHigh
    : Number.isFinite(recentLow) && low < recentLow - (parameters.breakoutBufferAtr * atr) && close > recentLow;
  const wick = direction === 'SELL' ? upperWick : lowerWick;
  const longWick = wick >= parameters.minWickAtr * atr
    && wick >= Math.max(body, 0.00001) * parameters.minWickBodyRatio;
  const reversalBody = body >= parameters.minReversalBodyAtr * atr;
  const candleTurns = direction === 'SELL'
    ? close < open && (!Number.isFinite(previousClose) || close < previousClose)
    : close > open && (!Number.isFinite(previousClose) || close > previousClose);
  const closeLocation = range > 0 ? (close - low) / range : 0.5;
  const locationConfirms = direction === 'SELL' ? closeLocation <= 0.55 : closeLocation >= 0.45;
  const hasRejection = falseBreakout || longWick;
  const passed = (!parameters.requireFalseBreakoutOrWick || hasRejection)
    && (!parameters.requireReversalCandle || (reversalBody && candleTurns && locationConfirms));
  return {
    passed,
    reasonCode: passed ? null : 'WAITING_FOR_REJECTION_TURN',
    falseBreakout,
    longWick,
    reversalBody,
    candleTurns,
    locationConfirms,
    bodyAtr: body / atr,
    wickAtr: wick / atr,
    closeLocation,
    recentHigh,
    recentLow,
  };
}

function resolveSpread(currentBar, atr, parameters = DEFAULTS) {
  if (!parameters.useSpreadFilter) return { passed: true, score: 8, source: 'disabled' };
  const spreadPoints = toNumber(currentBar.spread ?? currentBar.spreadPoints, null);
  if (!Number.isFinite(spreadPoints)) {
    return parameters.rejectIfSpreadUnavailable
      ? { passed: false, reasonCode: 'SPREAD_UNAVAILABLE', score: 0 }
      : { passed: true, reasonCode: null, score: 4, source: 'unavailable' };
  }
  const spreadAtr = spreadPoints * parameters.spreadPointSize / atr;
  const passed = spreadPoints <= parameters.spreadMaxPoints && spreadAtr <= parameters.spreadAtrMaxRatio;
  return {
    passed,
    reasonCode: passed ? null : 'SPREAD_TOO_WIDE_FOR_VWAP_REVERSION',
    spreadPoints,
    spreadAtr,
    score: passed ? 8 : 0,
  };
}

function countConsecutiveLosses(closedTrades = []) {
  let count = 0;
  for (let index = closedTrades.length - 1; index >= 0; index -= 1) {
    if (toNumber(closedTrades[index]?.pnl, 0) < 0) count += 1;
    else break;
  }
  return count;
}

function checkRiskGuards(context = {}, parameters = DEFAULTS) {
  const barsSinceLastExit = toNumber(context.barsSinceLastExit, null);
  const lastReason = String(context.lastClosedTrade?.exitReason || '').toUpperCase();
  if (Number.isFinite(barsSinceLastExit) && barsSinceLastExit < parameters.cooldownBarsAfterAnyExit) {
    return { blocked: true, reasonCode: 'COOLDOWN_AFTER_EXIT' };
  }
  if (Number.isFinite(barsSinceLastExit) && lastReason.includes('SL') && barsSinceLastExit < parameters.cooldownBarsAfterSL) {
    return { blocked: true, reasonCode: 'COOLDOWN_AFTER_SL' };
  }
  const todayTrades = Array.isArray(context.todayTrades) ? context.todayTrades : [];
  const todayLosses = (Array.isArray(context.todayClosedTrades) ? context.todayClosedTrades : [])
    .filter((trade) => toNumber(trade.pnl, 0) < 0).length;
  if (parameters.maxDailyTrades > 0 && todayTrades.length >= parameters.maxDailyTrades) {
    return { blocked: true, reasonCode: 'MAX_DAILY_TRADES' };
  }
  if (parameters.maxDailyLosses > 0 && todayLosses >= parameters.maxDailyLosses) {
    return { blocked: true, reasonCode: 'MAX_DAILY_LOSSES' };
  }
  const consecutiveLosses = countConsecutiveLosses(context.closedTrades || []);
  if (
    parameters.maxConsecutiveLosses > 0
    && consecutiveLosses >= parameters.maxConsecutiveLosses
    && (!Number.isFinite(barsSinceLastExit) || barsSinceLastExit < parameters.lossStreakCooldownBars)
  ) {
    return { blocked: true, reasonCode: 'LOSS_STREAK_COOLDOWN', consecutiveLosses };
  }
  return { blocked: false, consecutiveLosses, todayLosses, todayTrades: todayTrades.length };
}

function buildExitPlan(parameters = DEFAULTS) {
  return {
    breakeven: { enabled: false },
    trailing: { enabled: false },
    partials: [],
    timeExit: { maxHoldMinutes: parameters.maxMinutesInTrade, reason: 'NAS100_VWAP_REVERSION_TIME_EXIT' },
    adaptiveEvaluator: null,
  };
}

function noSignal(reasonCode, reason, status = 'NO_SETUP', metadata = {}) {
  return {
    signal: 'NONE',
    hasSignal: false,
    status,
    reasonCode,
    reason,
    metadata: {
      source: 'symbolCustom',
      setupType: 'nas100_vwap_mean_reversion',
      module: 'NAS100_VWAP_MEAN_REVERSION',
      ...metadata,
    },
  };
}

function buildScore({ deviationAtr, pattern, trend, spread, rewardRisk }) {
  const deviationScore = clamp((deviationAtr - 1.2) / 1.8, 0, 1) * 24;
  const rejectionScore = (pattern.falseBreakout ? 16 : 0) + (pattern.longWick ? 14 : 0);
  const reversalScore = pattern.candleTurns && pattern.reversalBody ? 18 : 0;
  const trendScore = trend.passed
    ? 20 - clamp((trend.separationAtr || 0) / 0.8, 0, 1) * 8
    : 0;
  const rewardScore = clamp((rewardRisk - 0.5) / 1.2, 0, 1) * 12;
  const spreadScore = spread.score || 0;
  const totalScore = deviationScore + rejectionScore + reversalScore + trendScore + rewardScore + spreadScore;
  return {
    totalScore: round(totalScore, 2),
    deviationScore: round(deviationScore, 2),
    rejectionScore: round(rejectionScore, 2),
    reversalScore,
    trendScore: round(trendScore, 2),
    rewardScore: round(rewardScore, 2),
    spreadScore,
  };
}

class Nas100VwapMeanReversionV1 extends BaseSymbolCustom {
  constructor() {
    super({
      name: NAS100_VWAP_MEAN_REVERSION_V1,
      symbol: 'NAS100',
      description: 'NAS100 M5 VWAP mean reversion for non-trending sessions after ATR-sized VWAP deviation and closed-bar rejection.',
    });
    this.candidatePreset = CANDIDATE_PRESET;
    this.setupType = 'nas100_vwap_mean_reversion';
    this.allowLiveAnalysis = true;
    this.liveBlockedReason = `${NAS100_VWAP_MEAN_REVERSION_V1} requires backtest and paper validation before live execution`;
  }

  getDefaultParameterSchema() {
    return cloneValue(buildParameterSchema());
  }

  getDefaultParameters() {
    return cloneValue(DEFAULTS);
  }

  normalizeParameters(raw) {
    return normalizeParameters(raw);
  }

  analyze(context = {}) {
    const parameters = normalizeParameters(context.parameters || {});
    const symbol = String(context.symbol || this.symbol).trim().toUpperCase();
    if (symbol !== 'NAS100' && !symbol.startsWith('NAS100')) {
      return noSignal('SYMBOL_NOT_SUPPORTED', 'NAS100 VWAP mean reversion supports NAS100 only', 'FILTERED');
    }
    if (!parameters.enabled) return noSignal('STRATEGY_DISABLED', 'Strategy disabled by parameters', 'DISABLED');
    if (parameters.blockNewsWindow && context.isNewsBlackout) {
      return noSignal('NEWS_BLACKOUT', 'News blackout blocks VWAP mean reversion entries', 'FILTERED');
    }

    const evaluation = selectEvaluation(context, parameters);
    if (!evaluation || evaluation.entryCandles.length < Math.max(parameters.longAtrPeriod + 1, parameters.minVwapBars)) {
      return noSignal('INSUFFICIENT_CANDLES', 'Not enough M5 candles for VWAP mean reversion', 'FILTERED');
    }

    const utcHour = getUtcHour(evaluation.currentBar);
    if (parameters.allowedUtcHours.length && !parameters.allowedUtcHours.includes(utcHour)) {
      return noSignal('SESSION_FILTERED', 'VWAP mean reversion is outside the configured session', 'FILTERED', { utcHour });
    }

    const guard = checkRiskGuards(context, parameters);
    if (guard.blocked) return noSignal(guard.reasonCode, 'VWAP mean reversion risk guard is active', 'FILTERED', { guard });

    const atr = latestAtr(evaluation.entryCandles, parameters.atrPeriod);
    const longAtr = latestAtr(evaluation.entryCandles, parameters.longAtrPeriod);
    const shortAtr = simpleAtr(evaluation.entryCandles, parameters.shortAtrPeriod);
    if (![atr, longAtr, shortAtr].every(Number.isFinite) || atr <= 0 || longAtr <= 0) {
      return noSignal('ATR_UNAVAILABLE', 'ATR data is unavailable', 'FILTERED');
    }
    const atrRatio = atr / longAtr;
    const atrSpikeRatio = shortAtr / longAtr;
    if (atrRatio < parameters.minAtrRatio || atrRatio > parameters.maxAtrRatio || atrSpikeRatio > parameters.maxAtrSpikeRatio) {
      return noSignal('VOLATILITY_REGIME_FILTERED', 'Volatility is too quiet or too chaotic for VWAP reversion', 'FILTERED', {
        atr,
        longAtr,
        shortAtr,
        atrRatio,
        atrSpikeRatio,
      });
    }

    const spread = resolveSpread(evaluation.currentBar, atr, parameters);
    if (!spread.passed) return noSignal(spread.reasonCode, 'Spread is too wide for a VWAP target', 'FILTERED', { spread });

    const vwap = calculateSessionVwap(evaluation.entryCandles, evaluation.currentBar, parameters);
    if (!vwap.available || !Number.isFinite(vwap.vwap)) {
      return noSignal(vwap.reasonCode || 'VWAP_UNAVAILABLE', 'Session VWAP is unavailable', 'FILTERED', { vwap });
    }

    const trend = analyzeTrendFilter(evaluation.setupCandles, evaluation.entryCandles, atr, parameters);
    if (!trend.passed) {
      return noSignal(trend.reasonCode, 'M15 trend is too directional for mean reversion', 'FILTERED', { trend });
    }

    const current = evaluation.currentBar;
    const close = getClose(current);
    const high = getHigh(current);
    const low = getLow(current);
    if (![close, high, low].every(Number.isFinite)) {
      return noSignal('PRICE_UNAVAILABLE', 'Current M5 price data is unavailable', 'FILTERED');
    }

    const upperDeviationAtr = (high - vwap.vwap) / atr;
    const lowerDeviationAtr = (vwap.vwap - low) / atr;
    const closeDeviationAtr = (close - vwap.vwap) / atr;
    const shortEligible = parameters.enableSell
      && upperDeviationAtr >= parameters.minDeviationAtr
      && closeDeviationAtr >= parameters.minCloseDeviationAtr
      && upperDeviationAtr <= parameters.maxDeviationAtr;
    const longEligible = parameters.enableBuy
      && lowerDeviationAtr >= parameters.minDeviationAtr
      && -closeDeviationAtr >= parameters.minCloseDeviationAtr
      && lowerDeviationAtr <= parameters.maxDeviationAtr;

    if (!shortEligible && !longEligible) {
      return noSignal('VWAP_DEVIATION_NOT_EXTREME', 'Price has not made a controlled ATR-sized VWAP deviation', 'NO_SETUP', {
        vwap: round(vwap.vwap),
        upperDeviationAtr: round(upperDeviationAtr),
        lowerDeviationAtr: round(lowerDeviationAtr),
        closeDeviationAtr: round(closeDeviationAtr),
      });
    }

    const candidates = [];
    if (shortEligible) candidates.push({ side: 'SELL', deviationAtr: upperDeviationAtr });
    if (longEligible) candidates.push({ side: 'BUY', deviationAtr: lowerDeviationAtr });
    candidates.sort((left, right) => right.deviationAtr - left.deviationAtr);

    const rsi = parameters.useRsiFilter ? calculateRsi(evaluation.entryCandles, parameters.rsiPeriod) : null;
    for (const candidate of candidates) {
      if (parameters.useRsiFilter) {
        const rsiPassed = candidate.side === 'BUY'
          ? Number.isFinite(rsi) && rsi <= parameters.buyMaxRsi
          : Number.isFinite(rsi) && rsi >= parameters.sellMinRsi;
        if (!rsiPassed) continue;
      }

      const sameSidePush = analyzeSameSideVwapPush(evaluation.entryCandles, candidate.side, atr, parameters);
      if (!sameSidePush.passed) continue;

      const pattern = analyzeReversalPattern(evaluation.entryCandles, current, candidate.side, atr, parameters);
      if (!pattern.passed) continue;

      const stopLoss = candidate.side === 'SELL'
        ? high + (parameters.stopBufferAtr * atr)
        : low - (parameters.stopBufferAtr * atr);
      const takeProfit = candidate.side === 'SELL'
        ? vwap.vwap - (parameters.targetPastVwapAtr * atr)
        : vwap.vwap + (parameters.targetPastVwapAtr * atr);
      const riskDistance = Math.abs(stopLoss - close);
      const rewardDistance = Math.abs(close - takeProfit);
      const riskAtr = riskDistance / atr;
      const rewardRisk = riskDistance > 0 ? rewardDistance / riskDistance : null;
      const validGeometry = candidate.side === 'SELL'
        ? stopLoss > close && takeProfit < close
        : stopLoss < close && takeProfit > close;
      if (
        !validGeometry
        || !Number.isFinite(rewardRisk)
        || riskAtr < parameters.minRiskAtr
        || riskAtr > parameters.maxRiskAtr
        || rewardRisk < parameters.minRewardRisk
        || rewardRisk > parameters.maxTargetR
      ) {
        continue;
      }

      const score = buildScore({
        deviationAtr: candidate.deviationAtr,
        pattern,
        trend,
        spread,
        rewardRisk,
      });
      if (score.totalScore < parameters.minSignalScore) continue;

      const effectiveExitPlan = buildExitPlan(parameters);
      const metadata = {
        source: 'symbolCustom',
        symbolCustomName: this.name,
        logicName: this.name,
        strategyType: 'SymbolCustom',
        setupType: this.setupType,
        module: 'NAS100_VWAP_MEAN_REVERSION',
        entryModule: 'VWAP_EXTREME_REJECTION',
        candidatePreset: this.candidatePreset,
        pattern: candidate.side === 'SELL'
          ? 'NAS100_VWAP_UPPER_DEVIATION_REJECTION'
          : 'NAS100_VWAP_LOWER_DEVIATION_REJECTION',
        side: candidate.side,
        closedBarSafe: true,
        repaintSafe: true,
        vwap: round(vwap.vwap),
        vwapBars: vwap.bars,
        atr,
        longAtr,
        shortAtr,
        atrRatio,
        atrSpikeRatio,
        deviationAtr: candidate.deviationAtr,
        closeDeviationAtr,
        trend,
        pattern,
        sameSidePush,
        spread,
        rsi,
        riskDistance,
        riskAtr,
        rewardRisk,
        score,
        effectiveExitPlan,
        targetModel: parameters.targetPastVwapAtr > 0 ? 'VWAP_OTHER_SIDE' : 'VWAP_RETURN',
        parameters: parameters.debugSignal ? cloneValue(parameters) : undefined,
      };

      return {
        signal: candidate.side,
        hasSignal: true,
        status: 'TRIGGERED',
        symbolCustomName: this.name,
        logicName: this.name,
        reasonCode: `NAS100_VWAP_MEAN_REVERSION_${candidate.side}`,
        reason: `${candidate.side} NAS100 VWAP mean reversion after ATR-sized deviation and M5 rejection turn`,
        confidence: round(score.totalScore / 100, 4),
        rawConfidence: round(score.totalScore / 100, 4),
        marketQualityScore: score.totalScore,
        marketQualityThreshold: parameters.minSignalScore,
        sl: round(stopLoss),
        tp: round(takeProfit),
        stopLoss: round(stopLoss),
        takeProfit: round(takeProfit),
        riskReward: round(rewardRisk),
        effectiveExitPlan,
        moduleName: 'VWAP_EXTREME_REJECTION',
        entrySwing: candidate.side === 'SELL' ? high : low,
        zoneBoundary: round(vwap.vwap),
        structureAnchor: candidate.side === 'SELL' ? high : low,
        repaintSafe: true,
        metadata,
      };
    }

    return noSignal('WAITING_FOR_VWAP_REJECTION_CONFIRMATION', 'VWAP deviation is present but rejection, trend, or reward filter has not confirmed', 'NO_SETUP', {
      vwap: round(vwap.vwap),
      upperDeviationAtr: round(upperDeviationAtr),
      lowerDeviationAtr: round(lowerDeviationAtr),
      closeDeviationAtr: round(closeDeviationAtr),
      trend,
      rsi,
    });
  }
}

Nas100VwapMeanReversionV1.NAS100_VWAP_MEAN_REVERSION_V1 = NAS100_VWAP_MEAN_REVERSION_V1;
Nas100VwapMeanReversionV1.NAS100_VWAP_MEAN_REVERSION_V1_VERSION = NAS100_VWAP_MEAN_REVERSION_V1_VERSION;
Nas100VwapMeanReversionV1.CANDIDATE_PRESET = CANDIDATE_PRESET;
Nas100VwapMeanReversionV1.DEFAULTS = DEFAULTS;
Nas100VwapMeanReversionV1._internals = {
  analyzeReversalPattern,
  analyzeSameSideVwapPush,
  analyzeTrendFilter,
  calculateSessionVwap,
  checkRiskGuards,
  normalizeParameters,
  selectEvaluation,
};

module.exports = Nas100VwapMeanReversionV1;
module.exports.NAS100_VWAP_MEAN_REVERSION_V1 = NAS100_VWAP_MEAN_REVERSION_V1;
module.exports.NAS100_VWAP_MEAN_REVERSION_V1_VERSION = NAS100_VWAP_MEAN_REVERSION_V1_VERSION;
module.exports.DEFAULTS = DEFAULTS;
