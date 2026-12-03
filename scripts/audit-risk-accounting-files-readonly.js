'use strict';

// Opt-in offline command. No default paths, dotenv, DB autoload, broker or writes.
const { createRiskAccountingFileReaders } = require('../src/services/riskAccountingFileReaders');
const { RiskAccountingSourceInventory } = require('../src/services/riskAccountingSourceInventory');

async function auditDeclaredFiles(options) {
  const readers = createRiskAccountingFileReaders(options);
  const observations = {};
  const wrapped = Object.fromEntries(Object.entries(readers).map(([family, read]) => [family, async () => {
    if (!observations[family]) observations[family] = [];
    try {
      const source = await read();
      observations[family].push({ status: 'OBSERVED', rows: source.rows.length,
        storageState: source.storageState, sourceId: source.sourceId, provenance: source.provenance });
      return source;
    } catch (error) {
      observations[family].push({ status: 'UNAVAILABLE', code: error.code });
      throw error;
    }
  }]));
  const result = await new RiskAccountingSourceInventory({ readers: wrapped }).inspect();
  const counts = new Map();
  for (const issue of result.issues) {
    const key = JSON.stringify([issue.family, issue.code, issue.detailCode || null]);
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return { version: 'risk_accounting_declared_file_audit_v1',
    verdict: result.localConsistencyVerified ? 'LOCAL_LINKS_CONSISTENT_COVERAGE_UNPROVEN' : 'NEEDS_REVIEW',
    scope: 'EXPLICIT_SIX_PRIMARY_FILES_AND_ONE_ARCHIVE_DIRECTORY_ONLY',
    observedAtUtc: new Date().toISOString(), inventorySha256: result.inventorySha256,
    counts: result.counts, receipts: result.receipts, observations,
    issues: [...counts].map(([key, count]) => {
      const [family, code, detailCode] = JSON.parse(key);
      return { family, code, ...(detailCode ? { detailCode } : {}), count };
    }),
    scanStable: result.scanStable, localConsistencyVerified: result.localConsistencyVerified,
    effectiveConfigurationVerified: false, legacyAndRecoverySourcesVerified: false,
    atomicSnapshotVerified: false, sourceCoverageVerified: false, brokerUniverseVerified: false,
    cutoverVerified: false, entryAuthorized: false };
}

function parseArgs(args) {
  const options = {};
  const names = { '--trading-dir': 'tradingDir', '--archive-dir': 'archiveDir' };
  for (let i = 0; i < args.length; i += 2) {
    const key = Object.hasOwn(names, args[i]) ? names[args[i]] : null;
    if (!key || options[key] !== undefined || !args[i + 1] || args[i + 1].startsWith('--')) {
      throw Object.assign(new Error('AUDIT_ARGUMENTS_INVALID'), { code: 'AUDIT_ARGUMENTS_INVALID' });
    }
    options[key] = args[i + 1];
  }
  if (!options.tradingDir || !options.archiveDir) {
    throw Object.assign(new Error('AUDIT_EXPLICIT_PATHS_REQUIRED'), { code: 'AUDIT_EXPLICIT_PATHS_REQUIRED' });
  }
  return options;
}

if (require.main === module) {
  Promise.resolve().then(() => auditDeclaredFiles(parseArgs(process.argv.slice(2))))
    .then((result) => {
      process.stdout.write(JSON.stringify(result, null, 2) + '\n');
      process.exitCode = result.localConsistencyVerified ? 0 : 1;
    }).catch((error) => {
      const code = /^(?:FILE_|AUDIT_)[A-Z_]+$/.test(error.code || '') && error.message === error.code
        ? error.code : 'AUDIT_FAILED';
      process.stdout.write(JSON.stringify({ verdict: 'NEEDS_REVIEW', code, entryAuthorized: false }) + '\n');
      process.exitCode = 1;
    });
}

module.exports = { auditDeclaredFiles, parseArgs };
