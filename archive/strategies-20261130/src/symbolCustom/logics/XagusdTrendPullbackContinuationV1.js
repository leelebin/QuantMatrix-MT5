const BaseSymbolCustom = require('../BaseSymbolCustom');

const XAGUSD_TREND_PULLBACK_CONTINUATION_V1 = 'XAGUSD_TREND_PULLBACK_CONTINUATION_V1';
const XAGUSD_TREND_PULLBACK_CONTINUATION_V1_VERSION = 1;
const CANDIDATE_PRESET = 'xagusd_h1_m15_trend_pullback_default';
const LIVE_BLOCKED_REASON = 'XAGUSD_TREND_PULLBACK_CONTINUATION_V1 live execution is blocked by default';

const DEFAULT_PARAMETER_SCHEMA = Object.freeze([
  { key: 'logicId', label: 'Logic ID', type: 'string', defaultValue: XAGUSD_TREND_PULLBACK_CONTINUATION_V1 },
  { key: 'mode', label: 'Mode', type: 'string', defaultValue: 'SYMBOLCUSTOM' },
  { key: 'source', label: 'Source', type: 'string', defaultValue: 'symbolCustom' },
  { key: 'symbol', label: 'Symbol', type: 'string', defaultValue: 'XAGUSD' },
  { key: 'enabled', label: 'Enabled', type: 'boolean', defaultValue: false },
  { key: 'setupTimeframe', label: 'Setup Timeframe', type: 'string', defaultValue: '15m' },
  { key: 'entryTimeframe', label: 'Entry Timeframe', type: 'string', defaultValue: '15m' },
  { key: 'higherTimeframe', label: 'Higher Timeframe', type: 'string', defaultValue: '1h' },
  { key: 'enableBuy', label: 'Enable BUY', type: 'boolean', defaultValue: true },
  { key: 'enableSell', label: 'Enable SELL', type: 'boolean', defaultValue: true },
  { key: 'higherFastEmaPeriod', label: 'H1 Fast EMA Period', type: 'number', defaultValue: 20, min: 5, max: 80, step: 1 },
  { key: 'higherSlowEmaPeriod', label: 'H1 Slow EMA Period', type: 'number', defaultValue: 50, min: 20, max: 160, step: 1 },
  { key: 'entryFastEmaPeriod', label: 'M15 Fast EMA Period', type: 'number', defaultValue: 20, min: 5, max: 80, step: 1 },
  { key: 'entrySlowEmaPeriod', label: 'M15 Slow EMA Period', type: 'number', defaultValue: 50, min: 20, max: 160, step: 1 },
  { key: 'adxPeriod', label: 'ADX Period', type: 'number', defaultValue: 14, min: 5, max: 40, step: 1 },
  { key: 'minAdx', label: 'Minimum H1 ADX', type: 'number', defaultValue: 18, min: 5, max: 60, step: 1 },
  { key: 'atrPeriod', label: 'ATR Period', type: 'number', defaultValue: 14, min: 5, max: 40, step: 1 },
  { key: 'longAtrPeriod', label: 'Long ATR Period', type: 'number', defaultValue: 50, min: 20, max: 160, step: 5 },
  { key: 'shortAtrPeriod', label: 'Short ATR Period', type: 'number', defaultValue: 5, min: 3, max: 20, step: 1 },
  { key: 'minAtr', label: 'Minimum ATR', type: 'number', defaultValue: 0, min: 0, max: 5, step: 0.001 },
  { key: 'minAtrRatio', label: 'Minimum ATR / Long ATR', type: 'number', defaultValue: 0.35, min: 0, max: 2, step: 0.05 },
  { key: 'maxAtrRatio', label: 'Maximum ATR / Long ATR', type: 'number', defaultValue: 1.8, min: 0.5, max: 5, step: 0.05 },
  { key: 'maxAtrSpikeRatio', label: 'Maximum Short ATR / Long ATR', type: 'number', defaultValue: 2.2, min: 1, max: 6, step: 0.1 },
  { key: 'pullbackLookbackBars', label: 'Pullback Lookback Bars', type: 'number', defaultValue: 6, min: 1, max: 24, step: 1 },
  { key: 'pullbackToleranceAtr', label: 'Pullback EMA Tolerance ATR', type: 'number', defaultValue: 0.12, min: 0, max: 1, step: 0.01 },
  { key: 'reclaimToleranceAtr', label: 'EMA20 Reclaim Tolerance ATR', type: 'number', defaultValue: 0.02, min: 0, max: 0.5, step: 0.01 },
  { key: 'maxPullbackBeyondEma50Atr', label: 'Max Pullback Beyond EMA50 ATR', type: 'number', defaultValue: 0.55, min: 0, max: 4, step: 0.05 },
  { key: 'requireReclaimCross', label: 'Require EMA20 Reclaim Cross', type: 'boolean', defaultValue: true },
  { key: 'structureBufferAtr', label: 'Structure Stop Buffer ATR', type: 'number', defaultValue: 0.3, min: 0, max: 1, step: 0.05 },
  { key: 'slAtrMultiplier', label: 'Fallback SL ATR Multiplier', type: 'number', defaultValue: 1.3, min: 0.5, max: 4, step: 0.05 },
  { key: 'minStructureStopAtr', label: 'Min Structure Stop ATR', type: 'number', defaultValue: 1.0, min: 0.3, max: 4, step: 0.05 },
  { key: 'maxStructureStopAtr', label: 'Max Structure Stop ATR', type: 'number', defaultValue: 1.8, min: 0.5, max: 6, step: 0.05 },
  { key: 'riskReward', label: 'Risk Reward', type: 'number', defaultValue: 2.0, min: 1, max: 5, step: 0.1 },
  { key: 'partialTakeProfitR', label: 'TP1 R', type: 'number', defaultValue: 1.0, min: 0.2, max: 3, step: 0.1 },
  { key: 'partialCloseFraction', label: 'TP1 Close Fraction', type: 'number', defaultValue: 0.5, min: 0.1, max: 0.9, step: 0.05 },
  { key: 'breakevenAtR', label: 'Breakeven At R', type: 'number', defaultValue: 1.0, min: 0.2, max: 3, step: 0.1 },
  { key: 'trailingStartR', label: 'ATR Trail Start R', type: 'number', defaultValue: 2.0, min: 0.5, max: 5, step: 0.1 },
  { key: 'trailingDistanceAtr', label: 'ATR Trail Distance ATR', type: 'number', defaultValue: 1.0, min: 0.3, max: 4, step: 0.1 },
  { key: 'ema20TrailAfterR', label: 'EMA20 Trail After R', type: 'number', defaultValue: 1.0, min: 0, max: 5, step: 0.1 },
  { key: 'maxBarsInTrade', label: 'Max Bars In Trade', type: 'number', defaultValue: 96, min: 4, max: 480, step: 4 },
  { key: 'maxMinutesInTrade', label: 'Max Minutes In Trade', type: 'number', defaultValue: 2880, min: 60, max: 14400, step: 30 },
  { key: 'cooldownBarsAfterAnyExit', label: 'Cooldown Bars After Any Exit', type: 'number', defaultValue: 4, min: 0, max: 96, step: 1 },
  { key: 'cooldownBarsAfterSL', label: 'Cooldown Bars After SL', type: 'number', defaultValue: 16, min: 0, max: 192, step: 1 },
  { key: 'maxDailyTrades', label: 'Max Daily Trades', type: 'number', defaultValue: 3, min: 0, max: 20, step: 1 },
  { key: 'maxDailyLosses', label: 'Max Daily Losses', type: 'number', defaultValue: 2, min: 0, max: 10, step: 1 },
  { key: 'maxConsecutiveLosses', label: 'Max Consecutive Losses', type: 'number', defaultValue: 3, min: 0, max: 10, step: 1 },
  { key: 'useSpreadFilter', label: 'Use Spread Filter', type: 'boolean', defaultValue: true },
  { key: 'spreadMaxPoints', label: 'Max Spread Points', type: 'number', defaultValue: 80, min: 1, max: 300, step: 1 },
  { key: 'spreadPointSize', label: 'Spread Point Size', type: 'number', defaultValue: 0.001, min: 0.00001, max: 1, step: 0.00001 },
  { key: 'spreadAtrMaxRatio', label: 'Max Spread ATR Ratio', type: 'number', defaultValue: 0.08, min: 0.005, max: 0.5, step: 0.005 },
  { key: 'spreadAverageLookbackBars', label: 'Spread Average Lookback Bars', type: 'number', defaultValue: 20, min: 3, max: 120, step: 1 },
  { key: 'maxSpreadAverageMultiple', label: 'Max Spread Average Multiple', type: 'number', defaultValue: 1.5, min: 1, max: 5, step: 0.1 },
  { key: 'rejectIfSpreadUnavailable', label: 'Reject If Spread Unavailable', type: 'boolean', defaultValue: false },
  { key: 'allowedUtcHours', label: 'Allowed UTC Hours', type: 'json', defaultValue: [7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20] },
  { key: 'blockNewsWindow', label: 'Block News Window', type: 'boolean', defaultValue: true },
  { key: 'minSignalScore', label: 'Min Signal Score', type: 'number', defaultValue: 72, min: 40, max: 100, step: 1 },
  { key: 'debugSignal', label: 'Debug Signal', type: 'boolean', defaultValue: true },
]);

function cloneValue(value) {
  return JSON.parse(JSON.stringify(value));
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

function round(value, digits = 4) {
  const number = Number(value);
  return Number.isFinite(number) ? parseFloat(number.toFixed(digits)) : null;
}

function buildDefaultParameters() {
  return DEFAULT_PARAMETER_SCHEMA.reduce((params, field) => {
    params[field.key] = cloneValue(field.defaultValue);
    return params;
  }, {});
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
    requireReclaimCross: toBoolean(merged.requireReclaimCross, true),
    useSpreadFilter: toBoolean(merged.useSpreadFilter, true),
    rejectIfSpreadUnavailable: toBoolean(merged.rejectIfSpreadUnavailable, false),
    blockNewsWindow: toBoolean(merged.blockNewsWindow, true),
    debugSignal: toBoolean(merged.debugSignal, true),
    higherFastEmaPeriod: Math.max(2, toInteger(merged.higherFastEmaPeriod, 20)),
    higherSlowEmaPeriod: Math.max(3, toInteger(merged.higherSlowEmaPeriod, 50)),
    entryFastEmaPeriod: Math.max(2, toInteger(merged.entryFastEmaPeriod, 20)),
    entrySlowEmaPeriod: Math.max(3, toInteger(merged.entrySlowEmaPeriod, 50)),
    adxPeriod: Math.max(2, toInteger(merged.adxPeriod, 14)),
    minAdx: Math.max(0, toNumber(merged.minAdx, 18)),
    atrPeriod: Math.max(2, toInteger(merged.atrPeriod, 14)),
    longAtrPeriod: Math.max(3, toInteger(merged.longAtrPeriod, 50)),
    shortAtrPeriod: Math.max(2, toInteger(merged.shortAtrPeriod, 5)),
    minAtr: Math.max(0, toNumber(merged.minAtr, 0)),
    minAtrRatio: Math.max(0, toNumber(merged.minAtrRatio, 0.35)),
    maxAtrRatio: Math.max(0.01, toNumber(merged.maxAtrRatio, 1.8)),
    maxAtrSpikeRatio: Math.max(1, toNumber(merged.maxAtrSpikeRatio, 2.2)),
    pullbackLookbackBars: Math.max(1, toInteger(merged.pullbackLookbackBars, 6)),
    pullbackToleranceAtr: Math.max(0, toNumber(merged.pullbackToleranceAtr, 0.12)),
    reclaimToleranceAtr: Math.max(0, toNumber(merged.reclaimToleranceAtr, 0.02)),
    maxPullbackBeyondEma50Atr: Math.max(0, toNumber(merged.maxPullbackBeyondEma50Atr, 0.55)),
    structureBufferAtr: Math.max(0, toNumber(merged.structureBufferAtr, 0.3)),
    slAtrMultiplier: Math.max(0.1, toNumber(merged.slAtrMultiplier, 1.3)),
    minStructureStopAtr: Math.max(0.1, toNumber(merged.minStructureStopAtr, 1.0)),
    maxStructureStopAtr: Math.max(0.1, toNumber(merged.maxStructureStopAtr, 1.8)),
    riskReward: Math.max(1, toNumber(merged.riskReward, 2.0)),
    partialTakeProfitR: Math.max(0.1, toNumber(merged.partialTakeProfitR, 1.0)),
    partialCloseFraction: clamp(toNumber(merged.partialCloseFraction, 0.5), 0.01, 0.99),
    breakevenAtR: Math.max(0.1, toNumber(merged.breakevenAtR, 1.0)),
    trailingStartR: Math.max(0.1, toNumber(merged.trailingStartR, 2.0)),
    trailingDistanceAtr: Math.max(0.1, toNumber(merged.trailingDistanceAtr, 1.0)),
    ema20TrailAfterR: Math.max(0, toNumber(merged.ema20TrailAfterR, 1.0)),
    maxBarsInTrade: Math.max(1, toInteger(merged.maxBarsInTrade, 96)),
    maxMinutesInTrade: Math.max(1, toInteger(merged.maxMinutesInTrade, 2880)),
    cooldownBarsAfterAnyExit: Math.max(0, toInteger(merged.cooldownBarsAfterAnyExit, 4)),
    cooldownBarsAfterSL: Math.max(0, toInteger(merged.cooldownBarsAfterSL, 16)),
    maxDailyTrades: Math.max(0, toInteger(merged.maxDailyTrades, 3)),
    maxDailyLosses: Math.max(0, toInteger(merged.maxDailyLosses, 2)),
    maxConsecutiveLosses: Math.max(0, toInteger(merged.maxConsecutiveLosses, 3)),
    spreadMaxPoints: Math.max(0, toNumber(merged.spreadMaxPoints, 80)),
    spreadPointSize: Math.max(0.00001, toNumber(merged.spreadPointSize, 0.001)),
    spreadAtrMaxRatio: Math.max(0, toNumber(merged.spreadAtrMaxRatio, 0.08)),
    spreadAverageLookbackBars: Math.max(1, toInteger(merged.spreadAverageLookbackBars, 20)),
    maxSpreadAverageMultiple: Math.max(1, toNumber(merged.maxSpreadAverageMultiple, 1.5)),
    minSignalScore: Math.max(1, toInteger(merged.minSignalScore, 72)),
    allowedUtcHours: merged.allowedUtcHours,
  };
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

function getCandleTime(candle = {}) {
  return candle.time || candle.timestamp || candle.date || null;
}

function toEpoch(value) {
  if (!value) return null;
  const epoch = Date.parse(value);
  return Number.isFinite(epoch) ? epoch : null;
}

function getUtcHour(context = {}, currentBar = {}) {
  const explicit = Number(context.currentUtcHour);
  if (Number.isInteger(explicit) && explicit >= 0 && explicit <= 23) return explicit;
  const epoch = toEpoch(getCandleTime(currentBar));
  return epoch == null ? null : new Date(epoch).getUTCHours();
}

function getClose(candle = {}) {
  return toNumber(candle.close, null);
}

function normalizeSymbol(symbol) {
  return String(symbol || '').trim().toUpperCase();
}

function isXagusdSymbol(symbol) {
  const normalized = normalizeSymbol(symbol);
  return normalized === 'XAGUSD' || /^XAGUSD[A-Z0-9._-]*$/.test(normalized);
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

function calculateAtrSeries(candles = [], period = 14) {
  const safePeriod = Math.max(1, toInteger(period, 14));
  const result = Array(candles.length).fill(null);
  if (!Array.isArray(candles) || candles.length < safePeriod + 1) return result;
  const trueRanges = candles.map((candle, index) => {
    const high = toNumber(candle.high, null);
    const low = toNumber(candle.low, null);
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

function calculateAdxSeries(candles = [], period = 14) {
  const safePeriod = Math.max(1, toInteger(period, 14));
  const result = Array(candles.length).fill(null);
  if (!Array.isArray(candles) || candles.length < (safePeriod * 2) + 1) return result;
  const trueRanges = Array(candles.length).fill(null);
  const plusDm = Array(candles.length).fill(null);
  const minusDm = Array(candles.length).fill(null);
  for (let index = 1; index < candles.length; index += 1) {
    const current = candles[index] || {};
    const previous = candles[index - 1] || {};
    const high = toNumber(current.high, null);
    const low = toNumber(current.low, null);
    const previousHigh = toNumber(previous.high, null);
    const previousLow = toNumber(previous.low, null);
    const previousClose = getClose(previous);
    if (![high, low, previousHigh, previousLow, previousClose].every(Number.isFinite)) continue;
    const upMove = high - previousHigh;
    const downMove = previousLow - low;
    trueRanges[index] = Math.max(high - low, Math.abs(high - previousClose), Math.abs(low - previousClose));
    plusDm[index] = upMove > downMove && upMove > 0 ? upMove : 0;
    minusDm[index] = downMove > upMove && downMove > 0 ? downMove : 0;
  }

  const dx = Array(candles.length).fill(null);
  for (let index = safePeriod; index < candles.length; index += 1) {
    const range = trueRanges.slice(index - safePeriod + 1, index + 1);
    const plus = plusDm.slice(index - safePeriod + 1, index + 1);
    const minus = minusDm.slice(index - safePeriod + 1, index + 1);
    if ([...range, ...plus, ...minus].some((value) => !Number.isFinite(value))) continue;
    const trSum = range.reduce((sum, value) => sum + value, 0);
    if (trSum <= 0) continue;
    const plusDi = 100 * plus.reduce((sum, value) => sum + value, 0) / trSum;
    const minusDi = 100 * minus.reduce((sum, value) => sum + value, 0) / trSum;
    const denominator = plusDi + minusDi;
    dx[index] = denominator > 0 ? 100 * Math.abs(plusDi - minusDi) / denominator : 0;
  }

  for (let index = (safePeriod * 2) - 1; index < candles.length; index += 1) {
    const window = dx.slice(index - safePeriod + 1, index + 1);
    if (window.some((value) => !Number.isFinite(value))) continue;
    result[index] = window.reduce((sum, value) => sum + value, 0) / window.length;
  }
  return result;
}

function calculateSimpleAtr(candles = [], period = 14) {
  const source = Array.isArray(candles) ? candles.slice(-Math.max(1, period + 1)) : [];
  if (source.length < period + 1) return null;
  const values = [];
  for (let index = 1; index < source.length; index += 1) {
    const current = source[index] || {};
    const previous = source[index - 1] || {};
    const high = toNumber(current.high, null);
    const low = toNumber(current.low, null);
    const previousClose = getClose(previous);
    if (![high, low, previousClose].every(Number.isFinite)) return null;
    values.push(Math.max(high - low, Math.abs(high - previousClose), Math.abs(low - previousClose)));
  }
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

function getSpreadPrice(candle = {}, parameters = {}) {
  const rawPriceSpread = candle.spreadPrice ?? candle.currentSpreadPrice;
  if (rawPriceSpread !== undefined && rawPriceSpread !== null && rawPriceSpread !== '') {
    return toNumber(rawPriceSpread, null);
  }
  const rawPointSpread = candle.spread ?? candle.currentSpread ?? candle.spreadPoints;
  if (rawPointSpread !== undefined && rawPointSpread !== null && rawPointSpread !== '') {
    const spreadPoints = toNumber(rawPointSpread, null);
    return Number.isFinite(spreadPoints) ? spreadPoints * parameters.spreadPointSize : null;
  }
  return null;
}

function getSpreadPoints(candle = {}, parameters = {}) {
  const rawPointSpread = candle.spread ?? candle.currentSpread ?? candle.spreadPoints;
  if (rawPointSpread !== undefined && rawPointSpread !== null && rawPointSpread !== '') {
    return toNumber(rawPointSpread, null);
  }
  const spread = getSpreadPrice(candle, parameters);
  return Number.isFinite(spread) && parameters.spreadPointSize > 0 ? spread / parameters.spreadPointSize : null;
}

function resolveSpreadInfo(candles = [], index = 0, atr = null, parameters = {}) {
  const currentBar = candles[index] || {};
  const spread = getSpreadPrice(currentBar, parameters);
  const spreadPoints = getSpreadPoints(currentBar, parameters);
  const spreadAtr = Number.isFinite(spread) && Number.isFinite(atr) && atr > 0 ? spread / atr : null;
  const start = Math.max(0, index - parameters.spreadAverageLookbackBars);
  const recentSpreadPoints = candles.slice(start, index)
    .map((candle) => getSpreadPoints(candle, parameters))
    .filter(Number.isFinite);
  const averageSpreadPoints = recentSpreadPoints.length
    ? recentSpreadPoints.reduce((sum, value) => sum + value, 0) / recentSpreadPoints.length
    : null;
  const spreadAverageMultiple = Number.isFinite(spreadPoints) && Number.isFinite(averageSpreadPoints) && averageSpreadPoints > 0
    ? spreadPoints / averageSpreadPoints
    : null;

  if (!parameters.useSpreadFilter) {
    return { passed: true, spread, spreadPoints, spreadAtr, averageSpreadPoints, spreadAverageMultiple, score: 12 };
  }
  if (!Number.isFinite(spread)) {
    return {
      passed: !parameters.rejectIfSpreadUnavailable,
      reasonCode: parameters.rejectIfSpreadUnavailable ? 'SPREAD_UNAVAILABLE' : null,
      spread,
      spreadPoints,
      spreadAtr,
      averageSpreadPoints,
      spreadAverageMultiple,
      score: parameters.rejectIfSpreadUnavailable ? 0 : 8,
    };
  }
  if (Number.isFinite(spreadPoints) && parameters.spreadMaxPoints > 0 && spreadPoints > parameters.spreadMaxPoints) {
    return { passed: false, reasonCode: 'SPREAD_TOO_WIDE', spread, spreadPoints, spreadAtr, averageSpreadPoints, spreadAverageMultiple, score: 0 };
  }
  if (
    Number.isFinite(spreadAverageMultiple)
    && parameters.maxSpreadAverageMultiple > 0
    && spreadAverageMultiple > parameters.maxSpreadAverageMultiple
  ) {
    return { passed: false, reasonCode: 'SPREAD_ABOVE_RECENT_AVERAGE', spread, spreadPoints, spreadAtr, averageSpreadPoints, spreadAverageMultiple, score: 0 };
  }
  if (Number.isFinite(spreadAtr) && parameters.spreadAtrMaxRatio > 0 && spreadAtr > parameters.spreadAtrMaxRatio) {
    return { passed: false, reasonCode: 'SPREAD_TOO_WIDE', spread, spreadPoints, spreadAtr, averageSpreadPoints, spreadAverageMultiple, score: 0 };
  }
  return {
    passed: true,
    spread,
    spreadPoints,
    spreadAtr,
    averageSpreadPoints,
    spreadAverageMultiple,
    score: Number.isFinite(spreadAverageMultiple) && spreadAverageMultiple > parameters.maxSpreadAverageMultiple * 0.85 ? 8 : 12,
  };
}

function getConsecutiveLosses(closedTrades = []) {
  let count = 0;
  for (let index = closedTrades.length - 1; index >= 0; index -= 1) {
    const pnl = toNumber(closedTrades[index].pnl ?? closedTrades[index].profitLoss, 0);
    if (pnl < 0) count += 1;
    else break;
  }
  return count;
}

function checkGuards(context = {}, parameters = {}) {
  const lastClosedTrade = context.lastClosedTrade || null;
  const barsSinceLastExit = context.barsSinceLastExit;
  if (lastClosedTrade && barsSinceLastExit != null && barsSinceLastExit < parameters.cooldownBarsAfterAnyExit) {
    return { blocked: true, reasonCode: 'COOLDOWN_ACTIVE', reason: 'Cooldown active after previous exit' };
  }
  if (
    lastClosedTrade
    && String(lastClosedTrade.exitReason || '').toUpperCase().includes('SL')
    && barsSinceLastExit != null
    && barsSinceLastExit < parameters.cooldownBarsAfterSL
  ) {
    return { blocked: true, reasonCode: 'COOLDOWN_ACTIVE', reason: 'Cooldown active after SL' };
  }
  const todayTrades = Array.isArray(context.todayTrades) ? context.todayTrades : [];
  if (parameters.maxDailyTrades > 0 && todayTrades.length >= parameters.maxDailyTrades) {
    return { blocked: true, reasonCode: 'MAX_DAILY_TRADES_REACHED', reason: 'Max daily trades reached' };
  }
  const todayClosedTrades = Array.isArray(context.todayClosedTrades) ? context.todayClosedTrades : [];
  const todayLosses = todayClosedTrades.filter((trade) => toNumber(trade.pnl ?? trade.profitLoss, 0) < 0).length;
  if (parameters.maxDailyLosses > 0 && todayLosses >= parameters.maxDailyLosses) {
    return { blocked: true, reasonCode: 'DAILY_LOSS_LIMIT_REACHED', reason: 'Max daily losses reached' };
  }
  const consecutiveLosses = getConsecutiveLosses(todayClosedTrades);
  if (parameters.maxConsecutiveLosses > 0 && consecutiveLosses >= parameters.maxConsecutiveLosses) {
    return { blocked: true, reasonCode: 'CONSECUTIVE_LOSS_GUARD_ACTIVE', reason: 'Max consecutive losses reached' };
  }
  return { blocked: false, todayLosses, todayTradeCount: todayTrades.length, consecutiveLosses };
}

function getPositionSide(position = {}) {
  const normalized = String(position.side || position.type || '').trim().toUpperCase();
  return normalized === 'BUY' || normalized === 'SELL' ? normalized : null;
}

function calculatePositionR(openPosition = {}, currentBar = {}) {
  const side = getPositionSide(openPosition);
  const entry = toNumber(openPosition.entryPrice, null);
  const sl = toNumber(openPosition.originalSl ?? openPosition.sl ?? openPosition.currentSl, null);
  const close = getClose(currentBar);
  if (!side || ![entry, sl, close].every(Number.isFinite)) return null;
  const risk = Math.abs(entry - sl);
  if (risk <= 0) return null;
  return side === 'BUY' ? (close - entry) / risk : (entry - close) / risk;
}

function checkOpenPositionTimeExit(context = {}, parameters = {}) {
  const openPosition = context.openPosition;
  if (!openPosition) return null;
  const currentIndex = Number(context.currentIndex);
  const entryIndex = Number(openPosition.entryIndex);
  if (Number.isFinite(currentIndex) && Number.isFinite(entryIndex) && currentIndex - entryIndex >= parameters.maxBarsInTrade) {
    return {
      signal: 'CLOSE',
      status: 'TRIGGERED',
      reason: 'Max bars in trade reached for XAGUSD trend pullback continuation',
      metadata: { exitRule: 'MAX_BARS_IN_TRADE', setupType: 'xagusd_trend_pullback_continuation' },
    };
  }
  const currentEpoch = toEpoch(getCandleTime(context.currentBar || {}));
  const entryEpoch = toEpoch(openPosition.entryTime);
  if (currentEpoch != null && entryEpoch != null) {
    const minutes = (currentEpoch - entryEpoch) / (60 * 1000);
    if (minutes >= parameters.maxMinutesInTrade) {
      return {
        signal: 'CLOSE',
        status: 'TRIGGERED',
        reason: 'Max minutes in trade reached for XAGUSD trend pullback continuation',
        metadata: { exitRule: 'MAX_MINUTES_IN_TRADE', holdingMinutes: minutes, setupType: 'xagusd_trend_pullback_continuation' },
      };
    }
  }
  return null;
}

function buildOpenPositionManaged(debug = {}) {
  return {
    signal: 'NONE',
    status: 'NO_SETUP',
    reason: 'Open XAGUSD trend pullback position is managed by SL/TP/EMA/ATR exits',
    reasonCode: 'OPEN_POSITION_MANAGED',
    metadata: {
      source: 'symbolCustom',
      symbolCustomName: XAGUSD_TREND_PULLBACK_CONTINUATION_V1,
      logicName: XAGUSD_TREND_PULLBACK_CONTINUATION_V1,
      setupType: 'xagusd_trend_pullback_continuation',
      debug,
    },
  };
}

function checkOpenPositionTrendExit({ context = {}, candles = [], index = 0, indicators = {}, parameters = {} }) {
  const openPosition = context.openPosition;
  if (!openPosition) return null;
  const side = getPositionSide(openPosition);
  const currentBar = candles[index] || context.currentBar || {};
  const close = getClose(currentBar);
  const ema20 = toNumber(indicators.ema20?.[index], null);
  const ema50 = toNumber(indicators.ema50?.[index], null);
  const currentR = calculatePositionR(openPosition, currentBar);
  const debug = { side, close, ema20, ema50, currentR };
  if (!side || ![close, ema20, ema50].every(Number.isFinite)) return buildOpenPositionManaged(debug);

  if (side === 'BUY' && close < ema50) {
    return {
      signal: 'CLOSE',
      status: 'TRIGGERED',
      reason: 'M15 close broke below EMA50 for XAGUSD long trend pullback',
      metadata: { exitRule: 'M15_EMA50_INVALIDATION', setupType: 'xagusd_trend_pullback_continuation', debug },
    };
  }
  if (side === 'SELL' && close > ema50) {
    return {
      signal: 'CLOSE',
      status: 'TRIGGERED',
      reason: 'M15 close broke above EMA50 for XAGUSD short trend pullback',
      metadata: { exitRule: 'M15_EMA50_INVALIDATION', setupType: 'xagusd_trend_pullback_continuation', debug },
    };
  }
  if (Number.isFinite(currentR) && currentR >= parameters.ema20TrailAfterR) {
    if (side === 'BUY' && close < ema20) {
      return {
        signal: 'CLOSE',
        status: 'TRIGGERED',
        reason: 'M15 close broke below EMA20 after profit for XAGUSD long trend pullback',
        metadata: { exitRule: 'M15_EMA20_TRAILING_EXIT', setupType: 'xagusd_trend_pullback_continuation', debug },
      };
    }
    if (side === 'SELL' && close > ema20) {
      return {
        signal: 'CLOSE',
        status: 'TRIGGERED',
        reason: 'M15 close broke above EMA20 after profit for XAGUSD short trend pullback',
        metadata: { exitRule: 'M15_EMA20_TRAILING_EXIT', setupType: 'xagusd_trend_pullback_continuation', debug },
      };
    }
  }
  return buildOpenPositionManaged(debug);
}

function buildNoSignal({ reasonCode, reason, status = 'NO_SETUP', side = null, debug = {}, parameters = {} }) {
  const metadata = {
    source: 'symbolCustom',
    symbolCustomName: XAGUSD_TREND_PULLBACK_CONTINUATION_V1,
    logicName: XAGUSD_TREND_PULLBACK_CONTINUATION_V1,
    strategyType: 'SymbolCustom',
    setupType: 'xagusd_trend_pullback_continuation',
    candidatePreset: CANDIDATE_PRESET,
    hasSignal: false,
    side,
    reasonCode,
    filterReason: reason,
    debug: parameters.debugSignal === false ? undefined : debug,
  };
  return {
    signal: 'NONE',
    hasSignal: false,
    status,
    reason,
    reasonCode,
    filterReason: reason,
    metadata,
  };
}

function findPullbackTouch({ candles, indicators, index, side, parameters, atr }) {
  const tolerance = atr * parameters.pullbackToleranceAtr;
  const startIndex = Math.max(0, index - parameters.pullbackLookbackBars + 1);
  let best = null;
  for (let cursor = startIndex; cursor <= index; cursor += 1) {
    const candle = candles[cursor] || {};
    const ema20 = toNumber(indicators.ema20[cursor], null);
    const ema50 = toNumber(indicators.ema50[cursor], null);
    const high = toNumber(candle.high, null);
    const low = toNumber(candle.low, null);
    if (![ema20, ema50, high, low].every(Number.isFinite)) continue;
    if (side === 'BUY') {
      const touchedEma20 = low <= ema20 + tolerance;
      const touchedEma50 = low <= ema50 + tolerance;
      if (touchedEma20 || touchedEma50) {
        best = {
          touched: true,
          touchIndex: cursor,
          touchPrice: low,
          emaAtTouch: touchedEma50 ? ema50 : ema20,
          emaType: touchedEma50 ? 'EMA50' : 'EMA20',
        };
      }
    } else {
      const touchedEma20 = high >= ema20 - tolerance;
      const touchedEma50 = high >= ema50 - tolerance;
      if (touchedEma20 || touchedEma50) {
        best = {
          touched: true,
          touchIndex: cursor,
          touchPrice: high,
          emaAtTouch: touchedEma50 ? ema50 : ema20,
          emaType: touchedEma50 ? 'EMA50' : 'EMA20',
        };
      }
    }
  }
  return best || { touched: false, touchIndex: null, touchPrice: null, emaAtTouch: null, emaType: null };
}

function calculatePullbackDepthAtr({ candles, indicators, index, side, parameters, atr }) {
  const startIndex = Math.max(0, index - parameters.pullbackLookbackBars + 1);
  const ema50 = toNumber(indicators.ema50[index], null);
  if (!Number.isFinite(ema50) || !Number.isFinite(atr) || atr <= 0) return null;
  const window = candles.slice(startIndex, index + 1);
  if (!window.length) return null;
  if (side === 'BUY') {
    const lows = window.map((candle) => toNumber(candle.low, null)).filter(Number.isFinite);
    if (!lows.length) return null;
    return Math.max(0, (ema50 - Math.min(...lows)) / atr);
  }
  const highs = window.map((candle) => toNumber(candle.high, null)).filter(Number.isFinite);
  if (!highs.length) return null;
  return Math.max(0, (Math.max(...highs) - ema50) / atr);
}

function analyzeSide({ side, entryCandles, entryIndex, higherCandles, higherIndex, entryIndicators, higherIndicators, parameters }) {
  const currentBar = entryCandles[entryIndex] || {};
  const previousIndex = entryIndex - 1;
  const close = getClose(currentBar);
  const previousClose = getClose(entryCandles[previousIndex]);
  const ema20 = toNumber(entryIndicators.ema20[entryIndex], null);
  const previousEma20 = toNumber(entryIndicators.ema20[previousIndex], null);
  const ema50 = toNumber(entryIndicators.ema50[entryIndex], null);
  const atr = toNumber(entryIndicators.atr[entryIndex], null);
  const higherClose = getClose(higherCandles[higherIndex]);
  const higherEma20 = toNumber(higherIndicators.ema20[higherIndex], null);
  const higherEma50 = toNumber(higherIndicators.ema50[higherIndex], null);
  const higherAdx = toNumber(higherIndicators.adx[higherIndex], null);

  if (![close, previousClose, ema20, previousEma20, ema50, atr, higherClose, higherEma20, higherEma50, higherAdx].every(Number.isFinite) || atr <= 0) {
    return { passed: false, reasonCode: 'INDICATORS_UNAVAILABLE' };
  }

  const higherTrendPassed = side === 'BUY'
    ? higherClose > higherEma50 && higherEma20 > higherEma50
    : higherClose < higherEma50 && higherEma20 < higherEma50;
  const adxPassed = higherAdx >= parameters.minAdx;
  const pullbackTouch = findPullbackTouch({
    candles: entryCandles,
    indicators: entryIndicators,
    index: entryIndex,
    side,
    parameters,
    atr,
  });
  const pullbackDepthAtr = calculatePullbackDepthAtr({
    candles: entryCandles,
    indicators: entryIndicators,
    index: entryIndex,
    side,
    parameters,
    atr,
  });
  const pullbackDepthPassed = Number.isFinite(pullbackDepthAtr)
    ? pullbackDepthAtr <= parameters.maxPullbackBeyondEma50Atr
    : false;
  const reclaimTolerance = atr * parameters.reclaimToleranceAtr;
  const reclaimPassed = side === 'BUY' ? close > ema20 + reclaimTolerance : close < ema20 - reclaimTolerance;
  const reclaimCrossPassed = !parameters.requireReclaimCross
    || (side === 'BUY'
      ? previousClose <= previousEma20 + reclaimTolerance && close > ema20 + reclaimTolerance
      : previousClose >= previousEma20 - reclaimTolerance && close < ema20 - reclaimTolerance);
  const entryEmaStackPassed = side === 'BUY' ? ema20 > ema50 : ema20 < ema50;
  const passed = higherTrendPassed
    && adxPassed
    && pullbackTouch.touched
    && pullbackDepthPassed
    && reclaimPassed
    && reclaimCrossPassed
    && entryEmaStackPassed;

  const trendSeparationAtr = Math.abs(higherEma20 - higherEma50) / atr;
  const score = {
    higherTrendScore: higherTrendPassed ? (trendSeparationAtr >= 1 ? 26 : 22) : 0,
    adxScore: adxPassed ? (higherAdx >= parameters.minAdx + 8 ? 16 : 12) : 0,
    pullbackScore: pullbackTouch.touched && pullbackDepthPassed ? 20 : 0,
    reclaimScore: reclaimPassed && reclaimCrossPassed ? 16 : 0,
    entryTrendScore: entryEmaStackPassed ? 10 : 0,
  };

  return {
    passed,
    reasonCode: passed ? null : 'NO_XAGUSD_TREND_PULLBACK_SETUP',
    score,
    higherTrendPassed,
    adxPassed,
    pullbackTouch,
    pullbackDepthAtr,
    pullbackDepthPassed,
    reclaimPassed,
    reclaimCrossPassed,
    entryEmaStackPassed,
    trendSeparationAtr,
    values: {
      close,
      previousClose,
      ema20,
      previousEma20,
      ema50,
      atr,
      higherClose,
      higherEma20,
      higherEma50,
      higherAdx,
    },
  };
}

function buildStopPlan({ side, entry, atr, touch, parameters }) {
  const fallbackRisk = atr * parameters.slAtrMultiplier;
  const fallbackSl = side === 'BUY' ? entry - fallbackRisk : entry + fallbackRisk;
  const structureStop = side === 'BUY'
    ? touch.touchPrice - (atr * parameters.structureBufferAtr)
    : touch.touchPrice + (atr * parameters.structureBufferAtr);
  const structureRisk = Math.abs(entry - structureStop);
  const structureRiskAtr = structureRisk / atr;
  const useStructure = Number.isFinite(structureRiskAtr)
    && structureRiskAtr >= parameters.minStructureStopAtr
    && structureRiskAtr <= parameters.maxStructureStopAtr;
  const sl = useStructure ? structureStop : fallbackSl;
  const risk = Math.abs(entry - sl);
  return {
    sl,
    risk,
    riskAtr: risk / atr,
    stopMode: useStructure ? 'STRUCTURE_PLUS_ATR_BUFFER' : 'ATR_MULTIPLE',
    structureStop,
    structureRiskAtr,
    fallbackSl,
    fallbackRiskAtr: parameters.slAtrMultiplier,
  };
}

function buildExitPlan({ riskAtr, parameters }) {
  const breakevenAtr = Math.max(0.1, riskAtr * parameters.breakevenAtR);
  const trailingStartAtr = Math.max(breakevenAtr, riskAtr * parameters.trailingStartR);
  return {
    breakeven: {
      enabled: true,
      triggerAtrMultiple: breakevenAtr,
      includeSpreadCompensation: true,
      extraBufferPips: 0,
    },
    trailing: {
      enabled: true,
      startAtrMultiple: trailingStartAtr,
      distanceAtrMultiple: parameters.trailingDistanceAtr,
      mode: 'atr',
    },
    partials: [{
      atProfitAtr: Math.max(0.1, riskAtr * parameters.partialTakeProfitR),
      closeFraction: parameters.partialCloseFraction,
      label: 'XAGUSD_TP1_1R',
    }],
    timeExit: { maxHoldMinutes: parameters.maxMinutesInTrade, reason: 'XAGUSD_PULLBACK_TIME_EXIT' },
    adaptiveEvaluator: null,
  };
}

function buildSignal({ side, currentBar, atr, parameters, score, debug }) {
  const entry = getClose(currentBar);
  const stopPlan = buildStopPlan({
    side,
    entry,
    atr,
    touch: debug.pullbackTouch,
    parameters,
  });
  if (!Number.isFinite(entry) || !Number.isFinite(stopPlan.risk) || stopPlan.risk <= 0) {
    return buildNoSignal({
      reasonCode: 'RR_INVALID',
      reason: 'Invalid entry or ATR stop distance for XAGUSD trend pullback continuation',
      side,
      debug,
      parameters,
    });
  }

  const sl = stopPlan.sl;
  const tp = side === 'BUY' ? entry + (stopPlan.risk * parameters.riskReward) : entry - (stopPlan.risk * parameters.riskReward);
  const confidence = round(clamp(score.totalScore / 100, 0, 0.95), 4);
  const exitPlan = buildExitPlan({ riskAtr: stopPlan.riskAtr, parameters });
  const reason = side === 'BUY'
    ? 'XAGUSD H1 bullish EMA20/EMA50 trend, M15 EMA pullback, EMA20 reclaim'
    : 'XAGUSD H1 bearish EMA20/EMA50 trend, M15 EMA pullback, EMA20 rejection';
  const metadata = {
    source: 'symbolCustom',
    symbolCustomName: XAGUSD_TREND_PULLBACK_CONTINUATION_V1,
    logicName: XAGUSD_TREND_PULLBACK_CONTINUATION_V1,
    strategyType: 'SymbolCustom',
    setupType: 'xagusd_trend_pullback_continuation',
    module: 'TREND_PULLBACK_CONTINUATION',
    candidatePreset: CANDIDATE_PRESET,
    scope: debug.scope,
    symbol: debug.symbol,
    hasSignal: true,
    side,
    entry,
    entryPrice: entry,
    sl,
    tp,
    stopLoss: sl,
    takeProfit: tp,
    riskReward: parameters.riskReward,
    confidence,
    marketQualityScore: score.totalScore,
    marketQualityThreshold: parameters.minSignalScore,
    pattern: side === 'BUY' ? 'H1_UPTREND_M15_EMA20_RECLAIM' : 'H1_DOWNTREND_M15_EMA20_REJECTION',
    timeframe: debug.entryTimeframe,
    higherTimeframe: debug.higherTimeframe,
    atr,
    atrAtEntry: atr,
    atrRatio: debug.atrRatio,
    atrSpikeRatio: debug.atrSpikeRatio,
    ema20: debug.ema20,
    ema50: debug.ema50,
    higherEma20: debug.higherEma20,
    higherEma50: debug.higherEma50,
    higherAdx: debug.higherAdx,
    pullbackTouch: debug.pullbackTouch,
    stopMode: stopPlan.stopMode,
    stopRiskAtr: stopPlan.riskAtr,
    structureAnchor: debug.pullbackTouch.touchPrice,
    exitPlan,
    effectiveExitPlan: exitPlan,
    scoreBreakdown: score,
    spreadAtEntry: debug.spread,
    spreadAtr: debug.spreadAtr,
    averageSpreadPoints: debug.averageSpreadPoints,
    spreadAverageMultiple: debug.spreadAverageMultiple,
    debug: parameters.debugSignal === false ? undefined : { ...debug, stopPlan, exitPlan },
  };

  return {
    signal: side,
    hasSignal: true,
    side,
    status: 'TRIGGERED',
    confidence,
    rawConfidence: confidence,
    marketQualityScore: score.totalScore,
    marketQualityThreshold: parameters.minSignalScore,
    entry,
    sl,
    tp,
    stopLoss: sl,
    takeProfit: tp,
    riskReward: parameters.riskReward,
    exitPlan,
    effectiveExitPlan: exitPlan,
    structureAnchor: debug.pullbackTouch.touchPrice,
    logic: XAGUSD_TREND_PULLBACK_CONTINUATION_V1,
    pattern: metadata.pattern,
    timeframe: debug.entryTimeframe,
    reason,
    indicatorsSnapshot: { atr, ema20: debug.ema20, ema50: debug.ema50, adx: debug.higherAdx },
    debug: parameters.debugSignal === false ? undefined : { ...debug, stopPlan, exitPlan },
    metadata,
  };
}

class XagusdTrendPullbackContinuationV1 extends BaseSymbolCustom {
  constructor() {
    super({
      name: XAGUSD_TREND_PULLBACK_CONTINUATION_V1,
      symbol: 'XAGUSD',
      description: 'XAGUSD H1 trend and M15 EMA20/EMA50 pullback continuation logic with ADX, ATR regime, spread, session, news, and loss-cluster filters.',
    });
  }

  getDefaultParameterSchema() {
    return cloneValue(DEFAULT_PARAMETER_SCHEMA);
  }

  getDefaultParameters() {
    return buildDefaultParameters();
  }

  analyze(context = {}) {
    const scope = String(context.scope || 'backtest').toLowerCase();
    if (scope === 'live' && context.liveAnalysisAllowed !== true) {
      return {
        signal: 'NONE',
        status: 'BLOCKED',
        reason: LIVE_BLOCKED_REASON,
        reasonCode: 'SYMBOL_CUSTOM_LIVE_NOT_SUPPORTED',
      };
    }
    if (!['backtest', 'paper', 'live'].includes(scope)) {
      return buildNoSignal({
        reasonCode: 'SCOPE_NOT_SUPPORTED',
        reason: 'XAGUSD trend pullback continuation supports backtest, paper, and gated live analysis scopes only',
        status: 'BLOCKED',
        parameters: { debugSignal: true },
      });
    }

    const parameters = normalizeParameters(context.parameters || {});
    if (!parameters.enabled) {
      return buildNoSignal({
        reasonCode: 'STRATEGY_DISABLED',
        reason: 'XAGUSD trend pullback continuation parameter enabled=false',
        status: 'FILTERED',
        parameters,
      });
    }

    const symbol = context.symbol || this.symbol;
    if (!isXagusdSymbol(symbol)) {
      return buildNoSignal({
        reasonCode: 'SYMBOL_NOT_SUPPORTED',
        reason: 'XAGUSD trend pullback continuation only supports XAGUSD symbols',
        status: 'FILTERED',
        parameters,
        debug: { symbol },
      });
    }

    const entryCandlesRaw = Array.isArray(context.candles?.entry) ? context.candles.entry : [];
    const setupCandles = Array.isArray(context.candles?.setup) && context.candles.setup.length ? context.candles.setup : entryCandlesRaw;
    const entryCandles = entryCandlesRaw.length ? entryCandlesRaw : setupCandles;
    const higherCandles = Array.isArray(context.candles?.higher) && context.candles.higher.length ? context.candles.higher : setupCandles;
    const currentBar = context.currentBar || entryCandles[entryCandles.length - 1] || {};

    const timeExit = checkOpenPositionTimeExit({ ...context, currentBar }, parameters);
    if (timeExit) return timeExit;

    const entryMinBars = Math.max(
      parameters.entrySlowEmaPeriod + parameters.pullbackLookbackBars + 2,
      parameters.longAtrPeriod + 2,
      (parameters.adxPeriod * 2) + 2
    );
    const higherMinBars = Math.max(
      parameters.higherSlowEmaPeriod + 2,
      (parameters.adxPeriod * 2) + 2
    );
    if (!Array.isArray(entryCandles) || entryCandles.length < entryMinBars || !Array.isArray(higherCandles) || higherCandles.length < higherMinBars) {
      if (context.openPosition) return buildOpenPositionManaged({ entryCandles: entryCandles.length, entryMinBars, higherCandles: higherCandles.length, higherMinBars });
      return buildNoSignal({
        reasonCode: 'NOT_ENOUGH_CANDLES',
        reason: 'Not enough H1/M15 candles for XAGUSD trend pullback continuation analysis',
        status: 'NO_SETUP',
        parameters,
        debug: { entryCandles: entryCandles.length, entryMinBars, higherCandles: higherCandles.length, higherMinBars },
      });
    }

    const currentUtcHour = getUtcHour(context, currentBar);
    const allowedHours = parseUtcHours(parameters.allowedUtcHours);
    if (allowedHours.length > 0 && !allowedHours.includes(currentUtcHour)) {
      return buildNoSignal({
        reasonCode: 'UTC_HOUR_FILTERED',
        reason: 'Current UTC hour is not allowed for XAGUSD trend pullback continuation',
        status: 'FILTERED',
        parameters,
        debug: { currentUtcHour, allowedUtcHours: allowedHours },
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

    if (!context.openPosition) {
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
    }

    const entryWindow = Math.max(entryMinBars + 30, parameters.longAtrPeriod + parameters.pullbackLookbackBars + 30);
    const higherWindow = Math.max(higherMinBars + 20, parameters.higherSlowEmaPeriod + 40);
    const entrySlice = entryCandles.slice(-entryWindow);
    const higherSlice = higherCandles.slice(-higherWindow);
    const entryIndex = entrySlice.length - 1;
    const higherIndex = higherSlice.length - 1;
    const entryCloses = entrySlice.map(getClose);
    const higherCloses = higherSlice.map(getClose);
    const entryIndicators = {
      ema20: calculateEmaSeries(entryCloses, parameters.entryFastEmaPeriod),
      ema50: calculateEmaSeries(entryCloses, parameters.entrySlowEmaPeriod),
      atr: calculateAtrSeries(entrySlice, parameters.atrPeriod),
      longAtr: calculateAtrSeries(entrySlice, parameters.longAtrPeriod),
    };
    const higherIndicators = {
      ema20: calculateEmaSeries(higherCloses, parameters.higherFastEmaPeriod),
      ema50: calculateEmaSeries(higherCloses, parameters.higherSlowEmaPeriod),
      adx: calculateAdxSeries(higherSlice, parameters.adxPeriod),
    };

    if (context.openPosition) {
      return checkOpenPositionTrendExit({
        context: { ...context, currentBar },
        candles: entrySlice,
        index: entryIndex,
        indicators: entryIndicators,
        parameters,
      });
    }

    const atr = toNumber(entryIndicators.atr[entryIndex], null);
    const longAtr = toNumber(entryIndicators.longAtr[entryIndex], null);
    if (!Number.isFinite(atr) || atr <= 0 || atr < parameters.minAtr || !Number.isFinite(longAtr) || longAtr <= 0) {
      return buildNoSignal({
        reasonCode: 'ATR_FILTERED',
        reason: 'ATR unavailable or below minimum for XAGUSD trend pullback continuation',
        status: 'FILTERED',
        parameters,
        debug: { atr, longAtr, minAtr: parameters.minAtr },
      });
    }

    const shortAtr = calculateSimpleAtr(entrySlice, parameters.shortAtrPeriod);
    const atrRatio = atr / longAtr;
    const atrSpikeRatio = Number.isFinite(shortAtr) && longAtr > 0 ? shortAtr / longAtr : null;
    if (atrRatio < parameters.minAtrRatio || atrRatio > parameters.maxAtrRatio) {
      return buildNoSignal({
        reasonCode: 'ATR_REGIME_FILTERED',
        reason: 'ATR regime outside XAGUSD trend pullback bounds',
        status: 'FILTERED',
        parameters,
        debug: { atr, longAtr, atrRatio, minAtrRatio: parameters.minAtrRatio, maxAtrRatio: parameters.maxAtrRatio },
      });
    }
    if (Number.isFinite(atrSpikeRatio) && atrSpikeRatio > parameters.maxAtrSpikeRatio) {
      return buildNoSignal({
        reasonCode: 'ATR_SPIKE_AVOID_CHASING',
        reason: 'ATR spike detected; avoiding chase entry in XAGUSD trend pullback',
        status: 'FILTERED',
        parameters,
        debug: { atr, shortAtr, longAtr, atrSpikeRatio, maxAtrSpikeRatio: parameters.maxAtrSpikeRatio },
      });
    }

    const spreadInfo = resolveSpreadInfo(entrySlice, entryIndex, atr, parameters);
    if (!spreadInfo.passed) {
      return buildNoSignal({
        reasonCode: spreadInfo.reasonCode || 'SPREAD_TOO_WIDE',
        reason: 'Spread too wide or above recent average for XAGUSD trend pullback continuation',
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
        entryCandles: entrySlice,
        entryIndex,
        higherCandles: higherSlice,
        higherIndex,
        entryIndicators,
        higherIndicators,
        parameters,
      });
      if (!sideAnalysis.passed) continue;
      const volatilityScore = atrRatio >= parameters.minAtrRatio && atrRatio <= parameters.maxAtrRatio ? 12 : 0;
      const spikeScore = Number.isFinite(atrSpikeRatio) && atrSpikeRatio <= parameters.maxAtrSpikeRatio ? 6 : 0;
      const score = {
        ...sideAnalysis.score,
        volatilityScore,
        spikeScore,
        costScore: spreadInfo.score,
      };
      score.totalScore = Math.min(
        100,
        score.higherTrendScore
          + score.adxScore
          + score.pullbackScore
          + score.reclaimScore
          + score.entryTrendScore
          + score.volatilityScore
          + score.spikeScore
          + score.costScore
      );

      const debug = {
        scope,
        symbol,
        currentUtcHour,
        setupTimeframe: context.timeframes?.setupTimeframe || parameters.setupTimeframe,
        entryTimeframe: context.timeframes?.entryTimeframe || parameters.entryTimeframe,
        higherTimeframe: context.timeframes?.higherTimeframe || parameters.higherTimeframe,
        atr,
        longAtr,
        shortAtr,
        atrRatio,
        atrSpikeRatio,
        ema20: sideAnalysis.values.ema20,
        ema50: sideAnalysis.values.ema50,
        higherClose: sideAnalysis.values.higherClose,
        higherEma20: sideAnalysis.values.higherEma20,
        higherEma50: sideAnalysis.values.higherEma50,
        higherAdx: sideAnalysis.values.higherAdx,
        higherTrendPassed: sideAnalysis.higherTrendPassed,
        adxPassed: sideAnalysis.adxPassed,
        pullbackTouch: sideAnalysis.pullbackTouch,
        pullbackDepthAtr: sideAnalysis.pullbackDepthAtr,
        pullbackDepthPassed: sideAnalysis.pullbackDepthPassed,
        reclaimPassed: sideAnalysis.reclaimPassed,
        reclaimCrossPassed: sideAnalysis.reclaimCrossPassed,
        entryEmaStackPassed: sideAnalysis.entryEmaStackPassed,
        trendSeparationAtr: sideAnalysis.trendSeparationAtr,
        spread: spreadInfo.spread,
        spreadPoints: spreadInfo.spreadPoints,
        spreadAtr: spreadInfo.spreadAtr,
        averageSpreadPoints: spreadInfo.averageSpreadPoints,
        spreadAverageMultiple: spreadInfo.spreadAverageMultiple,
        parameters: cloneValue(parameters),
      };

      candidates.push({ side, score, debug });
    }

    if (!candidates.length) {
      return buildNoSignal({
        reasonCode: 'NO_XAGUSD_TREND_PULLBACK_SETUP',
        reason: 'No side passed H1 EMA trend, ADX, M15 EMA pullback, EMA20 reclaim, ATR, and spread filters',
        status: 'NO_SETUP',
        parameters,
        debug: {
          currentUtcHour,
          atr,
          longAtr,
          shortAtr,
          atrRatio,
          atrSpikeRatio,
          spreadInfo,
          close: round(getClose(currentBar), 5),
          ema20: round(entryIndicators.ema20[entryIndex], 5),
          ema50: round(entryIndicators.ema50[entryIndex], 5),
          higherEma20: round(higherIndicators.ema20[higherIndex], 5),
          higherEma50: round(higherIndicators.ema50[higherIndex], 5),
          higherAdx: round(higherIndicators.adx[higherIndex], 5),
        },
      });
    }

    candidates.sort((left, right) => right.score.totalScore - left.score.totalScore);
    const best = candidates[0];
    if (best.score.totalScore < parameters.minSignalScore) {
      return buildNoSignal({
        reasonCode: 'SIGNAL_SCORE_TOO_LOW',
        reason: `Signal score below threshold: ${best.score.totalScore} < ${parameters.minSignalScore}`,
        side: best.side,
        status: 'FILTERED',
        parameters,
        debug: best.debug,
      });
    }

    return buildSignal({
      side: best.side,
      currentBar,
      atr,
      parameters,
      score: best.score,
      debug: best.debug,
    });
  }
}

XagusdTrendPullbackContinuationV1.XAGUSD_TREND_PULLBACK_CONTINUATION_V1 = XAGUSD_TREND_PULLBACK_CONTINUATION_V1;
XagusdTrendPullbackContinuationV1.XAGUSD_TREND_PULLBACK_CONTINUATION_V1_VERSION = XAGUSD_TREND_PULLBACK_CONTINUATION_V1_VERSION;
XagusdTrendPullbackContinuationV1.CANDIDATE_PRESET = CANDIDATE_PRESET;
XagusdTrendPullbackContinuationV1.LIVE_BLOCKED_REASON = LIVE_BLOCKED_REASON;
XagusdTrendPullbackContinuationV1.DEFAULT_PARAMETER_SCHEMA = DEFAULT_PARAMETER_SCHEMA;
XagusdTrendPullbackContinuationV1.normalizeParameters = normalizeParameters;
XagusdTrendPullbackContinuationV1.calculateEmaSeries = calculateEmaSeries;
XagusdTrendPullbackContinuationV1.calculateAtrSeries = calculateAtrSeries;
XagusdTrendPullbackContinuationV1.calculateAdxSeries = calculateAdxSeries;

module.exports = XagusdTrendPullbackContinuationV1;
module.exports.XAGUSD_TREND_PULLBACK_CONTINUATION_V1 = XAGUSD_TREND_PULLBACK_CONTINUATION_V1;
module.exports.XAGUSD_TREND_PULLBACK_CONTINUATION_V1_VERSION = XAGUSD_TREND_PULLBACK_CONTINUATION_V1_VERSION;
