'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const exploratory = require('../scripts/explore-xtiusd-eia-release-retrace-second-wave');

function candle(time, overrides = {}) {
  const close = overrides.close ?? 100;
  const open = overrides.open ?? close;
  return {
    time: typeof time === 'number' ? new Date(time).toISOString() : time,
    mappedEpoch: typeof time === 'number' ? time : Date.parse(time),
    sourceEpoch: typeof time === 'number' ? time : Date.parse(time),
    open,
    high: overrides.high ?? Math.max(open, close),
    low: overrides.low ?? Math.min(open, close),
    close,
    tickVolume: overrides.tickVolume ?? 10,
  };
}

function passingChecks() {
  return Object.fromEntries(
    exploratory.TIME_SELECTION_CATEGORIES.map((category) => [category, true]),
  );
}

describe('XTIUSD EIA release retrace second-wave Phase-A contract', () => {
  test('freezes the research identity, half-open range, and 82-date calendar', () => {
    expect(exploratory.RESEARCH_ID)
      .toBe('XTIUSD_EIA_RELEASE_RETRACE_SECOND_WAVE_EXPLORATORY_20260726');
    expect(exploratory.DATA_FROM).toBe('2024-07-02T00:00:00.000Z');
    expect(exploratory.EVENT_FROM).toBe('2024-08-01T00:00:00.000Z');
    expect(exploratory.SEALED_HOLDOUT_FROM).toBe('2026-03-01T00:00:00.000Z');
    expect(exploratory.EIA_RELEASES).toHaveLength(82);
    expect(exploratory.EIA_RELEASES.filter((row) => row.excluded)).toEqual([
      expect.objectContaining({
        date: '2025-12-29',
        time: '10:30',
        excluded: true,
        exclusionReason: 'calendar_time_conflict_excluded',
        conflict: {
          preEventCapture: '20251228',
          preEventTime: '10:30',
          currentOfficialTime: '17:00',
        },
        scheduleEvidence: {
          kind: 'conflicting_official_schedule_excluded',
          preEventCapture: '20251228',
          preEventTime: '10:30',
          currentOfficialTime: '17:00',
        },
      }),
    ]);
    expect(exploratory.EIA_RELEASES.find((row) => row.date === '2024-12-27'))
      .toMatchObject({ time: '13:00', excluded: false });
  });

  test('audit rejects the sealed boundary and invalid OHLC/tick-volume geometry', () => {
    const boundary = exploratory.auditRows([
      candle(exploratory.SEALED_HOLDOUT_FROM),
    ]);
    expect(boundary.invalidTimeCount).toBe(1);
    const geometry = exploratory.auditRows([
      candle(exploratory.DATA_FROM, {
        open: 100,
        high: 99,
        low: 98,
        close: 100,
        tickVolume: -1,
      }),
    ]);
    expect(geometry).toMatchObject({
      invalidTimeCount: 0,
      hasRequiredFields: true,
      invalidGeometryCount: 1,
    });
  });

  test('maps Helsinki winter and summer wall components to EIA 10:30 New York', () => {
    const hypothesis = exploratory.TIME_HYPOTHESES.find(
      (row) => row.id === 'BROKER_EET_EEST_EUROPE_HELSINKI',
    );
    const winter = exploratory.mapCacheTimestamp(
      '2025-01-15T17:30:00.000Z',
      hypothesis,
    );
    const summer = exploratory.mapCacheTimestamp(
      '2025-07-23T17:30:00.000Z',
      hypothesis,
    );
    expect(winter.status).toBe('ok');
    expect(summer.status).toBe('ok');
    expect(exploratory.newYorkParts(winter.epoch).minuteOfDay).toBe(10 * 60 + 30);
    expect(exploratory.newYorkParts(summer.epoch).minuteOfDay).toBe(10 * 60 + 30);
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

  test('aggregates exactly three start-labelled M5 legs and fails closed if one is missing', () => {
    const start = exploratory.releaseEpoch({ date: '2025-01-15', time: '10:30' });
    const rows = [
      candle(start, { open: 100, high: 101, low: 99, close: 100.5, tickVolume: 11 }),
      candle(start + 5 * 60000, {
        open: 100.5,
        high: 102,
        low: 100,
        close: 101.5,
        tickVolume: 12,
      }),
      candle(start + 10 * 60000, {
        open: 101.5,
        high: 103,
        low: 101,
        close: 102.5,
        tickVolume: 13,
      }),
    ];
    expect(exploratory.aggregateM5ToM15(rows, start)).toMatchObject({
      open: 100,
      high: 103,
      low: 99,
      close: 102.5,
      tickVolume: 36,
    });
    expect(exploratory.aggregateM5ToM15(rows.slice(0, 2), start)).toBeNull();
  });

  test('release parity uses exact event timestamps and does not select a shifted rescue', () => {
    const release = { date: '2025-01-15', time: '10:30', excluded: false };
    const start = exploratory.releaseEpoch(release);
    const m5 = [
      candle(start, { open: 100, high: 101, low: 99, close: 100.5 }),
      candle(start + 5 * 60000, {
        open: 100.5,
        high: 102,
        low: 100,
        close: 101.5,
      }),
      candle(start + 10 * 60000, {
        open: 101.5,
        high: 103,
        low: 101,
        close: 102.5,
      }),
    ];
    const m15 = [
      candle(start, { open: 100, high: 103, low: 99, close: 102.5 }),
    ];
    const parity = exploratory.evaluateReleaseParity(m5, m15, [release], 0.01);
    expect(parity).toMatchObject({
      contractShiftMinutes: 0,
      comparableReleaseBars: 1,
      matchedReleaseBars: 1,
      matchRate: 1,
      checks: {
        exactStartLabelContract: true,
        noShiftSelectedAfterObservation: true,
      },
    });
    const missing = exploratory.evaluateReleaseParity(
      m5.slice(0, 2),
      m15,
      [release],
      0.01,
    );
    expect(missing.comparableReleaseBars).toBe(0);
    const mismatched = exploratory.evaluateReleaseParity(
      m5,
      [candle(start, { open: 100, high: 104, low: 99, close: 103.5 })],
      [release],
      0.01,
    );
    expect(mismatched).toMatchObject({
      comparableReleaseBars: 1,
      matchedReleaseBars: 0,
      matchRate: 0,
    });
  });

  test('rejects outcome fields and broad aliases anywhere outside governance', () => {
    for (const field of [
      'profitFactor',
      'PF',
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
      'tradePnL',
    ]) {
      expect(() => exploratory.assertNoOutcomeFields({
        selector: { [field]: 2 },
      })).toThrow(/Forbidden outcome field/);
    }
  });

  test('allows outcome-governance labels only at frozen report locations', () => {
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

  test('time contract cannot be selected by P/L and requires exactly one winner', () => {
    expect(() => exploratory.selectTimeContract([
      {
        id: 'BAD',
        allPass: true,
        checks: passingChecks(),
        PF: 9,
      },
    ])).toThrow(/Forbidden outcome field/);
    expect(exploratory.selectTimeContract([
      { id: 'A', allPass: false, checks: { ...passingChecks(), dstConsistency: false } },
      { id: 'B', allPass: true, checks: passingChecks() },
    ])).toMatchObject({
      status: 'PASS_UNIQUE_EMPIRICAL_TIME_CONTRACT',
      selectedHypothesisId: 'B',
    });
    expect(exploratory.selectTimeContract([
      { id: 'A', allPass: true, checks: passingChecks() },
      { id: 'B', allPass: true, checks: passingChecks() },
    ])).toMatchObject({
      status: 'STOP_DATA_CONTRACT',
      reason: 'multiple_time_hypotheses_passed',
    });
  });

  test('frozen runner rejects range changes before reading data', () => {
    expect(() => exploratory.runResearch({
      from: '2024-07-03T00:00:00.000Z',
    })).toThrow(/Frozen half-open/);
    expect(() => exploratory.runResearch({
      sealedHoldoutFrom: '2026-03-02T00:00:00.000Z',
    })).toThrow(/Frozen half-open/);
  });

  test('write-once report cannot overwrite an existing artifact', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'xti-eia-'));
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
