const liveTradeArchiveService = require('./liveTradeArchiveService');

function parseBoolean(value, fallback = false) {
  if (value == null || value === '') return fallback;
  const normalized = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes', 'y', 'on'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'n', 'off'].includes(normalized)) return false;
  return fallback;
}

function parsePositiveInt(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : fallback;
}

class LiveTradeArchiveSchedulerService {
  constructor({
    archiveService = liveTradeArchiveService,
    logger = console,
    setIntervalFn = setInterval,
    clearIntervalFn = clearInterval,
    setTimeoutFn = setTimeout,
    clearTimeoutFn = clearTimeout,
  } = {}) {
    this.archiveService = archiveService;
    this.logger = logger;
    this.setIntervalFn = setIntervalFn;
    this.clearIntervalFn = clearIntervalFn;
    this.setTimeoutFn = setTimeoutFn;
    this.clearTimeoutFn = clearTimeoutFn;
    this.intervalId = null;
    this.initialTimerId = null;
    this.running = false;
    this.lastRun = null;
  }

  getRuntimeConfig(overrides = {}) {
    const intervalMinutes = parsePositiveInt(
      overrides.intervalMinutes ?? process.env.LIVE_TRADE_ARCHIVE_SCHEDULE_INTERVAL_MINUTES,
      24 * 60
    );
    const initialDelayMs = parsePositiveInt(
      overrides.initialDelayMs ?? process.env.LIVE_TRADE_ARCHIVE_SCHEDULE_INITIAL_DELAY_MS,
      5 * 60 * 1000
    );

    return {
      enabled: overrides.enabled != null
        ? Boolean(overrides.enabled)
        : parseBoolean(process.env.LIVE_TRADE_ARCHIVE_SCHEDULE_ENABLED, false),
      intervalMs: intervalMinutes * 60 * 1000,
      initialDelayMs,
      retentionDays: overrides.retentionDays ?? process.env.LIVE_TRADE_ARCHIVE_RETENTION_DAYS,
      limit: overrides.limit ?? process.env.LIVE_TRADE_ARCHIVE_BATCH_LIMIT,
      archiveDir: overrides.archiveDir ?? process.env.LIVE_TRADE_ARCHIVE_DIR,
      requireBrokerSync: overrides.requireBrokerSync,
      compact: overrides.compact != null
        ? Boolean(overrides.compact)
        : parseBoolean(process.env.LIVE_TRADE_ARCHIVE_COMPACT_AFTER_RUN, true),
    };
  }

  start(overrides = {}) {
    if (this.intervalId || this.initialTimerId) return this.getStatus();

    const config = this.getRuntimeConfig(overrides);
    if (!config.enabled) {
      this.logger.log?.('[LiveTradeArchive] Scheduler disabled');
      return this.getStatus();
    }

    const runScheduled = (reason) => {
      this.run({ ...config, reason }).catch((error) => {
        this.logger.error?.(`[LiveTradeArchive] Scheduled archive failed: ${error.message}`);
      });
    };

    this.initialTimerId = this.setTimeoutFn(() => {
      this.initialTimerId = null;
      runScheduled('initial_delay');
    }, config.initialDelayMs);
    this.initialTimerId?.unref?.();

    this.intervalId = this.setIntervalFn(() => runScheduled('interval'), config.intervalMs);
    this.intervalId?.unref?.();

    this.logger.log?.(
      `[LiveTradeArchive] Scheduler started every ${Math.round(config.intervalMs / 60000)}m`
    );
    return this.getStatus();
  }

  stop() {
    if (this.initialTimerId) {
      this.clearTimeoutFn(this.initialTimerId);
      this.initialTimerId = null;
    }
    if (this.intervalId) {
      this.clearIntervalFn(this.intervalId);
      this.intervalId = null;
    }
    return this.getStatus();
  }

  async run(options = {}) {
    if (this.running) {
      return {
        skipped: true,
        reason: 'archive already running',
        lastRun: this.lastRun,
      };
    }

    const config = this.getRuntimeConfig(options);
    this.running = true;
    const startedAt = new Date();

    try {
      const result = await this.archiveService.archiveClosedTrades({
        dryRun: false,
        confirm: this.archiveService.ARCHIVE_CONFIRM_TOKEN,
        retentionDays: config.retentionDays,
        limit: config.limit,
        archiveDir: config.archiveDir,
        compact: config.compact,
        requireBrokerSync: config.requireBrokerSync,
      });
      this.lastRun = {
        reason: options.reason || 'manual',
        startedAt: startedAt.toISOString(),
        finishedAt: new Date().toISOString(),
        success: true,
        archived: result.archived || 0,
        alreadyArchived: result.alreadyArchived || 0,
        removedFromHot: result.removedFromHot || 0,
        eligible: result.eligible || 0,
      };
      this.logger.log?.(
        `[LiveTradeArchive] Archived ${this.lastRun.archived} closed live trade(s); removed ${this.lastRun.removedFromHot} from hot DB`
      );
      return result;
    } catch (error) {
      this.lastRun = {
        reason: options.reason || 'manual',
        startedAt: startedAt.toISOString(),
        finishedAt: new Date().toISOString(),
        success: false,
        error: error.message,
      };
      throw error;
    } finally {
      this.running = false;
    }
  }

  getStatus() {
    return {
      scheduled: Boolean(this.intervalId || this.initialTimerId),
      running: this.running,
      lastRun: this.lastRun,
    };
  }
}

const defaultService = new LiveTradeArchiveSchedulerService();

module.exports = defaultService;
module.exports.LiveTradeArchiveSchedulerService = LiveTradeArchiveSchedulerService;
module.exports.parseBoolean = parseBoolean;
