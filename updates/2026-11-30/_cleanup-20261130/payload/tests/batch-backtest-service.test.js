jest.mock('../src/services/backtestEngine', () => ({
  run: jest.fn(),
  persistPreparedResult: jest.fn(),
  getResult: jest.fn(),
}), { virtual: true });

jest.mock('../src/services/mt5Service', () => ({
  isConnected: jest.fn(),
  connect: jest.fn(),
  getCandles: jest.fn(),
}));

jest.mock('../src/services/strategyEngine', () => ({
  getStrategiesInfo: jest.fn(),
}), { virtual: true });

jest.mock('../src/models/Strategy', () => ({
  initDefaults: jest.fn(),
  findAll: jest.fn(),
}), { virtual: true });

jest.mock('../src/services/researchWorkerPoolService', () => ({
  isAvailable: jest.fn(() => false),
  runTask: jest.fn(),
}), { virtual: true });

jest.mock('../src/models/SymbolCustom', () => ({
  findAll: jest.fn(),
  findById: jest.fn(),
}));

jest.mock('../src/models/RiskProfile', () => ({
  getActive: jest.fn().mockResolvedValue(null),
  getStrategyDailyStop: jest.fn(() => ({ enabled: true, consecutiveLossesToStop: 3 })),
  getDefaultStrategyDailyStop: jest.fn(() => ({ enabled: true, consecutiveLossesToStop: 2 })),
}));

jest.mock('../src/services/strategyInstanceService', () => ({
  getStrategyInstance: jest.fn(),
}), { virtual: true });

jest.mock('../src/services/symbolCustomCandleProviderService', () => ({
  getSymbolCustomCandles: jest.fn(),
}));

jest.mock('../src/services/sharedPortfolioBacktest', () => ({
  runSharedPortfolioBacktest: jest.fn(),
}));

const mockJobs = new Map();
let mockJobCounter = 0;

jest.mock('../src/models/BatchBacktestJob', () => ({
  create: jest.fn(async (data) => {
    const job = { _id: `job-${++mockJobCounter}`, ...data };
    mockJobs.set(job._id, job);
    return job;
  }),
  findById: jest.fn(async (id) => mockJobs.get(id) || null),
  update: jest.fn(async (id, fields) => {
    const current = mockJobs.get(id);
    if (!current) return null;
    const next = { ...current, ...fields };
    mockJobs.set(id, next);
    return next;
  }),
  findAll: jest.fn(async () => Array.from(mockJobs.values()).reverse()),
  toSummary: jest.fn((job) => ({
    jobId: job._id,
    status: job.status,
    scope: job.scope,
    runModel: job.runModel,
    symbolCustomEnabled: job.symbolCustomEnabled === true,
    period: job.period,
    initialBalance: job.initialBalance,
    strategyScopeMode: job.strategyScopeMode,
    timeframeMode: job.timeframeMode,
    progress: job.progress || null,
    aggregate: job.aggregate || null,
    createdAt: job.createdAt,
    startedAt: job.startedAt || null,
    completedAt: job.completedAt || null,
  })),
}));

jest.mock('../src/config/instruments', () => ({
  getAllSymbols: jest.fn(),
}));

jest.mock('../src/config/strategyExecution', () => ({
  getStrategyExecutionConfig: jest.fn(),
}));

const backtestEngine = require('../src/services/backtestEngine');
const mt5Service = require('../src/services/mt5Service');
const strategyEngine = require('../src/services/strategyEngine');
const Strategy = require('../src/models/Strategy');
const SymbolCustom = require('../src/models/SymbolCustom');
const { getAllSymbols } = require('../src/config/instruments');
const { getStrategyExecutionConfig } = require('../src/config/strategyExecution');
const batchBacktestService = require('../src/services/batchBacktestService');
const researchWorkerPoolService = require('../src/services/researchWorkerPoolService');
const { getStrategyInstance } = require('../src/services/strategyInstanceService');
const { runSharedPortfolioBacktest } = require('../src/services/sharedPortfolioBacktest');

function createCandles(startIso, stepMinutes, count) {
  const startMs = new Date(startIso).getTime();
  const stepMs = stepMinutes * 60 * 1000;
  return Array.from({ length: count }, (_, index) => {
    const close = 1.1 + index * 0.0001;
    return {
      time: new Date(startMs + index * stepMs).toISOString(),
      open: close - 0.0002,
      high: close + 0.0003,
      low: close - 0.0003,
      close,
      tickVolume: 100 + index,
      spread: 12,
      volume: 100 + index,
    };
  });
}

async function waitForJobCompletion(jobId, timeoutMs = 3000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const job = mockJobs.get(jobId);
    if (job && (job.status === 'completed' || job.status === 'error')) {
      return job;
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('Timed out waiting for batch job completion');
}

describe('batch backtest service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockJobs.clear();
    mockJobCounter = 0;
    batchBacktestService.activeJobId = null;
    researchWorkerPoolService.isAvailable.mockReturnValue(false);
    researchWorkerPoolService.runTask.mockReset();

    mt5Service.isConnected.mockReturnValue(true);
    mt5Service.connect.mockResolvedValue(true);
    mt5Service.getCandles.mockResolvedValue(createCandles('2025-03-20T00:00:00.000Z', 60, 400));

    strategyEngine.getStrategiesInfo.mockReturnValue([
      { type: 'TrendFollowing', name: 'Trend Following', description: '', symbols: [] },
      { type: 'Momentum', name: 'Momentum', description: '', symbols: [] },
    ]);

    Strategy.initDefaults.mockResolvedValue();
    Strategy.findAll.mockResolvedValue([
      { name: 'TrendFollowing', enabled: true, symbols: ['EURUSD', 'USDJPY'], parameters: { ema_fast: 20 } },
      { name: 'Momentum', enabled: true, symbols: ['EURUSD', 'USDJPY'], parameters: { ema_period: 34 } },
    ]);
    SymbolCustom.findAll.mockResolvedValue([]);
    SymbolCustom.findById.mockResolvedValue(null);
    getStrategyInstance.mockImplementation(async (symbol, strategyName) => ({
      parameters: { seed: `${strategyName}:${symbol}` },
      enabled: true,
      source: 'instance',
    }));

    getAllSymbols.mockReturnValue(['EURUSD', 'USDJPY']);
    getStrategyExecutionConfig.mockImplementation((symbol, strategy) => ({
      symbol,
      strategyType: strategy,
      timeframe: '1h',
      higherTimeframe: null,
      entryTimeframe: null,
      riskParams: { riskPercent: 0.01, slMultiplier: 1.5, tpMultiplier: 3 },
    }));

    backtestEngine.getResult.mockResolvedValue({ backtestId: 'detail-1', trades: [] });
    backtestEngine.persistPreparedResult.mockResolvedValue({ backtestId: 'worker-child' });
    backtestEngine.run.mockImplementation(async ({ symbol, strategyType, batchJobId }) => ({
      backtestId: `${batchJobId}-${strategyType}-${symbol}`,
      summary: {
        totalTrades: 12,
        winRate: 0.58,
        profitFactor: 1.45,
        returnPercent: 6.2,
        maxDrawdownPercent: 4.1,
      },
      parameters: { testParam: 1 },
      parameterSource: { hasStoredParameters: true, hasRuntimeOverrides: false },
    }));
    runSharedPortfolioBacktest.mockResolvedValue({
      runModel: 'shared_portfolio',
      initialBalance: 10000,
      finalBalance: 10000,
      summary: {
        initialBalance: 10000,
        finalBalance: 10000,
        netProfitMoney: 0,
        returnPercent: 0,
        totalTrades: 0,
      },
      trades: [],
      equityCurve: [{ time: '2025-04-01T00:00:00.000Z', equity: 10000, balance: 10000 }],
      equityCurvePoints: 1,
      perStrategyContribution: [],
      perSymbolContribution: [],
      rejectedSignals: { noCapacity: 0, zeroSize: 0 },
      bust: { triggered: false },
      skipped: [],
      errors: [],
      combinationsUsed: [],
      combinationsRequested: 0,
      comboResults: [],
      maxConcurrentPositions: 0,
      costModelUsed: null,
    });
  });

  test('builds custom-only scope from paper-enabled SymbolCustom scope and forces shared portfolio mode', async () => {
    const paperCustoms = [
      {
        _id: 'sc-1',
        symbol: 'XAUUSD',
        symbolCustomName: 'XAUUSD_CUSTOM_A',
        logicName: 'XAUUSD_CUSTOM_A_LOGIC',
        paperEnabled: true,
        timeframes: { entryTimeframe: '5m' },
        parameters: { threshold: 1 },
      },
      {
        _id: 'sc-2',
        symbol: 'USDJPY',
        symbolCustomName: 'USDJPY_CUSTOM_B',
        registryLogicName: 'USDJPY_CUSTOM_B_LOGIC',
        paperEnabled: true,
        timeframes: { entryTimeframe: '15m' },
        parameters: { threshold: 2 },
      },
      {
        _id: 'sc-off',
        symbol: 'EURUSD',
        symbolCustomName: 'EURUSD_DISABLED',
        logicName: 'EURUSD_DISABLED_LOGIC',
        paperEnabled: false,
      },
    ];
    SymbolCustom.findAll.mockResolvedValue(paperCustoms);
    SymbolCustom.findById.mockImplementation(async (id) => paperCustoms.find((item) => item._id === id) || null);

    const job = await batchBacktestService.startJob({
      startDate: '2025-04-01',
      endDate: '2025-04-10',
      initialBalance: 10000,
      strategyScopeMode: 'paper_enabled_symbol_customs',
      runModel: 'independent',
    });

    const completedJob = await waitForJobCompletion(job._id);

    expect(SymbolCustom.findAll).toHaveBeenCalledWith({ paperEnabled: true });
    expect(job.runModel).toBe('shared_portfolio');
    expect(job.symbolCustomEnabled).toBe(true);
    expect(job.strategyScopeMode).toBe('paper_enabled_symbol_customs');
    expect(job.scope).toEqual(expect.objectContaining({
      source: 'symbolCustom',
      eligibilityRule: 'paper_enabled_symbol_customs',
      symbolCustomIds: ['sc-1', 'sc-2'],
      logicNames: ['XAUUSD_CUSTOM_A_LOGIC', 'USDJPY_CUSTOM_B_LOGIC'],
      symbols: ['XAUUSD', 'USDJPY'],
      strategies: ['XAUUSD_CUSTOM_A', 'USDJPY_CUSTOM_B'],
    }));
    expect(job.scope.assignmentsBySymbol).toEqual({
      XAUUSD: ['XAUUSD_CUSTOM_A'],
      USDJPY: ['USDJPY_CUSTOM_B'],
    });
    expect(runSharedPortfolioBacktest).toHaveBeenCalledWith(expect.objectContaining({
      combinations: [
        expect.objectContaining({
          source: 'symbolCustom',
          symbol: 'XAUUSD',
          strategy: 'XAUUSD_CUSTOM_A',
          symbolCustomId: 'sc-1',
          symbolCustom: expect.objectContaining({ paperEnabled: true }),
          options: expect.objectContaining({ strategyDailyStop: { enabled: true, consecutiveLossesToStop: 3 } }),
        }),
        expect.objectContaining({
          source: 'symbolCustom',
          symbol: 'USDJPY',
          strategy: 'USDJPY_CUSTOM_B',
          symbolCustomId: 'sc-2',
          symbolCustom: expect.objectContaining({ paperEnabled: true }),
          options: expect.objectContaining({ strategyDailyStop: { enabled: true, consecutiveLossesToStop: 3 } }),
        }),
      ],
    }));
    expect(completedJob.status).toBe('completed');
    expect(runSharedPortfolioBacktest).toHaveBeenCalledTimes(3);
    for (const [request] of runSharedPortfolioBacktest.mock.calls) {
      expect(request.combinations[0].options.strategyDailyStop.consecutiveLossesToStop).toBe(3);
    }
  });

  test('rejects custom batch jobs when no paper-enabled SymbolCustom records exist', async () => {
    SymbolCustom.findAll.mockResolvedValue([]);

    await expect(batchBacktestService.startJob({
      startDate: '2025-04-01',
      endDate: '2025-04-10',
      initialBalance: 10000,
      strategyScopeMode: 'paper_enabled_symbol_customs',
    })).rejects.toMatchObject({
      statusCode: 400,
      message: 'No paper-enabled SymbolCustom strategies are available for batch backtest. Enable paper on at least one SymbolCustom first.',
    });
  });

  test('persists the frozen valuation through all three SymbolCustom cost scenarios', async () => {
    const contract = require('./helpers/brokerValuationFixture')();
    const custom = { _id: 'us30-valuation', symbol: 'US30', symbolCustomName: 'US30_FIXTURE',
      logicName: 'MOCK', paperEnabled: true, timeframes: { entryTimeframe: '5m' }, parameters: {} };
    SymbolCustom.findAll.mockResolvedValue([custom]);
    SymbolCustom.findById.mockResolvedValue(custom);
    const job = await batchBacktestService.startJob({ startDate: '2025-04-01', endDate: '2025-04-10',
      strategyScopeMode: 'paper_enabled_symbol_customs',
      brokerValuationContracts: { US30: contract }, requireBrokerValuationContract: true });
    const completed = await waitForJobCompletion(job._id);
    expect(completed.status).toBe('completed');
    expect(completed.brokerValuationContracts.US30).toEqual(contract);
    expect(runSharedPortfolioBacktest).toHaveBeenCalledTimes(3);
    for (const [request] of runSharedPortfolioBacktest.mock.calls) {
      expect(request.combinations[0].options).toMatchObject({ brokerValuationContract: contract,
        requireBrokerValuationContract: true });
    }
  });

  test('keeps legacy symbolCustomEnabled requests compatible with custom scope', async () => {
    const paperCustoms = [
      {
        _id: 'sc-legacy',
        symbol: 'XAUUSD',
        symbolCustomName: 'XAUUSD_LEGACY_CUSTOM',
        logicName: 'XAUUSD_LEGACY_CUSTOM_LOGIC',
        paperEnabled: true,
        timeframes: { entryTimeframe: '5m' },
      },
    ];
    SymbolCustom.findAll.mockResolvedValue(paperCustoms);
    SymbolCustom.findById.mockImplementation(async (id) => paperCustoms.find((item) => item._id === id) || null);

    const job = await batchBacktestService.startJob({
      startDate: '2025-04-01',
      endDate: '2025-04-10',
      initialBalance: 10000,
      strategyScopeMode: 'enabled_assigned_only',
      symbolCustomEnabled: true,
      runModel: 'independent',
    });

    await waitForJobCompletion(job._id);

    expect(job.symbolCustomEnabled).toBe(true);
    expect(job.strategyScopeMode).toBe('paper_enabled_symbol_customs');
    expect(job.runModel).toBe('shared_portfolio');
    expect(job.scope).toEqual(expect.objectContaining({
      source: 'symbolCustom',
      symbolCustomIds: ['sc-legacy'],
      strategies: ['XAUUSD_LEGACY_CUSTOM'],
    }));
  });
});
