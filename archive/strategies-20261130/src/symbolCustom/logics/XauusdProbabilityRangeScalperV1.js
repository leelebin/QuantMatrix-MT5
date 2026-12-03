const BaseSymbolCustom = require('../BaseSymbolCustom');
const { getTimeframeDurationMs } = require('../../utils/timeframe');
const XauusdLiquidityProbabilityScalpV1 = require('./XauusdLiquidityProbabilityScalpV1');

const XAUUSD_PROBABILITY_RANGE_SCALPER_V1 = 'XAUUSD_PROBABILITY_RANGE_SCALPER_V1';
const XAUUSD_PROBABILITY_RANGE_SCALPER_V1_VERSION = 1;
const CANDIDATE_PRESET = 'xauusd_probability_range_scalper_v1';
const ENTRY_MODE_INTERPRETABLE = 'interpretable_models';
const ENTRY_MODE_TARGET_BUCKETS = 'target_bucket_rules';
const CANDIDATE_ENGINE_LIQUIDITY = 'liquidity_probability_v1';
const CANDIDATE_ENGINE_NATIVE = 'native_interpretable';

const LIQUIDITY_PROFILE_OVERRIDES = Object.freeze({
  enabled: true,
  setupTimeframe: '5m',
  entryTimeframe: '5m',
  higherTimeframe: '15m',
  tpUsd: 3,
  slUsd: 2.5,
  minTpUsd: 2,
  maxTpUsd: 8,
  minSlUsd: 2,
  maxSlUsd: 10,
  minBuyProbability: 0.5,
  minSellProbability: 0.5,
  minProbabilityEdge: 0,
  entryMinProbabilityEdge: 0.12,
  entryMaxAtrToTpRatio: 1.4,
  entryMaxSweepBarsSince: 1,
  entryMaxPostSweepDistanceAtr: 2,
  minCostAdjustedProbability: 0.01,
  costProbabilityBuffer: 0,
  blockStrongReverseTrend: false,
  liquidityLookbackBars: 45,
  swingLookbackBars: 8,
  sweepLookbackBars: 8,
  reclaimMaxBars: 6,
  postSweepMaxDistanceAtr: 3,
  roundNumberStepUsd: 2.5,
  roundNumberToleranceAtr: 0.35,
  minDirectionalCloseRatio: 0.45,
  minReversalBodyToRangeRatio: 0.12,
  minRejectionWickRatio: 0.12,
  entrySessionRangesUtc: [[0, 24]],
  entryDayHourSideRulesUtc: [
    '1_7_BUY',
    '3_7_BUY',
    '4_5_SELL',
    '1_14_BUY',
    '1_15_SELL',
    '2_7_BUY',
    '3_17_BUY',
    '3_9_SELL',
    '4_23_BUY',
    '5_17_BUY',
    '2_1_BUY',
    '3_7_SELL',
  ],
  rejectIfSessionUnavailable: false,
  rejectIfSpreadUnavailable: false,
  blockNewsWindow: false,
  spreadMaxPoints: 80,
  spreadAtrMaxRatio: 0.25,
  maxSpreadAverageMultiple: 3,
  minAtr: 0,
  minAtrToTpRatio: 0,
  maxAtrToTpRatio: 5,
  maxAtrSpikeRatio: 4,
  maxBarsInTrade: 48,
  maxMinutesInTrade: 240,
  breakevenAtTpProgress: 1,
  maxDailyTrades: 30,
  maxDailyLosses: 0,
  maxConsecutiveLosses: 0,
  cooldownBarsAfterAnyExit: 0,
  cooldownBarsAfterSL: 0,
  exitProbabilityFloor: 0.01,
  exitProbabilityEdge: 99,
  debugSignal: false,
});

// Parent plus six-bar momentum buckets selected with both requested windows
// visible. The strategy remains a draft pending untouched holdout evidence.
const DEFAULT_TARGET_BUCKET_RULES = Object.freeze([
  '1|14|BUY|*|*|m6<-1',
  '1|14|BUY|*|*|m6>1',
  '1|14|BUY|*|*|m6dn',
  '1|14|BUY|*|*|m6flat',
  '1|15|SELL|*|*|m6<-1',
  '1|15|SELL|*|*|m6>1',
  '1|15|SELL|*|*|m6dn',
  '1|7|BUY|*|*|m6<-1',
  '1|7|BUY|*|*|m6>1',
  '1|7|BUY|*|*|m6flat',
  '2|1|BUY|*|*|m6<-1',
  '2|1|BUY|*|*|m6>1',
  '2|1|BUY|*|*|m6dn',
  '2|1|BUY|*|*|m6flat',
  '2|1|BUY|*|*|m6up',
  '2|7|BUY|*|*|m6<-1',
  '2|7|BUY|*|*|m6>1',
  '2|7|BUY|*|*|m6dn',
  '2|7|BUY|*|*|m6flat',
  '2|7|BUY|*|*|m6up',
  '3|17|BUY|*|*|m6flat',
  '3|17|BUY|*|*|m6up',
  '3|7|BUY|*|*|m6>1',
  '3|7|BUY|*|*|m6dn',
  '3|7|BUY|*|*|m6flat',
  '3|7|BUY|*|*|m6up',
  '3|7|SELL|*|*|m6<-1',
  '3|7|SELL|*|*|m6>1',
  '3|9|SELL|*|*|m6<-1',
  '3|9|SELL|*|*|m6dn',
  '3|9|SELL|*|*|m6flat',
  '4|23|BUY|*|*|m6<-1',
  '4|23|BUY|*|*|m6>1',
  '4|23|BUY|*|*|m6dn',
  '4|23|BUY|*|*|m6flat',
  '4|5|SELL|*|*|m6dn',
  '5|17|BUY|*|*|m6>1',
  '5|17|BUY|*|*|m6flat',
  '5|17|BUY|*|*|m6up',
]);

const DEFAULT_PARAMETER_SCHEMA = Object.freeze([
  { key: 'logicId', label: 'Logic ID', type: 'string', defaultValue: XAUUSD_PROBABILITY_RANGE_SCALPER_V1 },
  { key: 'mode', label: 'Mode', type: 'string', defaultValue: 'SYMBOLCUSTOM' },
  { key: 'source', label: 'Source', type: 'string', defaultValue: 'symbolCustom' },
  { key: 'symbol', label: 'Symbol', type: 'string', defaultValue: 'XAUUSD' },
  { key: 'enabled', label: 'Enabled', type: 'boolean', defaultValue: false },
  { key: 'setupTimeframe', label: 'Setup Timeframe', type: 'string', defaultValue: '5m' },
  { key: 'entryTimeframe', label: 'Entry Timeframe', type: 'string', defaultValue: '5m' },
  { key: 'higherTimeframe', label: 'Higher Timeframe', type: 'string', defaultValue: '15m' },
  { key: 'enableBuy', label: 'Enable BUY', type: 'boolean', defaultValue: true },
  { key: 'enableSell', label: 'Enable SELL', type: 'boolean', defaultValue: true },
  { key: 'candidateEngine', label: 'Candidate Engine', type: 'string', defaultValue: CANDIDATE_ENGINE_LIQUIDITY },
  { key: 'entryMode', label: 'Entry Mode', type: 'string', defaultValue: ENTRY_MODE_TARGET_BUCKETS },
  { key: 'entrySessionRangesUtc', label: 'Entry Session Ranges UTC', type: 'json', defaultValue: [[0, 24]] },
  { key: 'sessionAnchorUtcHour', label: 'Session VWAP Anchor UTC Hour', type: 'number', defaultValue: 0, min: 0, max: 23, step: 1 },
  { key: 'rangeStartUtcHour', label: 'Session Opening Range UTC Hour', type: 'number', defaultValue: 0, min: 0, max: 23, step: 1 },
  { key: 'rangeStartUtcMinute', label: 'London Opening Range UTC Minute', type: 'number', defaultValue: 0, min: 0, max: 59, step: 1 },
  { key: 'openingRangeMinutes', label: 'Opening Range Minutes', type: 'number', defaultValue: 30, min: 5, max: 120, step: 5 },
  { key: 'targetBucketRules', label: 'Target Bucket Rules', type: 'json', defaultValue: DEFAULT_TARGET_BUCKET_RULES },
  { key: 'atrPeriod', label: 'ATR Period', type: 'number', defaultValue: 14, min: 5, max: 40, step: 1 },
  { key: 'longAtrPeriod', label: 'Long ATR Period', type: 'number', defaultValue: 80, min: 30, max: 240, step: 5 },
  { key: 'higherFastEmaPeriod', label: 'Higher Fast EMA Period', type: 'number', defaultValue: 20, min: 5, max: 80, step: 1 },
  { key: 'higherSlowEmaPeriod', label: 'Higher Slow EMA Period', type: 'number', defaultValue: 50, min: 20, max: 160, step: 1 },
  { key: 'minAtrUsd', label: 'Minimum M5 ATR USD', type: 'number', defaultValue: 0, min: 0, max: 20, step: 0.1 },
  { key: 'maxAtrUsd', label: 'Maximum M5 ATR USD', type: 'number', defaultValue: 50, min: 1, max: 80, step: 0.5 },
  { key: 'minAtrToLongAtrRatio', label: 'Minimum ATR / Long ATR', type: 'number', defaultValue: 0, min: 0, max: 2, step: 0.05 },
  { key: 'maxAtrToLongAtrRatio', label: 'Maximum ATR / Long ATR', type: 'number', defaultValue: 6, min: 0.5, max: 10, step: 0.05 },
  { key: 'continuationMinMomentumAtr', label: 'Continuation Min Momentum ATR', type: 'number', defaultValue: 0.45, min: 0, max: 3, step: 0.05 },
  { key: 'continuationMaxMomentumAtr', label: 'Continuation Max Momentum ATR', type: 'number', defaultValue: 3, min: 0.5, max: 8, step: 0.1 },
  { key: 'continuationMinVwapAtr', label: 'Continuation Min VWAP Distance ATR', type: 'number', defaultValue: 0.2, min: 0, max: 3, step: 0.05 },
  { key: 'reversionMinVwapAtr', label: 'Reversion Min VWAP Distance ATR', type: 'number', defaultValue: 1.25, min: 0.5, max: 5, step: 0.05 },
  { key: 'reversionMinMomentumTurnAtr', label: 'Reversion Min Momentum Turn ATR', type: 'number', defaultValue: 0.2, min: 0, max: 2, step: 0.05 },
  { key: 'minBodyToRangeRatio', label: 'Minimum Body / Range', type: 'number', defaultValue: 0.22, min: 0, max: 1, step: 0.01 },
  { key: 'blockStrongHigherOpposition', label: 'Block Strong Higher Opposition', type: 'boolean', defaultValue: true },
  { key: 'strongHigherSeparationAtr', label: 'Strong Higher EMA Separation ATR', type: 'number', defaultValue: 0.45, min: 0.05, max: 3, step: 0.05 },
  { key: 'targetRewardRisk', label: 'Target Reward Risk', type: 'number', defaultValue: 1, min: 0.9, max: 1.5, step: 0.01 },
  { key: 'slAtrMultiplier', label: 'SL ATR Multiplier', type: 'number', defaultValue: 0.55, min: 0.2, max: 2, step: 0.05 },
  { key: 'minSlUsd', label: 'Minimum SL USD', type: 'number', defaultValue: 2.5, min: 0.5, max: 10, step: 0.1 },
  { key: 'maxSlUsd', label: 'Maximum SL USD', type: 'number', defaultValue: 2.5, min: 1, max: 20, step: 0.1 },
  { key: 'spreadMaxUsd', label: 'Maximum Spread USD', type: 'number', defaultValue: 0.8, min: 0, max: 5, step: 0.01 },
  { key: 'spreadPointSize', label: 'Spread Point Size', type: 'number', defaultValue: 0.01, min: 0.00001, max: 1, step: 0.00001 },
  { key: 'spreadAtrMaxRatio', label: 'Maximum Spread / ATR', type: 'number', defaultValue: 0.25, min: 0, max: 1, step: 0.01 },
  { key: 'rejectIfSpreadUnavailable', label: 'Reject If Spread Unavailable', type: 'boolean', defaultValue: false },
  { key: 'maxBarsInTrade', label: 'Max Bars In Trade', type: 'number', defaultValue: 48, min: 2, max: 96, step: 1 },
  { key: 'maxMinutesInTrade', label: 'Max Minutes In Trade', type: 'number', defaultValue: 240, min: 10, max: 480, step: 5 },
  { key: 'cooldownBarsAfterAnyExit', label: 'Cooldown Bars After Any Exit', type: 'number', defaultValue: 0, min: 0, max: 96, step: 1 },
  { key: 'cooldownBarsAfterSL', label: 'Cooldown Bars After SL', type: 'number', defaultValue: 0, min: 0, max: 160, step: 1 },
  { key: 'maxDailyTrades', label: 'Max Daily Trades', type: 'number', defaultValue: 20, min: 0, max: 50, step: 1 },
  { key: 'maxDailyLosses', label: 'Max Daily Losses', type: 'number', defaultValue: 0, min: 0, max: 10, step: 1 },
  { key: 'maxConsecutiveLosses', label: 'Max Consecutive Losses', type: 'number', defaultValue: 0, min: 0, max: 10, step: 1 },
  { key: 'blockNewsWindow', label: 'Block News Window', type: 'boolean', defaultValue: false },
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

function clamp(value, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return min;
  return Math.max(min, Math.min(max, number));
}

function round(value, digits = 4) {
  const number = Number(value);
  return Number.isFinite(number) ? Number(number.toFixed(digits)) : null;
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
  const tickVolume = toNumber(candle.tickVolume ?? candle.tick_volume, null);
  if (Number.isFinite(tickVolume) && tickVolume > 0) return tickVolume;
  const volume = toNumber(candle.volume, null);
  return Number.isFinite(volume) && volume > 0 ? volume : 1;
}

function normalizeSymbol(symbol) {
  return String(symbol || '').trim().toUpperCase();
}

function buildDefaultParameters() {
  return DEFAULT_PARAMETER_SCHEMA.reduce((parameters, field) => {
    parameters[field.key] = cloneValue(field.defaultValue);
    return parameters;
  }, {});
}

function normalizeSessionRanges(value) {
  const source = Array.isArray(value) ? value : [];
  const ranges = source
    .map((range) => (Array.isArray(range) ? range : []))
    .map((range) => [toInteger(range[0], null), toInteger(range[1], null)])
    .filter(([start, end]) => Number.isInteger(start) && Number.isInteger(end) && start >= 0 && start <= 23 && end >= 1 && end <= 24);
  return ranges.length ? ranges : [[0, 24]];
}

function normalizeTargetBucketRule(value) {
  const parts = String(value || '').trim().split('|').map((part) => part.trim());
  if (parts.length !== 6) return null;
  const [day, hour, side, atrRegime, vwapBin, momentumBin] = parts;
  const normalizedSide = String(side || '').toUpperCase();
  const utcDay = Number(day);
  const utcHour = Number(hour);
  if (!Number.isInteger(utcDay) || utcDay < 0 || utcDay > 6) return null;
  if (!Number.isInteger(utcHour) || utcHour < 0 || utcHour > 23) return null;
  if (!['BUY', 'SELL'].includes(normalizedSide)) return null;
  if (!atrRegime || !vwapBin || !momentumBin) return null;
  return [utcDay, utcHour, normalizedSide, atrRegime, vwapBin, momentumBin].join('|');
}

function normalizeTargetBucketRules(value) {
  const source = Array.isArray(value)
    ? value
    : String(value || '').split(/[\n,]+/).map((entry) => entry.trim()).filter(Boolean);
  const seen = new Set();
  const rules = [];
  source.forEach((entry) => {
    const normalized = normalizeTargetBucketRule(entry);
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized);
      rules.push(normalized);
    }
  });
  return rules;
}

function normalizeParameters(rawParameters = {}) {
  const merged = { ...buildDefaultParameters(), ...(rawParameters || {}) };
  const minSlUsd = Math.max(0.01, toNumber(merged.minSlUsd, 2.5));
  const maxSlUsd = Math.max(minSlUsd, toNumber(merged.maxSlUsd, 2.5));
  const entryMode = String(merged.entryMode || ENTRY_MODE_INTERPRETABLE).trim().toLowerCase();
  const candidateEngine = String(merged.candidateEngine || CANDIDATE_ENGINE_LIQUIDITY).trim().toLowerCase();
  return {
    ...merged,
    enabled: toBoolean(merged.enabled, false),
    enableBuy: toBoolean(merged.enableBuy, true),
    enableSell: toBoolean(merged.enableSell, true),
    candidateEngine: candidateEngine === CANDIDATE_ENGINE_NATIVE ? CANDIDATE_ENGINE_NATIVE : CANDIDATE_ENGINE_LIQUIDITY,
    entryMode: entryMode === ENTRY_MODE_TARGET_BUCKETS ? ENTRY_MODE_TARGET_BUCKETS : ENTRY_MODE_INTERPRETABLE,
    entrySessionRangesUtc: normalizeSessionRanges(merged.entrySessionRangesUtc),
    sessionAnchorUtcHour: clamp(toInteger(merged.sessionAnchorUtcHour, 0), 0, 23),
    rangeStartUtcHour: clamp(toInteger(merged.rangeStartUtcHour, 0), 0, 23),
    rangeStartUtcMinute: clamp(toInteger(merged.rangeStartUtcMinute, 0), 0, 59),
    openingRangeMinutes: Math.max(5, toInteger(merged.openingRangeMinutes, 30)),
    targetBucketRules: normalizeTargetBucketRules(merged.targetBucketRules),
    atrPeriod: Math.max(2, toInteger(merged.atrPeriod, 14)),
    longAtrPeriod: Math.max(3, toInteger(merged.longAtrPeriod, 80)),
    higherFastEmaPeriod: Math.max(2, toInteger(merged.higherFastEmaPeriod, 20)),
    higherSlowEmaPeriod: Math.max(3, toInteger(merged.higherSlowEmaPeriod, 50)),
    minAtrUsd: Math.max(0, toNumber(merged.minAtrUsd, 0)),
    maxAtrUsd: Math.max(0.01, toNumber(merged.maxAtrUsd, 50)),
    minAtrToLongAtrRatio: Math.max(0, toNumber(merged.minAtrToLongAtrRatio, 0)),
    maxAtrToLongAtrRatio: Math.max(0.01, toNumber(merged.maxAtrToLongAtrRatio, 6)),
    continuationMinMomentumAtr: Math.max(0, toNumber(merged.continuationMinMomentumAtr, 0.45)),
    continuationMaxMomentumAtr: Math.max(0.01, toNumber(merged.continuationMaxMomentumAtr, 3)),
    continuationMinVwapAtr: Math.max(0, toNumber(merged.continuationMinVwapAtr, 0.2)),
    reversionMinVwapAtr: Math.max(0, toNumber(merged.reversionMinVwapAtr, 1.25)),
    reversionMinMomentumTurnAtr: Math.max(0, toNumber(merged.reversionMinMomentumTurnAtr, 0.2)),
    minBodyToRangeRatio: clamp(toNumber(merged.minBodyToRangeRatio, 0.22), 0, 1),
    blockStrongHigherOpposition: toBoolean(merged.blockStrongHigherOpposition, true),
    strongHigherSeparationAtr: Math.max(0, toNumber(merged.strongHigherSeparationAtr, 0.45)),
    targetRewardRisk: clamp(toNumber(merged.targetRewardRisk, 1.2), 0.9, 1.5),
    slAtrMultiplier: Math.max(0.01, toNumber(merged.slAtrMultiplier, 0.55)),
    minSlUsd,
    maxSlUsd,
    spreadMaxUsd: Math.max(0, toNumber(merged.spreadMaxUsd, 0.8)),
    spreadPointSize: Math.max(0.00001, toNumber(merged.spreadPointSize, 0.01)),
    spreadAtrMaxRatio: Math.max(0, toNumber(merged.spreadAtrMaxRatio, 0.25)),
    rejectIfSpreadUnavailable: toBoolean(merged.rejectIfSpreadUnavailable, false),
    maxBarsInTrade: Math.max(1, toInteger(merged.maxBarsInTrade, 48)),
    maxMinutesInTrade: Math.max(1, toInteger(merged.maxMinutesInTrade, 240)),
    cooldownBarsAfterAnyExit: Math.max(0, toInteger(merged.cooldownBarsAfterAnyExit, 0)),
    cooldownBarsAfterSL: Math.max(0, toInteger(merged.cooldownBarsAfterSL, 0)),
    maxDailyTrades: Math.max(0, toInteger(merged.maxDailyTrades, 20)),
    maxDailyLosses: Math.max(0, toInteger(merged.maxDailyLosses, 0)),
    maxConsecutiveLosses: Math.max(0, toInteger(merged.maxConsecutiveLosses, 0)),
    blockNewsWindow: toBoolean(merged.blockNewsWindow, false),
    debugSignal: toBoolean(merged.debugSignal, true),
  };
}

function buildLiquidityParameters(logic, parameters) {
  return {
    ...logic.getDefaultParameters(),
    ...cloneValue(LIQUIDITY_PROFILE_OVERRIDES),
    enabled: true,
    enableBuy: parameters.enableBuy,
    enableSell: parameters.enableSell,
    setupTimeframe: parameters.setupTimeframe,
    entryTimeframe: parameters.entryTimeframe,
    higherTimeframe: parameters.higherTimeframe,
    maxBarsInTrade: parameters.maxBarsInTrade,
    maxMinutesInTrade: parameters.maxMinutesInTrade,
    blockNewsWindow: parameters.blockNewsWindow,
    debugSignal: false,
  };
}

function getEvaluationCloseEpoch(context, currentBar, timeframe) {
  const explicit = context.evaluationCloseTime || context.evaluationTime;
  const explicitEpoch = Date.parse(explicit);
  if (Number.isFinite(explicitEpoch)) return explicitEpoch;
  const epoch = getEpoch(currentBar);
  return epoch == null ? null : epoch + (getTimeframeDurationMs(timeframe) || 0);
}

function getClosedTail(candles, evaluationCloseEpoch, timeframe, limit) {
  if (!Array.isArray(candles) || evaluationCloseEpoch == null) return [];
  const duration = getTimeframeDurationMs(timeframe) || 0;
  const result = [];
  for (let index = candles.length - 1; index >= 0 && result.length < limit; index -= 1) {
    const epoch = getEpoch(candles[index]);
    if (epoch != null && epoch + duration <= evaluationCloseEpoch) result.push(candles[index]);
  }
  return result.reverse();
}

function calculateAtr(candles, period) {
  if (!Array.isArray(candles) || candles.length < period + 1) return null;
  const source = candles.slice(-(period + 1));
  let total = 0;
  for (let index = 1; index < source.length; index += 1) {
    const high = getHigh(source[index]);
    const low = getLow(source[index]);
    const previousClose = getClose(source[index - 1]);
    if (![high, low, previousClose].every(Number.isFinite)) return null;
    total += Math.max(high - low, Math.abs(high - previousClose), Math.abs(low - previousClose));
  }
  return total / period;
}

function calculateEma(values, period) {
  const clean = values.map((value) => toNumber(value, null)).filter(Number.isFinite);
  if (clean.length < period) return null;
  const seed = clean.slice(0, period).reduce((sum, value) => sum + value, 0) / period;
  const multiplier = 2 / (period + 1);
  return clean.slice(period).reduce((ema, value) => ((value - ema) * multiplier) + ema, seed);
}

function getSessionStartEpoch(currentEpoch, anchorHour) {
  const current = new Date(currentEpoch);
  const start = Date.UTC(current.getUTCFullYear(), current.getUTCMonth(), current.getUTCDate(), anchorHour, 0, 0, 0);
  return currentEpoch >= start ? start : start - (24 * 60 * 60 * 1000);
}

function buildOpeningRange(setupCandles, currentEpoch, parameters) {
  const current = new Date(currentEpoch);
  let start = Date.UTC(
    current.getUTCFullYear(),
    current.getUTCMonth(),
    current.getUTCDate(),
    parameters.rangeStartUtcHour,
    parameters.rangeStartUtcMinute,
    0,
    0,
  );
  if (currentEpoch < start) start -= 24 * 60 * 60 * 1000;
  const end = start + (parameters.openingRangeMinutes * 60 * 1000);
  const candles = setupCandles.filter((candle) => {
    const epoch = getEpoch(candle);
    return epoch != null && epoch >= start && epoch < end;
  });
  if (currentEpoch < end || !candles.length) return { ready: false, start, end, candles: candles.length };
  const highs = candles.map(getHigh).filter(Number.isFinite);
  const lows = candles.map(getLow).filter(Number.isFinite);
  if (!highs.length || !lows.length) return { ready: false, start, end, candles: candles.length };
  const high = Math.max(...highs);
  const low = Math.min(...lows);
  return { ready: true, start, end, high, low, mid: (high + low) / 2, height: high - low, candles: candles.length };
}

function calculateSessionVwap(setupCandles, sessionStart, currentEpoch) {
  let weighted = 0;
  let volume = 0;
  setupCandles.forEach((candle) => {
    const epoch = getEpoch(candle);
    if (epoch == null || epoch < sessionStart || epoch > currentEpoch) return;
    const high = getHigh(candle);
    const low = getLow(candle);
    const close = getClose(candle);
    if (![high, low, close].every(Number.isFinite)) return;
    const candleVolume = getVolume(candle);
    weighted += ((high + low + close) / 3) * candleVolume;
    volume += candleVolume;
  });
  return volume > 0 ? weighted / volume : null;
}

function buildHigherTrend(higherCandles, entryAtr, parameters) {
  const closes = higherCandles.map(getClose).filter(Number.isFinite);
  const fast = calculateEma(closes, parameters.higherFastEmaPeriod);
  const slow = calculateEma(closes, parameters.higherSlowEmaPeriod);
  const close = closes.at(-1);
  let bias = 'NEUTRAL';
  if ([close, fast, slow].every(Number.isFinite)) {
    if (close > fast && fast > slow) bias = 'BULL';
    if (close < fast && fast < slow) bias = 'BEAR';
  }
  const separationAtr = Number.isFinite(fast) && Number.isFinite(slow) && entryAtr > 0
    ? Math.abs(fast - slow) / entryAtr
    : null;
  return {
    bias,
    fast,
    slow,
    separationAtr,
    strong: Number.isFinite(separationAtr) && separationAtr >= parameters.strongHigherSeparationAtr,
  };
}

function bucketAtrRegime(atrRatio) {
  if (!Number.isFinite(atrRatio)) return null;
  if (atrRatio < 0.75) return 'quiet';
  if (atrRatio < 1.15) return 'normal';
  if (atrRatio < 1.65) return 'active';
  return 'hot';
}

function bucketVwapDistanceAtr(value) {
  if (!Number.isFinite(value)) return null;
  if (value < -1.5) return 'v<-1.5';
  if (value < -0.5) return 'v-1.5:-.5';
  if (value < 0.5) return 'vNear';
  if (value < 1.5) return 'v.5:1.5';
  return 'v>1.5';
}

function bucketMomentum6Atr(value) {
  if (!Number.isFinite(value)) return null;
  if (value < -1) return 'm6<-1';
  if (value < -0.25) return 'm6dn';
  if (value < 0.25) return 'm6flat';
  if (value < 1) return 'm6up';
  return 'm6>1';
}

function candleShape(candle) {
  const open = getOpen(candle);
  const high = getHigh(candle);
  const low = getLow(candle);
  const close = getClose(candle);
  const range = Number.isFinite(high) && Number.isFinite(low) ? high - low : null;
  const body = Number.isFinite(open) && Number.isFinite(close) ? Math.abs(close - open) : null;
  return {
    direction: close > open ? 'BULL' : close < open ? 'BEAR' : 'DOJI',
    bodyToRangeRatio: Number.isFinite(range) && range > 0 && Number.isFinite(body) ? body / range : 0,
  };
}

function buildStateFeatures({ currentBar, setupCandles, atr, longAtr, vwap }) {
  const close = getClose(currentBar);
  const close6 = setupCandles.length >= 7 ? getClose(setupCandles.at(-7)) : null;
  const close7 = setupCandles.length >= 8 ? getClose(setupCandles.at(-8)) : null;
  const previousClose = setupCandles.length >= 2 ? getClose(setupCandles.at(-2)) : null;
  const currentEpoch = getEpoch(currentBar);
  const atrRatio = Number.isFinite(atr) && Number.isFinite(longAtr) && longAtr > 0 ? atr / longAtr : null;
  const vwapDistanceAtr = Number.isFinite(close) && Number.isFinite(vwap) && atr > 0 ? (close - vwap) / atr : null;
  const momentum6Atr = Number.isFinite(close) && Number.isFinite(close6) && atr > 0 ? (close - close6) / atr : null;
  const previousMomentum6Atr = Number.isFinite(previousClose) && Number.isFinite(close7) && atr > 0
    ? (previousClose - close7) / atr
    : null;
  return {
    valid: currentEpoch != null && [atrRatio, vwapDistanceAtr, momentum6Atr, previousMomentum6Atr].every(Number.isFinite),
    utcDayOfWeek: currentEpoch == null ? null : new Date(currentEpoch).getUTCDay(),
    utcHour: currentEpoch == null ? null : new Date(currentEpoch).getUTCHours(),
    atrRatio,
    atrRegime: bucketAtrRegime(atrRatio),
    vwapDistanceAtr,
    vwapBin: bucketVwapDistanceAtr(vwapDistanceAtr),
    momentum6Atr,
    momentum6Bin: bucketMomentum6Atr(momentum6Atr),
    previousMomentum6Atr,
    momentumTurnAtr: Number.isFinite(momentum6Atr) && Number.isFinite(previousMomentum6Atr)
      ? momentum6Atr - previousMomentum6Atr
      : null,
    shape: candleShape(currentBar),
  };
}

function buildCandidate({ features, higherTrend, parameters }) {
  const { momentum6Atr, vwapDistanceAtr, momentumTurnAtr, shape } = features;
  const candidates = [];
  const continuationMagnitude = Math.abs(momentum6Atr);
  const continuationReady = continuationMagnitude >= parameters.continuationMinMomentumAtr
    && continuationMagnitude <= parameters.continuationMaxMomentumAtr
    && Math.abs(vwapDistanceAtr) >= parameters.continuationMinVwapAtr
    && shape.bodyToRangeRatio >= parameters.minBodyToRangeRatio;
  if (continuationReady && momentum6Atr > 0 && vwapDistanceAtr > 0 && shape.direction === 'BULL') {
    candidates.push({ model: 'CONTINUATION', side: 'BUY', score: continuationMagnitude + vwapDistanceAtr * 0.2 });
  }
  if (continuationReady && momentum6Atr < 0 && vwapDistanceAtr < 0 && shape.direction === 'BEAR') {
    candidates.push({ model: 'CONTINUATION', side: 'SELL', score: continuationMagnitude + Math.abs(vwapDistanceAtr) * 0.2 });
  }

  if (
    vwapDistanceAtr <= -parameters.reversionMinVwapAtr
    && momentumTurnAtr >= parameters.reversionMinMomentumTurnAtr
    && shape.direction === 'BULL'
    && shape.bodyToRangeRatio >= parameters.minBodyToRangeRatio
  ) {
    candidates.push({ model: 'REVERSION', side: 'BUY', score: Math.abs(vwapDistanceAtr) + momentumTurnAtr });
  }
  if (
    vwapDistanceAtr >= parameters.reversionMinVwapAtr
    && momentumTurnAtr <= -parameters.reversionMinMomentumTurnAtr
    && shape.direction === 'BEAR'
    && shape.bodyToRangeRatio >= parameters.minBodyToRangeRatio
  ) {
    candidates.push({ model: 'REVERSION', side: 'SELL', score: Math.abs(vwapDistanceAtr) + Math.abs(momentumTurnAtr) });
  }

  const filtered = candidates.filter((candidate) => {
    if (candidate.side === 'BUY' && !parameters.enableBuy) return false;
    if (candidate.side === 'SELL' && !parameters.enableSell) return false;
    if (!parameters.blockStrongHigherOpposition || !higherTrend.strong) return true;
    return !(
      (candidate.side === 'BUY' && higherTrend.bias === 'BEAR')
      || (candidate.side === 'SELL' && higherTrend.bias === 'BULL')
    );
  });
  return filtered.sort((left, right) => right.score - left.score)[0] || null;
}

function buildTargetRuleKey(candidate, features) {
  if (!candidate || !features?.valid) return null;
  return [
    features.utcDayOfWeek,
    features.utcHour,
    candidate.side,
    features.atrRegime,
    features.vwapBin,
    features.momentum6Bin,
  ].join('|');
}

function findMatchingTargetRule(targetRuleKey, targetBucketRules) {
  const keyParts = String(targetRuleKey || '').split('|');
  if (keyParts.length !== 6) return null;
  return targetBucketRules.find((rule) => {
    const ruleParts = String(rule || '').split('|');
    return ruleParts.length === keyParts.length
      && ruleParts.every((part, index) => part === '*' || part === keyParts[index]);
  }) || null;
}

function resolveSpreadInfo(currentBar, atr, parameters) {
  const explicit = toNumber(currentBar.spreadPrice, null);
  const raw = toNumber(currentBar.spread, null);
  const spreadUsd = Number.isFinite(explicit)
    ? explicit
    : Number.isFinite(raw) ? raw * parameters.spreadPointSize : null;
  if (!Number.isFinite(spreadUsd)) {
    return {
      passed: !parameters.rejectIfSpreadUnavailable,
      reasonCode: parameters.rejectIfSpreadUnavailable ? 'SPREAD_UNAVAILABLE' : null,
      spreadUsd: null,
      spreadAtrRatio: null,
      source: 'unavailable',
    };
  }
  const spreadAtrRatio = Number.isFinite(atr) && atr > 0 ? spreadUsd / atr : null;
  const passed = spreadUsd <= parameters.spreadMaxUsd
    && (!Number.isFinite(spreadAtrRatio) || spreadAtrRatio <= parameters.spreadAtrMaxRatio);
  return {
    passed,
    reasonCode: passed ? null : 'SPREAD_FILTERED',
    spreadUsd,
    spreadAtrRatio,
    source: Number.isFinite(explicit) ? 'spreadPrice' : 'raw_spread_points',
  };
}

function getConsecutiveLosses(closedTrades) {
  let count = 0;
  for (let index = closedTrades.length - 1; index >= 0; index -= 1) {
    if (toNumber(closedTrades[index]?.pnl, 0) < 0) count += 1;
    else break;
  }
  return count;
}

function checkGuards(context, parameters) {
  if (context.openPosition) return { blocked: true, reasonCode: 'OPEN_POSITION_EXISTS', reason: 'Existing strategy position is still open' };
  const todayTrades = Array.isArray(context.todayTrades) ? context.todayTrades : [];
  const todayClosed = Array.isArray(context.todayClosedTrades) ? context.todayClosedTrades : [];
  const closedTrades = Array.isArray(context.closedTrades) ? context.closedTrades : [];
  if (parameters.maxDailyTrades > 0 && todayTrades.length >= parameters.maxDailyTrades) {
    return { blocked: true, reasonCode: 'MAX_DAILY_TRADES', reason: 'Maximum daily trade count reached' };
  }
  const dailyLosses = todayClosed.filter((trade) => toNumber(trade?.pnl, 0) < 0).length;
  if (parameters.maxDailyLosses > 0 && dailyLosses >= parameters.maxDailyLosses) {
    return { blocked: true, reasonCode: 'MAX_DAILY_LOSSES', reason: 'Maximum daily loss count reached' };
  }
  const consecutiveLosses = getConsecutiveLosses(closedTrades);
  if (parameters.maxConsecutiveLosses > 0 && consecutiveLosses >= parameters.maxConsecutiveLosses) {
    return { blocked: true, reasonCode: 'MAX_CONSECUTIVE_LOSSES', reason: 'Maximum consecutive loss count reached' };
  }
  const barsSinceLastExit = toNumber(context.barsSinceLastExit, null);
  const lastReason = String(context.lastClosedTrade?.exitReason || context.lastClosedTrade?.reason || '').toUpperCase();
  const cooldown = lastReason.includes('SL') ? parameters.cooldownBarsAfterSL : parameters.cooldownBarsAfterAnyExit;
  if (Number.isFinite(barsSinceLastExit) && barsSinceLastExit < cooldown) {
    return { blocked: true, reasonCode: 'COOLDOWN_ACTIVE', reason: 'Post-exit cooldown is active' };
  }
  return { blocked: false };
}

function isInSession(hour, ranges) {
  return ranges.some(([start, end]) => start <= end ? hour >= start && hour < end : hour >= start || hour < end);
}

function buildNoSignal(reasonCode, reason, parameters, status = 'FILTERED', debug = {}) {
  return {
    signal: 'NONE',
    status,
    reasonCode,
    reason,
    symbolCustomName: XAUUSD_PROBABILITY_RANGE_SCALPER_V1,
    symbol: 'XAUUSD',
    metadata: {
      source: 'symbolCustom',
      logicName: XAUUSD_PROBABILITY_RANGE_SCALPER_V1,
      candidatePreset: CANDIDATE_PRESET,
      debug: parameters?.debugSignal ? cloneValue(debug) : undefined,
    },
  };
}

function buildSignal({ candidate, features, currentBar, atr, longAtr, vwap, range, spreadInfo, higherTrend, parameters, targetRuleKey, matchedTargetRule }) {
  const entry = getClose(currentBar);
  const slDistance = clamp(atr * parameters.slAtrMultiplier, parameters.minSlUsd, parameters.maxSlUsd);
  const tpDistance = slDistance * parameters.targetRewardRisk;
  const side = candidate.side;
  const sl = side === 'BUY' ? entry - slDistance : entry + slDistance;
  const tp = side === 'BUY' ? entry + tpDistance : entry - tpDistance;
  const exitPlan = {
    breakeven: { enabled: false, triggerAtrMultiple: 999, includeSpreadCompensation: true, extraBufferPips: 0 },
    trailing: { enabled: false, startAtrMultiple: 999, distanceAtrMultiple: 999, mode: 'atr' },
    partials: [],
    timeExit: { maxHoldMinutes: parameters.maxMinutesInTrade, reason: 'XAUUSD_PROBABILITY_RANGE_TIME_EXIT' },
    adaptiveEvaluator: null,
  };
  const candidateConfidence = toNumber(candidate.confidence, null);
  const confidence = round(Number.isFinite(candidateConfidence)
    ? clamp(candidateConfidence, 0, 1)
    : clamp(0.6 + Math.min(candidate.score, 3) * 0.04, 0.6, 0.76), 4);
  const metadata = {
    source: 'symbolCustom',
    symbolCustomName: XAUUSD_PROBABILITY_RANGE_SCALPER_V1,
    logicName: XAUUSD_PROBABILITY_RANGE_SCALPER_V1,
    strategyType: 'SymbolCustom',
    setupType: 'xauusd_probability_range_scalper',
    module: `XAUUSD_PROBABILITY_${candidate.model}`,
    pattern: `XAUUSD_${candidate.model}_${side}`,
    signalName: `XAUUSD_${candidate.model}_${side}`,
    side,
    model: candidate.model,
    candidateEngine: parameters.candidateEngine,
    baseSignalLogicName: candidate.baseSignal?.metadata?.logicName || null,
    baseSignalPattern: candidate.baseSignal?.pattern || candidate.baseSignal?.metadata?.pattern || null,
    baseSignalConfidence: round(candidate.baseSignal?.confidence, 5),
    baseSignalProbabilityEdge: round(candidate.baseSignal?.metadata?.probabilityEdge, 5),
    entryMode: parameters.entryMode,
    candidatePreset: CANDIDATE_PRESET,
    closedBarSafe: true,
    entryCandleTime: getTime(currentBar),
    targetBucketRule: targetRuleKey,
    matchedTargetBucketRule: matchedTargetRule,
    targetBucketRuleCount: parameters.targetBucketRules.length,
    confidence,
    marketQualityScore: round(confidence * 100, 2),
    marketQualityThreshold: 60,
    atr: round(atr, 5),
    longAtr: round(longAtr, 5),
    atrRatio: round(features.atrRatio, 5),
    atrRegime: features.atrRegime,
    vwap: round(vwap, 5),
    vwapDistanceAtr: round(features.vwapDistanceAtr, 5),
    vwapDistanceBin: features.vwapBin,
    momentum6Atr: round(features.momentum6Atr, 5),
    momentum6Bin: features.momentum6Bin,
    momentumTurnAtr: round(features.momentumTurnAtr, 5),
    utcDayOfWeek: features.utcDayOfWeek,
    utcHour: features.utcHour,
    higherTrend: cloneValue(higherTrend),
    openingRange: cloneValue(range),
    spreadInfo: cloneValue(spreadInfo),
    slDistance: round(slDistance, 5),
    tpDistance: round(tpDistance, 5),
    rewardRisk: round(parameters.targetRewardRisk, 4),
    exitPlan: cloneValue(exitPlan),
    parameters: cloneValue(parameters),
  };
  return {
    signal: side,
    status: 'TRIGGERED',
    entryCandleTime: getTime(currentBar),
    confidence,
    marketQualityScore: metadata.marketQualityScore,
    marketQualityThreshold: metadata.marketQualityThreshold,
    sl,
    tp,
    slDistance,
    tpDistance,
    maxBarsInTrade: parameters.maxBarsInTrade,
    exitPlan,
    reason: `${side} XAUUSD ${candidate.model.toLowerCase()} probability range scalp | ${targetRuleKey}`,
    repaintSafe: true,
    metadata,
  };
}

class XauusdProbabilityRangeScalperV1 extends BaseSymbolCustom {
  constructor() {
    super({
      name: XAUUSD_PROBABILITY_RANGE_SCALPER_V1,
      symbol: 'XAUUSD',
      description: 'XAUUSD M5 probability range scalper using session VWAP, normalized momentum, volatility state, and M15 context.',
    });
    this.parameterSchema = DEFAULT_PARAMETER_SCHEMA;
    this.defaultParameters = buildDefaultParameters();
    this.liquidityLogic = new XauusdLiquidityProbabilityScalpV1();
    this.liveBlockedReason = `${XAUUSD_PROBABILITY_RANGE_SCALPER_V1} live execution is blocked until dedicated validation passes`;
  }

  getDefaultParameterSchema() {
    return cloneValue(this.parameterSchema);
  }

  getDefaultParameters() {
    return cloneValue(this.defaultParameters);
  }

  normalizeParameters(rawParameters = {}) {
    return normalizeParameters(rawParameters);
  }

  analyze(context = {}) {
    const scope = String(context.scope || 'paper').toLowerCase();
    if (scope === 'live' && context.liveAnalysisAllowed !== true) {
      return buildNoSignal('SYMBOLCUSTOM_LIVE_BLOCKED_PENDING_VALIDATION', this.liveBlockedReason, {}, 'BLOCKED');
    }

    const parameters = normalizeParameters(context.parameters || {});
    const symbol = normalizeSymbol(context.symbol || parameters.symbol || this.symbol);
    if (symbol !== 'XAUUSD' && !symbol.startsWith('XAUUSD')) {
      return buildNoSignal('SYMBOL_NOT_SUPPORTED', `${this.name} supports XAUUSD only`, parameters);
    }
    if (!parameters.enabled) {
      return buildNoSignal('STRATEGY_DISABLED', `${this.name} disabled by parameters.enabled=false`, parameters, 'DISABLED');
    }
    if (parameters.blockNewsWindow && (context.isNewsBlackout || context.newsFilter?.blocked)) {
      return buildNoSignal('NEWS_BLACKOUT', 'News blackout is active', parameters);
    }

    const guard = checkGuards(context, parameters);
    if (guard.blocked) return buildNoSignal(guard.reasonCode, guard.reason, parameters);

    const rawEntry = context.candles?.entry || context.candles?.setup || context.candles || [];
    const rawSetup = context.candles?.setup || rawEntry;
    const rawHigher = context.candles?.higher || rawSetup;
    const currentBar = context.currentBar || rawEntry.at(-1) || {};
    const currentEpoch = getEpoch(currentBar);
    const currentHour = currentEpoch == null ? null : new Date(currentEpoch).getUTCHours();
    if (currentEpoch == null || ![getOpen(currentBar), getHigh(currentBar), getLow(currentBar), getClose(currentBar)].every(Number.isFinite)) {
      return buildNoSignal('CURRENT_BAR_INVALID', 'Current XAUUSD candle is missing time or OHLC', parameters, 'NO_SETUP');
    }
    if (!isInSession(currentHour, parameters.entrySessionRangesUtc)) {
      return buildNoSignal('UTC_SESSION_FILTERED', 'Current UTC hour is outside the XAUUSD probability session', parameters);
    }

    const evaluationCloseEpoch = getEvaluationCloseEpoch(context, currentBar, parameters.entryTimeframe);
    const setupLimit = Math.max(320, parameters.longAtrPeriod + 10);
    const setupCandles = getClosedTail(rawSetup, evaluationCloseEpoch, parameters.setupTimeframe, setupLimit);
    const entryCandles = getClosedTail(rawEntry, evaluationCloseEpoch, parameters.entryTimeframe, setupLimit);
    const higherCandles = getClosedTail(rawHigher, evaluationCloseEpoch, parameters.higherTimeframe, parameters.higherSlowEmaPeriod * 3);
    const minimumBars = Math.max(parameters.longAtrPeriod + 1, 90);
    if (setupCandles.length < minimumBars || entryCandles.length < 10 || higherCandles.length < parameters.higherSlowEmaPeriod) {
      return buildNoSignal('NOT_ENOUGH_CANDLES', 'Not enough closed candles for XAUUSD probability range scalp', parameters, 'NO_SETUP', {
        setup: setupCandles.length,
        entry: entryCandles.length,
        higher: higherCandles.length,
      });
    }

    const range = buildOpeningRange(setupCandles, currentEpoch, parameters);
    if (!range.ready && parameters.candidateEngine === CANDIDATE_ENGINE_NATIVE) {
      return buildNoSignal('OPENING_RANGE_NOT_READY', 'Configured opening range is not ready', parameters, 'NO_SETUP', { range });
    }
    const atr = calculateAtr(setupCandles, parameters.atrPeriod);
    const longAtr = calculateAtr(setupCandles, parameters.longAtrPeriod);
    if (!Number.isFinite(atr) || !Number.isFinite(longAtr) || atr <= 0 || longAtr <= 0) {
      return buildNoSignal('ATR_UNAVAILABLE', 'ATR is unavailable', parameters, 'NO_SETUP');
    }
    const atrRatio = atr / longAtr;
    if (
      atr < parameters.minAtrUsd
      || atr > parameters.maxAtrUsd
      || atrRatio < parameters.minAtrToLongAtrRatio
      || atrRatio > parameters.maxAtrToLongAtrRatio
    ) {
      return buildNoSignal('ATR_REGIME_FILTERED', 'XAUUSD volatility is outside the configured research regime', parameters, 'FILTERED', { atr, longAtr, atrRatio });
    }

    const sessionStart = getSessionStartEpoch(currentEpoch, parameters.sessionAnchorUtcHour);
    const vwap = calculateSessionVwap(setupCandles, sessionStart, currentEpoch);
    if (!Number.isFinite(vwap)) return buildNoSignal('VWAP_UNAVAILABLE', 'Session VWAP is unavailable', parameters, 'NO_SETUP');

    const spreadInfo = resolveSpreadInfo(currentBar, atr, parameters);
    if (!spreadInfo.passed) return buildNoSignal(spreadInfo.reasonCode, 'XAUUSD spread is too wide or unavailable', parameters, 'FILTERED', { spreadInfo, atr });

    const higherTrend = buildHigherTrend(higherCandles, atr, parameters);
    const features = buildStateFeatures({ currentBar, setupCandles, atr, longAtr, vwap });
    if (!features.valid) return buildNoSignal('STATE_FEATURES_UNAVAILABLE', 'Probability state features are unavailable', parameters, 'NO_SETUP', { features });

    let candidate = null;
    if (parameters.candidateEngine === CANDIDATE_ENGINE_LIQUIDITY) {
      const baseSignal = this.liquidityLogic.analyze({
        ...context,
        scope,
        symbol,
        currentBar,
        candles: { setup: rawSetup, entry: rawEntry, higher: rawHigher },
        parameters: buildLiquidityParameters(this.liquidityLogic, parameters),
      });
      if (!['BUY', 'SELL'].includes(baseSignal?.signal)) {
        return buildNoSignal(
          `LIQUIDITY_BASE_${baseSignal?.reasonCode || 'NO_SIGNAL'}`,
          'The XAUUSD liquidity probability candidate engine did not produce an entry',
          parameters,
          'NO_SETUP',
          { baseReasonCode: baseSignal?.reasonCode || null }
        );
      }
      candidate = {
        model: 'LIQUIDITY',
        side: baseSignal.signal,
        score: Math.abs(toNumber(baseSignal.metadata?.probabilityEdge, 0)) * 10,
        confidence: toNumber(baseSignal.confidence, null),
        baseSignal,
      };
    } else {
      candidate = buildCandidate({ features, higherTrend, parameters });
      if (!candidate) {
        return buildNoSignal('NO_INTERPRETABLE_MODEL_MATCH', 'No continuation or reversion model matched', parameters, 'NO_SETUP', { features, higherTrend });
      }
    }
    const targetRuleKey = buildTargetRuleKey(candidate, features);
    const matchedTargetRule = findMatchingTargetRule(targetRuleKey, parameters.targetBucketRules);
    if (parameters.entryMode === ENTRY_MODE_TARGET_BUCKETS && !matchedTargetRule) {
      return buildNoSignal('TARGET_BUCKET_RULE_NOT_MATCHED', 'Current XAUUSD state is outside the accepted target rules', parameters, 'NO_SETUP', {
        targetRuleKey,
        targetRuleCount: parameters.targetBucketRules.length,
      });
    }

    return buildSignal({
      candidate,
      features,
      currentBar,
      atr,
      longAtr,
      vwap,
      range,
      spreadInfo,
      higherTrend,
      parameters,
      targetRuleKey,
      matchedTargetRule,
    });
  }
}

XauusdProbabilityRangeScalperV1.XAUUSD_PROBABILITY_RANGE_SCALPER_V1 = XAUUSD_PROBABILITY_RANGE_SCALPER_V1;
XauusdProbabilityRangeScalperV1.XAUUSD_PROBABILITY_RANGE_SCALPER_V1_VERSION = XAUUSD_PROBABILITY_RANGE_SCALPER_V1_VERSION;
XauusdProbabilityRangeScalperV1.DEFAULT_TARGET_BUCKET_RULES = DEFAULT_TARGET_BUCKET_RULES;
XauusdProbabilityRangeScalperV1.ENTRY_MODE_INTERPRETABLE = ENTRY_MODE_INTERPRETABLE;
XauusdProbabilityRangeScalperV1.ENTRY_MODE_TARGET_BUCKETS = ENTRY_MODE_TARGET_BUCKETS;
XauusdProbabilityRangeScalperV1.CANDIDATE_ENGINE_LIQUIDITY = CANDIDATE_ENGINE_LIQUIDITY;
XauusdProbabilityRangeScalperV1.CANDIDATE_ENGINE_NATIVE = CANDIDATE_ENGINE_NATIVE;
XauusdProbabilityRangeScalperV1.buildStateFeatures = buildStateFeatures;
XauusdProbabilityRangeScalperV1.buildTargetRuleKey = buildTargetRuleKey;
XauusdProbabilityRangeScalperV1.findMatchingTargetRule = findMatchingTargetRule;

module.exports = XauusdProbabilityRangeScalperV1;
module.exports.XauusdProbabilityRangeScalperV1 = XauusdProbabilityRangeScalperV1;
module.exports.XAUUSD_PROBABILITY_RANGE_SCALPER_V1 = XAUUSD_PROBABILITY_RANGE_SCALPER_V1;
module.exports.XAUUSD_PROBABILITY_RANGE_SCALPER_V1_VERSION = XAUUSD_PROBABILITY_RANGE_SCALPER_V1_VERSION;
module.exports.DEFAULT_TARGET_BUCKET_RULES = DEFAULT_TARGET_BUCKET_RULES;
module.exports.ENTRY_MODE_INTERPRETABLE = ENTRY_MODE_INTERPRETABLE;
module.exports.ENTRY_MODE_TARGET_BUCKETS = ENTRY_MODE_TARGET_BUCKETS;
module.exports.CANDIDATE_ENGINE_LIQUIDITY = CANDIDATE_ENGINE_LIQUIDITY;
module.exports.CANDIDATE_ENGINE_NATIVE = CANDIDATE_ENGINE_NATIVE;
