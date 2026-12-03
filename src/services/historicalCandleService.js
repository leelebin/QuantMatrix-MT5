const mt5Service = require('./mt5Service');
const candleStore = require('./historicalCandleStore');
const dataQualityService = require('./backtestDataQualityService');
const researchIoQueueService = require('./researchIoQueueService');
const {
  estimateFetchLimit,
  filterCandlesByRange,
  getTimeframeMs,
} = require('../utils/candleRange');

const IS_TEST_ENV = process.env.NODE_ENV === 'test'
  || typeof process.env.JEST_WORKER_ID !== 'undefined';

let mt5ConnectPromise = null;
const inFlightWindows = new Map();
const INTERNAL_GAP_RETRY_COOLDOWN_MS = 12 * 60 * 60 * 1000;
const MAX_INTERNAL_GAP_REPAIRS = 20;
const DEFAULT_TAIL_REFRESH_BARS = 3;
const CLOSED_ONLY_FINALITY = Object.freeze({
  contract: 'mt5_closed_bars_v1',
  closedOnly: true,
  coveragePolicy: 'last_closed_bar_end',
});

function shouldBypassCache(options = {}) {
  if (options.bypassCache === true) return true;
  if (options.storeDir) return false;
  return IS_TEST_ENV && process.env.HISTORICAL_CANDLE_CACHE_TEST_ENABLED !== 'true';
}

async function ensureMt5Connected() {
  if (typeof mt5Service.isConnected === 'function' && mt5Service.isConnected()) {
    return;
  }
  if (typeof mt5Service.connect !== 'function') {
    return;
  }
  if (!mt5ConnectPromise) {
    mt5ConnectPromise = Promise.resolve().then(() => mt5Service.connect())
      .catch(cause => {
        throw Object.assign(new Error('MT5 connection required for missing or unverified historical candles', { cause }),
          { code: 'MT5_HISTORICAL_DATA_UNAVAILABLE', statusCode: 503 });
      })
      .finally(() => {
        mt5ConnectPromise = null;
      });
  }
  await mt5ConnectPromise;
}

function attachDiagnostics(candles, diagnostics) {
  if (Array.isArray(candles)) {
    Object.defineProperty(candles, 'cacheDiagnostics', {
      value: diagnostics,
      enumerable: false,
      configurable: true,
    });
  }
  return candles;
}

function getCandleTimeMs(candle = {}) {
  const raw = candle.time || candle.timestamp || candle.date || candle.datetime;
  const ms = raw instanceof Date ? raw.getTime() : new Date(raw).getTime();
  return Number.isFinite(ms) ? ms : null;
}

function getFetchedCoverageRange(fetched = [], requestedFrom, requestedTo, timeframe) {
  const times = (Array.isArray(fetched) ? fetched : [])
    .map(getCandleTimeMs)
    .filter((value) => value != null)
    .sort((left, right) => left - right);
  if (!times.length) return null;

  const timeframeMs = Math.max(1, getTimeframeMs(timeframe));
  const coveredToMs = Math.min(requestedTo.getTime(), times[times.length - 1] + timeframeMs);
  return {
    from: requestedFrom,
    to: new Date(coveredToMs),
  };
}

function getCandlesDataExtent(candles = [], timeframe, requestedTo = null) {
  const times = (Array.isArray(candles) ? candles : [])
    .map(getCandleTimeMs)
    .filter((value) => value != null)
    .sort((left, right) => left - right);
  if (!times.length) return null;

  const timeframeMs = Math.max(1, getTimeframeMs(timeframe));
  const requestedToMs = requestedTo instanceof Date && Number.isFinite(requestedTo.getTime())
    ? requestedTo.getTime()
    : null;
  const rawToMs = times[times.length - 1] + timeframeMs;
  const toMs = requestedToMs == null ? rawToMs : Math.min(requestedToMs, rawToMs);
  return {
    from: new Date(times[0]).toISOString(),
    to: new Date(toMs).toISOString(),
  };
}

function getTailRefreshBars(options = {}) {
  const requested = Number(options.tailRefreshBars);
  if (!Number.isFinite(requested)) return DEFAULT_TAIL_REFRESH_BARS;
  return Math.max(DEFAULT_TAIL_REFRESH_BARS, Math.floor(requested));
}

function createTailRefreshDiagnostics(options = {}) {
  const enabled = options.refreshTail !== false;
  return {
    enabled,
    requestedBars: getTailRefreshBars(options),
    attempted: false,
    status: enabled ? 'pending' : 'disabled',
    from: null,
    to: null,
    candleCount: 0,
  };
}

function getTailRefreshRange(candles = [], endExclusive, requestedBars) {
  const sortedTimes = (Array.isArray(candles) ? candles : [])
    .map(getCandleTimeMs)
    .filter((value) => value != null)
    .sort((left, right) => left - right);
  if (!sortedTimes.length) return null;
  const selectedTimes = sortedTimes.slice(-Math.max(DEFAULT_TAIL_REFRESH_BARS, requestedBars));
  return {
    from: new Date(selectedTimes[0]),
    to: endExclusive,
    expectedTimes: selectedTimes,
  };
}

async function refreshCoveredTail({
  symbol,
  timeframe,
  window,
  endExclusive,
  limit,
  alreadyFetchedTimes = new Set(),
  options = {},
}) {
  const diagnostics = createTailRefreshDiagnostics(options);
  if (!diagnostics.enabled) return { diagnostics, fetchMs: 0, storeMs: 0, changed: false };

  const range = getTailRefreshRange(window?.candles, endExclusive, diagnostics.requestedBars);
  if (!range) {
    diagnostics.status = 'skipped_no_cached_candles';
    return { diagnostics, fetchMs: 0, storeMs: 0, changed: false };
  }

  diagnostics.attempted = true;
  diagnostics.from = range.from.toISOString();
  diagnostics.to = range.to.toISOString();
  const alreadyVerified = range.expectedTimes.every((time) => alreadyFetchedTimes.has(time));
  if (alreadyVerified) {
    diagnostics.attempted = false;
    diagnostics.status = 'covered_by_primary_fetch';
    diagnostics.candleCount = range.expectedTimes.length;
    diagnostics.verifiedBars = range.expectedTimes.length;
    return { diagnostics, fetchMs: 0, storeMs: 0, changed: false };
  }

  const fetchStartedAt = Date.now();
  let fetched;
  try {
    fetched = await fetchFromMt5(symbol, timeframe, range.from, range.to, {
      limit: Math.max(Number(limit) || 0, diagnostics.requestedBars + 10),
      skipConnect: options.skipConnect,
    });
  } catch (error) {
    // The tail re-check is a defence-in-depth step for bars that were already
    // stored under the closed-only finality contract. When the MT5 terminal is
    // simply unreachable (login failure, terminal closed), those verified bars
    // are still final, so the backtest may proceed from cache instead of
    // failing outright. Any other failure, or tail bars outside a verified
    // closed-only range, still fails closed.
    if (isMt5UnavailableError(error) && areTimesInVerifiedRanges(range.expectedTimes, window)) {
      diagnostics.attempted = false;
      diagnostics.status = 'skipped_mt5_unavailable_verified_cache';
      diagnostics.candleCount = range.expectedTimes.length;
      diagnostics.verifiedBars = range.expectedTimes.length;
      diagnostics.mt5Error = error.cause?.message || error.message || null;
      return { diagnostics, fetchMs: Date.now() - fetchStartedAt, storeMs: 0, changed: false };
    }
    throw error;
  }
  const fetchMs = Date.now() - fetchStartedAt;
  const fetchedTimes = new Set(fetched.map(getCandleTimeMs).filter((value) => value != null));
  const unverifiedTimes = range.expectedTimes.filter((time) => !fetchedTimes.has(time));
  if (unverifiedTimes.length > 0) {
    const error = new Error(
      `Closed-only tail refresh could not verify ${unverifiedTimes.length} cached candle(s) for ${symbol} ${timeframe}`
    );
    error.code = 'HISTORICAL_CANDLE_TAIL_REFRESH_INCOMPLETE';
    error.details = {
      symbol,
      timeframe,
      from: diagnostics.from,
      to: diagnostics.to,
      unverifiedTimes: unverifiedTimes.map((time) => new Date(time).toISOString()),
    };
    throw error;
  }

  const storeStartedAt = Date.now();
  await candleStore.upsertCandles({ symbol, timeframe, candles: fetched }, options);
  const storeMs = Date.now() - storeStartedAt;
  diagnostics.status = 'refreshed';
  diagnostics.candleCount = fetched.length;
  diagnostics.verifiedBars = range.expectedTimes.length;
  return { diagnostics, fetchMs, storeMs, changed: fetched.length > 0 };
}

function isMt5UnavailableError(error) {
  const message = String(error?.message || error || '');
  return error?.code === 'MT5_HISTORICAL_DATA_UNAVAILABLE'
    || /MT5 not connected/i.test(message)
    || /MT5 is not connected/i.test(message);
}

function areTimesInVerifiedRanges(times = [], window = {}) {
  const finality = window?.coverage?.finality || {};
  if (finality.contract !== CLOSED_ONLY_FINALITY.contract) return false;
  const verifiedRanges = finality.verifiedRanges || [];
  return times.length > 0 && times.every((timeMs) => isTimeCovered(timeMs, verifiedRanges));
}

function isTimeCovered(timeMs, ranges = []) {
  return ranges.some((range) => {
    const fromMs = new Date(range.from).getTime();
    const toMs = new Date(range.to).getTime();
    return Number.isFinite(fromMs) && Number.isFinite(toMs) && timeMs >= fromMs && timeMs < toMs;
  });
}

function clipRangesToTarget(ranges = [], target = null) {
  const targetFromMs = target ? new Date(target.from).getTime() : NaN;
  const targetToMs = target ? new Date(target.to).getTime() : NaN;
  if (!Number.isFinite(targetFromMs) || !Number.isFinite(targetToMs)) return ranges;
  return ranges.map((range) => {
    const fromMs = Math.max(new Date(range.from).getTime(), targetFromMs);
    const toMs = Math.min(new Date(range.to).getTime(), targetToMs);
    if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || toMs <= fromMs) return null;
    return { from: new Date(fromMs).toISOString(), to: new Date(toMs).toISOString() };
  }).filter(Boolean);
}

function inspectCacheFinality(window = {}) {
  const coverage = window.coverage || {};
  const finality = coverage.finality || {};
  const verifiedRanges = finality.contract === CLOSED_ONLY_FINALITY.contract
    ? (finality.verifiedRanges || [])
    : [];
  // Only the requested window matters: coveredRanges describes the whole
  // series, so an unverified legacy stretch years before the window must not
  // force a full MT5 rebuild of an already-verified window.
  const unverifiedCoveredRanges = clipRangesToTarget(coverage.coveredRanges || [], coverage.target)
    .flatMap((range) => candleStore.subtractCoveredRange(range, verifiedRanges));
  const unverifiedCandleTimes = (window.candles || [])
    .map(getCandleTimeMs)
    .filter((timeMs) => timeMs != null && !isTimeCovered(timeMs, verifiedRanges));
  return {
    required: unverifiedCoveredRanges.length > 0 || unverifiedCandleTimes.length > 0,
    contract: finality.contract || null,
    verifiedRanges,
    unverifiedCoveredRanges,
    unverifiedCandleCount: unverifiedCandleTimes.length,
  };
}

async function rebuildLegacyCacheWindow({ symbol, timeframe, start, endExclusive, options = {} }) {
  const fetchLimit = estimateFetchLimit(timeframe, start, endExclusive, 10);
  const fetchStartedAt = Date.now();
  const fetched = await fetchFromMt5(symbol, timeframe, start, endExclusive, {
    limit: fetchLimit,
    skipConnect: options.skipConnect,
  });
  const fetchMs = Date.now() - fetchStartedAt;
  if (fetched.length === 0) {
    const error = new Error(`Closed-only cache migration returned no candles for ${symbol} ${timeframe}`);
    error.code = 'HISTORICAL_CANDLE_CACHE_MIGRATION_EMPTY';
    throw error;
  }
  if (fetched.length >= fetchLimit) {
    const error = new Error(`Closed-only cache migration may be truncated for ${symbol} ${timeframe}`);
    error.code = 'HISTORICAL_CANDLE_CACHE_MIGRATION_TRUNCATED';
    throw error;
  }
  const fetchedCoverage = getFetchedCoverageRange(fetched, start, endExclusive, timeframe);
  if (!fetchedCoverage) {
    const error = new Error(`Closed-only cache migration could not prove coverage for ${symbol} ${timeframe}`);
    error.code = 'HISTORICAL_CANDLE_CACHE_MIGRATION_UNVERIFIED';
    throw error;
  }

  const storeStartedAt = Date.now();
  await candleStore.replaceWindow({
    symbol,
    timeframe,
    from: start,
    to: endExclusive,
    candles: fetched,
    coveredTo: fetchedCoverage.to,
    finalityContract: CLOSED_ONLY_FINALITY.contract,
  }, options);
  return {
    fetched,
    fetchedCoverage,
    fetchLimit,
    fetchMs,
    storeMs: Date.now() - storeStartedAt,
  };
}

function getInternalGapCandidates(window, symbol, timeframe, options = {}) {
  if (options.repairInternalGaps === false || !Array.isArray(window?.candles) || window.candles.length < 2) {
    return [];
  }
  const report = dataQualityService.inspectCandles({
    candles: window.candles,
    symbol,
    timeframe,
    dataPolicy: 'strict',
  });
  if (!report.calendar?.verified) return [];
  return (report.abnormalGaps || []).slice(0, MAX_INTERNAL_GAP_REPAIRS);
}

function hasRecentInternalGapFailure(failedRanges = [], gap, nowMs = Date.now()) {
  return failedRanges.some((failure) => {
    if (!String(failure.reason || '').startsWith('internal_gap_')) return false;
    const failureFromMs = new Date(failure.from).getTime();
    const failureToMs = new Date(failure.to).getTime();
    const gapFromMs = new Date(gap.from).getTime();
    const gapToMs = new Date(gap.to).getTime();
    if (!Number.isFinite(failureFromMs) || !Number.isFinite(failureToMs)) return false;
    if (failureFromMs > gapFromMs || failureToMs < gapToMs) return false;
    const failedAtMs = new Date(failure.lastFailedAt || failure.failedAt || 0).getTime();
    return Number.isFinite(failedAtMs) && nowMs - failedAtMs < INTERNAL_GAP_RETRY_COOLDOWN_MS;
  });
}

async function repairInternalGaps({ symbol, timeframe, window, limit, options = {} }) {
  const repairs = [];
  let fetchMs = 0;
  let storeMs = 0;
  let changed = false;
  const candidates = getInternalGapCandidates(window, symbol, timeframe, options);

  for (const gap of candidates) {
    if (hasRecentInternalGapFailure(window.coverage?.failedRanges || [], gap)) {
      repairs.push({ from: gap.from, to: gap.to, status: 'cooldown' });
      continue;
    }

    const from = new Date(gap.from);
    const to = new Date(gap.to);
    const fetchStartedAt = Date.now();
    try {
      const fetched = await fetchFromMt5(symbol, timeframe, from, to, {
        limit,
        skipConnect: options.skipConnect,
      });
      fetchMs += Date.now() - fetchStartedAt;
      if (fetched.length > 0) {
        const storeStartedAt = Date.now();
        await candleStore.upsertCandles({ symbol, timeframe, candles: fetched }, options);
        storeMs += Date.now() - storeStartedAt;
        changed = true;
        repairs.push({ from: gap.from, to: gap.to, status: 'fetched', candleCount: fetched.length });
      } else {
        await candleStore.addFailedRange({
          symbol,
          timeframe,
          from,
          to,
          reason: 'internal_gap_empty_mt5_response',
        }, options);
        repairs.push({ from: gap.from, to: gap.to, status: 'empty', candleCount: 0 });
      }
    } catch (error) {
      fetchMs += Date.now() - fetchStartedAt;
      await candleStore.addFailedRange({
        symbol,
        timeframe,
        from,
        to,
        reason: 'internal_gap_fetch_failed',
        message: error.message || 'fetch_failed',
      }, options).catch(() => {});
      repairs.push({ from: gap.from, to: gap.to, status: 'failed', error: error.message || 'fetch_failed' });
    }
  }

  return { repairs, fetchMs, storeMs, changed };
}

async function fetchFromMt5(symbol, timeframe, from, to, options = {}) {
  const limit = options.limit || estimateFetchLimit(timeframe, from, to, 10);
  const requestKey = [
    candleStore.normalizeSymbol(symbol),
    candleStore.normalizeTimeframe(timeframe),
    new Date(from).toISOString(),
    new Date(to).toISOString(),
    limit,
  ].join('|');
  return researchIoQueueService.run('mt5', requestKey, async () => {
    if (!options.skipConnect) {
      await ensureMt5Connected();
    }
    if (typeof mt5Service.ensureSymbolResolved === 'function') {
      await mt5Service.ensureSymbolResolved(symbol);
    }
    const rawCandles = await mt5Service.getCandles(
      symbol,
      timeframe,
      from,
      limit,
      to,
      { closedOnly: true }
    );
    return filterCandlesByRange(rawCandles || [], from, to);
  }, { priority: Number(options.priority) || 0 });
}

async function resolveCandlesWindow({
  symbol,
  timeframe,
  startTime,
  endTime,
  limit = null,
} = {}, options = {}) {
  const normalizedSymbol = candleStore.normalizeSymbol(symbol);
  const normalizedTimeframe = candleStore.normalizeTimeframe(timeframe);
  const start = startTime instanceof Date ? startTime : new Date(startTime);
  const endExclusive = endTime instanceof Date ? endTime : new Date(endTime);
  if (!normalizedSymbol || !normalizedTimeframe || Number.isNaN(start.getTime()) || Number.isNaN(endExclusive.getTime())) {
    throw new Error('symbol, timeframe, startTime, and endTime are required for historical candle lookup');
  }

  const startedAt = Date.now();
  if (shouldBypassCache(options)) {
    const fetchStartedAt = Date.now();
    const candles = await fetchFromMt5(normalizedSymbol, normalizedTimeframe, start, endExclusive, {
      limit,
      skipConnect: options.skipConnect,
    });
    const fetchedCoverage = getFetchedCoverageRange(candles, start, endExclusive, normalizedTimeframe);
    const coverageComplete = Boolean(fetchedCoverage && fetchedCoverage.to.getTime() >= endExclusive.getTime());
    const missingRanges = coverageComplete
      ? []
      : [{
        from: fetchedCoverage?.to?.toISOString() || start.toISOString(),
        to: endExclusive.toISOString(),
      }];
    return {
      candles: attachDiagnostics(candles, {
        source: 'mt5',
        cacheHit: false,
        cacheBypassed: true,
        missingRanges,
        fetchedRanges: [{ from: start.toISOString(), to: endExclusive.toISOString(), candleCount: candles.length }],
        fetchMs: Date.now() - fetchStartedAt,
        storeMs: 0,
        totalMs: Date.now() - startedAt,
        candleCount: candles.length,
        coverageComplete,
        coveredRanges: fetchedCoverage
          ? [{ from: fetchedCoverage.from.toISOString(), to: fetchedCoverage.to.toISOString(), source: 'mt5_closed_only' }]
          : [],
        dataExtent: getCandlesDataExtent(candles, normalizedTimeframe, endExclusive),
        finality: { ...CLOSED_ONLY_FINALITY },
        tailRefresh: {
          ...createTailRefreshDiagnostics(options),
          status: 'covered_by_primary_fetch',
        },
      }),
      diagnostics: candles.cacheDiagnostics,
    };
  }

  const storeStartedAt = Date.now();
  let window = await candleStore.getWindow({
    symbol: normalizedSymbol,
    timeframe: normalizedTimeframe,
    from: start,
    to: endExclusive,
  }, options);
  let storeMs = Date.now() - storeStartedAt;
  const fetchedRanges = [];
  let fetchMs = 0;
  let internalGapRepairs = [];
  let unresolvedInternalGaps = [];
  let tailRefresh = createTailRefreshDiagnostics(options);
  const primaryFetchedTimes = new Set();
  const initialFinality = inspectCacheFinality(window);
  let cacheMigration = {
    required: initialFinality.required,
    status: initialFinality.required ? 'pending' : (window.candles.length > 0 ? 'trusted' : 'not_required'),
    contract: CLOSED_ONLY_FINALITY.contract,
    previousContract: initialFinality.contract,
    unverifiedCoveredRanges: initialFinality.unverifiedCoveredRanges,
    unverifiedCandleCount: initialFinality.unverifiedCandleCount,
    candleCount: 0,
  };

  if (initialFinality.required) {
    const rebuilt = await rebuildLegacyCacheWindow({
      symbol: normalizedSymbol,
      timeframe: normalizedTimeframe,
      start,
      endExclusive,
      options,
    });
    fetchMs += rebuilt.fetchMs;
    storeMs += rebuilt.storeMs;
    rebuilt.fetched.map(getCandleTimeMs)
      .filter((value) => value != null)
      .forEach((value) => primaryFetchedTimes.add(value));
    fetchedRanges.push({
      from: start.toISOString(),
      to: endExclusive.toISOString(),
      candleCount: rebuilt.fetched.length,
      purpose: 'legacy_finality_migration',
    });
    const rereadStartedAt = Date.now();
    window = await candleStore.getWindow({
      symbol: normalizedSymbol,
      timeframe: normalizedTimeframe,
      from: start,
      to: endExclusive,
    }, options);
    storeMs += Date.now() - rereadStartedAt;
    cacheMigration = {
      ...cacheMigration,
      status: 'rebuilt',
      candleCount: rebuilt.fetched.length,
      coveredTo: rebuilt.fetchedCoverage.to.toISOString(),
    };
  }

  const requestedMissingRanges = initialFinality.required ? [] : (window.coverage.missingRanges || []);

  for (const missing of requestedMissingRanges) {
    const missingStart = new Date(missing.from);
    const missingEnd = new Date(missing.to);
    const fetchStartedAt = Date.now();
    try {
      const fetched = await fetchFromMt5(normalizedSymbol, normalizedTimeframe, missingStart, missingEnd, {
        limit,
        skipConnect: options.skipConnect,
      });
      fetchMs += Date.now() - fetchStartedAt;
      fetchedRanges.push({
        from: missingStart.toISOString(),
        to: missingEnd.toISOString(),
        candleCount: fetched.length,
      });
      fetched.map(getCandleTimeMs)
        .filter((value) => value != null)
        .forEach((value) => primaryFetchedTimes.add(value));
      if (fetched.length > 0) {
        const fetchedCoverage = getFetchedCoverageRange(fetched, missingStart, missingEnd, normalizedTimeframe);
        const writeStartedAt = Date.now();
        await candleStore.upsertCandles({
          symbol: normalizedSymbol,
          timeframe: normalizedTimeframe,
          candles: fetched,
        }, options);
        if (fetchedCoverage) {
          await candleStore.addCoveredRange({
            symbol: normalizedSymbol,
            timeframe: normalizedTimeframe,
            from: fetchedCoverage.from,
            to: fetchedCoverage.to,
            source: 'mt5_closed_only',
            finalityContract: CLOSED_ONLY_FINALITY.contract,
          }, options);
          if (fetchedCoverage.to.getTime() < missingEnd.getTime()) {
            await candleStore.addFailedRange({
              symbol: normalizedSymbol,
              timeframe: normalizedTimeframe,
              from: fetchedCoverage.to,
              to: missingEnd,
              reason: 'partial_mt5_response',
            }, options);
          }
        }
        storeMs += Date.now() - writeStartedAt;
      } else {
        await candleStore.addFailedRange({
          symbol: normalizedSymbol,
          timeframe: normalizedTimeframe,
          from: missingStart,
          to: missingEnd,
          reason: 'empty_mt5_response',
        }, options);
      }
    } catch (error) {
      await candleStore.addFailedRange({
        symbol: normalizedSymbol,
        timeframe: normalizedTimeframe,
        from: missingStart,
        to: missingEnd,
        reason: error.message || 'fetch_failed',
      }, options).catch(() => {});
      throw error;
    }
  }

  if (requestedMissingRanges.length > 0) {
    const rereadStartedAt = Date.now();
    window = await candleStore.getWindow({
      symbol: normalizedSymbol,
      timeframe: normalizedTimeframe,
      from: start,
      to: endExclusive,
    }, options);
    storeMs += Date.now() - rereadStartedAt;
  }

  const refreshedTail = await refreshCoveredTail({
    symbol: normalizedSymbol,
    timeframe: normalizedTimeframe,
    window,
    endExclusive,
    limit,
    alreadyFetchedTimes: primaryFetchedTimes,
    options,
  });
  tailRefresh = refreshedTail.diagnostics;
  fetchMs += refreshedTail.fetchMs;
  storeMs += refreshedTail.storeMs;
  if (refreshedTail.changed) {
    const rereadStartedAt = Date.now();
    window = await candleStore.getWindow({
      symbol: normalizedSymbol,
      timeframe: normalizedTimeframe,
      from: start,
      to: endExclusive,
    }, options);
    storeMs += Date.now() - rereadStartedAt;
  }

  const internalRepair = await repairInternalGaps({
    symbol: normalizedSymbol,
    timeframe: normalizedTimeframe,
    window,
    limit,
    options,
  });
  internalGapRepairs = internalRepair.repairs;
  fetchMs += internalRepair.fetchMs;
  storeMs += internalRepair.storeMs;
  if (internalRepair.changed) {
    const rereadStartedAt = Date.now();
    window = await candleStore.getWindow({
      symbol: normalizedSymbol,
      timeframe: normalizedTimeframe,
      from: start,
      to: endExclusive,
    }, options);
    storeMs += Date.now() - rereadStartedAt;
  }
  if (window.candles.length > 1) {
    unresolvedInternalGaps = dataQualityService.inspectCandles({
      candles: window.candles,
      symbol: normalizedSymbol,
      timeframe: normalizedTimeframe,
      dataPolicy: 'strict',
    }).abnormalGaps || [];
  }

  const finalMissingRanges = window.coverage.missingRanges || [];
  const usedMt5 = cacheMigration.status === 'rebuilt'
    || requestedMissingRanges.length > 0
    || internalGapRepairs.some((repair) => repair.status !== 'cooldown')
    || tailRefresh.attempted;
  const diagnostics = {
    source: usedMt5 ? 'cache+mt5' : 'cache',
    cacheHit: !usedMt5,
    cacheBypassed: false,
    requestedMissingRanges,
    missingRanges: finalMissingRanges,
    fetchedRanges,
    internalGapRepairs,
    unresolvedInternalGaps,
    cacheMigration,
    finality: { ...CLOSED_ONLY_FINALITY },
    tailRefresh,
    fetchMs,
    storeMs,
    totalMs: Date.now() - startedAt,
    candleCount: window.candles.length,
    coverageComplete: window.coverage.complete,
    coveredRanges: window.coverage.coveredRanges || [],
    rawCoveredRanges: window.coverage.rawCoveredRanges || [],
    dataExtent: window.coverage.dataExtent || getCandlesDataExtent(window.candles, normalizedTimeframe, endExclusive),
  };

  return {
    candles: attachDiagnostics(window.candles, diagnostics),
    diagnostics,
  };
}

async function getCandlesWindow(request = {}, options = {}) {
  const symbol = candleStore.normalizeSymbol(request.symbol);
  const timeframe = candleStore.normalizeTimeframe(request.timeframe);
  const start = request.startTime instanceof Date ? request.startTime : new Date(request.startTime);
  const end = request.endTime instanceof Date ? request.endTime : new Date(request.endTime);
  const canDedupe = symbol && timeframe && Number.isFinite(start.getTime()) && Number.isFinite(end.getTime());
  if (!canDedupe || options.disableInflightDedupe === true) {
    return resolveCandlesWindow(request, options);
  }
  const key = [
    symbol,
    timeframe,
    start.toISOString(),
    end.toISOString(),
    request.limit || 'auto',
    shouldBypassCache(options) ? 'bypass' : 'cache',
    options.storeDir || 'default_store',
    options.refreshTail === false ? 'tail_disabled' : `tail_${getTailRefreshBars(options)}`,
    options.repairInternalGaps === false ? 'gap_repair_disabled' : 'gap_repair_enabled',
  ].join('|');
  if (inFlightWindows.has(key)) return inFlightWindows.get(key);
  const promise = resolveCandlesWindow(request, options).finally(() => {
    if (inFlightWindows.get(key) === promise) inFlightWindows.delete(key);
  });
  inFlightWindows.set(key, promise);
  return promise;
}

async function getCandles(symbol, timeframe, startTime, limit = 500, endTime = null, options = {}) {
  if (!endTime) {
    await ensureMt5Connected();
    const candles = await mt5Service.getCandles(symbol, timeframe, startTime, limit);
    return attachDiagnostics(candles, {
      source: 'mt5',
      cacheHit: false,
      cacheBypassed: true,
      reason: 'no_end_time',
    });
  }
  const result = await getCandlesWindow({
    symbol,
    timeframe,
    startTime,
    endTime,
    limit,
  }, options);
  return result.candles;
}

module.exports = {
  getCandles,
  getCandlesWindow,
  getInFlightWindowCount: () => inFlightWindows.size,
  getIoQueueStatus: () => researchIoQueueService.getStatus(),
  shouldBypassCache,
};
