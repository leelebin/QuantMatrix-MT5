#!/usr/bin/env node
'use strict';

// One record only: US30_PROBABILITY_RANGE_SCALPER_V1 (_id KksPDnAKvGH5H0Dr)
//   runMode live -> paper (legacy flags mirrored, as scripts/migrate-symbol-custom-run-mode.js does)
//   parameters.spreadPointSize 0.01 -> 0.1 (Elev8 US30 point, verified 2026-11-30)
// No other record is touched. Nothing is sent to a broker.
// Default is a dry run on a copy. Apply only with the QuantMatrix server stopped:
//   node scripts/set-us30-scalper-paper-20261130.js --apply --confirm=US30_SCALPER_TO_PAPER
const fs = require('fs');
const path = require('path');
const http = require('http');
const Datastore = require('nedb-promises');
const { legacyFlagsForRunMode, getRunMode } = require('../src/services/symbolCustomRunMode');

const ID = 'KksPDnAKvGH5H0Dr';
const NAME = 'US30_PROBABILITY_RANGE_SCALPER_V1';
const CONFIRM = 'US30_SCALPER_TO_PAPER';

function serverRunning(port = process.env.PORT || 5000) {
  return new Promise((resolve) => {
    const req = http.get({ hostname: '127.0.0.1', port, path: '/api/health', timeout: 1500 }, (res) => { res.resume(); resolve(true); });
    req.on('timeout', () => { req.destroy(); resolve(false); });
    req.on('error', () => resolve(false));
  });
}

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  if (apply && !args.includes(`--confirm=${CONFIRM}`)) throw new Error(`Refusing to apply without --confirm=${CONFIRM}`);
  if (apply && await serverRunning()) throw new Error('QuantMatrix server is still running. Close its window first, then run again.');
  const dbPath = path.resolve(__dirname, '..', 'data', 'trading', 'symbol_customs.db');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  let readPath = dbPath;
  if (apply) fs.copyFileSync(dbPath, `${dbPath}.bak-${stamp}-us30-to-paper`);
  else { readPath = `${dbPath}.dryrun-${process.pid}`; fs.copyFileSync(dbPath, readPath); }
  const store = Datastore.create({ filename: readPath, autoload: false });
  try {
    await store.load();
    const before = await store.findOne({ _id: ID });
    if (!before || before.symbolCustomName !== NAME) throw new Error(`${NAME} (${ID}) not found`);
    const others = (await store.find({ _id: { $ne: ID } })).length;
    const after = {
      runMode: 'paper', ...legacyFlagsForRunMode('paper'),
      parameters: { ...(before.parameters || {}), spreadPointSize: 0.1 },
      runModeMigratedAt: new Date(), updatedAt: new Date(),
    };
    await store.update({ _id: ID }, { $set: after });
    if (typeof store.__original?.compactDatafileAsync === 'function') await store.__original.compactDatafileAsync();
    const check = await store.findOne({ _id: ID });
    const othersAfter = (await store.find({ _id: { $ne: ID } })).length;
    const ok = getRunMode(check) === 'paper' && check.liveEnabled === false && check.parameters.spreadPointSize === 0.1 && others === othersAfter;
    console.log(JSON.stringify({ mode: apply ? 'APPLIED' : 'DRY RUN (copy only)', record: NAME,
      before: { runMode: getRunMode(before), liveEnabled: before.liveEnabled, spreadPointSize: before.parameters?.spreadPointSize },
      after: { runMode: getRunMode(check), liveEnabled: check.liveEnabled, paperEnabled: check.paperEnabled, spreadPointSize: check.parameters.spreadPointSize },
      otherRecordsUntouched: others === othersAfter, verified: ok }, null, 2));
    if (!ok) process.exitCode = 1;
  } finally {
    if (!apply) fs.rmSync(readPath, { force: true });
  }
}

main().catch((error) => { console.error(`[US30->paper] ${error.message}`); process.exitCode = 1; });
