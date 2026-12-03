const crypto = require('crypto');
const fs = require('fs');
const Module = require('module');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SOURCE_PATH = path.join(ROOT, 'scripts', 'diagnose-xauusd-macro-shock-pullback-v1.js');
const VALID_REPORT_PATH = path.join(ROOT, 'reports', 'xauusd-macro-shock-pullback-v1-diagnostic-iteration3.json');
const OUTPUT_PATH = path.join(ROOT, 'reports', 'xauusd-macro-shock-pullback-v1-training-profile.json');
const MINUTE_MS = 60000;
const COST = Object.freeze({ spread: 0.25, slippage: 0.002 });

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function fileHash(filePath) {
  return sha256(fs.readFileSync(filePath));
}

function round(value, digits = 6) {
  const number = Number(value);
  return Number.isFinite(number) ? Number(number.toFixed(digits)) : null;
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function loadOriginalInternals() {
  const source = fs.readFileSync(SOURCE_PATH, 'utf8');
  const analysisModule = new Module(`${SOURCE_PATH}.training-profile`, module);
  analysisModule.filename = SOURCE_PATH;
  analysisModule.paths = Module._nodeModulePaths(path.dirname(SOURCE_PATH));
  analysisModule._compile(`${source}\nmodule.exports.__trainingProfile = { loadXauusd, loadMacro, annotateMacro, addAtr, runSimulation, epoch };\n`, SOURCE_PATH);
  return analysisModule.exports.__trainingProfile;
}

function emaSeries(candles, period) {
  const alpha = 2 / (period + 1);
  let value = null;
  return candles.map((candle) => {
    const close = Number(candle.close);
    value = value == null ? close : close * alpha + value * (1 - alpha);
    return value;
  });
}

function classifySession(hour) {
  if (hour >= 7 && hour < 12) return 'london_am_07_12';
  if (hour >= 12 && hour < 17) return 'overlap_ny_12_17';
  if (hour >= 17 && hour < 22) return 'ny_late_17_22';
  return 'asia_offhours_22_07';
}

function summarizeRows(rows) {
  let grossWin = 0;
  let grossLoss = 0;
  let netR = 0;
  let peak = 0;
  let maxDrawdownR = 0;
  let consecutiveLosses = 0;
  let maxConsecutiveLosses = 0;
  rows.forEach((row) => {
    netR += row.r;
    if (row.r > 0) {
      grossWin += row.r;
      consecutiveLosses = 0;
    } else if (row.r < 0) {
      grossLoss += Math.abs(row.r);
      consecutiveLosses += 1;
      maxConsecutiveLosses = Math.max(maxConsecutiveLosses, consecutiveLosses);
    }
    peak = Math.max(peak, netR);
    maxDrawdownR = Math.max(maxDrawdownR, peak - netR);
  });
  return {
    trades: rows.length,
    wins: rows.filter((row) => row.r > 0).length,
    losses: rows.filter((row) => row.r < 0).length,
    winRate: rows.length ? round(rows.filter((row) => row.r > 0).length / rows.length) : null,
    profitFactor: grossLoss > 0 ? round(grossWin / grossLoss) : null,
    netR: round(netR),
    maxDrawdownR: round(maxDrawdownR),
    maxConsecutiveLosses,
  };
}

function groupSummaries(rows, key) {
  const groups = new Map();
  rows.forEach((row) => {
    const label = String(row[key]);
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(row);
  });
  return Object.fromEntries([...groups.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([label, values]) => [label, summarizeRows(values)]));
}

function quantiles(values) {
  const sorted = values.filter(Number.isFinite).sort((left, right) => left - right);
  const at = (fraction) => {
    if (!sorted.length) return null;
    const index = Math.min(sorted.length - 1, Math.max(0, Math.round((sorted.length - 1) * fraction)));
    return round(sorted[index]);
  };
  return { count: sorted.length, p10: at(0.1), p25: at(0.25), p50: at(0.5), p75: at(0.75), p90: at(0.9) };
}

function replayExit(m5, trade, targetR, maxBars) {
  const entryIndex = trade._entryIndex;
  const target = trade.side === 'BUY'
    ? trade.entryPrice + trade.riskDistance * targetR
    : trade.entryPrice - trade.riskDistance * targetR;
  for (let offset = 0; offset <= maxBars; offset += 1) {
    const bar = m5[entryIndex + offset];
    if (!bar) break;
    const hitStop = trade.side === 'BUY' ? Number(bar.low) <= trade.sl : Number(bar.high) >= trade.sl;
    const hitTarget = trade.side === 'BUY' ? Number(bar.high) >= target : Number(bar.low) <= target;
    if (hitStop) return { ...trade, exitTime: bar.time, r: -1, exitReason: hitTarget ? 'AMBIGUOUS_STOP_FIRST' : 'STOP' };
    if (hitTarget) return { ...trade, exitTime: bar.time, r: targetR, exitReason: 'TARGET' };
    if (offset >= maxBars) {
      const adjustedClose = trade.side === 'BUY' ? Number(bar.close) - COST.slippage : Number(bar.close) + COST.slippage;
      const r = trade.side === 'BUY'
        ? (adjustedClose - trade.entryPrice) / trade.riskDistance
        : (trade.entryPrice - adjustedClose) / trade.riskDistance;
      return { ...trade, exitTime: bar.time, r: round(r), exitReason: 'TIME' };
    }
  }
  return null;
}

function main() {
  const internals = loadOriginalInternals();
  const validReport = readJson(VALID_REPORT_PATH);
  if (validReport.status !== 'diagnostic_rejected' || validReport.holdout?.exposed !== false) {
    throw new Error('Expected the valid rejected report with an unexposed holdout');
  }
  const selectedForAnalysis = [...validReport.trialLedger]
    .sort((left, right) => Number(right.summary.profitFactor) - Number(left.summary.profitFactor))[0];
  if (!selectedForAnalysis || selectedForAnalysis.candidate.id !== 'lb3_z0.5_joint_strict_imp1.1_pb0.55') {
    throw new Error('Unexpected best observed V1 candidate');
  }

  const xau = internals.loadXauusd();
  const macro = internals.loadMacro();
  const training = validReport.split.training;
  const trainingEnd = internals.epoch(training.to);
  const m5 = internals.addAtr(internals.annotateMacro(
    xau.m5.filter((bar) => internals.epoch(bar.time) < trainingEnd),
    macro,
    5
  ));
  const m15 = internals.addAtr(internals.annotateMacro(
    xau.m15.filter((bar) => internals.epoch(bar.time) < trainingEnd),
    macro,
    15
  ));
  if (!m5.every((bar) => internals.epoch(bar.time) < trainingEnd)
    || !m15.every((bar) => internals.epoch(bar.time) < trainingEnd)) {
    throw new Error('Training profile attempted to load post-training candles');
  }

  const run = internals.runSimulation(m5, m15, selectedForAnalysis.candidate, training);
  const m5Index = new Map(m5.map((bar, index) => [bar.time, index]));
  const m15Index = new Map(m15.map((bar, index) => [bar.time, index]));
  const ema32 = emaSeries(m15, 32);
  const ema96 = emaSeries(m15, 96);
  const dayCounts = new Map();
  const rows = run.trades.map((trade) => {
    const entryIndex = m5Index.get(trade.entryTime);
    const exitIndex = m5Index.get(trade.exitTime);
    const impulseIndex = m15Index.get(trade.impulseTime);
    if (!Number.isInteger(entryIndex) || !Number.isInteger(exitIndex) || !Number.isInteger(impulseIndex)) {
      throw new Error(`Missing candle index for trade ${trade.entryTime}`);
    }
    let mfeR = -Infinity;
    let maeR = -Infinity;
    for (let index = entryIndex; index <= exitIndex; index += 1) {
      const candle = m5[index];
      const favorable = trade.side === 'BUY'
        ? (Number(candle.high) - trade.entryPrice) / trade.riskDistance
        : (trade.entryPrice - Number(candle.low)) / trade.riskDistance;
      const adverse = trade.side === 'BUY'
        ? (trade.entryPrice - Number(candle.low)) / trade.riskDistance
        : (Number(candle.high) - trade.entryPrice) / trade.riskDistance;
      mfeR = Math.max(mfeR, favorable);
      maeR = Math.max(maeR, adverse);
    }
    const entryDate = trade.entryTime.slice(0, 10);
    const ordinalInDay = (dayCounts.get(entryDate) || 0) + 1;
    dayCounts.set(entryDate, ordinalInDay);
    const impulse = m15[impulseIndex];
    const trendAligned = trade.side === 'BUY'
      ? Number(impulse.close) > ema32[impulseIndex] && ema32[impulseIndex] > ema96[impulseIndex]
      : Number(impulse.close) < ema32[impulseIndex] && ema32[impulseIndex] < ema96[impulseIndex];
    const entryHour = new Date(trade.entryTime).getUTCHours();
    const macroAgeDays = Math.max(
      (internals.epoch(`${trade.entryTime.slice(0, 10)}T00:00:00.000Z`) - internals.epoch(`${trade.macroDollarDate}T00:00:00.000Z`)) / 86400000,
      (internals.epoch(`${trade.entryTime.slice(0, 10)}T00:00:00.000Z`) - internals.epoch(`${trade.macroRealYieldDate}T00:00:00.000Z`)) / 86400000
    );
    return {
      ...trade,
      _entryIndex: entryIndex,
      r: Number(trade.r),
      year: trade.entryTime.slice(0, 4),
      hourUtc: String(entryHour).padStart(2, '0'),
      session: classifySession(entryHour),
      ordinalInDay,
      trendAligned: trendAligned ? 'aligned' : 'not_aligned',
      macroAgeBucket: macroAgeDays <= 1 ? 'age_0_1d' : macroAgeDays <= 3 ? 'age_2_3d' : 'age_4d_plus',
      mfeR: round(mfeR),
      maeR: round(maeR),
      entryFromImpulseCloseR: round(trade.side === 'BUY'
        ? (trade.entryPrice - Number(impulse.close)) / trade.riskDistance
        : (Number(impulse.close) - trade.entryPrice) / trade.riskDistance),
    };
  });

  const exitSensitivity = [];
  for (const targetR of [0.8, 1, 1.2, 1.5, 1.8]) {
    for (const maxBars of [6, 12, 18, 24]) {
      const replayed = rows.map((trade) => replayExit(m5, trade, targetR, maxBars)).filter(Boolean);
      exitSensitivity.push({ targetR, maxMinutes: maxBars * 5, summary: summarizeRows(replayed) });
    }
  }

  const report = {
    generatedAt: new Date().toISOString(),
    status: 'exploratory_training_profile_only',
    evidenceUse: 'May inform a new preregistered identity; must not rescue or upgrade V1.',
    sourceSha256: fileHash(SOURCE_PATH),
    validV1OutcomeSha256: validReport.outcomeSha256,
    candidate: selectedForAnalysis.candidate,
    window: training,
    holdout: { status: 'not_loaded_not_sampled', period: validReport.holdout.period, exposed: false },
    selfChecks: {
      onlyTrainingCandlesLoaded: true,
      tradeCountMatchesValidReport: rows.length === selectedForAnalysis.summary.trades,
      originalSummaryMatches: JSON.stringify(run.summary) === JSON.stringify(selectedForAnalysis.summary),
    },
    originalSummary: run.summary,
    distribution: {
      side: groupSummaries(rows, 'side'),
      exitReason: groupSummaries(rows, 'exitReason'),
      year: groupSummaries(rows, 'year'),
      hourUtc: groupSummaries(rows, 'hourUtc'),
      session: groupSummaries(rows, 'session'),
      ordinalInDay: groupSummaries(rows, 'ordinalInDay'),
      trendAligned: groupSummaries(rows, 'trendAligned'),
      macroAgeBucket: groupSummaries(rows, 'macroAgeBucket'),
    },
    pathShape: {
      mfeR: quantiles(rows.map((row) => row.mfeR)),
      maeR: quantiles(rows.map((row) => row.maeR)),
      entryFromImpulseCloseR: quantiles(rows.map((row) => row.entryFromImpulseCloseR)),
      stoppedTradeMfeR: quantiles(rows.filter((row) => row.exitReason.includes('STOP')).map((row) => row.mfeR)),
    },
    exploratoryTrialDebt: {
      exitSensitivityVariants: exitSensitivity.length,
      subgroupDimensionsInspected: 8,
      warning: 'All subgroup and exit views reuse V1 training outcomes and are design diagnostics, not independent evidence.',
    },
    exitSensitivity,
  };
  if (!Object.values(report.selfChecks).every(Boolean)) {
    throw new Error(`Training profile self-check failed: ${JSON.stringify(report.selfChecks)}`);
  }
  report.outcomeSha256 = sha256(JSON.stringify({
    candidate: report.candidate,
    originalSummary: report.originalSummary,
    distribution: report.distribution,
    pathShape: report.pathShape,
    exitSensitivity: report.exitSensitivity,
  }));
  fs.writeFileSync(OUTPUT_PATH, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({
    outputPath: OUTPUT_PATH,
    status: report.status,
    selfChecks: report.selfChecks,
    originalSummary: report.originalSummary,
    pathShape: report.pathShape,
    distribution: report.distribution,
    bestExitSensitivity: [...exitSensitivity].sort((left, right) => Number(right.summary.profitFactor) - Number(left.summary.profitFactor))[0],
    outcomeSha256: report.outcomeSha256,
  }, null, 2));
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
  classifySession,
  quantiles,
  summarizeRows,
};
