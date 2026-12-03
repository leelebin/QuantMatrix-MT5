// Rebuild mixed/foreign historical_candles series from fresh Elev8 copy_rates JSON (closed bars only).
// Per series: backup -> build into temp via historicalCandleStore.replaceWindow -> verify -> swap.
// Usage: node rebuild_cache.js <elev8Dir> <tempDir> SYM/tf[,SYM/tf...]
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const ROOT = path.resolve(__dirname, '../../..');
const store = require(path.join(ROOT, 'src/services/historicalCandleStore.js'));
const CACHE = path.join(ROOT, 'data/trading/historical_candles');
const TFMS = { '1m': 60e3, '5m': 300e3, '15m': 900e3, '30m': 1800e3, '1h': 3600e3, '4h': 14400e3 };
const [elevDir, tempDir, list] = process.argv.slice(2);
// fs.cpSync crashes natively on this Windows/Node build with non-ASCII paths; copy file-by-file instead.
const copyDir = (a, b) => { fs.mkdirSync(b, { recursive: true }); for (const e of fs.readdirSync(a, { withFileTypes: true })) { const s = path.join(a, e.name), d = path.join(b, e.name); if (e.isDirectory()) copyDir(s, d); else fs.copyFileSync(s, d); } };
(async () => {
  for (const item of list.split(',')) {
    const [sym, tf] = item.split('/');
    const j = JSON.parse(fs.readFileSync(path.join(elevDir, sym, `${tf}.json`), 'utf8'));
    const live = path.join(CACHE, sym, tf);
    const bak = path.join(ROOT, 'backups', `historical_candles-${sym}-pre-elev8-20261130`, tf);
    if (fs.existsSync(live) && !fs.existsSync(bak)) { fs.mkdirSync(path.dirname(bak), { recursive: true }); copyDir(live, bak); }
    const coveredTo = new Date(j.latestClosed * 1000 + TFMS[tf]).toISOString();
    fs.rmSync(path.join(tempDir, sym, tf), { recursive: true, force: true });
    const r = await store.replaceWindow({ symbol: sym, timeframe: tf, from: '2023-01-01T00:00:00.000Z', to: coveredTo, candles: j.candles, coveredTo, finalityContract: 'mt5_closed_bars_v1' }, { storeDir: tempDir });
    // verify: re-read every chunk, compare count + first/last + spot-check closes against source
    const built = path.join(tempDir, sym, tf);
    let n = 0, mism = 0; const src = new Map(j.candles.map((c) => [c.time, c]));
    for (const f of fs.readdirSync(built).filter((x) => x.endsWith('.json.gz'))) {
      const bars = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(built, f))));
      for (const b of (Array.isArray(bars) ? bars : bars.candles)) { n++; const s = src.get(b.time); if (!s || Math.abs(s.close - b.close) > 1e-9 || s.spread !== b.spread) mism++; }
    }
    const ok = n === j.candles.length && mism === 0;
    console.log(JSON.stringify({ series: item, sourceBars: j.candles.length, builtBars: n, mismatches: mism, ok, coveredTo, store: r && (r.status || r.ok || Object.keys(r).join('/')) }));
    if (!ok) { console.log('SKIP swap', item); continue; }
    const trash = path.join(ROOT, 'tmp', 'verify-20261130-replaced-cache', sym, tf);
    fs.mkdirSync(path.dirname(trash), { recursive: true }); fs.rmSync(trash, { recursive: true, force: true });
    if (fs.existsSync(live)) fs.renameSync(live, trash);
    fs.mkdirSync(path.dirname(live), { recursive: true });
    copyDir(built, live);
    console.log('swapped', item);
  }
})().catch((e) => { console.error(e); process.exit(1); });
