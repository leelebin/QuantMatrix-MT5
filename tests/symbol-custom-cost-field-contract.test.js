jest.mock('../src/config/db', () => ({}));
const runner = require('../src/services/symbolCustomBacktestRunnerService');
const contracts = require('../src/utils/brokerValuationContract');
const coreCosts = require('../src/utils/backtestCostModel');

const unsupported = ['spreadPrice', 'slippagePrice', 'spreadPips', 'slippagePips',
  'commissionPerLot', 'commissionPerSide', 'fixedFeePerTrade', 'swap', 'fee',
  'swapLongPerLotPerDay', 'swapShortPerLotPerDay'];

test.each(unsupported)('rejects unsupported SymbolCustom %s before normalization, including zero', (field) => {
  for (const value of [0, -2, null, false]) {
    expect(() => runner.normalizeCostModel({ spread: 1, [field]: value })).toThrow(`COST_FIELD_UNSUPPORTED:${field}`);
    expect(() => contracts.assertNativeSimulationSupported({ brokerValuationContract: {} }, {
      costModel: { [field]: value },
    })).toThrow(`BROKER_VALUATION_COST_FIELD_UNSUPPORTED:${field}`);
  }
});

test('preserves supported SymbolCustom costs and benign provenance metadata', () => {
  expect(runner.normalizeCostModel({ spread: 2, slippage: 1, commissionPerTrade: 0.5, source: 'fixture' }))
    .toEqual({ spread: 2, slippage: 1, commissionPerTrade: 0.5 });
});

test('single SymbolCustom simulation rejects costs before any strategy observation', async () => {
  const logic = { analyze: jest.fn() };
  await expect(runner.runSymbolCustomBacktestSimulation({ logic,
    symbolCustom: { symbol: 'US30' }, candles: {}, costModel: { swapLongPerLotPerDay: -2 },
  })).rejects.toThrow('COST_FIELD_UNSUPPORTED:swapLongPerLotPerDay');
  expect(logic.analyze).not.toHaveBeenCalled();
});

test('shared SymbolCustom request rejects raw combo costs before fetching candles', async () => {
  const shared = require('../src/services/sharedPortfolioBacktest');
  const fetchCandles = jest.fn();
  await expect(shared.runSharedPortfolioBacktest({
    combinations: [{ source: 'symbolCustom', symbol: 'US30', costModel: { swapShortPerLotPerDay: -1 } }], fetchCandles,
  })).rejects.toThrow('COST_FIELD_UNSUPPORTED:swapShortPerLotPerDay');
  expect(fetchCandles).not.toHaveBeenCalled();
});

test('core-engine swap contract remains a distinct supported implementation', () => {
  const { costModel } = coreCosts.resolveCostModel({ requestCostModel: { swapLongPerLotPerDay: -2 } });
  expect(costModel.swapLongPerLotPerDay).toBe(-2);
});
