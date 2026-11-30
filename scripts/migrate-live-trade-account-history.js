#!/usr/bin/env node

const fs = require('fs');
const path = require('path');
const { tradesDb, executionAuditDb } = require('../src/config/db');
const liveTradeArchiveService = require('../src/services/liveTradeArchiveService');
const { buildTradeAccountFields } = require('../src/utils/tradeAccountIdentity');

const CONFIRM_TOKEN = 'BACKFILL_LIVE_TRADE_ACCOUNT_IDENTITY';

function parseArgs(argv = process.argv.slice(2)) {
  const args = {};
  for (const entry of argv) {
    if (!entry.startsWith('--')) continue;
    const separator = entry.indexOf('=');
    const key = (separator >= 0 ? entry.slice(2, separator) : entry.slice(2)).trim();
    args[key] = separator >= 0 ? entry.slice(separator + 1).trim() : true;
  }
  return args;
}

function maskLogin(login) {
  const value = String(login || '');
  return value.length > 4 ? `${'*'.repeat(value.length - 4)}${value.slice(-4)}` : '****';
}

function isMissingAccountIdentity(record = {}) {
  return !record.accountKey;
}

function selectLegacyIdentity(audits = [], server) {
  const normalizedServer = String(server || '').trim().toLowerCase();
  const candidates = audits.filter((audit) => (
    audit.accountLogin != null
    && String(audit.accountServer || '').trim().toLowerCase() === normalizedServer
  ));
  const counts = new Map();
  for (const audit of candidates) {
    const key = String(audit.accountLogin).trim();
    if (!key) continue;
    const current = counts.get(key) || { login: key, count: 0 };
    current.count += 1;
    counts.set(key, current);
  }
  const ordered = [...counts.values()].sort((left, right) => right.count - left.count);
  if (!ordered.length) {
    throw new Error(`No execution-audit identity found for ${server}`);
  }
  if (ordered.length > 1 && ordered[0].count === ordered[1].count) {
    throw new Error(`Ambiguous execution-audit identities for ${server}; specify a unique historical server/account first`);
  }
  return ordered[0];
}

function ensureDirectory(directory) {
  fs.mkdirSync(directory, { recursive: true });
}

function makeTimestamp(date = new Date()) {
  return date.toISOString().replace(/[:.]/g, '-');
}

function copyBackup(source, destination) {
  ensureDirectory(path.dirname(destination));
  fs.copyFileSync(source, destination, fs.constants.COPYFILE_EXCL);
}

async function buildPlan(options = {}) {
  const server = String(options.server || 'Elev8-Real2').trim();
  const broker = String(options.broker || 'Elev8').trim();
  const audits = await executionAuditDb.find({ accountServer: server });
  const identity = selectLegacyIdentity(audits, server);
  const accountFields = buildTradeAccountFields({
    login: identity.login,
    server,
    tradeModeName: 'REAL',
  }, {
    scope: 'live',
    broker,
    mode: 'REAL',
    identitySource: 'legacy_elev8_backfill',
  });
  const hotRows = await tradesDb.find({});
  const archiveFiles = liveTradeArchiveService.listArchiveFiles({ descending: false });
  const archiveRows = archiveFiles.flatMap((filePath) => (
    liveTradeArchiveService.readJsonl(filePath).map((record) => ({ filePath, record }))
  ));
  return {
    server,
    broker,
    accountFields,
    hotRows,
    archiveFiles,
    archiveRows,
    hotEligible: hotRows.filter(isMissingAccountIdentity),
    archiveEligible: archiveRows.filter(({ record }) => isMissingAccountIdentity(record)),
  };
}

async function executePlan(plan, options = {}) {
  const dryRun = options.confirm !== CONFIRM_TOKEN;
  const result = {
    dryRun,
    accountKey: plan.accountFields.accountKey,
    accountBroker: plan.accountFields.accountBroker,
    accountLoginMasked: maskLogin(plan.accountFields.accountLogin),
    accountServer: plan.accountFields.accountServer,
    hotMatched: plan.hotEligible.length,
    archiveMatched: plan.archiveEligible.length,
    hotUpdated: 0,
    archiveUpdated: 0,
    backups: [],
  };
  if (dryRun) return result;

  const timestamp = makeTimestamp();
  const backupRoot = path.resolve(process.cwd(), 'data', 'trading', 'backups', `account-history-split-${timestamp}`);
  const hotFilename = typeof tradesDb.filename === 'string' && tradesDb.filename
    ? tradesDb.filename
    : path.resolve(process.cwd(), 'data', 'trading', 'trades.db');
  if (fs.existsSync(hotFilename)) {
    const destination = path.join(backupRoot, 'trades.db');
    copyBackup(hotFilename, destination);
    result.backups.push(destination);
  }
  for (const filePath of plan.archiveFiles) {
    const destination = path.join(backupRoot, 'live-trades-archive', path.basename(filePath));
    copyBackup(filePath, destination);
    result.backups.push(destination);
  }

  for (const trade of plan.hotEligible) {
    result.hotUpdated += Number(await tradesDb.update(
      { _id: trade._id, accountKey: { $exists: false } },
      { $set: plan.accountFields },
      {}
    )) || 0;
  }

  for (const filePath of plan.archiveFiles) {
    const rows = liveTradeArchiveService.readJsonl(filePath);
    let changed = 0;
    const updated = rows.map((record) => {
      if (!isMissingAccountIdentity(record)) return record;
      changed += 1;
      return { ...record, ...plan.accountFields };
    });
    if (changed > 0) liveTradeArchiveService.writeJsonl(filePath, updated);
    result.archiveUpdated += changed;
  }

  const remainingHot = (await tradesDb.find({})).filter(isMissingAccountIdentity).length;
  const remainingArchive = plan.archiveFiles.reduce((sum, filePath) => (
    sum + liveTradeArchiveService.readJsonl(filePath).filter(isMissingAccountIdentity).length
  ), 0);
  result.verification = {
    remainingHot,
    remainingArchive,
    passed: remainingHot === 0 && remainingArchive === 0,
  };
  if (!result.verification.passed) {
    throw new Error(`Account-history backfill verification failed: ${JSON.stringify(result.verification)}`);
  }
  return result;
}

async function main() {
  const args = parseArgs();
  const plan = await buildPlan({ server: args.server, broker: args.broker });
  const result = await executePlan(plan, { confirm: args.confirm });
  console.log(JSON.stringify(result, null, 2));
  if (result.dryRun) {
    console.log(`Dry run only. Re-run with --confirm=${CONFIRM_TOKEN} after reviewing the counts.`);
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = {
  CONFIRM_TOKEN,
  buildPlan,
  executePlan,
  isMissingAccountIdentity,
  maskLogin,
  parseArgs,
  selectLegacyIdentity,
};
