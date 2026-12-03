const {
  BACKTEST_MODE_SYMBOL_CUSTOM,
  HISTORY_MODE_SYMBOL_CUSTOM,
  PLACEHOLDER_SYMBOL_CUSTOM,
  DEFAULT_BACKTEST_INITIAL_BALANCE,
  buildStandardBacktestPayload,
  buildStandardAllStrategiesPayload,
  formatBacktestElapsed,
  getBacktestProgressSnapshot,
  buildSymbolCustomBacktestRequest,
  buildSymbolCustomPresetComparisonRequest,
  buildSymbolCustomCandidateValidationRequest,
  buildSymbolCustomApplyCandidateRequest,
  getSymbolCustomSelectionState,
  getSymbolCustomBacktestEligibility,
  isBacktestEligibleSymbolCustom,
  buildSymbolCustomBacktestableCountsBySymbol,
  buildSymbolCustomOptionLabel,
  normalizeBacktestError,
  normalizeBacktestHistoryRow,
  getBacktestHistoryRowKey,
  mergeBacktestHistoryRows,
  normalizeBacktestHistoryPagination,
  normalizeBacktestResult,
  buildNoTradeDiagnostics,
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
} = require('../public/js/backtestPageUtils');

describe('backtestPageUtils', () => {
  test('buildStandardBacktestPayload preserves standard strategy payload shape', () => {
    expect(buildStandardBacktestPayload({
      symbol: 'EURUSD',
      strategyType: 'TrendFollowing',
      timeframe: '1h',
      startDate: '2026-04-01',
      endDate: '2026-05-01',
      initialBalance: '10000',
      parameterPreset: 'optimized',
      strategyParams: { atrPeriod: 14 },
    })).toEqual({
      symbol: 'EURUSD',
      strategyType: 'TrendFollowing',
      timeframe: '1h',
      startDate: '2026-04-01',
      endDate: '2026-05-01',
      initialBalance: 10000,
      parameterPreset: 'optimized',
      strategyParams: { atrPeriod: 14 },
    });
  });

  test('backtest payload builders default initial balance to 500 when empty', () => {
    expect(DEFAULT_BACKTEST_INITIAL_BALANCE).toBe(500);
    expect(buildStandardBacktestPayload({
      symbol: 'EURUSD',
      strategyType: 'TrendFollowing',
      startDate: '2026-04-01',
      endDate: '2026-05-01',
      initialBalance: '',
    }).initialBalance).toBe(500);
    expect(buildStandardAllStrategiesPayload({
      symbol: 'EURUSD',
      startDate: '2026-04-01',
      endDate: '2026-05-01',
      initialBalance: '',
    }).initialBalance).toBe(500);
    expect(buildSymbolCustomBacktestRequest({
      _id: 'sc-1',
    }, {
      startDate: '2026-04-01',
      endDate: '2026-05-01',
      initialBalance: '',
    }).payload.initialBalance).toBe(500);
  });

  test('buildSymbolCustomBacktestRequest targets SymbolCustom API with historical candles enabled', () => {
    const request = buildSymbolCustomBacktestRequest({
      _id: 'sc-1',
      parameters: { lookbackBars: 36 },
    }, {
      startDate: '2026-04-01',
      endDate: '2026-05-01',
      initialBalance: '500',
    });

    expect(request.endpoint).toBe('/api/symbol-customs/sc-1/backtest');
    expect(request.payload).toEqual({
      startDate: '2026-04-01',
      endDate: '2026-05-01',
      initialBalance: 500,
      parameters: { lookbackBars: 36 },
      costModel: {
        spread: 0,
        commissionPerTrade: 0,
        slippage: 0,
      },
      options: {
        useHistoricalCandles: true,
      },
    });
  });

  test('buildSymbolCustomBacktestRequest temporarily enables disabled logic for backtest only', () => {
    const request = buildSymbolCustomBacktestRequest({
      _id: 'sc-disabled-draft',
      parameters: {
        enabled: false,
        minSignalScore: 75,
      },
    }, {
      startDate: '2026-04-01',
      endDate: '2026-05-01',
      initialBalance: '500',
    });

    expect(request.payload.parameters).toEqual({
      enabled: true,
      minSignalScore: 75,
      backtestEnabledOverride: true,
    });
  });

  test('buildSymbolCustomOptionLabel exposes research disposition and executable identity', () => {
    expect(buildSymbolCustomOptionLabel({
      displayName: '[Permanent Reject] XAUUSD Prior-Day Compression Breakout',
      symbolCustomName: 'XAUUSD_PRIOR_DAY_COMPRESSION_BREAKOUT_V1',
      status: 'draft',
    })).toBe(
      '[Permanent Reject] XAUUSD Prior-Day Compression Breakout'
      + ' — XAUUSD_PRIOR_DAY_COMPRESSION_BREAKOUT_V1 [draft]',
    );
  });

  test('buildSymbolCustomPresetComparisonRequest targets SymbolCustom preset API with page values', () => {
    const request = buildSymbolCustomPresetComparisonRequest({
      _id: 'sc-guardrail',
    }, {
      startDate: '2025-03-15',
      endDate: '2026-05-15',
      initialBalance: '500',
      costModel: { spread: 0.1, commissionPerTrade: 0.25, slippage: 0.05 },
    });

    expect(request.endpoint).toBe('/api/symbol-customs/sc-guardrail/preset-comparison');
    expect(request.payload).toEqual({
      startDate: '2025-03-15',
      endDate: '2026-05-15',
      initialBalance: 500,
      costModel: { spread: 0.1, commissionPerTrade: 0.25, slippage: 0.05 },
    });
  });

  test('buildSymbolCustomCandidateValidationRequest targets validation API with candidate parameters and windows', () => {
    const request = buildSymbolCustomCandidateValidationRequest({
      _id: 'sc-guardrail',
    }, {
      candidateName: 'buy_session_conservative',
      candidateParameters: {
        enableBuy: true,
        enableSell: false,
        allowedUtcHours: '23,0,1,7,8,9,10',
      },
      windows: [{ label: '2M', startDate: '2026-03-15', endDate: '2026-05-15' }],
      startDate: '2025-03-15',
      endDate: '2026-05-15',
      initialBalance: '500',
      costModel: { spread: 0, commissionPerTrade: 0, slippage: 0 },
    });

    expect(request.endpoint).toBe('/api/symbol-customs/sc-guardrail/candidate-validation');
    expect(request.payload).toEqual({
      candidateName: 'buy_session_conservative',
      candidateParameters: {
        enableBuy: true,
        enableSell: false,
        allowedUtcHours: '23,0,1,7,8,9,10',
      },
      windows: [{ label: '2M', startDate: '2026-03-15', endDate: '2026-05-15' }],
      initialBalance: 500,
      costModel: { spread: 0, commissionPerTrade: 0, slippage: 0 },
    });
  });

  test('buildSymbolCustomApplyCandidateRequest targets apply candidate API', () => {
    const request = buildSymbolCustomApplyCandidateRequest({
      _id: 'sc-guardrail',
    }, {
      candidateName: 'buy_session_conservative',
      parameters: {
        enableBuy: true,
        enableSell: false,
      },
    });

    expect(request.endpoint).toBe('/api/symbol-customs/sc-guardrail/apply-candidate');
    expect(request.payload).toEqual({
      candidateName: 'buy_session_conservative',
      parameters: {
        enableBuy: true,
        enableSell: false,
      },
    });
  });

  test('getSymbolCustomSelectionState disables run when no SymbolCustom exists', () => {
    expect(getSymbolCustomSelectionState([], null)).toEqual({
      rows: [],
      selectedRecord: null,
      runEnabled: false,
      warning: 'No SymbolCustom found for this symbol.',
    });
  });

  test('getSymbolCustomSelectionState warns and disables placeholder-only records', () => {
    const state = getSymbolCustomSelectionState([
      { _id: 'sc-placeholder', logicName: PLACEHOLDER_SYMBOL_CUSTOM },
    ], 'sc-placeholder');

    expect(state.runEnabled).toBe(false);
    expect(state.warning).toBe('Placeholder only. No active backtest logic.');
  });

  test('getSymbolCustomSelectionState enables real SymbolCustom logic', () => {
    const state = getSymbolCustomSelectionState([
      { _id: 'sc-placeholder', logicName: PLACEHOLDER_SYMBOL_CUSTOM },
      { _id: 'sc-real', logicName: 'USDJPY_JPY_MACRO_REVERSAL_V1' },
    ], null);

    expect(state.selectedRecord).toEqual(expect.objectContaining({ _id: 'sc-real' }));
    expect(state.runEnabled).toBe(true);
    expect(state.warning).toBe('');
  });

  test('getSymbolCustomSelectionState excludes archived, disabled, and unregistered records', () => {
    const state = getSymbolCustomSelectionState([
      {
        _id: 'sc-archived',
        logicName: 'OLD_LOGIC',
        status: 'archived',
        schemaSyncStatus: { registered: false },
      },
      {
        _id: 'sc-disabled',
        logicName: 'DISABLED_LOGIC',
        status: 'disabled',
        schemaSyncStatus: { registered: true },
      },
      {
        _id: 'sc-paper',
        logicName: 'PAPER_LOGIC',
        status: 'paper_testing',
        paperEnabled: true,
        schemaSyncStatus: { registered: true },
      },
    ], 'sc-archived');

    expect(state.rows).toEqual([
      expect.objectContaining({ _id: 'sc-paper' }),
    ]);
    expect(state.selectedRecord).toEqual(expect.objectContaining({ _id: 'sc-paper' }));
    expect(state.runEnabled).toBe(true);
    expect(state.warning).toBe('');
  });

  test('getSymbolCustomSelectionState explains when a symbol has no backtest-ready records', () => {
    const state = getSymbolCustomSelectionState([
      {
        _id: 'sc-archived',
        logicName: 'OLD_LOGIC',
        status: 'archived',
        schemaSyncStatus: { registered: true },
      },
      {
        _id: 'sc-disabled',
        logicName: 'DISABLED_LOGIC',
        status: 'disabled',
        schemaSyncStatus: { registered: true },
      },
    ]);

    expect(state.rows).toEqual([]);
    expect(state.selectedRecord).toBeNull();
    expect(state.runEnabled).toBe(false);
    expect(state.warning).toBe('No backtest-ready SymbolCustom found for this symbol. Excluded: 1 archived, 1 disabled.');
  });

  test('SymbolCustom eligibility rejects disabled status and unregistered records, but allows disabled stored parameters for backtest', () => {
    expect(getSymbolCustomBacktestEligibility({
      logicName: 'REMOVED_LOGIC',
      schemaSyncStatus: { registered: false },
    })).toEqual({ eligible: false, reason: 'unregistered' });
    expect(isBacktestEligibleSymbolCustom({
      logicName: 'ACTIVE_LOGIC',
      status: 'disabled',
      parameters: { enabled: true },
    })).toBe(false);
    expect(isBacktestEligibleSymbolCustom({
      logicName: 'ACTIVE_LOGIC',
      status: 'draft',
      parameters: { enabled: false },
    })).toBe(true);
    expect(isBacktestEligibleSymbolCustom({
      logicName: 'ACTIVE_LOGIC',
      status: 'paper_testing',
      schemaSyncStatus: { registered: true },
    })).toBe(true);
  });

  test('buildSymbolCustomBacktestableCountsBySymbol counts only backtest-ready records per symbol', () => {
    expect(buildSymbolCustomBacktestableCountsBySymbol([
      { symbol: 'us30', logicName: 'US30_OPEN_RANGE', status: 'paper_testing' },
      { symbol: 'US30', logicName: PLACEHOLDER_SYMBOL_CUSTOM, status: 'draft' },
      { symbol: 'US30', logicName: 'DISABLED_LOGIC', status: 'disabled' },
      { symbol: 'XAUUSD', logicName: 'XAUUSD_VOLUME_PROFILE', parameters: { enabled: false } },
      { symbol: 'XAUUSD', logicName: 'XAUUSD_EMA50_PULLBACK', status: 'validated' },
      { symbol: 'EURUSD', logicName: 'OLD_LOGIC', status: 'archived' },
    ])).toEqual({
      US30: 1,
      XAUUSD: 2,
      EURUSD: 0,
    });
  });

  test('normalizeBacktestResult adapts SymbolCustom summary and trades for Backtest page', () => {
    const normalized = normalizeBacktestResult({
      _id: 'bt-1',
      symbol: 'USDJPY',
      symbolCustomName: 'USDJPY_JPY_MACRO_REVERSAL_V1',
      logicName: 'USDJPY_JPY_MACRO_REVERSAL_V1',
      initialBalance: 500,
      summary: {
        trades: 1,
        wins: 1,
        netPnl: 25,
        profitFactor: 2,
        winRate: 1,
        maxDrawdown: 5,
      },
      trades: [
        { side: 'BUY', entryPrice: 150, exitPrice: 150.2, pnl: 25 },
      ],
      chartData: {
        symbol: 'USDJPY',
        candles: [{ time: '2026-04-01T00:00:00.000Z', open: 150, high: 151, low: 149, close: 150.2 }],
        panels: [],
      },
    }, BACKTEST_MODE_SYMBOL_CUSTOM);

    expect(normalized.mode).toBe(HISTORY_MODE_SYMBOL_CUSTOM);
    expect(normalized.source).toBe('symbolCustom');
    expect(normalized.strategy).toBe('USDJPY_JPY_MACRO_REVERSAL_V1');
    expect(normalized.summary.totalTrades).toBe(1);
    expect(normalized.summary.netProfitMoney).toBe(25);
    expect(normalized.summary.returnPercent).toBe(5);
    expect(normalized.trades[0]).toEqual(expect.objectContaining({
      direction: 'BUY',
      profitLoss: 25,
      module: 'USDJPY_JPY_MACRO_REVERSAL_V1',
    }));
    expect(normalized.chartData.panels).toEqual([
      { kind: 'price', title: 'Price', series: [], referenceLines: [] },
    ]);
  });

  test('normalizeBacktestHistoryRow marks SymbolCustom source and custom label', () => {
    const row = normalizeBacktestHistoryRow({
      _id: 'bt-sc-1',
      symbol: 'USDJPY',
      symbolCustomName: 'USDJPY_JPY_MACRO_REVERSAL_V1',
      logicName: 'USDJPY_JPY_MACRO_REVERSAL_V1',
      summary: { trades: 2, netPnl: 10 },
    }, BACKTEST_MODE_SYMBOL_CUSTOM);

    expect(row).toEqual(expect.objectContaining({
      id: 'bt-sc-1',
      mode: HISTORY_MODE_SYMBOL_CUSTOM,
      source: 'symbolCustom',
      label: 'USDJPY_JPY_MACRO_REVERSAL_V1',
      logicName: 'USDJPY_JPY_MACRO_REVERSAL_V1',
    }));
  });

  test('buildNoTradeDiagnostics explains a completed zero-trade strategy result', () => {
    expect(buildNoTradeDiagnostics({
      status: 'completed',
      summary: {
        totalTrades: 0,
        rawSignals: 0,
        noSignalReasonCounts: {
          UTC_HOUR_FILTERED: 40,
          NO_SETUP: 12,
        },
      },
    })).toEqual(expect.objectContaining({
      kind: 'strategy_no_signal',
      rawSignals: 0,
      reasons: [
        { reason: 'UTC_HOUR_FILTERED', count: 40 },
        { reason: 'NO_SETUP', count: 12 },
      ],
    }));
  });

  test('mergeBacktestHistoryRows appends unique records without reordering loaded history', () => {
    const existing = [
      { id: 'bt-3', mode: 'STANDARD' },
      { id: 'bt-2', mode: 'STANDARD' },
    ];
    const merged = mergeBacktestHistoryRows(existing, [
      { id: 'bt-2', mode: 'STANDARD' },
      { id: 'bt-1', mode: 'STANDARD' },
      { id: 'bt-1', mode: 'SYMBOLCUSTOM' },
    ]);

    expect(merged.map(getBacktestHistoryRowKey)).toEqual([
      'STANDARD:bt-3',
      'STANDARD:bt-2',
      'STANDARD:bt-1',
      'SYMBOLCUSTOM:bt-1',
    ]);
  });

  test('normalizeBacktestHistoryPagination honors server totals and fails closed for legacy responses', () => {
    expect(normalizeBacktestHistoryPagination({
      pagination: {
        page: 2,
        pageSize: 50,
        total: 121,
        totalPages: 3,
        hasMore: true,
      },
    }, { page: 2, pageSize: 50 }, 50)).toEqual({
      page: 2,
      pageSize: 50,
      total: 121,
      totalPages: 3,
      hasMore: true,
    });

    expect(normalizeBacktestHistoryPagination({}, { page: 1, pageSize: 50 }, 10)).toEqual({
      page: 1,
      pageSize: 50,
      total: 10,
      totalPages: 1,
      hasMore: false,
    });
  });

  test('buildNoTradeDiagnostics does not label failed or traded results as no-signal', () => {
    expect(buildNoTradeDiagnostics({ status: 'invalid_data', summary: { totalTrades: 0 } })).toBeNull();
    expect(buildNoTradeDiagnostics({ status: 'completed', summary: { totalTrades: 2 } })).toBeNull();
  });

  test('formatBacktestElapsed formats minute and hour durations', () => {
    expect(formatBacktestElapsed(0)).toBe('00:00');
    expect(formatBacktestElapsed(65 * 1000)).toBe('01:05');
    expect(formatBacktestElapsed((60 * 60 + 2 * 60 + 3) * 1000)).toBe('1:02:03');
  });

  test('getBacktestProgressSnapshot returns staged SymbolCustom estimate', () => {
    expect(getBacktestProgressSnapshot(1000, BACKTEST_MODE_SYMBOL_CUSTOM)).toEqual(expect.objectContaining({
      percent: 8,
      stage: 'Preparing SymbolCustom request',
      elapsedLabel: '00:01',
      source: 'estimate',
    }));

    expect(getBacktestProgressSnapshot(180000, BACKTEST_MODE_SYMBOL_CUSTOM)).toEqual(expect.objectContaining({
      percent: 88,
      stage: 'Still running',
      indeterminate: true,
    }));
  });

  test('inferCandleIntervalMs returns median candle spacing', () => {
    expect(inferCandleIntervalMs([
      { time: '2026-05-22T00:00:00.000Z' },
      { time: '2026-05-22T01:00:00.000Z' },
      { time: '2026-05-22T02:00:00.000Z' },
      { time: '2026-05-22T05:00:00.000Z' },
    ])).toBe(60 * 60 * 1000);
  });

  test('buildCandleTimeSnapper snaps trade times to nearest candle when close enough', () => {
    const snap = buildCandleTimeSnapper([
      { time: '2026-05-22T08:00:00.000Z' },
      { time: '2026-05-22T09:00:00.000Z' },
    ]);

    const snapped = snap('2026-05-22T08:25:00.000Z');
    expect(snapped.time).toBe('2026-05-22T08:00:00.000Z');
    expect(snapped.snapped).toBe(true);
    expect(snapped.candleIndex).toBe(0);
  });

  test('buildCandleTimeSnapper does not snap trade times outside candle tolerance', () => {
    const snap = buildCandleTimeSnapper([
      { time: '2026-05-22T08:00:00.000Z' },
      { time: '2026-05-22T09:00:00.000Z' },
    ]);

    const far = snap('2026-05-22T12:00:00.000Z');
    expect(far.time).toBe('2026-05-22T12:00:00.000Z');
    expect(far.snapped).toBe(false);
  });

  test('getSafeWindowedChartRange expands over-zoomed empty ranges to nearby candles', () => {
    const candles = Array.from({ length: 20 }, (_, index) => ({
      time: new Date(Date.UTC(2026, 6, 1, 8, index * 5, 0)).toISOString(),
      close: 100 + index,
    }));

    const safe = getSafeWindowedChartRange({
      candles,
    }, {
      from: '2026-07-01T08:12:00.000Z',
      to: '2026-07-01T08:12:30.000Z',
    }, {
      minCandles: 8,
    });

    expect(safe.adjusted).toBe(true);
    expect(safe.candleCount).toBeGreaterThanOrEqual(8);
    expect(candles.map((candle) => candle.time)).toContain(safe.from);
    expect(candles.map((candle) => candle.time)).toContain(safe.to);
  });

  test('buildTradeFocusRange expands short trades to the minimum candle window', () => {
    const candles = Array.from({ length: 48 }, (_, index) => ({
      time: new Date(Date.UTC(2026, 6, 1, 8, index * 5, 0)).toISOString(),
      close: 100 + index,
    }));
    const focusRange = buildTradeFocusRange({
      entryTime: '2026-07-01T08:12:00.000Z',
      exitTime: '2026-07-01T08:17:00.000Z',
    }, {
      candles,
      effectiveTimeframe: '5m',
    }, {
      minCandles: 24,
    });

    expect(focusRange.valid).toBe(true);
    expect(focusRange.toMs - focusRange.fromMs).toBeGreaterThanOrEqual(23 * 5 * 60 * 1000);
    expect(focusRange.fromMs).toBeLessThanOrEqual(Date.parse('2026-07-01T08:12:00.000Z'));
    expect(focusRange.toMs).toBeGreaterThanOrEqual(Date.parse('2026-07-01T08:17:00.000Z'));
  });

  test('buildTradeFocusRange keeps long trades fully inside the focused window', () => {
    const focusRange = buildTradeFocusRange({
      entryTime: '2026-01-01T09:00:00.000Z',
      exitTime: '2026-01-03T15:00:00.000Z',
    }, {
      effectiveTimeframe: '1h',
    });

    expect(focusRange.valid).toBe(true);
    expect(focusRange.fromMs).toBeLessThan(Date.parse('2026-01-01T09:00:00.000Z'));
    expect(focusRange.toMs).toBeGreaterThan(Date.parse('2026-01-03T15:00:00.000Z'));
  });

  test('buildTradeFocusRange centers around entry time when exit time is missing', () => {
    const focusRange = buildTradeFocusRange({
      entryTime: '2026-07-01T08:00:00.000Z',
    }, {
      effectiveTimeframe: 'M5',
    }, {
      minCandles: 24,
    });

    expect(focusRange.valid).toBe(true);
    expect(focusRange.intervalMs).toBe(5 * 60 * 1000);
    expect(focusRange.fromMs).toBeLessThan(Date.parse('2026-07-01T08:00:00.000Z'));
    expect(focusRange.toMs).toBeGreaterThan(Date.parse('2026-07-01T08:00:00.000Z'));
  });

  test('buildTradeFocusRange returns an invalid state when entry time is missing', () => {
    const focusRange = buildTradeFocusRange({
      exitTime: '2026-07-01T09:00:00.000Z',
    }, {
      effectiveTimeframe: '5m',
    });

    expect(focusRange.valid).toBe(false);
    expect(focusRange.reason).toBe('missing_entry_time');
  });

  test('buildTradeMarkerPoint uses snapped x coordinate without changing price', () => {
    const snap = buildCandleTimeSnapper([
      { time: '2026-05-22T08:00:00.000Z' },
      { time: '2026-05-22T09:00:00.000Z' },
    ]);

    const point = buildTradeMarkerPoint({
      tradeId: 7,
      entryTime: '2026-05-22T08:25:00.000Z',
      entryPrice: 1.23456,
    }, 'entry', snap);

    expect(point.tradeId).toBe(7);
    expect(point.x).toBe('2026-05-22T08:00:00.000Z');
    expect(point.y).toBe(1.23456);
    expect(point.originalTime).toBe('2026-05-22T08:25:00.000Z');
    expect(point.snapped).toBe(true);
  });

  test('buildTradePathSegments connects entry and exit with null-separated line segments', () => {
    const snap = buildCandleTimeSnapper([
      { time: '2026-05-22T08:00:00.000Z' },
      { time: '2026-05-22T09:00:00.000Z' },
      { time: '2026-05-22T10:00:00.000Z' },
    ]);

    const path = buildTradePathSegments([
      {
        tradeId: 't1',
        entryTime: '2026-05-22T08:25:00.000Z',
        exitTime: '2026-05-22T09:35:00.000Z',
        entryPrice: 1.1,
        exitPrice: 1.2,
      },
    ], snap);

    expect(path.x).toEqual(['2026-05-22T08:00:00.000Z', '2026-05-22T10:00:00.000Z', null]);
    expect(path.y).toEqual([1.1, 1.2, null]);
    expect(path.customdata).toEqual([['t1'], ['t1'], ['t1']]);
    expect(path.segments[0].entry.snapped).toBe(true);
  });

  test('shouldUseGpuScatter enables WebGL for large chart overlays only', () => {
    expect(shouldUseGpuScatter({
      candles: Array.from({ length: 1000 }, (_, index) => ({ time: index })),
      panels: [
        { series: [{ values: Array.from({ length: 4500 }, (_, index) => ({ time: index, value: index })) }] },
      ],
    }, [])).toBe(true);

    expect(shouldUseGpuScatter({
      candles: Array.from({ length: 20 }, (_, index) => ({ time: index })),
      panels: [{ series: [{ values: [{ time: 1, value: 1 }] }] }],
    }, [])).toBe(false);
  });

  test('buildChartRangebreaks collapses weekend gaps when candles have no weekend data', () => {
    expect(buildChartRangebreaks({
      candles: [
        { time: '2026-05-21T00:00:00.000Z' },
        { time: '2026-05-22T00:00:00.000Z' },
        { time: '2026-05-25T00:00:00.000Z' },
      ],
    })).toEqual([{ bounds: ['sat', 'mon'] }]);

    expect(buildChartRangebreaks({
      candles: [
        { time: '2026-05-22T00:00:00.000Z' },
        { time: '2026-05-23T00:00:00.000Z' },
      ],
    })).toEqual([]);
  });

  test('buildChartRenderModel aggregates large candle sets without mutating source chart data', () => {
    const candles = Array.from({ length: 500 }, (_, index) => ({
      time: new Date(Date.UTC(2026, 6, 1, 0, index * 5, 0)).toISOString(),
      open: 100 + index,
      high: 101 + index,
      low: 99 + index,
      close: 100.5 + index,
      volume: 10,
    }));
    const chartData = {
      symbol: 'NAS100',
      effectiveTimeframe: '5m',
      candles,
      panels: [
        {
          kind: 'volume',
          title: 'Volume',
          series: [{
            id: 'volume',
            type: 'histogram',
            values: candles.map((candle) => ({ time: candle.time, value: candle.volume, color: '#10b981' })),
          }],
        },
      ],
    };
    const originalFirst = { ...chartData.candles[0] };

    const model = buildChartRenderModel(chartData, [], {
      maxCandles: 20,
      maxPanelPoints: 20,
    });

    expect(model.meta.mode).toBe('aggregated');
    expect(model.chartData.candles.length).toBeLessThanOrEqual(200);
    expect(model.chartData.panels[0].series[0].values.length).toBeLessThanOrEqual(200);
    expect(model.chartData.candles[0].displayBucket.count).toBeGreaterThan(1);
    expect(chartData.candles).toHaveLength(500);
    expect(chartData.candles[0]).toEqual(originalFirst);
    expect(model.chartData.candles).not.toBe(chartData.candles);
  });

  test('buildChartRenderModel uses raw focused window and clips chart markers only', () => {
    const candles = Array.from({ length: 240 }, (_, index) => ({
      time: new Date(Date.UTC(2026, 6, 1, 0, index * 5, 0)).toISOString(),
      open: 100,
      high: 101,
      low: 99,
      close: 100,
    }));
    const trades = [
      {
        tradeId: 'before',
        direction: 'BUY',
        entryTime: candles[5].time,
        exitTime: candles[8].time,
        entryPrice: 100,
        exitPrice: 101,
      },
      {
        tradeId: 'inside',
        direction: 'SELL',
        entryTime: candles[120].time,
        exitTime: candles[124].time,
        entryPrice: 100,
        exitPrice: 99,
      },
      {
        tradeId: 'after',
        direction: 'BUY',
        entryTime: candles[230].time,
        exitTime: candles[232].time,
        entryPrice: 100,
        exitPrice: 101,
      },
    ];

    const model = buildChartRenderModel({
      candles,
      panels: [],
      defaultVisibleRange: {
        from: candles[118].time,
        to: candles[126].time,
      },
    }, trades, {
      maxCandles: 200,
      paddingCandles: 2,
      maxTradeMarkers: 10,
    });

    expect(model.meta.mode).toBe('windowed_raw');
    expect(model.chartData.candles.length).toBeLessThan(candles.length);
    expect(model.tradeEvents.map((trade) => trade.tradeId)).toEqual(['inside']);
    expect(trades).toHaveLength(3);
  });

  test('windowed chart helpers keep the complete cache range and choose raw detail only when zoomed in', () => {
    const candles = Array.from({ length: 500 }, (_, index) => ({
      time: new Date(Date.UTC(2026, 6, 1, 0, index * 5, 0)).toISOString(),
      open: 100,
      high: 101,
      low: 99,
      close: 100,
    }));
    const chartData = {
      candles,
      windowing: {
        enabled: true,
        range: { from: candles[0].time, to: candles[candles.length - 1].time },
      },
    };

    expect(getWindowedChartFullRange(chartData)).toEqual({
      from: candles[0].time,
      to: candles[candles.length - 1].time,
    });
    expect(countCandlesInRange(chartData.candles, {
      from: candles[100].time,
      to: candles[149].time,
    })).toBe(50);

    const overview = getWindowedChartDisplayDecision(chartData, {
      from: candles[0].time,
      to: candles[candles.length - 1].time,
    }, {
      mode: 'aggregated',
      renderRange: { from: candles[0].time, to: candles[candles.length - 1].time },
    }, { maxRawCandles: 200 });
    expect(overview).toMatchObject({ targetMode: 'aggregated', shouldRerender: false, candleCount: 500 });

    const detail = getWindowedChartDisplayDecision(chartData, {
      from: candles[100].time,
      to: candles[149].time,
    }, {
      mode: 'aggregated',
      renderRange: { from: candles[0].time, to: candles[candles.length - 1].time },
    }, { maxRawCandles: 200 });
    expect(detail).toMatchObject({ targetMode: 'windowed_raw', shouldRerender: true, candleCount: 50 });

    const outsideHistory = getWindowedChartDisplayDecision(chartData, {
      from: '2025-01-01T00:00:00.000Z',
      to: '2025-01-02T00:00:00.000Z',
    }, {}, { maxRawCandles: 200 });
    expect(outsideHistory.visibleRange).toEqual(getWindowedChartFullRange(chartData));
  });

  test('windowed display decision does not rerender when a pan stays inside the current raw render window', () => {
    const candles = Array.from({ length: 500 }, (_, index) => ({
      time: new Date(Date.UTC(2026, 6, 1, 0, index * 5, 0)).toISOString(),
      open: 100,
      high: 101,
      low: 99,
      close: 100,
    }));
    const chartData = {
      candles,
      windowing: {
        enabled: true,
        range: { from: candles[0].time, to: candles[candles.length - 1].time },
      },
    };

    const decision = getWindowedChartDisplayDecision(chartData, {
      from: candles[130].time,
      to: candles[170].time,
    }, {
      mode: 'windowed_raw',
      renderRange: { from: candles[80].time, to: candles[220].time },
    }, { maxRawCandles: 200 });

    expect(decision).toMatchObject({
      valid: true,
      targetMode: 'windowed_raw',
      shouldRerender: false,
      visibleRange: { from: candles[130].time, to: candles[170].time },
    });
  });

  test('buildChartRenderModel honors an explicit visible range instead of restoring its previous range', () => {
    const candles = Array.from({ length: 240 }, (_, index) => ({
      time: new Date(Date.UTC(2026, 6, 1, 0, index * 5, 0)).toISOString(),
      open: 100,
      high: 101,
      low: 99,
      close: 100,
    }));
    const visibleRange = { from: candles[120].time, to: candles[140].time };
    const model = buildChartRenderModel({
      candles,
      panels: [],
      defaultVisibleRange: { from: candles[0].time, to: candles[30].time },
    }, [], {
      visibleRange,
      paddingCandles: 2,
      maxCandles: 200,
    });

    expect(model.chartData.defaultVisibleRange).toEqual(visibleRange);
    expect(model.meta.mode).toBe('windowed_raw');
  });

  test('buildChartRenderModel caps dense trade markers but preserves selected trade', () => {
    const candles = Array.from({ length: 50 }, (_, index) => ({
      time: new Date(Date.UTC(2026, 6, 1, 0, index * 5, 0)).toISOString(),
      open: 100,
      high: 101,
      low: 99,
      close: 100,
    }));
    const trades = Array.from({ length: 80 }, (_, index) => ({
      tradeId: 't' + index,
      direction: index % 2 ? 'SELL' : 'BUY',
      entryTime: candles[index % candles.length].time,
      exitTime: candles[Math.min(candles.length - 1, (index % candles.length) + 1)].time,
      entryPrice: 100,
      exitPrice: 101,
    }));

    const model = buildChartRenderModel({ candles, panels: [] }, trades, {
      maxTradeMarkers: 12,
      selectedTradeId: 't79',
    });

    expect(model.tradeEvents.length).toBeLessThanOrEqual(20);
    expect(model.tradeEvents.some((trade) => trade.tradeId === 't79')).toBe(true);
    expect(model.meta.sourceTradeEventCount).toBe(80);
    expect(model.meta.renderTradeEventCount).toBeLessThan(80);
  });

  test('buildCandleDiagnosticsViewModel summarizes standard cache and final missing ranges', () => {
    const view = buildCandleDiagnosticsViewModel({
      primary: {
        timeframe: 'M5',
        source: 'cache+mt5',
        cacheHit: false,
        candleCount: 104,
        coverageComplete: false,
        dataExtent: {
          from: '2025-07-01T00:00:00.000Z',
          to: '2026-06-18T18:00:00.000Z',
        },
        requestedMissingRanges: [{
          from: '2026-06-18T18:00:00.000Z',
          to: '2026-07-01T00:00:00.000Z',
        }],
        fetchedRanges: [{
          from: '2026-06-18T18:00:00.000Z',
          to: '2026-07-01T00:00:00.000Z',
          candleCount: 0,
        }],
        missingRanges: [{
          from: '2026-06-18T18:00:00.000Z',
          to: '2026-07-01T00:00:00.000Z',
        }],
      },
    });

    expect(view.visible).toBe(true);
    expect(view.rows).toHaveLength(1);
    expect(view.rows[0]).toMatchObject({
      role: 'Primary',
      timeframe: 'M5',
      source: 'Cache + MT5',
      candles: '104',
      status: 'Incomplete',
      statusTone: 'warning',
    });
    expect(view.rows[0].range).toContain('2026-06-18 18:00 UTC');
    expect(view.rows[0].missing).toContain('2026-07-01 00:00 UTC');
    expect(view.rows[0].fetched).toContain('0 candles');
    expect(view.warnings[0]).toContain('Primary candle coverage is incomplete');
  });

  test('buildCandleDiagnosticsViewModel summarizes SymbolCustom candle roles and windowing', () => {
    const view = buildCandleDiagnosticsViewModel({
      entryTimeframe: '5m',
      entryCandles: 69630,
      entryFirstTime: '2025-07-01T08:00:00.000Z',
      entryLastTime: '2026-07-01T08:00:00.000Z',
      setupTimeframe: '15m',
      setupCandles: 0,
    }, {
      windowing: {
        enabled: true,
        loadedCandleCount: 615,
        totalCandleCount: 69630,
        range: {
          from: '2026-06-01T00:00:00.000Z',
          to: '2026-06-05T00:00:00.000Z',
        },
      },
    });

    expect(view.visible).toBe(true);
    expect(view.windowing.loadedCandleCount).toBe('615');
    expect(view.windowing.totalCandleCount).toBe('69,630');
    expect(view.rows.map((row) => row.role)).toEqual(['Entry', 'Setup']);
    expect(view.rows[0]).toMatchObject({
      timeframe: '5m',
      candles: '69,630',
      status: 'Loaded',
    });
    expect(view.rows[1]).toMatchObject({
      timeframe: '15m',
      candles: '0',
      status: 'No candles',
      statusTone: 'warning',
    });
    expect(view.warnings[0]).toContain('Setup timeframe has no historical candles');
  });

  test('normalizeBacktestError maps SymbolCustom error codes to friendly text', () => {
    expect(normalizeBacktestError({
      success: false,
      message: 'SYMBOL_CUSTOM_LOGIC_NOT_REGISTERED',
      reasonCode: 'SYMBOL_CUSTOM_LOGIC_NOT_REGISTERED',
    })).toEqual({
      message: 'This SymbolCustom logic is no longer registered. Select an active SymbolCustom record.',
      reasonCode: 'SYMBOL_CUSTOM_LOGIC_NOT_REGISTERED',
      hint: null,
    });

    expect(normalizeBacktestError({
      success: false,
      message: 'SYMBOL_CUSTOM_BACKTEST_CANDLES_REQUIRED',
    })).toEqual({
      message: 'No candles provided. Enable historical candle provider or provide candle data.',
      reasonCode: 'SYMBOL_CUSTOM_BACKTEST_CANDLES_REQUIRED',
      hint: null,
    });

    expect(normalizeBacktestError({
      success: false,
      message: 'SYMBOL_CUSTOM_BACKTEST_CANDLES_NOT_FOUND',
      reasonCode: 'SYMBOL_CUSTOM_BACKTEST_CANDLES_NOT_FOUND',
    })).toEqual({
      message: 'No historical candles found for selected symbol/timeframes/date range.',
      reasonCode: 'SYMBOL_CUSTOM_BACKTEST_CANDLES_NOT_FOUND',
      hint: 'This SymbolCustom needs entry-timeframe candles. Load more history in MT5 or choose a date range covered by the terminal history cache.',
    });

    expect(normalizeBacktestError({
      success: false,
      message: 'SYMBOL_CUSTOM_BACKTEST_CANDLES_NOT_FOUND',
      reasonCode: 'SYMBOL_CUSTOM_BACKTEST_CANDLES_NOT_FOUND',
      hint: 'This SymbolCustom requires 1m entry candles, but MT5 returned 0.',
    })).toEqual({
      message: 'No historical candles found for selected symbol/timeframes/date range.',
      reasonCode: 'SYMBOL_CUSTOM_BACKTEST_CANDLES_NOT_FOUND',
      hint: 'This SymbolCustom requires 1m entry candles, but MT5 returned 0.',
    });

    expect(normalizeBacktestError({
      success: false,
      message: 'MT5 not connected. Call connect() first.',
    })).toEqual({
      message: 'MT5 is not connected. Please connect MT5 first before running historical SymbolCustom backtest.',
      reasonCode: 'SYMBOL_CUSTOM_MT5_NOT_CONNECTED',
      hint: 'Go to Dashboard/Diagnostics and connect MT5, then retry.',
    });
  });

  test('buildBacktestAiExportPayload includes context, summary, parameters, and trades', () => {
    const payload = buildBacktestAiExportPayload({
      generatedAt: '2026-05-15T00:00:00.000Z',
      mode: BACKTEST_MODE_SYMBOL_CUSTOM,
      selectedTradeId: '2',
      result: {
        symbol: 'USDJPY',
        symbolCustomName: 'USDJPY_JPY_MACRO_REVERSAL_V1',
        logicName: 'USDJPY_JPY_MACRO_REVERSAL_V1',
        startDate: '2026-04-01',
        endDate: '2026-05-01',
        initialBalance: 500,
        summary: { trades: 2, netPnl: 12.5, winRate: 0.5 },
        parameters: { lookbackBars: 36 },
      },
      tradeEvents: [
        { tradeId: 1, direction: 'SELL', entryReason: 'overbought rejection', exitReason: 'SL', profitLoss: -3.65 },
        { tradeId: 2, direction: 'SELL', entryReason: 'overbought rejection', exitReason: 'TP', profitLoss: 5.42 },
      ],
    });

    expect(payload.exportType).toBe('quantmatrix_backtest_trade_events_ai_review');
    expect(payload.mode).toBe(HISTORY_MODE_SYMBOL_CUSTOM);
    expect(payload.source).toBe('symbolCustom');
    expect(payload.symbol).toBe('USDJPY');
    expect(payload.parameters).toEqual({ lookbackBars: 36 });
    expect(payload.tradeCount).toBe(2);
    expect(payload.trades[1]).toEqual(expect.objectContaining({
      side: 'SELL',
      exitReason: 'TP',
      selected: true,
    }));
    expect(payload.aiInstructions).toMatch(/Analyze this QuantMatrix backtest/);
  });

  test('buildBacktestAiMarkdown creates AI-readable markdown with trade reasons', () => {
    const markdown = buildBacktestAiMarkdown({
      generatedAt: '2026-05-15T00:00:00.000Z',
      mode: HISTORY_MODE_SYMBOL_CUSTOM,
      source: 'symbolCustom',
      symbol: 'USDJPY',
      symbolCustomName: 'USDJPY_JPY_MACRO_REVERSAL_V1',
      logicName: 'USDJPY_JPY_MACRO_REVERSAL_V1',
      timeframe: '5m',
      period: { startDate: '2026-04-01', endDate: '2026-05-01' },
      summary: { trades: 1, netPnl: 5.42 },
      parameters: { lookbackBars: 36 },
      tradeCount: 1,
      trades: [
        { side: 'SELL', entryTime: '2026-04-01T01:00:00Z', exitTime: '2026-04-01T01:30:00Z', entryReason: 'overbought | rejection', exitReason: 'TP', pnl: 5.42 },
      ],
      aiInstructions: 'Analyze this export.',
    });

    expect(markdown).toContain('# QuantMatrix Backtest Trade Events AI Review');
    expect(markdown).toContain('overbought \\| rejection');
    expect(markdown).toContain('## Suggested Review Checklist');
  });

  test('buildBacktestTradeEventsCsv escapes CSV values', () => {
    const csv = buildBacktestTradeEventsCsv({
      trades: [
        { tradeId: 1, side: 'BUY', entryReason: 'comma, reason', exitReason: 'quote " reason', pnl: 1.25 },
      ],
    });

    expect(csv.split('\n')[0]).toContain('tradeId,side,entryTime');
    expect(csv).toContain('"comma, reason"');
    expect(csv).toContain('"quote "" reason"');
  });

  test('buildBacktestTradeEventsExport returns markdown, json, and csv artifacts', () => {
    const base = {
      generatedAt: '2026-05-15T00:00:00.000Z',
      result: {
        symbol: 'EURUSD',
        strategy: 'TrendFollowing',
        summary: { totalTrades: 1 },
      },
      tradeEvents: [
        { tradeId: 1, direction: 'BUY', entryReason: 'trend continuation', exitReason: 'TP', profitLoss: 9 },
      ],
    };

    const markdown = buildBacktestTradeEventsExport({ ...base, format: 'md' });
    const json = buildBacktestTradeEventsExport({ ...base, format: 'json' });
    const csv = buildBacktestTradeEventsExport({ ...base, format: 'csv' });

    expect(markdown.filename).toBe('quantmatrix-backtest-STANDARD-EURUSD-TrendFollowing-2026-05-15.md');
    expect(markdown.content).toContain('trend continuation');
    expect(JSON.parse(json.content).trades[0].pnl).toBe(9);
    expect(csv.content).toContain('tradeId,side,entryTime');
  });
});
