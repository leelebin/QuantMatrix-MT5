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
  const { PLACEHOLDER_SYMBOL_CUSTOM } = require('../src/symbolCustom/logics/PlaceholderSymbolCustom');
  const {
    USDJPY_JPY_MACRO_REVERSAL_V1,
    USDJPY_JPY_MACRO_REVERSAL_V1_VERSION,
  } = require('../src/symbolCustom/logics/UsdjpyJpyMacroReversalV1');
  const {
    XAUUSD_VOLUME_FLOW_BREAKOUT_NY_V1,
    XAUUSD_VOLUME_FLOW_BREAKOUT_NY_V1_VERSION,
  } = require('../src/symbolCustom/logics/XauusdVolumeFlowBreakoutNyV1');
  const {
    XAUUSD_MICROSTRUCTURE_SCALP_V1,
    XAUUSD_MICROSTRUCTURE_SCALP_V1_VERSION,
  } = require('../src/symbolCustom/logics/XauusdMicrostructureScalpV1');
  const {
    XAUUSD_EMA50_PULLBACK_TREND_V1,
    XAUUSD_EMA50_PULLBACK_TREND_V1_VERSION,
  } = require('../src/symbolCustom/logics/XauusdEma50PullbackTrendV1');
  const {
    XAUUSD_VOLUME_PROFILE_STRATEGY_V1,
    XAUUSD_VOLUME_PROFILE_STRATEGY_V1_VERSION,
  } = require('../src/symbolCustom/logics/XauusdVolumeProfileStrategyV1');
  const {
    XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1,
    XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1_VERSION,
  } = require('../src/symbolCustom/logics/XauusdAsiaRangeBreakoutLnNyV1');
  const {
    XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1,
    XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1_VERSION,
  } = require('../src/symbolCustom/logics/XauusdLiquidityProbabilityScalpV1');
  const {
    XAUUSD_PROBABILITY_RANGE_SCALPER_V1,
    XAUUSD_PROBABILITY_RANGE_SCALPER_V1_VERSION,
  } = require('../src/symbolCustom/logics/XauusdProbabilityRangeScalperV1');
  const {
    XAUUSD_BALANCED_SESSION_VWAP_REVERSION_V1,
    XAUUSD_BALANCED_SESSION_VWAP_REVERSION_V1_VERSION,
  } = require('../src/symbolCustom/logics/XauusdBalancedSessionVwapReversionV1');
  const {
    XAUUSD_BULLISH_BUTTERFLY_D_CONFIRM_V1,
    XAUUSD_BULLISH_BUTTERFLY_D_CONFIRM_V1_VERSION,
  } = require('../src/symbolCustom/logics/XauusdBullishButterflyDConfirmV1');
  const {
    XTIUSD_OIL_BREAKOUT_RETEST_V1,
    XTIUSD_OIL_BREAKOUT_RETEST_V1_VERSION,
  } = require('../src/symbolCustom/logics/XtiusdOilBreakoutRetestV1');
  const {
    XTIUSD_OIL_REGIME_COMBO_V2,
    XTIUSD_OIL_REGIME_COMBO_V2_VERSION,
  } = require('../src/symbolCustom/logics/XtiusdOilRegimeComboV2');
  const {
    XBRUSD_OIL_BREAKOUT_RETEST_V1,
    XBRUSD_OIL_BREAKOUT_RETEST_V1_VERSION,
  } = require('../src/symbolCustom/logics/XbrusdOilBreakoutRetestV1');
  const {
    XBRUSD_OIL_LONG_RETEST_SESSION_V2,
    XBRUSD_OIL_LONG_RETEST_SESSION_V2_VERSION,
  } = require('../src/symbolCustom/logics/XbrusdOilLongRetestSessionV2');
  const {
    XAGUSD_VOL_TARGET_TREND_V1,
    XAGUSD_VOL_TARGET_TREND_V1_VERSION,
  } = require('../src/symbolCustom/logics/XagusdVolTargetTrendV1');
  const {
    XAGUSD_TREND_PULLBACK_CONTINUATION_V1,
    XAGUSD_TREND_PULLBACK_CONTINUATION_V1_VERSION,
  } = require('../src/symbolCustom/logics/XagusdTrendPullbackContinuationV1');
  const {
    US30_INDEX_OPENING_RANGE_MOMENTUM_V1,
    US30_INDEX_OPENING_RANGE_MOMENTUM_V1_VERSION,
  } = require('../src/symbolCustom/logics/Us30IndexOpeningRangeMomentumV1');
  const {
    NAS100_INDEX_OPENING_RANGE_MOMENTUM_V1,
    NAS100_INDEX_OPENING_RANGE_MOMENTUM_V1_VERSION,
  } = require('../src/symbolCustom/logics/Nas100IndexOpeningRangeMomentumV1');
  const {
    NAS100_INDEX_OPENING_RANGE_MOMENTUM_V2,
    NAS100_INDEX_OPENING_RANGE_MOMENTUM_V2_VERSION,
  } = require('../src/symbolCustom/logics/Nas100IndexOpeningRangeMomentumV2');
  const {
    NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3,
    NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3_VERSION,
  } = require('../src/symbolCustom/logics/Nas100IndexOpeningRangeMomentumV3');
  const {
    NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4,
    NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4_VERSION,
  } = require('../src/symbolCustom/logics/Nas100IndexOpeningRangeMomentumV4');
  const {
    NAS100_VWAP_MEAN_REVERSION_V1,
    NAS100_VWAP_MEAN_REVERSION_V1_VERSION,
  } = require('../src/symbolCustom/logics/Nas100VwapMeanReversionV1');
  const {
    NAS100_PROBABILITY_MOMENTUM_SCALPER_V1,
    NAS100_PROBABILITY_MOMENTUM_SCALPER_V1_VERSION,
  } = require('../src/symbolCustom/logics/Nas100ProbabilityMomentumScalperV1');
  const {
    US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V1,
    US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V1_VERSION,
  } = require('../src/symbolCustom/logics/Us30OpeningRangeFailedBreakoutFadeV1');
  const {
    US30_M15_TREND_PULLBACK_V1,
    US30_M15_TREND_PULLBACK_V1_VERSION,
  } = require('../src/symbolCustom/logics/Us30M15TrendPullbackV1');

  return {
    seedService,
    records: symbolCustomRecords,
    symbolCustomsDb,
    PLACEHOLDER_SYMBOL_CUSTOM,
    USDJPY_JPY_MACRO_REVERSAL_V1,
    USDJPY_JPY_MACRO_REVERSAL_V1_VERSION,
    XAUUSD_VOLUME_FLOW_BREAKOUT_NY_V1,
    XAUUSD_VOLUME_FLOW_BREAKOUT_NY_V1_VERSION,
    XAUUSD_MICROSTRUCTURE_SCALP_V1,
    XAUUSD_MICROSTRUCTURE_SCALP_V1_VERSION,
    XAUUSD_EMA50_PULLBACK_TREND_V1,
    XAUUSD_EMA50_PULLBACK_TREND_V1_VERSION,
    XAUUSD_VOLUME_PROFILE_STRATEGY_V1,
    XAUUSD_VOLUME_PROFILE_STRATEGY_V1_VERSION,
    XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1,
    XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1_VERSION,
    XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1,
    XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1_VERSION,
    XAUUSD_PROBABILITY_RANGE_SCALPER_V1,
    XAUUSD_PROBABILITY_RANGE_SCALPER_V1_VERSION,
    XAUUSD_BALANCED_SESSION_VWAP_REVERSION_V1,
    XAUUSD_BALANCED_SESSION_VWAP_REVERSION_V1_VERSION,
    XAUUSD_BULLISH_BUTTERFLY_D_CONFIRM_V1,
    XAUUSD_BULLISH_BUTTERFLY_D_CONFIRM_V1_VERSION,
    XTIUSD_OIL_BREAKOUT_RETEST_V1,
    XTIUSD_OIL_BREAKOUT_RETEST_V1_VERSION,
    XTIUSD_OIL_REGIME_COMBO_V2,
    XTIUSD_OIL_REGIME_COMBO_V2_VERSION,
    XBRUSD_OIL_BREAKOUT_RETEST_V1,
    XBRUSD_OIL_BREAKOUT_RETEST_V1_VERSION,
    XBRUSD_OIL_LONG_RETEST_SESSION_V2,
    XBRUSD_OIL_LONG_RETEST_SESSION_V2_VERSION,
    XAGUSD_VOL_TARGET_TREND_V1,
    XAGUSD_VOL_TARGET_TREND_V1_VERSION,
    XAGUSD_TREND_PULLBACK_CONTINUATION_V1,
    XAGUSD_TREND_PULLBACK_CONTINUATION_V1_VERSION,
    US30_INDEX_OPENING_RANGE_MOMENTUM_V1,
    US30_INDEX_OPENING_RANGE_MOMENTUM_V1_VERSION,
    NAS100_INDEX_OPENING_RANGE_MOMENTUM_V1,
    NAS100_INDEX_OPENING_RANGE_MOMENTUM_V1_VERSION,
    NAS100_INDEX_OPENING_RANGE_MOMENTUM_V2,
    NAS100_INDEX_OPENING_RANGE_MOMENTUM_V2_VERSION,
    NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3,
    NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3_VERSION,
    NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4,
    NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4_VERSION,
    NAS100_VWAP_MEAN_REVERSION_V1,
    NAS100_VWAP_MEAN_REVERSION_V1_VERSION,
    NAS100_PROBABILITY_MOMENTUM_SCALPER_V1,
    NAS100_PROBABILITY_MOMENTUM_SCALPER_V1_VERSION,
    US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V1,
    US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V1_VERSION,
    US30_M15_TREND_PULLBACK_V1,
    US30_M15_TREND_PULLBACK_V1_VERSION,
  };
}

describe('symbolCustomSeedService', () => {
  afterEach(() => {
    jest.dontMock('../src/config/db');
  });

  test('ensureDefaultSymbolCustomDrafts creates 40 default records', async () => {
    const { seedService, records } = loadSeedService();

    const result = await seedService.ensureDefaultSymbolCustomDrafts();

    expect(result.createdCount).toBe(40);
    expect(result.existingCount).toBe(0);
    expect(records).toHaveLength(40);
    expect(records.map((record) => record.symbolCustomName).sort()).toEqual([
      'AUDUSD_SESSION_PULLBACK_V1',
      'GBPJPY_VOLATILITY_BREAKOUT_V1',
      'NAS100_INDEX_OPENING_RANGE_MOMENTUM_V1',
      'NAS100_INDEX_OPENING_RANGE_MOMENTUM_V2',
      'NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3',
      'NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4',
      'NAS100_PROBABILITY_MOMENTUM_SCALPER_V1',
      'NAS100_TREND_PULLBACK_CONTINUATION_V1',
      'NAS100_VWAP_MEAN_REVERSION_V1',
      'US30_INDEX_OPENING_RANGE_MOMENTUM_V1',
      'US30_M15_TREND_PULLBACK_V1',
      'US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V1',
      'US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V2',
      'US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V3',
      'US30_PROBABILITY_RANGE_SCALPER_V1',
      'USDJPY_JPY_MACRO_REVERSAL_V1',
      'XAGUSD_TREND_PULLBACK_CONTINUATION_V1',
      'XAGUSD_VOL_TARGET_TREND_V1',
      'XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1',
      'XAUUSD_ASIA_REOPEN_GAP_CONTINUATION_V1',
      'XAUUSD_BALANCED_SESSION_VWAP_REVERSION_V1',
      'XAUUSD_BULLISH_BUTTERFLY_D_CONFIRM_V1',
      'XAUUSD_EMA50_PULLBACK_TREND_V1',
      'XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1',
      'XAUUSD_LONDON_OPENING_RANGE_BREAKOUT_V1',
      'XAUUSD_LONDON_OPENING_RANGE_FADE_V1',
      'XAUUSD_M15_DONCHIAN_TREND_BREAKOUT_V1',
      'XAUUSD_M15_SQUEEZE_EXPANSION_V1',
      'XAUUSD_MICROSTRUCTURE_SCALP_V1',
      'XAUUSD_OVERNIGHT_BULL_CARRY_V1',
      'XAUUSD_PRIOR_DAY_COMPRESSION_BREAKOUT_V1',
      'XAUUSD_PRIOR_DAY_FALSE_BREAK_FADE_V1',
      'XAUUSD_PROBABILITY_RANGE_SCALPER_V1',
      'XAUUSD_VOLUME_FLOW_BREAKOUT_NY_V1',
      'XAUUSD_VOLUME_PROFILE_STRATEGY_V1',
      'XBRUSD_OIL_BREAKOUT_RETEST_V1',
      'XBRUSD_OIL_LONG_RETEST_SESSION_V2',
      'XTIUSD_OIL_BREAKOUT_RETEST_V1',
      'XTIUSD_OIL_REGIME_COMBO_V2_H1_M15',
      'XTIUSD_OIL_REGIME_COMBO_V2_M15_M5',
    ]);
  });

  test('repeated call does not duplicate drafts', async () => {
    const { seedService, records } = loadSeedService();

    await seedService.ensureDefaultSymbolCustomDrafts();
    const secondRun = await seedService.ensureDefaultSymbolCustomDrafts();

    expect(secondRun.createdCount).toBe(0);
    expect(secondRun.existingCount).toBe(40);
    expect(records).toHaveLength(40);
  });

  test('backtestOnly ensure creates default records without enabling paper or live', async () => {
    const { seedService, records } = loadSeedService();

    const result = await seedService.ensureDefaultSymbolCustomDrafts(undefined, { backtestOnly: true });

    expect(result.createdCount).toBe(40);
    expect(records).toHaveLength(40);
    records.forEach((record) => {
      expect(record.status).toBe('draft');
      expect(record.paperEnabled).toBe(false);
      expect(record.liveEnabled).toBe(false);
      expect(record.allowLive).toBe(false);
      expect(record.isPrimaryLive).toBe(false);
    });
  });

  test('rejected XAUUSD research implementations seed as visible backtest-only drafts', async () => {
    const { seedService, records } = loadSeedService();
    const expectedTimeframes = {
      XAUUSD_BULLISH_BUTTERFLY_D_CONFIRM_V1: ['5m', '5m', '15m'],
      XAUUSD_M15_SQUEEZE_EXPANSION_V1: ['15m', '5m', '15m'],
      XAUUSD_M15_DONCHIAN_TREND_BREAKOUT_V1: ['15m', '5m', '15m'],
      XAUUSD_PRIOR_DAY_COMPRESSION_BREAKOUT_V1: ['15m', '5m', '15m'],
      XAUUSD_PRIOR_DAY_FALSE_BREAK_FADE_V1: ['15m', '5m', '15m'],
      XAUUSD_LONDON_OPENING_RANGE_FADE_V1: ['15m', '5m', '15m'],
      XAUUSD_LONDON_OPENING_RANGE_BREAKOUT_V1: ['15m', '5m', '15m'],
      XAUUSD_ASIA_REOPEN_GAP_CONTINUATION_V1: ['5m', '5m', '15m'],
      XAUUSD_OVERNIGHT_BULL_CARRY_V1: ['5m', '5m', '15m'],
    };

    await seedService.ensureDefaultSymbolCustomDrafts(undefined, { backtestOnly: true });

    const researchDrafts = records.filter((record) => (
      Object.prototype.hasOwnProperty.call(expectedTimeframes, record.symbolCustomName)
    ));
    expect(researchDrafts).toHaveLength(9);
    researchDrafts.forEach((record) => {
      const [setupTimeframe, entryTimeframe, higherTimeframe] = expectedTimeframes[record.symbolCustomName];
      expect(record).toEqual(expect.objectContaining({
        symbol: 'XAUUSD',
        status: 'draft',
        paperEnabled: false,
        liveEnabled: false,
        allowLive: false,
        isPrimaryLive: false,
        logicName: record.symbolCustomName,
        registryLogicName: record.symbolCustomName,
        version: 1,
        timeframes: {
          setupTimeframe,
          entryTimeframe,
          higherTimeframe,
        },
      }));
      expect(record.parameters).toEqual(expect.objectContaining({ enabled: false }));
      expect(record.parameterSchema.length).toBeGreaterThan(0);
      expect(record.displayName).toMatch(/\[(Rejected Research|Permanent Reject)\]/);
      expect(record.designNotes).toContain('REJECTED_RESEARCH_IDENTITY');
    });

    ['XAUUSD_PRIOR_DAY_COMPRESSION_BREAKOUT_V1', 'XAUUSD_OVERNIGHT_BULL_CARRY_V1']
      .forEach((logicName) => {
        expect(researchDrafts.find((record) => record.symbolCustomName === logicName).designNotes)
          .toContain('HOLDOUT_CONSUMED');
      });
  });

  test('default records have expected enablement and logic bindings', async () => {
    const {
      seedService,
      records,
      PLACEHOLDER_SYMBOL_CUSTOM,
      USDJPY_JPY_MACRO_REVERSAL_V1,
      USDJPY_JPY_MACRO_REVERSAL_V1_VERSION,
      XAUUSD_VOLUME_FLOW_BREAKOUT_NY_V1,
      XAUUSD_VOLUME_FLOW_BREAKOUT_NY_V1_VERSION,
      XAUUSD_MICROSTRUCTURE_SCALP_V1,
      XAUUSD_MICROSTRUCTURE_SCALP_V1_VERSION,
      XAUUSD_EMA50_PULLBACK_TREND_V1,
      XAUUSD_EMA50_PULLBACK_TREND_V1_VERSION,
      XAUUSD_VOLUME_PROFILE_STRATEGY_V1,
      XAUUSD_VOLUME_PROFILE_STRATEGY_V1_VERSION,
      XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1,
      XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1_VERSION,
      XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1,
      XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1_VERSION,
      XAUUSD_PROBABILITY_RANGE_SCALPER_V1,
      XAUUSD_PROBABILITY_RANGE_SCALPER_V1_VERSION,
      XAUUSD_BALANCED_SESSION_VWAP_REVERSION_V1,
      XAUUSD_BALANCED_SESSION_VWAP_REVERSION_V1_VERSION,
      XAUUSD_BULLISH_BUTTERFLY_D_CONFIRM_V1,
      XAUUSD_BULLISH_BUTTERFLY_D_CONFIRM_V1_VERSION,
      XTIUSD_OIL_BREAKOUT_RETEST_V1,
      XTIUSD_OIL_BREAKOUT_RETEST_V1_VERSION,
      XTIUSD_OIL_REGIME_COMBO_V2,
      XTIUSD_OIL_REGIME_COMBO_V2_VERSION,
      XBRUSD_OIL_BREAKOUT_RETEST_V1,
      XBRUSD_OIL_BREAKOUT_RETEST_V1_VERSION,
      XBRUSD_OIL_LONG_RETEST_SESSION_V2,
      XBRUSD_OIL_LONG_RETEST_SESSION_V2_VERSION,
      XAGUSD_VOL_TARGET_TREND_V1,
      XAGUSD_VOL_TARGET_TREND_V1_VERSION,
      XAGUSD_TREND_PULLBACK_CONTINUATION_V1,
      XAGUSD_TREND_PULLBACK_CONTINUATION_V1_VERSION,
      US30_INDEX_OPENING_RANGE_MOMENTUM_V1,
      US30_INDEX_OPENING_RANGE_MOMENTUM_V1_VERSION,
      NAS100_INDEX_OPENING_RANGE_MOMENTUM_V1,
      NAS100_INDEX_OPENING_RANGE_MOMENTUM_V1_VERSION,
      NAS100_INDEX_OPENING_RANGE_MOMENTUM_V2,
      NAS100_INDEX_OPENING_RANGE_MOMENTUM_V2_VERSION,
      NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3,
      NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3_VERSION,
      NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4,
      NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4_VERSION,
      NAS100_VWAP_MEAN_REVERSION_V1,
      NAS100_VWAP_MEAN_REVERSION_V1_VERSION,
      NAS100_PROBABILITY_MOMENTUM_SCALPER_V1,
      NAS100_PROBABILITY_MOMENTUM_SCALPER_V1_VERSION,
      US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V1,
      US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V1_VERSION,
      US30_M15_TREND_PULLBACK_V1,
      US30_M15_TREND_PULLBACK_V1_VERSION,
    } = loadSeedService();

    await seedService.ensureDefaultSymbolCustomDrafts();

    expect(records).toHaveLength(40);
    records.forEach((record) => {
      const isPaperCandidate = [
        'XTIUSD_OIL_BREAKOUT_RETEST_V1',
        'XBRUSD_OIL_LONG_RETEST_SESSION_V2',
        'NAS100_INDEX_OPENING_RANGE_MOMENTUM_V2',
        'NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3',
        'NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4',
      ].includes(record.symbolCustomName);
      expect(record.status).toBe(isPaperCandidate ? 'paper_testing' : 'draft');
      expect(record.paperEnabled).toBe(isPaperCandidate);
      expect(record.liveEnabled).toBe(false);
      expect(record.isPrimaryLive).toBe(false);
      expect(record.allowLive).toBe(false);
    });

    const usdjpy = records.find((record) => record.symbolCustomName === 'USDJPY_JPY_MACRO_REVERSAL_V1');
    expect(usdjpy.logicName).toBe(USDJPY_JPY_MACRO_REVERSAL_V1);
    expect(usdjpy.registryLogicName).toBe(USDJPY_JPY_MACRO_REVERSAL_V1);
    expect(usdjpy.version).toBe(USDJPY_JPY_MACRO_REVERSAL_V1_VERSION);
    expect(usdjpy.parameterSchema.map((field) => field.key)).toEqual([
      'lookbackBars',
      'impulseAtrMultiplier',
      'reversalConfirmBars',
      'rsiPeriod',
      'rsiOverbought',
      'rsiOversold',
      'atrPeriod',
      'slAtrMultiplier',
      'tpAtrMultiplier',
      'maxBarsInTrade',
      'minAtr',
      'cooldownBars',
      'enableBuy',
      'enableSell',
      'allowedUtcHours',
      'blockedUtcHours',
      'cooldownBarsAfterAnyExit',
      'cooldownBarsAfterSL',
      'maxDailyLosses',
      'maxDailyTrades',
      'maxRollingConsecutiveLosses',
      'rollingLossCooldownBars',
      'useHigherTrendFilter',
      'higherTrendSmaPeriod',
      'higherTrendAtrPeriod',
      'minHigherTrendDistanceAtr',
      'useHigherDriftFilter',
      'higherDriftLookbackBars',
      'minHigherDriftAtr',
    ]);

    const xauusd = records.find((record) => record.symbolCustomName === 'XAUUSD_VOLUME_FLOW_BREAKOUT_NY_V1');
    expect(xauusd.logicName).toBe(XAUUSD_VOLUME_FLOW_BREAKOUT_NY_V1);
    expect(xauusd.registryLogicName).toBe(XAUUSD_VOLUME_FLOW_BREAKOUT_NY_V1);
    expect(xauusd.version).toBe(XAUUSD_VOLUME_FLOW_BREAKOUT_NY_V1_VERSION);
    expect(xauusd.timeframes).toEqual({
      setupTimeframe: '5m',
      entryTimeframe: '5m',
      higherTimeframe: '15m',
    });
    expect(xauusd.paperEnabled).toBe(false);
    expect(xauusd.liveEnabled).toBe(false);
    expect(xauusd.parameterSchema.map((field) => field.key)).toEqual(expect.arrayContaining([
      'enableBreakout',
      'rvolContinuation',
      'allowedUtcHours',
      'allowUnknownSession',
      'slAtrMultiplier',
      'tpAtrMultiplier',
      'maxTradesPerDay',
      'maxRollingConsecutiveLosses',
      'rollingLossCooldownBars',
    ]));

    const xauusdMicrostructure = records.find((record) => record.symbolCustomName === 'XAUUSD_MICROSTRUCTURE_SCALP_V1');
    expect(xauusdMicrostructure.logicName).toBe(XAUUSD_MICROSTRUCTURE_SCALP_V1);
    expect(xauusdMicrostructure.registryLogicName).toBe(XAUUSD_MICROSTRUCTURE_SCALP_V1);
    expect(xauusdMicrostructure.version).toBe(XAUUSD_MICROSTRUCTURE_SCALP_V1_VERSION);
    expect(xauusdMicrostructure.timeframes).toEqual({
      setupTimeframe: '5m',
      entryTimeframe: '1m',
      higherTimeframe: '15m',
    });
    expect(xauusdMicrostructure.paperEnabled).toBe(false);
    expect(xauusdMicrostructure.liveEnabled).toBe(false);
    expect(xauusdMicrostructure.parameters.enabled).toBe(false);
    expect(xauusdMicrostructure.parameterSchema.map((field) => field.key)).toEqual(expect.arrayContaining([
      'riskReward',
      'tickProxyLookbackBars',
      'minDirectionalCloseRatio',
      'vwapReclaimToleranceAtr',
      'cooldownBarsAfterSL',
      'maxConsecutiveLosses',
      'minSignalScore',
    ]));

    const xauusdEma50Pullback = records.find((record) => record.symbolCustomName === 'XAUUSD_EMA50_PULLBACK_TREND_V1');
    expect(xauusdEma50Pullback.logicName).toBe(XAUUSD_EMA50_PULLBACK_TREND_V1);
    expect(xauusdEma50Pullback.registryLogicName).toBe(XAUUSD_EMA50_PULLBACK_TREND_V1);
    expect(xauusdEma50Pullback.version).toBe(XAUUSD_EMA50_PULLBACK_TREND_V1_VERSION);
    expect(xauusdEma50Pullback.timeframes).toEqual({
      setupTimeframe: '30m',
      entryTimeframe: '30m',
      higherTimeframe: '30m',
    });
    expect(xauusdEma50Pullback.paperEnabled).toBe(false);
    expect(xauusdEma50Pullback.liveEnabled).toBe(false);
    expect(xauusdEma50Pullback.parameters.enabled).toBe(false);
    expect(xauusdEma50Pullback.parameterSchema.map((field) => field.key)).toEqual(expect.arrayContaining([
      'trendEmaFast',
      'pullbackEma',
      'trendEmaSlow',
      'pullbackLookbackBars',
      'rsiMidline',
      'slAtrMultiplier',
      'riskReward',
      'maxBarsInTrade',
      'spreadAtrMaxRatio',
    ]));

    const xauusdVolumeProfile = records.find((record) => record.symbolCustomName === 'XAUUSD_VOLUME_PROFILE_STRATEGY_V1');
    expect(xauusdVolumeProfile.logicName).toBe(XAUUSD_VOLUME_PROFILE_STRATEGY_V1);
    expect(xauusdVolumeProfile.registryLogicName).toBe(XAUUSD_VOLUME_PROFILE_STRATEGY_V1);
    expect(xauusdVolumeProfile.version).toBe(XAUUSD_VOLUME_PROFILE_STRATEGY_V1_VERSION);
    expect(xauusdVolumeProfile.timeframes).toEqual({
      setupTimeframe: '5m',
      entryTimeframe: '1m',
      higherTimeframe: '15m',
    });
    expect(xauusdVolumeProfile.paperEnabled).toBe(false);
    expect(xauusdVolumeProfile.liveEnabled).toBe(false);
    expect(xauusdVolumeProfile.parameters).toEqual(expect.objectContaining({
      enabled: true,
      strategyName: 'XAUUSD Volume Profile',
      enableBreakoutContinuation: true,
      enableExhaustionReversal: false,
      riskReward: 1.5,
      maxHoldingMinutes: 30,
      maxSpreadPoints: 35,
      maxTradesPerDay: 5,
      maxConsecutiveLossesPerDay: 2,
    }));
    expect(xauusdVolumeProfile.parameterSchema.map((field) => field.key)).toEqual(expect.arrayContaining([
      'strategyName',
      'symbols',
      'rvolContinuation',
      'rvolReversal',
      'vwapToleranceAtr',
      'maxHoldingMinutes',
      'cooldownMinutes',
      'maxTradesPerDay',
      'maxConsecutiveLossesPerDay',
    ]));

    const xauusdAsiaRangeBreakout = records.find((record) => record.symbolCustomName === 'XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1');
    expect(xauusdAsiaRangeBreakout.logicName).toBe(XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1);
    expect(xauusdAsiaRangeBreakout.registryLogicName).toBe(XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1);
    expect(xauusdAsiaRangeBreakout.version).toBe(XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1_VERSION);
    expect(xauusdAsiaRangeBreakout.timeframes).toEqual({
      setupTimeframe: '15m',
      entryTimeframe: '5m',
      higherTimeframe: '1h',
    });
    expect(xauusdAsiaRangeBreakout.paperEnabled).toBe(false);
    expect(xauusdAsiaRangeBreakout.liveEnabled).toBe(false);
    expect(xauusdAsiaRangeBreakout.riskConfig).toEqual(expect.objectContaining({ maxRiskPerTradePct: 0.35 }));
    expect(xauusdAsiaRangeBreakout.parameters).toEqual(expect.objectContaining({
      enabled: false,
      asiaRangeStartUtcHour: 0,
      asiaRangeEndUtcHour: 7,
      entrySessionRangesUtc: [[7, 12], [13, 18]],
      breakoutBufferAtr: 0.1,
      minBreakoutBodyAtr: 0.4,
      maxAsiaRangeH1Atr: 0.8,
      blockNewsWindow: true,
      tp1R: 1.2,
      tp2R: 2,
    }));
    expect(xauusdAsiaRangeBreakout.parameterSchema.map((field) => field.key)).toEqual(expect.arrayContaining([
      'asiaRangeStartUtcHour',
      'asiaRangeEndUtcHour',
      'entrySessionRangesUtc',
      'maxAsiaRangeH1Atr',
      'breakoutBufferAtr',
      'minBreakoutBodyAtr',
      'm15FastEmaPeriod',
      'higherFastEmaPeriod',
      'tp1R',
      'tp2R',
      'blockNewsWindow',
    ]));

    const xauusdLiquidityProbabilityScalp = records.find((record) => record.symbolCustomName === 'XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1');
    expect(xauusdLiquidityProbabilityScalp.logicName).toBe(XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1);
    expect(xauusdLiquidityProbabilityScalp.registryLogicName).toBe(XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1);
    expect(xauusdLiquidityProbabilityScalp.version).toBe(XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1_VERSION);
    expect(xauusdLiquidityProbabilityScalp.timeframes).toEqual({
      setupTimeframe: '5m',
      entryTimeframe: '5m',
      higherTimeframe: '15m',
    });
    expect(xauusdLiquidityProbabilityScalp.riskConfig).toEqual(expect.objectContaining({
      maxRiskPerTradePct: 0.25,
      maxDailyLossR: 1,
      maxConsecutiveLosses: 2,
    }));
    expect(xauusdLiquidityProbabilityScalp.paperEnabled).toBe(false);
    expect(xauusdLiquidityProbabilityScalp.liveEnabled).toBe(false);
    expect(xauusdLiquidityProbabilityScalp.allowLive).toBe(false);
    expect(xauusdLiquidityProbabilityScalp.parameters).toEqual(expect.objectContaining({
      enabled: true,
      setupTimeframe: '5m',
      entryTimeframe: '5m',
      lookaheadMinutes: 30,
      tpUsd: 3,
      slUsd: 2.5,
      minBuyProbability: 0.5,
        minSellProbability: 0.5,
        minProbabilityEdge: 0,
        entryMinProbabilityEdge: 0.12,
        entryMaxAtrToTpRatio: 1.4,
        entryMaxSweepBarsSince: 1,
        entryMaxPostSweepDistanceAtr: 2,
        entryDayHourSideFallbackEnabled: false,
        minCostAdjustedProbability: 0.01,
        costProbabilityBuffer: 0,
        blockNewsWindow: false,
      blockStrongReverseTrend: false,
      entrySessionRangesUtc: [[0, 24]],
        entryDayHourSideRulesUtc: expect.arrayContaining([
          '1_7_BUY',
          '3_7_BUY',
          '4_5_SELL',
          '3_7_SELL',
        ]),
      breakevenAtTpProgress: 1,
      maxBarsInTrade: 48,
      maxMinutesInTrade: 240,
      maxDailyTrades: 30,
      maxDailyLosses: 0,
      maxConsecutiveLosses: 0,
      cooldownBarsAfterAnyExit: 0,
        cooldownBarsAfterSL: 0,
      }));
      expect(xauusdLiquidityProbabilityScalp.parameters.entryDayHourSideRulesUtc).toHaveLength(12);
      expect(xauusdLiquidityProbabilityScalp.parameters.entryDayHourSideRulesUtc).not.toEqual(expect.arrayContaining([
        '1_3_BUY',
        '2_11_SELL',
        '3_11_BUY',
        '4_4_SELL',
      ]));
    expect(xauusdLiquidityProbabilityScalp.parameterSchema.map((field) => field.key)).toEqual(expect.arrayContaining([
        'lookaheadMinutes',
        'tpUsd',
      'slUsd',
      'minBuyProbability',
      'minSellProbability',
      'minProbabilityEdge',
      'entryMinProbabilityEdge',
        'entryMaxAtrToTpRatio',
        'entryMaxSweepBarsSince',
        'entryMaxPostSweepDistanceAtr',
        'entryDayHourSideFallbackEnabled',
        'entryDayHourSideFallbackSessionRangesUtc',
        'entryDayHourSideFallbackMinProbability',
        'entryDayHourSideFallbackMinProbabilityEdge',
        'entryDayHourSideFallbackMaxAtrToTpRatio',
        'liquidityLookbackBars',
        'sweepLookbackBars',
        'reclaimMaxBars',
      'entrySessionRangesUtc',
      'entryDayHourSideRulesUtc',
      'maxSpreadAverageMultiple',
      'breakevenAtTpProgress',
    ]));

    const xauusdProbabilityRangeScalper = records.find((record) => record.symbolCustomName === 'XAUUSD_PROBABILITY_RANGE_SCALPER_V1');
    expect(xauusdProbabilityRangeScalper.logicName).toBe(XAUUSD_PROBABILITY_RANGE_SCALPER_V1);
    expect(xauusdProbabilityRangeScalper.registryLogicName).toBe(XAUUSD_PROBABILITY_RANGE_SCALPER_V1);
    expect(xauusdProbabilityRangeScalper.version).toBe(XAUUSD_PROBABILITY_RANGE_SCALPER_V1_VERSION);
    expect(xauusdProbabilityRangeScalper.timeframes).toEqual({
      setupTimeframe: '5m',
      entryTimeframe: '5m',
      higherTimeframe: '15m',
    });
    expect(xauusdProbabilityRangeScalper.riskConfig).toEqual(expect.objectContaining({
      maxRiskPerTradePct: 0.15,
      maxDailyLossR: 2,
      maxConsecutiveLosses: 2,
      allowAggressiveMinLot: true,
    }));
    expect(xauusdProbabilityRangeScalper.parameters).toEqual(expect.objectContaining({
      enabled: true,
      candidateEngine: 'liquidity_probability_v1',
      entryMode: 'target_bucket_rules',
      entrySessionRangesUtc: [[0, 24]],
      targetRewardRisk: 1,
      minSlUsd: 2.5,
      maxSlUsd: 2.5,
      maxMinutesInTrade: 240,
      targetBucketRules: expect.arrayContaining([
        '1|15|SELL|*|*|m6dn',
        '5|17|BUY|*|*|m6up',
      ]),
    }));
    expect(xauusdProbabilityRangeScalper.parameters.targetBucketRules).toHaveLength(39);
    expect(xauusdProbabilityRangeScalper.paperEnabled).toBe(false);
    expect(xauusdProbabilityRangeScalper.liveEnabled).toBe(false);
    expect(xauusdProbabilityRangeScalper.allowLive).toBe(false);

    const xauusdBalancedSessionVwapReversion = records.find((record) => record.symbolCustomName === 'XAUUSD_BALANCED_SESSION_VWAP_REVERSION_V1');
    expect(xauusdBalancedSessionVwapReversion.logicName).toBe(XAUUSD_BALANCED_SESSION_VWAP_REVERSION_V1);
    expect(xauusdBalancedSessionVwapReversion.registryLogicName).toBe(XAUUSD_BALANCED_SESSION_VWAP_REVERSION_V1);
    expect(xauusdBalancedSessionVwapReversion.version).toBe(XAUUSD_BALANCED_SESSION_VWAP_REVERSION_V1_VERSION);
    expect(xauusdBalancedSessionVwapReversion.timeframes).toEqual({
      setupTimeframe: '15m',
      entryTimeframe: '5m',
      higherTimeframe: '15m',
    });
    expect(xauusdBalancedSessionVwapReversion.riskConfig).toEqual(expect.objectContaining({
      maxRiskPerTradePct: 0.15,
      maxDailyLossR: 2,
      maxConsecutiveLosses: 2,
    }));
    expect(xauusdBalancedSessionVwapReversion.parameters).toEqual(expect.objectContaining({
      enabled: false,
      minVwapCrosses: 2,
      minDeviationAtr: 1.25,
      maxMinutesInTrade: 90,
    }));
    expect(xauusdBalancedSessionVwapReversion.paperEnabled).toBe(false);
    expect(xauusdBalancedSessionVwapReversion.liveEnabled).toBe(false);
    expect(xauusdBalancedSessionVwapReversion.allowLive).toBe(false);

    const xauusdBullishButterfly = records.find((record) => (
      record.symbolCustomName === 'XAUUSD_BULLISH_BUTTERFLY_D_CONFIRM_V1'
    ));
    expect(xauusdBullishButterfly.logicName).toBe(XAUUSD_BULLISH_BUTTERFLY_D_CONFIRM_V1);
    expect(xauusdBullishButterfly.registryLogicName).toBe(XAUUSD_BULLISH_BUTTERFLY_D_CONFIRM_V1);
    expect(xauusdBullishButterfly.version).toBe(XAUUSD_BULLISH_BUTTERFLY_D_CONFIRM_V1_VERSION);
    expect(xauusdBullishButterfly.timeframes).toEqual({
      setupTimeframe: '5m',
      entryTimeframe: '5m',
      higherTimeframe: '15m',
    });
    expect(xauusdBullishButterfly.riskConfig).toEqual(expect.objectContaining({
      maxRiskPerTradePct: 0.15,
      maxDailyLossR: 2,
      maxConsecutiveLosses: 2,
    }));
    expect(xauusdBullishButterfly.parameters).toEqual(expect.objectContaining({
      enabled: false,
      pivotLeftBars: 3,
      pivotRightBars: 3,
      minAbXaRatio: 0.70,
      maxAbXaRatio: 0.86,
      minAdXaRatio: 1.18,
      maxAdXaRatio: 1.38,
      targetRewardRisk: 2,
      maxMinutesInTrade: 720,
    }));
    expect(xauusdBullishButterfly.parameterSchema.map((field) => field.key)).toEqual(expect.arrayContaining([
      'pivotLeftBars',
      'pivotRightBars',
      'minXaAtr',
      'minAbXaRatio',
      'maxAbXaRatio',
      'minBcAbRatio',
      'maxBcAbRatio',
      'minAdXaRatio',
      'maxAdXaRatio',
      'minCdBcRatio',
      'maxCdBcRatio',
      'minRecoveryAtr',
      'stopBufferAtr',
      'targetRewardRisk',
      'maxMinutesInTrade',
    ]));
    expect(xauusdBullishButterfly.status).toBe('draft');
    expect(xauusdBullishButterfly.paperEnabled).toBe(false);
    expect(xauusdBullishButterfly.liveEnabled).toBe(false);
    expect(xauusdBullishButterfly.allowLive).toBe(false);
    expect(xauusdBullishButterfly.isPrimaryLive).toBe(false);

    const xtiusd = records.find((record) => record.symbolCustomName === 'XTIUSD_OIL_BREAKOUT_RETEST_V1');
    expect(xtiusd.logicName).toBe(XTIUSD_OIL_BREAKOUT_RETEST_V1);
    expect(xtiusd.registryLogicName).toBe(XTIUSD_OIL_BREAKOUT_RETEST_V1);
    expect(xtiusd.version).toBe(XTIUSD_OIL_BREAKOUT_RETEST_V1_VERSION);
    expect(xtiusd.riskConfig).toEqual(expect.objectContaining({ maxRiskPerTradePct: 0.25 }));
    expect(xtiusd.status).toBe('paper_testing');
    expect(xtiusd.paperEnabled).toBe(true);
    expect(xtiusd.liveEnabled).toBe(false);
    expect(xtiusd.allowLive).toBe(false);
    expect(xtiusd.isPrimaryLive).toBe(false);
    expect(xtiusd.parameters.allowedUtcHours).toBe('7,8,9,13,15,17');
    expect(xtiusd.parameters.maxDailyLosses).toBe(1);
    expect(xtiusd.parameters.minConfidence).toBe(0.68);

    const xtiusdRegimeH1M15 = records.find((record) => record.symbolCustomName === 'XTIUSD_OIL_REGIME_COMBO_V2_H1_M15');
    expect(xtiusdRegimeH1M15).toEqual(expect.objectContaining({
      symbol: 'XTIUSD',
      logicName: XTIUSD_OIL_REGIME_COMBO_V2,
      registryLogicName: XTIUSD_OIL_REGIME_COMBO_V2,
      version: XTIUSD_OIL_REGIME_COMBO_V2_VERSION,
      status: 'draft',
      paperEnabled: false,
      liveEnabled: false,
      allowLive: false,
      isPrimaryLive: false,
    }));
    expect(xtiusdRegimeH1M15.timeframes).toEqual({
      setupTimeframe: '1h',
      entryTimeframe: '15m',
      higherTimeframe: '4h',
    });
    expect(xtiusdRegimeH1M15.riskConfig).toEqual(expect.objectContaining({
      maxRiskPerTradePct: 0.3,
      maxDailyLossR: 2,
      maxConsecutiveLosses: 2,
    }));
    expect(xtiusdRegimeH1M15.parameters).toEqual(expect.objectContaining({
      enabled: true,
      timeframeMode: 'H1_M15',
      setupTimeframe: '1h',
      entryTimeframe: '15m',
      higherTimeframe: '4h',
      useWeeklyEiaBlackout: true,
      nyOpenHour: 9,
      nyOpenMinute: 0,
      spreadMaxPoints: 40,
      spreadAtrMaxRatio: 1.2,
      maxDailyTrades: 3,
      maxDailyLosses: 2,
    }));
    expect(xtiusdRegimeH1M15.parameterSchema.map((field) => field.key)).toEqual(expect.arrayContaining([
      'enableTrendPullback',
      'enableNyOpeningRangeBreakout',
      'useWeeklyEiaBlackout',
      'eiaBeforeMinutes',
      'openingRangeMinutes',
      'maxCurrentDayRangeToAverage',
    ]));

    const xtiusdRegimeM15M5 = records.find((record) => record.symbolCustomName === 'XTIUSD_OIL_REGIME_COMBO_V2_M15_M5');
    expect(xtiusdRegimeM15M5).toEqual(expect.objectContaining({
      symbol: 'XTIUSD',
      logicName: XTIUSD_OIL_REGIME_COMBO_V2,
      registryLogicName: XTIUSD_OIL_REGIME_COMBO_V2,
      version: XTIUSD_OIL_REGIME_COMBO_V2_VERSION,
      status: 'draft',
      paperEnabled: false,
      liveEnabled: false,
      allowLive: false,
      isPrimaryLive: false,
    }));
    expect(xtiusdRegimeM15M5.timeframes).toEqual({
      setupTimeframe: '15m',
      entryTimeframe: '5m',
      higherTimeframe: '4h',
    });
    expect(xtiusdRegimeM15M5.riskConfig).toEqual(expect.objectContaining({
      maxRiskPerTradePct: 0.3,
      maxDailyLossR: 2,
      maxConsecutiveLosses: 2,
    }));
    expect(xtiusdRegimeM15M5.parameters).toEqual(expect.objectContaining({
      enabled: true,
      timeframeMode: 'M15_M5',
      setupTimeframe: '15m',
      entryTimeframe: '5m',
      higherTimeframe: '4h',
      useWeeklyEiaBlackout: true,
      nyOpenHour: 9,
      nyOpenMinute: 0,
      spreadMaxPoints: 40,
      spreadAtrMaxRatio: 1.2,
    }));

    const xbrusdLongRetest = records.find((record) => record.symbolCustomName === 'XBRUSD_OIL_LONG_RETEST_SESSION_V2');
    expect(xbrusdLongRetest.logicName).toBe(XBRUSD_OIL_LONG_RETEST_SESSION_V2);
    expect(xbrusdLongRetest.registryLogicName).toBe(XBRUSD_OIL_LONG_RETEST_SESSION_V2);
    expect(xbrusdLongRetest.version).toBe(XBRUSD_OIL_LONG_RETEST_SESSION_V2_VERSION);
    expect(xbrusdLongRetest.riskConfig).toEqual(expect.objectContaining({ maxRiskPerTradePct: 0.25 }));
    expect(xbrusdLongRetest.status).toBe('paper_testing');
    expect(xbrusdLongRetest.paperEnabled).toBe(true);
    expect(xbrusdLongRetest.liveEnabled).toBe(false);
    expect(xbrusdLongRetest.allowLive).toBe(false);
    expect(xbrusdLongRetest.isPrimaryLive).toBe(false);
    expect(xbrusdLongRetest.parameters.enableBuy).toBe(true);
    expect(xbrusdLongRetest.parameters.enableSell).toBe(false);
    expect(xbrusdLongRetest.parameters.allowedUtcHours).toBe('8,9,16,17');
    expect(xbrusdLongRetest.parameters.maxDailyLosses).toBe(1);

    const xbrusdRetestV1 = records.find((record) => record.symbolCustomName === 'XBRUSD_OIL_BREAKOUT_RETEST_V1');
    expect(xbrusdRetestV1.logicName).toBe(XBRUSD_OIL_BREAKOUT_RETEST_V1);
    expect(xbrusdRetestV1.registryLogicName).toBe(XBRUSD_OIL_BREAKOUT_RETEST_V1);
    expect(xbrusdRetestV1.version).toBe(XBRUSD_OIL_BREAKOUT_RETEST_V1_VERSION);
    expect(xbrusdRetestV1.status).toBe('draft');
    expect(xbrusdRetestV1.paperEnabled).toBe(false);
    expect(xbrusdRetestV1.liveEnabled).toBe(false);
    expect(xbrusdRetestV1.allowLive).toBe(false);
    expect(xbrusdRetestV1.isPrimaryLive).toBe(false);
    expect(xbrusdRetestV1.parameterSchema.map((field) => field.key)).toEqual(expect.arrayContaining([
      'enableBuy',
      'enableSell',
      'breakoutLookback',
      'allowedUtcHours',
    ]));

    const xagusd = records.find((record) => record.symbolCustomName === 'XAGUSD_VOL_TARGET_TREND_V1');
    expect(xagusd.logicName).toBe(XAGUSD_VOL_TARGET_TREND_V1);
    expect(xagusd.registryLogicName).toBe(XAGUSD_VOL_TARGET_TREND_V1);
    expect(xagusd.version).toBe(XAGUSD_VOL_TARGET_TREND_V1_VERSION);
    expect(xagusd.timeframes).toEqual({
      setupTimeframe: '1h',
      entryTimeframe: '1h',
      higherTimeframe: '4h',
    });
    expect(xagusd.riskConfig).toEqual(expect.objectContaining({ maxRiskPerTradePct: 0.5 }));
    expect(xagusd.paperEnabled).toBe(false);
    expect(xagusd.liveEnabled).toBe(false);
    expect(xagusd.parameters.enabled).toBe(false);
    expect(xagusd.parameterSchema.map((field) => field.key)).toEqual(expect.arrayContaining([
      'momentumLookbackBars',
      'higherMomentumLookbackBars',
      'breakoutLookbackBars',
      'minAtrRatio',
      'maxAtrRatio',
      'targetAtrRatio',
      'riskReward',
      'cooldownBarsAfterSL',
      'minSignalScore',
    ]));

    const xagusdTrendPullback = records.find((record) => record.symbolCustomName === 'XAGUSD_TREND_PULLBACK_CONTINUATION_V1');
    expect(xagusdTrendPullback.logicName).toBe(XAGUSD_TREND_PULLBACK_CONTINUATION_V1);
    expect(xagusdTrendPullback.registryLogicName).toBe(XAGUSD_TREND_PULLBACK_CONTINUATION_V1);
    expect(xagusdTrendPullback.version).toBe(XAGUSD_TREND_PULLBACK_CONTINUATION_V1_VERSION);
    expect(xagusdTrendPullback.timeframes).toEqual({
      setupTimeframe: '15m',
      entryTimeframe: '15m',
      higherTimeframe: '1h',
    });
    expect(xagusdTrendPullback.riskConfig).toEqual(expect.objectContaining({
      maxRiskPerTradePct: 0.5,
      maxConsecutiveLosses: 3,
    }));
    expect(xagusdTrendPullback.paperEnabled).toBe(false);
    expect(xagusdTrendPullback.liveEnabled).toBe(false);
    expect(xagusdTrendPullback.parameters.enabled).toBe(false);
    expect(xagusdTrendPullback.parameters.allowedUtcHours).toEqual([7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20]);
    expect(xagusdTrendPullback.parameterSchema.map((field) => field.key)).toEqual(expect.arrayContaining([
      'higherFastEmaPeriod',
      'higherSlowEmaPeriod',
      'entryFastEmaPeriod',
      'entrySlowEmaPeriod',
      'minAdx',
      'pullbackLookbackBars',
      'requireReclaimCross',
      'maxSpreadAverageMultiple',
      'maxAtrSpikeRatio',
      'maxConsecutiveLosses',
      'trailingStartR',
    ]));

    const us30 = records.find((record) => record.symbolCustomName === 'US30_INDEX_OPENING_RANGE_MOMENTUM_V1');
    expect(us30.logicName).toBe(US30_INDEX_OPENING_RANGE_MOMENTUM_V1);
    expect(us30.registryLogicName).toBe(US30_INDEX_OPENING_RANGE_MOMENTUM_V1);
    expect(us30.version).toBe(US30_INDEX_OPENING_RANGE_MOMENTUM_V1_VERSION);
    expect(us30.timeframes).toEqual({
      setupTimeframe: '15m',
      entryTimeframe: '5m',
      higherTimeframe: '1h',
    });
    expect(us30.riskConfig).toEqual(expect.objectContaining({ maxRiskPerTradePct: 0.35 }));
    expect(us30.paperEnabled).toBe(false);
    expect(us30.liveEnabled).toBe(false);
    expect(us30.parameters.enabled).toBe(false);
    expect(us30.parameterSchema.map((field) => field.key)).toEqual(expect.arrayContaining([
      'breakoutLookbackBars',
      'minBreakoutBodyAtr',
      'minRelativeVolume',
      'maxAtrSpikeRatio',
      'spreadAtrMaxRatio',
      'cooldownBarsAfterSL',
      'maxDailyLosses',
      'minSignalScore',
    ]));

    const nas100 = records.find((record) => record.symbolCustomName === 'NAS100_INDEX_OPENING_RANGE_MOMENTUM_V1');
    expect(nas100.logicName).toBe(NAS100_INDEX_OPENING_RANGE_MOMENTUM_V1);
    expect(nas100.registryLogicName).toBe(NAS100_INDEX_OPENING_RANGE_MOMENTUM_V1);
    expect(nas100.version).toBe(NAS100_INDEX_OPENING_RANGE_MOMENTUM_V1_VERSION);
    expect(nas100.timeframes).toEqual({
      setupTimeframe: '15m',
      entryTimeframe: '5m',
      higherTimeframe: '1h',
    });
    expect(nas100.riskConfig).toEqual(expect.objectContaining({ maxRiskPerTradePct: 0.25 }));
    expect(nas100.paperEnabled).toBe(false);
    expect(nas100.liveEnabled).toBe(false);
    expect(nas100.parameters.enabled).toBe(false);
    expect(nas100.parameters.minSignalScore).toBe(55);
    expect(nas100.parameters.breakoutLookbackBars).toBe(14);
    expect(nas100.parameters.useVolumeFilter).toBe(false);
    expect(nas100.parameters.minRelativeVolume).toBe(0);
    expect(nas100.parameterSchema.map((field) => field.key)).toEqual(expect.arrayContaining([
      'breakoutLookbackBars',
      'minBreakoutBodyAtr',
      'minRelativeVolume',
      'maxAtrSpikeRatio',
      'spreadAtrMaxRatio',
      'cooldownBarsAfterSL',
      'maxDailyLosses',
      'minSignalScore',
    ]));

    const nas100V2 = records.find((record) => record.symbolCustomName === 'NAS100_INDEX_OPENING_RANGE_MOMENTUM_V2');
    expect(nas100V2.logicName).toBe(NAS100_INDEX_OPENING_RANGE_MOMENTUM_V2);
    expect(nas100V2.registryLogicName).toBe(NAS100_INDEX_OPENING_RANGE_MOMENTUM_V2);
    expect(nas100V2.version).toBe(NAS100_INDEX_OPENING_RANGE_MOMENTUM_V2_VERSION);
    expect(nas100V2.status).toBe('paper_testing');
    expect(nas100V2.paperEnabled).toBe(true);
    expect(nas100V2.liveEnabled).toBe(false);
    expect(nas100V2.allowLive).toBe(false);
    expect(nas100V2.isPrimaryLive).toBe(false);
    expect(nas100V2.riskConfig).toEqual(expect.objectContaining({ maxRiskPerTradePct: 0.25 }));
    expect(nas100V2.parameters).toEqual(expect.objectContaining({
      enabled: true,
      allowedUtcHours: [1, 3, 4, 5, 6, 7, 9, 18, 19, 20, 21, 23],
      breakoutLookbackBars: 14,
      useVolumeFilter: false,
      minRelativeVolume: 0,
      cooldownBarsAfterAnyExit: 16,
      cooldownBarsAfterSL: 96,
      maxDailyTrades: 0,
      maxDailyLosses: 0,
      maxConsecutiveLosses: 0,
      blockNewsWindow: false,
    }));

    const nas100V3 = records.find((record) => record.symbolCustomName === 'NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3');
    expect(nas100V3.logicName).toBe(NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3);
    expect(nas100V3.registryLogicName).toBe(NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3);
    expect(nas100V3.version).toBe(NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3_VERSION);
    expect(nas100V3.status).toBe('paper_testing');
    expect(nas100V3.paperEnabled).toBe(true);
    expect(nas100V3.liveEnabled).toBe(false);
    expect(nas100V3.allowLive).toBe(false);
    expect(nas100V3.isPrimaryLive).toBe(false);
    expect(nas100V3.riskConfig).toEqual(expect.objectContaining({ maxRiskPerTradePct: 0.25 }));
    expect(nas100V3.parameters).toEqual(expect.objectContaining({
      enabled: true,
      allowedUtcHours: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 20, 21, 22, 23],
      confirmOutsideBars: 2,
      minPullbackDepthAtr: 0.25,
      maxPullbackDepthAtr: 1.6,
      minEntryExtensionAtr: 0.85,
      maxEntryExtensionAtr: 1.1,
      enableSecondaryTrendPullback: false,
      cooldownBarsAfterAnyExit: 6,
      cooldownBarsAfterSL: 24,
      blockNewsWindow: false,
      spreadAtrMaxRatio: 0.3,
    }));
    expect(nas100V3.parameterSchema.map((field) => field.key)).toEqual(expect.arrayContaining([
      'confirmOutsideBars',
      'pullbackLookbackEntryBars',
      'minPullbackDepthAtr',
      'maxPullbackDepthAtr',
      'minTurnBodyAtr',
      'maxTurnBodyAtr',
      'minEntryExtensionAtr',
      'maxEntryExtensionAtr',
      'maxTurnRelativeVolume',
    ]));

    const nas100V4 = records.find((record) => record.symbolCustomName === 'NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4');
    expect(nas100V4.logicName).toBe(NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4);
    expect(nas100V4.registryLogicName).toBe(NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4);
    expect(nas100V4.version).toBe(NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4_VERSION);
    expect(nas100V4.status).toBe('paper_testing');
    expect(nas100V4.paperEnabled).toBe(true);
    expect(nas100V4.liveEnabled).toBe(false);
    expect(nas100V4.allowLive).toBe(false);
    expect(nas100V4.isPrimaryLive).toBe(false);
    expect(nas100V4.riskConfig).toEqual(expect.objectContaining({ maxRiskPerTradePct: 0.25 }));
    expect(nas100V4.parameters).toEqual(expect.objectContaining({
      enabled: true,
      allowedUtcHours: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 21, 22, 23],
      confirmOutsideBars: 2,
      minPullbackDepthAtr: 0.25,
      maxPullbackDepthAtr: 1.6,
      minEntryExtensionAtr: 0.85,
      maxEntryExtensionAtr: 1.1,
      enableSecondaryTrendPullback: true,
      cooldownBarsAfterAnyExit: 6,
      cooldownBarsAfterSL: 24,
      blockNewsWindow: false,
      spreadAtrMaxRatio: 0.3,
    }));
    expect(nas100V4.parameterSchema.map((field) => field.key)).toEqual(expect.arrayContaining([
      'confirmOutsideBars',
      'pullbackLookbackEntryBars',
      'minPullbackDepthAtr',
      'maxPullbackDepthAtr',
      'enableSecondaryTrendPullback',
      'maxTurnRelativeVolume',
    ]));

    const nas100TrendPullback = records.find((record) => record.symbolCustomName === 'NAS100_TREND_PULLBACK_CONTINUATION_V1');
    expect(nas100TrendPullback).toEqual(expect.objectContaining({
      symbol: 'NAS100',
      logicName: 'NAS100_TREND_PULLBACK_CONTINUATION_V1',
      registryLogicName: 'NAS100_TREND_PULLBACK_CONTINUATION_V1',
      version: 1,
      status: 'draft',
      paperEnabled: false,
      liveEnabled: false,
      allowLive: false,
      isPrimaryLive: false,
    }));
    expect(nas100TrendPullback.parameters).toEqual(expect.objectContaining({
      confirmOutsideBars: 2,
      blockNewsWindow: true,
      maxConsecutiveLosses: 2,
      allowedUtcHours: [],
      breakevenTriggerAtr: 1.6,
      trailingStartAtr: 2.2,
    }));

    const nas100VwapMeanReversion = records.find((record) => record.symbolCustomName === 'NAS100_VWAP_MEAN_REVERSION_V1');
    expect(nas100VwapMeanReversion).toEqual(expect.objectContaining({
      symbol: 'NAS100',
      logicName: NAS100_VWAP_MEAN_REVERSION_V1,
      registryLogicName: NAS100_VWAP_MEAN_REVERSION_V1,
      version: NAS100_VWAP_MEAN_REVERSION_V1_VERSION,
      status: 'draft',
      paperEnabled: false,
      liveEnabled: false,
      allowLive: false,
      isPrimaryLive: false,
    }));
    expect(nas100VwapMeanReversion.parameters).toEqual(expect.objectContaining({
      enabled: true,
      entryTimeframe: '5m',
      setupTimeframe: '15m',
      allowedUtcHours: [2, 3, 4],
      vwapAnchorUtcHour: 0,
      minDeviationAtr: 1.6,
      minRewardRisk: 0.85,
      minCloseDeviationAtr: 0.45,
      requireFalseBreakoutOrWick: true,
      requireReversalCandle: true,
      rejectIfTrendUnavailable: true,
      maxDailyLosses: 1,
      spreadAtrMaxRatio: 0.2,
      minSignalScore: 88,
    }));
    expect(nas100VwapMeanReversion.parameterSchema.map((field) => field.key)).toEqual(expect.arrayContaining([
      'vwapAnchorUtcHour',
      'minVwapBars',
      'minDeviationAtr',
      'minCloseDeviationAtr',
      'maxTrendSeparationAtr',
      'maxSameSideVwapBars',
      'targetPastVwapAtr',
    ]));

    const nas100ProbabilityMomentum = records.find((record) => record.symbolCustomName === 'NAS100_PROBABILITY_MOMENTUM_SCALPER_V1');
    expect(nas100ProbabilityMomentum).toEqual(expect.objectContaining({
      symbol: 'NAS100',
      logicName: NAS100_PROBABILITY_MOMENTUM_SCALPER_V1,
      registryLogicName: NAS100_PROBABILITY_MOMENTUM_SCALPER_V1,
      version: NAS100_PROBABILITY_MOMENTUM_SCALPER_V1_VERSION,
      status: 'draft',
      paperEnabled: false,
      liveEnabled: false,
      allowLive: false,
      isPrimaryLive: false,
    }));
    expect(nas100ProbabilityMomentum.timeframes).toEqual({
      setupTimeframe: '5m',
      entryTimeframe: '1m',
      higherTimeframe: '15m',
    });
    expect(nas100ProbabilityMomentum.parameters).toEqual(expect.objectContaining({
      enabled: true,
      setupTimeframe: '5m',
      entryTimeframe: '1m',
      higherTimeframe: '15m',
      macroTimeframe: '1h',
      minTrendProbability: 0.62,
      minSweepProbability: 0.64,
      minTrendProbabilityEdge: 0.08,
      minSweepProbabilityEdge: 0.1,
      allowedEntryUtcHours: [7, 8, 9, 10, 11, 13, 14, 15],
      maxTrendSeparationByUtcHour: { 9: 0.75 },
      blockedBuyUtcHours: [8, 11],
      blockedSellUtcHours: [14],
      entrySessionRangesUtc: [[7, 16]],
      tpAtrMultiplier: 0.65,
      slAtrMultiplier: 0.6,
      maxMinutesInTrade: 45,
      blockNewsWindow: true,
    }));
    expect(nas100ProbabilityMomentum.parameterSchema.map((field) => field.key)).toEqual(expect.arrayContaining([
      'entrySessionRangesUtc',
      'blockedUtcMinuteWindows',
      'minTrendProbability',
      'minSweepProbability',
      'minCostAdjustedProbability',
      'tpAtrMultiplier',
      'slAtrMultiplier',
      'vwapAnchorUtcHour',
      'liquidityLookbackBars',
      'breakevenAtTpProgress',
    ]));

    const us30FailedBreakoutFade = records.find((record) => record.symbolCustomName === 'US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V1');
    expect(us30FailedBreakoutFade.logicName).toBe(US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V1);
    expect(us30FailedBreakoutFade.registryLogicName).toBe(US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V1);
    expect(us30FailedBreakoutFade.version).toBe(US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V1_VERSION);
    expect(us30FailedBreakoutFade.timeframes).toEqual({
      setupTimeframe: '15m',
      entryTimeframe: '5m',
      higherTimeframe: '1h',
    });
    expect(us30FailedBreakoutFade.riskConfig).toEqual(expect.objectContaining({ maxRiskPerTradePct: 0.25 }));
    expect(us30FailedBreakoutFade.paperEnabled).toBe(false);
    expect(us30FailedBreakoutFade.liveEnabled).toBe(false);
    expect(us30FailedBreakoutFade.parameters.enabled).toBe(false);
    expect(us30FailedBreakoutFade.parameters.targetMode).toBe('opposite_boundary');
    expect(us30FailedBreakoutFade.parameters.minTargetR).toBe(0.3);
    expect(us30FailedBreakoutFade.parameters.minSignalScore).toBe(55);
    expect(us30FailedBreakoutFade.parameters.blockStrongHigherTrend).toBe(false);
    expect(us30FailedBreakoutFade.parameters.maxDailyLosses).toBe(1);
    expect(us30FailedBreakoutFade.parameterSchema.map((field) => field.key)).toEqual(expect.arrayContaining([
      'rangeStartUtcHour',
      'openingRangeBars',
      'failedBreakoutLookbackBars',
      'requireRejectionCandle',
      'blockStrongHigherTrend',
      'targetMode',
      'minTargetR',
      'maxDailyLosses',
      'minSignalScore',
    ]));

    const us30M15TrendPullback = records.find((record) => record.symbolCustomName === 'US30_M15_TREND_PULLBACK_V1');
    expect(us30M15TrendPullback.logicName).toBe(US30_M15_TREND_PULLBACK_V1);
    expect(us30M15TrendPullback.registryLogicName).toBe(US30_M15_TREND_PULLBACK_V1);
    expect(us30M15TrendPullback.version).toBe(US30_M15_TREND_PULLBACK_V1_VERSION);
    expect(us30M15TrendPullback.timeframes).toEqual({
      setupTimeframe: '15m',
      entryTimeframe: '5m',
      higherTimeframe: '1h',
    });
    expect(us30M15TrendPullback.riskConfig).toEqual(expect.objectContaining({
      maxRiskPerTradePct: 0.25,
      maxDailyLossR: 2,
      maxConsecutiveLosses: 2,
    }));
    expect(us30M15TrendPullback.paperEnabled).toBe(false);
    expect(us30M15TrendPullback.liveEnabled).toBe(false);
    expect(us30M15TrendPullback.parameters).toEqual(expect.objectContaining({
      enabled: false,
      setupFastEmaPeriod: 20,
      setupSlowEmaPeriod: 50,
      entryFastEmaPeriod: 20,
      entrySlowEmaPeriod: 50,
      minRiskAtr: 1,
      riskReward: 2,
      maxDailyTrades: 2,
      maxConsecutiveLosses: 2,
      requireTrendReconfirmAfterFalseBreakoutLoss: true,
    }));
    expect(us30M15TrendPullback.parameterSchema.map((field) => field.key)).toEqual(expect.arrayContaining([
      'setupFastEmaPeriod',
      'setupSlowEmaPeriod',
      'entryFastEmaPeriod',
      'entrySlowEmaPeriod',
      'pullbackTouchToleranceAtr',
      'minCounterTrendPullbackBars',
      'minRiskAtr',
      'riskReward',
      'maxDailyTrades',
      'maxConsecutiveLosses',
      'requireTrendReconfirmAfterFalseBreakoutLoss',
      'minSignalScore',
    ]));

    records
      .filter((record) => ![
        'USDJPY_JPY_MACRO_REVERSAL_V1',
        'XAUUSD_VOLUME_FLOW_BREAKOUT_NY_V1',
        'XAUUSD_MICROSTRUCTURE_SCALP_V1',
        'XAUUSD_EMA50_PULLBACK_TREND_V1',
        'XAUUSD_VOLUME_PROFILE_STRATEGY_V1',
        'XTIUSD_OIL_BREAKOUT_RETEST_V1',
        'XTIUSD_OIL_REGIME_COMBO_V2_H1_M15',
        'XTIUSD_OIL_REGIME_COMBO_V2_M15_M5',
        'XBRUSD_OIL_BREAKOUT_RETEST_V1',
        'XBRUSD_OIL_LONG_RETEST_SESSION_V2',
        'XAGUSD_VOL_TARGET_TREND_V1',
        'XAGUSD_TREND_PULLBACK_CONTINUATION_V1',
        'XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1',
        'XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1',
        'XAUUSD_PROBABILITY_RANGE_SCALPER_V1',
        'XAUUSD_BALANCED_SESSION_VWAP_REVERSION_V1',
        'XAUUSD_BULLISH_BUTTERFLY_D_CONFIRM_V1',
        'XAUUSD_M15_SQUEEZE_EXPANSION_V1',
        'XAUUSD_M15_DONCHIAN_TREND_BREAKOUT_V1',
        'XAUUSD_PRIOR_DAY_COMPRESSION_BREAKOUT_V1',
        'XAUUSD_PRIOR_DAY_FALSE_BREAK_FADE_V1',
        'XAUUSD_LONDON_OPENING_RANGE_FADE_V1',
        'XAUUSD_LONDON_OPENING_RANGE_BREAKOUT_V1',
        'XAUUSD_ASIA_REOPEN_GAP_CONTINUATION_V1',
        'XAUUSD_OVERNIGHT_BULL_CARRY_V1',
        'US30_INDEX_OPENING_RANGE_MOMENTUM_V1',
        'NAS100_INDEX_OPENING_RANGE_MOMENTUM_V1',
        'NAS100_INDEX_OPENING_RANGE_MOMENTUM_V2',
        'NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3',
        'NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4',
        'NAS100_TREND_PULLBACK_CONTINUATION_V1',
        'NAS100_VWAP_MEAN_REVERSION_V1',
        'NAS100_PROBABILITY_MOMENTUM_SCALPER_V1',
        'US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V1',
        'US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V2',
        'US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V3',
        'US30_PROBABILITY_RANGE_SCALPER_V1',
        'US30_M15_TREND_PULLBACK_V1',
      ].includes(record.symbolCustomName))
      .forEach((record) => {
        expect(record.logicName).toBe(PLACEHOLDER_SYMBOL_CUSTOM);
        expect(record.parameterSchema.map((field) => field.key)).toEqual([
          'lookbackBars',
          'slAtrMultiplier',
          'tpAtrMultiplier',
          'beTriggerR',
          'maxConsecutiveLosses',
        ]);
      });
  });

  test('existing defaults are not overwritten', async () => {
    const { seedService, records } = loadSeedService({
      records: [
        {
          _id: 'existing-usdjpy',
          symbol: 'USDJPY',
          symbolCustomName: 'USDJPY_JPY_MACRO_REVERSAL_V1',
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

    expect(result.createdCount).toBe(39);
    expect(result.existingCount).toBe(1);
    expect(records).toHaveLength(40);
    expect(records.find((record) => record._id === 'existing-usdjpy')).toEqual(expect.objectContaining({
      displayName: 'User Edited Name',
      status: 'validated',
      paperEnabled: true,
      logicName: 'USER_SELECTED_PLACEHOLDER',
    }));
  });
});
