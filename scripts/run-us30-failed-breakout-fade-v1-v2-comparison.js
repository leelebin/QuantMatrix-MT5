const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const { getDefaultSymbolCustomDrafts } = require('../src/config/defaultSymbolCustoms');
const instruments = require('../src/config/instruments');
const { getSymbolCustomLogic } = require('../src/symbolCustom/registry');
const { runSymbolCustomBacktestSimulation } = require('../src/services/symbolCustomBacktestRunnerService');

const INITIAL_BALANCE = 500;
const DEFAULT_START_DATE = '2025-01-01';
const DEFAULT_END_DATE = '2026-06-05';
const TARGET_LOGICS = Object.freeze([
  'US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V1',
  'US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V2',
  'US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V3',
]);

function getArg(name, fallback = null) {
  const index = process.argv.indexOf(name);
  if (index === -1 || index + 1 >= process.argv.length) return fallback;
  return process.argv[index + 1];
}

function getTargetLogics() {
  const rawTargets = getArg('--targets', '');
  if (!rawTargets) return TARGET_LOGICS;
  const selected = rawTargets
    .split(',')
    .map((target) => target.trim())
    .filter(Boolean);
  return selected.length > 0 ? selected : TARGET_LOGICS;
}

function toDate(value) {
  return new Date(`${value}T00:00:00.000Z`);
}

function endExclusive(endDate) {
  const end = toDate(endDate);
  end.setUTCDate(end.getUTCDate() + 1);
  return end;
}

function getTime(candle = {}) {
  return candle.time || candle.timestamp || candle.date || null;
}

function normalizeCandles(candles = []) {
  return (Array.isArray(candles) ? candles : [])
    .map((candle) => {
      const volume = Number(candle.volume);
      const tickVolume = Number(candle.tickVolume ?? candle.tick_volume);
      return {
        time: getTime(candle),
        open: Number(candle.open),
        high: Number(candle.high),
        low: Number(candle.low),
        close: Number(candle.close),
        volume: Number.isFinite(volume) && volume > 0 ? volume : (Number.isFinite(tickVolume) ? tickVolume : 0),
        spread: candle.spread == null ? undefined : Number(candle.spread),
      };
    })
    .filter((candle) => candle.time
      && Number.isFinite(candle.open)
      && Number.isFinite(candle.high)
      && Number.isFinite(candle.low)
      && Number.isFinite(candle.close))
    .sort((left, right) => Date.parse(left.time) - Date.parse(right.time));
}

function chunkOverlaps(chunk = {}, startMs, endMs) {
  const from = Date.parse(chunk.from);
  const to = Date.parse(chunk.to);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return true;
  return to >= startMs && from < endMs;
}

function readJsonMaybeGzip(filePath) {
  const raw = fs.readFileSync(filePath);
  const text = filePath.endsWith('.gz') ? zlib.gunzipSync(raw).toString('utf8') : raw.toString('utf8');
  return JSON.parse(text);
}

function loadCachedCandles(symbol, timeframe, startDate, endDate) {
  const baseDir = path.resolve(__dirname, '..', 'data', 'trading', 'historical_candles', symbol, timeframe);
  const manifestPath = path.join(baseDir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Missing candle cache manifest: ${manifestPath}`);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const startMs = Date.parse(`${startDate}T00:00:00.000Z`);
  const endMs = endExclusive(endDate).getTime();
  const chunks = Object.values(manifest.chunks || {})
    .filter((chunk) => chunk && chunk.file && chunkOverlaps(chunk, startMs, endMs))
    .sort((left, right) => String(left.file).localeCompare(String(right.file)));
  const candles = [];
  chunks.forEach((chunk) => {
    candles.push(...readJsonMaybeGzip(path.join(baseDir, chunk.file)));
  });
  return normalizeCandles(candles).filter((candle) => {
    const time = Date.parse(candle.time);
    return Number.isFinite(time) && time >= startMs && time < endMs;
  });
}

function getInstrument(symbol) {
  if (typeof instruments.getInstrument === 'function') return instruments.getInstrument(symbol);
  return instruments.instruments?.[symbol] || null;
}

function buildCostModel(symbol) {
  const instrument = getInstrument(symbol) || {};
  const pipSize = Number(instrument.pipSize);
  const spreadPips = Number(instrument.spread);
  const resolvedPipSize = Number.isFinite(pipSize) && pipSize > 0 ? pipSize : 0.01;
  const resolvedSpreadPips = Number.isFinite(spreadPips) && spreadPips >= 0 ? spreadPips : 0;
  return {
    spread: resolvedSpreadPips * resolvedPipSize,
    slippage: 0.2 * resolvedPipSize,
    commissionPerTrade: 0,
    source: 'cached_static_spread_plus_0_2_pip_slippage',
    instrumentSpreadPips: resolvedSpreadPips,
    pipSize: resolvedPipSize,
  };
}

function resolveTimeframes(symbolCustom = {}) {
  const timeframes = symbolCustom.timeframes || {};
  const params = symbolCustom.parameters || {};
  return {
    setup: timeframes.setupTimeframe || params.setupTimeframe || '15m',
    entry: timeframes.entryTimeframe || params.entryTimeframe || '5m',
    higher: timeframes.higherTimeframe || params.higherTimeframe || '1h',
  };
}

function summarizeCandles(candles = []) {
  return {
    count: candles.length,
    first: candles[0]?.time || null,
    last: candles.at(-1)?.time || null,
  };
}

function round(value, digits = 4) {
  const number = Number(value);
  return Number.isFinite(number) ? Number(number.toFixed(digits)) : null;
}

function compactSummary(simulation) {
  const summary = simulation.summary || {};
  return {
    trades: summary.trades,
    wins: summary.wins,
    losses: summary.losses,
    netPnl: round(summary.netPnl),
    profitFactor: round(summary.profitFactor),
    winRate: round(summary.winRate),
    avgR: round(summary.avgR),
    maxDrawdown: round(summary.maxDrawdown),
    maxConsecutiveLosses: summary.maxConsecutiveLosses,
    rawSignals: summary.rawSignals,
    openedSignals: summary.openedSignals,
    rejectedSignals: summary.rejectedSignals,
    finalBalance: round(simulation.finalBalance ?? summary.finalBalance),
  };
}

async function runSimulationQuietly(payload) {
  const originalLog = console.log;
  console.log = () => {};
  try {
    return await runSymbolCustomBacktestSimulation(payload);
  } finally {
    console.log = originalLog;
  }
}

async function runTarget(symbolCustom, startDate, endDate) {
  const logicName = symbolCustom.logicName || symbolCustom.registryLogicName || symbolCustom.symbolCustomName;
  const logic = getSymbolCustomLogic(logicName);
  if (!logic) throw new Error(`Logic not registered: ${logicName}`);
  const timeframes = resolveTimeframes(symbolCustom);
  const candles = {
    setup: loadCachedCandles(symbolCustom.symbol, timeframes.setup, startDate, endDate),
    entry: loadCachedCandles(symbolCustom.symbol, timeframes.entry, startDate, endDate),
    higher: loadCachedCandles(symbolCustom.symbol, timeframes.higher, startDate, endDate),
  };
  const parameters = {
    ...(symbolCustom.parameters || {}),
    enabled: true,
    debugSignal: false,
  };
  const simulation = await runSimulationQuietly({
    symbolCustom,
    logic,
    logicName,
    candles,
    parameters,
    costModel: buildCostModel(symbolCustom.symbol),
    initialBalance: INITIAL_BALANCE,
    options: {},
  });
  return {
    symbolCustomName: symbolCustom.symbolCustomName,
    logicName,
    version: symbolCustom.version,
    parameters,
    riskConfig: symbolCustom.riskConfig || {},
    timeframes,
    candleCoverage: {
      setup: summarizeCandles(candles.setup),
      entry: summarizeCandles(candles.entry),
      higher: summarizeCandles(candles.higher),
    },
    summary: compactSummary(simulation),
    trades: simulation.trades || [],
    equityCurve: simulation.equityCurve || [],
  };
}

async function main() {
  const startDate = getArg('--start', DEFAULT_START_DATE);
  const endDate = getArg('--end', DEFAULT_END_DATE);
  const outputPath = getArg('--out')
    ? path.resolve(process.cwd(), getArg('--out'))
    : path.resolve(__dirname, '..', 'reports', `us30-failed-breakout-fade-v1-v2-v3-comparison-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const targetLogics = getTargetLogics();
  const drafts = getDefaultSymbolCustomDrafts()
    .filter((draft) => targetLogics.includes(draft.logicName || draft.registryLogicName || draft.symbolCustomName))
    .sort((left, right) => targetLogics.indexOf(left.logicName) - targetLogics.indexOf(right.logicName));

  const results = [];
  for (const draft of drafts) {
    console.log(`[US30 V1/V2/V3] Running ${draft.symbolCustomName}`);
    results.push(await runTarget(draft, startDate, endDate));
  }

  const report = {
    generatedAt: new Date().toISOString(),
    method: 'Read-only comparison using local historical_candles cache and default SymbolCustom parameters with enabled=true.',
    initialBalance: INITIAL_BALANCE,
    startDate,
    endDate,
    results,
  };
  fs.writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({
    outputPath,
    summaries: results.map((result) => ({
      symbolCustomName: result.symbolCustomName,
      summary: result.summary,
      candleCoverage: result.candleCoverage,
    })),
  }, null, 2));
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
