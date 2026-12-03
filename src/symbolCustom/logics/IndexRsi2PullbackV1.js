const BaseSymbolCustom = require('../BaseSymbolCustom');

// Index daily pullback in an uptrend, long only (research line "D", 2026-11-30).
// Entry: closed D1 bar with close > SMA(trendSmaPeriod) and RSI(rsiPeriod) < rsiEntryBelow
// -> BUY next bar. SL = slAtrMultiplier * ATR20. Exit: first closed D1 bar with
// close > SMA(exitSmaPeriod) -> CLOSE, or time exit after maxHoldDays.
// Validated with one parameter set on US30, NAS100, SPX500, GER40, JPN225.

const INDEX_RSI2_PULLBACK_V1 = 'INDEX_RSI2_PULLBACK_V1';
const INDEX_RSI2_PULLBACK_V1_VERSION = 1;
const SUPPORTED_SYMBOLS = Object.freeze(['US30', 'NAS100', 'SPX500', 'GER40', 'JPN225']);

const DEFAULT_PARAMETER_SCHEMA = Object.freeze([
  { key: 'enabled', label: 'Enabled', type: 'boolean', defaultValue: true },
  { key: 'rsiPeriod', label: 'RSI Period', type: 'number', defaultValue: 2, min: 2, max: 14, step: 1 },
  { key: 'rsiEntryBelow', label: 'RSI Entry Below', type: 'number', defaultValue: 20, min: 1, max: 50, step: 1 },
  { key: 'trendSmaPeriod', label: 'Trend SMA Period', type: 'number', defaultValue: 200, min: 20, max: 400, step: 1 },
  { key: 'exitSmaPeriod', label: 'Exit SMA Period', type: 'number', defaultValue: 10, min: 2, max: 50, step: 1 },
  { key: 'atrPeriod', label: 'ATR Period', type: 'number', defaultValue: 20, min: 5, max: 100, step: 1 },
  { key: 'slAtrMultiplier', label: 'SL ATR Multiplier', type: 'number', defaultValue: 2, min: 0.5, max: 6, step: 0.1 },
  { key: 'tpRiskMultiple', label: 'Safety TP (R multiple)', type: 'number', defaultValue: 5, min: 1, max: 20, step: 0.5 },
  { key: 'maxHoldDays', label: 'Max Hold Calendar Days', type: 'number', defaultValue: 21, min: 1, max: 60, step: 1 },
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
    exitSmaPeriod: Math.max(2, Math.floor(num(m.exitSmaPeriod, 10))),
    atrPeriod: Math.max(2, Math.floor(num(m.atrPeriod, 20))),
    slAtrMultiplier: Math.max(0.1, num(m.slAtrMultiplier, 2)),
    tpRiskMultiple: Math.max(1, num(m.tpRiskMultiple, 5)),
    maxHoldDays: Math.max(1, num(m.maxHoldDays, 21)),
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
    metadata: { source: 'symbolCustom', logicName: INDEX_RSI2_PULLBACK_V1, reasonCode, debug },
  };
}

class IndexRsi2PullbackV1 extends BaseSymbolCustom {
  constructor() {
    super({
      name: INDEX_RSI2_PULLBACK_V1,
      symbol: 'US30',
      description: 'Daily long-only RSI(2) pullback above SMA200 with exit on close above SMA10 (US30, NAS100, SPX500, GER40, JPN225).',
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
      if (close > exitSma) {
        return {
          signal: 'CLOSE',
          status: 'TRIGGERED',
          reason: `Close ${close} above SMA${p.exitSmaPeriod} ${exitSma.toFixed(2)}`,
          reasonCode: 'EXIT_SMA_CROSS',
          exitReason: 'EXIT_SMA_CROSS',
          metadata: { source: 'symbolCustom', logicName: INDEX_RSI2_PULLBACK_V1, exitRule: 'EXIT_SMA_CROSS', close, exitSma },
        };
      }
      return noSignal('OPEN_POSITION_MANAGED', 'Holding until close above exit SMA, SL or time exit', { close, exitSma });
    }

    const trendSma = sma(closes, last, p.trendSmaPeriod);
    const rsi = rsiLast(closes.slice(-Math.max(300, p.trendSmaPeriod)), p.rsiPeriod);
    const atr = atrLast(candles.slice(-Math.max(300, p.atrPeriod * 10)), p.atrPeriod);
    const debug = { close, trendSma, exitSma, rsi, atr };
    if (rsi == null || atr == null || atr <= 0 || trendSma == null) return noSignal('INDICATORS_UNAVAILABLE', 'Indicators unavailable', debug);
    if (close <= trendSma) return noSignal('BELOW_TREND', 'Close not above trend SMA', debug);
    if (rsi >= p.rsiEntryBelow) return noSignal('NOT_OVERSOLD', `RSI ${rsi.toFixed(1)} >= ${p.rsiEntryBelow}`, debug);

    const entry = close;
    const risk = atr * p.slAtrMultiplier;
    const sl = entry - risk;
    const tp = entry + risk * p.tpRiskMultiple;
    const exitPlan = {
      breakeven: { enabled: false, triggerAtrMultiple: 1, includeSpreadCompensation: false, extraBufferPips: 0 },
      trailing: { enabled: false, startAtrMultiple: 1, distanceAtrMultiple: 1, mode: 'atr' },
      partials: [],
      timeExit: { maxHoldMinutes: Math.round(p.maxHoldDays * 24 * 60), reason: 'TIME_EXIT' },
    };
    return {
      signal: 'BUY',
      side: 'BUY',
      status: 'TRIGGERED',
      reason: `RSI(${p.rsiPeriod}) ${rsi.toFixed(1)} pullback above SMA${p.trendSmaPeriod}`,
      entry,
      sl,
      tp,
      stopLoss: sl,
      takeProfit: tp,
      riskReward: p.tpRiskMultiple,
      confidence: 0.6,
      exitPlan,
      effectiveExitPlan: exitPlan,
      indicatorsSnapshot: { atr },
      entryCandleTime: getTime(currentBar),
      setupCandleTime: getTime(currentBar),
      metadata: {
        source: 'symbolCustom',
        logicName: INDEX_RSI2_PULLBACK_V1,
        symbolCustomName: context.symbolCustomName || INDEX_RSI2_PULLBACK_V1,
        strategyType: 'SymbolCustom',
        setupType: 'rsi2_pullback',
        side: 'BUY',
        entry,
        sl,
        tp,
        atr,
        rsi,
        trendSma,
        exitSma,
        entryCandleTime: getTime(currentBar),
        setupCandleTime: getTime(currentBar),
        effectiveExitPlan: exitPlan,
      },
    };
  }
}

IndexRsi2PullbackV1.INDEX_RSI2_PULLBACK_V1 = INDEX_RSI2_PULLBACK_V1;
IndexRsi2PullbackV1.INDEX_RSI2_PULLBACK_V1_VERSION = INDEX_RSI2_PULLBACK_V1_VERSION;
IndexRsi2PullbackV1.normalizeParameters = normalizeParameters;

module.exports = IndexRsi2PullbackV1;
module.exports.INDEX_RSI2_PULLBACK_V1 = INDEX_RSI2_PULLBACK_V1;
module.exports.INDEX_RSI2_PULLBACK_V1_VERSION = INDEX_RSI2_PULLBACK_V1_VERSION;
