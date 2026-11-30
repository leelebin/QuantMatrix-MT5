'use strict';

// Isolated, fixed-identity research only. No terminal, bridge, .env or account calls.
process.env.NODE_ENV = 'test';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const snapshotService = require('../src/services/backtestSnapshotService');
const qualityService = require('../src/services/backtestDataQualityService');
const runner = require('../src/services/symbolCustomBacktestRunnerService');
const Logic = require('../src/symbolCustom/logics/XauusdEma50PullbackTrendV1');
const { getInstrument } = require('../src/config/instruments');

const ROOT = path.resolve(__dirname, '..');
const CAPTURE_ROOT = 'F:\\sata for codex\\QuantMatrix_MT5_Data_Lake\\research_capture\\xauusd-ema50-paper-history-20261017';
const RESEARCH_ID = 'XAUUSD_EMA50_FRESH_PAPER_HISTORY_REAUDIT_20261017';
const INPUT_RANGE = Object.freeze({ from: '2024-12-01T00:00:00.000Z', to: '2026-01-01T00:00:00.000Z' });
const TRADE_RANGE = Object.freeze({ from: '2025-01-01T00:00:00.000Z', to: INPUT_RANGE.to });
const SCENARIOS = Object.freeze({
  baseline: Object.freeze({ spread: 0.25, slippage: 0.002, commissionPerTrade: 0 }),
  stress: Object.freeze({ spread: 0.35, slippage: 0.005, commissionPerTrade: 0 }),
});
const FROZEN_FILES = Object.freeze({
  'reports/xauusd-ema50-paper-history-20261017-prereg.md': '21245d0e27fcc50ed8906ac691567890bfef2516c1c7c72a6f19f53a943b701e',
  'reports/xauusd-ema50-current-config-exact-backtest-2026-06-19.json': 'dd807640baa6f980c6af71a8da3f1636f6393b005db035b8e48fbe6c3374cb78',
  'src/symbolCustom/logics/XauusdEma50PullbackTrendV1.js': '76980b6649bb379a82bd8729a94c5bec073b212ca081b8f6ebd872be04dee9a5',
  'src/services/symbolCustomBacktestRunnerService.js': '1e44cb3be54d22a0dbfa54e1319517b94f1e3ed0bee1d37e7af1e89dd610b563',
});
const PARTITIONS = Object.freeze([
  { id: 'jan-apr', from: TRADE_RANGE.from, to: '2025-05-01T00:00:00.000Z' },
  { id: 'may-aug', from: '2025-05-01T00:00:00.000Z', to: '2025-09-01T00:00:00.000Z' },
  { id: 'sep-dec', from: '2025-09-01T00:00:00.000Z', to: TRADE_RANGE.to },
]);
const clone = (value) => JSON.parse(JSON.stringify(value));
const digest = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const fail = (message) => { throw new Error(message); };

function adaptCapture(receipt, payload) {
  if (receipt.accepted !== true || receipt.quality?.valid !== true || receipt.raw?.complete !== true) fail('CAPTURE_NOT_ACCEPTED');
  if (receipt.identity !== 'XAUUSD_EMA50_PAPER_HISTORY_20261017_V1' || payload.identity !== receipt.identity
      || receipt.symbol !== 'XAUUSD' || receipt.timeframe !== 'M30'
      || receipt.preregistration?.sha256 !== FROZEN_FILES['reports/xauusd-ema50-paper-history-20261017-prereg.md']
      || receipt.scriptSha256 !== digest(fs.readFileSync(path.join(ROOT, 'scripts/capture-xauusd-ema50-paper-history-20261017.py')))) fail('CAPTURE_PROVENANCE_MISMATCH');
  if (receipt.terminalPath !== 'C:\\Program Files\\MetaTrader 5 Paper\\terminal64.exe'
      || receipt.connection?.initializeCalls !== 1 || receipt.connection.copyRatesCalls !== 1
      || receipt.connection.shutdownCalled !== true || receipt.connection.shutdownSucceeded !== true
      || receipt.tradingOrAccountActions !== false) fail('CAPTURE_CONNECTION_CONTRACT_MISMATCH');
  if (payload.acquiredAtUtc !== receipt.acquiredAtUtc
      || qualityService.sha256(payload.requested) !== qualityService.sha256(receipt.requested)) fail('CAPTURE_RAW_RECEIPT_MISMATCH');
  const bounds = receipt.bounds || {};
  if (bounds.requestStartEpoch !== Date.parse(INPUT_RANGE.from) / 1000
      || bounds.requestEndInclusiveEpoch !== Date.parse(INPUT_RANGE.to) / 1000 - 1
      || bounds.cutoffExclusiveEpoch !== Date.parse(INPUT_RANGE.to) / 1000 || bounds.intervalSeconds !== 1800) fail('CAPTURE_BOUNDS_MISMATCH');
  if (receipt.finality?.closedOnly !== true || receipt.finality.validatedRows !== receipt.rowCount
      || receipt.validatedRows !== receipt.rowCount || receipt.finality.intervalSeconds !== 1800
      || receipt.finality.cutoffExclusiveEpoch !== bounds.cutoffExclusiveEpoch) fail('CAPTURE_FINALITY_UNVERIFIED');
  if (payload.symbol !== 'XAUUSD' || payload.timeframe !== 'M30' || !Array.isArray(payload.rows)) fail('CAPTURE_RAW_FORMAT_MISMATCH');
  const candles = payload.rows.map((row) => {
    if (row.time !== row.sourceEpoch || !Number.isSafeInteger(row.sourceEpoch)) fail('CAPTURE_RAW_EPOCH_MISMATCH');
    return { ...row, time: new Date(row.sourceEpoch * 1000).toISOString(), sourceEpochUnit: 'seconds',
      volume: row.tick_volume, tickVolume: row.tick_volume };
  });
  const normalized = {
    symbol: payload.symbol, timeframe: '30m', requestedRange: clone(INPUT_RANGE),
    actualRange: candles.length ? { from: candles[0].time, to: new Date((candles.at(-1).sourceEpoch + 1800) * 1000).toISOString() } : null,
    capturedAtUtc: receipt.acquiredAtUtc, candleCount: receipt.rowCount,
    source: 'fresh_existing_paper_mt5_native_m30', coverageComplete: false,
    finality: { contract: 'mt5_closed_bars_v1', closedOnly: true,
      coveragePolicy: 'fresh_capture_receipt_each_source_epoch_plus_1800_before_cutoff',
      sourceCaptureFinality: clone(receipt.finality) },
  };
  validateCapture(normalized, candles);
  if (bounds.firstSourceEpoch !== candles[0].sourceEpoch || bounds.lastSourceEpoch !== candles.at(-1).sourceEpoch
      || bounds.minSourceEpoch !== candles[0].sourceEpoch || bounds.maxSourceEpoch !== candles.at(-1).sourceEpoch
      || bounds.maxRowCloseEpoch !== candles.at(-1).sourceEpoch + 1800) fail('CAPTURE_OBSERVED_BOUNDS_MISMATCH');
  return { receipt: normalized, candles };
}

function verifyFrozenFiles() {
  for (const [relative, expected] of Object.entries(FROZEN_FILES)) {
    if (digest(fs.readFileSync(path.join(ROOT, relative))) !== expected) fail(`FROZEN_FILE_DRIFT:${relative}`);
  }
}

function codeReceipt() {
  const result = {};
  const visit = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const filename = path.join(directory, entry.name);
      if (entry.isDirectory()) visit(filename);
      else if (entry.isFile() && /\.(js|py)$/.test(entry.name)) {
        result[path.relative(ROOT, filename).replace(/\\/g, '/')] = digest(fs.readFileSync(filename));
      }
    }
  };
  visit(path.join(ROOT, 'src'));
  visit(path.join(ROOT, 'tests'));
  result[path.relative(ROOT, __filename).replace(/\\/g, '/')] = digest(fs.readFileSync(__filename));
  return result;
}

function assertNoCodeDrift(frozen) {
  if (qualityService.sha256(codeReceipt()) !== qualityService.sha256(frozen)) fail('CODE_OR_TEST_DRIFT');
}

function validateCapture(receipt, candles) {
  if (receipt.symbol !== 'XAUUSD' || receipt.timeframe !== '30m') fail('CAPTURE_SYMBOL_TIMEFRAME_MISMATCH');
  if (receipt.requestedRange?.from !== INPUT_RANGE.from || receipt.requestedRange?.to !== INPUT_RANGE.to) fail('CAPTURE_RANGE_MISMATCH');
  if (receipt.finality?.contract !== 'mt5_closed_bars_v1' || receipt.finality.closedOnly !== true) fail('CAPTURE_FINALITY_UNVERIFIED');
  if (!Array.isArray(candles) || !candles.length || receipt.candleCount !== candles.length) fail('CAPTURE_COUNT_MISMATCH');
  const captureTime = Date.parse(receipt.capturedAtUtc);
  if (!Number.isFinite(captureTime)) fail('CAPTURE_TIME_MISSING');
  let previous = -Infinity;
  for (const row of candles) {
    const epoch = row.sourceEpoch;
    if (!Number.isSafeInteger(epoch) || epoch <= previous || epoch % 1800 !== 0) fail('CAPTURE_EPOCH_INVALID');
    const time = epoch * 1000;
    if (Date.parse(row.time) !== time || time < Date.parse(INPUT_RANGE.from)
        || time + 1800000 > Math.min(captureTime, Date.parse(INPUT_RANGE.to))) fail('CAPTURE_RANGE_OR_CLOSED_BAR_INVALID');
    if (![row.open, row.high, row.low, row.close].every(Number.isFinite)
        || row.low > Math.min(row.open, row.close) || row.high < Math.max(row.open, row.close)
        || row.low > row.high) fail('CAPTURE_OHLC_INVALID');
    previous = epoch;
  }
  const actual = { from: candles[0].time, to: new Date((candles.at(-1).sourceEpoch + 1800) * 1000).toISOString() };
  if (receipt.actualRange?.from !== actual.from || receipt.actualRange?.to !== actual.to) fail('CAPTURE_ACTUAL_RANGE_MISMATCH');
  return actual;
}

function buildSnapshotRequest(receipt, candles) {
  validateCapture(receipt, candles);
  return {
    dataPolicy: 'strict',
    metadata: { runType: 'symbolCustom', researchId: RESEARCH_ID, logicName: 'XAUUSD_EMA50_PULLBACK_TREND_V1' },
    datasets: ['entry', 'setup', 'higher'].map((role) => ({
      role, symbol: 'XAUUSD', timeframe: '30m', candles, requestedRange: clone(INPUT_RANGE),
      source: receipt.source || 'fresh_existing_paper_mt5_native_m30',
      diagnostics: {
        coverageComplete: receipt.coverageComplete === true,
        coveredRanges: [clone(receipt.actualRange)],
        missingRanges: receipt.missingRanges || [],
        finality: clone(receipt.finality),
      },
    })),
  };
}

function summarizeTrades(trades, startingBalance = 500) {
  const positive = trades.filter((trade) => trade.pnl > 0).sort((a, b) => b.pnl - a.pnl);
  const grossWin = positive.reduce((sum, trade) => sum + trade.pnl, 0);
  const grossLoss = -trades.filter((trade) => trade.pnl < 0).reduce((sum, trade) => sum + trade.pnl, 0);
  const netPnl = grossWin - grossLoss;
  const removedWinningTrades = positive.length ? Math.ceil(positive.length * 0.05) : 0;
  let balance = startingBalance; let peak = balance; let maxDrawdown = 0; let maxDrawdownPct = 0;
  let lossStreak = 0; let maxConsecutiveLosses = 0; let maxRiskRatio = null;
  let utcMidnightLotExposure = 0;
  for (const trade of trades) {
    balance += trade.pnl; peak = Math.max(peak, balance);
    maxDrawdown = Math.max(maxDrawdown, peak - balance);
    if (peak > 0) maxDrawdownPct = Math.max(maxDrawdownPct, 100 * (peak - balance) / peak);
    lossStreak = trade.pnl < 0 ? lossStreak + 1 : 0; maxConsecutiveLosses = Math.max(maxConsecutiveLosses, lossStreak);
    if (trade.requestedRiskAmount > 0 && Number.isFinite(trade.plannedRiskAmount)) {
      maxRiskRatio = Math.max(maxRiskRatio || 0, trade.plannedRiskAmount / trade.requestedRiskAmount);
    }
    const midnights = Math.max(0, Math.floor(Date.parse(trade.exitTime) / 86400000) - Math.floor(Date.parse(trade.entryTime) / 86400000));
    utcMidnightLotExposure += midnights * (Number(trade.lotSize) || 0);
  }
  const months = {};
  for (const trade of trades) {
    const month = String(trade.exitTime).slice(0, 7);
    months[month] = (months[month] || 0) + Math.max(0, trade.pnl);
  }
  return {
    trades: trades.length, wins: positive.length, losses: trades.filter((trade) => trade.pnl < 0).length,
    netPnl, grossWin, grossLoss, profitFactor: grossLoss > 0 ? grossWin / grossLoss : null,
    winRate: trades.length ? positive.length / trades.length : null,
    topFivePercentOfWinnersRemoved: removedWinningTrades,
    topFivePercentOfWinnersRemovedNetPnl: netPnl - positive.slice(0, removedWinningTrades).reduce((sum, trade) => sum + trade.pnl, 0),
    maxPositiveCalendarMonthContributionShare: grossWin > 0 ? Math.max(0, ...Object.values(months)) / grossWin : null,
    realizedBalanceDrawdown: maxDrawdown, realizedBalanceDrawdownPct: maxDrawdownPct, maxConsecutiveLosses,
    maxPlannedToRequestedRiskRatio: maxRiskRatio,
    aggressiveMinimumLotTrades: trades.filter((trade) => trade.aggressiveMinLotApplied === true).length,
    terminalLiquidationTrades: trades.filter((trade) => trade.exitReason === 'END_OF_DATA').length,
    overnightTradesUtcProxy: trades.filter((trade) => String(trade.entryTime).slice(0, 10) !== String(trade.exitTime).slice(0, 10)).length,
    utcMidnightLotExposure,
    breakEvenAdditionalCostPerTrade: trades.length && netPnl > 0 ? netPnl / trades.length : null,
    breakEvenAdditionalCostPerUtcMidnightLot: utcMidnightLotExposure > 0 && netPnl > 0 ? netPnl / utcMidnightLotExposure : null,
  };
}

function summarizeEquity(points, startingEquity = 500) {
  let peak = startingEquity; let maxDrawdown = 0; let maxDrawdownPct = 0; let finalEquity = startingEquity;
  for (const point of points) {
    if (!Number.isFinite(point.equity)) fail('NONFINITE_EQUITY');
    finalEquity = point.equity; peak = Math.max(peak, finalEquity);
    maxDrawdown = Math.max(maxDrawdown, peak - finalEquity);
    if (peak > 0) maxDrawdownPct = Math.max(maxDrawdownPct, 100 * (peak - finalEquity) / peak);
  }
  return { initialEquity: startingEquity, finalEquity, equityChange: finalEquity - startingEquity,
    maxDrawdown, maxDrawdownPct, limitation: 'M30 marks; intrabar drawdown is not fully observed.' };
}

function periodView(result, range) {
  const belongs = (time) => Date.parse(time) >= Date.parse(range.from) && Date.parse(time) < Date.parse(range.to);
  const points = result.equityCurve.filter((point) => belongs(point.time));
  const prior = result.equityCurve.filter((point) => Date.parse(point.time) < Date.parse(range.from)).at(-1);
  return { ...range, byExitTime: summarizeTrades(result.trades.filter((trade) => belongs(trade.exitTime)), prior?.balance ?? 500),
    byEntryTime: summarizeTrades(result.trades.filter((trade) => belongs(trade.entryTime)), prior?.balance ?? 500),
    equity: summarizeEquity(points, prior?.equity ?? 500) };
}

function multisetComparison(left, right) {
  const counts = (rows) => {
    const map = new Map();
    for (const row of rows) {
      const time = row.entryTime || row.signalTime || row.entryCandleTime || row.timestamp || row.candleTime;
      const side = row.direction || row.side || row.type || row.signal;
      if (!time || !Number.isFinite(Date.parse(time)) || !['BUY', 'SELL'].includes(side)) fail('ENTRY_IDENTITY_MISSING');
      const key = `${new Date(time).toISOString()}|${side}`;
      map.set(key, (map.get(key) || 0) + 1);
    }
    return map;
  };
  const a = counts(left); const b = counts(right); let intersection = 0;
  for (const [key, count] of a) intersection += Math.min(count, b.get(key) || 0);
  return { left: left.length, right: right.length, intersection,
    equal: left.length === right.length && intersection === left.length,
    jaccard: left.length + right.length > intersection ? intersection / (left.length + right.length - intersection) : null };
}

async function executeReaudit({ receipt, candles, selectedReport, snapshotDir, createSnapshot = snapshotService.createSnapshot,
  assertExecutable = snapshotService.assertSnapshotExecutable, readDataset = snapshotService.readDataset,
  simulate = runner.runSymbolCustomBacktestSimulation, beforeSimulation = () => {} }) {
  const request = buildSnapshotRequest(receipt, candles);
  const snapshot = await createSnapshot(request, { storeDir: snapshotDir });
  if (snapshot.validity?.valid !== true) return { verdict: 'STOP_STRICT_DATA_QUALITY', snapshot, simulationsRun: 0 };
  if (!Array.isArray(snapshot.datasets) || snapshot.datasets.length !== 3
      || snapshot.datasets.some((dataset) => dataset.quality?.calendar?.verified !== true)) {
    return { verdict: 'STOP_UNVERIFIED_FEED_CALENDAR', snapshot, simulationsRun: 0 };
  }
  const verification = await assertExecutable(snapshot.snapshotId, { storeDir: snapshotDir });
  const verified = await readDataset(snapshot.snapshotId, 'entry', { storeDir: snapshotDir });
  if (!verified || verified.candles.length !== candles.length) fail('VERIFIED_SNAPSHOT_COUNT_MISMATCH');
  const record = {
    _id: RESEARCH_ID, symbol: 'XAUUSD', symbolCustomName: 'XAUUSD_EMA50_PULLBACK_TREND_V1',
    logicName: 'XAUUSD_EMA50_PULLBACK_TREND_V1', status: 'draft',
    paperEnabled: false, liveEnabled: false, allowLive: false, isPrimaryLive: false,
    timeframes: { setupTimeframe: '30m', entryTimeframe: '30m', higherTimeframe: '30m' },
    parameters: clone(selectedReport.parameters), riskConfig: clone(selectedReport.riskConfig),
  };
  const results = {};
  for (const [name, costModel] of Object.entries(SCENARIOS)) {
    beforeSimulation();
    const scenarioCandles = verified.candles.map((row) => ({ ...row, spreadPrice: costModel.spread }));
    const result = await simulate({ symbolCustom: record, logic: new Logic(), logicName: record.logicName,
      candles: { entry: scenarioCandles, setup: scenarioCandles, higher: scenarioCandles },
      parameters: clone(record.parameters), initialBalance: 500, costModel: clone(costModel),
      options: { executionMode: 'strategy_only', tradeStartTime: TRADE_RANGE.from, tradeEndTime: TRADE_RANGE.to,
        collectSignalReceipts: true, signalReceiptStartTime: TRADE_RANGE.from, signalReceiptEndTime: TRADE_RANGE.to } });
    if (result.status !== 'completed' || !Array.isArray(result.trades) || !Array.isArray(result.equityCurve)) fail('SIMULATION_INCOMPLETE');
    const monthly = Array.from({ length: 12 }, (_, index) => ({ id: `2025-${String(index + 1).padStart(2, '0')}`,
      from: new Date(Date.UTC(2025, index, 1)).toISOString(), to: new Date(Date.UTC(2025, index + 1, 1)).toISOString() }));
    results[name] = { costModel, summary: summarizeTrades(result.trades), equity: summarizeEquity(result.equityCurve),
      partitions: PARTITIONS.map((range) => periodView(result, range)), monthly: monthly.map((range) => periodView(result, range)),
      directions: Object.fromEntries(['BUY', 'SELL'].map((side) => [side, summarizeTrades(result.trades.filter((trade) => trade.side === side || trade.type === side))])),
      runnerSummary: result.summary, finalBalance: result.finalBalance, warnings: result.summary?.warnings || [],
      trades: result.trades, equityCurve: result.equityCurve, signalReceipts: result.signalReceipts || [] };
  }
  beforeSimulation();
  const signalComparison = multisetComparison(results.baseline.signalReceipts, results.stress.signalReceipts);
  const tradeComparison = multisetComparison(results.baseline.trades, results.stress.trades);
  const stopReasons = [];
  if (results.baseline.summary.trades < 500) stopReasons.push('DEFAULT_500_TRADE_SUPPORT_NOT_MET');
  for (const [name, result] of Object.entries(results)) {
    if (result.partitions.some((view) => view.byExitTime.netPnl <= 0)) stopReasons.push(`${name}:NONPOSITIVE_PARTITION`);
    if (result.summary.topFivePercentOfWinnersRemovedNetPnl <= 0) stopReasons.push(`${name}:TOP_FIVE_PERCENT_REMOVAL_FAILED`);
    if ((result.summary.maxPlannedToRequestedRiskRatio ?? Infinity) > 1.05) stopReasons.push(`${name}:MINIMUM_LOT_RISK_INFLATION`);
  }
  if (!signalComparison.equal || !tradeComparison.equal) stopReasons.push('COST_STRESS_SIGNAL_OR_EXECUTED_ENTRY_SET_CHANGED');
  stopReasons.push('HISTORICAL_FINANCING_AND_BROKER_COSTS_UNATTESTED', 'REUSED_2025_NOT_UNTOUCHED_OOS', 'INHERITED_SELECTION_TRIAL_DEBT_INCOMPLETE');
  return { verdict: 'NO_ACCEPTED_EDGE', simulationsRun: 2, snapshot, verification, results, signalComparison, tradeComparison, stopReasons,
    valuation: { mode: 'STATIC_INSTRUMENT_ASSUMPTION', historicalApplicability: 'UNATTESTED', instrument: getInstrument('XAUUSD') },
    limitations: ['Views of one continuous run are not independent validation.', 'Financing-before results; zero fee is an assumption, not a tariff.',
      'UTC-midnight lot exposure is a capacity proxy, not broker rollover/swap.', 'End-of-data liquidation uses the last 2025 observation only.',
      'Current acquisition specs do not attest historical specifications.'], promotionEligible: false };
}

function parseArgs(args) {
  const values = {};
  for (let index = 0; index < args.length; index += 2) {
    if (!['--receipt', '--receipt-sha256', '--output', '--snapshot-dir'].includes(args[index]) || !args[index + 1]) fail('ARGUMENTS_INVALID');
    if (values[args[index]]) fail('DUPLICATE_ARGUMENT'); values[args[index]] = args[index + 1];
  }
  if (Object.keys(values).length !== 4 || !/^[a-f0-9]{64}$/.test(values['--receipt-sha256'])) fail('FOUR_EXPLICIT_ARGUMENTS_REQUIRED');
  return values;
}

function requireWithin(child, parent) {
  const relative = path.relative(path.resolve(parent), path.resolve(child));
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) fail('PATH_OUTSIDE_FROZEN_DIRECTORY');
}

async function main(args = process.argv.slice(2)) {
  const options = parseArgs(args);
  verifyFrozenFiles();
  const receiptPath = path.resolve(options['--receipt']);
  const outputPath = path.resolve(options['--output']);
  const snapshotDir = path.resolve(options['--snapshot-dir']);
  requireWithin(receiptPath, CAPTURE_ROOT); requireWithin(snapshotDir, CAPTURE_ROOT);
  if (fs.existsSync(snapshotDir) || fs.existsSync(outputPath)) fail('OUTPUT_OR_SNAPSHOT_ALREADY_EXISTS');
  const receiptBytes = fs.readFileSync(receiptPath);
  if (digest(receiptBytes) !== options['--receipt-sha256']) fail('CAPTURE_RECEIPT_HASH_MISMATCH');
  const acquisition = JSON.parse(receiptBytes);
  if (acquisition.accepted !== true || acquisition.quality?.valid !== true) {
    const failure = { researchId: RESEARCH_ID, generatedAt: new Date().toISOString(), verdict: 'STOP_ACQUISITION_QUALITY',
      sourceReceiptSha256: digest(receiptBytes), acquisition, simulationsRun: 0, promotionEligible: false };
    fs.writeFileSync(outputPath, `${JSON.stringify(failure, null, 2)}\n`, { flag: 'wx' });
    process.stdout.write(`${JSON.stringify({ outputPath, verdict: failure.verdict, simulationsRun: 0 })}\n`);
    return failure;
  }
  const rawPath = path.resolve(acquisition.raw?.path || ''); requireWithin(rawPath, CAPTURE_ROOT);
  const rawBytes = fs.readFileSync(rawPath);
  if (rawBytes.length > 8388608 || digest(rawBytes) !== acquisition.raw.sha256 || rawBytes.length !== acquisition.raw.bytes) fail('CAPTURE_RAW_HASH_OR_SIZE_MISMATCH');
  const { receipt, candles } = adaptCapture(acquisition, JSON.parse(rawBytes));
  const selectedReport = JSON.parse(fs.readFileSync(path.join(ROOT, 'reports/xauusd-ema50-current-config-exact-backtest-2026-06-19.json'), 'utf8'));
  const sourceHashes = codeReceipt();
  const intent = { researchId: RESEARCH_ID, createdAt: new Date().toISOString(), receiptPath,
    receiptSha256: digest(receiptBytes), inputSha256: digest(rawBytes), frozenFiles: FROZEN_FILES, sourceHashes,
    parameters: selectedReport.parameters, riskConfig: selectedReport.riskConfig, scenarios: SCENARIOS,
    snapshotDir, inputRange: INPUT_RANGE, tradeRange: TRADE_RANGE, outcomeBudget: 2 };
  const intentPath = outputPath.replace(/\.json$/i, '') + '-run-intent.json';
  fs.writeFileSync(intentPath, `${JSON.stringify(intent, null, 2)}\n`, { flag: 'wx' });
  let result;
  try {
    result = await executeReaudit({ receipt, candles, selectedReport, snapshotDir,
      beforeSimulation: () => { verifyFrozenFiles(); assertNoCodeDrift(sourceHashes); } });
  } catch (error) {
    result = { verdict: 'STOP_EXECUTION_OR_IDENTITY_FAILURE', error: error.message,
      verification: error.verification || null, simulationsRun: 'not_certified', promotionEligible: false,
      warning: 'Do not rerun this identity or replace its run intent after an outcome may have been exposed.' };
  }
  const report = { schemaVersion: 1, researchId: RESEARCH_ID, generatedAt: new Date().toISOString(),
    intentPath, intentSha256: digest(fs.readFileSync(intentPath)), sourceReceiptSha256: digest(receiptBytes),
    currentCaptureSpecsDiagnosticOnly: acquisition.symbolContract || null, ...result };
  fs.writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
  process.stdout.write(`${JSON.stringify({ outputPath, sha256: digest(fs.readFileSync(outputPath)), verdict: report.verdict, simulationsRun: report.simulationsRun })}\n`);
  return report;
}

if (require.main === module) main().catch((error) => { process.stderr.write(`${error.stack}\n`); process.exitCode = 1; });
module.exports = { INPUT_RANGE, TRADE_RANGE, PARTITIONS, SCENARIOS, FROZEN_FILES, adaptCapture, validateCapture, buildSnapshotRequest,
  summarizeTrades, summarizeEquity, periodView, multisetComparison, executeReaudit, parseArgs, main };
