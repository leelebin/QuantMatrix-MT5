const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const DEFAULT_HEARTBEAT_INTERVAL_MS = 60 * 1000;
const STATE_FILENAME = 'runtime-session-state.json';
const HISTORY_FILENAME = 'missed-signal-history.jsonl';

function cloneValue(value) {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value));
}

function toDate(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function buildSessionId(now) {
  const suffix = typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : crypto.randomBytes(12).toString('hex');
  return `${now.toISOString().replace(/[:.]/g, '-')}-${suffix}`;
}

function buildGap(previousSession, currentStartedAt) {
  if (!previousSession) return null;

  const stoppedAt = toDate(previousSession.stoppedAt);
  const lastSeenAt = toDate(previousSession.lastSeenAt);
  const startedAt = toDate(previousSession.startedAt);
  const from = stoppedAt || lastSeenAt || startedAt;
  const to = toDate(currentStartedAt);
  if (!from || !to || from.getTime() >= to.getTime()) return null;

  return {
    from: from.toISOString(),
    to: to.toISOString(),
    durationMs: to.getTime() - from.getTime(),
    boundarySource: stoppedAt
      ? 'graceful_stop'
      : lastSeenAt
        ? 'last_heartbeat'
        : 'previous_start',
    confidence: stoppedAt ? 'exact' : 'estimated',
  };
}

class RuntimeSessionService {
  constructor(options = {}) {
    const historyDirectory = options.historyDirectory
      || path.resolve(process.cwd(), 'data', 'history');
    this.statePath = options.statePath || path.join(historyDirectory, STATE_FILENAME);
    this.historyPath = options.historyPath || path.join(historyDirectory, HISTORY_FILENAME);
    this.nowFn = options.nowFn || (() => new Date());
    this.timer = null;
    this.snapshotProvider = null;
    this.currentSession = null;
    this.previousSession = null;
    this.currentGap = null;
    this.touching = false;
    this.writeQueue = Promise.resolve();
  }

  async beginSession({ snapshot = null, legacyLastSeenAt = null } = {}) {
    if (this.currentSession) {
      return this.getStartupContext();
    }

    const now = this._now();
    const loadedState = await this._readState();
    const storedPrevious = loadedState?.currentSession || loadedState?.lastSession || null;
    const legacyDate = toDate(legacyLastSeenAt);
    const previousSession = storedPrevious || (legacyDate ? {
      sessionId: 'legacy-bootstrap',
      startedAt: null,
      lastSeenAt: legacyDate.toISOString(),
      stoppedAt: null,
      stopReason: null,
      status: 'UNKNOWN',
      host: null,
      pid: null,
      snapshot: null,
      source: 'legacy_activity',
    } : null);

    this.previousSession = cloneValue(previousSession);
    this.currentSession = {
      sessionId: buildSessionId(now),
      startedAt: now.toISOString(),
      lastSeenAt: now.toISOString(),
      stoppedAt: null,
      stopReason: null,
      status: 'RUNNING',
      host: os.hostname(),
      pid: process.pid,
      snapshot: cloneValue(snapshot),
      updatedAt: now.toISOString(),
    };
    this.currentGap = buildGap(this.previousSession, now);

    await this._persistState();
    return this.getStartupContext();
  }

  start({ snapshotProvider = null, intervalMs = null } = {}) {
    if (typeof snapshotProvider === 'function') {
      this.snapshotProvider = snapshotProvider;
    }
    if (this.timer) return this.getStatus();

    const configuredInterval = Number(
      intervalMs || process.env.RUNTIME_SESSION_HEARTBEAT_MS || DEFAULT_HEARTBEAT_INTERVAL_MS
    );
    const effectiveInterval = Number.isFinite(configuredInterval) && configuredInterval >= 1000
      ? configuredInterval
      : DEFAULT_HEARTBEAT_INTERVAL_MS;

    this.timer = setInterval(() => {
      this.touch().catch((error) => {
        console.warn(`[RuntimeSession] Heartbeat update failed: ${error.message}`);
      });
    }, effectiveInterval);
    if (typeof this.timer.unref === 'function') this.timer.unref();

    return this.getStatus();
  }

  async touch({ snapshot = undefined } = {}) {
    if (!this.currentSession || this.touching) return this.getStatus();
    this.touching = true;

    try {
      let nextSnapshot = snapshot;
      if (nextSnapshot === undefined && typeof this.snapshotProvider === 'function') {
        nextSnapshot = await this.snapshotProvider();
      }

      const now = this._now();
      this.currentSession.lastSeenAt = now.toISOString();
      this.currentSession.updatedAt = now.toISOString();
      if (nextSnapshot !== undefined) {
        this.currentSession.snapshot = cloneValue(nextSnapshot);
      }
      await this._persistState();
      return this.getStatus();
    } finally {
      this.touching = false;
    }
  }

  async endSession(reason = 'shutdown', { snapshot = undefined } = {}) {
    this.stop();
    if (!this.currentSession) return null;

    let nextSnapshot = snapshot;
    if (nextSnapshot === undefined && typeof this.snapshotProvider === 'function') {
      try {
        nextSnapshot = await this.snapshotProvider();
      } catch (error) {
        console.warn(`[RuntimeSession] Final snapshot failed: ${error.message}`);
      }
    }

    const now = this._now();
    this.currentSession.lastSeenAt = now.toISOString();
    this.currentSession.stoppedAt = now.toISOString();
    this.currentSession.stopReason = String(reason || 'shutdown');
    this.currentSession.status = 'STOPPED';
    this.currentSession.updatedAt = now.toISOString();
    if (nextSnapshot !== undefined) {
      this.currentSession.snapshot = cloneValue(nextSnapshot);
    }
    await this._persistState();
    return cloneValue(this.currentSession);
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async appendHistory(record = {}) {
    const now = this._now();
    const payload = {
      ...cloneValue(record),
      recordedAt: record.recordedAt || now.toISOString(),
    };
    const line = `${JSON.stringify(payload)}\n`;

    await this._enqueueWrite(async () => {
      await fs.promises.mkdir(path.dirname(this.historyPath), { recursive: true });
      await fs.promises.appendFile(this.historyPath, line, 'utf8');
    });
    return payload;
  }

  getStartupContext() {
    return {
      currentSession: cloneValue(this.currentSession),
      previousSession: cloneValue(this.previousSession),
      gap: cloneValue(this.currentGap),
      statePath: this.statePath,
      historyPath: this.historyPath,
    };
  }

  getStatus() {
    return {
      running: Boolean(this.timer),
      currentSession: cloneValue(this.currentSession),
      previousSession: cloneValue(this.previousSession),
      gap: cloneValue(this.currentGap),
      statePath: this.statePath,
      historyPath: this.historyPath,
    };
  }

  async _readState() {
    try {
      const raw = await fs.promises.readFile(this.statePath, 'utf8');
      return JSON.parse(raw);
    } catch (error) {
      if (error.code === 'ENOENT') return null;

      if (error instanceof SyntaxError) {
        const backupPath = `${this.statePath}.corrupt-${Date.now()}.bak`;
        await fs.promises.mkdir(path.dirname(this.statePath), { recursive: true });
        await fs.promises.rename(this.statePath, backupPath);
        console.warn(`[RuntimeSession] Corrupt state moved to ${backupPath}`);
        return null;
      }
      throw error;
    }
  }

  async _persistState() {
    const state = {
      version: 1,
      lastSession: cloneValue(this.previousSession),
      currentSession: cloneValue(this.currentSession),
      updatedAt: this._now().toISOString(),
    };

    await this._enqueueWrite(async () => {
      const directory = path.dirname(this.statePath);
      const tempPath = `${this.statePath}.${process.pid}.${Date.now()}.tmp`;
      await fs.promises.mkdir(directory, { recursive: true });
      await fs.promises.writeFile(tempPath, JSON.stringify(state, null, 2), 'utf8');
      try {
        await fs.promises.rename(tempPath, this.statePath);
      } catch (error) {
        if (!['EEXIST', 'EPERM'].includes(error.code)) throw error;
        await fs.promises.copyFile(tempPath, this.statePath);
        await fs.promises.rm(tempPath, { force: true });
      }
    });
  }

  _enqueueWrite(operation) {
    const run = this.writeQueue.then(operation, operation);
    this.writeQueue = run.catch(() => {});
    return run;
  }

  _now() {
    const value = this.nowFn();
    return value instanceof Date ? new Date(value.getTime()) : new Date(value);
  }

  _resetForTests() {
    this.stop();
    this.snapshotProvider = null;
    this.currentSession = null;
    this.previousSession = null;
    this.currentGap = null;
    this.touching = false;
    this.writeQueue = Promise.resolve();
    this.nowFn = () => new Date();
  }
}

const runtimeSessionService = new RuntimeSessionService();

module.exports = runtimeSessionService;
module.exports.RuntimeSessionService = RuntimeSessionService;
module.exports._internals = {
  DEFAULT_HEARTBEAT_INTERVAL_MS,
  HISTORY_FILENAME,
  STATE_FILENAME,
  buildGap,
  toDate,
};
