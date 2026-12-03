'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const RESEARCH_ID =
  'XBRUSD_XTIUSD_BENCHMARK_SPREAD_DISLOCATION_EXPLORATORY_20260727';
const XBR_SYMBOL = 'XBRUSD';
const XTI_SYMBOL = 'XTIUSD';
const TIMEFRAME = '5m';
const TIMEFRAME_MS = 5 * 60 * 1000;
const DATA_FROM = '2025-08-01T00:00:00.000Z';
const PRE_HOLDOUT_TO = '2026-04-01T00:00:00.000Z';
const SEALED_HOLDOUT_FROM = PRE_HOLDOUT_TO;
const CACHE_STORE_DIR = path.resolve(
  __dirname,
  '..',
  'data',
  'trading',
  'historical_candles',
);
const TEST_PATH = path.resolve(
  __dirname,
  '..',
  'tests',
  'explore-xbrusd-xtiusd-benchmark-spread-dislocation.test.js',
);
const DEFAULT_OUTPUT_PATH = path.resolve(
  __dirname,
  '..',
  'reports',
  'xbrusd-xtiusd-benchmark-spread-dislocation-exploratory-20260727-phase-a-b.json',
);

const PHASE_A_GATES = Object.freeze({
  minimumExactPairs: 40000,
  minimumJoinCoveragePerLeg: 0.95,
  minimumCalendarMonths: 8,
  minimumZeroLagCorrelation: 0.60,
  minimumZeroLagAdvantage: 0.10,
  minimumZeroLagBestMonthShare: 0.80,
});

const BASE_SIGNAL_PARAMETERS = Object.freeze({
  windowPairs: 1440,
  zThreshold: 2.0,
  minimumShrinkFraction: 0.20,
  cooldownBars: 72,
});

const SIGNAL_PERTURBATIONS = Object.freeze([
  Object.freeze({
    id: 'window_pairs_1008',
    changedField: 'windowPairs',
    parameters: Object.freeze({ windowPairs: 1008 }),
  }),
  Object.freeze({
    id: 'window_pairs_2016',
    changedField: 'windowPairs',
    parameters: Object.freeze({ windowPairs: 2016 }),
  }),
  Object.freeze({
    id: 'z_threshold_1_8',
    changedField: 'zThreshold',
    parameters: Object.freeze({ zThreshold: 1.8 }),
  }),
  Object.freeze({
    id: 'z_threshold_2_2',
    changedField: 'zThreshold',
    parameters: Object.freeze({ zThreshold: 2.2 }),
  }),
  Object.freeze({
    id: 'minimum_shrink_0_10',
    changedField: 'minimumShrinkFraction',
    parameters: Object.freeze({ minimumShrinkFraction: 0.10 }),
  }),
  Object.freeze({
    id: 'minimum_shrink_0_30',
    changedField: 'minimumShrinkFraction',
    parameters: Object.freeze({ minimumShrinkFraction: 0.30 }),
  }),
]);

const PHASE_B_GATES = Object.freeze({
  minimumIndependentEvents: 150,
  minimumEventsPerDirection: 50,
  minimumEventMonths: 7,
  maximumSingleMonthShare: 0.20,
  maximumTopThreeMonthShare: 0.50,
  minimumPerturbationCountRatio: 0.70,
  maximumPerturbationCountRatio: 1.30,
  minimumPerturbationDirectionAgreement: 0.90,
  minimumPerturbationJaccard: 0.60,
});

const FROZEN_TRAINING_REPLAY_BUDGET = Object.freeze({
  executionStatus: 'FROZEN_NOT_RUN',
  designWindow: Object.freeze({
    from: DATA_FROM,
    toExclusive: '2026-01-01T00:00:00.000Z',
  }),
  validationWindow: Object.freeze({
    from: '2026-01-01T00:00:00.000Z',
    toExclusive: PRE_HOLDOUT_TO,
  }),
  finalHoldout: Object.freeze({
    from: SEALED_HOLDOUT_FROM,
    toExclusive: 'cache_end',
    status: 'SEALED_NOT_READ',
  }),
  stopAtr: 1.2,
  entryFill: 'next_bar_open',
  baselineCost: Object.freeze({
    spreadSource: 'actual_candle_spread',
    slippagePerSidePrice: 0.01,
  }),
  stressCost: Object.freeze({
    spreadMultiplier: 1.5,
    slippagePerSidePrice: 0.02,
  }),
  candidates: Object.freeze(
    [1.8, 2.0].flatMap((zThreshold) => (
      [1.0, 1.25].flatMap((targetR) => (
        [12, 24].map((maxHoldBars) => Object.freeze({
          id: `z_${String(zThreshold).replace('.', '_')}_target_${String(targetR)
            .replace('.', '_')}_hold_${maxHoldBars}`,
          zThreshold,
          targetR,
          maxHoldBars,
          stopAtr: 1.2,
        }))
      ))
    )),
  ),
  acceptanceGates: Object.freeze({
    minimumDesignTrades: 40,
    minimumValidationTrades: 25,
    positiveDesignAndValidationRequired: true,
    minimumPooledPf: 1.4,
    minimumStressPf: 1.2,
    topFiveRemovedNetMustRemainPositive: true,
    minimumAdjacentPassingCandidates: 2,
  }),
  baselines: Object.freeze([
    'FIXED_LONG',
    'FIXED_SHORT',
    'SEEDED_RANDOM_DIRECTION_20260727',
    'XBR_ONLY_MEAN_REVERSION',
    'XTI_PLUS_ONE_BAR_SHIFT',
  ]),
  outputAllCandidatesRequired: true,
});

const RELATIVE_FAMILY_TRIAL_DEBT = Object.freeze({
  family: 'cross_symbol_relative_dislocation',
  inherited: true,
  priorIdentities: Object.freeze([
    'NAS100_US30_RELATIVE_DISLOCATION_V1',
    'NAS100_US30_RELATIVE_DISLOCATION_EXPLORATORY_20260726',
  ]),
  note: 'Changing the symbols and economic story does not reset relative-dislocation family trial debt.',
});

const OUTCOME_GOVERNANCE_KEYS = new Set([
  'outcomePath',
  'noOutcomeFieldsRead',
]);
const BANNED_EXACT_FIELDS = new Set([
  'pl',
  'pf',
  'roi',
  'mfe',
  'mae',
  'profit',
  'loss',
  'winrate',
  'exitprice',
  'outcome',
  'futurereturn',
  'forwardreturn',
  'netpnl',
]);
const BANNED_FIELD_PARTS = Object.freeze([
  'pnl',
  'profitfactor',
  'winrate',
  'expectancy',
  'sharpe',
  'sortino',
  'calmar',
  'cagr',
  'mfe',
  'mae',
  'exitprice',
  'futurereturn',
  'forwardreturn',
  'targethit',
  'stophit',
]);

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function hashFileIfExists(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  return sha256(fs.readFileSync(filePath));
}

function round(value, digits = 6) {
  if (!Number.isFinite(value)) return null;
  return Number(value.toFixed(digits));
}

function toEpoch(value) {
  const epoch = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(epoch) ? epoch : null;
}

function normalizeFieldName(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function isForbiddenOutcomeField(field) {
  if (OUTCOME_GOVERNANCE_KEYS.has(String(field))) return false;
  const normalized = normalizeFieldName(field);
  if (BANNED_EXACT_FIELDS.has(normalized)) return true;
  return BANNED_FIELD_PARTS.some((part) => normalized.includes(part));
}

function assertNoOutcomeFields(value, trail = '$') {
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertNoOutcomeFields(item, `${trail}[${index}]`));
    return true;
  }
  if (!value || typeof value !== 'object') return true;
  for (const key of Object.keys(value)) {
    if (isForbiddenOutcomeField(key)) {
      throw new Error(`Forbidden outcome field at ${trail}.${key}`);
    }
    assertNoOutcomeFields(value[key], `${trail}.${key}`);
  }
  return true;
}

function projectCandle(source = {}) {
  return {
    time: source.time,
    open: Number(source.open),
    high: Number(source.high),
    low: Number(source.low),
    close: Number(source.close),
    tickVolume: Number(source.tickVolume ?? source.volume),
    spread: Number(source.spread),
  };
}

function auditRows(rows, from = DATA_FROM, to = PRE_HOLDOUT_TO) {
  const fromEpoch = toEpoch(from);
  const toEpochExclusive = toEpoch(to);
  const seen = new Set();
  let previousEpoch = null;
  let invalidTimeCount = 0;
  let duplicateCount = 0;
  let outOfOrderCount = 0;
  let offGridCount = 0;
  let missingRequiredFieldCount = 0;
  let invalidGeometryCount = 0;

  for (const source of Array.isArray(rows) ? rows : []) {
    const row = projectCandle(source);
    const epoch = toEpoch(row.time);
    if (epoch == null || epoch < fromEpoch || epoch >= toEpochExclusive) {
      invalidTimeCount += 1;
    }
    if (epoch != null && epoch % TIMEFRAME_MS !== 0) offGridCount += 1;
    if (epoch != null && seen.has(epoch)) duplicateCount += 1;
    if (epoch != null) seen.add(epoch);
    if (epoch != null && previousEpoch != null && epoch <= previousEpoch) {
      outOfOrderCount += 1;
    }
    if (epoch != null) previousEpoch = epoch;

    const required = [
      row.open,
      row.high,
      row.low,
      row.close,
      row.tickVolume,
      row.spread,
    ];
    if (!required.every(Number.isFinite)) {
      missingRequiredFieldCount += 1;
      continue;
    }
    if (row.open <= 0
      || row.high <= 0
      || row.low <= 0
      || row.close <= 0
      || row.tickVolume < 0
      || row.spread < 0
      || row.high < Math.max(row.open, row.close)
      || row.low > Math.min(row.open, row.close)
      || row.high < row.low) {
      invalidGeometryCount += 1;
    }
  }

  const count = Array.isArray(rows) ? rows.length : 0;
  return {
    count,
    first: count ? rows[0].time : null,
    last: count ? rows[count - 1].time : null,
    invalidTimeCount,
    duplicateCount,
    outOfOrderCount,
    offGridCount,
    missingRequiredFieldCount,
    invalidGeometryCount,
    strictValid: count > 0
      && invalidTimeCount === 0
      && duplicateCount === 0
      && outOfOrderCount === 0
      && offGridCount === 0
      && missingRequiredFieldCount === 0
      && invalidGeometryCount === 0,
  };
}

function assertRowsInsideHalfOpenRange(
  rows,
  from = DATA_FROM,
  to = PRE_HOLDOUT_TO,
  symbol = 'leg',
) {
  const fromEpoch = toEpoch(from);
  const toEpochExclusive = toEpoch(to);
  for (const row of Array.isArray(rows) ? rows : []) {
    const epoch = toEpoch(row?.time);
    if (epoch == null || epoch < fromEpoch || epoch >= toEpochExclusive) {
      const error = new Error(
        `${symbol} loader returned a row outside the frozen half-open range`,
      );
      error.code = 'SEALED_BOUNDARY_OR_RANGE_VIOLATION';
      error.details = {
        symbol,
        time: row?.time,
        from,
        toExclusive: to,
      };
      throw error;
    }
  }
  return true;
}

function overlapsHalfOpen(range, from, to) {
  return toEpoch(range?.to) > toEpoch(from) && toEpoch(range?.from) < toEpoch(to);
}

function loadLegCache({
  symbol,
  cacheStoreDir = CACHE_STORE_DIR,
  from = DATA_FROM,
  to = PRE_HOLDOUT_TO,
} = {}) {
  if (![XBR_SYMBOL, XTI_SYMBOL].includes(symbol)) {
    throw new Error(`Unsupported frozen leg: ${symbol}`);
  }
  if (from !== DATA_FROM || to !== PRE_HOLDOUT_TO) {
    const error = new Error('Frozen half-open range cannot be changed');
    error.code = 'FROZEN_RANGE_MISMATCH';
    throw error;
  }
  const directory = path.join(cacheStoreDir, symbol, TIMEFRAME);
  const manifestPath = path.join(directory, 'manifest.json');
  const manifestBytes = fs.readFileSync(manifestPath);
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  if (String(manifest.symbol || '').toUpperCase() !== symbol
    || String(manifest.timeframe || '').toLowerCase() !== TIMEFRAME) {
    const error = new Error('Cache identity does not match frozen leg');
    error.code = 'CACHE_IDENTITY_MISMATCH';
    throw error;
  }

  const fromEpoch = toEpoch(from);
  const toEpochExclusive = toEpoch(to);
  const chunks = Object.values(manifest.chunks || {})
    .filter((chunk) => (
      toEpoch(chunk.to) >= fromEpoch && toEpoch(chunk.from) < toEpochExclusive
    ))
    .sort((left, right) => String(left.from).localeCompare(String(right.from)));
  const rows = [];
  const openedChunkFiles = [];
  for (const chunk of chunks) {
    openedChunkFiles.push(chunk.file);
    const chunkRows = JSON.parse(zlib.gunzipSync(
      fs.readFileSync(path.join(directory, chunk.file)),
    ).toString('utf8'));
    for (const source of chunkRows) {
      const epoch = toEpoch(source.time);
      if (epoch >= fromEpoch && epoch < toEpochExclusive) {
        rows.push(projectCandle(source));
      }
    }
  }
  assertRowsInsideHalfOpenRange(rows, from, to, symbol);
  const audit = auditRows(rows, from, to);
  const failedRanges = Array.isArray(manifest.failedRanges)
    ? manifest.failedRanges
    : [];
  return {
    symbol,
    manifest,
    manifestPath,
    manifestSha256: sha256(manifestBytes),
    seriesSha256: sha256(Buffer.from(JSON.stringify(rows))),
    openedChunkFiles,
    rows,
    audit,
    totalFailedRangeCount: failedRanges.length,
    overlappingFailedRanges: failedRanges.filter(
      (range) => overlapsHalfOpen(range, from, to),
    ),
  };
}

function joinExactTimestamps(xbrRows = [], xtiRows = []) {
  const pairs = [];
  const onlyXbrExamples = [];
  const onlyXtiExamples = [];
  let xbrIndex = 0;
  let xtiIndex = 0;
  let onlyXbr = 0;
  let onlyXti = 0;

  while (xbrIndex < xbrRows.length && xtiIndex < xtiRows.length) {
    const xbrEpoch = toEpoch(xbrRows[xbrIndex]?.time);
    const xtiEpoch = toEpoch(xtiRows[xtiIndex]?.time);
    if (xbrEpoch == null || xtiEpoch == null) {
      throw new Error('Exact join received an invalid timestamp');
    }
    if (xbrEpoch === xtiEpoch) {
      pairs.push({
        epoch: xbrEpoch,
        time: new Date(xbrEpoch).toISOString(),
        pairIndex: pairs.length,
        xbr: projectCandle(xbrRows[xbrIndex]),
        xti: projectCandle(xtiRows[xtiIndex]),
      });
      xbrIndex += 1;
      xtiIndex += 1;
    } else if (xbrEpoch < xtiEpoch) {
      onlyXbr += 1;
      if (onlyXbrExamples.length < 5) {
        onlyXbrExamples.push(new Date(xbrEpoch).toISOString());
      }
      xbrIndex += 1;
    } else {
      onlyXti += 1;
      if (onlyXtiExamples.length < 5) {
        onlyXtiExamples.push(new Date(xtiEpoch).toISOString());
      }
      xtiIndex += 1;
    }
  }
  while (xbrIndex < xbrRows.length) {
    const epoch = toEpoch(xbrRows[xbrIndex]?.time);
    onlyXbr += 1;
    if (epoch != null && onlyXbrExamples.length < 5) {
      onlyXbrExamples.push(new Date(epoch).toISOString());
    }
    xbrIndex += 1;
  }
  while (xtiIndex < xtiRows.length) {
    const epoch = toEpoch(xtiRows[xtiIndex]?.time);
    onlyXti += 1;
    if (epoch != null && onlyXtiExamples.length < 5) {
      onlyXtiExamples.push(new Date(epoch).toISOString());
    }
    xtiIndex += 1;
  }

  const xbrCoverage = xbrRows.length ? pairs.length / xbrRows.length : 0;
  const xtiCoverage = xtiRows.length ? pairs.length / xtiRows.length : 0;
  return {
    pairs,
    summary: {
      xbrCount: xbrRows.length,
      xtiCount: xtiRows.length,
      exactPairCount: pairs.length,
      onlyXbr,
      onlyXti,
      xbrCoverage: round(xbrCoverage),
      xtiCoverage: round(xtiCoverage),
      onlyXbrExamples,
      onlyXtiExamples,
      alignment: 'exact_timestamp_only_no_fill_no_nearest_no_resample',
    },
    rawCoverage: {
      xbr: xbrCoverage,
      xti: xtiCoverage,
    },
  };
}

function buildContinuousLogChanges(exactPairs = []) {
  const changes = [];
  let excludedGapTransitions = 0;
  let excludedInvalidCloseTransitions = 0;
  for (let index = 1; index < exactPairs.length; index += 1) {
    const previous = exactPairs[index - 1];
    const current = exactPairs[index];
    if (current.epoch - previous.epoch !== TIMEFRAME_MS) {
      excludedGapTransitions += 1;
      continue;
    }
    const previousXbr = Number(previous.xbr.close);
    const currentXbr = Number(current.xbr.close);
    const previousXti = Number(previous.xti.close);
    const currentXti = Number(current.xti.close);
    if (![previousXbr, currentXbr, previousXti, currentXti]
      .every((value) => Number.isFinite(value) && value > 0)) {
      excludedInvalidCloseTransitions += 1;
      continue;
    }
    changes.push({
      epoch: current.epoch,
      time: current.time,
      month: current.time.slice(0, 7),
      pairIndex: current.pairIndex,
      xbrChange: Math.log(currentXbr / previousXbr),
      xtiChange: Math.log(currentXti / previousXti),
    });
  }
  return {
    changes,
    excludedGapTransitions,
    excludedInvalidCloseTransitions,
    definition: 'log(close[t] / close[t-1]) only when both exact joined M5 pairs are five minutes apart',
  };
}

function pearsonCorrelation(left = [], right = []) {
  if (left.length !== right.length || left.length < 2) return null;
  const leftMean = left.reduce((sum, value) => sum + value, 0) / left.length;
  const rightMean = right.reduce((sum, value) => sum + value, 0) / right.length;
  let covariance = 0;
  let leftVariance = 0;
  let rightVariance = 0;
  for (let index = 0; index < left.length; index += 1) {
    const leftDelta = left[index] - leftMean;
    const rightDelta = right[index] - rightMean;
    covariance += leftDelta * rightDelta;
    leftVariance += leftDelta * leftDelta;
    rightVariance += rightDelta * rightDelta;
  }
  if (leftVariance <= 0 || rightVariance <= 0) return null;
  return covariance / Math.sqrt(leftVariance * rightVariance);
}

function correlationAtLag(changes = [], lagBars = 0, month = null) {
  const xtiByEpoch = new Map(
    changes.map((row) => [row.epoch, row.xtiChange]),
  );
  const xbrValues = [];
  const xtiValues = [];
  for (const row of changes) {
    if (month && row.month !== month) continue;
    const shiftedXti = xtiByEpoch.get(row.epoch + lagBars * TIMEFRAME_MS);
    if (!Number.isFinite(shiftedXti)) continue;
    xbrValues.push(row.xbrChange);
    xtiValues.push(shiftedXti);
  }
  return {
    lagBars,
    pairCount: xbrValues.length,
    correlation: pearsonCorrelation(xbrValues, xtiValues),
  };
}

function evaluateDataAlignment({
  xbrAudit,
  xtiAudit,
  exactJoin,
  continuousChanges,
  gates = PHASE_A_GATES,
} = {}) {
  const joins = exactJoin || {
    pairs: [],
    summary: {
      exactPairCount: 0,
      xbrCoverage: 0,
      xtiCoverage: 0,
    },
    rawCoverage: { xbr: 0, xti: 0 },
  };
  const changes = Array.isArray(continuousChanges) ? continuousChanges : [];
  const pairMonths = [...new Set(
    joins.pairs.map((pair) => String(pair.time).slice(0, 7)),
  )].sort();
  const globalRows = [-1, 0, 1].map(
    (lagBars) => correlationAtLag(changes, lagBars),
  );
  const globalByLag = new Map(globalRows.map((row) => [row.lagBars, row]));
  const zeroLag = globalByLag.get(0)?.correlation;
  const shiftedCorrelations = [-1, 1]
    .map((lag) => globalByLag.get(lag)?.correlation)
    .filter(Number.isFinite);
  const bestShift = shiftedCorrelations.length
    ? Math.max(...shiftedCorrelations)
    : null;
  const zeroLagAdvantage = Number.isFinite(zeroLag) && Number.isFinite(bestShift)
    ? zeroLag - bestShift
    : null;

  const monthlyRows = pairMonths.map((month) => {
    const rows = [-1, 0, 1].map(
      (lagBars) => correlationAtLag(changes, lagBars, month),
    );
    const byLag = new Map(rows.map((row) => [row.lagBars, row]));
    const zero = byLag.get(0)?.correlation;
    const minus = byLag.get(-1)?.correlation;
    const plus = byLag.get(1)?.correlation;
    const comparable = [zero, minus, plus].every(Number.isFinite);
    return {
      month,
      correlations: rows.map((row) => ({
        lagBars: row.lagBars,
        pairCount: row.pairCount,
        correlation: round(row.correlation),
      })),
      comparable,
      zeroLagHighest: comparable && zero >= Math.max(minus, plus),
    };
  });
  const comparableMonthCount = monthlyRows.filter((row) => row.comparable).length;
  const zeroLagHighestMonthCount = monthlyRows.filter(
    (row) => row.zeroLagHighest,
  ).length;
  const zeroLagBestMonthShare = pairMonths.length
    ? zeroLagHighestMonthCount / pairMonths.length
    : 0;
  const exactPairCount = Number(joins.summary?.exactPairCount || 0);
  const xbrCoverage = Number(joins.rawCoverage?.xbr || 0);
  const xtiCoverage = Number(joins.rawCoverage?.xti || 0);

  const checks = {
    xbrLegValid: Boolean(xbrAudit?.strictValid),
    xtiLegValid: Boolean(xtiAudit?.strictValid),
    minimumExactPairs: exactPairCount >= gates.minimumExactPairs,
    minimumXbrJoinCoverage: xbrCoverage >= gates.minimumJoinCoveragePerLeg,
    minimumXtiJoinCoverage: xtiCoverage >= gates.minimumJoinCoveragePerLeg,
    minimumCalendarMonths:
      pairMonths.length >= gates.minimumCalendarMonths
      && comparableMonthCount >= gates.minimumCalendarMonths,
    minimumZeroLagCorrelation:
      Number.isFinite(zeroLag)
      && zeroLag >= gates.minimumZeroLagCorrelation,
    minimumZeroLagAdvantage:
      Number.isFinite(zeroLagAdvantage)
      && zeroLagAdvantage >= gates.minimumZeroLagAdvantage,
    minimumZeroLagBestMonthShare:
      zeroLagBestMonthShare >= gates.minimumZeroLagBestMonthShare,
  };
  const blockers = Object.entries(checks)
    .filter(([, passed]) => !passed)
    .map(([name]) => name);
  return {
    status: blockers.length
      ? 'STOP_DATA_ALIGNMENT'
      : 'PROCEED_NO_OUTCOME_SIGNAL_FUNNEL',
    lagConvention: 'corr(XBR change at t, XTI change at t + lagBars * 5m)',
    checks,
    blockers,
    metrics: {
      exactPairCount,
      xbrCoverage: round(xbrCoverage),
      xtiCoverage: round(xtiCoverage),
      pairMonths,
      pairMonthCount: pairMonths.length,
      comparableMonthCount,
      continuousChangeCount: changes.length,
      globalCorrelations: globalRows.map((row) => ({
        lagBars: row.lagBars,
        pairCount: row.pairCount,
        correlation: round(row.correlation),
      })),
      zeroLagCorrelation: round(zeroLag),
      bestShiftCorrelation: round(bestShift),
      zeroLagAdvantage: round(zeroLagAdvantage),
      zeroLagHighestMonthCount,
      zeroLagBestMonthShare: round(zeroLagBestMonthShare),
      monthlyRows,
    },
  };
}

function median(values = []) {
  const clean = values.filter(Number.isFinite).sort((left, right) => left - right);
  if (!clean.length) return null;
  const middle = Math.floor(clean.length / 2);
  return clean.length % 2
    ? clean[middle]
    : (clean[middle - 1] + clean[middle]) / 2;
}

function zeroInterceptOlsBeta(rows = []) {
  let numerator = 0;
  let denominator = 0;
  for (const row of rows) {
    if (!Number.isFinite(row?.xbrChange) || !Number.isFinite(row?.xtiChange)) {
      return null;
    }
    numerator += row.xtiChange * row.xbrChange;
    denominator += row.xtiChange * row.xtiChange;
  }
  if (rows.length === 0 || denominator <= 0) return null;
  return numerator / denominator;
}

function evaluateResidualCandidate({
  history,
  current,
  confirmation,
  candidate,
  parameters = BASE_SIGNAL_PARAMETERS,
} = {}) {
  const windowRows = Array.isArray(history)
    ? history.slice(-parameters.windowPairs)
    : [];
  if (windowRows.length !== parameters.windowPairs) {
    return { status: 'reject', reason: 'insufficient_prior_exact_pairs' };
  }
  if (!current || !confirmation || !candidate
    || confirmation.epoch - current.epoch !== TIMEFRAME_MS
    || candidate.epoch - confirmation.epoch !== TIMEFRAME_MS) {
    return { status: 'reject', reason: 'missing_exact_sequence' };
  }
  const beta = zeroInterceptOlsBeta(windowRows);
  if (!Number.isFinite(beta)) {
    return { status: 'reject', reason: 'invalid_ols_beta' };
  }
  const residualHistory = windowRows.map(
    (row) => row.xbrChange - beta * row.xtiChange,
  );
  const center = median(residualHistory);
  const mad = median(residualHistory.map((value) => Math.abs(value - center)));
  const scale = Number.isFinite(mad) ? 1.4826 * mad : null;
  if (!Number.isFinite(scale) || scale <= 0) {
    return { status: 'reject', reason: 'invalid_residual_scale' };
  }
  const triggerResidual = current.xbrChange - beta * current.xtiChange;
  const zScore = (triggerResidual - center) / scale;
  if (!Number.isFinite(zScore) || Math.abs(zScore) < parameters.zThreshold) {
    return { status: 'reject', reason: 'z_threshold' };
  }
  const confirmationResidual =
    confirmation.xbrChange - beta * confirmation.xtiChange;
  if (Math.sign(confirmationResidual) !== Math.sign(triggerResidual)
    || triggerResidual === 0
    || confirmationResidual === 0) {
    return { status: 'reject', reason: 'residual_sign' };
  }
  const shrinkFraction =
    1 - Math.abs(confirmationResidual) / Math.abs(triggerResidual);
  if (shrinkFraction < parameters.minimumShrinkFraction) {
    return { status: 'reject', reason: 'residual_shrink' };
  }
  const direction = triggerResidual > 0 ? 'SHORT' : 'LONG';
  const xbrMovesTowardMean = direction === 'SHORT'
    ? confirmation.xbrChange < 0
    : confirmation.xbrChange > 0;
  if (!xbrMovesTowardMean) {
    return { status: 'reject', reason: 'xbr_mean_reversion_direction' };
  }
  const event = {
    id: `${candidate.time}|${direction}`,
    candidateTime: candidate.time,
    candidatePairIndex: candidate.pairIndex,
    direction,
    triggerTime: current.time,
    confirmationTime: confirmation.time,
    causalFormationEpoch: candidate.epoch,
    beta: round(beta),
    zScore: round(zScore),
    triggerResidual: round(triggerResidual, 10),
    confirmationResidual: round(confirmationResidual, 10),
    shrinkFraction: round(shrinkFraction),
  };
  assertNoOutcomeFields(event);
  return { status: 'candidate', event };
}

function cooldownAllows(lastCandidatePairIndex, candidatePairIndex, cooldownBars = 72) {
  return lastCandidatePairIndex == null
    || candidatePairIndex - lastCandidatePairIndex >= cooldownBars;
}

function compareEventSets(referenceEvents = [], candidateEvents = []) {
  const reference = new Map(
    referenceEvents.map((event) => [event.candidateTime, event]),
  );
  const candidate = new Map(
    candidateEvents.map((event) => [event.candidateTime, event]),
  );
  const sharedTimes = [...reference.keys()].filter((time) => candidate.has(time));
  const union = new Set([...reference.keys(), ...candidate.keys()]);
  const directionMatches = sharedTimes.filter(
    (time) => reference.get(time).direction === candidate.get(time).direction,
  ).length;
  return {
    referenceCount: reference.size,
    candidateCount: candidate.size,
    countRatio: reference.size ? round(candidate.size / reference.size) : null,
    sharedTimes: sharedTimes.length,
    directionAgreement: sharedTimes.length
      ? round(directionMatches / sharedTimes.length)
      : 0,
    jaccard: union.size ? round(sharedTimes.length / union.size) : 0,
  };
}

function evaluateSignalGate({
  baseline,
  perturbationRows,
  gates = PHASE_B_GATES,
} = {}) {
  const distributionChecks = {
    minimumIndependentEvents:
      baseline.eventCount >= gates.minimumIndependentEvents,
    minimumLongEvents:
      baseline.directionCounts.LONG >= gates.minimumEventsPerDirection,
    minimumShortEvents:
      baseline.directionCounts.SHORT >= gates.minimumEventsPerDirection,
    minimumEventMonths:
      baseline.eventMonths >= gates.minimumEventMonths,
    maximumSingleMonthShare:
      baseline.maximumSingleMonthShare <= gates.maximumSingleMonthShare,
    maximumTopThreeMonthShare:
      baseline.topThreeMonthShare <= gates.maximumTopThreeMonthShare,
  };
  const stabilityChecks = perturbationRows.map((row) => ({
    id: row.id,
    countRatio:
      Number.isFinite(row.comparison.countRatio)
      && row.comparison.countRatio >= gates.minimumPerturbationCountRatio
      && row.comparison.countRatio <= gates.maximumPerturbationCountRatio,
    directionAgreement:
      row.comparison.directionAgreement
      >= gates.minimumPerturbationDirectionAgreement,
    jaccard: row.comparison.jaccard >= gates.minimumPerturbationJaccard,
  })).map((row) => ({
    ...row,
    passes: row.countRatio && row.directionAgreement && row.jaccard,
  }));
  const distributionPass = Object.values(distributionChecks).every(Boolean);
  const stabilityPass = perturbationRows.length === SIGNAL_PERTURBATIONS.length
    && stabilityChecks.every((row) => row.passes);
  return {
    status: distributionPass && stabilityPass
      ? 'PERMIT_EXPLORATORY_TRAINING_REPLAY'
      : 'STOP_SIGNAL_INSTABILITY',
    distributionChecks,
    stabilityChecks,
    distributionPass,
    stabilityPass,
  };
}

function parseArgs(argv = []) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--output') args.outputPath = path.resolve(argv[++index]);
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return args;
}

function normalizeLoadedLeg(loaded, symbol) {
  const rows = Array.isArray(loaded?.rows) ? loaded.rows.map(projectCandle) : [];
  assertRowsInsideHalfOpenRange(rows, DATA_FROM, PRE_HOLDOUT_TO, symbol);
  return {
    symbol,
    manifest: loaded?.manifest || {},
    manifestPath: loaded?.manifestPath || null,
    manifestSha256: loaded?.manifestSha256 || null,
    seriesSha256:
      loaded?.seriesSha256 || sha256(Buffer.from(JSON.stringify(rows))),
    openedChunkFiles: Array.isArray(loaded?.openedChunkFiles)
      ? loaded.openedChunkFiles
      : [],
    rows,
    audit: auditRows(rows),
    totalFailedRangeCount: Number(loaded?.totalFailedRangeCount || 0),
    overlappingFailedRanges: Array.isArray(loaded?.overlappingFailedRanges)
      ? loaded.overlappingFailedRanges
      : [],
  };
}

async function runExploration(options = {}) {
  const loadLeg = options.loadLeg || loadLegCache;
  const [loadedXbr, loadedXti] = await Promise.all([
    loadLeg({
      symbol: XBR_SYMBOL,
      from: DATA_FROM,
      to: PRE_HOLDOUT_TO,
    }),
    loadLeg({
      symbol: XTI_SYMBOL,
      from: DATA_FROM,
      to: PRE_HOLDOUT_TO,
    }),
  ]);
  const xbr = normalizeLoadedLeg(loadedXbr, XBR_SYMBOL);
  const xti = normalizeLoadedLeg(loadedXti, XTI_SYMBOL);
  const strictLegs = xbr.audit.strictValid && xti.audit.strictValid;
  const exactJoin = strictLegs
    ? joinExactTimestamps(xbr.rows, xti.rows)
    : {
      pairs: [],
      summary: {
        xbrCount: xbr.rows.length,
        xtiCount: xti.rows.length,
        exactPairCount: 0,
        onlyXbr: xbr.rows.length,
        onlyXti: xti.rows.length,
        xbrCoverage: 0,
        xtiCoverage: 0,
        onlyXbrExamples: [],
        onlyXtiExamples: [],
        alignment: 'not_attempted_invalid_leg_fail_closed',
      },
      rawCoverage: { xbr: 0, xti: 0 },
    };
  const continuous = buildContinuousLogChanges(exactJoin.pairs);
  const phaseA = evaluateDataAlignment({
    xbrAudit: xbr.audit,
    xtiAudit: xti.audit,
    exactJoin,
    continuousChanges: continuous.changes,
  });

  let phaseB = {
    status: 'NOT_RUN',
    reason: 'phase_a_did_not_pass_data_alignment',
    outcomePath: 'NOT_READ',
    implementationScope:
      'contract_and_pure_causal_formulas_frozen; full rolling funnel not invoked',
  };
  if (phaseA.status === 'PROCEED_NO_OUTCOME_SIGNAL_FUNNEL') {
    if (typeof options.phaseBRunner !== 'function') {
      const error = new Error(
        'Phase A unexpectedly passed but no explicitly authorized Phase B runner was supplied',
      );
      error.code = 'PHASE_B_RUNNER_REQUIRED_FAIL_CLOSED';
      throw error;
    }
    phaseB = await options.phaseBRunner({
      exactPairs: exactJoin.pairs,
      baseParameters: BASE_SIGNAL_PARAMETERS,
      perturbations: SIGNAL_PERTURBATIONS,
      gates: PHASE_B_GATES,
    });
    assertNoOutcomeFields(phaseB);
  }
  const finalStatus = phaseA.status === 'STOP_DATA_ALIGNMENT'
    ? 'STOP_DATA_ALIGNMENT'
    : phaseB.status;
  const scriptSha256 = hashFileIfExists(__filename);
  const focusedTestSha256 = hashFileIfExists(TEST_PATH);
  const combinedInputHash = sha256(Buffer.from(JSON.stringify({
    researchId: RESEARCH_ID,
    from: DATA_FROM,
    toExclusive: PRE_HOLDOUT_TO,
    xbrManifestSha256: xbr.manifestSha256,
    xbrSeriesSha256: xbr.seriesSha256,
    xtiManifestSha256: xti.manifestSha256,
    xtiSeriesSha256: xti.seriesSha256,
    phaseAGates: PHASE_A_GATES,
    baseSignalParameters: BASE_SIGNAL_PARAMETERS,
    signalPerturbations: SIGNAL_PERTURBATIONS,
    phaseBGates: PHASE_B_GATES,
    frozenTrainingReplayBudget: FROZEN_TRAINING_REPLAY_BUDGET,
    scriptSha256,
    focusedTestSha256,
  })));
  const report = {
    schemaVersion: 1,
    researchId: RESEARCH_ID,
    generatedAt: new Date().toISOString(),
    finalStatus,
    governance: {
      exploratoryOnly: true,
      notTradingAdvice: true,
      paperLiveBlocked: true,
      noOutcomeFieldsRead: true,
      outcomePath: 'NOT_READ',
      sealedBoundaryRead: false,
      sealedHoldoutFrom: SEALED_HOLDOUT_FROM,
      sealedBoundaryStatement:
        'Rows at or after 2026-04-01T00:00:00.000Z were not opened, hashed, joined, mapped, or counted',
      strategyLogicCreated: false,
      registryDefaultRuntimeChanged: false,
    },
    mechanismBoundary: {
      mechanism:
        'XBRUSD/XTIUSD exact-M5 benchmark spread dislocation using contemporaneous log price changes',
      noClockOrExternalEventSelector: true,
      independentTimeframeUsed: false,
      resamplingUsed: false,
      relativeFamilyTrialDebt: RELATIVE_FAMILY_TRIAL_DEBT,
    },
    frozenContract: {
      symbols: [XBR_SYMBOL, XTI_SYMBOL],
      timeframe: TIMEFRAME,
      halfOpenRange: {
        from: DATA_FROM,
        toExclusive: PRE_HOLDOUT_TO,
      },
      exactTimestampJoinOnly: true,
      forwardFill: false,
      nearestNeighbor: false,
      resampling: false,
      independentHigherTimeframe: false,
      phaseA: {
        lagBars: [-1, 0, 1],
        lagConvention:
          'corr(XBR change at t, XTI change at t + lagBars * 5m)',
        continuousM5Only: true,
        gates: PHASE_A_GATES,
      },
      phaseB: {
        statusForThisRun: phaseB.status,
        beta:
          'zero-intercept OLS beta from the prior windowPairs exact continuous-pair changes only',
        residual:
          'xbrChange - beta * xtiChange; prior-window median and 1.4826 * MAD',
        trigger: 'absolute robust z at or above zThreshold',
        confirmation:
          'next exact M5 residual keeps sign, shrinks by minimumShrinkFraction, and XBR change points toward mean reversion',
        candidate:
          'following exact M5 timestamp; candidate prices are not read',
        parameters: BASE_SIGNAL_PARAMETERS,
        perturbations: SIGNAL_PERTURBATIONS,
        gates: PHASE_B_GATES,
      },
      phaseC: FROZEN_TRAINING_REPLAY_BUDGET,
    },
    dataIdentity: {
      xbr: {
        manifestPath: xbr.manifestPath,
        manifestSha256: xbr.manifestSha256,
        seriesSha256: xbr.seriesSha256,
        inputAudit: xbr.audit,
        openedChunkFiles: xbr.openedChunkFiles,
        totalFailedRangeCount: xbr.totalFailedRangeCount,
        overlappingFailedRangeCount: xbr.overlappingFailedRanges.length,
        overlappingFailedRanges: xbr.overlappingFailedRanges,
      },
      xti: {
        manifestPath: xti.manifestPath,
        manifestSha256: xti.manifestSha256,
        seriesSha256: xti.seriesSha256,
        inputAudit: xti.audit,
        openedChunkFiles: xti.openedChunkFiles,
        totalFailedRangeCount: xti.totalFailedRangeCount,
        overlappingFailedRangeCount: xti.overlappingFailedRanges.length,
        overlappingFailedRanges: xti.overlappingFailedRanges,
      },
      exactJoin: exactJoin.summary,
      continuousLogChangeAudit: {
        count: continuous.changes.length,
        excludedGapTransitions: continuous.excludedGapTransitions,
        excludedInvalidCloseTransitions:
          continuous.excludedInvalidCloseTransitions,
        definition: continuous.definition,
      },
      combinedInputHash,
    },
    implementationIdentity: {
      scriptPath: __filename,
      scriptSha256,
      focusedTestPath: TEST_PATH,
      focusedTestSha256,
      phaseBImplementation:
        'pure causal formulas and frozen gate contract only; production rolling funnel fail-closed behind Phase A',
    },
    phaseA,
    phaseB,
    phaseC: {
      status: 'FROZEN_NOT_RUN',
      permission: finalStatus === 'PERMIT_EXPLORATORY_TRAINING_REPLAY',
      created: false,
      outcomePath: 'NOT_READ',
    },
  };
  assertNoOutcomeFields(report);
  return report;
}

function writeOnceReport(filePath, report) {
  const body = `${JSON.stringify(report, null, 2)}\n`;
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, body, { flag: 'wx' });
  return {
    path: filePath,
    sha256: sha256(body),
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const report = await runExploration();
  const artifact = writeOnceReport(args.outputPath || DEFAULT_OUTPUT_PATH, report);
  console.log(JSON.stringify({
    researchId: report.researchId,
    finalStatus: report.finalStatus,
    outputPath: artifact.path,
    reportSha256: artifact.sha256,
    combinedInputHash: report.dataIdentity.combinedInputHash,
    exactPairCount: report.phaseA.metrics.exactPairCount,
    xbrCoverage: report.phaseA.metrics.xbrCoverage,
    xtiCoverage: report.phaseA.metrics.xtiCoverage,
    zeroLagCorrelation: report.phaseA.metrics.zeroLagCorrelation,
    phaseABlockers: report.phaseA.blockers,
    phaseBStatus: report.phaseB.status,
  }, null, 2));
  if (report.finalStatus === 'STOP_DATA_ALIGNMENT') process.exitCode = 2;
  else if (report.finalStatus === 'STOP_SIGNAL_INSTABILITY') process.exitCode = 3;
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}

module.exports = {
  BASE_SIGNAL_PARAMETERS,
  BANNED_EXACT_FIELDS,
  BANNED_FIELD_PARTS,
  CACHE_STORE_DIR,
  DATA_FROM,
  DEFAULT_OUTPUT_PATH,
  FROZEN_TRAINING_REPLAY_BUDGET,
  PHASE_A_GATES,
  PHASE_B_GATES,
  PRE_HOLDOUT_TO,
  RELATIVE_FAMILY_TRIAL_DEBT,
  RESEARCH_ID,
  SEALED_HOLDOUT_FROM,
  SIGNAL_PERTURBATIONS,
  TIMEFRAME,
  TIMEFRAME_MS,
  XBR_SYMBOL,
  XTI_SYMBOL,
  assertNoOutcomeFields,
  assertRowsInsideHalfOpenRange,
  auditRows,
  buildContinuousLogChanges,
  compareEventSets,
  cooldownAllows,
  correlationAtLag,
  evaluateDataAlignment,
  evaluateResidualCandidate,
  evaluateSignalGate,
  joinExactTimestamps,
  loadLegCache,
  median,
  pearsonCorrelation,
  runExploration,
  writeOnceReport,
  zeroInterceptOlsBeta,
};
