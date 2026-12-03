const DEFAULT_LIMITS = Object.freeze({
  mt5: 2,
  snapshot: 2,
  snapshotRead: 4,
});

function parseLimit(value, fallback) {
  const numeric = Number(value);
  return Number.isInteger(numeric) && numeric > 0 ? numeric : fallback;
}

class ResearchIoQueue {
  constructor(options = {}) {
    this.channels = new Map();
    this.sequence = 0;
    this.limits = {
      mt5: parseLimit(options.mt5, parseLimit(process.env.RESEARCH_MT5_IO_CONCURRENCY, DEFAULT_LIMITS.mt5)),
      snapshot: parseLimit(options.snapshot, parseLimit(process.env.RESEARCH_SNAPSHOT_IO_CONCURRENCY, DEFAULT_LIMITS.snapshot)),
      snapshotRead: parseLimit(
        options.snapshotRead,
        parseLimit(process.env.RESEARCH_SNAPSHOT_READ_CONCURRENCY, DEFAULT_LIMITS.snapshotRead)
      ),
    };
  }

  _getChannel(name) {
    if (!this.channels.has(name)) {
      this.channels.set(name, {
        active: 0,
        queued: [],
        inFlight: new Map(),
        completed: 0,
        deduplicated: 0,
        peakActive: 0,
      });
    }
    return this.channels.get(name);
  }

  run(channelName, key, execute, options = {}) {
    if (typeof execute !== 'function') {
      return Promise.reject(new Error('Research I/O queue execute function is required'));
    }
    const channel = this._getChannel(channelName);
    const dedupeKey = key == null ? null : String(key);
    if (dedupeKey && channel.inFlight.has(dedupeKey)) {
      channel.deduplicated += 1;
      return channel.inFlight.get(dedupeKey);
    }

    const task = {
      id: `${channelName}-${Date.now()}-${++this.sequence}`,
      priority: Number(options.priority) || 0,
      createdAt: Date.now(),
      execute,
    };
    const promise = new Promise((resolve, reject) => {
      task.resolve = resolve;
      task.reject = reject;
    });
    task.promise = promise;
    channel.queued.push(task);
    channel.queued.sort((left, right) => (right.priority - left.priority) || (left.createdAt - right.createdAt));
    if (dedupeKey) channel.inFlight.set(dedupeKey, promise);
    promise.finally(() => {
      if (dedupeKey && channel.inFlight.get(dedupeKey) === promise) channel.inFlight.delete(dedupeKey);
    }).catch(() => {});
    this._drain(channelName);
    return promise;
  }

  _drain(channelName) {
    const channel = this._getChannel(channelName);
    const limit = this.limits[channelName] || 1;
    while (channel.active < limit && channel.queued.length > 0) {
      const task = channel.queued.shift();
      channel.active += 1;
      channel.peakActive = Math.max(channel.peakActive, channel.active);
      Promise.resolve()
        .then(task.execute)
        .then(task.resolve, task.reject)
        .finally(() => {
          channel.active -= 1;
          channel.completed += 1;
          this._drain(channelName);
        });
    }
  }

  getStatus() {
    return Object.fromEntries([...this.channels.entries()].map(([name, channel]) => [name, {
      limit: this.limits[name] || 1,
      active: channel.active,
      queued: channel.queued.length,
      inFlight: channel.inFlight.size,
      completed: channel.completed,
      deduplicated: channel.deduplicated,
      peakActive: channel.peakActive,
    }]));
  }
}

module.exports = new ResearchIoQueue();
module.exports.ResearchIoQueue = ResearchIoQueue;
module.exports.DEFAULT_LIMITS = DEFAULT_LIMITS;
