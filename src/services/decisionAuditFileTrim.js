/**
 * Keeps data/history/decision_audit.db small enough to load.
 *
 * NeDB keeps every record of a datastore in memory (plus one tree per index).
 * decision_audit.db had grown to ~1 GB / 1.07M records since 2026-05, so the
 * first heartbeat count after start pulled ~1.3 GB of heap and ~4 GB of RSS
 * into the server process. This module streams the file line by line (the
 * old records are never held in memory), keeps only the last N days, and
 * moves the original file to data/history/archive/ instead of deleting it.
 *
 * Used in two places:
 *   - scripts/trim-decision-audit.js (run while the server is stopped)
 *   - src/config/db.js, before the lazy decision-audit datastore first loads
 *
 * No dependency on src/config/db.js so it can run before the datastore loads.
 */

const fs = require('fs');
const path = require('path');
const readline = require('readline');

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_RETENTION_DAYS = 7;
const DEFAULT_TRIM_ABOVE_MB = 50;

function positiveNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

function getRetentionDays(env = process.env) {
  return positiveNumber(env.DECISION_AUDIT_RETENTION_DAYS, DEFAULT_RETENTION_DAYS);
}

function getTrimAboveBytes(env = process.env) {
  return positiveNumber(env.DECISION_AUDIT_TRIM_ABOVE_MB, DEFAULT_TRIM_ABOVE_MB) * 1024 * 1024;
}

function recordTimeMs(doc) {
  const createdAt = doc.createdAt;
  if (createdAt && typeof createdAt === 'object' && Number.isFinite(createdAt.$$date)) {
    return createdAt.$$date;
  }
  for (const value of [createdAt, doc.timestamp]) {
    if (typeof value === 'string' || typeof value === 'number') {
      const ms = new Date(value).getTime();
      if (Number.isFinite(ms)) return ms;
    }
  }
  return null;
}

function stampForFile(date) {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
}

/**
 * @returns {Promise<object>} summary; `trimmed: false` with a `reason` when skipped.
 */
async function trimDecisionAuditFile({
  filePath,
  retentionDays = getRetentionDays(),
  minBytes = 0,
  archiveDir = path.join(path.dirname(filePath), 'archive'),
  now = new Date(),
  dryRun = false,
} = {}) {
  if (!filePath) throw new Error('filePath is required');

  let stats;
  try {
    stats = fs.statSync(filePath);
  } catch (_err) {
    return { trimmed: false, reason: 'file_missing', filePath };
  }
  if (stats.size < minBytes) {
    return { trimmed: false, reason: 'below_threshold', filePath, sizeBytes: stats.size, minBytes };
  }

  const cutoffMs = now.getTime() - retentionDays * DAY_MS;
  // _id -> raw line. NeDB appends updated versions and {$$deleted} markers;
  // the last line for an _id wins, the same way NeDB itself loads the file.
  const kept = new Map();
  const indexLines = new Map();
  let totalLines = 0;
  let unparsable = 0;
  let oldestKeptMs = null;

  const input = fs.createReadStream(filePath, { encoding: 'utf8' });
  const lines = readline.createInterface({ input, crlfDelay: Infinity });
  for await (const line of lines) {
    if (!line) continue;
    totalLines += 1;
    let doc;
    try {
      doc = JSON.parse(line);
    } catch (_err) {
      unparsable += 1;
      continue;
    }
    if (!doc || typeof doc !== 'object') continue;
    if (doc.$$indexCreated) {
      indexLines.set(JSON.stringify(doc.$$indexCreated.fieldName), line);
      continue;
    }
    if (doc.$$indexRemoved) {
      indexLines.delete(JSON.stringify(doc.$$indexRemoved));
      continue;
    }
    if (!doc._id) continue;
    if (doc.$$deleted === true) {
      kept.delete(doc._id);
      continue;
    }
    const timeMs = recordTimeMs(doc);
    if (timeMs != null && timeMs >= cutoffMs) {
      kept.delete(doc._id);
      kept.set(doc._id, line);
      if (oldestKeptMs == null || timeMs < oldestKeptMs) oldestKeptMs = timeMs;
    } else {
      kept.delete(doc._id);
    }
  }

  const summary = {
    filePath,
    retentionDays,
    cutoff: new Date(cutoffMs).toISOString(),
    beforeBytes: stats.size,
    totalLines,
    unparsable,
    keptRecords: kept.size,
    oldestKept: oldestKeptMs == null ? null : new Date(oldestKeptMs).toISOString(),
    dryRun,
  };
  if (dryRun) return { trimmed: false, reason: 'dry_run', ...summary };

  const tmpPath = `${filePath}.trim-tmp`;
  const output = [...indexLines.values(), ...kept.values()];
  fs.writeFileSync(tmpPath, output.length ? `${output.join('\n')}\n` : '', 'utf8');

  fs.mkdirSync(archiveDir, { recursive: true });
  const archivePath = path.join(
    archiveDir,
    `${path.basename(filePath, '.db')}.until-${stampForFile(now)}.db`
  );
  fs.renameSync(filePath, archivePath);
  try {
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    // Put the original back so nothing is lost.
    fs.renameSync(archivePath, filePath);
    throw err;
  }

  return {
    trimmed: true,
    ...summary,
    afterBytes: fs.statSync(filePath).size,
    archivePath,
  };
}

/**
 * Hook for the lazy datastore: trims only when the file is above the size
 * threshold, and never throws (a failed trim must not block audit writes).
 */
async function trimBeforeLoad(filePath, { logger = console, env = process.env } = {}) {
  if (String(env.DECISION_AUDIT_TRIM_ON_LOAD || '').toLowerCase() === 'false') return null;
  try {
    const result = await trimDecisionAuditFile({
      filePath,
      retentionDays: getRetentionDays(env),
      minBytes: getTrimAboveBytes(env),
    });
    if (result.trimmed) {
      logger.log?.(
        `[DecisionAudit] Trimmed ${path.basename(filePath)} ${Math.round(result.beforeBytes / 1048576)}MB -> `
        + `${Math.round(result.afterBytes / 1048576)}MB (kept ${result.keptRecords} records from the last `
        + `${result.retentionDays} days; old file moved to ${result.archivePath})`
      );
    }
    return result;
  } catch (error) {
    logger.error?.(`[DecisionAudit] Trim before load failed: ${error.message}`);
    return null;
  }
}

module.exports = {
  DEFAULT_RETENTION_DAYS,
  DEFAULT_TRIM_ABOVE_MB,
  getRetentionDays,
  getTrimAboveBytes,
  trimDecisionAuditFile,
  trimBeforeLoad,
};
