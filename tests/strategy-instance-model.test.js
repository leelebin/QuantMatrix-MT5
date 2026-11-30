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

function createStrategyInstancesDb(records) {
  return {
    findOne: jest.fn(async (query) => records.find((record) => matchesQuery(record, query)) || null),
    find: jest.fn((query = {}) => ({
      sort: jest.fn(async (sortSpec) => sortRecords(
        records.filter((record) => matchesQuery(record, query)),
        sortSpec
      )),
    })),
    insert: jest.fn(async (doc) => {
      const stored = { ...doc };
      records.push(stored);
      return stored;
    }),
    update: jest.fn(async (query, update, options = {}) => {
      const matchedRecords = records.filter((record) => matchesQuery(record, query));
      if (matchedRecords.length === 0 && options.upsert) {
        const inserted = { ...query };
        if (update && update.$set) {
          Object.assign(inserted, update.$set);
        }
        records.push(inserted);
        return options.returnUpdatedDocs ? inserted : 1;
      }

      matchedRecords.forEach((record) => {
        if (update && update.$set) {
          Object.assign(record, update.$set);
        }
      });

      if (options.returnUpdatedDocs) {
        return matchedRecords.length <= 1 ? (matchedRecords[0] || null) : matchedRecords;
      }

      return matchedRecords.length;
    }),
    remove: jest.fn(async (query) => {
      const remaining = records.filter((record) => !matchesQuery(record, query));
      records.splice(0, records.length, ...remaining);
      return 1;
    }),
  };
}

function loadStrategyInstanceModel({ strategyRecords = [], instanceRecords = [] } = {}) {
  jest.resetModules();

  const strategies = strategyRecords.map((record) => ({
    ...record,
    parameters: record.parameters ? JSON.parse(JSON.stringify(record.parameters)) : record.parameters,
  }));
  const instances = instanceRecords.map((record) => ({
    ...record,
    parameters: record.parameters ? JSON.parse(JSON.stringify(record.parameters)) : record.parameters,
    newsBlackout: record.newsBlackout ? JSON.parse(JSON.stringify(record.newsBlackout)) : record.newsBlackout,
  }));

  const strategyInstancesDb = createStrategyInstancesDb(instances);
  const strategyModel = {
    findAll: jest.fn(async () => strategies),
    findByName: jest.fn(async (name) => strategies.find((strategy) => strategy.name === name) || null),
  };

  jest.doMock('../src/config/db', () => ({
    strategyInstancesDb,
  }));
  jest.doMock('../src/models/Strategy', () => strategyModel);

  const StrategyInstance = require('../src/models/StrategyInstance');
  return {
    StrategyInstance,
    strategyModel,
    records: instances,
  };
}

describe('strategy instance model', () => {
  afterEach(() => {
    jest.dontMock('../src/config/db');
    jest.dontMock('../src/models/Strategy');
  });

  test('create stores a deep-cloned record and findByKey returns it', async () => {
    const { StrategyInstance } = loadStrategyInstanceModel();
    const parameters = { lookback_period: 20, slMultiplier: 2 };
    const newsBlackout = { enabled: true, beforeMinutes: 10, afterMinutes: 20, impactLevels: ['High'] };

    const created = await StrategyInstance.create({
      strategyName: 'Breakout',
      symbol: 'XAUUSD',
      parameters,
      enabled: false,
      newsBlackout,
    });

    parameters.lookback_period = 999;
    newsBlackout.beforeMinutes = 999;

    expect(created).toEqual(expect.objectContaining({
      _id: 'Breakout:XAUUSD',
      strategyName: 'Breakout',
      symbol: 'XAUUSD',
      parameters: { lookback_period: 20, slMultiplier: 2 },
      enabled: false,
      paperEnabled: false,
      liveEnabled: false,
      newsBlackout: { enabled: true, beforeMinutes: 10, afterMinutes: 20, impactLevels: ['High'] },
    }));

    const found = await StrategyInstance.findByKey('Breakout', 'XAUUSD');
    expect(found.parameters).toEqual({ lookback_period: 20, slMultiplier: 2 });
    expect(found.newsBlackout).toEqual({ enabled: true, beforeMinutes: 10, afterMinutes: 20, impactLevels: ['High'] });
    expect(found.createdAt).toBeInstanceOf(Date);
    expect(found.updatedAt).toBeInstanceOf(Date);
  });

  test('upsert updates existing records and seeds new assignments with empty runtime overrides', async () => {
    const { StrategyInstance } = loadStrategyInstanceModel({
      strategyRecords: [
        {
          name: 'Breakout',
          parameters: { lookback_period: 20, body_multiplier: 1.2 },
          enabled: true,
        },
      ],
      instanceRecords: [
        {
          _id: 'Breakout:XAUUSD',
          strategyName: 'Breakout',
          symbol: 'XAUUSD',
          parameters: { lookback_period: 20, body_multiplier: 1.2 },
          enabled: true,
          createdAt: new Date('2026-04-01T00:00:00.000Z'),
          updatedAt: new Date('2026-04-01T00:00:00.000Z'),
        },
      ],
    });

    await StrategyInstance.upsert('Breakout', 'XAUUSD', {
      parameters: { lookback_period: 35, body_multiplier: 1.8 },
      enabled: false,
    });
    await StrategyInstance.upsert('Breakout', 'EURUSD', { enabled: false });

    expect(await StrategyInstance.findByKey('Breakout', 'XAUUSD')).toEqual(expect.objectContaining({
      parameters: { lookback_period: 35, body_multiplier: 1.8 },
      enabled: false,
      paperEnabled: false,
      liveEnabled: false,
    }));

    expect(await StrategyInstance.findByKey('Breakout', 'EURUSD')).toEqual(expect.objectContaining({
      strategyName: 'Breakout',
      symbol: 'EURUSD',
      parameters: {},
      enabled: false,
      paperEnabled: false,
      liveEnabled: false,
      newsBlackout: null,
      tradeManagement: null,
      executionPolicy: null,
    }));
  });

  test('concurrent upserts for the same missing pair only create one record', async () => {
    const { StrategyInstance, records } = loadStrategyInstanceModel({
      strategyRecords: [
        {
          name: 'Breakout',
          parameters: { lookback_period: 20, body_multiplier: 1.2 },
          enabled: true,
        },
      ],
    });

    await Promise.all([
      StrategyInstance.upsert('Breakout', 'GBPUSD', {
        parameters: { lookback_period: 28, body_multiplier: 1.6 },
      }),
      StrategyInstance.upsert('Breakout', 'GBPUSD', {
        parameters: { lookback_period: 28, body_multiplier: 1.6 },
      }),
    ]);

    expect(records.filter((record) => record._id === 'Breakout:GBPUSD')).toHaveLength(1);
    expect(await StrategyInstance.findByKey('Breakout', 'GBPUSD')).toEqual(expect.objectContaining({
      parameters: { lookback_period: 28, body_multiplier: 1.6 },
      enabled: true,
      paperEnabled: true,
      liveEnabled: false,
    }));
  });

  test('scoped enable migration preserves legacy paper state and keeps live disabled', async () => {
    const { StrategyInstance } = loadStrategyInstanceModel({
      instanceRecords: [
        {
          _id: 'Breakout:XAUUSD',
          strategyName: 'Breakout',
          symbol: 'XAUUSD',
          parameters: {},
          enabled: true,
        },
        {
          _id: 'Momentum:USDJPY',
          strategyName: 'Momentum',
          symbol: 'USDJPY',
          parameters: {},
          enabled: false,
        },
      ],
    });

    const result = await StrategyInstance.migrateScopedEnabledDefaults();

    expect(result).toEqual({ migrated: 2, skipped: 0 });
    expect(await StrategyInstance.findByKey('Breakout', 'XAUUSD')).toEqual(expect.objectContaining({
      enabled: true,
      paperEnabled: true,
      liveEnabled: false,
    }));
    expect(await StrategyInstance.findByKey('Momentum', 'USDJPY')).toEqual(expect.objectContaining({
      enabled: false,
      paperEnabled: false,
      liveEnabled: false,
    }));
  });

  test('live enabled can be updated without changing paper enabled', async () => {
    const { StrategyInstance } = loadStrategyInstanceModel({
      strategyRecords: [{ name: 'Breakout', enabled: true }],
      instanceRecords: [
        {
          _id: 'Breakout:XAUUSD',
          strategyName: 'Breakout',
          symbol: 'XAUUSD',
          parameters: {},
          enabled: true,
          paperEnabled: true,
          liveEnabled: false,
        },
      ],
    });

    await StrategyInstance.upsert('Breakout', 'XAUUSD', { liveEnabled: true });

    expect(await StrategyInstance.findByKey('Breakout', 'XAUUSD')).toEqual(expect.objectContaining({
      enabled: true,
      paperEnabled: true,
      liveEnabled: true,
    }));
  });

  test('live-only upsert for a missing assignment does not enable paper by default', async () => {
    const { StrategyInstance } = loadStrategyInstanceModel({
      strategyRecords: [{ name: 'Breakout', enabled: true }],
    });

    await StrategyInstance.upsert('Breakout', 'XAUUSD', { liveEnabled: true });

    expect(await StrategyInstance.findByKey('Breakout', 'XAUUSD')).toEqual(expect.objectContaining({
      strategyName: 'Breakout',
      symbol: 'XAUUSD',
      enabled: false,
      paperEnabled: false,
      liveEnabled: true,
    }));
  });

  test('migrateFromLegacy is idempotent and seeds empty runtime overrides per symbol', async () => {
    const strategyRecords = [
      {
        name: 'Breakout',
        symbols: ['XAUUSD', 'EURUSD'],
        parameters: { lookback_period: 20, body_multiplier: 1.2 },
        enabled: true,
      },
      {
        name: 'Momentum',
        symbols: ['USDJPY'],
        parameters: { ema_period: 34 },
        enabled: false,
      },
    ];
    const { StrategyInstance, records } = loadStrategyInstanceModel({ strategyRecords });

    const firstRun = await StrategyInstance.migrateFromLegacy();
    strategyRecords[0].parameters.lookback_period = 99;
    const secondRun = await StrategyInstance.migrateFromLegacy();

    expect(firstRun).toEqual({ migrated: 3, skipped: 0 });
    expect(secondRun).toEqual({ migrated: 0, skipped: 3 });
    expect(records).toHaveLength(3);
    expect(await StrategyInstance.findByKey('Breakout', 'XAUUSD')).toEqual(expect.objectContaining({
      parameters: {},
      enabled: true,
      paperEnabled: true,
      liveEnabled: false,
      newsBlackout: null,
      tradeManagement: null,
      executionPolicy: null,
    }));
    expect(await StrategyInstance.findByKey('Momentum', 'USDJPY')).toEqual(expect.objectContaining({
      parameters: {},
      enabled: false,
      paperEnabled: false,
      liveEnabled: false,
      newsBlackout: null,
      tradeManagement: null,
      executionPolicy: null,
    }));
  });
});
