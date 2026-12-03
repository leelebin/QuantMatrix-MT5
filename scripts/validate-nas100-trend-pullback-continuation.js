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
  { label: 'neighbor_extension_085_separation_060_full', start: null, extension: 0.85, higherSeparation: 0.6, costMultiplier: 1 },
  { label: 'candidate_extension_085_separation_080_full', start: null, extension: 0.85, higherSeparation: 0.8, costMultiplier: 1 },
  { label: 'neighbor_extension_085_separation_100_full', start: null, extension: 0.85, higherSeparation: 1.0, costMultiplier: 1 },
  { label: 'neighbor_extension_090_separation_080_full', start: null, extension: 0.9, higherSeparation: 0.8, costMultiplier: 1 },
  { label: 'neighbor_turn_volume_090_full', start: null, extension: 0.85, higherSeparation: 0.8, costMultiplier: 1, overrides: { maxTurnRelativeVolume: 0.9 } },
  { label: 'neighbor_turn_volume_110_full', start: null, extension: 0.85, higherSeparation: 0.8, costMultiplier: 1, overrides: { maxTurnRelativeVolume: 1.1 } },
  { label: 'control_turn_volume_disabled_full', start: null, extension: 0.85, higherSeparation: 0.8, costMultiplier: 1, overrides: { useTurnVolumeCap: false } },
  { label: 'candidate_2025_is', start: '2025-01-14', end: '2025-12-31', extension: 0.85, higherSeparation: 0.8, costMultiplier: 1 },
  { label: 'candidate_2026_oos_reset', start: '2026-01-01', extension: 0.85, higherSeparation: 0.8, costMultiplier: 1 },
  { label: 'candidate_cost_1_5x_full', start: null, extension: 0.85, higherSeparation: 0.8, costMultiplier: 1.5 },
  { label: 'candidate_cost_2x_full', start: null, extension: 0.85, higherSeparation: 0.8, costMultiplier: 2 },
  { label: 'candidate_cost_3x_full', start: null, extension: 0.85, higherSeparation: 0.8, costMultiplier: 3 },
];
const caseArgument = process.argv.slice(2).find((value) => value.startsWith('--case='));
const requestedCase = process.env.NAS100_VALIDATION_CASE
  || (caseArgument ? caseArgument.slice('--case='.length) : null);
const selectedCases = requestedCase ? cases.filter((item) => item.label === requestedCase) : cases;
const writeReport = !requestedCase
  || process.argv.includes('--write-report')
  || process.env.NAS100_VALIDATION_WRITE_REPORT === 'true';
if (requestedCase && !selectedCases.length) {
  throw new Error(`Unknown validation case: ${requestedCase}`);
}

function filterEntry(start, end) {
  if (!start && !end) return allCandles;
  const startMs = start ? Date.parse(`${start}T00:00:00.000Z`) : -Infinity;
  const endMs = end ? Date.parse(`${end}T23:59:59.999Z`) : Infinity;
  return {
    entry: allCandles.entry.filter((row) => {
      const epoch = Date.parse(row.time);
      return epoch >= startMs && epoch <= endMs;
    }),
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

function buildEntryModuleSummary(trades) {
  const grouped = {};
  for (const trade of trades) {
    const key = trade.executionSignal?.metadata?.entryModule || 'UNKNOWN';
    (grouped[key] ||= []).push(trade);
  }
  return Object.fromEntries(Object.entries(grouped).map(([key, rows]) => [key, periodSummary(rows)]));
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
  for (const item of selectedCases) {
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
      candles: filterEntry(item.start, item.end),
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
      entryModules: buildEntryModuleSummary(simulation.trades),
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
    method: 'Closed-bar management-aligned validation with DST-safe New York opening-range guard and controlled-turn max relative volume 1.0 over 20 M5 bars. Baseline cost uses observed paper spread median 2.9 index points and 0.1 point slippage; fixed 2025 IS, reset 2026 OOS, parameter/volume neighborhoods, disabled-filter control, and cost stress are reported without UTC-hour optimization. Unproven secondary pullback entries are disabled.',
    candleSource: {
      scope: candleSource.scope || 'unknown',
      server: candleSource.server || null,
      accountMode: candleSource.accountMode || null,
      readOnly: candleSource.readOnly !== false,
      cacheDir,
    },
    dataCoverage: Object.fromEntries(Object.entries(allCandles).map(([key, rows]) => [key, { count: rows.length, first: rows[0]?.time, last: rows.at(-1)?.time }])),
    observedCostEvidence: { spreadPointsMedian: OBSERVED_SPREAD_POINTS, slippagePoints: OBSERVED_SLIPPAGE_POINTS },
    candidateParameters,
    focusedCase: requestedCase,
    rejectedExperiments: {
      establishedTrendPullback: {
        decision: 'DISABLED_BY_DEFAULT_NO_EDGE',
        broadDefinition: {
          is2025: { totalTrades: 104, moduleTrades: 92, moduleProfitFactorR: 0.6774, moduleAvgR: -0.2128 },
          oos2026: { totalTrades: 61, moduleTrades: 56, moduleProfitFactorR: 0.7846, moduleAvgR: -0.1465 },
        },
        emaTouchAndCounterTrendDefinition: {
          is2025: { totalTrades: 48, moduleTrades: 31, moduleProfitFactorR: 0.5804, moduleAvgR: -0.2892 },
          oos2026: { status: 'NOT_RUN_AFTER_IS_REJECTION' },
        },
        rationale: 'Both theory-driven versions were negative in fixed 2025 IS. The second version was rejected before another OOS look; enableSecondaryTrendPullback remains false.',
      },
    },
    cases: results,
  };
  if (writeReport) {
    const output = path.resolve(process.env.NAS100_VALIDATION_OUTPUT || path.join(__dirname, '..', 'reports', 'nas100-trend-pullback-continuation-v1-management-aligned-validation-2026-06-23.json'));
    fs.writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`);
    console.log(output);
  } else {
    console.log(`Focused validation completed without overwriting the formal report: ${requestedCase}`);
  }
})().catch((error) => {
  console.error(error.stack || error.message);
  process.exit(1);
});