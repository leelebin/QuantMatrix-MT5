const BaseSymbolCustom = require('../BaseSymbolCustom');
const indicatorService = require('../../services/indicatorService');
const { getTimeframeDurationMs } = require('../../utils/timeframe');

const NAS100_TREND_PULLBACK_CONTINUATION_V1 = 'NAS100_TREND_PULLBACK_CONTINUATION_V1';
const NAS100_TREND_PULLBACK_CONTINUATION_V1_VERSION = 1;
const CANDIDATE_PRESET = 'nas100_m15_m5_h1_trend_pullback_continuation_v1';
const NEW_YORK_TIME_ZONE = 'America/New_York';
const CASH_OPEN_MINUTE = (9 * 60) + 30;
const OPENING_RANGE_MINUTES = 15;
const OPENING_GUARD_WINDOW_MINUTES = 120;
const OPENING_RANGE_MIN_BARS = 3;
const EARLIEST_CASH_OPEN_UTC_MINUTE = (13 * 60) + 30;
const LATEST_GUARD_END_UTC_MINUTE = (16 * 60) + 30;
const NEW_YORK_TIME_CACHE_LIMIT = 150000;
const newYorkTimePartsCache = new Map();

const newYorkTimeFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: NEW_YORK_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

const DEFAULTS = Object.freeze({
  enabled: true,
  enableBuy: true,
  enableSell: true,
  setupTimeframe: '15m',
  entryTimeframe: '5m',
  higherTimeframe: '1h',
  setupFastEmaPeriod: 20,
  setupSlowEmaPeriod: 50,
  higherFastEmaPeriod: 20,
  higherSlowEmaPeriod: 50,
  entryEmaPeriod: 20,
  atrPeriod: 14,
  longAtrPeriod: 80,
  shortAtrPeriod: 5,
  trendSlopeLookbackBars: 4,
  minSetupTrendSeparationAtr: 0.18,
  minHigherTrendSeparationAtr: 0.8,
  minTrendSlopeAtr: 0.08,
  efficiencyLookbackBars: 12,
  minDirectionalEfficiency: 0.25,
  structureLookbackBars: 12,
  breakoutSearchBars: 8,
  breakoutBufferAtr: 0.05,
  minBreakoutBodyAtr: 0.15,
  maxBreakoutBodyAtr: 1.25,
  confirmOutsideBars: 2,
  pullbackLookbackEntryBars: 12,
  enableSecondaryTrendPullback: false,
  secondaryPullbackLookbackBars: 14,
  secondaryTrendHoldBars: 4,
  secondaryMinPullbackBars: 2,
  secondaryMinImpulseAtr: 0.8,
  secondaryMaxEntryEmaDistanceAtr: 0.35,
  minPullbackDepthAtr: 0.25,
  maxPullbackDepthAtr: 1.6,
  maxRetestOvershootAtr: 0.2,
  minTurnBodyAtr: 0.12,
  maxTurnBodyAtr: 0.9,
  useTurnVolumeCap: true,
  turnVolumeLookbackBars: 20,
  maxTurnRelativeVolume: 1,
  rejectIfTurnVolumeUnavailable: false,
  minEntryExtensionAtr: 0.85,
  maxEntryExtensionAtr: 1.1,
  stopBufferAtr: 0.12,
  minRiskAtr: 0.45,
  maxRiskAtr: 2.2,
  riskReward: 2.4,
  minAtrRatio: 0.55,
  maxAtrRatio: 2,
  maxAtrSpikeRatio: 2.4,
  allowedUtcHours: [],
  blockNewsWindow: true,
  blockCashOpenChaos: true,
  requireOpeningRangeHold: true,
  cooldownBarsAfterAnyExit: 6,
  cooldownBarsAfterSL: 24,
  maxDailyTrades: 2,
  maxDailyLosses: 2,
  maxConsecutiveLosses: 2,
  lossStreakCooldownBars: 48,
  maxBarsInTrade: 72,
  maxMinutesInTrade: 720,
  invalidationBufferAtr: 0.15,
  useSpreadFilter: true,
  spreadMaxPoints: 45,
  spreadPointSize: 0.1,
  spreadAtrMaxRatio: 0.1,
  rejectIfSpreadUnavailable: false,
  minSignalScore: 72,
  partialAtAtr: 1.3,
  partialCloseFraction: 0.4,
  breakevenTriggerAtr: 1.6,
  trailingStartAtr: 2.2,
  trailingDistanceAtr: 1.2,
  debugSignal: true,
});

const SCHEMA_META = Object.freeze({
  setupFastEmaPeriod: [8, 40, 1],
  setupSlowEmaPeriod: [30, 100, 5],
  higherFastEmaPeriod: [8, 50, 1],
  higherSlowEmaPeriod: [30, 120, 5],
  entryEmaPeriod: [8, 50, 1],
  atrPeriod: [8, 30, 1],
  longAtrPeriod: [40, 160, 5],
  shortAtrPeriod: [3, 15, 1],
  trendSlopeLookbackBars: [2, 12, 1],
  minSetupTrendSeparationAtr: [0, 2, 0.02],
  minHigherTrendSeparationAtr: [0, 2, 0.02],
  minTrendSlopeAtr: [0, 1, 0.01],
  efficiencyLookbackBars: [6, 36, 1],
  minDirectionalEfficiency: [0, 1, 0.05],
  structureLookbackBars: [6, 36, 1],
  breakoutSearchBars: [2, 24, 1],
  breakoutBufferAtr: [0, 0.5, 0.01],
  minBreakoutBodyAtr: [0, 2, 0.05],
  maxBreakoutBodyAtr: [0.3, 3, 0.05],
  confirmOutsideBars: [1, 5, 1],
  pullbackLookbackEntryBars: [3, 36, 1],
  secondaryPullbackLookbackBars: [6, 36, 1],
  secondaryTrendHoldBars: [2, 12, 1],
  secondaryMinPullbackBars: [2, 8, 1],
  secondaryMinImpulseAtr: [0.2, 3, 0.1],
  secondaryMaxEntryEmaDistanceAtr: [0, 1.5, 0.05],
  minPullbackDepthAtr: [0.05, 1.5, 0.05],
  maxPullbackDepthAtr: [0.5, 4, 0.1],
  maxRetestOvershootAtr: [0, 1, 0.05],
  minTurnBodyAtr: [0, 1, 0.02],
  maxTurnBodyAtr: [0.2, 2.5, 0.05],
  turnVolumeLookbackBars: [5, 60, 1],
  maxTurnRelativeVolume: [0.5, 2, 0.05],
  minEntryExtensionAtr: [0, 2, 0.05],
  maxEntryExtensionAtr: [0.3, 3, 0.1],
  stopBufferAtr: [0.02, 0.8, 0.02],
  minRiskAtr: [0.1, 2, 0.05],
  maxRiskAtr: [0.5, 5, 0.1],
  riskReward: [1.2, 5, 0.1],
  minAtrRatio: [0.1, 2, 0.05],
  maxAtrRatio: [0.5, 5, 0.05],
  maxAtrSpikeRatio: [1, 6, 0.1],
  cooldownBarsAfterAnyExit: [0, 96, 1],
  cooldownBarsAfterSL: [0, 160, 1],
  maxDailyTrades: [1, 8, 1],
  maxDailyLosses: [1, 5, 1],
  maxConsecutiveLosses: [1, 5, 1],
  lossStreakCooldownBars: [6, 240, 6],
  maxBarsInTrade: [12, 240, 6],
  maxMinutesInTrade: [60, 2880, 30],
  invalidationBufferAtr: [0, 1, 0.05],
  spreadMaxPoints: [1, 300, 1],
  spreadPointSize: [0.00001, 10, 0.00001],
  spreadAtrMaxRatio: [0.005, 0.5, 0.005],
  minSignalScore: [50, 95, 1],
  partialAtAtr: [0.5, 4, 0.1],
  partialCloseFraction: [0.1, 0.8, 0.1],
  breakevenTriggerAtr: [0.8, 4, 0.1],
  trailingStartAtr: [1, 6, 0.1],
  trailingDistanceAtr: [0.5, 3, 0.1],
});

const INTEGER_FIELDS = new Set([
  'setupFastEmaPeriod', 'setupSlowEmaPeriod', 'higherFastEmaPeriod', 'higherSlowEmaPeriod',
  'entryEmaPeriod', 'atrPeriod', 'longAtrPeriod', 'shortAtrPeriod', 'trendSlopeLookbackBars',
  'efficiencyLookbackBars', 'structureLookbackBars', 'breakoutSearchBars', 'confirmOutsideBars',
  'pullbackLookbackEntryBars', 'secondaryPullbackLookbackBars', 'secondaryTrendHoldBars',
  'secondaryMinPullbackBars', 'turnVolumeLookbackBars', 'cooldownBarsAfterAnyExit',
  'cooldownBarsAfterSL', 'maxDailyTrades',
  'maxDailyLosses', 'maxConsecutiveLosses', 'lossStreakCooldownBars', 'maxBarsInTrade',
  'maxMinutesInTrade', 'minSignalScore',
]);
const BOOLEAN_FIELDS = new Set([
  'enabled', 'enableBuy', 'enableSell', 'enableSecondaryTrendPullback', 'blockNewsWindow',
  'useSpreadFilter', 'useTurnVolumeCap', 'blockCashOpenChaos', 'requireOpeningRangeHold',
  'rejectIfSpreadUnavailable', 'rejectIfTurnVolumeUnavailable', 'debugSignal',
]);

const DEFAULT_PARAMETER_SCHEMA = Object.freeze(Object.entries(DEFAULTS).map(([key, defaultValue]) => {
  if (SCHEMA_META[key]) {
    const [min, max, step] = SCHEMA_META[key];
    return { key, label: key, type: 'number', defaultValue, min, max, step };
  }
  if (BOOLEAN_FIELDS.has(key)) return { key, label: key, type: 'boolean', defaultValue };
  if (key === 'allowedUtcHours') return { key, label: key, type: 'json', defaultValue };
  return { key, label: key, type: 'string', defaultValue };
}));

function cloneValue(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function toNumber(value, fallback = null) {
  if (value == null || value === '') return fallback;
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function round(value, digits = 5) {
  const number = Number(value);
  return Number.isFinite(number) ? parseFloat(number.toFixed(digits)) : null;
}

function getTime(candle = {}) {
  return candle.time || candle.timestamp || candle.date || null;
}

function getEpoch(candle = {}) {
  const epoch = Date.parse(getTime(candle));
  return Number.isFinite(epoch) ? epoch : null;
}

function getNewYorkTimeParts(value) {
  const epoch = value instanceof Date ? value.getTime() : Number(value);
  if (!Number.isFinite(epoch)) return null;
  const cached = newYorkTimePartsCache.get(epoch);
  if (cached) return cached;
  const lookup = {};
  for (const part of newYorkTimeFormatter.formatToParts(new Date(epoch))) {
    if (part.type !== 'literal') lookup[part.type] = part.value;
  }
  const year = Number(lookup.year);
  const month = Number(lookup.month);
  const day = Number(lookup.day);
  const hour = Number(lookup.hour);
  const minute = Number(lookup.minute);
  if (![year, month, day, hour, minute].every(Number.isFinite)) return null;
  const result = {
    year,
    month,
    day,
    hour,
    minute,
    minuteOfDay: (hour * 60) + minute,
    dateKey: [year, String(month).padStart(2, '0'), String(day).padStart(2, '0')].join('-'),
  };
  if (newYorkTimePartsCache.size >= NEW_YORK_TIME_CACHE_LIMIT) newYorkTimePartsCache.clear();
  newYorkTimePartsCache.set(epoch, result);
  return result;
}

function buildOpeningSessionGuard(entries, currentBar, direction, parameters, atr, evaluationCloseEpoch) {
  if (!parameters.blockCashOpenChaos && !parameters.requireOpeningRangeHold) {
    return { passed: true, applicable: false, reasonCode: null };
  }

  const evaluationDate = new Date(evaluationCloseEpoch);
  const evaluationUtcMinute = (evaluationDate.getUTCHours() * 60) + evaluationDate.getUTCMinutes();
  if (
    evaluationUtcMinute < EARLIEST_CASH_OPEN_UTC_MINUTE
    || evaluationUtcMinute >= LATEST_GUARD_END_UTC_MINUTE
  ) {
    return { passed: true, applicable: false, reasonCode: null };
  }

  const evaluationParts = getNewYorkTimeParts(evaluationCloseEpoch);
  if (!evaluationParts) {
    return { passed: false, applicable: true, reasonCode: 'NEW_YORK_SESSION_TIME_UNAVAILABLE' };
  }

  const rangeEndMinute = CASH_OPEN_MINUTE + OPENING_RANGE_MINUTES;
  const guardEndMinute = CASH_OPEN_MINUTE + OPENING_GUARD_WINDOW_MINUTES;
  if (
    evaluationParts.minuteOfDay < CASH_OPEN_MINUTE
    || evaluationParts.minuteOfDay >= guardEndMinute
  ) {
    return {
      passed: true,
      applicable: false,
      reasonCode: null,
      dateKey: evaluationParts.dateKey,
      minuteOfDay: evaluationParts.minuteOfDay,
    };
  }

  if (parameters.blockCashOpenChaos && evaluationParts.minuteOfDay < rangeEndMinute) {
    return {
      passed: false,
      applicable: true,
      reasonCode: 'CASH_OPEN_CHAOS_WINDOW',
      dateKey: evaluationParts.dateKey,
      minuteOfDay: evaluationParts.minuteOfDay,
      rangeEndMinute,
    };
  }

  if (!parameters.requireOpeningRangeHold) {
    return {
      passed: true,
      applicable: true,
      reasonCode: null,
      dateKey: evaluationParts.dateKey,
      minuteOfDay: evaluationParts.minuteOfDay,
    };
  }

  const entryDuration = getTimeframeDurationMs(parameters.entryTimeframe) || 0;
  const source = Array.isArray(entries) ? entries : [];
  const openingRangeBars = source.filter((candle) => {
    const epoch = getEpoch(candle);
    const parts = getNewYorkTimeParts(epoch);
    return epoch != null
      && parts?.dateKey === evaluationParts.dateKey
      && parts.minuteOfDay >= CASH_OPEN_MINUTE
      && parts.minuteOfDay < rangeEndMinute
      && epoch + entryDuration <= evaluationCloseEpoch;
  });
  const highs = openingRangeBars.map(getHigh).filter(Number.isFinite);
  const lows = openingRangeBars.map(getLow).filter(Number.isFinite);
  if (
    openingRangeBars.length < OPENING_RANGE_MIN_BARS
    || highs.length !== openingRangeBars.length
    || lows.length !== openingRangeBars.length
  ) {
    return {
      passed: false,
      applicable: true,
      reasonCode: 'OPENING_RANGE_UNAVAILABLE',
      dateKey: evaluationParts.dateKey,
      openingRangeBars: openingRangeBars.length,
      requiredOpeningRangeBars: OPENING_RANGE_MIN_BARS,
    };
  }

  const openingRangeHigh = Math.max(...highs);
  const openingRangeLow = Math.min(...lows);
  const level = direction === 'BUY' ? openingRangeHigh : openingRangeLow;
  const currentEpoch = getEpoch(currentBar);
  const postRangeBars = source.filter((candle) => {
    const epoch = getEpoch(candle);
    const parts = getNewYorkTimeParts(epoch);
    return epoch != null
      && epoch < currentEpoch
      && parts?.dateKey === evaluationParts.dateKey
      && parts.minuteOfDay >= rangeEndMinute;
  });

  let streak = 0;
  let confirmation = null;
  let confirmationIndex = -1;
  for (let index = 0; index < postRangeBars.length; index += 1) {
    const close = getClose(postRangeBars[index]);
    const outside = direction === 'BUY'
      ? close > level + parameters.breakoutBufferAtr * atr
      : close < level - parameters.breakoutBufferAtr * atr;
    streak = outside ? streak + 1 : 0;
    if (streak >= parameters.confirmOutsideBars) {
      confirmation = postRangeBars[index];
      confirmationIndex = index;
      break;
    }
  }
  if (!confirmation) {
    return {
      passed: false,
      applicable: true,
      reasonCode: 'WAITING_FOR_OPENING_RANGE_HOLD',
      dateKey: evaluationParts.dateKey,
      openingRangeHigh,
      openingRangeLow,
      level,
      postRangeBars: postRangeBars.length,
    };
  }

  const heldBars = [...postRangeBars.slice(confirmationIndex + 1), currentBar];
  const held = heldBars.every((candle) => {
    const close = getClose(candle);
    return direction === 'BUY'
      ? close >= level - parameters.maxRetestOvershootAtr * atr
      : close <= level + parameters.maxRetestOvershootAtr * atr;
  });
  if (!held) {
    return {
      passed: false,
      applicable: true,
      reasonCode: 'OPENING_RANGE_RECLAIMED',
      dateKey: evaluationParts.dateKey,
      openingRangeHigh,
      openingRangeLow,
      level,
      confirmationTime: getTime(confirmation),
    };
  }

  return {
    passed: true,
    applicable: true,
    reasonCode: null,
    dateKey: evaluationParts.dateKey,
    minuteOfDay: evaluationParts.minuteOfDay,
    openingRangeHigh,
    openingRangeLow,
    level,
    openingRangeBars: openingRangeBars.length,
    confirmationTime: getTime(confirmation),
    closedBarSafe: true,
  };
}

function getClose(candle = {}) { return toNumber(candle.close, null); }
function getOpen(candle = {}) { return toNumber(candle.open, null); }
function getHigh(candle = {}) { return toNumber(candle.high, null); }
function getLow(candle = {}) { return toNumber(candle.low, null); }
function getVolume(candle = {}) {
  const values = [candle.realVolume, candle.volume, candle.tickVolume]
    .map((value) => toNumber(value, null));
  return values.find((value) => Number.isFinite(value) && value > 0) ?? null;
}

function normalizeBoolean(value, fallback) {
  if (typeof value === 'boolean') return value;
  if (value === 'true' || value === 1 || value === '1') return true;
  if (value === 'false' || value === 0 || value === '0') return false;
  return fallback;
}

function normalizeParameters(raw = {}) {
  const parameters = { ...cloneValue(DEFAULTS), ...(raw || {}) };
  for (const [key, [min, max]] of Object.entries(SCHEMA_META)) {
    const value = clamp(toNumber(parameters[key], DEFAULTS[key]), min, max);
    parameters[key] = INTEGER_FIELDS.has(key) ? Math.floor(value) : value;
  }
  for (const key of BOOLEAN_FIELDS) {
    parameters[key] = normalizeBoolean(parameters[key], DEFAULTS[key]);
  }
  return parameters;
}

function parseUtcHours(value) {
  const values = Array.isArray(value) ? value : String(value || '').split(',');
  return values.map(Number).filter((hour) => Number.isInteger(hour) && hour >= 0 && hour <= 23);
}

function latestEma(candles, period, offset = 0) {
  const series = indicatorService.ema(candles.map(getClose), period);
  return toNumber(series[series.length - 1 - offset], null);
}

function latestAtr(candles, period) {
  const series = indicatorService.atr(candles, period);
  return toNumber(series[series.length - 1], null);
}

function simpleAtr(candles, period) {
  const slice = candles.slice(-period - 1);
  if (slice.length < period + 1) return null;
  const ranges = [];
  for (let index = 1; index < slice.length; index += 1) {
    const high = getHigh(slice[index]);
    const low = getLow(slice[index]);
    const previousClose = getClose(slice[index - 1]);
    if (![high, low, previousClose].every(Number.isFinite)) return null;
    ranges.push(Math.max(high - low, Math.abs(high - previousClose), Math.abs(low - previousClose)));
  }
  return ranges.reduce((sum, value) => sum + value, 0) / ranges.length;
}

function directionalEfficiency(candles, lookback) {
  const closes = candles.slice(-lookback - 1).map(getClose);
  if (closes.length < lookback + 1 || closes.some((value) => !Number.isFinite(value))) return null;
  let path = 0;
  for (let index = 1; index < closes.length; index += 1) {
    path += Math.abs(closes[index] - closes[index - 1]);
  }
  return path > 0 ? Math.abs(closes[closes.length - 1] - closes[0]) / path : 0;
}

function filterCompleted(candles, evaluationCloseEpoch, timeframe, maxBars) {
  const duration = getTimeframeDurationMs(timeframe) || 0;
  const source = Array.isArray(candles) ? candles : [];
  let endIndex = source.length;
  while (endIndex > 0) {
    const epoch = getEpoch(source[endIndex - 1]);
    if (epoch != null && epoch + duration <= evaluationCloseEpoch) break;
    endIndex -= 1;
  }
  return source
    .slice(Math.max(0, endIndex - maxBars - 2), endIndex)
    .filter((candle) => {
      const epoch = getEpoch(candle);
      return epoch != null && epoch + duration <= evaluationCloseEpoch;
    })
    .slice(-maxBars);
}
function selectEvaluation(context, parameters) {
  const entries = Array.isArray(context.candles?.entry) ? context.candles.entry : [];
  const explicit = context.currentBar && getEpoch(context.currentBar) != null;
  const currentBar = explicit ? context.currentBar : entries[entries.length - 2];
  const currentEpoch = getEpoch(currentBar || {});
  const entryDuration = getTimeframeDurationMs(parameters.entryTimeframe) || 0;
  const maxEntryHistory = Math.max(
    parameters.longAtrPeriod + parameters.pullbackLookbackEntryBars + 20,
    240
  );
  let endIndex = entries.length - (explicit ? 0 : 1);
  while (endIndex > 0) {
    const epoch = getEpoch(entries[endIndex - 1]);
    if (epoch != null && currentEpoch != null && epoch <= currentEpoch) break;
    endIndex -= 1;
  }
  const entryCandles = currentEpoch == null
    ? []
    : entries
      .slice(Math.max(0, endIndex - maxEntryHistory), endIndex)
      .filter((candle) => {
        const epoch = getEpoch(candle);
        return epoch != null && epoch <= currentEpoch;
      });
  return {
    currentBar,
    currentEpoch,
    evaluationCloseEpoch: currentEpoch == null ? null : currentEpoch + entryDuration,
    entryCandles,
  };
}
function buildTrendRegime(setup, higher, parameters) {
  const setupAtr = latestAtr(setup, parameters.atrPeriod);
  const higherAtr = latestAtr(higher, parameters.atrPeriod);
  const setupFast = latestEma(setup, parameters.setupFastEmaPeriod);
  const setupSlow = latestEma(setup, parameters.setupSlowEmaPeriod);
  const setupFastPast = latestEma(setup, parameters.setupFastEmaPeriod, parameters.trendSlopeLookbackBars);
  const higherFast = latestEma(higher, parameters.higherFastEmaPeriod);
  const higherSlow = latestEma(higher, parameters.higherSlowEmaPeriod);
  const higherFastPast = latestEma(higher, parameters.higherFastEmaPeriod, parameters.trendSlopeLookbackBars);
  const setupClose = getClose(setup[setup.length - 1]);
  const higherClose = getClose(higher[higher.length - 1]);
  const efficiency = directionalEfficiency(setup, parameters.efficiencyLookbackBars);
  const required = [
    setupAtr, higherAtr, setupFast, setupSlow, setupFastPast, higherFast,
    higherSlow, higherFastPast, setupClose, higherClose, efficiency,
  ];
  if (!required.every(Number.isFinite) || setupAtr <= 0 || higherAtr <= 0) {
    return { direction: null, reasonCode: 'TREND_DATA_UNAVAILABLE' };
  }

  const setupSeparationAtr = Math.abs(setupFast - setupSlow) / setupAtr;
  const higherSeparationAtr = Math.abs(higherFast - higherSlow) / higherAtr;
  const setupSlopeAtr = (setupFast - setupFastPast) / setupAtr;
  const higherSlopeAtr = (higherFast - higherFastPast) / higherAtr;
  const strengthPassed = setupSeparationAtr >= parameters.minSetupTrendSeparationAtr
    && higherSeparationAtr >= parameters.minHigherTrendSeparationAtr
    && efficiency >= parameters.minDirectionalEfficiency;
  const bullish = strengthPassed
    && setupFast > setupSlow && higherFast > higherSlow
    && setupClose > setupSlow && higherClose > higherSlow
    && setupSlopeAtr >= parameters.minTrendSlopeAtr
    && higherSlopeAtr >= parameters.minTrendSlopeAtr;
  const bearish = strengthPassed
    && setupFast < setupSlow && higherFast < higherSlow
    && setupClose < setupSlow && higherClose < higherSlow
    && setupSlopeAtr <= -parameters.minTrendSlopeAtr
    && higherSlopeAtr <= -parameters.minTrendSlopeAtr;

  return {
    direction: bullish ? 'BUY' : bearish ? 'SELL' : null,
    reasonCode: bullish || bearish ? null : 'DIRECTION_NOT_CLEAR',
    setupAtr,
    higherAtr,
    setupFast,
    setupSlow,
    higherFast,
    higherSlow,
    setupSeparationAtr,
    higherSeparationAtr,
    setupSlopeAtr,
    higherSlopeAtr,
    efficiency,
  };
}

function findBreakout(setup, direction, parameters, atr, evaluationCloseEpoch) {
  const duration = getTimeframeDurationMs(parameters.setupTimeframe) || 0;
  const entryDuration = getTimeframeDurationMs(parameters.entryTimeframe) || 0;
  const minimumPatternBars = parameters.confirmOutsideBars + 2;
  const end = setup.length - 1;
  const first = Math.max(parameters.structureLookbackBars, end - parameters.breakoutSearchBars);
  for (let index = end; index >= first; index -= 1) {
    const trigger = setup[index];
    const triggerCompleteEpoch = getEpoch(trigger) + duration;
    if (!Number.isFinite(triggerCompleteEpoch) || triggerCompleteEpoch >= evaluationCloseEpoch) continue;
    if (triggerCompleteEpoch + minimumPatternBars * entryDuration >= evaluationCloseEpoch) continue;
    const prior = setup.slice(index - parameters.structureLookbackBars, index);
    const structureHigh = Math.max(...prior.map(getHigh).filter(Number.isFinite));
    const structureLow = Math.min(...prior.map(getLow).filter(Number.isFinite));
    const close = getClose(trigger);
    const open = getOpen(trigger);
    if (![structureHigh, structureLow, close, open].every(Number.isFinite)) continue;
    const bodyAtr = Math.abs(close - open) / atr;
    if (bodyAtr < parameters.minBreakoutBodyAtr || bodyAtr > parameters.maxBreakoutBodyAtr) continue;
    const level = direction === 'BUY' ? structureHigh : structureLow;
    const broken = direction === 'BUY'
      ? close > level + parameters.breakoutBufferAtr * atr
      : close < level - parameters.breakoutBufferAtr * atr;
    if (broken) {
      return { direction, trigger, triggerCompleteEpoch, level, structureHigh, structureLow, bodyAtr };
    }
  }
  return null;
}

function findConfirmation(entries, breakout, currentEpoch, parameters, atr) {
  const bars = entries.filter((candle) => {
    const epoch = getEpoch(candle);
    return epoch != null && epoch >= breakout.triggerCompleteEpoch && epoch < currentEpoch;
  });
  let streak = 0;
  for (const candle of bars) {
    const close = getClose(candle);
    const outside = breakout.direction === 'BUY'
      ? close > breakout.level + parameters.breakoutBufferAtr * atr
      : close < breakout.level - parameters.breakoutBufferAtr * atr;
    streak = outside ? streak + 1 : 0;
    if (streak >= parameters.confirmOutsideBars) return candle;
  }
  return null;
}

function analyzePullback(entries, currentBar, breakout, confirmation, direction, parameters, atr) {
  const currentEpoch = getEpoch(currentBar);
  const confirmationEpoch = getEpoch(confirmation);
  const pullbackBars = entries
    .filter((candle) => {
      const epoch = getEpoch(candle);
      return epoch != null && epoch > confirmationEpoch && epoch < currentEpoch;
    })
    .slice(-parameters.pullbackLookbackEntryBars);
  if (!pullbackBars.length) return { passed: false, reasonCode: 'WAITING_FOR_PULLBACK' };

  const previous = entries[entries.length - 2];
  if (!previous || getEpoch(previous) >= currentEpoch) {
    return { passed: false, reasonCode: 'PREVIOUS_ENTRY_BAR_UNAVAILABLE' };
  }
  const patternBars = [confirmation, ...pullbackBars];
  const extremeValues = patternBars.map(direction === 'BUY' ? getLow : getHigh);
  const extreme = direction === 'BUY' ? Math.min(...extremeValues) : Math.max(...extremeValues);
  const extremeIndex = extremeValues.lastIndexOf(extreme);
  const impulseBars = patternBars.slice(0, Math.max(1, extremeIndex));
  const favourableExtreme = direction === 'BUY'
    ? Math.max(...impulseBars.map(getHigh).filter(Number.isFinite))
    : Math.min(...impulseBars.map(getLow).filter(Number.isFinite));
  const closes = pullbackBars.map(getClose).filter(Number.isFinite);
  if (!Number.isFinite(extreme) || !Number.isFinite(favourableExtreme) || !closes.length) {
    return { passed: false, reasonCode: 'PULLBACK_DATA_UNAVAILABLE' };
  }

  const pullbackDepthAtr = direction === 'BUY'
    ? (favourableExtreme - extreme) / atr
    : (extreme - favourableExtreme) / atr;
  const meaningfulPullback = pullbackDepthAtr >= parameters.minPullbackDepthAtr
    && pullbackDepthAtr <= parameters.maxPullbackDepthAtr;
  const held = direction === 'BUY'
    ? Math.min(...closes) >= breakout.level - parameters.maxRetestOvershootAtr * atr
    : Math.max(...closes) <= breakout.level + parameters.maxRetestOvershootAtr * atr;
  const bodyAtr = Math.abs(getClose(currentBar) - getOpen(currentBar)) / atr;
  const turns = direction === 'BUY'
    ? getClose(currentBar) > getOpen(currentBar) && getClose(currentBar) > getHigh(previous) && getLow(currentBar) > extreme
    : getClose(currentBar) < getOpen(currentBar) && getClose(currentBar) < getLow(previous) && getHigh(currentBar) < extreme;
  const extensionAtr = direction === 'BUY'
    ? (getClose(currentBar) - extreme) / atr
    : (extreme - getClose(currentBar)) / atr;
  const bodyPassed = bodyAtr >= parameters.minTurnBodyAtr && bodyAtr <= parameters.maxTurnBodyAtr;
  const extensionPassed = extensionAtr >= parameters.minEntryExtensionAtr
    && extensionAtr <= parameters.maxEntryExtensionAtr;

  return {
    passed: meaningfulPullback && held && turns && bodyPassed && extensionPassed,
    reasonCode: pullbackDepthAtr < parameters.minPullbackDepthAtr
      ? 'PULLBACK_TOO_SHALLOW'
      : pullbackDepthAtr > parameters.maxPullbackDepthAtr
        ? 'PULLBACK_TOO_DEEP'
        : !held
          ? 'PULLBACK_INVALIDATED_STRUCTURE'
          : !turns
            ? 'WAITING_FOR_DIRECTIONAL_TURN'
            : !bodyPassed
              ? 'TURN_CANDLE_SIZE_FILTERED'
              : extensionAtr < parameters.minEntryExtensionAtr
                ? 'DIRECTIONAL_TURN_TOO_WEAK'
                : !extensionPassed
                  ? 'ENTRY_TOO_EXTENDED'
                : null,
    extreme,
    favourableExtreme,
    pullbackDepthAtr,
    meaningfulPullback,
    touched: meaningfulPullback,
    held,
    turns,
    bodyAtr,
    extensionAtr,
  };
}

function analyzeSecondaryTrendPullback(entries, currentBar, direction, parameters, atr, trend, entryEma) {
  const currentEpoch = getEpoch(currentBar);
  const setupFast = toNumber(trend?.setupFast, null);
  if (
    !Number.isFinite(currentEpoch)
    || !Number.isFinite(atr)
    || atr <= 0
    || !Number.isFinite(setupFast)
    || !Number.isFinite(entryEma)
  ) {
    return { passed: false, reasonCode: 'SECONDARY_PULLBACK_DATA_UNAVAILABLE' };
  }

  const history = (Array.isArray(entries) ? entries : [])
    .filter((candle) => {
      const epoch = getEpoch(candle);
      return epoch != null && epoch < currentEpoch;
    })
    .slice(-parameters.secondaryPullbackLookbackBars);
  const minimumHistory = parameters.secondaryTrendHoldBars + parameters.secondaryMinPullbackBars;
  if (history.length < minimumHistory) {
    return { passed: false, reasonCode: 'SECONDARY_PULLBACK_HISTORY_UNAVAILABLE' };
  }

  const currentClose = getClose(currentBar);
  const currentOpen = getOpen(currentBar);
  const currentHigh = getHigh(currentBar);
  const currentLow = getLow(currentBar);
  const previous = history[history.length - 1];
  if (![currentClose, currentOpen, currentHigh, currentLow].every(Number.isFinite) || !previous) {
    return { passed: false, reasonCode: 'SECONDARY_PULLBACK_DATA_UNAVAILABLE' };
  }

  let candidate = null;
  const latestPivotIndex = history.length - parameters.secondaryMinPullbackBars;
  for (let pivotIndex = latestPivotIndex; pivotIndex >= parameters.secondaryTrendHoldBars; pivotIndex -= 1) {
    const preTrend = history.slice(pivotIndex - parameters.secondaryTrendHoldBars, pivotIndex);
    const pullbackBars = history.slice(pivotIndex);
    const preCloses = preTrend.map(getClose);
    const pullbackCloses = pullbackBars.map(getClose);
    if (
      preCloses.some((value) => !Number.isFinite(value))
      || pullbackCloses.some((value) => !Number.isFinite(value))
    ) continue;

    const established = direction === 'BUY'
      ? preCloses.every((close) => close > setupFast)
      : preCloses.every((close) => close < setupFast);
    if (!established) continue;

    const counterTrendBars = pullbackBars.filter((candle) => (
      direction === 'BUY'
        ? getClose(candle) < getOpen(candle)
        : getClose(candle) > getOpen(candle)
    )).length;
    const pullbackProgressed = direction === 'BUY'
      ? getClose(pullbackBars[pullbackBars.length - 1]) < getOpen(pullbackBars[0])
      : getClose(pullbackBars[pullbackBars.length - 1]) > getOpen(pullbackBars[0]);
    if (counterTrendBars < parameters.secondaryMinPullbackBars || !pullbackProgressed) continue;

    const firstOpen = getOpen(preTrend[0]);
    const lastClose = getClose(preTrend[preTrend.length - 1]);
    const impulseAtr = direction === 'BUY'
      ? (lastClose - firstOpen) / atr
      : (firstOpen - lastClose) / atr;
    if (!Number.isFinite(impulseAtr) || impulseAtr < parameters.secondaryMinImpulseAtr) continue;

    const favourableExtreme = direction === 'BUY'
      ? Math.max(...preTrend.map(getHigh).filter(Number.isFinite))
      : Math.min(...preTrend.map(getLow).filter(Number.isFinite));
    const extreme = direction === 'BUY'
      ? Math.min(...pullbackBars.map(getLow).filter(Number.isFinite))
      : Math.max(...pullbackBars.map(getHigh).filter(Number.isFinite));
    if (!Number.isFinite(favourableExtreme) || !Number.isFinite(extreme)) continue;

    const pullbackDepthAtr = direction === 'BUY'
      ? (favourableExtreme - extreme) / atr
      : (extreme - favourableExtreme) / atr;
    const meaningfulPullback = pullbackDepthAtr >= parameters.minPullbackDepthAtr
      && pullbackDepthAtr <= parameters.maxPullbackDepthAtr;
    const held = direction === 'BUY'
      ? Math.min(...pullbackCloses) >= setupFast - parameters.maxRetestOvershootAtr * atr
      : Math.max(...pullbackCloses) <= setupFast + parameters.maxRetestOvershootAtr * atr;
    const reachedEntryEma = direction === 'BUY'
      ? extreme <= entryEma + parameters.secondaryMaxEntryEmaDistanceAtr * atr
      : extreme >= entryEma - parameters.secondaryMaxEntryEmaDistanceAtr * atr;
    if (!meaningfulPullback || !held || !reachedEntryEma) continue;

    candidate = {
      preTrend,
      pullbackBars,
      extreme,
      favourableExtreme,
      pullbackDepthAtr,
      meaningfulPullback,
      held,
      impulseAtr,
      counterTrendBars,
      pullbackProgressed,
      reachedEntryEma,
      entryEma,
      holdLevel: setupFast,
      confirmation: preTrend[preTrend.length - 1],
    };
    break;
  }

  if (!candidate) {
    return { passed: false, reasonCode: 'WAITING_FOR_SECONDARY_TREND_PULLBACK' };
  }

  const bodyAtr = Math.abs(currentClose - currentOpen) / atr;
  const turns = direction === 'BUY'
    ? currentClose > currentOpen && currentClose > getHigh(previous) && currentLow > candidate.extreme
    : currentClose < currentOpen && currentClose < getLow(previous) && currentHigh < candidate.extreme;
  const extensionAtr = direction === 'BUY'
    ? (currentClose - candidate.extreme) / atr
    : (candidate.extreme - currentClose) / atr;
  const bodyPassed = bodyAtr >= parameters.minTurnBodyAtr && bodyAtr <= parameters.maxTurnBodyAtr;
  const extensionPassed = extensionAtr >= parameters.minEntryExtensionAtr
    && extensionAtr <= parameters.maxEntryExtensionAtr;

  return {
    ...candidate,
    passed: turns && bodyPassed && extensionPassed,
    reasonCode: !turns
      ? 'WAITING_FOR_SECONDARY_DIRECTIONAL_TURN'
      : !bodyPassed
        ? 'SECONDARY_TURN_CANDLE_SIZE_FILTERED'
        : extensionAtr < parameters.minEntryExtensionAtr
          ? 'SECONDARY_DIRECTIONAL_TURN_TOO_WEAK'
          : !extensionPassed
            ? 'SECONDARY_ENTRY_TOO_EXTENDED'
            : null,
    touched: true,
    turns,
    bodyAtr,
    extensionAtr,
    module: 'ESTABLISHED_TREND_PULLBACK',
  };
}

function countConsecutiveLosses(trades) {
  let count = 0;
  for (let index = trades.length - 1; index >= 0; index -= 1) {
    if (toNumber(trades[index]?.pnl, 0) < 0) count += 1;
    else break;
  }
  return count;
}

function checkRiskGuards(context, parameters) {
  const barsSinceLastExit = toNumber(context.barsSinceLastExit, null);
  const lastReason = String(context.lastClosedTrade?.exitReason || '').toUpperCase();
  if (Number.isFinite(barsSinceLastExit) && barsSinceLastExit < parameters.cooldownBarsAfterAnyExit) {
    return { blocked: true, reasonCode: 'COOLDOWN_AFTER_EXIT' };
  }
  if (Number.isFinite(barsSinceLastExit) && lastReason.includes('SL') && barsSinceLastExit < parameters.cooldownBarsAfterSL) {
    return { blocked: true, reasonCode: 'COOLDOWN_AFTER_SL' };
  }
  const todayTrades = Array.isArray(context.todayTrades) ? context.todayTrades : [];
  const todayLosses = (Array.isArray(context.todayClosedTrades) ? context.todayClosedTrades : [])
    .filter((trade) => toNumber(trade.pnl, 0) < 0).length;
  if (todayTrades.length >= parameters.maxDailyTrades) return { blocked: true, reasonCode: 'MAX_DAILY_TRADES' };
  if (todayLosses >= parameters.maxDailyLosses) return { blocked: true, reasonCode: 'MAX_DAILY_LOSSES' };
  const consecutiveLosses = countConsecutiveLosses(context.closedTrades || []);
  if (
    consecutiveLosses >= parameters.maxConsecutiveLosses
    && (!Number.isFinite(barsSinceLastExit) || barsSinceLastExit < parameters.lossStreakCooldownBars)
  ) {
    return { blocked: true, reasonCode: 'TWO_LOSS_COOLDOWN', consecutiveLosses };
  }
  return { blocked: false, consecutiveLosses, todayLosses, todayTrades: todayTrades.length };
}

function resolveSpread(currentBar, atr, parameters) {
  if (!parameters.useSpreadFilter) return { passed: true, score: 5, source: 'disabled' };
  const spreadPoints = toNumber(currentBar.spread ?? currentBar.spreadPoints, null);
  if (!Number.isFinite(spreadPoints)) {
    return parameters.rejectIfSpreadUnavailable
      ? { passed: false, reasonCode: 'SPREAD_UNAVAILABLE', score: 0 }
      : { passed: true, score: 3, source: 'unavailable' };
  }
  const spreadAtr = spreadPoints * parameters.spreadPointSize / atr;
  const passed = spreadPoints <= parameters.spreadMaxPoints && spreadAtr <= parameters.spreadAtrMaxRatio;
  return { passed, reasonCode: passed ? null : 'SPREAD_TOO_WIDE', spreadPoints, spreadAtr, score: passed ? 5 : 0 };
}

function resolveTurnVolume(entries, currentBar, parameters) {
  if (!parameters.useTurnVolumeCap) {
    return { passed: true, source: 'disabled', relativeVolume: null };
  }
  const currentEpoch = getEpoch(currentBar);
  const currentVolume = getVolume(currentBar);
  const history = (Array.isArray(entries) ? entries : [])
    .filter((candle) => {
      const epoch = getEpoch(candle);
      return epoch != null && epoch < currentEpoch;
    })
    .slice(-parameters.turnVolumeLookbackBars);
  const volumes = history.map(getVolume);
  const available = Number.isFinite(currentVolume)
    && history.length >= parameters.turnVolumeLookbackBars
    && volumes.every(Number.isFinite);
  if (!available) {
    return parameters.rejectIfTurnVolumeUnavailable
      ? { passed: false, reasonCode: 'TURN_VOLUME_UNAVAILABLE', source: 'unavailable', relativeVolume: null }
      : { passed: true, source: 'unavailable', relativeVolume: null };
  }
  const averageVolume = volumes.reduce((sum, value) => sum + value, 0) / volumes.length;
  if (!Number.isFinite(averageVolume) || averageVolume <= 0) {
    return parameters.rejectIfTurnVolumeUnavailable
      ? { passed: false, reasonCode: 'TURN_VOLUME_UNAVAILABLE', source: 'unavailable', relativeVolume: null }
      : { passed: true, source: 'unavailable', relativeVolume: null };
  }
  const relativeVolume = currentVolume / averageVolume;
  const passed = relativeVolume <= parameters.maxTurnRelativeVolume;
  return {
    passed,
    reasonCode: passed ? null : 'TURN_VOLUME_TOO_HIGH',
    source: 'candle_volume',
    currentVolume,
    averageVolume,
    relativeVolume,
    maxTurnRelativeVolume: parameters.maxTurnRelativeVolume,
  };
}

function buildExitPlan(parameters) {
  return {
    breakeven: {
      enabled: true,
      triggerAtrMultiple: parameters.breakevenTriggerAtr,
      includeSpreadCompensation: true,
      extraBufferPips: 0,
    },
    trailing: {
      enabled: true,
      startAtrMultiple: Math.max(parameters.trailingStartAtr, parameters.breakevenTriggerAtr),
      distanceAtrMultiple: parameters.trailingDistanceAtr,
      mode: 'structure',
    },
    partials: [{
      atProfitAtr: parameters.partialAtAtr,
      closeFraction: parameters.partialCloseFraction,
      label: 'CLEAR_MOVE_PARTIAL',
    }],
    timeExit: { maxHoldMinutes: parameters.maxMinutesInTrade, reason: 'NAS100_TIME_EXIT' },
    adaptiveEvaluator: null,
  };
}

function noSignal(reasonCode, reason, status = 'NO_SETUP', metadata = {}) {
  return {
    signal: 'NONE',
    hasSignal: false,
    status,
    reasonCode,
    reason,
    metadata: {
      source: 'symbolCustom',
      setupType: 'nas100_trend_pullback_continuation',
      module: 'NAS100_TREND_PULLBACK_CONTINUATION',
      ...metadata,
    },
  };
}

class Nas100TrendPullbackContinuationV1 extends BaseSymbolCustom {
  constructor() {
    super({
      name: NAS100_TREND_PULLBACK_CONTINUATION_V1,
      symbol: 'NAS100',
      description: 'NAS100 trend continuation after a confirmed structure break, hold, pullback, and closed-bar directional turn.',
    });
    this.candidatePreset = CANDIDATE_PRESET;
    this.setupType = 'nas100_trend_pullback_continuation';
    this.allowLiveAnalysis = true;
  }

  getDefaultParameterSchema() {
    return cloneValue(DEFAULT_PARAMETER_SCHEMA);
  }

  getDefaultParameters() {
    return cloneValue(DEFAULTS);
  }

  normalizeParameters(raw) {
    return normalizeParameters(raw);
  }

  analyze(context = {}) {
    const parameters = normalizeParameters(context.parameters || {});
    const symbol = String(context.symbol || this.symbol).trim().toUpperCase();
    if (symbol !== 'NAS100' && !symbol.startsWith('NAS100')) {
      return noSignal('SYMBOL_NOT_SUPPORTED', 'NAS100 trend continuation supports NAS100 only', 'FILTERED');
    }
    if (!parameters.enabled) return noSignal('STRATEGY_DISABLED', 'Strategy disabled by parameters', 'DISABLED');

    const evaluation = selectEvaluation(context, parameters);
    if (!evaluation.currentBar || evaluation.evaluationCloseEpoch == null) {
      return noSignal('CLOSED_ENTRY_BAR_UNAVAILABLE', 'A closed entry candle is required');
    }
    const setup = filterCompleted(context.candles?.setup, evaluation.evaluationCloseEpoch, parameters.setupTimeframe, 420);
    const higher = filterCompleted(context.candles?.higher, evaluation.evaluationCloseEpoch, parameters.higherTimeframe, 300);
    const minSetup = Math.max(
      parameters.setupSlowEmaPeriod + parameters.trendSlopeLookbackBars + 10,
      parameters.longAtrPeriod + 5,
      parameters.structureLookbackBars + parameters.breakoutSearchBars + 5
    );
    const minHigher = parameters.higherSlowEmaPeriod + parameters.trendSlopeLookbackBars + 10;
    if (setup.length < minSetup || higher.length < minHigher || evaluation.entryCandles.length < parameters.longAtrPeriod + 5) {
      return noSignal('NOT_ENOUGH_CANDLES', 'Not enough closed candles for NAS100 trend pullback analysis', 'NO_SETUP', {
        setupCandles: setup.length,
        higherCandles: higher.length,
        entryCandles: evaluation.entryCandles.length,
      });
    }

    const trend = buildTrendRegime(setup, higher, parameters);
    const currentClose = getClose(evaluation.currentBar);
    if (context.openPosition) {
      const side = String(context.openPosition.side || context.openPosition.type || '').toUpperCase();
      const entryIndex = toNumber(context.openPosition.entryIndex, null);
      if (Number.isFinite(entryIndex) && Number(context.currentIndex) - entryIndex >= parameters.maxBarsInTrade) {
        return {
          signal: 'CLOSE',
          status: 'TRIGGERED',
          reasonCode: 'NAS100_MAX_BARS_EXIT',
          reason: 'NAS100 trend continuation reached max bars in trade',
          metadata: { setupType: this.setupType, module: 'NAS100_DIRECTION_EXIT', closedBarSafe: true },
        };
      }
      const setupAtr = toNumber(trend.setupAtr, null);
      const invalidated = Number.isFinite(setupAtr) && Number.isFinite(trend.setupSlow) && (
        side === 'BUY'
          ? trend.direction === 'SELL' || currentClose < trend.setupSlow - parameters.invalidationBufferAtr * setupAtr
          : trend.direction === 'BUY' || currentClose > trend.setupSlow + parameters.invalidationBufferAtr * setupAtr
      );
      if (invalidated) {
        return {
          signal: 'CLOSE',
          status: 'TRIGGERED',
          reasonCode: 'NAS100_ORIGINAL_DIRECTION_BROKEN',
          reason: 'NAS100 original trend direction is no longer valid on closed bars',
          metadata: {
            setupType: this.setupType,
            module: 'NAS100_DIRECTION_EXIT',
            closedBarSafe: true,
            trendDirection: trend.direction,
            setupSlow: trend.setupSlow,
          },
        };
      }
      return noSignal('POSITION_DIRECTION_INTACT', 'Open NAS100 position direction remains intact');
    }

    if (!trend.direction) {
      return noSignal(trend.reasonCode || 'DIRECTION_NOT_CLEAR', 'Setup and higher timeframe direction is not clear', 'FILTERED', { trend });
    }
    if ((trend.direction === 'BUY' && !parameters.enableBuy) || (trend.direction === 'SELL' && !parameters.enableSell)) {
      return noSignal('SIDE_DISABLED', trend.direction + ' entries are disabled', 'FILTERED');
    }

    const allowedHours = parseUtcHours(parameters.allowedUtcHours);
    const currentHour = new Date(evaluation.currentEpoch).getUTCHours();
    if (allowedHours.length && !allowedHours.includes(currentHour)) {
      return noSignal('UTC_HOUR_FILTERED', 'Current UTC hour is outside the configured session', 'FILTERED');
    }
    if (parameters.blockNewsWindow && (context.isNewsBlackout || context.newsFilter?.isNewsBlackout)) {
      return noSignal('NEWS_BLACKOUT', 'Major-news blackout is active', 'FILTERED');
    }
    const guard = checkRiskGuards(context, parameters);
    if (guard.blocked) return noSignal(guard.reasonCode, 'NAS100 risk guard is active', 'FILTERED', { guard });

    const atr = latestAtr(evaluation.entryCandles, parameters.atrPeriod);
    const longAtr = latestAtr(evaluation.entryCandles, parameters.longAtrPeriod);
    const shortAtr = simpleAtr(evaluation.entryCandles, parameters.shortAtrPeriod);
    if (![atr, longAtr, shortAtr].every(Number.isFinite) || atr <= 0 || longAtr <= 0) {
      return noSignal('ATR_UNAVAILABLE', 'ATR data is unavailable', 'FILTERED');
    }
    const atrRatio = atr / longAtr;
    const atrSpikeRatio = shortAtr / longAtr;
    if (atrRatio < parameters.minAtrRatio || atrRatio > parameters.maxAtrRatio || atrSpikeRatio > parameters.maxAtrSpikeRatio) {
      return noSignal('VOLATILITY_REGIME_FILTERED', 'Volatility is too quiet or too chaotic', 'FILTERED');
    }
    const spread = resolveSpread(evaluation.currentBar, atr, parameters);
    if (!spread.passed) return noSignal(spread.reasonCode, 'Spread is too wide', 'FILTERED', { spread });

    const openingSession = buildOpeningSessionGuard(
      evaluation.entryCandles,
      evaluation.currentBar,
      trend.direction,
      parameters,
      atr,
      evaluation.evaluationCloseEpoch
    );
    if (!openingSession.passed) {
      return noSignal(
        openingSession.reasonCode,
        'Waiting for the New York cash-open range to form, break, and hold on closed bars',
        'FILTERED',
        { openingSession }
      );
    }

    const entryEma = latestEma(evaluation.entryCandles, parameters.entryEmaPeriod);
    if (!Number.isFinite(entryEma)) {
      return noSignal('ENTRY_EMA_UNAVAILABLE', 'Entry EMA is unavailable', 'FILTERED');
    }

    let entryModule = 'BREAKOUT_PULLBACK';
    let breakout = findBreakout(setup, trend.direction, parameters, trend.setupAtr, evaluation.evaluationCloseEpoch);
    let confirmation = breakout
      ? findConfirmation(evaluation.entryCandles, breakout, evaluation.currentEpoch, parameters, atr)
      : null;
    let pullback = breakout && confirmation
      ? analyzePullback(
        evaluation.entryCandles,
        evaluation.currentBar,
        breakout,
        confirmation,
        trend.direction,
        parameters,
        atr
      )
      : null;
    const primaryReasonCode = !breakout
      ? 'WAITING_FOR_CONFIRMED_BREAKOUT'
      : !confirmation
        ? 'WAITING_FOR_BREAKOUT_HOLD'
        : pullback?.reasonCode;
    let secondaryPullback = null;

    if (!pullback?.passed && parameters.enableSecondaryTrendPullback) {
      secondaryPullback = analyzeSecondaryTrendPullback(
        evaluation.entryCandles,
        evaluation.currentBar,
        trend.direction,
        parameters,
        atr,
        trend,
        entryEma
      );
      if (secondaryPullback.passed) {
        entryModule = 'ESTABLISHED_TREND_PULLBACK';
        pullback = secondaryPullback;
        confirmation = secondaryPullback.confirmation;
        breakout = {
          direction: trend.direction,
          trigger: secondaryPullback.confirmation,
          triggerCompleteEpoch: getEpoch(secondaryPullback.confirmation),
          level: secondaryPullback.holdLevel,
          structureHigh: trend.direction === 'BUY'
            ? secondaryPullback.favourableExtreme
            : secondaryPullback.extreme,
          structureLow: trend.direction === 'BUY'
            ? secondaryPullback.extreme
            : secondaryPullback.favourableExtreme,
          bodyAtr: null,
        };
      }
    }

    if (!pullback?.passed) {
      const reasonCode = secondaryPullback?.reasonCode || primaryReasonCode;
      return noSignal(
        reasonCode,
        'Waiting for a confirmed breakout pullback or established-trend secondary pullback',
        'NO_SETUP',
        { primaryReasonCode, primaryPullback: pullback, secondaryPullback }
      );
    }

    const emaAligned = trend.direction === 'BUY' ? currentClose > entryEma : currentClose < entryEma;
    if (!emaAligned) return noSignal('ENTRY_EMA_NOT_RECLAIMED', 'Directional turn has not reclaimed the entry EMA');
    const turnVolume = resolveTurnVolume(evaluation.entryCandles, evaluation.currentBar, parameters);
    if (!turnVolume.passed) {
      return noSignal(
        turnVolume.reasonCode,
        'Directional turn volume is too high for a controlled pullback continuation',
        'FILTERED',
        { turnVolume }
      );
    }

    let stopLoss = trend.direction === 'BUY'
      ? pullback.extreme - parameters.stopBufferAtr * atr
      : pullback.extreme + parameters.stopBufferAtr * atr;
    const minRiskDistance = parameters.minRiskAtr * atr;
    if (Math.abs(currentClose - stopLoss) < minRiskDistance) {
      stopLoss = trend.direction === 'BUY'
        ? Math.min(stopLoss, currentClose - minRiskDistance)
        : Math.max(stopLoss, currentClose + minRiskDistance);
    }
    const riskDistance = Math.abs(currentClose - stopLoss);
    const riskAtr = riskDistance / atr;
    if (riskAtr > parameters.maxRiskAtr) {
      return noSignal('STRUCTURE_STOP_TOO_WIDE', 'Pullback structure requires too much risk', 'FILTERED', { riskAtr });
    }
    const takeProfit = trend.direction === 'BUY'
      ? currentClose + riskDistance * parameters.riskReward
      : currentClose - riskDistance * parameters.riskReward;

    const score = {
      timeframeAlignment: 24,
      trendSeparation: Math.min(12, 6 + trend.setupSeparationAtr * 4 + trend.higherSeparationAtr * 4),
      trendSlope: Math.min(10, 5 + Math.abs(trend.setupSlopeAtr) * 5 + Math.abs(trend.higherSlopeAtr) * 5),
      directionalEfficiency: Math.min(10, trend.efficiency * 16),
      priorBreakout: entryModule === 'BREAKOUT_PULLBACK' ? 12 : 0,
      breakoutHold: entryModule === 'BREAKOUT_PULLBACK' ? 12 : 0,
      establishedTrend: entryModule === 'ESTABLISHED_TREND_PULLBACK' ? 16 : 0,
      secondaryImpulse: entryModule === 'ESTABLISHED_TREND_PULLBACK' ? 8 : 0,
      heldPullback: 12,
      directionalTurn: 8,
      cost: spread.score,
      volatility: 5,
    };
    score.totalScore = Math.min(100, Object.values(score).reduce((sum, value) => sum + Number(value || 0), 0));
    if (score.totalScore < parameters.minSignalScore) {
      return noSignal('SIGNAL_SCORE_TOO_LOW', 'Continuation quality score is below threshold', 'FILTERED', { score });
    }

    const effectiveExitPlan = buildExitPlan(parameters);
    const metadata = {
      source: 'symbolCustom',
      symbolCustomName: this.name,
      logicName: this.name,
      strategyType: 'SymbolCustom',
      setupType: this.setupType,
      module: 'NAS100_TREND_PULLBACK_CONTINUATION',
      pattern: entryModule === 'ESTABLISHED_TREND_PULLBACK'
        ? (trend.direction === 'BUY' ? 'BULL_ESTABLISHED_TREND_PULLBACK' : 'BEAR_ESTABLISHED_TREND_REBOUND')
        : (trend.direction === 'BUY' ? 'BULL_TREND_PULLBACK_HOLD' : 'BEAR_TREND_REBOUND_FAILURE'),
      entryModule,
      candidatePreset: this.candidatePreset,
      side: trend.direction,
      closedBarSafe: true,
      repaintSafe: true,
      atr,
      longAtr,
      atrRatio,
      atrSpikeRatio,
      structureHigh: breakout.structureHigh,
      structureLow: breakout.structureLow,
      structureLevel: breakout.level,
      zoneBoundary: breakout.level,
      entrySwing: pullback.extreme,
      structureAnchor: pullback.extreme,
      riskDistance,
      riskAtr,
      score,
      trend,
      pullback,
      spread,
      turnVolume,
      openingSession,
      effectiveExitPlan,
      requireNewStructureForProtection: true,
      parameters: parameters.debugSignal ? cloneValue(parameters) : undefined,
    };

    return {
      signal: trend.direction,
      hasSignal: true,
      status: 'TRIGGERED',
      reasonCode: entryModule === 'ESTABLISHED_TREND_PULLBACK'
        ? 'NAS100_ESTABLISHED_TREND_PULLBACK_' + trend.direction
        : 'NAS100_TREND_PULLBACK_CONTINUATION_' + trend.direction,
      reason: entryModule === 'ESTABLISHED_TREND_PULLBACK'
        ? trend.direction + ' NAS100 continuation after an established-trend pullback failure'
        : trend.direction + ' NAS100 trend continuation after breakout hold and pullback failure',
      confidence: round(score.totalScore / 100, 4),
      rawConfidence: round(score.totalScore / 100, 4),
      marketQualityScore: round(score.totalScore, 2),
      marketQualityThreshold: parameters.minSignalScore,
      sl: round(stopLoss),
      tp: round(takeProfit),
      stopLoss: round(stopLoss),
      takeProfit: round(takeProfit),
      riskReward: parameters.riskReward,
      effectiveExitPlan,
      requireNewStructureForProtection: true,
      entrySwing: pullback.extreme,
      zoneBoundary: breakout.level,
      structureAnchor: pullback.extreme,
      repaintSafe: true,
      metadata,
    };
  }
}

Nas100TrendPullbackContinuationV1.NAS100_TREND_PULLBACK_CONTINUATION_V1 = NAS100_TREND_PULLBACK_CONTINUATION_V1;
Nas100TrendPullbackContinuationV1.NAS100_TREND_PULLBACK_CONTINUATION_V1_VERSION = NAS100_TREND_PULLBACK_CONTINUATION_V1_VERSION;
Nas100TrendPullbackContinuationV1.CANDIDATE_PRESET = CANDIDATE_PRESET;
Nas100TrendPullbackContinuationV1.DEFAULTS = DEFAULTS;
Nas100TrendPullbackContinuationV1._internals = {
  analyzePullback,
  analyzeSecondaryTrendPullback,
  buildOpeningSessionGuard,
  buildExitPlan,
  buildTrendRegime,
  checkRiskGuards,
  findBreakout,
  findConfirmation,
  getNewYorkTimeParts,
  normalizeParameters,
  resolveTurnVolume,
  selectEvaluation,
};

module.exports = Nas100TrendPullbackContinuationV1;
module.exports.NAS100_TREND_PULLBACK_CONTINUATION_V1 = NAS100_TREND_PULLBACK_CONTINUATION_V1;
module.exports.NAS100_TREND_PULLBACK_CONTINUATION_V1_VERSION = NAS100_TREND_PULLBACK_CONTINUATION_V1_VERSION;
