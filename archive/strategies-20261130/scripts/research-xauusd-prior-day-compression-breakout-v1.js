const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const Logic = require('../src/symbolCustom/logics/XauusdPriorDayCompressionBreakoutV1');
const { runSymbolCustomBacktestSimulation } = require('../src/services/symbolCustomBacktestRunnerService');

const SYMBOL = 'XAUUSD';
const LOGIC_NAME = Logic.XAUUSD_PRIOR_DAY_COMPRESSION_BREAKOUT_V1;
const INITIAL_BALANCE = 100000;
const FULL_WINDOW = Object.freeze({ from: '2022-01-03T01:00:00.000Z', to: '2026-07-18T00:00:00.000Z' });
const CACHE_DIR = path.resolve(__dirname, '..', 'reports', '_xauusd-m15-squeeze-candle-cache-paper');
const LOGIC_PATH = path.resolve(__dirname, '..', 'src', 'symbolCustom', 'logics', 'XauusdPriorDayCompressionBreakoutV1.js');
const OUTPUT_PATH = path.resolve(__dirname, '..', 'reports', 'xauusd-prior-day-compression-breakout-v1-development-iteration5.json');
const FROZEN_PATH = path.resolve(__dirname, '..', 'reports', 'xauusd-prior-day-compression-breakout-v1-frozen.json');
const HOLDOUT_PATH = path.resolve(__dirname, '..', 'reports', 'xauusd-prior-day-compression-breakout-v1-holdout.json');
const COSTS = Object.freeze({
  baseline: { spread: 0.25, slippage: 0.002, commissionPerTrade: 0 },
  stress: { spread: 0.35, slippage: 0.004, commissionPerTrade: 0 },
  severe: { spread: 0.45, slippage: 0.008, commissionPerTrade: 0 },
});
const GATES = Object.freeze({
  full: { minTrades: 200, minProfitFactor: 1.5, maxDrawdownPct: 20, maxConsecutiveLosses: 4 },
  recent: { minTrades: 40, minProfitFactor: 1.3, maxDrawdownPct: 15, maxConsecutiveLosses: 4 },
  holdout: { minTrades: 35, minProfitFactor: 1.2, maxDrawdownPct: 12, maxConsecutiveLosses: 4 },
});

function round(value, digits = 6) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Number(parsed.toFixed(digits)) : null;
}

function parseArgs(argv = process.argv.slice(2)) {
  const options = { phase: 'development', candidateId: null };
  argv.forEach((argument) => {
    const [key, value] = argument.replace(/^--/, '').split('=');
    if (key === 'phase') options.phase = value;
    if (key === 'candidateId') options.candidateId = value;
  });
  return options;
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

function hashFile(filePath) { return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex'); }

function hashCandles(candles) {
  const hash = crypto.createHash('sha256');
  candles.forEach((candle) => hash.update(`${candle.time}|${candle.open}|${candle.high}|${candle.low}|${candle.close}|${candle.tickVolume ?? candle.volume ?? ''}|${candle.spread ?? ''}\n`));
  return hash.digest('hex');
}

function loadData() {
  const manifest = JSON.parse(fs.readFileSync(path.join(CACHE_DIR, 'manifest.json'), 'utf8'));
  if (!manifest.readOnly || manifest.scope !== 'paper' || manifest.results.some((result) => result.errors.length)) throw new Error('Paper candle cache is not a clean read-only snapshot');
  const m5 = JSON.parse(fs.readFileSync(path.join(CACHE_DIR, 'xauusd-5m-2022-2026.json'), 'utf8'));
  const m15 = JSON.parse(fs.readFileSync(path.join(CACHE_DIR, 'xauusd-15m-2022-2026.json'), 'utf8'));
  return {
    m5,
    m15,
    snapshot: {
      source: { scope: manifest.scope, server: manifest.server, accountMode: manifest.accountMode },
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
  return round(Math.min(pf, 2.5) * 45 + Math.min(annualTrades / 80, 1.5) * 30 + Math.max(-1, Math.min(2, Number(summary.netPnl) / drawdown)) * 25, 4);
}

function buildGrid() {
  const candidates = [];
  for (const targetRewardRisk of [1.8, 2, 2.2]) {
    for (const breakevenTriggerR of [0.7, 0.8, 0.9, 1, 1.2]) {
          const patch = {
            enableBuy: true,
            enableSell: true,
            minBuyPriorCloseLocation: 0,
            maxSellPriorCloseLocation: 1,
            maxPriorDayRangeMedianRatio: 1,
            minPriorDayRangeEntryAtr: 8,
            maxPriorDayRangeEntryAtr: 30,
            minBreakoutBodyAtr: 0.55,
            minBodyToRange: 0.65,
            cooldownBarsAfterSL: 24,
            maxDailyTrades: 1,
            targetRewardRisk,
            requireInsideDay: false,
            minCloseLocation: 0.65,
            minVolumeRatio: 0.8,
            minStopAtr: 0.6,
            maxStopAtr: 2,
            useBreakeven: true,
            breakevenTriggerR,
            useTrailing: false,
            spreadAtrMaxRatio: 0.25,
          };
          candidates.push({ id: `rr${targetRewardRisk}_be${breakevenTriggerR}`, patch });
    }
  }
  return candidates;
}

function slice(candles, from, to) {
  const start = Date.parse(from);
  const end = Date.parse(to);
  return candles.filter((candle) => {
    const value = Date.parse(candle.time);
    return value >= start && value < end;
  });
}

function buildSymbolCustom(parameters, suffix) {
  return {
    _id: `xauusd-prior-day-compression-v1-${suffix}`,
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

async function run({ data, parameters, window, suffix, cost = COSTS.baseline }) {
  const warmupFrom = new Date(Math.max(Date.parse(FULL_WINDOW.from), Date.parse(window.from) - 35 * 86400000)).toISOString();
  const spread = (candles) => slice(candles, warmupFrom, window.to).map((candle) => ({ ...candle, spreadPrice: cost.spread }));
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
      costModel: { ...cost, source: `fixed_xauusd_paper_cache_spread_${cost.spread}_slippage_${cost.slippage}` },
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
  };
}

async function development() {
  const started = Date.now();
  const data = loadData();
  const defaults = { ...new Logic().getDefaultParameters(), enabled: true, debugSignal: false };
  const trainingWindow = { from: FULL_WINDOW.from, to: BOUNDARIES.p50 };
  const developmentWindow = { from: FULL_WINDOW.from, to: BOUNDARIES.p80 };
  const baseline = await run({ data, parameters: defaults, window: developmentWindow, suffix: 'baseline' });
  console.log(`[XAU PRIOR DAY] baseline ${baseline.summary.trades} trades PF ${round(baseline.summary.profitFactor)}`);
  const training = [];
  const grid = buildGrid();
  for (let index = 0; index < grid.length; index += 1) {
    const candidate = grid[index];
    const parameters = { ...defaults, ...candidate.patch };
    const simulation = await run({ data, parameters, window: trainingWindow, suffix: `training-${candidate.id}` });
    const summary = compact(simulation.summary);
    const yearly = annualized(summary, trainingWindow);
    training.push({ ...candidate, summary, annualizedTrades: yearly, score: score(summary, yearly) });
    if ((index + 1) % 9 === 0) console.log(`[XAU PRIOR DAY] grid ${index + 1}/${grid.length}`);
  }
  training.sort((left, right) => right.score - left.score || right.summary.trades - left.summary.trades);
  const finalists = [];
  for (const candidate of training) {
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
    console.log(`[XAU PRIOR DAY] finalist ${candidate.id}: ${combined.trades} trades PF ${combined.profitFactor} folds ${positiveFolds}/3`);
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
    costModel: COSTS.baseline,
    gridDefinition: { iteration: 5, candidates: grid.length, dimensions: ['targetRewardRisk', 'breakevenTriggerR'], fixed: { direction: 'both', maxPriorDayRangeMedianRatio: 1, priorRangeEntryAtr: [8, 30], minBreakoutBodyAtr: 0.55, minBodyToRange: 0.65, neutralPriorCloseBias: true, maxDailyTrades: 1, maxDailyLosses: 1, cooldownBarsAfterSL: 24 } },
    defaultParameters: defaults,
    baseline: { summary: compact(baseline.summary), diagnostics: diagnostics(baseline) },
    trainingTop: training.slice(0, 30),
    finalists,
    suggestedCandidate: finalists[0] || null,
  };
  fs.writeFileSync(OUTPUT_PATH, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({ outputPath: OUTPUT_PATH, suggestedCandidate: report.suggestedCandidate?.id || null, elapsedSeconds: report.elapsedSeconds }, null, 2));
}

function freeze(options) {
  if (!options.candidateId) throw new Error('--candidateId is required');
  if (fs.existsSync(FROZEN_PATH)) throw new Error('Frozen candidate already exists');
  const report = JSON.parse(fs.readFileSync(OUTPUT_PATH, 'utf8'));
  const candidate = report.finalists.find((item) => item.id === options.candidateId);
  if (!candidate) throw new Error('Candidate is not a recorded finalist');
  const defaults = new Logic().getDefaultParameters();
  const mismatches = Object.entries(candidate.patch).filter(([key, value]) => JSON.stringify(defaults[key]) !== JSON.stringify(value));
  if (mismatches.length) throw new Error(`Source defaults do not match candidate: ${JSON.stringify(mismatches)}`);
  const frozen = {
    frozenAt: new Date().toISOString(),
    status: 'source_frozen_candidate_specific_holdout_unopened',
    evidenceLevel: 'E3_source_frozen',
    candidateId: candidate.id,
    parameters: { ...defaults, enabled: true, debugSignal: false },
    developmentEvidence: candidate,
    developmentReportSha256: hashFile(OUTPUT_PATH),
    logicSourceSha256: hashFile(LOGIC_PATH),
    dataSnapshot: report.dataSnapshot,
    holdoutWindow: { from: BOUNDARIES.p80, to: FULL_WINDOW.to },
    holdoutOpened: false,
    evidenceBoundary: 'Candidate-specific holdout is unopened, but the same dates were previously used by other XAUUSD hypotheses.',
  };
  fs.writeFileSync(FROZEN_PATH, `${JSON.stringify(frozen, null, 2)}\n`, { flag: 'wx' });
  console.log(JSON.stringify({ outputPath: FROZEN_PATH, candidateId: candidate.id }, null, 2));
}

function gate(summary, threshold) {
  const checks = {
    trades: summary.trades >= threshold.minTrades,
    profitFactor: summary.profitFactor >= threshold.minProfitFactor,
    maxDrawdownPct: summary.maxDrawdownPct <= threshold.maxDrawdownPct,
    maxConsecutiveLosses: summary.maxConsecutiveLosses <= threshold.maxConsecutiveLosses,
  };
  return { passed: Object.values(checks).every(Boolean), checks, threshold };
}

async function holdout() {
  if (fs.existsSync(HOLDOUT_PATH)) throw new Error('Holdout report already exists');
  const frozen = JSON.parse(fs.readFileSync(FROZEN_PATH, 'utf8'));
  if (frozen.holdoutOpened || hashFile(LOGIC_PATH) !== frozen.logicSourceSha256) throw new Error('Frozen source integrity failed; holdout remains sealed');
  const data = loadData();
  if (data.snapshot.m5.sha256 !== frozen.dataSnapshot.m5.sha256 || data.snapshot.m15.sha256 !== frozen.dataSnapshot.m15.sha256) throw new Error('Data snapshot changed; holdout remains sealed');
  const recentWindow = { from: new Date(Date.parse(FULL_WINDOW.to) - 365 * 86400000).toISOString(), to: FULL_WINDOW.to };
  const runs = {};
  for (const [name, cost] of Object.entries(COSTS)) {
    const simulation = await run({ data, parameters: frozen.parameters, window: frozen.holdoutWindow, cost, suffix: `holdout-${name}` });
    runs[`holdout_${name}`] = { summary: compact(simulation.summary), diagnostics: diagnostics(simulation) };
  }
  for (const [name, cost] of Object.entries({ baseline: COSTS.baseline, stress: COSTS.stress })) {
    const full = await run({ data, parameters: frozen.parameters, window: FULL_WINDOW, cost, suffix: `full-${name}` });
    const recent = await run({ data, parameters: frozen.parameters, window: recentWindow, cost, suffix: `recent-${name}` });
    runs[`full_${name}`] = { summary: compact(full.summary), diagnostics: diagnostics(full) };
    runs[`recent_${name}`] = { summary: compact(recent.summary), diagnostics: diagnostics(recent) };
  }
  const gates = {
    full: gate(runs.full_baseline.summary, GATES.full),
    recent: gate(runs.recent_baseline.summary, GATES.recent),
    holdout: gate(runs.holdout_baseline.summary, GATES.holdout),
    fullStressPositive: runs.full_stress.summary.profitFactor > 1 && runs.full_stress.summary.netPnl > 0,
    recentStressPositive: runs.recent_stress.summary.profitFactor > 1 && runs.recent_stress.summary.netPnl > 0,
    holdoutStressPositive: runs.holdout_stress.summary.profitFactor > 1 && runs.holdout_stress.summary.netPnl > 0,
    holdoutSeverePositive: runs.holdout_severe.summary.profitFactor > 1 && runs.holdout_severe.summary.netPnl > 0,
    allDevelopmentFoldsPositive: frozen.developmentEvidence.positiveFolds === 3,
  };
  const candidateSpecificHistoricalGatesPassed = Object.values(gates).every((item) => typeof item === 'boolean' ? item : item.passed);
  const report = {
    generatedAt: new Date().toISOString(),
    evidenceLevel: candidateSpecificHistoricalGatesPassed ? 'E4_candidate_specific_holdout_passed' : 'E3_candidate_specific_holdout_failed',
    researchStatus: candidateSpecificHistoricalGatesPassed ? 'candidate_specific_historical_gates_passed_forward_paper_required' : 'historical_promotion_rejected',
    liveReady: false,
    liveReadyReason: candidateSpecificHistoricalGatesPassed
      ? 'E5 fixed forward paper and a globally pristine temporal holdout remain required.'
      : 'Historical promotion gates failed.',
    evidenceBoundary: 'The holdout is untouched by this candidate, but project-level strategy selection has seen the same dates through other XAUUSD hypotheses.',
    candidateId: frozen.candidateId,
    windows: { full: FULL_WINDOW, recent: recentWindow, holdout: frozen.holdoutWindow },
    costs: COSTS,
    gateThresholds: GATES,
    gates,
    candidateSpecificHistoricalGatesPassed,
    historicalPromotionPassed: false,
    parameters: frozen.parameters,
    developmentEvidence: frozen.developmentEvidence,
    integrity: { logicSourceSha256: hashFile(LOGIC_PATH), dataSnapshot: data.snapshot },
    runs,
  };
  fs.writeFileSync(HOLDOUT_PATH, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
  fs.writeFileSync(FROZEN_PATH, `${JSON.stringify({ ...frozen, holdoutOpened: true, holdoutOpenedAt: report.generatedAt, holdoutReportSha256: hashFile(HOLDOUT_PATH) }, null, 2)}\n`);
  console.log(JSON.stringify({ outputPath: HOLDOUT_PATH, evidenceLevel: report.evidenceLevel, candidateSpecificHistoricalGatesPassed, liveReady: false }, null, 2));
}

async function main() {
  const options = parseArgs();
  if (options.phase === 'development') return development();
  if (options.phase === 'freeze') return freeze(options);
  if (options.phase === 'holdout') return holdout();
  throw new Error(`Unsupported phase ${options.phase}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
