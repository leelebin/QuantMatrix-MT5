'use strict';

// This research identity is terminated. This entry point performs verification only;
// it intentionally cannot download, extract, replace, or reseal any data.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'reports', '_xauusd-comex-price-discovery-lag-v1-data');
const ARCHIVE_PATH = path.join(DATA_DIR, 'frd_sample_futures_GC.zip');
const RAW_DIR = path.join(DATA_DIR, 'raw');
const MANIFEST_PATH = path.join(DATA_DIR, 'manifest.json');
const EXECUTED_SOURCE_ARCHIVE_PATH = path.join(
  ROOT,
  'reports',
  'fetch-xauusd-comex-price-discovery-lag-v1-data-76f2b0eb.js.base64'
);

const EXPECTED = Object.freeze({
  archiveSha256: 'f9a9883dbe37730ce8817458dff40dc19054d26ee86c7c9d5f9d25fb9de2472e',
  archiveBytes: 224368,
  manifestSha256: '5b9417e89fcb03d9d6dbf46ec1cd2d3b27e204f1341817cb65451c12037e9711',
  executedSourceSha256: '76f2b0ebe2b88d1e35742e82f932427468a6b3beb2a9d3773b65100403efe21e',
  sourceUrl: 'https://frd001.s3.us-east-2.amazonaws.com/frd_sample_futures_GC.zip',
  files: Object.freeze([
    { name: 'GC_1day_sample.csv', bytes: 640, sha256: '720954eedc635c1f20b99ac139f29d88c4493ba10fbddb8ebe581cf3906ab859' },
    { name: 'GC_1hour_sample.csv', bytes: 13763, sha256: '903e0f09332d6940eaefe53ee5a851182140459d557652d88da58110c8d0799b' },
    { name: 'GC_1min_sample.csv', bytes: 791839, sha256: '0d954fc74143440bbb7cc2570c42e51a7a1634552062c6fe12c679c2f76862cb' },
    { name: 'GC_30min_sample.csv', bytes: 27359, sha256: '3a28af5629fbd85d8f0936a4964998296067ceab94ec4ef14e303f5b70d1bef9' },
    { name: 'GC_5min_sample.csv', bytes: 161250, sha256: '68abb803cfbd963b16c65dba15c1c75a7fec7321c505b584452a18d1d7aa3007' },
    { name: '_readme_documentation.txt', bytes: 2207, sha256: '7569a63a1ae2fe89e3067c38d720ea53bcfa4b9d40f57690052a432aa1cd47fd' },
  ]),
});

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function readRequired(filePath) {
  if (!fs.existsSync(filePath)) throw new Error(`Terminated evidence is missing: ${filePath}`);
  return fs.readFileSync(filePath);
}

function decodeSourceArchive(filePath) {
  const encoded = readRequired(filePath).toString('ascii').trim();
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
    throw new Error(`Executed source archive is not canonical Base64: ${filePath}`);
  }
  const decoded = Buffer.from(encoded, 'base64');
  if (decoded.toString('base64') !== encoded) {
    throw new Error(`Executed source archive does not round-trip: ${filePath}`);
  }
  return decoded;
}

function verifyTerminatedSeal() {
  const archive = readRequired(ARCHIVE_PATH);
  const manifestBytes = readRequired(MANIFEST_PATH);
  const executedSource = decodeSourceArchive(EXECUTED_SOURCE_ARCHIVE_PATH);
  if (archive.length !== EXPECTED.archiveBytes || sha256(archive) !== EXPECTED.archiveSha256) {
    throw new Error('Terminated GC archive identity changed');
  }
  if (sha256(manifestBytes) !== EXPECTED.manifestSha256) {
    throw new Error('Terminated GC manifest identity changed');
  }
  if (sha256(executedSource) !== EXPECTED.executedSourceSha256) {
    throw new Error('Executed fetch-source identity changed');
  }

  const manifest = JSON.parse(manifestBytes);
  if (manifest.researchId !== 'xauusd-comex-price-discovery-lag-v1-20260721'
    || manifest.sealed !== true
    || manifest.sourceUrl !== EXPECTED.sourceUrl
    || manifest.archive?.sha256 !== EXPECTED.archiveSha256
    || manifest.archive?.bytes !== EXPECTED.archiveBytes) {
    throw new Error('Terminated GC manifest contract changed');
  }
  if (JSON.stringify(manifest.files) !== JSON.stringify(EXPECTED.files)) {
    throw new Error('Terminated GC manifest file set changed');
  }

  const actualNames = fs.readdirSync(RAW_DIR).sort();
  const expectedNames = EXPECTED.files.map((file) => file.name).sort();
  if (JSON.stringify(actualNames) !== JSON.stringify(expectedNames)) {
    throw new Error('Terminated GC raw file set changed');
  }
  for (const expectedFile of EXPECTED.files) {
    if (expectedFile.name.includes('/') || expectedFile.name.includes('\\')) {
      throw new Error(`Unsafe sealed entry name: ${expectedFile.name}`);
    }
    const raw = readRequired(path.join(RAW_DIR, expectedFile.name));
    if (raw.length !== expectedFile.bytes || sha256(raw) !== expectedFile.sha256) {
      throw new Error(`Terminated GC raw file changed: ${expectedFile.name}`);
    }
    const archived = execFileSync('tar', ['-xOf', ARCHIVE_PATH, expectedFile.name], {
      encoding: null,
      maxBuffer: 2 * 1024 * 1024,
      windowsHide: true,
    });
    if (!raw.equals(archived)) {
      throw new Error(`Raw file does not equal its fixed archive entry: ${expectedFile.name}`);
    }
  }
  return {
    status: 'terminated_sealed_verify_only',
    researchId: manifest.researchId,
    manifestSha256: EXPECTED.manifestSha256,
    archiveSha256: EXPECTED.archiveSha256,
    filesVerified: EXPECTED.files.length,
  };
}

if (require.main === module) {
  try {
    console.log(JSON.stringify(verifyTerminatedSeal(), null, 2));
  } catch (error) {
    console.error(error.stack || error.message || error);
    process.exitCode = 1;
  }
}

module.exports = {
  ARCHIVE_PATH,
  DATA_DIR,
  EXPECTED,
  MANIFEST_PATH,
  RAW_DIR,
  verifyTerminatedSeal,
};
