'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const historicalCandleStore = require('../src/services/historicalCandleStore');
const intradayBase = require('./research-us30-m5-market-intraday-momentum-v1-20260907');
const halfHourBase = require('./research-us30-m5-adjacent-half-hour-liquidity-reversal-v1-20260907');
const eurFix = require('./research-eurusd-m15-fixing-clock-w-pattern-v1-20260907');

const RESEARCH_ID = 'NAS100_M15_OPENING_GAP_OVERREACTION_REVERSAL_V1_20260907';
const PROJECT_ROOT = path.resolve(__dirname, '..');
const STORE_DIR = path.join(PROJECT_ROOT, 'data', 'trading', 'historical_candles');
const OUTPUT_PATH = path.join(
  PROJECT_ROOT,
  'reports',
  'nas100-m15-opening-gap-overreaction-reversal-v1-20260907-preholdout.json',
);
const TEST_PATH = path.join(
  PROJECT_ROOT,
  'tests',
  'research-nas100-m15-opening-gap-overreaction-reversal-v1-20260907.test.js',
);

const SYMBOL = 'NAS100';
const TIMEFRAME = '15m';
const EXACT_BAR_MS = 15 * 60 * 1000;
const INPUT_FROM = '2023-07-10T00:00:00.000Z';
const PRE_HOLDOUT_TO = '2026-04-01T00:00:00.000Z';
const RESERVED_FROM = PRE_HOLDOUT_TO;
const RESERVED_TO = '2026-07-21T00:00:00.000Z';
const WINDOWS = Object.freeze([
  Object.freeze({ id: 'wf-1', from: INPUT_FROM, to: '2024-06-01T00:00:00.000Z' }),
  Object.freeze({ id: 'wf-2', from: '2024-06-01T00:00:00.000Z', to: '2025-05-01T00:00:00.000Z' }),
  Object.freeze({ id: 'wf-3', from: '2025-05-01T00:00:00.000Z', to: PRE_HOLDOUT_TO }),
]);
const SIGNAL_PARAMETERS = Object.freeze({
  minimumAbsoluteOpeningGapFraction: 0.001,
  previousCashCloseBarMinuteEt: 15 * 60 + 45,
  cashOpenMinuteEt: 9 * 60 + 30,
  entryMinuteEt: 9 * 60 + 45,
  exitMinuteEt: 10 * 60 + 30,
  priorAtrPeriod: 14,
  stopAtr: 1,
  maximumStopDistancePoints: 52.5,
});
const SIGNAL_NEIGHBORS = Object.freeze([
  Object.freeze({ id: 'gap_threshold_0_08pct', ...SIGNAL_PARAMETERS, minimumAbsoluteOpeningGapFraction: 0.0008 }),
  Object.freeze({ id: 'gap_threshold_0_12pct', ...SIGNAL_PARAMETERS, minimumAbsoluteOpeningGapFraction: 0.0012 }),
]);
const EXECUTION_NEIGHBORS = Object.freeze([
  Object.freeze({ id: 'exit_10_15_et', ...SIGNAL_PARAMETERS, exitMinuteEt: 10 * 60 + 15 }),
  Object.freeze({ id: 'exit_10_45_et', ...SIGNAL_PARAMETERS, exitMinuteEt: 10 * 60 + 45 }),
]);
const COSTS = intradayBase.COSTS;
const ACCOUNT_RISK = intradayBase.ACCOUNT_RISK;
const PHASE_A_GATES = Object.freeze({
  minimumRows: 60000,
  minimumObservedMonths: 32,
  minimumExactTransitionRate: 0.98,
  minimumSpreadUsableRate: 0.985,
  maximumStructuralErrors: 0,
});
const PHASE_B_GATES = Object.freeze({
  minimumIndependentEvents: 500,
  minimumEventsPerWindow: 100,
  minimumEventMonths: 30,
  maximumSingleMonthShare: 0.06,
  minimumNeighborCountRatio: 0.9,
  maximumNeighborCountRatio: 1.1,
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
  minimumNeighborAggregateProfitFactor: 1.3,
  requireNeighborEveryWindowPositive: true,
  minimumProfitFactorLeadOverStrongestControl: 0.15,
});

const SOURCE_EVIDENCE = Object.freeze({
  paper: 'Grant, Wolf and Yu (2005), Intraday price reversals in the US stock index futures market: A 15-year study, Journal of Banking & Finance 29(5)',
  doi: 'https://doi.org/10.1016/j.jbankfin.2004.04.006',
  sourceFinding:
    'US stock-index futures reverse after large opening changes; the paper evaluates 0.10%, 0.20% and 0.30% opening-gap filters and reports 0.20% in the main tables',
  executionTranslation:
    'the paper finds about ten minutes of initial continuation; the frozen CFD rule waits one complete M15 bar and enters at 09:45 ET',
  localOutcomeUsedToChooseRules: false,
});

const FROZEN_CONTRACT = Object.freeze({
  researchId: RESEARCH_ID,
  parentFailureFamilies: Object.freeze([
    'NAS100_OPENING_RANGE_MOMENTUM',
    'US30_ADJACENT_HALF_HOUR_REVERSAL',
  ]),
  materiallyNewInformation:
    'externally defined overnight opening-gap overreaction followed by a delayed first-hour reversal on a longer NAS100 M15 history',
  hypothesis:
    'after an absolute NAS100 cash-opening gap of at least 0.10%, initial price continuation gives way to an opposite-direction move after the first fifteen minutes',
  nullAlternative:
    'the opening gap continues or has no relation to the 09:45-10:30 return after actual spread and slippage',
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
  signalParameters: SIGNAL_PARAMETERS,
  signalNeighbors: SIGNAL_NEIGHBORS,
  executionNeighbors: EXECUTION_NEIGHBORS,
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
    'OPENING_GAP_CONTINUATION_SAME_EVENTS',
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

function strictIso(value) {
  return typeof value === 'string'
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)
    && Number.isSafeInteger(Date.parse(value))
    && new Date(Date.parse(value)).toISOString() === value;
}

function auditRows(rows = [], coverage = {}) {
  let invalidTime = 0;
  let duplicate = 0;
  let outOfOrder = 0;
  let offGrid = 0;
  let invalidNumber = 0;
  let invalidGeometry = 0;
  let outsideFrozenRange = 0;
  let spreadUsable = 0;
  let exactTransitions = 0;
  const seen = new Set();
  const months = new Set();
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    const epoch = Date.parse(row.time);
    if (Number.isFinite(epoch) && (epoch < Date.parse(INPUT_FROM) || epoch >= Date.parse(PRE_HOLDOUT_TO))) outsideFrozenRange += 1;
    if (!strictIso(row.time)) invalidTime += 1;
    if (seen.has(row.time)) duplicate += 1;
    seen.add(row.time);
    if (strictIso(row.time)) months.add(row.time.slice(0, 7));
    if (![row.open, row.high, row.low, row.close, row.spread].every(Number.isFinite)) invalidNumber += 1;
    if (
      Number.isFinite(row.high)
      && Number.isFinite(row.low)
      && Number.isFinite(row.open)
      && Number.isFinite(row.close)
      && (row.high < row.low || row.open > row.high || row.open < row.low || row.close > row.high || row.close < row.low)
    ) invalidGeometry += 1;
    if (Number.isFinite(row.spread) && row.spread > 0) spreadUsable += 1;
    if (Number.isFinite(epoch) && epoch % EXACT_BAR_MS !== 0) offGrid += 1;
    if (index > 0) {
      const previous = Date.parse(rows[index - 1].time);
      if (epoch <= previous) outOfOrder += 1;
      if (epoch - previous === EXACT_BAR_MS) exactTransitions += 1;
    }
  }
  return {
    rowCount: rows.length,
    observedMonths: months.size,
    invalidTime,
    duplicate,
    outOfOrder,
    offGrid,
    invalidNumber,
    invalidGeometry,
    outsideFrozenRange,
    spreadUsableRate: round(spreadUsable / Math.max(1, rows.length)),
    exactTransitionRate: round(exactTransitions / Math.max(1, rows.length - 1)),
    coverageStatus: coverage?.status || null,
    coverageComplete: coverage?.complete === true,
    coveredRanges: coverage?.coveredRanges || [],
    failedRanges: coverage?.failedRanges || [],
    finality: coverage?.finality || null,
  };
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

function generateEvents(rows, parameters = SIGNAL_PARAMETERS) {
  const priorAtr = eurFix.buildPriorWilderAtr(rows, parameters.priorAtrPeriod);
  const byDate = new Map();
  rows.forEach((row, index) => {
    const et = intradayBase.brokerLabelToEtParts(row.time);
    if (!et) return;
    if (!byDate.has(et.date)) byDate.set(et.date, new Map());
    byDate.get(et.date).set(et.minuteOfDay, index);
  });
  const dates = [...byDate.keys()].sort();
  const events = [];
  let previousCashClose = null;

  for (const etDate of dates) {
    const current = byDate.get(etDate);
    const cashOpenIndex = current.get(parameters.cashOpenMinuteEt);
    const entryIndex = current.get(parameters.entryMinuteEt);
    const exitIndex = current.get(parameters.exitMinuteEt);
    if (
      previousCashClose
      && [cashOpenIndex, entryIndex, exitIndex].every(Number.isInteger)
      && exactSequence(rows, cashOpenIndex, exitIndex)
    ) {
      const cashOpen = rows[cashOpenIndex].open;
      const gapFraction = (cashOpen - previousCashClose.price) / previousCashClose.price;
      const window = windowForTime(rows[entryIndex].time);
      const atr = Number(priorAtr[entryIndex]);
      if (
        window
        && Date.parse(rows[exitIndex].time) < Date.parse(window.to)
        && Number.isFinite(gapFraction)
        && Math.abs(gapFraction) >= parameters.minimumAbsoluteOpeningGapFraction
        && atr > 0
      ) {
        const riskDistance = Math.min(atr * parameters.stopAtr, parameters.maximumStopDistancePoints);
        const direction = gapFraction > 0 ? 'SHORT' : 'LONG';
        const riskRatio = intradayBase.minimumLotRiskRatio(riskDistance);
        events.push({
          eventId: `${etDate}|${rows[entryIndex].time}|${direction}`,
          normalizedIdentity: `${etDate}|${direction}`,
          candidateTime: rows[entryIndex].time,
          exitDecisionTime: rows[exitIndex].time,
          cacheLabelMonth: rows[entryIndex].time.slice(0, 7),
          etDate,
          legId: 'OPENING_GAP_REVERSAL',
          direction,
          entryIndex,
          exitIndex,
          previousCashCloseTime: previousCashClose.time,
          openingGapFraction: gapFraction,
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

function countBy(events, field) {
  return events.reduce((result, event) => {
    const key = event[field];
    result[key] = (result[key] || 0) + 1;
    return result;
  }, {});
}

function distribution(events) {
  const byMonth = countBy(events, 'cacheLabelMonth');
  const maximumMonth = Math.max(0, ...Object.values(byMonth));
  const withinRisk = events.filter((event) => event.riskGeometryPassed).length;
  return {
    events: events.length,
    byWindow: countBy(events, 'windowId'),
    byDirection: countBy(events, 'direction'),
    byMonth,
    eventMonths: Object.keys(byMonth).length,
    maximumSingleMonthShare: round(maximumMonth / Math.max(1, events.length)),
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
    minimumIndependentEvents: summary.events >= PHASE_B_GATES.minimumIndependentEvents,
    minimumEventsPerWindow: WINDOWS.every((window) => (
      Number(summary.byWindow[window.id] || 0) >= PHASE_B_GATES.minimumEventsPerWindow
    )),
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
    if (directionPolicy === 'CONTINUATION') direction = event.direction === 'LONG' ? 'SHORT' : 'LONG';
    return {
      ...intradayBase.simulateEvent(rows, event, cost, direction),
      etDate: event.etDate,
    };
  });
  return {
    aggregate: halfHourBase.performance(trades),
    windows: Object.fromEntries(WINDOWS.map((window) => [
      window.id,
      halfHourBase.performance(trades.filter((trade) => trade.windowId === window.id)),
    ])),
  };
}

function evaluateOutcomeGate(baseline, stress, neighbors, controls) {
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
    neighbors: neighbors.every((neighbor) => (
      Number(neighbor.baseline.aggregate.profitFactor) >= OUTCOME_GATES.minimumNeighborAggregateProfitFactor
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
  const audit = auditRows(rows, loaded?.coverage);
  const phaseA = evaluatePhaseA(audit);
  let phaseB = { status: 'NOT_RUN_PHASE_A_FAILED' };
  let outcome = { status: 'NOT_RUN_PHASE_A_OR_B_FAILED' };

  if (phaseA.status === 'PASS_DATA_CONTRACT') {
    const events = generateEvents(rows, SIGNAL_PARAMETERS);
    const signalNeighborRows = SIGNAL_NEIGHBORS.map((neighbor) => ({
      id: neighbor.id,
      events: generateEvents(rows, neighbor),
    }));
    phaseB = evaluatePhaseB(events, signalNeighborRows);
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
        { id: 'OPENING_GAP_CONTINUATION_SAME_EVENTS', policy: 'CONTINUATION' },
      ].map((control) => ({
        id: control.id,
        baseline: replay(rows, events, COSTS.baseline, control.policy),
        stress: replay(rows, events, COSTS.stress, control.policy),
      }));
      const neighbors = [...signalNeighbors, ...executionNeighbors];
      const gate = evaluateOutcomeGate(baseline, stress, neighbors, controls);
      outcome = {
        status: gate.pass
          ? 'DISCOVERY_POSITIVE_NEEDS_TIME_LINEAGE_BEFORE_RESERVED_HOLDOUT'
          : 'STOP_EXPLORATORY_NO_CANDIDATE',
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
  EXECUTION_NEIGHBORS,
  FROZEN_CONTRACT,
  OUTPUT_PATH,
  PHASE_A_GATES,
  PHASE_B_GATES,
  SIGNAL_NEIGHBORS,
  SIGNAL_PARAMETERS,
  auditRows,
  distribution,
  evaluateOutcomeGate,
  evaluatePhaseA,
  evaluatePhaseB,
  generateEvents,
  replay,
  runResearch,
  writeOnce,
};
