const fs = require('fs');
const path = require('path');

describe('trade account history UI', () => {
  const html = fs.readFileSync(path.resolve(__dirname, '..', 'public', 'index.html'), 'utf8');

  test('offers an account filter and renders broker account identity per row', () => {
    expect(html).toContain('id="tradeFilterAccount"');
    expect(html).toContain('function loadTradeAccounts()');
    expect(html).toContain('function renderTradeAccount(trade = {})');
    expect(html).toContain('<th>Broker Account</th>');
    expect(html).toContain("accountKey: document.getElementById('tradeFilterAccount')?.value || ''");
  });
});
