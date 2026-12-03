#!/usr/bin/env node

const fs = require('fs');
const path = require('path');
const readline = require('readline');
const {
  getDetailFilePath,
  stripBacktestDetails,
  extractBacktestDetails,
} = require('../src/services/symbolCustomBacktestDetailStore');

function parseArgs(argv = process.argv.slice(2)) {
  const options = {
    dryRun: false,
    dataDir: path.join(process.cwd(), 'data', 'trading'),
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--dry-run') {
      options.dryRun = true;
    } else if (arg === '--db') {
      options.dbPath = argv[index + 1];
      index += 1;
    } else if (arg === '--data-dir') {
      options.dataDir = argv[index + 1];
      index += 1;
    } else if (arg === '--details-dir') {
      options.detailsDir = argv[index + 1];
      index += 1;
    } else if (arg === '--backup-dir') {
      options.backupDir = argv[index + 1];
      index += 1;
    } else if (arg === '--help' || arg === '-h') {
      options.help = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  options.dbPath = path.resolve(options.dbPath || path.join(options.dataDir, 'symbol_custom_backtests.db'));
  options.detailsDir = path.resolve(options.detailsDir || path.join(options.dataDir, 'symbol_custom_backtest_details'));
  options.backupDir = path.resolve(options.backupDir || path.join(options.dataDir, 'backups'));
  return options;
}

function formatBytes(bytes) {
  const value = Number(bytes) || 0;
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(2)} KB`;
  if (value < 1024 * 1024 * 1024) return `${(value / 1024 / 1024).toFixed(2)} MB`;
  return `${(value / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

function buildTimestamp() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

function getInvalidBacktestRecordReason(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    return 'not_object';
  }
  if (Object.prototype.hasOwnProperty.call(record, '$$indexCreated')) {
    return 'nedb_metadata_index';
  }
  if (Object.prototype.hasOwnProperty.call(record, '$$deleted')) {
    return 'nedb_tombstone';
  }
  if (!record._id) {
    return 'missing_id';
  }
  return null;
}

function isValidBacktestRecord(record) {
  return getInvalidBacktestRecordReason(record) === null;
}

async function scanBacktestsDb({ dbPath, detailsDir, dryRun, tempDbPath = null, tempDetailsDir = null }) {
  const stats = {
    records: 0,
    invalidLines: 0,
    skippedRecords: 0,
    skippedMetadataLines: 0,
    skippedTombstoneLines: 0,
    skippedMissingIdLines: 0,
    originalBytes: fs.existsSync(dbPath) ? fs.statSync(dbPath).size : 0,
    compactDbBytes: 0,
    detailBytes: 0,
    detailFiles: 0,
  };

  if (!fs.existsSync(dbPath)) {
    throw new Error(`SymbolCustom backtest db not found: ${dbPath}`);
  }

  const input = fs.createReadStream(dbPath, { encoding: 'utf8' });
  const rl = readline.createInterface({ input, crlfDelay: Infinity });
  const compactStream = dryRun ? null : fs.createWriteStream(tempDbPath, { encoding: 'utf8' });

  if (!dryRun) {
    await fs.promises.mkdir(tempDetailsDir, { recursive: true });
  }

  for await (const line of rl) {
    if (!line.trim()) continue;

    let record;
    try {
      record = JSON.parse(line);
    } catch (_error) {
      stats.invalidLines += 1;
      continue;
    }

    const invalidReason = getInvalidBacktestRecordReason(record);
    if (invalidReason) {
      stats.skippedRecords += 1;
      if (invalidReason === 'nedb_metadata_index') stats.skippedMetadataLines += 1;
      if (invalidReason === 'nedb_tombstone') stats.skippedTombstoneLines += 1;
      if (invalidReason === 'missing_id') stats.skippedMissingIdLines += 1;
      continue;
    }

    const compactRecord = stripBacktestDetails(record);
    const compactLine = `${JSON.stringify(compactRecord)}\n`;
    const details = extractBacktestDetails(record);
    const detailLine = `${JSON.stringify(details)}\n`;

    stats.records += 1;
    stats.compactDbBytes += Buffer.byteLength(compactLine);
    stats.detailBytes += Buffer.byteLength(detailLine);
    stats.detailFiles += 1;

    if (!dryRun) {
      compactStream.write(compactLine);
      const detailPath = getDetailFilePath(record._id, tempDetailsDir || detailsDir);
      await fs.promises.writeFile(detailPath, detailLine, 'utf8');
    }
  }

  if (compactStream) {
    await new Promise((resolve, reject) => {
      compactStream.end(resolve);
      compactStream.on('error', reject);
    });
  }

  return stats;
}

async function compactSymbolCustomBacktests(options = {}) {
  const timestamp = buildTimestamp();
  const dbPath = path.resolve(options.dbPath);
  const detailsDir = path.resolve(options.detailsDir);
  const backupDir = path.resolve(options.backupDir);
  const dryRun = options.dryRun === true;
  const tempDbPath = `${dbPath}.compact-${timestamp}.tmp`;
  const tempDetailsDir = `${detailsDir}.tmp-${timestamp}`;

  const stats = await scanBacktestsDb({
    dbPath,
    detailsDir,
    dryRun,
    tempDbPath,
    tempDetailsDir,
  });

  const result = {
    dryRun,
    dbPath,
    detailsDir,
    backupDir,
    backupDbPath: null,
    backupDetailsDir: null,
    records: stats.records,
    invalidLines: stats.invalidLines,
    skippedRecords: stats.skippedRecords,
    skippedMetadataLines: stats.skippedMetadataLines,
    skippedTombstoneLines: stats.skippedTombstoneLines,
    skippedMissingIdLines: stats.skippedMissingIdLines,
    detailFiles: stats.detailFiles,
    originalBytes: stats.originalBytes,
    compactDbBytes: stats.compactDbBytes,
    detailBytes: stats.detailBytes,
    estimatedFirstListImprovementRatio: stats.compactDbBytes > 0
      ? Number((stats.originalBytes / stats.compactDbBytes).toFixed(2))
      : null,
  };

  if (dryRun) {
    return result;
  }

  await fs.promises.mkdir(backupDir, { recursive: true });
  result.backupDbPath = path.join(backupDir, `symbol_custom_backtests.${timestamp}.db`);
  await fs.promises.copyFile(dbPath, result.backupDbPath);

  if (fs.existsSync(detailsDir)) {
    result.backupDetailsDir = path.join(backupDir, `symbol_custom_backtest_details.${timestamp}`);
    await fs.promises.rename(detailsDir, result.backupDetailsDir);
  }

  await fs.promises.rename(tempDetailsDir, detailsDir);
  await fs.promises.rm(dbPath);
  await fs.promises.rename(tempDbPath, dbPath);

  return result;
}

function printHelp() {
  console.log([
    'Usage: node scripts/compact-symbol-custom-backtests.js [--dry-run] [--db path] [--details-dir path] [--backup-dir path]',
    '',
    'Compacts symbol_custom_backtests.db into a lightweight main NeDB file and per-backtest detail JSON files.',
    'Use --dry-run first; actual mode creates backups before replacing the main DB.',
  ].join('\n'));
}

function printResult(result) {
  console.log(JSON.stringify({
    ...result,
    originalSize: formatBytes(result.originalBytes),
    compactDbSize: formatBytes(result.compactDbBytes),
    detailSize: formatBytes(result.detailBytes),
  }, null, 2));
}

async function main() {
  const options = parseArgs();
  if (options.help) {
    printHelp();
    return;
  }

  const result = await compactSymbolCustomBacktests(options);
  printResult(result);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.stack || error.message);
    process.exitCode = 1;
  });
}

module.exports = {
  parseArgs,
  getInvalidBacktestRecordReason,
  isValidBacktestRecord,
  scanBacktestsDb,
  compactSymbolCustomBacktests,
  formatBytes,
};
