const fs = require('fs');
const path = require('path');

Object.assign(process.env, {
  TRADING_ENABLED: 'false',
  PAPER_TRADING_ENABLED: 'false',
  SYMBOL_CUSTOM_PAPER_ENABLED: 'false',
  SYMBOL_CUSTOM_LIVE_ENABLED: 'false',
  TELEGRAM_HEARTBEAT_ENABLED: 'false',
  DATA_SYNC_SCHEDULE_ENABLED: 'false',
  PARITY_AUDIT_SCHEDULE_ENABLED: 'false',
});

const { getSymbolCustomLogic, isSymbolCustomRegistered } = require('../src/symbolCustom/registry');
const { PLACEHOLDER_SYMBOL_CUSTOM } = require('../src/symbolCustom/logics/PlaceholderSymbolCustom');
const backtestDataQualityService = require('../src/services/backtestDataQualityService');
const candleProvider = require('../src/services/symbolCustomCandleProviderService');
const runner = require('../src/services/symbolCustomBacktestRunnerService');
const mt5Service = require('../src/services/mt5Service');
const { normalizeDateRange } = require('../src/utils/candleRange');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const DEFAULT_START_DATE = '2025-07-17';
const DEFAULT_END_DATE = '2026-07-17';

function parseArgs(argv) {
  const options = {
    startDate: DEFAULT_START_DATE,
    endDate: DEFAULT_END_DATE,
    symbols: null,
    logics: null,
    excludeSymbols: [],
    requireTrades: true,
    output: path.join(PROJECT_ROOT, 'tmp', 'symbol-custom-backtest-matrix.json'),
  };

  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    const value = argv[index + 1];
    if (key === '--allow-zero-trades') {
      options.requireTrades = false;
      continue;
    }
    if (key === '--start') options.startDate = value;
    else if (key === '--end') options.endDate = value;
    else if (key === '--symbols') options.symbols = String(value || '').split(',').map(normalizeSymbol).filter(Boolean);
    else if (key === '--logics') options.logics = String(value || '').split(',').map((item) => item.trim()).filter(Boolean);
    else if (key === '--exclude-symbols') options.excludeSymbols = String(value || '').split(',').map(normalizeSymbol).filter(Boolean);
    else if (key === '--output') options.output = path.resolve(value);
    else continue;
    index += 1;
  }
  return options;
}

function normalizeSymbol(value) {
  return String(value || '').trim().toUpperCase();
}

function loadCurrentNedbRows(filePath) {
  const rows = new Map();
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/).filter(Boolean);
  for (const line of lines) {
    const row = JSON.parse(line);
    if (!row || !row._id) continue;
    if (row.$$deleted === true) rows.delete(row._id);
    else rows.set(row._id, row);
  }
  return Array.from(rows.values());
}

function getLogicName(record = {}) {
  return record.logicName || record.registryLogicName || record.symbolCustomName || '';
}

function isEligible(record = {}) {
  const status = String(record.status || '').trim().toLowerCase();
  const logicName = getLogicName(record);
  return Boolean(record.symbol)
    && Boolean(logicName)
    && logicName !== PLACEHOLDER_SYMBOL_CUSTOM
    && !['archived', 'disabled'].includes(status)
    && record.schemaSyncStatus?.registered !== false
    && isSymbolCustomRegistered(logicName);
}

function normalizeTimeframes(timeframes = {}) {
  const entry = candleProvider.normalizeTimeframe(timeframes.entryTimeframe);
  const setup = candleProvider.normalizeTimeframe(timeframes.setupTimeframe) || entry;
  const higher = candleProvider.normalizeTimeframe(timeframes.higherTimeframe) || setup;
  return { entry, setup, higher };
}

function topCounts(counts = {}, limit = 8) {
  return Object.entries(counts)
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
    .slice(0, limit)
    .map(([reason, count]) => ({ reason, count }));
}

function validateChartCandles(candles = []) {
  if (!Array.isArray(candles) || candles.length === 0) return false;
  return candles.every((candle) => {
    const time = Date.parse(candle.time || candle.timestamp || candle.date);
    const open = Number(candle.open);
    const high = Number(candle.high);
    const low = Number(candle.low);
    const close = Number(candle.close);
    return Number.isFinite(time)
      && [open, high, low, close].every(Number.isFinite)
      && high >= Math.max(open, close, low)
      && low <= Math.min(open, close, high);
  });
}

function buildQualityReport(record, candles, requestedRange) {
  const timeframes = normalizeTimeframes(record.timeframes || {});
  const datasets = ['entry', 'setup', 'higher'].map((role) => backtestDataQualityService.inspectCandles({
    candles: candles[role] || [],
    symbol: record.symbol,
    timeframe: timeframes[role],
    requestedRange,
    diagnostics: candles[role]?.cacheDiagnostics || null,
    dataPolicy: backtestDataQualityService.DATA_POLICY_STRICT,
  }));
  return backtestDataQualityService.combineQualityReports(
    datasets,
    backtestDataQualityService.DATA_POLICY_STRICT,
  );
}

function summarizeQuality(quality = {}) {
  return {
    status: quality.status,
    valid: quality.valid === true,
    promotionEligible: quality.promotionEligible === true,
    errors: (quality.errors || []).map((item) => item.reasonCode || item.code || item.message || String(item)),
    warnings: (quality.warnings || []).map((item) => item.reasonCode || item.code || item.message || String(item)),
    datasets: (quality.datasets || []).map((dataset) => ({
      timeframe: dataset.calendar?.timeframe || null,
      status: dataset.status,
      candleCount: dataset.candleCount,
      range: dataset.range,
      abnormalGapCount: dataset.abnormalGaps?.length || 0,
      unrecoverableTinyGapCount: dataset.unrecoverableTinyFeedGaps?.length || 0,
    })),
  };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const normalizedRange = normalizeDateRange(options.startDate, options.endDate);
  const requestedRange = {
    from: normalizedRange.start.toISOString(),
    to: normalizedRange.endExclusive.toISOString(),
  };
  const records = loadCurrentNedbRows(path.join(PROJECT_ROOT, 'data', 'trading', 'symbol_customs.db'))
    .filter(isEligible)
    .filter((record) => !options.symbols || options.symbols.includes(normalizeSymbol(record.symbol)))
    .filter((record) => !options.logics || options.logics.includes(record.symbolCustomName) || options.logics.includes(getLogicName(record)))
    .filter((record) => !options.excludeSymbols.includes(normalizeSymbol(record.symbol)))
    .sort((left, right) => (
      normalizeSymbol(left.symbol).localeCompare(normalizeSymbol(right.symbol))
      || String(left.symbolCustomName).localeCompare(String(right.symbolCustomName))
    ));

  if (records.length === 0) throw new Error('No eligible SymbolCustom records matched the matrix filters');

  const candleCache = new Map();
  const results = [];
  const startedAt = Date.now();
  const progressPath = `${options.output}.progress.jsonl`;
  fs.mkdirSync(path.dirname(options.output), { recursive: true });
  fs.writeFileSync(progressPath, '');
  let activeSymbol = null;

  const recordResult = (result) => {
    results.push(result);
    fs.appendFileSync(progressPath, `${JSON.stringify(result)}\n`);
    process.stderr.write(
      `  -> ${result.status}; candles=${result.candleCounts?.entry || 0}; trades=${result.trades || 0}; chart=${result.chartReady ? 'ready' : 'missing'}; ${result.elapsedMs}ms\n`,
    );
  };

  const fetchTimeframe = (symbol, timeframe) => {
    const cacheKey = `${normalizeSymbol(symbol)}:${timeframe}`;
    if (!candleCache.has(cacheKey)) {
      candleCache.set(cacheKey, candleProvider.getSymbolCustomCandles({
        symbol,
        timeframes: {
          entryTimeframe: timeframe,
          setupTimeframe: timeframe,
          higherTimeframe: timeframe,
        },
        startDate: options.startDate,
        endDate: options.endDate,
      }).then((candles) => candles.entry));
    }
    return candleCache.get(cacheKey);
  };

  for (let index = 0; index < records.length; index += 1) {
    const record = records[index];
    const logicName = getLogicName(record);
    const timeframes = normalizeTimeframes(record.timeframes || {});
    const normalizedSymbol = normalizeSymbol(record.symbol);
    if (activeSymbol && activeSymbol !== normalizedSymbol) {
      candleCache.clear();
      if (typeof global.gc === 'function') global.gc();
    }
    activeSymbol = normalizedSymbol;
    const resultStartedAt = Date.now();
    process.stderr.write(`[${index + 1}/${records.length}] ${record.symbol} ${record.symbolCustomName}\n`);

    try {
      const [entry, setup, higher] = await Promise.all([
        fetchTimeframe(record.symbol, timeframes.entry),
        fetchTimeframe(record.symbol, timeframes.setup),
        fetchTimeframe(record.symbol, timeframes.higher),
      ]);
      const candles = { entry, setup, higher };
      const quality = buildQualityReport(record, candles, requestedRange);
      const candleCounts = Object.fromEntries(['entry', 'setup', 'higher'].map((role) => [role, candles[role]?.length || 0]));
      const chartReady = validateChartCandles(candles.entry || []);

      if (!quality.valid) {
        recordResult({
          symbol: record.symbol,
          symbolCustomName: record.symbolCustomName,
          logicName,
          status: 'invalid_data',
          ok: false,
          chartReady,
          candleCounts,
          quality: summarizeQuality(quality),
          elapsedMs: Date.now() - resultStartedAt,
        });
        continue;
      }

      const logic = getSymbolCustomLogic(logicName);
      const simulation = await runner.runSymbolCustomBacktestSimulation({
        symbolCustom: record,
        logic,
        logicName,
        candles,
        parameters: record.parameters || {},
        costModel: {},
        initialBalance: 500,
        options: {
          tradeStartTime: normalizedRange.start.toISOString(),
          tradeEndTime: normalizedRange.endExclusive.toISOString(),
          simulationContractVersion: 'v2_next_bar_open',
        },
      });
      const trades = simulation.summary?.trades || 0;
      const zeroTradeReason = trades === 0
        ? (simulation.summary?.rawSignals > 0 ? 'all_signals_rejected' : 'strategy_no_signal')
        : null;
      recordResult({
        symbol: record.symbol,
        symbolCustomName: record.symbolCustomName,
        logicName,
        status: simulation.status,
        ok: simulation.status === 'completed' && chartReady && (!options.requireTrades || trades > 0),
        chartReady,
        candleCounts,
        trades,
        rawSignals: simulation.summary?.rawSignals || 0,
        openedSignals: simulation.summary?.openedSignals || 0,
        rejectedSignals: simulation.summary?.rejectedSignals || 0,
        zeroTradeReason,
        topNoSignalReasons: topCounts(simulation.summary?.noSignalReasonCounts),
        topRejectedReasons: topCounts((simulation.summary?.rejectedSignalDetails || []).reduce((counts, detail) => {
          const key = detail.reasonCode || 'UNKNOWN_REJECTION';
          counts[key] = (counts[key] || 0) + 1;
          return counts;
        }, {})),
        profitFactor: simulation.summary?.profitFactor ?? null,
        returnPercent: simulation.initialBalance > 0
          ? ((simulation.finalBalance - simulation.initialBalance) / simulation.initialBalance) * 100
          : null,
        quality: summarizeQuality(quality),
        elapsedMs: Date.now() - resultStartedAt,
      });
    } catch (error) {
      recordResult({
        symbol: record.symbol,
        symbolCustomName: record.symbolCustomName,
        logicName,
        status: 'failed',
        ok: false,
        chartReady: false,
        error: error.stack || error.message || String(error),
        elapsedMs: Date.now() - resultStartedAt,
      });
    }
  }

  const bySymbol = results.reduce((groups, result) => {
    if (!groups[result.symbol]) groups[result.symbol] = { total: 0, passed: 0, withTrades: 0, chartReady: 0 };
    const group = groups[result.symbol];
    group.total += 1;
    if (result.ok) group.passed += 1;
    if ((result.trades || 0) > 0) group.withTrades += 1;
    if (result.chartReady) group.chartReady += 1;
    return groups;
  }, {});
  const report = {
    generatedAt: new Date().toISOString(),
    period: { startDate: options.startDate, endDate: options.endDate },
    requireTrades: options.requireTrades,
    totals: {
      records: results.length,
      passed: results.filter((result) => result.ok).length,
      failed: results.filter((result) => !result.ok).length,
      withTrades: results.filter((result) => (result.trades || 0) > 0).length,
      chartReady: results.filter((result) => result.chartReady).length,
      elapsedMs: Date.now() - startedAt,
    },
    bySymbol,
    results,
  };

  fs.writeFileSync(options.output, `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (report.totals.failed > 0) process.exitCode = 1;
}

main()
  .catch((error) => {
    process.stderr.write(`${error.stack || error.message || error}\n`);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (typeof mt5Service.disconnect === 'function') {
      await mt5Service.disconnect().catch(() => {});
    }
  });
