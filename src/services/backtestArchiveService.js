const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const DEFAULT_ARCHIVE_ROOT = 'F:\\sata for codex\\QuantMatrix_MT5_Data_Lake\\backtest_exports';
const DEFAULT_RETENTION_DAYS = 180;

function archiveRoot(options = {}) {
  return options.archiveRoot || process.env.BACKTEST_ARCHIVE_ROOT || DEFAULT_ARCHIVE_ROOT;
}

function hotRoot(options = {}) {
  return options.hotRoot || process.cwd();
}

async function exists(filePath) {
  try { await fs.promises.access(filePath); return true; } catch (_error) { return false; }
}

async function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  const stream = fs.createReadStream(filePath);
  for await (const chunk of stream) hash.update(chunk);
  return hash.digest('hex');
}

async function copyVerified(source, target) {
  await fs.promises.mkdir(path.dirname(target), { recursive: true });
  const temporary = `${target}.${process.pid}.${Date.now()}.tmp`;
  await fs.promises.copyFile(source, temporary);
  const [sourceHash, targetHash] = await Promise.all([sha256File(source), sha256File(temporary)]);
  if (sourceHash !== targetHash) {
    await fs.promises.rm(temporary, { force: true });
    throw new Error(`Archive verification failed for ${source}`);
  }
  await fs.promises.rename(temporary, target).catch(async (error) => {
    if (error.code !== 'EEXIST' && error.code !== 'EPERM') throw error;
    if (await sha256File(target) !== sourceHash) throw error;
    await fs.promises.rm(temporary, { force: true });
  });
  return { sha256: sourceHash, bytes: (await fs.promises.stat(source)).size };
}

async function listFiles(root, suffix = null) {
  const files = [];
  async function visit(current) {
    const entries = await fs.promises.readdir(current, { withFileTypes: true }).catch((error) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) await visit(full);
      else if (!suffix || entry.name.endsWith(suffix)) files.push(full);
    }
  }
  await visit(root);
  return files;
}

async function readManifestHashes(manifestDir) {
  const references = new Set();
  for (const file of await listFiles(manifestDir, '.json')) {
    try {
      const manifest = JSON.parse(await fs.promises.readFile(file, 'utf8'));
      for (const dataset of manifest.datasets || []) {
        for (const chunk of dataset.chunks || []) if (chunk.hash) references.add(chunk.hash);
      }
    } catch (_error) {
      // Corrupt manifests stay visible to snapshot verification and are never used to delete objects.
    }
  }
  return references;
}

function objectHashFromPath(filePath) {
  const match = path.basename(filePath).match(/^([a-f0-9]{64})\.json\.gz$/i);
  return match ? match[1].toLowerCase() : null;
}

async function archiveOldArtifacts({ now = new Date(), retentionDays = DEFAULT_RETENTION_DAYS, ...options } = {}) {
  const targetRoot = archiveRoot(options);
  const targetDrive = path.parse(targetRoot).root || targetRoot;
  const availabilityProbe = options.archiveRoot ? targetRoot : targetDrive;
  if (!await exists(availabilityProbe)) {
    return { status: 'archive_deferred', reason: 'archive_volume_unavailable', archiveRoot: targetRoot, moved: [] };
  }
  const root = hotRoot(options);
  const cutoff = now.getTime() - (Math.max(1, Number(retentionDays) || DEFAULT_RETENTION_DAYS) * 86400000);
  const mappings = [
    [path.join(root, 'data', 'trading', 'backtest_snapshots', 'manifests'), path.join(targetRoot, 'backtest_snapshots', 'manifests')],
    [path.join(root, 'data', 'history', 'research_trial_ledgers'), path.join(targetRoot, 'research_trial_ledgers')],
    [path.join(root, 'data', 'trading', 'backtest_details'), path.join(targetRoot, 'backtest_details')],
    [path.join(root, 'data', 'trading', 'symbol_custom_backtest_details'), path.join(targetRoot, 'symbol_custom_backtest_details')],
  ];
  const moved = [];
  for (const [sourceDir, targetDir] of mappings) {
    for (const source of await listFiles(sourceDir)) {
      const stat = await fs.promises.stat(source);
      if (stat.mtimeMs >= cutoff) continue;
      const target = path.join(targetDir, path.relative(sourceDir, source));
      const verification = await copyVerified(source, target);
      await fs.promises.rm(source, { force: true });
      moved.push({ source, target, ...verification });
    }
  }

  const hotManifestDir = path.join(root, 'data', 'trading', 'backtest_snapshots', 'manifests');
  const archiveManifestDir = path.join(targetRoot, 'backtest_snapshots', 'manifests');
  const hotReferences = await readManifestHashes(hotManifestDir);
  const archiveReferences = await readManifestHashes(archiveManifestDir);
  const hotObjectsDir = path.join(root, 'data', 'trading', 'backtest_snapshots', 'objects');
  for (const source of await listFiles(hotObjectsDir, '.json.gz')) {
    const hash = objectHashFromPath(source);
    if (!hash || hotReferences.has(hash) || !archiveReferences.has(hash)) continue;
    const target = path.join(targetRoot, 'backtest_snapshots', 'objects', hash.slice(0, 2), `${hash}.json.gz`);
    const verification = await copyVerified(source, target);
    await fs.promises.rm(source, { force: true });
    moved.push({ source, target, objectHash: hash, ...verification });
  }
  return { status: 'completed', archiveRoot: targetRoot, cutoff: new Date(cutoff).toISOString(), moved };
}

async function markAndSweepCas({ dryRun = true, minimumAgeDays = 7, ...options } = {}) {
  const root = hotRoot(options);
  const targetRoot = archiveRoot(options);
  const references = new Set([
    ...await readManifestHashes(path.join(root, 'data', 'trading', 'backtest_snapshots', 'manifests')),
    ...await readManifestHashes(path.join(targetRoot, 'backtest_snapshots', 'manifests')),
  ]);
  const cutoff = Date.now() - (Math.max(0, Number(minimumAgeDays) || 0) * 86400000);
  const objectsDir = path.join(root, 'data', 'trading', 'backtest_snapshots', 'objects');
  const candidates = [];
  for (const file of await listFiles(objectsDir, '.json.gz')) {
    const hash = objectHashFromPath(file);
    const stat = await fs.promises.stat(file);
    if (!hash || references.has(hash) || stat.mtimeMs > cutoff) continue;
    candidates.push({ hash, path: file, bytes: stat.size });
    if (!dryRun) await fs.promises.rm(file, { force: true });
  }
  return { dryRun, referencedObjects: references.size, candidates, removed: dryRun ? 0 : candidates.length };
}

module.exports = { DEFAULT_ARCHIVE_ROOT, DEFAULT_RETENTION_DAYS, archiveOldArtifacts, archiveRoot, copyVerified, markAndSweepCas, readManifestHashes, sha256File };
