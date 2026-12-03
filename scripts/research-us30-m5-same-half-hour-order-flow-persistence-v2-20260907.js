'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const historicalCandleStore = require('../src/services/historicalCandleStore');
const intradayBase = require('./research-us30-m5-market-intraday-momentum-v1-20260907');
const halfHourBase = require('./research-us30-m5-adjacent-half-hour-liquidity-reversal-v1-20260907');
const v1 = require('./research-us30-m5-same-half-hour-order-flow-persistence-v1-20260907');

const RESEARCH_ID = 'US30_M5_SAME_HALF_HOUR_ORDER_FLOW_PERSISTENCE_V2_20260907';
const PROJECT_ROOT = path.resolve(__dirname, '..');
const STORE_DIR = path.join(PROJECT_ROOT, 'data', 'trading', 'historical_candles');
const OUTPUT_PATH = path.join(
  PROJECT_ROOT,
  'reports',
  'us30-m5-same-half-hour-order-flow-persistence-v2-20260907-preholdout.json',
);
const TEST_PATH = path.join(
  PROJECT_ROOT,
  'tests',
  'research-us30-m5-same-half-hour-order-flow-persistence-v2-20260907.test.js',
);
const SYMBOL = 'US30';
const TIMEFRAME = '5m';
const EXACT_BAR_MS = 5 * 60 * 1000;
const INPUT_FROM = '2024-07-10T00:00:00.000Z';
const PRE_HOLDOUT_TO = '2026-07-10T00:00:00.000Z';
const WINDOWS = halfHourBase.WINDOWS;
const LEGS = halfHourBase.LEGS;
const SIGNAL_PARAMETERS = v1.SIGNAL_PARAMETERS;
const SIGNAL_NEIGHBORS = v1.SIGNAL_NEIGHBORS;
const COSTS = halfHourBase.COSTS;
const ACCOUNT_RISK = halfHourBase.ACCOUNT_RISK;

const FROZEN_CONTRACT = Object.freeze({
  ...v1.FROZEN_CONTRACT,
  researchId: RESEARCH_ID,
  parentFailureFamily: 'US30_M5_SAME_HALF_HOUR_ORDER_FLOW_PERSISTENCE_V1_20260907_INVALID_HARNESS',
  materiallyNewInformation:
    'no new market information; immutable harness repair uses the previous forty complete same-slot observations instead of requiring every labelled date to be complete',
  harnessCorrection:
    'V1 incorrectly required all previous labelled dates to contain each slot, so a single holiday or half-day permanently collapsed the funnel to zero; V2 keeps a causal per-slot queue of complete observations',
  cumulativeFamilyTrialDebt: 2,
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
  const histories = new Map(LEGS.map((leg) => [leg.id, []]));
  const events = [];

  for (const etDate of dates) {
    const current = minuteIndexByDate.get(etDate);
    LEGS.forEach((leg) => {
      const entryMinute = leg.slotStartMinuteEt + parameters.clockShiftMinutes;
      const exitMinute = entryMinute + parameters.holdingMinutes;
      const currentSlotReturn = slotReturn(rows, current, entryMinute);
      const history = histories.get(leg.id);
      const entryIndex = current.get(entryMinute);
      const exitIndex = current.get(exitMinute);

      if (
        history.length >= parameters.lookbackTradingDays
        && Number.isFinite(currentSlotReturn)
        && [entryIndex, exitIndex].every(Number.isInteger)
        && exactSequence(rows, entryIndex, exitIndex)
      ) {
        const window = windowForTime(rows[entryIndex].time);
        const priorSample = history.slice(-parameters.lookbackTradingDays);
        const meanSameSlotMove = priorSample.reduce((sum, value) => sum + value, 0) / priorSample.length;
        const atr = Number(priorAtr[entryIndex]);
        if (
          window
          && Date.parse(rows[exitIndex].time) < Date.parse(window.to)
          && Number.isFinite(meanSameSlotMove)
          && meanSameSlotMove !== 0
          && atr > 0
        ) {
          const riskDistance = Math.min(
            atr * parameters.stopAtr,
            parameters.maximumStopDistancePoints,
          );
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
        }
      }

      if (Number.isFinite(currentSlotReturn)) history.push(currentSlotReturn);
    });
  }
  return events.sort((left, right) => Date.parse(left.candidateTime) - Date.parse(right.candidateTime));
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
    phaseB = v1.evaluatePhaseB(events, neighborRows);
    if (phaseB.status === 'PERMIT_EXPLORATORY_OUTCOME_REPLAY') {
      const baseline = v1.replay(rows, events, COSTS.baseline);
      const stress = v1.replay(rows, events, COSTS.stress);
      const signalNeighbors = neighborRows.map((neighbor) => ({
        id: neighbor.id,
        baseline: v1.replay(rows, neighbor.events, COSTS.baseline),
        stress: v1.replay(rows, neighbor.events, COSTS.stress),
      }));
      const controls = [
        { id: 'FIXED_LONG_SAME_EVENTS', policy: 'LONG' },
        { id: 'FIXED_SHORT_SAME_EVENTS', policy: 'SHORT' },
        { id: 'REVERSED_RECURRENCE_SAME_EVENTS', policy: 'REVERSED' },
      ].map((control) => ({
        id: control.id,
        baseline: v1.replay(rows, events, COSTS.baseline, control.policy),
        stress: v1.replay(rows, events, COSTS.stress, control.policy),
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
    invalidParentReportSha256: 'f25ebf099a6b67a45206af5e751e58a29dd84257fe0523f64aa7342478fb2e3b',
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
  generateEvents,
  runResearch,
  slotReturn,
  writeOnce,
};
