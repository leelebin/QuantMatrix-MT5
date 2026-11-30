const ORIGINAL_SYMBOL_CUSTOM_LIVE_ENABLED = process.env.SYMBOL_CUSTOM_LIVE_ENABLED;
const ORIGINAL_SYMBOL_CUSTOM_LIVE_EXECUTION_ENABLED = process.env.SYMBOL_CUSTOM_LIVE_EXECUTION_ENABLED;
const ORIGINAL_SYMBOL_CUSTOM_LIVE_ALLOWED_LOGICS = process.env.SYMBOL_CUSTOM_LIVE_ALLOWED_LOGICS;
const EMA50_LOGIC = 'XAUUSD_EMA50_PULLBACK_TREND_V1';
const XAUUSD_LIQUIDITY_LOGIC = 'XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1';
const US30_PROBABILITY_LOGIC = 'US30_PROBABILITY_RANGE_SCALPER_V1';
const VOLUME_PROFILE_LOGIC = 'XAUUSD_VOLUME_PROFILE_STRATEGY_V1';

function buildEngineSignal(symbolCustom = {}, rawResult = {}, context = {}) {
  const signal = rawResult.signal || 'NONE';
  const metadata = rawResult.metadata || {};
  return {
    scope: context.scope || 'live',
    source: 'symbolCustom',
    symbol: symbolCustom.symbol,
    symbolCustomId: symbolCustom._id || null,
    symbolCustomName: symbolCustom.symbolCustomName,
    logicName: context.logicName || symbolCustom.logicName || symbolCustom.symbolCustomName,
    signal,
    status: rawResult.status || (signal === 'NONE' ? 'NO_SIGNAL' : 'SIGNAL'),
    reason: rawResult.reason || null,
    reasonCode: rawResult.reasonCode,
    confidence: rawResult.confidence ?? metadata.confidence,
    marketQualityScore: rawResult.marketQualityScore ?? metadata.marketQualityScore,
    marketQualityThreshold: rawResult.marketQualityThreshold ?? metadata.marketQualityThreshold,
    sl: rawResult.sl ?? null,
    tp: rawResult.tp ?? null,
    setupTimeframe: rawResult.setupTimeframe || symbolCustom.timeframes?.setupTimeframe || symbolCustom.parameters?.setupTimeframe || null,
    entryTimeframe: rawResult.entryTimeframe || symbolCustom.timeframes?.entryTimeframe || symbolCustom.parameters?.entryTimeframe || null,
    setupCandleTime: rawResult.setupCandleTime,
    entryCandleTime: rawResult.entryCandleTime,
    metadata,
    parameters: symbolCustom.parameters || {},
    executionPolicy: symbolCustom.executionPolicy || {},
    timestamp: context.timestamp || new Date('2026-06-04T00:00:00.000Z'),
  };
}

function evaluateReadiness(symbolCustom = {}) {
  if (symbolCustom.liveEnabled !== true) {
    return { allowed: false, reasonCode: 'SYMBOL_CUSTOM_LIVE_NOT_ENABLED', reason: 'liveEnabled required' };
  }
  if (symbolCustom.allowLive !== true) {
    return { allowed: false, reasonCode: 'SYMBOL_CUSTOM_LIVE_NOT_ALLOWED', reason: 'allowLive required' };
  }
  if (!['validated', 'live_ready'].includes(symbolCustom.status)) {
    return { allowed: false, reasonCode: 'SYMBOL_CUSTOM_LIVE_STATUS_NOT_READY', reason: 'live-ready status required' };
  }
  if (symbolCustom.parameters?.enabled === false) {
    return { allowed: false, reasonCode: 'SYMBOL_CUSTOM_LIVE_PARAMETERS_DISABLED', reason: 'parameters disabled' };
  }
  return { allowed: true, reasonCode: null, reason: null };
}

function buildMockClaimIdentity(signal = {}) {
  return [
    signal.source || 'symbolCustom',
    signal.symbol || 'unknown-symbol',
    signal.symbolCustomId || signal.symbolCustomName || signal.strategy || 'unknown-strategy',
    signal.logicName || signal.symbolCustomName || 'unknown-logic',
    signal.sourceCandleTime
      || signal.latestClosedCandleTime
      || signal.entryCandleTime
      || signal.candleTime
      || new Date(signal.timestamp).toISOString(),
  ].join('|');
}

function loadRuntime({ symbolCustoms = [], analysisResult = null, claimStore = new Map() } = {}) {
  jest.resetModules();

  const SymbolCustom = {
    findAll: jest.fn(async () => symbolCustoms.map((record) => ({ ...record }))),
  };
  const Position = {
    findAll: jest.fn(async () => []),
  };
  const tradeExecutor = {
    executeTrade: jest.fn(async (signal) => ({ success: true, message: 'mock live executed', trade: { _id: 'pos-1', signal } })),
  };
  let claimSequence = 0;
  const parityAuditService = {
    LIVE_EXECUTION_CLAIM_STATES: {
      CLAIMED: 'claimed',
      SUBMITTED: 'submitted',
      RELEASED: 'released',
      UNCERTAIN: 'uncertain',
    },
    acquireLiveExecutionClaim: jest.fn(async (signal, options = {}) => {
      claimSequence += 1;
      const claimIdentity = buildMockClaimIdentity(signal);
      const attemptId = options.attemptId || `mock-attempt-${claimSequence}`;
      const executionIntentToken = options.executionIntentToken || `qmx-mock-${claimSequence}`;
      const existing = claimStore.get(claimIdentity);
      if (existing && existing.claimState !== 'released') {
        existing.duplicateObservations += 1;
        return {
          acquired: false,
          duplicate: existing.claimState === 'submitted',
          uncertain: existing.claimState !== 'submitted',
          reasonCode: existing.claimState === 'submitted'
            ? 'SYMBOL_CUSTOM_LIVE_DUPLICATE_SIGNAL'
            : 'SYMBOL_CUSTOM_LIVE_EXECUTION_CLAIM_UNCERTAIN',
          claimIdentity,
          claimState: existing.claimState,
          claimRecordId: existing.claimRecordId,
          attemptId,
          activeAttemptId: existing.attemptId,
          executionIntentToken: existing.executionIntentToken,
          attemptCount: existing.attemptCount,
        };
      }
      const record = existing || {
        claimIdentity,
        claimRecordId: `mock-claim-${claimStore.size + 1}`,
        attemptCount: 0,
        duplicateObservations: 0,
      };
      Object.assign(record, {
        claimState: 'claimed',
        attemptId,
        executionIntentToken,
        attemptCount: record.attemptCount + 1,
      });
      claimStore.set(claimIdentity, record);
      return {
        acquired: true,
        duplicate: false,
        uncertain: false,
        ...record,
      };
    }),
    finalizeLiveExecutionClaim: jest.fn(async (claim, outcome) => {
      const record = claimStore.get(claim.claimIdentity);
      if (!record || record.attemptId !== claim.attemptId || record.claimState !== 'claimed') {
        throw new Error('mock claim transition conflict');
      }
      Object.assign(record, {
        claimState: outcome.claimState,
        action: outcome.action || null,
        reasonCode: outcome.reasonCode || null,
        outcomeCertainty: outcome.outcomeCertainty || null,
        executionIntentToken: outcome.executionIntentToken || record.executionIntentToken,
      });
      return record;
    }),
    recordRuntimeExecutionReceipt: jest.fn(async () => ({ success: true })),
  };
  const engine = {
    evaluateSymbolCustomLiveReadiness: jest.fn(evaluateReadiness),
    buildSymbolCustomSignal: jest.fn(buildEngineSignal),
    analyzeSymbolCustom: jest.fn(async (symbolCustom, getCandlesFn, options) => buildEngineSignal(
      symbolCustom,
      analysisResult || {
        signal: 'BUY',
        confidence: 0.84,
        marketQualityScore: 84,
        marketQualityThreshold: 70,
        sl: 2345,
        tp: 2360,
        metadata: {
          setupType: 'ema50_pullback_trend',
          candidatePreset: 'xauusd_m30_ema50_pullback_trend_default',
        },
      },
      { scope: options.scope, logicName: symbolCustom.logicName }
    )),
  };

  jest.doMock('../src/models/SymbolCustom', () => SymbolCustom);
  jest.doMock('../src/models/Position', () => Position);
  jest.doMock('../src/services/tradeExecutor', () => tradeExecutor);
  jest.doMock('../src/services/symbolCustomEngine', () => engine);
  jest.doMock('../src/services/parityAuditService', () => parityAuditService);

  return {
    runtime: require('../src/services/symbolCustomLiveRuntimeService'),
    SymbolCustom,
    Position,
    tradeExecutor,
    parityAuditService,
    claimStore,
    engine,
  };
}

describe('symbolCustomLiveRuntimeService', () => {
  let consoleLogSpy;

  beforeEach(() => {
    delete process.env.SYMBOL_CUSTOM_LIVE_ALLOWED_LOGICS;
    consoleLogSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
  });

  test('uses a 15-second default scan cadence', () => {
    const { runtime } = loadRuntime();
    expect(runtime.DEFAULT_SCAN_INTERVAL_MS).toBe(15 * 1000);
  });

  afterEach(() => {
    if (consoleLogSpy) consoleLogSpy.mockRestore();
    process.env.SYMBOL_CUSTOM_LIVE_ENABLED = ORIGINAL_SYMBOL_CUSTOM_LIVE_ENABLED;
    process.env.SYMBOL_CUSTOM_LIVE_EXECUTION_ENABLED = ORIGINAL_SYMBOL_CUSTOM_LIVE_EXECUTION_ENABLED;
    if (ORIGINAL_SYMBOL_CUSTOM_LIVE_ALLOWED_LOGICS === undefined) {
      delete process.env.SYMBOL_CUSTOM_LIVE_ALLOWED_LOGICS;
    } else {
      process.env.SYMBOL_CUSTOM_LIVE_ALLOWED_LOGICS = ORIGINAL_SYMBOL_CUSTOM_LIVE_ALLOWED_LOGICS;
    }
    jest.dontMock('../src/models/SymbolCustom');
    jest.dontMock('../src/models/Position');
    jest.dontMock('../src/services/tradeExecutor');
    jest.dontMock('../src/services/symbolCustomEngine');
    jest.dontMock('../src/services/parityAuditService');
  });

  test('runtime is disabled by default and does not query SymbolCustom records', async () => {
    delete process.env.SYMBOL_CUSTOM_LIVE_ENABLED;
    delete process.env.SYMBOL_CUSTOM_LIVE_EXECUTION_ENABLED;
    const { runtime, SymbolCustom, tradeExecutor } = loadRuntime({
      symbolCustoms: [{ _id: 'sc-ema50', liveEnabled: true }],
    });

    const result = await runtime.runLiveScan({
      getCandlesFn: jest.fn(async () => ({ entry: [] })),
    });

    expect(result).toEqual(expect.objectContaining({
      success: false,
      enabled: false,
      reasonCode: runtime.SYMBOL_CUSTOM_LIVE_RUNTIME_DISABLED,
      submitted: 0,
    }));
    expect(SymbolCustom.findAll).not.toHaveBeenCalled();
    expect(tradeExecutor.executeTrade).not.toHaveBeenCalled();
  });

  test('live-ready primary EMA50 signal is analyzed but not executed when execution env is off', async () => {
    process.env.SYMBOL_CUSTOM_LIVE_ENABLED = 'true';
    delete process.env.SYMBOL_CUSTOM_LIVE_EXECUTION_ENABLED;
    const getCandlesFn = jest.fn(async () => ({ entry: [{ close: 2350 }] }));
    const { runtime, engine, tradeExecutor } = loadRuntime({
      symbolCustoms: [{
        _id: 'sc-ema50',
        symbol: 'XAUUSD',
        symbolCustomName: EMA50_LOGIC,
        logicName: EMA50_LOGIC,
        status: 'live_ready',
        liveEnabled: true,
        allowLive: true,
        isPrimaryLive: true,
        parameters: { enabled: true },
      }],
    });

    const result = await runtime.runLiveScan({ getCandlesFn });

    expect(engine.analyzeSymbolCustom).toHaveBeenCalledWith(expect.objectContaining({
      _id: 'sc-ema50',
    }), expect.any(Function), expect.objectContaining({
      scope: 'live',
      liveAnalysisAllowed: true,
    }));
    expect(result.submitted).toBe(0);
    expect(result.executionDisabled).toBe(1);
    expect(result.results[0]).toEqual(expect.objectContaining({
      action: 'live_execution_disabled',
      reasonCode: runtime.SYMBOL_CUSTOM_LIVE_EXECUTION_DISABLED,
    }));
    expect(tradeExecutor.executeTrade).not.toHaveBeenCalled();
  });

  test('live-ready primary XAUUSD liquidity probability scalp is live-runtime allowed', async () => {
    process.env.SYMBOL_CUSTOM_LIVE_ENABLED = 'true';
    delete process.env.SYMBOL_CUSTOM_LIVE_EXECUTION_ENABLED;
    const getCandlesFn = jest.fn(async () => ({ entry: [{ close: 2350 }] }));
    const { runtime, engine, tradeExecutor } = loadRuntime({
      symbolCustoms: [{
        _id: 'sc-xau-liquidity',
        symbol: 'XAUUSD',
        symbolCustomName: XAUUSD_LIQUIDITY_LOGIC,
        logicName: XAUUSD_LIQUIDITY_LOGIC,
        status: 'live_ready',
        liveEnabled: true,
        allowLive: true,
        isPrimaryLive: true,
        parameters: { enabled: true },
      }],
    });

    const result = await runtime.runLiveScan({ getCandlesFn });

    expect(engine.analyzeSymbolCustom).toHaveBeenCalledWith(expect.objectContaining({
      _id: 'sc-xau-liquidity',
      logicName: XAUUSD_LIQUIDITY_LOGIC,
    }), expect.any(Function), expect.objectContaining({
      scope: 'live',
      liveAnalysisAllowed: true,
    }));
    expect(result.ignored).toBe(0);
    expect(result.executionDisabled).toBe(1);
    expect(result.signals[0]).toEqual(expect.objectContaining({
      logicName: XAUUSD_LIQUIDITY_LOGIC,
      signal: 'BUY',
    }));
    expect(tradeExecutor.executeTrade).not.toHaveBeenCalled();
  });

  test('live-ready primary US30 probability range scalper is live-runtime allowed', async () => {
    process.env.SYMBOL_CUSTOM_LIVE_ENABLED = 'true';
    delete process.env.SYMBOL_CUSTOM_LIVE_EXECUTION_ENABLED;
    const getCandlesFn = jest.fn(async () => ({ entry: [{ close: 39000 }] }));
    const { runtime, engine, tradeExecutor } = loadRuntime({
      symbolCustoms: [{
        _id: 'sc-us30-probability',
        symbol: 'US30',
        symbolCustomName: US30_PROBABILITY_LOGIC,
        logicName: US30_PROBABILITY_LOGIC,
        status: 'live_ready',
        liveEnabled: true,
        allowLive: true,
        isPrimaryLive: true,
        parameters: { enabled: true },
      }],
    });

    const result = await runtime.runLiveScan({ getCandlesFn });

    expect(engine.analyzeSymbolCustom).toHaveBeenCalledWith(expect.objectContaining({
      _id: 'sc-us30-probability',
      logicName: US30_PROBABILITY_LOGIC,
    }), expect.any(Function), expect.objectContaining({
      scope: 'live',
      liveAnalysisAllowed: true,
    }));
    expect(result.ignored).toBe(0);
    expect(result.executionDisabled).toBe(1);
    expect(result.signals[0]).toEqual(expect.objectContaining({
      logicName: US30_PROBABILITY_LOGIC,
      signal: 'BUY',
    }));
    expect(tradeExecutor.executeTrade).not.toHaveBeenCalled();
  });

  test('tradeExecutor is called only when live runtime and live execution env are both enabled', async () => {
    process.env.SYMBOL_CUSTOM_LIVE_ENABLED = 'true';
    process.env.SYMBOL_CUSTOM_LIVE_EXECUTION_ENABLED = 'true';
    const { runtime, engine, tradeExecutor } = loadRuntime({
      symbolCustoms: [{
        _id: 'sc-ema50',
        symbol: 'XAUUSD',
        symbolCustomName: EMA50_LOGIC,
        logicName: EMA50_LOGIC,
        status: 'live_ready',
        liveEnabled: true,
        allowLive: true,
        isPrimaryLive: true,
        parameters: { enabled: true, maxDailyTrades: 1 },
        executionPolicy: { minExecutionScore: 0.73 },
      }],
    });

    const result = await runtime.runLiveScan({
      getCandlesFn: jest.fn(async () => ({ entry: [{ close: 2350 }] })),
    });

    expect(result.submitted).toBe(1);
    expect(tradeExecutor.executeTrade).toHaveBeenCalledWith(expect.objectContaining({
      scope: 'live',
      source: 'symbolCustom',
      symbol: 'XAUUSD',
      symbolCustomId: 'sc-ema50',
      symbolCustomName: EMA50_LOGIC,
      logicName: EMA50_LOGIC,
      strategy: EMA50_LOGIC,
      strategyType: 'SymbolCustom',
      setupType: 'ema50_pullback_trend',
      signal: 'BUY',
      confidence: 0.84,
      parameters: expect.objectContaining({ maxDailyTrades: 1 }),
      parameterSnapshot: expect.objectContaining({ maxDailyTrades: 1 }),
      executionPolicy: { minExecutionScore: 0.73 },
      riskContractSnapshot: expect.objectContaining({
        executionPolicy: { minExecutionScore: 0.73 },
      }),
      researchIdentity: expect.stringMatching(/^[a-f0-9]{64}$/),
      researchIdentityInputs: expect.objectContaining({
        version: 'research_identity_v3',
        source: 'symbolCustom',
      }),
      executionCodeIdentity: expect.stringMatching(/^[a-f0-9]{64}$/),
      executionCodeIdentityInputs: expect.objectContaining({
        version: 'symbol_custom_execution_code_v1',
      }),
    }));
  });

  test('status exposes the latest live scan summary for diagnostics', async () => {
    process.env.SYMBOL_CUSTOM_LIVE_ENABLED = 'true';
    process.env.SYMBOL_CUSTOM_LIVE_EXECUTION_ENABLED = 'true';
    const { runtime } = loadRuntime({
      symbolCustoms: [{
        _id: 'sc-ema50',
        symbol: 'XAUUSD',
        symbolCustomName: EMA50_LOGIC,
        logicName: EMA50_LOGIC,
        status: 'live_ready',
        liveEnabled: true,
        allowLive: true,
        isPrimaryLive: true,
        parameters: { enabled: true },
      }],
    });

    const result = await runtime.runLiveScan({
      getCandlesFn: jest.fn(async () => ({ entry: [{ close: 2350 }] })),
    });
    const status = runtime.getStatus();

    expect(result.submitted).toBe(1);
    expect(status.lastScanSummary).toEqual(expect.objectContaining({
      enabled: true,
      executionEnabled: true,
      scanned: 1,
      activeLiveCustoms: 1,
      signalCount: 1,
      submitted: 1,
    }));
    expect(status.lastScanSummary.signals[0]).toEqual(expect.objectContaining({
      symbol: 'XAUUSD',
      logicName: EMA50_LOGIC,
      signal: 'BUY',
      action: 'live_submitted',
    }));
  });

  test('live runtime submits one trade signal per SymbolCustom candle bucket', async () => {
    process.env.SYMBOL_CUSTOM_LIVE_ENABLED = 'true';
    process.env.SYMBOL_CUSTOM_LIVE_EXECUTION_ENABLED = 'true';
    const { runtime, engine, tradeExecutor } = loadRuntime({
      symbolCustoms: [{
        _id: 'sc-ema50',
        symbol: 'XAUUSD',
        symbolCustomName: EMA50_LOGIC,
        logicName: EMA50_LOGIC,
        status: 'live_ready',
        liveEnabled: true,
        allowLive: true,
        isPrimaryLive: true,
        parameters: { enabled: true, entryTimeframe: '30m', maxDailyTrades: 1 },
      }],
      analysisResult: {
        signal: 'SELL',
        confidence: 0.84,
        sl: 2360,
        tp: 2320,
        entryTimeframe: '30m',
        metadata: {
          setupType: 'ema50_pullback_trend',
          candidatePreset: 'xauusd_m30_ema50_pullback_trend_default',
        },
      },
    });

    const getCandlesFn = jest.fn(async () => ({ entry: [{ close: 2350 }] }));
    const first = await runtime.runLiveScan({ getCandlesFn });
    const second = await runtime.runLiveScan({ getCandlesFn });

    expect(first.submitted).toBe(1);
    expect(first.duplicateSkipped).toBe(0);
    expect(second.submitted).toBe(0);
    expect(second.duplicateSkipped).toBe(1);
    expect(second.results[0]).toEqual(expect.objectContaining({
      action: 'duplicate_skipped',
      reasonCode: runtime.SYMBOL_CUSTOM_LIVE_DUPLICATE_SIGNAL,
    }));
    expect(tradeExecutor.executeTrade).toHaveBeenCalledTimes(1);
  });

  test('coalesces overlapping scans and carries one scanId through execution diagnostics', async () => {
    process.env.SYMBOL_CUSTOM_LIVE_ENABLED = 'true';
    process.env.SYMBOL_CUSTOM_LIVE_EXECUTION_ENABLED = 'true';
    const symbolCustom = {
      _id: 'sc-ema50',
      symbol: 'XAUUSD',
      symbolCustomName: EMA50_LOGIC,
      logicName: EMA50_LOGIC,
      status: 'live_ready',
      liveEnabled: true,
      allowLive: true,
      isPrimaryLive: true,
      parameters: { enabled: true, entryTimeframe: '30m' },
    };
    const { runtime, SymbolCustom, engine, tradeExecutor } = loadRuntime({
      symbolCustoms: [symbolCustom],
    });
    let releaseAnalysis;
    const analysisGate = new Promise((resolve) => { releaseAnalysis = resolve; });
    engine.analyzeSymbolCustom.mockImplementation(async (_record, _getCandlesFn, options) => {
      await analysisGate;
      return buildEngineSignal(symbolCustom, {
        signal: 'BUY',
        entryTimeframe: '30m',
        entryCandleTime: '2026-08-03T18:30:00.000Z',
      }, { scope: options.scope, logicName: symbolCustom.logicName });
    });

    const options = { getCandlesFn: jest.fn(async () => ({ entry: [{ close: 2350 }] })) };
    const firstPromise = runtime.runLiveScan(options);
    const secondPromise = runtime.runLiveScan(options);
    await new Promise((resolve) => setImmediate(resolve));
    const listCallsBeforeRelease = SymbolCustom.findAll.mock.calls.length;
    releaseAnalysis();
    const [first, second] = await Promise.all([firstPromise, secondPromise]);

    expect(listCallsBeforeRelease).toBe(1);
    expect(SymbolCustom.findAll).toHaveBeenCalledTimes(1);
    expect(engine.analyzeSymbolCustom).toHaveBeenCalledTimes(1);
    expect(tradeExecutor.executeTrade).toHaveBeenCalledTimes(1);
    expect(first.scanId).toMatch(/^symbol-custom-live-/);
    expect(second.scanId).toBe(first.scanId);
    expect(first.results[0].scanId).toBe(first.scanId);
    expect(first.results[0].signal.metadata.scanId).toBe(first.scanId);
    expect(first.scanStartedAt).toEqual(expect.any(String));
    expect(first.scanEndedAt).toEqual(expect.any(String));
    expect(first.sourceCandleTime).toBe('2026-08-03T18:30:00.000Z');
    expect(runtime.getStatus().lastScanSummary.scanId).toBe(first.scanId);
  });

  test('does not report or permanently dedupe an explicitly failed execution', async () => {
    process.env.SYMBOL_CUSTOM_LIVE_ENABLED = 'true';
    process.env.SYMBOL_CUSTOM_LIVE_EXECUTION_ENABLED = 'true';
    const { runtime, tradeExecutor, parityAuditService } = loadRuntime({
      symbolCustoms: [{
        _id: 'sc-ema50',
        symbol: 'XAUUSD',
        symbolCustomName: EMA50_LOGIC,
        logicName: EMA50_LOGIC,
        status: 'live_ready',
        liveEnabled: true,
        allowLive: true,
        isPrimaryLive: true,
        parameters: { enabled: true, entryTimeframe: '30m' },
      }],
      analysisResult: {
        signal: 'SELL',
        entryTimeframe: '30m',
        entryCandleTime: '2026-08-03T18:30:00.000Z',
      },
    });
    tradeExecutor.executeTrade
      .mockResolvedValueOnce({
        success: false,
        reasonCode: 'RISK_BLOCKED',
        message: 'risk blocked',
        outcomeCertainty: 'DEFINITE_NOT_SUBMITTED',
        orderSendAttempted: false,
      })
      .mockResolvedValueOnce({ success: true, trade: { _id: 'pos-retry' } });

    const getCandlesFn = jest.fn(async () => ({ entry: [{ close: 2350 }] }));
    const first = await runtime.runLiveScan({ getCandlesFn });
    const second = await runtime.runLiveScan({ getCandlesFn });

    expect(first.submitted).toBe(0);
    expect(first.executionRejected).toBe(1);
    expect(first.results[0]).toEqual(expect.objectContaining({
      success: false,
      action: 'live_execution_rejected',
      reasonCode: 'RISK_BLOCKED',
    }));
    expect(second.submitted).toBe(1);
    expect(second.duplicateSkipped).toBe(0);
    expect(tradeExecutor.executeTrade).toHaveBeenCalledTimes(2);
    expect(parityAuditService.recordRuntimeExecutionReceipt).toHaveBeenCalledWith(
      expect.objectContaining({ signal: 'SELL' }),
      expect.objectContaining({ action: 'live_execution_rejected', reasonCode: 'RISK_BLOCKED' })
    );
  });

  test('durable submitted claim prevents the same source candle after stop and module restart', async () => {
    process.env.SYMBOL_CUSTOM_LIVE_ENABLED = 'true';
    process.env.SYMBOL_CUSTOM_LIVE_EXECUTION_ENABLED = 'true';
    const claimStore = new Map();
    const symbolCustom = {
      _id: 'sc-ema50-restart', symbol: 'XAUUSD', symbolCustomName: EMA50_LOGIC,
      logicName: EMA50_LOGIC, status: 'live_ready', liveEnabled: true,
      allowLive: true, isPrimaryLive: true, parameters: { enabled: true, entryTimeframe: '30m' },
    };
    const analysisResult = {
      signal: 'BUY', entryTimeframe: '30m', entryCandleTime: '2026-08-03T18:30:00.000Z',
    };
    const firstRuntime = loadRuntime({ symbolCustoms: [symbolCustom], analysisResult, claimStore });
    const first = await firstRuntime.runtime.runLiveScan({
      getCandlesFn: jest.fn(async () => ({ entry: [{ close: 2350 }] })),
    });
    firstRuntime.runtime.stop();

    const restartedRuntime = loadRuntime({ symbolCustoms: [symbolCustom], analysisResult, claimStore });
    const afterRestart = await restartedRuntime.runtime.runLiveScan({
      getCandlesFn: jest.fn(async () => ({ entry: [{ close: 2350 }] })),
    });

    expect(first.submitted).toBe(1);
    expect(afterRestart.duplicateSkipped).toBe(1);
    expect(afterRestart.results[0]).toEqual(expect.objectContaining({
      action: 'duplicate_skipped',
      executionClaimState: 'submitted',
      executionClaimAttemptCount: 1,
    }));
    expect(restartedRuntime.tradeExecutor.executeTrade).not.toHaveBeenCalled();
    expect([...claimStore.values()]).toEqual([
      expect.objectContaining({ claimState: 'submitted', duplicateObservations: 1 }),
    ]);
  });

  test('ambiguous executor outcome keeps the durable claim blocked and never retries the candle', async () => {
    process.env.SYMBOL_CUSTOM_LIVE_ENABLED = 'true';
    process.env.SYMBOL_CUSTOM_LIVE_EXECUTION_ENABLED = 'true';
    const { runtime, tradeExecutor, claimStore } = loadRuntime({
      symbolCustoms: [{
        _id: 'sc-ema50-ambiguous', symbol: 'XAUUSD', symbolCustomName: EMA50_LOGIC,
        logicName: EMA50_LOGIC, status: 'live_ready', liveEnabled: true,
        allowLive: true, isPrimaryLive: true, parameters: { enabled: true, entryTimeframe: '30m' },
      }],
      analysisResult: {
        signal: 'SELL', entryTimeframe: '30m', entryCandleTime: '2026-08-03T18:30:00.000Z',
      },
    });
    tradeExecutor.executeTrade.mockResolvedValueOnce({
      success: false,
      message: 'MT5 bridge timed out after order_send',
      outcomeCertainty: 'AMBIGUOUS',
      executionIntentState: 'EXECUTION_INTENT_AMBIGUOUS',
      executionIntentToken: 'qmx-broker-intent-1',
    });

    const getCandlesFn = jest.fn(async () => ({ entry: [{ close: 2350 }] }));
    const first = await runtime.runLiveScan({ getCandlesFn });
    const second = await runtime.runLiveScan({ getCandlesFn });

    expect(first.results[0]).toEqual(expect.objectContaining({
      success: false,
      action: 'live_execution_uncertain',
      reasonCode: runtime.SYMBOL_CUSTOM_LIVE_EXECUTION_OUTCOME_UNCERTAIN,
      executionClaimState: 'uncertain',
      executionIntentToken: 'qmx-broker-intent-1',
    }));
    expect(second.results[0]).toEqual(expect.objectContaining({
      success: false,
      action: 'execution_claim_uncertain',
      reasonCode: runtime.SYMBOL_CUSTOM_LIVE_EXECUTION_CLAIM_UNCERTAIN,
    }));
    expect(tradeExecutor.executeTrade).toHaveBeenCalledTimes(1);
    expect([...claimStore.values()][0]).toEqual(expect.objectContaining({
      claimState: 'uncertain',
      duplicateObservations: 1,
    }));
  });

  test('persists the unique claim and broker-comment token before invoking the executor', async () => {
    process.env.SYMBOL_CUSTOM_LIVE_ENABLED = 'true';
    process.env.SYMBOL_CUSTOM_LIVE_EXECUTION_ENABLED = 'true';
    const loaded = loadRuntime({
      symbolCustoms: [{
        _id: 'sc-ema50-intent', symbol: 'XAUUSD', symbolCustomName: EMA50_LOGIC,
        logicName: EMA50_LOGIC, status: 'live_ready', liveEnabled: true,
        allowLive: true, isPrimaryLive: true, parameters: { enabled: true, entryTimeframe: '30m' },
      }],
      analysisResult: {
        signal: 'BUY', entryTimeframe: '30m', entryCandleTime: '2026-08-03T18:30:00.000Z',
      },
    });
    loaded.tradeExecutor.executeTrade.mockImplementationOnce(async (payload) => {
      const [claim] = [...loaded.claimStore.values()];
      expect(claim.claimState).toBe('claimed');
      expect(payload.executionClaimIdentity).toBe(claim.claimIdentity);
      expect(payload.executionIntentToken).toBe(claim.executionIntentToken);
      return { success: true, trade: { _id: 'pos-intent' }, executionIntentToken: payload.executionIntentToken };
    });

    const result = await loaded.runtime.runLiveScan({
      getCandlesFn: jest.fn(async () => ({ entry: [{ close: 2350 }] })),
    });

    expect(result.submitted).toBe(1);
    expect(result.results[0]).toEqual(expect.objectContaining({
      executionClaimState: 'submitted',
      executionIntentToken: expect.stringMatching(/^qmx-/),
    }));
  });

  test('fails closed instead of submitting an Aug-3-style signal one full entry bar late', async () => {
    process.env.SYMBOL_CUSTOM_LIVE_ENABLED = 'true';
    process.env.SYMBOL_CUSTOM_LIVE_EXECUTION_ENABLED = 'true';
    const { runtime, engine, tradeExecutor } = loadRuntime({
      symbolCustoms: [{
        _id: 'sc-us30-probability',
        symbol: 'US30',
        symbolCustomName: US30_PROBABILITY_LOGIC,
        logicName: US30_PROBABILITY_LOGIC,
        status: 'live_ready',
        liveEnabled: true,
        allowLive: true,
        isPrimaryLive: true,
        parameters: { enabled: true, entryTimeframe: '5m' },
      }],
      analysisResult: {
        signal: 'SELL',
        entryTimeframe: '5m',
        entryCandleTime: '2026-08-03T18:30:00.000Z',
        metadata: { closedBarSafe: true },
      },
    });
    engine.analyzeSymbolCustom.mockImplementation(async (symbolCustom, getCandlesFn, options) => {
      await getCandlesFn({ symbol: 'US30', timeframes: { entryTimeframe: '5m' } });
      return buildEngineSignal(symbolCustom, {
        signal: 'SELL',
        entryTimeframe: '5m',
        entryCandleTime: '2026-08-03T18:30:00.000Z',
        metadata: { closedBarSafe: true },
      }, { scope: options.scope, logicName: symbolCustom.logicName });
    });

    const result = await runtime.runLiveScan({
      getCandlesFn: jest.fn(async () => ({
        entry: [{ time: '2026-08-03T18:35:00.000Z', close: 44128.7 }],
      })),
      clock: () => new Date('2026-08-03T18:40:55.000Z'),
    });

    expect(result.submitted).toBe(0);
    expect(result.staleRejected).toBe(1);
    expect(result.results[0]).toEqual(expect.objectContaining({
      success: false,
      action: 'stale_signal_rejected',
      reasonCode: runtime.SYMBOL_CUSTOM_LIVE_STALE_SIGNAL,
      sourceCandleTime: '2026-08-03T18:30:00.000Z',
      validExecutionFrom: '2026-08-03T18:35:00.000Z',
      validExecutionUntil: '2026-08-03T18:40:00.000Z',
    }));
    expect(tradeExecutor.executeTrade).not.toHaveBeenCalled();
  });

  test('does not compare a broker-label candle against canonical UTC wall time', async () => {
    process.env.SYMBOL_CUSTOM_LIVE_ENABLED = 'true';
    process.env.SYMBOL_CUSTOM_LIVE_EXECUTION_ENABLED = 'true';
    const symbolCustom = {
      _id: 'sc-us30-probability',
      symbol: 'US30',
      symbolCustomName: US30_PROBABILITY_LOGIC,
      logicName: US30_PROBABILITY_LOGIC,
      status: 'live_ready',
      liveEnabled: true,
      allowLive: true,
      isPrimaryLive: true,
      parameters: { enabled: true, entryTimeframe: '5m' },
    };
    const { runtime, engine, tradeExecutor } = loadRuntime({ symbolCustoms: [symbolCustom] });
    engine.analyzeSymbolCustom.mockImplementation(async (_record, getCandlesFn, options) => {
      await getCandlesFn({ symbol: 'US30', timeframes: { entryTimeframe: '5m' } });
      return buildEngineSignal(symbolCustom, {
        signal: 'BUY',
        entryTimeframe: '5m',
        entryCandleTime: '2026-08-03T18:30:00.000Z',
        metadata: { closedBarSafe: true },
      }, { scope: options.scope, logicName: symbolCustom.logicName });
    });

    const result = await runtime.runLiveScan({
      getCandlesFn: jest.fn(async () => ({
        entry: [{ time: '2026-08-03T18:30:00.000Z', close: 44128.7 }],
        asOf: '2026-08-03T18:35:00.000Z',
        closedThrough: '2026-08-03T18:35:00.000Z',
      })),
      clock: () => new Date('2026-08-03T15:35:15.000Z'),
    });

    expect(result.submitted).toBe(1);
    expect(result.staleRejected).toBe(0);
    expect(tradeExecutor.executeTrade).toHaveBeenCalledTimes(1);
  });

  test('fails closed when an actionable US30 signal omits its own source candle', async () => {
    process.env.SYMBOL_CUSTOM_LIVE_ENABLED = 'true';
    process.env.SYMBOL_CUSTOM_LIVE_EXECUTION_ENABLED = 'true';
    const symbolCustom = {
      _id: 'sc-us30-missing-source',
      symbol: 'US30',
      symbolCustomName: US30_PROBABILITY_LOGIC,
      logicName: US30_PROBABILITY_LOGIC,
      status: 'live_ready',
      liveEnabled: true,
      allowLive: true,
      isPrimaryLive: true,
      parameters: { enabled: true, entryTimeframe: '5m' },
    };
    const { runtime, engine, tradeExecutor } = loadRuntime({ symbolCustoms: [symbolCustom] });
    engine.analyzeSymbolCustom.mockImplementation(async (custom, getCandlesFn, options) => {
      await getCandlesFn({ symbol: 'US30', timeframes: { entryTimeframe: '5m' } });
      return buildEngineSignal(custom, {
        signal: 'SELL',
        entryTimeframe: '5m',
        metadata: { closedBarSafe: true },
      }, { scope: options.scope, logicName: custom.logicName });
    });

    const result = await runtime.runLiveScan({
      getCandlesFn: jest.fn(async () => ({
        entry: [{ time: '2026-08-03T18:30:00.000Z', close: 44128.7 }],
      })),
      clock: () => new Date('2026-08-03T15:35:15.000Z'),
    });

    expect(result.sourceCandleRejected).toBe(1);
    expect(result.results[0]).toEqual(expect.objectContaining({
      action: 'source_candle_rejected',
      reasonCode: runtime.SYMBOL_CUSTOM_LIVE_SOURCE_CANDLE_REQUIRED,
      sourceCandleTime: null,
    }));
    expect(tradeExecutor.executeTrade).not.toHaveBeenCalled();
  });

  test('rejects an unchanged candle bundle when analysis crosses an entry-bar boundary', async () => {
    process.env.SYMBOL_CUSTOM_LIVE_ENABLED = 'true';
    process.env.SYMBOL_CUSTOM_LIVE_EXECUTION_ENABLED = 'true';
    const symbolCustom = {
      _id: 'sc-us30-stalled-pipeline',
      symbol: 'US30',
      symbolCustomName: US30_PROBABILITY_LOGIC,
      logicName: US30_PROBABILITY_LOGIC,
      status: 'live_ready',
      liveEnabled: true,
      allowLive: true,
      isPrimaryLive: true,
      parameters: { enabled: true, entryTimeframe: '5m' },
    };
    const { runtime, engine, tradeExecutor } = loadRuntime({ symbolCustoms: [symbolCustom] });
    engine.analyzeSymbolCustom.mockImplementation(async (custom, getCandlesFn, options) => {
      await getCandlesFn({ symbol: 'US30', timeframes: { entryTimeframe: '5m' } });
      return buildEngineSignal(custom, {
        signal: 'BUY',
        entryTimeframe: '5m',
        entryCandleTime: '2026-08-03T18:30:00.000Z',
        metadata: { closedBarSafe: true },
      }, { scope: options.scope, logicName: custom.logicName });
    });
    const clock = jest.fn()
      .mockReturnValueOnce(new Date('2026-08-03T15:35:05.000Z'))
      .mockReturnValueOnce(new Date('2026-08-03T15:35:06.000Z'))
      .mockReturnValueOnce(new Date('2026-08-03T15:45:06.000Z'))
      .mockReturnValue(new Date('2026-08-03T15:45:07.000Z'));

    const result = await runtime.runLiveScan({
      getCandlesFn: jest.fn(async () => ({
        entry: [{ time: '2026-08-03T18:30:00.000Z', close: 44128.7 }],
      })),
      clock,
    });

    expect(result.staleRejected).toBe(1);
    expect(result.results[0]).toEqual(expect.objectContaining({
      action: 'stale_pipeline_rejected',
      reasonCode: runtime.SYMBOL_CUSTOM_LIVE_PIPELINE_STALE,
      providerFetchedAtUtc: '2026-08-03T15:35:06.000Z',
      pipelineAgeMs: 10 * 60 * 1000,
      crossedEntryBoundary: true,
    }));
    expect(tradeExecutor.executeTrade).not.toHaveBeenCalled();
  });

  test('live runtime skips execution when the same SymbolCustom already has an open position', async () => {
    process.env.SYMBOL_CUSTOM_LIVE_ENABLED = 'true';
    process.env.SYMBOL_CUSTOM_LIVE_EXECUTION_ENABLED = 'true';
    const { runtime, Position, tradeExecutor } = loadRuntime({
      symbolCustoms: [{
        _id: 'sc-ema50',
        symbol: 'XAUUSD',
        symbolCustomName: EMA50_LOGIC,
        logicName: EMA50_LOGIC,
        status: 'live_ready',
        liveEnabled: true,
        allowLive: true,
        isPrimaryLive: true,
        parameters: { enabled: true, entryTimeframe: '30m', maxDailyTrades: 1 },
      }],
      analysisResult: {
        signal: 'SELL',
        confidence: 0.84,
        sl: 2360,
        tp: 2320,
        entryTimeframe: '30m',
        metadata: {
          setupType: 'ema50_pullback_trend',
          candidatePreset: 'xauusd_m30_ema50_pullback_trend_default',
        },
      },
    });
    Position.findAll.mockResolvedValue([{
      _id: 'pos-open',
      status: 'OPEN',
      symbol: 'XAUUSD',
      strategy: EMA50_LOGIC,
      mt5PositionId: '12345',
    }]);

    const result = await runtime.runLiveScan({
      getCandlesFn: jest.fn(async () => ({ entry: [{ close: 2350 }] })),
    });

    expect(result.submitted).toBe(0);
    expect(result.openPositionSkipped).toBe(1);
    expect(result.results[0]).toEqual(expect.objectContaining({
      action: 'open_position_skipped',
      reasonCode: runtime.SYMBOL_CUSTOM_LIVE_OPEN_POSITION_EXISTS,
      openPositionId: 'pos-open',
      mt5PositionId: '12345',
    }));
    expect(tradeExecutor.executeTrade).not.toHaveBeenCalled();
  });

  test('non-primary live records are ignored before candle fetch and execution', async () => {
    process.env.SYMBOL_CUSTOM_LIVE_ENABLED = 'true';
    process.env.SYMBOL_CUSTOM_LIVE_EXECUTION_ENABLED = 'true';
    const getCandlesFn = jest.fn(async () => ({ entry: [{ close: 2350 }] }));
    const { runtime, engine, tradeExecutor } = loadRuntime({
      symbolCustoms: [{
        _id: 'sc-ema50',
        symbol: 'XAUUSD',
        symbolCustomName: EMA50_LOGIC,
        logicName: EMA50_LOGIC,
        status: 'live_ready',
        liveEnabled: true,
        allowLive: true,
        isPrimaryLive: false,
        parameters: { enabled: true },
      }],
    });

    const result = await runtime.runLiveScan({ getCandlesFn });

    expect(result.ignored).toBe(1);
    expect(result.signals[0]).toEqual(expect.objectContaining({
      status: 'IGNORED',
      reasonCode: runtime.SYMBOL_CUSTOM_LIVE_NOT_PRIMARY,
    }));
    expect(engine.analyzeSymbolCustom).not.toHaveBeenCalled();
    expect(getCandlesFn).not.toHaveBeenCalled();
    expect(tradeExecutor.executeTrade).not.toHaveBeenCalled();
  });

  test('live runtime uses an explicit logic allow-list', async () => {
    process.env.SYMBOL_CUSTOM_LIVE_ENABLED = 'true';
    const { runtime, tradeExecutor } = loadRuntime({
      symbolCustoms: [{
        _id: 'sc-other',
        symbol: 'XAUUSD',
        symbolCustomName: VOLUME_PROFILE_LOGIC,
        logicName: VOLUME_PROFILE_LOGIC,
        status: 'live_ready',
        liveEnabled: true,
        allowLive: true,
        isPrimaryLive: true,
        parameters: { enabled: true },
      }],
    });

    const result = await runtime.runLiveScan({
      getCandlesFn: jest.fn(async () => ({ entry: [{ close: 2350 }] })),
    });

    expect(result.ignored).toBe(1);
    expect(result.signals[0]).toEqual(expect.objectContaining({
      reasonCode: runtime.SYMBOL_CUSTOM_LIVE_LOGIC_NOT_ALLOWED,
    }));
    expect(tradeExecutor.executeTrade).not.toHaveBeenCalled();
  });

  test('live runtime allow-list can be extended from env', async () => {
    process.env.SYMBOL_CUSTOM_LIVE_ENABLED = 'true';
    process.env.SYMBOL_CUSTOM_LIVE_EXECUTION_ENABLED = 'true';
    process.env.SYMBOL_CUSTOM_LIVE_ALLOWED_LOGICS = VOLUME_PROFILE_LOGIC;
    const { runtime, tradeExecutor } = loadRuntime({
      symbolCustoms: [{
        _id: 'sc-volume-profile',
        symbol: 'XAUUSD',
        symbolCustomName: VOLUME_PROFILE_LOGIC,
        logicName: VOLUME_PROFILE_LOGIC,
        status: 'live_ready',
        liveEnabled: true,
        allowLive: true,
        isPrimaryLive: true,
        parameters: { enabled: true },
      }],
    });

    const result = await runtime.runLiveScan({
      getCandlesFn: jest.fn(async () => ({ entry: [{ close: 2350 }] })),
    });

    expect(runtime.getLiveAllowedLogics()).toEqual([VOLUME_PROFILE_LOGIC]);
    expect(result.submitted).toBe(1);
    expect(tradeExecutor.executeTrade).toHaveBeenCalledWith(expect.objectContaining({
      symbolCustomName: VOLUME_PROFILE_LOGIC,
      logicName: VOLUME_PROFILE_LOGIC,
      strategyType: 'SymbolCustom',
    }));
  });

  test('allowed live records require a candle provider', async () => {
    process.env.SYMBOL_CUSTOM_LIVE_ENABLED = 'true';
    const { runtime } = loadRuntime({
      symbolCustoms: [{
        _id: 'sc-ema50',
        symbol: 'XAUUSD',
        symbolCustomName: EMA50_LOGIC,
        logicName: EMA50_LOGIC,
        status: 'live_ready',
        liveEnabled: true,
        allowLive: true,
        isPrimaryLive: true,
        parameters: { enabled: true },
      }],
    });

    await expect(runtime.runLiveScan({})).rejects.toMatchObject({
      statusCode: 400,
      message: runtime.SYMBOL_CUSTOM_CANDLE_PROVIDER_REQUIRED,
      details: [expect.objectContaining({
        symbolCustomId: 'sc-ema50',
        logicName: EMA50_LOGIC,
      })],
    });
  });
});
