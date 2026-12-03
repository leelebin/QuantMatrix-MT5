const BaseSymbolCustom = require('../BaseSymbolCustom');

// Daily RSI(2) mean reversion in both directions (research 2026-12-01, family F2).
// EXPERIMENTAL near-miss: best set (20/200/5/2) was positive in dev and val on 4-5 of
// 10 symbols but PF only 1.1-1.4. Long: close > SMA(trend) and RSI < rsiEntryBelow.
// Short: close < SMA(trend) and RSI > 100 - rsiEntryBelow. Exit: long on close above
// SMA(exit), short on close below SMA(exit) -> CLOSE; SL ATR; time exit.

const RSI2_REVERSION_BOTH_V1 = 'RSI2_REVERSION_BOTH_V1';
const RSI2_REVERSION_BOTH_V1_VERSION = 1;
const SUPPORTED_SYMBOLS = Object.freeze(['US30', 'NAS100', 'SPX500', 'GER40', 'JPN225', 'XAUUSD', 'XAGUSD', 'XTIUSD', 'XBRUSD', 'EURUSD']);

const DEFAULT_PARAMETER_SCHEMA = Object.freeze([
  { key: 'enabled', label: 'Enabled', type: 'boolean', defaultValue: true },
  { key: 'rsiPeriod', label: 'RSI Period', type: 'number', defaultValue: 2, min: 2, max: 14, step: 1 },
  { key: 'rsiEntryBelow', label: 'RSI Entry Below', type: 'number', defaultValue: 20, min: 1, max: 50, step: 1 },
  { key: 'trendSmaPeriod', label: 'Trend SMA Period', type: 'number', defaultValue: 200, min: 20, max: 400, step: 1 },
  { key: 'exitSmaPeriod', label: 'Exit SMA Period', type: 'number', defaultValue: 5, min: 2, max: 50, step: 1 },
  { key: 'atrPeriod', label: 'ATR Period', type: 'number', defaultValue: 20, min: 5, max: 100, step: 1 },
  { key: 'slAtrMultiplier', label: 'SL ATR Multiplier', type: 'number', defaultValue: 2, min: 0.5, max: 6, step: 0.1 },
  { key: 'tpRiskMultiple', label: 'Safety TP (R multiple)', type: 'number', defaultValue: 5, min: 1, max: 20, step: 0.5 },
  { key: 'maxHoldDays', label: 'Max Hold Calendar Days', type: 'number', defaultValue: 21, min: 1, max: 60, step: 1 },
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
    rsiPeriod: Math.max(2, Math.floor(num(m.rsiPeriod, 2))),
    rsiEntryBelow: num(m.rsiEntryBelow, 20),
    trendSmaPeriod: Math.max(2, Math.floor(num(m.trendSmaPeriod, 200))),
    exitSmaPeriod: Math.max(2, Math.floor(num(m.exitSmaPeriod, 5))),
    atrPeriod: Math.max(2, Math.floor(num(m.atrPeriod, 20))),
    slAtrMultiplier: Math.max(0.1, num(m.slAtrMultiplier, 2)),
    tpRiskMultiple: Math.max(1, num(m.tpRiskMultiple, 5)),
    maxHoldDays: Math.max(1, num(m.maxHoldDays, 21)),
    enableBuy: bool(m.enableBuy, true),
    enableSell: bool(m.enableSell, true),
  };
}

function getTime(c = {}) { return c.time || c.timestamp || c.date || null; }

function sma(values, end, period) {
  if (end - period + 1 < 0) return null;
  let s = 0;
  for (let i = end - period + 1; i <= end; i += 1) s += values[i];
  return s / period;
}

// Wilder RSI, seeded with the first change (matches the research script).
function rsiLast(closes, period) {
  let up = null; let down = null;
  const a = 1 / period;
  for (let i = 1; i < closes.length; i += 1) {
    const d = closes[i] - closes[i - 1];
    const u = Math.max(d, 0); const dn = Math.max(-d, 0);
    up = up == null ? u : up + a * (u - up);
    down = down == null ? dn : down + a * (dn - down);
  }
  if (up == null) return null;
  if (down === 0) return 100;
  return 100 - 100 / (1 + up / down);
}

function atrLast(candles, period) {
  let atr = null;
  const a = 1 / period;
  for (let i = 1; i < candles.length; i += 1) {
    const h = num(candles[i].high); const l = num(candles[i].low); const pc = num(candles[i - 1].close);
    if (h == null || l == null || pc == null) continue;
    const tr = Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
    atr = atr == null ? tr : atr + a * (tr - atr);
  }
  return atr;
}

function noSignal(reasonCode, reason, debug = {}) {
  return {
    signal: 'NONE',
    status: 'NO_SETUP',
    reasonCode,
    reason,
    metadata: { source: 'symbolCustom', logicName: RSI2_REVERSION_BOTH_V1, reasonCode, debug },
  };
}

class Rsi2ReversionBothV1 extends BaseSymbolCustom {
  constructor() {
    super({
      name: RSI2_REVERSION_BOTH_V1,
      symbol: 'US30',
      description: 'EXPERIMENTAL daily RSI(2) mean reversion both ways: buy dips above SMA200, sell rallies below SMA200, exit on SMA5 cross.',
    });
  }

  getDefaultParameterSchema() { return cloneValue(DEFAULT_PARAMETER_SCHEMA); }

  getDefaultParameters() { return buildDefaultParameters(); }

  analyze(context = {}) {
    const p = normalizeParameters(context.parameters || {});
    if (!p.enabled) return noSignal('STRATEGY_DISABLED', 'enabled=false');
    const symbol = String(context.symbol || '').toUpperCase();
    if (!SUPPORTED_SYMBOLS.some((s) => symbol.startsWith(s))) {
      return noSignal('SYMBOL_NOT_SUPPORTED', `Only ${SUPPORTED_SYMBOLS.join('/')} were screened`);
    }
    const candles = Array.isArray(context.candles?.entry) && context.candles.entry.length
      ? context.candles.entry
      : (Array.isArray(context.candles?.setup) ? context.candles.setup : []);
    const need = Math.max(p.trendSmaPeriod, p.exitSmaPeriod, p.atrPeriod) + 5;
    if (candles.length < need) return noSignal('NOT_ENOUGH_CANDLES', `Need ${need} closed bars, have ${candles.length}`);
    const closes = candles.map((c) => num(c.close));
    if (closes.some((v) => v == null)) return noSignal('INDICATORS_UNAVAILABLE', 'Bad candle close');
    const last = closes.length - 1;
    const close = closes[last];
    const exitSma = sma(closes, last, p.exitSmaPeriod);
    const currentBar = candles[last];

    if (context.openPosition) {
      const posSide = String(context.openPosition.side || context.openPosition.type || '').toUpperCase();
      const exitNow = posSide === 'SELL' ? close < exitSma : (posSide === 'BUY' ? close > exitSma : false);
      if (exitNow) {
        return {
          signal: 'CLOSE',
          status: 'TRIGGERED',
          reason: `Close ${close} crossed SMA${p.exitSmaPeriod} ${exitSma.toFixed(2)} (${posSide})`,
          reasonCode: 'EXIT_SMA_CROSS',
          exitReason: 'EXIT_SMA_CROSS',
          metadata: { source: 'symbolCustom', logicName: RSI2_REVERSION_BOTH_V1, exitRule: 'EXIT_SMA_CROSS', close, exitSma, posSide },
        };
      }
      return noSignal('OPEN_POSITION_MANAGED', 'Holding until SMA cross, SL or time exit', { close, exitSma, posSide });
    }

    const trendSma = sma(closes, last, p.trendSmaPeriod);
    const rsi = rsiLast(closes.slice(-Math.max(300, p.trendSmaPeriod)), p.rsiPeriod);
    const atr = atrLast(candles.slice(-Math.max(300, p.atrPeriod * 10)), p.atrPeriod);
    const debug = { close, trendSma, exitSma, rsi, atr };
    if (rsi == null || atr == null || atr <= 0 || trendSma == null) return noSignal('INDICATORS_UNAVAILABLE', 'Indicators unavailable', debug);
    let side = null;
    if (close > trendSma && rsi < p.rsiEntryBelow) side = 'BUY';
    else if (close < trendSma && rsi > 100 - p.rsiEntryBelow) side = 'SELL';
    if (!side) return noSignal('NO_EXTREME', `RSI ${rsi.toFixed(1)} not extreme on the trend side`, debug);
    if (side === 'BUY' && !p.enableBuy) return noSignal('SIDE_DISABLED', 'BUY disabled', debug);
    if (side === 'SELL' && !p.enableSell) return noSignal('SIDE_DISABLED', 'SELL disabled', debug);

    const dir = side === 'BUY' ? 1 : -1;
    const entry = close;
    const risk = atr * p.slAtrMultiplier;
    const sl = entry - dir * risk;
    const tp = entry + dir * risk * p.tpRiskMultiple;
    const exitPlan = {
      breakeven: { enabled: false, triggerAtrMultiple: 1, includeSpreadCompensation: false, extraBufferPips: 0 },
      trailing: { enabled: false, startAtrMultiple: 1, distanceAtrMultiple: 1, mode: 'atr' },
      partials: [],
      timeExit: { maxHoldMinutes: Math.round(p.maxHoldDays * 24 * 60), reason: 'TIME_EXIT' },
    };
    const t = getTime(currentBar);
    return {
      signal: side,
      side,
      status: 'TRIGGERED',
      reason: `RSI(${p.rsiPeriod}) ${rsi.toFixed(1)} ${side === 'BUY' ? 'dip above' : 'rally below'} SMA${p.trendSmaPeriod}`,
      entry, sl, tp, stopLoss: sl, takeProfit: tp,
      riskReward: p.tpRiskMultiple,
      confidence: 0.5,
      exitPlan,
      effectiveExitPlan: exitPlan,
      indicatorsSnapshot: { atr },
      entryCandleTime: t,
      setupCandleTime: t,
      metadata: {
        source: 'symbolCustom', logicName: RSI2_REVERSION_BOTH_V1,
        symbolCustomName: context.symbolCustomName || RSI2_REVERSION_BOTH_V1,
        strategyType: 'SymbolCustom', setupType: 'rsi2_reversion_both', side,
        entry, sl, tp, atr, rsi, trendSma, exitSma,
        entryCandleTime: t, setupCandleTime: t, effectiveExitPlan: exitPlan,
      },
    };
  }
}

Rsi2ReversionBothV1.RSI2_REVERSION_BOTH_V1 = RSI2_REVERSION_BOTH_V1;
Rsi2ReversionBothV1.RSI2_REVERSION_BOTH_V1_VERSION = RSI2_REVERSION_BOTH_V1_VERSION;
Rsi2ReversionBothV1.normalizeParameters = normalizeParameters;

module.exports = Rsi2ReversionBothV1;
module.exports.RSI2_REVERSION_BOTH_V1 = RSI2_REVERSION_BOTH_V1;
module.exports.RSI2_REVERSION_BOTH_V1_VERSION = RSI2_REVERSION_BOTH_V1_VERSION;
