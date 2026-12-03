#!/usr/bin/env node
'use strict';

// Creates (if missing) and switches to paper the five research-2026-11-30 configs:
//   XAUUSD / XAGUSD  METALS_SQUEEZE_BREAKOUT_V1  (H1)
//   US30 / NAS100 / SPX500  INDEX_RSI2_PULLBACK_V1  (D1)
// Each: runMode=paper, status=paper_testing, parameters.enabled=true, 0.5% risk.
// Nothing is sent to a broker. Run with the QuantMatrix server stopped:
//   node scripts/activate-bd-paper-20261130.js                       (dry run)
//   node scripts/activate-bd-paper-20261130.js --apply --confirm=ACTIVATE_BD_PAPER
// Undo: set the five configs to off in the SymbolCustom page, or restore the
// printed symbol_customs.db backup.
const fs = require('fs');
const path = require('path');
const http = require('http');

const CONFIRM_TOKEN = 'ACTIVATE_BD_PAPER';
const TARGET_LOGICS = new Set(['METALS_SQUEEZE_BREAKOUT_V1', 'INDEX_RSI2_PULLBACK_V1']);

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
  console.log(`Configs to run on paper (${drafts.length}):`);
  drafts.forEach((d) => console.log(`  ${d.symbolCustomName}  ${d.timeframes.entryTimeframe}  risk ${d.riskConfig.maxRiskPerTradePct}%`));
  if (!apply) {
    console.log('\nDry run only. Add --apply --confirm=ACTIVATE_BD_PAPER with the server stopped.');
    return 0;
  }
  if (args.confirm !== CONFIRM_TOKEN) throw new Error(`Refusing to apply without --confirm=${CONFIRM_TOKEN}`);
  if (await checkServerHealth(args.port || process.env.PORT || 5000)) {
    throw new Error('QuantMatrix server is running. Stop it first, then run this script again.');
  }
  const dbPath = path.resolve(process.cwd(), 'data', 'trading', 'symbol_customs.db');
  if (fs.existsSync(dbPath)) {
    const backup = `${dbPath}.bak-${new Date().toISOString().replace(/[:.]/g, '-')}`;
    fs.copyFileSync(dbPath, backup);
    console.log(`Backup: ${backup}`);
  }
  const SymbolCustom = require('../src/models/SymbolCustom');
  for (const draft of drafts) {
    let record = await SymbolCustom.findByName(draft.symbol, draft.symbolCustomName);
    if (!record) {
      record = await SymbolCustom.create(draft);
      console.log(`  created ${draft.symbolCustomName}`);
    }
    const updated = await SymbolCustom.update(record._id, {
      status: 'paper_testing',
      runMode: 'paper',
      parameters: { ...(record.parameters || {}), enabled: true },
      riskConfig: { ...(record.riskConfig || {}), maxRiskPerTradePct: 0.5 },
    });
    console.log(`  ${updated.symbolCustomName}: runMode=${updated.runMode} status=${updated.status}`);
  }
  console.log('\nDone.');
  return 0;
}

if (require.main === module) {
  main().then((code) => process.exit(code)).catch((error) => {
    console.error(`ERROR: ${error.message}`);
    process.exit(1);
  });
}

module.exports = { main, targetDrafts };
