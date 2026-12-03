const { getInstrument } = require('../config/instruments');
const { calculateExitMetrics } = require('./positionExitState');
const { finalizePostBeCaptureForClose } = require('./postBreakevenCandleCapture');
const { validateProtectiveGeometry } = require('../services/protectiveOrderService');
const { sourceCandleTimeToExecutionUtc } = require('../services/symbolCustomExecutionEligibilityService');
const { validateBrokerSettlement } = require('./brokerSettlementContract');

const DEFAULT_POST_FILL_TOLERANCE_PCT = 0.05;
const CANONICAL_CLOSE_TIME_DOMAIN = 'APPLICATION_UTC_OBSERVED_AT';
const BROKER_EXIT_LABEL_TIME_DOMAIN = 'MT5_BROKER_WALL_CLOCK_LABEL_NOT_UTC';

function getTrustedBrokerTimeZone(position = {}) {
  const candidate = position?.riskConfigSnapshot?.sourceCandleTimeZone
    || position?.sourceCandleTimeZone
    || null;
  if (!candidate) return null;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: candidate }).format(new Date(0));
    return String(candidate);
  } catch (_) {
    return null;
  }
}

function relativeDeviation(actual, planned) {
  const actualNumber = Number(actual);
  const plannedNumber = Number(planned);
  if (!Number.isFinite(actualNumber) || !Number.isFinite(plannedNumber) || plannedNumber <= 0) {
    return null;
  }
  return Math.abs(actualNumber - plannedNumber) / plannedNumber;
}

function buildPostFillProtectionReceipt({
  side,
  plannedEntryPrice,
  executedEntryPrice,
  sl,
  tp,
  plannedRiskAmount,
  actualRiskAmount,
  tolerancePct = DEFAULT_POST_FILL_TOLERANCE_PCT,
} = {}) {
  const plannedGeometry = validateProtectiveGeometry({
    side,
    entryPrice: plannedEntryPrice,
    sl,
    tp,
  });
  const actualGeometry = validateProtectiveGeometry({
    side,
    entryPrice: executedEntryPrice,
    sl,
    tp,
  });
  const plannedRewardRisk = plannedGeometry.valid && plannedGeometry.stopDistance > 0
    ? plannedGeometry.targetDistance / plannedGeometry.stopDistance
    : null;
  const actualRewardRisk = actualGeometry.valid && actualGeometry.stopDistance > 0
    ? actualGeometry.targetDistance / actualGeometry.stopDistance
    : null;
  const stopDistanceDeviationPct = relativeDeviation(
    actualGeometry.stopDistance,
    plannedGeometry.stopDistance
  );
  const rewardRiskDeviationPct = relativeDeviation(actualRewardRisk, plannedRewardRisk);
  const riskAmountDeviationPct = relativeDeviation(actualRiskAmount, plannedRiskAmount);
  const normalizedPlannedRiskAmount = Number(plannedRiskAmount);
  const normalizedActualRiskAmount = Number(actualRiskAmount);
  const riskAmountExcessPct = Number.isFinite(normalizedPlannedRiskAmount)
    && normalizedPlannedRiskAmount > 0
    && Number.isFinite(normalizedActualRiskAmount)
    ? Math.max(0, (normalizedActualRiskAmount - normalizedPlannedRiskAmount) / normalizedPlannedRiskAmount)
    : null;
  const comparisonsAvailable = plannedGeometry.valid
    && actualGeometry.valid
    && stopDistanceDeviationPct !== null
    && rewardRiskDeviationPct !== null
    && riskAmountDeviationPct !== null
    && riskAmountExcessPct !== null;
  const passed = comparisonsAvailable
    && stopDistanceDeviationPct <= tolerancePct
    && rewardRiskDeviationPct <= tolerancePct
    // A partial fill may legitimately reduce cash risk. Fail closed only when
    // the broker-native risk exceeds the pre-order authorized budget.
    && riskAmountExcessPct <= tolerancePct;

  let reasonCode = null;
  if (!actualGeometry.valid) reasonCode = actualGeometry.reasonCode;
  else if (!comparisonsAvailable) reasonCode = 'POST_FILL_RISK_COMPARISON_UNAVAILABLE';
  else if (riskAmountExcessPct > tolerancePct) reasonCode = 'POST_FILL_RISK_DRIFT';
  else if (stopDistanceDeviationPct > tolerancePct) reasonCode = 'POST_FILL_STOP_DISTANCE_DRIFT';
  else if (rewardRiskDeviationPct > tolerancePct) reasonCode = 'POST_FILL_REWARD_RISK_DRIFT';

  return {
    passed,
    reasonCode,
    tolerancePct,
    plannedEntryPrice: Number(plannedEntryPrice),
    executedEntryPrice: Number(executedEntryPrice),
    plannedGeometry,
    actualGeometry,
    plannedRewardRisk,
    actualRewardRisk,
    stopDistanceDeviationPct,
    rewardRiskDeviationPct,
    plannedRiskAmount: Number(plannedRiskAmount),
    actualRiskAmount: Number(actualRiskAmount),
    riskAmountDeviationPct,
    riskAmountExcessPct,
  };
}

function normalizeActionType(value) {
  return String(value || '').trim().toUpperCase();
}

function normalizeExitReasonCode(value, fallback = 'BROKER_EXTERNAL') {
  const normalized = normalizeActionType(value);
  switch (normalized) {
    case 'SL':
    case 'SL_HIT':
      return 'SL_HIT';
    case 'INITIAL_SL':
    case 'INITIAL_SL_HIT':
      return 'INITIAL_SL_HIT';
    case 'BREAKEVEN':
    case 'BREAKEVEN_HIT':
    case 'BREAKEVEN_SL':
    case 'BREAKEVEN_SL_HIT':
      return 'BREAKEVEN_SL_HIT';
    case 'TRAILING':
    case 'TRAILING_STOP':
    case 'TRAILING_SL':
    case 'TRAILING_SL_HIT':
      return 'TRAILING_SL_HIT';
    case 'PROTECTIVE':
    case 'PROTECTIVE_SL':
    case 'PROTECTIVE_SL_HIT':
      return 'PROTECTIVE_SL_HIT';
    case 'TP':
    case 'TP_HIT':
      return 'TP_HIT';
    case 'MANUAL':
    case 'MANUAL_CLOSE':
      return 'MANUAL_CLOSE';
    case 'EXTERNAL':
    case 'BROKER_EXTERNAL':
      return 'BROKER_EXTERNAL';
    default:
      return normalized || fallback;
  }
}

function mapDealReasonToExitReason(reasonName, fallbackReason = 'EXTERNAL', context = {}) {
  const normalizedReason = String(reasonName || '').toUpperCase();
  const normalizedFallback = normalizeExitReasonCode(fallbackReason || 'BROKER_EXTERNAL');
  const pendingActionType = normalizeActionType(
    context?.pendingExitAction?.type
      || context?.pendingExitAction?.reason
      || context?.pendingExitAction?.action
  );
  const protectivePhase = normalizeActionType(
    context?.protectiveStopState?.phase
      || context?.protectiveStopState?.type
  );
  const hasProtectiveState = Boolean(context?.protectiveStopState);

  const resolveProtectiveStopReason = () => {
    if (protectivePhase === 'BREAKEVEN') return 'BREAKEVEN_SL_HIT';
    if (protectivePhase === 'TRAILING' || protectivePhase === 'TRAILING_STOP') return 'TRAILING_SL_HIT';
    if (hasProtectiveState) return 'PROTECTIVE_SL_HIT';
    return 'SL_HIT';
  };

  if (normalizedReason === 'SL') return resolveProtectiveStopReason();
  if (normalizedReason === 'TP') return 'TP_HIT';
  if (normalizedReason === 'STOP_OUT' || normalizedReason === 'SO') return 'STOP_OUT';
  if (normalizedReason === 'CLIENT' || normalizedReason === 'MOBILE' || normalizedReason === 'WEB') {
    if (pendingActionType) {
      return normalizeExitReasonCode(pendingActionType);
    }
    return normalizedFallback === 'MANUAL_CLOSE' ? 'MANUAL_CLOSE' : 'BROKER_EXTERNAL';
  }
  if (normalizedReason === 'EXPERT') {
    if (pendingActionType) {
      return normalizeExitReasonCode(pendingActionType);
    }
    return normalizedFallback === 'EXTERNAL' ? 'BROKER_EXTERNAL' : normalizedFallback;
  }

  if (pendingActionType) {
    return normalizeExitReasonCode(pendingActionType);
  }

  if (normalizedReason) {
    return normalizedFallback === 'EXTERNAL' ? 'BROKER_EXTERNAL' : normalizedFallback;
  }

  return normalizedFallback || 'BROKER_EXTERNAL';
}

function hasBrokerExitEvidence(dealSummary = null, position = null) {
  return validateBrokerSettlement(dealSummary, position).passed;
}

function buildClosedTradeSnapshot(position, dealSummary = null, fallback = {}) {
  const settlement = validateBrokerSettlement(dealSummary, fallback.requireBrokerEvidence ? position : null);
  if (fallback.requireBrokerEvidence && !settlement.passed) {
    const error = new Error(settlement.reasonCode);
    error.code = settlement.reasonCode;
    throw error;
  }
  if (settlement.passed) dealSummary = settlement.summary;
  const hasSummaryProfit = dealSummary && Array.isArray(dealSummary.exitDeals) && dealSummary.exitDeals.length > 0;
  if (hasSummaryProfit && (typeof dealSummary.realizedProfit !== 'number' || !Number.isFinite(dealSummary.realizedProfit))) {
    const error = new Error('BROKER_DEAL_CASH_INVALID');
    error.code = 'BROKER_DEAL_CASH_INVALID';
    throw error;
  }
  const instrument = getInstrument(position.symbol);
  const entryPrice = dealSummary?.entryPrice ?? position.entryPrice;
  const exitPrice = dealSummary?.exitPrice ?? fallback.exitPrice ?? position.currentPrice ?? position.entryPrice;
  const priceDiff = position.type === 'BUY'
    ? exitPrice - entryPrice
    : entryPrice - exitPrice;
  const profitPips = instrument ? priceDiff / instrument.pipSize : 0;
  const priceBasedProfit = instrument
    ? (
      typeof instrument.pipValue === 'number'
        ? profitPips * instrument.pipValue * position.lotSize
        : priceDiff * position.lotSize * instrument.contractSize
    )
    : 0;
  const hasRealizedBrokerProfit = hasSummaryProfit;
  const profitLoss = hasRealizedBrokerProfit
    ? dealSummary.realizedProfit
    : priceBasedProfit;
  // MT5 deal.time is a broker-server wall-clock label. Some brokers serialize
  // that label with a trailing Z even though it is not UTC, so it must never be
  // used for application holding-time, cooldown, or daily-stop calculations.
  const canonicalCloseObservedAt = fallback.canonicalCloseObservedAt || fallback.closedAt || new Date();
  const normalizedCanonicalCloseObservedAt = canonicalCloseObservedAt instanceof Date
    ? new Date(canonicalCloseObservedAt.getTime())
    : new Date(canonicalCloseObservedAt);
  const normalizedObservedAt = Number.isFinite(normalizedCanonicalCloseObservedAt.getTime())
    ? normalizedCanonicalCloseObservedAt
    : new Date();
  const brokerExitLabelTime = dealSummary?.exitTime ?? null;
  const trustedBrokerTimeZone = getTrustedBrokerTimeZone(position);
  let brokerExitTimeConversionReceipt = null;
  let closedAt = normalizedObservedAt;
  if (brokerExitLabelTime && trustedBrokerTimeZone) {
    const convertedUtc = sourceCandleTimeToExecutionUtc(
      brokerExitLabelTime,
      trustedBrokerTimeZone
    );
    const convertedDate = convertedUtc ? new Date(convertedUtc) : null;
    if (convertedDate && Number.isFinite(convertedDate.getTime())) {
      closedAt = convertedDate;
      brokerExitTimeConversionReceipt = {
        sourceLabel: brokerExitLabelTime,
        sourceTimeZone: trustedBrokerTimeZone,
        convertedUtc: convertedDate.toISOString(),
        method: 'IANA_TIME_ZONE_WALL_CLOCK_CONVERSION',
      };
    }
  }
  const timeDomain = {
    closedAt: brokerExitTimeConversionReceipt
      ? 'BROKER_LABEL_IANA_CONVERTED_TO_UTC'
      : CANONICAL_CLOSE_TIME_DOMAIN,
    brokerExitLabelTime: dealSummary?.exitTimeDomain || BROKER_EXIT_LABEL_TIME_DOMAIN,
    brokerTimeZone: trustedBrokerTimeZone,
  };
  const exitReason = mapDealReasonToExitReason(dealSummary?.exitReason, fallback.reason, {
    pendingExitAction: fallback.pendingExitAction || position?.pendingExitAction || null,
    protectiveStopState: position?.protectiveStopState || null,
  });
  const metrics = calculateExitMetrics(position, { profitLoss });
  const commission = dealSummary?.commission || 0;
  const swap = dealSummary?.swap || 0;
  const fee = dealSummary?.fee || 0;
  const grossProfitLoss = hasRealizedBrokerProfit
    ? profitLoss - commission - swap - fee
    : priceBasedProfit;
  const postBreakevenCandleCapture = finalizePostBeCaptureForClose(position, {
    closedAt,
    exitReason,
    exitPrice,
    realizedRMultiple: metrics.realizedRMultiple,
  });

  return {
    pnlSource: settlement.passed && settlement.accountVerified
      ? 'BROKER_EXACT_DEALS'
      : hasRealizedBrokerProfit ? 'UNVERIFIED_BROKER_SUMMARY' : 'ESTIMATED_STATIC_CONTRACT',
    brokerEvidenceVerified: settlement.passed && settlement.accountVerified === true,
    settlementReceipt: settlement.passed ? { ...settlement, summary: undefined } : null,
    entryPrice,
    exitPrice,
    exitReason,
    profitLoss,
    grossProfitLoss,
    profitPips,
    closedAt,
    canonicalCloseObservedAt: normalizedObservedAt,
    brokerExitLabelTime,
    brokerExitTimeConversionReceipt,
    timeDomain,
    commission,
    swap,
    fee,
    dealSummary,
    exitPlanSnapshot: position?.exitPlanSnapshot || position?.exitPlan || null,
    managementEvents: Array.isArray(position?.managementEvents) ? position.managementEvents : [],
    realizedRMultiple: metrics.realizedRMultiple,
    targetRMultipleCaptured: metrics.targetRMultipleCaptured,
    postBreakevenCandleCapture,
  };
}

module.exports = {
  BROKER_EXIT_LABEL_TIME_DOMAIN,
  CANONICAL_CLOSE_TIME_DOMAIN,
  DEFAULT_POST_FILL_TOLERANCE_PCT,
  buildPostFillProtectionReceipt,
  mapDealReasonToExitReason,
  normalizeExitReasonCode,
  buildClosedTradeSnapshot,
  hasBrokerExitEvidence,
  validateBrokerSettlement,
};
