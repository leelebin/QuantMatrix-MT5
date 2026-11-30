const crypto = require('crypto');
const fs = require('fs');
const Module = require('module');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const V1_SOURCE_PATH = path.join(ROOT, 'scripts', 'diagnose-xauusd-macro-shock-pullback-v1.js');
const PREREG_PATH = path.join(ROOT, 'reports', 'xauusd-macro-failed-reclaim-fade-v2-preregistration.json');
const OUTPUT_PATH = path.join(ROOT, 'reports', 'xauusd-macro-failed-reclaim-fade-v2-development.json');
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

function loadV1Internals() {
  const source = fs.readFileSync(V1_SOURCE_PATH, 'utf8');
  const researchModule = new Module(`${V1_SOURCE_PATH}.failed-reclaim-v2`, module);
  researchModule.filename = V1_SOURCE_PATH;
  researchModule.paths = Module._nodeModulePaths(path.dirname(V1_SOURCE_PATH));
  researchModule._compile(`${source}\nmodule.exports.__failedReclaimV2 = { loadXauusd, loadMacro, annotateMacro, addAtr, impulseSide, summarize, epoch };\n`, V1_SOURCE_PATH);
  return researchModule.exports.__failedReclaimV2;
}

function buildGrid() {
  const candidates = [];
  for (const failureWindowMinutes of [10, 20]) {
    for (const targetRewardRisk of [1.2, 1.5]) {
      candidates.push({
        id: `failed_reclaim_fw${failureWindowMinutes}_rr${targetRewardRisk}`,
        macroLookbackObservations: 3,
        macroZThreshold: 0.5,
        macroMode: 'joint_strict',
        m15ImpulseAtr: 1.1,
        maxPullbackFraction: 0.55,
        failureWindowMinutes,
        targetRewardRisk,
      });
    }
  }
  return candidates;
}

function failureSide(bar, previous, impulseSide, impulseMid) {
  const close = Number(bar.close);
  const open = Number(bar.open);
  if (impulseSide === 'BUY'
    && close < open
    && close < Number(previous.low)
    && close < impulseMid) return 'SELL';
  if (impulseSide === 'SELL'
    && close > open
    && close > Number(previous.high)
    && close > impulseMid) return 'BUY';
  return 'NONE';
}

function passesDesignGate(summary, gate) {
  return summary.trades >= gate.minimumTrades
    && Number(summary.profitFactor) >= gate.minimumProfitFactor
    && Number(summary.netR) > gate.minimumNetR
    && summary.maxConsecutiveLosses <= gate.maximumConsecutiveLosses
    && Number(summary.topFivePercentRemovedNetR) > gate.topFivePercentRemovedMinimumNetR;
}

function designScore(summary) {
  return round(
    Math.min(Number(summary.profitFactor) || 0, 2.5) * 100
      + Math.min(summary.trades / 300, 1) * 20
      - summary.maxDrawdownR * 0.7
      - summary.maxConsecutiveLosses * 3,
    4
  );
}

function selectDesignCandidate(trials) {
  return [...trials]
    .filter((trial) => trial.eligible === true
      && trial.score != null
      && trial.score !== ''
      && Number.isFinite(Number(trial.score)))
    .sort((left, right) => Number(right.score) - Number(left.score)
      || Number(right.summary.trades) - Number(left.summary.trades))[0] || null;
}

function aggregateRuns(runs, summarize) {
  return summarize(runs.flatMap((run) => run.trades));
}

function runSimulation(m5, m15, candidate, window, internals, baseline = 'strategy') {
  const from = internals.epoch(window.from);
  const to = internals.epoch(window.to);
  let m15Index = -1;
  let activeImpulse = null;
  let impulseState = null;
  let position = null;
  const trades = [];
  const dailyEntries = new Set();

  for (let index = 1; index < m5.length - 1; index += 1) {
    const bar = m5[index];
    const barTime = internals.epoch(bar.time);
    if (barTime >= to) break;

    while (m15Index + 1 < m15.length && m15[m15Index + 1]._closeTime <= bar._closeTime) {
      m15Index += 1;
      const impulseBar = m15[m15Index];
      const side = internals.impulseSide(impulseBar, candidate, baseline);
      if (side !== 'NONE') {
        activeImpulse = {
          id: `${impulseBar.time}:${side}`,
          bar: impulseBar,
          side,
          closeTime: impulseBar._closeTime,
        };
        impulseState = {
          id: activeImpulse.id,
          low: Infinity,
          high: -Infinity,
          attempt: null,
          finished: false,
        };
      }
    }

    if (position && index >= position.entryIndex) {
      const hitStop = position.side === 'BUY'
        ? Number(bar.low) <= position.sl
        : Number(bar.high) >= position.sl;
      const hitTarget = position.side === 'BUY'
        ? Number(bar.high) >= position.tp
        : Number(bar.low) <= position.tp;
      let exitR = null;
      let exitReason = null;
      if (hitStop) {
        exitR = -1;
        exitReason = hitTarget ? 'AMBIGUOUS_STOP_FIRST' : 'STOP';
      } else if (hitTarget) {
        exitR = candidate.targetRewardRisk;
        exitReason = 'TARGET';
      } else if (index - position.entryIndex >= 18) {
        const adjustedClose = position.side === 'BUY'
          ? Number(bar.close) - COST.slippage
          : Number(bar.close) + COST.slippage;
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

    if (!activeImpulse || !impulseState || impulseState.id !== activeImpulse.id || impulseState.finished) continue;
    const elapsedMinutes = (bar._closeTime - activeImpulse.closeTime) / MINUTE_MS;
    if (elapsedMinutes < 5) continue;

    impulseState.low = Math.min(impulseState.low, Number(bar.low));
    impulseState.high = Math.max(impulseState.high, Number(bar.high));
    const impulseRange = Number(activeImpulse.bar.high) - Number(activeImpulse.bar.low);
    const impulseMid = (Number(activeImpulse.bar.high) + Number(activeImpulse.bar.low)) / 2;

    if (!impulseState.attempt) {
      if (elapsedMinutes > 60 || barTime < from) continue;
      const pullback = activeImpulse.side === 'BUY'
        ? (Number(activeImpulse.bar.high) - impulseState.low) / impulseRange
        : (impulseState.high - Number(activeImpulse.bar.low)) / impulseRange;
      if (pullback < 0.2 || pullback > candidate.maxPullbackFraction) continue;
      const range = Number(bar.high) - Number(bar.low);
      if (!(range > 0 && Number(bar._atr) > 0)) continue;
      const closeLocation = (Number(bar.close) - Number(bar.low)) / range;
      const previous = m5[index - 1];
      const reclaimed = activeImpulse.side === 'BUY'
        ? Number(bar.close) > Number(bar.open)
          && closeLocation >= 0.65
          && Number(bar.close) > Number(previous.high)
          && Number(bar.close) > impulseMid
        : Number(bar.close) < Number(bar.open)
          && closeLocation <= 0.35
          && Number(bar.close) < Number(previous.low)
          && Number(bar.close) < impulseMid;
      if (!reclaimed) continue;
      impulseState.attempt = {
        reclaimTime: bar.time,
        closeTime: bar._closeTime,
        high: Number(bar.high),
        low: Number(bar.low),
      };
      continue;
    }

    const attempt = impulseState.attempt;
    attempt.high = Math.max(attempt.high, Number(bar.high));
    attempt.low = Math.min(attempt.low, Number(bar.low));
    const failureElapsed = (bar._closeTime - attempt.closeTime) / MINUTE_MS;
    if (failureElapsed <= 0) continue;
    if (failureElapsed > candidate.failureWindowMinutes) {
      impulseState.finished = true;
      continue;
    }
    if (barTime < from) continue;
    const failedSide = failureSide(bar, m5[index - 1], activeImpulse.side, impulseMid);
    if (failedSide === 'NONE') continue;

    const nextBar = m5[index + 1];
    if (internals.epoch(nextBar.time) >= to) continue;
    const entryDate = nextBar.time.slice(0, 10);
    if (dailyEntries.has(entryDate)) {
      impulseState.finished = true;
      continue;
    }
    const entryPrice = failedSide === 'BUY'
      ? Number(nextBar.open) + COST.spread + COST.slippage
      : Number(nextBar.open) - COST.spread - COST.slippage;
    const structuralStop = failedSide === 'BUY'
      ? Math.min(Number(activeImpulse.bar.low), attempt.low) - Number(bar._atr) * 0.1
      : Math.max(Number(activeImpulse.bar.high), attempt.high) + Number(bar._atr) * 0.1;
    const structuralDistance = Math.abs(entryPrice - structuralStop);
    const minimumDistance = Number(bar._atr) * 0.8;
    const maximumDistance = Number(bar._atr) * 1.5;
    if (!(structuralDistance > 0) || structuralDistance > maximumDistance) {
      impulseState.finished = true;
      continue;
    }
    const riskDistance = Math.max(structuralDistance, minimumDistance);
    const sl = failedSide === 'BUY' ? entryPrice - riskDistance : entryPrice + riskDistance;
    const tp = failedSide === 'BUY'
      ? entryPrice + riskDistance * candidate.targetRewardRisk
      : entryPrice - riskDistance * candidate.targetRewardRisk;
    position = {
      side: failedSide,
      originalImpulseSide: activeImpulse.side,
      signalTime: bar.time,
      reclaimTime: attempt.reclaimTime,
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
    dailyEntries.add(entryDate);
    impulseState.finished = true;
  }
  return { trades, summary: internals.summarize(trades) };
}

function foldPass(summary, gate) {
  return summary.trades >= gate.minimumTrades
    && Number(summary.profitFactor) >= gate.minimumProfitFactor
    && Number(summary.netR) > gate.minimumNetR
    && summary.maxConsecutiveLosses <= gate.maximumConsecutiveLosses;
}

function aggregatePass(summary, gate) {
  return summary.trades >= gate.minimumTrades
    && Number(summary.profitFactor) >= gate.minimumProfitFactor
    && Number(summary.netR) > gate.minimumNetR
    && summary.maxConsecutiveLosses <= gate.maximumConsecutiveLosses
    && Number(summary.topFivePercentRemovedNetR) > gate.topFivePercentRemovedMinimumNetR;
}

function prepareData(xau, macro, end, internals) {
  return {
    m5: internals.addAtr(internals.annotateMacro(
      xau.m5.filter((bar) => internals.epoch(bar.time) < end),
      macro,
      5
    )),
    m15: internals.addAtr(internals.annotateMacro(
      xau.m15.filter((bar) => internals.epoch(bar.time) < end),
      macro,
      15
    )),
  };
}

function main() {
  const prereg = readJson(PREREG_PATH);
  if (prereg.status !== 'frozen_before_v2_candidate_outcome_access'
    || prereg.split.finalHoldout.exposed !== false
    || prereg.trialBudget.noPostOutcomeExpansion !== true) {
    throw new Error('V2 preregistration is not frozen with an unexposed holdout');
  }
  const internals = loadV1Internals();
  const xau = internals.loadXauusd();
  const macro = internals.loadMacro();
  const designEnd = internals.epoch(prereg.split.design.to);
  const designData = prepareData(xau, macro, designEnd, internals);
  const grid = buildGrid();
  if (grid.length !== prereg.trialBudget.v2Candidates) {
    throw new Error(`V2 trial budget mismatch: ${grid.length}`);
  }

  const designTrials = grid.map((candidate, index) => {
    const run = runSimulation(designData.m5, designData.m15, candidate, prereg.split.design, internals);
    const eligible = passesDesignGate(run.summary, prereg.gates.design);
    const score = eligible ? designScore(run.summary) : null;
    console.log(`[XAU MACRO FAILED RECLAIM V2] design ${index + 1}/${grid.length} ${candidate.id} trades=${run.summary.trades} PF=${run.summary.profitFactor}`);
    return { candidate, summary: run.summary, eligible, score };
  });
  const selected = selectDesignCandidate(designTrials);
  let validation = null;
  let baselines = null;
  let gate = { passed: false, reason: 'NO_DESIGN_CANDIDATE' };

  if (selected) {
    const developmentEnd = internals.epoch(prereg.split.finalHoldout.from);
    const developmentData = prepareData(xau, macro, developmentEnd, internals);
    const folds = [];
    for (const name of ['fold1', 'fold2', 'fold3']) {
      const run = runSimulation(developmentData.m5, developmentData.m15, selected.candidate, prereg.split[name], internals);
      const passed = foldPass(run.summary, prereg.gates.eachFold);
      folds.push({ name, period: prereg.split[name], summary: run.summary, passed, trades: run.trades });
      console.log(`[XAU MACRO FAILED RECLAIM V2] ${name} trades=${run.summary.trades} PF=${run.summary.profitFactor} passed=${passed}`);
      if (!passed) break;
    }
    const exposedFolds = folds.map((fold) => ({ name: fold.name, period: fold.period, summary: fold.summary, passed: fold.passed }));
    validation = {
      sequentialStop: true,
      exposedFolds,
      unexposedFolds: ['fold1', 'fold2', 'fold3'].filter((name) => !folds.some((fold) => fold.name === name)),
      aggregate: null,
    };
    if (folds.length === 3 && folds.every((fold) => fold.passed)) {
      const aggregate = aggregateRuns(folds, internals.summarize);
      validation.aggregate = aggregate;
      baselines = {};
      for (const baseline of prereg.gates.aggregateOos.baselines) {
        const baselineRuns = ['fold1', 'fold2', 'fold3'].map((name) => runSimulation(
          developmentData.m5,
          developmentData.m15,
          selected.candidate,
          prereg.split[name],
          internals,
          baseline
        ));
        baselines[baseline] = aggregateRuns(baselineRuns, internals.summarize);
      }
      const bestBaselinePf = Math.max(...Object.values(baselines).map((summary) => Number(summary.profitFactor) || 0));
      const requiredPf = bestBaselinePf + prereg.gates.aggregateOos.minimumProfitFactorImprovementOverBestBaseline;
      const baseAggregatePassed = aggregatePass(aggregate, prereg.gates.aggregateOos);
      const baselinePassed = Number(aggregate.profitFactor) >= requiredPf;
      gate = {
        passed: baseAggregatePassed && baselinePassed,
        reason: baseAggregatePassed && baselinePassed ? 'V2_DIAGNOSTIC_OOS_PASSED' : 'V2_AGGREGATE_OR_BASELINE_FAILED',
        baseAggregatePassed,
        baselinePassed,
        bestBaselinePf: round(bestBaselinePf),
        requiredStrategyPf: round(requiredPf),
      };
    } else {
      gate = {
        passed: false,
        reason: 'V2_SEQUENTIAL_FOLD_FAILED',
        failedFold: folds.find((fold) => !fold.passed)?.name || null,
      };
    }
  }

  const selfChecks = {
    trialBudgetMatches: grid.length === 4,
    designContainsNoPostDesignCandles: designData.m5.every((bar) => internals.epoch(bar.time) < designEnd)
      && designData.m15.every((bar) => internals.epoch(bar.time) < designEnd),
    holdoutRemainsUnexposed: prereg.split.finalHoldout.exposed === false,
    selectorFailsClosed: selectDesignCandidate([{ eligible: true, score: null, summary: { trades: 999 } }]) === null,
  };
  if (!Object.values(selfChecks).every(Boolean)) {
    throw new Error(`V2 self-check failed: ${JSON.stringify(selfChecks)}`);
  }

  const report = {
    generatedAt: new Date().toISOString(),
    researchId: prereg.researchId,
    strategyId: prereg.strategyId,
    status: gate.passed ? 'v2_diagnostic_oos_passed' : 'v2_rejected',
    evidenceLevel: gate.passed ? 'E2_diagnostic_oos_candidate_full_runner_pending' : 'E0_adjusted_mechanism_rejected',
    preregistrationSha256: fileHash(PREREG_PATH),
    scriptSha256: fileHash(__filename),
    parentV1SourceSha256: fileHash(V1_SOURCE_PATH),
    dataIdentity: prereg.dataIdentity,
    split: prereg.split,
    holdout: {
      status: 'sealed_not_sampled',
      period: prereg.split.finalHoldout,
      exposed: false,
    },
    selfChecks,
    trialBudget: grid.length,
    designTrials,
    selectedDesignCandidate: selected,
    validation,
    baselines,
    gate,
    implementationBoundary: prereg.implementationBoundary,
  };
  report.outcomeSha256 = sha256(JSON.stringify({ designTrials, selected, validation, baselines, gate }));
  fs.writeFileSync(OUTPUT_PATH, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({
    outputPath: OUTPUT_PATH,
    status: report.status,
    evidenceLevel: report.evidenceLevel,
    selected: selected?.candidate || null,
    validation,
    baselines,
    gate,
    holdout: report.holdout,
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
  buildGrid,
  failureSide,
  passesDesignGate,
  selectDesignCandidate,
};
