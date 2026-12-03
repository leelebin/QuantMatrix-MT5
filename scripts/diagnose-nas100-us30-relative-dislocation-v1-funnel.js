const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const historicalCandleStore = require('../src/services/historicalCandleStore');
const backtestDataQualityService = require('../src/services/backtestDataQualityService');

const RESEARCH_ID = 'NAS100_US30_RELATIVE_DISLOCATION_V1';
const TRADE_SYMBOL = 'NAS100';
const REFERENCE_SYMBOL = 'US30';
const TIMEFRAME = '5m';
const TIMEFRAME_MS = 5 * 60 * 1000;
const DATA_FROM = '2024-07-09T00:00:00.000Z';
const HOLDOUT_FROM = '2026-02-27T00:00:00.000Z';
const DATA_TO = '2026-07-18T00:00:00.000Z';
const DEFAULT_OUTPUT_PATH = path.resolve(
  __dirname,
  '..',
  'reports',
  'nas100-us30-relative-dislocation-v1-phase-a-diagnostic-20260726.json',
);
const DEFAULT_JOINT_SNAPSHOT_MANIFEST = path.resolve(
  __dirname,
  '..',
  'reports',
  '_nas100-us30-relative-dislocation-v1-joint-snapshot',
  'manifest.json',
);
const RUNNER_PATH = path.resolve(
  __dirname,
  '..',
  'src',
  'services',
  'symbolCustomBacktestRunnerService.js',
);

const SPLITS = Object.freeze({
  betaWarmup: Object.freeze({
    from: DATA_FROM,
    to: '2024-10-01T00:00:00.000Z',
    requiredCompleteDays: 60,
  }),
  design: Object.freeze({
    from: '2024-10-01T00:00:00.000Z',
    to: '2025-04-11T00:00:00.000Z',
    requiredConfirmedEvents: 120,
  }),
  validation1: Object.freeze({
    from: '2025-04-11T00:00:00.000Z',
    to: '2025-07-28T00:00:00.000Z',
    requiredConfirmedEvents: 50,
  }),
  validation2: Object.freeze({
    from: '2025-07-28T00:00:00.000Z',
    to: '2025-11-10T00:00:00.000Z',
    requiredConfirmedEvents: 50,
  }),
  validation3: Object.freeze({
    from: '2025-11-10T00:00:00.000Z',
    to: HOLDOUT_FROM,
    requiredConfirmedEvents: 50,
  }),
  finalHoldout: Object.freeze({
    from: HOLDOUT_FROM,
    to: DATA_TO,
    requiredConfirmedEvents: 50,
  }),
});

const REQUIRED_SUPPORT = Object.freeze({
  completePreHoldoutDays: 800,
  confirmedIndependentEvents: 300,
  longEvents: 75,
  shortEvents: 75,
  exactJointCoveragePct: 99.5,
  costExecutablePct: 90,
});

const BANNED_OUTCOME_KEYS = Object.freeze([
  'futureReturn',
  'pnl',
  'profit',
  'profitFactor',
  'expectancy',
  'winRate',
  'mfe',
  'mae',
  'exitPrice',
  'futureHigh',
  'futureLow',
  'netR',
  'maxDrawdown',
]);

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function hashFileIfExists(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  return sha256(fs.readFileSync(filePath));
}

function toEpoch(value) {
  const epoch = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(epoch) ? epoch : null;
}

function toIso(value) {
  const epoch = toEpoch(value);
  return epoch == null ? null : new Date(epoch).toISOString();
}

function stableSeriesHash(candles = []) {
  const hash = crypto.createHash('sha256');
  candles.forEach((candle) => {
    hash.update(JSON.stringify([
      toIso(candle.time ?? candle.timestamp ?? candle.date ?? candle.datetime),
      Number(candle.open),
      Number(candle.high),
      Number(candle.low),
      Number(candle.close),
      Number(candle.tickVolume ?? candle.tick_volume ?? candle.volume ?? 0),
      candle.spread == null ? null : Number(candle.spread),
      candle.spreadPrice == null ? null : Number(candle.spreadPrice),
    ]));
    hash.update('\n');
  });
  return hash.digest('hex');
}

function inspectNormalizedSeries(candles = []) {
  const seen = new Set();
  let duplicateCount = 0;
  let outOfOrderCount = 0;
  let invalidOhlcCount = 0;
  let offGridCount = 0;
  let previousEpoch = null;

  candles.forEach((candle) => {
    const epoch = toEpoch(candle && (candle.time ?? candle.timestamp ?? candle.date ?? candle.datetime));
    const open = Number(candle?.open);
    const high = Number(candle?.high);
    const low = Number(candle?.low);
    const close = Number(candle?.close);
    if (epoch == null) {
      invalidOhlcCount += 1;
      return;
    }
    if (seen.has(epoch)) duplicateCount += 1;
    seen.add(epoch);
    if (previousEpoch != null && epoch < previousEpoch) outOfOrderCount += 1;
    previousEpoch = epoch;
    if (epoch % TIMEFRAME_MS !== 0) offGridCount += 1;
    if (![open, high, low, close].every(Number.isFinite)
      || high < low
      || high < Math.max(open, close)
      || low > Math.min(open, close)) {
      invalidOhlcCount += 1;
    }
  });

  return {
    count: candles.length,
    first: toIso(candles[0]?.time),
    last: toIso(candles.at(-1)?.time),
    duplicateCount,
    outOfOrderCount,
    invalidOhlcCount,
    offGridCount,
    normalizedStoreViewOnly: true,
  };
}

function summarizeExactJoin(leftCandles = [], rightCandles = []) {
  const leftTimes = leftCandles
    .map((candle) => toEpoch(candle?.time))
    .filter(Number.isFinite);
  const rightTimes = rightCandles
    .map((candle) => toEpoch(candle?.time))
    .filter(Number.isFinite);
  let leftIndex = 0;
  let rightIndex = 0;
  let exactCount = 0;
  let onlyLeft = 0;
  let onlyRight = 0;
  let firstExact = null;
  let lastExact = null;

  while (leftIndex < leftTimes.length && rightIndex < rightTimes.length) {
    const left = leftTimes[leftIndex];
    const right = rightTimes[rightIndex];
    if (left === right) {
      exactCount += 1;
      if (firstExact == null) firstExact = left;
      lastExact = left;
      leftIndex += 1;
      rightIndex += 1;
    } else if (left < right) {
      onlyLeft += 1;
      leftIndex += 1;
    } else {
      onlyRight += 1;
      rightIndex += 1;
    }
  }
  onlyLeft += leftTimes.length - leftIndex;
  onlyRight += rightTimes.length - rightIndex;
  const smallerSeriesCount = Math.min(leftTimes.length, rightTimes.length);
  return {
    exactCount,
    onlyTradeSymbol: onlyLeft,
    onlyReferenceSymbol: onlyRight,
    firstExact: firstExact == null ? null : new Date(firstExact).toISOString(),
    lastExact: lastExact == null ? null : new Date(lastExact).toISOString(),
    exactPctOfSmallerSeries: smallerSeriesCount > 0
      ? Number(((exactCount / smallerSeriesCount) * 100).toFixed(6))
      : 0,
    alignment: 'exact_timestamp_only_no_forward_fill_no_nearest_neighbor',
  };
}

function countWeekdays(from, to) {
  const fromEpoch = toEpoch(from);
  const toEpochValue = toEpoch(to);
  if (fromEpoch == null || toEpochValue == null || toEpochValue <= fromEpoch) return 0;
  let count = 0;
  for (let cursor = fromEpoch; cursor < toEpochValue; cursor += 24 * 60 * 60 * 1000) {
    const weekday = new Date(cursor).getUTCDay();
    if (weekday !== 0 && weekday !== 6) count += 1;
  }
  return count;
}

function optimisticIndependentDayCeiling(from = DATA_FROM, to = HOLDOUT_FROM, warmupDays = 60) {
  return Math.max(0, countWeekdays(from, to) - Math.max(0, Number(warmupDays) || 0));
}

function median(values = []) {
  if (!values.length) return null;
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[middle - 1] + sorted[middle]) / 2
    : sorted[middle];
}

function topClockVolumeLabels(candles = [], options = {}) {
  const minimumSamples = Math.max(1, Number(options.minimumSamples || 50));
  const fromMinute = Number.isFinite(Number(options.fromMinute)) ? Number(options.fromMinute) : 12 * 60;
  const toMinute = Number.isFinite(Number(options.toMinute)) ? Number(options.toMinute) : 19 * 60;
  const limit = Math.max(1, Number(options.limit || 8));
  const byMinute = new Map();

  candles.forEach((candle) => {
    const epoch = toEpoch(candle?.time);
    const volume = Number(candle?.tickVolume ?? candle?.tick_volume ?? candle?.volume);
    if (epoch == null || !Number.isFinite(volume) || volume < 0) return;
    const date = new Date(epoch);
    const weekday = date.getUTCDay();
    const minuteOfDay = date.getUTCHours() * 60 + date.getUTCMinutes();
    if (weekday === 0 || weekday === 6 || minuteOfDay < fromMinute || minuteOfDay >= toMinute) return;
    if (!byMinute.has(minuteOfDay)) byMinute.set(minuteOfDay, []);
    byMinute.get(minuteOfDay).push(volume);
  });

  return Array.from(byMinute.entries())
    .filter(([, values]) => values.length >= minimumSamples)
    .map(([minuteOfDay, values]) => ({
      cacheLabel: `${String(Math.floor(minuteOfDay / 60)).padStart(2, '0')}:${String(minuteOfDay % 60).padStart(2, '0')}Z`,
      samples: values.length,
      medianTickVolume: Number(median(values).toFixed(6)),
      meanTickVolume: Number((values.reduce((total, value) => total + value, 0) / values.length).toFixed(6)),
    }))
    .sort((left, right) => (
      right.meanTickVolume - left.meanTickVolume
      || right.medianTickVolume - left.medianTickVolume
    ))
    .slice(0, limit);
}

function manifestPreservesSourceEpoch(manifest = {}) {
  const contract = manifest.timeContract || manifest.sourceTimeContract || null;
  const chunks = Object.values(manifest.chunks || {});
  return Boolean(
    contract
    && contract.version === 'canonical_epoch_utc_v2'
    && contract.sourceEpochPreserved === true
    && chunks.length > 0
    && chunks.every((chunk) => (
      typeof chunk.sourceEpochSha256 === 'string'
      && chunk.sourceEpochSha256.length === 64
    )),
  );
}

function runnerSupportsReferenceSeries(source = '') {
  const normalized = String(source || '');
  return /\breferenceSeries\b/.test(normalized)
    && /\breferenceSymbol\b/.test(normalized)
    && /\breferenceTimeframe\b/.test(normalized);
}

function verifyJointSnapshotManifest(manifest = null) {
  if (!manifest || manifest.sealed !== true || manifest.readOnly !== true) return false;
  const datasets = Array.isArray(manifest.datasets) ? manifest.datasets : [];
  const trade = datasets.find((dataset) => (
    dataset.role === 'nas100_entry'
    && dataset.symbol === TRADE_SYMBOL
    && dataset.timeframe === TIMEFRAME
  ));
  const reference = datasets.find((dataset) => (
    dataset.role === 'us30_reference'
    && dataset.symbol === REFERENCE_SYMBOL
    && dataset.timeframe === TIMEFRAME
  ));
  return Boolean(
    trade?.sha256
    && reference?.sha256
    && manifest.holdoutFrom === HOLDOUT_FROM
    && manifest.finalHoldoutBodyUnopened === true,
  );
}

function summarizeQuality(report = {}) {
  return {
    version: report.version || null,
    status: report.status || null,
    valid: report.valid === true,
    promotionEligible: report.promotionEligible === true,
    candleCount: Number(report.candleCount || 0),
    errorCodes: (report.errors || []).map((error) => error.code),
    warningCodes: (report.warnings || []).map((warning) => warning.code),
    abnormalInternalGapCount: (report.abnormalGaps || []).length,
    calendarExceptionGapCount: (report.calendarExceptionGaps || []).length,
    scheduleRegimeGapCount: (report.scheduleRegimeGaps || []).length,
    unrecoverableTinyFeedGapCount: (report.unrecoverableTinyFeedGaps || []).length,
    timeContract: report.timeContract || null,
  };
}

function assertNoOutcomeFields(value, trail = '$') {
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertNoOutcomeFields(item, `${trail}[${index}]`));
    return true;
  }
  if (!value || typeof value !== 'object') return true;
  Object.entries(value).forEach(([key, item]) => {
    if (BANNED_OUTCOME_KEYS.some((banned) => banned.toLowerCase() === key.toLowerCase())) {
      throw new Error(`Phase A report contains forbidden outcome field at ${trail}.${key}`);
    }
    assertNoOutcomeFields(item, `${trail}.${key}`);
  });
  return true;
}

function evaluateGate(input = {}) {
  const checks = {
    exactJointCoverageAtLeast995Pct:
      Number(input.join?.exactPctOfSmallerSeries || 0) >= REQUIRED_SUPPORT.exactJointCoveragePct,
    tradeSeriesStrictPromotionEligible: input.tradeQuality?.promotionEligible === true,
    referenceSeriesStrictPromotionEligible: input.referenceQuality?.promotionEligible === true,
    sourceEpochProvenanceVerified: input.sourceEpochProvenanceVerified === true,
    brokerTimeToUtcToNewYorkMappingVerified: input.brokerTimeMappingVerified === true,
    sealedAtomicJointSnapshotExists: input.jointSnapshotVerified === true,
    finalHoldoutBodyUnopened: input.finalHoldoutBodyUnopened === true,
    crossSymbolReferenceRunnerContractExists: input.referenceRunnerAvailable === true,
    brokerNativeCostAndRiskContractVerified: input.brokerCostRiskVerified === true,
    completePreHoldoutDayCeilingAtLeast800:
      Number(input.optimisticIndependentDayCeiling || 0) >= REQUIRED_SUPPORT.completePreHoldoutDays,
    noOutcomeFieldsRead: input.noOutcomeFieldsRead === true,
  };
  const blockers = Object.entries(checks)
    .filter(([, passed]) => !passed)
    .map(([name]) => name);
  return {
    decision: blockers.length === 0 ? 'IMPLEMENT_RESEARCH_ONLY' : 'NO_CODE_REJECT',
    checks,
    blockers,
    failedClosedBeforeSignalOrOutcomeConstruction: blockers.length > 0,
  };
}

function parseArgs(argv = []) {
  const result = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--from') result.from = argv[++index];
    else if (arg === '--holdout-from') result.holdoutFrom = argv[++index];
    else if (arg === '--output') result.outputPath = path.resolve(argv[++index]);
    else if (arg === '--joint-snapshot-manifest') {
      result.jointSnapshotManifestPath = path.resolve(argv[++index]);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return result;
}

async function runDiagnostic(options = {}) {
  const from = toIso(options.from || DATA_FROM);
  const holdoutFrom = toIso(options.holdoutFrom || HOLDOUT_FROM);
  if (!from || !holdoutFrom || toEpoch(holdoutFrom) <= toEpoch(from)) {
    throw new Error('A valid pre-holdout range is required');
  }

  const loadWindow = options.loadWindow || ((request) => historicalCandleStore.getWindow(request));
  const [tradeWindow, referenceWindow] = await Promise.all([
    loadWindow({ symbol: TRADE_SYMBOL, timeframe: TIMEFRAME, from, to: holdoutFrom }),
    loadWindow({ symbol: REFERENCE_SYMBOL, timeframe: TIMEFRAME, from, to: holdoutFrom }),
  ]);
  const tradeCandles = Array.isArray(tradeWindow?.candles) ? tradeWindow.candles : [];
  const referenceCandles = Array.isArray(referenceWindow?.candles) ? referenceWindow.candles : [];

  const tradeQualityRaw = backtestDataQualityService.inspectCandles({
    candles: tradeCandles,
    symbol: TRADE_SYMBOL,
    timeframe: TIMEFRAME,
    requestedRange: { from, to: holdoutFrom },
    diagnostics: { missingRanges: tradeWindow?.coverage?.missingRanges || [] },
    dataPolicy: backtestDataQualityService.DATA_POLICY_STRICT,
  });
  const referenceQualityRaw = backtestDataQualityService.inspectCandles({
    candles: referenceCandles,
    symbol: REFERENCE_SYMBOL,
    timeframe: TIMEFRAME,
    requestedRange: { from, to: holdoutFrom },
    diagnostics: { missingRanges: referenceWindow?.coverage?.missingRanges || [] },
    dataPolicy: backtestDataQualityService.DATA_POLICY_STRICT,
  });
  const tradeQuality = summarizeQuality(tradeQualityRaw);
  const referenceQuality = summarizeQuality(referenceQualityRaw);
  const join = summarizeExactJoin(tradeCandles, referenceCandles);

  const tradeManifest = tradeWindow?.coverage?.manifest || {};
  const referenceManifest = referenceWindow?.coverage?.manifest || {};
  const sourceEpochProvenanceVerified = manifestPreservesSourceEpoch(tradeManifest)
    && manifestPreservesSourceEpoch(referenceManifest);
  const jointSnapshotManifestPath = options.jointSnapshotManifestPath
    || DEFAULT_JOINT_SNAPSHOT_MANIFEST;
  let jointSnapshotManifest = null;
  if (fs.existsSync(jointSnapshotManifestPath)) {
    jointSnapshotManifest = JSON.parse(fs.readFileSync(jointSnapshotManifestPath, 'utf8'));
  }
  const jointSnapshotVerified = verifyJointSnapshotManifest(jointSnapshotManifest);
  const runnerSource = options.runnerSource == null
    ? fs.readFileSync(RUNNER_PATH, 'utf8')
    : String(options.runnerSource);
  const referenceRunnerAvailable = runnerSupportsReferenceSeries(runnerSource);
  const dayCeiling = optimisticIndependentDayCeiling(from, holdoutFrom, 60);

  const gate = evaluateGate({
    join,
    tradeQuality,
    referenceQuality,
    sourceEpochProvenanceVerified,
    brokerTimeMappingVerified: options.brokerTimeMappingVerified === true,
    jointSnapshotVerified,
    finalHoldoutBodyUnopened: jointSnapshotVerified,
    referenceRunnerAvailable,
    brokerCostRiskVerified: options.brokerCostRiskVerified === true,
    optimisticIndependentDayCeiling: dayCeiling,
    noOutcomeFieldsRead: true,
  });

  const report = {
    generatedAt: new Date().toISOString(),
    researchId: RESEARCH_ID,
    phase: 'A_NO_FUTURE_OUTCOMES',
    status: gate.decision,
    frozenIdentity: {
      tradeSymbol: TRADE_SYMBOL,
      referenceSymbol: REFERENCE_SYMBOL,
      timeframe: TIMEFRAME,
      intendedTimezone: 'America/New_York',
      mechanism: 'NAS100 relative to US30 residual convergence after a same-shock dislocation',
      nullHypothesis: 'US30 adds no information beyond matched NAS100-only and shifted-reference controls',
      rawAnchor: '10:00-11:15 America/New_York on fully closed M5 bars',
      training: 'prior 60 complete eligible trading days at the same local clock only',
      model: 'rNAS = alpha(clock) + beta(clock) * rUS30 + residual',
      scale: 'prior residual median and 1.4826 * MAD',
      trigger: 'first daily crossing from abs(z) < 1.5 to abs(z) >= 1.5',
      confirmation: 'two closed M5 residual-convergence bars plus movement toward session VWAP',
      direction: 'positive residual short NAS100; negative residual long NAS100',
      entry: 'next NAS100 M5 open after confirmation',
      stop: '1.2 * NAS100 M5 ATR14 known at decision close',
      target: '1.25R',
      maximumHold: '90 minutes or 13:00 America/New_York, whichever occurs first',
      dailyCap: 1,
      researchRiskPct: 0.10,
    },
    frozenCandidateBudgetAfterPhaseAPass: {
      total: 8,
      zEntry: [1.5, 2.0],
      confirmationBars: [1, 2],
      targetR: [1.0, 1.25],
      fixedStopAtr: 1.2,
      prohibitedRescueDimensions: ['weekday', 'hour bucket', 'side whitelist', 'regime whitelist', 'news whitelist'],
    },
    pointInTimeContract: {
      loadedRange: { from, toExclusive: holdoutFrom },
      finalHoldout: SPLITS.finalHoldout,
      finalHoldoutBodyReadByThisDiagnostic: false,
      exactTimestampJoinOnly: true,
      forwardFill: false,
      nearestNeighborJoin: false,
      currentDayModelFit: false,
      sourceEpochProvenanceVerified,
      brokerTimeMappingVerified: options.brokerTimeMappingVerified === true,
    },
    splits: SPLITS,
    requiredSupport: REQUIRED_SUPPORT,
    dataIdentity: {
      tradeSymbol: {
        normalizedSeries: inspectNormalizedSeries(tradeCandles),
        seriesSha256: stableSeriesHash(tradeCandles),
        manifestPath: historicalCandleStore.getManifestPath(TRADE_SYMBOL, TIMEFRAME),
        manifestSha256: hashFileIfExists(
          historicalCandleStore.getManifestPath(TRADE_SYMBOL, TIMEFRAME),
        ),
        manifestPreservesSourceEpoch: manifestPreservesSourceEpoch(tradeManifest),
      },
      referenceSymbol: {
        normalizedSeries: inspectNormalizedSeries(referenceCandles),
        seriesSha256: stableSeriesHash(referenceCandles),
        manifestPath: historicalCandleStore.getManifestPath(REFERENCE_SYMBOL, TIMEFRAME),
        manifestSha256: hashFileIfExists(
          historicalCandleStore.getManifestPath(REFERENCE_SYMBOL, TIMEFRAME),
        ),
        manifestPreservesSourceEpoch: manifestPreservesSourceEpoch(referenceManifest),
      },
      exactJoin: join,
      jointSnapshotManifestPath,
      jointSnapshotManifestSha256: hashFileIfExists(jointSnapshotManifestPath),
      jointSnapshotVerified,
    },
    dataQuality: {
      tradeSymbol: tradeQuality,
      referenceSymbol: referenceQuality,
      declaredServiceTimeContract: backtestDataQualityService.TIME_CONTRACT,
      persistedSourceEpochEvidence: sourceEpochProvenanceVerified,
      cacheClockVolumeDiagnosticOnly: {
        tradeSymbolTopLabels: topClockVolumeLabels(tradeCandles),
        referenceSymbolTopLabels: topClockVolumeLabels(referenceCandles),
        interpretation: 'Cache labels are not accepted as canonical UTC without persisted source-epoch and broker-time mapping evidence.',
      },
    },
    infrastructure: {
      runnerPath: RUNNER_PATH,
      runnerSha256: sha256(runnerSource),
      referenceSeriesRoleAvailable: referenceRunnerAvailable,
      forbiddenShortcut: 'Do not place US30 candles in NAS100 setup, entry, or higher roles.',
      paperLiveScope: 'No logic registration, defaults, persistence, allowlist, paper, or live changes permitted.',
    },
    signalFunnel: {
      rawTradeCandles: tradeCandles.length,
      rawReferenceCandles: referenceCandles.length,
      exactTimestampPairs: join.exactCount,
      optimisticIndependentDayCeilingAfter60DayWarmup: dayCeiling,
      localSessionMapping: 'NOT_EVALUATED_TIME_PROVENANCE_GATE_FAILED',
      rollingBetaAndResidual: 'NOT_EVALUATED_TIME_PROVENANCE_GATE_FAILED',
      zCrossingEvents: 'NOT_EVALUATED_TIME_PROVENANCE_GATE_FAILED',
      confirmedEvents: 'NOT_EVALUATED_TIME_PROVENANCE_GATE_FAILED',
      costExecutableEvents: 'NOT_EVALUATED_BROKER_CONTRACT_MISSING',
      outcomePath: 'NOT_READ',
    },
    gate,
    outcomeFieldsPresent: false,
    conclusion: gate.decision === 'IMPLEMENT_RESEARCH_ONLY'
      ? 'Phase A passed. A disabled, unregistered research adapter may be implemented within the frozen eight-candidate budget.'
      : 'Phase A failed before signal and outcome construction. Do not create the strategy class, run P/L replay, tune parameters, register defaults, persist a record, or alter paper/live state. This is an evidence and executability rejection, not proof of negative edge.',
  };
  assertNoOutcomeFields(report);
  return report;
}

function writeOnce(filePath, payload) {
  const body = `${JSON.stringify(payload, null, 2)}\n`;
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, body, { flag: 'wx' });
  return sha256(body);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const outputPath = args.outputPath || DEFAULT_OUTPUT_PATH;
  if (fs.existsSync(outputPath)) {
    throw new Error(`Diagnostic output already exists and will not be overwritten: ${outputPath}`);
  }
  const report = await runDiagnostic(args);
  const reportSha256 = writeOnce(outputPath, report);
  console.log(JSON.stringify({
    researchId: report.researchId,
    phase: report.phase,
    status: report.status,
    outputPath,
    reportSha256,
    exactJoin: report.dataIdentity.exactJoin,
    dayCeiling: report.signalFunnel.optimisticIndependentDayCeilingAfter60DayWarmup,
    blockers: report.gate.blockers,
  }, null, 2));
  if (report.status !== 'IMPLEMENT_RESEARCH_ONLY') process.exitCode = 2;
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}

module.exports = {
  BANNED_OUTCOME_KEYS,
  DATA_FROM,
  DATA_TO,
  HOLDOUT_FROM,
  RESEARCH_ID,
  REQUIRED_SUPPORT,
  SPLITS,
  assertNoOutcomeFields,
  countWeekdays,
  evaluateGate,
  inspectNormalizedSeries,
  manifestPreservesSourceEpoch,
  optimisticIndependentDayCeiling,
  parseArgs,
  runDiagnostic,
  runnerSupportsReferenceSeries,
  stableSeriesHash,
  summarizeExactJoin,
  summarizeQuality,
  topClockVolumeLabels,
  verifyJointSnapshotManifest,
  writeOnce,
};
