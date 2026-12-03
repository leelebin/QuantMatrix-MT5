'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const research = require(
  '../scripts/explore-nas100-m15-adaptive-trend-pullback-continuation',
);

const {
  BASE_SIGNAL_PARAMETERS,
  DATA_FROM,
  FIFTEEN_MINUTES_MS,
  FROZEN_CONTRACT,
  FROZEN_CONTRACT_SHA256,
  PERTURBATIONS,
  PHASE_C_OUTCOME_SCOPE,
  PRE_HOLDOUT_TO,
  RESEARCH_ID,
  assertNoOutcomeFields,
  assertReportOutcomePermissions,
  auditRows,
  buildFeatureRows,
  buildSeriesStructure,
  cooldownAllows,
  evaluateSignalAtIndex,
  exactM15Window,
  loadCache,
  runPhaseA,
  runPhaseB,
  runResearch,
  summarizeEvents,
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
  start = '2023-01-03T00:00:00.000Z',
  closeForIndex = (index) => 100 + index,
} = {}) {
  const startEpoch = Date.parse(start);
  return Array.from({ length: count }, (_, index) => (
    candle(startEpoch + index * FIFTEEN_MINUTES_MS, closeForIndex(index))
  ));
}

function writeGzipJson(filePath, value) {
  fs.writeFileSync(
    filePath,
    zlib.gzipSync(Buffer.from(JSON.stringify(value))),
  );
}

function writeManifest(directory, manifest) {
  fs.writeFileSync(
    path.join(directory, 'manifest.json'),
    JSON.stringify(manifest),
  );
}

function manualLongSignalFixture({ guardedCandidate = false } = {}) {
  const rows = exactRows({
    count: 15,
    start: '2023-03-01T00:00:00.000Z',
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
    const guarded = { time: rows[14].time };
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
    ready: true,
  }));
  return {
    rows,
    features,
    structure: buildSeriesStructure(rows),
    confirmationIndex: 13,
    parameters: {
      ...BASE_SIGNAL_PARAMETERS,
      fastEMA: 3,
      slowEMA: 5,
      slowEMASlopeBars: 2,
      atrPeriod: 3,
    },
  };
}

function stableSyntheticEvents() {
  return Array.from({ length: 200 }, (_, index) => {
    const candidateTime = new Date(
      Date.UTC(2020, 0, 1) + index * 7 * 24 * 60 * 60 * 1000,
    ).toISOString();
    const direction = index % 2 === 0 ? 'LONG' : 'SHORT';
    return {
      id: `${candidateTime}|${direction}`,
      candidateTime,
      candidateIndex: index,
      cacheLabelMonth: candidateTime.slice(0, 7),
      direction,
      regimeTime: candidateTime,
      regimeIndex: index,
      confirmationTime: candidateTime,
      confirmationIndex: index,
      atrAtConfirmation: 10,
      candidatePriceRead: false,
    };
  });
}

function stoppedRunInput() {
  return {
    rows: [],
    manifestPath: 'test-manifest.json',
    manifestSha256: 'manifest-sha',
    seriesSha256: 'series-sha',
    openedChunkFiles: [],
    openedChunkMetadata: [],
    openedSealedChunk: false,
    audit: {},
    manifestFailedRanges: [],
    overlappingFailedRanges: [],
  };
}

describe('frozen M15 exploratory contract', () => {
  test('preserves the approved identity, hash, Phase A gates, and eight perturbations', () => {
    expect(RESEARCH_ID).toBe(
      'NAS100_M15_ADAPTIVE_TREND_PULLBACK_CONTINUATION_EXPLORATORY_20260730',
    );
    expect(FROZEN_CONTRACT_SHA256).toBe(
      '536a6893debb881b9fc6884d702ccb7a5688b6a355cdb594024d61d664385cdb',
    );
    expect(FROZEN_CONTRACT.input.halfOpen).toEqual({
      from: DATA_FROM,
      toExclusive: PRE_HOLDOUT_TO,
    });
    expect(FROZEN_CONTRACT.phaseA.gates).toMatchObject({
      structurallyValidRows: true,
      minimumRows: 50000,
      minimumObservedCacheLabelMonths: 28,
      minimumExactConsecutiveM15Transitions: 50000,
      minimumCausalFeatureReadyRows: 15000,
      openedSealedChunk: false,
    });
    expect(FROZEN_CONTRACT.phaseA.warmupImplication).toContain(
      'at_least_62_contiguous_M15_rows',
    );
    expect(FROZEN_CONTRACT.phaseB.perturbations).toHaveLength(8);
    expect(FROZEN_CONTRACT.phaseB.perturbations).toEqual(PERTURBATIONS);
    expect(Object.isFrozen(FROZEN_CONTRACT)).toBe(true);
  });
});

describe('Phase A M15 data contract', () => {
  test('audits duplicate, order, grid, seal, geometry, and spread failures', () => {
    const duplicateTime = '2025-12-31T23:45:00.000Z';
    const rows = [
      candle(duplicateTime),
      candle(duplicateTime, 100, { spread: -1 }),
      candle('2026-01-01T00:00:00.000Z', 100, {
        high: 90,
        low: 110,
      }),
      candle('2025-12-31T23:52:30.000Z'),
    ];
    const audit = auditRows(rows);
    expect(audit).toMatchObject({
      passed: false,
      duplicateCount: 1,
      outOfOrderCount: 2,
      offGridCount: 1,
      outsideFrozenRangeCount: 1,
      invalidSpreadCount: 1,
      invalidOhlcGeometryCount: 1,
    });
  });

  test('makes the 62nd exact M15 row the first causal feature-ready row', () => {
    const rows = exactRows({ count: 62 });
    const structure = buildSeriesStructure(rows);
    const result = buildFeatureRows(rows, structure);

    expect(structure.segmentLengths).toEqual([62]);
    expect(structure.exactConsecutiveM15Transitions).toBe(61);
    expect(structure.timestampOnlyBaseFeatureReadyRows).toBe(1);
    expect(result.featureReadyCount).toBe(1);
    expect(result.features[19].fastEMA).toBeCloseTo(109.5, 10);
    expect(result.features[49].slowEMA).toBeCloseTo(124.5, 10);
    expect(result.features[13].atr).toBeCloseTo(2, 10);
    expect(result.features[60].ready).toBe(false);
    expect(result.features[61]).toMatchObject({
      segmentOffset: 61,
      ready: true,
    });
  });

  test('resets EMA, ATR, slope, and readiness after a non-exact M15 gap', () => {
    const first = exactRows({ count: 61 });
    const second = exactRows({
      count: 62,
      start: new Date(
        Date.parse(first.at(-1).time) + 2 * FIFTEEN_MINUTES_MS,
      ).toISOString(),
      closeForIndex: (index) => 500 + index,
    });
    const rows = [...first, ...second];
    const structure = buildSeriesStructure(rows);
    const result = buildFeatureRows(rows, structure);

    expect(structure.segmentLengths).toEqual([61, 62]);
    expect(structure.exactConsecutiveM15Transitions).toBe(121);
    expect(structure.timestampOnlyBaseFeatureReadyRows).toBe(1);
    expect(exactM15Window(structure, 59, 62)).toBe(false);
    expect(exactM15Window(structure, 61, 122)).toBe(true);
    expect(result.features[61]).toMatchObject({
      segmentId: 1,
      segmentOffset: 0,
      fastEMA: null,
      slowEMA: null,
      slowSlope: null,
      atr: null,
      ready: false,
    });
    expect(result.featureReadyCount).toBe(1);
    expect(result.features[122].ready).toBe(true);
  });

  test('never opens 2026 and preflights a crossing chunk before any chunk read', () => {
    const tempDirectory = fs.mkdtempSync(
      path.join(os.tmpdir(), 'nas100-m15-phase-a-seal-'),
    );
    try {
      const insideFile = '2025-12.json.gz';
      const sealedFile = '2026-01.json.gz';
      writeGzipJson(
        path.join(tempDirectory, insideFile),
        [candle('2025-12-31T23:45:00.000Z')],
      );
      fs.writeFileSync(
        path.join(tempDirectory, sealedFile),
        Buffer.from('sealed payload must never be opened'),
      );
      const manifest = {
        symbol: 'NAS100',
        timeframe: '15m',
        chunks: {
          inside: {
            file: insideFile,
            from: '2025-12-01T00:00:00.000Z',
            to: '2025-12-31T23:45:00.000Z',
            count: 1,
          },
          sealed: {
            file: sealedFile,
            from: PRE_HOLDOUT_TO,
            to: '2026-01-31T23:45:00.000Z',
            count: 1,
          },
        },
        failedRanges: [],
      };
      writeManifest(tempDirectory, manifest);
      const loaded = loadCache({
        cacheDirectory: tempDirectory,
        expectedManifestSha256: null,
      });
      expect(loaded.openedChunkFiles).toEqual([insideFile]);
      expect(loaded.openedSealedChunk).toBe(false);
      expect(loaded.rows).toHaveLength(1);

      manifest.chunks.inside.to = PRE_HOLDOUT_TO;
      writeManifest(tempDirectory, manifest);
      const reads = [];
      const trackingFs = {
        readFileSync(filePath, ...args) {
          reads.push(path.resolve(filePath));
          return fs.readFileSync(filePath, ...args);
        },
      };
      expect(() => loadCache({
        cacheDirectory: tempDirectory,
        expectedManifestSha256: null,
        fsModule: trackingFs,
      })).toThrow(expect.objectContaining({
        code: 'SEALED_CHUNK_CROSSES_BOUNDARY',
      }));
      expect(reads).toEqual([
        path.resolve(tempDirectory, 'manifest.json'),
      ]);
    } finally {
      fs.rmSync(tempDirectory, { recursive: true, force: true });
    }
  });

  test('rejects a frozen range change before opening the manifest', () => {
    const readFileSync = jest.fn(() => {
      throw new Error('must not read');
    });
    expect(() => loadCache({
      from: '2020-08-01T00:15:00.000Z',
      fsModule: { readFileSync },
    })).toThrow(expect.objectContaining({
      code: 'FROZEN_RANGE_MISMATCH',
    }));
    expect(readFileSync).not.toHaveBeenCalled();
  });

  test('fails closed when fixed support and feature-ready gates are unmet', () => {
    const rows = exactRows({ count: 61 });
    const result = runPhaseA({
      rows,
      audit: auditRows(rows),
      openedChunkFiles: ['synthetic-test-only.json.gz'],
      openedSealedChunk: false,
      manifestFailedRanges: [],
      overlappingFailedRanges: [],
    });
    expect(result.evidence.status).toBe('STOP_DATA_CONTRACT');
    expect(result.evidence.checks).toMatchObject({
      minimumRows: false,
      minimumObservedCacheLabelMonths: false,
      minimumExactConsecutiveM15Transitions: false,
      minimumCausalFeatureReadyRows: false,
    });
    expect(result.evidence.causalFeatureReadyRows).toBe(0);
    expect(result.evidence.signalFieldsRead).toBe(false);
    expect(result.evidence.noOutcomeFieldsRead).toBe(true);
  });
});

describe('outcome-free Phase B signal funnel', () => {
  test('forms a candidate without reading candidate OHLC or spread', () => {
    const result = evaluateSignalAtIndex(
      manualLongSignalFixture({ guardedCandidate: true }),
    );
    expect(result.status).toBe('candidate');
    expect(result.event).toMatchObject({
      candidateIndex: 14,
      direction: 'LONG',
      regimeIndex: 9,
      confirmationIndex: 13,
      atrAtConfirmation: 10,
      candidatePriceRead: false,
    });
  });

  test('does not let the confirmation bar create a pre-pullback regime', () => {
    const fixture = manualLongSignalFixture();
    fixture.features[9] = {
      fastEMA: 100,
      slowEMA: 100,
      slowSlope: 0,
      atr: 10,
      ready: true,
    };
    fixture.features[13] = {
      fastEMA: 120,
      slowEMA: 100,
      slowSlope: 2,
      atr: 10,
      ready: true,
    };
    expect(evaluateSignalAtIndex(fixture)).toEqual({
      status: 'reject',
      reason: 'regime',
    });
  });

  test('requires one exact segment from pre-pullback regime to candidate', () => {
    const fixture = manualLongSignalFixture();
    fixture.rows[10] = {
      ...fixture.rows[10],
      time: new Date(
        Date.parse(fixture.rows[10].time) + FIFTEEN_MINUTES_MS,
      ).toISOString(),
    };
    fixture.structure = buildSeriesStructure(fixture.rows);
    expect(evaluateSignalAtIndex(fixture)).toEqual({
      status: 'reject',
      reason: 'missing_exact_sequence',
    });
  });

  test('independently rebuilds base plus every frozen perturbation', () => {
    const calls = [];
    const returnedEventSets = [];
    const events = stableSyntheticEvents();
    const funnelBuilder = jest.fn((rows, parameters) => {
      const rebuiltEvents = events.map((event) => ({ ...event }));
      calls.push({ rows, parameters });
      returnedEventSets.push(rebuiltEvents);
      return {
        parameters: { ...parameters },
        gapCount: 0,
        segmentCount: 1,
        featureReadyCount: 200,
        rawCandidatesBeforeCooldown: 200,
        rejectionCounts: {},
        ...summarizeEvents(rebuiltEvents),
        events: rebuiltEvents,
      };
    });
    const result = runPhaseB(exactRows({ count: 2 }), { funnelBuilder });

    expect(funnelBuilder).toHaveBeenCalledTimes(9);
    expect(calls[0].parameters).toEqual(BASE_SIGNAL_PARAMETERS);
    expect(calls.slice(1).map((call) => call.parameters))
      .toEqual(PERTURBATIONS.map((row) => row.parameters));
    expect(new Set(returnedEventSets).size).toBe(9);
    expect(result.perturbationRows.map((row) => row.id))
      .toEqual(PERTURBATIONS.map((row) => row.id));
    expect(result.perturbationRows.every(
      (row) => row.independentFullRebuild === true,
    )).toBe(true);
    expect(result.gate.perturbationSetExact).toBe(true);
    expect(result.status).toBe('PASS_PHASE_B');
  });

  test('enforces 16 exact candidate bars and resets cooldown across a gap', () => {
    const exactStructure = buildSeriesStructure(exactRows({ count: 30 }));
    expect(cooldownAllows(null, 10, 16, exactStructure)).toBe(true);
    expect(cooldownAllows(10, 25, 16, exactStructure)).toBe(false);
    expect(cooldownAllows(10, 26, 16, exactStructure)).toBe(true);

    const first = exactRows({ count: 12 });
    const second = exactRows({
      count: 2,
      start: new Date(
        Date.parse(first.at(-1).time) + 2 * FIFTEEN_MINUTES_MS,
      ).toISOString(),
    });
    const gapped = buildSeriesStructure([...first, ...second]);
    expect(cooldownAllows(10, 12, 16, gapped)).toBe(true);
  });

  test.each([
    'P/L',
    'PF',
    'profitFactor',
    'netR',
    'futureClose',
    'MFE',
    'MAE',
    'exitPrice',
  ])('rejects forbidden pre-replay outcome field %s', (field) => {
    expect(() => assertNoOutcomeFields({ [field]: 1 }))
      .toThrow('forbidden outcome field');
  });
});

describe('stopped identity gating and write-once evidence', () => {
  test('B stop never invokes the C runner and keeps outcome scope NOT_OPENED', () => {
    const phaseCRunner = jest.fn();
    const reportWriter = jest.fn(() => ({
      outputPath: 'not-written-by-test',
      sha256: 'not-written-by-test',
    }));
    const result = runResearch({
      outputPath: path.join(
        os.tmpdir(),
        `nas100-m15-b-stop-${process.pid}-${Date.now()}.json`,
      ),
      inputLoader: stoppedRunInput,
      phaseARunner: () => ({
        evidence: { status: 'PASS_PHASE_A' },
      }),
      phaseBRunner: () => ({
        status: 'STOP_SIGNAL_INSTABILITY',
        noOutcomeFieldsRead: true,
      }),
      phaseCRunner,
      reportWriter,
    });

    expect(phaseCRunner).not.toHaveBeenCalled();
    expect(result.report.finalStatus).toBe('STOP_SIGNAL_INSTABILITY');
    expect(result.report.phaseC).toMatchObject({
      status: 'NOT_RUN',
      phaseCOutcomeScope: 'NOT_OPENED',
      runnerGates: {
        phaseAPassed: true,
        phaseBPassed: false,
        phaseCRan: false,
      },
      reason: 'PHASE_B_SIGNAL_GATE_FAILED',
    });
    expect(result.report.permissions.outcomeFieldsRead).toBe(false);
    expect(result.report.outcomeAudit).toEqual({
      passed: true,
      phaseCOutcomeScope: 'NOT_OPENED',
    });
    expect(reportWriter).toHaveBeenCalledTimes(1);
  });

  test('report validator rejects any outcome while scope is NOT_OPENED', () => {
    const report = {
      frozenContract: FROZEN_CONTRACT,
      phaseA: { status: 'PASS_PHASE_A' },
      phaseB: { status: 'STOP_SIGNAL_INSTABILITY' },
      phaseC: {
        status: 'NOT_RUN',
        phaseCOutcomeScope: PHASE_C_OUTCOME_SCOPE,
        runnerGates: {
          phaseAPassed: true,
          phaseBPassed: false,
          phaseCRan: false,
        },
      },
    };
    expect(assertReportOutcomePermissions(report)).toEqual({
      passed: true,
      phaseCOutcomeScope: 'NOT_OPENED',
    });
    expect(() => assertReportOutcomePermissions({
      ...report,
      phaseB: {
        status: 'STOP_SIGNAL_INSTABILITY',
        netR: 1,
      },
    })).toThrow('outcome field outside permitted Phase C');
  });

  test('writeOnceReport permits the first path write and rejects the second', () => {
    const tempDirectory = fs.mkdtempSync(
      path.join(os.tmpdir(), 'nas100-m15-write-once-'),
    );
    try {
      const outputPath = path.join(tempDirectory, 'report.json');
      const first = writeOnceReport(outputPath, {
        researchId: RESEARCH_ID,
        status: 'test-only',
      });
      expect(first.outputPath).toBe(outputPath);
      expect(first.sha256).toMatch(/^[a-f0-9]{64}$/);
      expect(() => writeOnceReport(outputPath, {
        researchId: RESEARCH_ID,
        status: 'second-write',
      })).toThrow(expect.objectContaining({
        code: 'WRITE_ONCE_REPORT_EXISTS',
      }));
    } finally {
      fs.rmSync(tempDirectory, { recursive: true, force: true });
    }
  });
});
