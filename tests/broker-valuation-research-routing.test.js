jest.mock('../src/config/db', () => ({}));
jest.mock('../src/services/backtestEngine', () => ({}), { virtual: true });
jest.mock('../src/services/optimizerService', () => ({}), { virtual: true });
jest.mock('../src/models/ResearchRun', () => ({ create: jest.fn(), update: jest.fn(), findById: jest.fn(), exposeHoldout: jest.fn() }));
jest.mock('../src/models/SymbolCustom', () => ({ findById: jest.fn() }));
jest.mock('../src/models/SymbolCustomOptimizerRun', () => ({ create: jest.fn(async (x) => x) }));
jest.mock('../src/models/RiskProfile', () => ({ getActive: jest.fn(async () => ({})), getStrategyDailyStop: () => ({ enabled: false }) }));
jest.mock('../src/symbolCustom/registry', () => ({ getSymbolCustomLogic: () => ({ name: 'FIXTURE', analyze: () => ({ signal: 'NONE' }) }) }));
jest.mock('../src/services/symbolCustomBacktestRunnerService', () => ({ runSymbolCustomBacktestSimulation: jest.fn() }));
jest.mock('../src/services/symbolCustomCandleProviderService', () => ({ buildCandleProviderForSymbolCustom: jest.fn() }));
jest.mock('../src/services/backtestSnapshotService', () => ({ createSnapshot: jest.fn(), readExecutableSnapshot: jest.fn() }));
jest.mock('../src/services/researchTrialLedgerService', () => ({ writeLedger: jest.fn(async () => ({ sha256: 'fixture' })) }));
const model = require('../src/models/ResearchRun');
const runner = require('../src/services/symbolCustomBacktestRunnerService');
const provider = require('../src/services/symbolCustomCandleProviderService');
const snapshots = require('../src/services/backtestSnapshotService');
const optimizer = require('../src/services/symbolCustomOptimizerService');
const research = require('../src/services/walkForwardResearchService');
const contractFixture = require('./helpers/brokerValuationFixture');

test('optimizer freezes valuation in every fold, identity and persisted replay context; no promotion or holdout', async () => {
  const contract = contractFixture();
  const custom = { _id: 'fixture', symbol: 'US30', symbolCustomName: 'FIXTURE', logicName: 'FIXTURE',
    parameterSchema: [], parameters: {}, timeframes: { entryTimeframe: '5m' } };
  const candles = Array.from({ length: 365 * 4 }, (_, i) => ({ time: new Date(Date.UTC(2025, 0, 1, i * 6)).toISOString(),
    open: 100, high: 102, low: 98, close: 100 }));
  require('../src/models/SymbolCustom').findById.mockResolvedValue(custom);
  provider.buildCandleProviderForSymbolCustom.mockReturnValue(async () => ({ candles: { entry: candles } }));
  snapshots.createSnapshot.mockResolvedValue({ snapshotId: 'frozen-fixture', validity: { valid: true } });
  snapshots.readExecutableSnapshot.mockResolvedValue({ datasets: { entry: candles } });
  runner.runSymbolCustomBacktestSimulation.mockResolvedValue({ trades: [], summary: { totalTrades: 20,
    netPnl: 10, profitFactor: 1.5, winRate: 60, maxDrawdownPercent: 1, finalBalance: 510 } });
  let saved;
  model.create.mockImplementation(async (x) => { saved = { ...x, _id: 'research-fixture' }; return saved; });
  model.update.mockImplementation(async (_, patch) => { saved = { ...saved, ...patch }; return saved; });
  await optimizer.createOptimizerRun({ symbolCustomId: 'fixture', startDate: '2025-01-01', endDate: '2026-01-01',
    options: { brokerValuationContract: contract, requireBrokerValuationContract: true } });
  expect(runner.runSymbolCustomBacktestSimulation).toHaveBeenCalledTimes(6);
  const requests = runner.runSymbolCustomBacktestSimulation.mock.calls.map(([request]) => request);
  expect(requests[1].candles).toBe(requests[2].candles);
  expect(requests[3].candles).toBe(requests[4].candles);
  for (const request of requests) {
    expect(request.candles.entry).toEqual(candles.filter(candle => candle.time < request.options.tradeEndTime));
  }
  for (const [request] of runner.runSymbolCustomBacktestSimulation.mock.calls) {
    expect(request.options.brokerValuationContract).toEqual(contract);
  }
  expect(saved.instrumentContract.valuationContract).toEqual(contract);
  expect(saved.executionContext.valuationOptions.brokerValuationContract).toEqual(contract);
  expect(saved.promotionEvidence.generation).toMatchObject({ status: 'blocked', reasonCode: 'VALUATION_HISTORY_UNATTESTED' });
  expect(saved.holdout.status).toBe('sealed');
  model.findById.mockResolvedValue(saved);
  await expect(research.runHoldout(saved._id)).rejects.toThrow('VALUATION_HISTORY_UNATTESTED');
  expect(model.exposeHoldout).not.toHaveBeenCalled();
});
