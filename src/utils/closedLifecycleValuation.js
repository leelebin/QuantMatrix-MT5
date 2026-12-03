'use strict';

// Pure receipt validation. No broker, database, runtime configuration or I/O.
const { validateBrokerSettlement } = require('./brokerSettlementContract');
const { buildTradeAccountFields, readAccountField } = require('./tradeAccountIdentity');

const finite = (value) => typeof value === 'number' && Number.isFinite(value);
const positive = (value) => finite(value) && value > 0;
const equal = (left, right) => finite(left) && finite(right)
  && Math.abs(left - right) <= Math.max(1e-8, Math.max(Math.abs(left), Math.abs(right)) * 1e-8);

function reject(code) {
  throw Object.assign(new Error(code), { code });
}

function buildClosedLifecycleValuation(position = {}, snapshot = {}) {
  if (snapshot.brokerEvidenceVerified !== true || snapshot.pnlSource !== 'BROKER_EXACT_DEALS') {
    reject('LIFECYCLE_VERIFIED_SETTLEMENT_REQUIRED');
  }
  const validated = validateBrokerSettlement(snapshot.dealSummary, position);
  if (!validated.passed) reject(validated.reasonCode || 'LIFECYCLE_SETTLEMENT_INVALID');
  const receipt = snapshot.settlementReceipt;
  if (!receipt || receipt.passed !== true || receipt.accountVerified !== true || receipt.closed !== true
      || ['contract', 'accountKey', 'positionId', 'symbol', 'side', 'dealsSha256']
        .some((key) => receipt[key] !== validated[key])
      || !equal(receipt.entryVolume, validated.entryVolume)
      || !equal(receipt.exitVolume, validated.exitVolume)) {
    reject('LIFECYCLE_SETTLEMENT_RECEIPT_MISMATCH');
  }

  // Requested/provisional actualFilledVolume and the remaining lotSize are not
  // independent proof of the complete entry lifecycle.
  const entryEvidence = validated.entryVolumeEvidence;
  if (entryEvidence?.status !== 'CONFIRMED_LOCAL_ENTRY_RECEIPT') {
    reject('LIFECYCLE_ENTRY_ANCHOR_UNAVAILABLE');
  }
  if (!positive(entryEvidence.volume) || !equal(entryEvidence.volume, validated.entryVolume)
      || JSON.stringify(receipt.entryVolumeEvidence) !== JSON.stringify(entryEvidence)) {
    reject('LIFECYCLE_ENTRY_ANCHOR_INVALID');
  }
  if (!finite(snapshot.grossProfitLoss)
      || !equal(snapshot.grossProfitLoss, validated.summary.grossProfitLoss)) {
    reject('LIFECYCLE_GROSS_PROFIT_MISMATCH');
  }
  if (validated.summary.entryDeals.some((deal) => deal.profit !== 0)) {
    reject('LIFECYCLE_ENTRY_PROFIT_UNSUPPORTED');
  }
  const entryPricesDiffer = validated.summary.entryDeals.some((entry) => (
    !equal(entry.price, validated.summary.entryDeals[0].price)
  ));
  if (entryPricesDiffer && validated.summary.entryDeals.some((entry) => (
    validated.summary.exitDeals.some((exit) => (
      Date.parse(entry.time) === Date.parse(exit.time)
      && (!Number.isSafeInteger(entry.timeMsc) || !Number.isSafeInteger(exit.timeMsc)
        || entry.timeMsc === exit.timeMsc
        || Math.floor(entry.timeMsc / 1000) !== Math.floor(Date.parse(entry.time) / 1000)
        || Math.floor(exit.timeMsc / 1000) !== Math.floor(Date.parse(exit.time) / 1000))
    ))
  ))) reject('LIFECYCLE_COST_BASIS_ORDER_UNVERIFIED');

  let openVolume = 0;
  let averageEntry = 0;
  let multipleEntryPrices = false;
  let alreadyFlat = false;
  const legs = [];
  const tolerance = Math.max(1e-8, validated.entryVolume * 1e-8);
  for (const deal of validated.summary.deals) {
    if (deal.entryName === 'IN') {
      if (alreadyFlat) reject('LIFECYCLE_REOPENED_POSITION_UNSUPPORTED');
      if (openVolume > tolerance && !equal(averageEntry, deal.price)) multipleEntryPrices = true;
      const nextVolume = openVolume + deal.volume;
      averageEntry = (averageEntry * openVolume + deal.price * deal.volume) / nextVolume;
      openVolume = nextVolume;
    } else {
      if (!positive(openVolume) || deal.volume > openVolume + tolerance) {
        reject('LIFECYCLE_EXIT_VOLUME_MISMATCH');
      }
      if (!positive(averageEntry)) reject('LIFECYCLE_COST_BASIS_INVALID');
      legs.push(Object.freeze({
        dealId: deal.id, orderId: deal.orderId, volume: deal.volume,
        openPrice: averageEntry, closePrice: deal.price, actualGrossProfit: deal.profit,
        requiresLinearModel: multipleEntryPrices,
      }));
      openVolume -= deal.volume;
      if (Math.abs(openVolume) <= tolerance) {
        openVolume = 0;
        averageEntry = 0;
        alreadyFlat = true;
      }
    }
  }
  if (openVolume !== 0 || legs.length === 0) reject('LIFECYCLE_NOT_FULLY_CLOSED');
  return Object.freeze({
    accountKey: validated.accountKey, positionId: validated.positionId,
    symbol: validated.symbol, side: validated.side, dealsSha256: validated.dealsSha256,
    entryVolume: validated.entryVolume, exitVolume: validated.exitVolume,
    entryPrice: validated.summary.entryPrice, exitPrice: validated.summary.exitPrice,
    actualGrossProfit: validated.summary.grossProfitLoss,
    legs: Object.freeze(legs),
  });
}

function verifyLifecycleAccount(accountInfo, expectedAccountKey) {
  const identity = buildTradeAccountFields(accountInfo);
  const login = readAccountField(accountInfo, ['login', 'accountLogin', 'account_login']);
  const server = readAccountField(accountInfo, ['server', 'accountServer', 'account_server']);
  const currency = readAccountField(accountInfo, ['currency']);
  const tradeMode = readAccountField(accountInfo, ['tradeMode', 'trade_mode']);
  if (!/^[1-9]\d*$/.test(String(login ?? '')) || typeof server !== 'string' || !server.trim()
      || (typeof login === 'number' && !Number.isSafeInteger(login))
      || !Number.isInteger(tradeMode) || ![0, 1, 2].includes(tradeMode)
      || !['REAL', 'DEMO', 'CONTEST'].includes(identity.accountMode)
      || ['DEMO', 'CONTEST', 'REAL'][tradeMode] !== identity.accountMode
      || typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency)
      || accountInfo?.isHedging !== true || accountInfo?.marginMode !== 2) {
    reject('LIFECYCLE_ACCOUNT_UNVERIFIED');
  }
  if (identity.accountKey !== expectedAccountKey) reject('LIFECYCLE_ACCOUNT_MISMATCH');
  return Object.freeze({ accountKey: identity.accountKey, currency });
}

function verifyLifecycleEstimate(estimate, lifecycle, leg, account, priorContract = null) {
  if (!estimate || !finite(estimate.profit)) reject('LIFECYCLE_NATIVE_PROFIT_INVALID');
  if (estimate.symbol !== lifecycle.symbol || estimate.type !== lifecycle.side
      || !equal(estimate.volume, leg.volume) || !equal(estimate.openPrice, leg.openPrice)
      || !equal(estimate.closePrice, leg.closePrice)) reject('LIFECYCLE_NATIVE_QUERY_MISMATCH');
  const spec = estimate.symbolInfo;
  if (!spec || spec.symbol !== lifecycle.symbol || typeof spec.currencyProfit !== 'string') {
    reject('LIFECYCLE_NATIVE_CONTRACT_UNVERIFIED');
  }
  if (spec.currencyProfit !== account.currency) reject('LIFECYCLE_HISTORICAL_FX_CONVERSION_UNAVAILABLE');
  const numericFields = ['tradeContractSize', 'tradeTickSize', 'tradeTickValue',
    'tradeTickValueProfit', 'tradeTickValueLoss'];
  if (numericFields.some((key) => !positive(spec[key]))) reject('LIFECYCLE_NATIVE_CONTRACT_UNVERIFIED');
  if (spec.tradeCalcMode != null && spec.tradeCalcMode !== 2) reject('LIFECYCLE_NATIVE_CALC_MODE_UNSUPPORTED');
  if (leg.requiresLinearModel && spec.tradeCalcMode !== 2) reject('LIFECYCLE_LINEAR_COST_BASIS_UNVERIFIED');
  if (spec.tradeCalcMode === 2
      && (!equal(spec.tradeTickValue / spec.tradeTickSize, spec.tradeContractSize)
        || !equal(spec.tradeTickValue, spec.tradeTickValueProfit)
        || !equal(spec.tradeTickValue, spec.tradeTickValueLoss))) {
    reject('LIFECYCLE_NATIVE_LINEAR_CONTRACT_INVALID');
  }
  const contract = {
    symbol: spec.symbol, currencyProfit: spec.currencyProfit,
    tradeCalcMode: spec.tradeCalcMode ?? null,
    ...Object.fromEntries(numericFields.map((key) => [key, spec[key]])),
  };
  if (priorContract && JSON.stringify(contract) !== JSON.stringify(priorContract)) {
    reject('LIFECYCLE_NATIVE_CONTRACT_CHANGED');
  }
  return Object.freeze({ profit: estimate.profit, contract: Object.freeze(contract) });
}

module.exports = { buildClosedLifecycleValuation, verifyLifecycleAccount, verifyLifecycleEstimate };
