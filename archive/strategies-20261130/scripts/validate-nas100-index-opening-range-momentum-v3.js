const fs = require('fs');
const path = require('path');

const Nas100IndexOpeningRangeMomentumV3 = require('../src/symbolCustom/logics/Nas100IndexOpeningRangeMomentumV3');
const { DEFAULT_SYMBOL_CUSTOM_DRAFTS } = require('../src/config/defaultSymbolCustoms');
const { runSymbolCustomBacktestSimulation } = require('../src/services/symbolCustomBacktestRunnerService');

const NAME = 'NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3';
const cacheDir = path.resolve(process.env.NAS100_CANDLE_CACHE_DIR || path.join(__dirname, '..', 'reports', '_nas100-candle-cache'));
const cacheManifestPath = path.join(cacheDir, 'source-manifest.json');
const candleSource = fs.existsSync(cacheManifestPath)
  ? JSON.parse(fs.readFileSync(cacheManifestPath, 'utf8'))
  : { scope: 'local_nas100_cache', readOnly: true };
const load = (file) => JSON.parse(fs.readFileSync(path.join(cacheDir, file), 'utf8'));
const allCandles = {
  entry: load('nas100-5m-2022-2026.json'),
  setup: load('nas100-15m-2022-2026.json'),
  higher: load('nas100-1h-2022-2026.json'),
};
const baseRecord = DEFAULT_SYMBOL_CUSTOM_DRAFTS.find((row) => row.symbolCustomName === NAME);
const OBSERVED_SPREAD_POINTS = 2.9;
const OBSERVED_SLIPPAGE_POINTS = 0.1;

if (!baseRecord) {
  throw new Error(`${NAME} default SymbolCustom draft is not registered`);
}

const baseParameters = {
  ...baseRecord.parameters,
  enabled: true,
};

const cases = [
  {
    label: 'default_v3_full',
    start: null,
    end: null,
    costMultiplier: 1,
    overrides: {},
  },
  {
    label: 'no_hour_filter_full',
    start: null,
    end: null,
    costMultiplier: 1,
    overrides: { allowedUtcHours: [] },
  },
  {
    label: 'no_hour_filter_2025_is',
    start: '2025-01-14',
    end: '2025-12-31',
    costMultiplier: 1,
    overrides: { allowedUtcHours: [] },
  },
  {
    label: 'no_hour_filter_2026_oos',
    start: '2026-01-01',
    end: null,
    costMultiplier: 1,
    overrides: { allowedUtcHours: [] },
  },
  {
    label: 'v2_hours_turn_volume_090_full',
    start: null,
    end: null,
    costMultiplier: 1,
    overrides: { maxTurnRelativeVolume: 0.9 },
  },
  {
    label: 'no_hour_turn_volume_090_full',
    start: null,
    end: null,
    costMultiplier: 1,
    overrides: { allowedUtcHours: [], maxTurnRelativeVolume: 0.9 },
  },
  {
    label: 'no_hour_cost_2x_full',
    start: null,
    end: null,
    costMultiplier: 2,
    overrides: { allowedUtcHours: [] },
  },
  {
    label: 'no_hour_cost_3x_full',
    start: null,
    end: null,
    costMultiplier: 3,
    overrides: { allowedUtcHours: [] },
  },
];

const caseArgument = process.argv.slice(2).find((value) => value.startsWith('--case='));
const requestedCase = process.env.NAS100_V3_VALIDATION_CASE
  || (caseArgument ? caseArgument.slice('--case='.length) : null);
const selectedCases = requestedCase ? cases.filter((item) => item.label === requestedCase) : cases;
const writeReport = !requestedCase
  || process.argv.includes('--write-report')
  || process.env.NAS100_V3_VALIDATION_WRITE_REPORT === 'true';

if (requestedCase && !selectedCases.length) {
  throw new Error(`Unknown validation case: ${requestedCase}`);
}

function filterCandles(start, end) {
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

function round(value, digits = 4) {
  const number = Number(value);
  return Number.isFinite(number) ? Number(number.toFixed(digits)) : null;
}

function compactSummary(simulation) {
  const s = simulation.summary;
  return {
    trades: s.trades,
    wins: s.wins,
    losses: s.losses,
    netPnl: round(s.netPnl),
    profitFactor: round(s.profitFactor),
    winRate: round(s.winRate),
    avgR: round(s.avgR),
    maxDrawdown: round(s.maxDrawdown),
    maxDrawdownPct: round((s.maxDrawdown / simulation.initialBalance) * 100),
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
    profitFactorR: grossLoss ? round(grossWin / grossLoss) : null,
    avgR: trades.length ? round(trades.reduce((sum, row) => sum + row.rMultiple, 0) / trades.length) : null,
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

function buildSideSummary(trades) {
  return {
    BUY: periodSummary(trades.filter((trade) => trade.side === 'BUY')),
    SELL: periodSummary(trades.filter((trade) => trade.side === 'SELL')),
  };
}

async function runCase(item) {
  const symbolCustom = JSON.parse(JSON.stringify(baseRecord));
  symbolCustom.parameters = {
    ...baseParameters,
    ...(item.overrides || {}),
  };
  const startedAt = Date.now();
  const simulation = await runSymbolCustomBacktestSimulation({
    symbolCustom,
    logic: new Nas100IndexOpeningRangeMomentumV3(),
    logicName: NAME,
    candles: filterCandles(item.start, item.end),
    parameters: symbolCustom.parameters,
    costModel: {
      spread: OBSERVED_SPREAD_POINTS * item.costMultiplier,
      slippage: OBSERVED_SLIPPAGE_POINTS * item.costMultiplier,
      commissionPerTrade: 0,
    },
    initialBalance: 10000,
    options: {},
  });
  return {
    ...item,
    elapsedSeconds: round((Date.now() - startedAt) / 1000, 2),
    parameters: {
      allowedUtcHours: symbolCustom.parameters.allowedUtcHours,
      minHigherTrendSeparationAtr: symbolCustom.parameters.minHigherTrendSeparationAtr,
      minEntryExtensionAtr: symbolCustom.parameters.minEntryExtensionAtr,
      maxEntryExtensionAtr: symbolCustom.parameters.maxEntryExtensionAtr,
      maxTurnRelativeVolume: symbolCustom.parameters.maxTurnRelativeVolume,
      cooldownBarsAfterAnyExit: symbolCustom.parameters.cooldownBarsAfterAnyExit,
      cooldownBarsAfterSL: symbolCustom.parameters.cooldownBarsAfterSL,
    },
    summary: compactSummary(simulation),
    walkForward: buildWalkForward(simulation.trades),
    side: buildSideSummary(simulation.trades),
  };
}

(async () => {
  const results = [];
  for (const item of selectedCases) {
    const result = await runCase(item);
    results.push(result);
    console.log(JSON.stringify(result));
  }

  const report = {
    generatedAt: new Date().toISOString(),
    strategy: NAME,
    protectedV2: true,
    liveFlagsChanged: false,
    method: 'Closed-bar V3 validation using local NAS100 M5/M15/H1 cache. V3 keeps the V2 continuation family but requires M5 breakout hold, controlled pullback, and directional turn before entry. Baseline cost uses observed paper spread median 2.9 index points plus 0.1 point slippage.',
    candleSource: {
      scope: candleSource.scope || 'unknown',
      server: candleSource.server || null,
      accountMode: candleSource.accountMode || null,
      readOnly: candleSource.readOnly !== false,
      cacheDir,
    },
    dataCoverage: Object.fromEntries(Object.entries(allCandles).map(([key, rows]) => [key, { count: rows.length, first: rows[0]?.time, last: rows.at(-1)?.time }])),
    observedCostEvidence: { spreadPointsMedian: OBSERVED_SPREAD_POINTS, slippagePoints: OBSERVED_SLIPPAGE_POINTS },
    baseParameters,
    focusedCase: requestedCase,
    cases: results,
  };

  if (writeReport) {
    const output = path.resolve(process.env.NAS100_V3_VALIDATION_OUTPUT || path.join(__dirname, '..', 'reports', `nas100-index-opening-range-momentum-v3-validation-${new Date().toISOString().replace(/[:.]/g, '-')}.json`));
    fs.writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`);
    console.log(output);
  } else {
    console.log(`Focused validation completed without writing report: ${requestedCase}`);
  }
})().catch((error) => {
  console.error(error.stack || error.message);
  process.exit(1);
});
