'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const historicalCandleStore = require('../src/services/historicalCandleStore');
const executionBase = require('./research-us30-m5-market-intraday-momentum-v1-20260907');
const nasBase = require('./research-nas100-m15-opening-gap-overreaction-reversal-v1-20260907');
const atrBase = require('./research-eurusd-m15-fixing-clock-w-pattern-v1-20260907');
const clienteleBase = require('./research-nas100-m15-overnight-intraday-clientele-reversal-v1-20260907');

const RESEARCH_ID = 'NAS100_M15_INTRADAY_COMPONENT_PERSISTENCE_V1_20260907';
const PROJECT_ROOT = path.resolve(__dirname, '..');
const STORE_DIR = path.join(PROJECT_ROOT, 'data', 'trading', 'historical_candles');
const OUTPUT_PATH = path.join(PROJECT_ROOT, 'reports', 'nas100-m15-intraday-component-persistence-v1-20260907-preholdout.json');
const TEST_PATH = path.join(PROJECT_ROOT, 'tests', 'research-nas100-m15-intraday-component-persistence-v1-20260907.test.js');
const SYMBOL = 'NAS100';
const TIMEFRAME = '15m';
const INPUT_FROM = '2023-07-10T00:00:00.000Z';
const PRE_HOLDOUT_TO = '2026-04-01T00:00:00.000Z';
const RESERVED_TO = '2026-07-21T00:00:00.000Z';
const WINDOWS = Object.freeze([
  Object.freeze({ id: 'wf-1', from: INPUT_FROM, to: '2024-06-01T00:00:00.000Z' }),
  Object.freeze({ id: 'wf-2', from: '2024-06-01T00:00:00.000Z', to: '2025-05-01T00:00:00.000Z' }),
  Object.freeze({ id: 'wf-3', from: '2025-05-01T00:00:00.000Z', to: PRE_HOLDOUT_TO }),
]);
const SIGNAL_PARAMETERS = Object.freeze({
  priorCashOpenBarMinuteEt: 9 * 60 + 30,
  priorOpenSignalField: 'open',
  priorCashCloseBarMinuteEt: 15 * 60 + 45,
  entryMinuteEt: 9 * 60 + 30,
  exitMinuteEt: 16 * 60,
  priorAtrPeriod: 14,
  stopAtr: 1,
  maximumStopDistancePoints: 52.5,
});
const SIGNAL_NEIGHBORS = Object.freeze([
  Object.freeze({ id: 'prior_open_confirmation_15m', ...SIGNAL_PARAMETERS, priorOpenSignalField: 'close' }),
  Object.freeze({ id: 'prior_close_minus_15m', ...SIGNAL_PARAMETERS, priorCashCloseBarMinuteEt: 15 * 60 + 30 }),
]);
const EXECUTION_NEIGHBORS = Object.freeze([
  Object.freeze({ id: 'entry_plus_15m', ...SIGNAL_PARAMETERS, entryMinuteEt: 9 * 60 + 45 }),
  Object.freeze({ id: 'exit_minus_15m', ...SIGNAL_PARAMETERS, exitMinuteEt: 15 * 60 + 45 }),
]);

const FROZEN_CONTRACT = Object.freeze({
  researchId: RESEARCH_ID,
  parentFailureFamily: 'NAS100_INTRADAY_ANOMALY_TRIAL_LEDGER_20260907',
  materiallyNewInformation: 'the source separately reports within-intraday persistence, distinct from the stopped cross-period reversal and opening/closing segment rules',
  hypothesis: 'the previous NAS100 cash-session direction persists during the next cash session through recurring intraday investor clientele demand',
  nullAlternative: 'the previous cash-session direction has no relation or reverses during the next cash session after actual costs and stops',
  input: Object.freeze({
    symbol: SYMBOL,
    timeframe: TIMEFRAME,
    halfOpen: Object.freeze({ from: INPUT_FROM, to: PRE_HOLDOUT_TO }),
    reserved: Object.freeze({ from: PRE_HOLDOUT_TO, to: RESERVED_TO, status: 'NOT_REQUESTED_NOT_READ' }),
    exactBarMs: 15 * 60 * 1000,
    forwardFill: false,
    resampling: false,
  }),
  timeContract: clienteleBase.FROZEN_CONTRACT.timeContract,
  sourceEvidence: Object.freeze({
    ...clienteleBase.FROZEN_CONTRACT.sourceEvidence,
    localTranslation: 'single-index CFD previous full cash-session direction traded in the same direction over the next full cash session',
    localOutcomeUsedToChooseRules: false,
  }),
  signalParameters: SIGNAL_PARAMETERS,
  signalNeighbors: SIGNAL_NEIGHBORS,
  executionNeighbors: EXECUTION_NEIGHBORS,
  costs: executionBase.COSTS,
  accountRisk: executionBase.ACCOUNT_RISK,
  phaseAGates: nasBase.PHASE_A_GATES,
  phaseBGates: nasBase.PHASE_B_GATES,
  outcomeGates: nasBase.FROZEN_CONTRACT.outcomeGates,
  candidateBudget: 1,
  exitVariantBudget: 1,
  cumulativeFamilyTrialDebt: 5,
  controls: Object.freeze(['FIXED_LONG_SAME_EVENTS', 'FIXED_SHORT_SAME_EVENTS', 'PRIOR_INTRADAY_REVERSAL_SAME_EVENTS']),
  implementationPermission: 'research_script_only_no_symbolcustom_no_registry_no_defaults',
  paperLiveTrading: 'PROHIBITED',
});

function sha256(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function fileSha256(filePath) {
  return fs.existsSync(filePath) ? sha256(fs.readFileSync(filePath)) : null;
}

function projectedSeriesSha256(rows) {
  return sha256(Buffer.from(rows.map((row) => JSON.stringify([row.time, row.open, row.high, row.low, row.close, row.spread])).join('\n'), 'utf8'));
}

function exactSequence(rows, fromIndex, toIndexInclusive) {
  const step = 15 * 60 * 1000;
  for (let index = fromIndex + 1; index <= toIndexInclusive; index += 1) {
    if (Date.parse(rows[index].time) - Date.parse(rows[index - 1].time) !== step) return false;
  }
  return true;
}

function windowForTime(time) {
  const epoch = Date.parse(time);
  return WINDOWS.find((window) => epoch >= Date.parse(window.from) && epoch < Date.parse(window.to)) || null;
}

function generateEvents(rows, parameters = SIGNAL_PARAMETERS) {
  const priorAtr = atrBase.buildPriorWilderAtr(rows, parameters.priorAtrPeriod);
  const byDate = new Map();
  rows.forEach((row, index) => {
    const et = executionBase.brokerLabelToEtParts(row.time);
    if (!et) return;
    if (!byDate.has(et.date)) byDate.set(et.date, new Map());
    byDate.get(et.date).set(et.minuteOfDay, index);
  });
  const events = [];
  let priorIntraday = null;
  for (const etDate of [...byDate.keys()].sort()) {
    const current = byDate.get(etDate);
    const entryIndex = current.get(parameters.entryMinuteEt);
    const exitIndex = current.get(parameters.exitMinuteEt);
    if (priorIntraday && [entryIndex, exitIndex].every(Number.isInteger) && exactSequence(rows, entryIndex, exitIndex)) {
      const window = windowForTime(rows[entryIndex].time);
      const atr = Number(priorAtr[entryIndex]);
      if (window && Date.parse(rows[exitIndex].time) < Date.parse(window.to) && atr > 0 && priorIntraday.move !== 0) {
        const riskDistance = Math.min(atr * parameters.stopAtr, parameters.maximumStopDistancePoints);
        const direction = priorIntraday.move > 0 ? 'LONG' : 'SHORT';
        const riskRatio = executionBase.minimumLotRiskRatio(riskDistance);
        events.push({
          eventId: `${etDate}|${rows[entryIndex].time}|${direction}`,
          normalizedIdentity: `${etDate}|${direction}`,
          candidateTime: rows[entryIndex].time,
          exitDecisionTime: rows[exitIndex].time,
          cacheLabelMonth: rows[entryIndex].time.slice(0, 7),
          etDate,
          legId: 'FULL_CASH_SESSION',
          direction,
          entryIndex,
          exitIndex,
          priorIntradayMove: priorIntraday.move,
          priorSignalDate: priorIntraday.etDate,
          riskAtr: atr,
          riskDistance,
          minimumLotRiskRatio: riskRatio,
          riskGeometryPassed: riskRatio <= executionBase.ACCOUNT_RISK.maximumPlannedToRequestedRiskRatio,
          windowId: window.id,
        });
      }
    }
    const openIndex = current.get(parameters.priorCashOpenBarMinuteEt);
    const closeIndex = current.get(parameters.priorCashCloseBarMinuteEt);
    if ([openIndex, closeIndex].every(Number.isInteger)) {
      const openPrice = Number(rows[openIndex][parameters.priorOpenSignalField]);
      const closePrice = Number(rows[closeIndex].close);
      priorIntraday = Number.isFinite(openPrice) && Number.isFinite(closePrice)
        ? { etDate, move: closePrice - openPrice }
        : null;
    }
  }
  return events;
}

async function runResearch({ loadWindow } = {}) {
  const loader = loadWindow || ((request) => historicalCandleStore.getWindow(request, { storeDir: STORE_DIR }));
  const loaded = await loader({ symbol: SYMBOL, timeframe: TIMEFRAME, from: INPUT_FROM, to: PRE_HOLDOUT_TO });
  const rows = (loaded?.candles || []).map(executionBase.projectCandle);
  const audit = nasBase.auditRows(rows, loaded?.coverage);
  const phaseA = nasBase.evaluatePhaseA(audit);
  let phaseB = { status: 'NOT_RUN_PHASE_A_FAILED' };
  let outcome = { status: 'NOT_RUN_PHASE_A_OR_B_FAILED' };
  if (phaseA.status === 'PASS_DATA_CONTRACT') {
    const events = generateEvents(rows);
    const signalNeighborRows = SIGNAL_NEIGHBORS.map((neighbor) => ({ id: neighbor.id, events: generateEvents(rows, neighbor) }));
    phaseB = nasBase.evaluatePhaseB(events, signalNeighborRows);
    if (phaseB.status === 'PERMIT_EXPLORATORY_OUTCOME_REPLAY') {
      const baseline = clienteleBase.replay(rows, events, executionBase.COSTS.baseline);
      const stress = clienteleBase.replay(rows, events, executionBase.COSTS.stress);
      const signalNeighbors = signalNeighborRows.map((neighbor) => ({
        id: neighbor.id,
        baseline: clienteleBase.replay(rows, neighbor.events, executionBase.COSTS.baseline),
        stress: clienteleBase.replay(rows, neighbor.events, executionBase.COSTS.stress),
      }));
      const executionNeighbors = EXECUTION_NEIGHBORS.map((neighbor) => {
        const neighborEvents = generateEvents(rows, neighbor);
        return {
          id: neighbor.id,
          baseline: clienteleBase.replay(rows, neighborEvents, executionBase.COSTS.baseline),
          stress: clienteleBase.replay(rows, neighborEvents, executionBase.COSTS.stress),
        };
      });
      const controls = [
        { id: 'FIXED_LONG_SAME_EVENTS', policy: 'LONG' },
        { id: 'FIXED_SHORT_SAME_EVENTS', policy: 'SHORT' },
        { id: 'PRIOR_INTRADAY_REVERSAL_SAME_EVENTS', policy: 'REVERSED' },
      ].map((control) => ({
        id: control.id,
        baseline: clienteleBase.replay(rows, events, executionBase.COSTS.baseline, control.policy),
        stress: clienteleBase.replay(rows, events, executionBase.COSTS.stress, control.policy),
      }));
      const neighbors = [...signalNeighbors, ...executionNeighbors];
      const gate = clienteleBase.evaluateOutcomeGate(baseline, stress, neighbors, controls);
      outcome = {
        status: gate.pass ? 'DISCOVERY_POSITIVE_NEEDS_TIME_LINEAGE_BEFORE_RESERVED_HOLDOUT' : 'STOP_EXPLORATORY_NO_CANDIDATE',
        evidenceCeiling: 'E2_DISCOVERY_ONLY',
        baseline,
        stress,
        signalNeighbors,
        executionNeighbors,
        controls,
        gate,
        reservedHoldoutOpened: false,
      };
    }
  }
  const manifestPath = historicalCandleStore.getManifestPath(SYMBOL, TIMEFRAME, STORE_DIR);
  const identities = {
    manifestPath,
    manifestSha256: fileSha256(manifestPath),
    seriesSha256: projectedSeriesSha256(rows),
    scriptPath: __filename,
    scriptSha256: fileSha256(__filename),
    testPath: TEST_PATH,
    testSha256: fileSha256(TEST_PATH),
  };
  identities.combinedSha256 = sha256(Buffer.from(JSON.stringify({ researchId: RESEARCH_ID, frozenContract: FROZEN_CONTRACT, identities }), 'utf8'));
  return {
    schemaVersion: 1,
    researchId: RESEARCH_ID,
    generatedAt: new Date().toISOString(),
    finalStatus: phaseA.status !== 'PASS_DATA_CONTRACT' ? phaseA.status : phaseB.status !== 'PERMIT_EXPLORATORY_OUTCOME_REPLAY' ? phaseB.status : outcome.status,
    permissions: {
      researchOnly: true,
      sourceStrategyCreated: false,
      registryOrDefaultsChanged: false,
      databaseTouched: false,
      paperLiveTouched: false,
      tradingAction: false,
      reservedHoldoutRequestedOrRead: false,
    },
    frozenContract: FROZEN_CONTRACT,
    identities,
    dataAudit: audit,
    phaseA,
    phaseB,
    outcome,
  };
}

function writeOnce(report, outputPath = OUTPUT_PATH) {
  const bytes = Buffer.from(`${JSON.stringify(report, null, 2)}\n`, 'utf8');
  let descriptor;
  try {
    descriptor = fs.openSync(outputPath, 'wx');
    fs.writeFileSync(descriptor, bytes);
  } catch (error) {
    if (error.code === 'EEXIST') {
      const collision = new Error(`Write-once report already exists: ${outputPath}`);
      collision.code = 'WRITE_ONCE_REPORT_EXISTS';
      throw collision;
    }
    throw error;
  } finally {
    if (descriptor != null) fs.closeSync(descriptor);
  }
  return { outputPath, sha256: sha256(bytes) };
}

async function main() {
  if (process.argv.length > 2) throw new Error('Frozen research runner accepts no CLI overrides');
  const report = await runResearch();
  const receipt = writeOnce(report);
  process.stdout.write(`${JSON.stringify({
    researchId: report.researchId,
    finalStatus: report.finalStatus,
    phaseA: report.phaseA.status,
    phaseB: report.phaseB.status,
    outcome: report.outcome.status,
    aggregate: report.outcome.baseline?.aggregate || null,
    output: receipt,
  }, null, 2)}\n`);
}

if (require.main === module) {
  main().catch((error) => {
    process.stderr.write(`${error.stack || error.message}\n`);
    process.exitCode = 1;
  });
}

module.exports = {
  EXECUTION_NEIGHBORS,
  FROZEN_CONTRACT,
  OUTPUT_PATH,
  SIGNAL_NEIGHBORS,
  SIGNAL_PARAMETERS,
  generateEvents,
  runResearch,
  writeOnce,
};
