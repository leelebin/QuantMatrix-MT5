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

});
