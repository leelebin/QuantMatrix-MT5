#!/usr/bin/env node

/**
 * Safely applies the fixed Breakout:NAS100 parameter set to the strategy
 * instance only. Defaults to dry-run. Does not connect to MT5, place trades,
 * modify global live switches, or touch any other strategy/symbol.
 */

const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');

dotenv.config();

const StrategyInstance = require('../src/models/StrategyInstance');

const REQUIRED_CONFIRM = 'APPLY_NAS100_BREAKOUT_PAPER_LIVE';
const REPORT_PATH = path.resolve(
  process.cwd(),
  'reports/apply-nas100-breakout-paper-live-2026-05-24.json'
);

const TARGET = Object.freeze({
  strategyName: 'Breakout',
  symbol: 'NAS100',
});

const PARAMETERS = Object.freeze({
  lookback_period: 25,
  body_multiplier: 2,
  rsi_period: 14,
  atr_period: 14,
  slMultiplier: 2,
  tpMultiplier: 3,
  riskPercent: 0.005,
});

const PATCH = Object.freeze({
  parameters: PARAMETERS,
  paperEnabled: true,
  enabled: true,
  liveEnabled: true,
});

function parseArgs(argv) {
  const args = {};
  argv.slice(2).forEach((entry) => {
    if (!entry.startsWith('--')) return;
    const [key, ...rest] = entry.slice(2).split('=');
    args[key] = rest.length ? rest.join('=') : 'true';
  });
  return args;
}

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function hardGuard(strategyName, symbol) {
  if (strategyName !== TARGET.strategyName || symbol !== TARGET.symbol) {
    throw new Error(`Hard guard refused non-target write: ${strategyName}:${symbol}`);
  }
}

function normalizeRecord(record) {
  if (!record) return null;
  return {
    _id: record._id,
    strategyName: record.strategyName,
    symbol: record.symbol,
    parameters: clone(record.parameters || {}),
    paperEnabled: record.paperEnabled,
    enabled: record.enabled,
    liveEnabled: record.liveEnabled,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

function snapshotRecord(record) {
  if (!record) return null;
  return JSON.stringify(normalizeRecord(record));
}

function snapshotAll(records) {
  return new Map((records || []).map((record) => [
    `${record.strategyName}:${record.symbol}`,
    snapshotRecord(record),
  ]));
}

function diffAll(beforeSnapshot, afterRecords) {
  const changed = [];
  const afterSnapshot = snapshotAll(afterRecords);
  const keys = new Set([...beforeSnapshot.keys(), ...afterSnapshot.keys()]);
  keys.forEach((key) => {
    if (beforeSnapshot.get(key) !== afterSnapshot.get(key)) {
      changed.push(key);
    }
  });
  return changed.sort();
}

function buildDiff(before) {
  return {
    target: clone(TARGET),
    oldParameters: before?.parameters || null,
    newParameters: clone(PARAMETERS),
    oldPaperEnabled: before?.paperEnabled,
    newPaperEnabled: true,
    oldEnabled: before?.enabled,
    newEnabled: true,
    oldLiveEnabled: before?.liveEnabled,
    newLiveEnabled: true,
    oldUpdatedAt: before?.updatedAt || null,
    targetStrategyName: TARGET.strategyName,
    targetSymbol: TARGET.symbol,
  };
}

function verify(after, changedInstanceKeys) {
  const checks = [
    ['parameters.lookback_period === 25', after?.parameters?.lookback_period === 25],
    ['parameters.body_multiplier === 2', after?.parameters?.body_multiplier === 2],
    ['parameters.rsi_period === 14', after?.parameters?.rsi_period === 14],
    ['parameters.atr_period === 14', after?.parameters?.atr_period === 14],
    ['parameters.slMultiplier === 2', after?.parameters?.slMultiplier === 2],
    ['parameters.tpMultiplier === 3', after?.parameters?.tpMultiplier === 3],
    ['parameters.riskPercent === 0.005', after?.parameters?.riskPercent === 0.005],
    ['paperEnabled === true', after?.paperEnabled === true],
    ['enabled === true', after?.enabled === true],
    ['liveEnabled === true', after?.liveEnabled === true],
    ['only Breakout:NAS100 changed', changedInstanceKeys.length === 1 && changedInstanceKeys[0] === 'Breakout:NAS100'],
  ];
  const failed = checks.filter(([, passed]) => !passed).map(([name]) => name);
  return {
    ok: failed.length === 0,
    checks: Object.fromEntries(checks),
    failed,
    changedInstanceKeys,
  };
}

function writeReport(report) {
  fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
  const temporaryPath = `${REPORT_PATH}.tmp`;
  fs.writeFileSync(temporaryPath, `${JSON.stringify(report, null, 2)}\n`);
  fs.renameSync(temporaryPath, REPORT_PATH);
}

function printDiff(diff) {
  console.log('[ApplyNAS100Breakout] Diff');
  console.log(JSON.stringify(diff, null, 2));
}

async function main() {
  const args = parseArgs(process.argv);
  const confirmed = args.confirm === REQUIRED_CONFIRM;
  const dryRun = !confirmed;
  const warnings = [
    'This script is hard-coded to Breakout:NAS100 only.',
    'It updates only strategy instance parameters and enabled flags.',
    'It does not modify global live trading switch.',
    'It does not connect to MT5 or place orders.',
  ];

  hardGuard(TARGET.strategyName, TARGET.symbol);

  const beforeAll = await StrategyInstance.findAll();
  const beforeSnapshot = snapshotAll(beforeAll);
  const before = await StrategyInstance.findByKey(TARGET.strategyName, TARGET.symbol);
  const diff = buildDiff(before);
  printDiff(diff);

  let after = null;
  let verification = {
    ok: true,
    skipped: true,
    reason: 'dry-run; no database write was attempted',
    changedInstanceKeys: [],
  };
  let createdOrUpdated = before ? 'would_update' : 'would_create';

  if (dryRun) {
    warnings.push('Dry-run mode: pass --confirm=APPLY_NAS100_BREAKOUT_PAPER_LIVE to write.');
    console.log('[ApplyNAS100Breakout] DRY RUN ONLY - database was not modified.');
  } else {
    hardGuard(TARGET.strategyName, TARGET.symbol);
    after = await StrategyInstance.upsert(TARGET.strategyName, TARGET.symbol, PATCH);
    createdOrUpdated = before ? 'updated' : 'created';
    const afterAll = await StrategyInstance.findAll();
    const changedInstanceKeys = diffAll(beforeSnapshot, afterAll);
    verification = verify(after, changedInstanceKeys);
    console.log('[ApplyNAS100Breakout] Applied update and verification result:');
    console.log(JSON.stringify(verification, null, 2));
    if (!verification.ok) {
      warnings.push('Verification failed after write. Inspect after/verification immediately.');
      process.exitCode = 1;
    }
  }

  const report = {
    target: clone(TARGET),
    dryRun,
    confirmed,
    before: normalizeRecord(before),
    patch: {
      ...clone(PATCH),
      createdOrUpdated,
    },
    after: normalizeRecord(after),
    verification,
    warnings,
    createdAt: new Date().toISOString(),
  };

  writeReport(report);
  console.log(`[ApplyNAS100Breakout] Report: ${REPORT_PATH}`);

  if (!dryRun && !verification.ok) {
    console.error(`[ApplyNAS100Breakout] Verification failed: ${verification.failed.join('; ')}`);
  }
}

main().catch((error) => {
  console.error(`[ApplyNAS100Breakout] Fatal: ${error.message}`);
  process.exitCode = 1;
});
