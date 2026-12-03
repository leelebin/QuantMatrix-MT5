const BaseSymbolCustom = require('../BaseSymbolCustom');
const PriorDayBreakout = require('./XauusdPriorDayCompressionBreakoutV1');
const LondonRangeHelper = require('./XauusdLondonOpeningRangeFadeV1');
const SqueezeHelpers = require('./XauusdM15SqueezeExpansionV1');

const XAUUSD_LONDON_OPENING_RANGE_BREAKOUT_V1 = 'XAUUSD_LONDON_OPENING_RANGE_BREAKOUT_V1';
const XAUUSD_LONDON_OPENING_RANGE_BREAKOUT_V1_VERSION = 1;
const LIVE_BLOCKED_REASON = 'XAUUSD London opening-range breakout live analysis requires explicit engine approval';

const DEFAULT_PARAMETERS = Object.freeze({
  ...LondonRangeHelper.DEFAULT_PARAMETERS,
  logicId: XAUUSD_LONDON_OPENING_RANGE_BREAKOUT_V1,
  enabled: false,
  breakoutBufferAtr: 0.05,
  minBreakoutBodyAtr: 0.4,
  minBodyToRange: 0.5,
  minCloseLocation: 0.7,
  maxBreakoutRangeAtr: 2.5,
  minVolumeRatio: 0.9,
  minStopAtr: 0.6,
  maxStopAtr: 1.8,
  targetRewardRisk: 2,
  breakevenTriggerR: 0.9,
  maxBarsInTrade: 48,
  maxMinutesInTrade: 240,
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
  parameters.logicId = XAUUSD_LONDON_OPENING_RANGE_BREAKOUT_V1;
  ['londonRangeStartLocalHour', 'londonRangeEndLocalHour', 'londonEntryStartLocalHour', 'londonEntryEndLocalHour', 'minOpeningRangeBars'].forEach((key) => {
    parameters[key] = Math.trunc(clamp(number(value[key], DEFAULT_PARAMETERS[key]), 0, key === 'minOpeningRangeBars' ? 24 : 23));
  });
  parameters.minOpeningRangeAtr = clamp(number(value.minOpeningRangeAtr, DEFAULT_PARAMETERS.minOpeningRangeAtr), 0.5, 20);
  parameters.maxOpeningRangeAtr = clamp(number(value.maxOpeningRangeAtr, DEFAULT_PARAMETERS.maxOpeningRangeAtr), 2, 40);
  return parameters;
}

const DEFAULT_PARAMETER_SCHEMA = Object.freeze(Object.entries(DEFAULT_PARAMETERS).map(([key, defaultValue]) => ({
  key,
  label: key,
  type: Array.isArray(defaultValue) ? 'json' : typeof defaultValue === 'boolean' ? 'boolean' : typeof defaultValue === 'number' ? 'number' : 'string',
  defaultValue: clone(defaultValue),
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
      symbolCustomName: XAUUSD_LONDON_OPENING_RANGE_BREAKOUT_V1,
      logicName: XAUUSD_LONDON_OPENING_RANGE_BREAKOUT_V1,
      setupType: 'xauusd_london_opening_range_breakout',
      module: 'LONDON_OPENING_RANGE_BREAKOUT',
      reasonCode,
      debug: parameters?.debugSignal ? clone(debug) : undefined,
    },
  };
}

function openPositionExit(context, parameters) {
  if (!context.openPosition) return null;
  const currentIndex = number(context.currentIndex);
  const entryIndex = number(context.openPosition.entryIndex);
  if (Number.isFinite(currentIndex) && Number.isFinite(entryIndex) && currentIndex - entryIndex >= parameters.maxBarsInTrade) return { signal: 'CLOSE', status: 'TRIGGERED', reasonCode: 'MAX_BARS_IN_TRADE', reason: 'London opening-range breakout reached max bars', metadata: { exitRule: 'MAX_BARS_IN_TRADE' } };
  const currentEpoch = epoch(context.currentBar);
  const entryEpoch = Date.parse(context.openPosition.entryTime || context.openPosition.openTime || '');
  if (Number.isFinite(currentEpoch) && Number.isFinite(entryEpoch) && (currentEpoch - entryEpoch) / 60000 >= parameters.maxMinutesInTrade) return { signal: 'CLOSE', status: 'TRIGGERED', reasonCode: 'MAX_MINUTES_IN_TRADE', reason: 'London opening-range breakout reached max minutes', metadata: { exitRule: 'MAX_MINUTES_IN_TRADE' } };
  return noSignal('OPEN_POSITION_MANAGED', 'Open London breakout is managed by protective levels and exit plan', parameters);
}

function buildSignal({ side, currentBar, entryCandles, state, parameters }) {
  const entry = close(currentBar);
  const recent = entryCandles.slice(-parameters.stopLookbackBars);
  const structure = side === 'BUY' ? Math.min(...recent.map(low).filter(Number.isFinite)) : Math.max(...recent.map(high).filter(Number.isFinite));
  const rawDistance = side === 'BUY' ? entry - structure : structure - entry;
  const stopDistance = clamp(rawDistance + state.entryAtr * parameters.stopBufferAtr, state.entryAtr * parameters.minStopAtr, state.entryAtr * parameters.maxStopAtr);
  if (![entry, stopDistance].every(Number.isFinite) || stopDistance <= 0) return noSignal('PROTECTIVE_LEVELS_UNAVAILABLE', 'London breakout protective levels unavailable', parameters);
  const sl = side === 'BUY' ? entry - stopDistance : entry + stopDistance;
  const tp = side === 'BUY' ? entry + stopDistance * parameters.targetRewardRisk : entry - stopDistance * parameters.targetRewardRisk;
  const stopAtr = stopDistance / state.entryAtr;
  const exitPlan = {
    breakeven: { enabled: parameters.useBreakeven, triggerAtrMultiple: round(stopAtr * parameters.breakevenTriggerR), includeSpreadCompensation: true, extraBufferPips: 0 },
    trailing: { enabled: false },
    partials: [],
    timeExit: { maxHoldMinutes: parameters.maxMinutesInTrade, reason: 'XAUUSD_LONDON_OPENING_RANGE_BREAKOUT_TIME_EXIT' },
  };
  const metadata = {
    source: 'symbolCustom',
    symbolCustomName: XAUUSD_LONDON_OPENING_RANGE_BREAKOUT_V1,
    logicName: XAUUSD_LONDON_OPENING_RANGE_BREAKOUT_V1,
    setupType: 'xauusd_london_opening_range_breakout',
    module: 'LONDON_OPENING_RANGE_BREAKOUT',
    side,
    atr: state.entryAtr,
    londonState: clone(state),
    exitPlan,
    debug: parameters.debugSignal ? { parameters: clone(parameters) } : undefined,
  };
  return {
    signal: side,
    status: 'TRIGGERED',
    reason: `${side} M5 impulse closed through the DST-aware London opening range`,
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

class XauusdLondonOpeningRangeBreakoutV1 extends BaseSymbolCustom {
  constructor() {
    super({ name: XAUUSD_LONDON_OPENING_RANGE_BREAKOUT_V1, symbol: 'XAUUSD', description: 'XAUUSD DST-aware London opening-range breakout continuation.' });
    this.rangeHelper = new LondonRangeHelper();
  }

  getDefaultParameterSchema() { return clone(DEFAULT_PARAMETER_SCHEMA); }
  getDefaultParameters() { return clone(DEFAULT_PARAMETERS); }

  analyze(context = {}) {
    const scope = String(context.scope || 'backtest').trim().toLowerCase();
    if (scope === 'live' && context.liveAnalysisAllowed !== true) return { signal: 'NONE', status: 'BLOCKED', reasonCode: 'SYMBOL_CUSTOM_LIVE_NOT_SUPPORTED', reason: LIVE_BLOCKED_REASON };
    const parameters = normalizeParameters(context.parameters || {});
    if (!parameters.enabled) return noSignal('STRATEGY_DISABLED', 'London opening-range breakout is disabled', parameters, 'DISABLED');
    if (!['backtest', 'paper', 'live'].includes(scope)) return noSignal('SCOPE_NOT_SUPPORTED', 'Scope is not supported', parameters, 'BLOCKED');
    if (String(context.symbol || this.symbol).trim().toUpperCase() !== 'XAUUSD') return noSignal('SYMBOL_NOT_SUPPORTED', 'Strategy supports XAUUSD only', parameters, 'FILTERED');
    const positionExit = openPositionExit(context, parameters);
    if (positionExit) return positionExit;

    const entryCandles = Array.isArray(context.candles?.entry) ? context.candles.entry : [];
    const currentBar = context.currentBar || entryCandles.at(-1) || {};
    const currentLondon = LondonRangeHelper.londonParts(currentBar);
    if (!currentLondon || currentLondon.hour < parameters.londonEntryStartLocalHour || currentLondon.hour >= parameters.londonEntryEndLocalHour) return noSignal('LONDON_SESSION_FILTERED', 'Outside London-local breakout session', parameters, 'FILTERED', currentLondon);
    const requiredEntry = Math.max(parameters.entryAtrPeriod + 2, parameters.volumeLookbackBars + 2, parameters.stopLookbackBars);
    if (entryCandles.length < requiredEntry) return noSignal('NOT_ENOUGH_ENTRY_CANDLES', 'Not enough M5 candles', parameters);
    if (parameters.blockNewsWindow && (context.isNewsBlackout || context.newsFilter?.isNewsBlackout)) return noSignal('NEWS_BLACKOUT', 'High-impact news blackout is active', parameters, 'FILTERED');
    const todayTrades = Array.isArray(context.todayTrades) ? context.todayTrades : [];
    if (parameters.maxDailyTrades > 0 && todayTrades.length >= parameters.maxDailyTrades) return noSignal('MAX_DAILY_TRADES_REACHED', 'Daily trade cap reached', parameters, 'FILTERED');
    const todayClosed = Array.isArray(context.todayClosedTrades) ? context.todayClosedTrades : todayTrades;
    if (parameters.maxDailyLosses > 0 && todayClosed.filter((trade) => number(trade.pnl, 0) < 0).length >= parameters.maxDailyLosses) return noSignal('MAX_DAILY_LOSSES_REACHED', 'Daily loss cap reached', parameters, 'FILTERED');

    const openingRange = this.rangeHelper.getOpeningRange(entryCandles, currentBar, parameters);
    if (!openingRange || openingRange.bars < parameters.minOpeningRangeBars) return noSignal('OPENING_RANGE_UNAVAILABLE', 'London opening range is incomplete', parameters);
    const entryAtr = SqueezeHelpers.atr(entryCandles, parameters.entryAtrPeriod);
    if (!(entryAtr > 0)) return noSignal('ENTRY_ATR_UNAVAILABLE', 'M5 ATR unavailable', parameters);
    const openingRangeAtr = (openingRange.high - openingRange.low) / entryAtr;
    if (openingRangeAtr < parameters.minOpeningRangeAtr || openingRangeAtr > parameters.maxOpeningRangeAtr) return noSignal('OPENING_RANGE_ATR_FILTERED', 'London opening range is outside ATR limits', parameters, 'FILTERED', { openingRangeAtr });
    const spread = spreadInfo(currentBar, entryAtr, parameters);
    if (!spread.passed) return noSignal(spread.reasonCode, 'Spread is too wide for London breakout', parameters, 'FILTERED', spread);

    const previousBar = entryCandles.at(-2) || {};
    const currentOpen = open(currentBar);
    const currentClose = close(currentBar);
    const currentHigh = high(currentBar);
    const currentLow = low(currentBar);
    const previousClose = close(previousBar);
    const range = currentHigh - currentLow;
    const body = Math.abs(currentClose - currentOpen);
    if (![currentOpen, currentClose, currentHigh, currentLow, previousClose, range, body].every(Number.isFinite) || range <= 0) return noSignal('ENTRY_CANDLE_INVALID', 'M5 breakout candle invalid', parameters);
    const bodyAtr = body / entryAtr;
    const bodyToRange = body / range;
    const buyCloseLocation = (currentClose - currentLow) / range;
    const sellCloseLocation = (currentHigh - currentClose) / range;
    const volumeMedian = median(entryCandles.slice(-(parameters.volumeLookbackBars + 1), -1).map(volume));
    const volumeRatio = volumeMedian > 0 ? volume(currentBar) / volumeMedian : 1;
    const rangeAtr = range / entryAtr;
    const buffer = entryAtr * parameters.breakoutBufferAtr;
    const commonPassed = bodyAtr >= parameters.minBreakoutBodyAtr && bodyToRange >= parameters.minBodyToRange && rangeAtr <= parameters.maxBreakoutRangeAtr && volumeRatio >= parameters.minVolumeRatio;
    const buyPassed = parameters.enableBuy && commonPassed && previousClose <= openingRange.high + buffer && currentClose > openingRange.high + buffer && buyCloseLocation >= parameters.minCloseLocation;
    const sellPassed = parameters.enableSell && commonPassed && previousClose >= openingRange.low - buffer && currentClose < openingRange.low - buffer && sellCloseLocation >= parameters.minCloseLocation;
    if (!buyPassed && !sellPassed) return noSignal('NO_LONDON_OPENING_RANGE_BREAKOUT', 'No M5 impulse closed through the London opening range', parameters, 'NO_SETUP', { openingRange, openingRangeAtr, bodyAtr, bodyToRange, volumeRatio, rangeAtr });

    const side = buyPassed ? 'BUY' : 'SELL';
    const state = {
      ...openingRange,
      entryAtr: round(entryAtr),
      openingRangeAtr: round(openingRangeAtr),
      bodyAtr: round(bodyAtr),
      bodyToRange: round(bodyToRange),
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

XauusdLondonOpeningRangeBreakoutV1.XAUUSD_LONDON_OPENING_RANGE_BREAKOUT_V1 = XAUUSD_LONDON_OPENING_RANGE_BREAKOUT_V1;
XauusdLondonOpeningRangeBreakoutV1.XAUUSD_LONDON_OPENING_RANGE_BREAKOUT_V1_VERSION = XAUUSD_LONDON_OPENING_RANGE_BREAKOUT_V1_VERSION;
XauusdLondonOpeningRangeBreakoutV1.LIVE_BLOCKED_REASON = LIVE_BLOCKED_REASON;
XauusdLondonOpeningRangeBreakoutV1.DEFAULT_PARAMETERS = DEFAULT_PARAMETERS;
XauusdLondonOpeningRangeBreakoutV1.DEFAULT_PARAMETER_SCHEMA = DEFAULT_PARAMETER_SCHEMA;
XauusdLondonOpeningRangeBreakoutV1.normalizeParameters = normalizeParameters;

module.exports = XauusdLondonOpeningRangeBreakoutV1;
