const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const PREREG_PATH = path.join(ROOT, 'reports', 'xauusd-macro-shock-pullback-v1-preregistration.json');
const OUTPUT_PATH = path.join(ROOT, 'reports', 'xauusd-macro-shock-pullback-v1-diagnostic-iteration3.json');
const EARLY_DIR = path.join(ROOT, 'reports', '_xauusd-independent-candle-cache-paper-2018-2022');
const RECENT_DIR = path.join(ROOT, 'reports', '_xauusd-m15-squeeze-candle-cache-paper');
const MACRO_DIR = path.join(ROOT, 'reports', '_xauusd-macro-exogenous-data-v1-iteration2');
const FULL_WINDOW = Object.freeze({ from: '2018-01-01T00:00:00.000Z', to: '2026-07-18T00:00:00.000Z' });
const COST = Object.freeze({ spread: 0.25, slippage: 0.002 });
const MINUTE_MS = 60000;

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function fileHash(filePath) {
  return sha256(fs.readFileSync(filePath));
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function round(value, digits = 6) {
  const number = Number(value);
  return Number.isFinite(number) ? Number(number.toFixed(digits)) : null;
}

function epoch(value) {
  return Date.parse(value);
}

function boundary(fraction) {
  const start = epoch(FULL_WINDOW.from);
  const end = epoch(FULL_WINDOW.to);
  return new Date(start + (end - start) * fraction).toISOString();
}

const SPLIT = Object.freeze({
  training: { from: FULL_WINDOW.from, to: boundary(0.5) },
  fold1: { from: boundary(0.5), to: boundary(0.6) },
  fold2: { from: boundary(0.6), to: boundary(0.7) },
  fold3: { from: boundary(0.7), to: boundary(0.8) },
  holdout: { from: boundary(0.8), to: FULL_WINDOW.to },
});

function validateManifest(manifest, label) {
  if (!manifest || manifest.readOnly !== true || manifest.sealed === false) {
    throw new Error(`${label} is not a read-only sealed/accepted snapshot`);
  }
  if (Array.isArray(manifest.results) && manifest.results.some((item) => !Array.isArray(item.errors) || item.errors.length)) {
    throw new Error(`${label} contains fetch errors`);
  }
}

function mergeCandles(series) {
  const rows = new Map();
  series.flat().forEach((candle) => {
    const time = new Date(candle.time).toISOString();
    rows.set(time, { ...candle, time });
  });
  return [...rows.values()].sort((left, right) => epoch(left.time) - epoch(right.time));
}

function loadXauusd() {
  const earlyManifest = readJson(path.join(EARLY_DIR, 'manifest.json'));
  const recentManifest = readJson(path.join(RECENT_DIR, 'manifest.json'));
  validateManifest(earlyManifest, 'early XAUUSD snapshot');
  validateManifest(recentManifest, 'recent XAUUSD snapshot');
  const m5 = mergeCandles([
    readJson(path.join(EARLY_DIR, 'xauusd-5m-2018-2022.json')),
    readJson(path.join(RECENT_DIR, 'xauusd-5m-2022-2026.json')),
  ]);
  const m15 = mergeCandles([
    readJson(path.join(EARLY_DIR, 'xauusd-15m-2018-2022.json')),
    readJson(path.join(RECENT_DIR, 'xauusd-15m-2022-2026.json')),
  ]);
  return {
    m5,
    m15,
    identity: {
      earlyManifestSha256: fileHash(path.join(EARLY_DIR, 'manifest.json')),
      recentManifestSha256: fileHash(path.join(RECENT_DIR, 'manifest.json')),
      m5Count: m5.length,
      m15Count: m15.length,
      first: m5[0]?.time,
      last: m5.at(-1)?.time,
    },
  };
}

function nextWeekdayAt22(dateString) {
  const value = new Date(`${dateString}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + 1);
  while (value.getUTCDay() === 0 || value.getUTCDay() === 6) value.setUTCDate(value.getUTCDate() + 1);
  value.setUTCHours(22, 0, 0, 0);
  return value.getTime();
}

function nextCalendarMidnight(dateString) {
  return epoch(`${dateString}T00:00:00.000Z`) + 86400000;
}

function mean(values) {
  return values.reduce((total, value) => total + value, 0) / values.length;
}

function sampleStd(values, average) {
  if (values.length < 2) return 0;
  return Math.sqrt(values.reduce((total, value) => total + ((value - average) ** 2), 0) / (values.length - 1));
}

function enrichMacro(rows, kind, availability) {
  const enriched = rows.map((row) => ({ ...row, availableAt: availability(row.date) }));
  for (const lookback of [3, 5]) {
    const changes = enriched.map((row, index) => {
      if (index < lookback) return null;
      const previous = enriched[index - lookback].value;
      return kind === 'dollar' ? Math.log(row.value / previous) : row.value - previous;
    });
    changes.forEach((change, index) => {
      const history = changes.slice(Math.max(0, index - 125), index + 1).filter(Number.isFinite);
      let z = null;
      if (Number.isFinite(change) && history.length >= 30) {
        const average = mean(history);
        const deviation = sampleStd(history, average);
        z = deviation > 0 ? (change - average) / deviation : 0;
      }
      enriched[index][`change${lookback}`] = change;
      enriched[index][`z${lookback}`] = z;
    });
  }
  return enriched;
}

function loadMacro() {
  const manifestPath = path.join(MACRO_DIR, 'manifest.json');
  const manifest = readJson(manifestPath);
  if (manifest.readOnly !== true || manifest.sealed !== true) throw new Error('Macro snapshot is not sealed');
  for (const file of manifest.files || []) {
    const filePath = path.join(MACRO_DIR, file.name);
    if (!fs.existsSync(filePath) || fileHash(filePath) !== file.sha256) throw new Error(`Macro snapshot hash mismatch: ${file.name}`);
  }
  const dollar = enrichMacro(readJson(path.join(MACRO_DIR, 'broad-dollar-daily.json')), 'dollar', nextWeekdayAt22);
  const realYield = enrichMacro(readJson(path.join(MACRO_DIR, 'treasury-real-yield-10y-daily.json')), 'yield', nextCalendarMidnight);
  return { dollar, realYield, identity: { manifestSha256: fileHash(manifestPath), series: manifest.series } };
}

function annotateMacro(candles, macro, durationMinutes) {
  let dollarIndex = -1;
  let yieldIndex = -1;
  return candles.map((candle) => {
    const closeTime = epoch(candle.time) + durationMinutes * MINUTE_MS;
    while (dollarIndex + 1 < macro.dollar.length && macro.dollar[dollarIndex + 1].availableAt <= closeTime) dollarIndex += 1;
    while (yieldIndex + 1 < macro.realYield.length && macro.realYield[yieldIndex + 1].availableAt <= closeTime) yieldIndex += 1;
    const dollar = macro.dollar[dollarIndex] || {};
    const realYield = macro.realYield[yieldIndex] || {};
    const shiftedDollar = macro.dollar[dollarIndex - 60] || {};
    const shiftedYield = macro.realYield[yieldIndex - 60] || {};
    return {
      ...candle,
      _closeTime: closeTime,
      macroDollarDate: dollar.date || null,
      macroRealYieldDate: realYield.date || null,
      macroDollarZ3: dollar.z3 ?? null,
      macroDollarZ5: dollar.z5 ?? null,
      macroRealYieldZ3: realYield.z3 ?? null,
      macroRealYieldZ5: realYield.z5 ?? null,
      macroDollarZ3Shift60: shiftedDollar.z3 ?? null,
      macroDollarZ5Shift60: shiftedDollar.z5 ?? null,
      macroRealYieldZ3Shift60: shiftedYield.z3 ?? null,
      macroRealYieldZ5Shift60: shiftedYield.z5 ?? null,
    };
  });
}

function addAtr(candles, period = 14) {
  let rolling = 0;
  const ranges = [];
  return candles.map((candle, index) => {
    const previousClose = index ? Number(candles[index - 1].close) : Number(candle.close);
    const trueRange = Math.max(
      Number(candle.high) - Number(candle.low),
      Math.abs(Number(candle.high) - previousClose),
      Math.abs(Number(candle.low) - previousClose)
    );
    ranges.push(trueRange);
    rolling += trueRange;
    if (ranges.length > period) rolling -= ranges[ranges.length - period - 1];
    return { ...candle, _atr: ranges.length >= period ? rolling / period : null };
  });
}

function buildGrid() {
  const rows = [];
  for (const macroLookbackObservations of [3, 5]) {
    for (const macroZThreshold of [0.25, 0.5]) {
      for (const macroMode of ['joint_strict', 'dollar_lead_yield_confirm']) {
        for (const m15ImpulseAtr of [0.8, 1.1]) {
          for (const maxPullbackFraction of [0.55, 0.7]) {
            rows.push({
              id: `lb${macroLookbackObservations}_z${macroZThreshold}_${macroMode}_imp${m15ImpulseAtr}_pb${maxPullbackFraction}`,
              macroLookbackObservations,
              macroZThreshold,
              macroMode,
              m15ImpulseAtr,
              maxPullbackFraction,
            });
          }
        }
      }
    }
  }
  return rows;
}

function macroSide(bar, candidate, baseline = 'strategy') {
  const suffix = candidate.macroLookbackObservations;
  const shifted = baseline === 'macro_shift_60_observations' ? 'Shift60' : '';
  const rawDollar = bar[`macroDollarZ${suffix}${shifted}`];
  const rawRealYield = bar[`macroRealYieldZ${suffix}${shifted}`];
  const dollar = rawDollar == null || rawDollar === '' ? null : Number(rawDollar);
  const realYield = rawRealYield == null || rawRealYield === '' ? null : Number(rawRealYield);
  const threshold = candidate.macroZThreshold;
  if (baseline === 'price_only') return null;
  if (baseline === 'dollar_only') {
    if (Number.isFinite(dollar) && dollar <= -threshold) return 'BUY';
    if (Number.isFinite(dollar) && dollar >= threshold) return 'SELL';
    return 'NONE';
  }
  if (baseline === 'real_yield_only') {
    if (Number.isFinite(realYield) && realYield <= -threshold) return 'BUY';
    if (Number.isFinite(realYield) && realYield >= threshold) return 'SELL';
    return 'NONE';
  }
  if (!Number.isFinite(dollar) || !Number.isFinite(realYield)) return 'NONE';
  if (candidate.macroMode === 'joint_strict') {
    if (dollar <= -threshold && realYield <= -threshold) return 'BUY';
    if (dollar >= threshold && realYield >= threshold) return 'SELL';
    return 'NONE';
  }
  if (dollar <= -threshold && realYield <= 0) return 'BUY';
  if (dollar >= threshold && realYield >= 0) return 'SELL';
  return 'NONE';
}

function impulseSide(bar, candidate, baseline) {
  const range = Number(bar.high) - Number(bar.low);
  const body = Math.abs(Number(bar.close) - Number(bar.open));
  const atr = Number(bar._atr);
  if (!(range > 0 && atr > 0) || range / atr < candidate.m15ImpulseAtr || body / range < 0.55) return 'NONE';
  const closeLocation = (Number(bar.close) - Number(bar.low)) / range;
  const priceSide = Number(bar.close) > Number(bar.open) && closeLocation >= 0.7
    ? 'BUY'
    : Number(bar.close) < Number(bar.open) && closeLocation <= 0.3
      ? 'SELL'
      : 'NONE';
  if (priceSide === 'NONE') return 'NONE';
  const macro = macroSide(bar, candidate, baseline);
  return baseline === 'price_only' ? priceSide : macro === priceSide ? priceSide : 'NONE';
}

function summarize(trades) {
  let grossWin = 0;
  let grossLoss = 0;
  let netR = 0;
  let peak = 0;
  let maxDrawdownR = 0;
  let currentLosses = 0;
  let maxConsecutiveLosses = 0;
  const monthly = {};
  trades.forEach((trade) => {
    netR += trade.r;
    if (trade.r > 0) {
      grossWin += trade.r;
      currentLosses = 0;
    } else if (trade.r < 0) {
      grossLoss += Math.abs(trade.r);
      currentLosses += 1;
      maxConsecutiveLosses = Math.max(maxConsecutiveLosses, currentLosses);
    }
    peak = Math.max(peak, netR);
    maxDrawdownR = Math.max(maxDrawdownR, peak - netR);
    const month = trade.exitTime.slice(0, 7);
    monthly[month] = (monthly[month] || 0) + trade.r;
  });
  const sorted = [...trades].sort((left, right) => right.r - left.r);
  const removeCount = Math.ceil(sorted.length * 0.05);
  const removedTopNetR = sorted.slice(removeCount).reduce((total, trade) => total + trade.r, 0);
  const positiveMonths = Object.entries(monthly).filter(([, value]) => value > 0);
  const totalPositiveMonthR = positiveMonths.reduce((total, [, value]) => total + value, 0);
  const largestPositiveMonth = positiveMonths.sort((left, right) => right[1] - left[1])[0] || null;
  return {
    trades: trades.length,
    wins: trades.filter((trade) => trade.r > 0).length,
    losses: trades.filter((trade) => trade.r < 0).length,
    winRate: trades.length ? round(trades.filter((trade) => trade.r > 0).length / trades.length) : null,
    profitFactor: grossLoss > 0 ? round(grossWin / grossLoss) : null,
    netR: round(netR),
    grossWinR: round(grossWin),
    grossLossR: round(grossLoss),
    maxDrawdownR: round(maxDrawdownR),
    maxConsecutiveLosses,
    topFivePercentRemovedNetR: round(removedTopNetR),
    largestPositiveMonth: largestPositiveMonth ? { month: largestPositiveMonth[0], r: round(largestPositiveMonth[1]) } : null,
    largestPositiveMonthShare: largestPositiveMonth && totalPositiveMonthR > 0 ? round(largestPositiveMonth[1] / totalPositiveMonthR) : null,
  };
}

function runSimulation(m5, m15, candidate, window, baseline = 'strategy') {
  const from = epoch(window.from);
  const to = epoch(window.to);
  let m15Index = -1;
  let activeImpulse = null;
  let impulseState = null;
  let position = null;
  const trades = [];
  const dailyEntries = new Map();

  for (let index = 1; index < m5.length - 1; index += 1) {
    const bar = m5[index];
    const barTime = epoch(bar.time);
    if (barTime >= to) break;
    while (m15Index + 1 < m15.length && m15[m15Index + 1]._closeTime <= bar._closeTime) {
      m15Index += 1;
      const impulseBar = m15[m15Index];
      const side = impulseSide(impulseBar, candidate, baseline);
      if (side !== 'NONE') {
        activeImpulse = { id: `${impulseBar.time}:${side}`, bar: impulseBar, side, closeTime: impulseBar._closeTime };
        impulseState = { id: activeImpulse.id, low: Infinity, high: -Infinity, signaled: false };
      }
    }

    if (position && index >= position.entryIndex) {
      const hitStop = position.side === 'BUY' ? Number(bar.low) <= position.sl : Number(bar.high) >= position.sl;
      const hitTarget = position.side === 'BUY' ? Number(bar.high) >= position.tp : Number(bar.low) <= position.tp;
      let exitR = null;
      let exitReason = null;
      if (hitStop) {
        exitR = -1;
        exitReason = hitTarget ? 'AMBIGUOUS_STOP_FIRST' : 'STOP';
      } else if (hitTarget) {
        exitR = 1.8;
        exitReason = 'TARGET';
      } else if (index - position.entryIndex >= 18) {
        const adjustedClose = position.side === 'BUY' ? Number(bar.close) - COST.slippage : Number(bar.close) + COST.slippage;
        exitR = position.side === 'BUY'
          ? (adjustedClose - position.entryPrice) / position.riskDistance
          : (position.entryPrice - adjustedClose) / position.riskDistance;
        exitReason = 'TIME';
      }
      if (exitR != null) {
        trades.push({ ...position, exitTime: bar.time, r: round(exitR), exitReason });
        position = null;
        continue;
      }
      continue;
    }

    if (!activeImpulse || !impulseState || impulseState.id !== activeImpulse.id) continue;
    const elapsedMinutes = (bar._closeTime - activeImpulse.closeTime) / MINUTE_MS;
    if (elapsedMinutes < 5 || elapsedMinutes > 60) continue;
    impulseState.low = Math.min(impulseState.low, Number(bar.low));
    impulseState.high = Math.max(impulseState.high, Number(bar.high));
    if (impulseState.signaled || barTime < from) continue;

    const impulseRange = Number(activeImpulse.bar.high) - Number(activeImpulse.bar.low);
    const pullback = activeImpulse.side === 'BUY'
      ? (Number(activeImpulse.bar.high) - impulseState.low) / impulseRange
      : (impulseState.high - Number(activeImpulse.bar.low)) / impulseRange;
    if (pullback < 0.2 || pullback > candidate.maxPullbackFraction) continue;
    const barRange = Number(bar.high) - Number(bar.low);
    if (!(barRange > 0 && Number(bar._atr) > 0)) continue;
    const closeLocation = (Number(bar.close) - Number(bar.low)) / barRange;
    const previous = m5[index - 1];
    const impulseMid = (Number(activeImpulse.bar.high) + Number(activeImpulse.bar.low)) / 2;
    const reclaimed = activeImpulse.side === 'BUY'
      ? Number(bar.close) > Number(bar.open) && closeLocation >= 0.65 && Number(bar.close) > Number(previous.high) && Number(bar.close) > impulseMid
      : Number(bar.close) < Number(bar.open) && closeLocation <= 0.35 && Number(bar.close) < Number(previous.low) && Number(bar.close) < impulseMid;
    if (!reclaimed) continue;

    const nextBar = m5[index + 1];
    if (epoch(nextBar.time) >= to) continue;
    const entryDate = nextBar.time.slice(0, 10);
    if ((dailyEntries.get(entryDate) || 0) >= 2) continue;
    const entryPrice = activeImpulse.side === 'BUY'
      ? Number(nextBar.open) + COST.spread + COST.slippage
      : Number(nextBar.open) - COST.spread - COST.slippage;
    const structuralStop = activeImpulse.side === 'BUY'
      ? impulseState.low - Number(bar._atr) * 0.1
      : impulseState.high + Number(bar._atr) * 0.1;
    const structuralDistance = Math.abs(entryPrice - structuralStop);
    const minimumDistance = Number(bar._atr) * 0.8;
    const maximumDistance = Number(bar._atr) * 1.5;
    if (!(structuralDistance > 0) || structuralDistance > maximumDistance) continue;
    const riskDistance = Math.max(structuralDistance, minimumDistance);
    const sl = activeImpulse.side === 'BUY' ? entryPrice - riskDistance : entryPrice + riskDistance;
    const tp = activeImpulse.side === 'BUY' ? entryPrice + riskDistance * 1.8 : entryPrice - riskDistance * 1.8;
    position = {
      side: activeImpulse.side,
      signalTime: bar.time,
      entryTime: nextBar.time,
      entryIndex: index + 1,
      entryPrice,
      sl,
      tp,
      riskDistance,
      impulseTime: activeImpulse.bar.time,
      macroDollarDate: activeImpulse.bar.macroDollarDate,
      macroRealYieldDate: activeImpulse.bar.macroRealYieldDate,
    };
    dailyEntries.set(entryDate, (dailyEntries.get(entryDate) || 0) + 1);
    impulseState.signaled = true;
  }
  return { trades, summary: summarize(trades) };
}

function trainingEligible(summary, gates) {
  return summary.trades >= gates.minimumTrades
    && Number(summary.profitFactor) >= gates.minimumProfitFactor
    && summary.maxConsecutiveLosses <= gates.maximumConsecutiveLosses;
}

function trainingScore(summary) {
  return round(
    Math.min(Number(summary.profitFactor) || 0, 2.5) * 100
      + Math.min(summary.trades / 500, 1) * 25
      - summary.maxDrawdownR * 0.6
      - summary.maxConsecutiveLosses * 3,
    4
  );
}

function aggregateSummaries(runs) {
  return summarize(runs.flatMap((run) => run.trades));
}

function main() {
  const prereg = readJson(PREREG_PATH);
  if (prereg.status !== 'frozen_before_outcome_access' || prereg.finalHoldoutExposed !== false) {
    throw new Error('Research preregistration is not frozen with an unexposed holdout');
  }
  const xau = loadXauusd();
  const macro = loadMacro();
  const developmentEnd = epoch(SPLIT.holdout.from);
  const m5 = addAtr(annotateMacro(xau.m5.filter((bar) => epoch(bar.time) < developmentEnd), macro, 5));
  const m15 = addAtr(annotateMacro(xau.m15.filter((bar) => epoch(bar.time) < developmentEnd), macro, 15));
  const grid = buildGrid();
  if (grid.length !== prereg.mechanism.trialBudget) throw new Error(`Trial budget mismatch: ${grid.length}`);
  const selfChecks = {
    trialBudgetMatches: grid.length === 32,
    missingMacroFailsClosed: macroSide({ macroDollarZ3: -2, macroRealYieldZ3: null }, grid[4]) === 'NONE',
    strictLongRecognized: macroSide({ macroDollarZ3: -2, macroRealYieldZ3: -2 }, grid[0]) === 'BUY',
    holdoutExcludedFromDevelopment: m5.every((bar) => epoch(bar.time) < developmentEnd)
      && m15.every((bar) => epoch(bar.time) < developmentEnd),
  };
  if (!Object.values(selfChecks).every(Boolean)) throw new Error(`Diagnostic self-check failed: ${JSON.stringify(selfChecks)}`);

  const trialLedger = grid.map((candidate, index) => {
    const run = runSimulation(m5, m15, candidate, SPLIT.training);
    const eligible = trainingEligible(run.summary, prereg.diagnosticGates.training);
    console.log(`[XAU MACRO DIAGNOSTIC] training ${index + 1}/${grid.length} ${candidate.id} trades=${run.summary.trades} PF=${run.summary.profitFactor}`);
    return { candidate, summary: run.summary, eligible, score: eligible ? trainingScore(run.summary) : null };
  });
  const eligible = trialLedger.filter((row) => row.eligible).sort((left, right) => right.score - left.score || right.summary.trades - left.summary.trades);
  const selected = eligible[0] || null;
  let validation = null;
  let baselines = null;
  let gate = { passed: false, reason: 'NO_TRAINING_CANDIDATE' };

  if (selected) {
    const folds = ['fold1', 'fold2', 'fold3'].map((name) => ({ name, ...runSimulation(m5, m15, selected.candidate, SPLIT[name]) }));
    const aggregate = aggregateSummaries(folds);
    validation = { folds: folds.map((item) => ({ name: item.name, period: SPLIT[item.name], summary: item.summary })), aggregate };
    baselines = {};
    for (const baseline of prereg.diagnosticGates.baselines) {
      const runs = ['fold1', 'fold2', 'fold3'].map((name) => runSimulation(m5, m15, selected.candidate, SPLIT[name], baseline));
      baselines[baseline] = aggregateSummaries(runs);
    }
    const foldGates = folds.map((fold) => ({
      name: fold.name,
      passed: fold.summary.trades >= prereg.diagnosticGates.eachFold.minimumTrades
        && Number(fold.summary.profitFactor) >= prereg.diagnosticGates.eachFold.minimumProfitFactor
        && fold.summary.netR > prereg.diagnosticGates.eachFold.minimumNetR
        && fold.summary.maxConsecutiveLosses <= prereg.diagnosticGates.eachFold.maximumConsecutiveLosses,
      summary: fold.summary,
    }));
    const bestSimpleBaselinePf = Math.max(...Object.entries(baselines)
      .filter(([name]) => name !== 'macro_shift_60_observations')
      .map(([, summary]) => Number(summary.profitFactor) || 0));
    const aggregatePassed = aggregate.trades >= prereg.diagnosticGates.aggregateOos.minimumTrades
      && Number(aggregate.profitFactor) >= prereg.diagnosticGates.aggregateOos.minimumProfitFactor;
    const baselinePassed = Number(aggregate.profitFactor) >= bestSimpleBaselinePf + prereg.diagnosticGates.minimumImprovementOverBestSimpleBaselinePf;
    gate = {
      passed: foldGates.every((item) => item.passed) && aggregatePassed && baselinePassed,
      reason: foldGates.every((item) => item.passed) && aggregatePassed && baselinePassed ? 'DIAGNOSTIC_PASSED' : 'VALIDATION_OR_BASELINE_GATE_FAILED',
      foldGates,
      aggregatePassed,
      baselinePassed,
      bestSimpleBaselinePf: round(bestSimpleBaselinePf),
      requiredStrategyPf: round(bestSimpleBaselinePf + prereg.diagnosticGates.minimumImprovementOverBestSimpleBaselinePf),
    };
  }

  const report = {
    generatedAt: new Date().toISOString(),
    researchId: prereg.researchId,
    status: gate.passed ? 'diagnostic_passed' : 'diagnostic_rejected',
    preregistrationSha256: fileHash(PREREG_PATH),
    scriptSha256: fileHash(__filename),
    dataIdentity: { xauusd: xau.identity, macro: macro.identity },
    split: SPLIT,
    holdout: { status: 'sealed_not_sampled', period: SPLIT.holdout, exposed: false },
    selfChecks,
    trialBudget: grid.length,
    trialLedger,
    selectedTrainingCandidate: selected,
    validation,
    baselines,
    gate,
  };
  report.outcomeSha256 = sha256(JSON.stringify({ trialLedger, selected, validation, baselines, gate }));
  fs.writeFileSync(OUTPUT_PATH, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({ outputPath: OUTPUT_PATH, status: report.status, selected: selected?.candidate || null, validation, baselines, gate }, null, 2));
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  }
}

module.exports = {
  SPLIT,
  buildGrid,
  enrichMacro,
  macroSide,
  nextCalendarMidnight,
  nextWeekdayAt22,
  summarize,
};
