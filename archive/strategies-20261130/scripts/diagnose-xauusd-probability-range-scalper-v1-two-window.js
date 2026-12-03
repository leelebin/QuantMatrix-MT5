const fs = require('fs');
const path = require('path');

const historicalCandleStore = require('../src/services/historicalCandleStore');
const XauusdProbabilityRangeScalperV1 = require('../src/symbolCustom/logics/XauusdProbabilityRangeScalperV1');
const { runSymbolCustomBacktestSimulation } = require('../src/services/symbolCustomBacktestRunnerService');

const SYMBOL = 'XAUUSD';
const LOGIC_NAME = 'XAUUSD_PROBABILITY_RANGE_SCALPER_V1';
const VERIFY_FROZEN_DEFAULT_ONLY = process.env.XAU_PRS_VERIFY_FROZEN_DEFAULT === '1';
const OUTPUT_PATH = path.resolve(
  __dirname,
  '..',
  'reports',
  VERIFY_FROZEN_DEFAULT_ONLY
    ? 'xauusd-probability-range-scalper-v1-frozen-default-verification.json'
    : 'xauusd-probability-range-scalper-v1-two-window-diagnostic.json'
);
const WINDOWS = Object.freeze({
  priorYear: { from: '2024-07-10T00:00:00.000Z', to: '2025-07-10T00:00:00.000Z' },
  targetYear: { from: '2025-07-10T00:00:00.000Z', to: '2026-07-10T00:00:00.000Z' },
  twoYear: { from: '2024-07-10T00:00:00.000Z', to: '2026-07-10T00:00:00.000Z' },
});
const COST_MODEL = Object.freeze({ spread: 0.25, slippage: 0.002, commissionPerTrade: 0 });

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
    grossWin: round(grossWin),
    grossLoss: round(grossLoss),
    netPnl: round(grossWin - grossLoss),
  };
}

function getRuleParts(trade = {}) {
  const rule = trade.executionSignal?.metadata?.targetBucketRule;
  const parts = String(rule || '').split('|');
  return parts.length === 6 ? parts : null;
}

function getProjectionKey(trade, projection) {
  const parts = getRuleParts(trade);
  if (!parts) return null;
  const indexes = {
    parent: [0, 1, 2],
    parentAtr: [0, 1, 2, 3],
    parentVwap: [0, 1, 2, 4],
    parentMomentum: [0, 1, 2, 5],
    parentAtrVwap: [0, 1, 2, 3, 4],
    parentAtrMomentum: [0, 1, 2, 3, 5],
    parentVwapMomentum: [0, 1, 2, 4, 5],
    exact: [0, 1, 2, 3, 4, 5],
  }[projection];
  return indexes ? indexes.map((index) => parts[index]).join('|') : null;
}

function buildGroupStats(trades, projection) {
  const groups = new Map();
  trades.forEach((trade) => {
    const key = getProjectionKey(trade, projection);
    if (!key) return;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(trade);
  });
  return [...groups.entries()]
    .map(([key, groupTrades]) => ({ key, ...summarizeTrades(groupTrades) }))
    .sort((left, right) => right.trades - left.trades || String(left.key).localeCompare(String(right.key)));
}

function cloneCandles(candles, spreadPrice = COST_MODEL.spread) {
  return candles.map((candle) => ({ ...candle, spreadPrice }));
}

async function loadWindow(window) {
  const [m5, m15] = await Promise.all([
    historicalCandleStore.getWindow({ symbol: SYMBOL, timeframe: '5m', from: window.from, to: window.to }),
    historicalCandleStore.getWindow({ symbol: SYMBOL, timeframe: '15m', from: window.from, to: window.to }),
  ]);
  const setup = cloneCandles(m5.candles);
  const higher = cloneCandles(m15.candles);
  return {
    candles: { setup, entry: setup, higher },
    coverage: {
      setup: { count: setup.length, first: setup[0]?.time || null, last: setup.at(-1)?.time || null },
      higher: { count: higher.length, first: higher[0]?.time || null, last: higher.at(-1)?.time || null },
    },
  };
}

function buildSymbolCustom(parameters, suffix) {
  return {
    _id: `xauusd-probability-range-scalper-v1-two-window-${suffix}`,
    symbol: SYMBOL,
    symbolCustomName: LOGIC_NAME,
    displayName: 'XAUUSD Probability Range Scalper V1 Two Window Diagnostic',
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

async function run({ logic, candles, parameters, suffix }) {
  const originalLog = console.log;
  console.log = () => {};
  try {
    return await runSymbolCustomBacktestSimulation({
      symbolCustom: buildSymbolCustom(parameters, suffix),
      logic,
      logicName: LOGIC_NAME,
      candles,
      parameters,
      costModel: {
        ...COST_MODEL,
        source: 'fixed_xauusd_spread_0.25_slippage_0.002',
      },
      initialBalance: 500,
      options: { entryDelayBars: 0 },
    });
  } finally {
    console.log = originalLog;
  }
}

function buildParameters(logic, patch = {}) {
  return {
    ...logic.getDefaultParameters(),
    enabled: true,
    candidateEngine: 'liquidity_probability_v1',
    entryMode: 'target_bucket_rules',
    maxDailyTrades: 20,
    maxDailyLosses: 0,
    maxConsecutiveLosses: 0,
    cooldownBarsAfterAnyExit: 0,
    cooldownBarsAfterSL: 0,
    debugSignal: false,
    ...patch,
  };
}

function buildDiagnostics(trades) {
  return {
    summary: summarizeTrades(trades),
    parent: buildGroupStats(trades, 'parent'),
    parentAtr: buildGroupStats(trades, 'parentAtr'),
    parentVwap: buildGroupStats(trades, 'parentVwap'),
    parentMomentum: buildGroupStats(trades, 'parentMomentum'),
    parentAtrVwap: buildGroupStats(trades, 'parentAtrVwap'),
    parentAtrMomentum: buildGroupStats(trades, 'parentAtrMomentum'),
    parentVwapMomentum: buildGroupStats(trades, 'parentVwapMomentum'),
    exact: buildGroupStats(trades, 'exact'),
  };
}

async function main() {
  const startedAt = Date.now();
  const logic = new XauusdProbabilityRangeScalperV1();
  const currentParameters = buildParameters(logic);
  const allParentParameters = buildParameters(logic, { entryMode: 'interpretable_models' });
  const loaded = {};
  const results = {};

  const activeWindows = VERIFY_FROZEN_DEFAULT_ONLY
    ? { targetYear: WINDOWS.targetYear, twoYear: WINDOWS.twoYear }
    : WINDOWS;
  for (const [windowName, window] of Object.entries(activeWindows)) {
    loaded[windowName] = await loadWindow(window);
    const current = await run({
      logic,
      candles: loaded[windowName].candles,
      parameters: currentParameters,
      suffix: `${windowName}-current`,
    });
    const allParents = VERIFY_FROZEN_DEFAULT_ONLY ? null : await run({
      logic,
      candles: loaded[windowName].candles,
      parameters: allParentParameters,
      suffix: `${windowName}-all-parents`,
    });
    results[windowName] = {
      coverage: loaded[windowName].coverage,
      currentDefault: compactSummary(current.summary),
      allParentBaseline: allParents ? compactSummary(allParents.summary) : null,
      diagnostics: allParents ? buildDiagnostics(allParents.trades) : null,
    };
    console.log(`[XAU PRS diagnostic] ${windowName} current: ${results[windowName].currentDefault.trades} trades, WR ${results[windowName].currentDefault.winRate}, PF ${results[windowName].currentDefault.profitFactor}`);
    if (allParents) {
      console.log(`[XAU PRS diagnostic] ${windowName} all parents: ${results[windowName].allParentBaseline.trades} trades, WR ${results[windowName].allParentBaseline.winRate}, PF ${results[windowName].allParentBaseline.profitFactor}`);
    }
  }

  const report = {
    generatedAt: new Date().toISOString(),
    elapsedSeconds: round((Date.now() - startedAt) / 1000, 2),
    researchStatus: VERIFY_FROZEN_DEFAULT_ONLY ? 'frozen_default_two_window_verification' : 'two_window_diagnostic_only',
    evidenceWarning: 'Both annual windows are visible during this diagnostic. Any later rules selected from these diagnostics are discovery evidence, not independent OOS validation.',
    symbol: SYMBOL,
    logicName: LOGIC_NAME,
    windows: WINDOWS,
    costModel: { ...COST_MODEL, candleSpreadPrice: COST_MODEL.spread },
    parameters: {
      currentDefault: currentParameters,
      allParentBaseline: allParentParameters,
    },
    results,
  };
  fs.mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
  fs.writeFileSync(OUTPUT_PATH, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({ outputPath: OUTPUT_PATH, elapsedSeconds: report.elapsedSeconds }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
