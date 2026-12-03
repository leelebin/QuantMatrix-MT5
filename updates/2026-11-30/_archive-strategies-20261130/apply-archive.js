#!/usr/bin/env node
// QuantMatrix: archive the 37 SymbolCustom configs that failed the 2026-11-30 re-verification.
// Usage: node _archive-strategies-20261130/apply-archive.js apply|restore
// apply  : check files are unchanged, back up, update 16 files, move 77 logic/script/test files into
//          archive/strategies-20261130/, and move the 37 config records out of symbol_customs.db into
//          data/trading/symbol_customs.archived-20261130.db. US30 and the other 3 kept configs are not touched.
// restore: undo all of the above from _archive-strategies-20261130/backup.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const HERE = __dirname;
const ROOT = path.resolve(HERE, '..', '..', '..'); // package lives in updates/2026-11-30/
const BACKUP = path.join(HERE, 'backup');
const manifest = JSON.parse(fs.readFileSync(path.join(HERE, 'manifest.json'), 'utf8'));
const SC_DB = path.join(ROOT, 'data', 'trading', 'symbol_customs.db');
const SC_ARCHIVE_DB = path.join(ROOT, 'data', 'trading', 'symbol_customs.archived-20261130.db');
const PAPER_POSITIONS_DB = path.join(ROOT, 'data', 'trading', 'paper_positions.db');
const LIVE_POSITIONS_DB = path.join(ROOT, 'data', 'trading', 'positions.db');

const abs = (p) => path.join(ROOT, ...p.split('/'));
const sha1 = (file) => crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex');
const ensureDir = (file) => fs.mkdirSync(path.dirname(file), { recursive: true });
const copy = (from, to) => { ensureDir(to); fs.copyFileSync(from, to); };
const move = (from, to) => { ensureDir(to); fs.renameSync(from, to); };

function readNedb(file) {
  const meta = [];
  const docs = new Map();
  if (!fs.existsSync(file)) return { meta, docs };
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue;
    let doc;
    try { doc = JSON.parse(line); } catch (_) { continue; }
    if (!doc || !doc._id) { meta.push(line); continue; }
    if (doc.$$deleted) docs.delete(doc._id);
    else docs.set(doc._id, doc);
  }
  return { meta, docs };
}

function openPositionsFor(names) {
  const hits = [];
  for (const [label, file] of [['live', LIVE_POSITIONS_DB], ['paper', PAPER_POSITIONS_DB]]) {
    for (const doc of readNedb(file).docs.values()) {
      const name = doc.symbolCustomName || doc.strategy;
      if (names.has(name)) hits.push(label + ' ' + doc.symbol + ' ' + name + ' ' + (doc.type || doc.side || ''));
    }
  }
  return hits;
}

function apply() {
  const problems = [];
  for (const item of manifest.modify) {
    if (!fs.existsSync(abs(item.path))) problems.push('missing: ' + item.path);
    else if (sha1(abs(item.path)) !== item.sha1) problems.push('changed since the package was made: ' + item.path);
  }
  for (const item of manifest.move) {
    if (!fs.existsSync(abs(item.from))) problems.push('missing: ' + item.from);
    else if (sha1(abs(item.from)) !== item.sha1) problems.push('changed since the package was made: ' + item.from);
    if (fs.existsSync(abs(item.to))) problems.push('already exists: ' + item.to);
  }
  if (!fs.existsSync(SC_DB)) problems.push('missing: data/trading/symbol_customs.db');
  if (fs.existsSync(SC_ARCHIVE_DB)) problems.push('already exists: data/trading/symbol_customs.archived-20261130.db');
  if (fs.existsSync(BACKUP)) problems.push('a backup already exists in ' + BACKUP + ' (run restore first)');
  if (problems.length) {
    console.error('Stopped, nothing was changed:\n  ' + problems.join('\n  '));
    process.exit(2);
  }

  const archiveNames = new Set(manifest.archiveConfigs);
  const keepNames = new Set(manifest.keepConfigs);
  const { meta, docs } = readNedb(SC_DB);
  const archived = [...docs.values()].filter((d) => archiveNames.has(d.symbolCustomName));
  const kept = [...docs.values()].filter((d) => !archiveNames.has(d.symbolCustomName));
  const foundNames = new Set(archived.map((d) => d.symbolCustomName));
  const notFound = manifest.archiveConfigs.filter((n) => !foundNames.has(n));
  const keptKeep = kept.filter((d) => keepNames.has(d.symbolCustomName)).map((d) => d.symbolCustomName);

  console.log('[a] Backing up files and symbol_customs.db to ' + BACKUP);
  for (const item of manifest.modify) copy(abs(item.path), path.join(BACKUP, ...item.path.split('/')));
  copy(SC_DB, path.join(BACKUP, 'data', 'trading', 'symbol_customs.db'));

  console.log('[b] Updating ' + manifest.modify.length + ' files (registry, default configs, safety audit, tests)');
  for (const item of manifest.modify) copy(path.join(HERE, 'payload', ...item.path.split('/')), abs(item.path));

  console.log('[c] Moving ' + manifest.move.length + ' logic/script/test files into archive/strategies-20261130/');
  for (const item of manifest.move) move(abs(item.from), abs(item.to));

  console.log('[d] Moving ' + archived.length + ' config records out of symbol_customs.db');
  fs.writeFileSync(SC_ARCHIVE_DB, archived.map((d) => JSON.stringify(d)).join('\n') + '\n');
  fs.writeFileSync(SC_DB, [...meta, ...kept.map((d) => JSON.stringify(d))].join('\n') + '\n');
  console.log('    kept in symbol_customs.db: ' + kept.map((d) => d.symbolCustomName + ' (' + (d.runMode || '?') + ')').join(', '));
  if (notFound.length) console.log('    not found (already gone): ' + notFound.join(', '));
  if (keptKeep.length !== keepNames.size) console.log('    WARNING: expected kept configs missing: ' + [...keepNames].filter((n) => !keptKeep.includes(n)).join(', '));

  const open = openPositionsFor(archiveNames);
  if (open.length) {
    console.log('[e] Note: open positions from archived configs are left as they are and close on their own SL/TP:');
    open.forEach((line) => console.log('    ' + line));
  }
  console.log('Archive applied.');
}

function restore() {
  if (!fs.existsSync(BACKUP)) { console.error('No backup found in ' + BACKUP); process.exit(2); }
  for (const item of manifest.move) if (fs.existsSync(abs(item.to)) && !fs.existsSync(abs(item.from))) move(abs(item.to), abs(item.from));
  for (const item of manifest.modify) {
    const saved = path.join(BACKUP, ...item.path.split('/'));
    if (fs.existsSync(saved)) copy(saved, abs(item.path));
  }
  const savedDb = path.join(BACKUP, 'data', 'trading', 'symbol_customs.db');
  if (fs.existsSync(savedDb)) {
    // Keep any changes made to the kept configs after the archive (e.g. US30 run mode); add the archived records back.
    const current = readNedb(SC_DB);
    const archived = readNedb(SC_ARCHIVE_DB).docs;
    const lines = [...current.meta, ...[...current.docs.values(), ...[...archived.values()].filter((d) => !current.docs.has(d._id))]
      .map((d) => JSON.stringify(d))];
    fs.writeFileSync(SC_DB, lines.join('\n') + '\n');
    if (fs.existsSync(SC_ARCHIVE_DB)) fs.renameSync(SC_ARCHIVE_DB, SC_ARCHIVE_DB + '.restored-' + Date.now());
  }
  fs.renameSync(BACKUP, BACKUP + '-restored-' + Date.now());
  console.log('Restored the files and config records from before the archive.');
}

if (process.argv[2] === 'apply') apply();
else if (process.argv[2] === 'restore') restore();
else { console.error('Usage: node apply-archive.js apply|restore'); process.exit(1); }
