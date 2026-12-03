// Build main-run job lists split across N workers (balanced by entry-timeframe weight).
const fs = require('fs'), path = require('path');
const [outDir, N] = [process.argv[2], Number(process.argv[3] || 6)];
const inv = require(path.resolve(__dirname, '../../../reports/strategy-verification-20261130/inventory.json'));
const WINDOWS = [
  { name: 'EARLY', start: '2023-06-01', end: '2024-05-31' },
  { name: 'OLD', start: '2024-06-01', end: '2025-05-31' },
  { name: 'IS', start: '2025-06-01', end: '2026-05-31' },
  { name: 'OOS', start: '2026-06-01', end: '2026-11-27' },
];
const W = { '1m': 6, '5m': 1, '15m': 0.4, '30m': 0.2, '1h': 0.15 };
const heavy = inv.filter((r) => r.timeframes.entryTimeframe === '1m');
const rest = inv.filter((r) => r.timeframes.entryTimeframe !== '1m').sort((a, b) => (W[b.timeframes.entryTimeframe] || 1) - (W[a.timeframes.entryTimeframe] || 1));
const buckets = Array.from({ length: N }, () => ({ w: 0, jobs: [] }));
const put = (cfg, b) => { for (const w of WINDOWS) b.jobs.push({ key: `main|${cfg.id}|${w.name}`, id: cfg.id, window: w }); b.w += (W[cfg.timeframes.entryTimeframe] || 1) * 4; };
heavy.forEach((c, i) => put(c, buckets[i % 2]));
for (const c of rest) put(c, buckets.reduce((m, b) => (b.w < m.w ? b : m)));
fs.mkdirSync(outDir, { recursive: true });
buckets.forEach((b, i) => { fs.mkdirSync(path.join(outDir, `w${i}`), { recursive: true }); fs.writeFileSync(path.join(outDir, `w${i}`, 'jobs.json'), JSON.stringify(b.jobs)); console.log(`w${i}`, b.w.toFixed(1), b.jobs.length); });
