const fs = require('fs');
const os = require('os');
const path = require('path');
const dotenv = require('dotenv');

const DEFAULT_OUTPUT = path.resolve(
  process.cwd(),
  'reports',
  'nas100-mt5-history-source-audit-2026-06-23.json'
);

function readTextFile(filePath) {
  const buffer = fs.readFileSync(filePath);
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return buffer.subarray(2).toString('utf16le');
  }
  return buffer.toString('utf8').replace(/^\uFEFF/, '');
}
function normalizePath(value) {
  return path.resolve(String(value || '').trim().replace(/^['"]|['"]$/g, ''))
    .replace(/[\\/]+/g, path.sep)
    .replace(/[\\/]+$/, '')
    .toLowerCase();
}

function parseMaxBars(text = '') {
  const match = String(text).match(/^MaxBars\s*=\s*(\d+)\s*$/im);
  return match ? Number(match[1]) : null;
}

function readEnvFile(envPath = path.resolve(process.cwd(), '.env')) {
  if (!fs.existsSync(envPath)) return {};
  return dotenv.parse(fs.readFileSync(envPath, 'utf8'));
}

function findTerminalDataDir(terminalRoot, configuredTerminalPath) {
  const installDir = normalizePath(path.dirname(configuredTerminalPath));
  if (!fs.existsSync(terminalRoot)) return null;
  for (const entry of fs.readdirSync(terminalRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dataDir = path.join(terminalRoot, entry.name);
    const originPath = path.join(dataDir, 'origin.txt');
    if (!fs.existsSync(originPath)) continue;
    const origin = normalizePath(readTextFile(originPath));
    if (origin === installDir) return dataDir;
  }
  return null;
}

function listHistoryFiles(historyDir) {
  if (!historyDir || !fs.existsSync(historyDir)) return [];
  return fs.readdirSync(historyDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /^\d{4}\.hcc$/i.test(entry.name))
    .map((entry) => {
      const fullPath = path.join(historyDir, entry.name);
      const stat = fs.statSync(fullPath);
      return {
        year: Number(entry.name.slice(0, 4)),
        bytes: stat.size,
        lastModifiedAt: stat.mtime.toISOString(),
      };
    })
    .sort((left, right) => left.year - right.year);
}

function auditScope({ scope, env, terminalRoot }) {
  const prefix = scope === 'paper' ? 'MT5_PAPER' : 'MT5_LIVE';
  const configuredPath = env[`${prefix}_PATH`] || null;
  const server = env[`${prefix}_SERVER`] || null;
  const dataDir = configuredPath ? findTerminalDataDir(terminalRoot, configuredPath) : null;
  const commonIni = dataDir ? path.join(dataDir, 'config', 'common.ini') : null;
  const maxBars = commonIni && fs.existsSync(commonIni)
    ? parseMaxBars(readTextFile(commonIni))
    : null;
  const historyDir = dataDir && server
    ? path.join(dataDir, 'bases', server, 'history', 'NAS100')
    : null;
  const historyFiles = listHistoryFiles(historyDir);

  return {
    scope,
    server,
    terminalPathConfigured: Boolean(configuredPath),
    terminalDataFound: Boolean(dataDir),
    terminalDataId: dataDir ? path.basename(dataDir) : null,
    maxBars,
    nas100HistoryFound: historyFiles.length > 0,
    historyYears: historyFiles.map((entry) => entry.year),
    historyFiles,
    totalHistoryBytes: historyFiles.reduce((sum, entry) => sum + entry.bytes, 0),
  };
}

function buildAudit({ env = readEnvFile(), terminalRoot } = {}) {
  const resolvedTerminalRoot = terminalRoot || path.join(
    process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'),
    'MetaQuotes',
    'Terminal'
  );
  const scopes = ['live', 'paper'].map((scope) => auditScope({
    scope,
    env,
    terminalRoot: resolvedTerminalRoot,
  }));
  const live = scopes.find((entry) => entry.scope === 'live');
  const paper = scopes.find((entry) => entry.scope === 'paper');

  return {
    generatedAt: new Date().toISOString(),
    symbol: 'NAS100',
    readOnly: true,
    credentialsIncluded: false,
    scopes,
    findings: {
      liveChartHistoryLikelyCapped: Number.isFinite(live?.maxBars) && live.maxBars <= 100000,
      paperHasHigherChartLimit: Number.isFinite(paper?.maxBars)
        && Number.isFinite(live?.maxBars)
        && paper.maxBars > live.maxBars,
      paperHasPre2025Hcc: paper?.historyYears?.some((year) => year < 2025) === true,
      liveHasPre2025Hcc: live?.historyYears?.some((year) => year < 2025) === true,
    },
    conclusion: 'Local HCC presence proves cached yearly NAS100 history exists, but does not prove API-visible M5 bars. A scoped read-only candle fetch and overlap comparison are still required before using the broader paper history in validation.',
    nextStep: 'Run scripts/fetch-nas100-scoped-candles.js with --scope=paper, then compare overlapping paper/live OHLC before extending fixed holdout validation.',
  };
}

function main() {
  const outputArg = process.argv.find((entry) => entry.startsWith('--output='));
  const output = path.resolve(
    outputArg ? outputArg.slice('--output='.length) : (process.env.NAS100_HISTORY_AUDIT_OUTPUT || DEFAULT_OUTPUT)
  );
  const report = buildAudit();
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({ output, ...report }, null, 2));
  return report;
}

if (require.main === module) main();

module.exports = {
  auditScope,
  buildAudit,
  findTerminalDataDir,
  listHistoryFiles,
  normalizePath,
  parseMaxBars,
  readEnvFile,
  readTextFile,
};
