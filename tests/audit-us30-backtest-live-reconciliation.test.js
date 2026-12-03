const { parseLines, reconcile, projectSavedBacktest } = require('../scripts/audit-us30-backtest-live-reconciliation');
const strategy = 'US30_PROBABILITY_RANGE_SCALPER_V1';
const wrap = (value) => ({ value, file: 'fixture', line: 1 });
const open = { strategy, scope: 'live', stage: 'ORDER_OPENED', symbol: 'US30',
  timestamp: '2026-07-13T14:06:52Z', signal: 'BUY', positionDbId: 'local',
  price: 100, calculatedLot: 0.1, details: { mt5PositionId: '123', mt5EntryDealId: '0' } };
const trade = { strategy, symbol: 'US30', mt5PositionId: '123', mt5EntryDealId: '10',
  mt5CloseDealId: '11', entryPrice: 101, exitPrice: 90, lotSize: 0.1,
  commission: 0, swap: 0, fee: 0, profitLoss: -1.1, accountLogin: 'SECRET_ACCOUNT' };

test('matches exact position identity, labels missing candle, and never exposes account or ticket', () => {
  const [r] = reconcile([wrap(open)], [wrap(trade)]);
  expect(r.stored.entry).toBe(101);
  expect(r.brokerAuthority).toBe('LOCAL_DEAL_LINKED_HISTORY_NOT_REATTESTED');
  expect(r.issues).toContain('SIGNAL_CANDLE_IDENTITY_MISSING');
  expect(r.status).toBe('needs-review');
  expect(JSON.stringify(r)).not.toContain('SECRET_ACCOUNT');
  expect(r).not.toHaveProperty('mt5PositionId');
});
test('zero/missing deal IDs never become broker confirmation', () => {
  const [r] = reconcile([wrap(open)], [wrap({ ...trade, mt5EntryDealId: '0' })]);
  expect(r.issues).toContain('EXACT_ENTRY_EXIT_DEALS_MISSING');
});
test('duplicate position matches remain ambiguous instead of selecting a convenient row', () => {
  const [r] = reconcile([wrap(open)], [wrap(trade), wrap(trade)]);
  expect(r.issues).toContain('AMBIGUOUS_POSITION_MATCH');
});
test('absent numeric fields remain null, not invented zero fees or P/L', () => {
  const [r] = reconcile([wrap(open)], [wrap({ ...trade, fee: undefined, profitLoss: '' })]);
  expect(r.stored.fee).toBeNull();
  expect(r.stored.netPnl).toBeNull();
});
test('NeDB replay honors deletions and latest versions without opening a database', () => {
  const lines = [{ _id: 'a', price: 1 }, { _id: 'a', price: 2 },
    { _id: 'b' }, { _id: 'b', $$deleted: true }].map(JSON.stringify).join('\n');
  expect(parseLines(lines, 'fixture', true).map((r) => r.value)).toEqual([{ _id: 'a', price: 2 }]);
});
test('malformed evidence fails closed without echoing private content', () => {
  expect(() => parseLines('private broken data', 'fixture', true)).toThrow('Malformed evidence: fixture:1');
});

test('saved backtest stays separate from live evidence until time and valuation contracts are attested', () => {
  const result = projectSavedBacktest({ trades: [{ entryTime: '2026-07-13T18:20:00Z', side: 'SELL',
    entryPrice: 100, exitPrice: 90, lotSize: 0.01, pnl: 1, accountLogin: 'SECRET' }] }, 'fixture');
  expect(result.automaticLiveJoin).toBe(false);
  expect(result.july13Trades[0].signalCandle).toBeNull();
  expect(result.july13Trades[0].volume).toBe(0.01);
  expect(JSON.stringify(result)).not.toContain('SECRET');
});
