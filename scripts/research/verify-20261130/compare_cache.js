// Read-only: compare data/trading/historical_candles/<SYM>/<tf> month files vs fresh Elev8 copy_rates JSON.
// Usage: node compare_cache.js <elev8Dir> <outJson>
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const ROOT = path.resolve(__dirname, '../../..');
const CACHE = path.join(ROOT, 'data/trading/historical_candles');
const [elevDir, outFile] = process.argv.slice(2);
const decimals = (v) => { const s = String(v); const i = s.indexOf('.'); return i < 0 ? 0 : s.length - i - 1; };
const med = (a) => { if (!a.length) return null; const b = [...a].sort((x, y) => x - y); return b[Math.floor(b.length / 2)]; };
const out = [];
for (const sym of fs.readdirSync(CACHE)) {
  for (const tf of fs.readdirSync(path.join(CACHE, sym))) {
    const dir = path.join(CACHE, sym, tf);
    const months = fs.readdirSync(dir).filter((f) => f.endsWith('.json.gz')).sort();
    const ef = path.join(elevDir, sym, `${tf}.json`);
    let emap = null, einfo = null;
    if (fs.existsSync(ef)) { const j = JSON.parse(fs.readFileSync(ef, 'utf8')); einfo = j.symbolInfo; emap = new Map(j.candles.map((c) => [c.time, c])); }
    for (const mf of months) {
      const raw = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(dir, mf))));
      const bars = Array.isArray(raw) ? raw : (raw.candles || []);
      const month = mf.slice(0, 7);
      const row = { symbol: sym, tf, month, cacheBars: bars.length, maxDecimals: Math.max(0, ...bars.slice(0, 500).map((b) => Math.max(decimals(b.open), decimals(b.close)))), cacheSpreadMed: med(bars.map((b) => Number(b.spread)).filter(Number.isFinite)) };
      if (emap) {
        let match = 0, diffs = [], espreads = [], offGrid = 0;
        const elevMonth = [...emap.keys()].filter((t) => t.startsWith(month)).length;
        for (const b of bars) {
          const e = emap.get(b.time);
          if (!e) continue; match++;
          diffs.push(Math.abs(Number(b.close) - e.close)); espreads.push(e.spread);
        }
        for (const b of bars.slice(0, 2000)) { const q = Number(b.close) / einfo.point; if (Math.abs(q - Math.round(q)) > 1e-6) offGrid++; }
        Object.assign(row, { elevBars: elevMonth, matchedTimes: match, matchPct: bars.length ? +(100 * match / bars.length).toFixed(1) : null,
          medAbsCloseDiff: med(diffs), exactClosePct: diffs.length ? +(100 * diffs.filter((d) => d < einfo.point / 2).length / diffs.length).toFixed(1) : null,
          elevSpreadMed: med(espreads), offElevGridPct: +(100 * offGrid / Math.min(2000, bars.length || 1)).toFixed(1) });
        row.verdict = !match ? 'no_overlap' : (row.exactClosePct >= 95 && row.offElevGridPct < 1 ? 'elev8_match' : (row.exactClosePct < 50 ? 'foreign_feed' : 'partial_mismatch'));
      } else row.verdict = 'no_elev8_reference';
      out.push(row);
    }
  }
}
fs.writeFileSync(outFile, JSON.stringify(out, null, 1));
const agg = {};
for (const r of out) { const k = `${r.symbol}/${r.tf}`; (agg[k] ||= {}); agg[k][r.verdict] = (agg[k][r.verdict] || 0) + 1; }
console.log(JSON.stringify(agg, null, 0));
