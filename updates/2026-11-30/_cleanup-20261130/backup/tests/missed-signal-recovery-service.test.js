const fs = require('fs');
const path = require('path');

const {
  MissedSignalRecoveryService,
  _internals,
} = require('../src/services/missedSignalRecoveryService');
const { getStrategyExecutionConfig } = require('../src/config/strategyExecution');

describe('missedSignalRecoveryService', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    jest.clearAllMocks();
  });

  test('records and notifies recovered entry signals without any execution dependency', async () => {
    process.env.MISSED_SIGNAL_RECOVERY_ENABLED = 'true';
    const runtimeSession = {
      appendHistory: jest.fn(async (record) => record),
      getStartupContext: jest.fn(),
    };
    const notificationHub = {
      enqueueTelegram: jest.fn(async () => ({ queued: 1 })),
    };
    const service = new MissedSignalRecoveryService({
      runtimeSession,
      notificationHub,
      assignmentService: { listActiveAssignments: jest.fn(async () => []) },
      SymbolCustomModel: { findAll: jest.fn(async () => []) },
      replaySnapshotFn: jest.fn(async () => ({
        signals: [{
          source: 'strategy',
          scopes: ['live'],
          symbol: 'NAS100',
          strategy: 'Breakout',
          timeframe: '1h',
          signalTime: '2026-06-23T01:00:00.000Z',
          direction: 'BUY',
          confidence: 0.7,
          reason: 'Historical breakout',
        }],
        blockedCount: 0,
        evaluationCount: 3,
        assignmentCount: 1,
        symbolCustomCount: 0,
        candleScope: 'live',
        brokerOffsetMs: 3 * 60 * 60 * 1000,
      })),
    });
    service.buildRuntimeSnapshot = jest.fn(async () => ({
      runtime: { liveTradingEnabled: true },
      assignments: [],
      symbolCustoms: [],
    }));

    const startupContext = {
      currentSession: { sessionId: 'current' },
      previousSession: {
        sessionId: 'previous',
        snapshot: { runtime: { liveTradingEnabled: true }, assignments: [], symbolCustoms: [] },
      },
      gap: {
        from: '2026-06-23T00:00:00.000Z',
        to: '2026-06-23T02:00:00.000Z',
        durationMs: 2 * 60 * 60 * 1000,
        confidence: 'exact',
      },
      historyPath: 'data/history/missed-signal-history.jsonl',
    };
    const result = await service.runStartupRecovery(startupContext);
    const repeatedResult = await service.runStartupRecovery(startupContext);

    expect(result.status).toBe('COMPLETE');
    expect(result.signals).toHaveLength(1);
    expect(repeatedResult).toBe(result);
    expect(runtimeSession.appendHistory).toHaveBeenCalledTimes(1);
    expect(runtimeSession.appendHistory).toHaveBeenCalledWith(expect.objectContaining({
      recordType: 'MISSED_SIGNAL_SCAN',
      signals: [expect.objectContaining({ symbol: 'NAS100', direction: 'BUY' })],
    }));
    expect(notificationHub.enqueueTelegram).toHaveBeenCalledWith(expect.objectContaining({
      type: 'missed_signal_recovery',
      immediate: true,
      message: expect.stringContaining('NAS100 Breakout 1h BUY'),
    }));
  });

  test('merges live and paper copies of the same strategy assignment', async () => {
    const base = {
      source: 'strategy',
      symbol: 'NAS100',
      strategyType: 'Breakout',
      executionConfig: { timeframe: '1h' },
    };
    const merged = _internals.mergeAssignmentSnapshots([
      { ...base, scopes: ['live'], scopeConfigs: { live: { parameters: { lookback_period: 25 } } } },
      { ...base, scopes: ['paper'], scopeConfigs: { paper: { parameters: { lookback_period: 25 } } } },
    ]);

    expect(merged).toHaveLength(1);
    expect(merged[0].scopes).toEqual(['live', 'paper']);
    expect(merged[0].scopeConfigs).toEqual(expect.objectContaining({
      live: expect.any(Object),
      paper: expect.any(Object),
    }));
  });

  test('infers the observed broker candle offset without changing candle order', () => {
    const now = new Date('2026-06-23T10:05:00.000Z');
    const raw = [
      { time: '2026-06-23T13:00:00.000Z', open: 1, high: 2, low: 0, close: 1.5 },
    ];
    expect(_internals.inferBrokerOffsetMsFromCandles(raw, '1h', now)).toBe(3 * 60 * 60 * 1000);

    const normalized = _internals.normalizeCandles(raw, 3 * 60 * 60 * 1000);
    expect(normalized[0].time).toBe('2026-06-23T10:00:00.000Z');
  });

  test('uses the configured broker timezone instead of guessing when MT5_BROKER_TIMEZONE is set', () => {
    const previousZone = process.env.MT5_BROKER_TIMEZONE;
    const previousHours = process.env.MT5_BROKER_TIME_OFFSET_HOURS;
    delete process.env.MT5_BROKER_TIME_OFFSET_HOURS;
    process.env.MT5_BROKER_TIMEZONE = 'Europe/Athens';
    try {
      // EU/US DST mismatch week: broker is +2 even though a guess against a
      // lagging "now" could pick another whole hour.
      const raw = [{ time: '2026-10-28T15:30:00.000Z', open: 1, high: 2, low: 0, close: 1.5 }];
      const laggingNow = new Date('2026-10-28T12:40:00.000Z');
      expect(_internals.inferBrokerOffsetMsFromCandles(raw, '5m', laggingNow)).toBe(2 * 60 * 60 * 1000);
      const summer = [{ time: '2026-06-23T13:00:00.000Z', open: 1, high: 2, low: 0, close: 1.5 }];
      expect(_internals.inferBrokerOffsetMsFromCandles(summer, '1h', laggingNow)).toBe(3 * 60 * 60 * 1000);
    } finally {
      if (previousZone === undefined) delete process.env.MT5_BROKER_TIMEZONE;
      else process.env.MT5_BROKER_TIMEZONE = previousZone;
      if (previousHours !== undefined) process.env.MT5_BROKER_TIME_OFFSET_HOURS = previousHours;
    }
  });

  test('supports configured custom timeframes during historical replay', () => {
    expect(_internals.getReplayTimeframeDurationMs('30m')).toBe(30 * 60 * 1000);
    expect(_internals.getReplayTimeframeDurationMs('2h')).toBe(2 * 60 * 60 * 1000);
    expect(_internals.getReplayTimeframeDurationMs('invalid')).toBeNull();
  });

  test('recovery module contains no order submission path', () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, '../src/services/missedSignalRecoveryService.js'),
      'utf8'
    );
    expect(source).not.toMatch(/tradeExecutor|executeTrade|placeOrder|preflightOrder/);
    expect(source).not.toMatch(/DecisionAudit/);
  });

  test('replays closed candles and finds a historical breakout entry signal', async () => {
    const startMs = new Date('2026-06-19T03:00:00.000Z').getTime();
    const candles = Array.from({ length: 80 }, (_, index) => {
      const close = index < 69 ? 100 : 100 + ((index - 68) * 0.1);
      return {
        time: new Date(startMs + index * 60 * 60 * 1000).toISOString(),
        open: close - 0.1,
        high: close + 1,
        low: close - 1,
        close,
        tickVolume: 100,
      };
    });
    candles[79] = {
      time: candles[79].time,
      open: 101,
      high: 112,
      low: 100,
      close: 111,
      tickVolume: 500,
    };
    const targetCloseMs = new Date(candles[79].time).getTime() + 60 * 60 * 1000;
    const formingCandle = {
      time: new Date(targetCloseMs).toISOString(),
      open: 111,
      high: 111,
      low: 111,
      close: 111,
      tickVolume: 1,
    };
    const candleService = {
      connecting: false,
      isConnected: jest.fn(() => true),
      connect: jest.fn(async () => true),
      getCandles: jest.fn(async (_symbol, _timeframe, startTime) => (
        startTime ? candles : [...candles.slice(-4), formingCandle]
      )),
    };
    const service = new MissedSignalRecoveryService({
      mt5Module: { getScopedService: jest.fn(() => candleService) },
    });
    const executionConfig = getStrategyExecutionConfig('NAS100', 'Breakout');
    const snapshot = {
      runtime: { paperTradingEnabled: true },
      assignments: [{
        source: 'strategy',
        symbol: 'NAS100',
        strategyType: 'Breakout',
        scopes: ['paper'],
        executionConfig,
        scopeConfigs: {
          paper: {
            parameters: {
              lookback_period: 25,
              body_multiplier: 2,
              rsi_period: 14,
              atr_period: 14,
              slMultiplier: 2,
              tpMultiplier: 3,
              riskPercent: 0.005,
            },
            newsBlackout: { enabled: false },
            executionPolicy: { minExecutionScore: 0 },
          },
        },
      }],
      symbolCustoms: [],
    };
    const errors = [];
    const result = await service._replaySnapshot({
      snapshot,
      gapFromMs: targetCloseMs - 1,
      gapToMs: targetCloseMs,
      errors,
    });

    expect(errors).toEqual([]);
    expect(result.signals).toEqual([
      expect.objectContaining({
        source: 'strategy',
        symbol: 'NAS100',
        strategy: 'Breakout',
        direction: 'BUY',
        signalTime: new Date(targetCloseMs).toISOString(),
      }),
    ]);
    expect(candleService.connect).not.toHaveBeenCalled();
  });
});
