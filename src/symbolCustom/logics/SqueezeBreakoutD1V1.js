const BaseSymbolCustom = require('../BaseSymbolCustom');

// D1 version of the volatility-squeeze breakout (research 2026-12-01, family F10).
// EXPERIMENTAL near-miss: dev+val positive mainly on JPN225/GER40; few trades.
// Rule: Bollinger(20,2) inside Keltner(20, 1.5*ATR20) for >= minSqueezeBars closed
// bars, then a closed bar outside the Bollinger band in the direction of EMA200
// -> enter next bar. SL = slAtrMultiplier*ATR20. Exit by chandelier trail
// (trailAtrMultiplier * ATR at entry, anchored at best close) or time exit.

const SQUEEZE_BREAKOUT_D1_V1 = 'SQUEEZE_BREAKOUT_D1_V1';
const SQUEEZE_BREAKOUT_D1_V1_VERSION = 1;
const SUPPORTED_SYMBOLS = Object.freeze(['US30', 'NAS100', 'SPX500', 'GER40', 'JPN225', 'XAUUSD', 'XAGUSD', 'XTIUSD', 'XBRUSD']);

const DEFAULT_PARAMETER_SCHEMA = Object.freeze([
  { key: 'enabled', label: 'Enabled', type: 'boolean', defaultValue: true },
  { key: 'bbPeriod', label: 'Bollinger Period', type: 'number', defaultValue: 20, min: 5, max: 100, step: 1 },
  { key: 'bbStdDev', label: 'Bollinger StdDev', type: 'number', defaultValue: 2, min: 0.5, max: 4, step: 0.1 },
  { key: 'kcAtrMultiplier', label: 'Keltner ATR Multiplier', type: 'number', defaultValue: 1.5, min: 0.5, max: 4, step: 0.1 },
  { key: 'atrPeriod', label: 'ATR Period', type: 'number', defaultValue: 20, min: 5, max: 100, step: 1 },
  { key: 'minSqueezeBars', label: 'Min Squeeze Bars', type: 'number', defaultValue: 8, min: 1, max: 100, step: 1 },
  { key: 'trendEmaPeriod', label: 'Trend EMA Period (0 = off)', type: 'number', defaultValue: 200, min: 0, max: 500, step: 1 },
  { key: 'slAtrMultiplier', label: 'SL ATR Multiplier', type: 'number', defaultValue: 1.5, min: 0.3, max: 6, step: 0.1 },
  { key: 'trailAtrMultiplier', label: 'Chandelier Trail ATR Multiplier', type: 'number', defaultValue: 3.5, min: 0.5, max: 10, step: 0.1 },
  { key: 'tpRiskMultiple', label: 'Safety TP (R multiple)', type: 'number', defaultValue: 10, min: 1, max: 50, step: 0.5 },
  { key: 'maxHoldBars', label: 'Max Hold Bars', type: 'number', defaultValue: 40, min: 1, max: 2000, step: 1 },
  { key: 'enableBuy', label: 'Enable BUY', type: 'boolean', defaultValue: true },
  { key: 'enableSell', label: 'Enable SELL', type: 'boolean', defaultValue: true },
]);

function cloneValue(value) { return JSON.parse(JSON.stringify(value)); }
function num(value, fallback = null) { const n = Number(value); return Number.isFinite(n) ? n : fallback; }
function bool(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value === 'boolean') return value;
  const s = String(value).trim().toLowerCase();
  if (s === 'true' || s === '1') return true;
  if (s === 'false' || s === '0') return false;
  return fallback;
}

function buildDefaultParameters() {
  return DEFAULT_PARAMETER_SCHEMA.reduce((acc, f) => { acc[f.key] = cloneValue(f.defaultValue); return acc; }, {});
}

function normalizeParameters(raw = {}) {
  const m = { ...buildDefaultParameters(), ...(raw || {}) };
  return {
    ...m,
    enabled: bool(m.enabled, true),
    enableBuy: bool(m.enableBuy, true),
    enableSell: bool(m.enableSell, true),
    bbPeriod: Math.max(2, Math.floor(num(m.bbPeriod, 20))),
    bbStdDev: Math.max(0.1, num(m.bbStdDev, 2)),
    kcAtrMultiplier: Math.max(0.1, num(m.kcAtrMultiplier, 1.5)),
    atrPeriod: Math.max(2, Math.floor(num(m.atrPeriod, 20))),
    minSqueezeBars: Math.max(1, Math.floor(num(m.minSqueezeBars, 8))),
    trendEmaPeriod: Math.max(0, Math.floor(num(m.trendEmaPeriod, 200))),
    slAtrMultiplier: Math.max(0.1, num(m.slAtrMultiplier, 1.5)),
    trailAtrMultiplier: Math.max(0.1, num(m.trailAtrMultiplier, 3.5)),
    tpRiskMultiple: Math.max(1, num(m.tpRiskMultiple, 10)),
    maxHoldBars: Math.max(1, Math.floor(num(m.maxHoldBars, 40))),
  };
}

function getTime(c = {}) { return c.time || c.timestamp || c.date || null; }

// Wilder ATR seeded with the first true range (matches the research script).
function atrSeries(candles, period) {
  const out = new Array(candles.length).fill(null);
  let atr = null;
  const alpha = 1 / period;
  for (let i = 0; i < candles.length; i += 1) {
    const h = num(candles[i].high); const l = num(candles[i].low);
    const pc = i > 0 ? num(candles[i - 1].close) : null;
    if (h == null || l == null) { out[i] = atr; continue; }
    const tr = pc == null ? h - l : Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
    atr = atr == null ? tr : atr + alpha * (tr - atr);
    out[i] = i >= period - 1 ? atr : null;
  }
  return out;
}

function emaSeries(values, period) {
  const out = new Array(values.length).fill(null);
  if (!period) return out;
  const k = 2 / (period + 1);
  let ema = null;
  for (let i = 0; i < values.length; i += 1) {
    const v = values[i];
    if (v == null) { out[i] = ema; continue; }
    ema = ema == null ? v : ema + k * (v - ema);
    out[i] = i >= period - 1 ? ema : null;
  }
  return out;
}

// Rolling mean and sample std-dev (ddof=1, same as pandas).
function bandsAt(closes, end, period) {
  if (end - period + 1 < 0) return null;
  let sum = 0;
  for (let i = end - period + 1; i <= end; i += 1) sum += closes[i];
  const mean = sum / period;
  let sq = 0;
  for (let i = end - period + 1; i <= end; i += 1) sq += (closes[i] - mean) ** 2;
  return { mean, sd: Math.sqrt(sq / (period - 1)) };
}

function noSignal(reasonCode, reason, debug = {}) {
  return {
    signal: 'NONE',
    status: 'NO_SETUP',
    reasonCode,
    reason,
    metadata: { source: 'symbolCustom', logicName: SQUEEZE_BREAKOUT_D1_V1, reasonCode, debug },
  };
}

function evaluate(candles, p) {
  const closes = candles.map((c) => num(c.close));
  if (closes.some((v) => v == null)) return { error: 'BAD_CANDLES' };
  const atr = atrSeries(candles, p.atrPeriod);
  const ema = p.trendEmaPeriod > 0 ? emaSeries(closes, p.trendEmaPeriod) : null;
  const last = candles.length - 1;
  // consecutive squeeze bars ending at last-1
  let run = 0;
  for (let i = last - 1; i >= 0; i -= 1) {
    const b = bandsAt(closes, i, p.bbPeriod);
    if (!b || atr[i] == null) break;
    if (p.bbStdDev * b.sd < p.kcAtrMultiplier * atr[i]) run += 1; else break;
    if (run >= p.minSqueezeBars) break;
  }
  const b = bandsAt(closes, last, p.bbPeriod);
  return {
    close: closes[last],
    atr: atr[last],
    ema: ema ? ema[last] : null,
    upper: b ? b.mean + p.bbStdDev * b.sd : null,
    lower: b ? b.mean - p.bbStdDev * b.sd : null,
    squeezeBars: run,
  };
}

class SqueezeBreakoutD1V1 extends BaseSymbolCustom {
  constructor() {
    super({
      name: SQUEEZE_BREAKOUT_D1_V1,
      symbol: 'JPN225',
      description: 'Daily (D1) Bollinger-inside-Keltner squeeze breakout with EMA200 filter and ATR chandelier trail. Experimental: research 2026-12-01 near-miss (only JPN225/GER40 clearly positive).',
    });
  }

  getDefaultParameterSchema() { return cloneValue(DEFAULT_PARAMETER_SCHEMA); }

  getDefaultParameters() { return buildDefaultParameters(); }

  analyze(context = {}) {
    const p = normalizeParameters(context.parameters || {});
    if (!p.enabled) return noSignal('STRATEGY_DISABLED', 'enabled=false');
    const symbol = String(context.symbol || '').toUpperCase();
    if (!SUPPORTED_SYMBOLS.some((s) => symbol.startsWith(s))) {
      return noSignal('SYMBOL_NOT_SUPPORTED', `Only ${SUPPORTED_SYMBOLS.join('/')} are validated`);
    }
    if (context.openPosition) {
      return noSignal('OPEN_POSITION_MANAGED', 'Open position is managed by SL, chandelier trail and time exit');
    }
    const candles = Array.isArray(context.candles?.entry) && context.candles.entry.length
      ? context.candles.entry
      : (Array.isArray(context.candles?.setup) ? context.candles.setup : []);
    const need = Math.max(p.trendEmaPeriod, p.bbPeriod + p.minSqueezeBars, p.atrPeriod) + 5;
    if (candles.length < need) {
      return noSignal('NOT_ENOUGH_CANDLES', `Need ${need} closed bars, have ${candles.length}`);
    }
    const v = evaluate(candles, p);
    if (v.error || v.atr == null || v.atr <= 0 || v.upper == null || (p.trendEmaPeriod > 0 && v.ema == null)) {
      return noSignal('INDICATORS_UNAVAILABLE', 'Indicators unavailable', v);
    }
    if (v.squeezeBars < p.minSqueezeBars) {
      return noSignal('NO_SQUEEZE', `Squeeze bars ${v.squeezeBars} < ${p.minSqueezeBars}`, v);
    }
    let side = null;
    if (v.close > v.upper) side = 'BUY';
    else if (v.close < v.lower) side = 'SELL';
    if (!side) return noSignal('NO_BREAKOUT', 'Close is inside the Bollinger band', v);
    if (side === 'BUY' && !p.enableBuy) return noSignal('SIDE_DISABLED', 'BUY disabled', v);
    if (side === 'SELL' && !p.enableSell) return noSignal('SIDE_DISABLED', 'SELL disabled', v);
    if (p.trendEmaPeriod > 0) {
      const aligned = side === 'BUY' ? v.close >= v.ema : v.close <= v.ema;
      if (!aligned) return noSignal('TREND_FILTERED', 'Breakout against EMA trend', { ...v, side });
    }

    const currentBar = candles[candles.length - 1];
    const entry = v.close;
    const risk = v.atr * p.slAtrMultiplier;
    const dir = side === 'BUY' ? 1 : -1;
    const sl = entry - dir * risk;
    const tp = entry + dir * risk * p.tpRiskMultiple;
    const barMinutes = 1440;
    const exitPlan = {
      breakeven: { enabled: false, triggerAtrMultiple: 0.01, includeSpreadCompensation: false, extraBufferPips: 0 },
      trailing: { enabled: true, startAtrMultiple: 0.01, distanceAtrMultiple: p.trailAtrMultiplier, mode: 'chandelier' },
      partials: [],
      timeExit: { maxHoldMinutes: p.maxHoldBars * barMinutes, reason: 'TIME_EXIT' },
    };
    const metadata = {
      source: 'symbolCustom',
      logicName: SQUEEZE_BREAKOUT_D1_V1,
      symbolCustomName: context.symbolCustomName || SQUEEZE_BREAKOUT_D1_V1,
      strategyType: 'SymbolCustom',
      setupType: 'squeeze_breakout',
      side,
      entry,
      sl,
      tp,
      atr: v.atr,
      squeezeBars: v.squeezeBars,
      bbUpper: v.upper,
      bbLower: v.lower,
      ema: v.ema,
      entryCandleTime: getTime(currentBar),
      setupCandleTime: getTime(currentBar),
      effectiveExitPlan: exitPlan,
    };
    return {
      signal: side,
      side,
      status: 'TRIGGERED',
      reason: `${side} squeeze breakout after ${v.squeezeBars} squeeze bars`,
      entry,
      sl,
      tp,
      stopLoss: sl,
      takeProfit: tp,
      riskReward: p.tpRiskMultiple,
      confidence: 0.6,
      exitPlan,
      effectiveExitPlan: exitPlan,
      indicatorsSnapshot: { atr: v.atr },
      entryCandleTime: getTime(currentBar),
      setupCandleTime: getTime(currentBar),
      metadata,
    };
  }
}

SqueezeBreakoutD1V1.SQUEEZE_BREAKOUT_D1_V1 = SQUEEZE_BREAKOUT_D1_V1;
SqueezeBreakoutD1V1.SQUEEZE_BREAKOUT_D1_V1_VERSION = SQUEEZE_BREAKOUT_D1_V1_VERSION;
SqueezeBreakoutD1V1.normalizeParameters = normalizeParameters;

module.exports = SqueezeBreakoutD1V1;
module.exports.SQUEEZE_BREAKOUT_D1_V1 = SQUEEZE_BREAKOUT_D1_V1;
module.exports.SQUEEZE_BREAKOUT_D1_V1_VERSION = SQUEEZE_BREAKOUT_D1_V1_VERSION;
