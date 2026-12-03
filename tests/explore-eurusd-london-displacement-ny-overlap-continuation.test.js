const fs = require('fs');
const os = require('os');
const path = require('path');

const exploratory = require('../scripts/explore-eurusd-london-displacement-ny-overlap-continuation');

function rawCandle(time, overrides = {}) {
  return {
    time,
    open: 1.08,
    high: 1.081,
    low: 1.079,
    close: 1.0805,
    tickVolume: 100,
    spread: 12,
    ...overrides,
  };
}

function mappedHour(hour, overrides = {}) {
  const epoch = Date.UTC(2025, 0, 15, hour);
  return {
    ...rawCandle(new Date(epoch).toISOString()),
    rawTime: new Date(epoch).toISOString(),
    mappedEpoch: epoch,
    mappedTime: new Date(epoch).toISOString(),
    dstRegime: 'LONDON_STANDARD',
    london: {
      date: '2025-01-15',
      weekday: 3,
      hour,
      minute: 0,
      minuteOfDay: hour * 60,
    },
    ...overrides,
  };
}

function completeHourMap() {
  const byHour = new Map([
    [7, mappedHour(7, {
      open: 1.08,
      high: 1.0805,
      low: 1.0798,
      close: 1.0804,
    })],
    [8, mappedHour(8, {
      open: 1.0804,
      high: 1.0812,
      low: 1.0802,
      close: 1.081,
    })],
    [9, mappedHour(9, {
      open: 1.081,
      high: 1.082,
      low: 1.0808,
      close: 1.0818,
    })],
    [10, mappedHour(10, {
      open: 1.0818,
      high: 1.083,
      low: 1.0816,
      close: 1.0828,
    })],
    [11, mappedHour(11, {
      open: 1.0828,
      high: 1.0831,
      low: 1.082,
      close: 1.0824,
    })],
  ]);
  return byHour;
}

function passingChecks() {
  return Object.fromEntries(
    exploratory.TIME_SELECTION_CATEGORIES.map((category) => [category, true]),
  );
}

describe('EURUSD London displacement / New York overlap no-outcome contract', () => {
  test('freezes H1 input and a half-open final holdout boundary', () => {
    expect(exploratory.RESEARCH_ID)
      .toBe('EURUSD_LONDON_DISPLACEMENT_NY_OVERLAP_CONTINUATION_EXPLORATORY_20260727');
    expect(exploratory.SYMBOL).toBe('EURUSD');
    expect(exploratory.TIMEFRAME).toBe('1h');
    expect(exploratory.DATA_FROM).toBe('2022-06-21T14:00:00.000Z');
    expect(exploratory.ANALYSIS_FROM).toBe('2022-09-01T00:00:00.000Z');
    expect(exploratory.PRE_HOLDOUT_TO).toBe('2026-01-01T00:00:00.000Z');
    expect(exploratory.SEALED_HOLDOUT_FROM).toBe(exploratory.PRE_HOLDOUT_TO);
  });

  test('freezes the previously declared signal and support thresholds', () => {
    expect(exploratory.SIGNAL_CONTRACT).toMatchObject({
      rollingSessions: 60,
      atrPeriod: 14,
      londonStartHour: 7,
      londonEndHourExclusive: 11,
      confirmationHour: 11,
      decisionHour: 12,
      displacementQuantile: 0.70,
      minimumDirectionalCloseLocation: 0.75,
      minimumRetainedDisplacementFraction: 0.50,
      dailyMaximumEvents: 1,
    });
    expect(exploratory.SIGNAL_CONTRACT.timePerturbationHours).toEqual([-1, 1]);
    expect(exploratory.PHASE_B_GATES).toEqual({
      minimumConfirmedIndependentEvents: 180,
      minimumEventsPerDirection: 60,
      minimumEventMonths: 24,
      maximumSingleMonthShare: 0.10,
      minimumTimePerturbationJaccard: 0.65,
    });
  });

  test('maps Helsinki winter and summer broker wall clocks into London time', () => {
    const hypothesis = exploratory.TIME_HYPOTHESES.find(
      (row) => row.id === 'BROKER_EET_EEST_EUROPE_HELSINKI',
    );
    const winter = exploratory.mapCacheTimestamp('2025-01-15T09:00:00.000Z', hypothesis);
    const summer = exploratory.mapCacheTimestamp('2025-07-15T09:00:00.000Z', hypothesis);

    expect(new Date(winter).toISOString()).toBe('2025-01-15T07:00:00.000Z');
    expect(new Date(summer).toISOString()).toBe('2025-07-15T06:00:00.000Z');
    expect(exploratory.londonParts(winter).hour).toBe(7);
    expect(exploratory.londonParts(summer).hour).toBe(7);
  });

  test('fails closed for nonexistent and ambiguous Helsinki wall clocks', () => {
    expect(exploratory.resolveUniqueWallClockEpoch({
      year: 2025,
      month: 3,
      day: 30,
      hour: 3,
      minute: 30,
    }).status).toBe('NONEXISTENT_LOCAL_TIME');
    expect(exploratory.resolveUniqueWallClockEpoch({
      year: 2025,
      month: 10,
      day: 26,
      hour: 3,
      minute: 30,
    }).status).toBe('AMBIGUOUS_LOCAL_TIME');
  });

  test('rejects all outcome, forward-path, MFE/MAE and exit aliases', () => {
    const aliases = [
      'PF',
      'P/L',
      'p_l',
      'roi',
      'return',
      'futureReturn',
      'profitFactor',
      'mfe',
      'mae',
      'exit',
      'exitPrice',
      'lookaheadMove',
    ];
    for (const alias of aliases) {
      expect(() => exploratory.assertNoOutcomeFields({
        phaseA: { [alias]: 1 },
      })).toThrow(/Forbidden outcome field/);
    }
    expect(() => exploratory.assertNoOutcomeFields({
      governance: {
        outcomePath: 'NOT_READ',
        outcomeFieldsPresent: false,
        noOutcomeFieldsRead: true,
      },
    })).not.toThrow();
  });

  test('time selection cannot use an outcome-derived category or field', () => {
    expect(() => exploratory.selectTimeContract([
      {
        id: 'BAD_FIELD',
        allPass: true,
        checks: passingChecks(),
        profitFactor: 99,
      },
    ])).toThrow(/Forbidden outcome field/);
    expect(() => exploratory.selectTimeContract([
      {
        id: 'BAD_CATEGORY',
        allPass: true,
        checks: { ...passingChecks(), pnlScore: true },
      },
    ])).toThrow();
  });

  test('selects a clock only when exactly one independent diagnostic passes', () => {
    const failedChecks = { ...passingChecks(), weekendClosurePattern: false };
    expect(exploratory.selectTimeContract([
      { id: 'A', allPass: false, checks: failedChecks },
      { id: 'B', allPass: true, checks: passingChecks() },
    ])).toMatchObject({
      status: 'PASS_UNIQUE_EMPIRICAL_TIME_CONTRACT',
      selectedHypothesisId: 'B',
      passingCount: 1,
    });
    expect(exploratory.selectTimeContract([
      { id: 'A', allPass: true, checks: passingChecks() },
      { id: 'B', allPass: true, checks: passingChecks() },
    ])).toMatchObject({
      status: 'STOP_DATA_CONTRACT',
      selectedHypothesisId: null,
      passingCount: 2,
    });
  });

  test('requires every H1 displacement and confirmation bar plus the decision timestamp', () => {
    const byHour = completeHourMap();
    const decisionEpoch = Date.UTC(2025, 0, 15, 12);
    const complete = exploratory.sessionFromHourMap({
      date: '2025-01-15',
      byHour,
      epochSet: new Set([decisionEpoch]),
      atrBefore: 0.002,
    });
    expect(complete).toMatchObject({
      direction: 'LONG',
      decisionTimestampExists: true,
      decisionPriceRead: false,
      midpointHeld: true,
    });

    const missingConfirmation = new Map(byHour);
    missingConfirmation.delete(11);
    expect(exploratory.sessionFromHourMap({
      date: '2025-01-15',
      byHour: missingConfirmation,
      epochSet: new Set([decisionEpoch]),
      atrBefore: 0.002,
    })).toBeNull();
    expect(exploratory.sessionFromHourMap({
      date: '2025-01-15',
      byHour,
      epochSet: new Set(),
      atrBefore: 0.002,
    })).toBeNull();
  });

  test('uses only prior 60 complete sessions for the rolling threshold', () => {
    const sessions = Array.from({ length: 65 }, (_, index) => ({
      date: `D${String(index).padStart(2, '0')}`,
      decisionEpoch: index * 3600000,
      normalizedDisplacement: index + 1,
    }));
    const history = exploratory.previousCompleteSessions(sessions, 60, 60);
    expect(history).toHaveLength(60);
    expect(history[0].date).toBe('D00');
    expect(history.at(-1).date).toBe('D59');
    expect(history.some((row) => row.date === 'D60')).toBe(false);

    const session = {
      normalizedDisplacement: 100,
      directionCloseLocation: 0.8,
      retainedDisplacementFraction: 0.6,
      midpointHeld: true,
      decisionTimestampExists: true,
      decisionPriceRead: false,
    };
    expect(exploratory.evaluateSessionAgainstHistory(session, history))
      .toMatchObject({
        rollingReady: true,
        displacementPassed: true,
        closeLocationPassed: true,
        confirmationPassed: true,
        passed: true,
      });
    expect(exploratory.evaluateSessionAgainstHistory({
      ...session,
      retainedDisplacementFraction: 0.49,
    }, history).passed).toBe(false);
  });

  test('implements a deterministic top-30-percent rolling threshold', () => {
    expect(exploratory.quantile([1, 2, 3, 4, 5], 0.70)).toBeCloseTo(3.8, 12);
    expect(exploratory.quantile([1], 0.70)).toBe(1);
    expect(exploratory.quantile([], 0.70)).toBeNull();
  });

  test('enforces one independent event per London date', () => {
    expect(exploratory.assertDailyEventLimit([
      { date: '2025-01-15' },
      { date: '2025-01-16' },
    ])).toBe(true);
    expect(() => exploratory.assertDailyEventLimit([
      { date: '2025-01-15' },
      { date: '2025-01-15' },
    ])).toThrow(/Daily event limit exceeded/);
  });

  test('time perturbation overlap uses date and direction together', () => {
    const comparison = exploratory.compareEventSets(
      [
        { date: '2025-01-15', direction: 'LONG' },
        { date: '2025-01-16', direction: 'SHORT' },
      ],
      [
        { date: '2025-01-15', direction: 'SHORT' },
        { date: '2025-01-16', direction: 'SHORT' },
      ],
    );
    expect(comparison.intersection).toBe(1);
    expect(comparison.union).toBe(3);
    expect(comparison.jaccard).toBeCloseTo(1 / 3, 6);
  });

  test('applies every frozen Phase B support gate without a result field', () => {
    const monthCounts = Object.fromEntries(
      Array.from({ length: 24 }, (_, index) => [
        `M${String(index + 1).padStart(2, '0')}`,
        index < 12 ? 8 : 7,
      ]),
    );
    const base = {
      counts: { confirmedIndependentEvents: 180 },
      directionCounts: { LONG: 90, SHORT: 90 },
      monthCounts,
    };
    const perturbations = [
      { shiftHours: -1, comparison: { jaccard: 0.65 } },
      { shiftHours: 1, comparison: { jaccard: 0.70 } },
    ];
    expect(exploratory.evaluateSignalGate({
      base,
      timePerturbations: perturbations,
    })).toMatchObject({
      status: 'PASS_SIGNAL_FUNNEL',
      blockers: [],
    });
    expect(exploratory.evaluateSignalGate({
      base: {
        ...base,
        counts: { confirmedIndependentEvents: 179 },
      },
      timePerturbations: perturbations,
    })).toMatchObject({
      status: 'STOP_SIGNAL_INSTABILITY',
      blockers: expect.arrayContaining(['confirmed_independent_events_below_gate']),
    });
  });

  test('projects only safe candle inputs and rejects a raw outcome field', async () => {
    expect(exploratory.projectInputCandle({
      ...rawCandle('2025-01-15T07:00:00.000Z'),
      futureReturn: 999,
    })).toEqual(rawCandle('2025-01-15T07:00:00.000Z'));

    await expect(exploratory.runExploration({
      loadWindow: async () => ({
        candles: [{
          ...rawCandle(exploratory.DATA_FROM),
          futureReturn: 999,
        }],
      }),
    })).rejects.toMatchObject({
      code: 'FORBIDDEN_OUTCOME_FIELD',
    });
  });

  test('loader receives only the frozen pre-holdout half-open range and Phase B stays closed', async () => {
    let request;
    const report = await exploratory.runExploration({
      loadWindow: async (value) => {
        request = value;
        return {
          candles: [
            rawCandle('2022-06-21T14:00:00.000Z'),
            rawCandle('2022-06-21T15:00:00.000Z'),
          ],
          coverage: {
            complete: false,
            missingRanges: [],
            failedRanges: [],
          },
        };
      },
    });
    expect(request).toEqual({
      symbol: 'EURUSD',
      timeframe: '1h',
      from: exploratory.DATA_FROM,
      to: exploratory.PRE_HOLDOUT_TO,
    });
    expect(report).toMatchObject({
      finalStatus: 'STOP_DATA_CONTRACT',
      stageCAllowed: false,
      governance: {
        finalHoldoutOpened: false,
        sealedHoldoutFrom: exploratory.PRE_HOLDOUT_TO,
      },
      phaseB: {
        status: 'NOT_RUN',
      },
    });
    expect(report.dataIdentity.inputAudit.last)
      .toBe('2022-06-21T15:00:00.000Z');
  });

  test('half-open range rejects a candle exactly at the sealed boundary', () => {
    expect(exploratory.assertRowsInsideHalfOpenRange(
      [{ time: '2025-12-31T23:00:00.000Z' }],
      exploratory.DATA_FROM,
      exploratory.PRE_HOLDOUT_TO,
    )).toBe(true);
    expect(() => exploratory.assertRowsInsideHalfOpenRange(
      [{ time: exploratory.PRE_HOLDOUT_TO }],
      exploratory.DATA_FROM,
      exploratory.PRE_HOLDOUT_TO,
    )).toThrow(/outside/);
  });

  test('write-once output cannot overwrite an accepted report', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'eurusd-overlap-'));
    const filePath = path.join(directory, 'report.json');
    try {
      exploratory.writeOnce(filePath, { finalStatus: 'STOP_DATA_CONTRACT' });
      expect(() => exploratory.writeOnce(
        filePath,
        { finalStatus: 'PASS_SIGNAL_FUNNEL' },
      )).toThrow();
      expect(JSON.parse(fs.readFileSync(filePath, 'utf8'))).toEqual({
        finalStatus: 'STOP_DATA_CONTRACT',
      });
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });
});
