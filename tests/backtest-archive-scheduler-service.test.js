const { BacktestArchiveSchedulerService } = require('../src/services/backtestArchiveSchedulerService');

describe('BacktestArchiveSchedulerService', () => {
  test('archives then mark-and-sweeps after a completed archive', async () => {
    const archiveService = {
      archiveOldArtifacts: jest.fn().mockResolvedValue({ status: 'completed', moved: [] }),
      markAndSweepCas: jest.fn().mockResolvedValue({ removed: 2 }),
    };
    const service = new BacktestArchiveSchedulerService({ archiveService, logger: { error: jest.fn() } });
    const result = await service.run({ retentionDays: 180, archiveRoot: 'X:\\archive' });
    expect(result.archive.status).toBe('completed');
    expect(result.sweep.removed).toBe(2);
    expect(archiveService.markAndSweepCas).toHaveBeenCalledWith(expect.objectContaining({ dryRun: false }));
  });

  test('never sweeps hot objects when the archive volume is unavailable', async () => {
    const archiveService = {
      archiveOldArtifacts: jest.fn().mockResolvedValue({ status: 'archive_deferred' }),
      markAndSweepCas: jest.fn(),
    };
    const service = new BacktestArchiveSchedulerService({ archiveService });
    const result = await service.run();
    expect(result.sweep).toMatchObject({ skipped: true, removed: 0 });
    expect(archiveService.markAndSweepCas).not.toHaveBeenCalled();
  });
});
