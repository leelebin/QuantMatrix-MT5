// Independent SymbolCustom verification runner (2026-11-30).
// READ-ONLY w.r.t. the live project: SymbolCustom records are read from data/trading/symbol_customs.db and
// cloned in memory; every DB / snapshot / detail write lands in the worker's scratch cwd.
// Usage (cwd = scratch worker dir):  QM_ROOT=<project> ELEV8_DIR=<dir> node run_verify.js <jobs.json> <out.jsonl>
const path = require('path'), fs = require('fs');
const P = process.env.QM_ROOT;
const W = process.cwd();
process.env.BACKTEST_SNAPSHOT_STORE_DIR = path.join(W, 'snap');
process.env.BACKTEST_ARCHIVE_ROOT = path.join(W, 'archive');
process.env.SYMBOL_CUSTOM_BACKTEST_DETAILS_DIR = path.join(W, 'details');
process.env.HISTORICAL_CANDLE_STORE_DIR = path.join(W, 'hc');
const { instruments } = require(path.join(P, 'src/config/instruments.js'));
const svc = require(path.join(P, 'src/services/symbolCustomBacktestService.js'));
const runner = require(path.join(P, 'src/services/symbolCustomBacktestRunnerService.js'));
const { getSymbolCustomLogic } = require(path.join(P, 'src/symbolCustom/registry.js'));
const { normalizeDateRange } = require(path.join(P, 'src/utils/candleRange.js'));
const ELEV8 = process.env.ELEV8_DIR;
// Money per 1.0 price move per 1 lot from mt5.order_calc_profit (symbol_info.trade_tick_value is inconsistent on Elev8 for XTIUSD/XBRUSD/SPX500).
const CALC = JSON.parse(fs.readFileSync(path.join(P, 'tmp/elev8_calc_profit.json'), 'utf8'));
const valuePerPriceOf = (sym, info) => (CALC[sym] && CALC[sym].profit_1lot_plus1 > 0 ? CALC[sym].profit_1lot_plus1 : info.trade_tick_value / info.trade_tick_size);

// ---- standard -------------------------------------------------------------------------------
const START_BALANCE = 10000;
const RISK_PCT = 0.5;
const WARMUP_DAYS = Number(process.env.WARMUP_DAYS || 60);
// Base slippage in PRICE units (paid on market entry and stop exits; TP limits fill at price).
const SLIP = { US30: 1.0, NAS100: 0.5, SPX500: 0.15, GER40: 0.5, XAUUSD: 0.10, XAGUSD: 0.003, XTIUSD: 0.02, XBRUSD: 0.02,
  USDJPY: 0.01, EURJPY: 0.01, GBPJPY: 0.01, EURUSD: 0.0001, GBPUSD: 0.0001, AUDUSD: 0.0001 };
const INDEX = new Set(['US30', 'NAS100', 'SPX500', 'GER40']);
const DAILY_STOP = { enabled: true, consecutiveLossesToStop: 2, countBreakEvenAsLoss: false, countSmallLossAsLoss: false,
  smallLossThresholdR: -0.3, breakevenEpsilonR: 0.05, useRealizedPnLOnly: true, stopUntil: 'end_of_day',
  resetTimezone: 'Asia/Kuala_Lumpur', resetHour: 0, resetMinute: 0 }; // = live active risk profile 2026-11-30

const loadDb = (f) => { const m = new Map(); for (const l of fs.readFileSync(f, 'utf8').split('\n')) { if (!l.trim()) continue; let o; try { o = JSON.parse(l); } catch { continue; } if (o.$$deleted) { m.delete(o._id); continue; } if (o._id) m.set(o._id, o); } return m; };
const customs = loadDb(path.join(P, 'data/trading/symbol_customs.db'));

const dataCache = new Map();
function series(sym, tf) {
  const k = `${sym}/${tf}`;
  if (!dataCache.has(k)) {
    const f = path.join(ELEV8, sym, `${tf}.json`);
    if (!fs.existsSync(f)) { dataCache.set(k, null); return null; }
    const j = JSON.parse(fs.readFileSync(f, 'utf8'));
    const c = j.candles.map((x) => ({ sourceEpoch: x.sourceEpoch, sourceEpochUnit: x.sourceEpochUnit, time: x.time,
      open: x.open, high: x.high, low: x.low, close: x.close, volume: x.volume > 0 ? x.volume : x.tickVolume, spread: x.spread }));
    c.t = c.map((x) => Date.parse(x.time));
    c.info = j.symbolInfo;
    dataCache.set(k, c);
  }
  return dataCache.get(k);
}
function slice(arr, fromMs, toMs) {
  let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (arr.t[m] < fromMs) lo = m + 1; else hi = m; }
  const out = []; for (let i = lo; i < arr.length && arr.t[i] < toMs; i++) out.push(arr[i]);
  Object.defineProperty(out, 'cacheDiagnostics', { value: { finality: { contract: 'mt5_closed_bars_v1', closedOnly: true, coveragePolicy: 'offline_scratch_replay' } }, enumerable: false });
  return out;
}
// In-memory instrument override from Elev8 symbol_info (file on disk untouched).
function applyInstrument(label, dataSym, info) {
  const base = instruments[label] || instruments[dataSym];
  if (!base) throw new Error(`no instrument for ${label}`);
  if (!base.__orig) Object.defineProperty(base, '__orig', { value: { ...base }, enumerable: false });
  Object.assign(base, base.__orig, {
    point: info.point, tickSize: info.trade_tick_size,
    pipValue: base.__orig.pipSize * valuePerPriceOf(dataSym, info),
    contractSize: info.trade_contract_size, minLot: info.volume_min, lotStep: info.volume_step,
    historicalPriceBasis: 'bid',
  });
  return base;
}

function metrics(trades, windowStart, windowEnd, valuePerPrice, dataSym, withCommission) {
  const rows = []; let bal = START_BALANCE;
  const sorted = [...trades].sort((a, b) => Date.parse(a.exitTime) - Date.parse(b.exitTime));
  for (const t of sorted) {
    const scale = START_BALANCE / bal; // undo compounding: size as if balance were always $10k
    const lots = Number(t.lotSize) || 0;
    let comm = 0;
    if (withCommission) comm = INDEX.has(dataSym) ? 0.5 * valuePerPrice * lots : 7 * lots;
    const pnl = (Number(t.pnl) - comm) * scale;
    const req = Number(t.requestedRiskAmount), plan = Number(t.plannedRiskAmount);
    const riskPerLot = lots > 0 && plan > 0 ? plan / lots : null;
    let r500 = null;
    if (riskPerLot) { const want = 500 * RISK_PCT / 100; const step = Number(t.lotStep) || 0.01, min = Number(t.minLot) || 0.01;
      let l = Math.floor(want / riskPerLot / step + 1e-9) * step; if (l < min) l = min; r500 = l * riskPerLot / want; }
    rows.push({ exitTime: t.exitTime, pnl, r: plan > 0 ? (Number(t.pnl) - comm) / plan : null,
      riskRatio: req > 0 && plan > 0 ? plan / req : null, r500 });
    bal += Number(t.pnl) - comm;
  }
  const n = rows.length, wins = rows.filter((r) => r.pnl > 0), losses = rows.filter((r) => r.pnl < 0);
  const gw = wins.reduce((a, r) => a + r.pnl, 0), gl = -losses.reduce((a, r) => a + r.pnl, 0);
  let eq = START_BALANCE, pk = START_BALANCE, dd = 0, streak = 0, maxStreak = 0; const monthly = {};
  for (const r of rows) { eq += r.pnl; pk = Math.max(pk, eq); dd = Math.max(dd, (pk - eq) / START_BALANCE); /* DD as % of starting capital */
    streak = r.pnl < 0 ? streak + 1 : 0; maxStreak = Math.max(maxStreak, streak);
    const m = String(r.exitTime).slice(0, 7); monthly[m] = +((monthly[m] || 0) + r.pnl / START_BALANCE * 100).toFixed(3); }
  const net = eq - START_BALANCE, days = (windowEnd - windowStart) / 86400000;
  const rr = rows.map((r) => r.riskRatio).filter(Number.isFinite).sort((a, b) => a - b);
  const r5 = rows.map((r) => r.r500).filter(Number.isFinite).sort((a, b) => a - b);
  const rs = rows.map((r) => r.r).filter(Number.isFinite);
  const q = (a, p) => a.length ? +a[Math.min(a.length - 1, Math.floor(a.length * p))].toFixed(3) : null;
  return { trades: n, winRate: n ? +(100 * wins.length / n).toFixed(1) : null, pf: gl > 0 ? +(gw / gl).toFixed(3) : (gw > 0 ? 'inf' : null),
    netPct: +(net / START_BALANCE * 100).toFixed(2), annPct: +(net / START_BALANCE * 100 * 365.25 / days).toFixed(2),
    maxDDPct: +(dd * 100).toFixed(2), avgR: rs.length ? +(rs.reduce((a, b) => a + b, 0) / rs.length).toFixed(3) : null,
    maxLosingStreak: maxStreak, riskRatioMax: rr.length ? +rr[rr.length - 1].toFixed(3) : null, riskRatioMedian: q(rr, 0.5),
    minLotInflationFlag: rr.length ? rr[rr.length - 1] > 1.5 : false, at500RiskRatioMedian: q(r5, 0.5), at500RiskRatioMax: r5.length ? +r5[r5.length - 1].toFixed(3) : null,
    monthly, compact: withCommission ? undefined : sorted.map((t) => [t.entryTime, t.exitTime, t.side, +Number(t.pnl).toFixed(4), t.plannedRiskAmount, t.requestedRiskAmount, t.lotSize, t.exitReason]) };
}

(async () => {
  const jobs = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
  const outFile = process.argv[3];
  const done = new Set(fs.existsSync(outFile) ? fs.readFileSync(outFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l).key) : []);
  for (const j of jobs) {
    if (done.has(j.key)) continue;
    const t0 = Date.now();
    const base = { key: j.key, id: j.id, kind: j.kind || 'main', window: j.window.name, start: j.window.start, end: j.window.end };
    const write = (o) => fs.appendFileSync(outFile, JSON.stringify({ ...base, ms: Date.now() - t0, ...o }) + '\n');
    try {
      const orig = customs.get(j.id);
      const sc = JSON.parse(JSON.stringify(orig));
      const label = sc.symbol, dataSym = j.dataSymbol || sc.symbol;
      Object.assign(base, { name: sc.symbolCustomName, labelSymbol: label, dataSymbol: dataSym, timeframes: sc.timeframes });
      sc.riskConfig = { ...(sc.riskConfig || {}), maxRiskPerTradePct: RISK_PCT };
      if (j.paramOverride) sc.parameters = { ...(sc.parameters || {}), ...j.paramOverride };
      const logicName = String(sc.logicName || sc.registryLogicName || sc.symbolCustomName);
      const logic = getSymbolCustomLogic(logicName);
      if (!logic) { write({ status: 'not_backtestable', reason: `logic not registered: ${logicName}` }); continue; }
      if (logic.name === 'PLACEHOLDER_SYMBOL_CUSTOM') { write({ status: 'not_backtestable', reason: 'PLACEHOLDER_SYMBOL_CUSTOM logic (no strategy implemented)' }); continue; }
      const r = normalizeDateRange(j.window.start, j.window.end);
      const wStart = r.start.getTime(), wEnd = r.endExclusive.getTime(), dStart = wStart - WARMUP_DAYS * 86400000;
      const tfs = sc.timeframes; const roles = { entry: tfs.entryTimeframe, setup: tfs.setupTimeframe || tfs.entryTimeframe, higher: tfs.higherTimeframe || tfs.setupTimeframe || tfs.entryTimeframe };
      const candles = {}; let info = null; const cover = {};
      for (const [role, tf] of Object.entries(roles)) {
        const s = series(dataSym, tf);
        if (!s) throw new Error(`no Elev8 data ${dataSym}/${tf}`);
        info = s.info; candles[role] = slice(s, dStart, wEnd);
        cover[role] = { tf, first: candles[role][0]?.time || null, last: candles[role][candles[role].length - 1]?.time || null, n: candles[role].length };
        if (!candles[role].length || s.t[0] > wStart) { write({ status: 'no_data', reason: `Elev8 ${dataSym}/${tf} starts ${s[0]?.time}, window needs ${j.window.start}`, cover }); throw null; }
      }
      // USE_INSTRUMENTS_JS=1: use src/config/instruments.js exactly as on disk (to validate the 2026-11-30 fix).
      const inst = process.env.USE_INSTRUMENTS_JS === '1' ? instruments[label] : applyInstrument(label, dataSym, info);
      const valuePerPrice = valuePerPriceOf(dataSym, info);
      const costModel = { spread: 0, commissionPerTrade: 0, slippage: SLIP[dataSym] };
      const startDate = new Date(dStart).toISOString().slice(0, 10);
      const opts = { useHistoricalCandles: true, includeCostScenarios: false, strategyDailyStop: DAILY_STOP,
        tradeStartTime: new Date(wStart).toISOString(), tradeEndTime: new Date(wEnd).toISOString() };
      const runOnce = (dataPolicy) => svc.runSymbolCustomBacktest({ symbolCustomId: sc._id, symbolCustomSnapshot: sc, startDate, endDate: j.window.end,
        initialBalance: START_BALANCE, costModel, candleProvider: async () => candles, options: opts,
        simulationContractVersion: 'v2_next_bar_open', dataPolicy });
      const vOf = (res) => ({ status: res.validity?.status, valid: res.validity?.valid, errors: (res.validity?.errors || []).map((e) => `${e.code}:${e.count || ''}`), warnings: [...new Set((res.validity?.warnings || []).map((w) => `${w.code}:${w.count || ''}`))] });
      let res = await runOnce('strict');
      let validity = vOf(res); let dataGate = 'strict_pass';
      if (res.status === 'invalid_data' || res.validity?.valid === false) {
        // Strict gate failed. Only abnormal feed holes (no bad OHLC / duplicates / order / coverage errors)
        // are tolerated: rerun gap-tolerant and tag the result so it is never read as a strict pass.
        const codes = (res.validity?.errors || []).map((e) => e.code);
        if (codes.length && codes.every((c) => c === 'abnormal_internal_gap')) {
          const strictValidity = validity;
          res = await runOnce('diagnostic');
          validity = { ...vOf(res), strictErrors: strictValidity.errors }; dataGate = 'strict_failed_gaps_only';
        } else { write({ status: res.status, reason: res.error || 'invalid', validity, cover }); continue; }
      }
      if (res.status === 'failed' || res.status === 'invalid_data') { write({ status: res.status, reason: res.error || 'invalid', validity, cover }); continue; }
      const scen = {};
      const baseTrades = res.trades || [];
      scen.base = metrics(baseTrades, wStart, wEnd, valuePerPrice, dataSym, false);
      scen.base_commission = metrics(baseTrades, wStart, wEnd, valuePerPrice, dataSym, true);
      const exitReasons = baseTrades.reduce((m, t) => { m[t.exitReason] = (m[t.exitReason] || 0) + 1; return m; }, {});
      if (j.scenarios !== 'base') {
        for (const name of ['stress', 'severe']) {
          const sim = await runner.runSymbolCustomBacktestSimulation({ symbolCustom: sc, logic, logicName, candles, parameters: sc.parameters || {},
            costModel, initialBalance: START_BALANCE, options: { ...opts, costScenario: name, entryDelayBars: name === 'severe' ? 1 : 0, simulationContractVersion: 'v2_next_bar_open' } });
          scen[name] = metrics(sim.trades || [], wStart, wEnd, valuePerPrice, dataSym, false);
        }
      }
      write({ status: 'ok', dataGate, validity, cover, costModel, instrument: { point: inst.point, tickSize: inst.tickSize, pipSize: inst.pipSize, pipValue: inst.pipValue, minLot: inst.minLot, basis: inst.historicalPriceBasis },
        spreadSource: baseTrades[0]?.executionCost?.spreadSource || null, medianEntrySpreadPrice: (() => { const a = baseTrades.map((t) => t.executionCost?.spreadPrice).filter(Number.isFinite).sort((x, y) => x - y); return a.length ? a[a.length >> 1] : null; })(),
        exitReasons, paramOverride: j.paramOverride || null, scen });
    } catch (e) {
      if (e === null) continue;
      write({ status: 'error', reason: e.message, stack: String(e.stack || '').split('\n').slice(0, 4).join(' | ') });
    } finally {
      for (const d of ['snap', 'details', 'archive']) fs.rmSync(path.join(W, d), { recursive: true, force: true });
    }
    console.log(j.key, ((Date.now() - t0) / 1000).toFixed(1) + 's');
  }
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
