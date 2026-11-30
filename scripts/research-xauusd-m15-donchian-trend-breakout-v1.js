const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const Logic = require('../src/symbolCustom/logics/XauusdM15DonchianTrendBreakoutV1');
const { runSymbolCustomBacktestSimulation } = require('../src/services/symbolCustomBacktestRunnerService');

const SYMBOL = 'XAUUSD';
const LOGIC_NAME = Logic.XAUUSD_M15_DONCHIAN_TREND_BREAKOUT_V1;
const INITIAL_BALANCE = 100000;
const FULL_WINDOW = Object.freeze({ from: '2022-01-03T01:00:00.000Z', to: '2026-07-18T00:00:00.000Z' });
const CACHE_DIR = path.resolve(__dirname, '..', 'reports', '_xauusd-m15-squeeze-candle-cache-paper');
const LOGIC_PATH = path.resolve(__dirname, '..', 'src', 'symbolCustom', 'logics', 'XauusdM15DonchianTrendBreakoutV1.js');
const OUTPUT_PATH = path.resolve(__dirname, '..', 'reports', 'xauusd-m15-donchian-trend-breakout-v1-development-iteration1.json');
const COST = Object.freeze({ spread: 0.25, slippage: 0.002, commissionPerTrade: 0 });

function round(value, digits = 6) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Number(parsed.toFixed(digits)) : null;
}

function boundary(fraction) {
  const start = Date.parse(FULL_WINDOW.from);
  return new Date(start + (Date.parse(FULL_WINDOW.to) - start) * fraction).toISOString();
}

const BOUNDARIES = Object.freeze({ p50: boundary(0.5), p60: boundary(0.6), p70: boundary(0.7), p80: boundary(0.8) });
const FOLDS = Object.freeze([
  { name: 'fold_1_50_60', from: BOUNDARIES.p50, to: BOUNDARIES.p60 },
  { name: 'fold_2_60_70', from: BOUNDARIES.p60, to: BOUNDARIES.p70 },
  { name: 'fold_3_70_80', from: BOUNDARIES.p70, to: BOUNDARIES.p80 },
]);

function parseArgs(argv = process.argv.slice(2)) {
  const argument = argv.find((value) => value.startsWith('--finalists='));
  return { finalists: Math.max(1, Math.trunc(Number(argument?.split('=')[1]) || 16)) };
}

function hashFile(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function hashCandles(candles) {
  const hash = crypto.createHash('sha256');
  candles.forEach((candle) => hash.update(`${candle.time}|${candle.open}|${candle.high}|${candle.low}|${candle.close}|${candle.tickVolume ?? candle.volume ?? ''}|${candle.spread ?? ''}\n`));
  return hash.digest('hex');
}

function loadData() {
  const manifest = JSON.parse(fs.readFileSync(path.join(CACHE_DIR, 'manifest.json'), 'utf8'));
  if (!manifest.readOnly || manifest.scope !== 'paper' || manifest.results.some((result) => result.errors.length)) {
    throw new Error('Paper candle cache manifest is not a clean read-only snapshot');
  }
  const m5 = JSON.parse(fs.readFileSync(path.join(CACHE_DIR, 'xauusd-5m-2022-2026.json'), 'utf8'));
  const m15 = JSON.parse(fs.readFileSync(path.join(CACHE_DIR, 'xauusd-15m-2022-2026.json'), 'utf8'));
  return {
    m5,
    m15,
    snapshot: {
      source: { scope: manifest.scope, server: manifest.server, accountMode: manifest.accountMode },
      window: FULL_WINDOW,
      m5: { count: m5.length, first: m5[0]?.time, last: m5.at(-1)?.time, sha256: hashCandles(m5) },
      m15: { count: m15.length, first: m15[0]?.time, last: m15.at(-1)?.time, sha256: hashCandles(m15) },
    },
  };
}

function compact(summary = {}) {
  return {
    trades: Number(summary.trades) || 0,
    wins: Number(summary.wins) || 0,
    losses: Number(summary.losses) || 0,
    winRate: round(summary.winRate),
    profitFactor: round(summary.profitFactor),
    netPnl: round(summary.netPnl),
    grossWin: round(summary.grossWin),
    grossLoss: round(summary.grossLoss),
    avgR: round(summary.avgR),
    maxDrawdown: round(summary.maxDrawdown),
    maxDrawdownPct: round((Number(summary.maxDrawdown) || 0) / INITIAL_BALANCE * 100),
    maxConsecutiveLosses: Number(summary.maxConsecutiveLosses) || 0,
    rawSignals: Number(summary.rawSignals) || 0,
    rejectedSignals: Number(summary.rejectedSignals) || 0,
  };
}

function aggregate(summaries) {
  const result = summaries.reduce((acc, summary) => ({
    trades: acc.trades + summary.trades,
    wins: acc.wins + summary.wins,
    losses: acc.losses + summary.losses,
    grossWin: acc.grossWin + summary.grossWin,
    grossLoss: acc.grossLoss + summary.grossLoss,
    netPnl: acc.netPnl + summary.netPnl,
    maxDrawdown: Math.max(acc.maxDrawdown, summary.maxDrawdown),
    maxConsecutiveLosses: Math.max(acc.maxConsecutiveLosses, summary.maxConsecutiveLosses),
  }), { trades: 0, wins: 0, losses: 0, grossWin: 0, grossLoss: 0, netPnl: 0, maxDrawdown: 0, maxConsecutiveLosses: 0 });
  return {
    ...result,
    winRate: result.trades ? round(result.wins / result.trades) : null,
    profitFactor: result.grossLoss > 0 ? round(result.grossWin / result.grossLoss) : null,
    maxDrawdownPct: round(result.maxDrawdown / INITIAL_BALANCE * 100),
  };
}

function annualized(summary, window) {
  const days = (Date.parse(window.to) - Date.parse(window.from)) / 86400000;
  return days > 0 ? round(summary.trades * 365 / days, 2) : 0;
}

function score(summary, annualTrades) {
  const pf = Number(summary.profitFactor) || 0;
  const drawdown = Math.max(1, Number(summary.maxDrawdown) || 0);
  return round(Math.min(pf, 2.5) * 45 + Math.min(annualTrades / 100, 1.5) * 30 + Math.max(-1, Math.min(2, Number(summary.netPnl) / drawdown)) * 25, 4);
}

function buildGrid() {
  const directions = [
    { id: 'buy', enableBuy: true, enableSell: false },
    { id: 'sell', enableBuy: false, enableSell: true },
    { id: 'both', enableBuy: true, enableSell: true },
  ];
  const candidates = [];
  for (const direction of directions) {
    for (const channelBars of [12, 20, 32]) {
      for (const minChannelSlopeAtr of [0, 0.1]) {
        for (const targetRewardRisk of [2, 3]) {
          const patch = {
            ...direction,
            channelBars,
            minChannelSlopeAtr,
            targetRewardRisk,
            minSetupAtrRegimeRatio: 0.5,
            maxSetupAtrRegimeRatio: 2.5,
            minChannelWidthAtr: 1.5,
            maxChannelWidthAtr: 15,
            minBuyLongChannelPosition: 0.55,
            maxSellLongChannelPosition: 0.45,
            minBreakoutBodyAtr: 0.35,
            minBodyToRange: 0.45,
            minCloseLocation: 0.65,
            minVolumeRatio: 0.8,
            minStopAtr: 0.6,
            maxStopAtr: 2,
            useBreakeven: true,
            breakevenTriggerR: 1,
            useTrailing: true,
            trailingStartR: 1.5,
            trailingDistanceAtr: 1.2,
            spreadAtrMaxRatio: 0.25,
          };
          candidates.push({ id: `${direction.id}_ch${channelBars}_slope${minChannelSlopeAtr}_rr${targetRewardRisk}`, patch });
        }
      }
    }
  }
  return candidates;
}

function slice(candles, from, to) {
  const start = Date.parse(from);
  const end = Date.parse(to);
  return candles.filter((candle) => {
    const epoch = Date.parse(candle.time);
    return epoch >= start && epoch < end;
  });
}

function buildSymbolCustom(parameters, suffix) {
  return {
    _id: `xauusd-m15-donchian-v1-${suffix}`,
    symbol: SYMBOL,
    symbolCustomName: LOGIC_NAME,
    logicName: LOGIC_NAME,
    registryLogicName: LOGIC_NAME,
    version: Logic.XAUUSD_M15_DONCHIAN_TREND_BREAKOUT_V1_VERSION,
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

async function run({ data, parameters, window, suffix }) {
  const warmupFrom = new Date(Math.max(Date.parse(FULL_WINDOW.from), Date.parse(window.from) - 21 * 86400000)).toISOString();
  const spread = (candles) => slice(candles, warmupFrom, window.to).map((candle) => ({ ...candle, spreadPrice: COST.spread }));
  const entry = spread(data.m5);
  const setup = spread(data.m15);
  const originalLog = console.log;
  console.log = () => {};
  try {
    return await runSymbolCustomBacktestSimulation({
      symbolCustom: buildSymbolCustom(parameters, suffix),
      logic: new Logic(),
      logicName: LOGIC_NAME,
      candles: { setup, entry, higher: setup },
      parameters,
      costModel: { ...COST, source: 'fixed_xauusd_paper_cache_baseline' },
      initialBalance: INITIAL_BALANCE,
      options: { tradeStartTime: window.from, tradeEndTime: window.to, entryDelayBars: 0 },
    });
  } finally {
    console.log = originalLog;
  }
}

function diagnostics(simulation) {
  const ratios = simulation.trades.map((trade) => Number(trade.requestedRiskAmount) > 0 ? Number(trade.plannedRiskAmount) / Number(trade.requestedRiskAmount) : null).filter(Number.isFinite);
  return {
    aggressiveMinLotTrades: simulation.trades.filter((trade) => trade.aggressiveMinLotApplied === true).length,
    maxPlannedToRequestedRiskRatio: ratios.length ? round(Math.max(...ratios)) : null,
    noSignalReasonCounts: simulation.summary.noSignalReasonCounts || {},
  };
}

async function main() {
  const options = parseArgs();
  const started = Date.now();
  const data = loadData();
  const defaults = { ...new Logic().getDefaultParameters(), enabled: true, debugSignal: false };
  const trainingWindow = { from: FULL_WINDOW.from, to: BOUNDARIES.p50 };
  const developmentWindow = { from: FULL_WINDOW.from, to: BOUNDARIES.p80 };
  const baseline = await run({ data, parameters: defaults, window: developmentWindow, suffix: 'baseline' });
  console.log(`[XAU DONCHIAN] baseline ${baseline.summary.trades} trades PF ${round(baseline.summary.profitFactor)}`);
  const training = [];
  const grid = buildGrid();
  for (let index = 0; index < grid.length; index += 1) {
    const candidate = grid[index];
    const parameters = { ...defaults, ...candidate.patch };
    const simulation = await run({ data, parameters, window: trainingWindow, suffix: `training-${candidate.id}` });
    const summary = compact(simulation.summary);
    const yearly = annualized(summary, trainingWindow);
    training.push({ ...candidate, summary, annualizedTrades: yearly, score: score(summary, yearly) });
    if ((index + 1) % 9 === 0) console.log(`[XAU DONCHIAN] grid ${index + 1}/${grid.length}`);
  }
  training.sort((left, right) => right.score - left.score || right.summary.trades - left.summary.trades);
  const finalists = [];
  for (const candidate of training.slice(0, options.finalists)) {
    const parameters = { ...defaults, ...candidate.patch };
    const folds = [];
    for (const fold of FOLDS) {
      const simulation = await run({ data, parameters, window: fold, suffix: `${candidate.id}-${fold.name}` });
      folds.push({ name: fold.name, window: { from: fold.from, to: fold.to }, summary: compact(simulation.summary) });
    }
    const combined = aggregate(folds.map((fold) => fold.summary));
    const positiveFolds = folds.filter((fold) => fold.summary.netPnl > 0 && fold.summary.profitFactor > 1).length;
    const minFoldProfitFactor = Math.min(...folds.map((fold) => Number(fold.summary.profitFactor) || 0));
    const yearly = annualized(combined, { from: BOUNDARIES.p50, to: BOUNDARIES.p80 });
    finalists.push({ ...candidate, folds, aggregate: combined, positiveFolds, minFoldProfitFactor: round(minFoldProfitFactor), oosAnnualizedTrades: yearly, robustScore: round(score(combined, yearly) + positiveFolds * 12 + Math.min(minFoldProfitFactor, 1.5) * 10, 4) });
    console.log(`[XAU DONCHIAN] finalist ${candidate.id}: ${combined.trades} trades PF ${combined.profitFactor} folds ${positiveFolds}/3`);
  }
  finalists.sort((left, right) => right.robustScore - left.robustScore || right.aggregate.trades - left.aggregate.trades);
  const report = {
    generatedAt: new Date().toISOString(),
    elapsedSeconds: round((Date.now() - started) / 1000, 2),
    researchStatus: 'development_only_candidate_specific_holdout_unopened',
    evidenceLevel: 'E3_development_walk_forward_only',
    evidenceWarning: 'Final 20% was not run. The date range has been used by other hypotheses, so it is not a globally pristine project holdout.',
    symbol: SYMBOL,
    logicName: LOGIC_NAME,
    initialBalance: INITIAL_BALANCE,
    engineContract: { timeBasis: 'canonical_epoch_utc_v2', executionTiming: 'v2_next_bar_open', setupBars: 'fully_closed_only' },
    fullWindow: FULL_WINDOW,
    boundaries: BOUNDARIES,
    folds: FOLDS,
    dataSnapshot: data.snapshot,
    logicSourceSha256: hashFile(LOGIC_PATH),
    costModel: COST,
    gridDefinition: { iteration: 1, candidates: grid.length, dimensions: ['direction', 'channelBars', 'minChannelSlopeAtr', 'targetRewardRisk'] },
    defaultParameters: defaults,
    baseline: { summary: compact(baseline.summary), diagnostics: diagnostics(baseline) },
    trainingTop: training.slice(0, 30),
    finalists,
    suggestedCandidate: finalists[0] || null,
  };
  fs.writeFileSync(OUTPUT_PATH, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({ outputPath: OUTPUT_PATH, suggestedCandidate: report.suggestedCandidate?.id || null, elapsedSeconds: report.elapsedSeconds }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
