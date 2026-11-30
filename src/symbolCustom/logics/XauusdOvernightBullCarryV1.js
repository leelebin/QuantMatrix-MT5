const BaseSymbolCustom = require('../BaseSymbolCustom');

const XAUUSD_OVERNIGHT_BULL_CARRY_V1 = 'XAUUSD_OVERNIGHT_BULL_CARRY_V1';
const XAUUSD_OVERNIGHT_BULL_CARRY_V1_VERSION = 1;
const LIVE_BLOCKED_REASON = 'XAUUSD overnight bull carry requires explicit promotion approval';

const DEFAULT_PARAMETERS = Object.freeze({
  logicId: XAUUSD_OVERNIGHT_BULL_CARRY_V1,
  mode: 'SYMBOLCUSTOM',
  source: 'symbolCustom',
  symbol: 'XAUUSD',
  enabled: false,
  setupTimeframe: '5m',
  entryTimeframe: '5m',
  higherTimeframe: '15m',
  signalHourUtc: 20,
  signalMinuteUtc: 55,
  entryWeekdaysUtc: [1, 2, 3, 4],
  atrPeriod: 42,
  momentumLookbackBars: 288,
  confirmationMomentumBars: 0,
  requireBullishSignalBar: false,
  trendRegimeMode: 'bull_stack',
  trendFastEmaBars: 288,
  trendSlowEmaBars: 576,
  trendSlopeLookbackBars: 288,
  stopAtrMultiplier: 16,
  targetRewardRisk: 4,
  useBreakeven: true,
  breakevenTriggerAtr: 5,
  breakevenIncludeSpreadCompensation: true,
  maxMinutesInTrade: 360,
  useSpreadFilter: true,
  spreadMaxPoints: 60,
  spreadPointSize: 0.01,
  spreadAtrMaxRatio: 0.25,
  rejectIfSpreadUnavailable: false,
  blockNewsWindow: true,
  maxDailyTrades: 1,
  debugSignal: true,
});

const LIMITS = Object.freeze({
  signalHourUtc: [0, 23, 1],
  signalMinuteUtc: [0, 55, 5],
  atrPeriod: [14, 288, 1],
  momentumLookbackBars: [24, 2016, 1],
  confirmationMomentumBars: [0, 48, 1],
  trendFastEmaBars: [24, 2016, 1],
  trendSlowEmaBars: [48, 4032, 1],
  trendSlopeLookbackBars: [24, 2016, 1],
  stopAtrMultiplier: [0.5, 40, 0.25],
  targetRewardRisk: [0.2, 8, 0.05],
  breakevenTriggerAtr: [0.25, 16, 0.25],
  maxMinutesInTrade: [30, 1440, 5],
  spreadMaxPoints: [1, 300, 1],
  spreadPointSize: [0.00001, 10, 0.00001],
  spreadAtrMaxRatio: [0.005, 1, 0.005],
  maxDailyTrades: [0, 5, 1],
});

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function number(value, fallback = null) {
  if (value === null || value === undefined || value === '') return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function round(value, digits = 5) {
  return Number.isFinite(Number(value)) ? Number(Number(value).toFixed(digits)) : null;
}

function candleTime(candle = {}) {
  return candle.time || candle.timestamp || candle.datetime || null;
}

function epoch(candle = {}) {
  const parsed = Date.parse(candleTime(candle));
  return Number.isFinite(parsed) ? parsed : null;
}

function high(candle = {}) { return number(candle.high); }
function low(candle = {}) { return number(candle.low); }
function open(candle = {}) { return number(candle.open); }
function close(candle = {}) { return number(candle.close); }

function normalizeWeekdays(value) {
  const source = Array.isArray(value) ? value : DEFAULT_PARAMETERS.entryWeekdaysUtc;
  const normalized = [...new Set(source.map((item) => Math.trunc(number(item, -1))))]
    .filter((item) => item >= 1 && item <= 4)
    .sort((left, right) => left - right);
  return normalized.length ? normalized : clone(DEFAULT_PARAMETERS.entryWeekdaysUtc);
}

function normalizeParameters(value = {}) {
  const parameters = { ...clone(DEFAULT_PARAMETERS), ...clone(value) };
  parameters.enabled = value.enabled === true;
  parameters.useSpreadFilter = value.useSpreadFilter !== false;
  parameters.rejectIfSpreadUnavailable = value.rejectIfSpreadUnavailable === true;
  parameters.blockNewsWindow = value.blockNewsWindow !== false;
  parameters.debugSignal = value.debugSignal !== false;
  parameters.requireBullishSignalBar = value.requireBullishSignalBar === true;
  parameters.useBreakeven = value.useBreakeven === true;
  parameters.breakevenIncludeSpreadCompensation = value.breakevenIncludeSpreadCompensation !== false;
  parameters.trendRegimeMode = ['none', 'bull_stack', 'bull_stack_slope'].includes(value.trendRegimeMode)
    ? value.trendRegimeMode
    : DEFAULT_PARAMETERS.trendRegimeMode;
  parameters.entryWeekdaysUtc = normalizeWeekdays(value.entryWeekdaysUtc);
  Object.entries(LIMITS).forEach(([key, [min, max]]) => {
    parameters[key] = clamp(number(parameters[key], DEFAULT_PARAMETERS[key]), min, max);
  });
  ['signalHourUtc', 'signalMinuteUtc', 'atrPeriod', 'momentumLookbackBars', 'confirmationMomentumBars', 'trendFastEmaBars', 'trendSlowEmaBars', 'trendSlopeLookbackBars', 'maxMinutesInTrade', 'maxDailyTrades']
    .forEach((key) => { parameters[key] = Math.trunc(parameters[key]); });
  if (parameters.trendSlowEmaBars <= parameters.trendFastEmaBars) {
    parameters.trendSlowEmaBars = Math.min(LIMITS.trendSlowEmaBars[1], parameters.trendFastEmaBars * 2);
  }
  return parameters;
}

function buildSchema() {
  return Object.entries(DEFAULT_PARAMETERS).map(([key, defaultValue]) => {
    const type = Array.isArray(defaultValue)
      ? 'json'
      : typeof defaultValue === 'boolean'
        ? 'boolean'
        : typeof defaultValue === 'number'
          ? 'number'
          : 'string';
    const limits = LIMITS[key];
    return {
      key,
      label: key,
      type,
      defaultValue: clone(defaultValue),
      ...(limits ? { min: limits[0], max: limits[1], step: limits[2] } : {}),
    };
  });
}

const DEFAULT_PARAMETER_SCHEMA = Object.freeze(buildSchema());

function trueRange(current = {}, previous = null) {
  const currentHigh = high(current);
  const currentLow = low(current);
  if (![currentHigh, currentLow].every(Number.isFinite)) return null;
  const previousClose = previous ? close(previous) : null;
  return Number.isFinite(previousClose)
    ? Math.max(currentHigh - currentLow, Math.abs(currentHigh - previousClose), Math.abs(currentLow - previousClose))
    : currentHigh - currentLow;
}

function atr(candles = [], period = 42) {
  if (candles.length < period + 1) return null;
  const source = candles.slice(-(period + 1));
  const values = [];
  for (let index = 1; index < source.length; index += 1) {
    const value = trueRange(source[index], source[index - 1]);
    if (Number.isFinite(value)) values.push(value);
  }
  return values.length === period
    ? values.reduce((sum, value) => sum + value, 0) / period
    : null;
}

function ema(candles = [], period = 288) {
  if (candles.length < period) return null;
  const alpha = 2 / (period + 1);
  let value = null;
  candles.forEach((candle) => {
    const candleClose = close(candle);
    if (!Number.isFinite(candleClose)) return;
    value = value === null ? candleClose : candleClose * alpha + value * (1 - alpha);
  });
  return value;
}

function spreadInfo(currentBar, currentAtr, parameters) {
  if (!parameters.useSpreadFilter) return { passed: true, spread: 0, spreadAtr: 0 };
  const explicit = number(currentBar.spreadPrice);
  const points = number(currentBar.spread ?? currentBar.spreadPoints ?? currentBar.spread_points);
  const spread = Number.isFinite(explicit)
    ? explicit
    : Number.isFinite(points)
      ? points * parameters.spreadPointSize
      : null;
  const spreadPoints = Number.isFinite(points)
    ? points
    : Number.isFinite(spread)
      ? spread / parameters.spreadPointSize
      : null;
  const spreadAtr = Number.isFinite(spread) && currentAtr > 0 ? spread / currentAtr : null;
  if (!Number.isFinite(spread)) {
    return { passed: !parameters.rejectIfSpreadUnavailable, reasonCode: 'SPREAD_UNAVAILABLE' };
  }
  if (spreadPoints > parameters.spreadMaxPoints || spreadAtr > parameters.spreadAtrMaxRatio) {
    return { passed: false, reasonCode: 'SPREAD_TOO_WIDE', spread, spreadPoints, spreadAtr };
  }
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
      symbolCustomName: XAUUSD_OVERNIGHT_BULL_CARRY_V1,
      logicName: XAUUSD_OVERNIGHT_BULL_CARRY_V1,
      setupType: 'xauusd_overnight_bull_carry',
      module: 'OVERNIGHT_BULL_CARRY',
      reasonCode,
      debug: parameters?.debugSignal ? clone(debug) : undefined,
    },
  };
}

function openPositionExit(context, parameters) {
  if (!context.openPosition) return null;
  const currentEpoch = epoch(context.currentBar);
  const entryEpoch = Date.parse(context.openPosition.entryTime || context.openPosition.openTime || '');
  const barCloseEpoch = Number.isFinite(currentEpoch) ? currentEpoch + 5 * 60000 : null;
  if (Number.isFinite(barCloseEpoch)
    && Number.isFinite(entryEpoch)
    && (barCloseEpoch - entryEpoch) / 60000 >= parameters.maxMinutesInTrade) {
    return {
      signal: 'CLOSE',
      status: 'TRIGGERED',
      reasonCode: 'MAX_MINUTES_IN_TRADE',
      reason: 'Overnight carry trade reached its fixed holding window',
      metadata: { exitRule: 'OVERNIGHT_CARRY_FIXED_TIME_EXIT' },
    };
  }
  return noSignal('OPEN_POSITION_MANAGED', 'Open position is managed by protective levels and fixed time exit', parameters);
}

class XauusdOvernightBullCarryV1 extends BaseSymbolCustom {
  constructor() {
    super({
      name: XAUUSD_OVERNIGHT_BULL_CARRY_V1,
      symbol: 'XAUUSD',
      description: 'Scheduled XAUUSD overnight long carry only after positive 24-hour momentum.',
    });
  }

  getDefaultParameterSchema() { return clone(DEFAULT_PARAMETER_SCHEMA); }
  getDefaultParameters() { return clone(DEFAULT_PARAMETERS); }

  analyze(context = {}) {
    const scope = String(context.scope || 'backtest').trim().toLowerCase();
    if (scope === 'live' && context.liveAnalysisAllowed !== true) {
      return { signal: 'NONE', status: 'BLOCKED', reasonCode: 'SYMBOL_CUSTOM_LIVE_NOT_SUPPORTED', reason: LIVE_BLOCKED_REASON };
    }
    const parameters = normalizeParameters(context.parameters || {});
    if (!parameters.enabled) return noSignal('STRATEGY_DISABLED', 'Overnight bull carry is disabled', parameters, 'DISABLED');
    if (!['backtest', 'paper', 'live'].includes(scope)) return noSignal('SCOPE_NOT_SUPPORTED', 'Scope is not supported', parameters, 'BLOCKED');
    if (String(context.symbol || this.symbol).trim().toUpperCase() !== 'XAUUSD') return noSignal('SYMBOL_NOT_SUPPORTED', 'Strategy supports XAUUSD only', parameters, 'FILTERED');

    const positionExit = openPositionExit(context, parameters);
    if (positionExit) return positionExit;

    const entryCandles = Array.isArray(context.candles?.entry) ? context.candles.entry : [];
    const currentBar = context.currentBar || entryCandles.at(-1) || {};
    const trendWarmupBars = parameters.trendRegimeMode === 'none'
      ? 0
      : parameters.trendSlowEmaBars + (parameters.trendRegimeMode === 'bull_stack_slope' ? parameters.trendSlopeLookbackBars : 0);
    if (entryCandles.length < Math.max(parameters.momentumLookbackBars + 2, trendWarmupBars)) {
      return noSignal('NOT_ENOUGH_ENTRY_CANDLES', 'Not enough M5 candles', parameters);
    }
    const currentEpoch = epoch(currentBar);
    if (!Number.isFinite(currentEpoch)) return noSignal('CURRENT_TIME_UNAVAILABLE', 'Current M5 time is unavailable', parameters);
    const currentDate = new Date(currentEpoch);
    if (currentDate.getUTCHours() !== parameters.signalHourUtc || currentDate.getUTCMinutes() !== parameters.signalMinuteUtc) {
      return noSignal('SIGNAL_TIME_FILTERED', 'Outside the overnight carry signal bar', parameters, 'FILTERED');
    }
    if (!parameters.entryWeekdaysUtc.includes(currentDate.getUTCDay())) {
      return noSignal('WEEKDAY_FILTERED', 'Outside configured UTC entry weekdays', parameters, 'FILTERED');
    }
    if (parameters.blockNewsWindow && (context.isNewsBlackout || context.newsFilter?.isNewsBlackout)) {
      return noSignal('NEWS_BLACKOUT', 'High-impact news blackout is active', parameters, 'FILTERED');
    }
    const todayTrades = Array.isArray(context.todayTrades) ? context.todayTrades : [];
    if (parameters.maxDailyTrades > 0 && todayTrades.length >= parameters.maxDailyTrades) {
      return noSignal('MAX_DAILY_TRADES_REACHED', 'Daily trade cap reached', parameters, 'FILTERED');
    }

    const currentAtr = atr(entryCandles.slice(0, -1), parameters.atrPeriod);
    const currentClose = close(currentBar);
    const momentumReference = close(entryCandles.at(-(parameters.momentumLookbackBars + 1)) || {});
    if (!(currentAtr > 0) || ![currentClose, momentumReference].every(Number.isFinite)) {
      return noSignal('MOMENTUM_STATE_UNAVAILABLE', 'Overnight carry momentum state is unavailable', parameters);
    }
    if (!(currentClose > momentumReference)) {
      return noSignal('POSITIVE_24H_MOMENTUM_REQUIRED', 'M5 close is not above its 24-hour reference close', parameters, 'NO_SETUP', { currentClose, momentumReference });
    }
    const trendFastEma = parameters.trendRegimeMode === 'none' ? null : ema(entryCandles, parameters.trendFastEmaBars);
    const trendSlowEma = parameters.trendRegimeMode === 'none' ? null : ema(entryCandles, parameters.trendSlowEmaBars);
    const priorTrendSlowEma = parameters.trendRegimeMode === 'bull_stack_slope'
      ? ema(entryCandles.slice(0, -parameters.trendSlopeLookbackBars), parameters.trendSlowEmaBars)
      : null;
    if (parameters.trendRegimeMode !== 'none'
      && !(currentClose > trendFastEma && trendFastEma > trendSlowEma)) {
      return noSignal('BULL_TREND_STACK_REQUIRED', 'M5 close and two-day EMA stack are not aligned bullish', parameters, 'NO_SETUP', { currentClose, trendFastEma, trendSlowEma });
    }
    if (parameters.trendRegimeMode === 'bull_stack_slope' && !(trendSlowEma > priorTrendSlowEma)) {
      return noSignal('BULL_TREND_SLOPE_REQUIRED', 'Slow M5 trend EMA is not rising over the configured lookback', parameters, 'NO_SETUP', { trendSlowEma, priorTrendSlowEma });
    }
    const currentOpen = open(currentBar);
    if (parameters.requireBullishSignalBar && !(currentClose > currentOpen)) {
      return noSignal('BULLISH_SIGNAL_BAR_REQUIRED', 'The scheduled M5 signal bar is not bullish', parameters, 'NO_SETUP', { currentOpen, currentClose });
    }
    if (parameters.confirmationMomentumBars > 0) {
      const confirmationReference = close(entryCandles.at(-(parameters.confirmationMomentumBars + 1)) || {});
      if (!Number.isFinite(confirmationReference) || !(currentClose > confirmationReference)) {
        return noSignal('POSITIVE_CONFIRMATION_MOMENTUM_REQUIRED', 'Short-horizon confirmation momentum is not positive', parameters, 'NO_SETUP', { currentClose, confirmationReference });
      }
    }
    const spread = spreadInfo(currentBar, currentAtr, parameters);
    if (!spread.passed) return noSignal(spread.reasonCode, 'Spread is too wide before the overnight carry entry', parameters, 'FILTERED', spread);

    const stopDistance = currentAtr * parameters.stopAtrMultiplier;
    const targetDistance = stopDistance * parameters.targetRewardRisk;
    const exitPlan = {
      breakeven: {
        enabled: parameters.useBreakeven,
        triggerAtrMultiple: parameters.breakevenTriggerAtr,
        includeSpreadCompensation: parameters.breakevenIncludeSpreadCompensation,
        extraBufferPips: 0,
      },
      trailing: { enabled: false },
      partials: [],
      timeExit: { maxHoldMinutes: parameters.maxMinutesInTrade, reason: 'XAUUSD_OVERNIGHT_CARRY_FIXED_TIME_EXIT' },
    };
    const metadata = {
      source: 'symbolCustom',
      symbolCustomName: XAUUSD_OVERNIGHT_BULL_CARRY_V1,
      logicName: XAUUSD_OVERNIGHT_BULL_CARRY_V1,
      setupType: 'xauusd_overnight_bull_carry',
      module: 'OVERNIGHT_BULL_CARRY',
      atr: round(currentAtr),
      momentumReference: round(momentumReference),
      momentumPrice: round(currentClose - momentumReference),
      trendFastEma: round(trendFastEma),
      trendSlowEma: round(trendSlowEma),
      priorTrendSlowEma: round(priorTrendSlowEma),
      spreadAtr: round(spread.spreadAtr),
      exitPlan,
      debug: parameters.debugSignal ? { parameters: clone(parameters) } : undefined,
    };
    return {
      signal: 'BUY',
      status: 'TRIGGERED',
      reason: 'Scheduled overnight carry entered after positive 24-hour momentum',
      slDistance: round(stopDistance),
      tpDistance: round(targetDistance),
      riskReward: parameters.targetRewardRisk,
      confidence: 0.75,
      setupTimeframe: parameters.setupTimeframe,
      entryTimeframe: parameters.entryTimeframe,
      higherTimeframe: parameters.higherTimeframe,
      setupCandleTime: candleTime(currentBar),
      entryCandleTime: candleTime(currentBar),
      indicatorsSnapshot: { atr: round(currentAtr), momentumReference: round(momentumReference), trendFastEma: round(trendFastEma), trendSlowEma: round(trendSlowEma), priorTrendSlowEma: round(priorTrendSlowEma) },
      metadata,
      exitPlan,
    };
  }
}

XauusdOvernightBullCarryV1.XAUUSD_OVERNIGHT_BULL_CARRY_V1 = XAUUSD_OVERNIGHT_BULL_CARRY_V1;
XauusdOvernightBullCarryV1.XAUUSD_OVERNIGHT_BULL_CARRY_V1_VERSION = XAUUSD_OVERNIGHT_BULL_CARRY_V1_VERSION;
XauusdOvernightBullCarryV1.LIVE_BLOCKED_REASON = LIVE_BLOCKED_REASON;
XauusdOvernightBullCarryV1.DEFAULT_PARAMETERS = DEFAULT_PARAMETERS;
XauusdOvernightBullCarryV1.DEFAULT_PARAMETER_SCHEMA = DEFAULT_PARAMETER_SCHEMA;
XauusdOvernightBullCarryV1.normalizeParameters = normalizeParameters;
XauusdOvernightBullCarryV1.atr = atr;
XauusdOvernightBullCarryV1.ema = ema;

module.exports = XauusdOvernightBullCarryV1;
