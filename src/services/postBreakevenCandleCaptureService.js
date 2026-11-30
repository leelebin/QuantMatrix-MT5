const mt5Service = require('./mt5Service');
const { tradesDb, tradeLogDb } = require('../config/db');
const {
  DEFAULT_MAX_BARS_BY_TIMEFRAME,
  POST_EXIT_STATUSES,
  buildPostExitAnalysisContext,
  createPendingPostExitCapture,
  detectExitProtection,
  isBreakevenOrProtectiveExit,
  mergePostExitCandlesByTimeframe,
  summarizePostExitCandles,
} = require('../utils/postBreakevenCandleCapture');

const DEFAULT_MAX_ATTEMPTS = 5;

function toDate(value) {
  if (!value) return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function toIso(value) {
  const date = toDate(value);
  return date ? date.toISOString() : null;
}

function asObject(value) {
  if (!value) return {};
  if (typeof value === 'object' && !Array.isArray(value)) return value;
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch (_) {
      return {};
    }
  }
  return {};
}

function asArray(value) {
  if (Array.isArray(value)) return value;
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }
  return [];
}

function firstDefined(...values) {
  return values.find((value) => value !== undefined && value !== null);
}

function getPositionSnapshot(record = {}) {
  return asObject(record.positionSnapshot || record.position_snapshot);
}

function getPostBreakevenCapture(record = {}) {
  const snapshot = getPositionSnapshot(record);
  return asObject(
    record.postBreakevenCandleCapture
    || record.post_breakeven_candle_capture
    || snapshot.postBreakevenCandleCapture
    || snapshot.post_breakeven_candle_capture
  );
}

function normalizeClosedTradeRecord({ record = {}, sourceDb, scope }) {
  const snapshot = getPositionSnapshot(record);
  const mergedForContext = {
    ...snapshot,
    ...record,
    managementEvents: [
      ...asArray(record.managementEvents || record.management_events),
      ...asArray(snapshot.managementEvents || snapshot.management_events),
    ],
  };
  const context = buildPostExitAnalysisContext(mergedForContext);
  const protection = detectExitProtection(mergedForContext);

  return {
    sourceDb,
    recordId: record._id || record.id || record.positionDbId || record.position_id || null,
    recordIdField: record._id ? '_id' : (record.id ? 'id' : (record.positionDbId ? 'positionDbId' : '_id')),
    scope,
    symbol: context.symbol,
    side: context.side,
    entryPrice: context.entryPrice,
    exitPrice: context.exitPrice,
    originalSl: context.originalSl,
    originalTp: context.originalTp,
    closedAt: context.closedAt,
    exitReason: firstDefined(record.exitReason, record.reason, snapshot.exitReason, snapshot.reason, null),
    breakevenActivated: record.breakevenActivated === true || snapshot.breakevenActivated === true,
    trailingActivated: record.trailingActivated === true || snapshot.trailingActivated === true,
    managementEvents: mergedForContext.managementEvents,
    postBreakevenCandleCapture: getPostBreakevenCapture(record),
    exitProtectionType: protection.exitProtectionType,
    eligibleProtectiveExit: protection.eligible,
    raw: record,
  };
}

function adaptClosedTradeFromTradesDb(record = {}) {
  return normalizeClosedTradeRecord({ record, sourceDb: 'tradesDb', scope: 'live' });
}

function adaptClosedTradeFromTradeLogDb(record = {}) {
  return normalizeClosedTradeRecord({
    record,
    sourceDb: 'tradeLogDb',
    scope: record.scope || 'paper',
  });
}

function buildTradeForAnalysis(adapted = {}) {
  return {
    ...adapted.raw,
    symbol: adapted.symbol,
    type: adapted.side,
    entryPrice: adapted.entryPrice,
    exitPrice: adapted.exitPrice,
    originalSl: adapted.originalSl,
    originalTp: adapted.originalTp,
    closedAt: adapted.closedAt,
    exitReason: adapted.exitReason,
    breakevenActivated: adapted.breakevenActivated,
    trailingActivated: adapted.trailingActivated,
    managementEvents: adapted.managementEvents,
    postBreakevenCandleCapture: adapted.postBreakevenCandleCapture,
  };
}

function shouldProcessAdaptedRecord(adapted, { force = false } = {}) {
  if (!adapted || !adapted.recordId) return false;
  if (!adapted.eligibleProtectiveExit && !isBreakevenOrProtectiveExit(buildTradeForAnalysis(adapted))) return false;
  const postExit = adapted.postBreakevenCandleCapture?.postExit;
  if (postExit?.status === POST_EXIT_STATUSES.COMPLETED && force !== true) return false;
  return true;
}

class PostBreakevenCandleCaptureService {
  constructor({
    liveTradesDb = tradesDb,
    paperTradeLogDb = tradeLogDb,
    candleService = mt5Service,
    nowProvider = () => new Date(),
    logger = console,
  } = {}) {
    this.liveTradesDb = liveTradesDb;
    this.paperTradeLogDb = paperTradeLogDb;
    this.candleService = candleService;
    this.nowProvider = nowProvider;
    this.logger = logger;
  }

  async scanAndUpdate(options = {}) {
    const source = options.source || 'all';
    const tasks = [];
    if (source === 'all' || source === 'live') {
      tasks.push(this._scanDb({
        db: this.liveTradesDb,
        adapter: adaptClosedTradeFromTradesDb,
        ...options,
      }));
    }
    if (source === 'all' || source === 'paper') {
      tasks.push(this._scanDb({
        db: this.paperTradeLogDb,
        adapter: adaptClosedTradeFromTradeLogDb,
        ...options,
      }));
    }
    const results = (await Promise.all(tasks)).flat();
    return {
      processed: results.length,
      updated: results.filter((result) => result.updated).length,
      completed: results.filter((result) => result.status === POST_EXIT_STATUSES.COMPLETED).length,
      insufficient: results.filter((result) => result.status === POST_EXIT_STATUSES.INSUFFICIENT).length,
      failed: results.filter((result) => result.status === POST_EXIT_STATUSES.FAILED).length,
      results,
    };
  }

  async _scanDb({ db, adapter, since = null, limit = 500, force = false, now = null, maxAttempts = DEFAULT_MAX_ATTEMPTS }) {
    if (!db || typeof db.find !== 'function') return [];
    const query = { status: 'CLOSED' };
    const cursorOrRecords = db.find(query);
    let records;
    if (
      cursorOrRecords
      && !Array.isArray(cursorOrRecords)
      && typeof cursorOrRecords.sort === 'function'
      && typeof cursorOrRecords.limit === 'function'
    ) {
      records = await cursorOrRecords.sort({ closedAt: 1 }).limit(limit);
    } else {
      records = await cursorOrRecords;
      if (Array.isArray(records)) {
        records = records
          .slice()
          .sort((left, right) => {
            const leftTime = toDate(left.closedAt || left.closed_at || left.exitTime)?.getTime() || 0;
            const rightTime = toDate(right.closedAt || right.closed_at || right.exitTime)?.getTime() || 0;
            return leftTime - rightTime;
          })
          .slice(0, limit);
      }
    }
    const sinceDate = toDate(since);
    const filtered = (Array.isArray(records) ? records : [])
      .filter((record) => {
        if (!sinceDate) return true;
        const closedAt = toDate(record.closedAt || record.closed_at || record.exitTime);
        return closedAt && closedAt >= sinceDate;
      });
    const results = [];
    for (const record of filtered) {
      const adapted = adapter(record);
      if (!shouldProcessAdaptedRecord(adapted, { force })) continue;
      try {
        results.push(await this.processAdaptedRecord({ db, adapted, force, now, maxAttempts }));
      } catch (err) {
        results.push({
          recordId: adapted.recordId,
          sourceDb: adapted.sourceDb,
          updated: false,
          status: POST_EXIT_STATUSES.FAILED,
          error: err.message,
        });
      }
    }
    return results;
  }

  async processAdaptedRecord({ db, adapted, force = false, now = null, maxAttempts = DEFAULT_MAX_ATTEMPTS }) {
    const currentNow = toDate(now) || this.nowProvider();
    const trade = buildTradeForAnalysis(adapted);
    const captureRoot = {
      ...(adapted.postBreakevenCandleCapture || {}),
    };
    let postExit = captureRoot.postExit;
    if (!postExit || force === true) {
      postExit = createPendingPostExitCapture({
        trade,
        closedAt: adapted.closedAt,
        now: currentNow,
      });
    } else if (postExit.status === POST_EXIT_STATUSES.COMPLETED && force !== true) {
      return {
        recordId: adapted.recordId,
        sourceDb: adapted.sourceDb,
        updated: false,
        status: POST_EXIT_STATUSES.COMPLETED,
      };
    }

    const result = await this.collectPostExitForTrade({
      postExit,
      trade,
      now: currentNow,
      maxAttempts,
    });
    captureRoot.postExit = result.postExit;

    await this._writePostExit({ db, adapted, captureRoot });
    return {
      recordId: adapted.recordId,
      sourceDb: adapted.sourceDb,
      updated: true,
      status: result.postExit.status,
      classification: result.postExit.classification,
    };
  }

  async collectPostExitForTrade({ postExit, trade, now = new Date(), maxAttempts = DEFAULT_MAX_ATTEMPTS }) {
    const currentNow = toDate(now) || new Date();
    const endAt = toDate(postExit.endAt);
    let next = {
      ...postExit,
      candlesByTimeframe: {
        ...(postExit.candlesByTimeframe || {}),
      },
      attemptCount: Number(postExit.attemptCount || 0) + 1,
      lastAttemptAt: currentNow.toISOString(),
      lastError: null,
    };

    const rangeEnd = endAt && currentNow < endAt ? currentNow : endAt;
    const timeframes = Array.isArray(next.timeframes) && next.timeframes.length > 0
      ? next.timeframes
      : Object.keys(DEFAULT_MAX_BARS_BY_TIMEFRAME);

    try {
      for (const timeframe of timeframes) {
        const candles = await this._fetchPostExitCandles({
          symbol: trade.symbol,
          timeframe,
          startTime: next.startedAt,
          endTime: rangeEnd || next.endAt,
          limit: Number(next.maxBarsByTimeframe?.[timeframe] || DEFAULT_MAX_BARS_BY_TIMEFRAME[timeframe] || 60),
        });
        next = mergePostExitCandlesByTimeframe(next, timeframe, candles);
      }
    } catch (err) {
      next.lastError = err.message;
    }

    const { summary, classification, coverage } = summarizePostExitCandles(next, trade);
    next.summary = summary;
    next.classification = classification;
    next.coverage = coverage;

    const windowEnded = Boolean(endAt && currentNow >= endAt);
    if (!windowEnded) {
      next.status = coverage.capturedTimeframes.length > 0
        ? POST_EXIT_STATUSES.COLLECTING
        : POST_EXIT_STATUSES.PENDING;
      next.active = true;
      next.completedAt = null;
      return { postExit: next };
    }

    if (coverage.capturedTimeframes.length > 0) {
      next.status = POST_EXIT_STATUSES.COMPLETED;
      next.active = false;
      next.completedAt = next.completedAt || currentNow.toISOString();
    } else if (next.lastError && next.attemptCount >= maxAttempts) {
      next.status = POST_EXIT_STATUSES.FAILED;
      next.active = false;
      next.completedAt = null;
    } else {
      next.status = POST_EXIT_STATUSES.INSUFFICIENT;
      next.active = false;
      next.completedAt = null;
    }
    return { postExit: next };
  }

  async _fetchPostExitCandles({ symbol, timeframe, startTime, endTime, limit }) {
    if (!symbol || !this.candleService || typeof this.candleService.getCandles !== 'function') return [];
    const safeLimit = Math.max(Number(limit || 0) + 5, Number(limit || 0) * 2, 100);
    try {
      const candles = await this.candleService.getCandles(symbol, timeframe, startTime, safeLimit, endTime);
      return Array.isArray(candles) ? candles : [];
    } catch (rangeErr) {
      const fallback = await this.candleService.getCandles(symbol, timeframe, null, safeLimit);
      const startMs = toDate(startTime)?.getTime();
      const endMs = toDate(endTime)?.getTime();
      return (Array.isArray(fallback) ? fallback : []).filter((candle) => {
        const timeMs = toDate(candle.time || candle.timestamp || candle.openTime)?.getTime();
        if (!Number.isFinite(timeMs)) return false;
        if (Number.isFinite(startMs) && timeMs <= startMs) return false;
        if (Number.isFinite(endMs) && timeMs > endMs) return false;
        return true;
      });
    }
  }

  async _writePostExit({ db, adapted, captureRoot }) {
    const query = adapted.recordIdField && adapted.recordId
      ? { [adapted.recordIdField]: adapted.recordId }
      : { _id: adapted.recordId };
    await db.update(query, {
      $set: {
        postBreakevenCandleCapture: captureRoot,
      },
    });
  }
}

const defaultService = new PostBreakevenCandleCaptureService();

module.exports = defaultService;
module.exports.PostBreakevenCandleCaptureService = PostBreakevenCandleCaptureService;
module.exports.adaptClosedTradeFromTradeLogDb = adaptClosedTradeFromTradeLogDb;
module.exports.adaptClosedTradeFromTradesDb = adaptClosedTradeFromTradesDb;
module.exports.buildTradeForAnalysis = buildTradeForAnalysis;
module.exports.shouldProcessAdaptedRecord = shouldProcessAdaptedRecord;
