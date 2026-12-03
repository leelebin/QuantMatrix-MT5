const DEFAULT_TTL_MS = 60 * 60 * 1000;

const runs = new Map();

function nowIso() {
  return new Date().toISOString();
}

function normalizeRunId(runId) {
  const normalized = String(runId || '').trim();
  return normalized || null;
}

function clampPercent(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return undefined;
  return Math.max(0, Math.min(100, Math.round(number)));
}

function cleanupExpiredRuns(ttlMs = DEFAULT_TTL_MS) {
  const cutoff = Date.now() - ttlMs;
  runs.forEach((run, runId) => {
    const updatedAt = Date.parse(run.updatedAt || run.startedAt || 0);
    if (Number.isFinite(updatedAt) && updatedAt < cutoff) {
      runs.delete(runId);
    }
  });
}

function startRun(runId, metadata = {}) {
  const id = normalizeRunId(runId);
  if (!id) return null;
  cleanupExpiredRuns();
  const timestamp = nowIso();
  const run = {
    runId: id,
    status: 'running',
    stage: metadata.stage || 'Queued',
    message: metadata.message || 'Backtest queued',
    percent: clampPercent(metadata.percent) ?? 0,
    current: Number(metadata.current) || 0,
    total: Number(metadata.total) || 0,
    metadata: { ...metadata },
    startedAt: timestamp,
    updatedAt: timestamp,
  };
  runs.set(id, run);
  return run;
}

function updateRun(runId, patch = {}) {
  const id = normalizeRunId(runId);
  if (!id) return null;
  const existing = runs.get(id) || startRun(id);
  if (!existing) return null;
  const next = {
    ...existing,
    ...patch,
    status: patch.status || existing.status || 'running',
    percent: clampPercent(patch.percent) ?? existing.percent,
    current: patch.current == null ? existing.current : Number(patch.current) || 0,
    total: patch.total == null ? existing.total : Number(patch.total) || 0,
    metadata: {
      ...(existing.metadata || {}),
      ...(patch.metadata || {}),
    },
    updatedAt: nowIso(),
  };
  runs.set(id, next);
  return next;
}

function completeRun(runId, patch = {}) {
  return updateRun(runId, {
    ...patch,
    status: 'completed',
    percent: 100,
    stage: patch.stage || 'Completed',
    message: patch.message || 'Backtest completed',
  });
}

function failRun(runId, error, patch = {}) {
  return updateRun(runId, {
    ...patch,
    status: 'failed',
    stage: patch.stage || 'Failed',
    message: patch.message || (error && error.message) || 'Backtest failed',
    error: error && error.message ? error.message : String(error || ''),
  });
}

function cancelRun(runId, patch = {}) {
  return updateRun(runId, {
    ...patch,
    status: 'cancelled',
    stage: patch.stage || 'Cancelled',
    message: patch.message || 'Backtest cancelled',
  });
}

function getRun(runId) {
  cleanupExpiredRuns();
  const id = normalizeRunId(runId);
  return id ? runs.get(id) || null : null;
}

module.exports = {
  startRun,
  updateRun,
  completeRun,
  failRun,
  cancelRun,
  getRun,
  cleanupExpiredRuns,
};
