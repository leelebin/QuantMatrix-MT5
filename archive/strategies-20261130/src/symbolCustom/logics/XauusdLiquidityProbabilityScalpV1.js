const BaseSymbolCustom = require('../BaseSymbolCustom');

const XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1 = 'XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1';
const XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1_VERSION = 1;
const CANDIDATE_PRESET = 'xauusd_liquidity_probability_scalp_v1';
const LIVE_BLOCKED_REASON = 'XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1 live analysis requires SymbolCustom engine live readiness';

const DEFAULT_PARAMETER_SCHEMA = Object.freeze([
  { key: 'logicId', label: 'Logic ID', type: 'string', defaultValue: XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1 },
  { key: 'mode', label: 'Mode', type: 'string', defaultValue: 'SYMBOLCUSTOM' },
  { key: 'source', label: 'Source', type: 'string', defaultValue: 'symbolCustom' },
  { key: 'symbol', label: 'Symbol', type: 'string', defaultValue: 'XAUUSD' },
  { key: 'enabled', label: 'Enabled', type: 'boolean', defaultValue: false },
  { key: 'setupTimeframe', label: 'Setup Timeframe', type: 'string', defaultValue: '5m' },
  { key: 'entryTimeframe', label: 'Entry Timeframe', type: 'string', defaultValue: '1m' },
  { key: 'higherTimeframe', label: 'Higher Timeframe', type: 'string', defaultValue: '15m' },
  { key: 'enableBuy', label: 'Enable BUY', type: 'boolean', defaultValue: true },
  { key: 'enableSell', label: 'Enable SELL', type: 'boolean', defaultValue: true },
  { key: 'lookaheadMinutes', label: 'Probability Lookahead Minutes', type: 'number', defaultValue: 30, min: 10, max: 45, step: 5 },
  { key: 'tpUsd', label: 'Take Profit USD', type: 'number', defaultValue: 5, min: 3, max: 6, step: 0.25 },
  { key: 'slUsd', label: 'Stop Loss USD', type: 'number', defaultValue: 5, min: 3, max: 6, step: 0.25 },
  { key: 'minTpUsd', label: 'Minimum TP USD', type: 'number', defaultValue: 3, min: 1, max: 10, step: 0.25 },
  { key: 'maxTpUsd', label: 'Maximum TP USD', type: 'number', defaultValue: 6, min: 1, max: 12, step: 0.25 },
  { key: 'minSlUsd', label: 'Minimum SL USD', type: 'number', defaultValue: 3, min: 1, max: 10, step: 0.25 },
  { key: 'maxSlUsd', label: 'Maximum SL USD', type: 'number', defaultValue: 6, min: 1, max: 12, step: 0.25 },
  { key: 'minBuyProbability', label: 'Minimum BUY Probability', type: 'number', defaultValue: 0.62, min: 0.5, max: 0.9, step: 0.01 },
  { key: 'minSellProbability', label: 'Minimum SELL Probability', type: 'number', defaultValue: 0.62, min: 0.5, max: 0.9, step: 0.01 },
  { key: 'minProbabilityEdge', label: 'Minimum Side Probability Edge', type: 'number', defaultValue: 0.08, min: 0, max: 0.3, step: 0.01 },
  { key: 'entryMinProbabilityEdge', label: 'Entry Minimum Probability Edge', type: 'number', defaultValue: 0, min: 0, max: 0.5, step: 0.01 },
  { key: 'entryMaxAtrToTpRatio', label: 'Entry Maximum ATR / TP', type: 'number', defaultValue: null, min: 0, max: 5, step: 0.05 },
  { key: 'entryMaxSweepBarsSince', label: 'Entry Maximum Bars Since Sweep', type: 'number', defaultValue: null, min: 0, max: 20, step: 1 },
  { key: 'entryMaxPostSweepDistanceAtr', label: 'Entry Maximum Post Sweep Distance ATR', type: 'number', defaultValue: null, min: 0, max: 5, step: 0.05 },
  { key: 'entryDayHourSideFallbackEnabled', label: 'Entry Day/Hour Fallback Enabled', type: 'boolean', defaultValue: false },
  { key: 'entryDayHourSideFallbackSessionRangesUtc', label: 'Entry Day/Hour Fallback Sessions UTC', type: 'json', defaultValue: [[7, 20]] },
  { key: 'entryDayHourSideFallbackMinProbability', label: 'Entry Day/Hour Fallback Min Probability', type: 'number', defaultValue: 0.68, min: 0.5, max: 0.9, step: 0.01 },
  { key: 'entryDayHourSideFallbackMinProbabilityEdge', label: 'Entry Day/Hour Fallback Min Probability Edge', type: 'number', defaultValue: 0.22, min: 0, max: 0.5, step: 0.01 },
  { key: 'entryDayHourSideFallbackMaxAtrToTpRatio', label: 'Entry Day/Hour Fallback Max ATR / TP', type: 'number', defaultValue: 0.95, min: 0, max: 5, step: 0.05 },
  { key: 'entryDayHourSideFallbackMaxSweepBarsSince', label: 'Entry Day/Hour Fallback Max Bars Since Sweep', type: 'number', defaultValue: 1, min: 0, max: 20, step: 1 },
  { key: 'entryDayHourSideFallbackMaxPostSweepDistanceAtr', label: 'Entry Day/Hour Fallback Max Post Sweep Distance ATR', type: 'number', defaultValue: 1.5, min: 0, max: 5, step: 0.05 },
  { key: 'minCostAdjustedProbability', label: 'Minimum Cost Adjusted Probability', type: 'number', defaultValue: 0.56, min: 0.5, max: 0.8, step: 0.01 },
  { key: 'costProbabilityBuffer', label: 'Cost Probability Buffer', type: 'number', defaultValue: 0.04, min: 0, max: 0.2, step: 0.01 },
  { key: 'exitProbabilityFloor', label: 'Open Trade Probability Floor', type: 'number', defaultValue: 0.5, min: 0.3, max: 0.7, step: 0.01 },
  { key: 'exitProbabilityEdge', label: 'Open Trade Opposite Edge', type: 'number', defaultValue: 0.12, min: 0.05, max: 0.3, step: 0.01 },
  { key: 'atrPeriod', label: 'ATR Period', type: 'number', defaultValue: 14, min: 5, max: 40, step: 1 },
  { key: 'shortAtrPeriod', label: 'Short ATR Period', type: 'number', defaultValue: 5, min: 3, max: 20, step: 1 },
  { key: 'longAtrPeriod', label: 'Long ATR Period', type: 'number', defaultValue: 30, min: 14, max: 120, step: 1 },
  { key: 'minAtr', label: 'Minimum Setup ATR', type: 'number', defaultValue: 0.8, min: 0, max: 20, step: 0.1 },
  { key: 'minAtrToTpRatio', label: 'Minimum ATR / TP', type: 'number', defaultValue: 0.25, min: 0, max: 2, step: 0.05 },
  { key: 'maxAtrToTpRatio', label: 'Maximum ATR / TP', type: 'number', defaultValue: 1.65, min: 0.5, max: 4, step: 0.05 },
  { key: 'maxAtrSpikeRatio', label: 'Maximum Short ATR / Long ATR', type: 'number', defaultValue: 2.2, min: 1, max: 6, step: 0.1 },
  { key: 'trendFastEmaPeriod', label: 'Trend Fast EMA Period', type: 'number', defaultValue: 20, min: 5, max: 80, step: 1 },
  { key: 'trendSlowEmaPeriod', label: 'Trend Slow EMA Period', type: 'number', defaultValue: 50, min: 20, max: 160, step: 1 },
  { key: 'trendSlopeLookbackBars', label: 'Trend Slope Lookback Bars', type: 'number', defaultValue: 5, min: 1, max: 30, step: 1 },
  { key: 'strongTrendSeparationAtr', label: 'Strong Reverse Trend Separation ATR', type: 'number', defaultValue: 0.8, min: 0.1, max: 3, step: 0.05 },
  { key: 'blockStrongReverseTrend', label: 'Block Strong Reverse Trend', type: 'boolean', defaultValue: true },
  { key: 'liquidityLookbackBars', label: 'Liquidity Lookback Bars', type: 'number', defaultValue: 90, min: 20, max: 300, step: 5 },
  { key: 'swingLookbackBars', label: 'Swing Lookback Bars', type: 'number', defaultValue: 12, min: 4, max: 60, step: 1 },
  { key: 'sweepLookbackBars', label: 'Sweep Lookback Bars', type: 'number', defaultValue: 4, min: 1, max: 12, step: 1 },
  { key: 'reclaimMaxBars', label: 'Reclaim Max Bars', type: 'number', defaultValue: 3, min: 1, max: 10, step: 1 },
  { key: 'sweepToleranceAtr', label: 'Sweep Tolerance ATR', type: 'number', defaultValue: 0.06, min: 0, max: 0.5, step: 0.01 },
  { key: 'liquidityProximityAtr', label: 'Liquidity Proximity ATR', type: 'number', defaultValue: 0.35, min: 0.05, max: 2, step: 0.05 },
  { key: 'postSweepMaxDistanceAtr', label: 'Post Sweep Max Distance ATR', type: 'number', defaultValue: 1.3, min: 0.2, max: 4, step: 0.05 },
  { key: 'roundNumberStepUsd', label: 'Round Number Step USD', type: 'number', defaultValue: 5, min: 0.5, max: 25, step: 0.5 },
  { key: 'roundNumberToleranceAtr', label: 'Round Number Tolerance ATR', type: 'number', defaultValue: 0.16, min: 0, max: 1, step: 0.01 },
  { key: 'asiaStartUtcHour', label: 'Asia Range Start UTC Hour', type: 'number', defaultValue: 0, min: 0, max: 23, step: 1 },
  { key: 'asiaEndUtcHour', label: 'Asia Range End UTC Hour', type: 'number', defaultValue: 7, min: 0, max: 23, step: 1 },
  { key: 'londonStartUtcHour', label: 'London Range Start UTC Hour', type: 'number', defaultValue: 7, min: 0, max: 23, step: 1 },
  { key: 'londonEndUtcHour', label: 'London Range End UTC Hour', type: 'number', defaultValue: 12, min: 0, max: 23, step: 1 },
  { key: 'entrySessionRangesUtc', label: 'Entry Session Ranges UTC', type: 'json', defaultValue: [[7, 12], [13, 20]] },
  { key: 'entryDayHourSideRulesUtc', label: 'Entry UTC Day/Hour/Side Rules', type: 'json', defaultValue: [] },
  { key: 'rejectIfSessionUnavailable', label: 'Reject If Session Time Unavailable', type: 'boolean', defaultValue: false },
  { key: 'useSpreadFilter', label: 'Use Spread Filter', type: 'boolean', defaultValue: true },
  { key: 'spreadMaxPoints', label: 'Maximum Spread Points', type: 'number', defaultValue: 45, min: 1, max: 200, step: 1 },
  { key: 'spreadPointSize', label: 'Spread Point Size', type: 'number', defaultValue: 0.01, min: 0.00001, max: 1, step: 0.00001 },
  { key: 'spreadAtrMaxRatio', label: 'Maximum Spread / ATR', type: 'number', defaultValue: 0.12, min: 0.005, max: 0.5, step: 0.005 },
  { key: 'spreadAverageLookbackBars', label: 'Spread Average Lookback Bars', type: 'number', defaultValue: 30, min: 3, max: 120, step: 1 },
  { key: 'maxSpreadAverageMultiple', label: 'Max Spread Average Multiple', type: 'number', defaultValue: 1.5, min: 1, max: 5, step: 0.1 },
  { key: 'rejectIfSpreadUnavailable', label: 'Reject If Spread Unavailable', type: 'boolean', defaultValue: false },
  { key: 'minDirectionalCloseRatio', label: 'Minimum Directional Close Ratio', type: 'number', defaultValue: 0.58, min: 0, max: 1, step: 0.01 },
  { key: 'minReversalBodyToRangeRatio', label: 'Minimum Reversal Body / Range', type: 'number', defaultValue: 0.25, min: 0, max: 1, step: 0.01 },
  { key: 'minRejectionWickRatio', label: 'Minimum Rejection Wick Ratio', type: 'number', defaultValue: 0.28, min: 0, max: 1, step: 0.01 },
  { key: 'maxBarsInTrade', label: 'Max Bars In Trade', type: 'number', defaultValue: 45, min: 5, max: 120, step: 5 },
  { key: 'maxMinutesInTrade', label: 'Max Minutes In Trade', type: 'number', defaultValue: 45, min: 10, max: 120, step: 5 },
  { key: 'breakevenAtTpProgress', label: 'Breakeven At TP Progress', type: 'number', defaultValue: 0.65, min: 0.5, max: 0.9, step: 0.01 },
  { key: 'cooldownBarsAfterAnyExit', label: 'Cooldown Bars After Any Exit', type: 'number', defaultValue: 5, min: 0, max: 60, step: 1 },
  { key: 'cooldownBarsAfterSL', label: 'Cooldown Bars After SL', type: 'number', defaultValue: 15, min: 0, max: 120, step: 1 },
  { key: 'maxDailyTrades', label: 'Max Daily Trades', type: 'number', defaultValue: 6, min: 0, max: 30, step: 1 },
  { key: 'maxDailyLosses', label: 'Max Daily Losses', type: 'number', defaultValue: 2, min: 0, max: 10, step: 1 },
  { key: 'maxConsecutiveLosses', label: 'Max Consecutive Losses', type: 'number', defaultValue: 2, min: 0, max: 10, step: 1 },
  { key: 'blockNewsWindow', label: 'Block News Window', type: 'boolean', defaultValue: true },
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

function optionalNonNegativeNumber(value) {
  if (value === undefined || value === null || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, number) : null;
}

function optionalNonNegativeInteger(value) {
  if (value === undefined || value === null || value === '') return null;
  const number = Math.floor(Number(value));
  return Number.isFinite(number) ? Math.max(0, number) : null;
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
  const minTpUsd = Math.max(0.1, toNumber(merged.minTpUsd, 3));
  const maxTpUsd = Math.max(minTpUsd, toNumber(merged.maxTpUsd, 6));
  const minSlUsd = Math.max(0.1, toNumber(merged.minSlUsd, 3));
  const maxSlUsd = Math.max(minSlUsd, toNumber(merged.maxSlUsd, 6));

  return {
    ...merged,
    enabled: toBoolean(merged.enabled, false),
    enableBuy: toBoolean(merged.enableBuy, true),
    enableSell: toBoolean(merged.enableSell, true),
    blockStrongReverseTrend: toBoolean(merged.blockStrongReverseTrend, true),
    rejectIfSessionUnavailable: toBoolean(merged.rejectIfSessionUnavailable, false),
    useSpreadFilter: toBoolean(merged.useSpreadFilter, true),
    rejectIfSpreadUnavailable: toBoolean(merged.rejectIfSpreadUnavailable, false),
    blockNewsWindow: toBoolean(merged.blockNewsWindow, true),
    debugSignal: toBoolean(merged.debugSignal, true),
    lookaheadMinutes: clamp(toNumber(merged.lookaheadMinutes, 30), 10, 45),
    minTpUsd,
    maxTpUsd,
    minSlUsd,
    maxSlUsd,
    tpUsd: clamp(toNumber(merged.tpUsd, 5), minTpUsd, maxTpUsd),
    slUsd: clamp(toNumber(merged.slUsd, 5), minSlUsd, maxSlUsd),
    minBuyProbability: clamp(toNumber(merged.minBuyProbability, 0.62), 0.01, 0.99),
    minSellProbability: clamp(toNumber(merged.minSellProbability, 0.62), 0.01, 0.99),
    minProbabilityEdge: Math.max(0, toNumber(merged.minProbabilityEdge, 0.08)),
    entryMinProbabilityEdge: Math.max(0, toNumber(merged.entryMinProbabilityEdge, 0)),
    entryMaxAtrToTpRatio: optionalNonNegativeNumber(merged.entryMaxAtrToTpRatio),
    entryMaxSweepBarsSince: optionalNonNegativeInteger(merged.entryMaxSweepBarsSince),
    entryMaxPostSweepDistanceAtr: optionalNonNegativeNumber(merged.entryMaxPostSweepDistanceAtr),
    entryDayHourSideFallbackEnabled: toBoolean(merged.entryDayHourSideFallbackEnabled, false),
    entryDayHourSideFallbackSessionRangesUtc: merged.entryDayHourSideFallbackSessionRangesUtc,
    entryDayHourSideFallbackMinProbability: clamp(toNumber(merged.entryDayHourSideFallbackMinProbability, 0.68), 0.01, 0.99),
    entryDayHourSideFallbackMinProbabilityEdge: Math.max(0, toNumber(merged.entryDayHourSideFallbackMinProbabilityEdge, 0.22)),
    entryDayHourSideFallbackMaxAtrToTpRatio: optionalNonNegativeNumber(merged.entryDayHourSideFallbackMaxAtrToTpRatio),
    entryDayHourSideFallbackMaxSweepBarsSince: optionalNonNegativeInteger(merged.entryDayHourSideFallbackMaxSweepBarsSince),
    entryDayHourSideFallbackMaxPostSweepDistanceAtr: optionalNonNegativeNumber(merged.entryDayHourSideFallbackMaxPostSweepDistanceAtr),
    minCostAdjustedProbability: clamp(toNumber(merged.minCostAdjustedProbability, 0.56), 0.01, 0.99),
    costProbabilityBuffer: Math.max(0, toNumber(merged.costProbabilityBuffer, 0.04)),
    exitProbabilityFloor: clamp(toNumber(merged.exitProbabilityFloor, 0.5), 0.01, 0.99),
    exitProbabilityEdge: Math.max(0, toNumber(merged.exitProbabilityEdge, 0.12)),
    atrPeriod: Math.max(2, toInteger(merged.atrPeriod, 14)),
    shortAtrPeriod: Math.max(2, toInteger(merged.shortAtrPeriod, 5)),
    longAtrPeriod: Math.max(3, toInteger(merged.longAtrPeriod, 30)),
    minAtr: Math.max(0, toNumber(merged.minAtr, 0.8)),
    minAtrToTpRatio: Math.max(0, toNumber(merged.minAtrToTpRatio, 0.25)),
    maxAtrToTpRatio: Math.max(0.01, toNumber(merged.maxAtrToTpRatio, 1.65)),
    maxAtrSpikeRatio: Math.max(1, toNumber(merged.maxAtrSpikeRatio, 2.2)),
    trendFastEmaPeriod: Math.max(2, toInteger(merged.trendFastEmaPeriod, 20)),
    trendSlowEmaPeriod: Math.max(3, toInteger(merged.trendSlowEmaPeriod, 50)),
    trendSlopeLookbackBars: Math.max(1, toInteger(merged.trendSlopeLookbackBars, 5)),
    strongTrendSeparationAtr: Math.max(0, toNumber(merged.strongTrendSeparationAtr, 0.8)),
    liquidityLookbackBars: Math.max(5, toInteger(merged.liquidityLookbackBars, 90)),
    swingLookbackBars: Math.max(2, toInteger(merged.swingLookbackBars, 12)),
    sweepLookbackBars: Math.max(1, toInteger(merged.sweepLookbackBars, 4)),
    reclaimMaxBars: Math.max(1, toInteger(merged.reclaimMaxBars, 3)),
    sweepToleranceAtr: Math.max(0, toNumber(merged.sweepToleranceAtr, 0.06)),
    liquidityProximityAtr: Math.max(0, toNumber(merged.liquidityProximityAtr, 0.35)),
    postSweepMaxDistanceAtr: Math.max(0, toNumber(merged.postSweepMaxDistanceAtr, 1.3)),
    roundNumberStepUsd: Math.max(0.0001, toNumber(merged.roundNumberStepUsd, 5)),
    roundNumberToleranceAtr: Math.max(0, toNumber(merged.roundNumberToleranceAtr, 0.16)),
    asiaStartUtcHour: clamp(toInteger(merged.asiaStartUtcHour, 0), 0, 23),
    asiaEndUtcHour: clamp(toInteger(merged.asiaEndUtcHour, 7), 0, 23),
    londonStartUtcHour: clamp(toInteger(merged.londonStartUtcHour, 7), 0, 23),
    londonEndUtcHour: clamp(toInteger(merged.londonEndUtcHour, 12), 0, 23),
    entrySessionRangesUtc: merged.entrySessionRangesUtc,
    entryDayHourSideRulesUtc: normalizeDayHourSideRules(merged.entryDayHourSideRulesUtc),
    spreadMaxPoints: Math.max(0, toNumber(merged.spreadMaxPoints, 45)),
    spreadPointSize: Math.max(0.00001, toNumber(merged.spreadPointSize, 0.01)),
    spreadAtrMaxRatio: Math.max(0, toNumber(merged.spreadAtrMaxRatio, 0.12)),
    spreadAverageLookbackBars: Math.max(1, toInteger(merged.spreadAverageLookbackBars, 30)),
    maxSpreadAverageMultiple: Math.max(1, toNumber(merged.maxSpreadAverageMultiple, 1.5)),
    minDirectionalCloseRatio: clamp(toNumber(merged.minDirectionalCloseRatio, 0.58), 0, 1),
    minReversalBodyToRangeRatio: clamp(toNumber(merged.minReversalBodyToRangeRatio, 0.25), 0, 1),
    minRejectionWickRatio: clamp(toNumber(merged.minRejectionWickRatio, 0.28), 0, 1),
    maxBarsInTrade: Math.max(1, toInteger(merged.maxBarsInTrade, 45)),
    maxMinutesInTrade: Math.max(1, toInteger(merged.maxMinutesInTrade, 45)),
    breakevenAtTpProgress: clamp(toNumber(merged.breakevenAtTpProgress, 0.65), 0.01, 1),
    cooldownBarsAfterAnyExit: Math.max(0, toInteger(merged.cooldownBarsAfterAnyExit, 5)),
    cooldownBarsAfterSL: Math.max(0, toInteger(merged.cooldownBarsAfterSL, 15)),
    maxDailyTrades: Math.max(0, toInteger(merged.maxDailyTrades, 6)),
    maxDailyLosses: Math.max(0, toInteger(merged.maxDailyLosses, 2)),
    maxConsecutiveLosses: Math.max(0, toInteger(merged.maxConsecutiveLosses, 2)),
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

function getUtcHour(context = {}, currentBar = {}) {
  const explicit = Number(context.currentUtcHour);
  if (Number.isInteger(explicit) && explicit >= 0 && explicit <= 23) return explicit;
  const epoch = toEpoch(getCandleTime(currentBar));
  return epoch == null ? null : new Date(epoch).getUTCHours();
}

function getUtcDay(context = {}, currentBar = {}) {
  const explicit = Number(context.currentUtcDay);
  if (Number.isInteger(explicit) && explicit >= 0 && explicit <= 6) return explicit;
  const epoch = toEpoch(getCandleTime(currentBar));
  return epoch == null ? null : new Date(epoch).getUTCDay();
}

function normalizeSide(value) {
  const side = String(value || '').trim().toUpperCase();
  return side === 'BUY' || side === 'SELL' ? side : null;
}

function normalizeDayHourSideRules(value) {
  if (!Array.isArray(value)) return [];
  return value
    .map((rule) => {
      if (typeof rule === 'string') {
        const [dayPart, hourPart, sidePart] = rule.trim().split(/[_:\s-]+/);
        const day = toInteger(dayPart, null);
        const hour = toInteger(hourPart, null);
        const side = normalizeSide(sidePart);
        if (!Number.isInteger(day) || !Number.isInteger(hour) || !side) return null;
        return { day: clamp(day, 0, 6), hour: clamp(hour, 0, 23), side };
      }
      if (Array.isArray(rule) && rule.length >= 3) {
        const day = toInteger(rule[0], null);
        const hour = toInteger(rule[1], null);
        const side = normalizeSide(rule[2]);
        if (!Number.isInteger(day) || !Number.isInteger(hour) || !side) return null;
        return { day: clamp(day, 0, 6), hour: clamp(hour, 0, 23), side };
      }
      if (rule && typeof rule === 'object') {
        const day = toInteger(rule.day ?? rule.dayOfWeek ?? rule.utcDay, null);
        const hour = toInteger(rule.hour ?? rule.utcHour, null);
        const side = normalizeSide(rule.side);
        if (!Number.isInteger(day) || !Number.isInteger(hour) || !side) return null;
        return { day: clamp(day, 0, 6), hour: clamp(hour, 0, 23), side };
      }
      return null;
    })
    .filter(Boolean);
}

function isDayHourSideAllowed({ context = {}, currentBar = {}, side, session = {}, parameters = {} } = {}) {
  const rules = Array.isArray(parameters.entryDayHourSideRulesUtc)
    ? parameters.entryDayHourSideRulesUtc
    : [];
  if (rules.length === 0) return true;
  const currentUtcDay = getUtcDay(context, currentBar);
  const currentUtcHour = Number.isInteger(session.currentUtcHour)
    ? session.currentUtcHour
    : getUtcHour(context, currentBar);
  const normalizedSide = normalizeSide(side);
  if (!Number.isInteger(currentUtcDay) || !Number.isInteger(currentUtcHour) || !normalizedSide) return false;
  return rules.some((rule) => (
    rule.day === currentUtcDay
    && rule.hour === currentUtcHour
    && rule.side === normalizedSide
  ));
}

function passesDayHourSideFallback({ candidate = {}, context = {}, currentBar = {}, session = {}, parameters = {} } = {}) {
  if (!parameters.entryDayHourSideFallbackEnabled) return false;
  const assessment = candidate.assessment || {};
  const volatility = assessment.volatility || {};
  const sweep = assessment.sweep || {};
  const currentUtcHour = Number.isInteger(session.currentUtcHour)
    ? session.currentUtcHour
    : getUtcHour(context, currentBar);
  if (!Number.isInteger(currentUtcHour)) return false;

  const ranges = parseSessionRanges(parameters.entryDayHourSideFallbackSessionRangesUtc);
  if (ranges.length > 0 && !ranges.some((range) => isHourInRange(currentUtcHour, range))) {
    return false;
  }
  if (assessment.probability < parameters.entryDayHourSideFallbackMinProbability) return false;
  if (candidate.probabilityEdge < parameters.entryDayHourSideFallbackMinProbabilityEdge) return false;
  if (
    parameters.entryDayHourSideFallbackMaxAtrToTpRatio != null
    && !(Number(volatility.atrToTpRatio) <= parameters.entryDayHourSideFallbackMaxAtrToTpRatio)
  ) {
    return false;
  }
  if (
    parameters.entryDayHourSideFallbackMaxSweepBarsSince != null
    && !(Number(sweep.barsSinceSweep) <= parameters.entryDayHourSideFallbackMaxSweepBarsSince)
  ) {
    return false;
  }
  if (
    parameters.entryDayHourSideFallbackMaxPostSweepDistanceAtr != null
    && !(Number(sweep.postSweepDistanceAtr) <= parameters.entryDayHourSideFallbackMaxPostSweepDistanceAtr)
  ) {
    return false;
  }
  return true;
}

function passesEntryMetadataFilters(candidate = {}, parameters = {}) {
  const assessment = candidate.assessment || {};
  const volatility = assessment.volatility || {};
  const sweep = assessment.sweep || {};
  if (candidate.probabilityEdge < parameters.entryMinProbabilityEdge) return false;
  if (
    parameters.entryMaxAtrToTpRatio != null
    && !(Number(volatility.atrToTpRatio) <= parameters.entryMaxAtrToTpRatio)
  ) {
    return false;
  }
  if (
    parameters.entryMaxSweepBarsSince != null
    && !(Number(sweep.barsSinceSweep) <= parameters.entryMaxSweepBarsSince)
  ) {
    return false;
  }
  if (
    parameters.entryMaxPostSweepDistanceAtr != null
    && !(Number(sweep.postSweepDistanceAtr) <= parameters.entryMaxPostSweepDistanceAtr)
  ) {
    return false;
  }
  return true;
}

function parseSessionRanges(value) {
  if (!Array.isArray(value)) return [];
  return value
    .map((range) => {
      if (!Array.isArray(range) || range.length < 2) return null;
      const start = toInteger(range[0], null);
      const end = toInteger(range[1], null);
      if (!Number.isInteger(start) || !Number.isInteger(end)) return null;
      return [clamp(start, 0, 23), clamp(end, 0, 24)];
    })
    .filter(Boolean);
}

function isHourInRange(hour, range) {
  if (!Number.isInteger(hour) || !Array.isArray(range)) return false;
  const [start, end] = range;
  if (start === end) return true;
  if (start < end) return hour >= start && hour < end;
  return hour >= start || hour < end;
}

function isWithinEntrySession(context = {}, currentBar = {}, parameters = {}) {
  const ranges = parseSessionRanges(parameters.entrySessionRangesUtc);
  if (ranges.length === 0) return { passed: true, currentUtcHour: getUtcHour(context, currentBar), ranges };
  const currentUtcHour = getUtcHour(context, currentBar);
  if (!Number.isInteger(currentUtcHour)) {
    return {
      passed: !parameters.rejectIfSessionUnavailable,
      currentUtcHour: null,
      ranges,
      reasonCode: 'SESSION_TIME_UNAVAILABLE',
    };
  }
  return {
    passed: ranges.some((range) => isHourInRange(currentUtcHour, range)),
    currentUtcHour,
    ranges,
    reasonCode: ranges.some((range) => isHourInRange(currentUtcHour, range)) ? null : 'UTC_SESSION_FILTERED',
  };
}

function getClose(candle = {}) {
  return toNumber(candle.close, null);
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

function normalizeSymbol(symbol) {
  return String(symbol || '').trim().toUpperCase();
}

function isXauusdSymbol(symbol) {
  const normalized = normalizeSymbol(symbol);
  return normalized === 'XAUUSD' || /^XAUUSD[A-Z0-9._-]*$/.test(normalized);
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

function calculateSimpleAtr(candles = [], period = 14) {
  const source = Array.isArray(candles) ? candles.slice(-Math.max(2, period + 1)) : [];
  if (source.length < period + 1) return null;
  const ranges = [];
  for (let index = 1; index < source.length; index += 1) {
    const current = source[index] || {};
    const previous = source[index - 1] || {};
    const high = getHigh(current);
    const low = getLow(current);
    const previousClose = getClose(previous);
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
  const upperWick = high - Math.max(open, close);
  const lowerWick = Math.min(open, close) - low;
  return {
    range,
    body,
    bodyToRangeRatio: body / range,
    upperWickRatio: upperWick / range,
    lowerWickRatio: lowerWick / range,
    closeLocation: (close - low) / range,
    direction: close > open ? 'BULL' : close < open ? 'BEAR' : 'NEUTRAL',
  };
}

function calculateDirectionalCloseRatio(candles = [], side = 'BUY', lookback = 8) {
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
  if (!parameters.useSpreadFilter) {
    return {
      passed: true,
      score: 0.02,
      spread: null,
      spreadPoints: null,
      spreadAtr: null,
      averageSpreadPoints: null,
      spreadAverageMultiple: null,
      reasonCode: null,
    };
  }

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

  if (!Number.isFinite(spread) && !Number.isFinite(spreadPoints)) {
    return {
      passed: !parameters.rejectIfSpreadUnavailable,
      score: parameters.rejectIfSpreadUnavailable ? 0 : 0.01,
      spread: null,
      spreadPoints: null,
      spreadAtr: null,
      averageSpreadPoints,
      spreadAverageMultiple,
      reasonCode: parameters.rejectIfSpreadUnavailable ? 'SPREAD_UNAVAILABLE' : null,
      spreadUnavailable: true,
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

  const score = Number.isFinite(spreadAtr) && spreadAtr <= parameters.spreadAtrMaxRatio * 0.5 ? 0.03 : 0.02;
  return {
    passed: true,
    score,
    spread,
    spreadPoints,
    spreadAtr,
    averageSpreadPoints,
    spreadAverageMultiple,
    reasonCode: null,
  };
}

function getUtcDayKey(candle = {}) {
  const epoch = toEpoch(getCandleTime(candle));
  if (epoch == null) return null;
  return new Date(epoch).toISOString().slice(0, 10);
}

function getPriorDayRange(candles = [], index = 0) {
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

function getCurrentDaySessionRange(candles = [], index = 0, startHour = 0, endHour = 7) {
  const currentDay = getUtcDayKey(candles[index] || {});
  if (!currentDay) return { high: null, low: null };
  const source = candles.slice(0, index + 1).filter((candle) => {
    if (getUtcDayKey(candle) !== currentDay) return false;
    const epoch = toEpoch(getCandleTime(candle));
    if (epoch == null) return false;
    const hour = new Date(epoch).getUTCHours();
    return isHourInRange(hour, [startHour, endHour]);
  });
  return calculateRange(source);
}

function buildRoundNumberLevels(close, parameters = {}) {
  if (!Number.isFinite(close) || parameters.roundNumberStepUsd <= 0) return [];
  const step = parameters.roundNumberStepUsd;
  const lower = Math.floor(close / step) * step;
  const upper = Math.ceil(close / step) * step;
  const levels = [];
  if (Number.isFinite(lower)) levels.push({ type: 'ROUND_NUMBER_LOW', side: 'LOW', price: lower, quality: 0.02 });
  if (Number.isFinite(upper) && upper !== lower) levels.push({ type: 'ROUND_NUMBER_HIGH', side: 'HIGH', price: upper, quality: 0.02 });
  return levels;
}

function pushLevel(levels, type, side, price, quality) {
  if (!Number.isFinite(price)) return;
  levels.push({ type, side, price, quality });
}

function buildLiquidityLevels(candles = [], index = 0, parameters = {}) {
  const currentBar = candles[index] || {};
  const close = getClose(currentBar);
  const lookbackStart = Math.max(0, index - parameters.liquidityLookbackBars);
  const recent = candles.slice(lookbackStart, index);
  const swingSource = recent.slice(-parameters.swingLookbackBars);
  const recentRange = calculateRange(recent);
  const swingRange = calculateRange(swingSource);
  const priorDayRange = getPriorDayRange(candles, index);
  const asiaRange = getCurrentDaySessionRange(candles, index, parameters.asiaStartUtcHour, parameters.asiaEndUtcHour);
  const londonRange = getCurrentDaySessionRange(candles, index, parameters.londonStartUtcHour, parameters.londonEndUtcHour);
  const levels = [];

  pushLevel(levels, 'PRIOR_DAY_LOW', 'LOW', priorDayRange.low, 0.06);
  pushLevel(levels, 'PRIOR_DAY_HIGH', 'HIGH', priorDayRange.high, 0.06);
  pushLevel(levels, 'ASIA_LOW', 'LOW', asiaRange.low, 0.05);
  pushLevel(levels, 'ASIA_HIGH', 'HIGH', asiaRange.high, 0.05);
  pushLevel(levels, 'LONDON_LOW', 'LOW', londonRange.low, 0.04);
  pushLevel(levels, 'LONDON_HIGH', 'HIGH', londonRange.high, 0.04);
  pushLevel(levels, 'RECENT_SWING_LOW', 'LOW', swingRange.low, 0.04);
  pushLevel(levels, 'RECENT_SWING_HIGH', 'HIGH', swingRange.high, 0.04);
  pushLevel(levels, 'RECENT_RANGE_LOW', 'LOW', recentRange.low, 0.03);
  pushLevel(levels, 'RECENT_RANGE_HIGH', 'HIGH', recentRange.high, 0.03);
  buildRoundNumberLevels(close, parameters).forEach((level) => levels.push(level));

  const deduped = [];
  levels.forEach((level) => {
    const existing = deduped.find((item) => item.side === level.side && Math.abs(item.price - level.price) < 0.0001);
    if (existing) {
      existing.type = `${existing.type}+${level.type}`;
      existing.quality = Math.max(existing.quality, level.quality);
      return;
    }
    deduped.push(level);
  });
  return deduped;
}

function detectLiquiditySweep({ side, candles, index, levels, atr, parameters }) {
  const currentBar = candles[index] || {};
  const close = getClose(currentBar);
  const open = getOpen(currentBar);
  if (!Number.isFinite(close) || !Number.isFinite(atr) || atr <= 0) {
    return {
      passed: false,
      reasonCode: 'SWEEP_DATA_UNAVAILABLE',
      score: -0.05,
      level: null,
    };
  }

  const relevantSide = side === 'BUY' ? 'LOW' : 'HIGH';
  const tolerance = atr * parameters.sweepToleranceAtr;
  const maxDistance = atr * parameters.postSweepMaxDistanceAtr;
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
      const swept = side === 'BUY'
        ? low <= level.price - tolerance || (low <= level.price && barClose >= level.price)
        : high >= level.price + tolerance || (high >= level.price && barClose <= level.price);
      if (!swept) return;
      const barsSinceSweep = index - absoluteIndex;
      const reclaimed = side === 'BUY'
        ? close > level.price && barsSinceSweep <= parameters.reclaimMaxBars
        : close < level.price && barsSinceSweep <= parameters.reclaimMaxBars;
      if (!reclaimed) return;
      const postSweepDistance = side === 'BUY' ? close - level.price : level.price - close;
      if (postSweepDistance < 0 || postSweepDistance > maxDistance) return;
      const directionalClose = side === 'BUY' ? close >= open : close <= open;
      const recencyScore = Math.max(0, parameters.reclaimMaxBars - barsSinceSweep + 1) * 0.01;
      const score = 0.14 + level.quality + recencyScore + (directionalClose ? 0.02 : 0);
      const candidate = {
        passed: true,
        reasonCode: null,
        score,
        level,
        sweptBarIndex: absoluteIndex,
        barsSinceSweep,
        postSweepDistance,
        postSweepDistanceAtr: postSweepDistance / atr,
        directionalClose,
      };
      if (!best || candidate.score > best.score) best = candidate;
    });
  });

  if (best) return best;
  const nearest = candidates
    .map((level) => ({
      ...level,
      distance: side === 'BUY' ? close - level.price : level.price - close,
    }))
    .filter((level) => Number.isFinite(level.distance))
    .sort((left, right) => Math.abs(left.distance) - Math.abs(right.distance))[0] || null;

  return {
    passed: false,
    reasonCode: 'NO_LIQUIDITY_SWEEP_RECLAIM',
    score: -0.06,
    level: nearest,
  };
}

function classifyTrend({ candles, index, atr, parameters }) {
  const source = Array.isArray(candles) ? candles.slice(0, index + 1) : [];
  const closes = source.map(getClose);
  const fastSeries = calculateEmaSeries(closes, parameters.trendFastEmaPeriod);
  const slowSeries = calculateEmaSeries(closes, parameters.trendSlowEmaPeriod);
  const lastIndex = source.length - 1;
  const fast = fastSeries[lastIndex];
  const slow = slowSeries[lastIndex];
  const close = getClose(source[lastIndex] || {});
  const slopeIndex = Math.max(0, lastIndex - parameters.trendSlopeLookbackBars);
  const fastPrior = fastSeries[slopeIndex];
  const slope = Number.isFinite(fast) && Number.isFinite(fastPrior) ? fast - fastPrior : null;
  const separationAtr = Number.isFinite(fast) && Number.isFinite(slow) && Number.isFinite(atr) && atr > 0
    ? Math.abs(fast - slow) / atr
    : null;
  let bias = 'NEUTRAL';
  if ([close, fast, slow].every(Number.isFinite)) {
    if (close > fast && fast > slow) bias = 'BULL';
    if (close < fast && fast < slow) bias = 'BEAR';
  }
  const strong = Number.isFinite(separationAtr)
    && separationAtr >= parameters.strongTrendSeparationAtr
    && ((bias === 'BULL' && slope > 0) || (bias === 'BEAR' && slope < 0));
  return { bias, strong, fast, slow, slope, separationAtr, close };
}

function evaluateStructure({ side, setupCandles, higherCandles, setupIndex, higherIndex, atr, parameters }) {
  const setupTrend = classifyTrend({ candles: setupCandles, index: setupIndex, atr, parameters });
  const higherTrend = classifyTrend({ candles: higherCandles, index: higherIndex, atr, parameters });
  const desired = side === 'BUY' ? 'BULL' : 'BEAR';
  const opposite = side === 'BUY' ? 'BEAR' : 'BULL';
  const setupAligned = setupTrend.bias === desired;
  const higherAligned = higherTrend.bias === desired;
  const setupOpposite = setupTrend.bias === opposite;
  const higherOpposite = higherTrend.bias === opposite;
  const strongReverse = parameters.blockStrongReverseTrend
    && ((setupOpposite && setupTrend.strong) || (higherOpposite && higherTrend.strong));
  const score = (higherAligned ? 0.05 : higherOpposite ? -0.04 : 0.01)
    + (setupAligned ? 0.04 : setupOpposite ? -0.03 : 0.01);
  return {
    passed: !strongReverse,
    score,
    reasonCode: strongReverse ? 'STRONG_REVERSE_TREND_BLOCK' : null,
    setupTrend,
    higherTrend,
    setupAligned,
    higherAligned,
    strongReverse,
  };
}

function evaluateMicroEntry({ side, candles, index, parameters }) {
  const currentBar = candles[index] || {};
  const shape = calculateCandleShape(currentBar);
  const directionalCloseRatio = calculateDirectionalCloseRatio(candles.slice(0, index + 1), side, 8);
  const directionPassed = side === 'BUY' ? shape.direction === 'BULL' : shape.direction === 'BEAR';
  const bodyPassed = Number.isFinite(shape.bodyToRangeRatio)
    && shape.bodyToRangeRatio >= parameters.minReversalBodyToRangeRatio;
  const wickPassed = side === 'BUY'
    ? Number.isFinite(shape.lowerWickRatio) && shape.lowerWickRatio >= parameters.minRejectionWickRatio
    : Number.isFinite(shape.upperWickRatio) && shape.upperWickRatio >= parameters.minRejectionWickRatio;
  const closeLocationPassed = side === 'BUY'
    ? Number.isFinite(shape.closeLocation) && shape.closeLocation >= 0.55
    : Number.isFinite(shape.closeLocation) && shape.closeLocation <= 0.45;
  const directionalRatioPassed = !Number.isFinite(directionalCloseRatio)
    || directionalCloseRatio >= parameters.minDirectionalCloseRatio;
  const passed = directionPassed && (bodyPassed || wickPassed || closeLocationPassed);
  const score = (directionPassed ? 0.03 : -0.02)
    + (bodyPassed ? 0.02 : 0)
    + (wickPassed ? 0.03 : 0)
    + (closeLocationPassed ? 0.02 : 0)
    + (directionalRatioPassed ? 0.015 : -0.015);
  return {
    passed,
    score,
    reasonCode: passed ? null : 'ENTRY_REVERSAL_CONFIRMATION_WEAK',
    shape,
    directionalCloseRatio,
    directionPassed,
    bodyPassed,
    wickPassed,
    closeLocationPassed,
    directionalRatioPassed,
  };
}

function evaluateVolatility({ atr, longAtr, shortAtr, parameters }) {
  const atrToTpRatio = Number.isFinite(atr) && parameters.tpUsd > 0 ? atr / parameters.tpUsd : null;
  const atrSpikeRatio = Number.isFinite(shortAtr) && Number.isFinite(longAtr) && longAtr > 0 ? shortAtr / longAtr : null;
  if (!Number.isFinite(atr) || atr <= 0 || atr < parameters.minAtr) {
    return {
      passed: false,
      reasonCode: 'ATR_TOO_LOW',
      score: -0.08,
      atr,
      longAtr,
      shortAtr,
      atrToTpRatio,
      atrSpikeRatio,
    };
  }
  if (Number.isFinite(atrToTpRatio) && atrToTpRatio < parameters.minAtrToTpRatio) {
    return {
      passed: false,
      reasonCode: 'ATR_TOO_SMALL_FOR_TARGET',
      score: -0.06,
      atr,
      longAtr,
      shortAtr,
      atrToTpRatio,
      atrSpikeRatio,
    };
  }
  if (Number.isFinite(atrToTpRatio) && atrToTpRatio > parameters.maxAtrToTpRatio) {
    return {
      passed: false,
      reasonCode: 'ATR_TOO_LARGE_FOR_SCALP_TARGET',
      score: -0.08,
      atr,
      longAtr,
      shortAtr,
      atrToTpRatio,
      atrSpikeRatio,
    };
  }
  if (Number.isFinite(atrSpikeRatio) && atrSpikeRatio > parameters.maxAtrSpikeRatio) {
    return {
      passed: false,
      reasonCode: 'ATR_SPIKE_AVOID_CHASING',
      score: -0.08,
      atr,
      longAtr,
      shortAtr,
      atrToTpRatio,
      atrSpikeRatio,
    };
  }
  const score = 0.03
    + (Number.isFinite(atrToTpRatio) && atrToTpRatio >= 0.4 && atrToTpRatio <= 1.2 ? 0.02 : 0)
    + (Number.isFinite(atrSpikeRatio) && atrSpikeRatio <= 1.4 ? 0.015 : 0);
  return {
    passed: true,
    reasonCode: null,
    score,
    atr,
    longAtr,
    shortAtr,
    atrToTpRatio,
    atrSpikeRatio,
  };
}

function calculateCostAdjustedMinProbability(parameters = {}, spreadInfo = {}) {
  const spreadCost = Math.max(0, toNumber(spreadInfo.spread, 0));
  const rawBreakeven = (parameters.slUsd + spreadCost) / Math.max(0.0001, parameters.tpUsd + parameters.slUsd);
  return clamp(Math.max(
    parameters.minCostAdjustedProbability,
    rawBreakeven + parameters.costProbabilityBuffer
  ), 0.01, 0.99);
}

function evaluateSideProbability({
  side,
  entryCandles,
  setupCandles,
  higherCandles,
  entryIndex,
  setupIndex,
  higherIndex,
  levels,
  atr,
  longAtr,
  shortAtr,
  session,
  spreadInfo,
  parameters,
}) {
  const sweep = detectLiquiditySweep({ side, candles: entryCandles, index: entryIndex, levels, atr, parameters });
  const structure = evaluateStructure({ side, setupCandles, higherCandles, setupIndex, higherIndex, atr, parameters });
  const micro = evaluateMicroEntry({ side, candles: entryCandles, index: entryIndex, parameters });
  const volatility = evaluateVolatility({ atr, longAtr, shortAtr, parameters });
  let probability = 0.45;
  probability += sweep.score;
  probability += structure.score;
  probability += micro.score;
  probability += volatility.score;
  probability += session.passed ? 0.02 : -0.06;
  probability += spreadInfo.score || 0;
  if (!sweep.passed) probability -= 0.03;
  if (!structure.passed) probability -= 0.08;
  if (!micro.passed) probability -= 0.03;
  if (!volatility.passed) probability -= 0.08;
  if (!spreadInfo.passed) probability -= 0.08;
  const clampedProbability = round(clamp(probability, 0.05, 0.9), 4);
  const scoreBreakdown = {
    base: 0.45,
    liquiditySweep: round(sweep.score, 4),
    structure: round(structure.score, 4),
    microEntry: round(micro.score, 4),
    volatility: round(volatility.score, 4),
    session: session.passed ? 0.02 : -0.06,
    cost: round(spreadInfo.score || 0, 4),
  };
  return {
    side,
    probability: clampedProbability,
    passedCore: sweep.passed && structure.passed && micro.passed && volatility.passed && session.passed && spreadInfo.passed,
    sweep,
    structure,
    micro,
    volatility,
    scoreBreakdown,
  };
}

function getConsecutiveLosses(closedTrades = []) {
  let count = 0;
  for (let index = closedTrades.length - 1; index >= 0; index -= 1) {
    const pnl = toNumber(closedTrades[index].pnl, 0);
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
    return { blocked: true, reasonCode: 'COOLDOWN_AFTER_SL_ACTIVE', reason: 'Cooldown active after SL' };
  }

  const todayTrades = Array.isArray(context.todayTrades) ? context.todayTrades : [];
  if (parameters.maxDailyTrades > 0 && todayTrades.length >= parameters.maxDailyTrades) {
    return { blocked: true, reasonCode: 'MAX_DAILY_TRADES_REACHED', reason: 'Max daily trades reached' };
  }

  const todayClosedTrades = Array.isArray(context.todayClosedTrades) ? context.todayClosedTrades : [];
  const todayLosses = todayClosedTrades.filter((trade) => toNumber(trade.pnl, 0) < 0).length;
  if (parameters.maxDailyLosses > 0 && todayLosses >= parameters.maxDailyLosses) {
    return { blocked: true, reasonCode: 'DAILY_LOSS_LIMIT_REACHED', reason: 'Max daily losses reached' };
  }

  const consecutiveLosses = getConsecutiveLosses(todayClosedTrades);
  if (parameters.maxConsecutiveLosses > 0 && consecutiveLosses >= parameters.maxConsecutiveLosses) {
    return { blocked: true, reasonCode: 'CONSECUTIVE_LOSS_GUARD_ACTIVE', reason: 'Max consecutive losses reached' };
  }

  return { blocked: false, todayTradeCount: todayTrades.length, todayLosses, consecutiveLosses };
}

function getOpenPositionSide(openPosition = {}) {
  const raw = openPosition.side || openPosition.signal || openPosition.type || openPosition.direction || '';
  const normalized = String(raw).trim().toUpperCase();
  if (normalized === 'BUY' || normalized === 'LONG') return 'BUY';
  if (normalized === 'SELL' || normalized === 'SHORT') return 'SELL';
  return null;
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
      reason: 'XAUUSD liquidity probability scalp max bars in trade reached',
      metadata: {
        source: 'symbolCustom',
        symbolCustomName: XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1,
        logicName: XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1,
        setupType: 'xauusd_liquidity_probability_scalp',
        exitRule: 'MAX_BARS_IN_TRADE',
      },
    };
  }
  const currentEpoch = toEpoch(getCandleTime(context.currentBar || {}));
  const entryEpoch = toEpoch(openPosition.entryTime || openPosition.openTime || openPosition.createdAt);
  if (currentEpoch != null && entryEpoch != null) {
    const holdingMinutes = (currentEpoch - entryEpoch) / (60 * 1000);
    if (holdingMinutes >= parameters.maxMinutesInTrade) {
      return {
        signal: 'CLOSE',
        status: 'TRIGGERED',
        reason: 'XAUUSD liquidity probability scalp max minutes in trade reached',
        metadata: {
          source: 'symbolCustom',
          symbolCustomName: XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1,
          logicName: XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1,
          setupType: 'xauusd_liquidity_probability_scalp',
          exitRule: 'MAX_MINUTES_IN_TRADE',
          holdingMinutes: round(holdingMinutes, 2),
        },
      };
    }
  }
  return null;
}

function buildNoSignal({ reasonCode, reason, status = 'FILTERED', side = null, debug = {}, parameters = {} }) {
  const metadata = {
    source: 'symbolCustom',
    symbolCustomName: XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1,
    logicName: XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1,
    strategyType: 'SymbolCustom',
    setupType: 'xauusd_liquidity_probability_scalp',
    module: 'LIQUIDITY_PROBABILITY_SCALP',
    candidatePreset: CANDIDATE_PRESET,
    hasSignal: false,
    side,
    reasonCode,
    filterReason: reason,
    buyProbability: debug.buyProbability,
    sellProbability: debug.sellProbability,
    noTradeProbability: debug.noTradeProbability,
    costAdjustedMinProbability: debug.costAdjustedMinProbability,
    probabilityEdge: debug.probabilityEdge,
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

function buildExitPlan({ atr, parameters }) {
  const breakevenTriggerAtr = Number.isFinite(atr) && atr > 0
    ? Math.max(0.1, (parameters.tpUsd * parameters.breakevenAtTpProgress) / atr)
    : 1;
  return {
    breakeven: {
      enabled: true,
      triggerAtrMultiple: round(breakevenTriggerAtr, 4),
      includeSpreadCompensation: true,
      extraBufferPips: 0,
    },
    trailing: {
      enabled: false,
      startAtrMultiple: null,
      distanceAtrMultiple: null,
      mode: 'none',
    },
    partials: [],
    timeExit: {
      maxHoldMinutes: parameters.maxMinutesInTrade,
      reason: 'XAUUSD_LIQUIDITY_PROBABILITY_TIME_EXIT',
    },
    adaptiveEvaluator: null,
  };
}

function buildSignal({
  side,
  currentBar,
  atr,
  parameters,
  buyAssessment,
  sellAssessment,
  costAdjustedMinProbability,
  spreadInfo,
  session,
  levels,
  debug,
}) {
  const entry = getClose(currentBar);
  if (!Number.isFinite(entry)) {
    return buildNoSignal({
      reasonCode: 'ENTRY_PRICE_UNAVAILABLE',
      reason: 'Current close is unavailable for XAUUSD liquidity probability scalp',
      side,
      parameters,
      debug,
    });
  }
  const slDistance = parameters.slUsd;
  const tpDistance = parameters.tpUsd;
  const sl = side === 'BUY' ? entry - slDistance : entry + slDistance;
  const tp = side === 'BUY' ? entry + tpDistance : entry - tpDistance;
  const riskReward = tpDistance / slDistance;
  const sideAssessment = side === 'BUY' ? buyAssessment : sellAssessment;
  const oppositeAssessment = side === 'BUY' ? sellAssessment : buyAssessment;
  const confidence = sideAssessment.probability;
  const probabilityEdge = round(sideAssessment.probability - oppositeAssessment.probability, 4);
  const noTradeProbability = round(clamp(1 - Math.max(buyAssessment.probability, sellAssessment.probability), 0, 1), 4);
  const exitPlan = buildExitPlan({ atr, parameters });
  const pattern = side === 'BUY'
    ? 'LIQUIDITY_LOW_SWEEP_RECLAIM'
    : 'LIQUIDITY_HIGH_SWEEP_REJECT';
  const reason = side === 'BUY'
    ? 'XAUUSD low-side liquidity sweep reclaimed with cost-adjusted BUY probability edge'
    : 'XAUUSD high-side liquidity sweep rejected with cost-adjusted SELL probability edge';
  const metadata = {
    source: 'symbolCustom',
    symbolCustomName: XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1,
    logicName: XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1,
    strategyType: 'SymbolCustom',
    setupType: 'xauusd_liquidity_probability_scalp',
    module: 'LIQUIDITY_PROBABILITY_SCALP',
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
    slDistance,
    tpDistance,
    riskReward,
    lookaheadMinutes: parameters.lookaheadMinutes,
    confidence,
    buyProbability: buyAssessment.probability,
    sellProbability: sellAssessment.probability,
    noTradeProbability,
    probabilityEdge,
    costAdjustedMinProbability,
    pattern,
    timeframe: debug.entryTimeframe,
    setupTimeframe: debug.setupTimeframe,
    higherTimeframe: debug.higherTimeframe,
    liquiditySweep: sideAssessment.sweep,
    liquidityLevels: levels,
    probabilityBreakdown: {
      BUY: buyAssessment.scoreBreakdown,
      SELL: sellAssessment.scoreBreakdown,
    },
    atrAtEntry: atr,
    volatility: sideAssessment.volatility,
    structure: sideAssessment.structure,
    microEntry: sideAssessment.micro,
    session,
    spreadAtEntry: spreadInfo.spread,
    spreadPoints: spreadInfo.spreadPoints,
    spreadAtr: spreadInfo.spreadAtr,
    averageSpreadPoints: spreadInfo.averageSpreadPoints,
    spreadAverageMultiple: spreadInfo.spreadAverageMultiple,
    exitPlan,
    effectiveExitPlan: exitPlan,
    debug: parameters.debugSignal === false ? undefined : debug,
  };

  return {
    signal: side,
    hasSignal: true,
    side,
    status: 'TRIGGERED',
    confidence,
    rawConfidence: confidence,
    marketQualityScore: round(confidence * 100, 2),
    marketQualityThreshold: round(Math.max(
      side === 'BUY' ? parameters.minBuyProbability : parameters.minSellProbability,
      costAdjustedMinProbability
    ) * 100, 2),
    entry,
    sl,
    tp,
    stopLoss: sl,
    takeProfit: tp,
    riskReward,
    logic: XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1,
    pattern,
    timeframe: debug.entryTimeframe,
    reason,
    indicatorsSnapshot: {
      atr,
      buyProbability: buyAssessment.probability,
      sellProbability: sellAssessment.probability,
      noTradeProbability,
    },
    exitPlan,
    effectiveExitPlan: exitPlan,
    debug: parameters.debugSignal === false ? undefined : debug,
    metadata,
  };
}

class XauusdLiquidityProbabilityScalpV1 extends BaseSymbolCustom {
  constructor() {
    super({
      name: XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1,
      symbol: 'XAUUSD',
      description: 'XAUUSD liquidity sweep probability scalp with cost-adjusted BUY/SELL/NO_TRADE probabilities, fixed USD TP/SL, delayed breakeven, and strict session/spread/news guards.',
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
          reasonCode: 'SYMBOL_CUSTOM_LIVE_NOT_ALLOWED',
        };
      }
      if (!['backtest', 'paper', 'live'].includes(scope)) {
        return buildNoSignal({
          reasonCode: 'SCOPE_NOT_SUPPORTED',
          reason: 'XAUUSD liquidity probability scalp supports backtest, paper, and live scopes only',
          status: 'BLOCKED',
          parameters: { debugSignal: true },
        });
    }

    const parameters = normalizeParameters(context.parameters || {});
    if (!parameters.enabled) {
      return buildNoSignal({
        reasonCode: 'STRATEGY_DISABLED',
        reason: 'XAUUSD liquidity probability scalp parameter enabled=false',
        status: 'FILTERED',
        parameters,
      });
    }

    const symbol = context.symbol || this.symbol;
    if (!isXauusdSymbol(symbol)) {
      return buildNoSignal({
        reasonCode: 'SYMBOL_NOT_SUPPORTED',
        reason: 'XAUUSD liquidity probability scalp only supports XAUUSD symbols',
        status: 'FILTERED',
        parameters,
        debug: { symbol },
      });
    }

    const entryCandlesRaw = Array.isArray(context.candles?.entry) ? context.candles.entry : [];
    const setupCandlesRaw = Array.isArray(context.candles?.setup) && context.candles.setup.length ? context.candles.setup : entryCandlesRaw;
    const higherCandlesRaw = Array.isArray(context.candles?.higher) && context.candles.higher.length ? context.candles.higher : setupCandlesRaw;
    const entryCandles = entryCandlesRaw.length ? entryCandlesRaw : setupCandlesRaw;
    const setupCandles = setupCandlesRaw.length ? setupCandlesRaw : entryCandles;
    const higherCandles = higherCandlesRaw.length ? higherCandlesRaw : setupCandles;
    const currentBar = context.currentBar || entryCandles[entryCandles.length - 1] || {};

    const openPositionTimeExit = checkOpenPositionTimeExit({ ...context, currentBar }, parameters);
    if (openPositionTimeExit) return openPositionTimeExit;

    const minEntryBars = Math.max(
      parameters.sweepLookbackBars + 2,
      parameters.longAtrPeriod + 2,
      parameters.liquidityLookbackBars / 2
    );
    const minSetupBars = Math.max(parameters.trendSlowEmaPeriod + parameters.trendSlopeLookbackBars + 2, parameters.longAtrPeriod + 2);
    const minHigherBars = parameters.trendSlowEmaPeriod + parameters.trendSlopeLookbackBars + 2;
    if (
      !Array.isArray(entryCandles)
      || entryCandles.length < minEntryBars
      || !Array.isArray(setupCandles)
      || setupCandles.length < minSetupBars
      || !Array.isArray(higherCandles)
      || higherCandles.length < minHigherBars
    ) {
      if (context.openPosition) {
        return {
          signal: 'NONE',
          status: 'NO_SETUP',
          reason: 'Open XAUUSD liquidity probability scalp position remains managed while candle context is incomplete',
          metadata: {
            source: 'symbolCustom',
            symbolCustomName: XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1,
            logicName: XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1,
            setupType: 'xauusd_liquidity_probability_scalp',
            hasSignal: false,
          },
        };
      }
      return buildNoSignal({
        reasonCode: 'NOT_ENOUGH_CANDLES',
        reason: 'Not enough entry/setup/higher candles for XAUUSD liquidity probability scalp analysis',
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

    const session = isWithinEntrySession(context, currentBar, parameters);
    if (!session.passed && !context.openPosition) {
      return buildNoSignal({
        reasonCode: session.reasonCode || 'UTC_SESSION_FILTERED',
        reason: 'Current UTC time is outside XAUUSD liquidity probability scalp entry sessions',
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

    const entryWindow = Math.max(parameters.liquidityLookbackBars + parameters.sweepLookbackBars + 10, parameters.longAtrPeriod + 20);
    const setupWindow = Math.max(parameters.trendSlowEmaPeriod + parameters.longAtrPeriod + 30, 120);
    const higherWindow = Math.max(parameters.trendSlowEmaPeriod + parameters.trendSlopeLookbackBars + 30, 90);
    const entrySlice = entryCandles.slice(-entryWindow);
    const setupSlice = setupCandles.slice(-setupWindow);
    const higherSlice = higherCandles.slice(-higherWindow);
    const entryIndex = entrySlice.length - 1;
    const setupIndex = setupSlice.length - 1;
    const higherIndex = higherSlice.length - 1;

    const setupAtrSeries = calculateAtrSeries(setupSlice, parameters.atrPeriod);
    const longAtrSeries = calculateAtrSeries(setupSlice, parameters.longAtrPeriod);
    const atr = toNumber(setupAtrSeries[setupIndex], null);
    const longAtr = toNumber(longAtrSeries[setupIndex], null);
    const shortAtr = calculateSimpleAtr(setupSlice, parameters.shortAtrPeriod);
    const volatilityGate = evaluateVolatility({ atr, longAtr, shortAtr, parameters });
    if (!volatilityGate.passed && !context.openPosition) {
      return buildNoSignal({
        reasonCode: volatilityGate.reasonCode,
        reason: 'ATR regime is not suitable for XAUUSD liquidity probability scalp',
        status: 'FILTERED',
        parameters,
        debug: volatilityGate,
      });
    }

    const spreadInfo = resolveSpreadInfo(entrySlice, entryIndex, atr, parameters);
    if (!spreadInfo.passed && !context.openPosition) {
      return buildNoSignal({
        reasonCode: spreadInfo.reasonCode || 'SPREAD_TOO_WIDE',
        reason: 'Spread is too wide or abnormal for XAUUSD liquidity probability scalp',
        status: 'FILTERED',
        parameters,
        debug: { ...spreadInfo, atr },
      });
    }

    const levels = buildLiquidityLevels(entrySlice, entryIndex, parameters);
    const buyAssessment = evaluateSideProbability({
      side: 'BUY',
      entryCandles: entrySlice,
      setupCandles: setupSlice,
      higherCandles: higherSlice,
      entryIndex,
      setupIndex,
      higherIndex,
      levels,
      atr,
      longAtr,
      shortAtr,
      session,
      spreadInfo,
      parameters,
    });
    const sellAssessment = evaluateSideProbability({
      side: 'SELL',
      entryCandles: entrySlice,
      setupCandles: setupSlice,
      higherCandles: higherSlice,
      entryIndex,
      setupIndex,
      higherIndex,
      levels,
      atr,
      longAtr,
      shortAtr,
      session,
      spreadInfo,
      parameters,
    });
    const costAdjustedMinProbability = calculateCostAdjustedMinProbability(parameters, spreadInfo);
    const noTradeProbability = round(clamp(1 - Math.max(buyAssessment.probability, sellAssessment.probability), 0, 1), 4);

    const baseDebug = {
      scope,
      symbol,
      currentUtcHour: session.currentUtcHour,
      setupTimeframe: context.timeframes?.setupTimeframe || parameters.setupTimeframe,
      entryTimeframe: context.timeframes?.entryTimeframe || parameters.entryTimeframe,
      higherTimeframe: context.timeframes?.higherTimeframe || parameters.higherTimeframe,
      atr,
      longAtr,
      shortAtr,
      session,
      spreadInfo,
      liquidityLevels: levels,
      buyAssessment,
      sellAssessment,
      buyProbability: buyAssessment.probability,
      sellProbability: sellAssessment.probability,
      noTradeProbability,
      costAdjustedMinProbability,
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
          reason: 'XAUUSD liquidity probability scalp probability reversal exit',
          metadata: {
            source: 'symbolCustom',
            symbolCustomName: XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1,
            logicName: XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1,
            setupType: 'xauusd_liquidity_probability_scalp',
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
        reason: 'Open XAUUSD liquidity probability scalp position is managed by SL/TP, delayed breakeven, time stop, and probability reversal guard',
        status: 'NO_SETUP',
        parameters,
        debug: baseDebug,
      });
    }

    const candidates = [];
    if (parameters.enableBuy) {
      candidates.push({
        side: 'BUY',
        assessment: buyAssessment,
        opposite: sellAssessment,
        minProbability: parameters.minBuyProbability,
      });
    }
    if (parameters.enableSell) {
      candidates.push({
        side: 'SELL',
        assessment: sellAssessment,
        opposite: buyAssessment,
        minProbability: parameters.minSellProbability,
      });
    }

    const passedCandidates = candidates
      .map((candidate) => {
        const probabilityEdge = candidate.assessment.probability - candidate.opposite.probability;
        const enrichedCandidate = {
          ...candidate,
          probabilityEdge,
        };
        const dayHourSideAllowed = isDayHourSideAllowed({
          context,
          currentBar,
          side: candidate.side,
          session,
          parameters,
        });
        const dayHourSideFallbackAllowed = passesDayHourSideFallback({
          candidate: enrichedCandidate,
          context,
          currentBar,
          session,
          parameters,
        });
        const entryMetadataPassed = passesEntryMetadataFilters(enrichedCandidate, parameters);
        return {
          ...enrichedCandidate,
          dayHourSideAllowed,
          dayHourSideFallbackAllowed,
          entryMetadataPassed,
          passed: candidate.assessment.passedCore
            && candidate.assessment.probability >= candidate.minProbability
            && candidate.assessment.probability >= costAdjustedMinProbability
            && probabilityEdge >= parameters.minProbabilityEdge
            && (dayHourSideAllowed || dayHourSideFallbackAllowed)
            && entryMetadataPassed,
        };
      })
      .filter((candidate) => candidate.passed)
      .sort((left, right) => {
        if (right.assessment.probability !== left.assessment.probability) {
          return right.assessment.probability - left.assessment.probability;
        }
        return right.probabilityEdge - left.probabilityEdge;
      });

    if (!passedCandidates.length) {
      const best = candidates
        .map((candidate) => ({
          ...candidate,
          probabilityEdge: candidate.assessment.probability - candidate.opposite.probability,
        }))
        .sort((left, right) => right.assessment.probability - left.assessment.probability)[0] || null;
      return buildNoSignal({
        reasonCode: 'NO_TRADE_PROBABILITY_DOMINANT',
        reason: 'No XAUUSD side has enough sweep-confirmed, cost-adjusted probability edge over the opposite side',
        status: 'NO_SETUP',
        side: best?.side || null,
        parameters,
        debug: {
          ...baseDebug,
          probabilityEdge: round(best?.probabilityEdge, 4),
          bestSide: best?.side || null,
          requiredProbability: best?.minProbability || null,
          minProbabilityEdge: parameters.minProbabilityEdge,
          entryMinProbabilityEdge: parameters.entryMinProbabilityEdge,
          entryMaxAtrToTpRatio: parameters.entryMaxAtrToTpRatio,
          entryMaxSweepBarsSince: parameters.entryMaxSweepBarsSince,
          entryMaxPostSweepDistanceAtr: parameters.entryMaxPostSweepDistanceAtr,
          dayHourSideAllowed: best ? isDayHourSideAllowed({
            context,
            currentBar,
            side: best.side,
            session,
            parameters,
          }) : null,
          dayHourSideFallbackAllowed: best ? passesDayHourSideFallback({
            candidate: {
              ...best,
              probabilityEdge: best.probabilityEdge,
            },
            context,
            currentBar,
            session,
            parameters,
          }) : null,
          entryMetadataPassed: best ? passesEntryMetadataFilters({
            ...best,
            probabilityEdge: best.probabilityEdge,
          }, parameters) : null,
          entryDayHourSideFallbackEnabled: parameters.entryDayHourSideFallbackEnabled,
          entryDayHourSideFallbackSessionRangesUtc: parameters.entryDayHourSideFallbackSessionRangesUtc,
          entryDayHourSideRulesUtc: parameters.entryDayHourSideRulesUtc,
        },
      });
    }

    const best = passedCandidates[0];
    return buildSignal({
      side: best.side,
      currentBar,
      atr,
      parameters,
      buyAssessment,
      sellAssessment,
      costAdjustedMinProbability,
      spreadInfo,
      session,
      levels,
      debug: {
        ...baseDebug,
        selectedSide: best.side,
        probabilityEdge: round(best.probabilityEdge, 4),
        dayHourSideAllowed: best.dayHourSideAllowed,
        dayHourSideFallbackAllowed: best.dayHourSideFallbackAllowed,
        entryMetadataPassed: best.entryMetadataPassed,
      },
    });
  }
}

XauusdLiquidityProbabilityScalpV1.XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1 = XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1;
XauusdLiquidityProbabilityScalpV1.XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1_VERSION = XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1_VERSION;
XauusdLiquidityProbabilityScalpV1.CANDIDATE_PRESET = CANDIDATE_PRESET;
XauusdLiquidityProbabilityScalpV1.LIVE_BLOCKED_REASON = LIVE_BLOCKED_REASON;
XauusdLiquidityProbabilityScalpV1.DEFAULT_PARAMETER_SCHEMA = DEFAULT_PARAMETER_SCHEMA;
XauusdLiquidityProbabilityScalpV1.normalizeParameters = normalizeParameters;
XauusdLiquidityProbabilityScalpV1.calculateAtrSeries = calculateAtrSeries;
XauusdLiquidityProbabilityScalpV1.calculateEmaSeries = calculateEmaSeries;
XauusdLiquidityProbabilityScalpV1.buildLiquidityLevels = buildLiquidityLevels;
XauusdLiquidityProbabilityScalpV1.detectLiquiditySweep = detectLiquiditySweep;
XauusdLiquidityProbabilityScalpV1.evaluateSideProbability = evaluateSideProbability;
XauusdLiquidityProbabilityScalpV1.calculateCostAdjustedMinProbability = calculateCostAdjustedMinProbability;

module.exports = XauusdLiquidityProbabilityScalpV1;
module.exports.XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1 = XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1;
module.exports.XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1_VERSION = XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1_VERSION;
