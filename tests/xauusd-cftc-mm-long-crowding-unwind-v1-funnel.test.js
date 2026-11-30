const diagnostic = require('../scripts/diagnose-xauusd-cftc-mm-long-crowding-unwind-v1-funnel');

function weeklyRows(count, overrides = {}) {
  const start = Date.parse('2018-01-02T00:00:00.000Z');
  return Array.from({ length: count }, (_, index) => {
    const reportDate = new Date(start + index * 7 * 86400000).toISOString().slice(0, 10);
    return {
      reportDate,
      availableAt: new Date(start + index * 7 * 86400000 + 4 * 86400000).toISOString(),
      marketCode: '088691',
      openInterest: 1000,
      managedMoneyLong: 600 + index,
      managedMoneyShort: 200,
      ...(overrides[index] || {}),
    };
  });
}

function candle(time, values = {}) {
  return {
    time,
    open: 2000,
    high: 2002,
    low: 1998,
    close: 2001,
    spread: 25,
    tickVolume: 100,
    ...values,
  };
}

describe('XAUUSD CFTC Managed Money unwind V1 Phase A contracts', () => {
  test('uses nearest-rank quantiles with the frozen strict definition', () => {
    expect(diagnostic.nearestRankQuantile([5, 1, 4, 2, 3], 0.85)).toBe(5);
    expect(diagnostic.nearestRankQuantile([5, 1, 4, 2, 3], 0.20)).toBe(1);
    expect(() => diagnostic.nearestRankQuantile([], 0.85)).toThrow();
    expect(() => diagnostic.nearestRankQuantile([1, Number.NaN], 0.85)).toThrow();
  });

  test('computes calendar Mondays without confusing report and release dates', () => {
    expect(diagnostic.nextMondayAfter('2024-01-02')).toBe('2024-01-08');
    expect(diagnostic.nextMondayAfter('2024-01-08')).toBe('2024-01-15');
    expect(diagnostic.mondayOfDate('2024-01-12')).toBe('2024-01-08');
  });

  test('fails closed on wrong market, duplicates, disorder, and invalid values', () => {
    const valid = weeklyRows(2);
    expect(diagnostic.normalizeCftcRows(valid)).toHaveLength(2);
    expect(() => diagnostic.normalizeCftcRows([
      { ...valid[0], marketCode: '088691' },
      { ...valid[1], reportDate: valid[0].reportDate },
    ])).toThrow(/Duplicate/);
    expect(() => diagnostic.normalizeCftcRows([
      { ...valid[1] },
      { ...valid[0] },
    ])).toThrow(/not strictly ascending/);
    expect(() => diagnostic.normalizeCftcRows([
      { ...valid[0], marketCode: '123456' },
    ])).toThrow(/Unexpected CFTC market code/);
    expect(() => diagnostic.normalizeCftcRows([
      { ...valid[0], openInterest: 0 },
    ])).toThrow(/Invalid CFTC position values/);
  });

  test('excludes the sealed holdout before signal construction', () => {
    const rows = [
      {
        reportDate: '2024-12-24',
        availableAt: '2024-12-28T05:00:00.000Z',
        marketCode: '088691',
        openInterest: 1000,
        managedMoneyLong: 600,
        managedMoneyShort: 200,
      },
      {
        reportDate: '2024-12-31',
        availableAt: '2025-01-04T05:00:00.000Z',
        marketCode: '088691',
        openInterest: 1000,
        managedMoneyLong: 590,
        managedMoneyShort: 210,
      },
    ];
    expect(diagnostic.normalizeCftcRows(rows)).toHaveLength(1);
  });

  test('requires a continuous 157-week chain and excludes current values from thresholds', () => {
    const normalized = diagnostic.normalizeCftcRows(weeklyRows(158));
    const ready = diagnostic.evaluateCftcSignal(
      normalized,
      157,
      Date.parse('2025-01-01T00:00:00.000Z'),
    );
    expect(ready.ready).toBe(true);
    const withGap = weeklyRows(158);
    withGap[100].reportDate = '2019-12-10';
    withGap[100].availableAt = '2019-12-14T00:00:00.000Z';
    expect(() => diagnostic.normalizeCftcRows(withGap)).toThrow(/not strictly ascending|Duplicate/);
    const tooShort = diagnostic.evaluateCftcSignal(
      normalized,
      156,
      Date.parse('2025-01-01T00:00:00.000Z'),
    );
    expect(tooShort).toEqual({
      ready: false,
      reason: 'insufficient_continuous_157_week_history',
    });
  });

  test('reports the longest exact seven-day chain without treating holiday shifts as missing values', () => {
    const rows = diagnostic.normalizeCftcRows(weeklyRows(10));
    rows[5].reportEpoch += 86400000;
    rows[5].reportDate = new Date(rows[5].reportEpoch).toISOString().slice(0, 10);
    const quality = diagnostic.analyzeWeeklyContinuity(rows);
    expect(quality.longestExactSevenDaySegment.rows).toBe(5);
    expect(quality.canEvaluateAnyFrozenSignal).toBe(false);
    expect(quality.gapDayCounts).toMatchObject({ 7: 7, 8: 1, 6: 1 });
  });

  test('uses Europe/London local keys across DST', () => {
    expect(diagnostic.localMinuteKey(Date.parse('2024-01-08T08:15:00.000Z')))
      .toBe('2024-01-08T08:15');
    expect(diagnostic.localMinuteKey(Date.parse('2024-07-08T07:15:00.000Z')))
      .toBe('2024-07-08T08:15');
  });

  test('requires the frozen W1 confirmation to complete strictly after release', () => {
    const week = { last: '2024-01-05T22:45:00.000Z' };
    expect(diagnostic.weekCompletedAfterRelease(
      week,
      Date.parse('2024-01-05T22:50:00.000Z'),
    )).toBe(true);
    expect(diagnostic.weekCompletedAfterRelease(
      week,
      Date.parse('2024-01-05T23:00:00.000Z'),
    )).toBe(false);
  });

  test('rejects malformed M15 candles rather than normalizing them silently', () => {
    expect(() => diagnostic.normalizeCandles([
      candle('2024-01-01T00:01:00.000Z'),
    ])).toThrow(/Invalid M15 candle time/);
    expect(() => diagnostic.normalizeCandles([
      candle('2024-01-01T00:00:00.000Z'),
      candle('2024-01-01T00:00:00.000Z'),
    ])).toThrow(/Duplicate/);
    expect(() => diagnostic.normalizeCandles([
      candle('2024-01-01T00:00:00.000Z', { high: 1990 }),
    ])).toThrow(/Invalid M15 OHLC/);
  });

  test('does not permit outcome fields in a Phase A report', () => {
    expect(diagnostic.assertNoOutcomeFields({
      stageCounts: { crowding: 3 },
      riskGeometry: { atr20: 12.5 },
    })).toBe(true);
    expect(() => diagnostic.assertNoOutcomeFields({
      nested: { profitFactor: 1.2 },
    })).toThrow(/forbidden/);
    expect(() => diagnostic.assertNoOutcomeFields({
      events: [{ futureReturn: 0.01 }],
    })).toThrow(/forbidden/);
  });

  test('fails the code-generation gate when coverage, costs, baselines, and placebos are absent', () => {
    const cftc = diagnostic.normalizeCftcRows(weeklyRows(158));
    const prices = diagnostic.normalizeCandles([
      candle('2021-01-04T08:00:00.000Z'),
      candle('2021-01-04T08:15:00.000Z'),
    ]);
    const gate = diagnostic.evaluateGate(cftc, diagnostic.buildPriceIndex(prices), {
      byFold: {},
      terminalReasons: {
        swap_commission_slippage_contract_missing: 1,
        broker_min_lot_risk_contract_missing: 1,
      },
    });
    expect(gate.decision).toBe('NO_CODE_REJECT');
    expect(gate.checks.cftcPointInTimeSnapshotComplete).toBe(false);
    expect(gate.checks.rawCftcHtmlArchivedForOfflineReproduction).toBe(false);
    expect(gate.checks.exactSevenDayCftcChainAtLeast158Rows).toBe(false);
    expect(gate.checks.releaseThenW1CausalOrderConsistent).toBe(false);
    expect(gate.checks.brokerCalendarCompletenessContractVerified).toBe(false);
    expect(gate.checks.finalHoldoutUnexposed).toBe(false);
    expect(gate.checks.matchedBaselinesComplete).toBe(false);
    expect(gate.checks.allSixTimeShiftPlacebosComplete).toBe(false);
  });
});
