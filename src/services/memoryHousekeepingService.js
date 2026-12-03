/**
 * Memory housekeeping (added 2026-11-30 after the ~4.5 GB memory growth).
 *
 * 1. Decision-audit retention: every few hours, removes decision_audit.db
 *    records older than DECISION_AUDIT_RETENTION_DAYS (default 7) and compacts
 *    the file, so the in-memory NeDB copy stays small while the server runs.
 *    Skipped while the lazy datastore is not loaded (then nothing is in memory
 *    and the trim-before-load step in decisionAuditFileTrim handles the file).
 * 2. Memory trend line in logs/system.log every MEMORY_LOG_INTERVAL_MINUTES
 *    (default 30; 0 turns it off), so growth can be seen after the fact.
 */

const fileLogger = require('./fileLogger');
const { getRetentionDays } = require('./decisionAuditFileTrim');

const MB = 1024 * 1024;

function nonNegativeNumber(value, fallback) {
  if (value == null || value === '') return fallback;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : fallback;
}

function memorySnapshot() {
  const memory = process.memoryUsage();
  return {
    rssMb: Math.round(memory.rss / MB),
    heapUsedMb: Math.round(memory.heapUsed / MB),
    heapTotalMb: Math.round(memory.heapTotal / MB),
    externalMb: Math.round(memory.external / MB),
    uptimeMinutes: Math.round(process.uptime() / 60),
  };
}

function loadedLazyDatabases() {
  try {
    const { DATABASES } = require('../config/db');
    return Object.entries(DATABASES)
      .filter(([, entry]) => entry.lazy && entry.db && typeof entry.db.__isLoaded === 'function' && entry.db.__isLoaded())
      .map(([name]) => name);
  } catch (_err) {
    return [];
  }
}

class MemoryHousekeepingService {
  constructor({
    logger = console,
    env = process.env,
    getDecisionAuditDb = () => require('../config/db').decisionAuditDb,
    getMaintenance = () => require('./databaseMaintenanceService'),
    writeSystemLog = (message, payload) => fileLogger.system(message, payload),
  } = {}) {
    this.logger = logger;
    this.env = env;
    this.getDecisionAuditDb = getDecisionAuditDb;
    this.getMaintenance = getMaintenance;
    this.writeSystemLog = writeSystemLog;
    this.timers = [];
    this.retentionRunning = false;
    this.lastRetention = null;
  }

  getConfig() {
    return {
      retentionDays: getRetentionDays(this.env),
      retentionIntervalMs: nonNegativeNumber(this.env.DECISION_AUDIT_RETENTION_INTERVAL_HOURS, 6) * 60 * 60 * 1000,
      retentionInitialDelayMs: 10 * 60 * 1000,
      memoryLogIntervalMs: nonNegativeNumber(this.env.MEMORY_LOG_INTERVAL_MINUTES, 30) * 60 * 1000,
    };
  }

  async runDecisionAuditRetention() {
    if (this.retentionRunning) return { skipped: 'already_running' };
    const db = this.getDecisionAuditDb();
    if (!db || (typeof db.__isLoaded === 'function' && !db.__isLoaded())) {
      return { skipped: 'not_loaded' };
    }

    this.retentionRunning = true;
    try {
      const { retentionDays } = this.getConfig();
      const maintenance = this.getMaintenance();
      const cleanup = await maintenance.cleanupOldRecords({
        targets: ['decisionAudit'],
        dryRun: false,
        retentionDays,
      });
      const removed = cleanup.totalRemoved || 0;
      let compaction = null;
      if (removed > 0) {
        compaction = await maintenance.compactDatabases({ targets: ['decisionAudit'], timeoutMs: 120000 });
      }
      this.lastRetention = { at: new Date().toISOString(), retentionDays, removed };
      if (removed > 0) {
        this.logger.log?.(`[DecisionAudit] Retention removed ${removed} record(s) older than ${retentionDays} days`);
      }
      return { removed, compaction };
    } finally {
      this.retentionRunning = false;
    }
  }

  logMemory() {
    const snapshot = { ...memorySnapshot(), loadedLazyDatabases: loadedLazyDatabases() };
    this.writeSystemLog('[memory]', snapshot);
    return snapshot;
  }

  start() {
    if (this.timers.length > 0) return;
    const config = this.getConfig();
    const schedule = (fn, ms, repeat) => {
      const timer = repeat ? setInterval(fn, ms) : setTimeout(fn, ms);
      timer?.unref?.();
      this.timers.push({ timer, repeat });
    };
    const retention = () => {
      this.runDecisionAuditRetention().catch((error) => {
        this.logger.error?.(`[DecisionAudit] Retention failed: ${error.message}`);
      });
    };

    if (config.retentionIntervalMs > 0) {
      schedule(retention, config.retentionInitialDelayMs, false);
      schedule(retention, config.retentionIntervalMs, true);
    }
    if (config.memoryLogIntervalMs > 0) {
      schedule(() => {
        try { this.logMemory(); } catch (_) {}
      }, config.memoryLogIntervalMs, true);
    }
    this.logger.log?.(
      `[Housekeeping] Decision audit keeps ${config.retentionDays} days; memory logged every `
      + `${Math.round(config.memoryLogIntervalMs / 60000)}m`
    );
  }

  stop() {
    for (const { timer, repeat } of this.timers) {
      if (repeat) clearInterval(timer);
      else clearTimeout(timer);
    }
    this.timers = [];
  }

  getStatus() {
    return { running: this.timers.length > 0, lastRetention: this.lastRetention, memory: memorySnapshot() };
  }
}

const memoryHousekeepingService = new MemoryHousekeepingService();
memoryHousekeepingService.MemoryHousekeepingService = MemoryHousekeepingService;

module.exports = memoryHousekeepingService;
