const {
  DEFAULT_MAX_BARS_BY_TIMEFRAME,
  EXIT_PROTECTION_TYPES,
  POST_EXIT_STATUSES,
  buildCoverage,
  buildPostExitAnalysisContext,
  createInitialPostBeCaptureState,
  createPendingPostExitCapture,
  detectExitProtection,
  finalizePostBeCaptureForClose,
  isBreakevenOrProtectiveExit,
  mergeCandlesIntoCapture,
  mergePostExitCandlesByTimeframe,
  summarizePostBeCandles,
  summarizePostExitCandles,
} = require('../src/utils/postBreakevenCandleCapture');
const {
  PostBreakevenCandleCaptureService,
  adaptClosedTradeFromTradeLogDb,
  adaptClosedTradeFromTradesDb,
} = require('../src/services/postBreakevenCandleCaptureService');
const {
  buildPostBeCandleAuditReportFromTrades,
} = require('../scripts/analyze-post-be-candles');

function basePosition(overrides = {}) {
  return {
    _id: 'position-1',
    symbol: 'XAUUSD',
    type: 'BUY',
    entryPrice: 100,
    initialSl: 90,
    currentTp: 120,
    ...overrides,
  };
}

function candle(time, open, high, low, close) {
  return { time, open, high, low, close, tickVolume: 10 };
}

function createFakeDb(records) {
  return {
    records,
    update: jest.fn(async (query, update) => {
      const field = Object.keys(query)[0];
      const record = records.find((item) => item[field] === query[field]);
      if (record && update?.$set) {
        Object.assign(record, update.$set);
      }
      return 1;
    }),
    find: jest.fn((query = {}) => records.filter((record) => (
      Object.entries(query).every(([key, value]) => record[key] === value)
    ))),
  };
}

describe('postBreakevenCandleCapture legacy helper', () => {
  test('createInitialPostBeCaptureState initializes the expected shape', () => {
    const capture = createInitialPostBeCaptureState({
      position: basePosition(),
      triggerEventId: 'event-1',
      triggerType: 'BREAKEVEN_MOVED',
      triggerPrice: 100,
      startedAt: '2026-05-06T00:00:00.000Z',
    });

    expect(capture).toEqual(expect.objectContaining({
      active: true,
      startedAt: '2026-05-06T00:00:00.000Z',
      completedAt: null,
      triggerEventId: 'event-1',
      triggerType: 'BREAKEVEN_MOVED',
      triggerPrice: 100,
      entryPrice: 100,
      side: 'BUY',
      timeframes: ['M1', 'M5', 'M15'],
    }));
    expect(capture.maxBarsByTimeframe).toEqual(expect.objectContaining({ M1: 60, M5: 12, M15: 4 }));
    expect(capture.candlesByTimeframe).toEqual({ M1: [], M5: [], M15: [] });
  });

  test('mergeCandlesIntoCapture deduplicates candle time and respects maxBarsByTimeframe', () => {
    const position = basePosition();
    const capture = createInitialPostBeCaptureState({
      position,
      startedAt: '2026-05-06T00:00:00.000Z',
      timeframes: ['M1'],
      maxBarsByTimeframe: { M1: 2 },
    });

    const result = mergeCandlesIntoCapture(capture, [
      candle('2026-05-06T00:01:00.000Z', 100, 101, 99, 100.5),
      candle('2026-05-06T00:01:00.000Z', 100, 105, 95, 101),
      candle('2026-05-06T00:02:00.000Z', 100.5, 103, 100, 102),
      candle('2026-05-06T00:03:00.000Z', 102, 104, 101, 103),
    ], 'M1', position, new Date('2026-05-06T00:04:00.000Z'));

    expect(result.capture.candlesByTimeframe.M1).toHaveLength(2);
    expect(result.capture.candlesByTimeframe.M1.map((item) => item.time)).toEqual([
      '2026-05-06T00:01:00.000Z',
      '2026-05-06T00:02:00.000Z',
    ]);
    expect(result.capture.active).toBe(false);
  });

  test('BUY favourable and adverse R are calculated from post-BE candles', () => {
    const position = basePosition({ currentTp: 112 });
    const capture = createInitialPostBeCaptureState({
      position,
      startedAt: '2026-05-06T00:00:00.000Z',
      timeframes: ['M1'],
    });
    const { capture: merged } = mergeCandlesIntoCapture(capture, [
      candle('2026-05-06T00:01:00.000Z', 100, 105, 98, 104),
      candle('2026-05-06T00:02:00.000Z', 104, 112, 101, 110),
    ], 'M1', position);

    expect(merged.summary).toEqual(expect.objectContaining({
      maxFavourableAfterBePrice: 112,
      maxAdverseAfterBePrice: 98,
      maxFavourableAfterBeR: 1.2,
      maxAdverseAfterBeR: 0.2,
      movedToTpAfterBe: true,
    }));
  });

  test('SELL favourable and adverse R are calculated from post-BE candles', () => {
    const position = basePosition({ type: 'SELL', entryPrice: 100, initialSl: 110, currentTp: 88 });
    const capture = createInitialPostBeCaptureState({
      position,
      startedAt: '2026-05-06T00:00:00.000Z',
      timeframes: ['M1'],
    });
    const { capture: merged } = mergeCandlesIntoCapture(capture, [
      candle('2026-05-06T00:01:00.000Z', 100, 102, 95, 96),
      candle('2026-05-06T00:02:00.000Z', 96, 101, 88, 89),
    ], 'M1', position);

    expect(merged.summary).toEqual(expect.objectContaining({
      maxFavourableAfterBePrice: 88,
      maxAdverseAfterBePrice: 102,
      maxFavourableAfterBeR: 1.2,
      maxAdverseAfterBeR: 0.2,
      movedToTpAfterBe: true,
    }));
  });

  test('classification detects legacy outcomes', () => {
    const tooEarly = createInitialPostBeCaptureState({
      position: basePosition(),
      triggerPrice: 100,
      startedAt: '2026-05-06T00:00:00.000Z',
      timeframes: ['M1'],
    });
    const { capture: mergedTooEarly } = mergeCandlesIntoCapture(tooEarly, [
      candle('2026-05-06T00:01:00.000Z', 100, 101, 99, 100.5),
      candle('2026-05-06T00:02:00.000Z', 100.5, 111, 100.2, 110),
    ], 'M1', basePosition());
    expect(mergedTooEarly.summary.classification).toBe('BE_TOO_EARLY_CONTINUED');

    const insufficient = createInitialPostBeCaptureState({
      position: basePosition(),
      startedAt: '2026-05-06T00:00:00.000Z',
      timeframes: ['M1'],
    });
    const { capture: mergedInsufficient } = mergeCandlesIntoCapture(insufficient, [
      candle('2026-05-06T00:01:00.000Z', 100, 101, 99, 100.5),
    ], 'M1', basePosition());
    expect(summarizePostBeCandles(mergedInsufficient, basePosition()).classification).toBe('BE_DATA_INSUFFICIENT');
  });
});

describe('post-exit BE/protective capture helper', () => {
  test('close flow finalization initializes postExit as pending, not completed', () => {
    const capture = finalizePostBeCaptureForClose(basePosition({
      postBreakevenCandleCapture: createInitialPostBeCaptureState({ position: basePosition() }),
      breakevenActivated: true,
    }), {
      closedAt: '2026-05-06T00:00:00.000Z',
      exitPrice: 100,
      exitReason: 'INITIAL_SL_HIT',
    });

    expect(capture.postExit).toEqual(expect.objectContaining({
      active: true,
      status: POST_EXIT_STATUSES.PENDING,
      startedAt: '2026-05-06T00:00:00.000Z',
      endAt: '2026-05-06T01:00:00.000Z',
      classification: 'BE_DATA_INSUFFICIENT',
      completedAt: null,
    }));
    expect(capture.postExit.maxBarsByTimeframe).toEqual(expect.objectContaining(DEFAULT_MAX_BARS_BY_TIMEFRAME));
    expect(capture.postExit.candlesByTimeframe).toEqual({ M1: [], M5: [], M15: [] });
  });

  test('BE/protective exit detection uses multiple signals without classifying normal initial SL', () => {
    expect(isBreakevenOrProtectiveExit({ exitReason: 'INITIAL_SL_HIT', type: 'BUY', originalSl: 90, finalSl: 90 })).toBe(false);
    expect(detectExitProtection({ exitReason: 'INITIAL_SL_HIT', breakevenActivated: true }).exitProtectionType)
      .toBe(EXIT_PROTECTION_TYPES.BREAKEVEN);
    expect(detectExitProtection({ exitReason: 'TRAILING_SL_HIT' }).exitProtectionType)
      .toBe(EXIT_PROTECTION_TYPES.TRAILING);
    expect(detectExitProtection({
      type: 'BUY',
      originalSl: 90,
      finalSl: 99,
      managementEvents: [],
    }).exitProtectionType).toBe(EXIT_PROTECTION_TYPES.UNKNOWN_PROTECTIVE);
    expect(detectExitProtection({
      type: 'SELL',
      originalSl: 110,
      finalSl: 101,
    }).eligible).toBe(true);
    expect(detectExitProtection({
      type: 'BUY',
      finalSl: 99,
    }).eligible).toBe(false);
    expect(detectExitProtection({
      managementEvents: [{ type: 'TRAILING_UPDATED', status: 'success' }],
    }).exitProtectionType).toBe(EXIT_PROTECTION_TYPES.TRAILING);
    expect(detectExitProtection({
      exitReason: 'INITIAL_SL_HIT',
      managementEvents: [{ type: 'BREAKEVEN_SUGGESTED', status: 'audit' }],
    }).eligible).toBe(false);
  });

  test('buildPostExitAnalysisContext marks missing R inputs as insufficient without guessing', () => {
    expect(buildPostExitAnalysisContext({
      symbol: 'XAUUSD',
      type: 'BUY',
      entryPrice: 100,
      exitPrice: 100,
      closedAt: '2026-05-06T00:00:00.000Z',
    })).toEqual(expect.objectContaining({
      valid: false,
      insufficientReason: 'missing_original_sl',
    }));
  });

  test('R-based BUY and SELL post-exit summaries use per-timeframe aggregate extremes', () => {
    const buyTrade = {
      symbol: 'XAUUSD',
      type: 'BUY',
      entryPrice: 100,
      exitPrice: 100,
      originalSl: 90,
      originalTp: 112,
      closedAt: '2026-05-06T00:00:00.000Z',
      exitReason: 'BREAKEVEN_SL_HIT',
    };
    let buyPostExit = createPendingPostExitCapture({
      trade: buyTrade,
      closedAt: buyTrade.closedAt,
      minimumCandlesByTimeframe: { M1: 1, M5: 1, M15: 1 },
    });
    buyPostExit = mergePostExitCandlesByTimeframe(buyPostExit, 'M1', [
      candle('2026-05-06T00:01:00.000Z', 100, 105, 98, 104),
    ]);
    buyPostExit = mergePostExitCandlesByTimeframe(buyPostExit, 'M5', [
      candle('2026-05-06T00:05:00.000Z', 104, 111, 99, 110),
    ]);
    const buySummary = summarizePostExitCandles(buyPostExit, buyTrade).summary;
    expect(buySummary.perTimeframe.M1.favourableAfterExitR).toBe(0.5);
    expect(buySummary.favourableAfterExitR).toBe(1.1);
    expect(buySummary.adverseAfterExitR).toBe(-0.2);
    expect(buySummary.classification).toBe('BE_MISSED_RUNNER');

    const sellTrade = {
      symbol: 'USDCHF',
      type: 'SELL',
      entryPrice: 100,
      exitPrice: 100,
      originalSl: 110,
      originalTp: 88,
      closedAt: '2026-05-06T00:00:00.000Z',
      exitReason: 'TRAILING_SL_HIT',
    };
    let sellPostExit = createPendingPostExitCapture({
      trade: sellTrade,
      closedAt: sellTrade.closedAt,
      minimumCandlesByTimeframe: { M1: 1, M5: 1, M15: 1 },
    });
    sellPostExit = mergePostExitCandlesByTimeframe(sellPostExit, 'M1', [
      candle('2026-05-06T00:01:00.000Z', 100, 102, 95, 96),
    ]);
    sellPostExit = mergePostExitCandlesByTimeframe(sellPostExit, 'M5', [
      candle('2026-05-06T00:05:00.000Z', 96, 101, 89, 90),
    ]);
    const sellSummary = summarizePostExitCandles(sellPostExit, sellTrade).summary;
    expect(sellSummary.favourableAfterExitR).toBe(1.1);
    expect(sellSummary.adverseAfterExitR).toBe(-0.2);
    expect(sellSummary.classification).toBe('BE_MISSED_RUNNER');
  });

  test('coverage ignores empty arrays and candles at or before close', () => {
    const trade = {
      symbol: 'XAUUSD',
      type: 'BUY',
      entryPrice: 100,
      exitPrice: 100,
      originalSl: 90,
      closedAt: '2026-05-06T00:00:00.000Z',
      exitReason: 'BREAKEVEN_SL_HIT',
    };
    let postExit = createPendingPostExitCapture({ trade, closedAt: trade.closedAt });
    postExit = mergePostExitCandlesByTimeframe(postExit, 'M1', [
      candle('2026-05-06T00:00:00.000Z', 100, 101, 99, 100),
    ]);
    postExit = mergePostExitCandlesByTimeframe(postExit, 'M15', [
      candle('2026-05-06T00:15:00.000Z', 100, 101, 99, 100),
    ]);

    const coverage = buildCoverage(postExit, buildPostExitAnalysisContext(trade));
    expect(coverage.validCandleCounts).toEqual({ M1: 0, M5: 0, M15: 1 });
    expect(coverage.capturedTimeframes).toEqual(['M15']);
    expect(coverage.missingTimeframes).toEqual(['M1', 'M5']);
  });
});

describe('postBreakevenCandleCaptureService', () => {
  test('adapters normalize live tradesDb and paper tradeLogDb schemas', () => {
    expect(adaptClosedTradeFromTradesDb({
      _id: 'live-1',
      status: 'CLOSED',
      symbol: 'USDCHF',
      type: 'BUY',
      entryPrice: 0.9,
      exitPrice: 0.91,
      sl: 0.89,
      tp: 0.92,
      closedAt: '2026-05-06T00:00:00.000Z',
      exitReason: 'BREAKEVEN_SL_HIT',
    })).toEqual(expect.objectContaining({
      sourceDb: 'tradesDb',
      recordId: 'live-1',
      scope: 'live',
      symbol: 'USDCHF',
      side: 'BUY',
      originalSl: 0.89,
    }));

    expect(adaptClosedTradeFromTradeLogDb({
      _id: 'paper-1',
      status: 'CLOSED',
      symbol: 'XAUUSD',
      side: 'SHORT',
      openPrice: 100,
      closePrice: 99,
      stopLoss: 110,
      takeProfit: 88,
      exitTime: '2026-05-06T00:00:00.000Z',
      trailingActivated: true,
    })).toEqual(expect.objectContaining({
      sourceDb: 'tradeLogDb',
      recordId: 'paper-1',
      scope: 'paper',
      side: 'SELL',
      originalSl: 110,
      exitProtectionType: EXIT_PROTECTION_TYPES.TRAILING,
    }));
  });

  test('scanner keeps postExit pending/collecting before endAt and completes only after window end', async () => {
    const records = [{
      _id: 'trade-1',
      status: 'CLOSED',
      symbol: 'XAUUSD',
      type: 'BUY',
      entryPrice: 100,
      exitPrice: 100,
      sl: 90,
      tp: 112,
      closedAt: '2026-05-06T00:00:00.000Z',
      exitReason: 'BREAKEVEN_SL_HIT',
    }];
    const db = createFakeDb(records);
    const candleService = {
      getCandles: jest.fn(async (_symbol, timeframe) => {
        if (timeframe === 'M15') return [candle('2026-05-06T00:15:00.000Z', 100, 101, 99, 100)];
        return [];
      }),
    };
    const service = new PostBreakevenCandleCaptureService({
      liveTradesDb: db,
      paperTradeLogDb: createFakeDb([]),
      candleService,
      nowProvider: () => new Date('2026-05-06T00:30:00.000Z'),
    });

    await service.scanAndUpdate({ source: 'live', now: new Date('2026-05-06T00:30:00.000Z') });
    expect(records[0].postBreakevenCandleCapture.postExit.status).toBe(POST_EXIT_STATUSES.COLLECTING);
    expect(records[0].postBreakevenCandleCapture.postExit.completedAt).toBe(null);

    await service.scanAndUpdate({ source: 'live', now: new Date('2026-05-06T01:01:00.000Z') });
    expect(records[0].postBreakevenCandleCapture.postExit.status).toBe(POST_EXIT_STATUSES.COMPLETED);
    expect(records[0].postBreakevenCandleCapture.postExit.coverage.capturedTimeframes).toEqual(['M15']);
  });

  test('scanner marks insufficient after endAt when no timeframe meets minimum count', async () => {
    const records = [{
      _id: 'trade-2',
      status: 'CLOSED',
      symbol: 'XAUUSD',
      type: 'BUY',
      entryPrice: 100,
      exitPrice: 100,
      sl: 90,
      closedAt: '2026-05-06T00:00:00.000Z',
      exitReason: 'BREAKEVEN_SL_HIT',
    }];
    const db = createFakeDb(records);
    const service = new PostBreakevenCandleCaptureService({
      liveTradesDb: db,
      paperTradeLogDb: createFakeDb([]),
      candleService: { getCandles: jest.fn(async () => []) },
    });

    await service.scanAndUpdate({ source: 'live', now: new Date('2026-05-06T01:01:00.000Z') });
    expect(records[0].postBreakevenCandleCapture.postExit.status).toBe(POST_EXIT_STATUSES.INSUFFICIENT);
    expect(records[0].postBreakevenCandleCapture.postExit.classification).toBe('BE_DATA_INSUFFICIENT');
  });

  test('backfill is idempotent for completed records unless force is true', async () => {
    const completedPostExit = createPendingPostExitCapture({
      trade: {
        symbol: 'XAUUSD',
        type: 'BUY',
        entryPrice: 100,
        exitPrice: 100,
        originalSl: 90,
        closedAt: '2026-05-06T00:00:00.000Z',
      },
      closedAt: '2026-05-06T00:00:00.000Z',
    });
    completedPostExit.status = POST_EXIT_STATUSES.COMPLETED;
    completedPostExit.active = false;
    completedPostExit.candlesByTimeframe.M15 = [candle('2026-05-06T00:15:00.000Z', 100, 101, 99, 100)];

    const records = [{
      _id: 'trade-3',
      status: 'CLOSED',
      symbol: 'XAUUSD',
      type: 'BUY',
      entryPrice: 100,
      exitPrice: 100,
      sl: 90,
      closedAt: '2026-05-06T00:00:00.000Z',
      exitReason: 'BREAKEVEN_SL_HIT',
      postBreakevenCandleCapture: { postExit: completedPostExit },
    }];
    const db = createFakeDb(records);
    const service = new PostBreakevenCandleCaptureService({
      liveTradesDb: db,
      paperTradeLogDb: createFakeDb([]),
      candleService: { getCandles: jest.fn(async () => []) },
    });

    const result = await service.scanAndUpdate({ source: 'live', now: new Date('2026-05-06T02:00:00.000Z') });
    expect(result.updated).toBe(0);
    expect(db.update).not.toHaveBeenCalled();
  });

  test('backfill merge/dedupes candles by normalized timestamp', async () => {
    const postExit = createPendingPostExitCapture({
      trade: {
        symbol: 'XAUUSD',
        type: 'BUY',
        entryPrice: 100,
        exitPrice: 100,
        originalSl: 90,
        closedAt: '2026-05-06T00:00:00.000Z',
      },
      closedAt: '2026-05-06T00:00:00.000Z',
    });
    postExit.candlesByTimeframe.M15 = [candle('2026-05-06T00:15:00.000Z', 100, 101, 99, 100)];

    const records = [{
      _id: 'trade-4',
      status: 'CLOSED',
      symbol: 'XAUUSD',
      type: 'BUY',
      entryPrice: 100,
      exitPrice: 100,
      sl: 90,
      closedAt: '2026-05-06T00:00:00.000Z',
      exitReason: 'BREAKEVEN_SL_HIT',
      postBreakevenCandleCapture: { postExit },
    }];
    const service = new PostBreakevenCandleCaptureService({
      liveTradesDb: createFakeDb(records),
      paperTradeLogDb: createFakeDb([]),
      candleService: {
        getCandles: jest.fn(async (_symbol, timeframe) => (
          timeframe === 'M15'
            ? [
                candle('2026-05-06T00:15:00.000Z', 100, 102, 98, 101),
                candle('2026-05-06T00:30:00.000Z', 101, 104, 100, 103),
              ]
            : []
        )),
      },
    });

    await service.scanAndUpdate({ source: 'live', now: new Date('2026-05-06T01:01:00.000Z') });
    expect(records[0].postBreakevenCandleCapture.postExit.candlesByTimeframe.M15.map((item) => item.time)).toEqual([
      '2026-05-06T00:15:00.000Z',
      '2026-05-06T00:30:00.000Z',
    ]);
  });
});

describe('post-BE candle audit report', () => {
  test('2026-05-11 is excluded from audit main stats by default', () => {
    const report = buildPostBeCandleAuditReportFromTrades({
      paperTrades: [
        {
          _id: 'included',
          status: 'CLOSED',
          symbol: 'XAUUSD',
          strategy: 'Breakout',
          openedAt: new Date('2026-05-10T12:00:00.000Z'),
          postBreakevenCandleCapture: {
            summary: { classification: 'BE_NO_VALUE' },
            candlesByTimeframe: { M1: [candle('2026-05-10T12:01:00.000Z', 100, 101, 99, 100)] },
          },
        },
        {
          _id: 'suspect',
          status: 'CLOSED',
          symbol: 'XAUUSD',
          strategy: 'Breakout',
          openedAt: new Date('2026-05-11T12:00:00.000Z'),
          postBreakevenCandleCapture: {
            summary: { classification: 'BE_TOO_EARLY_CONTINUED' },
            candlesByTimeframe: { M1: [candle('2026-05-11T12:01:00.000Z', 100, 111, 99, 110)] },
          },
        },
      ],
      liveTrades: [],
    });

    expect(report.summary.totalClosedTrades).toBe(1);
    expect(report.summary.excludedSuspectDayTrades).toBe(1);
    expect(report.strategyRecommendations).toHaveLength(1);
    expect(report.strategyRecommendations[0].strategyKey).toBe('paper:Breakout:XAUUSD:unknown');
  });

  test('report uses postExit summary before legacy summary and counts triggeredTrades 0 coverage safely', () => {
    const postExit = {
      status: POST_EXIT_STATUSES.COMPLETED,
      summary: {
        classification: 'BE_TOO_EARLY_CONTINUED',
        favourableAfterExitR: 0.7,
        adverseAfterExitR: -0.1,
        exitProtectionType: EXIT_PROTECTION_TYPES.BREAKEVEN,
      },
      coverage: {
        hasPostExit: true,
        capturedTimeframes: ['M15'],
        missingTimeframes: ['M1', 'M5'],
        validCandleCounts: { M1: 0, M5: 0, M15: 1 },
        coverageComplete: false,
      },
    };
    const report = buildPostBeCandleAuditReportFromTrades({
      paperTrades: [{
        _id: 'post-exit',
        status: 'CLOSED',
        symbol: 'XAUUSD',
        strategy: 'Breakout',
        type: 'BUY',
        entryPrice: 100,
        exitPrice: 100,
        sl: 90,
        openedAt: new Date('2026-05-10T12:00:00.000Z'),
        closedAt: new Date('2026-05-10T13:00:00.000Z'),
        exitReason: 'BREAKEVEN_SL_HIT',
        postBreakevenCandleCapture: {
          summary: { classification: 'BE_NO_VALUE', maxFavourableAfterBeR: 0.1 },
          postExit,
        },
      }],
      liveTrades: [],
    });

    expect(report.summary.beTriggeredTrades).toBe(1);
    expect(report.summary.postBeCapturedTrades).toBe(1);
    expect(report.strategyRecommendations[0].beTooEarlyCount).toBe(1);
    expect(report.strategyRecommendations[0].avgPostBeMaxFavourableR).toBe(0.7);
    expect(report.classifiedTrades.BE_TOO_EARLY_CONTINUED[0].exitProtectionType).toBe(EXIT_PROTECTION_TYPES.BREAKEVEN);
  });
});
