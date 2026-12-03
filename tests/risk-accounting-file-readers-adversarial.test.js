'use strict';

// All files below are synthetic fixtures in an individually allocated OS temp
// directory. Never import the runtime datastore, archive service, or logger.
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const { createRiskAccountingFileReaders } = require('../src/services/riskAccountingFileReaders');
const { FAMILIES, RiskAccountingSourceInventory } = require('../src/services/riskAccountingSourceInventory');

const FILENAMES = {
  liveLedgers: 'trades.db', paperLedgers: 'trade_log.db', partialClaims: 'position_close_claims.db',
  livePositions: 'positions.db', paperPositions: 'paper_positions.db', journals: 'risk_accounting_journal.db',
};
let fixtureRoot;
let tradingDir;
let archiveDir;
const jsonl = (...rows) => rows.map((row) => JSON.stringify(row)).join('\n') + '\n';
const readers = (options = {}) => createRiskAccountingFileReaders({ tradingDir, archiveDir, ...options });
const writeDb = (body, family = 'liveLedgers') => fs.writeFile(path.join(tradingDir, FILENAMES[family]), body);
const writeArchive = (body, name = 'live-trades-2026-09.jsonl') => fs.writeFile(path.join(archiveDir, name), body);

beforeEach(async () => {
  fixtureRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'risk-file-readers-adversarial-'));
  tradingDir = path.join(fixtureRoot, 'trading');
  archiveDir = path.join(fixtureRoot, 'archive');
  await fs.mkdir(tradingDir);
  await fs.mkdir(archiveDir);
  await Promise.all(Object.values(FILENAMES).map((name) => fs.writeFile(path.join(tradingDir, name), '')));
});

afterEach(async () => {
  // Refuse broad cleanup even if a fixture variable was accidentally changed.
  const resolved = path.resolve(fixtureRoot);
  if (path.dirname(resolved) !== path.resolve(os.tmpdir())
    || !path.basename(resolved).startsWith('risk-file-readers-adversarial-')) {
    throw new Error('UNSAFE_SYNTHETIC_FIXTURE_CLEANUP');
  }
  await fs.rm(resolved, { recursive: true, force: true });
});

describe('strict offline file readers: adversarial synthetic fixtures', () => {
  test('existing empty sources have seven distinct identities, without authorizing entry', async () => {
    const providers = readers();
    expect(Object.keys(providers).sort()).toEqual([...FAMILIES].sort());
    const snapshots = await Promise.all(FAMILIES.map((family) => providers[family]()));
    expect(new Set(snapshots.map((snapshot) => snapshot.sourceId)).size).toBe(7);
    for (const snapshot of snapshots) {
      expect(snapshot).toMatchObject({ exhaustive: true, rows: [] });
      expect(['EXPLICIT_EMPTY', 'PRESENT']).toContain(snapshot.storageState);
    }
    const result = await new RiskAccountingSourceInventory({ readers: providers }).inspect();
    expect(result).toMatchObject({ scanStable: true, localConsistencyVerified: true,
      sourceCoverageVerified: false, brokerUniverseVerified: false, cutoverVerified: false,
      entryAuthorized: false, atomicSnapshotVerified: false });
  });

  test('append-only document replacement is not a merge; deletion followed by resurrection is retained', async () => {
    await writeDb(jsonl({ _id: 'a', obsolete: true, value: 1 }, { _id: 'a', value: 2 },
      { _id: 'b', value: 10 }, { _id: 'b', $$deleted: true }, { _id: 'b', value: 20 },
      { _id: 'c', value: 30 }, { _id: 'c', $$deleted: true }));
    const { rows } = await readers().liveLedgers();
    expect(rows.sort((a, b) => a._id.localeCompare(b._id))).toEqual([{ _id: 'a', value: 2 }, { _id: 'b', value: 20 }]);
  });

  test('restores nested NeDB dates while preserving ordinary ISO strings and CRLF input', async () => {
    await writeDb(JSON.stringify({ _id: 'a', nested: { at: { $$date: 0 } },
      list: [{ $$date: 1000 }], text: '1970-01-01T00:00:00.000Z' }) + '\r\n');
    const { rows } = await readers().liveLedgers();
    expect(rows[0].nested.at).toEqual(new Date(0));
    expect(rows[0].list[0]).toEqual(new Date(1000));
    expect(rows[0].text).toBe('1970-01-01T00:00:00.000Z');
  });

  test('archive duplicate rows are retained rather than hidden by runtime archive deduplication', async () => {
    const row = { _id: 'same-id', status: 'CLOSED', closedAt: '2026-09-01T00:00:00.000Z' };
    await writeArchive(jsonl(row, row));
    const { rows } = await readers().liveArchive();
    expect(rows).toHaveLength(2);
    expect(rows[0].closedAt).toBe(row.closedAt);
    expect(rows[1]).toEqual(rows[0]);
  });

  test('archive duplicate ids across months are not collapsed', async () => {
    await writeArchive(jsonl({ _id: 'a', value: 1 }), 'live-trades-2026-08.jsonl');
    await writeArchive(jsonl({ _id: 'a', value: 2 }), 'live-trades-2026-09.jsonl');
    const { rows } = await readers().liveArchive();
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => row.value).sort()).toEqual([1, 2]);
  });

  test.each([
    ['duplicate top-level key', '{"_id":"a","value":1,"value":2}\n'],
    ['escaped duplicate key', '{"_id":"a","value":1,"val\\u0075e":2}\n'],
    ['nested duplicate key', '{"_id":"a","nested":{"x":1,"x":2}}\n'],
    ['duplicate key inside array object', '{"_id":"a","items":[{"x":1,"x":2}]}\n'],
    ['malformed trailing record', '{"_id":"a"}\n{"_id":\n'],
    ['top-level empty object', '{}\n'],
    ['top-level array', '[]\n'],
    ['top-level scalar', '123\n'],
    ['top-level string', '"silent-native-ignore"\n'],
    ['top-level null', 'null\n'],
    ['document lacking identity', '{"value":1}\n'],
    ['unsafe JSON number', '{"_id":"a","value":1e999}\n'],
    ['date wrapper hides another field', '{"_id":"a","at":{"$$date":0,"retained":"evidence"}}\n'],
    ['date wrapper null coercion', '{"_id":"a","at":{"$$date":null}}\n'],
    ['date wrapper string coercion', '{"_id":"a","at":{"$$date":"2026-09-24"}}\n'],
    ['date outside valid range', '{"_id":"a","at":{"$$date":8640000000000001}}\n'],
    ['tombstone with hidden payload', '{"_id":"a","$$deleted":true,"riskAccountingOutbox":{}}\n'],
    ['index/document collision', '{"_id":"a","$$indexCreated":{"fieldName":"x"}}\n'],
    ['both index commands', '{"$$indexCreated":{"fieldName":"x"},"$$indexRemoved":"x"}\n'],
    ['unknown dollar metadata', '{"$$unexpected":true}\n'],
  ])('rejects ambiguous or silently ignored NeDB input: %s', async (_label, body) => {
    await writeDb(body);
    await expect(readers().liveLedgers()).rejects.toThrow();
  });

  test.each([
    ['NEL', '\u0085'], ['line separator', '\u2028'], ['paragraph separator', '\u2029'],
  ])('rejects literal %s inside NeDB strings because the Node loader splits it into records', async (_label, separator) => {
    await writeDb(JSON.stringify({ _id: 'a', note: `before${separator}after` }) + '\n');
    await expect(readers().liveLedgers()).rejects.toThrow();
  });

  test('escaped line separator remains one NeDB string', async () => {
    await writeDb('{"_id":"a","note":"before\\u2028after"}\n');
    const { rows } = await readers().liveLedgers();
    expect(rows[0].note).toBe('before\u2028after');
  });

  test('invalid UTF-8 is rejected rather than silently replaced', async () => {
    await writeDb(Buffer.concat([Buffer.from('{"_id":"a","note":"'), Buffer.from([0xc3, 0x28]), Buffer.from('"}\n')]));
    await expect(readers().liveLedgers()).rejects.toThrow();
  });

  test.each(['live-trades-2026-09.jsonl.gz', 'live-trades-2026-09.jsonl.bak', 'unclassified.jsonl',
    'live-trades-2026-00.jsonl', 'live-trades-2026-13.jsonl'])('unknown or noncanonical archive entry %s prevents exhaustiveness', async (name) => {
    await writeArchive(jsonl({ _id: 'a' }), name);
    await expect(readers().liveArchive()).rejects.toThrow();
  });

  test.each(['nested', 'live-trades-2026-09.jsonl'])('archive subdirectory %s is never ignored or treated as a regular file', async (name) => {
    await fs.mkdir(path.join(archiveDir, name));
    await expect(readers().liveArchive()).rejects.toThrow();
  });

  test.each(Object.keys(FILENAMES))('missing %s database is not evidence of an empty family', async (family) => {
    await fs.unlink(path.join(tradingDir, FILENAMES[family]));
    await expect(readers()[family]()).rejects.toThrow();
  });

  test('missing archive directory is not an explicit empty archive', async () => {
    await fs.rmdir(archiveDir);
    await expect(readers().liveArchive()).rejects.toThrow();
  });

  test('files are opened only with read access and the bytes are unchanged after inspection', async () => {
    const body = jsonl({ _id: 'a', value: 1 });
    await writeDb(body);
    const opened = [];
    const io = Object.create(fs);
    io.open = async (...args) => { opened.push(args); return fs.open(...args); };
    io.writeFile = io.appendFile = io.rename = io.unlink = io.mkdir = () => {
      throw new Error('WRITE_OPERATION_ATTEMPTED');
    };
    const { rows } = await readers({ io }).liveLedgers();
    expect(rows).toEqual([{ _id: 'a', value: 1 }]);
    expect(opened.length).toBeGreaterThan(0);
    expect(opened.every((args) => args[1] === 'r')).toBe(true);
    expect(await fs.readFile(path.join(tradingDir, FILENAMES.liveLedgers), 'utf8')).toBe(body);
  });

  test('hard-linked database aliases fail instead of being attested as independent physical sources', async () => {
    const alias = path.join(tradingDir, FILENAMES.paperLedgers);
    await fs.unlink(alias);
    await fs.link(path.join(tradingDir, FILENAMES.liveLedgers), alias);
    await expect(readers().liveLedgers()).rejects.toThrow();
    await expect(readers().paperLedgers()).rejects.toThrow();
  });

  test('directory junction is rejected even when all files below it are regular files', async () => {
    const link = path.join(fixtureRoot, 'trading-link');
    await fs.symlink(tradingDir, link, process.platform === 'win32' ? 'junction' : 'dir');
    await expect(readers({ tradingDir: link }).liveLedgers()).rejects.toThrow();
  });

  test.each([
    ['maxBytes', 8, jsonl({ _id: 'a', text: 'long content' })],
    ['maxLineBytes', 8, jsonl({ _id: 'a', text: 'long content' })],
    ['maxLines', 1, jsonl({ _id: 'a' }, { _id: 'b' })],
    ['maxRows', 1, jsonl({ _id: 'a' }, { _id: 'b' })],
  ])('%s is enforced without returning a truncated inventory', async (limit, maximum, body) => {
    await writeDb(body);
    await expect(readers({ limits: { [limit]: maximum } }).liveLedgers()).rejects.toThrow();
  });

  test('archive file limit is enforced before a partial archive is attested', async () => {
    await writeArchive(jsonl({ _id: 'a' }), 'live-trades-2026-08.jsonl');
    await writeArchive(jsonl({ _id: 'b' }), 'live-trades-2026-09.jsonl');
    await expect(readers({ limits: { maxFiles: 1 } }).liveArchive()).rejects.toThrow();
  });

  test('rounded numeric stat identities cannot be substituted for bigint file identities', async () => {
    const target = path.join(tradingDir, FILENAMES.liveLedgers);
    const io = Object.create(fs);
    io.lstat = async (filename, options) => {
      const stat = await fs.lstat(filename, options);
      if (filename === target) Object.defineProperty(stat, 'ino', { value: Number(stat.ino) });
      return stat;
    };
    await expect(readers({ io }).liveLedgers()).rejects.toMatchObject({ code: 'FILE_IDENTITY_UNAVAILABLE' });
  });

  test('same bytes under a replaced pathname do not match the descriptor that was read', async () => {
    const target = path.join(tradingDir, FILENAMES.liveLedgers);
    const body = jsonl({ _id: 'a', value: 1 });
    await writeDb(body);
    const io = Object.create(fs); let calls = 0;
    io.lstat = async (filename, options) => {
      if (filename === target && ++calls === 2) {
        await fs.rename(target, path.join(tradingDir, 'synthetic-original.saved'));
        await fs.writeFile(target, body);
      }
      return fs.lstat(filename, options);
    };
    await expect(readers({ io }).liveLedgers()).rejects.toMatchObject({ code: 'FILE_CHANGED_DURING_READ' });
  });

  test('growth during descriptor reading fails and still closes the read-only handle', async () => {
    const target = path.join(tradingDir, FILENAMES.liveLedgers);
    await writeDb(jsonl({ _id: 'a' }));
    const io = Object.create(fs); let appended = false; let closed = 0;
    io.open = async (...args) => {
      const handle = await fs.open(...args);
      return {
        stat: (...statArgs) => handle.stat(...statArgs),
        read: async (...readArgs) => {
          const result = await handle.read(...readArgs);
          if (!appended) { appended = true; await fs.appendFile(target, jsonl({ _id: 'b' })); }
          return result;
        },
        close: async () => { closed += 1; await handle.close(); },
      };
    };
    await expect(readers({ io }).liveLedgers()).rejects.toMatchObject({ code: 'FILE_BYTES_EXCEEDED' });
    expect(closed).toBe(1);
  });

  test('mid-read IO failure closes the descriptor and redacts native error details', async () => {
    const io = Object.create(fs); let closed = 0;
    io.open = async (...args) => {
      const handle = await fs.open(...args);
      return {
        stat: (...statArgs) => handle.stat(...statArgs),
        read: async () => { throw Object.assign(new Error('synthetic-private-account-and-path'), { code: 'EACCES' }); },
        close: async () => { closed += 1; await handle.close(); },
      };
    };
    await expect(readers({ io }).liveLedgers()).rejects.toMatchObject({ code: 'FILE_SOURCE_READ_FAILED',
      message: 'FILE_SOURCE_READ_FAILED' });
    expect(closed).toBe(1);
  });

  test('archive entry appearing during enumeration prevents a false empty archive', async () => {
    const io = Object.create(fs); let added = false;
    io.opendir = async (...args) => {
      const directory = await fs.opendir(...args);
      return {
        read: async () => {
          const entry = await directory.read();
          if (!entry && !added) { added = true; await writeArchive(jsonl({ _id: 'late-row' })); }
          return entry;
        },
        close: () => directory.close(),
      };
    };
    await expect(readers({ io }).liveArchive()).rejects.toMatchObject({ code: 'ARCHIVE_DIRECTORY_CHANGED' });
  });

  test('physical line limits count blank lines and cannot be evaded with no-op input', async () => {
    await writeDb('\n\n\n');
    await expect(readers({ limits: { maxLines: 2 } }).liveLedgers()).rejects.toMatchObject({ code: 'FILE_LINES_EXCEEDED' });
  });

  test('strict complete-record policy rejects valid JSON without the writer newline terminator', async () => {
    await writeDb('{"_id":"a"}');
    await expect(readers().liveLedgers()).rejects.toMatchObject({ code: 'FILE_UNTERMINATED_RECORD' });
  });

  test('archive aggregate row limit applies across otherwise individually valid monthly files', async () => {
    await writeArchive(jsonl({ _id: 'a' }), 'live-trades-2026-08.jsonl');
    await writeArchive(jsonl({ _id: 'b' }), 'live-trades-2026-09.jsonl');
    await expect(readers({ limits: { maxRows: 1 } }).liveArchive()).rejects.toMatchObject({ code: 'ARCHIVE_TOTAL_LIMIT_EXCEEDED' });
  });
});
