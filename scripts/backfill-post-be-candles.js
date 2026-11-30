#!/usr/bin/env node

const postBreakevenCandleCaptureService = require('../src/services/postBreakevenCandleCaptureService');
const mt5Service = require('../src/services/mt5Service');

const DEFAULT_SINCE = '2026-04-27';

function parseArgs(argv = process.argv.slice(2)) {
  return argv.reduce((options, arg) => {
    if (arg.startsWith('--since=')) {
      options.since = arg.slice('--since='.length);
    } else if (arg.startsWith('--source=')) {
      const source = arg.slice('--source='.length);
      options.source = ['all', 'live', 'paper'].includes(source) ? source : options.source;
    } else if (arg.startsWith('--limit=')) {
      const limit = Number(arg.slice('--limit='.length));
      if (Number.isFinite(limit) && limit > 0) options.limit = Math.floor(limit);
    } else if (arg === '--force') {
      options.force = true;
    } else if (arg === '--no-connect') {
      options.connect = false;
    }
    return options;
  }, {
    since: DEFAULT_SINCE,
    source: 'all',
    limit: 500,
    force: false,
    connect: true,
  });
}

async function runCli() {
  const options = parseArgs();
  let connectedHere = false;
  if (options.connect && typeof mt5Service.isConnected === 'function' && !mt5Service.isConnected()) {
    await mt5Service.connect();
    connectedHere = true;
  }

  try {
    const result = await postBreakevenCandleCaptureService.scanAndUpdate({
      source: options.source,
      since: options.since,
      limit: options.limit,
      force: options.force,
      now: new Date(),
    });

    console.log('[POST-BE BACKFILL]');
    console.log(`Source: ${options.source}`);
    console.log(`Since: ${options.since}`);
    console.log(`Force: ${options.force ? 'yes' : 'no'}`);
    console.log(`Processed: ${result.processed}`);
    console.log(`Updated: ${result.updated}`);
    console.log(`Completed: ${result.completed}`);
    console.log(`Insufficient: ${result.insufficient}`);
    console.log(`Failed: ${result.failed}`);
  } finally {
    if (connectedHere && typeof mt5Service.disconnect === 'function') {
      await mt5Service.disconnect().catch(() => {});
    }
  }
}

if (require.main === module) {
  runCli().catch((err) => {
    console.error(`[POST-BE BACKFILL] Failed: ${err.message}`);
    process.exitCode = 1;
  });
}

module.exports = {
  DEFAULT_SINCE,
  parseArgs,
};
