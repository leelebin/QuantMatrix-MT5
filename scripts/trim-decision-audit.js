#!/usr/bin/env node
/**
 * Trim data/history/decision_audit.db to the last N days (default 7).
 * The original file is moved to data/history/archive/, nothing is deleted.
 * Run it while QuantMatrix is stopped.
 *
 *   node scripts/trim-decision-audit.js            dry run (shows what it would keep)
 *   node scripts/trim-decision-audit.js --apply    do it
 *   node scripts/trim-decision-audit.js --apply --days=14
 */

const net = require('net');
const path = require('path');
const { trimDecisionAuditFile, getRetentionDays } = require('../src/services/decisionAuditFileTrim');

function parseArgs(argv) {
  const args = { apply: false, days: null, file: null };
  for (const arg of argv) {
    if (arg === '--apply') args.apply = true;
    else if (arg.startsWith('--days=')) args.days = Number(arg.slice(7));
    else if (arg.startsWith('--file=')) args.file = arg.slice(7);
  }
  return args;
}

// True when something answers on the QuantMatrix port (the server is still running).
function isPortInUse(port, host = '127.0.0.1', timeoutMs = 1500) {
  return new Promise((resolve) => {
    const socket = net.connect({ port: Number(port), host });
    const done = (inUse) => {
      socket.destroy();
      resolve(inUse);
    };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

async function main(argv = process.argv.slice(2), {
  cwd = process.cwd(),
  log = console.log,
  checkPort = isPortInUse,
} = {}) {
  const args = parseArgs(argv);
  if (args.apply) {
    try { require('dotenv').config({ path: path.join(cwd, '.env') }); } catch (_) {}
    const port = process.env.PORT || 5000;
    if (await checkPort(port)) {
      const error = new Error(`QuantMatrix still seems to be running on port ${port}. Close its window first, then run this again.`);
      error.code = 'SERVER_RUNNING';
      throw error;
    }
  }
  const filePath = args.file
    ? path.resolve(cwd, args.file)
    : path.join(cwd, 'data', 'history', 'decision_audit.db');
  const retentionDays = Number.isFinite(args.days) && args.days > 0 ? args.days : getRetentionDays();

  const result = await trimDecisionAuditFile({ filePath, retentionDays, dryRun: !args.apply });
  const mb = (bytes) => `${Math.round((bytes || 0) / 1048576)} MB`;

  if (result.reason === 'file_missing') {
    log(`[trim-decision-audit] ${filePath} not found, nothing to do.`);
    return result;
  }
  log(`[trim-decision-audit] file: ${filePath}`);
  log(`[trim-decision-audit] size ${mb(result.beforeBytes)}, ${result.totalLines} lines`);
  log(`[trim-decision-audit] keep records since ${result.cutoff} (${retentionDays} days): ${result.keptRecords}`);
  if (result.trimmed) {
    log(`[trim-decision-audit] done: new size ${mb(result.afterBytes)}`);
    log(`[trim-decision-audit] old file moved to ${result.archivePath}`);
    log('[trim-decision-audit] (you can delete that archive file later if you never need the old audit records)');
  } else {
    log('[trim-decision-audit] dry run only. Add --apply to trim.');
  }
  return result;
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`[trim-decision-audit] failed: ${error.message}`);
    process.exit(1);
  });
}

module.exports = { main, parseArgs, isPortInUse };
