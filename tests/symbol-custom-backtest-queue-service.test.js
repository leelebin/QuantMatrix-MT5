const {
  SymbolCustomBacktestQueueService,
  SELECTED_PRIORITY,
  BULK_PRIORITY,
} = require('../src/services/symbolCustomBacktestQueueService');

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function waitFor(predicate, timeoutMs = 2000) {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error('Timed out waiting for queue state');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

class FakeJobModel {
  constructor(seed = []) {
    this.jobs = seed.map(clone);
    this.sequence = this.jobs.length;
  }

  async create(payload) {
    const now = new Date(Date.UTC(2026, 0, 1, 0, 0, this.sequence++)).toISOString();
    const job = { ...clone(payload), _id: `job-${this.sequence}`, createdAt: now, updatedAt: now };
    this.jobs.push(job);
    return clone(job);
  }

  async findById(id) {
    return clone(this.jobs.find((job) => job._id === id) || null);
  }

  async findActiveByDedupeKey(key) {
    return clone(this.jobs.find((job) => job.activeDedupeKey === key && ['queued', 'running', 'cancelling'].includes(job.status)) || null);
  }

  async findRecoverable() {
    return clone(this.jobs.filter((job) => ['queued', 'running', 'cancelling'].includes(job.status)));
  }

  async findNextQueued() {
    const rows = this.jobs.filter((job) => job.status === 'queued').sort((left, right) => (
      (right.priority - left.priority)
      || String(left.createdAt).localeCompare(String(right.createdAt))
      || String(left._id).localeCompare(String(right._id))
    ));
    return clone(rows[0] || null);
  }

  async findQueued(limit = 200) {
    const rows = this.jobs.filter((job) => job.status === 'queued').sort((left, right) => (
      (right.priority - left.priority) || String(left.createdAt).localeCompare(String(right.createdAt))
    ));
    return clone(rows.slice(0, limit));
  }

  async findRecent(limit = 50) {
    return clone(this.jobs.filter((job) => ['completed', 'failed', 'cancelled'].includes(job.status)).slice(-limit).reverse());
  }

  async findByGroupId(groupId) {
    return clone(this.jobs.filter((job) => job.groupId === groupId));
  }

  async update(id, fields) {
    const index = this.jobs.findIndex((job) => job._id === id);
    if (index < 0) return null;
    this.jobs[index] = { ...this.jobs[index], ...clone(fields), updatedAt: new Date().toISOString() };
    if (['completed', 'failed', 'cancelled'].includes(fields.status)) delete this.jobs[index].activeDedupeKey;
    return clone(this.jobs[index]);
  }

  async transition(id, fromStatuses, fields) {
    const allowed = Array.isArray(fromStatuses) ? fromStatuses : [fromStatuses];
    const current = this.jobs.find((job) => job._id === id);
    if (!current || !allowed.includes(current.status)) return null;
    return this.update(id, fields);
  }

  toPublic(job, queuePosition = null) {
    return job ? {
      jobId: job._id,
      groupId: job.groupId,
      scope: job.scope,
      status: job.status,
      priority: job.priority,
      queuePosition,
      symbolCustomId: job.symbolCustomId,
      symbol: job.symbol,
      symbolCustomName: job.symbolCustomName,
      logicName: job.logicName,
      progress: clone(job.progress || {}),
      resultBacktestId: job.resultBacktestId || null,
      error: job.error || null,
      cancelReason: job.cancelReason || null,
      cancelRequestedAt: job.cancelRequestedAt || null,
      cancelledAt: job.cancelledAt || null,
      createdAt: job.createdAt,
      startedAt: job.startedAt || null,
      completedAt: job.completedAt || null,
    } : null;
  }
}

function eligibleService() {
  const getEligibility = (record = {}) => ({
    eligible: Boolean(record._id) && record.status !== 'disabled' && record.logicName !== 'PLACEHOLDER_SYMBOL_CUSTOM',
    reason: record.status === 'disabled' ? 'disabled' : null,
    logicName: record.logicName,
  });
  return {
    getEligibility,
    resolveLogicName: (record) => record.logicName,
    sortEligibleRecords: (records) => records.filter((record) => getEligibility(record).eligible).slice().sort((left, right) => (
      String(left.symbol).localeCompare(String(right.symbol))
      || String(left.symbolCustomName).localeCompare(String(right.symbolCustomName))
    )),
  };
}

function createHarness(options = {}) {
  const records = options.records || [];
  const jobModel = options.jobModel || new FakeJobModel();
  const events = [];
  const service = new SymbolCustomBacktestQueueService({
    jobModel,
    symbolCustomModel: {
      findAll: jest.fn(async () => clone(records)),
      findBySymbol: jest.fn(async (symbol) => clone(records.filter((record) => record.symbol === symbol))),
      findById: jest.fn(async (id) => clone((options.selectedRecords || records).find((record) => record._id === id) || null)),
    },
    backtestModel: options.backtestModel || { findByQueueJobId: jest.fn(async () => null) },
    backtestService: options.backtestService || { runSymbolCustomBacktest: jest.fn(async ({ queueJobId }) => ({ _id: `result-${queueJobId}`, status: 'completed' })) },
    progressService: {
      getRun: jest.fn(() => null),
      updateRun: jest.fn(),
      cancelRun: jest.fn(),
    },
    researchQueue: options.researchQueue || { enqueue: jest.fn(async (_meta, execute) => execute()) },
    eligibilityService: eligibleService(),
    publishEvent: (type, data) => events.push({ type, data }),
  });
  service.started = true;
  return { service, jobModel, events };
}

const request = {
  startDate: '2026-01-01',
  endDate: '2026-02-01',
  initialBalance: 500,
  costModel: { spread: 0, commissionPerTrade: 0, slippage: 0 },
};

describe('SymbolCustomBacktestQueueService', () => {
  test('all scope freezes only eligible records in stable symbol/name order', async () => {
    const records = [
      { _id: 'b', symbol: 'US30', symbolCustomName: 'B', logicName: 'B', status: 'draft', parameters: { enabled: false } },
      { _id: 'disabled', symbol: 'EURUSD', symbolCustomName: 'Disabled', logicName: 'D', status: 'disabled' },
      { _id: 'a', symbol: 'NAS100', symbolCustomName: 'A', logicName: 'A', status: 'rejected', parameters: {} },
    ];
    const { service, jobModel } = createHarness({ records });
    service.stopped = true;

    const result = await service.enqueue({ ...request, scope: 'all' });

    expect(result.acceptedCount).toBe(2);
    expect(jobModel.jobs.map((job) => job.symbolCustomId)).toEqual(['a', 'b']);
    expect(jobModel.jobs.every((job) => job.priority === BULK_PRIORITY)).toBe(true);
    expect(jobModel.jobs[1].request.parameters).toEqual({ enabled: true, backtestEnabledOverride: true });
    records[0].parameters.enabled = true;
    expect(jobModel.jobs[1].request.symbolCustomSnapshot.parameters.enabled).toBe(false);
  });

  test('deduplicates queued/running jobs but allows the same request after completion', async () => {
    const record = { _id: 'a', symbol: 'US30', symbolCustomName: 'A', logicName: 'A', status: 'draft', parameters: {} };
    const { service, jobModel } = createHarness({ records: [record] });
    service.stopped = true;

    const first = await service.enqueue({ ...request, scope: 'selected', symbolCustomId: 'a' });
    const duplicate = await service.enqueue({ ...request, scope: 'selected', symbolCustomId: 'a' });
    await jobModel.update(first.jobs[0].jobId, { status: 'completed', completedAt: new Date().toISOString() });
    const rerun = await service.enqueue({ ...request, scope: 'selected', symbolCustomId: 'a' });

    expect(first.acceptedCount).toBe(1);
    expect(duplicate).toEqual(expect.objectContaining({ acceptedCount: 0, duplicateCount: 1 }));
    expect(rerun.acceptedCount).toBe(1);
  });

  test('runs one job at a time and selected work jumps ahead of remaining bulk work', async () => {
    const firstGate = deferred();
    const starts = [];
    let active = 0;
    let peakActive = 0;
    const backtestService = {
      runSymbolCustomBacktest: jest.fn(async ({ queueJobId, symbolCustomSnapshot }) => {
        starts.push(symbolCustomSnapshot._id);
        active += 1;
        peakActive = Math.max(peakActive, active);
        if (starts.length === 1) await firstGate.promise;
        active -= 1;
        return { _id: `result-${queueJobId}`, status: 'completed' };
      }),
    };
    const bulkRecords = [
      { _id: 'a', symbol: 'NAS100', symbolCustomName: 'A', logicName: 'A', status: 'draft' },
      { _id: 'b', symbol: 'US30', symbolCustomName: 'B', logicName: 'B', status: 'draft' },
    ];
    const selected = { _id: 'c', symbol: 'XAUUSD', symbolCustomName: 'C', logicName: 'C', status: 'draft' };
    const { service, jobModel, events } = createHarness({ records: bulkRecords, selectedRecords: [...bulkRecords, selected], backtestService });

    const bulk = await service.enqueue({ ...request, scope: 'all' });
    await waitFor(() => starts.length === 1);
    const foreground = await service.enqueue({ ...request, scope: 'selected', symbolCustomId: 'c' });
    expect(foreground.jobs[0].priority).toBe(SELECTED_PRIORITY);
    firstGate.resolve();
    await waitFor(() => jobModel.jobs.filter((job) => job.status === 'completed').length === 3);

    expect(bulk.acceptedCount).toBe(2);
    expect(starts).toEqual(['a', 'c', 'b']);
    expect(peakActive).toBe(1);
    expect(events.filter((event) => event.type === 'symbol_custom_backtest_started')).toHaveLength(3);
    expect(events.filter((event) => event.type === 'symbol_custom_backtest_completed')).toHaveLength(3);
  });

  test('rechecks priority when a bulk job waited in the shared research queue', async () => {
    const sharedTasks = [];
    const sharedMetas = [];
    const researchQueue = {
      enqueue: jest.fn((meta, execute) => new Promise((resolve, reject) => {
        sharedMetas.push(meta);
        sharedTasks.push(async () => {
          try {
            resolve(await execute());
          } catch (error) {
            reject(error);
          }
        });
      })),
    };
    const starts = [];
    const bulk = { _id: 'a', symbol: 'US30', symbolCustomName: 'A', logicName: 'A', status: 'draft' };
    const selected = { _id: 'c', symbol: 'XAUUSD', symbolCustomName: 'C', logicName: 'C', status: 'draft' };
    const backtestService = {
      runSymbolCustomBacktest: jest.fn(async ({ queueJobId, symbolCustomSnapshot }) => {
        starts.push(symbolCustomSnapshot._id);
        return { _id: `result-${queueJobId}`, status: 'completed' };
      }),
    };
    const { service, jobModel } = createHarness({
      records: [bulk],
      selectedRecords: [bulk, selected],
      backtestService,
      researchQueue,
    });

    await service.enqueue({ ...request, scope: 'all' });
    await waitFor(() => sharedTasks.length === 1);
    await service.enqueue({ ...request, scope: 'selected', symbolCustomId: 'c' });

    await sharedTasks.shift()();
    await waitFor(() => sharedTasks.length === 1);
    await sharedTasks.shift()();
    await waitFor(() => sharedTasks.length === 1);
    await sharedTasks.shift()();
    await waitFor(() => jobModel.jobs.every((job) => job.status === 'completed'));

    expect(starts).toEqual(['c', 'a']);
    expect(sharedMetas.map((meta) => meta.priority)).toEqual([
      BULK_PRIORITY,
      SELECTED_PRIORITY,
      BULK_PRIORITY,
    ]);
  });

  test('a failed bulk item does not stop later jobs', async () => {
    const starts = [];
    const backtestService = {
      runSymbolCustomBacktest: jest.fn(async ({ queueJobId, symbolCustomSnapshot }) => {
        starts.push(symbolCustomSnapshot._id);
        if (symbolCustomSnapshot._id === 'a') throw new Error('synthetic failure');
        return { _id: `result-${queueJobId}`, status: 'completed' };
      }),
    };
    const records = [
      { _id: 'a', symbol: 'NAS100', symbolCustomName: 'A', logicName: 'A', status: 'draft' },
      { _id: 'b', symbol: 'US30', symbolCustomName: 'B', logicName: 'B', status: 'draft' },
    ];
    const { service, jobModel } = createHarness({ records, backtestService });

    await service.enqueue({ ...request, scope: 'all' });
    await waitFor(() => jobModel.jobs.every((job) => ['completed', 'failed'].includes(job.status)));

    expect(starts).toEqual(['a', 'b']);
    expect(jobModel.jobs.map((job) => job.status)).toEqual(['failed', 'completed']);
  });

  test('cancels queued work immediately and releases its dedupe identity', async () => {
    const record = { _id: 'a', symbol: 'US30', symbolCustomName: 'A', logicName: 'A', status: 'draft' };
    const { service, jobModel, events } = createHarness({ records: [record] });
    service.stopped = true;
    const queued = await service.enqueue({ ...request, scope: 'selected', symbolCustomId: 'a' });

    const cancelled = await service.cancelJob(queued.jobs[0].jobId, {
      reason: 'wrong date range',
      requestedBy: 'test-user',
    });
    const rerun = await service.enqueue({ ...request, scope: 'selected', symbolCustomId: 'a' });

    expect(cancelled.job).toEqual(expect.objectContaining({
      status: 'cancelled',
      cancelReason: 'wrong date range',
    }));
    expect(rerun.acceptedCount).toBe(1);
    expect(events.some((event) => event.type === 'symbol_custom_backtest_cancelled')).toBe(true);
    expect(await jobModel.findById(queued.jobs[0].jobId)).not.toHaveProperty('activeDedupeKey');
  });

  test('cooperatively stops a running job and continues with the next queued job', async () => {
    const starts = [];
    const backtestService = {
      runSymbolCustomBacktest: jest.fn(({ queueJobId, symbolCustomSnapshot, options }) => {
        starts.push(symbolCustomSnapshot._id);
        if (symbolCustomSnapshot._id !== 'a') {
          return Promise.resolve({ _id: `result-${queueJobId}`, status: 'completed' });
        }
        return new Promise((_resolve, reject) => {
          options.abortSignal.addEventListener('abort', () => reject(options.abortSignal.reason), { once: true });
        });
      }),
    };
    const records = [
      { _id: 'a', symbol: 'NAS100', symbolCustomName: 'A', logicName: 'A', status: 'draft' },
      { _id: 'b', symbol: 'US30', symbolCustomName: 'B', logicName: 'B', status: 'draft' },
    ];
    const { service, jobModel, events } = createHarness({ records, backtestService });
    const group = await service.enqueue({ ...request, scope: 'all' });
    await waitFor(() => jobModel.jobs.some((job) => job.status === 'running'));

    const runningJob = jobModel.jobs.find((job) => job.status === 'running');
    const response = await service.cancelJob(runningJob._id, { reason: 'operator stop' });
    expect(response.job.status).toBe('cancelling');
    await waitFor(() => jobModel.jobs.every((job) => ['completed', 'cancelled'].includes(job.status)));

    expect(group.acceptedCount).toBe(2);
    expect(starts).toEqual(['a', 'b']);
    expect(jobModel.jobs.map((job) => job.status)).toEqual(['cancelled', 'completed']);
    expect(events.some((event) => event.type === 'symbol_custom_backtest_cancelling')).toBe(true);
    expect(events.some((event) => event.type === 'symbol_custom_backtest_cancelled')).toBe(true);
  });

  test('cancels all waiting members of a group without stopping the running member', async () => {
    const gate = deferred();
    const records = [
      { _id: 'a', symbol: 'NAS100', symbolCustomName: 'A', logicName: 'A', status: 'draft' },
      { _id: 'b', symbol: 'US30', symbolCustomName: 'B', logicName: 'B', status: 'draft' },
      { _id: 'c', symbol: 'XAUUSD', symbolCustomName: 'C', logicName: 'C', status: 'draft' },
    ];
    const backtestService = {
      runSymbolCustomBacktest: jest.fn(async ({ queueJobId }) => {
        await gate.promise;
        return { _id: `result-${queueJobId}`, status: 'completed' };
      }),
    };
    const { service, jobModel } = createHarness({ records, backtestService });
    const queued = await service.enqueue({ ...request, scope: 'all' });
    await waitFor(() => jobModel.jobs.some((job) => job.status === 'running'));

    const result = await service.cancelGroup(queued.groupId, { includeRunning: false });
    expect(result).toEqual(expect.objectContaining({ cancelledCount: 2, cancellingCount: 0 }));
    expect(jobModel.jobs.filter((job) => job.status === 'running')).toHaveLength(1);
    expect(jobModel.jobs.filter((job) => job.status === 'cancelled')).toHaveLength(2);
    gate.resolve();
    await waitFor(() => jobModel.jobs.every((job) => ['completed', 'cancelled'].includes(job.status)));
  });

  test('keeps a fully persisted result when cancellation races with final persistence', async () => {
    const job = {
      _id: 'race-job',
      groupId: 'race-group',
      status: 'cancelling',
      priority: 10,
      activeDedupeKey: 'race-key',
      cancelReason: 'operator stop',
      progress: { percent: 97 },
    };
    const jobModel = new FakeJobModel([job]);
    const backtestModel = {
      findByQueueJobId: jest.fn(async () => ({
        _id: 'saved-result',
        status: 'completed',
        completedAt: '2026-08-11T00:00:00.000Z',
      })),
    };
    const { service, events } = createHarness({ jobModel, backtestModel });

    await service._settleCancellation(job);

    expect(await jobModel.findById(job._id)).toEqual(expect.objectContaining({
      status: 'completed',
      resultBacktestId: 'saved-result',
    }));
    expect(events.some((event) => event.type === 'symbol_custom_backtest_completed')).toBe(true);
    expect(events.some((event) => event.type === 'symbol_custom_backtest_cancelled')).toBe(false);
  });

  test('recovery completes already-saved work and requeues interrupted work without a result', async () => {
    const jobModel = new FakeJobModel([
      { _id: 'saved', groupId: 'g', status: 'running', priority: 10, activeDedupeKey: 'saved-key', recoveryCount: 0 },
      { _id: 'interrupted', groupId: 'g', status: 'running', priority: 10, activeDedupeKey: 'retry-key', recoveryCount: 2 },
      { _id: 'stopping', groupId: 'g', status: 'cancelling', priority: 10, activeDedupeKey: 'stop-key', recoveryCount: 0 },
    ]);
    const backtestModel = {
      findByQueueJobId: jest.fn(async (jobId) => (
        jobId === 'saved' ? { _id: 'result-saved', status: 'completed', completedAt: '2026-01-02T00:00:00.000Z' } : null
      )),
    };
    const { service } = createHarness({ jobModel, backtestModel });

    await service._recover();

    expect(await jobModel.findById('saved')).toEqual(expect.objectContaining({
      status: 'completed',
      resultBacktestId: 'result-saved',
    }));
    expect(await jobModel.findById('interrupted')).toEqual(expect.objectContaining({
      status: 'queued',
      startedAt: null,
      recoveryCount: 3,
    }));
    expect(await jobModel.findById('stopping')).toEqual(expect.objectContaining({
      status: 'cancelled',
      cancellationStage: 'restart_recovery',
    }));
  });
});
