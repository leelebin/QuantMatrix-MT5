const { ParityAuditSchedulerService, previousUtcDay } = require('../src/services/parityAuditSchedulerService');

describe('parityAuditSchedulerService', () => {
  test('computes a closed previous UTC day range', () => {
    expect(previousUtcDay(new Date('2026-07-17T08:00:00.000Z'))).toEqual({
      start: '2026-07-16T00:00:00.000Z',
      end: '2026-07-17T00:00:00.000Z',
    });
  });

  test('fails closed when production historical replay provider is not wired', async () => {
    const scheduler = new ParityAuditSchedulerService();
    const status = scheduler.configureProductionProviders();

    expect(status).toEqual(expect.objectContaining({
      productionConfigured: true,
      providersReady: false,
      missingProviders: ['historical_replay'],
    }));
    await expect(scheduler.run()).resolves.toEqual(expect.objectContaining({
      status: 'blocked',
      reason: 'historical_replay_provider_unavailable',
    }));
  });

  test('production wiring uses persisted runtime decisions and an injected historical replay provider', async () => {
    const listPersistedRuntimeSignals = jest.fn(async () => [{ signal: 'BUY' }]);
    const historicalReplayProvider = jest.fn(async () => [{ signal: 'BUY' }]);
    const runReverseAudit = jest.fn(async () => []);
    const enqueue = jest.fn(async (_meta, execute) => execute({ workerCount: 1 }));
    const scheduler = new ParityAuditSchedulerService({
      auditService: { listPersistedRuntimeSignals, runReverseAudit },
      taskQueue: { enqueue },
    });
    scheduler.configureProductionProviders({ historicalReplayProvider });
    const range = { start: '2026-08-03T00:00:00.000Z', end: '2026-08-04T00:00:00.000Z' };

    await expect(scheduler.run({ range })).resolves.toEqual(expect.objectContaining({
      status: 'completed',
      replayedSignals: 1,
      runtimeSignals: 1,
    }));
    expect(listPersistedRuntimeSignals).toHaveBeenCalledWith(range);
    expect(historicalReplayProvider).toHaveBeenCalledWith(range);
  });

  test('server configures production providers before starting the scheduler', () => {
    const source = require('fs').readFileSync(require.resolve('../src/server'), 'utf8');
    const configureIndex = source.indexOf('parityAuditSchedulerService.configureProductionProviders');
    const startIndex = source.indexOf('parityAuditSchedulerService.start');
    expect(configureIndex).toBeGreaterThan(-1);
    expect(startIndex).toBeGreaterThan(configureIndex);
    expect(source).toContain('historicalReplayProvider: parityHistoricalReplayProviderService.replayRange');
  });

  test('queues a read-only reverse audit and reports missing runtime signals', async () => {
    const runReverseAudit = jest.fn(async () => [
      { _id: 'missing-1', status: 'missing_runtime_signal' },
      { _id: 'code-1', status: 'execution_code_identity_mismatch' },
      { _id: 'signal-1', status: 'final_signal_mismatch' },
    ]);
    const enqueue = jest.fn(async (meta, execute) => execute({ workerCount: 1 }));
    const scheduler = new ParityAuditSchedulerService({
      auditService: { runReverseAudit },
      taskQueue: { enqueue },
    });
    scheduler.setProviders({
      replayProvider: async () => [{ signal: 'BUY' }, { signal: 'SELL' }],
      runtimeProvider: async () => [{ signal: 'BUY' }],
    });

    const result = await scheduler.run({
      range: { start: '2026-07-16T00:00:00.000Z', end: '2026-07-17T00:00:00.000Z' },
    });

    expect(enqueue).toHaveBeenCalledWith(expect.objectContaining({ type: 'daily_audit' }), expect.any(Function));
    expect(runReverseAudit).toHaveBeenCalledWith(expect.objectContaining({ source: 'daily_reverse' }));
    expect(result).toEqual(expect.objectContaining({
      status: 'completed',
      replayedSignals: 2,
      runtimeSignals: 1,
      findings: 3,
      missingRuntimeSignals: 1,
      executionCodeIdentityMismatches: 1,
      finalSignalMismatches: 1,
    }));
  });

  test('source does not reference a trading executor', () => {
    const source = require('fs').readFileSync(require.resolve('../src/services/parityAuditSchedulerService'), 'utf8');
    expect(source).not.toMatch(/tradeExecutor/i);
  });
});
