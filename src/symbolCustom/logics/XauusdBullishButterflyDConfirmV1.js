const BaseSymbolCustom = require('../BaseSymbolCustom');

const XAUUSD_BULLISH_BUTTERFLY_D_CONFIRM_V1 = 'XAUUSD_BULLISH_BUTTERFLY_D_CONFIRM_V1';
const XAUUSD_BULLISH_BUTTERFLY_D_CONFIRM_V1_VERSION = 1;
const LIVE_BLOCKED_REASON = 'XAUUSD bullish butterfly D-confirm requires explicit promotion approval';

const DEFAULT_PARAMETERS = Object.freeze({
  logicId: XAUUSD_BULLISH_BUTTERFLY_D_CONFIRM_V1,
  mode: 'SYMBOLCUSTOM',
  source: 'symbolCustom',
  symbol: 'XAUUSD',
  enabled: false,
  setupTimeframe: '5m',
  entryTimeframe: '5m',
  higherTimeframe: '15m',
  pivotLeftBars: 3,
  pivotRightBars: 3,
  atrPeriod: 14,
  minLegBars: 3,
  maxLegBars: 72,
  maxPatternBars: 240,
  minXaAtr: 2,
  minAbXaRatio: 0.70,
  maxAbXaRatio: 0.86,
  minBcAbRatio: 0.35,
  maxBcAbRatio: 0.90,
  minAdXaRatio: 1.18,
  maxAdXaRatio: 1.38,
  minCdBcRatio: 1.40,
  maxCdBcRatio: 2.50,
  minRecoveryAtr: 0.25,
  stopBufferAtr: 0.15,
  minStopAtr: 0.5,
  maxStopAtr: 3,
  targetRewardRisk: 2,
  maxMinutesInTrade: 720,
  useSpreadFilter: true,
  spreadMaxPoints: 60,
  spreadPointSize: 0.01,
  spreadAtrMaxRatio: 0.15,
  rejectIfSpreadUnavailable: false,
  blockNewsWindow: true,
  maxDailyTrades: 1,
  debugSignal: true,
});

const LIMITS = Object.freeze({
  pivotLeftBars: [2, 8, 1],
  pivotRightBars: [2, 8, 1],
  atrPeriod: [5, 100, 1],
  minLegBars: [2, 50, 1],
  maxLegBars: [3, 200, 1],
  maxPatternBars: [20, 1000, 1],
  minXaAtr: [0.5, 10, 0.1],
  minAbXaRatio: [0.1, 1.5, 0.01],
  maxAbXaRatio: [0.1, 1.5, 0.01],
  minBcAbRatio: [0.1, 2, 0.01],
  maxBcAbRatio: [0.1, 2, 0.01],
  minAdXaRatio: [0.5, 3, 0.01],
  maxAdXaRatio: [0.5, 3, 0.01],
  minCdBcRatio: [0.5, 5, 0.01],
  maxCdBcRatio: [0.5, 5, 0.01],
  minRecoveryAtr: [0, 5, 0.05],
  stopBufferAtr: [0, 2, 0.05],
  minStopAtr: [0.1, 10, 0.1],
  maxStopAtr: [0.1, 20, 0.1],
  targetRewardRisk: [0.5, 6, 0.1],
  maxMinutesInTrade: [30, 2880, 5],
  spreadMaxPoints: [1, 500, 1],
  spreadPointSize: [0.00001, 10, 0.00001],
  spreadAtrMaxRatio: [0.005, 1, 0.005],
  maxDailyTrades: [0, 10, 1],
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

function round(value, digits = 6) {
  return Number.isFinite(Number(value)) ? Number(Number(value).toFixed(digits)) : null;
}

function candleTime(candle = {}) {
  return candle.time || candle.timestamp || candle.datetime || null;
}

function epoch(candle = {}) {
  const parsed = Date.parse(candleTime(candle));
  return Number.isFinite(parsed) ? parsed : null;
}

function open(candle = {}) { return number(candle.open); }
function high(candle = {}) { return number(candle.high); }
function low(candle = {}) { return number(candle.low); }
function close(candle = {}) { return number(candle.close); }

function normalizeParameters(value = {}) {
  const parameters = { ...clone(DEFAULT_PARAMETERS), ...clone(value) };
  parameters.enabled = value.enabled === true;
  parameters.useSpreadFilter = value.useSpreadFilter !== false;
  parameters.rejectIfSpreadUnavailable = value.rejectIfSpreadUnavailable === true;
  parameters.blockNewsWindow = value.blockNewsWindow !== false;
  parameters.debugSignal = value.debugSignal !== false;

  Object.entries(LIMITS).forEach(([key, [min, max]]) => {
    parameters[key] = clamp(number(parameters[key], DEFAULT_PARAMETERS[key]), min, max);
  });
  [
    'pivotLeftBars',
    'pivotRightBars',
    'atrPeriod',
    'minLegBars',
    'maxLegBars',
    'maxPatternBars',
    'maxMinutesInTrade',
    'maxDailyTrades',
  ].forEach((key) => {
    parameters[key] = Math.trunc(parameters[key]);
  });

  parameters.maxLegBars = Math.max(parameters.minLegBars, parameters.maxLegBars);
  parameters.maxAbXaRatio = Math.max(parameters.minAbXaRatio, parameters.maxAbXaRatio);
  parameters.maxBcAbRatio = Math.max(parameters.minBcAbRatio, parameters.maxBcAbRatio);
  parameters.maxAdXaRatio = Math.max(parameters.minAdXaRatio, parameters.maxAdXaRatio);
  parameters.maxCdBcRatio = Math.max(parameters.minCdBcRatio, parameters.maxCdBcRatio);
  parameters.maxStopAtr = Math.max(parameters.minStopAtr, parameters.maxStopAtr);
  return parameters;
}

function buildSchema() {
  return Object.entries(DEFAULT_PARAMETERS).map(([key, defaultValue]) => {
    const type = typeof defaultValue === 'boolean'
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
    ? Math.max(
      currentHigh - currentLow,
      Math.abs(currentHigh - previousClose),
      Math.abs(currentLow - previousClose)
    )
    : currentHigh - currentLow;
}

function atrAt(candles = [], index, period = 14) {
  if (!Number.isInteger(index) || index < period || index >= candles.length) return null;
  let sum = 0;
  for (let cursor = index - period + 1; cursor <= index; cursor += 1) {
    const value = trueRange(candles[cursor], candles[cursor - 1]);
    if (!Number.isFinite(value)) return null;
    sum += value;
  }
  return sum / period;
}

function isStrictPivot(candles, index, type, leftBars, rightBars) {
  if (index < leftBars || index + rightBars >= candles.length) return false;
  const price = type === 'H' ? high(candles[index]) : low(candles[index]);
  if (!Number.isFinite(price)) return false;
  for (let cursor = index - leftBars; cursor <= index + rightBars; cursor += 1) {
    if (cursor === index) continue;
    const other = type === 'H' ? high(candles[cursor]) : low(candles[cursor]);
    if (!Number.isFinite(other)) return false;
    if (type === 'H' ? other >= price : other <= price) return false;
  }
  return true;
}

function findConfirmedPivots(candles = [], parameters = DEFAULT_PARAMETERS) {
  const leftBars = parameters.pivotLeftBars;
  const rightBars = parameters.pivotRightBars;
  const pivots = [];

  for (let index = leftBars; index < candles.length - rightBars; index += 1) {
    const isHigh = isStrictPivot(candles, index, 'H', leftBars, rightBars);
    const isLow = isStrictPivot(candles, index, 'L', leftBars, rightBars);
    if (isHigh === isLow) continue;

    const pivot = {
      type: isHigh ? 'H' : 'L',
      index,
      price: isHigh ? high(candles[index]) : low(candles[index]),
      time: candleTime(candles[index]),
      confirmedIndex: index + rightBars,
      confirmedTime: candleTime(candles[index + rightBars]),
    };
    const previous = pivots.at(-1);
    if (previous?.type === pivot.type) {
      const isMoreExtreme = pivot.type === 'H'
        ? pivot.price > previous.price
        : pivot.price < previous.price;
      if (isMoreExtreme) pivots[pivots.length - 1] = pivot;
    } else {
      pivots.push(pivot);
    }
  }
  return pivots;
}

function fail(reasonCode, reason, debug = {}) {
  return { passed: false, reasonCode, reason, debug };
}

function detectLatestPattern(candles = [], inputParameters = {}) {
  const parameters = normalizeParameters(inputParameters);
  const requiredBars = Math.max(
    parameters.atrPeriod + parameters.pivotLeftBars + parameters.pivotRightBars + 2,
    (parameters.minLegBars * 4) + parameters.pivotLeftBars + parameters.pivotRightBars + 2
  );
  if (!Array.isArray(candles) || candles.length < requiredBars) {
    return fail('NOT_ENOUGH_ENTRY_CANDLES', 'Not enough closed M5 candles for causal XABCD detection', {
      candleCount: Array.isArray(candles) ? candles.length : 0,
      requiredBars,
    });
  }

  const windowSize = parameters.maxPatternBars
    + parameters.pivotLeftBars
    + parameters.pivotRightBars
    + parameters.atrPeriod
    + 8;
  const source = candles.slice(-windowSize);
  const currentIndex = source.length - 1;
  const pivots = findConfirmedPivots(source, parameters);
  const D = pivots.at(-1);
  if (!D || D.type !== 'L' || D.confirmedIndex !== currentIndex) {
    return fail('D_PIVOT_NOT_CONFIRMED', 'Current closed M5 bar does not causally confirm a new D pivot', {
      pivotCount: pivots.length,
      latestPivot: D || null,
      currentCandleTime: candleTime(source[currentIndex]),
    });
  }
  if (pivots.length < 5) {
    return fail('PATTERN_SEQUENCE_NOT_FOUND', 'Fewer than five alternating confirmed pivots are available', {
      pivotCount: pivots.length,
    });
  }

  const [X, A, B, C, latestD] = pivots.slice(-5);
  if (X.type !== 'L' || A.type !== 'H' || B.type !== 'L' || C.type !== 'H' || latestD.type !== 'L') {
    return fail('PATTERN_SEQUENCE_NOT_FOUND', 'Latest confirmed pivots are not L-H-L-H-L', {
      pivotTypes: [X.type, A.type, B.type, C.type, latestD.type],
    });
  }

  const legBars = [
    A.index - X.index,
    B.index - A.index,
    C.index - B.index,
    latestD.index - C.index,
  ];
  const patternBars = latestD.index - X.index;
  if (
    legBars.some((bars) => bars < parameters.minLegBars || bars > parameters.maxLegBars)
    || patternBars > parameters.maxPatternBars
  ) {
    return fail('LEG_SPACING_FILTERED', 'XABCD leg spacing is outside the frozen bounds', {
      legBars,
      patternBars,
    });
  }

  const currentAtr = atrAt(source, latestD.index, parameters.atrPeriod);
  const xa = A.price - X.price;
  const ab = A.price - B.price;
  const bc = C.price - B.price;
  const ad = A.price - latestD.price;
  const cd = C.price - latestD.price;
  if (!(currentAtr > 0) || !(xa >= parameters.minXaAtr * currentAtr)) {
    return fail('XA_ATR_FILTERED', 'XA is not large enough relative to ATR at D', {
      atr: currentAtr,
      xa,
      xaAtr: currentAtr > 0 ? xa / currentAtr : null,
    });
  }
  if (!(B.price > X.price && C.price < A.price && latestD.price < X.price)) {
    return fail('BUTTERFLY_TOPOLOGY_FILTERED', 'XABCD prices do not form the frozen bullish butterfly topology', {
      X,
      A,
      B,
      C,
      D: latestD,
    });
  }

  const ratios = {
    abXa: ab / xa,
    bcAb: bc / ab,
    adXa: ad / xa,
    cdBc: cd / bc,
  };
  const ratioChecks = [
    ['AB_XA_RATIO_FILTERED', ratios.abXa, parameters.minAbXaRatio, parameters.maxAbXaRatio],
    ['BC_AB_RATIO_FILTERED', ratios.bcAb, parameters.minBcAbRatio, parameters.maxBcAbRatio],
    ['AD_XA_RATIO_FILTERED', ratios.adXa, parameters.minAdXaRatio, parameters.maxAdXaRatio],
    ['CD_BC_RATIO_FILTERED', ratios.cdBc, parameters.minCdBcRatio, parameters.maxCdBcRatio],
  ];
  for (const [reasonCode, value, min, max] of ratioChecks) {
    if (!(value >= min && value <= max)) {
      return fail(reasonCode, 'A frozen bullish butterfly ratio is outside its allowed range', {
        ratios,
        failedValue: value,
        min,
        max,
      });
    }
  }

  const currentBar = source[currentIndex];
  const dBar = source[latestD.index];
  const postDLows = source
    .slice(latestD.index + 1, currentIndex + 1)
    .map((bar) => low(bar));
  const currentClose = close(currentBar);
  const recovery = currentClose - latestD.price;
  if (
    !postDLows.length
    || postDLows.some((value) => !Number.isFinite(value) || value <= latestD.price)
    || !(currentClose > close(dBar))
    || !(recovery >= parameters.minRecoveryAtr * currentAtr)
  ) {
    return fail('D_RECOVERY_NOT_CONFIRMED', 'D did not produce the frozen three-bar closed-candle recovery', {
      dPrice: latestD.price,
      dClose: close(dBar),
      currentClose,
      recoveryAtr: recovery / currentAtr,
      postDLows,
    });
  }

  const stopPrice = latestD.price - parameters.stopBufferAtr * currentAtr;
  const stopDistance = currentClose - stopPrice;
  const stopAtr = stopDistance / currentAtr;
  if (!(stopAtr >= parameters.minStopAtr && stopAtr <= parameters.maxStopAtr)) {
    return fail('STOP_ATR_FILTERED', 'D-anchored stop distance is outside the frozen ATR bounds', {
      stopPrice,
      stopDistance,
      stopAtr,
    });
  }

  return {
    passed: true,
    atr: currentAtr,
    ratios,
    legBars,
    patternBars,
    pivots: { X, A, B, C, D: latestD },
    currentBar,
    currentClose,
    recoveryAtr: recovery / currentAtr,
    stopPrice,
    stopDistance,
    stopAtr,
    patternKey: [X.time, A.time, B.time, C.time, latestD.time].join('|'),
  };
}

function spreadInfo(currentBar, currentAtr, parameters) {
  if (!parameters.useSpreadFilter) return { passed: true, spread: 0, spreadPoints: 0, spreadAtr: 0 };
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
    return {
      passed: !parameters.rejectIfSpreadUnavailable,
      reasonCode: 'SPREAD_UNAVAILABLE',
      spread: null,
      spreadPoints: null,
      spreadAtr: null,
    };
  }
  if (spreadPoints > parameters.spreadMaxPoints || spreadAtr > parameters.spreadAtrMaxRatio) {
    return {
      passed: false,
      reasonCode: 'SPREAD_TOO_WIDE',
      spread,
      spreadPoints,
      spreadAtr,
    };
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
      symbolCustomName: XAUUSD_BULLISH_BUTTERFLY_D_CONFIRM_V1,
      logicName: XAUUSD_BULLISH_BUTTERFLY_D_CONFIRM_V1,
      setupType: 'xauusd_bullish_butterfly_d_confirm',
      module: 'BULLISH_BUTTERFLY_D_CONFIRM',
      closedBarSafe: true,
      repaintSafe: true,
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
  if (
    Number.isFinite(barCloseEpoch)
    && Number.isFinite(entryEpoch)
    && (barCloseEpoch - entryEpoch) / 60000 >= parameters.maxMinutesInTrade
  ) {
    return {
      signal: 'CLOSE',
      status: 'TRIGGERED',
      reasonCode: 'MAX_MINUTES_IN_TRADE',
      reason: 'Bullish butterfly trade reached its frozen holding window',
      metadata: {
        source: 'symbolCustom',
        symbolCustomName: XAUUSD_BULLISH_BUTTERFLY_D_CONFIRM_V1,
        logicName: XAUUSD_BULLISH_BUTTERFLY_D_CONFIRM_V1,
        exitRule: 'BULLISH_BUTTERFLY_FIXED_TIME_EXIT',
      },
    };
  }
  return noSignal(
    'OPEN_POSITION_MANAGED',
    'Open position is managed by protective levels and the frozen time exit',
    parameters
  );
}

class XauusdBullishButterflyDConfirmV1 extends BaseSymbolCustom {
  constructor() {
    super({
      name: XAUUSD_BULLISH_BUTTERFLY_D_CONFIRM_V1,
      symbol: 'XAUUSD',
      description: 'Rejected XAUUSD M5 causal bullish butterfly D-pivot confirmation research identity.',
    });
  }

  getDefaultParameterSchema() { return clone(DEFAULT_PARAMETER_SCHEMA); }
  getDefaultParameters() { return clone(DEFAULT_PARAMETERS); }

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

    const parameters = normalizeParameters(context.parameters || {});
    if (!parameters.enabled) {
      return noSignal('STRATEGY_DISABLED', 'Bullish butterfly D-confirm is disabled', parameters, 'DISABLED');
    }
    if (!['backtest', 'paper', 'live'].includes(scope)) {
      return noSignal('SCOPE_NOT_SUPPORTED', 'Scope is not supported', parameters, 'BLOCKED');
    }
    if (String(context.symbol || this.symbol).trim().toUpperCase() !== 'XAUUSD') {
      return noSignal('SYMBOL_NOT_SUPPORTED', 'Strategy supports XAUUSD only', parameters, 'FILTERED');
    }

    const positionExit = openPositionExit(context, parameters);
    if (positionExit) return positionExit;
    if (parameters.blockNewsWindow && (context.isNewsBlackout || context.newsFilter?.isNewsBlackout)) {
      return noSignal('NEWS_BLACKOUT', 'High-impact news blackout is active', parameters, 'FILTERED');
    }
    const todayTrades = Array.isArray(context.todayTrades) ? context.todayTrades : [];
    if (parameters.maxDailyTrades > 0 && todayTrades.length >= parameters.maxDailyTrades) {
      return noSignal('MAX_DAILY_TRADES_REACHED', 'Daily trade cap reached', parameters, 'FILTERED');
    }

    const entryCandles = Array.isArray(context.candles?.entry) ? context.candles.entry : [];
    const currentBar = context.currentBar || entryCandles.at(-1) || {};
    const detected = detectLatestPattern(entryCandles, parameters);
    if (!detected.passed) {
      return noSignal(detected.reasonCode, detected.reason, parameters, 'NO_SETUP', detected.debug);
    }

    const spread = spreadInfo(currentBar, detected.atr, parameters);
    if (!spread.passed) {
      return noSignal(spread.reasonCode, 'Spread is outside the frozen XAUUSD bounds', parameters, 'FILTERED', spread);
    }

    const targetDistance = detected.stopDistance * parameters.targetRewardRisk;
    const targetPrice = detected.currentClose + targetDistance;
    const exitPlan = {
      breakeven: { enabled: false },
      trailing: { enabled: false },
      partials: [],
      timeExit: {
        maxHoldMinutes: parameters.maxMinutesInTrade,
        reason: 'XAUUSD_BULLISH_BUTTERFLY_FIXED_TIME_EXIT',
      },
    };
    const pivotMetadata = Object.fromEntries(
      Object.entries(detected.pivots).map(([key, pivot]) => [
        key,
        {
          time: pivot.time,
          confirmedTime: pivot.confirmedTime,
          price: round(pivot.price),
        },
      ])
    );
    const metadata = {
      source: 'symbolCustom',
      symbolCustomName: XAUUSD_BULLISH_BUTTERFLY_D_CONFIRM_V1,
      logicName: XAUUSD_BULLISH_BUTTERFLY_D_CONFIRM_V1,
      setupType: 'xauusd_bullish_butterfly_d_confirm',
      module: 'BULLISH_BUTTERFLY_D_CONFIRM',
      closedBarSafe: true,
      repaintSafe: true,
      patternKey: detected.patternKey,
      pivots: pivotMetadata,
      ratios: Object.fromEntries(
        Object.entries(detected.ratios).map(([key, value]) => [key, round(value)])
      ),
      legBars: detected.legBars,
      patternBars: detected.patternBars,
      atr: round(detected.atr),
      recoveryAtr: round(detected.recoveryAtr),
      stopAtr: round(detected.stopAtr),
      structureAnchor: round(detected.stopPrice),
      spreadAtr: round(spread.spreadAtr),
      confidenceSemantics: 'framework_minimum_execution_score_not_calibrated_probability',
      exitPlan,
      debug: parameters.debugSignal ? { parameters: clone(parameters) } : undefined,
    };

    return {
      signal: 'BUY',
      status: 'TRIGGERED',
      reason: 'Causally confirmed XAUUSD M5 bullish butterfly D recovery',
      sl: round(detected.stopPrice),
      tp: round(targetPrice),
      slDistance: round(detected.stopDistance),
      tpDistance: round(targetDistance),
      riskReward: parameters.targetRewardRisk,
      confidence: 0.60,
      setupTimeframe: parameters.setupTimeframe,
      entryTimeframe: parameters.entryTimeframe,
      higherTimeframe: parameters.higherTimeframe,
      setupCandleTime: detected.pivots.D.time,
      entryCandleTime: candleTime(currentBar),
      structureAnchor: round(detected.stopPrice),
      indicatorsSnapshot: { atr: round(detected.atr) },
      metadata,
      exitPlan,
    };
  }
}

XauusdBullishButterflyDConfirmV1.XAUUSD_BULLISH_BUTTERFLY_D_CONFIRM_V1 = XAUUSD_BULLISH_BUTTERFLY_D_CONFIRM_V1;
XauusdBullishButterflyDConfirmV1.XAUUSD_BULLISH_BUTTERFLY_D_CONFIRM_V1_VERSION = XAUUSD_BULLISH_BUTTERFLY_D_CONFIRM_V1_VERSION;
XauusdBullishButterflyDConfirmV1.LIVE_BLOCKED_REASON = LIVE_BLOCKED_REASON;
XauusdBullishButterflyDConfirmV1.DEFAULT_PARAMETERS = DEFAULT_PARAMETERS;
XauusdBullishButterflyDConfirmV1.DEFAULT_PARAMETER_SCHEMA = DEFAULT_PARAMETER_SCHEMA;
XauusdBullishButterflyDConfirmV1.normalizeParameters = normalizeParameters;
XauusdBullishButterflyDConfirmV1.atrAt = atrAt;
XauusdBullishButterflyDConfirmV1.findConfirmedPivots = findConfirmedPivots;
XauusdBullishButterflyDConfirmV1.detectLatestPattern = detectLatestPattern;
XauusdBullishButterflyDConfirmV1.spreadInfo = spreadInfo;

module.exports = XauusdBullishButterflyDConfirmV1;
