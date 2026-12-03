'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const v1 = require(
  '../scripts/explore-eurusd-h1-24h-failed-range-break-reversion',
);
const research = require(
  '../scripts/explore-eurusd-h1-failed-range-break-continuation-v2',
);

const {
  BASELINES,
  BASE_SIGNAL_PARAMETERS,
  COST_SCENARIOS,
  DATA_FROM,
  DESIGN_WINDOW,
  EVIDENCE_LABEL,
  FINALIST_RULE,
  FROZEN_CONTRACT,
  FROZEN_CONTRACT_SHA256,
  HOUR_MS,
  PERTURBATIONS,
  PHASE_A_GATES,
  PRE_HOLDOUT_TO,
  REPLAY_CANDIDATES,
  RESEARCH_ID,
  SIGNAL_GATES,
  VALIDATION_WINDOW,
  assertNoOutcomeFields,
  assertReportOutcomePermissions,
  assertV1ContractParity,
  baselineEvents,
  buildContinuationFunnel,
  compareFinalistCandidates,
  evaluateReplayAcceptance,
  flipV1EventDirection,
  invertDirection,
  runExploration,
  runSignalFunnel,
  runTrainingReplay,
  selectFutureFinalist,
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
    candle(startEpoch + index * HOUR_MS, closeForIndex(index))
  ));
}

function failedBreakRows(parentDirection = 'SHORT') {
  const rows = exactRows({
    count: 26,
    start: '2024-03-01T00:00:00.000Z',
  });
  if (parentDirection === 'SHORT') {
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
  return rows;
}

function guardedFormation(parentDirection = 'SHORT') {
  const rows = failedBreakRows(parentDirection);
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
  const indicators = v1.buildCausalIndicators(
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

function syntheticEvent({
  candidateTime = '2024-03-02T01:00:00.000Z',
  direction = 'SHORT',
  candidateIndex = 25,
} = {}) {
  return {
    id: `${candidateTime}|${direction}`,
    decisionTime: new Date(
      new Date(candidateTime).getTime() - HOUR_MS,
    ).toISOString(),
    decisionIndex: candidateIndex - 1,
    candidateTime,
    candidateIndex,
    cacheLabelDate: candidateTime.slice(0, 10),
    cacheLabelMonth: candidateTime.slice(0, 7),
    direction,
    riskAtr: 0.001,
    candidatePriceRead: false,
    formationContract: 'v1_formation',
  };
}

function syntheticCandidate({
  id,
  stressPf = 1.2,
  stressNetR = 2,
  baselinePf = 1.2,
  drawdownR = 5,
  eligible = true,
} = {}) {
  return {
    candidateId: id,
    parameters: { id },
    validation: {
      stress: {
        metrics: {
          profitFactor: stressPf,
          netR: stressNetR,
        },
      },
      baseline: {
        metrics: {
          profitFactor: baselinePf,
          maximumDrawdownR: drawdownR,
        },
      },
    },
    acceptance: {
      v1AllGatesPassed: eligible,
      checks: {
        one: eligible,
        two: eligible,
      },
    },
  };
}

function passingReplayResult() {
  return {
    design: {
      baseline: {
        metrics: {
          netR: 5,
        },
      },
    },
    validation: {
      baseline: {
        metrics: {
          tradeCount: 30,
          profitFactor: 1.15,
          netR: 2,
          maximumDrawdownR: 10,
          requiredHalfRows: [
            { half: '2025-H1', hasTrades: true, netR: 1 },
            { half: '2025-H2', hasTrades: true, netR: 1 },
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
}

afterEach(() => {
  jest.restoreAllMocks();
});

describe('frozen adaptive follow-up contract', () => {
  test('freezes identity, selection-overlap warning and unchanged V1 gates', () => {
    expect(RESEARCH_ID).toBe(
      'EURUSD_H1_FAILED_RANGE_BREAK_CONTINUATION_V2_EXPLORATORY_20260729',
    );
    expect(FROZEN_CONTRACT_SHA256).toBe(
      '8486a8bea3f81f163445a6dd902e5d846b9630e77ea13790343012fc0bc7b4c6',
    );
    expect(EVIDENCE_LABEL).toBe('ADAPTIVE_FOLLOWUP_SELECTION_OVERLAP');
    expect(FROZEN_CONTRACT.adaptiveSelection).toMatchObject({
      parentResearchId:
        'EURUSD_H1_24H_FAILED_RANGE_BREAK_REVERSION_EXPLORATORY_20260727',
      selectionOverlap: true,
      independentEdgeEvidence: false,
      cumulativeFamilyTrialDebt: true,
    });
    expect(FROZEN_CONTRACT.input.halfOpen).toEqual({
      from: DATA_FROM,
      toExclusive: PRE_HOLDOUT_TO,
    });
    expect(FROZEN_CONTRACT.input.sealedFrom).toBe(PRE_HOLDOUT_TO);
    expect(FROZEN_CONTRACT.phaseB.v2DirectionContract).toMatchObject({
      upperFailedBreak: 'LONG_original_upper_breach_direction',
      lowerFailedBreak: 'SHORT_original_lower_breach_direction',
      relationshipToV1: 'exact_direction_inverse',
    });
    expect(PHASE_A_GATES).toEqual(v1.PHASE_A_GATES);
    expect(BASE_SIGNAL_PARAMETERS).toEqual(v1.BASE_SIGNAL_PARAMETERS);
    expect(SIGNAL_GATES).toEqual(v1.SIGNAL_GATES);
    expect(PERTURBATIONS).toEqual(v1.PERTURBATIONS);
    expect(REPLAY_CANDIDATES).toEqual(v1.TRAINING_REPLAY_CANDIDATES);
    expect(COST_SCENARIOS).toEqual(v1.COST_SCENARIOS);
    expect(DESIGN_WINDOW).toEqual(v1.DESIGN_WINDOW);
    expect(VALIDATION_WINDOW).toEqual(v1.VALIDATION_WINDOW);
    expect(BASELINES.map((row) => row.id)).toEqual([
      'ORIGINAL_V1_REVERSION_DIRECTION',
      'FIXED_LONG_ON_BASE_EVENTS',
      'FIXED_SHORT_ON_BASE_EVENTS',
      'FIXED_SEED_RANDOM_DIRECTION_ON_BASE_EVENTS',
      'SIMPLE_RANGE_BREAKOUT_CONTINUATION',
    ]);
    expect(FINALIST_RULE.ordering).toEqual([
      'validation_stress_profit_factor_desc',
      'validation_stress_net_r_desc',
      'validation_baseline_profit_factor_desc',
      'validation_baseline_maximum_drawdown_r_asc',
      'candidate_id_asc',
    ]);
    expect(assertV1ContractParity()).toBe(true);
  });
});

describe('causal direction inversion', () => {
  test('inverts only LONG and SHORT and fails closed otherwise', () => {
    expect(invertDirection('LONG')).toBe('SHORT');
    expect(invertDirection('SHORT')).toBe('LONG');
    expect(() => invertDirection('FLAT')).toThrow('unsupported direction');
  });

  test.each([
    ['SHORT', 'LONG'],
    ['LONG', 'SHORT'],
  ])(
    'flips the V1 %s formation to V2 %s without reading candidate prices',
    (parentDirection, expectedDirection) => {
      const { rows, indicators } = guardedFormation(parentDirection);
      const built = v1.buildCandidateAtIndex({
        rows,
        indicators,
        decisionIndex: 24,
        parameters: BASE_SIGNAL_PARAMETERS,
      });
      expect(built.status).toBe('candidate');
      expect(built.event.direction).toBe(parentDirection);
      const flipped = flipV1EventDirection(built.event);
      expect(flipped.direction).toBe(expectedDirection);
      expect(flipped.originalV1Direction).toBe(parentDirection);
      expect(flipped.candidateTime).toBe(rows[25].time);
      expect(flipped.candidatePriceRead).toBe(false);
    },
  );

  test.each([
    ['SHORT', 'LONG'],
    ['LONG', 'SHORT'],
  ])(
    'rebuilds the full V1 formation and reports flipped %s -> %s direction',
    (parentDirection, expectedDirection) => {
      const rows = failedBreakRows(parentDirection);
      const parent = v1.buildSignalFunnel(rows, BASE_SIGNAL_PARAMETERS);
      const followup = buildContinuationFunnel(rows, BASE_SIGNAL_PARAMETERS);
      expect(parent.events).toHaveLength(1);
      expect(followup.events).toHaveLength(1);
      expect(followup.events[0].candidateTime)
        .toBe(parent.events[0].candidateTime);
      expect(followup.events[0].originalV1Direction).toBe(parentDirection);
      expect(followup.events[0].direction).toBe(expectedDirection);
      expect(followup.directionCounts[expectedDirection]).toBe(1);
      expect(followup.directionTransformationAppliedBeforeSummary).toBe(true);
    },
  );

  test('independently rebuilds and flips base plus all eight perturbations', () => {
    const parentEvent = syntheticEvent({ direction: 'SHORT' });
    const builder = jest.spyOn(v1, 'buildSignalFunnel')
      .mockImplementation((rows, parameters) => ({
        parameters,
        rowCount: rows.length,
        rawCandidatesBeforeCooldown: 1,
        rejectionCounts: {},
        eventCount: 1,
        directionCounts: { LONG: 0, SHORT: 1 },
        monthCounts: { '2024-03': 1 },
        eventMonths: 1,
        maximumSingleMonthShare: 1,
        topThreeMonthShare: 1,
        events: [parentEvent],
      }));
    const result = runSignalFunnel([candle(DATA_FROM)]);
    expect(builder).toHaveBeenCalledTimes(1 + PERTURBATIONS.length);
    expect(result.baseline.events[0]).toMatchObject({
      direction: 'LONG',
      originalV1Direction: 'SHORT',
    });
    expect(result.perturbationRows).toHaveLength(8);
    for (const row of result.perturbationRows) {
      expect(row.directionTransformationAppliedBeforeSummaryAndComparison)
        .toBe(true);
      expect(row.events[0]).toMatchObject({
        direction: 'LONG',
        originalV1Direction: 'SHORT',
      });
      expect(row.summary.directionCounts).toEqual({ LONG: 1, SHORT: 0 });
      expect(row.comparison.sharedTimestampDirectionAgreement).toBe(1);
    }
  });

  test('uses original V1 direction as first control and causal range continuation', () => {
    const rows = failedBreakRows('SHORT');
    const baseEvents = buildContinuationFunnel(rows).events;
    const original = baselineEvents(rows, baseEvents, BASELINES[0]);
    const simple = baselineEvents(rows, baseEvents, BASELINES[4]);
    expect(original[0].direction).toBe('SHORT');
    expect(original[0].candidateTime).toBe(baseEvents[0].candidateTime);
    expect(simple).toHaveLength(1);
    expect(simple[0]).toMatchObject({
      direction: 'LONG',
      originalV1Direction: 'SHORT',
      formationContract: 'simple_prior_24H_range_breakout_continuation',
    });
  });
});

describe('Phase B outcome prohibition', () => {
  test.each([
    'P/L',
    'PF',
    'ROI',
    'profitFactor',
    'netR',
    'futureClose',
    'forwardPrice',
    'MFE',
    'MAE',
    'exitPrice',
  ])('rejects forbidden field %s before Phase C', (field) => {
    expect(() => assertNoOutcomeFields({ [field]: 1 }, 'phaseB'))
      .toThrow(/Forbidden outcome field/);
  });

  test('rejects an injected Phase B outcome and never invokes replay', async () => {
    const replayRunner = jest.fn();
    const loadWindow = jest.fn().mockResolvedValue({
      candles: fortyMonthRows(),
      coverage: {
        complete: true,
        missingRanges: [],
        failedRanges: [],
      },
    });
    const signalRunner = jest.fn(() => ({
      status: 'STOP_SIGNAL_INSTABILITY',
      profitFactor: 2,
    }));
    await expect(runExploration({
      loadWindow,
      signalRunner,
      replayRunner,
      historicalCandleStore: {
        getManifestPath: () => path.join(os.tmpdir(), 'not-read-manifest.json'),
      },
    })).rejects.toThrow(/Forbidden outcome field/);
    expect(signalRunner).toHaveBeenCalledTimes(1);
    expect(replayRunner).not.toHaveBeenCalled();
  });
});

describe('conditional replay outputs and deterministic finalist', () => {
  test('emits all eight candidates and all five controls without rescuing failures', () => {
    const result = runTrainingReplay([], []);
    expect(result.status).toBe('STOP_EXPLORATORY_NO_CANDIDATE');
    expect(result.candidates.map((row) => row.candidateId))
      .toEqual(REPLAY_CANDIDATES.map((row) => row.id));
    expect(result.baselines.map((row) => row.baselineId))
      .toEqual(BASELINES.map((row) => row.id));
    expect(result.allCandidatesSaved).toBe(true);
    expect(result.allBaselinesSaved).toBe(true);
    expect(result.originalV1DirectionIsFirstControl).toBe(true);
    expect(result.eligibleCandidateIds).toEqual([]);
    expect(result.finalist).toBeNull();
    expect(result.edgeClaim).toBe(false);
    expect(result.finalHoldoutOpened).toBe(false);
  });

  test('requires every unchanged V1 acceptance gate', () => {
    const accepted = evaluateReplayAcceptance(passingReplayResult());
    expect(accepted).toMatchObject({
      status: 'ADAPTIVE_FOLLOWUP_SELECTION_OVERLAP_ELIGIBLE',
      v1AcceptanceStatus: 'EXPLORATORY_UNTRUSTED_ACCEPT',
      v1AllGatesPassed: true,
    });
    const failed = passingReplayResult();
    failed.validation.stress.metrics.netR = -0.000001;
    expect(evaluateReplayAcceptance(failed)).toMatchObject({
      status: 'ADAPTIVE_FOLLOWUP_SELECTION_OVERLAP_REJECT',
      v1AllGatesPassed: false,
    });
  });

  test('applies the complete deterministic finalist ordering and excludes failures', () => {
    const candidates = [
      syntheticCandidate({
        id: 'z',
        stressPf: 1.2,
        stressNetR: 99,
        baselinePf: 99,
        drawdownR: 0,
      }),
      syntheticCandidate({
        id: 'a',
        stressPf: 1.3,
        stressNetR: 2,
        baselinePf: 9,
        drawdownR: 0,
      }),
      syntheticCandidate({
        id: 'b',
        stressPf: 1.3,
        stressNetR: 3,
        baselinePf: 1,
        drawdownR: 0,
      }),
      syntheticCandidate({
        id: 'c',
        stressPf: 1.3,
        stressNetR: 3,
        baselinePf: 1.2,
        drawdownR: 10,
      }),
      syntheticCandidate({
        id: 'e',
        stressPf: 1.3,
        stressNetR: 3,
        baselinePf: 1.2,
        drawdownR: 5,
      }),
      syntheticCandidate({
        id: 'd',
        stressPf: 1.3,
        stressNetR: 3,
        baselinePf: 1.2,
        drawdownR: 5,
      }),
      syntheticCandidate({
        id: 'ineligible',
        stressPf: 99,
        stressNetR: 99,
        baselinePf: 99,
        drawdownR: 0,
        eligible: false,
      }),
    ];
    const first = selectFutureFinalist(candidates);
    const second = selectFutureFinalist([...candidates].reverse());
    expect(first.eligibleCandidateIds).toEqual(['d', 'e', 'c', 'b', 'a', 'z']);
    expect(first.finalist.candidateId).toBe('d');
    expect(second).toEqual(first);
    expect(candidates.filter((row) => row.acceptance.v1AllGatesPassed)
      .sort(compareFinalistCandidates)
      .map((row) => row.candidateId))
      .toEqual(first.eligibleCandidateIds);
  });
});

describe('sealed execution and write-once evidence', () => {
  test('rejects the sealed boundary before A, B or C can run', async () => {
    const signalRunner = jest.fn();
    const replayRunner = jest.fn();
    await expect(runExploration({
      loadWindow: async () => ({
        candles: [candle(PRE_HOLDOUT_TO)],
        coverage: {
          complete: true,
          missingRanges: [],
          failedRanges: [],
        },
      }),
      signalRunner,
      replayRunner,
      historicalCandleStore: {
        getManifestPath: () => path.join(os.tmpdir(), 'not-read-manifest.json'),
      },
    })).rejects.toMatchObject({
      code: 'SEALED_BOUNDARY_VIOLATION',
    });
    expect(signalRunner).not.toHaveBeenCalled();
    expect(replayRunner).not.toHaveBeenCalled();
  });

  test('permits outcomes only in a gated adaptive Phase C', () => {
    const report = {
      phaseA: { status: 'PASS_DATA_CONTRACT' },
      phaseB: {
        status: 'PERMIT_EXPLORATORY_UNTRUSTED_TRAINING_REPLAY',
      },
      phaseC: {
        status: 'STOP_EXPLORATORY_NO_CANDIDATE',
        candidates: [{ profitFactor: 0.9, netR: -1 }],
      },
    };
    expect(assertReportOutcomePermissions(report)).toEqual({
      passed: true,
      phaseCOutcomeScope:
        'PERMITTED_ADAPTIVE_FOLLOWUP_SELECTION_OVERLAP_ONLY',
    });
    expect(() => assertReportOutcomePermissions({
      ...report,
      phaseB: { status: 'STOP_SIGNAL_INSTABILITY' },
    })).toThrow(/without Phase A and Phase B permission/);
    expect(() => assertReportOutcomePermissions({
      ...report,
      dataIdentity: { profitFactor: 2 },
    })).toThrow(/Forbidden outcome field/);
  });

  test('creates a report once and refuses replacement', () => {
    const directory = fs.mkdtempSync(
      path.join(os.tmpdir(), 'eurusd-continuation-v2-'),
    );
    const outputPath = path.join(directory, 'report.json');
    try {
      const written = writeOnceReport(outputPath, {
        researchId: RESEARCH_ID,
        evidenceLabel: EVIDENCE_LABEL,
      });
      expect(fs.existsSync(outputPath)).toBe(true);
      expect(written.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(() => writeOnceReport(outputPath, {
        researchId: 'replacement',
      })).toThrow('Write-once report already exists');
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });
});
