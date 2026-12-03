'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const historicalCandleStore = require('../src/services/historicalCandleStore');
const intradayBase = require('./research-us30-m5-market-intraday-momentum-v1-20260907');

const RESEARCH_ID = 'US30_M5_ADJACENT_HALF_HOUR_LIQUIDITY_REVERSAL_V1_20260907';
const PROJECT_ROOT = path.resolve(__dirname, '..');
const STORE_DIR = path.join(PROJECT_ROOT, 'data', 'trading', 'historical_candles');
const OUTPUT_PATH = path.join(
  PROJECT_ROOT,
  'reports',
  'us30-m5-adjacent-half-hour-liquidity-reversal-v1-20260907-preholdout.json',
);
const TEST_PATH = path.join(
  PROJECT_ROOT,
  'tests',
  'research-us30-m5-adjacent-half-hour-liquidity-reversal-v1-20260907.test.js',
);

const SYMBOL = 'US30';
const TIMEFRAME = '5m';
const EXACT_BAR_MS = 5 * 60 * 1000;
const INPUT_FROM = '2024-07-10T00:00:00.000Z';
const PRE_HOLDOUT_TO = '2026-07-10T00:00:00.000Z';
const RESERVED_FROM = PRE_HOLDOUT_TO;
const RESERVED_TO = '2026-09-03T00:00:00.000Z';

const WINDOWS = Object.freeze([
  Object.freeze({ id: 'wf-1', from: INPUT_FROM, to: '2025-03-10T00:00:00.000Z' }),
  Object.freeze({ id: 'wf-2', from: '2025-03-10T00:00:00.000Z', to: '2025-11-10T00:00:00.000Z' }),
  Object.freeze({ id: 'wf-3', from: '2025-11-10T00:00:00.000Z', to: PRE_HOLDOUT_TO }),
]);

const SLOT_START_MINUTES_ET = Object.freeze(Array.from(
  { length: 12 },
  (_, index) => 10 * 60 + index * 30,
));
const LEGS = Object.freeze(SLOT_START_MINUTES_ET.map((minute) => Object.freeze({
  id: `ET_${String(Math.floor(minute / 60)).padStart(2, '0')}_${String(minute % 60).padStart(2, '0')}`,
  slotStartMinuteEt: minute,
})));
const SIGNAL_PARAMETERS = Object.freeze({
  priorReturnMinutes: 30,
  holdingMinutes: 30,
  priorAtrPeriod: 14,
  stopAtr: 1,
  maximumStopDistancePoints: 52.5,
  clockShiftMinutes: 0,
});
const TIMING_NEIGHBORS = Object.freeze([
  Object.freeze({ id: 'grid_minus_5m', ...SIGNAL_PARAMETERS, clockShiftMinutes: -5 }),
  Object.freeze({ id: 'grid_plus_5m', ...SIGNAL_PARAMETERS, clockShiftMinutes: 5 }),
]);
const COSTS = intradayBase.COSTS;
const ACCOUNT_RISK = intradayBase.ACCOUNT_RISK;
const PHASE_A_GATES = Object.freeze({
  minimumRows: 135000,
  minimumObservedMonths: 24,
  minimumExactTransitionRate: 0.99,
  minimumSpreadUsableRate: 0.985,
  maximumStructuralErrors: 0,
});
const PHASE_B_GATES = Object.freeze({
  minimumNonOverlappingEvents: 500,
  minimumEventsPerWindow: 100,
  minimumEventsPerLeg: 400,
  minimumDistinctTradingDays: 400,
  minimumEventMonths: 24,
  maximumSingleMonthShare: 0.06,
  minimumNeighborCountRatio: 0.95,
  maximumNeighborCountRatio: 1.05,
  minimumNeighborNormalizedJaccard: 0.9,
});
const OUTCOME_GATES = Object.freeze({
  minimumTrades: 500,
  minimumTradesPerWindow: 100,
  minimumProfitFactorPerWindow: 1.5,
  minimumStressProfitFactorPerWindow: 1.3,
  requirePositiveEveryWindow: true,
  requireTopFivePercentWinnerRemovedPositive: true,
  requireTopFivePercentWinningDaysRemovedPositive: true,
  maximumPositiveMonthContributionShare: 0.35,
  maximumPositiveDayContributionShare: 0.05,
  minimumTimingNeighborAggregateProfitFactor: 1.3,
  requireTimingNeighborEveryWindowPositive: true,
  minimumProfitFactorLeadOverStrongestControl: 0.15,
});

const SOURCE_EVIDENCE = Object.freeze({
  paper: 'Heston, Korajczyk and Sadka (2010), Intraday Patterns in the Cross-section of Stock Returns, Journal of Finance 65(4)',
  doi: 'https://doi.org/10.1111/j.1540-6261.2010.01573.x',
  sourceFinding:
    'short-term return reversal is associated with temporary liquidity imbalances lasting less than one hour and bid-ask bounce',
  translationCaveat:
    'the paper studies the cross-section of stocks; this is a preregistered index-CFD time-series replication attempt, not a claimed direct replication',
  localOutcomeUsedToChooseRules: false,
});

const FROZEN_CONTRACT = Object.freeze({
  researchId: RESEARCH_ID,
  parentFailureFamily: 'none_new_adjacent_interval_liquidity_reversal_family',
  materiallyNewInformation:
    'adjacent non-overlapping half-hour liquidity reversal inside the US cash session, distinct from opening-to-close momentum, fixing clocks, opening range and probability buckets',
  hypothesis:
    'a completed US cash-session half-hour move partly reverses during the next half-hour because temporary liquidity imbalances decay within one hour',
  nullAlternative:
    'the next half-hour is unrelated or continues the completed half-hour after actual directional spread and slippage',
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
  timingNeighbors: TIMING_NEIGHBORS,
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
    'CONTINUATION_SAME_EVENTS',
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

function windowForTime(time) {
  const epoch = Date.parse(time);
  return WINDOWS.find((window) => epoch >= Date.parse(window.from) && epoch < Date.parse(window.to)) || null;
}

function exactSequence(rows, fromIndex, toIndexInclusive) {
  for (let index = fromIndex + 1; index <= toIndexInclusive; index += 1) {
    if (Date.parse(rows[index].time) - Date.parse(rows[index - 1].time) !== EXACT_BAR_MS) return false;
  }
  return true;
}

function evaluatePhaseA(audit) {
  const structuralErrors = audit.invalidTime
    + audit.duplicate
    + audit.outOfOrder
    + audit.offGrid
    + audit.invalidNumber
    + audit.invalidGeometry
    + Number(audit.outsideFrozenRange || 0);
  const checks = {
    minimumRows: audit.rowCount >= PHASE_A_GATES.minimumRows,
    minimumObservedMonths: audit.observedMonths >= PHASE_A_GATES.minimumObservedMonths,
    minimumExactTransitionRate: audit.exactTransitionRate >= PHASE_A_GATES.minimumExactTransitionRate,
    minimumSpreadUsableRate: audit.spreadUsableRate >= PHASE_A_GATES.minimumSpreadUsableRate,
    maximumStructuralErrors: structuralErrors <= PHASE_A_GATES.maximumStructuralErrors,
  };
  return {
    status: Object.values(checks).every(Boolean) ? 'PASS_DATA_CONTRACT' : 'STOP_DATA_CONTRACT',
    checks,
    structuralErrors,
  };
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

  const events = [];
  for (const [etDate, minuteIndex] of minuteIndexByDate.entries()) {
    LEGS.forEach((leg) => {
      const entryMinute = leg.slotStartMinuteEt + parameters.clockShiftMinutes;
      const priorStartMinute = entryMinute - parameters.priorReturnMinutes;
      const priorEndMinute = entryMinute - 5;
      const exitMinute = entryMinute + parameters.holdingMinutes;
      const priorStartIndex = minuteIndex.get(priorStartMinute);
      const priorEndIndex = minuteIndex.get(priorEndMinute);
      const entryIndex = minuteIndex.get(entryMinute);
      const exitIndex = minuteIndex.get(exitMinute);
      if (![priorStartIndex, priorEndIndex, entryIndex, exitIndex].every(Number.isInteger)) return;
      if (!(priorStartIndex <= priorEndIndex && priorEndIndex < entryIndex && entryIndex < exitIndex)) return;
      if (!exactSequence(rows, priorStartIndex, exitIndex)) return;
      const window = windowForTime(rows[entryIndex].time);
      if (!window || Date.parse(rows[exitIndex].time) >= Date.parse(window.to)) return;

      const priorMove = rows[priorEndIndex].close - rows[priorStartIndex].open;
      const atr = Number(priorAtr[entryIndex]);
      if (!Number.isFinite(priorMove) || priorMove === 0 || !(atr > 0)) return;
      const riskDistance = Math.min(
        atr * parameters.stopAtr,
        parameters.maximumStopDistancePoints,
      );
      if (!(riskDistance > 0)) return;
      const direction = priorMove > 0 ? 'SHORT' : 'LONG';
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
        priorMove,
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

function countBy(events, field) {
  return events.reduce((result, event) => {
    const key = event[field];
    result[key] = (result[key] || 0) + 1;
    return result;
  }, {});
}

function distribution(events) {
  const byMonth = countBy(events, 'cacheLabelMonth');
  const byDay = countBy(events, 'etDate');
  const maximumMonth = Math.max(0, ...Object.values(byMonth));
  const withinRisk = events.filter((event) => event.riskGeometryPassed).length;
  return {
    events: events.length,
    byWindow: countBy(events, 'windowId'),
    byLeg: countBy(events, 'legId'),
    byDirection: countBy(events, 'direction'),
    byMonth,
    distinctTradingDays: Object.keys(byDay).length,
    eventMonths: Object.keys(byMonth).length,
    maximumSingleMonthShare: round(maximumMonth / Math.max(1, events.length)),
    maximumEventsPerDay: Math.max(0, ...Object.values(byDay)),
    riskGeometry: {
      passedEvents: withinRisk,
      share: round(withinRisk / Math.max(1, events.length)),
      maximumRatio: round(Math.max(0, ...events.map((event) => event.minimumLotRiskRatio))),
    },
  };
}

function normalizedJaccard(left, right) {
  const a = new Set(left.map((event) => event.normalizedIdentity));
  const b = new Set(right.map((event) => event.normalizedIdentity));
  const intersection = [...a].filter((value) => b.has(value)).length;
  const union = new Set([...a, ...b]).size;
  return union > 0 ? intersection / union : 0;
}

function evaluatePhaseB(events, neighborRows) {
  const summary = distribution(events);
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

function longestLosingStreak(trades) {
  let current = 0;
  let maximum = 0;
  for (const trade of trades) {
    current = trade.netR < 0 ? current + 1 : 0;
    maximum = Math.max(maximum, current);
  }
  return maximum;
}

function clusteredDayEvidence(trades) {
  const totals = new Map();
  trades.forEach((trade) => totals.set(trade.etDate, (totals.get(trade.etDate) || 0) + trade.netR));
  const values = [...totals.values()];
  const totalNetR = values.reduce((sum, value) => sum + value, 0);
  const positiveDays = values.filter((value) => value > 0).sort((left, right) => right - left);
  const removeCount = Math.ceil(positiveDays.length * 0.05);
  const positiveTotal = positiveDays.reduce((sum, value) => sum + value, 0);
  return {
    tradingDays: values.length,
    netR: round(totalNetR),
    topFivePercentWinningDaysRemovedNetR: round(
      totalNetR - positiveDays.slice(0, removeCount).reduce((sum, value) => sum + value, 0),
    ),
    maximumPositiveDayContributionShare: round(
      Math.max(0, ...positiveDays) / Math.max(Number.EPSILON, positiveTotal),
    ),
  };
}

function performance(trades) {
  return {
    ...intradayBase.performance(trades),
    longestLosingStreak: longestLosingStreak(trades),
    dailyClusters: clusteredDayEvidence(trades),
  };
}

function simulateEvent(rows, event, cost, directionOverride = null) {
  return {
    ...intradayBase.simulateEvent(rows, event, cost, directionOverride),
    etDate: event.etDate,
  };
}

function replay(rows, events, cost, directionPolicy = 'PAPER') {
  const trades = events.map((event) => {
    let direction = event.direction;
    if (directionPolicy === 'LONG') direction = 'LONG';
    if (directionPolicy === 'SHORT') direction = 'SHORT';
    if (directionPolicy === 'CONTINUATION') direction = event.direction === 'LONG' ? 'SHORT' : 'LONG';
    return simulateEvent(rows, event, cost, direction);
  });
  return {
    aggregate: performance(trades),
    windows: Object.fromEntries(WINDOWS.map((window) => [
      window.id,
      performance(trades.filter((trade) => trade.windowId === window.id)),
    ])),
    legs: Object.fromEntries(LEGS.map((leg) => [
      leg.id,
      performance(trades.filter((trade) => trade.legId === leg.id)),
    ])),
  };
}

function evaluateOutcomeGate(baseline, stress, timingNeighbors, controls) {
  const windowChecks = WINDOWS.map((window) => {
    const base = baseline.windows[window.id];
    const stressed = stress.windows[window.id];
    return {
      id: window.id,
      minimumTrades: base.trades >= OUTCOME_GATES.minimumTradesPerWindow,
      baselineProfitFactor: Number(base.profitFactor) >= OUTCOME_GATES.minimumProfitFactorPerWindow,
      stressProfitFactor: Number(stressed.profitFactor) >= OUTCOME_GATES.minimumStressProfitFactorPerWindow,
      positiveBaseline: base.netR > 0,
      positiveStress: stressed.netR > 0,
      topFiveRemovedPositive: base.topFivePercentWinnerRemovedNetR > 0,
      topFiveWinningDaysRemovedPositive: base.dailyClusters.topFivePercentWinningDaysRemovedNetR > 0,
      monthConcentration: base.maximumPositiveMonthContributionShare <= OUTCOME_GATES.maximumPositiveMonthContributionShare,
      dayConcentration: base.dailyClusters.maximumPositiveDayContributionShare <= OUTCOME_GATES.maximumPositiveDayContributionShare,
    };
  });
  const strongestControlPf = Math.max(
    0,
    ...controls.map((control) => Number(control.baseline.aggregate.profitFactor) || 0),
  );
  const checks = {
    minimumTrades: baseline.aggregate.trades >= OUTCOME_GATES.minimumTrades,
    everyWindow: windowChecks.every((row) => (
      Object.entries(row).filter(([key]) => key !== 'id').every(([, value]) => value)
    )),
    exactStressSignalSet: baseline.aggregate.trades === stress.aggregate.trades,
    timingNeighbors: timingNeighbors.every((neighbor) => (
      Number(neighbor.baseline.aggregate.profitFactor) >= OUTCOME_GATES.minimumTimingNeighborAggregateProfitFactor
      && WINDOWS.every((window) => neighbor.baseline.windows[window.id].netR > 0)
    )),
    controlLead: Number(baseline.aggregate.profitFactor)
      >= strongestControlPf + OUTCOME_GATES.minimumProfitFactorLeadOverStrongestControl,
  };
  return {
    pass: Object.values(checks).every(Boolean),
    checks,
    windowChecks,
    strongestControlProfitFactor: round(strongestControlPf),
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
  const phaseA = evaluatePhaseA(audit);
  let phaseB = { status: 'NOT_RUN_PHASE_A_FAILED' };
  let outcome = { status: 'NOT_RUN_PHASE_A_OR_B_FAILED' };

  if (phaseA.status === 'PASS_DATA_CONTRACT') {
    const events = generateEvents(rows, SIGNAL_PARAMETERS);
    const neighborRows = TIMING_NEIGHBORS.map((neighbor) => ({
      id: neighbor.id,
      events: generateEvents(rows, neighbor),
    }));
    phaseB = evaluatePhaseB(events, neighborRows);
    if (phaseB.status === 'PERMIT_EXPLORATORY_OUTCOME_REPLAY') {
      const baseline = replay(rows, events, COSTS.baseline);
      const stress = replay(rows, events, COSTS.stress);
      const timingNeighbors = neighborRows.map((neighbor) => ({
        id: neighbor.id,
        baseline: replay(rows, neighbor.events, COSTS.baseline),
        stress: replay(rows, neighbor.events, COSTS.stress),
      }));
      const controls = [
        { id: 'FIXED_LONG_SAME_EVENTS', policy: 'LONG' },
        { id: 'FIXED_SHORT_SAME_EVENTS', policy: 'SHORT' },
        { id: 'CONTINUATION_SAME_EVENTS', policy: 'CONTINUATION' },
      ].map((control) => ({
        id: control.id,
        baseline: replay(rows, events, COSTS.baseline, control.policy),
        stress: replay(rows, events, COSTS.stress, control.policy),
      }));
      const gate = evaluateOutcomeGate(baseline, stress, timingNeighbors, controls);
      outcome = {
        status: gate.pass
          ? 'DISCOVERY_POSITIVE_NEEDS_TIME_LINEAGE_BEFORE_RESERVED_HOLDOUT'
          : 'STOP_EXPLORATORY_NO_CANDIDATE',
        evidenceCeiling: 'E2_DISCOVERY_ONLY',
        baseline,
        stress,
        timingNeighbors,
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
  ACCOUNT_RISK,
  COSTS,
  FROZEN_CONTRACT,
  LEGS,
  OUTCOME_GATES,
  OUTPUT_PATH,
  PHASE_A_GATES,
  PHASE_B_GATES,
  SIGNAL_PARAMETERS,
  TIMING_NEIGHBORS,
  WINDOWS,
  clusteredDayEvidence,
  distribution,
  evaluateOutcomeGate,
  evaluatePhaseA,
  evaluatePhaseB,
  generateEvents,
  normalizedJaccard,
  performance,
  replay,
  runResearch,
  simulateEvent,
  writeOnce,
};
