// Build cross-symbol jobs: same logic + params, data from a similar Elev8 symbol.
// Scaling (documented in summary): absolute price-unit params x k, k = median daily (H-L) range target/source over IS;
// logic-level absolute spread caps disabled (not transferable), spreadPointSize -> target point; costs = real target bar spreads.
const fs = require('fs'), path = require('path');
const [elev, outDir, N] = [process.argv[2], process.argv[3], Number(process.argv[4] || 4)];
const ROOT = path.resolve(__dirname, '../../..');
const inv = require(path.join(ROOT, 'reports/strategy-verification-20261130/inventory.json'));
const db = new Map(); for (const l of fs.readFileSync(path.join(ROOT, 'data/trading/symbol_customs.db'), 'utf8').split('\n')) { if (!l.trim()) continue; let o; try { o = JSON.parse(l); } catch { continue; } if (o.$$deleted) db.delete(o._id); else if (o._id) db.set(o._id, o); }
const MAP = { US30: ['NAS100', 'SPX500', 'GER40'], NAS100: ['US30', 'SPX500', 'GER40'], XAUUSD: ['XAGUSD'], XAGUSD: ['XAUUSD'], XTIUSD: ['XBRUSD'], XBRUSD: ['XTIUSD'], USDJPY: ['EURJPY', 'GBPJPY'] };
const WINDOWS = [{ name: 'IS', start: '2025-06-01', end: '2026-05-31' }, { name: 'OOS', start: '2026-06-01', end: '2026-11-27' }];
const info = {}, range = {};
const medRange = (sym) => {
  if (range[sym]) return range[sym];
  const j = JSON.parse(fs.readFileSync(path.join(elev, sym, '1h.json'), 'utf8')); info[sym] = j.symbolInfo;
  const d = new Map(); for (const c of j.candles) { if (c.time < '2025-06-01' || c.time >= '2026-06-01') continue; const k = c.time.slice(0, 10); const v = d.get(k) || [Infinity, -Infinity]; v[0] = Math.min(v[0], c.low); v[1] = Math.max(v[1], c.high); d.set(k, v); }
  const a = [...d.values()].map(([l, h]) => h - l).sort((x, y) => x - y); return (range[sym] = a[a.length >> 1]);
};
const PRICE_KEY = /(Points|Usd|Pips|Price|Dollars|Distance)$/;
const jobs = [], scaling = [];
for (const r of inv) {
  if (!r.registered || r.logicName === 'PLACEHOLDER_SYMBOL_CUSTOM' || !MAP[r.symbol]) continue;
  const o = db.get(r.id); const params = { ...Object.fromEntries((o.parameterSchema || []).map((s) => [s.key, s.defaultValue])), ...(o.parameters || {}) };
  for (const tgt of MAP[r.symbol]) {
    const k = medRange(tgt) / medRange(r.symbol); const ov = {};
    for (const [key, v] of Object.entries(params)) {
      if (typeof v !== 'number') continue;
      if (/^spreadPointSize$|^spreadPipSize$/.test(key)) ov[key] = info[tgt].point;
      else if (/spread/i.test(key) && /(max|Max)/.test(key) && !/atr|ratio|multiple|mult/i.test(key)) ov[key] = 1e9;
      else if (PRICE_KEY.test(key) && !/spread/i.test(key)) ov[key] = +(v * k).toPrecision(6);
    }
    scaling.push({ id: r.id, name: r.name, source: r.symbol, target: tgt, k: +k.toFixed(5), override: ov });
    for (const w of WINDOWS) jobs.push({ key: `cross|${r.id}|${tgt}|${w.name}`, kind: 'cross', id: r.id, dataSymbol: tgt, window: w, scenarios: 'base', paramOverride: ov });
  }
}
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'scaling.json'), JSON.stringify(scaling, null, 1));
const heavy = jobs.filter((j) => db.get(j.id).timeframes.entryTimeframe === '1m');
const rest = jobs.filter((j) => !heavy.includes(j));
const b = Array.from({ length: N }, () => []);
heavy.forEach((j, i) => b[i % 2].push(j)); rest.forEach((j, i) => b[i % N].push(j));
b.forEach((x, i) => { fs.mkdirSync(path.join(outDir, `c${i}`), { recursive: true }); fs.writeFileSync(path.join(outDir, `c${i}`, 'jobs.json'), JSON.stringify(x)); console.log(`c${i}`, x.length); });
console.log('ranges', JSON.stringify(range));
