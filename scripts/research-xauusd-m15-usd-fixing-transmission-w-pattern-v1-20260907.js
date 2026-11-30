'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const historicalCandleStore = require('../src/services/historicalCandleStore');
const eurFix = require('./research-eurusd-m15-fixing-clock-w-pattern-v1-20260907');
const clockBase = require('./research-us30-m5-market-intraday-momentum-v1-20260907');

const RESEARCH_ID = 'XAUUSD_M15_USD_FIXING_TRANSMISSION_W_PATTERN_V1_20260907';
const PROJECT_ROOT = path.resolve(__dirname, '..');
const STORE_DIR = path.join(PROJECT_ROOT, 'data', 'trading', 'historical_candles');
const OUTPUT_PATH = path.join(
  PROJECT_ROOT,
  'reports',
  'xauusd-m15-usd-fixing-transmission-w-pattern-v1-20260907-preholdout.json',
);
const TEST_PATH = path.join(
  PROJECT_ROOT,
  'tests',
  'research-xauusd-m15-usd-fixing-transmission-w-pattern-v1-20260907.test.js',
);

const SYMBOL = 'XAUUSD';
const TIMEFRAME = '15m';
const EXACT_BAR_MS = 15 * 60 * 1000;
const INPUT_FROM = '2025-07-01T00:00:00.000Z';
const PRE_HOLDOUT_TO = '2026-04-01T00:00:00.000Z';
const RESERVED_FROM = PRE_HOLDOUT_TO;
const RESERVED_TO = '2026-08-03T00:00:00.000Z';
const POINT_SIZE = 0.01;
const CONTRACT_SIZE = 100;
const MINIMUM_LOT = 0.01;
const WINDOWS = eurFix.WINDOWS;
const LEGS = eurFix.LEGS;
const SIGNAL_PARAMETERS = Object.freeze({
  priorAtrPeriod: 14,
  stopAtr: 1.5,
  maximumStopDistancePrice: 5.25,
  boundaryShiftMinutes: 0,
});
const TIMING_NEIGHBORS = eurFix.TIMING_NEIGHBORS;
const COSTS = Object.freeze({
  baseline: Object.freeze({
    id: 'actual_spread_plus_0.02_usd_per_side',
    spreadMultiplier: 1,
    slippagePerSidePrice: 0.02,
  }),
  stress: Object.freeze({
    id: '1.5x_actual_spread_plus_0.04_usd_per_side',
    spreadMultiplier: 1.5,
    slippagePerSidePrice: 0.04,
  }),
});
const ACCOUNT_RISK = Object.freeze({
  initialBalanceUsd: 500,
  requestedRiskFraction: 0.01,
  minimumLot: MINIMUM_LOT,
  contractSize: CONTRACT_SIZE,
  maximumPlannedToRequestedRiskRatio: 1.05,
  minimumEventsWithinRiskGeometryShare: 1,
});
const PHASE_A_GATES = eurFix.PHASE_A_GATES;
const PHASE_B_GATES = eurFix.PHASE_B_GATES;
const OUTCOME_GATES = Object.freeze({
  ...eurFix.OUTCOME_GATES,
  requireTopFivePercentWinningDaysRemovedPositive: true,
  maximumPositiveDayContributionShare: 0.08,
});

const SOURCE_EVIDENCE = Object.freeze({
  paper: 'Krohn, Mueller and Whelan (2024), Foreign Exchange Fixings and Returns around the Clock, Journal of Finance 79(1), 541-578',
  doi: 'https://doi.org/10.1111/jofi.13306',
  workingPaper: 'https://www.bankofcanada.ca/2021/10/staff-working-paper-2021-48/',
  sourceFinding:
    'USD appreciates before Tokyo and ECB fixes and depreciates after Tokyo and London fixes in the published G9 FX sample',
  transmissionHypothesis:
    'if benchmark-fixing USD inventory demand reaches the dollar factor, XAUUSD should move inversely during the same fixed legs',
  translationCaveat:
    'gold is outside the source paper sample; this is a preregistered cross-asset transmission test, not a direct replication',
  localOutcomeUsedToChooseLegs: false,
});

const FROZEN_CONTRACT = Object.freeze({
  researchId: RESEARCH_ID,
  parentFailureFamilies: Object.freeze([
    'XAUUSD_OVERNIGHT_CARRY_AND_PRICE_PATTERN_FAMILIES',
    'XAUUSD_MACRO_SHOCK_AND_COMEX_LEAD_LAG_FAMILIES',
    'EURUSD_USDCHF_FIXING_CLOCK_RISK_GEOMETRY_STOPS',
  ]),
  materiallyNewInformation:
    'externally fixed benchmark-fixing USD inventory clock transmitted inversely into gold, with a broker-feasible capped initial stop fixed before outcomes',
  hypothesis:
    'XAUUSD falls in the published pre-fix USD-appreciation legs and rises in the published post-fix USD-depreciation legs',
  nullAlternative:
    'the FX fixing-clock dollar pattern does not transmit to gold after actual XAUUSD spread, slippage and minimum-lot risk',
  input: Object.freeze({
    symbol: SYMBOL,
    timeframe: TIMEFRAME,
    halfOpen: Object.freeze({ from: INPUT_FROM, to: PRE_HOLDOUT_TO }),
    reserved: Object.freeze({ from: RESERVED_FROM, to: RESERVED_TO, status: 'NOT_REQUESTED_NOT_READ_BY_THIS_IDENTITY' }),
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
    'REVERSED_PAPER_DIRECTION_SAME_EVENTS',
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

function normalizeMinute(value) {
  return ((value % 1440) + 1440) % 1440;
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

function minimumLotRiskRatio(riskDistance) {
  const plannedRiskUsd = riskDistance * CONTRACT_SIZE * MINIMUM_LOT;
  const requestedRiskUsd = ACCOUNT_RISK.initialBalanceUsd * ACCOUNT_RISK.requestedRiskFraction;
  return plannedRiskUsd / requestedRiskUsd;
}

function generateEvents(rows, { boundaryShiftMinutes = 0 } = {}) {
  const priorAtr = eurFix.buildPriorWilderAtr(rows, SIGNAL_PARAMETERS.priorAtrPeriod);
  const events = [];
  for (let index = 0; index < rows.length; index += 1) {
    const et = clockBase.brokerLabelToEtParts(rows[index].time);
    if (!et) continue;
    for (const leg of LEGS) {
      if (et.minuteOfDay !== normalizeMinute(leg.startMinuteEt + boundaryShiftMinutes)) continue;
      const holdBars = leg.durationMinutes / 15;
      const exitIndex = index + holdBars;
      if (!Number.isInteger(holdBars) || exitIndex >= rows.length || !exactSequence(rows, index, exitIndex)) continue;
      const exitEt = clockBase.brokerLabelToEtParts(rows[exitIndex].time);
      const expectedExitMinute = normalizeMinute(
        leg.startMinuteEt + leg.durationMinutes + boundaryShiftMinutes,
      );
      if (!exitEt || exitEt.minuteOfDay !== expectedExitMinute) continue;
      const window = windowForTime(rows[index].time);
      if (!window || Date.parse(rows[exitIndex].time) >= Date.parse(window.to)) continue;
      const atr = Number(priorAtr[index]);
      if (!(atr > 0)) continue;
      const riskDistance = Math.min(
        atr * SIGNAL_PARAMETERS.stopAtr,
        SIGNAL_PARAMETERS.maximumStopDistancePrice,
      );
      const riskRatio = minimumLotRiskRatio(riskDistance);
      events.push({
        eventId: `${leg.id}|${rows[index].time}`,
        normalizedIdentity: `${leg.id}|${et.date}|${leg.direction}`,
        candidateTime: rows[index].time,
        exitDecisionTime: rows[exitIndex].time,
        cacheLabelMonth: rows[index].time.slice(0, 7),
        etDate: et.date,
        legId: leg.id,
        direction: leg.direction,
        entryIndex: index,
        exitIndex,
        riskAtr: atr,
        riskDistance,
        minimumLotRiskRatio: riskRatio,
        riskGeometryPassed: riskRatio <= ACCOUNT_RISK.maximumPlannedToRequestedRiskRatio,
        windowId: window.id,
      });
    }
  }
  return events;
}

function spreadPrice(row) {
  return Number(row.spread) * POINT_SIZE;
}

function simulateEvent(rows, event, cost, directionOverride = null) {
  const direction = directionOverride || event.direction;
  const multiplier = direction === 'LONG' ? 1 : -1;
  const entry = rows[event.entryIndex];
  const scheduledExit = rows[event.exitIndex];
  const rawEntryPrice = entry.open;
  const stopPrice = rawEntryPrice - multiplier * event.riskDistance;
  let rawExitPrice = scheduledExit.open;
  let exitReason = 'SCHEDULED_WINDOW_END';
  let exitIndex = event.exitIndex;
  for (let index = event.entryIndex; index < event.exitIndex; index += 1) {
    const row = rows[index];
    if (direction === 'LONG' && row.open <= stopPrice) {
      rawExitPrice = row.open;
      exitReason = 'STOP_GAP';
      exitIndex = index;
      break;
    }
    if (direction === 'SHORT' && row.open >= stopPrice) {
      rawExitPrice = row.open;
      exitReason = 'STOP_GAP';
      exitIndex = index;
      break;
    }
    if (direction === 'LONG' && row.low <= stopPrice) {
      rawExitPrice = stopPrice;
      exitReason = 'STOP';
      exitIndex = index;
      break;
    }
    if (direction === 'SHORT' && row.high >= stopPrice) {
      rawExitPrice = stopPrice;
      exitReason = 'STOP';
      exitIndex = index;
      break;
    }
  }
  const exitRow = rows[exitIndex];
  const totalSpreadCost = (
    spreadPrice(entry) + spreadPrice(exitRow)
  ) / 2 * cost.spreadMultiplier;
  const totalSlippageCost = cost.slippagePerSidePrice * 2;
  const grossMove = multiplier * (rawExitPrice - rawEntryPrice);
  const netR = (grossMove - totalSpreadCost - totalSlippageCost) / event.riskDistance;
  return {
    eventId: event.eventId,
    normalizedIdentity: event.normalizedIdentity,
    entryTime: event.candidateTime,
    exitTime: rows[exitIndex].time,
    cacheLabelMonth: event.cacheLabelMonth,
    etDate: event.etDate,
    windowId: event.windowId,
    legId: event.legId,
    direction,
    exitReason,
    netR,
  };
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
    ...eurFix.performance(trades),
    dailyClusters: clusteredDayEvidence(trades),
  };
}

function replay(rows, events, cost, directionPolicy = 'PAPER') {
  const trades = events.map((event) => {
    let direction = event.direction;
    if (directionPolicy === 'LONG') direction = 'LONG';
    if (directionPolicy === 'SHORT') direction = 'SHORT';
    if (directionPolicy === 'REVERSED') direction = event.direction === 'LONG' ? 'SHORT' : 'LONG';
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
  const rows = (loaded?.candles || []).map(eurFix.projectCandle);
  const audit = eurFix.auditRows(rows, loaded?.coverage);
  const phaseA = eurFix.evaluatePhaseA(audit);
  let phaseB = { status: 'NOT_RUN_PHASE_A_FAILED' };
  let outcome = { status: 'NOT_RUN_PHASE_A_OR_B_FAILED' };

  if (phaseA.status === 'PASS_DATA_CONTRACT') {
    const events = generateEvents(rows, SIGNAL_PARAMETERS);
    const neighborRows = TIMING_NEIGHBORS.map((neighbor) => ({
      id: neighbor.id,
      events: generateEvents(rows, neighbor),
    }));
    phaseB = eurFix.evaluatePhaseB(events, neighborRows);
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
        { id: 'REVERSED_PAPER_DIRECTION_SAME_EVENTS', policy: 'REVERSED' },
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
  OUTPUT_PATH,
  SIGNAL_PARAMETERS,
  clusteredDayEvidence,
  evaluateOutcomeGate,
  generateEvents,
  minimumLotRiskRatio,
  performance,
  replay,
  runResearch,
  simulateEvent,
  writeOnce,
};
