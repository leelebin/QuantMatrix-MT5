const { reconcilePosition } = require('../scripts/reconcile-us30-broker-evidence');

const positionRef = 'aaaaaaaaaaaaaaaa';
const rawDeal = (overrides = {}) => ({
  dealRef: '1111111111111111', orderRef: '3333333333333333', positionRef,
  positionMatches: true, symbol: 'US30', type: 0, entry: 0,
  timeRawSeconds: 1788220800, timeRawMilliseconds: 1788220800000,
  timeLabel: '2026-09-01T00:00:00+00:00', timeDomain: 'BROKER_EPOCH_RENDERED_LABEL_UTC_NOT_ATTESTED',
  volume: 0.1, price: 100, profit: 0, commission: -0.2, swap: 0, fee: 0,
  reason: 3, magic: 202400, entryDealMatchesStored: true, closeDealMatchesStored: false,
  orderMatchesAudit: true, ...overrides,
});
const fixture = () => ({
  positionRef, storedAccountMatches: true, nativeDealsStatus: 'RETURNED', currentlyOpen: false,
  rawDealsSha256: 'f'.repeat(64),
  deals: [rawDeal(), rawDeal({ dealRef: '2222222222222222', orderRef: '4444444444444444',
    type: 1, entry: 1, timeRawSeconds: 1788220860, timeRawMilliseconds: 1788220860000,
    timeLabel: '2026-09-01T00:01:00+00:00', price: 110, profit: 10, commission: -0.3,
    swap: -0.1, fee: -0.05, reason: 5, magic: 0, entryDealMatchesStored: false,
    closeDealMatchesStored: true, orderMatchesAudit: false })],
});
const local = () => ({ positionRef, side: 'BUY',
  audit: { entry: 100, exit: 110, volume: 0.1, pnl: 9.35 },
  stored: { entry: 100, exit: 110, volume: 0.1, grossPnl: 10,
    commission: -0.5, swap: -0.1, fee: -0.05, netPnl: 9.35 },
});
const run = (row = fixture(), stored = local(), options = { marginMode: 2 }) => reconcilePosition(row, stored, options);

test('aggregates exact closed position and signed fees without double charging or modifying inputs', () => {
  const row = fixture();
  const stored = local();
  const before = JSON.stringify({ row, stored });
  const result = run(row, stored);
  expect(result.status).toBe('matched');
  expect(result.aggregate).toMatchObject({ entryVolume: 0.1, exitVolume: 0.1,
    entryVwap: 100, exitVwap: 110, gross: 10, commission: -0.5, swap: -0.1, fee: -0.05 });
  expect(result.aggregate.net).toBeCloseTo(9.35, 10);
  expect(result.aggregate.lastExitTimeRaw.seconds).toBe(1788220860);
  expect(result.aggregate.timeConversion).toBe('NOT_PERFORMED_RAW_BROKER_DOMAIN_ONLY');
  expect(result.deltas.stored.netPnl).toBeCloseTo(0, 10);
  expect(JSON.stringify({ row, stored })).toBe(before);
  expect(result).toMatchObject({ writes: 0, brokerCalls: 0 });
});

test('uses volume weighted fills and all partial closes, including entry-side commissions', () => {
  const row = fixture();
  row.deals = [rawDeal({ volume: 0.04 }), rawDeal({ dealRef: '5555555555555555',
    volume: 0.06, price: 102, commission: -0.3 }),
  { ...row.deals[1], volume: 0.03, price: 108, profit: 3 },
  { ...row.deals[1], dealRef: '6666666666666666', volume: 0.07, price: 112, profit: 7 }];
  const result = run(row, null);
  expect(result.brokerEvidenceStatus).toBe('verified');
  expect(result.aggregate.entryVwap).toBeCloseTo(101.2, 10);
  expect(result.aggregate.exitVwap).toBeCloseTo(110.8, 10);
  expect(result.aggregate.dealCount).toBe(4);
  expect(result.aggregate.commission).toBeCloseTo(-1.1, 10);
});

test.each([
  ['native status', (row) => { row.nativeDealsStatus = 'EMPTY_UNATTESTED'; }, 'NATIVE_DEALS_NOT_RETURNED'],
  ['position identity', (row) => { row.deals[0].positionMatches = false; }, 'DEAL_POSITION_MISMATCH'],
  ['zero deal reference', (row) => { row.deals[0].dealRef = '5feceb66ffc86f38'; }, 'DEAL_REF_INVALID'],
  ['mixed symbol', (row) => { row.deals[1].symbol = 'OTHER'; }, 'MIXED_OR_MISSING_SYMBOL'],
  ['wrong exit direction', (row) => { row.deals[1].type = 0; }, 'EXIT_DIRECTION_MISMATCH'],
  ['reverse netting deal', (row) => { row.deals[1].entry = 2; }, 'INOUT_REVERSAL_REQUIRES_SEPARATE_ACCOUNTING'],
  ['still open', (row) => { row.currentlyOpen = true; }, 'POSITION_STILL_OPEN'],
  ['absence unverified', (row) => { row.currentlyOpen = null; }, 'CURRENT_POSITION_ABSENCE_UNVERIFIED'],
  ['incomplete close', (row) => { row.deals[1].volume = 0.05; }, 'ENTRY_EXIT_VOLUME_NOT_CLOSED'],
  ['wrong stored account', (row) => { row.storedAccountMatches = false; }, 'STORED_ACCOUNT_MISMATCH'],
  ['inconsistent raw time', (row) => { row.deals[0].timeRawMilliseconds += 2000; }, 'DEAL_RAW_TIME_FIELDS_DISAGREE'],
  ['missing raw digest', (row) => { delete row.rawDealsSha256; }, 'RAW_DEALS_DIGEST_INVALID'],
])('rejects %s rather than manufacturing completed trade evidence', (_, change, issue) => {
  const row = fixture(); change(row);
  const result = run(row);
  expect(result.status).toBe('rejected');
  expect(result.aggregate).toBeNull();
  expect(result.deltas).toBeNull();
  expect(result.issues).toContain(issue);
});

test.each([null, '', undefined, false, NaN, Infinity])('rejects incomplete or invalid native fee %s', (fee) => {
  const row = fixture(); row.deals[0].fee = fee;
  expect(run(row).blockers).toContain('DEAL_FEE_INVALID');
});

test('does not double-count identical deals and rejects conflicting duplicate IDs', () => {
  const row = fixture(); row.deals.push({ ...row.deals[0] });
  const result = run(row);
  expect(result.aggregate.entryVolume).toBe(0.1);
  expect(result.issues).toContain('IDENTICAL_DUPLICATE_DEAL_IGNORED');
  row.deals[2].price = 101;
  expect(run(row).blockers).toContain('CONFLICTING_DUPLICATE_DEAL_REF');
});

test('labels close-by attribution and never presents it as an ordinary matched exit', () => {
  const row = fixture(); row.deals[1].entry = 3;
  const result = run(row);
  expect(result.status).toBe('needs-review');
  expect(result.aggregate.containsCloseBy).toBe(true);
  expect(result.issues).toContain('OUT_BY_CLOSE_BY_REQUIRES_SEPARATE_ATTRIBUTION');
});

test('missing historical account can be linked by exact audit entry order without claiming historical attestation', () => {
  const row = fixture(); row.storedAccountMatches = null;
  const result = run(row);
  expect(result.brokerEvidenceStatus).toBe('verified');
  expect(result.status).toBe('needs-review');
  expect(result.accountEvidence).toMatchObject({
    source: 'CURRENT_ACCOUNT_EXACT_POSITION_AND_AUDIT_ENTRY_ORDER', historicalStoredAccountVerified: false,
  });
  row.deals.forEach((deal) => { deal.orderMatchesAudit = false; deal.entryDealMatchesStored = false; });
  expect(run(row).blockers).toContain('CURRENT_ACCOUNT_LOCAL_IDENTITY_CHAIN_MISSING');
});

test('supports exact stored entry and exit deal chain when audit order link is absent', () => {
  const row = fixture(); row.storedAccountMatches = null;
  row.deals.forEach((deal) => { deal.orderMatchesAudit = false; });
  expect(run(row).accountEvidence.source).toBe('CURRENT_ACCOUNT_EXACT_POSITION_AND_STORED_ENTRY_EXIT_DEALS');
});

test('reports mismatch deltas and leaves missing local values unknown', () => {
  const stored = local(); stored.audit.entry = 99; stored.stored.netPnl = -10; stored.stored.fee = null;
  const result = run(fixture(), stored);
  expect(result.status).toBe('needs-review');
  expect(result.brokerEvidenceStatus).toBe('verified');
  expect(result.deltas.audit.entry).toBe(1);
  expect(result.deltas.stored.netPnl).toBeCloseTo(19.35, 10);
  expect(result.deltas.stored.fee).toBeNull();
  expect(result.issues).toContain('LOCAL_STORED_NETPNL_DIFFERS');
});

test('rejects unsupported account mode and incorrect local position or side', () => {
  expect(run(fixture(), local(), { marginMode: 0 }).blockers).toContain('RETAIL_HEDGING_NOT_VERIFIED');
  expect(run(fixture(), { ...local(), positionRef: 'bbbbbbbbbbbbbbbb' }).blockers).toContain('LOCAL_POSITION_REF_MISMATCH');
  expect(run(fixture(), { ...local(), side: 'SELL' }).blockers).toContain('LOCAL_SIDE_MISSING_OR_MISMATCH');
});

test('SELL entry with BUY exit is supported, and exit-before-entry is rejected', () => {
  const row = fixture(); row.deals[0].type = 1; row.deals[1].type = 0;
  expect(run(row, { ...local(), side: 'SELL' }).status).toBe('matched');
  row.deals[1].timeRawSeconds = 1788220700; row.deals[1].timeRawMilliseconds = 1788220700000;
  expect(run(row, { ...local(), side: 'SELL' }).blockers).toContain('EXIT_PRECEDES_MATCHING_ENTRY_VOLUME');
});

test('does not infer execution order from hashed references at an identical timestamp', () => {
  const row = fixture();
  row.deals[1].timeRawSeconds = row.deals[0].timeRawSeconds;
  row.deals[1].timeRawMilliseconds = row.deals[0].timeRawMilliseconds;
  expect(run(row).blockers).toContain('ENTRY_EXIT_ORDER_WITHIN_TIMESTAMP_UNVERIFIED');
});

test('keeps positive rebates signed and missing milliseconds explicit', () => {
  const row = fixture(); row.deals[0].commission = 0.2; row.deals[0].timeRawMilliseconds = 0;
  const result = run(row, null);
  expect(result.aggregate.commission).toBeCloseTo(-0.1, 10);
  expect(result.aggregate.net).toBeCloseTo(9.75, 10);
  expect(result.issues).toContain('DEAL_TIME_MILLISECONDS_UNAVAILABLE');
});
