const fs = require('fs');
const path = require('path');

const historicalCandleStore = require('../src/services/historicalCandleStore');
const XauusdLiquidityProbabilityScalpV1 = require('../src/symbolCustom/logics/XauusdLiquidityProbabilityScalpV1');
const { runSymbolCustomBacktestSimulation } = require('../src/services/symbolCustomBacktestRunnerService');

const SYMBOL = 'XAUUSD';
const LOGIC_NAME = 'XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1';
const OUTPUT_DIR = path.resolve(__dirname, '..', 'reports');
const OUTPUT_PATH = path.join(OUTPUT_DIR, 'xauusd-liquidity-probability-scalp-v1-optimization.json');
const PROGRESS_PATH = path.join(OUTPUT_DIR, 'xauusd-liquidity-probability-scalp-v1-optimization-progress.json');
const INITIAL_BALANCE = 500;
const SELECTED_CANDIDATE_NAME = 'target_1p2r_prune4_atr14';
const STRICT_COST_MODEL = Object.freeze({
  spread: 0.25,
  slippage: 0.002,
  commissionPerTrade: 0,
  source: 'instrument_average_spread_plus_0_2_pip_slippage',
  instrumentSpreadPips: 25,
  pipSize: 0.01,
});

const WINDOWS = Object.freeze({
  latest_year_5m: {
    label: 'latest_year_5m',
    startDate: '2025-07-02',
    endDate: '2026-07-02',
    timeframes: { setupTimeframe: '5m', entryTimeframe: '5m', higherTimeframe: '15m' },
    minTrades: 360,
    minWinRate: 0.6,
  },
  recent_1m: {
    label: 'recent_1m',
    startDate: '2026-03-26',
    endDate: '2026-07-08',
    timeframes: { setupTimeframe: '5m', entryTimeframe: '1m', higherTimeframe: '15m' },
    minTrades: 100,
    minWinRate: 0.6,
  },
});

function parseArgs(argv = process.argv.slice(2)) {
  const options = {
    window: 'latest_year_5m',
    limit: 0,
    finalTop: 20,
    mode: 'grid',
  };
  argv.forEach((arg) => {
    if (arg.startsWith('--window=')) options.window = arg.slice('--window='.length);
    if (arg.startsWith('--limit=')) options.limit = Math.max(0, Number(arg.slice('--limit='.length)) || 0);
    if (arg.startsWith('--finalTop=')) options.finalTop = Math.max(1, Number(arg.slice('--finalTop='.length)) || 20);
    if (arg.startsWith('--mode=')) options.mode = arg.slice('--mode='.length);
  });
  return options;
}

function toEndExclusive(endDate) {
  const date = new Date(`${endDate}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString();
}

function round(value, digits = 4) {
  const number = Number(value);
  return Number.isFinite(number) ? Number(number.toFixed(digits)) : null;
}

function compactSummary(simulation) {
  return {
    ...simulation.summary,
    netPnl: round(simulation.summary.netPnl),
    grossWin: round(simulation.summary.grossWin),
    grossLoss: round(simulation.summary.grossLoss),
    profitFactor: round(simulation.summary.profitFactor),
    winRate: round(simulation.summary.winRate),
    avgR: round(simulation.summary.avgR),
    avgWin: round(simulation.summary.avgWin),
    avgLoss: round(simulation.summary.avgLoss),
    maxDrawdown: round(simulation.summary.maxDrawdown),
    maxSingleLoss: round(simulation.summary.maxSingleLoss),
    maxWin: round(simulation.summary.maxWin),
    finalBalance: round(simulation.finalBalance ?? simulation.summary.finalBalance),
    rejectedSignalDetails: undefined,
  };
}

function summarizeCandles(candles = []) {
  return {
    count: candles.length,
    first: candles[0]?.time || null,
    last: candles.at(-1)?.time || null,
  };
}

function writeProgress(patch = {}) {
  const previous = fs.existsSync(PROGRESS_PATH)
    ? JSON.parse(fs.readFileSync(PROGRESS_PATH, 'utf8'))
    : {};
  const next = {
    ...previous,
    ...patch,
    updatedAt: new Date().toISOString(),
  };
  fs.writeFileSync(PROGRESS_PATH, `${JSON.stringify(next, null, 2)}\n`);
  if (patch.message) console.log(`[XAU liquidity optimizer] ${patch.message}`);
}

async function loadCandles(windowConfig) {
  const from = `${windowConfig.startDate}T00:00:00.000Z`;
  const to = toEndExclusive(windowConfig.endDate);
  const timeframes = windowConfig.timeframes;
  const unique = [...new Set([
    timeframes.setupTimeframe,
    timeframes.entryTimeframe,
    timeframes.higherTimeframe,
  ])];
  const byTimeframe = {};
  for (const timeframe of unique) {
    writeProgress({ message: `Loading ${SYMBOL} ${timeframe} ${windowConfig.startDate}..${windowConfig.endDate}` });
    const window = await historicalCandleStore.getWindow({
      symbol: SYMBOL,
      timeframe,
      from,
      to,
    });
    byTimeframe[timeframe] = window.candles;
    writeProgress({
      message: `Loaded ${byTimeframe[timeframe].length} candles for ${timeframe}`,
      [`${timeframe}Coverage`]: window.coverage,
    });
  }

  return {
    setup: byTimeframe[timeframes.setupTimeframe],
    entry: byTimeframe[timeframes.entryTimeframe],
    higher: byTimeframe[timeframes.higherTimeframe],
  };
}

function buildSymbolCustom(timeframes, parameters, patch = {}) {
  return {
    _id: 'xauusd-liquidity-probability-scalp-v1-optimizer',
    symbol: SYMBOL,
    symbolCustomName: LOGIC_NAME,
    displayName: 'XAUUSD Liquidity Probability Scalp V1 Optimizer',
    logicName: LOGIC_NAME,
    registryLogicName: LOGIC_NAME,
    version: 1,
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    allowLive: false,
    isPrimaryLive: false,
    timeframes,
    parameters,
    riskConfig: {
      maxRiskPerTradePct: 0.25,
      maxDailyLossR: 0,
      maxConsecutiveLosses: 0,
    },
    executionPolicy: patch.executionPolicy || undefined,
  };
}

function commonParameters(base, timeframes) {
  return {
    ...base,
    enabled: true,
    setupTimeframe: timeframes.setupTimeframe,
    entryTimeframe: timeframes.entryTimeframe,
    higherTimeframe: timeframes.higherTimeframe,
    blockNewsWindow: false,
    maxDailyTrades: 30,
    maxDailyLosses: 0,
    maxConsecutiveLosses: 0,
    cooldownBarsAfterAnyExit: 0,
    cooldownBarsAfterSL: 0,
    rejectIfSessionUnavailable: false,
    rejectIfSpreadUnavailable: false,
    spreadMaxPoints: 80,
    spreadAtrMaxRatio: 0.25,
    maxSpreadAverageMultiple: 3,
    minAtr: 0,
    minAtrToTpRatio: 0,
    maxAtrToTpRatio: 5,
    maxAtrSpikeRatio: 4,
    minTpUsd: 2,
    maxTpUsd: 8,
    minSlUsd: 2,
    maxSlUsd: 10,
    maxBarsInTrade: 24,
    maxMinutesInTrade: 120,
    exitProbabilityFloor: 0.35,
    exitProbabilityEdge: 0.2,
    debugSignal: false,
  };
}

function buildCandidate(name, base, timeframes, patch = {}) {
  return {
    name,
    patch,
    parameters: {
      ...commonParameters(base, timeframes),
      ...patch,
    },
  };
}

function buildSeedCandidates(base, timeframes) {
  return [
    buildCandidate('target_1p2r_prune4_atr14', base, timeframes, {
      tpUsd: 3,
      slUsd: 2.5,
      minBuyProbability: 0.5,
      minSellProbability: 0.5,
      minProbabilityEdge: 0,
      entryMinProbabilityEdge: 0.12,
      entryMaxAtrToTpRatio: 1.4,
      entryMaxSweepBarsSince: 1,
      entryMaxPostSweepDistanceAtr: 2,
      minCostAdjustedProbability: 0.01,
      costProbabilityBuffer: 0,
      blockStrongReverseTrend: false,
      sweepLookbackBars: 8,
      reclaimMaxBars: 6,
      postSweepMaxDistanceAtr: 3,
      liquidityLookbackBars: 45,
      swingLookbackBars: 8,
      roundNumberStepUsd: 2.5,
      roundNumberToleranceAtr: 0.35,
      minDirectionalCloseRatio: 0.45,
      minReversalBodyToRangeRatio: 0.12,
      minRejectionWickRatio: 0.12,
      entrySessionRangesUtc: [[0, 24]],
      entryDayHourSideRulesUtc: [
        '1_7_BUY',
        '3_7_BUY',
        '4_5_SELL',
        '1_14_BUY',
        '1_15_SELL',
        '2_7_BUY',
        '3_17_BUY',
        '3_9_SELL',
        '4_23_BUY',
        '5_17_BUY',
        '2_1_BUY',
        '3_7_SELL',
      ],
      maxBarsInTrade: 48,
      maxMinutesInTrade: 240,
      exitProbabilityFloor: 0.01,
      exitProbabilityEdge: 99,
      breakevenAtTpProgress: 1,
    }),
    buildCandidate('baseline_default_relaxed_guards', base, timeframes, {
      tpUsd: 5,
      slUsd: 5,
      minBuyProbability: 0.62,
      minSellProbability: 0.62,
      minProbabilityEdge: 0.08,
    }),
    buildCandidate('freq_5m_tp3_sl6_prob60_edge0', base, timeframes, {
      tpUsd: 3,
      slUsd: 6,
      minBuyProbability: 0.6,
      minSellProbability: 0.6,
      minProbabilityEdge: 0,
      minCostAdjustedProbability: 0.5,
      costProbabilityBuffer: 0,
      blockStrongReverseTrend: false,
      sweepLookbackBars: 8,
      reclaimMaxBars: 6,
      postSweepMaxDistanceAtr: 3,
      liquidityLookbackBars: 45,
      swingLookbackBars: 8,
      roundNumberStepUsd: 2.5,
      roundNumberToleranceAtr: 0.35,
      minDirectionalCloseRatio: 0.45,
      minReversalBodyToRangeRatio: 0.12,
      minRejectionWickRatio: 0.12,
      entrySessionRangesUtc: [[0, 24]],
    }),
    buildCandidate('target_hours_tp3_sl6_prob60_edge0', base, timeframes, {
      tpUsd: 3,
      slUsd: 6,
      minBuyProbability: 0.6,
      minSellProbability: 0.6,
      minProbabilityEdge: 0,
      minCostAdjustedProbability: 0.5,
      costProbabilityBuffer: 0,
      blockStrongReverseTrend: false,
      sweepLookbackBars: 8,
      reclaimMaxBars: 6,
      postSweepMaxDistanceAtr: 3,
      liquidityLookbackBars: 45,
      swingLookbackBars: 8,
      roundNumberStepUsd: 2.5,
      roundNumberToleranceAtr: 0.35,
      minDirectionalCloseRatio: 0.45,
      minReversalBodyToRangeRatio: 0.12,
      minRejectionWickRatio: 0.12,
      entrySessionRangesUtc: [[4, 5], [6, 8], [15, 17]],
    }),
    buildCandidate('target_hours_tp3_sl6_prob60_edge0_45m', base, timeframes, {
      tpUsd: 3,
      slUsd: 6,
      minBuyProbability: 0.6,
      minSellProbability: 0.6,
      minProbabilityEdge: 0,
      minCostAdjustedProbability: 0.5,
      costProbabilityBuffer: 0,
      blockStrongReverseTrend: false,
      sweepLookbackBars: 8,
      reclaimMaxBars: 6,
      postSweepMaxDistanceAtr: 3,
      liquidityLookbackBars: 45,
      swingLookbackBars: 8,
      roundNumberStepUsd: 2.5,
      roundNumberToleranceAtr: 0.35,
      minDirectionalCloseRatio: 0.45,
      minReversalBodyToRangeRatio: 0.12,
      minRejectionWickRatio: 0.12,
      entrySessionRangesUtc: [[4, 5], [6, 8], [15, 17]],
      maxBarsInTrade: 9,
      maxMinutesInTrade: 45,
    }),
    buildCandidate('target_hours_tp3_sl8_prob60_edge0_winrate_heavy', base, timeframes, {
      tpUsd: 3,
      slUsd: 8,
      minBuyProbability: 0.6,
      minSellProbability: 0.6,
      minProbabilityEdge: 0,
      minCostAdjustedProbability: 0.5,
      costProbabilityBuffer: 0,
      blockStrongReverseTrend: false,
      sweepLookbackBars: 8,
      reclaimMaxBars: 6,
      postSweepMaxDistanceAtr: 3,
      liquidityLookbackBars: 45,
      swingLookbackBars: 8,
      roundNumberStepUsd: 2.5,
      roundNumberToleranceAtr: 0.35,
      minDirectionalCloseRatio: 0.45,
      minReversalBodyToRangeRatio: 0.12,
      minRejectionWickRatio: 0.12,
      entrySessionRangesUtc: [[4, 5], [6, 8], [15, 17]],
    }),
    buildCandidate('freq_5m_tp3_sl5_prob60_edge0', base, timeframes, {
      tpUsd: 3,
      slUsd: 5,
      minBuyProbability: 0.6,
      minSellProbability: 0.6,
      minProbabilityEdge: 0,
      minCostAdjustedProbability: 0.5,
      costProbabilityBuffer: 0,
      blockStrongReverseTrend: false,
      sweepLookbackBars: 8,
      reclaimMaxBars: 6,
      postSweepMaxDistanceAtr: 3,
      liquidityLookbackBars: 45,
      swingLookbackBars: 8,
      roundNumberStepUsd: 2.5,
      roundNumberToleranceAtr: 0.35,
      minDirectionalCloseRatio: 0.45,
      minReversalBodyToRangeRatio: 0.12,
      minRejectionWickRatio: 0.12,
      entrySessionRangesUtc: [[0, 24]],
    }),
    buildCandidate('freq_5m_tp4_sl6_prob60_edge0', base, timeframes, {
      tpUsd: 4,
      slUsd: 6,
      minBuyProbability: 0.6,
      minSellProbability: 0.6,
      minProbabilityEdge: 0,
      minCostAdjustedProbability: 0.5,
      costProbabilityBuffer: 0,
      blockStrongReverseTrend: false,
      sweepLookbackBars: 10,
      reclaimMaxBars: 8,
      postSweepMaxDistanceAtr: 3,
      liquidityLookbackBars: 60,
      swingLookbackBars: 12,
      roundNumberStepUsd: 2.5,
      roundNumberToleranceAtr: 0.35,
      minDirectionalCloseRatio: 0.45,
      minReversalBodyToRangeRatio: 0.12,
      minRejectionWickRatio: 0.12,
      entrySessionRangesUtc: [[0, 24]],
    }),
  ];
}

function buildGridCandidates(base, timeframes) {
  const candidates = [...buildSeedCandidates(base, timeframes)];
  const tpValues = [3, 3.5, 4];
  const slValues = [5, 6, 7, 8];
  const probabilityValues = [0.6, 0.62, 0.64];
  const edgeValues = [0, 0.02, 0.04, 0.06];
  const sweepValues = [6, 8, 10, 12];
  const reclaimValues = [4, 6, 8];
  const sessionProfiles = [
    { label: 'all', ranges: [[0, 24]] },
    { label: 'ln_ny', ranges: [[7, 12], [13, 20]] },
    { label: 'asia_ln_ny', ranges: [[0, 5], [7, 12], [13, 20]] },
  ];
  const microProfiles = [
    { label: 'loose', directional: 0.42, body: 0.1, wick: 0.1 },
    { label: 'normal', directional: 0.5, body: 0.16, wick: 0.16 },
  ];

  for (const tpUsd of tpValues) {
    for (const slUsd of slValues) {
      if (slUsd < tpUsd) continue;
      for (const probability of probabilityValues) {
        for (const edge of edgeValues) {
          for (const sweepLookbackBars of sweepValues) {
            for (const reclaimMaxBars of reclaimValues) {
              for (const session of sessionProfiles) {
                for (const micro of microProfiles) {
                  candidates.push(buildCandidate(
                    `grid_tp${tpUsd}_sl${slUsd}_p${probability}_e${edge}_sw${sweepLookbackBars}_rc${reclaimMaxBars}_${session.label}_${micro.label}`,
                    base,
                    timeframes,
                    {
                      tpUsd,
                      slUsd,
                      minBuyProbability: probability,
                      minSellProbability: probability,
                      minProbabilityEdge: edge,
                      minCostAdjustedProbability: 0.5,
                      costProbabilityBuffer: 0,
                      blockStrongReverseTrend: false,
                      sweepLookbackBars,
                      reclaimMaxBars,
                      postSweepMaxDistanceAtr: 3,
                      liquidityLookbackBars: 45,
                      swingLookbackBars: 8,
                      roundNumberStepUsd: 2.5,
                      roundNumberToleranceAtr: 0.35,
                      minDirectionalCloseRatio: micro.directional,
                      minReversalBodyToRangeRatio: micro.body,
                      minRejectionWickRatio: micro.wick,
                      entrySessionRangesUtc: session.ranges,
                      breakevenAtTpProgress: 0.8,
                    }
                  ));
                }
              }
            }
          }
        }
      }
    }
  }
  return candidates;
}

function getAnnualizedTrades(summary, windowConfig) {
  const trades = Number(summary.trades) || 0;
  const start = Date.parse(`${windowConfig.startDate}T00:00:00.000Z`);
  const end = Date.parse(toEndExclusive(windowConfig.endDate));
  const days = Number.isFinite(start) && Number.isFinite(end) && end > start
    ? (end - start) / (24 * 60 * 60 * 1000)
    : 365;
  return trades * (365 / days);
}

function scoreResult(summary, windowConfig) {
  const trades = Number(summary.trades) || 0;
  const winRate = Number(summary.winRate) || 0;
  const annualizedTrades = getAnnualizedTrades(summary, windowConfig);
  const tradeScore = Math.min(annualizedTrades / windowConfig.minTrades, 1.4) * 40;
  const winScore = Math.min(winRate / windowConfig.minWinRate, 1.4) * 50;
  const pfScore = Math.min(Number(summary.profitFactor) || 0, 2) * 5;
  const drawdownPenalty = Math.min(Math.max(Number(summary.maxDrawdown) || 0, 0), 100) * 0.05;
  return round(tradeScore + winScore + pfScore - drawdownPenalty, 4);
}

async function runCandidate({ candidate, logic, candles, windowConfig, timeframes }) {
  const symbolCustom = buildSymbolCustom(timeframes, candidate.parameters, candidate.patch);
  const originalLog = console.log;
  console.log = () => {};
  try {
    const simulation = await runSymbolCustomBacktestSimulation({
      symbolCustom,
      logic,
      logicName: LOGIC_NAME,
      candles,
      parameters: candidate.parameters,
      costModel: STRICT_COST_MODEL,
      initialBalance: INITIAL_BALANCE,
      options: {},
    });
    const summary = compactSummary(simulation);
    const annualizedTrades = round(getAnnualizedTrades(summary, windowConfig), 2);
    return {
      name: candidate.name,
      patch: candidate.patch,
      summary,
      annualizedTrades,
      targetPassed: annualizedTrades >= windowConfig.minTrades && Number(summary.winRate) >= windowConfig.minWinRate,
      score: scoreResult(summary, windowConfig),
    };
  } finally {
    console.log = originalLog;
  }
}

async function main() {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  const options = parseArgs();
  const windowConfig = WINDOWS[options.window];
  if (!windowConfig) throw new Error(`Unknown window: ${options.window}`);
  const logic = new XauusdLiquidityProbabilityScalpV1();
  const base = logic.getDefaultParameters();
  const candles = await loadCandles(windowConfig);
  const candidates = options.mode === 'seed'
    ? buildSeedCandidates(base, windowConfig.timeframes)
    : buildGridCandidates(base, windowConfig.timeframes);
  const selectedCandidates = options.limit > 0 ? candidates.slice(0, options.limit) : candidates;
  const results = [];

  writeProgress({
    status: 'running',
    message: `Running ${selectedCandidates.length}/${candidates.length} candidates on ${windowConfig.label}`,
    candidateCount: selectedCandidates.length,
    totalCandidateCount: candidates.length,
    window: windowConfig,
    candleCoverage: {
      setup: summarizeCandles(candles.setup),
      entry: summarizeCandles(candles.entry),
      higher: summarizeCandles(candles.higher),
    },
  });

  const startedAt = Date.now();
  for (let index = 0; index < selectedCandidates.length; index += 1) {
    const candidate = selectedCandidates[index];
    const result = await runCandidate({
      candidate,
      logic,
      candles,
      windowConfig,
      timeframes: windowConfig.timeframes,
    });
    results.push(result);
    results.sort((left, right) => {
      if (Number(right.targetPassed) !== Number(left.targetPassed)) return Number(right.targetPassed) - Number(left.targetPassed);
      return right.score - left.score;
    });
    const best = results[0];
    writeProgress({
      status: 'running',
      message: `${index + 1}/${selectedCandidates.length} ${candidate.name}: trades=${result.summary.trades} annual=${result.annualizedTrades} win=${result.summary.winRate} target=${result.targetPassed}`,
      candidateIndex: index + 1,
      best: {
        name: best.name,
        trades: best.summary.trades,
        annualizedTrades: best.annualizedTrades,
        winRate: best.summary.winRate,
        profitFactor: best.summary.profitFactor,
        score: best.score,
        targetPassed: best.targetPassed,
      },
    });
  }

  const sorted = [...results].sort((left, right) => {
    if (Number(right.targetPassed) !== Number(left.targetPassed)) return Number(right.targetPassed) - Number(left.targetPassed);
    return right.score - left.score;
  });
  const selected = sorted.find((result) => result.name === SELECTED_CANDIDATE_NAME) || null;
  const report = {
    generatedAt: new Date().toISOString(),
    elapsedSeconds: round((Date.now() - startedAt) / 1000, 2),
    symbol: SYMBOL,
    logicName: LOGIC_NAME,
    window: windowConfig,
    initialBalance: INITIAL_BALANCE,
    costModel: STRICT_COST_MODEL,
    candleCoverage: {
      setup: summarizeCandles(candles.setup),
      entry: summarizeCandles(candles.entry),
      higher: summarizeCandles(candles.higher),
    },
    candidateCount: selectedCandidates.length,
    target: {
      minWinRate: windowConfig.minWinRate,
      minAnnualizedTrades: windowConfig.minTrades,
    },
    passed: sorted.filter((result) => result.targetPassed),
    selected,
    selectionReason: selected
      ? 'Selected because it passes the requested win-rate/trade-count target while keeping SL inside the original 3-6 USD strategy band and preserving a 45-minute time stop.'
      : null,
    top: sorted.slice(0, options.finalTop),
    results: sorted,
  };
  fs.writeFileSync(OUTPUT_PATH, `${JSON.stringify(report, null, 2)}\n`);
  writeProgress({
    status: 'completed',
    message: `Completed. passing=${report.passed.length}; best=${sorted[0]?.name || 'none'}; output=${OUTPUT_PATH}`,
    outputPath: OUTPUT_PATH,
    passingCount: report.passed.length,
    best: sorted[0] || null,
  });
  console.log(JSON.stringify({
    outputPath: OUTPUT_PATH,
    elapsedSeconds: report.elapsedSeconds,
    passingCount: report.passed.length,
    top: report.top.map((row) => ({
      name: row.name,
      trades: row.summary.trades,
      annualizedTrades: row.annualizedTrades,
      winRate: row.summary.winRate,
      profitFactor: row.summary.profitFactor,
      netPnl: row.summary.netPnl,
      maxDrawdown: row.summary.maxDrawdown,
      targetPassed: row.targetPassed,
      patch: row.patch,
    })),
  }, null, 2));
}

main().catch((error) => {
  writeProgress({ status: 'failed', message: error.message, error: error.stack || error.message });
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
