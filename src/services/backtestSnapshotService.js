const crypto = require('crypto');
const { sourceEpochFields } = require('../utils/candleTimeLineage');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const candleStore = require('./historicalCandleStore');
const dataQualityService = require('./backtestDataQualityService');
const researchIoQueueService = require('./researchIoQueueService');

const SNAPSHOT_SCHEMA_VERSION = 2;
const SNAPSHOT_FINALITY_CONTRACT = 'mt5_closed_bars_v1';
const LEGACY_UNVERIFIED_STATUS = 'legacy_unverified';
const STRICT_EXECUTABLE_RUN_TYPES = new Set([
  'single',
  'optimizer',
  'symbolCustom',
  'symbolCustomOptimizer',
  'batch_dataset',
  'batch_combination_dataset',
  'batch_symbol_custom',
]);
const DEFAULT_STORE_DIR = process.env.NODE_ENV === 'test'
  ? path.join(os.tmpdir(), 'qm-backtest-snapshots-' + crypto.randomUUID())
  : path.join(process.cwd(), 'data', 'trading', 'backtest_snapshots');
const DEFAULT_ARCHIVE_ROOT = 'F:\\sata for codex\\QuantMatrix_MT5_Data_Lake\\backtest_exports';

function getStoreDir(options = {}) {
  return options.storeDir || process.env.BACKTEST_SNAPSHOT_STORE_DIR || DEFAULT_STORE_DIR;
}

function getObjectPath(hash, options = {}) {
  return path.join(getStoreDir(options), 'objects', hash.slice(0, 2), `${hash}.json.gz`);
}

function getManifestPath(snapshotId, options = {}) {
  return path.join(getStoreDir(options), 'manifests', `${snapshotId}.json`);
}

function getArchiveRoot(options = {}) {
  return options.archiveRoot || process.env.BACKTEST_ARCHIVE_ROOT || DEFAULT_ARCHIVE_ROOT;
}

function getArchivedManifestPath(snapshotId, options = {}) {
  return path.join(getArchiveRoot(options), 'backtest_snapshots', 'manifests', `${snapshotId}.json`);
}

function getArchivedObjectPath(hash, options = {}) {
  return path.join(getArchiveRoot(options), 'backtest_snapshots', 'objects', hash.slice(0, 2), `${hash}.json.gz`);
}

function canonicalizeCandle(candle = {}) {
  const rawTime = candle.time ?? candle.timestamp ?? candle.date ?? candle.datetime;
  const timeMs = dataQualityService.toTimeMs(rawTime);
  if (!Number.isFinite(timeMs)) return null;
  const sourceEpochCandidate = candle.sourceEpoch ?? candle.rawEpoch ?? candle.epoch
    ?? (typeof rawTime === 'number' ? rawTime : null);
  const canonical = {
    time: new Date(timeMs).toISOString(),
    canonicalEpochUtc: Math.floor(timeMs / 1000),
    open: Number(candle.open),
    high: Number(candle.high),
    low: Number(candle.low),
    close: Number(candle.close),
    volume: Number(candle.volume ?? candle.tickVolume ?? candle.tick_volume ?? 0),
  };
  Object.assign(canonical, sourceEpochFields(sourceEpochCandidate, candle.sourceEpochUnit));
  if (candle.tickVolume != null || candle.tick_volume != null) canonical.tickVolume = Number(candle.tickVolume ?? candle.tick_volume);
  if (candle.spread != null && Number.isFinite(Number(candle.spread))) canonical.spread = Number(candle.spread);
  if (candle.spreadPrice != null && Number.isFinite(Number(candle.spreadPrice))) canonical.spreadPrice = Number(candle.spreadPrice);
  return canonical;
}

function canonicalizeCandles(candles = []) {
  return (Array.isArray(candles) ? candles : [])
    .map(canonicalizeCandle)
    .filter(Boolean)
    .sort((left, right) => left.canonicalEpochUtc - right.canonicalEpochUtc);
}

function monthKey(time) {
  return String(time).slice(0, 7);
}

function inspectSnapshotFinality(manifest = {}) {
  const schemaVersion = Number(manifest.schemaVersion);
  const datasets = Array.isArray(manifest.datasets) ? manifest.datasets : [];
  const issues = [];

  if (!Number.isFinite(schemaVersion) || schemaVersion < SNAPSHOT_SCHEMA_VERSION) {
    issues.push({
      code: 'legacy_snapshot_schema',
      schemaVersion: Number.isFinite(schemaVersion) ? schemaVersion : null,
      requiredSchemaVersion: SNAPSHOT_SCHEMA_VERSION,
    });
  }
  if (datasets.length === 0) {
    issues.push({ code: 'snapshot_datasets_missing' });
  }
  datasets.forEach((dataset, index) => {
    const finality = dataset?.finality;
    if (finality?.contract !== SNAPSHOT_FINALITY_CONTRACT || finality?.closedOnly !== true) {
      issues.push({
        code: 'snapshot_finality_unverified',
        datasetIndex: index,
        role: dataset?.role || null,
        contract: finality?.contract || null,
        closedOnly: finality?.closedOnly === true,
      });
    }
  });

  const verified = issues.length === 0;
  return {
    contract: SNAPSHOT_FINALITY_CONTRACT,
    requiredSchemaVersion: SNAPSHOT_SCHEMA_VERSION,
    verified,
    status: verified ? 'verified' : LEGACY_UNVERIFIED_STATUS,
    issues,
  };
}

function buildSnapshotContentIdentity(manifest = {}) {
  const core = {
    schemaVersion: manifest.schemaVersion,
    dataPolicy: manifest.dataPolicy,
    datasets: manifest.datasets,
    validity: manifest.validity,
    timeContract: manifest.timeContract,
  };
  return dataQualityService.sha256(core);
}

function applyFinalityGate(validity, snapshotLike = {}, { strict = false } = {}) {
  const finality = inspectSnapshotFinality(snapshotLike);
  if (finality.verified) {
    return { ...validity, finality };
  }

  const finalityIssue = {
    code: 'snapshot_finality_unverified',
    message: `Snapshot is not proven to contain only closed MT5 bars under ${SNAPSHOT_FINALITY_CONTRACT}.`,
  };
  return {
    ...validity,
    ...(strict ? { status: 'invalid_data', valid: false } : {}),
    promotionEligible: false,
    errors: strict
      ? [...(validity.errors || []), finalityIssue]
      : (validity.errors || []),
    warnings: strict
      ? (validity.warnings || [])
      : [...(validity.warnings || []), finalityIssue],
    finality,
  };
}

async function gzipJson(value) {
  const payload = Buffer.from(dataQualityService.stableStringify(value), 'utf8');
  return new Promise((resolve, reject) => zlib.gzip(payload, (error, result) => (error ? reject(error) : resolve(result))));
}

async function gunzipJson(payload) {
  const raw = await new Promise((resolve, reject) => zlib.gunzip(payload, (error, result) => (error ? reject(error) : resolve(result))));
  return JSON.parse(raw.toString('utf8'));
}

async function writeAtomic(filePath, payload) {
  await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
  const temporary = `${filePath}.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  await fs.promises.writeFile(temporary, payload);
  try {
    await fs.promises.rename(temporary, filePath);
  } catch (error) {
    if (error.code !== 'EEXIST' && error.code !== 'EPERM') throw error;
    await fs.promises.access(filePath);
    await fs.promises.rm(temporary, { force: true });
  }
}

async function storeObject(value, options = {}) {
  const canonical = dataQualityService.stableStringify(value);
  const hash = dataQualityService.sha256(canonical);
  const objectPath = getObjectPath(hash, options);
  let deduplicated = false;
  try {
    await fs.promises.access(objectPath);
    deduplicated = true;
  } catch (_error) {
    await writeAtomic(objectPath, await gzipJson(value));
  }
  return { hash, sizeBytes: Buffer.byteLength(canonical), deduplicated };
}

async function readObject(hash, options = {}) {
  try {
    return gunzipJson(await fs.promises.readFile(getObjectPath(hash, options)));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return gunzipJson(await fs.promises.readFile(getArchivedObjectPath(hash, options)));
  }
}

function buildDatasetCore(dataset, canonicalCandles, chunks, quality) {
  const first = canonicalCandles[0] || null;
  const last = canonicalCandles[canonicalCandles.length - 1] || null;
  return {
    role: dataset.role || 'primary',
    symbol: candleStore.normalizeSymbol(dataset.symbol),
    timeframe: candleStore.normalizeTimeframe(dataset.timeframe),
    range: {
      requested: dataset.requestedRange || null,
      actual: first && last ? { from: first.time, to: last.time } : null,
    },
    count: canonicalCandles.length,
    chunks,
    source: dataset.source || dataset.diagnostics?.source || 'unknown',
    coverage: {
      complete: Boolean(dataset.diagnostics?.coverageComplete),
      missingRanges: dataset.diagnostics?.missingRanges || [],
      coveredRanges: dataset.diagnostics?.coveredRanges || [],
    },
    finality: {
      contract: dataset.diagnostics?.finality?.contract || 'unverified',
      closedOnly: dataset.diagnostics?.finality?.closedOnly === true,
      coveragePolicy: dataset.diagnostics?.finality?.coveragePolicy || 'unverified',
      tailRefresh: {
        enabled: dataset.diagnostics?.tailRefresh?.enabled === true,
        requestedBars: Number(dataset.diagnostics?.tailRefresh?.requestedBars) || 0,
        attempted: dataset.diagnostics?.tailRefresh?.attempted === true,
        status: dataset.diagnostics?.tailRefresh?.status || 'unverified',
        from: dataset.diagnostics?.tailRefresh?.from || null,
        to: dataset.diagnostics?.tailRefresh?.to || null,
        candleCount: Number(dataset.diagnostics?.tailRefresh?.candleCount) || 0,
        ...(Number.isFinite(Number(dataset.diagnostics?.tailRefresh?.verifiedBars))
          ? { verifiedBars: Number(dataset.diagnostics.tailRefresh.verifiedBars) }
          : {}),
      },
    },
    quality,
    calendarHash: quality.calendar.hash,
    spreadSource: canonicalCandles.some((candle) => Number.isFinite(candle.spreadPrice))
      ? 'historical_spread_price'
      : (canonicalCandles.some((candle) => Number.isFinite(candle.spread)) ? 'historical_spread_points' : 'instrument_fallback'),
  };
}

async function createSnapshotUnqueued({ datasets = [], metadata = {}, dataPolicy = 'strict' } = {}, options = {}) {
  if (!Array.isArray(datasets) || datasets.length === 0) throw new Error('At least one candle dataset is required');
  const startedAt = Date.now();
  const datasetManifests = [];
  let storedObjects = 0;
  let deduplicatedObjects = 0;

  for (const dataset of datasets) {
    const quality = dataQualityService.inspectCandles({
      candles: dataset.candles,
      symbol: dataset.symbol,
      timeframe: candleStore.normalizeTimeframe(dataset.timeframe),
      requestedRange: dataset.requestedRange,
      diagnostics: dataset.diagnostics,
      dataPolicy,
    });
    const canonicalCandles = canonicalizeCandles(dataset.candles);
    const byMonth = canonicalCandles.reduce((groups, candle) => {
      const key = monthKey(candle.time);
      if (!groups[key]) groups[key] = [];
      groups[key].push(candle);
      return groups;
    }, {});
    const chunks = [];
    for (const key of Object.keys(byMonth).sort()) {
      const object = await storeObject(byMonth[key], options);
      storedObjects += object.deduplicated ? 0 : 1;
      deduplicatedObjects += object.deduplicated ? 1 : 0;
      chunks.push({
        month: key,
        hash: object.hash,
        count: byMonth[key].length,
        from: byMonth[key][0].time,
        to: byMonth[key][byMonth[key].length - 1].time,
        sizeBytes: object.sizeBytes,
      });
    }
    datasetManifests.push(buildDatasetCore(dataset, canonicalCandles, chunks, quality));
  }

  const qualityValidity = dataQualityService.combineQualityReports(datasetManifests.map((dataset) => dataset.quality), dataPolicy);
  const strictExecutableFinality = STRICT_EXECUTABLE_RUN_TYPES.has(metadata.runType);
  const validity = applyFinalityGate(qualityValidity, {
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    datasets: datasetManifests,
  }, { strict: strictExecutableFinality });
  const snapshotCore = {
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    dataPolicy,
    datasets: datasetManifests,
    validity,
    timeContract: dataQualityService.TIME_CONTRACT,
  };
  const snapshotId = dataQualityService.sha256(snapshotCore);
  const manifestCore = {
    ...snapshotCore,
    metadata,
  };
  const manifest = {
    snapshotId,
    ...manifestCore,
    createdAt: new Date().toISOString(),
  };
  const manifestPath = getManifestPath(snapshotId, options);
  try {
    const existing = JSON.parse(await fs.promises.readFile(manifestPath, 'utf8'));
    return {
      ...existing,
      performance: {
        snapshotMs: Date.now() - startedAt,
        storedObjects,
        deduplicatedObjects,
        manifestDeduplicated: true,
      },
    };
  } catch (_error) {
    await writeAtomic(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  }

  return {
    ...manifest,
    performance: {
      snapshotMs: Date.now() - startedAt,
      storedObjects,
      deduplicatedObjects,
      manifestDeduplicated: false,
    },
  };
}

async function createSnapshot(request = {}, options = {}) {
  return researchIoQueueService.run('snapshot', null, () => createSnapshotUnqueued(request, options), {
    priority: Number(options.priority) || 0,
  });
}

async function getSnapshot(snapshotId, options = {}) {
  try {
    return JSON.parse(await fs.promises.readFile(getManifestPath(snapshotId, options), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') {
      try {
        return JSON.parse(await fs.promises.readFile(getArchivedManifestPath(snapshotId, options), 'utf8'));
      } catch (archiveError) {
        if (archiveError.code === 'ENOENT') return null;
        throw archiveError;
      }
    }
    throw error;
  }
}

async function readVerifiedChunk(chunk, options) {
  const value = await readObject(chunk.hash, options);
  const actualHash = dataQualityService.sha256(dataQualityService.stableStringify(value));
  if (!Array.isArray(value) || actualHash !== chunk.hash || (chunk.count != null && value.length !== chunk.count)) {
    throw Object.assign(new Error('Snapshot data block failed content verification'), {
      code: 'BACKTEST_SNAPSHOT_NOT_EXECUTABLE', statusCode: 409, actualHash,
    });
  }
  return value;
}

async function readDataset(snapshotId, role = 'primary', options = {}) {
  const key = [getStoreDir(options), snapshotId, role].join('|');
  return researchIoQueueService.run('snapshotRead', key, async () => {
    const manifest = await getSnapshot(snapshotId, options);
    if (!manifest) return null;
    const dataset = manifest.datasets.find((item) => item.role === role);
    if (!dataset) return null;
    const candles = [];
    for (const chunk of dataset.chunks || []) candles.push(...await readVerifiedChunk(chunk, options));
    return { manifest, dataset, candles };
  }, { priority: Number(options.priority) || 0 });
}

async function inspectSnapshot(snapshotId, options, verifiedDatasets = null) {
  const manifest = await getSnapshot(snapshotId, options);
  if (!manifest) return { snapshotId, valid: false, status: 'not_found', objects: [] };
  const finality = inspectSnapshotFinality(manifest);
  if (!finality.verified) {
    return {
      snapshotId,
      valid: false,
      status: LEGACY_UNVERIFIED_STATUS,
      schemaVersion: manifest.schemaVersion ?? null,
      finality,
      objects: [],
      verifiedAt: new Date().toISOString(),
    };
  }
  const actualSnapshotId = buildSnapshotContentIdentity(manifest);
  const identity = {
    requestedSnapshotId: snapshotId,
    manifestSnapshotId: manifest.snapshotId || null,
    actualSnapshotId,
    valid: manifest.snapshotId === snapshotId && actualSnapshotId === snapshotId,
  };
  if (!identity.valid) {
    return {
      snapshotId,
      valid: false,
      status: 'identity_mismatch',
      schemaVersion: manifest.schemaVersion ?? null,
      finality,
      identity,
      objects: [],
      verifiedAt: new Date().toISOString(),
    };
  }
  if (manifest.validity?.valid !== true) {
    return {
      snapshotId,
      valid: false,
      status: 'invalid_data',
      schemaVersion: manifest.schemaVersion ?? null,
      finality,
      identity,
      manifestValidity: manifest.validity || null,
      objects: [],
      verifiedAt: new Date().toISOString(),
    };
  }
  const objects = [];
  const roles = new Set();
  for (const dataset of manifest.datasets || []) {
    if (typeof dataset.role !== 'string' || roles.has(dataset.role)) {
      objects.push({ valid: false, error: 'Snapshot dataset role is invalid or duplicated' });
      continue;
    }
    roles.add(dataset.role);
    const candles = verifiedDatasets ? [] : null;
    let count = 0;
    for (const chunk of dataset.chunks || []) {
      try {
        const value = await readVerifiedChunk(chunk, options);
        objects.push({ hash: chunk.hash, actualHash: chunk.hash, valid: true, count: value.length });
        count += value.length;
        if (candles) candles.push(...value);
      } catch (error) {
        objects.push({ hash: chunk.hash, actualHash: error.actualHash, valid: false, error: error.message });
      }
    }
    if (count !== dataset.count) objects.push({ valid: false, role: dataset.role, error: 'Snapshot dataset count mismatch' });
    if (candles) verifiedDatasets[dataset.role] = Object.freeze(candles.map(candle => Object.freeze(candle)));
  }
  const valid = objects.length > 0 && objects.every((item) => item.valid);
  return {
    snapshotId,
    valid,
    status: valid ? 'verified' : 'corrupt',
    marketSeries: (manifest.datasets || []).map(({ role, symbol, timeframe }) => ({ role, symbol, timeframe })),
    schemaVersion: manifest.schemaVersion,
    finality,
    identity,
    objects,
    verifiedAt: new Date().toISOString(),
  };
}

async function verifySnapshot(snapshotId, options = {}) {
  return await inspectSnapshot(snapshotId, options);
}

function requireExecutableVerification(verification) {
  if (verification.valid) return verification;
  const { snapshotId } = verification;

  const legacy = verification.status === LEGACY_UNVERIFIED_STATUS;
  const error = new Error(legacy
    ? `Snapshot ${snapshotId} is legacy/unverified and cannot be used for simulation`
    : `Snapshot ${snapshotId} failed executable verification (${verification.status || 'unknown'})`);
  error.code = legacy
    ? 'BACKTEST_SNAPSHOT_LEGACY_UNVERIFIED'
    : 'BACKTEST_SNAPSHOT_NOT_EXECUTABLE';
  error.statusCode = 409;
  error.snapshotId = snapshotId;
  error.verification = verification;
  throw error;
}

async function assertSnapshotExecutable(snapshotId, options = {}) {
  return requireExecutableVerification(await verifySnapshot(snapshotId, options));
}

async function readExecutableSnapshot(snapshotId, options = {}) {
  const key = [getStoreDir(options), snapshotId, 'executable'].join('|');
  return researchIoQueueService.run('snapshotRead', key, async () => {
    const datasets = Object.create(null);
    const verification = requireExecutableVerification(await inspectSnapshot(snapshotId, options, datasets));
    return { verification, datasets: Object.freeze(datasets) };
  }, { priority: Number(options.priority) || 0 });
}

async function getStoreHealth(options = {}) {
  const root = getStoreDir(options);
  const manifestDir = path.join(root, 'manifests');
  const objectDir = path.join(root, 'objects');
  const countFiles = async (dir, suffix = null) => {
    let count = 0;
    const visit = async (current) => {
      const entries = await fs.promises.readdir(current, { withFileTypes: true }).catch((error) => {
        if (error.code === 'ENOENT') return [];
        throw error;
      });
      for (const entry of entries) {
        const full = path.join(current, entry.name);
        if (entry.isDirectory()) await visit(full);
        else if (!suffix || entry.name.endsWith(suffix)) count += 1;
      }
    };
    await visit(dir);
    return count;
  };
  return {
    storeDir: root,
    snapshotCount: await countFiles(manifestDir, '.json'),
    objectCount: await countFiles(objectDir, '.json.gz'),
    schemaVersion: SNAPSHOT_SCHEMA_VERSION,
    timeContract: dataQualityService.TIME_CONTRACT,
  };
}

async function listManifestFiles(options = {}) {
  const roots = [
    path.join(getStoreDir(options), 'manifests'),
    path.join(getArchiveRoot(options), 'backtest_snapshots', 'manifests'),
  ];
  const files = [];
  for (const root of roots) {
    const entries = await fs.promises.readdir(root, { withFileTypes: true }).catch((error) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    for (const entry of entries) if (entry.isFile() && entry.name.endsWith('.json')) files.push(path.join(root, entry.name));
  }
  return files;
}

async function findSnapshotReferences({ symbol, timeframe } = {}, options = {}) {
  const normalizedSymbol = candleStore.normalizeSymbol(symbol);
  const normalizedTimeframe = candleStore.normalizeTimeframe(timeframe);
  const references = [];
  for (const file of await listManifestFiles(options)) {
    try {
      const manifest = JSON.parse(await fs.promises.readFile(file, 'utf8'));
      const datasets = (manifest.datasets || []).filter((dataset) => (
        candleStore.normalizeSymbol(dataset.symbol) === normalizedSymbol
        && candleStore.normalizeTimeframe(dataset.timeframe) === normalizedTimeframe
      ));
      if (!datasets.length) continue;
      const finality = inspectSnapshotFinality(manifest);
      references.push({
        snapshotId: manifest.snapshotId,
        roles: datasets.map((dataset) => dataset.role),
        validity: finality.verified ? (manifest.validity?.status || null) : LEGACY_UNVERIFIED_STATUS,
        promotionEligible: finality.verified && manifest.validity?.promotionEligible === true,
        verificationEligible: finality.verified,
        verificationStatus: finality.status,
        createdAt: manifest.createdAt || null,
        archived: file.startsWith(getArchiveRoot(options)),
      });
    } catch (_error) {
      // Corrupt manifests remain discoverable through verifySnapshot, not as valid references.
    }
  }
  return references.sort((left, right) => String(right.createdAt || '').localeCompare(String(left.createdAt || '')));
}

module.exports = {
  LEGACY_UNVERIFIED_STATUS,
  SNAPSHOT_FINALITY_CONTRACT,
  SNAPSHOT_SCHEMA_VERSION,
  applyFinalityGate,
  assertSnapshotExecutable,
  buildSnapshotContentIdentity,
  canonicalizeCandle,
  canonicalizeCandles,
  createSnapshot,
  getManifestPath,
  getArchivedManifestPath,
  getArchivedObjectPath,
  getObjectPath,
  getSnapshot,
  getStoreDir,
  getStoreHealth,
  getIoQueueStatus: () => researchIoQueueService.getStatus(),
  findSnapshotReferences,
  inspectSnapshotFinality,
  readDataset,
  readExecutableSnapshot,
  verifySnapshot,
};
