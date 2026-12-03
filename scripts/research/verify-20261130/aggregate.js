// Aggregate worker outputs into reports/strategy-verification-20261130/{results.json,crosssymbol.json,trades.json,summary.md}
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '../../..');
const OUT = path.join(ROOT, 'reports/strategy-verification-20261130');
const [mainDir, crossDir] = process.argv.slice(2);
const inv = new Map(require(path.join(OUT, 'inventory.json')).map((r) => [r.id, r]));
const readDir = (d) => (d && fs.existsSync(d) ? fs.readdirSync(d).filter((x) => fs.existsSync(path.join(d, x, 'out.jsonl')))
  .flatMap((x) => fs.readFileSync(path.join(d, x, 'out.jsonl'), 'utf8').split('\n').filter(Boolean).map(JSON.parse)) : []);
const WIN = ['EARLY', 'OLD', 'IS', 'OOS'];
const SC = ['base', 'base_commission', 'stress', 'severe'];
function rowsOf(recs, kind) {
  const rows = [], trades = [];
  for (const r of recs) {
    const c = inv.get(r.id) || {};
    const head = { kind, id: r.id, name: c.name || r.name, symbol: c.symbol, dataSymbol: r.dataSymbol || c.symbol, timeframes: c.timeframes, logicName: c.logicName,
      runMode: c.runMode, recordStatus: c.status, window: r.window, start: r.start, end: r.end, status: r.status, dataGate: r.dataGate || null,
      strictErrors: r.validity?.strictErrors || r.validity?.errors || [], reason: r.reason || null, paramOverride: r.paramOverride || null };
    if (!r.scen) { rows.push({ ...head, scenario: null }); continue; }
    for (const s of SC) {
      if (!r.scen[s]) continue;
      const { compact, ...m } = r.scen[s];
      rows.push({ ...head, scenario: s, ...m, medianEntrySpreadPrice: r.medianEntrySpreadPrice, slippagePrice: r.costModel?.slippage, exitReasons: s === 'base' ? r.exitReasons : undefined });
      if (compact && s === 'base') trades.push({ kind, id: r.id, dataSymbol: head.dataSymbol, window: r.window, scenario: s, cols: ['entryTime', 'exitTime', 'side', 'pnlRawCompounded', 'plannedRisk', 'requestedRisk', 'lots', 'exitReason'], trades: compact });
    }
  }
  return { rows, trades };
}
const dedupe = (recs) => { const m = new Map(); for (const r of recs) { const p = m.get(r.key); if (!p || (p.status !== 'ok' && r.status === 'ok')) m.set(r.key, r); } return [...m.values()]; };
const allMain = dedupe(readDir(mainDir));
const main = rowsOf(allMain.filter((r) => (r.kind || 'main') === 'main'), 'main');
const sens = rowsOf(allMain.filter((r) => r.kind === 'sensitivity'), 'sensitivity');
const cross = rowsOf(dedupe(readDir(crossDir)), 'cross');
fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify([...main.rows, ...sens.rows], null, 1));
fs.writeFileSync(path.join(OUT, 'crosssymbol.json'), JSON.stringify(cross.rows, null, 1));
fs.writeFileSync(path.join(OUT, 'trades-base.json'), JSON.stringify([...main.trades, ...cross.trades]));

const get = (rows, id, w, s, sym) => rows.find((r) => r.id === id && r.window === w && r.scenario === s && (!sym || r.dataSymbol === sym));
const any = (rows, id, w, sym) => rows.find((r) => r.id === id && r.window === w && (!sym || r.dataSymbol === sym));
const f = (v, d = 2) => (v == null ? '–' : typeof v === 'number' ? v.toFixed(d) : String(v));
const cell = (m) => (!m ? '–' : `${f(m.netPct, 1)}% / PF ${f(m.pf)} / n${m.trades}`);
function verdict(id) {
  const b = (w) => get(main.rows, id, w, 'base'), sv = (w) => get(main.rows, id, w, 'severe');
  const is = b('IS'), oos = b('OOS'), old = b('OLD'), early = b('EARLY');
  if (!is && !oos) { const a = any(main.rows, id, 'IS'); return a ? `NOT TESTABLE (${a.status})` : 'NOT TESTABLE'; }
  const pf = (m) => (m && (m.pf === 'inf' ? 99 : Number(m.pf))) || 0;
  const n = (is?.trades || 0) + (oos?.trades || 0);
  if (n < 20) return 'INSUFFICIENT TRADES';
  const isOk = pf(is) > 1.1 && is.netPct > 0, oosOk = pf(oos) > 1.1 && oos.netPct > 0;
  const sevOk = (sv('OOS')?.netPct ?? -1) > 0 && (sv('IS')?.netPct ?? -1) > 0;
  const histOk = [old, early].filter(Boolean).every((m) => m.netPct > -2);
  const low = (is?.trades || 0) < 30 || (oos?.trades || 0) < 15;
  if (isOk && oosOk && sevOk && histOk) return low ? 'LOW-SAMPLE POSITIVE (all windows ok, too few trades)' : 'POTENTIAL (IS+OOS+severe+history positive)';
  if (isOk && oosOk && sevOk) return 'MIXED (IS/OOS ok, pre-fit history negative)';
  if (isOk && oosOk) return 'FRAGILE (fails severe cost)';
  if (isOk && !oosOk) return 'FAILS OOS';
  if (!isOk && oosOk) return 'IS negative, OOS positive (unstable)';
  return 'NO EDGE';
}
const md = [];
md.push('# Strategy verification 2026-11-30 — summary', '');
md.push('Standard: Elev8 MT5 copy_rates (fresh, read-only), next-bar-open fills, bid-basis OHLC (BUY pays spread at entry, SELL at exit), bar spread × Elev8 point,',
  '+ slippage (price units) on market entries and stop exits; stress = 1.5× spread, 2× slip; severe = 2× spread, 3× slip, +1 bar entry delay; commission sensitivity = $7/lot RT (FX/metals/oil) or 0.5 index pt/lot (indices), post-hoc.',
  'Sizing: 0.5% risk of $10,000, NON-compounding (pnl rescaled to a constant $10k sizing balance); DD = peak-to-trough as % of $10k; ann% = simple (net% × 365.25/days).',
  'Live daily stop (2 consecutive losses → stop until KL midnight) applied. 60-day indicator warmup before each window; trades only inside the window; open trade closed at window end.',
  'Windows: EARLY 2023-06-01..2024-05-31, OLD 2024-06-01..2025-05-31, IS 2025-06-01..2026-05-31, OOS 2026-06-01..2026-11-27.',
  'Data gate: strict first; if strict failed ONLY for abnormal feed holes (Elev8 outages/holiday gaps), rerun gap-tolerant and marked `*`.', '');
md.push('## Overview (base cost; cell = net % of $10k / PF / trades)', '');
md.push('| Config | Sym | Entry TF | runMode | EARLY | OLD | IS | OOS | OOS severe | OOS +comm | Verdict |', '|---|---|---|---|---|---|---|---|---|---|---|');
const ids = [...inv.values()].sort((a, b) => a.symbol.localeCompare(b.symbol) || a.name.localeCompare(b.name));
for (const c of ids) {
  const star = (w) => (get(main.rows, c.id, w, 'base')?.dataGate === 'strict_failed_gaps_only' ? '*' : '');
  md.push(`| ${c.name} | ${c.symbol} | ${c.timeframes.entryTimeframe} | ${c.runMode} | ${WIN.map((w) => cell(get(main.rows, c.id, w, 'base')) + star(w)).join(' | ')} | ${cell(get(main.rows, c.id, 'OOS', 'severe'))} | ${cell(get(main.rows, c.id, 'OOS', 'base_commission'))} | ${verdict(c.id)} |`);
}
md.push('', '## Per-config detail', '');
for (const c of ids) {
  md.push(`### ${c.name} (${c.symbol}, ${JSON.stringify(c.timeframes)}, runMode=${c.runMode}, status=${c.status})`, '');
  const first = any(main.rows, c.id, 'IS');
  if (first && !first.scenario) { md.push(`Not backtested: ${first.status} — ${first.reason}`, ''); continue; }
  md.push('| Window | Scen | Trades | Win% | PF | Net% | Ann% | MaxDD% | AvgR | MaxLStreak | Risk ratio med/max | $500 ratio med/max | Gate |', '|---|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const w of WIN) for (const s of SC) {
    const m = get(main.rows, c.id, w, s);
    if (!m) { if (s === 'base') { const a = any(main.rows, c.id, w); md.push(`| ${w} | – | ${a ? a.status + ': ' + (a.reason || '') : 'missing'} |||||||||||`); } continue; }
    md.push(`| ${w} | ${s} | ${m.trades} | ${f(m.winRate, 1)} | ${f(m.pf)} | ${f(m.netPct)} | ${f(m.annPct)} | ${f(m.maxDDPct)} | ${f(m.avgR, 3)} | ${m.maxLosingStreak} | ${f(m.riskRatioMedian)}/${f(m.riskRatioMax)}${m.minLotInflationFlag ? ' ⚠' : ''} | ${f(m.at500RiskRatioMedian)}/${f(m.at500RiskRatioMax)} | ${m.dataGate === 'strict_failed_gaps_only' ? 'gap-tolerant' : 'strict'} |`);
  }
  const monthly = WIN.map((w) => { const m = get(main.rows, c.id, w, 'base'); return m ? `${w}: ${Object.entries(m.monthly).map(([k, v]) => `${k.slice(2)} ${v > 0 ? '+' : ''}${v.toFixed(2)}`).join(', ')}` : null; }).filter(Boolean);
  md.push('', 'Monthly base PnL (% of $10k, by exit month):', '', ...monthly.map((x) => `- ${x}`), '');
}
md.push('## Sensitivity: US30_PROBABILITY_RANGE_SCALPER_V1 with spreadPointSize 0.1 (Elev8 point) instead of configured 0.01', '');
md.push('| Window | Scen | Trades | PF | Net% | MaxDD% | AvgR |', '|---|---|---|---|---|---|---|');
for (const w of WIN) for (const sc of SC) { const m = get(sens.rows, 'KksPDnAKvGH5H0Dr', w, sc); if (m) md.push(`| ${w} | ${sc} | ${m.trades} | ${f(m.pf)} | ${f(m.netPct)} | ${f(m.maxDDPct)} | ${f(m.avgR, 3)} |`); }
md.push('');
md.push('## Cross-symbol (base cost, same rules; price-unit params × k)', '');
md.push('| Config | Data symbol | k | IS | OOS |', '|---|---|---|---|---|');
const scaling = crossDir && fs.existsSync(path.join(crossDir, 'scaling.json')) ? require(path.join(crossDir, 'scaling.json')) : [];
for (const s of scaling) {
  const st = (w) => { const m = get(cross.rows, s.id, w, 'base', s.target); if (m) return cell(m) + (m.dataGate === 'strict_failed_gaps_only' ? '*' : ''); const a = any(cross.rows, s.id, w, s.target); return a ? a.status : 'pending'; };
  md.push(`| ${s.name} | ${s.target} | ${s.k} | ${st('IS')} | ${st('OOS')} |`);
}
fs.writeFileSync(path.join(OUT, 'summary.md'), md.join('\n'));
console.log('rows main', main.rows.length, 'cross', cross.rows.length);
const ov = md.slice(md.indexOf('## Overview (base cost; cell = net % of $10k / PF / trades)'), md.indexOf('## Per-config detail'));
console.log(ov.join('\n'));
