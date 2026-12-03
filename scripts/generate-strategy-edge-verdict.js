const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const REPORTS_DIR = path.resolve(__dirname, '..', 'reports');
const OUT_JSON = path.join(REPORTS_DIR, 'strategy-edge-verdict.json');
const OUT_MD = path.join(REPORTS_DIR, 'strategy-edge-verdict.md');
const OUT_CSV = path.join(REPORTS_DIR, 'strategy-edge-verdict.csv');
const OUT_PROMOTE = path.join(REPORTS_DIR, 'promote-to-paper-list.json');
const OUT_PAPER_READY = path.join(REPORTS_DIR, 'paper-ready-list.json');
const OUT_LIVE = path.join(REPORTS_DIR, 'live-candidate-list.json');
const OUT_ARCHIVE = path.join(REPORTS_DIR, 'archive-no-edge-list.json');
const OUT_REWORK = path.join(REPORTS_DIR, 'needs-rework-list.json');
const OUT_MANUAL_THESIS = path.join(REPORTS_DIR, 'needs-manual-thesis-list.json');
const OUT_STATE = path.join(REPORTS_DIR, 'symbolcustom-rework-state.json');

const VERDICTS = Object.freeze({
  PAPER_READY: 'PAPER_READY',
  PROMOTE_TO_PAPER: 'PROMOTE_TO_PAPER',
  LIVE_CANDIDATE: 'LIVE_CANDIDATE',
  ARCHIVE: 'ARCHIVE',
  ARCHIVE_NO_EDGE: 'ARCHIVE_NO_EDGE',
  LIVE_BLOCKED: 'LIVE_BLOCKED',
  REWORK: 'REWORK',
  NEEDS_REWORK: 'NEEDS_REWORK',
  NEEDS_MANUAL_THESIS: 'NEEDS_MANUAL_THESIS',
});

const COMPLETED_VERDICTS = Object.freeze([
  VERDICTS.PAPER_READY,
  VERDICTS.PROMOTE_TO_PAPER,
  VERDICTS.LIVE_CANDIDATE,
  VERDICTS.ARCHIVE,
  VERDICTS.ARCHIVE_NO_EDGE,
  VERDICTS.LIVE_BLOCKED,
  VERDICTS.NEEDS_MANUAL_THESIS,
]);

const REWORK_VERDICTS = Object.freeze([
  VERDICTS.REWORK,
  VERDICTS.NEEDS_REWORK,
]);

const CHANGE_TRACKING_FILES = Object.freeze([
  'scripts/generate-strategy-edge-verdict.js',
  'src/config/defaultSymbolCustoms.js',
  'src/config/strategyExecution.js',
  'src/config/strategyParameters.js',
  'src/services/symbolCustomLivePromotionService.js',
  'src/strategies/BaseStrategy.js',
  'src/strategies/BreakoutStrategy.js',
  'src/strategies/MeanReversionStrategy.js',
  'src/strategies/MomentumStrategy.js',
  'src/strategies/MultiTimeframeStrategy.js',
  'src/strategies/TrendFollowingStrategy.js',
  'src/strategies/VolumeFlowHybridStrategy.js',
  'src/symbolCustom/BaseSymbolCustom.js',
  'src/symbolCustom/registry.js',
  'src/symbolCustom/logics/IndexOpeningRangeMomentumBase.js',
  'src/symbolCustom/logics/Nas100IndexOpeningRangeMomentumV1.js',
  'src/symbolCustom/logics/Nas100IndexOpeningRangeMomentumV2.js',
  'src/symbolCustom/logics/OilBreakoutRetestBase.js',
  'src/symbolCustom/logics/PlaceholderSymbolCustom.js',
  'src/symbolCustom/logics/Us30IndexOpeningRangeMomentumV1.js',
  'src/symbolCustom/logics/Us30OpeningRangeFailedBreakoutFadeV1.js',
  'src/symbolCustom/logics/UsdjpyJpyMacroReversalV1.js',
  'src/symbolCustom/logics/XagusdVolTargetTrendV1.js',
  'src/symbolCustom/logics/XauusdEma50PullbackTrendV1.js',
  'src/symbolCustom/logics/XauusdMicrostructureScalpV1.js',
  'src/symbolCustom/logics/XauusdVolumeFlowBreakoutNyV1.js',
  'src/symbolCustom/logics/XauusdVolumeProfileStrategyV1.js',
  'src/symbolCustom/logics/XbrusdOilBreakoutRetestV1.js',
  'src/symbolCustom/logics/XbrusdOilLongRetestSessionV2.js',
  'src/symbolCustom/logics/XtiusdOilBreakoutRetestV1.js',
  'src/utils/backtestCostModel.js',
  'tests/optimizer-selection-script-safety.test.js',
  'tests/strategy-edge-verdict-state.test.js',
  'tests/symbol-custom-seed-service.test.js',
  'tests/backtest-cost-model.test.js',
]);

const REQUIRED_FILES = Object.freeze([
  'optimizer-strategy-selection-normal-2026-06-19.json',
  'paper-enabled-normal-simulated-backtest-2026-06-18.json',
  'paper-enabled-symbolcustom-current-simulated-backtest-2026-06-18.json',
  'symbolcustom-live-readiness-evidence-2026-06-19.json',
  'symbolcustom-live-readiness-action-report-2026-06-19.json',
  'symbolcustom-live-readiness-progress-2026-06-19.json',
  'xtiusd-current-config-exact-backtest-2026-06-19.json',
  'xtiusd-oil-breakout-retest-current-grid-2026-06-19.json',
  'xauusd-ema50-current-config-exact-backtest-2026-06-19.json',
  'xauusd-ema50-paper-live-trade-sample-2026-06-19.json',
  'nas100-index-opening-range-core-closed-candle-grid-2026-06-19.json',
  'nas100-index-opening-range-volume-closed-candle-grid-2026-06-19.json',
  'nas100-index-opening-range-momentum-v2-validation-2026-06-21.json',
  'nas100-trend-pullback-continuation-v1-management-aligned-validation-2026-06-23.json',
  'nas100-trend-pullback-continuation-v1-management-diagnostics-2026-06-23.json',
  'us30-failed-breakout-fade-grid-selected-current-2026-06-19.json',
  'xauusd-volume-flow-exit-risk-grid-2026-06-06.json',
  'xauusd-volume-flow-trade-diagnostics-2026-06-06.json',
  'xauusd-volume-profile-live-gate-focused-grid-2026-06-06.json',
  'xauusd-volume-profile-live-gate-session-quality-grid-2026-06-06.json',
  'xagusd-vol-target-trend-validation-2026-06-04.json',
  'usdjpy-current-extended-validation-2026-06-05.json',
  'usdjpy-macro-reversal-long-window-validation-2026-06-05.json',
  'post-be-candle-audit-2026-06-14.json',
]);

const DEFAULT_SYMBOL_CUSTOM_CONFIGS = Object.freeze([
  {
    symbol: 'USDJPY',
    name: 'USDJPY_JPY_MACRO_REVERSAL_V1',
    logicName: 'USDJPY_JPY_MACRO_REVERSAL_V1',
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    allowLive: false,
    isPrimaryLive: false,
    timeframes: { setupTimeframe: '15m', entryTimeframe: '5m', higherTimeframe: '1h' },
  },
  {
    symbol: 'XAUUSD',
    name: 'XAUUSD_VOLUME_FLOW_BREAKOUT_NY_V1',
    logicName: 'XAUUSD_VOLUME_FLOW_BREAKOUT_NY_V1',
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    allowLive: false,
    isPrimaryLive: false,
    timeframes: { setupTimeframe: '5m', entryTimeframe: '5m', higherTimeframe: '15m' },
  },
  {
    symbol: 'XAUUSD',
    name: 'XAUUSD_EMA50_PULLBACK_TREND_V1',
    logicName: 'XAUUSD_EMA50_PULLBACK_TREND_V1',
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    allowLive: false,
    isPrimaryLive: false,
    timeframes: { setupTimeframe: '30m', entryTimeframe: '30m', higherTimeframe: '30m' },
  },
  {
    symbol: 'XAUUSD',
    name: 'XAUUSD_VOLUME_PROFILE_STRATEGY_V1',
    logicName: 'XAUUSD_VOLUME_PROFILE_STRATEGY_V1',
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    allowLive: false,
    isPrimaryLive: false,
    timeframes: { setupTimeframe: '5m', entryTimeframe: '1m', higherTimeframe: '15m' },
  },
  {
    symbol: 'XAUUSD',
    name: 'XAUUSD_MICROSTRUCTURE_SCALP_V1',
    logicName: 'XAUUSD_MICROSTRUCTURE_SCALP_V1',
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    allowLive: false,
    isPrimaryLive: false,
    timeframes: { setupTimeframe: '5m', entryTimeframe: '1m', higherTimeframe: '15m' },
  },
  {
    symbol: 'XTIUSD',
    name: 'XTIUSD_OIL_BREAKOUT_RETEST_V1',
    logicName: 'XTIUSD_OIL_BREAKOUT_RETEST_V1',
    status: 'paper_testing',
    paperEnabled: true,
    liveEnabled: false,
    allowLive: false,
    isPrimaryLive: false,
    timeframes: { setupTimeframe: '1h', entryTimeframe: '5m', higherTimeframe: '4h' },
  },
  {
    symbol: 'XBRUSD',
    name: 'XBRUSD_OIL_LONG_RETEST_SESSION_V2',
    logicName: 'XBRUSD_OIL_LONG_RETEST_SESSION_V2',
    status: 'paper_testing',
    paperEnabled: true,
    liveEnabled: false,
    allowLive: false,
    isPrimaryLive: false,
    timeframes: { setupTimeframe: '1h', entryTimeframe: '5m', higherTimeframe: '4h' },
  },
  {
    symbol: 'XAGUSD',
    name: 'XAGUSD_VOL_TARGET_TREND_V1',
    logicName: 'XAGUSD_VOL_TARGET_TREND_V1',
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    allowLive: false,
    isPrimaryLive: false,
    timeframes: { setupTimeframe: '1h', entryTimeframe: '1h', higherTimeframe: '4h' },
  },
  {
    symbol: 'US30',
    name: 'US30_INDEX_OPENING_RANGE_MOMENTUM_V1',
    logicName: 'US30_INDEX_OPENING_RANGE_MOMENTUM_V1',
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    allowLive: false,
    isPrimaryLive: false,
    timeframes: { setupTimeframe: '15m', entryTimeframe: '5m', higherTimeframe: '1h' },
  },
  {
    symbol: 'NAS100',
    name: 'NAS100_INDEX_OPENING_RANGE_MOMENTUM_V1',
    logicName: 'NAS100_INDEX_OPENING_RANGE_MOMENTUM_V1',
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    allowLive: false,
    isPrimaryLive: false,
    timeframes: { setupTimeframe: '15m', entryTimeframe: '5m', higherTimeframe: '1h' },
  },
  {
    symbol: 'NAS100',
    name: 'NAS100_INDEX_OPENING_RANGE_MOMENTUM_V2',
    logicName: 'NAS100_INDEX_OPENING_RANGE_MOMENTUM_V2',
    status: 'paper_testing',
    paperEnabled: true,
    liveEnabled: false,
    allowLive: false,
    isPrimaryLive: false,
    timeframes: { setupTimeframe: '15m', entryTimeframe: '5m', higherTimeframe: '1h' },
  },
  {
    symbol: 'NAS100',
    name: 'NAS100_TREND_PULLBACK_CONTINUATION_V1',
    logicName: 'NAS100_TREND_PULLBACK_CONTINUATION_V1',
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    allowLive: false,
    isPrimaryLive: false,
    timeframes: { setupTimeframe: '15m', entryTimeframe: '5m', higherTimeframe: '1h' },
  },  {
    symbol: 'US30',
    name: 'US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V1',
    logicName: 'US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V1',
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    allowLive: false,
    isPrimaryLive: false,
    timeframes: { setupTimeframe: '15m', entryTimeframe: '5m', higherTimeframe: '1h' },
  },
  {
    symbol: 'GBPJPY',
    name: 'GBPJPY_VOLATILITY_BREAKOUT_V1',
    logicName: 'PLACEHOLDER_SYMBOL_CUSTOM',
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    allowLive: false,
    isPrimaryLive: false,
    timeframes: { setupTimeframe: '15m', entryTimeframe: '5m', higherTimeframe: '1h' },
  },
  {
    symbol: 'AUDUSD',
    name: 'AUDUSD_SESSION_PULLBACK_V1',
    logicName: 'PLACEHOLDER_SYMBOL_CUSTOM',
    status: 'draft',
    paperEnabled: false,
    liveEnabled: false,
    allowLive: false,
    isPrimaryLive: false,
    timeframes: { setupTimeframe: '15m', entryTimeframe: '5m', higherTimeframe: '1h' },
  },
]);

function readJson(file) {
  const absolute = path.join(REPORTS_DIR, file);
  if (!fs.existsSync(absolute)) return null;
  return JSON.parse(fs.readFileSync(absolute, 'utf8'));
}

function readJsonFile(file) {
  if (!file || !fs.existsSync(file)) return null;
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function stableStringify(value) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((entry) => stableStringify(entry)).join(',')}]`;
  }
  return `{${Object.keys(value).sort().map((key) => (
    `${JSON.stringify(key)}:${stableStringify(value[key])}`
  )).join(',')}}`;
}

function hashValue(value) {
  return crypto.createHash('sha256').update(stableStringify(value)).digest('hex');
}

function hashFileIfExists(relativeFile) {
  const absolute = path.resolve(__dirname, '..', relativeFile.replace(/^reports[\\/]/, 'reports/'));
  if (!fs.existsSync(absolute)) {
    return { file: relativeFile, exists: false, hash: null };
  }
  return {
    file: relativeFile,
    exists: true,
    hash: crypto.createHash('sha256').update(fs.readFileSync(absolute)).digest('hex'),
  };
}

function strategyKeyFor(row = {}) {
  return [
    row.type || 'unknown',
    row.symbol || 'UNKNOWN_SYMBOL',
    row.strategy || 'UNKNOWN_STRATEGY',
    row.timeframe || 'NO_TIMEFRAME',
  ].join('|');
}

function verdictHashFor(row = {}) {
  return hashValue({
    type: row.type,
    strategy: row.strategy,
    symbol: row.symbol,
    timeframe: row.timeframe,
    currentStatus: row.currentStatus,
    paperEnabled: row.paperEnabled,
    liveEnabled: row.liveEnabled,
    allowLive: row.allowLive,
    isPrimaryLive: row.isPrimaryLive,
    backtestSummary: row.backtestSummary,
    costSensitivityResult: row.costSensitivityResult,
    walkForwardOutOfSampleResult: row.walkForwardOutOfSampleResult,
    paperDemoConsistency: row.paperDemoConsistency,
    suggestedRiskPerTrade: row.suggestedRiskPerTrade,
    finalVerdict: row.finalVerdict,
    reasons: row.reasons,
    riskNotes: row.riskNotes,
    evidenceFiles: row.evidenceFiles,
    notes: row.notes,
  });
}

function changeFingerprintFor(row = {}) {
  const evidenceFiles = (row.evidenceFiles || []).map((file) => file.replace(/\\/g, '/'));
  const trackedFiles = [...new Set([...CHANGE_TRACKING_FILES, ...evidenceFiles])].sort();
  return hashValue({
    strategyKey: strategyKeyFor(row),
    trackedFiles: trackedFiles.map(hashFileIfExists),
  });
}

function withIdentity(row = {}) {
  return {
    ...row,
    strategyKey: row.strategyKey || strategyKeyFor(row),
    verdictHash: row.verdictHash || verdictHashFor(row),
    changeFingerprint: row.changeFingerprint || changeFingerprintFor(row),
  };
}

function createEmptyState(nowIso = new Date().toISOString()) {
  return {
    schemaVersion: 1,
    updatedAt: nowIso,
    completedVerdicts: [...COMPLETED_VERDICTS],
    reworkVerdicts: [...REWORK_VERDICTS],
    strategies: {},
    telegram: {
      sent: {},
    },
    warnings: [],
  };
}

function normalizeState(rawState, nowIso = new Date().toISOString()) {
  const state = rawState && typeof rawState === 'object' ? rawState : {};
  return {
    schemaVersion: 1,
    updatedAt: state.updatedAt || nowIso,
    completedVerdicts: [...COMPLETED_VERDICTS],
    reworkVerdicts: [...REWORK_VERDICTS],
    strategies: state.strategies && typeof state.strategies === 'object' ? state.strategies : {},
    telegram: {
      sent: state.telegram?.sent && typeof state.telegram.sent === 'object' ? state.telegram.sent : {},
    },
    warnings: Array.isArray(state.warnings) ? state.warnings : [],
  };
}

function latestReportRows(report) {
  return Array.isArray(report?.rows) ? report.rows.map(withIdentity) : [];
}

function applyStateCache(rows, previousReport, rawState, options = {}) {
  const nowIso = options.nowIso || new Date().toISOString();
  const state = normalizeState(rawState, nowIso);
  const previousByKey = new Map(latestReportRows(previousReport).map((row) => [row.strategyKey, row]));
  const completed = new Set(COMPLETED_VERDICTS);
  const rework = new Set(REWORK_VERDICTS);

  const processedRows = rows.map((inputRow) => {
    const currentRow = withIdentity(inputRow);
    const previousRow = previousByKey.get(currentRow.strategyKey);
    const stateEntry = state.strategies[currentRow.strategyKey] || {};
    const previousVerdict = previousRow?.finalVerdict || stateEntry.finalVerdict;
    const previousHash = previousRow?.verdictHash || stateEntry.verdictHash;
    const previousFingerprint = stateEntry.changeFingerprint || previousRow?.changeFingerprint;
    const unchanged = previousHash === currentRow.verdictHash
      && previousFingerprint === currentRow.changeFingerprint;

    let outputRow = currentRow;
    let scanStatus = 'SCANNED_NEW';
    let skipped = false;

    if (completed.has(previousVerdict) && unchanged) {
      outputRow = {
        ...previousRow,
        strategyKey: currentRow.strategyKey,
        verdictHash: previousHash,
        changeFingerprint: currentRow.changeFingerprint,
      };
      scanStatus = 'SKIPPED_COMPLETED_UNCHANGED';
      skipped = true;
    } else if (rework.has(previousVerdict) || rework.has(currentRow.finalVerdict)) {
      scanStatus = 'SCANNED_REWORK';
    } else if (previousFingerprint && previousFingerprint !== currentRow.changeFingerprint) {
      scanStatus = 'SCANNED_CHANGED';
    }

    outputRow = {
      ...withIdentity(outputRow),
      scanStatus,
      skippedByStateCache: skipped,
    };

    state.strategies[outputRow.strategyKey] = {
      strategyKey: outputRow.strategyKey,
      type: outputRow.type,
      strategy: outputRow.strategy,
      symbol: outputRow.symbol,
      timeframe: outputRow.timeframe,
      finalVerdict: outputRow.finalVerdict,
      verdictHash: outputRow.verdictHash,
      changeFingerprint: outputRow.changeFingerprint,
      scanStatus,
      lastScannedAt: skipped ? (stateEntry.lastScannedAt || previousReport?.generatedAt || nowIso) : nowIso,
      lastSkippedAt: skipped ? nowIso : stateEntry.lastSkippedAt || null,
    };

    return outputRow;
  });

  state.updatedAt = nowIso;
  return { rows: processedRows, state };
}

function escapeTelegramText(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function buildLiveCandidateTelegramMessage(row) {
  return [
    '[LIVE CANDIDATE]',
    `${escapeTelegramText(row.symbol)} | ${escapeTelegramText(row.strategy)}`,
    'Status: live candidate only',
    'Manual review required before any live use.',
    'No liveEnabled / allowLive / isPrimaryLive changes were made.',
  ].join('\n');
}

function loadNotificationService() {
  try {
    try {
      require('dotenv').config({ path: path.resolve(__dirname, '..', '.env') });
    } catch (_) {
      // Optional for standalone report runs.
    }
    const notificationService = require('../src/services/notificationService');
    if (notificationService && typeof notificationService.init === 'function') {
      notificationService.init();
    }
    return notificationService;
  } catch (error) {
    return null;
  }
}

function isTelegramConfigured(notificationService) {
  if (!notificationService) return false;
  const status = typeof notificationService.getStatus === 'function'
    ? notificationService.getStatus()
    : {};
  return notificationService.enabled === true
    || status.telegramConfigured === true
    || status.enabled === true;
}

async function notifyLiveCandidates(rows, rawState, options = {}) {
  const nowIso = options.nowIso || new Date().toISOString();
  const state = normalizeState(rawState, nowIso);
  const notificationService = options.notificationService || loadNotificationService();
  const warnings = [];
  const sent = [];

  for (const row of rows.map(withIdentity).filter((entry) => entry.finalVerdict === VERDICTS.LIVE_CANDIDATE)) {
    const dedupeKey = `${row.strategyKey}:${row.verdictHash}`;
    if (state.telegram.sent[dedupeKey]) continue;

    if (!isTelegramConfigured(notificationService)) {
      const warning = {
        type: 'telegram_not_configured',
        strategyKey: row.strategyKey,
        verdictHash: row.verdictHash,
        at: nowIso,
      };
      warnings.push(warning);
      state.warnings.push(warning);
      continue;
    }

    try {
      const sender = notificationService.sendTelegram || notificationService.sendTelegramRaw;
      if (typeof sender !== 'function') {
        throw new Error('notificationService has no sendTelegram/sendTelegramRaw function');
      }
      await sender.call(notificationService, buildLiveCandidateTelegramMessage(row));
      state.telegram.sent[dedupeKey] = {
        strategyKey: row.strategyKey,
        strategy: row.strategy,
        symbol: row.symbol,
        verdictHash: row.verdictHash,
        sentAt: nowIso,
        status: 'sent',
      };
      sent.push({ strategyKey: row.strategyKey, verdictHash: row.verdictHash });
    } catch (error) {
      const warning = {
        type: 'telegram_send_failed',
        strategyKey: row.strategyKey,
        verdictHash: row.verdictHash,
        at: nowIso,
        message: error.message,
      };
      warnings.push(warning);
      state.warnings.push(warning);
    }
  }

  state.updatedAt = nowIso;
  return { state, sent, warnings };
}

function round(value, digits = 4) {
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  return Number(number.toFixed(digits));
}

function coalesce(...values) {
  return values.find((value) => value !== undefined && value !== null);
}

function normalizeMetricSummary(summary = {}, initialBalance = null) {
  const trades = coalesce(summary.totalTrades, summary.trades, 0);
  const netProfitMoney = coalesce(summary.netProfitMoney, summary.netPnl, summary.netPnlMoney, null);
  const profitFactor = coalesce(summary.profitFactor, summary.netProfitFactor, null);
  const expectancyPerTrade = coalesce(
    summary.expectancyPerTrade,
    summary.averageNetTradeMoney,
    summary.avgPnl,
    summary.avgR,
    null
  );
  const returnPercent = coalesce(summary.returnPercent, (
    Number.isFinite(Number(netProfitMoney)) && Number.isFinite(Number(initialBalance)) && Number(initialBalance) > 0
      ? (Number(netProfitMoney) / Number(initialBalance)) * 100
      : null
  ));
  const maxDrawdownPercent = coalesce(summary.maxDrawdownPercent, (
    Number.isFinite(Number(summary.maxDrawdown)) && Number.isFinite(Number(initialBalance)) && Number(initialBalance) > 0
      ? (Number(summary.maxDrawdown) / Number(initialBalance)) * 100
      : summary.maxDD
  ));

  return {
    totalTrades: round(trades, 0),
    netProfitMoney: round(netProfitMoney),
    profitFactor: round(profitFactor),
    expectancyPerTrade: round(expectancyPerTrade),
    returnPercent: round(returnPercent),
    maxDrawdownPercent: round(maxDrawdownPercent),
    maxConsecutiveLosses: round(coalesce(summary.maxConsecutiveLosses, summary.maxCL, null), 0),
    profitConcentrationTop1: round(coalesce(summary.profitConcentrationTop1, null)),
    robustScore: round(coalesce(summary.robustScore, null)),
    avgR: round(coalesce(summary.avgR, summary.avgRealizedR, null)),
  };
}

function firstResultSummary(report, label = 'full_window', initialBalance = 500) {
  const result = (report?.results || []).find((entry) => entry.label === label) || report?.results?.[0] || null;
  return result ? normalizeMetricSummary(result.summary || {}, initialBalance) : null;
}

function gridTop(report, label = 'full_window', initialBalance = 500) {
  const candidate = report?.reports?.[0]?.topCandidates?.[0] || null;
  const result = candidate?.results?.find((entry) => entry.label === label) || candidate?.results?.[0] || null;
  if (!candidate || !result) return null;
  return {
    rankInput: candidate.rankInput,
    score: candidate.score,
    parameters: candidate.parameters,
    metrics: normalizeMetricSummary(result.summary || {}, initialBalance),
    resultLabel: result.label,
  };
}

function gridWindow(report, label, initialBalance = 500) {
  const candidate = report?.reports?.[0]?.topCandidates?.[0] || null;
  const result = candidate?.results?.find((entry) => entry.label === label) || null;
  return result ? normalizeMetricSummary(result.summary || {}, initialBalance) : null;
}

function namedCandidateResultSummary(report, symbolCustomName, label = 'full_window', initialBalance = 500) {
  const reportEntry = (report?.reports || []).find((entry) => entry.symbolCustomName === symbolCustomName);
  const candidate = reportEntry?.topCandidates?.[0] || reportEntry?.candidates?.[0] || null;
  const result = candidate?.results?.find((entry) => entry.label === label) || candidate?.results?.[0] || null;
  return result ? normalizeMetricSummary(result.summary || {}, initialBalance) : null;
}

function flagsFromConfig(config = {}) {
  return {
    paperEnabled: config.paperEnabled === true,
    liveEnabled: config.liveEnabled === true,
    allowLive: config.allowLive === true,
    isPrimaryLive: config.isPrimaryLive === true,
  };
}

function statusFromConfig(config = {}) {
  return config.status || 'unknown';
}

function hasLiveRisk(flags = {}) {
  return flags.liveEnabled === true || flags.allowLive === true || flags.isPrimaryLive === true;
}

function archiveReasons(metrics = {}, context = {}) {
  const reasons = [];
  if (metrics.netProfitMoney != null && metrics.netProfitMoney <= 0) reasons.push('netProfitMoney <= 0');
  if (metrics.profitFactor != null && metrics.profitFactor < 1) reasons.push('profitFactor < 1.0');
  if (metrics.expectancyPerTrade != null && metrics.expectancyPerTrade <= 0) reasons.push('expectancyPerTrade <= 0');
  if (context.costSensitivity?.status === 'FAIL') reasons.push('cost stress failed');
  if (context.oos?.status === 'FAIL') reasons.push('walk-forward / OOS failed');
  if (metrics.profitConcentrationTop1 != null && metrics.profitConcentrationTop1 > 0.5) reasons.push('profitConcentrationTop1 > 0.5');
  if (metrics.maxDrawdownPercent != null && metrics.maxDrawdownPercent > 25) reasons.push('maxDrawdownPercent > 25');
  if (metrics.maxConsecutiveLosses != null && metrics.maxConsecutiveLosses > 6) reasons.push('maxConsecutiveLosses > 6');
  if (context.overfit === true) reasons.push('only profitable after narrow / overfit parameter tuning');
  return reasons;
}

function paperEligible(metrics = {}, context = {}) {
  return metrics.netProfitMoney > 0
    && metrics.profitFactor > 1.1
    && metrics.expectancyPerTrade > 0
    && metrics.maxDrawdownPercent <= 20
    && metrics.maxConsecutiveLosses <= 5
    && context.costSensitivity?.status === 'PASS'
    && context.oos?.status !== 'FAIL'
    && context.autoLiveRisk !== true;
}

function liveEligible(metrics = {}, context = {}) {
  return metrics.robustScore >= 70
    && metrics.totalTrades >= 50
    && metrics.profitFactor >= 1.3
    && metrics.expectancyPerTrade > 0
    && metrics.returnPercent > 0
    && metrics.maxDrawdownPercent <= 15
    && metrics.maxConsecutiveLosses <= 3
    && metrics.profitConcentrationTop1 != null
    && metrics.profitConcentrationTop1 <= 0.5
    && context.costSensitivity?.status === 'PASS'
    && context.oos?.status !== 'FAIL'
    && context.paperDemoConsistent === true
    && context.autoLiveRisk !== true
    && !context.warningFlags?.some((flag) => ['VERY_SMALL_SAMPLE', 'LOW_EXPECTANCY', 'HIGH_DRAWDOWN'].includes(flag));
}

function makeVerdict(metrics, context = {}) {
  if (context.manualThesisRequired === true) {
    return {
      finalVerdict: VERDICTS.NEEDS_MANUAL_THESIS,
      reasons: [
        ...(context.manualThesisReasons || []),
        'no remaining safe automatic parameter rework path under current evidence',
      ],
    };
  }

  if (context.paperReady === true) {
    return {
      finalVerdict: VERDICTS.PAPER_READY,
      reasons: [
        ...(context.paperReadyReasons || []),
        'paper/demo observation may continue, but live-candidate gates are not satisfied',
      ],
    };
  }

  if (context.liveCandidate === true) {
    return {
      finalVerdict: VERDICTS.LIVE_CANDIDATE,
      reasons: [
        ...(context.liveCandidateReasons || []),
        'manual review required; no live flags are changed by this report',
      ],
    };
  }

  const hardArchiveReasons = archiveReasons(metrics, context);
  if (context.forceNeedsRework === true) {
    return {
      finalVerdict: VERDICTS.NEEDS_REWORK,
      reasons: [
        ...(context.forceNeedsReworkReasons || []),
        ...hardArchiveReasons,
        'active research candidate remains disabled until all promotion gates pass',
      ],
    };
  }
  if (hardArchiveReasons.length) {
    return { finalVerdict: context.archiveVerdict || VERDICTS.ARCHIVE_NO_EDGE, reasons: hardArchiveReasons };
  }
  if (liveEligible(metrics, context)) {
    return { finalVerdict: VERDICTS.LIVE_CANDIDATE, reasons: ['meets strict live-candidate gates'] };
  }
  if (paperEligible(metrics, context)) {
    return { finalVerdict: VERDICTS.PROMOTE_TO_PAPER, reasons: ['meets paper/demo gates but not live-candidate gates'] };
  }
  return {
    finalVerdict: VERDICTS.NEEDS_REWORK,
    reasons: [
      ...(context.autoLiveRisk ? ['current flags create live risk; manual review/demotion required before paper-only observation'] : []),
      ...(context.costSensitivity?.status === 'NOT_AVAILABLE' ? ['cost stress evidence is missing'] : []),
      ...(context.oos?.status === 'NOT_AVAILABLE' ? ['walk-forward / OOS evidence is missing'] : []),
      ...(metrics.totalTrades != null && metrics.totalTrades < 50 ? ['sample below live-candidate threshold'] : []),
      ...(metrics.maxDrawdownPercent != null && metrics.maxDrawdownPercent > 20 ? ['maxDrawdownPercent above paper threshold'] : []),
      ...(metrics.maxConsecutiveLosses != null && metrics.maxConsecutiveLosses > 5 ? ['maxConsecutiveLosses above paper threshold'] : []),
      ...(context.paperDemoConsistent === false ? ['paper/demo sample does not yet confirm backtest'] : []),
      'does not satisfy promotion gates',
    ],
  };
}

function rowBase({ type, strategy, symbol, timeframe, status, flags, metrics, context, evidenceFiles, notes }) {
  const normalizedMetrics = metrics || {
    totalTrades: 0,
    netProfitMoney: null,
    profitFactor: null,
    expectancyPerTrade: null,
    returnPercent: null,
    maxDrawdownPercent: null,
    maxConsecutiveLosses: null,
    profitConcentrationTop1: null,
    robustScore: null,
    avgR: null,
  };
  const verdict = makeVerdict(normalizedMetrics, context);
  return {
    type,
    strategy,
    symbol,
    timeframe,
    currentStatus: status,
    paperEnabled: flags.paperEnabled,
    liveEnabled: flags.liveEnabled,
    allowLive: flags.allowLive,
    isPrimaryLive: flags.isPrimaryLive,
    backtestSummary: normalizedMetrics,
    costSensitivityResult: context.costSensitivity,
    walkForwardOutOfSampleResult: context.oos,
    paperDemoConsistency: context.paperDemoConsistent,
    suggestedRiskPerTrade: context.suggestedRiskPerTrade ?? null,
    moduleBreakdown: context.moduleBreakdown || null,
    directionControl: context.directionControl || { mode: 'audit-only', note: 'not used for execution decisions' },
    finalVerdict: verdict.finalVerdict,
    reasons: verdict.reasons,
    riskNotes: context.riskNotes || [],
    evidenceFiles,
    notes: notes || [],
  };
}

function buildNormalRows() {
  const optimizer = readJson('optimizer-strategy-selection-normal-2026-06-19.json');
  const paper = readJson('paper-enabled-normal-simulated-backtest-2026-06-18.json');
  const paperByKey = new Map((paper?.results || []).map((entry) => [`${entry.strategy}:${entry.symbol}:${entry.timeframe}`, entry]));
  return (optimizer?.results || []).map((entry) => {
    const metrics = normalizeMetricSummary(entry.summary || {}, 10000);
    const key = `${entry.strategy}:${entry.symbol}:${entry.timeframe}`;
    const paperEntry = paperByKey.get(key);
    const selection = entry.selection || {};
    const costPassed = entry.costStressResult?.passed === true || entry.costRobust === true || selection.costStressPassed === true;
    const costKnown = entry.costStressResult || entry.costRobust != null || selection.costStressPassed != null;
    const oosFail = entry.walkForwardAssessment?.assessment === 'FAIL'
      || entry.selection?.reasons?.some((reason) => /walk-forward|Out-of-sample/i.test(reason));
    const context = {
      costSensitivity: {
        status: costKnown ? (costPassed ? 'PASS' : 'FAIL') : 'NOT_AVAILABLE',
        detail: entry.costStressResult ? 'default + spread/slippage/commission stress in optimizer report' : 'not supplied',
      },
      oos: {
        status: oosFail ? 'FAIL' : (entry.walkForwardStatus === 'completed' ? 'PASS' : 'NOT_AVAILABLE'),
        detail: entry.walkForwardStatus || 'not supplied',
      },
      overfit: selection.overfittingRisk === 'HIGH',
      warningFlags: selection.warningFlags || [],
      suggestedRiskPerTrade: entry.suggestedRiskPerTrade ?? entry.recommendation?.suggestedRiskPerTrade ?? null,
      riskNotes: [
        ...(entry.riskNotes || []),
        ...(paperEntry?.summary?.warnings || []).map((warning) => `paper/demo warning: ${warning}`),
      ],
      paperDemoConsistent: paperEntry ? paperEntry.summary?.netProfitMoney > 0 && paperEntry.summary?.profitFactor >= 1 : null,
      autoLiveRisk: false,
      directionControl: {
        mode: 'audit-only',
        summary: entry.summary?.directionControl || null,
      },
    };
    return rowBase({
      type: 'normal_strategy',
      strategy: entry.strategy,
      symbol: entry.symbol,
      timeframe: entry.timeframe,
      status: entry.bucket || entry.baseBucket || 'unknown',
      flags: { paperEnabled: entry.bucket === 'PAPER_ONLY', liveEnabled: false, allowLive: false, isPrimaryLive: false },
      metrics,
      context,
      evidenceFiles: [
        'reports/optimizer-strategy-selection-normal-2026-06-19.json',
        paperEntry ? 'reports/paper-enabled-normal-simulated-backtest-2026-06-18.json' : null,
      ].filter(Boolean),
      notes: entry.selectionReasons || entry.selection?.reasons || [],
    });
  });
}

function collectCurrentSymbolCustomConfigs() {
  const defaults = DEFAULT_SYMBOL_CUSTOM_CONFIGS.map((entry) => ({ ...entry, id: null, source: 'defaultSymbolCustoms' }));
  const evidence = readJson('symbolcustom-live-readiness-evidence-2026-06-19.json');
  const liveConfigs = [];
  for (const symbol of Object.values(evidence?.bySymbol || {})) {
    for (const config of symbol.configs || []) {
      liveConfigs.push({
        id: config.id,
        symbol: config.symbol,
        name: config.name,
        logicName: config.logicName,
        status: config.status,
        paperEnabled: config.paperEnabled,
        liveEnabled: config.liveEnabled,
        allowLive: config.allowLive,
        isPrimaryLive: config.isPrimaryLive,
        timeframes: {
          setupTimeframe: config.timeframes?.setupTimeframe,
          entryTimeframe: config.timeframes?.entryTimeframe,
          higherTimeframe: config.timeframes?.higherTimeframe,
        },
        source: 'symbolcustom-live-readiness-evidence',
      });
    }
  }
  const byKey = new Map();
  for (const config of [...defaults, ...liveConfigs]) {
    byKey.set(config.name, { ...(byKey.get(config.name) || {}), ...config });
  }
  return [...byKey.values()];
}

function symbolCustomEvidence(name) {
  const exactXti = readJson('xtiusd-current-config-exact-backtest-2026-06-19.json');
  const xtiGrid = readJson('xtiusd-oil-breakout-retest-current-grid-2026-06-19.json');
  const xbrV1Grid = readJson('oil-breakout-retest-grid-xbrusd-2026-06-15.json');
  const xauEma = readJson('xauusd-ema50-current-config-exact-backtest-2026-06-19.json');
  const xauSample = readJson('xauusd-ema50-paper-live-trade-sample-2026-06-19.json');
  const nasCore = readJson('nas100-index-opening-range-core-closed-candle-grid-2026-06-19.json');
  const nasVolume = readJson('nas100-index-opening-range-volume-closed-candle-grid-2026-06-19.json');
  const nasV2 = readJson('nas100-index-opening-range-momentum-v2-validation-2026-06-21.json');
  const nasTrend = readJson('nas100-trend-pullback-continuation-v1-management-aligned-validation-2026-06-23.json');
  const nasTrendDiagnostics = readJson('nas100-trend-pullback-continuation-v1-management-diagnostics-2026-06-23.json');
  const us30Fade = readJson('us30-failed-breakout-fade-grid-selected-current-2026-06-19.json');
  const vfhDiag = readJson('xauusd-volume-flow-trade-diagnostics-2026-06-06.json');
  const vfhGrid = readJson('xauusd-volume-flow-exit-risk-grid-2026-06-06.json');
  const vpFocused = readJson('xauusd-volume-profile-live-gate-focused-grid-2026-06-06.json');
  const vpSession = readJson('xauusd-volume-profile-live-gate-session-quality-grid-2026-06-06.json');
  const xag = readJson('xagusd-vol-target-trend-validation-2026-06-04.json');
  const usdjpy = readJson('usdjpy-current-extended-validation-2026-06-05.json');
  const postBe = readJson('post-be-candle-audit-2026-06-14.json');

  if (name === 'XTIUSD_OIL_BREAKOUT_RETEST_V1') {
    const metrics = firstResultSummary(exactXti, 'full_window', 500);
    const recent = firstResultSummary(exactXti, 'recent_window', 500);
    const isPaperReady = metrics?.totalTrades >= 50
      && metrics?.netProfitMoney > 0
      && metrics?.profitFactor > 1.1
      && recent?.netProfitMoney > 0
      && recent?.profitFactor > 1;
    return {
      metrics,
      context: {
        costSensitivity: { status: 'NOT_AVAILABLE', detail: 'default instrument cost validated; spread/slippage/commission stress not supplied' },
        oos: recent?.netProfitMoney > 0 && recent?.profitFactor > 1 ? { status: 'PASS', detail: 'recent_window positive' } : { status: 'FAIL', detail: 'recent_window failed' },
        paperReady: isPaperReady,
        paperReadyReasons: isPaperReady ? [
          'current exact config has >50 trades, positive net P/L, PF > 1.1, and positive recent_window',
          'runtime scope is suitable for paper observation only; live gates still need cost stress and forward consistency evidence',
        ] : [],
        suggestedRiskPerTrade: 0.0025,
        paperDemoConsistent: false,
        riskNotes: ['high-volatility oil symbol; keep risk <= 0.25% until forward sample grows'],
      },
      evidenceFiles: ['reports/xtiusd-current-config-exact-backtest-2026-06-19.json', 'reports/xtiusd-oil-breakout-retest-current-grid-2026-06-19.json'],
    };
  }

  if (name === 'XBRUSD_OIL_BREAKOUT_RETEST_V1') {
    return {
      metrics: namedCandidateResultSummary(xbrV1Grid, 'XBRUSD_OIL_BREAKOUT_RETEST_V1', 'full_window', 500),
      context: {
        costSensitivity: { status: 'FAIL', detail: 'read-only oil grid failed current-cost full window' },
        oos: { status: 'FAIL', detail: 'recent/buy-only variants did not repair full-window edge and drawdown/loss streak gates' },
        paperDemoConsistent: false,
        riskNotes: [
          'V1 is archived by evidence: full window net/PF failed, max drawdown and max consecutive losses exceeded gates',
          'V2 already replaced the thesis for paper-only observation; do not keep auto-reworking V1',
        ],
      },
      evidenceFiles: [
        'reports/oil-breakout-retest-grid-xbrusd-2026-06-15.json',
        'reports/oil-breakout-retest-trade-diagnostics-xbrusd-candidate1-2026-06-16.json',
        'reports/oil-breakout-retest-trade-diagnostics-xbrusd-buy-only-filtered-2026-06-16.json',
      ],
    };
  }

  if (name === 'XBRUSD_OIL_LONG_RETEST_SESSION_V2') {
    return {
      metrics: {
        totalTrades: 47,
        netProfitMoney: 12.8056,
        profitFactor: 1.4208,
        expectancyPerTrade: 0.2172,
        returnPercent: 2.5611,
        maxDrawdownPercent: 1.2843,
        maxConsecutiveLosses: 4,
        profitConcentrationTop1: null,
        robustScore: null,
        avgR: 0.2172,
      },
      context: {
        costSensitivity: { status: 'NOT_AVAILABLE', detail: 'default-cost diagnostics only; stress not supplied' },
        oos: { status: 'PASS', detail: 'half-year split positive but 2025_H1 barely positive and sample small' },
        manualThesisRequired: true,
        manualThesisReasons: [
          'previous action report disabled this config after weak live-readiness evidence',
          'half-year split is too small and 2025_H1 is barely positive; further progress needs a new thesis or larger forward sample, not another automatic parameter scan',
        ],
        suggestedRiskPerTrade: 0.0025,
        paperDemoConsistent: false,
        riskNotes: ['previous action report disabled this config after weak live-readiness evidence'],
      },
      evidenceFiles: ['reports/symbolcustom-live-readiness-action-report-2026-06-19.json', 'reports/oil-breakout-retest-trade-diagnostics-xbrusd-v2-half-year-2026-06-16.json'],
    };
  }

  if (name === 'XAUUSD_EMA50_PULLBACK_TREND_V1') {
    const full = normalizeMetricSummary(xauEma?.summaryByWindow?.full_window || {}, 500);
    const recent = normalizeMetricSummary(xauEma?.summaryByWindow?.recent_3m || {}, 500);
    return {
      metrics: full,
      context: {
        costSensitivity: { status: 'NOT_AVAILABLE', detail: 'default instrument cost validated; stress not supplied in 2026-06-19 exact report' },
        oos: recent?.netProfitMoney > 0 && recent?.profitFactor > 1 ? { status: 'PASS', detail: 'recent_3m positive' } : { status: 'FAIL', detail: 'recent_3m failed' },
        suggestedRiskPerTrade: 0.0025,
        paperDemoConsistent: (xauSample?.paper?.total || 0) >= 50 ? xauSample.paper.netPnl > 0 : false,
        riskNotes: [
          `paper sample is ${xauSample?.paper?.total || 0} trades; live sample is ${xauSample?.live?.total || 0} trades`,
          'current evidence file shows live flags enabled; this report does not mutate them',
        ],
      },
      evidenceFiles: ['reports/xauusd-ema50-current-config-exact-backtest-2026-06-19.json', 'reports/xauusd-ema50-paper-live-trade-sample-2026-06-19.json'],
    };
  }

  if (name === 'NAS100_INDEX_OPENING_RANGE_MOMENTUM_V1') {
    const core = gridTop(nasCore, 'full_window', 500);
    const volume = gridTop(nasVolume, 'full_window', 500);
    const useVolumeFail = volume?.metrics?.netProfitMoney <= 0 || volume?.metrics?.profitFactor < 1;
    return {
      metrics: core?.metrics || volume?.metrics,
      context: {
        costSensitivity: { status: 'PASS', detail: 'default instrument spread/slippage in closed-candle grid' },
        oos: { status: 'FAIL', detail: 'full-window drawdown/consecutive-losses fail; volume-filter branch fails net/PF' },
        overfit: useVolumeFail,
        suggestedRiskPerTrade: 0.0015,
        paperDemoConsistent: false,
        riskNotes: ['closed-candle core has maxDrawdown > 25% and maxConsecutiveLosses > 6'],
      },
      evidenceFiles: ['reports/nas100-index-opening-range-core-closed-candle-grid-2026-06-19.json', 'reports/nas100-index-opening-range-volume-closed-candle-grid-2026-06-19.json'],
    };
  }

  if (name === 'NAS100_INDEX_OPENING_RANGE_MOMENTUM_V2') {
    const full = firstResultSummary(nasV2, 'full_window', 500);
    const recent = firstResultSummary(nasV2, 'recent_window', 500);
    const oos = firstResultSummary(nasV2, 'oos_2026_h1', 500);
    const fullPass = full?.totalTrades >= 200
      && full?.netProfitMoney > 0
      && full?.profitFactor >= 1.5
      && full?.maxDrawdownPercent <= 20
      && full?.maxConsecutiveLosses <= 4;
    const recentPass = recent?.totalTrades >= 40
      && recent?.netProfitMoney > 0
      && recent?.profitFactor >= 1.3
      && recent?.maxDrawdownPercent <= 15
      && recent?.maxConsecutiveLosses <= 4;
    const oosPass = oos?.totalTrades >= 40
      && oos?.netProfitMoney > 0
      && oos?.profitFactor >= 1.3
      && oos?.maxDrawdownPercent <= 15
      && oos?.maxConsecutiveLosses <= 4;
    const liveCandidate = fullPass && recentPass && oosPass;
    return {
      metrics: full,
      context: {
        costSensitivity: { status: 'PASS', detail: 'default instrument spread/slippage strict validation report' },
        oos: oosPass ? { status: 'PASS', detail: '2026_H1 and recent windows pass SymbolCustom live-candidate thresholds' } : { status: 'FAIL', detail: '2026_H1/recent windows do not pass SymbolCustom live-candidate thresholds' },
        liveCandidate,
        liveCandidateReasons: liveCandidate ? [
          'archive rework V2 passes full/recent/OOS SymbolCustom validation thresholds',
          'V2 keeps live flags disabled and is candidate-only for manual review',
        ] : [],
        suggestedRiskPerTrade: 0.0025,
        paperDemoConsistent: false,
        riskNotes: [
          'derived from archived NAS100 V1 failure modes: avoid UTC 13-17 loss clusters and use 96-bar post-SL cooldown',
          'paper/live forward sample is still required before any manual live enablement',
        ],
      },
      evidenceFiles: ['reports/nas100-index-opening-range-momentum-v2-validation-2026-06-21.json'],
    };
  }

  if (name === 'NAS100_TREND_PULLBACK_CONTINUATION_V1') {
    const candidate = nasTrend?.cases?.find((entry) => entry.label === 'candidate_extension_085_separation_080_full');
    const oos = nasTrend?.cases?.find((entry) => entry.label === 'candidate_2026_oos_reset');
    const cost15 = nasTrend?.cases?.find((entry) => entry.label === 'candidate_cost_1_5x_full');
    const cost2 = nasTrend?.cases?.find((entry) => entry.label === 'candidate_cost_2x_full');
    const cost3 = nasTrend?.cases?.find((entry) => entry.label === 'candidate_cost_3x_full');
    const profitableTrades = (nasTrendDiagnostics?.trades || [])
      .filter((trade) => Number(trade.pnl) > 0)
      .sort((a, b) => Number(b.pnl) - Number(a.pnl));
    const grossProfit = profitableTrades.reduce((sum, trade) => sum + Number(trade.pnl || 0), 0);
    const profitConcentrationTop1 = grossProfit > 0 && profitableTrades.length > 0
      ? Number(profitableTrades[0].pnl) / grossProfit
      : null;
    const metrics = normalizeMetricSummary({
      ...(candidate?.summary || {}),
      profitConcentrationTop1,
    }, 10000);
    return {
      metrics,
      context: {
        costSensitivity: {
          status: 'PASS',
          detail: 'observed-cost PF ' + (candidate?.summary?.profitFactor ?? 'n/a')
            + '; 1.5x ' + (cost15?.summary?.profitFactor ?? 'n/a')
            + '; 2x ' + (cost2?.summary?.profitFactor ?? 'n/a')
            + '; 3x ' + (cost3?.summary?.profitFactor ?? 'n/a')
            + ' (all tested cost levels stayed profitable; 2x remained above PF 1.3)',
        },
        oos: {
          status: 'INSUFFICIENT',
          detail: '2026 reset has ' + (oos?.summary?.trades ?? 0)
            + ' trades, PF ' + (oos?.summary?.profitFactor ?? 'n/a')
            + '; sample is below the 40-trade OOS gate and 2026 Q1 was negative',
        },
        overfit: false,
        forceNeedsRework: true,
        forceNeedsReworkReasons: [
          'controlled-turn volume cap improves cost and parameter-neighborhood robustness, but the candidate remains below required full/OOS sample gates',
          'the current live validation feed is capped at 100000 chart bars; broader paper history must be ingested and cross-feed validated before it can extend the sample audit',
        ],
        suggestedRiskPerTrade: 0.001,
        paperDemoConsistent: false,
        riskNotes: [
          'management-aligned candidate uses observed NAS100 paper spread median 2.9 points plus 0.1 point slippage, a DST-safe New York opening-range/open-chaos guard, and a controlled-turn cap at the previous 20 M5 bars average volume',
          'volume-cap neighbors 0.9/1.0/1.1 returned PF 2.0930/1.8677/1.4954 and the disabled control PF 1.4029; the full candidate still has only 25 trades and max consecutive losses is 4',
          '2025 Q2/Q3 and 2026 Q1 were negative; no forward paper evidence exists',
          '1.5x/2x/3x cost stress remained positive at PF 1.5492/1.3498/1.1211',
          'two theory-driven established-trend secondary pullback variants failed fixed 2025 IS and are disabled by default',
          'source audit found live NAS100 HCC files for 2017-2026 with MaxBars=100000 and paper HCC files for 2024-2026 with MaxBars=1500000; API-visible M5 depth and overlapping OHLC consistency are still unverified',
          '11 trades exercised partials, 6 reached delayed BE, 21 formed protective structure, and trailing did not trigger',
        ],
      },
      evidenceFiles: [
        'reports/nas100-trend-pullback-continuation-v1-management-aligned-validation-2026-06-23.json',
        'reports/nas100-trend-pullback-continuation-v1-management-diagnostics-2026-06-23.json',
        'reports/nas100-mt5-history-source-audit-2026-06-23.json',
      ],
    };
  }
  if (name === 'US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V1') {
    const top = gridTop(us30Fade, 'full_window', 500);
    return {
      metrics: top?.metrics,
      context: {
        costSensitivity: { status: 'PASS', detail: 'default instrument spread/slippage in selected grid' },
        oos: { status: 'NOT_AVAILABLE', detail: 'only current 2026 window repeated as recent; broader OOS not proven' },
        overfit: true,
        suggestedRiskPerTrade: 0.001,
        paperDemoConsistent: false,
        riskNotes: ['weak research edge; maxDrawdown slightly above paper threshold and CL=6'],
      },
      evidenceFiles: ['reports/us30-failed-breakout-fade-grid-selected-current-2026-06-19.json'],
    };
  }

  if (name === 'US30_INDEX_OPENING_RANGE_MOMENTUM_V1') {
    return {
      metrics: {
        totalTrades: 676,
        netProfitMoney: -13.7774,
        profitFactor: 0.9774,
        expectancyPerTrade: -0.0204,
        returnPercent: -2.7555,
        maxDrawdownPercent: 10.6388,
        maxConsecutiveLosses: 11,
        profitConcentrationTop1: null,
        robustScore: null,
      },
      context: {
        costSensitivity: { status: 'FAIL', detail: 'closed-candle validation failed under current cost assumptions' },
        oos: { status: 'FAIL', detail: 'full validation failed' },
        paperDemoConsistent: false,
        riskNotes: ['archived in current evidence state'],
      },
      evidenceFiles: ['reports/symbolcustom-live-readiness-progress-2026-06-19.json'],
    };
  }

  if (name === 'XAUUSD_VOLUME_FLOW_BREAKOUT_NY_V1') {
    const current = normalizeMetricSummary(vfhDiag?.results?.[0]?.windows?.[0]?.summary || {}, 500);
    const best = gridTop(vfhGrid, 'full_window', 500);
    return {
      metrics: current,
      context: {
        costSensitivity: { status: 'PASS', detail: 'instrument spread + slippage in risk grid' },
        oos: { status: 'FAIL', detail: 'current full window has maxDrawdown/maxCL fail; best grid fails live gates and sample quality' },
        overfit: true,
        suggestedRiskPerTrade: null,
        paperDemoConsistent: false,
        moduleBreakdown: {
          breakout: {
            verdict: 'ARCHIVE_NO_EDGE',
            reason: 'current/backtest risk exceeds gates; best breakout grid still fails sample/DD gates',
            bestCandidate: best,
          },
          reversal: {
            verdict: 'NEEDS_REWORK',
            reason: 'reversal module is disabled or not supported by clean edge evidence',
          },
          bePostExitAudit: postBe?.strategyRecommendations?.['paper:VolumeFlowHybrid:XAUUSD:5m'] || 'CSV summary: KEEP_BE; missedRunner=3, protectedGood=9',
          intrabarBias: '5m/1m intrabar optimistic bias risk remains; no live promotion.',
        },
        riskNotes: ['BE audit says KEEP_BE, not BE too aggressive for this module sample'],
      },
      evidenceFiles: ['reports/xauusd-volume-flow-trade-diagnostics-2026-06-06.json', 'reports/xauusd-volume-flow-exit-risk-grid-2026-06-06.json', 'reports/post-be-candle-audit-2026-06-14.json'],
    };
  }

  if (name === 'XAUUSD_VOLUME_PROFILE_STRATEGY_V1') {
    const focused = gridTop(vpFocused, 'full_window', 500);
    const session = gridTop(vpSession, 'full_window', 500);
    return {
      metrics: focused?.metrics || session?.metrics,
      context: {
        costSensitivity: { status: 'PASS', detail: 'strict live-gate grids include instrument spread/slippage' },
        oos: { status: 'FAIL', detail: 'promotion gates fail; full PF below live threshold and/or CL fail' },
        suggestedRiskPerTrade: null,
        paperDemoConsistent: false,
        riskNotes: ['focused grid PF 1.4094 but trades < 200; session-quality grid maxCL=7 and PF 1.1523'],
      },
      evidenceFiles: ['reports/xauusd-volume-profile-live-gate-focused-grid-2026-06-06.json', 'reports/xauusd-volume-profile-live-gate-session-quality-grid-2026-06-06.json'],
    };
  }

  if (name === 'XAUUSD_MICROSTRUCTURE_SCALP_V1') {
    return {
      metrics: {
        totalTrades: 4358,
        netProfitMoney: -499.9719,
        profitFactor: 0.4613,
        expectancyPerTrade: -0.1147,
        returnPercent: -99.9944,
        maxDrawdownPercent: 102.1348,
        maxConsecutiveLosses: 18,
        profitConcentrationTop1: null,
        robustScore: null,
      },
      context: {
        costSensitivity: { status: 'FAIL', detail: 'strict-cost XAUUSD readiness screen failed badly' },
        oos: { status: 'FAIL', detail: 'full and recent windows failed threshold evaluation' },
        paperDemoConsistent: false,
      },
      evidenceFiles: ['reports/symbol-custom-readiness-screen-xauusd-drafts-2026-06-05.json'],
    };
  }

  if (name === 'XAGUSD_VOL_TARGET_TREND_V1') {
    const metrics = normalizeMetricSummary(xag?.overall?.summary || {}, 500);
    return {
      metrics,
      context: {
        costSensitivity: { status: 'PASS', detail: 'validation used configured spread/slippage cost model' },
        oos: { status: 'FAIL', detail: 'monthly/rolling windows show multiple negative recent windows' },
        suggestedRiskPerTrade: null,
        paperDemoConsistent: false,
        riskNotes: ['overall is barely positive but recent monthly/rolling instability is material'],
      },
      evidenceFiles: ['reports/xagusd-vol-target-trend-validation-2026-06-04.json'],
    };
  }

  if (name === 'USDJPY_JPY_MACRO_REVERSAL_V1') {
    const metrics = firstResultSummary(usdjpy, 'full_window', 500);
    return {
      metrics,
      context: {
        costSensitivity: { status: 'FAIL', detail: 'strict-cost extended validation failed' },
        oos: { status: 'FAIL', detail: 'full/two-year windows negative; recent sample too small' },
        suggestedRiskPerTrade: null,
        paperDemoConsistent: false,
      },
      evidenceFiles: ['reports/usdjpy-current-extended-validation-2026-06-05.json', 'reports/usdjpy-macro-reversal-long-window-validation-2026-06-05.json'],
    };
  }

  return {
    metrics: {
      totalTrades: 0,
      netProfitMoney: null,
      profitFactor: null,
      expectancyPerTrade: null,
      returnPercent: null,
      maxDrawdownPercent: null,
      maxConsecutiveLosses: null,
      profitConcentrationTop1: null,
      robustScore: null,
    },
    context: {
      costSensitivity: { status: 'NOT_AVAILABLE', detail: 'no backtest/cost stress evidence found' },
      oos: { status: 'NOT_AVAILABLE', detail: 'no walk-forward / OOS evidence found' },
      manualThesisRequired: true,
      manualThesisReasons: [
        'no registered validated strategy evidence is available for automatic rework',
        'requires a new SymbolCustom thesis/logic before more parameter scanning is meaningful',
      ],
      paperDemoConsistent: false,
      riskNotes: ['placeholder or no validated strategy evidence'],
    },
    evidenceFiles: [],
  };
}

function buildSymbolCustomRows() {
  return collectCurrentSymbolCustomConfigs().map((config) => {
    const evidence = symbolCustomEvidence(config.name);
    const flags = flagsFromConfig(config);
    const context = {
      archiveVerdict: VERDICTS.ARCHIVE,
      ...evidence.context,
      autoLiveRisk: hasLiveRisk(flags),
    };
    return rowBase({
      type: 'symbol_custom',
      strategy: config.name,
      symbol: config.symbol,
      timeframe: [
        config.timeframes?.setupTimeframe,
        config.timeframes?.entryTimeframe,
        config.timeframes?.higherTimeframe,
      ].filter(Boolean).join('/') || null,
      status: statusFromConfig(config),
      flags,
      metrics: evidence.metrics,
      context,
      evidenceFiles: evidence.evidenceFiles,
      notes: [`configSource=${config.source}`],
    });
  });
}

function toCsv(rows) {
  const headers = [
    'type',
    'strategy',
    'symbol',
    'timeframe',
    'currentStatus',
    'paperEnabled',
    'liveEnabled',
    'allowLive',
    'isPrimaryLive',
    'totalTrades',
    'netProfitMoney',
    'profitFactor',
    'expectancyPerTrade',
    'maxDrawdownPercent',
    'maxConsecutiveLosses',
    'profitConcentrationTop1',
    'robustScore',
    'costSensitivityStatus',
    'oosStatus',
    'finalVerdict',
    'scanStatus',
    'suggestedRiskPerTrade',
    'verdictHash',
    'reasons',
  ];
  const escapeCell = (value) => {
    const text = value == null ? '' : String(value);
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return [
    headers.join(','),
    ...rows.map((row) => headers.map((header) => {
      if (header in row) return escapeCell(row[header]);
      if (header in row.backtestSummary) return escapeCell(row.backtestSummary[header]);
      if (header === 'costSensitivityStatus') return escapeCell(row.costSensitivityResult?.status);
      if (header === 'oosStatus') return escapeCell(row.walkForwardOutOfSampleResult?.status);
      if (header === 'reasons') return escapeCell(row.reasons.join('; '));
      return '';
    }).join(',')),
  ].join('\n');
}

function toMarkdown(report) {
  const rows = report.rows;
  const counts = report.summary.countsByVerdict;
  const table = rows.map((row) => `| ${row.type} | ${row.symbol} | ${row.strategy} | ${row.timeframe || ''} | ${row.finalVerdict} | ${row.scanStatus || ''} | ${row.backtestSummary.totalTrades ?? ''} | ${row.backtestSummary.netProfitMoney ?? ''} | ${row.backtestSummary.profitFactor ?? ''} | ${row.backtestSummary.maxDrawdownPercent ?? ''} | ${row.backtestSummary.maxConsecutiveLosses ?? ''} | ${row.reasons.join('; ')} |`).join('\n');
  return `# Strategy Edge Verdict

Generated: ${report.generatedAt}

This is a read-only verdict report. It does not enable paper/demo/live and does not modify order execution, SL/TP movement, balance, equity, or trade results.

## Summary

- PROMOTE_TO_PAPER: ${counts.PROMOTE_TO_PAPER || 0}
- PAPER_READY: ${counts.PAPER_READY || 0}
- LIVE_CANDIDATE: ${counts.LIVE_CANDIDATE || 0}
- ARCHIVE: ${counts.ARCHIVE || 0}
- ARCHIVE_NO_EDGE: ${counts.ARCHIVE_NO_EDGE || 0}
- NEEDS_REWORK: ${counts.NEEDS_REWORK || 0}
- NEEDS_MANUAL_THESIS: ${counts.NEEDS_MANUAL_THESIS || 0}
- State-cache skipped: ${report.summary.stateCache?.skippedCompletedUnchanged || 0}

Live candidate means "eligible for manual review", not a profit promise. This run intentionally does not auto-enable \`liveEnabled\`, \`allowLive\`, or \`isPrimaryLive\`.

## Lists

- Promote to paper: ${report.promoteToPaperList.map((row) => `${row.symbol}:${row.strategy}`).join(', ') || 'None'}
- Paper ready: ${report.paperReadyList.map((row) => `${row.symbol}:${row.strategy}`).join(', ') || 'None'}
- Live candidate: ${report.liveCandidateList.map((row) => `${row.symbol}:${row.strategy}`).join(', ') || 'None'}
- Archive: ${report.archiveList.map((row) => `${row.symbol}:${row.strategy}`).join(', ') || 'None'}
- Archive no edge: ${report.archiveNoEdgeList.map((row) => `${row.symbol}:${row.strategy}`).join(', ') || 'None'}
- Needs rework: ${report.needsReworkList.map((row) => `${row.symbol}:${row.strategy}`).join(', ') || 'None'}
- Needs manual thesis: ${report.manualThesisList.map((row) => `${row.symbol}:${row.strategy}`).join(', ') || 'None'}

## Verdict Table

| Type | Symbol | Strategy | Timeframe | Verdict | Scan Status | Trades | Net | PF | Max DD % | Max CL | Reasons |
| --- | --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
${table}

## VolumeFlowHybrid Notes

- Breakout module: archived for now. Current/default diagnostics show max drawdown and loss streaks above gates; best risk-grid variants still fail sample/live gates.
- Reversal module: no independent edge evidence in the current reports; keep disabled / rework only.
- BE/trailing/partial close: Direction/BE evidence is audit-only. Post-BE report for paper VolumeFlowHybrid XAUUSD says KEEP_BE, with missed-runner cases smaller than protected-good cases.
- 5m/1m intrabar: optimistic-bias risk remains; no live candidate from VolumeFlowHybrid.

## Manual Safety Notes

- Do not auto-enable live from this report.
- Any existing live-enabled SymbolCustom row must be manually reviewed against broker/account state before continued live exposure.
- Archive rows should not be re-optimized under the same thesis; only revisit after a materially different hypothesis.
`;
}

function summarize(rows) {
  const countsByVerdict = rows.reduce((counts, row) => {
    counts[row.finalVerdict] = (counts[row.finalVerdict] || 0) + 1;
    return counts;
  }, {});
  const countsByScanStatus = rows.reduce((counts, row) => {
    const key = row.scanStatus || 'UNKNOWN';
    counts[key] = (counts[key] || 0) + 1;
    return counts;
  }, {});
  return {
    totalRows: rows.length,
    countsByVerdict,
    countsByScanStatus,
    stateCache: {
      skippedCompletedUnchanged: rows.filter((row) => row.scanStatus === 'SKIPPED_COMPLETED_UNCHANGED').length,
      scannedRework: rows.filter((row) => row.scanStatus === 'SCANNED_REWORK').length,
      scannedChanged: rows.filter((row) => row.scanStatus === 'SCANNED_CHANGED').length,
      scannedNew: rows.filter((row) => row.scanStatus === 'SCANNED_NEW').length,
    },
    liveRiskRows: rows
      .filter((row) => row.liveEnabled || row.allowLive || row.isPrimaryLive)
      .map((row) => ({ symbol: row.symbol, strategy: row.strategy, verdict: row.finalVerdict })),
    dataSources: REQUIRED_FILES.map((file) => ({
      file: `reports/${file}`,
      exists: fs.existsSync(path.join(REPORTS_DIR, file)),
    })),
  };
}

function writeJson(file, data) {
  fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
}

function buildRows() {
  return [
    ...buildSymbolCustomRows(),
    ...buildNormalRows(),
  ].sort((left, right) => (
    `${left.type}:${left.symbol}:${left.strategy}`.localeCompare(`${right.type}:${right.symbol}:${right.strategy}`)
  ));
}

async function buildReport(options = {}) {
  const nowIso = options.nowIso || new Date().toISOString();
  const previousReport = options.previousReport !== undefined
    ? options.previousReport
    : readJsonFile(options.outJson || OUT_JSON);
  const previousState = options.previousState !== undefined
    ? options.previousState
    : readJsonFile(options.outState || OUT_STATE);
  const stateResult = applyStateCache(buildRows(), previousReport, previousState, { nowIso });
  const rows = stateResult.rows;
  const notificationResult = await notifyLiveCandidates(rows, stateResult.state, {
    nowIso,
    notificationService: options.notificationService,
  });

  const state = notificationResult.state;
  const telegram = {
    sent: notificationResult.sent,
    warnings: notificationResult.warnings,
  };

  const report = {
    generatedAt: nowIso,
    objective: 'Strategy edge verdict screening; read-only; no auto paper/live enablement.',
    rules: {
      archiveNoEdge: [
        'netProfitMoney <= 0',
        'profitFactor < 1.0',
        'expectancyPerTrade <= 0',
        'cost stress failed',
        'walk-forward / OOS failed',
        'profitConcentrationTop1 > 0.5',
        'maxDrawdownPercent > 25',
        'maxConsecutiveLosses > 6',
        'only profitable after narrow / overfit parameter tuning',
      ],
      promoteToPaper: [
        'netProfitMoney > 0',
        'profitFactor > 1.1',
        'expectancyPerTrade > 0',
        'maxDrawdownPercent <= 20',
        'maxConsecutiveLosses <= 5',
        'no failed cost pressure evidence',
        'no auto live risk',
      ],
      liveCandidate: [
        'robustScore >= 70',
        'totalTrades >= 50',
        'profitFactor >= 1.3',
        'expectancyPerTrade > 0',
        'returnPercent > 0',
        'maxDrawdownPercent <= 15',
        'maxConsecutiveLosses <= 3',
        'profitConcentrationTop1 <= 0.5',
        'cost stress passed',
        'OOS not degraded',
        'paper/demo consistency confirmed',
        'SymbolCustom strict candidate override requires full/recent/OOS validation thresholds and manual review; no live flags are changed',
      ],
    },
    summary: null,
    rows,
    promoteToPaperList: rows.filter((row) => row.finalVerdict === VERDICTS.PROMOTE_TO_PAPER),
    paperReadyList: rows.filter((row) => row.finalVerdict === VERDICTS.PAPER_READY),
    liveCandidateList: rows.filter((row) => row.finalVerdict === VERDICTS.LIVE_CANDIDATE),
    archiveList: rows.filter((row) => row.finalVerdict === VERDICTS.ARCHIVE),
    archiveNoEdgeList: rows.filter((row) => row.finalVerdict === VERDICTS.ARCHIVE_NO_EDGE || row.finalVerdict === VERDICTS.ARCHIVE),
    needsReworkList: rows.filter((row) => row.finalVerdict === VERDICTS.NEEDS_REWORK || row.finalVerdict === VERDICTS.REWORK),
    manualThesisList: rows.filter((row) => row.finalVerdict === VERDICTS.NEEDS_MANUAL_THESIS),
    telegram,
  };
  report.summary = summarize(rows);
  report.summary.stateCache.stateFile = 'reports/symbolcustom-rework-state.json';
  report.summary.telegram = {
    sent: telegram.sent.length,
    warnings: telegram.warnings.length,
  };

  return { report, state };
}

async function main() {
  fs.mkdirSync(REPORTS_DIR, { recursive: true });
  const { report, state } = await buildReport();

  writeJson(OUT_JSON, report);
  fs.writeFileSync(OUT_MD, toMarkdown(report));
  fs.writeFileSync(OUT_CSV, toCsv(report.rows));
  writeJson(OUT_PROMOTE, report.promoteToPaperList);
  writeJson(OUT_PAPER_READY, report.paperReadyList);
  writeJson(OUT_LIVE, report.liveCandidateList);
  writeJson(OUT_ARCHIVE, report.archiveNoEdgeList);
  writeJson(OUT_REWORK, report.needsReworkList);
  writeJson(OUT_MANUAL_THESIS, report.manualThesisList);
  writeJson(OUT_STATE, state);

  console.log(JSON.stringify({
    generatedAt: report.generatedAt,
    rows: report.rows.length,
    countsByVerdict: report.summary.countsByVerdict,
    countsByScanStatus: report.summary.countsByScanStatus,
    telegram: report.summary.telegram,
    outputs: [OUT_JSON, OUT_MD, OUT_CSV, OUT_PROMOTE, OUT_PAPER_READY, OUT_LIVE, OUT_ARCHIVE, OUT_REWORK, OUT_MANUAL_THESIS, OUT_STATE],
  }, null, 2));
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}

module.exports = {
  VERDICTS,
  COMPLETED_VERDICTS,
  REWORK_VERDICTS,
  createEmptyState,
  normalizeState,
  strategyKeyFor,
  verdictHashFor,
  changeFingerprintFor,
  withIdentity,
  applyStateCache,
  buildLiveCandidateTelegramMessage,
  notifyLiveCandidates,
  buildReport,
};
