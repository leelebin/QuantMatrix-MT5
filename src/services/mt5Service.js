/**
 * MT5 Connection Service
 * Manages connection to MetaTrader 5 via Python bridge (direct broker connection)
 */

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const dotenv = require('dotenv');
const symbolResolver = require('./symbolResolver');
const { createSymbolResolver } = symbolResolver;
const { buildTradeAccountFields } = require('../utils/tradeAccountIdentity');
const { BROKER_QUERY_CONTRACT, summarizeBrokerDealRows } = require('../utils/brokerSettlementContract');
const closeOwnership = require('../utils/closeOwnershipContract');

const COMMAND_TIMEOUT_MS = 30000;
const ORDER_FINALITY_CONTRACT = 'mt5_exact_close_order_finality_v1';
const ORDER_STATE_NAMES = ['STARTED', 'PLACED', 'CANCELED', 'PARTIAL', 'FILLED',
  'REJECTED', 'EXPIRED', 'REQUEST_ADD', 'REQUEST_MODIFY', 'REQUEST_CANCEL'];
const TERMINAL_ORDER_STATES = new Set(['CANCELED', 'FILLED', 'REJECTED', 'EXPIRED']);

function orderFinalityError(code) {
  // This describes this read-only query, NOT the outcome of an earlier send.
  return Object.assign(new Error(code), { code, readOnly: true, terminal: false });
}

function freezeOrderFinalityOwnership(proof) {
  try {
    closeOwnership.positionFromProof(proof, proof?.positionId);
    if (!closeOwnership.validTicket(proof.account.login) || typeof proof.account.login !== 'string'
      || typeof proof.account.server !== 'string' || !proof.account.server.trim()
      || ![0, 1, 2].includes(proof.account.tradeMode)
      || !['BUY', 'SELL'].includes(proof.type) || typeof proof.symbol !== 'string' || !proof.symbol.trim()
      || typeof proof.volume !== 'number' || !Number.isFinite(proof.volume) || proof.volume <= 0) {
      throw new Error('invalid');
    }
    return Object.freeze({ version: proof.version, accountKey: proof.accountKey,
      account: Object.freeze({ login: proof.account.login, server: proof.account.server,
        tradeMode: proof.account.tradeMode }),
      positionId: proof.positionId, symbol: proof.symbol, type: proof.type, volume: proof.volume,
      magic: proof.magic ?? null, comment: proof.comment ?? null });
  } catch (_) {
    throw orderFinalityError('ORDER_FINALITY_OWNERSHIP_REQUIRED');
  }
}

function verifyOrderFinalityAccount(account, proof) {
  if (!account || account.isHedging !== true || (account.marginMode ?? account.margin_mode) !== 2
      || buildTradeAccountFields(account).accountKey !== proof.accountKey) {
    throw orderFinalityError('ORDER_FINALITY_ACCOUNT_MISMATCH');
  }
}

function verifyOrderFinalityReceipt(receipt, orderId, proof) {
  const fail = () => { throw orderFinalityError('ORDER_FINALITY_RECEIPT_INVALID'); };
  if (!receipt || receipt.version !== ORDER_FINALITY_CONTRACT || receipt.orderId !== orderId
      || receipt.positionId !== proof.positionId || receipt.symbol !== proof.symbol
      || receipt.accountKey !== proof.accountKey || receipt.accountVerified !== true
      || receipt.hedgingVerified !== true || receipt.activeQueryComplete !== true
      || receipt.historyQueryComplete !== true) fail();
  const side = proof.type === 'BUY' ? 'SELL' : 'BUY';
  for (const rows of [receipt.activeBefore, receipt.history, receipt.activeAfter]) {
    if (!Array.isArray(rows) || rows.length > 1) fail();
    for (const row of rows) {
      if (!row || row.orderId !== orderId || row.positionId !== proof.positionId
        || row.symbol !== proof.symbol || row.type !== side || !Number.isInteger(row.state)
        || row.stateName !== (ORDER_STATE_NAMES[row.state] || 'UNKNOWN')
        || typeof row.volumeInitial !== 'number' || !Number.isFinite(row.volumeInitial) || row.volumeInitial <= 0
        || typeof row.volumeCurrent !== 'number' || !Number.isFinite(row.volumeCurrent) || row.volumeCurrent < 0
        || row.volumeCurrent > row.volumeInitial + Math.max(1e-8, row.volumeInitial * 1e-8)
        || (row.stateName === 'FILLED' && row.volumeCurrent > 1e-8)) fail();
    }
  }
  const active = receipt.activeBefore.length > 0 || receipt.activeAfter.length > 0;
  const historical = receipt.history[0];
  const terminal = !active && !!historical && TERMINAL_ORDER_STATES.has(historical.stateName);
  const reasonCode = active ? 'ORDER_FINALITY_ACTIVE_ORDER_PRESENT'
    : !historical ? 'ORDER_FINALITY_ORDER_NOT_FOUND'
      : terminal ? null : 'ORDER_FINALITY_HISTORY_NOT_TERMINAL';
  if (receipt.terminal !== terminal || receipt.reasonCode !== reasonCode) fail();
  return receipt;
}

const ACCOUNT_MODE_NAMES = {
  0: 'DEMO',
  1: 'CONTEST',
  2: 'REAL',
};

function normalizeTerminalPath(rawPath) {
  if (!rawPath) return null;

  const trimmed = String(rawPath).trim();
  if (!trimmed) return null;

  const unquoted = (
    (trimmed.startsWith('"') && trimmed.endsWith('"'))
    || (trimmed.startsWith("'") && trimmed.endsWith("'"))
  )
    ? trimmed.slice(1, -1).trim()
    : trimmed;

  return unquoted
    .replace(/[\\/]+/g, '/')
    .replace(/\/+$/, '')
    .toLowerCase();
}

function isStrictRuntimeIsolationEnabled(rawValue) {
  if (rawValue === undefined || rawValue === null || String(rawValue).trim() === '') {
    return true;
  }

  return !['false', '0', 'no', 'off'].includes(String(rawValue).trim().toLowerCase());
}

function readAccountField(accountInfo = {}, names = []) {
  const nested = accountInfo && typeof accountInfo.accountInfo === 'object'
    ? accountInfo.accountInfo
    : {};

  for (const source of [accountInfo || {}, nested || {}]) {
    for (const name of names) {
      if (source[name] !== undefined && source[name] !== null && source[name] !== '') {
        return source[name];
      }
    }
  }

  return null;
}

function normalizeBooleanFlag(value) {
  if (value === true || value === 1) return true;
  if (typeof value === 'string') {
    return ['true', '1', 'yes', 'y'].includes(value.trim().toLowerCase());
  }
  return false;
}

function normalizeTradeModeName(rawValue) {
  if (rawValue === undefined || rawValue === null || rawValue === '') {
    return null;
  }

  if (typeof rawValue === 'number') {
    return ACCOUNT_MODE_NAMES[rawValue] || null;
  }

  const normalized = String(rawValue).trim().toUpperCase().replace(/[\s-]+/g, '_');
  if (!normalized) return null;
  if (/^\d+$/.test(normalized)) {
    return ACCOUNT_MODE_NAMES[Number(normalized)] || null;
  }
  if (normalized.includes('REAL')) return 'REAL';
  if (normalized.includes('CONTEST')) return 'CONTEST';
  if (normalized.includes('DEMO')) return 'DEMO';
  return null;
}

function normalizeAccountMode(accountInfo = {}) {
  const modeCandidates = [
    readAccountField(accountInfo, ['tradeModeName', 'trade_mode_name', 'modeName', 'accountModeName']),
    readAccountField(accountInfo, ['tradeMode', 'trade_mode', 'mode', 'accountMode']),
  ];

  let tradeModeName = 'UNKNOWN';
  for (const candidate of modeCandidates) {
    const normalized = normalizeTradeModeName(candidate);
    if (normalized) {
      tradeModeName = normalized;
      break;
    }
  }

  const realFlag = normalizeBooleanFlag(readAccountField(accountInfo, ['isReal', 'real']));
  const demoFlag = normalizeBooleanFlag(readAccountField(accountInfo, ['isDemo', 'demo']));
  const contestFlag = normalizeBooleanFlag(readAccountField(accountInfo, ['isContest', 'contest']));

  if (tradeModeName === 'UNKNOWN') {
    if (realFlag) tradeModeName = 'REAL';
    else if (contestFlag) tradeModeName = 'CONTEST';
    else if (demoFlag) tradeModeName = 'DEMO';
  }

  return {
    tradeModeName,
    isReal: tradeModeName === 'REAL',
    isDemo: tradeModeName === 'DEMO',
    isContest: tradeModeName === 'CONTEST',
  };
}

class MT5Service {
  constructor(options = {}) {
    this.scope = options.scope || 'live';
    this.envPrefix = options.envPrefix || (this.scope === 'paper' ? 'MT5_PAPER' : 'MT5_LIVE');
    this.legacyPrefix = options.legacyPrefix || 'MT5';
    this.symbolResolver = options.symbolResolver || symbolResolver;
    this.process = null;
    this.connected = false;
    this.ready = false;
    this.connecting = false;
    this._pendingRequests = new Map();
    this._symbolResolutionPromises = new Map();
    this._requestId = 0;
    this._rl = null;
    const entryDealAttemptsSetting = options.entryDealRetryAttempts
      ?? process.env[`${this.envPrefix}_ENTRY_DEAL_RETRY_ATTEMPTS`]
      ?? process.env.MT5_ENTRY_DEAL_RETRY_ATTEMPTS;
    const entryDealDelaySetting = options.entryDealRetryDelayMs
      ?? process.env[`${this.envPrefix}_ENTRY_DEAL_RETRY_DELAY_MS`]
      ?? process.env.MT5_ENTRY_DEAL_RETRY_DELAY_MS;
    const configuredEntryDealAttempts = String(entryDealAttemptsSetting ?? '').trim() === ''
      ? Number.NaN
      : Number(entryDealAttemptsSetting);
    const configuredEntryDealDelayMs = String(entryDealDelaySetting ?? '').trim() === ''
      ? Number.NaN
      : Number(entryDealDelaySetting);
    this.entryDealRetryAttempts = Number.isInteger(configuredEntryDealAttempts)
      ? Math.max(1, Math.min(20, configuredEntryDealAttempts))
      : 10;
    this.entryDealRetryDelayMs = Number.isFinite(configuredEntryDealDelayMs)
      ? Math.max(0, Math.min(2000, configuredEntryDealDelayMs))
      : 250;
    this._wait = typeof options.wait === 'function'
      ? options.wait
      : (delayMs) => new Promise((resolve) => setTimeout(resolve, delayMs));
  }

  /**
   * Start the Python bridge process
   */
  _logPrefix() {
    return `[MT5:${this.scope}]`;
  }

  _envName(key, prefix = this.envPrefix) {
    return `${prefix}_${key}`;
  }

  _readEnvFileValues() {
    const envPath = path.resolve(process.cwd(), '.env');
    try {
      return dotenv.parse(fs.readFileSync(envPath, 'utf8'));
    } catch (_) {
      return {};
    }
  }

  _readRawEnv(name, envFileValues = this._readEnvFileValues()) {
    return process.env[name]
      || (Object.prototype.hasOwnProperty.call(envFileValues, name) ? envFileValues[name] : undefined);
  }

  reloadConnectionEnvFromFile() {
    const envFileValues = this._readEnvFileValues();
    const prefixes = [this.envPrefix, this.legacyPrefix];
    const keys = ['LOGIN', 'PASSWORD', 'SERVER', 'PATH'];
    const updated = {};

    prefixes.forEach((prefix) => {
      keys.forEach((key) => {
        const name = this._envName(key, prefix);
        if (Object.prototype.hasOwnProperty.call(envFileValues, name)) {
          process.env[name] = envFileValues[name];
          updated[name] = envFileValues[name];
        }
      });
    });

    return updated;
  }

  _readScopedEnv(key) {
    const envFileValues = this._readEnvFileValues();
    const scopedName = this._envName(key);
    const scopedValue = this._readRawEnv(scopedName, envFileValues);
    if (scopedValue) {
      return {
        value: scopedValue,
        name: scopedName,
        scoped: true,
      };
    }

    const legacyName = this._envName(key, this.legacyPrefix);
    const legacyValue = this._readRawEnv(legacyName, envFileValues);
    return {
      value: legacyValue,
      name: legacyName,
      scoped: false,
    };
  }

  getConnectionConfig() {
    const login = this._readScopedEnv('LOGIN');
    const password = this._readScopedEnv('PASSWORD');
    const server = this._readScopedEnv('SERVER');
    const terminalPath = this._readScopedEnv('PATH');

    return {
      scope: this.scope,
      login: login.value,
      password: password.value,
      server: server.value,
      path: terminalPath.value || null,
      env: {
        login: login.name,
        password: password.name,
        server: server.name,
        path: terminalPath.name,
      },
      usesLegacy: !login.scoped || !password.scoped || !server.scoped,
      pathScoped: Boolean(terminalPath.value) && terminalPath.scoped,
      pathUsesLegacy: Boolean(terminalPath.value) && !terminalPath.scoped,
    };
  }

  getPublicConnectionConfig() {
    const config = this.getConnectionConfig();
    return {
      scope: config.scope,
      login: config.login ? String(config.login) : null,
      server: config.server || null,
      pathConfigured: Boolean(config.path),
      pathScoped: config.pathScoped === true,
      pathUsesLegacy: config.pathUsesLegacy === true,
      env: config.env,
      usesLegacy: config.usesLegacy,
    };
  }

  getAccountConfigMatch(accountInfo = {}, config = this.getConnectionConfig()) {
    const expectedLogin = config.login ? String(config.login).trim() : '';
    const expectedServer = config.server ? String(config.server).trim().toLowerCase() : '';
    const actualLoginValue = readAccountField(accountInfo, ['login', 'accountLogin', 'account_login']);
    const actualServerValue = readAccountField(accountInfo, ['server', 'accountServer', 'account_server']);
    const actualLogin = actualLoginValue != null ? String(actualLoginValue).trim() : '';
    const actualServer = actualServerValue ? String(actualServerValue).trim().toLowerCase() : '';
    const loginMatches = !expectedLogin || actualLogin === expectedLogin;
    const serverMatches = !expectedServer || actualServer === expectedServer;

    return {
      matches: loginMatches && serverMatches,
      loginMatches,
      serverMatches,
      expected: {
        login: expectedLogin || null,
        server: config.server || null,
      },
      actual: {
        login: actualLoginValue ?? null,
        server: actualServerValue || null,
      },
    };
  }

  ensureAccountMatchesConfig(accountInfo = {}, config = this.getConnectionConfig()) {
    const match = this.getAccountConfigMatch(accountInfo, config);
    if (!match.matches) {
      throw new Error(
        `MT5 ${this.scope} connected account does not match configuration. `
        + `Expected ${match.expected.login || '--'}@${match.expected.server || '--'}, `
        + `got ${match.actual.login || '--'}@${match.actual.server || '--'}. `
        + 'Check MT5_LIVE_* / MT5_PAPER_* and use separate MT5 terminal paths when running live and paper together.'
      );
    }
    return match;
  }

  normalizeAccountMode(accountInfo = {}) {
    return normalizeAccountMode(accountInfo);
  }

  buildPublicAccountIdentity(accountInfo = {}) {
    const mode = this.normalizeAccountMode(accountInfo);
    return {
      login: readAccountField(accountInfo, ['login', 'accountLogin', 'account_login']),
      server: readAccountField(accountInfo, ['server', 'accountServer', 'account_server']),
      tradeModeName: mode.tradeModeName,
      isReal: mode.isReal,
      isDemo: mode.isDemo,
      balance: readAccountField(accountInfo, ['balance']),
      equity: readAccountField(accountInfo, ['equity']),
      currency: readAccountField(accountInfo, ['currency']),
    };
  }

  validateRuntimeAccountIdentity(accountInfo = {}, config = this.getConnectionConfig(), options = {}) {
    const {
      throwOnError = true,
      log = true,
    } = options;
    const strict = this._isStrictRuntimeIsolationEnabled();
    const match = this.getAccountConfigMatch(accountInfo, config);
    const account = this.buildPublicAccountIdentity(accountInfo);
    const mode = this.normalizeAccountMode(accountInfo);
    const warnings = [];
    const errors = [];

    if (!match.matches) {
      const mismatchParts = [];
      if (!match.loginMatches) mismatchParts.push('login');
      if (!match.serverMatches) mismatchParts.push('server');
      const message = `MT5 ${this.scope} connected account mismatch (${mismatchParts.join(', ')}): `
        + `expected ${match.expected.login || '--'}@${match.expected.server || '--'}, `
        + `got ${match.actual.login || '--'}@${match.actual.server || '--'}.`;
      if (strict) errors.push(message);
      else warnings.push(`${message} MT5_STRICT_RUNTIME_ISOLATION=false, continuing with identity mismatch risk.`);
    }

    if (this.scope === 'paper') {
      if (mode.isReal) {
        errors.push(
          `Paper MT5 runtime must not use a REAL account. Current account mode: ${mode.tradeModeName}. `
          + 'Configure MT5_PAPER_* with a DEMO or CONTEST account.'
        );
      } else if (!mode.isDemo && !mode.isContest) {
        errors.push(
          `Paper MT5 runtime requires a DEMO or CONTEST account. Current account mode: ${mode.tradeModeName}.`
        );
      }
    } else if (this.scope === 'live' && !mode.isReal) {
      const message = `Live MT5 runtime expects a REAL account. Current account mode: ${mode.tradeModeName}.`;
      if (strict) errors.push(message);
      else warnings.push(
        `${message} MT5_STRICT_RUNTIME_ISOLATION=false, continuing; live trading still requires a REAL account before orders run.`
      );
    }

    const validation = {
      ok: errors.length === 0,
      warnings,
      errors,
      strict,
    };

    if (log && errors.length > 0) {
      console.error(`${this._logPrefix()} Account identity validation failed: ${errors.join(' ')}`);
    }
    if (log && warnings.length > 0) {
      console.warn(`${this._logPrefix()} Account identity validation warning: ${warnings.join(' ')}`);
    }

    if (throwOnError && errors.length > 0) {
      const error = new Error(`MT5 ${this.scope} account identity validation failed. ${errors.join(' ')}`);
      error.code = 'MT5_ACCOUNT_IDENTITY_VALIDATION_FAILED';
      error.details = {
        scope: this.scope,
        strict,
        account,
        validation,
        expected: match.expected,
        actual: match.actual,
        config: {
          login: config.login ? String(config.login) : null,
          server: config.server || null,
          path: config.path || null,
          env: config.env,
        },
      };
      throw error;
    }

    return validation;
  }

  buildRuntimeIdentityStatus(accountInfo = null, validationOverride = null) {
    const config = this.getConnectionConfig();
    const account = accountInfo ? this.buildPublicAccountIdentity(accountInfo) : null;
    const validation = validationOverride || (
      accountInfo
        ? this.validateRuntimeAccountIdentity(accountInfo, config, { throwOnError: false, log: false })
        : {
            ok: false,
            warnings: [],
            errors: this.isConnected()
              ? [`MT5 ${this.scope} runtime is connected but account info is unavailable.`]
              : [],
            strict: this._isStrictRuntimeIsolationEnabled(),
          }
    );

    return {
      scope: this.scope,
      connected: this.isConnected(),
      mt5Path: config.path || null,
      account,
      validation,
    };
  }

  getConnectionDiagnostics(config = this.getConnectionConfig(), extra = {}) {
    const peerConfig = this.peerService ? this.peerService.getPublicConnectionConfig() : null;
    const recommendedPathEnv = `${this.envPrefix}_PATH`;
    const pathEnvName = config.path ? config.env.path : recommendedPathEnv;
    const likelyReasons = [];

    if (!config.path) {
      likelyReasons.push(
        `${pathEnvName} is not configured, so MetaTrader5 may attach to the already-open/default terminal instead of the ${this.scope} terminal.`
      );
    } else {
      likelyReasons.push(
        `${pathEnvName} is configured, but the terminal may be missing, blocked by Windows/UAC, updating, or waiting on a login prompt.`
      );
    }

    if (this.peerService?.connected) {
      likelyReasons.push(
        `${this.peerService.scope} MT5 runtime is already connected. Live and paper should use separate MT5 terminal paths.`
      );
    }

    likelyReasons.push(
      `Broker credentials/server may be rejected for ${config.login || '--'}@${config.server || '--'}, or this machine/VPS cannot open the MT5 terminal.`
    );

    return {
      scope: this.scope,
      expectedAccount: {
        login: config.login ? String(config.login) : null,
        server: config.server || null,
      },
      config: {
        login: config.login ? String(config.login) : null,
        server: config.server || null,
        pathConfigured: Boolean(config.path),
        path: config.path || null,
        usesLegacy: config.usesLegacy,
        env: {
          ...config.env,
          path: pathEnvName,
        },
      },
      peer: peerConfig ? {
        scope: peerConfig.scope,
        connected: Boolean(this.peerService?.connected),
        login: peerConfig.login,
        server: peerConfig.server,
        pathConfigured: peerConfig.pathConfigured,
        usesLegacy: peerConfig.usesLegacy,
      } : null,
      likelyReasons,
      ...extra,
    };
  }

  _checkTerminalIsolation(config) {
    if (!this.peerService || !this._isPeerRuntimeActive()) {
      return;
    }

    const peerConfig = this.peerService.getConnectionConfig();
    const currentPath = config.pathScoped ? normalizeTerminalPath(config.path) : null;
    const peerPath = peerConfig.pathScoped ? normalizeTerminalPath(peerConfig.path) : null;
    const strict = this._isStrictRuntimeIsolationEnabled();
    const reasons = [];
    const currentPathEnv = `${this.envPrefix}_PATH`;
    const peerPathEnv = `${this.peerService.envPrefix}_PATH`;

    if (!currentPath) {
      reasons.push(`${currentPathEnv} is required when live and paper MT5 runtimes run together`);
      if (config.pathUsesLegacy) {
        reasons.push(`${this.scope} is currently falling back to ${config.env.path}; set ${currentPathEnv} explicitly`);
      }
    }

    if (!peerPath) {
      reasons.push(`${peerPathEnv} is required when live and paper MT5 runtimes run together`);
      if (peerConfig.pathUsesLegacy) {
        reasons.push(`${this.peerService.scope} is currently falling back to ${peerConfig.env.path}; set ${peerPathEnv} explicitly`);
      }
    }

    if (currentPath && peerPath && currentPath === peerPath) {
      reasons.push(
        `${currentPathEnv} and ${peerPathEnv} resolve to the same terminal path (${currentPath})`
      );
    }

    if (reasons.length === 0) {
      return;
    }

    const message = [
      `MT5 runtime path isolation failed while starting ${this.scope}; ${this.peerService.scope} runtime is already active.`,
      ...reasons,
      'Use two separate MT5 installations and point MT5_LIVE_PATH / MT5_PAPER_PATH at different terminal64.exe files.',
    ].join(' ');

    const details = {
      scope: this.scope,
      peerScope: this.peerService.scope,
      strict,
      reasons,
      current: {
        scope: this.scope,
        expectedPathEnv: currentPathEnv,
        configuredPathEnv: config.env.path,
        path: config.path || null,
        normalizedPath: currentPath,
        pathScoped: config.pathScoped === true,
        pathUsesLegacy: config.pathUsesLegacy === true,
      },
      peer: {
        scope: this.peerService.scope,
        expectedPathEnv: peerPathEnv,
        configuredPathEnv: peerConfig.env.path,
        path: peerConfig.path || null,
        normalizedPath: peerPath,
        connected: Boolean(this.peerService.connected),
        connecting: Boolean(this.peerService.connecting),
        pathScoped: peerConfig.pathScoped === true,
        pathUsesLegacy: peerConfig.pathUsesLegacy === true,
      },
    };

    if (strict) {
      console.error(`${this._logPrefix()} ${message} MT5_STRICT_RUNTIME_ISOLATION=true.`);
      const error = new Error(`${message} Set MT5_STRICT_RUNTIME_ISOLATION=false only if you accept the account-mixing risk.`);
      error.code = 'MT5_RUNTIME_ISOLATION_FAILED';
      error.details = details;
      throw error;
    }

    console.warn(
      `${this._logPrefix()} Runtime path isolation warning: ${message} `
      + 'MT5_STRICT_RUNTIME_ISOLATION=false, continuing with account-mixing risk.'
    );
  }

  _isPeerRuntimeActive() {
    return Boolean(this.peerService && (this.peerService.connected || this.peerService.connecting));
  }

  _isStrictRuntimeIsolationEnabled() {
    const envFileValues = this._readEnvFileValues();
    return isStrictRuntimeIsolationEnabled(
      this._readRawEnv('MT5_STRICT_RUNTIME_ISOLATION', envFileValues)
    );
  }

  _startBridge() {
    return new Promise((resolve, reject) => {
      const bridgePath = path.resolve(process.cwd(), 'mt5_bridge.py');
      const pythonCmd = process.env.PYTHON_PATH || 'python';
      let startupSettled = false;
      let stderrOutput = '';
      let startupTimer = null;

      const settleStartup = (handler, value) => {
        if (startupSettled) return;
        startupSettled = true;
        if (startupTimer) clearTimeout(startupTimer);
        handler(value);
      };

      this.process = spawn(pythonCmd, [bridgePath], {
        stdio: ['pipe', 'pipe', 'pipe'],
      });

      this._rl = readline.createInterface({ input: this.process.stdout });

      // Handle responses from Python bridge
      this._rl.on('line', (line) => {
        try {
          const response = JSON.parse(line);

          // Handle ready signal
          if (response.id === 'ready') {
            this.ready = true;
            settleStartup(resolve);
            return;
          }

          if (!this.ready && response.success === false) {
            const error = this._createBridgeError('startup', response);
            error.code = error.code || 'MT5_BRIDGE_STARTUP_FAILED';
            settleStartup(reject, error);
            return;
          }

          // Handle command responses
          const pending = this._pendingRequests.get(response.id);
          if (pending) {
            this._pendingRequests.delete(response.id);
            if (response.success) {
              pending.resolve(response.result);
            } else {
              pending.reject(this._createBridgeError(pending.method || 'unknown', response));
            }
          }
        } catch (e) {
          console.error(`${this._logPrefix()} Bridge failed to parse response:`, line);
        }
      });

      // Log stderr from Python bridge
      this.process.stderr.on('data', (data) => {
        const text = data.toString().trim();
        stderrOutput += text ? `${text}\n` : '';
        console.error(`${this._logPrefix()} Bridge`, text);
      });

      this.process.on('error', (err) => {
        console.error(`${this._logPrefix()} Bridge process error:`, err.message);
        this.connected = false;
        this.ready = false;
        this.connecting = false;
        if (!this.ready && !startupSettled) {
          settleStartup(reject, new Error(`Failed to start MT5 ${this.scope} bridge: ${err.message}`));
        }
      });

      this.process.on('exit', (code) => {
        console.log(`${this._logPrefix()} Bridge process exited with code ${code}`);
        const wasReady = this.ready;
        this.connected = false;
        this.ready = false;
        this.connecting = false;

        if (!wasReady && !startupSettled) {
          const stderrMessage = stderrOutput.trim();
          const suffix = stderrMessage ? ` ${stderrMessage}` : '';
          settleStartup(reject, new Error(`MT5 ${this.scope} bridge exited before ready with code ${code}.${suffix}`));
        }

        // Reject all pending requests
        for (const [id, pending] of this._pendingRequests) {
          const error = new Error('MT5 bridge process exited');
          error.code = 'MT5_BRIDGE_EXITED';
          error.method = pending.method || null;
          error.details = { scope: this.scope, method: error.method, exitCode: code };
          pending.reject(error);
        }
        this._pendingRequests.clear();
      });

      // Timeout for bridge startup
      startupTimer = setTimeout(() => {
        if (!this.ready) {
          settleStartup(reject, new Error(`MT5 ${this.scope} bridge startup timeout. Ensure Python and MetaTrader5 package are installed.`));
        }
      }, 15000);
    });
  }

  /**
   * Send a command to the Python bridge
   */
  _sendCommand(method, params = {}) {
    return new Promise((resolve, reject) => {
      if (!this.process || !this.ready) {
        reject(new Error('MT5 bridge not started'));
        return;
      }

      const id = String(++this._requestId);
      const deadline = Date.now() + COMMAND_TIMEOUT_MS;
      const payload = method === 'placeOrder' ? { ...params, expiresAtMs: deadline } : params;
      const command = JSON.stringify({ id, method, params: payload }) + '\n';

      this._pendingRequests.set(id, { method, resolve, reject });

      // Timeout for individual commands
      const timeout = setTimeout(() => {
        if (this._pendingRequests.has(id)) {
          this._pendingRequests.delete(id);
          const error = new Error(`MT5 ${this.scope} command timed out: ${method}`);
          error.code = 'MT5_COMMAND_TIMEOUT';
          error.method = method;
          error.timeoutMs = COMMAND_TIMEOUT_MS;
          error.details = {
            scope: this.scope,
            method,
            timeoutMs: error.timeoutMs,
          };
          reject(error);
        }
      }, COMMAND_TIMEOUT_MS);

      // Wrap resolve/reject to clear timeout
      const origResolve = this._pendingRequests.get(id).resolve;
      const origReject = this._pendingRequests.get(id).reject;
      this._pendingRequests.set(id, {
        method,
        resolve: (val) => { clearTimeout(timeout); origResolve(val); },
        reject: (err) => { clearTimeout(timeout); origReject(err); },
      });

      try {
        this.process.stdin.write(command);
      } catch (writeError) {
        clearTimeout(timeout);
        this._pendingRequests.delete(id);
        writeError.code = writeError.code || 'MT5_BRIDGE_WRITE_FAILED';
        writeError.method = method;
        writeError.details = {
          ...(writeError.details || {}),
          scope: this.scope,
          method,
        };
        reject(writeError);
      }
    });
  }

  _createBridgeError(method, response = {}) {
    const error = new Error(response.error || `MT5 ${method} failed`);
    error.method = method;
    if (response.code != null) error.code = response.code;
    if (response.codeName) error.codeName = response.codeName;
    if (response.details) error.details = response.details;
    return error;
  }

  async connect() {
    const config = this.getConnectionConfig();
    const { login, password, server } = config;

    if (!login) {
      throw new Error(`${config.env.login} not configured in .env`);
    }
    if (!password) {
      throw new Error(`${config.env.password} not configured in .env`);
    }
    if (!server) {
      throw new Error(`${config.env.server} not configured in .env`);
    }
    this.connecting = true;
    try {
      this._checkTerminalIsolation(config);

    // Start the Python bridge if not running
    if (!this.ready) {
      console.log(`${this._logPrefix()} Starting Python bridge...`);
      await this._startBridge();
      console.log(`${this._logPrefix()} Python bridge ready`);
    }

    // Connect to MT5 with broker credentials
    console.log(`${this._logPrefix()} Connecting to ${server} with login ${login}...`);
    try {
      await this._sendCommand('connect', {
        login,
        password,
        server,
        path: config.path || null,
      });
    } catch (err) {
      const diagnostics = this.getConnectionDiagnostics(config, {
        method: 'connect',
        timeoutMs: err.timeoutMs || null,
        originalMessage: err.message,
      });
      if (err.code === 'MT5_COMMAND_TIMEOUT' || /timeout/i.test(err.message || '')) {
        const timeoutText = err.timeoutMs ? ` after ${Math.round(err.timeoutMs / 1000)}s` : '';
        const error = new Error(
          `MT5 ${this.scope} connect timed out${timeoutText} while connecting `
          + `${config.login || '--'}@${config.server || '--'}. `
          + diagnostics.likelyReasons[0]
        );
        error.code = 'MT5_CONNECT_TIMEOUT';
        error.method = 'connect';
        error.details = diagnostics;
        throw error;
      }

      err.details = {
        ...(err.details || {}),
        diagnostics,
      };
      throw err;
    }

    this.connected = true;
    try {
      const accountInfo = await this.getAccountInfo();
      this.validateRuntimeAccountIdentity(accountInfo, config);
    } catch (err) {
      await this.disconnect();
      throw err;
    }
    console.log(`${this._logPrefix()} Connected successfully`);

    // Fire-and-forget alias discovery for symbols with aliases. Missing
    // symbols are logged but do NOT block startup — trading simply skips
    // them when orders are later attempted. Runs in the background so the
    // connect handshake returns immediately.
    this._runSymbolDiscovery();

    return true;
    } finally {
      this.connecting = false;
    }
  }

  _runSymbolDiscovery() {
    setImmediate(() => {
      this.symbolResolver.discoverAll(this).catch((err) => {
        console.warn(`${this._logPrefix()} Symbol alias discovery failed:`, err.message);
      });
    });
  }

  async disconnect() {
    if (this.ready) {
      try {
        await this._sendCommand('disconnect');
      } catch (e) {
        // Ignore disconnect errors
      }
    }

    if (this.process) {
      this.process.kill();
      this.process = null;
    }
    if (this._rl) {
      this._rl.close();
      this._rl = null;
    }

    this.connected = false;
    this.ready = false;
    this.connecting = false;
    console.log(`${this._logPrefix()} Disconnected`);
  }

  isConnected() {
    return this.connected;
  }

  async getAccountInfo() {
    this._ensureConnected();
    return await this._sendCommand('getAccountInfo');
  }

  getAccountModeName(accountInfo = {}) {
    return this.normalizeAccountMode(accountInfo).tradeModeName;
  }

  isRealAccount(accountInfo = {}) {
    return this.normalizeAccountMode(accountInfo).isReal;
  }

  isDemoLikeAccount(accountInfo = {}) {
    const mode = this.normalizeAccountMode(accountInfo);
    return mode.isDemo || mode.isContest;
  }

  normalizeAccountMarginMode(accountInfo = {}) {
    const nested = accountInfo && typeof accountInfo.accountInfo === 'object'
      ? accountInfo.accountInfo
      : {};
    const rawName = accountInfo.marginModeName
      ?? accountInfo.margin_mode_name
      ?? nested.marginModeName
      ?? nested.margin_mode_name
      ?? null;
    const rawValue = accountInfo.marginMode
      ?? accountInfo.margin_mode
      ?? nested.marginMode
      ?? nested.margin_mode
      ?? null;
    const normalizedName = String(rawName || '').trim().toUpperCase();
    const numeric = Number(rawValue);
    if (normalizedName.includes('HEDGING') || numeric === 2) {
      return { marginMode: Number.isFinite(numeric) ? numeric : 2, marginModeName: 'RETAIL_HEDGING', isHedging: true };
    }
    if (normalizedName.includes('NETTING') || numeric === 0) {
      return { marginMode: Number.isFinite(numeric) ? numeric : 0, marginModeName: 'RETAIL_NETTING', isHedging: false };
    }
    if (normalizedName.includes('EXCHANGE') || numeric === 1) {
      return { marginMode: Number.isFinite(numeric) ? numeric : 1, marginModeName: 'EXCHANGE', isHedging: false };
    }
    return { marginMode: rawValue ?? null, marginModeName: normalizedName || 'UNKNOWN', isHedging: false };
  }

  ensureLiveHedgingAccount(accountInfo = {}) {
    const marginMode = this.normalizeAccountMarginMode(accountInfo);
    // Require the bridge's explicit attestation as well as a recognized MT5
    // margin mode. An older/partial bridge response is an unknown isolation
    // state and must not be treated as safe for automated live execution.
    if (accountInfo.isHedging !== true || !marginMode.isHedging) {
      const error = new Error(
        `Automated live execution requires MT5 RETAIL_HEDGING isolation. Current margin mode: ${marginMode.marginModeName}`
      );
      error.code = 'LIVE_HEDGING_ACCOUNT_REQUIRED';
      error.codeName = 'LIVE_HEDGING_ACCOUNT_REQUIRED';
      error.method = 'accountIsolation';
      error.details = {
        ...marginMode,
        bridgeAttestedHedging: accountInfo.isHedging === true,
      };
      throw error;
    }
    return marginMode;
  }

  ensurePaperTradingAccount(accountInfo = {}) {
    const mode = this.getAccountModeName(accountInfo);
    if (!this.isDemoLikeAccount(accountInfo)) {
      throw new Error(`Paper trading requires a DEMO or CONTEST MT5 account. Current account mode: ${mode}`);
    }
    if (accountInfo.tradeAllowed === false) {
      throw new Error('The connected MT5 account does not allow trading.');
    }
  }

  ensureLiveAccountReady(accountInfo = {}) {
    const mode = this.getAccountModeName(accountInfo);
    if (!this.isRealAccount(accountInfo)) {
      throw new Error(`Live trading requires a REAL MT5 account. Current account mode: ${mode}. Use paper trading for demo accounts.`);
    }

    if (accountInfo.tradeAllowed === false) {
      throw new Error('The connected MT5 account does not allow trading.');
    }
  }

  ensureLiveTradingAllowed(accountInfo = {}) {
    if (String(process.env.ALLOW_LIVE_TRADING || '').toLowerCase() !== 'true') {
      throw new Error('Live trading is locked. Set ALLOW_LIVE_TRADING=true only after verifying the real account.');
    }

    this.ensureLiveAccountReady(accountInfo);
    this.ensureLiveHedgingAccount(accountInfo);
  }

  async getPositions(options = {}) {
    this._ensureConnected();
    if (options.positionId != null) {
      if (!closeOwnership.validTicket(options.positionId)) closeOwnership.reject('CLOSE_OWNERSHIP_POSITION_ID_INVALID');
      return await this._sendCommand('getPositions', { positionId: String(options.positionId) });
    }
    if (options.requireComplete === true) return await this._sendCommand('getPositions', { requireComplete: true });
    return await this._sendCommand('getPositions');
  }

  async getOrders(options = {}) {
    this._ensureConnected();
    if (options.requireComplete === true) return await this._sendCommand('getOrders', { requireComplete: true });
    return await this._sendCommand('getOrders');
  }

  async cancelOrder(orderId, { entryAuthorization, accountInfo } = {}) {
    this._ensureConnected();
    return await this._sendCommand('cancelOrder', { orderId: String(orderId),
      ...(entryAuthorization ? { entryAuthorization: this._entryAuthorizationForCurrentAccount(entryAuthorization, accountInfo) } : {}),
    });
  }

  /**
   * Translate a canonical symbol (BTCUSD) to the broker-side name
   * (BTCUSDm, etc.) using the cached symbol resolver. For symbols
   * without a known alias this is a no-op — the canonical name is
   * returned unchanged. Keeps database records stable regardless of
   * which broker the session connects to.
   */
  _resolveSymbol(symbol) {
    return this.symbolResolver.resolveForBroker(symbol);
  }

  _buildEntryAuthorization(accountInfo, maxLoss) {
    const login = String(accountInfo?.login ?? '').trim();
    const server = String(accountInfo?.server ?? '').trim();
    const tradeMode = accountInfo?.tradeMode;
    const marginMode = accountInfo?.marginMode;
    const currency = accountInfo?.currency;
    const sessionId = accountInfo?.bridgeSessionId;
    if (!/^[1-9]\d*$/.test(login) || !server || ![0, 1, 2].includes(tradeMode)
      || ![0, 1, 2].includes(marginMode) || !/^[A-Z]{3}$/.test(currency || '')
      || !/^[a-f0-9]{32}$/.test(sessionId || '') || !Number.isFinite(maxLoss) || maxLoss <= 0) {
      throw Object.assign(new Error('Order requires a current account identity and positive risk budget'), {
        code: 'ENTRY_AUTHORIZATION_REQUIRED', details: { orderSendAttempted: false },
      });
    }
    return { version: 'mt5_entry_authorization_v1', scope: this.scope,
      account: { login, server, tradeMode, marginMode, currency, sessionId }, maxLoss };
  }

  _matchesEntryAccount(authorization, accountInfo, { matchSession = true } = {}) {
    const actual = this._buildEntryAuthorization(accountInfo, authorization.maxLoss);
    return authorization.scope === this.scope && Object.keys(actual.account).every(key =>
      (!matchSession && key === 'sessionId') || actual.account[key] === authorization.account?.[key]);
  }

  _entryAuthorizationForCurrentAccount(authorization, accountInfo) {
    if (!this._matchesEntryAccount(authorization, accountInfo, { matchSession: false })) {
      throw Object.assign(new Error('Entry account changed before reconciliation'), { code: 'ENTRY_ACCOUNT_MISMATCH' });
    }
    return { ...authorization, account: { ...authorization.account, sessionId: accountInfo.bridgeSessionId } };
  }

  async getEntryOrderFinality(orderId, authorization, accountInfo) {
    this._ensureConnected();
    return await this._sendCommand('getEntryOrderFinality', {
      orderId: String(orderId),
      entryAuthorization: this._entryAuthorizationForCurrentAccount(authorization, accountInfo),
    });
  }

  async findHistoricalPaperEntryOrder(authorization, accountInfo, from, to) {
    this._ensureConnected();
    const result = await this._sendCommand('findHistoricalPaperEntryOrder', {
      entryAuthorization: this._entryAuthorizationForCurrentAccount(authorization, accountInfo),
      from: from.toISOString(), to: to.toISOString(),
    });
    if (result?.orderId === null) return null;
    if (!closeOwnership.validTicket(result?.orderId)) throw orderFinalityError('ENTRY_ORDER_HISTORY_UNAVAILABLE');
    return String(result.orderId);
  }

  async verifyEntryProtection(positionId, filledVolume, authorization, accountInfo) {
    this._ensureConnected();
    const current = this._entryAuthorizationForCurrentAccount(authorization, accountInfo);
    return await this._sendCommand('verifyEntryProtection', { positionId: String(positionId), filledVolume, entryAuthorization: current });
  }

  async preflightOrder(symbol, type, volume, stopLoss, takeProfit, comment = '', { accountInfo, maxLoss } = {}) {
    this._ensureConnected();
    const broker = this._resolveSymbol(symbol);
    return await this._sendCommand('preflightOrder', {
      symbol: broker,
      type,
      volume,
      sl: stopLoss,
      tp: takeProfit,
      comment: comment || `QM-${type}-${symbol}`,
      ...(accountInfo ? { entryAuthorization: this._buildEntryAuthorization(accountInfo, maxLoss) } : {}),
    });
  }

  /**
   * Place a market order
   * @param {string} symbol - Trading symbol
   * @param {string} type - 'BUY' or 'SELL'
   * @param {number} volume - Lot size
   * @param {number} stopLoss - Stop loss price
   * @param {number} takeProfit - Take profit price
   * @param {string} comment - Order comment
   */
  async placeOrder(symbol, type, volume, stopLoss, takeProfit, comment = '', { accountInfo, preflight } = {}) {
    this._ensureConnected();
    const broker = this._resolveSymbol(symbol);

    const authorization = preflight?.entryAuthorization;
    const request = authorization?.request;
    const brokerComment = comment || `QM-${type}-${symbol}`;
    if (preflight?.allowed !== true || !request || !['BUY', 'SELL'].includes(type)
      || request.symbol !== broker || request.type !== (type === 'BUY' ? 0 : 1)
      || request.comment !== brokerComment || request.volume !== volume
      || request.sl !== stopLoss || request.tp !== takeProfit
      || !this._matchesEntryAccount(authorization, accountInfo)) {
      throw Object.assign(new Error('Order does not match the approved entry preflight'), {
        code: 'ENTRY_AUTHORIZATION_REQUIRED', details: { orderSendAttempted: false },
      });
    }
    let result = null;
    try {
      result = await this._sendCommand('placeOrder', {
        symbol: broker,
        type,
        volume,
        sl: stopLoss,
        tp: takeProfit,
        comment: brokerComment,
        entryAuthorization: authorization,
      });
    } catch (error) {
      if (this.isAmbiguousOrderSubmissionError(error)) {
        error.executionOutcome = 'AMBIGUOUS';
        error.outcomeCertainty = 'UNKNOWN';
      }
      throw error;
    }

    let reconciledResult = null;
    try {
      reconciledResult = await this._reconcilePlacedOrderEntryDeal(result, authorization);
      const filledVolume = Number(reconciledResult.entryDeal?.volume);
      let entryProtection = null;
      if (reconciledResult.positionId && filledVolume > 0 && Number(result.retcode) === 10009) {
        try {
          entryProtection = await this.verifyEntryProtection(reconciledResult.positionId, filledVolume, authorization, accountInfo);
        } catch (error) {
          entryProtection = { passed: false, code: error.code || 'ENTRY_POSITION_PROTECTION_UNVERIFIED' };
        }
      }
      reconciledResult = { ...reconciledResult, entryProtection, entryAuthorization: authorization };
    } catch (error) {
      // order_send already returned a broker identity. Preserve it so callers
      // can quarantine/reconcile rather than treating a local follow-up failure
      // as a definite rejection.
      error.method = error.method || 'placeOrder';
      error.executionOutcome = 'SUBMITTED_RECONCILIATION_PENDING';
      error.outcomeCertainty = 'BROKER_ACCEPTED';
      error.orderResult = { ...result, entryAuthorization: authorization };
      throw error;
    }
    console.log(`${this._logPrefix()} Order placed: ${type} ${volume} ${symbol}${broker !== symbol ? ` (broker: ${broker})` : ''} | SL: ${stopLoss} TP: ${takeProfit}`);
    return reconciledResult;
  }

  isAmbiguousOrderSubmissionError(error = null) {
    if (!error) return false;
    if (error.executionOutcome === 'AMBIGUOUS' || error.code === 'ENTRY_SUBMISSION_OUTCOME_UNKNOWN') return true;
    if (error.details?.orderSendAttempted === false) return false;
    const code = String(error.code || '').toUpperCase();
    const message = String(error.message || '');
    const method = error.method || error.details?.method || null;
    const transportCodes = new Set([
      'MT5_COMMAND_TIMEOUT',
      'MT5_BRIDGE_EXITED',
      'MT5_BRIDGE_WRITE_FAILED',
      'EPIPE',
      'ECONNRESET',
    ]);
    return method === 'placeOrder'
      && (transportCodes.has(code) || /timed out|bridge process exited|broken pipe|stdout|transport/i.test(message));
  }

  _hasUsableEntryDeal(deal = null) {
    return Boolean(deal && Number.isFinite(Number(deal.price)) && Number(deal.price) > 0);
  }

  _summarizeEntryDeals(deals = [], priceDigits = null) {
    const entryDeals = this.sortDealsByTime(deals).filter((deal) => this._isEntryDeal(deal));
    if (entryDeals.length === 0) return null;

    const lastDeal = entryDeals[entryDeals.length - 1];
    const totalVolume = entryDeals.reduce((sum, deal) => sum + (Number(deal.volume) || 0), 0);
    const weightedPrice = totalVolume > 0
      ? entryDeals.reduce((sum, deal) => (
        sum + ((Number(deal.price) || 0) * (Number(deal.volume) || 0))
      ), 0) / totalVolume
      : Number(lastDeal.price);

    if (!Number.isFinite(weightedPrice) || weightedPrice <= 0) return null;
    // Normalize weighted floating-point accumulation to the broker's declared
    // price digits. Older bridges do not return digits, so retain a conservative
    // ten-decimal fallback that only removes binary noise.
    const parsedPriceDigits = Number(priceDigits);
    const normalizationDigits = Number.isInteger(parsedPriceDigits)
      ? Math.max(0, Math.min(10, parsedPriceDigits))
      : 10;
    const normalizedWeightedPrice = Number(weightedPrice.toFixed(normalizationDigits));
    return {
      ...lastDeal,
      price: normalizedWeightedPrice,
      volume: totalVolume || Number(lastDeal.volume) || 0,
      time: entryDeals[0].time || lastDeal.time || null,
      commission: entryDeals.reduce((sum, deal) => sum + (Number(deal.commission) || 0), 0),
      swap: entryDeals.reduce((sum, deal) => sum + (Number(deal.swap) || 0), 0),
      fee: entryDeals.reduce((sum, deal) => sum + (Number(deal.fee) || 0), 0),
      componentDealIds: entryDeals.map((deal) => deal.id).filter(Boolean),
    };
  }

  async _reconcilePlacedOrderEntryDeal(result = {}, authorization = null) {
    const bridgeEntryDeal = Array.isArray(result.entryDeals) && result.entryDeals.length > 0
      ? this._summarizeEntryDeals(result.entryDeals, result.symbolDigits)
      : result.entryDeal;
    if (this._hasUsableEntryDeal(bridgeEntryDeal)) {
      return {
        ...result,
        positionId: bridgeEntryDeal.positionId || result.positionId || null,
        dealId: bridgeEntryDeal.id || result.dealId || null,
        entryDeal: bridgeEntryDeal,
        entryReconciliationPending: false,
        entryReconciliation: {
          status: 'CONFIRMED',
          source: 'BRIDGE',
          attempts: 0,
          code: null,
        },
      };
    }

    const orderId = result.orderId && String(result.orderId) !== '0' ? String(result.orderId) : null;
    const positionId = result.positionId && String(result.positionId) !== '0'
      ? String(result.positionId)
      : null;
    const lookupErrors = [];

    for (let attempt = 1; attempt <= this.entryDealRetryAttempts; attempt += 1) {
      if (this.entryDealRetryDelayMs > 0) {
        await this._wait(this.entryDealRetryDelayMs);
      }

      const exactLookups = [];
      if (orderId) {
        exactLookups.push({
          source: 'ORDER_DEALS',
          load: () => this.getDealsByOrder(orderId),
        });
      }
      if (positionId) {
        exactLookups.push({
          source: 'POSITION_DEALS',
          load: () => this.getDealsByPosition(positionId),
        });
      }

      for (const lookup of exactLookups) {
        try {
          if (authorization && !this._matchesEntryAccount(authorization, await this.getAccountInfo())) break;
          const deals = await lookup.load();
          if (authorization && !this._matchesEntryAccount(authorization, await this.getAccountInfo())) break;
          const exactDeals = authorization ? deals.filter(deal => String(deal.orderId) === orderId
            && deal.symbol === authorization.request.symbol && deal.magic === 202400
            && deal.comment === authorization.request.comment && deal.entryName === 'IN'
            && (deal.type ?? (deal.typeName === 'BUY' ? 0 : deal.typeName === 'SELL' ? 1 : null)) === authorization.request.type) : deals;
          if (authorization && (new Set(exactDeals.map(deal => String(deal.positionId))).size > 1
            || new Set(exactDeals.map(deal => String(deal.id))).size !== exactDeals.length)) continue;
          const entryDeal = this._summarizeEntryDeals(exactDeals, result.symbolDigits);
          if (this._hasUsableEntryDeal(entryDeal)) {
            return {
              ...result,
              positionId: entryDeal.positionId || positionId || result.positionId || null,
              dealId: entryDeal.id || result.dealId || null,
              entryDeal,
              entryReconciliationPending: false,
              entryReconciliation: {
                status: 'CONFIRMED',
                source: lookup.source,
                attempts: attempt,
                code: null,
              },
            };
          }
        } catch (error) {
          lookupErrors.push({
            attempt,
            source: lookup.source,
            message: error?.message || String(error),
          });
        }
      }
    }

    return {
      ...result,
      entryDeal: null,
      entryReconciliationPending: true,
      entryReconciliation: {
        status: 'PENDING',
        code: 'ENTRY_DEAL_UNAVAILABLE',
        attempts: this.entryDealRetryAttempts,
        orderId,
        positionId,
        errors: lookupErrors,
      },
    };
  }

  /**
   * Close a position
   * @param {string} positionId - MT5 position ID
   */
  async preparePositionClose(position, options = {}) {
    this._ensureConnected();
    try {
      const before = await this.getAccountInfo();
      const inventory = await this.getPositions({ positionId: position?.mt5PositionId });
      const after = await this.getAccountInfo();
      return closeOwnership.buildCloseOwnershipProof(position, before, inventory, after, options);
    } catch (error) {
      if (String(error?.code || '').startsWith('CLOSE_OWNERSHIP')) throw error;
      closeOwnership.reject('CLOSE_OWNERSHIP_QUERY_UNAVAILABLE');
    }
  }

  /** Read-only exact close-order finality. Never resolves a missing order identity,
   *  proves position closure, or authorizes retry of an earlier unknown send. */
  async getOrderFinality(orderId, { expectedOwnership } = {}) {
    if (!closeOwnership.validTicket(orderId)) throw orderFinalityError('ORDER_FINALITY_ORDER_ID_REQUIRED');
    const proof = freezeOrderFinalityOwnership(expectedOwnership);
    this._ensureConnected();
    try {
      verifyOrderFinalityAccount(await this.getAccountInfo(), proof);
      const receipt = await this._sendCommand('getOrderFinality', {
        orderId: String(orderId), expectedOwnership: proof,
      });
      verifyOrderFinalityAccount(await this.getAccountInfo(), proof);
      return verifyOrderFinalityReceipt(receipt, String(orderId), proof);
    } catch (error) {
      const code = /^ORDER_FINALITY_[A-Z_]+$/.test(error?.code || '')
        ? error.code : 'ORDER_FINALITY_QUERY_UNAVAILABLE';
      throw orderFinalityError(code);
    }
  }

  async closePosition(positionId, options = {}) {
    this._ensureConnected();
    const params = { positionId };
    if (Object.prototype.hasOwnProperty.call(options, 'expectedOwnership')) {
      const local = closeOwnership.positionFromProof(options.expectedOwnership, positionId);
      params.expectedOwnership = await this.preparePositionClose(local);
    }
    try {
      return await this._sendCommand('closePosition', params);
    } catch (error) {
      const definite = error?.details?.orderSendAttempted === false;
      error.orderSendAttempted = !definite;
      error.outcomeCertainty = definite ? 'DEFINITE_NOT_SUBMITTED'
        : error?.details?.closeOutcome === 'DEFINITE_REJECTED' && Number.isInteger(error.code)
          ? 'DEFINITE_REJECTED' : 'AMBIGUOUS';
      throw error;
    }
  }

  /**
   * Modify position stop loss / take profit
   * @param {string} positionId - MT5 position ID
   * @param {number} stopLoss - New stop loss
   * @param {number} takeProfit - New take profit
   */
  async modifyPosition(positionId, stopLoss, takeProfit, { position } = {}) {
    this._ensureConnected();
    if (!position || !closeOwnership.validTicket(positionId) || String(position.mt5PositionId) !== String(positionId)) {
      closeOwnership.reject('MODIFY_OWNERSHIP_REQUIRED');
    }
    const levels = {};
    for (const [key, value] of [['sl', stopLoss], ['tp', takeProfit]]) {
      if (value == null) continue;
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
        closeOwnership.reject('MODIFY_PROTECTIVE_LEVEL_INVALID');
      }
      levels[key] = value;
    }
    if (Object.keys(levels).length === 0) closeOwnership.reject('MODIFY_PROTECTIVE_LEVEL_REQUIRED');
    const expectedOwnership = await this.preparePositionClose({
      ...position,
      brokerSymbol: position.brokerSymbol || position.resolvedBrokerSymbol || this._resolveSymbol(position.symbol),
    }, { forModification: true });
    return await this._sendCommand('modifyPosition', { positionId: String(positionId), ...levels, expectedOwnership });
  }

  /**
   * Partially close a position by volume.
   * @param {string} positionId - MT5 position ID
   * @param {number} volume - Volume (lots) to close. Must be less than the
   *                         position's current volume and >= minLot.
   */
  async partialClosePosition(positionId, volume, options = {}) {
    this._ensureConnected();
    const params = { positionId, volume };
    if (Object.prototype.hasOwnProperty.call(options, 'expectedOwnership')) {
      const local = closeOwnership.positionFromProof(options.expectedOwnership, positionId);
      if (typeof volume !== 'number' || !Number.isFinite(volume) || volume <= 0 || volume >= local.lotSize) {
        closeOwnership.reject('CLOSE_OWNERSHIP_PARTIAL_VOLUME_INVALID');
      }
      params.expectedOwnership = await this.preparePositionClose(local);
    }
    try {
      return await this._sendCommand('partialClosePosition', params);
    } catch (error) {
      const definite = error?.details?.orderSendAttempted === false;
      error.orderSendAttempted = !definite;
      error.outcomeCertainty = definite ? 'DEFINITE_NOT_SUBMITTED' : 'AMBIGUOUS';
      throw error;
    }
  }

  /**
   * Get historical candles
   * @param {string} symbol - Trading symbol
   * @param {string} timeframe - e.g. '1h', '4h', '1d'
   * @param {Date} startTime - Start date
   * @param {number} limit - Number of candles
   * @param {Date|null} endTime - Optional end date
   * @param {object} options - Optional positional query settings
   * @param {number} options.startPosition - MT5 bar position; 1 starts at the latest closed bar
   * @param {boolean} options.closedOnly - Require MT5-confirmed closed bars only
   */
  async getCandles(symbol, timeframe, startTime, limit = 500, endTime = null, options = {}) {
    this._ensureConnected();
    const params = {
      symbol: this._resolveSymbol(symbol),
      timeframe,
      startTime: startTime instanceof Date ? startTime.toISOString() : startTime,
      endTime: endTime instanceof Date ? endTime.toISOString() : endTime,
      limit,
    };

    if (options.startPosition !== undefined) {
      const startPosition = Number(options.startPosition);
      if (!Number.isInteger(startPosition) || startPosition < 0) {
        throw new Error('Candle startPosition must be a non-negative integer');
      }
      params.startPosition = startPosition;
    }

    if (options.closedOnly !== undefined) {
      if (typeof options.closedOnly !== 'boolean') {
        throw new Error('Candle closedOnly must be a boolean');
      }
      params.closedOnly = options.closedOnly;
    }

    return await this._sendCommand('getCandles', params);
  }

  /**
   * Get current price for a symbol
   * @param {string} symbol - Trading symbol
   */
  async getPrice(symbol) {
    this._ensureConnected();
    return await this._sendCommand('getPrice', { symbol: this._resolveSymbol(symbol) });
  }

  /**
   * Get deal history (closed trades)
   * @param {Date} startTime - Start date
   * @param {Date} endTime - End date
   */
  /**
   * Look up symbol info by exact broker name. Returns null if the broker
   * does not recognise the symbol. Does not throw on "not found" — only
   * throws on bridge/connection errors.
   */
  async getSymbolInfo(symbol) {
    this._ensureConnected();
    return await this._sendCommand('getSymbolInfo', { symbol });
  }

  /**
   * Round SL/TP to the broker's price grid (digits, and tick size when it is
   * coarser) BEFORE risk sizing and preflight. The MT5 server stores stops on
   * that grid, so an unrounded stop (e.g. 51357.30032579708) came back as
   * 51357.3 and the exact post-fill protection check closed the new position
   * as ENTRY_POSITION_PROTECTION_MISMATCH. Returns the inputs unchanged when
   * the symbol grid cannot be read.
   */
  async normalizeProtectivePrices(symbol, stopLoss, takeProfit) {
    const broker = this._resolveSymbol(symbol);
    if (!this._priceGridCache) this._priceGridCache = new Map();
    let grid = this._priceGridCache.get(broker);
    if (!grid) {
      let info = null;
      try { info = await this.getSymbolInfo(broker); } catch (_) { info = null; }
      const digits = Number(info?.digits);
      const point = Number(info?.point);
      const tick = Number(info?.tradeTickSize);
      if (!Number.isInteger(digits) || digits < 0 || digits > 10) {
        return { sl: stopLoss, tp: takeProfit, normalized: false };
      }
      const step = Number.isFinite(tick) && tick > 0 && Number.isFinite(point) && point > 0 && tick > point * 1.000001
        ? tick : null;
      grid = { digits, step };
      this._priceGridCache.set(broker, grid);
    }
    const round = (value) => {
      const number = Number(value);
      if (!Number.isFinite(number) || number <= 0) return value;
      const onStep = grid.step ? Math.round(number / grid.step) * grid.step : number;
      return Number(onStep.toFixed(grid.digits));
    };
    return { sl: round(stopLoss), tp: round(takeProfit), normalized: true, digits: grid.digits, step: grid.step };
  }

  async ensureSymbolResolved(symbol) {
    this._ensureConnected();
    const candidates = this.symbolResolver.getCandidates(symbol);
    const current = this.symbolResolver.getResolution(symbol);
    if (current.status === 'ok' || candidates.length <= 1) return current;
    if (this._symbolResolutionPromises.has(symbol)) return this._symbolResolutionPromises.get(symbol);

    const resolution = this.symbolResolver.discover(symbol, this).finally(() => {
      this._symbolResolutionPromises.delete(symbol);
    });
    this._symbolResolutionPromises.set(symbol, resolution);
    return resolution;
  }

  async getResolvedSymbolInfo(symbol) {
    this._ensureConnected();
    return await this._sendCommand('getSymbolInfo', { symbol: this._resolveSymbol(symbol) });
  }

  async calculateOrderProfit(symbol, type, volume, openPrice, closePrice) {
    this._ensureConnected();
    return await this._sendCommand('calculateOrderProfit', {
      symbol: this._resolveSymbol(symbol),
      type,
      volume,
      openPrice,
      closePrice,
    });
  }

  /**
   * List broker symbols, optionally filtered by MT5 group pattern
   * (e.g. "*BTC*,*ETH*"). Used by the alias resolver discovery fallback.
   */
  async listSymbols({ group = null, limit = 5000 } = {}) {
    this._ensureConnected();
    return await this._sendCommand('listSymbols', { group, limit });
  }

  async getDeals(startTime, endTime) {
    this._ensureConnected();
    return await this._sendCommand('getDeals', {
      startTime: startTime instanceof Date ? startTime.toISOString() : startTime,
      endTime: endTime instanceof Date ? endTime.toISOString() : endTime,
    });
  }

  async getDealsByOrder(orderId, startTime = null, endTime = null) {
    this._ensureConnected();
    return await this._sendCommand('getDeals', {
      ticket: orderId,
      startTime: startTime instanceof Date ? startTime.toISOString() : startTime,
      endTime: endTime instanceof Date ? endTime.toISOString() : endTime,
    });
  }

  async getDealsByPosition(positionId, startTime = null, endTime = null) {
    this._ensureConnected();
    return await this._sendCommand('getDeals', {
      positionId,
      startTime: startTime instanceof Date ? startTime.toISOString() : startTime,
      endTime: endTime instanceof Date ? endTime.toISOString() : endTime,
    });
  }

  sortDealsByTime(deals = []) {
    return [...deals].sort((a, b) => {
      const timeDiff = new Date(a.time).getTime() - new Date(b.time).getTime();
      if (timeDiff !== 0) return timeDiff;
      return (a.timeMsc || 0) - (b.timeMsc || 0);
    });
  }

  _isEntryDeal(deal = {}) {
    const entryName = String(deal.entryName || '').toUpperCase();
    return entryName === 'IN' || entryName === 'INOUT';
  }

  _isExitDeal(deal = {}) {
    const entryName = String(deal.entryName || '').toUpperCase();
    return entryName === 'OUT' || entryName === 'OUT_BY' || entryName === 'INOUT';
  }

  _sumWeightedPrice(deals = []) {
    const totalVolume = deals.reduce((sum, deal) => sum + (Number(deal.volume) || 0), 0);
    if (totalVolume <= 0) return null;

    const weightedPrice = deals.reduce((sum, deal) => (
      sum + ((Number(deal.price) || 0) * (Number(deal.volume) || 0))
    ), 0);

    return weightedPrice / totalVolume;
  }

  _getNetDealProfit(deal = {}) {
    return (Number(deal.profit) || 0)
      + (Number(deal.swap) || 0)
      + (Number(deal.commission) || 0)
      + (Number(deal.fee) || 0);
  }

  summarizePositionDeals(deals = []) {
    const orderedDeals = this.sortDealsByTime(deals);
    const entryDeals = orderedDeals.filter((deal) => this._isEntryDeal(deal));
    const exitDeals = orderedDeals.filter((deal) => this._isExitDeal(deal));
    const lastExitDeal = exitDeals.length > 0 ? exitDeals[exitDeals.length - 1] : null;

    return {
      deals: orderedDeals,
      entryDeals,
      exitDeals,
      entryPrice: this._sumWeightedPrice(entryDeals),
      exitPrice: this._sumWeightedPrice(exitDeals),
      entryTime: entryDeals[0]?.time || orderedDeals[0]?.time || null,
      entryTimeDomain: entryDeals[0]?.timeDomain || orderedDeals[0]?.timeDomain || null,
      exitTime: lastExitDeal?.time || null,
      exitTimeDomain: lastExitDeal?.timeDomain || null,
      positionId: lastExitDeal?.positionId || entryDeals[0]?.positionId || orderedDeals[0]?.positionId || null,
      entryVolume: entryDeals.reduce((sum, deal) => sum + (Number(deal.volume) || 0), 0),
      exitVolume: exitDeals.reduce((sum, deal) => sum + (Number(deal.volume) || 0), 0),
      realizedProfit: orderedDeals.reduce((sum, deal) => sum + this._getNetDealProfit(deal), 0),
      commission: orderedDeals.reduce((sum, deal) => sum + (Number(deal.commission) || 0), 0),
      swap: orderedDeals.reduce((sum, deal) => sum + (Number(deal.swap) || 0), 0),
      fee: orderedDeals.reduce((sum, deal) => sum + (Number(deal.fee) || 0), 0),
      exitReason: lastExitDeal?.reasonName || null,
      lastExitDeal,
    };
  }

  async getPositionDealSummary(positionId, startTime = null, endTime = null) {
    // Bind the exact-position query to the same runtime account on both sides.
    // Do not read configuration credentials or infer provenance from a deal ID.
    const before = await this.getAccountInfo();
    const beforeIdentity = buildTradeAccountFields(before, { scope: this.scope });
    const identityError = (code) => Object.assign(new Error(code), { code });
    if (!beforeIdentity.accountKey || beforeIdentity.accountMode === 'UNKNOWN') {
      throw identityError('BROKER_SETTLEMENT_ACCOUNT_UNVERIFIED');
    }
    const deals = await this.getDealsByPosition(positionId, startTime, endTime);
    const after = await this.getAccountInfo();
    const afterIdentity = buildTradeAccountFields(after, { scope: this.scope });
    if (beforeIdentity.accountKey !== afterIdentity.accountKey) {
      throw identityError('BROKER_SETTLEMENT_ACCOUNT_CHANGED');
    }
    const validated = summarizeBrokerDealRows(deals, { positionId });
    if (!validated.passed) throw identityError(validated.reasonCode);
    return {
      ...validated.summary,
      queryReceipt: {
        version: BROKER_QUERY_CONTRACT,
        positionId: String(positionId),
        accountKey: beforeIdentity.accountKey,
        accountVerified: true,
        hedgingVerified: before.isHedging === true && after.isHedging === true
          && this.normalizeAccountMarginMode(before).isHedging
          && this.normalizeAccountMarginMode(after).isHedging,
      },
    };
  }

  isOrderAllowed(preflight = {}) {
    // `allowed` is computed on the Python bridge side from MT5 order_check retcodes.
    return preflight.allowed === true;
  }

  getPreflightMessage(preflight = {}) {
    if (preflight.allowed === false) {
      if (preflight.retcode === 0 && preflight.comment === 'Done') {
        return 'preflight inconsistent (retcode=0/Done but allowed=false)';
      }

      if (preflight.retcodeName === 'MARKET_CLOSED') {
        return 'Market closed';
      }

      if (preflight.comment && preflight.comment !== 'Done') {
        return preflight.comment;
      }

      if (preflight.retcodeName && preflight.retcodeName !== String(preflight.retcode ?? '')) {
        return preflight.retcodeName.replaceAll('_', ' ');
      }
    }

    return preflight.comment
      || preflight.symbolInfo?.tradeModeName
      || 'MT5 order preflight rejected';
  }

  _ensureConnected() {
    if (!this.connected) {
      throw new Error('MT5 not connected. Call connect() first.');
    }
  }
}

// Singleton instances. The default export remains the live service for
// backwards compatibility with existing dashboard/backtest code paths.
const liveMt5Service = new MT5Service({
  scope: 'live',
  envPrefix: 'MT5_LIVE',
  symbolResolver,
});
const paperMt5Service = new MT5Service({
  scope: 'paper',
  envPrefix: 'MT5_PAPER',
  symbolResolver: createSymbolResolver(),
});
liveMt5Service.peerService = paperMt5Service;
paperMt5Service.peerService = liveMt5Service;

function getScopedService(scope = 'live') {
  return String(scope).toLowerCase() === 'paper' ? paperMt5Service : liveMt5Service;
}

liveMt5Service.MT5Service = MT5Service;
liveMt5Service.live = liveMt5Service;
liveMt5Service.paper = paperMt5Service;
liveMt5Service.getScopedService = getScopedService;

module.exports = liveMt5Service;
