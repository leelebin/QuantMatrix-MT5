const fs = require('fs');
const os = require('os');
const path = require('path');

const tempDirs = [];

function getByPath(doc, key) {
  return String(key).split('.').reduce((value, part) => (value == null ? undefined : value[part]), doc);
}

function matchesQuery(doc, query = {}) {
  return Object.entries(query).every(([key, value]) => {
    const actual = getByPath(doc, key);
    if (value && typeof value === 'object' && !Array.isArray(value) && Object.prototype.hasOwnProperty.call(value, '$gt')) {
      return actual > value.$gt;
    }
    return actual === value;
  });
}

function sortRecords(records, sortSpec = {}) {
  const fields = Object.entries(sortSpec);
  return [...records].sort((left, right) => {
    for (const [field, direction] of fields) {
      const leftValue = getByPath(left, field);
      const rightValue = getByPath(right, field);
      if (leftValue === rightValue) continue;
      if (leftValue > rightValue) return direction;
      return -direction;
    }
    return 0;
  });
}

function projectRecord(record, projection = null) {
  if (!projection || typeof projection !== 'object') return { ...record };
  const includeFields = Object.entries(projection)
    .filter(([, include]) => include)
    .map(([field]) => field);
  if (!includeFields.length) return { ...record };

  return includeFields.reduce((projected, field) => {
    if (Object.prototype.hasOwnProperty.call(record, field)) {
      projected[field] = record[field];
    }
    return projected;
  }, {});
}

function createDb(records) {
  let nextId = records.length + 1;
  return {
    findOne: jest.fn(async (query) => records.find((record) => matchesQuery(record, query)) || null),
    find: jest.fn((query = {}, projection = null) => {
      const cursor = {
        _sortSpec: {},
        _skip: 0,
        _limit: null,
        sort: jest.fn((sortSpec) => {
          cursor._sortSpec = sortSpec;
          return cursor;
        }),
        limit: jest.fn((limit) => {
          cursor._limit = limit;
          return cursor;
        }),
        skip: jest.fn((skip) => {
          cursor._skip = skip;
          return cursor;
        }),
        async exec() {
          let result = sortRecords(
            records.filter((record) => matchesQuery(record, query)),
            cursor._sortSpec
          );
          if (Number.isFinite(Number(cursor._skip)) && Number(cursor._skip) > 0) {
            result = result.slice(Number(cursor._skip));
          }
          if (Number.isFinite(Number(cursor._limit)) && Number(cursor._limit) > 0) {
            result = result.slice(0, Number(cursor._limit));
          }
          return result.map((record) => projectRecord(record, projection));
        },
        then(onFulfilled, onRejected) {
          return cursor.exec().then(onFulfilled, onRejected);
        },
        catch(onRejected) {
          return cursor.exec().catch(onRejected);
        },
      };
      return cursor;
    }),
    count: jest.fn(async (query = {}) => records.filter((record) => matchesQuery(record, query)).length),
    insert: jest.fn(async (doc) => {
      const stored = {
        _id: doc._id || `symbol-custom-backtest-${nextId++}`,
        ...doc,
      };
      records.push(stored);
      return stored;
    }),
    remove: jest.fn(async (query) => {
      const removed = records.filter((record) => matchesQuery(record, query));
      const remaining = records.filter((record) => !matchesQuery(record, query));
      records.splice(0, records.length, ...remaining);
      return removed.length;
    }),
  };
}

function mockStrategyClasses() {
  const strategyMocks = {
    TrendFollowingStrategy: jest.fn(),
    MeanReversionStrategy: jest.fn(),
    BreakoutStrategy: jest.fn(),
    MomentumStrategy: jest.fn(),
    MultiTimeframeStrategy: jest.fn(),
    VolumeFlowHybridStrategy: jest.fn(),
  };

  Object.entries(strategyMocks).forEach(([name, mockFn]) => {
    jest.doMock(`../src/strategies/${name}`, () => mockFn, { virtual: true });
  });

  return strategyMocks;
}

function attachClosedOnlyDiagnostics(candleSets = {}) {
  Object.values(candleSets || {}).forEach((candles) => {
    if (!Array.isArray(candles)) return;
    Object.defineProperty(candles, 'cacheDiagnostics', {
      value: {
        finality: {
          contract: 'mt5_closed_bars_v1',
          closedOnly: true,
          coveragePolicy: 'last_closed_bar_end',
        },
      },
      configurable: true,
    });
  });
  return candleSets;
}

function loadService({
  symbolCustoms = [],
  backtests = [],
  registryLogics = {},
  historicalCandles = null,
  historicalFinalityVerified = true,
} = {}) {
  jest.resetModules();
  const detailDir = fs.mkdtempSync(path.join(os.tmpdir(), 'symbol-custom-backtest-details-'));
  const snapshotDir = fs.mkdtempSync(path.join(os.tmpdir(), 'symbol-custom-backtest-snapshots-'));
  tempDirs.push(detailDir);
  tempDirs.push(snapshotDir);
  process.env.SYMBOL_CUSTOM_BACKTEST_DETAILS_DIR = detailDir;
  process.env.BACKTEST_SNAPSHOT_STORE_DIR = snapshotDir;

  const symbolCustomRecords = symbolCustoms.map((record) => ({ ...record }));
  const backtestRecords = backtests.map((record) => ({ ...record }));
  const symbolCustomsDb = createDb(symbolCustomRecords);
  const symbolCustomBacktestsDb = createDb(backtestRecords);
  const backtestEngine = { runBacktest: jest.fn(), run: jest.fn() };
  const tradeExecutor = { executeTrade: jest.fn() };
  const paperTradingService = { submitSymbolCustomSignal: jest.fn(), _executePaperTrade: jest.fn() };
  const riskManager = { calculateLotSize: jest.fn(), validateTrade: jest.fn() };
  const historicalProvider = jest.fn(async () => {
    const provided = historicalCandles || { setup: [], entry: [], higher: [] };
    return historicalFinalityVerified ? attachClosedOnlyDiagnostics(provided) : provided;
  });
  const symbolCustomCandleProviderService = {
    SYMBOL_CUSTOM_ENTRY_TIMEFRAME_REQUIRED: 'SYMBOL_CUSTOM_ENTRY_TIMEFRAME_REQUIRED',
    SYMBOL_CUSTOM_BACKTEST_DATE_RANGE_REQUIRED: 'SYMBOL_CUSTOM_BACKTEST_DATE_RANGE_REQUIRED',
    SYMBOL_CUSTOM_BACKTEST_CANDLES_NOT_FOUND: 'SYMBOL_CUSTOM_BACKTEST_CANDLES_NOT_FOUND',
    buildCandleProviderForSymbolCustom: jest.fn(() => historicalProvider),
    getSymbolCustomCandles: historicalProvider,
    normalizeTimeframe: jest.fn((timeframe) => timeframe),
  };
  const strategyMocks = mockStrategyClasses();
  const getSymbolCustomLogic = jest.fn((logicName) => {
    if (logicName === 'PLACEHOLDER_SYMBOL_CUSTOM') {
      return {
        name: 'PLACEHOLDER_SYMBOL_CUSTOM',
        analyze: jest.fn(() => ({
          signal: 'NONE',
          reason: 'Placeholder SymbolCustom has no active trading logic',
        })),
      };
    }
    return registryLogics[logicName] || null;
  });

  jest.doMock('../src/config/db', () => ({
    symbolCustomsDb,
    symbolCustomBacktestsDb,
  }));
  jest.doMock('../src/services/backtestEngine', () => backtestEngine, { virtual: true });
  jest.doMock('../src/services/tradeExecutor', () => tradeExecutor);
  jest.doMock('../src/services/paperTradingService', () => paperTradingService);
  jest.doMock('../src/services/riskManager', () => riskManager);
  jest.doMock('../src/services/symbolCustomCandleProviderService', () => symbolCustomCandleProviderService);
  jest.doMock('../src/symbolCustom/registry', () => ({
    getSymbolCustomLogic,
  }));

  const service = require('../src/services/symbolCustomBacktestService');
  const detailStore = require('../src/services/symbolCustomBacktestDetailStore');
  return {
    service,
    detailStore,
    detailDir,
    records: {
      symbolCustoms: symbolCustomRecords,
      backtests: backtestRecords,
    },
    db: {
      symbolCustomsDb,
      symbolCustomBacktestsDb,
    },
    backtestEngine,
    tradeExecutor,
    paperTradingService,
    riskManager,
    symbolCustomCandleProviderService,
    historicalProvider,
    getSymbolCustomLogic,
    strategyMocks,
  };
}

describe('symbolCustomBacktestService', () => {
  afterEach(() => {
    jest.dontMock('../src/config/db');
    jest.dontMock('../src/services/backtestEngine');
    jest.dontMock('../src/services/tradeExecutor');
    jest.dontMock('../src/services/paperTradingService');
    jest.dontMock('../src/services/riskManager');
    jest.dontMock('../src/services/symbolCustomCandleProviderService');
    jest.dontMock('../src/symbolCustom/registry');
    [
      'TrendFollowingStrategy',
      'MeanReversionStrategy',
      'BreakoutStrategy',
      'MomentumStrategy',
      'MultiTimeframeStrategy',
      'VolumeFlowHybridStrategy',
    ].forEach((name) => {
      jest.dontMock(`../src/strategies/${name}`);
    });
    while (tempDirs.length) {
      fs.rmSync(tempDirs.pop(), { recursive: true, force: true });
    }
    delete process.env.SYMBOL_CUSTOM_BACKTEST_DETAILS_DIR;
    delete process.env.BACKTEST_SNAPSHOT_STORE_DIR;
  });

  test('cancellation exits without creating a failed or zero-trade history result', async () => {
    const harness = loadService();
    const controller = new AbortController();
    controller.abort('operator stop');

    await expect(harness.service.runSymbolCustomBacktest({
      symbolCustomId: 'cancelled-before-start',
      options: { abortSignal: controller.signal },
    })).rejects.toEqual(expect.objectContaining({
      code: 'SYMBOL_CUSTOM_BACKTEST_CANCELLED',
      cancelled: true,
    }));
    expect(harness.records.backtests).toHaveLength(0);
  });

  test('placeholder logic returns stub result and saves a backtest record', async () => {
    const { service, records } = loadService({
      symbolCustoms: [
        {
          _id: 'sc-1',
          symbol: 'USDJPY',
          symbolCustomName: 'USDJPY_JPY_MACRO_REVERSAL_V1',
          logicName: 'PLACEHOLDER_SYMBOL_CUSTOM',
          timeframes: { setupTimeframe: '15m', entryTimeframe: '5m', higherTimeframe: '1h' },
          parameters: { lookbackBars: 50 },
        },
      ],
    });

    const backtest = await service.runSymbolCustomBacktest({
      symbolCustomId: 'sc-1',
      startDate: '2026-01-01',
      endDate: '2026-05-01',
      initialBalance: 500,
      parameters: { lookbackBars: 34 },
      costModel: { spreadPips: 1.2 },
    });

    expect(backtest).toEqual(expect.objectContaining({
      _id: expect.any(String),
      symbol: 'USDJPY',
      symbolCustomId: 'sc-1',
      symbolCustomName: 'USDJPY_JPY_MACRO_REVERSAL_V1',
      logicName: 'PLACEHOLDER_SYMBOL_CUSTOM',
      mode: 'symbolCustom',
      status: 'stub',
      message: service.PHASE_1_PLACEHOLDER_BACKTEST_MESSAGE,
      trades: [],
      equityCurve: [],
      parameters: { lookbackBars: 34 },
      costModel: { spreadPips: 1.2 },
      summary: {
        trades: 0,
        wins: 0,
        losses: 0,
        netPnl: 0,
        grossWin: 0,
        grossLoss: 0,
        profitFactor: null,
        winRate: null,
        avgR: null,
        maxDrawdown: 0,
        maxSingleLoss: 0,
        maxWin: 0,
        rejectedSignals: 0,
      },
      completedAt: expect.any(Date),
      createdAt: expect.any(Date),
      updatedAt: expect.any(Date),
    }));
    expect(records.backtests).toHaveLength(1);
    expect(records.backtests[0]._id).toBe(backtest._id);
  });

  test('missing logic returns clear error', async () => {
    const { service } = loadService({
      symbolCustoms: [
        {
          _id: 'sc-missing-logic',
          symbol: 'GBPJPY',
          symbolCustomName: 'GBPJPY_UNKNOWN',
          logicName: 'UNKNOWN_SYMBOL_CUSTOM',
        },
      ],
    });

    await expect(service.runSymbolCustomBacktest({
      symbolCustomId: 'sc-missing-logic',
      startDate: '2026-01-01',
      endDate: '2026-05-01',
      initialBalance: 500,
    })).rejects.toMatchObject({
      statusCode: 400,
      message: service.SYMBOL_CUSTOM_LOGIC_NOT_REGISTERED,
      details: expect.arrayContaining([
        expect.objectContaining({ field: 'logicName' }),
      ]),
    });
  });

  test('non-placeholder logic without candles and historical disabled returns clear error', async () => {
    const { service } = loadService({
      symbolCustoms: [
        {
          _id: 'sc-needs-candles',
          symbol: 'GBPJPY',
          symbolCustomName: 'GBPJPY_MOCK',
          logicName: 'MOCK_SYMBOL_CUSTOM',
        },
      ],
      registryLogics: {
        MOCK_SYMBOL_CUSTOM: {
          name: 'MOCK_SYMBOL_CUSTOM',
          analyze: jest.fn(),
        },
      },
    });

    await expect(service.runSymbolCustomBacktest({
      symbolCustomId: 'sc-needs-candles',
      startDate: '2026-01-01',
      endDate: '2026-05-01',
      initialBalance: 500,
      options: { useHistoricalCandles: false },
    })).rejects.toMatchObject({
      statusCode: 400,
      message: service.SYMBOL_CUSTOM_BACKTEST_CANDLES_REQUIRED,
    });
  });

  test('non-placeholder historical backtest requires date range', async () => {
    const { service, historicalProvider } = loadService({
      symbolCustoms: [
        {
          _id: 'sc-needs-dates',
          symbol: 'GBPJPY',
          symbolCustomName: 'GBPJPY_MOCK',
          logicName: 'MOCK_SYMBOL_CUSTOM',
          timeframes: { entryTimeframe: '5m' },
        },
      ],
      registryLogics: {
        MOCK_SYMBOL_CUSTOM: {
          name: 'MOCK_SYMBOL_CUSTOM',
          analyze: jest.fn(),
        },
      },
    });

    await expect(service.runSymbolCustomBacktest({
      symbolCustomId: 'sc-needs-dates',
      initialBalance: 500,
      options: { useHistoricalCandles: true },
    })).rejects.toMatchObject({
      statusCode: 400,
      message: service.SYMBOL_CUSTOM_BACKTEST_DATE_RANGE_REQUIRED,
    });
    expect(historicalProvider).not.toHaveBeenCalled();
  });

  test('historical provider not found returns clear error', async () => {
    const { service, historicalProvider } = loadService({
      symbolCustoms: [
        {
          _id: 'sc-no-history',
          symbol: 'GBPJPY',
          symbolCustomName: 'GBPJPY_MOCK',
          logicName: 'MOCK_SYMBOL_CUSTOM',
          timeframes: { entryTimeframe: '5m' },
        },
      ],
      registryLogics: {
        MOCK_SYMBOL_CUSTOM: {
          name: 'MOCK_SYMBOL_CUSTOM',
          analyze: jest.fn(),
        },
      },
    });

    await expect(service.runSymbolCustomBacktest({
      symbolCustomId: 'sc-no-history',
      startDate: '2026-01-01',
      endDate: '2026-01-02',
      initialBalance: 500,
      options: { useHistoricalCandles: true },
    })).rejects.toMatchObject({
      statusCode: 400,
      message: service.SYMBOL_CUSTOM_BACKTEST_CANDLES_NOT_FOUND,
      reasonCode: service.SYMBOL_CUSTOM_BACKTEST_CANDLES_NOT_FOUND,
      hint: expect.stringContaining('requires 5m entry candles'),
      details: [
        expect.objectContaining({
          field: 'candles.entry',
          entryTimeframe: '5m',
          entryCandles: 0,
        }),
      ],
    });
    expect(historicalProvider).toHaveBeenCalledWith({
      symbol: 'GBPJPY',
      timeframes: { entryTimeframe: '5m' },
      startDate: '2026-01-01',
      endDate: '2026-01-02',
      limit: undefined,
    });
  });

  test('mock non-placeholder logic can complete a profitable backtest and save result', async () => {
    const analyze = jest.fn(async (context) => (context.currentIndex === 0
      ? { signal: 'BUY', confidence: 0.8, sl: 95, tp: 110, reason: 'mock buy' }
      : { signal: 'NONE' }));
    const historicalCandles = {
      setup: [],
      entry: [
        { time: '2026-01-01T00:00:00.000Z', open: 100, high: 101, low: 99, close: 100 },
        { time: '2026-01-01T00:05:00.000Z', open: 100, high: 110, low: 99, close: 109 },
      ],
      higher: [],
    };
    const {
      service,
      detailStore,
      records,
      getSymbolCustomLogic,
      historicalProvider,
      symbolCustomCandleProviderService,
    } = loadService({
      historicalCandles,
      symbolCustoms: [
        {
          _id: 'sc-profitable',
          symbol: 'USDJPY',
          symbolCustomName: 'USDJPY_MOCK',
          logicName: 'MOCK_SYMBOL_CUSTOM',
          timeframes: { setupTimeframe: '15m', entryTimeframe: '5m', higherTimeframe: '1h' },
          parameters: { lookbackBars: 12 },
          riskConfig: { maxRiskPerTradePct: 1 },
        },
      ],
      registryLogics: {
        MOCK_SYMBOL_CUSTOM: {
          name: 'MOCK_SYMBOL_CUSTOM',
          analyze,
        },
      },
    });

    const backtest = await service.runSymbolCustomBacktest({
      symbolCustomId: 'sc-profitable',
      startDate: '2026-01-01',
      endDate: '2026-01-02',
      initialBalance: 1000,
      parameters: { lookbackBars: 20 },
      costModel: { spread: 0, commissionPerTrade: 0, slippage: 0 },
    });

    expect(getSymbolCustomLogic).toHaveBeenCalledWith('MOCK_SYMBOL_CUSTOM');
    expect(symbolCustomCandleProviderService.buildCandleProviderForSymbolCustom).toHaveBeenCalled();
    expect(historicalProvider).toHaveBeenCalled();
    expect(analyze).toHaveBeenCalledWith(expect.objectContaining({
      scope: 'backtest',
      symbol: 'USDJPY',
      symbolCustomId: 'sc-profitable',
      symbolCustomName: 'USDJPY_MOCK',
      logicName: 'MOCK_SYMBOL_CUSTOM',
    }));
    expect(backtest.status).toBe('completed');
    expect(backtest.validity).toEqual(expect.objectContaining({
      valid: true,
      finality: expect.objectContaining({ verified: true, status: 'verified' }),
    }));
    expect(backtest.dataSnapshot.verificationStatus).toBe('verified');
    expect(backtest.finalBalance).toBeGreaterThan(1000);
    expect(backtest.summary.trades).toBe(1);
    expect(backtest.summary.netPnl).toBeGreaterThan(0);
    expect(backtest.summary).toEqual(expect.objectContaining({
      rawSignals: 1,
      openedSignals: 1,
      rejectedSignals: 0,
      warnings: expect.arrayContaining([
        expect.objectContaining({ reasonCode: 'ZERO_COST_BACKTEST' }),
      ]),
    }));
    expect(backtest.trades[0]).toEqual(expect.objectContaining({
      exitReason: 'TP_HIT',
      positionSizingMode: 'BROKER_LOT_RISK_BASED',
      lotSize: 0.01,
      aggressiveMinLotApplied: true,
      executionScore: 0.8,
    }));
    expect(backtest.costModelUsed).toEqual(expect.objectContaining({
      spread: 0,
      commissionPerTrade: 0,
      slippage: 0,
      scenario: 'baseline',
      entryDelayBars: 0,
    }));
    expect(records.backtests).toHaveLength(1);
    expect(records.backtests[0]).not.toHaveProperty('trades');
    expect(records.backtests[0]).not.toHaveProperty('equityCurve');
    expect(records.backtests[0]).not.toHaveProperty('chartData');
    expect(fs.existsSync(detailStore.getDetailFilePath(backtest._id))).toBe(true);

    await expect(service.getSymbolCustomBacktest(backtest._id)).resolves.toEqual(expect.objectContaining({
      _id: backtest._id,
      trades: expect.arrayContaining([
        expect.objectContaining({ exitReason: 'TP_HIT' }),
      ]),
      equityCurve: expect.any(Array),
      chartData: expect.objectContaining({ source: 'symbolCustom' }),
    }));
  });

  test('non-placeholder BUY without confidence is saved as execution gate rejection', async () => {
    const analyze = jest.fn(async (context) => (context.currentIndex === 0
      ? { signal: 'BUY', sl: 95, tp: 110, reason: 'mock buy without confidence' }
      : { signal: 'NONE' }));
    const { service, records } = loadService({
      historicalCandles: {
        entry: [
          { time: '2026-01-01T00:00:00.000Z', open: 100, high: 101, low: 99, close: 100 },
          { time: '2026-01-01T00:05:00.000Z', open: 100, high: 110, low: 99, close: 109 },
        ],
      },
      symbolCustoms: [
        {
          _id: 'sc-rejected-score',
          symbol: 'USDJPY',
          symbolCustomName: 'USDJPY_MOCK',
          logicName: 'MOCK_SYMBOL_CUSTOM',
          timeframes: { entryTimeframe: '5m' },
          riskConfig: { maxRiskPerTradePct: 1 },
        },
      ],
      registryLogics: {
        MOCK_SYMBOL_CUSTOM: {
          name: 'MOCK_SYMBOL_CUSTOM',
          analyze,
        },
      },
    });

    const backtest = await service.runSymbolCustomBacktest({
      symbolCustomId: 'sc-rejected-score',
      startDate: '2026-01-01',
      endDate: '2026-01-02',
      initialBalance: 1000,
    });

    expect(backtest.status).toBe('completed');
    expect(backtest.trades).toHaveLength(0);
    expect(backtest.summary).toEqual(expect.objectContaining({
      rawSignals: 1,
      openedSignals: 0,
      rejectedSignals: 1,
    }));
    expect(backtest.summary.rejectedSignalDetails[0]).toEqual(expect.objectContaining({
      reasonCode: 'EXECUTION_SCORE_TOO_LOW',
      reasonText: 'Execution score too low: 0.00 < 0.60',
      executionScore: 0,
      minExecutionScore: 0.6,
    }));
    expect(records.backtests[0].summary.rejectedSignalDetails).toHaveLength(1);
    expect(records.backtests[0]).not.toHaveProperty('trades');
    expect(records.backtests[0]).not.toHaveProperty('equityCurve');
    expect(records.backtests[0]).not.toHaveProperty('chartData');
  });

  test('formal single entry persists native valuation identity and cash P/L', async () => {
    const contract = require('./helpers/brokerValuationFixture')();
    const { service } = loadService({
      historicalCandles: { entry: [
        { time: '2026-01-01T00:00:00Z', open: 100, high: 101, low: 99, close: 100 },
        { time: '2026-01-01T00:05:00Z', open: 100, high: 110, low: 99, close: 109 },
      ], setup: [], higher: [] },
      symbolCustoms: [{ _id: 'sc-native', symbol: 'US30', symbolCustomName: 'NATIVE_FIXTURE',
        logicName: 'NATIVE_FIXTURE', timeframes: { entryTimeframe: '5m' }, riskConfig: { maxRiskPerTradePct: 1 } }],
      registryLogics: { NATIVE_FIXTURE: { name: 'NATIVE_FIXTURE', analyze: async (context) => context.currentIndex === 0
        ? { signal: 'BUY', confidence: 1, sl: 95, tp: 110 } : { signal: 'NONE' } } },
    });
    const result = await service.runSymbolCustomBacktest({ symbolCustomId: 'sc-native',
      startDate: '2026-01-01', endDate: '2026-01-02', initialBalance: 1000,
      costModel: { spread: 0, slippage: 0, commissionPerTrade: 0 },
      options: { brokerValuationContract: contract, requireBrokerValuationContract: true } });
    expect(result.status).toBe('completed');
    expect(result.simulationContract.executionContract.valuationContract).toEqual(contract);
    expect(result.trades).toHaveLength(1);
    expect(result.trades[0].valuationContract).toEqual(contract);
    expect(result.trades[0].pnl).toBeCloseTo(10 * result.trades[0].lotSize);
    await expect(service.runSymbolCustomBacktest({ symbolCustomId: 'sc-native',
      options: { requireBrokerValuationContract: true } })).rejects.toThrow('BROKER_VALUATION_CONTRACT_REQUIRED');
  });

  test('large chart uses a windowed candle snapshot while preserving full raw candle metadata', async () => {
    const analyze = jest.fn(async (context) => (context.currentIndex === 0
      ? { signal: 'BUY', confidence: 0.8, sl: 95, tp: 110, reason: 'compact storage buy' }
      : { signal: 'NONE' }));
    const entry = [
      { time: '2026-01-01T00:00:00.000Z', open: 100, high: 101, low: 99, close: 100 },
      { time: '2026-01-01T00:05:00.000Z', open: 100, high: 102, low: 99, close: 101 },
      { time: '2026-01-01T00:10:00.000Z', open: 101, high: 103, low: 100, close: 102 },
      { time: '2026-01-01T00:15:00.000Z', open: 102, high: 104, low: 101, close: 103 },
      { time: '2026-01-01T00:20:00.000Z', open: 103, high: 105, low: 102, close: 104 },
      { time: '2026-01-01T00:25:00.000Z', open: 104, high: 110, low: 103, close: 109 },
    ];
    const { service } = loadService({
      historicalCandles: { entry },
      symbolCustoms: [
        {
          _id: 'sc-compact-storage',
          symbol: 'USDJPY',
          symbolCustomName: 'USDJPY_COMPACT',
          logicName: 'MOCK_SYMBOL_CUSTOM',
          timeframes: { entryTimeframe: '5m' },
          riskConfig: { maxRiskPerTradePct: 1 },
        },
      ],
      registryLogics: {
        MOCK_SYMBOL_CUSTOM: {
          name: 'MOCK_SYMBOL_CUSTOM',
          analyze,
        },
      },
    });

    const backtest = await service.runSymbolCustomBacktest({
      symbolCustomId: 'sc-compact-storage',
      startDate: '2026-01-01',
      endDate: '2026-01-02',
      initialBalance: 1000,
      options: {
        initialChartWindowCandles: 3,
        maxStoredChartCandles: 3,
        maxStoredEquityPoints: 3,
      },
    });

    expect(backtest.summary.trades).toBe(1);
    expect(backtest.trades).toHaveLength(1);
    expect(backtest.chartData.candles).toHaveLength(3);
    expect(backtest.chartData.windowing).toEqual(expect.objectContaining({
      enabled: true,
      totalCandleCount: 6,
      loadedCandleCount: 3,
    }));
    expect(backtest.equityCurve).toHaveLength(3);
    expect(backtest.summary.seriesStorage).toEqual(expect.objectContaining({
      downsampled: true,
      windowedCandles: true,
      originalCandleCount: 6,
      storedCandleCount: 3,
    }));
  });

  test('candleProvider can provide candles for non-placeholder logic', async () => {
    const analyze = jest.fn(async (context) => (context.currentIndex === 0
      ? { signal: 'SELL', confidence: 0.8, sl: 105, tp: 90, reason: 'mock sell' }
      : { signal: 'NONE' }));
    const candleProvider = jest.fn(async () => attachClosedOnlyDiagnostics({
      entry: [
        { time: '2026-01-01T00:00:00.000Z', open: 100, high: 101, low: 99, close: 100 },
        { time: '2026-01-01T00:05:00.000Z', open: 100, high: 101, low: 90, close: 91 },
      ],
    }));
    const { service } = loadService({
      symbolCustoms: [
        {
          _id: 'sc-provider',
          symbol: 'AUDUSD',
          symbolCustomName: 'AUDUSD_MOCK',
          logicName: 'MOCK_SYMBOL_CUSTOM',
          timeframes: { entryTimeframe: '5m' },
        },
      ],
      registryLogics: {
        MOCK_SYMBOL_CUSTOM: {
          name: 'MOCK_SYMBOL_CUSTOM',
          analyze,
        },
      },
    });

    const backtest = await service.runSymbolCustomBacktest({
      symbolCustomId: 'sc-provider',
      startDate: '2026-01-01',
      endDate: '2026-01-02',
      initialBalance: 1000,
      candleProvider,
    });

    expect(candleProvider).toHaveBeenCalledWith({
      symbol: 'AUDUSD',
      timeframes: { entryTimeframe: '5m' },
      startDate: '2026-01-01',
      endDate: '2026-01-02',
      limit: undefined,
    });
    expect(backtest.status).toBe('completed');
    expect(backtest.trades[0].side).toBe('SELL');
    expect(backtest.trades[0].exitReason).toBe('TP_HIT');
  });

  test('historical provider can supply setup entry and higher candles for runner execution', async () => {
    const analyze = jest.fn(async (context) => (context.currentIndex === 0
      ? { signal: 'BUY', confidence: 0.8, sl: 95, tp: 110, reason: 'historical buy' }
      : { signal: 'NONE' }));
    const historicalCandles = {
      setup: [
        { time: '2026-01-01T00:00:00.000Z', open: 100, high: 101, low: 99, close: 100 },
      ],
      entry: [
        { time: '2026-01-01T00:00:00.000Z', open: 100, high: 101, low: 99, close: 100 },
        { time: '2026-01-01T00:05:00.000Z', open: 100, high: 110, low: 99, close: 109 },
      ],
      higher: [
        { time: '2026-01-01T00:00:00.000Z', open: 100, high: 101, low: 99, close: 100 },
      ],
    };
    const { service, historicalProvider, symbolCustomCandleProviderService, records } = loadService({
      historicalCandles,
      symbolCustoms: [
        {
          _id: 'sc-history',
          symbol: 'USDJPY',
          symbolCustomName: 'USDJPY_HISTORY_MOCK',
          logicName: 'MOCK_SYMBOL_CUSTOM',
          timeframes: { setupTimeframe: '15m', entryTimeframe: '5m', higherTimeframe: '1h' },
          riskConfig: { maxRiskPerTradePct: 1 },
        },
      ],
      registryLogics: {
        MOCK_SYMBOL_CUSTOM: {
          name: 'MOCK_SYMBOL_CUSTOM',
          analyze,
        },
      },
    });

    const backtest = await service.runSymbolCustomBacktest({
      symbolCustomId: 'sc-history',
      startDate: '2026-01-01',
      endDate: '2026-01-02',
      initialBalance: 1000,
    });

    expect(symbolCustomCandleProviderService.buildCandleProviderForSymbolCustom).toHaveBeenCalledWith(expect.objectContaining({
      _id: 'sc-history',
      symbol: 'USDJPY',
    }));
    expect(historicalProvider).toHaveBeenCalledWith({
      symbol: 'USDJPY',
      timeframes: { setupTimeframe: '15m', entryTimeframe: '5m', higherTimeframe: '1h' },
      startDate: '2026-01-01',
      endDate: '2026-01-02',
      limit: undefined,
    });
    expect(backtest.status).toBe('completed');
    expect(backtest.summary.trades).toBe(1);
    expect(backtest.trades[0].exitReason).toBe('TP_HIT');
    expect(backtest.validity).toEqual(expect.objectContaining({ valid: true }));
    expect(backtest.dataSnapshot).toEqual(expect.objectContaining({ snapshotId: expect.any(String) }));
    expect(backtest.dataSnapshot).toEqual(expect.objectContaining({
      schemaVersion: 2,
      verificationStatus: 'verified',
      datasets: expect.arrayContaining([
        expect.objectContaining({
          finality: expect.objectContaining({
            contract: 'mt5_closed_bars_v1',
            closedOnly: true,
          }),
        }),
      ]),
    }));
    expect(backtest.simulationContract).toEqual(expect.objectContaining({
      version: 'v2_next_bar_open',
      executionMode: 'strategy_only',
    }));
    expect(backtest.timeContract).toEqual(expect.objectContaining({ version: 'canonical_epoch_utc_v2' }));
    expect(backtest.researchIdentity).toEqual(expect.any(String));
    const snapshot = await require('../src/services/backtestSnapshotService')
      .getSnapshot(backtest.dataSnapshot.snapshotId);
    expect(snapshot.validity.finality).toEqual(expect.objectContaining({
      verified: true,
      status: 'verified',
    }));
    expect(snapshot.datasets[0].quality.requestedRange).toEqual({
      from: '2026-01-01T00:00:00.000Z',
      to: '2026-01-03T00:00:00.000Z',
    });
    expect(records.backtests[0]).toEqual(expect.objectContaining({
      validity: expect.objectContaining({ valid: true }),
      dataSnapshot: expect.objectContaining({ snapshotId: expect.any(String) }),
      simulationContract: expect.objectContaining({
        version: 'v2_next_bar_open',
        executionMode: 'strategy_only',
      }),
      researchIdentity: expect.any(String),
    }));
  });

  test('fails closed when the production historical provider omits MT5 closed-bar provenance', async () => {
    const analyze = jest.fn(async () => ({
      signal: 'BUY', confidence: 0.8, sl: 95, tp: 110, reason: 'must not run',
    }));
    const { service } = loadService({
      historicalFinalityVerified: false,
      historicalCandles: {
        entry: [
          { time: '2026-01-01T00:00:00.000Z', open: 100, high: 101, low: 99, close: 100 },
          { time: '2026-01-01T00:05:00.000Z', open: 100, high: 101, low: 99, close: 100 },
        ],
      },
      symbolCustoms: [{
        _id: 'sc-history-unverified',
        symbol: 'US30',
        symbolCustomName: 'US30_HISTORY_UNVERIFIED',
        logicName: 'MOCK_SYMBOL_CUSTOM',
        timeframes: { entryTimeframe: '5m' },
      }],
      registryLogics: { MOCK_SYMBOL_CUSTOM: { name: 'MOCK_SYMBOL_CUSTOM', analyze } },
    });

    const backtest = await service.runSymbolCustomBacktest({
      symbolCustomId: 'sc-history-unverified',
      startDate: '2026-01-01',
      endDate: '2026-01-02',
      initialBalance: 1000,
    });

    expect(backtest.status).toBe('invalid_data');
    expect(backtest.validity).toEqual(expect.objectContaining({
      valid: false,
      promotionEligible: false,
      finality: expect.objectContaining({ verified: false, status: 'legacy_unverified' }),
    }));
    expect(backtest.validity.errors).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'snapshot_finality_unverified' }),
    ]));
    expect(backtest.dataSnapshot.verificationStatus).toBe('legacy_unverified');
    expect(analyze).not.toHaveBeenCalled();
  });

  test('request-body candles cannot self-attest closed-bar provenance or execute', async () => {
    const analyze = jest.fn(async () => ({
      signal: 'BUY', confidence: 0.8, sl: 95, tp: 110, reason: 'must not run',
    }));
    const { service, historicalProvider } = loadService({
      symbolCustoms: [{
        _id: 'sc-body-unverified',
        symbol: 'US30',
        symbolCustomName: 'US30_BODY_UNVERIFIED',
        logicName: 'MOCK_SYMBOL_CUSTOM',
        timeframes: { entryTimeframe: '5m' },
      }],
      registryLogics: { MOCK_SYMBOL_CUSTOM: { name: 'MOCK_SYMBOL_CUSTOM', analyze } },
    });
    const candles = attachClosedOnlyDiagnostics({
      entry: [
        { time: '2026-01-01T00:00:00.000Z', open: 100, high: 101, low: 99, close: 100 },
        { time: '2026-01-01T00:05:00.000Z', open: 100, high: 101, low: 99, close: 100 },
      ],
    });

    const backtest = await service.runSymbolCustomBacktest({
      symbolCustomId: 'sc-body-unverified',
      startDate: '2026-01-01',
      endDate: '2026-01-02',
      initialBalance: 1000,
      candles,
    });

    expect(backtest.status).toBe('invalid_data');
    expect(backtest.validity.errors).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'snapshot_finality_unverified' }),
    ]));
    expect(analyze).not.toHaveBeenCalled();
    expect(historicalProvider).not.toHaveBeenCalled();
  });

  test('real USDJPY_JPY_MACRO_REVERSAL_V1 can run through SymbolCustom backtest service with mock historical candles', async () => {
    const UsdjpyJpyMacroReversalV1 = require('../src/symbolCustom/logics/UsdjpyJpyMacroReversalV1');
    const logic = new UsdjpyJpyMacroReversalV1();
    const entry = [];
    let previousClose = 150;
    for (let index = 0; index < 48; index += 1) {
      const close = previousClose - 0.16;
      entry.push({
        time: new Date(Date.UTC(2026, 0, 1, 0, index * 5)).toISOString(),
        open: previousClose,
        high: Math.max(previousClose, close) + 0.08,
        low: Math.min(previousClose, close) - 0.08,
        close,
        volume: 100 + index,
      });
      previousClose = close;
    }
    const last = entry[entry.length - 1];
    entry[entry.length - 1] = {
      ...last,
      open: last.close - 0.08,
      low: last.close - 0.2,
      high: last.close + 0.08,
      close: last.close,
    };

    const {
      service,
      backtestEngine,
      strategyMocks,
      tradeExecutor,
      paperTradingService,
      riskManager,
    } = loadService({
      historicalCandles: { setup: entry, entry, higher: entry },
      symbolCustoms: [
        {
          _id: 'sc-usdjpy-real',
          symbol: 'USDJPY',
          symbolCustomName: 'USDJPY_JPY_MACRO_REVERSAL_V1',
          logicName: 'USDJPY_JPY_MACRO_REVERSAL_V1',
          timeframes: { setupTimeframe: '15m', entryTimeframe: '5m', higherTimeframe: '1h' },
          riskConfig: { maxRiskPerTradePct: 1 },
        },
      ],
      registryLogics: {
        USDJPY_JPY_MACRO_REVERSAL_V1: logic,
      },
    });

    const backtest = await service.runSymbolCustomBacktest({
      symbolCustomId: 'sc-usdjpy-real',
      startDate: '2026-01-01',
      endDate: '2026-01-02',
      initialBalance: 1000,
      parameters: { impulseAtrMultiplier: 1.2 },
    });

    expect(backtest.status).toBe('completed');
    expect(backtest.summary.trades).toBeGreaterThanOrEqual(0);
    expect(backtestEngine.runBacktest).not.toHaveBeenCalled();
    expect(backtestEngine.run).not.toHaveBeenCalled();
    expect(tradeExecutor.executeTrade).not.toHaveBeenCalled();
    expect(paperTradingService.submitSymbolCustomSignal).not.toHaveBeenCalled();
    expect(riskManager.calculateLotSize).not.toHaveBeenCalled();
    Object.values(strategyMocks).forEach((StrategyClass) => {
      expect(StrategyClass).not.toHaveBeenCalled();
    });
  });

  test('list, get, and delete backtests work', async () => {
    const { service } = loadService({
      backtests: [
        {
          _id: 'bt-1',
          symbol: 'USDJPY',
          symbolCustomId: 'sc-1',
          symbolCustomName: 'A',
          logicName: 'LOGIC_A',
          mode: 'symbolCustom',
          status: 'stub',
          summary: { trades: 1, netPnl: 5 },
          chartData: { candles: [{ close: 1 }] },
          equityCurve: [{ equity: 505 }],
          trades: [{ pnl: 5 }],
          createdAt: new Date('2026-01-01'),
        },
        {
          _id: 'bt-2',
          symbol: 'AUDUSD',
          symbolCustomId: 'sc-2',
          symbolCustomName: 'B',
          logicName: 'LOGIC_B',
          mode: 'symbolCustom',
          status: 'stub',
          summary: { trades: 2, netPnl: 10 },
          chartData: { candles: [{ close: 2 }] },
          equityCurve: [{ equity: 510 }],
          trades: [{ pnl: 10 }],
          createdAt: new Date('2026-01-02'),
        },
        {
          _id: 'bt-3',
          symbol: 'USDJPY',
          symbolCustomId: 'sc-3',
          symbolCustomName: 'C',
          logicName: 'LOGIC_C',
          mode: 'symbolCustom',
          status: 'completed',
          summary: { trades: 3, netPnl: 15 },
          chartData: { candles: [{ close: 3 }] },
          equityCurve: [{ equity: 515 }],
          trades: [{ pnl: 15 }],
          createdAt: new Date('2026-01-03'),
        },
      ],
    });

    const listed = await service.listSymbolCustomBacktests({ symbol: 'usdjpy', limit: 1 });
    expect(listed).toEqual([
      expect.objectContaining({ _id: 'bt-3', symbol: 'USDJPY', summary: { trades: 3, netPnl: 15 } }),
    ]);
    expect(listed[0]).not.toHaveProperty('chartData');
    expect(listed[0]).not.toHaveProperty('equityCurve');
    expect(listed[0]).not.toHaveProperty('trades');

    const page = await service.listSymbolCustomBacktestsPage({ symbol: 'usdjpy', page: 2, pageSize: 1 });
    expect(page).toEqual({
      backtests: [expect.objectContaining({ _id: 'bt-1', symbol: 'USDJPY' })],
      pagination: {
        page: 2,
        pageSize: 1,
        total: 2,
        totalPages: 2,
        hasMore: false,
      },
    });

    await expect(service.getSymbolCustomBacktest('bt-2')).resolves.toEqual(expect.objectContaining({
      _id: 'bt-2',
      symbol: 'AUDUSD',
      chartData: { candles: [{ close: 2 }] },
      equityCurve: [{ equity: 510 }],
      trades: [{ pnl: 10 }],
    }));
    await expect(service.getSymbolCustomBacktest('missing-detail-summary')).resolves.toBeNull();
    await expect(service.deleteSymbolCustomBacktest('bt-1')).resolves.toEqual(expect.objectContaining({
      _id: 'bt-1',
    }));
    await expect(service.getSymbolCustomBacktest('bt-1')).resolves.toBeNull();
  });

  test('getById returns lightweight summary when detail file is missing and delete removes detail file when present', async () => {
    const analyze = jest.fn(async (context) => (context.currentIndex === 0
      ? { signal: 'BUY', confidence: 0.8, sl: 95, tp: 110, reason: 'delete detail buy' }
      : { signal: 'NONE' }));
    const { service, detailStore } = loadService({
      historicalCandles: {
        entry: [
          { time: '2026-01-01T00:00:00.000Z', open: 100, high: 101, low: 99, close: 100 },
          { time: '2026-01-01T00:05:00.000Z', open: 100, high: 110, low: 99, close: 109 },
        ],
      },
      backtests: [
        {
          _id: 'bt-summary-only',
          symbol: 'USDJPY',
          symbolCustomId: 'sc-summary',
          symbolCustomName: 'SUMMARY_ONLY',
          logicName: 'SUMMARY_ONLY',
          mode: 'symbolCustom',
          status: 'completed',
          summary: { trades: 7, netPnl: 12 },
          createdAt: new Date('2026-01-04'),
        },
      ],
      symbolCustoms: [
        {
          _id: 'sc-delete-detail',
          symbol: 'USDJPY',
          symbolCustomName: 'USDJPY_DELETE_DETAIL',
          logicName: 'MOCK_SYMBOL_CUSTOM',
          timeframes: { entryTimeframe: '5m' },
          riskConfig: { maxRiskPerTradePct: 1 },
        },
      ],
      registryLogics: {
        MOCK_SYMBOL_CUSTOM: {
          name: 'MOCK_SYMBOL_CUSTOM',
          analyze,
        },
      },
    });

    await expect(service.getSymbolCustomBacktest('bt-summary-only')).resolves.toEqual(expect.objectContaining({
      _id: 'bt-summary-only',
      summary: { trades: 7, netPnl: 12 },
    }));

    const backtest = await service.runSymbolCustomBacktest({
      symbolCustomId: 'sc-delete-detail',
      startDate: '2026-01-01',
      endDate: '2026-01-02',
      initialBalance: 1000,
    });
    const detailPath = detailStore.getDetailFilePath(backtest._id);
    expect(fs.existsSync(detailPath)).toBe(true);

    await expect(service.deleteSymbolCustomBacktest(backtest._id)).resolves.toEqual(expect.objectContaining({
      _id: backtest._id,
      trades: expect.any(Array),
    }));
    expect(fs.existsSync(detailPath)).toBe(false);
  });

  test('does not call old backtestEngine, six strategy classes, tradeExecutor, paperTradingService, or riskManager', async () => {
    const { service, backtestEngine, strategyMocks, tradeExecutor, paperTradingService, riskManager } = loadService({
      symbolCustoms: [
        {
          _id: 'sc-1',
          symbol: 'USDJPY',
          symbolCustomName: 'USDJPY_PLACEHOLDER',
          logicName: 'PLACEHOLDER_SYMBOL_CUSTOM',
        },
      ],
    });

    await service.runSymbolCustomBacktest({
      symbolCustomId: 'sc-1',
      startDate: '2026-01-01',
      endDate: '2026-05-01',
      initialBalance: 500,
    });

    expect(backtestEngine.runBacktest).not.toHaveBeenCalled();
    expect(backtestEngine.run).not.toHaveBeenCalled();
    expect(tradeExecutor.executeTrade).not.toHaveBeenCalled();
    expect(paperTradingService.submitSymbolCustomSignal).not.toHaveBeenCalled();
    expect(paperTradingService._executePaperTrade).not.toHaveBeenCalled();
    expect(riskManager.calculateLotSize).not.toHaveBeenCalled();
    expect(riskManager.validateTrade).not.toHaveBeenCalled();
    Object.values(strategyMocks).forEach((StrategyClass) => {
      expect(StrategyClass).not.toHaveBeenCalled();
    });
  });
});
