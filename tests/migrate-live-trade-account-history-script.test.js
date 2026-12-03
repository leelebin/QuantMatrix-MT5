jest.mock('../src/config/db', () => ({
  tradesDb: {},
  executionAuditDb: {},
}));

jest.mock('../src/services/liveTradeArchiveService', () => ({}));

const {
  CONFIRM_TOKEN,
  isMissingAccountIdentity,
  maskLogin,
  parseArgs,
  selectLegacyIdentity,
} = require('../scripts/migrate-live-trade-account-history');

describe('migrate live trade account history script', () => {
  test('parses confirmation and masks account output', () => {
    expect(parseArgs([`--confirm=${CONFIRM_TOKEN}`, '--server=Elev8-Real2'])).toEqual({
      confirm: CONFIRM_TOKEN,
      server: 'Elev8-Real2',
    });
    expect(maskLogin('12345678')).toBe('****5678');
  });

  test('selects the dominant audited login for a legacy server', () => {
    const selected = selectLegacyIdentity([
      { accountServer: 'Elev8-Real2', accountLogin: '1111' },
      { accountServer: 'Elev8-Real2', accountLogin: '1111' },
      { accountServer: 'Elev8-Real2', accountLogin: '2222' },
    ], 'Elev8-Real2');
    expect(selected).toEqual({ login: '1111', count: 2 });
  });

  test('only backfills records without an account key', () => {
    expect(isMissingAccountIdentity({})).toBe(true);
    expect(isMissingAccountIdentity({ accountKey: 'acct_existing' })).toBe(false);
  });
});
