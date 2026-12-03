'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const exploratory = require('../scripts/explore-nas100-closing-auction-pressure-release');

function syntheticMinute(epoch, overrides = {}) {
  const close = overrides.close ?? 100;
  return {
    time: new Date(epoch).toISOString(),
    sourceEpoch: epoch,
    mappedEpoch: epoch,
    open: overrides.open ?? close,
    high: overrides.high ?? Math.max(overrides.open ?? close, close),
    low: overrides.low ?? Math.min(overrides.open ?? close, close),
    close,
    tickVolume: overrides.tickVolume ?? 10,
    ny: overrides.ny || {
      date: '2025-01-15',
      minuteOfDay: 0,
      weekday: 3,
      dstRegime: 'NEW_YORK_STANDARD',
    },
  };
}

function syntheticSessionGroup(anchorMinute = 16 * 60) {
  const baseEpoch = Date.parse('2025-01-15T20:40:00.000Z');
  const byMinute = new Map();
  for (let offset = -20; offset <= 3; offset += 1) {
    const minute = anchorMinute + offset;
    const risingClose = 100 + ((offset + 20) * 0.1);
    const open = risingClose - 0.08;
    byMinute.set(minute, syntheticMinute(baseEpoch + (offset + 20) * 60000, {
      open,
      high: risingClose + 0.02,
      low: open - 0.02,
      close: risingClose,
      tickVolume: 20,
      ny: {
        date: '2025-01-15',
        minuteOfDay: minute,
        weekday: 3,
        dstRegime: 'NEW_YORK_STANDARD',
      },
    }));
  }
  byMinute.set(anchorMinute, {
    ...byMinute.get(anchorMinute),
    open: 102,
    high: 102.1,
    low: 101.8,
    close: 102,
  });
  byMinute.set(anchorMinute + 1, {
    ...byMinute.get(anchorMinute + 1),
    open: 102,
    high: 102,
    low: 101.6,
    close: 101.7,
  });
  byMinute.set(anchorMinute + 2, {
    ...byMinute.get(anchorMinute + 2),
    open: 101.7,
    high: 101.7,
    low: 101.3,
    close: 101.4,
  });
  return {
    date: '2025-01-15',
    weekday: 3,
    dstRegime: 'NEW_YORK_STANDARD',
    byMinute,
    duplicateMinutes: new Set(),
  };
}

function passingChecks() {
  return Object.fromEntries(
    exploratory.TIME_SELECTION_CATEGORIES.map((category) => [category, true]),
  );
}

describe('NAS100 closing-auction no-revenue research contract', () => {
  test('freezes the half-open pre-holdout boundary', () => {
    expect(exploratory.RESEARCH_ID)
      .toBe('NAS100_CLOSING_AUCTION_PRESSURE_RELEASE_EXPLORATORY_20260726');
    expect(exploratory.DATA_FROM).toBe('2024-08-01T00:00:00.000Z');
    expect(exploratory.PRE_HOLDOUT_TO).toBe('2026-03-01T00:00:00.000Z');
    expect(exploratory.SEALED_HOLDOUT_FROM).toBe(exploratory.PRE_HOLDOUT_TO);
    expect(exploratory.PHASE_A_CLOCK_CONTRACT).toMatchObject({
      calendarVersion: 'us_index_cfd_exceptions_v2_frozen_copy',
      openWindowStartMinute: 9 * 60,
      openWindowEndMinute: 10 * 60 + 30,
      closeWindowStartMinute: 15 * 60 + 30,
      closeWindowEndMinute: 16 * 60 + 30,
    });
    expect(exploratory.frozenExpectedUsIndexSessionDates(
      '2024-08-01',
      '2026-02-28',
    )).toHaveLength(390);
    const audit = exploratory.auditRows([
      {
        time: exploratory.PRE_HOLDOUT_TO,
        open: 1,
        high: 1,
        low: 1,
        close: 1,
        tickVolume: 1,
      },
    ], exploratory.DATA_FROM, exploratory.PRE_HOLDOUT_TO);
    expect(audit.invalidTimeCount).toBe(1);
    const invalidGeometry = exploratory.auditRows([
      {
        time: exploratory.DATA_FROM,
        open: 1,
        high: 0.9,
        low: 0.8,
        close: 1,
        tickVolume: -1,
      },
    ], exploratory.DATA_FROM, exploratory.PRE_HOLDOUT_TO);
    expect(invalidGeometry).toMatchObject({
      invalidTimeCount: 0,
      hasRequiredFields: true,
      invalidGeometryCount: 1,
    });
  });

  test('maps Helsinki winter and summer wall clocks to New York 09:30', () => {
    const hypothesis = exploratory.TIME_HYPOTHESES.find(
      (row) => row.id === 'BROKER_EET_EEST_EUROPE_HELSINKI',
    );
    const winter = exploratory.mapCacheTimestamp('2025-01-15T16:30:00.000Z', hypothesis);
    const summer = exploratory.mapCacheTimestamp('2025-07-15T16:30:00.000Z', hypothesis);
    expect(winter.status).toBe('ok');
    expect(summer.status).toBe('ok');
    expect(exploratory.newYorkParts(winter.epoch).minuteOfDay).toBe(9 * 60 + 30);
    expect(exploratory.newYorkParts(summer.epoch).minuteOfDay).toBe(9 * 60 + 30);
  });

  test('fails closed for nonexistent and ambiguous Helsinki wall clocks', () => {
    const hypothesis = exploratory.TIME_HYPOTHESES.find(
      (row) => row.id === 'BROKER_EET_EEST_EUROPE_HELSINKI',
    );
    expect(exploratory.mapCacheTimestamp(
      '2025-03-30T03:30:00.000Z',
      hypothesis,
    ).status).toBe('nonexistent_wall_clock');
    expect(exploratory.mapCacheTimestamp(
      '2025-10-26T03:30:00.000Z',
      hypothesis,
    ).status).toBe('ambiguous_wall_clock');
  });

  test('fails closed when one exact required minute is missing', () => {
    const group = syntheticSessionGroup();
    group.byMinute.delete(16 * 60 + 1);
    expect(exploratory.sessionFromMinuteMap(
      group.date,
      group,
      16 * 60,
    )).toBeNull();
  });

  test('reads only the decision timestamp and not decision-price fields', () => {
    const group = syntheticSessionGroup();
    const decisionMinute = 16 * 60 + exploratory.SIGNAL_CONTRACT.decisionOffsetMinutes;
    const epoch = group.byMinute.get(decisionMinute).mappedEpoch;
    const timestampOnly = { mappedEpoch: epoch };
    for (const field of ['open', 'high', 'low', 'close', 'tickVolume']) {
      Object.defineProperty(timestampOnly, field, {
        get() {
          throw new Error(`decision price accessed: ${field}`);
        },
      });
    }
    group.byMinute.set(decisionMinute, timestampOnly);
    const session = exploratory.sessionFromMinuteMap(group.date, group, 16 * 60);
    expect(session.mappedDecisionEpoch).toBe(epoch);
    expect(session.nextTimestampExists).toBe(true);
  });

  test('proves start-labelled M1 to M5 aggregation only on exact groups', () => {
    const start = Date.parse('2025-01-15T14:30:00.000Z');
    const m1 = [];
    for (let index = 0; index < 10; index += 1) {
      m1.push({
        time: new Date(start + index * 60000).toISOString(),
        open: 100 + index,
        high: 101 + index,
        low: 99 + index,
        close: 100.5 + index,
        tickVolume: 10 + index,
      });
    }
    const aggregated = exploratory.aggregateM1ToM5(m1);
    const m5 = [...aggregated.values()];
    const parity = exploratory.evaluateM1M5StartLabelParity(m1, m5, {
      minimumParitySharedGroups: 2,
      minimumParityCoverageRate: 1,
      minimumParityMatchRate: 1,
    });
    expect(parity).toMatchObject({
      sharedGroups: 2,
      matchedGroups: 2,
      coverageRate: 1,
      matchRate: 1,
      startLabelSupported: true,
    });
    const shifted = m5.map((row) => ({
      ...row,
      time: new Date(Date.parse(row.time) + 60000).toISOString(),
    }));
    expect(exploratory.evaluateM1M5StartLabelParity(m1, shifted, {
      minimumParitySharedGroups: 2,
      minimumParityCoverageRate: 1,
      minimumParityMatchRate: 1,
    }).startLabelSupported).toBe(false);
  });

  test('rejects outcome fields and aliases in selectors and reports', () => {
    for (const field of [
      'profitFactor',
      'futureReturn',
      'PF',
      'pf',
      'P-L',
      'P/L',
      'p_l',
      'roi',
      'ROI',
      'return',
      'returns',
      'oneMinuteReturn',
      'futureClose',
      'nextBarClose',
      'nextCandleClose',
      'reward',
      'targetHit',
      'stopHit',
      'hitRate',
    ]) {
      expect(() => exploratory.assertNoOutcomeFields({
        selector: { [field]: 2 },
      })).toThrow(/Forbidden outcome field/);
    }
  });

  test('allows outcome-governance labels only at their frozen report locations', () => {
    expect(exploratory.assertNoOutcomeFields({
      governance: {
        outcomePath: 'NOT_READ',
        outcomeFieldsPresent: false,
        noOutcomeFieldsRead: true,
      },
      phaseB: {
        noOutcomeFieldsRead: true,
      },
    })).toBe(true);
    expect(() => exploratory.assertNoOutcomeFields({
      selector: { outcomePath: 'NOT_READ' },
    })).toThrow(/Forbidden outcome field/);
    expect(() => exploratory.assertNoOutcomeFields({
      phaseB: { outcomeFieldsPresent: false },
    })).toThrow(/Forbidden outcome field/);
  });

  test('time contract cannot be selected by P/L and requires one winner', () => {
    expect(() => exploratory.selectTimeContract([
      {
        id: 'BAD',
        allPass: true,
        checks: passingChecks(),
        PF: 9,
      },
    ])).toThrow(/Forbidden outcome field/);
    expect(exploratory.selectTimeContract([
      { id: 'A', allPass: false, checks: { ...passingChecks(), closeVolumeClock: false } },
      { id: 'B', allPass: true, checks: passingChecks() },
    ])).toMatchObject({
      status: 'PASS_UNIQUE_EMPIRICAL_TIME_CONTRACT',
      selectedHypothesisId: 'B',
    });
    expect(exploratory.selectTimeContract([
      { id: 'A', allPass: true, checks: passingChecks() },
      { id: 'B', allPass: true, checks: passingChecks() },
    ]).status).toBe('STOP_DATA_CONTRACT');
  });

  test('rolling context excludes the current and later sessions', () => {
    const sessions = [
      { date: '2025-01-13', mappedAnchorEpoch: 1 },
      { date: '2025-01-14', mappedAnchorEpoch: 2 },
      { date: '2025-01-15', mappedAnchorEpoch: 3 },
    ];
    expect(exploratory.previousCompleteSessions(sessions, 2, 2))
      .toEqual(sessions.slice(0, 2));
    const invalid = [
      { date: '2025-01-13', mappedAnchorEpoch: 3 },
      { date: '2025-01-15', mappedAnchorEpoch: 2 },
    ];
    expect(() => exploratory.previousCompleteSessions(invalid, 1, 1))
      .toThrow(/current or a later session/);
  });

  test('requires two ordered reverse minutes and sufficient unwind', () => {
    const group = syntheticSessionGroup();
    const session = exploratory.sessionFromMinuteMap(group.date, group, 16 * 60);
    expect(session.direction).toBe('SHORT');
    expect(exploratory.qualifiesConfirmations(session)).toMatchObject({
      confirmation1: true,
      confirmation2: true,
      sufficientUnwind: true,
    });
    session.secondConfirmation = {
      ...session.secondConfirmation,
      open: 101.7,
      close: 101.9,
    };
    expect(exploratory.qualifiesConfirmations(session).confirmation2).toBe(false);
  });

  test('enforces one independent event per New York date', () => {
    expect(exploratory.assertDailyEventLimit([
      { date: '2025-01-15' },
    ])).toBe(true);
    expect(() => exploratory.assertDailyEventLimit([
      { date: '2025-01-15' },
      { date: '2025-01-15' },
    ])).toThrow(/Daily event limit exceeded/);
  });

  test('compares perturbations by date and direction together', () => {
    expect(exploratory.compareEventSets(
      [
        { date: '2025-01-15', direction: 'LONG' },
        { date: '2025-01-16', direction: 'SHORT' },
      ],
      [
        { date: '2025-01-15', direction: 'SHORT' },
        { date: '2025-01-16', direction: 'SHORT' },
      ],
    )).toMatchObject({
      intersection: 1,
      union: 3,
      jaccard: 0.333333,
    });
  });

  test('weekend closure denominator excludes non-weekend holiday gaps', () => {
    const fridaySource = Date.parse('2024-08-02T23:59:00.000Z');
    const mondaySource = Date.parse('2024-08-05T01:00:00.000Z');
    const weekend = exploratory.summarizeWeekendClosures([
      {
        time: '2024-08-02T23:59:00.000Z',
        sourceEpoch: fridaySource,
        mappedEpoch: Date.parse('2024-08-02T20:59:00.000Z'),
        ny: { weekday: 5, minuteOfDay: 16 * 60 + 59, date: '2024-08-02', hour: 16, minute: 59 },
      },
      {
        time: '2024-08-05T01:00:00.000Z',
        sourceEpoch: mondaySource,
        mappedEpoch: Date.parse('2024-08-04T22:00:00.000Z'),
        ny: { weekday: 0, minuteOfDay: 18 * 60, date: '2024-08-04', hour: 18, minute: 0 },
      },
    ]);
    expect(weekend).toMatchObject({
      samples: 1,
      alignedCount: 1,
      alignmentRate: 1,
    });
    const holiday = exploratory.summarizeWeekendClosures([
      {
        time: '2024-12-24T23:59:00.000Z',
        sourceEpoch: Date.parse('2024-12-24T23:59:00.000Z'),
        mappedEpoch: Date.parse('2024-12-24T21:59:00.000Z'),
        ny: { weekday: 2, minuteOfDay: 16 * 60 + 59, date: '2024-12-24', hour: 16, minute: 59 },
      },
      {
        time: '2024-12-26T01:00:00.000Z',
        sourceEpoch: Date.parse('2024-12-26T01:00:00.000Z'),
        mappedEpoch: Date.parse('2024-12-25T23:00:00.000Z'),
        ny: { weekday: 3, minuteOfDay: 18 * 60, date: '2024-12-25', hour: 18, minute: 0 },
      },
    ]);
    expect(holiday.samples).toBe(0);
  });

  test('write-once report cannot overwrite an existing artifact', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'nas-close-auction-'));
    const output = path.join(directory, 'report.json');
    try {
      exploratory.writeOnceReport(output, { researchId: exploratory.RESEARCH_ID });
      expect(() => exploratory.writeOnceReport(
        output,
        { researchId: exploratory.RESEARCH_ID },
      )).toThrow(/already exists/);
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });
});
