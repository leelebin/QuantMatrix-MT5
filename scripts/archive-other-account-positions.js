#!/usr/bin/env node
'use strict';

// Operator review step after switching the live MT5 account.
//
// positionMonitor compares every row of data/trading/positions.db with the
// broker inventory of the account that is connected now. A row opened on a
// previous account is never in that inventory, so it is marked
// UNMATCHED_BROKER_POSITION_QUARANTINED, stays on the dashboard as an open
// position, and tradeExecutor then refuses every new live order (fail closed).
//
// This script moves live position rows that belong to another account out of
// positions.db into data/trading/positions_other_account_archive.db. Nothing is
// sent to any broker. trades.db is left unchanged.
//
// Default is a dry run. Apply only with the QuantMatrix server stopped:
//   node scripts/archive-other-account-positions.js --keepLogin=44938841
//   node scripts/archive-other-account-positions.js --keepLogin=44938841 --apply --confirm=ARCHIVE_OTHER_ACCOUNT_POSITIONS
// Options: --keepServer=<server>  --dbPath=<positions.db>  --archivePath=<archive.db>  --port=5000  --allowRunningService
const fs = require('fs');
const path = require('path');
const http = require('http');
const Datastore = require('nedb-promises');

const CONFIRM_TOKEN = 'ARCHIVE_OTHER_ACCOUNT_POSITIONS';
const ARCHIVE_REASON = 'OPERATOR_ARCHIVED_OTHER_ACCOUNT_POSITION';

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

const text = (value) => (value == null ? '' : String(value).trim());

// A row belongs to another account only when it carries its own account login
// and that login (or the server, when given) differs from the one to keep.
// Rows without account identity are reported but never moved.
function classifyRow(row, { keepLogin, keepServer }) {
  const login = text(row.accountLogin);
  const server = text(row.accountServer).toLowerCase();
  if (!login) return 'unknown_account';
  if (login !== keepLogin) return 'other_account';
  if (keepServer && server && server !== keepServer) return 'other_account';
  return 'keep';
}

function describe(row) {
  const opened = row.openedAt instanceof Date ? row.openedAt.toISOString() : row.openedAt ?? null;
  return { id: row._id, symbol: row.symbol ?? null, type: row.type ?? null, lotSize: row.lotSize ?? null,
    status: row.status ?? null, accountLogin: row.accountLogin ?? null, accountServer: row.accountServer ?? null,
    mt5PositionId: row.mt5PositionId ?? null, openedAt: opened };
}

// Core step, exported for tests. Both stores are nedb-promises datastores.
async function archiveOtherAccountPositions({ store, archiveStore, keepLogin, keepServer = '', apply = false,
  now = new Date() }) {
  const keep = { keepLogin: text(keepLogin), keepServer: text(keepServer).toLowerCase() };
  if (!keep.keepLogin) throw new Error('--keepLogin is required (the MT5 login of the live account you use now)');
  const rows = await store.find({});
  const move = rows.filter((row) => classifyRow(row, keep) === 'other_account');
  const unknown = rows.filter((row) => classifyRow(row, keep) === 'unknown_account');
  const result = { applied: false, keepLogin: keep.keepLogin, keepServer: keep.keepServer || null,
    plan: move.map(describe), leftWithoutAccount: unknown.map(describe), kept: rows.length - move.length - unknown.length };
  if (!apply || move.length === 0) return result;
  if (!archiveStore) throw new Error('Archive store is required to apply');

  for (const row of move) {
    const { _id: originalId, ...content } = row;
    await archiveStore.insert({ ...content, archivedFromId: originalId, archivedAt: now,
      archiveReason: ARCHIVE_REASON, archivedKeepLogin: keep.keepLogin });
    const removed = await store.remove({ _id: originalId }, {});
    if (removed !== 1) throw new Error(`Position ${originalId} was not removed (removed=${removed})`);
  }
  const remaining = await store.find({ _id: { $in: move.map((row) => row._id) } });
  if (remaining.length) throw new Error(`Positions still present: ${remaining.map((r) => r._id).join(', ')}`);
  return { ...result, applied: true };
}

async function compact(store) {
  if (typeof store.__original?.compactDatafileAsync === 'function') await store.__original.compactDatafileAsync();
}

async function main(argv = process.argv.slice(2)) {
  try { require('dotenv').config(); } catch (_) { /* optional */ }
  const args = parseArgs(argv);
  const apply = args.apply === true || args.apply === 'true';
  const dbPath = path.resolve(process.cwd(), args.dbPath || path.join('data', 'trading', 'positions.db'));
  const archivePath = path.resolve(process.cwd(),
    args.archivePath || path.join(path.dirname(dbPath), 'positions_other_account_archive.db'));
  const keepLogin = args.keepLogin === true ? '' : args.keepLogin;
  const keepServer = args.keepServer === true ? '' : args.keepServer;

  if (!text(keepLogin)) throw new Error('--keepLogin=<MT5 login of the live account you use now> is required');
  if (!fs.existsSync(dbPath)) throw new Error(`positions.db not found: ${dbPath}`);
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
  // copy and positions.db itself is never touched.
  const readPath = apply ? dbPath : `${dbPath}.dryrun-${process.pid}-${Date.now()}`;
  if (!apply) fs.copyFileSync(dbPath, readPath);
  const store = Datastore.create({ filename: readPath, autoload: false });
  try {
    await store.load();
  } finally {
    if (!apply) fs.rmSync(readPath, { force: true });
  }
  let archiveStore = null;
  if (apply) {
    archiveStore = Datastore.create({ filename: archivePath, autoload: false });
    await archiveStore.load();
  }
  const result = await archiveOtherAccountPositions({ store, archiveStore, keepLogin, keepServer, apply });
  if (result.applied) {
    await compact(archiveStore);
    // Rewrite positions.db so the moved rows are not left as append-only history.
    await compact(store);
  }

  console.log(JSON.stringify({ dbPath, archivePath: result.applied ? archivePath : null, backupPath, ...result }, null, 2));
  if (!result.plan.length) console.log('[OtherAccountPositions] No positions from another account. Nothing to do.');
  else if (!apply) console.log(`[OtherAccountPositions] Dry run. Re-run with --apply --confirm=${CONFIRM_TOKEN} while the server is stopped.`);
  else console.log('[OtherAccountPositions] Archived. Start the server again; these rows no longer count as open live positions.');
  return result;
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`[OtherAccountPositions] ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = { CONFIRM_TOKEN, ARCHIVE_REASON, archiveOtherAccountPositions, classifyRow, main, parseArgs };
