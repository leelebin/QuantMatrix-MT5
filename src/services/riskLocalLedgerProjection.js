// Operator-authorized entry accounting from the local closed-trade ledger.
//
// The strict account-bound journal (riskAccountingJournal) only authorizes an
// entry when independently signed coverage evidence exists, and that evidence
// is not produced anywhere in production. Without an explicit operator choice,
// every live and paper entry is therefore rejected. This module is the opt-in
// fallback: it rebuilds today's realized loss and the per-route consecutive-loss
// state directly from the closed trades of the same account, using the same
// policy hash, trading-day and classification rules as the journal so that
// riskManager's daily-loss and strategy daily-stop gates keep working.
//
// Enable with RISK_ACCOUNTING_ENTRY_MODE=local_ledger. Default stays strict.
const { policyContract, policySha256, dayFor, classifyOutcome } = require('./riskAccountingJournal');

const ENTRY_MODE_ENV = 'RISK_ACCOUNTING_ENTRY_MODE';
const ENTRY_MODE_STRICT = 'strict';
const ENTRY_MODE_LOCAL_LEDGER = 'local_ledger';
const LOCAL_LEDGER_SOURCE = 'LOCAL_CLOSED_TRADE_LEDGER_V1';
const DAY_MS = 24 * 60 * 60 * 1000;

function resolveEntryMode(env = process.env) {
  const raw = String(env[ENTRY_MODE_ENV] || '').trim().toLowerCase();
  return raw === ENTRY_MODE_LOCAL_LEDGER ? ENTRY_MODE_LOCAL_LEDGER : ENTRY_MODE_STRICT;
}

const finite = (value) => typeof value === 'number' && Number.isFinite(value);
const text = (value) => typeof value === 'string' && value.trim().length > 0;

function toUtcMs(value) {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'string' || typeof value === 'number') {
    const ms = new Date(value).getTime();
    return Number.isFinite(ms) ? ms : NaN;
  }
  return NaN;
}

// Closed trades can carry closedAt as a Date, an ISO string or epoch ms, and a
// damaged row may have none. A range query would silently drop the last kind,
// and a loss that closed today would then be missing from the daily total. So
// every closed row of the account is read: rows inside the window are counted,
// and rows without a usable close time are passed on so the projection marks
// the ledger unresolved and the entry is blocked.
async function findRecentClosedTrades(store, accountKey, sinceMs) {
  const rows = await store.find({ accountKey, status: 'CLOSED' });
  if (!Array.isArray(rows)) return [];
  return rows.filter((row) => {
    const closedMs = toUtcMs(row && row.closedAt);
    return !Number.isFinite(closedMs) || closedMs >= sinceMs;
  });
}

function buildLocalLedgerProjection({ trades, accountKey, scope, currency, utcDay, policy }) {
  const unresolved = new Set();
  const dayStartMs = Date.parse(`${utcDay}T00:00:00Z`);
  const dayEndMs = dayStartMs + DAY_MS;
  let finalizedLifecycleLossUtcDay = 0;

  let contract = null;
  if (policy && policy.enabled === true) {
    try {
      contract = policyContract(policy);
    } catch (_) {
      unresolved.add('LOCAL_LEDGER_POLICY_INVALID');
    }
  }

  const outcomes = [];
  const seenPositions = new Set();
  for (const trade of trades) {
    if (!trade || trade.accountKey !== accountKey || trade.status !== 'CLOSED') continue;
    const closedMs = toUtcMs(trade.closedAt);
    if (!Number.isFinite(closedMs)) { unresolved.add('LOCAL_LEDGER_CLOSE_TIME_MISSING'); continue; }
    if (!finite(trade.profitLoss)) { unresolved.add('LOCAL_LEDGER_PNL_MISSING'); continue; }

    const positionKey = trade.mt5PositionId != null ? `pos:${trade.mt5PositionId}` : `row:${trade._id}`;
    if (seenPositions.has(positionKey)) continue;
    seenPositions.add(positionKey);

    if (closedMs >= dayStartMs && closedMs < dayEndMs) {
      finalizedLifecycleLossUtcDay += Math.max(0, -trade.profitLoss);
    }

    if (!contract) continue;
    const timeframe = trade.setupTimeframe || trade.timeframe || trade.entryTimeframe;
    if (!text(trade.strategy) || !text(trade.symbol) || !text(timeframe)) continue;
    const plannedRisk = finite(trade.plannedRiskAmount) && trade.plannedRiskAmount > 0 ? trade.plannedRiskAmount : null;
    outcomes.push({
      positionKey,
      closedMs,
      route: [String(trade.strategy).trim(), String(trade.symbol).trim(), String(timeframe).trim()],
      tradingDay: dayFor(closedMs, contract),
      classification: classifyOutcome(trade.profitLoss, plannedRisk, contract),
    });
  }

  const strategyStops = [];
  if (contract) {
    const groups = new Map();
    for (const outcome of outcomes) {
      const key = JSON.stringify([outcome.route, outcome.tradingDay]);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(outcome);
    }
    const hash = policySha256(contract);
    for (const rows of groups.values()) {
      rows.sort((a, b) => a.closedMs - b.closedMs || a.positionKey.localeCompare(b.positionKey));
      let count = 0;
      let stopped = false;
      for (const row of rows) {
        if (row.classification === 'win') count = 0;
        else if (row.classification === 'loss'
          || (row.classification === 'breakeven' && contract.countBreakEvenAsLoss)
          || (row.classification === 'small_loss' && contract.countSmallLossAsLoss)) count += 1;
        if (contract.enabled && count >= contract.consecutiveLossesToStop) stopped = true;
      }
      strategyStops.push({ route: rows[0].route, tradingDay: rows[0].tradingDay, consecutiveLossCount: count,
        stopped, policySha256: hash, positionIds: rows.map((row) => row.positionKey) });
    }
  }

  return {
    accountKey,
    scope,
    currency,
    utcDay,
    source: LOCAL_LEDGER_SOURCE,
    finalizedLifecycleLossUtcDay,
    lossPolicy: 'SUM_NEGATIVE_CLOSED_TRADE_PNL_BY_UTC_CLOSE_DAY_V1',
    strategyStops,
    unresolved: [...unresolved].sort(),
    internallyConsistent: unresolved.size === 0,
    // Honest labels: the broker universe is not independently attested here.
    // The entry is authorized by the operator's explicit mode choice instead.
    sourceCoverageVerified: false,
    entryAuthorized: unresolved.size === 0,
    entryAuthorization: 'OPERATOR_LOCAL_LEDGER',
  };
}

async function projectFromLocalLedger({ store, accountKey, scope, currency, now = new Date(), policy = null }) {
  if (!store || typeof store.find !== 'function') {
    throw Object.assign(new Error('Local ledger store unavailable'), { code: 'RISK_LOCAL_LEDGER_UNAVAILABLE' });
  }
  const nowMs = new Date(now).getTime();
  const utcDay = new Date(nowMs).toISOString().slice(0, 10);
  // Two days back covers the UTC day plus any trading-day calendar offset.
  const sinceMs = Date.parse(`${utcDay}T00:00:00Z`) - 2 * DAY_MS;
  const trades = await findRecentClosedTrades(store, accountKey, sinceMs);
  return buildLocalLedgerProjection({ trades, accountKey, scope, currency, utcDay, policy });
}

module.exports = {
  ENTRY_MODE_ENV,
  ENTRY_MODE_STRICT,
  ENTRY_MODE_LOCAL_LEDGER,
  LOCAL_LEDGER_SOURCE,
  resolveEntryMode,
  buildLocalLedgerProjection,
  projectFromLocalLedger,
};
