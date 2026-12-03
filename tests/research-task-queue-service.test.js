const { ResearchTaskQueue } = require('../src/services/researchTaskQueueService');

describe('researchTaskQueueService', () => {
  test('runs at most one heavy task at a time', async () => {
    const queue = new ResearchTaskQueue();
    let active = 0;
    let peak = 0;
    let releaseFirst;
    const gate = new Promise((resolve) => { releaseFirst = resolve; });
    const first = queue.enqueue({ id: 'batch-1', type: 'batch' }, async () => {
      active += 1;
      peak = Math.max(peak, active);
      await gate;
      active -= 1;
      return 'first';
    });
    const second = queue.enqueue({ id: 'optimizer-1', type: 'optimizer' }, async () => {
      active += 1;
      peak = Math.max(peak, active);
      active -= 1;
      return 'second';
    });
    expect(queue.getStatus().active.id).toBe('batch-1');
    expect(queue.getStatus().queued).toHaveLength(1);
    releaseFirst();
    await expect(Promise.all([first, second])).resolves.toEqual(['first', 'second']);
    expect(peak).toBe(1);
  });

  test('interactive tasks jump ahead of queued background tasks', async () => {
    const queue = new ResearchTaskQueue();
    const order = [];
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const running = queue.enqueue({ id: 'running', type: 'batch' }, async () => { await gate; order.push('running'); });
    const background = queue.enqueue({ id: 'background', type: 'optimizer' }, async () => order.push('background'));
    const single = queue.enqueue({ id: 'single', type: 'single' }, async () => order.push('single'));
    release();
    await Promise.all([running, background, single]);
    expect(order).toEqual(['running', 'single', 'background']);
  });

  test('worker count defaults to eight and never drops below one', () => {
    const queue = new ResearchTaskQueue();
    expect(queue.resolveWorkerCount({ requestedWorkers: 99, candleCount: 1 })).toBeLessThanOrEqual(8);
    expect(queue.resolveWorkerCount({ requestedWorkers: 0, candleCount: Number.MAX_SAFE_INTEGER })).toBe(1);
  });

  test('removes a queued task without interrupting the active task', async () => {
    const queue = new ResearchTaskQueue();
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const active = queue.enqueue({ id: 'active', type: 'single' }, async () => {
      await gate;
      return 'active-complete';
    });
    const queued = queue.enqueue({ id: 'queued', type: 'batch' }, async () => 'should-not-run');
    const error = Object.assign(new Error('operator cancelled'), { code: 'TEST_CANCELLED' });

    expect(queue.cancel('queued', error)).toEqual({ cancelled: true, state: 'queued' });
    await expect(queued).rejects.toMatchObject({ code: 'TEST_CANCELLED' });
    expect(queue.getStatus().active.id).toBe('active');
    release();
    await expect(active).resolves.toBe('active-complete');
  });
});
