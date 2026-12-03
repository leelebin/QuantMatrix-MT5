function createMockResponse() {
  const res = {
    statusCode: 200,
    body: null,
    status: jest.fn((code) => {
      res.statusCode = code;
      return res;
    }),
    json: jest.fn((payload) => {
      res.body = payload;
      return res;
    }),
  };
  return res;
}

function loadController(mockStore) {
  jest.resetModules();
  jest.doMock('../src/services/historicalCandleStore', () => mockStore);
  jest.doMock('../src/services/backtestSnapshotService', () => ({
    getStoreHealth: jest.fn(async () => ({ snapshotCount: 0, objectCount: 0 })),
    findSnapshotReferences: jest.fn(async () => []),
  }));
  return require('../src/controllers/candleCacheController');
}

describe('candleCacheController', () => {
  afterEach(() => {
    jest.dontMock('../src/services/historicalCandleStore');
    jest.dontMock('../src/services/backtestSnapshotService');
  });

  test('getHealth returns list summary for all cached candle series', async () => {
    const controller = loadController({
      listSeriesHealth: jest.fn(async () => [
        {
          symbol: 'EURUSD',
          timeframe: '5m',
          status: 'ready',
          candleCount: 100,
          chunkCount: 2,
          failedRanges: [],
          missingRanges: [],
          updatedAt: '2026-07-01T00:00:00.000Z',
        },
        {
          symbol: 'NAS100',
          timeframe: '5m',
          status: 'has_failures',
          candleCount: 50,
          chunkCount: 1,
          failedRanges: [{ from: '2026-07-01T00:00:00.000Z', to: '2026-07-01T01:00:00.000Z' }],
          missingRanges: [],
          updatedAt: '2026-07-02T00:00:00.000Z',
        },
      ]),
    });
    const res = createMockResponse();

    await controller.getHealth({ query: {} }, res);

    expect(res.statusCode).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.summary).toMatchObject({
      totalSeries: 2,
      totalCandles: 150,
      totalChunks: 3,
      seriesWithFailures: 1,
      failedRanges: 1,
      lastUpdatedAt: '2026-07-02T00:00:00.000Z',
    });
  });

  test('getHealth returns single range health when symbol and timeframe are supplied', async () => {
    const getSeriesHealth = jest.fn(async () => ({
      symbol: 'EURUSD',
      timeframe: '1h',
      status: 'ready',
      candleCount: 10,
      chunkCount: 1,
      failedRanges: [],
      missingRanges: [{ from: '2026-06-18T18:00:00.000Z', to: '2026-07-01T00:00:00.000Z' }],
    }));
    const controller = loadController({
      getSeriesHealth,
      getWindow: jest.fn(async () => ({
        candles: [{ time: '2025-07-01T00:00:00.000Z', open: 1, high: 2, low: 0.5, close: 1.5, volume: 10 }],
      })),
      listSeriesHealth: jest.fn(),
    });
    const res = createMockResponse();

    await controller.getHealth({
      query: {
        symbol: 'EURUSD',
        timeframe: 'H1',
        from: '2025-07-01',
        to: '2026-07-01',
      },
    }, res);

    expect(getSeriesHealth).toHaveBeenCalledWith({
      symbol: 'EURUSD',
      timeframe: 'H1',
      from: '2025-07-01',
      to: '2026-07-01',
    });
    expect(res.body.data.items).toHaveLength(1);
    expect(res.body.data.summary.missingRanges).toBe(1);
    expect(res.body.data.filters.range).toEqual({ from: '2025-07-01', to: '2026-07-01' });
    expect(res.body.data.integrity).toEqual(expect.objectContaining({ status: expect.any(String) }));
    expect(res.body.data).toHaveProperty('snapshotReferences');
    expect(res.body.data).toHaveProperty('timeContract');
  });
});
