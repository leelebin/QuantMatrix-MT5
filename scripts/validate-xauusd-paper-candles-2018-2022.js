const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const CACHE_DIR = path.resolve(__dirname, '..', 'reports', '_xauusd-independent-candle-cache-paper-2018-2022');
const MANIFEST_PATH = path.join(CACHE_DIR, 'manifest.json');
const OUTPUT_PATH = path.resolve(__dirname, '..', 'reports', 'xauusd-paper-candles-2018-2022-validation.json');
const DEFINITIONS = Object.freeze({
  '5m': { stepMs: 5 * 60000, file: 'xauusd-5m-2018-2022.json' },
  '15m': { stepMs: 15 * 60000, file: 'xauusd-15m-2018-2022.json' },
});

function hashFile(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function hashCandles(candles) {
  const hash = crypto.createHash('sha256');
  candles.forEach((candle) => {
    hash.update(`${candle.time}|${candle.open}|${candle.high}|${candle.low}|${candle.close}|${candle.tickVolume}|${candle.spread ?? ''}\n`);
  });
  return hash.digest('hex');
}

function percentile(values, fraction) {
  if (!values.length) return null;
  const sorted = [...values].sort((left, right) => left - right);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * fraction)));
  return sorted[index];
}

function validateSeries(candles, stepMs) {
  let invalidOhlc = 0;
  let invalidTime = 0;
  let duplicateTimes = 0;
  let nonAscending = 0;
  let offGrid = 0;
  const gaps = [];
  const spreads = [];
  const seen = new Set();
  let previousEpoch = null;
  candles.forEach((candle) => {
    const epoch = Date.parse(candle.time);
    if (!Number.isFinite(epoch)) invalidTime += 1;
    if (seen.has(epoch)) duplicateTimes += 1;
    seen.add(epoch);
    if (Number.isFinite(epoch) && epoch % stepMs !== 0) offGrid += 1;
    if (Number.isFinite(previousEpoch) && Number.isFinite(epoch)) {
      if (epoch <= previousEpoch) nonAscending += 1;
      if (epoch - previousEpoch > stepMs) gaps.push({
        from: new Date(previousEpoch).toISOString(),
        to: new Date(epoch).toISOString(),
        minutes: (epoch - previousEpoch) / 60000,
      });
    }
    previousEpoch = epoch;
    const open = Number(candle.open);
    const high = Number(candle.high);
    const low = Number(candle.low);
    const close = Number(candle.close);
    if (![open, high, low, close].every(Number.isFinite)
      || high < Math.max(open, close, low)
      || low > Math.min(open, close, high)) invalidOhlc += 1;
    const spread = Number(candle.spread);
    if (Number.isFinite(spread)) spreads.push(spread);
  });
  const gapBuckets = gaps.reduce((result, gap) => {
    const key = gap.minutes <= 60 ? 'up_to_60m'
      : gap.minutes <= 8 * 60 ? 'up_to_8h'
        : gap.minutes <= 72 * 60 ? 'up_to_72h'
          : 'over_72h';
    result[key] += 1;
    return result;
  }, { up_to_60m: 0, up_to_8h: 0, up_to_72h: 0, over_72h: 0 });
  const spreadExtremes = spreads.reduce((result, spread) => ({
    min: Math.min(result.min, spread),
    max: Math.max(result.max, spread),
  }), { min: Infinity, max: -Infinity });
  return {
    count: candles.length,
    first: candles[0]?.time || null,
    last: candles.at(-1)?.time || null,
    invalidOhlc,
    invalidTime,
    duplicateTimes,
    nonAscending,
    offGrid,
    gaps: {
      count: gaps.length,
      buckets: gapBuckets,
      maxMinutes: gaps.length ? Math.max(...gaps.map((gap) => gap.minutes)) : 0,
      largest: [...gaps].sort((left, right) => right.minutes - left.minutes).slice(0, 20),
    },
    spreadPoints: {
      observed: spreads.length,
      min: spreads.length ? spreadExtremes.min : null,
      p50: percentile(spreads, 0.5),
      p90: percentile(spreads, 0.9),
      p99: percentile(spreads, 0.99),
      max: spreads.length ? spreadExtremes.max : null,
    },
  };
}

function crossValidate(m5, m15) {
  const m5ByEpoch = new Map(m5.map((candle) => [Date.parse(candle.time), candle]));
  let completeM15 = 0;
  let missingM5Components = 0;
  let ohlcMismatches = 0;
  const mismatchSamples = [];
  m15.forEach((candle) => {
    const epoch = Date.parse(candle.time);
    const components = [0, 5, 10].map((minutes) => m5ByEpoch.get(epoch + minutes * 60000));
    if (components.some((item) => !item)) {
      missingM5Components += 1;
      return;
    }
    completeM15 += 1;
    const aggregate = {
      open: Number(components[0].open),
      high: Math.max(...components.map((item) => Number(item.high))),
      low: Math.min(...components.map((item) => Number(item.low))),
      close: Number(components[2].close),
    };
    const mismatch = Object.entries(aggregate)
      .some(([key, value]) => Math.abs(value - Number(candle[key])) > 1e-8);
    if (mismatch) {
      ohlcMismatches += 1;
      if (mismatchSamples.length < 20) mismatchSamples.push({ time: candle.time, expected: aggregate, actual: { open: candle.open, high: candle.high, low: candle.low, close: candle.close } });
    }
  });
  return { completeM15, missingM5Components, ohlcMismatches, mismatchSamples };
}

function main() {
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const datasets = {};
  const series = {};
  for (const [timeframe, definition] of Object.entries(DEFINITIONS)) {
    const filePath = path.join(CACHE_DIR, definition.file);
    const candles = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const manifestResult = manifest.results.find((result) => result.timeframe === timeframe);
    datasets[timeframe] = candles;
    series[timeframe] = {
      ...validateSeries(candles, definition.stepMs),
      sha256: hashCandles(candles),
      manifestSha256: manifestResult?.sha256 || null,
      hashMatches: hashCandles(candles) === manifestResult?.sha256,
    };
  }
  const crossTimeframe = crossValidate(datasets['5m'], datasets['15m']);
  const checks = {
    manifestSealed: manifest.sealed === true && manifest.readOnly === true && manifest.scope === 'paper',
    noFetchErrors: manifest.results.every((result) => Array.isArray(result.errors) && result.errors.length === 0),
    hashesMatch: Object.values(series).every((result) => result.hashMatches),
    seriesValid: Object.values(series).every((result) => result.invalidOhlc === 0
      && result.invalidTime === 0
      && result.duplicateTimes === 0
      && result.nonAscending === 0
      && result.offGrid === 0),
    completeM15AggregatesMatch: crossTimeframe.ohlcMismatches === 0,
  };
  const report = {
    generatedAt: new Date().toISOString(),
    status: Object.values(checks).every(Boolean) ? 'valid' : 'invalid',
    scriptSha256: hashFile(__filename),
    manifestSha256: hashFile(MANIFEST_PATH),
    checks,
    series,
    crossTimeframe,
  };
  fs.writeFileSync(OUTPUT_PATH, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({ outputPath: OUTPUT_PATH, status: report.status, checks, series, crossTimeframe }, null, 2));
  if (report.status !== 'valid') process.exitCode = 1;
}

main();
