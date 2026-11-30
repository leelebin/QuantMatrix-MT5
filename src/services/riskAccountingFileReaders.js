'use strict';

// Explicit offline diagnostics only. Never import db.js, NeDB, archive runtime,
// environment configuration or a broker. Missing files are NOT empty stores.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { TextDecoder } = require('util');
const { ENUMERATION_VERSION } = require('./riskAccountingSourceInventory');
const FILES = Object.freeze({ liveLedgers: 'trades.db', paperLedgers: 'trade_log.db',
  partialClaims: 'position_close_claims.db', livePositions: 'positions.db',
  paperPositions: 'paper_positions.db', journals: 'risk_accounting_journal.db' });
const DEFAULT_LIMITS = Object.freeze({ maxBytes: 64 * 1024 * 1024, maxLineBytes: 8 * 1024 * 1024,
  maxLines: 1000000, maxRows: 100000, maxFiles: 1000 });
const fail = (code) => { throw Object.assign(new Error(code), { code }); };
const object = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const own = (x, key) => Object.prototype.hasOwnProperty.call(x, key);
const text = (x) => typeof x === 'string' && x.length > 0 && x.trim() === x;
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const hash = (x) => crypto.createHash('sha256').update(x).digest('hex');

function limitsFor(input) {
  if (!object(input) || Object.keys(input).some((key) => !own(DEFAULT_LIMITS, key))) fail('FILE_READER_LIMIT_INVALID');
  const limits = { ...DEFAULT_LIMITS, ...input };
  if (Object.values(limits).some((n) => !Number.isSafeInteger(n) || n < 1)) fail('FILE_READER_LIMIT_INVALID');
  return Object.freeze(limits);
}

// JSON.parse accepts duplicate keys and rounded integer identities. Do not let
// those silently replace evidence. All failures expose codes, never input text.
function parseLine(line, nedb) {
  // The installed NeDB Node loader's byline splitter treats these as physical
  // delimiters even inside a JSON string. Escaped forms remain ordinary data.
  if (nedb && /[\v\f\r\u0085\u2028\u2029]/.test(line)) fail('FILE_NEDB_LINE_SEPARATOR_UNSUPPORTED');
  let value;
  try { value = JSON.parse(line); } catch (_) { fail('FILE_JSON_INVALID'); }
  const stack = [];
  const tokens = /"(?:\\[\s\S]|[^"\\])*"|[{}\[\]]/g;
  let match;
  while ((match = tokens.exec(line))) {
    const token = match[0];
    if (token === '{' || token === '[') {
      stack.push(token === '{' ? new Set() : null);
      if (stack.length > 128) fail('FILE_JSON_DEPTH_EXCEEDED');
    } else if (token === '}' || token === ']') stack.pop();
    else if (line.slice(tokens.lastIndex).match(/^\s*:/)) {
      const key = JSON.parse(token);
      const keys = stack[stack.length - 1];
      if (!keys || keys.has(key)) fail('FILE_JSON_DUPLICATE_KEY');
      keys.add(key);
    }
  }
  const convert = (x) => {
    if (typeof x === 'number' && (!Number.isFinite(x) || Number.isInteger(x) && !Number.isSafeInteger(x))) {
      fail('FILE_JSON_NUMBER_UNSAFE');
    }
    if (Array.isArray(x)) return x.map(convert);
    if (!object(x)) return x;
    if (nedb && own(x, '$$date')) {
      if (Object.keys(x).length !== 1 || !Number.isSafeInteger(x.$$date)
        || !Number.isFinite(new Date(x.$$date).getTime())) fail('FILE_NEDB_DATE_INVALID');
      return new Date(x.$$date);
    }
    return Object.fromEntries(Object.entries(x).map(([key, item]) => [key, convert(item)]));
  };
  value = convert(value);
  if (!object(value) || value instanceof Date) fail('FILE_ROW_INVALID');
  return value;
}

function fileIdentity(stat) {
  const fields = ['dev', 'ino', 'size', 'mtimeNs', 'ctimeNs', 'birthtimeNs', 'nlink'];
  if (fields.some((key) => typeof stat[key] !== 'bigint') || stat.ino <= 0n || stat.dev < 0n
    || stat.size < 0n) fail('FILE_IDENTITY_UNAVAILABLE');
  return Object.fromEntries(fields.map((key) => [key, String(stat[key])]));
}
function nodeIdentity(stat) {
  const { dev, ino, birthtimeNs } = fileIdentity(stat);
  return { dev, ino, birthtimeNs };
}
function absoluteDir(value) {
  if (!text(value) || !path.isAbsolute(value) || path.parse(value).root === path.resolve(value)) fail('FILE_ROOT_INVALID');
  return path.resolve(value);
}
function normalized(value) { return process.platform === 'win32' ? value.toLowerCase() : value; }

async function directoryChain(io, directory) {
  const parents = [];
  for (let cursor = directory; ; cursor = path.dirname(cursor)) {
    const stat = await io.lstat(cursor, { bigint: true });
    if (stat.isSymbolicLink() || !stat.isDirectory()) fail('FILE_DIRECTORY_UNSAFE');
    parents.push({ path: cursor, ...nodeIdentity(stat) });
    if (path.dirname(cursor) === cursor) break;
  }
  if (normalized(await io.realpath(directory)) !== normalized(directory)) fail('FILE_DIRECTORY_ALIAS');
  return parents;
}

function replayRecord(row, state, nedb) {
  if (!nedb) {
    // Archive JSONL has no NeDB revision semantics; duplicate records survive.
    state.rows.push(row);
    return;
  }
  const keys = Object.keys(row);
  if (own(row, '$$indexCreated')) {
    const spec = row.$$indexCreated;
    if (keys.length !== 1 || !object(spec) || !text(spec.fieldName)
      || Object.keys(spec).some((key) => !['fieldName', 'unique', 'sparse', 'expireAfterSeconds'].includes(key))
      || ['unique', 'sparse'].some((key) => own(spec, key) && typeof spec[key] !== 'boolean')
      || own(spec, 'expireAfterSeconds') && (typeof spec.expireAfterSeconds !== 'number' || spec.expireAfterSeconds < 0)) {
      fail('FILE_NEDB_METADATA_INVALID');
    }
    state.indexRecords += 1;
    return;
  }
  if (own(row, '$$indexRemoved')) {
    if (keys.length !== 1 || !text(row.$$indexRemoved)) fail('FILE_NEDB_METADATA_INVALID');
    state.indexRecords += 1;
    return;
  }
  if (!text(row._id) || ['__proto__', 'constructor', 'prototype'].includes(row._id)) fail('FILE_NEDB_ID_INVALID');
  if (own(row, '$$deleted')) {
    if (keys.length !== 2 || row.$$deleted !== true) fail('FILE_NEDB_TOMBSTONE_INVALID');
    state.documents.delete(row._id); state.deletions += 1;
    return;
  }
  if (keys.some((key) => key.startsWith('$'))) fail('FILE_NEDB_METADATA_INVALID');
  if (state.documents.has(row._id)) state.replacements += 1;
  state.documents.set(row._id, row);
}

async function readFile(io, filename, nedb, limits) {
  const directory = path.dirname(filename);
  const parents = await directoryChain(io, directory);
  const before = await io.lstat(filename, { bigint: true });
  if (before.isSymbolicLink() || !before.isFile() || before.nlink !== 1n) fail('FILE_SOURCE_UNSAFE');
  const identity = fileIdentity(before);
  if (before.size > BigInt(limits.maxBytes)) fail('FILE_BYTES_EXCEEDED');
  if (normalized(await io.realpath(filename)) !== normalized(filename)) fail('FILE_PATH_ALIAS');
  let handle;
  try {
    handle = await io.open(filename, 'r');
    if (!equal(identity, fileIdentity(await handle.stat({ bigint: true })))) fail('FILE_CHANGED_DURING_READ');
    const state = { rows: [], documents: new Map(), replacements: 0, deletions: 0, indexRecords: 0 };
    const digest = crypto.createHash('sha256');
    const buffer = Buffer.alloc(64 * 1024);
    const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
    let pending = Buffer.alloc(0); let bytes = 0; let lines = 0; let blankLines = 0;
    while (true) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
      if (!bytesRead) break;
      bytes += bytesRead;
      if (bytes > limits.maxBytes || BigInt(bytes) > before.size) fail('FILE_BYTES_EXCEEDED');
      const chunk = buffer.subarray(0, bytesRead); digest.update(chunk);
      const joined = Buffer.concat([pending, chunk]); let start = 0; let newline;
      while ((newline = joined.indexOf(10, start)) !== -1) {
        const raw = joined.subarray(start, newline); start = newline + 1;
        if (raw.length > limits.maxLineBytes) fail('FILE_LINE_BYTES_EXCEEDED');
        lines += 1; if (lines > limits.maxLines) fail('FILE_LINES_EXCEEDED');
        let line;
        try { line = decoder.decode(raw); } catch (_) { fail('FILE_UTF8_INVALID'); }
        if (line.endsWith('\r')) line = line.slice(0, -1);
        if (!line.length) { blankLines += 1; continue; }
        replayRecord(parseLine(line, nedb), state, nedb);
        if ((nedb ? state.documents.size : state.rows.length) > limits.maxRows) fail('FILE_ROWS_EXCEEDED');
      }
      pending = Buffer.from(joined.subarray(start));
      if (pending.length > limits.maxLineBytes) fail('FILE_LINE_BYTES_EXCEEDED');
    }
    if (pending.length) fail('FILE_UNTERMINATED_RECORD');
    const after = await io.lstat(filename, { bigint: true });
    if (after.isSymbolicLink() || !after.isFile() || after.nlink !== 1n
      || BigInt(bytes) !== before.size
      || !equal(identity, fileIdentity(await handle.stat({ bigint: true })))
      || !equal(identity, fileIdentity(after))
      || normalized(await io.realpath(filename)) !== normalized(filename)
      || !equal(parents, await directoryChain(io, directory))) fail('FILE_CHANGED_DURING_READ');
    return { rows: nedb ? [...state.documents.values()] : state.rows,
      receipt: { name: path.basename(filename), identity, sha256: digest.digest('hex'), bytes, lines, blankLines,
        replacements: state.replacements, deletions: state.deletions, indexRecords: state.indexRecords } };
  } finally { if (handle) await handle.close(); }
}

async function archiveListing(io, directory, limits) {
  const parents = await directoryChain(io, directory);
  const before = fileIdentity(await io.lstat(directory, { bigint: true }));
  // Deliberately no wildcard/filter: unknown files, recovery artifacts and nested
  // directories need review, not silent omission from a completeness claim.
  const names = []; const dir = await io.opendir(directory);
  try {
    while (true) {
      const entry = await dir.read(); if (!entry) break;
      if (!entry.isFile() || entry.isSymbolicLink()
        || !/^live-trades-\d{4}-(?:0[1-9]|1[0-2])\.jsonl$/.test(entry.name)) fail('ARCHIVE_ENTRY_UNRECOGNIZED');
      names.push(entry.name);
      if (names.length > limits.maxFiles) fail('ARCHIVE_FILES_EXCEEDED');
    }
  } finally { await dir.close(); }
  names.sort();
  if (!equal(before, fileIdentity(await io.lstat(directory, { bigint: true })))
    || !equal(parents, await directoryChain(io, directory))) fail('ARCHIVE_DIRECTORY_CHANGED');
  return { parents, identity: before, names };
}

// Errors are deliberately sanitized; callers may expose only code, never raw
// contents/account identifiers or native errors containing filesystem paths.
function safeReader(read) {
  return async () => {
    try { return await read(); } catch (error) {
      if (/^(?:FILE_|ARCHIVE_)[A-Z_]+$/.test(error?.code || '') && error.message === error.code) throw error;
      fail(error?.code === 'ENOENT' ? 'FILE_SOURCE_MISSING' : 'FILE_SOURCE_READ_FAILED');
    }
  };
}

function createRiskAccountingFileReaders({ tradingDir, archiveDir, limits = {}, io = fs.promises } = {}) {
  const trading = absoluteDir(tradingDir); const archive = absoluteDir(archiveDir);
  const bounded = limitsFor(limits);
  const readers = Object.fromEntries(Object.entries(FILES).map(([family, name]) => [family, safeReader(async () => {
    const { rows, receipt } = await readFile(io, path.join(trading, name), true, bounded);
    return { version: ENUMERATION_VERSION, sourceId: `file:${receipt.identity.dev}:${receipt.identity.ino}`,
      storageState: 'PRESENT', exhaustive: true, rows,
      provenance: { version: 'risk_accounting_file_observation_v1', format: 'NEDB_APPEND_LOG', files: [receipt],
        declaredLocationSha256: hash(trading), atomicSnapshotVerified: false, effectiveConfigurationVerified: false } };
  })]));
  readers.liveArchive = safeReader(async () => {
    const first = await archiveListing(io, archive, bounded);
    const rows = []; const files = []; let bytes = 0; let lines = 0;
    for (const name of first.names) {
      const result = await readFile(io, path.join(archive, name), false, bounded);
      bytes += result.receipt.bytes; lines += result.receipt.lines;
      if (bytes > bounded.maxBytes || lines > bounded.maxLines || rows.length + result.rows.length > bounded.maxRows) {
        fail('ARCHIVE_TOTAL_LIMIT_EXCEEDED');
      }
      for (const row of result.rows) rows.push(row);
      files.push(result.receipt);
    }
    if (!equal(first, await archiveListing(io, archive, bounded))) fail('ARCHIVE_DIRECTORY_CHANGED');
    return { version: ENUMERATION_VERSION, sourceId: `directory:${first.identity.dev}:${first.identity.ino}`,
      storageState: files.length ? 'PRESENT' : 'EXPLICIT_EMPTY', exhaustive: true, rows,
      provenance: { version: 'risk_accounting_file_observation_v1', format: 'ARCHIVE_JSONL', files,
        directory: first.identity, declaredLocationSha256: hash(archive),
        atomicSnapshotVerified: false, effectiveConfigurationVerified: false } };
  });
  return Object.freeze(readers);
}

module.exports = { createRiskAccountingFileReaders, FILES, DEFAULT_LIMITS };
