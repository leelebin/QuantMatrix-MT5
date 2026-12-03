'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const exploratory = require(
  '../scripts/explore-xbrusd-xtiusd-benchmark-spread-dislocation',
);

function candle(time, close = 100, overrides = {}) {
  const price = Number(close);
  return {
    time: new Date(time).toISOString(),
    open: price,
    high: price + 0.2,
    low: price - 0.2,
    close: price,
    tickVolume: 100,
    spread: 10,
    ...overrides,
  };
}

function exactRows(count, {
  from = exploratory.DATA_FROM,
  startPrice = 100,
} = {}) {
  const start = Date.parse(from);
  return Array.from({ length: count }, (_, index) => (
    candle(start + index * exploratory.TIMEFRAME_MS, startPrice + index * 0.01)
  ));
}

function joinedPair(epoch, pairIndex, xbrClose, xtiClose) {
  return {
    epoch,
    time: new Date(epoch).toISOString(),
    pairIndex,
    xbr: candle(epoch, xbrClose),
    xti: candle(epoch, xtiClose),
  };
}

function deterministicValue(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return (state / 0x100000000) - 0.5;
  };
}

describe('XBRUSD/XTIUSD benchmark-spread no-outcome exploration', () => {
  test('freezes identity, range, A/B gates, eight C candidates, and family debt', () => {
    expect(exploratory.RESEARCH_ID).toBe(
      'XBRUSD_XTIUSD_BENCHMARK_SPREAD_DISLOCATION_EXPLORATORY_20260727',
    );
    expect(exploratory.XBR_SYMBOL).toBe('XBRUSD');
    expect(exploratory.XTI_SYMBOL).toBe('XTIUSD');
    expect(exploratory.TIMEFRAME).toBe('5m');
    expect(exploratory.DATA_FROM).toBe('2025-08-01T00:00:00.000Z');
    expect(exploratory.PRE_HOLDOUT_TO).toBe('2026-04-01T00:00:00.000Z');
    expect(exploratory.SEALED_HOLDOUT_FROM)
      .toBe(exploratory.PRE_HOLDOUT_TO);
    expect(exploratory.PHASE_A_GATES).toEqual({
      minimumExactPairs: 40000,
      minimumJoinCoveragePerLeg: 0.95,
      minimumCalendarMonths: 8,
      minimumZeroLagCorrelation: 0.60,
      minimumZeroLagAdvantage: 0.10,
      minimumZeroLagBestMonthShare: 0.80,
    });
    expect(exploratory.BASE_SIGNAL_PARAMETERS).toEqual({
      windowPairs: 1440,
      zThreshold: 2,
      minimumShrinkFraction: 0.2,
      cooldownBars: 72,
    });
    expect(exploratory.SIGNAL_PERTURBATIONS).toHaveLength(6);
    expect(exploratory.PHASE_B_GATES).toMatchObject({
      minimumIndependentEvents: 150,
      minimumEventsPerDirection: 50,
      minimumEventMonths: 7,
      maximumSingleMonthShare: 0.2,
      maximumTopThreeMonthShare: 0.5,
      minimumPerturbationDirectionAgreement: 0.9,
      minimumPerturbationJaccard: 0.6,
    });
    expect(exploratory.FROZEN_TRAINING_REPLAY_BUDGET.candidates).toHaveLength(8);
    expect(exploratory.FROZEN_TRAINING_REPLAY_BUDGET).toMatchObject({
      executionStatus: 'FROZEN_NOT_RUN',
      stopAtr: 1.2,
      entryFill: 'next_bar_open',
      acceptanceGates: {
        minimumDesignTrades: 40,
        minimumValidationTrades: 25,
        minimumPooledPf: 1.4,
        minimumStressPf: 1.2,
        minimumAdjacentPassingCandidates: 2,
      },
    });
    expect(exploratory.FROZEN_TRAINING_REPLAY_BUDGET.baselines).toEqual([
      'FIXED_LONG',
      'FIXED_SHORT',
      'SEEDED_RANDOM_DIRECTION_20260727',
      'XBR_ONLY_MEAN_REVERSION',
      'XTI_PLUS_ONE_BAR_SHIFT',
    ]);
    expect(exploratory.RELATIVE_FAMILY_TRIAL_DEBT.priorIdentities).toEqual([
      'NAS100_US30_RELATIVE_DISLOCATION_V1',
      'NAS100_US30_RELATIVE_DISLOCATION_EXPLORATORY_20260726',
    ]);
  });

  test('audits each leg and rejects sealed, off-grid, duplicate, and invalid rows', () => {
    const rows = exactRows(3);
    expect(exploratory.auditRows(rows)).toMatchObject({
      count: 3,
      invalidTimeCount: 0,
      duplicateCount: 0,
      outOfOrderCount: 0,
      offGridCount: 0,
      missingRequiredFieldCount: 0,
      invalidGeometryCount: 0,
      strictValid: true,
    });
    expect(exploratory.auditRows([
      candle(exploratory.PRE_HOLDOUT_TO),
    ]).invalidTimeCount).toBe(1);
    expect(exploratory.auditRows([
      candle(Date.parse(exploratory.DATA_FROM) + 60000),
    ]).offGridCount).toBe(1);
    expect(exploratory.auditRows([rows[0], rows[0]])).toMatchObject({
      duplicateCount: 1,
      outOfOrderCount: 1,
    });
    expect(exploratory.auditRows([
      candle(exploratory.DATA_FROM, 100, { high: 99 }),
    ]).invalidGeometryCount).toBe(1);
    expect(() => exploratory.assertRowsInsideHalfOpenRange([
      candle(exploratory.PRE_HOLDOUT_TO),
    ], exploratory.DATA_FROM, exploratory.PRE_HOLDOUT_TO, 'XBRUSD'))
      .toThrow(/outside the frozen half-open range/);
  });

  test('joins only exact timestamps and reports each leg coverage without filling', () => {
    const start = Date.parse(exploratory.DATA_FROM);
    const xbr = [0, 1, 2].map(
      (index) => candle(start + index * exploratory.TIMEFRAME_MS, 80 + index),
    );
    const xti = [0, 2, 3].map(
      (index) => candle(start + index * exploratory.TIMEFRAME_MS, 70 + index),
    );
    const join = exploratory.joinExactTimestamps(xbr, xti);
    expect(join.pairs.map((pair) => pair.time)).toEqual([
      new Date(start).toISOString(),
      new Date(start + 2 * exploratory.TIMEFRAME_MS).toISOString(),
    ]);
    expect(join.summary).toMatchObject({
      xbrCount: 3,
      xtiCount: 3,
      exactPairCount: 2,
      onlyXbr: 1,
      onlyXti: 1,
      xbrCoverage: 0.666667,
      xtiCoverage: 0.666667,
      alignment: 'exact_timestamp_only_no_fill_no_nearest_no_resample',
    });
  });

  test('builds log changes only across consecutive exact M5 pairs', () => {
    const start = Date.parse(exploratory.DATA_FROM);
    const pairs = [
      joinedPair(start, 0, 100, 50),
      joinedPair(start + exploratory.TIMEFRAME_MS, 1, 101, 51),
      joinedPair(start + 3 * exploratory.TIMEFRAME_MS, 2, 102, 52),
      joinedPair(start + 4 * exploratory.TIMEFRAME_MS, 3, 104, 54),
    ];
    const result = exploratory.buildContinuousLogChanges(pairs);
    expect(result.changes).toHaveLength(2);
    expect(result.excludedGapTransitions).toBe(1);
    expect(result.changes[0]).toMatchObject({
      epoch: start + exploratory.TIMEFRAME_MS,
      pairIndex: 1,
    });
    expect(result.changes[0].xbrChange).toBeCloseTo(Math.log(101 / 100), 12);
    expect(result.changes[0].xtiChange).toBeCloseTo(Math.log(51 / 50), 12);
    expect(result.changes[1].xbrChange).toBeCloseTo(Math.log(104 / 102), 12);
  });

  test('uses the frozen lag convention and can pass A only when zero lag dominates', () => {
    const months = [
      '2025-08', '2025-09', '2025-10', '2025-11',
      '2025-12', '2026-01', '2026-02', '2026-03',
    ];
    const changes = [];
    const pairs = [];
    months.forEach((month, monthIndex) => {
      const nextValue = deterministicValue(100 + monthIndex);
      const start = Date.parse(`${month}-02T00:00:00.000Z`);
      for (let index = 0; index < 40; index += 1) {
        const epoch = start + index * exploratory.TIMEFRAME_MS;
        const value = nextValue();
        changes.push({
          epoch,
          time: new Date(epoch).toISOString(),
          month,
          pairIndex: changes.length,
          xbrChange: value,
          xtiChange: value,
        });
        pairs.push({
          epoch,
          time: new Date(epoch).toISOString(),
        });
      }
    });
    expect(exploratory.correlationAtLag(changes, 0).correlation)
      .toBeCloseTo(1, 12);
    const result = exploratory.evaluateDataAlignment({
      xbrAudit: { strictValid: true },
      xtiAudit: { strictValid: true },
      exactJoin: {
        pairs,
        summary: { exactPairCount: pairs.length },
        rawCoverage: { xbr: 0.99, xti: 0.99 },
      },
      continuousChanges: changes,
      gates: {
        minimumExactPairs: 300,
        minimumJoinCoveragePerLeg: 0.95,
        minimumCalendarMonths: 8,
        minimumZeroLagCorrelation: 0.60,
        minimumZeroLagAdvantage: 0.10,
        minimumZeroLagBestMonthShare: 0.80,
      },
    });
    expect(result.status).toBe('PROCEED_NO_OUTCOME_SIGNAL_FUNNEL');
    expect(result.lagConvention)
      .toBe('corr(XBR change at t, XTI change at t + lagBars * 5m)');
    expect(result.metrics.zeroLagCorrelation).toBe(1);
    expect(result.metrics.zeroLagBestMonthShare).toBe(1);

    const failed = exploratory.evaluateDataAlignment({
      xbrAudit: { strictValid: true },
      xtiAudit: { strictValid: true },
      exactJoin: {
        pairs,
        summary: { exactPairCount: pairs.length },
        rawCoverage: { xbr: 0.99, xti: 0.90 },
      },
      continuousChanges: changes,
      gates: {
        ...exploratory.PHASE_A_GATES,
        minimumExactPairs: 300,
      },
    });
    expect(failed.status).toBe('STOP_DATA_ALIGNMENT');
    expect(failed.blockers).toContain('minimumXtiJoinCoverage');
  });

  test('forbids recursive revenue-path fields while allowing governance fields', () => {
    for (const field of [
      'profitFactor',
      'P/L',
      'pf',
      'roi',
      'MFE',
      'MAE',
      'exitPrice',
      'futureReturn',
      'forward_return',
      'outcome',
    ]) {
      expect(() => exploratory.assertNoOutcomeFields({
        selector: { [field]: 1 },
      })).toThrow(/Forbidden outcome field/);
    }
    expect(exploratory.assertNoOutcomeFields({
      governance: {
        outcomePath: 'NOT_READ',
        noOutcomeFieldsRead: true,
      },
      alignment: { zeroLagCorrelation: 0.7 },
    })).toBe(true);
  });

  test('computes the explicit zero-intercept OLS beta and robust median', () => {
    expect(exploratory.zeroInterceptOlsBeta([
      { xtiChange: 1, xbrChange: 2 },
      { xtiChange: 2, xbrChange: 4 },
      { xtiChange: -1, xbrChange: -2 },
    ])).toBeCloseTo(2, 12);
    expect(exploratory.zeroInterceptOlsBeta([])).toBeNull();
    expect(exploratory.median([3, 1, 2, 4])).toBe(2.5);
    expect(exploratory.median([])).toBeNull();
  });

  test('forms a candidate after exact confirmation without reading candidate prices', () => {
    const start = Date.parse('2025-08-04T00:00:00.000Z');
    const historyResiduals = [-0.001, 0.001, -0.002, 0.002, 0];
    const history = historyResiduals.map((residual, index) => ({
      epoch: start + index * exploratory.TIMEFRAME_MS,
      time: new Date(start + index * exploratory.TIMEFRAME_MS).toISOString(),
      xbrChange: 0.01 + residual,
      xtiChange: 0.01,
    }));
    const currentEpoch = start + 5 * exploratory.TIMEFRAME_MS;
    const current = {
      epoch: currentEpoch,
      time: new Date(currentEpoch).toISOString(),
      xbrChange: 0.014,
      xtiChange: 0.01,
    };
    const confirmation = {
      epoch: currentEpoch + exploratory.TIMEFRAME_MS,
      time: new Date(currentEpoch + exploratory.TIMEFRAME_MS).toISOString(),
      xbrChange: -0.008,
      xtiChange: -0.01,
    };
    const candidate = {
      epoch: currentEpoch + 2 * exploratory.TIMEFRAME_MS,
      time: new Date(currentEpoch + 2 * exploratory.TIMEFRAME_MS).toISOString(),
      pairIndex: 20,
      get close() {
        throw new Error('candidate prices must not be read');
      },
    };
    const result = exploratory.evaluateResidualCandidate({
      history,
      current,
      confirmation,
      candidate,
      parameters: {
        windowPairs: 5,
        zThreshold: 2,
        minimumShrinkFraction: 0.2,
        cooldownBars: 72,
      },
    });
    expect(result.status).toBe('candidate');
    expect(result.event).toMatchObject({
      candidateTime: candidate.time,
      direction: 'SHORT',
      triggerTime: current.time,
      confirmationTime: confirmation.time,
      candidatePairIndex: 20,
    });
    expect(result.event.shrinkFraction).toBeCloseTo(0.5, 6);
  });

  test('rejects wrong confirmation direction and enforces a 72-bar cooldown', () => {
    const start = Date.parse('2025-08-04T00:00:00.000Z');
    const history = [-0.001, 0.001, -0.002, 0.002, 0].map((residual) => ({
      xbrChange: 0.01 + residual,
      xtiChange: 0.01,
    }));
    const current = {
      epoch: start,
      time: new Date(start).toISOString(),
      xbrChange: 0.014,
      xtiChange: 0.01,
    };
    const confirmation = {
      epoch: start + exploratory.TIMEFRAME_MS,
      time: new Date(start + exploratory.TIMEFRAME_MS).toISOString(),
      xbrChange: 0.012,
      xtiChange: 0.01,
    };
    const candidate = {
      epoch: start + 2 * exploratory.TIMEFRAME_MS,
      time: new Date(start + 2 * exploratory.TIMEFRAME_MS).toISOString(),
      pairIndex: 10,
    };
    expect(exploratory.evaluateResidualCandidate({
      history,
      current,
      confirmation,
      candidate,
      parameters: {
        windowPairs: 5,
        zThreshold: 2,
        minimumShrinkFraction: 0.2,
        cooldownBars: 72,
      },
    })).toMatchObject({
      status: 'reject',
      reason: 'xbr_mean_reversion_direction',
    });
    expect(exploratory.cooldownAllows(null, 100, 72)).toBe(true);
    expect(exploratory.cooldownAllows(100, 171, 72)).toBe(false);
    expect(exploratory.cooldownAllows(100, 172, 72)).toBe(true);
  });

  test('requires every distribution gate and all six rebuilt perturbations', () => {
    const baseline = {
      eventCount: 160,
      directionCounts: { LONG: 80, SHORT: 80 },
      eventMonths: 8,
      maximumSingleMonthShare: 0.15,
      topThreeMonthShare: 0.45,
    };
    const perturbationRows = exploratory.SIGNAL_PERTURBATIONS.map((row) => ({
      id: row.id,
      comparison: {
        countRatio: 1,
        directionAgreement: 1,
        jaccard: 0.8,
      },
    }));
    expect(exploratory.evaluateSignalGate({
      baseline,
      perturbationRows,
    }).status).toBe('PERMIT_EXPLORATORY_TRAINING_REPLAY');
    const unstable = perturbationRows.map((row, index) => (
      index === 0
        ? { ...row, comparison: { ...row.comparison, jaccard: 0.59 } }
        : row
    ));
    expect(exploratory.evaluateSignalGate({
      baseline,
      perturbationRows: unstable,
    })).toMatchObject({
      status: 'STOP_SIGNAL_INSTABILITY',
      stabilityPass: false,
    });
    expect(exploratory.evaluateSignalGate({
      baseline,
      perturbationRows: perturbationRows.slice(0, 5),
    }).status).toBe('STOP_SIGNAL_INSTABILITY');
  });

  test('compares rebuilt event sets by count, timestamp, and direction', () => {
    const base = [
      { candidateTime: '2025-08-01T00:00:00.000Z', direction: 'LONG' },
      { candidateTime: '2025-08-01T01:00:00.000Z', direction: 'SHORT' },
    ];
    const changed = [
      { candidateTime: '2025-08-01T00:00:00.000Z', direction: 'LONG' },
      { candidateTime: '2025-08-01T02:00:00.000Z', direction: 'SHORT' },
    ];
    expect(exploratory.compareEventSets(base, changed)).toEqual({
      referenceCount: 2,
      candidateCount: 2,
      countRatio: 1,
      sharedTimes: 1,
      directionAgreement: 1,
      jaccard: 0.333333,
    });
  });

  test('formal frozen cache stops in A and never invokes the Phase B runner', async () => {
    const phaseBRunner = jest.fn();
    const report = await exploratory.runExploration({ phaseBRunner });
    expect(phaseBRunner).not.toHaveBeenCalled();
    expect(report.finalStatus).toBe('STOP_DATA_ALIGNMENT');
    expect(report.phaseB).toMatchObject({
      status: 'NOT_RUN',
      reason: 'phase_a_did_not_pass_data_alignment',
      outcomePath: 'NOT_READ',
    });
    expect(report.phaseC).toMatchObject({
      status: 'FROZEN_NOT_RUN',
      permission: false,
      created: false,
    });
    expect(report.phaseA.metrics.exactPairCount).toBe(43220);
    expect(report.phaseA.metrics.xbrCoverage).toBeCloseTo(0.98897, 5);
    expect(report.phaseA.metrics.xtiCoverage).toBeCloseTo(0.923998, 6);
    expect(report.phaseA.metrics.zeroLagCorrelation).toBeCloseTo(0.35844, 5);
    expect(report.phaseA.blockers).toEqual([
      'minimumXtiJoinCoverage',
      'minimumZeroLagCorrelation',
    ]);
    const march = report.phaseA.metrics.monthlyRows.find(
      (row) => row.month === '2026-03',
    );
    expect(march.correlations.find((row) => row.lagBars === 0).correlation)
      .toBeCloseTo(0.12946, 5);
    expect(report.governance).toMatchObject({
      noOutcomeFieldsRead: true,
      sealedBoundaryRead: false,
      sealedHoldoutFrom: exploratory.PRE_HOLDOUT_TO,
    });
    expect(report.dataIdentity.xbr.openedChunkFiles.every(
      (file) => String(file).slice(0, 7) < '2026-04',
    )).toBe(true);
    expect(report.dataIdentity.xti.openedChunkFiles.every(
      (file) => String(file).slice(0, 7) < '2026-04',
    )).toBe(true);
    expect(exploratory.assertNoOutcomeFields(report)).toBe(true);
  });

  test('injected loaders fail closed if either leg returns a sealed-boundary row', async () => {
    const valid = candle(exploratory.DATA_FROM);
    const sealed = candle(exploratory.PRE_HOLDOUT_TO);
    const loadLeg = jest.fn(({ symbol }) => ({
      rows: symbol === 'XBRUSD' ? [valid] : [valid, sealed],
    }));
    await expect(exploratory.runExploration({ loadLeg }))
      .rejects.toMatchObject({
        code: 'SEALED_BOUNDARY_OR_RANGE_VIOLATION',
      });
  });

  test('write-once report cannot overwrite an existing artifact', () => {
    const directory = fs.mkdtempSync(
      path.join(os.tmpdir(), 'xbr-xti-spread-report-'),
    );
    const outputPath = path.join(directory, 'report.json');
    const report = {
      finalStatus: 'STOP_DATA_ALIGNMENT',
      governance: {
        outcomePath: 'NOT_READ',
        noOutcomeFieldsRead: true,
      },
    };
    expect(exploratory.writeOnceReport(outputPath, report).sha256)
      .toMatch(/^[a-f0-9]{64}$/);
    expect(() => exploratory.writeOnceReport(outputPath, report))
      .toThrow(/EEXIST/);
  });
});
