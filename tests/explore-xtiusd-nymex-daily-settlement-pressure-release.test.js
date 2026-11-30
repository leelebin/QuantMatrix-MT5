'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const exploratory = require(
  '../scripts/explore-xtiusd-nymex-daily-settlement-pressure-release',
);

function candle(time, overrides = {}) {
  const close = overrides.close ?? 100;
  return {
    time,
    open: overrides.open ?? close,
    high: overrides.high ?? close,
    low: overrides.low ?? close,
    close,
    tickVolume: overrides.tickVolume ?? 10,
  };
}

function syntheticDayGroup({
  date = '2025-01-15',
  regime = 'NEW_YORK_STANDARD',
  eventVolume = 30,
} = {}) {
  const byMinute = new Map();
  const duplicateMinutes = new Set();
  const start = exploratory.SETTLEMENT_CLOCK.localWindowStartMinuteNewYork;
  const end = exploratory.SETTLEMENT_CLOCK.localWindowEndMinuteNewYork;
  const base = Date.parse(`${date}T18:45:00.000Z`);
  for (let minute = start; minute <= end; minute += 5) {
    const epoch = base + (minute - start) * 60000;
    byMinute.set(minute, {
      ...candle(new Date(epoch).toISOString(), {
        tickVolume: minute === exploratory.SETTLEMENT_CLOCK.proxyBucketStartMinuteNewYork
          ? eventVolume
          : 10,
      }),
      mappedEpoch: epoch,
      ny: {
        date,
        minuteOfDay: minute,
        weekday: 3,
        dstRegime: regime,
      },
    });
  }
  return { date, byMinute, duplicateMinutes };
}

function diagnostic(id, topThreeRate, volumeRatio, { startLabel = true } = {}) {
  return {
    id,
    label: id,
    localWindowTopThreeRate: topThreeRate,
    medianEventVolumeRatio: volumeRatio,
    checks: {
      eventSupport: true,
      eventVolumeClock: true,
      dstConsistency: true,
      winnerSeparation: false,
      maintenanceWeekendClock: true,
      startLabelContract: startLabel,
    },
    allPass: false,
  };
}

describe('XTIUSD NYMEX daily-settlement Phase-A-only contract', () => {
  test('freezes the identity, half-open window, and settlement-containing proxy clock', () => {
    expect(exploratory.RESEARCH_ID)
      .toBe('XTIUSD_NYMEX_DAILY_SETTLEMENT_PRESSURE_RELEASE_EXPLORATORY_20260727');
    expect(exploratory.SYMBOL).toBe('XTIUSD');
    expect(exploratory.TIMEFRAME).toBe('5m');
    expect(exploratory.DATA_FROM).toBe('2025-02-01T00:00:00.000Z');
    expect(exploratory.PRE_HOLDOUT_TO).toBe('2026-03-01T00:00:00.000Z');
    expect(exploratory.SEALED_HOLDOUT_FROM).toBe(exploratory.PRE_HOLDOUT_TO);
    expect(exploratory.SETTLEMENT_CLOCK).toMatchObject({
      officialWindowStartMinuteNewYork: 14 * 60 + 28,
      officialWindowEndMinuteExclusiveNewYork: 14 * 60 + 30,
      proxyBucketStartMinuteNewYork: 14 * 60 + 25,
      proxyBucketEndMinuteExclusiveNewYork: 14 * 60 + 30,
      earliestDecisionMinuteNewYork: 14 * 60 + 30,
      priorExactBars: 8,
    });
    expect(exploratory.OFFICIAL_SOURCE_URLS).toEqual([
      'https://www.cmegroup.com/trading/energy/files/NYMEX_Energy_Futures_Daily_Settlement_Procedure.pdf',
      'https://www.cmegroup.com/trading/about-settlements.html',
    ]);
  });

  test('audits sealed-boundary, exact-grid, OHLC, and nonnegative volume fail closed', () => {
    const valid = candle(exploratory.DATA_FROM);
    expect(exploratory.auditRows([valid])).toMatchObject({
      invalidTimeCount: 0,
      offGridCount: 0,
      invalidGeometryCount: 0,
    });
    expect(exploratory.auditRows([
      candle(exploratory.PRE_HOLDOUT_TO),
    ]).invalidTimeCount).toBe(1);
    expect(exploratory.auditRows([
      candle('2025-02-03T01:02:00.000Z'),
    ]).offGridCount).toBe(1);
    expect(exploratory.auditRows([
      candle('2025-02-03T01:00:00.000Z', {
        open: 100,
        high: 99,
        low: 98,
        close: 100,
        tickVolume: -1,
      }),
    ]).invalidGeometryCount).toBe(1);
  });

  test('maps Helsinki winter and summer 21:25 wall clocks to New York 14:25', () => {
    const hypothesis = exploratory.TIME_HYPOTHESES.find(
      (row) => row.id === 'BROKER_EET_EEST_EUROPE_HELSINKI',
    );
    const winter = exploratory.mapCacheTimestamp('2025-02-12T21:25:00.000Z', hypothesis);
    const summer = exploratory.mapCacheTimestamp('2025-07-15T21:25:00.000Z', hypothesis);
    expect(winter.status).toBe('ok');
    expect(summer.status).toBe('ok');
    expect(exploratory.newYorkParts(winter.epoch).minuteOfDay).toBe(14 * 60 + 25);
    expect(exploratory.newYorkParts(summer.epoch).minuteOfDay).toBe(14 * 60 + 25);
    expect(exploratory.newYorkParts(winter.epoch).dstRegime).toBe('NEW_YORK_STANDARD');
    expect(exploratory.newYorkParts(summer.epoch).dstRegime).toBe('NEW_YORK_DAYLIGHT');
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

  test('uses exactly eight preceding M5 bars and the 14:25 proxy bucket', () => {
    const observation = exploratory.evaluateSettlementDay(
      '2025-01-15',
      syntheticDayGroup({ eventVolume: 30 }),
    );
    expect(observation).toMatchObject({
      complete: true,
      eventVolumeRatio: 3,
      localWindowVolumeRank: 1,
      localWindowTopThree: true,
    });
    expect(observation.proxyBucketEndEpochExclusive
      - observation.proxyBucketStartEpoch).toBe(5 * 60000);
  });

  test('does not fill or nearest-match a missing exact M5 leg', () => {
    const group = syntheticDayGroup();
    group.byMinute.delete(14 * 60 + 5);
    expect(exploratory.evaluateSettlementDay(group.date, group)).toEqual({
      date: group.date,
      complete: false,
      reason: 'missing_exact_window_leg',
    });
  });

  test('rejects forbidden revenue-path fields and aliases recursively', () => {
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
      phaseA: {
        completeEventDays: 250,
        medianEventVolumeRatio: 1.7,
        localWindowTopThreeRate: 0.7,
      },
    })).toBe(true);
  });

  test('requires one common winner with both frozen separation margins', () => {
    const finalized = exploratory.finalizeHypothesisChecks([
      diagnostic('A', 0.80, 2.00),
      diagnostic('B', 0.60, 1.60),
      diagnostic('C', 0.50, 1.50),
      diagnostic('D', 0.45, 1.40),
    ]);
    expect(finalized.find((row) => row.id === 'A')).toMatchObject({
      winnerTopThreeMargin: 0.20,
      winnerVolumeRatioMargin: 0.40,
      allPass: true,
    });
    expect(exploratory.selectTimeContract(finalized)).toMatchObject({
      status: 'PASS_UNIQUE_EMPIRICAL_TIME_CONTRACT',
      selectedHypothesisId: 'A',
    });
  });

  test('does not combine separate top-three and ratio leaders', () => {
    const finalized = exploratory.finalizeHypothesisChecks([
      diagnostic('A', 0.80, 1.60),
      diagnostic('B', 0.60, 2.00),
      diagnostic('C', 0.50, 1.50),
      diagnostic('D', 0.45, 1.40),
    ]);
    expect(finalized.every((row) => row.checks.winnerSeparation === false)).toBe(true);
    expect(exploratory.selectTimeContract(finalized).status).toBe('STOP_DATA_CONTRACT');
  });

  test('M5-only alignment cannot be promoted to proven start-label semantics', () => {
    const evidence = exploratory.buildStartLabelEvidence([
      candle('2025-02-03T01:00:00.000Z'),
      candle('2025-02-03T01:05:00.000Z'),
    ]);
    expect(evidence).toMatchObject({
      proven: false,
      structuralGridRate: 1,
    });
    const finalized = exploratory.finalizeHypothesisChecks([
      diagnostic('A', 0.80, 2.00, { startLabel: false }),
      diagnostic('B', 0.60, 1.60, { startLabel: false }),
      diagnostic('C', 0.50, 1.50, { startLabel: false }),
      diagnostic('D', 0.45, 1.40, { startLabel: false }),
    ]);
    expect(exploratory.selectTimeContract(finalized)).toMatchObject({
      status: 'STOP_DATA_CONTRACT',
      selectedHypothesisId: null,
      reason: 'start_label_unproven',
    });
  });

  test('maintenance/weekend scoring is clock-based and favors aligned mapping', () => {
    const helsinki = exploratory.TIME_HYPOTHESES.find(
      (row) => row.id === 'BROKER_EET_EEST_EUROPE_HELSINKI',
    );
    const utc = exploratory.TIME_HYPOTHESES.find(
      (row) => row.id === 'CACHE_LABEL_IS_UTC',
    );
    const rows = [
      candle('2025-01-17T23:55:00.000Z'),
      candle('2025-01-20T01:00:00.000Z'),
    ];
    const aligned = exploratory.summarizeMaintenanceWeekendClock(
      exploratory.mapRows(rows, helsinki).rows,
    );
    const misaligned = exploratory.summarizeMaintenanceWeekendClock(
      exploratory.mapRows(rows, utc).rows,
    );
    expect(aligned).toMatchObject({
      samples: 1,
      weekendSamples: 1,
      alignedCount: 1,
      alignmentRate: 1,
    });
    expect(misaligned.alignmentRate).toBe(0);
  });

  test('write-once report refuses to overwrite the first artifact', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'xti-settlement-report-'));
    const outputPath = path.join(directory, 'report.json');
    const report = { phaseA: { status: 'STOP_DATA_CONTRACT' } };
    const first = exploratory.writeOnceReport(outputPath, report);
    expect(first.sha256).toMatch(/^[a-f0-9]{64}$/);
    expect(() => exploratory.writeOnceReport(outputPath, report)).toThrow(
      expect.objectContaining({ code: 'WRITE_ONCE_REPORT_EXISTS' }),
    );
    fs.rmSync(directory, { recursive: true, force: true });
  });

  test('real-cache Phase A opens only the frozen M5 window and never unlocks B', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'xti-settlement-run-'));
    const outputPath = path.join(directory, 'phase-a.json');
    const result = exploratory.runResearch({ outputPath });
    expect(result.report).toMatchObject({
      researchId:
        'XTIUSD_NYMEX_DAILY_SETTLEMENT_PRESSURE_RELEASE_EXPLORATORY_20260727',
      finalStatus: 'STOP_DATA_CONTRACT',
      stageBAllowed: false,
      stageBStatus: 'NOT_RUN_PHASE_A_ONLY',
      frozenContract: {
        inputTimeframe: '5m',
        inputSeriesCount: 1,
        exactTimestampOnly: true,
        fillMissingBars: false,
        nearestTimestampMatch: false,
        deriveOtherTimeframes: false,
      },
      phaseA: {
        startLabelEvidence: { proven: false },
        selection: { reason: 'start_label_unproven' },
      },
    });
    expect(Date.parse(result.report.dataIdentity.inputAudit.first))
      .toBeGreaterThanOrEqual(Date.parse(exploratory.DATA_FROM));
    expect(Date.parse(result.report.dataIdentity.inputAudit.last))
      .toBeLessThan(Date.parse(exploratory.PRE_HOLDOUT_TO));
    expect(result.report.dataIdentity.openedChunkFiles.every(
      (file) => String(file).slice(0, 7) < '2026-03',
    )).toBe(true);
    expect(result.report.phaseA.diagnostics).toHaveLength(4);
    expect(exploratory.assertNoOutcomeFields(result.report)).toBe(true);
    fs.rmSync(directory, { recursive: true, force: true });
  });
});
