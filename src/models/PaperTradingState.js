const { paperTradingStateDb } = require('../config/db');

const PAPER_BASELINE_ID = 'paperBaseline';

function toFiniteNumber(value, fallback = null) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : fallback;
}

function toDate(value) {
  if (!value) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function serializeBaseline(record = null) {
  if (!record) return null;
  const resetAt = toDate(record.resetAt);
  return {
    _id: record._id || PAPER_BASELINE_ID,
    resetAt,
    initialBalance: toFiniteNumber(record.initialBalance, 0),
    initialEquity: toFiniteNumber(record.initialEquity, toFiniteNumber(record.initialBalance, 0)),
    currency: record.currency || null,
    account: record.account || null,
    actor: record.actor || null,
    previousBaseline: record.previousBaseline || null,
    createdAt: toDate(record.createdAt),
    updatedAt: toDate(record.updatedAt),
  };
}

function buildPreviousBaseline(record = null) {
  const baseline = serializeBaseline(record);
  if (!baseline) return null;
  return {
    resetAt: baseline.resetAt,
    initialBalance: baseline.initialBalance,
    initialEquity: baseline.initialEquity,
    currency: baseline.currency,
    account: baseline.account,
    actor: baseline.actor,
    updatedAt: baseline.updatedAt,
  };
}

function applyBaselineToClosedTradeQuery(query = {}, baseline = null) {
  const resetAt = toDate(baseline?.resetAt);
  if (!resetAt) return { ...query };

  const nextQuery = { ...query };
  const existingClosedAt = nextQuery.closedAt;
  const closedAt = (
    existingClosedAt
    && typeof existingClosedAt === 'object'
    && !(existingClosedAt instanceof Date)
  )
    ? { ...existingClosedAt }
    : {};

  const existingGte = toDate(closedAt.$gte);
  if (!existingGte || existingGte.getTime() < resetAt.getTime()) {
    closedAt.$gte = resetAt;
  }

  nextQuery.closedAt = closedAt;
  return nextQuery;
}

function isRecordOnOrAfterBaseline(record = {}, baseline = null, field = 'openedAt') {
  const resetAt = toDate(baseline?.resetAt);
  if (!resetAt) return true;
  const value = toDate(record[field]);
  return Boolean(value && value.getTime() >= resetAt.getTime());
}

const PaperTradingState = {
  BASELINE_ID: PAPER_BASELINE_ID,

  async getBaseline() {
    return serializeBaseline(await paperTradingStateDb.findOne({ _id: PAPER_BASELINE_ID }));
  },

  async saveBaseline({
    resetAt = new Date(),
    initialBalance,
    initialEquity,
    currency = null,
    account = null,
    actor = 'manual-reset',
  } = {}) {
    const previousRecord = await PaperTradingState.getBaseline();
    const now = new Date();
    const normalizedInitialBalance = toFiniteNumber(initialBalance, 0);
    const baseline = {
      _id: PAPER_BASELINE_ID,
      resetAt: toDate(resetAt) || now,
      initialBalance: normalizedInitialBalance,
      initialEquity: toFiniteNumber(initialEquity, normalizedInitialBalance),
      currency: currency || null,
      account: account || null,
      actor,
      previousBaseline: buildPreviousBaseline(previousRecord),
      createdAt: previousRecord?.createdAt || now,
      updatedAt: now,
    };

    await paperTradingStateDb.update(
      { _id: PAPER_BASELINE_ID },
      baseline,
      { upsert: true }
    );

    return serializeBaseline(baseline);
  },

  applyBaselineToClosedTradeQuery,
  isRecordOnOrAfterBaseline,
  toDate,
};

module.exports = PaperTradingState;
