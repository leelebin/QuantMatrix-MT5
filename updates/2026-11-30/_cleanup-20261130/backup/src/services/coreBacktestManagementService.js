const breakevenService = require('./breakevenService');
const kernel = require('./historicalExecutionKernel');
const valuation = require('../utils/instrumentValuation');
const costs = require('../utils/backtestCostModel');
const { detectNewStructureAnchor } = require('./symbolCustomBacktestManagementService');

// This is a bar simulation contract. It does not claim tick-level runtime parity.
const CONTRACT = Object.freeze({
  version: 'core_exit_lifecycle_v2',
  exitEvaluator: 'awaited_at_primary_close',
  decision: 'primary_close',
  partialFill: 'next_execution_open',
  timeExit: 'first_eligible_execution_open',
  priority: 'open_barrier_then_time_then_pending_partial_then_intrabar_barrier',
  fixedFee: 'once_per_lifecycle_allocated_by_original_volume',
});
const clone = value => JSON.parse(JSON.stringify(value));
const money = value => Number(value.toFixed(2));
const PLAN_FIELDS = new Set(['breakeven', 'trailing', 'partials', 'timeExit', 'adaptiveEvaluator']);

function assertSupportedPlan(plan) {
  if (plan != null && (typeof plan !== 'object' || Array.isArray(plan)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(plan)))) {
    throw new Error('CORE_EXIT_PLAN_INVALID: expected a plain exit-plan object');
  }
  for (const [key, value] of Object.entries(plan || {})) {
    if (!PLAN_FIELDS.has(key) && value != null && value !== false) {
      throw new Error(`CORE_EXIT_PLAN_UNSUPPORTED: ${key}`);
    }
  }
}

function leg(position, exitPrice, exitTime, lotSize, instrument) {
  const original = Number(position.originalLotSize || position.lotSize);
  const costModel = { ...position.costModel,
    fixedFeePerTrade: Number(position.costModel?.fixedFeePerTrade || 0) * lotSize / original };
  const charges = costs.calculateTradeCosts({ costModel, lotSize, type: position.type,
    entryTime: position.entryTime, exitTime });
  const grossProfitLoss = valuation.calculateGrossProfitLoss({ type: position.type,
    entryPrice: position.entryPrice, exitPrice, lotSize, instrument });
  return { lotSize, exitPrice, time: exitTime, grossProfitLoss, ...charges,
    profitLoss: money(valuation.calculateNetProfitLoss({ grossProfitLoss, ...charges })) };
}

async function evaluateClose({ position, strategy, candles, indicators, instrument, candle, nowMs, options = {}, adjustStop }) {
  const base = position.exitPlanSnapshot || position.exitPlan;
  const quote = kernel.getMarketExitFill({ position, candle, priceField: 'close', instrument,
    costModel: position.costModel, ...options, slippageMultiplier: 0 });
  if (!quote || !Number.isFinite(quote.price)) throw new Error('CORE_MANAGEMENT_INVALID_CLOSE_QUOTE');
  const decisionTime = new Date(nowMs).toISOString();
  let effective = base;
  if (typeof strategy?.evaluateExit === 'function') {
    const override = await strategy.evaluateExit(position, { candles, indicators, instrument,
      price: quote.price, nowMs, higherTfTrend: strategy.higherTfTrend || null });
    // A broken evaluator must fail research visibly; do not silently change its rules.
    if (override != null) {
      assertSupportedPlan(override);
      effective = breakevenService.normalizeExitPlan(override, { baseConfig: base });
    }
  } else if (base?.adaptiveEvaluator) {
    throw new Error(`CORE_ADAPTIVE_EVALUATOR_UNAVAILABLE: ${base.adaptiveEvaluator}`);
  }
  if (JSON.stringify(effective) !== JSON.stringify(position.exitPlan)) {
    position.managementEvents.push({ type: 'ADAPTIVE_PLAN', status: 'CONFIRMED', time: decisionTime,
      exitPlan: clone(effective) });
  }
  position.exitPlan = clone(effective);
  const structure = detectNewStructureAnchor(position, candles);
  if (structure) Object.assign(position, structure);
  const canProtect = position.requireNewStructureForProtection !== true || position.protectiveStructureFormed === true;
  if (canProtect) {
    // Evaluate the observable closing quote, never a favourable high/low fill.
    const managementInstrument = { ...instrument,
      spread: quote.spreadPrice / valuation.getPipSize(instrument) };
    const adjustment = adjustStop(position, { ...candle, high: quote.price, low: quote.price, close: quote.price }, managementInstrument);
    const behindPrice = position.type === 'BUY' ? adjustment.newSl < quote.price : adjustment.newSl > quote.price;
    if (adjustment.updated && behindPrice) {
      position.managementEvents.push({ type: adjustment.phase === 'trailing' ? 'TRAILING_UPDATED' : 'BREAKEVEN_SET',
        status: 'CONFIRMED', time: decisionTime, oldSl: position.currentSl, newSl: adjustment.newSl });
      position.currentSl = adjustment.newSl;
      position.breakevenActivated = true;
      position.trailingActivated = adjustment.phase === 'trailing' || position.trailingActivated;
      position.breakevenPhase = adjustment.phase;
    }
  }
  const pending = position.pendingPartials || [];
  for (const trigger of breakevenService.findPartialTriggers(position, quote.price, effective)) {
    if (!pending.some(item => item.index === trigger.index)) pending.push({ ...trigger, decisionTime });
  }
  position.pendingPartials = pending;
}

function evaluateOpen({ position, candle, instrument, options = {} }) {
  const quote = { ...candle, high: candle.open, low: candle.open, close: candle.open };
  const openHit = kernel.evaluateBarriers(position, quote, { instrument, costModel: position.costModel, ...options });
  if (openHit) return { close: openHit, balanceDelta: 0 };
  const timeExit = breakevenService.isTimeExitTriggered({ ...position, openedAt: position.entryTime },
    Date.parse(candle.time), position.exitPlan);
  if (timeExit.exceeded) {
    const fill = kernel.getMarketExitFill({ position, candle, priceField: 'open', instrument,
      costModel: position.costModel, ...options });
    return { close: { ...fill, exitPrice: fill.price, reason: timeExit.reason }, balanceDelta: 0 };
  }
  const original = Number(position.originalLotSize || position.lotSize);
  const executed = new Set(position.partialsExecutedIndices || []);
  const remainingPending = [];
  let balanceDelta = 0;
  for (const pending of position.pendingPartials || []) {
    if (Date.parse(candle.time) < Date.parse(pending.decisionTime)) { remainingPending.push(pending); continue; }
    if (executed.has(pending.index)) continue;
    const quantity = valuation.normalizeLotSize(original * pending.closeFraction,
      { instrument, aggressiveMinLot: false });
    const remaining = Number((position.lotSize - quantity).toFixed(10));
    executed.add(pending.index);
    if (!(quantity >= valuation.getMinLot(instrument)) || remaining < valuation.getMinLot(instrument) - 1e-10) {
      position.managementEvents.push({ type: 'PARTIAL_TP', status: 'SKIPPED', time: candle.time,
        index: pending.index, reason: 'MIN_LOT_OR_REMAINDER' });
      continue;
    }
    const fill = kernel.getMarketExitFill({ position, candle, priceField: 'open', instrument,
      costModel: position.costModel, ...options });
    const receipt = { ...leg(position, fill.price, candle.time, quantity, instrument),
      index: pending.index, decisionTime: pending.decisionTime, exitExecution: fill };
    position.partialFills = [...(position.partialFills || []), receipt];
    position.lotSize = remaining;
    position.realizedPnl = money(Number(position.realizedPnl || 0) + receipt.profitLoss);
    balanceDelta = money(balanceDelta + receipt.profitLoss);
    position.managementEvents.push({ type: 'PARTIAL_TP', status: 'EXECUTED', time: candle.time,
      index: pending.index, quantityClosed: quantity, remainingQuantity: remaining,
      price: fill.price, pnl: receipt.profitLoss, exitExecution: fill });
  }
  position.partialsExecutedIndices = [...executed];
  position.pendingPartials = remainingPending;
  return { close: null, balanceDelta };
}

module.exports = { CONTRACT, leg, evaluateClose, evaluateOpen, assertSupportedPlan };
