const fs = require('fs');
const path = require('path');

describe('Backtest History frontend pagination contract', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');

  test('uses a scrollable append-only history table instead of the old ten-row cap', () => {
    expect(html).toContain('const BACKTEST_HISTORY_PAGE_SIZE = 50;');
    expect(html).toContain('class="backtest-history-viewport"');
    expect(html).toContain('handleBacktestHistoryScroll(event)');
    expect(html).toContain("insertAdjacentHTML('beforeend'");
    expect(html).not.toContain('/api/symbol-customs/backtests?limit=10');
    expect(html).not.toContain('/api/backtest/results?limit=10');
    expect(html).not.toContain('rawRows.slice(0, 10)');
  });

  test('keeps sticky headers and a visible loaded-total status', () => {
    expect(html).toContain('.backtest-history-table thead th{position:sticky');
    expect(html).toContain("status.textContent = 'Loaded '");
    expect(html).toContain('Scroll down to load older records');
    expect(html).toContain('All records loaded');
  });
});
