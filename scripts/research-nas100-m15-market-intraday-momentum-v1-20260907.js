'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const historicalCandleStore = require('../src/services/historicalCandleStore');
const us30Base = require('./research-us30-m5-market-intraday-momentum-v1-20260907');
const nasGapBase = require('./research-nas100-m15-opening-gap-overreaction-reversal-v1-20260907');
const eurFix = require('./research-eurusd-m15-fixing-clock-w-pattern-v1-20260907');

const RESEARCH_ID = 'NAS100_M15_MARKET_INTRADAY_MOMENTUM_V1_20260907';
const PROJECT_ROOT = path.resolve(__dirname, '..');
const STORE_DIR = path.join(PROJECT_ROOT, 'data', 'trading', 'historical_candles');
const OUTPUT_PATH = path.join(
  PROJECT_ROOT,
  'reports',
  'nas100-m15-market-intraday-momentum-v1-20260907-preholdout.json',
);
const TEST_PATH = path.join(
  PROJECT_ROOT,
  'tests',
  'research-nas100-m15-market-intraday-momentum-v1-20260907.test.js',
);
const SYMBOL = 'NAS100';
const TIMEFRAME = '15m';
const INPUT_FROM = '2023-07-10T00:00:00.000Z';
const PRE_HOLDOUT_TO = '2026-04-01T00:00:00.000Z';
const WINDOWS = Object.freeze([
  Object.freeze({ id: 'wf-1', from: INPUT_FROM, to: '2024-06-01T00:00:00.000Z' }),
  Object.freeze({ id: 'wf-2', from: '2024-06-01T00:00:00.000Z', to: '2025-05-01T00:00:00.000Z' }),
  Object.freeze({ id: 'wf-3', from: '2025-05-01T00:00:00.000Z', to: PRE_HOLDOUT_TO }),
]);
const SIGNAL_PARAMETERS = Object.freeze({
  previousCashCloseBarMinuteEt: 15 * 60 + 45,
  signalCutBarMinuteEt: 9 * 60 + 45,
  entryMinuteEt: 15 * 60 + 30,
  exitMinuteEt: 16 * 60,
  priorAtrPeriod: 14,
  stopAtr: 1,
  maximumStopDistancePoints: 52.5,
});
const SIGNAL_NEIGHBORS = Object.freeze([
  Object.freeze({ id: 'first_15_minutes', ...SIGNAL_PARAMETERS, signalCutBarMinuteEt: 9 * 60 + 30 }),
  Object.freeze({ id: 'first_45_minutes', ...SIGNAL_PARAMETERS, signalCutBarMinuteEt: 10 * 60 }),
]);
const EXECUTION_NEIGHBORS = Object.freeze([
  Object.freeze({ id: 'last_half_hour_minus_15m', ...SIGNAL_PARAMETERS, entryMinuteEt: 15 * 60 + 15, exitMinuteEt: 15 * 60 + 45 }),
  Object.freeze({ id: 'last_half_hour_plus_15m', ...SIGNAL_PARAMETERS, entryMinuteEt: 15 * 60 + 45, exitMinuteEt: 16 * 60 + 15 }),
]);
const COSTS = us30Base.COSTS;
const ACCOUNT_RISK = us30Base.ACCOUNT_RISK;
const PHASE_A_GATES = nasGapBase.PHASE_A_GATES;
const PHASE_B_GATES = nasGapBase.PHASE_B_GATES;

const SOURCE_EVIDENCE = Object.freeze({
  paper: 'Gao, Han, Li and Zhou (2018), Market Intraday Momentum, Journal of Financial Economics 129(2), 394-414',
  doi: 'https://doi.org/10.1016/j.jfineco.2018.05.009',
  broaderPaper: 'Baltussen, Da and Lammers (2021), Hedging Demand and Market Intraday Momentum, Journal of Financial Economics 142(1), 377-403',
  broaderDoi: 'https://doi.org/10.1016/j.jfineco.2021.04.029',
  sourceFinding:
    'the previous-close-to-end-of-first-half-hour return predicts the final half-hour return across US equity index exposures',
  localOutcomeUsedToChooseRules: false,
});

const FROZEN_CONTRACT = Object.freeze({
  researchId: RESEARCH_ID,
  parentFailureFamily: 'US30_M5_MARKET_INTRADAY_MOMENTUM_V1_20260907_PHASE_B_STOP',
  materiallyNewInformation:
    'independent NAS100 series with 33 pre-holdout months and more than 500 theoretical trading days, while preserving the published first-to-last-half-hour rule',
  hypothesis:
    'the NAS100 return from the previous cash close through 10:00 ET predicts the 15:30-16:00 ET return through late hedging and rebalancing demand',
  nullAlternative:
    'the early direction has no relation or reverses in the last half-hour after actual spread and slippage',
  input: Object.freeze({
    symbol: SYMBOL,
    timeframe: TIMEFRAME,
    halfOpen: Object.freeze({ from: INPUT_FROM, to: PRE_HOLDOUT_TO }),
    reserved: Object.freeze({
      from: PRE_HOLDOUT_TO,
      to: '2026-07-21T00:00:00.000Z',
      status: 'NOT_REQUESTED_NOT_READ',
    }),
    exactBarMs: 15 * 60 * 1000,
    forwardFill: false,
    resampling: false,
  }),
  timeContract: Object.freeze({
    cacheLabelInterpretation: 'Europe/Athens broker wall clock encoded with Z',
    destinationTimeZone: 'America/New_York',
    provenanceStatus: 'needs-review_missing_raw_broker_epoch_lineage',
  }),
  sourceEvidence: SOURCE_EVIDENCE,
  signalParameters: SIGNAL_PARAMETERS,
  signalNeighbors: SIGNAL_NEIGHBORS,
  executionNeighbors: EXECUTION_NEIGHBORS,
  costs: COSTS,
  accountRisk: ACCOUNT_RISK,
  phaseAGates: PHASE_A_GATES,
  phaseBGates: PHASE_B_GATES,
  outcomeGates: nasGapBase.FROZEN_CONTRACT.outcomeGates,
  candidateBudget: 1,
  exitVariantBudget: 1,
  controls: Object.freeze([
    'FIXED_LONG_SAME_EVENTS',
    'FIXED_SHORT_SAME_EVENTS',
    'REVERSED_PUBLISHED_DIRECTION_SAME_EVENTS',
  ]),
  cumulativeFamilyTrialDebt: 2,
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
  return sha256(Buffer.from(rows.map((row) => JSON.stringify([
    row.time,
    row.open,
    row.high,
    row.low,
    row.close,
    row.spread,
  ])).join('\n'), 'utf8'));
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
  const priorAtr = eurFix.buildPriorWilderAtr(rows, parameters.priorAtrPeriod);
  const byDate = new Map();
  rows.forEach((row, index) => {
    const et = us30Base.brokerLabelToEtParts(row.time);
    if (!et) return;
    if (!byDate.has(et.date)) byDate.set(et.date, new Map());
    byDate.get(et.date).set(et.minuteOfDay, index);
  });
  const dates = [...byDate.keys()].sort();
  const events = [];
  let previousCashClose = null;

  for (const etDate of dates) {
    const current = byDate.get(etDate);
    const signalCutIndex = current.get(parameters.signalCutBarMinuteEt);
    const entryIndex = current.get(parameters.entryMinuteEt);
    const exitIndex = current.get(parameters.exitMinuteEt);
    if (
      previousCashClose
      && [signalCutIndex, entryIndex, exitIndex].every(Number.isInteger)
      && exactSequence(rows, entryIndex, exitIndex)
    ) {
      const signalPrice = rows[signalCutIndex].close;
      const signalMove = signalPrice - previousCashClose.price;
      const window = windowForTime(rows[entryIndex].time);
      const atr = Number(priorAtr[entryIndex]);
      if (
        window
        && Date.parse(rows[exitIndex].time) < Date.parse(window.to)
        && Number.isFinite(signalMove)
        && signalMove !== 0
        && atr > 0
      ) {
        const riskDistance = Math.min(atr * parameters.stopAtr, parameters.maximumStopDistancePoints);
        const direction = signalMove > 0 ? 'LONG' : 'SHORT';
        const riskRatio = us30Base.minimumLotRiskRatio(riskDistance);
        events.push({
          eventId: `${etDate}|${rows[entryIndex].time}|${direction}`,
          normalizedIdentity: `${etDate}|${direction}`,
          candidateTime: rows[entryIndex].time,
          exitDecisionTime: rows[exitIndex].time,
          cacheLabelMonth: rows[entryIndex].time.slice(0, 7),
          etDate,
          legId: 'LAST_HALF_HOUR',
          direction,
          entryIndex,
          exitIndex,
          signalMove,
          previousCashCloseTime: previousCashClose.time,
          riskAtr: atr,
          riskDistance,
          minimumLotRiskRatio: riskRatio,
          riskGeometryPassed: riskRatio <= ACCOUNT_RISK.maximumPlannedToRequestedRiskRatio,
          windowId: window.id,
        });
      }
    }
    const closeBarIndex = current.get(parameters.previousCashCloseBarMinuteEt);
    if (Number.isInteger(closeBarIndex)) {
      previousCashClose = {
        time: rows[closeBarIndex].time,
        price: rows[closeBarIndex].close,
      };
    }
  }
  return events;
}

function replay(rows, events, cost, directionPolicy = 'PAPER') {
  const trades = events.map((event) => {
    let direction = event.direction;
    if (directionPolicy === 'LONG') direction = 'LONG';
    if (directionPolicy === 'SHORT') direction = 'SHORT';
    if (directionPolicy === 'REVERSED') direction = event.direction === 'LONG' ? 'SHORT' : 'LONG';
    return {
      ...us30Base.simulateEvent(rows, event, cost, direction),
      etDate: event.etDate,
    };
  });
  return {
    aggregate: require('./research-us30-m5-adjacent-half-hour-liquidity-reversal-v1-20260907').performance(trades),
    windows: Object.fromEntries(WINDOWS.map((window) => [
      window.id,
      require('./research-us30-m5-adjacent-half-hour-liquidity-reversal-v1-20260907').performance(
        trades.filter((trade) => trade.windowId === window.id),
      ),
    ])),
  };
}

function evaluateOutcomeGate(baseline, stress, neighbors, controls) {
  const gates = nasGapBase.FROZEN_CONTRACT.outcomeGates;
  const windowChecks = WINDOWS.map((window) => {
    const base = baseline.windows[window.id];
    const stressed = stress.windows[window.id];
    return {
      id: window.id,
      minimumTrades: base.trades >= gates.minimumTradesPerWindow,
      baselineProfitFactor: Number(base.profitFactor) >= gates.minimumProfitFactorPerWindow,
      stressProfitFactor: Number(stressed.profitFactor) >= gates.minimumStressProfitFactorPerWindow,
      positiveBaseline: base.netR > 0,
      positiveStress: stressed.netR > 0,
      topFiveRemovedPositive: base.topFivePercentWinnerRemovedNetR > 0,
      topFiveWinningDaysRemovedPositive: base.dailyClusters.topFivePercentWinningDaysRemovedNetR > 0,
      monthConcentration: base.maximumPositiveMonthContributionShare <= gates.maximumPositiveMonthContributionShare,
      dayConcentration: base.dailyClusters.maximumPositiveDayContributionShare <= gates.maximumPositiveDayContributionShare,
    };
  });
  const strongestControlPf = Math.max(0, ...controls.map((row) => Number(row.baseline.aggregate.profitFactor) || 0));
  const checks = {
    minimumTrades: baseline.aggregate.trades >= gates.minimumTrades,
    everyWindow: windowChecks.every((row) => Object.entries(row).filter(([key]) => key !== 'id').every(([, value]) => value)),
    exactStressSignalSet: baseline.aggregate.trades === stress.aggregate.trades,
    neighbors: neighbors.every((neighbor) => (
      Number(neighbor.baseline.aggregate.profitFactor) >= gates.minimumNeighborAggregateProfitFactor
      && WINDOWS.every((window) => neighbor.baseline.windows[window.id].netR > 0)
    )),
    controlLead: Number(baseline.aggregate.profitFactor) >= strongestControlPf + gates.minimumProfitFactorLeadOverStrongestControl,
  };
  return { pass: Object.values(checks).every(Boolean), checks, windowChecks, strongestControlProfitFactor: strongestControlPf };
}

async function runResearch({ loadWindow } = {}) {
  const loader = loadWindow || ((request) => historicalCandleStore.getWindow(request, { storeDir: STORE_DIR }));
  const loaded = await loader({ symbol: SYMBOL, timeframe: TIMEFRAME, from: INPUT_FROM, to: PRE_HOLDOUT_TO });
  const rows = (loaded?.candles || []).map(us30Base.projectCandle);
  const audit = nasGapBase.auditRows(rows, loaded?.coverage);
  const phaseA = nasGapBase.evaluatePhaseA(audit);
  let phaseB = { status: 'NOT_RUN_PHASE_A_FAILED' };
  let outcome = { status: 'NOT_RUN_PHASE_A_OR_B_FAILED' };
  if (phaseA.status === 'PASS_DATA_CONTRACT') {
    const events = generateEvents(rows, SIGNAL_PARAMETERS);
    const signalNeighborRows = SIGNAL_NEIGHBORS.map((neighbor) => ({ id: neighbor.id, events: generateEvents(rows, neighbor) }));
    phaseB = nasGapBase.evaluatePhaseB(events, signalNeighborRows);
    if (phaseB.status === 'PERMIT_EXPLORATORY_OUTCOME_REPLAY') {
      const baseline = replay(rows, events, COSTS.baseline);
      const stress = replay(rows, events, COSTS.stress);
      const signalNeighbors = signalNeighborRows.map((neighbor) => ({
        id: neighbor.id,
        baseline: replay(rows, neighbor.events, COSTS.baseline),
        stress: replay(rows, neighbor.events, COSTS.stress),
      }));
      const executionNeighbors = EXECUTION_NEIGHBORS.map((neighbor) => {
        const neighborEvents = generateEvents(rows, neighbor);
        return {
          id: neighbor.id,
          baseline: replay(rows, neighborEvents, COSTS.baseline),
          stress: replay(rows, neighborEvents, COSTS.stress),
        };
      });
      const controls = [
        { id: 'FIXED_LONG_SAME_EVENTS', policy: 'LONG' },
        { id: 'FIXED_SHORT_SAME_EVENTS', policy: 'SHORT' },
        { id: 'REVERSED_PUBLISHED_DIRECTION_SAME_EVENTS', policy: 'REVERSED' },
      ].map((control) => ({
        id: control.id,
        baseline: replay(rows, events, COSTS.baseline, control.policy),
        stress: replay(rows, events, COSTS.stress, control.policy),
      }));
      const neighbors = [...signalNeighbors, ...executionNeighbors];
      const gate = evaluateOutcomeGate(baseline, stress, neighbors, controls);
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
  evaluateOutcomeGate,
  generateEvents,
  replay,
  runResearch,
  writeOnce,
};
