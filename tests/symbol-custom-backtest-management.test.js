const managementService = require('../src/services/symbolCustomBacktestManagementService');
const {
  closeTrade,
  runSymbolCustomBacktestSimulation,
} = require('../src/services/symbolCustomBacktestRunnerService');

const EXIT_PLAN = {
  breakeven: {
    enabled: true,
    triggerAtrMultiple: 1.6,
    includeSpreadCompensation: false,
    extraBufferPips: 0,
  },
  trailing: {
    enabled: true,
    startAtrMultiple: 2.2,
    distanceAtrMultiple: 1.2,
    mode: 'structure',
  },
  partials: [{ atProfitAtr: 1.3, closeFraction: 0.4, label: 'CLEAR_MOVE_PARTIAL' }],
  timeExit: { maxHoldMinutes: 720, reason: 'NAS100_TIME_EXIT' },
  adaptiveEvaluator: null,
};

function bar(time, close, { open = close, high = close + 1, low = close - 1 } = {}) {
  return { time, open, high, low, close, volume: 100 };
}

function position(overrides = {}) {
  return {
    id: 'position-1',
    symbol: 'NAS100',
    side: 'BUY',
    type: 'BUY',
    entryTime: '2026-01-01T00:00:00.000Z',
    openedAt: '2026-01-01T00:00:00.000Z',
    entryIndex: 0,
    entryPrice: 100,
    sl: 90,
    currentSl: 90,
    originalSl: 90,
    tp: 130,
    originalTp: 130,
    quantity: 10,
    originalQuantity: 10,
    plannedRiskAmount: 100,
    realizedPnl: 0,
    atrAtEntry: 10,
    exitPlan: EXIT_PLAN,
    exitPlanSnapshot: EXIT_PLAN,
    structureAnchor: 90,
    initialStructureAnchor: 90,
    protectiveStructureFormed: false,
    requireNewStructureForProtection: false,
    partialsExecutedIndices: [],
    managementEvents: [],
    ...overrides,
  };
}

describe('SymbolCustom backtest management alignment', () => {
  test('native diagnosis rejects sub-minimum partials and off-grid breakeven stops', () => {
    const contract = require('./helpers/brokerValuationFixture')();
    const instrument = require('../src/utils/brokerValuationContract').resolveValuationInstrument(
      { symbol: 'US30', pipSize: 0.01, spread: 0 }, 'US30', { brokerValuationContract: contract }
    );
    const currentBar = bar('2026-01-01T00:05:00Z', 117);
    expect(() => managementService.evaluateSymbolCustomBacktestManagement({
      position: position({ symbol: 'US30', quantity: 0.1, originalQuantity: 0.1 }), currentBar, instrument,
    })).toThrow('PARTIAL_EXECUTION_UNSUPPORTED');
    const exitPlan = { ...EXIT_PLAN, partials: [], trailing: { ...EXIT_PLAN.trailing, enabled: false },
      breakeven: { ...EXIT_PLAN.breakeven, extraBufferPips: 3 } };
    expect(() => managementService.evaluateSymbolCustomBacktestManagement({
      position: position({ symbol: 'US30', exitPlan, exitPlanSnapshot: exitPlan }), currentBar, instrument,
    })).toThrow('OFF_GRID_PROTECTIVE_PRICE');
  });
  test('partial close realizes the configured fraction once', () => {
    const first = managementService.evaluateSymbolCustomBacktestManagement({
      position: position(),
      currentBar: bar('2026-01-01T00:05:00.000Z', 113),
      currentIndex: 1,
      instrument: { spread: 0, pipSize: 0.01 },
      recentCandles: [],
    });
    const managed = position();
    managementService.applyManagementEvaluation(managed, first);
    const duplicate = managementService.evaluateSymbolCustomBacktestManagement({
      position: managed,
      currentBar: bar('2026-01-01T00:10:00.000Z', 113),
      currentIndex: 2,
      instrument: { spread: 0, pipSize: 0.01 },
      recentCandles: [],
    });

    expect(first.balanceDelta).toBeCloseTo(52, 8);
    expect(first.statePatch.quantity).toBeCloseTo(6, 8);
    expect(first.statePatch.realizedPnl).toBeCloseTo(52, 8);
    expect(first.events.filter((event) => event.type === 'PARTIAL_TP')).toHaveLength(1);
    expect(duplicate.balanceDelta).toBe(0);
    expect(duplicate.events.filter((event) => event.type === 'PARTIAL_TP')).toHaveLength(0);
  });

  test('BE protection waits for a newly confirmed post-entry structure', () => {
    const waiting = managementService.evaluateSymbolCustomBacktestManagement({
      position: position({ requireNewStructureForProtection: true }),
      currentBar: bar('2026-01-01T00:15:00.000Z', 116, { high: 117, low: 115 }),
      currentIndex: 3,
      instrument: { spread: 0, pipSize: 0.01 },
      recentCandles: [
        bar('2026-01-01T00:05:00.000Z', 112, { low: 104 }),
        bar('2026-01-01T00:10:00.000Z', 113, { low: 105 }),
        bar('2026-01-01T00:15:00.000Z', 116, { low: 106 }),
      ],
    });
    const ready = managementService.evaluateSymbolCustomBacktestManagement({
      position: position({ requireNewStructureForProtection: true }),
      currentBar: bar('2026-01-01T00:15:00.000Z', 116, { high: 117, low: 105 }),
      currentIndex: 3,
      instrument: { spread: 0, pipSize: 0.01 },
      recentCandles: [
        bar('2026-01-01T00:05:00.000Z', 112, { low: 105 }),
        bar('2026-01-01T00:10:00.000Z', 113, { low: 103 }),
        bar('2026-01-01T00:15:00.000Z', 116, { low: 105 }),
      ],
    });

    expect(waiting.statePatch.sl).toBeUndefined();
    expect(waiting.events.some((event) => event.type === 'BREAKEVEN_SET')).toBe(false);
    expect(ready.statePatch).toEqual(expect.objectContaining({
      protectiveStructureFormed: true,
      structureAnchor: 103,
      sl: 100,
      breakevenActivated: true,
    }));
    expect(ready.events.some((event) => event.type === 'PROTECTIVE_STRUCTURE_CONFIRMED')).toBe(true);
    expect(ready.events.some((event) => event.type === 'BREAKEVEN_SET')).toBe(true);
  });

  test('does not regress an already-confirmed protective structure anchor', () => {
    const structure = managementService.detectNewStructureAnchor(
      position({
        structureAnchor: 110,
        initialStructureAnchor: 90,
        protectiveStructureFormed: true,
      }),
      [
        bar('2026-01-01T00:20:00.000Z', 114, { low: 107 }),
        bar('2026-01-01T00:25:00.000Z', 113, { low: 105 }),
        bar('2026-01-01T00:30:00.000Z', 116, { low: 108 }),
      ]
    );

    expect(structure).toBeNull();
  });
  test('trailing starts only after both clear profit and a better structure', () => {
    const result = managementService.evaluateSymbolCustomBacktestManagement({
      position: position({ requireNewStructureForProtection: true }),
      currentBar: bar('2026-01-01T00:15:00.000Z', 123, { high: 124, low: 116 }),
      currentIndex: 3,
      instrument: { spread: 0, pipSize: 0.01 },
      recentCandles: [
        bar('2026-01-01T00:05:00.000Z', 119, { low: 115 }),
        bar('2026-01-01T00:10:00.000Z', 118, { low: 113 }),
        bar('2026-01-01T00:15:00.000Z', 123, { low: 116 }),
      ],
    });

    expect(result.statePatch).toEqual(expect.objectContaining({
      structureAnchor: 113,
      sl: 101,
      trailingActivated: true,
      breakevenActivated: true,
    }));
    expect(result.events.some((event) => event.type === 'TRAILING_UPDATED')).toBe(true);
  });

  test('closeTrade reports total P/L while settlement excludes already-realized partial P/L', () => {
    const trade = closeTrade(
      position({ quantity: 6, realizedPnl: 52, partialsExecutedIndices: [0] }),
      bar('2026-01-01T01:00:00.000Z', 105),
      12,
      105,
      'TEST_EXIT',
      { spread: 0, slippage: 0, commissionPerTrade: 0 }
    );

    expect(trade.partialRealizedPnl).toBeCloseTo(52, 8);
    expect(trade.settlementPnl).toBeCloseTo(30, 8);
    expect(trade.pnl).toBeCloseTo(82, 8);
    expect(trade.rMultiple).toBeCloseTo(0.82, 8);
  });

  test('runner applies partial then BE without double-counting balance', async () => {
    const candles = [
      bar('2026-01-01T00:00:00.000Z', 100, { high: 101, low: 99 }),
      bar('2026-01-01T00:05:00.000Z', 114, { open: 100, high: 115, low: 101 }),
      bar('2026-01-01T00:10:00.000Z', 116, { high: 117, low: 113 }),
      bar('2026-01-01T00:15:00.000Z', 101, { high: 116, low: 99 }),
      bar('2026-01-01T00:20:00.000Z', 101, { high: 102, low: 99 }),
    ];
    const logic = {
      analyze(context) {
        if (context.currentIndex !== 0) return { signal: 'NONE' };
        return {
          signal: 'BUY',
          confidence: 1,
          sl: 90,
          tp: 130,
          indicatorsSnapshot: { atr: 10 },
          effectiveExitPlan: EXIT_PLAN,
          requireNewStructureForProtection: false,
          metadata: { atr: 10, module: 'TEST_MANAGEMENT' },
        };
      },
    };
    const simulation = await runSymbolCustomBacktestSimulation({
      symbolCustom: {
        _id: 'test-management',
        symbol: 'NAS100',
        symbolCustomName: 'TEST_MANAGEMENT',
        riskConfig: { maxRiskPerTradePct: 1 },
        parameters: {},
      },
      logic,
      logicName: 'TEST_MANAGEMENT',
      candles: { setup: [], entry: candles, higher: [] },
      parameters: {},
      costModel: { spread: 0, slippage: 0, commissionPerTrade: 0 },
      initialBalance: 10000,
      options: {},
    });

    expect(simulation.trades).toHaveLength(1);
    expect(simulation.trades[0].exitReason).toBe('BREAKEVEN_SL_HIT');
    expect(simulation.trades[0].pnl).toBeCloseTo(56, 8);
    expect(simulation.trades[0].partialRealizedPnl).toBeCloseTo(56, 8);
    expect(simulation.trades[0].settlementPnl).toBeCloseTo(0, 8);
    expect(simulation.finalBalance).toBeCloseTo(10056, 8);
    expect(simulation.trades[0].managementEvents.map((event) => event.type)).toEqual(
      expect.arrayContaining(['PARTIAL_TP', 'BREAKEVEN_SET'])
    );
  });

  test('runner executes a time exit at the exact threshold bar open before that bar barriers', async () => {
    const exactTimeExitPlan = {
      ...EXIT_PLAN,
      breakeven: { ...EXIT_PLAN.breakeven, enabled: false },
      trailing: { ...EXIT_PLAN.trailing, enabled: false },
      partials: [],
      timeExit: { maxHoldMinutes: 60, reason: 'TEST_60M_TIME_EXIT' },
    };
    const candles = Array.from({ length: 14 }, (_, index) => bar(
      new Date(Date.UTC(2026, 0, 1, 0, index * 5)).toISOString(),
      100,
      { open: 100, high: 101, low: 99 }
    ));
    candles[13] = bar('2026-01-01T01:05:00.000Z', 85, {
      open: 103,
      high: 104,
      low: 80,
    });
    const logic = {
      analyze(context) {
        if (context.currentIndex !== 0) return { signal: 'NONE' };
        return {
          signal: 'BUY',
          confidence: 1,
          sl: 90,
          tp: 130,
          indicatorsSnapshot: { atr: 10 },
          effectiveExitPlan: exactTimeExitPlan,
          metadata: { atr: 10, module: 'TEST_EXACT_TIME_EXIT' },
        };
      },
    };

    const simulation = await runSymbolCustomBacktestSimulation({
      symbolCustom: {
        _id: 'test-exact-time-exit',
        symbol: 'NAS100',
        symbolCustomName: 'TEST_EXACT_TIME_EXIT',
        riskConfig: { maxRiskPerTradePct: 1 },
        parameters: {},
      },
      logic,
      logicName: 'TEST_EXACT_TIME_EXIT',
      candles: { setup: [], entry: candles, higher: [] },
      parameters: {},
      costModel: { spread: 0, slippage: 0, commissionPerTrade: 0 },
      initialBalance: 10000,
      options: {},
    });

    expect(simulation.trades).toHaveLength(1);
    expect(simulation.trades[0]).toEqual(expect.objectContaining({
      exitIndex: 13,
      exitTime: '2026-01-01T01:05:00.000Z',
      exitPrice: 103,
      exitReason: 'TEST_60M_TIME_EXIT',
    }));
  });
});
