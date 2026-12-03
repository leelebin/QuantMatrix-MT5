const records = [];
function matchesQuery(row, query = {}) {
  const readPath = (value, dottedPath) => dottedPath.split('.').reduce(
    (current, part) => current == null ? undefined : current[part],
    value
  );
  return Object.entries(query).every(([key, value]) => {
    const actual = readPath(row, key);
    if (value && typeof value === 'object' && Array.isArray(value.$in)) {
      return value.$in.includes(actual);
    }
    return actual === value;
  });
}

const mockDb = {
  ensureIndex: jest.fn(async () => undefined),
  findOne: jest.fn(async (query) => records.find((row) => matchesQuery(row, query)) || null),
  insert: jest.fn(async (row) => {
    if (row.claimIdentity && records.some((record) => record.claimIdentity === row.claimIdentity)) {
      const error = new Error(`Unique constraint violated for claimIdentity=${row.claimIdentity}`);
      error.errorType = 'uniqueViolated';
      throw error;
    }
    const stored = { _id: `audit-${records.length + 1}`, ...row };
    records.push(stored);
    return stored;
  }),
  update: jest.fn(async (query, update) => {
    const row = records.find((item) => matchesQuery(item, query));
    if (!row) return 0;
    Object.assign(row, update.$set || {});
    Object.entries(update.$inc || {}).forEach(([key, increment]) => {
      row[key] = Number(row[key] || 0) + Number(increment || 0);
    });
    Object.entries(update.$push || {}).forEach(([key, value]) => {
      if (!Array.isArray(row[key])) row[key] = [];
      row[key].push(value);
    });
    return 1;
  }),
  find: jest.fn(() => ({ sort: jest.fn(() => ({ limit: jest.fn(async () => records) })) })),
};

jest.mock('../src/config/db', () => ({ parityAuditsDb: mockDb }));

const service = require('../src/services/parityAuditService');

describe('parityAuditService', () => {
  beforeEach(() => {
    records.splice(0, records.length);
    jest.clearAllMocks();
  });

  test('records a matching read-only replay and is idempotent', async () => {
    const signal = { scope: 'paper', symbol: 'EURUSD', strategy: 'Breakout', signal: 'BUY', reason: 'breakout', sl: 1, tp: 2, candleTime: '2026-01-01T00:00:00.000Z', parameters: { p: 1 } };
    const first = await service.enqueueRuntimeSignal(signal, { replay: async () => ({ ...signal }) });
    const second = await service.enqueueRuntimeSignal(signal, { replay: async () => { throw new Error('must not replay duplicate'); } });
    expect(first.status).toBe('matched');
    expect(first.comparison.mismatches).toEqual([]);
    expect(second._id).toBe(first._id);
    expect(records).toHaveLength(1);
  });

  test('reports signal, reason, levels, and candle mismatches', () => {
    const comparison = service.compareSignals(
      { signal: 'BUY', reason: 'a', sl: 1, tp: 2, candleTime: '2026-01-01', parameters: { p: 1 } },
      { signal: 'SELL', reason: 'b', sl: 3, tp: 4, candleTime: '2026-01-02', parameters: { p: 2 } }
    );
    expect(comparison.matched).toBe(false);
    expect(comparison.mismatches.map((row) => row.field)).toEqual(expect.arrayContaining(['signal', 'reason', 'sl', 'tp', 'candleTime', 'parametersIdentity']));
  });

  test('reverse audit creates missing-runtime rows only once', async () => {
    const replayed = [{ symbol: 'XAUUSD', strategy: 'Momentum', signal: 'BUY', candleTime: '2026-01-01' }];
    await expect(service.runReverseAudit({ replayedSignals: replayed, runtimeSignals: [] })).resolves.toHaveLength(1);
    await expect(service.runReverseAudit({ replayedSignals: replayed, runtimeSignals: [] })).resolves.toHaveLength(0);
    expect(records[0].status).toBe('missing_runtime_signal');
  });

  test('reads persisted runtime decisions independently and filters by signal candle time', async () => {
    records.push(
      {
        _id: 'in-range',
        auditDirection: 'runtime_to_replay',
        createdAt: '2026-08-04T00:05:00.000Z',
        runtimeSignal: {
          signal: 'BUY',
          symbol: 'US30',
          entryCandleTime: '2026-08-03T18:30:00.000Z',
        },
      },
      {
        _id: 'out-of-range',
        auditDirection: 'runtime_to_replay',
        createdAt: '2026-08-02T20:00:00.000Z',
        runtimeSignal: {
          signal: 'SELL',
          symbol: 'US30',
          entryCandleTime: '2026-08-02T18:30:00.000Z',
        },
      },
      {
        _id: 'reverse-row',
        auditDirection: 'replay_to_runtime',
        replaySignal: {
          signal: 'BUY',
          symbol: 'US30',
          entryCandleTime: '2026-08-03T19:00:00.000Z',
        },
      }
    );

    await expect(service.listPersistedRuntimeSignals({
      start: '2026-08-03T00:00:00.000Z',
      end: '2026-08-04T00:00:00.000Z',
    })).resolves.toEqual([
      expect.objectContaining({ signal: 'BUY', entryCandleTime: '2026-08-03T18:30:00.000Z' }),
    ]);
  });

  test('persists and merges the post-executor runtime disposition receipt', async () => {
    const signal = {
      scope: 'live',
      source: 'symbolCustom',
      symbol: 'US30',
      symbolCustomName: 'US30_PROBABILITY_RANGE_SCALPER_V1',
      signal: 'SELL',
      entryCandleTime: '2026-08-03T18:30:00.000Z',
      parameters: { enabled: true },
      scanId: 'scan-1',
      sourceCandleTime: '2026-08-03T18:30:00.000Z',
      providerAsOf: '2026-08-03T18:35:00.000Z',
      executionCodeIdentity: 'execution-code-v3',
    };

    await service.recordRuntimeExecutionReceipt(signal, {
      success: true,
      action: 'live_submitted',
      execution: { success: true, trade: { _id: 'pos-1' } },
    });

    expect(records[0]).toEqual(expect.objectContaining({
      auditDirection: 'runtime_execution_receipt',
      runtimeSignal: expect.objectContaining({
        scanId: 'scan-1',
        executionDisposition: 'submitted',
        executionAction: 'live_submitted',
      }),
    }));
    await expect(service.listPersistedRuntimeSignals({
      start: '2026-08-03T00:00:00.000Z',
      end: '2026-08-04T00:00:00.000Z',
    })).resolves.toEqual([
      expect.objectContaining({
        signal: 'SELL',
        executionDisposition: 'submitted',
        executionAction: 'live_submitted',
      }),
    ]);
  });

  test('retains duplicate observations without overwriting the original submitted disposition', async () => {
    const signal = {
      scope: 'live', source: 'symbolCustom', symbol: 'US30',
      symbolCustomName: 'US30_PROBABILITY_RANGE_SCALPER_V1', signal: 'BUY',
      entryCandleTime: '2026-08-03T18:30:00.000Z', parameters: { enabled: true },
      executionCodeIdentity: 'execution-code-v3',
    };
    await service.recordRuntimeExecutionReceipt(signal, {
      success: true,
      action: 'live_submitted',
      executionClaimIdentity: 'claim-a',
      executionClaimAttemptId: 'attempt-a',
      executionClaimState: 'submitted',
    });
    await service.recordRuntimeExecutionReceipt(signal, {
      success: true,
      action: 'duplicate_skipped',
      reasonCode: 'SYMBOL_CUSTOM_LIVE_DUPLICATE_SIGNAL',
      executionClaimIdentity: 'claim-a',
      executionClaimAttemptId: 'attempt-b',
      executionClaimState: 'submitted',
    });

    expect(records).toHaveLength(1);
    expect(records[0].runtimeSignal).toEqual(expect.objectContaining({
      executionDisposition: 'submitted',
      executionAction: 'live_submitted',
    }));
    expect(records[0].runtimeExecutionAttempts).toEqual([
      expect.objectContaining({ observedAction: 'live_submitted' }),
      expect.objectContaining({
        observedAction: 'duplicate_skipped',
        observedReasonCode: 'SYMBOL_CUSTOM_LIVE_DUPLICATE_SIGNAL',
      }),
    ]);
  });

  test('keeps an ambiguous order-send outcome unknown until exact broker recovery proves submission', async () => {
    const signal = {
      scope: 'live', source: 'symbolCustom', symbol: 'US30',
      symbolCustomName: 'US30_PROBABILITY_RANGE_SCALPER_V1', signal: 'SELL',
      entryCandleTime: '2026-08-03T18:30:00.000Z', parameters: { enabled: true },
      executionCodeIdentity: 'execution-code-v3',
    };
    await service.recordRuntimeExecutionReceipt(signal, {
      success: false,
      action: 'live_execution_uncertain',
      reasonCode: 'ORDER_SEND_OUTCOME_UNCERTAIN',
      executionClaimIdentity: 'claim-ambiguous',
      executionClaimState: 'uncertain',
      executionIntentToken: 'qmx-ambiguous',
      outcomeCertainty: 'AMBIGUOUS',
    });

    expect(records[0].runtimeSignal).toEqual(expect.objectContaining({
      executionDisposition: 'unknown',
      executionReasonCode: 'ORDER_SEND_OUTCOME_UNCERTAIN',
      executionOutcomeCertainty: 'AMBIGUOUS',
    }));
    const [unknownFinding] = await service.runReverseAudit({
      replayedSignals: [{ ...signal, executionDisposition: 'accepted' }],
      runtimeSignals: [records[0].runtimeSignal],
    });
    expect(unknownFinding).toEqual(expect.objectContaining({
      status: 'execution_receipt_missing',
      reasonCode: 'ORDER_SEND_OUTCOME_UNCERTAIN',
    }));

    records.splice(records.findIndex((row) => row.auditDirection === 'replay_to_runtime'), 1);
    records.push({
      _id: 'claim-ambiguous-record',
      claimIdentity: 'claim-ambiguous',
      auditDirection: 'live_execution_claim',
      claimState: 'uncertain',
      activeAttemptId: 'attempt-ambiguous',
      executionIntentToken: 'qmx-ambiguous',
    });
    const recovered = await service.recoverLiveExecutionClaimSubmission({
      claimIdentity: 'claim-ambiguous',
      claimRecordId: 'claim-ambiguous-record',
      attemptId: 'attempt-ambiguous',
      executionIntentToken: 'qmx-ambiguous',
      brokerReceipt: { positionId: '315049605', entryDealId: '9001' },
    });
    expect(recovered.claim).toEqual(expect.objectContaining({
      claimState: 'submitted',
      outcomeCertainty: 'BROKER_ACCEPTED',
    }));
    expect(records[0].runtimeSignal).toEqual(expect.objectContaining({
      executionDisposition: 'submitted',
      executionAction: 'live_submitted',
      executionReasonCode: null,
      executionOutcomeCertainty: 'BROKER_ACCEPTED',
    }));
    await expect(service.runReverseAudit({
      replayedSignals: [{ ...signal, executionDisposition: 'accepted' }],
      runtimeSignals: [records[0].runtimeSignal],
    })).resolves.toEqual([]);
  });

  test('creates a submitted runtime receipt when broker recovery follows a crash before receipt persistence', async () => {
    const signal = {
      scope: 'live', source: 'symbolCustom', symbol: 'US30',
      symbolCustomName: 'US30_PROBABILITY_RANGE_SCALPER_V1', signal: 'BUY',
      entryCandleTime: '2026-08-10T17:20:00.000Z', parameters: { enabled: true },
      executionCodeIdentity: 'execution-code-v3',
    };
    records.push({
      _id: 'claim-crash-record',
      claimIdentity: 'claim-crash',
      auditDirection: 'live_execution_claim',
      claimState: 'uncertain',
      activeAttemptId: 'attempt-crash',
      executionIntentToken: 'qmx-crash',
    });

    const recovered = await service.recoverLiveExecutionClaimSubmission({
      claimIdentity: 'claim-crash',
      claimRecordId: 'claim-crash-record',
      attemptId: 'attempt-crash',
      executionIntentToken: 'qmx-crash',
      runtimeSignal: signal,
      brokerReceipt: { positionId: '315049605', entryDealId: '9001' },
    });

    expect(recovered.runtimeReceipt).toEqual(expect.objectContaining({
      auditDirection: 'runtime_execution_receipt',
      runtimeSignal: expect.objectContaining({
        signal: 'BUY',
        executionDisposition: 'submitted',
        executionClaimIdentity: 'claim-crash',
        executionOutcomeCertainty: 'BROKER_ACCEPTED',
      }),
    }));
    expect(records.filter((row) => row.auditDirection === 'runtime_execution_receipt')).toHaveLength(1);

    await expect(service.recoverLiveExecutionClaimSubmission({
      claimIdentity: 'claim-crash',
      claimRecordId: 'claim-crash-record',
      attemptId: 'attempt-crash',
      executionIntentToken: 'qmx-crash',
      runtimeSignal: signal,
      brokerReceipt: { positionId: '315049605', entryDealId: '9001' },
    })).resolves.toEqual(expect.objectContaining({
      runtimeReceipt: expect.objectContaining({
        runtimeSignal: expect.objectContaining({ executionDisposition: 'submitted' }),
      }),
    }));
    expect(records.filter((row) => row.auditDirection === 'runtime_execution_receipt')).toHaveLength(1);
  });

  test('reverse audit distinguishes an observed signal that was never submitted', async () => {
    const replaySignal = {
      scope: 'live',
      source: 'symbolCustom',
      symbol: 'US30',
      strategy: 'US30_PROBABILITY_RANGE_SCALPER_V1',
      signal: 'BUY',
      entryCandleTime: '2026-08-03T18:30:00.000Z',
      parameters: { enabled: true },
      executionDisposition: 'accepted',
    };
    const runtimeSignal = {
      ...replaySignal,
      executionDisposition: 'not_submitted',
      executionAction: 'live_execution_rejected',
      executionReasonCode: 'RISK_BLOCKED',
    };

    const created = await service.runReverseAudit({
      replayedSignals: [replaySignal],
      runtimeSignals: [runtimeSignal],
    });

    expect(created).toHaveLength(1);
    expect(created[0]).toEqual(expect.objectContaining({
      status: 'execution_not_submitted',
      reasonCode: 'RISK_BLOCKED',
      runtimeSignal,
      replaySignal,
    }));
  });

  test('old pre-executor runtime signals remain unknown and fail reverse audit closed', async () => {
    const signal = {
      scope: 'live',
      source: 'symbolCustom',
      symbol: 'US30',
      strategy: 'US30_PROBABILITY_RANGE_SCALPER_V1',
      signal: 'SELL',
      entryCandleTime: '2026-08-03T18:30:00.000Z',
      parameters: { enabled: true },
    };
    records.push({
      _id: 'legacy-runtime-decision',
      identity: service.buildIdentity(signal),
      auditDirection: 'runtime_to_replay',
      createdAt: '2026-08-03T18:35:05.000Z',
      runtimeSignal: signal,
    });

    const persisted = await service.listPersistedRuntimeSignals({
      start: '2026-08-03T00:00:00.000Z',
      end: '2026-08-04T00:00:00.000Z',
    });
    expect(persisted[0]).toEqual(expect.objectContaining({
      executionDisposition: 'unknown',
      executionReasonCode: 'RUNTIME_EXECUTION_RECEIPT_MISSING',
    }));

    const [finding] = await service.runReverseAudit({
      replayedSignals: [{ ...signal, executionDisposition: 'accepted' }],
      runtimeSignals: persisted,
    });
    expect(finding).toEqual(expect.objectContaining({
      status: 'execution_receipt_missing',
      reasonCode: 'RUNTIME_EXECUTION_RECEIPT_MISSING',
    }));
  });

  test('reverse audit reports a submitted runtime signal absent from final-candle replay once', async () => {
    const runtimeSignal = {
      scope: 'live', source: 'symbolCustom', symbol: 'US30',
      strategy: 'US30_PROBABILITY_RANGE_SCALPER_V1', signal: 'BUY',
      entryCandleTime: '2026-08-03T17:45:00.000Z', parameters: { enabled: true },
      executionDisposition: 'submitted',
    };
    const first = await service.runReverseAudit({ replayedSignals: [], runtimeSignals: [runtimeSignal] });
    const second = await service.runReverseAudit({ replayedSignals: [], runtimeSignals: [runtimeSignal] });
    expect(first).toEqual([
      expect.objectContaining({
        status: 'runtime_signal_not_replayed',
        reasonCode: 'RUNTIME_SIGNAL_NOT_REPLAYED',
        severity: 'critical',
        runtimeSignal,
        replaySignal: null,
      }),
    ]);
    expect(second).toEqual([]);
  });

  test('reverse audit reports a runtime submission rejected by final-candle replay', async () => {
    const base = {
      scope: 'live', source: 'symbolCustom', symbol: 'US30',
      strategy: 'US30_PROBABILITY_RANGE_SCALPER_V1', signal: 'SELL',
      entryCandleTime: '2026-08-03T19:45:00.000Z', parameters: { enabled: true },
    };
    const [finding] = await service.runReverseAudit({
      replayedSignals: [{
        ...base,
        executionDisposition: 'rejected',
        executionReasonCode: 'COOLDOWN_AFTER_ANY_EXIT',
      }],
      runtimeSignals: [{ ...base, executionDisposition: 'submitted' }],
    });
    expect(finding).toEqual(expect.objectContaining({
      status: 'unexpected_runtime_submission',
      reasonCode: 'COOLDOWN_AFTER_ANY_EXIT',
      severity: 'critical',
    }));
  });

  test('reverse audit refuses to compare receipts from different execution-code identities', async () => {
    const base = {
      scope: 'live', source: 'symbolCustom', symbol: 'US30',
      strategy: 'US30_PROBABILITY_RANGE_SCALPER_V1', signal: 'BUY',
      entryCandleTime: '2026-08-03T18:30:00.000Z', parameters: { enabled: true },
      executionDisposition: 'submitted',
    };
    const [finding] = await service.runReverseAudit({
      replayedSignals: [{ ...base, executionDisposition: 'accepted', executionCodeIdentity: 'code-new' }],
      runtimeSignals: [{ ...base, executionCodeIdentity: 'code-old' }],
    });
    expect(finding).toEqual(expect.objectContaining({
      status: 'execution_code_identity_mismatch',
      reasonCode: 'EXECUTION_CODE_IDENTITY_MISMATCH',
      severity: 'critical',
    }));
  });

  test('reverse audit compares the final accepted/submitted signal contract including rule bucket', async () => {
    const base = {
      scope: 'live', source: 'symbolCustom', symbol: 'US30',
      strategy: 'US30_PROBABILITY_RANGE_SCALPER_V1', signal: 'SELL',
      entryCandleTime: '2026-08-03T18:30:00.000Z', parameters: { enabled: true },
      executionCodeIdentity: 'same-code',
    };
    const [finding] = await service.runReverseAudit({
      replayedSignals: [{
        ...base,
        reason: 'rule-b',
        sl: 44160,
        tp: 44090,
        metadata: { targetBucketRule: 'SELL|12|1|1|1' },
        executionDisposition: 'accepted',
      }],
      runtimeSignals: [{
        ...base,
        reason: 'rule-a',
        sl: 44155,
        tp: 44090,
        metadata: { targetBucketRule: 'SELL|11|1|1|1' },
        executionDisposition: 'submitted',
      }],
    });
    expect(finding).toEqual(expect.objectContaining({
      status: 'final_signal_mismatch',
      reasonCode: 'FINAL_SIGNAL_CONTRACT_MISMATCH',
      severity: 'critical',
      comparison: expect.objectContaining({
        matched: false,
        mismatches: expect.arrayContaining([
          expect.objectContaining({ field: 'reason' }),
          expect.objectContaining({ field: 'sl' }),
          expect.objectContaining({ field: 'targetBucketRule' }),
        ]),
      }),
    }));
  });

  test('atomically grants one durable live execution claim and records the blocked concurrent attempt', async () => {
    const signal = {
      source: 'symbolCustom',
      symbol: 'US30',
      symbolCustomId: 'us30-v1',
      symbolCustomName: 'US30_PROBABILITY_RANGE_SCALPER_V1',
      logicName: 'US30_PROBABILITY_RANGE_SCALPER_V1',
      signal: 'BUY',
      sourceCandleTime: '2026-08-03T18:30:00.000Z',
      scanId: 'scan-a',
    };

    const [first, second] = await Promise.all([
      service.acquireLiveExecutionClaim(signal, { attemptId: 'attempt-a' }),
      service.acquireLiveExecutionClaim({ ...signal, scanId: 'scan-b' }, { attemptId: 'attempt-b' }),
    ]);

    expect([first.acquired, second.acquired].sort()).toEqual([false, true]);
    const acquired = first.acquired ? first : second;
    const blocked = first.acquired ? second : first;
    expect(blocked).toEqual(expect.objectContaining({
      acquired: false,
      duplicate: false,
      uncertain: true,
      claimIdentity: acquired.claimIdentity,
      reasonCode: 'SYMBOL_CUSTOM_LIVE_EXECUTION_CLAIM_UNCERTAIN',
    }));
    expect(mockDb.ensureIndex).toHaveBeenCalledWith({
      fieldName: 'claimIdentity',
      unique: true,
      sparse: true,
    });
    expect(records).toHaveLength(1);
    expect(records[0]).toEqual(expect.objectContaining({
      claimState: service.LIVE_EXECUTION_CLAIM_STATES.CLAIMED,
      attemptCount: 1,
      duplicateObservations: 1,
      claimEvents: expect.arrayContaining([
        expect.objectContaining({ type: 'claimed' }),
        expect.objectContaining({ type: 'duplicate_blocked' }),
      ]),
    }));
  });

  test('released pre-send rejection can retry, while a submitted candle is permanently blocked', async () => {
    const signal = {
      source: 'symbolCustom',
      symbol: 'US30',
      symbolCustomId: 'us30-v1',
      logicName: 'US30_PROBABILITY_RANGE_SCALPER_V1',
      signal: 'SELL',
      sourceCandleTime: '2026-08-03T18:30:00.000Z',
    };
    const first = await service.acquireLiveExecutionClaim(signal, { attemptId: 'attempt-1' });
    await service.finalizeLiveExecutionClaim(first, {
      claimState: service.LIVE_EXECUTION_CLAIM_STATES.RELEASED,
      disposition: 'not_submitted',
      action: 'live_execution_rejected',
      reasonCode: 'RISK_BLOCKED',
    });

    const retry = await service.acquireLiveExecutionClaim(signal, { attemptId: 'attempt-2' });
    expect(retry).toEqual(expect.objectContaining({ acquired: true, attemptCount: 2 }));
    await service.finalizeLiveExecutionClaim(retry, {
      claimState: service.LIVE_EXECUTION_CLAIM_STATES.SUBMITTED,
      disposition: 'submitted',
      action: 'live_submitted',
      executionIntentToken: 'qmx-intent-1',
    });

    const duplicate = await service.acquireLiveExecutionClaim(
      { ...signal, signal: 'BUY' },
      { attemptId: 'attempt-3' }
    );
    expect(duplicate).toEqual(expect.objectContaining({
      acquired: false,
      duplicate: true,
      uncertain: false,
      claimState: service.LIVE_EXECUTION_CLAIM_STATES.SUBMITTED,
    }));
    expect(records[0]).toEqual(expect.objectContaining({
      claimState: service.LIVE_EXECUTION_CLAIM_STATES.SUBMITTED,
      attemptCount: 2,
      duplicateObservations: 1,
    }));
  });

  test('an unfinished claim survives as uncertain and fails closed after a simulated restart', async () => {
    const signal = {
      source: 'symbolCustom',
      symbol: 'US30',
      strategy: 'US30_PROBABILITY_RANGE_SCALPER_V1',
      logicName: 'US30_PROBABILITY_RANGE_SCALPER_V1',
      signal: 'BUY',
      sourceCandleTime: '2026-08-03T19:45:00.000Z',
    };
    const crashedAttempt = await service.acquireLiveExecutionClaim(signal, { attemptId: 'attempt-before-crash' });
    expect(crashedAttempt.acquired).toBe(true);

    const restartedAttempt = await service.acquireLiveExecutionClaim(signal, { attemptId: 'attempt-after-restart' });
    expect(restartedAttempt).toEqual(expect.objectContaining({
      acquired: false,
      duplicate: false,
      uncertain: true,
      claimState: service.LIVE_EXECUTION_CLAIM_STATES.CLAIMED,
      activeAttemptId: 'attempt-before-crash',
    }));
  });

  test('service source never imports a trading executor', () => {
    const loaded = Object.keys(require.cache).filter((name) => /tradeExecutor/i.test(name));
    expect(loaded).toEqual([]);
  });
});
