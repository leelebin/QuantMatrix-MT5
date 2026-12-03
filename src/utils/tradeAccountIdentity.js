const crypto = require('crypto');

const ACCOUNT_IDENTITY_FIELDS = [
  'accountKey',
  'accountBroker',
  'accountLogin',
  'accountServer',
  'accountMode',
  'accountScope',
  'accountHistoryLabel',
  'accountIdentitySource',
];

function hasValue(value) {
  return value != null && String(value).trim() !== '';
}

function readAccountField(accountInfo = {}, names = []) {
  const nested = accountInfo && typeof accountInfo.accountInfo === 'object'
    ? accountInfo.accountInfo
    : null;

  for (const source of [accountInfo || {}, nested || {}]) {
    for (const name of names) {
      if (hasValue(source[name])) return source[name];
    }
  }
  return null;
}

function normalizeAccountMode(accountInfo = {}) {
  const raw = readAccountField(accountInfo, [
    'tradeModeName',
    'trade_mode_name',
    'accountMode',
    'modeName',
    'tradeMode',
    'trade_mode',
  ]);
  const normalized = String(raw ?? '').trim().toUpperCase();
  if (normalized === '2' || normalized.includes('REAL')) return 'REAL';
  if (normalized === '0' || normalized.includes('DEMO')) return 'DEMO';
  if (normalized === '1' || normalized.includes('CONTEST')) return 'CONTEST';
  return normalized || 'UNKNOWN';
}

function inferBrokerName(server = '') {
  const value = String(server || '').trim();
  const normalized = value.toLowerCase();
  if (normalized.includes('pepperstone')) return 'Pepperstone';
  if (normalized.includes('elev8')) return 'Elev8';
  if (!value) return 'Unknown Broker';
  return value.split(/[-_\s]/).filter(Boolean)[0] || value;
}

function buildAccountKey({ login, server, mode } = {}) {
  const normalizedLogin = String(login ?? '').trim();
  const normalizedServer = String(server ?? '').trim().toLowerCase();
  const normalizedMode = String(mode || 'UNKNOWN').trim().toUpperCase();
  if (!normalizedLogin || !normalizedServer) return null;
  const identity = `${normalizedServer}|${normalizedLogin}|${normalizedMode}`;
  return `acct_${crypto.createHash('sha256').update(identity).digest('hex').slice(0, 20)}`;
}

function buildAccountHistoryLabel(fields = {}) {
  const broker = String(fields.accountBroker || inferBrokerName(fields.accountServer)).trim();
  const login = String(fields.accountLogin || '').trim();
  const server = String(fields.accountServer || '').trim();
  return [broker, login ? `#${login}` : '', server].filter(Boolean).join(' | ');
}

function buildTradeAccountFields(accountInfo = {}, options = {}) {
  const login = readAccountField(accountInfo, ['login', 'accountLogin', 'account_login']);
  const server = readAccountField(accountInfo, ['server', 'accountServer', 'account_server']);
  const mode = options.mode || normalizeAccountMode(accountInfo);
  const accountLogin = hasValue(login) ? String(login).trim() : null;
  const accountServer = hasValue(server) ? String(server).trim() : null;
  const accountMode = String(mode || 'UNKNOWN').trim().toUpperCase() || 'UNKNOWN';
  const accountBroker = String(options.broker || inferBrokerName(accountServer)).trim();
  const accountKey = buildAccountKey({ login: accountLogin, server: accountServer, mode: accountMode });
  const fields = {
    accountKey,
    accountBroker,
    accountLogin,
    accountServer,
    accountMode,
    accountScope: String(options.scope || 'live').trim().toLowerCase(),
    accountIdentitySource: String(options.identitySource || 'runtime_account').trim(),
  };
  fields.accountHistoryLabel = buildAccountHistoryLabel(fields);
  return fields;
}

function normalizeTradeAccountFields(record = {}) {
  const accountLogin = hasValue(record.accountLogin) ? String(record.accountLogin).trim() : null;
  const accountServer = hasValue(record.accountServer) ? String(record.accountServer).trim() : null;
  const accountMode = String(record.accountMode || 'UNKNOWN').trim().toUpperCase() || 'UNKNOWN';
  const accountBroker = String(record.accountBroker || inferBrokerName(accountServer)).trim();
  const accountKey = record.accountKey || buildAccountKey({
    login: accountLogin,
    server: accountServer,
    mode: accountMode,
  });
  const normalized = {
    ...record,
    accountKey: accountKey || null,
    accountBroker,
    accountLogin,
    accountServer,
    accountMode,
    accountScope: String(record.accountScope || record.scope || 'live').trim().toLowerCase(),
    accountIdentitySource: record.accountIdentitySource || null,
  };
  normalized.accountHistoryLabel = record.accountHistoryLabel || buildAccountHistoryLabel(normalized);
  return normalized;
}

function pickTradeAccountFields(record = {}) {
  const normalized = normalizeTradeAccountFields(record);
  return ACCOUNT_IDENTITY_FIELDS.reduce((fields, key) => {
    fields[key] = normalized[key] ?? null;
    return fields;
  }, {});
}

function accountsAreCompatible(left = {}, right = {}) {
  const leftKey = left.accountKey || null;
  const rightKey = right.accountKey || null;
  if (leftKey && rightKey) return leftKey === rightKey;
  return true;
}

module.exports = {
  ACCOUNT_IDENTITY_FIELDS,
  accountsAreCompatible,
  buildAccountHistoryLabel,
  buildAccountKey,
  buildTradeAccountFields,
  inferBrokerName,
  normalizeTradeAccountFields,
  pickTradeAccountFields,
  readAccountField,
};
