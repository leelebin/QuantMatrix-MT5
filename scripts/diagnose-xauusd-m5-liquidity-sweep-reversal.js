const fs = require('fs');
const path = require('path');

const CACHE_PATH = path.resolve(
  __dirname,
  '..',
  'reports',
  '_xauusd-m15-squeeze-candle-cache-paper',
  'xauusd-5m-2022-2026.json'
);
const OUTPUT_PATH = path.resolve(__dirname, '..', 'reports', 'xauusd-m5-liquidity-sweep-reversal-diagnostic.json');
const FULL_WINDOW = Object.freeze({
  from: '2022-01-03T01:00:00.000Z',
  to: '2026-07-18T00:00:00.000Z',
});
const ATR_PERIOD = 42;
const ROUND_TRIP_COST = 0.254;
const SESSIONS = Object.freeze([
  { id: 'active', startHour: 7, endHour: 20 },
  { id: 'london', startHour: 7, endHour: 13 },
  { id: 'new_york', startHour: 13, endHour: 20 },
]);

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

function inSession(epoch, session) {
  const hour = new Date(epoch).getUTCHours();
  return hour >= session.startHour && hour < session.endHour;
}

function main() {
  const candles = JSON.parse(fs.readFileSync(CACHE_PATH, 'utf8'));
  const epochs = candles.map((candle) => Date.parse(candle.time));
  const indexByEpoch = new Map(epochs.map((value, index) => [value, index]));
  const atr = buildAtr(candles);
  const candidates = [];

  for (const session of SESSIONS) {
    for (const lookbackBars of [12, 24, 48]) {
      for (const sweepBufferAtr of [0, 0.05, 0.1]) {
        for (const minRejectionWickAtr of [0, 0.1, 0.25]) {
          for (const holdMinutes of [15, 30, 60, 120]) {
            const values = Object.fromEntries(Object.keys(WINDOWS).map((key) => [key, []]));
            const nextEligible = Object.fromEntries(Object.keys(WINDOWS).map((key) => [key, -Infinity]));
            for (let index = Math.max(ATR_PERIOD + 1, lookbackBars); index < candles.length - 2; index += 1) {
              const signalEpoch = epochs[index];
              if (!inSession(signalEpoch, session)) continue;
              const windowEntry = Object.entries(WINDOWS)
                .find(([, [from, to]]) => signalEpoch >= from && signalEpoch < to);
              if (!windowEntry) continue;
              const [windowName] = windowEntry;
              if (signalEpoch < nextEligible[windowName]) continue;
              const currentAtr = atr[index - 1];
              if (!(currentAtr > 0)) continue;
              const prior = candles.slice(index - lookbackBars, index);
              const priorHigh = Math.max(...prior.map((candle) => number(candle.high)).filter(Number.isFinite));
              const priorLow = Math.min(...prior.map((candle) => number(candle.low)).filter(Number.isFinite));
              const current = candles[index];
              const currentOpen = number(current.open);
              const currentHigh = number(current.high);
              const currentLow = number(current.low);
              const currentClose = number(current.close);
              if (![priorHigh, priorLow, currentOpen, currentHigh, currentLow, currentClose].every(Number.isFinite)) continue;
              const upperWick = currentHigh - Math.max(currentOpen, currentClose);
              const lowerWick = Math.min(currentOpen, currentClose) - currentLow;
              const shortSignal = currentHigh >= priorHigh + currentAtr * sweepBufferAtr
                && currentClose < priorHigh
                && upperWick >= currentAtr * minRejectionWickAtr;
              const longSignal = currentLow <= priorLow - currentAtr * sweepBufferAtr
                && currentClose > priorLow
                && lowerWick >= currentAtr * minRejectionWickAtr;
              if (shortSignal === longSignal) continue;
              const spreadPoints = number(current.spread);
              const spreadPrice = Number.isFinite(spreadPoints) ? spreadPoints * 0.01 : null;
              if (Number.isFinite(spreadPrice) && (spreadPoints > 60 || spreadPrice / currentAtr > 0.25)) continue;
              const entryIndex = indexByEpoch.get(signalEpoch + 5 * 60000);
              const exitIndex = indexByEpoch.get(signalEpoch + holdMinutes * 60000);
              if (![entryIndex, exitIndex].every(Number.isInteger)) continue;
              const entry = number(candles[entryIndex].open);
              const exit = number(candles[exitIndex].close);
              if (![entry, exit].every(Number.isFinite)) continue;
              const tradeDirection = longSignal ? 1 : -1;
              values[windowName].push((tradeDirection * (exit - entry) - ROUND_TRIP_COST) / currentAtr);
              nextEligible[windowName] = signalEpoch + holdMinutes * 60000;
            }
            const summaries = Object.fromEntries(
              Object.entries(values).map(([key, result]) => [key, summarize(result)])
            );
            const folds = [summaries.fold1, summaries.fold2, summaries.fold3];
            candidates.push({
              id: `${session.id}_lookback${lookbackBars}_buffer${sweepBufferAtr}_wick${minRejectionWickAtr}_hold${holdMinutes}`,
              parameters: { ...session, lookbackBars, sweepBufferAtr, minRejectionWickAtr, holdMinutes },
              ...summaries,
              positiveFolds: folds.filter((summary) => summary.netAtr > 0 && summary.profitFactor > 1).length,
              minFoldProfitFactor: Math.min(...folds.map((summary) => summary.profitFactor || 0)),
              maxFoldConsecutiveLosses: Math.max(...folds.map((summary) => summary.maxConsecutiveLosses)),
            });
          }
        }
      }
    }
  }

  const eligible = candidates
    .filter((candidate) => candidate.training.trades >= 100 && candidate.training.profitFactor >= 1.3)
    .sort((left, right) => (
      right.positiveFolds - left.positiveFolds
      || right.minFoldProfitFactor - left.minFoldProfitFactor
      || right.training.profitFactor - left.training.profitFactor
    ));
  const report = {
    generatedAt: new Date().toISOString(),
    purpose: 'Development-only M5 liquidity-sweep reversal diagnostic; final 20% untouched',
    fullWindow: FULL_WINDOW,
    windows: Object.fromEntries(Object.entries(WINDOWS).map(([key, value]) => [key, value.map((epoch) => new Date(epoch).toISOString())])),
    assumptions: { atrPeriod: ATR_PERIOD, roundTripCost: ROUND_TRIP_COST, exit: 'fixed close', protectiveLevels: 'not modeled', overlap: 'one trade per holding window' },
    candidateCount: candidates.length,
    eligibleCount: eligible.length,
    top: eligible.slice(0, 50),
  };
  fs.writeFileSync(OUTPUT_PATH, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({
    outputPath: OUTPUT_PATH,
    candidateCount: report.candidateCount,
    eligibleCount: report.eligibleCount,
    top: report.top.slice(0, 20),
  }, null, 2));
}

main();
