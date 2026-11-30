#!/usr/bin/env node

const fs = require('fs');
const path = require('path');
const { tradeLogDb, tradesDb } = require('../src/config/db');
const {
  buildCoverage,
  buildPostExitAnalysisContext,
  isBreakevenOrProtectiveExit,
  normalizeValidPostExitCandle,
} = require('../src/utils/postBreakevenCandleCapture');

const DEFAULT_SINCE = '2026-04-27';
const DEFAULT_EXCLUDED_DAYS = Object.freeze(['2026-05-11']);

function toDate(value) {
  if (!value) return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function dateKey(value) {
  const date = toDate(value);
  return date ? date.toISOString().slice(0, 10) : null;
}

function roundNumber(value, digits = 4) {
  const number = Number(value);
  return Number.isFinite(number) ? parseFloat(number.toFixed(digits)) : null;
}

function asObject(value) {
  if (!value) return {};
  if (typeof value === 'object' && !Array.isArray(value)) return value;
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch (_) {
      return {};
    }
  }
  return {};
}

function asArray(value) {
  if (Array.isArray(value)) return value;
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }
  return [];
}

function getPositionSnapshot(trade = {}) {
  return asObject(trade.positionSnapshot || trade.position_snapshot);
}

function getPostBeCapture(trade = {}) {
  const positionSnapshot = getPositionSnapshot(trade);
  return asObject(
    trade.postBreakevenCandleCapture
    || trade.post_breakeven_candle_capture
    || positionSnapshot.postBreakevenCandleCapture
    || positionSnapshot.post_breakeven_candle_capture
  );
}

function getPostExitCapture(trade = {}) {
  const capture = getPostBeCapture(trade);
  return asObject(capture.postExit);
}

function getPreferredCaptureSummary(trade = {}) {
  const postExit = getPostExitCapture(trade);
  const postExitSummary = asObject(postExit.summary);
  if (Object.keys(postExitSummary).length > 0) {
    return {
      source: 'postExit',
      summary: postExitSummary,
      coverage: asObject(postExit.coverage || postExitSummary.coverage),
      classification: postExitSummary.classification || postExit.classification || null,
    };
  }

  const capture = getPostBeCapture(trade);
  const legacySummary = asObject(capture.summary);
  return {
    source: 'legacy',
    summary: legacySummary,
    coverage: {},
    classification: legacySummary.classification || null,
  };
}

function getManagementEvents(trade = {}) {
  const positionSnapshot = getPositionSnapshot(trade);
  return [
    ...asArray(trade.managementEvents || trade.management_events),
    ...asArray(positionSnapshot.managementEvents || positionSnapshot.management_events),
  ];
}

function hasBreakevenTriggered(trade = {}) {
  const capture = getPostBeCapture(trade);
  if (Object.keys(capture).length > 0) return true;
  if (isBreakevenOrProtectiveExit(trade)) return true;
  return getManagementEvents(trade).some((event) => {
    const text = JSON.stringify(event || {}).toUpperCase();
    return text.includes('BREAKEVEN') || text.includes('TRAILING_TO_BE') || text.includes('TRAILING_UPDATED');
  });
}

function getCaptureCoverage(trade = {}) {
  const postExit = getPostExitCapture(trade);
  if (Object.keys(postExit).length > 0) {
    const tradeContext = buildPostExitAnalysisContext(trade);
    const coverage = Object.keys(asObject(postExit.coverage)).length > 0
      ? asObject(postExit.coverage)
      : buildCoverage(postExit, tradeContext.valid ? tradeContext : null);
    const capturedTimeframes = Array.isArray(coverage.capturedTimeframes) ? coverage.capturedTimeframes : [];
    return {
      captured: capturedTimeframes.length > 0,
      candleCount: Object.values(coverage.validCandleCounts || {}).reduce((sum, value) => sum + (Number(value) || 0), 0),
      coverage,
    };
  }

  const capture = getPostBeCapture(trade);
  const closedAt = toDate(trade.closedAt || trade.closed_at || trade.exitTime);
  const byTimeframe = capture.candlesByTimeframe || {};
  let candleCount = 0;
  Object.values(byTimeframe).forEach((candles) => {
    if (!Array.isArray(candles)) return;
    candleCount += candles.filter((candle) => normalizeValidPostExitCandle(candle, closedAt, null)).length;
  });
  return {
    captured: candleCount > 0,
    candleCount,
    coverage: {},
  };
}

function getTradeTimeframe(trade = {}) {
  const snapshot = getPositionSnapshot(trade);
  return String(
    trade.timeframe
    || trade.setupTimeframe
    || trade.entryTimeframe
    || snapshot.timeframe
    || snapshot.setupTimeframe
    || snapshot.entryTimeframe
    || 'unknown'
  ).trim() || 'unknown';
}

function getStrategyKey(scope, trade = {}) {
  const symbol = String(trade.symbol || getPositionSnapshot(trade).symbol || 'UNKNOWN').trim() || 'UNKNOWN';
  const strategy = String(trade.strategy || getPositionSnapshot(trade).strategy || 'Unknown').trim() || 'Unknown';
  const timeframe = getTradeTimeframe(trade);
  return `${scope}:${strategy}:${symbol}:${timeframe}`;
}

function createGroupRow(strategyKey) {
  return {
    strategyKey,
    totalClosedTrades: 0,
    beTriggeredTrades: 0,
    postBeCapturedTrades: 0,
    captureCoverageRate: null,
    beTooEarlyCount: 0,
    missedRunnerCount: 0,
    protectedGoodCount: 0,
    noValueCount: 0,
    dataInsufficientCount: 0,
    avgPostBeMaxFavourableR: null,
    avgPostBeMaxAdverseR: null,
    recommendation: 'COLLECT_MORE_DATA',
    _favValues: [],
    _adverseValues: [],
  };
}

function classifyBucket(classification) {
  switch (classification) {
    case 'BE_TOO_EARLY_CONTINUED':
      return 'beTooEarlyCount';
    case 'BE_MISSED_RUNNER':
      return 'missedRunnerCount';
    case 'BE_PROTECTED_GOOD':
      return 'protectedGoodCount';
    case 'BE_NO_VALUE':
      return 'noValueCount';
    case 'BE_DATA_INSUFFICIENT':
      return 'dataInsufficientCount';
    default:
      return null;
  }
}

function buildRecommendation(row) {
  const denominator = row.beTriggeredTrades || 0;
  if (denominator === 0 || row.postBeCapturedTrades === 0) return 'COLLECT_MORE_DATA';

  const insufficientRate = row.dataInsufficientCount / denominator;
  if (insufficientRate >= 0.5) return 'COLLECT_MORE_DATA';
  if (row.beTooEarlyCount / denominator >= 0.3) return 'DELAY_BE_TRIGGER';
  if (row.missedRunnerCount / denominator >= 0.3) return 'IMPROVE_TRAILING_OR_PARTIAL';
  if (row.protectedGoodCount / denominator >= 0.3) return 'KEEP_BE';
  return 'COLLECT_MORE_DATA';
}

function finalizeGroup(row) {
  const favValues = row._favValues;
  const adverseValues = row._adverseValues;
  const finalized = {
    ...row,
    captureCoverageRate: row.beTriggeredTrades > 0
      ? roundNumber(row.postBeCapturedTrades / row.beTriggeredTrades)
      : null,
    avgPostBeMaxFavourableR: favValues.length > 0
      ? roundNumber(favValues.reduce((sum, value) => sum + value, 0) / favValues.length)
      : null,
    avgPostBeMaxAdverseR: adverseValues.length > 0
      ? roundNumber(adverseValues.reduce((sum, value) => sum + value, 0) / adverseValues.length)
      : null,
  };
  delete finalized._favValues;
  delete finalized._adverseValues;
  finalized.recommendation = buildRecommendation(finalized);
  return finalized;
}

function shouldExcludeTrade(trade = {}, options = {}) {
  const since = toDate(options.since || DEFAULT_SINCE);
  const openedAt = toDate(trade.openedAt || trade.opened_at);
  if (!openedAt || (since && openedAt < since)) return true;

  const excludedDays = options.excludeSuspectDays === false
    ? []
    : (options.excludedDays || DEFAULT_EXCLUDED_DAYS);
  return excludedDays.includes(dateKey(openedAt));
}

function buildTradeSummary(scope, trade = {}) {
  const preferred = getPreferredCaptureSummary(trade);
  const summary = preferred.summary;
  return {
    id: trade._id || trade.id || trade.positionDbId || null,
    scope,
    openedAt: toDate(trade.openedAt || trade.opened_at)?.toISOString() || null,
    closedAt: toDate(trade.closedAt || trade.closed_at)?.toISOString() || null,
    symbol: trade.symbol || getPositionSnapshot(trade).symbol || null,
    strategy: trade.strategy || getPositionSnapshot(trade).strategy || null,
    timeframe: getTradeTimeframe(trade),
    classification: preferred.classification || null,
    maxFavourableAfterBeR: summary.favourableAfterExitR ?? summary.maxFavourableAfterBeR ?? null,
    maxAdverseAfterBeR: summary.adverseAfterExitR ?? summary.maxAdverseAfterBeR ?? null,
    exitProtectionType: summary.exitProtectionType || getPostExitCapture(trade).exitProtectionType || null,
    realizedRMultiple: trade.realizedRMultiple ?? null,
    exitReason: trade.exitReason || null,
  };
}

function buildPostBeCandleAuditReportFromTrades({ paperTrades = [], liveTrades = [] } = {}, options = {}) {
  const since = options.since || DEFAULT_SINCE;
  const groups = new Map();
  const classifiedTrades = {
    BE_TOO_EARLY_CONTINUED: [],
    BE_MISSED_RUNNER: [],
    BE_PROTECTED_GOOD: [],
    BE_NO_VALUE: [],
    BE_DATA_INSUFFICIENT: [],
  };
  const coverage = {
    totalClosedTrades: 0,
    beTriggeredTrades: 0,
    postBeCapturedTrades: 0,
    excludedSuspectDayTrades: 0,
  };

  const scopedRows = [
    ...paperTrades.map((trade) => ({ scope: 'paper', trade })),
    ...liveTrades.map((trade) => ({ scope: 'live', trade })),
  ];

  scopedRows.forEach(({ scope, trade }) => {
    if (shouldExcludeTrade(trade, options)) {
      if (DEFAULT_EXCLUDED_DAYS.includes(dateKey(trade.openedAt || trade.opened_at))) {
        coverage.excludedSuspectDayTrades += 1;
      }
      return;
    }

    const key = getStrategyKey(scope, trade);
    if (!groups.has(key)) groups.set(key, createGroupRow(key));
    const row = groups.get(key);
    const preferred = getPreferredCaptureSummary(trade);
    const captureSummary = preferred.summary;
    const beTriggered = hasBreakevenTriggered(trade);
    const captureCoverage = getCaptureCoverage(trade);
    const captured = captureCoverage.captured;

    coverage.totalClosedTrades += 1;
    row.totalClosedTrades += 1;

    if (beTriggered) {
      coverage.beTriggeredTrades += 1;
      row.beTriggeredTrades += 1;
    }
    if (captured) {
      coverage.postBeCapturedTrades += 1;
      row.postBeCapturedTrades += 1;
    }

    const classification = preferred.classification || null;
    const bucket = classifyBucket(classification);
    if (bucket) row[bucket] += 1;
    if (classifiedTrades[classification]) {
      classifiedTrades[classification].push(buildTradeSummary(scope, trade));
    }

    const favR = Number(captureSummary.favourableAfterExitR ?? captureSummary.maxFavourableAfterBeR);
    if (Number.isFinite(favR)) row._favValues.push(favR);
    const adverseR = Number(captureSummary.adverseAfterExitR ?? captureSummary.maxAdverseAfterBeR);
    if (Number.isFinite(adverseR)) row._adverseValues.push(adverseR);
  });

  const strategyRows = [...groups.values()]
    .map(finalizeGroup)
    .sort((left, right) => (
      right.beTriggeredTrades - left.beTriggeredTrades
      || right.totalClosedTrades - left.totalClosedTrades
      || left.strategyKey.localeCompare(right.strategyKey)
    ));

  return {
    generatedAt: new Date().toISOString(),
    dataSource: 'VPS-primary local NeDB',
    since,
    excludedDays: options.excludeSuspectDays === false ? [] : (options.excludedDays || DEFAULT_EXCLUDED_DAYS),
    summary: {
      ...coverage,
      captureCoverageRate: coverage.beTriggeredTrades > 0
        ? roundNumber(coverage.postBeCapturedTrades / coverage.beTriggeredTrades)
        : null,
      strategyKeyCount: strategyRows.length,
    },
    coverage: strategyRows.map((row) => ({
      strategyKey: row.strategyKey,
      totalClosedTrades: row.totalClosedTrades,
      beTriggeredTrades: row.beTriggeredTrades,
      postBeCapturedTrades: row.postBeCapturedTrades,
      captureCoverageRate: row.captureCoverageRate,
    })),
    classifiedTrades,
    strategyRecommendations: strategyRows,
  };
}

function escapeCsv(value) {
  if (value == null) return '';
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function buildCsv(rows) {
  const headers = [
    'strategyKey',
    'totalClosedTrades',
    'beTriggeredTrades',
    'postBeCapturedTrades',
    'captureCoverageRate',
    'beTooEarlyCount',
    'missedRunnerCount',
    'protectedGoodCount',
    'noValueCount',
    'dataInsufficientCount',
    'avgPostBeMaxFavourableR',
    'avgPostBeMaxAdverseR',
    'recommendation',
  ];
  const body = rows.map((row) => headers.map((header) => escapeCsv(row[header])).join(','));
  return [headers.join(','), ...body].join('\r\n');
}

function markdownTable(headers, rows) {
  const headerLine = `| ${headers.join(' | ')} |`;
  const divider = `| ${headers.map(() => '---').join(' | ')} |`;
  const lines = rows.map((row) => `| ${headers.map((header) => row[header] ?? '').join(' | ')} |`);
  return [headerLine, divider, ...lines].join('\n');
}

function buildMarkdown(report) {
  const sections = [];
  sections.push(`# Post-BE Candle Audit ${report.generatedAt.slice(0, 10)}`);
  sections.push('## Summary');
  sections.push(markdownTable(
    ['totalClosedTrades', 'beTriggeredTrades', 'postBeCapturedTrades', 'captureCoverageRate', 'excludedSuspectDayTrades'],
    [report.summary]
  ));
  sections.push('## BE Capture Coverage');
  sections.push(markdownTable(
    ['strategyKey', 'totalClosedTrades', 'beTriggeredTrades', 'postBeCapturedTrades', 'captureCoverageRate'],
    report.coverage
  ));

  [
    'BE_TOO_EARLY_CONTINUED',
    'BE_MISSED_RUNNER',
    'BE_PROTECTED_GOOD',
    'BE_DATA_INSUFFICIENT',
  ].forEach((classification) => {
    sections.push(`## ${classification} trades`);
    sections.push(markdownTable(
      ['scope', 'openedAt', 'symbol', 'strategy', 'timeframe', 'exitProtectionType', 'maxFavourableAfterBeR', 'maxAdverseAfterBeR', 'exitReason'],
      report.classifiedTrades[classification]
    ));
  });

  sections.push('## Strategy-level BE recommendation');
  sections.push(markdownTable(
    ['strategyKey', 'beTriggeredTrades', 'postBeCapturedTrades', 'beTooEarlyCount', 'missedRunnerCount', 'protectedGoodCount', 'dataInsufficientCount', 'recommendation'],
    report.strategyRecommendations
  ));
  return `${sections.join('\n\n')}\n`;
}

async function readClosedTrades(db) {
  return await db.find({ status: 'CLOSED' }).sort({ openedAt: 1 });
}

function parseArgs(argv = process.argv.slice(2)) {
  return argv.reduce((options, arg) => {
    if (arg.startsWith('--since=')) {
      options.since = arg.slice('--since='.length);
    } else if (arg === '--include-suspect-day') {
      options.excludeSuspectDays = false;
    }
    return options;
  }, { since: DEFAULT_SINCE, excludeSuspectDays: true });
}

async function runCli() {
  const options = parseArgs();
  const [paperTrades, liveTrades] = await Promise.all([
    readClosedTrades(tradeLogDb),
    readClosedTrades(tradesDb),
  ]);
  const report = buildPostBeCandleAuditReportFromTrades({ paperTrades, liveTrades }, options);
  const reportDate = new Date().toISOString().slice(0, 10);
  const reportsDir = path.resolve(process.cwd(), 'reports');
  fs.mkdirSync(reportsDir, { recursive: true });

  const basePath = path.join(reportsDir, `post-be-candle-audit-${reportDate}`);
  fs.writeFileSync(`${basePath}.json`, `${JSON.stringify(report, null, 2)}\n`);
  fs.writeFileSync(`${basePath}.csv`, `${buildCsv(report.strategyRecommendations)}\n`);
  fs.writeFileSync(`${basePath}.md`, buildMarkdown(report));

  console.log('[POST-BE AUDIT]');
  console.log(`Markdown: ${basePath}.md`);
  console.log(`JSON: ${basePath}.json`);
  console.log(`CSV: ${basePath}.csv`);
  console.log(`Closed trades: ${report.summary.totalClosedTrades}`);
  console.log(`BE triggered: ${report.summary.beTriggeredTrades}`);
  console.log(`Captured: ${report.summary.postBeCapturedTrades}`);
}

if (require.main === module) {
  runCli().catch((err) => {
    console.error(`[POST-BE AUDIT] Failed: ${err.message}`);
    process.exitCode = 1;
  });
}

module.exports = {
  DEFAULT_EXCLUDED_DAYS,
  DEFAULT_SINCE,
  buildPostBeCandleAuditReportFromTrades,
  shouldExcludeTrade,
};
