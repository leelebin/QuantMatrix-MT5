const BaseSymbolCustom = require('../BaseSymbolCustom');

const XAUUSD_M15_SQUEEZE_EXPANSION_V1 = 'XAUUSD_M15_SQUEEZE_EXPANSION_V1';
const XAUUSD_M15_SQUEEZE_EXPANSION_V1_VERSION = 1;
const CANDIDATE_PRESET = 'xauusd_m15_squeeze_m5_expansion_v1';
const LIVE_BLOCKED_REASON = 'XAUUSD M15 squeeze expansion live analysis requires explicit engine approval';

const DEFAULT_PARAMETERS = Object.freeze({
  logicId: XAUUSD_M15_SQUEEZE_EXPANSION_V1,
  mode: 'SYMBOLCUSTOM',
  source: 'symbolCustom',
  symbol: 'XAUUSD',
  enabled: false,
  setupTimeframe: '15m',
  entryTimeframe: '5m',
  higherTimeframe: '15m',
  enableBuy: true,
  enableSell: false,
  entrySessionRangesUtc: [[6, 20]],
  setupAtrShortPeriod: 5,
  setupAtrLongPeriod: 40,
  maxCompressionAtrRatio: 1.1,
  compressionBars: 8,
  minBoxRangeLongAtr: 0.5,
  maxBoxRangeLongAtr: 2,
  setupFastEmaPeriod: 20,
  setupSlowEmaPeriod: 50,
  setupSlopeLookbackBars: 6,
  minTrendSlopeAtr: 0.05,
  requireTrendAlignment: false,
  entryAtrPeriod: 14,
  entryAtrShortPeriod: 5,
  entryAtrLongPeriod: 40,
  minExpansionAtrRatio: 0.9,
  maxExpansionAtrRatio: 2.5,
  breakoutBufferAtr: 0.08,
  minBreakoutBodyAtr: 0.6,
  minBodyToRange: 0.55,
  minCloseLocation: 0.65,
  maxBreakoutRangeAtr: 2.2,
  volumeLookbackBars: 20,
  minVolumeRatio: 0.8,
  stopLookbackBars: 6,
  stopBufferAtr: 0.1,
  minStopAtr: 0.5,
  maxStopAtr: 1.2,
  targetRewardRisk: 2,
  useBreakeven: true,
  breakevenTriggerR: 1,
  maxBarsInTrade: 24,
  maxMinutesInTrade: 120,
  cooldownBarsAfterAnyExit: 6,
  cooldownBarsAfterSL: 18,
  maxDailyTrades: 3,
  maxDailyLosses: 2,
  maxConsecutiveLosses: 2,
  useSpreadFilter: true,
  spreadMaxPoints: 60,
  spreadPointSize: 0.01,
  spreadAtrMaxRatio: 0.2,
  rejectIfSpreadUnavailable: false,
  blockNewsWindow: true,
  minSignalScore: 68,
  debugSignal: true,
});

const PARAMETER_LIMITS = Object.freeze({
  setupAtrShortPeriod: [3, 20, 1],
  setupAtrLongPeriod: [20, 120, 1],
  maxCompressionAtrRatio: [0.2, 1.5, 0.02],
  compressionBars: [4, 24, 1],
  minBoxRangeLongAtr: [0.2, 5, 0.1],
  maxBoxRangeLongAtr: [1, 12, 0.1],
  setupFastEmaPeriod: [5, 60, 1],
  setupSlowEmaPeriod: [20, 160, 1],
  setupSlopeLookbackBars: [2, 24, 1],
  minTrendSlopeAtr: [0, 1, 0.01],
  entryAtrPeriod: [5, 40, 1],
  entryAtrShortPeriod: [3, 20, 1],
  entryAtrLongPeriod: [20, 120, 1],
  minExpansionAtrRatio: [0.2, 2, 0.05],
  maxExpansionAtrRatio: [0.5, 6, 0.1],
  breakoutBufferAtr: [0, 0.5, 0.01],
  minBreakoutBodyAtr: [0.1, 2, 0.05],
  minBodyToRange: [0.1, 0.95, 0.01],
  minCloseLocation: [0.5, 0.99, 0.01],
  maxBreakoutRangeAtr: [0.5, 5, 0.1],
  volumeLookbackBars: [5, 80, 1],
  minVolumeRatio: [0, 4, 0.05],
  stopLookbackBars: [2, 20, 1],
  stopBufferAtr: [0, 1, 0.01],
  minStopAtr: [0.2, 3, 0.05],
  maxStopAtr: [0.5, 5, 0.05],
  targetRewardRisk: [0.5, 5, 0.1],
  breakevenTriggerR: [0.3, 3, 0.1],
  maxBarsInTrade: [3, 96, 1],
  maxMinutesInTrade: [15, 480, 5],
  cooldownBarsAfterAnyExit: [0, 96, 1],
  cooldownBarsAfterSL: [0, 160, 1],
  maxDailyTrades: [0, 12, 1],
  maxDailyLosses: [0, 8, 1],
  maxConsecutiveLosses: [0, 8, 1],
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

function getOpen(candle = {}) { return number(candle.open); }
function getHigh(candle = {}) { return number(candle.high); }
function getLow(candle = {}) { return number(candle.low); }
function getClose(candle = {}) { return number(candle.close); }
function getVolume(candle = {}) { return Math.max(0, number(candle.tickVolume ?? candle.tick_volume ?? candle.volume, 0)); }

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
  parameters.requireTrendAlignment = value.requireTrendAlignment !== false;
  parameters.useBreakeven = value.useBreakeven === true;
  parameters.useSpreadFilter = value.useSpreadFilter !== false;
  parameters.rejectIfSpreadUnavailable = value.rejectIfSpreadUnavailable === true;
  parameters.blockNewsWindow = value.blockNewsWindow !== false;
  parameters.debugSignal = value.debugSignal !== false;
  parameters.entrySessionRangesUtc = normalizeRanges(value.entrySessionRangesUtc);
  Object.entries(PARAMETER_LIMITS).forEach(([key, [min, max]]) => {
    parameters[key] = clamp(number(parameters[key], DEFAULT_PARAMETERS[key]), min, max);
  });
  [
    'setupAtrShortPeriod', 'setupAtrLongPeriod', 'compressionBars', 'setupFastEmaPeriod',
    'setupSlowEmaPeriod', 'setupSlopeLookbackBars', 'entryAtrPeriod', 'entryAtrShortPeriod',
    'entryAtrLongPeriod', 'volumeLookbackBars', 'stopLookbackBars', 'maxBarsInTrade',
    'cooldownBarsAfterAnyExit', 'cooldownBarsAfterSL', 'maxDailyTrades', 'maxDailyLosses',
    'maxConsecutiveLosses',
  ].forEach((key) => { parameters[key] = Math.trunc(parameters[key]); });
  return parameters;
}

function buildParameterSchema() {
  return Object.entries(DEFAULT_PARAMETERS).map(([key, defaultValue]) => {
    const type = Array.isArray(defaultValue) ? 'json' : typeof defaultValue === 'boolean' ? 'boolean' : typeof defaultValue === 'number' ? 'number' : 'string';
    const limits = PARAMETER_LIMITS[key];
    return { key, label: key, type, defaultValue: clone(defaultValue), ...(limits ? { min: limits[0], max: limits[1], step: limits[2] } : {}) };
  });
}

const DEFAULT_PARAMETER_SCHEMA = Object.freeze(buildParameterSchema());

function timeframeToMinutes(value, fallback = 5) {
  const match = String(value || '').trim().toLowerCase().match(/^(\d+)(m|h)$/);
  if (!match) return fallback;
  return match[2] === 'h' ? Number(match[1]) * 60 : Number(match[1]);
}

function getFullyClosedCandles(candles = [], currentBar = {}, candleTimeframe = '15m', currentTimeframe = '5m') {
  const currentOpenEpoch = getEpoch(currentBar);
  if (!Number.isFinite(currentOpenEpoch)) return candles.slice();
  const currentCloseEpoch = currentOpenEpoch + timeframeToMinutes(currentTimeframe, 5) * 60000;
  const duration = timeframeToMinutes(candleTimeframe, 15) * 60000;
  return candles.filter((candle) => {
    const epoch = getEpoch(candle);
    return Number.isFinite(epoch) && epoch + duration <= currentCloseEpoch;
  });
}

function trueRange(current = {}, previous = null) {
  const high = getHigh(current);
  const low = getLow(current);
  if (!Number.isFinite(high) || !Number.isFinite(low)) return null;
  const previousClose = previous ? getClose(previous) : null;
  return Number.isFinite(previousClose) ? Math.max(high - low, Math.abs(high - previousClose), Math.abs(low - previousClose)) : high - low;
}

function atr(candles = [], period = 14) {
  if (candles.length < period + 1) return null;
  const slice = candles.slice(-(period + 1));
  const values = [];
  for (let index = 1; index < slice.length; index += 1) {
    const value = trueRange(slice[index], slice[index - 1]);
    if (Number.isFinite(value)) values.push(value);
  }
  return values.length === period ? values.reduce((sum, value) => sum + value, 0) / period : null;
}

function emaValues(candles = [], period = 20) {
  const closes = candles.map(getClose).filter(Number.isFinite);
  if (closes.length < period) return [];
  const multiplier = 2 / (period + 1);
  let value = closes.slice(0, period).reduce((sum, close) => sum + close, 0) / period;
  const values = [value];
  for (let index = period; index < closes.length; index += 1) {
    value = closes[index] * multiplier + value * (1 - multiplier);
    values.push(value);
  }
  return values;
}

function median(values = []) {
  const sorted = values.filter(Number.isFinite).sort((left, right) => left - right);
  if (!sorted.length) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function hourAllowed(candle, ranges) {
  const epoch = getEpoch(candle);
  if (!Number.isFinite(epoch)) return false;
  const hour = new Date(epoch).getUTCHours();
  return ranges.some(([start, end]) => hour >= start && hour < end);
}

function getSpreadInfo(currentBar = {}, currentAtr = null, parameters = {}) {
  if (!parameters.useSpreadFilter) return { passed: true, score: 8, source: 'disabled' };
  const explicit = number(currentBar.spreadPrice);
  const points = number(currentBar.spread ?? currentBar.spreadPoints ?? currentBar.spread_points);
  const spread = Number.isFinite(explicit) ? explicit : Number.isFinite(points) ? points * parameters.spreadPointSize : null;
  const spreadPoints = Number.isFinite(points) ? points : Number.isFinite(spread) ? spread / parameters.spreadPointSize : null;
  const spreadAtr = Number.isFinite(spread) && currentAtr > 0 ? spread / currentAtr : null;
  if (!Number.isFinite(spread)) return { passed: !parameters.rejectIfSpreadUnavailable, reasonCode: parameters.rejectIfSpreadUnavailable ? 'SPREAD_UNAVAILABLE' : null, score: parameters.rejectIfSpreadUnavailable ? 0 : 4, source: 'unavailable' };
  if (spreadPoints > parameters.spreadMaxPoints) return { passed: false, reasonCode: 'SPREAD_TOO_WIDE', spread, spreadPoints, spreadAtr, score: 0 };
  if (spreadAtr > parameters.spreadAtrMaxRatio) return { passed: false, reasonCode: 'SPREAD_TOO_WIDE_ATR', spread, spreadPoints, spreadAtr, score: 0 };
  return { passed: true, spread, spreadPoints, spreadAtr, score: 8, source: Number.isFinite(explicit) ? 'spreadPrice' : 'points' };
}

function getConsecutiveLosses(trades = []) {
  let losses = 0;
  for (let index = trades.length - 1; index >= 0; index -= 1) {
    if (number(trades[index]?.pnl, 0) < 0) losses += 1;
    else break;
  }
  return losses;
}

function checkGuards(context = {}, parameters = {}) {
  if (parameters.cooldownBarsAfterAnyExit > 0 && number(context.barsSinceLastExit, Infinity) < parameters.cooldownBarsAfterAnyExit) return { blocked: true, reasonCode: 'COOLDOWN_ACTIVE' };
  let barsSinceLastSL = number(context.barsSinceLastSL);
  if (!Number.isFinite(barsSinceLastSL)) {
    const lastStop = [...(context.closedTrades || [])].reverse().find((trade) => String(trade.exitReason || '').toUpperCase().includes('SL'));
    const exitIndex = number(lastStop?.exitIndex);
    const currentIndex = number(context.currentIndex);
    barsSinceLastSL = Number.isFinite(exitIndex) && Number.isFinite(currentIndex) ? currentIndex - exitIndex : Infinity;
  }
  if (parameters.cooldownBarsAfterSL > 0 && barsSinceLastSL < parameters.cooldownBarsAfterSL) return { blocked: true, reasonCode: 'COOLDOWN_AFTER_SL_ACTIVE' };
  const todayTrades = Array.isArray(context.todayTrades) ? context.todayTrades : [];
  const todayClosed = Array.isArray(context.todayClosedTrades) ? context.todayClosedTrades : todayTrades;
  if (parameters.maxDailyTrades > 0 && todayTrades.length >= parameters.maxDailyTrades) return { blocked: true, reasonCode: 'MAX_DAILY_TRADES_REACHED' };
  if (parameters.maxDailyLosses > 0 && todayClosed.filter((trade) => number(trade.pnl, 0) < 0).length >= parameters.maxDailyLosses) return { blocked: true, reasonCode: 'MAX_DAILY_LOSSES_REACHED' };
  if (parameters.maxConsecutiveLosses > 0 && getConsecutiveLosses(todayClosed) >= parameters.maxConsecutiveLosses) return { blocked: true, reasonCode: 'MAX_CONSECUTIVE_LOSSES_REACHED' };
  return { blocked: false };
}

function buildNoSignal(reasonCode, reason, parameters, status = 'NO_SETUP', debug = {}) {
  return {
    signal: 'NONE',
    status,
    reasonCode,
    reason,
    metadata: {
      source: 'symbolCustom',
      symbolCustomName: XAUUSD_M15_SQUEEZE_EXPANSION_V1,
      logicName: XAUUSD_M15_SQUEEZE_EXPANSION_V1,
      setupType: 'xauusd_m15_squeeze_m5_expansion',
      module: 'M15_SQUEEZE_M5_EXPANSION',
      reasonCode,
      debug: parameters?.debugSignal ? clone(debug) : undefined,
    },
  };
}

function checkOpenPositionExit(context = {}, parameters = {}) {
  if (!context.openPosition) return null;
  const currentIndex = number(context.currentIndex);
  const entryIndex = number(context.openPosition.entryIndex);
  if (Number.isFinite(currentIndex) && Number.isFinite(entryIndex) && currentIndex - entryIndex >= parameters.maxBarsInTrade) {
    return { signal: 'CLOSE', status: 'TRIGGERED', reasonCode: 'MAX_BARS_IN_TRADE', reason: 'Squeeze expansion reached max bars', metadata: { exitRule: 'MAX_BARS_IN_TRADE' } };
  }
  const currentEpoch = getEpoch(context.currentBar);
  const entryEpoch = Date.parse(context.openPosition.entryTime || context.openPosition.openTime || '');
  if (Number.isFinite(currentEpoch) && Number.isFinite(entryEpoch) && (currentEpoch - entryEpoch) / 60000 >= parameters.maxMinutesInTrade) {
    return { signal: 'CLOSE', status: 'TRIGGERED', reasonCode: 'MAX_MINUTES_IN_TRADE', reason: 'Squeeze expansion reached max minutes', metadata: { exitRule: 'MAX_MINUTES_IN_TRADE' } };
  }
  return buildNoSignal('OPEN_POSITION_MANAGED', 'Open position is managed by protective levels and time exit', parameters);
}

function buildSignal({ side, currentBar, setupBar, entryCandles, box, setupState, entryState, spreadInfo, parameters }) {
  const entry = getClose(currentBar);
  const recent = entryCandles.slice(-parameters.stopLookbackBars);
  const structure = side === 'BUY'
    ? Math.min(...recent.map(getLow).filter(Number.isFinite))
    : Math.max(...recent.map(getHigh).filter(Number.isFinite));
  const structureDistance = side === 'BUY' ? entry - structure : structure - entry;
  const stopDistance = clamp(structureDistance + entryState.atr * parameters.stopBufferAtr, entryState.atr * parameters.minStopAtr, entryState.atr * parameters.maxStopAtr);
  if (!Number.isFinite(entry) || !Number.isFinite(stopDistance) || stopDistance <= 0) return buildNoSignal('PROTECTIVE_LEVELS_UNAVAILABLE', 'Protective levels unavailable', parameters);
  const sl = side === 'BUY' ? entry - stopDistance : entry + stopDistance;
  const tp = side === 'BUY' ? entry + stopDistance * parameters.targetRewardRisk : entry - stopDistance * parameters.targetRewardRisk;
  const scoreBreakdown = {
    compression: setupState.atrRatio <= parameters.maxCompressionAtrRatio * 0.8 ? 22 : 17,
    box: box.rangeLongAtr <= parameters.maxBoxRangeLongAtr * 0.8 ? 16 : 12,
    breakout: entryState.bodyAtr >= parameters.minBreakoutBodyAtr * 1.3 ? 20 : 15,
    closeLocation: entryState.closeLocation >= 0.85 ? 16 : 12,
    volume: entryState.volumeRatio >= 1.25 ? 12 : 8,
    trend: entryState.trendAligned ? 10 : 6,
    cost: spreadInfo.score,
  };
  const score = round(Object.values(scoreBreakdown).reduce((sum, value) => sum + value, 0), 2);
  if (score < parameters.minSignalScore) return buildNoSignal('SIGNAL_SCORE_TOO_LOW', 'Squeeze expansion score is below threshold', parameters, 'FILTERED', { score, scoreBreakdown });
  const metadata = {
    source: 'symbolCustom',
    symbolCustomName: XAUUSD_M15_SQUEEZE_EXPANSION_V1,
    logicName: XAUUSD_M15_SQUEEZE_EXPANSION_V1,
    setupType: 'xauusd_m15_squeeze_m5_expansion',
    module: 'M15_SQUEEZE_M5_EXPANSION',
    candidatePreset: CANDIDATE_PRESET,
    side,
    box: clone(box),
    setupState: clone(setupState),
    entryState: clone(entryState),
    scoreBreakdown,
    marketQualityScore: score,
    marketQualityThreshold: parameters.minSignalScore,
    atr: entryState.atr,
    exitPlan: {
      breakeven: {
        enabled: parameters.useBreakeven,
        triggerAtrMultiple: round(stopDistance * parameters.breakevenTriggerR / entryState.atr),
        includeSpreadCompensation: true,
        extraBufferPips: 0,
      },
      trailing: { enabled: false },
      partials: [],
      timeExit: { maxHoldMinutes: parameters.maxMinutesInTrade, reason: 'XAUUSD_SQUEEZE_EXPANSION_TIME_EXIT' },
    },
    debug: parameters.debugSignal ? { spreadInfo: clone(spreadInfo), parameters: clone(parameters) } : undefined,
  };
  return {
    signal: side,
    status: 'TRIGGERED',
    reason: `${side} M15 squeeze released through its compression box on M5 expansion`,
    entry,
    sl: round(sl),
    stopLoss: round(sl),
    tp: round(tp),
    takeProfit: round(tp),
    riskReward: parameters.targetRewardRisk,
    confidence: clamp(score / 100, 0, 1),
    marketQualityScore: score,
    marketQualityThreshold: parameters.minSignalScore,
    setupTimeframe: parameters.setupTimeframe,
    entryTimeframe: parameters.entryTimeframe,
    higherTimeframe: parameters.higherTimeframe,
    setupCandleTime: getTime(setupBar),
    entryCandleTime: getTime(currentBar),
    metadata,
    exitPlan: metadata.exitPlan,
    indicatorsSnapshot: { atr: entryState.atr },
  };
}

class XauusdM15SqueezeExpansionV1 extends BaseSymbolCustom {
  constructor() {
    super({ name: XAUUSD_M15_SQUEEZE_EXPANSION_V1, symbol: 'XAUUSD', description: 'XAUUSD rolling M15 volatility squeeze with closed-M5 expansion execution.' });
  }

  getDefaultParameterSchema() { return clone(DEFAULT_PARAMETER_SCHEMA); }
  getDefaultParameters() { return clone(DEFAULT_PARAMETERS); }

  analyze(context = {}) {
    const scope = String(context.scope || 'backtest').trim().toLowerCase();
    if (scope === 'live' && context.liveAnalysisAllowed !== true) return { signal: 'NONE', status: 'BLOCKED', reasonCode: 'SYMBOL_CUSTOM_LIVE_NOT_SUPPORTED', reason: LIVE_BLOCKED_REASON };
    const parameters = normalizeParameters(context.parameters || {});
    if (!parameters.enabled) return buildNoSignal('STRATEGY_DISABLED', 'M15 squeeze expansion is disabled', parameters, 'DISABLED');
    if (!['backtest', 'paper', 'live'].includes(scope)) return buildNoSignal('SCOPE_NOT_SUPPORTED', 'Scope is not supported', parameters, 'BLOCKED');
    if (String(context.symbol || this.symbol).trim().toUpperCase() !== 'XAUUSD') return buildNoSignal('SYMBOL_NOT_SUPPORTED', 'Strategy supports XAUUSD only', parameters, 'FILTERED');
    const openExit = checkOpenPositionExit(context, parameters);
    if (openExit) return openExit;

    const entryCandles = Array.isArray(context.candles?.entry) ? context.candles.entry : [];
    const currentBar = context.currentBar || entryCandles[entryCandles.length - 1] || {};
    const rawSetup = Array.isArray(context.candles?.setup) ? context.candles.setup : [];
    const setupTail = rawSetup.slice(-Math.max(parameters.setupSlowEmaPeriod + parameters.setupSlopeLookbackBars + 10, parameters.setupAtrLongPeriod + parameters.compressionBars + 5));
    const setupCandles = getFullyClosedCandles(setupTail, currentBar, parameters.setupTimeframe, parameters.entryTimeframe);
    const minEntry = Math.max(parameters.entryAtrLongPeriod + 1, parameters.volumeLookbackBars + 2);
    const minSetup = Math.max(parameters.setupSlowEmaPeriod + parameters.setupSlopeLookbackBars, parameters.setupAtrLongPeriod + 1, parameters.compressionBars);
    if (entryCandles.length < minEntry || setupCandles.length < minSetup) return buildNoSignal('NOT_ENOUGH_CANDLES', 'Not enough M5/M15 candles', parameters, 'NO_SETUP', { entry: entryCandles.length, setup: setupCandles.length, minEntry, minSetup });
    if (!hourAllowed(currentBar, parameters.entrySessionRangesUtc)) return buildNoSignal('UTC_SESSION_FILTERED', 'Outside configured squeeze release sessions', parameters, 'FILTERED');
    if (parameters.blockNewsWindow && (context.isNewsBlackout || context.newsFilter?.isNewsBlackout)) return buildNoSignal('NEWS_BLACKOUT', 'High-impact news blackout is active', parameters, 'FILTERED');
    const guard = checkGuards(context, parameters);
    if (guard.blocked) return buildNoSignal(guard.reasonCode, 'Risk or cooldown guard blocked the signal', parameters, 'FILTERED');

    const setupShortAtr = atr(setupCandles, parameters.setupAtrShortPeriod);
    const setupLongAtr = atr(setupCandles, parameters.setupAtrLongPeriod);
    if (!(setupShortAtr > 0) || !(setupLongAtr > 0)) return buildNoSignal('SETUP_ATR_UNAVAILABLE', 'M15 ATR state unavailable', parameters);
    const atrRatio = setupShortAtr / setupLongAtr;
    const boxCandles = setupCandles.slice(-parameters.compressionBars);
    const boxHigh = Math.max(...boxCandles.map(getHigh).filter(Number.isFinite));
    const boxLow = Math.min(...boxCandles.map(getLow).filter(Number.isFinite));
    const box = { high: round(boxHigh), low: round(boxLow), range: round(boxHigh - boxLow), rangeLongAtr: round((boxHigh - boxLow) / setupLongAtr), bars: boxCandles.length };
    if (atrRatio > parameters.maxCompressionAtrRatio) return buildNoSignal('SETUP_NOT_COMPRESSED', 'M15 short ATR is not compressed', parameters, 'FILTERED', { atrRatio, maxCompressionAtrRatio: parameters.maxCompressionAtrRatio });
    if (box.rangeLongAtr < parameters.minBoxRangeLongAtr || box.rangeLongAtr > parameters.maxBoxRangeLongAtr) return buildNoSignal('COMPRESSION_BOX_FILTERED', 'M15 compression box range is outside limits', parameters, 'FILTERED', { box });

    const fastValues = emaValues(setupCandles, parameters.setupFastEmaPeriod);
    const slowValues = emaValues(setupCandles, parameters.setupSlowEmaPeriod);
    const fast = fastValues.at(-1);
    const slow = slowValues.at(-1);
    const priorFast = fastValues.at(-(parameters.setupSlopeLookbackBars + 1));
    const slopeAtr = Number.isFinite(fast) && Number.isFinite(priorFast) ? (fast - priorFast) / setupLongAtr : null;
    if (![fast, slow, slopeAtr].every(Number.isFinite)) return buildNoSignal('SETUP_TREND_UNAVAILABLE', 'M15 trend state unavailable', parameters);

    const entryAtr = atr(entryCandles, parameters.entryAtrPeriod);
    const entryShortAtr = atr(entryCandles, parameters.entryAtrShortPeriod);
    const entryLongAtr = atr(entryCandles, parameters.entryAtrLongPeriod);
    if (!(entryAtr > 0) || !(entryShortAtr > 0) || !(entryLongAtr > 0)) return buildNoSignal('ENTRY_ATR_UNAVAILABLE', 'M5 ATR state unavailable', parameters);
    const expansionRatio = entryShortAtr / entryLongAtr;
    if (expansionRatio < parameters.minExpansionAtrRatio || expansionRatio > parameters.maxExpansionAtrRatio) return buildNoSignal('ENTRY_VOLATILITY_FILTERED', 'M5 expansion ratio is outside limits', parameters, 'FILTERED', { expansionRatio });
    const spreadInfo = getSpreadInfo(currentBar, entryAtr, parameters);
    if (!spreadInfo.passed) return buildNoSignal(spreadInfo.reasonCode, 'Spread is too wide for squeeze expansion', parameters, 'FILTERED', spreadInfo);

    const previousBar = entryCandles.at(-2) || {};
    const currentOpen = getOpen(currentBar);
    const currentClose = getClose(currentBar);
    const currentHigh = getHigh(currentBar);
    const currentLow = getLow(currentBar);
    const previousClose = getClose(previousBar);
    const range = currentHigh - currentLow;
    const body = Math.abs(currentClose - currentOpen);
    if (![currentOpen, currentClose, currentHigh, currentLow, previousClose, range, body].every(Number.isFinite) || range <= 0) return buildNoSignal('ENTRY_CANDLE_INVALID', 'M5 expansion candle invalid', parameters);
    const bodyAtr = body / entryAtr;
    const bodyToRange = body / range;
    const volumes = entryCandles.slice(-(parameters.volumeLookbackBars + 1), -1).map(getVolume);
    const volumeMedian = median(volumes);
    const volumeRatio = volumeMedian > 0 ? getVolume(currentBar) / volumeMedian : 1;
    const buffer = entryAtr * parameters.breakoutBufferAtr;
    const buyCloseLocation = (currentClose - currentLow) / range;
    const sellCloseLocation = (currentHigh - currentClose) / range;
    const commonPassed = bodyAtr >= parameters.minBreakoutBodyAtr
      && bodyToRange >= parameters.minBodyToRange
      && range / entryAtr <= parameters.maxBreakoutRangeAtr
      && volumeRatio >= parameters.minVolumeRatio;
    const buyTrend = fast >= slow && slopeAtr >= parameters.minTrendSlopeAtr;
    const sellTrend = fast <= slow && slopeAtr <= -parameters.minTrendSlopeAtr;
    const buyPassed = parameters.enableBuy && commonPassed
      && previousClose <= boxHigh + buffer
      && currentClose > boxHigh + buffer
      && buyCloseLocation >= parameters.minCloseLocation
      && (!parameters.requireTrendAlignment || buyTrend);
    const sellPassed = parameters.enableSell && commonPassed
      && previousClose >= boxLow - buffer
      && currentClose < boxLow - buffer
      && sellCloseLocation >= parameters.minCloseLocation
      && (!parameters.requireTrendAlignment || sellTrend);
    if (!buyPassed && !sellPassed) return buildNoSignal('NO_SQUEEZE_EXPANSION_TRIGGER', 'No M5 first expansion passed the squeeze box and trend filters', parameters, 'NO_SETUP', { box, atrRatio, bodyAtr, bodyToRange, volumeRatio, buyCloseLocation, sellCloseLocation, fast, slow, slopeAtr, buyTrend, sellTrend });
    const side = buyPassed ? 'BUY' : 'SELL';
    const entryState = {
      atr: round(entryAtr),
      shortAtr: round(entryShortAtr),
      longAtr: round(entryLongAtr),
      expansionRatio: round(expansionRatio),
      bodyAtr: round(bodyAtr),
      bodyToRange: round(bodyToRange),
      closeLocation: round(side === 'BUY' ? buyCloseLocation : sellCloseLocation),
      volumeRatio: round(volumeRatio),
      trendAligned: side === 'BUY' ? buyTrend : sellTrend,
      fastEma: round(fast),
      slowEma: round(slow),
      slopeAtr: round(slopeAtr),
    };
    const setupState = { shortAtr: round(setupShortAtr), longAtr: round(setupLongAtr), atrRatio: round(atrRatio) };
    return buildSignal({ side, currentBar, setupBar: setupCandles.at(-1), entryCandles, box, setupState, entryState, spreadInfo, parameters });
  }
}

XauusdM15SqueezeExpansionV1.XAUUSD_M15_SQUEEZE_EXPANSION_V1 = XAUUSD_M15_SQUEEZE_EXPANSION_V1;
XauusdM15SqueezeExpansionV1.XAUUSD_M15_SQUEEZE_EXPANSION_V1_VERSION = XAUUSD_M15_SQUEEZE_EXPANSION_V1_VERSION;
XauusdM15SqueezeExpansionV1.CANDIDATE_PRESET = CANDIDATE_PRESET;
XauusdM15SqueezeExpansionV1.LIVE_BLOCKED_REASON = LIVE_BLOCKED_REASON;
XauusdM15SqueezeExpansionV1.DEFAULT_PARAMETERS = DEFAULT_PARAMETERS;
XauusdM15SqueezeExpansionV1.DEFAULT_PARAMETER_SCHEMA = DEFAULT_PARAMETER_SCHEMA;
XauusdM15SqueezeExpansionV1.normalizeParameters = normalizeParameters;
XauusdM15SqueezeExpansionV1.getFullyClosedCandles = getFullyClosedCandles;
XauusdM15SqueezeExpansionV1.atr = atr;

module.exports = XauusdM15SqueezeExpansionV1;
