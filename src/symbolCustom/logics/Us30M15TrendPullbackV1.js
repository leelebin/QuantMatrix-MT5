const BaseSymbolCustom = require('../BaseSymbolCustom');
const { getTimeframeDurationMs } = require('../../utils/timeframe');

const US30_M15_TREND_PULLBACK_V1 = 'US30_M15_TREND_PULLBACK_V1';
const US30_M15_TREND_PULLBACK_V1_VERSION = 1;
const CANDIDATE_PRESET = 'us30_m15_m5_trend_pullback_v1';
const LIVE_BLOCKED_REASON = 'US30_M15_TREND_PULLBACK_V1 live execution is blocked pending validation';

const DEFAULT_PARAMETER_SCHEMA = Object.freeze([
  { key: 'logicId', label: 'Logic ID', type: 'string', defaultValue: US30_M15_TREND_PULLBACK_V1 },
  { key: 'mode', label: 'Mode', type: 'string', defaultValue: 'SYMBOLCUSTOM' },
  { key: 'source', label: 'Source', type: 'string', defaultValue: 'symbolCustom' },
  { key: 'symbol', label: 'Symbol', type: 'string', defaultValue: 'US30' },
  { key: 'enabled', label: 'Enabled', type: 'boolean', defaultValue: false },
  { key: 'setupTimeframe', label: 'Setup Timeframe', type: 'string', defaultValue: '15m' },
  { key: 'entryTimeframe', label: 'Entry Timeframe', type: 'string', defaultValue: '5m' },
  { key: 'higherTimeframe', label: 'Higher Timeframe', type: 'string', defaultValue: '1h' },
  { key: 'enableBuy', label: 'Enable BUY', type: 'boolean', defaultValue: true },
  { key: 'enableSell', label: 'Enable SELL', type: 'boolean', defaultValue: true },
  { key: 'setupFastEmaPeriod', label: 'M15 Fast EMA Period', type: 'number', defaultValue: 20, min: 8, max: 60, step: 1 },
  { key: 'setupSlowEmaPeriod', label: 'M15 Slow EMA Period', type: 'number', defaultValue: 50, min: 30, max: 120, step: 5 },
  { key: 'entryFastEmaPeriod', label: 'M5 Fast EMA Period', type: 'number', defaultValue: 20, min: 8, max: 60, step: 1 },
  { key: 'entrySlowEmaPeriod', label: 'M5 Slow EMA Period', type: 'number', defaultValue: 50, min: 30, max: 120, step: 5 },
  { key: 'atrPeriod', label: 'ATR Period', type: 'number', defaultValue: 14, min: 5, max: 40, step: 1 },
  { key: 'shortAtrPeriod', label: 'Short ATR Period', type: 'number', defaultValue: 5, min: 3, max: 20, step: 1 },
  { key: 'longAtrPeriod', label: 'Long ATR Period', type: 'number', defaultValue: 80, min: 30, max: 240, step: 5 },
  { key: 'trendSlopeLookbackBars', label: 'M15 EMA Slope Lookback Bars', type: 'number', defaultValue: 4, min: 1, max: 16, step: 1 },
  { key: 'minTrendSeparationAtr', label: 'Min M15 EMA Separation ATR', type: 'number', defaultValue: 0.06, min: 0, max: 2, step: 0.01 },
  { key: 'minTrendSlopeAtr', label: 'Min M15 EMA20 Slope ATR', type: 'number', defaultValue: 0.01, min: 0, max: 1, step: 0.01 },
  { key: 'structureWindowBars', label: 'M15 Structure Window Bars', type: 'number', defaultValue: 5, min: 2, max: 16, step: 1 },
  { key: 'structureBufferAtr', label: 'M15 Structure Buffer ATR', type: 'number', defaultValue: 0.02, min: 0, max: 0.5, step: 0.01 },
  { key: 'pullbackLookbackBars', label: 'M5 Pullback Lookback Bars', type: 'number', defaultValue: 10, min: 3, max: 36, step: 1 },
  { key: 'pullbackTouchToleranceAtr', label: 'EMA Touch Tolerance ATR', type: 'number', defaultValue: 0.12, min: 0, max: 1, step: 0.01 },
  { key: 'maxEmaOvershootAtr', label: 'Max EMA50 Overshoot ATR', type: 'number', defaultValue: 0.35, min: 0, max: 2, step: 0.05 },
  { key: 'minPullbackDepthAtr', label: 'Min Pullback Depth ATR', type: 'number', defaultValue: 0.2, min: 0, max: 3, step: 0.05 },
  { key: 'maxPullbackDepthAtr', label: 'Max Pullback Depth ATR', type: 'number', defaultValue: 2.4, min: 0.5, max: 6, step: 0.1 },
  { key: 'minCounterTrendPullbackBars', label: 'Min Countertrend Pullback Bars', type: 'number', defaultValue: 2, min: 1, max: 8, step: 1 },
  { key: 'shrinkLookbackBars', label: 'Shrinking Pullback Bars', type: 'number', defaultValue: 3, min: 2, max: 6, step: 1 },
  { key: 'maxPullbackBodyExpansion', label: 'Max Pullback Body Expansion', type: 'number', defaultValue: 1.15, min: 0.5, max: 2, step: 0.05 },
  { key: 'minConfirmBodyAtr', label: 'Min Confirmation Body ATR', type: 'number', defaultValue: 0.05, min: 0, max: 1, step: 0.01 },
  { key: 'maxConfirmBodyAtr', label: 'Max Confirmation Body ATR', type: 'number', defaultValue: 1.3, min: 0.2, max: 3, step: 0.05 },
  { key: 'engulfBodyRatio', label: 'Engulf Body Ratio', type: 'number', defaultValue: 0.75, min: 0.1, max: 2, step: 0.05 },
  { key: 'pinWickBodyRatio', label: 'Pin Wick Body Ratio', type: 'number', defaultValue: 1.5, min: 0.5, max: 5, step: 0.1 },
  { key: 'pinClosePortion', label: 'Pin Close Portion', type: 'number', defaultValue: 0.58, min: 0.4, max: 0.95, step: 0.01 },
  { key: 'breakPreviousBarBufferAtr', label: 'Break Previous Bar Buffer ATR', type: 'number', defaultValue: 0.02, min: 0, max: 0.5, step: 0.01 },
  { key: 'requireFastEmaReclaim', label: 'Require M5 EMA20 Reclaim', type: 'boolean', defaultValue: false },
  { key: 'entryReclaimToleranceAtr', label: 'Entry Reclaim Tolerance ATR', type: 'number', defaultValue: 0.03, min: 0, max: 0.5, step: 0.01 },
  { key: 'minEntryExtensionAtr', label: 'Min Entry Extension ATR', type: 'number', defaultValue: 0.1, min: 0, max: 2, step: 0.05 },
  { key: 'maxEntryExtensionAtr', label: 'Max Entry Extension ATR', type: 'number', defaultValue: 1.8, min: 0.3, max: 5, step: 0.1 },
  { key: 'stopBufferAtr', label: 'Stop Buffer ATR', type: 'number', defaultValue: 0.1, min: 0, max: 1, step: 0.01 },
  { key: 'minRiskAtr', label: 'Min Stop Distance ATR', type: 'number', defaultValue: 1, min: 0.2, max: 3, step: 0.05 },
  { key: 'maxRiskAtr', label: 'Max Stop Distance ATR', type: 'number', defaultValue: 3, min: 0.5, max: 8, step: 0.1 },
  { key: 'riskReward', label: 'Final Target R', type: 'number', defaultValue: 2, min: 1, max: 5, step: 0.1 },
  { key: 'swingTargetLookbackBars', label: 'Previous Swing Target Lookback Bars', type: 'number', defaultValue: 24, min: 6, max: 96, step: 1 },
  { key: 'minFirstTargetR', label: 'Minimum First Target R', type: 'number', defaultValue: 0.35, min: 0.1, max: 3, step: 0.05 },
  { key: 'firstTargetCloseFraction', label: 'First Target Close Fraction', type: 'number', defaultValue: 0.5, min: 0.1, max: 0.9, step: 0.05 },
  { key: 'useStrongTrendTrailing', label: 'Use Strong Trend EMA20 Trailing', type: 'boolean', defaultValue: true },
  { key: 'strongTrendSeparationAtr', label: 'Strong Trend Separation ATR', type: 'number', defaultValue: 0.25, min: 0, max: 2, step: 0.05 },
  { key: 'strongTrendSlopeAtr', label: 'Strong Trend Slope ATR', type: 'number', defaultValue: 0.06, min: 0, max: 1, step: 0.01 },
  { key: 'breakevenTriggerAtr', label: 'Breakeven Trigger ATR', type: 'number', defaultValue: 1, min: 0.2, max: 4, step: 0.1 },
  { key: 'trailingStartAtr', label: 'Trailing Start ATR', type: 'number', defaultValue: 1.4, min: 0.5, max: 6, step: 0.1 },
  { key: 'trailingDistanceAtr', label: 'Trailing Distance ATR', type: 'number', defaultValue: 0.9, min: 0.2, max: 4, step: 0.1 },
  { key: 'maxBarsInTrade', label: 'Max Bars In Trade', type: 'number', defaultValue: 72, min: 6, max: 240, step: 6 },
  { key: 'maxMinutesInTrade', label: 'Max Minutes In Trade', type: 'number', defaultValue: 720, min: 30, max: 2880, step: 30 },
  { key: 'cooldownBarsAfterAnyExit', label: 'Cooldown Bars After Any Exit', type: 'number', defaultValue: 3, min: 0, max: 96, step: 1 },
  { key: 'cooldownBarsAfterSL', label: 'Cooldown Bars After SL', type: 'number', defaultValue: 12, min: 0, max: 160, step: 1 },
  { key: 'maxDailyTrades', label: 'Max Daily Trades', type: 'number', defaultValue: 2, min: 0, max: 12, step: 1 },
  { key: 'maxDailyLosses', label: 'Max Daily Losses', type: 'number', defaultValue: 2, min: 0, max: 8, step: 1 },
  { key: 'maxConsecutiveLosses', label: 'Max Consecutive Losses', type: 'number', defaultValue: 2, min: 0, max: 8, step: 1 },
  { key: 'requireTrendReconfirmAfterFalseBreakoutLoss', label: 'Reconfirm Trend After False Breakout Loss', type: 'boolean', defaultValue: true },
  { key: 'trendReconfirmBars', label: 'M15 Trend Reconfirm Bars', type: 'number', defaultValue: 2, min: 1, max: 8, step: 1 },
  { key: 'useSpreadFilter', label: 'Use Spread Filter', type: 'boolean', defaultValue: true },
  { key: 'spreadMaxPoints', label: 'Max Spread Points', type: 'number', defaultValue: 90, min: 1, max: 300, step: 1 },
  { key: 'spreadPointSize', label: 'Spread Point Size', type: 'number', defaultValue: 0.1, min: 0.00001, max: 10, step: 0.00001 },
  { key: 'spreadAtrMaxRatio', label: 'Max Spread ATR Ratio', type: 'number', defaultValue: 0.25, min: 0, max: 1, step: 0.01 },
  { key: 'rejectIfSpreadUnavailable', label: 'Reject If Spread Unavailable', type: 'boolean', defaultValue: false },
  { key: 'minAtrRatio', label: 'Min ATR / Long ATR', type: 'number', defaultValue: 0.35, min: 0, max: 2, step: 0.05 },
  { key: 'maxAtrRatio', label: 'Max ATR / Long ATR', type: 'number', defaultValue: 2.8, min: 0.3, max: 8, step: 0.05 },
  { key: 'maxAtrSpikeRatio', label: 'Max Short ATR Spike Ratio', type: 'number', defaultValue: 3.2, min: 1, max: 8, step: 0.1 },
  { key: 'allowedUtcHours', label: 'Allowed UTC Hours', type: 'json', defaultValue: [13, 14, 15, 16, 17, 18, 19, 20] },
  { key: 'blockNewsWindow', label: 'Block News Window', type: 'boolean', defaultValue: true },
  { key: 'requireIntermarketConfirmation', label: 'Require Intermarket Confirmation', type: 'boolean', defaultValue: false },
  { key: 'minSignalScore', label: 'Min Signal Score', type: 'number', defaultValue: 68, min: 40, max: 95, step: 1 },
  { key: 'debugSignal', label: 'Debug Signal', type: 'boolean', defaultValue: true },
]);

function cloneValue(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function toNumber(value, fallback = null) {
  if (value === null || value === undefined || value === '') return fallback;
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

function normalizeParameters(rawParameters = {}) {
  const merged = {
    ...buildDefaultParameters(),
    ...(rawParameters || {}),
  };

  const trailingStartAtr = Math.max(0.1, toNumber(merged.trailingStartAtr, 1.4));
  const breakevenTriggerAtr = Math.max(0.1, toNumber(merged.breakevenTriggerAtr, 1));

  return {
    ...merged,
    enabled: toBoolean(merged.enabled, false),
    enableBuy: toBoolean(merged.enableBuy, true),
    enableSell: toBoolean(merged.enableSell, true),
    requireFastEmaReclaim: toBoolean(merged.requireFastEmaReclaim, false),
    useStrongTrendTrailing: toBoolean(merged.useStrongTrendTrailing, true),
    requireTrendReconfirmAfterFalseBreakoutLoss: toBoolean(merged.requireTrendReconfirmAfterFalseBreakoutLoss, true),
    useSpreadFilter: toBoolean(merged.useSpreadFilter, true),
    rejectIfSpreadUnavailable: toBoolean(merged.rejectIfSpreadUnavailable, false),
    blockNewsWindow: toBoolean(merged.blockNewsWindow, true),
    requireIntermarketConfirmation: toBoolean(merged.requireIntermarketConfirmation, false),
    debugSignal: toBoolean(merged.debugSignal, true),
    setupFastEmaPeriod: Math.max(2, toInteger(merged.setupFastEmaPeriod, 20)),
    setupSlowEmaPeriod: Math.max(3, toInteger(merged.setupSlowEmaPeriod, 50)),
    entryFastEmaPeriod: Math.max(2, toInteger(merged.entryFastEmaPeriod, 20)),
    entrySlowEmaPeriod: Math.max(3, toInteger(merged.entrySlowEmaPeriod, 50)),
    atrPeriod: Math.max(2, toInteger(merged.atrPeriod, 14)),
    shortAtrPeriod: Math.max(2, toInteger(merged.shortAtrPeriod, 5)),
    longAtrPeriod: Math.max(3, toInteger(merged.longAtrPeriod, 80)),
    trendSlopeLookbackBars: Math.max(1, toInteger(merged.trendSlopeLookbackBars, 4)),
    minTrendSeparationAtr: Math.max(0, toNumber(merged.minTrendSeparationAtr, 0.06)),
    minTrendSlopeAtr: Math.max(0, toNumber(merged.minTrendSlopeAtr, 0.01)),
    structureWindowBars: Math.max(2, toInteger(merged.structureWindowBars, 5)),
    structureBufferAtr: Math.max(0, toNumber(merged.structureBufferAtr, 0.02)),
    pullbackLookbackBars: Math.max(3, toInteger(merged.pullbackLookbackBars, 10)),
    pullbackTouchToleranceAtr: Math.max(0, toNumber(merged.pullbackTouchToleranceAtr, 0.12)),
    maxEmaOvershootAtr: Math.max(0, toNumber(merged.maxEmaOvershootAtr, 0.35)),
    minPullbackDepthAtr: Math.max(0, toNumber(merged.minPullbackDepthAtr, 0.2)),
    maxPullbackDepthAtr: Math.max(0.1, toNumber(merged.maxPullbackDepthAtr, 2.4)),
    minCounterTrendPullbackBars: Math.max(1, toInteger(merged.minCounterTrendPullbackBars, 2)),
    shrinkLookbackBars: Math.max(2, toInteger(merged.shrinkLookbackBars, 3)),
    maxPullbackBodyExpansion: Math.max(0.1, toNumber(merged.maxPullbackBodyExpansion, 1.15)),
    minConfirmBodyAtr: Math.max(0, toNumber(merged.minConfirmBodyAtr, 0.05)),
    maxConfirmBodyAtr: Math.max(0.05, toNumber(merged.maxConfirmBodyAtr, 1.3)),
    engulfBodyRatio: Math.max(0.1, toNumber(merged.engulfBodyRatio, 0.75)),
    pinWickBodyRatio: Math.max(0.1, toNumber(merged.pinWickBodyRatio, 1.5)),
    pinClosePortion: clamp(toNumber(merged.pinClosePortion, 0.58), 0.1, 0.99),
    breakPreviousBarBufferAtr: Math.max(0, toNumber(merged.breakPreviousBarBufferAtr, 0.02)),
    entryReclaimToleranceAtr: Math.max(0, toNumber(merged.entryReclaimToleranceAtr, 0.03)),
    minEntryExtensionAtr: Math.max(0, toNumber(merged.minEntryExtensionAtr, 0.1)),
    maxEntryExtensionAtr: Math.max(0.1, toNumber(merged.maxEntryExtensionAtr, 1.8)),
    stopBufferAtr: Math.max(0, toNumber(merged.stopBufferAtr, 0.1)),
    minRiskAtr: Math.max(0.1, toNumber(merged.minRiskAtr, 1)),
    maxRiskAtr: Math.max(0.1, toNumber(merged.maxRiskAtr, 3)),
    riskReward: Math.max(1, toNumber(merged.riskReward, 2)),
    swingTargetLookbackBars: Math.max(3, toInteger(merged.swingTargetLookbackBars, 24)),
    minFirstTargetR: Math.max(0.1, toNumber(merged.minFirstTargetR, 0.35)),
    firstTargetCloseFraction: clamp(toNumber(merged.firstTargetCloseFraction, 0.5), 0.05, 0.95),
    strongTrendSeparationAtr: Math.max(0, toNumber(merged.strongTrendSeparationAtr, 0.25)),
    strongTrendSlopeAtr: Math.max(0, toNumber(merged.strongTrendSlopeAtr, 0.06)),
    breakevenTriggerAtr,
    trailingStartAtr: Math.max(trailingStartAtr, breakevenTriggerAtr),
    trailingDistanceAtr: Math.max(0.1, toNumber(merged.trailingDistanceAtr, 0.9)),
    maxBarsInTrade: Math.max(1, toInteger(merged.maxBarsInTrade, 72)),
    maxMinutesInTrade: Math.max(1, toInteger(merged.maxMinutesInTrade, 720)),
    cooldownBarsAfterAnyExit: Math.max(0, toInteger(merged.cooldownBarsAfterAnyExit, 3)),
    cooldownBarsAfterSL: Math.max(0, toInteger(merged.cooldownBarsAfterSL, 12)),
    maxDailyTrades: Math.max(0, toInteger(merged.maxDailyTrades, 2)),
    maxDailyLosses: Math.max(0, toInteger(merged.maxDailyLosses, 2)),
    maxConsecutiveLosses: Math.max(0, toInteger(merged.maxConsecutiveLosses, 2)),
    trendReconfirmBars: Math.max(1, toInteger(merged.trendReconfirmBars, 2)),
    spreadMaxPoints: Math.max(0, toNumber(merged.spreadMaxPoints, 90)),
    spreadPointSize: Math.max(0.00001, toNumber(merged.spreadPointSize, 0.1)),
    spreadAtrMaxRatio: Math.max(0, toNumber(merged.spreadAtrMaxRatio, 0.25)),
    minAtrRatio: Math.max(0, toNumber(merged.minAtrRatio, 0.35)),
    maxAtrRatio: Math.max(0.01, toNumber(merged.maxAtrRatio, 2.8)),
    maxAtrSpikeRatio: Math.max(0.1, toNumber(merged.maxAtrSpikeRatio, 3.2)),
    minSignalScore: Math.max(1, toInteger(merged.minSignalScore, 68)),
    allowedUtcHours: merged.allowedUtcHours,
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

function getEpoch(candle = {}) {
  return toEpoch(getCandleTime(candle));
}

function getUtcHour(context = {}, currentBar = {}) {
  const explicit = Number(context.currentUtcHour);
  if (Number.isInteger(explicit) && explicit >= 0 && explicit <= 23) return explicit;
  const epoch = getEpoch(currentBar);
  return epoch == null ? null : new Date(epoch).getUTCHours();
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

function isUs30Symbol(symbol) {
  const normalized = normalizeSymbol(symbol);
  return normalized === 'US30' || /^US30[A-Z0-9._-]*$/.test(normalized);
}

function candleBody(candle = {}) {
  const open = getOpen(candle);
  const close = getClose(candle);
  return [open, close].every(Number.isFinite) ? Math.abs(close - open) : null;
}

function candleRange(candle = {}) {
  const high = getHigh(candle);
  const low = getLow(candle);
  return [high, low].every(Number.isFinite) ? high - low : null;
}

function isBullish(candle = {}) {
  return getClose(candle) > getOpen(candle);
}

function isBearish(candle = {}) {
  return getClose(candle) < getOpen(candle);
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
    const high = getHigh(candle);
    const low = getLow(candle);
    if (!Number.isFinite(high) || !Number.isFinite(low)) return null;
    if (index === 0) return high - low;
    const previousClose = getClose(candles[index - 1]);
    if (!Number.isFinite(previousClose)) return null;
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

function calculateSimpleAtr(candles = [], period = 14) {
  const source = Array.isArray(candles) ? candles.slice(-Math.max(1, period + 1)) : [];
  if (source.length < period + 1) return null;
  const values = [];
  for (let index = 1; index < source.length; index += 1) {
    const current = source[index] || {};
    const previous = source[index - 1] || {};
    const high = getHigh(current);
    const low = getLow(current);
    const previousClose = getClose(previous);
    if (![high, low, previousClose].every(Number.isFinite)) return null;
    values.push(Math.max(high - low, Math.abs(high - previousClose), Math.abs(low - previousClose)));
  }
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
}

function filterCompleted(candles = [], evaluationCloseEpoch, timeframe, maxBars = 500) {
  const source = Array.isArray(candles) ? candles : [];
  const duration = getTimeframeDurationMs(timeframe) || 0;
  if (!duration || evaluationCloseEpoch == null) return source.slice(-maxBars);
  return source
    .filter((candle) => {
      const epoch = getEpoch(candle);
      return epoch != null && epoch + duration <= evaluationCloseEpoch;
    })
    .slice(-maxBars);
}

function selectEvaluation(context = {}, parameters = {}) {
  const rawEntry = Array.isArray(context.candles?.entry) ? context.candles.entry : [];
  const currentBar = context.currentBar || rawEntry[rawEntry.length - 1] || null;
  const currentEpoch = currentBar ? getEpoch(currentBar) : null;
  const entryDuration = getTimeframeDurationMs(parameters.entryTimeframe) || 0;
  const evaluationCloseEpoch = currentEpoch == null ? null : currentEpoch + entryDuration;
  const entryCandles = filterCompleted(rawEntry, evaluationCloseEpoch, parameters.entryTimeframe, 600);

  return {
    currentBar,
    currentEpoch,
    evaluationCloseEpoch,
    entryCandles,
  };
}

function buildStructure(setup, index, parameters, atr) {
  const window = parameters.structureWindowBars;
  if (!Array.isArray(setup) || index < (window * 2) - 1 || !Number.isFinite(atr) || atr <= 0) {
    return { passed: false, reasonCode: 'STRUCTURE_DATA_UNAVAILABLE' };
  }
  const source = setup.slice(index - (window * 2) + 1, index + 1);
  const prior = source.slice(0, window);
  const recent = source.slice(window);
  const priorHigh = Math.max(...prior.map(getHigh).filter(Number.isFinite));
  const priorLow = Math.min(...prior.map(getLow).filter(Number.isFinite));
  const recentHigh = Math.max(...recent.map(getHigh).filter(Number.isFinite));
  const recentLow = Math.min(...recent.map(getLow).filter(Number.isFinite));
  if (![priorHigh, priorLow, recentHigh, recentLow].every(Number.isFinite)) {
    return { passed: false, reasonCode: 'STRUCTURE_DATA_UNAVAILABLE' };
  }

  const buffer = parameters.structureBufferAtr * atr;
  const higherHighLow = recentHigh > priorHigh + buffer && recentLow > priorLow + buffer;
  const lowerHighLow = recentHigh < priorHigh - buffer && recentLow < priorLow - buffer;
  return {
    passed: higherHighLow || lowerHighLow,
    direction: higherHighLow ? 'BUY' : lowerHighLow ? 'SELL' : null,
    reasonCode: higherHighLow || lowerHighLow ? null : 'M15_STRUCTURE_NOT_PROGRESSING',
    priorHigh,
    priorLow,
    recentHigh,
    recentLow,
    higherHighLow,
    lowerHighLow,
    buffer,
  };
}

function buildTrendRegime(setup, parameters) {
  const closes = setup.map(getClose);
  const fastSeries = calculateEmaSeries(closes, parameters.setupFastEmaPeriod);
  const slowSeries = calculateEmaSeries(closes, parameters.setupSlowEmaPeriod);
  const atrSeries = calculateAtrSeries(setup, parameters.atrPeriod);
  const index = setup.length - 1;
  const close = getClose(setup[index]);
  const fast = toNumber(fastSeries[index], null);
  const slow = toNumber(slowSeries[index], null);
  const atr = toNumber(atrSeries[index], null);
  const fastPast = toNumber(fastSeries[index - parameters.trendSlopeLookbackBars], null);

  if (![close, fast, slow, atr, fastPast].every(Number.isFinite) || atr <= 0) {
    return { direction: null, reasonCode: 'TREND_INDICATORS_UNAVAILABLE' };
  }

  const separationAtr = Math.abs(fast - slow) / atr;
  const slopeAtr = (fast - fastPast) / atr;
  const structure = buildStructure(setup, index, parameters, atr);
  const priceAbove = close > fast && close > slow;
  const priceBelow = close < fast && close < slow;
  const alignedUp = fast > slow
    && priceAbove
    && structure.direction === 'BUY'
    && separationAtr >= parameters.minTrendSeparationAtr
    && slopeAtr >= parameters.minTrendSlopeAtr;
  const alignedDown = fast < slow
    && priceBelow
    && structure.direction === 'SELL'
    && separationAtr >= parameters.minTrendSeparationAtr
    && slopeAtr <= -parameters.minTrendSlopeAtr;
  const strongTrend = separationAtr >= parameters.strongTrendSeparationAtr
    && Math.abs(slopeAtr) >= parameters.strongTrendSlopeAtr;

  return {
    direction: alignedUp ? 'BUY' : alignedDown ? 'SELL' : null,
    reasonCode: alignedUp || alignedDown ? null : (structure.reasonCode || 'M15_TREND_NOT_CONFIRMED'),
    close,
    fast,
    slow,
    atr,
    separationAtr,
    slopeAtr,
    structure,
    priceAbove,
    priceBelow,
    strongTrend,
    fastSeries,
    slowSeries,
    atrSeries,
  };
}

function resolveSpreadInfo(currentBar = {}, atr = null, parameters = {}) {
  const rawPriceSpread = currentBar.spreadPrice ?? currentBar.currentSpreadPrice;
  const rawPointSpread = currentBar.spread ?? currentBar.currentSpread ?? currentBar.spreadPoints;
  let spread = null;
  let spreadPoints = null;
  let spreadSource = null;

  if (rawPriceSpread !== undefined && rawPriceSpread !== null && rawPriceSpread !== '') {
    spread = toNumber(rawPriceSpread, null);
    spreadPoints = Number.isFinite(spread) && parameters.spreadPointSize > 0 ? spread / parameters.spreadPointSize : null;
    spreadSource = 'price';
  } else if (rawPointSpread !== undefined && rawPointSpread !== null && rawPointSpread !== '') {
    spreadPoints = toNumber(rawPointSpread, null);
    spread = Number.isFinite(spreadPoints) ? spreadPoints * parameters.spreadPointSize : null;
    spreadSource = 'points';
  }

  const spreadAtr = Number.isFinite(spread) && Number.isFinite(atr) && atr > 0 ? spread / atr : null;
  if (!parameters.useSpreadFilter) {
    return { passed: true, spread, spreadPoints, spreadAtr, spreadSource, spreadUnavailable: spread == null, score: 5 };
  }

  if (!Number.isFinite(spread)) {
    return {
      passed: !parameters.rejectIfSpreadUnavailable,
      reasonCode: parameters.rejectIfSpreadUnavailable ? 'SPREAD_UNAVAILABLE' : null,
      spread,
      spreadPoints,
      spreadAtr,
      spreadSource,
      spreadUnavailable: true,
      score: parameters.rejectIfSpreadUnavailable ? 0 : 3,
    };
  }

  if (Number.isFinite(spreadPoints) && parameters.spreadMaxPoints > 0 && spreadPoints > parameters.spreadMaxPoints) {
    return {
      passed: false,
      reasonCode: 'SPREAD_TOO_WIDE',
      spread,
      spreadPoints,
      spreadAtr,
      spreadSource,
      spreadUnavailable: false,
      score: 0,
    };
  }

  if (Number.isFinite(spreadAtr) && parameters.spreadAtrMaxRatio > 0 && spreadAtr > parameters.spreadAtrMaxRatio) {
    return {
      passed: false,
      reasonCode: 'SPREAD_TOO_WIDE',
      spread,
      spreadPoints,
      spreadAtr,
      spreadSource,
      spreadUnavailable: false,
      score: 0,
    };
  }

  return {
    passed: true,
    spread,
    spreadPoints,
    spreadAtr,
    spreadSource,
    spreadUnavailable: false,
    score: Number.isFinite(spreadAtr) && spreadAtr > parameters.spreadAtrMaxRatio * 0.75 ? 3 : 5,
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

function tradeText(trade = {}) {
  const metadata = trade.metadata && typeof trade.metadata === 'object' ? trade.metadata : {};
  return [
    trade.exitReason,
    trade.reasonCode,
    trade.entryReason,
    trade.moduleName,
    trade.strategy,
    trade.symbolCustomName,
    metadata.module,
    metadata.pattern,
    metadata.reasonCode,
  ].filter(Boolean).join(' ').toUpperCase();
}

function isFalseBreakoutLoss(trade = {}) {
  const pnl = toNumber(trade.pnl ?? trade.profitLoss, 0);
  if (pnl >= 0) return false;
  const text = tradeText(trade);
  return /(FALSE|FAILED|FAKE).*BREAKOUT/.test(text)
    || /BREAKOUT.*(FALSE|FAILED|FAKE)/.test(text)
    || /FAILED_UPSIDE|FAILED_DOWNSIDE|OPENING_RANGE_FAILED/.test(text);
}

function checkGuards(context = {}, parameters = {}) {
  const lastClosedTrade = context.lastClosedTrade || null;
  const barsSinceLastExit = context.barsSinceLastExit;
  if (lastClosedTrade && barsSinceLastExit != null && barsSinceLastExit < parameters.cooldownBarsAfterAnyExit) {
    return { blocked: true, reasonCode: 'COOLDOWN_AFTER_EXIT', reason: 'Cooldown active after previous exit' };
  }
  if (
    lastClosedTrade
    && String(lastClosedTrade.exitReason || '').toUpperCase().includes('SL')
    && barsSinceLastExit != null
    && barsSinceLastExit < parameters.cooldownBarsAfterSL
  ) {
    return { blocked: true, reasonCode: 'COOLDOWN_AFTER_SL', reason: 'Cooldown active after stop loss' };
  }

  const todayTrades = Array.isArray(context.todayTrades) ? context.todayTrades : [];
  if (parameters.maxDailyTrades > 0 && todayTrades.length >= parameters.maxDailyTrades) {
    return { blocked: true, reasonCode: 'MAX_DAILY_TRADES_REACHED', reason: 'US30 trend pullback max daily trades reached' };
  }

  const todayClosedTrades = Array.isArray(context.todayClosedTrades) ? context.todayClosedTrades : [];
  const todayLosses = todayClosedTrades.filter((trade) => toNumber(trade.pnl ?? trade.profitLoss, 0) < 0).length;
  if (parameters.maxDailyLosses > 0 && todayLosses >= parameters.maxDailyLosses) {
    return { blocked: true, reasonCode: 'DAILY_LOSS_LIMIT_REACHED', reason: 'US30 trend pullback daily loss guard active' };
  }

  const consecutiveLosses = getConsecutiveLosses(todayClosedTrades);
  if (parameters.maxConsecutiveLosses > 0 && consecutiveLosses >= parameters.maxConsecutiveLosses) {
    return { blocked: true, reasonCode: 'CONSECUTIVE_LOSS_GUARD_ACTIVE', reason: 'US30 trend pullback consecutive loss guard active' };
  }

  return {
    blocked: false,
    todayLosses,
    todayTradeCount: todayTrades.length,
    consecutiveLosses,
  };
}

function trendReconfirmedAfterLoss({ setup, trend, parameters, lossTrade, context }) {
  if (!trend?.direction) return false;
  const exitEpoch = toEpoch(lossTrade.exitTime || lossTrade.closedAt || lossTrade.time || lossTrade.exitDate);
  if (exitEpoch != null) {
    const points = setup
      .map((candle, index) => ({ candle, index, epoch: getEpoch(candle) }))
      .filter((point) => point.epoch != null && point.epoch > exitEpoch)
      .slice(-parameters.trendReconfirmBars);
    if (points.length < parameters.trendReconfirmBars) return false;
    return points.every((point) => {
      const close = getClose(point.candle);
      const fast = toNumber(trend.fastSeries?.[point.index], null);
      const slow = toNumber(trend.slowSeries?.[point.index], null);
      return trend.direction === 'BUY'
        ? close > fast && close > slow && fast > slow
        : close < fast && close < slow && fast < slow;
    });
  }

  const barsSinceLastExit = toNumber(context.barsSinceLastExit, null);
  const m5BarsPerM15 = 3;
  if (Number.isFinite(barsSinceLastExit)) {
    return barsSinceLastExit >= parameters.trendReconfirmBars * m5BarsPerM15
      && trend.structure?.direction === trend.direction;
  }
  return false;
}

function checkFalseBreakoutReconfirmGuard({ context, setup, trend, parameters }) {
  if (!parameters.requireTrendReconfirmAfterFalseBreakoutLoss) return { blocked: false };
  const todayClosedTrades = Array.isArray(context.todayClosedTrades) ? context.todayClosedTrades : [];
  if (!todayClosedTrades.length) return { blocked: false };
  const firstClosedTrade = todayClosedTrades[0];
  if (!isFalseBreakoutLoss(firstClosedTrade)) return { blocked: false };
  if (trendReconfirmedAfterLoss({ setup, trend, parameters, lossTrade: firstClosedTrade, context })) {
    return { blocked: false, falseBreakoutLoss: true, trendReconfirmed: true };
  }
  return {
    blocked: true,
    reasonCode: 'WAITING_FOR_M15_TREND_RECONFIRM_AFTER_FALSE_BREAKOUT_LOSS',
    reason: 'First US30 loss appears to be a false breakout; waiting for fresh M15 trend confirmation',
    falseBreakoutLoss: true,
    trendReconfirmed: false,
  };
}

function checkOpenPositionExit(context = {}, parameters = {}) {
  const openPosition = context.openPosition;
  if (!openPosition) return null;
  const currentIndex = Number(context.currentIndex);
  const entryIndex = Number(openPosition.entryIndex);
  if (Number.isFinite(currentIndex) && Number.isFinite(entryIndex) && currentIndex - entryIndex >= parameters.maxBarsInTrade) {
    return {
      signal: 'CLOSE',
      status: 'TRIGGERED',
      reasonCode: 'US30_M15_TREND_PULLBACK_MAX_BARS_EXIT',
      reason: 'US30 M15 trend pullback reached max bars in trade',
      metadata: { exitRule: 'MAX_BARS_IN_TRADE', setupType: 'us30_m15_trend_pullback', closedBarSafe: true },
    };
  }

  const currentEpoch = toEpoch(getCandleTime(context.currentBar || {}));
  const entryEpoch = toEpoch(openPosition.entryTime || openPosition.openedAt);
  if (currentEpoch != null && entryEpoch != null) {
    const minutes = (currentEpoch - entryEpoch) / (60 * 1000);
    if (minutes >= parameters.maxMinutesInTrade) {
      return {
        signal: 'CLOSE',
        status: 'TRIGGERED',
        reasonCode: 'US30_M15_TREND_PULLBACK_MAX_MINUTES_EXIT',
        reason: 'US30 M15 trend pullback reached max minutes in trade',
        metadata: { exitRule: 'MAX_MINUTES_IN_TRADE', holdingMinutes: minutes, setupType: 'us30_m15_trend_pullback' },
      };
    }
  }

  return {
    signal: 'NONE',
    hasSignal: false,
    status: 'NO_SETUP',
    reason: 'Open US30 M15 trend pullback position is managed by SL/TP and exit plan',
    reasonCode: 'OPEN_POSITION_MANAGED',
    metadata: {
      source: 'symbolCustom',
      symbolCustomName: US30_M15_TREND_PULLBACK_V1,
      logicName: US30_M15_TREND_PULLBACK_V1,
      setupType: 'us30_m15_trend_pullback',
    },
  };
}

function getCounterTrendSequence(window, direction) {
  const sequence = [];
  for (let index = window.length - 1; index >= 0; index -= 1) {
    const candle = window[index];
    const counter = direction === 'BUY' ? isBearish(candle) : isBullish(candle);
    if (!counter) break;
    sequence.unshift(candle);
  }
  return sequence;
}

function isShrinkingCounterTrend(sequence, parameters) {
  if (sequence.length < parameters.minCounterTrendPullbackBars) return false;
  const sample = sequence.slice(-parameters.shrinkLookbackBars);
  for (let index = 1; index < sample.length; index += 1) {
    const previousBody = candleBody(sample[index - 1]);
    const currentBody = candleBody(sample[index]);
    if (![previousBody, currentBody].every(Number.isFinite)) return false;
    if (currentBody > previousBody * parameters.maxPullbackBodyExpansion) return false;
  }
  return true;
}

function analyzeConfirmation({ currentBar, previousBar, direction, atr, parameters }) {
  const open = getOpen(currentBar);
  const high = getHigh(currentBar);
  const low = getLow(currentBar);
  const close = getClose(currentBar);
  const previousOpen = getOpen(previousBar);
  const previousHigh = getHigh(previousBar);
  const previousLow = getLow(previousBar);
  const previousClose = getClose(previousBar);
  const body = Math.abs(close - open);
  const range = high - low;
  if (![open, high, low, close, previousOpen, previousHigh, previousLow, previousClose, body, range].every(Number.isFinite) || atr <= 0) {
    return { passed: false, reasonCode: 'CONFIRMATION_DATA_UNAVAILABLE' };
  }

  const bodyAtr = body / atr;
  const bodyPassed = bodyAtr >= parameters.minConfirmBodyAtr && bodyAtr <= parameters.maxConfirmBodyAtr;
  const previousBody = Math.abs(previousClose - previousOpen);
  const buffer = parameters.breakPreviousBarBufferAtr * atr;
  const upperWick = high - Math.max(open, close);
  const lowerWick = Math.min(open, close) - low;
  const closePosition = range > 0 ? (close - low) / range : 0.5;

  const bullishEngulfing = close > open
    && previousClose < previousOpen
    && close >= previousOpen - buffer
    && open <= previousClose + buffer
    && body >= previousBody * parameters.engulfBodyRatio;
  const bearishEngulfing = close < open
    && previousClose > previousOpen
    && close <= previousOpen + buffer
    && open >= previousClose - buffer
    && body >= previousBody * parameters.engulfBodyRatio;
  const bullishPin = lowerWick >= Math.max(body * parameters.pinWickBodyRatio, upperWick)
    && closePosition >= parameters.pinClosePortion
    && close > open;
  const bearishPin = upperWick >= Math.max(body * parameters.pinWickBodyRatio, lowerWick)
    && closePosition <= 1 - parameters.pinClosePortion
    && close < open;
  const breaksPrevious = direction === 'BUY'
    ? close > previousHigh + buffer
    : close < previousLow - buffer;
  const patternPassed = direction === 'BUY'
    ? bullishEngulfing || bullishPin || breaksPrevious
    : bearishEngulfing || bearishPin || breaksPrevious;

  return {
    passed: bodyPassed && patternPassed,
    reasonCode: !bodyPassed ? 'CONFIRMATION_BODY_FILTERED' : !patternPassed ? 'WAITING_FOR_M5_CONFIRMATION_PATTERN' : null,
    bodyAtr,
    bullishEngulfing,
    bearishEngulfing,
    bullishPin,
    bearishPin,
    breaksPrevious,
    pattern: direction === 'BUY'
      ? bullishEngulfing ? 'BULLISH_ENGULFING' : bullishPin ? 'BULLISH_PIN_BAR' : breaksPrevious ? 'BREAK_PREVIOUS_HIGH' : null
      : bearishEngulfing ? 'BEARISH_ENGULFING' : bearishPin ? 'BEARISH_PIN_BAR' : breaksPrevious ? 'BREAK_PREVIOUS_LOW' : null,
  };
}

function analyzeEmaPullback({ entries, currentBar, direction, parameters, atr }) {
  const currentEpoch = getEpoch(currentBar);
  const currentIndex = entries.findIndex((candle) => getEpoch(candle) === currentEpoch);
  const index = currentIndex >= 0 ? currentIndex : entries.length - 1;
  if (index < Math.max(parameters.entrySlowEmaPeriod, parameters.pullbackLookbackBars, parameters.atrPeriod)) {
    return { passed: false, reasonCode: 'ENTRY_HISTORY_UNAVAILABLE' };
  }

  const closes = entries.map(getClose);
  const fastSeries = calculateEmaSeries(closes, parameters.entryFastEmaPeriod);
  const slowSeries = calculateEmaSeries(closes, parameters.entrySlowEmaPeriod);
  const currentFast = toNumber(fastSeries[index], null);
  const currentSlow = toNumber(slowSeries[index], null);
  const currentClose = getClose(currentBar);
  if (![currentFast, currentSlow, currentClose].every(Number.isFinite)) {
    return { passed: false, reasonCode: 'ENTRY_EMA_UNAVAILABLE' };
  }

  const lookbackStart = Math.max(0, index - parameters.pullbackLookbackBars);
  const history = entries.slice(lookbackStart, index);
  const previousBar = entries[index - 1];
  if (!history.length || !previousBar) return { passed: false, reasonCode: 'PULLBACK_HISTORY_UNAVAILABLE' };

  const tolerance = parameters.pullbackTouchToleranceAtr * atr;
  const overshoot = parameters.maxEmaOvershootAtr * atr;
  let touchIndex = null;
  let touchedFast = false;
  let touchedSlow = false;
  let touchPrice = null;
  let touchEma = null;
  let heldEmaZone = true;

  for (let localIndex = 0; localIndex < history.length; localIndex += 1) {
    const candle = history[localIndex];
    const sourceIndex = lookbackStart + localIndex;
    const fast = toNumber(fastSeries[sourceIndex], null);
    const slow = toNumber(slowSeries[sourceIndex], null);
    const high = getHigh(candle);
    const low = getLow(candle);
    const close = getClose(candle);
    if (![fast, slow, high, low, close].every(Number.isFinite)) continue;

    const hitFast = direction === 'BUY' ? low <= fast + tolerance : high >= fast - tolerance;
    const hitSlow = direction === 'BUY' ? low <= slow + tolerance : high >= slow - tolerance;
    const held = direction === 'BUY' ? close >= slow - overshoot : close <= slow + overshoot;
    if (!held) heldEmaZone = false;
    if (hitFast || hitSlow) {
      touchIndex = sourceIndex;
      touchedFast = touchedFast || hitFast;
      touchedSlow = touchedSlow || hitSlow;
      touchPrice = direction === 'BUY' ? low : high;
      touchEma = hitSlow ? slow : fast;
    }
  }

  const touched = touchedFast || touchedSlow;
  const counterSequence = getCounterTrendSequence(history, direction);
  const bodyShrinking = isShrinkingCounterTrend(counterSequence, parameters);
  const patternBars = [...history, currentBar];
  const extremeValues = patternBars.map(direction === 'BUY' ? getLow : getHigh).filter(Number.isFinite);
  const favourableValues = history.map(direction === 'BUY' ? getHigh : getLow).filter(Number.isFinite);
  const extreme = direction === 'BUY' ? Math.min(...extremeValues) : Math.max(...extremeValues);
  const favourableExtreme = direction === 'BUY' ? Math.max(...favourableValues) : Math.min(...favourableValues);
  const pullbackDepthAtr = direction === 'BUY'
    ? (favourableExtreme - extreme) / atr
    : (extreme - favourableExtreme) / atr;
  const depthPassed = pullbackDepthAtr >= parameters.minPullbackDepthAtr
    && pullbackDepthAtr <= parameters.maxPullbackDepthAtr;
  const confirmation = analyzeConfirmation({ currentBar, previousBar, direction, atr, parameters });
  const reclaimLevel = parameters.requireFastEmaReclaim ? currentFast : currentSlow;
  const reclaimTolerance = parameters.entryReclaimToleranceAtr * atr;
  const emaReclaimed = direction === 'BUY'
    ? currentClose >= reclaimLevel - reclaimTolerance
    : currentClose <= reclaimLevel + reclaimTolerance;
  const extensionAtr = direction === 'BUY'
    ? (currentClose - extreme) / atr
    : (extreme - currentClose) / atr;
  const extensionPassed = extensionAtr >= parameters.minEntryExtensionAtr
    && extensionAtr <= parameters.maxEntryExtensionAtr;

  const passed = touched && heldEmaZone && bodyShrinking && depthPassed && confirmation.passed && emaReclaimed && extensionPassed;
  return {
    passed,
    reasonCode: !touched
      ? 'WAITING_FOR_M5_EMA20_OR_EMA50_PULLBACK'
      : !heldEmaZone
        ? 'PULLBACK_CLOSED_BEYOND_EMA50_ZONE'
        : !bodyShrinking
          ? 'PULLBACK_COUNTERTREND_BODIES_NOT_SHRINKING'
          : !depthPassed
            ? 'PULLBACK_DEPTH_FILTERED'
            : !confirmation.passed
              ? confirmation.reasonCode
              : !emaReclaimed
                ? 'ENTRY_EMA_ZONE_NOT_RECLAIMED'
                : !extensionPassed
                  ? 'ENTRY_EXTENSION_FILTERED'
                  : null,
    touched,
    touchedFast,
    touchedSlow,
    touchIndex,
    touchPrice,
    touchEma,
    heldEmaZone,
    counterTrendBars: counterSequence.length,
    bodyShrinking,
    extreme,
    favourableExtreme,
    pullbackDepthAtr,
    confirmation,
    currentFast,
    currentSlow,
    emaReclaimed,
    extensionAtr,
    fastSeries,
    slowSeries,
  };
}

function resolvePreviousSwingTarget({ entries, setupTrend, pullback, direction, parameters }) {
  const entryWindow = entries.slice(-parameters.swingTargetLookbackBars, -1);
  const entryTarget = direction === 'BUY'
    ? Math.max(...entryWindow.map(getHigh).filter(Number.isFinite))
    : Math.min(...entryWindow.map(getLow).filter(Number.isFinite));
  const setupTarget = direction === 'BUY'
    ? setupTrend.structure?.recentHigh
    : setupTrend.structure?.recentLow;
  const fallback = pullback.favourableExtreme;
  const candidates = [entryTarget, setupTarget, fallback].filter(Number.isFinite);
  if (!candidates.length) return null;
  return direction === 'BUY' ? Math.max(...candidates) : Math.min(...candidates);
}

function buildExitPlan({ parameters, atr, riskDistance, firstTargetDistance, strongTrend }) {
  const firstTargetAtr = Number.isFinite(firstTargetDistance) && firstTargetDistance > 0 && atr > 0
    ? firstTargetDistance / atr
    : null;
  const firstTargetR = Number.isFinite(firstTargetDistance) && riskDistance > 0 ? firstTargetDistance / riskDistance : null;
  const partials = Number.isFinite(firstTargetAtr)
    && Number.isFinite(firstTargetR)
    && firstTargetR >= parameters.minFirstTargetR
    && firstTargetR < parameters.riskReward
    ? [{
        atProfitAtr: round(firstTargetAtr, 4),
        closeFraction: parameters.firstTargetCloseFraction,
        label: 'PREVIOUS_SWING_TARGET',
      }]
    : [];

  const trailingEnabled = parameters.useStrongTrendTrailing && strongTrend;
  return {
    breakeven: {
      enabled: true,
      triggerAtrMultiple: parameters.breakevenTriggerAtr,
      includeSpreadCompensation: true,
      extraBufferPips: 0,
    },
    trailing: {
      enabled: trailingEnabled,
      startAtrMultiple: Math.max(parameters.trailingStartAtr, parameters.breakevenTriggerAtr),
      distanceAtrMultiple: parameters.trailingDistanceAtr,
      mode: 'structure',
    },
    partials,
    timeExit: { maxHoldMinutes: parameters.maxMinutesInTrade, reason: 'US30_M15_TREND_PULLBACK_TIME_EXIT' },
    adaptiveEvaluator: trailingEnabled ? 'M15_EMA20_TRAILING' : null,
  };
}

function summarizeTrend(trend = {}) {
  const { fastSeries, slowSeries, atrSeries, ...summary } = trend;
  return summary;
}

function summarizePullback(pullback = {}) {
  const { fastSeries, slowSeries, ...summary } = pullback;
  return summary;
}

function summarizeDebug(debug = {}) {
  const entryCandles = Array.isArray(debug.entryCandles)
    ? {
        count: debug.entryCandles.length,
        firstTime: getCandleTime(debug.entryCandles[0]),
        lastTime: getCandleTime(debug.entryCandles[debug.entryCandles.length - 1]),
      }
    : debug.entryCandles;
  return {
    ...debug,
    trend: summarizeTrend(debug.trend),
    pullback: summarizePullback(debug.pullback),
    entryCandles,
  };
}

function buildNoSignal({ reasonCode, reason, status = 'NO_SETUP', side = null, debug = {}, parameters = {} }) {
  return {
    signal: 'NONE',
    hasSignal: false,
    status,
    reason,
    reasonCode,
    filterReason: reason,
    symbolCustomName: US30_M15_TREND_PULLBACK_V1,
    symbol: 'US30',
    metadata: {
      source: 'symbolCustom',
      symbolCustomName: US30_M15_TREND_PULLBACK_V1,
      logicName: US30_M15_TREND_PULLBACK_V1,
      strategyType: 'SymbolCustom',
      setupType: 'us30_m15_trend_pullback',
      module: 'US30_M15_TREND_PULLBACK_CONTINUATION',
      candidatePreset: CANDIDATE_PRESET,
      hasSignal: false,
      side,
      reasonCode,
      filterReason: reason,
      debug: parameters.debugSignal === false ? undefined : debug,
    },
  };
}

function buildSignal({ side, currentBar, atr, parameters, trend, pullback, spreadInfo, score, debug }) {
  const entry = getClose(currentBar);
  let stopLoss = side === 'BUY'
    ? pullback.extreme - parameters.stopBufferAtr * atr
    : pullback.extreme + parameters.stopBufferAtr * atr;
  const minRiskDistance = parameters.minRiskAtr * atr;
  if (Math.abs(entry - stopLoss) < minRiskDistance) {
    stopLoss = side === 'BUY'
      ? entry - minRiskDistance
      : entry + minRiskDistance;
  }
  const riskDistance = Math.abs(entry - stopLoss);
  const riskAtr = riskDistance / atr;
  if (![entry, stopLoss, riskDistance, riskAtr].every(Number.isFinite) || riskDistance <= 0) {
    return buildNoSignal({
      reasonCode: 'RISK_LEVELS_INVALID',
      reason: 'Invalid US30 trend pullback entry or stop distance',
      side,
      parameters,
      debug,
    });
  }
  if (riskAtr > parameters.maxRiskAtr) {
    return buildNoSignal({
      reasonCode: 'STRUCTURE_STOP_TOO_WIDE',
      reason: 'US30 pullback low/high requires too much stop distance',
      status: 'FILTERED',
      side,
      parameters,
      debug: { ...debug, riskAtr, maxRiskAtr: parameters.maxRiskAtr },
    });
  }

  const previousSwingTarget = resolvePreviousSwingTarget({
    entries: debug.entryCandles || [],
    setupTrend: trend,
    pullback,
    direction: side,
    parameters,
  });
  const firstTargetDistance = Number.isFinite(previousSwingTarget)
    ? (side === 'BUY' ? previousSwingTarget - entry : entry - previousSwingTarget)
    : null;
  const takeProfit = side === 'BUY'
    ? entry + riskDistance * parameters.riskReward
    : entry - riskDistance * parameters.riskReward;
  const effectiveExitPlan = buildExitPlan({
    parameters,
    atr,
    riskDistance,
    firstTargetDistance,
    strongTrend: trend.strongTrend,
  });
  const confidence = round(clamp(score.totalScore / 100, 0, 0.97), 4);
  const pattern = side === 'BUY'
    ? 'US30_BULL_M15_TREND_M5_EMA_PULLBACK'
    : 'US30_BEAR_M15_TREND_M5_EMA_PULLBACK';
  const reason = side === 'BUY'
    ? 'US30 M15 bullish EMA20/EMA50 trend, higher high/low structure, M5 EMA pullback and bullish confirmation'
    : 'US30 M15 bearish EMA20/EMA50 trend, lower high/low structure, M5 EMA rebound and bearish confirmation';
  const trendSummary = summarizeTrend(trend);
  const pullbackSummary = summarizePullback(pullback);
  const debugSummary = summarizeDebug(debug);
  const metadata = {
    source: 'symbolCustom',
    symbolCustomName: US30_M15_TREND_PULLBACK_V1,
    logicName: US30_M15_TREND_PULLBACK_V1,
    strategyType: 'SymbolCustom',
    setupType: 'us30_m15_trend_pullback',
    module: 'US30_M15_TREND_PULLBACK_CONTINUATION',
    candidatePreset: CANDIDATE_PRESET,
    hasSignal: true,
    side,
    pattern,
    entry,
    entryPrice: entry,
    sl: stopLoss,
    tp: takeProfit,
    stopLoss,
    takeProfit,
    riskDistance,
    riskAtr,
    riskReward: parameters.riskReward,
    firstTarget: Number.isFinite(firstTargetDistance) && firstTargetDistance > 0 ? previousSwingTarget : null,
    firstTargetR: Number.isFinite(firstTargetDistance) && firstTargetDistance > 0 ? round(firstTargetDistance / riskDistance, 4) : null,
    finalTargetR: parameters.riskReward,
    atr,
    m15Ema20: trend.fast,
    m15Ema50: trend.slow,
    m5Ema20: pullback.currentFast,
    m5Ema50: pullback.currentSlow,
    scoreBreakdown: score,
    trend: trendSummary,
    pullback: pullbackSummary,
    spread: spreadInfo,
    effectiveExitPlan,
    trailingReference: trend.strongTrend && parameters.useStrongTrendTrailing ? 'M15_EMA20' : null,
    entrySwing: pullback.extreme,
    zoneBoundary: pullback.touchEma,
    structureAnchor: pullback.extreme,
    requireNewStructureForProtection: true,
    closedBarSafe: true,
    repaintSafe: true,
    debug: parameters.debugSignal === false ? undefined : debugSummary,
  };

  return {
    signal: side,
    hasSignal: true,
    side,
    status: 'TRIGGERED',
    reasonCode: 'US30_M15_TREND_PULLBACK_' + side,
    reason,
    confidence,
    rawConfidence: confidence,
    marketQualityScore: round(score.totalScore, 2),
    marketQualityThreshold: parameters.minSignalScore,
    entry,
    sl: round(stopLoss),
    tp: round(takeProfit),
    stopLoss: round(stopLoss),
    takeProfit: round(takeProfit),
    riskReward: parameters.riskReward,
    effectiveExitPlan,
    exitPlan: effectiveExitPlan,
    requireNewStructureForProtection: true,
    entrySwing: pullback.extreme,
    zoneBoundary: pullback.touchEma,
    structureAnchor: pullback.extreme,
    repaintSafe: true,
    pattern,
    metadata,
  };
}

function checkIntermarketConfirmation(context = {}, side, parameters = {}) {
  if (!parameters.requireIntermarketConfirmation) return { passed: true, score: 5 };
  const source = context.intermarketConfirmation || context.marketAlignment || context.indexAlignment || {};
  const values = [
    source.dow || source.us30 || source.US30,
    source.sp500 || source.spx || source.US500 || source.SP500,
    source.nasdaq || source.nas100 || source.US100 || source.NAS100,
  ].filter(Boolean).map((value) => String(value).trim().toUpperCase());
  if (values.length < 3) {
    return { passed: false, reasonCode: 'INTERMARKET_CONFIRMATION_UNAVAILABLE', values, score: 0 };
  }
  const passed = values.every((value) => value === side || value.includes(side));
  return { passed, reasonCode: passed ? null : 'INTERMARKET_NOT_ALIGNED', values, score: passed ? 5 : 0 };
}

class Us30M15TrendPullbackV1 extends BaseSymbolCustom {
  constructor() {
    super({
      name: US30_M15_TREND_PULLBACK_V1,
      symbol: 'US30',
      description: 'US30 M15 trend-pullback continuation: EMA20/EMA50 trend, higher/lower M15 structure, M5 EMA20/EMA50 pullback, shrinking countertrend candles, and engulfing/pin/break confirmation.',
    });
    this.candidatePreset = CANDIDATE_PRESET;
    this.setupType = 'us30_m15_trend_pullback';
  }

  getDefaultParameterSchema() {
    return cloneValue(DEFAULT_PARAMETER_SCHEMA);
  }

  getDefaultParameters() {
    return buildDefaultParameters();
  }

  normalizeParameters(raw) {
    return normalizeParameters(raw);
  }

  analyze(context = {}) {
    const scope = String(context.scope || 'backtest').toLowerCase();
    if (scope === 'live' && context.liveAnalysisAllowed !== true) {
      return {
        signal: 'NONE',
        status: 'BLOCKED',
        reason: LIVE_BLOCKED_REASON,
        reasonCode: 'SYMBOLCUSTOM_LIVE_BLOCKED_PENDING_VALIDATION',
      };
    }
    if (!['backtest', 'paper', 'live'].includes(scope)) {
      return buildNoSignal({
        reasonCode: 'SCOPE_NOT_SUPPORTED',
        reason: 'US30 M15 trend pullback supports backtest, paper, and gated live scopes only',
        status: 'BLOCKED',
        parameters: { debugSignal: true },
      });
    }

    const parameters = normalizeParameters(context.parameters || {});
    if (!parameters.enabled) {
      return buildNoSignal({
        reasonCode: 'STRATEGY_DISABLED',
        reason: 'US30 M15 trend pullback parameter enabled=false',
        status: 'FILTERED',
        parameters,
      });
    }

    const symbol = context.symbol || this.symbol;
    if (!isUs30Symbol(symbol)) {
      return buildNoSignal({
        reasonCode: 'SYMBOL_NOT_SUPPORTED',
        reason: 'US30 M15 trend pullback supports US30 symbols only',
        status: 'FILTERED',
        parameters,
        debug: { symbol },
      });
    }

    const openPositionExit = checkOpenPositionExit(context, parameters);
    if (openPositionExit) return openPositionExit;

    const evaluation = selectEvaluation(context, parameters);
    if (!evaluation.currentBar || evaluation.evaluationCloseEpoch == null) {
      return buildNoSignal({
        reasonCode: 'CLOSED_ENTRY_BAR_UNAVAILABLE',
        reason: 'A closed M5 entry candle is required for US30 trend pullback',
        parameters,
      });
    }

    const setupSource = Array.isArray(context.candles?.setup) && context.candles.setup.length
      ? context.candles.setup
      : evaluation.entryCandles;
    const setup = filterCompleted(setupSource, evaluation.evaluationCloseEpoch, parameters.setupTimeframe, 500);
    const minSetup = Math.max(
      parameters.setupSlowEmaPeriod + parameters.trendSlopeLookbackBars + 5,
      parameters.structureWindowBars * 2 + 5,
      parameters.atrPeriod + 5
    );
    const minEntry = Math.max(parameters.entrySlowEmaPeriod + 5, parameters.longAtrPeriod + 5, parameters.pullbackLookbackBars + 5);
    if (setup.length < minSetup || evaluation.entryCandles.length < minEntry) {
      return buildNoSignal({
        reasonCode: 'NOT_ENOUGH_CANDLES',
        reason: 'Not enough closed M15/M5 candles for US30 M15 trend pullback',
        status: 'NO_SETUP',
        parameters,
        debug: { setupCandles: setup.length, entryCandles: evaluation.entryCandles.length, minSetup, minEntry },
      });
    }

    const currentUtcHour = getUtcHour(context, evaluation.currentBar);
    const allowedHours = parseUtcHours(parameters.allowedUtcHours);
    if (allowedHours.length > 0 && !allowedHours.includes(currentUtcHour)) {
      return buildNoSignal({
        reasonCode: 'UTC_HOUR_FILTERED',
        reason: 'Current UTC hour is outside US30 M15 trend pullback session filter',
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

    const trend = buildTrendRegime(setup, parameters);
    if (!trend.direction) {
      return buildNoSignal({
        reasonCode: trend.reasonCode || 'M15_TREND_NOT_CONFIRMED',
        reason: 'M15 EMA20/EMA50 trend and high-low structure are not aligned',
        status: 'FILTERED',
        parameters,
        debug: { trend },
      });
    }
    if ((trend.direction === 'BUY' && !parameters.enableBuy) || (trend.direction === 'SELL' && !parameters.enableSell)) {
      return buildNoSignal({
        reasonCode: 'SIDE_DISABLED',
        reason: `${trend.direction} entries are disabled`,
        status: 'FILTERED',
        parameters,
        side: trend.direction,
      });
    }

    const falseBreakoutGuard = checkFalseBreakoutReconfirmGuard({ context, setup, trend, parameters });
    if (falseBreakoutGuard.blocked) {
      return buildNoSignal({
        reasonCode: falseBreakoutGuard.reasonCode,
        reason: falseBreakoutGuard.reason,
        status: 'FILTERED',
        parameters,
        side: trend.direction,
        debug: { falseBreakoutGuard, trend },
      });
    }

    const intermarket = checkIntermarketConfirmation(context, trend.direction, parameters);
    if (!intermarket.passed) {
      return buildNoSignal({
        reasonCode: intermarket.reasonCode,
        reason: 'Dow, S&P500, and Nasdaq direction confirmation is not aligned',
        status: 'FILTERED',
        parameters,
        side: trend.direction,
        debug: { intermarket },
      });
    }

    const entryAtrSeries = calculateAtrSeries(evaluation.entryCandles, parameters.atrPeriod);
    const atr = toNumber(entryAtrSeries[entryAtrSeries.length - 1], null);
    const shortAtr = calculateSimpleAtr(evaluation.entryCandles, parameters.shortAtrPeriod);
    const longAtr = calculateSimpleAtr(evaluation.entryCandles, parameters.longAtrPeriod);
    if (![atr, shortAtr, longAtr].every(Number.isFinite) || atr <= 0 || longAtr <= 0) {
      return buildNoSignal({
        reasonCode: 'ATR_UNAVAILABLE',
        reason: 'US30 M5 ATR data is unavailable',
        status: 'FILTERED',
        parameters,
        debug: { atr, shortAtr, longAtr },
      });
    }
    const atrRatio = atr / longAtr;
    const atrSpikeRatio = shortAtr / longAtr;
    if (atrRatio < parameters.minAtrRatio || atrRatio > parameters.maxAtrRatio || atrSpikeRatio > parameters.maxAtrSpikeRatio) {
      return buildNoSignal({
        reasonCode: 'VOLATILITY_REGIME_FILTERED',
        reason: 'US30 volatility is too quiet or too chaotic for a stable pullback continuation',
        status: 'FILTERED',
        parameters,
        side: trend.direction,
        debug: { atr, shortAtr, longAtr, atrRatio, atrSpikeRatio },
      });
    }

    const spreadInfo = resolveSpreadInfo(evaluation.currentBar, atr, parameters);
    if (!spreadInfo.passed) {
      return buildNoSignal({
        reasonCode: spreadInfo.reasonCode || 'SPREAD_TOO_WIDE',
        reason: 'US30 spread is too wide for M5 pullback entry',
        status: 'FILTERED',
        parameters,
        side: trend.direction,
        debug: { spreadInfo, atr },
      });
    }

    const pullback = analyzeEmaPullback({
      entries: evaluation.entryCandles,
      currentBar: evaluation.currentBar,
      direction: trend.direction,
      parameters,
      atr,
    });
    if (!pullback.passed) {
      return buildNoSignal({
        reasonCode: pullback.reasonCode || 'WAITING_FOR_M5_PULLBACK_CONFIRMATION',
        reason: 'Waiting for M5 EMA20/EMA50 pullback, shrinking countertrend candles, and confirmation pattern',
        status: 'NO_SETUP',
        parameters,
        side: trend.direction,
        debug: { trend, pullback, atr, atrRatio, atrSpikeRatio, spreadInfo },
      });
    }

    const volatilityScore = atrSpikeRatio <= 1.5 ? 5 : 3;
    const targetRoomScore = pullback.extensionAtr <= parameters.maxEntryExtensionAtr * 0.8 ? 5 : 3;
    const score = {
      m15TrendAlignment: 24,
      m15Structure: trend.structure?.passed ? 15 : 0,
      m5EmaTouch: pullback.touchedSlow ? 15 : 13,
      shrinkingPullback: pullback.bodyShrinking ? 12 : 0,
      confirmation: pullback.confirmation?.passed ? 16 : 0,
      controlledExtension: targetRoomScore,
      volatility: volatilityScore,
      spread: spreadInfo.score,
      intermarket: intermarket.score,
    };
    score.totalScore = Math.min(100, Object.values(score).reduce((sum, value) => sum + Number(value || 0), 0));
    const debug = {
      scope,
      symbol,
      currentUtcHour,
      setupTimeframe: context.timeframes?.setupTimeframe || parameters.setupTimeframe,
      entryTimeframe: context.timeframes?.entryTimeframe || parameters.entryTimeframe,
      higherTimeframe: context.timeframes?.higherTimeframe || parameters.higherTimeframe,
      atr,
      shortAtr,
      longAtr,
      atrRatio,
      atrSpikeRatio,
      trend,
      pullback,
      spreadInfo,
      guard,
      falseBreakoutGuard,
      intermarket,
      entryCandles: evaluation.entryCandles,
      parameters: cloneValue(parameters),
    };
    if (score.totalScore < parameters.minSignalScore) {
      return buildNoSignal({
        reasonCode: 'SIGNAL_SCORE_TOO_LOW',
        reason: `US30 M15 trend pullback score below threshold: ${score.totalScore} < ${parameters.minSignalScore}`,
        status: 'FILTERED',
        side: trend.direction,
        parameters,
        debug: { ...debug, score },
      });
    }

    return buildSignal({
      side: trend.direction,
      currentBar: evaluation.currentBar,
      atr,
      parameters,
      trend,
      pullback,
      spreadInfo,
      score,
      debug,
    });
  }
}

Us30M15TrendPullbackV1.US30_M15_TREND_PULLBACK_V1 = US30_M15_TREND_PULLBACK_V1;
Us30M15TrendPullbackV1.US30_M15_TREND_PULLBACK_V1_VERSION = US30_M15_TREND_PULLBACK_V1_VERSION;
Us30M15TrendPullbackV1.CANDIDATE_PRESET = CANDIDATE_PRESET;
Us30M15TrendPullbackV1.LIVE_BLOCKED_REASON = LIVE_BLOCKED_REASON;
Us30M15TrendPullbackV1.DEFAULT_PARAMETER_SCHEMA = DEFAULT_PARAMETER_SCHEMA;
Us30M15TrendPullbackV1.calculateEmaSeries = calculateEmaSeries;
Us30M15TrendPullbackV1.calculateAtrSeries = calculateAtrSeries;
Us30M15TrendPullbackV1.normalizeParameters = normalizeParameters;
Us30M15TrendPullbackV1._internals = {
  analyzeConfirmation,
  analyzeEmaPullback,
  buildTrendRegime,
  checkFalseBreakoutReconfirmGuard,
  checkGuards,
  filterCompleted,
  isFalseBreakoutLoss,
  resolveSpreadInfo,
};

module.exports = Us30M15TrendPullbackV1;
module.exports.US30_M15_TREND_PULLBACK_V1 = US30_M15_TREND_PULLBACK_V1;
module.exports.US30_M15_TREND_PULLBACK_V1_VERSION = US30_M15_TREND_PULLBACK_V1_VERSION;
