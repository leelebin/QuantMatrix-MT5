const {
  getDefaultSymbolCustomDrafts,
} = require('../src/config/defaultSymbolCustoms');
const {
  getSymbolCustomLogic,
  isSymbolCustomRegistered,
} = require('../src/symbolCustom/registry');
const {
  buildSymbolCustomBacktestRequest,
  getSymbolCustomSelectionState,
  isBacktestEligibleSymbolCustom,
} = require('../public/js/backtestPageUtils');
const {
  serializeBacktestPayload,
} = require('../public/js/symbolCustomManager');

const REJECTED_RESEARCH_LOGIC_NAMES = [
  'XAUUSD_M15_SQUEEZE_EXPANSION_V1',
  'XAUUSD_M15_DONCHIAN_TREND_BREAKOUT_V1',
  'XAUUSD_PRIOR_DAY_COMPRESSION_BREAKOUT_V1',
  'XAUUSD_PRIOR_DAY_FALSE_BREAK_FADE_V1',
  'XAUUSD_LONDON_OPENING_RANGE_FADE_V1',
  'XAUUSD_LONDON_OPENING_RANGE_BREAKOUT_V1',
  'XAUUSD_ASIA_REOPEN_GAP_CONTINUATION_V1',
  'XAUUSD_OVERNIGHT_BULL_CARRY_V1',
];

const NO_CODE_RESEARCH_IDENTITIES = [
  'NAS100_US30_RELATIVE_DISLOCATION_V1',
  'NAS100_US30_RELATIVE_DISLOCATION_EXPLORATORY_20260726',
];

describe('rejected XAUUSD research draft visibility', () => {
  const draftsByName = new Map(
    getDefaultSymbolCustomDrafts().map((draft) => [draft.symbolCustomName, draft])
  );

  test.each(REJECTED_RESEARCH_LOGIC_NAMES)(
    '%s is discoverable and runnable without changing stored runtime flags',
    (logicName) => {
      const draft = draftsByName.get(logicName);
      const persistedRecord = {
        ...draft,
        _id: `record-${logicName}`,
        schemaSyncStatus: { registered: true },
      };

      expect(isSymbolCustomRegistered(logicName)).toBe(true);
      expect(getSymbolCustomLogic(logicName)).toBeTruthy();
      expect(draft).toEqual(expect.objectContaining({
        status: 'draft',
        paperEnabled: false,
        liveEnabled: false,
        allowLive: false,
        isPrimaryLive: false,
        parameters: expect.objectContaining({ enabled: false }),
      }));
      expect(isBacktestEligibleSymbolCustom(persistedRecord)).toBe(true);
      expect(getSymbolCustomSelectionState([persistedRecord], persistedRecord._id))
        .toEqual(expect.objectContaining({
          selectedRecord: expect.objectContaining({ _id: persistedRecord._id }),
          runEnabled: true,
          warning: '',
        }));

      const mainBacktestRequest = buildSymbolCustomBacktestRequest(persistedRecord, {
        startDate: '2026-01-01',
        endDate: '2026-02-01',
        initialBalance: '100000',
      });
      expect(mainBacktestRequest.endpoint)
        .toBe(`/api/symbol-customs/${encodeURIComponent(persistedRecord._id)}/backtest`);
      expect(mainBacktestRequest.payload.parameters).toEqual(expect.objectContaining({
        enabled: true,
        backtestEnabledOverride: true,
      }));

      const managerBacktestRequest = serializeBacktestPayload({
        record: persistedRecord,
        startDate: '2026-01-01',
        endDate: '2026-02-01',
        initialBalance: '100000',
        useHistoricalCandles: true,
      });
      expect(managerBacktestRequest.valid).toBe(true);
      expect(managerBacktestRequest.payload.parameters).toEqual(expect.objectContaining({
        enabled: true,
        backtestEnabledOverride: true,
      }));

      expect(draft.parameters.enabled).toBe(false);
      expect(draft.paperEnabled).toBe(false);
      expect(draft.liveEnabled).toBe(false);
      expect(draft.allowLive).toBe(false);
      expect(draft.isPrimaryLive).toBe(false);
    }
  );

  test.each(REJECTED_RESEARCH_LOGIC_NAMES)(
    '%s remains fail-closed for direct live analysis',
    (logicName) => {
      const logic = getSymbolCustomLogic(logicName);
      const result = logic.analyze({
        scope: 'live',
        symbol: 'XAUUSD',
        parameters: {
          ...logic.getDefaultParameters(),
          enabled: true,
        },
      });

      expect(result).toEqual(expect.objectContaining({
        signal: 'NONE',
        status: 'BLOCKED',
        reasonCode: 'SYMBOL_CUSTOM_LIVE_NOT_SUPPORTED',
      }));
    }
  );

  test.each(NO_CODE_RESEARCH_IDENTITIES)(
    '%s is not misrepresented as an executable SymbolCustom',
    (identity) => {
      expect(isSymbolCustomRegistered(identity)).toBe(false);
      expect(draftsByName.has(identity)).toBe(false);
    }
  );
});
