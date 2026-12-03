const fs = require('fs');
const path = require('path');
const Nas100TrendPullbackContinuationV1 = require('../src/symbolCustom/logics/Nas100TrendPullbackContinuationV1');
const { DEFAULT_SYMBOL_CUSTOM_DRAFTS } = require('../src/config/defaultSymbolCustoms');
const { runSymbolCustomBacktestSimulation } = require('../src/services/symbolCustomBacktestRunnerService');

const NAME = 'NAS100_TREND_PULLBACK_CONTINUATION_V1';
const cacheDir = path.resolve(__dirname, '..', 'reports', '_nas100-candle-cache');
const load = (file) => JSON.parse(fs.readFileSync(path.join(cacheDir, file), 'utf8'));
const allCandles = {
  entry: load('nas100-5m-2022-2026.json'),
  setup: load('nas100-15m-2022-2026.json'),
  higher: load('nas100-1h-2022-2026.json'),
};
const baseRecord = DEFAULT_SYMBOL_CUSTOM_DRAFTS.find((row) => row.symbolCustomName === NAME);
const OBSERVED_SPREAD_POINTS = 2.9;
const OBSERVED_SLIPPAGE_POINTS = 0.1;
const candidateParameters = {
  ...baseRecord.parameters,
  minEntryExtensionAtr: 0.85,
  maxEntryExtensionAtr: 1.1,
  minHigherTrendSeparationAtr: 0.8,
};
const cases = [
  {
    label: 'guard_moderate_sl48_streak96',
    start: null,
    extension: 0.85,
    higherSeparation: 0.8,
    costMultiplier: 1,
    overrides: { cooldownBarsAfterSL: 48, lossStreakCooldownBars: 96 },
  },
  {
    label: 'guard_strict_sl96_streak192',
    start: null,
    extension: 0.85,
    higherSeparation: 0.8,
    costMultiplier: 1,
    overrides: { cooldownBarsAfterSL: 96, lossStreakCooldownBars: 192 },
  },
  {
    label: 'guard_session_sl144_streak288',
    start: null,
    extension: 0.85,
    higherSeparation: 0.8,
    costMultiplier: 1,
    overrides: { cooldownBarsAfterSL: 144, lossStreakCooldownBars: 288 },
  },
];

function filterEntry(start) {
  if (!start) return allCandles;
  const startMs = Date.parse(`${start}T00:00:00.000Z`);
  return {
    entry: allCandles.entry.filter((row) => Date.parse(row.time) >= startMs),
    setup: allCandles.setup,
    higher: allCandles.higher,
  };
}

function compactSummary(simulation) {
  const s = simulation.summary;
  return {
    trades: s.trades,
    wins: s.wins,
    losses: s.losses,
    netPnl: Number(s.netPnl.toFixed(4)),
    profitFactor: Number.isFinite(s.profitFactor) ? Number(s.profitFactor.toFixed(4)) : null,
    winRate: Number.isFinite(s.winRate) ? Number(s.winRate.toFixed(4)) : null,
    avgR: Number.isFinite(s.avgR) ? Number(s.avgR.toFixed(4)) : null,
    maxDrawdown: Number(s.maxDrawdown.toFixed(4)),
    maxDrawdownPct: Number((s.maxDrawdown / simulation.initialBalance * 100).toFixed(4)),
    maxConsecutiveLosses: s.maxConsecutiveLosses,
    rawSignals: s.rawSignals,
    openedSignals: s.openedSignals,
  };
}

function periodSummary(trades) {
  const grossWin = trades.filter((row) => row.rMultiple > 0).reduce((sum, row) => sum + row.rMultiple, 0);
  const grossLoss = -trades.filter((row) => row.rMultiple < 0).reduce((sum, row) => sum + row.rMultiple, 0);
  return {
    trades: trades.length,
    profitFactorR: grossLoss ? Number((grossWin / grossLoss).toFixed(4)) : null,
    avgR: trades.length ? Number((trades.reduce((sum, row) => sum + row.rMultiple, 0) / trades.length).toFixed(4)) : null,
  };
}

function buildWalkForward(trades) {
  const periods = {};
  for (const trade of trades) {
    const date = new Date(trade.entryTime);
    const quarter = Math.floor(date.getUTCMonth() / 3) + 1;
    const key = `${date.getUTCFullYear()}_Q${quarter}`;
    (periods[key] ||= []).push(trade);
  }
  return Object.fromEntries(Object.entries(periods).map(([key, rows]) => [key, periodSummary(rows)]));
}

(async () => {
  const results = [];
  for (const item of cases) {
    const symbolCustom = JSON.parse(JSON.stringify(baseRecord));
    symbolCustom.parameters = {
      ...candidateParameters,
      minEntryExtensionAtr: item.extension,
      minHigherTrendSeparationAtr: item.higherSeparation,
      ...(item.overrides || {}),
    };
    const multiplier = item.costMultiplier;
    const startedAt = Date.now();
    const simulation = await runSymbolCustomBacktestSimulation({
      symbolCustom,
      logic: new Nas100TrendPullbackContinuationV1(),
      logicName: NAME,
      candles: filterEntry(item.start),
      parameters: symbolCustom.parameters,
      costModel: {
        spread: OBSERVED_SPREAD_POINTS * multiplier,
        slippage: OBSERVED_SLIPPAGE_POINTS * multiplier,
        commissionPerTrade: 0,
      },
      initialBalance: 10000,
      options: {},
    });
    const result = {
      ...item,
      elapsedSeconds: Number(((Date.now() - startedAt) / 1000).toFixed(2)),
      summary: compactSummary(simulation),
      walkForward: buildWalkForward(simulation.trades),
      side: {
        BUY: periodSummary(simulation.trades.filter((trade) => trade.side === 'BUY')),
        SELL: periodSummary(simulation.trades.filter((trade) => trade.side === 'SELL')),
      },
    };
    results.push(result);
    console.log(JSON.stringify(result));
  }

  const report = {
    generatedAt: new Date().toISOString(),
    strategy: NAME,
    protectedEma50Touched: false,
    liveFlagsChanged: false,
    method: 'Closed-bar management-aligned validation. Baseline cost uses observed paper spread median 2.9 index points and 0.1 point slippage; 2026 reset and parameter/cost neighborhoods are reported without UTC-hour optimization.',
    dataCoverage: Object.fromEntries(Object.entries(allCandles).map(([key, rows]) => [key, { count: rows.length, first: rows[0]?.time, last: rows.at(-1)?.time }])),
    observedCostEvidence: { spreadPointsMedian: OBSERVED_SPREAD_POINTS, slippagePoints: OBSERVED_SLIPPAGE_POINTS },
    candidateParameters,
    cases: results,
  };
  const output = path.resolve(__dirname, '..', 'reports', 'nas100-trend-pullback-continuation-v1-loss-guard-validation-2026-06-23.json');
  fs.writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`);
  console.log(output);
})().catch((error) => {
  console.error(error.stack || error.message);
  process.exit(1);
});