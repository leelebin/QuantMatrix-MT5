const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const CACHE_DIR = path.resolve(__dirname, '..', 'reports', '_xauusd-independent-candle-cache-paper-2018-2022');
const CACHE_PATH = path.join(CACHE_DIR, 'xauusd-5m-2018-2022.json');
const MANIFEST_PATH = path.join(CACHE_DIR, 'manifest.json');
const OUTPUT_PATH = path.resolve(__dirname, '..', 'reports', 'xauusd-auction-impulse-response-diagnostic.json');
const DEVELOPMENT = Object.freeze({ from: '2018-01-02T09:00:00.000Z', to: '2021-01-04T01:00:00.000Z' });
const SEALED_HOLDOUT = Object.freeze({ from: DEVELOPMENT.to, to: '2022-01-03T01:00:00.000Z' });
const ATR_PERIOD = 42;
const ROUND_TRIP_COST = 0.254;
const EVENTS = Object.freeze([
  { id: 'london_am', timezone: 'Europe/London', signalLocalTime: '10:40' },
  { id: 'london_pm', timezone: 'Europe/London', signalLocalTime: '15:10' },
  { id: 'new_york_0820', timezone: 'America/New_York', signalLocalTime: '08:30' },
]);
const THRESHOLDS = Object.freeze([1, 1.5, 2, 2.5]);
const HOLD_MINUTES = Object.freeze([60, 120, 180, 240]);
const MODES = Object.freeze(['continuation', 'fade']);
const DIRECTIONS = Object.freeze(['both', 'up', 'down']);
const CONFIRMATIONS = Object.freeze(['none', 'rejection_bar']);
const EVENT_FORMATTERS = new Map(EVENTS.map((event) => [event.id, new Intl.DateTimeFormat('en-GB', {
  timeZone: event.timezone,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})]));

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

function localTime(epoch, event) {
  const parts = EVENT_FORMATTERS.get(event.id).formatToParts(new Date(epoch));
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.hour}:${values.minute}`;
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
  for (let index = ATR_PERIOD + 10; index < candles.length; index += 1) {
    const signalEpoch = epochs[index];
    if (signalEpoch < Date.parse(DEVELOPMENT.from) || signalEpoch >= Date.parse(DEVELOPMENT.to)) continue;
    const event = EVENTS.find((item) => localTime(signalEpoch, item) === item.signalLocalTime);
    if (!event) continue;
    const impulseStartIndex = indexByEpoch.get(signalEpoch - 40 * 60000);
    const entryIndex = indexByEpoch.get(signalEpoch + 5 * 60000);
    if (![impulseStartIndex, entryIndex].every(Number.isInteger)) continue;
    const currentAtr = atr[impulseStartIndex - 1];
    const impulseStart = Number(candles[impulseStartIndex].open);
    const impulseEnd = Number(candles[index].close);
    const entry = Number(candles[entryIndex].open);
    const signalOpen = Number(candles[index].open);
    if (!(currentAtr > 0) || ![impulseStart, impulseEnd, entry, signalOpen].every(Number.isFinite)) continue;
    const impulse = impulseEnd - impulseStart;
    if (impulse === 0) continue;
    const outcomes = {};
    for (const holdMinutes of HOLD_MINUTES) {
      const exitIndex = indexByEpoch.get(epochs[entryIndex] + holdMinutes * 60000);
      const exit = Number.isInteger(exitIndex) ? Number(candles[exitIndex].open) : null;
      outcomes[holdMinutes] = Number.isFinite(exit) ? exit - entry : null;
    }
    samples.push({
      eventId: event.id,
      signalTime: candles[index].time,
      window: windowName(signalEpoch),
      direction: impulse > 0 ? 'up' : 'down',
      impulseAtr: Math.abs(impulse) / currentAtr,
      rejectionBar: impulse > 0 ? Number(candles[index].close) < signalOpen : Number(candles[index].close) > signalOpen,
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

function candidateValues(samples, parameters, targetWindow) {
  return samples
    .filter((sample) => sample.window === targetWindow
      && sample.eventId === parameters.eventId
      && sample.impulseAtr >= parameters.minImpulseAtr
      && (parameters.direction === 'both' || sample.direction === parameters.direction)
      && (parameters.confirmation === 'none' || sample.rejectionBar))
    .map((sample) => {
      const move = sample.outcomes[parameters.holdMinutes];
      if (!Number.isFinite(move)) return null;
      const impulseSign = sample.direction === 'up' ? 1 : -1;
      const tradeSign = parameters.mode === 'continuation' ? impulseSign : -impulseSign;
      return (tradeSign * move - ROUND_TRIP_COST) / sample.atr;
    })
    .filter(Number.isFinite);
}

function buildGrid() {
  const candidates = [];
  for (const event of EVENTS) {
    for (const mode of MODES) {
      for (const minImpulseAtr of THRESHOLDS) {
        for (const holdMinutes of HOLD_MINUTES) {
          for (const direction of DIRECTIONS) {
            for (const confirmation of CONFIRMATIONS) {
              candidates.push({ eventId: event.id, mode, minImpulseAtr, holdMinutes, direction, confirmation });
            }
          }
        }
      }
    }
  }
  return candidates;
}

function main() {
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  if (!manifest.sealed || manifest.scope !== 'paper' || manifest.results.some((result) => result.errors.length)) {
    throw new Error('Early paper candle snapshot is not sealed and clean');
  }
  const candles = JSON.parse(fs.readFileSync(CACHE_PATH, 'utf8'));
  const samples = buildSamples(candles);
  const candidates = buildGrid().map((parameters) => {
    const summaries = Object.fromEntries(Object.keys(WINDOWS).map((name) => [name, summarize(candidateValues(samples, parameters, name))]));
    const folds = [summaries.fold1, summaries.fold2, summaries.fold3];
    const aggregateOos = summarize(Object.keys(WINDOWS).slice(1).flatMap((name) => candidateValues(samples, parameters, name)));
    return {
      id: `${parameters.eventId}_${parameters.mode}_i${parameters.minImpulseAtr}_h${parameters.holdMinutes}_${parameters.direction}_${parameters.confirmation}`,
      parameters,
      summaries,
      aggregateOos,
      positiveFolds: folds.filter((summary) => summary.netAtr > 0 && summary.profitFactor > 1).length,
      minFoldProfitFactor: round(Math.min(...folds.map((summary) => Number(summary.profitFactor) || 0))),
      maxFoldConsecutiveLosses: Math.max(...folds.map((summary) => summary.maxConsecutiveLosses)),
    };
  });
  const eligible = candidates.filter((candidate) => candidate.summaries.training.trades >= 80
    && candidate.summaries.training.profitFactor >= 1.25
    && candidate.summaries.training.maxConsecutiveLosses <= 6
    && candidate.positiveFolds === 3
    && candidate.aggregateOos.trades >= 60
    && candidate.aggregateOos.profitFactor >= 1.2
    && candidate.minFoldProfitFactor >= 1.05
    && candidate.maxFoldConsecutiveLosses <= 6)
    .sort((left, right) => right.minFoldProfitFactor - left.minFoldProfitFactor
      || right.aggregateOos.profitFactor - left.aggregateOos.profitFactor
      || right.summaries.training.profitFactor - left.summaries.training.profitFactor);
  const report = {
    generatedAt: new Date().toISOString(),
    purpose: 'Development-only local-auction impulse response diagnostic; calendar 2021 is sealed and never sampled',
    evidenceLevel: 'E2_diagnostic_only',
    liveReady: false,
    dataIdentity: {
      manifestSha256: hashFile(MANIFEST_PATH),
      m5Sha256: manifest.results.find((result) => result.timeframe === '5m')?.sha256,
    },
    development: DEVELOPMENT,
    boundaries: BOUNDARIES,
    windows: WINDOWS,
    sealedHoldout: { ...SEALED_HOLDOUT, status: 'not_sampled_not_opened' },
    assumptions: {
      impulseWindow: 'event - 30 minutes through event + 15 minutes',
      entry: 'next M5 open after the three event bars',
      atrPeriod: ATR_PERIOD,
      roundTripCost: ROUND_TRIP_COST,
      localTimezones: Object.fromEntries(EVENTS.map((event) => [event.id, event.timezone])),
    },
    searchSpace: {
      candidateCount: candidates.length,
      events: EVENTS,
      modes: MODES,
      minImpulseAtr: THRESHOLDS,
      holdMinutes: HOLD_MINUTES,
      directions: DIRECTIONS,
      confirmations: CONFIRMATIONS,
    },
    sampleCounts: Object.fromEntries(EVENTS.map((event) => [event.id, samples.filter((sample) => sample.eventId === event.id).length])),
    eligibleCount: eligible.length,
    topEligible: eligible.slice(0, 60),
    topDevelopment: candidates
      .filter((candidate) => candidate.summaries.training.trades >= 80)
      .sort((left, right) => right.summaries.training.profitFactor - left.summaries.training.profitFactor
        || right.aggregateOos.profitFactor - left.aggregateOos.profitFactor)
      .slice(0, 40),
    bestByEventMode: EVENTS.flatMap((event) => MODES.map((mode) => candidates
      .filter((candidate) => candidate.parameters.eventId === event.id && candidate.parameters.mode === mode)
      .sort((left, right) => right.positiveFolds - left.positiveFolds
        || right.minFoldProfitFactor - left.minFoldProfitFactor
        || right.aggregateOos.profitFactor - left.aggregateOos.profitFactor)[0])),
  };
  fs.writeFileSync(OUTPUT_PATH, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({ outputPath: OUTPUT_PATH, sampleCounts: report.sampleCounts, candidateCount: candidates.length, eligibleCount: eligible.length, topEligible: eligible.slice(0, 12) }, null, 2));
}

main();
