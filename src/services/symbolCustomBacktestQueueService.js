const crypto = require('crypto');
const SymbolCustom = require('../models/SymbolCustom');
const SymbolCustomBacktest = require('../models/SymbolCustomBacktest');
const SymbolCustomBacktestJob = require('../models/SymbolCustomBacktestJob');
const symbolCustomBacktestService = require('./symbolCustomBacktestService');
const symbolCustomBacktestProgressService = require('./symbolCustomBacktestProgressService');
const symbolCustomBacktestEligibilityService = require('./symbolCustomBacktestEligibilityService');
const researchTaskQueueService = require('./researchTaskQueueService');
const websocketService = require('./websocketService');
const {
  SymbolCustomBacktestCancelledError,
  throwIfSymbolCustomBacktestCancelled,
  isSymbolCustomBacktestCancelled,
} = require('../utils/symbolCustomBacktestCancellation');

const SCOPES = Object.freeze(['selected', 'current_symbol_all', 'all']);
const SELECTED_PRIORITY = 100;
const BULK_PRIORITY = 10;
const PROGRESS_PERSIST_INTERVAL_MS = 1000;

function clone(value) {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value));
}

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (!value || typeof value !== 'object') return value;
  return Object.keys(value).sort().reduce((result, key) => {
    if (value[key] !== undefined) result[key] = canonicalize(value[key]);
    return result;
  }, {});
}

function hashValue(value) {
  return crypto.createHash('sha256')
    .update(JSON.stringify(canonicalize(value)))
    .digest('hex');
}

function buildHttpError(message, statusCode = 400, details = undefined) {
  const error = new Error(message);
  error.statusCode = statusCode;
  if (details) error.details = details;
  return error;
}

function normalizeSymbol(value) {
  return String(value || '').trim().toUpperCase();
}

function normalizeRequestOptions(options = {}) {
  const normalized = {
    ...(options && typeof options === 'object' ? clone(options) : {}),
    useHistoricalCandles: true,
  };
  delete normalized.progressRunId;
  return normalized;
}

function buildHistoricalParameters(record = {}, requestParameters = null) {
  const parameters = {
    ...(record.parameters || {}),
    ...(requestParameters && typeof requestParameters === 'object' ? requestParameters : {}),
  };
  if (parameters.enabled === false) {
    parameters.enabled = true;
    parameters.backtestEnabledOverride = true;
  }
  return parameters;
}

class SymbolCustomBacktestQueueService {
  constructor(dependencies = {}) {
    this.jobModel = dependencies.jobModel || SymbolCustomBacktestJob;
    this.symbolCustomModel = dependencies.symbolCustomModel || SymbolCustom;
    this.backtestModel = dependencies.backtestModel || SymbolCustomBacktest;
    this.backtestService = dependencies.backtestService || symbolCustomBacktestService;
    this.progressService = dependencies.progressService || symbolCustomBacktestProgressService;
    this.researchQueue = dependencies.researchQueue || researchTaskQueueService;
    this.eligibilityService = dependencies.eligibilityService || symbolCustomBacktestEligibilityService;
    this.publishEvent = dependencies.publishEvent || ((type, data) => {
      websocketService.broadcast('status', type, data);
    });
    this.activeJobId = null;
    this.abortControllers = new Map();
    this.started = false;
    this.stopped = false;
    this.startPromise = null;
  }

  async start() {
    if (this.started) return this.getQueueSnapshot();
    if (this.startPromise) return this.startPromise;
    this.startPromise = this._recover().then(async () => {
      this.started = true;
      this.stopped = false;
      setImmediate(() => this._drain());
      return this.getQueueSnapshot();
    }).finally(() => {
      this.startPromise = null;
    });
    return this.startPromise;
  }

  stop() {
    this.stopped = true;
  }

  async _recover() {
    const jobs = await this.jobModel.findRecoverable();
    for (const job of jobs) {
      if (!['running', 'cancelling'].includes(job.status)) continue;
      const storedResult = await this.backtestModel.findByQueueJobId(job._id);
      if (storedResult) {
        await this.jobModel.update(job._id, {
          status: storedResult.status === 'completed' ? 'completed' : 'failed',
          resultBacktestId: storedResult._id,
          error: storedResult.status === 'completed' ? null : (storedResult.error || storedResult.message || 'Backtest did not complete'),
          progress: {
            status: storedResult.status === 'completed' ? 'completed' : 'failed',
            stage: 'Recovered saved result',
            message: 'Recovered result saved before server restart',
            percent: 100,
          },
          completedAt: storedResult.completedAt || new Date().toISOString(),
        });
        continue;
      }
      if (job.status === 'cancelling') {
        await this.jobModel.transition(job._id, 'cancelling', {
          status: 'cancelled',
          error: null,
          cancelReason: job.cancelReason || 'Cancellation completed during server restart recovery',
          cancelledAt: new Date().toISOString(),
          cancellationStage: 'restart_recovery',
          progress: {
            status: 'cancelled',
            stage: 'Cancelled',
            message: 'Cancellation completed after server restart',
            percent: Number(job.progress?.percent) || 0,
          },
          completedAt: new Date().toISOString(),
        });
        continue;
      }
      await this.jobModel.update(job._id, {
        status: 'queued',
        startedAt: null,
        recoveryCount: (Number(job.recoveryCount) || 0) + 1,
        progress: {
          status: 'queued',
          stage: 'Recovered after restart',
          message: 'The interrupted task will restart from the beginning',
          percent: 0,
        },
      });
    }
  }

  async _resolveScopeRecords(scope, payload = {}) {
    let records = [];
    if (scope === 'selected') {
      if (!payload.symbolCustomId) {
        throw buildHttpError('symbolCustomId is required for selected scope', 400, [
          { field: 'symbolCustomId', message: 'Required for selected scope' },
        ]);
      }
      const record = await this.symbolCustomModel.findById(payload.symbolCustomId);
      if (!record) throw buildHttpError('SymbolCustom not found', 404);
      records = [record];
    } else if (scope === 'current_symbol_all') {
      const symbol = normalizeSymbol(payload.symbol);
      if (!symbol) {
        throw buildHttpError('symbol is required for current_symbol_all scope', 400, [
          { field: 'symbol', message: 'Required for current_symbol_all scope' },
        ]);
      }
      records = await this.symbolCustomModel.findBySymbol(symbol);
    } else {
      records = await this.symbolCustomModel.findAll({});
    }

    const eligible = this.eligibilityService.sortEligibleRecords(records);
    if (scope === 'selected' && eligible.length === 0) {
      const eligibility = this.eligibilityService.getEligibility(records[0] || {});
      throw buildHttpError(`Selected SymbolCustom is not backtestable: ${eligibility.reason || 'ineligible'}`, 400);
    }
    if (eligible.length === 0) {
      throw buildHttpError('No backtestable SymbolCustom records match the selected scope', 400);
    }
    return eligible;
  }

  _buildJobPayload(record, payload, scope, groupId) {
    const symbolCustomSnapshot = clone(record);
    const requestParameters = scope === 'selected' ? payload.parameters : null;
    const request = {
      symbolCustomId: record._id,
      symbolCustomSnapshot,
      startDate: payload.startDate,
      endDate: payload.endDate,
      initialBalance: Number(payload.initialBalance) || 500,
      parameters: buildHistoricalParameters(record, requestParameters),
      costModel: payload.costModel && typeof payload.costModel === 'object' ? clone(payload.costModel) : {},
      options: normalizeRequestOptions(payload.options),
      simulationContractVersion: payload.simulationContractVersion || 'v2_next_bar_open',
      dataPolicy: payload.dataPolicy || 'strict',
    };
    const dedupeKey = hashValue({
      scopeRecord: symbolCustomSnapshot,
      request: {
        ...request,
        symbolCustomSnapshot: undefined,
      },
    });
    return {
      groupId,
      scope,
      status: 'queued',
      priority: scope === 'selected' ? SELECTED_PRIORITY : BULK_PRIORITY,
      symbolCustomId: record._id,
      symbol: normalizeSymbol(record.symbol),
      symbolCustomName: record.symbolCustomName || record.displayName || record._id,
      logicName: this.eligibilityService.resolveLogicName(record),
      request,
      dedupeKey,
      activeDedupeKey: dedupeKey,
      progress: {
        status: 'queued',
        stage: 'Queued',
        message: 'Waiting for the current research task to finish',
        percent: 0,
      },
      resultBacktestId: null,
      error: null,
      recoveryCount: 0,
      startedAt: null,
      completedAt: null,
    };
  }

  async enqueue(payload = {}) {
    await this.start();
    const scope = String(payload.scope || 'selected').trim();
    if (!SCOPES.includes(scope)) {
      throw buildHttpError(`Unsupported SymbolCustom backtest scope: ${scope}`, 400);
    }
    if (!payload.startDate || !payload.endDate) {
      throw buildHttpError('startDate and endDate are required', 400);
    }

    const records = await this._resolveScopeRecords(scope, payload);
    const groupId = `scbt-group-${crypto.randomUUID()}`;
    const accepted = [];
    const duplicates = [];

    for (const record of records) {
      const jobPayload = this._buildJobPayload(record, payload, scope, groupId);
      let duplicate = await this.jobModel.findActiveByDedupeKey(jobPayload.dedupeKey);
      if (duplicate) {
        duplicates.push(this.jobModel.toPublic(duplicate));
        continue;
      }
      try {
        const created = await this.jobModel.create(jobPayload);
        accepted.push(created);
        await this._publish('symbol_custom_backtest_queued', created);
      } catch (error) {
        duplicate = await this.jobModel.findActiveByDedupeKey(jobPayload.dedupeKey);
        if (!duplicate) throw error;
        duplicates.push(this.jobModel.toPublic(duplicate));
      }
    }

    setImmediate(() => this._drain());
    return {
      groupId,
      scope,
      acceptedCount: accepted.length,
      duplicateCount: duplicates.length,
      jobs: accepted.map((job) => this.jobModel.toPublic(job)),
      duplicates,
    };
  }

  async getGroupSummary(groupId) {
    if (!groupId) return null;
    const jobs = await this.jobModel.findByGroupId(groupId);
    const counts = jobs.reduce((result, job) => {
      result[job.status] = (result[job.status] || 0) + 1;
      return result;
    }, { queued: 0, running: 0, cancelling: 0, completed: 0, failed: 0, cancelled: 0 });
    return {
      groupId,
      total: jobs.length,
      ...counts,
      finished: counts.completed + counts.failed + counts.cancelled,
    };
  }

  async getQueueSnapshot(options = {}) {
    const queuedJobs = await this.jobModel.findQueued(options.queueLimit || 200);
    const recentJobs = await this.jobModel.findRecent(options.recentLimit || 50);
    let active = null;
    if (this.activeJobId) {
      const activeJob = await this.jobModel.findById(this.activeJobId);
      if (activeJob && ['running', 'cancelling'].includes(activeJob.status)) {
        active = this.jobModel.toPublic(activeJob, 0);
      }
    }
    const visibleJobs = [active, ...queuedJobs, ...recentJobs].filter(Boolean);
    const groupIds = [...new Set(visibleJobs.map((job) => job.groupId).filter(Boolean))];
    const groupSummaries = await Promise.all(groupIds.map((groupId) => this.getGroupSummary(groupId)));
    const groups = groupSummaries.reduce((result, group) => {
      if (group && group.groupId) result[group.groupId] = group;
      return result;
    }, {});
    return {
      active,
      queued: queuedJobs.map((job, index) => this.jobModel.toPublic(job, index + 1)),
      recent: recentJobs.map((job) => this.jobModel.toPublic(job)),
      groups,
      maxConcurrent: 1,
    };
  }

  async getJob(jobId) {
    const job = await this.jobModel.findById(jobId);
    return job ? this.jobModel.toPublic(job) : null;
  }

  _buildCancellationError(reason = null) {
    return new SymbolCustomBacktestCancelledError(
      String(reason || '').trim() || 'SymbolCustom backtest cancelled by operator'
    );
  }

  async cancelJob(jobId, request = {}) {
    const job = await this.jobModel.findById(jobId);
    if (!job) throw buildHttpError('SymbolCustom backtest job not found', 404);
    if (['completed', 'failed', 'cancelled'].includes(job.status)) {
      return { job: this.jobModel.toPublic(job), alreadyTerminal: true };
    }

    const now = new Date().toISOString();
    const reason = String(request.reason || '').trim().slice(0, 500)
      || 'Cancelled by operator';
    const requestedBy = String(request.requestedBy || '').trim().slice(0, 200) || 'dashboard';
    const common = {
      cancelRequestedAt: job.cancelRequestedAt || now,
      cancelRequestedBy: job.cancelRequestedBy || requestedBy,
      cancelReason: job.cancelReason || reason,
      error: null,
    };

    if (job.status === 'queued') {
      const updated = await this.jobModel.transition(job._id, 'queued', {
        ...common,
        status: 'cancelled',
        cancelledAt: now,
        completedAt: now,
        cancellationStage: 'queued',
        progress: {
          status: 'cancelled',
          stage: 'Cancelled before start',
          message: reason,
          percent: Number(job.progress?.percent) || 0,
        },
      });
      if (!updated) return this.cancelJob(jobId, request);
      const cancellationError = this._buildCancellationError(reason);
      if (typeof this.researchQueue.cancel === 'function') {
        this.researchQueue.cancel(`symbol-custom-job-${job._id}`, cancellationError);
      }
      const controller = this.abortControllers.get(job._id);
      if (controller && !controller.signal.aborted) controller.abort(cancellationError);
      this.progressService.cancelRun?.(job._id, {
        stage: 'Cancelled before start',
        message: reason,
      });
      await this._publish('symbol_custom_backtest_cancelled', updated);
      setImmediate(() => this._drain());
      return { job: this.jobModel.toPublic(updated), alreadyTerminal: false };
    }

    if (job.status === 'cancelling') {
      return { job: this.jobModel.toPublic(job), alreadyTerminal: false };
    }

    const updated = await this.jobModel.transition(job._id, 'running', {
      ...common,
      status: 'cancelling',
      cancellationStage: job.progress?.stage || 'running',
      progress: {
        ...(job.progress || {}),
        status: 'cancelling',
        stage: 'Stopping safely',
        message: 'Finishing the current safe checkpoint before stopping',
      },
    });
    if (!updated) return this.cancelJob(jobId, request);
    const cancellationError = this._buildCancellationError(reason);
    const controller = this.abortControllers.get(job._id);
    if (controller && !controller.signal.aborted) controller.abort(cancellationError);
    this.progressService.updateRun?.(job._id, {
      status: 'cancelling',
      stage: 'Stopping safely',
      message: 'Finishing the current safe checkpoint before stopping',
    });
    await this._publish('symbol_custom_backtest_cancelling', updated);
    return { job: this.jobModel.toPublic(updated), alreadyTerminal: false };
  }

  async cancelGroup(groupId, request = {}) {
    if (!groupId) throw buildHttpError('groupId is required', 400);
    const jobs = await this.jobModel.findByGroupId(groupId);
    if (!jobs.length) throw buildHttpError('SymbolCustom backtest group not found', 404);
    const includeRunning = request.includeRunning === true;
    const cancellable = jobs.filter((job) => (
      job.status === 'queued'
      || (includeRunning && ['running', 'cancelling'].includes(job.status))
    ));
    const results = [];
    for (const job of cancellable) {
      results.push(await this.cancelJob(job._id, request));
    }
    return {
      groupId,
      includeRunning,
      cancelledCount: results.filter((result) => result.job?.status === 'cancelled').length,
      cancellingCount: results.filter((result) => result.job?.status === 'cancelling').length,
      skippedCount: jobs.length - cancellable.length,
      group: await this.getGroupSummary(groupId),
      jobs: results.map((result) => result.job),
    };
  }

  async _publish(type, job) {
    try {
      const data = this.jobModel.toPublic(job);
      data.group = await this.getGroupSummary(job.groupId);
      this.publishEvent(type, data);
    } catch (error) {
      console.warn(`[SymbolCustom Backtest Queue] Event ${type} failed: ${error.message}`);
    }
  }

  _startProgressMonitor(jobId) {
    let lastPersistedAt = 0;
    let lastSignature = '';
    let persisting = false;
    const timer = setInterval(async () => {
      if (persisting) return;
      const progress = this.progressService.getRun(jobId);
      if (!progress) return;
      const signature = JSON.stringify([
        progress.status,
        progress.stage,
        progress.message,
        progress.percent,
        progress.current,
        progress.total,
      ]);
      const now = Date.now();
      if (signature === lastSignature || now - lastPersistedAt < PROGRESS_PERSIST_INTERVAL_MS) return;
      persisting = true;
      try {
        const currentJob = await this.jobModel.findById(jobId);
        if (!currentJob || currentJob.status !== 'running') return;
        const updated = await this.jobModel.update(jobId, { progress: clone(progress) });
        lastSignature = signature;
        lastPersistedAt = now;
        await this._publish('symbol_custom_backtest_progress', updated);
      } catch (error) {
        console.warn(`[SymbolCustom Backtest Queue] Progress persistence failed: ${error.message}`);
      } finally {
        persisting = false;
      }
    }, 250);
    if (typeof timer.unref === 'function') timer.unref();
    return () => clearInterval(timer);
  }

  async _executeJob(job) {
    let stopProgressMonitor = () => {};
    const abortController = new AbortController();
    this.abortControllers.set(job._id, abortController);
    try {
      return await this.researchQueue.enqueue({
        id: `symbol-custom-job-${job._id}`,
        type: 'single',
        priority: job.priority,
      }, async () => {
        const currentJob = await this.jobModel.findById(job._id);
        if (!currentJob || currentJob.status !== 'queued') {
          throw this._buildCancellationError(currentJob?.cancelReason);
        }
        const nextQueued = await this.jobModel.findNextQueued();
        if (
          nextQueued
          && nextQueued._id !== job._id
          && Number(nextQueued.priority) > Number(job.priority)
        ) {
          return { queueDeferred: true };
        }
        const running = await this.jobModel.transition(job._id, 'queued', {
          status: 'running',
          startedAt: new Date().toISOString(),
          progress: {
            status: 'running',
            stage: 'Starting',
            message: 'Starting SymbolCustom backtest',
            percent: 1,
          },
        });
        if (!running) throw this._buildCancellationError('Backtest cancelled before start');
        await this._publish('symbol_custom_backtest_started', running);
        stopProgressMonitor = this._startProgressMonitor(job._id);
        throwIfSymbolCustomBacktestCancelled({ abortSignal: abortController.signal }, 'before_candle_fetch');
        return this.backtestService.runSymbolCustomBacktest({
          ...clone(job.request || {}),
          queueJobId: job._id,
          groupId: job.groupId,
          progressRunId: job._id,
          options: {
            ...clone(job.request?.options || {}),
            progressRunId: job._id,
            abortSignal: abortController.signal,
          },
        });
      });
    } finally {
      stopProgressMonitor();
      this.abortControllers.delete(job._id);
    }
  }

  async _settleCancellation(job, error = null) {
    const current = await this.jobModel.findById(job._id);
    if (!current) return null;
    if (current.status === 'cancelled') return current;

    const savedResult = await this.backtestModel.findByQueueJobId(job._id);
    if (savedResult) {
      const completed = savedResult.status === 'completed';
      const updated = await this.jobModel.transition(job._id, ['running', 'cancelling'], {
        status: completed ? 'completed' : 'failed',
        resultBacktestId: savedResult._id,
        error: completed ? null : (savedResult.error || savedResult.message || 'Backtest did not complete'),
        progress: {
          status: completed ? 'completed' : 'failed',
          stage: completed ? 'Completed before cancellation' : 'Failed before cancellation',
          message: completed
            ? 'The result was already saved before cancellation completed'
            : (savedResult.error || savedResult.message || 'Backtest failed'),
          percent: 100,
        },
        completedAt: savedResult.completedAt || new Date().toISOString(),
      });
      if (updated) {
        await this._publish(
          completed ? 'symbol_custom_backtest_completed' : 'symbol_custom_backtest_failed',
          updated
        );
      }
      return updated || this.jobModel.findById(job._id);
    }

    const reason = current.cancelReason || error?.message || 'Cancelled by operator';
    const updated = await this.jobModel.transition(job._id, ['queued', 'running', 'cancelling'], {
      status: 'cancelled',
      error: null,
      cancelReason: reason,
      cancelRequestedAt: current.cancelRequestedAt || new Date().toISOString(),
      cancelledAt: new Date().toISOString(),
      cancellationStage: current.cancellationStage || current.progress?.stage || 'running',
      progress: {
        status: 'cancelled',
        stage: 'Cancelled',
        message: reason,
        percent: Number(current.progress?.percent) || 0,
      },
      completedAt: new Date().toISOString(),
    });
    this.progressService.cancelRun?.(job._id, { message: reason });
    if (updated) await this._publish('symbol_custom_backtest_cancelled', updated);
    return updated || this.jobModel.findById(job._id);
  }

  async _drain() {
    if (this.stopped || this.activeJobId) return;
    const job = await this.jobModel.findNextQueued();
    if (!job) return;
    this.activeJobId = job._id;

    try {
      const result = await this._executeJob(job);
      if (result && result.queueDeferred) return;
      const current = await this.jobModel.findById(job._id);
      if (['cancelling', 'cancelled'].includes(current?.status)) {
        await this._settleCancellation(job);
        return;
      }
      const completed = result && result.status === 'completed';
      const updated = await this.jobModel.transition(job._id, 'running', {
        status: completed ? 'completed' : 'failed',
        resultBacktestId: result?._id || null,
        error: completed ? null : (result?.error || result?.message || 'Backtest did not complete'),
        progress: {
          status: completed ? 'completed' : 'failed',
          stage: completed ? 'Completed' : 'Failed',
          message: completed ? 'SymbolCustom backtest completed' : (result?.error || result?.message || 'Backtest failed'),
          percent: 100,
        },
        completedAt: new Date().toISOString(),
      });
      if (!updated) {
        await this._settleCancellation(job);
        return;
      }
      await this._publish(
        completed ? 'symbol_custom_backtest_completed' : 'symbol_custom_backtest_failed',
        updated
      );
    } catch (error) {
      const current = await this.jobModel.findById(job._id);
      if (isSymbolCustomBacktestCancelled(error) || ['cancelling', 'cancelled'].includes(current?.status)) {
        await this._settleCancellation(job, error);
        return;
      }
      const savedResult = await this.backtestModel.findByQueueJobId(job._id);
      const updated = await this.jobModel.transition(job._id, ['queued', 'running'], {
        status: 'failed',
        resultBacktestId: savedResult?._id || null,
        error: error.message || String(error),
        progress: {
          status: 'failed',
          stage: 'Failed',
          message: error.message || 'Backtest failed',
          percent: 100,
        },
        completedAt: new Date().toISOString(),
      });
      if (updated) await this._publish('symbol_custom_backtest_failed', updated);
    } finally {
      this.activeJobId = null;
      setImmediate(() => this._drain());
    }
  }
}

const symbolCustomBacktestQueueService = new SymbolCustomBacktestQueueService();

module.exports = symbolCustomBacktestQueueService;
module.exports.SymbolCustomBacktestQueueService = SymbolCustomBacktestQueueService;
module.exports.SCOPES = SCOPES;
module.exports.SELECTED_PRIORITY = SELECTED_PRIORITY;
module.exports.BULK_PRIORITY = BULK_PRIORITY;
