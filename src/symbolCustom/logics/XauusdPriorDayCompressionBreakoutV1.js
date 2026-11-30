const BaseSymbolCustom = require('../BaseSymbolCustom');
const SqueezeHelpers = require('./XauusdM15SqueezeExpansionV1');

const XAUUSD_PRIOR_DAY_COMPRESSION_BREAKOUT_V1 = 'XAUUSD_PRIOR_DAY_COMPRESSION_BREAKOUT_V1';
const XAUUSD_PRIOR_DAY_COMPRESSION_BREAKOUT_V1_VERSION = 1;
const LIVE_BLOCKED_REASON = 'XAUUSD prior-day compression breakout live analysis requires explicit engine approval';

const DEFAULT_PARAMETERS = Object.freeze({
  logicId: XAUUSD_PRIOR_DAY_COMPRESSION_BREAKOUT_V1,
  mode: 'SYMBOLCUSTOM',
  source: 'symbolCustom',
  symbol: 'XAUUSD',
  enabled: false,
  setupTimeframe: '15m',
  entryTimeframe: '5m',
  higherTimeframe: '15m',
  enableBuy: true,
  enableSell: true,
  entrySessionRangesUtc: [[6, 20]],
  dailyRangeLookback: 20,
  maxPriorDayRangeMedianRatio: 1,
  minPriorDayRangeEntryAtr: 8,
  maxPriorDayRangeEntryAtr: 30,
  requireInsideDay: false,
  minBuyPriorCloseLocation: 0,
  maxSellPriorCloseLocation: 1,
  entryAtrPeriod: 14,
  breakoutBufferAtr: 0.05,
  minBreakoutBodyAtr: 0.55,
  minBodyToRange: 0.65,
  minCloseLocation: 0.65,
  maxBreakoutRangeAtr: 2.5,
  volumeLookbackBars: 20,
  minVolumeRatio: 0.8,
  stopLookbackBars: 10,
  stopBufferAtr: 0.15,
  minStopAtr: 0.6,
  maxStopAtr: 2,
  targetRewardRisk: 2,
  useBreakeven: true,
  breakevenTriggerR: 0.9,
  useTrailing: false,
  trailingStartR: 1.5,
  trailingDistanceAtr: 1.2,
  maxBarsInTrade: 72,
  maxMinutesInTrade: 360,
  cooldownBarsAfterAnyExit: 6,
  cooldownBarsAfterSL: 24,
  maxDailyTrades: 1,
  maxDailyLosses: 1,
  useSpreadFilter: true,
  spreadMaxPoints: 60,
  spreadPointSize: 0.01,
  spreadAtrMaxRatio: 0.25,
  rejectIfSpreadUnavailable: false,
  blockNewsWindow: true,
  debugSignal: true,
});

const LIMITS = Object.freeze({
  dailyRangeLookback: [5, 80, 1],
  maxPriorDayRangeMedianRatio: [0.2, 2, 0.05],
  minPriorDayRangeEntryAtr: [0.5, 20, 0.5],
  maxPriorDayRangeEntryAtr: [2, 60, 1],
  minBuyPriorCloseLocation: [0, 1, 0.05],
  maxSellPriorCloseLocation: [0, 1, 0.05],
  entryAtrPeriod: [5, 40, 1],
  breakoutBufferAtr: [0, 0.5, 0.01],
  minBreakoutBodyAtr: [0.1, 3, 0.05],
  minBodyToRange: [0.1, 0.95, 0.01],
  minCloseLocation: [0.5, 0.99, 0.01],
  maxBreakoutRangeAtr: [0.5, 6, 0.1],
  volumeLookbackBars: [5, 80, 1],
  minVolumeRatio: [0, 5, 0.05],
  stopLookbackBars: [2, 40, 1],
  stopBufferAtr: [0, 1, 0.05],
  minStopAtr: [0.2, 4, 0.05],
  maxStopAtr: [0.5, 6, 0.1],
  targetRewardRisk: [0.5, 8, 0.1],
  breakevenTriggerR: [0.3, 4, 0.1],
  trailingStartR: [0.5, 6, 0.1],
  trailingDistanceAtr: [0.2, 5, 0.1],
  maxBarsInTrade: [3, 240, 1],
  maxMinutesInTrade: [15, 1440, 5],
  cooldownBarsAfterAnyExit: [0, 120, 1],
  cooldownBarsAfterSL: [0, 480, 1],
  maxDailyTrades: [0, 10, 1],
  maxDailyLosses: [0, 5, 1],
  spreadMaxPoints: [1, 300, 1],
  spreadPointSize: [0.00001, 10, 0.00001],
  spreadAtrMaxRatio: [0.005, 1, 0.005],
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

function normalizeRanges(value) {
  const source = Array.isArray(value) ? value : DEFAULT_PARAMETERS.entrySessionRangesUtc;
  const ranges = source.map((range) => {
    const start = clamp(Math.trunc(number(range?.[0], 0)), 0, 23);
    const end = clamp(Math.trunc(number(range?.[1], start + 1)), 1, 24);
    return [start, Math.max(start + 1, end)];
  }).filter(([start, end]) => end > start);
  return ranges.length ? ranges : clone(DEFAULT_PARAMETERS.entrySessionRangesUtc);
}

function normalizeParameters(value = {}) {
  const parameters = { ...clone(DEFAULT_PARAMETERS), ...clone(value) };
  parameters.enabled = value.enabled === true;
  parameters.enableBuy = value.enableBuy !== false;
  parameters.enableSell = value.enableSell !== false;
  parameters.requireInsideDay = value.requireInsideDay === true;
  parameters.useBreakeven = value.useBreakeven !== false;
  parameters.useTrailing = value.useTrailing === true;
  parameters.useSpreadFilter = value.useSpreadFilter !== false;
  parameters.rejectIfSpreadUnavailable = value.rejectIfSpreadUnavailable === true;
  parameters.blockNewsWindow = value.blockNewsWindow !== false;
  parameters.debugSignal = value.debugSignal !== false;
  parameters.entrySessionRangesUtc = normalizeRanges(value.entrySessionRangesUtc);
  Object.entries(LIMITS).forEach(([key, [min, max]]) => {
    parameters[key] = clamp(number(parameters[key], DEFAULT_PARAMETERS[key]), min, max);
  });
  [
    'dailyRangeLookback', 'entryAtrPeriod', 'volumeLookbackBars', 'stopLookbackBars',
    'maxBarsInTrade', 'cooldownBarsAfterAnyExit', 'cooldownBarsAfterSL', 'maxDailyTrades',
    'maxDailyLosses',
  ].forEach((key) => { parameters[key] = Math.trunc(parameters[key]); });
  return parameters;
}

function buildSchema() {
  return Object.entries(DEFAULT_PARAMETERS).map(([key, defaultValue]) => {
    const type = Array.isArray(defaultValue) ? 'json' : typeof defaultValue === 'boolean' ? 'boolean' : typeof defaultValue === 'number' ? 'number' : 'string';
    const limits = LIMITS[key];
    return { key, label: key, type, defaultValue: clone(defaultValue), ...(limits ? { min: limits[0], max: limits[1], step: limits[2] } : {}) };
  });
}

const DEFAULT_PARAMETER_SCHEMA = Object.freeze(buildSchema());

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

function aggregateDays(candles, currentDateKey) {
  const days = new Map();
  candles.forEach((candle) => {
    const candleTime = time(candle);
    if (!candleTime) return;
    const key = new Date(candleTime).toISOString().slice(0, 10);
    if (key >= currentDateKey) return;
    if (!days.has(key)) days.set(key, { date: key, open: open(candle), high: high(candle), low: low(candle), close: close(candle), bars: 0 });
    const day = days.get(key);
    day.high = Math.max(day.high, high(candle));
    day.low = Math.min(day.low, low(candle));
    day.close = close(candle);
    day.bars += 1;
  });
  return [...days.values()].map((day) => ({ ...day, range: day.high - day.low, closeLocation: day.high > day.low ? (day.close - day.low) / (day.high - day.low) : 0.5 }));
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
      symbolCustomName: XAUUSD_PRIOR_DAY_COMPRESSION_BREAKOUT_V1,
      logicName: XAUUSD_PRIOR_DAY_COMPRESSION_BREAKOUT_V1,
      setupType: 'xauusd_prior_day_compression_breakout',
      module: 'PRIOR_DAY_COMPRESSION_BREAKOUT',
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
    return { signal: 'CLOSE', status: 'TRIGGERED', reasonCode: 'MAX_BARS_IN_TRADE', reason: 'Prior-day breakout reached max bars', metadata: { exitRule: 'MAX_BARS_IN_TRADE' } };
  }
  const currentEpoch = epoch(context.currentBar);
  const entryEpoch = Date.parse(context.openPosition.entryTime || context.openPosition.openTime || '');
  if (Number.isFinite(currentEpoch) && Number.isFinite(entryEpoch) && (currentEpoch - entryEpoch) / 60000 >= parameters.maxMinutesInTrade) {
    return { signal: 'CLOSE', status: 'TRIGGERED', reasonCode: 'MAX_MINUTES_IN_TRADE', reason: 'Prior-day breakout reached max minutes', metadata: { exitRule: 'MAX_MINUTES_IN_TRADE' } };
  }
  return noSignal('OPEN_POSITION_MANAGED', 'Open position is managed by protective levels and exit plan', parameters);
}

function buildSignal({ side, currentBar, entryCandles, state, parameters }) {
  const entry = close(currentBar);
  const recent = entryCandles.slice(-parameters.stopLookbackBars);
  const structure = side === 'BUY' ? Math.min(...recent.map(low).filter(Number.isFinite)) : Math.max(...recent.map(high).filter(Number.isFinite));
  const rawDistance = side === 'BUY' ? entry - structure : structure - entry;
  const stopDistance = clamp(rawDistance + state.entryAtr * parameters.stopBufferAtr, state.entryAtr * parameters.minStopAtr, state.entryAtr * parameters.maxStopAtr);
  if (![entry, stopDistance].every(Number.isFinite) || stopDistance <= 0) return noSignal('PROTECTIVE_LEVELS_UNAVAILABLE', 'Protective levels unavailable', parameters);
  const sl = side === 'BUY' ? entry - stopDistance : entry + stopDistance;
  const tp = side === 'BUY' ? entry + stopDistance * parameters.targetRewardRisk : entry - stopDistance * parameters.targetRewardRisk;
  const stopAtr = stopDistance / state.entryAtr;
  const exitPlan = {
    breakeven: { enabled: parameters.useBreakeven, triggerAtrMultiple: round(stopAtr * parameters.breakevenTriggerR), includeSpreadCompensation: true, extraBufferPips: 0 },
    trailing: { enabled: parameters.useTrailing, startAtrMultiple: round(stopAtr * parameters.trailingStartR), distanceAtrMultiple: parameters.trailingDistanceAtr, mode: 'structure' },
    partials: [],
    timeExit: { maxHoldMinutes: parameters.maxMinutesInTrade, reason: 'XAUUSD_PRIOR_DAY_BREAKOUT_TIME_EXIT' },
  };
  const metadata = {
    source: 'symbolCustom',
    symbolCustomName: XAUUSD_PRIOR_DAY_COMPRESSION_BREAKOUT_V1,
    logicName: XAUUSD_PRIOR_DAY_COMPRESSION_BREAKOUT_V1,
    setupType: 'xauusd_prior_day_compression_breakout',
    module: 'PRIOR_DAY_COMPRESSION_BREAKOUT',
    side,
    atr: state.entryAtr,
    dailyState: clone(state),
    exitPlan,
    debug: parameters.debugSignal ? { parameters: clone(parameters) } : undefined,
  };
  return {
    signal: side,
    status: 'TRIGGERED',
    reason: `${side} prior-day compressed range released during London/New York liquidity`,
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

class XauusdPriorDayCompressionBreakoutV1 extends BaseSymbolCustom {
  constructor() {
    super({ name: XAUUSD_PRIOR_DAY_COMPRESSION_BREAKOUT_V1, symbol: 'XAUUSD', description: 'XAUUSD prior UTC-day compression followed by London/New York M5 expansion.' });
    this.dailyStateCache = new Map();
  }

  getDefaultParameterSchema() { return clone(DEFAULT_PARAMETER_SCHEMA); }
  getDefaultParameters() { return clone(DEFAULT_PARAMETERS); }

  getDailyState(rawSetup, currentBar, parameters) {
    const currentEpoch = epoch(currentBar);
    if (!Number.isFinite(currentEpoch)) return null;
    const currentDateKey = new Date(currentEpoch).toISOString().slice(0, 10);
    const cacheKey = `${currentDateKey}|${parameters.dailyRangeLookback}`;
    if (this.dailyStateCache.has(cacheKey)) return this.dailyStateCache.get(cacheKey);
    const barsNeeded = (parameters.dailyRangeLookback + 4) * 100;
    const closedSetup = SqueezeHelpers.getFullyClosedCandles(rawSetup.slice(-barsNeeded), currentBar, parameters.setupTimeframe, parameters.entryTimeframe);
    const days = aggregateDays(closedSetup, currentDateKey);
    const required = parameters.dailyRangeLookback + 2;
    if (days.length < required) {
      this.dailyStateCache.set(cacheKey, null);
      return null;
    }
    const priorDay = days.at(-1);
    const beforePrior = days.at(-2);
    const reference = days.slice(-(parameters.dailyRangeLookback + 1), -1);
    const medianRange = median(reference.map((day) => day.range));
    const state = {
      currentDateKey,
      priorDay,
      beforePrior,
      medianRange,
      priorDayRangeMedianRatio: medianRange > 0 ? priorDay.range / medianRange : null,
      insideDay: priorDay.high <= beforePrior.high && priorDay.low >= beforePrior.low,
      referenceDays: reference.length,
    };
    this.dailyStateCache.set(cacheKey, state);
    return state;
  }

  analyze(context = {}) {
    const scope = String(context.scope || 'backtest').trim().toLowerCase();
    if (scope === 'live' && context.liveAnalysisAllowed !== true) return { signal: 'NONE', status: 'BLOCKED', reasonCode: 'SYMBOL_CUSTOM_LIVE_NOT_SUPPORTED', reason: LIVE_BLOCKED_REASON };
    const parameters = normalizeParameters(context.parameters || {});
    if (!parameters.enabled) return noSignal('STRATEGY_DISABLED', 'Prior-day compression breakout is disabled', parameters, 'DISABLED');
    if (!['backtest', 'paper', 'live'].includes(scope)) return noSignal('SCOPE_NOT_SUPPORTED', 'Scope is not supported', parameters, 'BLOCKED');
    if (String(context.symbol || this.symbol).trim().toUpperCase() !== 'XAUUSD') return noSignal('SYMBOL_NOT_SUPPORTED', 'Strategy supports XAUUSD only', parameters, 'FILTERED');
    const positionExit = openPositionExit(context, parameters);
    if (positionExit) return positionExit;

    const entryCandles = Array.isArray(context.candles?.entry) ? context.candles.entry : [];
    const currentBar = context.currentBar || entryCandles.at(-1) || {};
    const rawSetup = Array.isArray(context.candles?.setup) ? context.candles.setup : [];
    const requiredEntry = Math.max(parameters.entryAtrPeriod + 2, parameters.volumeLookbackBars + 2, parameters.stopLookbackBars);
    if (entryCandles.length < requiredEntry) return noSignal('NOT_ENOUGH_ENTRY_CANDLES', 'Not enough M5 candles', parameters, 'NO_SETUP');
    if (!hourAllowed(currentBar, parameters.entrySessionRangesUtc)) return noSignal('UTC_SESSION_FILTERED', 'Outside configured expansion session', parameters, 'FILTERED');
    if (parameters.blockNewsWindow && (context.isNewsBlackout || context.newsFilter?.isNewsBlackout)) return noSignal('NEWS_BLACKOUT', 'High-impact news blackout is active', parameters, 'FILTERED');
    const todayTrades = Array.isArray(context.todayTrades) ? context.todayTrades : [];
    if (parameters.maxDailyTrades > 0 && todayTrades.length >= parameters.maxDailyTrades) return noSignal('MAX_DAILY_TRADES_REACHED', 'Daily trade cap reached', parameters, 'FILTERED');
    const todayClosed = Array.isArray(context.todayClosedTrades) ? context.todayClosedTrades : todayTrades;
    if (parameters.maxDailyLosses > 0 && todayClosed.filter((trade) => number(trade.pnl, 0) < 0).length >= parameters.maxDailyLosses) return noSignal('MAX_DAILY_LOSSES_REACHED', 'Daily loss cap reached', parameters, 'FILTERED');
    if (parameters.cooldownBarsAfterAnyExit > 0 && number(context.barsSinceLastExit, Infinity) < parameters.cooldownBarsAfterAnyExit) return noSignal('COOLDOWN_ACTIVE', 'Exit cooldown is active', parameters, 'FILTERED');
    let barsSinceLastSL = number(context.barsSinceLastSL);
    if (!Number.isFinite(barsSinceLastSL)) {
      const lastStop = [...(context.closedTrades || [])].reverse().find((trade) => String(trade.exitReason || '').toUpperCase().includes('SL'));
      const lastStopIndex = number(lastStop?.exitIndex);
      const currentIndex = number(context.currentIndex);
      barsSinceLastSL = Number.isFinite(lastStopIndex) && Number.isFinite(currentIndex) ? currentIndex - lastStopIndex : Infinity;
    }
    if (parameters.cooldownBarsAfterSL > 0 && barsSinceLastSL < parameters.cooldownBarsAfterSL) return noSignal('COOLDOWN_AFTER_SL_ACTIVE', 'Stop-loss cooldown is active', parameters, 'FILTERED');

    const daily = this.getDailyState(rawSetup, currentBar, parameters);
    if (!daily || !Number.isFinite(daily.priorDayRangeMedianRatio)) return noSignal('DAILY_STATE_UNAVAILABLE', 'Prior-day compression state is unavailable', parameters);
    if (daily.priorDayRangeMedianRatio > parameters.maxPriorDayRangeMedianRatio) return noSignal('PRIOR_DAY_NOT_COMPRESSED', 'Prior-day range is not compressed versus its median', parameters, 'FILTERED', daily);
    if (parameters.requireInsideDay && !daily.insideDay) return noSignal('PRIOR_DAY_NOT_INSIDE', 'Prior day is not inside the preceding day', parameters, 'FILTERED', daily);

    const entryAtr = SqueezeHelpers.atr(entryCandles, parameters.entryAtrPeriod);
    if (!(entryAtr > 0)) return noSignal('ENTRY_ATR_UNAVAILABLE', 'M5 ATR unavailable', parameters);
    const priorRangeEntryAtr = daily.priorDay.range / entryAtr;
    if (priorRangeEntryAtr < parameters.minPriorDayRangeEntryAtr || priorRangeEntryAtr > parameters.maxPriorDayRangeEntryAtr) return noSignal('PRIOR_DAY_RANGE_ATR_FILTERED', 'Prior-day range is outside M5 ATR limits', parameters, 'FILTERED', { priorRangeEntryAtr });
    const spread = spreadInfo(currentBar, entryAtr, parameters);
    if (!spread.passed) return noSignal(spread.reasonCode, 'Spread is too wide for prior-day breakout', parameters, 'FILTERED', spread);

    const previousBar = entryCandles.at(-2) || {};
    const currentOpen = open(currentBar);
    const currentClose = close(currentBar);
    const currentHigh = high(currentBar);
    const currentLow = low(currentBar);
    const previousClose = close(previousBar);
    const range = currentHigh - currentLow;
    const body = Math.abs(currentClose - currentOpen);
    if (![currentOpen, currentClose, currentHigh, currentLow, previousClose, range, body].every(Number.isFinite) || range <= 0) return noSignal('ENTRY_CANDLE_INVALID', 'M5 expansion candle invalid', parameters);
    const bodyAtr = body / entryAtr;
    const bodyToRange = body / range;
    const volumeMedian = median(entryCandles.slice(-(parameters.volumeLookbackBars + 1), -1).map(volume));
    const volumeRatio = volumeMedian > 0 ? volume(currentBar) / volumeMedian : 1;
    const rangeAtr = range / entryAtr;
    const buffer = entryAtr * parameters.breakoutBufferAtr;
    const buyCloseLocation = (currentClose - currentLow) / range;
    const sellCloseLocation = (currentHigh - currentClose) / range;
    const impulsePassed = bodyAtr >= parameters.minBreakoutBodyAtr
      && bodyToRange >= parameters.minBodyToRange
      && rangeAtr <= parameters.maxBreakoutRangeAtr
      && volumeRatio >= parameters.minVolumeRatio;
    const buyPassed = parameters.enableBuy && impulsePassed
      && daily.priorDay.closeLocation >= parameters.minBuyPriorCloseLocation
      && previousClose <= daily.priorDay.high + buffer
      && currentClose > daily.priorDay.high + buffer
      && buyCloseLocation >= parameters.minCloseLocation;
    const sellPassed = parameters.enableSell && impulsePassed
      && daily.priorDay.closeLocation <= parameters.maxSellPriorCloseLocation
      && previousClose >= daily.priorDay.low - buffer
      && currentClose < daily.priorDay.low - buffer
      && sellCloseLocation >= parameters.minCloseLocation;
    if (!buyPassed && !sellPassed) return noSignal('NO_PRIOR_DAY_BREAKOUT_TRIGGER', 'No M5 impulse broke the compressed prior-day range', parameters, 'NO_SETUP', { daily, bodyAtr, bodyToRange, volumeRatio, rangeAtr });

    const side = buyPassed ? 'BUY' : 'SELL';
    const state = {
      ...daily,
      entryAtr: round(entryAtr),
      priorRangeEntryAtr: round(priorRangeEntryAtr),
      bodyAtr: round(bodyAtr),
      bodyToRange: round(bodyToRange),
      closeLocation: round(side === 'BUY' ? buyCloseLocation : sellCloseLocation),
      volumeRatio: round(volumeRatio),
      rangeAtr: round(rangeAtr),
      spreadAtr: round(spread.spreadAtr),
    };
    return buildSignal({ side, currentBar, entryCandles, state, parameters });
  }
}

XauusdPriorDayCompressionBreakoutV1.XAUUSD_PRIOR_DAY_COMPRESSION_BREAKOUT_V1 = XAUUSD_PRIOR_DAY_COMPRESSION_BREAKOUT_V1;
XauusdPriorDayCompressionBreakoutV1.XAUUSD_PRIOR_DAY_COMPRESSION_BREAKOUT_V1_VERSION = XAUUSD_PRIOR_DAY_COMPRESSION_BREAKOUT_V1_VERSION;
XauusdPriorDayCompressionBreakoutV1.LIVE_BLOCKED_REASON = LIVE_BLOCKED_REASON;
XauusdPriorDayCompressionBreakoutV1.DEFAULT_PARAMETERS = DEFAULT_PARAMETERS;
XauusdPriorDayCompressionBreakoutV1.DEFAULT_PARAMETER_SCHEMA = DEFAULT_PARAMETER_SCHEMA;
XauusdPriorDayCompressionBreakoutV1.normalizeParameters = normalizeParameters;
XauusdPriorDayCompressionBreakoutV1.aggregateDays = aggregateDays;

module.exports = XauusdPriorDayCompressionBreakoutV1;
