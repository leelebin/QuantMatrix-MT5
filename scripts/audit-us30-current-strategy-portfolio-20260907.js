'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const { getDefaultSymbolCustomDrafts } = require('../src/config/defaultSymbolCustoms');
const historicalCandleStore = require('../src/services/historicalCandleStore');
const { buildProfitEvidenceSummary } = require('../src/services/symbolCustomPromotionEvidenceAssemblerService');
const { runSymbolCustomBacktestSimulation } = require('../src/services/symbolCustomBacktestRunnerService');
const { getSymbolCustomLogic } = require('../src/symbolCustom/registry');
const { sha256, stableStringify } = require('../src/services/backtestDataQualityService');
const { evaluateE3MetricGate } = require('./audit-strategy-candidate-portfolio-20260905');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const OUTPUT_PATH = path.join(PROJECT_ROOT, 'reports', 'us30-current-strategy-portfolio-audit-20260907.json');
const INITIAL_BALANCE = 500;
const WARMUP_DAYS = 35;

const WINDOWS = Object.freeze([
  Object.freeze({ id: 'wf-1', start: '2024-07-10T00:00:00.000Z', end: '2025-03-10T00:00:00.000Z' }),
  Object.freeze({ id: 'wf-2', start: '2025-03-10T00:00:00.000Z', end: '2025-11-10T00:00:00.000Z' }),
  Object.freeze({ id: 'wf-3', start: '2025-11-10T00:00:00.000Z', end: '2026-07-10T00:00:00.000Z' }),
]);

const COSTS = Object.freeze({
  baseline: Object.freeze({ spread: 2.9, slippage: 0.1, commissionPerTrade: 0, source: 'fixed_us30_observed_median_2.9_slippage_0.1' }),
  stress: Object.freeze({ spread: 4.35, slippage: 0.2, commissionPerTrade: 0, source: 'fixed_us30_1.5x_spread_slippage_0.2' }),
});

const IDENTITIES = Object.freeze([
  Object.freeze({
    symbolCustomName: 'US30_INDEX_OPENING_RANGE_MOMENTUM_V1',
    familyId: 'us30_opening_range_momentum',
    priorSelectionExposure: 'Known failed family; included as an unchanged negative control.',
  }),
  Object.freeze({
    symbolCustomName: 'US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V1',
    familyId: 'us30_opening_range_failed_breakout_fade',
    priorSelectionExposure: 'Selected after opening-range continuation failure and tuned on overlapping history.',
  }),
  Object.freeze({
    symbolCustomName: 'US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V2',
    familyId: 'us30_opening_range_failed_breakout_fade',
    priorSelectionExposure: 'Outcome-informed reward/risk and outlier response; not independent from V1.',
  }),
  Object.freeze({
    symbolCustomName: 'US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V3',
    familyId: 'us30_opening_range_failed_breakout_fade',
    priorSelectionExposure: 'Outcome-informed risk guard revision; not independent from V1/V2.',
  }),
  Object.freeze({
    symbolCustomName: 'US30_M15_TREND_PULLBACK_V1',
    familyId: 'us30_m15_trend_pullback',
    priorSelectionExposure: 'Current fixed draft; theory-defined but the audit history is not an untouched holdout.',
  }),
  Object.freeze({
    symbolCustomName: 'US30_PROBABILITY_RANGE_SCALPER_V1',
    familyId: 'us30_probability_target_bucket_selection',
    priorSelectionExposure: 'Frozen selection-risk identity and known recent loser; included unchanged as a control.',
  }),
]);

const SELECTION_POLICY = Object.freeze({
  eligible: 'identity must pass every E3 metric gate and every role must be finality verified',
  rank: Object.freeze([
    'highest minimum window stress profit factor',
    'highest aggregate stress profit factor',
    'lowest aggregate baseline maximum drawdown',
    'lexical strategy identity',
  ]),
  maximumShortlist: 1,
  evidenceCeiling: 'E2_reaudit_only_due_prior_selection_exposure',
});

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function subtractDays(iso, days) {
  return new Date(Date.parse(iso) - days * 86400000).toISOString();
}

function fileSha256(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function rangeCoveredBy(ranges, start, end) {
  return (ranges || []).some((range) => (
    Date.parse(range.from) <= Date.parse(start) && Date.parse(range.to) >= Date.parse(end)
  ));
}

function coverageReceipt(coverage, timeframe, start, end) {
  const finality = coverage?.finality || {};
  return {
    timeframe,
    status: coverage?.status || null,
    complete: coverage?.complete === true,
    covered: rangeCoveredBy(coverage?.coveredRanges, start, end),
    finalityContract: finality.contract || null,
    finalityVerified: rangeCoveredBy(finality.verifiedRanges, start, end),
    failedRanges: clone(coverage?.failedRanges || []),
    dataExtent: clone(coverage?.dataExtent || null),
  };
}

function withFixedSpread(candles, spreadPrice) {
  return (candles || []).map((candle) => ({ ...candle, spreadPrice }));
}

function summarizeRisk(trades) {
  let maximumRatio = 0;
  let aggressiveMinimumLotTrades = 0;
  for (const trade of trades || []) {
    if (trade.aggressiveMinLotApplied === true) aggressiveMinimumLotTrades += 1;
    const requested = Number(trade.requestedRiskAmount);
    const planned = Number(trade.plannedRiskAmount);
    if (requested > 0 && planned >= 0) maximumRatio = Math.max(maximumRatio, planned / requested);
  }
  return {
    aggressiveMinimumLotTrades,
    maxPlannedToRequestedRiskRatio: Number(maximumRatio.toFixed(6)),
  };
}

function resolveLogicSourcePath(logicName) {
  const registryPath = require.resolve('../src/symbolCustom/registry');
  const source = fs.readFileSync(registryPath, 'utf8');
  const pattern = new RegExp(`const\\s+(\\w+)\\s*=\\s*require\\('\\./logics/([^']+)'\\);[\\s\\S]*?\\{\\s*${logicName}\\s*\\}\\s*=\\s*\\1`);
  const match = source.match(pattern);
  return match ? path.join(PROJECT_ROOT, 'src', 'symbolCustom', 'logics', `${match[2]}.js`) : null;
}

async function loadWindow(record, window, cost) {
  const roles = {
    setup: record.timeframes.setupTimeframe,
    entry: record.timeframes.entryTimeframe,
    higher: record.timeframes.higherTimeframe,
  };
  const from = subtractDays(window.start, WARMUP_DAYS);
  const entries = await Promise.all(Object.entries(roles).map(async ([role, timeframe]) => {
    const loaded = await historicalCandleStore.getWindow({
      symbol: record.symbol,
      timeframe,
      from,
      to: window.end,
    });
    return [role, timeframe, loaded];
  }));
  return {
    candles: Object.fromEntries(entries.map(([role, , loaded]) => [role, withFixedSpread(loaded.candles, cost.spread)])),
    coverage: Object.fromEntries(entries.map(([role, timeframe, loaded]) => [
      role,
      {
        candleCount: loaded.candles.length,
        ...coverageReceipt(loaded.coverage, timeframe, window.start, window.end),
      },
    ])),
  };
}

async function replay(record, logicName, window, cost) {
  const loaded = await loadWindow(record, window, cost);
  const logic = getSymbolCustomLogic(logicName);
  if (!logic) throw new Error(`Unregistered logic: ${logicName}`);
  const originalLog = console.log;
  console.log = () => {};
  try {
    const result = await runSymbolCustomBacktestSimulation({
      symbolCustom: clone(record),
      logic,
      logicName,
      candles: loaded.candles,
      parameters: clone(record.parameters || {}),
      costModel: clone(cost),
      initialBalance: INITIAL_BALANCE,
      options: {
        tradeStartTime: window.start,
        tradeEndTime: window.end,
        entryDelayBars: 0,
        simulationContractVersion: 'v2_next_bar_open',
      },
    });
    return { result, coverage: loaded.coverage };
  } finally {
    console.log = originalLog;
  }
}

function aggregate(trades) {
  const values = (trades || []).map((trade) => Number(trade.pnl) || 0);
  const grossProfit = values.filter((value) => value > 0).reduce((sum, value) => sum + value, 0);
  const grossLoss = Math.abs(values.filter((value) => value < 0).reduce((sum, value) => sum + value, 0));
  let equity = 0;
  let peak = 0;
  let maximumDrawdown = 0;
  for (const value of values) {
    equity += value;
    peak = Math.max(peak, equity);
    maximumDrawdown = Math.max(maximumDrawdown, peak - equity);
  }
  return {
    trades: values.length,
    netPnl: Number(values.reduce((sum, value) => sum + value, 0).toFixed(6)),
    profitFactor: grossLoss > 0 ? Number((grossProfit / grossLoss).toFixed(6)) : null,
    maximumDrawdown: Number(maximumDrawdown.toFixed(6)),
  };
}

async function auditIdentity(definition) {
  const record = getDefaultSymbolCustomDrafts()
    .find((candidate) => candidate.symbolCustomName === definition.symbolCustomName);
  if (!record) throw new Error(`Missing default: ${definition.symbolCustomName}`);
  const logicName = record.logicName || record.registryLogicName || record.symbolCustomName;
  const sourcePath = resolveLogicSourcePath(logicName);
  const windows = [];
  const allBaselineTrades = [];
  const allStressTrades = [];
  for (const window of WINDOWS) {
    const baseline = await replay(record, logicName, window, COSTS.baseline);
    const stress = await replay(record, logicName, window, COSTS.stress);
    const baselineTrades = baseline.result.trades || [];
    const stressTrades = stress.result.trades || [];
    allBaselineTrades.push(...baselineTrades);
    allStressTrades.push(...stressTrades);
    const summary = buildProfitEvidenceSummary({ baselineTrades, stressTrades });
    const receipt = {
      ...window,
      summary,
      risk: summarizeRisk(baselineTrades),
      coverage: baseline.coverage,
    };
    windows.push(receipt);
    console.log(`[us30-portfolio] ${definition.symbolCustomName} ${window.id}: trades=${summary.trades} PF=${summary.profitFactor} stressPF=${summary.stressProfitFactor}`);
  }
  const gate = evaluateE3MetricGate(windows);
  const finalityVerified = windows.every((window) => (
    Object.values(window.coverage).every((coverage) => coverage.finalityVerified)
  ));
  return {
    symbolCustomName: definition.symbolCustomName,
    familyId: definition.familyId,
    priorSelectionExposure: definition.priorSelectionExposure,
    logicName,
    version: record.version || null,
    timeframes: clone(record.timeframes),
    executionFlags: {
      paperEnabled: record.paperEnabled === true,
      liveEnabled: record.liveEnabled === true,
      allowLive: record.allowLive === true,
      isPrimaryLive: record.isPrimaryLive === true,
    },
    identity: {
      parameterSha256: sha256(stableStringify(record.parameters || {})),
      riskConfigSha256: sha256(stableStringify(record.riskConfig || {})),
      logicSourcePath: sourcePath ? path.relative(PROJECT_ROOT, sourcePath).replace(/\\/g, '/') : null,
      logicSourceSha256: sourcePath ? fileSha256(sourcePath) : null,
    },
    windows,
    aggregate: {
      baseline: aggregate(allBaselineTrades),
      stress: aggregate(allStressTrades),
    },
    finalityVerified,
    e3MetricGate: gate,
    eligibleForShortlist: gate.pass && finalityVerified,
    verdict: gate.pass && finalityVerified
      ? 'SHORTLIST_REAUDIT_ONLY_INDEPENDENT_FUTURE_EVIDENCE_REQUIRED'
      : 'REJECT_CURRENT_IDENTITY',
    promotionEligible: false,
  };
}

function minimumWindowStressPf(identity) {
  return Math.min(...identity.windows.map((window) => Number(window.summary.stressProfitFactor) || 0));
}

function selectShortlist(identities) {
  return identities
    .filter((identity) => identity.eligibleForShortlist)
    .sort((left, right) => (
      minimumWindowStressPf(right) - minimumWindowStressPf(left)
      || Number(right.aggregate.stress.profitFactor || 0) - Number(left.aggregate.stress.profitFactor || 0)
      || Number(left.aggregate.baseline.maximumDrawdown || Infinity) - Number(right.aggregate.baseline.maximumDrawdown || Infinity)
      || left.symbolCustomName.localeCompare(right.symbolCustomName)
    ))
    .slice(0, SELECTION_POLICY.maximumShortlist)
    .map((identity) => identity.symbolCustomName);
}

async function main({ outputPath = OUTPUT_PATH } = {}) {
  const identities = [];
  for (const definition of IDENTITIES) identities.push(await auditIdentity(definition));
  const shortlist = selectShortlist(identities);
  const report = {
    schemaVersion: 'us30_current_strategy_portfolio_audit_v1',
    generatedAt: new Date().toISOString(),
    purpose: 'Audit every current fixed US30 SymbolCustom identity under one frozen multi-window, cost and broker-risk contract without tuning or runtime mutation.',
    permissions: {
      parametersChanged: false,
      registryOrDefaultsChanged: false,
      databaseTouched: false,
      paperOrLiveTouched: false,
      tradingAction: false,
    },
    initialBalance: INITIAL_BALANCE,
    windows: WINDOWS,
    costs: COSTS,
    identitiesAtFreeze: IDENTITIES,
    selectionPolicy: SELECTION_POLICY,
    trialDebt: {
      identityCount: IDENTITIES.length,
      distinctFamilyCount: new Set(IDENTITIES.map((identity) => identity.familyId)).size,
      outcomeReplays: IDENTITIES.length * WINDOWS.length * 2,
      parameterVariantsAdded: 0,
    },
    identities,
    summary: {
      audited: identities.length,
      metricPasses: identities.filter((identity) => identity.e3MetricGate.pass).map((identity) => identity.symbolCustomName),
      finalityAndMetricPasses: identities.filter((identity) => identity.eligibleForShortlist).map((identity) => identity.symbolCustomName),
      shortlist,
      promotionEligible: [],
      verdict: shortlist.length
        ? 'RESEARCH_SHORTLIST_EXISTS_BUT_NO_INDEPENDENT_HOLDOUT'
        : 'NO_CURRENT_US30_IDENTITY_QUALIFIES',
    },
  };
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({ outputPath, summary: report.summary }, null, 2));
  return report;
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.stack || error.message);
    process.exitCode = 1;
  });
}

module.exports = {
  OUTPUT_PATH,
  WINDOWS,
  COSTS,
  IDENTITIES,
  SELECTION_POLICY,
  coverageReceipt,
  summarizeRisk,
  aggregate,
  selectShortlist,
  main,
};
