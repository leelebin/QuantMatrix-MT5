// Explicit user authorization is required. No application or trading service imports.
// Only selected credentials enter a local child's stdin; they never enter argv/stdout/files.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { parse } = require('dotenv');
const { parseLines } = require('./audit-us30-backtest-live-reconciliation');

function buildTargets(root, config) {
  const strategy = 'US30_PROBABILITY_RANGE_SCALPER_V1';
  const audits = fs.readdirSync(path.join(root, 'logs')).filter((f) => /^execution_audit\.log(?:\.\d+)?$/.test(f))
    .flatMap((f) => parseLines(fs.readFileSync(path.join(root, 'logs', f), 'utf8'), f));
  const stored = parseLines(fs.readFileSync(path.join(root, 'data/trading/trades.db'), 'utf8'), 'trades.db', true);
  return audits.filter(({ value: x }) => x.strategy === strategy && x.scope === 'live' && x.stage === 'ORDER_OPENED'
    && (x.timestamp?.startsWith('2026-07-13') || (x.timestamp >= '2026-07-28' && x.timestamp < '2026-08-12')))
    .map(({ value: x }) => {
      const positionId = String(x.details?.mt5PositionId ?? '');
      if (!/^[1-9]\d*$/.test(positionId)) throw new Error('EXACT_POSITION_REQUIRED');
      const candidates = stored.filter(({ value: t }) => t.strategy === strategy && t.symbol === x.symbol
        && String(t.mt5PositionId) === positionId);
      if (candidates.length !== 1) throw new Error('UNIQUE_LOCAL_POSITION_REQUIRED');
      const t = candidates[0].value;
      const storedAccountMatches = t.accountLogin && t.accountServer
        ? String(t.accountLogin) === String(config.login) && t.accountServer === config.server : null;
      if (storedAccountMatches === false) throw new Error('INCIDENT_ACCOUNT_MISMATCH');
      return { positionId, orderId: String(x.details?.orderId || ''), storedAccountMatches,
        entryDealId: String(t.mt5EntryDealId || ''), closeDealId: String(t.mt5CloseDealId || '') };
    });
}

async function main() {
  const root = process.cwd();
  const env = parse(fs.readFileSync(path.join(root, '.env')));
  const config = Object.fromEntries(['LOGIN', 'PASSWORD', 'SERVER'].map((key) =>
    [key.toLowerCase(), env[`MT5_LIVE_${key}`] || env[`MT5_${key}`]]));
  if (Object.values(config).some((value) => !value)) throw new Error('CONFIGURED_LIVE_CREDENTIALS_REQUIRED');
  const terminalPath = process.argv[2];
  if (!terminalPath || !path.basename(path.dirname(terminalPath)).startsWith('qm-us30-reconcile-')) {
    throw new Error('ISOLATED_AUDIT_TERMINAL_REQUIRED');
  }
  const targets = buildTargets(root, config);
  const child = spawn(env.PYTHON_PATH || 'python', ['-B', path.join(__dirname, 'fetch-us30-broker-evidence-readonly.py')],
    { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  let output = '';
  child.stdout.on('data', (part) => { output += part; });
  child.stderr.resume(); // Never echo unexpected dependency messages containing credentials.
  child.stdin.on('error', () => {});
  child.stdin.end(JSON.stringify({ ...config, terminalPath, targets }));
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill();
      child.stdout.destroy();
      child.stderr.destroy();
      reject(new Error('READ_ONLY_HELPER_TIMEOUT'));
    }, 60000);
    const finish = (error) => { clearTimeout(timer); error ? reject(error) : resolve(); };
    child.on('error', () => finish(new Error('READ_ONLY_HELPER_START_FAILED')));
    child.on('close', (code) => finish(code === 0 ? null : new Error('READ_ONLY_HELPER_FAILED')));
  });
  const result = JSON.parse(output);
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
}

if (require.main === module) main().catch((error) => {
  process.stdout.write(JSON.stringify({ status: 'READ_ONLY_COLLECTION_BLOCKED', code: error.message }) + '\n');
  process.exitCode = 1;
});
module.exports = { buildTargets };
