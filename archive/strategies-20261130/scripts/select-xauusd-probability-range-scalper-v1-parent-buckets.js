const fs = require('fs');
const path = require('path');

const historicalCandleStore = require('../src/services/historicalCandleStore');
const XauusdProbabilityRangeScalperV1 = require('../src/symbolCustom/logics/XauusdProbabilityRangeScalperV1');
const { runSymbolCustomBacktestSimulation } = require('../src/services/symbolCustomBacktestRunnerService');

const SYMBOL = 'XAUUSD';
const LOGIC_NAME = 'XAUUSD_PROBABILITY_RANGE_SCALPER_V1';
const OUTPUT_PATH = path.resolve(__dirname, '..', 'reports', 'xauusd-probability-range-scalper-v1-parent-buckets.json');
const TARGET = Object.freeze({ minTrades: 360, minWinRate: 0.65, minProfitFactorExclusive: 1.65 });
const WINDOWS = Object.freeze({
  targetYear: { from: '2025-07-10T00:00:00.000Z', to: '2026-07-10T00:00:00.000Z' },
  priorYear: { from: '2024-07-10T00:00:00.000Z', to: '2025-07-10T00:00:00.000Z' },
});
const REWARD_RISK = 1.05;
const ACTUAL_REPLAY_LIMIT = 10;

function round(value, digits = 6) {
  const number = Number(value);
  return Number.isFinite(number) ? Number(number.toFixed(digits)) : null;
}

function summarizeTrades(trades = []) {
  const wins = trades.filter((trade) => Number(trade.pnl) > 0);
  const losses = trades.filter((trade) => Number(trade.pnl) < 0);
  const grossWin = wins.reduce((sum, trade) => sum + Number(trade.pnl || 0), 0);
  const grossLoss = losses.reduce((sum, trade) => sum + Math.abs(Number(trade.pnl || 0)), 0);
  return {
    trades: trades.length,
    wins: wins.length,
    losses: losses.length,
    winRate: trades.length ? round(wins.length / trades.length) : null,
    profitFactor: grossLoss > 0 ? round(grossWin / grossLoss) : null,
    netPnl: round(grossWin - grossLoss),
  };
}

function compactSummary(summary = {}) {
  return {
    trades: Number(summary.trades) || 0,
    wins: Number(summary.wins) || 0,
    losses: Number(summary.losses) || 0,
    winRate: round(summary.winRate),
    profitFactor: round(summary.profitFactor),
    netPnl: round(summary.netPnl),
    avgR: round(summary.avgR),
    maxDrawdown: round(summary.maxDrawdown),
    maxConsecutiveLosses: Number(summary.maxConsecutiveLosses) || 0,
    rawSignals: Number(summary.rawSignals) || 0,
    openedSignals: Number(summary.openedSignals) || 0,
    rejectedSignals: Number(summary.rejectedSignals) || 0,
  };
}

function passesTarget(summary) {
  return summary.trades >= TARGET.minTrades
    && summary.winRate >= TARGET.minWinRate
    && summary.profitFactor > TARGET.minProfitFactorExclusive;
}

function targetScore(summary) {
  const tradeScore = Math.min(summary.trades / TARGET.minTrades, 1.2) * 25;
  const winScore = Math.min((summary.winRate || 0) / TARGET.minWinRate, 1.2) * 45;
  const pfScore = Math.min((summary.profitFactor || 0) / TARGET.minProfitFactorExclusive, 1.2) * 30;
  return round(tradeScore + winScore + pfScore);
}

function getExactRule(trade = {}) {
  return trade.executionSignal?.metadata?.targetBucketRule || null;
}

function getParentRule(trade = {}) {
  const parts = String(getExactRule(trade) || '').split('|');
  return parts.length === 6 ? [...parts.slice(0, 3), '*', '*', '*'].join('|') : null;
}

function cloneCandles(candles, spreadPrice) {
  return candles.map((candle) => ({ ...candle, spreadPrice }));
}

async function loadWindow(window, spreadPrice) {
  const [m5, m15] = await Promise.all([
    historicalCandleStore.getWindow({ symbol: SYMBOL, timeframe: '5m', from: window.from, to: window.to }),
    historicalCandleStore.getWindow({ symbol: SYMBOL, timeframe: '15m', from: window.from, to: window.to }),
  ]);
  const setup = cloneCandles(m5.candles, spreadPrice);
  return {
    candles: { setup, entry: setup, higher: cloneCandles(m15.candles, spreadPrice) },
    coverage: {
      setup: { count: setup.length, first: setup[0]?.time || null, last: setup.at(-1)?.time || null },
      higher: { count: m15.candles.length, first: m15.candles[0]?.time || null, last: m15.candles.at(-1)?.time || null },
    },
  };
}

function buildSymbolCustom(parameters) {
  return {
    _id: 'xauusd-probability-range-scalper-v1-parent-buckets',
    symbol: SYMBOL,
    symbolCustomName: LOGIC_NAME,
    displayName: 'XAUUSD Probability Range Scalper V1 Parent Buckets',
    logicName: LOGIC_NAME,
    registryLogicName: LOGIC_NAME,
    version: 1,
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    allowLive: false,
    isPrimaryLive: false,
    timeframes: { setupTimeframe: '5m', entryTimeframe: '5m', higherTimeframe: '15m' },
    parameters,
    riskConfig: {
      maxRiskPerTradePct: 0.15,
      maxDailyLossR: 0,
      maxConsecutiveLosses: 0,
      allowAggressiveMinLot: true,
    },
  };
}

async function run({ logic, candles, parameters, spread }) {
  const originalLog = console.log;
  console.log = () => {};
  try {
    return await runSymbolCustomBacktestSimulation({
      symbolCustom: buildSymbolCustom(parameters),
      logic,
      logicName: LOGIC_NAME,
      candles,
      parameters,
      costModel: { spread, slippage: 0.002, commissionPerTrade: 0, source: `fixed_xauusd_spread_${spread}_slippage_0.002` },
      initialBalance: 500,
      options: { entryDelayBars: 0 },
    });
  } finally {
    console.log = originalLog;
  }
}

function enumerateParentSubsets(trades) {
  const parentRules = [...new Set(trades.map(getParentRule).filter(Boolean))].sort();
  const candidates = [];
  const subsetCount = 2 ** parentRules.length;
  for (let mask = 1; mask < subsetCount; mask += 1) {
    const rules = parentRules.filter((rule, index) => (mask & (1 << index)) !== 0);
    const allowed = new Set(rules);
    const summary = summarizeTrades(trades.filter((trade) => allowed.has(getParentRule(trade))));
    if (summary.trades < 330) continue;
    candidates.push({
      id: `parent_mask_${mask}`,
      rules,
      summary,
      targetPassed: passesTarget(summary),
      score: targetScore(summary),
    });
  }
  candidates.sort((left, right) => {
    if (Number(right.targetPassed) !== Number(left.targetPassed)) return Number(right.targetPassed) - Number(left.targetPassed);
    if (right.score !== left.score) return right.score - left.score;
    return right.summary.trades - left.summary.trades;
  });
  return { parentRules, candidates };
}

function buildParentStats(trades, parentRules) {
  return parentRules.map((rule) => ({
    rule,
    ...summarizeTrades(trades.filter((trade) => getParentRule(trade) === rule)),
  })).sort((left, right) => left.winRate - right.winRate);
}

async function main() {
  const startedAt = Date.now();
  const logic = new XauusdProbabilityRangeScalperV1();
  const base = {
    ...logic.getDefaultParameters(),
    enabled: true,
    candidateEngine: 'liquidity_probability_v1',
    entryMode: 'interpretable_models',
    targetRewardRisk: REWARD_RISK,
    maxDailyTrades: 20,
    maxDailyLosses: 0,
    maxConsecutiveLosses: 0,
    cooldownBarsAfterAnyExit: 0,
    cooldownBarsAfterSL: 0,
    debugSignal: false,
  };
  const targetYear = await loadWindow(WINDOWS.targetYear, 0.25);
  const baseline = await run({ logic, candles: targetYear.candles, parameters: base, spread: 0.25 });
  const { parentRules, candidates } = enumerateParentSubsets(baseline.trades);
  const parentStats = buildParentStats(baseline.trades, parentRules);
  console.log(`[XAU PRS parent] baseline ${baseline.summary.trades} trades; ${parentRules.length} parent rules; ${candidates.length} eligible subsets`);

  const actualCandidates = [];
  for (const candidate of candidates.slice(0, ACTUAL_REPLAY_LIMIT)) {
    const parameters = { ...base, entryMode: 'target_bucket_rules', targetBucketRules: candidate.rules };
    const simulation = await run({ logic, candles: targetYear.candles, parameters, spread: 0.25 });
    const summary = compactSummary(simulation.summary);
    actualCandidates.push({ ...candidate, actualSummary: summary, actualTargetPassed: passesTarget(summary), actualScore: targetScore(summary) });
    console.log(`[XAU PRS parent] ${candidate.id}: ${summary.trades} trades, WR ${summary.winRate}, PF ${summary.profitFactor}`);
  }
  actualCandidates.sort((left, right) => {
    if (Number(right.actualTargetPassed) !== Number(left.actualTargetPassed)) return Number(right.actualTargetPassed) - Number(left.actualTargetPassed);
    return right.actualScore - left.actualScore;
  });

  const selected = actualCandidates[0] || null;
  let priorYearSummary = null;
  let spreadStressSummary = null;
  let priorYearCoverage = null;
  if (selected) {
    const selectedParameters = { ...base, entryMode: 'target_bucket_rules', targetBucketRules: selected.rules };
    const priorYear = await loadWindow(WINDOWS.priorYear, 0.25);
    priorYearCoverage = priorYear.coverage;
    priorYearSummary = compactSummary((await run({ logic, candles: priorYear.candles, parameters: selectedParameters, spread: 0.25 })).summary);
    const stress = await loadWindow(WINDOWS.targetYear, 0.35);
    spreadStressSummary = compactSummary((await run({ logic, candles: stress.candles, parameters: selectedParameters, spread: 0.35 })).summary);
  }

  const report = {
    generatedAt: new Date().toISOString(),
    elapsedSeconds: round((Date.now() - startedAt) / 1000, 2),
    researchStatus: 'same_dataset_parent_bucket_target_search',
    evidenceWarning: 'Parent subsets were selected on targetYear. A passing result is discovery evidence and requires an untouched future holdout plus paper validation.',
    symbol: SYMBOL,
    logicName: LOGIC_NAME,
    target: TARGET,
    rewardRisk: REWARD_RISK,
    windows: WINDOWS,
    coverage: { targetYear: targetYear.coverage, priorYear: priorYearCoverage },
    costModel: { spread: 0.25, slippage: 0.002, commissionPerTrade: 0, candleSpreadPrice: 0.25 },
    trialLedger: {
      possibleParentSubsets: (2 ** parentRules.length) - 1,
      eligibleApproximateSubsets: candidates.length,
      actualReplayCount: actualCandidates.length,
      baseline: compactSummary(baseline.summary),
      parentStats,
      approximateCandidates: candidates,
      actualCandidates,
    },
    selected: selected && {
      id: selected.id,
      rules: selected.rules,
      targetYear: selected.actualSummary,
      targetPassed: selected.actualTargetPassed,
      priorYear: priorYearSummary,
      priorYearTargetPassed: passesTarget(priorYearSummary || {}),
      spread035Stress: spreadStressSummary,
      spread035TargetPassed: passesTarget(spreadStressSummary || {}),
    },
  };

  fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
  fs.writeFileSync(OUTPUT_PATH, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({ outputPath: OUTPUT_PATH, elapsedSeconds: report.elapsedSeconds, selected: report.selected }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
