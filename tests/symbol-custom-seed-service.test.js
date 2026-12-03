function matchesQuery(doc, query = {}) {
  return Object.entries(query).every(([key, value]) => doc[key] === value);
}

function sortRecords(records, sortSpec = {}) {
  const fields = Object.entries(sortSpec);
  return [...records].sort((left, right) => {
    for (const [field, direction] of fields) {
      if (left[field] === right[field]) continue;
      if (left[field] > right[field]) return direction;
      return -direction;
    }
    return 0;
  });
}

function createSymbolCustomsDb(records) {
  let nextId = records.length + 1;
  return {
    findOne: jest.fn(async (query) => records.find((record) => matchesQuery(record, query)) || null),
    find: jest.fn((query = {}) => ({
      sort: jest.fn(async (sortSpec) => sortRecords(
        records.filter((record) => matchesQuery(record, query)),
        sortSpec
      )),
    })),
    insert: jest.fn(async (doc) => {
      const stored = {
        _id: doc._id || `symbol-custom-${nextId++}`,
        ...doc,
      };
      records.push(stored);
      return stored;
    }),
    update: jest.fn(async (query, update) => {
      const matchedRecords = records.filter((record) => matchesQuery(record, query));
      matchedRecords.forEach((record) => {
        if (update && update.$set) {
          Object.assign(record, update.$set);
        }
      });
      return matchedRecords.length;
    }),
    remove: jest.fn(async (query) => {
      const removed = records.filter((record) => matchesQuery(record, query));
      const remaining = records.filter((record) => !matchesQuery(record, query));
      records.splice(0, records.length, ...remaining);
      return removed.length;
    }),
  };
}

function loadSeedService({ records = [] } = {}) {
  jest.resetModules();

  const symbolCustomRecords = records.map((record) => ({ ...record }));
  const symbolCustomsDb = createSymbolCustomsDb(symbolCustomRecords);

  jest.doMock('../src/config/db', () => ({
    symbolCustomsDb,
  }));

  const seedService = require('../src/services/symbolCustomSeedService');

  return {
    seedService,
    records: symbolCustomRecords,
    symbolCustomsDb,
  };
}

// 2026-11-30: the default set was cut to the 4 configs kept after independent re-verification.
const EXPECTED_DEFAULT_NAMES = [
  'NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4',
  'NAS100_INDEX_OPEN_DRIVE_V1',
  'NAS100_INDEX_RSI2_PULLBACK_V1',
  'NAS100_MONDAY_GAP_FADE_V1',
  'NAS100_RSI2_REVERSION_BOTH_V1',
  'NAS100_SQUEEZE_BREAKOUT_D1_V1',
  'SPX500_INDEX_RSI2_PULLBACK_V1',
  'SPX500_MONDAY_GAP_FADE_V1',
  'SPX500_RSI2_REVERSION_BOTH_V1',
  'SPX500_SQUEEZE_BREAKOUT_D1_V1',
  'US30_INDEX_RSI2_PULLBACK_V1',
  'US30_MONDAY_GAP_FADE_V1',
  'US30_PROBABILITY_RANGE_SCALPER_V1',
  'US30_RSI2_REVERSION_BOTH_V1',
  'US30_SQUEEZE_BREAKOUT_D1_V1',
  'XAGUSD_METALS_SQUEEZE_BREAKOUT_V1',
  'XAGUSD_RSI2_REVERSION_BOTH_V1',
  'XAGUSD_VOL_TARGET_TREND_V1',
  'XAUUSD_M15_SQUEEZE_EXPANSION_V1',
  'XAUUSD_METALS_SQUEEZE_BREAKOUT_V1',
  'XAUUSD_RSI2_REVERSION_BOTH_V1',
  'XAUUSD_SQUEEZE_BREAKOUT_D1_V1',
];

describe('symbolCustomSeedService', () => {
  afterEach(() => {
    jest.dontMock('../src/config/db');
  });

  test('ensureDefaultSymbolCustomDrafts creates the kept default records', async () => {
    const { seedService, records } = loadSeedService();

    const result = await seedService.ensureDefaultSymbolCustomDrafts();

    expect(result.createdCount).toBe(EXPECTED_DEFAULT_NAMES.length);
    expect(result.existingCount).toBe(0);
    expect(records.map((record) => record.symbolCustomName).sort()).toEqual(EXPECTED_DEFAULT_NAMES);
  });

  test('repeated call does not duplicate drafts', async () => {
    const { seedService, records } = loadSeedService();

    await seedService.ensureDefaultSymbolCustomDrafts();
    const secondRun = await seedService.ensureDefaultSymbolCustomDrafts();

    expect(secondRun.createdCount).toBe(0);
    expect(secondRun.existingCount).toBe(EXPECTED_DEFAULT_NAMES.length);
    expect(records).toHaveLength(EXPECTED_DEFAULT_NAMES.length);
  });

  test('backtestOnly ensure creates default records without enabling paper or live', async () => {
    const { seedService, records } = loadSeedService();

    await seedService.ensureDefaultSymbolCustomDrafts(undefined, { backtestOnly: true });

    expect(records).toHaveLength(EXPECTED_DEFAULT_NAMES.length);
    records.forEach((record) => {
      expect(record.status).toBe('draft');
      expect(record.paperEnabled).toBe(false);
      expect(record.liveEnabled).toBe(false);
      expect(record.allowLive).toBe(false);
      expect(record.isPrimaryLive).toBe(false);
    });
  });

  test('every default record binds to a registered logic with a parameter schema', async () => {
    const { seedService, records } = loadSeedService();
    const { isSymbolCustomRegistered } = require('../src/symbolCustom/registry');

    await seedService.ensureDefaultSymbolCustomDrafts();

    records.forEach((record) => {
      expect(isSymbolCustomRegistered(record.logicName)).toBe(true);
      expect(Array.isArray(record.parameterSchema)).toBe(true);
      expect(record.parameterSchema.length).toBeGreaterThan(0);
    });
  });

  test('existing defaults are not overwritten', async () => {
    const { seedService, records } = loadSeedService({
      records: [
        {
          _id: 'existing-us30',
          symbol: 'US30',
          symbolCustomName: 'US30_PROBABILITY_RANGE_SCALPER_V1',
          displayName: 'User Edited Name',
          status: 'validated',
          paperEnabled: true,
          liveEnabled: false,
          isPrimaryLive: false,
          allowLive: false,
          logicName: 'USER_SELECTED_PLACEHOLDER',
        },
      ],
    });

    const result = await seedService.ensureDefaultSymbolCustomDrafts();

    expect(result.createdCount).toBe(EXPECTED_DEFAULT_NAMES.length - 1);
    expect(result.existingCount).toBe(1);
    expect(records).toHaveLength(EXPECTED_DEFAULT_NAMES.length);
    expect(records.find((record) => record._id === 'existing-us30')).toEqual(expect.objectContaining({
      displayName: 'User Edited Name',
      status: 'validated',
      paperEnabled: true,
      logicName: 'USER_SELECTED_PLACEHOLDER',
    }));
  });
});
