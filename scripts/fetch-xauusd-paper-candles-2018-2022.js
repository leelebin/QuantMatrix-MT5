const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const mt5RootService = require('../src/services/mt5Service');

const SYMBOL = 'XAUUSD';
const SCOPE = 'paper';
const START = new Date('2018-01-01T00:00:00.000Z');
const END = new Date('2022-01-03T01:00:00.000Z');
const CHUNK_DAYS = 120;
const LIMIT = 100000;
const TIMEFRAMES = Object.freeze(['5m', '15m']);
const OUTPUT_DIR = path.resolve(__dirname, '..', 'reports', '_xauusd-independent-candle-cache-paper-2018-2022');
const MANIFEST_PATH = path.join(OUTPUT_DIR, 'manifest.json');

function addDays(date, days) {
  return new Date(date.getTime() + days * 86400000);
}

function normalizeCandle(candle = {}) {
  const time = new Date(candle.time || candle.datetime || candle.timestamp).toISOString();
  const tickVolume = Number(candle.tickVolume ?? candle.tick_volume ?? candle.volume);
  const volume = Number(candle.volume ?? candle.real_volume);
  return {
    time,
    open: Number(candle.open),
    high: Number(candle.high),
    low: Number(candle.low),
    close: Number(candle.close),
    tickVolume: Number.isFinite(tickVolume) ? tickVolume : 0,
    volume: Number.isFinite(volume) ? volume : 0,
    ...(Number.isFinite(Number(candle.spread)) ? { spread: Number(candle.spread) } : {}),
  };
}

function valid(candle) {
  return Number.isFinite(Date.parse(candle.time))
    && [candle.open, candle.high, candle.low, candle.close].every(Number.isFinite)
    && candle.high >= candle.low;
}

function merge(existing = [], incoming = []) {
  const candles = new Map();
  [...existing, ...incoming].forEach((candle) => {
    try {
      const normalized = normalizeCandle(candle);
      if (valid(normalized)) candles.set(normalized.time, normalized);
    } catch (_) {
      // Keep the resumable cache valid when the bridge returns a malformed row.
    }
  });
  return [...candles.values()].sort((left, right) => Date.parse(left.time) - Date.parse(right.time));
}

function hashCandles(candles) {
  const hash = crypto.createHash('sha256');
  candles.forEach((candle) => {
    hash.update(`${candle.time}|${candle.open}|${candle.high}|${candle.low}|${candle.close}|${candle.tickVolume}|${candle.spread ?? ''}\n`);
  });
  return hash.digest('hex');
}

function outputPath(timeframe) {
  return path.join(OUTPUT_DIR, `xauusd-${timeframe}-2018-2022.json`);
}

async function fetchTimeframe(service, timeframe) {
  const filePath = outputPath(timeframe);
  let candles = fs.existsSync(filePath) ? merge(JSON.parse(fs.readFileSync(filePath, 'utf8')), []) : [];
  const errors = [];
  for (let cursor = new Date(START); cursor < END;) {
    const chunkEnd = new Date(Math.min(addDays(cursor, CHUNK_DAYS).getTime(), END.getTime()));
    process.stdout.write(`[XAU EARLY FETCH] ${timeframe} ${cursor.toISOString()}..${chunkEnd.toISOString()} `);
    try {
      const rows = await service.getCandles(SYMBOL, timeframe, cursor, LIMIT, chunkEnd);
      candles = merge(candles, Array.isArray(rows) ? rows : []);
      fs.writeFileSync(filePath, `${JSON.stringify(candles)}\n`);
      console.log(`received=${Array.isArray(rows) ? rows.length : 0} merged=${candles.length}`);
    } catch (error) {
      errors.push({ from: cursor.toISOString(), to: chunkEnd.toISOString(), message: String(error?.message || error) });
      console.log(`error=${String(error?.message || error)}`);
    }
    cursor = chunkEnd;
  }
  return {
    timeframe,
    filePath,
    count: candles.length,
    first: candles[0]?.time || null,
    last: candles.at(-1)?.time || null,
    sha256: hashCandles(candles),
    errors,
  };
}

async function main() {
  if (fs.existsSync(MANIFEST_PATH)) {
    const existing = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
    if (existing.sealed === true) throw new Error('The early XAUUSD candle snapshot is already sealed');
  }
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  const service = mt5RootService.getScopedService(SCOPE);
  const publicConfig = typeof service.getPublicConnectionConfig === 'function'
    ? service.getPublicConnectionConfig()
    : { scope: SCOPE };
  const results = [];
  let accountMode = null;
  try {
    await service.connect();
    if (typeof service.getAccountInfo === 'function') {
      const accountInfo = await service.getAccountInfo();
      accountMode = typeof service.getAccountModeName === 'function'
        ? service.getAccountModeName(accountInfo)
        : null;
    }
    for (const timeframe of TIMEFRAMES) results.push(await fetchTimeframe(service, timeframe));
  } finally {
    await service.disconnect().catch(() => {});
  }
  const complete = results.every((result) => result.errors.length === 0 && result.count > 0);
  const manifest = {
    generatedAt: new Date().toISOString(),
    readOnly: true,
    sealed: complete,
    scope: SCOPE,
    server: publicConfig.server || null,
    accountMode,
    symbol: SYMBOL,
    requestedRange: { from: START.toISOString(), to: END.toISOString() },
    results,
  };
  fs.writeFileSync(
    MANIFEST_PATH,
    `${JSON.stringify(manifest, null, 2)}\n`,
    fs.existsSync(MANIFEST_PATH) ? undefined : { flag: 'wx' }
  );
  console.log(JSON.stringify({ manifestPath: MANIFEST_PATH, sealed: manifest.sealed, results }, null, 2));
  if (!complete) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
