const fs = require('fs');
const path = require('path');

const historicalCandleStore = require('../src/services/historicalCandleStore');
const XauusdProbabilityRangeScalperV1 = require('../src/symbolCustom/logics/XauusdProbabilityRangeScalperV1');
const { runSymbolCustomBacktestSimulation } = require('../src/services/symbolCustomBacktestRunnerService');

const SYMBOL = 'XAUUSD';
const LOGIC_NAME = 'XAUUSD_PROBABILITY_RANGE_SCALPER_V1';
const OUTPUT_PATH = path.resolve(__dirname, '..', 'reports', 'xauusd-probability-range-scalper-v1-liquidity-research.json');
const INITIAL_BALANCE = 500;
const BASELINE_SPREAD_USD = 0.25;
const BASELINE_COST_MODEL = Object.freeze({
  spread: BASELINE_SPREAD_USD,
  slippage: 0.002,
  commissionPerTrade: 0,
  source: 'fixed_xauusd_spread_0.25_slippage_0.002',
});
const TIMEFRAMES = Object.freeze({
  setupTimeframe: '5m',
  entryTimeframe: '5m',
  higherTimeframe: '15m',
});
const WINDOWS = Object.freeze({
  discovery: { from: '2024-07-10T00:00:00.000Z', to: '2025-03-10T00:00:00.000Z' },
  tuning: { from: '2025-03-10T00:00:00.000Z', to: '2025-07-10T00:00:00.000Z' },
  gateYear: { from: '2025-07-10T00:00:00.000Z', to: '2026-07-10T00:00:00.000Z' },
});
const TARGET = Object.freeze({ minTrades: 360, minWinRate: 0.65, minProfitFactor: 1.65 });

function round(value, digits = 6) {
  const number = Number(value);
  return Number.isFinite(number) ? Number(number.toFixed(digits)) : null;
}

function parseArgs(argv = process.argv.slice(2)) {
  const options = { actualTuningRuns: 12, gateRuns: 6 };
  argv.forEach((argument) => {
    if (argument.startsWith('--actualTuningRuns=')) {
      options.actualTuningRuns = Math.max(1, Number(argument.split('=')[1]) || 12);
    }
    if (argument.startsWith('--gateRuns=')) {
      options.gateRuns = Math.max(1, Number(argument.split('=')[1]) || 6);
    }
  });
  return options;
}

function compactSummary(summary = {}) {
  return {
    trades: Number(summary.trades) || 0,
    wins: Number(summary.wins) || 0,
    losses: Number(summary.losses) || 0,
    winRate: round(summary.winRate),
    profitFactor: round(summary.profitFactor),
    netPnl: round(summary.netPnl),
    grossWin: round(summary.grossWin),
    grossLoss: round(summary.grossLoss),
    avgR: round(summary.avgR),
    maxDrawdown: round(summary.maxDrawdown),
    maxConsecutiveLosses: Number(summary.maxConsecutiveLosses) || 0,
    rawSignals: Number(summary.rawSignals) || 0,
    openedSignals: Number(summary.openedSignals) || 0,
    rejectedSignals: Number(summary.rejectedSignals) || 0,
  };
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
    winRate: trades.length ? wins.length / trades.length : null,
    profitFactor: grossLoss > 0 ? grossWin / grossLoss : null,
    netPnl: grossWin - grossLoss,
    grossWin,
    grossLoss,
  };
}

function getRuleKey(trade = {}) {
  return trade.executionSignal?.metadata?.targetBucketRule || null;
}

function aggregateRuleStats(trades = []) {
  const stats = new Map();
  trades.forEach((trade) => {
    const key = getRuleKey(trade);
    if (!key) return;
    const bucket = stats.get(key) || { key, trades: 0, wins: 0, losses: 0, grossWin: 0, grossLoss: 0, netPnl: 0 };
    const pnl = Number(trade.pnl) || 0;
    bucket.trades += 1;
    bucket.netPnl += pnl;
    if (pnl > 0) {
      bucket.wins += 1;
      bucket.grossWin += pnl;
    } else if (pnl < 0) {
      bucket.losses += 1;
      bucket.grossLoss += Math.abs(pnl);
    }
    stats.set(key, bucket);
  });
  return [...stats.values()].map((bucket) => ({
    ...bucket,
    winRate: bucket.trades ? bucket.wins / bucket.trades : null,
    profitFactor: bucket.grossLoss > 0 ? bucket.grossWin / bucket.grossLoss : null,
    smoothedWinRate: (bucket.wins + 4 * 0.5) / (bucket.trades + 4),
  }));
}

function annualizeTrades(trades, window) {
  const days = (Date.parse(window.to) - Date.parse(window.from)) / (24 * 60 * 60 * 1000);
  return days > 0 ? trades * (365 / days) : trades;
}

function passesTarget(summary, annualizedTrades) {
  return annualizedTrades >= TARGET.minTrades
    && Number(summary.winRate) >= TARGET.minWinRate
    && Number(summary.profitFactor) > TARGET.minProfitFactor;
}

function scoreTarget(summary, annualizedTrades) {
  const tradesScore = Math.min(annualizedTrades / TARGET.minTrades, 1.5) * 25;
  const winScore = Math.min((Number(summary.winRate) || 0) / TARGET.minWinRate, 1.5) * 45;
  const pfScore = Math.min((Number(summary.profitFactor) || 0) / TARGET.minProfitFactor, 1.5) * 30;
  return round(tradesScore + winScore + pfScore, 6);
}

function buildParameterGrid() {
  const candidates = [];
  const seen = new Set();
  for (const minSupport of [4, 6, 8, 10, 12, 15, 20]) {
    for (const minWinRate of [0.5, 0.54, 0.58, 0.62, 0.66, 0.7]) {
      for (const minProfitFactor of [1, 1.2, 1.4, 1.6, 2]) {
        const id = `support${minSupport}_wr${minWinRate}_pf${minProfitFactor}`;
        if (!seen.has(id)) {
          seen.add(id);
          candidates.push({ id, minSupport, minWinRate, minProfitFactor });
        }
      }
    }
  }
  return candidates;
}

function selectRules(ruleStats, candidate) {
  return ruleStats
    .filter((rule) => rule.trades >= candidate.minSupport)
    .filter((rule) => rule.smoothedWinRate >= candidate.minWinRate)
    .filter((rule) => Number(rule.profitFactor) >= candidate.minProfitFactor)
    .sort((left, right) => {
      if (right.smoothedWinRate !== left.smoothedWinRate) return right.smoothedWinRate - left.smoothedWinRate;
      if (right.trades !== left.trades) return right.trades - left.trades;
      return left.key.localeCompare(right.key);
    })
    .map((rule) => rule.key);
}

function uniqueCandidates(candidates) {
  const seen = new Set();
  return candidates.filter((candidate) => {
    const identity = candidate.rules.join('\n');
    if (!candidate.rules.length || seen.has(identity)) return false;
    seen.add(identity);
    return true;
  });
}

function cloneCandlesWithSpread(candles, spreadPrice) {
  return candles.map((candle) => ({ ...candle, spreadPrice }));
}

async function loadWindow(window, spreadPrice = BASELINE_SPREAD_USD) {
  const m5 = await historicalCandleStore.getWindow({
    symbol: SYMBOL,
    timeframe: '5m',
    from: window.from,
    to: window.to,
  });
  const m15 = await historicalCandleStore.getWindow({
    symbol: SYMBOL,
    timeframe: '15m',
    from: window.from,
    to: window.to,
  });
  return {
    setup: cloneCandlesWithSpread(m5.candles, spreadPrice),
    entry: cloneCandlesWithSpread(m5.candles, spreadPrice),
    higher: cloneCandlesWithSpread(m15.candles, spreadPrice),
    coverage: {
      setup: { count: m5.candles.length, first: m5.candles[0]?.time || null, last: m5.candles.at(-1)?.time || null },
      higher: { count: m15.candles.length, first: m15.candles[0]?.time || null, last: m15.candles.at(-1)?.time || null },
    },
  };
}

function buildSymbolCustom(parameters) {
  return {
    _id: 'xauusd-probability-range-scalper-v1-research',
    symbol: SYMBOL,
    symbolCustomName: LOGIC_NAME,
    displayName: 'XAUUSD Probability Range Scalper V1 Research',
    logicName: LOGIC_NAME,
    registryLogicName: LOGIC_NAME,
    version: 1,
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    allowLive: false,
    isPrimaryLive: false,
    timeframes: TIMEFRAMES,
    parameters,
    riskConfig: {
      maxRiskPerTradePct: 0.15,
      maxDailyLossR: 0,
      maxConsecutiveLosses: 0,
      allowAggressiveMinLot: true,
    },
  };
}

async function runSimulation({ logic, candles, parameters, entryDelayBars = 0 }) {
  const originalLog = console.log;
  console.log = () => {};
  try {
    return await runSymbolCustomBacktestSimulation({
      symbolCustom: buildSymbolCustom(parameters),
      logic,
      logicName: LOGIC_NAME,
      candles,
      parameters,
      costModel: BASELINE_COST_MODEL,
      initialBalance: INITIAL_BALANCE,
      options: { entryDelayBars },
    });
  } finally {
    console.log = originalLog;
  }
}

function compactCandidate(candidate, summary, annualizedTrades) {
  return {
    id: candidate.id,
    minSupport: candidate.minSupport,
    minWinRate: candidate.minWinRate,
    minProfitFactor: candidate.minProfitFactor,
    ruleCount: candidate.rules.length,
    rules: candidate.rules,
    summary: Object.fromEntries(Object.entries(summary).map(([key, value]) => [key, round(value)])),
    annualizedTrades: round(annualizedTrades, 2),
    targetPassed: passesTarget(summary, annualizedTrades),
    score: scoreTarget(summary, annualizedTrades),
  };
}

async function main() {
  const options = parseArgs();
  const startedAt = Date.now();
  const logic = new XauusdProbabilityRangeScalperV1();
  const base = {
    ...logic.getDefaultParameters(),
    enabled: true,
    debugSignal: false,
    maxDailyTrades: 20,
    maxDailyLosses: 0,
    maxConsecutiveLosses: 0,
    cooldownBarsAfterAnyExit: 0,
    cooldownBarsAfterSL: 0,
  };

  console.log('[XAU PRS] Loading discovery, tuning, and gate-year candles');
  const discoveryCandles = await loadWindow(WINDOWS.discovery);
  const tuningCandles = await loadWindow(WINDOWS.tuning);
  const gateCandles = await loadWindow(WINDOWS.gateYear);

  console.log('[XAU PRS] Running liquidity-candidate baselines');
  const discoveryBaseline = await runSimulation({ logic, candles: discoveryCandles, parameters: base });
  const tuningBaseline = await runSimulation({ logic, candles: tuningCandles, parameters: base });
  const gateBaseline = await runSimulation({ logic, candles: gateCandles, parameters: base });

  const ruleStats = aggregateRuleStats(discoveryBaseline.trades);
  const tuningTrades = tuningBaseline.trades;
  const approximate = uniqueCandidates(buildParameterGrid().map((candidate) => {
    const rules = selectRules(ruleStats, candidate);
    const allowed = new Set(rules);
    const filtered = tuningTrades.filter((trade) => allowed.has(getRuleKey(trade)));
    const summary = summarizeTrades(filtered);
    const annualizedTrades = annualizeTrades(summary.trades, WINDOWS.tuning);
    return compactCandidate({ ...candidate, rules }, summary, annualizedTrades);
  })).sort((left, right) => {
    if (Number(right.targetPassed) !== Number(left.targetPassed)) return Number(right.targetPassed) - Number(left.targetPassed);
    return right.score - left.score;
  });

  console.log(`[XAU PRS] Replaying ${Math.min(options.actualTuningRuns, approximate.length)} target candidates on tuning window`);
  const actualTuning = [];
  for (const candidate of approximate.slice(0, options.actualTuningRuns)) {
    const parameters = {
      ...base,
      entryMode: 'target_bucket_rules',
      targetBucketRules: candidate.rules,
    };
    const simulation = await runSimulation({ logic, candles: tuningCandles, parameters });
    const summary = compactSummary(simulation.summary);
    const annualizedTrades = annualizeTrades(summary.trades, WINDOWS.tuning);
    actualTuning.push({
      ...candidate,
      summary,
      annualizedTrades: round(annualizedTrades, 2),
      targetPassed: passesTarget(summary, annualizedTrades),
      score: scoreTarget(summary, annualizedTrades),
    });
    console.log(`[XAU PRS] ${candidate.id}: ${summary.trades} trades, WR ${summary.winRate}, PF ${summary.profitFactor}`);
  }
  actualTuning.sort((left, right) => {
    if (Number(right.targetPassed) !== Number(left.targetPassed)) return Number(right.targetPassed) - Number(left.targetPassed);
    return right.score - left.score;
  });

  console.log(`[XAU PRS] Replaying ${Math.min(options.gateRuns, actualTuning.length)} finalists on one-year gate`);
  const gateResults = [];
  for (const candidate of uniqueCandidates(actualTuning).slice(0, options.gateRuns)) {
    const parameters = {
      ...base,
      entryMode: 'target_bucket_rules',
      targetBucketRules: candidate.rules,
    };
    const simulation = await runSimulation({ logic, candles: gateCandles, parameters });
    const summary = compactSummary(simulation.summary);
    const annualizedTrades = annualizeTrades(summary.trades, WINDOWS.gateYear);
    gateResults.push({
      ...candidate,
      summary,
      annualizedTrades: round(annualizedTrades, 2),
      targetPassed: passesTarget(summary, annualizedTrades),
      score: scoreTarget(summary, annualizedTrades),
      tradeSample: simulation.trades.slice(0, 3).map((trade) => ({
        entryTime: trade.entryTime,
        exitTime: trade.exitTime,
        side: trade.side,
        pnl: round(trade.pnl),
        exitReason: trade.exitReason,
        targetBucketRule: getRuleKey(trade),
        executionCost: trade.executionCost,
      })),
    });
    console.log(`[XAU PRS] gate ${candidate.id}: ${summary.trades} trades, WR ${summary.winRate}, PF ${summary.profitFactor}`);
  }
  gateResults.sort((left, right) => {
    if (Number(right.targetPassed) !== Number(left.targetPassed)) return Number(right.targetPassed) - Number(left.targetPassed);
    return right.score - left.score;
  });

  const selected = gateResults[0] || null;
  const report = {
    generatedAt: new Date().toISOString(),
    elapsedSeconds: round((Date.now() - startedAt) / 1000, 2),
    symbol: SYMBOL,
    logicName: LOGIC_NAME,
    version: 1,
    researchStatus: 'discovery_and_same_dataset_target_search',
    finalUntouchedHoldout: null,
    evidenceWarning: 'The gate-year was already observed in the basic baseline and is used again for target selection. Passing it is a discovery target result, not independent OOS validation.',
    target: TARGET,
    timeframes: TIMEFRAMES,
    costModel: BASELINE_COST_MODEL,
    spreadContract: {
      candleSpreadPrice: BASELINE_SPREAD_USD,
      note: 'Candle copies carry spreadPrice=0.25 so the execution kernel cannot reinterpret raw spread=25 as 0.025 USD.',
    },
    windows: WINDOWS,
    coverage: {
      discovery: discoveryCandles.coverage,
      tuning: tuningCandles.coverage,
      gateYear: gateCandles.coverage,
    },
    trialLedger: {
      parameterGridTrials: buildParameterGrid().length,
      uniqueApproximateRuleSets: approximate.length,
      actualTuningRuns: actualTuning.length,
      gateYearRuns: gateResults.length,
      totalRecordedTrials: 3 + approximate.length + actualTuning.length + gateResults.length,
      baseline: {
        discovery: compactSummary(discoveryBaseline.summary),
        tuning: compactSummary(tuningBaseline.summary),
        gateYear: compactSummary(gateBaseline.summary),
      },
      approximateCandidates: approximate,
      actualTuningCandidates: actualTuning,
      gateYearCandidates: gateResults,
    },
    discoveryRuleSupport: {
      totalObservedRules: ruleStats.length,
      supportAtLeast20: ruleStats.filter((rule) => rule.trades >= 20).length,
      supportAtLeast10: ruleStats.filter((rule) => rule.trades >= 10).length,
      lowSupportBelow10: ruleStats.filter((rule) => rule.trades < 10).length,
      rules: ruleStats.sort((left, right) => right.trades - left.trades).map((rule) => ({
        key: rule.key,
        trades: rule.trades,
        wins: rule.wins,
        losses: rule.losses,
        winRate: round(rule.winRate),
        smoothedWinRate: round(rule.smoothedWinRate),
        profitFactor: round(rule.profitFactor),
        netPnl: round(rule.netPnl),
      })),
    },
    selected,
  };

  fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
  fs.writeFileSync(OUTPUT_PATH, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({
    outputPath: OUTPUT_PATH,
    elapsedSeconds: report.elapsedSeconds,
    trials: report.trialLedger.totalRecordedTrials,
    selected: selected && {
      id: selected.id,
      ruleCount: selected.ruleCount,
      annualizedTrades: selected.annualizedTrades,
      summary: selected.summary,
      targetPassed: selected.targetPassed,
    },
  }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
