const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const { getDefaultSymbolCustomDrafts } = require('../src/config/defaultSymbolCustoms');
const historicalCandleStore = require('../src/services/historicalCandleStore');
const {
  buildProfitEvidenceSummary,
} = require('../src/services/symbolCustomPromotionEvidenceAssemblerService');
const {
  runSymbolCustomBacktestSimulation,
} = require('../src/services/symbolCustomBacktestRunnerService');
const { getSymbolCustomLogic } = require('../src/symbolCustom/registry');
const { sha256, stableStringify } = require('../src/services/backtestDataQualityService');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const OUTPUT_PATH = path.join(PROJECT_ROOT, 'reports', 'strategy-candidate-portfolio-audit-20260905.json');
const INITIAL_BALANCE = 500;
const WARMUP_DAYS = 35;

const E3_POLICY = Object.freeze({
  minWindows: 3,
  minTotalTrades: 500,
  minTradesPerWindow: 100,
  minProfitFactor: 1.5,
  minStressProfitFactor: 1.3,
  maxPositiveContributionShare: 0.35,
  maxPlannedToRequestedRiskRatio: 1.05,
});

const COMMON_WINDOWS = Object.freeze([
  Object.freeze({ id: 'wf-1', start: '2024-07-10T00:00:00.000Z', end: '2025-03-10T00:00:00.000Z' }),
  Object.freeze({ id: 'wf-2', start: '2025-03-10T00:00:00.000Z', end: '2025-11-10T00:00:00.000Z' }),
  Object.freeze({ id: 'wf-3', start: '2025-11-10T00:00:00.000Z', end: '2026-07-10T00:00:00.000Z' }),
]);

const CANDIDATES = Object.freeze([
  Object.freeze({
    id: 'xauusd-probability-range-scalper-v1-current',
    symbolCustomName: 'XAUUSD_PROBABILITY_RANGE_SCALPER_V1',
    parentFailureFamily: 'target_bucket_selection_and_regime_luck',
    materiallyNewInformation: 'No rule changes. Re-audit the frozen current implementation with non-overlapping windows, fixed signal-level costs, concentration and broker-minimum-lot diagnostics.',
    windows: COMMON_WINDOWS,
    baselineCost: Object.freeze({ spread: 0.25, slippage: 0.002, commissionPerTrade: 0, source: 'fixed_xauusd_baseline_0.25_0.002' }),
    stressCost: Object.freeze({ spread: 0.35, slippage: 0.004, commissionPerTrade: 0, source: 'fixed_xauusd_stress_0.35_0.004' }),
    priorSelectionExposure: 'All three windows overlap discovery/tuning reports generated before this audit; results are re-audit evidence, not untouched validation.',
  }),
  Object.freeze({
    id: 'nas100-opening-range-momentum-v2-current',
    symbolCustomName: 'NAS100_INDEX_OPENING_RANGE_MOMENTUM_V2',
    parentFailureFamily: 'opening_range_breakout_and_hour_selection',
    materiallyNewInformation: 'Replace the legacy 0.015 price-cost assumption with the observed 2.9-point baseline used by later NAS100 research, then apply identical non-overlapping-window gates.',
    windows: COMMON_WINDOWS,
    baselineCost: Object.freeze({ spread: 2.9, slippage: 0.1, commissionPerTrade: 0, source: 'fixed_nas100_observed_median_2.9_slippage_0.1' }),
    stressCost: Object.freeze({ spread: 4.35, slippage: 0.2, commissionPerTrade: 0, source: 'fixed_nas100_stress_4.35_slippage_0.2' }),
    priorSelectionExposure: 'The current parameters were selected from overlapping legacy history; this audit can reject but cannot create a clean holdout pass.',
  }),
  Object.freeze({
    id: 'xtiusd-oil-breakout-retest-v1-current',
    symbolCustomName: 'XTIUSD_OIL_BREAKOUT_RETEST_V1',
    parentFailureFamily: 'oil_breakout_retest_and_session_selection',
    materiallyNewInformation: 'No rule changes. Extend the exact current implementation into three fixed windows and add stress, concentration and minimum-lot risk diagnostics absent from the legacy summary.',
    windows: Object.freeze([
      Object.freeze({ id: 'wf-1', start: '2025-02-01T00:00:00.000Z', end: '2025-08-01T00:00:00.000Z' }),
      Object.freeze({ id: 'wf-2', start: '2025-08-01T00:00:00.000Z', end: '2026-02-01T00:00:00.000Z' }),
      Object.freeze({ id: 'wf-3', start: '2026-02-01T00:00:00.000Z', end: '2026-07-18T00:00:00.000Z' }),
    ]),
    baselineCost: Object.freeze({ spread: 0.04, slippage: 0.002, commissionPerTrade: 0, source: 'fixed_xtiusd_baseline_0.04_0.002' }),
    stressCost: Object.freeze({ spread: 0.08, slippage: 0.004, commissionPerTrade: 0, source: 'fixed_xtiusd_stress_0.08_0.004' }),
    priorSelectionExposure: 'The window overlaps the history used by the existing exact-config report; results are robustness diagnostics, not independent holdout evidence.',
  }),
]);

function round(value, digits = 6) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Number(parsed.toFixed(digits)) : null;
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function fileSha256(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function parseArgs(argv = process.argv.slice(2)) {
  const options = { candidateIds: [], outputPath: OUTPUT_PATH };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--candidate') options.candidateIds.push(String(argv[++index] || '').trim());
    else if (argument === '--output') options.outputPath = path.resolve(argv[++index]);
    else throw new Error(`Unknown argument: ${argument}`);
  }
  options.candidateIds = options.candidateIds.filter(Boolean);
  return options;
}

function withFixedSpread(candles = [], spreadPrice) {
  return candles.map((candle) => ({ ...candle, spreadPrice }));
}

function subtractDays(iso, days) {
  return new Date(Date.parse(iso) - (days * 86400000)).toISOString();
}

function rangeCoveredBy(ranges = [], start, end) {
  const startMs = Date.parse(start);
  const endMs = Date.parse(end);
  return ranges.some((range) => Date.parse(range.from) <= startMs && Date.parse(range.to) >= endMs);
}

function compactCoverage(coverage = {}, start, end) {
  const finality = coverage.finality || {};
  return {
    status: coverage.status || null,
    complete: coverage.complete === true,
    covered: rangeCoveredBy(coverage.coveredRanges || [], start, end),
    finalityContract: finality.contract || null,
    finalityVerified: rangeCoveredBy(finality.verifiedRanges || [], start, end),
    missingRanges: clone(coverage.missingRanges || []),
    failedRanges: clone(coverage.failedRanges || []),
    dataExtent: clone(coverage.dataExtent || null),
  };
}

function summarizeRisk(trades = []) {
  let maxRiskRatio = 0;
  let aggressiveMinimumLotTrades = 0;
  for (const trade of trades) {
    if (trade.aggressiveMinLotApplied === true) aggressiveMinimumLotTrades += 1;
    const requested = Number(trade.requestedRiskAmount);
    const planned = Number(trade.plannedRiskAmount);
    if (requested > 0 && planned >= 0) maxRiskRatio = Math.max(maxRiskRatio, planned / requested);
  }
  return {
    aggressiveMinimumLotTrades,
    maxPlannedToRequestedRiskRatio: round(maxRiskRatio),
  };
}

function summarizeGroup(trades = []) {
  const values = trades.map((trade) => Number(trade.pnl) || 0);
  const grossProfit = values.filter((value) => value > 0).reduce((sum, value) => sum + value, 0);
  const grossLoss = Math.abs(values.filter((value) => value < 0).reduce((sum, value) => sum + value, 0));
  return {
    trades: trades.length,
    netPnl: round(values.reduce((sum, value) => sum + value, 0)),
    profitFactor: grossLoss > 0 ? round(grossProfit / grossLoss) : (grossProfit > 0 ? null : 0),
    winRate: trades.length ? round(values.filter((value) => value > 0).length / trades.length) : null,
  };
}

function groupTrades(trades = [], keyFn) {
  const groups = new Map();
  for (const trade of trades) {
    const key = String(keyFn(trade));
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(trade);
  }
  return Object.fromEntries([...groups.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, rows]) => [key, summarizeGroup(rows)]));
}

function evaluateE3MetricGate(windows = [], policy = E3_POLICY) {
  const totalTrades = windows.reduce((sum, window) => sum + Number(window.summary?.trades || 0), 0);
  const checks = [
    { name: 'three_non_overlapping_windows', pass: windows.length >= policy.minWindows && windows.every((window, index) => index === 0 || Date.parse(window.start) >= Date.parse(windows[index - 1].end)) },
    { name: 'total_trades', pass: totalTrades >= policy.minTotalTrades, actual: totalTrades, required: policy.minTotalTrades },
    { name: 'minimum_trades_per_window', pass: windows.every((window) => Number(window.summary?.trades) >= policy.minTradesPerWindow), actual: windows.map((window) => Number(window.summary?.trades || 0)), required: policy.minTradesPerWindow },
    { name: 'positive_each_window', pass: windows.every((window) => Number(window.summary?.netPnl) > 0) },
    { name: 'baseline_profit_factor', pass: windows.every((window) => Number(window.summary?.profitFactor) >= policy.minProfitFactor), actual: windows.map((window) => window.summary?.profitFactor), required: policy.minProfitFactor },
    { name: 'stress_profit_factor', pass: windows.every((window) => Number(window.summary?.stressProfitFactor) >= policy.minStressProfitFactor), actual: windows.map((window) => window.summary?.stressProfitFactor), required: policy.minStressProfitFactor },
    { name: 'fixed_signal_set_cost_stress', pass: windows.every((window) => window.summary?.stressSignalSetComparable === true), actual: windows.map((window) => window.summary?.stressSignalSetMatchRate), required: 1 },
    { name: 'top_five_percent_removed_positive', pass: windows.every((window) => Number(window.summary?.topFivePercentRemovedNetPnl) > 0) },
    { name: 'positive_contribution_not_concentrated', pass: windows.every((window) => Number(window.summary?.maxPositiveContributionShare) <= policy.maxPositiveContributionShare), actual: windows.map((window) => window.summary?.maxPositiveContributionShare), required: policy.maxPositiveContributionShare },
    { name: 'broker_minimum_lot_risk', pass: windows.every((window) => Number(window.risk?.maxPlannedToRequestedRiskRatio || 0) <= policy.maxPlannedToRequestedRiskRatio), actual: windows.map((window) => window.risk?.maxPlannedToRequestedRiskRatio), required: policy.maxPlannedToRequestedRiskRatio },
  ];
  return {
    pass: checks.every((check) => check.pass),
    totalTrades,
    checks,
  };
}

async function loadCandidateWindow(symbolCustom, window, cost) {
  const startWithWarmup = subtractDays(window.start, WARMUP_DAYS);
  const roles = {
    setup: symbolCustom.timeframes.setupTimeframe,
    entry: symbolCustom.timeframes.entryTimeframe,
    higher: symbolCustom.timeframes.higherTimeframe,
  };
  const entries = await Promise.all(Object.entries(roles).map(async ([role, timeframe]) => {
    const result = await historicalCandleStore.getWindow({
      symbol: symbolCustom.symbol,
      timeframe,
      from: startWithWarmup,
      to: window.end,
    });
    return [role, timeframe, result];
  }));
  return {
    candles: Object.fromEntries(entries.map(([role, , result]) => [role, withFixedSpread(result.candles, cost.spread)])),
    coverage: Object.fromEntries(entries.map(([role, timeframe, result]) => [role, {
      timeframe,
      candleCount: result.candles.length,
      ...compactCoverage(result.coverage, window.start, window.end),
    }])),
  };
}

async function runWindow(symbolCustom, logicName, window, cost) {
  const loaded = await loadCandidateWindow(symbolCustom, window, cost);
  const logic = getSymbolCustomLogic(logicName);
  if (!logic) throw new Error(`Logic is not registered: ${logicName}`);
  const originalLog = console.log;
  console.log = () => {};
  try {
    const result = await runSymbolCustomBacktestSimulation({
      symbolCustom: clone(symbolCustom),
      logic,
      logicName,
      candles: loaded.candles,
      parameters: clone(symbolCustom.parameters),
      costModel: clone(cost),
      initialBalance: INITIAL_BALANCE,
      options: {
        tradeStartTime: window.start,
        tradeEndTime: window.end,
        entryDelayBars: 0,
      },
    });
    return { result, coverage: loaded.coverage };
  } finally {
    console.log = originalLog;
  }
}

function buildWindowAudit(window, baselineRun, stressRun) {
  const baselineTrades = baselineRun.result.trades || [];
  const stressTrades = stressRun.result.trades || [];
  return {
    id: window.id,
    start: window.start,
    end: window.end,
    summary: buildProfitEvidenceSummary({ baselineTrades, stressTrades }),
    engineSummary: {
      baseline: clone(baselineRun.result.summary),
      stress: clone(stressRun.result.summary),
    },
    risk: summarizeRisk(baselineTrades),
    coverage: baselineRun.coverage,
    breakdown: {
      month: groupTrades(baselineTrades, (trade) => String(trade.entryTime || '').slice(0, 7)),
      side: groupTrades(baselineTrades, (trade) => String(trade.side || 'UNKNOWN').toUpperCase()),
      hourUtc: groupTrades(baselineTrades, (trade) => String(new Date(trade.entryTime).getUTCHours()).padStart(2, '0')),
    },
  };
}

function resolveLogicSourcePath(logicName) {
  const registryPath = require.resolve('../src/symbolCustom/registry');
  const source = fs.readFileSync(registryPath, 'utf8');
  const requirePattern = new RegExp(`const\\s+(\\w+)\\s*=\\s*require\\('\\./logics/([^']+)'\\);[\\s\\S]*?\\{\\s*${logicName}\\s*\\}\\s*=\\s*\\1`);
  const match = source.match(requirePattern);
  return match ? path.join(PROJECT_ROOT, 'src', 'symbolCustom', 'logics', `${match[2]}.js`) : null;
}

async function auditCandidate(definition) {
  const symbolCustom = getDefaultSymbolCustomDrafts()
    .find((candidate) => candidate.symbolCustomName === definition.symbolCustomName);
  if (!symbolCustom) throw new Error(`Default SymbolCustom not found: ${definition.symbolCustomName}`);
  const logicName = symbolCustom.logicName || symbolCustom.registryLogicName || symbolCustom.symbolCustomName;
  const sourcePath = resolveLogicSourcePath(logicName);
  const windows = [];
  for (const window of definition.windows) {
    const baseline = await runWindow(symbolCustom, logicName, window, definition.baselineCost);
    const stress = await runWindow(symbolCustom, logicName, window, definition.stressCost);
    const audited = buildWindowAudit(window, baseline, stress);
    windows.push(audited);
    console.log(`[candidate-audit] ${definition.id} ${window.id}: ${audited.summary.trades} trades, PF ${audited.summary.profitFactor}, stress PF ${audited.summary.stressProfitFactor}`);
  }
  const gate = evaluateE3MetricGate(windows);
  const dataFinalityVerified = windows.every((window) => Object.values(window.coverage).every((coverage) => coverage.finalityVerified));
  const allCovered = windows.every((window) => Object.values(window.coverage).every((coverage) => coverage.covered));
  return {
    id: definition.id,
    symbolCustomName: definition.symbolCustomName,
    symbol: symbolCustom.symbol,
    logicName,
    version: symbolCustom.version || null,
    status: symbolCustom.status,
    executionFlags: {
      paperEnabled: symbolCustom.paperEnabled === true,
      liveEnabled: symbolCustom.liveEnabled === true,
      allowLive: symbolCustom.allowLive === true,
      isPrimaryLive: symbolCustom.isPrimaryLive === true,
    },
    hypothesis: symbolCustom.hypothesis || null,
    parentFailureFamily: definition.parentFailureFamily,
    materiallyNewInformation: definition.materiallyNewInformation,
    priorSelectionExposure: definition.priorSelectionExposure,
    identity: {
      parameterHash: sha256(stableStringify(symbolCustom.parameters || {})),
      riskConfigHash: sha256(stableStringify(symbolCustom.riskConfig || {})),
      logicSourcePath: sourcePath ? path.relative(PROJECT_ROOT, sourcePath).replace(/\\/g, '/') : null,
      logicSourceSha256: sourcePath ? fileSha256(sourcePath) : null,
    },
    timeframes: clone(symbolCustom.timeframes),
    initialBalance: INITIAL_BALANCE,
    costs: {
      baseline: clone(definition.baselineCost),
      stress: clone(definition.stressCost),
    },
    dataContract: {
      allRequestedRangesCovered: allCovered,
      finalityVerified: dataFinalityVerified,
      verdict: dataFinalityVerified ? 'verified' : 'needs-review',
    },
    windows,
    e3MetricGate: gate,
    verdict: gate.pass && dataFinalityVerified
      ? 'E3_METRICS_PASS_REQUIRES_INDEPENDENCE_AUDIT'
      : (gate.pass ? 'DISCOVERY_METRICS_PASS_DATA_AND_INDEPENDENCE_NEEDS_REVIEW' : 'REJECT_CURRENT_IDENTITY'),
    evidenceLevel: 'E2_or_lower_reaudit_only',
    promotionEligible: false,
  };
}

async function main(argv = process.argv.slice(2)) {
  const options = parseArgs(argv);
  const selected = CANDIDATES.filter((candidate) => (
    options.candidateIds.length === 0 || options.candidateIds.includes(candidate.id)
  ));
  if (selected.length === 0) throw new Error('No candidate matched --candidate.');
  const candidates = [];
  for (const definition of selected) candidates.push(await auditCandidate(definition));
  const report = {
    schemaVersion: 'strategy_candidate_portfolio_audit_v1',
    generatedAt: new Date().toISOString(),
    purpose: 'Re-audit three existing promising strategy families without parameter tuning, runtime writes, Paper/Live startup or trading actions.',
    warnings: [
      'Historical profitability does not guarantee future profitability.',
      'All candidate histories overlap prior research. Passing metrics can only justify a new frozen campaign, not E4/E5 or Live.',
      'The local historical-store manifests are not fully finality-verified for these windows; affected conclusions remain needs-review.',
    ],
    policy: E3_POLICY,
    sourceCommit: require('child_process').execFileSync('git', ['rev-parse', 'HEAD'], { cwd: PROJECT_ROOT, encoding: 'utf8' }).trim(),
    sourceWorktreeDirty: require('child_process').execFileSync('git', ['status', '--porcelain'], { cwd: PROJECT_ROOT, encoding: 'utf8' }).trim().length > 0,
    candidates,
    summary: {
      audited: candidates.length,
      metricPasses: candidates.filter((candidate) => candidate.e3MetricGate.pass).map((candidate) => candidate.id),
      rejectedCurrentIdentities: candidates.filter((candidate) => candidate.verdict === 'REJECT_CURRENT_IDENTITY').map((candidate) => candidate.id),
      promotionEligible: [],
    },
  };
  fs.writeFileSync(options.outputPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({ outputPath: options.outputPath, summary: report.summary }, null, 2));
  return report;
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.stack || error.message);
    process.exitCode = 1;
  });
}

module.exports = {
  CANDIDATES,
  E3_POLICY,
  OUTPUT_PATH,
  evaluateE3MetricGate,
  parseArgs,
  summarizeGroup,
  summarizeRisk,
};
