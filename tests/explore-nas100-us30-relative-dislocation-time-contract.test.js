const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const exploratory = require(
  '../scripts/explore-nas100-us30-relative-dislocation-time-contract',
);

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

function timeEvidence(passed) {
  return Object.fromEntries(exploratory.TIME_SELECTION_CATEGORIES.map(
    (category) => [category, { passed, reasons: passed ? [] : ['fixture_failed'] }],
  ));
}

function makeCausalSignalFixture() {
  const pairs = [];
  for (let index = 0; index <= 60; index += 1) {
    const year = 1960 + index;
    const referenceSlope = (index - 29.5) * 0.00002;
    const noiseSlope = ((((index * 7) % 17) - 8) * 0.00001)
      + (index % 2 === 0 ? -0.000003 : 0.000003);
    for (let step = 0; step < 43; step += 1) {
      const epoch = Date.UTC(year, 0, 2, 14, 25 + step * 5);
      const time = new Date(epoch).toISOString();
      let referenceClose = 100 * Math.exp(referenceSlope * step);
      let tradeClose = 100 * Math.exp(
        (1.3 * referenceSlope * step) + (noiseSlope * step),
      );
      if (index === 60) {
        referenceClose = 100;
        tradeClose = ({
          7: 103,
          8: 102,
          9: 101,
          10: 100.8,
        })[step] || 100;
      }
      pairs.push({
        epoch,
        time,
        trade: candle(time, {
          open: tradeClose,
          high: tradeClose + 0.1,
          low: tradeClose - 0.1,
          close: tradeClose,
        }),
        reference: candle(time, {
          open: referenceClose,
          high: referenceClose + 0.1,
          low: referenceClose - 0.1,
          close: referenceClose,
        }),
      });
    }
  }
  return pairs;
}

describe('NAS100/US30 isolated exploratory time and signal contracts', () => {
  test('joins exact timestamps only and never fills or nearest-matches either leg', () => {
    const trade = [
      candle('2025-01-02T10:00:00.000Z'),
      candle('2025-01-02T10:05:00.000Z'),
      candle('2025-01-02T10:10:00.000Z'),
    ];
    const reference = [
      candle('2025-01-02T10:00:00.000Z'),
      candle('2025-01-02T10:05:01.000Z'),
      candle('2025-01-02T10:10:00.000Z'),
    ];

    expect(exploratory.summarizeExactJoin(trade, reference)).toMatchObject({
      exactCount: 2,
      onlyTradeSymbol: 1,
      onlyReferenceSymbol: 1,
      alignment: 'exact_timestamp_only_no_forward_fill_no_nearest_neighbor',
    });
  });

  test('fails a candidate timestamp closed when either exact leg is absent', () => {
    const epoch = Date.parse('2025-01-02T10:05:00.000Z');
    const row = candle('2025-01-02T10:05:00.000Z');

    expect(exploratory.requireExactPairAt({
      epoch,
      tradeByEpoch: new Map([[epoch, row]]),
      referenceByEpoch: new Map([[epoch + 1000, row]]),
    })).toEqual({
      ok: false,
      epoch,
      reasonCode: 'MISSING_REFERENCE_LEG',
    });
    expect(exploratory.requireExactPairAt({
      epoch,
      tradeByEpoch: new Map(),
      referenceByEpoch: new Map([[epoch, row]]),
    })).toEqual({
      ok: false,
      epoch,
      reasonCode: 'MISSING_TRADE_LEG',
    });
  });

  test('marks a session incomplete rather than filling a missing reference bar', () => {
    const minutes = Array.from({ length: 43 }, (_, index) => 9 * 60 + 30 + index * 5);
    const trade = minutes.map((minuteOfDay, index) => ({
      epoch: index,
      nyDate: '2025-01-15',
      minuteOfDay,
      candle: candle('2025-01-15T10:00:00.000Z'),
    }));
    const reference = trade
      .filter((row) => row.minuteOfDay !== 10 * 60 + 5)
      .map((row) => ({ ...row }));

    const evidence = exploratory.summarizeJointSessionCompleteness(trade, reference);
    expect(evidence).toMatchObject({
      candidateSessions: 1,
      jointCompleteSessions: 0,
      legStatusMismatches: 1,
      passed: false,
    });
  });

  test('keeps a jointly absent expected session in the frozen-calendar denominator', () => {
    const fullDay = (date) => Array.from({ length: 43 }, (_, index) => ({
      epoch: Date.parse(`${date}T14:30:00.000Z`) + index * 5 * 60 * 1000,
      nyDate: date,
      minuteOfDay: 9 * 60 + 30 + index * 5,
      candle: candle(`${date}T14:30:00.000Z`),
    }));
    const trade = [...fullDay('2025-01-14'), ...fullDay('2025-01-16')];
    const reference = trade.map((row) => ({ ...row }));

    const evidence = exploratory.summarizeJointSessionCompleteness(trade, reference);
    expect(evidence).toMatchObject({
      calendarVersion: 'us_index_cfd_exceptions_v2_frozen_copy',
      candidateSessions: 3,
      jointCompleteSessions: 2,
    });
    expect(evidence.jointCompleteRate).toBeCloseTo(2 / 3, 10);
    expect(evidence.passed).toBe(false);
  });

  test('maps unique Helsinki winter and summer wall clocks with different offsets', () => {
    const winter = exploratory.resolveUniqueWallClockEpoch({
      year: 2025,
      month: 1,
      day: 15,
      hour: 15,
      minute: 30,
    }, 'Europe/Helsinki');
    const summer = exploratory.resolveUniqueWallClockEpoch({
      year: 2025,
      month: 7,
      day: 15,
      hour: 15,
      minute: 30,
    }, 'Europe/Helsinki');

    expect(winter.status).toBe('UNIQUE_LOCAL_TIME');
    expect(new Date(winter.epochMs).toISOString())
      .toBe('2025-01-15T13:30:00.000Z');
    expect(summer.status).toBe('UNIQUE_LOCAL_TIME');
    expect(new Date(summer.epochMs).toISOString())
      .toBe('2025-07-15T12:30:00.000Z');
  });

  test('fails closed on nonexistent and ambiguous Helsinki DST wall clocks', () => {
    const nonexistent = exploratory.resolveUniqueWallClockEpoch({
      year: 2025,
      month: 3,
      day: 30,
      hour: 3,
      minute: 30,
    }, 'Europe/Helsinki');
    const ambiguous = exploratory.resolveUniqueWallClockEpoch({
      year: 2025,
      month: 10,
      day: 26,
      hour: 3,
      minute: 30,
    }, 'Europe/Helsinki');

    expect(nonexistent).toEqual({
      status: 'NONEXISTENT_LOCAL_TIME',
      candidates: [],
    });
    expect(ambiguous.status).toBe('AMBIGUOUS_LOCAL_TIME');
    expect(ambiguous.candidates.map((epoch) => new Date(epoch).toISOString()))
      .toEqual([
        '2025-10-26T00:30:00.000Z',
        '2025-10-26T01:30:00.000Z',
      ]);
    expect(ambiguous.epochMs).toBeUndefined();
  });

  test('classifies standard, dual-DST, and US/EU mismatch weeks explicitly', () => {
    expect(exploratory.dstRegimeForNyDate('2025-01-15')).toBe('BOTH_STANDARD');
    expect(exploratory.dstRegimeForNyDate('2025-07-15')).toBe('BOTH_DST');
    expect(exploratory.dstRegimeForNyDate('2025-03-17'))
      .toBe('US_DST_EU_STANDARD');
  });

  test('rejects outcome fields recursively after separator normalization', () => {
    expect(exploratory.assertNoOutcomeFields({
      exactPairs: 10,
      outcomePath: 'NOT_READ',
      noOutcomeFieldsRead: true,
    })).toBe(true);
    expect(() => exploratory.assertNoOutcomeFields({
      nested: [{ future_return_bps: 15 }],
    })).toThrow(/forbidden outcome field/);
    expect(() => exploratory.assertNoOutcomeFields({
      nested: { profit_factor: 1.2 },
    })).toThrow(/forbidden outcome field/);
    for (const alias of [
      'sharpe',
      'gross_profit',
      'futureMoveBps',
      'return_bps',
      'wins',
      'losses',
    ]) {
      expect(() => exploratory.assertNoOutcomeFields({
        nested: { [alias]: 1 },
      })).toThrow(/forbidden outcome field/);
    }
  });

  test('time contract selection cannot accept P/L evidence', () => {
    const candidate = {
      hypothesisId: 'CACHE_LABEL_IS_UTC',
      selectionEvidence: {
        ...timeEvidence(true),
        profitFactor: { passed: true, value: 2 },
      },
    };
    expect(() => exploratory.selectTimeContract([candidate]))
      .toThrow(/forbidden outcome field/);
  });

  test('requires exactly one independently passing frozen time hypothesis', () => {
    const candidates = exploratory.TIME_HYPOTHESES.map((hypothesis, index) => ({
      hypothesisId: hypothesis.id,
      selectionEvidence: timeEvidence(index === 3),
    }));
    expect(exploratory.selectTimeContract(candidates)).toMatchObject({
      status: 'PROCEED_NO_OUTCOME_SIGNAL_FUNNEL',
      selectedHypothesisId: 'BROKER_EET_EEST_EUROPE_HELSINKI',
      selectedTimeContract: 'INFERRED_EXPLORATORY_EET_EEST',
    });

    candidates[0].selectionEvidence = timeEvidence(true);
    expect(exploratory.selectTimeContract(candidates)).toMatchObject({
      status: 'STOP_DATA_CONTRACT',
      reason: 'MULTIPLE_TIME_HYPOTHESES_PASSED_WITHOUT_A_UNIQUE_CONTRACT',
    });
  });

  test('locks the first daily anchor even when it fails and ignores a later success', () => {
    expect(exploratory.selectFirstDailyAnchor([
      { anchorMinute: 600, confirmed: false },
      { anchorMinute: 615, confirmed: true },
    ])).toEqual({
      locked: true,
      lockedAnchorMinute: 600,
      event: null,
      laterCrossingsIgnored: 1,
    });
    expect(exploratory.selectFirstDailyAnchor([
      { anchorMinute: 600, confirmed: true },
      { anchorMinute: 615, confirmed: true },
    ])).toMatchObject({
      locked: true,
      lockedAnchorMinute: 600,
      event: { anchorMinute: 600, confirmed: true },
    });
  });

  test('write-once output preserves the original bytes and returns EEXIST', () => {
    const temporaryRoot = fs.mkdtempSync(
      path.join(os.tmpdir(), 'qm-relative-write-once-'),
    );
    const reportPath = path.join(temporaryRoot, 'nested', 'phase-a-b.json');
    const firstPayload = {
      researchId: exploratory.RESEARCH_ID,
      status: 'STOP_DATA_CONTRACT',
    };
    const expectedBody = `${JSON.stringify(firstPayload, null, 2)}\n`;
    try {
      const firstHash = exploratory.writeOnce(reportPath, firstPayload);
      expect(firstHash).toBe(
        crypto.createHash('sha256').update(expectedBody).digest('hex'),
      );
      expect(fs.readFileSync(reportPath, 'utf8')).toBe(expectedBody);
      expect(() => exploratory.writeOnce(reportPath, {
        researchId: exploratory.RESEARCH_ID,
        status: 'PROCEED_EXPLORATORY_TRAINING_REPLAY',
      })).toThrow(expect.objectContaining({ code: 'EEXIST' }));
      expect(fs.readFileSync(reportPath, 'utf8')).toBe(expectedBody);
    } finally {
      fs.rmSync(temporaryRoot, { recursive: true, force: true });
    }
  });

  test('loads only the half-open pre-holdout range and performs zero outcome reads', async () => {
    let outcomeReads = 0;
    const guarded = new Proxy(candle('2025-01-15T15:30:00.000Z', {
      pnl: 999,
      futureReturn: 0.5,
      mfe: 10,
      mae: -10,
    }), {
      get(target, property, receiver) {
        if (typeof property === 'string'
          && exploratory.BANNED_OUTCOME_KEYS
            .map((key) => key.toLowerCase())
            .includes(property.toLowerCase())) {
          outcomeReads += 1;
          throw new Error(`OUTCOME_READ:${property}`);
        }
        return Reflect.get(target, property, receiver);
      },
    });
    const requests = [];
    const signalBuilder = jest.fn();
    const from = '2025-01-15T00:00:00.000Z';
    const preHoldoutTo = '2025-01-16T00:00:00.000Z';

    const report = await exploratory.runExploration({
      from,
      preHoldoutTo,
      allowTestRange: true,
      loadWindow: jest.fn(async (request) => {
        requests.push(request);
        return {
          candles: [guarded],
          coverage: { missingRanges: [], failedRanges: [] },
        };
      }),
      buildSignalFunnel: signalBuilder,
    });

    expect(requests).toEqual([
      { symbol: 'NAS100', timeframe: '5m', from, to: preHoldoutTo },
      { symbol: 'US30', timeframe: '5m', from, to: preHoldoutTo },
    ]);
    expect(outcomeReads).toBe(0);
    expect(report.status).toBe('STOP_DATA_CONTRACT');
    expect(report.pointInTimeContract).toMatchObject({
      loadedRange: { from, toExclusive: preHoldoutTo },
      untouchedFinalHoldoutClaim: 'NOT_MADE',
      outcomePath: 'NOT_READ',
    });
    expect(signalBuilder).not.toHaveBeenCalled();
  });

  test('rejects any non-test attempt to move the frozen pre-holdout boundary', async () => {
    const loadWindow = jest.fn();
    await expect(exploratory.runExploration({
      preHoldoutTo: '2026-02-28T00:00:00.000Z',
      loadWindow,
    })).rejects.toMatchObject({
      code: 'FROZEN_PRE_HOLDOUT_RANGE_VIOLATION',
    });
    expect(loadWindow).not.toHaveBeenCalled();
  });

  test('rejects loader rows outside the requested half-open range', async () => {
    const from = '2025-01-15T00:00:00.000Z';
    const preHoldoutTo = '2025-01-16T00:00:00.000Z';
    await expect(exploratory.runExploration({
      from,
      preHoldoutTo,
      allowTestRange: true,
      loadWindow: jest.fn(async ({ symbol }) => ({
        candles: [
          candle(symbol === 'NAS100'
            ? '2025-01-16T00:00:00.000Z'
            : '2025-01-15T15:30:00.000Z'),
        ],
        coverage: { missingRanges: [], failedRanges: [] },
      })),
    })).rejects.toMatchObject({
      code: 'OUT_OF_RANGE_CANDLE',
    });
  });

  test('daily and signal distribution summaries contain no price-outcome fields', () => {
    const run = {
      eligibleDays: [
        { date: '2025-01-02', regime: 'BOTH_STANDARD' },
        { date: '2025-01-03', regime: 'BOTH_STANDARD' },
      ],
      events: [
        {
          date: '2025-01-02',
          direction: 'LONG',
          regime: 'BOTH_STANDARD',
          anchorBucket: '10:00-10:10',
        },
      ],
    };
    const summary = exploratory.summarizeSignalDistribution(run);
    expect(summary).toMatchObject({
      byDirection: { LONG: 1 },
      byMonth: { '2025-01': 1 },
    });
    expect(exploratory.assertNoOutcomeFields(summary)).toBe(true);
  });

  test('production signal funnel is causal, daily-capped, and requires the next exact entry timestamp', () => {
    const pairs = makeCausalSignalFixture();
    const hypothesis = exploratory.TIME_HYPOTHESES.find(
      (item) => item.id === 'CACHE_LABEL_IS_UTC',
    );
    const currentStart = Date.UTC(2020, 0, 2, 14, 25);
    const entryEpoch = Date.UTC(2020, 0, 2, 15, 15);
    const decisionEpoch = entryEpoch;

    const truncatedAfterEntry = pairs.filter(
      (pair) => pair.epoch < currentStart || pair.epoch <= entryEpoch,
    );
    const base = exploratory.buildSignalFunnel({
      exactPairs: truncatedAfterEntry,
      hypothesis,
    });
    expect(base.events).toHaveLength(1);
    expect(base.events[0]).toMatchObject({
      date: '2020-01-02',
      direction: 'SHORT',
      anchorMinute: '10:00',
      eventMinute: '10:15',
      sourceDecisionEpoch: decisionEpoch,
    });
    expect(base.funnel.independentDailyEvents).toBe(1);

    const mutatedFuture = pairs.map((pair) => {
      if (pair.epoch <= decisionEpoch) return pair;
      return {
        ...pair,
        trade: candle(pair.time, {
          open: 500,
          high: 501,
          low: 499,
          close: 500,
        }),
      };
    });
    const afterFutureMutation = exploratory.buildSignalFunnel({
      exactPairs: mutatedFuture,
      hypothesis,
    });
    expect(afterFutureMutation.events).toEqual(base.events);

    const withoutEntryTimestamp = truncatedAfterEntry.filter(
      (pair) => pair.epoch !== entryEpoch,
    );
    const missingEntry = exploratory.buildSignalFunnel({
      exactPairs: withoutEntryTimestamp,
      hypothesis,
    });
    expect(missingEntry.events).toHaveLength(0);
    expect(missingEntry.exclusions).toMatchObject({
      NEXT_EXACT_ENTRY_TIMESTAMP_UNAVAILABLE: 1,
    });
  });
});
