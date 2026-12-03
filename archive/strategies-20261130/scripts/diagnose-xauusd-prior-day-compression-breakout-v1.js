const fs = require('fs');
const path = require('path');

const Logic = require('../src/symbolCustom/logics/XauusdPriorDayCompressionBreakoutV1');
const { runSymbolCustomBacktestSimulation } = require('../src/services/symbolCustomBacktestRunnerService');

const SYMBOL = 'XAUUSD';
const LOGIC_NAME = Logic.XAUUSD_PRIOR_DAY_COMPRESSION_BREAKOUT_V1;
const INITIAL_BALANCE = 100000;
const FULL_WINDOW = Object.freeze({ from: '2022-01-03T01:00:00.000Z', to: '2026-07-18T00:00:00.000Z' });
const CACHE_DIR = path.resolve(__dirname, '..', 'reports', '_xauusd-m15-squeeze-candle-cache-paper');
const OUTPUT_PATH = path.resolve(__dirname, '..', 'reports', 'xauusd-prior-day-compression-breakout-v1-development-diagnostics-iteration4.json');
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
  { name: 'post_rejection_80_100', from: boundary(0.8), to: FULL_WINDOW.to },
]);

const THRESHOLDS = Object.freeze({
  priorDayRangeMedianRatioMax: [0.6, 0.7, 0.8, 0.9, 1],
  priorRangeEntryAtrMin: [2, 4, 6, 8, 10],
  priorRangeEntryAtrMax: [8, 12, 16, 20, 30],
  bodyAtrMin: [0.35, 0.45, 0.55, 0.7, 0.9],
  bodyToRangeMin: [0.45, 0.55, 0.65, 0.75],
  closeLocationMin: [0.65, 0.7, 0.75, 0.8, 0.85, 0.9],
  volumeRatioMin: [0.8, 0.9, 1, 1.1, 1.25, 1.5],
});

const INTERSECTION_GRID = Object.freeze({
  priorDayRangeMedianRatioMax: [0.8, 0.9, 1],
  priorRangeEntryAtrMin: [6, 8],
  priorRangeEntryAtrMax: [16, 20, 30],
  bodyAtrMin: [0.55, 0.7, 0.9],
  bodyToRangeMin: [0.55, 0.65, 0.75],
});

function round(value, digits = 6) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Number(parsed.toFixed(digits)) : null;
}

function slice(candles, from, to) {
  const start = Date.parse(from);
  const end = Date.parse(to);
  return candles.filter((candle) => {
    const value = Date.parse(candle.time);
    return value >= start && value < end;
  });
}

function withSpread(candles, from, to) {
  const warmupFrom = new Date(Math.max(Date.parse(FULL_WINDOW.from), Date.parse(from) - 35 * 86400000)).toISOString();
  return slice(candles, warmupFrom, to).map((candle) => ({ ...candle, spreadPrice: COST.spread }));
}

function buildSymbolCustom(parameters, suffix) {
  return {
    _id: `xauusd-prior-day-diagnostics-${suffix}`,
    symbol: SYMBOL,
    symbolCustomName: LOGIC_NAME,
    logicName: LOGIC_NAME,
    registryLogicName: LOGIC_NAME,
    version: Logic.XAUUSD_PRIOR_DAY_COMPRESSION_BREAKOUT_V1_VERSION,
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    allowLive: false,
    isPrimaryLive: false,
    timeframes: { setupTimeframe: '15m', entryTimeframe: '5m', higherTimeframe: '15m' },
    parameters,
    riskConfig: { maxRiskPerTradePct: 0.15, maxDailyLossR: 1, maxConsecutiveLosses: 2 },
  };
}

async function run(data, parameters, window) {
  const entry = withSpread(data.m5, window.from, window.to);
  const setup = withSpread(data.m15, window.from, window.to);
  const originalLog = console.log;
  console.log = () => {};
  try {
    return await runSymbolCustomBacktestSimulation({
      symbolCustom: buildSymbolCustom(parameters, window.name),
      logic: new Logic(),
      logicName: LOGIC_NAME,
      candles: { setup, entry, higher: setup },
      parameters,
      costModel: { ...COST, source: 'fixed_xauusd_prior_day_diagnostics' },
      initialBalance: INITIAL_BALANCE,
      options: { tradeStartTime: window.from, tradeEndTime: window.to, entryDelayBars: 0 },
    });
  } finally {
    console.log = originalLog;
  }
}

function featureRow(trade = {}) {
  const state = trade.executionSignal?.metadata?.dailyState || {};
  const riskDistance = Math.abs(Number(trade.entryPrice) - Number(trade.originalSl ?? trade.sl));
  const favourableDistance = trade.side === 'BUY'
    ? Number(trade.maxFavourablePrice) - Number(trade.entryPrice)
    : Number(trade.entryPrice) - Number(trade.maxFavourablePrice);
  return {
    trade,
    pnl: Number(trade.pnl) || 0,
    side: trade.side,
    insideDay: state.insideDay === true,
    priorDayRangeMedianRatio: Number(state.priorDayRangeMedianRatio),
    priorRangeEntryAtr: Number(state.priorRangeEntryAtr),
    priorCloseLocation: Number(state.priorDay?.closeLocation),
    bodyAtr: Number(state.bodyAtr),
    bodyToRange: Number(state.bodyToRange),
    closeLocation: Number(state.closeLocation),
    volumeRatio: Number(state.volumeRatio),
    mfeR: riskDistance > 0 ? favourableDistance / riskDistance : null,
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

function thresholdPassed(row, key, threshold) {
  if (key.endsWith('Max')) return row[key.slice(0, -3)] <= threshold;
  if (key.endsWith('Min')) return row[key.slice(0, -3)] >= threshold;
  return false;
}

function group(rows, keyFn) {
  const groups = new Map();
  rows.forEach((row) => {
    const key = keyFn(row);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  });
  return [...groups.entries()].map(([key, groupRows]) => ({ key, ...summarize(groupRows) })).sort((left, right) => String(left.key).localeCompare(String(right.key)));
}

function lossStreaks(rows = []) {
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
  return streaks.sort((left, right) => right.length - left.length).slice(0, 8).map((streak) => ({
    losses: streak.length,
    from: streak[0].trade.entryTime,
    to: streak.at(-1).trade.exitTime,
    trades: streak.map((row) => ({
      entryTime: row.trade.entryTime,
      side: row.side,
      hourUtc: row.trade.entryHourUtc,
      priorDayRangeMedianRatio: round(row.priorDayRangeMedianRatio),
      priorRangeEntryAtr: round(row.priorRangeEntryAtr),
      priorCloseLocation: round(row.priorCloseLocation),
      bodyAtr: round(row.bodyAtr),
      bodyToRange: round(row.bodyToRange),
      closeLocation: round(row.closeLocation),
      volumeRatio: round(row.volumeRatio),
      mfeR: round(row.mfeR),
      insideDay: row.insideDay,
    })),
  }));
}

function buildIntersectionCandidates(rowsByWindow) {
  const candidates = [];
  for (const priorDayRangeMedianRatioMax of INTERSECTION_GRID.priorDayRangeMedianRatioMax) {
    for (const priorRangeEntryAtrMin of INTERSECTION_GRID.priorRangeEntryAtrMin) {
      for (const priorRangeEntryAtrMax of INTERSECTION_GRID.priorRangeEntryAtrMax) {
        for (const bodyAtrMin of INTERSECTION_GRID.bodyAtrMin) {
          for (const bodyToRangeMin of INTERSECTION_GRID.bodyToRangeMin) {
            const filters = { priorDayRangeMedianRatioMax, priorRangeEntryAtrMin, priorRangeEntryAtrMax, bodyAtrMin, bodyToRangeMin };
            const filtered = rowsByWindow.map(({ name, rows }) => ({
              name,
              rows: rows.filter((row) => Object.entries(filters).every(([key, threshold]) => thresholdPassed(row, key, threshold))),
            }));
            const windows = filtered.map(({ name, rows }) => ({ name, ...summarize(rows) }));
            const oos = summarize(filtered.slice(1).flatMap(({ rows }) => rows));
            const training = windows[0];
            const positiveWindows = windows.filter((window) => window.profitFactor > 1 && window.netPnl > 0).length;
            const minProfitFactor = Math.min(...windows.map((window) => Number(window.profitFactor) || 0));
            const eligible = training.trades >= 65 && oos.trades >= 55 && windows.slice(1).every((window) => window.trades >= 12) && positiveWindows === windows.length;
            const score = eligible
              ? Math.min(training.profitFactor || 0, 2) * 30
                + Math.min(oos.profitFactor || 0, 2) * 35
                + Math.min(minProfitFactor, 1.5) * 25
                + Math.min(oos.trades / 80, 1.5) * 10
              : 0;
            candidates.push({ filters, windows, oos, positiveWindows, minProfitFactor: round(minProfitFactor), eligible, score: round(score) });
          }
        }
      }
    }
  }
  return candidates.sort((left, right) => right.score - left.score || right.oos.trades - left.oos.trades);
}

async function main() {
  const data = {
    m5: JSON.parse(fs.readFileSync(path.join(CACHE_DIR, 'xauusd-5m-2022-2026.json'), 'utf8')),
    m15: JSON.parse(fs.readFileSync(path.join(CACHE_DIR, 'xauusd-15m-2022-2026.json'), 'utf8')),
  };
  const parameters = {
    ...new Logic().getDefaultParameters(),
    enabled: true,
    debugSignal: false,
    enableBuy: true,
    enableSell: true,
    maxPriorDayRangeMedianRatio: 1,
    minBuyPriorCloseLocation: 0,
    maxSellPriorCloseLocation: 1,
    targetRewardRisk: 2,
    requireInsideDay: false,
    minPriorDayRangeEntryAtr: 8,
    maxPriorDayRangeEntryAtr: 30,
    minBreakoutBodyAtr: 0.55,
    minBodyToRange: 0.65,
    minCloseLocation: 0.65,
    minVolumeRatio: 0.8,
    minStopAtr: 0.6,
    maxStopAtr: 2,
    useBreakeven: true,
    breakevenTriggerR: 1,
    useTrailing: false,
    spreadAtrMaxRatio: 0.25,
  };
  const analyses = [];
  const rowsByWindow = [];
  for (const window of WINDOWS) {
    const simulation = await run(data, parameters, window);
    const rows = simulation.trades.map(featureRow);
    rowsByWindow.push({ name: window.name, rows });
    const thresholds = Object.fromEntries(Object.entries(THRESHOLDS).map(([key, values]) => [
      key,
      values.map((threshold) => ({ threshold, ...summarize(rows.filter((row) => thresholdPassed(row, key, threshold))) })),
    ]));
    analyses.push({
      window,
      summary: summarize(rows),
      engineSummary: { trades: simulation.summary.trades, profitFactor: round(simulation.summary.profitFactor), netPnl: round(simulation.summary.netPnl), maxConsecutiveLosses: simulation.summary.maxConsecutiveLosses },
      thresholds,
      sides: group(rows, (row) => row.side),
      insideDay: group(rows, (row) => row.insideDay),
      hoursUtc: group(rows, (row) => String(row.trade.entryHourUtc).padStart(2, '0')),
      weekdaysUtc: group(rows, (row) => new Date(row.trade.entryTime).getUTCDay()),
      months: group(rows, (row) => row.trade.entryTime.slice(0, 7)),
      exitReasons: group(rows, (row) => row.trade.exitReason || 'UNKNOWN'),
      lossStreaks: lossStreaks(rows),
    });
    console.log(`[XAU PRIOR DAY DIAGNOSTICS] ${window.name}: ${rows.length} trades PF ${round(simulation.summary.profitFactor)}`);
  }
  const report = {
    generatedAt: new Date().toISOString(),
    status: 'post_rejection_failure_diagnostics',
    warning: 'Threshold summaries are post-trade diagnostics, not replacement simulations. The final 20% was opened only after V1 freeze and failure and is included here solely for rejected-model attribution.',
    candidateId: 'comp1_pct0.65_daily1',
    parameters,
    costModel: COST,
    intersectionGrid: INTERSECTION_GRID,
    intersectionCandidates: buildIntersectionCandidates(rowsByWindow).slice(0, 40),
    windows: analyses,
  };
  fs.writeFileSync(OUTPUT_PATH, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({ outputPath: OUTPUT_PATH }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
