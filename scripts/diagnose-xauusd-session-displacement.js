const fs = require('fs');
const path = require('path');

const CACHE_PATH = path.resolve(
  __dirname,
  '..',
  'reports',
  '_xauusd-m15-squeeze-candle-cache-paper',
  'xauusd-5m-2022-2026.json'
);
const OUTPUT_PATH = path.resolve(__dirname, '..', 'reports', 'xauusd-session-displacement-diagnostic.json');
const FULL_WINDOW = Object.freeze({
  from: '2022-01-03T01:00:00.000Z',
  to: '2026-07-18T00:00:00.000Z',
});
const ATR_PERIOD = 42;
const ROUND_TRIP_COST = 0.254;
const SESSION_PAIRS = Object.freeze([
  { id: 'asia_to_london', anchorHour: 1, anchorMinute: 0, signalHour: 7, signalMinute: 55 },
  { id: 'asia_to_london_noon', anchorHour: 1, anchorMinute: 0, signalHour: 11, signalMinute: 55 },
  { id: 'eu_morning', anchorHour: 6, anchorMinute: 0, signalHour: 11, signalMinute: 55 },
  { id: 'london_to_early_ny', anchorHour: 7, anchorMinute: 0, signalHour: 13, signalMinute: 25 },
  { id: 'london8_to_early_ny', anchorHour: 8, anchorMinute: 0, signalHour: 13, signalMinute: 25 },
  { id: 'london8_to_late_ny', anchorHour: 8, anchorMinute: 0, signalHour: 14, signalMinute: 25 },
  { id: 'london8_to_ny_mid', anchorHour: 8, anchorMinute: 0, signalHour: 15, signalMinute: 55 },
  { id: 'ny_open_impulse', anchorHour: 13, anchorMinute: 30, signalHour: 15, signalMinute: 55 },
  { id: 'ny_open_to_close', anchorHour: 13, anchorMinute: 30, signalHour: 17, signalMinute: 55 },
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

function utcEpoch(date, hour, minute) {
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), hour, minute, 0, 0);
}

function main() {
  const candles = JSON.parse(fs.readFileSync(CACHE_PATH, 'utf8'));
  const epochs = candles.map((candle) => Date.parse(candle.time));
  const indexByEpoch = new Map(epochs.map((value, index) => [value, index]));
  const atr = buildAtr(candles);
  const candidateResults = [];

  for (const pair of SESSION_PAIRS) {
    for (const mode of ['fade', 'continuation']) {
      for (const holdMinutes of [30, 60, 120, 180, 240]) {
        for (const minDisplacementAtr of [0.5, 1, 1.5, 2]) {
          const values = Object.fromEntries(Object.keys(WINDOWS).map((key) => [key, []]));
          const dayCursor = new Date(Date.UTC(2022, 0, 3));
          const finalDay = Date.parse(FULL_WINDOW.to);
          while (dayCursor.getTime() < finalDay) {
            const day = dayCursor.getUTCDay();
            if (day >= 1 && day <= 5) {
              const anchorEpoch = utcEpoch(dayCursor, pair.anchorHour, pair.anchorMinute);
              const signalEpoch = utcEpoch(dayCursor, pair.signalHour, pair.signalMinute);
              const anchorIndex = indexByEpoch.get(anchorEpoch);
              const signalIndex = indexByEpoch.get(signalEpoch);
              const entryIndex = indexByEpoch.get(signalEpoch + 5 * 60000);
              const exitIndex = indexByEpoch.get(signalEpoch + holdMinutes * 60000);
              if ([anchorIndex, signalIndex, entryIndex, exitIndex].every(Number.isInteger)) {
                const currentAtr = atr[signalIndex - 1];
                const anchorOpen = number(candles[anchorIndex].open);
                const signalClose = number(candles[signalIndex].close);
                const displacement = signalClose - anchorOpen;
                const spreadPoints = number(candles[signalIndex].spread);
                const spreadPrice = Number.isFinite(spreadPoints) ? spreadPoints * 0.01 : null;
                if (currentAtr > 0
                  && Number.isFinite(displacement)
                  && Math.abs(displacement) / currentAtr >= minDisplacementAtr
                  && (!Number.isFinite(spreadPrice) || (spreadPoints <= 60 && spreadPrice / currentAtr <= 0.25))) {
                  const tradeDirection = Math.sign(displacement) * (mode === 'fade' ? -1 : 1);
                  const entry = number(candles[entryIndex].open);
                  const exit = number(candles[exitIndex].close);
                  if (tradeDirection && [entry, exit].every(Number.isFinite)) {
                    const result = (tradeDirection * (exit - entry) - ROUND_TRIP_COST) / currentAtr;
                    for (const [windowName, [from, to]] of Object.entries(WINDOWS)) {
                      if (signalEpoch >= from && signalEpoch < to) values[windowName].push(result);
                    }
                  }
                }
              }
            }
            dayCursor.setUTCDate(dayCursor.getUTCDate() + 1);
          }
          const summaries = Object.fromEntries(
            Object.entries(values).map(([key, result]) => [key, summarize(result)])
          );
          const folds = [summaries.fold1, summaries.fold2, summaries.fold3];
          candidateResults.push({
            id: `${pair.id}_${mode}_hold${holdMinutes}_move${minDisplacementAtr}`,
            parameters: { ...pair, mode, holdMinutes, minDisplacementAtr },
            ...summaries,
            positiveFolds: folds.filter((summary) => summary.netAtr > 0 && summary.profitFactor > 1).length,
            minFoldProfitFactor: Math.min(...folds.map((summary) => summary.profitFactor || 0)),
            maxFoldConsecutiveLosses: Math.max(...folds.map((summary) => summary.maxConsecutiveLosses)),
          });
        }
      }
    }
  }

  const eligible = candidateResults
    .filter((candidate) => candidate.training.trades >= 100 && candidate.training.profitFactor >= 1.3)
    .sort((left, right) => (
      right.positiveFolds - left.positiveFolds
      || right.minFoldProfitFactor - left.minFoldProfitFactor
      || right.training.profitFactor - left.training.profitFactor
    ));
  const report = {
    generatedAt: new Date().toISOString(),
    purpose: 'Development-only session displacement diagnostic; final 20% untouched',
    fullWindow: FULL_WINDOW,
    windows: Object.fromEntries(Object.entries(WINDOWS).map(([key, value]) => [key, value.map((epoch) => new Date(epoch).toISOString())])),
    assumptions: { atrPeriod: ATR_PERIOD, roundTripCost: ROUND_TRIP_COST, exit: 'fixed close', protectiveLevels: 'not modeled' },
    candidateCount: candidateResults.length,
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
