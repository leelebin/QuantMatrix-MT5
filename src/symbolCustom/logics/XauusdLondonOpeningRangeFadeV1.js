const BaseSymbolCustom = require('../BaseSymbolCustom');
const PriorDayBreakout = require('./XauusdPriorDayCompressionBreakoutV1');
const SqueezeHelpers = require('./XauusdM15SqueezeExpansionV1');

const XAUUSD_LONDON_OPENING_RANGE_FADE_V1 = 'XAUUSD_LONDON_OPENING_RANGE_FADE_V1';
const XAUUSD_LONDON_OPENING_RANGE_FADE_V1_VERSION = 1;
const LIVE_BLOCKED_REASON = 'XAUUSD London opening-range fade live analysis requires explicit engine approval';

const DEFAULT_PARAMETERS = Object.freeze({
  ...PriorDayBreakout.DEFAULT_PARAMETERS,
  logicId: XAUUSD_LONDON_OPENING_RANGE_FADE_V1,
  enabled: false,
  enableBuy: true,
  enableSell: true,
  londonRangeStartLocalHour: 8,
  londonRangeEndLocalHour: 9,
  londonEntryStartLocalHour: 9,
  londonEntryEndLocalHour: 12,
  minOpeningRangeBars: 10,
  minOpeningRangeAtr: 2,
  maxOpeningRangeAtr: 12,
  breakoutBufferAtr: 0.05,
  reclaimBufferAtr: 0.02,
  minBreakoutBodyAtr: 0.15,
  maxBodyToRange: 0.8,
  minCloseLocation: 0.55,
  minRejectionWickBodyRatio: 0.5,
  maxBreakoutRangeAtr: 3.5,
  minVolumeRatio: 0.8,
  minStopAtr: 0.4,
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
  londonRangeStartLocalHour: [0, 22],
  londonRangeEndLocalHour: [1, 23],
  londonEntryStartLocalHour: [0, 22],
  londonEntryEndLocalHour: [1, 23],
  minOpeningRangeBars: [3, 24],
  minOpeningRangeAtr: [0.5, 20],
  maxOpeningRangeAtr: [2, 40],
  reclaimBufferAtr: [0, 0.5],
  maxBodyToRange: [0.1, 0.95],
  minRejectionWickBodyRatio: [0, 8],
});

const londonFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/London',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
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

function londonParts(candle = {}) {
  const value = epoch(candle);
  if (!Number.isFinite(value)) return null;
  const parts = Object.fromEntries(londonFormatter.formatToParts(new Date(value)).filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]));
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    hour: Number(parts.hour),
    minute: Number(parts.minute),
  };
}

function normalizeParameters(value = {}) {
  const parameters = PriorDayBreakout.normalizeParameters({ ...clone(DEFAULT_PARAMETERS), ...clone(value) });
  parameters.logicId = XAUUSD_LONDON_OPENING_RANGE_FADE_V1;
  Object.entries(EXTRA_LIMITS).forEach(([key, [min, max]]) => {
    parameters[key] = clamp(number(value[key], DEFAULT_PARAMETERS[key]), min, max);
  });
  ['londonRangeStartLocalHour', 'londonRangeEndLocalHour', 'londonEntryStartLocalHour', 'londonEntryEndLocalHour', 'minOpeningRangeBars'].forEach((key) => {
    parameters[key] = Math.trunc(parameters[key]);
  });
  return parameters;
}

const DEFAULT_PARAMETER_SCHEMA = Object.freeze(Object.entries(DEFAULT_PARAMETERS).map(([key, defaultValue]) => ({
  key,
  label: key,
  type: Array.isArray(defaultValue) ? 'json' : typeof defaultValue === 'boolean' ? 'boolean' : typeof defaultValue === 'number' ? 'number' : 'string',
  defaultValue: clone(defaultValue),
  ...(EXTRA_LIMITS[key] ? { min: EXTRA_LIMITS[key][0], max: EXTRA_LIMITS[key][1], step: Number.isInteger(defaultValue) ? 1 : 0.05 } : {}),
})));

function median(values) {
  const sorted = values.filter(Number.isFinite).sort((left, right) => left - right);
  if (!sorted.length) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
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
      symbolCustomName: XAUUSD_LONDON_OPENING_RANGE_FADE_V1,
      logicName: XAUUSD_LONDON_OPENING_RANGE_FADE_V1,
      setupType: 'xauusd_london_opening_range_fade',
      module: 'LONDON_OPENING_RANGE_FADE',
      reasonCode,
      debug: parameters?.debugSignal ? clone(debug) : undefined,
    },
  };
}

function openPositionExit(context, parameters) {
  if (!context.openPosition) return null;
  const currentIndex = number(context.currentIndex);
  const entryIndex = number(context.openPosition.entryIndex);
  if (Number.isFinite(currentIndex) && Number.isFinite(entryIndex) && currentIndex - entryIndex >= parameters.maxBarsInTrade) return { signal: 'CLOSE', status: 'TRIGGERED', reasonCode: 'MAX_BARS_IN_TRADE', reason: 'London opening-range fade reached max bars', metadata: { exitRule: 'MAX_BARS_IN_TRADE' } };
  const currentEpoch = epoch(context.currentBar);
  const entryEpoch = Date.parse(context.openPosition.entryTime || context.openPosition.openTime || '');
  if (Number.isFinite(currentEpoch) && Number.isFinite(entryEpoch) && (currentEpoch - entryEpoch) / 60000 >= parameters.maxMinutesInTrade) return { signal: 'CLOSE', status: 'TRIGGERED', reasonCode: 'MAX_MINUTES_IN_TRADE', reason: 'London opening-range fade reached max minutes', metadata: { exitRule: 'MAX_MINUTES_IN_TRADE' } };
  return noSignal('OPEN_POSITION_MANAGED', 'Open London fade is managed by protective levels and exit plan', parameters);
}

function buildSignal({ side, currentBar, entryCandles, state, parameters }) {
  const entry = close(currentBar);
  const recent = entryCandles.slice(-parameters.stopLookbackBars);
  const structure = side === 'BUY' ? Math.min(...recent.map(low).filter(Number.isFinite)) : Math.max(...recent.map(high).filter(Number.isFinite));
  const rawDistance = side === 'BUY' ? entry - structure : structure - entry;
  const stopDistance = clamp(rawDistance + state.entryAtr * parameters.stopBufferAtr, state.entryAtr * parameters.minStopAtr, state.entryAtr * parameters.maxStopAtr);
  if (![entry, stopDistance].every(Number.isFinite) || stopDistance <= 0) return noSignal('PROTECTIVE_LEVELS_UNAVAILABLE', 'London fade protective levels unavailable', parameters);
  const sl = side === 'BUY' ? entry - stopDistance : entry + stopDistance;
  const tp = side === 'BUY' ? entry + stopDistance * parameters.targetRewardRisk : entry - stopDistance * parameters.targetRewardRisk;
  const stopAtr = stopDistance / state.entryAtr;
  const exitPlan = {
    breakeven: { enabled: parameters.useBreakeven, triggerAtrMultiple: round(stopAtr * parameters.breakevenTriggerR), includeSpreadCompensation: true, extraBufferPips: 0 },
    trailing: { enabled: false },
    partials: [],
    timeExit: { maxHoldMinutes: parameters.maxMinutesInTrade, reason: 'XAUUSD_LONDON_OPENING_RANGE_FADE_TIME_EXIT' },
  };
  const metadata = {
    source: 'symbolCustom',
    symbolCustomName: XAUUSD_LONDON_OPENING_RANGE_FADE_V1,
    logicName: XAUUSD_LONDON_OPENING_RANGE_FADE_V1,
    setupType: 'xauusd_london_opening_range_fade',
    module: 'LONDON_OPENING_RANGE_FADE',
    side,
    atr: state.entryAtr,
    londonState: clone(state),
    exitPlan,
    debug: parameters.debugSignal ? { parameters: clone(parameters) } : undefined,
  };
  return {
    signal: side,
    status: 'TRIGGERED',
    reason: `${side} London opening-range sweep reclaimed inside the range`,
    entry,
    sl: round(sl),
    stopLoss: round(sl),
    tp: round(tp),
    takeProfit: round(tp),
    riskReward: parameters.targetRewardRisk,
    confidence: 0.75,
    setupTimeframe: parameters.entryTimeframe,
    entryTimeframe: parameters.entryTimeframe,
    higherTimeframe: parameters.higherTimeframe,
    setupCandleTime: state.londonDate,
    entryCandleTime: time(currentBar),
    metadata,
    exitPlan,
    indicatorsSnapshot: { atr: state.entryAtr },
  };
}

class XauusdLondonOpeningRangeFadeV1 extends BaseSymbolCustom {
  constructor() {
    super({ name: XAUUSD_LONDON_OPENING_RANGE_FADE_V1, symbol: 'XAUUSD', description: 'XAUUSD London-local opening-range false-break fade with DST-aware sessions.' });
    this.rangeCache = new Map();
  }

  getDefaultParameterSchema() { return clone(DEFAULT_PARAMETER_SCHEMA); }
  getDefaultParameters() { return clone(DEFAULT_PARAMETERS); }

  getOpeningRange(entryCandles, currentBar, parameters) {
    const current = londonParts(currentBar);
    if (!current) return null;
    const cacheKey = `${current.date}|${parameters.londonRangeStartLocalHour}|${parameters.londonRangeEndLocalHour}`;
    if (this.rangeCache.has(cacheKey)) return this.rangeCache.get(cacheKey);
    const candles = [];
    for (let index = entryCandles.length - 1; index >= 0; index -= 1) {
      const candle = entryCandles[index];
      const parts = londonParts(candle);
      if (!parts) continue;
      if (parts.date < current.date) break;
      if (parts.date !== current.date) continue;
      if (parts.hour >= parameters.londonRangeStartLocalHour && parts.hour < parameters.londonRangeEndLocalHour) candles.push(candle);
    }
    const highs = candles.map(high).filter(Number.isFinite);
    const lows = candles.map(low).filter(Number.isFinite);
    const range = highs.length && lows.length ? { londonDate: current.date, high: Math.max(...highs), low: Math.min(...lows), bars: candles.length } : null;
    if (current.hour >= parameters.londonRangeEndLocalHour) this.rangeCache.set(cacheKey, range);
    return range;
  }

  analyze(context = {}) {
    const scope = String(context.scope || 'backtest').trim().toLowerCase();
    if (scope === 'live' && context.liveAnalysisAllowed !== true) return { signal: 'NONE', status: 'BLOCKED', reasonCode: 'SYMBOL_CUSTOM_LIVE_NOT_SUPPORTED', reason: LIVE_BLOCKED_REASON };
    const parameters = normalizeParameters(context.parameters || {});
    if (!parameters.enabled) return noSignal('STRATEGY_DISABLED', 'London opening-range fade is disabled', parameters, 'DISABLED');
    if (!['backtest', 'paper', 'live'].includes(scope)) return noSignal('SCOPE_NOT_SUPPORTED', 'Scope is not supported', parameters, 'BLOCKED');
    if (String(context.symbol || this.symbol).trim().toUpperCase() !== 'XAUUSD') return noSignal('SYMBOL_NOT_SUPPORTED', 'Strategy supports XAUUSD only', parameters, 'FILTERED');
    const positionExit = openPositionExit(context, parameters);
    if (positionExit) return positionExit;

    const entryCandles = Array.isArray(context.candles?.entry) ? context.candles.entry : [];
    const currentBar = context.currentBar || entryCandles.at(-1) || {};
    const currentLondon = londonParts(currentBar);
    if (!currentLondon || currentLondon.hour < parameters.londonEntryStartLocalHour || currentLondon.hour >= parameters.londonEntryEndLocalHour) return noSignal('LONDON_SESSION_FILTERED', 'Outside London-local fade session', parameters, 'FILTERED', currentLondon);
    const requiredEntry = Math.max(parameters.entryAtrPeriod + 2, parameters.volumeLookbackBars + 2, parameters.stopLookbackBars);
    if (entryCandles.length < requiredEntry) return noSignal('NOT_ENOUGH_ENTRY_CANDLES', 'Not enough M5 candles', parameters);
    if (parameters.blockNewsWindow && (context.isNewsBlackout || context.newsFilter?.isNewsBlackout)) return noSignal('NEWS_BLACKOUT', 'High-impact news blackout is active', parameters, 'FILTERED');
    const todayTrades = Array.isArray(context.todayTrades) ? context.todayTrades : [];
    if (parameters.maxDailyTrades > 0 && todayTrades.length >= parameters.maxDailyTrades) return noSignal('MAX_DAILY_TRADES_REACHED', 'Daily trade cap reached', parameters, 'FILTERED');
    const todayClosed = Array.isArray(context.todayClosedTrades) ? context.todayClosedTrades : todayTrades;
    if (parameters.maxDailyLosses > 0 && todayClosed.filter((trade) => number(trade.pnl, 0) < 0).length >= parameters.maxDailyLosses) return noSignal('MAX_DAILY_LOSSES_REACHED', 'Daily loss cap reached', parameters, 'FILTERED');

    const openingRange = this.getOpeningRange(entryCandles, currentBar, parameters);
    if (!openingRange || openingRange.bars < parameters.minOpeningRangeBars) return noSignal('OPENING_RANGE_UNAVAILABLE', 'London opening range is incomplete', parameters, 'NO_SETUP', openingRange);
    const entryAtr = SqueezeHelpers.atr(entryCandles, parameters.entryAtrPeriod);
    if (!(entryAtr > 0)) return noSignal('ENTRY_ATR_UNAVAILABLE', 'M5 ATR unavailable', parameters);
    const openingRangeAtr = (openingRange.high - openingRange.low) / entryAtr;
    if (openingRangeAtr < parameters.minOpeningRangeAtr || openingRangeAtr > parameters.maxOpeningRangeAtr) return noSignal('OPENING_RANGE_ATR_FILTERED', 'London opening range is outside ATR limits', parameters, 'FILTERED', { openingRangeAtr });
    const spread = spreadInfo(currentBar, entryAtr, parameters);
    if (!spread.passed) return noSignal(spread.reasonCode, 'Spread is too wide for London fade', parameters, 'FILTERED', spread);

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
    const commonPassed = bodyAtr >= parameters.minBreakoutBodyAtr && bodyToRange <= parameters.maxBodyToRange && rangeAtr <= parameters.maxBreakoutRangeAtr && volumeRatio >= parameters.minVolumeRatio;
    const buyPassed = parameters.enableBuy && commonPassed && previousClose >= openingRange.low && currentLow < openingRange.low - sweepBuffer && currentClose > openingRange.low + reclaimBuffer && buyCloseLocation >= parameters.minCloseLocation && buyWickBody >= parameters.minRejectionWickBodyRatio;
    const sellPassed = parameters.enableSell && commonPassed && previousClose <= openingRange.high && currentHigh > openingRange.high + sweepBuffer && currentClose < openingRange.high - reclaimBuffer && sellCloseLocation >= parameters.minCloseLocation && sellWickBody >= parameters.minRejectionWickBodyRatio;
    if (!buyPassed && !sellPassed) return noSignal('NO_LONDON_FALSE_BREAK_RECLAIM', 'No London opening-range sweep and reclaim passed rejection filters', parameters, 'NO_SETUP', { openingRange, openingRangeAtr, bodyAtr, bodyToRange, buyWickBody, sellWickBody, volumeRatio });

    const side = buyPassed ? 'BUY' : 'SELL';
    const state = {
      ...openingRange,
      entryAtr: round(entryAtr),
      openingRangeAtr: round(openingRangeAtr),
      bodyAtr: round(bodyAtr),
      bodyToRange: round(bodyToRange),
      rejectionWickBodyRatio: round(side === 'BUY' ? buyWickBody : sellWickBody),
      closeLocation: round(side === 'BUY' ? buyCloseLocation : sellCloseLocation),
      volumeRatio: round(volumeRatio),
      rangeAtr: round(rangeAtr),
      spreadAtr: round(spread.spreadAtr),
      londonHour: currentLondon.hour,
      londonMinute: currentLondon.minute,
    };
    return buildSignal({ side, currentBar, entryCandles, state, parameters });
  }
}

XauusdLondonOpeningRangeFadeV1.XAUUSD_LONDON_OPENING_RANGE_FADE_V1 = XAUUSD_LONDON_OPENING_RANGE_FADE_V1;
XauusdLondonOpeningRangeFadeV1.XAUUSD_LONDON_OPENING_RANGE_FADE_V1_VERSION = XAUUSD_LONDON_OPENING_RANGE_FADE_V1_VERSION;
XauusdLondonOpeningRangeFadeV1.LIVE_BLOCKED_REASON = LIVE_BLOCKED_REASON;
XauusdLondonOpeningRangeFadeV1.DEFAULT_PARAMETERS = DEFAULT_PARAMETERS;
XauusdLondonOpeningRangeFadeV1.DEFAULT_PARAMETER_SCHEMA = DEFAULT_PARAMETER_SCHEMA;
XauusdLondonOpeningRangeFadeV1.normalizeParameters = normalizeParameters;
XauusdLondonOpeningRangeFadeV1.londonParts = londonParts;

module.exports = XauusdLondonOpeningRangeFadeV1;
