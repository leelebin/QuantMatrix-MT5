const fs = require('fs');
const path = require('path');

const SymbolCustom = require('../src/models/SymbolCustom');
const SymbolCustomBacktest = require('../src/models/SymbolCustomBacktest');
const Nas100IndexOpeningRangeMomentumV4 = require('../src/symbolCustom/logics/Nas100IndexOpeningRangeMomentumV4');
const symbolCustomBacktestDetailStore = require('../src/services/symbolCustomBacktestDetailStore');
const { runSymbolCustomBacktestSimulation } = require('../src/services/symbolCustomBacktestRunnerService');

const NAME = 'NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4';
const DEFAULT_SOURCE_NAME = 'NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3';
const DEFAULT_SLIPPAGE_POINTS = 0.1;
const ALL_UTC_HOURS = Object.freeze(Array.from({ length: 24 }, (_, hour) => hour));

function withoutUtcHours(excluded = []) {
  const blocked = new Set(excluded);
  return ALL_UTC_HOURS.filter((hour) => !blocked.has(hour));
}

const CANDIDATES = [
  { label: 'v4_selected_no_19_20utc', overrides: {} },
  { label: 'v4_include_20utc', overrides: { allowedUtcHours: withoutUtcHours([19]) } },
  { label: 'v4_no_secondary_control', overrides: { enableSecondaryTrendPullback: false } },
  { label: 'v4_no_19_20_spread_025', overrides: { spreadAtrMaxRatio: 0.25 } },
  { label: 'v4_no_19_20_trend_060', overrides: { minHigherTrendSeparationAtr: 0.6 } },
];

function getArg(name, fallback = null) {
  const args = process.argv.slice(2);
  const equals = args.find((value) => value.startsWith(`${name}=`));
  if (equals) return equals.slice(name.length + 1);
  const index = args.indexOf(name);
  if (index !== -1 && index + 1 < args.length) return args[index + 1];
  return fallback;
}

function parseIndices(value) {
  if (!value) return null;
  const selected = new Set(String(value)
    .split(',')
    .map((item) => Number(item.trim()))
    .filter((item) => Number.isInteger(item) && item >= 1));
  return selected.size ? selected : null;
}

function round(value, digits = 4) {
  if (value == null || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? Number(number.toFixed(digits)) : null;
}

function getTime(candle = {}) {
  return candle.time || candle.timestamp || candle.date || candle.datetime || null;
}

function toMs(value) {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function filterEntryCandles(candles, start, end) {
  if (!start && !end) return candles;
  const startMs = start ? Date.parse(`${start}T00:00:00.000Z`) : -Infinity;
  const endMs = end ? Date.parse(`${end}T23:59:59.999Z`) : Infinity;
  return candles.filter((candle) => {
    const epoch = toMs(getTime(candle));
    return epoch != null && epoch >= startMs && epoch <= endMs;
  });
}

function percentile(sorted, p) {
  if (!sorted.length) return null;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)))];
}

function spreadStats(candles = []) {
  const values = candles
    .map((candle) => Number(candle.spread ?? candle.spreadPoints))
    .filter(Number.isFinite)
    .sort((left, right) => left - right);
  return {
    totalCandles: candles.length,
    withSpread: values.length,
    min: percentile(values, 0),
    p50: percentile(values, 0.5),
    p75: percentile(values, 0.75),
    p90: percentile(values, 0.9),
    p95: percentile(values, 0.95),
    p99: percentile(values, 0.99),
    max: percentile(values, 1),
  };
}

function compactSummary(simulation) {
  const s = simulation.summary || {};
  return {
    trades: s.trades || 0,
    wins: s.wins || 0,
    losses: s.losses || 0,
    netPnl: round(s.netPnl),
    profitFactor: round(s.profitFactor),
    winRate: round(s.winRate),
    avgR: round(s.avgR),
    maxDrawdown: round(s.maxDrawdown),
    maxDrawdownPct: round(simulation.initialBalance ? (s.maxDrawdown / simulation.initialBalance) * 100 : null),
    maxConsecutiveLosses: s.maxConsecutiveLosses || 0,
    rawSignals: s.rawSignals || 0,
    openedSignals: s.openedSignals || 0,
    rejectedSignals: s.rejectedSignals || 0,
  };
}

function periodSummary(trades = []) {
  const grossWin = trades
    .filter((trade) => Number(trade.rMultiple) > 0)
    .reduce((sum, trade) => sum + Number(trade.rMultiple), 0);
  const grossLoss = -trades
    .filter((trade) => Number(trade.rMultiple) < 0)
    .reduce((sum, trade) => sum + Number(trade.rMultiple), 0);
  return {
    trades: trades.length,
    profitFactorR: grossLoss ? round(grossWin / grossLoss) : null,
    avgR: trades.length
      ? round(trades.reduce((sum, trade) => sum + (Number(trade.rMultiple) || 0), 0) / trades.length)
      : null,
  };
}

function walkForward(trades = []) {
  const periods = {};
  for (const trade of trades) {
    const date = new Date(trade.entryTime);
    const quarter = Math.floor(date.getUTCMonth() / 3) + 1;
    const key = `${date.getUTCFullYear()}_Q${quarter}`;
    (periods[key] ||= []).push(trade);
  }
  return Object.fromEntries(Object.entries(periods).map(([key, rows]) => [key, periodSummary(rows)]));
}

function byModule(trades = []) {
  return trades.reduce((modules, trade) => {
    const key = trade.moduleName || trade.metadata?.entryModule || trade.entryModule || 'UNKNOWN';
    const bucket = modules[key] || { trades: 0, pnl: 0, avgR: 0 };
    bucket.trades += 1;
    bucket.pnl += Number(trade.pnl) || 0;
    bucket.avgR += Number(trade.rMultiple) || 0;
    modules[key] = bucket;
    return modules;
  }, {});
}

function finalizeModules(modules = {}) {
  return Object.fromEntries(Object.entries(modules).map(([key, value]) => [key, {
    trades: value.trades,
    pnl: round(value.pnl),
    avgR: value.trades ? round(value.avgR / value.trades) : null,
  }]));
}

function v4EdgeCheck(summary = {}, reset2026 = null, cost2x = null, cost3x = null) {
  const trades = Number(summary.trades) || 0;
  const pf = Number(summary.profitFactor) || 0;
  const maxCl = Number(summary.maxConsecutiveLosses) || 0;
  const reset2026Pf = Number(reset2026?.summary?.profitFactor) || 0;
  const cost2xNet = Number(cost2x?.summary?.netPnl) || 0;
  const cost3xNet = Number(cost3x?.summary?.netPnl) || 0;
  return {
    passed: trades >= 30 && trades <= 60 && pf > 1.6 && reset2026Pf > 1.3 && cost2xNet > 0 && cost3xNet > 0 && maxCl <= 4,
    requirements: {
      annualTrades30To60: trades >= 30 && trades <= 60,
      fullProfitFactorAbove160: pf > 1.6,
      reset2026ProfitFactorAbove130: reset2026Pf > 1.3,
      cost2xPositive: cost2xNet > 0,
      cost3xPositive: cost3xNet > 0,
      maxConsecutiveLossesAtMost4: maxCl <= 4,
    },
  };
}

function scoreSummary(summary = {}) {
  const trades = Number(summary.trades) || 0;
  const pf = Number(summary.profitFactor) || 0;
  const avgR = Number(summary.avgR) || 0;
  const maxCl = Number(summary.maxConsecutiveLosses) || 0;
  const ddPct = Number(summary.maxDrawdownPct) || 0;
  const net = Number(summary.netPnl) || 0;
  return round(
    Math.min(trades, 45) * 1.15
      + Math.max(0, pf - 1) * 35
      + avgR * 65
      + Math.max(0, net) * 0.02
      - Math.max(0, maxCl - 4) * 30
      - ddPct * 6,
    4
  );
}

async function findSourceBacktestId() {
  const sourceName = getArg('--source-name', process.env.NAS100_V4_SOURCE_SYMBOL_CUSTOM_NAME || DEFAULT_SOURCE_NAME);
  const explicit = getArg('--backtest-id', process.env.NAS100_V4_SOURCE_BACKTEST_ID || null);
  if (explicit) return { backtestId: explicit, sourceName };

  const rows = await SymbolCustomBacktest.findAll({
    symbol: 'NAS100',
    symbolCustomName: sourceName,
    status: 'completed',
  }, { limit: 10 });
  const match = rows.find((row) => row.candleDiagnostics?.entryCandles > 0);
  if (!match) {
    throw new Error(`No completed ${sourceName} backtest with stored candles was found`);
  }
  return { backtestId: match._id, sourceName };
}

async function loadCandles(backtestId) {
  const manifest = await symbolCustomBacktestDetailStore.loadCandleManifest(backtestId);
  if (!manifest?.roles?.entry) {
    throw new Error(`Backtest ${backtestId} has no stored candle manifest`);
  }
  const role = manifest.roles.entry;
  const from = role.firstTime;
  const to = role.lastTime;
  const [entry, setup, higher] = await Promise.all([
    symbolCustomBacktestDetailStore.loadCandleWindow(backtestId, { role: 'entry', from, to }),
    symbolCustomBacktestDetailStore.loadCandleWindow(backtestId, { role: 'setup', from, to }),
    symbolCustomBacktestDetailStore.loadCandleWindow(backtestId, { role: 'higher', from, to }),
  ]);
  return {
    manifest,
    candles: {
      entry: entry.candles,
      setup: setup.candles,
      higher: higher.candles,
    },
  };
}

function buildFallbackSymbolCustom() {
  const logic = new Nas100IndexOpeningRangeMomentumV4();
  return {
    symbol: 'NAS100',
    symbolCustomName: NAME,
    logicName: NAME,
    registryLogicName: NAME,
    parameters: logic.getDefaultParameters(),
    timeframes: {
      setupTimeframe: '15m',
      entryTimeframe: '5m',
      higherTimeframe: '1h',
    },
  };
}

function buildCostModel(parameters = {}, candles = {}, multiplier = 1) {
  const stats = spreadStats(candles.entry || []);
  const spreadPointSize = Number(parameters.spreadPointSize) || 0.1;
  const medianSpreadPoints = Number(stats.p50);
  const spread = Number.isFinite(medianSpreadPoints) ? medianSpreadPoints * spreadPointSize : 0;
  return {
    spread: spread * multiplier,
    slippage: DEFAULT_SLIPPAGE_POINTS * multiplier,
    commissionPerTrade: 0,
    source: {
      medianSpreadPoints,
      spreadPointSize,
      slippagePoints: DEFAULT_SLIPPAGE_POINTS,
      multiplier,
    },
  };
}

async function simulate({
  baseSymbolCustom,
  candidate,
  candles,
  initialBalance,
  start = null,
  end = null,
  costMultiplier = 1,
}) {
  const symbolCustom = JSON.parse(JSON.stringify(baseSymbolCustom));
  symbolCustom.symbolCustomName = NAME;
  symbolCustom.logicName = NAME;
  symbolCustom.registryLogicName = NAME;
  symbolCustom.parameters = {
    ...symbolCustom.parameters,
    enabled: true,
    ...candidate.overrides,
  };
  const selectedCandles = {
    entry: filterEntryCandles(candles.entry, start, end),
    setup: candles.setup,
    higher: candles.higher,
  };
  const costModel = buildCostModel(symbolCustom.parameters, selectedCandles, costMultiplier);
  const startedAt = Date.now();
  const simulation = await runSymbolCustomBacktestSimulation({
    symbolCustom,
    logic: new Nas100IndexOpeningRangeMomentumV4(),
    logicName: NAME,
    candles: selectedCandles,
    parameters: symbolCustom.parameters,
    costModel,
    initialBalance,
    options: {},
  });
  return {
    elapsedSeconds: round((Date.now() - startedAt) / 1000, 2),
    start,
    end,
    costMultiplier,
    costModelUsed: costModel,
    candleCounts: {
      entry: selectedCandles.entry.length,
      setup: selectedCandles.setup.length,
      higher: selectedCandles.higher.length,
    },
    summary: compactSummary(simulation),
    walkForward: walkForward(simulation.trades),
    byModule: finalizeModules(byModule(simulation.trades)),
  };
}

(async () => {
  const requestedIndices = parseIndices(getArg('--indices'));
  const topCount = Math.max(1, Number(getArg('--top', process.env.NAS100_V4_OPTIMIZER_TOP || 1)) || 1);
  const initialBalance = Number(getArg('--initial-balance', process.env.NAS100_V4_INITIAL_BALANCE || 10000)) || 10000;
  const { backtestId, sourceName } = await findSourceBacktestId();
  const source = await loadCandles(backtestId);
  const [storedSymbolCustom] = await SymbolCustom.findAll({ symbol: 'NAS100', symbolCustomName: NAME }, { limit: 1 });
  const baseSymbolCustom = storedSymbolCustom || buildFallbackSymbolCustom();

  const selected = CANDIDATES
    .map((candidate, index) => ({ ...candidate, index: index + 1 }))
    .filter((candidate) => !requestedIndices || requestedIndices.has(candidate.index));
  const evaluated = [];

  for (const candidate of selected) {
    const full = await simulate({
      baseSymbolCustom,
      candidate,
      candles: source.candles,
      initialBalance,
    });
    const row = {
      index: candidate.index,
      label: candidate.label,
      overrides: candidate.overrides,
      score: scoreSummary(full.summary),
      full,
    };
    evaluated.push(row);
    console.log(JSON.stringify({
      index: row.index,
      label: row.label,
      score: row.score,
      summary: row.full.summary,
    }));
  }

  evaluated.sort((left, right) => right.score - left.score);
  const finalists = evaluated.slice(0, topCount);
  for (const finalist of finalists) {
    console.log(`Finalist stress tests: ${finalist.index} ${finalist.label}`);
    finalist.reset2025 = await simulate({
      baseSymbolCustom,
      candidate: finalist,
      candles: source.candles,
      initialBalance,
      start: '2025-07-01',
      end: '2025-12-31',
    });
    finalist.reset2026 = await simulate({
      baseSymbolCustom,
      candidate: finalist,
      candles: source.candles,
      initialBalance,
      start: '2026-01-01',
      end: '2026-06-30',
    });
    finalist.cost2x = await simulate({
      baseSymbolCustom,
      candidate: finalist,
      candles: source.candles,
      initialBalance,
      costMultiplier: 2,
    });
    finalist.cost3x = await simulate({
      baseSymbolCustom,
      candidate: finalist,
      candles: source.candles,
      initialBalance,
      costMultiplier: 3,
    });
    finalist.v4Goal = v4EdgeCheck(finalist.full.summary, finalist.reset2026, finalist.cost2x, finalist.cost3x);
  }

  const report = {
    generatedAt: new Date().toISOString(),
    strategy: NAME,
    sourceStrategy: sourceName,
    sourceBacktestId: backtestId,
    method: 'V4 optimizer rerun on MT5 historical candles saved by the SymbolCustom UI backtest, preserving candle-level spread for the strategy spread filter and using median historical spread as a static execution cost model.',
    objective: '30-60 annual trades, full PF > 1.6, 2026 reset PF > 1.3, positive 2x and 3x cost stress, max consecutive losses <= 4.',
    candidateCount: evaluated.length,
    candleCoverage: {
      entry: {
        count: source.candles.entry.length,
        first: source.candles.entry[0]?.time,
        last: source.candles.entry.at(-1)?.time,
      },
      setup: {
        count: source.candles.setup.length,
        first: source.candles.setup[0]?.time,
        last: source.candles.setup.at(-1)?.time,
      },
      higher: {
        count: source.candles.higher.length,
        first: source.candles.higher[0]?.time,
        last: source.candles.higher.at(-1)?.time,
      },
    },
    spreadStats: spreadStats(source.candles.entry),
    initialBalance,
    candidates: evaluated,
    selected: finalists[0] || null,
  };

  const output = path.resolve(process.env.NAS100_V4_MT5_SPREAD_OPTIMIZER_OUTPUT
    || path.join(__dirname, '..', 'reports', `nas100-index-opening-range-momentum-v4-mt5-spread-optimizer-${new Date().toISOString().replace(/[:.]/g, '-')}.json`));
  fs.writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`);
  console.log(output);
})().catch((error) => {
  console.error(error.stack || error.message);
  process.exit(1);
});
