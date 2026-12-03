const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const crypto = require('crypto');
const WebSocket = require('ws');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const DEFAULT_PORT = 5101;
const DEFAULT_CDP_PORT = 9331;
const DEFAULT_LOGIC = 'US30_PROBABILITY_RANGE_SCALPER_V1';

function parseArgs(argv) {
  const options = {
    port: DEFAULT_PORT,
    cdpPort: DEFAULT_CDP_PORT,
    logicName: DEFAULT_LOGIC,
    startDate: '2025-07-17',
    endDate: '2026-07-17',
    initialBalance: 500,
    allowZeroTrades: false,
    screenshot: path.join(os.tmpdir(), 'quantmatrix-symbol-custom-backtest-e2e.png'),
  };
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    const value = argv[index + 1];
    if (key === '--port') options.port = Number(value);
    if (key === '--cdp-port') options.cdpPort = Number(value);
    if (key === '--logic') options.logicName = value;
    if (key === '--start') options.startDate = value;
    if (key === '--end') options.endDate = value;
    if (key === '--balance') options.initialBalance = Number(value);
    if (key === '--screenshot') options.screenshot = path.resolve(value);
    if (key === '--allow-zero-trades') {
      options.allowZeroTrades = true;
      continue;
    }
    if (key.startsWith('--')) index += 1;
  }
  return options;
}

function loadLatestNedbRecord(filePath, predicate) {
  const rows = new Map();
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/).filter(Boolean);
  lines.forEach((line) => {
    const row = JSON.parse(line);
    if (!row || !row._id) return;
    if (row.$$deleted === true) rows.delete(row._id);
    else rows.set(row._id, row);
  });
  return Array.from(rows.values()).find(predicate) || null;
}

function findBrowserExecutable() {
  const candidates = [
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  ];
  return candidates.find((candidate) => fs.existsSync(candidate)) || null;
}

async function waitFor(check, timeoutMs, label, intervalMs = 250) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const value = await check();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error(`Timed out waiting for ${label}${lastError ? `: ${lastError.message}` : ''}`);
}

class CdpClient {
  constructor(url) {
    this.url = url;
    this.ws = null;
    this.nextId = 1;
    this.pending = new Map();
  }

  async connect() {
    this.ws = new WebSocket(this.url);
    await new Promise((resolve, reject) => {
      this.ws.once('open', resolve);
      this.ws.once('error', reject);
    });
    this.ws.on('message', (payload) => {
      const message = JSON.parse(payload.toString());
      if (!message.id || !this.pending.has(message.id)) return;
      const { resolve, reject } = this.pending.get(message.id);
      this.pending.delete(message.id);
      if (message.error) reject(new Error(message.error.message));
      else resolve(message.result || {});
    });
  }

  call(method, params = {}) {
    const id = this.nextId;
    this.nextId += 1;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate(expression) {
    const response = await this.call('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (response.exceptionDetails) {
      const detail = response.exceptionDetails.exception?.description
        || response.exceptionDetails.text
        || 'Browser evaluation failed';
      throw new Error(detail);
    }
    return response.result?.value;
  }

  close() {
    if (this.ws) this.ws.close();
  }
}

async function waitForHttp(url, timeoutMs = 30_000) {
  return waitFor(async () => {
    const response = await fetch(url).catch(() => null);
    return response && response.ok;
  }, timeoutMs, url);
}

async function verifyWindowedChartViewport(cdp) {
  const target = await cdp.evaluate(`(() => {
    const chartData = getActiveSingleBacktestResult()?.chartData || {};
    const candles = Array.isArray(chartData.candles) ? chartData.candles : [];
    const chartElement = document.getElementById('btChart');
    if (!chartData.windowing?.enabled || candles.length < 20 || !chartElement?._fullLayout) {
      return { applicable: false, passed: true };
    }
    const startIndex = Math.max(2, Math.floor(candles.length * 0.45));
    const endIndex = Math.min(candles.length - 1, startIndex + Math.max(12, Math.floor(candles.length * 0.12)));
    const from = candles[startIndex]?.time;
    const to = candles[endIndex]?.time;
    if (!from || !to) return { applicable: false, passed: true };
    return { applicable: true, from, to };
  })()`);
  if (!target.applicable) return target;

  await cdp.evaluate(`Plotly.relayout(document.getElementById('btChart'), {
    'xaxis.range': [${JSON.stringify(target.from)}, ${JSON.stringify(target.to)}]
  }).then(() => true)`);

  await waitFor(
    () => cdp.evaluate(`backtestWindowedChartState.preloadState !== 'loading'`),
    300_000,
    'complete raw candle history preload after chart pan',
    500,
  );
  await new Promise((resolve) => setTimeout(resolve, 800));

  const result = await cdp.evaluate(`(() => {
    const range = document.getElementById('btChart')?._fullLayout?.xaxis?.range || [];
    const targetFrom = new Date(${JSON.stringify(target.from)}).getTime();
    const targetTo = new Date(${JSON.stringify(target.to)}).getTime();
    const actualFrom = new Date(range[0]).getTime();
    const actualTo = new Date(range[1]).getTime();
    const toleranceMs = 1_000;
    return {
      applicable: true,
      target: { from: ${JSON.stringify(target.from)}, to: ${JSON.stringify(target.to)} },
      actual: { from: range[0] || null, to: range[1] || null },
      preloadState: backtestWindowedChartState.preloadState,
      passed: Number.isFinite(actualFrom)
        && Number.isFinite(actualTo)
        && Math.abs(actualFrom - targetFrom) <= toleranceMs
        && Math.abs(actualTo - targetTo) <= toleranceMs,
    };
  })()`);
  if (!result.passed) {
    throw new Error(`Windowed chart viewport reset after pan: ${JSON.stringify(result)}`);
  }
  return result;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const browserExecutable = findBrowserExecutable();
  if (!browserExecutable) throw new Error('Microsoft Edge or Google Chrome is required');

  const symbolCustom = loadLatestNedbRecord(
    path.join(PROJECT_ROOT, 'data', 'trading', 'symbol_customs.db'),
    (row) => row.symbolCustomName === options.logicName || row.logicName === options.logicName,
  );
  if (!symbolCustom) throw new Error(`SymbolCustom not found: ${options.logicName}`);

  const isolatedRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'quantmatrix-backtest-e2e-'));
  const browserProfile = path.join(isolatedRoot, 'browser');
  const email = `codex-backtest-${Date.now()}@local.test`;
  const password = `Codex-${crypto.randomBytes(12).toString('hex')}!`;
  let browserProcess = null;
  let cdp = null;
  let serverModule = null;

  Object.assign(process.env, {
    NODE_ENV: 'test',
    PORT: String(options.port),
    JWT_SECRET: crypto.randomBytes(32).toString('hex'),
    JWT_REFRESH_SECRET: crypto.randomBytes(32).toString('hex'),
    ALLOW_SELF_REGISTRATION: 'false',
    TRADING_ENABLED: 'false',
    PAPER_TRADING_ENABLED: 'false',
    SYMBOL_CUSTOM_PAPER_ENABLED: 'false',
    SYMBOL_CUSTOM_LIVE_ENABLED: 'false',
    TELEGRAM_HEARTBEAT_ENABLED: 'false',
    DATA_SYNC_SCHEDULE_ENABLED: 'false',
    HISTORICAL_CANDLE_CACHE_TEST_ENABLED: 'true',
    BACKTEST_ARCHIVE_ENABLED: 'false',
    PARITY_AUDIT_SCHEDULE_ENABLED: 'false',
    BACKTEST_SNAPSHOT_STORE_DIR: path.join(isolatedRoot, 'snapshots'),
    SYMBOL_CUSTOM_BACKTEST_DETAILS_DIR: path.join(isolatedRoot, 'details'),
  });

  try {
    const User = require('../src/models/User');
    const { symbolCustomsDb } = require('../src/config/db');
    await User.create({ name: 'Codex Backtest E2E', email, password, role: 'admin' });
    await symbolCustomsDb.insert(symbolCustom);

    serverModule = require('../src/server');
    const baseUrl = `http://127.0.0.1:${options.port}`;
    await waitForHttp(`${baseUrl}/api/auth/config`, 45_000);

    browserProcess = spawn(browserExecutable, [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      `--user-data-dir=${browserProfile}`,
      `--remote-debugging-port=${options.cdpPort}`,
      baseUrl,
    ], { stdio: 'ignore', windowsHide: true });

    const target = await waitFor(async () => {
      const response = await fetch(`http://127.0.0.1:${options.cdpPort}/json/list`).catch(() => null);
      if (!response || !response.ok) return null;
      const targets = await response.json();
      return targets.find((item) => item.type === 'page' && item.url.startsWith(baseUrl));
    }, 30_000, 'browser page target');

    cdp = new CdpClient(target.webSocketDebuggerUrl);
    await cdp.connect();
    await cdp.call('Page.enable');
    await cdp.call('Runtime.enable');
    await cdp.call('Emulation.setDeviceMetricsOverride', {
      width: 1920,
      height: 1080,
      deviceScaleFactor: 1,
      mobile: false,
    });

    await waitFor(
      () => cdp.evaluate("Boolean(document.getElementById('loginEmail'))"),
      30_000,
      'login form',
    );
    await cdp.evaluate(`(() => {
      document.getElementById('loginEmail').value = ${JSON.stringify(email)};
      document.getElementById('loginPassword').value = ${JSON.stringify(password)};
      document.querySelector('#loginForm .btn-primary').click();
      return true;
    })()`);
    await waitFor(
      () => cdp.evaluate("document.getElementById('app')?.style.display !== 'none'"),
      30_000,
      'authenticated application',
    );
    await waitFor(
      () => cdp.evaluate(`Boolean(
        typeof switchBacktestExecutionMode === 'function'
        && typeof loadBacktestSymbolCustoms === 'function'
        && document.getElementById('btExecutionMode')
      )`),
      30_000,
      'backtest page scripts',
    );
    await waitFor(
      () => cdp.evaluate(`Boolean(
        Array.isArray(availableSymbols)
        && availableSymbols.includes(${JSON.stringify(symbolCustom.symbol)})
        && Array.from(document.getElementById('btSymbol')?.options || [])
          .some((option) => option.value === ${JSON.stringify(symbolCustom.symbol)})
      )`),
      30_000,
      `backtest symbol option ${symbolCustom.symbol}`,
    );

    await cdp.evaluate(`(async () => {
      document.querySelector('nav button[data-page="backtest"]').click();
      await switchBacktestExecutionMode('symbolCustom');
      const symbolSelect = document.getElementById('btSymbol');
      symbolSelect.value = ${JSON.stringify(symbolCustom.symbol)};
      await loadBacktestSymbolCustoms(${JSON.stringify(symbolCustom._id)});
      selectBacktestSymbolCustom(${JSON.stringify(symbolCustom._id)});
      document.getElementById('btStartDate').value = ${JSON.stringify(options.startDate)};
      document.getElementById('btEndDate').value = ${JSON.stringify(options.endDate)};
      document.getElementById('btBalance').value = ${JSON.stringify(String(options.initialBalance))};
      return {
        mode: document.getElementById('btExecutionMode').value,
        symbol: symbolSelect.value,
        symbolCustomId: document.getElementById('btSymbolCustomSelect').value,
      };
    })()`);

    const configured = await cdp.evaluate(`({
      mode: document.getElementById('btExecutionMode').value,
      symbol: document.getElementById('btSymbol').value,
      symbolCustomId: document.getElementById('btSymbolCustomSelect').value,
      runDisabled: document.getElementById('btRunBtn').disabled,
    })`);
    if (configured.mode !== 'symbolCustom'
      || configured.symbol !== symbolCustom.symbol
      || configured.symbolCustomId !== symbolCustom._id
      || configured.runDisabled) {
      throw new Error(`Backtest form configuration failed: ${JSON.stringify(configured)}`);
    }

    await cdp.evaluate("document.getElementById('btRunBtn').click(); true");
    await waitFor(
      () => cdp.evaluate(`Boolean(
        typeof getActiveSingleBacktestResult === 'function'
        && getActiveSingleBacktestResult()?.status === 'completed'
        && document.getElementById('btRunBtn').disabled === false
        && document.getElementById('btChart')?.classList.contains('js-plotly-plot')
      )`),
      300_000,
      'completed SymbolCustom browser backtest',
      1000,
    );

    const result = await cdp.evaluate(`(() => {
      const current = getActiveSingleBacktestResult() || {};
      const summary = current.summary || {};
      const chart = current.chartData || {};
      const chartElement = document.getElementById('btChart');
      return {
        id: current._id || current.id || null,
        status: current.status,
        trades: Number(summary.trades ?? summary.totalTrades ?? 0),
        rawSignals: Number(summary.rawSignals || 0),
        openedSignals: Number(summary.openedSignals || 0),
        winRate: summary.winRate,
        profitFactor: summary.profitFactor,
        finalBalance: current.finalBalance,
        equityPoints: Array.isArray(current.equityCurve) ? current.equityCurve.length : 0,
        chartCandles: Array.isArray(chart.candles) ? chart.candles.length : 0,
        chartTradeEvents: Array.isArray(chart.tradeEvents) ? chart.tradeEvents.length : 0,
        windowingEnabled: chart.windowing?.enabled === true,
        plotlyRendered: Boolean(chartElement && chartElement.classList.contains('js-plotly-plot')),
        resultText: document.getElementById('btResult')?.innerText || '',
        chartText: chartElement?.innerText || '',
        zeroTradeDiagnosed: /strategy produced no executable trades|every signal was rejected before entry/i
          .test(document.getElementById('btResult')?.innerText || ''),
      };
    })()`);

    const assertions = {
      completed: result.status === 'completed',
      hasTrades: result.trades > 0 || (options.allowZeroTrades && result.trades === 0),
      hasSignals: (result.rawSignals > 0 && result.openedSignals > 0)
        || (options.allowZeroTrades && result.trades === 0 && result.zeroTradeDiagnosed),
      hasEquity: result.equityPoints > 0,
      hasCandles: result.chartCandles > 0,
      hasTradeEvents: result.chartTradeEvents > 0 || (options.allowZeroTrades && result.trades === 0),
      chartRendered: result.plotlyRendered,
      zeroTradeDiagnosed: result.trades > 0 || result.zeroTradeDiagnosed,
    };
    if (Object.values(assertions).some((value) => value !== true)) {
      throw new Error(`Browser assertions failed: ${JSON.stringify({ assertions, result }, null, 2)}`);
    }
    const viewport = await verifyWindowedChartViewport(cdp);

    const screenshot = await cdp.call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
    fs.mkdirSync(path.dirname(options.screenshot), { recursive: true });
    fs.writeFileSync(options.screenshot, Buffer.from(screenshot.data, 'base64'));

    process.stdout.write(`${JSON.stringify({
      success: true,
      safety: {
        nodeEnv: process.env.NODE_ENV,
        tradingEnabled: process.env.TRADING_ENABLED,
        paperTradingEnabled: process.env.PAPER_TRADING_ENABLED,
        symbolCustomPaperEnabled: process.env.SYMBOL_CUSTOM_PAPER_ENABLED,
        symbolCustomLiveEnabled: process.env.SYMBOL_CUSTOM_LIVE_ENABLED,
      },
      form: configured,
      assertions,
      viewport,
      result,
      screenshot: options.screenshot,
    }, null, 2)}\n`);
  } finally {
    if (cdp) cdp.close();
    if (browserProcess && !browserProcess.killed) {
      browserProcess.kill();
      await Promise.race([
        new Promise((resolve) => browserProcess.once('exit', resolve)),
        new Promise((resolve) => setTimeout(resolve, 2_000)),
      ]);
    }
    if (serverModule?.server) await new Promise((resolve) => serverModule.server.close(resolve));
    try {
      fs.rmSync(isolatedRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch (error) {
      console.warn(`[E2E] Deferred temporary directory cleanup: ${error.message}`);
    }
  }
}

main().then(() => process.exit(0)).catch((error) => {
  console.error(error.stack || error.message);
  process.exit(1);
});
