#!/usr/bin/env node

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const dotenv = require('dotenv');

dotenv.config();

const liveTradeArchiveService = require('../src/services/liveTradeArchiveService');
const {
  backupTradesDb,
  checkServerHealth,
  parseArgs,
  parseBoolean,
} = require('./archive-live-trades');

const MAINTENANCE_CONFIRM_TOKEN = 'MAINTENANCE_ARCHIVE_LIVE_TRADES';

function ensureDir(dir) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

function timestampForFile(date = new Date()) {
  return date.toISOString().replace(/[:.]/g, '-');
}

function dateStamp(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

function getServerPid(health = {}) {
  const pid = Number(health?.json?.resources?.memory?.pid || health?.pid);
  return Number.isInteger(pid) && pid > 0 ? pid : null;
}

async function getHealth(options = {}) {
  const health = await (options.checkServerHealth || checkServerHealth)({
    port: options.port || process.env.PORT || 5000,
    timeoutMs: options.timeoutMs || 1500,
  });

  if (health.body && !health.json) {
    try {
      health.json = JSON.parse(health.body);
    } catch (_) {
      health.json = null;
    }
  }

  return health;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForServerState({ shouldRun, port, timeoutMs = 30000, intervalMs = 1000, checkServerHealthFn }) {
  const startedAt = Date.now();
  let lastHealth = null;

  while (Date.now() - startedAt <= timeoutMs) {
    lastHealth = await getHealth({ port, checkServerHealth: checkServerHealthFn, timeoutMs: Math.min(intervalMs, 1500) });
    if (Boolean(lastHealth.running) === shouldRun) {
      return {
        reached: true,
        health: lastHealth,
        elapsedMs: Date.now() - startedAt,
      };
    }
    await delay(intervalMs);
  }

  return {
    reached: false,
    health: lastHealth,
    elapsedMs: Date.now() - startedAt,
  };
}

async function stopServer({ pid, killProcess = process.kill, port, checkServerHealthFn, timeoutMs = 30000 } = {}) {
  if (!pid) {
    return {
      requested: false,
      stopped: false,
      reason: 'missing pid',
    };
  }

  killProcess(pid, 'SIGTERM');
  const wait = await waitForServerState({
    shouldRun: false,
    port,
    timeoutMs,
    checkServerHealthFn,
  });

  return {
    requested: true,
    pid,
    signal: 'SIGTERM',
    stopped: wait.reached,
    wait,
  };
}

function startServer({
  cwd = process.cwd(),
  logsDir = path.join(process.cwd(), 'logs'),
  spawnFn = spawn,
  now = new Date(),
} = {}) {
  ensureDir(logsDir);
  const stamp = timestampForFile(now);
  const outLog = path.join(logsDir, `maintenance-archive-restart-${stamp}.out.log`);
  const errLog = path.join(logsDir, `maintenance-archive-restart-${stamp}.err.log`);
  const out = fs.openSync(outLog, 'a');
  const err = fs.openSync(errLog, 'a');
  const child = spawnFn(process.execPath, ['src/server.js'], {
    cwd,
    detached: true,
    stdio: ['ignore', out, err],
    windowsHide: true,
  });

  if (typeof child.unref === 'function') child.unref();

  return {
    requested: true,
    pid: child.pid || null,
    outLog,
    errLog,
  };
}

async function runMaintenanceArchive(options = {}) {
  const dryRun = options.dryRun !== false;
  const confirmed = options.confirm === MAINTENANCE_CONFIRM_TOKEN;
  const port = options.port || process.env.PORT || 5000;
  const restart = options.restart !== false;
  const reportsDir = options.reportsDir || path.resolve(process.cwd(), 'reports');
  const now = options.now instanceof Date ? options.now : new Date();
  ensureDir(reportsDir);

  if (!dryRun && !confirmed) {
    throw new Error(`Refusing maintenance archive without --confirm=${MAINTENANCE_CONFIRM_TOKEN}`);
  }

  const initialHealth = await getHealth({
    port,
    checkServerHealth: options.checkServerHealth,
  });
  const initialPid = getServerPid(initialHealth);
  const beforeArchive = liveTradeArchiveService.getArchiveStatus({
    archiveDir: options.archiveDir,
    retentionDays: options.retentionDays,
    limit: options.limit,
    requireBrokerSync: options.requireBrokerSync,
  });

  const report = {
    task: 'maintenance-archive-live-trades',
    dryRun,
    confirmed,
    config: {
      retentionDays: options.retentionDays,
      limit: options.limit,
      compact: options.compact === true,
      restart,
      port,
      archiveDir: liveTradeArchiveService.getArchiveDir({ archiveDir: options.archiveDir }),
    },
    initialHealth,
    initialPid,
    beforeArchive,
    stop: null,
    backup: dryRun ? { created: false, reason: 'dry-run' } : null,
    archiveResult: dryRun ? null : null,
    afterArchive: null,
    restart: null,
    finalHealth: null,
    createdAt: now.toISOString(),
    finishedAt: null,
  };

  if (dryRun) {
    report.afterArchive = beforeArchive;
    report.finishedAt = new Date().toISOString();
    return report;
  }

  if (initialHealth.running) {
    if (!initialPid) {
      throw new Error('Local service is running but /api/health did not expose a process pid.');
    }
    report.stop = await stopServer({
      pid: initialPid,
      port,
      checkServerHealthFn: options.checkServerHealth,
      killProcess: options.killProcess,
      timeoutMs: options.stopTimeoutMs || 30000,
    });
    if (!report.stop.stopped) {
      throw new Error(`Failed to stop local service pid ${initialPid}`);
    }
  } else {
    report.stop = {
      requested: false,
      stopped: true,
      reason: 'service was not running',
    };
  }

  report.backup = (options.backupTradesDb || backupTradesDb)({
    backupDir: options.backupDir,
    now,
  });
  if (report.backup.created && report.backup.sizeMatches !== true) {
    throw new Error(`Backup size mismatch for ${report.backup.backupPath}`);
  }

  report.archiveResult = await liveTradeArchiveService.archiveClosedTrades({
    dryRun: false,
    confirm: liveTradeArchiveService.ARCHIVE_CONFIRM_TOKEN,
    retentionDays: options.retentionDays,
    limit: options.limit,
    archiveDir: options.archiveDir,
    compact: options.compact === true,
    requireBrokerSync: options.requireBrokerSync,
  });

  if (report.archiveResult.verification && report.archiveResult.verification.passed !== true) {
    throw new Error('Archive verification failed. Check archiveResult.verification.');
  }

  report.afterArchive = liveTradeArchiveService.getArchiveStatus({
    archiveDir: options.archiveDir,
    retentionDays: options.retentionDays,
    limit: options.limit,
    requireBrokerSync: options.requireBrokerSync,
  });

  if (restart && initialHealth.running) {
    report.restart = (options.startServer || startServer)({
      cwd: options.cwd || process.cwd(),
      logsDir: options.logsDir,
      now,
    });
    const wait = await waitForServerState({
      shouldRun: true,
      port,
      timeoutMs: options.startTimeoutMs || 45000,
      checkServerHealthFn: options.checkServerHealth,
    });
    report.restart.wait = wait;
    if (!wait.reached) {
      throw new Error('Server restart was requested but health endpoint did not return before timeout.');
    }
  } else {
    report.restart = {
      requested: false,
      reason: restart ? 'service was not running initially' : 'restart disabled',
    };
  }

  report.finalHealth = await getHealth({
    port,
    checkServerHealth: options.checkServerHealth,
  });
  report.finishedAt = new Date().toISOString();
  return report;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const confirmed = args.confirm === MAINTENANCE_CONFIRM_TOKEN;
  const dryRun = args.dryRun != null ? parseBoolean(args.dryRun, true) : !confirmed;
  const report = await runMaintenanceArchive({
    dryRun,
    confirm: args.confirm,
    retentionDays: args.retentionDays,
    limit: args.limit,
    compact: parseBoolean(args.compact, true),
    restart: args.restart == null ? true : parseBoolean(args.restart, true),
    archiveDir: args.archiveDir,
    backupDir: args.backupDir,
    port: args.port,
  });

  const filename = `live-trade-maintenance-archive-${dateStamp()}-${dryRun ? 'dry-run' : 'apply'}.json`;
  const reportPath = path.join(process.cwd(), 'reports', filename);
  ensureDir(path.dirname(reportPath));
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');

  console.log(`[LiveTradeMaintenance] dryRun=${report.dryRun} confirmed=${report.confirmed}`);
  console.log(`[LiveTradeMaintenance] serviceRunning=${Boolean(report.initialHealth?.running)} pid=${report.initialPid || 'n/a'}`);
  if (report.archiveResult) {
    console.log(`[LiveTradeMaintenance] archived=${report.archiveResult.archived} removedFromHot=${report.archiveResult.removedFromHot}`);
  }
  console.log(`[LiveTradeMaintenance] report=${reportPath}`);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`[LiveTradeMaintenance] ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = {
  MAINTENANCE_CONFIRM_TOKEN,
  getServerPid,
  runMaintenanceArchive,
  startServer,
  stopServer,
  waitForServerState,
};
