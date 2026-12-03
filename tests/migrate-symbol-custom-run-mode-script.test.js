const Datastore = require('nedb-promises');
const { migrateRunMode } = require('../scripts/migrate-symbol-custom-run-mode');

async function buildStore(rows) {
  const store = Datastore.create({ inMemoryOnly: true });
  for (const row of rows) await store.insert(row);
  return store;
}

describe('migrate-symbol-custom-run-mode script', () => {
  const rows = [
    { _id: 'us30', symbol: 'US30', symbolCustomName: 'US30_PROBABILITY_RANGE_SCALPER_V1', status: 'live_ready', paperEnabled: true, liveEnabled: true, allowLive: true, isPrimaryLive: true },
    { _id: 'ema', symbol: 'XAUUSD', symbolCustomName: 'XAUUSD_EMA50_PULLBACK_TREND_V1', status: 'live_ready', paperEnabled: true },
    { _id: 'nas', symbol: 'NAS100', symbolCustomName: 'NAS100_INDEX_OPENING_RANGE_MOMENTUM_V2', status: 'paper_testing', paperEnabled: true, liveEnabled: true, allowLive: true, isPrimaryLive: true },
  ];

  test('dry run changes nothing and reports the plan', async () => {
    const store = await buildStore(rows);
    const result = await migrateRunMode({ store });
    expect(result.applied).toBe(false);
    expect(result.live).toEqual(['US30_PROBABILITY_RANGE_SCALPER_V1']);
    expect(result.paper).toEqual(['XAUUSD_EMA50_PULLBACK_TREND_V1']);
    expect((await store.findOne({ _id: 'nas' })).liveEnabled).toBe(true);
  });

  test('apply sets runMode and mirrors; everything else ends off', async () => {
    const store = await buildStore(rows);
    await migrateRunMode({ store, apply: true });
    expect(await store.findOne({ _id: 'us30' })).toEqual(expect.objectContaining({ runMode: 'live', isPrimaryLive: true }));
    expect(await store.findOne({ _id: 'ema' })).toEqual(expect.objectContaining({ runMode: 'paper', paperEnabled: true, liveEnabled: false }));
    expect(await store.findOne({ _id: 'nas' })).toEqual(expect.objectContaining({
      runMode: 'off', paperEnabled: false, liveEnabled: false, allowLive: false, isPrimaryLive: false,
    }));
  });

  test('a live target that is not live-ready is downgraded to paper with a warning', async () => {
    const store = await buildStore(rows);
    const result = await migrateRunMode({ store, live: ['NAS100_INDEX_OPENING_RANGE_MOMENTUM_V2'], paper: [] });
    expect(result.paper).toContain('NAS100_INDEX_OPENING_RANGE_MOMENTUM_V2');
    expect(result.warnings[0]).toContain('not live-ready');
  });
});
