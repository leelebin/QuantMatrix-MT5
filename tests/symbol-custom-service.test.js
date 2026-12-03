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

function loadService({ records = [], logics = {} } = {}) {
  jest.resetModules();

  const symbolCustomRecords = records.map((record) => ({ ...record }));
  const symbolCustomsDb = createSymbolCustomsDb(symbolCustomRecords);

  jest.doMock('../src/config/db', () => ({
    symbolCustomsDb,
  }));
  jest.doMock('../src/services/tradeExecutor', () => ({
    executeTrade: jest.fn(),
  }));
  jest.doMock('../src/services/riskManager', () => ({
    calculateLotSize: jest.fn(),
    calculatePositionSize: jest.fn(),
  }));
  jest.doMock('../src/symbolCustom/registry', () => ({
    isSymbolCustomRegistered: jest.fn((logicName) => (
      logicName === 'PLACEHOLDER_SYMBOL_CUSTOM' || Boolean(logics[logicName])
    )),
    getSymbolCustomLogic: jest.fn((logicName) => {
      const defaults = {
        PLACEHOLDER_SYMBOL_CUSTOM: {
          getDefaultParameterSchema: () => [],
          getDefaultParameters: () => ({}),
        },
      };
      return logics[logicName] || defaults[logicName] || null;
    }),
  }));

  const service = require('../src/services/symbolCustomService');
  const tradeExecutor = require('../src/services/tradeExecutor');
  const riskManager = require('../src/services/riskManager');
  const registry = require('../src/symbolCustom/registry');
  return {
    service,
    tradeExecutor,
    riskManager,
    registry,
    records: symbolCustomRecords,
  };
}

describe('symbolCustomService CRUD', () => {
  afterEach(() => {
    jest.dontMock('../src/config/db');
    jest.dontMock('../src/services/tradeExecutor');
    jest.dontMock('../src/services/riskManager');
    jest.dontMock('../src/symbolCustom/registry');
  });

  test('creates and lists SymbolCustom records', async () => {
    const { service } = loadService();

    const created = await service.createSymbolCustom({
      symbol: 'usdjpy',
      symbolCustomName: 'USDJPY_Custom_A',
      paperEnabled: true,
    });
    const rows = await service.listSymbolCustoms();

    expect(created.symbolCustom).toEqual(expect.objectContaining({
      _id: expect.any(String),
      symbol: 'USDJPY',
      symbolCustomName: 'USDJPY_Custom_A',
      paperEnabled: true,
      liveEnabled: false,
    }));
    expect(created.warnings).toEqual([]);
    expect(rows).toHaveLength(1);
    expect(rows[0].symbolCustomName).toBe('USDJPY_Custom_A');
  });

  test('gets by id and symbol', async () => {
    const { service } = loadService();
    const first = await service.createSymbolCustom({
      symbol: 'GBPJPY',
      symbolCustomName: 'GBPJPY_Custom_A',
    });
    await service.createSymbolCustom({
      symbol: 'GBPJPY',
      symbolCustomName: 'GBPJPY_Custom_B',
    });

    await expect(service.getSymbolCustom(first.symbolCustom._id)).resolves.toEqual(expect.objectContaining({
      symbolCustomName: 'GBPJPY_Custom_A',
    }));
    await expect(service.getSymbolCustomsBySymbol('gbpjpy')).resolves.toHaveLength(2);
  });

  test('updates, duplicates, and deletes a SymbolCustom record', async () => {
    const { service } = loadService();
    const created = await service.createSymbolCustom({
      symbol: 'AUDUSD',
      symbolCustomName: 'AUDUSD_Custom_A',
      parameters: { lookback: 20 },
    });

    const updated = await service.updateSymbolCustom(created.symbolCustom._id, {
      status: 'validated',
      parameters: { lookback: 34 },
    });
    const duplicated = await service.duplicateSymbolCustom(created.symbolCustom._id, {
      symbolCustomName: 'AUDUSD_Custom_A_Copy',
    });
    const removed = await service.deleteSymbolCustom(created.symbolCustom._id);
    const remaining = await service.listSymbolCustoms({ symbol: 'AUDUSD' });

    expect(updated.symbolCustom).toEqual(expect.objectContaining({
      status: 'validated',
      parameters: { lookback: 34 },
    }));
    expect(duplicated.symbolCustom).toEqual(expect.objectContaining({
      symbol: 'AUDUSD',
      symbolCustomName: 'AUDUSD_Custom_A_Copy',
      status: 'draft',
      liveEnabled: false,
      isPrimaryLive: false,
    }));
    expect(removed).toEqual(expect.objectContaining({
      _id: created.symbolCustom._id,
    }));
    expect(remaining).toHaveLength(1);
    expect(remaining[0]._id).toBe(duplicated.symbolCustom._id);
  });

  test('liveEnabled true is saved with live runtime safety warning and does not execute immediately', async () => {
    const { service, tradeExecutor } = loadService();

    const created = await service.createSymbolCustom({
      symbol: 'USDJPY',
      symbolCustomName: 'USDJPY_Live_Field_Only',
      liveEnabled: true,
    });

    expect(created.symbolCustom.liveEnabled).toBe(true);
    expect(created.warnings).toEqual([
      service.SYMBOL_CUSTOM_LIVE_RUNTIME_SAFETY_GATED,
    ]);
    expect(tradeExecutor.executeTrade).not.toHaveBeenCalled();
  });

  test('same symbol keeps only one live config: the older live config drops back to paper', async () => {
    const { service } = loadService();
    const first = await service.createSymbolCustom({
      symbol: 'USDJPY',
      symbolCustomName: 'USDJPY_Primary_A',
      status: 'live_ready',
      runMode: 'live',
    });
    const second = await service.createSymbolCustom({
      symbol: 'USDJPY',
      symbolCustomName: 'USDJPY_Primary_B',
      status: 'live_ready',
      runMode: 'live',
    });

    const rows = await service.getSymbolCustomsBySymbol('USDJPY');
    const liveRows = rows.filter((row) => row.runMode === 'live');

    expect(second.symbolCustom.runMode).toBe('live');
    expect(second.symbolCustom.isPrimaryLive).toBe(true);
    expect(liveRows).toHaveLength(1);
    expect(liveRows[0]._id).toBe(second.symbolCustom._id);
    const demoted = rows.find((row) => row._id === first.symbolCustom._id);
    expect(demoted.runMode).toBe('paper');
    expect(demoted.isPrimaryLive).toBe(false);
    expect(demoted.paperEnabled).toBe(true);
  });

  test('runMode live is refused unless status is validated or live_ready', async () => {
    const { service } = loadService();
    await expect(service.createSymbolCustom({
      symbol: 'USDJPY',
      symbolCustomName: 'USDJPY_Draft_Live',
      runMode: 'live',
    })).rejects.toMatchObject({ statusCode: 400 });

    const created = await service.createSymbolCustom({
      symbol: 'USDJPY',
      symbolCustomName: 'USDJPY_Paper',
      status: 'paper_testing',
      runMode: 'paper',
    });
    await expect(service.updateSymbolCustom(created.symbolCustom._id, { runMode: 'live' }))
      .rejects.toMatchObject({ statusCode: 400 });
    const promoted = await service.updateSymbolCustom(created.symbolCustom._id, { runMode: 'live', status: 'live_ready' });
    expect(promoted.symbolCustom).toEqual(expect.objectContaining({
      runMode: 'live',
      paperEnabled: true,
      liveEnabled: true,
      allowLive: true,
      isPrimaryLive: true,
    }));
  });

  test('switching a config to live demotes the previous live config for the same symbol', async () => {
    const { service } = loadService();
    const first = await service.createSymbolCustom({
      symbol: 'GBPJPY',
      symbolCustomName: 'GBPJPY_Primary_A',
      status: 'live_ready',
      runMode: 'live',
    });
    const second = await service.createSymbolCustom({
      symbol: 'GBPJPY',
      symbolCustomName: 'GBPJPY_Primary_B',
      status: 'validated',
    });

    await service.updateSymbolCustom(second.symbolCustom._id, { runMode: 'live' });
    const rows = await service.getSymbolCustomsBySymbol('GBPJPY');

    expect(rows.find((row) => row._id === second.symbolCustom._id).runMode).toBe('live');
    expect(rows.find((row) => row._id === first.symbolCustom._id).runMode).toBe('paper');
  });

  test('sync adds missing parameters and parameterSchema fields from registered logic', async () => {
    const { service } = loadService({
      records: [
        {
          _id: 'sc-sync',
          symbol: 'USDJPY',
          symbolCustomName: 'USDJPY_JPY_MACRO_REVERSAL_V1',
          logicName: 'TEST_LOGIC',
          status: 'draft',
          paperEnabled: false,
          liveEnabled: false,
          allowLive: false,
          isPrimaryLive: false,
          parameterSchema: [{ key: 'lookbackBars', type: 'number' }],
          parameters: { lookbackBars: 36 },
        },
      ],
      logics: {
        TEST_LOGIC: {
          getDefaultParameterSchema: () => [
            { key: 'lookbackBars', type: 'number', defaultValue: 36 },
            { key: 'enableBuy', type: 'boolean', defaultValue: true },
            { key: 'enableSell', type: 'boolean', defaultValue: true },
          ],
          getDefaultParameters: () => ({
            lookbackBars: 36,
            enableBuy: true,
            enableSell: true,
          }),
        },
      },
    });

    const result = await service.syncSymbolCustomSchemaFromLogic('sc-sync');

    expect(result.addedParameters).toEqual(['enableBuy', 'enableSell']);
    expect(result.keptParameters).toEqual(['lookbackBars']);
    expect(result.addedSchemaFields).toEqual(['enableBuy', 'enableSell']);
    expect(result.symbolCustom.parameters).toEqual({
      lookbackBars: 36,
      enableBuy: true,
      enableSell: true,
    });
    expect(result.symbolCustom.parameterSchema.map((field) => field.key)).toEqual([
      'lookbackBars',
      'enableBuy',
      'enableSell',
    ]);
    expect(result.symbolCustom.schemaSyncStatus.hasMissing).toBe(false);
  });

  test('sync does not overwrite existing parameter values or change execution flags', async () => {
    const { service } = loadService({
      records: [
        {
          _id: 'sc-guardrails',
          symbol: 'USDJPY',
          symbolCustomName: 'USDJPY_JPY_MACRO_REVERSAL_V1',
          logicName: 'TEST_LOGIC',
          status: 'validated',
          paperEnabled: true,
          liveEnabled: true,
          allowLive: true,
          isPrimaryLive: true,
          parameterSchema: [{ key: 'enableBuy', type: 'boolean' }],
          parameters: { enableBuy: false },
        },
      ],
      logics: {
        TEST_LOGIC: {
          getDefaultParameterSchema: () => [
            { key: 'enableBuy', type: 'boolean', defaultValue: true },
            { key: 'enableSell', type: 'boolean', defaultValue: true },
          ],
          getDefaultParameters: () => ({
            enableBuy: true,
            enableSell: true,
          }),
        },
      },
    });

    const result = await service.syncSymbolCustomSchemaFromLogic('sc-guardrails');

    expect(result.symbolCustom.parameters).toEqual({
      enableBuy: false,
      enableSell: true,
    });
    expect(result.symbolCustom).toEqual(expect.objectContaining({
      status: 'validated',
      paperEnabled: true,
      liveEnabled: true,
      allowLive: true,
      isPrimaryLive: true,
    }));
  });

  test('sync returns a clear error for unknown logic', async () => {
    const { service } = loadService({
      records: [
        {
          _id: 'sc-unknown',
          symbol: 'USDJPY',
          symbolCustomName: 'USDJPY_UNKNOWN',
          logicName: 'UNKNOWN_LOGIC',
          parameterSchema: [],
          parameters: {},
        },
      ],
    });

    await expect(service.syncSymbolCustomSchemaFromLogic('sc-unknown')).rejects.toEqual(expect.objectContaining({
      message: 'SYMBOL_CUSTOM_LOGIC_NOT_REGISTERED',
      statusCode: 400,
      reasonCode: 'SYMBOL_CUSTOM_LOGIC_NOT_REGISTERED',
    }));
  });

  test('placeholder sync works as a no-op', async () => {
    const { service } = loadService({
      records: [
        {
          _id: 'sc-placeholder',
          symbol: 'GBPJPY',
          symbolCustomName: 'GBPJPY_PLACEHOLDER',
          logicName: 'PLACEHOLDER_SYMBOL_CUSTOM',
          parameterSchema: [],
          parameters: {},
        },
      ],
    });

    const result = await service.syncSymbolCustomSchemaFromLogic('sc-placeholder');

    expect(result.addedParameters).toEqual([]);
    expect(result.keptParameters).toEqual([]);
    expect(result.addedSchemaFields).toEqual([]);
    expect(result.symbolCustom.parameters).toEqual({});
  });

  test('apply candidate parameters updates only matching parameters and preserves other values', async () => {
    const { service } = loadService({
      records: [
        {
          _id: 'sc-apply',
          symbol: 'USDJPY',
          symbolCustomName: 'USDJPY_JPY_MACRO_REVERSAL_V1',
          logicName: 'USDJPY_JPY_MACRO_REVERSAL_V1',
          status: 'draft',
          paperEnabled: false,
          liveEnabled: false,
          allowLive: false,
          isPrimaryLive: false,
          parameters: {
            lookbackBars: 36,
            enableBuy: true,
            enableSell: true,
            cooldownBars: 6,
          },
        },
      ],
    });

    const result = await service.applySymbolCustomCandidateParameters('sc-apply', 'buy_session_conservative', {
      enableBuy: true,
      enableSell: false,
      allowedUtcHours: '23,0,1,7,8,9,10',
      blockedUtcHours: '',
      cooldownBarsAfterAnyExit: 6,
      cooldownBarsAfterSL: 18,
      maxDailyLosses: 3,
      maxDailyTrades: 6,
    });

    expect(result.candidateName).toBe('buy_session_conservative');
    expect(result.symbolCustom.parameters).toEqual({
      lookbackBars: 36,
      enableBuy: true,
      enableSell: false,
      cooldownBars: 6,
      allowedUtcHours: '23,0,1,7,8,9,10',
      blockedUtcHours: '',
      cooldownBarsAfterAnyExit: 6,
      cooldownBarsAfterSL: 18,
      maxDailyLosses: 3,
      maxDailyTrades: 6,
    });
    expect(result.changedParameters).toEqual(expect.objectContaining({
      enableSell: { before: true, after: false },
      allowedUtcHours: { before: undefined, after: '23,0,1,7,8,9,10' },
    }));
    expect(result.unchangedParameters).toContain('enableBuy');
  });

  test('apply candidate parameters does not change execution flags or status', async () => {
    const { service } = loadService({
      records: [
        {
          _id: 'sc-flags',
          symbol: 'USDJPY',
          symbolCustomName: 'USDJPY_JPY_MACRO_REVERSAL_V1',
          status: 'research_only',
          paperEnabled: false,
          liveEnabled: false,
          allowLive: false,
          isPrimaryLive: false,
          parameters: { enableSell: true },
        },
      ],
    });

    const result = await service.applySymbolCustomCandidateParameters('sc-flags', 'buy_session_conservative', {
      enableSell: false,
      maxDailyTrades: 6,
    });

    expect(result.symbolCustom).toEqual(expect.objectContaining({
      status: 'research_only',
      paperEnabled: false,
      liveEnabled: false,
      allowLive: false,
      isPrimaryLive: false,
    }));
  });

  test('apply candidate parameters does not touch tradeExecutor or riskManager', async () => {
    const { service, tradeExecutor, riskManager } = loadService({
      records: [
        {
          _id: 'sc-safe',
          symbol: 'USDJPY',
          symbolCustomName: 'USDJPY_JPY_MACRO_REVERSAL_V1',
          parameters: {},
        },
      ],
    });

    await service.applySymbolCustomCandidateParameters('sc-safe', 'buy_session_conservative', {
      enableBuy: true,
      enableSell: false,
    });

    expect(tradeExecutor.executeTrade).not.toHaveBeenCalled();
    expect(riskManager.calculateLotSize).not.toHaveBeenCalled();
    expect(riskManager.calculatePositionSize).not.toHaveBeenCalled();
  });
});
