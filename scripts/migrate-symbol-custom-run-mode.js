#!/usr/bin/env node
'use strict';

// One-time migration to the single SymbolCustom switch (runMode off/paper/live).
//
// Writes runMode on every config in data/trading/symbol_customs.db and makes
// the legacy booleans (paperEnabled, liveEnabled, allowLive, isPrimaryLive)
// mirror it. Records are kept; nothing is deleted. Nothing is sent to a broker.
//
// Default plan (agreed 2026-11-30): only the two candidates keep running.
//   US30_PROBABILITY_RANGE_SCALPER_V1 -> live
//   XAUUSD_EMA50_PULLBACK_TREND_V1    -> paper
//   every other config               -> off
// Override with --live=NAME1,NAME2 --paper=NAME3 (symbolCustomName values).
//
// Default is a dry run. Apply only with the QuantMatrix server stopped:
//   node scripts/migrate-symbol-custom-run-mode.js
//   node scripts/migrate-symbol-custom-run-mode.js --apply --confirm=MIGRATE_SYMBOL_CUSTOM_RUN_MODE
// Options: --dbPath=<symbol_customs.db>  --port=5000  --allowRunningService
const fs = require('fs');
const path = require('path');
const http = require('http');
const Datastore = require('nedb-promises');
const { legacyFlagsForRunMode, getRunMode, LIVE_READY_STATUSES } = require('../src/services/symbolCustomRunMode');

const CONFIRM_TOKEN = 'MIGRATE_SYMBOL_CUSTOM_RUN_MODE';
const DEFAULT_LIVE = Object.freeze(['US30_PROBABILITY_RANGE_SCALPER_V1']);
const DEFAULT_PAPER = Object.freeze(['XAUUSD_EMA50_PULLBACK_TREND_V1']);

function parseArgs(argv) {
  const args = {};
  for (const item of argv) {
    if (!item.startsWith('--')) continue;
    const [key, ...rest] = item.slice(2).split('=');
    args[key] = rest.length > 0 ? rest.join('=') : true;
  }
  return args;
}

function parseList(value, fallback) {
  if (value === undefined || value === true) return [...fallback];
  return String(value).split(',').map((item) => item.trim()).filter(Boolean);
}

function timestampForFile(date = new Date()) {
  return date.toISOString().replace(/[:.]/g, '-');
}

function checkServerHealth({ port = process.env.PORT || 5000, timeoutMs = 1500 } = {}) {
  return new Promise((resolve) => {
    const req = http.get({ hostname: '127.0.0.1', port, path: '/api/health', timeout: timeoutMs }, (res) => {
      res.resume();
      res.on('end', () => resolve({ running: res.statusCode >= 200 && res.statusCode < 500 }));
    });
    req.on('timeout', () => { req.destroy(); resolve({ running: false }); });
    req.on('error', () => resolve({ running: false }));
  });
}

function targetModeFor(record, { live, paper }) {
  const name = String(record.symbolCustomName || '').trim();
  if (live.includes(name)) return 'live';
  if (paper.includes(name)) return 'paper';
  return 'off';
}

// Core step, exported for tests. store is a nedb-promises datastore.
async function migrateRunMode({ store, live = DEFAULT_LIVE, paper = DEFAULT_PAPER, apply = false, now = new Date() }) {
  const rows = await store.find({});
  const plan = [];
  const warnings = [];
  const liveSymbols = new Map();

  for (const row of rows) {
    let target = targetModeFor(row, { live, paper });
    if (target === 'live' && !LIVE_READY_STATUSES.includes(String(row.status || ''))) {
      warnings.push(`${row.symbolCustomName}: status ${row.status || 'draft'} is not live-ready, set to paper instead of live`);
      target = 'paper';
    }
    if (target === 'live') {
      if (liveSymbols.has(row.symbol)) {
        warnings.push(`${row.symbolCustomName}: ${row.symbol} already has live config ${liveSymbols.get(row.symbol)}, set to paper`);
        target = 'paper';
      } else {
        liveSymbols.set(row.symbol, row.symbolCustomName);
      }
    }
    const before = getRunMode(row);
    const flags = legacyFlagsForRunMode(target);
    const changed = row.runMode !== target
      || Object.entries(flags).some(([key, value]) => row[key] !== value);
    plan.push({
      id: row._id,
      symbol: row.symbol,
      symbolCustomName: row.symbolCustomName,
      status: row.status || null,
      before,
      after: target,
      changed,
    });
  }

  const result = {
    applied: false,
    total: rows.length,
    changes: plan.filter((entry) => entry.changed).length,
    live: plan.filter((entry) => entry.after === 'live').map((entry) => entry.symbolCustomName),
    paper: plan.filter((entry) => entry.after === 'paper').map((entry) => entry.symbolCustomName),
    warnings,
    plan,
  };
  if (!apply) return result;

  for (const entry of plan) {
    if (!entry.changed) continue;
    await store.update(
      { _id: entry.id },
      { $set: { runMode: entry.after, ...legacyFlagsForRunMode(entry.after), runModeMigratedAt: now } }
    );
  }
  return { ...result, applied: true };
}

async function main(argv = process.argv.slice(2)) {
  try { require('dotenv').config(); } catch (_) { /* optional */ }
  const args = parseArgs(argv);
  const apply = args.apply === true || args.apply === 'true';
  const dbPath = path.resolve(process.cwd(), args.dbPath || path.join('data', 'trading', 'symbol_customs.db'));
  if (!fs.existsSync(dbPath)) throw new Error(`symbol_customs.db not found: ${dbPath}`);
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
  // NeDB rewrites a datafile when it loads it, so a dry run reads a copy.
  const readPath = apply ? dbPath : `${dbPath}.dryrun-${process.pid}-${Date.now()}`;
  if (!apply) fs.copyFileSync(dbPath, readPath);
  const store = Datastore.create({ filename: readPath, autoload: false });
  try {
    await store.load();
    const result = await migrateRunMode({
      store,
      live: parseList(args.live, DEFAULT_LIVE),
      paper: parseList(args.paper, DEFAULT_PAPER),
      apply,
    });
    if (result.applied && typeof store.__original?.compactDatafileAsync === 'function') {
      await store.__original.compactDatafileAsync();
    }
    const { plan, ...summary } = result;
    console.log(JSON.stringify({ dbPath, backupPath, ...summary,
      modeChanges: plan.filter((entry) => entry.before !== entry.after).map((entry) => `${entry.symbolCustomName}: ${entry.before} -> ${entry.after}`) }, null, 2));
    if (!apply) console.log(`[RunModeMigration] Dry run only. Re-run with --apply --confirm=${CONFIRM_TOKEN} while the server is stopped.`);
    return result;
  } finally {
    if (!apply) fs.rmSync(readPath, { force: true });
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`[RunModeMigration] ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = { migrateRunMode, main, CONFIRM_TOKEN, DEFAULT_LIVE, DEFAULT_PAPER };
