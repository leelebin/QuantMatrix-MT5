const trailingStopService = require('../src/services/trailingStopService');
const { buildManagedPositionState } = require('../src/utils/positionExitState');

function buildExitPlan(overrides = {}) {
  return {
    breakeven: {
      enabled: false,
      triggerAtrMultiple: 0.8,
      includeSpreadCompensation: false,
      extraBufferPips: 0,
    },
    trailing: {
      enabled: false,
      startAtrMultiple: 1.5,
      distanceAtrMultiple: 1.0,
      mode: 'atr',
    },
    partials: [],
    timeExit: null,
    adaptiveEvaluator: null,
    ...overrides,
  };
}

describe('trailingStopService.processPositions partial management', () => {
  test('persists the configured SymbolCustom structure-protection gate at entry', () => {
    const state = buildManagedPositionState({
      signal: {
        sl: 90,
        tp: 150,
        metadata: {
          structureAnchor: 94,
          requireNewStructureForProtection: true,
        },
      },
      lotSize: 0.1,
      entryPrice: 100,
      exitPlan: buildExitPlan(),
      plannedRiskAmount: 10,
    });

    expect(state).toEqual(expect.objectContaining({
      structureAnchor: 94,
      initialStructureAnchor: 94,
      protectiveStructureFormed: false,
      requireNewStructureForProtection: true,
    }));
  });

  test('accepts a coordinator-applied receipt without writing quantity or trigger markers again', async () => {
    const partialCloseFn = jest.fn().mockResolvedValue({
      coordinatorVersion: 'durable_partial_close_intent_v1', requestId: 'fixture-request', actionKey: 'trailing:0',
      success: true, applied: true, status: 'CONFIRMED_REMAINDER',
      receipt: { contract: 'broker_partial_close_receipt_v1', passed: true, requestedSatisfied: true,
        status: 'CONFIRMED_REMAINDER', accountKey: 'fixture-account', positionId: '7001',
        requestedVolume: 0.2, actualClosedVolume: 0.2, beforeRemainingVolume: 0.5, remainingVolume: 0.3 },
    });
    const updatePositionFn = jest.fn().mockResolvedValue(1);
    const modifyFn = jest.fn().mockResolvedValue(true);

    const position = {
      _id: 'pos-1',
      accountKey: 'fixture-account',
      symbol: 'EURUSD',
      type: 'BUY',
      entryPrice: 1.1,
      currentSl: 1.095,
      currentTp: 1.11,
      lotSize: 0.5,
      originalLotSize: 0.5,
      mt5PositionId: '7001',
      atrAtEntry: 0.001,
      partialsExecutedIndices: [],
      maxFavourablePrice: 1.1,
      exitPlan: buildExitPlan({
        partials: [{ atProfitAtr: 1.0, closeFraction: 0.4, label: 'tp1' }],
      }),
    };

    const updates = await trailingStopService.processPositions(
      [position],
      async () => ({ bid: 1.1025, ask: 1.1027 }),
      modifyFn,
      {
        partialCloseFn,
        updatePositionFn,
      }
    );

    expect(partialCloseFn).toHaveBeenCalledWith(
      expect.objectContaining({ _id: 'pos-1', maxFavourablePrice: 1.1025 }),
      0.2,
      expect.objectContaining({ label: 'tp1' })
    );
    for (const [, fields] of updatePositionFn.mock.calls) {
      expect(fields).not.toHaveProperty('lotSize');
      expect(fields).not.toHaveProperty('partialsExecutedIndices');
    }
    expect(updatePositionFn).toHaveBeenCalledWith(
      'pos-1',
      expect.objectContaining({
        maxFavourablePrice: 1.1025,
      })
    );
    expect(modifyFn).not.toHaveBeenCalled();
    expect(updates).toEqual(expect.arrayContaining([
      expect.objectContaining({
        kind: 'PARTIAL_TP',
        positionId: '7001',
        volumeClosed: 0.2,
        stopManagementCycle: true,
      }),
    ]));
  });

  test.each([{ status: 'RECONCILIATION_PENDING' }, { closeSubmissionState: 'PREPARING' },
    { closeSubmissionState: 'UNKNOWN' }, { partialCloseIntent: { state: 'PARTIAL_REVIEW' } }])(
    'pending input %j is never managed even if the caller passed a stale list', async (state) => {
      const getPriceFn = jest.fn(); const modifyFn = jest.fn(); const partialCloseFn = jest.fn();
      expect(await trailingStopService.processPositions([{ _id: 'pending', ...state }],
        getPriceFn, modifyFn, { partialCloseFn })).toEqual([]);
      expect(getPriceFn).not.toHaveBeenCalled(); expect(modifyFn).not.toHaveBeenCalled();
      expect(partialCloseFn).not.toHaveBeenCalled();
    }
  );

  test('does not refire partials that were already executed', async () => {
    const partialCloseFn = jest.fn().mockResolvedValue({ success: true });
    const updatePositionFn = jest.fn().mockResolvedValue(1);

    const position = {
      _id: 'pos-2',
      symbol: 'EURUSD',
      type: 'BUY',
      entryPrice: 1.1,
      currentSl: 1.095,
      currentTp: 1.11,
      lotSize: 0.3,
      originalLotSize: 0.5,
      mt5PositionId: '7002',
      atrAtEntry: 0.001,
      partialsExecutedIndices: [0],
      maxFavourablePrice: 1.1,
      exitPlan: buildExitPlan({
        partials: [{ atProfitAtr: 1.0, closeFraction: 0.4, label: 'tp1' }],
      }),
    };

    await trailingStopService.processPositions(
      [position],
      async () => ({ bid: 1.1025, ask: 1.1027 }),
      async () => true,
      {
        partialCloseFn,
        updatePositionFn,
      }
    );

    expect(partialCloseFn).not.toHaveBeenCalled();
  });

  test('light scan skips adaptive evaluateExit hooks', async () => {
    const evaluateExit = jest.fn(() => ({
      trailing: {
        enabled: true,
        startAtrMultiple: 1.0,
        distanceAtrMultiple: 0.5,
        mode: 'atr',
      },
    }));

    const position = {
      _id: 'pos-3',
      symbol: 'EURUSD',
      type: 'BUY',
      entryPrice: 1.1,
      currentSl: 1.095,
      currentTp: 1.11,
      lotSize: 0.3,
      originalLotSize: 0.3,
      mt5PositionId: '7003',
      strategy: 'Breakout',
      atrAtEntry: 0.001,
      partialsExecutedIndices: [],
      maxFavourablePrice: 1.1,
      exitPlan: buildExitPlan({
        adaptiveEvaluator: 'Breakout',
      }),
    };

    const modifyFn = jest.fn().mockResolvedValue(true);
    await trailingStopService.processPositions(
      [position],
      async () => ({ bid: 1.101, ask: 1.1012 }),
      modifyFn,
      {
        getStrategy: () => ({ evaluateExit }),
        getLiveContext: jest.fn().mockResolvedValue({
          candles: [],
          indicators: {},
        }),
      },
      {
        scanMode: 'light',
        cycleState: { fingerprints: new Set() },
        scanMetadataByPosition: new Map([
          ['pos-3', { scanReason: 'just_opened', category: 'forex', categoryFallback: false }],
        ]),
      }
    );

    expect(evaluateExit).not.toHaveBeenCalled();
    expect(modifyFn).not.toHaveBeenCalled();
  });

  test('deduplicates identical management actions across light and heavy scans in the same cycle', async () => {
    const modifyFn = jest.fn().mockResolvedValue(true);
    const cycleState = { fingerprints: new Set() };
    const position = {
      _id: 'pos-4',
      symbol: 'EURUSD',
      type: 'BUY',
      entryPrice: 1.1,
      currentSl: 1.095,
      currentTp: 1.11,
      lotSize: 0.2,
      originalLotSize: 0.2,
      mt5PositionId: '7004',
      atrAtEntry: 0.001,
      partialsExecutedIndices: [],
      maxFavourablePrice: 1.1,
      exitPlan: buildExitPlan({
        breakeven: {
          enabled: true,
          triggerAtrMultiple: 0.5,
          includeSpreadCompensation: false,
          extraBufferPips: 0,
        },
      }),
    };

    await trailingStopService.processPositions(
      [position],
      async () => ({ bid: 1.101, ask: 1.1012 }),
      modifyFn,
      {},
      {
        scanMode: 'light',
        cycleState,
        scanMetadataByPosition: new Map([
          ['pos-4', { scanReason: 'just_opened', category: 'forex', categoryFallback: false }],
        ]),
      }
    );

    await trailingStopService.processPositions(
      [position],
      async () => ({ bid: 1.101, ask: 1.1012 }),
      modifyFn,
      {},
      {
        scanMode: 'heavy',
        cycleState,
        scanMetadataByPosition: new Map([
          ['pos-4', { scanReason: 'just_opened', category: 'forex', categoryFallback: false }],
        ]),
      }
    );

    expect(modifyFn).toHaveBeenCalledTimes(1);
  });

  test('treats targetTp differences as different fingerprints', async () => {
    const modifyFn = jest.fn().mockResolvedValue(true);
    const cycleState = { fingerprints: new Set() };
    const basePosition = {
      _id: 'pos-5',
      symbol: 'EURUSD',
      type: 'BUY',
      entryPrice: 1.1,
      currentSl: 1.095,
      lotSize: 0.2,
      originalLotSize: 0.2,
      mt5PositionId: '7005',
      atrAtEntry: 0.001,
      partialsExecutedIndices: [],
      maxFavourablePrice: 1.1,
      exitPlan: buildExitPlan({
        breakeven: {
          enabled: true,
          triggerAtrMultiple: 0.5,
          includeSpreadCompensation: false,
          extraBufferPips: 0,
        },
      }),
    };

    await trailingStopService.processPositions(
      [{ ...basePosition, currentTp: 1.11 }],
      async () => ({ bid: 1.101, ask: 1.1012 }),
      modifyFn,
      {},
      {
        scanMode: 'light',
        cycleState,
        scanMetadataByPosition: new Map([
          ['pos-5', { scanReason: 'just_opened', category: 'forex', categoryFallback: false }],
        ]),
      }
    );

    await trailingStopService.processPositions(
      [{ ...basePosition, currentTp: 1.112 }],
      async () => ({ bid: 1.101, ask: 1.1012 }),
      modifyFn,
      {},
      {
        scanMode: 'heavy',
        cycleState,
        scanMetadataByPosition: new Map([
          ['pos-5', { scanReason: 'just_opened', category: 'forex', categoryFallback: false }],
        ]),
      }
    );

    expect(modifyFn).toHaveBeenCalledTimes(2);
  });

  test.each([{ success: true }, { brokerAccepted: true, retcode: 10010 }, { success: false }])(
    'unconfirmed partial %j stops the scan without planned subtraction or further management', async (response) => {
      const partialCloseFn = jest.fn().mockResolvedValue(response);
      const updatePositionFn = jest.fn(); const modifyFn = jest.fn(); const closePositionFn = jest.fn();
      const position = { _id: 'partial-pending', accountKey: 'fixture-account', symbol: 'EURUSD', type: 'BUY',
        entryPrice: 1.1, currentSl: 1.095, currentTp: 1.11, lotSize: 0.5, originalLotSize: 0.5,
        mt5PositionId: '7001', atrAtEntry: 0.001, partialsExecutedIndices: [], maxFavourablePrice: 1.1,
        exitPlan: buildExitPlan({ partials: [
          { atProfitAtr: 1, closeFraction: 0.4, label: 'tp1' },
          { atProfitAtr: 2, closeFraction: 0.2, label: 'tp2' },
        ], breakeven: { enabled: true, triggerAtrMultiple: 0.8 } }) };
      const updates = await trailingStopService.processPositions([position],
        async () => ({ bid: 1.103, ask: 1.1032 }), modifyFn,
        { partialCloseFn, updatePositionFn, closePositionFn });
      expect(partialCloseFn).toHaveBeenCalledTimes(1);
      expect(modifyFn).not.toHaveBeenCalled(); expect(closePositionFn).not.toHaveBeenCalled();
      expect(position.lotSize).toBe(0.5);
      expect(updates).toEqual([expect.objectContaining({ kind: 'PARTIAL_TP_PENDING',
        volumeClosed: null, stopManagementCycle: true })]);
      for (const [, fields] of updatePositionFn.mock.calls) {
        expect(fields).not.toHaveProperty('lotSize'); expect(fields).not.toHaveProperty('partialsExecutedIndices');
      }
    }
  );
  test('waits for a confirmed post-entry structure before moving a configured SymbolCustom stop', async () => {
    const modifyFn = jest.fn().mockResolvedValue({ retcode: 10009 });
    const updatePositionFn = jest.fn().mockResolvedValue(1);
    const getRecentCandles = jest.fn().mockResolvedValue([
      { time: '2026-01-01T00:05:00.000Z', open: 106, high: 108, low: 104, close: 107 },
      { time: '2026-01-01T00:10:00.000Z', open: 107, high: 109, low: 102, close: 105 },
      { time: '2026-01-01T00:15:00.000Z', open: 105, high: 116, low: 105, close: 115 },
    ]);
    const position = {
      _id: 'nas-structure-1',
      symbol: 'NAS100',
      type: 'BUY',
      entryPrice: 100,
      currentSl: 90,
      currentTp: 150,
      lotSize: 0.1,
      originalLotSize: 0.1,
      mt5PositionId: 'nas-ticket-1',
      atrAtEntry: 10,
      partialsExecutedIndices: [],
      maxFavourablePrice: 100,
      structureAnchor: 90,
      initialStructureAnchor: 90,
      protectiveStructureFormed: false,
      requireNewStructureForProtection: true,
      openedAt: '2026-01-01T00:00:00.000Z',
      exitPlan: buildExitPlan({
        breakeven: {
          enabled: true,
          triggerAtrMultiple: 1.0,
          includeSpreadCompensation: false,
          extraBufferPips: 0,
        },
      }),
    };

    const lightUpdates = await trailingStopService.processPositions(
      [position],
      async () => ({ bid: 115, ask: 116 }),
      modifyFn,
      { getRecentCandles, updatePositionFn },
      { scanMode: 'light', cycleState: { fingerprints: new Set() } }
    );

    expect(getRecentCandles).not.toHaveBeenCalled();
    expect(modifyFn).not.toHaveBeenCalled();
    expect(lightUpdates).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'SL_UPDATE' }),
    ]));

    const heavyUpdates = await trailingStopService.processPositions(
      [position],
      async () => ({ bid: 115, ask: 116 }),
      modifyFn,
      { getRecentCandles, updatePositionFn },
      { scanMode: 'heavy', cycleState: { fingerprints: new Set() } }
    );

    expect(getRecentCandles).toHaveBeenCalledWith(expect.objectContaining({
      _id: 'nas-structure-1',
      requireNewStructureForProtection: true,
    }));
    expect(updatePositionFn).toHaveBeenCalledWith(
      'nas-structure-1',
      expect.objectContaining({
        structureAnchor: 102,
        protectiveStructureFormed: true,
      })
    );
    expect(modifyFn).toHaveBeenCalledWith('nas-ticket-1', 100, undefined, expect.objectContaining({ mt5PositionId: 'nas-ticket-1' }));
    expect(heavyUpdates).toEqual(expect.arrayContaining([
      expect.objectContaining({
        kind: 'PROTECTIVE_STRUCTURE_CONFIRMED',
        structureAnchor: 102,
      }),
      expect.objectContaining({
        kind: 'SL_UPDATE',
        phase: 'breakeven',
        newSl: 100,
      }),
    ]));
  });
});
