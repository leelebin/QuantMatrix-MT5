const breakevenService = require('./breakevenService');
const instrumentValuation = require('../utils/instrumentValuation');

const EPSILON = 1e-12;

function cloneValue(value) {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value));
}

function toNumber(value, fallback = null) {
  if (value == null || value === '') return fallback;
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function getBarTime(bar = {}) {
  return bar.time || bar.timestamp || bar.date || null;
}

function normalizeExitPlanOrNull(rawPlan) {
  if (!rawPlan || typeof rawPlan !== 'object' || Array.isArray(rawPlan)) return null;
  try {
    return breakevenService.normalizeExitPlan(rawPlan, {
      baseConfig: breakevenService.DEFAULT_EXIT_PLAN,
    });
  } catch (_) {
    return null;
  }
}

function resolveSignalExitPlan(result = {}, metadata = {}) {
  return normalizeExitPlanOrNull(
    result.effectiveExitPlan
    || result.exitPlan
    || metadata.effectiveExitPlan
    || metadata.exitPlan
    || null
  );
}

function isBuy(position = {}) {
  return String(position.type || position.side || '').toUpperCase() === 'BUY';
}

function updateExcursion(position = {}, currentPrice) {
  const price = toNumber(currentPrice, null);
  if (!Number.isFinite(price)) return {};
  const entry = toNumber(position.entryPrice, price);
  const currentFavourable = toNumber(position.maxFavourablePrice, entry);
  const currentAdverse = toNumber(position.maxAdversePrice, entry);
  return isBuy(position)
    ? {
        maxFavourablePrice: Math.max(currentFavourable, price),
        maxAdversePrice: Math.min(currentAdverse, price),
      }
    : {
        maxFavourablePrice: Math.min(currentFavourable, price),
        maxAdversePrice: Math.max(currentAdverse, price),
      };
}

function detectNewStructureAnchor(position = {}, recentCandles = []) {
  const candles = Array.isArray(recentCandles) ? recentCandles : [];
  if (candles.length < 3) return null;
  const rawEntryTime = position.openedAt || position.entryTime || '';
  const entryEpoch = rawEntryTime instanceof Date
    ? rawEntryTime.getTime()
    : (Number.isFinite(Number(rawEntryTime)) ? Number(rawEntryTime) : Date.parse(rawEntryTime));
  const buy = isBuy(position);
  const activeAnchor = toNumber(position.structureAnchor ?? position.initialStructureAnchor, null);
  const currentPrice = toNumber(candles[candles.length - 1]?.close, null);

  for (let index = candles.length - 2; index >= 1; index -= 1) {
    const before = candles[index - 1];
    const pivot = candles[index];
    const after = candles[index + 1];
    const rawPivotTime = getBarTime(pivot);
    const pivotEpoch = rawPivotTime instanceof Date
      ? rawPivotTime.getTime()
      : (Number.isFinite(Number(rawPivotTime)) ? Number(rawPivotTime) : Date.parse(rawPivotTime || ''));
    if (Number.isFinite(entryEpoch) && (!Number.isFinite(pivotEpoch) || pivotEpoch <= entryEpoch)) continue;

    const beforeValue = toNumber(buy ? before.low : before.high, null);
    const pivotValue = toNumber(buy ? pivot.low : pivot.high, null);
    const afterValue = toNumber(buy ? after.low : after.high, null);
    if (![beforeValue, pivotValue, afterValue, currentPrice].every(Number.isFinite)) continue;

    const isPivot = buy
      ? pivotValue < beforeValue && pivotValue < afterValue
      : pivotValue > beforeValue && pivotValue > afterValue;
    const improvesStructure = activeAnchor == null
      || (buy ? pivotValue > activeAnchor : pivotValue < activeAnchor);
    const remainsBehindPrice = buy ? pivotValue < currentPrice : pivotValue > currentPrice;
    if (isPivot && improvesStructure && remainsBehindPrice) {
      return {
        structureAnchor: pivotValue,
        structureAnchorTime: getBarTime(pivot),
        protectiveStructureFormed: true,
      };
    }
  }
  return null;
}

function calculatePartialPnl(position = {}, exitPrice, quantity, instrument = null) {
  const entryPrice = toNumber(position.entryPrice, null);
  const price = toNumber(exitPrice, null);
  const size = toNumber(quantity, null);
  if (![entryPrice, price, size].every(Number.isFinite) || size <= 0) return 0;
  if (instrument && String(position.positionSizingMode || '').startsWith('BROKER_LOT')) {
    return instrumentValuation.calculateGrossProfitLoss({
      type: position.type || position.side,
      entryPrice,
      exitPrice: price,
      lotSize: size,
      instrument,
    });
  }
  const direction = isBuy(position) ? 1 : -1;
  return (price - entryPrice) * direction * size;
}

function buildEvent(type, position, currentBar, details = {}) {
  return {
    type,
    action: type,
    status: 'EXECUTED',
    positionId: position.id || null,
    time: getBarTime(currentBar),
    ...details,
  };
}

function evaluateSymbolCustomBacktestTimeExitAtBarOpen({
  position,
  currentBar,
} = {}) {
  if (!position || !currentBar) {
    return { balanceDelta: 0, statePatch: {}, events: [], close: null };
  }

  const exitPrice = toNumber(currentBar.open, null);
  const nowMs = Date.parse(getBarTime(currentBar) || '');
  const exitPlan = normalizeExitPlanOrNull(position.exitPlan || position.exitPlanSnapshot);
  if (!Number.isFinite(exitPrice) || !Number.isFinite(nowMs) || !exitPlan) {
    return { balanceDelta: 0, statePatch: {}, events: [], close: null };
  }

  const statePatch = updateExcursion(position, exitPrice);
  const working = { ...position, ...statePatch };
  const timeExit = breakevenService.isTimeExitTriggered(working, nowMs, exitPlan);
  if (!timeExit.exceeded) {
    return { balanceDelta: 0, statePatch, events: [], close: null };
  }

  return {
    balanceDelta: 0,
    statePatch,
    events: [buildEvent('TIME_EXIT', working, currentBar, {
      reason: timeExit.reason,
      elapsedMinutes: timeExit.elapsedMinutes,
      evaluationPrice: 'bar_open',
    })],
    close: {
      exitPrice,
      exitReason: timeExit.reason || 'TIME_EXIT',
      elapsedMinutes: timeExit.elapsedMinutes,
    },
  };
}

function evaluateSymbolCustomBacktestManagement({
  position,
  currentBar,
  currentIndex,
  instrument,
  recentCandles = [],
} = {}) {
  if (!position || !currentBar) {
    return { balanceDelta: 0, statePatch: {}, events: [], close: null };
  }

  const currentPrice = toNumber(currentBar.close, null);
  const statePatch = updateExcursion(position, currentPrice);
  const events = [];
  const exitPlan = normalizeExitPlanOrNull(position.exitPlan || position.exitPlanSnapshot);
  if (!Number.isFinite(currentPrice) || !exitPlan) {
    return { balanceDelta: 0, statePatch, events, close: null };
  }
  require('../utils/brokerValuationContract').assertNativeSimulationSupported(instrument, { exitPlan });

  const working = { ...position, ...statePatch };

  const structure = detectNewStructureAnchor(working, recentCandles);
  if (structure) {
    Object.assign(working, structure);
    Object.assign(statePatch, structure);
    events.push(buildEvent('PROTECTIVE_STRUCTURE_CONFIRMED', working, currentBar, {
      structureAnchor: structure.structureAnchor,
      structureAnchorTime: structure.structureAnchorTime,
    }));
  }

  let balanceDelta = 0;
  let remainingQuantity = toNumber(working.quantity, 0);
  const originalQuantity = toNumber(working.originalQuantity, remainingQuantity);
  const executed = new Set(Array.isArray(working.partialsExecutedIndices)
    ? working.partialsExecutedIndices
    : []);
  const partialTriggers = breakevenService.findPartialTriggers(
    { ...working, partialsExecutedIndices: [...executed] },
    currentPrice,
    exitPlan
  );

  for (const trigger of partialTriggers) {
    const requestedQuantity = originalQuantity * toNumber(trigger.closeFraction, 0);
    const closeQuantity = Math.min(requestedQuantity, remainingQuantity);
    executed.add(trigger.index);
    if (!(closeQuantity > EPSILON) || remainingQuantity - closeQuantity <= EPSILON) continue;
    const partialPnl = calculatePartialPnl(working, currentPrice, closeQuantity, instrument);
    remainingQuantity -= closeQuantity;
    balanceDelta += partialPnl;
    events.push(buildEvent('PARTIAL_TP', working, currentBar, {
      index: trigger.index,
      label: trigger.label || `partial_${trigger.index}`,
      closeFraction: trigger.closeFraction,
      quantityClosed: closeQuantity,
      price: currentPrice,
      pnl: partialPnl,
      remainingQuantity,
    }));
  }

  if (executed.size > 0) statePatch.partialsExecutedIndices = [...executed].sort((a, b) => a - b);
  if (remainingQuantity !== toNumber(working.quantity, 0)) {
    statePatch.quantity = remainingQuantity;
    statePatch.realizedPnl = toNumber(working.realizedPnl, 0) + balanceDelta;
  }

  const managementPosition = { ...working, ...statePatch, currentSl: statePatch.currentSl ?? working.currentSl ?? working.sl };
  const structureRequired = working.requireNewStructureForProtection === true;
  const structureReady = managementPosition.protectiveStructureFormed === true;
  if (!structureRequired || structureReady) {
    const adjustment = breakevenService.calculateExitAdjustment(
      managementPosition,
      currentPrice,
      instrument,
      exitPlan
    );
    if (adjustment.shouldUpdate) {
      require('../utils/brokerValuationContract').assertNativeSimulationSupported(instrument, { priceLevels: [adjustment.newSl] });
      statePatch.currentSl = adjustment.newSl;
      statePatch.sl = adjustment.newSl;
      statePatch.breakevenPhase = adjustment.phase;
      if (adjustment.phase === 'breakeven') statePatch.breakevenActivated = true;
      if (adjustment.phase === 'trailing') {
        statePatch.breakevenActivated = true;
        statePatch.trailingActivated = true;
      }
      events.push(buildEvent(
        adjustment.phase === 'trailing' ? 'TRAILING_UPDATED' : 'BREAKEVEN_SET',
        managementPosition,
        currentBar,
        {
          oldSl: managementPosition.currentSl,
          newSl: adjustment.newSl,
          phase: adjustment.phase,
          currentIndex,
        }
      ));
    }
  }

  return { balanceDelta, statePatch, events, close: null };
}

function applyManagementEvaluation(position, evaluation = {}) {
  if (!position || !evaluation) return position;
  Object.assign(position, evaluation.statePatch || {});
  if (Array.isArray(evaluation.events) && evaluation.events.length > 0) {
    position.managementEvents = [
      ...(Array.isArray(position.managementEvents) ? position.managementEvents : []),
      ...cloneValue(evaluation.events),
    ];
  }
  return position;
}

module.exports = {
  applyManagementEvaluation,
  calculatePartialPnl,
  detectNewStructureAnchor,
  evaluateSymbolCustomBacktestManagement,
  evaluateSymbolCustomBacktestTimeExitAtBarOpen,
  normalizeExitPlanOrNull,
  resolveSignalExitPlan,
  updateExcursion,
};
