const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const CACHE_DIR = path.resolve(__dirname, '..', 'reports', '_xauusd-independent-candle-cache-paper-2018-2022');
const CACHE_PATH = path.join(CACHE_DIR, 'xauusd-5m-2018-2022.json');
const MANIFEST_PATH = path.join(CACHE_DIR, 'manifest.json');
const OUTPUT_PATH = path.resolve(__dirname, '..', 'reports', 'xauusd-weekend-gap-response-diagnostic.json');
const DEVELOPMENT = Object.freeze({ from: '2018-01-02T09:00:00.000Z', to: '2021-01-04T01:00:00.000Z' });
const SEALED_HOLDOUT = Object.freeze({ from: DEVELOPMENT.to, to: '2022-01-03T01:00:00.000Z' });
const ATR_PERIOD = 42;
const LONG_TREND_BARS = 20 * 276;
const ROUND_TRIP_COST = 0.254;
const MIN_GAP_ATR = Object.freeze([0, 0.5, 1, 1.5]);
const HOLD_MINUTES = Object.freeze([60, 180, 360, 720, 1440]);
const MODES = Object.freeze(['fade', 'continuation', 'twenty_day_trend']);
const DIRECTIONS = Object.freeze(['both', 'up', 'down']);
const CONFIRMATIONS = Object.freeze(['none', 'first_bar_rejection']);

function hashFile(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function round(value, digits = 6) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Number(parsed.toFixed(digits)) : null;
}

function boundary(fraction) {
  const start = Date.parse(DEVELOPMENT.from);
  return new Date(start + (Date.parse(DEVELOPMENT.to) - start) * fraction).toISOString();
}

const BOUNDARIES = Object.freeze({ p50: boundary(0.5), p66: boundary(2 / 3), p83: boundary(5 / 6) });
const WINDOWS = Object.freeze({
  training: { from: DEVELOPMENT.from, to: BOUNDARIES.p50 },
  fold1: { from: BOUNDARIES.p50, to: BOUNDARIES.p66 },
  fold2: { from: BOUNDARIES.p66, to: BOUNDARIES.p83 },
  fold3: { from: BOUNDARIES.p83, to: DEVELOPMENT.to },
});

function trueRange(current, previous) {
  const high = Number(current?.high);
  const low = Number(current?.low);
  const previousClose = Number(previous?.close);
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

function windowName(epoch) {
  return Object.entries(WINDOWS)
    .find(([, window]) => epoch >= Date.parse(window.from) && epoch < Date.parse(window.to))?.[0] || null;
}

function buildSamples(candles) {
  const epochs = candles.map((candle) => Date.parse(candle.time));
  const indexByEpoch = new Map(epochs.map((epoch, index) => [epoch, index]));
  const atr = buildAtr(candles);
  const samples = [];
  for (let index = LONG_TREND_BARS; index < candles.length - 1; index += 1) {
    const epoch = epochs[index];
    if (epoch < Date.parse(DEVELOPMENT.from) || epoch >= Date.parse(DEVELOPMENT.to)) continue;
    const previousEpoch = epochs[index - 1];
    const gapMinutes = (epoch - previousEpoch) / 60000;
    if (new Date(epoch).getUTCDay() !== 1 || gapMinutes < 24 * 60 || gapMinutes > 96 * 60) continue;
    const entryIndex = indexByEpoch.get(epoch + 5 * 60000);
    const currentAtr = atr[index - 1];
    const previousClose = Number(candles[index - 1].close);
    const reopenPrice = Number(candles[index].open);
    const firstBarClose = Number(candles[index].close);
    const entry = Number.isInteger(entryIndex) ? Number(candles[entryIndex].open) : null;
    if (!(currentAtr > 0) || ![previousClose, reopenPrice, firstBarClose, entry].every(Number.isFinite)) continue;
    const gap = reopenPrice - previousClose;
    if (gap === 0) continue;
    const trendReference = Number(candles[index - LONG_TREND_BARS].close);
    if (!Number.isFinite(trendReference) || trendReference === previousClose) continue;
    const outcomes = {};
    for (const holdMinutes of HOLD_MINUTES) {
      const exitIndex = indexByEpoch.get(epochs[entryIndex] + holdMinutes * 60000);
      const exit = Number.isInteger(exitIndex) ? Number(candles[exitIndex].open) : null;
      outcomes[holdMinutes] = Number.isFinite(exit) ? exit - entry : null;
    }
    samples.push({
      signalTime: candles[index].time,
      window: windowName(epoch),
      direction: gap > 0 ? 'up' : 'down',
      trendDirection: previousClose > trendReference ? 'up' : 'down',
      gapAtr: Math.abs(gap) / currentAtr,
      firstBarRejection: gap > 0 ? firstBarClose < reopenPrice : firstBarClose > reopenPrice,
      atr: currentAtr,
      outcomes,
    });
  }
  return samples;
}

function summarize(values) {
  let grossWin = 0;
  let grossLoss = 0;
  let wins = 0;
  let currentLosses = 0;
  let maxConsecutiveLosses = 0;
  values.forEach((value) => {
    if (value > 0) {
      grossWin += value;
      wins += 1;
      currentLosses = 0;
    } else if (value < 0) {
      grossLoss += Math.abs(value);
      currentLosses += 1;
      maxConsecutiveLosses = Math.max(maxConsecutiveLosses, currentLosses);
    }
  });
  return {
    trades: values.length,
    wins,
    winRate: values.length ? round(wins / values.length) : null,
    profitFactor: grossLoss > 0 ? round(grossWin / grossLoss) : null,
    netAtr: round(grossWin - grossLoss),
    maxConsecutiveLosses,
  };
}

function valuesFor(samples, parameters, targetWindow) {
  return samples
    .filter((sample) => sample.window === targetWindow
      && sample.gapAtr >= parameters.minGapAtr
      && (parameters.direction === 'both' || sample.direction === parameters.direction)
      && (parameters.confirmation === 'none' || sample.firstBarRejection))
    .map((sample) => {
      const move = sample.outcomes[parameters.holdMinutes];
      if (!Number.isFinite(move)) return null;
      const gapSign = sample.direction === 'up' ? 1 : -1;
      const tradeSign = parameters.mode === 'continuation'
        ? gapSign
        : parameters.mode === 'fade'
          ? -gapSign
          : sample.trendDirection === 'up' ? 1 : -1;
      return (tradeSign * move - ROUND_TRIP_COST) / sample.atr;
    })
    .filter(Number.isFinite);
}

function buildGrid() {
  const result = [];
  for (const mode of MODES) {
    for (const minGapAtr of MIN_GAP_ATR) {
      for (const holdMinutes of HOLD_MINUTES) {
        for (const direction of DIRECTIONS) {
          for (const confirmation of CONFIRMATIONS) result.push({ mode, minGapAtr, holdMinutes, direction, confirmation });
        }
      }
    }
  }
  return result;
}

function main() {
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  if (!manifest.sealed || manifest.scope !== 'paper' || manifest.results.some((result) => result.errors.length)) {
    throw new Error('Early paper candle snapshot is not sealed and clean');
  }
  const candles = JSON.parse(fs.readFileSync(CACHE_PATH, 'utf8'));
  const samples = buildSamples(candles);
  const candidates = buildGrid().map((parameters) => {
    const summaries = Object.fromEntries(Object.keys(WINDOWS).map((name) => [name, summarize(valuesFor(samples, parameters, name))]));
    const folds = [summaries.fold1, summaries.fold2, summaries.fold3];
    const aggregateOos = summarize(['fold1', 'fold2', 'fold3'].flatMap((name) => valuesFor(samples, parameters, name)));
    return {
      id: `${parameters.mode}_g${parameters.minGapAtr}_h${parameters.holdMinutes}_${parameters.direction}_${parameters.confirmation}`,
      parameters,
      summaries,
      aggregateOos,
      positiveFolds: folds.filter((summary) => summary.netAtr > 0 && summary.profitFactor > 1).length,
      minFoldProfitFactor: round(Math.min(...folds.map((summary) => Number(summary.profitFactor) || 0))),
      maxFoldConsecutiveLosses: Math.max(...folds.map((summary) => summary.maxConsecutiveLosses)),
    };
  });
  const eligible = candidates.filter((candidate) => candidate.summaries.training.trades >= 50
    && candidate.summaries.training.profitFactor >= 1.3
    && candidate.summaries.training.maxConsecutiveLosses <= 4
    && candidate.positiveFolds === 3
    && candidate.aggregateOos.trades >= 35
    && candidate.aggregateOos.profitFactor >= 1.2
    && candidate.minFoldProfitFactor >= 1.05
    && candidate.maxFoldConsecutiveLosses <= 4)
    .sort((left, right) => right.minFoldProfitFactor - left.minFoldProfitFactor
      || right.aggregateOos.profitFactor - left.aggregateOos.profitFactor
      || right.summaries.training.profitFactor - left.summaries.training.profitFactor);
  const topDevelopment = candidates
    .filter((candidate) => candidate.summaries.training.trades >= 50)
    .sort((left, right) => right.summaries.training.profitFactor - left.summaries.training.profitFactor
      || right.positiveFolds - left.positiveFolds)
    .slice(0, 40);
  const report = {
    generatedAt: new Date().toISOString(),
    purpose: 'Development-only weekly-reopen gap response diagnostic; calendar 2021 is sealed and never sampled',
    evidenceLevel: 'E2_diagnostic_only',
    liveReady: false,
    dataIdentity: { manifestSha256: hashFile(MANIFEST_PATH), m5Sha256: manifest.results.find((result) => result.timeframe === '5m')?.sha256 },
    development: DEVELOPMENT,
    boundaries: BOUNDARIES,
    windows: WINDOWS,
    sealedHoldout: { ...SEALED_HOLDOUT, status: 'not_sampled_not_opened' },
    assumptions: {
      weeklyReopen: 'Monday first M5 bar after a 24-96 hour quote gap',
      entry: 'next M5 open after the first reopen bar',
      atrPeriod: ATR_PERIOD,
      longTrendBars: LONG_TREND_BARS,
      roundTripCost: ROUND_TRIP_COST,
    },
    searchSpace: { candidateCount: candidates.length, modes: MODES, minGapAtr: MIN_GAP_ATR, holdMinutes: HOLD_MINUTES, directions: DIRECTIONS, confirmations: CONFIRMATIONS },
    sampleCount: samples.length,
    sampleCountsByWindow: Object.fromEntries(Object.keys(WINDOWS).map((name) => [name, samples.filter((sample) => sample.window === name).length])),
    eligibleCount: eligible.length,
    topEligible: eligible.slice(0, 60),
    topDevelopment,
  };
  fs.writeFileSync(OUTPUT_PATH, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({ outputPath: OUTPUT_PATH, sampleCount: samples.length, sampleCountsByWindow: report.sampleCountsByWindow, candidateCount: candidates.length, eligibleCount: eligible.length, topEligible: eligible.slice(0, 12), topDevelopment: topDevelopment.slice(0, 12) }, null, 2));
}

main();
