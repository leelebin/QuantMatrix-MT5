'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const {
  INPUT_RECEIPT_CONTRACT,
  TOOL_SOURCE_SHA256,
} = require(
  './bootstrap-xauusd-m15-round-number-pin-release-input-receipt-contract'
);

const PROJECT_ROOT = path.resolve(__dirname, '..');
const TOOL_SOURCE_PATH = path.resolve(__filename);
const OUTPUT_RELATIVE_PATH =
  'reports/xauusd-m15-round-number-pin-release-exploratory-20260730-input-receipt.json';
const CHUNK_BASE_RELATIVE_PATH =
  'data/trading/historical_candles/XAUUSD/15m';
const OUTPUT_PATH = path.resolve(
  PROJECT_ROOT,
  OUTPUT_RELATIVE_PATH
);
const CHUNK_BASE_DIRECTORY = path.resolve(
  PROJECT_ROOT,
  CHUNK_BASE_RELATIVE_PATH
);

const EXACT_MONTHS = Object.freeze([
  '2024-07',
  '2024-08',
  '2024-09',
  '2024-10',
  '2024-11',
  '2024-12',
  '2025-01',
  '2025-02',
  '2025-03',
  '2025-04',
  '2025-05',
  '2025-06',
  '2025-07',
  '2025-08',
  '2025-09',
  '2025-10',
  '2025-11',
  '2025-12',
]);

const TERMINAL_REPORT_IDENTITY = Object.freeze([
  Object.freeze({
    rank: 1,
    relativePath:
      'reports/nas100-m15-adaptive-trend-pullback-continuation-exploratory-20260730.json',
    sha256:
      'c09234cf67b6d9e4cb74cd4eca01766bb3c61ef1fbb938d9df3997ba71e277e7',
  }),
  Object.freeze({
    rank: 2,
    relativePath:
      'reports/usdchf-m15-accepted-range-break-continuation-exploratory-20260730-phase-a-b.json',
    sha256:
      '7d3bdffc069df8ef629ef2d9e5ca13e163f7cbe087cfbf7202503a4e8628e460',
  }),
  Object.freeze({
    rank: 3,
    relativePath:
      'reports/xtiusd-m15-impulse-exhaustion-reversion-exploratory-20260730-audit-stop.json',
    sha256:
      '470ca9965120e6117e9af6184029b1f05ef984ee66d40c11583b308a6f3d824f',
  }),
  Object.freeze({
    rank: 4,
    relativePath:
      'reports/nas100-m15-volatility-feedback-persistence-exploratory-20260730-data-contract-stop.json',
    sha256:
      '554bef662a58bb7c9c8be48f8b68656c67979e771a8d28f6212de8aca3c999d9',
  }),
]);

const FROZEN_CONTRACT_WITHOUT_TOOL_HASH_SHA256 =
  '0965104b74d5090763f12f3b3944374cb4a631083417839c42690e36bf798dd1';

const RECEIPT_FIELDS = Object.freeze([
  'schemaVersion',
  'receiptKind',
  'contractId',
  'researchId',
  'rank',
  'status',
  'preregistration',
  'toolSourceReceipt',
  'terminalActivationPreflightReceipts',
  'compressedChunkReceipts',
  'inputContract',
  'unresolvedPrerequisites',
  'phaseStatus',
  'accessBoundary',
  'claimBoundary',
  'integrity',
]);

const FIXED_RUN_PROOF = Symbol('XAUUSD_STAGE_0_FIXED_RUN_PROOF');

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    return Object.keys(value)
      .sort()
      .reduce((result, key) => {
        result[key] = canonicalize(value[key]);
        return result;
      }, {});
  }
  return value;
}

function canonicalJson(value) {
  return JSON.stringify(canonicalize(value));
}

function sha256Bytes(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function validateExactKeys(value, expectedKeys, location) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    fail('SCHEMA_MISMATCH', `${location} must be an object`);
  }
  if (
    canonicalJson(Object.keys(value).sort())
    !== canonicalJson([...expectedKeys].sort())
  ) {
    fail('SCHEMA_MISMATCH', `${location} fields differ from exact schema`);
  }
}

function isPathContained(rootPath, candidatePath) {
  const relative = path.relative(rootPath, candidatePath);
  return (
    relative === ''
    || (
      relative !== '..'
      && !relative.startsWith(`..${path.sep}`)
      && !path.isAbsolute(relative)
    )
  );
}

function resolveContainedPath(rootPath, relativePath, label) {
  if (
    typeof relativePath !== 'string'
    || relativePath.length === 0
    || path.isAbsolute(relativePath)
  ) {
    fail('PATH_CONTRACT_VIOLATION', `${label} must be a non-empty relative path`);
  }
  const resolved = path.resolve(rootPath, relativePath);
  if (!isPathContained(rootPath, resolved) || resolved === rootPath) {
    fail('PATH_CONTRACT_VIOLATION', `${label} escapes its frozen root`);
  }
  return resolved;
}

function readRegularNonSymlinkBytes(
  fsApi,
  absolutePath,
  realContainmentRoot,
  label
) {
  let stat;
  try {
    stat = fsApi.lstatSync(absolutePath);
  } catch (error) {
    fail(
      'INPUT_FILE_MISSING',
      `${label} is missing or inaccessible: ${error.code || error.message}`
    );
  }
  if (
    !stat
    || typeof stat.isFile !== 'function'
    || !stat.isFile()
    || (
      typeof stat.isSymbolicLink === 'function'
      && stat.isSymbolicLink()
    )
  ) {
    fail('UNSAFE_INPUT_FILE', `${label} must be a regular non-symlink file`);
  }
  let realPath;
  try {
    realPath = fsApi.realpathSync(absolutePath);
  } catch (error) {
    fail(
      'REALPATH_FAILED',
      `${label} realpath failed: ${error.code || error.message}`
    );
  }
  if (!isPathContained(realContainmentRoot, realPath)) {
    fail('PATH_CONTRACT_VIOLATION', `${label} realpath escapes containment`);
  }
  const bytes = fsApi.readFileSync(realPath);
  if (!Buffer.isBuffer(bytes)) {
    fail('INPUT_BYTES_REQUIRED', `${label} must be read as Buffer bytes`);
  }
  return { bytes, realPath, stat };
}

function assertOutputAbsent(fsApi, outputPath) {
  try {
    fsApi.lstatSync(outputPath);
  } catch (error) {
    if (error && error.code === 'ENOENT') return;
    fail(
      'OUTPUT_PREFLIGHT_FAILED',
      `cannot establish write-once output absence: ${error.code || error.message}`
    );
  }
  fail('WRITE_ONCE_RECEIPT_EXISTS', `write-once receipt exists: ${outputPath}`);
}

function contractWithoutToolHash(contract) {
  return {
    ...contract,
    toolSource: {
      ...contract.toolSource,
      sha256: 'VERIFIED_SEPARATELY_AGAINST_TOOL_BYTES',
    },
  };
}

function validateFixedContract() {
  const contract = INPUT_RECEIPT_CONTRACT;
  const projectedContractSha256 = sha256Bytes(Buffer.from(
    canonicalJson(contractWithoutToolHash(contract)),
    'utf8'
  ));
  if (
    projectedContractSha256
    !== FROZEN_CONTRACT_WITHOUT_TOOL_HASH_SHA256
  ) {
    fail(
      'FROZEN_CONTRACT_MISMATCH',
      'fixed Stage-0 contract content hash mismatch'
    );
  }
  if (
    contract.schemaVersion !== 1
    || contract.contractId
      !== 'XAUUSD_M15_ROUND_NUMBER_PIN_RELEASE_STAGE_0_COMPRESSED_BYTE_RECEIPT_20260730'
    || contract.researchId
      !== 'XAUUSD_M15_ROUND_NUMBER_PIN_RELEASE_EXPLORATORY_20260730'
    || contract.rank !== 5
    || contract.preregistration.activeFallback5ContractSha256
      !== 'be8119052d54ed4ef323200e90428c40ba239560f5fafa0ec98f530404c24db6'
    || contract.preregistration.activeCombinedContractSha256
      !== '03d3599ab4836dfea6acb23961f049337a85745f18d3f520b8c8fbc8e5daaab8'
    || contract.toolSource.relativePath
      !== 'scripts/bootstrap-xauusd-m15-round-number-pin-release-input-receipt.js'
    || contract.toolSource.sha256 !== TOOL_SOURCE_SHA256
    || !Number.isInteger(contract.toolSource.byteLength)
    || contract.toolSource.byteLength <= 0
    || contract.chunkInput.baseDirectory
      !== CHUNK_BASE_RELATIVE_PATH
    || canonicalJson(contract.chunkInput.months) !== canonicalJson(EXACT_MONTHS)
    || contract.outputRelativePath
      !== OUTPUT_RELATIVE_PATH
    || contract.terminalStatus
      !== 'COMPRESSED_BYTE_RECEIPT_FROZEN_PHASE_A_STILL_BLOCKED'
  ) {
    fail('FROZEN_CONTRACT_MISMATCH', 'fixed Stage-0 contract identity mismatch');
  }
  if (
    !Array.isArray(contract.terminalReports)
    || contract.terminalReports.length !== TERMINAL_REPORT_IDENTITY.length
  ) {
    fail(
      'FROZEN_CONTRACT_MISMATCH',
      'terminal report receipt count mismatch'
    );
  }
  TERMINAL_REPORT_IDENTITY.forEach((identity, index) => {
    const descriptor = contract.terminalReports[index];
    if (
      descriptor.rank !== identity.rank
      || descriptor.relativePath !== identity.relativePath
      || descriptor.sha256 !== identity.sha256
    ) {
      fail(
        'FROZEN_CONTRACT_MISMATCH',
      `terminal report ${identity.rank} identity mismatch`
      );
    }
  });
  return contract;
}

function validateLiteralOutputPath() {
  const resolved = resolveContainedPath(
    PROJECT_ROOT,
    OUTPUT_RELATIVE_PATH,
    'fixed output receipt'
  );
  if (
    resolved !== OUTPUT_PATH
    || INPUT_RECEIPT_CONTRACT.outputRelativePath !== OUTPUT_RELATIVE_PATH
  ) {
    fail(
      'OUTPUT_PATH_CONTRACT_MISMATCH',
      'fixed output receipt path mismatch'
    );
  }
  return resolved;
}

function validateToolSource(fsApi, projectRoot, contract) {
  const relativePath = contract.toolSource.relativePath;
  const sourcePath = resolveContainedPath(
    projectRoot,
    relativePath,
    'tool source'
  );
  if (sourcePath !== TOOL_SOURCE_PATH) {
    fail('TOOL_SOURCE_PATH_MISMATCH', 'tool source path is not __filename');
  }
  const realProjectRoot = fsApi.realpathSync(projectRoot);
  const { bytes, realPath } = readRegularNonSymlinkBytes(
    fsApi,
    sourcePath,
    realProjectRoot,
    'tool source'
  );
  const actualSha256 = sha256Bytes(bytes);
  if (actualSha256 !== contract.toolSource.sha256) {
    fail(
      'TOOL_SOURCE_HASH_MISMATCH',
      `tool source SHA-256 mismatch: ${actualSha256}`
    );
  }
  if (bytes.length !== contract.toolSource.byteLength) {
    fail(
      'TOOL_SOURCE_LENGTH_MISMATCH',
      `tool source byte length mismatch: ${bytes.length}`
    );
  }
  return {
    relativePath,
    realPath,
    byteLength: bytes.length,
    sha256: actualSha256,
    verified: true,
  };
}

function getFieldAtPath(value, fieldPath) {
  let current = value;
  for (const segment of fieldPath) {
    if (
      !current
      || typeof current !== 'object'
      || !Object.prototype.hasOwnProperty.call(current, segment)
    ) {
      fail(
        'TERMINAL_REPORT_FIELD_MISMATCH',
        `terminal report field is missing: ${fieldPath.join('.')}`
      );
    }
    current = current[segment];
  }
  return current;
}

function getFrozenTerminalDescriptor(rank) {
  const descriptor = INPUT_RECEIPT_CONTRACT.terminalReports.find(
    (candidate) => candidate.rank === rank
  );
  if (!descriptor) {
    fail(
      'TERMINAL_REPORT_RANK_UNAUTHORIZED',
      `terminal report rank is not frozen: ${rank}`
    );
  }
  return descriptor;
}

function validateTerminalReportBytes(rank, bytes) {
  const descriptor = getFrozenTerminalDescriptor(rank);
  if (!Buffer.isBuffer(bytes)) {
    fail('INPUT_BYTES_REQUIRED', 'terminal report must be Buffer bytes');
  }
  const actualSha256 = sha256Bytes(bytes);
  if (actualSha256 !== descriptor.sha256) {
    fail(
      'TERMINAL_REPORT_HASH_MISMATCH',
      `rank-${descriptor.rank} terminal report SHA-256 mismatch`
    );
  }
  let parsed;
  try {
    parsed = JSON.parse(bytes.toString('utf8'));
  } catch (error) {
    fail(
      'TERMINAL_REPORT_PARSE_FAILED',
      `rank-${descriptor.rank} terminal report is not valid JSON`
    );
  }
  const validatedFields = descriptor.expectedFields.map((expected) => {
    const actual = getFieldAtPath(parsed, expected.path);
    if (canonicalJson(actual) !== canonicalJson(expected.value)) {
      fail(
        'TERMINAL_REPORT_FIELD_MISMATCH',
        `rank-${descriptor.rank} terminal field mismatch: ${expected.path.join('.')}`
      );
    }
    return {
      path: expected.path.join('.'),
      value: actual,
    };
  });
  return {
    rank: descriptor.rank,
    receiptClass: descriptor.receiptClass,
    relativePath: descriptor.relativePath,
    byteLength: bytes.length,
    sha256: actualSha256,
    validatedFields,
  };
}

function collectTerminalActivationPreflightReceipts(
  fsApi,
  projectRoot,
  realProjectRoot
) {
  return INPUT_RECEIPT_CONTRACT.terminalReports.map((descriptor) => {
    const reportPath = resolveContainedPath(
      projectRoot,
      descriptor.relativePath,
      `rank-${descriptor.rank} terminal report`
    );
    const { bytes } = readRegularNonSymlinkBytes(
      fsApi,
      reportPath,
      realProjectRoot,
      `rank-${descriptor.rank} terminal report`
    );
    return validateTerminalReportBytes(descriptor.rank, bytes);
  });
}

function validateChunkBaseDirectory(
  fsApi,
  projectRoot,
  realProjectRoot,
  relativeBaseDirectory
) {
  const baseDirectory = resolveContainedPath(
    projectRoot,
    relativeBaseDirectory,
    'compressed chunk base directory'
  );
  let stat;
  try {
    stat = fsApi.lstatSync(baseDirectory);
  } catch (error) {
    fail(
      'CHUNK_BASE_MISSING',
      `compressed chunk base directory is inaccessible: ${
        error.code || error.message
      }`
    );
  }
  if (
    !stat
    || typeof stat.isDirectory !== 'function'
    || !stat.isDirectory()
    || (
      typeof stat.isSymbolicLink === 'function'
      && stat.isSymbolicLink()
    )
  ) {
    fail(
      'UNSAFE_CHUNK_BASE',
      'compressed chunk base must be a non-symlink directory'
    );
  }
  const realBaseDirectory = fsApi.realpathSync(baseDirectory);
  if (!isPathContained(realProjectRoot, realBaseDirectory)) {
    fail(
      'PATH_CONTRACT_VIOLATION',
      'compressed chunk base realpath escapes the project'
    );
  }
  return { baseDirectory, realBaseDirectory };
}

function normalizeStatInteger(value, fieldName, month) {
  if (typeof value === 'bigint') {
    if (value < 0n) {
      fail(
        'CHUNK_FILE_IDENTITY_UNAVAILABLE',
        `compressed chunk ${month} has invalid ${fieldName}`
      );
    }
    return value.toString();
  }
  if (!Number.isSafeInteger(value) || value < 0) {
    fail(
      'CHUNK_FILE_IDENTITY_UNAVAILABLE',
      `compressed chunk ${month} has invalid ${fieldName}`
    );
  }
  return String(value);
}

function normalizeChunkFileIdentity(stat, month) {
  const device = normalizeStatInteger(stat.dev, 'device', month);
  const inode = normalizeStatInteger(stat.ino, 'inode', month);
  const linkCount = normalizeStatInteger(stat.nlink, 'link count', month);
  if (linkCount !== '1') {
    fail(
      'CHUNK_HARDLINK_REJECTED',
      `compressed chunk ${month} link count must be exactly one`
    );
  }
  return { device, inode, linkCount };
}

function readCompressedChunkReceipt(
  fsApi,
  baseDirectory,
  realBaseDirectory,
  month
) {
  if (!EXACT_MONTHS.includes(month)) {
    fail('MONTH_CONTRACT_VIOLATION', `unauthorized month: ${month}`);
  }
  const fileName = `${month}.json.gz`;
  const chunkPath = resolveContainedPath(
    baseDirectory,
    fileName,
    `compressed chunk ${month}`
  );
  const { bytes, realPath, stat } = readRegularNonSymlinkBytes(
    fsApi,
    chunkPath,
    realBaseDirectory,
    `compressed chunk ${month}`
  );
  if (
    bytes.length < 18
    || bytes[0] !== 0x1f
    || bytes[1] !== 0x8b
    || bytes[2] !== 0x08
    || (bytes[3] & 0xe0) !== 0
  ) {
    fail(
      'GZIP_HEADER_INVALID',
      `compressed chunk ${month} lacks a structurally plausible gzip header`
    );
  }
  const filesystemIdentity = normalizeChunkFileIdentity(stat, month);
  return {
    month,
    relativePath: path.posix.join(
      INPUT_RECEIPT_CONTRACT.chunkInput.baseDirectory,
      fileName
    ),
    realPath,
    byteLength: bytes.length,
    sha256: sha256Bytes(bytes),
    gzipHeaderVerified: true,
    filesystemIdentity,
  };
}

function collectCompressedChunkReceipts(
  fsApi,
  baseDirectory,
  realBaseDirectory,
  months
) {
  const receipts = months.map((month) => readCompressedChunkReceipt(
    fsApi,
    baseDirectory,
    realBaseDirectory,
    month
  ));
  const realPaths = new Set(receipts.map((receipt) => receipt.realPath));
  if (realPaths.size !== receipts.length) {
    fail(
      'DUPLICATE_CHUNK_REALPATH',
      'two literal month paths resolve to the same compressed file'
    );
  }
  const fileIdentities = new Set(receipts.map((receipt) => (
    `${receipt.filesystemIdentity.device}:${receipt.filesystemIdentity.inode}`
  )));
  if (fileIdentities.size !== receipts.length) {
    fail(
      'DUPLICATE_CHUNK_FILE_IDENTITY',
      'two literal month paths share one device/inode identity'
    );
  }
  return receipts;
}

function buildReceipt({
  toolSourceReceipt,
  terminalActivationPreflightReceipts,
  compressedChunkReceipts,
}) {
  const contract = INPUT_RECEIPT_CONTRACT;
  return {
    schemaVersion: 1,
    receiptKind:
      'XAUUSD_M15_STAGE_0_COMPRESSED_BYTE_RECEIPT_WRITE_ONCE',
    contractId: contract.contractId,
    researchId: contract.researchId,
    rank: contract.rank,
    status: contract.terminalStatus,
    preregistration: { ...contract.preregistration },
    toolSourceReceipt: { ...toolSourceReceipt },
    terminalActivationPreflightReceipts:
      terminalActivationPreflightReceipts.map((receipt) => ({
        ...receipt,
        validatedFields: receipt.validatedFields.map((field) => ({ ...field })),
      })),
    compressedChunkReceipts: compressedChunkReceipts.map((receipt) => ({
      month: receipt.month,
      relativePath: receipt.relativePath,
      byteLength: receipt.byteLength,
      sha256: receipt.sha256,
      gzipHeaderVerified: receipt.gzipHeaderVerified,
      filesystemIdentity: { ...receipt.filesystemIdentity },
    })),
    inputContract: {
      baseDirectory: contract.chunkInput.baseDirectory,
      months: [...contract.chunkInput.months],
      pathConstruction:
        'EXACT_LITERAL_MONTH_PATHS_NO_ENUMERATION_NO_MANIFEST',
      compressedBytesOnly: true,
      outputRelativePath: contract.outputRelativePath,
      cliOrEnvironmentOverridesAllowed: false,
    },
    unresolvedPrerequisites: { ...contract.unresolvedPrerequisites },
    phaseStatus: { ...contract.phaseStatus },
    accessBoundary: {
      directoryEnumerationPerformed: false,
      manifestRead: false,
      compressedBytesDecompressed: false,
      chunkJsonParsed: false,
      candleProjectionPerformed: false,
      outcomeFieldsRead: false,
      sealed2026BytesRead: false,
    },
    claimBoundary: { ...contract.claimBoundary },
    integrity: {
      contractWithoutToolHashSha256:
        FROZEN_CONTRACT_WITHOUT_TOOL_HASH_SHA256,
      toolSourceSha256: contract.toolSource.sha256,
      toolSourceByteLength: contract.toolSource.byteLength,
      terminalReportReceiptCount: 4,
      compressedChunkReceiptCount: 18,
      againstInputProofCompleted: true,
      serializationBoundary:
        'SERIALIZE_ONCE_PARSE_VALIDATE_INERT_SNAPSHOT_WRITE_EXACT_BYTES',
      outputParentPolicy:
        'LSTAT_NON_SYMLINK_THEN_REALPATH_RECHECK_IMMEDIATELY_BEFORE_WX',
      residualParentJunctionToctou:
        'A parent path component can still be replaced between the final realpath check and wx; no atomic directory-handle guarantee is claimed.',
    },
  };
}

function validateReceipt(report) {
  const contract = INPUT_RECEIPT_CONTRACT;
  validateExactKeys(report, RECEIPT_FIELDS, 'receipt');
  validateExactKeys(report.preregistration, [
    'preregistrationId',
    'activeFallback5ContractSha256',
    'activeCombinedContractSha256',
  ], 'receipt.preregistration');
  validateExactKeys(report.toolSourceReceipt, [
    'relativePath',
    'realPath',
    'byteLength',
    'sha256',
    'verified',
  ], 'receipt.toolSourceReceipt');
  validateExactKeys(report.inputContract, [
    'baseDirectory',
    'months',
    'pathConstruction',
    'compressedBytesOnly',
    'outputRelativePath',
    'cliOrEnvironmentOverridesAllowed',
  ], 'receipt.inputContract');
  validateExactKeys(
    report.unresolvedPrerequisites,
    Object.keys(contract.unresolvedPrerequisites),
    'receipt.unresolvedPrerequisites'
  );
  validateExactKeys(
    report.phaseStatus,
    ['phaseA', 'phaseB', 'phaseC'],
    'receipt.phaseStatus'
  );
  validateExactKeys(report.accessBoundary, [
    'directoryEnumerationPerformed',
    'manifestRead',
    'compressedBytesDecompressed',
    'chunkJsonParsed',
    'candleProjectionPerformed',
    'outcomeFieldsRead',
    'sealed2026BytesRead',
  ], 'receipt.accessBoundary');
  validateExactKeys(
    report.claimBoundary,
    Object.keys(contract.claimBoundary),
    'receipt.claimBoundary'
  );
  validateExactKeys(report.integrity, [
    'contractWithoutToolHashSha256',
    'toolSourceSha256',
    'toolSourceByteLength',
    'terminalReportReceiptCount',
    'compressedChunkReceiptCount',
    'againstInputProofCompleted',
    'serializationBoundary',
    'outputParentPolicy',
    'residualParentJunctionToctou',
  ], 'receipt.integrity');
  if (
    report.schemaVersion !== 1
    || report.receiptKind
      !== 'XAUUSD_M15_STAGE_0_COMPRESSED_BYTE_RECEIPT_WRITE_ONCE'
    || report.contractId !== contract.contractId
    || report.researchId !== contract.researchId
    || report.rank !== 5
    || report.status
      !== 'COMPRESSED_BYTE_RECEIPT_FROZEN_PHASE_A_STILL_BLOCKED'
    || canonicalJson(report.preregistration)
      !== canonicalJson(contract.preregistration)
    || canonicalJson(report.inputContract.months)
      !== canonicalJson(EXACT_MONTHS)
    || report.inputContract.baseDirectory
      !== CHUNK_BASE_RELATIVE_PATH
    || report.inputContract.pathConstruction
      !== 'EXACT_LITERAL_MONTH_PATHS_NO_ENUMERATION_NO_MANIFEST'
    || report.inputContract.compressedBytesOnly !== true
    || report.inputContract.outputRelativePath
      !== contract.outputRelativePath
    || report.inputContract.cliOrEnvironmentOverridesAllowed !== false
    || canonicalJson(report.unresolvedPrerequisites)
      !== canonicalJson(contract.unresolvedPrerequisites)
    || canonicalJson(report.phaseStatus)
      !== canonicalJson({
        phaseA: 'NOT_RUN',
        phaseB: 'NOT_RUN',
        phaseC: 'NOT_RUN',
      })
    || Object.values(report.accessBoundary).some((value) => value !== false)
    || Object.values(report.claimBoundary).some((value) => value !== false)
  ) {
    fail('RECEIPT_CONTENT_MISMATCH', 'receipt violates its frozen boundary');
  }
  if (
    report.toolSourceReceipt.relativePath !== contract.toolSource.relativePath
    || report.toolSourceReceipt.realPath !== TOOL_SOURCE_PATH
    || report.toolSourceReceipt.byteLength !== contract.toolSource.byteLength
    || report.toolSourceReceipt.sha256 !== contract.toolSource.sha256
    || report.toolSourceReceipt.verified !== true
  ) {
    fail(
      'RECEIPT_CONTENT_MISMATCH',
      'receipt tool source identity mismatch'
    );
  }
  if (
    report.integrity.contractWithoutToolHashSha256
      !== FROZEN_CONTRACT_WITHOUT_TOOL_HASH_SHA256
    || report.integrity.toolSourceSha256 !== contract.toolSource.sha256
    || report.integrity.toolSourceByteLength !== contract.toolSource.byteLength
    || report.integrity.terminalReportReceiptCount !== 4
    || report.integrity.compressedChunkReceiptCount !== 18
    || report.integrity.againstInputProofCompleted !== true
    || report.integrity.serializationBoundary
      !== 'SERIALIZE_ONCE_PARSE_VALIDATE_INERT_SNAPSHOT_WRITE_EXACT_BYTES'
    || report.integrity.outputParentPolicy
      !== 'LSTAT_NON_SYMLINK_THEN_REALPATH_RECHECK_IMMEDIATELY_BEFORE_WX'
    || report.integrity.residualParentJunctionToctou
      !== 'A parent path component can still be replaced between the final realpath check and wx; no atomic directory-handle guarantee is claimed.'
  ) {
    fail(
      'RECEIPT_CONTENT_MISMATCH',
      'receipt integrity proof fields mismatch'
    );
  }
  if (
    !Array.isArray(report.terminalActivationPreflightReceipts)
    || report.terminalActivationPreflightReceipts.length !== 4
  ) {
    fail(
      'RECEIPT_CONTENT_MISMATCH',
      'receipt requires four terminal activation preflight receipts'
    );
  }
  report.terminalActivationPreflightReceipts.forEach((receipt, index) => {
    validateExactKeys(receipt, [
      'rank',
      'receiptClass',
      'relativePath',
      'byteLength',
      'sha256',
      'validatedFields',
    ], `receipt.terminalActivationPreflightReceipts[${index}]`);
    const descriptor = contract.terminalReports[index];
    if (
      receipt.rank !== descriptor.rank
      || receipt.receiptClass !== descriptor.receiptClass
      || receipt.relativePath !== descriptor.relativePath
      || receipt.sha256 !== descriptor.sha256
      || !Number.isInteger(receipt.byteLength)
      || receipt.byteLength <= 0
      || canonicalJson(receipt.validatedFields)
        !== canonicalJson(descriptor.expectedFields.map((field) => ({
          path: field.path.join('.'),
          value: field.value,
        })))
    ) {
      fail(
        'RECEIPT_CONTENT_MISMATCH',
        `terminal activation receipt ${index} mismatch`
      );
    }
  });
  if (
    !Array.isArray(report.compressedChunkReceipts)
    || report.compressedChunkReceipts.length !== EXACT_MONTHS.length
  ) {
    fail(
      'RECEIPT_CONTENT_MISMATCH',
      'receipt requires exactly 18 compressed chunk receipts'
    );
  }
  report.compressedChunkReceipts.forEach((receipt, index) => {
    validateExactKeys(receipt, [
      'month',
      'relativePath',
      'byteLength',
      'sha256',
      'gzipHeaderVerified',
      'filesystemIdentity',
    ], `receipt.compressedChunkReceipts[${index}]`);
    validateExactKeys(receipt.filesystemIdentity, [
      'device',
      'inode',
      'linkCount',
    ], `receipt.compressedChunkReceipts[${index}].filesystemIdentity`);
    const month = EXACT_MONTHS[index];
    if (
      receipt.month !== month
      || receipt.relativePath
        !== `data/trading/historical_candles/XAUUSD/15m/${month}.json.gz`
      || !Number.isInteger(receipt.byteLength)
      || receipt.byteLength < 18
      || !/^[a-f0-9]{64}$/.test(receipt.sha256)
      || receipt.gzipHeaderVerified !== true
      || !/^\d+$/.test(receipt.filesystemIdentity.device)
      || !/^\d+$/.test(receipt.filesystemIdentity.inode)
      || receipt.filesystemIdentity.linkCount !== '1'
    ) {
      fail(
        'RECEIPT_CONTENT_MISMATCH',
        `compressed chunk receipt ${month} mismatch`
      );
    }
  });
  const terminalRanks = report.terminalActivationPreflightReceipts.map(
    (receipt) => receipt.rank
  );
  const terminalPaths = report.terminalActivationPreflightReceipts.map(
    (receipt) => receipt.relativePath
  );
  const terminalHashes = report.terminalActivationPreflightReceipts.map(
    (receipt) => receipt.sha256
  );
  const chunkPaths = report.compressedChunkReceipts.map(
    (receipt) => receipt.relativePath
  );
  const chunkHashes = report.compressedChunkReceipts.map(
    (receipt) => receipt.sha256
  );
  const chunkIdentities = report.compressedChunkReceipts.map(
    (receipt) => (
      `${receipt.filesystemIdentity.device}:${
        receipt.filesystemIdentity.inode
      }`
    )
  );
  [
    ['terminal ranks', terminalRanks],
    ['terminal paths', terminalPaths],
    ['terminal hashes', terminalHashes],
    ['compressed chunk paths', chunkPaths],
    ['compressed chunk hashes', chunkHashes],
    ['compressed chunk file identities', chunkIdentities],
  ].forEach(([label, values]) => {
    if (new Set(values).size !== values.length) {
      fail('RECEIPT_CONTENT_MISMATCH', `${label} must be unique`);
    }
  });
  return report;
}

function snapshotAndValidateReceipt(report) {
  let serialized;
  try {
    serialized = JSON.stringify(report, null, 2);
  } catch (error) {
    fail(
      'RECEIPT_SERIALIZATION_FAILED',
      `receipt serialization failed: ${error.message}`
    );
  }
  if (typeof serialized !== 'string') {
    fail('RECEIPT_SERIALIZATION_FAILED', 'receipt did not serialize to JSON');
  }
  const payload = Buffer.from(`${serialized}\n`, 'utf8');
  let inertReceipt;
  try {
    inertReceipt = JSON.parse(payload.toString('utf8'));
  } catch (error) {
    fail(
      'RECEIPT_SNAPSHOT_PARSE_FAILED',
      `serialized receipt snapshot is invalid: ${error.message}`
    );
  }
  validateReceipt(inertReceipt);
  return { payload, inertReceipt };
}

function createFixedRunProof(report) {
  const snapshot = snapshotAndValidateReceipt(report);
  return {
    [FIXED_RUN_PROOF]: true,
    ...snapshot,
  };
}

function writeFixedRunProof(fsApi, proof, realProjectRoot) {
  if (!proof || proof[FIXED_RUN_PROOF] !== true) {
    fail(
      'AGAINST_INPUT_PROOF_REQUIRED',
      'only an internal fixed-run proof may reach the writer'
    );
  }
  const outputParent = path.dirname(OUTPUT_PATH);
  let parentStat;
  try {
    parentStat = fsApi.lstatSync(outputParent);
  } catch (error) {
    fail(
      'OUTPUT_PARENT_INVALID',
      `output parent is inaccessible: ${error.code || error.message}`
    );
  }
  if (
    !parentStat
    || typeof parentStat.isDirectory !== 'function'
    || !parentStat.isDirectory()
    || (
      typeof parentStat.isSymbolicLink === 'function'
      && parentStat.isSymbolicLink()
    )
  ) {
    fail(
      'OUTPUT_PARENT_INVALID',
      'output parent must be a non-symlink directory'
    );
  }
  /*
   * Residual risk: an ancestor junction can still be replaced between this
   * final realpath check and wx. Recomputing immediately before open narrows
   * that TOCTOU window but cannot provide a directory-handle atomicity claim.
   */
  const realOutputParent = fsApi.realpathSync(outputParent);
  if (!isPathContained(realProjectRoot, realOutputParent)) {
    fail('PATH_CONTRACT_VIOLATION', 'output parent escapes project root');
  }
  let descriptor;
  try {
    descriptor = fsApi.openSync(OUTPUT_PATH, 'wx');
    fsApi.writeFileSync(descriptor, proof.payload);
  } catch (error) {
    if (error && error.code === 'EEXIST') {
      fail(
        'WRITE_ONCE_RECEIPT_EXISTS',
        `write-once receipt exists: ${OUTPUT_PATH}`
      );
    }
    throw error;
  } finally {
    if (descriptor !== undefined) fsApi.closeSync(descriptor);
  }
  return {
    outputPath: OUTPUT_PATH,
    byteLength: proof.payload.length,
    sha256: sha256Bytes(proof.payload),
  };
}

function runFixedReceipt({ fsApi = fs } = {}) {
  /*
   * Pure-memory contract and literal path validation occur before the first
   * explicit filesystem operation.
   */
  const contract = validateFixedContract();
  const fixedOutputPath = validateLiteralOutputPath();

  /*
   * This preflight is intentionally the first explicit filesystem operation.
   * No source, terminal-report, or compressed-chunk bytes are touched first.
   */
  assertOutputAbsent(fsApi, fixedOutputPath);
  const realProjectRoot = fsApi.realpathSync(PROJECT_ROOT);

  /*
   * The separately pinned source identity is checked before any terminal
   * report or compressed chunk is opened.
   */
  const toolSourceReceipt = validateToolSource(
    fsApi,
    PROJECT_ROOT,
    contract
  );

  /*
   * Terminal reports are activation preflight only. Only their frozen terminal
   * fields are projected into the receipt; the chunk route below never parses
   * or receives report objects.
   */
  const terminalActivationPreflightReceipts =
    collectTerminalActivationPreflightReceipts(
      fsApi,
      PROJECT_ROOT,
      realProjectRoot
    );

  const {
    baseDirectory,
    realBaseDirectory,
  } = validateChunkBaseDirectory(
    fsApi,
    PROJECT_ROOT,
    realProjectRoot,
    contract.chunkInput.baseDirectory
  );
  const compressedChunkReceipts = collectCompressedChunkReceipts(
    fsApi,
    baseDirectory,
    realBaseDirectory,
    contract.chunkInput.months
  );

  const againstInputProof = createFixedRunProof(buildReceipt({
    toolSourceReceipt,
    terminalActivationPreflightReceipts,
    compressedChunkReceipts,
  }));
  return {
    report: againstInputProof.inertReceipt,
    writeReceipt: writeFixedRunProof(
      fsApi,
      againstInputProof,
      realProjectRoot
    ),
  };
}

if (require.main === module) {
  const result = runFixedReceipt();
  process.stdout.write(`${JSON.stringify({
    researchId: result.report.researchId,
    status: result.report.status,
    phaseStatus: result.report.phaseStatus,
    output: result.writeReceipt,
  }, null, 2)}\n`);
}

module.exports = {
  runFixedReceipt,
  __testOnly: Object.freeze({
    PROJECT_ROOT,
    TOOL_SOURCE_PATH,
    OUTPUT_RELATIVE_PATH,
    OUTPUT_PATH,
    CHUNK_BASE_RELATIVE_PATH,
    CHUNK_BASE_DIRECTORY,
    EXACT_MONTHS,
    TERMINAL_REPORT_IDENTITY,
    FROZEN_CONTRACT_WITHOUT_TOOL_HASH_SHA256,
    RECEIPT_FIELDS,
    canonicalize,
    canonicalJson,
    sha256Bytes,
    validateExactKeys,
    isPathContained,
    resolveContainedPath,
    readRegularNonSymlinkBytes,
    assertOutputAbsent,
    contractWithoutToolHash,
    validateFixedContract,
    validateLiteralOutputPath,
    validateToolSource,
    getFieldAtPath,
    getFrozenTerminalDescriptor,
    validateTerminalReportBytes,
    collectTerminalActivationPreflightReceipts,
    validateChunkBaseDirectory,
    normalizeStatInteger,
    normalizeChunkFileIdentity,
    readCompressedChunkReceipt,
    collectCompressedChunkReceipts,
    buildReceipt,
    validateReceipt,
    snapshotAndValidateReceipt,
  }),
};
