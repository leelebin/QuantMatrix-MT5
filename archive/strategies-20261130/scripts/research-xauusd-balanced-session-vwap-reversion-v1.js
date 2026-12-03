const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const historicalCandleStore = require('../src/services/historicalCandleStore');
const XauusdBalancedSessionVwapReversionV1 = require('../src/symbolCustom/logics/XauusdBalancedSessionVwapReversionV1');
const { runSymbolCustomBacktestSimulation } = require('../src/services/symbolCustomBacktestRunnerService');

const SYMBOL = 'XAUUSD';
const LOGIC_NAME = XauusdBalancedSessionVwapReversionV1.XAUUSD_BALANCED_SESSION_VWAP_REVERSION_V1;
const INITIAL_BALANCE = 100000;
const FULL_WINDOW = Object.freeze({
  from: '2024-07-09T01:00:00.000Z',
  to: '2026-07-18T00:00:00.000Z',
});
const REPORT_DIR = path.resolve(__dirname, '..', 'reports');
const DEVELOPMENT_PATH = path.join(REPORT_DIR, 'xauusd-balanced-session-vwap-reversion-v1-development-iteration3.json');
const FROZEN_PATH = path.join(REPORT_DIR, 'xauusd-balanced-session-vwap-reversion-v1-frozen.json');
const HOLDOUT_PATH = path.join(REPORT_DIR, 'xauusd-balanced-session-vwap-reversion-v1-holdout.json');
const LOGIC_PATH = path.resolve(__dirname, '..', 'src', 'symbolCustom', 'logics', 'XauusdBalancedSessionVwapReversionV1.js');
const TIMEFRAMES = Object.freeze({
  setupTimeframe: '15m',
  entryTimeframe: '5m',
  higherTimeframe: '15m',
});
const COSTS = Object.freeze({
  baseline: { spread: 0.25, slippage: 0.002, commissionPerTrade: 0 },
  stress: { spread: 0.35, slippage: 0.004, commissionPerTrade: 0 },
  severe: { spread: 0.45, slippage: 0.008, commissionPerTrade: 0 },
});
const PROMOTION_GATES = Object.freeze({
  full: { minTrades: 200, minProfitFactor: 1.5, maxDrawdownPct: 20, maxConsecutiveLosses: 4 },
  recent: { minTrades: 40, minProfitFactor: 1.3, maxDrawdownPct: 15, maxConsecutiveLosses: 4 },
  holdout: { minTrades: 35, minProfitFactor: 1.2, maxDrawdownPct: 12, maxConsecutiveLosses: 4 },
});

function round(value, digits = 6) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Number(parsed.toFixed(digits)) : null;
}

function parseArgs(argv = process.argv.slice(2)) {
  const options = { phase: 'development', candidateId: null, finalists: 12 };
  argv.forEach((argument) => {
    const [key, value] = argument.replace(/^--/, '').split('=');
    if (key === 'phase' && value) options.phase = value;
    if (key === 'candidateId' && value) options.candidateId = value;
    if (key === 'finalists' && value) options.finalists = Math.max(1, Math.trunc(Number(value) || 12));
  });
  return options;
}

function epochAt(fraction) {
  const start = Date.parse(FULL_WINDOW.from);
  const end = Date.parse(FULL_WINDOW.to);
  return new Date(start + (end - start) * fraction).toISOString();
}

const BOUNDARIES = Object.freeze({
  fold1TrainEnd: epochAt(0.5),
  fold1TestEnd: epochAt(0.6),
  fold2TestEnd: epochAt(0.7),
  developmentEnd: epochAt(0.8),
});

const WALK_FORWARD_FOLDS = Object.freeze([
  { name: 'fold_1_50_60', trainFrom: FULL_WINDOW.from, trainTo: BOUNDARIES.fold1TrainEnd, testFrom: BOUNDARIES.fold1TrainEnd, testTo: BOUNDARIES.fold1TestEnd },
  { name: 'fold_2_60_70', trainFrom: FULL_WINDOW.from, trainTo: BOUNDARIES.fold1TestEnd, testFrom: BOUNDARIES.fold1TestEnd, testTo: BOUNDARIES.fold2TestEnd },
  { name: 'fold_3_70_80', trainFrom: FULL_WINDOW.from, trainTo: BOUNDARIES.fold2TestEnd, testFrom: BOUNDARIES.fold2TestEnd, testTo: BOUNDARIES.developmentEnd },
]);

function hashFile(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function hashCandles(candles = []) {
  const hash = crypto.createHash('sha256');
  candles.forEach((candle) => {
    hash.update(`${candle.time}|${candle.open}|${candle.high}|${candle.low}|${candle.close}|${candle.tickVolume ?? candle.volume ?? ''}|${candle.spread ?? ''}\n`);
  });
  return hash.digest('hex');
}

function cloneCandlesWithSpread(candles = [], spreadPrice = COSTS.baseline.spread) {
  return candles.map((candle) => ({ ...candle, spreadPrice }));
}

function compactSummary(summary = {}) {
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
    openedSignals: Number(summary.openedSignals) || 0,
    rejectedSignals: Number(summary.rejectedSignals) || 0,
  };
}

function aggregateSummaries(summaries = []) {
  const totals = summaries.reduce((result, summary) => ({
    trades: result.trades + (Number(summary.trades) || 0),
    wins: result.wins + (Number(summary.wins) || 0),
    losses: result.losses + (Number(summary.losses) || 0),
    grossWin: result.grossWin + (Number(summary.grossWin) || 0),
    grossLoss: result.grossLoss + (Number(summary.grossLoss) || 0),
    netPnl: result.netPnl + (Number(summary.netPnl) || 0),
    maxDrawdown: Math.max(result.maxDrawdown, Number(summary.maxDrawdown) || 0),
    maxConsecutiveLosses: Math.max(result.maxConsecutiveLosses, Number(summary.maxConsecutiveLosses) || 0),
  }), { trades: 0, wins: 0, losses: 0, grossWin: 0, grossLoss: 0, netPnl: 0, maxDrawdown: 0, maxConsecutiveLosses: 0 });
  return {
    ...totals,
    winRate: totals.trades ? round(totals.wins / totals.trades) : null,
    profitFactor: totals.grossLoss > 0 ? round(totals.grossWin / totals.grossLoss) : null,
    maxDrawdownPct: round(totals.maxDrawdown / INITIAL_BALANCE * 100),
  };
}

function annualizedTrades(summary, window) {
  const days = (Date.parse(window.to) - Date.parse(window.from)) / 86400000;
  return days > 0 ? round((Number(summary.trades) || 0) * 365 / days, 2) : 0;
}

function candidateScore(summary, annualized) {
  const profitFactor = Number(summary.profitFactor) || 0;
  const netPnl = Number(summary.netPnl) || 0;
  const drawdown = Math.max(1, Number(summary.maxDrawdown) || 0);
  const frequency = Math.min(annualized / 200, 1.5);
  return round(Math.min(profitFactor, 2.5) * 45 + frequency * 30 + Math.max(-1, Math.min(2, netPnl / drawdown)) * 25, 4);
}

function buildGrid() {
  const sessionSets = {
    three_core: [
      { name: 'ASIA_BALANCE', anchorHour: 0, entryStartHour: 2, entryEndHour: 6 },
      { name: 'LONDON_BALANCE', anchorHour: 7, entryStartHour: 9, entryEndHour: 12 },
      { name: 'NEW_YORK_BALANCE', anchorHour: 13, entryStartHour: 16, entryEndHour: 19 },
    ],
    four_core: [
      { name: 'ASIA_BALANCE', anchorHour: 0, entryStartHour: 2, entryEndHour: 6 },
      { name: 'LONDON_BALANCE', anchorHour: 7, entryStartHour: 9, entryEndHour: 12 },
      { name: 'NEW_YORK_BALANCE', anchorHour: 13, entryStartHour: 16, entryEndHour: 19 },
      { name: 'US_CLOSE_BALANCE', anchorHour: 20, entryStartHour: 22, entryEndHour: 24 },
    ],
  };
  const regimeSets = [
    { id: 'balanced', patch: { allowTrendAlignedBuy: false } },
    { id: 'trend_min0.4_eff0.55', patch: { allowTrendAlignedBuy: true, minTrendAlignedDisplacementAtr: 0.4, maxTrendAlignedEfficiency: 0.55 } },
    { id: 'trend_min0.4_eff0.72', patch: { allowTrendAlignedBuy: true, minTrendAlignedDisplacementAtr: 0.4, maxTrendAlignedEfficiency: 0.72 } },
    { id: 'trend_min0.8_eff0.55', patch: { allowTrendAlignedBuy: true, minTrendAlignedDisplacementAtr: 0.8, maxTrendAlignedEfficiency: 0.55 } },
    { id: 'trend_min0.8_eff0.72', patch: { allowTrendAlignedBuy: true, minTrendAlignedDisplacementAtr: 0.8, maxTrendAlignedEfficiency: 0.72 } },
  ];
  const candidates = [];
  for (const [sessionSet, sessionDefinitionsUtc] of Object.entries(sessionSets)) {
    for (const regime of regimeSets) {
      for (const minStopAtr of [0.45, 0.65]) {
        for (const stopBufferAtr of [0.08, 0.18]) {
          for (const maxStopAtr of [1.2, 1.6]) {
            const patch = {
              enableBuy: true,
              enableSell: false,
              sessionDefinitionsUtc,
              minDeviationAtr: 0.6,
              minVwapCrosses: 2,
              minDeviationZ: 1.35,
              minRemainingDeviationAtr: 0.65,
              minTargetR: 0.55,
              maxTradesPerSession: 2,
              maxDailyTrades: sessionDefinitionsUtc.length,
              minStopAtr,
              stopBufferAtr,
              maxStopAtr,
              ...regime.patch,
            };
            const id = `buy_${sessionSet}_${regime.id}_minsl${minStopAtr}_buf${stopBufferAtr}_maxsl${maxStopAtr}`;
            candidates.push({ id, patch });
          }
        }
      }
    }
  }
  return candidates;
}

function buildSymbolCustom(parameters, suffix) {
  return {
    _id: `xauusd-balanced-session-vwap-reversion-v1-${suffix}`,
    symbol: SYMBOL,
    symbolCustomName: LOGIC_NAME,
    displayName: 'XAUUSD Balanced Session VWAP Reversion V1 Research',
    logicName: LOGIC_NAME,
    registryLogicName: LOGIC_NAME,
    version: XauusdBalancedSessionVwapReversionV1.XAUUSD_BALANCED_SESSION_VWAP_REVERSION_V1_VERSION,
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    allowLive: false,
    isPrimaryLive: false,
    timeframes: TIMEFRAMES,
    parameters,
    riskConfig: { maxRiskPerTradePct: 0.15, maxDailyLossR: 2, maxConsecutiveLosses: 2 },
  };
}

function sliceWindow(candles = [], from, to) {
  const fromEpoch = Date.parse(from);
  const toEpoch = Date.parse(to);
  return candles.filter((candle) => {
    const epoch = Date.parse(candle.time);
    return Number.isFinite(epoch) && epoch >= fromEpoch && epoch < toEpoch;
  });
}

async function loadData() {
  const [m5, m15] = await Promise.all([
    historicalCandleStore.getWindow({ symbol: SYMBOL, timeframe: '5m', from: FULL_WINDOW.from, to: FULL_WINDOW.to }),
    historicalCandleStore.getWindow({ symbol: SYMBOL, timeframe: '15m', from: FULL_WINDOW.from, to: FULL_WINDOW.to }),
  ]);
  if (!m5.candles.length || !m15.candles.length) throw new Error('XAUUSD M5/M15 historical cache is empty');
  return {
    m5: m5.candles,
    m15: m15.candles,
    snapshot: {
      requestedWindow: FULL_WINDOW,
      m5: { count: m5.candles.length, first: m5.candles[0].time, last: m5.candles.at(-1).time, sha256: hashCandles(m5.candles) },
      m15: { count: m15.candles.length, first: m15.candles[0].time, last: m15.candles.at(-1).time, sha256: hashCandles(m15.candles) },
    },
  };
}

async function runSimulation({ data, parameters, window, cost = COSTS.baseline, suffix }) {
  const warmupFrom = new Date(Math.max(Date.parse(FULL_WINDOW.from), Date.parse(window.from) - 14 * 86400000)).toISOString();
  const m5 = cloneCandlesWithSpread(sliceWindow(data.m5, warmupFrom, window.to), cost.spread);
  const m15 = cloneCandlesWithSpread(sliceWindow(data.m15, warmupFrom, window.to), cost.spread);
  const logic = new XauusdBalancedSessionVwapReversionV1();
  const originalLog = console.log;
  console.log = () => {};
  try {
    return await runSymbolCustomBacktestSimulation({
      symbolCustom: buildSymbolCustom(parameters, suffix),
      logic,
      logicName: LOGIC_NAME,
      candles: { setup: m15, entry: m5, higher: m15 },
      parameters,
      costModel: { ...cost, source: `fixed_xauusd_spread_${cost.spread}_slippage_${cost.slippage}` },
      initialBalance: INITIAL_BALANCE,
      options: {
        tradeStartTime: window.from,
        tradeEndTime: window.to,
        entryDelayBars: 0,
      },
    });
  } finally {
    console.log = originalLog;
  }
}

function summarizeBy(trades = [], keyFn) {
  const buckets = new Map();
  trades.forEach((trade) => {
    const key = String(keyFn(trade) ?? 'UNKNOWN');
    const bucket = buckets.get(key) || { key, trades: 0, wins: 0, grossWin: 0, grossLoss: 0, netPnl: 0 };
    const pnl = Number(trade.pnl) || 0;
    bucket.trades += 1;
    bucket.netPnl += pnl;
    if (pnl > 0) { bucket.wins += 1; bucket.grossWin += pnl; }
    if (pnl < 0) bucket.grossLoss += Math.abs(pnl);
    buckets.set(key, bucket);
  });
  return [...buckets.values()].map((bucket) => ({
    ...bucket,
    winRate: round(bucket.wins / bucket.trades),
    profitFactor: bucket.grossLoss > 0 ? round(bucket.grossWin / bucket.grossLoss) : null,
    netPnl: round(bucket.netPnl),
  })).sort((left, right) => right.trades - left.trades || left.key.localeCompare(right.key));
}

function buildDiagnostics(simulation) {
  const sizingRatios = simulation.trades
    .map((trade) => Number(trade.requestedRiskAmount) > 0 ? Number(trade.plannedRiskAmount) / Number(trade.requestedRiskAmount) : null)
    .filter(Number.isFinite);
  const theoreticalLots = simulation.trades.map((trade) => Number(trade.theoreticalLotSize)).filter(Number.isFinite);
  return {
    noSignalReasonCounts: simulation.summary.noSignalReasonCounts || {},
    bySession: summarizeBy(simulation.trades, (trade) => trade.executionSignal?.metadata?.sessionName),
    bySide: summarizeBy(simulation.trades, (trade) => trade.side),
    byExitReason: summarizeBy(simulation.trades, (trade) => trade.exitReason),
    byMonth: summarizeBy(simulation.trades, (trade) => String(trade.entryTime || '').slice(0, 7)),
    riskSizing: {
      aggressiveMinLotTrades: simulation.trades.filter((trade) => trade.aggressiveMinLotApplied === true).length,
      maxPlannedToRequestedRiskRatio: sizingRatios.length ? round(Math.max(...sizingRatios)) : null,
      minTheoreticalLot: theoreticalLots.length ? round(Math.min(...theoreticalLots)) : null,
      maxTheoreticalLot: theoreticalLots.length ? round(Math.max(...theoreticalLots)) : null,
    },
  };
}

async function runDevelopment(options) {
  const startedAt = Date.now();
  const data = await loadData();
  const logic = new XauusdBalancedSessionVwapReversionV1();
  const defaults = { ...logic.getDefaultParameters(), enabled: true, debugSignal: false };
  const trainingWindow = { from: FULL_WINDOW.from, to: BOUNDARIES.fold1TrainEnd };
  const developmentWindow = { from: FULL_WINDOW.from, to: BOUNDARIES.developmentEnd };
  console.log(`[XAU VWAP] Snapshot M5=${data.snapshot.m5.count}, M15=${data.snapshot.m15.count}; sealed holdout starts ${BOUNDARIES.developmentEnd}`);

  const baseline = await runSimulation({ data, parameters: defaults, window: developmentWindow, suffix: 'development-baseline' });
  console.log(`[XAU VWAP] Baseline development: ${baseline.summary.trades} trades, PF ${round(baseline.summary.profitFactor)}, net ${round(baseline.summary.netPnl)}`);

  const trainingResults = [];
  const grid = buildGrid();
  for (let index = 0; index < grid.length; index += 1) {
    const candidate = grid[index];
    const parameters = { ...defaults, ...candidate.patch };
    const simulation = await runSimulation({ data, parameters, window: trainingWindow, suffix: `training-${candidate.id}` });
    const summary = compactSummary(simulation.summary);
    const annualized = annualizedTrades(summary, trainingWindow);
    trainingResults.push({ ...candidate, summary, annualizedTrades: annualized, score: candidateScore(summary, annualized) });
    if ((index + 1) % 16 === 0 || index + 1 === grid.length) {
      console.log(`[XAU VWAP] Training grid ${index + 1}/${grid.length}`);
    }
  }
  trainingResults.sort((left, right) => right.score - left.score || right.summary.trades - left.summary.trades);

  const finalists = [];
  for (const candidate of trainingResults.slice(0, options.finalists)) {
    const parameters = { ...defaults, ...candidate.patch };
    const folds = [];
    for (const fold of WALK_FORWARD_FOLDS) {
      const simulation = await runSimulation({
        data,
        parameters,
        window: { from: fold.testFrom, to: fold.testTo },
        suffix: `${candidate.id}-${fold.name}`,
      });
      folds.push({ name: fold.name, window: { from: fold.testFrom, to: fold.testTo }, summary: compactSummary(simulation.summary) });
    }
    const aggregate = aggregateSummaries(folds.map((fold) => fold.summary));
    const minFoldProfitFactor = folds.reduce((minimum, fold) => Math.min(minimum, Number(fold.summary.profitFactor) || 0), Infinity);
    const positiveFolds = folds.filter((fold) => Number(fold.summary.netPnl) > 0 && Number(fold.summary.profitFactor) > 1).length;
    const oosAnnualized = annualizedTrades(aggregate, { from: BOUNDARIES.fold1TrainEnd, to: BOUNDARIES.developmentEnd });
    const robustScore = candidateScore(aggregate, oosAnnualized) + positiveFolds * 12 + Math.min(minFoldProfitFactor, 1.5) * 10;
    finalists.push({ ...candidate, folds, aggregate, positiveFolds, minFoldProfitFactor: round(minFoldProfitFactor), oosAnnualizedTrades: oosAnnualized, robustScore: round(robustScore, 4) });
    console.log(`[XAU VWAP] Finalist ${candidate.id}: OOS ${aggregate.trades} trades, PF ${aggregate.profitFactor}, positive folds ${positiveFolds}/3`);
  }
  finalists.sort((left, right) => right.robustScore - left.robustScore || right.aggregate.trades - left.aggregate.trades);

  const sellControlParameters = { ...defaults, enableBuy: false, enableSell: true, maxTradesPerSession: 2 };
  const sellControl = await runSimulation({ data, parameters: sellControlParameters, window: trainingWindow, suffix: 'sell-only-control' });
  const report = {
    generatedAt: new Date().toISOString(),
    elapsedSeconds: round((Date.now() - startedAt) / 1000, 2),
    researchStatus: 'development_only_holdout_sealed',
    evidenceLevel: 'E3_development_walk_forward_only',
    evidenceWarning: 'The final 20% holdout was not run or inspected. Finalist ranking is development evidence and may be used once to choose a source-frozen candidate.',
    symbol: SYMBOL,
    logicName: LOGIC_NAME,
    engineContract: { timeBasis: 'canonical_epoch_utc_v2', executionTiming: 'v2_next_bar_open', setupBars: 'fully_closed_only' },
    fullWindow: FULL_WINDOW,
    boundaries: BOUNDARIES,
    walkForwardFolds: WALK_FORWARD_FOLDS,
    dataSnapshot: data.snapshot,
    logicSourceSha256: hashFile(LOGIC_PATH),
    costModel: COSTS.baseline,
    initialBalance: INITIAL_BALANCE,
    gridDefinition: {
      iteration: 3,
      candidates: grid.length,
      dimensions: ['sessionSet', 'regimeSet', 'minStopAtr', 'stopBufferAtr', 'maxStopAtr'],
      fixed: { enableBuy: true, enableSell: false, minDeviationAtr: 0.6, minDeviationZ: 1.35, minVwapCrosses: 2, minRemainingDeviationAtr: 0.65, minTargetR: 0.55, maxTradesPerSession: 2 },
    },
    defaultParameters: defaults,
    baseline: { summary: compactSummary(baseline.summary), diagnostics: buildDiagnostics(baseline) },
    sellOnlyControl: compactSummary(sellControl.summary),
    trainingTop: trainingResults.slice(0, 30),
    finalists,
    suggestedCandidate: finalists[0] || null,
  };
  fs.mkdirSync(REPORT_DIR, { recursive: true });
  fs.writeFileSync(DEVELOPMENT_PATH, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({ outputPath: DEVELOPMENT_PATH, elapsedSeconds: report.elapsedSeconds, suggestedCandidate: report.suggestedCandidate?.id || null }, null, 2));
}

function runFreeze(options) {
  if (!options.candidateId) throw new Error('--candidateId is required for --phase=freeze');
  const development = JSON.parse(fs.readFileSync(DEVELOPMENT_PATH, 'utf8'));
  const candidate = development.finalists.find((item) => item.id === options.candidateId);
  if (!candidate) throw new Error(`Candidate ${options.candidateId} is not present in development finalists`);
  const logic = new XauusdBalancedSessionVwapReversionV1();
  const defaults = logic.getDefaultParameters();
  const mismatches = Object.entries(candidate.patch)
    .filter(([key, value]) => JSON.stringify(defaults[key]) !== JSON.stringify(value))
    .map(([key, value]) => ({ key, expected: value, actual: defaults[key] }));
  if (mismatches.length) {
    throw new Error(`Source defaults do not match candidate patch: ${JSON.stringify(mismatches)}`);
  }
  const frozen = {
    frozenAt: new Date().toISOString(),
    researchStatus: 'source_frozen_holdout_unopened',
    evidenceLevel: 'E3_source_frozen',
    candidateId: candidate.id,
    symbol: SYMBOL,
    logicName: LOGIC_NAME,
    parameters: { ...defaults, enabled: true, debugSignal: false },
    developmentEvidence: candidate,
    developmentReportSha256: hashFile(DEVELOPMENT_PATH),
    logicSourceSha256: hashFile(LOGIC_PATH),
    dataSnapshot: development.dataSnapshot,
    holdoutWindow: { from: BOUNDARIES.developmentEnd, to: FULL_WINDOW.to },
    holdoutOpened: false,
  };
  fs.writeFileSync(FROZEN_PATH, `${JSON.stringify(frozen, null, 2)}\n`, { flag: 'wx' });
  console.log(JSON.stringify({ outputPath: FROZEN_PATH, candidateId: candidate.id, holdoutOpened: false }, null, 2));
}

function gateSummary(summary, gate) {
  const checks = {
    trades: Number(summary.trades) >= gate.minTrades,
    profitFactor: Number(summary.profitFactor) >= gate.minProfitFactor,
    maxDrawdownPct: Number(summary.maxDrawdownPct) <= gate.maxDrawdownPct,
    maxConsecutiveLosses: Number(summary.maxConsecutiveLosses) <= gate.maxConsecutiveLosses,
  };
  return { passed: Object.values(checks).every(Boolean), checks, thresholds: gate };
}

async function runHoldout() {
  if (fs.existsSync(HOLDOUT_PATH)) throw new Error(`Holdout report already exists: ${HOLDOUT_PATH}`);
  const startedAt = Date.now();
  const frozen = JSON.parse(fs.readFileSync(FROZEN_PATH, 'utf8'));
  if (frozen.holdoutOpened) throw new Error('Frozen candidate already marks the holdout as opened');
  const currentLogicHash = hashFile(LOGIC_PATH);
  if (currentLogicHash !== frozen.logicSourceSha256) throw new Error('Logic source changed after freeze; holdout remains sealed');
  const defaults = new XauusdBalancedSessionVwapReversionV1().getDefaultParameters();
  const frozenDefaults = { ...frozen.parameters };
  delete frozenDefaults.enabled;
  delete frozenDefaults.debugSignal;
  const currentComparable = { ...defaults };
  delete currentComparable.enabled;
  delete currentComparable.debugSignal;
  if (JSON.stringify(currentComparable) !== JSON.stringify(frozenDefaults)) throw new Error('Current defaults do not match frozen parameters');

  const data = await loadData();
  if (data.snapshot.m5.sha256 !== frozen.dataSnapshot.m5.sha256 || data.snapshot.m15.sha256 !== frozen.dataSnapshot.m15.sha256) {
    throw new Error('Historical candle snapshot changed after freeze; holdout remains sealed');
  }
  const parameters = frozen.parameters;
  const holdoutWindow = frozen.holdoutWindow;
  const recentWindow = { from: new Date(Date.parse(FULL_WINDOW.to) - 365 * 86400000).toISOString(), to: FULL_WINDOW.to };
  const runs = {};
  for (const [name, cost] of Object.entries(COSTS)) {
    const holdout = await runSimulation({ data, parameters, window: holdoutWindow, cost, suffix: `holdout-${name}` });
    runs[`holdout_${name}`] = { summary: compactSummary(holdout.summary), diagnostics: buildDiagnostics(holdout) };
  }
  for (const [name, cost] of Object.entries({ baseline: COSTS.baseline, stress: COSTS.stress })) {
    const full = await runSimulation({ data, parameters, window: FULL_WINDOW, cost, suffix: `full-${name}` });
    const recent = await runSimulation({ data, parameters, window: recentWindow, cost, suffix: `recent-${name}` });
    runs[`full_${name}`] = { summary: compactSummary(full.summary), diagnostics: buildDiagnostics(full) };
    runs[`recent_${name}`] = { summary: compactSummary(recent.summary), diagnostics: buildDiagnostics(recent) };
  }
  const gates = {
    fullBaseline: gateSummary(runs.full_baseline.summary, PROMOTION_GATES.full),
    recentBaseline: gateSummary(runs.recent_baseline.summary, PROMOTION_GATES.recent),
    holdoutBaseline: gateSummary(runs.holdout_baseline.summary, PROMOTION_GATES.holdout),
    fullStressPositive: Number(runs.full_stress.summary.netPnl) > 0 && Number(runs.full_stress.summary.profitFactor) > 1,
    recentStressPositive: Number(runs.recent_stress.summary.netPnl) > 0 && Number(runs.recent_stress.summary.profitFactor) > 1,
    holdoutStressPositive: Number(runs.holdout_stress.summary.netPnl) > 0 && Number(runs.holdout_stress.summary.profitFactor) > 1,
    holdoutSeverePositive: Number(runs.holdout_severe.summary.netPnl) > 0 && Number(runs.holdout_severe.summary.profitFactor) > 1,
    allDevelopmentFoldsPositive: frozen.developmentEvidence.positiveFolds === 3,
  };
  const historicalPromotionPassed = Object.values(gates).every((gate) => typeof gate === 'boolean' ? gate : gate.passed);
  const report = {
    generatedAt: new Date().toISOString(),
    elapsedSeconds: round((Date.now() - startedAt) / 1000, 2),
    researchStatus: historicalPromotionPassed ? 'historical_holdout_passed_forward_paper_required' : 'historical_promotion_rejected',
    evidenceLevel: historicalPromotionPassed ? 'E4_holdout_passed' : 'E3_holdout_failed',
    liveReady: false,
    liveReadyReason: historicalPromotionPassed
      ? 'E5 fixed forward-paper evidence is still required; historical E4 cannot authorize live trading.'
      : 'Historical promotion gates failed. Paper/live must remain disabled.',
    candidateId: frozen.candidateId,
    symbol: SYMBOL,
    logicName: LOGIC_NAME,
    engineContract: { timeBasis: 'canonical_epoch_utc_v2', executionTiming: 'v2_next_bar_open', setupBars: 'fully_closed_only' },
    sourceAndDataIntegrity: {
      logicSourceSha256: currentLogicHash,
      frozenLogicSourceSha256: frozen.logicSourceSha256,
      dataSnapshot: data.snapshot,
      frozenDataSnapshot: frozen.dataSnapshot,
    },
    windows: { full: FULL_WINDOW, recent: recentWindow, holdout: holdoutWindow },
    costs: COSTS,
    promotionGates: PROMOTION_GATES,
    gates,
    historicalPromotionPassed,
    parameters,
    developmentEvidence: frozen.developmentEvidence,
    runs,
  };
  fs.writeFileSync(HOLDOUT_PATH, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
  const openedFrozen = { ...frozen, holdoutOpened: true, holdoutOpenedAt: report.generatedAt, holdoutReportSha256: hashFile(HOLDOUT_PATH) };
  fs.writeFileSync(FROZEN_PATH, `${JSON.stringify(openedFrozen, null, 2)}\n`);
  console.log(JSON.stringify({ outputPath: HOLDOUT_PATH, evidenceLevel: report.evidenceLevel, historicalPromotionPassed, liveReady: false }, null, 2));
}

async function main() {
  const options = parseArgs();
  if (options.phase === 'development') return runDevelopment(options);
  if (options.phase === 'freeze') return runFreeze(options);
  if (options.phase === 'holdout') return runHoldout();
  throw new Error(`Unsupported phase: ${options.phase}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
