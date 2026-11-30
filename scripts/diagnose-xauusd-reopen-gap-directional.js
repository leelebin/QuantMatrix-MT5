const fs = require('fs');
const path = require('path');

const CACHE_PATH = path.resolve(
  __dirname,
  '..',
  'reports',
  '_xauusd-m15-squeeze-candle-cache-paper',
  'xauusd-5m-2022-2026.json'
);
const OUTPUT_PATH = path.resolve(
  __dirname,
  '..',
  'reports',
  'xauusd-reopen-gap-directional-diagnostic.json'
);
const FULL_WINDOW = Object.freeze({
  from: '2022-01-03T01:00:00.000Z',
  to: '2026-07-18T00:00:00.000Z',
});
const ATR_PERIOD = 42;
const ROUND_TRIP_COST = 0.254;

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
    if (index > ATR_PERIOD && Number.isFinite(ranges[index - ATR_PERIOD])) {
      rolling -= ranges[index - ATR_PERIOD];
    }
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

function direction(mode, gap) {
  if (mode === 'positive_buy') return gap > 0 ? 1 : 0;
  if (mode === 'signed_continuation') return Math.sign(gap);
  if (mode === 'signed_fade') return -Math.sign(gap);
  return 0;
}

function main() {
  const candles = JSON.parse(fs.readFileSync(CACHE_PATH, 'utf8'));
  const epochs = candles.map((candle) => Date.parse(candle.time));
  const indexByEpoch = new Map(epochs.map((value, index) => [value, index]));
  const atr = buildAtr(candles);
  const reopenIndexes = [];
  for (let index = 1; index < candles.length; index += 1) {
    const date = new Date(epochs[index]);
    if (date.getUTCHours() === 1 && date.getUTCMinutes() === 0) reopenIndexes.push(index);
  }

  const weekdaySets = [
    { id: 'all', days: [1, 2, 3, 4, 5] },
    { id: 'mon_wed', days: [1, 2, 3] },
    { id: 'tue_fri', days: [2, 3, 4, 5] },
    { id: 'thu_fri', days: [4, 5] },
  ];
  const candidates = [];
  for (const weekdays of weekdaySets) {
    for (const mode of ['positive_buy', 'signed_continuation', 'signed_fade']) {
      for (const confirmationMinute of [5, 10, 15]) {
        for (const holdMinutes of [60, 120, 180, 240, 300, 360]) {
          for (const minGapAtr of [0, 0.02, 0.05, 0.1]) {
            const values = Object.fromEntries(Object.keys(WINDOWS).map((key) => [key, []]));
            for (const reopenIndex of reopenIndexes) {
              const reopenEpoch = epochs[reopenIndex];
              const date = new Date(reopenEpoch);
              if (!weekdays.days.includes(date.getUTCDay())) continue;
              const currentAtr = atr[reopenIndex - 1];
              const gap = number(candles[reopenIndex].open) - number(candles[reopenIndex - 1].close);
              if (!(currentAtr > 0) || !Number.isFinite(gap) || Math.abs(gap) / currentAtr < minGapAtr) continue;
              const tradeDirection = direction(mode, gap);
              if (!tradeDirection) continue;
              const signalIndex = indexByEpoch.get(reopenEpoch + confirmationMinute * 60000);
              const entryIndex = indexByEpoch.get(reopenEpoch + (confirmationMinute + 5) * 60000);
              const exitIndex = indexByEpoch.get(reopenEpoch + (confirmationMinute + 5 + holdMinutes - 5) * 60000);
              if (![signalIndex, entryIndex, exitIndex].every(Number.isInteger)) continue;
              const spreadPoints = number(candles[signalIndex].spread);
              const spreadPrice = Number.isFinite(spreadPoints) ? spreadPoints * 0.01 : null;
              if (Number.isFinite(spreadPrice) && (spreadPoints > 60 || spreadPrice / currentAtr > 0.25)) continue;
              const entry = number(candles[entryIndex].open);
              const exit = number(candles[exitIndex].close);
              if (![entry, exit].every(Number.isFinite)) continue;
              const result = (tradeDirection * (exit - entry) - ROUND_TRIP_COST) / currentAtr;
              for (const [windowName, [from, to]] of Object.entries(WINDOWS)) {
                if (reopenEpoch >= from && reopenEpoch < to) values[windowName].push(result);
              }
            }
            const summaries = Object.fromEntries(
              Object.entries(values).map(([key, result]) => [key, summarize(result)])
            );
            const folds = [summaries.fold1, summaries.fold2, summaries.fold3];
            candidates.push({
              id: `${weekdays.id}_${mode}_confirm${confirmationMinute}_hold${holdMinutes}_gap${minGapAtr}`,
              parameters: { weekdays: weekdays.days, mode, confirmationMinute, holdMinutes, minGapAtr },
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
    purpose: 'Development-only directional reopen-gap diagnostic; final 20% untouched',
    fullWindow: FULL_WINDOW,
    windows: Object.fromEntries(Object.entries(WINDOWS).map(([key, value]) => [key, value.map((epoch) => new Date(epoch).toISOString())])),
    assumptions: { atrPeriod: ATR_PERIOD, roundTripCost: ROUND_TRIP_COST, exit: 'fixed close', protectiveLevels: 'not modeled' },
    candidateCount: candidates.length,
    eligibleCount: eligible.length,
    top: eligible.slice(0, 40),
  };
  fs.writeFileSync(OUTPUT_PATH, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify(report, null, 2));
}

main();
