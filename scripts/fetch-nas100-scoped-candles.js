const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.resolve(process.cwd(), '.env') });
const mt5RootService = require('../src/services/mt5Service');

const ALLOWED_SCOPES = new Set(['paper', 'live']);
const DEFAULT_TIMEFRAMES = ['5m', '15m', '1h'];
const DEFAULT_START = '2024-01-01T00:00:00.000Z';
const DEFAULT_END = '2026-06-24T00:00:00.000Z';
const DEFAULT_CHUNK_DAYS = 60;
const DEFAULT_LIMIT = 100000;

function readArg(argv, name) {
  const prefix = `--${name}=`;
  const value = argv.find((entry) => entry.startsWith(prefix));
  return value ? value.slice(prefix.length) : null;
}

function normalizeScope(value) {
  const scope = String(value || '').trim().toLowerCase();
  if (!ALLOWED_SCOPES.has(scope)) {
    throw new Error('A scoped read-only MT5 source is required: --scope=paper or --scope=live');
  }
  return scope;
}

function normalizeDate(value, label) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error(`Invalid ${label}: ${value}`);
  return date;
}

function normalizeCandle(candle = {}) {
  const time = new Date(candle.time || candle.datetime || candle.timestamp).toISOString();
  const realVolume = Number(candle.volume ?? candle.real_volume);
  const tickVolume = Number(candle.tickVolume ?? candle.tick_volume);
  const volume = Number.isFinite(realVolume) && realVolume > 0
    ? realVolume
    : (Number.isFinite(tickVolume) && tickVolume > 0 ? tickVolume : 0);
  return {
    time,
    open: Number(candle.open),
    high: Number(candle.high),
    low: Number(candle.low),
    close: Number(candle.close),
    volume,
    ...(Number.isFinite(Number(candle.spread)) ? { spread: Number(candle.spread) } : {}),
  };
}

function isValidCandle(candle = {}) {
  return Number.isFinite(Date.parse(candle.time))
    && Number.isFinite(candle.open)
    && Number.isFinite(candle.high)
    && Number.isFinite(candle.low)
    && Number.isFinite(candle.close)
    && candle.high >= candle.low;
}

function mergeCandles(existing = [], incoming = []) {
  const merged = new Map();
  for (const candle of [...existing, ...incoming]) {
    try {
      const normalized = normalizeCandle(candle);
      if (isValidCandle(normalized)) merged.set(normalized.time, normalized);
    } catch (_) {
      // Invalid rows are ignored; source files are never modified in place.
    }
  }
  return [...merged.values()].sort((left, right) => Date.parse(left.time) - Date.parse(right.time));
}

function addDays(date, days) {
  return new Date(date.getTime() + days * 86400000);
}

function cacheFileFor(outDir, timeframe) {
  return path.join(outDir, `nas100-${timeframe}-2022-2026.json`);
}

async function fetchTimeframe({ service, timeframe, start, end, chunkDays, limit, outDir }) {
  const outputPath = cacheFileFor(outDir, timeframe);
  let candles = [];
  if (fs.existsSync(outputPath)) {
    candles = mergeCandles(JSON.parse(fs.readFileSync(outputPath, 'utf8')), []);
  }

  const errors = [];
  let cursor = new Date(start);
  while (cursor < end) {
    const chunkEnd = new Date(Math.min(addDays(cursor, chunkDays).getTime(), end.getTime()));
    process.stdout.write(
      `[NAS100 scoped fetch] ${timeframe} ${cursor.toISOString()}..${chunkEnd.toISOString()} `
    );
    try {
      const rows = await service.getCandles('NAS100', timeframe, cursor, limit, chunkEnd);
      candles = mergeCandles(candles, rows);
      console.log(`received=${Array.isArray(rows) ? rows.length : 0} merged=${candles.length}`);
    } catch (error) {
      errors.push({
        start: cursor.toISOString(),
        end: chunkEnd.toISOString(),
        message: String(error?.message || error),
      });
      console.log(`no-data/error=${String(error?.message || error)}`);
    }
    cursor = chunkEnd;
  }

  if (candles.length > 0) {
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(outputPath, `${JSON.stringify(candles)}\n`);
  }

  return {
    timeframe,
    outputPath,
    count: candles.length,
    first: candles[0]?.time || null,
    last: candles.at(-1)?.time || null,
    errors,
  };
}

async function main(argv = process.argv.slice(2)) {
  const scope = normalizeScope(readArg(argv, 'scope') || process.env.NAS100_MT5_SCOPE);
  const start = normalizeDate(readArg(argv, 'start') || process.env.NAS100_FETCH_START || DEFAULT_START, 'start');
  const end = normalizeDate(readArg(argv, 'end') || process.env.NAS100_FETCH_END || DEFAULT_END, 'end');
  if (end <= start) throw new Error('end must be after start');

  const chunkDays = Math.max(1, Number(readArg(argv, 'chunk-days') || process.env.NAS100_FETCH_CHUNK_DAYS) || DEFAULT_CHUNK_DAYS);
  const limit = Math.max(1, Number(readArg(argv, 'limit') || process.env.NAS100_FETCH_LIMIT) || DEFAULT_LIMIT);
  const timeframes = String(readArg(argv, 'timeframes') || process.env.NAS100_FETCH_TIMEFRAMES || DEFAULT_TIMEFRAMES.join(','))
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  const outDir = path.resolve(
    readArg(argv, 'out-dir')
      || process.env.NAS100_CANDLE_CACHE_DIR
      || path.join(process.cwd(), 'reports', `_nas100-candle-cache-${scope}`)
  );

  const service = mt5RootService.getScopedService(scope);
  const publicConfig = typeof service.getPublicConnectionConfig === 'function'
    ? service.getPublicConnectionConfig()
    : { scope };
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
    for (const timeframe of timeframes) {
      results.push(await fetchTimeframe({
        service,
        timeframe,
        start,
        end,
        chunkDays,
        limit,
        outDir,
      }));
    }
  } finally {
    await service.disconnect().catch(() => {});
  }

  fs.mkdirSync(outDir, { recursive: true });
  const manifest = {
    generatedAt: new Date().toISOString(),
    readOnly: true,
    scope,
    server: publicConfig.server || null,
    accountMode,
    requestedRange: { start: start.toISOString(), end: end.toISOString() },
    chunkDays,
    limit,
    results,
  };
  const manifestPath = path.join(outDir, 'source-manifest.json');
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(JSON.stringify({ manifestPath, ...manifest }, null, 2));
  return manifest;
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.stack || error.message);
    process.exit(1);
  });
}

module.exports = {
  ALLOWED_SCOPES,
  cacheFileFor,
  fetchTimeframe,
  isValidCandle,
  main,
  mergeCandles,
  normalizeCandle,
  normalizeScope,
};
