#!/usr/bin/env node

const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');

dotenv.config();

const { checkServerHealth, getTradesDbPath, parseArgs, parseBoolean } = require('./archive-live-trades');

const RESTORE_CONFIRM_TOKEN = 'RESTORE_TRADES_DB_BACKUP';

function ensureDir(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function timestampForFile(date = new Date()) {
  return date.toISOString().replace(/[:.]/g, '-');
}

function statSafe(filePath) {
  try {
    return fs.statSync(filePath);
  } catch (_) {
    return null;
  }
}

async function restoreTradesDbBackup(options = {}) {
  const backupPath = options.backupPath ? path.resolve(process.cwd(), options.backupPath) : null;
  const targetPath = options.targetPath || getTradesDbPath();
  const dryRun = options.dryRun !== false;
  const confirmed = options.confirm === RESTORE_CONFIRM_TOKEN;
  const allowRunningService = options.allowRunningService === true;
  const serviceHealth = dryRun
    ? { skipped: true, reason: 'dry-run' }
    : await checkServerHealth({ port: options.port || process.env.PORT || 5000 });

  if (!backupPath) {
    throw new Error('Missing --backupPath=<path-to-backup.db>');
  }
  if (!fs.existsSync(backupPath)) {
    throw new Error(`Backup file not found: ${backupPath}`);
  }
  if (!dryRun && !confirmed) {
    throw new Error(`Refusing to restore without --confirm=${RESTORE_CONFIRM_TOKEN}`);
  }
  if (!dryRun && serviceHealth.running && !allowRunningService) {
    const error = new Error('Refusing to restore trades.db while the local QuantMatrix service is running.');
    error.serviceHealth = serviceHealth;
    throw error;
  }

  const backupStat = statSafe(backupPath);
  const targetStat = statSafe(targetPath);
  const safetyCopyPath = targetStat
    ? path.join(path.dirname(targetPath), `trades-before-restore-${timestampForFile()}.db`)
    : null;

  const result = {
    dryRun,
    confirmed,
    backupPath,
    targetPath,
    backupSizeBytes: backupStat?.size || 0,
    currentTargetSizeBytes: targetStat?.size || 0,
    safetyCopyPath,
    serviceHealth,
    restored: false,
    completedAt: null,
  };

  if (dryRun) {
    result.completedAt = new Date().toISOString();
    return result;
  }

  ensureDir(path.dirname(targetPath));
  if (targetStat && safetyCopyPath) {
    fs.copyFileSync(targetPath, safetyCopyPath);
  }
  fs.copyFileSync(backupPath, targetPath);

  const restoredStat = statSafe(targetPath);
  result.restored = Boolean(restoredStat && restoredStat.size === backupStat.size);
  result.restoredSizeBytes = restoredStat?.size || 0;
  result.completedAt = new Date().toISOString();

  if (!result.restored) {
    throw new Error(`Restore verification failed for ${targetPath}`);
  }

  return result;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const dryRun = args.dryRun != null ? parseBoolean(args.dryRun, true) : args.confirm !== RESTORE_CONFIRM_TOKEN;
  const result = await restoreTradesDbBackup({
    backupPath: args.backupPath,
    targetPath: args.targetPath,
    dryRun,
    confirm: args.confirm,
    allowRunningService: parseBoolean(args.allowRunningService, false),
    port: args.port,
  });

  console.log(`[TradesRestore] dryRun=${result.dryRun} confirmed=${result.confirmed} restored=${result.restored}`);
  console.log(`[TradesRestore] backup=${result.backupPath}`);
  console.log(`[TradesRestore] target=${result.targetPath}`);
  if (result.safetyCopyPath) {
    console.log(`[TradesRestore] safetyCopy=${result.safetyCopyPath}`);
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`[TradesRestore] ${error.message}`);
    if (error.serviceHealth) {
      console.error(`[TradesRestore] serviceHealth=${JSON.stringify(error.serviceHealth)}`);
    }
    process.exitCode = 1;
  });
}

module.exports = {
  RESTORE_CONFIRM_TOKEN,
  main,
  restoreTradesDbBackup,
};
