const runMode = require('../src/services/symbolCustomRunMode');
const checklist = require('../src/services/symbolCustomLiveChecklistService');

describe('symbolCustomRunMode', () => {
  test('runMode wins over legacy flags', () => {
    expect(runMode.getRunMode({ runMode: 'paper', liveEnabled: true, allowLive: true, isPrimaryLive: true })).toBe('paper');
    expect(runMode.getRunMode({ runMode: 'LIVE' })).toBe('live');
  });

  test('legacy records count as live only when all three old live flags are true', () => {
    expect(runMode.getRunMode({ liveEnabled: true, allowLive: true, isPrimaryLive: true })).toBe('live');
    expect(runMode.getRunMode({ liveEnabled: true, allowLive: true, paperEnabled: true })).toBe('paper');
    expect(runMode.getRunMode({ liveEnabled: true })).toBe('off');
    expect(runMode.getRunMode({})).toBe('off');
  });

  test('legacy mirrors follow runMode and live keeps a paper shadow', () => {
    expect(runMode.legacyFlagsForRunMode('live')).toEqual({ paperEnabled: true, liveEnabled: true, allowLive: true, isPrimaryLive: true });
    expect(runMode.legacyFlagsForRunMode('paper')).toEqual({ paperEnabled: true, liveEnabled: false, allowLive: false, isPrimaryLive: false });
    expect(runMode.legacyFlagsForRunMode('off')).toEqual({ paperEnabled: false, liveEnabled: false, allowLive: false, isPrimaryLive: false });
    expect(runMode.runsPaper({ runMode: 'live' })).toBe(true);
  });
});

describe('symbolCustomLiveChecklistService', () => {
  const baseDeps = {
    getLiveRuntimeStatus: () => ({ running: true, lastError: null }),
    isMt5LiveConnected: () => true,
    findRecentLiveBlocks: async () => [],
    env: { TRADING_ENABLED: 'true', ALLOW_LIVE_TRADING: 'true' },
    now: () => new Date('2026-11-30T08:00:00Z'),
  };

  test('a live_ready live config with everything on can trade', async () => {
    const result = await checklist.buildChecklist({
      ...baseDeps,
      listSymbolCustoms: async () => [
        { _id: 'a', symbol: 'US30', symbolCustomName: 'US30_PROBABILITY_RANGE_SCALPER_V1', logicName: 'US30_PROBABILITY_RANGE_SCALPER_V1', status: 'live_ready', runMode: 'live' },
        { _id: 'b', symbol: 'XAUUSD', symbolCustomName: 'X', status: 'draft', runMode: 'off' },
      ],
    });
    expect(result.systemReady).toBe(true);
    expect(result.configs).toHaveLength(1);
    expect(result.configs[0]).toEqual(expect.objectContaining({ _id: 'a', canTradeLive: true, blockedBy: null }));
  });

  test('names the first blocking condition', async () => {
    const result = await checklist.buildChecklist({
      ...baseDeps,
      env: { TRADING_ENABLED: 'false', ALLOW_LIVE_TRADING: 'true' },
      findRecentLiveBlocks: async () => [{ symbol: 'US30', stage: 'RISK_REJECTED', reasonCode: 'DAILY_LOSS', reasonText: 'Daily loss cap hit' }],
      listSymbolCustoms: async () => [
        { _id: 'a', symbol: 'US30', symbolCustomName: 'US30_PROBABILITY_RANGE_SCALPER_V1', logicName: 'US30_PROBABILITY_RANGE_SCALPER_V1', status: 'live_ready', runMode: 'live' },
      ],
    });
    const config = result.configs[0];
    expect(config.canTradeLive).toBe(false);
    expect(config.blockedBy).toContain('风控');
    expect(config.checks.find((check) => check.key === 'recentBlock').detail).toContain('Daily loss cap hit');
    expect(result.system.find((check) => check.key === 'startTrading').ok).toBe(false);
  });

  test('paper configs are listed but cannot trade live', async () => {
    const result = await checklist.buildChecklist({
      ...baseDeps,
      listSymbolCustoms: async () => [
        { _id: 'p', symbol: 'XAUUSD', symbolCustomName: 'XAUUSD_EMA50_PULLBACK_TREND_V1', logicName: 'XAUUSD_EMA50_PULLBACK_TREND_V1', status: 'live_ready', runMode: 'paper' },
      ],
    });
    expect(result.configs[0].canTradeLive).toBe(false);
    expect(result.configs[0].blockedBy).toContain('实盘');
  });
});
