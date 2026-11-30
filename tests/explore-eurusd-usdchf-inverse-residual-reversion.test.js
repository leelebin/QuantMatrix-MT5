'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const exploratory = require(
  '../scripts/explore-eurusd-usdchf-inverse-residual-reversion',
);

function candle(time, patch = {}) {
  const close = patch.close ?? 1;
  return {
    time,
    open: patch.open ?? close,
    high: patch.high ?? close + 0.001,
    low: patch.low ?? close - 0.001,
    close,
    tickVolume: patch.tickVolume ?? 100,
    spread: patch.spread ?? 10,
  };
}

function exactRows(count, start = Date.parse('2024-08-01T00:00:00.000Z')) {
  return Array.from({ length: count }, (_, index) => (
    candle(new Date(start + index * exploratory.HOUR_MS).toISOString())
  ));
}

function exactPairs(count, start = Date.parse('2025-01-02T00:00:00.000Z')) {
  return Array.from({ length: count }, (_, index) => {
    const time = new Date(start + index * exploratory.HOUR_MS).toISOString();
    return {
      epoch: Date.parse(time),
      time,
      trade: candle(time),
      reference: candle(time),
    };
  });
}

function residualFixture() {
  const pairs = exactPairs(484);
  const validReturns = [];
  for (let index = 0; index < 480; index += 1) {
    const referenceReturn = (((index * 37) % 101) - 50) * 0.00001;
    const residual = (((index * 17) % 97) - 48) * 0.000001;
    validReturns.push({
      pairIndex: index + 1,
      time: pairs[index + 1].time,
      cacheLabelMonth: pairs[index + 1].time.slice(0, 7),
      tradeReturn: -1.2 * referenceReturn + residual,
      referenceReturn,
    });
  }
  validReturns.push({
    pairIndex: 481,
    time: pairs[481].time,
    cacheLabelMonth: pairs[481].time.slice(0, 7),
    tradeReturn: 0.00020,
    referenceReturn: 0,
  });
  validReturns.push({
    pairIndex: 482,
    time: pairs[482].time,
    cacheLabelMonth: pairs[482].time.slice(0, 7),
    tradeReturn: -0.00014,
    referenceReturn: 0.00020,
  });
  const candidateTime = pairs[483].time;
  const timestampOnly = { time: candidateTime };
  for (const field of ['open', 'high', 'low', 'close', 'tickVolume', 'spread']) {
    Object.defineProperty(timestampOnly, field, {
      get() {
        throw new Error(`candidate price accessed: ${field}`);
      },
    });
  }
  pairs[483] = {
    epoch: Date.parse(candidateTime),
    time: candidateTime,
    trade: timestampOnly,
    reference: timestampOnly,
  };
  return {
    pairs,
    structure: exploratory.buildPairStructure(pairs),
    validReturns,
  };
}

function event(time, direction) {
  return {
    candidateTime: time,
    cacheLabelMonth: time.slice(0, 7),
    direction,
  };
}

describe('EURUSD/USDCHF inverse residual reversion no-outcome A/B', () => {
  test('freezes identity, input boundary, six perturbations, and eight unrun C candidates', () => {
    expect(exploratory.RESEARCH_ID)
      .toBe('EURUSD_USDCHF_INVERSE_RESIDUAL_REVERSION_EXPLORATORY_20260727');
    expect(exploratory.TRADE_SYMBOL).toBe('EURUSD');
    expect(exploratory.REFERENCE_SYMBOL).toBe('USDCHF');
    expect(exploratory.TIMEFRAME).toBe('1h');
    expect(exploratory.DATA_FROM).toBe('2024-08-01T00:00:00.000Z');
    expect(exploratory.PRE_HOLDOUT_TO).toBe('2026-01-01T00:00:00.000Z');
    expect(exploratory.SEALED_HOLDOUT_FROM).toBe(exploratory.PRE_HOLDOUT_TO);
    expect(exploratory.BASE_PARAMETERS).toEqual({
      betaWindow: 480,
      zEntry: 2,
      minimumShrinkFraction: 0.25,
      cooldownExactBars: 24,
      gapExclusionHours: 24,
    });
    expect(exploratory.PERTURBATIONS).toHaveLength(6);
    expect(exploratory.FROZEN_STAGE_C).toMatchObject({
      executionStatus: 'FROZEN_NOT_RUN',
      baseSignalMutable: false,
      stopAtr14: 1.2,
      entryFill: 'next_bar_open',
      baselineCost: { slippagePerSidePrice: 0.00002 },
      stressCost: { spreadMultiplier: 1.5, slippagePerSidePrice: 0.00004 },
    });
    expect(exploratory.FROZEN_STAGE_C.candidates).toHaveLength(8);
    expect(exploratory.FROZEN_STAGE_C.intervals.design)
      .toEqual({
        from: '2024-10-01T00:00:00.000Z',
        toExclusive: '2025-07-01T00:00:00.000Z',
      });
  });

  test('joins only identical timestamps without fill or nearest matching', () => {
    const trade = exactRows(3);
    const reference = [
      exactRows(3)[0],
      candle(new Date(Date.parse(exactRows(3)[1].time) + 1000).toISOString()),
      exactRows(3)[2],
    ];
    const joined = exploratory.exactTimestampJoin(trade, reference);
    expect(joined.summary).toEqual({
      alignment: 'exact_timestamp_only_no_fill_no_nearest_neighbor',
      exactPairCount: 2,
      onlyTradeCount: 1,
      onlyReferenceCount: 1,
      tradeCoverage: 2 / 3,
      referenceCoverage: 2 / 3,
    });
    expect(joined.pairs.map((row) => row.time))
      .toEqual([trade[0].time, trade[2].time]);
  });

  test('audits both legs fail closed on range, ordering, duplicate, and geometry defects', () => {
    const valid = exactRows(2);
    expect(exploratory.auditLegRows(valid).passed).toBe(true);
    const duplicate = [valid[0], valid[0]];
    expect(exploratory.auditLegRows(duplicate)).toMatchObject({
      duplicateCount: 1,
      outOfOrderCount: 1,
      passed: false,
    });
    expect(exploratory.auditLegRows([
      candle(exploratory.PRE_HOLDOUT_TO),
    ])).toMatchObject({
      outsideFrozenRangeCount: 1,
      passed: false,
    });
    expect(exploratory.auditLegRows([{
      ...valid[0],
      high: 0.9,
      low: 0.8,
      open: 1,
      close: 1,
    }])).toMatchObject({
      invalidGeometryCount: 1,
      passed: false,
    });
  });

  test('marks exactly 24 pair positions on each side of a timestamp gap', () => {
    const pairs = exactPairs(90);
    const shifted = Date.parse(pairs[40].time) + 48 * exploratory.HOUR_MS;
    for (let index = 40; index < pairs.length; index += 1) {
      const time = new Date(shifted + (index - 40) * exploratory.HOUR_MS).toISOString();
      pairs[index] = {
        epoch: Date.parse(time),
        time,
        trade: candle(time),
        reference: candle(time),
      };
    }
    const structure = exploratory.buildPairStructure(pairs, 24);
    expect(structure.gapCount).toBe(1);
    expect(structure.nearGap[15]).toBe(false);
    expect(structure.nearGap[16]).toBe(true);
    expect(structure.nearGap[63]).toBe(true);
    expect(structure.nearGap[64]).toBe(false);
    expect(exploratory.exactHourlySequence(structure, 39, 40)).toBe(false);
  });

  test('uses exact one-hour transitions and detects inverse monthly correlation', () => {
    const observations = [];
    for (let month = 1; month <= 15; month += 1) {
      for (let index = 0; index < 30; index += 1) {
        const referenceReturn = (index - 14.5) * 0.00001;
        observations.push({
          pairIndex: observations.length + 1,
          time: `2025-${String(month).padStart(2, '0')}-15T12:00:00.000Z`,
          cacheLabelMonth: `2025-${String(month).padStart(2, '0')}`,
          tradeReturn: -1.1 * referenceReturn,
          referenceReturn,
        });
      }
    }
    const monthly = exploratory.monthlyInverseCorrelation(observations);
    expect(monthly.monthCount).toBe(15);
    expect(monthly.medianPearson).toBeCloseTo(-1, 12);
    expect(monthly.monthShareAtOrBelowMinus0_50).toBe(1);
    const rolling = exploratory.rollingBetaEvidence(observations, 100);
    expect(rolling.negativeShare).toBe(1);
  });

  test('estimates OLS trade-on-reference beta with an intercept', () => {
    const observations = [-2, -1, 0, 1, 2].map((referenceReturn) => ({
      referenceReturn,
      tradeReturn: 0.25 - 1.5 * referenceReturn,
    }));
    expect(exploratory.olsBeta(observations)).toBeCloseTo(-1.5, 12);
    expect(exploratory.scaledMad([-2, -1, 0, 1, 2], 0)).toBeCloseTo(1.4826, 12);
  });

  test('forms a SHORT candidate only after shrink confirmation without reading candidate prices', () => {
    const fixture = residualFixture();
    const built = exploratory.buildResidualObservations({
      ...fixture,
      betaWindow: 480,
    });
    expect(built.observations).toHaveLength(1);
    expect(built.observations[0]).toMatchObject({
      candidatePairIndex: 483,
      candidateTime: fixture.pairs[483].time,
      currentTime: fixture.pairs[481].time,
      confirmationTime: fixture.pairs[482].time,
      direction: 'SHORT',
      historicalObservationCount: 480,
    });
    expect(Math.abs(built.observations[0].z)).toBeGreaterThan(2);
    expect(built.observations[0].shrinkFraction).toBeGreaterThan(0.25);
  });

  test('common constant label shift preserves signal pair indices and directions', () => {
    const fixture = residualFixture();
    const base = exploratory.buildSignalFunnel(fixture);
    const shiftMs = 37 * 60 * 1000;
    const shiftedPairs = fixture.pairs.map((pair) => {
      const time = new Date(Date.parse(pair.time) + shiftMs).toISOString();
      return {
        epoch: Date.parse(time),
        time,
        trade: { time },
        reference: { time },
      };
    });
    const shiftedReturns = fixture.validReturns.map((row) => {
      const time = new Date(Date.parse(row.time) + shiftMs).toISOString();
      return {
        ...row,
        time,
        cacheLabelMonth: time.slice(0, 7),
      };
    });
    const shifted = exploratory.buildSignalFunnel({
      pairs: shiftedPairs,
      structure: exploratory.buildPairStructure(shiftedPairs),
      validReturns: shiftedReturns,
    });
    expect(base.events.map((row) => [row.candidatePairIndex, row.direction]))
      .toEqual(shifted.events.map((row) => [row.candidatePairIndex, row.direction]));
  });

  test('confirmation must keep the residual sign and EURUSD must agree with reversion', () => {
    const fixture = residualFixture();
    fixture.validReturns.at(-1).tradeReturn = 0.00034;
    const built = exploratory.buildResidualObservations({
      ...fixture,
      betaWindow: 480,
    });
    expect(built.observations).toHaveLength(0);
    expect(built.rejectionCounts.trade_leg_direction_disagrees).toBe(1);
  });

  test('enforces 24 exact joined bars of cooldown', () => {
    expect(exploratory.cooldownAllows(null, 100, 24)).toBe(true);
    expect(exploratory.cooldownAllows(100, 123, 24)).toBe(false);
    expect(exploratory.cooldownAllows(100, 124, 24)).toBe(true);
  });

  test('compares rebuilt event sets by count, direction, and timestamp Jaccard', () => {
    const baseline = [
      event('2025-01-01T00:00:00.000Z', 'LONG'),
      event('2025-01-02T00:00:00.000Z', 'SHORT'),
      event('2025-01-03T00:00:00.000Z', 'LONG'),
    ];
    const variant = [
      event('2025-01-01T00:00:00.000Z', 'LONG'),
      event('2025-01-02T00:00:00.000Z', 'LONG'),
      event('2025-01-04T00:00:00.000Z', 'SHORT'),
    ];
    expect(exploratory.compareEventSets(baseline, variant)).toEqual({
      referenceCount: 3,
      candidateCount: 3,
      countRatio: 1,
      sharedTimes: 2,
      directionAgreement: 0.5,
      jaccard: 0.5,
    });
  });

  test('requires every distribution and all six perturbation stability checks', () => {
    const baseline = {
      eventCount: 120,
      directionCounts: { LONG: 60, SHORT: 60 },
      eventMonths: 12,
      maximumSingleMonthShare: 0.10,
      topThreeMonthShare: 0.30,
    };
    const rows = exploratory.PERTURBATIONS.map((row) => ({
      id: row.id,
      comparison: {
        countRatio: 1,
        directionAgreement: 1,
        jaccard: 1,
      },
    }));
    expect(exploratory.evaluatePhaseBGate(baseline, rows).status)
      .toBe('PERMIT_EXPLORATORY_TRAINING_REPLAY');
    rows[0].comparison.jaccard = 0.59;
    expect(exploratory.evaluatePhaseBGate(baseline, rows).status)
      .toBe('STOP_SIGNAL_INSTABILITY');
  });

  test('rejects outcome fields and narrowly allows only contemporaneous feature returns', () => {
    const forbidden = [
      'futureClose',
      'forwardPrice',
      'nextBarClose',
      'nextCandleClose',
      'reward',
      'targetHit',
      'stopHit',
      'exit',
      'hitRate',
      'PF',
      'P-L',
      'ROI',
      'return',
      'MFE',
      'MAE',
    ];
    for (const field of forbidden) {
      expect(() => exploratory.assertNoOutcomeFields({
        safe: { [field]: 1 },
      })).toThrow(/forbidden outcome field/);
    }
    expect(() => exploratory.assertNoOutcomeFields({
      tradeReturn: 0.001,
    })).toThrow(/forbidden outcome field/);
    expect(exploratory.assertNoOutcomeFeatureRows([{
      pairIndex: 1,
      time: '2025-01-01T01:00:00.000Z',
      cacheLabelMonth: '2025-01',
      tradeReturn: 0.001,
      referenceReturn: -0.001,
    }])).toBe(true);
    expect(() => exploratory.assertNoOutcomeFeatureRows([{
      pairIndex: 1,
      tradeReturn: 0.001,
      futureClose: 1.1,
    }])).toThrow(/forbidden outcome field/);
    expect(exploratory.assertNoOutcomeFields({
      monthlyPearson: -0.8,
      noOutcomeFieldsRead: true,
    })).toBe(true);
  });

  test('write-once output refuses overwrite', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'eurusd-usdchf-'));
    const outputPath = path.join(directory, 'report.json');
    try {
      exploratory.writeOnceReport(outputPath, { status: 'FIRST' });
      expect(() => exploratory.writeOnceReport(outputPath, { status: 'SECOND' }))
        .toThrow();
      expect(JSON.parse(fs.readFileSync(outputPath, 'utf8')))
        .toEqual({ status: 'FIRST' });
    } finally {
      fs.rmSync(directory, { recursive: true, force: true });
    }
  });

  test('real loader reads only frozen H1 chunks and never opens the sealed boundary', () => {
    const input = exploratory.loadInput();
    expect(input.trade.audit.passed).toBe(true);
    expect(input.reference.audit.passed).toBe(true);
    expect(input.trade.rows.every(
      (row) => Date.parse(row.time) < Date.parse(exploratory.SEALED_HOLDOUT_FROM),
    )).toBe(true);
    expect(input.reference.rows.every(
      (row) => Date.parse(row.time) < Date.parse(exploratory.SEALED_HOLDOUT_FROM),
    )).toBe(true);
    expect(input.trade.openedChunkFiles.some((file) => file.startsWith('2026-')))
      .toBe(false);
    expect(input.reference.openedChunkFiles.some((file) => file.startsWith('2026-')))
      .toBe(false);
    const joined = exploratory.exactTimestampJoin(
      input.trade.rows,
      input.reference.rows,
    );
    expect(joined.summary.exactPairCount).toBeGreaterThanOrEqual(8000);
    expect(joined.summary.tradeCoverage).toBeGreaterThanOrEqual(0.98);
    expect(joined.summary.referenceCoverage).toBeGreaterThanOrEqual(0.98);
  });
});
