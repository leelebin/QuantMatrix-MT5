const fs = require('fs');
const path = require('path');

const Nas100IndexOpeningRangeMomentumV3 = require('../src/symbolCustom/logics/Nas100IndexOpeningRangeMomentumV3');
const { DEFAULT_SYMBOL_CUSTOM_DRAFTS } = require('../src/config/defaultSymbolCustoms');
const { runSymbolCustomBacktestSimulation } = require('../src/services/symbolCustomBacktestRunnerService');

const NAME = 'NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3';
const cacheDir = path.resolve(process.env.NAS100_CANDLE_CACHE_DIR || path.join(__dirname, '..', 'reports', '_nas100-candle-cache'));
const load = (file) => JSON.parse(fs.readFileSync(path.join(cacheDir, file), 'utf8'));
const allCandles = {
  entry: load('nas100-5m-2022-2026.json'),
  setup: load('nas100-15m-2022-2026.json'),
  higher: load('nas100-1h-2022-2026.json'),
};
const baseRecord = DEFAULT_SYMBOL_CUSTOM_DRAFTS.find((row) => row.symbolCustomName === NAME);
const OBSERVED_SPREAD_POINTS = 2.9;
const OBSERVED_SLIPPAGE_POINTS = 0.1;

const candidates = [
  {
    label: 'baseline_no_hour_sl96',
    overrides: { allowedUtcHours: [], cooldownBarsAfterAnyExit: 16, cooldownBarsAfterSL: 96 },
  },
  {
    label: 'faster_reentry_sl24',
    overrides: { allowedUtcHours: [], cooldownBarsAfterAnyExit: 6, cooldownBarsAfterSL: 24 },
  },
  {
    label: 'middle_reentry_sl48',
    overrides: { allowedUtcHours: [], cooldownBarsAfterAnyExit: 8, cooldownBarsAfterSL: 48 },
  },
  {
    label: 'controlled_turn_090_sl24',
    overrides: { allowedUtcHours: [], cooldownBarsAfterAnyExit: 6, cooldownBarsAfterSL: 24, maxTurnRelativeVolume: 0.9 },
  },
  {
    label: 'looser_higher_trend_060_sl24',
    overrides: { allowedUtcHours: [], cooldownBarsAfterAnyExit: 6, cooldownBarsAfterSL: 24, minHigherTrendSeparationAtr: 0.6 },
  },
  {
    label: 'later_extension_090_sl24',
    overrides: { allowedUtcHours: [], cooldownBarsAfterAnyExit: 6, cooldownBarsAfterSL: 24, minEntryExtensionAtr: 0.9 },
  },
  {
    label: 'looser_trend_controlled_turn',
    overrides: { allowedUtcHours: [], cooldownBarsAfterAnyExit: 6, cooldownBarsAfterSL: 24, minHigherTrendSeparationAtr: 0.6, maxTurnRelativeVolume: 0.9 },
  },
];

function getArg(name, fallback = null) {
  const match = process.argv.slice(2).find((value) => value.startsWith(`${name}=`));
  if (match) return match.slice(name.length + 1);
  const index = process.argv.indexOf(name);
  if (index !== -1 && index + 1 < process.argv.length) return process.argv[index + 1];
  return fallback;
}

function parseIndices(value) {
  if (!value) return null;
  const set = new Set(String(value)
    .split(',')
    .map((item) => Number(item.trim()))
    .filter((item) => Number.isInteger(item) && item >= 1));
  return set.size ? set : null;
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

function walkForward(trades) {
  const periods = {};
  for (const trade of trades) {
    const date = new Date(trade.entryTime);
    const quarter = Math.floor(date.getUTCMonth() / 3) + 1;
    const key = `${date.getUTCFullYear()}_Q${quarter}`;
    (periods[key] ||= []).push(trade);
  }
  return Object.fromEntries(Object.entries(periods).map(([key, rows]) => [key, periodSummary(rows)]));
}

function score(summary = {}) {
  const trades = Number(summary.trades) || 0;
  const pf = Number(summary.profitFactor) || 0;
  const avgR = Number(summary.avgR) || 0;
  const maxCl = Number(summary.maxConsecutiveLosses) || 0;
  const ddPct = Number(summary.maxDrawdownPct) || 0;
  const net = Number(summary.netPnl) || 0;
  return round(
    Math.min(trades, 40) * 1.2
      + Math.max(0, pf - 1) * 45
      + avgR * 70
      + Math.max(0, net) * 0.03
      - Math.max(0, maxCl - 3) * 18
      - ddPct * 5,
    4
  );
}

async function simulate({ candidate, start = null, end = null, costMultiplier = 1 }) {
  const symbolCustom = JSON.parse(JSON.stringify(baseRecord));
  symbolCustom.parameters = {
    ...baseRecord.parameters,
    enabled: true,
    ...candidate.overrides,
  };
  const startedAt = Date.now();
  const simulation = await runSymbolCustomBacktestSimulation({
    symbolCustom,
    logic: new Nas100IndexOpeningRangeMomentumV3(),
    logicName: NAME,
    candles: filterCandles(start, end),
    parameters: symbolCustom.parameters,
    costModel: {
      spread: OBSERVED_SPREAD_POINTS * costMultiplier,
      slippage: OBSERVED_SLIPPAGE_POINTS * costMultiplier,
      commissionPerTrade: 0,
    },
    initialBalance: 10000,
    options: {},
  });
  return {
    elapsedSeconds: round((Date.now() - startedAt) / 1000, 2),
    costMultiplier,
    start,
    end,
    summary: compactSummary(simulation),
    walkForward: walkForward(simulation.trades),
  };
}

(async () => {
  const requestedIndices = parseIndices(getArg('--indices'));
  const selected = candidates
    .map((candidate, index) => ({ ...candidate, index: index + 1 }))
    .filter((candidate) => !requestedIndices || requestedIndices.has(candidate.index));
  const evaluated = [];

  for (const candidate of selected) {
    const full = await simulate({ candidate });
    const row = {
      index: candidate.index,
      label: candidate.label,
      overrides: candidate.overrides,
      score: score(full.summary),
      full,
    };
    evaluated.push(row);
    console.log(JSON.stringify({
      index: row.index,
      label: row.label,
      score: row.score,
      summary: full.summary,
    }));
  }

  evaluated.sort((left, right) => right.score - left.score);
  const top = evaluated[0];
  if (top) {
    console.log(`Top candidate: ${top.index} ${top.label}`);
    top.reset2025 = await simulate({ candidate: top, start: '2025-01-14', end: '2025-12-31' });
    top.reset2026 = await simulate({ candidate: top, start: '2026-01-01' });
    top.cost2x = await simulate({ candidate: top, costMultiplier: 2 });
    top.cost3x = await simulate({ candidate: top, costMultiplier: 3 });
  }

  const report = {
    generatedAt: new Date().toISOString(),
    strategy: NAME,
    method: 'Focused optimizer for V3 pullback entry. Candidates are theory-constrained variations around the V3/V1 pullback model; V2 is not modified. The top full-window score is reset-tested on 2025 IS, 2026 OOS, and 2x/3x spread+slippage stress.',
    candleCoverage: Object.fromEntries(Object.entries(allCandles).map(([key, rows]) => [key, { count: rows.length, first: rows[0]?.time, last: rows.at(-1)?.time }])),
    observedCostEvidence: { spreadPointsMedian: OBSERVED_SPREAD_POINTS, slippagePoints: OBSERVED_SLIPPAGE_POINTS },
    candidates: evaluated,
    selected: top || null,
  };
  const output = path.resolve(process.env.NAS100_V3_OPTIMIZER_OUTPUT || path.join(__dirname, '..', 'reports', `nas100-index-opening-range-momentum-v3-optimizer-${new Date().toISOString().replace(/[:.]/g, '-')}.json`));
  fs.writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`);
  console.log(output);
})().catch((error) => {
  console.error(error.stack || error.message);
  process.exit(1);
});
