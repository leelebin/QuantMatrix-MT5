const fs = require('fs');
const path = require('path');
const Nas100TrendPullbackContinuationV1 = require('../src/symbolCustom/logics/Nas100TrendPullbackContinuationV1');
const { DEFAULT_SYMBOL_CUSTOM_DRAFTS } = require('../src/config/defaultSymbolCustoms');
const { runSymbolCustomBacktestSimulation } = require('../src/services/symbolCustomBacktestRunnerService');

const NAME = 'NAS100_TREND_PULLBACK_CONTINUATION_V1';
const cacheDir = path.resolve(process.env.NAS100_CANDLE_CACHE_DIR || path.join(__dirname, '..', 'reports', '_nas100-candle-cache'));
const cacheManifestPath = path.join(cacheDir, 'source-manifest.json');
const candleSource = fs.existsSync(cacheManifestPath)
  ? JSON.parse(fs.readFileSync(cacheManifestPath, 'utf8'))
  : { scope: 'legacy_live_api_cache', readOnly: true };
const candles = {
  entry: JSON.parse(fs.readFileSync(path.join(cacheDir, 'nas100-5m-2022-2026.json'), 'utf8')),
  setup: JSON.parse(fs.readFileSync(path.join(cacheDir, 'nas100-15m-2022-2026.json'), 'utf8')),
  higher: JSON.parse(fs.readFileSync(path.join(cacheDir, 'nas100-1h-2022-2026.json'), 'utf8')),
};
const symbolCustom = JSON.parse(JSON.stringify(DEFAULT_SYMBOL_CUSTOM_DRAFTS.find((row) => row.symbolCustomName === NAME)));
symbolCustom.parameters = { ...symbolCustom.parameters, minEntryExtensionAtr: 0.85, maxEntryExtensionAtr: 1.1, minHigherTrendSeparationAtr: 0.8 };
const baseLogic = new Nas100TrendPullbackContinuationV1();
const reasonCounts = {};
const logic = {
  analyze(context) {
    const result = baseLogic.analyze(context);
    const key = result.reasonCode || result.signal || 'UNKNOWN';
    reasonCounts[key] = (reasonCounts[key] || 0) + 1;
    return result;
  },
};

function groupTrades(trades, keyFn) {
  const grouped = {};
  for (const trade of trades) {
    const key = keyFn(trade);
    const row = grouped[key] || { trades: 0, pnl: 0, wins: 0, losses: 0 };
    row.trades += 1;
    row.pnl += Number(trade.pnl || 0);
    if (Number(trade.pnl) > 0) row.wins += 1;
    if (Number(trade.pnl) < 0) row.losses += 1;
    grouped[key] = row;
  }
  for (const row of Object.values(grouped)) {
    row.pnl = Number(row.pnl.toFixed(4));
    row.winRate = row.trades ? Number((row.wins / row.trades).toFixed(4)) : 0;
  }
  return grouped;
}

(async () => {
  const startedAt = Date.now();
  const simulation = await runSymbolCustomBacktestSimulation({
    symbolCustom,
    logic,
    logicName: NAME,
    candles,
    parameters: symbolCustom.parameters,
    costModel: {
      spread: 2.9,
      slippage: 0.1,
      commissionPerTrade: 0,
      source: 'observed_paper_median_spread_2_9_plus_slippage_0_1',
    },
    initialBalance: 10000,
    options: {},
    onProgress: ({ percent, current, total }) => {
      if (percent % 10 === 0) process.stdout.write(`\r[Baseline] ${percent}% ${current}/${total}`);
    },
  });
  process.stdout.write('\n');
  const rejected = simulation.summary.rejectedSignalDetails || [];
  const rejectionCounts = rejected.reduce((acc, row) => {
    const key = row.reasonCode || 'UNKNOWN';
    acc[key] = (acc[key] || 0) + 1;
    return acc;
  }, {});
  const report = {
    generatedAt: new Date().toISOString(),
    elapsedSeconds: Number(((Date.now() - startedAt) / 1000).toFixed(2)),
    candleSource: {
      scope: candleSource.scope || 'unknown',
      server: candleSource.server || null,
      accountMode: candleSource.accountMode || null,
      readOnly: candleSource.readOnly !== false,
      cacheDir,
    },
    candleCounts: Object.fromEntries(Object.entries(candles).map(([key, rows]) => [key, rows.length])),
    candleRanges: Object.fromEntries(Object.entries(candles).map(([key, rows]) => [key, { first: rows[0]?.time, last: rows.at(-1)?.time }])),
    parameters: symbolCustom.parameters,
    costModel: simulation.costModelUsed,
    summary: { ...simulation.summary, rejectedSignalDetails: undefined },
    rejectionCounts,
    reasonCounts,
    byYear: groupTrades(simulation.trades, (trade) => String(trade.entryTime || '').slice(0, 4)),
    byHalfYear: groupTrades(simulation.trades, (trade) => {
      const date = new Date(trade.entryTime);
      return `${date.getUTCFullYear()}_H${date.getUTCMonth() < 6 ? 1 : 2}`;
    }),
    bySide: groupTrades(simulation.trades, (trade) => trade.side),
    byExitReason: groupTrades(simulation.trades, (trade) => trade.exitReason),
    trades: simulation.trades,
  };
  const out = path.resolve(process.env.NAS100_DIAGNOSTICS_OUTPUT || path.join(__dirname, '..', 'reports', 'nas100-trend-pullback-continuation-v1-management-diagnostics-2026-06-23.json'));
  fs.writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({ out, ...report, trades: undefined, parameters: undefined }, null, 2));
})().catch((error) => {
  console.error(error.stack || error.message);
  process.exit(1);
});