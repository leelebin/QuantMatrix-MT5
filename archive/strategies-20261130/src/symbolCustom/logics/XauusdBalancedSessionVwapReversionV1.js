const BaseSymbolCustom = require('../BaseSymbolCustom');

const XAUUSD_BALANCED_SESSION_VWAP_REVERSION_V1 = 'XAUUSD_BALANCED_SESSION_VWAP_REVERSION_V1';
const XAUUSD_BALANCED_SESSION_VWAP_REVERSION_V1_VERSION = 1;
const CANDIDATE_PRESET = 'xauusd_m5_m15_balanced_session_vwap_reversion_v1';
const LIVE_BLOCKED_REASON = 'XAUUSD balanced-session VWAP reversion live analysis requires explicit engine approval';

const DEFAULT_PARAMETERS = Object.freeze({
  logicId: XAUUSD_BALANCED_SESSION_VWAP_REVERSION_V1,
  mode: 'SYMBOLCUSTOM',
  source: 'symbolCustom',
  symbol: 'XAUUSD',
  enabled: false,
  setupTimeframe: '15m',
  entryTimeframe: '5m',
  higherTimeframe: '15m',
  enableBuy: true,
  enableSell: true,
  sessionDefinitionsUtc: [
    { name: 'LONDON_BALANCE', anchorHour: 7, entryStartHour: 9, entryEndHour: 12 },
    { name: 'NEW_YORK_BALANCE', anchorHour: 13, entryStartHour: 16, entryEndHour: 19 },
  ],
  minSessionBars: 12,
  minVwapCrosses: 2,
  crossingToleranceAtr: 0.08,
  atrPeriod: 14,
  shortAtrPeriod: 5,
  longAtrPeriod: 60,
  minAtrRatio: 0.55,
  maxAtrRatio: 1.55,
  setupEfficiencyLookbackBars: 20,
  maxDirectionalEfficiency: 0.34,
  maxSetupDisplacementAtr: 2.2,
  allowTrendAlignedBuy: false,
  allowTrendAlignedSell: false,
  minTrendAlignedDisplacementAtr: 0.5,
  maxTrendAlignedDisplacementAtr: 5,
  maxTrendAlignedEfficiency: 0.72,
  minSessionRangeAtr: 1.2,
  maxSessionRangeAtr: 5,
  minDeviationAtr: 1.25,
  maxDeviationAtr: 3.5,
  minDeviationZ: 1.35,
  minRemainingDeviationAtr: 0.65,
  minReversionProgressAtr: 0.08,
  minConfirmBodyToRange: 0.12,
  maxConfirmRangeAtr: 1.4,
  stopLookbackBars: 4,
  stopBufferAtr: 0.18,
  minStopAtr: 0.65,
  maxStopAtr: 1.6,
  minTargetR: 0.85,
  maxTargetR: 2.5,
  maxBarsInTrade: 18,
  maxMinutesInTrade: 90,
  cooldownBarsAfterAnyExit: 6,
  cooldownBarsAfterSL: 18,
  maxDailyTrades: 2,
  maxDailyLosses: 2,
  maxConsecutiveLosses: 2,
  maxTradesPerSession: 1,
  useSpreadFilter: true,
  spreadMaxPoints: 60,
  spreadPointSize: 0.01,
  spreadAtrMaxRatio: 0.12,
  rejectIfSpreadUnavailable: false,
  blockNewsWindow: true,
  minSignalScore: 68,
  debugSignal: true,
});

const PARAMETER_LIMITS = Object.freeze({
  minSessionBars: [6, 48, 1],
  minVwapCrosses: [0, 12, 1],
  crossingToleranceAtr: [0, 0.5, 0.01],
  atrPeriod: [5, 40, 1],
  shortAtrPeriod: [3, 20, 1],
  longAtrPeriod: [20, 240, 5],
  minAtrRatio: [0, 2, 0.05],
  maxAtrRatio: [0.5, 5, 0.05],
  setupEfficiencyLookbackBars: [8, 80, 1],
  maxDirectionalEfficiency: [0.05, 1, 0.01],
  maxSetupDisplacementAtr: [0.5, 8, 0.1],
  minTrendAlignedDisplacementAtr: [0, 4, 0.1],
  maxTrendAlignedDisplacementAtr: [1, 12, 0.1],
  maxTrendAlignedEfficiency: [0.1, 1, 0.01],
  minSessionRangeAtr: [0, 5, 0.1],
  maxSessionRangeAtr: [1, 12, 0.1],
  minDeviationAtr: [0.5, 4, 0.05],
  maxDeviationAtr: [1, 8, 0.1],
  minDeviationZ: [0.5, 4, 0.05],
  minRemainingDeviationAtr: [0.1, 2.5, 0.05],
  minReversionProgressAtr: [0, 1, 0.01],
  minConfirmBodyToRange: [0, 0.9, 0.01],
  maxConfirmRangeAtr: [0.3, 5, 0.1],
  stopLookbackBars: [2, 16, 1],
  stopBufferAtr: [0, 1, 0.01],
  minStopAtr: [0.2, 3, 0.05],
  maxStopAtr: [0.5, 5, 0.05],
  minTargetR: [0.3, 3, 0.05],
  maxTargetR: [0.5, 6, 0.1],
  maxBarsInTrade: [3, 72, 1],
  maxMinutesInTrade: [15, 360, 5],
  cooldownBarsAfterAnyExit: [0, 96, 1],
  cooldownBarsAfterSL: [0, 160, 1],
  maxDailyTrades: [0, 12, 1],
  maxDailyLosses: [0, 8, 1],
  maxConsecutiveLosses: [0, 8, 1],
  maxTradesPerSession: [0, 4, 1],
  spreadMaxPoints: [1, 300, 1],
  spreadPointSize: [0.00001, 10, 0.00001],
  spreadAtrMaxRatio: [0.005, 1, 0.005],
  minSignalScore: [40, 95, 1],
});

function clone(value) {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value));
}

function number(value, fallback = null) {
  if (value === null || value === undefined || value === '') return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function round(value, digits = 4) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Number(parsed.toFixed(digits)) : null;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function getTime(candle = {}) {
  return candle.time || candle.timestamp || candle.datetime || null;
}

function getEpoch(candle = {}) {
  const epoch = Date.parse(getTime(candle));
  return Number.isFinite(epoch) ? epoch : null;
}

function timeframeToMinutes(value, fallback = 5) {
  const match = String(value || '').trim().toLowerCase().match(/^(\d+)(m|h)$/);
  if (!match) return fallback;
  const amount = Number(match[1]);
  return match[2] === 'h' ? amount * 60 : amount;
}

function getFullyClosedCandles(candles = [], currentBar = {}, candleTimeframe = '15m', currentTimeframe = '5m') {
  const currentOpenEpoch = getEpoch(currentBar);
  if (!Number.isFinite(currentOpenEpoch)) return candles.slice();
  const currentCloseEpoch = currentOpenEpoch + timeframeToMinutes(currentTimeframe, 5) * 60000;
  const candleDurationMs = timeframeToMinutes(candleTimeframe, 15) * 60000;
  return candles.filter((candle) => {
    const candleOpenEpoch = getEpoch(candle);
    return Number.isFinite(candleOpenEpoch) && candleOpenEpoch + candleDurationMs <= currentCloseEpoch;
  });
}

function getOpen(candle = {}) {
  return number(candle.open);
}

function getHigh(candle = {}) {
  return number(candle.high);
}

function getLow(candle = {}) {
  return number(candle.low);
}

function getClose(candle = {}) {
  return number(candle.close);
}

function getVolume(candle = {}) {
  return Math.max(1, number(candle.tickVolume ?? candle.tick_volume ?? candle.volume, 1));
}

function normalizeSessionDefinitions(value) {
  const source = Array.isArray(value) ? value : DEFAULT_PARAMETERS.sessionDefinitionsUtc;
  const normalized = source.map((session, index) => {
    const anchorHour = clamp(Math.trunc(number(session?.anchorHour, 0)), 0, 23);
    const entryStartHour = clamp(Math.trunc(number(session?.entryStartHour, anchorHour)), 0, 23);
    const entryEndHour = clamp(Math.trunc(number(session?.entryEndHour, entryStartHour + 1)), 1, 24);
    return {
      name: String(session?.name || `SESSION_${index + 1}`).trim() || `SESSION_${index + 1}`,
      anchorHour,
      entryStartHour,
      entryEndHour: Math.max(entryStartHour + 1, entryEndHour),
    };
  }).filter((session) => session.entryEndHour > session.entryStartHour);
  return normalized.length ? normalized : clone(DEFAULT_PARAMETERS.sessionDefinitionsUtc);
}

function normalizeParameters(value = {}) {
  const parameters = { ...clone(DEFAULT_PARAMETERS), ...clone(value) };
  parameters.enabled = value.enabled === true;
  parameters.enableBuy = value.enableBuy !== false;
  parameters.enableSell = value.enableSell !== false;
  parameters.allowTrendAlignedBuy = value.allowTrendAlignedBuy === true;
  parameters.allowTrendAlignedSell = value.allowTrendAlignedSell === true;
  parameters.useSpreadFilter = value.useSpreadFilter !== false;
  parameters.rejectIfSpreadUnavailable = value.rejectIfSpreadUnavailable === true;
  parameters.blockNewsWindow = value.blockNewsWindow !== false;
  parameters.debugSignal = value.debugSignal !== false;
  parameters.sessionDefinitionsUtc = normalizeSessionDefinitions(value.sessionDefinitionsUtc);
  Object.entries(PARAMETER_LIMITS).forEach(([key, [min, max]]) => {
    parameters[key] = clamp(number(parameters[key], DEFAULT_PARAMETERS[key]), min, max);
  });
  parameters.minSessionBars = Math.trunc(parameters.minSessionBars);
  parameters.minVwapCrosses = Math.trunc(parameters.minVwapCrosses);
  parameters.atrPeriod = Math.trunc(parameters.atrPeriod);
  parameters.shortAtrPeriod = Math.trunc(parameters.shortAtrPeriod);
  parameters.longAtrPeriod = Math.trunc(parameters.longAtrPeriod);
  parameters.setupEfficiencyLookbackBars = Math.trunc(parameters.setupEfficiencyLookbackBars);
  parameters.stopLookbackBars = Math.trunc(parameters.stopLookbackBars);
  parameters.maxBarsInTrade = Math.trunc(parameters.maxBarsInTrade);
  parameters.cooldownBarsAfterAnyExit = Math.trunc(parameters.cooldownBarsAfterAnyExit);
  parameters.cooldownBarsAfterSL = Math.trunc(parameters.cooldownBarsAfterSL);
  parameters.maxDailyTrades = Math.trunc(parameters.maxDailyTrades);
  parameters.maxDailyLosses = Math.trunc(parameters.maxDailyLosses);
  parameters.maxConsecutiveLosses = Math.trunc(parameters.maxConsecutiveLosses);
  parameters.maxTradesPerSession = Math.trunc(parameters.maxTradesPerSession);
  return parameters;
}

function buildParameterSchema() {
  return Object.entries(DEFAULT_PARAMETERS).map(([key, defaultValue]) => {
    const type = Array.isArray(defaultValue) || (defaultValue && typeof defaultValue === 'object')
      ? 'json'
      : typeof defaultValue === 'boolean'
        ? 'boolean'
        : typeof defaultValue === 'number'
          ? 'number'
          : 'string';
    const limits = PARAMETER_LIMITS[key];
    return {
      key,
      label: key,
      type,
      defaultValue: clone(defaultValue),
      ...(limits ? { min: limits[0], max: limits[1], step: limits[2] } : {}),
    };
  });
}

const DEFAULT_PARAMETER_SCHEMA = Object.freeze(buildParameterSchema());

function calculateTrueRange(current = {}, previous = null) {
  const high = getHigh(current);
  const low = getLow(current);
  if (!Number.isFinite(high) || !Number.isFinite(low)) return null;
  const previousClose = previous ? getClose(previous) : null;
  if (!Number.isFinite(previousClose)) return high - low;
  return Math.max(high - low, Math.abs(high - previousClose), Math.abs(low - previousClose));
}

function calculateSimpleAtr(candles = [], period = 14) {
  if (!Array.isArray(candles) || candles.length < period + 1) return null;
  const start = candles.length - period;
  let total = 0;
  let samples = 0;
  for (let index = start; index < candles.length; index += 1) {
    const value = calculateTrueRange(candles[index], candles[index - 1]);
    if (Number.isFinite(value)) {
      total += value;
      samples += 1;
    }
  }
  return samples === period ? total / samples : null;
}

function calculateEfficiency(candles = [], lookbackBars = 20) {
  if (!Array.isArray(candles) || candles.length < lookbackBars + 1) return null;
  const slice = candles.slice(-(lookbackBars + 1));
  const first = getClose(slice[0]);
  const last = getClose(slice[slice.length - 1]);
  if (!Number.isFinite(first) || !Number.isFinite(last)) return null;
  let path = 0;
  for (let index = 1; index < slice.length; index += 1) {
    const current = getClose(slice[index]);
    const previous = getClose(slice[index - 1]);
    if (!Number.isFinite(current) || !Number.isFinite(previous)) return null;
    path += Math.abs(current - previous);
  }
  return path > 0 ? Math.abs(last - first) / path : 0;
}

function getUtcParts(candle = {}) {
  const epoch = getEpoch(candle);
  if (!Number.isFinite(epoch)) return null;
  const date = new Date(epoch);
  return {
    epoch,
    year: date.getUTCFullYear(),
    month: date.getUTCMonth(),
    day: date.getUTCDate(),
    hour: date.getUTCHours(),
    minute: date.getUTCMinutes(),
  };
}

function getActiveSession(currentBar = {}, parameters = {}) {
  const parts = getUtcParts(currentBar);
  if (!parts) return null;
  const minuteOfDay = parts.hour * 60 + parts.minute;
  const definition = parameters.sessionDefinitionsUtc.find((session) => (
    minuteOfDay >= session.entryStartHour * 60 && minuteOfDay < session.entryEndHour * 60
  ));
  if (!definition) return null;
  const dayStart = Date.UTC(parts.year, parts.month, parts.day);
  const anchorEpoch = dayStart + definition.anchorHour * 60 * 60 * 1000;
  return {
    ...definition,
    key: `${new Date(dayStart).toISOString().slice(0, 10)}:${definition.name}`,
    anchorEpoch,
    entryStartEpoch: dayStart + definition.entryStartHour * 60 * 60 * 1000,
    entryEndEpoch: dayStart + definition.entryEndHour * 60 * 60 * 1000,
  };
}

function getSessionCandles(candles = [], session = null, currentEpoch = null) {
  if (!session || !Number.isFinite(currentEpoch)) return [];
  const result = [];
  for (let index = candles.length - 1; index >= 0; index -= 1) {
    const candle = candles[index];
    const epoch = getEpoch(candle);
    if (!Number.isFinite(epoch) || epoch > currentEpoch) continue;
    if (epoch < session.anchorEpoch) break;
    result.push(candle);
  }
  return result.reverse();
}

function calculateSessionStats(candles = [], atr = null, parameters = {}) {
  if (!candles.length || !Number.isFinite(atr) || atr <= 0) return null;
  let priceVolume = 0;
  let totalVolume = 0;
  let high = -Infinity;
  let low = Infinity;
  const closes = [];
  candles.forEach((candle) => {
    const close = getClose(candle);
    const candleHigh = getHigh(candle);
    const candleLow = getLow(candle);
    if (![close, candleHigh, candleLow].every(Number.isFinite)) return;
    const volume = getVolume(candle);
    priceVolume += close * volume;
    totalVolume += volume;
    high = Math.max(high, candleHigh);
    low = Math.min(low, candleLow);
    closes.push(close);
  });
  if (!closes.length || totalVolume <= 0 || !Number.isFinite(high) || !Number.isFinite(low)) return null;
  const vwap = priceVolume / totalVolume;
  const variance = closes.reduce((sum, close) => sum + ((close - vwap) ** 2), 0) / closes.length;
  const standardDeviation = Math.sqrt(Math.max(0, variance));
  const tolerance = atr * parameters.crossingToleranceAtr;
  let crossings = 0;
  let priorSide = 0;
  closes.forEach((close) => {
    const side = close > vwap + tolerance ? 1 : close < vwap - tolerance ? -1 : 0;
    if (side !== 0 && priorSide !== 0 && side !== priorSide) crossings += 1;
    if (side !== 0) priorSide = side;
  });
  return {
    bars: candles.length,
    vwap,
    standardDeviation,
    high,
    low,
    range: high - low,
    rangeAtr: (high - low) / atr,
    crossings,
  };
}

function getSpreadInfo(currentBar = {}, atr = null, parameters = {}) {
  if (!parameters.useSpreadFilter) {
    return { passed: true, spread: null, spreadPoints: null, spreadAtr: null, source: 'disabled', score: 8 };
  }
  const explicitPrice = number(currentBar.spreadPrice);
  const rawPoints = number(currentBar.spread ?? currentBar.spreadPoints ?? currentBar.spread_points);
  const spread = Number.isFinite(explicitPrice)
    ? explicitPrice
    : Number.isFinite(rawPoints)
      ? rawPoints * parameters.spreadPointSize
      : null;
  const spreadPoints = Number.isFinite(rawPoints)
    ? rawPoints
    : Number.isFinite(spread) && parameters.spreadPointSize > 0
      ? spread / parameters.spreadPointSize
      : null;
  const spreadAtr = Number.isFinite(spread) && Number.isFinite(atr) && atr > 0 ? spread / atr : null;
  if (!Number.isFinite(spread)) {
    return {
      passed: !parameters.rejectIfSpreadUnavailable,
      reasonCode: parameters.rejectIfSpreadUnavailable ? 'SPREAD_UNAVAILABLE' : null,
      spread: null,
      spreadPoints: null,
      spreadAtr: null,
      source: 'unavailable',
      score: parameters.rejectIfSpreadUnavailable ? 0 : 4,
    };
  }
  if (Number.isFinite(spreadPoints) && spreadPoints > parameters.spreadMaxPoints) {
    return { passed: false, reasonCode: 'SPREAD_TOO_WIDE', spread, spreadPoints, spreadAtr, source: Number.isFinite(explicitPrice) ? 'spreadPrice' : 'points', score: 0 };
  }
  if (Number.isFinite(spreadAtr) && spreadAtr > parameters.spreadAtrMaxRatio) {
    return { passed: false, reasonCode: 'SPREAD_TOO_WIDE_ATR', spread, spreadPoints, spreadAtr, source: Number.isFinite(explicitPrice) ? 'spreadPrice' : 'points', score: 0 };
  }
  return { passed: true, reasonCode: null, spread, spreadPoints, spreadAtr, source: Number.isFinite(explicitPrice) ? 'spreadPrice' : 'points', score: 8 };
}

function getConsecutiveLosses(trades = []) {
  let count = 0;
  for (let index = trades.length - 1; index >= 0; index -= 1) {
    if (number(trades[index]?.pnl, 0) < 0) count += 1;
    else break;
  }
  return count;
}

function getTradeSessionKey(trade = {}) {
  return trade.executionSignal?.metadata?.sessionKey
    || trade.metadata?.sessionKey
    || trade.sessionKey
    || null;
}

function checkGuards(context = {}, parameters = {}, session = null) {
  if (parameters.cooldownBarsAfterAnyExit > 0 && number(context.barsSinceLastExit, Infinity) < parameters.cooldownBarsAfterAnyExit) {
    return { blocked: true, reasonCode: 'COOLDOWN_ACTIVE', reason: 'Cooldown active after previous exit' };
  }
  let barsSinceLastSL = number(context.barsSinceLastSL);
  if (!Number.isFinite(barsSinceLastSL)) {
    const currentIndex = number(context.currentIndex);
    const lastStop = [...(Array.isArray(context.closedTrades) ? context.closedTrades : [])]
      .reverse()
      .find((trade) => String(trade?.exitReason || '').toUpperCase().includes('SL'));
    const stopExitIndex = number(lastStop?.exitIndex);
    barsSinceLastSL = Number.isFinite(currentIndex) && Number.isFinite(stopExitIndex)
      ? currentIndex - stopExitIndex
      : Infinity;
  }
  if (parameters.cooldownBarsAfterSL > 0 && barsSinceLastSL < parameters.cooldownBarsAfterSL) {
    return { blocked: true, reasonCode: 'COOLDOWN_AFTER_SL_ACTIVE', reason: 'Cooldown active after stop loss' };
  }
  const todayTrades = Array.isArray(context.todayTrades) ? context.todayTrades : [];
  const todayClosedTrades = Array.isArray(context.todayClosedTrades) ? context.todayClosedTrades : todayTrades;
  if (parameters.maxDailyTrades > 0 && todayTrades.length >= parameters.maxDailyTrades) {
    return { blocked: true, reasonCode: 'MAX_DAILY_TRADES_REACHED', reason: 'Maximum daily trades reached' };
  }
  const todayLosses = todayClosedTrades.filter((trade) => number(trade?.pnl, 0) < 0).length;
  if (parameters.maxDailyLosses > 0 && todayLosses >= parameters.maxDailyLosses) {
    return { blocked: true, reasonCode: 'MAX_DAILY_LOSSES_REACHED', reason: 'Maximum daily losses reached' };
  }
  const consecutiveLosses = getConsecutiveLosses(todayClosedTrades);
  if (parameters.maxConsecutiveLosses > 0 && consecutiveLosses >= parameters.maxConsecutiveLosses) {
    return { blocked: true, reasonCode: 'MAX_CONSECUTIVE_LOSSES_REACHED', reason: 'Maximum consecutive losses reached' };
  }
  const sessionTrades = session
    ? todayTrades.filter((trade) => getTradeSessionKey(trade) === session.key).length
    : 0;
  if (parameters.maxTradesPerSession > 0 && sessionTrades >= parameters.maxTradesPerSession) {
    return { blocked: true, reasonCode: 'MAX_SESSION_TRADES_REACHED', reason: 'Maximum trades for this session reached' };
  }
  return { blocked: false, todayTrades: todayTrades.length, todayLosses, consecutiveLosses, sessionTrades };
}

function buildNoSignal({ reasonCode, reason, status = 'NO_SETUP', parameters = {}, debug = {}, side = null }) {
  return {
    signal: 'NONE',
    status,
    reasonCode,
    reason,
    side,
    metadata: {
      source: 'symbolCustom',
      symbolCustomName: XAUUSD_BALANCED_SESSION_VWAP_REVERSION_V1,
      logicName: XAUUSD_BALANCED_SESSION_VWAP_REVERSION_V1,
      setupType: 'xauusd_balanced_session_vwap_reversion',
      module: 'BALANCED_SESSION_VALUE_REVERSION',
      candidatePreset: CANDIDATE_PRESET,
      reasonCode,
      debug: parameters.debugSignal ? clone(debug) : undefined,
    },
  };
}

function buildCloseSignal(reasonCode, reason, details = {}) {
  return {
    signal: 'CLOSE',
    status: 'TRIGGERED',
    reasonCode,
    reason,
    metadata: {
      source: 'symbolCustom',
      symbolCustomName: XAUUSD_BALANCED_SESSION_VWAP_REVERSION_V1,
      logicName: XAUUSD_BALANCED_SESSION_VWAP_REVERSION_V1,
      setupType: 'xauusd_balanced_session_vwap_reversion',
      module: 'BALANCED_SESSION_POSITION_GUARD',
      exitRule: reasonCode,
      ...clone(details),
    },
  };
}

function checkOpenPositionExit(context = {}, parameters = {}) {
  if (!context.openPosition) return null;
  const currentIndex = number(context.currentIndex);
  const entryIndex = number(context.openPosition.entryIndex);
  const barsHeld = Number.isFinite(currentIndex) && Number.isFinite(entryIndex)
    ? Math.max(0, currentIndex - entryIndex)
    : number(context.openPosition.barsHeld ?? context.barsInTrade, 0);
  if (parameters.maxBarsInTrade > 0 && barsHeld >= parameters.maxBarsInTrade) {
    return buildCloseSignal('MAX_BARS_IN_TRADE', 'Balanced-session VWAP reversion reached its maximum holding bars', { barsHeld });
  }
  const entryTime = Date.parse(context.openPosition.entryTime || context.openPosition.openTime || '');
  const currentTime = Date.parse(getTime(context.currentBar) || '');
  if (parameters.maxMinutesInTrade > 0 && Number.isFinite(entryTime) && Number.isFinite(currentTime)) {
    const holdingMinutes = Math.max(0, (currentTime - entryTime) / 60000);
    if (holdingMinutes >= parameters.maxMinutesInTrade) {
      return buildCloseSignal('MAX_MINUTES_IN_TRADE', 'Balanced-session VWAP reversion reached its maximum holding time', { holdingMinutes: round(holdingMinutes, 2) });
    }
  }
  return buildNoSignal({
    reasonCode: 'OPEN_POSITION_MANAGED',
    reason: 'Open position is managed by VWAP target, stop loss, and time exit',
    status: 'NO_SETUP',
    parameters,
  });
}

function evaluateSide({ side, entryCandles, atr, sessionStats, parameters }) {
  const currentBar = entryCandles[entryCandles.length - 1] || {};
  const previousBar = entryCandles[entryCandles.length - 2] || {};
  const currentClose = getClose(currentBar);
  const previousClose = getClose(previousBar);
  const currentOpen = getOpen(currentBar);
  const currentHigh = getHigh(currentBar);
  const currentLow = getLow(currentBar);
  const range = Number.isFinite(currentHigh) && Number.isFinite(currentLow) ? currentHigh - currentLow : null;
  const body = Number.isFinite(currentClose) && Number.isFinite(currentOpen) ? Math.abs(currentClose - currentOpen) : null;
  if (![currentClose, previousClose, currentOpen, range, body].every(Number.isFinite) || range <= 0) {
    return { passed: false, reasonCode: 'ENTRY_CANDLE_INVALID' };
  }
  const direction = side === 'BUY' ? 1 : -1;
  const previousSignedDeviationAtr = direction * (sessionStats.vwap - previousClose) / atr;
  const currentSignedDeviationAtr = direction * (sessionStats.vwap - currentClose) / atr;
  const deviationScale = sessionStats.standardDeviation > 0 ? sessionStats.standardDeviation : atr;
  const previousSignedDeviationZ = direction * (sessionStats.vwap - previousClose) / deviationScale;
  const currentSignedDeviationZ = direction * (sessionStats.vwap - currentClose) / deviationScale;
  const progressAtr = direction * (currentClose - previousClose) / atr;
  const directionPassed = direction * (currentClose - currentOpen) > 0;
  const bodyToRange = body / range;
  const deviationPassed = previousSignedDeviationAtr >= parameters.minDeviationAtr
    && previousSignedDeviationAtr <= parameters.maxDeviationAtr
    && previousSignedDeviationZ >= parameters.minDeviationZ;
  const remainingPassed = currentSignedDeviationAtr >= parameters.minRemainingDeviationAtr
    && currentSignedDeviationAtr < previousSignedDeviationAtr;
  const progressPassed = progressAtr >= parameters.minReversionProgressAtr;
  const candlePassed = directionPassed
    && bodyToRange >= parameters.minConfirmBodyToRange
    && range / atr <= parameters.maxConfirmRangeAtr;
  return {
    passed: deviationPassed && remainingPassed && progressPassed && candlePassed,
    reasonCode: deviationPassed
      ? remainingPassed
        ? progressPassed
          ? candlePassed ? null : 'CONFIRMATION_CANDLE_WEAK'
          : 'REVERSION_PROGRESS_TOO_SMALL'
        : 'DEVIATION_NOT_REENTERING'
      : 'VWAP_DEVIATION_TOO_SMALL',
    side,
    currentClose,
    previousClose,
    previousSignedDeviationAtr,
    currentSignedDeviationAtr,
    previousSignedDeviationZ,
    currentSignedDeviationZ,
    progressAtr,
    bodyToRange,
    rangeAtr: range / atr,
    directionPassed,
    deviationPassed,
    remainingPassed,
    progressPassed,
    candlePassed,
  };
}

function buildSignal({ side, currentBar, setupBar, entryCandles, atr, session, sessionStats, setupRegime, volatility, spreadInfo, assessment, parameters }) {
  const entry = getClose(currentBar);
  const stopWindow = entryCandles.slice(-Math.max(2, parameters.stopLookbackBars));
  const extreme = side === 'BUY'
    ? Math.min(...stopWindow.map(getLow).filter(Number.isFinite))
    : Math.max(...stopWindow.map(getHigh).filter(Number.isFinite));
  if (!Number.isFinite(entry) || !Number.isFinite(extreme)) {
    return buildNoSignal({ reasonCode: 'PROTECTIVE_LEVELS_UNAVAILABLE', reason: 'Stop structure is unavailable', parameters, side });
  }
  const structureStop = side === 'BUY'
    ? extreme - atr * parameters.stopBufferAtr
    : extreme + atr * parameters.stopBufferAtr;
  const structureDistance = side === 'BUY' ? entry - structureStop : structureStop - entry;
  if (!Number.isFinite(structureDistance) || structureDistance <= 0 || structureDistance > atr * parameters.maxStopAtr) {
    return buildNoSignal({
      reasonCode: 'STOP_DISTANCE_TOO_LARGE',
      reason: 'Structure stop exceeds the configured ATR risk cap',
      parameters,
      side,
      debug: { entry, extreme, structureStop, structureDistance, atr, maxStopAtr: parameters.maxStopAtr },
    });
  }
  const stopDistance = Math.max(structureDistance, atr * parameters.minStopAtr);
  const sl = side === 'BUY' ? entry - stopDistance : entry + stopDistance;
  const tp = sessionStats.vwap;
  const rewardDistance = side === 'BUY' ? tp - entry : entry - tp;
  const targetR = rewardDistance / stopDistance;
  if (!Number.isFinite(targetR) || targetR < parameters.minTargetR || targetR > parameters.maxTargetR) {
    return buildNoSignal({
      reasonCode: 'VWAP_TARGET_R_FILTERED',
      reason: 'Session VWAP target is outside the configured reward-to-risk range',
      parameters,
      side,
      debug: { entry, sl, tp, stopDistance, rewardDistance, targetR, minTargetR: parameters.minTargetR, maxTargetR: parameters.maxTargetR },
    });
  }
  const scoreBreakdown = {
    regime: assessment.regimeType === 'BALANCED'
      ? (setupRegime.efficiency <= parameters.maxDirectionalEfficiency * 0.75 ? 22 : 17)
      : 18,
    sessionBalance: sessionStats.crossings >= parameters.minVwapCrosses + 1 ? 18 : 14,
    deviation: Math.min(22, 14 + Math.max(0, assessment.previousSignedDeviationZ - parameters.minDeviationZ) * 5),
    confirmation: assessment.bodyToRange >= 0.35 ? 18 : 14,
    volatility: volatility.atrRatio >= 0.75 && volatility.atrRatio <= 1.25 ? 12 : 8,
    cost: spreadInfo.score,
  };
  const totalScore = round(Object.values(scoreBreakdown).reduce((sum, value) => sum + value, 0), 2);
  if (totalScore < parameters.minSignalScore) {
    return buildNoSignal({
      reasonCode: 'SIGNAL_SCORE_TOO_LOW',
      reason: `Balanced-session VWAP reversion score ${totalScore} is below ${parameters.minSignalScore}`,
      parameters,
      side,
      debug: { totalScore, scoreBreakdown },
    });
  }
  const metadata = {
    source: 'symbolCustom',
    symbolCustomName: XAUUSD_BALANCED_SESSION_VWAP_REVERSION_V1,
    logicName: XAUUSD_BALANCED_SESSION_VWAP_REVERSION_V1,
    setupType: 'xauusd_balanced_session_vwap_reversion',
    module: assessment.regimeType === 'TREND_ALIGNED_PULLBACK'
      ? 'SESSION_VWAP_TREND_ALIGNED_PULLBACK'
      : 'BALANCED_SESSION_VALUE_REVERSION',
    candidatePreset: CANDIDATE_PRESET,
    sessionName: session.name,
    sessionKey: session.key,
    sessionAnchorUtcHour: session.anchorHour,
    regimeType: assessment.regimeType,
    sessionVwap: round(sessionStats.vwap),
    targetR: round(targetR),
    scoreBreakdown,
    marketQualityScore: totalScore,
    marketQualityThreshold: parameters.minSignalScore,
    exitPlan: {
      targetMode: 'session_vwap',
      sessionVwap: round(sessionStats.vwap),
      maxBarsInTrade: parameters.maxBarsInTrade,
      maxMinutesInTrade: parameters.maxMinutesInTrade,
    },
    debug: parameters.debugSignal ? {
      atr: round(atr),
      setupRegime: clone(setupRegime),
      volatility: clone(volatility),
      spreadInfo: clone(spreadInfo),
      sessionStats: clone(sessionStats),
      assessment: clone(assessment),
      parameters: clone(parameters),
    } : undefined,
  };
  return {
    signal: side,
    status: 'TRIGGERED',
    reason: `${side} balanced-session value reversion toward ${session.name} VWAP`,
    entry,
    sl: round(sl),
    stopLoss: round(sl),
    tp: round(tp),
    takeProfit: round(tp),
    riskReward: round(targetR),
    confidence: clamp(totalScore / 100, 0, 1),
    marketQualityScore: totalScore,
    marketQualityThreshold: parameters.minSignalScore,
    setupTimeframe: parameters.setupTimeframe,
    entryTimeframe: parameters.entryTimeframe,
    higherTimeframe: parameters.higherTimeframe,
    setupCandleTime: getTime(setupBar),
    entryCandleTime: getTime(currentBar),
    metadata,
  };
}

class XauusdBalancedSessionVwapReversionV1 extends BaseSymbolCustom {
  constructor() {
    super({
      name: XAUUSD_BALANCED_SESSION_VWAP_REVERSION_V1,
      symbol: 'XAUUSD',
      description: 'XAUUSD M5/M15 balanced-session value reversion toward anchored London or New York VWAP.',
    });
  }

  getDefaultParameterSchema() {
    return clone(DEFAULT_PARAMETER_SCHEMA);
  }

  getDefaultParameters() {
    return clone(DEFAULT_PARAMETERS);
  }

  analyze(context = {}) {
    const scope = String(context.scope || 'backtest').trim().toLowerCase();
    if (scope === 'live' && context.liveAnalysisAllowed !== true) {
      return {
        signal: 'NONE',
        status: 'BLOCKED',
        reasonCode: 'SYMBOL_CUSTOM_LIVE_NOT_SUPPORTED',
        reason: LIVE_BLOCKED_REASON,
      };
    }
    if (!['backtest', 'paper', 'live'].includes(scope)) {
      return buildNoSignal({ reasonCode: 'SCOPE_NOT_SUPPORTED', reason: 'Scope is not supported', status: 'BLOCKED', parameters: DEFAULT_PARAMETERS });
    }
    const parameters = normalizeParameters(context.parameters || {});
    if (!parameters.enabled) {
      return buildNoSignal({ reasonCode: 'STRATEGY_DISABLED', reason: 'Balanced-session VWAP reversion is disabled', status: 'DISABLED', parameters });
    }
    const symbol = String(context.symbol || this.symbol).trim().toUpperCase();
    if (symbol !== 'XAUUSD') {
      return buildNoSignal({ reasonCode: 'SYMBOL_NOT_SUPPORTED', reason: 'Strategy supports XAUUSD only', status: 'FILTERED', parameters, debug: { symbol } });
    }
    const openExit = checkOpenPositionExit(context, parameters);
    if (openExit) return openExit;
    const entryCandles = Array.isArray(context.candles?.entry) ? context.candles.entry : [];
    const currentBar = context.currentBar || entryCandles[entryCandles.length - 1] || {};
    const rawSetupCandles = Array.isArray(context.candles?.setup) && context.candles.setup.length ? context.candles.setup : entryCandles;
    const setupTailBars = Math.max(
      parameters.setupEfficiencyLookbackBars + parameters.atrPeriod + 4,
      parameters.setupEfficiencyLookbackBars + 4
    );
    const setupCandles = getFullyClosedCandles(
      rawSetupCandles.slice(-setupTailBars),
      currentBar,
      parameters.setupTimeframe,
      parameters.entryTimeframe
    );
    const minEntryBars = Math.max(parameters.longAtrPeriod + 1, parameters.minSessionBars + 2);
    const minSetupBars = parameters.setupEfficiencyLookbackBars + parameters.atrPeriod + 2;
    if (entryCandles.length < minEntryBars || setupCandles.length < minSetupBars) {
      return buildNoSignal({
        reasonCode: 'NOT_ENOUGH_CANDLES',
        reason: 'Not enough M5/M15 candles for balanced-session VWAP reversion',
        status: 'NO_SETUP',
        parameters,
        debug: { entryCandles: entryCandles.length, setupCandles: setupCandles.length, minEntryBars, minSetupBars },
      });
    }
    const session = getActiveSession(currentBar, parameters);
    if (!session) {
      return buildNoSignal({ reasonCode: 'UTC_SESSION_FILTERED', reason: 'Current candle is outside configured balance sessions', status: 'FILTERED', parameters, debug: { currentTime: getTime(currentBar) } });
    }
    if (parameters.blockNewsWindow && (context.isNewsBlackout || context.newsFilter?.isNewsBlackout)) {
      return buildNoSignal({ reasonCode: 'NEWS_BLACKOUT', reason: 'High-impact news blackout is active', status: 'FILTERED', parameters, debug: { newsReason: context.newsReason || context.newsFilter?.newsReason || null } });
    }
    const guard = checkGuards(context, parameters, session);
    if (guard.blocked) {
      return buildNoSignal({ reasonCode: guard.reasonCode, reason: guard.reason, status: 'FILTERED', parameters, debug: guard });
    }
    const atr = calculateSimpleAtr(entryCandles, parameters.atrPeriod);
    const shortAtr = calculateSimpleAtr(entryCandles, parameters.shortAtrPeriod);
    const longAtr = calculateSimpleAtr(entryCandles, parameters.longAtrPeriod);
    if (![atr, shortAtr, longAtr].every(Number.isFinite) || atr <= 0 || longAtr <= 0) {
      return buildNoSignal({ reasonCode: 'ATR_UNAVAILABLE', reason: 'ATR state is unavailable', status: 'NO_SETUP', parameters });
    }
    const atrRatio = shortAtr / longAtr;
    const volatility = { atr: round(atr), shortAtr: round(shortAtr), longAtr: round(longAtr), atrRatio: round(atrRatio) };
    if (atrRatio < parameters.minAtrRatio || atrRatio > parameters.maxAtrRatio) {
      return buildNoSignal({ reasonCode: 'VOLATILITY_REGIME_FILTERED', reason: 'Short-term ATR is outside the balanced-session regime', status: 'FILTERED', parameters, debug: { ...volatility, minAtrRatio: parameters.minAtrRatio, maxAtrRatio: parameters.maxAtrRatio } });
    }
    const setupAtr = calculateSimpleAtr(setupCandles, parameters.atrPeriod);
    const efficiency = calculateEfficiency(setupCandles, parameters.setupEfficiencyLookbackBars);
    const setupSlice = setupCandles.slice(-(parameters.setupEfficiencyLookbackBars + 1));
    const signedSetupDisplacement = getClose(setupSlice[setupSlice.length - 1]) - getClose(setupSlice[0]);
    const setupDisplacement = Math.abs(signedSetupDisplacement);
    const setupDisplacementAtr = Number.isFinite(setupAtr) && setupAtr > 0 ? setupDisplacement / setupAtr : null;
    const setupSignedDisplacementAtr = Number.isFinite(setupAtr) && setupAtr > 0 ? signedSetupDisplacement / setupAtr : null;
    const balancedRegimePassed = Number.isFinite(efficiency)
      && Number.isFinite(setupDisplacementAtr)
      && efficiency <= parameters.maxDirectionalEfficiency
      && setupDisplacementAtr <= parameters.maxSetupDisplacementAtr;
    const trendAlignedBuyRegimePassed = parameters.allowTrendAlignedBuy
      && Number.isFinite(setupSignedDisplacementAtr)
      && Number.isFinite(efficiency)
      && setupSignedDisplacementAtr >= parameters.minTrendAlignedDisplacementAtr
      && setupSignedDisplacementAtr <= parameters.maxTrendAlignedDisplacementAtr
      && efficiency <= parameters.maxTrendAlignedEfficiency;
    const trendAlignedSellRegimePassed = parameters.allowTrendAlignedSell
      && Number.isFinite(setupSignedDisplacementAtr)
      && Number.isFinite(efficiency)
      && setupSignedDisplacementAtr <= -parameters.minTrendAlignedDisplacementAtr
      && setupSignedDisplacementAtr >= -parameters.maxTrendAlignedDisplacementAtr
      && efficiency <= parameters.maxTrendAlignedEfficiency;
    const setupRegime = {
      efficiency: round(efficiency),
      setupAtr: round(setupAtr),
      setupDisplacementAtr: round(setupDisplacementAtr),
      setupSignedDisplacementAtr: round(setupSignedDisplacementAtr),
      balancedRegimePassed,
      trendAlignedBuyRegimePassed,
      trendAlignedSellRegimePassed,
    };
    if (!Number.isFinite(efficiency) || !Number.isFinite(setupDisplacementAtr)) {
      return buildNoSignal({ reasonCode: 'SETUP_REGIME_UNAVAILABLE', reason: 'M15 balance regime is unavailable', status: 'NO_SETUP', parameters, debug: setupRegime });
    }
    if (!balancedRegimePassed && !trendAlignedBuyRegimePassed && !trendAlignedSellRegimePassed) {
      return buildNoSignal({ reasonCode: 'TREND_DAY_BLOCK', reason: 'M15 path is too directional for value reversion', status: 'FILTERED', parameters, debug: { ...setupRegime, maxDirectionalEfficiency: parameters.maxDirectionalEfficiency, maxSetupDisplacementAtr: parameters.maxSetupDisplacementAtr } });
    }
    const currentEpoch = getEpoch(currentBar);
    const sessionCandles = getSessionCandles(entryCandles, session, currentEpoch);
    if (sessionCandles.length < parameters.minSessionBars) {
      return buildNoSignal({ reasonCode: 'SESSION_NOT_MATURE', reason: 'Session VWAP does not have enough closed M5 bars', status: 'NO_SETUP', parameters, debug: { session, sessionBars: sessionCandles.length, minSessionBars: parameters.minSessionBars } });
    }
    const sessionStats = calculateSessionStats(sessionCandles, atr, parameters);
    if (!sessionStats || !Number.isFinite(sessionStats.standardDeviation) || sessionStats.standardDeviation <= 0) {
      return buildNoSignal({ reasonCode: 'SESSION_VWAP_UNAVAILABLE', reason: 'Session VWAP dispersion is unavailable', status: 'NO_SETUP', parameters });
    }
    if (sessionStats.crossings < parameters.minVwapCrosses) {
      return buildNoSignal({ reasonCode: 'SESSION_NOT_BALANCED', reason: 'Session has not crossed value often enough', status: 'FILTERED', parameters, debug: { sessionStats, minVwapCrosses: parameters.minVwapCrosses } });
    }
    if (sessionStats.rangeAtr < parameters.minSessionRangeAtr || sessionStats.rangeAtr > parameters.maxSessionRangeAtr) {
      return buildNoSignal({ reasonCode: 'SESSION_RANGE_FILTERED', reason: 'Session range is outside the configured balanced regime', status: 'FILTERED', parameters, debug: { sessionStats, minSessionRangeAtr: parameters.minSessionRangeAtr, maxSessionRangeAtr: parameters.maxSessionRangeAtr } });
    }
    const spreadInfo = getSpreadInfo(currentBar, atr, parameters);
    if (!spreadInfo.passed) {
      return buildNoSignal({ reasonCode: spreadInfo.reasonCode, reason: 'Spread is too wide for value reversion', status: 'FILTERED', parameters, debug: spreadInfo });
    }
    const assessments = [];
    if (parameters.enableBuy && (balancedRegimePassed || trendAlignedBuyRegimePassed)) {
      assessments.push({
        ...evaluateSide({ side: 'BUY', entryCandles, atr, sessionStats, parameters }),
        regimeType: balancedRegimePassed ? 'BALANCED' : 'TREND_ALIGNED_PULLBACK',
      });
    }
    if (parameters.enableSell && (balancedRegimePassed || trendAlignedSellRegimePassed)) {
      assessments.push({
        ...evaluateSide({ side: 'SELL', entryCandles, atr, sessionStats, parameters }),
        regimeType: balancedRegimePassed ? 'BALANCED' : 'TREND_ALIGNED_PULLBACK',
      });
    }
    const passed = assessments.filter((assessment) => assessment.passed)
      .sort((left, right) => right.previousSignedDeviationZ - left.previousSignedDeviationZ);
    if (!passed.length) {
      const best = assessments.sort((left, right) => number(right.previousSignedDeviationZ, -Infinity) - number(left.previousSignedDeviationZ, -Infinity))[0] || {};
      return buildNoSignal({
        reasonCode: best.reasonCode || 'NO_BALANCED_SESSION_REVERSION_SETUP',
        reason: 'No side completed a balanced-session VWAP reversion trigger',
        status: 'NO_SETUP',
        parameters,
        side: best.side || null,
        debug: { session, sessionStats, setupRegime, volatility, spreadInfo, assessments },
      });
    }
    return buildSignal({
      side: passed[0].side,
      currentBar,
      setupBar: setupCandles[setupCandles.length - 1] || currentBar,
      entryCandles,
      atr,
      session,
      sessionStats,
      setupRegime,
      volatility,
      spreadInfo,
      assessment: passed[0],
      parameters,
    });
  }
}

XauusdBalancedSessionVwapReversionV1.XAUUSD_BALANCED_SESSION_VWAP_REVERSION_V1 = XAUUSD_BALANCED_SESSION_VWAP_REVERSION_V1;
XauusdBalancedSessionVwapReversionV1.XAUUSD_BALANCED_SESSION_VWAP_REVERSION_V1_VERSION = XAUUSD_BALANCED_SESSION_VWAP_REVERSION_V1_VERSION;
XauusdBalancedSessionVwapReversionV1.CANDIDATE_PRESET = CANDIDATE_PRESET;
XauusdBalancedSessionVwapReversionV1.LIVE_BLOCKED_REASON = LIVE_BLOCKED_REASON;
XauusdBalancedSessionVwapReversionV1.DEFAULT_PARAMETERS = DEFAULT_PARAMETERS;
XauusdBalancedSessionVwapReversionV1.DEFAULT_PARAMETER_SCHEMA = DEFAULT_PARAMETER_SCHEMA;
XauusdBalancedSessionVwapReversionV1.normalizeParameters = normalizeParameters;
XauusdBalancedSessionVwapReversionV1.calculateSimpleAtr = calculateSimpleAtr;
XauusdBalancedSessionVwapReversionV1.calculateEfficiency = calculateEfficiency;
XauusdBalancedSessionVwapReversionV1.calculateSessionStats = calculateSessionStats;
XauusdBalancedSessionVwapReversionV1.getActiveSession = getActiveSession;
XauusdBalancedSessionVwapReversionV1.getFullyClosedCandles = getFullyClosedCandles;

module.exports = XauusdBalancedSessionVwapReversionV1;
