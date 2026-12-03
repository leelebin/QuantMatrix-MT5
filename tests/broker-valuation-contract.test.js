const valuation = require('../src/utils/instrumentValuation');
const { createBrokerValuationContract, resolveValuationInstrument, verifyBrokerValuationContract }
  = require('../src/utils/brokerValuationContract');
const receipt = () => ({ accountIdentityVerified: true, terminalIsolated: true,
  terminalAlgoTradingEnabled: false, tradeCalls: 0, status: 'BROKER_EVIDENCE_COLLECTED',
  accountRef: '1234567890abcdef', currency: 'USD', collectedAtUtc: '2026-09-12T01:39:49Z',
  instrumentSpecs: { US30: { name: 'US30', point: 0.1, digits: 1, trade_contract_size: 1,
    trade_tick_size: 0.1, trade_tick_value: 0.1, trade_tick_value_profit: 0.1,
    trade_tick_value_loss: 0.1, volume_min: 0.1, volume_step: 0.1, volume_max: 150,
    currency_profit: 'USD', trade_calc_mode: 2 } } });
const staticInstrument = { symbol: 'US30', point: 0.01, pipSize: 0.01, pipValue: 0.1,
  contractSize: 10, minLot: 0.01, lotStep: 0.01, historicalPriceBasis: 'bid' };
const make = (source = receipt()) => createBrokerValuationContract({ receipt: source,
  sourceReceiptSha256: 'a'.repeat(64), symbol: 'US30' });

test('freezes a broker/account/spec identity without upgrading historical evidence', () => {
  const contract = make();
  expect(Object.isFrozen(contract)).toBe(true);
  expect(contract.historicalApplicability).toBe('UNATTESTED');
  expect(contract.status).toBe('diagnostic_only');
  expect(verifyBrokerValuationContract(contract, 'US30')).toEqual(contract);
});
test('same observed fill and volume produce $4.70, not the static $47', () => {
  const native = resolveValuationInstrument(staticInstrument, 'US30', { brokerValuationContract: make() });
  const args = { type: 'SELL', entryPrice: 52660, exitPrice: 52613, lotSize: 0.1 };
  expect(valuation.calculateGrossProfitLoss({ ...args, instrument: staticInstrument })).toBeCloseTo(47);
  expect(valuation.calculateGrossProfitLoss({ ...args, instrument: native })).toBeCloseTo(4.7);
  expect(native.pipSize).toBe(0.01); // Keep the strategy-facing pip unit, not a broker point alias.
  expect(native.point).toBe(0.1);
  expect(valuation.normalizeLotSize(0.04, { instrument: native })).toBe(0.1);
  expect(staticInstrument.contractSize).toBe(10);
});
test.each([null, 0, -1, NaN, Infinity, true, '0.1'])('rejects invalid native numeric spec %p', (value) => {
  const r = receipt(); r.instrumentSpecs.US30.trade_tick_value = value;
  expect(() => make(r)).toThrow();
});
test('rejects asymmetric or currency-converted valuation instead of guessing a scalar', () => {
  const r = receipt(); r.instrumentSpecs.US30.trade_tick_value_loss = 0.2;
  expect(() => make(r)).toThrow();
  r.instrumentSpecs.US30.trade_tick_value_loss = 0.1; r.currency = 'EUR';
  expect(() => make(r)).toThrow();
});
test('rejects identity tampering and wrong symbol', () => {
  const c = make();
  expect(() => verifyBrokerValuationContract({ ...c, contractSize: 10 }, 'US30')).toThrow();
  expect(() => verifyBrokerValuationContract(c, 'NAS100')).toThrow();
});

test('rejects native partial/cost assumptions and off-grid prices instead of silently simulating them', () => {
  const { assertNativeSimulationSupported } = require('../src/utils/brokerValuationContract');
  const native = resolveValuationInstrument(staticInstrument, 'US30', { brokerValuationContract: make() });
  expect(() => assertNativeSimulationSupported(native, { exitPlan: { partials: [{ closeFraction: 0.4 }] } })).toThrow('PARTIAL_EXECUTION_UNSUPPORTED');
  expect(() => assertNativeSimulationSupported(native, { costModel: { commissionPerLot: 7 } })).toThrow('COST_FIELD_UNSUPPORTED');
  expect(() => assertNativeSimulationSupported(native, { priceLevels: [100.03] })).toThrow('OFF_GRID');
  expect(() => assertNativeSimulationSupported(native, { priceLevels: [100.1] })).not.toThrow();
  expect(() => assertNativeSimulationSupported(staticInstrument, { priceLevels: [100.03] })).not.toThrow();
});

test.each([['volume_min', 0.15], ['volume_max', 0.25]])('rejects %s off the volume step grid', (field, value) => {
  const r = receipt(); r.instrumentSpecs.US30[field] = value;
  expect(() => make(r)).toThrow('INCONSISTENT_LINEAR_SPEC');
});
test('broker-required runs fail closed without a frozen contract', () => {
  expect(() => resolveValuationInstrument(staticInstrument, 'US30', { requireBrokerValuationContract: true }))
    .toThrow('BROKER_VALUATION_CONTRACT_REQUIRED');
});
