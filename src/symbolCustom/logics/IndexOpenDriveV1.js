const BaseSymbolCustom = require('../BaseSymbolCustom');
const { brokerLabelToUtcMs, getZoneOffsetMs } = require('../../utils/brokerTime');

// Index cash-open drive (research 2026-12-01, near-miss from line A).
// EXPERIMENTAL: only NAS100 was positive (stress cost dev 2023-06..2025-11 +60R PF 1.15,
// val +1.7R); US30/SPX500 lose with the same rule.
// Rule (M5 entry): direction of the first `openWindowMinutes` after the New York cash
// open (open of the first bar vs close of the last bar of that window). Enter at the
// close of the window in that direction. SL = stopAtrMultiple * D1 ATR(atrPeriod, simple
// mean of true range). No target (safety TP tpRiskMultiple R); exit 5 minutes before
// the cash close via time exit. One trade per day.
// Candle times are broker (Europe/Athens) labels; they are converted to New York time.

const INDEX_OPEN_DRIVE_V1 = 'INDEX_OPEN_DRIVE_V1';
const INDEX_OPEN_DRIVE_V1_VERSION = 1;
const SUPPORTED_SYMBOLS = Object.freeze(['NAS100', 'US30', 'SPX500']);
const SESSION_TIMEZONE = 'America/New_York';

const DEFAULT_PARAMETER_SCHEMA = Object.freeze([
  { key: 'enabled', label: 'Enabled', type: 'boolean', defaultValue: true },
  { key: 'openMinuteNy', label: 'Cash Open (NY minute of day)', type: 'number', defaultValue: 570, min: 0, max: 1439, step: 5 },
  { key: 'closeMinuteNy', label: 'Cash Close (NY minute of day)', type: 'number', defaultValue: 960, min: 60, max: 1439, step: 5 },
  { key: 'openWindowMinutes', label: 'Opening Window Minutes', type: 'number', defaultValue: 15, min: 5, max: 120, step: 5 },
  { key: 'atrPeriod', label: 'D1 ATR Period', type: 'number', defaultValue: 14, min: 3, max: 50, step: 1 },
  { key: 'stopAtrMultiple', label: 'SL (x D1 ATR)', type: 'number', defaultValue: 0.2, min: 0.05, max: 1, step: 0.01 },
  { key: 'tpRiskMultiple', label: 'Safety TP (R multiple)', type: 'number', defaultValue: 20, min: 1, max: 50, step: 0.5 },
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
    openMinuteNy: Math.floor(num(m.openMinuteNy, 570)),
    closeMinuteNy: Math.floor(num(m.closeMinuteNy, 960)),
    openWindowMinutes: Math.max(5, Math.floor(num(m.openWindowMinutes, 15))),
    atrPeriod: Math.max(2, Math.floor(num(m.atrPeriod, 14))),
    stopAtrMultiple: Math.max(0.01, num(m.stopAtrMultiple, 0.2)),
    tpRiskMultiple: Math.max(1, num(m.tpRiskMultiple, 20)),
    enableBuy: bool(m.enableBuy, true),
    enableSell: bool(m.enableSell, true),
  };
}
function getTime(c = {}) { return c.time || c.timestamp || c.date || null; }

// Broker label -> { day: 'YYYY-MM-DD', minute } in New York wall time.
function toNy(label) {
  const utc = brokerLabelToUtcMs(label);
  if (utc == null) return null;
  const wall = new Date(utc + getZoneOffsetMs(utc, SESSION_TIMEZONE));
  return { day: wall.toISOString().slice(0, 10), minute: wall.getUTCHours() * 60 + wall.getUTCMinutes() };
}

function dailyAtr(candles, period) {
  if (!Array.isArray(candles) || candles.length < period + 1) return null;
  const trs = [];
  for (let i = candles.length - period; i < candles.length; i += 1) {
    const h = num(candles[i].high); const l = num(candles[i].low); const pc = num(candles[i - 1].close);
    if (h == null || l == null || pc == null) return null;
    trs.push(Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc)));
  }
  return trs.reduce((a, b) => a + b, 0) / trs.length;
}

function noSignal(reasonCode, reason, debug = {}) {
  return {
    signal: 'NONE', status: 'NO_SETUP', reasonCode, reason,
    metadata: { source: 'symbolCustom', logicName: INDEX_OPEN_DRIVE_V1, reasonCode, debug },
  };
}

class IndexOpenDriveV1 extends BaseSymbolCustom {
  constructor() {
    super({
      name: INDEX_OPEN_DRIVE_V1,
      symbol: 'NAS100',
      description: 'EXPERIMENTAL: trade the direction of the first 15 minutes after the New York cash open, SL 0.2 x D1 ATR, exit before the close (NAS100).',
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
    if (context.openPosition) return noSignal('OPEN_POSITION_MANAGED', 'Position managed by SL and time exit');
    const bars = Array.isArray(context.candles?.entry) ? context.candles.entry : [];
    if (bars.length < 2) return noSignal('NOT_ENOUGH_CANDLES', 'No entry candles');
    const lastBar = bars[bars.length - 1];
    const lastNy = toNy(getTime(lastBar));
    if (!lastNy) return noSignal('BAD_TIME', 'Cannot convert candle time');
    const windowEnd = p.openMinuteNy + p.openWindowMinutes;
    const barMinutes = 5;
    if (lastNy.minute + barMinutes !== windowEnd) {
      return noSignal('NOT_WINDOW_CLOSE', `Waiting for the bar that closes at NY minute ${windowEnd}`, { nyMinute: lastNy.minute });
    }
    const windowBars = [];
    for (let i = bars.length - 1; i >= 0; i -= 1) {
      const t = toNy(getTime(bars[i]));
      if (!t || t.day !== lastNy.day || t.minute < p.openMinuteNy) break;
      windowBars.unshift(bars[i]);
    }
    const minBars = Math.max(1, Math.floor(p.openWindowMinutes / barMinutes) - 1);
    if (windowBars.length < minBars) return noSignal('WINDOW_INCOMPLETE', `Only ${windowBars.length} bars in the opening window`);
    const o = num(windowBars[0].open); const c = num(lastBar.close);
    if (o == null || c == null || o === c) return noSignal('NO_DIRECTION', 'Opening window is flat');
    const side = c > o ? 'BUY' : 'SELL';
    if (side === 'BUY' && !p.enableBuy) return noSignal('SIDE_DISABLED', 'BUY disabled');
    if (side === 'SELL' && !p.enableSell) return noSignal('SIDE_DISABLED', 'SELL disabled');
    const higher = Array.isArray(context.candles?.higher) ? context.candles.higher : [];
    const atr = dailyAtr(higher, p.atrPeriod);
    if (!atr || atr <= 0) return noSignal('INDICATORS_UNAVAILABLE', 'Need D1 candles in the higher timeframe for ATR');

    const dir = side === 'BUY' ? 1 : -1;
    const entry = c;
    const risk = atr * p.stopAtrMultiple;
    const sl = entry - dir * risk;
    const tp = entry + dir * risk * p.tpRiskMultiple;
    const holdMinutes = Math.max(5, (p.closeMinuteNy - 5) - windowEnd);
    const exitPlan = {
      breakeven: { enabled: false, triggerAtrMultiple: 1, includeSpreadCompensation: false, extraBufferPips: 0 },
      trailing: { enabled: false, startAtrMultiple: 1, distanceAtrMultiple: 1, mode: 'atr' },
      partials: [],
      timeExit: { maxHoldMinutes: holdMinutes, reason: 'TIME_EXIT' },
    };
    const t = getTime(lastBar);
    return {
      signal: side, side, status: 'TRIGGERED',
      reason: `First ${p.openWindowMinutes} min after NY open moved ${side === 'BUY' ? 'up' : 'down'} (${o} -> ${c})`,
      entry, sl, tp, stopLoss: sl, takeProfit: tp,
      riskReward: p.tpRiskMultiple, confidence: 0.5,
      exitPlan, effectiveExitPlan: exitPlan,
      indicatorsSnapshot: { atr },
      entryCandleTime: t, setupCandleTime: t,
      metadata: {
        source: 'symbolCustom', logicName: INDEX_OPEN_DRIVE_V1,
        symbolCustomName: context.symbolCustomName || INDEX_OPEN_DRIVE_V1,
        strategyType: 'SymbolCustom', setupType: 'index_open_drive', side,
        entry, sl, tp, atr, windowOpen: o, nyDay: lastNy.day, holdMinutes,
        entryCandleTime: t, setupCandleTime: t, effectiveExitPlan: exitPlan,
      },
    };
  }
}

IndexOpenDriveV1.INDEX_OPEN_DRIVE_V1 = INDEX_OPEN_DRIVE_V1;
IndexOpenDriveV1.INDEX_OPEN_DRIVE_V1_VERSION = INDEX_OPEN_DRIVE_V1_VERSION;
IndexOpenDriveV1.normalizeParameters = normalizeParameters;
IndexOpenDriveV1.toNy = toNy;

module.exports = IndexOpenDriveV1;
module.exports.INDEX_OPEN_DRIVE_V1 = INDEX_OPEN_DRIVE_V1;
module.exports.INDEX_OPEN_DRIVE_V1_VERSION = INDEX_OPEN_DRIVE_V1_VERSION;
