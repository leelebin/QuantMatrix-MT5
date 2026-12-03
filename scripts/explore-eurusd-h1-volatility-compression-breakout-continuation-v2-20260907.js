'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const historicalCandleStore = require('../src/services/historicalCandleStore');
const parent = require('./explore-eurusd-h1-volatility-compression-breakout-continuation');

const RESEARCH_ID =
  'EURUSD_H1_VOLATILITY_COMPRESSION_BREAKOUT_CONTINUATION_V2_20260907';
const PARENT_RESEARCH_ID = parent.RESEARCH_ID;
const PROJECT_ROOT = path.resolve(__dirname, '..');
const CACHE_STORE_DIR = path.join(
  PROJECT_ROOT,
  'data',
  'trading',
  'historical_candles',
);
const OUTPUT_PATH = path.join(
  PROJECT_ROOT,
  'reports',
  'eurusd-h1-volatility-compression-breakout-continuation-v2-20260907.json',
);
const TEST_PATH = path.join(
  PROJECT_ROOT,
  'tests',
  'explore-eurusd-h1-volatility-compression-breakout-continuation-v2-20260907.test.js',
);

/*
 * The parent identity stopped before signal/outcome access because its raw-row
 * gate exceeded the 24x5 calendar capacity of the frozen interval. V2 changes
 * that one feasibility gate before opening signal or outcome data. Every
 * signal, perturbation, replay, cost, control and sealed-boundary rule remains
 * byte-for-byte inherited from the parent's exported frozen objects.
 */
const PHASE_A_GATES = Object.freeze({
  ...parent.PHASE_A_GATES,
  minimumRows: 20000,
});

const FROZEN_CONTRACT = Object.freeze({
  identity: RESEARCH_ID,
  parentIdentity: PARENT_RESEARCH_ID,
  inheritedTrialDebt: true,
  materiallyNewInformation:
    'calendar-feasible 24x5 raw-row admission fixed before any parent signal or outcome was opened',
  allowedDifferenceFromParent: Object.freeze({
    field: 'phaseA.minimumRows',
    parentValue: parent.PHASE_A_GATES.minimumRows,
    value: PHASE_A_GATES.minimumRows,
    reason:
      'the frozen interval has only 20,880 simple weekday hours, so 25,000 rows was structurally impossible',
    outcomeInformed: false,
  }),
  symbol: parent.SYMBOL,
  timeframe: parent.TIMEFRAME,
  halfOpenInput: Object.freeze({
    from: parent.DATA_FROM,
    to: parent.PRE_HOLDOUT_TO,
  }),
  sealedHoldoutFrom: parent.SEALED_HOLDOUT_FROM,
  sessionInvariant: true,
  phaseA: PHASE_A_GATES,
  phaseB: Object.freeze({
    parameters: parent.BASE_SIGNAL_PARAMETERS,
    gates: parent.SIGNAL_GATES,
    perturbations: parent.PERTURBATIONS,
    inheritedUnchanged: true,
  }),
  phaseC: Object.freeze({
    designWindow: parent.DESIGN_WINDOW,
    validationWindow: parent.VALIDATION_WINDOW,
    candidates: parent.TRAINING_REPLAY_CANDIDATES,
    costs: parent.COST_SCENARIOS,
    controls: parent.BASELINES,
    acceptance: parent.EXPLORATORY_ACCEPTANCE,
    inheritedUnchanged: true,
    finalHoldoutClaimed: false,
  }),
});

function sha256(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function fileSha256(filePath) {
  return fs.existsSync(filePath) ? sha256(fs.readFileSync(filePath)) : null;
}

function deepEqual(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function validateFrozenInheritance() {
  const phaseAWithoutMinimumRows = { ...PHASE_A_GATES };
  const parentPhaseAWithoutMinimumRows = { ...parent.PHASE_A_GATES };
  delete phaseAWithoutMinimumRows.minimumRows;
  delete parentPhaseAWithoutMinimumRows.minimumRows;

  const checks = {
    parentStoppedBeforeSignalAndOutcome:
      PARENT_RESEARCH_ID
        === 'EURUSD_H1_VOLATILITY_COMPRESSION_BREAKOUT_CONTINUATION_EXPLORATORY_20260727',
    onlyPhaseAMinimumRowsChanged:
      deepEqual(phaseAWithoutMinimumRows, parentPhaseAWithoutMinimumRows)
        && PHASE_A_GATES.minimumRows === 20000
        && parent.PHASE_A_GATES.minimumRows === 25000,
    signalParametersUnchanged:
      FROZEN_CONTRACT.phaseB.parameters === parent.BASE_SIGNAL_PARAMETERS,
    signalGatesUnchanged:
      FROZEN_CONTRACT.phaseB.gates === parent.SIGNAL_GATES,
    perturbationsUnchanged:
      FROZEN_CONTRACT.phaseB.perturbations === parent.PERTURBATIONS,
    candidatesUnchanged:
      FROZEN_CONTRACT.phaseC.candidates === parent.TRAINING_REPLAY_CANDIDATES,
    costsUnchanged:
      FROZEN_CONTRACT.phaseC.costs === parent.COST_SCENARIOS,
    controlsUnchanged:
      FROZEN_CONTRACT.phaseC.controls === parent.BASELINES,
    acceptanceUnchanged:
      FROZEN_CONTRACT.phaseC.acceptance === parent.EXPLORATORY_ACCEPTANCE,
    sealedBoundaryUnchanged:
      FROZEN_CONTRACT.sealedHoldoutFrom === parent.SEALED_HOLDOUT_FROM,
  };
  return {
    pass: Object.values(checks).every(Boolean),
    checks,
  };
}

function resolveFinalStatus(phaseA, phaseB, phaseC) {
  if (phaseA.status !== 'PASS_DATA_CONTRACT') return phaseA.status;
  if (phaseB?.gate?.status !== 'PERMIT_EXPLORATORY_UNTRUSTED_TRAINING_REPLAY') {
    return phaseB?.gate?.status || phaseB?.status || 'STOP_SIGNAL_INSTABILITY';
  }
  return phaseC.status;
}

async function runExploration({ loadWindow } = {}) {
  const inheritance = validateFrozenInheritance();
  if (!inheritance.pass) {
    const error = new Error('Frozen parent inheritance contract drifted');
    error.code = 'FROZEN_INHERITANCE_DRIFT';
    throw error;
  }

  const loader = loadWindow || ((request) => historicalCandleStore.getWindow(
    request,
    { storeDir: CACHE_STORE_DIR },
  ));
  const loaded = await loader({
    symbol: parent.SYMBOL,
    timeframe: parent.TIMEFRAME,
    from: parent.DATA_FROM,
    to: parent.PRE_HOLDOUT_TO,
  });
  const rawCandles = Array.isArray(loaded?.candles) ? loaded.candles : [];
  parent.assertNoOutcomeFields(rawCandles, 'rawInput');
  const rows = rawCandles.map(parent.projectInputCandle);
  parent.assertRowsInsideHalfOpenRange(
    rows,
    parent.DATA_FROM,
    parent.PRE_HOLDOUT_TO,
  );

  const inputAudit = parent.auditRows(rows, loaded?.coverage);
  const phaseA = parent.evaluatePhaseA(inputAudit, PHASE_A_GATES);
  parent.assertNoOutcomeFields(phaseA, 'phaseA');

  let phaseB = { status: 'NOT_RUN', reason: 'phase_a_failed' };
  let phaseC = {
    status: 'NOT_RUN',
    reason: 'phase_a_or_phase_b_failed',
    evidenceLabel: 'EXPLORATORY_UNTRUSTED',
  };
  if (phaseA.status === 'PASS_DATA_CONTRACT') {
    phaseB = parent.runSignalFunnel(rows);
    parent.assertNoOutcomeFields(phaseB, 'phaseB');
    if (phaseB.gate.status === 'PERMIT_EXPLORATORY_UNTRUSTED_TRAINING_REPLAY') {
      phaseC = parent.runTrainingReplay(rows, phaseB.baseline.events);
    }
  }

  const phaseCAllowed = phaseA.status === 'PASS_DATA_CONTRACT'
    && phaseB?.gate?.status === 'PERMIT_EXPLORATORY_UNTRUSTED_TRAINING_REPLAY';
  const manifestPath = historicalCandleStore.getManifestPath(
    parent.SYMBOL,
    parent.TIMEFRAME,
    CACHE_STORE_DIR,
  );
  const implementationIdentity = {
    adapterScriptPath: __filename,
    adapterScriptSha256: fileSha256(__filename),
    adapterTestPath: TEST_PATH,
    adapterTestSha256: fileSha256(TEST_PATH),
    inheritedParentScriptPath: require.resolve(
      './explore-eurusd-h1-volatility-compression-breakout-continuation',
    ),
    inheritedParentScriptSha256: fileSha256(require.resolve(
      './explore-eurusd-h1-volatility-compression-breakout-continuation',
    )),
  };
  const dataIdentity = {
    manifestPath,
    manifestSha256: fileSha256(manifestPath),
    seriesSha256: parent.stableSeriesHash(rows),
  };
  dataIdentity.combinedInputHash = sha256(Buffer.from(JSON.stringify({
    researchId: RESEARCH_ID,
    frozenContract: FROZEN_CONTRACT,
    dataIdentity,
    implementationIdentity,
  })));

  return {
    schemaVersion: 1,
    researchId: RESEARCH_ID,
    parentResearchId: PARENT_RESEARCH_ID,
    generatedAt: new Date().toISOString(),
    purpose:
      'Outcome-blind calendar-feasibility correction of the frozen EURUSD H1 compression-breakout exploration',
    finalStatus: resolveFinalStatus(phaseA, phaseB, phaseC),
    permissions: {
      exploratoryOnly: true,
      parentOutcomeOpenedBeforeV2Freeze: false,
      phaseBAllowed: phaseA.status === 'PASS_DATA_CONTRACT',
      phaseCAllowed,
      outcomeFieldsRead: phaseCAllowed,
      sealedBoundaryRead: false,
      strategyLogicCreated: false,
      registryDefaultRuntimeChanged: false,
      paperLiveBlocked: true,
    },
    frozenContract: FROZEN_CONTRACT,
    inheritanceAudit: inheritance,
    dataIdentity: {
      ...dataIdentity,
      inputAudit,
    },
    implementationIdentity,
    phaseA,
    phaseB,
    phaseC,
  };
}

async function main() {
  if (process.argv.length > 2) {
    throw new Error('This frozen research runner accepts no CLI overrides');
  }
  const report = await runExploration();
  const written = parent.writeOnceReport(OUTPUT_PATH, report);
  process.stdout.write(`${JSON.stringify({
    researchId: report.researchId,
    finalStatus: report.finalStatus,
    phaseA: report.phaseA.status,
    phaseB: report.phaseB?.gate?.status || report.phaseB.status,
    phaseC: report.phaseC.status,
    acceptedCandidateIds: report.phaseC.acceptedCandidateIds || [],
    outputPath: written.outputPath,
    outputSha256: written.sha256,
  }, null, 2)}\n`);
}

if (require.main === module) {
  main().catch((error) => {
    process.stderr.write(`${error.stack || error.message}\n`);
    process.exitCode = 1;
  });
}

module.exports = {
  FROZEN_CONTRACT,
  OUTPUT_PATH,
  PARENT_RESEARCH_ID,
  PHASE_A_GATES,
  RESEARCH_ID,
  resolveFinalStatus,
  runExploration,
  validateFrozenInheritance,
};
