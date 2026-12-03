'use strict';

// Offline valuation only. No broker/service/database imports or global instrument mutation.
const crypto = require('crypto');
const VERSION = 'broker_linear_valuation_v1';
const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const positive = (v) => finite(v) && v > 0;
const close = (a, b) => Math.abs(a - b) <= Math.max(1e-10, Math.abs(a) * 1e-8);
const stable = (v) => JSON.stringify(v, Object.keys(v).sort());
const digest = (v) => crypto.createHash('sha256').update(stable(v)).digest('hex');
const fail = (code) => { const error = new Error(code); error.code = code; throw error; };

function verifyBrokerValuationContract(contract, symbol) {
  if (!contract || typeof contract !== 'object' || Array.isArray(contract)) fail('BROKER_VALUATION_CONTRACT_REQUIRED');
  const { contractId, ...payload } = contract;
  if (contractId !== `bvc_${digest(payload)}` || payload.version !== VERSION) fail('BROKER_VALUATION_IDENTITY_MISMATCH');
  if (payload.symbol !== symbol || payload.brokerSymbol !== symbol) fail('BROKER_VALUATION_SYMBOL_MISMATCH');
  if (payload.status !== 'diagnostic_only' || payload.historicalApplicability !== 'UNATTESTED'
      || payload.model !== 'linear_tick_value_per_lot') fail('BROKER_VALUATION_EVIDENCE_STATUS_INVALID');
  if (!/^[a-f0-9]{64}$/.test(payload.sourceReceiptSha256) || !/^[a-f0-9]{16}$/.test(payload.accountRef)
      || !Number.isFinite(Date.parse(payload.observedAtUtc))) fail('BROKER_VALUATION_SOURCE_IDENTITY_REQUIRED');
  if (!payload.accountCurrency || payload.accountCurrency !== payload.profitCurrency || payload.tradeCalcMode !== 2) {
    fail('BROKER_VALUATION_LINEAR_SAME_CURRENCY_CFD_REQUIRED');
  }
  for (const key of ['point', 'tickSize', 'tickValue', 'tickValueProfit', 'tickValueLoss',
    'contractSize', 'volumeMin', 'volumeStep', 'volumeMax']) {
    if (!positive(payload[key])) fail(`BROKER_VALUATION_${key.toUpperCase()}_INVALID`);
  }
  if (!Number.isInteger(payload.digits) || payload.digits < 0 || payload.digits > 10
      || payload.volumeMin > payload.volumeMax || payload.volumeStep > payload.volumeMax
      || !close(payload.volumeMin / payload.volumeStep, Math.round(payload.volumeMin / payload.volumeStep))
      || !close(payload.volumeMax / payload.volumeStep, Math.round(payload.volumeMax / payload.volumeStep))
      || !close(payload.point, 10 ** -payload.digits)
      || !close(payload.tickValue, payload.tickValueProfit) || !close(payload.tickValue, payload.tickValueLoss)
      || !close(payload.tickValue / payload.tickSize, payload.contractSize)) {
    fail('BROKER_VALUATION_INCONSISTENT_LINEAR_SPEC');
  }
  return Object.freeze({ ...contract });
}

function createBrokerValuationContract({ receipt, sourceReceiptSha256, symbol } = {}) {
  if (receipt?.status !== 'BROKER_EVIDENCE_COLLECTED' || receipt.accountIdentityVerified !== true
      || receipt.terminalIsolated !== true || receipt.terminalAlgoTradingEnabled !== false || receipt.tradeCalls !== 0) {
    fail('BROKER_VALUATION_AUTHENTICATED_READ_ONLY_RECEIPT_REQUIRED');
  }
  const spec = receipt.instrumentSpecs?.[symbol];
  if (!spec) fail('BROKER_VALUATION_SYMBOL_SPEC_REQUIRED');
  const payload = {
    version: VERSION, status: 'diagnostic_only', historicalApplicability: 'UNATTESTED',
    model: 'linear_tick_value_per_lot', symbol, brokerSymbol: spec.name,
    sourceReceiptSha256, accountRef: receipt.accountRef, observedAtUtc: receipt.collectedAtUtc,
    accountCurrency: receipt.currency, profitCurrency: spec.currency_profit, tradeCalcMode: spec.trade_calc_mode,
    point: spec.point, digits: spec.digits, tickSize: spec.trade_tick_size,
    tickValue: spec.trade_tick_value, tickValueProfit: spec.trade_tick_value_profit,
    tickValueLoss: spec.trade_tick_value_loss, contractSize: spec.trade_contract_size,
    volumeMin: spec.volume_min, volumeStep: spec.volume_step, volumeMax: spec.volume_max,
  };
  return verifyBrokerValuationContract({ ...payload, contractId: `bvc_${digest(payload)}` }, symbol);
}

function resolveValuationInstrument(instrument, symbol, options = {}) {
  if (options.brokerValuationContract == null) {
    if (options.requireBrokerValuationContract === true) fail('BROKER_VALUATION_CONTRACT_REQUIRED');
    return instrument;
  }
  const contract = verifyBrokerValuationContract(options.brokerValuationContract, symbol);
  if (options.accountCurrency && options.accountCurrency !== contract.accountCurrency) fail('BROKER_VALUATION_ACCOUNT_CURRENCY_MISMATCH');
  if (!positive(instrument?.pipSize)) fail('BROKER_VALUATION_STRATEGY_PIP_UNIT_REQUIRED');
  return Object.freeze({ ...instrument, symbol, point: contract.point, digits: contract.digits,
    tickSize: contract.tickSize, tickValue: contract.tickValue,
    pipValue: instrument.pipSize * contract.tickValue / contract.tickSize,
    contractSize: contract.contractSize, minLot: contract.volumeMin, lotStep: contract.volumeStep,
    maxLot: contract.volumeMax, brokerValuationContract: contract });
}

function valuationEvidence(instrument) {
  return instrument?.brokerValuationContract || {
    version: 'static_instrument_valuation_v1', status: 'STATIC_UNATTESTED',
    historicalApplicability: 'UNATTESTED', symbol: instrument?.symbol || null,
  };
}

function freezeValuationOptions(symbol, options = {}) {
  if (!options.brokerValuationContract) {
    if (options.requireBrokerValuationContract === true) fail('BROKER_VALUATION_CONTRACT_REQUIRED');
    return {};
  }
  const contract = verifyBrokerValuationContract(options.brokerValuationContract, symbol);
  if (options.accountCurrency && options.accountCurrency !== contract.accountCurrency) fail('BROKER_VALUATION_ACCOUNT_CURRENCY_MISMATCH');
  return Object.freeze({ brokerValuationContract: contract, requireBrokerValuationContract: true,
    accountCurrency: contract.accountCurrency });
}

function assertSupportedSymbolCustomCostFields(costModel, prefix = 'SYMBOL_CUSTOM_COST_FIELD_UNSUPPORTED') {
  // These are real cost fields understood by other routes, not harmless metadata.
  // Presence, including an explicit zero, cannot imply support in this runner.
  for (const key of ['spreadPrice', 'slippagePrice', 'spreadPips', 'slippagePips',
    'commissionPerLot', 'commissionPerSide', 'fixedFeePerTrade', 'swap', 'fee',
    'swapLongPerLotPerDay', 'swapShortPerLotPerDay']) {
    if (Object.prototype.hasOwnProperty.call(costModel || {}, key)) fail(`${prefix}:${key}`);
  }
}

function assertNativeSimulationSupported(instrument, { exitPlan, costModel, priceLevels = [] } = {}) {
  const contract = instrument?.brokerValuationContract;
  if (!contract) return;
  if (exitPlan?.partials?.length) fail('BROKER_VALUATION_PARTIAL_EXECUTION_UNSUPPORTED');
  assertSupportedSymbolCustomCostFields(costModel, 'BROKER_VALUATION_COST_FIELD_UNSUPPORTED');
  if (priceLevels.some((price) => !positive(price)
      || !close(price / contract.tickSize, Math.round(price / contract.tickSize)))) {
    fail('BROKER_VALUATION_OFF_GRID_PROTECTIVE_PRICE');
  }
}

module.exports = { VERSION, createBrokerValuationContract, verifyBrokerValuationContract,
  resolveValuationInstrument, valuationEvidence, freezeValuationOptions, assertNativeSimulationSupported,
  assertSupportedSymbolCustomCostFields };
