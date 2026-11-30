const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const Logic = require('../src/symbolCustom/logics/XauusdAsiaReopenGapContinuationV1');
const { runSymbolCustomBacktestSimulation } = require('../src/services/symbolCustomBacktestRunnerService');

const SYMBOL = 'XAUUSD';
const LOGIC_NAME = Logic.XAUUSD_ASIA_REOPEN_GAP_CONTINUATION_V1;
const INITIAL_BALANCE = 100000;
const FULL_WINDOW = Object.freeze({ from: '2022-01-03T01:00:00.000Z', to: '2026-07-18T00:00:00.000Z' });
const CACHE_DIR = path.resolve(__dirname, '..', 'reports', '_xauusd-m15-squeeze-candle-cache-paper');
const LOGIC_PATH = path.resolve(__dirname, '..', 'src', 'symbolCustom', 'logics', 'XauusdAsiaReopenGapContinuationV1.js');
const OUTPUT_PATH = path.resolve(__dirname, '..', 'reports', 'xauusd-asia-reopen-gap-continuation-v1-development-iteration2.json');
const FROZEN_PATH = path.resolve(__dirname, '..', 'reports', 'xauusd-asia-reopen-gap-continuation-v1-iteration2-frozen.json');
const HOLDOUT_PATH = path.resolve(__dirname, '..', 'reports', 'xauusd-asia-reopen-gap-continuation-v1-iteration2-holdout.json');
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

const BOUNDARIES = Object.freeze({
  p50: boundary(0.5),
  p60: boundary(0.6),
  p70: boundary(0.7),
  p80: boundary(0.8),
});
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
  }), {
    trades: 0,
    wins: 0,
    losses: 0,
    grossWin: 0,
    grossLoss: 0,
    netPnl: 0,
    maxDrawdown: 0,
    maxConsecutiveLosses: 0,
  });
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
  const lossPenalty = Math.max(0, (Number(summary.maxConsecutiveLosses) || 0) - 4) * 8;
  return round(
    Math.min(pf, 2.5) * 45
      + Math.min(annualTrades / 60, 1.5) * 25
      + Math.max(-1, Math.min(2, Number(summary.netPnl) / drawdown)) * 25
      - lossPenalty,
    4
  );
}

function buildGrid() {
  const candidates = [];
  for (const signalMinuteUtc of [5, 10, 15]) {
    for (const maxMinutesInTrade of [240, 270]) {
      for (const stopAtrMultiplier of [6, 9, 12]) {
        for (const targetRewardRisk of [2, 6]) {
          const patch = {
            entryWeekdaysUtc: [4, 5],
            signalHourUtc: 1,
            signalMinuteUtc,
            atrPeriod: 42,
            minPositiveGapAtr: 0,
            maxMinutesInTrade,
            stopAtrMultiplier,
            targetRewardRisk,
            spreadAtrMaxRatio: 0.25,
          };
          candidates.push({
            id: `confirm${signalMinuteUtc}_hold${maxMinutesInTrade}_sl${stopAtrMultiplier}_rr${targetRewardRisk}`,
            patch,
          });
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
    const value = Date.parse(candle.time);
    return value >= start && value < end;
  });
}

function buildSymbolCustom(parameters, suffix) {
  return {
    _id: `xauusd-asia-reopen-gap-v1-${suffix}`,
    symbol: SYMBOL,
    symbolCustomName: LOGIC_NAME,
    logicName: LOGIC_NAME,
    registryLogicName: LOGIC_NAME,
    version: Logic.XAUUSD_ASIA_REOPEN_GAP_CONTINUATION_V1_VERSION,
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
  const warmupFrom = new Date(Math.max(Date.parse(FULL_WINDOW.from), Date.parse(window.from) - 7 * 86400000)).toISOString();
  const withSpread = (candles) => slice(candles, warmupFrom, window.to)
    .map((candle) => ({ ...candle, spreadPrice: cost.spread }));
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
      costModel: {
        ...cost,
        source: `fixed_xauusd_paper_cache_spread_${cost.spread}_slippage_${cost.slippage}`,
      },
      initialBalance: INITIAL_BALANCE,
      options: { tradeStartTime: window.from, tradeEndTime: window.to, entryDelayBars: 0 },
    });
  } finally {
    console.log = originalLog;
  }
}

function diagnostics(simulation) {
  const ratios = simulation.trades
    .map((trade) => Number(trade.requestedRiskAmount) > 0
      ? Number(trade.plannedRiskAmount) / Number(trade.requestedRiskAmount)
      : null)
    .filter(Number.isFinite);
  const exitReasons = simulation.trades.reduce((result, trade) => {
    const key = String(trade.exitReasonDetail || trade.exitReason || 'UNKNOWN');
    result[key] = (result[key] || 0) + 1;
    return result;
  }, {});
  return {
    aggressiveMinLotTrades: simulation.trades.filter((trade) => trade.aggressiveMinLotApplied === true).length,
    maxPlannedToRequestedRiskRatio: ratios.length ? round(Math.max(...ratios)) : null,
    exitReasons,
  };
}

function gate(summary, limits) {
  const checks = {
    trades: summary.trades >= limits.minTrades,
    profitFactor: summary.profitFactor >= limits.minProfitFactor,
    netPnl: summary.netPnl > 0,
    maxDrawdownPct: summary.maxDrawdownPct <= limits.maxDrawdownPct,
    maxConsecutiveLosses: summary.maxConsecutiveLosses <= limits.maxConsecutiveLosses,
  };
  return { passed: Object.values(checks).every(Boolean), checks, limits };
}

async function development() {
  const started = Date.now();
  const data = loadData();
  const defaults = { ...new Logic().getDefaultParameters(), enabled: true, debugSignal: false };
  const trainingWindow = { from: FULL_WINDOW.from, to: BOUNDARIES.p50 };
  const developmentWindow = { from: FULL_WINDOW.from, to: BOUNDARIES.p80 };
  const baseline = await run({ data, parameters: defaults, window: developmentWindow, suffix: 'baseline' });
  console.log(`[XAU ASIA REOPEN] baseline ${baseline.summary.trades} trades PF ${round(baseline.summary.profitFactor)}`);

  const training = [];
  const grid = buildGrid();
  for (let index = 0; index < grid.length; index += 1) {
    const candidate = grid[index];
    const parameters = { ...defaults, ...candidate.patch };
    const simulation = await run({ data, parameters, window: trainingWindow, suffix: `training-${candidate.id}` });
    const summary = compact(simulation.summary);
    const yearly = annualized(summary, trainingWindow);
    training.push({ ...candidate, summary, annualizedTrades: yearly, score: score(summary, yearly) });
    if ((index + 1) % 6 === 0) console.log(`[XAU ASIA REOPEN] grid ${index + 1}/${grid.length}`);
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
    const maxFoldConsecutiveLosses = Math.max(...folds.map((fold) => Number(fold.summary.maxConsecutiveLosses) || 0));
    const yearly = annualized(combined, { from: BOUNDARIES.p50, to: BOUNDARIES.p80 });
    finalists.push({
      ...candidate,
      folds,
      aggregate: combined,
      positiveFolds,
      minFoldProfitFactor: round(minFoldProfitFactor),
      maxFoldConsecutiveLosses,
      oosAnnualizedTrades: yearly,
      robustScore: round(
        score(combined, yearly)
          + positiveFolds * 12
          + Math.min(minFoldProfitFactor, 1.8) * 10
          - Math.max(0, maxFoldConsecutiveLosses - 4) * 8,
        4
      ),
    });
    console.log(`[XAU ASIA REOPEN] finalist ${candidate.id}: ${combined.trades} trades PF ${combined.profitFactor} folds ${positiveFolds}/3 CL ${maxFoldConsecutiveLosses}`);
  }
  finalists.sort((left, right) => right.robustScore - left.robustScore || right.aggregate.trades - left.aggregate.trades);
  const selected = finalists.find((candidate) => candidate.positiveFolds === 3
    && candidate.summary.profitFactor >= 1.5
    && candidate.aggregate.profitFactor >= 1.3
    && candidate.minFoldProfitFactor >= 1.2
    && candidate.maxFoldConsecutiveLosses <= 4) || null;
  const report = {
    generatedAt: new Date().toISOString(),
    elapsedSeconds: round((Date.now() - started) / 1000, 2),
    researchStatus: selected
      ? 'development_only_candidate_specific_holdout_unopened'
      : 'development_rejected_no_candidate_passed_training_and_walk_forward',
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
    gates: GATES,
    hypothesis: {
      signal: 'Thursday/Friday 01:00 UTC reopen bar opens above the pre-maintenance close',
      entry: 'after a delayed 01:05/01:10/01:15 M5 confirmation, at the next M5 open',
      direction: 'BUY only',
      distinction: 'calendar and reopen-gap continuation; no EMA, VWAP, prior-day breakout, squeeze, or probability score',
    },
    searchSpace: {
      candidates: grid.length,
      fixed: { entryWeekdaysUtc: [4, 5], signalHourUtc: 1, atrPeriod: 42, minPositiveGapAtr: 0 },
      varied: { signalMinuteUtc: [5, 10, 15], maxMinutesInTrade: [240, 270], stopAtrMultiplier: [6, 9, 12], targetRewardRisk: [2, 6] },
    },
    baseline: { parameters: defaults, summary: compact(baseline.summary), diagnostics: diagnostics(baseline) },
    training,
    finalists,
    selectedCandidateId: selected?.id || null,
    selectedCandidate: selected,
    holdout: { status: selected ? 'sealed_not_opened' : 'not_eligible_to_open', window: { from: BOUNDARIES.p80, to: FULL_WINDOW.to } },
    promotionBlockers: selected
      ? [
        'Candidate-specific final 20% holdout is still sealed.',
        'Fixed baseline/stress/severe full and recent gates have not been run for a frozen candidate.',
        'Paper/live parity and fixed forward-paper evidence are absent.',
        'Strategy is not registered and all paper/live flags remain false.',
      ]
      : [
        'No candidate passed both the pre-50% training threshold and all three walk-forward fold constraints.',
        'The final 20% holdout remains sealed and must not be opened for this rejected family.',
        'Strategy is not eligible for registry, paper, or live activation.',
      ],
  };
  fs.writeFileSync(OUTPUT_PATH, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`[XAU ASIA REOPEN] wrote ${OUTPUT_PATH}`);
  console.log(`[XAU ASIA REOPEN] selected ${report.selectedCandidateId}`);
}

async function freeze(candidateId) {
  const developmentReport = JSON.parse(fs.readFileSync(OUTPUT_PATH, 'utf8'));
  if (!developmentReport.selectedCandidateId || !developmentReport.selectedCandidate) {
    throw new Error('Freeze is blocked because development produced no eligible candidate');
  }
  if (!candidateId || candidateId !== developmentReport.selectedCandidateId) {
    throw new Error(`Freeze requires selected candidateId=${developmentReport.selectedCandidateId}`);
  }
  const data = loadData();
  if (JSON.stringify(data.snapshot) !== JSON.stringify(developmentReport.dataSnapshot)) {
    throw new Error('Data snapshot changed since development');
  }
  const selected = developmentReport.selectedCandidate;
  const defaults = { ...new Logic().getDefaultParameters(), enabled: true, debugSignal: false };
  const parameters = { ...defaults, ...selected.patch };
  const frozen = {
    frozenAt: new Date().toISOString(),
    candidateId,
    symbol: SYMBOL,
    logicName: LOGIC_NAME,
    sourceHash: hashFile(LOGIC_PATH),
    dataSnapshot: data.snapshot,
    fullWindow: FULL_WINDOW,
    boundaries: BOUNDARIES,
    executionContract: 'canonical_epoch_utc_v2_next_bar_open',
    costs: COSTS,
    gates: GATES,
    parameters,
    developmentEvidence: {
      training: selected.summary,
      folds: selected.folds,
      aggregate: selected.aggregate,
      positiveFolds: selected.positiveFolds,
      minFoldProfitFactor: selected.minFoldProfitFactor,
      maxFoldConsecutiveLosses: selected.maxFoldConsecutiveLosses,
    },
    holdout: { status: 'sealed_not_opened', window: { from: BOUNDARIES.p80, to: FULL_WINDOW.to } },
    liveReady: false,
  };
  fs.writeFileSync(FROZEN_PATH, `${JSON.stringify(frozen, null, 2)}\n`);
  console.log(`[XAU ASIA REOPEN] froze ${candidateId} at ${FROZEN_PATH}`);
}

async function holdout(candidateId) {
  if (fs.existsSync(HOLDOUT_PATH)) throw new Error(`Holdout report already exists: ${HOLDOUT_PATH}`);
  const frozen = JSON.parse(fs.readFileSync(FROZEN_PATH, 'utf8'));
  if (!candidateId || candidateId !== frozen.candidateId) throw new Error(`Holdout requires frozen candidateId=${frozen.candidateId}`);
  if (hashFile(LOGIC_PATH) !== frozen.sourceHash) throw new Error('Logic source changed after freeze');
  const data = loadData();
  if (JSON.stringify(data.snapshot) !== JSON.stringify(frozen.dataSnapshot)) throw new Error('Data snapshot changed after freeze');

  const windows = {
    holdout: { from: BOUNDARIES.p80, to: FULL_WINDOW.to },
    full: FULL_WINDOW,
    recent: { from: BOUNDARIES.p80, to: FULL_WINDOW.to },
  };
  const results = {};
  for (const [costName, cost] of Object.entries(COSTS)) {
    results[costName] = {};
    for (const [windowName, window] of Object.entries(windows)) {
      const simulation = await run({
        data,
        parameters: frozen.parameters,
        window,
        suffix: `holdout-${costName}-${windowName}`,
        cost,
      });
      results[costName][windowName] = {
        window,
        summary: compact(simulation.summary),
        diagnostics: diagnostics(simulation),
      };
      console.log(`[XAU ASIA REOPEN] ${costName}/${windowName}: ${simulation.summary.trades} trades PF ${round(simulation.summary.profitFactor)}`);
    }
  }
  const evaluations = {};
  for (const costName of Object.keys(COSTS)) {
    evaluations[costName] = {
      holdout: gate(results[costName].holdout.summary, GATES.holdout),
      full: gate(results[costName].full.summary, GATES.full),
      recent: gate(results[costName].recent.summary, GATES.recent),
    };
  }
  const e4Passed = Object.values(evaluations).every((evaluation) => evaluation.holdout.passed
    && evaluation.full.passed
    && evaluation.recent.passed);
  const report = {
    generatedAt: new Date().toISOString(),
    researchStatus: e4Passed ? 'E4_candidate_specific_holdout_passed_forward_paper_required' : 'E3_candidate_specific_holdout_failed',
    evidenceLevel: e4Passed ? 'E4_holdout' : 'E3_rejected_after_holdout',
    candidateId,
    symbol: SYMBOL,
    logicName: LOGIC_NAME,
    sourceHash: frozen.sourceHash,
    dataSnapshot: frozen.dataSnapshot,
    executionContract: frozen.executionContract,
    costs: COSTS,
    parameters: frozen.parameters,
    windows,
    results,
    evaluations,
    e4Passed,
    liveReady: false,
    promotionBlockers: e4Passed
      ? [
        'Fixed forward-paper observation has not elapsed.',
        'Broker-native execution replay and paper/live parity approval are still required.',
        'No live flags may be enabled from historical evidence alone.',
      ]
      : [
        'Frozen candidate failed one or more holdout/full/recent cost gates.',
        'The opened holdout is permanently consumed and cannot be reused for tuning.',
        'All paper/live flags must remain false.',
      ],
  };
  fs.writeFileSync(HOLDOUT_PATH, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`[XAU ASIA REOPEN] wrote ${HOLDOUT_PATH}`);
}

async function main() {
  const options = parseArgs();
  if (options.phase === 'development') return development();
  if (options.phase === 'freeze') return freeze(options.candidateId);
  if (options.phase === 'holdout') return holdout(options.candidateId);
  throw new Error(`Unknown phase: ${options.phase}`);
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
