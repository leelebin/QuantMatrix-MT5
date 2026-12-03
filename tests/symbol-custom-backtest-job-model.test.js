const { symbolCustomBacktestJobsDb } = require('../src/config/db');
const SymbolCustomBacktestJob = require('../src/models/SymbolCustomBacktestJob');

describe('SymbolCustomBacktestJob cancellation state', () => {
  beforeEach(async () => {
    await symbolCustomBacktestJobsDb.remove({}, { multi: true });
  });

  test('uses atomic status transitions and releases dedupe identity only at terminal state', async () => {
    const created = await SymbolCustomBacktestJob.create({
      status: 'queued',
      groupId: 'group-1',
      dedupeKey: 'dedupe-1',
      activeDedupeKey: 'dedupe-1',
    });

    const running = await SymbolCustomBacktestJob.transition(created._id, 'queued', {
      status: 'running',
    });
    const staleTransition = await SymbolCustomBacktestJob.transition(created._id, 'queued', {
      status: 'cancelled',
    });
    const cancelling = await SymbolCustomBacktestJob.transition(created._id, 'running', {
      status: 'cancelling',
    });
    const cancelled = await SymbolCustomBacktestJob.transition(created._id, 'cancelling', {
      status: 'cancelled',
      cancelledAt: '2026-08-11T00:00:00.000Z',
    });

    expect(running.activeDedupeKey).toBe('dedupe-1');
    expect(staleTransition).toBeNull();
    expect(cancelling.activeDedupeKey).toBe('dedupe-1');
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.activeDedupeKey).toBeUndefined();
    await expect(SymbolCustomBacktestJob.findActiveByDedupeKey('dedupe-1')).resolves.toBeNull();
  });

  test('includes cancelled work in recent terminal history but never in recovery', async () => {
    await SymbolCustomBacktestJob.create({ status: 'cancelled', groupId: 'group-1' });
    await SymbolCustomBacktestJob.create({ status: 'cancelling', groupId: 'group-1' });

    const recent = await SymbolCustomBacktestJob.findRecent();
    const recoverable = await SymbolCustomBacktestJob.findRecoverable();

    expect(recent.map((job) => job.status)).toContain('cancelled');
    expect(recoverable.map((job) => job.status)).toContain('cancelling');
    expect(recoverable.map((job) => job.status)).not.toContain('cancelled');
  });
});
