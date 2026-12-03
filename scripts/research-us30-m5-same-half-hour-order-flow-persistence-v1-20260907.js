'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const historicalCandleStore = require('../src/services/historicalCandleStore');
const intradayBase = require('./research-us30-m5-market-intraday-momentum-v1-20260907');
const halfHourBase = require('./research-us30-m5-adjacent-half-hour-liquidity-reversal-v1-20260907');

const RESEARCH_ID = 'US30_M5_SAME_HALF_HOUR_ORDER_FLOW_PERSISTENCE_V1_20260907';
const PROJECT_ROOT = path.resolve(__dirname, '..');
const STORE_DIR = path.join(PROJECT_ROOT, 'data', 'trading', 'historical_candles');
const OUTPUT_PATH = path.join(
  PROJECT_ROOT,
  'reports',
  'us30-m5-same-half-hour-order-flow-persistence-v1-20260907-preholdout.json',
);
const TEST_PATH = path.join(
  PROJECT_ROOT,
  'tests',
  'research-us30-m5-same-half-hour-order-flow-persistence-v1-20260907.test.js',
);

const SYMBOL = 'US30';
const TIMEFRAME = '5m';
const EXACT_BAR_MS = 5 * 60 * 1000;
const INPUT_FROM = '2024-07-10T00:00:00.000Z';
const PRE_HOLDOUT_TO = '2026-07-10T00:00:00.000Z';
const RESERVED_FROM = PRE_HOLDOUT_TO;
const RESERVED_TO = '2026-09-03T00:00:00.000Z';
const WINDOWS = halfHourBase.WINDOWS;
const LEGS = halfHourBase.LEGS;

const SIGNAL_PARAMETERS = Object.freeze({
  lookbackTradingDays: 40,
  holdingMinutes: 30,
  priorAtrPeriod: 14,
  stopAtr: 1,
  maximumStopDistancePoints: 52.5,
  clockShiftMinutes: 0,
});
const SIGNAL_NEIGHBORS = Object.freeze([
  Object.freeze({ id: 'grid_minus_5m', ...SIGNAL_PARAMETERS, clockShiftMinutes: -5 }),
  Object.freeze({ id: 'grid_plus_5m', ...SIGNAL_PARAMETERS, clockShiftMinutes: 5 }),
  Object.freeze({ id: 'lookback_35_days', ...SIGNAL_PARAMETERS, lookbackTradingDays: 35 }),
  Object.freeze({ id: 'lookback_45_days', ...SIGNAL_PARAMETERS, lookbackTradingDays: 45 }),
]);
const COSTS = halfHourBase.COSTS;
const ACCOUNT_RISK = halfHourBase.ACCOUNT_RISK;
const PHASE_A_GATES = halfHourBase.PHASE_A_GATES;
const PHASE_B_GATES = Object.freeze({
  minimumNonOverlappingEvents: 500,
  minimumEventsPerWindow: 100,
  minimumEventsPerLeg: 400,
  minimumDistinctTradingDays: 450,
  minimumEventMonths: 22,
  maximumSingleMonthShare: 0.07,
  minimumNeighborCountRatio: 0.95,
  maximumNeighborCountRatio: 1.05,
  minimumNeighborNormalizedJaccard: 0.9,
});
const OUTCOME_GATES = halfHourBase.OUTCOME_GATES;

const SOURCE_EVIDENCE = Object.freeze({
  paper: 'Heston, Korajczyk and Sadka (2010), Intraday Patterns in the Cross-section of Stock Returns, Journal of Finance 65(4)',
  doi: 'https://doi.org/10.1111/j.1540-6261.2010.01573.x',
  sourceFinding:
    'returns continue at the same half-hour intervals across trading days, at exact daily multiples, for at least forty trading days',
  translationCaveat:
    'the paper studies cross-sectional stocks; this frozen rule tests whether the recurring-order-flow direction is also visible in one index CFD time series',
  localOutcomeUsedToChooseRules: false,
});

const FROZEN_CONTRACT = Object.freeze({
  researchId: RESEARCH_ID,
  parentFailureFamily: 'none_new_same_clock_recurring_order_flow_family',
  materiallyNewInformation:
    'forty-day same-clock recurring order-flow direction, distinct from adjacent-half-hour reversal and same-day opening-to-close momentum',
  hypothesis:
    'institutional execution schedules create a persistent direction in each US cash-session half-hour that can be estimated only from the preceding forty trading days of that same slot',
  nullAlternative:
    'the prior forty same-slot returns do not predict the current same-slot return after directional spread and slippage',
  input: Object.freeze({
    symbol: SYMBOL,
    timeframe: TIMEFRAME,
    halfOpen: Object.freeze({ from: INPUT_FROM, to: PRE_HOLDOUT_TO }),
    reserved: Object.freeze({ from: RESERVED_FROM, to: RESERVED_TO, status: 'NOT_REQUESTED_NOT_READ' }),
    exactBarMs: EXACT_BAR_MS,
    forwardFill: false,
    resampling: false,
  }),
  timeContract: Object.freeze({
    cacheLabelInterpretation: 'Europe/Athens broker wall clock encoded with Z',
    destinationTimeZone: 'America/New_York',
    provenanceStatus: 'needs-review_missing_raw_broker_epoch_lineage',
  }),
  sourceEvidence: SOURCE_EVIDENCE,
  legs: LEGS,
  signalParameters: SIGNAL_PARAMETERS,
  signalNeighbors: SIGNAL_NEIGHBORS,
  costs: COSTS,
  accountRisk: ACCOUNT_RISK,
  phaseAGates: PHASE_A_GATES,
  phaseBGates: PHASE_B_GATES,
  outcomeGates: OUTCOME_GATES,
  candidateBudget: 1,
  exitVariantBudget: 1,
  controls: Object.freeze([
    'FIXED_LONG_SAME_EVENTS',
    'FIXED_SHORT_SAME_EVENTS',
    'REVERSED_RECURRENCE_SAME_EVENTS',
  ]),
  cumulativeFamilyTrialDebt: 1,
  implementationPermission: 'research_script_only_no_symbolcustom_no_registry_no_defaults',
  paperLiveTrading: 'PROHIBITED',
});

function round(value, digits = 6) {
  const number = Number(value);
  return Number.isFinite(number) ? Number(number.toFixed(digits)) : null;
}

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
  for (let index = fromIndex + 1; index <= toIndexInclusive; index += 1) {
    if (Date.parse(rows[index].time) - Date.parse(rows[index - 1].time) !== EXACT_BAR_MS) return false;
  }
  return true;
}

function windowForTime(time) {
  const epoch = Date.parse(time);
  return WINDOWS.find((window) => epoch >= Date.parse(window.from) && epoch < Date.parse(window.to)) || null;
}

function slotReturn(rows, minuteIndex, startMinute) {
  const startIndex = minuteIndex.get(startMinute);
  const finalIndex = minuteIndex.get(startMinute + 25);
  if (![startIndex, finalIndex].every(Number.isInteger)) return null;
  if (!exactSequence(rows, startIndex, finalIndex)) return null;
  const value = rows[finalIndex].close - rows[startIndex].open;
  return Number.isFinite(value) ? value : null;
}

function generateEvents(rows, parameters = SIGNAL_PARAMETERS) {
  const priorAtr = intradayBase.buildPriorWilderAtr(rows, parameters.priorAtrPeriod);
  const minuteIndexByDate = new Map();
  rows.forEach((row, index) => {
    const et = intradayBase.brokerLabelToEtParts(row.time);
    if (!et) return;
    if (!minuteIndexByDate.has(et.date)) minuteIndexByDate.set(et.date, new Map());
    minuteIndexByDate.get(et.date).set(et.minuteOfDay, index);
  });
  const dates = [...minuteIndexByDate.keys()].sort();
  const events = [];
  for (let dateIndex = parameters.lookbackTradingDays; dateIndex < dates.length; dateIndex += 1) {
    const etDate = dates[dateIndex];
    const current = minuteIndexByDate.get(etDate);
    LEGS.forEach((leg) => {
      const entryMinute = leg.slotStartMinuteEt + parameters.clockShiftMinutes;
      const exitMinute = entryMinute + parameters.holdingMinutes;
      const entryIndex = current.get(entryMinute);
      const exitIndex = current.get(exitMinute);
      if (![entryIndex, exitIndex].every(Number.isInteger) || !exactSequence(rows, entryIndex, exitIndex)) return;
      const window = windowForTime(rows[entryIndex].time);
      if (!window || Date.parse(rows[exitIndex].time) >= Date.parse(window.to)) return;

      const history = [];
      for (let offset = parameters.lookbackTradingDays; offset >= 1; offset -= 1) {
        const priorDate = dates[dateIndex - offset];
        const priorReturn = slotReturn(rows, minuteIndexByDate.get(priorDate), entryMinute);
        if (!Number.isFinite(priorReturn)) return;
        history.push(priorReturn);
      }
      if (history.length !== parameters.lookbackTradingDays) return;
      const meanSameSlotMove = history.reduce((sum, value) => sum + value, 0) / history.length;
      const atr = Number(priorAtr[entryIndex]);
      if (!Number.isFinite(meanSameSlotMove) || meanSameSlotMove === 0 || !(atr > 0)) return;
      const riskDistance = Math.min(
        atr * parameters.stopAtr,
        parameters.maximumStopDistancePoints,
      );
      if (!(riskDistance > 0)) return;
      const direction = meanSameSlotMove > 0 ? 'LONG' : 'SHORT';
      const riskRatio = intradayBase.minimumLotRiskRatio(riskDistance);
      events.push({
        eventId: `${etDate}|${leg.id}|${rows[entryIndex].time}|${direction}`,
        normalizedIdentity: `${etDate}|${leg.id}|${direction}`,
        canonicalSlotIdentity: `${etDate}|${leg.id}`,
        candidateTime: rows[entryIndex].time,
        exitDecisionTime: rows[exitIndex].time,
        cacheLabelMonth: rows[entryIndex].time.slice(0, 7),
        etDate,
        legId: leg.id,
        direction,
        entryIndex,
        exitIndex,
        meanSameSlotMove,
        lookbackTradingDays: parameters.lookbackTradingDays,
        riskAtr: atr,
        riskDistance,
        minimumLotRiskRatio: riskRatio,
        riskGeometryPassed: riskRatio <= ACCOUNT_RISK.maximumPlannedToRequestedRiskRatio,
        windowId: window.id,
      });
    });
  }
  return events.sort((left, right) => Date.parse(left.candidateTime) - Date.parse(right.candidateTime));
}

function normalizedJaccard(left, right) {
  const a = new Set(left.map((event) => event.normalizedIdentity));
  const b = new Set(right.map((event) => event.normalizedIdentity));
  const intersection = [...a].filter((value) => b.has(value)).length;
  const union = new Set([...a, ...b]).size;
  return union > 0 ? intersection / union : 0;
}

function evaluatePhaseB(events, neighborRows) {
  const summary = halfHourBase.distribution(events);
  const distributionChecks = {
    minimumNonOverlappingEvents: summary.events >= PHASE_B_GATES.minimumNonOverlappingEvents,
    minimumEventsPerWindow: WINDOWS.every((window) => (
      Number(summary.byWindow[window.id] || 0) >= PHASE_B_GATES.minimumEventsPerWindow
    )),
    minimumEventsPerLeg: LEGS.every((leg) => (
      Number(summary.byLeg[leg.id] || 0) >= PHASE_B_GATES.minimumEventsPerLeg
    )),
    minimumDistinctTradingDays: summary.distinctTradingDays >= PHASE_B_GATES.minimumDistinctTradingDays,
    minimumEventMonths: summary.eventMonths >= PHASE_B_GATES.minimumEventMonths,
    maximumSingleMonthShare: summary.maximumSingleMonthShare <= PHASE_B_GATES.maximumSingleMonthShare,
    riskGeometry: summary.riskGeometry.share >= ACCOUNT_RISK.minimumEventsWithinRiskGeometryShare,
  };
  const neighborChecks = neighborRows.map((row) => {
    const countRatio = row.events.length / Math.max(1, events.length);
    const jaccard = normalizedJaccard(events, row.events);
    return {
      id: row.id,
      eventCount: row.events.length,
      countRatio: round(countRatio),
      normalizedJaccard: round(jaccard),
      pass: countRatio >= PHASE_B_GATES.minimumNeighborCountRatio
        && countRatio <= PHASE_B_GATES.maximumNeighborCountRatio
        && jaccard >= PHASE_B_GATES.minimumNeighborNormalizedJaccard,
    };
  });
  const pass = Object.values(distributionChecks).every(Boolean)
    && neighborChecks.every((check) => check.pass);
  return {
    status: pass ? 'PERMIT_EXPLORATORY_OUTCOME_REPLAY' : 'STOP_SIGNAL_INSTABILITY_OR_RISK_GEOMETRY',
    summary,
    distributionChecks,
    neighborChecks,
  };
}

function replay(rows, events, cost, directionPolicy = 'PAPER') {
  const trades = events.map((event) => {
    let direction = event.direction;
    if (directionPolicy === 'LONG') direction = 'LONG';
    if (directionPolicy === 'SHORT') direction = 'SHORT';
    if (directionPolicy === 'REVERSED') direction = event.direction === 'LONG' ? 'SHORT' : 'LONG';
    return halfHourBase.simulateEvent(rows, event, cost, direction);
  });
  return {
    aggregate: halfHourBase.performance(trades),
    windows: Object.fromEntries(WINDOWS.map((window) => [
      window.id,
      halfHourBase.performance(trades.filter((trade) => trade.windowId === window.id)),
    ])),
    legs: Object.fromEntries(LEGS.map((leg) => [
      leg.id,
      halfHourBase.performance(trades.filter((trade) => trade.legId === leg.id)),
    ])),
  };
}

async function runResearch({ loadWindow } = {}) {
  const loader = loadWindow || ((request) => historicalCandleStore.getWindow(
    request,
    { storeDir: STORE_DIR },
  ));
  const loaded = await loader({
    symbol: SYMBOL,
    timeframe: TIMEFRAME,
    from: INPUT_FROM,
    to: PRE_HOLDOUT_TO,
  });
  const rows = (loaded?.candles || []).map(intradayBase.projectCandle);
  const audit = intradayBase.auditRows(rows, loaded?.coverage);
  const phaseA = halfHourBase.evaluatePhaseA(audit);
  let phaseB = { status: 'NOT_RUN_PHASE_A_FAILED' };
  let outcome = { status: 'NOT_RUN_PHASE_A_OR_B_FAILED' };

  if (phaseA.status === 'PASS_DATA_CONTRACT') {
    const events = generateEvents(rows, SIGNAL_PARAMETERS);
    const neighborRows = SIGNAL_NEIGHBORS.map((neighbor) => ({
      id: neighbor.id,
      events: generateEvents(rows, neighbor),
    }));
    phaseB = evaluatePhaseB(events, neighborRows);
    if (phaseB.status === 'PERMIT_EXPLORATORY_OUTCOME_REPLAY') {
      const baseline = replay(rows, events, COSTS.baseline);
      const stress = replay(rows, events, COSTS.stress);
      const signalNeighbors = neighborRows.map((neighbor) => ({
        id: neighbor.id,
        baseline: replay(rows, neighbor.events, COSTS.baseline),
        stress: replay(rows, neighbor.events, COSTS.stress),
      }));
      const controls = [
        { id: 'FIXED_LONG_SAME_EVENTS', policy: 'LONG' },
        { id: 'FIXED_SHORT_SAME_EVENTS', policy: 'SHORT' },
        { id: 'REVERSED_RECURRENCE_SAME_EVENTS', policy: 'REVERSED' },
      ].map((control) => ({
        id: control.id,
        baseline: replay(rows, events, COSTS.baseline, control.policy),
        stress: replay(rows, events, COSTS.stress, control.policy),
      }));
      const gate = halfHourBase.evaluateOutcomeGate(baseline, stress, signalNeighbors, controls);
      outcome = {
        status: gate.pass
          ? 'DISCOVERY_POSITIVE_NEEDS_TIME_LINEAGE_BEFORE_RESERVED_HOLDOUT'
          : 'STOP_EXPLORATORY_NO_CANDIDATE',
        evidenceCeiling: 'E2_DISCOVERY_ONLY',
        baseline,
        stress,
        signalNeighbors,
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
  identities.combinedSha256 = sha256(Buffer.from(JSON.stringify({
    researchId: RESEARCH_ID,
    frozenContract: FROZEN_CONTRACT,
    identities,
  }), 'utf8'));

  return {
    schemaVersion: 1,
    researchId: RESEARCH_ID,
    generatedAt: new Date().toISOString(),
    finalStatus: phaseA.status !== 'PASS_DATA_CONTRACT'
      ? phaseA.status
      : phaseB.status !== 'PERMIT_EXPLORATORY_OUTCOME_REPLAY'
        ? phaseB.status
        : outcome.status,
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
  FROZEN_CONTRACT,
  OUTPUT_PATH,
  PHASE_B_GATES,
  SIGNAL_NEIGHBORS,
  SIGNAL_PARAMETERS,
  evaluatePhaseB,
  generateEvents,
  normalizedJaccard,
  replay,
  runResearch,
  slotReturn,
  writeOnce,
};
