'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const historicalCandleStore = require('../src/services/historicalCandleStore');

const RESEARCH_ID = 'USDCHF_M15_TICK_VOLUME_SHOCK_CONTINUATION_V1';
const PROJECT_ROOT = path.resolve(__dirname, '..');
const OUTPUT_PATH = path.join(
  PROJECT_ROOT,
  'reports',
  'usdchf-m15-tick-volume-shock-continuation-v1-preholdout.json',
);
const EXACT_M15_MS = 15 * 60 * 1000;
const DATA_FROM = '2024-07-15T00:00:00.000Z';
const TRADE_FROM = '2024-08-01T00:00:00.000Z';
const PRE_HOLDOUT_TO_EXCLUSIVE = '2026-02-01T00:00:00.000Z';
const FINAL_HOLDOUT = Object.freeze({
  from: PRE_HOLDOUT_TO_EXCLUSIVE,
  toExclusive: '2026-07-01T00:00:00.000Z',
  status: 'SEALED_NOT_READ',
});

const WINDOWS = Object.freeze([
  Object.freeze({ id: 'wf-1', from: '2024-08-01T00:00:00.000Z', toExclusive: '2025-02-01T00:00:00.000Z' }),
  Object.freeze({ id: 'wf-2', from: '2025-02-01T00:00:00.000Z', toExclusive: '2025-08-01T00:00:00.000Z' }),
  Object.freeze({ id: 'wf-3', from: '2025-08-01T00:00:00.000Z', toExclusive: PRE_HOLDOUT_TO_EXCLUSIVE }),
]);

const ACCOUNT_RISK_CONTRACT = Object.freeze({
  initialBalanceUsd: 500,
  requestedRiskFraction: 0.0025,
  minimumLot: 0.01,
  pipSize: 0.0001,
  pipValuePerStandardLotUsd: 10,
  maximumPlannedToRequestedRiskRatio: 1.05,
});

const SIGNAL_PARAMETERS = Object.freeze({
  volumeMedianBars: 96,
  volumeRatio: 1.5,
  atrPeriod: 14,
  minimumRangeAtr: 0.9,
  minimumBodyToRange: 0.55,
  sessionStartHourUtc: 6,
  sessionEndHourUtcExclusive: 20,
  maximumSpreadPoints: 25,
  maximumSpreadAtr: 0.35,
  cooldownBars: 4,
  warmupBarsAfterGap: 100,
  stopAtr: 0.8,
});

const SIGNAL_PERTURBATIONS = Object.freeze([
  Object.freeze({ id: 'volume-ratio-1.4', changes: { volumeRatio: 1.4 } }),
  Object.freeze({ id: 'volume-ratio-1.6', changes: { volumeRatio: 1.6 } }),
  Object.freeze({ id: 'minimum-range-atr-0.8', changes: { minimumRangeAtr: 0.8 } }),
  Object.freeze({ id: 'minimum-range-atr-1.0', changes: { minimumRangeAtr: 1.0 } }),
]);

const EXIT_CANDIDATES = Object.freeze([
  Object.freeze({ id: 'target-0.75R-hold-4', targetR: 0.75, maximumHoldBars: 4 }),
  Object.freeze({ id: 'target-1.00R-hold-8', targetR: 1, maximumHoldBars: 8 }),
  Object.freeze({ id: 'target-1.25R-hold-12', targetR: 1.25, maximumHoldBars: 12 }),
]);

const COSTS = Object.freeze({
  baseline: Object.freeze({ id: 'actual-spread-plus-0.2-pip-per-side', spreadMultiplier: 1, slippagePerSide: 0.00002 }),
  stress: Object.freeze({ id: '1.5x-spread-plus-0.4-pip-per-side', spreadMultiplier: 1.5, slippagePerSide: 0.00004 }),
});

const POLICY = Object.freeze({
  signal: Object.freeze({
    minimumEvents: 500,
    minimumEventsPerWindow: 120,
    minimumMinorityDirectionEvents: 100,
    maximumSingleMonthShare: 0.12,
    minimumPerturbationCountRatio: 0.7,
    maximumPerturbationCountRatio: 1.3,
    minimumPerturbationJaccard: 0.5,
  }),
  outcome: Object.freeze({
    minimumTrades: 500,
    minimumTradesPerWindow: 100,
    minimumBaselineProfitFactor: 1.5,
    minimumStressProfitFactor: 1.3,
    maximumPositiveContributionShare: 0.35,
  }),
});

function round(value, digits = 6) {
  const number = Number(value);
  return Number.isFinite(number) ? Number(number.toFixed(digits)) : null;
}

function median(values = []) {
  const sorted = values.filter(Number.isFinite).slice().sort((left, right) => left - right);
  if (sorted.length === 0) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function buildIndicators(rows = []) {
  const barsSinceReset = Array(rows.length).fill(0);
  const atr = Array(rows.length).fill(null);
  for (let index = 1; index < rows.length; index += 1) {
    const exact = Date.parse(rows[index].time) - Date.parse(rows[index - 1].time) === EXACT_M15_MS;
    barsSinceReset[index] = exact ? barsSinceReset[index - 1] + 1 : 0;
    if (barsSinceReset[index] < SIGNAL_PARAMETERS.atrPeriod) continue;
    const start = index - SIGNAL_PARAMETERS.atrPeriod + 1;
    let total = 0;
    let valid = true;
    for (let cursor = start; cursor <= index; cursor += 1) {
      if (cursor > start && Date.parse(rows[cursor].time) - Date.parse(rows[cursor - 1].time) !== EXACT_M15_MS) {
        valid = false;
        break;
      }
      const previousClose = cursor > 0 ? Number(rows[cursor - 1].close) : Number(rows[cursor].open);
      total += Math.max(
        Number(rows[cursor].high) - Number(rows[cursor].low),
        Math.abs(Number(rows[cursor].high) - previousClose),
        Math.abs(Number(rows[cursor].low) - previousClose),
      );
    }
    if (valid) atr[index] = total / SIGNAL_PARAMETERS.atrPeriod;
  }
  return { barsSinceReset, atr };
}

function minimumLotRiskRatio(atrValue, parameters = SIGNAL_PARAMETERS) {
  const stopDistance = Number(atrValue) * Number(parameters.stopAtr);
  const stopPips = stopDistance / ACCOUNT_RISK_CONTRACT.pipSize;
  const plannedRisk = stopPips
    * ACCOUNT_RISK_CONTRACT.pipValuePerStandardLotUsd
    * ACCOUNT_RISK_CONTRACT.minimumLot;
  const requestedRisk = ACCOUNT_RISK_CONTRACT.initialBalanceUsd
    * ACCOUNT_RISK_CONTRACT.requestedRiskFraction;
  return plannedRisk / requestedRisk;
}

function generateEvents(rows = [], parameters = SIGNAL_PARAMETERS, indicators = buildIndicators(rows)) {
  const events = [];
  const rejected = {
    warmupOrGap: 0,
    sessionOrSpreadPoints: 0,
    mechanism: 0,
    spreadAtr: 0,
    minimumLotRisk: 0,
    cooldown: 0,
  };
  let lastAcceptedIndex = -Infinity;
  const tradeFromMs = Date.parse(TRADE_FROM);
  const tradeToMs = Date.parse(PRE_HOLDOUT_TO_EXCLUSIVE);
  for (let index = parameters.volumeMedianBars; index < rows.length - 1; index += 1) {
    const row = rows[index];
    const candidate = rows[index + 1];
    const candidateMs = Date.parse(candidate.time);
    if (candidateMs < tradeFromMs || candidateMs >= tradeToMs) continue;
    const exactCandidate = candidateMs - Date.parse(row.time) === EXACT_M15_MS;
    if (!exactCandidate || indicators.barsSinceReset[index] < parameters.warmupBarsAfterGap) {
      rejected.warmupOrGap += 1;
      continue;
    }
    const hour = new Date(row.time).getUTCHours();
    if (
      hour < parameters.sessionStartHourUtc
      || hour >= parameters.sessionEndHourUtcExclusive
      || Number(row.spread) > parameters.maximumSpreadPoints
    ) {
      rejected.sessionOrSpreadPoints += 1;
      continue;
    }
    const prior = rows.slice(index - parameters.volumeMedianBars, index);
    const priorIsExact = prior.every((item, offset) => (
      offset === 0
      || Date.parse(item.time) - Date.parse(prior[offset - 1].time) === EXACT_M15_MS
    ));
    const atrValue = Number(indicators.atr[index]);
    if (!priorIsExact || !(atrValue > 0)) {
      rejected.warmupOrGap += 1;
      continue;
    }
    const volumeMedian = median(prior.map((item) => Number(item.tickVolume) || 0));
    const range = Number(row.high) - Number(row.low);
    const body = Math.abs(Number(row.close) - Number(row.open));
    const mechanismPass = (
      Number(row.tickVolume) >= volumeMedian * parameters.volumeRatio
      && range >= atrValue * parameters.minimumRangeAtr
      && body >= range * parameters.minimumBodyToRange
    );
    if (!mechanismPass) {
      rejected.mechanism += 1;
      continue;
    }
    const spreadPrice = Number(row.spread) * 0.00001;
    if (spreadPrice / atrValue > parameters.maximumSpreadAtr) {
      rejected.spreadAtr += 1;
      continue;
    }
    const riskRatio = minimumLotRiskRatio(atrValue, parameters);
    if (riskRatio > ACCOUNT_RISK_CONTRACT.maximumPlannedToRequestedRiskRatio) {
      rejected.minimumLotRisk += 1;
      continue;
    }
    if (index - lastAcceptedIndex < parameters.cooldownBars) {
      rejected.cooldown += 1;
      continue;
    }
    const side = Number(row.close) > Number(row.open)
      ? 'LONG'
      : (Number(row.close) < Number(row.open) ? 'SHORT' : null);
    if (!side) continue;
    events.push({
      id: `${candidate.time}|${side}`,
      time: candidate.time,
      signalTime: row.time,
      side,
      signalIndex: index,
      entryIndex: index + 1,
      atr: atrValue,
      signalSpreadPoints: Number(row.spread),
      volumeRatio: Number(row.tickVolume) / volumeMedian,
      rangeAtr: range / atrValue,
      bodyToRange: body / range,
      minimumLotRiskRatio: riskRatio,
    });
    lastAcceptedIndex = index;
  }
  return { events, rejected };
}

function eventSetComparison(reference = [], other = []) {
  const left = new Set(reference.map((event) => event.id));
  const right = new Set(other.map((event) => event.id));
  let intersection = 0;
  for (const id of left) if (right.has(id)) intersection += 1;
  const union = left.size + right.size - intersection;
  return {
    countRatio: left.size ? right.size / left.size : 0,
    jaccard: union ? intersection / union : 1,
  };
}

function eventDistribution(events = []) {
  const byWindow = Object.fromEntries(WINDOWS.map((window) => [
    window.id,
    events.filter((event) => (
      Date.parse(event.time) >= Date.parse(window.from)
      && Date.parse(event.time) < Date.parse(window.toExclusive)
    )).length,
  ]));
  const directionCounts = events.reduce((result, event) => {
    result[event.side] = (result[event.side] || 0) + 1;
    return result;
  }, {});
  const monthCounts = events.reduce((result, event) => {
    const month = event.time.slice(0, 7);
    result[month] = (result[month] || 0) + 1;
    return result;
  }, {});
  return {
    eventCount: events.length,
    byWindow,
    directionCounts,
    monthCount: Object.keys(monthCounts).length,
    maximumSingleMonthShare: events.length
      ? Math.max(...Object.values(monthCounts)) / events.length
      : 1,
    maximumMinimumLotRiskRatio: events.length
      ? Math.max(...events.map((event) => event.minimumLotRiskRatio))
      : null,
  };
}

function evaluateSignalGate(base, perturbations = []) {
  const distribution = eventDistribution(base.events);
  const comparisons = perturbations.map((item) => ({
    id: item.id,
    eventCount: item.result.events.length,
    ...eventSetComparison(base.events, item.result.events),
  }));
  const checks = {
    minimumEvents: distribution.eventCount >= POLICY.signal.minimumEvents,
    minimumEventsPerWindow: Object.values(distribution.byWindow)
      .every((count) => count >= POLICY.signal.minimumEventsPerWindow),
    minimumMinorityDirectionEvents: Math.min(
      distribution.directionCounts.LONG || 0,
      distribution.directionCounts.SHORT || 0,
    ) >= POLICY.signal.minimumMinorityDirectionEvents,
    maximumSingleMonthShare: distribution.maximumSingleMonthShare
      <= POLICY.signal.maximumSingleMonthShare,
    minimumLotRisk: distribution.maximumMinimumLotRiskRatio
      <= ACCOUNT_RISK_CONTRACT.maximumPlannedToRequestedRiskRatio,
    perturbationStability: comparisons.every((item) => (
      item.countRatio >= POLICY.signal.minimumPerturbationCountRatio
      && item.countRatio <= POLICY.signal.maximumPerturbationCountRatio
      && item.jaccard >= POLICY.signal.minimumPerturbationJaccard
    )),
  };
  return {
    status: Object.values(checks).every(Boolean) ? 'IMPLEMENT_RESEARCH_ONLY' : 'NO_CODE_REJECT',
    distribution,
    comparisons,
    checks,
  };
}

function replayEvents(rows = [], events = [], exit = EXIT_CANDIDATES[0], cost = COSTS.baseline) {
  const trades = [];
  for (const event of events) {
    const entryIndex = event.entryIndex;
    const entryBar = rows[entryIndex];
    if (!entryBar || entryBar.time !== event.time) continue;
    const riskDistance = event.atr * SIGNAL_PARAMETERS.stopAtr;
    const entryPrice = Number(entryBar.open);
    const direction = event.side === 'LONG' ? 1 : -1;
    const stopPrice = entryPrice - direction * riskDistance;
    const targetPrice = entryPrice + direction * riskDistance * exit.targetR;
    let exitPrice = null;
    let exitTime = null;
    let exitReason = 'TIME';
    let grossR = null;
    let exactPath = true;
    let maximumFavorableR = 0;
    let maximumAdverseR = 0;
    for (let offset = 0; offset < exit.maximumHoldBars; offset += 1) {
      const index = entryIndex + offset;
      const bar = rows[index];
      if (!bar) {
        exactPath = false;
        break;
      }
      if (offset > 0 && Date.parse(bar.time) - Date.parse(rows[index - 1].time) !== EXACT_M15_MS) {
        exactPath = false;
        break;
      }
      const favorable = direction > 0
        ? Number(bar.high) - entryPrice
        : entryPrice - Number(bar.low);
      const adverse = direction > 0
        ? entryPrice - Number(bar.low)
        : Number(bar.high) - entryPrice;
      maximumFavorableR = Math.max(maximumFavorableR, favorable / riskDistance);
      maximumAdverseR = Math.max(maximumAdverseR, adverse / riskDistance);
      const hitStop = direction > 0
        ? Number(bar.low) <= stopPrice
        : Number(bar.high) >= stopPrice;
      const hitTarget = direction > 0
        ? Number(bar.high) >= targetPrice
        : Number(bar.low) <= targetPrice;
      if (hitStop) {
        exitPrice = stopPrice;
        exitTime = bar.time;
        exitReason = hitTarget ? 'STOP_FIRST_SAME_BAR' : 'STOP';
        grossR = -1;
        break;
      }
      if (hitTarget) {
        exitPrice = targetPrice;
        exitTime = bar.time;
        exitReason = 'TARGET';
        grossR = exit.targetR;
        break;
      }
      if (offset === exit.maximumHoldBars - 1) {
        exitPrice = Number(bar.close);
        exitTime = bar.time;
        grossR = direction * (exitPrice - entryPrice) / riskDistance;
      }
    }
    if (!exactPath || grossR == null) continue;
    const spreadPrice = Number(entryBar.spread) * 0.00001 * cost.spreadMultiplier;
    const costR = (spreadPrice + 2 * cost.slippagePerSide) / riskDistance;
    trades.push({
      id: event.id,
      entryTime: event.time,
      exitTime,
      side: event.side,
      entryPrice,
      exitPrice,
      exitReason,
      grossR: round(grossR),
      costR: round(costR),
      netR: round(grossR - costR),
      maximumFavorableR: round(maximumFavorableR),
      maximumAdverseR: round(maximumAdverseR),
      minimumLotRiskRatio: round(event.minimumLotRiskRatio),
    });
  }
  return trades;
}

function summarizeTrades(trades = []) {
  const results = trades.map((trade) => Number(trade.netR));
  const positive = results.filter((value) => value > 0);
  const negative = results.filter((value) => value < 0);
  const grossProfit = positive.reduce((sum, value) => sum + value, 0);
  const grossLoss = Math.abs(negative.reduce((sum, value) => sum + value, 0));
  let equity = 0;
  let peak = 0;
  let maximumDrawdownR = 0;
  let consecutiveLosses = 0;
  let maximumConsecutiveLosses = 0;
  for (const value of results) {
    equity += value;
    peak = Math.max(peak, equity);
    maximumDrawdownR = Math.max(maximumDrawdownR, peak - equity);
    consecutiveLosses = value < 0 ? consecutiveLosses + 1 : 0;
    maximumConsecutiveLosses = Math.max(maximumConsecutiveLosses, consecutiveLosses);
  }
  const removeCount = Math.ceil(positive.length * 0.05);
  const topRemoved = results.slice();
  const winningIndexes = trades
    .map((trade, index) => ({ index, value: Number(trade.netR) }))
    .filter((item) => item.value > 0)
    .sort((left, right) => right.value - left.value)
    .slice(0, removeCount);
  for (const item of winningIndexes) topRemoved[item.index] = 0;
  const monthPositive = trades.reduce((result, trade) => {
    if (Number(trade.netR) > 0) {
      const month = trade.entryTime.slice(0, 7);
      result[month] = (result[month] || 0) + Number(trade.netR);
    }
    return result;
  }, {});
  const totalPositive = Object.values(monthPositive).reduce((sum, value) => sum + value, 0);
  return {
    trades: trades.length,
    wins: positive.length,
    losses: negative.length,
    winRate: trades.length ? round(positive.length / trades.length) : null,
    netR: round(results.reduce((sum, value) => sum + value, 0)),
    profitFactor: grossLoss > 0 ? round(grossProfit / grossLoss) : null,
    maximumDrawdownR: round(maximumDrawdownR),
    maximumConsecutiveLosses,
    topFivePercentRemovedNetR: round(topRemoved.reduce((sum, value) => sum + value, 0)),
    maximumPositiveContributionShare: totalPositive > 0
      ? round(Math.max(0, ...Object.values(monthPositive)) / totalPositive)
      : 1,
    medianMfeR: round(median(trades.map((trade) => trade.maximumFavorableR))),
    medianMaeR: round(median(trades.map((trade) => trade.maximumAdverseR))),
    stoppedMedianMfeR: round(median(trades
      .filter((trade) => trade.exitReason.includes('STOP'))
      .map((trade) => trade.maximumFavorableR))),
    maximumMinimumLotRiskRatio: round(Math.max(0, ...trades.map((trade) => trade.minimumLotRiskRatio))),
  };
}

function windowTrades(trades, window) {
  return trades.filter((trade) => (
    Date.parse(trade.entryTime) >= Date.parse(window.from)
    && Date.parse(trade.entryTime) < Date.parse(window.toExclusive)
  ));
}

function evaluateExit(rows, events, exit) {
  const baselineTrades = replayEvents(rows, events, exit, COSTS.baseline);
  const stressTrades = replayEvents(rows, events, exit, COSTS.stress);
  const windows = WINDOWS.map((window) => ({
    ...window,
    baseline: summarizeTrades(windowTrades(baselineTrades, window)),
    stress: summarizeTrades(windowTrades(stressTrades, window)),
  }));
  const totalTrades = windows.reduce((sum, window) => sum + window.baseline.trades, 0);
  const checks = {
    minimumTrades: totalTrades >= POLICY.outcome.minimumTrades,
    minimumTradesPerWindow: windows.every((window) => (
      window.baseline.trades >= POLICY.outcome.minimumTradesPerWindow
    )),
    positiveEveryWindow: windows.every((window) => window.baseline.netR > 0),
    baselineProfitFactor: windows.every((window) => (
      window.baseline.profitFactor >= POLICY.outcome.minimumBaselineProfitFactor
    )),
    stressProfitFactor: windows.every((window) => (
      window.stress.profitFactor >= POLICY.outcome.minimumStressProfitFactor
    )),
    topFivePercentRemovedPositive: windows.every((window) => (
      window.baseline.topFivePercentRemovedNetR > 0
    )),
    positiveContributionNotConcentrated: windows.every((window) => (
      window.baseline.maximumPositiveContributionShare
      <= POLICY.outcome.maximumPositiveContributionShare
    )),
    fixedSignalSet: baselineTrades.length === stressTrades.length
      && baselineTrades.every((trade, index) => trade.id === stressTrades[index]?.id),
    minimumLotRisk: windows.every((window) => (
      window.baseline.maximumMinimumLotRiskRatio
      <= ACCOUNT_RISK_CONTRACT.maximumPlannedToRequestedRiskRatio
    )),
  };
  const aggregate = {
    baseline: summarizeTrades(baselineTrades),
    stress: summarizeTrades(stressTrades),
  };
  const pathShapeRedFlag = (
    Number(aggregate.baseline.stoppedMedianMfeR) < 0.25
    && Number(aggregate.baseline.medianMaeR) >= 1
  );
  return {
    exit,
    windows,
    aggregate,
    checks: { ...checks, pathShape: !pathShapeRedFlag },
    passes: Object.values(checks).every(Boolean) && !pathShapeRedFlag,
  };
}

async function runResearch({ outputPath = OUTPUT_PATH } = {}) {
  const loaded = await historicalCandleStore.getWindow({
    symbol: 'USDCHF',
    timeframe: '15m',
    from: DATA_FROM,
    to: PRE_HOLDOUT_TO_EXCLUSIVE,
  });
  const rows = loaded.candles;
  const indicators = buildIndicators(rows);
  const base = generateEvents(rows, SIGNAL_PARAMETERS, indicators);
  const perturbations = SIGNAL_PERTURBATIONS.map((perturbation) => ({
    id: perturbation.id,
    result: generateEvents(
      rows,
      { ...SIGNAL_PARAMETERS, ...perturbation.changes },
      indicators,
    ),
  }));
  const signalGate = evaluateSignalGate(base, perturbations);
  const outcomes = signalGate.status === 'IMPLEMENT_RESEARCH_ONLY'
    ? EXIT_CANDIDATES.map((exit) => evaluateExit(rows, base.events, exit))
    : [];
  const passes = outcomes.filter((outcome) => outcome.passes);
  const report = {
    schemaVersion: 'strategy_research_preholdout_v1',
    researchId: RESEARCH_ID,
    generatedAt: new Date().toISOString(),
    hypothesis: 'A large directional USDCHF M15 candle backed by an abnormal tick-volume expansion represents participant urgency that should continue over the next one to twelve bars after realistic costs.',
    nullAlternative: 'If volume expansion does not identify persistent order flow, next-bar continuation will not beat costs or will fail across sequential windows.',
    parentFailureFamily: 'distinct_from_price_only_accepted_range_breakout_and_time_of_day_fix_reversion',
    materiallyNewInformation: 'causal broker tick-volume intensity combined with directional range/body expansion',
    permissions: {
      researchOnly: true,
      strategyCodeGenerated: false,
      registryOrDefaultChanged: false,
      databaseTouched: false,
      paperOrLiveTouched: false,
      tradingAction: false,
    },
    frozenIdentity: {
      signalParameters: SIGNAL_PARAMETERS,
      signalParametersSha256: sha256(stableStringify(SIGNAL_PARAMETERS)),
      exitCandidates: EXIT_CANDIDATES,
      exitCandidatesSha256: sha256(stableStringify(EXIT_CANDIDATES)),
      costScenarios: COSTS,
      windows: WINDOWS,
      accountRiskContract: ACCOUNT_RISK_CONTRACT,
      trialDebt: {
        mechanismIdentities: 1,
        signalPerturbations: SIGNAL_PERTURBATIONS.length,
        exitCandidates: EXIT_CANDIDATES.length,
      },
    },
    data: {
      candleCount: rows.length,
      first: rows[0]?.time || null,
      last: rows.at(-1)?.time || null,
      coverageComplete: loaded.coverage.complete === true,
      failedRanges: loaded.coverage.failedRanges || [],
      finalityVerified: loaded.coverage.finality?.complete === true,
      finalHoldout: FINAL_HOLDOUT,
    },
    signalGate,
    outcomes,
    summary: {
      passingExitIds: passes.map((outcome) => outcome.exit.id),
      selectedCandidateId: passes.length === 1 ? passes[0].exit.id : null,
      verdict: passes.length === 1
        ? 'PREHOLDOUT_METRICS_PASS_FINALITY_AND_HOLDOUT_PENDING'
        : 'STOP_PREHOLDOUT_NO_QUALIFIED_EXIT',
      evidenceLevel: passes.length === 1 ? 'E3_metrics_only_needs_review' : 'E0_rejected',
      holdoutOpened: false,
      promotionEligible: false,
    },
  };
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`);
  return { report, outputPath };
}

if (require.main === module) {
  runResearch()
    .then(({ report, outputPath }) => {
      console.log(JSON.stringify({ outputPath, summary: report.summary, signalGate: report.signalGate.status }, null, 2));
      if (report.summary.passingExitIds.length === 0) process.exitCode = 2;
    })
    .catch((error) => {
      console.error(error);
      process.exitCode = 1;
    });
}

module.exports = {
  RESEARCH_ID,
  EXACT_M15_MS,
  DATA_FROM,
  TRADE_FROM,
  PRE_HOLDOUT_TO_EXCLUSIVE,
  FINAL_HOLDOUT,
  WINDOWS,
  ACCOUNT_RISK_CONTRACT,
  SIGNAL_PARAMETERS,
  SIGNAL_PERTURBATIONS,
  EXIT_CANDIDATES,
  COSTS,
  POLICY,
  median,
  buildIndicators,
  minimumLotRiskRatio,
  generateEvents,
  eventSetComparison,
  eventDistribution,
  evaluateSignalGate,
  replayEvents,
  summarizeTrades,
  evaluateExit,
  runResearch,
};
