const crypto = require('crypto');
const fs = require('fs');
const Module = require('module');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const V2_SOURCE_PATH = path.join(ROOT, 'scripts', 'research-xauusd-macro-failed-reclaim-fade-v2.js');
const PREREG_PATH = path.join(ROOT, 'reports', 'xauusd-macro-failed-reclaim-local-stop-v3-preregistration.json');
const OUTPUT_PATH = path.join(ROOT, 'reports', 'xauusd-macro-failed-reclaim-local-stop-v3-development.json');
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

function loadV2Internals() {
  const source = fs.readFileSync(V2_SOURCE_PATH, 'utf8');
  const researchModule = new Module(`${V2_SOURCE_PATH}.local-stop-v3`, module);
  researchModule.filename = V2_SOURCE_PATH;
  researchModule.paths = Module._nodeModulePaths(path.dirname(V2_SOURCE_PATH));
  researchModule._compile(`${source}\nmodule.exports.__localStopV3 = { loadV1Internals, runSimulation, aggregateRuns, foldPass, aggregatePass, failureSide };\n`, V2_SOURCE_PATH);
  return researchModule.exports.__localStopV3;
}

function transformV2SimulationSource(source) {
  const buyOriginal = 'Math.min(Number(activeImpulse.bar.low), attempt.low)';
  const sellOriginal = 'Math.max(Number(activeImpulse.bar.high), attempt.high)';
  if (source.split(buyOriginal).length !== 2 || source.split(sellOriginal).length !== 2) {
    throw new Error('V2 structural-stop source no longer matches the reviewed transform contract');
  }
  return source
    .replace(buyOriginal, 'attempt.low')
    .replace(sellOriginal, 'attempt.high');
}

function buildLocalStopSimulation(v2) {
  const transformed = transformV2SimulationSource(v2.runSimulation.toString());
  const factory = new Function(
    'COST',
    'MINUTE_MS',
    'round',
    'failureSide',
    `return (${transformed});`
  );
  return factory(COST, MINUTE_MS, round, v2.failureSide);
}

function localStructuralStop(side, attempt, atr) {
  return side === 'BUY'
    ? Number(attempt.low) - Number(atr) * 0.1
    : Number(attempt.high) + Number(atr) * 0.1;
}

function designPass(summary, gate) {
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
  if (prereg.status !== 'frozen_before_v3_outcome_access'
    || prereg.trialBudget.v3Candidates !== 1
    || prereg.trialBudget.noPostOutcomeExpansion !== true
    || prereg.split.finalHoldout.exposed !== false) {
    throw new Error('V3 preregistration is not frozen as a single candidate with unexposed holdout');
  }
  const v2 = loadV2Internals();
  const runSimulation = buildLocalStopSimulation(v2);
  const internals = v2.loadV1Internals();
  const xau = internals.loadXauusd();
  const macro = internals.loadMacro();
  const candidate = {
    id: prereg.candidate.id,
    macroLookbackObservations: prereg.candidate.macroLookbackObservations,
    macroZThreshold: prereg.candidate.macroZThreshold,
    macroMode: prereg.candidate.macroMode,
    m15ImpulseAtr: prereg.candidate.m15ImpulseAtr,
    maxPullbackFraction: prereg.candidate.maximumPullbackFraction,
    failureWindowMinutes: prereg.candidate.failureWindowMinutes,
    targetRewardRisk: prereg.candidate.targetRewardRisk,
  };
  const designEnd = internals.epoch(prereg.split.design.to);
  const designData = prepareData(xau, macro, designEnd, internals);
  const designRun = runSimulation(designData.m5, designData.m15, candidate, prereg.split.design, internals);
  const designPassed = designPass(designRun.summary, prereg.gates.design);
  const designTrial = { candidate, summary: designRun.summary, eligible: designPassed };
  console.log(`[XAU MACRO FAILED RECLAIM LOCAL STOP V3] design trades=${designRun.summary.trades} PF=${designRun.summary.profitFactor} passed=${designPassed}`);

  let validation = null;
  let baselines = null;
  let gate = { passed: false, reason: 'V3_DESIGN_FAILED' };
  if (designPassed) {
    const developmentEnd = internals.epoch(prereg.split.finalHoldout.from);
    const developmentData = prepareData(xau, macro, developmentEnd, internals);
    const folds = [];
    for (const name of ['fold1', 'fold2', 'fold3']) {
      const run = runSimulation(developmentData.m5, developmentData.m15, candidate, prereg.split[name], internals);
      const passed = v2.foldPass(run.summary, prereg.gates.eachFold);
      folds.push({ name, period: prereg.split[name], summary: run.summary, passed, trades: run.trades });
      console.log(`[XAU MACRO FAILED RECLAIM LOCAL STOP V3] ${name} trades=${run.summary.trades} PF=${run.summary.profitFactor} passed=${passed}`);
      if (!passed) break;
    }
    validation = {
      sequentialStop: true,
      exposedFolds: folds.map((fold) => ({
        name: fold.name,
        period: fold.period,
        summary: fold.summary,
        passed: fold.passed,
      })),
      unexposedFolds: ['fold1', 'fold2', 'fold3'].filter((name) => !folds.some((fold) => fold.name === name)),
      aggregate: null,
    };
    if (folds.length === 3 && folds.every((fold) => fold.passed)) {
      const aggregate = v2.aggregateRuns(folds, internals.summarize);
      validation.aggregate = aggregate;
      baselines = {};
      for (const baseline of prereg.gates.aggregateOos.baselines) {
        const runs = ['fold1', 'fold2', 'fold3'].map((name) => runSimulation(
          developmentData.m5,
          developmentData.m15,
          candidate,
          prereg.split[name],
          internals,
          baseline
        ));
        baselines[baseline] = v2.aggregateRuns(runs, internals.summarize);
      }
      const bestBaselinePf = Math.max(...Object.values(baselines).map((summary) => Number(summary.profitFactor) || 0));
      const requiredPf = bestBaselinePf + prereg.gates.aggregateOos.minimumProfitFactorImprovementOverBestBaseline;
      const aggregatePassed = v2.aggregatePass(aggregate, prereg.gates.aggregateOos);
      const baselinePassed = Number(aggregate.profitFactor) >= requiredPf;
      gate = {
        passed: aggregatePassed && baselinePassed,
        reason: aggregatePassed && baselinePassed ? 'V3_DIAGNOSTIC_OOS_PASSED' : 'V3_AGGREGATE_OR_BASELINE_FAILED',
        aggregatePassed,
        baselinePassed,
        bestBaselinePf: round(bestBaselinePf),
        requiredStrategyPf: round(requiredPf),
      };
    } else {
      gate = {
        passed: false,
        reason: 'V3_SEQUENTIAL_FOLD_FAILED',
        failedFold: folds.find((fold) => !fold.passed)?.name || null,
      };
    }
  }

  const selfChecks = {
    singleCandidateBudget: prereg.trialBudget.v3Candidates === 1,
    designContainsNoPostDesignCandles: designData.m5.every((bar) => internals.epoch(bar.time) < designEnd)
      && designData.m15.every((bar) => internals.epoch(bar.time) < designEnd),
    localStopTransformRemovedImpulseLow: !transformV2SimulationSource(v2.runSimulation.toString())
      .includes('Math.min(Number(activeImpulse.bar.low), attempt.low)'),
    localStopTransformRemovedImpulseHigh: !transformV2SimulationSource(v2.runSimulation.toString())
      .includes('Math.max(Number(activeImpulse.bar.high), attempt.high)'),
    holdoutRemainsUnexposed: prereg.split.finalHoldout.exposed === false,
  };
  if (!Object.values(selfChecks).every(Boolean)) {
    throw new Error(`V3 self-check failed: ${JSON.stringify(selfChecks)}`);
  }

  const report = {
    generatedAt: new Date().toISOString(),
    researchId: prereg.researchId,
    strategyId: prereg.strategyId,
    status: gate.passed ? 'v3_diagnostic_oos_passed' : 'v3_rejected',
    evidenceLevel: gate.passed ? 'E2_diagnostic_oos_candidate_full_runner_pending' : 'E0_adjusted_mechanism_rejected',
    preregistrationSha256: fileHash(PREREG_PATH),
    scriptSha256: fileHash(__filename),
    parentV2SourceSha256: fileHash(V2_SOURCE_PATH),
    dataIdentity: prereg.dataIdentity,
    cumulativeResearchDebt: prereg.cumulativeResearchDebt,
    split: prereg.split,
    holdout: {
      status: 'sealed_not_sampled',
      period: prereg.split.finalHoldout,
      exposed: false,
    },
    selfChecks,
    designTrial,
    validation,
    baselines,
    gate,
    implementationBoundary: prereg.implementationBoundary,
  };
  report.outcomeSha256 = sha256(JSON.stringify({ designTrial, validation, baselines, gate }));
  fs.writeFileSync(OUTPUT_PATH, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({
    outputPath: OUTPUT_PATH,
    status: report.status,
    evidenceLevel: report.evidenceLevel,
    designTrial,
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
  buildLocalStopSimulation,
  designPass,
  localStructuralStop,
  transformV2SimulationSource,
};
