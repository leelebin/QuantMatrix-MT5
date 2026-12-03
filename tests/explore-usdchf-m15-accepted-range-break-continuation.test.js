'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const exploratory = require(
  '../scripts/explore-usdchf-m15-accepted-range-break-continuation',
);

const START_EPOCH = Date.parse('2024-08-01T00:00:00.000Z');

function candle(epoch, values = {}) {
  const open = Number(values.open ?? 0.9);
  const close = Number(values.close ?? open);
  const high = Number(values.high ?? Math.max(open, close) + 0.0001);
  const low = Number(values.low ?? Math.min(open, close) - 0.0001);
  return {
    time: new Date(epoch).toISOString(),
    open,
    high,
    low,
    close,
    volume: 100,
    tickVolume: 100,
    spread: values.spread ?? 1,
  };
}

function exactRangeRows(count, startEpoch = START_EPOCH) {
  return Array.from({ length: count }, (_, index) => {
    const cycle = index % 12;
    const center = 0.9 + (cycle - 5.5) * 0.00012;
    return candle(startEpoch + index * exploratory.EXACT_M15_MS, {
      open: center - 0.00004,
      high: center + 0.00018,
      low: center - 0.00018,
      close: center + 0.00004,
      spread: 1,
    });
  });
}

function acceptedBreakFixture({
  baseCount = 70,
  acceptanceInside = false,
  gapBeforeAcceptance = false,
  gapAfterAcceptance = false,
  omitCandidate = false,
  throwingCandidate = false,
} = {}) {
  const base = exactRangeRows(baseCount);
  const baseStructure = exploratory.buildGapResetStructure(base);
  const baseIndicators = exploratory.buildCausalAtrReferences(
    base,
    baseStructure,
  );
  const atrReference = baseIndicators.atrClosed[base.length - 1];
  const prior = base.slice(
    base.length - exploratory.BASE_SIGNAL_PARAMETERS.rangeBars,
  );
  const rangeHigh = Math.max(...prior.map((row) => row.high));
  const breakoutEpoch =
    START_EPOCH + baseCount * exploratory.EXACT_M15_MS;
  const breakout = candle(breakoutEpoch, {
    open: rangeHigh + 0.05 * atrReference,
    low: rangeHigh - 0.1 * atrReference,
    close: rangeHigh + 0.85 * atrReference,
    high: rangeHigh + 0.95 * atrReference,
    spread: 1,
  });
  const acceptanceEpoch = breakoutEpoch
    + (gapBeforeAcceptance ? 2 : 1) * exploratory.EXACT_M15_MS;
  const acceptance = acceptanceInside
    ? candle(acceptanceEpoch, {
      open: rangeHigh + 0.05 * atrReference,
      low: rangeHigh - 0.15 * atrReference,
      close: rangeHigh - 0.01 * atrReference,
      high: rangeHigh + 0.2 * atrReference,
      spread: 1,
    })
    : candle(acceptanceEpoch, {
      open: rangeHigh + 0.1 * atrReference,
      low: rangeHigh - 0.1 * atrReference,
      close: rangeHigh + 0.3 * atrReference,
      high: rangeHigh + 0.4 * atrReference,
      spread: 1,
    });
  const candidateEpoch = acceptanceEpoch
    + (gapAfterAcceptance ? 2 : 1) * exploratory.EXACT_M15_MS;
  const candidate = throwingCandidate
    ? {
      time: new Date(candidateEpoch).toISOString(),
      get open() {
        throw new Error('candidate open must not be read');
      },
      get high() {
        throw new Error('candidate high must not be read');
      },
      get low() {
        throw new Error('candidate low must not be read');
      },
      get close() {
        throw new Error('candidate close must not be read');
      },
      get spread() {
        throw new Error('candidate spread must not be read');
      },
    }
    : candle(candidateEpoch);
  const causalRows = [...base, breakout, acceptance];
  const causalStructure = exploratory.buildGapResetStructure(causalRows);
  const causalIndicators = exploratory.buildCausalAtrReferences(
    causalRows,
    causalStructure,
  );
  const rows = omitCandidate ? causalRows : [...causalRows, candidate];
  const structure = exploratory.buildGapResetStructure(rows);
  const atrBefore = omitCandidate
    ? causalIndicators.atrBefore
    : [...causalIndicators.atrBefore, null];
  const result = exploratory.buildAcceptedBreakCandidate({
    rows,
    structure,
    atrBefore,
    breakoutIndex: baseCount,
  });
  return {
    rows,
    result,
    structure,
    atrBefore,
    breakoutIndex: baseCount,
  };
}

function passingBaselineSummary() {
  return {
    eventCount: 400,
    designEvents: 260,
    validationEvents: 140,
    directionCounts: { LONG: 200, SHORT: 200 },
    cacheLabelMonths: 15,
    maximumSingleMonthShare: 0.09,
    maximumTopThreeMonthShare: 0.24,
    costExecutableToAcceptedRatio: 0.8,
    exactBreakoutAcceptanceCandidateRate: 1,
  };
}

function passingPerturbationRows() {
  return exploratory.SIGNAL_PERTURBATIONS.map((row) => ({
    id: row.id,
    summary: {
      eventCount: 300,
      directionCounts: { LONG: 150, SHORT: 150 },
      cacheLabelMonths: 14,
    },
    comparison: {
      countRatio: 0.75,
      timestampDirectionJaccard: 0.55,
    },
  }));
}

describe('USDCHF M15 accepted range break continuation Phase A/B', () => {
  test('preserves the contract-only hash and ordered fallback identity', () => {
    expect(exploratory.FROZEN_CONTRACT_SHA256).toBe(
      'e1b694c7a591d2d8b485e2511eaae566c5949d312ccbf7ba531feeebacb12609',
    );
    expect(exploratory.FROZEN_CONTRACT.preregistrationSequence)
      .toMatchObject({
        orderedFallbackRank: 2,
        upstreamResearchId:
          'NAS100_M15_ADAPTIVE_TREND_PULLBACK_CONTINUATION_EXPLORATORY_20260730',
        upstreamOutcomeAtFreeze: 'UNKNOWN_NOT_READ',
      });
    expect(exploratory.SIGNAL_PERTURBATIONS).toHaveLength(8);
    expect(exploratory.REPLAY_CANDIDATES).toHaveLength(8);
    expect(exploratory.runPhaseC).toBeUndefined();
  });

  test('loads and hashes only the 17 frozen pre-holdout chunks', () => {
    const opened = [];
    const input = exploratory.loadPhaseABCache({
      readFileSync(filePath) {
        opened.push(path.resolve(filePath));
        return fs.readFileSync(filePath);
      },
    });
    const openedChunks = opened.filter((filePath) =>
      filePath.endsWith('.json.gz'));
    expect(openedChunks).toHaveLength(17);
    expect(openedChunks.every((filePath) =>
      !filePath.includes(`${path.sep}2026-`))).toBe(true);
    expect(input.rows).toHaveLength(35275);
    expect(input.chunkHashes).toHaveLength(17);
    expect(input.chunkHashes.every((row) =>
      /^[a-f0-9]{64}$/.test(row.compressedSha256))).toBe(true);
    expect(input.combinedChunkIdentitySha256)
      .toMatch(/^[a-f0-9]{64}$/);
    expect(input.seriesSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(input.sealedBoundaryRead).toBe(false);
    expect(input.sealedChunkKeysOpened).toEqual([]);
  });

  test('the real pre-holdout rows pass the frozen Phase A structure gates', () => {
    const input = exploratory.loadPhaseABCache();
    const audit = exploratory.auditPhaseARows(input.rows, input);
    const phaseA = exploratory.evaluatePhaseA(audit);
    expect(phaseA.status).toBe('PASS_DATA_CONTRACT');
    expect(phaseA.blockers).toEqual([]);
    expect(audit).toMatchObject({
      rawRowCount: 35275,
      postResetUsableRows: 30240,
      positiveSpreadCoverage: 1,
      invalidTimeCount: 0,
      duplicateCount: 0,
      outOfOrderCount: 0,
      offGridCount: 0,
      invalidGeometryCount: 0,
      sealedBoundaryRead: false,
    });
  });

  test('fails closed before any sealed 2026 chunk can be selected', () => {
    expect(() => exploratory.assertChunkMetadataBeforeSealed(
      '2026-01',
      {
        file: '2026-01.json.gz',
        from: '2026-01-02T00:00:00.000Z',
        to: '2026-01-31T23:45:00.000Z',
        count: 2016,
      },
    )).toThrow(expect.objectContaining({
      code: 'SEALED_BOUNDARY_VIOLATION',
    }));
  });

  test('rejects unsafe chunk path traversal', () => {
    expect(() => exploratory.resolveSafeChunkPath(
      exploratory.MANIFEST_PATH,
      { file: '..\\2026-01.json.gz' },
    )).toThrow(expect.objectContaining({
      code: 'UNSAFE_CHUNK_PATH',
    }));
  });

  test('marks every non-exact M15 transition as a reset and restarts warmup', () => {
    const first = exactRangeRows(70);
    const secondStart =
      toEpoch(first.at(-1).time) + 2 * exploratory.EXACT_M15_MS;
    const second = exactRangeRows(70, secondStart);
    const structure = exploratory.buildGapResetStructure([
      ...first,
      ...second,
    ]);
    expect(structure.gapCount).toBe(1);
    expect(structure.gapBefore[70]).toBe(true);
    expect(structure.barsSinceReset[69]).toBe(69);
    expect(structure.barsSinceReset[70]).toBe(0);
    expect(structure.barsSinceReset[133]).toBe(63);
    expect(structure.barsSinceReset[134]).toBe(64);
    expect(exploratory.exactWindow(structure, 60, 80)).toBe(false);
  });

  test('enforces 64 completed rows after reset before evaluating a break', () => {
    const fixture = acceptedBreakFixture({ baseCount: 63 });
    expect(fixture.result).toMatchObject({
      status: 'reject',
      reason: 'post_gap_warmup',
    });
  });

  test('requires breakout then acceptance then candidate in causal order', () => {
    const accepted = acceptedBreakFixture();
    expect(accepted.result.status).toBe('candidate');
    expect(accepted.result.event).toMatchObject({
      direction: 'LONG',
      candidateAccess: 'TIMESTAMP_ONLY',
      breakoutIndex: 70,
      acceptanceIndex: 71,
      candidateIndex: 72,
    });

    const notAccepted = acceptedBreakFixture({ acceptanceInside: true });
    expect(notAccepted.result).toMatchObject({
      status: 'reject',
      reason: 'acceptance_not_confirmed',
    });
  });

  test('never reads candidate OHLC or candidate spread in Phase B', () => {
    const fixture = acceptedBreakFixture({ throwingCandidate: true });
    expect(fixture.result.status).toBe('candidate');
    expect(fixture.result.event.candidateAccess).toBe('TIMESTAMP_ONLY');
  });

  test('does not allow the two-bar formation to cross a timestamp gap', () => {
    const fixture = acceptedBreakFixture({ gapBeforeAcceptance: true });
    expect(fixture.result).toMatchObject({
      status: 'reject',
      reason: 'gap_reset_or_non_exact_formation',
    });
  });

  test('counts accepted and cost-executable formation at end of series before candidate failure', () => {
    const fixture = acceptedBreakFixture({ omitCandidate: true });
    expect(fixture.result).toMatchObject({
      status: 'reject',
      reason: 'candidate_timestamp_missing',
      diagnostics: {
        acceptedConfirmation: true,
        costExecutable: true,
      },
    });
    const summary = exploratory.summarizeEvents([], {
      acceptedConfirmationCount: 1,
      costExecutableCount: 1,
      rawCandidatesBeforeCooldown: 0,
    });
    expect(summary).toMatchObject({
      acceptedConfirmationCount: 1,
      costExecutableCount: 1,
      rawExactCandidateCount: 0,
      exactBreakoutAcceptanceCandidateRate: 0,
    });
  });

  test('full funnel retains an end-of-series acceptance and fails the exact-candidate gate', () => {
    const fixture = acceptedBreakFixture({ omitCandidate: true });
    const funnel = exploratory.buildSignalFunnel(fixture.rows);
    expect(funnel).toMatchObject({
      acceptedConfirmationCount: 1,
      costExecutableCount: 1,
      rawCandidatesBeforeCooldown: 0,
      rawExactCandidateCount: 0,
      exactBreakoutAcceptanceCandidateRate: 0,
    });

    const gate = exploratory.evaluatePhaseBGate({
      baseline: {
        ...passingBaselineSummary(),
        exactBreakoutAcceptanceCandidateRate:
          funnel.exactBreakoutAcceptanceCandidateRate,
      },
      perturbationRows: passingPerturbationRows(),
    });
    expect(gate.baselineChecks.exactBreakoutAcceptanceCandidateRate).toBe(false);
    expect(gate.status).toBe('STOP_SIGNAL_INSTABILITY');
  });

  test('counts accepted and cost-executable formation before rejecting a gapped candidate', () => {
    const fixture = acceptedBreakFixture({ gapAfterAcceptance: true });
    expect(fixture.result).toMatchObject({
      status: 'reject',
      reason: 'candidate_timestamp_not_exact',
      diagnostics: {
        acceptedConfirmation: true,
        costExecutable: true,
      },
    });
  });

  test('computes exact candidate rate from raw exact candidates, never accepted-event count', () => {
    const event = {
      candidateTime: '2025-01-01T06:00:00.000Z',
      direction: 'LONG',
      cacheLabelMonth: '2025-01',
      ordinal28DayBlock: 5,
      evaluationWindow: 'DESIGN',
      barsSinceReset: 80,
      rangeWidthAtr: 2.5,
      maximumSignalSpreadAtr: 0.04,
    };
    const summary = exploratory.summarizeEvents([event], {
      acceptedConfirmationCount: 2,
      costExecutableCount: 2,
      rawCandidatesBeforeCooldown: 1,
    });
    expect(summary.rawExactCandidateCount).toBe(1);
    expect(summary.exactBreakoutAcceptanceCandidateRate).toBe(0.5);
  });

  test('enforces a full 32-bar cooldown from acceptance to acceptance', () => {
    expect(exploratory.cooldownAllows(null, 100, 32)).toBe(true);
    expect(exploratory.cooldownAllows(100, 131, 32)).toBe(false);
    expect(exploratory.cooldownAllows(100, 132, 32)).toBe(true);
  });

  test('explicitly clears cooldown when the accepted event enters a new gap segment', () => {
    expect(exploratory.cooldownAllows(
      100,
      105,
      100,
      7,
      7,
    )).toBe(false);
    expect(exploratory.cooldownAllows(
      100,
      105,
      100,
      7,
      8,
    )).toBe(true);
  });

  test('reports every frozen audit-only distribution with deterministic bins', () => {
    const events = [
      {
        candidateTime: '2025-01-01T00:00:00.000Z',
        direction: 'LONG',
        cacheLabelMonth: '2025-01',
        ordinal28DayBlock: 5,
        evaluationWindow: 'DESIGN',
        barsSinceReset: 64,
        rangeWidthAtr: 2,
        maximumSignalSpreadAtr: 0,
      },
      {
        candidateTime: '2025-01-01T06:00:00.000Z',
        direction: 'SHORT',
        cacheLabelMonth: '2025-01',
        ordinal28DayBlock: 5,
        evaluationWindow: 'DESIGN',
        barsSinceReset: 96,
        rangeWidthAtr: 3.5,
        maximumSignalSpreadAtr: 0.075,
      },
      {
        candidateTime: '2025-07-01T12:00:00.000Z',
        direction: 'LONG',
        cacheLabelMonth: '2025-07',
        ordinal28DayBlock: 11,
        evaluationWindow: 'ORDERED_VALIDATION',
        barsSinceReset: 160,
        rangeWidthAtr: 4.5,
        maximumSignalSpreadAtr: 0.125,
      },
      {
        candidateTime: '2025-07-01T18:00:00.000Z',
        direction: 'SHORT',
        cacheLabelMonth: '2025-07',
        ordinal28DayBlock: 11,
        evaluationWindow: 'ORDERED_VALIDATION',
        barsSinceReset: 320,
        rangeWidthAtr: 6,
        maximumSignalSpreadAtr: 0.2,
      },
    ];
    const summary = exploratory.summarizeEvents(events, {
      acceptedConfirmationCount: 4,
      costExecutableCount: 4,
      rawCandidatesBeforeCooldown: 4,
    });
    expect(summary.cacheLabelHourCounts).toEqual({
      '00': 1,
      '06': 1,
      '12': 1,
      '18': 1,
    });
    expect(summary.barsSinceResetBucketCounts).toEqual({
      '64_95': 1,
      '96_159': 1,
      '160_319': 1,
      '320_PLUS': 1,
    });
    expect(summary.rangeWidthAtrBucketCounts).toEqual({
      '2_3': 1,
      '3_4': 1,
      '4_5': 1,
      '5_6_INCLUSIVE': 1,
    });
    expect(summary.spreadAtrBucketCounts).toEqual({
      '0_0_05': 1,
      '0_05_0_10': 1,
      '0_10_0_15': 1,
      '0_15_0_20_INCLUSIVE': 1,
    });
  });

  test('rebuilds baseline plus all eight perturbations independently', () => {
    const calls = [];
    const emptyFunnel = (rows, parameters) => {
      calls.push(parameters);
      return {
        parameters,
        gapReset: {},
        rawCandidatesBeforeCooldown: 0,
        rejectionCounts: {},
        events: [],
        eventCount: 0,
        designEvents: 0,
        validationEvents: 0,
        directionCounts: { LONG: 0, SHORT: 0 },
        monthCounts: {},
        ordinal28DayBlockCounts: {},
        cacheLabelMonths: 0,
        maximumSingleMonthShare: 0,
        maximumTopThreeMonthShare: 0,
        acceptedConfirmationCount: 0,
        costExecutableCount: 0,
        costExecutableToAcceptedRatio: 0,
        exactBreakoutAcceptanceCandidateRate: 0,
      };
    };
    const result = exploratory.runPhaseB([], {
      funnelBuilder: emptyFunnel,
    });
    expect(calls).toHaveLength(9);
    expect(result.fullRebuildCount).toBe(9);
    expect(result.perturbationRows.map((row) => row.id)).toEqual(
      exploratory.SIGNAL_PERTURBATIONS.map((row) => row.id),
    );
  });

  test('requires every frozen baseline and perturbation support gate', () => {
    const passingRows = passingPerturbationRows();
    expect(exploratory.evaluatePhaseBGate({
      baseline: passingBaselineSummary(),
      perturbationRows: passingRows,
    }).status).toBe(
      'PERMIT_EXPLORATORY_UNTRUSTED_TRAINING_REPLAY',
    );
    passingRows[0] = {
      ...passingRows[0],
      comparison: {
        ...passingRows[0].comparison,
        timestampDirectionJaccard: 0.49,
      },
    };
    expect(exploratory.evaluatePhaseBGate({
      baseline: passingBaselineSummary(),
      perturbationRows: passingRows,
    }).status).toBe('STOP_SIGNAL_INSTABILITY');
  });

  test('rejects candidate values and outcome aliases recursively', () => {
    for (const field of [
      'candidateEntryPrice',
      'profitFactor',
      'PF',
      'P/L',
      'p_l',
      'ROI',
      'return',
      'futureReturn',
      'MFE',
      'MAE',
      'exitPrice',
      'targetHit',
      'stopHit',
    ]) {
      expect(() => exploratory.assertNoOutcomeFields({
        selector: { [field]: 1 },
      })).toThrow(expect.objectContaining({
        code: 'FORBIDDEN_OUTCOME_FIELD',
      }));
    }
    expect(exploratory.assertNoOutcomeFields({
      event: {
        candidateTime: '2025-01-01T00:00:00.000Z',
        candidateAccess: 'TIMESTAMP_ONLY',
      },
    })).toBe(true);
  });

  test('builds only an A/B report and keeps Phase C absent and NOT_RUN', () => {
    const report = exploratory.buildPhaseABReport({
      inputIdentity: {
        manifestPath: exploratory.MANIFEST_PATH,
        manifestSha256: exploratory.EXPECTED_MANIFEST_SHA256,
        selectedMonthKeys: [],
        selectedManifestRows: 0,
        chunkHashes: [],
        combinedChunkIdentitySha256: 'a'.repeat(64),
        seriesSha256: 'b'.repeat(64),
      },
      phaseA: {
        status: 'STOP_DATA_CONTRACT',
        outcomesRead: false,
      },
      phaseB: {
        status: 'NOT_RUN_DATA_CONTRACT_FAILED',
        outcomesRead: false,
      },
    });
    expect(report.phaseC).toEqual(expect.objectContaining({
      status: 'NOT_RUN_PROHIBITED',
      runnerPresent: false,
      outcomesRead: false,
    }));
    expect(exploratory.runPhaseC).toBeUndefined();
    expect(exploratory.assertNoOutcomeFields(report)).toBe(true);
  });

  test('write-once A/B output cannot overwrite an existing artifact', () => {
    const directory = fs.mkdtempSync(
      path.join(os.tmpdir(), 'usdchf-ab-contract-'),
    );
    const outputPath = path.join(directory, 'phase-a-b.json');
    const report = {
      researchId: exploratory.RESEARCH_ID,
      phaseA: { status: 'STOP_DATA_CONTRACT' },
      phaseB: { status: 'NOT_RUN_DATA_CONTRACT_FAILED' },
      phaseC: {
        status: 'NOT_RUN_PROHIBITED',
        runnerPresent: false,
        outcomesRead: false,
      },
    };
    expect(exploratory.writeOncePhaseABReport(outputPath, report).sha256)
      .toMatch(/^[a-f0-9]{64}$/);
    expect(() => exploratory.writeOncePhaseABReport(
      outputPath,
      report,
    )).toThrow(expect.objectContaining({
      code: 'WRITE_ONCE_REPORT_EXISTS',
    }));
    fs.rmSync(directory, { recursive: true, force: true });
  });
});

function toEpoch(value) {
  return Date.parse(value);
}
