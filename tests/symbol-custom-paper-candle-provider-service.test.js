function buildScopedMt5Service({
  connected = true,
  candles = [{ time: '2026-05-18T00:00:00.000Z', open: 147, high: 148, low: 146, close: 147.5, volume: 10 }],
  connectImpl,
  getCandlesImpl,
} = {}) {
  let isConnected = connected;
  return {
    isConnected: jest.fn(() => isConnected),
    connect: jest.fn(connectImpl || (async () => {
      isConnected = true;
      return { success: true };
    })),
    getCandles: jest.fn(getCandlesImpl || (async () => candles)),
  };
}

function loadProvider({
  connected = true,
  candles,
  connectImpl,
  liveConnected = true,
  liveCandles,
  liveConnectImpl,
  liveGetCandlesImpl,
} = {}) {
  jest.resetModules();

  const paperMt5Service = buildScopedMt5Service({ connected, candles, connectImpl });
  const liveMt5Service = buildScopedMt5Service({
    connected: liveConnected,
    candles: liveCandles || candles,
    connectImpl: liveConnectImpl,
    getCandlesImpl: liveGetCandlesImpl,
  });
  const mt5Service = {
    paper: paperMt5Service,
    live: liveMt5Service,
    getScopedService: jest.fn((scope) => (scope === 'live' ? liveMt5Service : paperMt5Service)),
  };

  jest.doMock('../src/services/mt5Service', () => mt5Service);

  return {
    provider: require('../src/services/symbolCustomPaperCandleProviderService'),
    mt5Service,
    paperMt5Service,
    liveMt5Service,
  };
}

describe('symbolCustomPaperCandleProviderService', () => {
  test('preserves raw epoch without changing the existing candle time', async () => {
    const raw = { time: '2026-05-18T00:00:00.000Z', sourceEpoch: 1779062400, sourceEpochUnit: 'seconds',
      open: 100, high: 101, low: 99, close: 100, volume: 3 };
    const { provider } = loadProvider({ candles: [raw] });
    const result = await provider.getSymbolCustomPaperCandles({ symbol: 'US30', timeframes: { entryTimeframe: '5m' } });
    expect(result.entry[0]).toMatchObject({ time: raw.time, sourceEpoch: raw.sourceEpoch, sourceEpochUnit: 'seconds' });
  });
  afterEach(() => {
    jest.dontMock('../src/services/mt5Service');
    delete process.env.SYMBOL_CUSTOM_PAPER_CANDLE_LIMIT;
  });

  test('connects the paper MT5 before fetching paper candles', async () => {
    const { provider, paperMt5Service, liveMt5Service } = loadProvider({ connected: false });

    const candles = await provider.getSymbolCustomPaperCandles({
      symbol: 'USDJPY',
      timeframes: { setupTimeframe: '15m', entryTimeframe: '5m', higherTimeframe: '1h' },
    });

    expect(paperMt5Service.connect).toHaveBeenCalledTimes(1);
    expect(paperMt5Service.getCandles).toHaveBeenCalledTimes(3);
    expect(liveMt5Service.connect).not.toHaveBeenCalled();
    expect(liveMt5Service.getCandles).not.toHaveBeenCalled();
    expect(candles.entry).toHaveLength(1);
  });

  test('does not connect the paper MT5 again when it is already connected', async () => {
    const { provider, paperMt5Service } = loadProvider({ connected: true });

    await provider.getSymbolCustomPaperCandles({
      symbol: 'USDJPY',
      timeframes: { setupTimeframe: '15m', entryTimeframe: '5m', higherTimeframe: '1h' },
    });

    expect(paperMt5Service.connect).not.toHaveBeenCalled();
    expect(paperMt5Service.getCandles).toHaveBeenCalledTimes(3);
  });

  test('live wrapper uses only the live MT5 candle service', async () => {
    const { provider, paperMt5Service, liveMt5Service } = loadProvider({
      connected: true,
      liveConnected: false,
      liveCandles: [{ time: '2026-05-18T00:00:00.000Z', open: 200, high: 202, low: 199, close: 201, volume: 20 }],
    });

    const candles = await provider.getSymbolCustomLiveCandles({
      symbol: 'NAS100',
      timeframes: { setupTimeframe: '5m', entryTimeframe: '5m', higherTimeframe: '5m' },
    });

    expect(liveMt5Service.connect).toHaveBeenCalledTimes(1);
    expect(liveMt5Service.getCandles).toHaveBeenCalledTimes(1);
    expect(liveMt5Service.getCandles).toHaveBeenCalledWith(
      'NAS100',
      '5m',
      null,
      provider.DEFAULT_PAPER_CANDLE_LIMIT,
      null,
      { startPosition: provider.LATEST_CLOSED_CANDLE_POSITION, closedOnly: true }
    );
    expect(paperMt5Service.connect).not.toHaveBeenCalled();
    expect(paperMt5Service.getCandles).not.toHaveBeenCalled();
    expect(candles.entry[0].close).toBe(201);
  });

  test('deduplicates identical setup entry and higher timeframes', async () => {
    const { provider, paperMt5Service } = loadProvider({ connected: false });

    await provider.getSymbolCustomPaperCandles({
      symbol: 'USDJPY',
      timeframes: { setupTimeframe: '5m', entryTimeframe: '5m', higherTimeframe: '5m' },
    });

    expect(paperMt5Service.connect).toHaveBeenCalledTimes(1);
    expect(paperMt5Service.getCandles).toHaveBeenCalledTimes(1);
    expect(paperMt5Service.getCandles).toHaveBeenCalledWith(
      'USDJPY',
      '5m',
      null,
      provider.DEFAULT_PAPER_CANDLE_LIMIT,
      null,
      { startPosition: provider.LATEST_CLOSED_CANDLE_POSITION, closedOnly: true }
    );
  });

  test('uses fallback paper timeframes when setup or higher are missing', () => {
    const { provider } = loadProvider({ connected: true });

    expect(provider.resolvePaperTimeframes({ entryTimeframe: '5m' })).toEqual({
      setup: '5m',
      entry: '5m',
      higher: '5m',
    });
  });

  test('uses positive tick volume when MT5 real volume is zero', async () => {
    const { provider } = loadProvider({
      connected: true,
      candles: [{
        time: '2026-05-18T00:00:00.000Z',
        open: 147,
        high: 148,
        low: 146,
        close: 147.5,
        volume: 0,
        tickVolume: 1234,
      }],
    });

    const candles = await provider.getSymbolCustomPaperCandles({
      symbol: 'NAS100',
      timeframes: { setupTimeframe: '5m', entryTimeframe: '5m', higherTimeframe: '5m' },
    });

    expect(candles.entry[0].volume).toBe(1234);
    expect(provider.resolveCandleVolume({ volume: 0, tickVolume: 1234 })).toBe(1234);
  });

  test('preserves MT5 tick volume and spread fields for live parity checks', async () => {
    const { provider } = loadProvider({
      liveCandles: [{
        time: '2026-08-03T18:30:00.000Z',
        open: 44123.4,
        high: 44140.2,
        low: 44110.1,
        close: 44128.7,
        volume: 0,
        tickVolume: 987,
        spread: 20,
      }],
    });

    const candles = await provider.getSymbolCustomLiveCandles({
      symbol: 'US30',
      timeframes: { setupTimeframe: '5m', entryTimeframe: '5m', higherTimeframe: '5m' },
    });

    expect(candles.entry[0]).toEqual(expect.objectContaining({
      volume: 987,
      tickVolume: 987,
      spread: 20,
    }));
  });

  test('anchors mixed timeframes to the entry close and trims a higher-timeframe boundary race', async () => {
    const liveGetCandlesImpl = jest.fn(async (_symbol, timeframe) => {
      if (timeframe === '5m') {
        return [
          { time: '2026-08-03T18:20:00.000Z', open: 1, high: 2, low: 0, close: 1, tickVolume: 10, spread: 20 },
          { time: '2026-08-03T18:25:00.000Z', open: 1, high: 2, low: 0, close: 1, tickVolume: 11, spread: 20 },
        ];
      }
      return [
        { time: '2026-08-03T18:15:00.000Z', open: 1, high: 2, low: 0, close: 1, tickVolume: 30, spread: 20 },
        { time: '2026-08-03T18:30:00.000Z', open: 1, high: 2, low: 0, close: 1, tickVolume: 31, spread: 20 },
      ];
    });
    const { provider, liveMt5Service } = loadProvider({ liveGetCandlesImpl });

    const candles = await provider.getSymbolCustomLiveCandles({
      symbol: 'US30',
      timeframes: { setupTimeframe: '15m', entryTimeframe: '5m', higherTimeframe: '15m' },
      clock: () => new Date('2026-08-03T15:30:01.000Z'),
    });

    expect(liveMt5Service.getCandles.mock.calls.map((call) => call[1])).toEqual(['5m', '15m']);
    expect(candles.entry.at(-1).time).toBe('2026-08-03T18:25:00.000Z');
    expect(candles.setup.at(-1).time).toBe('2026-08-03T18:15:00.000Z');
    expect(candles.higher.at(-1).time).toBe('2026-08-03T18:15:00.000Z');
    expect(candles.asOf).toBe('2026-08-03T18:30:00.000Z');
    expect(candles.closedThrough).toBe(candles.asOf);
    expect(candles.fetchedAtUtc).toBe('2026-08-03T15:30:01.000Z');
  });

  test('source does not reference order placement APIs or trading services', () => {
    const fs = require('fs');
    const path = require('path');
    const source = fs.readFileSync(
      path.join(__dirname, '..', 'src/services/symbolCustomPaperCandleProviderService.js'),
      'utf8'
    );

    expect(source).not.toMatch(/placeOrder|preflightOrder|closePosition|tradeExecutor|riskManager/);
  });
});
