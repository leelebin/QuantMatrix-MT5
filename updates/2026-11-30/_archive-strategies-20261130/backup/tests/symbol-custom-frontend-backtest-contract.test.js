const fs = require('fs');
const path = require('path');

const {
  getDefaultSymbolCustomDrafts,
} = require('../src/config/defaultSymbolCustoms');
const {
  SYMBOL_CUSTOM_REGISTRY,
  getSymbolCustomLogic,
  isSymbolCustomRegistered,
} = require('../src/symbolCustom/registry');
const {
  normalizeDefaultDraftsForEnsure,
} = require('../src/services/symbolCustomSeedService');
const {
  PLACEHOLDER_SYMBOL_CUSTOM,
  buildSymbolCustomBacktestRequest,
  getSymbolCustomSelectionState,
  isBacktestEligibleSymbolCustom,
} = require('../public/js/backtestPageUtils');
const {
  serializeBacktestPayload,
} = require('../public/js/symbolCustomManager');

const NON_EXECUTABLE_RESEARCH_IDENTITIES = Object.freeze([
  'NAS100_US30_RELATIVE_DISLOCATION_V1',
  'NAS100_US30_RELATIVE_DISLOCATION_EXPLORATORY_20260726',
  'XBRUSD_XTIUSD_BENCHMARK_SPREAD_DISLOCATION_EXPLORATORY_20260727',
]);

const RUNTIME_FLAG_NAMES = Object.freeze([
  'paperEnabled',
  'liveEnabled',
  'allowLive',
  'isPrimaryLive',
]);

const SYMBOL_CUSTOM_LOGICS_DIRECTORY = path.join(
  __dirname,
  '..',
  'src',
  'symbolCustom',
  'logics'
);
const NON_CONCRETE_LOGIC_FILES = Object.freeze([
  'IndexOpeningRangeMomentumBase.js',
  'OilBreakoutRetestBase.js',
]);
const REJECTED_RESEARCH_DISPLAY_PREFIX = /^\[(?:Rejected Research|Permanent Reject)\]/;
const REJECTED_RESEARCH_EVIDENCE_MARKER = 'REJECTED_RESEARCH_IDENTITY';
const EXPECTED_REJECTED_RESEARCH_DEFAULT_COUNT = 9;

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function effectiveLogicName(draft = {}) {
  return draft.logicName || draft.registryLogicName || draft.symbolCustomName;
}

const defaultDrafts = getDefaultSymbolCustomDrafts();
const executableDrafts = defaultDrafts.filter(
  (draft) => effectiveLogicName(draft) !== PLACEHOLDER_SYMBOL_CUSTOM
);
const placeholderDrafts = defaultDrafts.filter(
  (draft) => effectiveLogicName(draft) === PLACEHOLDER_SYMBOL_CUSTOM
);

describe('all default SymbolCustom drafts share the frontend backtest contract', () => {
  test('every concrete logic module is registered under its exported identity', () => {
    const logicFiles = fs.readdirSync(SYMBOL_CUSTOM_LOGICS_DIRECTORY)
      .filter((fileName) => fileName.endsWith('.js'))
      .sort();
    const excludedFiles = logicFiles.filter((fileName) => (
      NON_CONCRETE_LOGIC_FILES.includes(fileName)
    ));
    const concreteLogicFiles = logicFiles.filter((fileName) => (
      !NON_CONCRETE_LOGIC_FILES.includes(fileName)
    ));
    const registryEntries = Object.entries(SYMBOL_CUSTOM_REGISTRY);

    expect(excludedFiles).toEqual([...NON_CONCRETE_LOGIC_FILES].sort());
    expect(concreteLogicFiles).toHaveLength(registryEntries.length);

    concreteLogicFiles.forEach((fileName) => {
      const ExportedConstructor = require(path.join(
        SYMBOL_CUSTOM_LOGICS_DIRECTORY,
        fileName
      ));
      const matchingEntries = registryEntries.filter(([, RegistryConstructor]) => (
        RegistryConstructor === ExportedConstructor
      ));

      expect(typeof ExportedConstructor).toBe('function');
      expect(matchingEntries).toHaveLength(1);

      const [[identity, RegistryConstructor]] = matchingEntries;
      expect(RegistryConstructor).toBe(ExportedConstructor);
      expect(ExportedConstructor[identity]).toBe(identity);
    });
  });

  test('default identities are unique and every configured logic resolves through the registry', () => {
    const configuredNames = defaultDrafts.map((draft) => draft.symbolCustomName);

    expect(new Set(configuredNames).size).toBe(configuredNames.length);
    expect(executableDrafts.length).toBeGreaterThan(0);
    expect(placeholderDrafts.length).toBeGreaterThan(0);

    defaultDrafts.forEach((draft) => {
      if (draft.logicName && draft.registryLogicName) {
        expect(draft.logicName).toBe(draft.registryLogicName);
      }
      const logicName = effectiveLogicName(draft);

      expect(logicName).toEqual(expect.any(String));
      expect(isSymbolCustomRegistered(logicName)).toBe(true);
      expect(getSymbolCustomLogic(logicName)).toBeTruthy();
    });
  });

  test('rejected executable defaults retain explicit frontend and evidence labels', () => {
    const rejectedDefaults = defaultDrafts.filter((draft) => (
      REJECTED_RESEARCH_DISPLAY_PREFIX.test(String(draft.displayName || ''))
      || String(draft.designNotes || '').includes(REJECTED_RESEARCH_EVIDENCE_MARKER)
    ));

    expect(rejectedDefaults).toHaveLength(EXPECTED_REJECTED_RESEARCH_DEFAULT_COUNT);
    rejectedDefaults.forEach((draft) => {
      expect(effectiveLogicName(draft)).not.toBe(PLACEHOLDER_SYMBOL_CUSTOM);
      expect(String(draft.displayName || '')).toMatch(REJECTED_RESEARCH_DISPLAY_PREFIX);
      expect(String(draft.designNotes || '')).toContain(REJECTED_RESEARCH_EVIDENCE_MARKER);
    });
  });

  test('backtest-only ensure normalizes copied defaults without mutating source runtime state', () => {
    const sourceSnapshot = clone(defaultDrafts);
    const normalized = normalizeDefaultDraftsForEnsure(defaultDrafts, {
      backtestOnly: true,
    });

    expect(normalized).toHaveLength(defaultDrafts.length);
    normalized.forEach((record, index) => {
      expect(record).not.toBe(defaultDrafts[index]);
      expect(record.status).toBe('draft');
      RUNTIME_FLAG_NAMES.forEach((flagName) => {
        expect(record[flagName]).toBe(false);
      });
    });
    expect(defaultDrafts).toEqual(sourceSnapshot);
  });

  test.each(executableDrafts.map((draft) => [draft.symbolCustomName, draft]))(
    '%s is selectable and builds both historical payloads without changing stored state',
    (symbolCustomName, draft) => {
      const draftSnapshot = clone(draft);
      const persistedRecord = {
        ...clone(draft),
        _id: `persisted-${symbolCustomName}`,
        schemaSyncStatus: {
          registered: true,
        },
        parameters: {
          ...(clone(draft.parameters || {})),
          enabled: false,
        },
      };
      const persistedSnapshot = clone(persistedRecord);

      expect(effectiveLogicName(persistedRecord)).not.toBe(PLACEHOLDER_SYMBOL_CUSTOM);
      expect(isBacktestEligibleSymbolCustom(persistedRecord)).toBe(true);

      const selection = getSymbolCustomSelectionState(
        [persistedRecord],
        persistedRecord._id
      );
      expect(selection).toEqual(expect.objectContaining({
        rows: [persistedRecord],
        selectedRecord: persistedRecord,
        runEnabled: true,
        warning: '',
      }));

      const pageRequest = buildSymbolCustomBacktestRequest(persistedRecord, {
        startDate: '2026-01-01',
        endDate: '2026-02-01',
        initialBalance: '100000',
      });
      expect(pageRequest.endpoint).toBe(
        `/api/symbol-customs/${encodeURIComponent(persistedRecord._id)}/backtest`
      );
      expect(pageRequest.payload).toEqual(expect.objectContaining({
        startDate: '2026-01-01',
        endDate: '2026-02-01',
        initialBalance: 100000,
        parameters: {
          ...persistedSnapshot.parameters,
          enabled: true,
          backtestEnabledOverride: true,
        },
        options: expect.objectContaining({
          useHistoricalCandles: true,
        }),
      }));

      const managerRequest = serializeBacktestPayload({
        record: persistedRecord,
        startDate: '2026-01-01',
        endDate: '2026-02-01',
        initialBalance: '100000',
        useHistoricalCandles: true,
      });
      expect(managerRequest.valid).toBe(true);
      expect(managerRequest.payload).toEqual(expect.objectContaining({
        startDate: '2026-01-01',
        endDate: '2026-02-01',
        initialBalance: 100000,
        parameters: {
          ...persistedSnapshot.parameters,
          enabled: true,
          backtestEnabledOverride: true,
        },
        options: expect.objectContaining({
          useHistoricalCandles: true,
        }),
      }));

      [pageRequest.payload, managerRequest.payload].forEach((payload) => {
        RUNTIME_FLAG_NAMES.forEach((flagName) => {
          expect(payload).not.toHaveProperty(flagName);
        });
      });
      RUNTIME_FLAG_NAMES.forEach((flagName) => {
        expect(persistedRecord[flagName]).toBe(persistedSnapshot[flagName]);
      });
      expect(persistedRecord).toEqual(persistedSnapshot);
      expect(draft).toEqual(draftSnapshot);
    }
  );

  test.each(placeholderDrafts.map((draft) => [draft.symbolCustomName, draft]))(
    '%s remains a non-selectable placeholder',
    (_symbolCustomName, draft) => {
      const persistedRecord = {
        ...clone(draft),
        _id: `persisted-${draft.symbolCustomName}`,
        schemaSyncStatus: {
          registered: true,
        },
      };

      expect(getSymbolCustomSelectionState(
        [persistedRecord],
        persistedRecord._id
      )).toEqual(expect.objectContaining({
        rows: [],
        selectedRecord: null,
        runEnabled: false,
        warning: 'Placeholder only. No active backtest logic.',
      }));
    }
  );

  test.each(NON_EXECUTABLE_RESEARCH_IDENTITIES)(
    '%s remains outside registry and default drafts',
    (identity) => {
      expect(isSymbolCustomRegistered(identity)).toBe(false);
      expect(defaultDrafts.some((draft) => (
        draft.symbolCustomName === identity
        || effectiveLogicName(draft) === identity
      ))).toBe(false);
    }
  );

  test('the generated endpoint is mounted on the formal SymbolCustom backtest route', () => {
    const routesSource = fs.readFileSync(
      path.join(__dirname, '..', 'src', 'routes', 'symbolCustomRoutes.js'),
      'utf8'
    );
    const serverSource = fs.readFileSync(
      path.join(__dirname, '..', 'src', 'server.js'),
      'utf8'
    );

    expect(routesSource).toMatch(
      /router\.post\(\s*['"]\/:id\/backtest['"]\s*,\s*runBacktest\s*\)/
    );
    expect(serverSource).toMatch(
      /app\.use\(\s*['"]\/api\/symbol-customs['"]\s*,\s*symbolCustomRoutes\s*\)/
    );
  });
});
