'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.resolve(__dirname, '..');
const CACHE_ROOT = path.join(
  ROOT,
  'data',
  'trading',
  'historical_candles',
  'XTIUSD',
);
const TEST_PATH = path.join(
  ROOT,
  'tests',
  'explore-xtiusd-eia-release-retrace-second-wave.test.js',
);

const RESEARCH_ID = 'XTIUSD_EIA_RELEASE_RETRACE_SECOND_WAVE_EXPLORATORY_20260726';
const DATA_FROM = '2024-07-02T00:00:00.000Z';
const EVENT_FROM = '2024-08-01T00:00:00.000Z';
const FULL_SERIES_PARITY_FROM = '2025-02-01T00:00:00.000Z';
const SEALED_HOLDOUT_FROM = '2026-03-01T00:00:00.000Z';
const DEFAULT_OUTPUT_PATH = path.join(
  ROOT,
  'reports',
  'xtiusd-eia-release-retrace-second-wave-exploratory-20260726-phase-a-iteration2.json',
);
const SUPERSEDED_OUTPUT_PATH = path.join(
  ROOT,
  'reports',
  'xtiusd-eia-release-retrace-second-wave-exploratory-20260726-phase-a.json',
);

const PHASE_A_GATES = Object.freeze({
  minimumCalendarValidEvents: 80,
  minimumCompleteM15EventWindows: 75,
  minimumMedianEventVolumeRatio: 1.5,
  minimumEventTopVolumeShare: 0.6,
  minimumRegimeTopVolumeShare: 0.55,
  minimumRunnerUpTopVolumeMargin: 0.15,
  minimumComparableReleaseBars: 50,
  parityPriceTolerance: 0.01,
  minimumReleaseBarParityRate: 0.99,
});

const TIME_SELECTION_CATEGORIES = Object.freeze([
  'calendarValidity',
  'eventWindowCompleteness',
  'eventVolumeRatio',
  'eventTopVolumeShare',
  'dstConsistency',
  'runnerUpSeparation',
]);

const TIME_HYPOTHESES = Object.freeze([
  Object.freeze({
    id: 'CACHE_LABEL_IS_UTC',
    label: 'Cache ISO label is already UTC',
    kind: 'fixed',
    brokerOffsetMinutes: 0,
  }),
  Object.freeze({
    id: 'FIXED_BROKER_UTC_PLUS_2',
    label: 'Cache label is fixed broker UTC+2 wall time encoded with Z',
    kind: 'fixed',
    brokerOffsetMinutes: 120,
  }),
  Object.freeze({
    id: 'FIXED_BROKER_UTC_PLUS_3',
    label: 'Cache label is fixed broker UTC+3 wall time encoded with Z',
    kind: 'fixed',
    brokerOffsetMinutes: 180,
  }),
  Object.freeze({
    id: 'BROKER_EET_EEST_EUROPE_HELSINKI',
    label: 'Cache components are Europe/Helsinki EET/EEST wall time encoded with Z',
    kind: 'iana_wall_clock',
    timeZone: 'Europe/Helsinki',
  }),
]);

const RELEASE_DATE_TEXT = `
2024-08-07 2024-08-14 2024-08-21 2024-08-28
2024-09-05 2024-09-11 2024-09-18 2024-09-25
2024-10-02 2024-10-09 2024-10-17 2024-10-23 2024-10-30
2024-11-06 2024-11-14 2024-11-20 2024-11-27
2024-12-04 2024-12-11 2024-12-18 2024-12-27
2025-01-02 2025-01-08 2025-01-15 2025-01-23 2025-01-29
2025-02-05 2025-02-12 2025-02-20 2025-02-26
2025-03-05 2025-03-12 2025-03-19 2025-03-26
2025-04-02 2025-04-09 2025-04-16 2025-04-23 2025-04-30
2025-05-07 2025-05-14 2025-05-21 2025-05-29
2025-06-04 2025-06-11 2025-06-18 2025-06-25
2025-07-02 2025-07-09 2025-07-16 2025-07-23 2025-07-30
2025-08-06 2025-08-13 2025-08-20 2025-08-27
2025-09-04 2025-09-10 2025-09-17 2025-09-24
2025-10-01 2025-10-08 2025-10-16 2025-10-22 2025-10-29
2025-11-05 2025-11-13 2025-11-19 2025-11-26
2025-12-03 2025-12-10 2025-12-17 2025-12-29 2025-12-31
2026-01-07 2026-01-14 2026-01-22 2026-01-28
2026-02-04 2026-02-11 2026-02-19 2026-02-25
`;

const RELEASE_EXCEPTIONS = Object.freeze({
  '2024-09-05': Object.freeze({
    time: '11:00',
    capture: '20240728034157',
    digest: 'PKREOVQ3OV4YDNNHIQ22M33J4I45BPRG',
  }),
  '2024-10-17': Object.freeze({
    time: '11:00',
    capture: '20240913193404',
    digest: 'MWKEXGVDK7V44DVNB6VKYHV4G4HDWNFG',
  }),
  '2024-11-14': Object.freeze({
    time: '11:00',
    capture: '20240913193404',
    digest: 'MWKEXGVDK7V44DVNB6VKYHV4G4HDWNFG',
  }),
  '2024-12-27': Object.freeze({
    time: '13:00',
    capture: '20241225065927',
    digest: '5ZZLW7EMSFAUFRDSEYQGRRNM5M2O2D6B',
  }),
  '2025-01-02': Object.freeze({
    time: '11:00',
    capture: '20241225065927',
    digest: '5ZZLW7EMSFAUFRDSEYQGRRNM5M2O2D6B',
  }),
  '2025-01-23': Object.freeze({ time: '12:00', capture: '20250113031147' }),
  '2025-02-20': Object.freeze({ time: '12:00', capture: '20250211070330' }),
  '2025-05-29': Object.freeze({ time: '12:00', capture: '20250522085719' }),
  '2025-09-04': Object.freeze({ time: '12:00', capture: '20250829150315' }),
  '2025-10-16': Object.freeze({ time: '12:00', capture: '20251012104839' }),
  '2025-11-13': Object.freeze({ time: '12:00', capture: '20251111064214' }),
  '2025-12-29': Object.freeze({
    time: '10:30',
    excluded: true,
    exclusionReason: 'calendar_time_conflict_excluded',
    preEventCapture: '20251228',
    preEventTime: '10:30',
    currentOfficialTime: '17:00',
  }),
  '2026-01-22': Object.freeze({ time: '12:00', capture: '20260118223951' }),
  '2026-02-19': Object.freeze({ time: '12:00', capture: '20260118223951' }),
});

const EIA_RELEASES = Object.freeze(
  RELEASE_DATE_TEXT.trim().split(/\s+/).map((date) => {
    const exception = RELEASE_EXCEPTIONS[date] || {};
    return Object.freeze({
      date,
      time: exception.time || '10:30',
      excluded: Boolean(exception.excluded),
      exclusionReason: exception.exclusionReason || null,
      scheduleEvidence: exception.excluded
        ? {
          kind: 'conflicting_official_schedule_excluded',
          preEventCapture: exception.preEventCapture,
          preEventTime: exception.preEventTime,
          currentOfficialTime: exception.currentOfficialTime,
        }
        : exception.capture ? {
          kind: 'pre_event_official_wayback_capture',
          capture: exception.capture,
          digest: exception.digest || null,
        }
        : {
          kind: 'official_standard_wednesday_1030_eastern_contract',
        },
      conflict: exception.excluded
        ? {
          preEventCapture: exception.preEventCapture,
          preEventTime: exception.preEventTime,
          currentOfficialTime: exception.currentOfficialTime,
        }
        : null,
    });
  }),
);

const BANNED_OUTCOME_KEYS = Object.freeze([
  'pnl',
  'profit',
  'profitFactor',
  'grossProfit',
  'grossLoss',
  'winRate',
  'wins',
  'losses',
  'expectancy',
  'sharpe',
  'sortino',
  'calmar',
  'cagr',
  'payoffRatio',
  'rMultiple',
  'return',
  'mfe',
  'mae',
  'exitPrice',
  'futureReturn',
  'futureMove',
  'forwardReturn',
  'futureHigh',
  'futureLow',
  'futureClose',
  'nextBarClose',
  'nextCandleClose',
  'reward',
  'targetHit',
  'stopHit',
  'hitRate',
  'drawdown',
  'equityCurve',
  'outcome',
]);

const BANNED_OUTCOME_EXACT_KEYS = new Set(['pf', 'pl', 'roi', 'return', 'returns']);
const OUTCOME_GOVERNANCE_KEYS = new Set([
  'outcomePath',
  'outcomeFieldsPresent',
  'noOutcomeFieldsRead',
]);
const FORMATTERS = new Map();

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function hashFileIfExists(filePath) {
  return filePath && fs.existsSync(filePath) ? sha256(fs.readFileSync(filePath)) : null;
}

function round(value, digits = 6) {
  const number = Number(value);
  return Number.isFinite(number) ? Number(number.toFixed(digits)) : null;
}

function median(values = []) {
  const clean = values.filter(Number.isFinite).sort((left, right) => left - right);
  if (!clean.length) return null;
  const middle = Math.floor(clean.length / 2);
  return clean.length % 2 ? clean[middle] : (clean[middle - 1] + clean[middle]) / 2;
}

function toEpoch(value) {
  const epoch = Date.parse(value);
  return Number.isFinite(epoch) ? epoch : null;
}

function normalizeFieldName(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function isForbiddenOutcomeField(field) {
  const normalized = normalizeFieldName(field);
  if (!normalized) return false;
  if (BANNED_OUTCOME_EXACT_KEYS.has(normalized)) return true;
  return BANNED_OUTCOME_KEYS.some((key) => {
    const normalizedKey = normalizeFieldName(key);
    return normalized === normalizedKey || normalized.includes(normalizedKey);
  });
}

function isAllowedOutcomeGovernanceField(field, location) {
  if (!OUTCOME_GOVERNANCE_KEYS.has(String(field))) return false;
  if (location === 'root.governance') return true;
  return field === 'noOutcomeFieldsRead' && location === 'root.phaseB';
}

function assertNoOutcomeFields(value, location = 'root') {
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertNoOutcomeFields(item, `${location}[${index}]`));
    return true;
  }
  if (!value || typeof value !== 'object') return true;
  for (const [key, child] of Object.entries(value)) {
    if (!isAllowedOutcomeGovernanceField(key, location)
      && isForbiddenOutcomeField(key)) {
      const error = new Error(`Forbidden outcome field at ${location}.${key}`);
      error.code = 'FORBIDDEN_OUTCOME_FIELD';
      throw error;
    }
    assertNoOutcomeFields(child, `${location}.${key}`);
  }
  return true;
}

function formatterFor(timeZone) {
  if (!FORMATTERS.has(timeZone)) {
    FORMATTERS.set(timeZone, new Intl.DateTimeFormat('en-CA', {
      timeZone,
      calendar: 'gregory',
      numberingSystem: 'latn',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }));
  }
  return FORMATTERS.get(timeZone);
}

function zoneParts(epoch, timeZone) {
  const values = Object.fromEntries(
    formatterFor(timeZone)
      .formatToParts(new Date(epoch))
      .filter((part) => part.type !== 'literal')
      .map((part) => [part.type, Number(part.value)]),
  );
  return {
    year: values.year,
    month: values.month,
    day: values.day,
    hour: values.hour,
    minute: values.minute,
    second: values.second,
  };
}

function sameWallClock(left, right) {
  return ['year', 'month', 'day', 'hour', 'minute', 'second']
    .every((key) => left[key] === right[key]);
}

function parseIsoWallClock(value) {
  const match = String(value || '').match(
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{3})?)?Z$/,
  );
  if (!match) return null;
  return {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
    hour: Number(match[4]),
    minute: Number(match[5]),
    second: Number(match[6] || 0),
  };
}

function wallClockEpochCandidates(value, timeZone) {
  const wall = parseIsoWallClock(value);
  if (!wall) return [];
  const naive = Date.UTC(
    wall.year,
    wall.month - 1,
    wall.day,
    wall.hour,
    wall.minute,
    wall.second,
  );
  const offsets = timeZone === 'Europe/Helsinki'
    ? [120, 180]
    : Array.from({ length: 113 }, (_, index) => -14 * 60 + index * 15);
  return [...new Set(offsets
    .map((offset) => naive - offset * 60000)
    .filter((epoch) => sameWallClock(zoneParts(epoch, timeZone), wall)))]
    .sort((left, right) => left - right);
}

function mapCacheTimestamp(value, hypothesis) {
  if (!hypothesis || !hypothesis.kind) {
    return { status: 'invalid_hypothesis', epoch: null };
  }
  if (hypothesis.kind === 'fixed') {
    const rawEpoch = toEpoch(value);
    return Number.isFinite(rawEpoch)
      ? {
        status: 'ok',
        epoch: rawEpoch - Number(hypothesis.brokerOffsetMinutes || 0) * 60000,
      }
      : { status: 'invalid_timestamp', epoch: null };
  }
  if (hypothesis.kind === 'iana_wall_clock') {
    const candidates = wallClockEpochCandidates(value, hypothesis.timeZone);
    if (candidates.length === 1) return { status: 'ok', epoch: candidates[0] };
    return {
      status: candidates.length ? 'ambiguous_wall_clock' : 'nonexistent_wall_clock',
      epoch: null,
    };
  }
  return { status: 'unsupported_hypothesis', epoch: null };
}

function timeZoneOffsetMinutes(epoch, timeZone) {
  const parts = zoneParts(epoch, timeZone);
  const asUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
  return Math.round((asUtc - epoch) / 60000);
}

function newYorkParts(epoch) {
  const parts = zoneParts(epoch, 'America/New_York');
  const offsetMinutes = timeZoneOffsetMinutes(epoch, 'America/New_York');
  return {
    ...parts,
    date: `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day)
      .padStart(2, '0')}`,
    minuteOfDay: parts.hour * 60 + parts.minute,
    weekday: new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay(),
    offsetMinutes,
    dstRegime: offsetMinutes === -240 ? 'NEW_YORK_DST' : 'NEW_YORK_STANDARD',
  };
}

function releaseEpoch(release) {
  const candidates = wallClockEpochCandidates(
    `${release.date}T${release.time}:00Z`,
    'America/New_York',
  );
  if (candidates.length !== 1) {
    const error = new Error(`Release wall clock is not unique: ${release.date} ${release.time}`);
    error.code = 'INVALID_RELEASE_WALL_CLOCK';
    throw error;
  }
  return candidates[0];
}

function projectCandle(row) {
  return {
    time: String(row?.time || ''),
    open: Number(row?.open),
    high: Number(row?.high),
    low: Number(row?.low),
    close: Number(row?.close),
    tickVolume: Number(row?.tickVolume),
  };
}

function auditRows(rows, from = DATA_FROM, to = SEALED_HOLDOUT_FROM) {
  const fromEpoch = toEpoch(from);
  const toEpochExclusive = toEpoch(to);
  let previous = null;
  const seen = new Set();
  let invalidTimeCount = 0;
  let duplicateCount = 0;
  let outOfOrderCount = 0;
  let hasRequiredFields = true;
  let invalidGeometryCount = 0;
  for (const row of rows) {
    const epoch = toEpoch(row.time);
    if (!Number.isFinite(epoch) || epoch < fromEpoch || epoch >= toEpochExclusive) {
      invalidTimeCount += 1;
    }
    if (seen.has(epoch)) duplicateCount += 1;
    seen.add(epoch);
    if (previous != null && epoch <= previous) outOfOrderCount += 1;
    previous = epoch;
    if (!['open', 'high', 'low', 'close', 'tickVolume']
      .every((key) => Number.isFinite(Number(row[key])))) {
      hasRequiredFields = false;
    } else if (Number(row.tickVolume) < 0
      || Number(row.high) < Math.max(Number(row.open), Number(row.close))
      || Number(row.low) > Math.min(Number(row.open), Number(row.close))
      || Number(row.high) < Number(row.low)) {
      invalidGeometryCount += 1;
    }
  }
  return {
    count: rows.length,
    first: rows.length ? rows[0].time : null,
    last: rows.length ? rows[rows.length - 1].time : null,
    invalidTimeCount,
    duplicateCount,
    outOfOrderCount,
    hasRequiredFields,
    invalidGeometryCount,
  };
}

function overlapsHalfOpen(range, from, to) {
  return toEpoch(range?.to) > toEpoch(from) && toEpoch(range?.from) < toEpoch(to);
}

function loadCache(timeframe, from = DATA_FROM, to = SEALED_HOLDOUT_FROM) {
  const directory = path.join(CACHE_ROOT, timeframe);
  const manifestPath = path.join(directory, 'manifest.json');
  const manifestBytes = fs.readFileSync(manifestPath);
  const manifest = JSON.parse(manifestBytes.toString('utf8'));
  const fromEpoch = toEpoch(from);
  const toEpochExclusive = toEpoch(to);
  const chunks = Object.values(manifest.chunks || {})
    .filter((chunk) => toEpoch(chunk.to) >= fromEpoch && toEpoch(chunk.from) < toEpochExclusive)
    .sort((left, right) => String(left.from).localeCompare(String(right.from)));
  const rows = [];
  for (const chunk of chunks) {
    const parsed = JSON.parse(zlib.gunzipSync(
      fs.readFileSync(path.join(directory, chunk.file)),
    ).toString('utf8'));
    for (const source of parsed) {
      const epoch = toEpoch(source.time);
      if (epoch >= fromEpoch && epoch < toEpochExclusive) rows.push(projectCandle(source));
    }
  }
  rows.sort((left, right) => toEpoch(left.time) - toEpoch(right.time));
  const audit = auditRows(rows, from, to);
  if (audit.invalidTimeCount || audit.duplicateCount || audit.outOfOrderCount
    || !audit.hasRequiredFields || audit.invalidGeometryCount) {
    const error = new Error(`Invalid XTIUSD ${timeframe} cache input`);
    error.code = 'INVALID_CACHE_INPUT';
    error.audit = audit;
    throw error;
  }
  return {
    timeframe,
    manifest,
    manifestPath,
    manifestSha256: sha256(manifestBytes),
    seriesSha256: sha256(Buffer.from(JSON.stringify(rows))),
    rows,
    audit,
    overlappingFailedRanges: Array.isArray(manifest.failedRanges)
      ? manifest.failedRanges.filter((range) => overlapsHalfOpen(range, from, to))
      : [],
  };
}

function mapRows(rows, hypothesis) {
  const mapped = [];
  const mappingStatusCounts = {};
  for (const row of rows) {
    const result = mapCacheTimestamp(row.time, hypothesis);
    mappingStatusCounts[result.status] = (mappingStatusCounts[result.status] || 0) + 1;
    if (result.status !== 'ok') continue;
    mapped.push({
      ...row,
      sourceEpoch: toEpoch(row.time),
      mappedEpoch: result.epoch,
      ny: newYorkParts(result.epoch),
    });
  }
  mapped.sort((left, right) => left.mappedEpoch - right.mappedEpoch);
  return { rows: mapped, mappingStatusCounts };
}

function minuteMap(rows) {
  return new Map(rows.map((row) => [row.mappedEpoch, row]));
}

function summarizeTimeHypothesis(rows, hypothesis) {
  const mapped = mapRows(rows, hypothesis);
  const byEpoch = minuteMap(mapped.rows);
  const byClock = new Map();
  for (const row of mapped.rows) {
    if (!byClock.has(row.ny.minuteOfDay)) byClock.set(row.ny.minuteOfDay, []);
    byClock.get(row.ny.minuteOfDay).push(row);
  }
  const releaseRows = [];
  for (const release of EIA_RELEASES.filter((row) => !row.excluded)) {
    const epoch = releaseEpoch(release);
    const event = byEpoch.get(epoch);
    const window = [-60, -45, -30, -15, 0, 15, 30, 45, 60]
      .map((offset) => byEpoch.get(epoch + offset * 60000));
    const priorClock = (byClock.get(newYorkParts(epoch).minuteOfDay) || [])
      .filter((row) => row.mappedEpoch < epoch && row.ny.date !== release.date)
      .slice(-8);
    const complete = Boolean(event)
      && window.every(Boolean)
      && priorClock.length === 8;
    if (!complete) {
      releaseRows.push({
        date: release.date,
        time: release.time,
        complete: false,
        reason: !event
          ? 'missing_event_bar'
          : window.some((row) => !row)
            ? 'missing_exact_window_leg'
            : 'insufficient_prior_same_clock_context',
      });
      continue;
    }
    const priorVolumeMedian = median(priorClock.map((row) => row.tickVolume));
    const priorRangeMedian = median(priorClock.map((row) => row.high - row.low));
    const topVolume = Math.max(...window.map((row) => row.tickVolume));
    releaseRows.push({
      date: release.date,
      time: release.time,
      complete: true,
      dstRegime: event.ny.dstRegime,
      eventVolumeRatio: priorVolumeMedian > 0
        ? event.tickVolume / priorVolumeMedian
        : null,
      eventRangeRatio: priorRangeMedian > 0
        ? (event.high - event.low) / priorRangeMedian
        : null,
      eventIsTopVolume: event.tickVolume >= topVolume,
    });
  }
  const complete = releaseRows.filter((row) => row.complete);
  const regimeRows = ['NEW_YORK_STANDARD', 'NEW_YORK_DST'].map((regime) => {
    const subset = complete.filter((row) => row.dstRegime === regime);
    const topCount = subset.filter((row) => row.eventIsTopVolume).length;
    return {
      regime,
      completeEvents: subset.length,
      eventTopVolumeShare: subset.length ? round(topCount / subset.length) : null,
    };
  });
  const topCount = complete.filter((row) => row.eventIsTopVolume).length;
  return {
    id: hypothesis.id,
    label: hypothesis.label,
    mappingStatusCounts: mapped.mappingStatusCounts,
    calendarEvents: EIA_RELEASES.length,
    calendarValidEvents: EIA_RELEASES.filter((row) => !row.excluded).length,
    calendarExcludedEvents: EIA_RELEASES.filter((row) => row.excluded),
    completeM15EventWindows: complete.length,
    medianEventVolumeRatio: round(median(complete.map((row) => row.eventVolumeRatio))),
    medianEventRangeRatio: round(median(complete.map((row) => row.eventRangeRatio))),
    eventTopVolumeShare: complete.length ? round(topCount / complete.length) : null,
    regimeRows,
    releaseRows,
  };
}

function finalizeHypothesisChecks(diagnostics) {
  const orderedByTopShare = diagnostics
    .map((row) => row.eventTopVolumeShare)
    .filter(Number.isFinite)
    .sort((left, right) => right - left);
  const best = orderedByTopShare[0] ?? null;
  const second = orderedByTopShare[1] ?? null;
  return diagnostics.map((row) => {
    const runnerUpMargin = Number.isFinite(row.eventTopVolumeShare)
      && row.eventTopVolumeShare === best
      && Number.isFinite(second)
      ? row.eventTopVolumeShare - second
      : null;
    const checks = {
      calendarValidity:
        row.calendarValidEvents >= PHASE_A_GATES.minimumCalendarValidEvents,
      eventWindowCompleteness:
        row.completeM15EventWindows >= PHASE_A_GATES.minimumCompleteM15EventWindows,
      eventVolumeRatio:
        row.medianEventVolumeRatio >= PHASE_A_GATES.minimumMedianEventVolumeRatio,
      eventTopVolumeShare:
        row.eventTopVolumeShare >= PHASE_A_GATES.minimumEventTopVolumeShare,
      dstConsistency:
        row.regimeRows.every((regime) => regime.completeEvents > 0
          && regime.eventTopVolumeShare >= PHASE_A_GATES.minimumRegimeTopVolumeShare),
      runnerUpSeparation:
        Number.isFinite(runnerUpMargin)
          && runnerUpMargin >= PHASE_A_GATES.minimumRunnerUpTopVolumeMargin,
    };
    return {
      ...row,
      runnerUpTopVolumeMargin: round(runnerUpMargin),
      checks,
      allPass: TIME_SELECTION_CATEGORIES.every((category) => checks[category] === true),
    };
  });
}

function selectTimeContract(diagnostics) {
  assertNoOutcomeFields(diagnostics);
  const passing = diagnostics.filter((row) => row.allPass);
  if (passing.length !== 1) {
    return {
      status: 'STOP_DATA_CONTRACT',
      selectedHypothesisId: null,
      passingHypothesisIds: passing.map((row) => row.id),
      reason: passing.length
        ? 'multiple_time_hypotheses_passed'
        : 'no_time_hypothesis_passed',
    };
  }
  return {
    status: 'PASS_UNIQUE_EMPIRICAL_TIME_CONTRACT',
    selectedHypothesisId: passing[0].id,
    passingHypothesisIds: [passing[0].id],
    reason: 'exactly_one_hypothesis_passed_all_no_outcome_gates',
  };
}

function aggregateM5ToM15(rows, startEpoch) {
  const byEpoch = rows instanceof Map
    ? rows
    : new Map(rows.map((row) => [
      Number.isFinite(row.mappedEpoch) ? row.mappedEpoch : toEpoch(row.time),
      row,
    ]));
  const legs = [0, 5, 10].map((offset) => byEpoch.get(startEpoch + offset * 60000));
  if (legs.some((row) => !row)) return null;
  return {
    time: new Date(startEpoch).toISOString(),
    mappedEpoch: startEpoch,
    open: legs[0].open,
    high: Math.max(...legs.map((row) => row.high)),
    low: Math.min(...legs.map((row) => row.low)),
    close: legs[2].close,
    tickVolume: legs.reduce((sum, row) => sum + row.tickVolume, 0),
  };
}

function priceDifference(left, right) {
  return Math.max(...['open', 'high', 'low', 'close']
    .map((key) => Math.abs(Number(left[key]) - Number(right[key]))));
}

function evaluateReleaseParity(
  m5Rows,
  m15Rows,
  releases = EIA_RELEASES.filter((row) => !row.excluded),
  tolerance = PHASE_A_GATES.parityPriceTolerance,
) {
  const m5ByEpoch = new Map(m5Rows.map((row) => [
    Number.isFinite(row.mappedEpoch) ? row.mappedEpoch : toEpoch(row.time),
    row,
  ]));
  const m15ByEpoch = new Map(m15Rows.map((row) => [
    Number.isFinite(row.mappedEpoch) ? row.mappedEpoch : toEpoch(row.time),
    row,
  ]));
  const shifts = [-15, -10, -5, 0, 5, 10, 15];
  const shiftDiagnostics = shifts.map((shiftMinutes) => {
    let comparable = 0;
    let matched = 0;
    let maximumPriceDifference = 0;
    const mismatches = [];
    for (const release of releases) {
      const epoch = releaseEpoch(release);
      const m15 = m15ByEpoch.get(epoch);
      const aggregated = aggregateM5ToM15(
        m5ByEpoch,
        epoch + shiftMinutes * 60000,
      );
      if (!m15 || !aggregated) continue;
      comparable += 1;
      const difference = priceDifference(m15, aggregated);
      maximumPriceDifference = Math.max(maximumPriceDifference, difference);
      if (difference <= tolerance) matched += 1;
      else if (mismatches.length < 8) {
        mismatches.push({
          date: release.date,
          time: release.time,
          priceDifference: round(difference),
          m15Close: m15.close,
          aggregatedM5Close: aggregated.close,
        });
      }
    }
    return {
      shiftMinutes,
      comparableReleaseBars: comparable,
      matchedReleaseBars: matched,
      matchRate: comparable ? round(matched / comparable) : null,
      maximumPriceDifference: round(maximumPriceDifference),
      mismatchExamples: mismatches,
    };
  });
  const primary = shiftDiagnostics.find((row) => row.shiftMinutes === 0);
  return {
    contractShiftMinutes: 0,
    comparableReleaseBars: primary.comparableReleaseBars,
    matchedReleaseBars: primary.matchedReleaseBars,
    matchRate: primary.matchRate,
    maximumPriceDifference: primary.maximumPriceDifference,
    checks: {
      minimumComparableReleaseBars:
        primary.comparableReleaseBars >= PHASE_A_GATES.minimumComparableReleaseBars,
      releaseBarParityRate:
        primary.matchRate >= PHASE_A_GATES.minimumReleaseBarParityRate,
      exactStartLabelContract: true,
      noShiftSelectedAfterObservation: true,
    },
    allPass:
      primary.comparableReleaseBars >= PHASE_A_GATES.minimumComparableReleaseBars
      && primary.matchRate >= PHASE_A_GATES.minimumReleaseBarParityRate,
    shiftDiagnostics,
  };
}

function evaluateFullSeriesParity(
  m5Rows,
  m15Rows,
  tolerance = PHASE_A_GATES.parityPriceTolerance,
) {
  const m5ByEpoch = new Map(m5Rows.map((row) => [
    Number.isFinite(row.mappedEpoch) ? row.mappedEpoch : toEpoch(row.time),
    row,
  ]));
  let comparable = 0;
  let matched = 0;
  let beforeBoundaryComparable = 0;
  let beforeBoundaryMatched = 0;
  let afterBoundaryComparable = 0;
  let afterBoundaryMatched = 0;
  let maximumPriceDifference = 0;
  let firstMismatch = null;
  const boundary = toEpoch('2025-07-17T01:00:00.000Z');
  const parityFrom = toEpoch(FULL_SERIES_PARITY_FROM);
  for (const m15 of m15Rows) {
    const epoch = Number.isFinite(m15.mappedEpoch) ? m15.mappedEpoch : toEpoch(m15.time);
    const sourceEpoch = Number.isFinite(m15.sourceEpoch)
      ? m15.sourceEpoch
      : toEpoch(m15.time);
    if (sourceEpoch < parityFrom) continue;
    const aggregated = aggregateM5ToM15(m5ByEpoch, epoch);
    if (!aggregated) continue;
    comparable += 1;
    const difference = priceDifference(m15, aggregated);
    maximumPriceDifference = Math.max(maximumPriceDifference, difference);
    const matches = difference <= tolerance;
    if (matches) matched += 1;
    if (sourceEpoch < boundary) {
      beforeBoundaryComparable += 1;
      if (matches) beforeBoundaryMatched += 1;
    } else {
      afterBoundaryComparable += 1;
      if (matches) afterBoundaryMatched += 1;
    }
    if (!matches && !firstMismatch) {
      firstMismatch = {
        sourceTime: new Date(sourceEpoch).toISOString(),
        mappedTime: new Date(epoch).toISOString(),
        priceDifference: round(difference),
        m15Close: m15.close,
        aggregatedM5Close: aggregated.close,
      };
    }
  }
  return {
    comparableBars: comparable,
    matchedBars: matched,
    matchRate: comparable ? round(matched / comparable) : null,
    maximumPriceDifference: round(maximumPriceDifference),
    firstMismatch,
    boundary: '2025-07-17T01:00:00.000Z',
    beforeBoundary: {
      comparableBars: beforeBoundaryComparable,
      matchedBars: beforeBoundaryMatched,
      matchRate: beforeBoundaryComparable
        ? round(beforeBoundaryMatched / beforeBoundaryComparable)
        : null,
    },
    atOrAfterBoundary: {
      comparableBars: afterBoundaryComparable,
      matchedBars: afterBoundaryMatched,
      matchRate: afterBoundaryComparable
        ? round(afterBoundaryMatched / afterBoundaryComparable)
        : null,
    },
  };
}

function writeOnceReport(outputPath, report) {
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  let descriptor;
  try {
    descriptor = fs.openSync(outputPath, 'wx');
    fs.writeFileSync(descriptor, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  } catch (error) {
    if (error?.code === 'EEXIST') {
      const wrapped = new Error(`Write-once report already exists: ${outputPath}`);
      wrapped.code = 'WRITE_ONCE_REPORT_EXISTS';
      throw wrapped;
    }
    throw error;
  } finally {
    if (descriptor !== undefined) fs.closeSync(descriptor);
  }
  return outputPath;
}

function runResearch({
  outputPath = DEFAULT_OUTPUT_PATH,
  from = DATA_FROM,
  eventFrom = EVENT_FROM,
  sealedHoldoutFrom = SEALED_HOLDOUT_FROM,
} = {}) {
  if (from !== DATA_FROM || eventFrom !== EVENT_FROM
    || sealedHoldoutFrom !== SEALED_HOLDOUT_FROM) {
    const error = new Error('Frozen half-open data/event/holdout contract cannot be changed');
    error.code = 'FROZEN_RANGE_CHANGE_FORBIDDEN';
    throw error;
  }
  const m5 = loadCache('5m', from, sealedHoldoutFrom);
  const m15 = loadCache('15m', from, sealedHoldoutFrom);
  const rawDiagnostics = TIME_HYPOTHESES.map((hypothesis) => (
    summarizeTimeHypothesis(m15.rows, hypothesis)
  ));
  const diagnostics = finalizeHypothesisChecks(rawDiagnostics);
  const selection = selectTimeContract(diagnostics);
  let releaseParity = null;
  let fullSeriesParity = null;
  let stopReason = selection.reason;
  if (selection.status === 'PASS_UNIQUE_EMPIRICAL_TIME_CONTRACT') {
    const selected = TIME_HYPOTHESES.find(
      (row) => row.id === selection.selectedHypothesisId,
    );
    const mappedM5 = mapRows(m5.rows, selected).rows;
    const mappedM15 = mapRows(m15.rows, selected).rows;
    releaseParity = evaluateReleaseParity(mappedM5, mappedM15);
    fullSeriesParity = evaluateFullSeriesParity(mappedM5, mappedM15);
    if (!releaseParity.allPass) stopReason = 'non_atomic_m5_m15_price_series';
  }
  const finalStatus = selection.status !== 'PASS_UNIQUE_EMPIRICAL_TIME_CONTRACT'
    || !releaseParity?.allPass
    ? 'STOP_DATA_CONTRACT'
    : 'PASS_PHASE_A_DATA_CONTRACT';
  const scriptSha256 = hashFileIfExists(__filename);
  const testSha256 = hashFileIfExists(TEST_PATH);
  const combinedInputHash = sha256(Buffer.from(JSON.stringify({
    researchId: RESEARCH_ID,
    ranges: { from, eventFrom, sealedHoldoutFrom },
    m5ManifestSha256: m5.manifestSha256,
    m5SeriesSha256: m5.seriesSha256,
    m15ManifestSha256: m15.manifestSha256,
    m15SeriesSha256: m15.seriesSha256,
    calendar: EIA_RELEASES,
    hypotheses: TIME_HYPOTHESES,
    gates: PHASE_A_GATES,
    scriptSha256,
    testSha256,
  })));
  const report = {
    schemaVersion: 1,
    researchId: RESEARCH_ID,
    generatedAt: new Date().toISOString(),
    purpose: 'Diagnose whether current XTIUSD caches support an EIA release time and cross-timeframe contract before signal or revenue research',
    finalStatus,
    stopReason,
    stageBAllowed: finalStatus === 'PASS_PHASE_A_DATA_CONTRACT',
    stageBCreated: false,
    stageCAllowed: false,
    stageCCreated: false,
    governance: {
      exploratoryOnly: true,
      notRevenueEvidence: true,
      notTradingAdvice: true,
      paperLiveBlocked: true,
      outcomePath: 'NOT_READ',
      outcomeFieldsPresent: false,
      noOutcomeFieldsRead: true,
      holdoutOpened: false,
      sealedHoldoutFrom,
      sealedHoldoutStatement: 'Rows at or after the half-open boundary were not loaded',
      supersededIterations: [
        {
          path: SUPERSEDED_OUTPUT_PATH,
          sha256: hashFileIfExists(SUPERSEDED_OUTPUT_PATH),
          reason: 'iteration 1 correctly excluded the conflicting 2025-12-29 event and stopped before Phase B, but its nested scheduleEvidence label still described the event as a standard-clock contract. Iteration 2 labels the already-excluded evidence as conflicting without changing dates, gates, metrics, or the STOP decision.',
        },
      ],
    },
    officialSources: {
      archiveUrl: 'https://www.eia.gov/petroleum/supply/weekly/archive/',
      scheduleUrl: 'https://www.eia.gov/petroleum/supply/weekly/schedule.php',
      archiveEstablishesActualReleaseDateOnly: true,
      standardClock: 'Wednesday 10:30 America/New_York',
      pointInTimeExceptionsRequired: true,
      currentProjectEconomicCalendarUsed: false,
      currentXtiHardCodedWednesdayBlackoutUsed: false,
    },
    frozenContract: {
      dataRange: { from, toExclusive: sealedHoldoutFrom },
      eventRange: { from: eventFrom, toExclusive: sealedHoldoutFrom },
      calendarEventCount: EIA_RELEASES.length,
      calendarValidEventCount: EIA_RELEASES.filter((row) => !row.excluded).length,
      excludedCalendarEvents: EIA_RELEASES.filter((row) => row.excluded),
      timeHypotheses: TIME_HYPOTHESES,
      phaseAGates: PHASE_A_GATES,
      releaseWindowOffsetsMinutes: [-60, -45, -30, -15, 0, 15, 30, 45, 60],
      priorSameClockDays: 8,
      parityContract: 'exact M15 start equals exact three M5 starts; no fill or shift selection',
      fullSeriesParityFrom: FULL_SERIES_PARITY_FROM,
    },
    dataIdentity: {
      m5: {
        manifestPath: m5.manifestPath,
        manifestSha256: m5.manifestSha256,
        seriesSha256: m5.seriesSha256,
        audit: m5.audit,
        coveredRanges: m5.manifest.coveredRanges || [],
        totalFailedRangeCount: Array.isArray(m5.manifest.failedRanges)
          ? m5.manifest.failedRanges.length
          : 0,
        overlappingFailedRangeCount: m5.overlappingFailedRanges.length,
        overlappingFailedRanges: m5.overlappingFailedRanges,
      },
      m15: {
        manifestPath: m15.manifestPath,
        manifestSha256: m15.manifestSha256,
        seriesSha256: m15.seriesSha256,
        audit: m15.audit,
        coveredRanges: m15.manifest.coveredRanges || [],
        totalFailedRangeCount: Array.isArray(m15.manifest.failedRanges)
          ? m15.manifest.failedRanges.length
          : 0,
        overlappingFailedRangeCount: m15.overlappingFailedRanges.length,
        overlappingFailedRanges: m15.overlappingFailedRanges,
      },
      combinedInputHash,
    },
    implementationIdentity: {
      scriptPath: __filename,
      scriptSha256,
      focusedTestPath: TEST_PATH,
      focusedTestSha256: testSha256,
    },
    phaseA: {
      status: finalStatus,
      stopReason,
      timeDiagnostics: diagnostics,
      timeSelection: selection,
      releaseBarM5M15Parity: releaseParity,
      fullSeriesM5M15Parity: fullSeriesParity,
    },
    phaseB: {
      status: finalStatus === 'PASS_PHASE_A_DATA_CONTRACT'
        ? 'NOT_CREATED_BY_PHASE_A_DIAGNOSTIC'
        : 'NOT_RUN_DATA_CONTRACT_FAILED',
      noOutcomeFieldsRead: true,
    },
  };
  assertNoOutcomeFields(report);
  writeOnceReport(outputPath, report);
  return {
    report,
    outputPath,
    outputSha256: hashFileIfExists(outputPath),
  };
}

function parseCli(argv = process.argv.slice(2)) {
  const options = { outputPath: DEFAULT_OUTPUT_PATH };
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--output') {
      if (!argv[index + 1]) throw new Error('--output requires a path');
      options.outputPath = path.resolve(argv[index + 1]);
      index += 1;
    } else {
      throw new Error(`Unknown argument: ${argv[index]}`);
    }
  }
  return options;
}

if (require.main === module) {
  try {
    const result = runResearch(parseCli());
    process.stdout.write(`${JSON.stringify({
      researchId: result.report.researchId,
      finalStatus: result.report.finalStatus,
      stopReason: result.report.stopReason,
      stageBAllowed: result.report.stageBAllowed,
      outputPath: result.outputPath,
      outputSha256: result.outputSha256,
      timeSelection: result.report.phaseA.timeSelection,
      releaseParity: result.report.phaseA.releaseBarM5M15Parity
        ? {
          comparableReleaseBars:
            result.report.phaseA.releaseBarM5M15Parity.comparableReleaseBars,
          matchedReleaseBars:
            result.report.phaseA.releaseBarM5M15Parity.matchedReleaseBars,
          matchRate: result.report.phaseA.releaseBarM5M15Parity.matchRate,
        }
        : null,
    }, null, 2)}\n`);
    process.exitCode = result.report.finalStatus === 'PASS_PHASE_A_DATA_CONTRACT' ? 0 : 1;
  } catch (error) {
    process.stderr.write(`${error.stack || error.message}\n`);
    process.exitCode = 1;
  }
}

module.exports = {
  BANNED_OUTCOME_EXACT_KEYS,
  BANNED_OUTCOME_KEYS,
  DATA_FROM,
  DEFAULT_OUTPUT_PATH,
  EIA_RELEASES,
  EVENT_FROM,
  FULL_SERIES_PARITY_FROM,
  PHASE_A_GATES,
  RELEASE_EXCEPTIONS,
  RESEARCH_ID,
  SEALED_HOLDOUT_FROM,
  SUPERSEDED_OUTPUT_PATH,
  TIME_HYPOTHESES,
  TIME_SELECTION_CATEGORIES,
  aggregateM5ToM15,
  assertNoOutcomeFields,
  auditRows,
  evaluateFullSeriesParity,
  evaluateReleaseParity,
  finalizeHypothesisChecks,
  mapCacheTimestamp,
  mapRows,
  newYorkParts,
  releaseEpoch,
  runResearch,
  selectTimeContract,
  summarizeTimeHypothesis,
  wallClockEpochCandidates,
  writeOnceReport,
};
