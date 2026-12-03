const fetcher = require('../scripts/fetch-xauusd-macro-exogenous-data-v1');
const diagnostic = require('../scripts/diagnose-xauusd-macro-shock-pullback-v1');

describe('XAUUSD macro shock pullback V1 research contracts', () => {
  test('parses official FRED rows while rejecting missing observations', () => {
    const rows = fetcher.normalizeDollar([
      'observation_date,DTWEXBGS',
      '2018-01-02,109.6445',
      '2018-01-03,',
      '2018-01-04,109.4777',
    ].join('\n'));
    expect(rows).toEqual([
      { date: '2018-01-02', value: 109.6445 },
      { date: '2018-01-04', value: 109.4777 },
    ]);
  });

  test('parses Treasury MM/DD/YYYY dates and the 10-year real yield', () => {
    const rows = fetcher.normalizeTreasury([
      'Date,"5 YR","7 YR","10 YR","20 YR","30 YR"',
      '12/31/2018,1.00,0.99,0.98,1.09,1.21',
      '12/28/2018,1.04,1.01,N/A,1.11,1.21',
    ].join('\n'));
    expect(rows).toEqual([{ date: '2018-12-31', value: 0.98 }]);
  });

  test('applies conservative publication lags', () => {
    expect(new Date(diagnostic.nextCalendarMidnight('2026-07-17')).toISOString()).toBe('2026-07-18T00:00:00.000Z');
    expect(new Date(diagnostic.nextWeekdayAt22('2026-07-17')).toISOString()).toBe('2026-07-20T22:00:00.000Z');
  });

  test('freezes exactly 32 candidates and fails closed on missing macro data', () => {
    const grid = diagnostic.buildGrid();
    expect(grid).toHaveLength(32);
    expect(diagnostic.macroSide({ macroDollarZ3: -2, macroRealYieldZ3: null }, grid[4])).toBe('NONE');
    expect(diagnostic.macroSide({ macroDollarZ3: -2, macroRealYieldZ3: -2 }, grid[0])).toBe('BUY');
    expect(diagnostic.macroSide({ macroDollarZ3: 2, macroRealYieldZ3: 2 }, grid[0])).toBe('SELL');
  });

  test('keeps the final holdout separate from training and validation', () => {
    expect(diagnostic.SPLIT.training.to).toBe(diagnostic.SPLIT.fold1.from);
    expect(diagnostic.SPLIT.fold1.to).toBe(diagnostic.SPLIT.fold2.from);
    expect(diagnostic.SPLIT.fold2.to).toBe(diagnostic.SPLIT.fold3.from);
    expect(diagnostic.SPLIT.fold3.to).toBe(diagnostic.SPLIT.holdout.from);
    expect(diagnostic.SPLIT.holdout.to).toBe('2026-07-18T00:00:00.000Z');
  });

  test('computes drawdown and consecutive losses without hiding failed trades', () => {
    const summary = diagnostic.summarize([
      { r: 1.8, exitTime: '2020-01-01T00:00:00.000Z' },
      { r: -1, exitTime: '2020-01-02T00:00:00.000Z' },
      { r: -1, exitTime: '2020-01-03T00:00:00.000Z' },
    ]);
    expect(summary.trades).toBe(3);
    expect(summary.profitFactor).toBe(0.9);
    expect(summary.netR).toBe(-0.2);
    expect(summary.maxDrawdownR).toBe(2);
    expect(summary.maxConsecutiveLosses).toBe(2);
  });
});
