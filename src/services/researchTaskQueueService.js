const os = require('os');

const PRIORITIES = Object.freeze({ single: 100, interactive: 100, batch: 20, optimizer: 20, parity_audit: 10, daily_audit: 5 });

class ResearchTaskQueue {
  constructor() {
    this.queue = [];
    this.active = null;
    this.sequence = 0;
  }

  resolveWorkerCount({ candleCount = 0, requestedWorkers = null } = {}) {
    const configuredLimit = Number.parseInt(process.env.BACKTEST_MAX_WORKERS || '8', 10);
    const maxWorkers = Number.isInteger(configuredLimit) && configuredLimit > 0 ? configuredLimit : 8;
    const cpuLimit = Math.max(1, Math.min(maxWorkers, os.cpus()?.length || 1));
    const freeMemory = os.freemem();
    const estimatedPerWorker = Math.max(128 * 1024 * 1024, Number(candleCount) * 240);
    const memoryLimit = Math.max(1, Math.floor((freeMemory * 0.5) / estimatedPerWorker));
    const requested = Number.isInteger(Number(requestedWorkers)) && Number(requestedWorkers) > 0
      ? Number(requestedWorkers)
      : cpuLimit;
    return Math.max(1, Math.min(maxWorkers, cpuLimit, memoryLimit, requested));
  }

  enqueue(meta = {}, execute) {
    if (typeof execute !== 'function') return Promise.reject(new Error('Research task execute function is required'));
    const task = {
      id: meta.id || `research-${Date.now()}-${++this.sequence}`,
      type: meta.type || 'batch',
      priority: Number(meta.priority) || PRIORITIES[meta.type] || 0,
      createdAt: Date.now(),
      candleCount: Number(meta.candleCount) || 0,
      requestedWorkers: meta.requestedWorkers,
      execute,
    };
    const promise = new Promise((resolve, reject) => {
      task.resolve = resolve;
      task.reject = reject;
    });
    this.queue.push(task);
    this.queue.sort((left, right) => (right.priority - left.priority) || (left.createdAt - right.createdAt));
    this._drain();
    return promise;
  }

  cancel(taskId, error = null) {
    const index = this.queue.findIndex((task) => task.id === taskId);
    if (index >= 0) {
      const [task] = this.queue.splice(index, 1);
      const cancellationError = error || Object.assign(new Error('Research task cancelled'), {
        code: 'RESEARCH_TASK_CANCELLED',
      });
      task.reject(cancellationError);
      return { cancelled: true, state: 'queued' };
    }
    if (this.active?.id === taskId) {
      return { cancelled: false, state: 'active' };
    }
    return { cancelled: false, state: 'not_found' };
  }

  async _drain() {
    if (this.active || !this.queue.length) return;
    const task = this.queue.shift();
    const workerCount = this.resolveWorkerCount(task);
    this.active = { id: task.id, type: task.type, workerCount, startedAt: new Date().toISOString() };
    try {
      task.resolve(await task.execute({ taskId: task.id, workerCount }));
    } catch (error) {
      task.reject(error);
    } finally {
      this.active = null;
      setImmediate(() => this._drain());
    }
  }

  getStatus() {
    return {
      active: this.active ? { ...this.active } : null,
      queued: this.queue.map(({ id, type, priority, createdAt }) => ({ id, type, priority, createdAt: new Date(createdAt).toISOString() })),
      maxHeavyTasks: 1,
      maxWorkers: Math.max(1, Number.parseInt(process.env.BACKTEST_MAX_WORKERS || '8', 10) || 8),
    };
  }
}

module.exports = new ResearchTaskQueue();
module.exports.ResearchTaskQueue = ResearchTaskQueue;
module.exports.PRIORITIES = PRIORITIES;
