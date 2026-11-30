const fs = require('fs');
const os = require('os');
const path = require('path');

const exploratory = require('../scripts/explore-xbrusd-ice-daily-settlement-pressure-release');

function utcHypothesis() {
  return exploratory.TIME_HYPOTHESES.find((row) => row.id === 'CACHE_LABEL_IS_UTC');
}

function syntheticEventDay({
  date = '2025-01-15',
  hypothesis = utcHypothesis(),
  eventActivity = 500,
  priorActivity = 100,
} = {}) {
  const eventEpoch = exploratory.londonWallEpoch(
    date,
    exploratory.PHASE_A_GATES.eventBucketStartMinuteLondon,
  );
  const rows = [];
  for (let offset = -8; offset <= 0; offset += 1) {
    rows.push({
      time: exploratory.cacheLabelIsoForActualEpoch(
        eventEpoch + (offset * 5 * 60 * 1000),
        hypothesis,
      ),
      tickVolume: offset === 0 ? eventActivity : priorActivity,
    });
  }
  return rows;
}

function diagnostic(id, {
  passes = false,
  top3Rate = 0,
  activityRatio = 0,
  startLabelProven = true,
} = {}) {
  const checks = Object.fromEntries(
    exploratory.TIME_SELECTION_CATEGORIES.map((category) => [
      category,
      category === 'startLabelContract' ? startLabelProven : passes,
    ]),
  );
  return {
    id,
    checks,
    allPass: passes && startLabelProven,
    dailyTop3Rate: top3Rate,
    medianEventToPrior8ActivityRatio: activityRatio,
  };
}

describe('XBRUSD ICE daily settlement Phase-A-only contract', () => {
  test('freezes the identity, exact cache range, and pre-revenue gates', () => {
    expect(exploratory.RESEARCH_ID)
      .toBe('XBRUSD_ICE_DAILY_SETTLEMENT_PRESSURE_RELEASE_EXPLORATORY_20260727');
    expect(exploratory.DATA_FROM).toBe('2025-07-17T03:00:00.000Z');
    expect(exploratory.DATA_TO).toBe('2026-07-17T23:55:00.000Z');
    expect(exploratory.PHASE_A_GATES).toMatchObject({
      eventBucketStartMinuteLondon: (19 * 60) + 25,
      minimumCompleteEventDays: 220,
      minimumDstRegimeDays: 60,
      minimumMedianEventToPrior8ActivityRatio: 1.25,
      minimumDailyTop3Rate: 0.55,
      minimumDstDailyTop3Rate: 0.50,
      minimumWinnerTop3Margin: 0.15,
    });
    expect(exploratory.START_LABEL_CONTRACT).toMatchObject({
      requiredSemantic: 'bar_open',
      proven: false,
      status: 'UNPROVEN_HISTORICAL_CACHE_PROVENANCE',
    });
    expect(exploratory.TIME_SELECTION_CATEGORIES).toContain('startLabelContract');
    expect(path.basename(exploratory.DEFAULT_OUTPUT_PATH))
      .toBe(
        'xbrusd-ice-daily-settlement-pressure-release-exploratory-20260727-phase-a-iteration2.json',
      );
  });

  test('maps the 19:25 London bucket across DST without changing the ICE clock', () => {
    const helsinki = exploratory.TIME_HYPOTHESES.find(
      (row) => row.id === 'BROKER_EET_EEST_EUROPE_HELSINKI',
    );
    const winter = exploratory.londonWallEpoch('2025-01-15', (19 * 60) + 25);
    const summer = exploratory.londonWallEpoch('2025-07-15', (19 * 60) + 25);

    expect(new Date(winter).toISOString()).toBe('2025-01-15T19:25:00.000Z');
    expect(new Date(summer).toISOString()).toBe('2025-07-15T18:25:00.000Z');
    expect(exploratory.cacheLabelIsoForActualEpoch(winter, helsinki))
      .toBe('2025-01-15T21:25:00.000Z');
    expect(exploratory.cacheLabelIsoForActualEpoch(summer, helsinki))
      .toBe('2025-07-15T21:25:00.000Z');
    expect(exploratory.londonDstRegime(winter)).toBe('LONDON_STANDARD');
    expect(exploratory.londonDstRegime(summer)).toBe('LONDON_DST');
  });

  test('fails closed for nonexistent and ambiguous local clock labels', () => {
    const nonexistent = exploratory.resolveUniqueWallClockEpoch({
      year: 2025,
      month: 3,
      day: 30,
      hour: 1,
      minute: 30,
    }, 'Europe/London');
    const ambiguous = exploratory.resolveUniqueWallClockEpoch({
      year: 2025,
      month: 10,
      day: 26,
      hour: 1,
      minute: 30,
    }, 'Europe/London');

    expect(nonexistent.status).toBe('NONEXISTENT_LOCAL_TIME');
    expect(ambiguous.status).toBe('AMBIGUOUS_LOCAL_TIME');
  });

  test('requires the exact event bucket and all eight exact prior M5 bars', () => {
    const rows = syntheticEventDay();
    const complete = exploratory.evaluateTimeHypothesis({
      candles: rows,
      hypothesis: utcHypothesis(),
      dateKeys: ['2025-01-15'],
    });
    const missing = exploratory.evaluateTimeHypothesis({
      candles: rows.filter((row) => !row.time.endsWith('19:10:00.000Z')),
      hypothesis: utcHypothesis(),
      dateKeys: ['2025-01-15'],
    });

    expect(complete.completeEventDays).toBe(1);
    expect(complete.medianEventToPrior8ActivityRatio).toBe(5);
    expect(complete.dailyTop3Rate).toBe(1);
    expect(missing.completeEventDays).toBe(0);
    expect(missing.exclusions.missingPriorActivityBar).toBe(1);
  });

  test('projects only time and activity fields and rejects forbidden research fields before access', () => {
    const row = {
      time: '2025-01-15T19:25:00.000Z',
      tickVolume: 123,
      open: 75,
      high: 76,
      low: 74,
      close: 75.5,
    };
    Object.defineProperty(row, 'futureReturn', {
      enumerable: true,
      get() {
        throw new Error('must not read this getter');
      },
    });

    expect(() => exploratory.projectPhaseACandle(row))
      .toThrow(/Forbidden research field/);
    expect(exploratory.projectPhaseACandle({
      time: '2025-01-15T19:25:00.000Z',
      tickVolume: 123,
      open: 75,
      close: 75.5,
    })).toEqual({
      time: '2025-01-15T19:25:00.000Z',
      activity: 123,
      activitySource: 'tickVolume',
    });
  });

  test('rejects P/L aliases and future-derived fields anywhere in selectors or reports', () => {
    for (const key of [
      'PF',
      'P/L',
      'p_l',
      'roi',
      'return',
      'profitFactor',
      'futureReturn',
      'futureClose',
      'forwardPrice',
      'nextBarClose',
      'nextCandleClose',
      'reward',
      'targetHit',
      'stopHit',
      'exit',
      'hitRate',
      'MFE',
      'MAE',
      'exitPrice',
    ]) {
      expect(() => exploratory.assertNoForbiddenFields({
        phaseA: { [key]: 1 },
      })).toThrow(/Forbidden research field/);
    }
  });

  test('unproven start-label provenance overrides otherwise passing activity diagnostics', () => {
    const empiricalWinner = diagnostic('A', {
      passes: true,
      top3Rate: 0.72,
      activityRatio: 1.6,
      startLabelProven: false,
    });
    const empiricalLoser = diagnostic('B', {
      passes: false,
      top3Rate: 0.50,
      activityRatio: 1.2,
      startLabelProven: false,
    });

    expect(exploratory.selectTimeContract([
      empiricalWinner,
      empiricalLoser,
    ])).toMatchObject({
      status: 'STOP_DATA_CONTRACT',
      reason: 'start_label_unproven',
      selectedHypothesisId: null,
      passingHypothesisIds: [],
      empiricalPassingHypothesisIds: ['A'],
    });
  });

  test('selects only one passing activity-clock contract with the frozen 15-point margin', () => {
    const selected = exploratory.selectTimeContract([
      diagnostic('A', { passes: true, top3Rate: 0.72, activityRatio: 1.6 }),
      diagnostic('B', { passes: false, top3Rate: 0.50, activityRatio: 1.7 }),
    ]);
    const weakMargin = exploratory.selectTimeContract([
      diagnostic('A', { passes: true, top3Rate: 0.62, activityRatio: 1.6 }),
      diagnostic('B', { passes: false, top3Rate: 0.50, activityRatio: 1.7 }),
    ]);
    const ambiguous = exploratory.selectTimeContract([
      diagnostic('A', { passes: true, top3Rate: 0.80, activityRatio: 1.6 }),
      diagnostic('B', { passes: true, top3Rate: 0.60, activityRatio: 1.7 }),
    ]);

    expect(selected).toMatchObject({
      status: 'PASS_UNIQUE_EMPIRICAL_TIME_CONTRACT',
      selectedHypothesisId: 'A',
    });
    expect(weakMargin).toMatchObject({
      status: 'STOP_DATA_CONTRACT',
      reason: 'winner_top3_margin_below_frozen_minimum',
    });
    expect(ambiguous).toMatchObject({
      status: 'STOP_DATA_CONTRACT',
      reason: 'time_hypothesis_not_unique_under_frozen_gates',
    });
  });

  test('time selection rejects any P/L-derived diagnostic before ranking', () => {
    expect(() => exploratory.selectTimeContract([
      {
        ...diagnostic('BAD', { passes: true, top3Rate: 0.99, activityRatio: 2 }),
        profitFactor: 99,
      },
    ])).toThrow(/Forbidden research field/);
  });

  test('a Phase-A failure cannot open a signal or replay stage', async () => {
    const report = await exploratory.runPhaseA({
      loadWindow: async () => ({
        candles: syntheticEventDay({
          date: '2025-07-18',
          eventActivity: 500,
          priorActivity: 100,
        }),
        coverage: {
          complete: false,
          missingRanges: [],
          failedRanges: [],
        },
      }),
    });

    expect(report.finalStatus).toBe('STOP_DATA_CONTRACT');
    expect(report.governance).toMatchObject({
      phaseAOnly: true,
      revenueMetricsRead: false,
      priceFieldsProjected: false,
      startLabelProven: false,
      phaseBImplemented: false,
    });
    expect(report.phaseA.selection).toMatchObject({
      status: 'STOP_DATA_CONTRACT',
      reason: 'start_label_unproven',
      selectedHypothesisId: null,
    });
    expect(report.evidenceSupersession).toMatchObject({
      iteration: 2,
      accepted: true,
      supersedes: {
        relativePath:
          'reports/xbrusd-ice-daily-settlement-pressure-release-exploratory-20260727-phase-a.json',
        sha256: '83da5551ea625d9ce3798537031143714459dd52295440049489b19dcff9614d',
        originalStatus: 'STOP_DATA_CONTRACT',
        contaminationStatus: 'OLD_STOP_NOT_CONTAMINATED',
      },
    });
    expect(report.nextStage).toEqual({
      allowed: false,
      status: 'NOT_RUN',
      reason: 'start_label_unproven; signal funnel and replay are prohibited',
    });
    expect(() => exploratory.assertNoForbiddenFields(report)).not.toThrow();
  });

  test('write-once output cannot replace an existing Phase-A report', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'xbrusd-ice-phase-a-'));
    const filePath = path.join(directory, 'report.json');
    try {
      exploratory.writeOnce(filePath, { finalStatus: 'STOP_DATA_CONTRACT' });
      expect(() => exploratory.writeOnce(
        filePath,
        { finalStatus: 'PASS_UNIQUE_EMPIRICAL_TIME_CONTRACT' },
      )).toThrow();
      expect(JSON.parse(fs.readFileSync(filePath, 'utf8'))).toEqual({
        finalStatus: 'STOP_DATA_CONTRACT',
      });
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });
});
