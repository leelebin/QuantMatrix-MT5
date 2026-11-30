#!/usr/bin/env node

const fs = require('fs');
const path = require('path');
const http = require('http');
const dotenv = require('dotenv');

dotenv.config();

const liveTradeArchiveService = require('../src/services/liveTradeArchiveService');
const { DATABASES } = require('../src/config/db');

function parseArgs(argv) {
  const args = {};
  for (const item of argv) {
    if (!item.startsWith('--')) continue;
    const [key, ...rest] = item.slice(2).split('=');
    args[key] = rest.length > 0 ? rest.join('=') : true;
  }
  return args;
}

function parseBoolean(value, fallback = false) {
  if (value == null || value === '') return fallback;
  const normalized = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes', 'y', 'on'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'n', 'off'].includes(normalized)) return false;
  return fallback;
}

function dateStamp(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

function ensureDir(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function timestampForFile(date = new Date()) {
  return date.toISOString().replace(/[:.]/g, '-');
}

function getTradesDbPath() {
  return DATABASES?.trades?.path || path.resolve(process.cwd(), 'data', 'trading', 'trades.db');
}

function getDefaultBackupDir() {
  return path.resolve(process.cwd(), 'data', 'trading', 'backups');
}

function backupTradesDb({ backupDir = getDefaultBackupDir(), now = new Date() } = {}) {
  const sourcePath = getTradesDbPath();
  if (!fs.existsSync(sourcePath)) {
    return {
      created: false,
      reason: 'trades.db not found',
      sourcePath,
      backupPath: null,
    };
  }

  ensureDir(backupDir);
  const backupPath = path.join(backupDir, `trades-before-archive-${timestampForFile(now)}.db`);
  fs.copyFileSync(sourcePath, backupPath);
  const sourceSizeBytes = fs.statSync(sourcePath).size;
  const backupSizeBytes = fs.statSync(backupPath).size;

  return {
    created: true,
    sourcePath,
    backupPath,
    sourceSizeBytes,
    backupSizeBytes,
    sizeMatches: sourceSizeBytes === backupSizeBytes,
  };
}

function checkServerHealth({ port = process.env.PORT || 5000, timeoutMs = 1500 } = {}) {
  return new Promise((resolve) => {
    const req = http.get({
      hostname: '127.0.0.1',
      port,
      path: '/api/health',
      timeout: timeoutMs,
    }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        body += chunk;
      });
      res.on('end', () => {
        resolve({
          running: res.statusCode >= 200 && res.statusCode < 500,
          statusCode: res.statusCode,
          body: body.slice(0, 500),
        });
      });
    });

    req.on('timeout', () => {
      req.destroy();
      resolve({ running: false, reason: 'timeout' });
    });
    req.on('error', (error) => {
      resolve({ running: false, reason: error.code || error.message });
    });
  });
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const confirmed = args.confirm === liveTradeArchiveService.ARCHIVE_CONFIRM_TOKEN;
  const dryRun = args.dryRun != null ? parseBoolean(args.dryRun, true) : !confirmed;
  const allowRunningService = parseBoolean(args.allowRunningService, false);
  const reportsDir = path.resolve(process.cwd(), 'reports');
  ensureDir(reportsDir);
  const archiveOptions = {
    archiveDir: args.archiveDir,
    retentionDays: args.retentionDays,
    limit: args.limit,
    requireBrokerSync: args.requireBrokerSync == null
      ? undefined
      : parseBoolean(args.requireBrokerSync, true),
  };
  const beforeArchive = liveTradeArchiveService.getArchiveStatus(archiveOptions);
  const serviceHealth = dryRun
    ? { skipped: true, reason: 'dry-run' }
    : await checkServerHealth({ port: args.port || process.env.PORT || 5000 });

  if (!dryRun && serviceHealth.running && !allowRunningService) {
    const error = new Error(
      'Refusing to archive while the local QuantMatrix service is running. Stop the service first, or pass --allowRunningService=true only if you intentionally accept NeDB write concurrency risk.'
    );
    error.serviceHealth = serviceHealth;
    throw error;
  }

  const backup = dryRun
    ? { created: false, reason: 'dry-run' }
    : backupTradesDb({ backupDir: args.backupDir || getDefaultBackupDir() });

  if (!dryRun && backup.created && backup.sizeMatches !== true) {
    throw new Error(`Backup size mismatch for ${backup.backupPath}`);
  }

  const result = await liveTradeArchiveService.archiveClosedTrades({
    dryRun,
    confirm: args.confirm,
    retentionDays: args.retentionDays,
    limit: args.limit,
    archiveDir: args.archiveDir,
    compact: parseBoolean(args.compact, false),
    requireBrokerSync: args.requireBrokerSync == null
      ? undefined
      : parseBoolean(args.requireBrokerSync, true),
  });
  const afterArchive = liveTradeArchiveService.getArchiveStatus(archiveOptions);

  const report = {
    task: 'archive-live-trades',
    dryRun,
    confirmed,
    config: {
      retentionDays: result.retentionDays,
      cutoff: result.cutoff,
      limit: result.limit,
      requireBrokerSync: result.requireBrokerSync,
      archiveDir: liveTradeArchiveService.getArchiveDir({ archiveDir: args.archiveDir }),
    },
    beforeArchive,
    serviceHealth,
    backup,
    result,
    afterArchive,
    createdAt: new Date().toISOString(),
  };

  const filename = `live-trade-archive-${dateStamp()}-${dryRun ? 'dry-run' : 'apply'}.json`;
  const reportPath = path.join(reportsDir, filename);
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');

  console.log(`[LiveTradeArchive] dryRun=${dryRun} confirmed=${confirmed}`);
  console.log(`[LiveTradeArchive] matched=${result.matched} eligible=${result.eligible} archived=${result.archived} removedFromHot=${result.removedFromHot}`);
  console.log(`[LiveTradeArchive] report=${reportPath}`);

  const availableInArchive = Number(result.archived || 0) + Number(result.alreadyArchived || 0);
  if (!dryRun && availableInArchive !== Number(result.removedFromHot || 0)) {
    process.exitCode = 1;
    console.error('[LiveTradeArchive] Warning: archive availability count does not match removedFromHot count. Inspect the report before running again.');
  }

  if (!dryRun && result.verification && result.verification.passed !== true) {
    process.exitCode = 1;
    console.error('[LiveTradeArchive] Verification failed. Inspect result.verification in the report.');
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`[LiveTradeArchive] ${error.message}`);
    if (error.serviceHealth) {
      console.error(`[LiveTradeArchive] serviceHealth=${JSON.stringify(error.serviceHealth)}`);
    }
    process.exitCode = 1;
  });
}

module.exports = {
  backupTradesDb,
  checkServerHealth,
  getTradesDbPath,
  main,
  parseArgs,
  parseBoolean,
};
