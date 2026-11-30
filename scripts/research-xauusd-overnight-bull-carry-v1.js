const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const Logic = require('../src/symbolCustom/logics/XauusdOvernightBullCarryV1');
const { runSymbolCustomBacktestSimulation } = require('../src/services/symbolCustomBacktestRunnerService');

const SYMBOL = 'XAUUSD';
const LOGIC_NAME = Logic.XAUUSD_OVERNIGHT_BULL_CARRY_V1;
const INITIAL_BALANCE = 100000;
const FULL_WINDOW = Object.freeze({ from: '2022-01-03T01:00:00.000Z', to: '2026-07-18T00:00:00.000Z' });
const CACHE_DIR = path.resolve(__dirname, '..', 'reports', '_xauusd-m15-squeeze-candle-cache-paper');
const LOGIC_PATH = path.resolve(__dirname, '..', 'src', 'symbolCustom', 'logics', 'XauusdOvernightBullCarryV1.js');
const OUTPUT_PATH = path.resolve(__dirname, '..', 'reports', 'xauusd-overnight-bull-carry-v1-development-iteration8.json');
const FROZEN_PATH = path.resolve(__dirname, '..', 'reports', 'xauusd-overnight-bull-carry-v1-frozen.json');
const HOLDOUT_PATH = path.resolve(__dirname, '..', 'reports', 'xauusd-overnight-bull-carry-v1-holdout.json');
const BREAKEVEN_TRIGGERS = Object.freeze([1, 2, 3, 4, 5, 6]);
const TREND_REGIMES = Object.freeze(['bull_stack', 'bull_stack_slope']);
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

function hashFile(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function hashCandles(candles) {
  const hash = crypto.createHash('sha256');
  candles.forEach((candle) => {
    hash.update(`${candle.time}|${candle.open}|${candle.high}|${candle.low}|${candle.close}|${candle.tickVolume ?? candle.volume ?? ''}|${candle.spread ?? ''}\n`);
  });
  return hash.digest('hex');
}

function loadData() {
  const manifest = JSON.parse(fs.readFileSync(path.join(CACHE_DIR, 'manifest.json'), 'utf8'));
  if (!manifest.readOnly || manifest.scope !== 'paper' || manifest.results.some((result) => result.errors.length)) {
    throw new Error('Paper candle cache is not a clean read-only snapshot');
  }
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
  const result = summaries.reduce((accumulator, summary) => ({
    trades: accumulator.trades + summary.trades,
    wins: accumulator.wins + summary.wins,
    losses: accumulator.losses + summary.losses,
    grossWin: accumulator.grossWin + summary.grossWin,
    grossLoss: accumulator.grossLoss + summary.grossLoss,
    netPnl: accumulator.netPnl + summary.netPnl,
    maxDrawdown: Math.max(accumulator.maxDrawdown, summary.maxDrawdown),
    maxConsecutiveLosses: Math.max(accumulator.maxConsecutiveLosses, summary.maxConsecutiveLosses),
  }), { trades: 0, wins: 0, losses: 0, grossWin: 0, grossLoss: 0, netPnl: 0, maxDrawdown: 0, maxConsecutiveLosses: 0 });
  return {
    ...result,
    winRate: result.trades ? round(result.wins / result.trades) : null,
    profitFactor: result.grossLoss > 0 ? round(result.grossWin / result.grossLoss) : null,
    maxDrawdownPct: round(result.maxDrawdown / INITIAL_BALANCE * 100),
  };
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
    _id: `xauusd-overnight-bull-carry-v1-${suffix}`,
    symbol: SYMBOL,
    symbolCustomName: LOGIC_NAME,
    logicName: LOGIC_NAME,
    registryLogicName: LOGIC_NAME,
    version: Logic.XAUUSD_OVERNIGHT_BULL_CARRY_V1_VERSION,
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    allowLive: false,
    isPrimaryLive: false,
    timeframes: { setupTimeframe: '5m', entryTimeframe: '5m', higherTimeframe: '15m' },
    parameters,
    riskConfig: { maxRiskPerTradePct: 0.15, maxDailyLossR: 1, maxConsecutiveLosses: 2 },
  };
}

async function run({ data, parameters, window, suffix, cost = COSTS.baseline }) {
  const warmupFrom = new Date(Math.max(Date.parse(FULL_WINDOW.from), Date.parse(window.from) - 14 * 86400000)).toISOString();
  const withSpread = (candles) => slice(candles, warmupFrom, window.to).map((candle) => ({ ...candle, spreadPrice: cost.spread }));
  const entry = withSpread(data.m5);
  const higher = withSpread(data.m15);
  const originalLog = console.log;
  console.log = () => {};
  try {
    return await runSymbolCustomBacktestSimulation({
      symbolCustom: buildSymbolCustom(parameters, suffix),
      logic: new Logic(),
      logicName: LOGIC_NAME,
      candles: { setup: entry, entry, higher },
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
  const ratios = simulation.trades
    .map((trade) => Number(trade.requestedRiskAmount) > 0 ? Number(trade.plannedRiskAmount) / Number(trade.requestedRiskAmount) : null)
    .filter(Number.isFinite);
  const exitReasons = simulation.trades.reduce((result, trade) => {
    const key = String(trade.exitReasonDetail || trade.exitReason || 'UNKNOWN');
    result[key] = (result[key] || 0) + 1;
    return result;
  }, {});
  let currentLossSequence = [];
  let maxLossSequence = [];
  simulation.trades.forEach((trade) => {
    const pnl = Number(trade.pnl) || 0;
    if (pnl < 0) {
      const atrAtEntry = Number(trade.atrAtEntry);
      const entryPrice = Number(trade.entryPrice);
      const maxFavourablePrice = Number(trade.maxFavourablePrice);
      const maxAdversePrice = Number(trade.maxAdversePrice);
      currentLossSequence.push({
        entryTime: trade.entryTime,
        exitTime: trade.exitTime,
        pnl: round(pnl),
        rMultiple: round(trade.rMultiple),
        exitReason: String(trade.exitReasonDetail || trade.exitReason || 'UNKNOWN'),
        breakevenActivated: trade.breakevenActivated === true,
        mfeAtr: atrAtEntry > 0 && Number.isFinite(maxFavourablePrice) && Number.isFinite(entryPrice)
          ? round((maxFavourablePrice - entryPrice) / atrAtEntry)
          : null,
        maeAtr: atrAtEntry > 0 && Number.isFinite(maxAdversePrice) && Number.isFinite(entryPrice)
          ? round((entryPrice - maxAdversePrice) / atrAtEntry)
          : null,
      });
      if (currentLossSequence.length > maxLossSequence.length) maxLossSequence = [...currentLossSequence];
    } else if (pnl > 0) {
      currentLossSequence = [];
    }
  });
  return {
    aggressiveMinLotTrades: simulation.trades.filter((trade) => trade.aggressiveMinLotApplied === true).length,
    maxPlannedToRequestedRiskRatio: ratios.length ? round(Math.max(...ratios)) : null,
    exitReasons,
    maxLossSequence,
  };
}

function buildGrid() {
  return TREND_REGIMES.flatMap((trendRegimeMode) => BREAKEVEN_TRIGGERS.map((breakevenTriggerAtr) => ({
    id: `sl16_rr4_${trendRegimeMode}_be${breakevenTriggerAtr}`,
    patch: {
      confirmationMomentumBars: 0,
      requireBullishSignalBar: false,
      trendRegimeMode,
      trendFastEmaBars: 288,
      trendSlowEmaBars: 576,
      trendSlopeLookbackBars: 288,
      stopAtrMultiplier: 16,
      targetRewardRisk: 4,
      useBreakeven: true,
      breakevenTriggerAtr,
      breakevenIncludeSpreadCompensation: true,
    },
  })));
}

async function development() {
  const started = Date.now();
  const data = loadData();
  const defaults = { ...new Logic().getDefaultParameters(), enabled: true, debugSignal: false };
  const trainingWindow = { from: FULL_WINDOW.from, to: BOUNDARIES.p50 };
  const developmentWindow = { from: FULL_WINDOW.from, to: BOUNDARIES.p80 };
  const baseline = await run({ data, parameters: defaults, window: developmentWindow, suffix: 'baseline' });
  console.log(`[XAU OVERNIGHT CARRY] baseline ${baseline.summary.trades} trades PF ${round(baseline.summary.profitFactor)}`);

  const candidates = [];
  for (const candidate of buildGrid()) {
    const parameters = { ...defaults, ...candidate.patch };
    const trainingSimulation = await run({ data, parameters, window: trainingWindow, suffix: `training-${candidate.id}` });
    const training = compact(trainingSimulation.summary);
    const trainingDiagnostics = diagnostics(trainingSimulation);
    const folds = [];
    for (const fold of FOLDS) {
      const simulation = await run({ data, parameters, window: fold, suffix: `${candidate.id}-${fold.name}` });
      folds.push({
        name: fold.name,
        window: { from: fold.from, to: fold.to },
        summary: compact(simulation.summary),
        diagnostics: diagnostics(simulation),
      });
    }
    const oos = aggregate(folds.map((fold) => fold.summary));
    const positiveFolds = folds.filter((fold) => fold.summary.netPnl > 0 && fold.summary.profitFactor > 1).length;
    const minFoldProfitFactor = Math.min(...folds.map((fold) => Number(fold.summary.profitFactor) || 0));
    const maxFoldConsecutiveLosses = Math.max(...folds.map((fold) => Number(fold.summary.maxConsecutiveLosses) || 0));
    candidates.push({ ...candidate, training, trainingDiagnostics, folds, oos, positiveFolds, minFoldProfitFactor: round(minFoldProfitFactor), maxFoldConsecutiveLosses });
    console.log(`[XAU OVERNIGHT CARRY] ${candidate.id}: train ${training.trades}/PF ${training.profitFactor}; OOS ${oos.trades}/PF ${oos.profitFactor}; folds ${positiveFolds}/3 CL ${maxFoldConsecutiveLosses}`);
  }
  const eligible = candidates.filter((candidate) => candidate.training.trades >= 100
    && candidate.training.profitFactor >= 1.5
    && candidate.training.netPnl > 0
    && candidate.training.maxConsecutiveLosses <= 4
    && candidate.trainingDiagnostics.aggressiveMinLotTrades === 0
    && candidate.trainingDiagnostics.maxPlannedToRequestedRiskRatio <= 1.05
    && candidate.positiveFolds === 3
    && candidate.oos.profitFactor >= 1.3
    && candidate.minFoldProfitFactor >= 1.2
    && candidate.maxFoldConsecutiveLosses <= 4
    && candidate.folds.every((fold) => fold.diagnostics.aggressiveMinLotTrades === 0
      && fold.diagnostics.maxPlannedToRequestedRiskRatio <= 1.05));
  eligible.sort((left, right) => right.minFoldProfitFactor - left.minFoldProfitFactor || right.oos.profitFactor - left.oos.profitFactor);
  const neighborhoodEligible = eligible.filter((candidate) => {
    const index = BREAKEVEN_TRIGGERS.indexOf(candidate.patch.breakevenTriggerAtr);
    return eligible.some((other) => other.patch.trendRegimeMode === candidate.patch.trendRegimeMode
      && (other.patch.breakevenTriggerAtr === BREAKEVEN_TRIGGERS[index - 1]
        || other.patch.breakevenTriggerAtr === BREAKEVEN_TRIGGERS[index + 1]));
  });
  const selected = neighborhoodEligible[0] || null;
  const report = {
    generatedAt: new Date().toISOString(),
    elapsedSeconds: round((Date.now() - started) / 1000, 2),
    researchStatus: selected ? 'development_only_candidate_specific_holdout_unopened' : 'development_rejected_no_candidate_passed_training_and_walk_forward',
    evidenceLevel: selected ? 'E3_development_walk_forward_only' : 'E2_development_rejected',
    liveReady: false,
    symbol: SYMBOL,
    logicName: LOGIC_NAME,
    sourceHash: hashFile(LOGIC_PATH),
    dataSnapshot: data.snapshot,
    fullWindow: FULL_WINDOW,
    boundaries: BOUNDARIES,
    executionContract: 'canonical_epoch_utc_v2_next_bar_open',
    costModel: COSTS,
    hypothesis: {
      signal: '20:55 UTC Monday-Thursday only when M5 close is above its 288-bar reference and a broad two-day bullish EMA regime is present',
      entry: 'next M5 open; BUY only',
      exit: 'fixed 360-minute carry window with 16 ATR SL, 4R TP, and optional closed-bar breakeven adjustment',
      distinction: 'scheduled overnight bullish carry; no pullback, range breakout, VWAP, RSI, squeeze, or probability score',
    },
    searchSpace: {
      candidates: buildGrid().length,
      fixed: { signalHourUtc: 20, signalMinuteUtc: 55, entryWeekdaysUtc: [1, 2, 3, 4], atrPeriod: 42, momentumLookbackBars: 288, confirmationMomentumBars: 0, requireBullishSignalBar: false, trendFastEmaBars: 288, trendSlowEmaBars: 576, trendSlopeLookbackBars: 288, stopAtrMultiplier: 16, targetRewardRisk: 4, maxMinutesInTrade: 360, useBreakeven: true, breakevenIncludeSpreadCompensation: true },
      varied: { trendRegimeMode: TREND_REGIMES, breakevenTriggerAtr: BREAKEVEN_TRIGGERS },
    },
    selectionGate: { minTrainingTrades: 100, minTrainingProfitFactor: 1.5, positiveFolds: 3, minOosProfitFactor: 1.3, minFoldProfitFactor: 1.2, maxTrainingAndFoldConsecutiveLosses: 4, aggressiveMinLotTrades: 0, maxPlannedToRequestedRiskRatio: 1.05, adjacentBreakevenTriggersMustPass: true },
    baseline: { parameters: defaults, summary: compact(baseline.summary), diagnostics: diagnostics(baseline) },
    candidates,
    eligibleCandidateIds: eligible.map((candidate) => candidate.id),
    neighborhoodEligibleCandidateIds: neighborhoodEligible.map((candidate) => candidate.id),
    selectedCandidateId: selected?.id || null,
    selectedCandidate: selected,
    holdout: { status: selected ? 'sealed_not_opened' : 'not_eligible_to_open', window: { from: BOUNDARIES.p80, to: FULL_WINDOW.to } },
    promotionBlockers: selected
      ? ['Candidate-specific final 20% holdout is sealed.', 'Fixed cost gates, broker replay, parity, and forward paper are absent.', 'Strategy is unregistered and all paper/live flags remain false.']
      : ['No protective-level candidate passed training and all walk-forward constraints.', 'The final 20% remains sealed.', 'Strategy is ineligible for registry, paper, or live activation.'],
  };
  fs.writeFileSync(OUTPUT_PATH, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`[XAU OVERNIGHT CARRY] wrote ${OUTPUT_PATH}`);
  console.log(`[XAU OVERNIGHT CARRY] selected ${report.selectedCandidateId}`);
}

function freeze(options) {
  if (!options.candidateId) throw new Error('--candidateId is required');
  if (fs.existsSync(FROZEN_PATH)) throw new Error('Frozen candidate already exists');
  const report = JSON.parse(fs.readFileSync(OUTPUT_PATH, 'utf8'));
  if (report.selectedCandidateId !== options.candidateId) throw new Error('Candidate is not the recorded neighborhood-stable selection');
  const candidate = report.candidates.find((item) => item.id === options.candidateId);
  if (!candidate || !report.neighborhoodEligibleCandidateIds.includes(candidate.id)) throw new Error('Candidate did not pass the recorded development gates');
  const defaults = new Logic().getDefaultParameters();
  const mismatches = Object.entries(candidate.patch)
    .filter(([key, value]) => JSON.stringify(defaults[key]) !== JSON.stringify(value));
  if (mismatches.length) throw new Error(`Source defaults do not match candidate: ${JSON.stringify(mismatches)}`);
  if (hashFile(LOGIC_PATH) !== report.sourceHash) throw new Error('Development report source hash is stale');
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
    executionContract: report.executionContract,
    costModel: COSTS,
    gateThresholds: GATES,
    holdoutWindow: { from: BOUNDARIES.p80, to: FULL_WINDOW.to },
    holdoutOpened: false,
    evidenceBoundary: 'Candidate-specific holdout is unopened, but the same dates have been seen by other XAUUSD hypotheses and are not a globally pristine project holdout.',
  };
  fs.writeFileSync(FROZEN_PATH, `${JSON.stringify(frozen, null, 2)}\n`, { flag: 'wx' });
  console.log(JSON.stringify({ outputPath: FROZEN_PATH, candidateId: candidate.id, logicSourceSha256: frozen.logicSourceSha256 }, null, 2));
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

function riskDiagnosticsPassed(run) {
  return run.diagnostics.aggressiveMinLotTrades === 0
    && run.diagnostics.maxPlannedToRequestedRiskRatio <= 1.05;
}

async function holdout() {
  if (fs.existsSync(HOLDOUT_PATH)) throw new Error('Holdout report already exists');
  const frozen = JSON.parse(fs.readFileSync(FROZEN_PATH, 'utf8'));
  if (frozen.holdoutOpened || hashFile(LOGIC_PATH) !== frozen.logicSourceSha256) {
    throw new Error('Frozen source integrity failed; holdout remains sealed');
  }
  const data = loadData();
  if (data.snapshot.m5.sha256 !== frozen.dataSnapshot.m5.sha256
    || data.snapshot.m15.sha256 !== frozen.dataSnapshot.m15.sha256) {
    throw new Error('Data snapshot changed; holdout remains sealed');
  }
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
    developmentNeighborhoodStable: true,
    allRunsUseBrokerNativeRisk: Object.values(runs).every(riskDiagnosticsPassed),
  };
  const candidateSpecificHistoricalGatesPassed = Object.values(gates)
    .every((item) => (typeof item === 'boolean' ? item : item.passed));
  const report = {
    generatedAt: new Date().toISOString(),
    evidenceLevel: candidateSpecificHistoricalGatesPassed ? 'E4_candidate_specific_holdout_passed' : 'E3_candidate_specific_holdout_failed',
    researchStatus: candidateSpecificHistoricalGatesPassed ? 'candidate_specific_historical_gates_passed_forward_paper_required' : 'historical_promotion_rejected',
    liveReady: false,
    liveReadyReason: candidateSpecificHistoricalGatesPassed
      ? 'E5 fixed forward paper, broker replay, and a globally pristine temporal holdout remain required.'
      : 'Historical promotion gates failed.',
    evidenceBoundary: frozen.evidenceBoundary,
    candidateId: frozen.candidateId,
    windows: { full: FULL_WINDOW, recent: recentWindow, holdout: frozen.holdoutWindow },
    costs: COSTS,
    gateThresholds: GATES,
    gates,
    candidateSpecificHistoricalGatesPassed,
    historicalPromotionPassed: false,
    parameters: frozen.parameters,
    developmentEvidence: frozen.developmentEvidence,
    integrity: { logicSourceSha256: hashFile(LOGIC_PATH), dataSnapshot: data.snapshot, frozenReportSha256: hashFile(FROZEN_PATH) },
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
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
