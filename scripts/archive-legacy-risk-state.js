#!/usr/bin/env node
'use strict';

// Operator review step for RISK_STATE_LEGACY_REVIEW_REQUIRED.
//
// riskManager rejects every entry of a scope while data/config/risk_state.db
// still holds the old scope-only row (_id "live" or "paper"). Those rows are
// never imported into account-bound state; they only block. This script keeps
// their content but moves them to an archive _id, so the block clears.
//
// Default is a dry run. Apply only with the QuantMatrix server stopped:
//   node scripts/archive-legacy-risk-state.js
//   node scripts/archive-legacy-risk-state.js --apply --confirm=ARCHIVE_LEGACY_RISK_STATE
// Options: --scopes=live,paper  --dbPath=<path>  --port=5000  --allowRunningService
const fs = require('fs');
const path = require('path');
const http = require('http');
const Datastore = require('nedb-promises');

const CONFIRM_TOKEN = 'ARCHIVE_LEGACY_RISK_STATE';
const LEGACY_SCOPES = Object.freeze(['live', 'paper']);

function parseArgs(argv) {
  const args = {};
  for (const item of argv) {
    if (!item.startsWith('--')) continue;
    const [key, ...rest] = item.slice(2).split('=');
    args[key] = rest.length > 0 ? rest.join('=') : true;
  }
  return args;
}

function timestampForFile(date = new Date()) {
  return date.toISOString().replace(/[:.]/g, '-');
}

function defaultDbPath() {
  return path.resolve(process.cwd(), 'data', 'config', 'risk_state.db');
}

function checkServerHealth({ port = process.env.PORT || 5000, timeoutMs = 1500 } = {}) {
  return new Promise((resolve) => {
    const req = http.get({ hostname: '127.0.0.1', port, path: '/api/health', timeout: timeoutMs }, (res) => {
      res.resume();
      res.on('end', () => resolve({ running: res.statusCode >= 200 && res.statusCode < 500, statusCode: res.statusCode }));
    });
    req.on('timeout', () => { req.destroy(); resolve({ running: false, reason: 'timeout' }); });
    req.on('error', (error) => resolve({ running: false, reason: error.code || error.message }));
  });
}

function parseScopes(raw) {
  if (raw == null || raw === true || raw === '') return [...LEGACY_SCOPES];
  const scopes = String(raw).split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (!scopes.length || scopes.some((s) => !LEGACY_SCOPES.includes(s))) {
    throw new Error(`--scopes must be a comma list of ${LEGACY_SCOPES.join(', ')}`);
  }
  return [...new Set(scopes)];
}

// Core step, exported for tests. `store` is a nedb-promises datastore.
async function archiveLegacyRows({ store, scopes = LEGACY_SCOPES, apply = false, now = new Date() }) {
  const stamp = timestampForFile(now);
  const rows = await store.find({ _id: { $in: scopes } });
  const plan = rows.map((row) => ({ fromId: row._id, toId: `legacy-archive:${row._id}:${stamp}`,
    peakBalance: row.peakBalance ?? null, peakEquity: row.peakEquity ?? null,
    dailyLossDays: row.dailyLossTracker ? Object.keys(row.dailyLossTracker).length : 0 }));
  if (!apply) return { applied: false, plan };

  for (const row of rows) {
    const archived = { ...row, _id: `legacy-archive:${row._id}:${stamp}`, archivedFromId: row._id,
      archivedAt: now, archiveReason: 'OPERATOR_REVIEWED_LEGACY_SCOPE_RISK_STATE' };
    await store.insert(archived);
    const removed = await store.remove({ _id: row._id }, {});
    if (removed !== 1) throw new Error(`Legacy row ${row._id} was not removed (removed=${removed})`);
  }
  const remaining = await store.find({ _id: { $in: scopes } });
  if (remaining.length) throw new Error(`Legacy rows still present: ${remaining.map((r) => r._id).join(', ')}`);
  return { applied: true, plan };
}

async function main(argv = process.argv.slice(2)) {
  try { require('dotenv').config(); } catch (_) { /* optional */ }
  const args = parseArgs(argv);
  const apply = args.apply === true || args.apply === 'true';
  const dbPath = args.dbPath ? path.resolve(process.cwd(), args.dbPath) : defaultDbPath();
  const scopes = parseScopes(args.scopes);

  if (!fs.existsSync(dbPath)) throw new Error(`risk_state.db not found: ${dbPath}`);
  if (apply && args.confirm !== CONFIRM_TOKEN) throw new Error(`Refusing to apply without --confirm=${CONFIRM_TOKEN}`);
  if (apply && args.allowRunningService !== true) {
    const health = await checkServerHealth({ port: args.port || process.env.PORT || 5000 });
    if (health.running) throw new Error('QuantMatrix server is running. Stop it first, then run this script again.');
  }

  let backupPath = null;
  if (apply) {
    backupPath = `${dbPath}.bak-${timestampForFile()}`;
    fs.copyFileSync(dbPath, backupPath);
  }

  // NeDB rewrites a datafile when it loads it, so a dry run reads a temporary
  // copy and risk_state.db itself is never touched.
  const readPath = apply ? dbPath : `${dbPath}.dryrun-${process.pid}-${Date.now()}`;
  if (!apply) fs.copyFileSync(dbPath, readPath);
  const store = Datastore.create({ filename: readPath, autoload: false });
  try {
    await store.load();
  } finally {
    if (!apply) fs.rmSync(readPath, { force: true });
  }
  const result = await archiveLegacyRows({ store, scopes, apply });
  // Rewrite the file so the removed rows are not left as append-only history.
  if (apply && typeof store.__original?.compactDatafileAsync === 'function') await store.__original.compactDatafileAsync();

  console.log(JSON.stringify({ dbPath, backupPath, scopes, ...result }, null, 2));
  if (!result.plan.length) console.log('[LegacyRiskState] No legacy scope-only rows found. Nothing to do.');
  else if (!apply) console.log(`[LegacyRiskState] Dry run. Re-run with --apply --confirm=${CONFIRM_TOKEN} while the server is stopped.`);
  else console.log('[LegacyRiskState] Archived. Start the server again; RISK_STATE_LEGACY_REVIEW_REQUIRED should no longer appear.');
  return result;
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`[LegacyRiskState] ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = { CONFIRM_TOKEN, archiveLegacyRows, main, parseArgs, parseScopes };
