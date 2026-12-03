const os = require('os');
const path = require('path');

let WorkerThread = null;
try {
  ({ Worker: WorkerThread } = require('worker_threads'));
} catch (_error) {
  WorkerThread = null;
}

const DEFAULT_MAX_WORKERS = 8;
const WORKER_SCRIPT = path.resolve(__dirname, '../workers/researchSimulationWorker.js');

function positiveInt(value, fallback) {
  const numeric = Number(value);
  return Number.isInteger(numeric) && numeric > 0 ? numeric : fallback;
}

class ResearchWorkerPool {
  constructor(options = {}) {
    const logicalCpuCount = Math.max(1, os.cpus()?.length || 1);
    this.maxWorkers = Math.max(1, Math.min(
      logicalCpuCount,
      positiveInt(options.maxWorkers, positiveInt(process.env.BACKTEST_MAX_WORKERS, DEFAULT_MAX_WORKERS))
    ));
    this.cancelGraceMs = positiveInt(options.cancelGraceMs, 30000);
    this.Worker = options.Worker || WorkerThread;
    this.workerScript = options.workerScript || WORKER_SCRIPT;
    this.workers = [];
    this.queue = [];
    this.tasks = new Map();
    this.sequence = 0;
    this.closing = false;
    this.closePromise = null;
  }

  isAvailable() {
    return Boolean(this.Worker);
  }

  runTask(type, payload = {}, options = {}) {
    if (!this.Worker) throw new Error('Worker threads are not available');
    if (this.closing) throw new Error('Research worker pool is closing');
    const task = {
      id: options.taskId || `research-worker-${Date.now()}-${++this.sequence}`,
      type,
      payload,
      onProgress: typeof options.onProgress === 'function' ? options.onProgress : null,
      createdAt: Date.now(),
    };
    if (this.tasks.has(task.id)) throw new Error('Research worker task id is already active');
    task.promise = new Promise((resolve, reject) => {
      task.resolve = resolve;
      task.reject = reject;
    });
    const handle = {
      id: task.id,
      promise: task.promise,
      cancel: () => this.cancelTask(task.id),
    };
    this.tasks.set(task.id, task);
    this.queue.push(task);
    this._drain();
    return handle;
  }

  _spawnWorker() {
    const thread = new this.Worker(this.workerScript);
    const wrapper = { thread, busy: false, task: null, ready: false };
    this.workers.push(wrapper);
    thread.on('message', (message) => this._handleMessage(wrapper, message));
    thread.on('error', (error) => this._handleWorkerFailure(wrapper, error));
    thread.on('exit', (code) => {
      this._handleWorkerFailure(wrapper, new Error(`Research worker exited with code ${code}`));
    });
    return wrapper;
  }

  _handleMessage(wrapper, message) {
    if (!this.workers.includes(wrapper) || !message || typeof message !== 'object') return;
    if (message.type === 'ready') {
      wrapper.ready = true;
      this._drain();
      if (!wrapper.busy && typeof wrapper.thread.unref === 'function') wrapper.thread.unref();
      return;
    }
    const task = wrapper.task;
    if (!task || message.taskId !== task.id) return;
    if (message.type === 'progress') {
      if (task.onProgress) task.onProgress(message.progress || {});
      return;
    }
    if (message.type === 'result') {
      task.resolve(message.result);
      this._releaseWorker(wrapper, task);
      return;
    }
    if (message.type === 'error') {
      const error = new Error(message.error?.message || 'Research worker failed');
      if (message.error?.stack) error.stack = message.error.stack;
      if (message.error?.code) error.code = message.error.code;
      if (message.error?.statusCode) error.statusCode = message.error.statusCode;
      task.reject(error);
      this._releaseWorker(wrapper, task);
    }
  }

  _handleWorkerFailure(wrapper, error) {
    if (!this.workers.includes(wrapper)) return;
    const task = wrapper.task || (!wrapper.ready && !this.closing ? this.queue.shift() : null);
    if (task && this.tasks.get(task.id) === task) {
      clearTimeout(task.cancelTimer);
      this.tasks.delete(task.id);
      task.reject(error);
    }
    wrapper.task = null;
    this._removeWorker(wrapper);
    if (!this.closing) setImmediate(() => this._drain());
  }

  _releaseWorker(wrapper, task) {
    clearTimeout(task.cancelTimer);
    this.tasks.delete(task.id);
    wrapper.task = null;
    wrapper.busy = false;
    if (typeof wrapper.thread.unref === 'function') wrapper.thread.unref();
    setImmediate(() => this._drain());
  }

  _removeWorker(wrapper) {
    const index = this.workers.indexOf(wrapper);
    if (index >= 0) this.workers.splice(index, 1);
  }

  _drain() {
    if (this.closing || !this.Worker) return;
    while (this.queue.length > 0) {
      let wrapper = this.workers.find((candidate) => candidate.ready && !candidate.busy);
      if (!wrapper && this.workers.length < this.maxWorkers) {
        try {
          this._spawnWorker();
        } catch (error) {
          const task = this.queue.shift();
          this.tasks.delete(task.id);
          task.reject(error);
          setImmediate(() => this._drain());
        }
        return;
      }
      if (!wrapper) return;
      const task = this.queue.shift();
      if (!this.tasks.has(task.id)) continue;
      wrapper.busy = true;
      wrapper.task = task;
      if (typeof wrapper.thread.ref === 'function') wrapper.thread.ref();
      try {
        wrapper.thread.postMessage({
          type: 'run',
          taskId: task.id,
          taskType: task.type,
          payload: task.payload,
        });
      } catch (error) {
        task.reject(error);
        this._releaseWorker(wrapper, task);
      }
    }
  }

  cancelTask(taskId) {
    const task = this.tasks.get(taskId);
    if (!task) return false;
    const queuedIndex = this.queue.findIndex((candidate) => candidate.id === taskId);
    if (queuedIndex >= 0) {
      this.queue.splice(queuedIndex, 1);
      this.tasks.delete(taskId);
      task.resolve({ processedCombinations: 0, results: [], trials: [], stopped: true });
      return true;
    }
    const wrapper = this.workers.find((candidate) => candidate.task?.id === taskId);
    if (wrapper) {
      try {
        if (task.cancelTimer) return true;
        task.cancelTimer = setTimeout(() => {
          const error = Object.assign(new Error('Research worker did not acknowledge cancellation'), {
            code: 'RESEARCH_WORKER_CANCEL_TIMEOUT',
          });
          this._handleWorkerFailure(wrapper, error);
          Promise.resolve(wrapper.thread.terminate()).catch(() => {});
        }, this.cancelGraceMs);
        wrapper.thread.postMessage({ type: 'cancel', taskId });
      } catch (error) {
        this._handleWorkerFailure(wrapper, error);
        Promise.resolve(wrapper.thread.terminate()).catch(() => {});
      }
      return true;
    }
    return false;
  }

  getStatus() {
    return {
      available: Boolean(this.Worker),
      maxWorkers: this.maxWorkers,
      workers: this.workers.length,
      active: this.workers.filter((worker) => worker.busy).length,
      idle: this.workers.filter((worker) => worker.ready && !worker.busy).length,
      queued: this.queue.length,
      taskIds: [...this.tasks.keys()],
    };
  }

  close() {
    if (this.closePromise) return this.closePromise;
    this.closing = true;
    this.queue = [];
    const error = new Error('Research worker pool closed');
    for (const task of this.tasks.values()) {
      clearTimeout(task.cancelTimer);
      task.reject(error);
    }
    this.tasks.clear();
    const closingWorkers = this.workers.splice(0);
    this.closePromise = Promise.allSettled(closingWorkers.map(async wrapper => wrapper.thread.terminate()))
      .then(() => {
        this.closing = false;
        this.closePromise = null;
      });
    return this.closePromise;
  }
}

module.exports = new ResearchWorkerPool();
module.exports.ResearchWorkerPool = ResearchWorkerPool;
module.exports.DEFAULT_MAX_WORKERS = DEFAULT_MAX_WORKERS;
