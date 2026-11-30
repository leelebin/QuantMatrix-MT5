const diagnostic = require('../scripts/diagnose-nas100-us30-relative-dislocation-v1-funnel');

function candle(time, patch = {}) {
  return {
    time,
    open: 20000,
    high: 20010,
    low: 19990,
    close: 20005,
    tickVolume: 100,
    ...patch,
  };
}

describe('NAS100/US30 Relative Dislocation V1 Phase A contracts', () => {
  test('joins only exact timestamps and never fills a missing reference leg', () => {
    const trade = [
      candle('2025-01-02T10:00:00.000Z'),
      candle('2025-01-02T10:05:00.000Z'),
      candle('2025-01-02T10:10:00.000Z'),
    ];
    const reference = [
      candle('2025-01-02T10:00:00.000Z'),
      candle('2025-01-02T10:10:00.000Z'),
      candle('2025-01-02T10:15:00.000Z'),
    ];
    expect(diagnostic.summarizeExactJoin(trade, reference)).toMatchObject({
      exactCount: 2,
      onlyTradeSymbol: 1,
      onlyReferenceSymbol: 1,
      alignment: 'exact_timestamp_only_no_forward_fill_no_nearest_neighbor',
    });
  });

  test('audits malformed normalized series without silently repairing them', () => {
    const rows = [
      candle('2025-01-02T10:00:00.000Z'),
      candle('2025-01-02T10:00:00.000Z'),
      candle('2025-01-02T10:03:00.000Z'),
      candle('2025-01-02T09:55:00.000Z', { high: 19000 }),
    ];
    expect(diagnostic.inspectNormalizedSeries(rows)).toMatchObject({
      count: 4,
      duplicateCount: 1,
      outOfOrderCount: 1,
      invalidOhlcCount: 1,
      offGridCount: 1,
    });
  });

  test('does not accept a manifest that merely declares UTC without per-chunk source epochs', () => {
    expect(diagnostic.manifestPreservesSourceEpoch({
      timeContract: {
        version: 'canonical_epoch_utc_v2',
        sourceEpochPreserved: true,
      },
      chunks: {
        '2025-01': { count: 10 },
      },
    })).toBe(false);
    expect(diagnostic.manifestPreservesSourceEpoch({
      timeContract: {
        version: 'canonical_epoch_utc_v2',
        sourceEpochPreserved: true,
      },
      chunks: {
        '2025-01': { count: 10, sourceEpochSha256: 'a'.repeat(64) },
      },
    })).toBe(true);
  });

  test('requires an explicit reference-series runner contract', () => {
    expect(diagnostic.runnerSupportsReferenceSeries(
      'const roles = ["entry", "setup", "higher"];',
    )).toBe(false);
    expect(diagnostic.runnerSupportsReferenceSeries(
      'const referenceSeries = load(referenceSymbol, referenceTimeframe);',
    )).toBe(true);
  });

  test('requires a sealed atomic NAS100 plus US30 snapshot with an unopened holdout', () => {
    expect(diagnostic.verifyJointSnapshotManifest({
      sealed: true,
      readOnly: true,
      holdoutFrom: diagnostic.HOLDOUT_FROM,
      finalHoldoutBodyUnopened: true,
      datasets: [
        {
          role: 'nas100_entry',
          symbol: 'NAS100',
          timeframe: '5m',
          sha256: 'a'.repeat(64),
        },
        {
          role: 'us30_reference',
          symbol: 'US30',
          timeframe: '5m',
          sha256: 'b'.repeat(64),
        },
      ],
    })).toBe(true);
    expect(diagnostic.verifyJointSnapshotManifest({
      sealed: true,
      readOnly: true,
      holdoutFrom: diagnostic.HOLDOUT_FROM,
      finalHoldoutBodyUnopened: true,
      datasets: [
        {
          role: 'nas100_entry',
          symbol: 'NAS100',
          timeframe: '5m',
          sha256: 'a'.repeat(64),
        },
      ],
    })).toBe(false);
  });

  test('freezes a finite pre-holdout support ceiling rather than manufacturing events', () => {
    expect(diagnostic.countWeekdays(
      '2025-01-06T00:00:00.000Z',
      '2025-01-13T00:00:00.000Z',
    )).toBe(5);
    expect(diagnostic.optimisticIndependentDayCeiling(
      '2025-01-06T00:00:00.000Z',
      '2025-01-13T00:00:00.000Z',
      2,
    )).toBe(3);
  });

  test('never permits outcome fields in a Phase A payload', () => {
    expect(diagnostic.assertNoOutcomeFields({
      exactPairs: 100,
      gate: { status: 'NO_CODE_REJECT' },
    })).toBe(true);
    expect(() => diagnostic.assertNoOutcomeFields({
      nested: { profitFactor: 1.4 },
    })).toThrow(/forbidden outcome field/);
    expect(() => diagnostic.assertNoOutcomeFields({
      rows: [{ futureReturn: 0.01 }],
    })).toThrow(/forbidden outcome field/);
  });

  test('fails the code-generation gate when provenance, quality, snapshot, and support are absent', () => {
    const gate = diagnostic.evaluateGate({
      join: { exactPctOfSmallerSeries: 99.9 },
      tradeQuality: { promotionEligible: false },
      referenceQuality: { promotionEligible: false },
      sourceEpochProvenanceVerified: false,
      brokerTimeMappingVerified: false,
      jointSnapshotVerified: false,
      finalHoldoutBodyUnopened: false,
      referenceRunnerAvailable: false,
      brokerCostRiskVerified: false,
      optimisticIndependentDayCeiling: 360,
      noOutcomeFieldsRead: true,
    });
    expect(gate.decision).toBe('NO_CODE_REJECT');
    expect(gate.checks.exactJointCoverageAtLeast995Pct).toBe(true);
    expect(gate.checks.completePreHoldoutDayCeilingAtLeast800).toBe(false);
    expect(gate.checks.noOutcomeFieldsRead).toBe(true);
    expect(gate.blockers).toEqual(expect.arrayContaining([
      'tradeSeriesStrictPromotionEligible',
      'referenceSeriesStrictPromotionEligible',
      'sourceEpochProvenanceVerified',
      'sealedAtomicJointSnapshotExists',
      'crossSymbolReferenceRunnerContractExists',
      'completePreHoldoutDayCeilingAtLeast800',
    ]));
  });
});
