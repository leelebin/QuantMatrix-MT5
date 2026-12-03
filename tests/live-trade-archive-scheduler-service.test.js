const {
  LiveTradeArchiveSchedulerService,
} = require('../src/services/liveTradeArchiveSchedulerService');

describe('LiveTradeArchiveSchedulerService', () => {
  function makeService(overrides = {}) {
    const archiveService = {
      ARCHIVE_CONFIRM_TOKEN: 'ARCHIVE_CLOSED_LIVE_TRADES',
      archiveClosedTrades: jest.fn().mockResolvedValue({
        archived: 2,
        alreadyArchived: 1,
        removedFromHot: 3,
        eligible: 3,
      }),
    };
    const timers = {
      setIntervalFn: jest.fn(() => ({ unref: jest.fn(), type: 'interval' })),
      clearIntervalFn: jest.fn(),
      setTimeoutFn: jest.fn(() => ({ unref: jest.fn(), type: 'timeout' })),
      clearTimeoutFn: jest.fn(),
    };
    const logger = { log: jest.fn(), error: jest.fn() };
    const service = new LiveTradeArchiveSchedulerService({
      archiveService,
      logger,
      ...timers,
      ...overrides,
    });
    return { service, archiveService, timers, logger };
  }

  test('start leaves scheduler disabled by default', () => {
    const { service, timers, logger } = makeService();

    const status = service.start({ enabled: false });

    expect(status.scheduled).toBe(false);
    expect(timers.setIntervalFn).not.toHaveBeenCalled();
    expect(timers.setTimeoutFn).not.toHaveBeenCalled();
    expect(logger.log).toHaveBeenCalledWith('[LiveTradeArchive] Scheduler disabled');
  });

  test('start schedules initial and interval runs when enabled', () => {
    const { service, timers } = makeService();

    const status = service.start({
      enabled: true,
      intervalMinutes: 30,
      initialDelayMs: 1000,
    });

    expect(status.scheduled).toBe(true);
    expect(timers.setTimeoutFn).toHaveBeenCalledWith(expect.any(Function), 1000);
    expect(timers.setIntervalFn).toHaveBeenCalledWith(expect.any(Function), 30 * 60 * 1000);

    service.stop();
    expect(timers.clearTimeoutFn).toHaveBeenCalledTimes(1);
    expect(timers.clearIntervalFn).toHaveBeenCalledTimes(1);
  });

  test('run archives closed live trades with confirmation token and compact option', async () => {
    const { service, archiveService } = makeService();

    const result = await service.run({
      reason: 'manual_test',
      retentionDays: 45,
      limit: 100,
      compact: true,
      requireBrokerSync: true,
    });

    expect(archiveService.archiveClosedTrades).toHaveBeenCalledWith({
      dryRun: false,
      confirm: 'ARCHIVE_CLOSED_LIVE_TRADES',
      retentionDays: 45,
      limit: 100,
      archiveDir: undefined,
      compact: true,
      requireBrokerSync: true,
    });
    expect(result.archived).toBe(2);
    expect(service.getStatus().lastRun).toEqual(expect.objectContaining({
      reason: 'manual_test',
      success: true,
      archived: 2,
      alreadyArchived: 1,
      removedFromHot: 3,
      eligible: 3,
    }));
  });
});
