const { symbolCustomBacktestsDb } = require('../config/db');
const backtestRecordMetadataService = require('../services/backtestRecordMetadataService');

const VALID_STATUSES = Object.freeze([
  'queued',
  'running',
  'completed',
  'failed',
  'invalid_data',
  'stub',
]);

const DEFAULT_SUMMARY = Object.freeze({
  trades: 0,
  wins: 0,
  losses: 0,
  netPnl: 0,
  grossWin: 0,
  grossLoss: 0,
  profitFactor: null,
  winRate: null,
  avgR: null,
  maxDrawdown: 0,
  maxSingleLoss: 0,
  maxWin: 0,
  rejectedSignals: 0,
});

const LIST_SUMMARY_PROJECTION = Object.freeze({
  _id: 1,
  queueJobId: 1,
  groupId: 1,
  symbol: 1,
  symbolCustomId: 1,
  symbolCustomName: 1,
  logicName: 1,
  mode: 1,
  status: 1,
  startDate: 1,
  endDate: 1,
  initialBalance: 1,
  finalBalance: 1,
  summary: 1,
  performance: 1,
  candleDiagnostics: 1,
  validity: 1,
  dataSnapshot: 1,
  simulationContract: 1,
  timeContract: 1,
  researchIdentity: 1,
  researchIdentityInputs: 1,
  costScenarios: 1,
  costModelUsed: 1,
  timeframes: 1,
  parameters: 1,
  createdAt: 1,
  updatedAt: 1,
  completedAt: 1,
});

function normalizeOptionalId(value) {
  if (value == null || value === '') return undefined;
  return String(value);
}

function cloneValue(value) {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value));
}

function isPlainObject(value) {
  return Boolean(value)
    && typeof value === 'object'
    && !Array.isArray(value)
    && !(value instanceof Date);
}

function normalizeSymbol(value) {
  return String(value || '').trim().toUpperCase();
}

function normalizeRequiredString(value, field, errors, { uppercase = false } = {}) {
  if (typeof value !== 'string') {
    errors.push({ field, message: 'Must be a non-empty string' });
    return undefined;
  }

  const normalized = uppercase ? normalizeSymbol(value) : value.trim();
  if (!normalized) {
    errors.push({ field, message: 'Must be a non-empty string' });
    return undefined;
  }

  return normalized;
}

function normalizeOptionalString(value, field, errors) {
  if (value == null) return null;
  if (typeof value !== 'string') {
    errors.push({ field, message: 'Must be a string' });
    return undefined;
  }
  return value.trim();
}

function normalizeNumber(value, field, errors, fallback = null) {
  if (value === undefined || value === null || value === '') return fallback;
  const number = Number(value);
  if (!Number.isFinite(number)) {
    errors.push({ field, message: 'Must be a number' });
    return undefined;
  }
  return number;
}

function normalizePlainObject(value, field, errors, fallback = {}) {
  if (value === undefined) return cloneValue(fallback);
  if (!isPlainObject(value)) {
    errors.push({ field, message: 'Must be an object' });
    return undefined;
  }
  return cloneValue(value);
}

function normalizeArray(value, field, errors) {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    errors.push({ field, message: 'Must be an array' });
    return undefined;
  }
  return cloneValue(value);
}

function buildValidationError(errors) {
  const error = new Error('Validation failed');
  error.statusCode = 400;
  error.details = errors;
  return error;
}

function buildSummary(source = {}) {
  return {
    ...cloneValue(DEFAULT_SUMMARY),
    ...cloneValue(source || {}),
  };
}

const SymbolCustomBacktest = {
  validatePayload(payload = {}, options = {}) {
    const errors = [];
    const source = isPlainObject(payload) ? payload : {};
    const includeDetails = options.includeDetails !== false;

    if (!isPlainObject(payload)) {
      errors.push({ field: 'payload', message: 'Must be an object' });
    }

    const status = String(source.status || 'queued').trim();
    if (!VALID_STATUSES.includes(status)) {
      errors.push({ field: 'status', message: `Must be one of: ${VALID_STATUSES.join(', ')}` });
    }

    const cleaned = {
      _id: normalizeOptionalId(source._id),
      queueJobId: normalizeOptionalString(source.queueJobId, 'queueJobId', errors),
      groupId: normalizeOptionalString(source.groupId, 'groupId', errors),
      symbol: normalizeRequiredString(source.symbol, 'symbol', errors, { uppercase: true }),
      symbolCustomId: normalizeRequiredString(source.symbolCustomId, 'symbolCustomId', errors),
      symbolCustomName: normalizeRequiredString(source.symbolCustomName, 'symbolCustomName', errors),
      logicName: normalizeOptionalString(source.logicName, 'logicName', errors),
      mode: 'symbolCustom',
      status,
      startDate: normalizeOptionalString(source.startDate, 'startDate', errors),
      endDate: normalizeOptionalString(source.endDate, 'endDate', errors),
      initialBalance: normalizeNumber(source.initialBalance, 'initialBalance', errors, null),
      finalBalance: normalizeNumber(source.finalBalance, 'finalBalance', errors, null),
      timeframes: normalizePlainObject(source.timeframes, 'timeframes', errors, {}),
      parameters: normalizePlainObject(source.parameters, 'parameters', errors, {}),
      costModel: normalizePlainObject(source.costModel, 'costModel', errors, {}),
      costModelUsed: normalizePlainObject(source.costModelUsed, 'costModelUsed', errors, source.costModel || {}),
      summary: buildSummary(normalizePlainObject(source.summary, 'summary', errors, DEFAULT_SUMMARY)),
      performance: normalizePlainObject(source.performance, 'performance', errors, {}),
      candleDiagnostics: normalizePlainObject(source.candleDiagnostics, 'candleDiagnostics', errors, {}),
      validity: normalizePlainObject(source.validity, 'validity', errors, null),
      dataSnapshot: normalizePlainObject(source.dataSnapshot, 'dataSnapshot', errors, null),
      simulationContract: normalizePlainObject(source.simulationContract, 'simulationContract', errors, null),
      timeContract: normalizePlainObject(source.timeContract, 'timeContract', errors, null),
      researchIdentity: normalizeOptionalString(source.researchIdentity, 'researchIdentity', errors),
      researchIdentityInputs: normalizePlainObject(source.researchIdentityInputs, 'researchIdentityInputs', errors, null),
      costScenarios: normalizeArray(source.costScenarios, 'costScenarios', errors),
      message: normalizeOptionalString(source.message, 'message', errors),
      error: normalizeOptionalString(source.error, 'error', errors),
      completedAt: source.completedAt || null,
    };

    if (includeDetails) {
      cleaned.trades = normalizeArray(source.trades, 'trades', errors);
      cleaned.equityCurve = normalizeArray(source.equityCurve, 'equityCurve', errors);
      cleaned.chartData = normalizePlainObject(source.chartData, 'chartData', errors, null);
    }

    for (const key of Object.keys(cleaned)) {
      if (cleaned[key] === undefined) {
        delete cleaned[key];
      }
    }

    if (errors.length > 0) {
      throw buildValidationError(errors);
    }

    return cleaned;
  },

  async create(payload, options = {}) {
    const cleaned = this.validatePayload(payload, options);
    const now = new Date();
    return symbolCustomBacktestsDb.insert({
      ...cleaned,
      createdAt: now,
      updatedAt: now,
    });
  },

  async findAll(filter = {}, options = {}) {
    const projection = options.summary === false ? null : LIST_SUMMARY_PROJECTION;
    const limit = Number(options.limit);
    const cursor = projection
      ? symbolCustomBacktestsDb.find(filter || {}, projection)
      : symbolCustomBacktestsDb.find(filter || {});
    const sorted = cursor.sort({ createdAt: -1, _id: -1 });
    const skip = Number(options.skip);
    const skipped = Number.isFinite(skip) && skip > 0
      ? sorted.skip(Math.floor(skip))
      : sorted;
    const limited = Number.isFinite(limit) && limit > 0
      ? skipped.limit(Math.floor(limit))
      : skipped;

    return (await limited).map(backtestRecordMetadataService.decorate);
  },

  async count(filter = {}) {
    return symbolCustomBacktestsDb.count(filter || {});
  },

  async findById(id) {
    const result = await symbolCustomBacktestsDb.findOne({ _id: id });
    return result ? backtestRecordMetadataService.decorate(result) : null;
  },

  async findByQueueJobId(queueJobId) {
    if (!queueJobId) return null;
    const result = await symbolCustomBacktestsDb.findOne({ queueJobId: String(queueJobId) });
    return result ? backtestRecordMetadataService.decorate(result) : null;
  },

  async remove(id) {
    const existing = await this.findById(id);
    if (!existing) return null;

    await symbolCustomBacktestsDb.remove({ _id: id }, {});
    return existing;
  },
};

module.exports = SymbolCustomBacktest;
module.exports.VALID_STATUSES = VALID_STATUSES;
module.exports.DEFAULT_SUMMARY = DEFAULT_SUMMARY;
module.exports.LIST_SUMMARY_PROJECTION = LIST_SUMMARY_PROJECTION;
