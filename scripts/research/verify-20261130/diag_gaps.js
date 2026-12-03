// Read-only: list strict-gate abnormal gaps per Elev8 series and window (60d warmup included).
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '../../..');
const dq = require(path.join(ROOT, 'src/services/backtestDataQualityService.js'));
const [elev, list, outFile] = process.argv.slice(2);
const WINDOWS = { EARLY: ['2023-04-02', '2024-06-01'], OLD: ['2024-04-02', '2025-06-01'], IS: ['2025-04-02', '2026-06-01'], OOS: ['2026-04-02', '2026-11-28'] };
const out = {};
for (const item of list.split(',')) {
  const [sym, tf] = item.split('/');
  const j = JSON.parse(fs.readFileSync(path.join(elev, sym, `${tf}.json`), 'utf8'));
  for (const [w, [a, b]] of Object.entries(WINDOWS)) {
    const A = Date.parse(a), B = Date.parse(b);
    const c = j.candles.filter((x) => { const t = Date.parse(x.time); return t >= A && t < B; });
    const r = dq.inspectCandles({ candles: c, symbol: sym, timeframe: tf, requestedRange: { from: new Date(A).toISOString(), to: new Date(B).toISOString() }, diagnostics: { finality: { contract: 'mt5_closed_bars_v1', closedOnly: true } } });
    const g = (r.abnormalGaps || []).map((x) => `${x.from}..${x.to}(${x.missingBars})`);
    out[`${item}|${w}`] = { valid: r.valid, errors: r.errors.map((e) => `${e.code}:${e.count || ''}`), abnormalGaps: g };
    console.log(item, w, r.valid, r.errors.map((e) => e.code + ':' + (e.count || '')).join(','), g.slice(0, 6).join(' '));
  }
}
if (outFile) fs.writeFileSync(outFile, JSON.stringify(out, null, 1));
