const BaseSymbolCustom = require('../BaseSymbolCustom');
const PriorDayBreakout = require('./XauusdPriorDayCompressionBreakoutV1');
const SqueezeHelpers = require('./XauusdM15SqueezeExpansionV1');

const XAUUSD_PRIOR_DAY_FALSE_BREAK_FADE_V1 = 'XAUUSD_PRIOR_DAY_FALSE_BREAK_FADE_V1';
const XAUUSD_PRIOR_DAY_FALSE_BREAK_FADE_V1_VERSION = 1;
const LIVE_BLOCKED_REASON = 'XAUUSD prior-day false-break fade live analysis requires explicit engine approval';

const DEFAULT_PARAMETERS = Object.freeze({
  ...PriorDayBreakout.DEFAULT_PARAMETERS,
  logicId: XAUUSD_PRIOR_DAY_FALSE_BREAK_FADE_V1,
  enabled: false,
  maxPriorDayRangeMedianRatio: 1,
  minPriorDayRangeEntryAtr: 6,
  maxPriorDayRangeEntryAtr: 30,
  breakoutBufferAtr: 0.08,
  reclaimBufferAtr: 0.03,
  minBreakoutBodyAtr: 0.2,
  maxBodyToRange: 0.7,
  minCloseLocation: 0.58,
  minRejectionWickBodyRatio: 0.8,
  maxBreakoutRangeAtr: 3,
  minVolumeRatio: 0.8,
  minStopAtr: 0.5,
  maxStopAtr: 1.5,
  targetRewardRisk: 1.5,
  breakevenTriggerR: 0.8,
  maxBarsInTrade: 36,
  maxMinutesInTrade: 180,
  maxDailyTrades: 1,
  maxDailyLosses: 1,
  spreadAtrMaxRatio: 0.25,
});

const EXTRA_LIMITS = Object.freeze({
  reclaimBufferAtr: [0, 0.5, 0.01],
  maxBodyToRange: [0.1, 0.95, 0.05],
  minRejectionWickBodyRatio: [0, 8, 0.1],
});

function clone(value) { return value === undefined ? undefined : JSON.parse(JSON.stringify(value)); }
function number(value, fallback = null) {
  if (value === null || value === undefined || value === '') return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}
function round(value, digits = 4) { return Number.isFinite(Number(value)) ? Number(Number(value).toFixed(digits)) : null; }
function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }
function time(candle = {}) { return candle.time || candle.timestamp || candle.datetime || null; }
function epoch(candle = {}) { const value = Date.parse(time(candle)); return Number.isFinite(value) ? value : null; }
function open(candle = {}) { return number(candle.open); }
function high(candle = {}) { return number(candle.high); }
function low(candle = {}) { return number(candle.low); }
function close(candle = {}) { return number(candle.close); }
function volume(candle = {}) { return Math.max(0, number(candle.tickVolume ?? candle.tick_volume ?? candle.volume, 0)); }

function normalizeParameters(value = {}) {
  const parameters = PriorDayBreakout.normalizeParameters({ ...clone(DEFAULT_PARAMETERS), ...clone(value) });
  parameters.logicId = XAUUSD_PRIOR_DAY_FALSE_BREAK_FADE_V1;
  Object.entries(EXTRA_LIMITS).forEach(([key, [min, max]]) => {
    parameters[key] = clamp(number(value[key], DEFAULT_PARAMETERS[key]), min, max);
  });
  return parameters;
}

const DEFAULT_PARAMETER_SCHEMA = Object.freeze([
  ...PriorDayBreakout.DEFAULT_PARAMETER_SCHEMA.map((field) => field.key === 'logicId'
    ? { ...clone(field), defaultValue: XAUUSD_PRIOR_DAY_FALSE_BREAK_FADE_V1 }
    : { ...clone(field), defaultValue: clone(DEFAULT_PARAMETERS[field.key]) }),
  { key: 'reclaimBufferAtr', label: 'reclaimBufferAtr', type: 'number', defaultValue: DEFAULT_PARAMETERS.reclaimBufferAtr, min: 0, max: 0.5, step: 0.01 },
  { key: 'maxBodyToRange', label: 'maxBodyToRange', type: 'number', defaultValue: DEFAULT_PARAMETERS.maxBodyToRange, min: 0.1, max: 0.95, step: 0.05 },
  { key: 'minRejectionWickBodyRatio', label: 'minRejectionWickBodyRatio', type: 'number', defaultValue: DEFAULT_PARAMETERS.minRejectionWickBodyRatio, min: 0, max: 8, step: 0.1 },
]);

function median(values) {
  const sorted = values.filter(Number.isFinite).sort((left, right) => left - right);
  if (!sorted.length) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function hourAllowed(candle, ranges) {
  const value = epoch(candle);
  if (!Number.isFinite(value)) return false;
  const hour = new Date(value).getUTCHours();
  return ranges.some(([start, end]) => hour >= start && hour < end);
}

function spreadInfo(currentBar, currentAtr, parameters) {
  if (!parameters.useSpreadFilter) return { passed: true, spread: 0, spreadAtr: 0 };
  const explicit = number(currentBar.spreadPrice);
  const points = number(currentBar.spread ?? currentBar.spreadPoints ?? currentBar.spread_points);
  const spread = Number.isFinite(explicit) ? explicit : Number.isFinite(points) ? points * parameters.spreadPointSize : null;
  const spreadPoints = Number.isFinite(points) ? points : Number.isFinite(spread) ? spread / parameters.spreadPointSize : null;
  const spreadAtr = Number.isFinite(spread) && currentAtr > 0 ? spread / currentAtr : null;
  if (!Number.isFinite(spread)) return { passed: !parameters.rejectIfSpreadUnavailable, reasonCode: 'SPREAD_UNAVAILABLE' };
  if (spreadPoints > parameters.spreadMaxPoints || spreadAtr > parameters.spreadAtrMaxRatio) return { passed: false, reasonCode: 'SPREAD_TOO_WIDE', spread, spreadPoints, spreadAtr };
  return { passed: true, spread, spreadPoints, spreadAtr };
}

function noSignal(reasonCode, reason, parameters, status = 'NO_SETUP', debug = {}) {
  return {
    signal: 'NONE',
    status,
    reasonCode,
    reason,
    metadata: {
      source: 'symbolCustom',
      symbolCustomName: XAUUSD_PRIOR_DAY_FALSE_BREAK_FADE_V1,
      logicName: XAUUSD_PRIOR_DAY_FALSE_BREAK_FADE_V1,
      setupType: 'xauusd_prior_day_false_break_fade',
      module: 'PRIOR_DAY_FALSE_BREAK_FADE',
      reasonCode,
      debug: parameters?.debugSignal ? clone(debug) : undefined,
    },
  };
}

function openPositionExit(context, parameters) {
  if (!context.openPosition) return null;
  const currentIndex = number(context.currentIndex);
  const entryIndex = number(context.openPosition.entryIndex);
  if (Number.isFinite(currentIndex) && Number.isFinite(entryIndex) && currentIndex - entryIndex >= parameters.maxBarsInTrade) {
    return { signal: 'CLOSE', status: 'TRIGGERED', reasonCode: 'MAX_BARS_IN_TRADE', reason: 'False-break fade reached max bars', metadata: { exitRule: 'MAX_BARS_IN_TRADE' } };
  }
  const currentEpoch = epoch(context.currentBar);
  const entryEpoch = Date.parse(context.openPosition.entryTime || context.openPosition.openTime || '');
  if (Number.isFinite(currentEpoch) && Number.isFinite(entryEpoch) && (currentEpoch - entryEpoch) / 60000 >= parameters.maxMinutesInTrade) {
    return { signal: 'CLOSE', status: 'TRIGGERED', reasonCode: 'MAX_MINUTES_IN_TRADE', reason: 'False-break fade reached max minutes', metadata: { exitRule: 'MAX_MINUTES_IN_TRADE' } };
  }
  return noSignal('OPEN_POSITION_MANAGED', 'Open fade position is managed by protective levels and exit plan', parameters);
}

function buildSignal({ side, currentBar, entryCandles, state, parameters }) {
  const entry = close(currentBar);
  const recent = entryCandles.slice(-parameters.stopLookbackBars);
  const structure = side === 'BUY' ? Math.min(...recent.map(low).filter(Number.isFinite)) : Math.max(...recent.map(high).filter(Number.isFinite));
  const rawDistance = side === 'BUY' ? entry - structure : structure - entry;
  const stopDistance = clamp(rawDistance + state.entryAtr * parameters.stopBufferAtr, state.entryAtr * parameters.minStopAtr, state.entryAtr * parameters.maxStopAtr);
  if (![entry, stopDistance].every(Number.isFinite) || stopDistance <= 0) return noSignal('PROTECTIVE_LEVELS_UNAVAILABLE', 'Fade protective levels unavailable', parameters);
  const sl = side === 'BUY' ? entry - stopDistance : entry + stopDistance;
  const tp = side === 'BUY' ? entry + stopDistance * parameters.targetRewardRisk : entry - stopDistance * parameters.targetRewardRisk;
  const stopAtr = stopDistance / state.entryAtr;
  const exitPlan = {
    breakeven: { enabled: parameters.useBreakeven, triggerAtrMultiple: round(stopAtr * parameters.breakevenTriggerR), includeSpreadCompensation: true, extraBufferPips: 0 },
    trailing: { enabled: false },
    partials: [],
    timeExit: { maxHoldMinutes: parameters.maxMinutesInTrade, reason: 'XAUUSD_PRIOR_DAY_FALSE_BREAK_TIME_EXIT' },
  };
  const metadata = {
    source: 'symbolCustom',
    symbolCustomName: XAUUSD_PRIOR_DAY_FALSE_BREAK_FADE_V1,
    logicName: XAUUSD_PRIOR_DAY_FALSE_BREAK_FADE_V1,
    setupType: 'xauusd_prior_day_false_break_fade',
    module: 'PRIOR_DAY_FALSE_BREAK_FADE',
    side,
    atr: state.entryAtr,
    fadeState: clone(state),
    exitPlan,
    debug: parameters.debugSignal ? { parameters: clone(parameters) } : undefined,
  };
  return {
    signal: side,
    status: 'TRIGGERED',
    reason: `${side} prior-day boundary sweep reclaimed inside the compressed range`,
    entry,
    sl: round(sl),
    stopLoss: round(sl),
    tp: round(tp),
    takeProfit: round(tp),
    riskReward: parameters.targetRewardRisk,
    confidence: 0.75,
    setupTimeframe: parameters.setupTimeframe,
    entryTimeframe: parameters.entryTimeframe,
    higherTimeframe: parameters.higherTimeframe,
    setupCandleTime: state.priorDay.date,
    entryCandleTime: time(currentBar),
    metadata,
    exitPlan,
    indicatorsSnapshot: { atr: state.entryAtr },
  };
}

class XauusdPriorDayFalseBreakFadeV1 extends BaseSymbolCustom {
  constructor() {
    super({ name: XAUUSD_PRIOR_DAY_FALSE_BREAK_FADE_V1, symbol: 'XAUUSD', description: 'XAUUSD M5 false-break fade at a compressed prior UTC-day boundary.' });
    this.dailyHelper = new PriorDayBreakout();
  }

  getDefaultParameterSchema() { return clone(DEFAULT_PARAMETER_SCHEMA); }
  getDefaultParameters() { return clone(DEFAULT_PARAMETERS); }

  analyze(context = {}) {
    const scope = String(context.scope || 'backtest').trim().toLowerCase();
    if (scope === 'live' && context.liveAnalysisAllowed !== true) return { signal: 'NONE', status: 'BLOCKED', reasonCode: 'SYMBOL_CUSTOM_LIVE_NOT_SUPPORTED', reason: LIVE_BLOCKED_REASON };
    const parameters = normalizeParameters(context.parameters || {});
    if (!parameters.enabled) return noSignal('STRATEGY_DISABLED', 'Prior-day false-break fade is disabled', parameters, 'DISABLED');
    if (!['backtest', 'paper', 'live'].includes(scope)) return noSignal('SCOPE_NOT_SUPPORTED', 'Scope is not supported', parameters, 'BLOCKED');
    if (String(context.symbol || this.symbol).trim().toUpperCase() !== 'XAUUSD') return noSignal('SYMBOL_NOT_SUPPORTED', 'Strategy supports XAUUSD only', parameters, 'FILTERED');
    const positionExit = openPositionExit(context, parameters);
    if (positionExit) return positionExit;

    const entryCandles = Array.isArray(context.candles?.entry) ? context.candles.entry : [];
    const currentBar = context.currentBar || entryCandles.at(-1) || {};
    const rawSetup = Array.isArray(context.candles?.setup) ? context.candles.setup : [];
    const requiredEntry = Math.max(parameters.entryAtrPeriod + 2, parameters.volumeLookbackBars + 2, parameters.stopLookbackBars);
    if (entryCandles.length < requiredEntry) return noSignal('NOT_ENOUGH_ENTRY_CANDLES', 'Not enough M5 candles', parameters);
    if (!hourAllowed(currentBar, parameters.entrySessionRangesUtc)) return noSignal('UTC_SESSION_FILTERED', 'Outside configured fade session', parameters, 'FILTERED');
    if (parameters.blockNewsWindow && (context.isNewsBlackout || context.newsFilter?.isNewsBlackout)) return noSignal('NEWS_BLACKOUT', 'High-impact news blackout is active', parameters, 'FILTERED');
    const todayTrades = Array.isArray(context.todayTrades) ? context.todayTrades : [];
    if (parameters.maxDailyTrades > 0 && todayTrades.length >= parameters.maxDailyTrades) return noSignal('MAX_DAILY_TRADES_REACHED', 'Daily trade cap reached', parameters, 'FILTERED');
    const todayClosed = Array.isArray(context.todayClosedTrades) ? context.todayClosedTrades : todayTrades;
    if (parameters.maxDailyLosses > 0 && todayClosed.filter((trade) => number(trade.pnl, 0) < 0).length >= parameters.maxDailyLosses) return noSignal('MAX_DAILY_LOSSES_REACHED', 'Daily loss cap reached', parameters, 'FILTERED');
    if (parameters.cooldownBarsAfterAnyExit > 0 && number(context.barsSinceLastExit, Infinity) < parameters.cooldownBarsAfterAnyExit) return noSignal('COOLDOWN_ACTIVE', 'Exit cooldown is active', parameters, 'FILTERED');

    const daily = this.dailyHelper.getDailyState(rawSetup, currentBar, parameters);
    if (!daily || !Number.isFinite(daily.priorDayRangeMedianRatio)) return noSignal('DAILY_STATE_UNAVAILABLE', 'Prior-day state is unavailable', parameters);
    if (daily.priorDayRangeMedianRatio > parameters.maxPriorDayRangeMedianRatio) return noSignal('PRIOR_DAY_NOT_COMPRESSED', 'Prior-day range is not compressed', parameters, 'FILTERED', daily);
    if (parameters.requireInsideDay && !daily.insideDay) return noSignal('PRIOR_DAY_NOT_INSIDE', 'Prior day is not inside the preceding day', parameters, 'FILTERED', daily);

    const entryAtr = SqueezeHelpers.atr(entryCandles, parameters.entryAtrPeriod);
    if (!(entryAtr > 0)) return noSignal('ENTRY_ATR_UNAVAILABLE', 'M5 ATR unavailable', parameters);
    const priorRangeEntryAtr = daily.priorDay.range / entryAtr;
    if (priorRangeEntryAtr < parameters.minPriorDayRangeEntryAtr || priorRangeEntryAtr > parameters.maxPriorDayRangeEntryAtr) return noSignal('PRIOR_DAY_RANGE_ATR_FILTERED', 'Prior-day range is outside M5 ATR limits', parameters, 'FILTERED', { priorRangeEntryAtr });
    const spread = spreadInfo(currentBar, entryAtr, parameters);
    if (!spread.passed) return noSignal(spread.reasonCode, 'Spread is too wide for false-break fade', parameters, 'FILTERED', spread);

    const previousBar = entryCandles.at(-2) || {};
    const currentOpen = open(currentBar);
    const currentClose = close(currentBar);
    const currentHigh = high(currentBar);
    const currentLow = low(currentBar);
    const previousClose = close(previousBar);
    const range = currentHigh - currentLow;
    const body = Math.abs(currentClose - currentOpen);
    if (![currentOpen, currentClose, currentHigh, currentLow, previousClose, range, body].every(Number.isFinite) || range <= 0) return noSignal('ENTRY_CANDLE_INVALID', 'M5 rejection candle invalid', parameters);
    const bodyAtr = body / entryAtr;
    const bodyToRange = body / range;
    const upperWick = currentHigh - Math.max(currentOpen, currentClose);
    const lowerWick = Math.min(currentOpen, currentClose) - currentLow;
    const buyWickBody = body > 0 ? lowerWick / body : Infinity;
    const sellWickBody = body > 0 ? upperWick / body : Infinity;
    const buyCloseLocation = (currentClose - currentLow) / range;
    const sellCloseLocation = (currentHigh - currentClose) / range;
    const volumeMedian = median(entryCandles.slice(-(parameters.volumeLookbackBars + 1), -1).map(volume));
    const volumeRatio = volumeMedian > 0 ? volume(currentBar) / volumeMedian : 1;
    const rangeAtr = range / entryAtr;
    const sweepBuffer = entryAtr * parameters.breakoutBufferAtr;
    const reclaimBuffer = entryAtr * parameters.reclaimBufferAtr;
    const commonPassed = bodyAtr >= parameters.minBreakoutBodyAtr
      && bodyToRange <= parameters.maxBodyToRange
      && rangeAtr <= parameters.maxBreakoutRangeAtr
      && volumeRatio >= parameters.minVolumeRatio;
    const buyPassed = parameters.enableBuy && commonPassed
      && previousClose >= daily.priorDay.low
      && currentLow < daily.priorDay.low - sweepBuffer
      && currentClose > daily.priorDay.low + reclaimBuffer
      && buyCloseLocation >= parameters.minCloseLocation
      && buyWickBody >= parameters.minRejectionWickBodyRatio;
    const sellPassed = parameters.enableSell && commonPassed
      && previousClose <= daily.priorDay.high
      && currentHigh > daily.priorDay.high + sweepBuffer
      && currentClose < daily.priorDay.high - reclaimBuffer
      && sellCloseLocation >= parameters.minCloseLocation
      && sellWickBody >= parameters.minRejectionWickBodyRatio;
    if (!buyPassed && !sellPassed) return noSignal('NO_FALSE_BREAK_RECLAIM', 'No M5 sweep and reclaim passed rejection filters', parameters, 'NO_SETUP', { daily, bodyAtr, bodyToRange, buyWickBody, sellWickBody, volumeRatio, rangeAtr });

    const side = buyPassed ? 'BUY' : 'SELL';
    const state = {
      ...daily,
      entryAtr: round(entryAtr),
      priorRangeEntryAtr: round(priorRangeEntryAtr),
      bodyAtr: round(bodyAtr),
      bodyToRange: round(bodyToRange),
      rejectionWickBodyRatio: round(side === 'BUY' ? buyWickBody : sellWickBody),
      closeLocation: round(side === 'BUY' ? buyCloseLocation : sellCloseLocation),
      volumeRatio: round(volumeRatio),
      rangeAtr: round(rangeAtr),
      spreadAtr: round(spread.spreadAtr),
    };
    return buildSignal({ side, currentBar, entryCandles, state, parameters });
  }
}

XauusdPriorDayFalseBreakFadeV1.XAUUSD_PRIOR_DAY_FALSE_BREAK_FADE_V1 = XAUUSD_PRIOR_DAY_FALSE_BREAK_FADE_V1;
XauusdPriorDayFalseBreakFadeV1.XAUUSD_PRIOR_DAY_FALSE_BREAK_FADE_V1_VERSION = XAUUSD_PRIOR_DAY_FALSE_BREAK_FADE_V1_VERSION;
XauusdPriorDayFalseBreakFadeV1.LIVE_BLOCKED_REASON = LIVE_BLOCKED_REASON;
XauusdPriorDayFalseBreakFadeV1.DEFAULT_PARAMETERS = DEFAULT_PARAMETERS;
XauusdPriorDayFalseBreakFadeV1.DEFAULT_PARAMETER_SCHEMA = DEFAULT_PARAMETER_SCHEMA;
XauusdPriorDayFalseBreakFadeV1.normalizeParameters = normalizeParameters;

module.exports = XauusdPriorDayFalseBreakFadeV1;
