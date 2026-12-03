const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const Logic = require('../src/symbolCustom/logics/XauusdM15SqueezeExpansionV1');
const { runSymbolCustomBacktestSimulation } = require('../src/services/symbolCustomBacktestRunnerService');

const SYMBOL = 'XAUUSD';
const LOGIC_NAME = Logic.XAUUSD_M15_SQUEEZE_EXPANSION_V1;
const INITIAL_BALANCE = 100000;
const CACHE_DIR = path.resolve(__dirname, '..', 'reports', '_xauusd-m15-squeeze-candle-cache-paper');
const FROZEN_PATH = path.resolve(__dirname, '..', 'reports', 'xauusd-m15-squeeze-expansion-v1-frozen.json');
const LOGIC_PATH = path.resolve(__dirname, '..', 'src', 'symbolCustom', 'logics', 'XauusdM15SqueezeExpansionV1.js');
const OUTPUT_PATH = path.resolve(__dirname, '..', 'reports', 'xauusd-m15-squeeze-expansion-v1-unseen-presample-2022-2024.json');
const PRESAMPLE = Object.freeze({ from: '2022-01-03T01:00:00.000Z', to: '2024-07-09T01:00:00.000Z' });
const WINDOWS = Object.freeze([
  { name: '2022', from: PRESAMPLE.from, to: '2023-01-03T01:00:00.000Z' },
  { name: '2023', from: '2023-01-03T01:00:00.000Z', to: '2024-01-03T01:00:00.000Z' },
  { name: '2024_h1', from: '2024-01-03T01:00:00.000Z', to: PRESAMPLE.to },
]);
const COSTS = Object.freeze({
  baseline: { spread: 0.25, slippage: 0.002, commissionPerTrade: 0 },
  stress: { spread: 0.35, slippage: 0.004, commissionPerTrade: 0 },
  severe: { spread: 0.45, slippage: 0.008, commissionPerTrade: 0 },
});

function round(value, digits = 6) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Number(parsed.toFixed(digits)) : null;
}

function hashFile(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function slice(candles, from, to) {
  const start = Date.parse(from);
  const end = Date.parse(to);
  return candles.filter((candle) => {
    const epoch = Date.parse(candle.time);
    return epoch >= start && epoch < end;
  });
}

function compact(summary = {}) {
  return {
    trades: Number(summary.trades) || 0,
    wins: Number(summary.wins) || 0,
    losses: Number(summary.losses) || 0,
    winRate: round(summary.winRate),
    profitFactor: round(summary.profitFactor),
    netPnl: round(summary.netPnl),
    grossWin: round(summary.grossWin),
    grossLoss: round(summary.grossLoss),
    avgR: round(summary.avgR),
    maxDrawdown: round(summary.maxDrawdown),
    maxDrawdownPct: round((Number(summary.maxDrawdown) || 0) / INITIAL_BALANCE * 100),
    maxConsecutiveLosses: Number(summary.maxConsecutiveLosses) || 0,
    rawSignals: Number(summary.rawSignals) || 0,
    rejectedSignals: Number(summary.rejectedSignals) || 0,
  };
}

function diagnostics(simulation) {
  const ratios = simulation.trades
    .map((trade) => Number(trade.requestedRiskAmount) > 0 ? Number(trade.plannedRiskAmount) / Number(trade.requestedRiskAmount) : null)
    .filter(Number.isFinite);
  return {
    aggressiveMinLotTrades: simulation.trades.filter((trade) => trade.aggressiveMinLotApplied === true).length,
    maxPlannedToRequestedRiskRatio: ratios.length ? round(Math.max(...ratios)) : null,
    exitReasons: simulation.trades.reduce((counts, trade) => {
      const key = trade.exitReason || 'UNKNOWN';
      counts[key] = (counts[key] || 0) + 1;
      return counts;
    }, {}),
  };
}

function buildSymbolCustom(parameters, suffix) {
  return {
    _id: `xauusd-m15-squeeze-presample-${suffix}`,
    symbol: SYMBOL,
    symbolCustomName: LOGIC_NAME,
    logicName: LOGIC_NAME,
    registryLogicName: LOGIC_NAME,
    version: Logic.XAUUSD_M15_SQUEEZE_EXPANSION_V1_VERSION,
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    allowLive: false,
    isPrimaryLive: false,
    timeframes: { setupTimeframe: '15m', entryTimeframe: '5m', higherTimeframe: '15m' },
    parameters,
    riskConfig: { maxRiskPerTradePct: 0.15, maxDailyLossR: 2, maxConsecutiveLosses: 2 },
  };
}

async function run(data, parameters, window, cost, suffix) {
  const warmupFrom = new Date(Math.max(Date.parse(PRESAMPLE.from), Date.parse(window.from) - 14 * 86400000)).toISOString();
  const spread = (candles) => slice(candles, warmupFrom, window.to).map((candle) => ({ ...candle, spreadPrice: cost.spread }));
  const entry = spread(data.m5);
  const setup = spread(data.m15);
  const originalLog = console.log;
  console.log = () => {};
  try {
    return await runSymbolCustomBacktestSimulation({
      symbolCustom: buildSymbolCustom(parameters, suffix),
      logic: new Logic(),
      logicName: LOGIC_NAME,
      candles: { setup, entry, higher: setup },
      parameters,
      costModel: { ...cost, source: `fixed_xauusd_presample_${suffix}` },
      initialBalance: INITIAL_BALANCE,
      options: { tradeStartTime: window.from, tradeEndTime: window.to, entryDelayBars: 0 },
    });
  } finally {
    console.log = originalLog;
  }
}

async function main() {
  if (fs.existsSync(OUTPUT_PATH)) throw new Error('Presample report already exists; frozen validation is single-use');
  const frozen = JSON.parse(fs.readFileSync(FROZEN_PATH, 'utf8'));
  const currentHash = hashFile(LOGIC_PATH);
  if (currentHash !== frozen.logicSourceSha256) throw new Error('Frozen source integrity failed');
  const manifest = JSON.parse(fs.readFileSync(path.join(CACHE_DIR, 'manifest.json'), 'utf8'));
  if (!manifest.readOnly || manifest.scope !== 'paper' || manifest.results.some((result) => result.errors.length)) {
    throw new Error('Paper candle cache manifest is not a clean read-only snapshot');
  }
  const data = {
    m5: JSON.parse(fs.readFileSync(path.join(CACHE_DIR, 'xauusd-5m-2022-2026.json'), 'utf8')),
    m15: JSON.parse(fs.readFileSync(path.join(CACHE_DIR, 'xauusd-15m-2022-2026.json'), 'utf8')),
  };
  const parameters = frozen.parameters;
  const annual = [];
  for (const window of WINDOWS) {
    const simulation = await run(data, parameters, window, COSTS.baseline, window.name);
    annual.push({ window, summary: compact(simulation.summary), diagnostics: diagnostics(simulation) });
    console.log(`[XAU SQUEEZE PRESAMPLE] ${window.name}: ${simulation.summary.trades} trades PF ${round(simulation.summary.profitFactor)}`);
  }
  const costs = {};
  for (const [name, cost] of Object.entries(COSTS)) {
    const simulation = await run(data, parameters, PRESAMPLE, cost, name);
    costs[name] = { summary: compact(simulation.summary), diagnostics: diagnostics(simulation) };
    console.log(`[XAU SQUEEZE PRESAMPLE] ${name}: ${simulation.summary.trades} trades PF ${round(simulation.summary.profitFactor)}`);
  }
  const report = {
    generatedAt: new Date().toISOString(),
    evidenceLevel: 'E3_unseen_historical_presample_only',
    status: 'frozen_candidate_presample_validated_formal_final_holdout_still_unavailable',
    warning: 'This chronologically earlier untouched sample is independent evidence, but it is not the protocol-required final 20% holdout and does not establish live readiness.',
    candidateId: frozen.candidateId,
    sourceIntegrity: { frozenLogicSha256: frozen.logicSourceSha256, currentLogicSha256: currentHash },
    dataSource: { scope: manifest.scope, server: manifest.server, accountMode: manifest.accountMode, manifestResults: manifest.results },
    parameters,
    presampleWindow: PRESAMPLE,
    costs: COSTS,
    annual,
    aggregateCosts: costs,
  };
  fs.writeFileSync(OUTPUT_PATH, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
  console.log(JSON.stringify({ outputPath: OUTPUT_PATH, evidenceLevel: report.evidenceLevel }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
