const backtestArchiveService = require('./backtestArchiveService');

const DAY_MS = 24 * 60 * 60 * 1000;

function parseBoolean(value, fallback) {
  if (value == null || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).trim().toLowerCase());
}

class BacktestArchiveSchedulerService {
  constructor({
    archiveService = backtestArchiveService,
    logger = console,
    setTimeoutFn = setTimeout,
    clearTimeoutFn = clearTimeout,
    setIntervalFn = setInterval,
    clearIntervalFn = clearInterval,
  } = {}) {
    this.archiveService = archiveService;
    this.logger = logger;
    this.setTimeoutFn = setTimeoutFn;
    this.clearTimeoutFn = clearTimeoutFn;
    this.setIntervalFn = setIntervalFn;
    this.clearIntervalFn = clearIntervalFn;
    this.initialTimer = null;
    this.intervalTimer = null;
    this.running = false;
    this.lastRun = null;
  }

  getConfig(overrides = {}) {
    const intervalHours = Math.max(1, Number(overrides.intervalHours ?? process.env.BACKTEST_ARCHIVE_INTERVAL_HOURS) || 24);
    return {
      enabled: overrides.enabled ?? parseBoolean(process.env.BACKTEST_ARCHIVE_ENABLED, true),
      initialDelayMs: Math.max(1000, Number(overrides.initialDelayMs ?? process.env.BACKTEST_ARCHIVE_INITIAL_DELAY_MS) || 10 * 60 * 1000),
      intervalMs: intervalHours * 60 * 60 * 1000,
      retentionDays: Math.max(1, Number(overrides.retentionDays ?? process.env.BACKTEST_ARCHIVE_RETENTION_DAYS) || 180),
      archiveRoot: overrides.archiveRoot || process.env.BACKTEST_ARCHIVE_ROOT || undefined,
    };
  }

  start(overrides = {}) {
    if (this.initialTimer || this.intervalTimer) return this.getStatus();
    const config = this.getConfig(overrides);
    if (!config.enabled) return this.getStatus();
    const trigger = (reason) => this.run({ ...config, reason }).catch((error) => {
      this.logger.error?.(`[BacktestArchive] ${reason} run failed: ${error.message}`);
    });
    this.initialTimer = this.setTimeoutFn(() => {
      this.initialTimer = null;
      trigger('initial_delay');
    }, config.initialDelayMs);
    this.initialTimer?.unref?.();
    this.intervalTimer = this.setIntervalFn(() => trigger('interval'), config.intervalMs || DAY_MS);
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

  async run(options = {}) {
    if (this.running) return { status: 'skipped', reason: 'archive_already_running' };
    this.running = true;
    const startedAt = new Date().toISOString();
    try {
      const archive = await this.archiveService.archiveOldArtifacts({
        retentionDays: options.retentionDays,
        archiveRoot: options.archiveRoot,
      });
      const sweep = archive.status === 'completed'
        ? await this.archiveService.markAndSweepCas({ dryRun: false, archiveRoot: options.archiveRoot })
        : { dryRun: false, removed: 0, skipped: true };
      this.lastRun = { reason: options.reason || 'manual', startedAt, completedAt: new Date().toISOString(), archive, sweep };
      return this.lastRun;
    } finally {
      this.running = false;
    }
  }

  getStatus() {
    return {
      scheduled: Boolean(this.initialTimer || this.intervalTimer),
      running: this.running,
      lastRun: this.lastRun,
    };
  }
}

module.exports = new BacktestArchiveSchedulerService();
module.exports.BacktestArchiveSchedulerService = BacktestArchiveSchedulerService;
module.exports.parseBoolean = parseBoolean;
