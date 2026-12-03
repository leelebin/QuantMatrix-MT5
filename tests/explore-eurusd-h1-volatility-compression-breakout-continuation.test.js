'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const exploratory = require(
  '../scripts/explore-eurusd-h1-volatility-compression-breakout-continuation',
);

function candle(epoch, overrides = {}) {
  const close = overrides.close ?? 1.1000;
  return {
    time: new Date(epoch).toISOString(),
    open: overrides.open ?? close,
    high: overrides.high ?? close + 0.0010,
    low: overrides.low ?? close - 0.0010,
    close,
    spread: overrides.spread ?? 10,
    ...overrides,
  };
}

function exactRows(
  count,
  start = Date.parse('2023-01-02T00:00:00.000Z'),
) {
  return Array.from(
    { length: count },
    (_, index) => candle(start + (index * exploratory.HOUR_MS)),
  );
}

function passingBaseline() {
  return {
    eventCount: 240,
    directionCounts: { LONG: 120, SHORT: 120 },
    eventMonths: 30,
    maximumSingleMonthShare: 0.08,
    topThreeMonthShare: 0.22,
  };
}

function passingComparison() {
  return {
    countRatio: 1,
    sameDateDirectionAgreement: 1,
    jaccard: 1,
  };
}

describe('EURUSD H1 session-invariant compression breakout exploratory contract', () => {
  test('freezes identity, boundaries, data gates, signal gates, replay grid and baselines', () => {
    expect(exploratory.RESEARCH_ID)
      .toBe(
        'EURUSD_H1_VOLATILITY_COMPRESSION_BREAKOUT_CONTINUATION_EXPLORATORY_20260727',
      );
    expect(exploratory.SYMBOL).toBe('EURUSD');
    expect(exploratory.TIMEFRAME).toBe('1h');
    expect(exploratory.DATA_FROM).toBe('2022-09-01T00:00:00.000Z');
    expect(exploratory.PRE_HOLDOUT_TO).toBe('2026-01-01T00:00:00.000Z');
    expect(exploratory.SEALED_HOLDOUT_FROM).toBe(exploratory.PRE_HOLDOUT_TO);
    expect(exploratory.PHASE_A_GATES).toEqual({
      minimumRows: 25000,
      minimumDistinctMonths: 36,
      minimumCoverageRate: 0.985,
      minimumExactTransitionRate: 0.985,
      minimumSpreadUsableRate: 0.985,
      minimumAtrUsableRate: 0.985,
      atrPeriod: 14,
      exactH1Only: true,
    });
    expect(exploratory.BASE_SIGNAL_PARAMETERS).toEqual({
      atrPeriod: 14,
      compressionBars: 6,
      historyBars: 1440,
      compressionQuantile: 0.25,
      minimumBodyRangeRatio: 0.65,
      minimumReleaseTrueRangeAtr: 1,
      cooldownBars: 12,
    });
    expect(exploratory.SIGNAL_GATES).toMatchObject({
      minimumIndependentEvents: 180,
      minimumEventsPerDirection: 70,
      minimumEventMonths: 24,
      maximumSingleMonthShare: 0.10,
      maximumTopThreeMonthShare: 0.25,
      minimumPerturbationCountRatio: 0.70,
      maximumPerturbationCountRatio: 1.30,
      requiredSameDateDirectionAgreement: 1,
      minimumPerturbationJaccard: 0.55,
    });
    expect(exploratory.PERTURBATIONS).toHaveLength(8);
    expect(exploratory.TRAINING_REPLAY_CANDIDATES).toHaveLength(8);
    expect(exploratory.BASELINES.map((row) => row.id)).toEqual([
      'FIXED_LONG_ON_BASE_EVENTS',
      'FIXED_SHORT_ON_BASE_EVENTS',
      'FIXED_SEED_RANDOM_DIRECTION_ON_BASE_EVENTS',
      'NO_COMPRESSION_SIMPLE_SIX_BAR_BREAKOUT',
      'SIMPLE_ONE_BAR_MOMENTUM',
    ]);
    expect(exploratory.FROZEN_CONTRACT).toMatchObject({
      sessionInvariant: true,
      timezoneHypotheses: [],
      forwardFill: false,
      nearestNeighbor: false,
      phaseC: {
        evidenceLabel: 'EXPLORATORY_UNTRUSTED',
        designWindow: {
          from: '2022-09-01T00:00:00.000Z',
          to: '2025-01-01T00:00:00.000Z',
        },
        validationWindow: {
          from: '2025-01-01T00:00:00.000Z',
          to: '2026-01-01T00:00:00.000Z',
        },
        finalHoldoutClaimed: false,
        entryFill: 'next_h1_open',
        sameBarBarrierPolicy: 'SL_FIRST_PESSIMISTIC',
      },
    });
  });

  test('rolling compression quantile is causal and excludes compression/decision values', () => {
    const history = Array.from({ length: 1440 }, (_, index) => 1 + (index % 4));
    const values = [
      ...history,
      999,
      999,
      999,
      999,
      999,
      999,
      999,
    ];
    const selected = exploratory.priorCompleteValues(values, 1440, 1440);
    expect(selected).toEqual(history);
    expect(exploratory.quantile(selected, 0.25)).toBe(1.75);
    expect(exploratory.quantile(values.slice(1440), 0.25)).toBe(999);

    const rows = exactRows(1448);
    for (let index = 1440; index <= 1445; index += 1) {
      rows[index] = candle(Date.parse(rows[index].time), {
        open: 1.1000,
        high: 1.1005,
        low: 1.0995,
        close: 1.1000,
      });
    }
    rows[1446] = candle(Date.parse(rows[1446].time), {
      open: 1.1000,
      high: 1.1030,
      low: 1.0998,
      close: 1.1028,
    });
    const entryTime = rows[1447].time;
    const timestampOnly = { time: entryTime };
    for (const field of ['open', 'high', 'low', 'close', 'spread', 'spreadPrice']) {
      Object.defineProperty(timestampOnly, field, {
        enumerable: true,
        get() {
          throw new Error(`candidate field accessed: ${field}`);
        },
      });
    }
    rows[1447] = timestampOnly;
    const normalizedTrueRange = Array(rows.length).fill(1);
    normalizedTrueRange.fill(0.5, 1440, 1446);
    normalizedTrueRange[1446] = 1.2;
    const atrBefore = Array(rows.length).fill(0.001);
    const result = exploratory.buildCandidateAtIndex({
      rows,
      indicators: { normalizedTrueRange, atrBefore },
      decisionIndex: 1446,
    });
    expect(result).toMatchObject({
      status: 'candidate',
      event: {
        candidateTime: entryTime,
        direction: 'LONG',
        compressionThreshold: 1,
        candidatePriceRead: false,
      },
    });
  });

  test('audits exact H1 continuity and detects an internal timestamp gap', () => {
    const complete = exactRows(20);
    const completeAudit = exploratory.auditRows(complete, {
      complete: true,
      missingRanges: [],
      failedRanges: [],
    });
    expect(completeAudit).toMatchObject({
      offGridCount: 0,
      duplicateCount: 0,
      outOfOrderCount: 0,
      gapCount: 0,
      exactTransitionRate: 1,
      manifestCoverageRate: 1,
    });
    expect(exploratory.exactSequence(complete, 0, 19)).toBe(true);

    const gapped = [...complete];
    for (let index = 10; index < gapped.length; index += 1) {
      gapped[index] = candle(
        Date.parse(complete[index].time) + exploratory.HOUR_MS,
      );
    }
    const gapAudit = exploratory.auditRows(gapped, {
      complete: true,
      missingRanges: [],
      failedRanges: [],
    });
    expect(gapAudit.gapCount).toBe(1);
    expect(gapAudit.exactTransitionRate).toBeLessThan(1);
    expect(exploratory.exactSequence(gapped, 0, 19)).toBe(false);
  });

  test('rejects sealed-boundary rows and preserves the half-open pre-holdout range', () => {
    expect(exploratory.assertRowsInsideHalfOpenRange([
      { time: '2025-12-31T23:00:00.000Z' },
    ])).toBe(true);
    expect(() => exploratory.assertRowsInsideHalfOpenRange([
      { time: exploratory.PRE_HOLDOUT_TO },
    ])).toThrow(expect.objectContaining({ code: 'SEALED_BOUNDARY_VIOLATION' }));
  });

  test('forbids outcome aliases before Phase C and Phase-A failure never invokes B/C', async () => {
    for (const field of [
      'PF',
      'P/L',
      'p_l',
      'roi',
      'futureReturn',
      'nextBarClose',
      'profitFactor',
      'MFE',
      'MAE',
      'exitPrice',
      'netR',
    ]) {
      expect(() => exploratory.assertNoOutcomeFields({
        phaseB: { [field]: 1 },
      })).toThrow(/Forbidden outcome field/);
    }

    let signalCalled = false;
    let replayCalled = false;
    const report = await exploratory.runExploration({
      loadWindow: async () => ({
        candles: exactRows(40),
        coverage: {
          complete: true,
          missingRanges: [],
          failedRanges: [],
        },
      }),
      signalRunner: () => {
        signalCalled = true;
        throw new Error('must remain closed');
      },
      replayRunner: () => {
        replayCalled = true;
        throw new Error('must remain closed');
      },
    });
    expect(report).toMatchObject({
      finalStatus: 'STOP_DATA_CONTRACT',
      permissions: {
        phaseBAllowed: false,
        phaseCAllowed: false,
        outcomeFieldsRead: false,
        sealedBoundaryRead: false,
      },
      phaseB: { status: 'NOT_RUN' },
      phaseC: { status: 'NOT_RUN' },
    });
    expect(report.phaseA.blockers).toEqual(expect.arrayContaining([
      'minimumRows',
      'minimumMonths',
    ]));
    expect(signalCalled).toBe(false);
    expect(replayCalled).toBe(false);

    await expect(exploratory.runExploration({
      loadWindow: async () => ({
        candles: [{
          ...candle(Date.parse(exploratory.DATA_FROM)),
          futureReturn: 1,
        }],
        coverage: { complete: true, missingRanges: [], failedRanges: [] },
      }),
    })).rejects.toMatchObject({ code: 'FORBIDDEN_OUTCOME_FIELD' });
  });

  test('enforces the full 12-candidate-bar cooldown', () => {
    expect(exploratory.cooldownAllows(null, 100, 12)).toBe(true);
    expect(exploratory.cooldownAllows(100, 111, 12)).toBe(false);
    expect(exploratory.cooldownAllows(100, 112, 12)).toBe(true);
  });

  test('same-bar stop/target ambiguity is pessimistically resolved stop-first', () => {
    const long = exploratory.resolveBarExit({
      direction: 'LONG',
      stopPrice: 0.99,
      targetPrice: 1.01,
      candle: {
        open: 1,
        high: 1.02,
        low: 0.98,
      },
    });
    const short = exploratory.resolveBarExit({
      direction: 'SHORT',
      stopPrice: 1.01,
      targetPrice: 0.99,
      candle: {
        open: 1,
        high: 1.02,
        low: 0.98,
      },
    });
    expect(long).toMatchObject({
      reason: 'STOP',
      rawExitPrice: 0.99,
      sameBarConflict: true,
    });
    expect(short).toMatchObject({
      reason: 'STOP',
      rawExitPrice: 1.01,
      sameBarConflict: true,
    });
  });

  test('requires all eight perturbations and exact direction agreement', () => {
    const rows = exploratory.PERTURBATIONS.map((perturbation) => ({
      id: perturbation.id,
      comparison: passingComparison(),
    }));
    expect(exploratory.evaluateSignalGate({
      baseline: passingBaseline(),
      perturbationRows: rows,
    })).toMatchObject({
      status: 'PERMIT_EXPLORATORY_UNTRUSTED_TRAINING_REPLAY',
      perturbationSetExact: true,
      distributionPass: true,
      stabilityPass: true,
    });
    expect(exploratory.evaluateSignalGate({
      baseline: passingBaseline(),
      perturbationRows: rows.slice(1),
    }).status).toBe('STOP_SIGNAL_INSTABILITY');
    expect(exploratory.evaluateSignalGate({
      baseline: passingBaseline(),
      perturbationRows: rows.map((row, index) => (
        index === 0
          ? {
            ...row,
            comparison: {
              ...row.comparison,
              sameDateDirectionAgreement: 0.999999,
            },
          }
          : row
      )),
    }).status).toBe('STOP_SIGNAL_INSTABILITY');
  });

  test('event comparison uses date-direction identities and requires shared-date direction equality', () => {
    const comparison = exploratory.compareEventSets(
      [
        {
          cacheLabelDate: '2025-01-02',
          direction: 'LONG',
        },
        {
          cacheLabelDate: '2025-01-03',
          direction: 'SHORT',
        },
      ],
      [
        {
          cacheLabelDate: '2025-01-02',
          direction: 'SHORT',
        },
        {
          cacheLabelDate: '2025-01-03',
          direction: 'SHORT',
        },
      ],
    );
    expect(comparison).toMatchObject({
      sharedDates: 2,
      sameDateDirectionAgreement: 0.5,
      identityIntersection: 1,
      identityUnion: 3,
    });
    expect(comparison.jaccard).toBeCloseTo(1 / 3, 6);
  });

  test('training replay emits every frozen candidate and every baseline without choosing a best', () => {
    const rows = exactRows(
      80,
      Date.parse('2024-12-28T00:00:00.000Z'),
    );
    const baseEvents = [{
      decisionTime: rows[23].time,
      decisionIndex: 23,
      candidateTime: rows[24].time,
      candidateIndex: 24,
      cacheLabelDate: rows[24].time.slice(0, 10),
      cacheLabelMonth: rows[24].time.slice(0, 7),
      direction: 'LONG',
      riskAtr: 0.002,
      candidatePriceRead: false,
    }];
    const replay = exploratory.runTrainingReplay(rows, baseEvents);
    expect(replay).toMatchObject({
      status: 'EXPLORATORY_UNTRUSTED_REPLAY_COMPLETE',
      evidenceLabel: 'EXPLORATORY_UNTRUSTED',
      allCandidatesSaved: true,
      bestCandidateSelected: false,
    });
    expect(replay.candidates).toHaveLength(8);
    expect(replay.candidates.map((row) => row.candidateId))
      .toEqual(exploratory.TRAINING_REPLAY_CANDIDATES.map((row) => row.id));
    expect(replay.baselines).toHaveLength(5);
    expect(replay.baselines.map((row) => row.baselineId))
      .toEqual(exploratory.BASELINES.map((row) => row.id));
    for (const row of replay.candidates) {
      expect(row).toHaveProperty('design.baseline.metrics');
      expect(row).toHaveProperty('design.stress.metrics');
      expect(row).toHaveProperty('validation.baseline.metrics');
      expect(row).toHaveProperty('validation.stress.metrics');
      expect(row.acceptance.status).toMatch(/^EXPLORATORY_UNTRUSTED_/);
    }
  });

  test('write-once report refuses replacement', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'eurusd-h1-compression-'));
    const outputPath = path.join(directory, 'report.json');
    try {
      expect(exploratory.writeOnceReport(outputPath, {
        finalStatus: 'STOP_DATA_CONTRACT',
      }).sha256).toMatch(/^[a-f0-9]{64}$/);
      expect(() => exploratory.writeOnceReport(outputPath, {
        finalStatus: 'EXPLORATORY_UNTRUSTED_REPLAY_COMPLETE',
      })).toThrow(expect.objectContaining({ code: 'WRITE_ONCE_REPORT_EXISTS' }));
      expect(JSON.parse(fs.readFileSync(outputPath, 'utf8'))).toEqual({
        finalStatus: 'STOP_DATA_CONTRACT',
      });
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });
});
