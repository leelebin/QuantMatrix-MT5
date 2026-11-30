const { resolveExecutionPolicy, calculateExecutionScore } = require('./executionPolicyService');
const { estimateBarDistance } = require('../utils/timeframe');

const VERSION = 'core_entry_policy_v1';

function resolvePolicy(policy) {
  return resolveExecutionPolicy(null, policy);
}

function evaluate({ signal, policy, candleTime, timeframe, lastTradeByType, lastLossTrade,
  sameDirectionSymbolPositions = 0, sameDirectionCategoryPositions = 0 }) {
  const reject = (reason, executionScore = null) => ({ allowed: false, reason, executionScore });
  if (!['BUY', 'SELL'].includes(signal?.signal)) return reject('INVALID_SIGNAL');
  if (sameDirectionSymbolPositions >= policy.maxSameDirectionPositionsPerSymbol) {
    return reject('SAME_DIRECTION_SYMBOL_LIMIT');
  }
  if (sameDirectionCategoryPositions >= policy.maxSameDirectionPositionsPerCategory) {
    return reject('SAME_DIRECTION_CATEGORY_LIMIT');
  }
  const signalTime = signal.entryCandleTime || signal.setupCandleTime || candleTime;
  const comparisonTimeframe = signal.setupTimeframe || signal.entryTimeframe || timeframe;
  const duplicateWindow = Number(policy.duplicateEntryWindowBars) || 0;
  const reference = duplicateWindow > 0 ? lastTradeByType?.get(signal.signal) : null;
  const referenceTime = reference?.entryCandleTime || reference?.setupCandleTime || reference?.entryTime;
  const duplicatePenalty = referenceTime
    ? estimateBarDistance(referenceTime, signalTime, comparisonTimeframe) <= duplicateWindow : false;
  if (lastLossTrade && estimateBarDistance(lastLossTrade.exitTime, signalTime, comparisonTimeframe)
    <= (Number(policy.cooldownBarsAfterLoss) || 0)) {
    return reject('LOSS_COOLDOWN');
  }
  const executionScore = calculateExecutionScore(signal, policy, {
    sameDirectionSymbolPositions, sameDirectionCategoryPositions, duplicatePenalty,
  });
  if (executionScore.score < policy.minExecutionScore) return reject('EXECUTION_SCORE_TOO_LOW', executionScore);
  return { allowed: true, reason: null, executionScore };
}

module.exports = { VERSION, resolvePolicy, evaluate };
