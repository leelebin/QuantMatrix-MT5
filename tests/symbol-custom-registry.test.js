const BaseSymbolCustom = require('../src/symbolCustom/BaseSymbolCustom');
const PlaceholderSymbolCustom = require('../src/symbolCustom/logics/PlaceholderSymbolCustom');
const UsdjpyJpyMacroReversalV1 = require('../src/symbolCustom/logics/UsdjpyJpyMacroReversalV1');
const XauusdVolumeFlowBreakoutNyV1 = require('../src/symbolCustom/logics/XauusdVolumeFlowBreakoutNyV1');
const XauusdMicrostructureScalpV1 = require('../src/symbolCustom/logics/XauusdMicrostructureScalpV1');
const XauusdEma50PullbackTrendV1 = require('../src/symbolCustom/logics/XauusdEma50PullbackTrendV1');
const XauusdVolumeProfileStrategyV1 = require('../src/symbolCustom/logics/XauusdVolumeProfileStrategyV1');
const XauusdAsiaRangeBreakoutLnNyV1 = require('../src/symbolCustom/logics/XauusdAsiaRangeBreakoutLnNyV1');
const XauusdLiquidityProbabilityScalpV1 = require('../src/symbolCustom/logics/XauusdLiquidityProbabilityScalpV1');
const XauusdProbabilityRangeScalperV1 = require('../src/symbolCustom/logics/XauusdProbabilityRangeScalperV1');
const XauusdBalancedSessionVwapReversionV1 = require('../src/symbolCustom/logics/XauusdBalancedSessionVwapReversionV1');
const XauusdBullishButterflyDConfirmV1 = require('../src/symbolCustom/logics/XauusdBullishButterflyDConfirmV1');
const XauusdM15SqueezeExpansionV1 = require('../src/symbolCustom/logics/XauusdM15SqueezeExpansionV1');
const XauusdM15DonchianTrendBreakoutV1 = require('../src/symbolCustom/logics/XauusdM15DonchianTrendBreakoutV1');
const XauusdPriorDayCompressionBreakoutV1 = require('../src/symbolCustom/logics/XauusdPriorDayCompressionBreakoutV1');
const XauusdPriorDayFalseBreakFadeV1 = require('../src/symbolCustom/logics/XauusdPriorDayFalseBreakFadeV1');
const XauusdLondonOpeningRangeFadeV1 = require('../src/symbolCustom/logics/XauusdLondonOpeningRangeFadeV1');
const XauusdLondonOpeningRangeBreakoutV1 = require('../src/symbolCustom/logics/XauusdLondonOpeningRangeBreakoutV1');
const XauusdAsiaReopenGapContinuationV1 = require('../src/symbolCustom/logics/XauusdAsiaReopenGapContinuationV1');
const XauusdOvernightBullCarryV1 = require('../src/symbolCustom/logics/XauusdOvernightBullCarryV1');
const XtiusdOilBreakoutRetestV1 = require('../src/symbolCustom/logics/XtiusdOilBreakoutRetestV1');
const XtiusdOilRegimeComboV2 = require('../src/symbolCustom/logics/XtiusdOilRegimeComboV2');
const XbrusdOilBreakoutRetestV1 = require('../src/symbolCustom/logics/XbrusdOilBreakoutRetestV1');
const XbrusdOilLongRetestSessionV2 = require('../src/symbolCustom/logics/XbrusdOilLongRetestSessionV2');
const XagusdVolTargetTrendV1 = require('../src/symbolCustom/logics/XagusdVolTargetTrendV1');
const XagusdTrendPullbackContinuationV1 = require('../src/symbolCustom/logics/XagusdTrendPullbackContinuationV1');
const Us30IndexOpeningRangeMomentumV1 = require('../src/symbolCustom/logics/Us30IndexOpeningRangeMomentumV1');
const Nas100IndexOpeningRangeMomentumV1 = require('../src/symbolCustom/logics/Nas100IndexOpeningRangeMomentumV1');
const Nas100IndexOpeningRangeMomentumV2 = require('../src/symbolCustom/logics/Nas100IndexOpeningRangeMomentumV2');
const Nas100IndexOpeningRangeMomentumV3 = require('../src/symbolCustom/logics/Nas100IndexOpeningRangeMomentumV3');
const Nas100IndexOpeningRangeMomentumV4 = require('../src/symbolCustom/logics/Nas100IndexOpeningRangeMomentumV4');
const Nas100TrendPullbackContinuationV1 = require('../src/symbolCustom/logics/Nas100TrendPullbackContinuationV1');
const Nas100VwapMeanReversionV1 = require('../src/symbolCustom/logics/Nas100VwapMeanReversionV1');
const Nas100ProbabilityMomentumScalperV1 = require('../src/symbolCustom/logics/Nas100ProbabilityMomentumScalperV1');
const Us30OpeningRangeFailedBreakoutFadeV1 = require('../src/symbolCustom/logics/Us30OpeningRangeFailedBreakoutFadeV1');
const Us30OpeningRangeFailedBreakoutFadeV2 = require('../src/symbolCustom/logics/Us30OpeningRangeFailedBreakoutFadeV2');
const Us30OpeningRangeFailedBreakoutFadeV3 = require('../src/symbolCustom/logics/Us30OpeningRangeFailedBreakoutFadeV3');
const Us30M15TrendPullbackV1 = require('../src/symbolCustom/logics/Us30M15TrendPullbackV1');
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
  ['XAUUSD_BULLISH_BUTTERFLY_D_CONFIRM_V1', XauusdBullishButterflyDConfirmV1],
  ['XAUUSD_M15_SQUEEZE_EXPANSION_V1', XauusdM15SqueezeExpansionV1],
  ['XAUUSD_M15_DONCHIAN_TREND_BREAKOUT_V1', XauusdM15DonchianTrendBreakoutV1],
  ['XAUUSD_PRIOR_DAY_COMPRESSION_BREAKOUT_V1', XauusdPriorDayCompressionBreakoutV1],
  ['XAUUSD_PRIOR_DAY_FALSE_BREAK_FADE_V1', XauusdPriorDayFalseBreakFadeV1],
  ['XAUUSD_LONDON_OPENING_RANGE_FADE_V1', XauusdLondonOpeningRangeFadeV1],
  ['XAUUSD_LONDON_OPENING_RANGE_BREAKOUT_V1', XauusdLondonOpeningRangeBreakoutV1],
  ['XAUUSD_ASIA_REOPEN_GAP_CONTINUATION_V1', XauusdAsiaReopenGapContinuationV1],
  ['XAUUSD_OVERNIGHT_BULL_CARRY_V1', XauusdOvernightBullCarryV1],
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

  test('registry can find USDJPY_JPY_MACRO_REVERSAL_V1', () => {
    const logic = getSymbolCustomLogic('USDJPY_JPY_MACRO_REVERSAL_V1');

    expect(logic).toBeInstanceOf(UsdjpyJpyMacroReversalV1);
    expect(logic.name).toBe('USDJPY_JPY_MACRO_REVERSAL_V1');
    expect(isSymbolCustomRegistered('USDJPY_JPY_MACRO_REVERSAL_V1')).toBe(true);
    expect(SYMBOL_CUSTOM_REGISTRY.USDJPY_JPY_MACRO_REVERSAL_V1).toBe(UsdjpyJpyMacroReversalV1);
  });

  test('registry can find XAUUSD_VOLUME_FLOW_BREAKOUT_NY_V1', () => {
    const logic = getSymbolCustomLogic('XAUUSD_VOLUME_FLOW_BREAKOUT_NY_V1');

    expect(logic).toBeInstanceOf(XauusdVolumeFlowBreakoutNyV1);
    expect(logic.name).toBe('XAUUSD_VOLUME_FLOW_BREAKOUT_NY_V1');
    expect(isSymbolCustomRegistered('XAUUSD_VOLUME_FLOW_BREAKOUT_NY_V1')).toBe(true);
    expect(SYMBOL_CUSTOM_REGISTRY.XAUUSD_VOLUME_FLOW_BREAKOUT_NY_V1).toBe(XauusdVolumeFlowBreakoutNyV1);
  });

  test('registry can find XAUUSD_MICROSTRUCTURE_SCALP_V1', () => {
    const logic = getSymbolCustomLogic('XAUUSD_MICROSTRUCTURE_SCALP_V1');

    expect(logic).toBeInstanceOf(XauusdMicrostructureScalpV1);
    expect(logic.name).toBe('XAUUSD_MICROSTRUCTURE_SCALP_V1');
    expect(isSymbolCustomRegistered('XAUUSD_MICROSTRUCTURE_SCALP_V1')).toBe(true);
    expect(SYMBOL_CUSTOM_REGISTRY.XAUUSD_MICROSTRUCTURE_SCALP_V1).toBe(XauusdMicrostructureScalpV1);
  });

  test('registry can find XAUUSD_EMA50_PULLBACK_TREND_V1', () => {
    const logic = getSymbolCustomLogic('XAUUSD_EMA50_PULLBACK_TREND_V1');

    expect(logic).toBeInstanceOf(XauusdEma50PullbackTrendV1);
    expect(logic.name).toBe('XAUUSD_EMA50_PULLBACK_TREND_V1');
    expect(isSymbolCustomRegistered('XAUUSD_EMA50_PULLBACK_TREND_V1')).toBe(true);
    expect(SYMBOL_CUSTOM_REGISTRY.XAUUSD_EMA50_PULLBACK_TREND_V1).toBe(XauusdEma50PullbackTrendV1);
  });

  test('registry can find XAUUSD_VOLUME_PROFILE_STRATEGY_V1', () => {
    const logic = getSymbolCustomLogic('XAUUSD_VOLUME_PROFILE_STRATEGY_V1');

    expect(logic).toBeInstanceOf(XauusdVolumeProfileStrategyV1);
    expect(logic.name).toBe('XAUUSD_VOLUME_PROFILE_STRATEGY_V1');
    expect(isSymbolCustomRegistered('XAUUSD_VOLUME_PROFILE_STRATEGY_V1')).toBe(true);
    expect(SYMBOL_CUSTOM_REGISTRY.XAUUSD_VOLUME_PROFILE_STRATEGY_V1).toBe(XauusdVolumeProfileStrategyV1);
  });

  test('registry can find XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1', () => {
    const logic = getSymbolCustomLogic('XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1');

    expect(logic).toBeInstanceOf(XauusdAsiaRangeBreakoutLnNyV1);
    expect(logic.name).toBe('XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1');
    expect(isSymbolCustomRegistered('XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1')).toBe(true);
    expect(SYMBOL_CUSTOM_REGISTRY.XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1).toBe(XauusdAsiaRangeBreakoutLnNyV1);
  });

  test('registry can find XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1', () => {
    const logic = getSymbolCustomLogic('XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1');

    expect(logic).toBeInstanceOf(XauusdLiquidityProbabilityScalpV1);
    expect(logic.name).toBe('XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1');
    expect(isSymbolCustomRegistered('XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1')).toBe(true);
    expect(SYMBOL_CUSTOM_REGISTRY.XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1).toBe(XauusdLiquidityProbabilityScalpV1);
  });

  test('registry can find XAUUSD_PROBABILITY_RANGE_SCALPER_V1', () => {
    const logic = getSymbolCustomLogic('XAUUSD_PROBABILITY_RANGE_SCALPER_V1');

    expect(logic).toBeInstanceOf(XauusdProbabilityRangeScalperV1);
    expect(logic.name).toBe('XAUUSD_PROBABILITY_RANGE_SCALPER_V1');
    expect(isSymbolCustomRegistered('XAUUSD_PROBABILITY_RANGE_SCALPER_V1')).toBe(true);
    expect(SYMBOL_CUSTOM_REGISTRY.XAUUSD_PROBABILITY_RANGE_SCALPER_V1).toBe(XauusdProbabilityRangeScalperV1);
  });

  test('registry can find XAUUSD_BALANCED_SESSION_VWAP_REVERSION_V1', () => {
    const logic = getSymbolCustomLogic('XAUUSD_BALANCED_SESSION_VWAP_REVERSION_V1');

    expect(logic).toBeInstanceOf(XauusdBalancedSessionVwapReversionV1);
    expect(logic.name).toBe('XAUUSD_BALANCED_SESSION_VWAP_REVERSION_V1');
    expect(isSymbolCustomRegistered('XAUUSD_BALANCED_SESSION_VWAP_REVERSION_V1')).toBe(true);
    expect(SYMBOL_CUSTOM_REGISTRY.XAUUSD_BALANCED_SESSION_VWAP_REVERSION_V1).toBe(XauusdBalancedSessionVwapReversionV1);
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

  test('registry can find active oil breakout retest SymbolCustom logics', () => {
    const xtiusdLogic = getSymbolCustomLogic('XTIUSD_OIL_BREAKOUT_RETEST_V1');
    const xtiusdRegimeCombo = getSymbolCustomLogic('XTIUSD_OIL_REGIME_COMBO_V2');

    expect(xtiusdLogic).toBeInstanceOf(XtiusdOilBreakoutRetestV1);
    expect(xtiusdLogic.name).toBe('XTIUSD_OIL_BREAKOUT_RETEST_V1');
    expect(isSymbolCustomRegistered('XTIUSD_OIL_BREAKOUT_RETEST_V1')).toBe(true);
    expect(xtiusdRegimeCombo).toBeInstanceOf(XtiusdOilRegimeComboV2);
    expect(xtiusdRegimeCombo.name).toBe('XTIUSD_OIL_REGIME_COMBO_V2');
    expect(isSymbolCustomRegistered('XTIUSD_OIL_REGIME_COMBO_V2')).toBe(true);
  });

  test('registry can find XBRUSD_OIL_BREAKOUT_RETEST_V1', () => {
    const logic = getSymbolCustomLogic('XBRUSD_OIL_BREAKOUT_RETEST_V1');

    expect(logic).toBeInstanceOf(XbrusdOilBreakoutRetestV1);
    expect(logic.name).toBe('XBRUSD_OIL_BREAKOUT_RETEST_V1');
    expect(isSymbolCustomRegistered('XBRUSD_OIL_BREAKOUT_RETEST_V1')).toBe(true);
    expect(SYMBOL_CUSTOM_REGISTRY.XBRUSD_OIL_BREAKOUT_RETEST_V1).toBe(XbrusdOilBreakoutRetestV1);
  });

  test('registry can find XBRUSD_OIL_LONG_RETEST_SESSION_V2', () => {
    const logic = getSymbolCustomLogic('XBRUSD_OIL_LONG_RETEST_SESSION_V2');

    expect(logic).toBeInstanceOf(XbrusdOilLongRetestSessionV2);
    expect(logic.name).toBe('XBRUSD_OIL_LONG_RETEST_SESSION_V2');
    expect(isSymbolCustomRegistered('XBRUSD_OIL_LONG_RETEST_SESSION_V2')).toBe(true);
    expect(SYMBOL_CUSTOM_REGISTRY.XBRUSD_OIL_LONG_RETEST_SESSION_V2).toBe(XbrusdOilLongRetestSessionV2);
  });

  test('registry can find XAGUSD_VOL_TARGET_TREND_V1', () => {
    const logic = getSymbolCustomLogic('XAGUSD_VOL_TARGET_TREND_V1');

    expect(logic).toBeInstanceOf(XagusdVolTargetTrendV1);
    expect(logic.name).toBe('XAGUSD_VOL_TARGET_TREND_V1');
    expect(isSymbolCustomRegistered('XAGUSD_VOL_TARGET_TREND_V1')).toBe(true);
    expect(SYMBOL_CUSTOM_REGISTRY.XAGUSD_VOL_TARGET_TREND_V1).toBe(XagusdVolTargetTrendV1);
  });

  test('registry can find XAGUSD_TREND_PULLBACK_CONTINUATION_V1', () => {
    const logic = getSymbolCustomLogic('XAGUSD_TREND_PULLBACK_CONTINUATION_V1');

    expect(logic).toBeInstanceOf(XagusdTrendPullbackContinuationV1);
    expect(logic.name).toBe('XAGUSD_TREND_PULLBACK_CONTINUATION_V1');
    expect(isSymbolCustomRegistered('XAGUSD_TREND_PULLBACK_CONTINUATION_V1')).toBe(true);
    expect(SYMBOL_CUSTOM_REGISTRY.XAGUSD_TREND_PULLBACK_CONTINUATION_V1).toBe(XagusdTrendPullbackContinuationV1);
  });

  test('registry can find index opening range SymbolCustom logics', () => {
    const us30Logic = getSymbolCustomLogic('US30_INDEX_OPENING_RANGE_MOMENTUM_V1');
    const nas100Logic = getSymbolCustomLogic('NAS100_INDEX_OPENING_RANGE_MOMENTUM_V1');
    const nas100V2Logic = getSymbolCustomLogic('NAS100_INDEX_OPENING_RANGE_MOMENTUM_V2');
    const nas100V3Logic = getSymbolCustomLogic('NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3');
    const nas100V4Logic = getSymbolCustomLogic('NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4');

    expect(us30Logic).toBeInstanceOf(Us30IndexOpeningRangeMomentumV1);
    expect(us30Logic.name).toBe('US30_INDEX_OPENING_RANGE_MOMENTUM_V1');
    expect(nas100Logic).toBeInstanceOf(Nas100IndexOpeningRangeMomentumV1);
    expect(nas100Logic.name).toBe('NAS100_INDEX_OPENING_RANGE_MOMENTUM_V1');
    expect(nas100V2Logic).toBeInstanceOf(Nas100IndexOpeningRangeMomentumV2);
    expect(nas100V2Logic.name).toBe('NAS100_INDEX_OPENING_RANGE_MOMENTUM_V2');
    expect(nas100V3Logic).toBeInstanceOf(Nas100IndexOpeningRangeMomentumV3);
    expect(nas100V3Logic.name).toBe('NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3');
    expect(nas100V4Logic).toBeInstanceOf(Nas100IndexOpeningRangeMomentumV4);
    expect(nas100V4Logic.name).toBe('NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4');
    expect(isSymbolCustomRegistered('US30_INDEX_OPENING_RANGE_MOMENTUM_V1')).toBe(true);
    expect(isSymbolCustomRegistered('NAS100_INDEX_OPENING_RANGE_MOMENTUM_V1')).toBe(true);
    expect(isSymbolCustomRegistered('NAS100_INDEX_OPENING_RANGE_MOMENTUM_V2')).toBe(true);
    expect(isSymbolCustomRegistered('NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3')).toBe(true);
    expect(isSymbolCustomRegistered('NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4')).toBe(true);
  });

  test('registry can find NAS100 trend pullback continuation candidate', () => {
    const logic = getSymbolCustomLogic('NAS100_TREND_PULLBACK_CONTINUATION_V1');

    expect(logic).toBeInstanceOf(Nas100TrendPullbackContinuationV1);
    expect(logic.name).toBe('NAS100_TREND_PULLBACK_CONTINUATION_V1');
    expect(isSymbolCustomRegistered('NAS100_TREND_PULLBACK_CONTINUATION_V1')).toBe(true);
    expect(SYMBOL_CUSTOM_REGISTRY.NAS100_TREND_PULLBACK_CONTINUATION_V1).toBe(Nas100TrendPullbackContinuationV1);
  });

  test('registry can find NAS100 VWAP mean reversion candidate', () => {
    const logic = getSymbolCustomLogic('NAS100_VWAP_MEAN_REVERSION_V1');

    expect(logic).toBeInstanceOf(Nas100VwapMeanReversionV1);
    expect(logic.name).toBe('NAS100_VWAP_MEAN_REVERSION_V1');
    expect(isSymbolCustomRegistered('NAS100_VWAP_MEAN_REVERSION_V1')).toBe(true);
    expect(SYMBOL_CUSTOM_REGISTRY.NAS100_VWAP_MEAN_REVERSION_V1).toBe(Nas100VwapMeanReversionV1);
  });

  test('registry can find NAS100 probability momentum scalper candidate', () => {
    const logic = getSymbolCustomLogic('NAS100_PROBABILITY_MOMENTUM_SCALPER_V1');

    expect(logic).toBeInstanceOf(Nas100ProbabilityMomentumScalperV1);
    expect(logic.name).toBe('NAS100_PROBABILITY_MOMENTUM_SCALPER_V1');
    expect(isSymbolCustomRegistered('NAS100_PROBABILITY_MOMENTUM_SCALPER_V1')).toBe(true);
    expect(SYMBOL_CUSTOM_REGISTRY.NAS100_PROBABILITY_MOMENTUM_SCALPER_V1).toBe(Nas100ProbabilityMomentumScalperV1);
  });

  test('registry can find US30 failed-breakout fade V1 candidate', () => {
    const logic = getSymbolCustomLogic('US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V1');

    expect(logic).toBeInstanceOf(Us30OpeningRangeFailedBreakoutFadeV1);
    expect(logic.name).toBe('US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V1');
    expect(isSymbolCustomRegistered('US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V1')).toBe(true);
    expect(SYMBOL_CUSTOM_REGISTRY.US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V1).toBe(Us30OpeningRangeFailedBreakoutFadeV1);
  });

  test('registry can find US30 failed-breakout fade V2 candidate', () => {
    const logic = getSymbolCustomLogic('US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V2');

    expect(logic).toBeInstanceOf(Us30OpeningRangeFailedBreakoutFadeV2);
    expect(logic.name).toBe('US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V2');
    expect(isSymbolCustomRegistered('US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V2')).toBe(true);
    expect(SYMBOL_CUSTOM_REGISTRY.US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V2).toBe(Us30OpeningRangeFailedBreakoutFadeV2);
  });

  test('registry can find US30 failed-breakout fade V3 candidate', () => {
    const logic = getSymbolCustomLogic('US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V3');

    expect(logic).toBeInstanceOf(Us30OpeningRangeFailedBreakoutFadeV3);
    expect(logic.name).toBe('US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V3');
    expect(isSymbolCustomRegistered('US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V3')).toBe(true);
    expect(SYMBOL_CUSTOM_REGISTRY.US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V3).toBe(Us30OpeningRangeFailedBreakoutFadeV3);
  });

  test('registry can find US30 M15 trend pullback candidate', () => {
    const logic = getSymbolCustomLogic('US30_M15_TREND_PULLBACK_V1');

    expect(logic).toBeInstanceOf(Us30M15TrendPullbackV1);
    expect(logic.name).toBe('US30_M15_TREND_PULLBACK_V1');
    expect(isSymbolCustomRegistered('US30_M15_TREND_PULLBACK_V1')).toBe(true);
    expect(SYMBOL_CUSTOM_REGISTRY.US30_M15_TREND_PULLBACK_V1).toBe(Us30M15TrendPullbackV1);
  });

  test('registry can find US30 probability range scalper candidate', () => {
    const logic = getSymbolCustomLogic('US30_PROBABILITY_RANGE_SCALPER_V1');

    expect(logic).toBeInstanceOf(Us30ProbabilityRangeScalperV1);
    expect(logic.name).toBe('US30_PROBABILITY_RANGE_SCALPER_V1');
    expect(isSymbolCustomRegistered('US30_PROBABILITY_RANGE_SCALPER_V1')).toBe(true);
    expect(SYMBOL_CUSTOM_REGISTRY.US30_PROBABILITY_RANGE_SCALPER_V1).toBe(Us30ProbabilityRangeScalperV1);
  });

  test('registry can find XAUUSD bullish butterfly D-confirm research candidate', () => {
    const logic = getSymbolCustomLogic('XAUUSD_BULLISH_BUTTERFLY_D_CONFIRM_V1');

    expect(logic).toBeInstanceOf(XauusdBullishButterflyDConfirmV1);
    expect(logic.name).toBe('XAUUSD_BULLISH_BUTTERFLY_D_CONFIRM_V1');
    expect(isSymbolCustomRegistered('XAUUSD_BULLISH_BUTTERFLY_D_CONFIRM_V1')).toBe(true);
    expect(SYMBOL_CUSTOM_REGISTRY.XAUUSD_BULLISH_BUTTERFLY_D_CONFIRM_V1)
      .toBe(XauusdBullishButterflyDConfirmV1);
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
      { name: 'USDJPY_JPY_MACRO_REVERSAL_V1' },
      { name: 'XAUUSD_VOLUME_FLOW_BREAKOUT_NY_V1' },
      { name: 'XAUUSD_MICROSTRUCTURE_SCALP_V1' },
      { name: 'XAUUSD_EMA50_PULLBACK_TREND_V1' },
      { name: 'XAUUSD_VOLUME_PROFILE_STRATEGY_V1' },
      { name: 'XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1' },
      { name: 'XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1' },
      { name: 'XAUUSD_PROBABILITY_RANGE_SCALPER_V1' },
      { name: 'XAUUSD_BALANCED_SESSION_VWAP_REVERSION_V1' },
      { name: 'XAUUSD_BULLISH_BUTTERFLY_D_CONFIRM_V1' },
      { name: 'XAUUSD_M15_SQUEEZE_EXPANSION_V1' },
      { name: 'XAUUSD_M15_DONCHIAN_TREND_BREAKOUT_V1' },
      { name: 'XAUUSD_PRIOR_DAY_COMPRESSION_BREAKOUT_V1' },
      { name: 'XAUUSD_PRIOR_DAY_FALSE_BREAK_FADE_V1' },
      { name: 'XAUUSD_LONDON_OPENING_RANGE_FADE_V1' },
      { name: 'XAUUSD_LONDON_OPENING_RANGE_BREAKOUT_V1' },
      { name: 'XAUUSD_ASIA_REOPEN_GAP_CONTINUATION_V1' },
      { name: 'XAUUSD_OVERNIGHT_BULL_CARRY_V1' },
      { name: 'XTIUSD_OIL_BREAKOUT_RETEST_V1' },
      { name: 'XTIUSD_OIL_REGIME_COMBO_V2' },
      { name: 'XBRUSD_OIL_BREAKOUT_RETEST_V1' },
      { name: 'XBRUSD_OIL_LONG_RETEST_SESSION_V2' },
      { name: 'XAGUSD_VOL_TARGET_TREND_V1' },
      { name: 'XAGUSD_TREND_PULLBACK_CONTINUATION_V1' },
      { name: 'US30_INDEX_OPENING_RANGE_MOMENTUM_V1' },
      { name: 'NAS100_INDEX_OPENING_RANGE_MOMENTUM_V1' },
      { name: 'NAS100_INDEX_OPENING_RANGE_MOMENTUM_V2' },
      { name: 'NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3' },
      { name: 'NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4' },
      { name: 'NAS100_TREND_PULLBACK_CONTINUATION_V1' },
      { name: 'NAS100_VWAP_MEAN_REVERSION_V1' },
      { name: 'NAS100_PROBABILITY_MOMENTUM_SCALPER_V1' },
      { name: 'US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V1' },
      { name: 'US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V2' },
      { name: 'US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V3' },
      { name: 'US30_M15_TREND_PULLBACK_V1' },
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
