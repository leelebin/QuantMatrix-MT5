const fs = require('fs');
const os = require('os');
const path = require('path');

const exploratory = require('../scripts/explore-usdchf-london-fix-inventory-unwind');

function mappedBar(minute, overrides = {}) {
  const epoch = Date.UTC(2025, 0, 15, 0, minute);
  return {
    time: new Date(epoch).toISOString(),
    rawTime: new Date(epoch).toISOString(),
    mappedEpoch: epoch,
    mappedTime: new Date(epoch).toISOString(),
    open: 1,
    high: 1.001,
    low: 0.999,
    close: 1,
    tickVolume: 100,
    spread: 12,
    dstRegime: 'LONDON_STANDARD',
    london: {
      date: '2025-01-15',
      weekday: 3,
      hour: Math.floor(minute / 60),
      minute: minute % 60,
      minuteOfDay: minute,
    },
    ...overrides,
  };
}

function completeMinuteMap(anchorMinute = 16 * 60) {
  const byMinute = new Map();
  for (let offset = -30; offset <= 10; offset += 5) {
    byMinute.set(anchorMinute + offset, mappedBar(anchorMinute + offset));
  }
  return byMinute;
}

describe('USDCHF London fix no-revenue research contract', () => {
  test('freezes a half-open pre-holdout boundary before March 2026', () => {
    expect(exploratory.DATA_FROM).toBe('2024-08-01T00:00:00.000Z');
    expect(exploratory.PRE_HOLDOUT_TO).toBe('2026-03-01T00:00:00.000Z');
    expect(exploratory.SEALED_HOLDOUT_FROM).toBe(exploratory.PRE_HOLDOUT_TO);
  });

  test('maps Helsinki winter and summer broker wall clocks to London 16:00', () => {
    const hypothesis = exploratory.TIME_HYPOTHESES.find(
      (row) => row.id === 'BROKER_EET_EEST_EUROPE_HELSINKI',
    );
    const winter = exploratory.mapCacheTimestamp('2025-01-15T18:00:00.000Z', hypothesis);
    const summer = exploratory.mapCacheTimestamp('2025-07-15T18:00:00.000Z', hypothesis);

    expect(new Date(winter).toISOString()).toBe('2025-01-15T16:00:00.000Z');
    expect(new Date(summer).toISOString()).toBe('2025-07-15T15:00:00.000Z');
    expect(exploratory.londonParts(winter).minuteOfDay).toBe(16 * 60);
    expect(exploratory.londonParts(summer).minuteOfDay).toBe(16 * 60);
  });

  test('fails closed for nonexistent and ambiguous Helsinki DST wall clocks', () => {
    const nonexistent = exploratory.resolveUniqueWallClockEpoch({
      year: 2025,
      month: 3,
      day: 30,
      hour: 3,
      minute: 30,
    });
    const ambiguous = exploratory.resolveUniqueWallClockEpoch({
      year: 2025,
      month: 10,
      day: 26,
      hour: 3,
      minute: 30,
    });

    expect(nonexistent.status).toBe('NONEXISTENT_LOCAL_TIME');
    expect(ambiguous.status).toBe('AMBIGUOUS_LOCAL_TIME');
  });

  test('exact event session fails closed when one required M5 bar is missing', () => {
    const anchorMinute = 16 * 60;
    const complete = completeMinuteMap(anchorMinute);
    expect(exploratory.sessionFromMinuteMap('2025-01-15', complete, anchorMinute))
      .not.toBeNull();

    complete.delete(anchorMinute + 5);
    expect(exploratory.sessionFromMinuteMap('2025-01-15', complete, anchorMinute))
      .toBeNull();
  });

  test('rejects any revenue or future-return field in selectors and reports', () => {
    expect(() => exploratory.assertNoOutcomeFields({
      phaseA: { checks: { fixVolumeClock: true } },
      futureReturn: 0.01,
    })).toThrow(/Forbidden outcome field/);
    expect(() => exploratory.assertNoOutcomeFields({
      phaseB: { profitFactor: 2 },
    })).toThrow(/Forbidden outcome field/);
    for (const alias of ['PF', 'P/L', 'p_l', 'roi', 'return']) {
      expect(() => exploratory.assertNoOutcomeFields({
        phaseA: { [alias]: 2 },
      })).toThrow(/Forbidden outcome field/);
    }
  });

  test('time contract cannot be selected with a P/L-derived category', () => {
    const checks = Object.fromEntries(
      exploratory.TIME_SELECTION_CATEGORIES.map((category) => [category, true]),
    );
    expect(() => exploratory.selectTimeContract([
      {
        id: 'BAD_SELECTOR',
        allPass: true,
        checks,
        profitFactor: 99,
      },
    ])).toThrow(/Forbidden outcome field/);
  });

  test('selects a time contract only when exactly one non-revenue diagnostic passes', () => {
    const passingChecks = Object.fromEntries(
      exploratory.TIME_SELECTION_CATEGORIES.map((category) => [category, true]),
    );
    const failingChecks = { ...passingChecks, fixVolumeClock: false };
    const selected = exploratory.selectTimeContract([
      { id: 'A', allPass: false, checks: failingChecks },
      { id: 'B', allPass: true, checks: passingChecks },
    ]);
    const ambiguous = exploratory.selectTimeContract([
      { id: 'A', allPass: true, checks: passingChecks },
      { id: 'B', allPass: true, checks: passingChecks },
    ]);

    expect(selected).toMatchObject({
      status: 'PASS_UNIQUE_EMPIRICAL_TIME_CONTRACT',
      selectedHypothesisId: 'B',
    });
    expect(ambiguous).toMatchObject({
      status: 'STOP_DATA_CONTRACT',
      selectedHypothesisId: null,
    });
  });

  test('rolling context excludes the current and all later sessions', () => {
    const sessions = Array.from({ length: 65 }, (_, index) => ({
      date: `D${String(index).padStart(2, '0')}`,
      mappedAnchorEpoch: index * 300000,
    }));
    const history = exploratory.previousCompleteSessions(sessions, 60, 60);

    expect(history).toHaveLength(60);
    expect(history[0].date).toBe('D00');
    expect(history.at(-1).date).toBe('D59');
    expect(history.some((row) => row.date === 'D60')).toBe(false);
  });

  test('requires two closed reverse bars and structural unwind confirmation', () => {
    const base = {
      direction: 'SHORT',
      displacement: 0.002,
      preHigh: 1.002,
      preLow: 0.999,
      fixClose: 1.002,
      midpoint: 1.001,
      vwap: 1.0012,
      firstPost: {
        open: 1.002,
        close: 1.0016,
        high: 1.002,
        low: 1.0015,
      },
      secondPost: {
        open: 1.0016,
        close: 1.001,
        high: 1.0017,
        low: 1.0009,
      },
    };
    const passed = exploratory.qualifiesConfirmations(base);
    const failed = exploratory.qualifiesConfirmations({
      ...base,
      secondPost: {
        open: 1.0016,
        close: 1.0018,
        high: 1.0019,
        low: 1.0015,
      },
    });

    expect(passed).toMatchObject({
      confirmation1: true,
      confirmation2: true,
      reentered: true,
    });
    expect(failed.confirmation2).toBe(false);
    expect(failed.reentered).toBe(false);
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

  test('event perturbation comparison uses date and direction together', () => {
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

  test('half-open range rejects any candle at the sealed boundary', () => {
    expect(exploratory.assertRowsInsideHalfOpenRange(
      [{ time: '2026-02-28T23:55:00.000Z' }],
      exploratory.DATA_FROM,
      exploratory.PRE_HOLDOUT_TO,
    )).toBe(true);
    expect(() => exploratory.assertRowsInsideHalfOpenRange(
      [{ time: exploratory.PRE_HOLDOUT_TO }],
      exploratory.DATA_FROM,
      exploratory.PRE_HOLDOUT_TO,
    )).toThrow(/outside/);
  });

  test('write-once output cannot overwrite an existing report', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'usdchf-fix-'));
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
