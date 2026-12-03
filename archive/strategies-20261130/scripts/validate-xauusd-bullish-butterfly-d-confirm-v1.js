const XauusdBullishButterflyDConfirmV1 = require(
  '../src/symbolCustom/logics/XauusdBullishButterflyDConfirmV1'
);
const { DEFAULT_SYMBOL_CUSTOM_DRAFTS } = require('../src/config/defaultSymbolCustoms');
const historicalCandleStore = require('../src/services/historicalCandleStore');
const {
  runSymbolCustomBacktestSimulation,
  EXECUTION_MODE_STRATEGY_ONLY,
} = require('../src/services/symbolCustomBacktestRunnerService');

const NAME = 'XAUUSD_BULLISH_BUTTERFLY_D_CONFIRM_V1';
const HOLDOUT_START = '2026-07-01T00:00:00.000Z';
const WINDOWS = Object.freeze([
  {
    name: 'design',
    from: '2024-07-09T00:00:00.000Z',
    to: '2025-07-09T00:00:00.000Z',
  },
  {
    name: 'sequential_validation',
    from: '2025-07-09T00:00:00.000Z',
    to: HOLDOUT_START,
  },
]);
const COSTS = Object.freeze([
  {
    name: 'baseline',
    spread: 0.26,
    slippage: 0.002,
    commissionPerTrade: 0,
  },
  {
    name: 'stress',
    spread: 0.35,
    slippage: 0.004,
    commissionPerTrade: 0,
  },
]);

function finite(value) {
  return Number.isFinite(Number(value)) ? Number(Number(value).toFixed(6)) : null;
}

function summarize(simulation) {
  const summary = simulation.summary || {};
  return {
    trades: summary.trades,
    wins: summary.wins,
    losses: summary.losses,
    rawSignals: summary.rawSignals,
    openedSignals: summary.openedSignals,
    winRate: finite(summary.winRate),
    netPnl: finite(summary.netPnl),
    profitFactor: finite(summary.profitFactor),
    avgR: finite(summary.avgR),
    maxDrawdown: finite(summary.maxDrawdown),
    maxConsecutiveLosses: summary.maxConsecutiveLosses,
    exitReasons: simulation.trades.reduce((counts, trade) => {
      const key = trade.exitReason || 'UNKNOWN';
      counts[key] = (counts[key] || 0) + 1;
      return counts;
    }, {}),
  };
}

function addObservedSpread(candles, spread) {
  return candles.map((candle) => ({ ...candle, spreadPrice: spread }));
}

function compactCoverage(coverage) {
  return {
    target: coverage.target,
    dataExtent: coverage.dataExtent,
    complete: coverage.complete,
    missingRanges: coverage.missingRanges,
    failedRanges: coverage.failedRanges,
  };
}

async function loadWindow(window, spread) {
  if (Date.parse(window.to) > Date.parse(HOLDOUT_START)) {
    throw new Error(`Refusing to open reserved holdout candles after ${HOLDOUT_START}`);
  }
  const [m5, m15] = await Promise.all([
    historicalCandleStore.getWindow({
      symbol: 'XAUUSD',
      timeframe: '5m',
      from: window.from,
      to: window.to,
    }),
    historicalCandleStore.getWindow({
      symbol: 'XAUUSD',
      timeframe: '15m',
      from: window.from,
      to: window.to,
    }),
  ]);
  const entry = addObservedSpread(m5.candles, spread);
  return {
    candles: {
      setup: entry,
      entry,
      higher: addObservedSpread(m15.candles, spread),
    },
    coverage: {
      m5: compactCoverage(m5.coverage),
      m15: compactCoverage(m15.coverage),
    },
  };
}

async function main() {
  const baseRecord = DEFAULT_SYMBOL_CUSTOM_DRAFTS.find((record) => record.symbolCustomName === NAME);
  if (!baseRecord) throw new Error(`${NAME} is not present in default SymbolCustom drafts`);

  const results = [];
  for (const window of WINDOWS) {
    for (const cost of COSTS) {
      const loaded = await loadWindow(window, cost.spread);
      const simulation = await runSymbolCustomBacktestSimulation({
        symbolCustom: JSON.parse(JSON.stringify(baseRecord)),
        logic: new XauusdBullishButterflyDConfirmV1(),
        logicName: NAME,
        candles: loaded.candles,
        parameters: baseRecord.parameters,
        costModel: {
          spread: cost.spread,
          slippage: cost.slippage,
          commissionPerTrade: cost.commissionPerTrade,
          source: `frozen_${cost.name}_xauusd_price_units`,
        },
        initialBalance: 10000,
        options: {
          entryDelayBars: 0,
          executionMode: EXECUTION_MODE_STRATEGY_ONLY,
          sourceCandleTimeZone: 'UTC',
          tradeStartTime: window.from,
          tradeEndTime: window.to,
        },
      });
      results.push({
        window,
        cost,
        candleCounts: Object.fromEntries(
          Object.entries(loaded.candles).map(([key, rows]) => [key, rows.length])
        ),
        candleRanges: Object.fromEntries(
          Object.entries(loaded.candles).map(([key, rows]) => [key, {
            first: rows[0]?.time || null,
            last: rows.at(-1)?.time || null,
          }])
        ),
        coverage: loaded.coverage,
        summary: summarize(simulation),
        trades: simulation.trades.map((trade) => ({
          side: trade.side,
          entryTime: trade.entryTime,
          exitTime: trade.exitTime,
          entryPrice: finite(trade.entryPrice),
          exitPrice: finite(trade.exitPrice),
          sl: finite(trade.sl),
          tp: finite(trade.tp),
          quantity: finite(trade.quantity),
          pnl: finite(trade.pnl),
          rMultiple: finite(trade.rMultiple),
          exitReason: trade.exitReason,
          patternKey: trade.executionSignal?.metadata?.patternKey || null,
        })),
      });
    }
  }

  process.stdout.write(`${JSON.stringify({
    generatedAt: new Date().toISOString(),
    strategy: NAME,
    decisionBoundary: 'IMPLEMENT_RESEARCH_ONLY',
    holdout: {
      startsAt: HOLDOUT_START,
      candleBytesOpened: false,
    },
    parameters: baseRecord.parameters,
    riskConfig: baseRecord.riskConfig,
    results,
  }, null, 2)}\n`);
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
