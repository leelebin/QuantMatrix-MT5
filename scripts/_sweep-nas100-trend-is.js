const fs = require('fs');
const path = require('path');
const Nas100TrendPullbackContinuationV1 = require('../src/symbolCustom/logics/Nas100TrendPullbackContinuationV1');
const { DEFAULT_SYMBOL_CUSTOM_DRAFTS } = require('../src/config/defaultSymbolCustoms');
const { runSymbolCustomBacktestSimulation } = require('../src/services/symbolCustomBacktestRunnerService');

const NAME = 'NAS100_TREND_PULLBACK_CONTINUATION_V1';
const cacheDir = path.resolve(__dirname, '..', 'reports', '_nas100-candle-cache');
const endMs = Date.parse('2026-01-01T00:00:00.000Z');
const load = (name) => JSON.parse(fs.readFileSync(path.join(cacheDir, name), 'utf8'));
const candles = {
  entry: load('nas100-5m-2022-2026.json').filter((row) => Date.parse(row.time) < endMs),
  setup: load('nas100-15m-2022-2026.json').filter((row) => Date.parse(row.time) < endMs),
  higher: load('nas100-1h-2022-2026.json').filter((row) => Date.parse(row.time) < endMs),
};
const baseRecord = DEFAULT_SYMBOL_CUSTOM_DRAFTS.find((row) => row.symbolCustomName === NAME);
const variants = [
  { label: 'extension_075_110', parameters: { minEntryExtensionAtr: 0.75, maxEntryExtensionAtr: 1.1 } },
  { label: 'extension_080_110', parameters: { minEntryExtensionAtr: 0.8, maxEntryExtensionAtr: 1.1 } },
  { label: 'extension_085_110', parameters: { minEntryExtensionAtr: 0.85, maxEntryExtensionAtr: 1.1 } },
  { label: 'extension_090_110', parameters: { minEntryExtensionAtr: 0.9, maxEntryExtensionAtr: 1.1 } },
  { label: 'extension_095_110', parameters: { minEntryExtensionAtr: 0.95, maxEntryExtensionAtr: 1.1 } },
  { label: 'extension_090_115', parameters: { minEntryExtensionAtr: 0.9, maxEntryExtensionAtr: 1.15 } },
  { label: 'extension_090_120', parameters: { minEntryExtensionAtr: 0.9, maxEntryExtensionAtr: 1.2 } },
  { label: 'extension_090_body025', parameters: { minEntryExtensionAtr: 0.9, maxEntryExtensionAtr: 1.1, minTurnBodyAtr: 0.25 } },
  { label: 'extension_090_depth140', parameters: { minEntryExtensionAtr: 0.9, maxEntryExtensionAtr: 1.1, maxPullbackDepthAtr: 1.4 } },
];

function summary(trades) {
  const grossWinR = trades.filter((trade) => trade.rMultiple > 0).reduce((sum, trade) => sum + trade.rMultiple, 0);
  const grossLossR = -trades.filter((trade) => trade.rMultiple < 0).reduce((sum, trade) => sum + trade.rMultiple, 0);
  return {
    trades: trades.length,
    profitFactorR: grossLossR > 0 ? Number((grossWinR / grossLossR).toFixed(4)) : null,
    avgR: trades.length ? Number((trades.reduce((sum, trade) => sum + trade.rMultiple, 0) / trades.length).toFixed(4)) : null,
    maxConsecutiveLosses: trades.reduce((state, trade) => {
      state.current = trade.rMultiple < 0 ? state.current + 1 : 0;
      state.max = Math.max(state.max, state.current);
      return state;
    }, { current: 0, max: 0 }).max,
  };
}

(async () => {
  const results = [];
  for (const variant of variants) {
    const symbolCustom = JSON.parse(JSON.stringify(baseRecord));
    symbolCustom.parameters = { ...symbolCustom.parameters, ...variant.parameters };
    const startedAt = Date.now();
    const simulation = await runSymbolCustomBacktestSimulation({
      symbolCustom,
      logic: new Nas100TrendPullbackContinuationV1(),
      logicName: NAME,
      candles,
      parameters: symbolCustom.parameters,
      costModel: { spread: 0.015, slippage: 0.002, commissionPerTrade: 0 },
      initialBalance: 10000,
      options: {},
    });
    const row = {
      label: variant.label,
      overrides: variant.parameters,
      elapsedSeconds: Number(((Date.now() - startedAt) / 1000).toFixed(2)),
      full2025: summary(simulation.trades),
      h1_2025: summary(simulation.trades.filter((trade) => trade.entryTime < '2025-07-01')),
      h2_2025: summary(simulation.trades.filter((trade) => trade.entryTime >= '2025-07-01')),
      buy: summary(simulation.trades.filter((trade) => trade.side === 'BUY')),
      sell: summary(simulation.trades.filter((trade) => trade.side === 'SELL')),
    };
    results.push(row);
    console.log(JSON.stringify(row));
  }
  const report = { generatedAt: new Date().toISOString(), methodology: '2025 in-sample structural parameter neighborhood; no UTC hour search', candleCounts: Object.fromEntries(Object.entries(candles).map(([key, rows]) => [key, rows.length])), results };
  const outputPath = path.resolve(__dirname, '..', 'reports', 'nas100-trend-pullback-continuation-v1-is-sweep.json');
  fs.writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(outputPath);
})().catch((error) => {
  console.error(error.stack || error.message);
  process.exit(1);
});