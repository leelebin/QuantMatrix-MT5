const PlaceholderSymbolCustom = require('./logics/PlaceholderSymbolCustom');
const UsdjpyJpyMacroReversalV1 = require('./logics/UsdjpyJpyMacroReversalV1');
const XauusdVolumeFlowBreakoutNyV1 = require('./logics/XauusdVolumeFlowBreakoutNyV1');
const XauusdMicrostructureScalpV1 = require('./logics/XauusdMicrostructureScalpV1');
const XauusdEma50PullbackTrendV1 = require('./logics/XauusdEma50PullbackTrendV1');
const XauusdVolumeProfileStrategyV1 = require('./logics/XauusdVolumeProfileStrategyV1');
const XauusdAsiaRangeBreakoutLnNyV1 = require('./logics/XauusdAsiaRangeBreakoutLnNyV1');
const XauusdLiquidityProbabilityScalpV1 = require('./logics/XauusdLiquidityProbabilityScalpV1');
const XauusdProbabilityRangeScalperV1 = require('./logics/XauusdProbabilityRangeScalperV1');
const XauusdBalancedSessionVwapReversionV1 = require('./logics/XauusdBalancedSessionVwapReversionV1');
const XauusdBullishButterflyDConfirmV1 = require('./logics/XauusdBullishButterflyDConfirmV1');
const XauusdM15SqueezeExpansionV1 = require('./logics/XauusdM15SqueezeExpansionV1');
const XauusdM15DonchianTrendBreakoutV1 = require('./logics/XauusdM15DonchianTrendBreakoutV1');
const XauusdPriorDayCompressionBreakoutV1 = require('./logics/XauusdPriorDayCompressionBreakoutV1');
const XauusdPriorDayFalseBreakFadeV1 = require('./logics/XauusdPriorDayFalseBreakFadeV1');
const XauusdLondonOpeningRangeFadeV1 = require('./logics/XauusdLondonOpeningRangeFadeV1');
const XauusdLondonOpeningRangeBreakoutV1 = require('./logics/XauusdLondonOpeningRangeBreakoutV1');
const XauusdAsiaReopenGapContinuationV1 = require('./logics/XauusdAsiaReopenGapContinuationV1');
const XauusdOvernightBullCarryV1 = require('./logics/XauusdOvernightBullCarryV1');
const XtiusdOilBreakoutRetestV1 = require('./logics/XtiusdOilBreakoutRetestV1');
const XtiusdOilRegimeComboV2 = require('./logics/XtiusdOilRegimeComboV2');
const XbrusdOilBreakoutRetestV1 = require('./logics/XbrusdOilBreakoutRetestV1');
const XbrusdOilLongRetestSessionV2 = require('./logics/XbrusdOilLongRetestSessionV2');
const XagusdVolTargetTrendV1 = require('./logics/XagusdVolTargetTrendV1');
const XagusdTrendPullbackContinuationV1 = require('./logics/XagusdTrendPullbackContinuationV1');
const Us30IndexOpeningRangeMomentumV1 = require('./logics/Us30IndexOpeningRangeMomentumV1');
const Nas100IndexOpeningRangeMomentumV1 = require('./logics/Nas100IndexOpeningRangeMomentumV1');
const Nas100IndexOpeningRangeMomentumV2 = require('./logics/Nas100IndexOpeningRangeMomentumV2');
const Nas100IndexOpeningRangeMomentumV3 = require('./logics/Nas100IndexOpeningRangeMomentumV3');
const Nas100IndexOpeningRangeMomentumV4 = require('./logics/Nas100IndexOpeningRangeMomentumV4');
const Nas100TrendPullbackContinuationV1 = require('./logics/Nas100TrendPullbackContinuationV1');
const Nas100VwapMeanReversionV1 = require('./logics/Nas100VwapMeanReversionV1');
const Nas100ProbabilityMomentumScalperV1 = require('./logics/Nas100ProbabilityMomentumScalperV1');
const Us30OpeningRangeFailedBreakoutFadeV1 = require('./logics/Us30OpeningRangeFailedBreakoutFadeV1');
const Us30OpeningRangeFailedBreakoutFadeV2 = require('./logics/Us30OpeningRangeFailedBreakoutFadeV2');
const Us30OpeningRangeFailedBreakoutFadeV3 = require('./logics/Us30OpeningRangeFailedBreakoutFadeV3');
const Us30M15TrendPullbackV1 = require('./logics/Us30M15TrendPullbackV1');
const Us30ProbabilityRangeScalperV1 = require('./logics/Us30ProbabilityRangeScalperV1');

const { PLACEHOLDER_SYMBOL_CUSTOM } = PlaceholderSymbolCustom;
const { USDJPY_JPY_MACRO_REVERSAL_V1 } = UsdjpyJpyMacroReversalV1;
const { XAUUSD_VOLUME_FLOW_BREAKOUT_NY_V1 } = XauusdVolumeFlowBreakoutNyV1;
const { XAUUSD_MICROSTRUCTURE_SCALP_V1 } = XauusdMicrostructureScalpV1;
const { XAUUSD_EMA50_PULLBACK_TREND_V1 } = XauusdEma50PullbackTrendV1;
const { XAUUSD_VOLUME_PROFILE_STRATEGY_V1 } = XauusdVolumeProfileStrategyV1;
const { XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1 } = XauusdAsiaRangeBreakoutLnNyV1;
const { XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1 } = XauusdLiquidityProbabilityScalpV1;
const { XAUUSD_PROBABILITY_RANGE_SCALPER_V1 } = XauusdProbabilityRangeScalperV1;
const { XAUUSD_BALANCED_SESSION_VWAP_REVERSION_V1 } = XauusdBalancedSessionVwapReversionV1;
const { XAUUSD_BULLISH_BUTTERFLY_D_CONFIRM_V1 } = XauusdBullishButterflyDConfirmV1;
const { XAUUSD_M15_SQUEEZE_EXPANSION_V1 } = XauusdM15SqueezeExpansionV1;
const { XAUUSD_M15_DONCHIAN_TREND_BREAKOUT_V1 } = XauusdM15DonchianTrendBreakoutV1;
const { XAUUSD_PRIOR_DAY_COMPRESSION_BREAKOUT_V1 } = XauusdPriorDayCompressionBreakoutV1;
const { XAUUSD_PRIOR_DAY_FALSE_BREAK_FADE_V1 } = XauusdPriorDayFalseBreakFadeV1;
const { XAUUSD_LONDON_OPENING_RANGE_FADE_V1 } = XauusdLondonOpeningRangeFadeV1;
const { XAUUSD_LONDON_OPENING_RANGE_BREAKOUT_V1 } = XauusdLondonOpeningRangeBreakoutV1;
const { XAUUSD_ASIA_REOPEN_GAP_CONTINUATION_V1 } = XauusdAsiaReopenGapContinuationV1;
const { XAUUSD_OVERNIGHT_BULL_CARRY_V1 } = XauusdOvernightBullCarryV1;
const { XTIUSD_OIL_BREAKOUT_RETEST_V1 } = XtiusdOilBreakoutRetestV1;
const { XTIUSD_OIL_REGIME_COMBO_V2 } = XtiusdOilRegimeComboV2;
const { XBRUSD_OIL_BREAKOUT_RETEST_V1 } = XbrusdOilBreakoutRetestV1;
const { XBRUSD_OIL_LONG_RETEST_SESSION_V2 } = XbrusdOilLongRetestSessionV2;
const { XAGUSD_VOL_TARGET_TREND_V1 } = XagusdVolTargetTrendV1;
const { XAGUSD_TREND_PULLBACK_CONTINUATION_V1 } = XagusdTrendPullbackContinuationV1;
const { US30_INDEX_OPENING_RANGE_MOMENTUM_V1 } = Us30IndexOpeningRangeMomentumV1;
const { NAS100_INDEX_OPENING_RANGE_MOMENTUM_V1 } = Nas100IndexOpeningRangeMomentumV1;
const { NAS100_INDEX_OPENING_RANGE_MOMENTUM_V2 } = Nas100IndexOpeningRangeMomentumV2;
const { NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3 } = Nas100IndexOpeningRangeMomentumV3;
const { NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4 } = Nas100IndexOpeningRangeMomentumV4;
const { NAS100_TREND_PULLBACK_CONTINUATION_V1 } = Nas100TrendPullbackContinuationV1;
const { NAS100_VWAP_MEAN_REVERSION_V1 } = Nas100VwapMeanReversionV1;
const { NAS100_PROBABILITY_MOMENTUM_SCALPER_V1 } = Nas100ProbabilityMomentumScalperV1;
const { US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V1 } = Us30OpeningRangeFailedBreakoutFadeV1;
const { US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V2 } = Us30OpeningRangeFailedBreakoutFadeV2;
const { US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V3 } = Us30OpeningRangeFailedBreakoutFadeV3;
const { US30_M15_TREND_PULLBACK_V1 } = Us30M15TrendPullbackV1;
const { US30_PROBABILITY_RANGE_SCALPER_V1 } = Us30ProbabilityRangeScalperV1;

const SYMBOL_CUSTOM_REGISTRY = Object.freeze({
  [PLACEHOLDER_SYMBOL_CUSTOM]: PlaceholderSymbolCustom,
  [USDJPY_JPY_MACRO_REVERSAL_V1]: UsdjpyJpyMacroReversalV1,
  [XAUUSD_VOLUME_FLOW_BREAKOUT_NY_V1]: XauusdVolumeFlowBreakoutNyV1,
  [XAUUSD_MICROSTRUCTURE_SCALP_V1]: XauusdMicrostructureScalpV1,
  [XAUUSD_EMA50_PULLBACK_TREND_V1]: XauusdEma50PullbackTrendV1,
  [XAUUSD_VOLUME_PROFILE_STRATEGY_V1]: XauusdVolumeProfileStrategyV1,
  [XAUUSD_ASIA_RANGE_BREAKOUT_LN_NY_V1]: XauusdAsiaRangeBreakoutLnNyV1,
  [XAUUSD_LIQUIDITY_PROBABILITY_SCALP_V1]: XauusdLiquidityProbabilityScalpV1,
  [XAUUSD_PROBABILITY_RANGE_SCALPER_V1]: XauusdProbabilityRangeScalperV1,
  [XAUUSD_BALANCED_SESSION_VWAP_REVERSION_V1]: XauusdBalancedSessionVwapReversionV1,
  [XAUUSD_BULLISH_BUTTERFLY_D_CONFIRM_V1]: XauusdBullishButterflyDConfirmV1,
  [XAUUSD_M15_SQUEEZE_EXPANSION_V1]: XauusdM15SqueezeExpansionV1,
  [XAUUSD_M15_DONCHIAN_TREND_BREAKOUT_V1]: XauusdM15DonchianTrendBreakoutV1,
  [XAUUSD_PRIOR_DAY_COMPRESSION_BREAKOUT_V1]: XauusdPriorDayCompressionBreakoutV1,
  [XAUUSD_PRIOR_DAY_FALSE_BREAK_FADE_V1]: XauusdPriorDayFalseBreakFadeV1,
  [XAUUSD_LONDON_OPENING_RANGE_FADE_V1]: XauusdLondonOpeningRangeFadeV1,
  [XAUUSD_LONDON_OPENING_RANGE_BREAKOUT_V1]: XauusdLondonOpeningRangeBreakoutV1,
  [XAUUSD_ASIA_REOPEN_GAP_CONTINUATION_V1]: XauusdAsiaReopenGapContinuationV1,
  [XAUUSD_OVERNIGHT_BULL_CARRY_V1]: XauusdOvernightBullCarryV1,
  [XTIUSD_OIL_BREAKOUT_RETEST_V1]: XtiusdOilBreakoutRetestV1,
  [XTIUSD_OIL_REGIME_COMBO_V2]: XtiusdOilRegimeComboV2,
  [XBRUSD_OIL_BREAKOUT_RETEST_V1]: XbrusdOilBreakoutRetestV1,
  [XBRUSD_OIL_LONG_RETEST_SESSION_V2]: XbrusdOilLongRetestSessionV2,
  [XAGUSD_VOL_TARGET_TREND_V1]: XagusdVolTargetTrendV1,
  [XAGUSD_TREND_PULLBACK_CONTINUATION_V1]: XagusdTrendPullbackContinuationV1,
  [US30_INDEX_OPENING_RANGE_MOMENTUM_V1]: Us30IndexOpeningRangeMomentumV1,
  [NAS100_INDEX_OPENING_RANGE_MOMENTUM_V1]: Nas100IndexOpeningRangeMomentumV1,
  [NAS100_INDEX_OPENING_RANGE_MOMENTUM_V2]: Nas100IndexOpeningRangeMomentumV2,
  [NAS100_INDEX_OPENING_RANGE_MOMENTUM_V3]: Nas100IndexOpeningRangeMomentumV3,
  [NAS100_INDEX_OPENING_RANGE_MOMENTUM_V4]: Nas100IndexOpeningRangeMomentumV4,
  [NAS100_TREND_PULLBACK_CONTINUATION_V1]: Nas100TrendPullbackContinuationV1,
  [NAS100_VWAP_MEAN_REVERSION_V1]: Nas100VwapMeanReversionV1,
  [NAS100_PROBABILITY_MOMENTUM_SCALPER_V1]: Nas100ProbabilityMomentumScalperV1,
  [US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V1]: Us30OpeningRangeFailedBreakoutFadeV1,
  [US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V2]: Us30OpeningRangeFailedBreakoutFadeV2,
  [US30_OPENING_RANGE_FAILED_BREAKOUT_FADE_V3]: Us30OpeningRangeFailedBreakoutFadeV3,
  [US30_M15_TREND_PULLBACK_V1]: Us30M15TrendPullbackV1,
  [US30_PROBABILITY_RANGE_SCALPER_V1]: Us30ProbabilityRangeScalperV1,
});

function normalizeSymbolCustomName(symbolCustomName) {
  return String(symbolCustomName || '').trim();
}

function getSymbolCustomLogic(symbolCustomName) {
  const normalizedName = normalizeSymbolCustomName(symbolCustomName);
  const SymbolCustomClass = SYMBOL_CUSTOM_REGISTRY[normalizedName];
  return SymbolCustomClass ? new SymbolCustomClass() : null;
}

function listRegisteredSymbolCustomLogics() {
  return Object.keys(SYMBOL_CUSTOM_REGISTRY).map((name) => ({
    name,
  }));
}

function isSymbolCustomRegistered(symbolCustomName) {
  const normalizedName = normalizeSymbolCustomName(symbolCustomName);
  return Boolean(SYMBOL_CUSTOM_REGISTRY[normalizedName]);
}

module.exports = {
  SYMBOL_CUSTOM_REGISTRY,
  getSymbolCustomLogic,
  listRegisteredSymbolCustomLogics,
  isSymbolCustomRegistered,
};
