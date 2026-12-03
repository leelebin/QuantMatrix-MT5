'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const historicalCandleStore = require('../src/services/historicalCandleStore');

const RESEARCH_ID = 'US30_M5_MARKET_INTRADAY_MOMENTUM_V1_20260907';
const PROJECT_ROOT = path.resolve(__dirname, '..');
const STORE_DIR = path.join(PROJECT_ROOT, 'data', 'trading', 'historical_candles');
const OUTPUT_PATH = path.join(
  PROJECT_ROOT,
  'reports',
  'us30-m5-market-intraday-momentum-v1-20260907-preholdout.json',
);
const TEST_PATH = path.join(
  PROJECT_ROOT,
  'tests',
  'research-us30-m5-market-intraday-momentum-v1-20260907.test.js',
);

const SYMBOL = 'US30';
const TIMEFRAME = '5m';
const EXACT_BAR_MS = 5 * 60 * 1000;
const INPUT_FROM = '2024-07-10T00:00:00.000Z';
const PRE_HOLDOUT_TO = '2026-07-10T00:00:00.000Z';
const RESERVED_FROM = PRE_HOLDOUT_TO;
const RESERVED_TO = '2026-09-03T00:00:00.000Z';
const SOURCE_CANDLE_TIME_ZONE = 'Europe/Athens';
const NEW_YORK_TIME_ZONE = 'America/New_York';
const POINT_SIZE = 0.01;
const CONTRACT_SIZE = 10;
const MINIMUM_LOT = 0.01;

const WINDOWS = Object.freeze([
  Object.freeze({ id: 'wf-1', from: INPUT_FROM, to: '2025-03-10T00:00:00.000Z' }),
  Object.freeze({ id: 'wf-2', from: '2025-03-10T00:00:00.000Z', to: '2025-11-10T00:00:00.000Z' }),
  Object.freeze({ id: 'wf-3', from: '2025-11-10T00:00:00.000Z', to: PRE_HOLDOUT_TO }),
]);

/*
 * Gao, Han, Li and Zhou define market intraday momentum as the sign of the
 * return from the previous cash close through 10:00 ET predicting the final
 * half-hour return. The local contract follows that direction without any
 * threshold or outcome-selected subgroup.
 */
const LEGS = Object.freeze([
  Object.freeze({ id: 'LAST_HALF_HOUR', startMinuteEt: 15 * 60 + 30, endMinuteEt: 16 * 60 }),
]);
const SIGNAL_PARAMETERS = Object.freeze({
  priorAtrPeriod: 14,
  stopAtr: 1,
  priorCloseMinuteEt: 16 * 60,
  signalCutMinuteEt: 10 * 60,
  entryMinuteEt: 15 * 60 + 30,
  exitMinuteEt: 16 * 60,
  maximumStopDistancePoints: 52.5,
});
const TIMING_NEIGHBORS = Object.freeze([
  Object.freeze({ id: 'signal_cut_minus_5m', ...SIGNAL_PARAMETERS, signalCutMinuteEt: 9 * 60 + 55 }),
  Object.freeze({ id: 'signal_cut_plus_5m', ...SIGNAL_PARAMETERS, signalCutMinuteEt: 10 * 60 + 5 }),
  Object.freeze({ id: 'trade_window_minus_5m', ...SIGNAL_PARAMETERS, entryMinuteEt: 15 * 60 + 25, exitMinuteEt: 15 * 60 + 55 }),
  Object.freeze({ id: 'trade_window_plus_5m', ...SIGNAL_PARAMETERS, entryMinuteEt: 15 * 60 + 35, exitMinuteEt: 16 * 60 + 5 }),
]);
const COSTS = Object.freeze({
  baseline: Object.freeze({
    id: 'actual_directional_spread_plus_0.1_point_per_side',
    spreadMultiplier: 1,
    slippagePerSidePrice: 0.1,
  }),
  stress: Object.freeze({
    id: '1.5x_actual_directional_spread_plus_0.2_point_per_side',
    spreadMultiplier: 1.5,
    slippagePerSidePrice: 0.2,
  }),
});
const ACCOUNT_RISK = Object.freeze({
  initialBalanceUsd: 500,
  requestedRiskFraction: 0.01,
  minimumLot: MINIMUM_LOT,
  maximumPlannedToRequestedRiskRatio: 1.05,
  minimumEventsWithinRiskGeometryShare: 1,
});
const PHASE_A_GATES = Object.freeze({
  minimumRows: 135000,
  minimumObservedMonths: 24,
  minimumExactTransitionRate: 0.99,
  minimumSpreadUsableRate: 0.985,
  maximumStructuralErrors: 0,
});
const PHASE_B_GATES = Object.freeze({
  minimumIndependentEvents: 500,
  minimumEventsPerWindow: 100,
  minimumEventsPerLeg: 500,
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
  maximumPositiveMonthContributionShare: 0.35,
  minimumTimingNeighborAggregateProfitFactor: 1.3,
  requireTimingNeighborEveryWindowPositive: true,
  minimumProfitFactorLeadOverStrongestControl: 0.15,
});

const SOURCE_EVIDENCE = Object.freeze({
  paper: 'Gao, Han, Li and Zhou (2018), Market Intraday Momentum, Journal of Financial Economics 129(2), 394-414',
  doi: 'https://doi.org/10.1016/j.jfineco.2018.05.009',
  broaderEvidence: 'Baltussen, Da and Lammers (2021), Hedging Demand and Market Intraday Momentum, Journal of Financial Economics 142(1), 377-403',
  broaderDoi: 'https://doi.org/10.1016/j.jfineco.2021.04.029',
  sourceSample: 'SPY 1993-2013 plus broad ETF and futures replications; not this CFD cache',
  localOutcomeUsedToChooseRules: false,
});

const FROZEN_CONTRACT = Object.freeze({
  researchId: RESEARCH_ID,
  hypothesis:
    'the previous-close-to-10:00 ET market direction predicts the 15:30-16:00 ET US30 direction through late hedging and rebalancing demand',
  materiallyNewInformation:
    'published equity-index intraday-momentum mechanism with fixed clock windows, distinct from opening-range, probability-bucket, VWAP and fixing-clock families',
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
    sourceCandleTimeZone: SOURCE_CANDLE_TIME_ZONE,
    destinationTimeZone: NEW_YORK_TIME_ZONE,
    provenanceStatus: 'needs-review_missing_raw_broker_epoch_lineage',
    selectionSource:
      'current US30 strategy config and prior outcome-blind index clock audits; not selected from this strategy return',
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
  controls: Object.freeze(['FIXED_LONG_SAME_EVENTS', 'FIXED_SHORT_SAME_EVENTS', 'REVERSED_PAPER_DIRECTION_SAME_EVENTS']),
  implementationPermission: 'research_script_only_no_symbolcustom_no_registry_no_defaults',
  paperLiveTrading: 'PROHIBITED',
});

const ET_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: NEW_YORK_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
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

function projectCandle(candle = {}) {
  return {
    time: candle.time,
    open: Number(candle.open),
    high: Number(candle.high),
    low: Number(candle.low),
    close: Number(candle.close),
    spread: Number(candle.spread),
  };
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
    if (Number.isFinite(epoch) && (epoch < Date.parse(INPUT_FROM) || epoch >= Date.parse(PRE_HOLDOUT_TO))) {
      outsideFrozenRange += 1;
    }
    if (!strictIso(row.time)) invalidTime += 1;
    if (seen.has(row.time)) duplicate += 1;
    seen.add(row.time);
    if (strictIso(row.time)) months.add(row.time.slice(0, 7));
    const values = [row.open, row.high, row.low, row.close, row.spread];
    if (!values.every(Number.isFinite)) invalidNumber += 1;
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
  const transitionDenominator = Math.max(1, rows.length - 1);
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
    exactTransitionRate: round(exactTransitions / transitionDenominator),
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

function buildPriorWilderAtr(rows = [], period = SIGNAL_PARAMETERS.priorAtrPeriod) {
  const priorAtr = Array(rows.length).fill(null);
  let previousAtr = null;
  let trueRanges = [];
  for (let index = 0; index < rows.length; index += 1) {
    if (index === 0 || Date.parse(rows[index].time) - Date.parse(rows[index - 1].time) !== EXACT_BAR_MS) {
      previousAtr = null;
      trueRanges = [];
    }
    priorAtr[index] = previousAtr;
    const previousClose = index > 0
      && Date.parse(rows[index].time) - Date.parse(rows[index - 1].time) === EXACT_BAR_MS
      ? rows[index - 1].close
      : rows[index].open;
    const tr = Math.max(
      rows[index].high - rows[index].low,
      Math.abs(rows[index].high - previousClose),
      Math.abs(rows[index].low - previousClose),
    );
    trueRanges.push(tr);
    if (trueRanges.length === period) {
      previousAtr = trueRanges.reduce((sum, value) => sum + value, 0) / period;
    } else if (trueRanges.length > period) {
      previousAtr = ((previousAtr * (period - 1)) + tr) / period;
    }
  }
  return priorAtr;
}

function zoneParts(epoch, timeZone) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  return Object.fromEntries(formatter.formatToParts(new Date(epoch))
    .filter((part) => part.type !== 'literal')
    .map((part) => [part.type, Number(part.value)]));
}

function parseIsoWallClock(value) {
  const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\.\d{3}Z$/);
  if (!match) return null;
  return {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
    hour: Number(match[4]),
    minute: Number(match[5]),
    second: Number(match[6]),
  };
}

function brokerLabelToEtParts(rawTime) {
  const wall = parseIsoWallClock(rawTime);
  if (!wall) return null;
  const naive = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second);
  const candidates = [120, 180].map((offsetMinutes) => naive - offsetMinutes * 60000)
    .filter((epoch) => {
      const parts = zoneParts(epoch, SOURCE_CANDLE_TIME_ZONE);
      return Object.keys(wall).every((key) => parts[key] === wall[key]);
    });
  if (candidates.length !== 1) return null;
  const canonicalUtcEpoch = candidates[0];
  const parts = Object.fromEntries(ET_FORMATTER.formatToParts(new Date(canonicalUtcEpoch))
    .filter((part) => part.type !== 'literal')
    .map((part) => [part.type, part.value]));
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    minuteOfDay: Number(parts.hour) * 60 + Number(parts.minute),
    canonicalUtcEpoch,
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

function minimumLotRiskRatio(riskDistance) {
  const plannedRiskUsd = riskDistance * CONTRACT_SIZE * MINIMUM_LOT;
  const requestedRiskUsd = ACCOUNT_RISK.initialBalanceUsd * ACCOUNT_RISK.requestedRiskFraction;
  return plannedRiskUsd / requestedRiskUsd;
}

function generateEvents(rows, parameters = SIGNAL_PARAMETERS) {
  const priorAtr = buildPriorWilderAtr(rows);
  const requiredMinutes = new Set([
    parameters.priorCloseMinuteEt,
    parameters.signalCutMinuteEt,
    parameters.entryMinuteEt,
    parameters.exitMinuteEt,
  ]);
  const byDate = new Map();
  rows.forEach((row, index) => {
    const et = brokerLabelToEtParts(row.time);
    if (!et || !requiredMinutes.has(et.minuteOfDay)) return;
    if (!byDate.has(et.date)) byDate.set(et.date, new Map());
    byDate.get(et.date).set(et.minuteOfDay, index);
  });
  const dates = [...byDate.keys()].sort();
  const events = [];
  for (let dateIndex = 1; dateIndex < dates.length; dateIndex += 1) {
    const date = dates[dateIndex];
    const previousDate = dates[dateIndex - 1];
    const current = byDate.get(date);
    const previous = byDate.get(previousDate);
    const priorCloseIndex = previous.get(parameters.priorCloseMinuteEt);
    const signalCutIndex = current.get(parameters.signalCutMinuteEt);
    const entryIndex = current.get(parameters.entryMinuteEt);
    const exitIndex = current.get(parameters.exitMinuteEt);
    if (![priorCloseIndex, signalCutIndex, entryIndex, exitIndex].every(Number.isInteger)) continue;
    if (!(priorCloseIndex < signalCutIndex && signalCutIndex < entryIndex && entryIndex < exitIndex)) continue;
    if (!exactSequence(rows, entryIndex, exitIndex)) continue;
    const window = windowForTime(rows[entryIndex].time);
    if (!window || Date.parse(rows[exitIndex].time) >= Date.parse(window.to)) continue;
    const signalMove = rows[signalCutIndex].open - rows[priorCloseIndex].open;
    if (!Number.isFinite(signalMove) || signalMove === 0) continue;
    const atr = Number(priorAtr[entryIndex]);
    if (!(atr > 0)) continue;
    const riskDistance = Math.min(
      atr * parameters.stopAtr,
      parameters.maximumStopDistancePoints,
    );
    if (!(riskDistance > 0)) continue;
    const direction = signalMove > 0 ? 'LONG' : 'SHORT';
    const riskRatio = minimumLotRiskRatio(riskDistance);
    events.push({
      eventId: `${date}|${rows[entryIndex].time}|${direction}`,
      normalizedIdentity: `${date}|${direction}`,
      candidateTime: rows[entryIndex].time,
      exitDecisionTime: rows[exitIndex].time,
      cacheLabelMonth: rows[entryIndex].time.slice(0, 7),
      etDate: date,
      legId: 'LAST_HALF_HOUR',
      direction,
      entryIndex,
      exitIndex,
      signalMove,
      riskAtr: atr,
      riskDistance,
      minimumLotRiskRatio: riskRatio,
      riskGeometryPassed: riskRatio <= ACCOUNT_RISK.maximumPlannedToRequestedRiskRatio,
      windowId: window.id,
    });
  }
  return events;
}

function distribution(events) {
  const countBy = (field) => events.reduce((result, event) => {
    const key = event[field];
    result[key] = (result[key] || 0) + 1;
    return result;
  }, {});
  const monthCounts = countBy('cacheLabelMonth');
  const maximumMonth = Math.max(0, ...Object.values(monthCounts));
  const withinRisk = events.filter((event) => event.riskGeometryPassed).length;
  return {
    events: events.length,
    byWindow: countBy('windowId'),
    byLeg: countBy('legId'),
    byDirection: countBy('direction'),
    byMonth: monthCounts,
    eventMonths: Object.keys(monthCounts).length,
    maximumSingleMonthShare: round(maximumMonth / Math.max(1, events.length)),
    riskGeometry: {
      passedEvents: withinRisk,
      share: round(withinRisk / Math.max(1, events.length)),
      maximumRatio: round(Math.max(0, ...events.map((event) => event.minimumLotRiskRatio))),
    },
  };
}

function jaccard(left, right, key = 'normalizedIdentity') {
  const a = new Set(left.map((item) => item[key]));
  const b = new Set(right.map((item) => item[key]));
  const intersection = [...a].filter((value) => b.has(value)).length;
  const union = new Set([...a, ...b]).size;
  return union > 0 ? intersection / union : 0;
}

function evaluatePhaseB(events, neighborRows) {
  const summary = distribution(events);
  const distributionChecks = {
    minimumIndependentEvents: summary.events >= PHASE_B_GATES.minimumIndependentEvents,
    minimumEventsPerWindow: WINDOWS.every((window) => Number(summary.byWindow[window.id] || 0) >= PHASE_B_GATES.minimumEventsPerWindow),
    minimumEventsPerLeg: LEGS.every((leg) => Number(summary.byLeg[leg.id] || 0) >= PHASE_B_GATES.minimumEventsPerLeg),
    minimumEventMonths: summary.eventMonths >= PHASE_B_GATES.minimumEventMonths,
    maximumSingleMonthShare: summary.maximumSingleMonthShare <= PHASE_B_GATES.maximumSingleMonthShare,
    riskGeometry: summary.riskGeometry.share >= ACCOUNT_RISK.minimumEventsWithinRiskGeometryShare,
  };
  const neighborChecks = neighborRows.map((row) => {
    const countRatio = row.events.length / Math.max(1, events.length);
    const normalizedJaccard = jaccard(events, row.events);
    return {
      id: row.id,
      eventCount: row.events.length,
      countRatio: round(countRatio),
      normalizedJaccard: round(normalizedJaccard),
      pass:
        countRatio >= PHASE_B_GATES.minimumNeighborCountRatio
        && countRatio <= PHASE_B_GATES.maximumNeighborCountRatio
        && normalizedJaccard >= PHASE_B_GATES.minimumNeighborNormalizedJaccard,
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
    windowId: event.windowId,
    legId: event.legId,
    direction,
    exitReason,
    netR,
  };
}

function performance(trades) {
  const values = trades.map((trade) => Number(trade.netR));
  const grossProfit = values.filter((value) => value > 0).reduce((sum, value) => sum + value, 0);
  const grossLoss = Math.abs(values.filter((value) => value < 0).reduce((sum, value) => sum + value, 0));
  const netR = values.reduce((sum, value) => sum + value, 0);
  let equity = 0;
  let peak = 0;
  let maximumDrawdownR = 0;
  for (const value of values) {
    equity += value;
    peak = Math.max(peak, equity);
    maximumDrawdownR = Math.max(maximumDrawdownR, peak - equity);
  }
  const winners = values.filter((value) => value > 0).sort((left, right) => right - left);
  const removeCount = Math.ceil(winners.length * 0.05);
  const topFiveRemovedNetR = netR - winners.slice(0, removeCount).reduce((sum, value) => sum + value, 0);
  const positiveByMonth = {};
  for (const trade of trades) {
    if (trade.netR > 0) positiveByMonth[trade.cacheLabelMonth] = (positiveByMonth[trade.cacheLabelMonth] || 0) + trade.netR;
  }
  const positiveTotal = Object.values(positiveByMonth).reduce((sum, value) => sum + value, 0);
  const maximumMonth = Math.max(0, ...Object.values(positiveByMonth));
  return {
    trades: trades.length,
    wins: values.filter((value) => value > 0).length,
    losses: values.filter((value) => value < 0).length,
    netR: round(netR),
    profitFactor: grossLoss > 0 ? round(grossProfit / grossLoss) : null,
    maximumDrawdownR: round(maximumDrawdownR),
    topFivePercentWinnerRemovedNetR: round(topFiveRemovedNetR),
    maximumPositiveMonthContributionShare: round(maximumMonth / Math.max(Number.EPSILON, positiveTotal)),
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
      concentration: base.maximumPositiveMonthContributionShare <= OUTCOME_GATES.maximumPositiveMonthContributionShare,
    };
  });
  const strongestControlPf = Math.max(0, ...controls.map((control) => Number(control.baseline.aggregate.profitFactor) || 0));
  const checks = {
    minimumTrades: baseline.aggregate.trades >= OUTCOME_GATES.minimumTrades,
    everyWindow: windowChecks.every((row) => Object.entries(row).filter(([key]) => key !== 'id').every(([, value]) => value)),
    exactStressSignalSet: baseline.aggregate.trades === stress.aggregate.trades,
    timingNeighbors: timingNeighbors.every((neighbor) => (
      Number(neighbor.baseline.aggregate.profitFactor) >= OUTCOME_GATES.minimumTimingNeighborAggregateProfitFactor
      && WINDOWS.every((window) => neighbor.baseline.windows[window.id].netR > 0)
    )),
    controlLead: Number(baseline.aggregate.profitFactor) >= strongestControlPf + OUTCOME_GATES.minimumProfitFactorLeadOverStrongestControl,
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
  const rows = (loaded?.candles || []).map(projectCandle);
  const audit = auditRows(rows, loaded?.coverage);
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
  INPUT_FROM,
  LEGS,
  OUTCOME_GATES,
  OUTPUT_PATH,
  PHASE_A_GATES,
  PHASE_B_GATES,
  PRE_HOLDOUT_TO,
  RESEARCH_ID,
  SIGNAL_PARAMETERS,
  TIMING_NEIGHBORS,
  WINDOWS,
  auditRows,
  brokerLabelToEtParts,
  buildPriorWilderAtr,
  distribution,
  evaluateOutcomeGate,
  evaluatePhaseA,
  evaluatePhaseB,
  generateEvents,
  jaccard,
  minimumLotRiskRatio,
  performance,
  projectCandle,
  replay,
  runResearch,
  simulateEvent,
  writeOnce,
};


