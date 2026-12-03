'use strict';

const crypto = require('crypto');
const realFs = require('fs');
const path = require('path');

const {
  TOOL_SOURCE_SHA256,
  INPUT_RECEIPT_CONTRACT,
} = require(
  '../scripts/bootstrap-xauusd-m15-round-number-pin-release-input-receipt-contract'
);
const receiptModule = require(
  '../scripts/bootstrap-xauusd-m15-round-number-pin-release-input-receipt'
);

const { runFixedReceipt, __testOnly } = receiptModule;
const {
  PROJECT_ROOT,
  TOOL_SOURCE_PATH,
  OUTPUT_RELATIVE_PATH,
  OUTPUT_PATH,
  CHUNK_BASE_RELATIVE_PATH,
  CHUNK_BASE_DIRECTORY,
  EXACT_MONTHS,
  TERMINAL_REPORT_IDENTITY,
  FROZEN_CONTRACT_WITHOUT_TOOL_HASH_SHA256,
  canonicalJson,
  sha256Bytes,
  contractWithoutToolHash,
  validateFixedContract,
  validateLiteralOutputPath,
  validateReceipt,
  snapshotAndValidateReceipt,
  validateTerminalReportBytes,
  readCompressedChunkReceipt,
  collectCompressedChunkReceipts,
} = __testOnly;

const OUTPUT_PARENT = path.dirname(OUTPUT_PATH);
const REAL_CREATE_HASH = crypto.createHash.bind(crypto);

function realSha256(bytes) {
  return REAL_CREATE_HASH('sha256').update(bytes).digest('hex');
}

function enoent(message = 'not found') {
  const error = new Error(message);
  error.code = 'ENOENT';
  return error;
}

function fileStat({
  symlink = false,
  dev = 1,
  ino = 1,
  nlink = 1,
} = {}) {
  return {
    dev,
    ino,
    nlink,
    isFile: () => true,
    isDirectory: () => false,
    isSymbolicLink: () => symlink,
  };
}

function directoryStat({ symlink = false } = {}) {
  return {
    isFile: () => false,
    isDirectory: () => true,
    isSymbolicLink: () => symlink,
  };
}

function setAtPath(root, fieldPath, value) {
  let current = root;
  fieldPath.forEach((segment, index) => {
    if (index === fieldPath.length - 1) {
      current[segment] = value;
      return;
    }
    if (!current[segment]) current[segment] = {};
    current = current[segment];
  });
}

function terminalObject(descriptor) {
  const value = {};
  descriptor.expectedFields.forEach((field) => {
    setAtPath(value, field.path, field.value);
  });
  return value;
}

function gzipBytes(tag) {
  const bytes = Buffer.alloc(20, 0);
  bytes[0] = 0x1f;
  bytes[1] = 0x8b;
  bytes[2] = 0x08;
  bytes[3] = 0x00;
  bytes[9] = 0xff;
  bytes[10] = tag & 0xff;
  bytes[11] = (tag >>> 8) & 0xff;
  return bytes;
}

function installReportHashOverrides(reportBuffers) {
  const overrides = new Map(
    INPUT_RECEIPT_CONTRACT.terminalReports.map((descriptor) => [
      reportBuffers.get(descriptor.rank).toString('base64'),
      descriptor.sha256,
    ])
  );
  return jest.spyOn(crypto, 'createHash').mockImplementation((algorithm) => {
    if (algorithm !== 'sha256') return REAL_CREATE_HASH(algorithm);
    const chunks = [];
    return {
      update(value, encoding) {
        chunks.push(Buffer.isBuffer(value)
          ? Buffer.from(value)
          : Buffer.from(String(value), encoding));
        return this;
      },
      digest(encoding) {
        const bytes = Buffer.concat(chunks);
        const overridden = overrides.get(bytes.toString('base64'));
        if (overridden) {
          return encoding === 'hex'
            ? overridden
            : Buffer.from(overridden, 'hex');
        }
        return REAL_CREATE_HASH('sha256').update(bytes).digest(encoding);
      },
    };
  });
}

function makeFullFixture({
  outputExists = false,
  sourceBytes = realFs.readFileSync(TOOL_SOURCE_PATH),
  sourceStat = fileStat({ dev: 1, ino: 10 }),
  sourceRealPath = TOOL_SOURCE_PATH,
  reportMutations = new Map(),
  reportStats = new Map(),
  reportRealPaths = new Map(),
  chunkBytes = new Map(),
  chunkStats = new Map(),
  chunkRealPaths = new Map(),
  outputParentStat = directoryStat(),
  outputParentRealPath = OUTPUT_PARENT,
  openError = null,
} = {}) {
  const files = new Map();
  const directories = new Map([
    [CHUNK_BASE_DIRECTORY, directoryStat()],
    [OUTPUT_PARENT, outputParentStat],
  ]);
  const realpaths = new Map([
    [PROJECT_ROOT, PROJECT_ROOT],
    [TOOL_SOURCE_PATH, sourceRealPath],
    [CHUNK_BASE_DIRECTORY, CHUNK_BASE_DIRECTORY],
    [OUTPUT_PARENT, outputParentRealPath],
  ]);
  files.set(TOOL_SOURCE_PATH, {
    bytes: sourceBytes,
    stat: sourceStat,
  });

  const reportBuffers = new Map();
  INPUT_RECEIPT_CONTRACT.terminalReports.forEach((descriptor, index) => {
    const report = terminalObject(descriptor);
    const mutate = reportMutations.get(descriptor.rank);
    if (mutate) mutate(report);
    const bytes = Buffer.from(JSON.stringify(report), 'utf8');
    const reportPath = path.resolve(PROJECT_ROOT, descriptor.relativePath);
    reportBuffers.set(descriptor.rank, bytes);
    files.set(reportPath, {
      bytes,
      stat: reportStats.get(descriptor.rank)
        || fileStat({ dev: 1, ino: 100 + index }),
    });
    realpaths.set(
      reportPath,
      reportRealPaths.get(descriptor.rank) || reportPath
    );
  });

  EXACT_MONTHS.forEach((month, index) => {
    const chunkPath = path.resolve(
      CHUNK_BASE_DIRECTORY,
      `${month}.json.gz`
    );
    files.set(chunkPath, {
      bytes: chunkBytes.get(month) || gzipBytes(index + 1),
      stat: chunkStats.get(month)
        || fileStat({ dev: 2, ino: 1000 + index, nlink: 1 }),
    });
    realpaths.set(chunkPath, chunkRealPaths.get(month) || chunkPath);
  });

  const events = [];
  const written = [];
  const fsApi = {
    lstatSync: jest.fn((target) => {
      events.push(['lstat', target]);
      if (target === OUTPUT_PATH) {
        if (outputExists) return fileStat({ dev: 3, ino: 1 });
        throw enoent('output absent');
      }
      if (files.has(target)) return files.get(target).stat;
      if (directories.has(target)) return directories.get(target);
      throw enoent();
    }),
    realpathSync: jest.fn((target) => {
      events.push(['realpath', target]);
      return realpaths.get(target) || target;
    }),
    readFileSync: jest.fn((target) => {
      events.push(['read', target]);
      if (!files.has(target)) throw enoent();
      return files.get(target).bytes;
    }),
    readdirSync: jest.fn(() => {
      throw new Error('directory enumeration forbidden');
    }),
    opendirSync: jest.fn(() => {
      throw new Error('directory enumeration forbidden');
    }),
    openSync: jest.fn((target, flags) => {
      events.push(['open', target, flags]);
      if (openError) throw openError;
      return 71;
    }),
    writeFileSync: jest.fn((descriptor, bytes) => {
      events.push(['write', descriptor]);
      written.push(Buffer.from(bytes));
    }),
    closeSync: jest.fn((descriptor) => {
      events.push(['close', descriptor]);
    }),
  };
  return {
    fsApi,
    events,
    written,
    files,
    directories,
    realpaths,
    reportBuffers,
  };
}

function runWithFrozenReportHashes(fixture, callback) {
  const hashSpy = installReportHashOverrides(fixture.reportBuffers);
  try {
    return callback();
  } finally {
    hashSpy.mockRestore();
  }
}

function successfulRun() {
  const fixture = makeFullFixture();
  const result = runWithFrozenReportHashes(
    fixture,
    () => runFixedReceipt({ fsApi: fixture.fsApi })
  );
  return { fixture, result };
}

describe('two-way frozen Stage-0 identity', () => {
  test('pins the complete contract except only the separately verified tool hash', () => {
    expect(validateFixedContract()).toBe(INPUT_RECEIPT_CONTRACT);
    expect(
      sha256Bytes(Buffer.from(canonicalJson(
        contractWithoutToolHash(INPUT_RECEIPT_CONTRACT)
      )))
    ).toBe(FROZEN_CONTRACT_WITHOUT_TOOL_HASH_SHA256);
    expect(INPUT_RECEIPT_CONTRACT.preregistration).toEqual({
      preregistrationId:
        'ORDERED_FALLBACKS_4_5_CONTRACT_ONLY_PREREGISTRATION_20260730',
      activeFallback5ContractSha256:
        'be8119052d54ed4ef323200e90428c40ba239560f5fafa0ec98f530404c24db6',
      activeCombinedContractSha256:
        '03d3599ab4836dfea6acb23961f049337a85745f18d3f520b8c8fbc8e5daaab8',
    });
    expect(INPUT_RECEIPT_CONTRACT.chunkInput.months).toEqual(EXACT_MONTHS);
    expect(INPUT_RECEIPT_CONTRACT.chunkInput.baseDirectory).toBe(
      CHUNK_BASE_RELATIVE_PATH
    );
    expect(INPUT_RECEIPT_CONTRACT.outputRelativePath).toBe(
      OUTPUT_RELATIVE_PATH
    );
  });

  test('contract pins the exact current tool source hash and byte length', () => {
    const sourceBytes = realFs.readFileSync(TOOL_SOURCE_PATH);
    expect(TOOL_SOURCE_SHA256).toMatch(/^[a-f0-9]{64}$/);
    expect(realSha256(sourceBytes)).toBe(TOOL_SOURCE_SHA256);
    expect(sourceBytes.length).toBe(
      INPUT_RECEIPT_CONTRACT.toolSource.byteLength
    );
  });

  test('pins every report class, byte hash, and exact terminal projection', () => {
    expect(TERMINAL_REPORT_IDENTITY).toEqual(
      INPUT_RECEIPT_CONTRACT.terminalReports.map((descriptor) => ({
        rank: descriptor.rank,
        relativePath: descriptor.relativePath,
        sha256: descriptor.sha256,
      }))
    );
    expect(INPUT_RECEIPT_CONTRACT.terminalReports.map(
      (descriptor) => descriptor.receiptClass
    )).toEqual([
      'ACTIVATION_PREFLIGHT_BROADER_NO_OUTCOME_TERMINAL_REPORT',
      'ACTIVATION_PREFLIGHT_BROADER_NO_OUTCOME_TERMINAL_REPORT',
      'SPECIALIZED_NO_OUTCOME_TERMINAL_STOP_REPORT',
      'SPECIALIZED_NO_OUTCOME_TERMINAL_STOP_REPORT',
    ]);
    expect(INPUT_RECEIPT_CONTRACT.terminalReports[3].expectedFields).toContainEqual({
      path: ['decision'],
      value:
        'STOP_DATA_CONTRACT:SEALED_MANIFEST_DEPENDENCY_AND_PRE2026_CHUNK_RECEIPT_MISSING',
    });
  });

  test('validates the literal contained output path without filesystem access', () => {
    expect(validateLiteralOutputPath()).toBe(OUTPUT_PATH);
    expect(OUTPUT_PATH).toBe(path.resolve(PROJECT_ROOT, OUTPUT_RELATIVE_PATH));
  });

  test('does not expose contract/path/report/writer overrides', () => {
    expect(Object.keys(receiptModule).sort()).toEqual([
      '__testOnly',
      'runFixedReceipt',
    ]);
    expect(__testOnly.writeFixedRunProof).toBeUndefined();
    expect(__testOnly.createFixedRunProof).toBeUndefined();
    expect(__testOnly.writeOnceReceipt).toBeUndefined();
    const signature = runFixedReceipt.toString().split('{', 2).join('{');
    expect(signature).not.toMatch(
      /outputPath|contract|terminalReports/
    );
  });

  test('contains no enumeration, decompressor, store, projector, or CLI/env override route', () => {
    const source = realFs.readFileSync(TOOL_SOURCE_PATH, 'utf8');
    expect(source).not.toMatch(/\breaddirSync\b|\bopendirSync\b|\bglobSync\b/);
    expect(source).not.toMatch(/require\s*\(\s*['"]zlib['"]\s*\)/);
    expect(source).not.toMatch(/\bgunzip(?:Sync)?\b|\bunzip(?:Sync)?\b/);
    expect(source).not.toMatch(/manifest\.json/i);
    expect(source).not.toMatch(/historical(?:Candle)?Store/);
    expect(source).not.toMatch(/process\.(?:argv|env)/);
    expect(readCompressedChunkReceipt.toString()).not.toMatch(/JSON\.parse/);
    expect(collectCompressedChunkReceipts.toString()).not.toMatch(/JSON\.parse/);
  });
});

describe('fixed runner order and fail-closed preflight', () => {
  test('full synthetic run reads all four reports before chunks and writes exact inert bytes last', () => {
    const { fixture, result } = successfulRun();
    expect(result.report.status).toBe(
      'COMPRESSED_BYTE_RECEIPT_FROZEN_PHASE_A_STILL_BLOCKED'
    );
    expect(result.report.phaseStatus).toEqual({
      phaseA: 'NOT_RUN',
      phaseB: 'NOT_RUN',
      phaseC: 'NOT_RUN',
    });
    expect(fixture.written).toHaveLength(1);
    expect(JSON.parse(fixture.written[0].toString('utf8'))).toEqual(
      result.report
    );
    expect(result.writeReceipt).toEqual({
      outputPath: OUTPUT_PATH,
      byteLength: fixture.written[0].length,
      sha256: realSha256(fixture.written[0]),
    });

    const readTargets = fixture.events
      .filter(([operation]) => operation === 'read')
      .map(([, target]) => target);
    const reportPaths = INPUT_RECEIPT_CONTRACT.terminalReports.map(
      (descriptor) => path.resolve(PROJECT_ROOT, descriptor.relativePath)
    );
    const chunkPaths = EXACT_MONTHS.map(
      (month) => path.resolve(CHUNK_BASE_DIRECTORY, `${month}.json.gz`)
    );
    expect(readTargets.slice(0, 5)).toEqual([
      TOOL_SOURCE_PATH,
      ...reportPaths,
    ]);
    expect(readTargets.slice(5)).toEqual(chunkPaths);
    const firstChunkRead = fixture.events.findIndex(
      ([operation, target]) => (
        operation === 'read' && chunkPaths.includes(target)
      )
    );
    reportPaths.forEach((reportPath) => {
      expect(fixture.events.findIndex(
        ([operation, target]) => operation === 'read' && target === reportPath
      )).toBeLessThan(firstChunkRead);
    });
    expect(fixture.events.at(-3)).toEqual(['open', OUTPUT_PATH, 'wx']);
    expect(fixture.events.at(-2)).toEqual(['write', 71]);
    expect(fixture.events.at(-1)).toEqual(['close', 71]);
    expect(fixture.fsApi.readdirSync).not.toHaveBeenCalled();
    expect(fixture.fsApi.opendirSync).not.toHaveBeenCalled();
  });

  test('pure contract and literal output checks precede the first lstat', () => {
    const fixture = makeFullFixture({ outputExists: true });
    expect(() => runFixedReceipt({ fsApi: fixture.fsApi })).toThrow(
      expect.objectContaining({ code: 'WRITE_ONCE_RECEIPT_EXISTS' })
    );
    expect(fixture.events).toEqual([['lstat', OUTPUT_PATH]]);
  });

  test('tampered tool source stops before every report and chunk', () => {
    const fixture = makeFullFixture({
      sourceBytes: Buffer.alloc(
        INPUT_RECEIPT_CONTRACT.toolSource.byteLength,
        0x41
      ),
    });
    expect(() => runFixedReceipt({ fsApi: fixture.fsApi })).toThrow(
      expect.objectContaining({ code: 'TOOL_SOURCE_HASH_MISMATCH' })
    );
    expect(fixture.fsApi.readFileSync).toHaveBeenCalledTimes(1);
    expect(fixture.fsApi.openSync).not.toHaveBeenCalled();
  });

  test('a report byte-hash tamper stops before chunks', () => {
    const fixture = makeFullFixture();
    expect(() => runFixedReceipt({ fsApi: fixture.fsApi })).toThrow(
      expect.objectContaining({ code: 'TERMINAL_REPORT_HASH_MISMATCH' })
    );
    const chunkRead = fixture.events.some(
      ([operation, target]) => (
        operation === 'read'
        && typeof target === 'string'
        && target.startsWith(CHUNK_BASE_DIRECTORY)
      )
    );
    expect(chunkRead).toBe(false);
  });

  test.each([2, 3, 4])(
    'rank-%i terminal-field failure stops before all chunks',
    (rank) => {
      const reportMutations = new Map([[
        rank,
        (report) => {
          const firstField = INPUT_RECEIPT_CONTRACT
            .terminalReports[rank - 1]
            .expectedFields[0];
          setAtPath(report, firstField.path, 'TAMPERED');
        },
      ]]);
      const fixture = makeFullFixture({ reportMutations });
      runWithFrozenReportHashes(fixture, () => {
        expect(() => runFixedReceipt({ fsApi: fixture.fsApi })).toThrow(
          expect.objectContaining({
            code: 'TERMINAL_REPORT_FIELD_MISMATCH',
          })
        );
      });
      expect(fixture.fsApi.openSync).not.toHaveBeenCalled();
      expect(fixture.events.some(
        ([operation, target]) => (
          operation === 'read'
          && typeof target === 'string'
          && target.startsWith(CHUNK_BASE_DIRECTORY)
        )
      )).toBe(false);
    }
  );

  test('a chunk failure occurs after report proof but before any write', () => {
    const chunkBytes = new Map([['2024-07', Buffer.alloc(17, 0)]]);
    const fixture = makeFullFixture({ chunkBytes });
    runWithFrozenReportHashes(fixture, () => {
      expect(() => runFixedReceipt({ fsApi: fixture.fsApi })).toThrow(
        expect.objectContaining({ code: 'GZIP_HEADER_INVALID' })
      );
    });
    const reportReads = INPUT_RECEIPT_CONTRACT.terminalReports.map(
      (descriptor) => path.resolve(PROJECT_ROOT, descriptor.relativePath)
    );
    reportReads.forEach((reportPath) => {
      expect(fixture.fsApi.readFileSync).toHaveBeenCalledWith(reportPath);
    });
    expect(fixture.fsApi.openSync).not.toHaveBeenCalled();
  });
});

describe('path, symlink, and filesystem identity boundaries', () => {
  test('source symlink and source realpath escape stop before report access', () => {
    const symlinkFixture = makeFullFixture({
      sourceStat: fileStat({ symlink: true, dev: 1, ino: 10 }),
    });
    expect(() => runFixedReceipt({ fsApi: symlinkFixture.fsApi })).toThrow(
      expect.objectContaining({ code: 'UNSAFE_INPUT_FILE' })
    );
    expect(symlinkFixture.fsApi.readFileSync).not.toHaveBeenCalled();

    const outside = path.resolve(PROJECT_ROOT, '..', 'outside-tool.js');
    const escapeFixture = makeFullFixture({ sourceRealPath: outside });
    expect(() => runFixedReceipt({ fsApi: escapeFixture.fsApi })).toThrow(
      expect.objectContaining({ code: 'PATH_CONTRACT_VIOLATION' })
    );
    expect(escapeFixture.fsApi.readFileSync).not.toHaveBeenCalled();
  });

  test('report symlink and report realpath escape stop before chunks', () => {
    const reportStats = new Map([[
      1,
      fileStat({ symlink: true, dev: 1, ino: 100 }),
    ]]);
    const symlinkFixture = makeFullFixture({ reportStats });
    expect(() => runFixedReceipt({ fsApi: symlinkFixture.fsApi })).toThrow(
      expect.objectContaining({ code: 'UNSAFE_INPUT_FILE' })
    );

    const reportRealPaths = new Map([[
      1,
      path.resolve(PROJECT_ROOT, '..', 'outside-report.json'),
    ]]);
    const escapeFixture = makeFullFixture({ reportRealPaths });
    expect(() => runFixedReceipt({ fsApi: escapeFixture.fsApi })).toThrow(
      expect.objectContaining({ code: 'PATH_CONTRACT_VIOLATION' })
    );
    [symlinkFixture, escapeFixture].forEach((fixture) => {
      expect(fixture.events.some(
        ([operation, target]) => (
          operation === 'read'
          && typeof target === 'string'
          && target.startsWith(CHUNK_BASE_DIRECTORY)
        )
      )).toBe(false);
    });
  });

  test('output parent symlink and final realpath escape stop before wx', () => {
    const symlinkFixture = makeFullFixture({
      outputParentStat: directoryStat({ symlink: true }),
    });
    runWithFrozenReportHashes(symlinkFixture, () => {
      expect(() => runFixedReceipt({ fsApi: symlinkFixture.fsApi })).toThrow(
        expect.objectContaining({ code: 'OUTPUT_PARENT_INVALID' })
      );
    });
    expect(symlinkFixture.fsApi.openSync).not.toHaveBeenCalled();

    const escapeFixture = makeFullFixture({
      outputParentRealPath: path.resolve(PROJECT_ROOT, '..', 'outside-reports'),
    });
    runWithFrozenReportHashes(escapeFixture, () => {
      expect(() => runFixedReceipt({ fsApi: escapeFixture.fsApi })).toThrow(
        expect.objectContaining({ code: 'PATH_CONTRACT_VIOLATION' })
      );
    });
    expect(escapeFixture.fsApi.openSync).not.toHaveBeenCalled();
  });

  test('rejects duplicate realpaths and duplicate device/inode identities', () => {
    const first = path.resolve(CHUNK_BASE_DIRECTORY, '2024-07.json.gz');
    const duplicateRealpaths = new Map([['2024-08', first]]);
    const realpathFixture = makeFullFixture({
      chunkRealPaths: duplicateRealpaths,
    });
    runWithFrozenReportHashes(realpathFixture, () => {
      expect(() => runFixedReceipt({ fsApi: realpathFixture.fsApi })).toThrow(
        expect.objectContaining({ code: 'DUPLICATE_CHUNK_REALPATH' })
      );
    });
    expect(realpathFixture.fsApi.openSync).not.toHaveBeenCalled();

    const duplicateIdentity = fileStat({ dev: 8, ino: 88, nlink: 1 });
    const chunkStats = new Map([
      ['2024-07', duplicateIdentity],
      ['2024-08', duplicateIdentity],
    ]);
    const hardlinkFixture = makeFullFixture({ chunkStats });
    runWithFrozenReportHashes(hardlinkFixture, () => {
      expect(() => runFixedReceipt({ fsApi: hardlinkFixture.fsApi })).toThrow(
        expect.objectContaining({
          code: 'DUPLICATE_CHUNK_FILE_IDENTITY',
        })
      );
    });
    expect(hardlinkFixture.fsApi.openSync).not.toHaveBeenCalled();
  });

  test('rejects any chunk whose link count is greater than one', () => {
    const chunkStats = new Map([[
      '2024-07',
      fileStat({ dev: 8, ino: 88, nlink: 2 }),
    ]]);
    const fixture = makeFullFixture({ chunkStats });
    runWithFrozenReportHashes(fixture, () => {
      expect(() => runFixedReceipt({ fsApi: fixture.fsApi })).toThrow(
        expect.objectContaining({ code: 'CHUNK_HARDLINK_REJECTED' })
      );
    });
    expect(fixture.fsApi.openSync).not.toHaveBeenCalled();
  });

  test('missing literal chunk fails without enumeration or writing', () => {
    const fixture = makeFullFixture();
    const missingPath = path.resolve(
      CHUNK_BASE_DIRECTORY,
      '2024-07.json.gz'
    );
    fixture.files.delete(missingPath);
    runWithFrozenReportHashes(fixture, () => {
      expect(() => runFixedReceipt({ fsApi: fixture.fsApi })).toThrow(
        expect.objectContaining({ code: 'INPUT_FILE_MISSING' })
      );
    });
    expect(fixture.fsApi.readdirSync).not.toHaveBeenCalled();
    expect(fixture.fsApi.openSync).not.toHaveBeenCalled();
  });
});

describe('compressed gzip header precheck', () => {
  test.each([
    ['minimum length', Buffer.alloc(17, 0)],
    [
      'compression method',
      Buffer.from([0x1f, 0x8b, 0x00, 0x00, ...Buffer.alloc(16)]),
    ],
    [
      'reserved flags',
      Buffer.from([0x1f, 0x8b, 0x08, 0x20, ...Buffer.alloc(16)]),
    ],
  ])('rejects invalid %s before receipt creation', (_label, invalidBytes) => {
    const fixture = makeFullFixture({
      chunkBytes: new Map([['2024-07', invalidBytes]]),
    });
    runWithFrozenReportHashes(fixture, () => {
      expect(() => runFixedReceipt({ fsApi: fixture.fsApi })).toThrow(
        expect.objectContaining({ code: 'GZIP_HEADER_INVALID' })
      );
    });
    expect(fixture.fsApi.openSync).not.toHaveBeenCalled();
  });
});

describe('exact schema, inert serialization, and non-forgeable writer route', () => {
  test('receipt exact-checks all blocked boundaries and integrity fields', () => {
    const { result } = successfulRun();
    expect(validateReceipt(result.report)).toBe(result.report);
    expect(result.report.unresolvedPrerequisites).toEqual({
      failedRangeReplacementLedger:
        'UNRESOLVED_NO_INDEPENDENT_REPLACEMENT_LEDGER',
      independentResearchPriceQuantumTickAttestation:
        'UNRESOLVED_NO_INDEPENDENT_ATTESTATION',
      projectedSeries: 'NOT_BUILT_NOT_HASHED',
    });
    expect(Object.values(result.report.claimBoundary).every(
      (value) => value === false
    )).toBe(true);
    expect(Object.values(result.report.accessBoundary).every(
      (value) => value === false
    )).toBe(true);
    expect(result.report.integrity).toMatchObject({
      againstInputProofCompleted: true,
      contractWithoutToolHashSha256:
        FROZEN_CONTRACT_WITHOUT_TOOL_HASH_SHA256,
      toolSourceSha256: TOOL_SOURCE_SHA256,
      compressedChunkReceiptCount: 18,
      terminalReportReceiptCount: 4,
    });
    expect(result.report.integrity.residualParentJunctionToctou).toMatch(
      /can still be replaced/
    );
  });

  test('rejects fabricated tool receipt, output path, claims, and duplicate hash', () => {
    const { result } = successfulRun();
    const mutations = [
      (report) => {
        report.toolSourceReceipt.sha256 = '0'.repeat(64);
      },
      (report) => {
        report.toolSourceReceipt.byteLength += 1;
      },
      (report) => {
        report.inputContract.outputRelativePath = 'reports/forged.json';
      },
      (report) => {
        report.claimBoundary.edgeClaimed = true;
      },
      (report) => {
        report.integrity.againstInputProofCompleted = false;
      },
      (report) => {
        report.compressedChunkReceipts[1].sha256 =
          report.compressedChunkReceipts[0].sha256;
      },
    ];
    mutations.forEach((mutate) => {
      const report = JSON.parse(JSON.stringify(result.report));
      mutate(report);
      expect(() => validateReceipt(report)).toThrow(
        expect.objectContaining({ code: 'RECEIPT_CONTENT_MISMATCH' })
      );
    });
  });

  test('serializes once, validates an inert snapshot, and ignores later getter mutation', () => {
    const { result } = successfulRun();
    const report = JSON.parse(JSON.stringify(result.report));
    let calls = 0;
    Object.defineProperty(report, 'status', {
      enumerable: true,
      configurable: true,
      get() {
        calls += 1;
        return calls === 1
          ? 'COMPRESSED_BYTE_RECEIPT_FROZEN_PHASE_A_STILL_BLOCKED'
          : 'MUTATED_AFTER_SNAPSHOT';
      },
    });
    const snapshot = snapshotAndValidateReceipt(report);
    expect(calls).toBe(1);
    expect(snapshot.inertReceipt.status).toBe(
      'COMPRESSED_BYTE_RECEIPT_FROZEN_PHASE_A_STILL_BLOCKED'
    );
    expect(JSON.parse(snapshot.payload.toString('utf8'))).toEqual(
      snapshot.inertReceipt
    );
    expect(report.status).toBe('MUTATED_AFTER_SNAPSHOT');
  });

  test('terminal validation cannot accept caller-supplied descriptor semantics', () => {
    expect(validateTerminalReportBytes.length).toBe(2);
    expect(() => validateTerminalReportBytes(99, Buffer.from('{}'))).toThrow(
      expect.objectContaining({ code: 'TERMINAL_REPORT_RANK_UNAUTHORIZED' })
    );
    expect(validateTerminalReportBytes.toString()).toMatch(
      /getFrozenTerminalDescriptor/
    );
  });

  test('output parent realpath is recomputed immediately before fixed wx open', () => {
    const { fixture } = successfulRun();
    const openIndex = fixture.events.findIndex(
      ([operation]) => operation === 'open'
    );
    expect(fixture.events[openIndex - 1]).toEqual([
      'realpath',
      OUTPUT_PARENT,
    ]);
    expect(fixture.events[openIndex]).toEqual([
      'open',
      OUTPUT_PATH,
      'wx',
    ]);
  });
});

describe('contract tamper is rejected before any filesystem operation', () => {
  function runIsolatedTamper(mutator) {
    const contractPath =
      '../scripts/bootstrap-xauusd-m15-round-number-pin-release-input-receipt-contract';
    const toolPath =
      '../scripts/bootstrap-xauusd-m15-round-number-pin-release-input-receipt';
    const tampered = JSON.parse(JSON.stringify(INPUT_RECEIPT_CONTRACT));
    mutator(tampered);
    let isolated;
    jest.isolateModules(() => {
      jest.doMock(contractPath, () => ({
        TOOL_SOURCE_SHA256,
        INPUT_RECEIPT_CONTRACT: tampered,
      }));
      isolated = require(toolPath);
    });
    jest.dontMock(contractPath);
    return isolated;
  }

  test.each([
    [
      'terminal descriptor',
      (contract) => {
        contract.terminalReports[0].expectedFields = [];
      },
    ],
    [
      'output path',
      (contract) => {
        contract.outputRelativePath = '../outside.json';
      },
    ],
    [
      'receipt class',
      (contract) => {
        contract.terminalReports[0].receiptClass = 'FORGED';
      },
    ],
  ])('%s drift fails before first lstat', (_label, mutate) => {
    const isolated = runIsolatedTamper(mutate);
    const fsApi = { lstatSync: jest.fn() };
    expect(() => isolated.runFixedReceipt({ fsApi })).toThrow(
      expect.objectContaining({ code: 'FROZEN_CONTRACT_MISMATCH' })
    );
    expect(fsApi.lstatSync).not.toHaveBeenCalled();
  });
});
