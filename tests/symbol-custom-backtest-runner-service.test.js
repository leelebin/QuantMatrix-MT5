const runner = require('../src/services/symbolCustomBacktestRunnerService');
const UsdjpyJpyMacroReversalV1 = require('../src/symbolCustom/logics/UsdjpyJpyMacroReversalV1');

function bar(index, overrides = {}) {
  return {
    time: `2026-01-01T00:0${index}:00.000Z`,
    open: 100,
    high: 101,
    low: 99,
    close: 100,
    ...overrides,
  };
}

function buildSymbolCustom(overrides = {}) {
  return {
    _id: 'sc-runner',
    symbol: 'MOCK',
    symbolCustomName: 'MOCK_SYMBOL_CUSTOM',
    logicName: 'MOCK_SYMBOL_CUSTOM',
    timeframes: { setupTimeframe: '15m', entryTimeframe: '5m', higherTimeframe: '1h' },
    parameters: {},
    riskConfig: { maxRiskPerTradePct: 1 },
    sessionFilter: {},
    newsFilter: {},
    beConfig: {},
    entryConfig: {},
    exitConfig: {},
    ...overrides,
  };
}

async function runWithLogic(logic, entryCandles, options = {}) {
  return runner.runSymbolCustomBacktestSimulation({
    symbolCustom: buildSymbolCustom(options.symbolCustom || {}),
    logic,
    logicName: 'MOCK_SYMBOL_CUSTOM',
    candles: {
      setup: entryCandles,
      entry: entryCandles,
      higher: entryCandles,
    },
    parameters: options.parameters || {},
    costModel: options.costModel || {},
    initialBalance: options.initialBalance || 1000,
    options: options.options || {},
  });
}

function usdjpyReversalCandles({ direction = 'down', count = 48, startHourUtc = 22 } = {}) {
  const candles = [];
  let previousClose = direction === 'down' ? 150 : 140;

  for (let index = 0; index < count; index += 1) {
    const time = new Date(Date.UTC(2026, 0, 1, startHourUtc, index * 5)).toISOString();
    const delta = direction === 'down' ? -0.16 : 0.16;
    const close = previousClose + delta;
    candles.push({
      time,
      open: previousClose,
      high: Math.max(previousClose, close) + 0.08,
      low: Math.min(previousClose, close) - 0.08,
      close,
      volume: 100 + index,
    });
    previousClose = close;
  }

  const last = candles[candles.length - 1];
  candles[candles.length - 1] = direction === 'down'
    ? {
      ...last,
      open: last.close - 0.08,
      low: last.close - 0.2,
      high: last.close + 0.08,
      close: last.close,
    }
    : {
      ...last,
      open: last.close + 0.08,
      low: last.close - 0.08,
      high: last.close + 0.2,
      close: last.close,
    };

  return candles;
}

describe('symbolCustomBacktestRunnerService', () => {
  test('stops at a cooperative cancellation checkpoint', async () => {
    const controller = new AbortController();
    const candles = Array.from({ length: 100 }, (_, index) => ({
      time: new Date(Date.UTC(2026, 0, 1, 0, index * 5)).toISOString(),
      open: 100,
      high: 101,
      low: 99,
      close: 100,
    }));
    const logic = {
      analyze: jest.fn(async (context) => {
        if (context.currentIndex === 10) controller.abort('operator stop');
        return { signal: 'NONE' };
      }),
    };

    await expect(runWithLogic(logic, candles, {
      options: { abortSignal: controller.signal },
    })).rejects.toEqual(expect.objectContaining({
      code: 'SYMBOL_CUSTOM_BACKTEST_CANCELLED',
      cancelled: true,
    }));
    expect(logic.analyze).toHaveBeenCalledTimes(11);
  });

  test('historical runner enables a selected draft without changing its runtime record', async () => {
    const persistedParameters = { enabled: false, threshold: 7 };
    const logic = {
      analyze: jest.fn(async (context) => (context.currentIndex === 0 && context.parameters.enabled
        ? { signal: 'BUY', confidence: 0.8, sl: 95, tp: 110, reason: 'backtest draft' }
        : { signal: 'NONE', reasonCode: 'STRATEGY_DISABLED' })),
    };

    const result = await runWithLogic(logic, [
      bar(0, { close: 100 }),
      bar(1, { high: 110, low: 99, close: 109 }),
    ], { parameters: persistedParameters });

    expect(result.trades).toHaveLength(1);
    expect(result.parametersUsed).toEqual({ enabled: true, threshold: 7 });
    expect(persistedParameters.enabled).toBe(false);
  });

  test('zero-trade summary explains why NONE signals were produced', async () => {
    const logic = {
      analyze: jest.fn(async (context) => (context.currentIndex === 0
        ? { signal: 'NONE', status: 'NO_SETUP', reason: 'Waiting for 20 completed candles' }
        : { signal: 'NONE', reasonCode: 'OUTSIDE_SESSION', reason: 'Outside London session' })),
    };

    const result = await runWithLogic(logic, [bar(0), bar(1), bar(2)]);

    expect(result.trades).toHaveLength(0);
    expect(result.summary.noSignalReasonCounts).toEqual({
      NO_SETUP: 1,
      OUTSIDE_SESSION: 2,
    });
    expect(result.summary.noSignalReasonSamples).toEqual({
      NO_SETUP: ['Waiting for 20 completed candles'],
      OUTSIDE_SESSION: ['Outside London session'],
    });
  });

  test('BUY signal without confidence is rejected by execution score gate', async () => {
    const logic = {
      analyze: jest.fn(async (context) => (context.currentIndex === 0
        ? { signal: 'BUY', sl: 95, tp: 110, reason: 'mock buy without confidence' }
        : { signal: 'NONE' })),
    };

    const result = await runWithLogic(logic, [
      bar(0, { close: 100 }),
      bar(1, { high: 110, low: 99, close: 109 }),
    ]);

    expect(result.trades).toHaveLength(0);
    expect(result.summary).toEqual(expect.objectContaining({
      rawSignals: 1,
      openedSignals: 0,
      rejectedSignals: 1,
      warnings: expect.arrayContaining([
        expect.objectContaining({ reasonCode: runner.ZERO_COST_BACKTEST_WARNING }),
      ]),
    }));
    expect(result.summary.rejectedSignalDetails[0]).toEqual(expect.objectContaining({
      reasonCode: runner.EXECUTION_SCORE_TOO_LOW,
      reasonText: 'Execution score too low: 0.00 < 0.60',
      executionScore: 0,
      minExecutionScore: 0.6,
      signal: 'BUY',
    }));
  });

  test('read-only parity mode exports raw actionable receipts even when a child execution gate rejects', async () => {
    const logic = {
      analyze: jest.fn(async (context) => (context.currentIndex === 0
        ? {
          signal: 'BUY',
          sl: 95,
          tp: 110,
          reason: 'raw parity signal',
          reasonCode: 'RAW_RULE_MATCH',
          entryCandleTime: bar(0).time,
          metadata: { entryCandleTime: bar(0).time, targetBucketRule: 'rule-a' },
        }
        : { signal: 'NONE' })),
    };

    const result = await runWithLogic(logic, [bar(0), bar(1)], {
      parameters: { threshold: 7 },
      options: {
        executionMode: runner.EXECUTION_MODE_LIVE_PARITY,
        collectSignalReceipts: true,
        signalReceiptScope: 'live',
      },
    });

    expect(result.trades).toHaveLength(0);
    expect(result.signalReceipts).toEqual([
      expect.objectContaining({
        source: 'symbolCustom',
        scope: 'live',
        symbol: 'MOCK',
        strategy: 'MOCK_SYMBOL_CUSTOM',
        signal: 'BUY',
        reason: 'raw parity signal',
        reasonCode: 'RAW_RULE_MATCH',
        entryCandleTime: bar(0).time,
        parameters: { threshold: 7, enabled: true },
        executionDisposition: 'rejected',
        executionReasonCode: runner.EXECUTION_SCORE_TOO_LOW,
      }),
    ]);
  });

  test('BUY signal with sufficient confidence passes execution score gate', async () => {
    const logic = {
      analyze: jest.fn(async (context) => (context.currentIndex === 0
        ? { signal: 'BUY', confidence: 0.75, sl: 95, tp: 110, reason: 'mock buy with confidence' }
        : { signal: 'NONE' })),
    };

    const result = await runWithLogic(logic, [
      bar(0, { close: 100 }),
      bar(1, { high: 110, low: 99, close: 109 }),
    ]);

    expect(result.trades).toHaveLength(1);
    expect(result.summary).toEqual(expect.objectContaining({
      rawSignals: 1,
      openedSignals: 1,
      rejectedSignals: 0,
    }));
    expect(result.trades[0]).toEqual(expect.objectContaining({
      confidence: 0.75,
      executionScore: 0.75,
      executionPolicy: expect.objectContaining({ minExecutionScore: 0.6 }),
    }));
  });

  test('parity receipts retain raw signals rejected because a position is already open', async () => {
    const logic = {
      analyze: jest.fn(async (context) => ([0, 1].includes(context.currentIndex)
        ? { signal: 'BUY', confidence: 0.8, sl: 95, tp: 110, reason: 'repeat while open' }
        : { signal: 'NONE' })),
    };
    const candles = [
      bar(0, { open: 100, high: 101, low: 99, close: 100 }),
      bar(1, { open: 100, high: 101, low: 99, close: 100 }),
      bar(2, { open: 100, high: 101, low: 99, close: 100 }),
    ];

    const result = await runWithLogic(logic, candles, {
      options: {
        executionMode: runner.EXECUTION_MODE_LIVE_PARITY,
        collectSignalReceipts: true,
        signalReceiptScope: 'live',
      },
    });

    expect(result.signalReceipts).toEqual([
      expect.objectContaining({
        entryCandleTime: candles[0].time,
        executionDisposition: 'accepted',
      }),
      expect.objectContaining({
        entryCandleTime: candles[1].time,
        executionDisposition: 'rejected',
        executionReasonCode: runner.SYMBOL_CUSTOM_LIVE_OPEN_POSITION_EXISTS,
      }),
    ]);
  });

  test('US30 records its spread-point contract and uses historical spread points', async () => {
    const logic = {
      analyze: jest.fn(async (context) => (context.currentIndex === 0
        ? { signal: 'BUY', confidence: 0.8, sl: 95, tp: 110, reason: 'US30 spread contract' }
        : { signal: 'NONE' })),
    };

    const result = await runWithLogic(logic, [
      bar(0, { close: 100, spread: 20 }),
      bar(1, { open: 100, high: 110, low: 99, close: 109, spread: 20 }),
    ], {
      symbolCustom: {
        symbol: 'US30',
        symbolCustomName: 'US30_PROBABILITY_RANGE_SCALPER_V1',
      },
      options: { strategyDailyStop: { enabled: false } },
    });

    expect(result.trades).toHaveLength(1);
    expect(result.trades[0].executionCost).toEqual(expect.objectContaining({
      spreadPrice: 0.2,
      spreadSource: 'historical_spread_points',
    }));
    expect(result.trades[0].exitExecution).toEqual(expect.objectContaining({
      spreadPrice: 0.2,
      spreadSource: 'historical_spread_points',
      historicalPriceBasis: 'bid',
      quoteSide: 'BID',
      barrier: 'tp',
    }));
    expect(result.executionContract.historicalPriceBasis).toBe('bid');
    expect(result.executionContract.instrument).toEqual(expect.objectContaining({
      symbol: 'US30',
      point: 0.01,
      pipSize: 0.01,
    }));
    expect(result.summary.warnings).toEqual(expect.arrayContaining([
      expect.objectContaining({ reasonCode: runner.HISTORICAL_SPREAD_ONLY_COST_WARNING }),
    ]));
  });

  test('marks a US30 SELL position to the ask on bid-based historical candles', () => {
    const unrealized = runner.calculateUnrealizedPnl({
      symbol: 'US30',
      side: 'SELL',
      entryPrice: 100,
      quantity: 1,
    }, {
      close: 99,
      spread: 20,
    }, {});

    expect(unrealized).toBeCloseTo(0.8, 8);
  });

  test('duplicate entry window applies a backtest-safe execution score penalty', async () => {
    const logic = {
      analyze: jest.fn(async (context) => {
        if (context.currentIndex === 0 || context.currentIndex === 2) {
          return { signal: 'BUY', confidence: 0.7, sl: 95, tp: 110, reason: 'duplicate probe' };
        }
        return { signal: 'NONE' };
      }),
    };

    const result = await runWithLogic(logic, [
      bar(0, { close: 100 }),
      bar(1, { high: 110, low: 99, close: 110 }),
      bar(2, { close: 100 }),
      bar(3, { high: 110, low: 99, close: 110 }),
    ], {
      options: {
        executionPolicy: {
          duplicateEntryWindowBars: 3,
        },
      },
    });

    expect(result.trades).toHaveLength(1);
    expect(result.summary).toEqual(expect.objectContaining({
      rawSignals: 2,
      openedSignals: 1,
      rejectedSignals: 1,
    }));
    expect(result.summary.rejectedSignalDetails[0]).toEqual(expect.objectContaining({
      reasonCode: runner.EXECUTION_SCORE_TOO_LOW,
      executionScore: 0.55,
      executionScoreDetails: expect.objectContaining({
        rawConfidence: 0.7,
        duplicatePenalty: 0.15,
      }),
      duplicateReference: expect.objectContaining({
        side: 'BUY',
        entryIndex: 1,
        exitIndex: 1,
      }),
    }));
  });

  test('mock BUY hits TP and creates profitable trade', async () => {
    const logic = {
      analyze: jest.fn(async (context) => (context.currentIndex === 0
        ? { signal: 'BUY', confidence: 0.8, sl: 95, tp: 110, reason: 'mock buy' }
        : { signal: 'NONE' })),
    };

    const result = await runWithLogic(logic, [
      bar(0, { close: 100 }),
      bar(1, { high: 110, low: 99, close: 109 }),
    ]);

    expect(result.status).toBe('completed');
    expect(result.trades).toHaveLength(1);
    expect(result.trades[0]).toEqual(expect.objectContaining({
      side: 'BUY',
      exitReason: 'TP_HIT',
      pnl: expect.any(Number),
      positionSizingMode: 'RISK_BASED',
    }));
    expect(result.trades[0].pnl).toBeGreaterThan(0);
    expect(result.summary.trades).toBe(1);
    expect(result.summary.netPnl).toBeGreaterThan(0);
  });

  test('XAUUSD SymbolCustom backtest applies broker min lot when theoretical size is below 0.01', async () => {
    const logic = {
      analyze: jest.fn(async (context) => (context.currentIndex === 0
        ? {
          signal: 'BUY',
          confidence: 0.8,
          sl: 1990,
          tp: 2015,
          reason: 'xau min lot probe',
        }
        : { signal: 'NONE' })),
    };

    const result = await runWithLogic(logic, [
      bar(0, { open: 2000, high: 2001, low: 1999, close: 2000 }),
      bar(1, { open: 2000, high: 2015, low: 1999, close: 2015 }),
    ], {
      symbolCustom: {
        symbol: 'XAUUSD',
        symbolCustomName: 'XAUUSD_VOLUME_PROFILE_STRATEGY_V1',
        logicName: 'XAUUSD_VOLUME_PROFILE_STRATEGY_V1',
        riskConfig: { maxRiskPerTradePct: 1 },
      },
      initialBalance: 500,
    });

    expect(result.trades).toHaveLength(1);
    expect(result.trades[0]).toEqual(expect.objectContaining({
      symbol: 'XAUUSD',
      side: 'BUY',
      exitReason: 'TP_HIT',
      positionSizingMode: 'BROKER_LOT_RISK_BASED',
      lotSize: 0.01,
      quantity: 0.01,
      minLot: 0.01,
      lotStep: 0.01,
      aggressiveMinLotApplied: true,
      requestedRiskAmount: 5,
      plannedRiskAmount: 10,
      pnl: 15,
    }));
    expect(result.trades[0].theoreticalLotSize).toBeCloseTo(0.005, 8);
    expect(result.trades[0].rMultiple).toBeCloseTo(1.5, 8);
  });

  test('mock BUY hits SL and records loss', async () => {
    const logic = {
      analyze: jest.fn(async (context) => (context.currentIndex === 0
        ? { signal: 'BUY', confidence: 0.8, sl: 95, tp: 110, reason: 'mock buy' }
        : { signal: 'NONE' })),
    };

    const result = await runWithLogic(logic, [
      bar(0, { close: 100 }),
      bar(1, { high: 101, low: 95, close: 96 }),
    ]);

    expect(result.trades).toHaveLength(1);
    expect(result.trades[0].exitReason).toBe('INITIAL_SL_HIT');
    expect(result.trades[0].pnl).toBeLessThan(0);
    expect(result.summary.netPnl).toBeLessThan(0);
  });

  test('mock SELL hits TP and creates profitable trade', async () => {
    const logic = {
      analyze: jest.fn(async (context) => (context.currentIndex === 0
        ? { signal: 'SELL', confidence: 0.8, sl: 105, tp: 90, reason: 'mock sell' }
        : { signal: 'NONE' })),
    };

    const result = await runWithLogic(logic, [
      bar(0, { close: 100 }),
      bar(1, { high: 101, low: 90, close: 91 }),
    ]);

    expect(result.trades).toHaveLength(1);
    expect(result.trades[0]).toEqual(expect.objectContaining({
      side: 'SELL',
      exitReason: 'TP_HIT',
    }));
    expect(result.trades[0].pnl).toBeGreaterThan(0);
  });

  test('same bar SL/TP ambiguity uses SL-first conservative rule', async () => {
    const logic = {
      analyze: jest.fn(async (context) => (context.currentIndex === 0
        ? { signal: 'BUY', confidence: 0.8, sl: 95, tp: 110, reason: 'ambiguous setup' }
        : { signal: 'NONE' })),
    };

    const result = await runWithLogic(logic, [
      bar(0, { close: 100 }),
      bar(1, { high: 111, low: 94, close: 106 }),
    ]);

    expect(result.trades).toHaveLength(1);
    expect(result.trades[0]).toEqual(expect.objectContaining({
      exitReason: 'INITIAL_SL_HIT',
      barrierAmbiguous: true,
    }));
    expect(result.trades[0].pnl).toBeLessThan(0);
  });

  test('CLOSE signal exits at the next candle open', async () => {
    const logic = {
      analyze: jest.fn(async (context) => {
        if (context.currentIndex === 0) return { signal: 'BUY', confidence: 0.8, sl: 95, tp: 110, reason: 'open' };
        if (context.currentIndex === 1) return { signal: 'CLOSE', reason: 'custom close' };
        return { signal: 'NONE' };
      }),
    };

    const result = await runWithLogic(logic, [
      bar(0, { close: 100 }),
      bar(1, { high: 104, low: 99, close: 104 }),
      bar(2, { open: 103, high: 104, low: 102, close: 103 }),
    ]);

    expect(result.trades).toHaveLength(1);
    expect(result.trades[0].exitReason).toBe('MANUAL_CLOSE');
    expect(result.trades[0].exitReasonDetail).toBe('CUSTOM_CLOSE');
    expect(result.trades[0].exitPrice).toBe(103);
  });

  test('open position is closed at end of backtest', async () => {
    const logic = {
      analyze: jest.fn(async (context) => (context.currentIndex === 0
        ? { signal: 'BUY', confidence: 0.8, sl: 95, tp: 110, reason: 'hold to end' }
        : { signal: 'NONE' })),
    };

    const result = await runWithLogic(logic, [
      bar(0, { close: 100 }),
      bar(1, { high: 104, low: 99, close: 104 }),
    ]);

    expect(result.trades).toHaveLength(1);
    expect(result.trades[0].exitReason).toBe('END_OF_DATA');
    expect(result.trades[0].exitPrice).toBe(104);
  });

  test('equity curve and context mark open SymbolCustom positions to market', async () => {
    const observed = [];
    const logic = {
      analyze: jest.fn(async (context) => {
        observed.push({
          currentIndex: context.currentIndex,
          balance: context.balance,
          equity: context.equity,
          unrealizedPnl: context.unrealizedPnl,
        });
        return context.currentIndex === 0
          ? { signal: 'BUY', confidence: 0.8, sl: 95, tp: 110, reason: 'hold floating profit' }
          : { signal: 'NONE' };
      }),
    };

    const result = await runWithLogic(logic, [
      bar(0, { close: 100 }),
      bar(1, { high: 104, low: 99, close: 103 }),
      bar(2, { high: 104, low: 99, close: 102 }),
    ]);

    const floatingPoint = result.equityCurve.find((point) => point.time === bar(1).time);
    expect(floatingPoint).toEqual(expect.objectContaining({
      balance: 1000,
      equity: 1006,
      openPosition: expect.objectContaining({
        markPrice: 103,
        unrealizedPnl: 6,
      }),
    }));
    const floatingContext = observed.find((context) => context.currentIndex === 1);
    expect(floatingContext).toEqual(expect.objectContaining({
      balance: 1000,
      equity: 1006,
      unrealizedPnl: 6,
    }));
  });

  test('summary metrics include profitFactor, winRate, avgR, drawdown, and max loss', async () => {
    const logic = {
      analyze: jest.fn(async (context) => {
        if (context.currentIndex === 0) return { signal: 'BUY', confidence: 0.8, sl: 95, tp: 110, reason: 'winner' };
        if (context.currentIndex === 2) return { signal: 'BUY', confidence: 0.8, sl: 95, tp: 110, reason: 'loser' };
        return { signal: 'NONE' };
      }),
    };

    const result = await runWithLogic(logic, [
      bar(0, { close: 100 }),
      bar(1, { high: 110, low: 99, close: 110 }),
      bar(2, { close: 100 }),
      bar(3, { high: 101, low: 95, close: 95 }),
    ]);

    expect(result.summary).toEqual(expect.objectContaining({
      trades: 2,
      wins: 1,
      losses: 1,
      profitFactor: expect.any(Number),
      winRate: 0.5,
      avgR: expect.any(Number),
      maxDrawdown: expect.any(Number),
      maxSingleLoss: expect.any(Number),
      rejectedSignals: 0,
    }));
    expect(result.summary.profitFactor).toBeGreaterThan(0);
    expect(result.summary.maxSingleLoss).toBeLessThan(0);
  });

  test('logic context includes closedTrades, currentUtcHour, todayClosedTrades, and barsSinceLastExit', async () => {
    const observed = [];
    const logic = {
      analyze: jest.fn(async (context) => {
        observed.push(context);
        if (context.currentIndex === 0) return { signal: 'BUY', confidence: 0.8, sl: 95, tp: 110, reason: 'open' };
        return { signal: 'NONE' };
      }),
    };

    await runWithLogic(logic, [
      bar(0, { close: 100 }),
      bar(1, { high: 110, low: 99, close: 110 }),
      bar(2, { high: 111, low: 109, close: 110 }),
    ]);

    expect(observed[0]).toEqual(expect.objectContaining({
      lastClosedTrade: null,
      barsSinceLastExit: null,
    }));
    const afterExitContext = observed.find((context) => context.currentIndex === 2);
    expect(afterExitContext).toEqual(expect.objectContaining({
      currentUtcHour: 0,
      barsSinceLastExit: 1,
    }));
    expect(afterExitContext.closedTrades).toHaveLength(1);
    expect(afterExitContext.todayClosedTrades).toHaveLength(1);
    expect(afterExitContext.todayTrades).toHaveLength(1);
    expect(afterExitContext.lastClosedTrade).toEqual(expect.objectContaining({
      exitReason: 'TP_HIT',
      exitIndex: 1,
    }));
  });

  test('optimized candle context excludes higher-role bars that are still forming', async () => {
    const observedLengths = [];
    const logic = {
      analyze: jest.fn(async (context) => {
        observedLengths.push({
          index: context.currentIndex,
          setup: context.candles.setup.length,
          entry: context.candles.entry.length,
          higher: context.candles.higher.length,
        });
        return { signal: 'NONE' };
      }),
    };

    await runWithLogic(logic, [
      bar(0, { close: 100 }),
      bar(1, { close: 101 }),
      bar(2, { close: 102 }),
    ]);

    expect(observedLengths).toEqual([
      { index: 0, setup: 0, entry: 1, higher: 0 },
      { index: 1, setup: 0, entry: 2, higher: 0 },
      { index: 2, setup: 0, entry: 3, higher: 0 },
    ]);
  });

  test('trade records include entryIndex, exitIndex, entryHourUtc, and entryDateUtc', async () => {
    const logic = {
      analyze: jest.fn(async (context) => (context.currentIndex === 0
        ? { signal: 'BUY', confidence: 0.8, sl: 95, tp: 110, reason: 'indexed trade' }
        : { signal: 'NONE' })),
    };

    const result = await runWithLogic(logic, [
      bar(0, { close: 100 }),
      bar(1, { high: 110, low: 99, close: 110 }),
    ]);

    expect(result.trades[0]).toEqual(expect.objectContaining({
      entryIndex: 1,
      exitIndex: 1,
      entryHourUtc: 0,
      entryDateUtc: '2026-01-01',
    }));
  });

  test('USDJPY combined conservative raw signal passes execution gate with calculated confidence', async () => {
    const logic = new UsdjpyJpyMacroReversalV1();
    const candles = usdjpyReversalCandles({ direction: 'down', startHourUtc: 22 });
    const signalBar = candles[candles.length - 1];
    candles.push({
      ...signalBar,
      time: new Date(new Date(signalBar.time).getTime() + 5 * 60 * 1000).toISOString(),
      open: signalBar.close,
      high: signalBar.close + 0.08,
      low: signalBar.close - 0.08,
      close: signalBar.close,
    });

    const result = await runWithLogic(logic, candles, {
      symbolCustom: {
        symbol: 'USDJPY',
        symbolCustomName: 'USDJPY_JPY_MACRO_REVERSAL_V1',
        logicName: 'USDJPY_JPY_MACRO_REVERSAL_V1',
        riskConfig: { maxRiskPerTradePct: 1 },
      },
      initialBalance: 500,
      parameters: {
        allowedUtcHours: '23,0,1,7,8,9,10',
        cooldownBarsAfterAnyExit: 6,
        cooldownBarsAfterSL: 18,
        maxDailyLosses: 3,
        maxDailyTrades: 6,
        enableBuy: true,
        enableSell: true,
      },
    });

    expect(result.summary.rawSignals).toBeGreaterThan(0);
    expect(result.summary.openedSignals).toBeGreaterThan(0);
    expect(result.summary.rejectedSignals).toBe(0);
    expect(result.trades[0]).toEqual(expect.objectContaining({
      symbolCustomName: 'USDJPY_JPY_MACRO_REVERSAL_V1',
      side: 'BUY',
      confidence: expect.any(Number),
      executionScore: expect.any(Number),
    }));
    expect(result.trades[0].confidence).toBeGreaterThanOrEqual(0.6);
    expect(result.trades[0].executionScore).toBeGreaterThanOrEqual(0.6);
  });

  test('live-parity mode evaluates and blocks a signal on the barrier-exit candle', async () => {
    const candles = Array.from({ length: 3 }, (_, index) => ({
      time: new Date(Date.UTC(2026, 6, 29, 23, 55 + (index * 5))).toISOString(),
      open: 100,
      high: index === 1 ? 106 : 101,
      low: 99,
      close: 100,
    }));
    const logic = {
      analyze: jest.fn(async (context) => (
        context.currentIndex === 0 || context.currentIndex === 1
          ? { signal: 'BUY', confidence: 0.8, sl: 95, tp: 105, reason: 'exit-candle probe' }
          : { signal: 'NONE' }
      )),
    };

    const result = await runWithLogic(logic, candles, {
      parameters: { cooldownBarsAfterAnyExit: 1 },
      options: {
        executionMode: runner.EXECUTION_MODE_LIVE_PARITY,
        executionPolicy: { cooldownBarsAfterLoss: 0, duplicateEntryWindowBars: 0 },
        collectSignalReceipts: true,
        signalReceiptScope: 'live',
        signalReceiptStartTime: candles[1].time,
        signalReceiptEndTime: new Date(new Date(candles[1].time).getTime() + 5 * 60 * 1000).toISOString(),
      },
    });

    expect(result.trades).toHaveLength(1);
    expect(result.summary).toEqual(expect.objectContaining({
      rawSignals: 2,
      openedSignals: 1,
      rejectedSignals: 1,
    }));
    expect(result.summary.rejectedSignalDetails[0]).toEqual(expect.objectContaining({
      reasonCode: 'COOLDOWN_AFTER_ANY_EXIT',
      index: 1,
    }));
    expect(result.signalReceipts).toEqual([
      expect.objectContaining({
        entryCandleTime: candles[1].time,
        executionDisposition: 'rejected',
        executionReasonCode: 'COOLDOWN_AFTER_ANY_EXIT',
      }),
    ]);
    expect(result.executionContract.mode).toBe(runner.EXECUTION_MODE_LIVE_PARITY);
  });

  test('live-parity mode blocks new entries after two same-day losses', async () => {
    const candles = Array.from({ length: 6 }, (_, index) => ({
      time: new Date(Date.UTC(2026, 6, 30, 10, index * 5)).toISOString(),
      open: 100,
      high: 101,
      low: index === 1 || index === 3 ? 94 : 99,
      close: 100,
    }));
    const logic = {
      analyze: jest.fn(async (context) => (
        [0, 2, 4].includes(context.currentIndex)
          ? { signal: 'BUY', confidence: 0.8, sl: 95, tp: 105, reason: 'daily-stop probe' }
          : { signal: 'NONE' }
      )),
    };

    const result = await runWithLogic(logic, candles, {
      parameters: { cooldownBarsAfterAnyExit: 0 },
      options: {
        executionMode: runner.EXECUTION_MODE_LIVE_PARITY,
        executionPolicy: { cooldownBarsAfterLoss: 0, duplicateEntryWindowBars: 0 },
        strategyDailyStop: {
          enabled: true,
          consecutiveLossesToStop: 2,
          countBreakEvenAsLoss: false,
          countSmallLossAsLoss: false,
          smallLossThresholdR: -0.3,
          breakevenEpsilonR: 0.05,
          resetTimezone: 'UTC',
          resetHour: 0,
          resetMinute: 0,
        },
      },
    });

    expect(result.trades).toHaveLength(2);
    expect(result.summary.rejectedSignalDetails).toEqual(expect.arrayContaining([
      expect.objectContaining({ reasonCode: 'STRATEGY_DAILY_STOP_ACTIVE', index: 4 }),
    ]));
    expect(result.executionContract.dailyStopSummary).toEqual(expect.objectContaining({
      triggeredStops: 1,
      stoppedTradingDays: 1,
    }));
  });
});
