const BaseSymbolCustom = require('../BaseSymbolCustom');

const XAUUSD_M15_DONCHIAN_TREND_BREAKOUT_V1 = 'XAUUSD_M15_DONCHIAN_TREND_BREAKOUT_V1';
const XAUUSD_M15_DONCHIAN_TREND_BREAKOUT_V1_VERSION = 1;
const LIVE_BLOCKED_REASON = 'XAUUSD M15 Donchian trend breakout live analysis requires explicit engine approval';

const DEFAULT_PARAMETERS = Object.freeze({
  logicId: XAUUSD_M15_DONCHIAN_TREND_BREAKOUT_V1,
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
  channelBars: 20,
  longChannelBars: 80,
  channelSlopeLookbackBars: 8,
  minChannelSlopeAtr: 0.05,
  minBuyLongChannelPosition: 0.58,
  maxSellLongChannelPosition: 0.42,
  setupAtrPeriod: 14,
  setupAtrRegimePeriod: 80,
  minSetupAtrRegimeRatio: 0.7,
  maxSetupAtrRegimeRatio: 2.2,
  minChannelWidthAtr: 2,
  maxChannelWidthAtr: 12,
  entryAtrPeriod: 14,
  breakoutBufferAtr: 0.05,
  minBreakoutBodyAtr: 0.45,
  minBodyToRange: 0.5,
  minCloseLocation: 0.7,
  maxBreakoutRangeAtr: 2.5,
  volumeLookbackBars: 20,
  minVolumeRatio: 0.9,
  stopLookbackBars: 8,
  stopBufferAtr: 0.15,
  minStopAtr: 0.8,
  maxStopAtr: 1.8,
  targetRewardRisk: 2.5,
  useBreakeven: true,
  breakevenTriggerR: 1,
  useTrailing: true,
  trailingStartR: 1.5,
  trailingDistanceAtr: 1.2,
  maxBarsInTrade: 48,
  maxMinutesInTrade: 240,
  cooldownBarsAfterAnyExit: 3,
  cooldownBarsAfterSL: 12,
  maxDailyTrades: 4,
  maxDailyLosses: 2,
  maxConsecutiveLosses: 2,
  useSpreadFilter: true,
  spreadMaxPoints: 60,
  spreadPointSize: 0.01,
  spreadAtrMaxRatio: 0.2,
  rejectIfSpreadUnavailable: false,
  blockNewsWindow: true,
  debugSignal: true,
});

const LIMITS = Object.freeze({
  channelBars: [6, 96, 1],
  longChannelBars: [24, 240, 1],
  channelSlopeLookbackBars: [2, 40, 1],
  minChannelSlopeAtr: [0, 2, 0.01],
  minBuyLongChannelPosition: [0.5, 0.99, 0.01],
  maxSellLongChannelPosition: [0.01, 0.5, 0.01],
  setupAtrPeriod: [5, 50, 1],
  setupAtrRegimePeriod: [30, 240, 1],
  minSetupAtrRegimeRatio: [0.2, 2, 0.05],
  maxSetupAtrRegimeRatio: [0.5, 6, 0.1],
  minChannelWidthAtr: [0.5, 10, 0.1],
  maxChannelWidthAtr: [2, 30, 0.5],
  entryAtrPeriod: [5, 40, 1],
  breakoutBufferAtr: [0, 0.5, 0.01],
  minBreakoutBodyAtr: [0.1, 3, 0.05],
  minBodyToRange: [0.1, 0.95, 0.01],
  minCloseLocation: [0.5, 0.99, 0.01],
  maxBreakoutRangeAtr: [0.5, 6, 0.1],
  volumeLookbackBars: [5, 80, 1],
  minVolumeRatio: [0, 5, 0.05],
  stopLookbackBars: [2, 30, 1],
  stopBufferAtr: [0, 1, 0.05],
  minStopAtr: [0.2, 4, 0.05],
  maxStopAtr: [0.5, 6, 0.1],
  targetRewardRisk: [0.5, 8, 0.1],
  breakevenTriggerR: [0.3, 4, 0.1],
  trailingStartR: [0.5, 6, 0.1],
  trailingDistanceAtr: [0.2, 5, 0.1],
  maxBarsInTrade: [3, 240, 1],
  maxMinutesInTrade: [15, 1440, 5],
  cooldownBarsAfterAnyExit: [0, 96, 1],
  cooldownBarsAfterSL: [0, 288, 1],
  maxDailyTrades: [0, 20, 1],
  maxDailyLosses: [0, 10, 1],
  maxConsecutiveLosses: [0, 10, 1],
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
function getTime(candle = {}) { return candle.time || candle.timestamp || candle.datetime || null; }
function getEpoch(candle = {}) { const epoch = Date.parse(getTime(candle)); return Number.isFinite(epoch) ? epoch : null; }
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
  parameters.useBreakeven = value.useBreakeven !== false;
  parameters.useTrailing = value.useTrailing !== false;
  parameters.useSpreadFilter = value.useSpreadFilter !== false;
  parameters.rejectIfSpreadUnavailable = value.rejectIfSpreadUnavailable === true;
  parameters.blockNewsWindow = value.blockNewsWindow !== false;
  parameters.debugSignal = value.debugSignal !== false;
  parameters.entrySessionRangesUtc = normalizeRanges(value.entrySessionRangesUtc);
  Object.entries(LIMITS).forEach(([key, [min, max]]) => {
    parameters[key] = clamp(number(parameters[key], DEFAULT_PARAMETERS[key]), min, max);
  });
  [
    'channelBars', 'longChannelBars', 'channelSlopeLookbackBars', 'setupAtrPeriod',
    'setupAtrRegimePeriod', 'entryAtrPeriod', 'volumeLookbackBars', 'stopLookbackBars',
    'maxBarsInTrade', 'cooldownBarsAfterAnyExit', 'cooldownBarsAfterSL', 'maxDailyTrades',
    'maxDailyLosses', 'maxConsecutiveLosses',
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

function timeframeMinutes(value, fallback = 5) {
  const match = String(value || '').trim().toLowerCase().match(/^(\d+)(m|h)$/);
  if (!match) return fallback;
  return match[2] === 'h' ? Number(match[1]) * 60 : Number(match[1]);
}

function getFullyClosedCandles(candles, currentBar, candleTimeframe, currentTimeframe) {
  const currentOpenEpoch = getEpoch(currentBar);
  if (!Number.isFinite(currentOpenEpoch)) return candles.slice();
  const currentCloseEpoch = currentOpenEpoch + timeframeMinutes(currentTimeframe, 5) * 60000;
  const duration = timeframeMinutes(candleTimeframe, 15) * 60000;
  return candles.filter((candle) => {
    const epoch = getEpoch(candle);
    return Number.isFinite(epoch) && epoch + duration <= currentCloseEpoch;
  });
}

function trueRange(current, previous) {
  const currentHigh = high(current);
  const currentLow = low(current);
  const previousClose = previous ? close(previous) : null;
  if (![currentHigh, currentLow].every(Number.isFinite)) return null;
  return Number.isFinite(previousClose)
    ? Math.max(currentHigh - currentLow, Math.abs(currentHigh - previousClose), Math.abs(currentLow - previousClose))
    : currentHigh - currentLow;
}

function atr(candles, period) {
  if (candles.length < period + 1) return null;
  const source = candles.slice(-(period + 1));
  const values = [];
  for (let index = 1; index < source.length; index += 1) values.push(trueRange(source[index], source[index - 1]));
  return values.every(Number.isFinite) ? values.reduce((sum, value) => sum + value, 0) / period : null;
}

function median(values) {
  const sorted = values.filter(Number.isFinite).sort((left, right) => left - right);
  if (!sorted.length) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function channel(candles, bars) {
  const source = candles.slice(-bars);
  const channelHigh = Math.max(...source.map(high).filter(Number.isFinite));
  const channelLow = Math.min(...source.map(low).filter(Number.isFinite));
  return { high: channelHigh, low: channelLow, mid: (channelHigh + channelLow) / 2, bars: source.length };
}

function hourAllowed(candle, ranges) {
  const epoch = getEpoch(candle);
  if (!Number.isFinite(epoch)) return false;
  const hour = new Date(epoch).getUTCHours();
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

function consecutiveLosses(trades) {
  let losses = 0;
  for (let index = trades.length - 1; index >= 0; index -= 1) {
    if (number(trades[index]?.pnl, 0) < 0) losses += 1;
    else break;
  }
  return losses;
}

function guard(context, parameters) {
  if (parameters.cooldownBarsAfterAnyExit > 0 && number(context.barsSinceLastExit, Infinity) < parameters.cooldownBarsAfterAnyExit) return 'COOLDOWN_ACTIVE';
  let barsSinceLastSL = number(context.barsSinceLastSL);
  if (!Number.isFinite(barsSinceLastSL)) {
    const lastStop = [...(context.closedTrades || [])].reverse().find((trade) => String(trade.exitReason || '').toUpperCase().includes('SL'));
    barsSinceLastSL = Number.isFinite(number(lastStop?.exitIndex)) && Number.isFinite(number(context.currentIndex))
      ? number(context.currentIndex) - number(lastStop.exitIndex)
      : Infinity;
  }
  if (parameters.cooldownBarsAfterSL > 0 && barsSinceLastSL < parameters.cooldownBarsAfterSL) return 'COOLDOWN_AFTER_SL_ACTIVE';
  const todayTrades = Array.isArray(context.todayTrades) ? context.todayTrades : [];
  const todayClosed = Array.isArray(context.todayClosedTrades) ? context.todayClosedTrades : todayTrades;
  if (parameters.maxDailyTrades > 0 && todayTrades.length >= parameters.maxDailyTrades) return 'MAX_DAILY_TRADES_REACHED';
  if (parameters.maxDailyLosses > 0 && todayClosed.filter((trade) => number(trade.pnl, 0) < 0).length >= parameters.maxDailyLosses) return 'MAX_DAILY_LOSSES_REACHED';
  if (parameters.maxConsecutiveLosses > 0 && consecutiveLosses(todayClosed) >= parameters.maxConsecutiveLosses) return 'MAX_CONSECUTIVE_LOSSES_REACHED';
  return null;
}

function noSignal(reasonCode, reason, parameters, status = 'NO_SETUP', debug = {}) {
  return {
    signal: 'NONE',
    status,
    reasonCode,
    reason,
    metadata: {
      source: 'symbolCustom',
      symbolCustomName: XAUUSD_M15_DONCHIAN_TREND_BREAKOUT_V1,
      logicName: XAUUSD_M15_DONCHIAN_TREND_BREAKOUT_V1,
      setupType: 'xauusd_m15_donchian_trend_breakout',
      module: 'M15_DONCHIAN_TREND_BREAKOUT',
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
    return { signal: 'CLOSE', status: 'TRIGGERED', reasonCode: 'MAX_BARS_IN_TRADE', reason: 'Donchian breakout reached max bars', metadata: { exitRule: 'MAX_BARS_IN_TRADE' } };
  }
  const currentEpoch = getEpoch(context.currentBar);
  const entryEpoch = Date.parse(context.openPosition.entryTime || context.openPosition.openTime || '');
  if (Number.isFinite(currentEpoch) && Number.isFinite(entryEpoch) && (currentEpoch - entryEpoch) / 60000 >= parameters.maxMinutesInTrade) {
    return { signal: 'CLOSE', status: 'TRIGGERED', reasonCode: 'MAX_MINUTES_IN_TRADE', reason: 'Donchian breakout reached max minutes', metadata: { exitRule: 'MAX_MINUTES_IN_TRADE' } };
  }
  return noSignal('OPEN_POSITION_MANAGED', 'Open position is managed by protective levels and exit plan', parameters);
}

function buildSignal({ side, currentBar, entryCandles, state, parameters }) {
  const entry = close(currentBar);
  const recent = entryCandles.slice(-parameters.stopLookbackBars);
  const structure = side === 'BUY'
    ? Math.min(...recent.map(low).filter(Number.isFinite))
    : Math.max(...recent.map(high).filter(Number.isFinite));
  const rawDistance = side === 'BUY' ? entry - structure : structure - entry;
  const stopDistance = clamp(rawDistance + state.entryAtr * parameters.stopBufferAtr, state.entryAtr * parameters.minStopAtr, state.entryAtr * parameters.maxStopAtr);
  if (![entry, stopDistance].every(Number.isFinite) || stopDistance <= 0) return noSignal('PROTECTIVE_LEVELS_UNAVAILABLE', 'Protective levels unavailable', parameters);
  const sl = side === 'BUY' ? entry - stopDistance : entry + stopDistance;
  const tp = side === 'BUY' ? entry + stopDistance * parameters.targetRewardRisk : entry - stopDistance * parameters.targetRewardRisk;
  const stopAtr = stopDistance / state.entryAtr;
  const exitPlan = {
    breakeven: {
      enabled: parameters.useBreakeven,
      triggerAtrMultiple: round(stopAtr * parameters.breakevenTriggerR),
      includeSpreadCompensation: true,
      extraBufferPips: 0,
    },
    trailing: {
      enabled: parameters.useTrailing,
      startAtrMultiple: round(stopAtr * parameters.trailingStartR),
      distanceAtrMultiple: parameters.trailingDistanceAtr,
      mode: 'structure',
    },
    partials: [],
    timeExit: { maxHoldMinutes: parameters.maxMinutesInTrade, reason: 'XAUUSD_DONCHIAN_TIME_EXIT' },
  };
  const metadata = {
    source: 'symbolCustom',
    symbolCustomName: XAUUSD_M15_DONCHIAN_TREND_BREAKOUT_V1,
    logicName: XAUUSD_M15_DONCHIAN_TREND_BREAKOUT_V1,
    setupType: 'xauusd_m15_donchian_trend_breakout',
    module: 'M15_DONCHIAN_TREND_BREAKOUT',
    side,
    atr: state.entryAtr,
    channelState: clone(state),
    exitPlan,
    debug: parameters.debugSignal ? { parameters: clone(parameters) } : undefined,
  };
  return {
    signal: side,
    status: 'TRIGGERED',
    reason: `${side} M15 Donchian boundary released with aligned channel slope and M5 impulse`,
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
    setupCandleTime: state.setupCandleTime,
    entryCandleTime: getTime(currentBar),
    metadata,
    exitPlan,
    indicatorsSnapshot: { atr: state.entryAtr },
  };
}

class XauusdM15DonchianTrendBreakoutV1 extends BaseSymbolCustom {
  constructor() {
    super({ name: XAUUSD_M15_DONCHIAN_TREND_BREAKOUT_V1, symbol: 'XAUUSD', description: 'XAUUSD rolling M15 Donchian trend breakout with closed-M5 execution.' });
  }

  getDefaultParameterSchema() { return clone(DEFAULT_PARAMETER_SCHEMA); }
  getDefaultParameters() { return clone(DEFAULT_PARAMETERS); }

  analyze(context = {}) {
    const scope = String(context.scope || 'backtest').trim().toLowerCase();
    if (scope === 'live' && context.liveAnalysisAllowed !== true) return { signal: 'NONE', status: 'BLOCKED', reasonCode: 'SYMBOL_CUSTOM_LIVE_NOT_SUPPORTED', reason: LIVE_BLOCKED_REASON };
    const parameters = normalizeParameters(context.parameters || {});
    if (!parameters.enabled) return noSignal('STRATEGY_DISABLED', 'M15 Donchian trend breakout is disabled', parameters, 'DISABLED');
    if (!['backtest', 'paper', 'live'].includes(scope)) return noSignal('SCOPE_NOT_SUPPORTED', 'Scope is not supported', parameters, 'BLOCKED');
    if (String(context.symbol || this.symbol).trim().toUpperCase() !== 'XAUUSD') return noSignal('SYMBOL_NOT_SUPPORTED', 'Strategy supports XAUUSD only', parameters, 'FILTERED');
    const positionExit = openPositionExit(context, parameters);
    if (positionExit) return positionExit;

    const entryCandles = Array.isArray(context.candles?.entry) ? context.candles.entry : [];
    const currentBar = context.currentBar || entryCandles.at(-1) || {};
    const rawSetup = Array.isArray(context.candles?.setup) ? context.candles.setup : [];
    const requiredSetup = Math.max(parameters.longChannelBars, parameters.setupAtrRegimePeriod, parameters.channelBars + parameters.channelSlopeLookbackBars) + 5;
    const setupCandles = getFullyClosedCandles(rawSetup.slice(-(requiredSetup + 10)), currentBar, parameters.setupTimeframe, parameters.entryTimeframe);
    const requiredEntry = Math.max(parameters.entryAtrPeriod + 2, parameters.volumeLookbackBars + 2, parameters.stopLookbackBars);
    if (setupCandles.length < requiredSetup || entryCandles.length < requiredEntry) return noSignal('NOT_ENOUGH_CANDLES', 'Not enough closed M15 or M5 candles', parameters, 'NO_SETUP', { setup: setupCandles.length, entry: entryCandles.length, requiredSetup, requiredEntry });
    if (!hourAllowed(currentBar, parameters.entrySessionRangesUtc)) return noSignal('UTC_SESSION_FILTERED', 'Outside configured breakout session', parameters, 'FILTERED');
    if (parameters.blockNewsWindow && (context.isNewsBlackout || context.newsFilter?.isNewsBlackout)) return noSignal('NEWS_BLACKOUT', 'High-impact news blackout is active', parameters, 'FILTERED');
    const guardReason = guard(context, parameters);
    if (guardReason) return noSignal(guardReason, 'Risk or cooldown guard blocked the signal', parameters, 'FILTERED');

    const setupAtr = atr(setupCandles, parameters.setupAtrPeriod);
    const setupRegimeAtr = atr(setupCandles, parameters.setupAtrRegimePeriod);
    if (!(setupAtr > 0) || !(setupRegimeAtr > 0)) return noSignal('SETUP_ATR_UNAVAILABLE', 'M15 ATR state unavailable', parameters);
    const setupAtrRatio = setupAtr / setupRegimeAtr;
    if (setupAtrRatio < parameters.minSetupAtrRegimeRatio || setupAtrRatio > parameters.maxSetupAtrRegimeRatio) return noSignal('SETUP_ATR_REGIME_FILTERED', 'M15 ATR regime is outside limits', parameters, 'FILTERED', { setupAtrRatio });

    const activeChannel = channel(setupCandles, parameters.channelBars);
    const priorChannel = channel(setupCandles.slice(0, -parameters.channelSlopeLookbackBars), parameters.channelBars);
    const longChannel = channel(setupCandles, parameters.longChannelBars);
    const channelWidthAtr = (activeChannel.high - activeChannel.low) / setupAtr;
    const slopeAtr = (activeChannel.mid - priorChannel.mid) / setupAtr;
    const setupClose = close(setupCandles.at(-1));
    const longPosition = longChannel.high > longChannel.low ? (setupClose - longChannel.low) / (longChannel.high - longChannel.low) : 0.5;
    if (channelWidthAtr < parameters.minChannelWidthAtr || channelWidthAtr > parameters.maxChannelWidthAtr) return noSignal('CHANNEL_WIDTH_FILTERED', 'Donchian channel width is outside limits', parameters, 'FILTERED', { channelWidthAtr });

    const entryAtr = atr(entryCandles, parameters.entryAtrPeriod);
    if (!(entryAtr > 0)) return noSignal('ENTRY_ATR_UNAVAILABLE', 'M5 ATR unavailable', parameters);
    const spread = spreadInfo(currentBar, entryAtr, parameters);
    if (!spread.passed) return noSignal(spread.reasonCode, 'Spread is too wide for Donchian breakout', parameters, 'FILTERED', spread);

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
    const buyTrend = slopeAtr >= parameters.minChannelSlopeAtr && longPosition >= parameters.minBuyLongChannelPosition;
    const sellTrend = slopeAtr <= -parameters.minChannelSlopeAtr && longPosition <= parameters.maxSellLongChannelPosition;
    const buyPassed = parameters.enableBuy && impulsePassed && buyTrend
      && previousClose <= activeChannel.high + buffer
      && currentClose > activeChannel.high + buffer
      && buyCloseLocation >= parameters.minCloseLocation;
    const sellPassed = parameters.enableSell && impulsePassed && sellTrend
      && previousClose >= activeChannel.low - buffer
      && currentClose < activeChannel.low - buffer
      && sellCloseLocation >= parameters.minCloseLocation;
    if (!buyPassed && !sellPassed) return noSignal('NO_DONCHIAN_BREAKOUT_TRIGGER', 'No M5 impulse broke an aligned M15 Donchian boundary', parameters, 'NO_SETUP', { activeChannel, slopeAtr, longPosition, bodyAtr, bodyToRange, volumeRatio, rangeAtr, buyTrend, sellTrend });

    const side = buyPassed ? 'BUY' : 'SELL';
    const state = {
      activeChannel: { high: round(activeChannel.high), low: round(activeChannel.low), mid: round(activeChannel.mid), bars: activeChannel.bars },
      longChannel: { high: round(longChannel.high), low: round(longChannel.low), mid: round(longChannel.mid), bars: longChannel.bars },
      channelWidthAtr: round(channelWidthAtr),
      slopeAtr: round(slopeAtr),
      longChannelPosition: round(longPosition),
      setupAtr: round(setupAtr),
      setupAtrRegimeRatio: round(setupAtrRatio),
      entryAtr: round(entryAtr),
      bodyAtr: round(bodyAtr),
      bodyToRange: round(bodyToRange),
      closeLocation: round(side === 'BUY' ? buyCloseLocation : sellCloseLocation),
      volumeRatio: round(volumeRatio),
      rangeAtr: round(rangeAtr),
      spreadAtr: round(spread.spreadAtr),
      setupCandleTime: getTime(setupCandles.at(-1)),
    };
    return buildSignal({ side, currentBar, entryCandles, state, parameters });
  }
}

XauusdM15DonchianTrendBreakoutV1.XAUUSD_M15_DONCHIAN_TREND_BREAKOUT_V1 = XAUUSD_M15_DONCHIAN_TREND_BREAKOUT_V1;
XauusdM15DonchianTrendBreakoutV1.XAUUSD_M15_DONCHIAN_TREND_BREAKOUT_V1_VERSION = XAUUSD_M15_DONCHIAN_TREND_BREAKOUT_V1_VERSION;
XauusdM15DonchianTrendBreakoutV1.LIVE_BLOCKED_REASON = LIVE_BLOCKED_REASON;
XauusdM15DonchianTrendBreakoutV1.DEFAULT_PARAMETERS = DEFAULT_PARAMETERS;
XauusdM15DonchianTrendBreakoutV1.DEFAULT_PARAMETER_SCHEMA = DEFAULT_PARAMETER_SCHEMA;
XauusdM15DonchianTrendBreakoutV1.normalizeParameters = normalizeParameters;
XauusdM15DonchianTrendBreakoutV1.getFullyClosedCandles = getFullyClosedCandles;
XauusdM15DonchianTrendBreakoutV1.atr = atr;

module.exports = XauusdM15DonchianTrendBreakoutV1;
