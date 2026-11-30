'use strict';

// Pure offline reconciliation. This module never opens files, databases or MT5.
const ZERO_REF = '5feceb66ffc86f38'; // SHA-256('0'), truncated by the read-only collector.
const REF_PATTERN = /^[a-f0-9]{16}$/;
const FINANCIAL_FIELDS = ['volume', 'price', 'profit', 'commission', 'swap', 'fee'];
const TIME_DOMAIN = 'BROKER_EPOCH_RENDERED_LABEL_UTC_NOT_ATTESTED';
const finite = (value) => typeof value === 'number' && Number.isFinite(value);
const validRef = (value) => typeof value === 'string' && REF_PATTERN.test(value) && value !== ZERO_REF;
const tolerance = (left, right) => Math.max(1e-8, Math.max(Math.abs(left), Math.abs(right)) * 1e-10);
const differs = (left, right) => Math.abs(left - right) > tolerance(left, right);
const sum = (rows, field) => rows.reduce((total, row) => total + row[field], 0);

function difference(actual, expected) {
  return finite(actual) && finite(expected) ? actual - expected : null;
}

function rawTime(deal) {
  return deal ? {
    seconds: deal.timeRawSeconds,
    milliseconds: deal.timeRawMilliseconds,
    label: deal.timeLabel || null,
    domain: deal.timeDomain || null,
  } : null;
}

function reconcilePosition(row, localRow = null, { marginMode } = {}) {
  const issues = [];
  const blockers = [];
  const add = (code, blocking = false) => {
    if (!issues.includes(code)) issues.push(code);
    if (blocking && !blockers.includes(code)) blockers.push(code);
  };
  const input = row && typeof row === 'object' && !Array.isArray(row) ? row : {};
  const local = localRow && typeof localRow === 'object' && !Array.isArray(localRow) ? localRow : null;
  if (!validRef(input.positionRef)) add('POSITION_REF_INVALID', true);
  if (typeof input.rawDealsSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(input.rawDealsSha256)) {
    add('RAW_DEALS_DIGEST_INVALID', true);
  }
  if (local && local.positionRef !== input.positionRef) add('LOCAL_POSITION_REF_MISMATCH', true);
  if (input.nativeDealsStatus !== 'RETURNED') add('NATIVE_DEALS_NOT_RETURNED', true);
  if (input.currentlyOpen !== false) add(input.currentlyOpen === true
    ? 'POSITION_STILL_OPEN' : 'CURRENT_POSITION_ABSENCE_UNVERIFIED', true);
  if (marginMode !== 2 && marginMode !== 'RETAIL_HEDGING') add('RETAIL_HEDGING_NOT_VERIFIED', true);
  if (input.storedAccountMatches === false) add('STORED_ACCOUNT_MISMATCH', true);
  if (input.storedAccountMatches !== true && input.storedAccountMatches !== false
      && input.storedAccountMatches !== null) add('ACCOUNT_MATCH_RECEIPT_INVALID', true);
  if (!Array.isArray(input.deals) || input.deals.length === 0) add('DEALS_MISSING', true);

  const unique = new Map();
  for (const deal of Array.isArray(input.deals) ? input.deals : []) {
    if (!deal || typeof deal !== 'object' || Array.isArray(deal)) {
      add('DEAL_SHAPE_INVALID', true);
      continue;
    }
    if (!validRef(deal.dealRef)) add('DEAL_REF_INVALID', true);
    if (!validRef(deal.orderRef)) add('ORDER_REF_INVALID', true);
    if (deal.positionMatches !== true || deal.positionRef !== input.positionRef) {
      add('DEAL_POSITION_MISMATCH', true);
    }
    const fingerprint = JSON.stringify(deal, Object.keys(deal).sort());
    if (unique.has(deal.dealRef)) {
      if (unique.get(deal.dealRef).fingerprint !== fingerprint) add('CONFLICTING_DUPLICATE_DEAL_REF', true);
      else add('IDENTICAL_DUPLICATE_DEAL_IGNORED');
      continue;
    }
    unique.set(deal.dealRef, { deal, fingerprint });
    if (typeof deal.symbol !== 'string' || !deal.symbol.trim()) add('DEAL_SYMBOL_MISSING', true);
    for (const field of FINANCIAL_FIELDS) {
      if (!finite(deal[field])) add(`DEAL_${field.toUpperCase()}_INVALID`, true);
    }
    if (!(deal.volume > 0)) add('DEAL_VOLUME_NOT_POSITIVE', true);
    if (!(deal.price > 0)) add('DEAL_PRICE_NOT_POSITIVE', true);
    if (deal.type !== 0 && deal.type !== 1) add('NON_BUY_SELL_DEAL_UNSUPPORTED', true);
    if (deal.entry === 2) add('INOUT_REVERSAL_REQUIRES_SEPARATE_ACCOUNTING', true);
    else if (![0, 1, 3].includes(deal.entry)) add('DEAL_ENTRY_TYPE_UNSUPPORTED', true);
    if (deal.entry === 3) add('OUT_BY_CLOSE_BY_REQUIRES_SEPARATE_ATTRIBUTION');
    if (!Number.isSafeInteger(deal.timeRawSeconds) || deal.timeRawSeconds <= 0) {
      add('DEAL_TIME_SECONDS_INVALID', true);
    }
    if (!Number.isSafeInteger(deal.timeRawMilliseconds) || deal.timeRawMilliseconds < 0) {
      add('DEAL_TIME_MILLISECONDS_INVALID', true);
    } else if (deal.timeRawMilliseconds === 0) {
      add('DEAL_TIME_MILLISECONDS_UNAVAILABLE');
    } else if (Math.floor(deal.timeRawMilliseconds / 1000) !== deal.timeRawSeconds) {
      add('DEAL_RAW_TIME_FIELDS_DISAGREE', true);
    }
    if (deal.timeDomain !== TIME_DOMAIN) add('DEAL_TIME_DOMAIN_UNATTESTED');
  }
  const deals = [...unique.values()].map(({ deal }) => deal).sort((left, right) => (
    (left.timeRawSeconds - right.timeRawSeconds)
    || (left.timeRawMilliseconds - right.timeRawMilliseconds)
    || String(left.dealRef).localeCompare(String(right.dealRef))
  ));
  const symbols = new Set(deals.map((deal) => deal.symbol));
  if (symbols.size !== 1) add('MIXED_OR_MISSING_SYMBOL', true);
  const entryDeals = deals.filter((deal) => deal.entry === 0);
  const exitDeals = deals.filter((deal) => deal.entry === 1 || deal.entry === 3);
  if (!entryDeals.length) add('ENTRY_DEALS_MISSING', true);
  if (!exitDeals.length) add('EXIT_DEALS_MISSING', true);
  const direction = entryDeals[0]?.type;
  if (entryDeals.some((deal) => deal.type !== direction)) add('MIXED_ENTRY_DIRECTIONS', true);
  if (exitDeals.some((deal) => deal.type !== 1 - direction)) add('EXIT_DIRECTION_MISMATCH', true);
  const side = direction === 0 ? 'BUY' : direction === 1 ? 'SELL' : null;
  if (local && local.side !== side) add('LOCAL_SIDE_MISSING_OR_MISMATCH', true);
  const entryVolume = sum(entryDeals, 'volume');
  const exitVolume = sum(exitDeals, 'volume');
  if (!finite(entryVolume) || !finite(exitVolume) || differs(entryVolume, exitVolume)) {
    add('ENTRY_EXIT_VOLUME_NOT_CLOSED', true);
  }
  // Hashed ticket references cannot order distinct fills sharing one timestamp.
  // Do not manufacture a lifecycle order from their lexicographic hash order.
  const timeGroups = new Map();
  for (const deal of deals) {
    const key = `${deal.timeRawSeconds}|${deal.timeRawMilliseconds}`;
    if (!timeGroups.has(key)) timeGroups.set(key, new Set());
    timeGroups.get(key).add(deal.entry === 0 ? 'entry' : 'exit');
  }
  if ([...timeGroups.values()].some((types) => types.size > 1)) {
    add('ENTRY_EXIT_ORDER_WITHIN_TIMESTAMP_UNVERIFIED', true);
  }
  let runningVolume = 0;
  for (const deal of deals) {
    runningVolume += deal.entry === 0 ? deal.volume : -deal.volume;
    if (runningVolume < -tolerance(runningVolume, 0)) add('EXIT_PRECEDES_MATCHING_ENTRY_VOLUME', true);
  }

  const orderLinked = Boolean(local && local.positionRef === input.positionRef
    && local.side === side && entryDeals.some((deal) => deal.orderMatchesAudit === true));
  const storedDealsLinked = Boolean(local && local.positionRef === input.positionRef
    && local.side === side && entryDeals.some((deal) => deal.entryDealMatchesStored === true)
    && exitDeals.some((deal) => deal.closeDealMatchesStored === true));
  let accountSource = 'UNVERIFIED';
  if (input.storedAccountMatches === true) accountSource = 'STORED_ACCOUNT_MATCHED_CURRENT_AUTHENTICATED_ACCOUNT';
  else if (input.storedAccountMatches === null) {
    add('HISTORICAL_STORED_ACCOUNT_IDENTITY_MISSING');
    if (orderLinked) accountSource = 'CURRENT_ACCOUNT_EXACT_POSITION_AND_AUDIT_ENTRY_ORDER';
    else if (storedDealsLinked) accountSource = 'CURRENT_ACCOUNT_EXACT_POSITION_AND_STORED_ENTRY_EXIT_DEALS';
    else add('CURRENT_ACCOUNT_LOCAL_IDENTITY_CHAIN_MISSING', true);
  }

  let aggregate = null;
  if (!blockers.length) {
    const gross = sum(deals, 'profit');
    const commission = sum(deals, 'commission');
    const swap = sum(deals, 'swap');
    const fee = sum(deals, 'fee');
    aggregate = {
      symbol: deals[0].symbol, side, entryVolume, exitVolume,
      entryVwap: sum(entryDeals.map((deal) => ({ weighted: deal.price * deal.volume })), 'weighted') / entryVolume,
      exitVwap: sum(exitDeals.map((deal) => ({ weighted: deal.price * deal.volume })), 'weighted') / exitVolume,
      gross, commission, swap, fee, net: gross + commission + swap + fee,
      dealCount: deals.length, entryDealCount: entryDeals.length, exitDealCount: exitDeals.length,
      dealRefs: deals.map((deal) => deal.dealRef),
      firstEntryTimeRaw: rawTime(entryDeals[0]), lastExitTimeRaw: rawTime(exitDeals.at(-1)),
      firstDealTimeRaw: rawTime(deals[0]), lastDealTimeRaw: rawTime(deals.at(-1)),
      exitReasons: [...new Set(exitDeals.map((deal) => deal.reason))],
      containsCloseBy: exitDeals.some((deal) => deal.entry === 3),
      timeConversion: 'NOT_PERFORMED_RAW_BROKER_DOMAIN_ONLY',
    };
    if (Object.values(aggregate).some((value) => typeof value === 'number' && !Number.isFinite(value))) {
      add('AGGREGATE_NUMERIC_OVERFLOW', true);
      aggregate = null;
    }
  }
  const deltas = aggregate && local ? {
    convention: 'BROKER_MINUS_LOCAL',
    auditPnlBasis: 'UNATTESTED_COMPARE_TO_BROKER_NET_FOR_DIAGNOSIS_ONLY',
    audit: {
      entry: difference(aggregate.entryVwap, local.audit?.entry),
      exit: difference(aggregate.exitVwap, local.audit?.exit),
      volume: difference(aggregate.entryVolume, local.audit?.volume),
      netMinusReportedPnl: difference(aggregate.net, local.audit?.pnl),
    },
    stored: {
      entry: difference(aggregate.entryVwap, local.stored?.entry),
      exit: difference(aggregate.exitVwap, local.stored?.exit),
      volume: difference(aggregate.entryVolume, local.stored?.volume),
      grossPnl: difference(aggregate.gross, local.stored?.grossPnl),
      commission: difference(aggregate.commission, local.stored?.commission),
      swap: difference(aggregate.swap, local.stored?.swap),
      fee: difference(aggregate.fee, local.stored?.fee),
      netPnl: difference(aggregate.net, local.stored?.netPnl),
    },
  } : null;
  if (deltas) {
    for (const section of ['audit', 'stored']) {
      for (const [field, delta] of Object.entries(deltas[section])) {
        if (delta === null) add(`LOCAL_${section.toUpperCase()}_${field.toUpperCase()}_MISSING`);
        else if (differs(delta, 0)) add(`LOCAL_${section.toUpperCase()}_${field.toUpperCase()}_DIFFERS`);
      }
    }
  } else if (!local) add('LOCAL_COMPARISON_NOT_SUPPLIED');

  return {
    schemaVersion: 'us30_strict_broker_position_reconciliation_v1',
    positionRef: validRef(input.positionRef) ? input.positionRef : null,
    status: blockers.length ? 'rejected' : issues.length ? 'needs-review' : 'matched',
    brokerEvidenceStatus: blockers.length ? 'rejected' : 'verified',
    issues, blockers, aggregate, deltas,
    accountEvidence: {
      source: accountSource,
      historicalStoredAccountVerified: input.storedAccountMatches === true,
      auditEntryOrderLinked: orderLinked,
      storedEntryExitDealsLinked: storedDealsLinked,
      requiresAuthenticatedCollectorEnvelope: true,
      referenceLimit: 'HASHED_REFERENCES_CANNOT_INDEPENDENTLY_ATTEST_NATIVE_TICKET_VALUES',
    },
    rawDealsSha256: typeof input.rawDealsSha256 === 'string' && /^[a-f0-9]{64}$/.test(input.rawDealsSha256)
      ? input.rawDealsSha256 : null,
    writes: 0, brokerCalls: 0,
  };
}

module.exports = { reconcilePosition };
