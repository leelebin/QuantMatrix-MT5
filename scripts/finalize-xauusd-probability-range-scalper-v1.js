const fs = require('fs');
const path = require('path');

const historicalCandleStore = require('../src/services/historicalCandleStore');
const XauusdProbabilityRangeScalperV1 = require('../src/symbolCustom/logics/XauusdProbabilityRangeScalperV1');
const { runSymbolCustomBacktestSimulation } = require('../src/services/symbolCustomBacktestRunnerService');

const SYMBOL = 'XAUUSD';
const LOGIC_NAME = 'XAUUSD_PROBABILITY_RANGE_SCALPER_V1';
const OUTPUT_PATH = path.resolve(__dirname, '..', 'reports', 'xauusd-probability-range-scalper-v1-lower-rr-finalization.json');
const TARGET = Object.freeze({ minTrades: 360, minWinRate: 0.65, minProfitFactorExclusive: 1.65 });
const REWARD_RISK_TRIALS = Object.freeze([0.96, 0.97]);
const PARENT_RULES = Object.freeze([
  '1|15|SELL|*|*|*',
  '1|7|BUY|*|*|*',
  '2|1|BUY|*|*|*',
  '2|7|BUY|*|*|*',
  '3|17|BUY|*|*|*',
  '3|7|BUY|*|*|*',
  '3|7|SELL|*|*|*',
  '3|9|SELL|*|*|*',
  '4|5|SELL|*|*|*',
  '5|17|BUY|*|*|*',
]);
const WINDOWS = Object.freeze({
  targetYear: { from: '2025-07-10T00:00:00.000Z', to: '2026-07-10T00:00:00.000Z' },
  priorYear: { from: '2024-07-10T00:00:00.000Z', to: '2025-07-10T00:00:00.000Z' },
});

function round(value, digits = 6) {
  const number = Number(value);
  return Number.isFinite(number) ? Number(number.toFixed(digits)) : null;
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

function score(summary) {
  const trades = Math.min(summary.trades / TARGET.minTrades, 1.2) * 25;
  const winRate = Math.min((summary.winRate || 0) / TARGET.minWinRate, 1.2) * 45;
  const profitFactor = Math.min((summary.profitFactor || 0) / TARGET.minProfitFactorExclusive, 1.2) * 30;
  return round(trades + winRate + profitFactor);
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
    _id: 'xauusd-probability-range-scalper-v1-focused-finalization',
    symbol: SYMBOL,
    symbolCustomName: LOGIC_NAME,
    displayName: 'XAUUSD Probability Range Scalper V1 Focused Finalization',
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
    riskConfig: { maxRiskPerTradePct: 0.15, maxDailyLossR: 0, maxConsecutiveLosses: 0, allowAggressiveMinLot: true },
  };
}

async function run({ logic, candles, parameters, spread }) {
  const originalLog = console.log;
  console.log = () => {};
  try {
    const simulation = await runSymbolCustomBacktestSimulation({
      symbolCustom: buildSymbolCustom(parameters),
      logic,
      logicName: LOGIC_NAME,
      candles,
      parameters,
      costModel: { spread, slippage: 0.002, commissionPerTrade: 0, source: `fixed_xauusd_spread_${spread}_slippage_0.002` },
      initialBalance: 500,
      options: { entryDelayBars: 0 },
    });
    return compactSummary(simulation.summary);
  } finally {
    console.log = originalLog;
  }
}

async function main() {
  const startedAt = Date.now();
  const logic = new XauusdProbabilityRangeScalperV1();
  const base = {
    ...logic.getDefaultParameters(),
    enabled: true,
    candidateEngine: 'liquidity_probability_v1',
    entryMode: 'target_bucket_rules',
    targetBucketRules: [...PARENT_RULES],
    maxDailyTrades: 20,
    maxDailyLosses: 0,
    maxConsecutiveLosses: 0,
    cooldownBarsAfterAnyExit: 0,
    cooldownBarsAfterSL: 0,
    debugSignal: false,
  };
  const targetYear = await loadWindow(WINDOWS.targetYear, 0.25);
  const trials = [];
  for (const rewardRisk of REWARD_RISK_TRIALS) {
    const summary = await run({ logic, candles: targetYear.candles, parameters: { ...base, targetRewardRisk: rewardRisk }, spread: 0.25 });
    const trial = { rewardRisk, summary, targetPassed: passesTarget(summary), score: score(summary) };
    trials.push(trial);
    console.log(`[XAU PRS final] ${rewardRisk}R: ${summary.trades} trades, WR ${summary.winRate}, PF ${summary.profitFactor}`);
  }
  trials.sort((left, right) => {
    if (Number(right.targetPassed) !== Number(left.targetPassed)) return Number(right.targetPassed) - Number(left.targetPassed);
    return right.score - left.score;
  });
  const selected = trials[0];
  const selectedParameters = { ...base, targetRewardRisk: selected.rewardRisk };
  const priorYear = await loadWindow(WINDOWS.priorYear, 0.25);
  const priorYearSummary = await run({ logic, candles: priorYear.candles, parameters: selectedParameters, spread: 0.25 });
  const stress = await loadWindow(WINDOWS.targetYear, 0.35);
  const spreadStressSummary = await run({ logic, candles: stress.candles, parameters: selectedParameters, spread: 0.35 });
  const report = {
    generatedAt: new Date().toISOString(),
    elapsedSeconds: round((Date.now() - startedAt) / 1000, 2),
    researchStatus: 'same_dataset_focused_finalization',
    evidenceWarning: 'Both the parent rules and reward/risk were selected with targetYear visible. Passing targetYear is discovery evidence, not independent OOS validation.',
    symbol: SYMBOL,
    logicName: LOGIC_NAME,
    target: TARGET,
    parentRules: PARENT_RULES,
    windows: WINDOWS,
    coverage: { targetYear: targetYear.coverage, priorYear: priorYear.coverage },
    costModel: { spread: 0.25, slippage: 0.002, commissionPerTrade: 0, candleSpreadPrice: 0.25 },
    trialLedger: { rewardRiskTrials: trials.length, trials },
    selected: {
      rewardRisk: selected.rewardRisk,
      targetYear: selected.summary,
      targetPassed: selected.targetPassed,
      priorYear: priorYearSummary,
      priorYearTargetPassed: passesTarget(priorYearSummary),
      spread035Stress: spreadStressSummary,
      spread035TargetPassed: passesTarget(spreadStressSummary),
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
