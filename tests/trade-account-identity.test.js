const {
  accountsAreCompatible,
  buildTradeAccountFields,
  inferBrokerName,
  normalizeTradeAccountFields,
} = require('../src/utils/tradeAccountIdentity');

describe('trade account identity', () => {
  test('builds stable and readable Pepperstone account fields', () => {
    const first = buildTradeAccountFields({
      login: 12345678,
      server: 'Pepperstone-Live01',
      tradeModeName: 'REAL',
    }, { scope: 'live' });
    const second = buildTradeAccountFields({
      accountInfo: {
        login: '12345678',
        server: 'Pepperstone-Live01',
        trade_mode: 2,
      },
    }, { scope: 'live' });

    expect(first).toEqual(expect.objectContaining({
      accountBroker: 'Pepperstone',
      accountLogin: '12345678',
      accountServer: 'Pepperstone-Live01',
      accountMode: 'REAL',
      accountScope: 'live',
      accountHistoryLabel: 'Pepperstone | #12345678 | Pepperstone-Live01',
    }));
    expect(first.accountKey).toBe(second.accountKey);
  });

  test('separates identical MT5 tickets that belong to different accounts', () => {
    const elev8 = buildTradeAccountFields({ login: '1111', server: 'Elev8-Real2', tradeModeName: 'REAL' });
    const pepperstone = buildTradeAccountFields({ login: '2222', server: 'Pepperstone-Live01', tradeModeName: 'REAL' });

    expect(inferBrokerName('Elev8-Real2')).toBe('Elev8');
    expect(accountsAreCompatible(elev8, pepperstone)).toBe(false);
    expect(elev8.accountKey).not.toBe(pepperstone.accountKey);
  });

  test('normalizes legacy records without inventing a false account key', () => {
    const normalized = normalizeTradeAccountFields({ symbol: 'EURUSD', scope: 'live' });
    expect(normalized.accountKey).toBeNull();
    expect(normalized.accountHistoryLabel).toBe('Unknown Broker');
  });
});
