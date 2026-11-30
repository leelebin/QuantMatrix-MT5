const { ResearchIoQueue } = require('../src/services/researchIoQueueService');

describe('researchIoQueueService', () => {
  test('limits active I/O work per channel', async () => {
    const queue = new ResearchIoQueue({ mt5: 2, snapshot: 1, snapshotRead: 1 });
    let active = 0;
    let peak = 0;
    const releases = [];
    const tasks = Array.from({ length: 5 }, (_, index) => queue.run('mt5', `request-${index}`, async () => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => releases.push(resolve));
      active -= 1;
      return index;
    }));

    await new Promise((resolve) => setImmediate(resolve));
    expect(active).toBe(2);
    expect(queue.getStatus().mt5.queued).toBe(3);
    while (releases.length || queue.getStatus().mt5.queued) {
      const release = releases.shift();
      if (release) release();
      await new Promise((resolve) => setImmediate(resolve));
    }
    await expect(Promise.all(tasks)).resolves.toEqual([0, 1, 2, 3, 4]);
    expect(peak).toBe(2);
  });

  test('deduplicates matching in-flight requests', async () => {
    const queue = new ResearchIoQueue({ mt5: 1 });
    let calls = 0;
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const first = queue.run('mt5', 'EURUSD|5m|range', async () => {
      calls += 1;
      await gate;
      return ['candles'];
    });
    const second = queue.run('mt5', 'EURUSD|5m|range', async () => {
      calls += 1;
      return ['unexpected'];
    });
    expect(first).toBe(second);
    release();
    await expect(Promise.all([first, second])).resolves.toEqual([['candles'], ['candles']]);
    expect(calls).toBe(1);
    expect(queue.getStatus().mt5.deduplicated).toBe(1);
  });
});
