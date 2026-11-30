'use strict';

// Metadata-only necessary-condition check. Never imports a runner/model/bridge,
// reads candles, creates a snapshot, or certifies any profitability evidence.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const snapshots = require('../src/services/backtestSnapshotService');

const root = path.resolve(__dirname, '..');
const expectedRoot = 'C:\\Users\\lebin\\OneDrive\\桌面\\claudetrader4\\QuantMatrix-MT5-main';
if (root.toLowerCase() !== expectedRoot.toLowerCase()) throw new Error('FORMAL_PROJECT_ROOT_REQUIRED');
const files = {
  sourceManifest: 'data/trading/historical_candles/XAUUSD/30m/manifest.json',
  selectedParameters: 'reports/xauusd-ema50-current-config-exact-backtest-2026-06-19.json',
  logic: 'src/symbolCustom/logics/XauusdEma50PullbackTrendV1.js',
  runner: 'src/services/symbolCustomBacktestRunnerService.js',
  snapshotGate: 'src/services/backtestSnapshotService.js',
  historicalStore: 'src/services/historicalCandleStore.js',
  preregistration: 'reports/xauusd-ema50-fixed-cost-reaudit-20261017-prereg.md',
  preflight: 'scripts/preflight-xauusd-ema50-fixed-cost-20261017.js',
};
const hash = (value) => crypto.createHash('sha256').update(value).digest('hex');
const bytes = Object.fromEntries(Object.entries(files).map(([key, file]) => [key, fs.readFileSync(path.join(root, file))]));
const manifest = JSON.parse(bytes.sourceManifest.toString('utf8'));
const selected = JSON.parse(bytes.selectedParameters.toString('utf8'));
if (manifest.symbol !== 'XAUUSD' || manifest.timeframe !== '30m') throw new Error('SOURCE_IDENTITY_MISMATCH');
if (selected.logicName !== 'XAUUSD_EMA50_PULLBACK_TREND_V1') throw new Error('STRATEGY_IDENTITY_MISMATCH');
if (hash(bytes.logic) !== '76980b6649bb379a82bd8729a94c5bec073b212ca081b8f6ebd872be04dee9a5') throw new Error('FROZEN_LOGIC_DRIFT');
if (hash(bytes.selectedParameters) !== 'dd807640baa6f980c6af71a8da3f1636f6393b005db035b8e48fbe6c3374cb78') throw new Error('FROZEN_PARAMETER_REPORT_DRIFT');

const expectedMonths = ['2025-07', '2025-08', '2025-09', '2025-10', '2025-11', '2025-12'];
const months = expectedMonths.map((month) => ({ month, metadata: manifest.chunks?.[month] || null }));
// This is the mapping used by buildDatasetCore; it is a necessary-condition
// projection, not a real snapshot or a passed candle-quality evaluation.
const projectedFinality = {
  contract: manifest.finality?.contract || 'unverified',
  closedOnly: manifest.finality?.closedOnly === true,
};
const gate = snapshots.applyFinalityGate({
  status: 'not_inspected', valid: null, promotionEligible: false,
  errors: [], warnings: [], candleQualityEvaluated: false,
}, {
  schemaVersion: snapshots.SNAPSHOT_SCHEMA_VERSION,
  datasets: ['entry', 'setup', 'higher'].map((role) => ({ role, finality: projectedFinality })),
}, { strict: true });
if (hash(fs.readFileSync(path.join(root, files.sourceManifest))) !== hash(bytes.sourceManifest)) throw new Error('SOURCE_MANIFEST_CHANGED');

const report = {
  researchId: 'XAUUSD_EMA50_SELECTED_PARAMS_COST_REAUDIT_20261017',
  generatedAt: new Date().toISOString(),
  stage: 'metadata_only_necessary_finality_condition',
  verdict: gate.finality.verified ? 'FINALITY_CONDITION_ONLY_REQUIRES_REMAINING_GATES' : 'STOP_SOURCE_FINALITY_UNVERIFIED',
  interpretation: 'No snapshot was created. Candle quality, coverage, clock provenance and outcomes were not inspected. A necessary-condition failure is sufficient to block the production strict simulation path.',
  files: Object.fromEntries(Object.entries(files).map(([key, file]) => [key, { path: file, sha256: hash(bytes[key]) }])),
  source: { schemaVersion: manifest.schemaVersion, symbol: manifest.symbol, timeframe: manifest.timeframe, finality: manifest.finality || null, months },
  plannedTradeRange: { from: '2025-08-01T00:00:00Z', toExclusive: '2026-01-01T00:00:00Z' },
  parameters: selected.parameters, riskConfig: selected.riskConfig,
  parameterHash: hash(JSON.stringify({ parameters: selected.parameters, riskConfig: selected.riskConfig })),
  initialSimulatedBalance: 500,
  conditionalCostScenarios: { baseline: { spread: 0.25, slippage: 0.002, commissionPerTrade: 0 }, stress: { spread: 0.35, slippage: 0.005, commissionPerTrade: 0 } },
  projectedProductionFinalityGate: gate,
  stages: { candleRead: 'NOT_RUN', candleQuality: 'NOT_RUN', sourceClock: 'NOT_VERIFIED', signalFunnel: 'NOT_RUN', baselineReplay: 'NOT_RUN', stressReplay: 'NOT_RUN', newMarketTrials: 0 },
  missingIndependentEvidence: ['closed_bar_finality', 'strict_candle_quality_and_calendar', 'source_time_provenance', 'untouched_validation_and_holdout', 'historical_broker_specs_fees_and_financing', 'complete_family_trial_ledger'],
  profitability: { verifiedEdge: false, newProfitFactor: null, newPnl: null, note: 'NOT_RUN is not a zero-profit or negative-edge result.' },
  boundaries: { rawMarketDataRead: false, sealed2026Read: false, accountOrDatabaseRead: false, runtimeOrTradingChanged: false },
};
if (process.argv.includes('--save')) {
  const output = path.join(root, 'reports/xauusd-ema50-fixed-cost-reaudit-20261017.json');
  fs.writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
  console.log(JSON.stringify({ output, sha256: hash(fs.readFileSync(output)), verdict: report.verdict, stages: report.stages }, null, 2));
} else {
  console.log(JSON.stringify(report, null, 2));
}
