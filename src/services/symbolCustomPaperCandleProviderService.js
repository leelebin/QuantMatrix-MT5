const mt5Service = require('./mt5Service');
const { sourceEpochFields } = require('../utils/candleTimeLineage');
const { getTimeframeDurationMs } = require('../utils/timeframe');

const DEFAULT_PAPER_CANDLE_LIMIT = 500;
const LATEST_CLOSED_CANDLE_POSITION = 1;

const connectPromises = new Map();

function normalizeScope(scope) {
  return String(scope || 'paper').trim().toLowerCase() === 'live' ? 'live' : 'paper';
}

function resolveMt5Service(scope = 'paper') {
  const normalizedScope = normalizeScope(scope);
  if (typeof mt5Service.getScopedService === 'function') {
    return mt5Service.getScopedService(normalizedScope);
  }
  return mt5Service[normalizedScope] || mt5Service;
}

function normalizeLimit(limit) {
  const parsed = Number(limit || process.env.SYMBOL_CUSTOM_PAPER_CANDLE_LIMIT);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : DEFAULT_PAPER_CANDLE_LIMIT;
}

function resolvePaperTimeframes(timeframes = {}) {
  const entry = timeframes.entryTimeframe || timeframes.setupTimeframe || '5m';
  const setup = timeframes.setupTimeframe || entry;
  const higher = timeframes.higherTimeframe || setup;
  return { setup, entry, higher };
}

function resolveCandleVolume(candle = {}) {
  const realVolume = Number(candle.volume ?? candle.real_volume);
  if (Number.isFinite(realVolume) && realVolume > 0) return realVolume;
  const tickVolume = Number(candle.tickVolume ?? candle.tick_volume);
  if (Number.isFinite(tickVolume) && tickVolume > 0) return tickVolume;
  return Number.isFinite(realVolume) ? realVolume : 0;
}

function normalizeCandle(candle = {}) {
  const tickVolume = Number(candle.tickVolume ?? candle.tick_volume);
  const spread = Number(candle.spread);
  return {
    time: candle.time,
    ...sourceEpochFields(candle.sourceEpoch, candle.sourceEpochUnit),
    open: Number(candle.open),
    high: Number(candle.high),
    low: Number(candle.low),
    close: Number(candle.close),
    volume: resolveCandleVolume(candle),
    ...(Number.isFinite(tickVolume) ? { tickVolume } : {}),
    ...(Number.isFinite(spread) ? { spread } : {}),
  };
}

function isValidCandle(candle = {}) {
  return candle.time
    && Number.isFinite(candle.open)
    && Number.isFinite(candle.high)
    && Number.isFinite(candle.low)
    && Number.isFinite(candle.close);
}

function normalizeCandles(candles = []) {
  if (!Array.isArray(candles)) return [];
  return candles
    .map(normalizeCandle)
    .filter(isValidCandle)
    .sort((left, right) => new Date(left.time).getTime() - new Date(right.time).getTime());
}

function resolveClosedThrough(candles = [], timeframe) {
  const durationMs = getTimeframeDurationMs(timeframe);
  const latest = Array.isArray(candles) ? candles[candles.length - 1] : null;
  const openEpoch = latest?.time ? new Date(latest.time).getTime() : NaN;
  if (!durationMs || !Number.isFinite(openEpoch)) return null;
  return new Date(openEpoch + durationMs).toISOString();
}

function trimCandlesToClosedThrough(candles = [], timeframe, closedThrough) {
  const durationMs = getTimeframeDurationMs(timeframe);
  const cutoffEpoch = closedThrough ? new Date(closedThrough).getTime() : NaN;
  if (!durationMs || !Number.isFinite(cutoffEpoch)) return candles;
  return candles.filter((candle) => {
    const openEpoch = candle?.time ? new Date(candle.time).getTime() : NaN;
    return Number.isFinite(openEpoch) && openEpoch + durationMs <= cutoffEpoch;
  });
}

async function ensureMt5ConnectedForSymbolCustomCandles(scope = 'paper') {
  const normalizedScope = normalizeScope(scope);
  const scopedMt5Service = resolveMt5Service(normalizedScope);
  if (typeof scopedMt5Service.isConnected === 'function' && scopedMt5Service.isConnected()) {
    return;
  }

  if (typeof scopedMt5Service.connect !== 'function') {
    throw new Error(`MT5 candle provider is not available for SymbolCustom ${normalizedScope} runtime`);
  }

  if (!connectPromises.has(normalizedScope)) {
    const promise = scopedMt5Service.connect().finally(() => {
      connectPromises.delete(normalizedScope);
    });
    connectPromises.set(normalizedScope, promise);
  }

  await connectPromises.get(normalizedScope);
}

async function getSymbolCustomCandlesForScope({
  scope = 'paper',
  symbol,
  timeframes,
  limit,
  clock,
} = {}) {
  const normalizedScope = normalizeScope(scope);
  const scopedMt5Service = resolveMt5Service(normalizedScope);
  const normalizedSymbol = String(symbol || '').trim().toUpperCase();
  if (!normalizedSymbol) {
    throw new Error(`Symbol is required for SymbolCustom ${normalizedScope} candles`);
  }

  await ensureMt5ConnectedForSymbolCustomCandles(normalizedScope);

  const resolvedTimeframes = resolvePaperTimeframes(timeframes || {});
  const candleLimit = normalizeLimit(limit);
  const cache = new Map();

  async function fetchByTimeframe(timeframe) {
    const key = `${normalizedSymbol}:${timeframe}`;
    if (!cache.has(key)) {
      cache.set(
        key,
        scopedMt5Service.getCandles(
          normalizedSymbol,
          timeframe,
          null,
          candleLimit,
          null,
          { startPosition: LATEST_CLOSED_CANDLE_POSITION, closedOnly: true }
        )
          .then(normalizeCandles)
      );
    }
    return cache.get(key);
  }

  // Anchor the snapshot to entry first. Setup/higher requests may finish across
  // a timeframe boundary, so anything closing after this entry cutoff is
  // removed from the shared analysis context.
  const rawEntry = await fetchByTimeframe(resolvedTimeframes.entry);
  const closedThrough = resolveClosedThrough(rawEntry, resolvedTimeframes.entry);
  const [rawSetup, rawHigher] = await Promise.all([
    fetchByTimeframe(resolvedTimeframes.setup),
    fetchByTimeframe(resolvedTimeframes.higher),
  ]);
  const entry = trimCandlesToClosedThrough(rawEntry, resolvedTimeframes.entry, closedThrough);
  const setup = trimCandlesToClosedThrough(rawSetup, resolvedTimeframes.setup, closedThrough);
  const higher = trimCandlesToClosedThrough(rawHigher, resolvedTimeframes.higher, closedThrough);
  const clockValue = typeof clock === 'function' ? clock() : new Date();
  const fetchedAtDate = clockValue instanceof Date ? clockValue : new Date(clockValue);
  const fetchedAtUtc = Number.isFinite(fetchedAtDate.getTime())
    ? fetchedAtDate.toISOString()
    : new Date().toISOString();

  return {
    setup,
    entry,
    higher,
    asOf: closedThrough,
    closedThrough,
    fetchedAtUtc,
  };
}

function getSymbolCustomPaperCandles(options = {}) {
  return getSymbolCustomCandlesForScope({ ...options, scope: 'paper' });
}

function getSymbolCustomLiveCandles(options = {}) {
  return getSymbolCustomCandlesForScope({ ...options, scope: 'live' });
}

function ensureMt5ConnectedForSymbolCustomPaperCandles() {
  return ensureMt5ConnectedForSymbolCustomCandles('paper');
}

function ensureMt5ConnectedForSymbolCustomLiveCandles() {
  return ensureMt5ConnectedForSymbolCustomCandles('live');
}

module.exports = {
  DEFAULT_PAPER_CANDLE_LIMIT,
  LATEST_CLOSED_CANDLE_POSITION,
  ensureMt5ConnectedForSymbolCustomCandles,
  ensureMt5ConnectedForSymbolCustomPaperCandles,
  ensureMt5ConnectedForSymbolCustomLiveCandles,
  getSymbolCustomCandlesForScope,
  getSymbolCustomPaperCandles,
  getSymbolCustomLiveCandles,
  normalizeScope,
  resolveMt5Service,
  resolvePaperTimeframes,
  resolveCandleVolume,
  resolveClosedThrough,
  trimCandlesToClosedThrough,
};
