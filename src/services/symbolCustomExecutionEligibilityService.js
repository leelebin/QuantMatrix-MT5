const { getTimeframeDurationMs } = require('../utils/timeframe');
const {
  classify,
  computeTradeR,
  resolveTradingDay,
} = require('./strategyDailyStopService');

const EXECUTION_MODE_STRATEGY_ONLY = 'strategy_only';
const EXECUTION_MODE_LIVE_PARITY = 'live_parity';
const COOLDOWN_AFTER_ANY_EXIT = 'COOLDOWN_AFTER_ANY_EXIT';
const COOLDOWN_AFTER_LOSS = 'COOLDOWN_AFTER_LOSS';
const STRATEGY_DAILY_STOP_ACTIVE = 'STRATEGY_DAILY_STOP_ACTIVE';

const formatterCache = new Map();

function toEpoch(value) {
  if (value instanceof Date) {
    const epoch = value.getTime();
    return Number.isFinite(epoch) ? epoch : null;
  }
  const epoch = Date.parse(value);
  return Number.isFinite(epoch) ? epoch : null;
}

function toIso(value) {
  const epoch = toEpoch(value);
  return epoch == null ? null : new Date(epoch).toISOString();
}

function getTimeZoneFormatter(timeZone) {
  const key = String(timeZone || '').trim();
  if (!key) return null;
  if (!formatterCache.has(key)) {
    formatterCache.set(key, new Intl.DateTimeFormat('en-CA', {
      timeZone: key,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }));
  }
  return formatterCache.get(key);
}

function getTimeZoneOffsetMs(epoch, timeZone) {
  const formatter = getTimeZoneFormatter(timeZone);
  if (!formatter) return 0;
  const values = Object.create(null);
  for (const part of formatter.formatToParts(new Date(epoch))) {
    if (part.type !== 'literal') values[part.type] = Number(part.value);
  }
  const representedUtc = Date.UTC(
    values.year,
    values.month - 1,
    values.day,
    values.hour,
    values.minute,
    values.second
  );
  return representedUtc - epoch;
}

function sourceCandleTimeToExecutionUtc(value, sourceCandleTimeZone = null) {
  const wallClockEpoch = toEpoch(value);
  if (wallClockEpoch == null || !sourceCandleTimeZone) return toIso(value);

  try {
    let executionEpoch = wallClockEpoch - getTimeZoneOffsetMs(wallClockEpoch, sourceCandleTimeZone);
    executionEpoch = wallClockEpoch - getTimeZoneOffsetMs(executionEpoch, sourceCandleTimeZone);
    return new Date(executionEpoch).toISOString();
  } catch (_) {
    return toIso(value);
  }
}

function deriveExitCandleTime(trade = {}, timeframe = null) {
  const explicit = trade.exitCandleTime || trade.candleExitTime || trade.exitTime;
  if (toEpoch(explicit) != null) return toIso(explicit);

  const durationMs = getTimeframeDurationMs(timeframe || trade.entryTimeframe || trade.setupTimeframe);
  const entryCandleEpoch = toEpoch(trade.entryCandleTime || trade.setupCandleTime);
  const openedEpoch = toEpoch(trade.openedAt);
  const closedEpoch = toEpoch(trade.closedAt);
  if (!durationMs || entryCandleEpoch == null || openedEpoch == null || closedEpoch == null) {
    return null;
  }

  const elapsedMs = Math.max(0, closedEpoch - openedEpoch);
  const elapsedBars = Math.floor(elapsedMs / durationMs);
  return new Date(entryCandleEpoch + durationMs + (elapsedBars * durationMs)).toISOString();
}

function isLosingTrade(trade = {}) {
  for (const value of [trade.profitLoss, trade.pnl, trade.rMultiple, trade.realizedRMultiple]) {
    const number = Number(value);
    if (Number.isFinite(number)) return number < 0;
  }
  return String(trade.exitReason || '').toUpperCase().includes('SL');
}

function getBarDistance(trade, signalCandleTime, timeframe, currentIndex = null) {
  const exitIndex = Number(trade?.exitIndex);
  const normalizedCurrentIndex = Number(currentIndex);
  if (Number.isFinite(exitIndex) && Number.isFinite(normalizedCurrentIndex)) {
    return Math.max(0, normalizedCurrentIndex - exitIndex);
  }

  const durationMs = getTimeframeDurationMs(timeframe);
  const fromEpoch = toEpoch(deriveExitCandleTime(trade, timeframe));
  const toEpochValue = toEpoch(signalCandleTime);
  if (!durationMs || fromEpoch == null || toEpochValue == null || toEpochValue < fromEpoch) {
    return null;
  }
  return Math.floor((toEpochValue - fromEpoch) / durationMs);
}

function sortClosedTrades(closedTrades = []) {
  return [...closedTrades].sort((left, right) => {
    const leftEpoch = toEpoch(left.closedAt || left.exitTime || left.openedAt) || 0;
    const rightEpoch = toEpoch(right.closedAt || right.exitTime || right.openedAt) || 0;
    return rightEpoch - leftEpoch;
  });
}

function evaluateClosedTradeCooldown({
  closedTrades = [],
  signalCandleTime,
  timeframe,
  currentIndex = null,
  cooldownBarsAfterAnyExit = 0,
  cooldownBarsAfterLoss = 0,
} = {}) {
  const ordered = sortClosedTrades(closedTrades);
  const requiredAfterAnyExit = Math.max(0, Number(cooldownBarsAfterAnyExit) || 0);
  const requiredAfterLoss = Math.max(0, Number(cooldownBarsAfterLoss) || 0);

  const evaluate = (trade, requiredBars, reasonCode) => {
    if (!trade || requiredBars <= 0) return null;
    const barDistance = getBarDistance(trade, signalCandleTime, timeframe, currentIndex);
    if (barDistance == null || barDistance >= requiredBars) return null;
    return {
      allowed: false,
      reasonCode,
      reason: `${reasonCode === COOLDOWN_AFTER_LOSS ? 'Loss' : 'Exit'} cooldown requires ${requiredBars} completed bar(s)`,
      requiredBars,
      barDistance,
      previousTrade: trade,
      comparableExitCandleTime: deriveExitCandleTime(trade, timeframe),
    };
  };

  const anyExitBlock = evaluate(ordered[0], requiredAfterAnyExit, COOLDOWN_AFTER_ANY_EXIT);
  if (anyExitBlock) return anyExitBlock;

  const lastLoss = ordered.find(isLosingTrade) || null;
  const lossBlock = evaluate(lastLoss, requiredAfterLoss, COOLDOWN_AFTER_LOSS);
  if (lossBlock) return lossBlock;

  return { allowed: true, reasonCode: null, reason: null };
}

function createDailyStopTracker(config = {}) {
  return {
    config: { ...config },
    byTradingDay: new Map(),
    blockedEntries: 0,
    triggeredStops: 0,
  };
}

function resolveTrackerDay(tracker, sourceTime, sourceCandleTimeZone = null) {
  const executionTime = sourceCandleTimeToExecutionUtc(sourceTime, sourceCandleTimeZone);
  if (!executionTime) return null;
  return {
    executionTime,
    ...resolveTradingDay(new Date(executionTime), tracker.config),
  };
}

function isDailyStopBlocked(tracker, sourceTime, sourceCandleTimeZone = null) {
  if (!tracker || tracker.config?.enabled === false) return { blocked: false };
  const day = resolveTrackerDay(tracker, sourceTime, sourceCandleTimeZone);
  if (!day) return { blocked: false };
  const state = tracker.byTradingDay.get(day.tradingDay) || null;
  if (!state?.stopped) return { blocked: false, ...day, state };
  tracker.blockedEntries += 1;
  return {
    blocked: true,
    reasonCode: STRATEGY_DAILY_STOP_ACTIVE,
    reason: `Strategy daily stop active for trading day ${day.tradingDay}`,
    ...day,
    state,
  };
}

function recordDailyStopOutcome(tracker, trade = {}, sourceCandleTimeZone = null) {
  if (!tracker || tracker.config?.enabled === false) return null;
  const day = resolveTrackerDay(tracker, trade.exitTime || trade.closedAt, sourceCandleTimeZone);
  if (!day) return null;

  const existing = tracker.byTradingDay.get(day.tradingDay) || {
    tradingDay: day.tradingDay,
    resetAt: day.resetAt,
    consecutiveLossCount: 0,
    stopped: false,
    classifications: [],
  };
  const tradeR = computeTradeR({
    tradeR: trade.rMultiple,
    realizedRMultiple: trade.realizedRMultiple,
    profitLoss: trade.pnl ?? trade.profitLoss,
    plannedRiskAmount: trade.plannedRiskAmount,
  });
  const classification = classify(tradeR, tracker.config);

  if (classification === 'win') {
    existing.consecutiveLossCount = 0;
  } else if (classification === 'loss') {
    existing.consecutiveLossCount += 1;
  } else if (classification === 'breakeven' && tracker.config.countBreakEvenAsLoss) {
    existing.consecutiveLossCount += 1;
  } else if (classification === 'small_loss' && tracker.config.countSmallLossAsLoss) {
    existing.consecutiveLossCount += 1;
  }

  existing.classifications.push({
    time: day.executionTime,
    classification,
    tradeR: Number.isFinite(tradeR) ? tradeR : null,
  });
  if (
    !existing.stopped
    && existing.consecutiveLossCount >= Number(tracker.config.consecutiveLossesToStop || 2)
  ) {
    existing.stopped = true;
    existing.stoppedAt = day.executionTime;
    tracker.triggeredStops += 1;
  }
  tracker.byTradingDay.set(day.tradingDay, existing);
  return { ...existing, classification };
}

function summarizeDailyStopTracker(tracker) {
  if (!tracker) return null;
  return {
    blockedEntries: tracker.blockedEntries,
    triggeredStops: tracker.triggeredStops,
    stoppedTradingDays: [...tracker.byTradingDay.values()].filter((state) => state.stopped).length,
  };
}

module.exports = {
  EXECUTION_MODE_STRATEGY_ONLY,
  EXECUTION_MODE_LIVE_PARITY,
  COOLDOWN_AFTER_ANY_EXIT,
  COOLDOWN_AFTER_LOSS,
  STRATEGY_DAILY_STOP_ACTIVE,
  createDailyStopTracker,
  deriveExitCandleTime,
  evaluateClosedTradeCooldown,
  isDailyStopBlocked,
  isLosingTrade,
  recordDailyStopOutcome,
  sourceCandleTimeToExecutionUtc,
  summarizeDailyStopTracker,
};
