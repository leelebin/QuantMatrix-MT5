(function initSymbolCustomManagerUtils(root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.SymbolCustomManagerUtils = factory();
  }
}(typeof self !== 'undefined' ? self : this, function createSymbolCustomManagerUtils() {
  const PLACEHOLDER_SYMBOL_CUSTOM = 'PLACEHOLDER_SYMBOL_CUSTOM';
  const PHASE_1_LIVE_WARNING = 'Run mode "live" sends real orders once Start Trading is pressed. It needs status validated or live_ready, and only one live config per symbol (the previous one drops back to paper). Check the pre-trade checklist below.';
  const RUN_MODES = ['off', 'paper', 'live'];

  function getRunMode(record) {
    const source = record || {};
    const mode = String(source.runMode || '').trim().toLowerCase();
    if (RUN_MODES.includes(mode)) return mode;
    if (source.liveEnabled === true && source.allowLive === true && source.isPrimaryLive === true) return 'live';
    if (source.paperEnabled === true) return 'paper';
    return 'off';
  }
  const SYMBOL_CUSTOM_MT5_NOT_CONNECTED = 'SYMBOL_CUSTOM_MT5_NOT_CONNECTED';
  const SYMBOL_CUSTOM_MT5_NOT_CONNECTED_MESSAGE = 'MT5 is not connected. Please connect MT5 first before running historical SymbolCustom backtest.';
  const SYMBOL_CUSTOM_MT5_NOT_CONNECTED_HINT = 'Go to Dashboard/Diagnostics and connect MT5, then retry.';
  const USDJPY_JPY_MACRO_REVERSAL_V1 = 'USDJPY_JPY_MACRO_REVERSAL_V1';
  const XAUUSD_EMA50_PULLBACK_TREND_V1 = 'XAUUSD_EMA50_PULLBACK_TREND_V1';
  const XAUUSD_MICROSTRUCTURE_SCALP_V1 = 'XAUUSD_MICROSTRUCTURE_SCALP_V1';
  const XAUUSD_VOLUME_PROFILE_STRATEGY_V1 = 'XAUUSD_VOLUME_PROFILE_STRATEGY_V1';
  const XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1 = 'XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1';
  const PAPER_TRIAL_CANDIDATE_PRESET = 'buy_session_conservative';
  const XAUUSD_EMA50_PULLBACK_TREND_PRESET = 'xauusd_m30_ema50_pullback_trend_default';
  const XAUUSD_VOLUME_PROFILE_STRATEGY_PRESET = 'xauusd_m1_m5_volume_profile_buy_only_sep_0_40_roll_2_24h';
  const XAUUSD_ASIA_RANGE_BREAKOUT_PRESET = 'xauusd_m5_asia_range_breakout_ln_ny_v1';
  const PAPER_TRIAL_PARAMETERS = Object.freeze({
    enableBuy: true,
    enableSell: false,
    allowedUtcHours: '23,0,1,7,8,9,10',
    blockedUtcHours: '',
    cooldownBarsAfterAnyExit: 6,
    cooldownBarsAfterSL: 18,
    maxDailyLosses: 3,
    maxDailyTrades: 6,
  });
  const XAUUSD_EMA50_PULLBACK_TREND_PARAMETERS = Object.freeze({
    logicId: XAUUSD_EMA50_PULLBACK_TREND_V1,
    mode: 'SYMBOLCUSTOM',
    source: 'symbolCustom',
    symbol: 'XAUUSD',
    setupTimeframe: '30m',
    entryTimeframe: '30m',
    higherTimeframe: '30m',
    enableBuy: true,
    enableSell: true,
    trendEmaFast: 20,
    pullbackEma: 50,
    trendEmaSlow: 200,
    pullbackLookbackBars: 4,
    pullbackToleranceAtr: 0.05,
    rsiPeriod: 14,
    rsiMidline: 50,
    atrPeriod: 14,
    slAtrMultiplier: 2,
    riskReward: 1.8,
    maxBarsInTrade: 96,
    maxMinutesInTrade: 2880,
    maxDailyTrades: 4,
    maxDailyLosses: 3,
    maxConsecutiveLosses: 3,
    useSpreadFilter: true,
    spreadMaxPoints: 60,
    spreadPointSize: 0.01,
    spreadAtrMaxRatio: 0.05,
    rejectIfSpreadUnavailable: false,
    minAtr: 0,
    shortAtrPeriod: 5,
    longAtrPeriod: 20,
    maxAtrSpikeRatio: 2.8,
    allowedUtcHours: [0, 1, 3, 4, 5, 7, 8, 9, 10, 11, 12, 14, 15, 17, 19, 22, 23],
    blockNewsWindow: false,
    minSignalScore: 70,
  });
  const XAUUSD_VOLUME_PROFILE_STRATEGY_PARAMETERS = Object.freeze({
    logicId: XAUUSD_VOLUME_PROFILE_STRATEGY_V1,
    strategyName: 'XAUUSD Volume Profile',
    mode: 'SYMBOLCUSTOM',
    source: 'symbolCustom',
    enabled: true,
    symbols: ['XAUUSD'],
    setupTimeframe: '5m',
    entryTimeframe: '1m',
    higherTimeframe: '15m',
    enableBreakoutContinuation: true,
    enableExhaustionReversal: false,
    allowBuySignals: true,
    allowSellSignals: false,
    conservativeConfirm: true,
    restrictEntrySessionUtc: true,
    entrySessionRangesUtc: [[1, 5], [15, 18]],
    volumeAvgPeriod: 20,
    rvolContinuation: 1.6,
    rvolReversal: 2.2,
    emaFast: 20,
    emaSlow: 50,
    minTrendEmaSeparationAtr: 0.4,
    atrPeriod: 14,
    breakoutLookback: 8,
    bodyAtrThreshold: 0.45,
    wickRatioThreshold: 1.8,
    vwapToleranceAtr: 0.25,
    riskReward: 1.5,
    maxHoldingMinutes: 30,
    slAtrBuffer: 0.2,
    minStopAtr: 0.35,
    maxStopAtr: 2.5,
    maxSpreadPoints: 35,
    spreadPointSize: 0.01,
    rejectIfSpreadUnavailable: false,
    cooldownMinutes: 10,
    maxTradesPerDay: 5,
    maxConsecutiveLossesPerDay: 2,
    maxRollingConsecutiveLosses: 2,
    rollingLossCooldownMinutes: 1440,
    minConfidence: 65,
    debugSignal: true,
  });
  const XAUUSD_ASIA_RANGE_BREAKOUT_PARAMETERS = Object.freeze({
    logicId: XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1,
    mode: 'SYMBOLCUSTOM',
    source: 'symbolCustom',
    symbol: 'XAUUSD',
    setupTimeframe: '15m',
    entryTimeframe: '5m',
    higherTimeframe: '1h',
    enableBuy: true,
    enableSell: true,
    asiaRangeStartUtcHour: 0,
    asiaRangeEndUtcHour: 7,
    entrySessionRangesUtc: [[7, 12], [13, 18]],
    minAsiaRangeBars: 36,
    maxAsiaRangeH1Atr: 0.8,
    breakoutBufferAtr: 0.1,
    minBreakoutBodyAtr: 0.4,
    maxOppositeWickBodyRatio: 1.2,
    atrPeriod: 14,
    atrMedianLookbackBars: 5760,
    minAtrMedianSamples: 120,
    minAtrMedianRatio: 1,
    rejectIfAtrMedianUnavailable: false,
    m15FastEmaPeriod: 20,
    m15SlowEmaPeriod: 50,
    higherFastEmaPeriod: 20,
    higherSlowEmaPeriod: 50,
    strongReverseTrendAtr: 0.8,
    stopMode: 'swing_or_atr',
    swingLookbackBars: 12,
    slAtrMultiplier: 1,
    minStopAtr: 0.8,
    maxSwingStopAtr: 1.8,
    tp1R: 1.2,
    tp2R: 2,
    maxBarsInTrade: 72,
    maxMinutesInTrade: 720,
    cooldownBarsAfterAnyExit: 6,
    cooldownBarsAfterSL: 24,
    maxDailyTrades: 2,
    maxDailyLosses: 2,
    maxConsecutiveLosses: 2,
    useSpreadFilter: true,
    spreadMaxPoints: 60,
    spreadPointSize: 0.01,
    spreadAtrMaxRatio: 0.08,
    rejectIfSpreadUnavailable: false,
    blockNewsWindow: true,
    minSignalScore: 72,
    debugSignal: true,
  });

  const JSON_FIELD_DEFAULTS = Object.freeze({
    parameterSchema: [],
    parameters: {},
    riskConfig: {},
    sessionFilter: {},
    newsFilter: {},
    beConfig: {},
    entryConfig: {},
    exitConfig: {},
  });

  const DEFAULT_PARAMETER_SCHEMA = Object.freeze([
    { key: 'lookbackBars', label: 'Lookback Bars', type: 'number', defaultValue: 50, min: 1, step: 1 },
    { key: 'slAtrMultiplier', label: 'SL ATR Multiplier', type: 'number', defaultValue: 1.5, min: 0.1, step: 0.1 },
    { key: 'tpAtrMultiplier', label: 'TP ATR Multiplier', type: 'number', defaultValue: 2, min: 0.1, step: 0.1 },
    { key: 'beTriggerR', label: 'BE Trigger R', type: 'number', defaultValue: 1, min: 0, step: 0.1 },
    { key: 'maxConsecutiveLosses', label: 'Max Consecutive Losses', type: 'number', defaultValue: 3, min: 1, step: 1 },
  ]);

  function cloneValue(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function normalizeString(value) {
    return String(value == null ? '' : value).trim();
  }

  function getLogicName(record = {}) {
    return normalizeString(record.logicName || record.registryLogicName || record.symbolCustomName);
  }

  function parseJsonField(rawValue, fieldName, fallbackValue) {
    const raw = String(rawValue == null ? '' : rawValue).trim();
    if (!raw) {
      return { valid: true, value: cloneValue(fallbackValue), error: null };
    }

    try {
      return { valid: true, value: JSON.parse(raw), error: null };
    } catch (error) {
      return {
        valid: false,
        value: undefined,
        error: `${fieldName} must be valid JSON: ${error.message}`,
      };
    }
  }

  function serializeJsonForEditor(value, fallbackValue) {
    const source = value === undefined ? fallbackValue : value;
    return JSON.stringify(source, null, 2);
  }

  function shouldShowLiveWarning(value) {
    if (typeof value === 'boolean') return value === true;
    if (typeof value === 'string') return value === 'live';
    return Boolean(value && (value.runMode === 'live' || value.liveEnabled === true || value.allowLive === true));
  }

  function getSchemaFieldKey(field) {
    return normalizeString(field && (field.key || field.name));
  }

  function findMissingParameterSchemaFields(record = {}, logicParameterSchema = null) {
    const syncStatus = record && record.schemaSyncStatus;
    if (syncStatus && Array.isArray(syncStatus.missingSchemaFields)) {
      return syncStatus.missingSchemaFields.slice();
    }

    const expectedSchema = Array.isArray(logicParameterSchema) ? logicParameterSchema : [];
    const existingSchema = Array.isArray(record && record.parameterSchema) ? record.parameterSchema : [];
    const existingKeys = new Set(existingSchema.map(getSchemaFieldKey).filter(Boolean));
    return expectedSchema
      .map(getSchemaFieldKey)
      .filter((key) => key && !existingKeys.has(key));
  }

  function findMissingParameterKeys(record = {}, logicDefaultParameters = null) {
    const syncStatus = record && record.schemaSyncStatus;
    if (syncStatus && Array.isArray(syncStatus.missingParameters)) {
      return syncStatus.missingParameters.slice();
    }

    const defaults = logicDefaultParameters && typeof logicDefaultParameters === 'object' && !Array.isArray(logicDefaultParameters)
      ? logicDefaultParameters
      : {};
    const existing = record && record.parameters && typeof record.parameters === 'object' && !Array.isArray(record.parameters)
      ? record.parameters
      : {};
    return Object.keys(defaults).filter((key) => !Object.prototype.hasOwnProperty.call(existing, key));
  }

  function hasMissingLogicSchema(record = {}, logicParameterSchema = null, logicDefaultParameters = null) {
    const syncStatus = record && record.schemaSyncStatus;
    if (syncStatus && syncStatus.hasMissing === true) return true;
    return findMissingParameterSchemaFields(record, logicParameterSchema).length > 0
      || findMissingParameterKeys(record, logicDefaultParameters).length > 0;
  }

  function buildSchemaSyncWarning(record = {}, logicParameterSchema = null, logicDefaultParameters = null) {
    if (!hasMissingLogicSchema(record, logicParameterSchema, logicDefaultParameters)) return '';
    return 'This SymbolCustom is missing parameters from its registered logic. Run Sync Parameters From Logic.';
  }

  function valuesEqual(left, right) {
    if (typeof right === 'number') return Number(left) === right;
    if (typeof right === 'boolean') return left === right;
    return String(left == null ? '' : left) === String(right);
  }

  function hasPaperTrialCandidateParameters(record = {}) {
    const params = record.parameters && typeof record.parameters === 'object' && !Array.isArray(record.parameters)
      ? record.parameters
      : {};
    return Object.entries(PAPER_TRIAL_PARAMETERS).every(([key, value]) => valuesEqual(params[key], value));
  }

  function hasXauusdEma50PullbackParameters(record = {}) {
    const params = record.parameters && typeof record.parameters === 'object' && !Array.isArray(record.parameters)
      ? record.parameters
      : {};
    return Object.entries(XAUUSD_EMA50_PULLBACK_TREND_PARAMETERS).every(([key, value]) => valuesEqual(params[key], value));
  }

  function hasXauusdVolumeProfileParameters(record = {}) {
    const params = record.parameters && typeof record.parameters === 'object' && !Array.isArray(record.parameters)
      ? record.parameters
      : {};
    return Object.entries(XAUUSD_VOLUME_PROFILE_STRATEGY_PARAMETERS).every(([key, value]) => valuesEqual(params[key], value));
  }

  function hasXauusdAsiaRangeBreakoutParameters(record = {}) {
    const params = record.parameters && typeof record.parameters === 'object' && !Array.isArray(record.parameters)
      ? record.parameters
      : {};
    return Object.entries(XAUUSD_ASIA_RANGE_BREAKOUT_PARAMETERS).every(([key, value]) => valuesEqual(params[key], value));
  }

  function getSymbolCustomStrategyProfile(record = {}) {
    const logicName = getLogicName(record);
    if (logicName === XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1) {
      return {
        logicName: XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1,
        label: 'XAUUSD Asia Range Breakout London/NY',
        symbol: 'XAUUSD',
        parameterEnabled: record.parameters && record.parameters.enabled === true,
        timeframes: 'setup 15m / entry 5m / higher 1h',
        setup: 'Build UTC 00-07 Asia range, enter only on closed M5 London/New York breakout with 0.1 ATR buffer and body >= 0.4 ATR',
        risk: 'Swing-or-ATR stop, TP1 1.2R, TP2 2R, timeout 72 M5 bars',
        filters: 'Asia range <= 0.8 H1 ATR, M15 momentum confirmation, H1 strong reverse-trend block, spread and USD-news guards',
        candidatePreset: XAUUSD_ASIA_RANGE_BREAKOUT_PRESET,
        candidatePresetApplied: hasXauusdAsiaRangeBreakoutParameters(record),
        status: 'Draft SymbolCustom strategy; paper/live switches remain off until MT5 validation and forward evidence pass',
        note: 'This strategy is separate from the live EMA50 pullback strategy and should be validated independently.',
      };
    }

    if (logicName === XAUUSD_VOLUME_PROFILE_STRATEGY_V1) {
      return {
        logicName: XAUUSD_VOLUME_PROFILE_STRATEGY_V1,
        label: 'XAUUSD Volume Profile Strategy',
        symbol: 'XAUUSD',
        parameterEnabled: record.parameters && record.parameters.enabled === true,
        timeframes: 'setup 5m / entry 1m / higher 15m',
        setup: 'XAUUSD Volume Profile: BUY-only, M5 EMA20/EMA50 trend with >= 0.40 ATR separation, M1 RVOL breakout, VWAP continuation, wick filter',
        risk: 'Fixed SL/TP only, RR 1:1.5, no breakeven, timeout 30 minutes',
        filters: 'Spread <= 35 points, cooldown 10 minutes, max 5 trades/day, halt after 2 same-day losses, rolling 2-loss cooldown 24 hours',
        candidatePreset: XAUUSD_VOLUME_PROFILE_STRATEGY_PRESET,
        candidatePresetApplied: hasXauusdVolumeProfileParameters(record),
        status: 'Draft SymbolCustom strategy; breakout module enabled, exhaustion reversal implemented but default off',
        note: 'This is the dedicated XAUUSD Volume Profile SymbolCustom logic.',
      };
    }

    if (logicName !== XAUUSD_EMA50_PULLBACK_TREND_V1) return null;

    return {
      logicName: XAUUSD_EMA50_PULLBACK_TREND_V1,
      label: 'XAUUSD M30 EMA50 Pullback Trend',
      symbol: 'XAUUSD',
      parameterEnabled: record.parameters && record.parameters.enabled === true,
      timeframes: 'setup 30m / entry 30m / higher 30m',
      setup: 'EMA200 trend filter, EMA50 pullback, EMA20 reclaim, RSI14 midline confirmation',
      risk: 'SL 2.0 ATR14, TP 1.8R, timeout 96 M30 bars',
      filters: 'Spread <= 60 points or <= 5% ATR, ATR spike guard <= 2.8x',
      candidatePreset: XAUUSD_EMA50_PULLBACK_TREND_PRESET,
      candidatePresetApplied: hasXauusdEma50PullbackParameters(record),
      status: 'Live-ready research strategy after validation; live needs run mode "live" and Start Trading',
      note: 'The UI profile is informational. Enable live only after validation and runtime safety review.',
    };
  }

  function buildPaperReadiness(record = {}, runtimeStatus = {}) {
    const logicName = getLogicName(record);
    const paperAllowedLogics = [
      USDJPY_JPY_MACRO_REVERSAL_V1,
      XAUUSD_EMA50_PULLBACK_TREND_V1,
      XAUUSD_MICROSTRUCTURE_SCALP_V1,
      XAUUSD_VOLUME_PROFILE_STRATEGY_V1,
      XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1,
    ];
    const isUsdjpyPaperLogic = logicName === USDJPY_JPY_MACRO_REVERSAL_V1;
    const candidatePresetApplied = isUsdjpyPaperLogic && hasPaperTrialCandidateParameters(record);
    return {
      backtestValidated: candidatePresetApplied,
      candidatePresetApplied,
      candidatePreset: candidatePresetApplied ? PAPER_TRIAL_CANDIDATE_PRESET : '',
      paperAllowedByLogic: paperAllowedLogics.includes(logicName),
      paperEnabled: record.paperEnabled === true,
      envEnabled: runtimeStatus.enabled === true,
      envLoaded: runtimeStatus.loaded === true
        || (!Object.prototype.hasOwnProperty.call(runtimeStatus, 'loaded')
          && Object.prototype.hasOwnProperty.call(runtimeStatus, 'enabled')),
      liveEnabled: record.liveEnabled === true,
      allowLive: record.allowLive === true,
      isPrimaryLive: record.isPrimaryLive === true,
      liveReadySwitches: getRunMode(record) === 'live',
      runMode: getRunMode(record),
      note: 'One switch per config: run mode off / paper / live. Live also keeps a paper shadow running.',
    };
  }

  function buildSymbolCustomSymbolSummaries(records) {
    const grouped = new Map();
    (Array.isArray(records) ? records : []).forEach((record) => {
      const symbol = normalizeString(record.symbol).toUpperCase() || 'UNKNOWN';
      const summary = grouped.get(symbol) || {
        symbol,
        customCount: 0,
        paperEnabledCount: 0,
        liveEnabledCount: 0,
        primaryLiveName: null,
        statusSummary: {},
      };

      summary.customCount += 1;
      if (record.paperEnabled === true) summary.paperEnabledCount += 1;
      if (record.liveEnabled === true) summary.liveEnabledCount += 1;
      if (record.isPrimaryLive === true) summary.primaryLiveName = record.symbolCustomName || record.displayName || null;

      const status = normalizeString(record.status) || 'unknown';
      summary.statusSummary[status] = (summary.statusSummary[status] || 0) + 1;
      grouped.set(symbol, summary);
    });

    return Array.from(grouped.values()).sort((left, right) => left.symbol.localeCompare(right.symbol));
  }

  function formatCsvValue(value) {
    if (Array.isArray(value)) {
      return value.join('|');
    }
    if (value == null) {
      return '';
    }
    return String(value);
  }

  function escapeCsvCell(value) {
    const text = formatCsvValue(value);
    if (/[",\r\n]/.test(text)) {
      return `"${text.replace(/"/g, '""')}"`;
    }
    return text;
  }

  function flattenSymbolCustomReportRow(row) {
    const source = row || {};
    const latestBacktest = source.latestBacktest || {};
    return {
      symbol: source.symbol || '',
      symbolCustomName: source.symbolCustomName || '',
      displayName: source.displayName || '',
      status: source.status || '',
      paperEnabled: source.paperEnabled === true,
      liveEnabled: source.liveEnabled === true,
      isPrimaryLive: source.isPrimaryLive === true,
      allowLive: source.allowLive === true,
      logicName: source.logicName || '',
      latestBacktestStatus: latestBacktest.status || '',
      latestBacktestTrades: latestBacktest.trades == null ? '' : latestBacktest.trades,
      latestBacktestNetPnl: latestBacktest.netPnl == null ? '' : latestBacktest.netPnl,
      latestBacktestProfitFactor: latestBacktest.profitFactor == null ? '' : latestBacktest.profitFactor,
      recommendation: source.recommendation || '',
      warnings: Array.isArray(source.warnings) ? source.warnings.join('|') : '',
    };
  }

  function buildSymbolCustomReportCsv(rows) {
    const headers = [
      'symbol',
      'symbolCustomName',
      'displayName',
      'status',
      'paperEnabled',
      'liveEnabled',
      'isPrimaryLive',
      'allowLive',
      'logicName',
      'latestBacktestStatus',
      'latestBacktestTrades',
      'latestBacktestNetPnl',
      'latestBacktestProfitFactor',
      'recommendation',
      'warnings',
    ];
    const lines = [headers.join(',')];
    (Array.isArray(rows) ? rows : []).forEach((row) => {
      const flattened = flattenSymbolCustomReportRow(row);
      lines.push(headers.map((header) => escapeCsvCell(flattened[header])).join(','));
    });
    return lines.join('\n');
  }

  function serializeEditorPayload(values) {
    const source = values || {};
    const errors = [];
    const payload = {
      symbol: normalizeString(source.symbol).toUpperCase(),
      symbolCustomName: normalizeString(source.symbolCustomName),
      displayName: normalizeString(source.displayName),
      description: normalizeString(source.description),
      hypothesis: normalizeString(source.hypothesis),
      status: normalizeString(source.status) || 'draft',
      timeframes: {
        setupTimeframe: normalizeString(source.setupTimeframe),
        entryTimeframe: normalizeString(source.entryTimeframe),
        higherTimeframe: normalizeString(source.higherTimeframe),
      },
      designNotes: normalizeString(source.designNotes),
      aiResearchSummary: normalizeString(source.aiResearchSummary),
    };

    if (source.runMode !== undefined) {
      payload.runMode = RUN_MODES.includes(normalizeString(source.runMode)) ? normalizeString(source.runMode) : 'off';
    } else {
      payload.paperEnabled = source.paperEnabled === true;
      payload.liveEnabled = source.liveEnabled === true;
      payload.allowLive = source.allowLive === true;
      payload.isPrimaryLive = source.isPrimaryLive === true;
    }

    if (source.logicName !== undefined) {
      payload.logicName = normalizeString(source.logicName) || PLACEHOLDER_SYMBOL_CUSTOM;
    }

    Object.entries(JSON_FIELD_DEFAULTS).forEach(([fieldName, fallbackValue]) => {
      const rawValue = source[`${fieldName}Json`] !== undefined ? source[`${fieldName}Json`] : source[fieldName];
      const parsed = parseJsonField(rawValue, fieldName, fallbackValue);
      if (!parsed.valid) {
        errors.push(parsed.error);
        return;
      }
      payload[fieldName] = parsed.value;
    });

    if (!payload.symbol) errors.push('symbol is required');
    if (!payload.symbolCustomName) errors.push('symbolCustomName is required');

    return {
      valid: errors.length === 0,
      errors,
      payload: errors.length === 0 ? payload : null,
    };
  }

  function serializeBacktestPayload(values) {
    const source = values || {};
    const errors = [];
    const record = source.record || {};
    const storedParameters = source.parameters || record.parameters || {};
    const parameters = {
      ...storedParameters,
    };
    if (storedParameters.enabled === false) {
      parameters.enabled = true;
      parameters.backtestEnabledOverride = true;
    }
    const initialBalance = Number(source.initialBalance == null || source.initialBalance === ''
      ? 500
      : source.initialBalance);

    const payload = {
      startDate: normalizeString(source.startDate),
      endDate: normalizeString(source.endDate),
      initialBalance,
      parameters,
      costModel: source.costModel || { spread: 0, commissionPerTrade: 0, slippage: 0 },
      options: {
        ...(source.options || {}),
        useHistoricalCandles: source.useHistoricalCandles !== false,
      },
    };

    if (!payload.startDate) errors.push('startDate is required');
    if (!payload.endDate) errors.push('endDate is required');
    if (!Number.isFinite(initialBalance) || initialBalance <= 0) {
      errors.push('initialBalance must be a positive number');
    }

    return {
      valid: errors.length === 0,
      errors,
      payload: errors.length === 0 ? payload : null,
    };
  }

  function normalizeBacktestError(response, fallbackMessage) {
    const source = response || {};
    const rawMessage = source.message || (source.error && source.error.message) || fallbackMessage || 'Failed to run SymbolCustom backtest';
    const reasonCode = source.reasonCode
      || (Array.isArray(source.errors) && source.errors[0] ? source.errors[0].reasonCode : null)
      || null;

    const isMt5NotConnected = reasonCode === SYMBOL_CUSTOM_MT5_NOT_CONNECTED
      || /MT5 not connected/i.test(rawMessage)
      || /MT5 is not connected/i.test(rawMessage);

    if (isMt5NotConnected) {
      return {
        message: SYMBOL_CUSTOM_MT5_NOT_CONNECTED_MESSAGE,
        hint: source.hint
          || (Array.isArray(source.errors) && source.errors[0] ? source.errors[0].hint : null)
          || SYMBOL_CUSTOM_MT5_NOT_CONNECTED_HINT,
        reasonCode: SYMBOL_CUSTOM_MT5_NOT_CONNECTED,
      };
    }

    if (rawMessage === 'SYMBOL_CUSTOM_BACKTEST_CANDLES_NOT_FOUND') {
      return {
        message: 'No historical candles found for selected symbol/timeframes/date range.',
        hint: null,
        reasonCode: rawMessage,
      };
    }

    return {
      message: rawMessage,
      hint: source.hint || null,
      reasonCode,
    };
  }

  return {
    PLACEHOLDER_SYMBOL_CUSTOM,
    PHASE_1_LIVE_WARNING,
    RUN_MODES,
    getRunMode,
    SYMBOL_CUSTOM_MT5_NOT_CONNECTED,
    SYMBOL_CUSTOM_MT5_NOT_CONNECTED_MESSAGE,
    SYMBOL_CUSTOM_MT5_NOT_CONNECTED_HINT,
    USDJPY_JPY_MACRO_REVERSAL_V1,
    XAUUSD_EMA50_PULLBACK_TREND_V1,
    XAUUSD_MICROSTRUCTURE_SCALP_V1,
    XAUUSD_VOLUME_PROFILE_STRATEGY_V1,
    XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1,
    PAPER_TRIAL_CANDIDATE_PRESET,
    XAUUSD_EMA50_PULLBACK_TREND_PRESET,
    XAUUSD_VOLUME_PROFILE_STRATEGY_PRESET,
    XAUUSD_ASIA_RANGE_BREAKOUT_PRESET,
    PAPER_TRIAL_PARAMETERS,
    XAUUSD_EMA50_PULLBACK_TREND_PARAMETERS,
    XAUUSD_VOLUME_PROFILE_STRATEGY_PARAMETERS,
    XAUUSD_ASIA_RANGE_BREAKOUT_PARAMETERS,
    JSON_FIELD_DEFAULTS,
    DEFAULT_PARAMETER_SCHEMA,
    parseJsonField,
    serializeJsonForEditor,
    serializeEditorPayload,
    serializeBacktestPayload,
    normalizeBacktestError,
    shouldShowLiveWarning,
    findMissingParameterSchemaFields,
    findMissingParameterKeys,
    hasMissingLogicSchema,
    buildSchemaSyncWarning,
    hasXauusdEma50PullbackParameters,
    hasXauusdVolumeProfileParameters,
    hasXauusdAsiaRangeBreakoutParameters,
    getSymbolCustomStrategyProfile,
    buildPaperReadiness,
    buildSymbolCustomSymbolSummaries,
    flattenSymbolCustomReportRow,
    buildSymbolCustomReportCsv,
  };
}));
