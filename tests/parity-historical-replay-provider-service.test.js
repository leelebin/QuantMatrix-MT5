const {
  ParityHistoricalReplayProviderService,
} = require('../src/services/parityHistoricalReplayProviderService');

describe('parityHistoricalReplayProviderService', () => {
  test('replays current live SymbolCustom parameters on final historical candles without persistence', async () => {
    const symbolCustom = {
      _id: 'sc-us30',
      symbol: 'US30',
      symbolCustomName: 'US30_PROBABILITY_RANGE_SCALPER_V1',
      logicName: 'US30_PROBABILITY_RANGE_SCALPER_V1',
      status: 'live_ready',
      liveEnabled: true,
      allowLive: true,
      isPrimaryLive: true,
      timeframes: { setupTimeframe: '5m', entryTimeframe: '5m', higherTimeframe: '15m' },
      parameters: { enabled: true, minProbability: 0.7 },
      riskConfig: { sourceCandleTimeZone: 'Europe/Athens' },
    };
    const finalCandles = {
      setup: [{ time: '2026-08-03T18:30:00.000Z' }],
      entry: [{ time: '2026-08-03T18:30:00.000Z' }],
      higher: [{ time: '2026-08-03T18:15:00.000Z' }],
    };
    const symbolCustomModel = { findAll: jest.fn(async () => [symbolCustom]) };
    const candleProvider = { getSymbolCustomCandles: jest.fn(async () => finalCandles) };
    const runner = {
      EXECUTION_MODE_LIVE_PARITY: 'live_parity',
      runSymbolCustomBacktestSimulation: jest.fn(async () => ({
        signalReceipts: [{
          scope: 'live',
          source: 'symbolCustom',
          symbol: 'US30',
          strategy: symbolCustom.symbolCustomName,
          signal: 'SELL',
          entryCandleTime: '2026-08-03T18:30:00.000Z',
          parameters: { ...symbolCustom.parameters },
          executionDisposition: 'rejected',
          executionReasonCode: 'COOLDOWN_AFTER_ANY_EXIT',
        }],
      })),
    };
    const logic = { analyze: jest.fn() };
    const service = new ParityHistoricalReplayProviderService({
      symbolCustomModel,
      candleProvider,
      runner,
      getSymbolCustomLogic: jest.fn(() => logic),
      liveGate: jest.fn(() => ({ allowed: true })),
      strategyDailyStopProvider: jest.fn(async () => ({ enabled: false })),
      warmupDays: 14,
    });
    const range = { start: '2026-08-03T00:00:00.000Z', end: '2026-08-04T00:00:00.000Z' };

    const receipts = await service.replayRange(range);

    expect(symbolCustomModel.findAll).toHaveBeenCalledWith({ liveEnabled: true });
    expect(candleProvider.getSymbolCustomCandles).toHaveBeenCalledWith(expect.objectContaining({
      symbol: 'US30',
      startDate: '2026-07-20T00:00:00.000Z',
      endDate: range.end,
    }));
    expect(runner.runSymbolCustomBacktestSimulation).toHaveBeenCalledWith(expect.objectContaining({
      symbolCustom,
      logic,
      candles: finalCandles,
      parameters: symbolCustom.parameters,
      options: expect.objectContaining({
        executionMode: 'live_parity',
        collectSignalReceipts: true,
        signalReceiptScope: 'live',
        tradeStartTime: '2026-07-20T00:00:00.000Z',
        tradeEndTime: range.end,
        signalReceiptStartTime: range.start,
        signalReceiptEndTime: range.end,
        sourceCandleTimeZone: 'Europe/Athens',
        readOnly: true,
      }),
    }));
    expect(receipts).toEqual([expect.objectContaining({
      signal: 'SELL',
      executionDisposition: 'rejected',
      executionCodeIdentity: expect.stringMatching(/^[a-f0-9]{64}$/),
      executionCodeIdentityInputs: expect.objectContaining({
        version: 'symbol_custom_execution_code_v1',
      }),
    })]);
  });

  test('fails closed when final entry candles or signal receipts are unavailable', async () => {
    const baseDependencies = {
      symbolCustomModel: { findAll: jest.fn(async () => [{
        _id: 'sc-us30',
        symbol: 'US30',
        symbolCustomName: 'US30_PROBABILITY_RANGE_SCALPER_V1',
        logicName: 'US30_PROBABILITY_RANGE_SCALPER_V1',
        liveEnabled: true,
      }]) },
      runner: {
        EXECUTION_MODE_LIVE_PARITY: 'live_parity',
        runSymbolCustomBacktestSimulation: jest.fn(async () => ({})),
      },
      getSymbolCustomLogic: jest.fn(() => ({ analyze: jest.fn() })),
      liveGate: jest.fn(() => ({ allowed: true })),
      strategyDailyStopProvider: jest.fn(async () => ({ enabled: false })),
    };
    const range = { start: '2026-08-03T00:00:00.000Z', end: '2026-08-04T00:00:00.000Z' };
    const emptyCandles = new ParityHistoricalReplayProviderService({
      ...baseDependencies,
      candleProvider: { getSymbolCustomCandles: jest.fn(async () => ({ entry: [] })) },
    });

    await expect(emptyCandles.replayRange(range)).rejects.toMatchObject({
      code: 'PARITY_REPLAY_FINAL_CANDLES_UNAVAILABLE',
    });

    const missingReceipts = new ParityHistoricalReplayProviderService({
      ...baseDependencies,
      candleProvider: { getSymbolCustomCandles: jest.fn(async () => ({ entry: [{ time: range.start }] })) },
    });
    await expect(missingReceipts.replayRange(range)).rejects.toMatchObject({
      code: 'PARITY_REPLAY_SIGNAL_RECEIPTS_UNAVAILABLE',
    });
  });
});
