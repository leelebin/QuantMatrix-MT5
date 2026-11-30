const { symbolCustomBacktestJobsDb } = require('../config/db');

const ACTIVE_STATUSES = Object.freeze(['queued', 'running', 'cancelling']);
const TERMINAL_STATUSES = Object.freeze(['completed', 'failed', 'cancelled']);
const VALID_STATUSES = Object.freeze([...ACTIVE_STATUSES, ...TERMINAL_STATUSES]);

function clone(value) {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value));
}

function normalizeLimit(value, fallback = 50) {
  return Math.min(200, Math.max(1, Math.floor(Number(value) || fallback)));
}

function toPublic(job, queuePosition = null) {
  if (!job) return null;
  const request = job.request || {};
  return {
    jobId: job._id,
    groupId: job.groupId,
    scope: job.scope,
    status: job.status,
    priority: job.priority,
    queuePosition,
    symbolCustomId: job.symbolCustomId,
    symbol: job.symbol,
    symbolCustomName: job.symbolCustomName,
    logicName: job.logicName,
    period: {
      startDate: request.startDate || null,
      endDate: request.endDate || null,
    },
    initialBalance: request.initialBalance,
    progress: clone(job.progress || {}),
    resultBacktestId: job.resultBacktestId || null,
    error: job.error || null,
    cancelReason: job.cancelReason || null,
    cancelRequestedAt: job.cancelRequestedAt || null,
    cancelRequestedBy: job.cancelRequestedBy || null,
    cancelledAt: job.cancelledAt || null,
    cancellationStage: job.cancellationStage || null,
    recoveryCount: Number(job.recoveryCount) || 0,
    createdAt: job.createdAt,
    startedAt: job.startedAt || null,
    completedAt: job.completedAt || null,
    updatedAt: job.updatedAt || job.createdAt,
  };
}

const SymbolCustomBacktestJob = {
  async create(payload = {}) {
    const status = String(payload.status || 'queued');
    if (!VALID_STATUSES.includes(status)) throw new Error(`Invalid SymbolCustom backtest job status: ${status}`);
    const now = new Date().toISOString();
    return symbolCustomBacktestJobsDb.insert({
      ...clone(payload),
      status,
      createdAt: payload.createdAt || now,
      updatedAt: payload.updatedAt || now,
    });
  },

  async findById(id) {
    return symbolCustomBacktestJobsDb.findOne({ _id: id });
  },

  async findActiveByDedupeKey(dedupeKey) {
    if (!dedupeKey) return null;
    return symbolCustomBacktestJobsDb.findOne({
      activeDedupeKey: dedupeKey,
      status: { $in: ACTIVE_STATUSES },
    });
  },

  async findRecoverable() {
    return symbolCustomBacktestJobsDb.find({ status: { $in: ACTIVE_STATUSES } })
      .sort({ priority: -1, createdAt: 1, _id: 1 });
  },

  async findNextQueued() {
    const rows = await symbolCustomBacktestJobsDb.find({ status: 'queued' })
      .sort({ priority: -1, createdAt: 1, _id: 1 })
      .limit(1);
    return rows[0] || null;
  },

  async findQueued(limit = 200) {
    return symbolCustomBacktestJobsDb.find({ status: 'queued' })
      .sort({ priority: -1, createdAt: 1, _id: 1 })
      .limit(normalizeLimit(limit, 200));
  },

  async findRecent(limit = 50) {
    return symbolCustomBacktestJobsDb.find({ status: { $in: TERMINAL_STATUSES } })
      .sort({ completedAt: -1, createdAt: -1, _id: -1 })
      .limit(normalizeLimit(limit));
  },

  async findByGroupId(groupId) {
    return symbolCustomBacktestJobsDb.find({ groupId })
      .sort({ createdAt: 1, _id: 1 });
  },

  async update(id, fields = {}) {
    const now = new Date().toISOString();
    const status = fields.status;
    const setFields = { ...clone(fields), updatedAt: now };
    const modifier = { $set: setFields };
    if (TERMINAL_STATUSES.includes(status)) {
      modifier.$unset = { activeDedupeKey: true };
    }
    await symbolCustomBacktestJobsDb.update({ _id: id }, modifier, {});
    return this.findById(id);
  },

  async transition(id, fromStatuses, fields = {}) {
    const allowed = Array.isArray(fromStatuses) ? fromStatuses : [fromStatuses];
    const now = new Date().toISOString();
    const status = fields.status;
    const modifier = {
      $set: { ...clone(fields), updatedAt: now },
    };
    if (TERMINAL_STATUSES.includes(status)) {
      modifier.$unset = { activeDedupeKey: true };
    }
    const affected = await symbolCustomBacktestJobsDb.update({
      _id: id,
      status: { $in: allowed },
    }, modifier, {});
    return Number(affected) > 0 ? this.findById(id) : null;
  },

  toPublic,
};

module.exports = SymbolCustomBacktestJob;
module.exports.ACTIVE_STATUSES = ACTIVE_STATUSES;
module.exports.TERMINAL_STATUSES = TERMINAL_STATUSES;
module.exports.VALID_STATUSES = VALID_STATUSES;
