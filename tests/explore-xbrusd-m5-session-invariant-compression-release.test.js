'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const exploratory = require(
  '../scripts/explore-xbrusd-m5-session-invariant-compression-release',
);

function candle(epoch, overrides = {}) {
  const close = overrides.close ?? 100;
  return {
    time: new Date(epoch).toISOString(),
    open: overrides.open ?? close,
    high: overrides.high ?? close + 0.5,
    low: overrides.low ?? close - 0.5,
    close,
    tickVolume: overrides.tickVolume ?? 10,
  };
}

function exactRows(count, start = Date.parse('2025-07-17T03:00:00.000Z')) {
  return Array.from({ length: count }, (_, index) => candle(start + index * 300000));
}

function candidateFixture() {
  const rows = exactRows(40);
  for (let index = 26; index <= 29; index += 1) {
    rows[index] = candle(Date.parse(rows[index].time), {
      open: 100,
      high: 100.1,
      low: 99.9,
      close: 100,
      tickVolume: 10,
    });
  }
  rows[30] = candle(Date.parse(rows[30].time), {
    open: 100,
    high: 101.2,
    low: 100,
    close: 101,
    tickVolume: 30,
  });
  rows[31] = candle(Date.parse(rows[31].time), {
    open: 101,
    high: 101.2,
    low: 100.1,
    close: 100.7,
    tickVolume: 12,
  });
  const candidateTime = rows[32].time;
  const timestampOnly = { time: candidateTime };
  for (const field of ['open', 'high', 'low', 'close', 'tickVolume']) {
    Object.defineProperty(timestampOnly, field, {
      get() {
        throw new Error(`candidate price accessed: ${field}`);
      },
    });
  }
  rows[32] = timestampOnly;
  return rows;
}

function event(time, direction, index = 0) {
  return {
    candidateTime: time,
    candidateIndex: index,
    cacheLabelMonth: time.slice(0, 7),
    direction,
  };
}

describe('XBRUSD M5 session-invariant compression-release no-revenue funnel', () => {
  test('freezes identity, half-open input, causal parameters, and eight replay candidates', () => {
    expect(exploratory.RESEARCH_ID)
      .toBe('XBRUSD_M5_SESSION_INVARIANT_COMPRESSION_RELEASE_EXPLORATORY_20260727');
    expect(exploratory.SYMBOL).toBe('XBRUSD');
    expect(exploratory.TIMEFRAME).toBe('5m');
    expect(exploratory.DATA_FROM).toBe('2025-07-17T03:00:00.000Z');
    expect(exploratory.PRE_HOLDOUT_TO).toBe('2026-04-01T00:00:00.000Z');
    expect(exploratory.SEALED_HOLDOUT_FROM).toBe(exploratory.PRE_HOLDOUT_TO);
    expect(exploratory.BASE_PARAMETERS).toMatchObject({
      compressionBars: 24,
      historicalBars: 60 * 288,
      atrPeriod: 14,
      compressionQuantile: 0.20,
      releaseTrueRangeMultiplier: 1.50,
      releaseVolumeMultiplier: 1.50,
      minimumCloseLocation: 0.80,
      minimumBoundaryRetention: 0.50,
      cooldownBars: 288,
      gapExclusionBars: 24,
    });
    expect(exploratory.PERTURBATIONS).toHaveLength(8);
    expect(exploratory.FROZEN_TRAINING_REPLAY_BUDGET).toMatchObject({
      baseSignalMutable: false,
      designValidationHalfOpenTo: '2026-04-01T00:00:00.000Z',
      entryFill: 'next_bar_open',
      executionStatus: 'FROZEN_NOT_RUN',
      baselineCost: {
        spreadSource: 'actual_candle_spread',
        slippagePerSidePrice: 0.01,
      },
      stressCost: {
        spreadMultiplier: 1.5,
        slippagePerSidePrice: 0.02,
      },
    });
    expect(exploratory.FROZEN_TRAINING_REPLAY_BUDGET.candidates).toHaveLength(8);
  });

  test('rejects sealed-boundary, off-grid, duplicate, and invalid OHLC/volume rows', () => {
    const valid = candle(Date.parse(exploratory.DATA_FROM));
    expect(exploratory.auditRows([valid])).toMatchObject({
      invalidTimeCount: 0,
      offGridCount: 0,
      invalidGeometryCount: 0,
    });
    expect(exploratory.auditRows([
      candle(Date.parse(exploratory.PRE_HOLDOUT_TO)),
    ]).invalidTimeCount).toBe(1);
    expect(exploratory.auditRows([
      candle(Date.parse('2025-07-17T03:02:00.000Z')),
    ]).offGridCount).toBe(1);
    expect(exploratory.auditRows([
      {
        ...valid,
        high: 99,
        low: 98,
        open: 100,
        close: 100,
        tickVolume: -1,
      },
    ]).invalidGeometryCount).toBe(1);
    expect(exploratory.auditRows([valid, valid]).duplicateCount).toBe(1);
  });

  test('marks every non-exact timestamp gap and its plus/minus 24-bar neighborhood', () => {
    const rows = exactRows(70);
    const shiftedEpoch = Date.parse(rows[35].time) + 10 * 60000;
    for (let index = 35; index < rows.length; index += 1) {
      rows[index] = candle(shiftedEpoch + (index - 35) * 300000);
    }
    const structure = exploratory.buildSeriesStructure(rows, 24);
    expect(structure.gapCount).toBe(1);
    expect(structure.nearGap[10]).toBe(true);
    expect(structure.nearGap[59]).toBe(true);
    expect(structure.nearGap[60]).toBe(false);
    expect(exploratory.exactWindow(structure, 20, 40)).toBe(false);
  });

  test('computes both compression measures with ATR14 from exact preceding bars', () => {
    const rows = exactRows(40);
    const structure = exploratory.buildSeriesStructure(rows);
    const metric = exploratory.calculateCompressionMetric(
      rows,
      structure,
      30,
      { ...exploratory.BASE_PARAMETERS, compressionBars: 24 },
    );
    expect(metric).toEqual(expect.objectContaining({
      startIndex: 7,
      endIndex: 30,
      medianTrueRangeAtr: 1,
      fullRangeAtr: 1,
    }));
  });

  test('uses a robust tie-aware percentile rank', () => {
    expect(exploratory.robustPercentileRank([1, 2, 2, 3], 2)).toBe(0.5);
    expect(exploratory.robustPercentileRank([1, 2, 3, 4], 1)).toBe(0.125);
    expect(exploratory.robustPercentileRank([], 1)).toBeNull();
  });

  test('rolling Fenwick percentiles exactly preserve causal history endpoints and ties', () => {
    const parameters = {
      ...exploratory.BASE_PARAMETERS,
      compressionBars: 4,
      historicalBars: 10,
    };
    const metrics = Array.from({ length: 40 }, (_, index) => (
      index < 3 || index === 9 || index === 17
        ? null
        : {
          medianTrueRangeAtr: [1, 2, 2, 3][index % 4],
          fullRangeAtr: [4, 3, 3, 2, 1][index % 5],
        }
    ));
    const firstReleaseIndex = parameters.compressionBars + parameters.historicalBars;
    const lastReleaseIndex = metrics.length - 3;
    const rolling = exploratory.buildRollingCompressionPercentiles(
      metrics,
      parameters,
      firstReleaseIndex,
      lastReleaseIndex,
    );
    for (let releaseIndex = firstReleaseIndex;
      releaseIndex <= lastReleaseIndex;
      releaseIndex += 1) {
      expect(rolling[releaseIndex]).toEqual(exploratory.compressionPercentiles({
        metrics,
        releaseIndex,
        parameters,
      }));
    }
  });

  test('forms the candidate only on the bar after confirmation without reading its prices', () => {
    const rows = candidateFixture();
    const parameters = {
      ...exploratory.BASE_PARAMETERS,
      compressionBars: 4,
      historicalBars: 20,
      atrPeriod: 3,
      compressionQuantile: 1,
      cooldownBars: 10,
    };
    const structure = exploratory.buildSeriesStructure(rows);
    const metrics = exploratory.buildCompressionMetrics(rows, structure, parameters, 29);
    const result = exploratory.buildCandidateAtIndex({
      rows,
      structure,
      metrics,
      releaseIndex: 30,
      parameters,
    });
    expect(result).toMatchObject({
      status: 'candidate',
      event: {
        candidateTime: rows[32].time,
        candidateIndex: 32,
        direction: 'LONG',
        releaseTime: rows[30].time,
        confirmationTime: rows[31].time,
      },
    });
  });

  test('confirmation must retain half the break and cannot cross back through the boundary', () => {
    const rows = candidateFixture();
    rows[31] = candle(Date.parse(rows[31].time), {
      open: 101,
      high: 101.2,
      low: 100,
      close: 100.7,
      tickVolume: 12,
    });
    const parameters = {
      ...exploratory.BASE_PARAMETERS,
      compressionBars: 4,
      historicalBars: 20,
      atrPeriod: 3,
      compressionQuantile: 1,
    };
    const structure = exploratory.buildSeriesStructure(rows);
    const metrics = exploratory.buildCompressionMetrics(rows, structure, parameters, 29);
    expect(exploratory.buildCandidateAtIndex({
      rows,
      structure,
      metrics,
      releaseIndex: 30,
      parameters,
    })).toMatchObject({
      status: 'reject',
      reason: 'confirmation_retention',
    });
  });

  test('enforces a full 288-bar event cooldown', () => {
    expect(exploratory.cooldownAllows(null, 100, 288)).toBe(true);
    expect(exploratory.cooldownAllows(100, 387, 288)).toBe(false);
    expect(exploratory.cooldownAllows(100, 388, 288)).toBe(true);
  });

  test('compares rebuilt event sets by count, direction, and timestamp Jaccard', () => {
    const base = [
      event('2025-08-01T00:00:00.000Z', 'LONG'),
      event('2025-08-02T00:00:00.000Z', 'SHORT'),
      event('2025-08-03T00:00:00.000Z', 'LONG'),
    ];
    const variant = [
      event('2025-08-01T00:00:00.000Z', 'LONG'),
      event('2025-08-02T00:00:00.000Z', 'LONG'),
      event('2025-08-04T00:00:00.000Z', 'SHORT'),
    ];
    expect(exploratory.compareEventSets(base, variant)).toEqual({
      referenceCount: 3,
      candidateCount: 3,
      countRatio: 1,
      sharedTimes: 2,
      directionAgreement: 0.5,
      jaccard: 0.5,
    });
  });

  test('requires all distribution and all eight perturbation checks', () => {
    const baseline = {
      eventCount: 80,
      directionCounts: { LONG: 40, SHORT: 40 },
      eventMonths: 6,
      maximumSingleMonthShare: 0.20,
      topThreeMonthShare: 0.55,
    };
    const passingComparison = {
      countRatio: 1,
      directionAgreement: 1,
      jaccard: 1,
    };
    const rows = exploratory.PERTURBATIONS.map((row) => ({
      id: row.id,
      comparison: passingComparison,
    }));
    expect(exploratory.evaluateSignalGate({
      baseline,
      perturbationRows: rows,
    }).status).toBe('PERMIT_EXPLORATORY_TRAINING_REPLAY');
    rows[0] = {
      ...rows[0],
      comparison: { ...passingComparison, jaccard: 0.59 },
    };
    expect(exploratory.evaluateSignalGate({
      baseline,
      perturbationRows: rows,
    }).status).toBe('STOP_SIGNAL_INSTABILITY');
  });

  test('rejects forbidden revenue-path fields recursively', () => {
    for (const field of [
      'profitFactor',
      'P/L',
      'pf',
      'roi',
      'futureClose',
      'oneMinuteReturn',
      'MFE',
      'MAE',
      'exitPrice',
      'outcome',
    ]) {
      expect(() => exploratory.assertNoOutcomeFields({
        selector: { [field]: 1 },
      })).toThrow(/Forbidden field/);
    }
    expect(exploratory.assertNoOutcomeFields({
      signalFunnel: { eventCount: 80, directionCounts: { LONG: 40, SHORT: 40 } },
    })).toBe(true);
  });

  test('write-once artifact cannot overwrite an existing report', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'xbr-compression-report-'));
    const outputPath = path.join(directory, 'report.json');
    const report = { finalStatus: 'STOP_SIGNAL_INSTABILITY' };
    expect(exploratory.writeOnceReport(outputPath, report).sha256)
      .toMatch(/^[a-f0-9]{64}$/);
    expect(() => exploratory.writeOnceReport(outputPath, report)).toThrow(
      expect.objectContaining({ code: 'WRITE_ONCE_REPORT_EXISTS' }),
    );
    fs.rmSync(directory, { recursive: true, force: true });
  });

  test('real cache loader opens only M5 chunks before the sealed boundary', () => {
    const input = exploratory.loadCache();
    expect(input.audit.count).toBeGreaterThan(0);
    expect(Date.parse(input.audit.first)).toBeGreaterThanOrEqual(
      Date.parse(exploratory.DATA_FROM),
    );
    expect(Date.parse(input.audit.last)).toBeLessThan(
      Date.parse(exploratory.PRE_HOLDOUT_TO),
    );
    expect(input.openedChunkFiles.every(
      (file) => String(file).slice(0, 7) < '2026-04',
    )).toBe(true);
    expect(input.manifest).toMatchObject({
      symbol: 'XBRUSD',
      timeframe: '5m',
    });
  });
});
