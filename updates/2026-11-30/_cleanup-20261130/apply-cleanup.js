#!/usr/bin/env node
// QuantMatrix legacy cleanup (2026-11-30).
// Usage: node _cleanup-20261130/apply-cleanup.js apply|restore
// apply   : verify files are unchanged, back up every touched file, copy payload, delete legacy files,
//           switch the legacy Momentum GBPUSD live flag off.
// restore : put every backed-up file back and remove the files this cleanup added.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const HERE = __dirname;
const ROOT = path.resolve(HERE, '..', '..', '..'); // package lives in updates/2026-11-30/
const manifest = JSON.parse(fs.readFileSync(path.join(HERE, 'manifest.json'), 'utf8'));
const BACKUP = path.join(HERE, 'backup');
const mode = process.argv[2];

const abs = (p) => path.join(ROOT, ...p.split('/'));
const sha1 = (file) => crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex');
const ensureDir = (file) => fs.mkdirSync(path.dirname(file), { recursive: true });
const copy = (from, to) => { ensureDir(to); fs.copyFileSync(from, to); };

function flipLegacyGbpusdFlag() {
  const db = path.join(ROOT, 'data', 'config', 'strategyInstances.db');
  if (!fs.existsSync(db)) { console.log('  strategyInstances.db not found, nothing to switch off.'); return; }
  copy(db, path.join(BACKUP, 'data', 'config', 'strategyInstances.db'));
  const lines = fs.readFileSync(db, 'utf8').split(/\r?\n/);
  let changed = 0;
  const out = lines.map((line) => {
    if (!line.trim()) return line;
    let doc;
    try { doc = JSON.parse(line); } catch (_) { return line; }
    const strategy = String(doc.strategyName || doc.strategy || doc.strategyType || '').toLowerCase();
    const symbol = String(doc.symbol || '').toUpperCase();
    const isTarget = doc.name === 'Momentum GBPUSD' || (strategy === 'momentum' && symbol === 'GBPUSD');
    if (isTarget && doc.liveEnabled === true) { doc.liveEnabled = false; changed += 1; return JSON.stringify(doc); }
    return line;
  });
  fs.writeFileSync(db, out.join('\n'));
  console.log('  Momentum GBPUSD live flag switched off in ' + changed + ' record(s). (The old engine is removed anyway.)');
}

function reportNas100() {
  const db = path.join(ROOT, 'data', 'trading', 'symbol_customs.db');
  if (!fs.existsSync(db)) return;
  const latest = new Map();
  for (const line of fs.readFileSync(db, 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    try { const d = JSON.parse(line); if (d && d._id) latest.set(d._id, d); } catch (_) { /* skip */ }
  }
  for (const d of latest.values()) {
    if (d.$$deleted) continue;
    const name = String(d.symbolCustomName || d.name || '');
    if (!name.includes('NAS100_INDEX_OPENING_RANGE_MOMENTUM_V2')) continue;
    const live = d.runMode ? d.runMode === 'live' : d.liveEnabled === true;
    console.log('  ' + name + ': ' + (live ? 'LIVE IS STILL ON - run apply-run-mode-and-logs.bat first' : 'live is off'));
  }
}

function apply() {
  const problems = [];
  for (const item of [...manifest.modify, ...manifest.delete]) {
    const file = abs(item.path);
    if (!fs.existsSync(file)) { if (manifest.delete.includes(item)) continue; problems.push('missing: ' + item.path); continue; }
    if (sha1(file) !== item.sha1) problems.push('changed since the patch was made: ' + item.path);
  }
  for (const item of manifest.add) if (fs.existsSync(abs(item.path))) problems.push('already exists: ' + item.path);
  if (problems.length) {
    console.error('Stopped, nothing was changed:\n  ' + problems.join('\n  '));
    process.exit(2);
  }
  if (fs.existsSync(BACKUP)) { console.error('A backup already exists in ' + BACKUP + '. Run restore first or remove it.'); process.exit(2); }

  console.log('[a] Backing up ' + (manifest.modify.length + manifest.delete.length) + ' files to ' + BACKUP);
  for (const item of [...manifest.modify, ...manifest.delete]) {
    if (fs.existsSync(abs(item.path))) copy(abs(item.path), path.join(BACKUP, ...item.path.split('/')));
  }
  console.log('[b] Writing ' + (manifest.modify.length + manifest.add.length) + ' updated files');
  for (const item of [...manifest.modify, ...manifest.add]) copy(path.join(HERE, 'payload', ...item.path.split('/')), abs(item.path));
  console.log('[c] Removing ' + manifest.delete.length + ' legacy files (copies are in the backup)');
  for (const item of manifest.delete) if (fs.existsSync(abs(item.path))) fs.unlinkSync(abs(item.path));
  for (const dir of ['src/strategies', 'src/workers']) { try { fs.rmdirSync(abs(dir)); } catch (_) { /* not empty or gone */ } }
  console.log('[d] Live switches');
  flipLegacyGbpusdFlag();
  reportNas100();
  console.log('Cleanup applied.');
}

function restore() {
  if (!fs.existsSync(BACKUP)) { console.error('No backup found in ' + BACKUP); process.exit(2); }
  for (const item of [...manifest.modify, ...manifest.delete]) {
    const saved = path.join(BACKUP, ...item.path.split('/'));
    if (fs.existsSync(saved)) copy(saved, abs(item.path));
  }
  for (const item of manifest.add) if (fs.existsSync(abs(item.path))) fs.unlinkSync(abs(item.path));
  // strategyInstances.db is NOT restored on purpose: Momentum GBPUSD stays live=false even if the old engine comes back.
  fs.renameSync(BACKUP, BACKUP + '-restored-' + Date.now());
  console.log('Restored the files from before the cleanup.');
}

if (mode === 'apply') apply();
else if (mode === 'restore') restore();
else { console.error('Usage: node apply-cleanup.js apply|restore'); process.exit(1); }
