const fs = require('fs');
const path = require('path');

const historicalCandleStore = require('../src/services/historicalCandleStore');
const Logic = require('../src/symbolCustom/logics/XauusdM15SqueezeExpansionV1');
const { runSymbolCustomBacktestSimulation } = require('../src/services/symbolCustomBacktestRunnerService');

const SYMBOL = 'XAUUSD';
const LOGIC_NAME = Logic.XAUUSD_M15_SQUEEZE_EXPANSION_V1;
const INITIAL_BALANCE = 100000;
const FULL_WINDOW = Object.freeze({ from: '2024-07-09T01:00:00.000Z', to: '2026-07-18T00:00:00.000Z' });
const DEVELOPMENT_REPORT = path.resolve(__dirname, '..', 'reports', 'xauusd-m15-squeeze-expansion-v1-development-iteration3.json');
const OUTPUT_PATH = path.resolve(__dirname, '..', 'reports', 'xauusd-m15-squeeze-expansion-v1-development-diagnostics-iteration3.json');
const COST = Object.freeze({ spread: 0.25, slippage: 0.002, commissionPerTrade: 0 });

function boundary(fraction) {
  const start = Date.parse(FULL_WINDOW.from);
  return new Date(start + (Date.parse(FULL_WINDOW.to) - start) * fraction).toISOString();
}

const WINDOWS = Object.freeze([
  { name: 'training_0_50', from: FULL_WINDOW.from, to: boundary(0.5) },
  { name: 'fold_1_50_60', from: boundary(0.5), to: boundary(0.6) },
  { name: 'fold_2_60_70', from: boundary(0.6), to: boundary(0.7) },
  { name: 'fold_3_70_80', from: boundary(0.7), to: boundary(0.8) },
]);

const FEATURE_BUCKETS = Object.freeze({
  compressionRatio: [0.7, 0.85, 0.95, 1.025],
  boxRangeLongAtr: [1.5, 2.5, 3.5, 4.5],
  bodyAtr: [0.7, 0.85, 1, 1.25],
  bodyToRange: [0.45, 0.55, 0.7, 0.85],
  closeLocation: [0.7, 0.8, 0.9, 0.96],
  volumeRatio: [0.9, 1.05, 1.25, 1.6],
  expansionRatio: [0.65, 0.8, 1, 1.25],
  slopeAtr: [-0.2, 0, 0.2, 0.5],
  marketQualityScore: [70, 76, 82, 88],
});

const THRESHOLDS = Object.freeze({
  compressionRatioMax: [0.85, 0.9, 0.95, 1, 1.05, 1.1],
  boxRangeLongAtrMin: [0.5, 1, 1.5, 2],
  boxRangeLongAtrMax: [2, 3, 4, 5, 6],
  bodyAtrMin: [0.6, 0.7, 0.8, 0.9, 1, 1.2],
  bodyToRangeMin: [0.35, 0.45, 0.55, 0.65, 0.75],
  closeLocationMin: [0.65, 0.7, 0.75, 0.8, 0.85, 0.9],
  volumeRatioMin: [0.8, 0.9, 1, 1.1, 1.25, 1.5],
  expansionRatioMin: [0.5, 0.6, 0.7, 0.8, 1],
  marketQualityScoreMin: [68, 72, 76, 80, 84, 88],
});

const INTERSECTION_GRID = Object.freeze({
  expansionRatioMin: [0.8, 0.9, 1, 1.1],
  boxRangeLongAtrMax: [2, 3, 4, 6],
  bodyToRangeMin: [0.35, 0.55, 0.65, 0.75],
  volumeRatioMin: [0.8, 1.1, 1.5],
});

function round(value, digits = 6) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Number(parsed.toFixed(digits)) : null;
}

function slice(candles, from, to) {
  const start = Date.parse(from);
  const end = Date.parse(to);
  return candles.filter((candle) => {
    const epoch = Date.parse(candle.time);
    return epoch >= start && epoch < end;
  });
}

function withSpread(candles, from, to) {
  const warmupFrom = new Date(Math.max(Date.parse(FULL_WINDOW.from), Date.parse(from) - 14 * 86400000)).toISOString();
  return slice(candles, warmupFrom, to).map((candle) => ({ ...candle, spreadPrice: COST.spread }));
}

function buildSymbolCustom(parameters, suffix) {
  return {
    _id: `xauusd-m15-squeeze-diagnostics-${suffix}`,
    symbol: SYMBOL,
    symbolCustomName: LOGIC_NAME,
    logicName: LOGIC_NAME,
    registryLogicName: LOGIC_NAME,
    version: Logic.XAUUSD_M15_SQUEEZE_EXPANSION_V1_VERSION,
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    allowLive: false,
    isPrimaryLive: false,
    timeframes: { setupTimeframe: '15m', entryTimeframe: '5m', higherTimeframe: '15m' },
    parameters,
    riskConfig: { maxRiskPerTradePct: 0.15, maxDailyLossR: 2, maxConsecutiveLosses: 2 },
  };
}

async function run(data, parameters, window) {
  const setup = withSpread(data.m15, window.from, window.to);
  const entry = withSpread(data.m5, window.from, window.to);
  const originalLog = console.log;
  console.log = () => {};
  try {
    return await runSymbolCustomBacktestSimulation({
      symbolCustom: buildSymbolCustom(parameters, window.name),
      logic: new Logic(),
      logicName: LOGIC_NAME,
      candles: { setup, entry, higher: setup },
      parameters,
      costModel: { ...COST, source: 'fixed_xauusd_baseline_diagnostics' },
      initialBalance: INITIAL_BALANCE,
      options: { tradeStartTime: window.from, tradeEndTime: window.to, entryDelayBars: 0 },
    });
  } finally {
    console.log = originalLog;
  }
}

function getMetadata(trade = {}) {
  return trade.executionSignal?.metadata || trade.metadata || {};
}

function featureRow(trade = {}) {
  const metadata = getMetadata(trade);
  return {
    trade,
    pnl: Number(trade.pnl) || 0,
    compressionRatio: Number(metadata.setupState?.atrRatio),
    boxRangeLongAtr: Number(metadata.box?.rangeLongAtr),
    bodyAtr: Number(metadata.entryState?.bodyAtr),
    bodyToRange: Number(metadata.entryState?.bodyToRange),
    closeLocation: Number(metadata.entryState?.closeLocation),
    volumeRatio: Number(metadata.entryState?.volumeRatio),
    expansionRatio: Number(metadata.entryState?.expansionRatio),
    slopeAtr: Number(metadata.entryState?.slopeAtr),
    marketQualityScore: Number(metadata.marketQualityScore),
  };
}

function summarize(rows = []) {
  const wins = rows.filter((row) => row.pnl > 0);
  const losses = rows.filter((row) => row.pnl < 0);
  const grossWin = wins.reduce((sum, row) => sum + row.pnl, 0);
  const grossLoss = Math.abs(losses.reduce((sum, row) => sum + row.pnl, 0));
  return {
    trades: rows.length,
    wins: wins.length,
    losses: losses.length,
    winRate: rows.length ? round(wins.length / rows.length) : null,
    profitFactor: grossLoss > 0 ? round(grossWin / grossLoss) : null,
    netPnl: round(rows.reduce((sum, row) => sum + row.pnl, 0)),
  };
}

function bucketLabel(value, edges) {
  if (!Number.isFinite(value)) return 'unavailable';
  const index = edges.findIndex((edge) => value < edge);
  if (index === 0) return `<${edges[0]}`;
  if (index > 0) return `${edges[index - 1]}-${edges[index]}`;
  return `>=${edges.at(-1)}`;
}

function group(rows, key, edges) {
  const buckets = new Map();
  rows.forEach((row) => {
    const label = bucketLabel(row[key], edges);
    if (!buckets.has(label)) buckets.set(label, []);
    buckets.get(label).push(row);
  });
  return [...buckets.entries()].map(([bucket, bucketRows]) => ({ bucket, ...summarize(bucketRows) }));
}

function thresholdPassed(row, key, threshold) {
  if (key.endsWith('Max')) return row[key.slice(0, -3)] <= threshold;
  if (key.endsWith('Min')) return row[key.slice(0, -3)] >= threshold;
  return false;
}

function summarizeStreaks(rows = []) {
  const ordered = rows.slice().sort((left, right) => Date.parse(left.trade.exitTime) - Date.parse(right.trade.exitTime));
  const streaks = [];
  let current = [];
  ordered.forEach((row) => {
    if (row.pnl < 0) current.push(row);
    else if (current.length) {
      streaks.push(current);
      current = [];
    }
  });
  if (current.length) streaks.push(current);
  return streaks
    .sort((left, right) => right.length - left.length)
    .slice(0, 8)
    .map((streak) => ({
      losses: streak.length,
      from: streak[0].trade.entryTime,
      to: streak.at(-1).trade.exitTime,
      netPnl: round(streak.reduce((sum, row) => sum + row.pnl, 0)),
      entryHoursUtc: streak.map((row) => row.trade.entryHourUtc),
    }));
}

function groupByCalendar(rows, keyFn) {
  const groups = new Map();
  rows.forEach((row) => {
    const key = keyFn(row.trade);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  });
  return [...groups.entries()]
    .map(([key, groupRows]) => ({ key, ...summarize(groupRows) }))
    .sort((left, right) => String(left.key).localeCompare(String(right.key)));
}

function buildIntersectionCandidates(rowsByWindow) {
  const candidates = [];
  for (const expansionRatioMin of INTERSECTION_GRID.expansionRatioMin) {
    for (const boxRangeLongAtrMax of INTERSECTION_GRID.boxRangeLongAtrMax) {
      for (const bodyToRangeMin of INTERSECTION_GRID.bodyToRangeMin) {
        for (const volumeRatioMin of INTERSECTION_GRID.volumeRatioMin) {
          const filters = { expansionRatioMin, boxRangeLongAtrMax, bodyToRangeMin, volumeRatioMin };
          const windows = rowsByWindow.map(({ name, rows }) => ({
            name,
            ...summarize(rows.filter((row) => Object.entries(filters).every(([key, threshold]) => thresholdPassed(row, key, threshold)))),
          }));
          const training = windows[0];
          const oos = summarize(rowsByWindow.slice(1).flatMap(({ rows }) => rows.filter((row) => Object.entries(filters).every(([key, threshold]) => thresholdPassed(row, key, threshold)))));
          const oosWindows = windows.slice(1);
          const positiveWindows = windows.filter((window) => window.profitFactor > 1 && window.netPnl > 0).length;
          const minWindowProfitFactor = Math.min(...windows.map((window) => Number(window.profitFactor) || 0));
          const eligible = training.trades >= 60
            && oos.trades >= 60
            && oosWindows.every((window) => window.trades >= 12)
            && positiveWindows === windows.length;
          const score = eligible
            ? (Math.min(training.profitFactor || 0, 2) * 25)
              + (Math.min(oos.profitFactor || 0, 2) * 35)
              + (Math.min(minWindowProfitFactor, 1.5) * 25)
              + (Math.min(oos.trades / 100, 1.5) * 15)
            : 0;
          candidates.push({ filters, windows, oos, positiveWindows, minWindowProfitFactor: round(minWindowProfitFactor), eligible, score: round(score) });
        }
      }
    }
  }
  return candidates.sort((left, right) => right.score - left.score || right.oos.trades - left.oos.trades);
}

async function main() {
  const development = JSON.parse(fs.readFileSync(DEVELOPMENT_REPORT, 'utf8'));
  const candidate = development.suggestedCandidate;
  if (!candidate) throw new Error('Development report has no suggested candidate');
  const defaults = new Logic().getDefaultParameters();
  const parameters = { ...defaults, ...candidate.patch, enabled: true, debugSignal: false };
  const [m5, m15] = await Promise.all([
    historicalCandleStore.getWindow({ symbol: SYMBOL, timeframe: '5m', ...FULL_WINDOW }),
    historicalCandleStore.getWindow({ symbol: SYMBOL, timeframe: '15m', ...FULL_WINDOW }),
  ]);
  const data = { m5: m5.candles, m15: m15.candles };
  const analyses = [];
  const rowsByWindow = [];
  for (const window of WINDOWS) {
    const simulation = await run(data, parameters, window);
    const rows = simulation.trades.map(featureRow);
    rowsByWindow.push({ name: window.name, rows });
    const features = Object.fromEntries(Object.entries(FEATURE_BUCKETS).map(([key, edges]) => [key, group(rows, key, edges)]));
    const thresholds = Object.fromEntries(Object.entries(THRESHOLDS).map(([key, values]) => [
      key,
      values.map((threshold) => ({ threshold, ...summarize(rows.filter((row) => thresholdPassed(row, key, threshold))) })),
    ]));
    analyses.push({
      window,
      summary: summarize(rows),
      engineSummary: {
        trades: simulation.summary.trades,
        profitFactor: round(simulation.summary.profitFactor),
        netPnl: round(simulation.summary.netPnl),
        maxConsecutiveLosses: simulation.summary.maxConsecutiveLosses,
      },
      features,
      thresholds,
      hoursUtc: groupByCalendar(rows, (trade) => String(trade.entryHourUtc).padStart(2, '0')),
      weekdaysUtc: groupByCalendar(rows, (trade) => new Date(trade.entryTime).getUTCDay()),
      months: groupByCalendar(rows, (trade) => trade.entryTime.slice(0, 7)),
      lossStreaks: summarizeStreaks(rows),
    });
    console.log(`[XAU SQUEEZE DIAGNOSTICS] ${window.name}: ${rows.length} trades PF ${round(simulation.summary.profitFactor)}`);
  }
  const report = {
    generatedAt: new Date().toISOString(),
    status: 'development_only_holdout_sealed',
    warning: 'Threshold summaries are post-trade diagnostics, not replacement simulations.',
    candidateId: candidate.id,
    parameters,
    costModel: COST,
    intersectionGrid: INTERSECTION_GRID,
    intersectionCandidates: buildIntersectionCandidates(rowsByWindow).slice(0, 40),
    windows: analyses,
  };
  fs.writeFileSync(OUTPUT_PATH, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({ outputPath: OUTPUT_PATH, candidateId: candidate.id }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
