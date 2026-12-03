const BaseSymbolCustom = require('../src/symbolCustom/BaseSymbolCustom');
const PlaceholderSymbolCustom = require('../src/symbolCustom/logics/PlaceholderSymbolCustom');
const XauusdM15SqueezeExpansionV1 = require('../src/symbolCustom/logics/XauusdM15SqueezeExpansionV1');
const XagusdVolTargetTrendV1 = require('../src/symbolCustom/logics/XagusdVolTargetTrendV1');
const Nas100IndexOpeningRangeMomentumV4 = require('../src/symbolCustom/logics/Nas100IndexOpeningRangeMomentumV4');
const Us30ProbabilityRangeScalperV1 = require('../src/symbolCustom/logics/Us30ProbabilityRangeScalperV1');
const { getInstrument } = require('../src/config/instruments');
const { getDefaultSymbolCustomDrafts } = require('../src/config/defaultSymbolCustoms');
const {
  SYMBOL_CUSTOM_REGISTRY,
  getSymbolCustomLogic,
  listRegisteredSymbolCustomLogics,
  isSymbolCustomRegistered,
} = require('../src/symbolCustom/registry');

const XAUUSD_REJECTED_RESEARCH_LOGICS = [
  ['XAUUSD_M15_SQUEEZE_EXPANSION_V1', XauusdM15SqueezeExpansionV1],
];

describe('SymbolCustom registry framework', () => {
  test('BaseSymbolCustom default analyze returns NONE', () => {
    const logic = new BaseSymbolCustom({
      name: 'BASE_TEST',
      symbol: 'USDJPY',
    });

    expect(logic.analyze()).toEqual({
      signal: 'NONE',
      reason: 'BaseSymbolCustom does not implement analyze()',
      symbolCustomName: 'BASE_TEST',
      symbol: 'USDJPY',
    });
  });

  test('PlaceholderSymbolCustom analyze returns NONE and never BUY/SELL', () => {
    const logic = new PlaceholderSymbolCustom({ symbol: 'GBPJPY' });
    const result = logic.analyze();

    expect(result).toEqual({
      signal: 'NONE',
      reason: 'Placeholder SymbolCustom has no active trading logic',
      symbolCustomName: 'PLACEHOLDER_SYMBOL_CUSTOM',
      symbol: 'GBPJPY',
    });
    expect(result.signal).not.toBe('BUY');
    expect(result.signal).not.toBe('SELL');
  });

  test('registry can find PLACEHOLDER_SYMBOL_CUSTOM', () => {
    const logic = getSymbolCustomLogic('PLACEHOLDER_SYMBOL_CUSTOM');

    expect(logic).toBeInstanceOf(PlaceholderSymbolCustom);
    expect(logic.name).toBe('PLACEHOLDER_SYMBOL_CUSTOM');
    expect(isSymbolCustomRegistered('PLACEHOLDER_SYMBOL_CUSTOM')).toBe(true);
    expect(SYMBOL_CUSTOM_REGISTRY.PLACEHOLDER_SYMBOL_CUSTOM).toBe(PlaceholderSymbolCustom);
  });

  test.each(XAUUSD_REJECTED_RESEARCH_LOGICS)(
    'registry exposes %s for historical replay',
    (logicName, LogicClass) => {
      const logic = getSymbolCustomLogic(logicName);

      expect(logic).toBeInstanceOf(LogicClass);
      expect(logic.name).toBe(logicName);
      expect(isSymbolCustomRegistered(logicName)).toBe(true);
      expect(SYMBOL_CUSTOM_REGISTRY[logicName]).toBe(LogicClass);
    }
  );

  test('registry can find XAGUSD_VOL_TARGET_TREND_V1', () => {
    const logic = getSymbolCustomLogic('XAGUSD_VOL_TARGET_TREND_V1');

    expect(logic).toBeInstanceOf(XagusdVolTargetTrendV1);
    expect(logic.name).toBe('XAGUSD_VOL_TARGET_TREND_V1');
    expect(isSymbolCustomRegistered('XAGUSD_VOL_TARGET_TREND_V1')).toBe(true);
    expect(SYMBOL_CUSTOM_REGISTRY.XAGUSD_VOL_TARGET_TREND_V1).toBe(XagusdVolTargetTrendV1);
  });

  test('registry can find NAS100 opening range momentum V4', () => {
    const nas100V4Logic = getSymbolCustomLogic('NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4');

    expect(nas100V4Logic).toBeInstanceOf(Nas100IndexOpeningRangeMomentumV4);
    expect(nas100V4Logic.name).toBe('NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4');
    expect(isSymbolCustomRegistered('NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4')).toBe(true);
  });

  test('registry can find US30 probability range scalper candidate', () => {
    const logic = getSymbolCustomLogic('US30_PROBABILITY_RANGE_SCALPER_V1');

    expect(logic).toBeInstanceOf(Us30ProbabilityRangeScalperV1);
    expect(logic.name).toBe('US30_PROBABILITY_RANGE_SCALPER_V1');
    expect(isSymbolCustomRegistered('US30_PROBABILITY_RANGE_SCALPER_V1')).toBe(true);
    expect(SYMBOL_CUSTOM_REGISTRY.US30_PROBABILITY_RANGE_SCALPER_V1).toBe(Us30ProbabilityRangeScalperV1);
  });

  test('registry returns null for an unknown name', () => {
    expect(getSymbolCustomLogic('UNKNOWN_SYMBOL_CUSTOM')).toBeNull();
    expect(isSymbolCustomRegistered('UNKNOWN_SYMBOL_CUSTOM')).toBe(false);
  });

  test('listRegisteredSymbolCustomLogics returns an array', () => {
    const registered = listRegisteredSymbolCustomLogics();

    expect(Array.isArray(registered)).toBe(true);
    expect(registered).toEqual(expect.arrayContaining([
      { name: 'PLACEHOLDER_SYMBOL_CUSTOM' },
      { name: 'XAUUSD_M15_SQUEEZE_EXPANSION_V1' },
      { name: 'XAGUSD_VOL_TARGET_TREND_V1' },
      { name: 'NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4' },
      { name: 'US30_PROBABILITY_RANGE_SCALPER_V1' },
    ]));
  });

  test('default SymbolCustom drafts all resolve to broker sizing metadata', () => {
    const drafts = getDefaultSymbolCustomDrafts();

    drafts.forEach((draft) => {
      const instrument = getInstrument(draft.symbol);
      expect(instrument).toEqual(expect.objectContaining({
        minLot: expect.any(Number),
        lotStep: expect.any(Number),
        contractSize: expect.any(Number),
      }));
      expect(instrument.minLot).toBeGreaterThan(0);
      expect(instrument.lotStep).toBeGreaterThan(0);
      expect(instrument.contractSize).toBeGreaterThan(0);
    });
  });

  test('registered non-placeholder SymbolCustom logics are backed by configured default symbols', () => {
    const draftsByLogic = new Map(
      getDefaultSymbolCustomDrafts().map((draft) => [draft.logicName || draft.registryLogicName, draft])
    );

    Object.keys(SYMBOL_CUSTOM_REGISTRY)
      .filter((logicName) => logicName !== 'PLACEHOLDER_SYMBOL_CUSTOM')
      .forEach((logicName) => {
        const draft = draftsByLogic.get(logicName);
        expect(draft).toBeTruthy();
        expect(getInstrument(draft.symbol)).toBeTruthy();
      });
  });
});
