const parityAuditService = require('./parityAuditService');
const researchTaskQueueService = require('./researchTaskQueueService');

const DAY_MS = 24 * 60 * 60 * 1000;

function parseBoolean(value, fallback) {
  if (value == null || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).trim().toLowerCase());
}

function previousUtcDay(now = new Date()) {
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const start = new Date(end.getTime() - DAY_MS);
  return { start: start.toISOString(), end: end.toISOString() };
}

class ParityAuditSchedulerService {
  constructor({
    auditService = parityAuditService,
    taskQueue = researchTaskQueueService,
    logger = console,
    setTimeoutFn = setTimeout,
    clearTimeoutFn = clearTimeout,
    setIntervalFn = setInterval,
    clearIntervalFn = clearInterval,
  } = {}) {
    this.auditService = auditService;
    this.taskQueue = taskQueue;
    this.logger = logger;
    this.setTimeoutFn = setTimeoutFn;
    this.clearTimeoutFn = clearTimeoutFn;
    this.setIntervalFn = setIntervalFn;
    this.clearIntervalFn = clearIntervalFn;
    this.initialTimer = null;
    this.intervalTimer = null;
    this.running = false;
    this.lastRun = null;
    this.replayProvider = null;
    this.runtimeProvider = null;
    this.productionConfigured = false;
  }

  setProviders({ replayProvider, runtimeProvider } = {}) {
    if (replayProvider !== undefined) this.replayProvider = replayProvider;
    if (runtimeProvider !== undefined) this.runtimeProvider = runtimeProvider;
    return this.getStatus();
  }

  configureProductionProviders({ historicalReplayProvider } = {}) {
    this.productionConfigured = true;
    this.runtimeProvider = typeof this.auditService.listPersistedRuntimeSignals === 'function'
      ? (range) => this.auditService.listPersistedRuntimeSignals(range)
      : null;
    this.replayProvider = typeof historicalReplayProvider === 'function'
      ? historicalReplayProvider
      : null;
    return this.getStatus();
  }

  getMissingProviders() {
    const missing = [];
    if (typeof this.runtimeProvider !== 'function') missing.push('persisted_runtime');
    if (typeof this.replayProvider !== 'function') missing.push('historical_replay');
    return missing;
  }

  getConfig(overrides = {}) {
    const intervalHours = Math.max(1, Number(overrides.intervalHours ?? process.env.PARITY_AUDIT_INTERVAL_HOURS) || 24);
    return {
      enabled: overrides.enabled ?? parseBoolean(process.env.PARITY_AUDIT_ENABLED, true),
      initialDelayMs: Math.max(1000, Number(overrides.initialDelayMs ?? process.env.PARITY_AUDIT_INITIAL_DELAY_MS) || 15 * 60 * 1000),
      intervalMs: intervalHours * 60 * 60 * 1000,
    };
  }

  start(overrides = {}) {
    if (this.initialTimer || this.intervalTimer) return this.getStatus();
    const config = this.getConfig(overrides);
    if (!config.enabled) return this.getStatus();
    const trigger = (reason) => this.run({ reason }).catch((error) => {
      this.logger.error?.(`[ParityAudit] ${reason} reverse audit failed: ${error.message}`);
    });
    this.initialTimer = this.setTimeoutFn(() => {
      this.initialTimer = null;
      trigger('initial_delay');
    }, config.initialDelayMs);
    this.initialTimer?.unref?.();
    this.intervalTimer = this.setIntervalFn(() => trigger('interval'), config.intervalMs);
    this.intervalTimer?.unref?.();
    return this.getStatus();
  }

  stop() {
    if (this.initialTimer) this.clearTimeoutFn(this.initialTimer);
    if (this.intervalTimer) this.clearIntervalFn(this.intervalTimer);
    this.initialTimer = null;
    this.intervalTimer = null;
    return this.getStatus();
  }

  async run({ reason = 'manual', range = previousUtcDay() } = {}) {
    if (this.running) return { status: 'skipped', reason: 'parity_audit_already_running' };
    const startedAt = new Date().toISOString();
    const missingProviders = this.getMissingProviders();
    if (missingProviders.length > 0) {
      this.lastRun = {
        status: 'blocked',
        reason: missingProviders.includes('historical_replay')
          ? 'historical_replay_provider_unavailable'
          : 'persisted_runtime_provider_unavailable',
        missingProviders,
        range,
        startedAt,
        completedAt: new Date().toISOString(),
      };
      return this.lastRun;
    }

    this.running = true;
    try {
      this.lastRun = await this.taskQueue.enqueue({
        id: `parity-audit-${range.start}`,
        type: 'daily_audit',
      }, async ({ workerCount }) => {
        const [replayedSignals, runtimeSignals] = await Promise.all([
          this.replayProvider(range),
          this.runtimeProvider(range),
        ]);
        if (!Array.isArray(replayedSignals) || !Array.isArray(runtimeSignals)) {
          const error = new Error('Parity audit providers must return signal arrays');
          error.code = 'PARITY_AUDIT_PROVIDER_RESULT_INVALID';
          throw error;
        }
        const created = await this.auditService.runReverseAudit({
          replayedSignals,
          runtimeSignals,
          source: 'daily_reverse',
        });
        const countStatus = (status) => created.filter((finding) => finding.status === status).length;
        return {
          status: 'completed',
          reason,
          range,
          replayedSignals: replayedSignals.length,
          runtimeSignals: runtimeSignals.length,
          findings: created.length,
          missingRuntimeSignals: countStatus('missing_runtime_signal'),
          executionNotSubmitted: countStatus('execution_not_submitted'),
          executionReceiptMissing: countStatus('execution_receipt_missing'),
          runtimeSignalsNotReplayed: countStatus('runtime_signal_not_replayed'),
          unexpectedRuntimeSubmissions: countStatus('unexpected_runtime_submission'),
          executionCodeIdentityMismatches: countStatus('execution_code_identity_mismatch'),
          finalSignalMismatches: countStatus('final_signal_mismatch'),
          workerCount,
          startedAt,
          completedAt: new Date().toISOString(),
        };
      });
      return this.lastRun;
    } catch (error) {
      this.lastRun = {
        status: 'failed',
        reason: 'provider_or_audit_failed',
        errorCode: error.code || null,
        error: error.message,
        range,
        startedAt,
        completedAt: new Date().toISOString(),
      };
      this.logger.error?.(`[ParityAudit] reverse audit failed closed: ${error.message}`);
      return this.lastRun;
    } finally {
      this.running = false;
    }
  }

  getStatus() {
    return {
      scheduled: Boolean(this.initialTimer || this.intervalTimer),
      running: this.running,
      productionConfigured: this.productionConfigured,
      providersReady: this.getMissingProviders().length === 0,
      missingProviders: this.getMissingProviders(),
      lastRun: this.lastRun,
    };
  }
}

module.exports = new ParityAuditSchedulerService();
module.exports.ParityAuditSchedulerService = ParityAuditSchedulerService;
module.exports.parseBoolean = parseBoolean;
module.exports.previousUtcDay = previousUtcDay;
