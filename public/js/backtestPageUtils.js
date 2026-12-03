(function initBacktestPageUtils(root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.BacktestPageUtils = factory();
  }
}(typeof self !== 'undefined' ? self : this, function createBacktestPageUtils() {
  const BACKTEST_MODE_STANDARD = 'standard';
  const BACKTEST_MODE_SYMBOL_CUSTOM = 'symbolCustom';
  const HISTORY_MODE_STANDARD = 'STANDARD';
  const HISTORY_MODE_SYMBOL_CUSTOM = 'SYMBOLCUSTOM';
  const PLACEHOLDER_SYMBOL_CUSTOM = 'PLACEHOLDER_SYMBOL_CUSTOM';
  const DEFAULT_BACKTEST_INITIAL_BALANCE = 500;

  const SYMBOL_CUSTOM_ERROR_MESSAGES = Object.freeze({
    SYMBOL_CUSTOM_BACKTEST_CANDLES_REQUIRED: 'No candles provided. Enable historical candle provider or provide candle data.',
    SYMBOL_CUSTOM_BACKTEST_CANDLES_NOT_FOUND: 'No historical candles found for selected symbol/timeframes/date range.',
    SYMBOL_CUSTOM_BACKTEST_DATE_RANGE_REQUIRED: 'Start Date and End Date are required.',
    SYMBOL_CUSTOM_MT5_NOT_CONNECTED: 'MT5 is not connected. Please connect MT5 first before running historical SymbolCustom backtest.',
    SYMBOL_CUSTOM_LOGIC_NOT_REGISTERED: 'This SymbolCustom logic is no longer registered. Select an active SymbolCustom record.',
    PLACEHOLDER_SYMBOL_CUSTOM: 'This SymbolCustom is placeholder-only and has no active backtest logic.',
  });

  function toNumber(value, fallback = 0) {
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
  }

  function parseInitialBalance(value, fallback) {
    const parsed = parseInt(value, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  }

  function formatBacktestElapsed(milliseconds = 0) {
    const totalSeconds = Math.max(0, Math.floor(toNumber(milliseconds, 0) / 1000));
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    const pad = (value) => String(value).padStart(2, '0');
    return hours > 0
      ? hours + ':' + pad(minutes) + ':' + pad(seconds)
      : pad(minutes) + ':' + pad(seconds);
  }

  function getBacktestProgressSnapshot(elapsedMs = 0, mode = BACKTEST_MODE_STANDARD) {
    const elapsed = Math.max(0, toNumber(elapsedMs, 0));
    const symbolCustom = mode === BACKTEST_MODE_SYMBOL_CUSTOM || mode === HISTORY_MODE_SYMBOL_CUSTOM;
    const stages = symbolCustom
      ? [
        { limit: 2500, percent: 8, stage: 'Preparing SymbolCustom request', detail: 'Collecting symbol, date range, parameters, and cost model.' },
        { limit: 8000, percent: 18, stage: 'Resolving historical candles', detail: 'Loading entry/setup timeframe candles for the selected window.' },
        { limit: 20000, percent: 36, stage: 'Building strategy context', detail: 'Preparing candle histories and SymbolCustom runtime state.' },
        { limit: 60000, percent: 62, stage: 'Simulating trades', detail: 'Walking candles, signals, exits, risk rules, and equity curve.' },
        { limit: 120000, percent: 78, stage: 'Finalizing result', detail: 'Calculating metrics, trade details, chart snapshot, and storage payload.' },
        { limit: Infinity, percent: 88, stage: 'Still running', detail: 'Large M1/M5 SymbolCustom windows can take several minutes; waiting for the server response.' },
      ]
      : [
        { limit: 2500, percent: 10, stage: 'Preparing backtest request', detail: 'Collecting symbol, strategy, timeframe, and parameters.' },
        { limit: 8000, percent: 24, stage: 'Loading candles', detail: 'Request sent; the server is resolving historical candles.' },
        { limit: 20000, percent: 44, stage: 'Calculating indicators', detail: 'Building indicator state and strategy context.' },
        { limit: 60000, percent: 66, stage: 'Simulating trades', detail: 'Walking candles, entries, exits, and equity curve.' },
        { limit: 120000, percent: 82, stage: 'Finalizing result', detail: 'Calculating metrics and preparing the chart payload.' },
        { limit: Infinity, percent: 90, stage: 'Still running', detail: 'The server is still working; the result will render as soon as it returns.' },
      ];

    const stage = stages.find((item) => elapsed < item.limit) || stages[stages.length - 1];
    return {
      elapsedMs: elapsed,
      elapsedLabel: formatBacktestElapsed(elapsed),
      percent: stage.percent,
      stage: stage.stage,
      detail: stage.detail,
      indeterminate: stage.limit === Infinity,
      source: 'estimate',
    };
  }

  function getLogicName(record = {}) {
    return record.logicName || record.registryLogicName || record.symbolCustomName || '';
  }

  function isPlaceholderSymbolCustom(record = {}) {
    return getLogicName(record) === PLACEHOLDER_SYMBOL_CUSTOM;
  }

  function getSymbolCustomBacktestEligibility(record = {}) {
    if (record.backtestEligibility && typeof record.backtestEligibility.eligible === 'boolean') {
      return {
        eligible: record.backtestEligibility.eligible,
        reason: record.backtestEligibility.reason || null,
      };
    }
    const status = String(record.status || '').trim().toLowerCase();
    if (isPlaceholderSymbolCustom(record)) {
      return { eligible: false, reason: 'placeholder' };
    }
    if (status === 'archived') {
      return { eligible: false, reason: 'archived' };
    }
    if (record.schemaSyncStatus && record.schemaSyncStatus.registered === false) {
      return { eligible: false, reason: 'unregistered' };
    }
    if (status === 'disabled') {
      return { eligible: false, reason: 'disabled' };
    }
    return { eligible: true, reason: null };
  }

  function isBacktestEligibleSymbolCustom(record = {}) {
    return getSymbolCustomBacktestEligibility(record).eligible;
  }

  function buildSymbolCustomBacktestableCountsBySymbol(records = []) {
    return (Array.isArray(records) ? records : []).reduce((counts, record) => {
      const symbol = String(record && record.symbol ? record.symbol : '').trim().toUpperCase();
      if (!symbol) return counts;
      if (!Object.prototype.hasOwnProperty.call(counts, symbol)) counts[symbol] = 0;
      if (isBacktestEligibleSymbolCustom(record)) counts[symbol] += 1;
      return counts;
    }, {});
  }

  function buildSymbolCustomOptionLabel(record = {}) {
    const displayName = record.displayName
      || record.symbolCustomName
      || record._id
      || 'SymbolCustom';
    const identity = record.symbolCustomName && record.symbolCustomName !== displayName
      ? ' — ' + record.symbolCustomName
      : '';
    const status = record.status ? ' [' + record.status + ']' : '';
    return displayName + identity + status;
  }

  function buildNoEligibleSymbolCustomWarning(records = []) {
    const counts = (records || []).reduce((result, record) => {
      const reason = getSymbolCustomBacktestEligibility(record).reason || 'unavailable';
      result[reason] = (result[reason] || 0) + 1;
      return result;
    }, {});
    const labels = {
      archived: 'archived',
      disabled: 'disabled',
      unregistered: 'unregistered',
      placeholder: 'placeholder-only',
      unavailable: 'unavailable',
    };
    const detail = Object.keys(counts)
      .map((reason) => counts[reason] + ' ' + (labels[reason] || reason))
      .join(', ');
    return 'No backtest-ready SymbolCustom found for this symbol.'
      + (detail ? ' Excluded: ' + detail + '.' : '');
  }

  function buildStandardBacktestPayload(values = {}) {
    const payload = {
      symbol: values.symbol,
      strategyType: values.strategyType,
      timeframe: values.timeframe || undefined,
      startDate: values.startDate,
      endDate: values.endDate,
      initialBalance: parseInitialBalance(values.initialBalance, DEFAULT_BACKTEST_INITIAL_BALANCE),
      parameterPreset: values.parameterPreset || 'default',
      strategyParams: values.strategyParams || null,
    };

    return payload;
  }

  function buildStandardAllStrategiesPayload(values = {}) {
    return {
      symbol: values.symbol,
      timeframe: values.timeframe || undefined,
      startDate: values.startDate,
      endDate: values.endDate,
      initialBalance: parseInitialBalance(values.initialBalance, DEFAULT_BACKTEST_INITIAL_BALANCE),
    };
  }

  function buildSymbolCustomBacktestRequest(symbolCustom = {}, values = {}) {
    const storedParameters = symbolCustom.parameters || {};
    const parameters = {
      ...storedParameters,
    };
    if (storedParameters.enabled === false) {
      parameters.enabled = true;
      parameters.backtestEnabledOverride = true;
    }

    return {
      endpoint: '/api/symbol-customs/' + encodeURIComponent(symbolCustom._id || '') + '/backtest',
      payload: {
        startDate: values.startDate,
        endDate: values.endDate,
        initialBalance: parseInitialBalance(values.initialBalance, DEFAULT_BACKTEST_INITIAL_BALANCE),
        parameters,
        costModel: {
          spread: 0,
          commissionPerTrade: 0,
          slippage: 0,
        },
        options: {
          useHistoricalCandles: true,
        },
      },
    };
  }

  function buildSymbolCustomPresetComparisonRequest(symbolCustom = {}, values = {}) {
    return {
      endpoint: '/api/symbol-customs/' + encodeURIComponent(symbolCustom._id || '') + '/preset-comparison',
      payload: {
        startDate: values.startDate,
        endDate: values.endDate,
        initialBalance: parseInitialBalance(values.initialBalance, DEFAULT_BACKTEST_INITIAL_BALANCE),
        costModel: values.costModel || {
          spread: 0,
          commissionPerTrade: 0,
          slippage: 0,
        },
      },
    };
  }

  function buildSymbolCustomCandidateValidationRequest(symbolCustom = {}, values = {}) {
    return {
      endpoint: '/api/symbol-customs/' + encodeURIComponent(symbolCustom._id || '') + '/candidate-validation',
      payload: {
        candidateName: values.candidateName || 'buy_session_conservative',
        candidateParameters: values.candidateParameters || {},
        windows: values.windows || [
          { label: '2M', startDate: '2026-03-15', endDate: '2026-05-15' },
          { label: '4M', startDate: '2026-01-15', endDate: '2026-05-15' },
          { label: '8M', startDate: '2025-09-15', endDate: '2026-05-15' },
          { label: '12M', startDate: '2025-05-15', endDate: '2026-05-15' },
        ],
        initialBalance: parseInitialBalance(values.initialBalance, DEFAULT_BACKTEST_INITIAL_BALANCE),
        costModel: values.costModel || {
          spread: 0,
          commissionPerTrade: 0,
          slippage: 0,
        },
      },
    };
  }

  function buildSymbolCustomApplyCandidateRequest(symbolCustom = {}, values = {}) {
    return {
      endpoint: '/api/symbol-customs/' + encodeURIComponent(symbolCustom._id || '') + '/apply-candidate',
      payload: {
        candidateName: values.candidateName || 'candidate',
        parameters: values.parameters || values.candidateParameters || {},
      },
    };
  }

  function getSymbolCustomSelectionState(records = [], selectedId = null) {
    const sourceRows = Array.isArray(records) ? records : [];
    if (sourceRows.length === 0) {
      return {
        rows: sourceRows,
        selectedRecord: null,
        runEnabled: false,
        warning: 'No SymbolCustom found for this symbol.',
      };
    }

    const rows = sourceRows.filter(isBacktestEligibleSymbolCustom);
    if (rows.length === 0) {
      const placeholderOnly = sourceRows.every((record) => isPlaceholderSymbolCustom(record));
      return {
        rows,
        selectedRecord: null,
        runEnabled: false,
        warning: placeholderOnly
          ? 'Placeholder only. No active backtest logic.'
          : buildNoEligibleSymbolCustomWarning(sourceRows),
      };
    }

    const selectedRecord = rows.find((record) => record._id === selectedId)
      || rows[0];

    return {
      rows,
      selectedRecord,
      runEnabled: Boolean(selectedRecord),
      warning: '',
    };
  }

  function normalizeBacktestError(response, fallbackMessage) {
    const source = response || {};
    const nested = Array.isArray(source.errors) && source.errors.length ? source.errors[0] : {};
    const rawMessage = source.message || (source.error && source.error.message) || fallbackMessage || 'Backtest failed';
    const reasonCode = source.reasonCode || nested.reasonCode || null;
    const rawText = String(rawMessage || '');

    if (
      reasonCode === 'SYMBOL_CUSTOM_MT5_NOT_CONNECTED'
      || /MT5 not connected/i.test(rawText)
      || /MT5 is not connected/i.test(rawText)
    ) {
      return {
        message: SYMBOL_CUSTOM_ERROR_MESSAGES.SYMBOL_CUSTOM_MT5_NOT_CONNECTED,
        reasonCode: 'SYMBOL_CUSTOM_MT5_NOT_CONNECTED',
        hint: source.hint || nested.hint || 'Go to Dashboard/Diagnostics and connect MT5, then retry.',
      };
    }

    const mapped = SYMBOL_CUSTOM_ERROR_MESSAGES[reasonCode] || SYMBOL_CUSTOM_ERROR_MESSAGES[rawText];
    if (mapped) {
      const mappedReasonCode = reasonCode || rawText;
      const defaultHint = mappedReasonCode === 'SYMBOL_CUSTOM_BACKTEST_CANDLES_NOT_FOUND'
        ? 'This SymbolCustom needs entry-timeframe candles. Load more history in MT5 or choose a date range covered by the terminal history cache.'
        : null;
      return {
        message: mapped,
        reasonCode: mappedReasonCode,
        hint: source.hint || nested.hint || defaultHint,
      };
    }

    return {
      message: rawText,
      reasonCode,
      hint: source.hint || nested.hint || null,
    };
  }

  function normalizeSymbolCustomTrade(trade = {}, index = 0, fallbackModule = null) {
    return {
      ...trade,
      tradeId: trade.tradeId != null ? trade.tradeId : (trade.id != null ? trade.id : index + 1),
      direction: trade.direction || trade.type || trade.side || '--',
      entryReason: trade.entryReason || trade.reason || '',
      setupReason: trade.setupReason || trade.reason || '',
      exitReason: trade.exitReasonText
        || (trade.exitReasonDetail ? `${trade.exitReason || 'MANUAL_CLOSE'}: ${trade.exitReasonDetail}` : trade.exitReason)
        || '',
      profitLoss: trade.profitLoss != null ? trade.profitLoss : trade.pnl,
      profitPips: trade.profitPips != null ? trade.profitPips : null,
      module: trade.module || trade.logicName || fallbackModule || 'SymbolCustom',
    };
  }

  function buildSymbolCustomChartData(result = {}) {
    if (result.chartData) {
      const chartData = { ...result.chartData };
      if ((!Array.isArray(chartData.panels) || chartData.panels.length === 0) && Array.isArray(chartData.candles)) {
        chartData.panels = [{ kind: 'price', title: 'Price', series: [], referenceLines: [] }];
      }
      return chartData;
    }

    const candles = Array.isArray(result.candles)
      ? result.candles
      : (result.candles && Array.isArray(result.candles.entry) ? result.candles.entry : []);
    if (!candles.length) return null;

    return {
      source: 'symbolCustom',
      symbol: result.symbol,
      strategy: result.symbolCustomName || result.strategy || 'SymbolCustom',
      effectiveTimeframe: result.timeframes && result.timeframes.entryTimeframe ? result.timeframes.entryTimeframe : '--',
      period: {
        start: result.startDate,
        end: result.endDate,
      },
      candles,
      panels: [{ kind: 'price', title: 'Price', series: [], referenceLines: [] }],
      tradeEvents: (result.trades || []).map((trade, index) => normalizeSymbolCustomTrade(trade, index, result.logicName)),
    };
  }

  function normalizeSymbolCustomSummary(result = {}) {
    const summary = result.summary || {};
    const initialBalance = toNumber(result.initialBalance, 0);
    const netPnl = toNumber(summary.netPnl, 0);
    const returnPercent = initialBalance > 0 ? (netPnl / initialBalance) * 100 : 0;
    const maxDrawdown = toNumber(summary.maxDrawdown, 0);
    const maxDrawdownPercent = initialBalance > 0 ? (maxDrawdown / initialBalance) * 100 : 0;

    return {
      ...summary,
      totalTrades: summary.totalTrades != null ? summary.totalTrades : (summary.trades || 0),
      winRate: summary.winRate != null ? summary.winRate : 0,
      neutralTrades: summary.neutralTrades != null ? summary.neutralTrades : 0,
      neutralRate: summary.neutralRate != null ? summary.neutralRate : 0,
      profitFactor: summary.profitFactor != null ? summary.profitFactor : 0,
      returnPercent,
      netProfitMoney: netPnl,
      maxDrawdownPercent,
      sharpeRatio: summary.sharpeRatio != null ? summary.sharpeRatio : '--',
      averageWinPips: summary.averageWinPips != null ? summary.averageWinPips : '--',
      averageLossPips: summary.averageLossPips != null ? summary.averageLossPips : '--',
      maxConsecutiveWins: summary.maxConsecutiveWins != null ? summary.maxConsecutiveWins : '--',
      maxConsecutiveLosses: summary.maxConsecutiveLosses != null ? summary.maxConsecutiveLosses : '--',
    };
  }

  function normalizeBacktestResult(result, mode = BACKTEST_MODE_STANDARD) {
    if (mode !== BACKTEST_MODE_SYMBOL_CUSTOM) return result;
    const source = result || {};
    return {
      ...source,
      mode: HISTORY_MODE_SYMBOL_CUSTOM,
      source: 'symbolCustom',
      strategy: source.symbolCustomName || source.strategy || 'SymbolCustom',
      summary: normalizeSymbolCustomSummary(source),
      trades: (source.trades || []).map((trade, index) => normalizeSymbolCustomTrade(trade, index, source.logicName)),
      chartData: buildSymbolCustomChartData(source),
      parameterPreset: 'symbolCustom',
      parameterSource: {
        hasStoredParameters: Boolean(source.parameters),
        hasRuntimeOverrides: false,
      },
    };
  }

  function normalizeBacktestHistoryRow(record = {}, mode = BACKTEST_MODE_STANDARD) {
    if (mode === BACKTEST_MODE_SYMBOL_CUSTOM) {
      const normalized = normalizeBacktestResult(record, BACKTEST_MODE_SYMBOL_CUSTOM);
      return {
        id: record._id,
        mode: HISTORY_MODE_SYMBOL_CUSTOM,
        source: 'symbolCustom',
        createdAt: record.createdAt,
        symbol: record.symbol,
        label: record.symbolCustomName || '--',
        logicName: record.logicName || '--',
        summary: normalized.summary || {},
      };
    }

    return {
      id: record._id,
      mode: HISTORY_MODE_STANDARD,
      source: 'six_strategy',
      createdAt: record.createdAt,
      symbol: record.symbol,
      label: record.strategy || '--',
      logicName: record.strategy || '--',
      summary: record.summary || {},
    };
  }

  function getBacktestHistoryRowKey(row = {}) {
    const id = row.id != null ? row.id : row._id;
    if (id === undefined || id === null || id === '') return '';
    const mode = row.mode || HISTORY_MODE_STANDARD;
    return String(mode) + ':' + String(id);
  }

  function mergeBacktestHistoryRows(existingRows = [], incomingRows = []) {
    const merged = Array.isArray(existingRows) ? [...existingRows] : [];
    const seen = new Set(merged.map(getBacktestHistoryRowKey));

    (Array.isArray(incomingRows) ? incomingRows : []).forEach((row) => {
      const key = getBacktestHistoryRowKey(row);
      if (!row || !key || seen.has(key)) return;
      seen.add(key);
      merged.push(row);
    });

    return merged;
  }

  function normalizeBacktestHistoryPagination(response = {}, request = {}, itemCount = 0) {
    const source = response.pagination && typeof response.pagination === 'object'
      ? response.pagination
      : null;
    const sourcePage = source && source.page != null ? source.page : request.page;
    const sourcePageSize = source && source.pageSize != null ? source.pageSize : request.pageSize;
    const page = Math.max(1, Math.floor(toNumber(sourcePage, 1)));
    const pageSize = Math.min(100, Math.max(1, Math.floor(toNumber(
      sourcePageSize,
      50
    ))));

    if (!source) {
      return {
        page,
        pageSize,
        total: Math.max(0, Number(itemCount) || 0),
        totalPages: itemCount > 0 ? 1 : 0,
        hasMore: false,
      };
    }

    const total = Math.max(0, Math.floor(toNumber(source.total, itemCount)));
    const totalPages = Math.max(0, Math.floor(toNumber(
      source.totalPages,
      total > 0 ? Math.ceil(total / pageSize) : 0
    )));
    return {
      page,
      pageSize,
      total,
      totalPages,
      hasMore: typeof source.hasMore === 'boolean' ? source.hasMore : page < totalPages,
    };
  }

  function buildNoTradeDiagnostics(result = {}, limit = 8) {
    const summary = result && result.summary && typeof result.summary === 'object'
      ? result.summary
      : {};
    const totalTrades = toNumber(summary.totalTrades != null ? summary.totalTrades : summary.trades, 0);
    const failed = result.status === 'failed' || result.status === 'invalid_data';
    if (failed || totalTrades > 0) return null;

    const counts = summary.noSignalReasonCounts && typeof summary.noSignalReasonCounts === 'object'
      ? summary.noSignalReasonCounts
      : {};
    const reasons = Object.entries(counts)
      .map(([reason, count]) => ({
        reason: String(reason || 'NO_SIGNAL').trim() || 'NO_SIGNAL',
        count: Math.max(0, toNumber(count, 0)),
      }))
      .filter((item) => item.count > 0)
      .sort((left, right) => right.count - left.count || left.reason.localeCompare(right.reason))
      .slice(0, Math.max(1, toNumber(limit, 8)));
    const rawSignals = Math.max(0, toNumber(summary.rawSignals, 0));
    const rejectedSignals = Math.max(0, toNumber(summary.rejectedSignals, 0));

    return {
      kind: rawSignals > 0 ? 'signals_rejected' : 'strategy_no_signal',
      title: rawSignals > 0
        ? 'Backtest completed, but every signal was rejected before entry.'
        : 'Backtest completed, but the strategy produced no executable trades.',
      detail: reasons.length > 0
        ? 'This is a strategy-filter outcome, not a candle or chart failure.'
        : 'No per-candle rejection reasons were recorded for this result.',
      rawSignals,
      rejectedSignals,
      reasons,
    };
  }

  function normalizeChartTimestamp(value) {
    if (value === undefined || value === null || value === '') return null;
    if (value instanceof Date) {
      const ms = value.getTime();
      return Number.isFinite(ms) ? ms : null;
    }
    if (typeof value === 'number') {
      return Number.isFinite(value) ? value : null;
    }
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }

  function formatCandleDiagnosticTime(value) {
    const ms = normalizeChartTimestamp(value);
    if (!Number.isFinite(ms)) return value ? String(value) : '--';
    return new Date(ms).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
  }

  function formatCandleDiagnosticRange(range = {}) {
    const from = firstPresent(range.from, range.start, range.startDate);
    const to = firstPresent(range.to, range.end, range.endDate);
    if (!from && !to) return '--';
    return formatCandleDiagnosticTime(from) + ' -> ' + formatCandleDiagnosticTime(to);
  }

  function summarizeCandleDiagnosticRanges(ranges = [], options = {}) {
    if (!Array.isArray(ranges) || ranges.length === 0) return '--';
    const maxRanges = Math.max(1, Number(options.maxRanges) || 2);
    const parts = ranges.slice(0, maxRanges).map((range) => {
      const base = formatCandleDiagnosticRange(range);
      if (options.includeCandleCount && range && range.candleCount != null) {
        return base + ' (' + Number(range.candleCount || 0).toLocaleString('en-US') + ' candles)';
      }
      return base;
    });
    if (ranges.length > maxRanges) {
      parts.push('+' + (ranges.length - maxRanges) + ' more');
    }
    return parts.join('; ');
  }

  function formatCandleDiagnosticNumber(value) {
    const number = Number(value);
    return Number.isFinite(number) ? number.toLocaleString('en-US') : '--';
  }

  function formatCandleDiagnosticTiming(diagnostic = {}) {
    const parts = [];
    if (diagnostic.fetchMs != null) parts.push('fetch ' + formatBacktestElapsed(diagnostic.fetchMs));
    if (diagnostic.storeMs != null) parts.push('store ' + formatBacktestElapsed(diagnostic.storeMs));
    if (diagnostic.totalMs != null) parts.push('total ' + formatBacktestElapsed(diagnostic.totalMs));
    return parts.length ? parts.join(' / ') : '--';
  }

  function isSymbolCustomCandleDiagnostics(diagnostics = {}) {
    if (!diagnostics || typeof diagnostics !== 'object') return false;
    return Object.prototype.hasOwnProperty.call(diagnostics, 'entryCandles')
      || Object.prototype.hasOwnProperty.call(diagnostics, 'setupCandles')
      || Object.prototype.hasOwnProperty.call(diagnostics, 'higherCandles');
  }

  function buildStandardCandleDiagnosticRows(diagnostics = {}) {
    const labels = {
      primary: 'Primary',
      entry: 'Entry',
      higher: 'Higher',
    };
    return ['primary', 'entry', 'higher']
      .map((role) => {
        const diagnostic = diagnostics && diagnostics[role];
        if (!diagnostic || typeof diagnostic !== 'object') return null;
        const missingRanges = Array.isArray(diagnostic.missingRanges) ? diagnostic.missingRanges : [];
        const fetchedRanges = Array.isArray(diagnostic.fetchedRanges) ? diagnostic.fetchedRanges : [];
        const requestedMissingRanges = Array.isArray(diagnostic.requestedMissingRanges)
          ? diagnostic.requestedMissingRanges
          : [];
        const sourceMap = {
          cache: 'Cache',
          mt5: 'MT5',
          'cache+mt5': 'Cache + MT5',
        };
        const source = diagnostic.cacheBypassed
          ? 'MT5 direct'
          : (sourceMap[diagnostic.source] || diagnostic.source || '--');
        const coverageComplete = diagnostic.coverageComplete !== false && missingRanges.length === 0;
        const range = diagnostic.dataExtent
          ? formatCandleDiagnosticRange(diagnostic.dataExtent)
          : summarizeCandleDiagnosticRanges(diagnostic.coveredRanges);
        return {
          role: labels[role],
          timeframe: diagnostic.timeframe || '--',
          source,
          candles: formatCandleDiagnosticNumber(diagnostic.candleCount),
          status: coverageComplete ? 'Complete' : 'Incomplete',
          statusTone: coverageComplete ? 'ok' : 'warning',
          range,
          requested: summarizeCandleDiagnosticRanges(requestedMissingRanges),
          fetched: summarizeCandleDiagnosticRanges(fetchedRanges, { includeCandleCount: true }),
          missing: summarizeCandleDiagnosticRanges(missingRanges),
          timing: formatCandleDiagnosticTiming(diagnostic),
          warning: coverageComplete
            ? ''
            : labels[role] + ' candle coverage is incomplete. Missing: ' + summarizeCandleDiagnosticRanges(missingRanges),
        };
      })
      .filter(Boolean);
  }

  function buildSymbolCustomCandleDiagnosticRows(diagnostics = {}) {
    const roles = [
      { role: 'Entry', timeframe: 'entryTimeframe', candles: 'entryCandles', first: 'entryFirstTime', last: 'entryLastTime' },
      { role: 'Setup', timeframe: 'setupTimeframe', candles: 'setupCandles', first: 'setupFirstTime', last: 'setupLastTime' },
      { role: 'Higher', timeframe: 'higherTimeframe', candles: 'higherCandles', first: 'higherFirstTime', last: 'higherLastTime' },
    ];
    return roles
      .map((config) => {
        const candleCount = diagnostics[config.candles];
        const timeframe = diagnostics[config.timeframe];
        if (candleCount == null && !timeframe) return null;
        const count = Number(candleCount || 0);
        const hasCandles = count > 0;
        return {
          role: config.role,
          timeframe: timeframe || '--',
          source: 'Historical provider',
          candles: formatCandleDiagnosticNumber(candleCount),
          status: hasCandles ? 'Loaded' : 'No candles',
          statusTone: hasCandles ? 'ok' : 'warning',
          range: hasCandles
            ? formatCandleDiagnosticRange({ from: diagnostics[config.first], to: diagnostics[config.last] })
            : '--',
          requested: '--',
          fetched: '--',
          missing: hasCandles ? '--' : 'No candles returned for this role',
          timing: '--',
          warning: hasCandles ? '' : config.role + ' timeframe has no historical candles for this run.',
        };
      })
      .filter(Boolean);
  }

  function buildCandleDiagnosticsViewModel(diagnostics = null, chartData = null) {
    const rows = diagnostics && isSymbolCustomCandleDiagnostics(diagnostics)
      ? buildSymbolCustomCandleDiagnosticRows(diagnostics)
      : buildStandardCandleDiagnosticRows(diagnostics || {});
    const warnings = rows
      .map((row) => row.warning)
      .filter(Boolean);
    const windowing = chartData && chartData.windowing && chartData.windowing.enabled
      ? {
        enabled: true,
        loadedCandleCount: formatCandleDiagnosticNumber(
          firstPresent(chartData.windowing.loadedCandleCount, Array.isArray(chartData.candles) ? chartData.candles.length : null)
        ),
        totalCandleCount: formatCandleDiagnosticNumber(chartData.windowing.totalCandleCount),
        range: chartData.windowing.range ? formatCandleDiagnosticRange(chartData.windowing.range) : '--',
        endpoint: chartData.windowing.endpoint || '',
      }
      : null;
    const visible = rows.length > 0 || Boolean(windowing);
    const summaryParts = [];
    if (rows.length > 0) summaryParts.push(rows.length + ' candle stream' + (rows.length === 1 ? '' : 's'));
    if (windowing) {
      summaryParts.push('raw window ' + windowing.loadedCandleCount + ' / ' + windowing.totalCandleCount);
    }
    return {
      visible,
      rows,
      warnings,
      windowing,
      summary: summaryParts.join(' | '),
    };
  }

  function inferCandleIntervalMs(candles = []) {
    const times = (Array.isArray(candles) ? candles : [])
      .map((candle) => normalizeChartTimestamp(candle && candle.time))
      .filter((time) => Number.isFinite(time))
      .sort((a, b) => a - b);
    const deltas = [];
    for (let index = 1; index < times.length; index += 1) {
      const delta = times[index] - times[index - 1];
      if (delta > 0) deltas.push(delta);
    }
    if (!deltas.length) return null;
    deltas.sort((a, b) => a - b);
    return deltas[Math.floor(deltas.length / 2)] || null;
  }

  function parseTimeframeIntervalMs(value) {
    if (value === undefined || value === null) return null;
    const text = String(value).trim().toLowerCase();
    const suffixMatch = text.match(/^(\d+)\s*([mhdw])$/);
    const prefixMatch = text.match(/^([mhdw])\s*(\d+)$/);
    if (!suffixMatch && !prefixMatch) return null;
    const amount = suffixMatch ? Number(suffixMatch[1]) : Number(prefixMatch[2]);
    const unit = suffixMatch ? suffixMatch[2] : prefixMatch[1];
    if (!Number.isFinite(amount) || amount <= 0) return null;
    const multipliers = {
      m: 60 * 1000,
      h: 60 * 60 * 1000,
      d: 24 * 60 * 60 * 1000,
      w: 7 * 24 * 60 * 60 * 1000,
    };
    return multipliers[unit] ? amount * multipliers[unit] : null;
  }

  function buildTradeFocusRange(trade = {}, chartData = {}, options = {}) {
    const entryMs = normalizeChartTimestamp(trade && trade.entryTime);
    if (!Number.isFinite(entryMs)) {
      return {
        valid: false,
        reason: 'missing_entry_time',
        from: null,
        to: null,
        fromMs: null,
        toMs: null,
      };
    }

    const parsedExitMs = normalizeChartTimestamp(trade && trade.exitTime);
    const exitMs = Number.isFinite(parsedExitMs) ? Math.max(entryMs, parsedExitMs) : entryMs;
    const candles = Array.isArray(chartData && chartData.candles) ? chartData.candles : [];
    const intervalMs = Number(options.intervalMs)
      || inferCandleIntervalMs(candles)
      || parseTimeframeIntervalMs(chartData && (chartData.effectiveTimeframe || chartData.timeframe))
      || (60 * 60 * 1000);
    const safeIntervalMs = Number.isFinite(intervalMs) && intervalMs > 0 ? intervalMs : (60 * 60 * 1000);
    const minCandles = Math.max(2, Math.floor(Number(options.minCandles) || 24));
    const minWindowMs = safeIntervalMs * Math.max(1, minCandles - 1);
    const tradeWindowMs = Math.max(safeIntervalMs, exitMs - entryMs);
    const paddingRatio = Number.isFinite(Number(options.paddingRatio)) ? Number(options.paddingRatio) : 0.1;
    const paddingMs = Math.max(safeIntervalMs * 4, tradeWindowMs * paddingRatio);
    let fromMs = entryMs - paddingMs;
    let toMs = exitMs + paddingMs;

    if ((toMs - fromMs) < minWindowMs) {
      const centerMs = entryMs + ((exitMs - entryMs) / 2);
      fromMs = centerMs - (minWindowMs / 2);
      toMs = centerMs + (minWindowMs / 2);
    }

    return {
      valid: true,
      reason: null,
      from: new Date(fromMs).toISOString(),
      to: new Date(toMs).toISOString(),
      fromMs,
      toMs,
      entryMs,
      exitMs,
      intervalMs: safeIntervalMs,
      minCandles,
    };
  }

  function getSafeWindowedChartRange(chartData = {}, requestedRange = {}, options = {}) {
    const candles = (Array.isArray(chartData.candles) ? chartData.candles : [])
      .map((candle, index) => ({
        index,
        time: candle && candle.time,
        ms: normalizeChartTimestamp(candle && candle.time),
      }))
      .filter((item) => Number.isFinite(item.ms))
      .sort((left, right) => left.ms - right.ms);

    if (!candles.length) {
      return {
        from: requestedRange.from || null,
        to: requestedRange.to || null,
        adjusted: false,
        candleCount: 0,
      };
    }

    const requestedFromMs = normalizeChartTimestamp(requestedRange.from);
    const requestedToMs = normalizeChartTimestamp(requestedRange.to);
    const fullFrom = candles[0].time;
    const fullTo = candles[candles.length - 1].time;
    if (!Number.isFinite(requestedFromMs) || !Number.isFinite(requestedToMs)) {
      return {
        from: fullFrom,
        to: fullTo,
        adjusted: true,
        candleCount: candles.length,
      };
    }

    const rangeFromMs = Math.min(requestedFromMs, requestedToMs);
    const rangeToMs = Math.max(requestedFromMs, requestedToMs);
    const inRangeIndexes = [];
    candles.forEach((candle) => {
      if (candle.ms >= rangeFromMs && candle.ms <= rangeToMs) {
        inRangeIndexes.push(candle.index);
      }
    });

    const minCandles = Math.max(2, Math.floor(Number(options.minCandles) || 8));
    if (inRangeIndexes.length >= Math.min(minCandles, candles.length)) {
      return {
        from: new Date(rangeFromMs).toISOString(),
        to: new Date(rangeToMs).toISOString(),
        adjusted: false,
        candleCount: inRangeIndexes.length,
      };
    }

    const centerMs = rangeFromMs + ((rangeToMs - rangeFromMs) / 2);
    let nearestIndex = 0;
    let nearestDistance = Infinity;
    candles.forEach((candle, index) => {
      const distance = Math.abs(candle.ms - centerMs);
      if (distance < nearestDistance) {
        nearestDistance = distance;
        nearestIndex = index;
      }
    });

    const halfWindow = Math.floor(minCandles / 2);
    const startIndex = Math.max(0, nearestIndex - halfWindow);
    const endIndex = Math.min(candles.length - 1, startIndex + minCandles - 1);
    const normalizedStart = Math.max(0, Math.min(startIndex, endIndex - minCandles + 1));

    return {
      from: candles[normalizedStart].time,
      to: candles[endIndex].time,
      adjusted: true,
      candleCount: endIndex - normalizedStart + 1,
    };
  }

  function buildCandleTimeSnapper(candles = [], options = {}) {
    const index = (Array.isArray(candles) ? candles : [])
      .map((candle, candleIndex) => ({
        candleIndex,
        time: candle && candle.time,
        ms: normalizeChartTimestamp(candle && candle.time),
      }))
      .filter((item) => Number.isFinite(item.ms))
      .sort((a, b) => a.ms - b.ms);
    const inferredInterval = inferCandleIntervalMs(candles);
    const maxDistanceMs = Number.isFinite(Number(options.maxDistanceMs))
      ? Number(options.maxDistanceMs)
      : (inferredInterval ? inferredInterval * 0.75 : 0);

    return function snapChartTime(value) {
      const targetMs = normalizeChartTimestamp(value);
      if (!Number.isFinite(targetMs) || index.length === 0 || maxDistanceMs <= 0) {
        return {
          time: value,
          originalTime: value,
          snapped: false,
          candleIndex: null,
          distanceMs: null,
        };
      }

      let low = 0;
      let high = index.length - 1;
      while (low <= high) {
        const mid = Math.floor((low + high) / 2);
        if (index[mid].ms < targetMs) low = mid + 1;
        else high = mid - 1;
      }

      const candidates = [index[low], index[low - 1]].filter(Boolean);
      let best = null;
      candidates.forEach((candidate) => {
        const distance = Math.abs(candidate.ms - targetMs);
        if (!best || distance < best.distanceMs) {
          best = { ...candidate, distanceMs: distance };
        }
      });

      if (!best || best.distanceMs > maxDistanceMs) {
        return {
          time: value,
          originalTime: value,
          snapped: false,
          candleIndex: null,
          distanceMs: best ? best.distanceMs : null,
        };
      }

      return {
        time: best.time,
        originalTime: value,
        snapped: best.time !== value,
        candleIndex: best.candleIndex,
        distanceMs: best.distanceMs,
      };
    };
  }

  function buildTradeMarkerPoint(trade = {}, stage = 'entry', snapTime = null) {
    const rawTime = stage === 'exit' ? trade.exitTime : trade.entryTime;
    const rawPrice = stage === 'exit' ? trade.exitPrice : trade.entryPrice;
    const snapped = typeof snapTime === 'function'
      ? snapTime(rawTime)
      : { time: rawTime, originalTime: rawTime, snapped: false, candleIndex: null, distanceMs: null };
    const price = Number(rawPrice);

    return {
      tradeId: firstPresent(trade.tradeId, trade.id),
      stage,
      x: snapped.time,
      y: Number.isFinite(price) ? price : rawPrice,
      originalTime: rawTime,
      snapped: Boolean(snapped.snapped),
      candleIndex: snapped.candleIndex,
      distanceMs: snapped.distanceMs,
    };
  }

  function buildTradePathSegments(trades = [], snapTime = null) {
    const x = [];
    const y = [];
    const customdata = [];
    const text = [];
    const segments = [];

    (Array.isArray(trades) ? trades : []).forEach((trade, index) => {
      const entry = buildTradeMarkerPoint(trade, 'entry', snapTime);
      const exit = buildTradeMarkerPoint(trade, 'exit', snapTime);
      const entryPrice = Number(entry.y);
      const exitPrice = Number(exit.y);
      const tradeId = firstPresent(trade.tradeId, trade.id, index + 1);

      if (!entry.x || !exit.x || !Number.isFinite(entryPrice) || !Number.isFinite(exitPrice)) {
        return;
      }

      const label = 'Trade #' + tradeId + ' Entry -> Exit';
      x.push(entry.x, exit.x, null);
      y.push(entryPrice, exitPrice, null);
      customdata.push([String(tradeId)], [String(tradeId)], [String(tradeId)]);
      text.push(label, label, '');
      segments.push({
        tradeId,
        entry,
        exit,
      });
    });

    return { x, y, customdata, text, segments };
  }

  function shouldUseGpuScatter(chartData = {}, tradeEvents = [], threshold = 5000) {
    const candleCount = Array.isArray(chartData.candles) ? chartData.candles.length : 0;
    const panelPoints = (Array.isArray(chartData.panels) ? chartData.panels : []).reduce((sum, panel) => {
      return sum + (Array.isArray(panel.series) ? panel.series : []).reduce((seriesSum, series) => {
        return seriesSum + (Array.isArray(series.values) ? series.values.length : 0);
      }, 0);
    }, 0);
    const markerPoints = (Array.isArray(tradeEvents) ? tradeEvents.length : 0) * 2;
    return candleCount + panelPoints + markerPoints >= threshold;
  }

  function buildChartRangebreaks(chartData = {}) {
    const candles = Array.isArray(chartData.candles) ? chartData.candles : [];
    if (candles.length < 2) return [];

    const hasWeekendCandles = candles.some((candle) => {
      const ms = normalizeChartTimestamp(candle && candle.time);
      if (!Number.isFinite(ms)) return false;
      const day = new Date(ms).getUTCDay();
      return day === 0 || day === 6;
    });

    return hasWeekendCandles ? [] : [{ bounds: ['sat', 'mon'] }];
  }

  function getRangeBoundsMs(range = null) {
    if (!range || !range.from || !range.to) return null;
    const fromMs = normalizeChartTimestamp(range.from);
    const toMs = normalizeChartTimestamp(range.to);
    if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) return null;
    return {
      fromMs: Math.min(fromMs, toMs),
      toMs: Math.max(fromMs, toMs),
    };
  }

  function getWindowedChartFullRange(chartData = {}) {
    const windowRange = chartData && chartData.windowing && chartData.windowing.range;
    const from = windowRange && windowRange.from;
    const to = windowRange && windowRange.to;
    const bounds = getRangeBoundsMs({ from, to });
    if (!bounds) return null;
    return {
      from: new Date(bounds.fromMs).toISOString(),
      to: new Date(bounds.toMs).toISOString(),
    };
  }

  function findFirstCandleIndexAtOrAfter(candles = [], targetMs) {
    let low = 0;
    let high = candles.length;
    while (low < high) {
      const middle = low + Math.floor((high - low) / 2);
      const middleMs = normalizeChartTimestamp(candles[middle] && candles[middle].time);
      if (!Number.isFinite(middleMs) || middleMs < targetMs) {
        low = middle + 1;
      } else {
        high = middle;
      }
    }
    return low;
  }

  function countCandlesInRange(candles = [], range = null) {
    const rows = Array.isArray(candles) ? candles : [];
    const bounds = getRangeBoundsMs(range);
    if (!bounds || rows.length === 0) return 0;
    const start = findFirstCandleIndexAtOrAfter(rows, bounds.fromMs);
    const end = findFirstCandleIndexAtOrAfter(rows, bounds.toMs + 1);
    return Math.max(0, end - start);
  }

  function rangeContainsRange(outerRange = null, innerRange = null) {
    const outer = getRangeBoundsMs(outerRange);
    const inner = getRangeBoundsMs(innerRange);
    return Boolean(outer && inner && outer.fromMs <= inner.fromMs && outer.toMs >= inner.toMs);
  }

  function getWindowedChartDisplayDecision(chartData = {}, visibleRange = null, currentRender = {}, options = {}) {
    const fullRange = getWindowedChartFullRange(chartData);
    const fullBounds = getRangeBoundsMs(fullRange);
    const requestedBounds = getRangeBoundsMs(visibleRange) || fullBounds;
    if (!requestedBounds || !fullBounds) {
      return { valid: false, reason: 'missing_visible_range', shouldRerender: false };
    }

    const clampedFromMs = Math.max(fullBounds.fromMs, requestedBounds.fromMs);
    const clampedToMs = Math.min(fullBounds.toMs, requestedBounds.toMs);
    const effectiveBounds = clampedFromMs < clampedToMs
      ? { fromMs: clampedFromMs, toMs: clampedToMs }
      : fullBounds;

    const normalizedVisibleRange = {
      from: new Date(effectiveBounds.fromMs).toISOString(),
      to: new Date(effectiveBounds.toMs).toISOString(),
    };
    const maxRawCandles = Math.max(200, Number(options.maxRawCandles) || 1800);
    const candleCount = countCandlesInRange(chartData.candles, normalizedVisibleRange);
    const targetMode = candleCount <= maxRawCandles ? 'windowed_raw' : 'aggregated';
    const renderRange = currentRender && currentRender.renderRange;
    const rangeAlreadyRendered = rangeContainsRange(renderRange, normalizedVisibleRange);
    const modeMatches = currentRender && currentRender.mode === targetMode;

    return {
      valid: true,
      visibleRange: normalizedVisibleRange,
      candleCount,
      targetMode,
      shouldRerender: !(modeMatches && rangeAlreadyRendered),
    };
  }

  function expandRangeBounds(bounds = null, intervalMs = null, paddingCandles = 80) {
    if (!bounds) return null;
    const safeIntervalMs = Number.isFinite(Number(intervalMs)) && Number(intervalMs) > 0
      ? Number(intervalMs)
      : 60 * 60 * 1000;
    const paddingMs = safeIntervalMs * Math.max(0, Number(paddingCandles) || 0);
    return {
      fromMs: bounds.fromMs - paddingMs,
      toMs: bounds.toMs + paddingMs,
    };
  }

  function rowTimeInBounds(row = {}, bounds = null) {
    if (!bounds) return true;
    const ms = normalizeChartTimestamp(row && row.time);
    return Number.isFinite(ms) && ms >= bounds.fromMs && ms <= bounds.toMs;
  }

  function aggregateCandlesForDisplay(candles = [], targetCount = 1800) {
    const source = Array.isArray(candles) ? candles : [];
    const safeTarget = Math.max(100, Math.floor(Number(targetCount) || 1800));
    if (source.length <= safeTarget) {
      return { rows: source.slice(), bucketSize: 1, aggregated: false };
    }

    const bucketSize = Math.ceil(source.length / safeTarget);
    const rows = [];
    for (let index = 0; index < source.length; index += bucketSize) {
      const bucket = source.slice(index, index + bucketSize);
      const first = bucket[0] || {};
      const last = bucket[bucket.length - 1] || first;
      const highs = bucket.map((row) => Number(row.high)).filter(Number.isFinite);
      const lows = bucket.map((row) => Number(row.low)).filter(Number.isFinite);
      const volume = bucket.reduce((sum, row) => sum + toNumber(firstPresent(row.volume, row.tickVolume, row.tick_volume), 0), 0);
      rows.push({
        ...last,
        time: first.time,
        open: Number(first.open),
        high: highs.length ? Math.max(...highs) : Number(first.high),
        low: lows.length ? Math.min(...lows) : Number(first.low),
        close: Number(last.close),
        volume,
        tickVolume: volume,
        displayBucket: {
          from: first.time,
          to: last.time,
          count: bucket.length,
        },
      });
    }

    return { rows, bucketSize, aggregated: true };
  }

  function reduceSeriesBucketForDisplay(bucket = [], series = {}) {
    const first = bucket[0] || {};
    const last = bucket[bucket.length - 1] || first;
    const numericValues = bucket.map((point) => Number(point.value)).filter(Number.isFinite);
    let value = Number(last.value);
    if (series.type === 'histogram') {
      value = numericValues.reduce((sum, item) => sum + item, 0);
    }
    return {
      ...last,
      time: first.time,
      value: Number.isFinite(value) ? value : last.value,
      color: last.color || series.color,
      displayBucket: {
        from: first.time,
        to: last.time,
        count: bucket.length,
      },
    };
  }

  function downsampleSeriesValuesForDisplay(values = [], targetCount = 2200, series = {}) {
    const source = Array.isArray(values) ? values : [];
    const safeTarget = Math.max(100, Math.floor(Number(targetCount) || 2200));
    if (source.length <= safeTarget) {
      return { values: source.slice(), bucketSize: 1, downsampled: false };
    }

    const bucketSize = Math.ceil(source.length / safeTarget);
    const rows = [];
    for (let index = 0; index < source.length; index += bucketSize) {
      rows.push(reduceSeriesBucketForDisplay(source.slice(index, index + bucketSize), series));
    }
    return { values: rows, bucketSize, downsampled: true };
  }

  function tradeOverlapsBounds(trade = {}, bounds = null) {
    if (!bounds) return true;
    const entryMs = normalizeChartTimestamp(trade.entryTime || trade.openTime || trade.time);
    const exitMs = normalizeChartTimestamp(trade.exitTime || trade.closeTime || trade.entryTime || trade.openTime || trade.time);
    if (!Number.isFinite(entryMs) && !Number.isFinite(exitMs)) return false;
    const fromMs = Number.isFinite(entryMs) && Number.isFinite(exitMs) ? Math.min(entryMs, exitMs) : (entryMs || exitMs);
    const toMs = Number.isFinite(entryMs) && Number.isFinite(exitMs) ? Math.max(entryMs, exitMs) : (entryMs || exitMs);
    return fromMs <= bounds.toMs && toMs >= bounds.fromMs;
  }

  function limitRowsEvenly(rows = [], maxRows = 400, preserveId = null) {
    const source = Array.isArray(rows) ? rows : [];
    const safeMax = Math.max(1, Math.floor(Number(maxRows) || 400));
    if (source.length <= safeMax) return source.slice();

    const preserved = preserveId == null
      ? null
      : source.find((row) => String(firstPresent(row.tradeId, row.id)) === String(preserveId));
    const stride = source.length / safeMax;
    const selected = [];
    const seen = new Set();
    for (let index = 0; index < safeMax; index += 1) {
      const row = source[Math.min(source.length - 1, Math.floor(index * stride))];
      const key = String(firstPresent(row.tradeId, row.id, index));
      if (!seen.has(key)) {
        seen.add(key);
        selected.push(row);
      }
    }
    if (preserved) {
      const key = String(firstPresent(preserved.tradeId, preserved.id));
      if (!seen.has(key)) {
        selected.pop();
        selected.push(preserved);
      }
    }
    return selected;
  }

  function buildChartRenderModel(chartData = {}, tradeEvents = [], options = {}) {
    const originalCandles = Array.isArray(chartData.candles) ? chartData.candles : [];
    const originalPanels = Array.isArray(chartData.panels) ? chartData.panels : [];
    const originalTrades = Array.isArray(tradeEvents) ? tradeEvents : [];
    const maxCandles = Math.max(200, Number(options.maxCandles) || 1800);
    const maxPanelPoints = Math.max(200, Number(options.maxPanelPoints) || 2200);
    const maxTradeMarkers = Math.max(20, Number(options.maxTradeMarkers) || 450);
    const intervalMs = inferCandleIntervalMs(originalCandles)
      || parseTimeframeIntervalMs(chartData.effectiveTimeframe || chartData.timeframe)
      || 60 * 60 * 1000;
    const explicitVisibleRange = options.visibleRange || null;
    const requestedBounds = getRangeBoundsMs(explicitVisibleRange || chartData.defaultVisibleRange);
    const renderBounds = requestedBounds
      ? expandRangeBounds(requestedBounds, intervalMs, options.paddingCandles == null ? 80 : options.paddingCandles)
      : null;
    const rangedCandles = renderBounds
      ? originalCandles.filter((candle) => rowTimeInBounds(candle, renderBounds))
      : originalCandles.slice();
    const candleAggregation = aggregateCandlesForDisplay(rangedCandles, maxCandles);
    const renderCandles = candleAggregation.rows;
    const effectiveBounds = renderCandles.length > 0
      ? {
        fromMs: normalizeChartTimestamp(renderCandles[0].time),
        toMs: normalizeChartTimestamp(renderCandles[renderCandles.length - 1].time),
      }
      : renderBounds;

    let sourcePanelPoints = 0;
    let renderPanelPoints = 0;
    let panelsDownsampled = false;
    const renderPanels = originalPanels.map((panel) => {
      const seriesRows = Array.isArray(panel.series) ? panel.series : [];
      return {
        ...panel,
        series: seriesRows.map((series) => {
          const sourceValues = Array.isArray(series.values) ? series.values : [];
          sourcePanelPoints += sourceValues.length;
          const rangedValues = renderBounds
            ? sourceValues.filter((point) => rowTimeInBounds(point, renderBounds))
            : sourceValues.slice();
          const downsampled = downsampleSeriesValuesForDisplay(rangedValues, maxPanelPoints, series);
          renderPanelPoints += downsampled.values.length;
          if (downsampled.downsampled) panelsDownsampled = true;
          return {
            ...series,
            values: downsampled.values,
            displayDownsampled: downsampled.downsampled,
            displayBucketSize: downsampled.bucketSize,
          };
        }),
      };
    });

    const rangeFilteredTrades = effectiveBounds
      ? originalTrades.filter((trade) => tradeOverlapsBounds(trade, effectiveBounds))
      : originalTrades.slice();
    const renderTrades = limitRowsEvenly(rangeFilteredTrades, maxTradeMarkers, options.selectedTradeId);

    const renderRange = renderCandles.length > 0
      ? {
        from: renderCandles[0].time,
        to: renderCandles[renderCandles.length - 1].time,
      }
      : (chartData.defaultVisibleRange || null);
    const defaultVisibleRange = explicitVisibleRange && requestedBounds
      ? {
        from: new Date(requestedBounds.fromMs).toISOString(),
        to: new Date(requestedBounds.toMs).toISOString(),
      }
      : (chartData.defaultVisibleRange || renderRange);

    const mode = candleAggregation.aggregated
      ? 'aggregated'
      : (renderBounds && rangedCandles.length < originalCandles.length ? 'windowed_raw' : 'raw');

    return {
      chartData: {
        ...chartData,
        candles: renderCandles,
        panels: renderPanels,
        tradeEvents: renderTrades,
        defaultVisibleRange,
        display: {
          mode,
          sourceCandleCount: originalCandles.length,
          rangedCandleCount: rangedCandles.length,
          renderCandleCount: renderCandles.length,
          candleBucketSize: candleAggregation.bucketSize,
          sourcePanelPointCount: sourcePanelPoints,
          renderPanelPointCount: renderPanelPoints,
          sourceTradeEventCount: originalTrades.length,
          rangedTradeEventCount: rangeFilteredTrades.length,
          renderTradeEventCount: renderTrades.length,
          panelsDownsampled,
          renderRange,
        },
      },
      tradeEvents: renderTrades,
      meta: {
        mode,
        sourceCandleCount: originalCandles.length,
        rangedCandleCount: rangedCandles.length,
        renderCandleCount: renderCandles.length,
        candleBucketSize: candleAggregation.bucketSize,
        sourcePanelPointCount: sourcePanelPoints,
        renderPanelPointCount: renderPanelPoints,
        sourceTradeEventCount: originalTrades.length,
        rangedTradeEventCount: rangeFilteredTrades.length,
        renderTradeEventCount: renderTrades.length,
        panelsDownsampled,
      },
    };
  }

  function firstPresent(...values) {
    for (const value of values) {
      if (value !== undefined && value !== null && value !== '') return value;
    }
    return null;
  }

  function normalizeExportTrade(trade = {}, index = 0, selectedTradeId = null) {
    const tradeId = firstPresent(trade.tradeId, trade.id, index + 1);
    const pnl = firstPresent(trade.profitLoss, trade.pnl, trade.netPnl, trade.profit);
    return {
      tradeId,
      side: firstPresent(trade.direction, trade.type, trade.side, '--'),
      entryTime: firstPresent(trade.entryTime, trade.openTime, trade.time),
      exitTime: firstPresent(trade.exitTime, trade.closeTime),
      entryPrice: firstPresent(trade.entryPrice, trade.openPrice),
      exitPrice: firstPresent(trade.exitPrice, trade.closePrice),
      entryReason: firstPresent(trade.entryReason, trade.reason, ''),
      setupReason: firstPresent(trade.setupReason, ''),
      triggerReason: firstPresent(trade.triggerReason, ''),
      exitReason: firstPresent(trade.exitReasonText, trade.exitReason, ''),
      pnl,
      profitPips: firstPresent(trade.profitPips, trade.pips),
      rMultiple: firstPresent(trade.rMultiple, trade.r),
      quantity: firstPresent(trade.quantity, trade.lotSize, trade.volume),
      module: firstPresent(trade.module, trade.logicName, trade.strategy, ''),
      selected: selectedTradeId !== null && String(tradeId) === String(selectedTradeId),
    };
  }

  function buildBacktestAiExportPayload({
    result = {},
    tradeEvents = [],
    formState = {},
    mode = BACKTEST_MODE_STANDARD,
    selectedTradeId = null,
    generatedAt = new Date().toISOString(),
  } = {}) {
    const source = result || {};
    const chartData = source.chartData || {};
    const summary = source.summary || {};
    const isSymbolCustom = mode === BACKTEST_MODE_SYMBOL_CUSTOM
      || source.mode === HISTORY_MODE_SYMBOL_CUSTOM
      || source.source === 'symbolCustom';
    const exportMode = source.mode || (isSymbolCustom ? HISTORY_MODE_SYMBOL_CUSTOM : HISTORY_MODE_STANDARD);
    const exportSource = source.source || (isSymbolCustom ? 'symbolCustom' : 'six_strategy');
    const rawTrades = Array.isArray(tradeEvents) && tradeEvents.length
      ? tradeEvents
      : (Array.isArray(source.trades) ? source.trades : []);
    const normalizedTrades = rawTrades.map((trade, index) => normalizeExportTrade(trade, index, selectedTradeId));
    const initialBalance = firstPresent(source.initialBalance, formState.initialBalance, formState.balance);
    const netPnl = firstPresent(summary.netPnl, summary.netProfitMoney);
    const finalBalance = firstPresent(
      source.finalBalance,
      initialBalance !== null && netPnl !== null ? toNumber(initialBalance, 0) + toNumber(netPnl, 0) : null
    );

    return {
      exportType: 'quantmatrix_backtest_trade_events_ai_review',
      generatedAt,
      mode: exportMode,
      source: exportSource,
      symbol: firstPresent(source.symbol, chartData.symbol, formState.symbol),
      strategy: firstPresent(source.strategy, source.strategyType, formState.strategyType),
      symbolCustomName: firstPresent(source.symbolCustomName, isSymbolCustom ? source.strategy : null),
      logicName: firstPresent(source.logicName, source.strategyType, source.strategy),
      timeframe: firstPresent(source.timeframe, chartData.effectiveTimeframe, formState.timeframe),
      period: {
        startDate: firstPresent(source.startDate, chartData.period && chartData.period.start, formState.startDate),
        endDate: firstPresent(source.endDate, chartData.period && chartData.period.end, formState.endDate),
      },
      balances: {
        initialBalance,
        finalBalance,
      },
      parameterPreset: firstPresent(source.parameterPreset, formState.parameterPreset),
      parameters: firstPresent(source.parameters, source.strategyParams, formState.strategyParams, {}),
      riskConfig: firstPresent(source.riskConfig, null),
      costModelUsed: firstPresent(source.costModelUsed, source.costModel, null),
      summary,
      tradeCount: normalizedTrades.length,
      trades: normalizedTrades,
      notes: [
        'This export is for research and optimization analysis only.',
        'Do not treat this export as permission to change live trading settings.',
        'Focus on entry reasons, exit reasons, clusters of losses, market regime, and parameter robustness.',
      ],
      aiInstructions: 'Analyze this QuantMatrix backtest trade event export. Identify recurring loss patterns, weak entry or exit conditions, parameter risks, and concrete optimization ideas. Separate data-backed observations from hypotheses.',
    };
  }

  function escapeMarkdownCell(value) {
    if (value === undefined || value === null) return '';
    return String(value).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
  }

  function buildBacktestAiMarkdown(payload = {}) {
    const lines = [];
    lines.push('# QuantMatrix Backtest Trade Events AI Review');
    lines.push('');
    lines.push(payload.aiInstructions || 'Analyze this QuantMatrix backtest export and suggest improvements.');
    lines.push('');
    lines.push('## Context');
    lines.push('');
    lines.push('| Field | Value |');
    lines.push('| --- | --- |');
    lines.push('| Generated At | ' + escapeMarkdownCell(payload.generatedAt) + ' |');
    lines.push('| Mode | ' + escapeMarkdownCell(payload.mode) + ' |');
    lines.push('| Source | ' + escapeMarkdownCell(payload.source) + ' |');
    lines.push('| Symbol | ' + escapeMarkdownCell(payload.symbol) + ' |');
    lines.push('| Strategy | ' + escapeMarkdownCell(payload.strategy || payload.symbolCustomName) + ' |');
    lines.push('| Logic | ' + escapeMarkdownCell(payload.logicName) + ' |');
    lines.push('| Timeframe | ' + escapeMarkdownCell(payload.timeframe) + ' |');
    lines.push('| Period | ' + escapeMarkdownCell((payload.period && payload.period.startDate) || '') + ' to ' + escapeMarkdownCell((payload.period && payload.period.endDate) || '') + ' |');
    lines.push('| Trades | ' + escapeMarkdownCell(payload.tradeCount) + ' |');
    lines.push('');
    lines.push('## Summary');
    lines.push('');
    lines.push('```json');
    lines.push(JSON.stringify(payload.summary || {}, null, 2));
    lines.push('```');
    lines.push('');
    lines.push('## Parameters');
    lines.push('');
    lines.push('```json');
    lines.push(JSON.stringify(payload.parameters || {}, null, 2));
    lines.push('```');
    lines.push('');
    lines.push('## Trade Events');
    lines.push('');

    if (!Array.isArray(payload.trades) || payload.trades.length === 0) {
      lines.push('No trade events were recorded for this backtest.');
    } else {
      lines.push('| # | Side | Entry | Exit | Entry Px | Exit Px | P/L | Pips | R | Exit | Entry Reason |');
      lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
      payload.trades.forEach((trade, index) => {
        lines.push([
          index + 1,
          escapeMarkdownCell(trade.side),
          escapeMarkdownCell(trade.entryTime),
          escapeMarkdownCell(trade.exitTime),
          escapeMarkdownCell(trade.entryPrice),
          escapeMarkdownCell(trade.exitPrice),
          escapeMarkdownCell(trade.pnl),
          escapeMarkdownCell(trade.profitPips),
          escapeMarkdownCell(trade.rMultiple),
          escapeMarkdownCell(trade.exitReason),
          escapeMarkdownCell(trade.entryReason || trade.setupReason || trade.triggerReason),
        ].join(' | ').replace(/^/, '| ').replace(/$/, ' |'));
      });
    }

    lines.push('');
    lines.push('## Suggested Review Checklist');
    lines.push('');
    lines.push('- Which entry reasons are associated with repeated losses?');
    lines.push('- Are SL exits clustered by session, direction, or price regime?');
    lines.push('- Are TP exits leaving too much or too little room relative to risk?');
    lines.push('- Which parameters should be tested first, and what ranges are reasonable?');
    lines.push('- What additional filters would reduce false positives without curve fitting?');

    return lines.join('\n');
  }

  function escapeCsvValue(value) {
    if (value === undefined || value === null) return '';
    const text = String(value);
    return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
  }

  function buildBacktestTradeEventsCsv(payload = {}) {
    const columns = [
      'tradeId',
      'side',
      'entryTime',
      'exitTime',
      'entryPrice',
      'exitPrice',
      'entryReason',
      'setupReason',
      'triggerReason',
      'exitReason',
      'pnl',
      'profitPips',
      'rMultiple',
      'quantity',
      'module',
      'selected',
    ];
    const rows = [columns.join(',')];
    (payload.trades || []).forEach((trade) => {
      rows.push(columns.map((column) => escapeCsvValue(trade[column])).join(','));
    });
    return rows.join('\n');
  }

  function safeFilenamePart(value) {
    const text = value === undefined || value === null ? '' : String(value);
    const safe = text.trim().replace(/[^a-z0-9_-]+/gi, '-').replace(/^-+|-+$/g, '');
    return safe || null;
  }

  function buildBacktestTradeEventsExport(args = {}) {
    const payload = buildBacktestAiExportPayload(args);
    const format = String(args.format || 'md').toLowerCase();
    const stamp = String(payload.generatedAt || new Date().toISOString()).slice(0, 10);
    const filenameBase = [
      'quantmatrix',
      'backtest',
      safeFilenamePart(payload.mode),
      safeFilenamePart(payload.symbol),
      safeFilenamePart(payload.symbolCustomName || payload.strategy || payload.logicName),
      stamp,
    ].filter(Boolean).join('-');

    if (format === 'json') {
      return {
        payload,
        filename: filenameBase + '.json',
        mimeType: 'application/json;charset=utf-8',
        content: JSON.stringify(payload, null, 2),
      };
    }

    if (format === 'csv') {
      return {
        payload,
        filename: filenameBase + '.csv',
        mimeType: 'text/csv;charset=utf-8',
        content: buildBacktestTradeEventsCsv(payload),
      };
    }

    return {
      payload,
      filename: filenameBase + '.md',
      mimeType: 'text/markdown;charset=utf-8',
      content: buildBacktestAiMarkdown(payload),
    };
  }

  return {
    BACKTEST_MODE_STANDARD,
    BACKTEST_MODE_SYMBOL_CUSTOM,
    HISTORY_MODE_STANDARD,
    HISTORY_MODE_SYMBOL_CUSTOM,
    PLACEHOLDER_SYMBOL_CUSTOM,
    DEFAULT_BACKTEST_INITIAL_BALANCE,
    SYMBOL_CUSTOM_ERROR_MESSAGES,
    buildStandardBacktestPayload,
    formatBacktestElapsed,
    getBacktestProgressSnapshot,
    buildStandardAllStrategiesPayload,
    buildSymbolCustomBacktestRequest,
    buildSymbolCustomPresetComparisonRequest,
    buildSymbolCustomCandidateValidationRequest,
    buildSymbolCustomApplyCandidateRequest,
    getSymbolCustomSelectionState,
    isPlaceholderSymbolCustom,
    getSymbolCustomBacktestEligibility,
    isBacktestEligibleSymbolCustom,
    buildSymbolCustomBacktestableCountsBySymbol,
    buildSymbolCustomOptionLabel,
    normalizeBacktestError,
    normalizeBacktestResult,
    buildNoTradeDiagnostics,
    normalizeBacktestHistoryRow,
    getBacktestHistoryRowKey,
    mergeBacktestHistoryRows,
    normalizeBacktestHistoryPagination,
    normalizeChartTimestamp,
    inferCandleIntervalMs,
    getWindowedChartFullRange,
    countCandlesInRange,
    getWindowedChartDisplayDecision,
    buildCandleDiagnosticsViewModel,
    buildTradeFocusRange,
    getSafeWindowedChartRange,
    buildCandleTimeSnapper,
    buildTradeMarkerPoint,
    buildTradePathSegments,
    shouldUseGpuScatter,
    buildChartRangebreaks,
    buildChartRenderModel,
    buildBacktestAiExportPayload,
    buildBacktestAiMarkdown,
    buildBacktestTradeEventsCsv,
    buildBacktestTradeEventsExport,
  };
}));
