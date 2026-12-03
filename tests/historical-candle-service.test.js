const fs = require('fs');
const os = require('os');
const path = require('path');

function candle(time, close) {
  return {
    time,
    open: close - 1,
    high: close + 1,
    low: close - 2,
    close,
    tickVolume: close * 10,
  };
}

function hourlyWeekdayCandles(start, weeks) {
  const rows = [];
  const startMs = new Date(start).getTime();
  const endMs = startMs + (weeks * 7 * 24 * 60 * 60 * 1000);
  for (let time = startMs; time < endMs; time += 60 * 60 * 1000) {
    const day = new Date(time).getUTCDay();
    if (day === 0 || day === 6) continue;
    rows.push(candle(new Date(time).toISOString(), 100 + (rows.length / 1000)));
  }
  return rows;
}

function loadService(getCandlesImpl) {
  jest.resetModules();
  const mt5Service = {
    isConnected: jest.fn(() => true),
    connect: jest.fn(),
    ensureSymbolResolved: jest.fn(async () => null),
    getCandles: jest.fn(getCandlesImpl),
  };
  jest.doMock('../src/services/mt5Service', () => mt5Service);
  return {
    service: require('../src/services/historicalCandleService'),
    mt5Service,
  };
}

describe('historicalCandleService', () => {
  let storeDir;

  beforeEach(() => {
    storeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qm-candle-service-'));
  });

  afterEach(() => {
    jest.dontMock('../src/services/mt5Service');
    fs.rmSync(storeDir, { recursive: true, force: true });
  });

  test('fetches missing ranges closed-only and refreshes the cached three-bar tail next time', async () => {
    const mt5Candles = [
      candle('2026-04-01T00:00:00.000Z', 100),
      candle('2026-04-01T00:05:00.000Z', 101),
      candle('2026-04-01T00:10:00.000Z', 102),
    ];
    const { service, mt5Service } = loadService(async () => mt5Candles);

    const first = await service.getCandlesWindow({
      symbol: 'EURUSD',
      timeframe: '5m',
      startTime: new Date('2026-04-01T00:00:00.000Z'),
      endTime: new Date('2026-04-01T00:15:00.000Z'),
    }, { storeDir });

    expect(first.candles).toHaveLength(3);
    expect(first.diagnostics.cacheHit).toBe(false);
    expect(first.diagnostics.source).toBe('cache+mt5');
    expect(first.diagnostics.requestedMissingRanges).toHaveLength(1);
    expect(first.diagnostics.missingRanges).toEqual([]);
    expect(first.diagnostics.coverageComplete).toBe(true);
    expect(first.diagnostics.finality).toEqual({
      contract: 'mt5_closed_bars_v1',
      closedOnly: true,
      coveragePolicy: 'last_closed_bar_end',
    });
    expect(first.diagnostics.tailRefresh).toEqual(expect.objectContaining({
      enabled: true,
      requestedBars: 3,
      attempted: false,
      status: 'covered_by_primary_fetch',
    }));
    expect(first.diagnostics.dataExtent).toEqual({
      from: '2026-04-01T00:00:00.000Z',
      to: '2026-04-01T00:15:00.000Z',
    });
    expect(mt5Service.getCandles).toHaveBeenCalledTimes(1);
    expect(mt5Service.ensureSymbolResolved).toHaveBeenCalledWith('EURUSD');
    expect(mt5Service.getCandles.mock.calls[0][5]).toEqual({ closedOnly: true });

    const second = await service.getCandlesWindow({
      symbol: 'EURUSD',
      timeframe: 'M5',
      startTime: new Date('2026-04-01T00:00:00.000Z'),
      endTime: new Date('2026-04-01T00:15:00.000Z'),
    }, { storeDir });

    expect(second.candles.map((row) => row.time)).toEqual(mt5Candles.map((row) => row.time));
    expect(second.diagnostics.cacheHit).toBe(false);
    expect(second.diagnostics.source).toBe('cache+mt5');
    expect(second.diagnostics.tailRefresh).toEqual(expect.objectContaining({
      enabled: true,
      requestedBars: 3,
      attempted: true,
      status: 'refreshed',
      from: '2026-04-01T00:00:00.000Z',
      to: '2026-04-01T00:15:00.000Z',
      candleCount: 3,
    }));
    expect(mt5Service.getCandles).toHaveBeenCalledTimes(2);
    expect(mt5Service.ensureSymbolResolved).toHaveBeenCalledTimes(2);
    expect(mt5Service.getCandles.mock.calls[1][5]).toEqual({ closedOnly: true });
  });

  test('upserts changed OHLC from the default three-bar tail refresh', async () => {
    const initial = [
      candle('2026-04-01T00:00:00.000Z', 100),
      candle('2026-04-01T00:05:00.000Z', 101),
      candle('2026-04-01T00:10:00.000Z', 102),
      candle('2026-04-01T00:15:00.000Z', 103),
    ];
    const correctedTail = [
      candle('2026-04-01T00:05:00.000Z', 101),
      candle('2026-04-01T00:10:00.000Z', 202),
      candle('2026-04-01T00:15:00.000Z', 103),
    ];
    const responses = [initial, correctedTail];
    const { service, mt5Service } = loadService(async () => responses.shift() || []);
    const args = {
      symbol: 'US30',
      timeframe: '5m',
      startTime: new Date('2026-04-01T00:00:00.000Z'),
      endTime: new Date('2026-04-01T00:20:00.000Z'),
    };

    await service.getCandlesWindow(args, { storeDir });
    const refreshed = await service.getCandlesWindow(args, { storeDir });

    expect(refreshed.candles.find((row) => row.time === '2026-04-01T00:10:00.000Z').close).toBe(202);
    expect(mt5Service.getCandles.mock.calls[1][2]).toEqual(new Date('2026-04-01T00:05:00.000Z'));
    expect(mt5Service.getCandles.mock.calls[1][4]).toEqual(new Date('2026-04-01T00:20:00.000Z'));
    expect(mt5Service.getCandles.mock.calls[1][5]).toEqual({ closedOnly: true });
  });

  test('rebuilds a legacy cache window so a stale partial bar far behind the tail cannot survive', async () => {
    const times = Array.from({ length: 10 }, (_value, index) => (
      new Date(Date.parse('2026-04-01T00:00:00.000Z') + (index * 5 * 60 * 1000)).toISOString()
    ));
    const legacy = times.map((time, index) => candle(time, index === 1 ? 999 : 100 + index));
    const corrected = times.map((time, index) => candle(time, 100 + index));
    const responses = [corrected, corrected.slice(-3)];
    const { service, mt5Service } = loadService(async () => responses.shift() || []);
    const candleStore = require('../src/services/historicalCandleStore');
    const args = {
      symbol: 'US30',
      timeframe: '5m',
      startTime: new Date('2026-04-01T00:00:00.000Z'),
      endTime: new Date('2026-04-01T00:50:00.000Z'),
    };

    await candleStore.upsertCandles({ symbol: 'US30', timeframe: '5m', candles: legacy }, { storeDir });
    await candleStore.addCoveredRange({
      symbol: 'US30',
      timeframe: '5m',
      from: args.startTime,
      to: args.endTime,
    }, { storeDir });

    const migrated = await service.getCandlesWindow(args, { storeDir });
    const cached = await service.getCandlesWindow(args, { storeDir });

    expect(migrated.candles[1].close).toBe(101);
    expect(migrated.diagnostics.source).toBe('cache+mt5');
    expect(migrated.diagnostics.cacheHit).toBe(false);
    expect(migrated.diagnostics.cacheMigration).toEqual(expect.objectContaining({
      required: true,
      status: 'rebuilt',
      contract: 'mt5_closed_bars_v1',
      candleCount: 10,
    }));
    expect(mt5Service.getCandles.mock.calls[0][2]).toEqual(args.startTime);
    expect(mt5Service.getCandles.mock.calls[0][4]).toEqual(args.endTime);
    expect(mt5Service.getCandles.mock.calls[0][5]).toEqual({ closedOnly: true });
    expect(cached.diagnostics.cacheMigration).toEqual(expect.objectContaining({
      required: false,
      status: 'trusted',
    }));
    expect(mt5Service.getCandles.mock.calls[1][2]).toEqual(new Date('2026-04-01T00:35:00.000Z'));
    expect(mt5Service.getCandles).toHaveBeenCalledTimes(2);
  });

  test('keeps legacy chunks outside a migrated subwindow untrusted', async () => {
    const times = Array.from({ length: 12 }, (_value, index) => (
      new Date(Date.parse('2026-04-01T00:00:00.000Z') + (index * 5 * 60 * 1000)).toISOString()
    ));
    const legacy = times.map((time, index) => candle(time, index < 8 ? 900 + index : 100 + index));
    const corrected = times.map((time, index) => candle(time, 100 + index));
    const { service, mt5Service } = loadService(async (_symbol, _timeframe, from) => (
      corrected.filter((row) => new Date(row.time).getTime() >= from.getTime())
    ));
    const candleStore = require('../src/services/historicalCandleStore');
    await candleStore.upsertCandles({ symbol: 'US30', timeframe: '5m', candles: legacy }, { storeDir });
    await candleStore.addCoveredRange({
      symbol: 'US30',
      timeframe: '5m',
      from: '2026-04-01T00:00:00.000Z',
      to: '2026-04-01T01:00:00.000Z',
    }, { storeDir });

    const small = await service.getCandlesWindow({
      symbol: 'US30',
      timeframe: '5m',
      startTime: new Date('2026-04-01T00:40:00.000Z'),
      endTime: new Date('2026-04-01T01:00:00.000Z'),
    }, { storeDir });
    const full = await service.getCandlesWindow({
      symbol: 'US30',
      timeframe: '5m',
      startTime: new Date('2026-04-01T00:00:00.000Z'),
      endTime: new Date('2026-04-01T01:00:00.000Z'),
    }, { storeDir });

    expect(small.diagnostics.cacheMigration.status).toBe('rebuilt');
    expect(full.diagnostics.cacheMigration).toEqual(expect.objectContaining({
      required: true,
      status: 'rebuilt',
      unverifiedCandleCount: 8,
    }));
    expect(full.candles[1].close).toBe(101);
    expect(mt5Service.getCandles.mock.calls[0][2]).toEqual(new Date('2026-04-01T00:40:00.000Z'));
    expect(mt5Service.getCandles.mock.calls[1][2]).toEqual(new Date('2026-04-01T00:00:00.000Z'));
    expect(mt5Service.getCandles).toHaveBeenCalledTimes(2);
  });

  test('does not rebuild a verified window just because older legacy history in the series is unverified', async () => {
    const times = Array.from({ length: 12 }, (_value, index) => (
      new Date(Date.parse('2026-04-01T00:00:00.000Z') + (index * 5 * 60 * 1000)).toISOString()
    ));
    const rows = times.map((time, index) => candle(time, 100 + index));
    const { service, mt5Service } = loadService(async (_symbol, _timeframe, from, _limit, to) => (
      rows.filter((row) => {
        const ms = new Date(row.time).getTime();
        return ms >= from.getTime() && ms < to.getTime();
      })
    ));
    const candleStore = require('../src/services/historicalCandleStore');
    await candleStore.upsertCandles({ symbol: 'US30', timeframe: '5m', candles: rows }, { storeDir });
    await candleStore.addCoveredRange({
      symbol: 'US30',
      timeframe: '5m',
      from: '2026-04-01T00:00:00.000Z',
      to: '2026-04-01T01:00:00.000Z',
    }, { storeDir });
    const recent = {
      symbol: 'US30',
      timeframe: '5m',
      startTime: new Date('2026-04-01T00:40:00.000Z'),
      endTime: new Date('2026-04-01T01:00:00.000Z'),
    };

    const migrated = await service.getCandlesWindow(recent, { storeDir });
    expect(migrated.diagnostics.cacheMigration.status).toBe('rebuilt');
    const callsAfterMigration = mt5Service.getCandles.mock.calls.length;

    const again = await service.getCandlesWindow(recent, { storeDir });

    expect(again.diagnostics.cacheMigration).toEqual(expect.objectContaining({
      required: false,
      status: 'trusted',
    }));
    expect(again.diagnostics.coverageComplete).toBe(true);
    expect(mt5Service.getCandles.mock.calls.length).toBe(callsAfterMigration + 1);
    expect(mt5Service.getCandles.mock.calls[callsAfterMigration][2])
      .toEqual(new Date('2026-04-01T00:45:00.000Z'));
  });

  test('does not upgrade a legacy cache finality marker when the rebuild fetch fails', async () => {
    const { service } = loadService(async () => {
      throw new Error('closed-only boundary unavailable');
    });
    const candleStore = require('../src/services/historicalCandleStore');
    const args = {
      symbol: 'US30',
      timeframe: '5m',
      startTime: new Date('2026-04-01T00:00:00.000Z'),
      endTime: new Date('2026-04-01T00:10:00.000Z'),
    };
    await candleStore.upsertCandles({
      symbol: 'US30',
      timeframe: '5m',
      candles: [
        candle('2026-04-01T00:00:00.000Z', 100),
        candle('2026-04-01T00:05:00.000Z', 101),
      ],
    }, { storeDir });
    await candleStore.addCoveredRange({
      symbol: 'US30', timeframe: '5m', from: args.startTime, to: args.endTime,
    }, { storeDir });

    await expect(service.getCandlesWindow(args, { storeDir })).rejects.toThrow('closed-only boundary unavailable');

    const coverage = await candleStore.getCoverage({
      symbol: 'US30', timeframe: '5m', from: args.startTime, to: args.endTime,
    }, { storeDir });
    expect(coverage.finality.contract).toBeNull();
    expect(coverage.finality.complete).toBe(false);
  });

  test('fails closed when MT5 cannot re-verify every cached tail candle', async () => {
    const initial = [
      candle('2026-04-01T00:00:00.000Z', 100),
      candle('2026-04-01T00:05:00.000Z', 101),
      candle('2026-04-01T00:10:00.000Z', 102),
      candle('2026-04-01T00:15:00.000Z', 103),
    ];
    const responses = [initial, initial.slice(-2)];
    const { service } = loadService(async () => responses.shift() || []);
    const args = {
      symbol: 'US30',
      timeframe: '5m',
      startTime: new Date('2026-04-01T00:00:00.000Z'),
      endTime: new Date('2026-04-01T00:20:00.000Z'),
    };

    await service.getCandlesWindow(args, { storeDir });

    await expect(service.getCandlesWindow(args, { storeDir })).rejects.toMatchObject({
      code: 'HISTORICAL_CANDLE_TAIL_REFRESH_INCOMPLETE',
      details: expect.objectContaining({
        unverifiedTimes: ['2026-04-01T00:05:00.000Z'],
      }),
    });
  });

  test('serves a fully verified cache when MT5 is unreachable instead of failing the backtest', async () => {
    const initial = [
      candle('2026-04-01T00:00:00.000Z', 100),
      candle('2026-04-01T00:05:00.000Z', 101),
      candle('2026-04-01T00:10:00.000Z', 102),
      candle('2026-04-01T00:15:00.000Z', 103),
    ];
    const { service, mt5Service } = loadService(async () => initial);
    const args = {
      symbol: 'US30',
      timeframe: '5m',
      startTime: new Date('2026-04-01T00:00:00.000Z'),
      endTime: new Date('2026-04-01T00:20:00.000Z'),
    };

    await service.getCandlesWindow(args, { storeDir });
    expect(mt5Service.getCandles).toHaveBeenCalledTimes(1);

    mt5Service.isConnected.mockReturnValue(false);
    mt5Service.connect.mockRejectedValue(new Error("MT5 initialize failed: (-6, 'Terminal: Authorization failed')"));

    const offline = await service.getCandlesWindow(args, { storeDir });

    expect(offline.candles.map((row) => row.time)).toEqual(initial.map((row) => row.time));
    expect(offline.diagnostics.coverageComplete).toBe(true);
    expect(offline.diagnostics.cacheHit).toBe(true);
    expect(offline.diagnostics.source).toBe('cache');
    expect(offline.diagnostics.tailRefresh).toEqual(expect.objectContaining({
      attempted: false,
      status: 'skipped_mt5_unavailable_verified_cache',
      verifiedBars: 3,
      mt5Error: "MT5 initialize failed: (-6, 'Terminal: Authorization failed')",
    }));
    expect(mt5Service.getCandles).toHaveBeenCalledTimes(1);
  });

  test('still fails when MT5 is unreachable and the requested range is not cached', async () => {
    const { service, mt5Service } = loadService(async () => []);
    mt5Service.isConnected.mockReturnValue(false);
    mt5Service.connect.mockRejectedValue(new Error("MT5 initialize failed: (-6, 'Terminal: Authorization failed')"));

    await expect(service.getCandlesWindow({
      symbol: 'US30',
      timeframe: '1m',
      startTime: new Date('2026-06-01T00:00:00.000Z'),
      endTime: new Date('2026-06-02T00:00:00.000Z'),
    }, { storeDir })).rejects.toMatchObject({ code: 'MT5_HISTORICAL_DATA_UNAVAILABLE' });
  });

  test('does not advance coverage across an active range tail excluded by MT5 closed-only mode', async () => {
    const closedCandles = [
      candle('2026-04-01T00:00:00.000Z', 100),
      candle('2026-04-01T00:05:00.000Z', 101),
      candle('2026-04-01T00:10:00.000Z', 102),
    ];
    const { service, mt5Service } = loadService(async () => closedCandles);

    const result = await service.getCandlesWindow({
      symbol: 'US30',
      timeframe: '5m',
      startTime: new Date('2026-04-01T00:00:00.000Z'),
      endTime: new Date('2026-04-01T00:20:00.000Z'),
    }, { storeDir });

    expect(result.diagnostics.coverageComplete).toBe(false);
    expect(result.diagnostics.coveredRanges).toEqual([
      expect.objectContaining({
        from: '2026-04-01T00:00:00.000Z',
        to: '2026-04-01T00:15:00.000Z',
      }),
    ]);
    expect(result.diagnostics.missingRanges).toEqual([{
      from: '2026-04-01T00:15:00.000Z',
      to: '2026-04-01T00:20:00.000Z',
    }]);
    expect(mt5Service.getCandles.mock.calls[0][5]).toEqual({ closedOnly: true });
  });

  test('reports an excluded active tail as incomplete even when the disk cache is bypassed', async () => {
    const closedCandles = [
      candle('2026-04-01T00:00:00.000Z', 100),
      candle('2026-04-01T00:05:00.000Z', 101),
      candle('2026-04-01T00:10:00.000Z', 102),
    ];
    const { service } = loadService(async () => closedCandles);

    const result = await service.getCandlesWindow({
      symbol: 'US30',
      timeframe: '5m',
      startTime: new Date('2026-04-01T00:00:00.000Z'),
      endTime: new Date('2026-04-01T00:20:00.000Z'),
    }, { bypassCache: true });

    expect(result.diagnostics.coverageComplete).toBe(false);
    expect(result.diagnostics.coveredRanges).toEqual([
      expect.objectContaining({ to: '2026-04-01T00:15:00.000Z' }),
    ]);
    expect(result.diagnostics.missingRanges).toEqual([{
      from: '2026-04-01T00:15:00.000Z',
      to: '2026-04-01T00:20:00.000Z',
    }]);
  });

  test('does not mark empty MT5 responses as covered cache ranges', async () => {
    const { service, mt5Service } = loadService(async () => []);

    const args = {
      symbol: 'NAS100',
      timeframe: '1m',
      startTime: new Date('2026-04-01T00:00:00.000Z'),
      endTime: new Date('2026-04-01T00:10:00.000Z'),
    };

    const first = await service.getCandlesWindow(args, { storeDir });
    const second = await service.getCandlesWindow(args, { storeDir });

    expect(first.candles).toEqual([]);
    expect(second.candles).toEqual([]);
    expect(first.diagnostics.cacheHit).toBe(false);
    expect(second.diagnostics.cacheHit).toBe(false);
    expect(mt5Service.getCandles).toHaveBeenCalledTimes(2);
  });

  test('does not mark the whole requested range covered when MT5 returns only partial candles', async () => {
    const mt5Responses = [
      [candle('2026-04-01T00:00:00.000Z', 100)],
      [candle('2026-04-01T00:05:00.000Z', 101), candle('2026-04-01T00:10:00.000Z', 102)],
      [
        candle('2026-04-01T00:00:00.000Z', 100),
        candle('2026-04-01T00:05:00.000Z', 101),
        candle('2026-04-01T00:10:00.000Z', 102),
      ],
    ];
    const { service, mt5Service } = loadService(async () => mt5Responses.shift() || []);

    const args = {
      symbol: 'EURUSD',
      timeframe: '5m',
      startTime: new Date('2026-04-01T00:00:00.000Z'),
      endTime: new Date('2026-04-01T00:15:00.000Z'),
    };

    const first = await service.getCandlesWindow(args, { storeDir });
    const second = await service.getCandlesWindow(args, { storeDir });

    expect(first.candles.map((row) => row.time)).toEqual(['2026-04-01T00:00:00.000Z']);
    expect(second.candles.map((row) => row.time)).toEqual([
      '2026-04-01T00:00:00.000Z',
      '2026-04-01T00:05:00.000Z',
      '2026-04-01T00:10:00.000Z',
    ]);
    expect(first.diagnostics.coverageComplete).toBe(false);
    expect(first.diagnostics.missingRanges).toEqual([{
      from: '2026-04-01T00:05:00.000Z',
      to: '2026-04-01T00:15:00.000Z',
    }]);
    expect(second.diagnostics.coverageComplete).toBe(true);
    expect(second.diagnostics.missingRanges).toEqual([]);
    expect(mt5Service.getCandles).toHaveBeenCalledTimes(3);
  });

  test('repairs a covered-range internal candle gap with a targeted MT5 request', async () => {
    const start = new Date('2026-01-05T00:00:00.000Z');
    const end = new Date('2026-02-28T00:00:00.000Z');
    const missingTime = '2026-02-10T10:00:00.000Z';
    const allCandles = hourlyWeekdayCandles('2026-01-04T00:00:00.000Z', 8);
    const cachedCandles = allCandles.filter((row) => row.time !== missingTime);
    const missingCandle = allCandles.find((row) => row.time === missingTime);
    const { service, mt5Service } = loadService(async () => [missingCandle]);
    const candleStore = require('../src/services/historicalCandleStore');

    await candleStore.upsertCandles({ symbol: 'EURUSD', timeframe: '1h', candles: cachedCandles }, { storeDir });
    await candleStore.addCoveredRange({
      symbol: 'EURUSD',
      timeframe: '1h',
      from: start,
      to: end,
      finalityContract: 'mt5_closed_bars_v1',
    }, { storeDir });

    const result = await service.getCandlesWindow({
      symbol: 'EURUSD',
      timeframe: '1h',
      startTime: start,
      endTime: end,
    }, { storeDir, refreshTail: false });

    expect(result.candles.some((row) => row.time === missingTime)).toBe(true);
    expect(result.diagnostics.internalGapRepairs).toEqual([
      expect.objectContaining({
        from: missingTime,
        to: '2026-02-10T11:00:00.000Z',
        status: 'fetched',
        candleCount: 1,
      }),
    ]);
    expect(result.diagnostics.unresolvedInternalGaps).toEqual([]);
    expect(mt5Service.getCandles).toHaveBeenCalledTimes(1);
    expect(mt5Service.getCandles.mock.calls[0][2]).toEqual(new Date(missingTime));
    expect(mt5Service.getCandles.mock.calls[0][4]).toEqual(new Date('2026-02-10T11:00:00.000Z'));
  });

  test('keeps an unresolved internal gap invalid and cools down repeated empty MT5 requests', async () => {
    const start = new Date('2026-01-05T00:00:00.000Z');
    const end = new Date('2026-02-28T00:00:00.000Z');
    const missingTime = '2026-02-10T10:00:00.000Z';
    const cachedCandles = hourlyWeekdayCandles('2026-01-04T00:00:00.000Z', 8)
      .filter((row) => row.time !== missingTime);
    const { service, mt5Service } = loadService(async () => []);
    const candleStore = require('../src/services/historicalCandleStore');

    await candleStore.upsertCandles({ symbol: 'EURUSD', timeframe: '1h', candles: cachedCandles }, { storeDir });
    await candleStore.addCoveredRange({
      symbol: 'EURUSD',
      timeframe: '1h',
      from: start,
      to: end,
      finalityContract: 'mt5_closed_bars_v1',
    }, { storeDir });

    const first = await service.getCandlesWindow({
      symbol: 'EURUSD',
      timeframe: '1h',
      startTime: start,
      endTime: end,
    }, { storeDir, refreshTail: false });
    const second = await service.getCandlesWindow({
      symbol: 'EURUSD',
      timeframe: '1h',
      startTime: start,
      endTime: end,
    }, { storeDir, refreshTail: false });

    expect(first.diagnostics.internalGapRepairs).toEqual([
      expect.objectContaining({ from: missingTime, status: 'empty', candleCount: 0 }),
    ]);
    expect(first.diagnostics.unresolvedInternalGaps).toEqual([
      expect.objectContaining({ from: missingTime }),
    ]);
    expect(second.diagnostics.internalGapRepairs).toEqual([
      expect.objectContaining({ from: missingTime, status: 'cooldown' }),
    ]);
    expect(second.diagnostics.unresolvedInternalGaps).toEqual([
      expect.objectContaining({ from: missingTime }),
    ]);
    expect(mt5Service.getCandles).toHaveBeenCalledTimes(1);
  });

  test('uses the symbol market calendar before attempting internal holiday-gap repair', async () => {
    const allCandles = hourlyWeekdayCandles('2025-10-05T00:00:00.000Z', 14);
    const cachedCandles = allCandles.filter((row) => {
      const date = row.time.slice(0, 10);
      const hour = new Date(row.time).getUTCHours();
      if (date === '2025-11-27' && hour >= 21) return false;
      if (date === '2025-12-24' && hour >= 20) return false;
      if (date === '2025-12-25') return false;
      return true;
    });
    const start = new Date(cachedCandles[0].time);
    const end = new Date(new Date(cachedCandles.at(-1).time).getTime() + 60 * 60 * 1000);
    const { service, mt5Service } = loadService(async () => []);
    const candleStore = require('../src/services/historicalCandleStore');

    await candleStore.upsertCandles({ symbol: 'XAUUSD', timeframe: '1h', candles: cachedCandles }, { storeDir });
    await candleStore.addCoveredRange({
      symbol: 'XAUUSD',
      timeframe: '1h',
      from: start,
      to: end,
      finalityContract: 'mt5_closed_bars_v1',
    }, { storeDir });

    const result = await service.getCandlesWindow({
      symbol: 'XAUUSD',
      timeframe: '1h',
      startTime: start,
      endTime: end,
    }, { storeDir, refreshTail: false });

    expect(result.diagnostics.internalGapRepairs).toEqual([]);
    expect(result.diagnostics.unresolvedInternalGaps).toEqual([]);
    expect(mt5Service.getCandles).not.toHaveBeenCalled();
  });

  test('deduplicates concurrent requests for the same MT5 window', async () => {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const { service, mt5Service } = loadService(async () => {
      await gate;
      return [candle('2026-04-01T00:00:00.000Z', 100)];
    });
    const args = {
      symbol: 'EURUSD',
      timeframe: '5m',
      startTime: new Date('2026-04-01T00:00:00.000Z'),
      endTime: new Date('2026-04-01T00:05:00.000Z'),
    };
    const first = service.getCandlesWindow(args, { storeDir });
    const second = service.getCandlesWindow(args, { storeDir });
    expect(service.getInFlightWindowCount()).toBe(1);
    release();
    const [left, right] = await Promise.all([first, second]);
    expect(left).toEqual(right);
    expect(mt5Service.getCandles).toHaveBeenCalledTimes(1);
    expect(service.getInFlightWindowCount()).toBe(0);
  });
});
