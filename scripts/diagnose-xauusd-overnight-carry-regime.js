const fs = require('fs');
const path = require('path');

const CACHE_PATH = path.resolve(__dirname, '..', 'reports', '_xauusd-m15-squeeze-candle-cache-paper', 'xauusd-5m-2022-2026.json');
const OUTPUT_PATH = path.resolve(__dirname, '..', 'reports', 'xauusd-overnight-carry-regime-diagnostic.json');
const FULL_WINDOW = Object.freeze({ from: '2022-01-03T01:00:00.000Z', to: '2026-07-18T00:00:00.000Z' });
const ATR_PERIOD = 42;
const ROUND_TRIP_COST = 0.254;
const DAY_BARS = 288;

function boundary(fraction) {
  const start = Date.parse(FULL_WINDOW.from);
  return start + (Date.parse(FULL_WINDOW.to) - start) * fraction;
}

const WINDOWS = Object.freeze({
  training: [Date.parse(FULL_WINDOW.from), boundary(0.5)],
  fold1: [boundary(0.5), boundary(0.6)],
  fold2: [boundary(0.6), boundary(0.7)],
  fold3: [boundary(0.7), boundary(0.8)],
});

function number(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function trueRange(current, previous) {
  const high = number(current.high);
  const low = number(current.low);
  const previousClose = number(previous?.close);
  if (![high, low].every(Number.isFinite)) return null;
  return Number.isFinite(previousClose)
    ? Math.max(high - low, Math.abs(high - previousClose), Math.abs(low - previousClose))
    : high - low;
}

function buildAtr(candles) {
  const values = new Array(candles.length).fill(null);
  const ranges = new Array(candles.length).fill(null);
  let rolling = 0;
  for (let index = 1; index < candles.length; index += 1) {
    ranges[index] = trueRange(candles[index], candles[index - 1]);
    if (Number.isFinite(ranges[index])) rolling += ranges[index];
    if (index > ATR_PERIOD && Number.isFinite(ranges[index - ATR_PERIOD])) rolling -= ranges[index - ATR_PERIOD];
    if (index >= ATR_PERIOD) values[index] = rolling / ATR_PERIOD;
  }
  return values;
}

function buildEma(candles, period) {
  const values = new Array(candles.length).fill(null);
  const alpha = 2 / (period + 1);
  let current = null;
  for (let index = 0; index < candles.length; index += 1) {
    const close = number(candles[index].close);
    if (!Number.isFinite(close)) continue;
    current = current === null ? close : close * alpha + current * (1 - alpha);
    values[index] = current;
  }
  return values;
}

function summarize(values) {
  let grossWin = 0;
  let grossLoss = 0;
  let wins = 0;
  let consecutiveLosses = 0;
  let maxConsecutiveLosses = 0;
  for (const value of values) {
    if (value > 0) {
      grossWin += value;
      wins += 1;
      consecutiveLosses = 0;
    } else {
      grossLoss += Math.abs(value);
      consecutiveLosses += 1;
      maxConsecutiveLosses = Math.max(maxConsecutiveLosses, consecutiveLosses);
    }
  }
  return {
    trades: values.length,
    wins,
    profitFactor: grossLoss > 0 ? Number((grossWin / grossLoss).toFixed(6)) : null,
    netAtr: Number((grossWin - grossLoss).toFixed(6)),
    maxConsecutiveLosses,
  };
}

function regimeDirection(regime, index, candles, ema288, ema576) {
  const close = number(candles[index].close);
  const previousDayClose = number(candles[index - DAY_BARS]?.close);
  if (![close, ema288[index], ema576[index]].every(Number.isFinite)) return 0;
  if (regime === 'above_ema288') return close > ema288[index] ? 1 : 0;
  if (regime === 'above_ema576') return close > ema576[index] ? 1 : 0;
  if (regime === 'momentum_1d') return Number.isFinite(previousDayClose) && close > previousDayClose ? 1 : 0;
  if (regime === 'ema288_slope') return Number.isFinite(ema288[index - DAY_BARS]) && ema288[index] > ema288[index - DAY_BARS] ? 1 : 0;
  if (regime === 'bull_stack') return close > ema288[index] && ema288[index] > ema576[index] ? 1 : 0;
  if (regime === 'bull_stack_slope') {
    return close > ema288[index]
      && ema288[index] > ema576[index]
      && Number.isFinite(ema576[index - DAY_BARS])
      && ema576[index] > ema576[index - DAY_BARS] ? 1 : 0;
  }
  if (regime === 'symmetric_stack') {
    if (close > ema288[index] && ema288[index] > ema576[index]) return 1;
    if (close < ema288[index] && ema288[index] < ema576[index]) return -1;
  }
  if (regime === 'symmetric_stack_slope') {
    const priorSlow = ema576[index - DAY_BARS];
    if (!Number.isFinite(priorSlow)) return 0;
    if (close > ema288[index] && ema288[index] > ema576[index] && ema576[index] > priorSlow) return 1;
    if (close < ema288[index] && ema288[index] < ema576[index] && ema576[index] < priorSlow) return -1;
  }
  return 0;
}

function main() {
  const candles = JSON.parse(fs.readFileSync(CACHE_PATH, 'utf8'));
  const epochs = candles.map((candle) => Date.parse(candle.time));
  const indexByEpoch = new Map(epochs.map((value, index) => [value, index]));
  const atr = buildAtr(candles);
  const ema288 = buildEma(candles, 288);
  const ema576 = buildEma(candles, 576);
  const regimes = ['above_ema288', 'above_ema576', 'momentum_1d', 'ema288_slope', 'bull_stack', 'bull_stack_slope', 'symmetric_stack', 'symmetric_stack_slope'];
  const candidates = [];
  for (const signalHour of [18, 19, 20]) {
    for (const holdMinutes of [360, 480, 720]) {
      for (const regime of regimes) {
        const values = Object.fromEntries(Object.keys(WINDOWS).map((key) => [key, []]));
        for (let signalIndex = DAY_BARS; signalIndex < candles.length; signalIndex += 1) {
          const signalEpoch = epochs[signalIndex];
          const date = new Date(signalEpoch);
          if (date.getUTCHours() !== signalHour || date.getUTCMinutes() !== 55) continue;
          if (date.getUTCDay() < 1 || date.getUTCDay() > 5) continue;
          const windowEntry = Object.entries(WINDOWS).find(([, [from, to]]) => signalEpoch >= from && signalEpoch < to);
          const tradeDirection = regimeDirection(regime, signalIndex, candles, ema288, ema576);
          if (!windowEntry || !tradeDirection) continue;
          const [windowName] = windowEntry;
          const currentAtr = atr[signalIndex - 1];
          const spreadPoints = number(candles[signalIndex].spread);
          const spreadPrice = Number.isFinite(spreadPoints) ? spreadPoints * 0.01 : null;
          const entryIndex = indexByEpoch.get(signalEpoch + 5 * 60000);
          const exitIndex = indexByEpoch.get(signalEpoch + holdMinutes * 60000);
          if (!(currentAtr > 0)
            || ![entryIndex, exitIndex].every(Number.isInteger)
            || (Number.isFinite(spreadPrice) && (spreadPoints > 60 || spreadPrice / currentAtr > 0.25))) continue;
          const entry = number(candles[entryIndex].open);
          const exit = number(candles[exitIndex].close);
          if (![entry, exit].every(Number.isFinite)) continue;
          values[windowName].push((tradeDirection * (exit - entry) - ROUND_TRIP_COST) / currentAtr);
        }
        const summaries = Object.fromEntries(Object.entries(values).map(([key, result]) => [key, summarize(result)]));
        const folds = [summaries.fold1, summaries.fold2, summaries.fold3];
        candidates.push({
          id: `buy_${signalHour}55_hold${holdMinutes}_${regime}`,
          parameters: { signalHour, signalMinute: 55, holdMinutes, regime, emaFastPeriod: 288, emaSlowPeriod: 576 },
          ...summaries,
          positiveFolds: folds.filter((summary) => summary.netAtr > 0 && summary.profitFactor > 1).length,
          minFoldProfitFactor: Math.min(...folds.map((summary) => summary.profitFactor || 0)),
          maxFoldConsecutiveLosses: Math.max(...folds.map((summary) => summary.maxConsecutiveLosses)),
        });
      }
    }
  }
  const eligible = candidates
    .filter((candidate) => candidate.training.trades >= 150 && candidate.training.profitFactor >= 1.3)
    .sort((left, right) => right.positiveFolds - left.positiveFolds
      || right.minFoldProfitFactor - left.minFoldProfitFactor
      || right.training.profitFactor - left.training.profitFactor);
  const report = {
    generatedAt: new Date().toISOString(),
    purpose: 'Development-only bullish-regime overnight carry diagnostic; final 20% untouched',
    windows: Object.fromEntries(Object.entries(WINDOWS).map(([key, value]) => [key, value.map((epoch) => new Date(epoch).toISOString())])),
    assumptions: { atrPeriod: ATR_PERIOD, roundTripCost: ROUND_TRIP_COST, direction: 'regime-dependent', exit: 'fixed close' },
    candidateCount: candidates.length,
    eligibleCount: eligible.length,
    top: eligible.slice(0, 40),
    symmetric: candidates.filter((candidate) => candidate.parameters.regime.startsWith('symmetric')),
  };
  fs.writeFileSync(OUTPUT_PATH, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));
}

main();
