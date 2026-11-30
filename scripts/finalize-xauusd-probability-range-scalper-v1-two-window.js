const fs = require('fs');
const path = require('path');

const historicalCandleStore = require('../src/services/historicalCandleStore');
const XauusdProbabilityRangeScalperV1 = require('../src/symbolCustom/logics/XauusdProbabilityRangeScalperV1');
const { runSymbolCustomBacktestSimulation } = require('../src/services/symbolCustomBacktestRunnerService');

const SYMBOL = 'XAUUSD';
const LOGIC_NAME = 'XAUUSD_PROBABILITY_RANGE_SCALPER_V1';
const INPUT_PATH = path.resolve(__dirname, '..', 'reports', 'xauusd-probability-range-scalper-v1-two-window-candidate-replay.json');
const OUTPUT_PATH = path.resolve(__dirname, '..', 'reports', 'xauusd-probability-range-scalper-v1-two-window-finalization.json');
const SOURCE_CANDIDATE_ID = 'parentMomentum_rank_8';
const REWARD_RISK_TRIALS = Object.freeze([0.98, 0.99, 1]);
const WINDOWS = Object.freeze({
  priorYear: { from: '2024-07-10T00:00:00.000Z', to: '2025-07-10T00:00:00.000Z' },
  targetYear: { from: '2025-07-10T00:00:00.000Z', to: '2026-07-10T00:00:00.000Z' },
  twoYear: { from: '2024-07-10T00:00:00.000Z', to: '2026-07-10T00:00:00.000Z' },
});
const TARGETS = Object.freeze({
  targetYear: { minTrades: 360, minWinRate: 0.65, minProfitFactorExclusive: 1.65 },
  twoYear: { minTrades: 720, minWinRate: 0.65, minProfitFactorExclusive: 1.65 },
});
const BASELINE_SPREAD = 0.25;
const STRESS_SPREAD = 0.35;
const SLIPPAGE = 0.002;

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

function passes(summary, target) {
  return summary.trades >= target.minTrades
    && summary.winRate >= target.minWinRate
    && summary.profitFactor > target.minProfitFactorExclusive;
}

function combinedScore(targetYear, twoYear) {
  const ratios = [
    targetYear.trades / TARGETS.targetYear.minTrades,
    targetYear.winRate / TARGETS.targetYear.minWinRate,
    targetYear.profitFactor / TARGETS.targetYear.minProfitFactorExclusive,
    twoYear.trades / TARGETS.twoYear.minTrades,
    twoYear.winRate / TARGETS.twoYear.minWinRate,
    twoYear.profitFactor / TARGETS.twoYear.minProfitFactorExclusive,
  ];
  return round((Math.min(...ratios) * 1000) + (ratios.reduce((sum, ratio) => sum + Math.min(ratio, 1.25), 0) * 10));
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
  const higher = cloneCandles(m15.candles, spreadPrice);
  return {
    candles: { setup, entry: setup, higher },
    coverage: {
      setup: { count: setup.length, first: setup[0]?.time || null, last: setup.at(-1)?.time || null },
      higher: { count: higher.length, first: higher[0]?.time || null, last: higher.at(-1)?.time || null },
    },
  };
}

function buildParameters(logic, rules, rewardRisk) {
  return {
    ...logic.getDefaultParameters(),
    enabled: true,
    candidateEngine: 'liquidity_probability_v1',
    entryMode: 'target_bucket_rules',
    targetBucketRules: rules,
    targetRewardRisk: rewardRisk,
    maxDailyTrades: 20,
    maxDailyLosses: 0,
    maxConsecutiveLosses: 0,
    cooldownBarsAfterAnyExit: 0,
    cooldownBarsAfterSL: 0,
    debugSignal: false,
  };
}

function buildSymbolCustom(parameters, suffix) {
  return {
    _id: `xauusd-probability-range-scalper-v1-final-${suffix}`,
    symbol: SYMBOL,
    symbolCustomName: LOGIC_NAME,
    displayName: 'XAUUSD Probability Range Scalper V1 Two Window Finalization',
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

async function run({ logic, candles, parameters, spreadPrice, suffix }) {
  const originalLog = console.log;
  console.log = () => {};
  try {
    const simulation = await runSymbolCustomBacktestSimulation({
      symbolCustom: buildSymbolCustom(parameters, suffix),
      logic,
      logicName: LOGIC_NAME,
      candles,
      parameters,
      costModel: {
        spread: spreadPrice,
        slippage: SLIPPAGE,
        commissionPerTrade: 0,
        source: `fixed_xauusd_spread_${spreadPrice}_slippage_${SLIPPAGE}`,
      },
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
  const sourceReport = JSON.parse(fs.readFileSync(INPUT_PATH, 'utf8'));
  const sourceCandidate = sourceReport.trialLedger.candidates.find((candidate) => candidate.id === SOURCE_CANDIDATE_ID);
  if (!sourceCandidate) throw new Error(`Missing source candidate ${SOURCE_CANDIDATE_ID}`);

  const logic = new XauusdProbabilityRangeScalperV1();
  const loaded = {
    targetYear: await loadWindow(WINDOWS.targetYear, BASELINE_SPREAD),
    twoYear: await loadWindow(WINDOWS.twoYear, BASELINE_SPREAD),
  };
  const trials = [];
  for (const rewardRisk of REWARD_RISK_TRIALS) {
    const parameters = buildParameters(logic, sourceCandidate.rules, rewardRisk);
    const targetYear = await run({
      logic,
      candles: loaded.targetYear.candles,
      parameters,
      spreadPrice: BASELINE_SPREAD,
      suffix: `${rewardRisk}-target-year`,
    });
    const targetYearPassed = passes(targetYear, TARGETS.targetYear);
    let twoYear = null;
    let twoYearPassed = false;
    if (targetYearPassed) {
      twoYear = await run({
        logic,
        candles: loaded.twoYear.candles,
        parameters,
        spreadPrice: BASELINE_SPREAD,
        suffix: `${rewardRisk}-two-year`,
      });
      twoYearPassed = passes(twoYear, TARGETS.twoYear);
    }
    const trial = {
      rewardRisk,
      targetYear,
      targetYearPassed,
      twoYear,
      twoYearPassed,
      bothTargetsPassed: targetYearPassed && twoYearPassed,
      score: twoYear ? combinedScore(targetYear, twoYear) : null,
    };
    trials.push(trial);
    console.log(`[XAU PRS two-window final] ${rewardRisk}R: target ${targetYear.trades}/${targetYear.winRate}/${targetYear.profitFactor}${twoYear ? `; two-year ${twoYear.trades}/${twoYear.winRate}/${twoYear.profitFactor}` : '; two-year skipped'}`);
  }
  trials.sort((left, right) => {
    if (Number(right.bothTargetsPassed) !== Number(left.bothTargetsPassed)) return Number(right.bothTargetsPassed) - Number(left.bothTargetsPassed);
    if (Number(right.targetYearPassed) !== Number(left.targetYearPassed)) return Number(right.targetYearPassed) - Number(left.targetYearPassed);
    return (right.score || -Infinity) - (left.score || -Infinity);
  });

  const selected = trials[0] || null;
  let diagnostics = null;
  if (selected?.bothTargetsPassed) {
    const priorYear = await loadWindow(WINDOWS.priorYear, BASELINE_SPREAD);
    const stressTargetYear = await loadWindow(WINDOWS.targetYear, STRESS_SPREAD);
    const stressTwoYear = await loadWindow(WINDOWS.twoYear, STRESS_SPREAD);
    const parameters = buildParameters(logic, sourceCandidate.rules, selected.rewardRisk);
    diagnostics = {
      priorYear: await run({ logic, candles: priorYear.candles, parameters, spreadPrice: BASELINE_SPREAD, suffix: 'selected-prior-year' }),
      targetYearSpread035: await run({ logic, candles: stressTargetYear.candles, parameters, spreadPrice: STRESS_SPREAD, suffix: 'selected-target-year-spread-035' }),
      twoYearSpread035: await run({ logic, candles: stressTwoYear.candles, parameters, spreadPrice: STRESS_SPREAD, suffix: 'selected-two-year-spread-035' }),
    };
    diagnostics.priorYearPassedAnnualTarget = passes(diagnostics.priorYear, TARGETS.targetYear);
    diagnostics.targetYearSpread035Passed = passes(diagnostics.targetYearSpread035, TARGETS.targetYear);
    diagnostics.twoYearSpread035Passed = passes(diagnostics.twoYearSpread035, TARGETS.twoYear);
  }

  const report = {
    generatedAt: new Date().toISOString(),
    elapsedSeconds: round((Date.now() - startedAt) / 1000, 2),
    researchStatus: 'same_dataset_two_window_focused_finalization',
    evidenceWarning: 'The state rules and reward/risk were selected with both windows visible. Passing both requested windows is target-search evidence, not independent OOS validation.',
    sourceCandidateId: SOURCE_CANDIDATE_ID,
    sourceCandidateReport: path.relative(path.resolve(__dirname, '..'), INPUT_PATH).replaceAll('\\', '/'),
    symbol: SYMBOL,
    logicName: LOGIC_NAME,
    windows: WINDOWS,
    targets: TARGETS,
    costModel: { spread: BASELINE_SPREAD, slippage: SLIPPAGE, commissionPerTrade: 0, candleSpreadPrice: BASELINE_SPREAD },
    rules: sourceCandidate.rules,
    ruleCount: sourceCandidate.rules.length,
    coverage: {
      targetYear: loaded.targetYear.coverage,
      twoYear: loaded.twoYear.coverage,
    },
    trialLedger: {
      rewardRiskTrials: REWARD_RISK_TRIALS.length,
      trials,
    },
    selected: selected && {
      rewardRisk: selected.rewardRisk,
      targetYear: selected.targetYear,
      targetYearPassed: selected.targetYearPassed,
      twoYear: selected.twoYear,
      twoYearPassed: selected.twoYearPassed,
      bothTargetsPassed: selected.bothTargetsPassed,
      diagnostics,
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
