const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const RESEARCH_ID = 'XAUUSD_CFTC_MM_LONG_CROWDING_UNWIND_V1';
const HOLDOUT_FROM = '2025-01-01T00:00:00.000Z';
const LONDON_ZONE = 'Europe/London';
const PRICE_POINT = 0.01;
const DEFAULT_CFTC_PATH = path.resolve(
  __dirname,
  '..',
  'reports',
  '_xauusd-cftc-mm-long-crowding-unwind-v1-data',
  'cftc-gold-088691-weekly-point-in-time.json',
);
const DEFAULT_PRICE_PATH = path.resolve(
  __dirname,
  '..',
  'reports',
  '_xauusd-independent-candle-cache-paper-2018-2022',
  'xauusd-15m-2018-2022.json',
);
const DEFAULT_CFTC_MANIFEST_PATH = path.resolve(
  __dirname,
  '..',
  'reports',
  '_xauusd-cftc-mm-long-crowding-unwind-v1-data',
  'manifest.json',
);
const DEFAULT_PRICE_MANIFEST_PATH = path.resolve(
  __dirname,
  '..',
  'reports',
  '_xauusd-independent-candle-cache-paper-2018-2022',
  'manifest.json',
);
const DEFAULT_OUTPUT_PATH = path.resolve(
  __dirname,
  '..',
  'reports',
  'xauusd-cftc-mm-long-crowding-unwind-v1-phase-a-diagnostic.json',
);

const SPLITS = Object.freeze({
  warmup: Object.freeze({
    from: '2009-10-20T00:00:00.000Z',
    to: '2012-10-20T00:00:00.000Z',
  }),
  design: Object.freeze({
    from: '2012-10-20T00:00:00.000Z',
    to: '2019-01-01T00:00:00.000Z',
  }),
  validation1: Object.freeze({
    from: '2019-01-01T00:00:00.000Z',
    to: '2021-01-01T00:00:00.000Z',
  }),
  validation2: Object.freeze({
    from: '2021-01-01T00:00:00.000Z',
    to: '2023-01-01T00:00:00.000Z',
  }),
  validation3: Object.freeze({
    from: '2023-01-01T00:00:00.000Z',
    to: HOLDOUT_FROM,
  }),
  finalHoldout: Object.freeze({
    from: HOLDOUT_FROM,
    to: null,
  }),
});

const REQUIRED_EVENT_COUNTS = Object.freeze({
  design: 12,
  validation1: 6,
  validation2: 6,
  validation3: 6,
  preHoldout: 30,
});

const BANNED_OUTCOME_KEYS = Object.freeze([
  'futureReturn',
  'pnl',
  'profit',
  'profitFactor',
  'mfe',
  'mae',
  'exitPrice',
  'futureHigh',
  'futureLow',
  'netR',
]);

const londonFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: LONDON_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function hashFile(filePath) {
  return sha256(fs.readFileSync(filePath));
}

function isoDateFromEpoch(epoch) {
  return new Date(epoch).toISOString().slice(0, 10);
}

function dateLabelToEpoch(dateLabel) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateLabel))) {
    throw new Error(`Invalid date label: ${dateLabel}`);
  }
  const epoch = Date.parse(`${dateLabel}T00:00:00.000Z`);
  if (!Number.isFinite(epoch)) throw new Error(`Invalid date label: ${dateLabel}`);
  return epoch;
}

function addDateLabelDays(dateLabel, days) {
  return isoDateFromEpoch(dateLabelToEpoch(dateLabel) + days * 86400000);
}

function nextMondayAfter(dateLabel) {
  const epoch = dateLabelToEpoch(dateLabel);
  const day = new Date(epoch).getUTCDay();
  const days = ((8 - day) % 7) || 7;
  return addDateLabelDays(dateLabel, days);
}

function mondayOfDate(dateLabel) {
  const epoch = dateLabelToEpoch(dateLabel);
  const day = new Date(epoch).getUTCDay();
  const daysSinceMonday = (day + 6) % 7;
  return addDateLabelDays(dateLabel, -daysSinceMonday);
}

function localParts(epoch) {
  const parts = {};
  londonFormatter.formatToParts(new Date(epoch)).forEach((part) => {
    if (part.type !== 'literal') parts[part.type] = part.value;
  });
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    second: Number(parts.second),
  };
}

function localMinuteKey(epoch) {
  const local = localParts(epoch);
  return `${local.date}T${String(local.hour).padStart(2, '0')}:${String(local.minute).padStart(2, '0')}`;
}

function nearestRankQuantile(values, fraction) {
  if (!Array.isArray(values) || values.length === 0) {
    throw new Error('nearest-rank quantile requires at least one value');
  }
  if (!(fraction > 0 && fraction <= 1)) {
    throw new Error(`Invalid nearest-rank fraction: ${fraction}`);
  }
  const normalized = values.map(Number);
  if (!normalized.every(Number.isFinite)) {
    throw new Error('nearest-rank quantile received a non-finite value');
  }
  const sorted = [...normalized].sort((left, right) => left - right);
  return sorted[Math.ceil(fraction * sorted.length) - 1];
}

function normalizeCftcRows(inputRows, options = {}) {
  if (!Array.isArray(inputRows)) throw new Error('CFTC payload must be an array');
  const cutoff = Date.parse(options.cutoff || HOLDOUT_FROM);
  const seen = new Set();
  let previousReportEpoch = null;
  return inputRows
    .map((source, index) => {
      const reportDate = String(source.reportDate || source.report_date || '');
      const reportEpoch = Date.parse(`${reportDate}T00:00:00.000Z`);
      const availableAt = String(source.availableAt || source.available_at || '');
      const availableEpoch = Date.parse(availableAt);
      const marketCode = String(
        source.marketCode
        || source.cftcCode
        || source.cftcContractMarketCode
        || source.market_code
        || '',
      );
      const openInterest = Number(source.openInterest ?? source.open_interest ?? source.oi);
      const managedMoneyLong = Number(
        source.managedMoneyLong ?? source.managed_money_long ?? source.mmLong,
      );
      const managedMoneyShort = Number(
        source.managedMoneyShort ?? source.managed_money_short ?? source.mmShort,
      );
      if (!/^\d{4}-\d{2}-\d{2}$/.test(reportDate) || !Number.isFinite(reportEpoch)) {
        throw new Error(`Invalid CFTC reportDate at row ${index}`);
      }
      if (!Number.isFinite(availableEpoch)) {
        throw new Error(`Invalid CFTC availableAt at row ${index}`);
      }
      if (availableEpoch < reportEpoch) {
        throw new Error(`CFTC row ${reportDate} is available before its report date`);
      }
      if (marketCode !== '088691') {
        throw new Error(`Unexpected CFTC market code at ${reportDate}: ${marketCode}`);
      }
      if (![openInterest, managedMoneyLong, managedMoneyShort].every(Number.isFinite)
        || openInterest <= 0
        || managedMoneyLong < 0
        || managedMoneyShort < 0) {
        throw new Error(`Invalid CFTC position values at ${reportDate}`);
      }
      if (seen.has(reportDate)) throw new Error(`Duplicate CFTC report date: ${reportDate}`);
      seen.add(reportDate);
      if (previousReportEpoch != null && reportEpoch <= previousReportEpoch) {
        throw new Error(`CFTC rows are not strictly ascending at ${reportDate}`);
      }
      previousReportEpoch = reportEpoch;
      return {
        reportDate,
        reportEpoch,
        availableAt: new Date(availableEpoch).toISOString(),
        availableEpoch,
        marketCode,
        openInterest,
        managedMoneyLong,
        managedMoneyShort,
        netShare: (managedMoneyLong - managedMoneyShort) / openInterest,
      };
    })
    .filter((row) => row.availableEpoch < cutoff);
}

function isContinuousWeekly(rows, fromIndex, toIndex) {
  if (fromIndex < 0 || toIndex >= rows.length || fromIndex > toIndex) return false;
  for (let index = fromIndex + 1; index <= toIndex; index += 1) {
    if (rows[index].reportEpoch - rows[index - 1].reportEpoch !== 7 * 86400000) {
      return false;
    }
  }
  return true;
}

function analyzeWeeklyContinuity(rows) {
  if (!Array.isArray(rows) || rows.length === 0) {
    return {
      rows: 0,
      longestExactSevenDaySegment: null,
      gapDayCounts: {},
      breaks: [],
    };
  }
  const gapDayCounts = {};
  const breaks = [];
  let segmentStart = 0;
  let longest = {
    rows: 1,
    from: rows[0].reportDate,
    to: rows[0].reportDate,
  };
  const closeSegment = (endExclusive) => {
    const length = endExclusive - segmentStart;
    if (length > longest.rows) {
      longest = {
        rows: length,
        from: rows[segmentStart].reportDate,
        to: rows[endExclusive - 1].reportDate,
      };
    }
  };
  for (let index = 1; index < rows.length; index += 1) {
    const days = (rows[index].reportEpoch - rows[index - 1].reportEpoch) / 86400000;
    increment(gapDayCounts, String(days));
    if (days !== 7) {
      closeSegment(index);
      breaks.push({
        from: rows[index - 1].reportDate,
        to: rows[index].reportDate,
        days,
      });
      segmentStart = index;
    }
  }
  closeSegment(rows.length);
  return {
    rows: rows.length,
    requiredRowsForCurrentSignal: 158,
    longestExactSevenDaySegment: longest,
    canEvaluateAnyFrozenSignal: longest.rows >= 158,
    gapDayCounts,
    breaks,
  };
}

function evaluateCftcSignal(rows, index, decisionEpoch) {
  const current = rows[index];
  if (!current) throw new Error(`Missing CFTC row at index ${index}`);
  if (index < 157 || !isContinuousWeekly(rows, index - 157, index)) {
    return { ready: false, reason: 'insufficient_continuous_157_week_history' };
  }
  const history = rows.slice(index - 157, index + 1);
  if (history.some((row) => row.availableEpoch > decisionEpoch)) {
    return { ready: false, reason: 'rolling_history_not_available_as_of_decision' };
  }
  const previous = rows[index - 1];
  const netShareHistory = rows.slice(index - 157, index - 1).map((row) => row.netShare);
  const deltas = [];
  for (let cursor = index - 156; cursor <= index - 1; cursor += 1) {
    deltas.push(rows[cursor].netShare - rows[cursor - 1].netShare);
  }
  const currentDelta = current.netShare - previous.netShare;
  const crowdingThreshold = nearestRankQuantile(netShareHistory, 0.85);
  const unwindThreshold = nearestRankQuantile(deltas, 0.20);
  const crowding = previous.netShare > crowdingThreshold;
  const unwind = currentDelta < unwindThreshold
    && current.managedMoneyLong < previous.managedMoneyLong;
  return {
    ready: true,
    crowding,
    unwind,
    currentDelta,
    crowdingThreshold,
    unwindThreshold,
  };
}

function validateCandle(candle, index) {
  const epoch = Date.parse(candle.time);
  const open = Number(candle.open);
  const high = Number(candle.high);
  const low = Number(candle.low);
  const close = Number(candle.close);
  const spread = Number(candle.spread);
  const tickVolume = Number(candle.tickVolume);
  if (!Number.isFinite(epoch) || epoch % (15 * 60000) !== 0) {
    throw new Error(`Invalid M15 candle time at row ${index}`);
  }
  if (![open, high, low, close].every(Number.isFinite)
    || high < Math.max(open, close, low)
    || low > Math.min(open, close, high)) {
    throw new Error(`Invalid M15 OHLC at ${candle.time}`);
  }
  if (!Number.isFinite(spread) || spread < 0) {
    throw new Error(`Invalid M15 spread at ${candle.time}`);
  }
  return {
    epoch,
    time: new Date(epoch).toISOString(),
    open,
    high,
    low,
    close,
    spread,
    tickVolume,
  };
}

function normalizeCandles(inputRows, options = {}) {
  if (!Array.isArray(inputRows) || inputRows.length === 0) {
    throw new Error('M15 candle payload must be a non-empty array');
  }
  const cutoff = Date.parse(options.cutoff || HOLDOUT_FROM);
  const seen = new Set();
  let previousEpoch = null;
  return inputRows.map(validateCandle).filter((candle) => {
    if (seen.has(candle.epoch)) throw new Error(`Duplicate M15 candle: ${candle.time}`);
    seen.add(candle.epoch);
    if (previousEpoch != null && candle.epoch <= previousEpoch) {
      throw new Error(`M15 candles are not strictly ascending at ${candle.time}`);
    }
    previousEpoch = candle.epoch;
    return candle.epoch < cutoff;
  });
}

function maxGapMinutes(candles) {
  let maximum = 0;
  for (let index = 1; index < candles.length; index += 1) {
    maximum = Math.max(maximum, (candles[index].epoch - candles[index - 1].epoch) / 60000);
  }
  return maximum;
}

function aggregateCandles(candles) {
  return {
    open: candles[0].open,
    high: Math.max(...candles.map((candle) => candle.high)),
    low: Math.min(...candles.map((candle) => candle.low)),
    close: candles.at(-1).close,
    count: candles.length,
    first: candles[0].time,
    last: candles.at(-1).time,
    maxGapMinutes: maxGapMinutes(candles),
  };
}

function buildPriceIndex(candles) {
  const minuteMap = new Map();
  const dayGroups = new Map();
  const weekGroups = new Map();
  for (const candle of candles) {
    const local = localParts(candle.epoch);
    const minuteKey = `${local.date}T${String(local.hour).padStart(2, '0')}:${String(local.minute).padStart(2, '0')}`;
    minuteMap.set(minuteKey, candle);
    if (!dayGroups.has(local.date)) dayGroups.set(local.date, []);
    dayGroups.get(local.date).push(candle);
    const dayOfWeek = new Date(dateLabelToEpoch(local.date)).getUTCDay();
    if (dayOfWeek >= 1 && dayOfWeek <= 5) {
      const week = mondayOfDate(local.date);
      if (!weekGroups.has(week)) weekGroups.set(week, []);
      weekGroups.get(week).push(candle);
    }
  }
  const days = new Map();
  for (const [date, rows] of dayGroups.entries()) {
    const aggregate = aggregateCandles(rows);
    days.set(date, {
      ...aggregate,
      complete: aggregate.count >= 80 && aggregate.maxGapMinutes <= 120,
    });
  }
  const weeks = new Map();
  for (const [monday, rows] of weekGroups.entries()) {
    const aggregate = aggregateCandles(rows);
    const dayCounts = {};
    rows.forEach((candle) => {
      const date = localParts(candle.epoch).date;
      dayCounts[date] = (dayCounts[date] || 0) + 1;
    });
    const expectedDates = [0, 1, 2, 3, 4].map((offset) => addDateLabelDays(monday, offset));
    const complete = aggregate.count >= 400
      && aggregate.maxGapMinutes <= 3 * 24 * 60
      && expectedDates.every((date) => Number(dayCounts[date] || 0) >= 80);
    weeks.set(monday, {
      ...aggregate,
      dayCounts,
      complete,
    });
  }
  return {
    candles,
    minuteMap,
    days,
    weeks,
  };
}

function calculateAtr20Before(priceIndex, entryMonday) {
  const completeDays = [...priceIndex.days.entries()]
    .filter(([date, day]) => date < entryMonday && day.complete)
    .sort(([left], [right]) => left.localeCompare(right));
  if (completeDays.length < 21) return null;
  const selected = completeDays.slice(-21);
  const trueRanges = [];
  for (let index = 1; index < selected.length; index += 1) {
    const previous = selected[index - 1][1];
    const current = selected[index][1];
    trueRanges.push(Math.max(
      current.high - current.low,
      Math.abs(current.high - previous.close),
      Math.abs(current.low - previous.close),
    ));
  }
  if (trueRanges.length !== 20 || !trueRanges.every((value) => Number.isFinite(value) && value > 0)) {
    return null;
  }
  return trueRanges.reduce((sum, value) => sum + value, 0) / trueRanges.length;
}

function weekCompletedAfterRelease(week, availableEpoch) {
  return Boolean(week)
    && Number.isFinite(availableEpoch)
    && Number.isFinite(Date.parse(week.last))
    && Date.parse(week.last) + 15 * 60000 > availableEpoch;
}

function analyzeReleasePriceOrder(cftcRows, priceIndex) {
  const result = {
    priceWindowsFound: 0,
    weekCompletedStrictlyAfterRelease: 0,
    weekCompletedBeforeOrAtRelease: 0,
    samples: [],
  };
  cftcRows.forEach((row) => {
    const entryMonday = nextMondayAfter(row.reportDate);
    const currentWeek = priceIndex.weeks.get(addDateLabelDays(entryMonday, -7));
    if (!currentWeek) return;
    result.priceWindowsFound += 1;
    if (weekCompletedAfterRelease(currentWeek, row.availableEpoch)) {
      result.weekCompletedStrictlyAfterRelease += 1;
      return;
    }
    result.weekCompletedBeforeOrAtRelease += 1;
    if (result.samples.length < 20) {
      result.samples.push({
        reportDate: row.reportDate,
        availableAt: row.availableAt,
        confirmationWeekLastBarOpen: currentWeek.last,
        confirmationWeekCloseAt: new Date(Date.parse(currentWeek.last) + 15 * 60000).toISOString(),
      });
    }
  });
  result.allPriceWindowsCausallyOrdered = result.priceWindowsFound > 0
    && result.weekCompletedBeforeOrAtRelease === 0;
  return result;
}

function foldForEpoch(epoch) {
  for (const name of ['warmup', 'design', 'validation1', 'validation2', 'validation3', 'finalHoldout']) {
    const split = SPLITS[name];
    const from = Date.parse(split.from);
    const to = split.to == null ? Infinity : Date.parse(split.to);
    if (epoch >= from && epoch < to) return name;
  }
  return 'beforeWarmup';
}

function increment(record, key) {
  record[key] = (record[key] || 0) + 1;
}

function buildSignalFunnel(cftcRows, priceIndex, options = {}) {
  const costContractAvailable = options.costContractAvailable === true;
  const brokerRiskContractAvailable = options.brokerRiskContractAvailable === true;
  const terminalReasons = {};
  const stageCounts = {
    rawPreHoldoutRows: cftcRows.length,
    continuousHistoryReady: 0,
    crowding: 0,
    unwindAndLongDecline: 0,
    priceConfirmed: 0,
    cooldownIndependent: 0,
    timingAndPathTimestampsReady: 0,
    atrGeometryReady: 0,
    costAndBrokerExecutable: 0,
  };
  const byFold = {};
  const candidateDiagnostics = [];
  let lastIndependentIndex = null;

  cftcRows.forEach((row, index) => {
    const fold = foldForEpoch(row.availableEpoch);
    if (!byFold[fold]) {
      byFold[fold] = {
        rows: 0,
        priceConfirmed: 0,
        preCostCandidates: 0,
        executable: 0,
      };
    }
    byFold[fold].rows += 1;

    const entryMonday = nextMondayAfter(row.reportDate);
    const entry0800 = priceIndex.minuteMap.get(`${entryMonday}T08:00`);
    const entry0815 = priceIndex.minuteMap.get(`${entryMonday}T08:15`);
    const exitFriday = addDateLabelDays(entryMonday, 4);
    const exit1615 = priceIndex.minuteMap.get(`${exitFriday}T16:15`);
    const currentWeekMonday = addDateLabelDays(entryMonday, -7);
    const previousWeekMonday = addDateLabelDays(entryMonday, -14);
    const currentWeek = priceIndex.weeks.get(currentWeekMonday);
    const previousWeek = priceIndex.weeks.get(previousWeekMonday);
    const terminal = (reason, extra = {}) => {
      increment(terminalReasons, reason);
      if (options.includeCandidateDiagnostics === true) {
        candidateDiagnostics.push({
          reportDate: row.reportDate,
          availableAt: row.availableAt,
          fold,
          terminalReason: reason,
          ...extra,
        });
      }
    };

    if (!entry0800 || !entry0815 || !currentWeek || !previousWeek) {
      terminal('joint_price_window_missing');
      return;
    }
    if (row.availableEpoch > entry0800.epoch) {
      terminal('release_not_available_by_expected_monday_0800');
      return;
    }
    if (!weekCompletedAfterRelease(currentWeek, row.availableEpoch)) {
      terminal('w1_confirmation_not_completed_after_release');
      return;
    }
    const cftc = evaluateCftcSignal(cftcRows, index, entry0800.epoch);
    if (!cftc.ready) {
      terminal(cftc.reason);
      return;
    }
    stageCounts.continuousHistoryReady += 1;
    if (!cftc.crowding) {
      terminal('crowding_condition_false');
      return;
    }
    stageCounts.crowding += 1;
    if (!cftc.unwind) {
      terminal('unwind_or_gross_long_decline_false');
      return;
    }
    stageCounts.unwindAndLongDecline += 1;
    if (!currentWeek.complete || !previousWeek.complete) {
      terminal('price_confirmation_week_incomplete');
      return;
    }
    if (!(currentWeek.close < previousWeek.low)) {
      terminal('w1_downside_confirmation_false');
      return;
    }
    stageCounts.priceConfirmed += 1;
    byFold[fold].priceConfirmed += 1;
    if (lastIndependentIndex != null && index - lastIndependentIndex < 4) {
      terminal('four_report_week_cooldown');
      return;
    }
    stageCounts.cooldownIndependent += 1;
    if (!exit1615) {
      terminal('entry_or_exit_timestamp_missing');
      return;
    }
    stageCounts.timingAndPathTimestampsReady += 1;
    const atr20 = calculateAtr20Before(priceIndex, entryMonday);
    if (!Number.isFinite(atr20) || atr20 <= 0) {
      terminal('atr20_geometry_missing');
      return;
    }
    stageCounts.atrGeometryReady += 1;
    lastIndependentIndex = index;
    byFold[fold].preCostCandidates += 1;
    const diagnostic = {
      entryMonday,
      entryTime: entry0815.time,
      exitTime: exit1615.time,
      atr20,
      stopDistance: 2 * atr20,
      entrySpreadPrice: entry0815.spread * PRICE_POINT,
    };
    if (!costContractAvailable) {
      terminal('swap_commission_slippage_contract_missing', diagnostic);
      return;
    }
    if (!brokerRiskContractAvailable) {
      terminal('broker_min_lot_risk_contract_missing', diagnostic);
      return;
    }
    stageCounts.costAndBrokerExecutable += 1;
    byFold[fold].executable += 1;
    terminal('executable_phase_a_event', diagnostic);
  });

  if (Object.values(terminalReasons).reduce((sum, count) => sum + count, 0) !== cftcRows.length) {
    throw new Error('Each pre-holdout CFTC row must have exactly one terminal reason');
  }

  return {
    stageCounts,
    terminalReasons,
    byFold,
    candidateDiagnostics,
    contracts: {
      costContractAvailable,
      brokerRiskContractAvailable,
    },
  };
}

function differenceInYears(fromEpoch, toEpoch) {
  if (!Number.isFinite(fromEpoch) || !Number.isFinite(toEpoch) || toEpoch < fromEpoch) return 0;
  return (toEpoch - fromEpoch) / (365.2425 * 86400000);
}

function evaluateGate(cftcRows, priceIndex, funnel, options = {}) {
  const firstPrice = priceIndex.candles[0]?.epoch ?? null;
  const lastPrice = priceIndex.candles.at(-1)?.epoch ?? null;
  const firstCftc = cftcRows[0]?.availableEpoch ?? null;
  const lastCftc = cftcRows.at(-1)?.availableEpoch ?? null;
  const jointFrom = Math.max(firstPrice ?? Infinity, firstCftc ?? Infinity);
  const jointTo = Math.min(lastPrice ?? -Infinity, lastCftc ?? -Infinity, Date.parse(HOLDOUT_FROM) - 1);
  const jointYears = differenceInYears(jointFrom, jointTo);
  const executable = (fold) => Number(funnel.byFold[fold]?.executable || 0);
  const preHoldoutExecutable = executable('design')
    + executable('validation1')
    + executable('validation2')
    + executable('validation3');
  const checks = {
    cftcPointInTimeSnapshotComplete: options.cftcSnapshotComplete === true,
    rawCftcHtmlArchivedForOfflineReproduction: options.rawCftcHtmlArchived === true,
    exactSevenDayCftcChainAtLeast158Rows: options.cftcContinuity?.canEvaluateAnyFrozenSignal === true,
    releaseThenW1CausalOrderConsistent: options.releasePriceOrder?.allPriceWindowsCausallyOrdered === true,
    brokerCalendarCompletenessContractVerified: options.brokerCalendarVerified === true,
    jointPointInTimeCoverageAtLeast12Years: jointYears >= 12,
    designExecutableEventsAtLeast12: executable('design') >= REQUIRED_EVENT_COUNTS.design,
    validation1ExecutableEventsAtLeast6: executable('validation1') >= REQUIRED_EVENT_COUNTS.validation1,
    validation2ExecutableEventsAtLeast6: executable('validation2') >= REQUIRED_EVENT_COUNTS.validation2,
    validation3ExecutableEventsAtLeast6: executable('validation3') >= REQUIRED_EVENT_COUNTS.validation3,
    preHoldoutExecutableEventsAtLeast30: preHoldoutExecutable >= REQUIRED_EVENT_COUNTS.preHoldout,
    completeCostContract: funnel.contracts?.costContractAvailable === true,
    completeBrokerRiskContract: funnel.contracts?.brokerRiskContractAvailable === true,
    matchedBaselinesComplete: false,
    allSixTimeShiftPlacebosComplete: false,
    finalHoldoutUnexposed: options.finalHoldoutUnexposed === true,
  };
  const blockers = Object.entries(checks)
    .filter(([, passed]) => passed !== true)
    .map(([name]) => name);
  return {
    decision: blockers.length ? 'NO_CODE_REJECT' : 'IMPLEMENT_RESEARCH_ONLY',
    checks,
    blockers,
    jointCoverage: {
      from: Number.isFinite(jointFrom) ? new Date(jointFrom).toISOString() : null,
      to: Number.isFinite(jointTo) ? new Date(jointTo).toISOString() : null,
      years: Number(jointYears.toFixed(3)),
    },
    executableEventCounts: {
      design: executable('design'),
      validation1: executable('validation1'),
      validation2: executable('validation2'),
      validation3: executable('validation3'),
      preHoldout: preHoldoutExecutable,
    },
  };
}

function assertNoOutcomeFields(value, pathParts = []) {
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertNoOutcomeFields(item, [...pathParts, String(index)]));
    return true;
  }
  if (!value || typeof value !== 'object') return true;
  Object.entries(value).forEach(([key, child]) => {
    if (BANNED_OUTCOME_KEYS.some((banned) => key.toLowerCase() === banned.toLowerCase())) {
      throw new Error(`Phase A outcome field is forbidden: ${[...pathParts, key].join('.')}`);
    }
    assertNoOutcomeFields(child, [...pathParts, key]);
  });
  return true;
}

function stableCandleHash(candles) {
  const hash = crypto.createHash('sha256');
  candles.forEach((candle) => {
    hash.update(`${candle.time}|${candle.open}|${candle.high}|${candle.low}|${candle.close}|${candle.tickVolume}|${candle.spread}\n`);
  });
  return hash.digest('hex');
}

function parseArgs(argv) {
  const result = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--cftc') result.cftcPath = path.resolve(argv[++index]);
    else if (arg === '--cftc-manifest') result.cftcManifestPath = path.resolve(argv[++index]);
    else if (arg === '--price') result.pricePath = path.resolve(argv[++index]);
    else if (arg === '--price-manifest') result.priceManifestPath = path.resolve(argv[++index]);
    else if (arg === '--output') result.outputPath = path.resolve(argv[++index]);
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return result;
}

function verifyCftcManifest(manifest, cftcPath, rawRows) {
  if (manifest?.sealed !== true || manifest?.readOnly !== true) {
    throw new Error('CFTC snapshot manifest must be sealed and read-only');
  }
  if (manifest.researchId !== RESEARCH_ID) {
    throw new Error(`Unexpected CFTC snapshot research identity: ${manifest.researchId}`);
  }
  if (manifest.normalized?.count !== rawRows.length
    || manifest.normalized?.sha256 !== hashFile(cftcPath)) {
    throw new Error('CFTC snapshot manifest identity check failed');
  }
  if (!Array.isArray(manifest.exclusions)) {
    throw new Error('CFTC snapshot manifest exclusions must be explicit');
  }
}

function verifyRawCftcArchive(manifest, manifestPath) {
  const definition = manifest?.rawArchive;
  if (!definition?.name || !definition?.sha256 || definition.count !== manifest.normalized?.count) {
    return false;
  }
  const archivePath = path.join(path.dirname(manifestPath), definition.name);
  if (!fs.existsSync(archivePath) || hashFile(archivePath) !== definition.sha256) return false;
  try {
    const pages = zlib.gunzipSync(fs.readFileSync(archivePath))
      .toString('utf8')
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line));
    const sources = new Map((manifest.sourcePages || []).map((source) => [source.reportDate, source]));
    return pages.length === definition.count
      && pages.every((page) => {
        const source = sources.get(page.reportDate);
        return source
          && source.url === page.url
          && source.sha256 === sha256(Buffer.from(page.html, 'utf8'));
      });
  } catch (_error) {
    return false;
  }
}

function verifyPriceManifest(manifest, candles) {
  if (manifest?.sealed !== true || manifest?.readOnly !== true || manifest?.scope !== 'paper') {
    throw new Error('Price cache manifest must be sealed, read-only, and paper scoped');
  }
  const m15 = (manifest.results || []).find((item) => item.timeframe === '15m');
  if (!m15 || m15.count !== candles.length || m15.sha256 !== stableCandleHash(candles)) {
    throw new Error('Price cache manifest identity check failed');
  }
}

function runDiagnostic(options = {}) {
  const cftcPath = options.cftcPath || DEFAULT_CFTC_PATH;
  const cftcManifestPath = options.cftcManifestPath || DEFAULT_CFTC_MANIFEST_PATH;
  const pricePath = options.pricePath || DEFAULT_PRICE_PATH;
  const priceManifestPath = options.priceManifestPath || DEFAULT_PRICE_MANIFEST_PATH;
  const cftcPayload = JSON.parse(fs.readFileSync(cftcPath, 'utf8'));
  const cftcManifest = JSON.parse(fs.readFileSync(cftcManifestPath, 'utf8'));
  const pricePayload = JSON.parse(fs.readFileSync(pricePath, 'utf8'));
  const priceManifest = JSON.parse(fs.readFileSync(priceManifestPath, 'utf8'));
  verifyCftcManifest(cftcManifest, cftcPath, cftcPayload);
  const rawCftcHtmlArchived = verifyRawCftcArchive(cftcManifest, cftcManifestPath);
  const cftcHoldoutRowsRead = cftcPayload
    .filter((row) => Date.parse(row.availableAt || row.available_at) >= Date.parse(HOLDOUT_FROM))
    .map((row) => ({
      reportDate: row.reportDate || row.report_date,
      availableAt: row.availableAt || row.available_at,
    }));
  const cftcRows = normalizeCftcRows(cftcPayload);
  const cftcContinuity = analyzeWeeklyContinuity(cftcRows);
  const candles = normalizeCandles(pricePayload);
  verifyPriceManifest(priceManifest, candles);
  const priceIndex = buildPriceIndex(candles);
  const releasePriceOrder = analyzeReleasePriceOrder(cftcRows, priceIndex);
  const funnel = buildSignalFunnel(cftcRows, priceIndex, {
    costContractAvailable: false,
    brokerRiskContractAvailable: false,
    includeCandidateDiagnostics: true,
  });
  const gate = evaluateGate(cftcRows, priceIndex, funnel, {
    cftcSnapshotComplete: cftcManifest.complete === true,
    rawCftcHtmlArchived,
    cftcContinuity,
    releasePriceOrder,
    finalHoldoutUnexposed: cftcHoldoutRowsRead.length === 0,
    brokerCalendarVerified: false,
  });
  const report = {
    generatedAt: new Date().toISOString(),
    researchId: RESEARCH_ID,
    phase: 'A_NO_FUTURE_OUTCOMES',
    status: gate.decision,
    frozenIdentity: {
      symbol: 'XAUUSD',
      cftcMarketCode: '088691',
      direction: 'SHORT_ONLY',
      crowding: 'prior netShare > strict prior-156 nearest-rank Q85',
      unwind: 'current netShare delta < strict prior-156-delta nearest-rank Q20 and gross long declines',
      priceConfirmation: 'completed London W1 close < previous completed London W1 low',
      entry: 'next Monday 08:15 Europe/London after the 08:00 M15 closes',
      exit: 'Friday 16:15 Europe/London',
      stop: '2 x completed London D1 ATR20',
      cooldownReportWeeks: 4,
    },
    pointInTimeContract: {
      cftcAvailability: 'official weekly page Updated date plus one calendar day at 00:00 America/New_York',
      delayedAfterExpectedMonday0800: 'skip',
      currentValueExcludedFromThresholds: true,
      missingWeeklyRow: 'fail closed; no multi-week delta and no forward fill',
      finalHoldoutFrom: HOLDOUT_FROM,
      finalHoldoutUnexposed: cftcHoldoutRowsRead.length === 0,
      cftcHoldoutRowsRead,
      finalHoldoutPricePathRead: false,
      finalHoldoutOutcomeRead: false,
    },
    dataIdentity: {
      cftcPath,
      cftcFileSha256: hashFile(cftcPath),
      cftcManifestPath,
      cftcManifestSha256: hashFile(cftcManifestPath),
      cftcManifestComplete: cftcManifest.complete === true,
      rawCftcHtmlArchived,
      cftcExcludedRows: cftcManifest.exclusions,
      cftcRows: cftcRows.length,
      cftcRawRowsRead: cftcPayload.length,
      cftcFirst: cftcRows[0]?.reportDate || null,
      cftcLast: cftcRows.at(-1)?.reportDate || null,
      pricePath,
      priceFileSha256: hashFile(pricePath),
      priceManifestPath,
      priceManifestSha256: hashFile(priceManifestPath),
      priceRows: candles.length,
      priceFirst: candles[0]?.time || null,
      priceLast: candles.at(-1)?.time || null,
      priceScope: 'sealed paper cache wholly before holdout; mixed 2022-2026 cache deliberately not read',
    },
    splits: SPLITS,
    completenessRules: {
      status: 'heuristic_only_not_broker_calendar_verified',
      londonD1: 'at least 80 M15 bars and max internal gap <= 120 minutes',
      londonW1: 'Monday-Friday each at least 80 M15 bars; total at least 400',
    },
    dataQuality: {
      cftcWeeklyContinuity: cftcContinuity,
      releaseThenW1Order: releasePriceOrder,
    },
    signalFunnel: funnel,
    gate,
    outcomeFieldsPresent: false,
    conclusion: gate.decision === 'IMPLEMENT_RESEARCH_ONLY'
      ? 'Phase A passed; a disabled, unregistered research implementation may be generated.'
      : 'Phase A failed; no strategy class, P/L replay, parameter optimization, registry/default/persistence change, or further holdout read is permitted. This is an evidence/executability rejection, not proof of negative edge.',
  };
  assertNoOutcomeFields(report);
  return report;
}

function writeOnce(filePath, payload) {
  const body = `${JSON.stringify(payload, null, 2)}\n`;
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, body, { flag: 'wx' });
  return sha256(body);
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const outputPath = args.outputPath || DEFAULT_OUTPUT_PATH;
  if (fs.existsSync(outputPath)) {
    throw new Error(`Diagnostic output already exists and will not be overwritten: ${outputPath}`);
  }
  const report = runDiagnostic(args);
  const reportSha256 = writeOnce(outputPath, report);
  console.log(JSON.stringify({
    outputPath,
    reportSha256,
    status: report.status,
    blockers: report.gate.blockers,
    stageCounts: report.signalFunnel.stageCounts,
  }, null, 2));
  if (report.status !== 'IMPLEMENT_RESEARCH_ONLY') process.exitCode = 2;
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
  BANNED_OUTCOME_KEYS,
  HOLDOUT_FROM,
  RESEARCH_ID,
  REQUIRED_EVENT_COUNTS,
  SPLITS,
  addDateLabelDays,
  analyzeReleasePriceOrder,
  analyzeWeeklyContinuity,
  assertNoOutcomeFields,
  buildPriceIndex,
  buildSignalFunnel,
  calculateAtr20Before,
  evaluateCftcSignal,
  evaluateGate,
  foldForEpoch,
  localMinuteKey,
  mondayOfDate,
  nearestRankQuantile,
  nextMondayAfter,
  normalizeCandles,
  normalizeCftcRows,
  runDiagnostic,
  stableCandleHash,
  verifyCftcManifest,
  verifyPriceManifest,
  verifyRawCftcArchive,
  weekCompletedAfterRelease,
  writeOnce,
};
