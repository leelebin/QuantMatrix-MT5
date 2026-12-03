'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const research = require(
  '../scripts/explore-eurusd-h1-24h-failed-range-break-reversion',
);

const {
  BASELINES,
  BASE_SIGNAL_PARAMETERS,
  COST_SCENARIOS,
  DATA_FROM,
  DESIGN_WINDOW,
  EXPLORATORY_ACCEPTANCE,
  FROZEN_CONTRACT,
  FROZEN_CONTRACT_SHA256,
  HOUR_MS,
  PERTURBATIONS,
  PHASE_A_GATES,
  PRE_HOLDOUT_TO,
  RESEARCH_ID,
  SIGNAL_GATES,
  TRAINING_REPLAY_CANDIDATES,
  VALIDATION_WINDOW,
  assertNoOutcomeFields,
  assertReportOutcomePermissions,
  auditRows,
  buildCandidateAtIndex,
  buildCausalIndicators,
  compareEventSets,
  cooldownAllows,
  evaluatePhaseA,
  evaluateReplayAcceptance,
  evaluateSignalGate,
  exactSequence,
  resolveBarExit,
  runExploration,
  runTrainingReplay,
  writeOnceReport,
} = research;

function candle(time, close = 1.1, overrides = {}) {
  return {
    time: new Date(time).toISOString(),
    open: close - 0.0002,
    high: close + 0.001,
    low: close - 0.001,
    close,
    spread: 2,
    spreadPrice: null,
    ...overrides,
  };
}

function exactRows({
  count,
  start = '2024-01-01T00:00:00.000Z',
  closeForIndex = () => 1.1,
} = {}) {
  const startEpoch = new Date(start).getTime();
  return Array.from({ length: count }, (_, index) => (
    candle(
      startEpoch + index * HOUR_MS,
      closeForIndex(index),
    )
  ));
}

function failedBreakFixture(direction = 'SHORT', labelShiftMs = 0) {
  const start = new Date(
    new Date('2024-03-01T00:00:00.000Z').getTime() + labelShiftMs,
  ).toISOString();
  const rows = exactRows({ count: 26, start });
  if (direction === 'SHORT') {
    rows[24] = candle(rows[24].time, 1.1004, {
      open: 1.1008,
      high: 1.1020,
      low: 1.1000,
      close: 1.1004,
    });
  } else {
    rows[24] = candle(rows[24].time, 1.0996, {
      open: 1.0992,
      high: 1.1000,
      low: 1.0980,
      close: 1.0996,
    });
  }
  const candidateTime = rows[25].time;
  const guardedCandidate = { time: candidateTime };
  for (const field of ['open', 'high', 'low', 'close', 'spread', 'spreadPrice']) {
    Object.defineProperty(guardedCandidate, field, {
      enumerable: true,
      get() {
        throw new Error(`candidate ${field} was read`);
      },
    });
  }
  rows[25] = guardedCandidate;
  const indicators = buildCausalIndicators(
    rows,
    BASE_SIGNAL_PARAMETERS.atrPeriod,
    24,
  );
  return { rows, indicators };
}

function fortyMonthRows() {
  const rows = [];
  for (let monthOffset = 0; monthOffset < 40; monthOffset += 1) {
    const start = Date.UTC(2022, 8 + monthOffset, 1, 0, 0, 0, 0);
    for (let hour = 0; hour < 450; hour += 1) {
      rows.push(candle(start + hour * HOUR_MS));
    }
  }
  return rows;
}

describe('frozen research contract', () => {
  test('freezes the requested identity, A/B gates, replay matrix and baselines', () => {
    expect(RESEARCH_ID).toBe(
      'EURUSD_H1_24H_FAILED_RANGE_BREAK_REVERSION_EXPLORATORY_20260727',
    );
    expect(FROZEN_CONTRACT_SHA256).toBe(
      'a6a637a557a3a8589f90b8674b63a3e1770ba0e17f0bfa845997ef5584736475',
    );
    expect(FROZEN_CONTRACT.input.halfOpen).toEqual({
      from: DATA_FROM,
      toExclusive: PRE_HOLDOUT_TO,
    });
    expect(FROZEN_CONTRACT.input.sealedFrom).toBe(PRE_HOLDOUT_TO);
    expect(PHASE_A_GATES).toMatchObject({
      minimumValidRows: 18000,
      minimumDistinctMonths: 36,
      minimumManifestCoverageRate: 0.985,
      minimumExactTransitionRate: 0.985,
      minimumSpreadUsableRate: 0.985,
      minimumAtrUsableRate: 0.985,
      maximumDuplicateCount: 0,
      maximumOffGridCount: 0,
      maximumInvalidGeometryCount: 0,
    });
    expect(BASE_SIGNAL_PARAMETERS).toEqual({
      atrPeriod: 14,
      priorRangeBars: 24,
      minimumBreachAtr: 0.05,
      minimumReclaimInsideAtr: 0.05,
      minimumWickToBodyRatio: 0.75,
      cooldownCandidateBars: 12,
    });
    expect(SIGNAL_GATES).toMatchObject({
      minimumIndependentEvents: 100,
      minimumEventsPerDirection: 35,
      minimumEventMonths: 24,
      maximumSingleMonthShare: 0.12,
      maximumTopThreeMonthShare: 0.28,
      minimumPerturbationCountRatio: 0.65,
      maximumPerturbationCountRatio: 1.35,
      requiredSharedTimestampDirectionAgreement: 1,
      minimumPerturbationJaccard: 0.45,
    });
    expect(PERTURBATIONS).toHaveLength(8);
    expect(TRAINING_REPLAY_CANDIDATES).toHaveLength(8);
    expect(BASELINES.map((row) => row.id)).toEqual([
      'FIXED_LONG_ON_BASE_EVENTS',
      'FIXED_SHORT_ON_BASE_EVENTS',
      'FIXED_SEED_RANDOM_DIRECTION_ON_BASE_EVENTS',
      'SIMPLE_PRIOR_RANGE_TOUCH_REVERSION',
      'SIMPLE_ONE_BAR_REVERSAL',
    ]);
    expect(DESIGN_WINDOW).toEqual({
      from: DATA_FROM,
      toExclusive: '2025-01-01T00:00:00.000Z',
    });
    expect(VALIDATION_WINDOW).toEqual({
      from: '2025-01-01T00:00:00.000Z',
      toExclusive: PRE_HOLDOUT_TO,
    });
    expect(COST_SCENARIOS).toEqual({
      baseline: {
        id: 'BASELINE_ACTUAL_SPREAD_SLIPPAGE_0_00002_PER_SIDE',
        spreadMultiplier: 1,
        slippagePerSidePrice: 0.00002,
      },
      stress: {
        id: 'STRESS_1_5X_ACTUAL_SPREAD_SLIPPAGE_0_00004_PER_SIDE',
        spreadMultiplier: 1.5,
        slippagePerSidePrice: 0.00004,
      },
    });
    expect(Object.isFrozen(FROZEN_CONTRACT.phaseC.acceptance)).toBe(true);
  });
});

describe('Phase A data contract', () => {
  test('audits valid rows, exact continuity, spread and causal ATR availability', () => {
    const rows = exactRows({ count: 40 });
    const audit = auditRows(rows, {
      complete: true,
      missingRanges: [],
      failedRanges: [],
    });
    expect(audit).toMatchObject({
      rawRowCount: 40,
      validRowCount: 40,
      distinctValidMonths: 1,
      invalidTimeCount: 0,
      duplicateCount: 0,
      outOfOrderCount: 0,
      offGridCount: 0,
      missingOhlcCount: 0,
      invalidGeometryCount: 0,
      spreadUsableRate: 1,
      atrUsableRate: 1,
      exactTransitionRate: 1,
      manifestCoverageRate: 1,
    });
    const smallGates = {
      ...PHASE_A_GATES,
      minimumValidRows: 40,
      minimumDistinctMonths: 1,
    };
    expect(evaluatePhaseA(audit, smallGates).status)
      .toBe('PASS_DATA_CONTRACT');
  });

  test('fails duplicate, off-grid, invalid geometry and missing spread closed', () => {
    const rows = exactRows({ count: 30 });
    rows[2] = { ...rows[1] };
    rows[4] = {
      ...rows[4],
      time: new Date(
        new Date(rows[4].time).getTime() + 30 * 60 * 1000,
      ).toISOString(),
    };
    rows[6] = {
      ...rows[6],
      high: rows[6].low - 0.001,
    };
    rows[8] = {
      ...rows[8],
      spread: null,
      spreadPrice: null,
    };
    const audit = auditRows(rows, {
      complete: true,
      missingRanges: [],
      failedRanges: [],
    });
    expect(audit.duplicateCount).toBeGreaterThan(0);
    expect(audit.offGridCount).toBeGreaterThan(0);
    expect(audit.invalidGeometryCount).toBe(1);
    expect(audit.validRowCount).toBeLessThan(rows.length);
    expect(evaluatePhaseA(audit).status).toBe('STOP_DATA_CONTRACT');
  });

  test('records an exact-H1 gap and exactSequence rejects crossing it', () => {
    const rows = exactRows({ count: 30 });
    const shiftedStart = new Date(rows[10].time).getTime() + HOUR_MS;
    for (let index = 10; index < rows.length; index += 1) {
      rows[index] = {
        ...rows[index],
        time: new Date(
          shiftedStart + (index - 10) * HOUR_MS,
        ).toISOString(),
      };
    }
    const audit = auditRows(rows, {
      complete: true,
      missingRanges: [],
      failedRanges: [],
    });
    expect(audit.gapCount).toBe(1);
    expect(audit.exactTransitionCount).toBe(28);
    expect(exactSequence(rows, 0, 9)).toBe(true);
    expect(exactSequence(rows, 0, 10)).toBe(false);
    expect(exactSequence(rows, 10, 29)).toBe(true);
  });
});

describe('causal no-outcome Phase B', () => {
  test('uses only prior ATR/range values and never reads candidate prices', () => {
    const shortFixture = failedBreakFixture('SHORT');
    const shortResult = buildCandidateAtIndex({
      ...shortFixture,
      decisionIndex: 24,
    });
    expect(shortResult.status).toBe('candidate');
    expect(shortResult.event).toMatchObject({
      direction: 'SHORT',
      decisionIndex: 24,
      candidateIndex: 25,
      candidatePriceRead: false,
      referenceRangeHigh: 1.101,
      referenceRangeLow: 1.099,
    });

    const longFixture = failedBreakFixture('LONG');
    const longResult = buildCandidateAtIndex({
      ...longFixture,
      decisionIndex: 24,
    });
    expect(longResult.status).toBe('candidate');
    expect(longResult.event.direction).toBe('LONG');
  });

  test('rejects a candidate when any prior-range or next timestamp transition has a gap', () => {
    const fixture = failedBreakFixture('SHORT');
    const candidateTime = fixture.rows[25].time;
    const shiftedCandidate = { time: new Date(
      new Date(candidateTime).getTime() + HOUR_MS,
    ).toISOString() };
    for (const field of ['open', 'high', 'low', 'close', 'spread', 'spreadPrice']) {
      Object.defineProperty(shiftedCandidate, field, {
        get() {
          throw new Error(`gapped candidate ${field} was read`);
        },
      });
    }
    fixture.rows[25] = shiftedCandidate;
    const result = buildCandidateAtIndex({
      ...fixture,
      decisionIndex: 24,
    });
    expect(result).toEqual({
      status: 'reject',
      reason: 'non_exact_h1_sequence',
    });
  });

  test('common constant label shift preserves candidate index and direction', () => {
    const base = failedBreakFixture('SHORT', 0);
    const shifted = failedBreakFixture('SHORT', 37 * 60 * 1000);
    const left = buildCandidateAtIndex({
      ...base,
      decisionIndex: 24,
    });
    const right = buildCandidateAtIndex({
      ...shifted,
      decisionIndex: 24,
    });
    expect(left.status).toBe('candidate');
    expect(right.status).toBe('candidate');
    expect(right.event.candidateIndex).toBe(left.event.candidateIndex);
    expect(right.event.direction).toBe(left.event.direction);
  });

  test('enforces the frozen 12-candidate-bar cooldown', () => {
    expect(cooldownAllows(null, 10, 12)).toBe(true);
    expect(cooldownAllows(10, 21, 12)).toBe(false);
    expect(cooldownAllows(10, 22, 12)).toBe(true);
  });

  test('compares exact candidate timestamps and requires direction equality', () => {
    const reference = [
      {
        candidateTime: '2024-01-01T01:00:00.000Z',
        direction: 'LONG',
      },
      {
        candidateTime: '2024-01-02T01:00:00.000Z',
        direction: 'SHORT',
      },
    ];
    const same = compareEventSets(reference, reference);
    expect(same).toMatchObject({
      countRatio: 1,
      sharedTimestampDirectionAgreement: 1,
      jaccard: 1,
    });
    const changed = compareEventSets(reference, [
      reference[0],
      { ...reference[1], direction: 'LONG' },
    ]);
    expect(changed.sharedTimestampDirectionAgreement).toBe(0.5);
    expect(changed.jaccard).toBeCloseTo(1 / 3, 6);
  });

  test('requires all eight perturbations and every frozen stability gate', () => {
    const baseline = {
      eventCount: 100,
      directionCounts: { LONG: 50, SHORT: 50 },
      eventMonths: 24,
      maximumSingleMonthShare: 0.1,
      topThreeMonthShare: 0.25,
    };
    const perturbationRows = PERTURBATIONS.map(({ id }) => ({
      id,
      comparison: {
        countRatio: 1,
        sharedTimestampDirectionAgreement: 1,
        jaccard: 1,
      },
    }));
    expect(evaluateSignalGate({ baseline, perturbationRows }).status)
      .toBe('PERMIT_EXPLORATORY_UNTRUSTED_TRAINING_REPLAY');
    expect(evaluateSignalGate({
      baseline,
      perturbationRows: perturbationRows.slice(1),
    }).status).toBe('STOP_SIGNAL_INSTABILITY');
    perturbationRows[0] = {
      ...perturbationRows[0],
      comparison: {
        ...perturbationRows[0].comparison,
        sharedTimestampDirectionAgreement: 0.99,
      },
    };
    expect(evaluateSignalGate({ baseline, perturbationRows }).status)
      .toBe('STOP_SIGNAL_INSTABILITY');
  });

  test.each([
    'P/L',
    'PF',
    'ROI',
    'profitFactor',
    'netR',
    'futureClose',
    'forwardPrice',
    'nextBarClose',
    'nextCandleClose',
    'MFE',
    'MAE',
    'exitPrice',
    'targetHit',
    'stopHit',
    'reward',
    'return',
  ])('rejects forbidden pre-Phase-C outcome field %s', (field) => {
    expect(() => assertNoOutcomeFields({ [field]: 1 }))
      .toThrow('Forbidden outcome field');
  });

  test('permits outcome fields only in an authorized exploratory Phase C', () => {
    const authorized = {
      frozenContract: FROZEN_CONTRACT,
      phaseA: { status: 'PASS_DATA_CONTRACT' },
      phaseB: {
        status: 'PERMIT_EXPLORATORY_UNTRUSTED_TRAINING_REPLAY',
      },
      phaseC: {
        status: 'EXPLORATORY_UNTRUSTED_REPLAY_COMPLETE',
        candidates: [{ profitFactor: 1.2, netR: 1 }],
      },
    };
    expect(assertReportOutcomePermissions(authorized)).toMatchObject({
      passed: true,
      phaseCOutcomeScope: 'PERMITTED_EXPLORATORY_UNTRUSTED_ONLY',
    });
    expect(() => assertReportOutcomePermissions({
      ...authorized,
      phaseA: { status: 'STOP_DATA_CONTRACT' },
    })).toThrow('without Phase A and Phase B permission');
    expect(() => assertReportOutcomePermissions({
      frozenContract: FROZEN_CONTRACT,
      phaseA: { status: 'STOP_DATA_CONTRACT' },
      phaseB: { status: 'NOT_RUN_DATA_CONTRACT_FAILED' },
      phaseC: {
        status: 'NOT_RUN',
        profitFactor: 1.2,
      },
    })).toThrow('outside permitted Phase C');
  });
});

describe('conditional exploratory replay', () => {
  test('resolves same-bar target/stop ambiguity pessimistically stop-first', () => {
    const result = resolveBarExit({
      direction: 'LONG',
      stopPrice: 1.099,
      targetPrice: 1.101,
      candle: {
        open: 1.1,
        high: 1.102,
        low: 1.098,
      },
    });
    expect(result).toMatchObject({
      reason: 'SAME_BAR_STOP_FIRST',
      rawExitPrice: 1.099,
      sameBarConflict: true,
    });
  });

  test('requires positive 2025 H1 and H2, plus every other acceptance gate', () => {
    const accepted = {
      design: {
        baseline: { metrics: { netR: 2 } },
      },
      validation: {
        baseline: {
          metrics: {
            tradeCount: 30,
            profitFactor: 1.15,
            netR: 1,
            maximumDrawdownR: 10,
            requiredHalfRows: [
              { half: '2025-H1', hasTrades: true, netR: 0.5 },
              { half: '2025-H2', hasTrades: true, netR: 0.5 },
            ],
          },
        },
        stress: {
          metrics: {
            profitFactor: 1,
            netR: 0,
          },
        },
      },
    };
    expect(evaluateReplayAcceptance(accepted).status)
      .toBe('EXPLORATORY_UNTRUSTED_ACCEPT');
    accepted.validation.baseline.metrics.requiredHalfRows[1].netR = 0;
    expect(evaluateReplayAcceptance(accepted).status)
      .toBe('EXPLORATORY_UNTRUSTED_REJECT');
  });

  test('emits all eight candidates and all five baselines without a finalist', () => {
    const rows = exactRows({
      count: 120,
      start: '2024-01-01T00:00:00.000Z',
    });
    const result = runTrainingReplay(rows, []);
    expect(result.status).toBe('EXPLORATORY_UNTRUSTED_REPLAY_COMPLETE');
    expect(result.candidates).toHaveLength(8);
    expect(result.baselines).toHaveLength(5);
    expect(result.allCandidatesSaved).toBe(true);
    expect(result.allBaselinesSaved).toBe(true);
    expect(result.bestCandidateSelected).toBe(false);
    expect(result.finalist).toBeNull();
    expect(result.edgeClaim).toBe(false);
  });
});

describe('sealed execution order and write-once evidence', () => {
  test('rejects a row at the sealed boundary before invoking A/B outcomes', async () => {
    const signalRunner = jest.fn();
    const replayRunner = jest.fn();
    let requestSeen = null;
    await expect(runExploration({
      loadWindow: async (request) => {
        requestSeen = request;
        return {
          candles: [candle(PRE_HOLDOUT_TO)],
          coverage: {
            complete: true,
            missingRanges: [],
            failedRanges: [],
          },
        };
      },
      signalRunner,
      replayRunner,
    })).rejects.toMatchObject({
      code: 'SEALED_BOUNDARY_VIOLATION',
    });
    expect(requestSeen).toEqual({
      symbol: 'EURUSD',
      timeframe: '1h',
      from: DATA_FROM,
      to: PRE_HOLDOUT_TO,
    });
    expect(signalRunner).not.toHaveBeenCalled();
    expect(replayRunner).not.toHaveBeenCalled();
  });

  test('Phase A failure does not invoke the signal or replay runners', async () => {
    const signalRunner = jest.fn();
    const replayRunner = jest.fn();
    const report = await runExploration({
      loadWindow: async () => ({
        candles: exactRows({
          count: 100,
          start: '2023-01-01T00:00:00.000Z',
        }),
        coverage: {
          complete: true,
          missingRanges: [],
          failedRanges: [],
        },
      }),
      signalRunner,
      replayRunner,
    });
    expect(report.finalStatus).toBe('STOP_DATA_CONTRACT');
    expect(report.phaseB.status).toBe('NOT_RUN_DATA_CONTRACT_FAILED');
    expect(report.phaseC.status).toBe('NOT_RUN');
    expect(report.outcomeAudit.phaseCOutcomeScope).toBe('NOT_OPENED');
    expect(signalRunner).not.toHaveBeenCalled();
    expect(replayRunner).not.toHaveBeenCalled();
  });

  test('Phase B stop prevents Phase C even when Phase A passes', async () => {
    const signalRunner = jest.fn(() => ({
      status: 'STOP_SIGNAL_INSTABILITY',
      baseline: {
        events: [],
        eventCount: 0,
        directionCounts: { LONG: 0, SHORT: 0 },
      },
      perturbationRows: [],
      gate: { status: 'STOP_SIGNAL_INSTABILITY' },
      noOutcomeFieldsRead: true,
    }));
    const replayRunner = jest.fn();
    const report = await runExploration({
      loadWindow: async () => ({
        candles: fortyMonthRows(),
        coverage: {
          complete: true,
          missingRanges: [],
          failedRanges: [],
        },
      }),
      signalRunner,
      replayRunner,
    });
    expect(report.phaseA.status).toBe('PASS_DATA_CONTRACT');
    expect(report.phaseB.status).toBe('STOP_SIGNAL_INSTABILITY');
    expect(report.phaseC.status).toBe('NOT_RUN');
    expect(report.finalStatus).toBe('STOP_SIGNAL_INSTABILITY');
    expect(signalRunner).toHaveBeenCalledTimes(1);
    expect(replayRunner).not.toHaveBeenCalled();
  });

  test('creates a report once and refuses replacement', () => {
    const tempDirectory = fs.mkdtempSync(
      path.join(os.tmpdir(), 'eurusd-failed-range-report-'),
    );
    const outputPath = path.join(tempDirectory, 'report.json');
    try {
      const first = writeOnceReport(outputPath, {
        researchId: RESEARCH_ID,
        finalStatus: 'STOP_DATA_CONTRACT',
      });
      expect(first.sha256).toMatch(/^[a-f0-9]{64}$/);
      expect(() => writeOnceReport(outputPath, { replacement: true }))
        .toThrow('Write-once report already exists');
      expect(JSON.parse(fs.readFileSync(outputPath, 'utf8'))).toEqual({
        researchId: RESEARCH_ID,
        finalStatus: 'STOP_DATA_CONTRACT',
      });
    } finally {
      fs.rmSync(tempDirectory, { recursive: true, force: true });
    }
  });
});
