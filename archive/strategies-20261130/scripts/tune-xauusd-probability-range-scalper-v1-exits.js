const fs = require('fs');
const path = require('path');

const historicalCandleStore = require('../src/services/historicalCandleStore');
const XauusdProbabilityRangeScalperV1 = require('../src/symbolCustom/logics/XauusdProbabilityRangeScalperV1');
const { runSymbolCustomBacktestSimulation } = require('../src/services/symbolCustomBacktestRunnerService');

const SYMBOL = 'XAUUSD';
const LOGIC_NAME = 'XAUUSD_PROBABILITY_RANGE_SCALPER_V1';
const OUTPUT_PATH = path.resolve(__dirname, '..', 'reports', 'xauusd-probability-range-scalper-v1-exit-tuning.json');
const INITIAL_BALANCE = 500;
const TARGET = Object.freeze({ minTrades: 360, minWinRate: 0.65, minProfitFactorExclusive: 1.65 });
const REWARD_RISK_TRIALS = Object.freeze([0.9, 0.95, 1, 1.05, 1.1, 1.15, 1.2]);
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
    _id: 'xauusd-probability-range-scalper-v1-exit-tuning',
    symbol: SYMBOL,
    symbolCustomName: LOGIC_NAME,
    displayName: 'XAUUSD Probability Range Scalper V1 Exit Tuning',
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
    const simulation = await runSymbolCustomBacktestSimulation({
      symbolCustom: buildSymbolCustom(parameters),
      logic,
      logicName: LOGIC_NAME,
      candles,
      parameters,
      costModel: {
        spread,
        slippage: 0.002,
        commissionPerTrade: 0,
        source: `fixed_xauusd_spread_${spread}_slippage_0.002`,
      },
      initialBalance: INITIAL_BALANCE,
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
    entryMode: 'interpretable_models',
    candidateEngine: 'liquidity_probability_v1',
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
    const summary = await run({
      logic,
      candles: targetYear.candles,
      parameters: { ...base, targetRewardRisk: rewardRisk },
      spread: 0.25,
    });
    const trial = { rewardRisk, summary, targetPassed: passesTarget(summary) };
    trials.push(trial);
    console.log(`[XAU PRS exit] ${rewardRisk}R: ${summary.trades} trades, WR ${summary.winRate}, PF ${summary.profitFactor}`);
  }

  trials.sort((left, right) => {
    if (Number(right.targetPassed) !== Number(left.targetPassed)) return Number(right.targetPassed) - Number(left.targetPassed);
    if (right.summary.winRate !== left.summary.winRate) return right.summary.winRate - left.summary.winRate;
    return right.summary.profitFactor - left.summary.profitFactor;
  });
  const selected = trials[0];
  const selectedParameters = { ...base, targetRewardRisk: selected.rewardRisk };
  const priorYear = await loadWindow(WINDOWS.priorYear, 0.25);
  const priorYearSummary = await run({ logic, candles: priorYear.candles, parameters: selectedParameters, spread: 0.25 });
  const stressCandles = await loadWindow(WINDOWS.targetYear, 0.35);
  const spreadStressSummary = await run({ logic, candles: stressCandles.candles, parameters: selectedParameters, spread: 0.35 });

  const report = {
    generatedAt: new Date().toISOString(),
    elapsedSeconds: round((Date.now() - startedAt) / 1000, 2),
    researchStatus: 'same_dataset_exit_target_search',
    evidenceWarning: 'Reward/risk was selected on targetYear. A passing targetYear result is discovery evidence, not untouched OOS validation.',
    symbol: SYMBOL,
    logicName: LOGIC_NAME,
    target: TARGET,
    initialBalance: INITIAL_BALANCE,
    windows: WINDOWS,
    coverage: { targetYear: targetYear.coverage, priorYear: priorYear.coverage },
    baselineCostModel: { spread: 0.25, slippage: 0.002, commissionPerTrade: 0 },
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
