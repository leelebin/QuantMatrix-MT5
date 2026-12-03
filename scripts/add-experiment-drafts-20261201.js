#!/usr/bin/env node
'use strict';

// Adds the 13 experiment drafts from research round 3 (2026-12-01) to the SymbolCustom
// database with runMode=off. Existing records are left untouched. Nothing trades.
//   node scripts/add-experiment-drafts-20261201.js                      (dry run)
//   node scripts/add-experiment-drafts-20261201.js --apply --confirm=ADD_EXPERIMENT_DRAFTS
// Run with the QuantMatrix server stopped. Undo: delete the drafts in the SymbolCustom
// page, or restore the printed symbol_customs.db backup.
const fs = require('fs');
const path = require('path');
const http = require('http');

const CONFIRM_TOKEN = 'ADD_EXPERIMENT_DRAFTS';
const TARGET_LOGICS = new Set(['RSI2_REVERSION_BOTH_V1', 'INDEX_OPEN_DRIVE_V1', 'MONDAY_GAP_FADE_V1', 'SQUEEZE_BREAKOUT_D1_V1']);

function parseArgs(argv) {
  const args = {};
  for (const item of argv) {
    if (!item.startsWith('--')) continue;
    const [key, ...rest] = item.slice(2).split('=');
    args[key] = rest.length > 0 ? rest.join('=') : true;
  }
  return args;
}

function checkServerHealth(port) {
  return new Promise((resolve) => {
    const req = http.get({ hostname: '127.0.0.1', port, path: '/api/health', timeout: 1500 }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode >= 200 && res.statusCode < 500));
    });
    req.on('timeout', () => { req.destroy(); resolve(false); });
    req.on('error', () => resolve(false));
  });
}

function targetDrafts() {
  const { getDefaultSymbolCustomDrafts } = require('../src/config/defaultSymbolCustoms');
  return getDefaultSymbolCustomDrafts().filter((draft) => TARGET_LOGICS.has(draft.logicName));
}

async function main(argv = process.argv.slice(2)) {
  try { require('dotenv').config(); } catch (_) { /* optional */ }
  const args = parseArgs(argv);
  const apply = args.apply === true;
  const drafts = targetDrafts();
  console.log(`Experiment drafts (${drafts.length}), all runMode=off:`);
  drafts.forEach((d) => console.log(`  ${d.symbolCustomName}  ${d.timeframes.entryTimeframe}`));
  if (!apply) {
    console.log(`\nDry run only. Add --apply --confirm=${CONFIRM_TOKEN} with the server stopped.`);
    return 0;
  }
  if (args.confirm !== CONFIRM_TOKEN) throw new Error(`Refusing to apply without --confirm=${CONFIRM_TOKEN}`);
  if (await checkServerHealth(args.port || process.env.PORT || 5000)) {
    throw new Error('QuantMatrix server is running. Stop it first, then run this script again.');
  }
  const dbPath = path.resolve(process.cwd(), 'data', 'trading', 'symbol_customs.db');
  if (fs.existsSync(dbPath)) {
    const backup = `${dbPath}.bak-${new Date().toISOString().replace(/[:.]/g, '-')}-experiment-drafts`;
    fs.copyFileSync(dbPath, backup);
    console.log(`Backup: ${backup}`);
  }
  const SymbolCustom = require('../src/models/SymbolCustom');
  let created = 0;
  for (const draft of drafts) {
    const existing = await SymbolCustom.findByName(draft.symbol, draft.symbolCustomName);
    if (existing) {
      console.log(`  exists, unchanged: ${draft.symbolCustomName}`);
      continue;
    }
    const record = await SymbolCustom.create({ ...draft, runMode: 'off' });
    created += 1;
    console.log(`  created ${record.symbolCustomName} runMode=${record.runMode}`);
  }
  console.log(`\nDone. ${created} created.`);
  return 0;
}

if (require.main === module) {
  main().then((code) => process.exit(code)).catch((error) => {
    console.error(`ERROR: ${error.message}`);
    process.exit(1);
  });
}

module.exports = { main, targetDrafts };
