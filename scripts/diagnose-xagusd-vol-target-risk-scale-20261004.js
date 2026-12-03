'use strict';

// Synthetic, offline research diagnostic. Does not import the application runner,
// read market data, connect services, write reports, or change strategy settings.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '..');
const files = {
  logic: 'src/symbolCustom/logics/XagusdVolTargetTrendV1.js',
  runner: 'src/services/symbolCustomBacktestRunnerService.js',
  fixtures: 'tests/xagusd-vol-target-trend-v1.test.js',
};
const expectedHashes = {
  logic: '1e202362c5ee535bd0f451d99e8019df045d2f826498f184074094e7825cf40e',
  runner: '1e44cb3be54d22a0dbfa54e1319517b94f1e3ed0bee1d37e7af1e89dd610b563',
  fixtures: '8fbe2f35a7ddb77b0538ebc255abe36e6893262914b5ed1b8a33c0e66a4bb602',
};
const sources = {};
for (const [key, relative] of Object.entries(files)) {
  const bytes = fs.readFileSync(path.join(root, relative));
  assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), expectedHashes[key], `SOURCE_DRIFT:${key}`);
  sources[key] = bytes.toString('utf8');
}
function between(source, first, last) {
  const start = source.indexOf(first);
  const end = source.indexOf(last, start + first.length);
  assert(start >= 0 && end > start, `EXTRACTION_BOUNDARY:${first}`);
  return source.slice(start, end);
}
// Use the current strategy body with only its pure base class supplied locally.
// No module loader, process, network, filesystem or timers exist inside this VM.
assert.equal((sources.logic.match(/require\(/g) || []).length, 1);
const logicContext = { module: { exports: {} }, require: (name) => {
  assert.equal(name, '../BaseSymbolCustom');
  return class { constructor(meta = {}) { Object.assign(this, meta); } };
} };
vm.runInNewContext(sources.logic, logicContext, { timeout: 1000 });
const Logic = logicContext.module.exports;
const fixtureContext = {};
vm.runInNewContext(between(sources.fixtures, 'function buildTrendCandles(', "describe('XAGUSD_VOL_TARGET_TREND_V1'"), fixtureContext, { timeout: 1000 });

// Extract the unchanged whole sizing and entry functions. Only external boundary
// dependencies use deterministic doubles. This is not a full runner/native test.
const runnerContext = {
  assert,
  instrumentValuation: {
    calculateRiskPerLot: ({ entryPrice, slPrice, instrument }) => Math.abs(entryPrice - slPrice) * instrument.contractSize,
    normalizeLotSize: (lot, { instrument, aggressiveMinLot }) => Math.max(aggressiveMinLot ? instrument.minLot : 0, Math.floor((lot + 1e-10) / instrument.lotStep) * instrument.lotStep),
    calculatePlannedRiskAmount: ({ entryPrice, slPrice, lotSize, instrument }) => Math.abs(entryPrice - slPrice) * lotSize * instrument.contractSize,
    getMinLot: (instrument) => instrument.minLot,
    getLotStep: (instrument) => instrument.lotStep,
  },
  resolveBacktestInstrument: () => { throw new Error('UNFROZEN_INSTRUMENT'); },
  historicalExecutionKernel: { getEntryFill: ({ candle }) => ({ price: candle.open, spreadPrice: 0, slippagePrice: 0, spreadSource: 'synthetic' }) },
  resolveStopTakeProfit: (result) => ({ sl: result.sl, tp: result.tp }),
  validateProtectiveGeometry: ({ side, entryPrice, sl, tp }) => ({ valid: side === 'BUY' ? sl < entryPrice && entryPrice < tp : tp < entryPrice && entryPrice < sl }),
  symbolCustomBacktestManagementService: { resolveSignalExitPlan: () => null },
  require: (name) => {
    assert.equal(name, '../utils/brokerValuationContract');
    return { assertNativeSimulationSupported: () => {} };
  },
  toNumber: (value, fallback) => value == null || !Number.isFinite(Number(value)) ? fallback : Number(value),
  cloneValue: (value) => JSON.parse(JSON.stringify(value)),
  valuationEvidence: () => ({ status: 'SYNTHETIC_NOT_BROKER' }),
  getBarTime: (bar) => bar.time,
  toUtcHour: () => 12,
  toUtcDateKey: () => '2000-01-03',
  resolveSymbolCustomEntryThesisLevels: () => null,
};
vm.runInNewContext(between(sources.runner, 'function calculateQuantity(', 'function calculatePnl(')
  + between(sources.runner, 'function openTrade(', 'function closeTrade('), runnerContext, { timeout: 1000 });
assert(!sources.runner.includes('riskScale'), 'RUNNER_NOW_CONSUMES_RISK_SCALE_REVIEW_REQUIRED');
const rows = [];
for (const direction of ['BUY', 'SELL']) {
  const signals = [1, 0.5, 0.35].map((scale) => {
    const context = fixtureContext.buildContext({ direction, parameters: {
      minRiskScale: scale, maxRiskScale: scale, maxAtrRatio: 10,
    } });
    const signal = new Logic().analyze(context);
    assert.equal(signal.signal, direction);
    assert.equal(signal.metadata.riskScale, scale);
    return signal;
  });
  for (const signal of signals) {
    assert.equal(signal.entry, signals[0].entry);
    assert.equal(signal.sl, signals[0].sl);
    assert.equal(signal.tp, signals[0].tp);
  }
  const positions = signals.map((signal) => runnerContext.openTrade({
    symbolCustom: { symbol: 'XAGUSD', symbolCustomName: 'SYNTHETIC_SCALE_DIAGNOSTIC' },
    logicName: 'XAGUSD_VOL_TARGET_TREND_V1', result: signal,
    currentBar: { time: '2000-01-03T12:00:00Z', open: signal.entry }, currentIndex: 0,
    balance: 10000, riskPerTradePct: 1, costModel: {},
    instrument: { contractSize: 100, minLot: 0.01, lotStep: 0.01 },
  }));
  for (const [index, position] of positions.entries()) {
    assert(position);
    assert.equal(position.requestedRiskAmount, 100);
    assert.equal(position.quantity, positions[0].quantity);
    assert.equal(position.plannedRiskAmount, positions[0].plannedRiskAmount);
    assert.equal(position.aggressiveMinLotApplied, false);
    rows.push({ direction, emittedRiskScale: signals[index].metadata.riskScale,
      requestedRiskAmount: position.requestedRiskAmount, plannedRiskAmount: position.plannedRiskAmount,
      quantity: position.quantity, aggressiveMinLotApplied: position.aggressiveMinLotApplied });
  }
}
const sizingInput = { balance: 10000, entryPrice: 100, sl: 99, riskPerTradePct: 1,
  instrument: { contractSize: 100, minLot: 0.01, lotStep: 0.01 } };
const base = runnerContext.calculateQuantity(sizingInput);
const doubleStop = runnerContext.calculateQuantity({ ...sizingInput, sl: 98 });
const halfRisk = runnerContext.calculateQuantity({ ...sizingInput, riskPerTradePct: 0.5 });
assert.equal(base.quantity, 1);
assert.equal(doubleStop.quantity, 0.5);
assert.equal(doubleStop.requestedRiskAmount, 100);
assert.equal(halfRisk.quantity, 0.5);
assert.equal(halfRisk.requestedRiskAmount, 50);
console.log(JSON.stringify({
  identity: 'XAGUSD_VOL_TARGET_RISK_SCALE_SYNTHETIC_20261004',
  status: 'CONFIRMED_METADATA_SCALE_NOT_APPLIED_SINGLE_RUNNER',
  sourceHashes: expectedHashes, rows,
  controls: { widerStopReducesQuantity: true, explicitRiskPercentChangesBudget: true, minLotDidNotMaskScale: true },
  boundary: { marketDataRead: false, pnlComputed: false, brokerValidated: false,
    fullRunnerExecuted: false, deploymentOrTrading: false, productionSourceChanged: false },
}, null, 2));
