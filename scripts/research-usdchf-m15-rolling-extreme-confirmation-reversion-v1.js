'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const historicalCandleStore = require('../src/services/historicalCandleStore');
const shared = require('./research-usdchf-m15-tick-volume-shock-continuation-v1');

const RESEARCH_ID = 'USDCHF_M15_ROLLING_EXTREME_CONFIRMATION_REVERSION_V1';
const PROJECT_ROOT = path.resolve(__dirname, '..');
const OUTPUT_PATH = path.join(
  PROJECT_ROOT,
  'reports',
  'usdchf-m15-rolling-extreme-confirmation-reversion-v1-preholdout.json',
);

const SIGNAL_PARAMETERS = Object.freeze({
  rollingBars: 64,
  zScoreThreshold: 1.4,
  rsiPeriod: 2,
  rsiOversold: 20,
  rsiOverbought: 80,
  atrPeriod: 14,
  sessionStartHourUtc: 6,
  sessionEndHourUtcExclusive: 20,
  maximumSpreadPoints: 25,
  maximumSpreadAtr: 0.35,
  cooldownBars: 4,
  warmupBarsAfterGap: 70,
  stopAtr: 0.8,
});

const SIGNAL_PERTURBATIONS = Object.freeze([
  Object.freeze({ id: 'z-score-1.3', changes: { zScoreThreshold: 1.3 } }),
  Object.freeze({ id: 'z-score-1.5', changes: { zScoreThreshold: 1.5 } }),
  Object.freeze({ id: 'rsi-extreme-15-85', changes: { rsiOversold: 15, rsiOverbought: 85 } }),
  Object.freeze({ id: 'rsi-extreme-25-75', changes: { rsiOversold: 25, rsiOverbought: 75 } }),
]);

const SELECTION_POLICY = Object.freeze({
  eligibleSet: 'only exits passing every frozen outcome check',
  rank: Object.freeze([
    'highest minimum window stress profit factor',
    'highest aggregate stress profit factor',
    'lowest aggregate stress maximum drawdown R',
    'lexical exit id',
  ]),
});

function round(value, digits = 6) {
  const number = Number(value);
  return Number.isFinite(number) ? Number(number.toFixed(digits)) : null;
}

function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function meanAndStandardDeviation(values) {
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length;
  return { mean, standardDeviation: Math.sqrt(variance) };
}

function rsi(rows, index, period) {
  if (index < period) return null;
  let gains = 0;
  let losses = 0;
  for (let cursor = index - period + 1; cursor <= index; cursor += 1) {
    const change = Number(rows[cursor].close) - Number(rows[cursor - 1].close);
    if (change > 0) gains += change;
    if (change < 0) losses += Math.abs(change);
  }
  if (losses === 0) return gains > 0 ? 100 : 50;
  if (gains === 0) return 0;
  return 100 - (100 / (1 + gains / losses));
}

function generateEvents(rows = [], parameters = SIGNAL_PARAMETERS, indicators = shared.buildIndicators(rows)) {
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
  const tradeFromMs = Date.parse(shared.TRADE_FROM);
  const tradeToMs = Date.parse(shared.PRE_HOLDOUT_TO_EXCLUSIVE);
  for (let index = parameters.rollingBars + 1; index < rows.length - 1; index += 1) {
    const confirmation = rows[index];
    const extreme = rows[index - 1];
    const candidate = rows[index + 1];
    const candidateMs = Date.parse(candidate.time);
    if (candidateMs < tradeFromMs || candidateMs >= tradeToMs) continue;
    const exactCandidate = candidateMs - Date.parse(confirmation.time) === shared.EXACT_M15_MS;
    if (!exactCandidate || indicators.barsSinceReset[index] < parameters.warmupBarsAfterGap) {
      rejected.warmupOrGap += 1;
      continue;
    }
    const hour = new Date(confirmation.time).getUTCHours();
    if (
      hour < parameters.sessionStartHourUtc
      || hour >= parameters.sessionEndHourUtcExclusive
      || Number(confirmation.spread) > parameters.maximumSpreadPoints
    ) {
      rejected.sessionOrSpreadPoints += 1;
      continue;
    }
    const rolling = rows
      .slice(index - parameters.rollingBars, index)
      .map((row) => Number(row.close));
    const { mean, standardDeviation } = meanAndStandardDeviation(rolling);
    const extremeRsi = rsi(rows, index - 1, parameters.rsiPeriod);
    const zScore = standardDeviation > 0
      ? (Number(extreme.close) - mean) / standardDeviation
      : 0;
    const longPass = (
      zScore <= -parameters.zScoreThreshold
      && extremeRsi <= parameters.rsiOversold
      && Number(confirmation.close) > Number(extreme.close)
    );
    const shortPass = (
      zScore >= parameters.zScoreThreshold
      && extremeRsi >= parameters.rsiOverbought
      && Number(confirmation.close) < Number(extreme.close)
    );
    if (!longPass && !shortPass) {
      rejected.mechanism += 1;
      continue;
    }
    const atrValue = Number(indicators.atr[index]);
    if (!(atrValue > 0)) {
      rejected.warmupOrGap += 1;
      continue;
    }
    const spreadPrice = Number(confirmation.spread) * 0.00001;
    if (spreadPrice / atrValue > parameters.maximumSpreadAtr) {
      rejected.spreadAtr += 1;
      continue;
    }
    const riskRatio = shared.minimumLotRiskRatio(atrValue, parameters);
    if (riskRatio > shared.ACCOUNT_RISK_CONTRACT.maximumPlannedToRequestedRiskRatio) {
      rejected.minimumLotRisk += 1;
      continue;
    }
    if (index - lastAcceptedIndex < parameters.cooldownBars) {
      rejected.cooldown += 1;
      continue;
    }
    const side = longPass ? 'LONG' : 'SHORT';
    events.push({
      id: `${candidate.time}|${side}`,
      time: candidate.time,
      signalTime: confirmation.time,
      extremeTime: extreme.time,
      side,
      signalIndex: index,
      entryIndex: index + 1,
      atr: atrValue,
      zScore,
      extremeRsi,
      signalSpreadPoints: Number(confirmation.spread),
      minimumLotRiskRatio: riskRatio,
    });
    lastAcceptedIndex = index;
  }
  return { events, rejected };
}

function minimumWindowStressProfitFactor(outcome) {
  return Math.min(...outcome.windows.map((window) => Number(window.stress.profitFactor) || 0));
}

function selectPassingOutcome(outcomes) {
  const passing = outcomes.filter((outcome) => outcome.passes);
  return passing.slice().sort((left, right) => (
    minimumWindowStressProfitFactor(right) - minimumWindowStressProfitFactor(left)
    || Number(right.aggregate.stress.profitFactor) - Number(left.aggregate.stress.profitFactor)
    || Number(left.aggregate.stress.maximumDrawdownR) - Number(right.aggregate.stress.maximumDrawdownR)
    || left.exit.id.localeCompare(right.exit.id)
  ))[0] || null;
}

async function runResearch({ outputPath = OUTPUT_PATH } = {}) {
  const loaded = await historicalCandleStore.getWindow({
    symbol: 'USDCHF',
    timeframe: '15m',
    from: shared.DATA_FROM,
    to: shared.PRE_HOLDOUT_TO_EXCLUSIVE,
  });
  const rows = loaded.candles;
  const indicators = shared.buildIndicators(rows);
  const base = generateEvents(rows, SIGNAL_PARAMETERS, indicators);
  const perturbations = SIGNAL_PERTURBATIONS.map((perturbation) => ({
    id: perturbation.id,
    result: generateEvents(rows, { ...SIGNAL_PARAMETERS, ...perturbation.changes }, indicators),
  }));
  const signalGate = shared.evaluateSignalGate(base, perturbations);
  const outcomes = signalGate.status === 'IMPLEMENT_RESEARCH_ONLY'
    ? shared.EXIT_CANDIDATES.map((exit) => shared.evaluateExit(rows, base.events, exit))
    : [];
  const passing = outcomes.filter((outcome) => outcome.passes);
  const selected = selectPassingOutcome(outcomes);
  const report = {
    schemaVersion: 'strategy_research_preholdout_v1',
    researchId: RESEARCH_ID,
    generatedAt: new Date().toISOString(),
    hypothesis: 'A USDCHF M15 close at a rolling statistical extreme followed by an opposite close confirms short-horizon exhaustion and should revert far enough to survive realistic spread and slippage.',
    nullAlternative: 'The apparent reversal is microstructure noise; fixed next-bar entries will not retain positive edge across sequential windows after costs.',
    parentFailureFamily: 'distinct_from_tick_volume_continuation_and_accepted_range_breakout',
    materiallyNewInformation: 'rolling close distribution extreme plus a one-bar price confirmation',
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
      signalPerturbations: SIGNAL_PERTURBATIONS,
      exitCandidates: shared.EXIT_CANDIDATES,
      exitCandidatesSha256: sha256(stableStringify(shared.EXIT_CANDIDATES)),
      costScenarios: shared.COSTS,
      windows: shared.WINDOWS,
      accountRiskContract: shared.ACCOUNT_RISK_CONTRACT,
      selectionPolicy: SELECTION_POLICY,
      trialDebt: {
        mechanismIdentities: 1,
        signalPerturbations: SIGNAL_PERTURBATIONS.length,
        exitCandidates: shared.EXIT_CANDIDATES.length,
      },
    },
    data: {
      candleCount: rows.length,
      first: rows[0]?.time || null,
      last: rows.at(-1)?.time || null,
      coverageComplete: loaded.coverage.complete === true,
      failedRanges: loaded.coverage.failedRanges || [],
      finalityVerified: loaded.coverage.finality?.complete === true,
      finalHoldout: shared.FINAL_HOLDOUT,
    },
    signalGate,
    outcomes,
    summary: {
      passingExitIds: passing.map((outcome) => outcome.exit.id),
      selectedCandidateId: selected?.exit.id || null,
      selectedCandidateMetrics: selected ? {
        baseline: selected.aggregate.baseline,
        stress: selected.aggregate.stress,
        minimumWindowStressProfitFactor: round(minimumWindowStressProfitFactor(selected)),
      } : null,
      verdict: selected
        ? 'PREHOLDOUT_METRICS_PASS_FINALITY_AND_HOLDOUT_PENDING'
        : 'STOP_PREHOLDOUT_NO_QUALIFIED_EXIT',
      evidenceLevel: selected ? 'E3_metrics_only_needs_review' : 'E0_rejected',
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
      console.log(JSON.stringify({
        outputPath,
        signalGate: report.signalGate.status,
        summary: report.summary,
      }, null, 2));
      if (!report.summary.selectedCandidateId) process.exitCode = 2;
    })
    .catch((error) => {
      console.error(error);
      process.exitCode = 1;
    });
}

module.exports = {
  RESEARCH_ID,
  OUTPUT_PATH,
  SIGNAL_PARAMETERS,
  SIGNAL_PERTURBATIONS,
  SELECTION_POLICY,
  meanAndStandardDeviation,
  rsi,
  generateEvents,
  selectPassingOutcome,
  runResearch,
};
