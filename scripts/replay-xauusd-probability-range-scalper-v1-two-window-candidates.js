const fs = require('fs');
const path = require('path');

const historicalCandleStore = require('../src/services/historicalCandleStore');
const XauusdProbabilityRangeScalperV1 = require('../src/symbolCustom/logics/XauusdProbabilityRangeScalperV1');
const { runSymbolCustomBacktestSimulation } = require('../src/services/symbolCustomBacktestRunnerService');

const SYMBOL = 'XAUUSD';
const LOGIC_NAME = 'XAUUSD_PROBABILITY_RANGE_SCALPER_V1';
const INPUT_PATH = path.resolve(__dirname, '..', 'reports', 'xauusd-probability-range-scalper-v1-two-window-state-search.json');
const OUTPUT_PATH = path.resolve(__dirname, '..', 'reports', 'xauusd-probability-range-scalper-v1-two-window-candidate-replay.json');
const WINDOWS = Object.freeze({
  priorYear: { from: '2024-07-10T00:00:00.000Z', to: '2025-07-10T00:00:00.000Z' },
  targetYear: { from: '2025-07-10T00:00:00.000Z', to: '2026-07-10T00:00:00.000Z' },
  twoYear: { from: '2024-07-10T00:00:00.000Z', to: '2026-07-10T00:00:00.000Z' },
});
const TARGETS = Object.freeze({
  targetYear: { minTrades: 360, minWinRate: 0.65, minProfitFactorExclusive: 1.65 },
  twoYear: { minTrades: 720, minWinRate: 0.65, minProfitFactorExclusive: 1.65 },
});
const COST_MODEL = Object.freeze({ spread: 0.25, slippage: 0.002, commissionPerTrade: 0 });
const PRIMARY_REPLAY_COUNT = 8;
const FALLBACK_REPLAY_COUNT = 6;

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

function targetScore(targetYear, twoYear) {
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

async function loadWindow(window, spreadPrice = COST_MODEL.spread) {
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

function buildParameters(logic, rules) {
  return {
    ...logic.getDefaultParameters(),
    enabled: true,
    candidateEngine: 'liquidity_probability_v1',
    entryMode: 'target_bucket_rules',
    targetBucketRules: rules,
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
    _id: `xauusd-probability-range-scalper-v1-candidate-${suffix}`,
    symbol: SYMBOL,
    symbolCustomName: LOGIC_NAME,
    displayName: 'XAUUSD Probability Range Scalper V1 Two Window Candidate',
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
        slippage: COST_MODEL.slippage,
        commissionPerTrade: COST_MODEL.commissionPerTrade,
        source: `fixed_xauusd_spread_${spreadPrice}_slippage_0.002`,
      },
      initialBalance: 500,
      options: { entryDelayBars: 0 },
    });
    return compactSummary(simulation.summary);
  } finally {
    console.log = originalLog;
  }
}

function getCandidates(searchReport, projection, limit) {
  const search = searchReport.searches.find((entry) => entry.projection === projection);
  return (search?.finalists || []).filter((candidate) => candidate.targetPassed).slice(0, limit).map((candidate) => ({
    id: `${projection}_rank_${candidate.rank}`,
    projection,
    sourceRank: candidate.rank,
    rules: candidate.rules,
    approximate: candidate.approximate,
  }));
}

async function replayCandidates({ logic, candidates, loaded, actualReplays }) {
  for (const candidate of candidates) {
    const parameters = buildParameters(logic, candidate.rules);
    const targetYear = await run({
      logic,
      candles: loaded.targetYear.candles,
      parameters,
      spreadPrice: COST_MODEL.spread,
      suffix: `${candidate.id}-target-year`,
    });
    const targetYearPassed = passes(targetYear, TARGETS.targetYear);
    let twoYear = null;
    let twoYearPassed = false;
    if (targetYearPassed) {
      twoYear = await run({
        logic,
        candles: loaded.twoYear.candles,
        parameters,
        spreadPrice: COST_MODEL.spread,
        suffix: `${candidate.id}-two-year`,
      });
      twoYearPassed = passes(twoYear, TARGETS.twoYear);
    }
    const replay = {
      ...candidate,
      ruleCount: candidate.rules.length,
      actual: { targetYear, targetYearPassed, twoYear, twoYearPassed },
      bothTargetsPassed: targetYearPassed && twoYearPassed,
      score: twoYear ? targetScore(targetYear, twoYear) : null,
    };
    actualReplays.push(replay);
    console.log(`[XAU PRS candidate replay] ${candidate.id}: target ${targetYear.trades}/${targetYear.winRate}/${targetYear.profitFactor}${twoYear ? `; two-year ${twoYear.trades}/${twoYear.winRate}/${twoYear.profitFactor}` : '; two-year skipped'}`);
  }
}

async function main() {
  const startedAt = Date.now();
  const searchReport = JSON.parse(fs.readFileSync(INPUT_PATH, 'utf8'));
  const logic = new XauusdProbabilityRangeScalperV1();
  const loaded = {
    targetYear: await loadWindow(WINDOWS.targetYear),
    twoYear: await loadWindow(WINDOWS.twoYear),
  };
  const actualReplays = [];

  await replayCandidates({
    logic,
    candidates: getCandidates(searchReport, 'parentMomentum', PRIMARY_REPLAY_COUNT),
    loaded,
    actualReplays,
  });

  if (!actualReplays.some((candidate) => candidate.bothTargetsPassed)) {
    await replayCandidates({
      logic,
      candidates: getCandidates(searchReport, 'parentAtrMomentum', FALLBACK_REPLAY_COUNT),
      loaded,
      actualReplays,
    });
  }

  actualReplays.sort((left, right) => {
    if (Number(right.bothTargetsPassed) !== Number(left.bothTargetsPassed)) return Number(right.bothTargetsPassed) - Number(left.bothTargetsPassed);
    if (Number(right.actual.targetYearPassed) !== Number(left.actual.targetYearPassed)) return Number(right.actual.targetYearPassed) - Number(left.actual.targetYearPassed);
    return (right.score || -Infinity) - (left.score || -Infinity);
  });
  const selected = actualReplays[0] || null;
  let selectedDiagnostics = null;
  if (selected?.bothTargetsPassed) {
    const priorYear = await loadWindow(WINDOWS.priorYear);
    const stressTargetYear = await loadWindow(WINDOWS.targetYear, 0.35);
    const parameters = buildParameters(logic, selected.rules);
    selectedDiagnostics = {
      priorYear: await run({
        logic,
        candles: priorYear.candles,
        parameters,
        spreadPrice: COST_MODEL.spread,
        suffix: `${selected.id}-prior-year`,
      }),
      targetYearSpread035: await run({
        logic,
        candles: stressTargetYear.candles,
        parameters,
        spreadPrice: 0.35,
        suffix: `${selected.id}-target-year-spread-035`,
      }),
    };
    selectedDiagnostics.priorYearPassedAnnualTarget = passes(selectedDiagnostics.priorYear, TARGETS.targetYear);
    selectedDiagnostics.targetYearSpread035Passed = passes(selectedDiagnostics.targetYearSpread035, TARGETS.targetYear);
  }

  const report = {
    generatedAt: new Date().toISOString(),
    elapsedSeconds: round((Date.now() - startedAt) / 1000, 2),
    researchStatus: 'same_dataset_two_window_candidate_replay',
    evidenceWarning: 'Both windows selected these rules. Passing results remain discovery evidence and are not independent OOS validation.',
    sourceSearch: path.relative(path.resolve(__dirname, '..'), INPUT_PATH).replaceAll('\\', '/'),
    symbol: SYMBOL,
    logicName: LOGIC_NAME,
    windows: WINDOWS,
    targets: TARGETS,
    costModel: { ...COST_MODEL, candleSpreadPrice: COST_MODEL.spread },
    coverage: {
      targetYear: loaded.targetYear.coverage,
      twoYear: loaded.twoYear.coverage,
    },
    trialLedger: {
      actualReplayCount: actualReplays.length,
      candidates: actualReplays,
    },
    selected: selected && {
      id: selected.id,
      projection: selected.projection,
      rules: selected.rules,
      ruleCount: selected.ruleCount,
      targetYear: selected.actual.targetYear,
      targetYearPassed: selected.actual.targetYearPassed,
      twoYear: selected.actual.twoYear,
      twoYearPassed: selected.actual.twoYearPassed,
      bothTargetsPassed: selected.bothTargetsPassed,
      diagnostics: selectedDiagnostics,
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
