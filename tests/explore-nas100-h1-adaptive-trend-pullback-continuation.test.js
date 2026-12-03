'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const research = require('../scripts/explore-nas100-h1-adaptive-trend-pullback-continuation');

const {
  FROZEN_CONTRACT,
  HOUR_MS,
  PRE_HOLDOUT_TO,
  RESEARCH_ID,
  assertNoOutcomeFields,
  assertReportOutcomePermissions,
  auditRows,
  buildFeatureRows,
  buildSeriesStructure,
  compareEventSets,
  cooldownAllows,
  evaluatePhaseBGate,
  evaluateSignalAtIndex,
  exactH1Window,
  loadCache,
  resolveTradePath,
  runPhaseA,
  runPhaseC,
  writeOnceReport,
} = research;

function candle(time, close = 100, overrides = {}) {
  return {
    time: new Date(time).toISOString(),
    open: close - 0.25,
    high: close + 1,
    low: close - 1,
    close,
    spread: 1,
    ...overrides,
  };
}

function exactRows({
  count,
  start = '2023-01-01T00:00:00.000Z',
  closeForIndex = (index) => 100 + index,
} = {}) {
  const startEpoch = new Date(start).getTime();
  return Array.from({ length: count }, (_, index) => (
    candle(startEpoch + index * HOUR_MS, closeForIndex(index))
  ));
}

function manualLongSignalFixture(labelShiftMs = 0, guardedCandidate = false) {
  const rows = exactRows({
    count: 15,
    start: new Date(
      new Date('2023-03-01T00:00:00.000Z').getTime() + labelShiftMs,
    ).toISOString(),
    closeForIndex: () => 111,
  });
  rows[10] = candle(rows[10].time, 110, {
    open: 112,
    high: 113,
    low: 109,
    close: 110,
  });
  rows[11] = candle(rows[11].time, 109, {
    open: 111,
    high: 112,
    low: 108,
    close: 109,
  });
  rows[12] = candle(rows[12].time, 108, {
    open: 110,
    high: 111,
    low: 107,
    close: 108,
  });
  rows[13] = candle(rows[13].time, 114, {
    open: 108,
    high: 115,
    low: 107,
    close: 114,
  });
  if (guardedCandidate) {
    const time = rows[14].time;
    const guarded = { time };
    for (const field of ['open', 'high', 'low', 'close', 'spread']) {
      Object.defineProperty(guarded, field, {
        enumerable: true,
        get() {
          throw new Error(`Phase B read candidate ${field}`);
        },
      });
    }
    rows[14] = guarded;
  }
  const features = rows.map(() => ({
    fastEMA: 110,
    slowEMA: 100,
    slowSlope: 1,
    atr: 10,
  }));
  return {
    rows,
    features,
    structure: buildSeriesStructure(rows),
    parameters: {
      fastEMA: 3,
      slowEMA: 5,
      slowEMASlopeBars: 2,
      atrPeriod: 3,
      pullbackBars: 3,
      minimumCounterTrendBars: 2,
      fastEmaNeighborhoodAtr: 0.5,
      confirmationMinimumBodyToRange: 0.55,
      cooldownExactBars: 12,
    },
  };
}

describe('frozen exploratory contract', () => {
  test('freezes the requested identity, boundaries, gates, matrix, and permissions', () => {
    expect(RESEARCH_ID).toBe(
      'NAS100_H1_ADAPTIVE_TREND_PULLBACK_CONTINUATION_EXPLORATORY_20260727',
    );
    expect(FROZEN_CONTRACT.input.halfOpen).toEqual({
      from: '2020-08-01T00:00:00.000Z',
      toExclusive: '2026-01-01T00:00:00.000Z',
    });
    expect(FROZEN_CONTRACT.input.sealedFrom).toBe(PRE_HOLDOUT_TO);
    expect(FROZEN_CONTRACT.phaseA.gates).toEqual({
      structurallyValidRows: true,
      duplicateCount: 0,
      minimumRows: 20000,
      minimumCacheLabelMonths: 60,
      minimumExactConsecutiveH1Transitions: 15000,
    });
    expect(FROZEN_CONTRACT.phaseB.featureContract).toMatchObject({
      fastEMA: 48,
      slowEMA: 192,
      slowEMASlopeBars: 24,
      atrPeriod: 14,
    });
    expect(FROZEN_CONTRACT.phaseB.perturbations).toHaveLength(8);
    expect(FROZEN_CONTRACT.phaseB.gates).toMatchObject({
      minimumIndependentEvents: 180,
      minimumMinorityDirectionEvents: 40,
      minimumEventMonths: 36,
      maximumSingleMonthShare: 0.08,
      maximumTopThreeMonthShare: 0.2,
      perturbationCountRatio: [0.65, 1.35],
      perturbationDirectionAgreement: 1,
      perturbationJaccard: 0.45,
    });
    expect(FROZEN_CONTRACT.phaseC.candidates).toHaveLength(8);
    expect(FROZEN_CONTRACT.phaseC.baselines).toEqual([
      'same_event_fixed_LONG',
      'same_event_fixed_SHORT',
      'same_event_seeded_random_direction',
      'simple_EMA48_EMA192_cross',
      'no_confirmation_pullback',
    ]);
    expect(FROZEN_CONTRACT.phaseC.baselineCost).toEqual({
      spreadSource: 'actual_entry_candle_spread',
      slippagePerSideIndexPoints: 0.5,
    });
    expect(FROZEN_CONTRACT.phaseC.stressCost).toEqual({
      spreadMultiplier: 1.5,
      slippagePerSideIndexPoints: 1,
    });
    expect(FROZEN_CONTRACT.permissions).toEqual({
      strategyLogicCreated: false,
      registryChanged: false,
      defaultsChanged: false,
      persistenceChanged: false,
      runtimeChanged: false,
      paperLivePermission: false,
      tradingPermission: false,
    });
    expect(Object.isFrozen(FROZEN_CONTRACT)).toBe(true);
    expect(Object.isFrozen(FROZEN_CONTRACT.phaseB.gates)).toBe(true);
  });
});

describe('Phase A data contract', () => {
  test('audits invalid structure, duplicate timestamps, spread, and sealed rows', () => {
    const duplicateTime = '2025-12-31T22:00:00.000Z';
    const rows = [
      candle(duplicateTime, 100),
      candle(duplicateTime, 100, { spread: -1 }),
      candle('2026-01-01T00:00:00.000Z', 100, {
        high: 90,
        low: 110,
      }),
    ];
    const audit = auditRows(rows);
    expect(audit.passed).toBe(false);
    expect(audit.duplicateCount).toBe(1);
    expect(audit.outOfOrderCount).toBe(1);
    expect(audit.outsideFrozenRangeCount).toBe(1);
    expect(audit.invalidSpreadCount).toBe(1);
    expect(audit.invalidGeometryCount).toBe(1);
  });

  test('counts only exact H1 transitions and resets EMA/ATR at a gap', () => {
    const first = exactRows({ count: 6 });
    const secondStart =
      new Date(first.at(-1).time).getTime() + 3 * HOUR_MS;
    const second = exactRows({
      count: 7,
      start: new Date(secondStart).toISOString(),
      closeForIndex: (index) => 120 + index,
    });
    const rows = [...first, ...second];
    const structure = buildSeriesStructure(rows);
    expect(structure.gapCount).toBe(1);
    expect(structure.exactConsecutiveH1Transitions).toBe(11);
    expect(exactH1Window(structure, 4, 7)).toBe(false);
    expect(exactH1Window(structure, 6, 12)).toBe(true);

    const { features } = buildFeatureRows(rows, structure, {
      fastEMA: 3,
      slowEMA: 5,
      slowEMASlopeBars: 2,
      atrPeriod: 3,
    });
    expect(features[6]).toMatchObject({
      segmentId: 1,
      segmentOffset: 0,
      fastEMA: null,
      slowEMA: null,
      atr: null,
      slowSlope: null,
    });
    expect(features[8].fastEMA).not.toBeNull();
    expect(features[8].atr).not.toBeNull();
    expect(features[10].slowEMA).not.toBeNull();
    expect(features[12].slowSlope).toBeGreaterThan(0);
  });

  test('does not open a post-2026 chunk and rejects a chunk crossing the seal', () => {
    const tempDirectory = fs.mkdtempSync(
      path.join(os.tmpdir(), 'nas100-h1-seal-'),
    );
    try {
      const decemberFile = '2025-12.json.gz';
      const januaryFile = '2026-01.json.gz';
      const decemberRows = [candle('2025-12-31T22:00:00.000Z', 100)];
      fs.writeFileSync(
        path.join(tempDirectory, decemberFile),
        zlib.gzipSync(Buffer.from(JSON.stringify(decemberRows))),
      );
      fs.writeFileSync(
        path.join(tempDirectory, januaryFile),
        zlib.gzipSync(Buffer.from('this payload must never be opened')),
      );
      const manifest = {
        symbol: 'NAS100',
        timeframe: '1h',
        chunks: {
          december: {
            file: decemberFile,
            from: '2025-12-01T00:00:00.000Z',
            to: '2025-12-31T23:00:00.000Z',
          },
          january: {
            file: januaryFile,
            from: '2026-01-01T00:00:00.000Z',
            to: '2026-01-31T23:00:00.000Z',
          },
        },
        failedRanges: [],
      };
      fs.writeFileSync(
        path.join(tempDirectory, 'manifest.json'),
        JSON.stringify(manifest),
      );
      const loaded = loadCache({ cacheDirectory: tempDirectory });
      expect(loaded.openedChunkFiles).toEqual([decemberFile]);
      expect(loaded.rows).toHaveLength(1);
      expect(loaded.rows[0].time < PRE_HOLDOUT_TO).toBe(true);

      manifest.chunks.december.to = PRE_HOLDOUT_TO;
      fs.writeFileSync(
        path.join(tempDirectory, 'manifest.json'),
        JSON.stringify(manifest),
      );
      expect(() => loadCache({ cacheDirectory: tempDirectory }))
        .toThrow('Chunk crosses sealed boundary');
    } finally {
      fs.rmSync(tempDirectory, { recursive: true, force: true });
    }
  });

  test('fails closed when fixed support gates are not met', () => {
    const rows = exactRows({ count: 100 });
    const input = {
      rows,
      audit: auditRows(
        rows,
        '2023-01-01T00:00:00.000Z',
        '2024-01-01T00:00:00.000Z',
      ),
      manifestFailedRanges: [],
      overlappingFailedRanges: [],
    };
    const result = runPhaseA(input);
    expect(result.evidence.status).toBe('STOP_DATA_CONTRACT');
    expect(result.evidence.checks.minimumRows).toBe(false);
    expect(result.evidence.checks.minimumCacheLabelMonths).toBe(false);
    expect(
      result.evidence.checks.minimumExactConsecutiveH1Transitions,
    ).toBe(false);
  });
});

describe('causal Phase B signal funnel', () => {
  test('computes recursive EMA and Wilder ATR causally without reading a future bar', () => {
    const rows = exactRows({ count: 8, closeForIndex: (index) => 10 + index });
    const futureTime = rows[7].time;
    rows[7] = { time: futureTime };
    for (const field of ['open', 'high', 'low', 'close', 'spread']) {
      Object.defineProperty(rows[7], field, {
        get() {
          throw new Error(`future ${field} read`);
        },
      });
    }
    const structure = buildSeriesStructure(rows);
    const { features } = buildFeatureRows(
      rows,
      structure,
      {
        fastEMA: 3,
        slowEMA: 5,
        slowEMASlopeBars: 2,
        atrPeriod: 3,
      },
      6,
    );
    expect(features[2].fastEMA).toBeCloseTo(11.25, 8);
    expect(features[2].atr).toBeCloseTo(2, 8);
    expect(features[4].slowEMA).toBeCloseTo(12.3950617284, 8);
    expect(features[6].slowSlope).toBeGreaterThan(0);
    expect(features[7]).toBeNull();
  });

  test('forms a candidate using only the next exact timestamp, never its outcome fields', () => {
    const fixture = manualLongSignalFixture(0, true);
    const result = evaluateSignalAtIndex({
      ...fixture,
      confirmationIndex: 13,
    });
    expect(result.status).toBe('candidate');
    expect(result.event).toMatchObject({
      candidateIndex: 14,
      direction: 'LONG',
      confirmationIndex: 13,
      atrAtConfirmation: 10,
    });
  });

  test('is invariant to a common constant label shift', () => {
    const base = manualLongSignalFixture(0);
    const shifted = manualLongSignalFixture(37 * 60 * 1000);
    const baseResult = evaluateSignalAtIndex({
      ...base,
      confirmationIndex: 13,
    });
    const shiftedResult = evaluateSignalAtIndex({
      ...shifted,
      confirmationIndex: 13,
    });
    expect(baseResult.status).toBe('candidate');
    expect(shiftedResult.status).toBe('candidate');
    expect(shiftedResult.event.candidateIndex)
      .toBe(baseResult.event.candidateIndex);
    expect(shiftedResult.event.direction).toBe(baseResult.event.direction);
  });

  test('enforces the frozen 12-bar cooldown', () => {
    expect(cooldownAllows(null, 10, 12)).toBe(true);
    expect(cooldownAllows(10, 21, 12)).toBe(false);
    expect(cooldownAllows(10, 22, 12)).toBe(true);
  });

  test('requires every perturbation and all fixed stability thresholds', () => {
    const baselineEvents = Array.from({ length: 200 }, (_, index) => ({
      candidateTime: new Date(
        Date.UTC(2020, 0, 1) + index * HOUR_MS,
      ).toISOString(),
      direction: index % 2 ? 'LONG' : 'SHORT',
    }));
    const baseline = {
      eventCount: 200,
      minorityDirectionEvents: 100,
      eventMonths: 40,
      maximumSingleMonthShare: 0.05,
      topThreeMonthShare: 0.15,
    };
    const passingComparison = compareEventSets(
      baselineEvents,
      baselineEvents,
    );
    const rows = FROZEN_CONTRACT.phaseB.perturbations.map(({ id }) => ({
      id,
      comparison: passingComparison,
    }));
    expect(evaluatePhaseBGate(baseline, rows).status).toBe('PASS_PHASE_B');
    rows[0] = {
      ...rows[0],
      comparison: {
        ...rows[0].comparison,
        directionAgreement: 0.99,
      },
    };
    expect(evaluatePhaseBGate(baseline, rows).status)
      .toBe('STOP_SIGNAL_INSTABILITY');
    expect(evaluatePhaseBGate(baseline, rows.slice(1)).status)
      .toBe('STOP_SIGNAL_INSTABILITY');
  });

  test.each([
    'futureClose',
    'forwardPrice',
    'nextBarClose',
    'nextCandleClose',
    'reward',
    'targetHit',
    'stopHit',
    'exitPrice',
    'hitRate',
    'profitFactor',
    'P/L',
    'ROI',
    'return',
    'MFE',
    'MAE',
  ])('rejects forbidden Phase B outcome field %s', (field) => {
    expect(() => assertNoOutcomeFields({ [field]: 1 }))
      .toThrow('forbidden outcome field');
  });

  test('permits outcomes only inside an authorized EXPLORATORY_UNTRUSTED Phase C', () => {
    const authorized = {
      frozenContract: FROZEN_CONTRACT,
      phaseA: { status: 'PASS_PHASE_A' },
      phaseB: { status: 'PASS_PHASE_B' },
      phaseC: {
        status: 'EXPLORATORY_UNTRUSTED',
        candidateRows: [{ profitFactor: 1.2, netR: 2 }],
      },
    };
    expect(assertReportOutcomePermissions(authorized)).toMatchObject({
      passed: true,
      phaseCOutcomeScope: 'PERMITTED_EXPLORATORY_UNTRUSTED_ONLY',
    });
    expect(() => assertReportOutcomePermissions({
      ...authorized,
      phaseB: { status: 'STOP_SIGNAL_INSTABILITY' },
    })).toThrow('without Phase A and Phase B permission');
    expect(() => assertReportOutcomePermissions({
      frozenContract: FROZEN_CONTRACT,
      phaseA: { status: 'STOP_DATA_CONTRACT' },
      phaseB: { status: 'NOT_RUN_DATA_CONTRACT_FAILED' },
      phaseC: {
        status: 'NOT_RUN',
        candidateRows: [{ netR: 1 }],
      },
    })).toThrow('while replay is not permitted');
  });
});

describe('conditionally authorized Phase C mechanics', () => {
  test('uses pessimistic stop-first resolution on a same-bar collision', () => {
    const rows = [candle('2024-01-02T00:00:00.000Z', 101, {
      open: 100,
      high: 103,
      low: 97,
      close: 101,
    })];
    const result = resolveTradePath({
      rows,
      entryIndex: 0,
      direction: 'LONG',
      stopDistance: 2,
      targetR: 1,
      maxHoldBars: 24,
    });
    expect(result).toMatchObject({
      grossR: -1,
      exitReason: 'same_bar_stop_first',
      sameBarCollision: true,
    });
  });

  test('outputs all eight candidates and all five baselines without a finalist', () => {
    const rows = exactRows({
      count: 300,
      start: '2023-01-01T00:00:00.000Z',
      closeForIndex: () => 100,
    });
    const phaseC = runPhaseC(rows, {
      status: 'PASS_PHASE_B',
      baseline: { events: [] },
    });
    expect(phaseC.status).toBe('EXPLORATORY_UNTRUSTED');
    expect(phaseC.candidateRows).toHaveLength(8);
    expect(phaseC.baselineRows).toHaveLength(5);
    expect(phaseC.allCandidatesOutput).toBe(true);
    expect(phaseC.allBaselinesOutput).toBe(true);
    expect(phaseC.finalist).toBeNull();
    expect(phaseC.finalistSelection).toBe('FORBIDDEN');
  });

  test('refuses Phase C unless Phase B passed', () => {
    expect(() => runPhaseC([], {
      status: 'STOP_SIGNAL_INSTABILITY',
    })).toThrow('cannot run');
  });
});

describe('write-once evidence', () => {
  test('creates a report once and refuses overwrite', () => {
    const tempDirectory = fs.mkdtempSync(
      path.join(os.tmpdir(), 'nas100-h1-report-'),
    );
    const outputPath = path.join(tempDirectory, 'report.json');
    try {
      const first = writeOnceReport(outputPath, {
        researchId: RESEARCH_ID,
        finalStatus: 'STOP_DATA_CONTRACT',
      });
      expect(first.sha256).toMatch(/^[a-f0-9]{64}$/);
      expect(fs.existsSync(outputPath)).toBe(true);
      expect(() => writeOnceReport(outputPath, { overwritten: true }))
        .toThrow();
      const persisted = JSON.parse(fs.readFileSync(outputPath, 'utf8'));
      expect(persisted).toEqual({
        researchId: RESEARCH_ID,
        finalStatus: 'STOP_DATA_CONTRACT',
      });
    } finally {
      fs.rmSync(tempDirectory, { recursive: true, force: true });
    }
  });
});
