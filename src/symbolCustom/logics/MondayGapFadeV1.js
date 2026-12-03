const BaseSymbolCustom = require('../BaseSymbolCustom');

// Monday weekend-gap fade (research 2026-12-01, family F9).
// EXPERIMENTAL near-miss and unstable: best set (gap > 0.6 ATR, SL 1.5 ATR, full fill)
// lost -16R in dev 2023-06..2025-11 but made +33R in val 2025-12..2026-05.
// Rule (M5 entry, H1 setup): on the first M5 bar of Monday (previous bar is Friday),
// gap = Monday open - Friday close. If |gap| > minGapAtr * H1 ATR(atrPeriod), fade it:
// enter at the close of that first bar, target = Monday open - gap * fillFraction,
// SL = slAtrMultiplier * H1 ATR. Skip if the first bar already reached the target.
// Exit at the latest at exitBrokerMinute on Monday (broker clock).
// Candle times are broker labels (weekday taken from the label).

const MONDAY_GAP_FADE_V1 = 'MONDAY_GAP_FADE_V1';
const MONDAY_GAP_FADE_V1_VERSION = 1;
const SUPPORTED_SYMBOLS = Object.freeze(['US30', 'NAS100', 'SPX500', 'GER40', 'JPN225', 'XAUUSD', 'XAGUSD', 'XTIUSD']);

const DEFAULT_PARAMETER_SCHEMA = Object.freeze([
  { key: 'enabled', label: 'Enabled', type: 'boolean', defaultValue: true },
  { key: 'minGapAtr', label: 'Min Gap (x H1 ATR)', type: 'number', defaultValue: 0.6, min: 0.1, max: 5, step: 0.05 },
  { key: 'fillFraction', label: 'Target Fill Fraction', type: 'number', defaultValue: 1, min: 0.2, max: 1.5, step: 0.05 },
  { key: 'slAtrMultiplier', label: 'SL (x H1 ATR)', type: 'number', defaultValue: 1.5, min: 0.3, max: 6, step: 0.1 },
  { key: 'atrPeriod', label: 'H1 ATR Period', type: 'number', defaultValue: 20, min: 5, max: 100, step: 1 },
  { key: 'exitBrokerMinute', label: 'Monday Exit (broker minute of day)', type: 'number', defaultValue: 1435, min: 60, max: 1439, step: 5 },
  { key: 'enableBuy', label: 'Enable BUY (fade gap down)', type: 'boolean', defaultValue: true },
  { key: 'enableSell', label: 'Enable SELL (fade gap up)', type: 'boolean', defaultValue: true },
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
    minGapAtr: Math.max(0.01, num(m.minGapAtr, 0.6)),
    fillFraction: Math.max(0.05, num(m.fillFraction, 1)),
    slAtrMultiplier: Math.max(0.1, num(m.slAtrMultiplier, 1.5)),
    atrPeriod: Math.max(2, Math.floor(num(m.atrPeriod, 20))),
    exitBrokerMinute: Math.min(1439, Math.max(1, Math.floor(num(m.exitBrokerMinute, 1435)))),
    enableBuy: bool(m.enableBuy, true),
    enableSell: bool(m.enableSell, true),
  };
}
function getTime(c = {}) { return c.time || c.timestamp || c.date || null; }
function labelDate(c) {
  const raw = getTime(c);
  const ms = raw instanceof Date ? raw.getTime() : Date.parse(raw && raw.$$date != null ? raw.$$date : raw);
  return Number.isFinite(ms) ? new Date(ms) : null;
}

// Wilder ATR over the closed bars.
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
    signal: 'NONE', status: 'NO_SETUP', reasonCode, reason,
    metadata: { source: 'symbolCustom', logicName: MONDAY_GAP_FADE_V1, reasonCode, debug },
  };
}

class MondayGapFadeV1 extends BaseSymbolCustom {
  constructor() {
    super({
      name: MONDAY_GAP_FADE_V1,
      symbol: 'US30',
      description: 'EXPERIMENTAL: fade the Monday weekend gap back toward Friday close when it exceeds 0.6 x H1 ATR (indices).',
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
    if (context.openPosition) return noSignal('OPEN_POSITION_MANAGED', 'Position managed by TP, SL and time exit');
    const bars = Array.isArray(context.candles?.entry) ? context.candles.entry : [];
    if (bars.length < 2) return noSignal('NOT_ENOUGH_CANDLES', 'No entry candles');
    const cur = bars[bars.length - 1];
    const prev = bars[bars.length - 2];
    const dCur = labelDate(cur); const dPrev = labelDate(prev);
    if (!dCur || !dPrev) return noSignal('BAD_TIME', 'Cannot read candle time');
    if (!(dCur.getUTCDay() === 1 && dPrev.getUTCDay() === 5)) return noSignal('NOT_MONDAY_OPEN', 'Not the first bar after the weekend');
    const setup = Array.isArray(context.candles?.setup) ? context.candles.setup : [];
    const setupBefore = setup.filter((c) => { const d = labelDate(c); return d && d.getTime() < dCur.getTime(); });
    if (setupBefore.length < p.atrPeriod + 2) return noSignal('NOT_ENOUGH_CANDLES', 'Need H1 setup candles for ATR');
    const atr = atrLast(setupBefore.slice(-Math.max(300, p.atrPeriod * 10)), p.atrPeriod);
    const mondayOpen = num(cur.open); const fridayClose = num(prev.close);
    if (!atr || atr <= 0 || mondayOpen == null || fridayClose == null) return noSignal('INDICATORS_UNAVAILABLE', 'ATR or prices unavailable');
    const gap = mondayOpen - fridayClose;
    const debug = { gap, atr, gapAtr: gap / atr, mondayOpen, fridayClose };
    if (Math.abs(gap) <= p.minGapAtr * atr) return noSignal('GAP_TOO_SMALL', `|gap| ${Math.abs(gap).toFixed(2)} <= ${p.minGapAtr} ATR`, debug);
    const side = gap > 0 ? 'SELL' : 'BUY';
    if (side === 'BUY' && !p.enableBuy) return noSignal('SIDE_DISABLED', 'BUY disabled', debug);
    if (side === 'SELL' && !p.enableSell) return noSignal('SIDE_DISABLED', 'SELL disabled', debug);
    const target = mondayOpen - gap * p.fillFraction;
    const hi = num(cur.high); const lo = num(cur.low);
    if ((side === 'SELL' && lo <= target) || (side === 'BUY' && hi >= target)) {
      return noSignal('ALREADY_FILLED', 'The first bar already reached the gap target', debug);
    }
    const dir = side === 'BUY' ? 1 : -1;
    const entry = num(cur.close);
    if ((target - entry) * dir <= 0) return noSignal('ALREADY_FILLED', 'Price is past the gap target', debug);
    const risk = atr * p.slAtrMultiplier;
    const sl = entry - dir * risk;
    const tp = target;
    const closeMinute = dCur.getUTCHours() * 60 + dCur.getUTCMinutes() + 5;
    const holdMinutes = Math.max(5, p.exitBrokerMinute - closeMinute);
    const exitPlan = {
      breakeven: { enabled: false, triggerAtrMultiple: 1, includeSpreadCompensation: false, extraBufferPips: 0 },
      trailing: { enabled: false, startAtrMultiple: 1, distanceAtrMultiple: 1, mode: 'atr' },
      partials: [],
      timeExit: { maxHoldMinutes: holdMinutes, reason: 'TIME_EXIT' },
    };
    const t = getTime(cur);
    return {
      signal: side, side, status: 'TRIGGERED',
      reason: `Weekend gap ${gap.toFixed(2)} (${(gap / atr).toFixed(2)} ATR), fade toward ${target.toFixed(2)}`,
      entry, sl, tp, stopLoss: sl, takeProfit: tp,
      riskReward: Math.abs(tp - entry) / risk, confidence: 0.5,
      exitPlan, effectiveExitPlan: exitPlan,
      indicatorsSnapshot: { atr },
      entryCandleTime: t, setupCandleTime: t,
      metadata: {
        source: 'symbolCustom', logicName: MONDAY_GAP_FADE_V1,
        symbolCustomName: context.symbolCustomName || MONDAY_GAP_FADE_V1,
        strategyType: 'SymbolCustom', setupType: 'monday_gap_fade', side,
        entry, sl, tp, atr, gap, mondayOpen, fridayClose, holdMinutes,
        entryCandleTime: t, setupCandleTime: t, effectiveExitPlan: exitPlan,
      },
    };
  }
}

MondayGapFadeV1.MONDAY_GAP_FADE_V1 = MONDAY_GAP_FADE_V1;
MondayGapFadeV1.MONDAY_GAP_FADE_V1_VERSION = MONDAY_GAP_FADE_V1_VERSION;
MondayGapFadeV1.normalizeParameters = normalizeParameters;

module.exports = MondayGapFadeV1;
module.exports.MONDAY_GAP_FADE_V1 = MONDAY_GAP_FADE_V1;
module.exports.MONDAY_GAP_FADE_V1_VERSION = MONDAY_GAP_FADE_V1_VERSION;
