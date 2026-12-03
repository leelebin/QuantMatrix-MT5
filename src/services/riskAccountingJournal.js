// Offline-capable accounting core. Importing this module does not open a store,
// load a risk profile, connect a broker or authorize an entry. Production source
// outbox/drain and coverage gating must be wired before replacing legacy totals.
const crypto = require('crypto');
const { validateBrokerPositionLifecycle } = require('../utils/brokerSettlementContract');

const VERSION = 'account_bound_risk_journal_v1';
const BATCH_VERSION = 'account_bound_risk_batch_v1';
const OFFSETS = Object.freeze({ UTC: 0, 'Asia/Kuala_Lumpur': 480, 'Asia/Singapore': 480,
  'Asia/Shanghai': 480, 'Asia/Hong_Kong': 480, 'Asia/Tokyo': 540, 'Asia/Seoul': 540, 'Australia/Perth': 480 });
const CASH_FIELDS = ['profit', 'commission', 'swap', 'fee'];
const fail = (code) => { throw Object.assign(new Error(code), { code }); };
const clone = (value) => JSON.parse(JSON.stringify(value));
const finite = (value) => typeof value === 'number' && Number.isFinite(value);
const text = (value) => typeof value === 'string' && value.trim() === value && value.length > 0;
const stable = (value) => Array.isArray(value) ? value.map(stable) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])])) : value;
const digest = (value) => crypto.createHash('sha256').update(JSON.stringify(stable(value))).digest('hex');
const same = (a, b) => digest(a) === digest(b);
const near = (a, b) => Math.abs(a - b) <= Math.max(1e-8, Math.abs(a) * 1e-10, Math.abs(b) * 1e-10);

function policyContract(policy) {
  if (!policy || !['enabled', 'countBreakEvenAsLoss', 'countSmallLossAsLoss'].every((key) => typeof policy[key] === 'boolean')
    || !Number.isSafeInteger(policy.consecutiveLossesToStop) || policy.consecutiveLossesToStop < 1
    || !finite(policy.breakevenEpsilonR) || policy.breakevenEpsilonR < 0
    || !finite(policy.smallLossThresholdR) || policy.smallLossThresholdR > -policy.breakevenEpsilonR
    || policy.useRealizedPnLOnly !== true || policy.stopUntil !== 'end_of_day'
    || !Object.prototype.hasOwnProperty.call(OFFSETS, policy.resetTimezone)
    || !Number.isInteger(policy.resetHour) || policy.resetHour < 0 || policy.resetHour > 23
    || !Number.isInteger(policy.resetMinute) || policy.resetMinute < 0 || policy.resetMinute > 59) fail('RISK_JOURNAL_POLICY_INVALID');
  return Object.fromEntries(['enabled', 'consecutiveLossesToStop', 'countBreakEvenAsLoss', 'countSmallLossAsLoss',
    'smallLossThresholdR', 'breakevenEpsilonR', 'useRealizedPnLOnly', 'stopUntil', 'resetTimezone', 'resetHour', 'resetMinute']
    .map((key) => [key, policy[key]]));
}

function normalizeClock(receipt) {
  if (receipt == null) return null;
  if (!Number.isSafeInteger(receipt.utcMs) || receipt.utcMs <= 0
    || !Number.isFinite(new Date(receipt.utcMs).getTime())
    || !['second', 'millisecond'].includes(receipt.precision)
    || (receipt.precision === 'second' && receipt.utcMs % 1000 !== 0)
    || !/^[a-f0-9]{64}$/.test(receipt.contractSha256 || '')) fail('RISK_JOURNAL_CLOCK_INVALID');
  return { utcMs: receipt.utcMs, precision: receipt.precision, contractSha256: receipt.contractSha256 };
}

function economicDeal(deal) {
  return { id: deal.id, positionId: deal.positionId, orderId: deal.orderId, symbol: deal.symbol,
    entryName: deal.entryName, typeName: deal.typeName, volume: deal.volume, price: deal.price,
    profit: deal.profit, commission: deal.commission, swap: deal.swap, fee: deal.fee,
    rawTime: deal.time, rawTimeMsc: deal.timeMsc ?? null };
}
function positionAttribution(position) {
  return {
    strategy: text(position.strategy) ? position.strategy : null,
    symbol: text(position.symbol) ? position.symbol : null,
    timeframe: text(position.setupTimeframe || position.timeframe) ? position.setupTimeframe || position.timeframe : null,
    plannedRiskAmount: finite(position.plannedRiskAmount) && position.plannedRiskAmount > 0 ? position.plannedRiskAmount : null,
  };
}

/** Resolve time only through an explicitly supplied, independently verified
 * clock adapter. A rendered broker label ending in Z is never sufficient.
 * The adapter itself is outside this module's evidence/attestation boundary. */
function buildRiskAccountingBatch({ scope, currency, position, dealSummary, policy, resolveDealClock = () => null }) {
  if (!['live', 'paper'].includes(scope) || !/^[A-Z]{3}$/.test(currency || '') || !text(position?.accountKey)) {
    fail('RISK_JOURNAL_ACCOUNT_INVALID');
  }
  const checked = validateBrokerPositionLifecycle(dealSummary, position, { requireEntryAnchor: true });
  if (!checked.passed) fail(checked.reasonCode);
  const attribution = positionAttribution(position);
  const sourcePosition = Object.fromEntries(['accountKey', 'mt5PositionId', 'positionId', 'brokerSymbol',
    'resolvedBrokerSymbol', 'symbol', 'type', 'side', 'mt5OrderId', 'mt5EntryDealId', 'fillVolumeSource',
    'actualFilledVolume', 'fillVolumeReceipt', 'scope', 'entryBindingVerified', 'strategy', 'setupTimeframe', 'timeframe', 'plannedRiskAmount']
    .filter((key) => position[key] !== undefined).map((key) => [key, clone(position[key])]));
  const body = { version: BATCH_VERSION, accountKey: position.accountKey, scope, currency,
    positionId: checked.positionId, sourceDealsSha256: checked.dealsSha256,
    sourceEvidence: { position: sourcePosition, dealSummary: clone({ deals: dealSummary.deals, queryReceipt: dealSummary.queryReceipt }) },
    entryVolume: checked.entryVolume, closed: checked.closed, attribution, policy: policyContract(policy),
    deals: checked.summary.deals.map((deal) => ({
      // Native deal identity, not a request/receipt/policy ID, owns the money.
      ...economicDeal(deal),
      clock: normalizeClock(resolveDealClock(clone(deal), { accountKey: position.accountKey, currency })),
    })) };
  return { ...body, batchId: digest(body) };
}

// Revalidate persisted/outbox input as well as builder output. A digest alone
// is integrity checking, not proof of provenance or complete broker history.
function validateBatch(batch) {
  if (!batch || batch.version !== BATCH_VERSION || !text(batch.accountKey)
    || !['live', 'paper'].includes(batch.scope) || !/^[A-Z]{3}$/.test(batch.currency || '')
    || !text(batch.positionId) || !/^[1-9]\d*$/.test(batch.positionId) || !Array.isArray(batch.deals) || !batch.deals.length
    || typeof batch.closed !== 'boolean' || !finite(batch.entryVolume) || batch.entryVolume <= 0
    || !/^[a-f0-9]{64}$/.test(batch.sourceDealsSha256 || '')) fail('RISK_JOURNAL_BATCH_INVALID');
  const { batchId, ...body } = batch;
  if (batchId !== digest(body)) fail('RISK_JOURNAL_BATCH_DIGEST_MISMATCH');
  if (!same(policyContract(batch.policy), batch.policy)) fail('RISK_JOURNAL_POLICY_INVALID');
  const attr = batch.attribution;
  if (!attr || !['strategy', 'symbol', 'timeframe'].every((k) => attr[k] === null || text(attr[k]))
    || !(attr.plannedRiskAmount === null || finite(attr.plannedRiskAmount) && attr.plannedRiskAmount > 0)) fail('RISK_JOURNAL_ATTRIBUTION_INVALID');
  const ids = new Set();
  for (const deal of batch.deals) {
    if (!deal || !text(deal.id) || !/^[1-9]\d*$/.test(deal.id) || ids.has(deal.id) || deal.positionId !== batch.positionId
      || !text(deal.orderId) || !/^[1-9]\d*$/.test(deal.orderId) || !text(deal.symbol)
      || !['IN', 'OUT'].includes(deal.entryName) || !['BUY', 'SELL'].includes(deal.typeName)
      || !finite(deal.volume) || deal.volume <= 0 || !finite(deal.price) || deal.price <= 0
      || !CASH_FIELDS.every((key) => finite(deal[key])) || !Number.isFinite(Date.parse(deal.rawTime))
      || !(deal.rawTimeMsc === null || Number.isSafeInteger(deal.rawTimeMsc) && deal.rawTimeMsc > 0)
      || !same(normalizeClock(deal.clock), deal.clock)) fail('RISK_JOURNAL_DEAL_INVALID');
    ids.add(deal.id);
  }
  const source = batch.sourceEvidence;
  const checked = validateBrokerPositionLifecycle(source?.dealSummary, source?.position, { requireEntryAnchor: true });
  if (!checked.passed || checked.accountKey !== batch.accountKey || checked.positionId !== batch.positionId
    || checked.dealsSha256 !== batch.sourceDealsSha256 || !near(checked.entryVolume, batch.entryVolume)
    || checked.closed !== batch.closed || !same(positionAttribution(source.position), batch.attribution)
    || !same(checked.summary.deals.map(economicDeal), batch.deals.map(({ clock, ...deal }) => deal))) {
    fail('RISK_JOURNAL_LIFECYCLE_INVALID');
  }
  return batch;
}

function emptyDocument(batch) {
  return { _id: digest(['risk-account', batch.accountKey]), version: VERSION, revision: 0,
    accountKey: batch.accountKey, scope: batch.scope, currency: batch.currency, batches: [], deals: [], positions: [] };
}

function applyBatch(document, batch) {
  if (document.accountKey !== batch.accountKey || document.scope !== batch.scope || document.currency !== batch.currency) {
    fail('RISK_JOURNAL_ACCOUNT_CONFLICT');
  }
  const existing = document.positions.find((p) => p.positionId === batch.positionId);
  const immutable = { positionId: batch.positionId, attribution: batch.attribution, policy: batch.policy, entryVolume: batch.entryVolume };
  if (existing && !same(immutable, { positionId: existing.positionId, attribution: existing.attribution,
    policy: existing.policy, entryVolume: existing.entryVolume })) fail('RISK_JOURNAL_POSITION_CONFLICT');
  for (const deal of batch.deals) {
    const previous = document.deals.find((d) => d.id === deal.id);
    if (previous && !same(previous, deal)) fail('RISK_JOURNAL_DEAL_CONFLICT');
    if (!previous && existing?.closed) fail('RISK_JOURNAL_FINALIZED_POSITION_CHANGED');
  }
  const oldIds = existing?.dealIds || [];
  const newIds = batch.deals.map((d) => d.id);
  if (batch.closed && oldIds.some((id) => !newIds.includes(id))) fail('RISK_JOURNAL_FINAL_HISTORY_TRUNCATED');
  if (existing?.closed && batch.closed && !same([...oldIds].sort(), [...newIds].sort())) fail('RISK_JOURNAL_FINALIZED_POSITION_CHANGED');
  const next = clone(document);
  for (const deal of batch.deals) if (!next.deals.some((d) => d.id === deal.id)) next.deals.push(clone(deal));
  const target = next.positions.find((p) => p.positionId === batch.positionId);
  if (!target) next.positions.push({ ...clone(immutable), dealIds: newIds, closed: batch.closed });
  else { target.dealIds = [...new Set([...target.dealIds, ...newIds])]; target.closed ||= batch.closed; }
  next.batches.push(clone(batch));
  next.revision += 1;
  return next;
}

function validateDocument(document, accountKey) {
  if (!document || document.version !== VERSION || document.accountKey !== accountKey
    || document._id !== digest(['risk-account', accountKey]) || !Number.isSafeInteger(document.revision)
    || document.revision < 1 || !Array.isArray(document.batches) || document.batches.length !== document.revision) {
    fail('RISK_JOURNAL_STATE_INVALID');
  }
  let replay = null;
  const ids = new Set();
  for (const batch of document.batches) {
    validateBatch(batch);
    if (ids.has(batch.batchId)) fail('RISK_JOURNAL_STATE_INVALID');
    ids.add(batch.batchId);
    replay = applyBatch(replay || emptyDocument(batch), batch);
  }
  if (!same(replay, document)) fail('RISK_JOURNAL_STATE_INVALID');
  return document;
}

function dayFor(utcMs, policy) {
  return new Date(utcMs + OFFSETS[policy.resetTimezone] * 60000
    - (policy.resetHour * 60 + policy.resetMinute) * 60000).toISOString().slice(0, 10);
}
function classification(profitLoss, risk, policy) {
  const r = risk === null ? (profitLoss === 0 ? 0 : profitLoss > 0 ? Infinity : -Infinity) : profitLoss / risk;
  if (r > policy.breakevenEpsilonR) return 'win';
  if (r >= -policy.breakevenEpsilonR) return 'breakeven';
  return r >= policy.smallLossThresholdR ? 'small_loss' : 'loss';
}
const clockEnd = (clock) => clock.utcMs + (clock.precision === 'second' ? 999 : 0);

function projectDocument(document, utcDay) {
  const date = new Date(`${utcDay}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(utcDay) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== utcDay) {
    fail('RISK_JOURNAL_DAY_INVALID');
  }
  const unresolved = new Set();
  let cashNetUtcDay = 0;
  let finalizedLifecycleLossUtcDay = 0;
  const outcomes = [];
  for (const deal of document.deals) {
    if (!deal.clock) unresolved.add('UNVERIFIED_DEAL_CLOCK');
    else if (new Date(deal.clock.utcMs).toISOString().slice(0, 10) === utcDay) cashNetUtcDay += CASH_FIELDS.reduce((n, f) => n + deal[f], 0);
  }
  const dealsById = new Map(document.deals.map(deal => [deal.id, deal]));
  for (const position of document.positions) {
    if (!position.closed) { unresolved.add('OPEN_LIFECYCLE_CASH_NOT_FINAL_LOSS'); continue; }
    const deals = position.dealIds.map(id => dealsById.get(id));
    if (deals.some((d) => !d.clock)) continue;
    const chronological = [...deals].sort((a, b) => a.clock.utcMs - b.clock.utcMs);
    let balance = 0;
    let clockConflict = false;
    for (let i = 0; i < chronological.length; i += 1) {
      const deal = chronological[i];
      if (chronological.slice(0, i).some((prior) => clockEnd(prior.clock) >= deal.clock.utcMs
        && prior.entryName !== deal.entryName)) clockConflict = true;
      balance += deal.entryName === 'IN' ? deal.volume : -deal.volume;
      if (balance < -1e-8) clockConflict = true;
    }
    if (clockConflict) { unresolved.add('CLOCK_ORDER_CONFLICT'); continue; }
    const outs = deals.filter((d) => d.entryName === 'OUT');
    const closedMs = Math.max(...outs.map((d) => d.clock.utcMs));
    const closedEndMs = Math.max(...outs.map((d) => clockEnd(d.clock)));
    if (deals.some((d) => d.clock.utcMs > closedMs)) { unresolved.add('CLOCK_ORDER_CONFLICT'); continue; }
    const profitLoss = deals.reduce((n, d) => n + CASH_FIELDS.reduce((v, f) => v + d[f], 0), 0);
    if (new Date(closedMs).toISOString().slice(0, 10) === utcDay) finalizedLifecycleLossUtcDay += Math.max(0, -profitLoss);
    const attr = position.attribution;
    if (!attr.strategy || !attr.symbol || !attr.timeframe) { unresolved.add('MISSING_STRATEGY_ROUTING'); continue; }
    outcomes.push({ positionId: position.positionId, closedMs, closedEndMs, profitLoss,
      tradingDay: dayFor(closedMs, position.policy), policy: position.policy,
      route: [attr.strategy, attr.symbol, attr.timeframe], classification: classification(profitLoss, attr.plannedRiskAmount, position.policy) });
  }
  const groups = new Map();
  const calendars = new Map();
  for (const outcome of outcomes) {
    const routeKey = JSON.stringify(outcome.route);
    const calendar = [outcome.policy.resetTimezone, outcome.policy.resetHour, outcome.policy.resetMinute];
    if (calendars.has(routeKey) && !same(calendars.get(routeKey), calendar)) unresolved.add('CALENDAR_TRANSITION_UNVERIFIED');
    calendars.set(routeKey, calendar);
    const key = JSON.stringify([outcome.route, outcome.tradingDay]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(outcome);
  }
  const strategyStops = [];
  for (const rows of groups.values()) {
    rows.sort((a, b) => a.closedMs - b.closedMs || a.positionId.localeCompare(b.positionId));
    const policy = rows[0].policy;
    if (rows.some((r) => !same(r.policy, policy))) { unresolved.add('INTRADAY_POLICY_CONFLICT'); continue; }
    // A ticket/arrival order cannot establish chronology inside an equal-time bucket.
    if (rows.some((r, i) => rows.slice(0, i).some((prior) => prior.closedEndMs >= r.closedMs
      && r.classification !== prior.classification))) {
      unresolved.add('AMBIGUOUS_SIMULTANEOUS_OUTCOMES'); continue;
    }
    let count = 0; let stopped = false;
    for (const row of rows) {
      if (row.classification === 'win') count = 0;
      else if (row.classification === 'loss' || row.classification === 'breakeven' && policy.countBreakEvenAsLoss
        || row.classification === 'small_loss' && policy.countSmallLossAsLoss) count += 1;
      if (policy.enabled && count >= policy.consecutiveLossesToStop) stopped = true;
    }
    strategyStops.push({ route: rows[0].route, tradingDay: rows[0].tradingDay, consecutiveLossCount: count,
      stopped, policySha256: digest(policy), positionIds: rows.map((r) => r.positionId) });
  }
  if (!finite(cashNetUtcDay) || !finite(finalizedLifecycleLossUtcDay)) fail('RISK_JOURNAL_AGGREGATE_OVERFLOW');
  return { accountKey: document.accountKey, scope: document.scope, currency: document.currency, utcDay,
    journalRevision: document.revision, journalSha256: digest(document),
    clockContractSha256s: [...new Set(document.deals.flatMap(deal => deal.clock ? [deal.clock.contractSha256] : []))].sort(),
    cashNetUtcDay, finalizedLifecycleLossUtcDay, lossPolicy: 'SUM_NEGATIVE_FINAL_POSITION_NET_BY_UTC_CLOSE_DAY_V1',
    strategyStops, unresolved: [...unresolved].sort(), internallyConsistent: unresolved.size === 0,
    // Neither a complete source scan/watermark nor real clock attestation is
    // established here. A caller must not interpret a numeric projection as permission.
    sourceCoverageVerified: false, entryAuthorized: false };
}

class RiskAccountingJournal {
  constructor({ store, maxAttempts = 32 }) {
    if (!store || !['findOne', 'insert', 'update'].every((key) => typeof store[key] === 'function')
      || !Number.isSafeInteger(maxAttempts) || maxAttempts < 1) fail('RISK_JOURNAL_STORE_INVALID');
    this.store = store; this.maxAttempts = maxAttempts;
  }
  async ingest(input) {
    const batch = clone(validateBatch(input));
    const seed = emptyDocument(batch);
    for (let attempt = 0; attempt < this.maxAttempts; attempt += 1) {
      const current = await this.store.findOne({ _id: seed._id });
      if (current !== null) validateDocument(current, batch.accountKey);
      if (current && current.batches.some((b) => b.batchId === batch.batchId)) return { applied: false, duplicate: true, revision: current.revision };
      const next = applyBatch(current || seed, batch);
      if (current === null) {
        try {
          const inserted = await this.store.insert(next);
          if (!inserted || !same(inserted, next)) fail('RISK_JOURNAL_WRITE_UNCONFIRMED');
          return { applied: true, duplicate: false, revision: next.revision };
        } catch (error) {
          if (error.errorType !== 'uniqueViolated') throw error;
        }
      } else {
        const count = await this.store.update({ _id: current._id, version: VERSION, revision: current.revision }, next);
        if (count === 1) return { applied: true, duplicate: false, revision: next.revision };
        if (count !== 0) fail('RISK_JOURNAL_WRITE_UNCONFIRMED');
      }
    }
    fail('RISK_JOURNAL_CONCURRENT_RETRY_EXHAUSTED');
  }
  async verifyDelivery(batch, receipt) {
    return await this.verifyDeliveries([{ batch, receipt }]);
  }

  async verifyDeliveries(items) {
    const byAccount = new Map();
    for (const { batch: input, receipt } of items) {
      const batch = validateBatch(input);
      if (!receipt || receipt.batchId !== batch.batchId || receipt.accountKey !== batch.accountKey
        || receipt.scope !== batch.scope || receipt.currency !== batch.currency
        || !Number.isSafeInteger(receipt.journalRevision) || receipt.journalRevision < 1) {
        fail('RISK_JOURNAL_DELIVERY_MISMATCH');
      }
      if (!byAccount.has(batch.accountKey)) byAccount.set(batch.accountKey, []);
      byAccount.get(batch.accountKey).push({ batch, receipt });
    }
    for (const [accountKey, receipts] of byAccount) {
      const document = await this.store.findOne({ _id: digest(['risk-account', accountKey]) });
      if (document === null) fail('RISK_JOURNAL_DELIVERY_MISSING');
      validateDocument(document, accountKey);
      const batchById = new Map(document.batches.map(batch => [batch.batchId, batch]));
      for (const { batch, receipt } of receipts) {
        if (document.revision < receipt.journalRevision || document.scope !== batch.scope
          || document.currency !== batch.currency || !same(batchById.get(batch.batchId), batch)) {
          fail('RISK_JOURNAL_DELIVERY_MISMATCH');
        }
      }
    }
    return { verified: true };
  }

  async project({ accountKey, scope, currency, utcDay }) {
    if (!text(accountKey) || !['live', 'paper'].includes(scope) || !/^[A-Z]{3}$/.test(currency || '')) fail('RISK_JOURNAL_ACCOUNT_INVALID');
    const document = await this.store.findOne({ _id: digest(['risk-account', accountKey]) });
    if (document === null) fail('RISK_JOURNAL_ACCOUNT_UNINITIALIZED');
    validateDocument(document, accountKey);
    if (document.scope !== scope || document.currency !== currency) fail('RISK_JOURNAL_ACCOUNT_CONFLICT');
    return projectDocument(document, utcDay);
  }
}

module.exports = { RiskAccountingJournal, buildRiskAccountingBatch, validateBatch, validateDocument, policyContract,
  policySha256: policy => digest(policyContract(policy)), VERSION,
  // Shared with riskLocalLedgerProjection so both paths classify identically.
  dayFor, classifyOutcome: classification };
